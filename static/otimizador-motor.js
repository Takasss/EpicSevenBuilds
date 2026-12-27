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
const METRICAS = ["cp", "ehp", "hpps", "ehpps", "dmg", "dmgps", "mcdmg", "mcdmgps", "dmgh", "dmgd", "s1", "s2", "s3"];
const NM = METRICAS.length, HAB = METRICAS.indexOf("s1");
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

// ---------------------------------------------------------------------------
// Troca de um substat com gema
// ---------------------------------------------------------------------------

// Menor e maior valor do substat novo quando o trocado tem de 1 a 6 aumentos,
// numa peça até o nível 88. Na reforjada entra ainda o ganho da reforja. A gema
// épica dá sempre o maior valor, que aqui é o da maior: o jogo não publica qual é.
const GEMAS = {
  menor: {
    speed: [[2, 3], [2, 4], [3, 5], [4, 6], [5, 7], [6, 8]], cri: [[2, 3], [2, 4], [3, 5], [4, 7], [6, 8], [7, 9]],
    cri_dmg: [[3, 4], [4, 6], [6, 9], [9, 12], [11, 13], [12, 14]], att: [[28, 40], [42, 65], [58, 86], [67, 93], [80, 110], [109, 128]],
    def: [[24, 30], [27, 52], [43, 65], [51, 68], [62, 82], [80, 94]], max_hp: [[134, 172], [200, 285], [274, 359], [321, 392], [370, 491], [477, 560]],
    pct: [[3, 5], [5, 8], [8, 11], [11, 14], [13, 15], [14, 16]],
  },
  maior: {
    speed: [[2, 4], [3, 5], [4, 6], [5, 8], [6, 9], [7, 10]], cri: [[2, 4], [3, 6], [5, 8], [7, 10], [9, 11], [10, 12]],
    cri_dmg: [[4, 7], [6, 9], [8, 12], [11, 15], [13, 16], [14, 17]], att: [[33, 47], [50, 77], [68, 101], [79, 109], [94, 129], [128, 151]],
    def: [[28, 35], [32, 61], [51, 76], [60, 80], [73, 97], [94, 111]], max_hp: [[158, 203], [235, 336], [322, 422], [378, 461], [435, 578], [561, 659]],
    pct: [[4, 8], [7, 11], [10, 14], [13, 17], [15, 18], [16, 19]],
  },
};
const FORA_DO_SLOT = { Weapon: ["def", "def_rate"], Armor: ["att", "att_rate"] };

/**
 * Trocas que o jogo aceita nesta peça: `i` é o substat que sai e `para` o que
 * entra, que pode ser o mesmo atributo com um valor melhor. gema: { tipo: "menor" |
 * "maior" | "epica", valor: 0 a 1 dentro da faixa, preservar: atributos que não
 * podem virar outro }.
 */
function trocasDaPeca(item, gema) {
  const subs = item.substats || [], mais = item.enhance ?? 15;
  // o valor novo depende dos aumentos: arquivo que não os traz fica sem troca
  if (!(Number(item.level) >= 75) || Number(mais) !== 15 || !subs.every(s => s.n >= 1)) return [];
  const tabela = GEMAS[gema.tipo === "menor" ? "menor" : "maior"], posicao = gema.tipo === "epica" ? 1 : gema.valor;
  const mexido = subs.findIndex(s => s.gema), fora = [item.main_stat?.type, ...(FORA_DO_SLOT[item.slot] || [])];
  const trocas = [];
  subs.forEach((s, i) => {
    // depois da primeira gema, só o mesmo substat pode ser trocado de novo
    if (mexido >= 0 && i !== mexido) return;
    const n = Math.min(6, Math.round(s.n));
    for (const type in CONTRIBUICAO) {
      const mesmo = type === s.type;
      if (fora.includes(type) || (!mesmo && (gema.preservar.includes(s.type) || subs.some(x => x.type === type)))) continue;
      const [menor, maior] = (tabela[type] || tabela.pct)[n - 1];
      const value = Math.floor(menor + (maior - menor) * posicao) + (Number(item.level) === 90 ? REFORJA_SUB[type][n] : 0);
      // no mesmo atributo vale o maior entre o antigo e o novo: só interessa se subir
      if (!mesmo || value > s.value) trocas.push({ i, para: { type, value, n, gema: true } });
    }
  });
  return trocas;
}

/** A peça como fica depois da troca. `troca` guarda o que saiu, para a tela contar. */
function comTroca(item, { i, para }) {
  return { ...item, troca: { i, de: item.substats[i], para }, substats: item.substats.map((s, q) => q === i ? para : s) };
}

/**
 * As trocas que podem ajudar no que foi pedido, cada uma com o que muda nos oito
 * atributos (`d`). Sai a que perde para outra da mesma peça; no empate fica a que
 * joga fora o substat de menos pontos. `sobe`: atributos em que mais é sempre
 * melhor; `exato`: os que têm máximo, em que menos também pode servir.
 */
function trocasUteis(base, p, gema, sobe, exato) {
  const lista = trocasDaPeca(p.it, gema).map(troca => {
    const { i, para } = troca, d = new Float64Array(8), sai = p.valores.substats[i];
    const somar = (type, valor) => { const c = CONTRIBUICAO[type]; if (c) d[c[0]] += c[1] ? valor / 100 * Number(base[STATS[c[0]]]) : valor; };
    somar(para.type, para.value + (p.valores.reforjada ? REFORJA_SUB[para.type][para.n] : 0));
    somar(sai.type, -Number(sai.value));
    return { troca, d, perde: Number(sai.value) * (PONTOS[sai.type] || 0) };
  }).sort((a, b) => a.perde - b.perde);
  const vence = (a, b) => sobe.every(t => a[t] >= b[t] - EPS) && exato.every(t => Math.abs(a[t] - b[t]) <= EPS);
  const nada = new Float64Array(8);
  return lista.filter((x, i) => !vence(nada, x.d) && !lista.some((y, q) => q !== i && vence(y.d, x.d) && (q < i || !vence(x.d, y.d))));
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

// Dano por habilidade: três blocos de HAB_CAMPOS números, um por habilidade, com
// [modo, Ataque, Vida, Defesa, aumento de dano (1 = nenhum), o mesmo por ponto de
//  Velocidade, fator da defesa do alvo, esse fator com o conjunto Penetração, dano
//  crítico do buff, dano crítico da habilidade, extra de Ataque, de Vida, de Defesa]
const HAB_CAMPOS = 13, FORCA_DO_GOLPE = 1960 / 1050, SUPORTE = 1, NORMAL = 2, CRITICO = 3, MEDIO = 4;

/**
 * Reduz as habilidades do herói, o alvo e os buffs aos números acima.
 *
 * golpe = (Ataque·rate + Vida·k + Defesa·k) · 1960/1050 · pow · (1 + aprimoramentos)
 *         · elemento · alvo marcado · (1 + Velocidade·k + condição + Fúria + Torrent)
 *         · crítico ÷ (defesa do alvo ÷ 300 + 1)
 * O dano adicional entra depois, sem crítico nem pow, e ignora 70% da defesa.
 *
 * lista: três habilidades de /api/otimizador/opcoes (ou null); alvo: { defesa,
 * quebrada, marcado, elemento, ataque, critico, golpe: "medio" | "critico" };
 * efeitos: qual efeito mostrar de cada uma ("dano", "cura", "barreira"…).
 */
function danoDasHabilidades(lista, alvo, efeitos) {
  const h = new Float64Array(3 * HAB_CAMPOS), ataque = 1 + (alvo.ataque || 0), defesa = alvo.defesa * (alvo.quebrada ? 0.3 : 1);
  const fator = furado => 1 / (defesa * (1 - furado) / 300 + 1);
  (lista || []).forEach((efeito, k) => {
    const x = efeito?.find(e => e.tipo === efeitos?.[k]) || efeito?.[0], o = k * HAB_CAMPOS;
    if (!x) return;
    if (x.tipo !== "dano") { h.set([SUPORTE, (x.atk || 0) * ataque, x.hp || 0, x.def || 0], o); return; }
    const m = FORCA_DO_GOLPE * x.pow * (1 + (x.melhoria || 0)) * (alvo.elemento ? 1.1 : 1) * (alvo.marcado ? 1.15 : 1);
    const extra = FORCA_DO_GOLPE * fator(0.7), fura = x.penetra || 0;
    h.set([!x.critico ? NORMAL : x.critico === "sempre" || alvo.golpe === "critico" ? CRITICO : MEDIO,
      ((x.rate || 0) * ataque) * m, (x.hp || 0) * m, (x.def || 0) * m, 1 + (x.aumento || 0), x.spd || 0,
      fator(fura), fator(1 - (1 - fura) * (x.alvos === 1 ? 0.85 : 1)), alvo.critico || 0, x.dano_critico || 0,
      (x.extra_atk || 0) * ataque * extra, (x.extra_hp || 0) * extra, (x.extra_def || 0) * extra], o);
  });
  return h;
}

const DEFESA_ALVO = 1500;
const MULT_PENETRACAO = (DEFESA_ALVO / 300 + 1) / (0.00283333 * DEFESA_ALVO + 1);

/**
 * As dez métricas, com as truncagens de `calcular_metricas` do Python, e o dano
 * das habilidades quando vem `hab`. A folga mínima no piso deixa o resultado igual
 * seja qual for a ordem em que as peças foram somadas (999,9999999999 e 1000 são o
 * mesmo número aqui).
 */
function metricas(v, dano, penetracao, saida, hab) {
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
  if (hab) for (let k = 0; k < 3; k++) {
    const o = k * HAB_CAMPOS, modo = hab[o];
    if (!modo) { saida[HAB + k] = 0; continue; }
    const forca = hab[o + 1] * atk + hab[o + 2] * hp + hab[o + 3] * def;
    if (modo === SUPORTE) { saida[HAB + k] = piso(forca); continue; }
    const critico = Math.min(chd + hab[o + 8], 3.5) + hab[o + 9];
    const golpe = modo === NORMAL ? 1 : modo === CRITICO ? critico : chc * critico + 1 - chc;
    saida[HAB + k] = piso(forca * (hab[o + 4] + hab[o + 5] * spd + dano) * golpe * hab[o + (penetracao ? 7 : 6)]
      + hab[o + 10] * atk + hab[o + 11] * hp + hab[o + 12] * def);
  }
  return saida;
}

/**
 * A pontuação `m` sem arredondar e sem os limites do crítico. Só com somas e
 * produtos, ela sobe em linha reta em cada atributo e nunca mais devagar quando os
 * outros crescem: é o que deixa calcular um teto para as gemas.
 */
function pontuacaoLivre(m, v, dano, penetracao, hab) {
  const atk = v[0], hp = v[1], def = v[2], vel = v[3] / 1000, chc = v[4] / 100, chd = v[5] / 100;
  if (m >= HAB) {
    const o = (m - HAB) * HAB_CAMPOS, modo = hab[o], forca = hab[o + 1] * atk + hab[o + 2] * hp + hab[o + 3] * def;
    if (modo <= SUPORTE) return modo * forca;
    const critico = chd + hab[o + 8] + hab[o + 9], golpe = modo === NORMAL ? 1 : modo === CRITICO ? critico : 1 + chc * (critico - 1);
    return forca * (hab[o + 4] + hab[o + 5] * v[3] + dano) * golpe * hab[o + (penetracao ? 7 : 6)] + hab[o + 10] * atk + hab[o + 11] * hp + hab[o + 12] * def;
  }
  if (m === 0) return ((atk + atk * chc * chd) * 1.6 * (1 + (v[3] - 45) * 0.02) + hp + def * 9.3) * (1 + (v[6] + v[7]) / 400);
  if (m < 4) return m === 2 ? hp * vel : hp * (def / 300 + 1) * (m === 3 ? vel : 1);
  const mult = (penetracao ? MULT_PENETRACAO : 1) * (1 + dano);
  if (m >= 8) return chd * (m === 8 ? hp / 10 : def) * mult;
  return (m < 6 ? atk * (1 + chc * (chd - 1)) : atk * chd) * mult * (m % 2 ? vel : 1);
}
/** Onde o dano crítico para de contar em cada pontuação: 350%, já com o buff nas habilidades. */
const limiteDoCritico = (m, hab) => m >= HAB ? 350 - 100 * hab[(m - HAB) * HAB_CAMPOS + 8] : 350;

/**
 * Tudo o que depende só do herói: atributos base com bônus, multiplicadores
 * finais e a tabela de conjuntos em números. A porcentagem de peça e de
 * conjunto incide sempre sobre a base pura; os `_final_pct` multiplicam no fim.
 */
function contexto(base, conjuntos, bonus, hab) {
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
  return { base, basev, mult, conjuntos, ns, setb, setn, setd, indice, penetracao, valido, hab: hab || null };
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
  let score = 0;
  for (const item of itens) {
    const v = item && vetorDaPeca(ctx.base, valoresDaPeca(item, reforjar));
    if (item) score += Math.round(pontosDaPeca(item, reforjar));   // arredondado por peça: bate com a soma dos cartões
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
  const m = metricas(soma, dano, p >= 0 && cont[p] >= ctx.setn[p], new Float64Array(NM), ctx.hab);
  const saida = { conjuntos: ativos, contagem, score };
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
 *   manter, protegidos, reforjar, prioridade, melhores, habilidades, gemas }
 * `habilidades` vem de `danoDasHabilidades`; `gemas` é o que `trocasDaPeca` pede,
 * mais `max`, o número de gemas que cada build pode usar.
 */
function montar(pedido) {
  const ctx = contexto(pedido.base, pedido.conjuntos, pedido.bonus, pedido.habilidades);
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

  const ordenar = STATS.includes(pedido.ordenar) || METRICAS.includes(pedido.ordenar) ? pedido.ordenar : "dmg";
  const gemas = Math.min(NIVEIS, Number(pedido.gemas?.max) || 0);
  if (gemas) {
    const sobe = new Set(dependeDe(ordenar, ctx.hab)), exato = new Set();
    for (const c in limites) {
      if (limites[c][0] > -INF) dependeDe(c, ctx.hab).forEach(t => sobe.add(t));
      if (limites[c][1] < INF) dependeDe(c, ctx.hab).forEach(t => exato.add(t));
    }
    for (const lista of listas) for (const p of lista) p.trocas = trocasUteis(pedido.base, p, pedido.gemas, [...sobe], [...exato]);
    saida.comTroca = listas.reduce((a, l) => a + l.filter(p => p.trocas.length).length, 0);
  }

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
    // o que as gemas podem somar (e tirar) de cada atributo, na melhor das hipóteses
    const mais = STATS.map((_, t) => alcanceDasGemas(listas, t, gemas, 1)), menos = STATS.map((_, t) => -alcanceDasGemas(listas, t, gemas, -1));
    if (volta === 0) {
      const impossivel = [];
      for (let t = 0; t < 8; t++) {
        let teto = ctx.basev[t] + extremos[t][0] + mais[t], piso = ctx.basev[t] + extremos[t][1] + menos[t];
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
          let teto = ctx.basev[t] + p.v[t] + extremos[t][0] + mais[t], piso = ctx.basev[t] + p.v[t] + extremos[t][1] + menos[t];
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
  const objetivo = STATS.includes(ordenar) ? STATS.indexOf(ordenar) : 8 + METRICAS.indexOf(ordenar);
  const pedidos = STATS.map((_, t) => t).filter(t => lor[t] > -INF);
  const tmp = new Float64Array(8), met = new Float64Array(NM);
  const slots = listas.map((lista, j) => {
    const alvo = lista.map(p => {
      if (objetivo < 8) return p.v[objetivo];
      for (let t = 0; t < 8; t++) tmp[t] = (p.v[t] + ctx.basev[t]) * ctx.mult[t];
      return metricas(tmp, 0, false, met, ctx.hab)[objetivo - 8];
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
    trocas: slots.map(s => s.pecas.map(p => (p.trocas || []).map(x => x.troca))),
    problema: {
      A: slots.map(s => {
        const a = new Float64Array(s.pecas.length * 8);
        s.pecas.forEach((p, i) => a.set(p.v, i * 8));
        return a;
      }),
      S: slots.map(s => Int32Array.from(s.pecas, p => p.s)),
      basev: ctx.basev, mult: ctx.mult, setb: ctx.setb, setn: ctx.setn, setd: ctx.setd,
      penetracao: ctx.penetracao, exige, limites, objetivo,
      // o dano por habilidade custa tempo: só vai quando o pedido depende dele
      hab: [ordenar, ...Object.keys(limites)].some(c => METRICAS.indexOf(c) >= HAB) ? ctx.hab || new Float64Array(3 * HAB_CAMPOS) : null,
      gemas: saida.comTroca ? {
        max: gemas,
        ini: slots.map(s => { let n = 0; return Int32Array.from([0, ...s.pecas.map(p => n += p.trocas.length)]); }),
        d: slots.map(s => Float64Array.from(s.pecas.flatMap(p => p.trocas.flatMap(x => Array.from(x.d))))),
      } : null,
    },
  };
}

/** Atributos que entram na conta de cada pontuação. */
const DEPENDE = { cp: [0, 1, 2, 3, 4, 5, 6, 7], ehp: [1, 2], hpps: [1, 3], ehpps: [1, 2, 3], dmg: [0, 4, 5], dmgps: [0, 3, 4, 5],
                  mcdmg: [0, 5], mcdmgps: [0, 3, 5], dmgh: [1, 5], dmgd: [2, 5] };
function dependeDe(campo, hab) {
  const t = STATS.indexOf(campo), k = METRICAS.indexOf(campo) - HAB;
  if (t >= 0) return [t];
  if (k < 0) return DEPENDE[campo];
  if (!hab || !hab[k * HAB_CAMPOS]) return [];
  const h = hab.subarray(k * HAB_CAMPOS, (k + 1) * HAB_CAMPOS), usa = [];
  for (let q = 0; q < 3; q++) if (h[1 + q] || h[10 + q]) usa.push(q);
  if (h[5]) usa.push(3);
  if (h[0] === MEDIO) usa.push(4);
  if (h[0] >= CRITICO) usa.push(5);
  return usa;
}

/** O máximo que `quantas` gemas somam (sinal 1) ou tiram (sinal -1) de um atributo. */
function alcanceDasGemas(listas, t, quantas, sinal) {
  if (!quantas) return 0;
  return listas.map(l => l.reduce((a, p) => p.trocas.reduce((b, x) => Math.max(b, x.d[t] * sinal), a), 0))
    .sort((a, b) => b - a).slice(0, quantas).reduce((a, b) => a + b, 0);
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
  const mlo = new Float64Array(NM).fill(-INF), mhi = new Float64Array(NM).fill(INF);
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
  return { ...p, NS, n, lor, hir, lof, hif, mlo, mhi, filtraMetrica, smax, smin, resto, ubs, lbs, ubd, nW, W, sufw, ubw,
           gemas: p.gemas && prepararGemas(p, n, lor, hir, mlo, mhi, nW, W, t => basev[t] + lbs[t * L + NIVEIS], t => basev[t] + smax[t] + ubs[t * L + NIVEIS]) };
}

/**
 * O que as gemas podem render, para os cortes: de cada peça (`mais`, `menos` e
 * `peso`) e da melhor peça de cada nível (os mesmos com `Nivel`). `semPecas(t)` é
 * o menor valor do atributo t numa build de peças vazias, e `noMaximo(t)` o maior que
 * uma build alcança sem gemas.
 */
function prepararGemas({ gemas, objetivo, hab, A, mult }, n, lor, hir, mlo, mhi, nW, W, semPecas, noMaximo) {
  _escolhidas.fill(0);   // o tamanho das faixas muda com G.max: restos da busca anterior afrouxariam os cortes
  const G = { ...gemas, mais: [], menos: [], peso: [], maisNivel: [], menosNivel: [], pesoNivel: [] };
  // A troca tira no máximo o que a peça tem: nenhuma chega a contribuir com menos
  // que zero, e assim os limites da velocidade e do dano crítico valem para todas.
  G.cresce = STATS.every((_, t) => semPecas(t) * mult[t] >= (t === 3 ? 45 : t === 5 ? 100 : 0));
  for (let j = 0; j < NIVEIS; j++) {
    const { [j]: ini } = gemas.ini, { [j]: d } = gemas.d;
    const mais = new Float64Array(n[j] * 8), menos = new Float64Array(n[j] * 8), peso = new Float64Array(n[j] * nW);
    const mn = new Float64Array(8), nn = new Float64Array(8), pn = new Float64Array(nW);
    for (let i = 0; i < n[j]; i++) for (let o = ini[i]; o < ini[i + 1]; o++) {
      for (let t = 0; t < 8; t++) {
        const x = d[o * 8 + t];
        if (x > mais[i * 8 + t]) { mais[i * 8 + t] = x; if (x > mn[t]) mn[t] = x; }
        if (-x > menos[i * 8 + t]) { menos[i * 8 + t] = -x; if (-x > nn[t]) nn[t] = -x; }
        if (A[j][i * 8 + t] + x < -EPS) G.cresce = false;
      }
      for (let w = 0; w < nW; w++) {
        let x = 0;
        for (let t = 0; t < 8; t++) x += d[o * 8 + t] * W[w * 8 + t];
        if (x > peso[i * nW + w]) { peso[i * nW + w] = x; if (x > pn[w]) pn[w] = x; }
      }
    }
    G.mais.push(mais); G.menos.push(menos); G.peso.push(peso);
    G.maisNivel.push(mn); G.menosNivel.push(nn); G.pesoNivel.push(pn);
  }
  const todos = STATS.map((_, t) => t), alvo = objetivo >= 8 ? dependeDe(METRICAS[objetivo - 8], hab) : [];
  G.sobem = todos.filter(t => G.maisNivel.some(m => m[t] > 0));       // atributos que alguma troca aumenta
  G.descem = todos.filter(t => G.menosNivel.some(m => m[t] > 0) && (!G.cresce || hir[t] < INF));
  G.metas = G.sobem.filter(t => lor[t] > -INF);
  G.alvo = alvo.filter(t => G.sobem.includes(t));
  // sobem.slice(0, naFrente) são os que podem reprovar um ramo sozinhos
  G.sobem.sort((a, b) => (lor[b] > -INF || b === objetivo) - (lor[a] > -INF || a === objetivo) || a - b);
  G.naFrente = G.sobem.filter(t => lor[t] > -INF || t === objetivo).length;
  // `suf`: as G.max maiores melhoras entre os níveis de `prof` em diante
  const K = G.max;
  G.suf = new Float64Array((NIVEIS + 1) * 8 * K);
  G.folga = new Float64Array(8);
  for (let prof = 0; prof < NIVEIS; prof++) for (const t of G.sobem) {
    G.suf.set(G.maisNivel.slice(prof).map(m => m[t]).sort((a, b) => b - a).slice(0, K), (prof * 8 + t) * K);
  }
  for (const t of G.sobem) for (let q = 0; q < K; q++) G.folga[t] += G.suf[t * K + q];
  G.folgaPeso = Float64Array.from({ length: nW }, (_, w) => G.pesoNivel.map(m => m[w]).sort((a, b) => b - a).slice(0, K).reduce((a, b) => a + b, 0));
  // repartir as gemas entre os atributos aperta o teto, mas com muitos sai caro
  let contas = 1;
  for (let q = 1; q < G.alvo.length; q++) contas = contas * (G.max + q) / q;
  G.repartir = G.alvo.length > 0 && contas <= 40;
  // Réguas: o que uma build precisa alcançar, com um teto simples para cada troca.
  // `m` é a pontuação, ou -1 - t para o atributo t. A primeira é a do objetivo. Filtro de
  // máximo é régua `avesso`: mede com o sinal trocado o menor valor que ainda dá para ter.
  const reguas = [];
  G.temObjetivo = objetivo < 8 || G.cresce;
  if (G.temObjetivo) reguas.push([objetivo < 8 ? -1 - objetivo : objetivo - 8, 0]);
  for (const t of G.metas) reguas.push([-1 - t, lor[t] * mult[t]]);
  for (const t of todos) if (noMaximo(t) + G.folga[t] >= hir[t]) reguas.push([-1 - t, -hir[t] * mult[t], 1]);
  if (G.cresce) {
    mlo.forEach((lo, m) => { if (lo > -INF) reguas.push([m, lo]); });
    mhi.forEach((hi, m) => { if (hi < INF) reguas.push([m, -hi, 1]); });
  }
  G.nR = reguas.length;
  G.regua = Int32Array.from(reguas, r => r[0]);
  G.pede = Float64Array.from(reguas, r => r[1] - 1e-6 * (1 + Math.abs(r[1])));
  G.avesso = Uint8Array.from(reguas, r => r[2] || 0);
  return G;
}

/** Ponto em que uma fatia parou: a busca anda aos poucos e retoma daqui. */
function novoEstado(P) {
  const e = { pos: new Int32Array(NIVEIS).fill(-1), j: 0, soltas: 0, cur: new Float64Array((NIVEIS + 1) * 8),
              dano: new Float64Array(NIVEIS + 1), cont: new Int32Array(P.NS), feito: false };
  e.cur.set(P.basev, 0);
  return e;
}

// Cada peça de uma build vira um número só: a posição dela e a troca (0 é nenhuma).
const TROCAS = 64, SEM_TROCA = new Int32Array(NIVEIS);
const lerPeca = codigo => [codigo >> 6, (codigo & 63) - 1];

/** As K melhores builds (heap mínimo): `s` notas, `c` as seis peças de cada. */
function novoTopo(K) {
  return { K, n: 0, s: new Float64Array(K), c: new Int32Array(K * NIVEIS), corte: -INF, testadas: 0, aprovadas: 0, cortadas: 0 };
}
function trocar(h, a, b) {
  const x = h.s[a]; h.s[a] = h.s[b]; h.s[b] = x;
  for (let q = 0; q < NIVEIS; q++) {
    const y = h.c[a * NIVEIS + q]; h.c[a * NIVEIS + q] = h.c[b * NIVEIS + q]; h.c[b * NIVEIS + q] = y;
  }
}
function guardar(h, nota, pos, troca) {
  if (h.n < h.K) {
    let i = h.n++;
    h.s[i] = nota;
    for (let q = 0; q < NIVEIS; q++) h.c[i * NIVEIS + q] = pos[q] * TROCAS + troca[q];
    while (i > 0) { const p = (i - 1) >> 1; if (h.s[p] <= h.s[i]) break; trocar(h, p, i); i = p; }
  } else {
    h.s[0] = nota;
    for (let q = 0; q < NIVEIS; q++) h.c[q] = pos[q] * TROCAS + troca[q];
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

const _met = new Float64Array(NM), _v = new Float64Array(8), _ub = new Float64Array(8), _lb = new Float64Array(8), _lo = new Float64Array(8);

// ---------------------------------------------------------------------------
// Gemas dentro da busca. A árvore continua sendo só de peças: em cada build
// completa procura-se a melhor maneira de gastar até `max` gemas, uma por peça.
// ---------------------------------------------------------------------------

const _seis = new Float64Array(NIVEIS), _somas = new Float64Array(8 * (NIVEIS + 1)), _sem = new Float64Array(8);
const _escolhidas = new Float64Array((NIVEIS + 1) * 8 * NIVEIS);
/** Junta a peça do nível `prof - 1` às G.max maiores melhoras do atributo t entre as peças já escolhidas. */
function anotarPeca(G, pos, prof, t) {
  const K = G.max, x = G.mais[prof - 1][pos[prof - 1] * 8 + t], d = (prof * 8 + t) * K, o = d - 8 * K;
  let i = 0;
  while (i < K && _escolhidas[o + i] >= x) { _escolhidas[d + i] = _escolhidas[o + i]; i++; }
  if (i < K) _escolhidas[d + i] = x;
  for (i++; i < K; i++) _escolhidas[d + i] = _escolhidas[o + i - 1];
}
/** _somas[t]: o máximo que 0, 1, 2… gemas somam no atributo t, com as peças escolhidas até `prof`. Devolve o total. */
function somarGemas(G, prof, t) {
  const K = G.max, o = t * (NIVEIS + 1);
  let i = (prof * 8 + t) * K, k = i, x = 0;
  for (let g = 1; g <= K; g++) _somas[o + g] = x += _escolhidas[i] >= G.suf[k] ? _escolhidas[i++] : G.suf[k++];
  return x;
}
/** Põe em ordem decrescente o que cada nível pode render: peça escolhida até `prof`, a melhor do nível daí em diante. */
function ordenarNiveis(daPeca, doNivel, pos, prof, passo, t) {
  for (let q = 0; q < NIVEIS; q++) {
    const x = q < prof ? daPeca[q][pos[q] * passo + t] : doNivel[q][t];
    let i = q;
    while (i > 0 && _seis[i - 1] < x) { _seis[i] = _seis[i - 1]; i--; }
    _seis[i] = x;
  }
}
function somaDosMaiores(quantos) {
  let x = 0;
  for (let g = 0; g < quantos; g++) x += _seis[g];
  return x;
}

/**
 * Maior pontuação possível quando cada gema melhora um atributo só: experimenta
 * todas as repartições de `livres` gemas entre os atributos do objetivo. `_v` já
 * traz o teto dos outros atributos e `_sem` o teto sem gema. Para assim que passa
 * do corte, porque aí o ramo fica de qualquer jeito.
 */
function repartir(P, i, livres, dano, pen, corte) {
  const G = P.gemas, t = G.alvo[i], o = t * (NIVEIS + 1), ultimo = i === G.alvo.length - 1;
  for (let g = livres; g >= 0; g--) {
    _v[t] = (_sem[t] + _somas[o + g]) * P.mult[t];
    if (!ultimo) { if (repartir(P, i + 1, livres - g, dano, pen, corte)) return true; continue; }
    metricas(_v, dano, pen, _met, P.hab);
    return _met[P.objetivo - 8] + 1 >= corte + EPS;
  }
  return false;
}

const REGUAS = 1 + 2 * 8 + 2 * NM;
const _pilha = new Float64Array(8 * (NIVEIS + 1)), _ganho = new Float64Array(REGUAS * (NIVEIS + 1));
// medida das trocas, uma por nível em que ela é refeita (veja descerGemas)
const MEDIDAS = Array.from({ length: NIVEIS }, () => ({
  sobra: new Float64Array(REGUAS * (NIVEIS + 1) * (NIVEIS + 1)), rende: new Float64Array(REGUAS * NIVEIS * TROCAS), ordem: new Int32Array(NIVEIS * TROCAS),
}));
const _jeitos = new Float64Array(NIVEIS + 1).fill(1);   // de quantas maneiras dá para mexer nas peças de cada nível em diante
const _alto = new Float64Array(8), _baixo = new Float64Array(8), _ganha = new Float64Array(8), _perde = new Float64Array(8);
const _usa = new Int32Array(NIVEIS), _melhorUso = new Int32Array(NIVEIS), _mg = new Float64Array(NM), _vg = new Float64Array(8);
let _melhorNota = -INF, _tetoNota = INF, _danoG = 0, _penG = false, _passos = 0, _limite = INF;

/** Nota da soma guardada em _pilha[o], ou -INF se ela não passa nos filtros. */
function notaDaSoma(P, o) {
  for (let t = 0; t < 8; t++) {
    const x = _pilha[o + t] * P.mult[t], f = Math.floor(x + EPS);
    if (f < P.lof[t] || f > P.hif[t]) return -INF;
    _vg[t] = x;
  }
  if (P.objetivo < 8 && !P.filtraMetrica) return Math.floor(_vg[P.objetivo] + EPS);
  metricas(_vg, _danoG, _penG, _mg, P.hab);
  if (P.filtraMetrica) for (let m = 0; m < NM; m++) if (_mg[m] < P.mlo[m] || _mg[m] > P.mhi[m]) return -INF;
  return P.objetivo < 8 ? Math.floor(_vg[P.objetivo] + EPS) : _mg[P.objetivo - 8];
}

/** Soma das `quantas` maiores mudanças do atributo t entre as peças do nível `q` em diante. */
function maioresMudancas(daPeca, pos, q, quantas, t) {
  _seis.fill(0);
  for (let c = 0; q < NIVEIS; q++, c++) {
    const x = daPeca[q][pos[q] * 8 + t];
    let i = c;
    while (i > 0 && _seis[i - 1] < x) { _seis[i] = _seis[i - 1]; i--; }
    _seis[i] = x;
  }
  return somaDosMaiores(quantas);
}

/**
 * Mede cada troca das peças do nível `q0` em diante em cada régua (`rende`): quanto ela
 * pode somar, no máximo, sejam quais forem as outras, com `livres` gemas para gastar. O
 * ganho conta com os outros atributos no ponto mais alto que as gemas alcançam e a
 * perda, no mais baixo; na régua do avesso é o contrário. `sobra` junta as melhores
 * peças de cada nível em diante, e `ordem` põe na frente as trocas que mais rendem para
 * o objetivo.
 */
function medirTrocas(P, pos, q0, livres) {
  const { mult, hab, gemas: G } = P, { nR } = G, L = NIVEIS + 1, soma = q0 * 8, aqui = q0 * REGUAS;
  const { sobra: _sobra, rende: _rende, ordem: _ordem } = MEDIDAS[q0];
  _passos += 40;
  for (let k = 0; k < nR; k++) {
    const m = G.regua[k], avesso = G.avesso[k];
    if (m < 0) {
      const t = -1 - m;
      _ganha.fill(0); _ganha[t] = avesso ? -1 : 1; _perde.set(_ganha);
      _ganho[aqui + k] = _pilha[soma + t] * mult[t] * _ganha[t];
    } else {
      const teto = limiteDoCritico(m, hab);
      for (let t = 0; t < 8; t++) {
        const x = _pilha[soma + t] * mult[t], lim = t === 4 ? 100 : t === 5 ? teto : INF;
        const alto = x + maioresMudancas(G.mais, pos, q0, livres, t) * mult[t];
        _alto[t] = Math.min(lim, alto);
        _baixo[t] = Math.min(lim, x - maioresMudancas(G.menos, pos, q0, livres, t) * mult[t]);
        _vg[t] = Math.min(lim, x);
        // passou do limite: nem subir nem descer conta. No avesso, descer sempre conta,
        // e subir só quando nem todas as gemas juntas chegam ao limite.
        _ganha[t] = avesso ? (alto <= lim ? 1 : 0) : x < lim ? 1 : 0;
        _perde[t] = avesso ? 1 : _ganha[t];
      }
      _ganho[aqui + k] = pontuacaoLivre(m, _vg, _danoG, _penG, hab);
      const alto = pontuacaoLivre(m, _alto, _danoG, _penG, hab), baixo = pontuacaoLivre(m, _baixo, _danoG, _penG, hab);
      let arredondar = 2;   // o piso da nota e o do dano, que algumas multiplicam pela velocidade
      for (let t = 0; t < 8; t++) if (_perde[t]) {
        _alto[t]--; _baixo[t]--;
        const noAlto = alto - pontuacaoLivre(m, _alto, _danoG, _penG, hab), noBaixo = baixo - pontuacaoLivre(m, _baixo, _danoG, _penG, hab);
        _alto[t]++; _baixo[t]++;
        if (avesso) {
          if (t === 3 || t > 4) arredondar += noAlto;   // atributos que entram na conta sem a parte quebrada
          _ganha[t] *= -noBaixo; _perde[t] = -noAlto;
        } else { _ganha[t] = noAlto; _perde[t] = noBaixo; }
      }
      if (avesso) _ganho[aqui + k] = arredondar - _ganho[aqui + k];
    }
    for (let q = q0; q < NIVEIS; q++) {
      const D = G.d[q], ini = G.ini[q][pos[q]], n = G.ini[q][pos[q] + 1] - ini;
      let melhor = 0;
      for (let x = 0; x < n; x++) {
        let r = 0;
        for (let t = 0; t < 8; t++) { const y = D[(ini + x) * 8 + t]; if (y !== 0) r += y * mult[t] * (y > 0 ? _ganha[t] : _perde[t]); }
        _rende[(q * TROCAS + x) * REGUAS + k] = r;
        if (r > melhor) melhor = r;
      }
      _seis[q] = melhor;
    }
    for (let q = NIVEIS - 1; q >= q0; q--) {
      const x = _seis[q], o = (q * L) * REGUAS + k, d = o + L * REGUAS;
      _sobra[o] = 0;
      for (let g = 1; g <= livres; g++) {   // as g maiores entre esta peça e as seguintes
        const sem = _sobra[d + g * REGUAS], com = _sobra[d + (g - 1) * REGUAS] + x;
        _sobra[o + g * REGUAS] = sem > com ? sem : com;
      }
    }
  }
  for (let q = q0; q < NIVEIS; q++) {
    const n = G.ini[q][pos[q] + 1] - G.ini[q][pos[q]], o = q * TROCAS;
    for (let x = 0; x < n; x++) {
      const r = nR ? _rende[(o + x) * REGUAS] : 0;
      let i = x;
      while (i > 0 && _rende[(o + _ordem[o + i - 1]) * REGUAS] < r) { _ordem[o + i] = _ordem[o + i - 1]; i--; }
      _ordem[o + i] = x;
    }
  }
}

/** Gastando `livres` gemas do nível `q` em diante, alguma régua já fica sem jeito de ser cumprida? */
function semSaida(G, q, livres, sobra) {
  const { nR, pede, temObjetivo } = G, a = q * REGUAS, s = (q * (NIVEIS + 1) + livres) * REGUAS;
  for (let k = temObjetivo ? 1 : 0; k < nR; k++) if (_ganho[a + k] + sobra[s + k] < pede[k]) return true;
  return temObjetivo && _ganho[a] + sobra[s] < precisaDe();
}

/**
 * Experimenta pôr mais `livres` gemas nas peças do nível `q` em diante. A medida das
 * trocas (`medida`) supõe todas as gemas em cada atributo ao mesmo tempo, e no Poder,
 * que multiplica quatro deles, isso é otimismo demais: quando ainda há muito o que
 * experimentar, ela é refeita com as peças e as gemas que restam.
 */
function descerGemas(P, pos, q, livres, medida) {
  const o = q * 8, d = o + 8, G = P.gemas;
  if (++_passos > _limite) return;
  if (!livres) {
    const nota = notaDaSoma(P, o);
    if (nota > _melhorNota) { _melhorNota = nota; _melhorUso.set(_usa); }
    return;
  }
  if (q + livres > NIVEIS) return;   // sobraria gema: a conta com menos delas já foi feita
  if (_melhorNota + 1 > _tetoNota || semSaida(G, q, livres, MEDIDAS[medida].sobra)) return;
  if (q > medida && livres > 1 && _jeitos[q] >= 150) {
    medirTrocas(P, pos, q, livres);
    medida = q;
    if (semSaida(G, q, livres, MEDIDAS[q].sobra)) return;
  }
  const { sobra: _sobra, rende: _rende, ordem: _ordem } = MEDIDAS[medida];
  const { nR, temObjetivo } = G, a = q * REGUAS, b = a + REGUAS, depois = ((q + 1) * (NIVEIS + 1) + livres - 1) * REGUAS;
  const D = G.d[q], ini = G.ini[q][pos[q]], n = G.ini[q][pos[q] + 1] - ini;
  for (let i = 0; i < n; i++) {
    const x = _ordem[q * TROCAS + i], r = (q * TROCAS + x) * REGUAS;
    if (temObjetivo && _ganho[a] + _rende[r] + _sobra[depois] < precisaDe()) break;   // daqui em diante rendem ainda menos
    for (let t = 0; t < 8; t++) _pilha[d + t] = _pilha[o + t] + D[(ini + x) * 8 + t];
    for (let k = 0; k < nR; k++) _ganho[b + k] = _ganho[a + k] + _rende[r + k];
    _usa[q] = x + 1;
    descerGemas(P, pos, q + 1, livres - 1, medida);
  }
  _usa[q] = 0;
  for (let t = 0; t < 8; t++) _pilha[d + t] = _pilha[o + t];
  for (let k = 0; k < nR; k++) _ganho[b + k] = _ganho[a + k];
  descerGemas(P, pos, q + 1, livres, medida);
}
/** Só interessa passar da melhor nota em pelo menos um ponto: todas são números inteiros. */
const precisaDe = () => _melhorNota + 1 - 1e-6 * (1 + Math.abs(_melhorNota));

/**
 * Melhor nota acima de `minimo` com as peças de `pos`, partindo da soma delas sem
 * gema (`soma`, já com os conjuntos). As trocas ficam em `_melhorUso`; entre notas
 * iguais vence a que gasta menos gemas. Devolve -INF se nada passa.
 */
function melhorUsoDasGemas(P, pos, soma, o, dano, pen, minimo) {
  const G = P.gemas;
  for (let t = 0; t < 8; t++) _pilha[t] = soma[o + t];
  _danoG = dano; _penG = pen; _melhorNota = minimo;
  _tetoNota = P.objetivo < 8 ? P.hif[P.objetivo] : P.mhi[P.objetivo - 8];
  _usa.fill(0); _melhorUso.fill(0);
  for (let q = NIVEIS - 1; q >= 0; q--) _jeitos[q] = _jeitos[q + 1] * (1 + G.ini[q][pos[q] + 1] - G.ini[q][pos[q]]);
  medirTrocas(P, pos, 0, G.max);
  for (let g = 0; g <= G.max; g++) descerGemas(P, pos, 0, g, 0);
  return _melhorNota > minimo ? _melhorNota : -INF;
}

/**
 * O mesmo a partir só das posições das peças: soma tudo antes, com os conjuntos que elas
 * fecham. É da largada, que não promete a melhor: desiste da build que dá trabalho
 * demais, e a varredura exata passa por ela depois.
 */
function usarGemas(P, pos) {
  const { A, S, basev, setb, setn, setd, penetracao, exige, NS } = P;
  const soma = Float64Array.from(basev), cont = new Int32Array(NS);
  let dano = 0;
  for (let j = 0; j < NIVEIS; j++) {
    for (let t = 0; t < 8; t++) soma[t] += A[j][pos[j] * 8 + t];
    if (S[j][pos[j]] >= 0) cont[S[j][pos[j]]]++;
  }
  for (let s = 0; s < NS; s++) {
    if (cont[s] < exige[s]) return -INF;
    const vezes = Math.floor(cont[s] / setn[s]);
    for (let t = 0; t < 8; t++) soma[t] += setb[s * 8 + t] * vezes;
    dano += setd[s] * vezes;
  }
  _limite = _passos + 5e5;
  const nota = melhorUsoDasGemas(P, pos, soma, 0, dano, penetracao >= 0 && cont[penetracao] >= setn[penetracao], -INF);
  _limite = INF;
  return nota;
}

/**
 * Anda até `nosMax` nós na árvore de combinações, começando pela peça `inicio`
 * do primeiro nível e saltando de `passo` em `passo` (é assim que os
 * trabalhadores dividem a árvore). Um ramo só é cortado quando nenhuma build
 * dele pode passar nos filtros ou superar o corte. Devolve true ao terminar.
 */
function fatia(P, e, h, inicio, passo, nosMax) {
  const { A, S, n, mult, setb, setn, setd, penetracao, exige, objetivo, NS, lor, hir, lof, hif, mlo, mhi,
          filtraMetrica, smax, smin, resto, ubs, lbs, ubd, nW, W, sufw, ubw, hab, gemas: G } = P;
  const { pos, cur, dano, cont } = e;
  const L = NIVEIS + 1, usaMetrica = objetivo >= 8 || filtraMetrica;
  let j = e.j, soltas = e.soltas, nos = 0;   // soltas: peças de conjunto ainda não fechado
  _lo.set(lor);
  _passos = 0;
  if (G) for (let prof = 1; prof <= j; prof++) for (const t of G.sobem) anotarPeca(G, pos, prof, t);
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
      if (G) {
        const pen = penetracao >= 0 && cont[penetracao] >= setn[penetracao];
        if (ok && valeGemas(P, pos, cur, d, dano[prof], pen, h.corte)) {
          const nota = melhorUsoDasGemas(P, pos, cur, d, dano[prof], pen, h.n < h.K ? h.corte : Math.max(h.corte, h.s[0]));
          if (nota > -INF) { h.aprovadas++; guardar(h, nota, pos, _melhorUso); }
          // procurar trocas também gasta tempo: conta como nós, para o trabalhador não ficar sem ouvir a página
          nos += 20 + (_passos >> 2);
          _passos = 0;
        }
        ok = false;
      }
      if (ok) for (let t = 0; t < 8; t++) {
        const x = cur[d + t] * mult[t], f = Math.floor(x + EPS);
        _v[t] = x;
        if (f < lof[t] || f > hif[t]) { ok = false; break; }
      }
      if (ok && usaMetrica) {
        metricas(_v, dano[prof], penetracao >= 0 && cont[penetracao] >= setn[penetracao], _met, hab);
        if (filtraMetrica) for (let m = 0; m < NM; m++) if (_met[m] < mlo[m] || _met[m] > mhi[m]) { ok = false; break; }
      }
      if (ok) {
        h.aprovadas++;
        const nota = objetivo < 8 ? Math.floor(_v[objetivo] + EPS) : _met[objetivo - 8];
        if (nota > h.corte && (h.n < h.K || nota > h.s[0])) guardar(h, nota, pos, SEM_TROCA);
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
          if (!G && (u < _lo[t] - EPS || l >= hir[t] + EPS)) { podar = true; break; }
        }
        if (G) podar = !contarGemas(P, pos, prof, _lo);
      }
      if (!podar) for (let w = 0; w < nW; w++) {
        const wb = w * 8;
        let teto = sufw[prof * nW + w] + ubw[w * L + R], alvo = 0;
        for (let t = 0; t < 8; t++) { const q = W[wb + t]; if (q !== 0) { teto += q * cur[d + t]; alvo += q * _lo[t]; } }
        alvo -= 1e-7 * (1 + Math.abs(alvo));
        if (teto >= alvo) continue;
        if (G && teto + G.folgaPeso[w] >= alvo) {   // sem gema não dá: confere com as que ainda cabem
          ordenarNiveis(G.peso, G.pesoNivel, pos, prof, nW, w);
          if (teto + somaDosMaiores(G.max) >= alvo) continue;
        }
        podar = true;
        break;
      }
      if (!podar && usaMetrica) {
        // O teto da métrica só vale se ela cresce com todos os atributos, o que
        // pede tudo positivo, velocidade de 45 e dano crítico de 100 para cima.
        let cresce = G?.cresce || _lb[3] * mult[3] >= 45 && _lb[5] * mult[5] >= 100;
        if (cresce && !G?.cresce) for (let t = 0; t < 8; t++) if (_lb[t] < 0) { cresce = false; break; }
        if (cresce) {
          for (let t = 0; t < 8; t++) _v[t] = _ub[t] * mult[t];
          const pen = penetracao >= 0 && (cont[penetracao] >= setn[penetracao] || R >= setn[penetracao]);
          metricas(_v, dano[prof] + ubd[R], pen, _met, hab);
          if (objetivo >= 8 && corte > -INF && _met[objetivo - 8] + 1 < corte + EPS) podar = true;
          if (!podar && filtraMetrica) for (let m = 0; m < NM; m++) if (_met[m] + 1 < mlo[m]) { podar = true; break; }
          if (!podar && G?.repartir && corte > -INF) podar = !repartir(P, 0, _livres, dano[prof] + ubd[R], pen, corte);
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

let _livres = 0;   // gemas que sobram depois de cumprir as metas que não são do objetivo
/**
 * Soma as gemas aos tetos de um ramo (`_ub` e `_lb`) e diz se ainda pode sair dele
 * alguma build: cada meta gasta um mínimo de gemas, e todas têm de caber.
 */
function contarGemas(P, pos, prof, lo) {
  const G = P.gemas, { hir } = P, { sobem, naFrente } = G;
  for (let t = 0; t < 8; t++) if (_ub[t] + G.folga[t] < lo[t] - EPS) return false;
  let precisa = 0;
  _livres = G.max;
  for (let i = 0; i < sobem.length; i++) {
    const t = sobem[i];
    anotarPeca(G, pos, prof, t);
    _sem[t] = _ub[t];
    _ub[t] += somarGemas(G, prof, t);
    if (i >= naFrente || _sem[t] >= lo[t] - EPS) continue;
    if (_ub[t] < lo[t] - EPS) return false;
    let g = 1;
    while (_sem[t] + _somas[t * (NIVEIS + 1) + g] < lo[t] - EPS) g++;
    if ((precisa += g) > G.max) return false;
    if (!G.alvo.includes(t)) _livres -= g;
  }
  for (const t of G.descem) { ordenarNiveis(G.menos, G.menosNivel, pos, prof, 8, t); _lb[t] -= somaDosMaiores(G.max); }
  for (let t = 0; t < 8; t++) if (_lb[t] >= hir[t] + EPS) return false;
  return true;
}

/** Numa build completa, vale a pena procurar as trocas? Mesmo teto dos ramos, com as peças já certas. */
function valeGemas(P, pos, cur, d, dano, pen, corte) {
  const { objetivo, mult, lor, mlo, hab, gemas: G } = P;
  for (let t = 0; t < 8; t++) _ub[t] = _lb[t] = cur[d + t];
  _lo.set(lor);
  if (objetivo < 8 && corte > -INF) _lo[objetivo] = Math.max(_lo[objetivo], (corte + 1) / mult[objetivo]);
  if (!contarGemas(P, pos, NIVEIS, _lo)) return false;
  if (objetivo < 8 && !P.filtraMetrica) return true;
  if (!G.cresce) {
    if (!(_lb[3] * mult[3] >= 45 && _lb[5] * mult[5] >= 100)) return true;
    for (let t = 0; t < 8; t++) if (_lb[t] < 0) return true;
  }
  for (let t = 0; t < 8; t++) _v[t] = _ub[t] * mult[t];
  metricas(_v, dano, pen, _met, hab);
  if (P.filtraMetrica) for (let m = 0; m < NM; m++) if (_met[m] + 1 < mlo[m]) return false;
  if (objetivo < 8 || corte === -INF) return true;
  return _met[objetivo - 8] >= corte + 1 - EPS && (!G.repartir || repartir(P, 0, _livres, dano, pen, corte));
}

/**
 * Largada: parte de builds sorteadas entre as boas peças e troca de duas em
 * duas enquanto melhora. Não prova nada, mas acha builds ótimas em instantes, e
 * o corte que ela arranja é o que faz a varredura exata andar depressa. Com gemas,
 * cada par é escolhido com as trocas das outras quatro peças, e depois elas são
 * refeitas para a build inteira.
 */
function novaLargada(P, semente) {
  return { semente, sorteio: semente * 7919 + 17, partidas: 0, e: null, atual: -INF, a: 0, b: 1, mudou: false, testadas: 0, usa: new Int32Array(NIVEIS),
           cont: new Int32Array(P.NS), base: new Float64Array(8), v: new Float64Array(8), met: new Float64Array(NM), usados: new Int32Array(8) };
}
function rodarLargada(P, g, ate, guarda) {
  const { A, S, n, basev, mult, setb, setn, setd, penetracao, exige, objetivo, NS, lof, hif, mlo, mhi, filtraMetrica, hab, gemas: G } = P;
  const usaMetrica = objetivo >= 8 || filtraMetrica;
  const { cont, base, v, met, usados, usa } = g;
  const sorte = () => (g.sorteio = (g.sorteio * 16807) % 2147483647) / 2147483647;
  do {
    if (!g.e) {
      const primeira = g.semente === 0 && g.partidas === 0;
      g.partidas++;
      g.e = Array.from(n, q => primeira ? 0 : Math.floor(sorte() * sorte() * q));
      g.atual = -INF; g.a = 0; g.b = 1; g.mudou = false;
      usa.fill(0);
    }
    const { e, a, b } = g;
    base.set(basev);
    cont.fill(0);
    for (let j = 0; j < NIVEIS; j++) {
      if (j === a || j === b) continue;
      for (let t = 0; t < 8; t++) base[t] += A[j][e[j] * 8 + t];
      if (usa[j]) for (let t = 0, x = (G.ini[j][e[j]] + usa[j] - 1) * 8; t < 8; t++) base[t] += G.d[j][x + t];
      if (S[j][e[j]] >= 0) cont[S[j][e[j]]]++;
    }
    let fixos = 0;
    for (let s = 0; s < NS; s++) if (cont[s]) usados[fixos++] = s;
    let mi = e[a], mk = e[b], melhor = G ? -INF : g.atual;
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
          metricas(v, dano, pen, met, hab);
          if (filtraMetrica) for (let m = 0; m < NM; m++) {
            if (met[m] < mlo[m]) falta += (mlo[m] - met[m]) / Math.max(1, mlo[m]);
            else if (met[m] > mhi[m]) falta += (met[m] - mhi[m]) / Math.max(1, mhi[m]);
          }
        }
        const nota = falta > 0 ? -falta * 1e6 : objetivo < 8 ? Math.floor(v[objetivo] + EPS) : met[objetivo - 8];
        if (falta === 0) guarda(nota, e, a, i, b, k, usa);
        if (nota > melhor) { melhor = nota; mi = i; mk = k; }
      }
    }
    g.testadas += n[a] * n[b];
    if (G && melhor > -INF) {
      const nova = e.slice();
      nova[a] = mi; nova[b] = mk;
      const nota = usarGemas(P, nova);
      if (nota > -INF) { melhor = nota; guarda(nota, nova, a, mi, a, mi, _melhorUso); }
      if (melhor > g.atual) { if (nota > -INF) usa.set(_melhorUso); else usa.fill(0); }
    }
    if (melhor > g.atual) { g.atual = melhor; e[a] = mi; e[b] = mk; g.mudou = true; }
    if (++g.b === NIVEIS) {
      g.b = ++g.a + 1;
      if (g.a === NIVEIS - 1) {   // passou por todos os pares
        if (g.mudou) { g.a = 0; g.b = 1; g.mudou = false; } else g.e = null;
      }
    }
  } while (agora() < ate);
}

/** Lista das K melhores da largada. Cada combinação de peças entra uma vez só, com as melhores trocas vistas. */
function novoCaderno(K) {
  const builds = new Map();
  const c = {
    corte: -INF,
    // `usa` traz as trocas das peças que não são `a` nem `b`; com a = b, as de todas
    guarda(nota, e, a, i, b, k, usa) {
      if (nota <= c.corte) return;
      const pos = e.slice();
      pos[a] = i; pos[b] = k;
      const chave = pos.join(), antes = builds.get(chave);
      if (antes && antes.nota >= nota) return;
      builds.set(chave, { nota, pecas: pos.map((p, q) => p * TROCAS + (a !== b && (q === a || q === b) ? 0 : usa[q])), refeita: a === b });
      if (builds.size >= K * 2) c.enxugar();
    },
    enxugar() {
      const l = [...builds].sort((x, y) => y[1].nota - x[1].nota);
      if (l.length < K) return;
      c.corte = Math.max(c.corte, l[K - 1][1].nota);
      if (l.length > K) { builds.clear(); for (const [p, b] of l.slice(0, K)) builds.set(p, b); }
    },
    /** Refaz as trocas das builds anotadas de passagem, da melhor para a pior, enquanto houver tempo. */
    refazer(P, ate) {
      for (const [chave, b] of [...builds].filter(x => !x[1].refeita).sort((x, y) => y[1].nota - x[1].nota)) {
        const pos = chave.split(",").map(Number), nota = usarGemas(P, pos);
        if (nota > b.nota) { b.nota = nota; b.pecas = pos.map((p, q) => p * TROCAS + _melhorUso[q]); }
        b.refeita = true;
        if (agora() >= ate) break;
      }
    },
    lista: () => [...builds.values()].map(b => [b.nota, b.pecas]),
  };
  return c;
}

const agora = () => performance.now();

raiz.MotorOtim = {
  STATS, METRICAS, SLOTS, NIVEIS, CONTRIBUICAO,
  podeReforjar, aumentos, valoresDaPeca, pontosDaPeca, notaDePrioridade, trocasDaPeca, comTroca, lerPeca, danoDasHabilidades,
  contexto, metricas, statsDaBuild, vestidas, montar,
  preparar, novoEstado, novoTopo, fatia, novaLargada, rodarLargada, novoCaderno,
};
})(typeof self !== "undefined" ? self : globalThis);

if (typeof module !== "undefined") module.exports = globalThis.MotorOtim;
