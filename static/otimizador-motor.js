"use strict";

/**
 * Motor do otimizador de builds. Roda inteiro no aparelho de quem usa a página:
 * a tela separa as peças (`montar`) e os trabalhadores (otimizador-trab.js)
 * procuram as combinações (`preparar`, `fatia`, `rodarLargada`). Nada daqui
 * encosta na página, então o mesmo arquivo serve ao Web Worker e aos testes.
 *
 * As contas (atributos, conjuntos e métricas) são as de `e7/e7_optimizer.py`,
 * que continua sendo a referência: tests/test_otimizador_motor.py confere um
 * contra o outro. A tabela de conjuntos vem de /api/otimizador/opcoes.
 */
(function (raiz) {

const STATS = ["atk", "hp", "def", "spd", "chc", "chd", "eff", "efr"];
const METRICAS = ["cp", "ehp", "hpps", "ehpps", "dmg", "dmgps", "mcdmg", "mcdmgps", "dmgh", "dmgd"];
const SLOTS = ["Weapon", "Helm", "Armor", "Necklace", "Ring", "Boot"];
const NIVEIS = 6;
const EPS = 1e-8;
const INF = Infinity;

// Atributo da peça → [posição em STATS, é porcentagem do atributo BASE?]
const CONTRIBUICAO = {
  att: [0, false], att_rate: [0, true], max_hp: [1, false], max_hp_rate: [1, true],
  def: [2, false], def_rate: [2, true], speed: [3, false], cri: [4, false],
  cri_dmg: [5, false], acc: [6, false], res: [7, false],
};

// ---------------------------------------------------------------------------
// Peças: valores reforjados, pontos e prioridade
// ---------------------------------------------------------------------------

// Reforja (nível 85 +15 → 90): o que cada substat ganha depende de quantos
// aumentos ele recebeu; o atributo principal vai para o valor de nível 90.
const REFORJA_PCT = [0, 1, 3, 4, 5, 7, 8];
const REFORJA_SUB = {
  att_rate: REFORJA_PCT, max_hp_rate: REFORJA_PCT, def_rate: REFORJA_PCT, acc: REFORJA_PCT, res: REFORJA_PCT,
  cri: [0, 1, 2, 3, 4, 5, 6], cri_dmg: [0, 1, 2, 3, 4, 6, 7], speed: [0, 0, 1, 2, 3, 4, 4],
  att: [0, 11, 22, 33, 44, 55, 66], def: [0, 9, 18, 27, 36, 45, 54], max_hp: [0, 56, 112, 168, 224, 280, 336],
};
const REFORJA_PRINCIPAL = {
  att: 525, max_hp: 2835, def: 310, att_rate: 65, max_hp_rate: 65, def_rate: 65,
  cri: 60, cri_dmg: 70, acc: 65, res: 65, speed: 45,
};

// Menor e maior valor de UM aumento numa peça de nível 85: serve para deduzir
// quantos aumentos o substat recebeu quando o arquivo não diz.
const FAIXA_85 = {
  att_rate: [4, 8], max_hp_rate: [4, 8], def_rate: [4, 8], acc: [4, 8], res: [4, 8],
  cri: [3, 5], cri_dmg: [4, 7], speed: [2, 4], att: [33, 46], def: [28, 35], max_hp: [157, 202],
};
const SUBSTATS_INICIAIS = { Epic: 4, Heroic: 3, Rare: 2, Good: 1, Normal: 0 };

function podeReforjar(item) {
  // as peças da Gaveleet são de nível 85, mas o jogo não as reforja
  return Number(item.level) === 85 && Number(item.enhance) === 15 && !/gaveleet/i.test(item.name || "");
}

/** Quantos aumentos cada substat recebeu: o que o arquivo traz, ou uma dedução. */
function aumentos(item) {
  const subs = item.substats || [];
  if (subs.length && subs.every(s => s.n >= 1)) return subs.map(s => Math.min(6, Math.round(s.n)));
  const iniciais = SUBSTATS_INICIAIS[item.grade] ?? 4;
  let falta = iniciais + Math.floor((Number(item.enhance) || 0) / 3);
  const lista = subs.map(s => {
    const [menor, maior] = FAIXA_85[s.type] || [1, INF];
    const n = Math.max(1, Math.ceil(s.value / maior));
    falta -= n;
    return { n, teto: Math.max(n, Math.floor(s.value / menor)), media: (menor + maior) / 2, v: s.value };
  });
  // o aumento que sobra vai para o substat mais acima do esperado
  for (; falta > 0; falta--) {
    let alvo = null;
    let folga = -INF;
    for (const s of lista) {
      const f = s.v / s.media - s.n;
      if (s.n < Math.min(6, s.teto) && f > folga) { alvo = s; folga = f; }
    }
    if (!alvo) break;
    alvo.n++;
  }
  return lista.map(s => Math.min(6, s.n));
}

/** Principal e substats da peça, já reforjados quando pedido e possível. */
function valoresDaPeca(item, reforjar) {
  const p = item.main_stat || {};
  const subs = item.substats || [];
  if (!reforjar || !podeReforjar(item)) return { principal: p, substats: subs, reforjada: false };
  const n = aumentos(item);
  return {
    principal: { type: p.type, value: REFORJA_PRINCIPAL[p.type] ?? p.value },
    substats: subs.map((s, i) => ({ ...s, value: s.value + (REFORJA_SUB[s.type]?.[n[i]] || 0) })),
    reforjada: true,
  };
}

// Pontos da peça na escala que a comunidade usa (1% de atributo = 1 ponto).
const PONTOS = {
  att_rate: 1, max_hp_rate: 1, def_rate: 1, acc: 1, res: 1, speed: 2, cri: 1.6, cri_dmg: 8 / 7,
  att: 3.46 / 39, def: 4.99 / 31, max_hp: 3.09 / 174,
};
function pontosDaPeca(item, reforjar) {
  let soma = 0;
  for (const s of valoresDaPeca(item, reforjar).substats) soma += (Number(s.value) || 0) * (PONTOS[s.type] || 0);
  return soma;
}

// Valor de um aumento cheio: põe os atributos na mesma régua para a prioridade.
const AUMENTO_CHEIO = { atk: 8, hp: 8, def: 8, eff: 8, efr: 8, spd: 4, chc: 5, chd: 7 };
function notaDePrioridade(base, substats, prioridade) {
  let nota = 0;
  for (const s of substats) {
    const c = CONTRIBUICAO[s.type];
    if (!c) continue;
    const stat = STATS[c[0]];
    let v = Number(s.value) || 0;
    // Ataque, Vida e Defesa fixos valem o que representam do atributo base
    if (c[0] < 3 && !c[1]) v = v / (base[stat] || 1) * 100;
    nota += v / AUMENTO_CHEIO[stat] * (prioridade[stat] || 0);
  }
  return nota;
}

// ---------------------------------------------------------------------------
// Conta de uma build
// ---------------------------------------------------------------------------

const DEFESA_ALVO = 1500;
const MULT_PENETRACAO = (DEFESA_ALVO / 300 + 1) / (0.00283333 * DEFESA_ALVO + 1);

/**
 * As dez métricas, com as truncagens de `calcular_metricas` do Python. A folga
 * mínima no piso deixa o resultado igual seja qual for a ordem em que as peças
 * foram somadas (999,9999999999 e 1000 são o mesmo número aqui).
 */
function metricas(v, dano, penetracao, saida) {
  const atk = v[0], hp = v[1], def = v[2];
  const spd = Math.floor(v[3] + EPS);
  const chc = Math.min(v[4], 100) / 100;
  const chd = Math.min(Math.floor(v[5] + EPS), 350) / 100;
  const eff = Math.floor(v[6] + EPS), efr = Math.floor(v[7] + EPS);
  const mult = (penetracao ? MULT_PENETRACAO : 1) * (1 + dano);
  const vel = spd / 1000, piso = x => Math.floor(x + EPS);
  const ehp = piso(hp * (def / 300 + 1));
  const dmg = piso((chc * atk * chd + (1 - chc) * atk) * mult);
  const mcdmg = piso(atk * chd * mult);
  saida[0] = piso(((atk * 1.6 + atk * 1.6 * chc * chd) * (1 + (spd - 45) * 0.02) + hp + def * 9.3)
                        * (1 + (efr / 100 + eff / 100) / 4));
  saida[1] = ehp;
  saida[2] = piso(hp * vel);
  saida[3] = piso(ehp * vel);
  saida[4] = dmg;
  saida[5] = piso(dmg * vel);
  saida[6] = mcdmg;
  saida[7] = piso(mcdmg * vel);
  saida[8] = piso(chd * hp / 10 * mult);
  saida[9] = piso(chd * def * mult);
  return saida;
}

/**
 * Tudo o que depende só do herói: atributos base com bônus, multiplicadores
 * finais e a tabela de conjuntos em números. A porcentagem de peça e de
 * conjunto incide sempre sobre a base pura; os `_final_pct` multiplicam no fim.
 */
function contexto(base, conjuntos, bonus) {
  bonus = bonus || {};
  const basev = new Float64Array(8), mult = new Float64Array(8).fill(1);
  STATS.forEach((s, t) => { basev[t] = Number(base[s]) + (Number(bonus[s]) || 0); });
  ["atk", "hp", "def"].forEach((s, t) => {
    basev[t] += Number(base[s]) * (Number(bonus[s + "_pct"]) || 0) / 100;
    mult[t] += (Number(bonus[s + "_final_pct"]) || 0) / 100;
  });
  const ns = conjuntos.length;
  const setb = new Float64Array(ns * 8), setn = new Int32Array(ns), setd = new Float64Array(ns);
  const indice = new Map();
  let penetracao = -1;
  conjuntos.forEach((c, i) => {
    indice.set(c.chave, i);
    setn[i] = c.pecas;
    setd[i] = c.dano || 0;
    for (const s in c.pct_base || {}) setb[i * 8 + STATS.indexOf(s)] += Number(base[s]) * c.pct_base[s];
    for (const s in c.flat || {}) setb[i * 8 + STATS.indexOf(s)] += c.flat[s];
    if (c.chave === "set_penetrate") penetracao = i;
  });
  const valido = basev.every(Number.isFinite) && mult.every(m => Number.isFinite(m) && m > 0);
  return { base, basev, mult, conjuntos, ns, setb, setn, setd, indice, penetracao, valido };
}

/** Contribuição de uma peça nos oito atributos; `null` se algum valor não for número. */
function vetorDaPeca(base, valores) {
  const v = new Float64Array(8);
  for (const parte of [valores.principal, ...valores.substats]) {
    const c = CONTRIBUICAO[parte?.type];
    if (!c) continue;
    const n = Number(parte.value);
    if (!Number.isFinite(n) || parte.value === null) return null;
    v[c[0]] += c[1] ? n / 100 * Number(base[STATS[c[0]]]) : n;
  }
  return v;
}

/** Atributos, métricas e conjuntos fechados de uma lista de peças. */
function statsDaBuild(ctx, itens, reforjar) {
  const soma = Float64Array.from(ctx.basev), cont = new Int32Array(ctx.ns);
  for (const item of itens) {
    const v = item && vetorDaPeca(ctx.base, valoresDaPeca(item, reforjar));
    if (!v) continue;
    for (let t = 0; t < 8; t++) soma[t] += v[t];
    const s = ctx.indice.get(item.set);
    if (s !== undefined) cont[s]++;
  }
  let dano = 0;
  const ativos = [], contagem = {};
  for (let s = 0; s < ctx.ns; s++) {
    if (cont[s]) contagem[ctx.conjuntos[s].chave] = cont[s];
    const vezes = Math.floor(cont[s] / ctx.setn[s]);
    for (let q = 0; q < vezes; q++) ativos.push(ctx.conjuntos[s].chave);
    if (!vezes) continue;
    for (let t = 0; t < 8; t++) soma[t] += ctx.setb[s * 8 + t] * vezes;
    dano += ctx.setd[s] * vezes;
  }
  for (let t = 0; t < 8; t++) soma[t] *= ctx.mult[t];
  const p = ctx.penetracao;
  const m = metricas(soma, dano, p >= 0 && cont[p] >= ctx.setn[p], new Float64Array(10));
  const saida = { conjuntos: ativos, contagem };
  STATS.forEach((s, t) => { saida[s] = Math.floor(soma[t] + EPS); });
  METRICAS.forEach((k, i) => { saida[k] = m[i]; });
  return saida;
}

// ---------------------------------------------------------------------------
// Separação das peças (roda na página, antes de chamar os trabalhadores)
// ---------------------------------------------------------------------------

const minusculo = x => String(x ?? "").trim().toLowerCase();

/**
 * Peças que o herói usa hoje, uma por lugar. Sem a lista de peças dele (`atuais`
 * nulo) vale o nome escrito em cada peça; se duas do mesmo tipo dizem ser dele
 * (`ambigua`), não dá para saber qual é a build.
 */
function vestidas({ itens, heroi, atuais }) {
  const nome = minusculo(heroi), ids = atuais ? new Set(atuais.map(String)) : null;
  const doHeroi = it => ids ? ids.has(String(it.id)) : !!nome && minusculo(it.equipadoPor) === nome;
  const equipadas = {};
  let ambigua = false;
  for (const it of itens || []) {
    if (!SLOTS.includes(it.slot) || !doHeroi(it)) continue;
    if (equipadas[it.slot]) ambigua = true;
    else equipadas[it.slot] = it;
  }
  return { equipadas, ambigua, doHeroi };
}

/**
 * Aplica as escolhas da tela ao inventário e devolve o problema pronto para os
 * trabalhadores. `erro` traz só um código: o texto, nos dois idiomas, é da tela.
 *
 * pedido: { base, conjuntos, bonus, itens, heroi, atuais, filtros, ordenar,
 *   exigidos, banidos, mains, excluidos, travados, aprimoramento, outros,
 *   manter, protegidos, reforjar, prioridade, melhores }
 */
function montar(pedido) {
  const ctx = contexto(pedido.base, pedido.conjuntos, pedido.bonus);
  // A build que o herói usa hoje é procurada antes de qualquer filtro, e segue à
  // vista mesmo quando o pedido tem algum erro.
  const { equipadas, ambigua, doHeroi } = vestidas(pedido);
  if (!ctx.valido) return { erro: "bonus", equipadas };
  const seis = SLOTS.map(s => equipadas[s]);
  const saida = {
    ctx, equipadas,
    atual: seis.every(Boolean) && !ambigua ? { itens: seis, stats: statsDaBuild(ctx, seis, pedido.reforjar) } : null,
  };

  const limites = {};
  for (const campo of [...STATS, ...METRICAS]) {
    const f = pedido.filtros?.[campo];
    if (!f) continue;
    const lo = f.min === null || f.min === undefined || f.min === "" ? -INF : Number(f.min);
    const hi = f.max === null || f.max === undefined || f.max === "" ? INF : Number(f.max);
    if (Number.isNaN(lo) || Number.isNaN(hi) || lo > hi || lo === INF || hi === -INF) return { ...saida, erro: "limites", campo };
    if (lo > -INF || hi < INF) limites[campo] = [lo, hi];
  }

  const exige = new Int32Array(ctx.ns);
  let exigidas = 0;
  for (const chave of pedido.exigidos || []) {
    const s = ctx.indice.get(chave);
    if (s === undefined) continue;
    exige[s] += ctx.setn[s];
    exigidas += ctx.setn[s];
  }
  if (exigidas > NIVEIS) return { ...saida, erro: "conjuntos", pecas: exigidas };
  const fecha = exigidas === NIVEIS;

  const protegidos = new Set((pedido.protegidos || []).map(minusculo));
  const banidos = new Set(pedido.banidos || []);
  const excluidos = new Set((pedido.excluidos || []).map(String));
  const minimo = Number(pedido.aprimoramento) || 0;
  const descartes = { dono: 0, manter: 0, excluido: 0, travado: 0, aprimoramento: 0, conjunto: 0,
                      principal: 0, invalido: 0, prioridade: 0, limites: 0 };

  const itens = pedido.itens || [];
  if (new Set(itens.map(it => String(it.id))).size < itens.length) return { ...saida, erro: "repetidos" };

  const listas = SLOTS.map(() => []);
  for (const it of itens) {
    const slot = SLOTS.indexOf(it.slot);
    if (slot < 0) continue;
    const dono = minusculo(it.equipadoPor), propria = doHeroi(it);
    const ocupada = !!dono || !/^(undefined|null|none|0)?$/i.test(String(it.equippedById ?? ""));
    if (!propria && (protegidos.has(dono) || (ocupada && !pedido.outros))) { descartes.dono++; continue; }
    if (pedido.manter && equipadas[it.slot] && !propria) { descartes.manter++; continue; }
    if (excluidos.has(String(it.id))) { descartes.excluido++; continue; }
    if (it.locked && !pedido.travados) { descartes.travado++; continue; }
    // arquivo sem o aprimoramento (texto, por exemplo) não tem como ser barrado
    const mais = it.enhance === null || it.enhance === undefined ? null : Number(it.enhance);
    if (mais !== null && (!(mais >= minimo) || (minimo === 15 && !(Number(it.level) >= 85)))) { descartes.aprimoramento++; continue; }
    if (banidos.has(it.set) || (fecha && !exige[ctx.indice.get(it.set)])) { descartes.conjunto++; continue; }
    const principais = pedido.mains?.[it.slot];
    if (principais?.length && !principais.includes(it.main_stat?.type)) { descartes.principal++; continue; }
    const valores = valoresDaPeca(it, pedido.reforjar), v = vetorDaPeca(pedido.base, valores);
    if (!v) { descartes.invalido++; continue; }
    const s = ctx.indice.get(it.set);
    listas[slot].push({ it, v, s: s === undefined ? -1 : s, valores });
  }

  // "Melhores %": fica o topo de cada slot pela prioridade dos substats. Peça
  // de conjunto exigido concorre só com as do mesmo conjunto: o corte não pode
  // sumir com o conjunto que a própria pessoa pediu.
  const parte = Number(pedido.melhores ?? 100) / 100, prioridade = pedido.prioridade || {};
  if (parte < 1 && STATS.some(s => prioridade[s])) {
    listas.forEach((lista, j) => {
      const grupos = new Map();
      for (const p of lista) {
        p.nota = notaDePrioridade(pedido.base, p.valores.substats, prioridade);
        const g = p.s >= 0 && exige[p.s] ? p.s : -1;
        if (!grupos.has(g)) grupos.set(g, []);
        grupos.get(g).push(p);
      }
      const ficam = new Set();
      for (const g of grupos.values()) {
        g.sort((a, b) => b.nota - a.nota);
        g.slice(0, Math.max(1, Math.ceil(g.length * parte))).forEach(p => ficam.add(p));
      }
      descartes.prioridade += lista.length - ficam.size;
      listas[j] = lista.filter(p => ficam.has(p));
    });
  }

  const porSlot = {};
  SLOTS.forEach((s, j) => { porSlot[s] = listas[j].length; });
  Object.assign(saida, { descartes, porSlot, combinacoes: listas.reduce((a, l) => a * l.length, 1) });
  const vazios = SLOTS.filter(s => !porSlot[s]);
  if (vazios.length) return { ...saida, erro: "vazio", slots: vazios };

  // Limites no valor REAL, antes da truncagem: máximo 250 aceita 250,9.
  const lor = new Float64Array(8).fill(-INF), hir = new Float64Array(8).fill(INF);
  STATS.forEach((s, t) => {
    if (!limites[s]) return;
    const [lo, hi] = limites[s];
    if (lo > -INF) lor[t] = Math.ceil(lo) / ctx.mult[t];
    if (hi < INF) hir[t] = (Math.floor(hi) + 1) / ctx.mult[t];
  });
  const custos = Array.from(ctx.setn);
  const extremos = STATS.map((_, t) => {
    const valores = custos.map((__, s) => ctx.setb[s * 8 + t]);
    return [mochila(valores, custos, true)[NIVEIS], mochila(valores, custos, false)[NIVEIS]];
  });

  // Meta que nenhuma peça alcança, olhando um atributo de cada vez. Peça que
  // não entra em build nenhuma sai antes da busca; repete porque cada saída
  // baixa o teto dos outros slots.
  for (let volta = 0; volta < 6; volta++) {
    const alto = listas.map(l => maximos(l, true)), baixo = listas.map(l => maximos(l, false));
    if (volta === 0) {
      const impossivel = [];
      for (let t = 0; t < 8; t++) {
        let teto = ctx.basev[t] + extremos[t][0], piso = ctx.basev[t] + extremos[t][1];
        for (let j = 0; j < NIVEIS; j++) { teto += alto[j][t]; piso += baixo[j][t]; }
        if (teto < lor[t] - EPS) impossivel.push({ campo: STATS[t], alcanca: Math.floor(teto * ctx.mult[t] + EPS), pedido: limites[STATS[t]][0], maximo: true });
        else if (piso >= hir[t] + EPS) impossivel.push({ campo: STATS[t], alcanca: Math.floor(piso * ctx.mult[t] + EPS), pedido: limites[STATS[t]][1], maximo: false });
      }
      if (impossivel.length) return { ...saida, erro: "impossivel", impossivel };
    }
    let saiu = 0;
    for (let j = 0; j < NIVEIS; j++) {
      const antes = listas[j].length;
      listas[j] = listas[j].filter(p => {
        for (let t = 0; t < 8; t++) {
          if (lor[t] === -INF && hir[t] === INF) continue;
          let teto = ctx.basev[t] + p.v[t] + extremos[t][0], piso = ctx.basev[t] + p.v[t] + extremos[t][1];
          for (let q = 0; q < NIVEIS; q++) if (q !== j) { teto += alto[q][t]; piso += baixo[q][t]; }
          if (teto < lor[t] - EPS || piso >= hir[t] + EPS) return false;
        }
        return true;
      });
      saiu += antes - listas[j].length;
    }
    descartes.limites += saiu;
    if (listas.some(l => !l.length)) return { ...saida, erro: "impossivel", impossivel: [] };
    if (!saiu) break;
  }

  // Ordem das peças e dos slots: não muda o resultado, só a velocidade. O slot
  // que mais varia no que foi pedido vem antes (aperta os limites cedo) e, em
  // cada slot, a peça mais promissora primeiro.
  const ordenar = STATS.includes(pedido.ordenar) || METRICAS.includes(pedido.ordenar) ? pedido.ordenar : "dmg";
  const objetivo = STATS.includes(ordenar) ? STATS.indexOf(ordenar) : 8 + METRICAS.indexOf(ordenar);
  const pedidos = STATS.map((_, t) => t).filter(t => lor[t] > -INF);
  const tmp = new Float64Array(8), met = new Float64Array(10);
  const slots = listas.map((lista, j) => {
    const alvo = lista.map(p => {
      if (objetivo < 8) return p.v[objetivo];
      for (let t = 0; t < 8; t++) tmp[t] = (p.v[t] + ctx.basev[t]) * ctx.mult[t];
      return metricas(tmp, 0, false, met)[objetivo - 8];
    });
    const nota = normalizar(alvo);
    let espalho = pedidos.length ? 0 : amplitude(alvo);
    for (const t of pedidos) {
      const coluna = lista.map(p => p.v[t]);
      espalho += amplitude(coluna);
      normalizar(coluna).forEach((x, i) => { nota[i] += x; });
    }
    const ordem = lista.map((_, i) => i).sort((a, b) => nota[b] - nota[a] || a - b);
    return { slot: j, espalho, pecas: ordem.map(i => lista[i]) };
  }).sort((a, b) => b.espalho - a.espalho || a.slot - b.slot);

  return {
    ...saida,
    ordenar,
    // `pecas[nível][índice]` traduz a resposta dos trabalhadores de volta em peças
    pecas: slots.map(s => s.pecas.map(p => p.it)),
    problema: {
      A: slots.map(s => {
        const a = new Float64Array(s.pecas.length * 8);
        s.pecas.forEach((p, i) => a.set(p.v, i * 8));
        return a;
      }),
      S: slots.map(s => Int32Array.from(s.pecas, p => p.s)),
      basev: ctx.basev, mult: ctx.mult, setb: ctx.setb, setn: ctx.setn, setd: ctx.setd,
      penetracao: ctx.penetracao, exige, limites, objetivo,
    },
  };
}

function maximos(lista, maior) {
  const v = new Float64Array(8).fill(maior ? -INF : INF);
  for (const p of lista) for (let t = 0; t < 8; t++) if (maior ? p.v[t] > v[t] : p.v[t] < v[t]) v[t] = p.v[t];
  return v;
}
function amplitude(x) {
  let a = INF, b = -INF;
  for (const v of x) { if (v < a) a = v; if (v > b) b = v; }
  return x.length ? b - a : 0;
}
function normalizar(x) {
  const amp = amplitude(x), menor = Math.min(...x);
  return x.map(v => amp > 0 ? (v - menor) / amp : 0);
}

/**
 * Maior (ou menor) bônus de conjunto possível com R peças ainda por definir,
 * para R de 0 a 6. Vale para a soma de vários conjuntos ao mesmo tempo.
 */
function mochila(valores, custos, maior) {
  const t = new Float64Array(NIVEIS + 1);
  for (let r = 1; r <= NIVEIS; r++) {
    let b = t[r - 1];
    for (let i = 0; i < valores.length; i++) {
      const v = valores[i];
      if (custos[i] > r || (maior ? v <= 0 : v >= 0)) continue;
      const x = t[r - custos[i]] + v;
      b = maior ? Math.max(b, x) : Math.min(b, x);
    }
    t[r] = b;
  }
  return t;
}

// ---------------------------------------------------------------------------
// Busca (roda nos trabalhadores)
// ---------------------------------------------------------------------------

/** Tabelas de teto e piso por nível, usadas para cortar ramos sem abri-los. */
function preparar(p) {
  const { A, S, basev, mult, setb, setn, setd, limites, objetivo } = p;
  const NS = setn.length, L = NIVEIS + 1;
  const n = Int32Array.from(S, s => s.length);
  const lor = new Float64Array(8).fill(-INF), hir = new Float64Array(8).fill(INF);
  const lof = lor.slice(), hif = hir.slice();
  const mlo = new Float64Array(10).fill(-INF), mhi = new Float64Array(10).fill(INF);
  let filtraMetrica = false;
  for (const campo in limites) {
    const [lo, hi] = limites[campo], t = STATS.indexOf(campo);
    if (t < 0) {
      const m = METRICAS.indexOf(campo);
      mlo[m] = lo; mhi[m] = hi; filtraMetrica = true;
      continue;
    }
    lof[t] = lo; hif[t] = hi;
    if (lo > -INF) lor[t] = Math.ceil(lo) / mult[t];
    if (hi < INF) hir[t] = (Math.floor(hi) + 1) / mult[t];
  }

  // Soma do melhor (e do pior) que os níveis seguintes ainda podem trazer.
  const smax = new Float64Array(L * 8), smin = new Float64Array(L * 8), resto = new Float64Array(L).fill(1);
  for (let j = NIVEIS - 1; j >= 0; j--) {
    resto[j] = resto[j + 1] * n[j];
    for (let t = 0; t < 8; t++) {
      let a = -INF, b = INF;
      for (let i = 0; i < n[j]; i++) { const x = A[j][i * 8 + t]; if (x > a) a = x; if (x < b) b = x; }
      smax[j * 8 + t] = smax[(j + 1) * 8 + t] + a;
      smin[j * 8 + t] = smin[(j + 1) * 8 + t] + b;
    }
  }
  const custos = Array.from(setn);
  const ubs = new Float64Array(8 * L), lbs = new Float64Array(8 * L);
  for (let t = 0; t < 8; t++) {
    const valores = custos.map((_, s) => setb[s * 8 + t]);
    ubs.set(mochila(valores, custos, true), t * L);
    lbs.set(mochila(valores, custos, false), t * L);
  }
  const ubd = mochila(Array.from(setd), custos, true);

  // Somas ponderadas: duas metas podem caber cada uma sozinha e não caber
  // juntas (a peça de muita velocidade não é a de muita vida). O teto da soma
  // enxerga isso; o teto de cada atributo, não.
  const metas = [];
  for (let t = 0; t < 8; t++) if (lor[t] > -INF) metas.push(t);
  if (objetivo < 8 && !metas.includes(objetivo)) metas.push(objetivo);
  const pesos = [];
  if (metas.length >= 2) {
    const esc = {};
    for (const t of metas) esc[t] = 1 / Math.max(smax[t] - smin[t] + ubs[t * L + NIVEIS], 1e-6);
    const novo = pares => { const w = new Float64Array(8); for (const [t, v] of pares) w[t] = v; pesos.push(w); };
    novo(metas.map(t => [t, esc[t]]));
    for (let a = 0; a < metas.length; a++) {
      for (let b = a + 1; b < metas.length; b++) novo([metas[a], metas[b]].map(t => [t, esc[t]]));
    }
    novo(metas.map(t => {
      const teto = basev[t] + smax[t] + ubs[t * L + NIVEIS];
      const alvo = lor[t] > -INF ? lor[t] : basev[t] + smin[t];
      return [t, esc[t] / Math.max(teto - alvo, 1e-3) * (smax[t] - smin[t] + 1e-6)];
    }));
  }
  const nW = pesos.length, W = new Float64Array(nW * 8);
  const sufw = new Float64Array(L * nW), ubw = new Float64Array(nW * L);
  pesos.forEach((w, i) => {
    W.set(w, i * 8);
    for (let j = NIVEIS - 1; j >= 0; j--) {
      let m = -INF;
      for (let q = 0; q < n[j]; q++) {
        let s = 0;
        for (let t = 0; t < 8; t++) s += A[j][q * 8 + t] * w[t];
        if (s > m) m = s;
      }
      sufw[j * nW + i] = sufw[(j + 1) * nW + i] + m;
    }
    ubw.set(mochila(custos.map((_, s) => {
      let x = 0;
      for (let t = 0; t < 8; t++) x += setb[s * 8 + t] * w[t];
      return x;
    }), custos, true), i * L);
  });
  return { ...p, NS, n, lor, hir, lof, hif, mlo, mhi, filtraMetrica, smax, smin, resto, ubs, lbs, ubd, nW, W, sufw, ubw };
}

/** Ponto em que uma fatia parou: a busca anda aos poucos e retoma daqui. */
function novoEstado(P) {
  const e = { pos: new Int32Array(NIVEIS).fill(-1), j: 0, soltas: 0, cur: new Float64Array((NIVEIS + 1) * 8),
              dano: new Float64Array(NIVEIS + 1), cont: new Int32Array(P.NS), feito: false };
  e.cur.set(P.basev, 0);
  return e;
}

/** As K melhores builds (heap mínimo): `s` notas, `c` as seis posições de cada. */
function novoTopo(K) {
  return { K, n: 0, s: new Float64Array(K), c: new Int32Array(K * NIVEIS), corte: -INF, testadas: 0, aprovadas: 0, cortadas: 0 };
}
function trocar(h, a, b) {
  const x = h.s[a]; h.s[a] = h.s[b]; h.s[b] = x;
  for (let q = 0; q < NIVEIS; q++) {
    const y = h.c[a * NIVEIS + q]; h.c[a * NIVEIS + q] = h.c[b * NIVEIS + q]; h.c[b * NIVEIS + q] = y;
  }
}
function guardar(h, nota, pos) {
  if (h.n < h.K) {
    let i = h.n++;
    h.s[i] = nota;
    for (let q = 0; q < NIVEIS; q++) h.c[i * NIVEIS + q] = pos[q];
    while (i > 0) { const p = (i - 1) >> 1; if (h.s[p] <= h.s[i]) break; trocar(h, p, i); i = p; }
  } else {
    h.s[0] = nota;
    for (let q = 0; q < NIVEIS; q++) h.c[q] = pos[q];
    for (let i = 0; ;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < h.n && h.s[l] < h.s[m]) m = l;
      if (r < h.n && h.s[r] < h.s[m]) m = r;
      if (m === i) break;
      trocar(h, m, i); i = m;
    }
  }
  if (h.n >= h.K && h.s[0] > h.corte) h.corte = h.s[0];
}

const _met = new Float64Array(10), _v = new Float64Array(8), _ub = new Float64Array(8), _lb = new Float64Array(8), _lo = new Float64Array(8);

/**
 * Anda até `nosMax` nós na árvore de combinações, começando pela peça `inicio`
 * do primeiro nível e saltando de `passo` em `passo` (é assim que os
 * trabalhadores dividem a árvore). Um ramo só é cortado quando nenhuma build
 * dele pode passar nos filtros ou superar o corte. Devolve true ao terminar.
 */
function fatia(P, e, h, inicio, passo, nosMax) {
  const { A, S, n, mult, setb, setn, setd, penetracao, exige, objetivo, NS, lor, hir, lof, hif, mlo, mhi,
          filtraMetrica, smax, smin, resto, ubs, lbs, ubd, nW, W, sufw, ubw } = P;
  const { pos, cur, dano, cont } = e;
  const L = NIVEIS + 1, usaMetrica = objetivo >= 8 || filtraMetrica;
  let j = e.j, soltas = e.soltas, nos = 0;   // soltas: peças de conjunto ainda não fechado
  _lo.set(lor);
  for (;;) {
    if (j === 0) { if (pos[0] < 0) pos[0] = inicio; else pos[0] += passo; } else pos[j]++;
    if (pos[j] >= n[j]) {
      if (j === 0) { e.j = 0; e.soltas = soltas; e.feito = true; return true; }
      j--;
      const s = S[j][pos[j]];
      if (s >= 0) { const k = setn[s], a = cont[s] % k; cont[s]--; soltas += cont[s] % k - a; }
      continue;
    }
    const s = S[j][pos[j]], a = A[j], o = j * 8, d = o + 8, ia = pos[j] * 8;
    cur[d] = cur[o] + a[ia]; cur[d + 1] = cur[o + 1] + a[ia + 1];
    cur[d + 2] = cur[o + 2] + a[ia + 2]; cur[d + 3] = cur[o + 3] + a[ia + 3];
    cur[d + 4] = cur[o + 4] + a[ia + 4]; cur[d + 5] = cur[o + 5] + a[ia + 5];
    cur[d + 6] = cur[o + 6] + a[ia + 6]; cur[d + 7] = cur[o + 7] + a[ia + 7];
    dano[j + 1] = dano[j];
    if (s >= 0) {
      const k = setn[s], x = cont[s] % k;
      cont[s]++;
      const y = cont[s] % k;
      soltas += y - x;
      if (y === 0) {   // fechou o conjunto agora
        const sb = s * 8;
        for (let t = 0; t < 8; t++) cur[d + t] += setb[sb + t];
        dano[j + 1] += setd[s];
      }
    }
    nos++;
    const prof = j + 1;
    let podar = false;
    if (prof === NIVEIS) {
      h.testadas++;
      let ok = true;
      for (let x = 0; x < NS; x++) if (cont[x] < exige[x]) { ok = false; break; }
      if (ok) for (let t = 0; t < 8; t++) {
        const x = cur[d + t] * mult[t], f = Math.floor(x + EPS);
        _v[t] = x;
        if (f < lof[t] || f > hif[t]) { ok = false; break; }
      }
      if (ok && usaMetrica) {
        metricas(_v, dano[prof], penetracao >= 0 && cont[penetracao] >= setn[penetracao], _met);
        if (filtraMetrica) for (let m = 0; m < 10; m++) if (_met[m] < mlo[m] || _met[m] > mhi[m]) { ok = false; break; }
      }
      if (ok) {
        h.aprovadas++;
        const nota = objetivo < 8 ? Math.floor(_v[objetivo] + EPS) : _met[objetivo - 8];
        if (nota > h.corte && (h.n < h.K || nota > h.s[0])) guardar(h, nota, pos);
      }
    } else {
      const r = NIVEIS - prof, R = r + soltas;
      let falta = 0;
      for (let x = 0; x < NS; x++) if (exige[x] > cont[x]) falta += exige[x] - cont[x];
      if (falta > r) podar = true;
      const corte = h.corte;
      if (!podar) {
        if (objetivo < 8) {
          _lo[objetivo] = lor[objetivo];
          if (corte > -INF) { const alvo = (corte + 1) / mult[objetivo]; if (alvo > _lo[objetivo]) _lo[objetivo] = alvo; }
        }
        for (let t = 0; t < 8; t++) {
          const x = cur[d + t], u = x + smax[d + t] + ubs[t * L + R], l = x + smin[d + t] + lbs[t * L + R];
          _ub[t] = u; _lb[t] = l;
          if (u < _lo[t] - EPS || l >= hir[t] + EPS) { podar = true; break; }
        }
      }
      if (!podar) for (let w = 0; w < nW; w++) {
        const wb = w * 8;
        let teto = sufw[prof * nW + w] + ubw[w * L + R], alvo = 0;
        for (let t = 0; t < 8; t++) { const q = W[wb + t]; if (q !== 0) { teto += q * cur[d + t]; alvo += q * _lo[t]; } }
        if (teto < alvo - 1e-7 * (1 + Math.abs(alvo))) { podar = true; break; }
      }
      if (!podar && usaMetrica) {
        // O teto da métrica só vale se ela cresce com todos os atributos, o que
        // pede tudo positivo, velocidade de 45 e dano crítico de 100 para cima.
        let cresce = _lb[3] * mult[3] >= 45 && _lb[5] * mult[5] >= 100;
        if (cresce) for (let t = 0; t < 8; t++) if (_lb[t] < 0) { cresce = false; break; }
        if (cresce) {
          for (let t = 0; t < 8; t++) _v[t] = _ub[t] * mult[t];
          metricas(_v, dano[prof] + ubd[R], penetracao >= 0 && (cont[penetracao] >= setn[penetracao] || R >= setn[penetracao]), _met);
          if (objetivo >= 8 && corte > -INF && _met[objetivo - 8] + 1 < corte + EPS) podar = true;
          if (!podar && filtraMetrica) for (let m = 0; m < 10; m++) if (_met[m] + 1 < mlo[m]) { podar = true; break; }
        }
      }
      if (podar) h.cortadas += resto[prof];
      else {
        j = prof; pos[j] = -1;
        if (nos >= nosMax) { e.j = j; e.soltas = soltas; return false; }
        continue;
      }
    }
    if (s >= 0) { const k = setn[s], x = cont[s] % k; cont[s]--; soltas += cont[s] % k - x; }
    if (nos >= nosMax) { e.j = j; e.soltas = soltas; return false; }
  }
}

/**
 * Largada: parte de builds sorteadas entre as boas peças e troca de duas em
 * duas enquanto melhora. Não prova nada, mas acha builds ótimas em instantes, e
 * o corte que ela arranja é o que faz a varredura exata andar depressa.
 */
function novaLargada(P, semente) {
  return { semente, sorteio: semente * 7919 + 17, partidas: 0, e: null, atual: -INF, a: 0, b: 1, mudou: false, testadas: 0,
           cont: new Int32Array(P.NS), base: new Float64Array(8), v: new Float64Array(8), met: new Float64Array(10), usados: new Int32Array(8) };
}
function rodarLargada(P, g, ate, guarda) {
  const { A, S, n, basev, mult, setb, setn, setd, penetracao, exige, objetivo, NS, lof, hif, mlo, mhi, filtraMetrica } = P;
  const usaMetrica = objetivo >= 8 || filtraMetrica;
  const { cont, base, v, met, usados } = g;
  const sorte = () => (g.sorteio = (g.sorteio * 16807) % 2147483647) / 2147483647;
  do {
    if (!g.e) {
      const primeira = g.semente === 0 && g.partidas === 0;
      g.partidas++;
      g.e = Array.from(n, q => primeira ? 0 : Math.floor(sorte() * sorte() * q));
      g.atual = -INF; g.a = 0; g.b = 1; g.mudou = false;
    }
    const { e, a, b } = g;
    base.set(basev);
    cont.fill(0);
    for (let j = 0; j < NIVEIS; j++) {
      if (j === a || j === b) continue;
      for (let t = 0; t < 8; t++) base[t] += A[j][e[j] * 8 + t];
      if (S[j][e[j]] >= 0) cont[S[j][e[j]]]++;
    }
    let fixos = 0;
    for (let s = 0; s < NS; s++) if (cont[s]) usados[fixos++] = s;
    let mi = e[a], mk = e[b], melhor = g.atual;
    const X = A[a], Y = A[b];
    for (let i = 0; i < n[a]; i++) {
      const sa = S[a][i], oa = i * 8;
      for (let k = 0; k < n[b]; k++) {
        const sb = S[b][k], ob = k * 8;
        let nu = fixos, dano = 0, falta = 0;
        if (sa >= 0 && cont[sa]++ === 0) usados[nu++] = sa;
        if (sb >= 0 && cont[sb]++ === 0) usados[nu++] = sb;
        for (let t = 0; t < 8; t++) v[t] = base[t] + X[oa + t] + Y[ob + t];
        for (let u = 0; u < nu; u++) {
          const s = usados[u], vezes = (cont[s] / setn[s]) | 0;
          if (!vezes) continue;
          for (let t = 0; t < 8; t++) v[t] += setb[s * 8 + t] * vezes;
          dano += setd[s] * vezes;
        }
        // quanto falta para cumprir as metas, em proporção: guia a troca
        // enquanto a build ainda não passa nos filtros
        for (let s = 0; s < NS; s++) if (exige[s] > cont[s]) falta += (exige[s] - cont[s]) * 0.25;
        const pen = penetracao >= 0 && cont[penetracao] >= setn[penetracao];
        if (sa >= 0) cont[sa]--;
        if (sb >= 0) cont[sb]--;
        for (let t = 0; t < 8; t++) {
          v[t] *= mult[t];
          const f = Math.floor(v[t] + EPS);
          if (f < lof[t]) falta += (lof[t] - f) / Math.max(1, lof[t]);
          else if (f > hif[t]) falta += (f - hif[t]) / Math.max(1, hif[t]);
        }
        if (usaMetrica && (falta === 0 || filtraMetrica)) {
          metricas(v, dano, pen, met);
          if (filtraMetrica) for (let m = 0; m < 10; m++) {
            if (met[m] < mlo[m]) falta += (mlo[m] - met[m]) / Math.max(1, mlo[m]);
            else if (met[m] > mhi[m]) falta += (met[m] - mhi[m]) / Math.max(1, mhi[m]);
          }
        }
        const nota = falta > 0 ? -falta * 1e6 : objetivo < 8 ? Math.floor(v[objetivo] + EPS) : met[objetivo - 8];
        if (falta === 0) guarda(nota, e, a, i, b, k);
        if (nota > melhor) { melhor = nota; mi = i; mk = k; }
      }
    }
    g.testadas += n[a] * n[b];
    if (melhor > g.atual) { g.atual = melhor; e[a] = mi; e[b] = mk; g.mudou = true; }
    if (++g.b === NIVEIS) {
      g.b = ++g.a + 1;
      if (g.a === NIVEIS - 1) {   // passou por todos os pares
        if (g.mudou) { g.a = 0; g.b = 1; g.mudou = false; } else g.e = null;
      }
    }
  } while (agora() < ate);
}

/** Lista das K melhores da largada, sem repetir build. */
function novoCaderno(K) {
  const builds = new Map();
  const c = {
    corte: -INF,
    guarda(nota, e, a, i, b, k) {
      if (nota <= c.corte) return;
      const pos = e.slice();
      pos[a] = i; pos[b] = k;
      builds.set(pos.join(), nota);
      if (builds.size >= K * 2) c.enxugar();
    },
    enxugar() {
      const l = [...builds].sort((x, y) => y[1] - x[1]);
      if (l.length < K) return;
      c.corte = Math.max(c.corte, l[K - 1][1]);
      if (l.length > K) { builds.clear(); for (const [p, s] of l.slice(0, K)) builds.set(p, s); }
    },
    lista: () => [...builds].map(([p, s]) => [s, p.split(",").map(Number)]),
  };
  return c;
}

const agora = () => performance.now();

raiz.MotorOtim = {
  STATS, METRICAS, SLOTS, NIVEIS, CONTRIBUICAO,
  podeReforjar, aumentos, valoresDaPeca, pontosDaPeca, notaDePrioridade,
  contexto, statsDaBuild, vestidas, montar,
  preparar, novoEstado, novoTopo, fatia, novaLargada, rodarLargada, novoCaderno,
};
})(typeof self !== "undefined" ? self : globalThis);

if (typeof module !== "undefined") module.exports = globalThis.MotorOtim;
