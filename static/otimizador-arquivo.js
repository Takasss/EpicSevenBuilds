"use strict";

/**
 * Lê o arquivo de equipamentos da pessoa (export do Fribbels, gear.txt do
 * extrator, Zarroc ou uma tabela em texto) e devolve as peças e os personagens
 * no formato do otimizador. Roda no Web Worker: o arquivo passa de 2 MB e lê-lo
 * na página travava a tela. Nada é enviado ao servidor.
 */
(function (raiz) {

// Nomes aceitos, já "achatados": minúsculas, sem acento, espaço nem símbolo.
// São os mesmos de SLOT_MAP, SET_MAP e STAT_NAME_MAP do e7/e7_optimizer.py.
function tabela(linhas) {
  const t = Object.create(null);
  for (const [destino, nomes] of Object.entries(linhas)) for (const n of nomes.split(" ")) t[n] = destino;
  return t;
}
const NOMES_SLOT = tabela({
  Weapon: "weapon arma sword", Helm: "helm helmet elmo", Armor: "armor chest cuirass armadura peitoral",
  Necklace: "necklace neck colar amuleto", Ring: "ring anel", Boot: "boot boots bota botas shoes sapato",
});
const NOMES_SET = tabela({
  set_speed: "speed velocidade", set_att: "attack att ataque", set_cri_dmg: "destruction critdmg cridmg destruicao",
  set_cri: "critical crit cri critico", set_acc: "hit acc eficacia", set_res: "resist res resistencia",
  set_max_hp: "health hp maxhp vida", set_def: "defense def defesa", set_counter: "counter contraataque contra",
  set_vampire: "lifesteal vampire roubo roubodevida", set_immune: "immunity immune imunidade",
  set_penetrate: "penetration penetrate penetracao", set_rage: "rage furia", set_revenge: "revenge vinganca",
  set_scar: "injury scar ferimento", set_shield: "protection shield protecao", set_torrent: "torrent torrente",
  set_coop: "unity coop uniao", set_revenant: "revenant reversal reversao", set_riposte: "riposte represalia",
  set_warfare: "warfare opener guerra", set_pursuit: "pursuit chase perseguicao",
  set_weakening: "weakening weak enfraquecimento", set_fervor: "fervor might",
});
const NOMES_STAT = tabela({
  att: "attack atk att ataque flatattack flatatk", att_rate: "attackpercent atkpercent attrate atkp",
  def: "defense def defesa flatdefense flatdef", def_rate: "defensepercent defpercent defrate defp",
  max_hp: "health hp maxhp maxhealth vida flathealth flathp", max_hp_rate: "healthpercent hppercent maxhprate hpp",
  speed: "speed spd vel velocidade",
  cri: "criticalhitchancepercent criticalhitchance critchancepercent critratepercent crit cri critchance critrate cchance taxacritica chancecritica",
  cri_dmg: "criticalhitdamagepercent criticalhitdamage critdamagepercent critdmgpercent cdmgpercent critdamage critdmg cdmg cridmg danocritico",
  acc: "effectivenesspercent effectiveness effpercent eff acc eficacia",
  res: "effectresistancepercent effectresistance effectrespercent effectres efrpercent respercent efr res resistencia",
});
const EM_PORCENTAGEM = { att: "att_rate", def: "def_rate", max_hp: "max_hp_rate" };

const achatar = x => String(x ?? "").toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");

function nomeStat(bruto) {
  const achado = NOMES_STAT[achatar(bruto)];
  // o "%" separa "Attack %" (porcentagem) de "Attack" (fixo)
  if (achado && String(bruto).includes("%")) return EM_PORCENTAGEM[achado] || achado;
  return achado || String(bruto ?? "").trim().toLowerCase();
}
function nomeSet(bruto) {
  const k = achatar(bruto);
  return NOMES_SET[k] || NOMES_SET[k.replace(/^set|set$/g, "")] || String(bruto ?? "").trim().toLowerCase();
}
function nomeSlot(bruto) {
  const k = achatar(bruto);
  return NOMES_SLOT[k] || ["Weapon", "Helm", "Armor", "Necklace", "Ring", "Boot"].find(s => k.includes(s.toLowerCase())) || null;
}
// `null` marca valor ilegível: o motor deixa a peça de fora e conta quantas foram
function numero(x) {
  if (typeof x === "boolean" || x === null || x === undefined || x === "") return null;
  const n = Number(x);
  if (Number.isFinite(n)) return n;
  const p = parseFloat(x);
  return Number.isFinite(p) ? p : null;
}

// Alguns exports escrevem "undefined" ou "0" no dono da peça que está livre.
const idDoDono = x => /^(undefined|null|none|0)?$/i.test(String(x ?? "").trim()) ? "" : String(x).trim();

/** Atributo em qualquer dos formatos: ["Speed", 12], {type, value} ou {stat, val}. */
function atributo(bruto) {
  if (Array.isArray(bruto)) return bruto.length >= 2 ? { type: nomeStat(bruto[0]), value: numero(bruto[1]) } : null;
  if (!bruto || typeof bruto !== "object") return null;
  const tipo = bruto.type ?? bruto.stat ?? bruto.name;
  if (!tipo) return null;
  const a = { type: nomeStat(tipo), value: numero(bruto.value ?? bruto.val) };
  const n = numero(bruto.rolls);
  if (n >= 1) a.n = Math.round(n);      // aumentos recebidos: a reforja depende deles
  if (bruto.modified) a.gema = true;
  return a;
}

function substats(bruto) {
  const lista = bruto.substats ?? bruto.subStats;
  if (Array.isArray(lista)) return lista.map(atributo).filter(Boolean);
  if (lista && typeof lista === "object") return Object.entries(lista).map(atributo);
  return [1, 2, 3, 4].map(i => atributo(bruto["subStat" + i])).filter(Boolean);   // Zarroc
}

function peca(bruto, i, donos) {
  if (!bruto || typeof bruto !== "object") return null;
  const slot = nomeSlot(bruto.slot || bruto.gear || bruto.type);
  if (!slot) return null;
  const id = String(bruto.id ?? `item_${i + 1}`);
  const mais = numero(bruto.enhance ?? bruto.ability ?? bruto.aprimoramento);
  const donoId = idDoDono(bruto.equippedById) || idDoDono(bruto.ingameEquippedId);
  const dono = donos.porId.get(donoId) || donos.porPeca.get(id);
  if (dono && !dono.equipados.includes(id)) dono.equipados.push(id);
  const p = {
    id, slot, set: nomeSet(bruto.set || bruto.setName),
    level: numero(bruto.level) || 90,
    enhance: mais === null ? null : Math.trunc(mais),
    grade: bruto.grade || bruto.rank || bruto.rarity || "Epic",
    locked: !!(bruto.locked ?? bruto.travado),
    equipadoPor: bruto.equipadoPor || bruto.equippedByName || bruto.heroName || dono?.nome || null,
    equippedById: donoId || dono?.id || "",
    main_stat: atributo(bruto.main_stat || bruto.mainStat || bruto.main)
      || atributo([bruto.mainStatType, bruto.mainStatValue]),
    substats: substats(bruto),
  };
  if (bruto.name && bruto.name !== "Unknown") p.name = String(bruto.name);
  return p;
}

// Bônus de Impressão, Equipamento Exclusivo e artefato que o export completo do
// Fribbels já traz somados. O gear.txt do extrator não tem esses campos.
const soma = (h, ...campos) => campos.reduce((a, c) => a + (Number(h[c]) || 0), 0);
function personagem(h) {
  const nome = String(h?.name || h?.nome || "").trim();
  if (!nome) return null;
  const equipamento = h.equipment || h.equipamento;
  const extra = h.bonusStats || {};
  return {
    nome, id: String(h.id || h.ingameId || nome),
    // no export do Fribbels o "aei" é artefato + exclusivo + imprint, já somados
    ...(Object.keys(h).some(k => k.startsWith("aei") && Number(h[k])) ? { artefatoNoBonus: true } : {}),
    // o extrator dá o grau; se está no personagem ou no time, só às vezes
    ...(/^(D|C|B|A|S{1,3})$/.test(h.imprint?.grade) ? { imprint: { grau: h.imprint.grade, noTime: h.imprint.mode === "team", certo: h.imprint.mode === "self" } } : {}),
    bonus: {
      atk: soma(h, "bonusAtk", "aeiAtk"), hp: soma(h, "bonusHp", "aeiHp"), def: soma(h, "bonusDef", "aeiDef"),
      spd: soma(h, "bonusSpeed", "aeiSpeed"), chc: soma(h, "bonusCr", "aeiCr"), chd: soma(h, "bonusCd", "aeiCd"),
      eff: soma(h, "bonusEff", "aeiEff"), efr: soma(h, "bonusRes", "aeiRes"),
      atk_pct: soma(h, "bonusAtkPercent", "aeiAtkPercent"), hp_pct: soma(h, "bonusHpPercent", "aeiHpPercent"),
      def_pct: soma(h, "bonusDefPercent", "aeiDefPercent"),
      atk_final_pct: soma(h, "finalAtkMultiplier") + soma(extra, "bonusMaxAtkPercent"),
      hp_final_pct: soma(h, "finalHpMultiplier") + soma(extra, "bonusMaxHpPercent"),
      def_final_pct: soma(h, "finalDefMultiplier") + soma(extra, "bonusMaxDefPercent"),
    },
    equipados: equipamento && typeof equipamento === "object"
      ? Object.values(equipamento).filter(p => p && p.id !== undefined && p.id !== null).map(p => String(p.id)) : [],
  };
}

function lerJson(texto) {
  try { return JSON.parse(texto); } catch { /* pode ser texto com o JSON no meio */ }
  const trecho = texto.match(/\[\s*\{[\s\S]*\}\s*\]/);
  if (trecho) try { return JSON.parse(trecho[0]); } catch { /* segue como tabela */ }
  return null;
}

/** Tabela: slot, conjunto, principal, valor, substat, valor, … por linha. */
function lerTabela(texto) {
  const itens = [];
  texto.split(/\r?\n/).forEach((linha, i) => {
    if (/slot|equipamento|gear/i.test(linha) && /set|conjunto/i.test(linha)) return;   // cabeçalho
    const col = linha.trim().split(/[\t,;|]/).map(c => c.trim().replace(/^["']|["']$/g, ""));
    const slot = col.length >= 3 && nomeSlot(col[0]);
    if (!slot) return;
    const subs = [];
    for (let c = 4; c < col.length - 1; c += 2) {
      const valor = numero(col[c + 1]);
      if (col[c] && valor !== null) subs.push({ type: nomeStat(col[c]), value: valor });
    }
    itens.push({ id: `txt_${i + 1}`, slot, set: nomeSet(col[1]), level: 90, enhance: null, grade: "Epic", locked: false,
                 equipadoPor: null, equippedById: "", main_stat: { type: nomeStat(col[2]), value: numero(col[3]) || 0 }, substats: subs });
  });
  return itens;
}

/** Texto do arquivo → { itens, herois }. `herois` é null quando ele não os traz. */
function converter(textoBruto) {
  const texto = String(textoBruto || "").replace(/^\uFEFF/, "").trim();
  const dados = lerJson(texto);
  if (!dados || typeof dados !== "object") return { itens: lerTabela(texto), herois: null };

  const herois = {}, donos = { porId: new Map(), porPeca: new Map() };
  for (const bruto of Array.isArray(dados.heroes) ? dados.heroes : []) {
    const h = personagem(bruto);
    if (!h) continue;
    // o mesmo herói pode aparecer mais de uma vez na conta (cópias)
    (herois[h.nome] ||= { nome: h.nome, copias: [] }).copias.push(h);
    donos.porId.set(h.id, h);
    h.equipados.forEach(id => donos.porPeca.set(id, h));
  }
  // o extrator diz em cada artefato quem o usa
  for (const a of Array.isArray(dados.artifacts) ? dados.artifacts : []) {
    const h = donos.porId.get(idDoDono(a?.equippedById)), nivel = numero(a?.level);
    if (h && /^ef\w{1,10}$/.test(a.code) && nivel !== null) h.artefato = { codigo: a.code, nivel: Math.max(0, Math.min(30, Math.trunc(nivel))) };
  }
  // e o valor sorteado do exclusivo de cada um; o tipo é sempre o mesmo por personagem
  for (const x of Array.isArray(dados.exclusiveEquipment) ? dados.exclusiveEquipment : []) {
    const h = donos.porId.get(idDoDono(x?.equippedById)), valor = x?.stats?.length === 1 ? numero(x.stats[0]?.value) : null;
    if (h && valor > 0) h.exclusivo = Math.round(valor);
  }
  const lista = Array.isArray(dados) ? dados
    : ["items", "equipment", "itens", "gears", "data", "equipamentos"].map(k => dados[k]).find(Array.isArray) || [];
  const itens = lista.map((x, i) => peca(x, i, donos)).filter(Boolean);
  return { itens, herois: Object.keys(herois).length ? herois : null };
}

raiz.ArquivoOtim = { converter, nomeStat, nomeSet, nomeSlot };
})(typeof self !== "undefined" ? self : globalThis);

if (typeof module !== "undefined") module.exports = globalThis.ArquivoOtim;
