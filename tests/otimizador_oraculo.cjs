// Confere a busca do otimizador (static/otimizador-motor.js) contra a força
// bruta: sorteia inventários pequenos, com metas, conjuntos, bônus e reforja,
// calcula TODAS as combinações e compara com o que a busca devolve. Também
// confere que cada combinação foi testada ou cortada uma vez só.
//
// Uso: node tests/otimizador_oraculo.cjs <semente> <casos> < conjuntos.json
// Não é um teste solto: quem chama é o tests/test_otimizador_motor.py.
'use strict';
const M = require('../static/otimizador-motor.js');
const conjuntos = JSON.parse(require('fs').readFileSync(0, 'utf8'));
let semente = Number(process.argv[2]) || 1;
const casos = Number(process.argv[3]) || 100;
const sorte = () => (semente = (semente * 16807) % 2147483647) / 2147483647;
const entre = (a, b) => a + Math.floor(sorte() * (b - a + 1));
const um = lista => lista[entre(0, lista.length - 1)];

const TIPOS = ['att', 'att_rate', 'max_hp', 'max_hp_rate', 'def', 'def_rate', 'speed', 'cri', 'cri_dmg', 'acc', 'res'];
const FIXOS = { att: [30, 200], max_hp: [150, 1000], def: [28, 150], speed: [2, 24] };
const CAMPOS = [...M.STATS, ...M.METRICAS];
const DE_DANO = conjuntos.filter(c => c.dano || c.chave === 'set_penetrate' || c.pct_base?.atk || c.flat?.chc || c.flat?.chd).map(c => c.chave);
const MULTIPLICAM = conjuntos.filter(c => c.dano || c.chave === 'set_penetrate').map(c => c.chave);

/** Mesma ordem de trabalho do otimizador-trab.js: largada, depois fatias alternadas. */
function buscar(montado, k, comLargada) {
  const P = M.preparar(montado.problema), topo = M.novoTopo(k), caderno = M.novoCaderno(k), n = 7;
  if (comLargada) {
    M.rodarLargada(P, M.novaLargada(P, entre(0, 3)), performance.now() + 3, caderno.guarda);
    caderno.enxugar();
    topo.corte = Math.max(topo.corte, caderno.corte);
  }
  const estados = Array.from({ length: n }, () => M.novoEstado(P));
  for (let vivos = true; vivos;) {
    vivos = false;
    estados.forEach((e, f) => { if (!e.feito) { M.fatia(P, e, topo, f, n, entre(1, 500)); vivos ||= !e.feito; } });
  }
  if (topo.testadas + topo.cortadas !== P.resto[0]) throw Error(`cobertura: ${topo.testadas + topo.cortadas} de ${P.resto[0]}`);
  const achadas = new Map(caderno.lista().map(([nota, pos]) => [pos.join(), nota]));
  for (let i = 0; i < topo.n; i++) achadas.set(Array.from(topo.c.subarray(i * 6, i * 6 + 6)).join(), topo.s[i]);
  return [...achadas].sort((a, b) => b[1] - a[1]).slice(0, k);
}

/** Troca a ordem das peças: ela só pode mudar a velocidade, nunca o resultado. */
function embaralhar(m) {
  m.pecas.forEach((lista, j) => {
    const ordem = lista.map((_, i) => [sorte(), i]).sort((a, b) => a[0] - b[0]).map(o => o[1]), { A, S } = m.problema;
    m.pecas[j] = ordem.map(i => lista[i]);
    A[j] = Float64Array.from(ordem.flatMap(i => Array.from(A[j].subarray(i * 8, i * 8 + 8))));
    S[j] = Int32Array.from(ordem, i => S[j][i]);
  });
}

let falhas = 0, vazios = 0;
for (let caso = 0; caso < casos; caso++) {
  // Metade dos casos é "apertada": builds quase empatadas, conjuntos que mexem no
  // dano, metas coladas no máximo e tipos de peça com uma opção só (aí o teto do
  // ramo é exato). É onde um corte que passa do ponto aparece.
  // Neles, três em cada quatro não têm meta (a nota decide tudo) e só conhecem os
  // conjuntos em jogo: um que ninguém tem deixaria o teto folgado e esconderia o erro.
  const apertado = caso % 2 === 1, soNota = apertado && caso % 8 !== 7;
  const usados = soNota ? [null, um(MULTIPLICAM), um([null, ...DE_DANO])].slice(0, um([1, 3]))
    : Array.from({ length: entre(2, 5) }, () => apertado ? um(DE_DANO) : um(conjuntos).chave);
  const tabela = apertado ? conjuntos.filter(c => usados.includes(c.chave)) : conjuntos, itens = [];
  for (const slot of M.SLOTS) for (let i = apertado ? um([1, 2, 3, 5]) : entre(2, 6); i > 0; i--) itens.push({
    id: slot + i, slot, set: um(usados), level: um([85, 88, 90]), enhance: 15, grade: 'Epic', main_stat: { type: um(TIPOS), value: entre(20, 60) },
    substats: Array.from({ length: 4 }, () => {
      const type = um(TIPOS), [a, b] = FIXOS[type] || [4, 36];
      return { type, value: apertado ? entre(a, a + Math.ceil((b - a) / 6)) : entre(a, b) };
    }),
  });
  const base = { atk: entre(700, 1400), hp: entre(4000, 7000), def: entre(400, 800), spd: entre(85, 125), chc: 15, chd: 150, eff: um([0, 0, 18]), efr: um([0, 0, 18]) };
  const bonus = sorte() < .5 ? { atk: entre(0, 300), spd: entre(0, 20), hp_pct: entre(0, 20), atk_final_pct: um([0, 0, 30]), def_final_pct: um([0, -20]) } : {};
  // dano crítico abaixo de 100% e velocidade abaixo de 45 invertem as pontuações
  if (apertado && sorte() < .4) Object.assign(bonus, { chd: -entre(60, 140), spd: -entre(20, 90) });
  const reforjar = sorte() < .5, ordenar = um(!apertado ? CAMPOS : sorte() < .5 ? ['dmg', 'dmgps'] : M.METRICAS), k = um(apertado ? [1, 1, 3, 25] : [1, 5, 25, 1000]);
  const ctx = M.contexto(base, tabela, bonus), todas = [];
  (function juntar(n, lista) {
    if (n === 6) todas.push(M.statsDaBuild(ctx, lista, reforjar));
    else for (const p of itens) if (p.slot === M.SLOTS[n]) juntar(n + 1, [...lista, p]);
  })(0, []);

  const filtros = {};
  for (const c of CAMPOS) if (!soNota && sorte() < .14) {
    const v = apertado && sorte() < .5 ? todas.reduce((a, b) => Math.max(a, b[c]), 0) : um(todas)[c];
    filtros[c] = sorte() < .7 ? { min: v, max: null } : { min: null, max: v + (sorte() < .3 ? .5 : 0) };
  }
  const exigidos = !soNota && sorte() < .4 ? [um(usados)] : [], precisa = {};
  for (const e of exigidos) precisa[e] = (precisa[e] || 0) + conjuntos.find(c => c.chave === e).pecas;
  const esperado = todas.filter(b => Object.entries(filtros).every(([c, f]) => (f.min === null || b[c] >= f.min) && (f.max === null || b[c] <= f.max))
    && Object.entries(precisa).every(([c, q]) => (b.contagem[c] || 0) >= q)).map(b => b[ordenar]).sort((a, b) => b - a).slice(0, k);
  if (!esperado.length) vazios++;

  const m = M.montar({ base, conjuntos: tabela, bonus, itens, heroi: 'X', filtros, ordenar, exigidos, outros: true, travados: true, aprimoramento: 0, reforjar, melhores: 100 });
  if (m.problema && apertado) embaralhar(m);
  const veio = m.problema ? buscar(m, k, !soNota && sorte() < .5) : [];
  const notaErrada = veio.some(([pos, nota]) => M.statsDaBuild(ctx, pos.split(',').map((i, n) => m.pecas[n][i]), reforjar)[ordenar] !== nota);
  if (notaErrada || veio.map(v => v[1]).join() !== esperado.join()) {
    if (++falhas < 4) console.error('diferença em', ordenar, 'k', k, JSON.stringify(filtros), exigidos, 'erro', m.erro, 'esperado', esperado.slice(0, 5), 'veio', veio.slice(0, 5));
  }
}
console.log(JSON.stringify({ casos, vazios, falhas }));
