"use strict";

/**
 * Peças inventadas para quem quer experimentar o otimizador antes de importar as
 * suas. Não saem de conta nenhuma: são sorteadas aqui, no aparelho, com as regras
 * do jogo (nível 85, épica, +15, quatro substats e nove aumentos). O sorteio tem
 * semente fixa, então o exemplo é o mesmo para todo mundo. Roda no trabalhador.
 */
(function (raiz) {

const POR_SLOT = 170;
// valor do atributo principal de uma peça de nível 85 +15
const PRINCIPAL = { att: 500, max_hp: 2700, def: 300, att_rate: 60, max_hp_rate: 60, def_rate: 60, cri: 55, cri_dmg: 65, acc: 60, res: 60, speed: 40 };
// menor e maior valor de cada aumento de substat no nível 85
const AUMENTO = {
  att_rate: [4, 8], max_hp_rate: [4, 8], def_rate: [4, 8], acc: [4, 8], res: [4, 8], cri: [3, 5], cri_dmg: [4, 7],
  speed: [2, 4], att: [33, 46], def: [28, 35], max_hp: [157, 202],
};
// o jogo não põe estes substats na peça
const NUNCA = { Weapon: ["def", "def_rate"], Armor: ["att", "att_rate"] };

// Quem junta peças guarda as que servem a algum papel. Cada papel diz o que vem
// nos substats, no principal do lado direito e no conjunto.
const PAPEIS = [
  { subs: ["att_rate", "cri", "cri_dmg", "speed"], Necklace: ["cri_dmg", "cri", "att_rate"], Ring: ["att_rate"], Boot: ["speed", "att_rate"],
    sets: ["set_speed", "set_cri_dmg", "set_att", "set_cri", "set_penetrate", "set_torrent", "set_counter", "set_immune", "set_rage", "set_revenge", "set_scar", "set_warfare", "set_pursuit"] },
  { subs: ["max_hp_rate", "def_rate", "speed", "res"], Necklace: ["max_hp_rate", "def_rate"], Ring: ["max_hp_rate", "def_rate", "res"], Boot: ["speed", "speed", "max_hp_rate"],
    sets: ["set_speed", "set_max_hp", "set_def", "set_res", "set_immune", "set_shield", "set_counter", "set_coop", "set_revenant", "set_fervor"] },
  { subs: ["acc", "speed", "max_hp_rate", "def_rate"], Necklace: ["max_hp_rate", "def_rate"], Ring: ["acc", "max_hp_rate"], Boot: ["speed"],
    sets: ["set_speed", "set_acc", "set_max_hp", "set_immune", "set_riposte", "set_weakening", "set_revenge"] },
  { subs: ["max_hp_rate", "cri", "cri_dmg", "speed", "def_rate"], Necklace: ["cri_dmg", "cri", "max_hp_rate"], Ring: ["max_hp_rate", "def_rate"], Boot: ["speed", "max_hp_rate"],
    sets: ["set_speed", "set_vampire", "set_counter", "set_cri_dmg", "set_max_hp", "set_cri", "set_immune", "set_def", "set_penetrate", "set_riposte"] },
];
const FIXO = { Weapon: "att", Helm: "max_hp", Armor: "def" };

/** Inventário de exemplo, no mesmo formato de um arquivo importado. `heroi` já vem vestido com peças comuns. */
function gerar(heroi) {
  let semente = 20261225;
  const sorte = n => (semente = semente * 48271 % 2147483647) % n;
  const uma = lista => lista[sorte(lista.length)];
  const embaralhar = lista => { for (let i = lista.length - 1; i > 0; i--) { const j = sorte(i + 1); [lista[i], lista[j]] = [lista[j], lista[i]]; } return lista; };
  const itens = [];
  for (const slot of ["Weapon", "Helm", "Armor", "Necklace", "Ring", "Boot"]) for (let i = 0; i < POR_SLOT; i++) {
    const papel = PAPEIS[i % PAPEIS.length], principal = FIXO[slot] || uma(papel[slot]);
    const serve = tipo => tipo !== principal && !NUNCA[slot]?.includes(tipo);
    // três ou quatro substats do papel; o resto é o que o jogo der
    const tipos = embaralhar(papel.subs.filter(serve)).slice(0, 3 + sorte(2));
    while (tipos.length < 4) { const t = uma(Object.keys(AUMENTO)); if (serve(t) && !tipos.includes(t)) tipos.push(t); }
    const vezes = [1, 1, 1, 1];
    // a peça boa é a que concentra: dois sorteios, fica o aumento no substat que já subiu mais
    for (let a = 0; a < 5; a++) { const x = sorte(4), y = sorte(4); vezes[vezes[x] >= vezes[y] ? x : y]++; }
    itens.push({
      id: `exemplo-${slot}-${i + 1}`, slot, set: papel.sets[sorte(3) ? sorte(Math.min(5, papel.sets.length)) : sorte(papel.sets.length)],
      level: 85, enhance: 15, grade: "Epic", locked: false, equipadoPor: null, equippedById: "",
      main_stat: { type: principal, value: PRINCIPAL[principal] },
      substats: tipos.map((type, s) => {
        const [menor, maior] = AUMENTO[type];
        let value = 0;
        for (let v = 0; v < vezes[s]; v++) value += Math.max(menor + sorte(maior - menor + 1), menor + sorte(maior - menor + 1));
        return { type, value, n: vezes[s] };
      }),
    });
  }
  if (!heroi) return { itens, herois: null };
  // uma peça qualquer de cada tipo: dá com o que comparar a build nova
  const equipados = [5, 6, 7, 8, 9, 10].map((n, s) => itens[s * POR_SLOT + n]);
  for (const p of equipados) Object.assign(p, { equipadoPor: heroi, equippedById: "exemplo" });
  return { itens, herois: { [heroi]: { nome: heroi, copias: [{ nome: heroi, id: "exemplo", bonus: {}, equipados: equipados.map(p => p.id) }] } } };
}

raiz.ExemploOtim = { gerar };
})(typeof self !== "undefined" ? self : globalThis);

if (typeof module !== "undefined") module.exports = globalThis.ExemploOtim;
