"use strict";

/**
 * Módulo de Ferramentas do EpicSevenBuilds:
 * 1. O que as ferramentas dividem: idioma, nomes de herói, conjunto e atributo.
 *    O otimizador de builds tem arquivos próprios (otimizador*.js) e usa daqui.
 * 2. Central de Guerra de Guildas (GvG Meta & Counters)
 * 3. Estatísticas da Loja do Garo (Secret Shop Analytics)
 */

// Atalho para buscar elemento por ID.
// ATENÇÃO: o public.js carrega antes deste arquivo e já declara `const $` no
// escopo global. Dois scripts clássicos dividem o mesmo escopo léxico, então
// redeclarar aqui com const/let/var estoura "Identifier '$' has already been
// declared" logo no parse — o arquivo inteiro morre antes da primeira linha e
// a aba de Ferramentas fica sem nenhum comportamento. Por isso só garantimos o
// atalho via window, que não conflita com a declaração léxica do public.js e
// ainda funciona se algum dia este arquivo for carregado sozinho.
window.$ = window.$ || (id => document.getElementById(id));

function escaparFerramentas(valor) {
  return String(valor ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[c]);
}

function ehIngles() {
  if (typeof window !== "undefined" && window.idioma) {
    return window.idioma === "en";
  }
  try {
    return localStorage.getItem("idioma") === "en";
  } catch {
    return false;
  }
}

// Constantes de Tradução e Elementos
const STAT_TRANSLATIONS = {
  att: "Ataque fixo",
  att_rate: "Ataque %",
  def: "Defesa fixa",
  def_rate: "Defesa %",
  max_hp: "Vida fixa",
  max_hp_rate: "Vida %",
  speed: "Velocidade",
  cri: "Taxa Crítica %",
  cri_dmg: "Dano Crítico %",
  acc: "Eficácia %",
  res: "Resistência %",
};

const STAT_TRANSLATIONS_EN = {
  att: "Flat Attack",
  att_rate: "Attack %",
  def: "Flat Defense",
  def_rate: "Defense %",
  max_hp: "Flat Health",
  max_hp_rate: "Health %",
  speed: "Speed",
  cri: "Critical Hit Chance %",
  cri_dmg: "Critical Hit Damage %",
  acc: "Effectiveness %",
  res: "Effect Resistance %",
};

function traduzirStat(st) {
  return (ehIngles() ? STAT_TRANSLATIONS_EN[st] : STAT_TRANSLATIONS[st]) || st;
}

// Mesmos nomes do resto do site (home.js, public.js, samuh.js): em português,
// os do texto oficial do jogo.
const ELEMENTO_ROTULOS = {
  fire: "Fogo",
  ice: "Gelo",
  wind: "Terra",
  light: "Luz",
  dark: "Trevas",
};

const ELEMENTO_ROTULOS_EN = {
  fire: "Fire",
  ice: "Ice",
  wind: "Earth",
  light: "Light",
  dark: "Dark",
};

function rotuloElemento(elem) {
  return (ehIngles() ? ELEMENTO_ROTULOS_EN[elem] : ELEMENTO_ROTULOS[elem]) || elem;
}

const SET_NOMES_EN = {
  set_max_hp: "Health", set_def: "Defense", set_att: "Attack", set_speed: "Speed",
  set_cri: "Critical", set_acc: "Hit", set_cri_dmg: "Destruction", set_vampire: "Lifesteal",
  set_counter: "Counter", set_res: "Resist", set_coop: "Unity", set_rage: "Rage",
  set_immune: "Immunity", set_penetrate: "Penetration", set_revenge: "Revenge",
  set_scar: "Injury", set_shield: "Protection", set_torrent: "Torrent",
  set_revenant: "Revenant", set_riposte: "Riposte", set_warfare: "Warfare",
  set_pursuit: "Pursuit", set_weakening: "Weakening", set_fervor: "Fervor",
  // Nomes de conjuntos em português gerados pelo e7_optimizer
  "Vida": "Health", "Defesa": "Defense", "Ataque": "Attack", "Velocidade": "Speed",
  "Crítico": "Critical", "Eficácia": "Hit", "Destruição": "Destruction",
  "Roubo de Vida": "Lifesteal", "Contra-Ataque": "Counter", "Resistência": "Resist",
  "União": "Unity", "Fúria": "Rage", "Imunidade": "Immunity",
  "Penetração": "Penetration", "Vingança": "Revenge", "Ferimento": "Injury",
  "Proteção": "Protection", "Torrente": "Torrent", "Revenant": "Revenant",
  "Riposte": "Riposte", "Warfare": "Warfare", "Pursuit": "Pursuit",
  "Enfraquecimento": "Weakening", "Fervor": "Fervor",
};

function traduzirSet(chave, nomePadrao) {
  if (ehIngles() && SET_NOMES_EN[chave]) return SET_NOMES_EN[chave];
  if (ehIngles() && window.nomeConjuntoPT) {
    for (const [codigo, english] of Object.entries(SET_NOMES_EN)) {
      if (codigo.startsWith("set_") && window.nomeConjuntoPT(codigo) === chave) return english;
    }
  }
  return !ehIngles() && window.nomeConjuntoPT ? window.nomeConjuntoPT(chave, nomePadrao) : nomePadrao || chave;
}

const MOTIVOS_ABERTURA_EN = {
  "prepara o time sem gastar o turno atacando": "prepares the team without using turn to attack",
  "empurra a Prontidão de Combate e adianta o time": "pushes Combat Readiness to advance team",
  "tira os buffs da defesa antes de bater": "strips enemy buffs before striking",
  "atrasa a defesa antes que ela aja": "pushes back enemy team before they act",
  "espalha debuff nos três de uma vez": "spreads debuffs to all three enemies at once",
  "aplica debuff no alvo": "applies debuff to target",
  "acerta os três de uma vez": "hits all three enemies at once",
  "maior dano do kit": "highest damage skill in kit",
};

function traduzirMotivoAbertura(m) {
  if (!m) return "";
  if (!ehIngles()) return m;
  return MOTIVOS_ABERTURA_EN[m] || m;
}

const EFEITOS_BUFFS_EN = {
  "Abundância (efeito único)": "Abundance (Unique Effect)",
  "Dano adicional": "Additional Damage",
  "Redução de dano adicional": "Additional Damage Reduction",
  "Vantagem elemental": "Advantageous Element",
  "Sempre acerta criticamente": "Always Results in a Critical Hit",
  "Em área": "AoE",
  "de Ataque": "Attack",
  "Escala com a diferença de Ataque": "Attack Difference Scaling",
  "Escala com o Ataque": "Attack Scaling",
  "de aumento de Ataque": "Attack increase",
  "Barreira": "Barrier",
  "Inversão de barreira": "Barrier Inversion",
  "Começa a batalha com a recarga cheia": "Begins Battle With Full Skill Cooldown",
  "Sedução": "Beguile",
  "Amarra": "Bind",
  "Sangramento": "Bleed",
  "Bloqueio": "Block",
  "Aura de Sangue (não dissipável)": "Blood Aura (Undispellable)",
  "Bomba": "Bomb",
  "Dissipa buffs": "Buff Dispel (Strip)",
  "Rouba buffs": "Buff Steal",
  "Queimadura": "Burn",
  "Bzzt! (não dissipável)": "Bzzt! (Undispellable)",
  "Não pode receber buff": "Cannot Buff",
  "Não pode reviver": "Cannot Revive",
  "Não pode acertar criticamente": "Cannot Trigger A Critical Hit",
  "Não pode contra-atacar": "Cannot Trigger a Counterattack",
  "Cascata (não dissipável)": "Cascade (Undispellable)",
  "Escala com a proporção de Vida do próprio herói": "Caster's Health ratio scaling",
  "Escala com o nível do próprio herói": "Caster's Level Scaling",
  "Escala com a Vida perdida do próprio herói": "Caster's Lost Health Scaling",
  "Escala com a Vida máxima do próprio herói": "Caster's Max Health Scaling",
  "Corrente de Chiron (não dissipável)": "Chain of Chiron (Undispellable)",
  "Desafio (não dissipável)": "Challenge (Undispellable)",
  "Penalidade de classe": "Class Debuff",
  "Colapso": "Collapse",
  "de Prontidão de Combate": "Combat Readiness",
  "de perda de Prontidão de Combate": "Combat Readiness decrease",
  "de ganho de Prontidão de Combate": "Combat Readiness increase",
  "Ocultação (não dissipável)": "Concealment (Undispellable)",
  "Cura contínua": "Continuous Heal",
  "Copia buffs": "Copy Buffs",
  "Contra-ataque": "Counterattack",
  "de Chance de Acerto Crítico": "Critical Hit Chance",
  "Redução de Dano Crítico": "Critical Hit Damage Reduction",
  "de Resistência a Crítico": "Critical Hit Resistance",
  "de Resistência a Crítico e a Penetração": "Critical Hit Resistance, Penetration Resistance",
  "Maldição": "Curse",
  "Escala com o dano causado": "Damage Dealt Scaling",
  "Limite de dano": "Damage Limit",
  "Redução de dano": "Damage Reduction",
  "Divisão de dano": "Damage Share",
  "Teto de dano recebido": "Damage Taken Cap",
  "Alvorada (não dissipável)": "Dawn (Undispellable)",
  "Devaneio (não dissipável)": "Daydream (Undispellable)",
  "Sentença de Morte (não dissipável)": "Death Sentence (Undispellable)",
  "Remove debuffs": "Debuff Dispel (Cleanse)",
  "Reduz a cura recebida": "Decrease Amount Recovered",
  "Reduz Ataque": "Decrease Attack",
  "Reduz a duração de buffs": "Decrease Buff Duration",
  "Reduz a Prontidão de Combate": "Decrease Combat Readiness",
  "Reduz a duração de debuffs": "Decrease Debuff Duration",
  "Reduz Defesa": "Decrease Defense",
  "Reduz a Chance de Acerto": "Decrease Hit Chance",
  "Reduz a recarga (aliado)": "Decrease Skill Cooldown (Ally)",
  "Reduz a recarga (próprio)": "Decrease Skill Cooldown (Self)",
  "Reduz Velocidade": "Decrease Speed",
  "de Defesa": "Defense",
  "Escala com a Defesa": "Defense Scaling",
  "de Defesa ao ser atacado": "Defense increase when attacked",
  "de penetração de Defesa": "Defense penetration",
  "Magia Defensiva (não dissipável)": "Defensive Magic (Undispellable)",
  "Divinização (não dissipável)": "Deify (Undispellable)",
  "Modo Demônio (não dissipável)": "Demon Mode (Undispellable)",
  "Detenção": "Detain",
  "Dissuasão (efeito único)": "Deterrence (Unique Effect)",
  "Detona": "Detonate",
  "Remove Furtividade": "Dispel Stealth",
  "Olho do Dragão (não dissipável)": "Dragon Eye (Milim Eye) (Undispellable)",
  "Ataque Duplo": "Dual Attack",
  "de chance de Ataque Duplo": "Dual Attack chance",
  "O efeito ignora erro": "Effect Ignores Miss",
  "de Resistência a Efeitos": "Effect Resistance",
  "de Eficácia": "Effectiveness",
  "Inimigo com buff": "Enemy is Buffed",
  "Inimigo com debuff": "Enemy is Debuffed",
  "Esgotamento de Energia (efeito único)": "Energy Depletion (Unique Effect)",
  "Engolfar (não dissipável)": "Engulf (Undispellable)",
  "Ataque Duplo Aprimorado (não dissipável)": "Enhanced Dual Attack (Undispellable)",
  "Escolta": "Escort",
  "de Evasão": "Evasion",
  "de chance de Evasão": "Evasion Chance",
  "Explora pontos fracos": "Exploiting Weak Points",
  "Explosivos (não dissipável)": "Explosives (Undispellable)",
  "Prolonga buffs": "Extend Buff Duration",
  "Prolonga debuffs": "Extend Debuff Duration",
  "Extinção": "Extinction",
  "Ataque extra": "Extra Attack",
  "Turno extra": "Extra Turn",
  "Medo": "Fear",
  "Postura Feroz (não dissipável)": "Ferocious Stand (Undispellable)",
  "Escala com menos inimigos": "Fewer Enemies Scaling",
  "Espírito de Luta": "Fighting Spirit",
  "de Espírito de Luta consumido": "Fighting Spirit Consumed",
  "Reduz o ganho de Espírito de Luta": "Fighting Spirit Gain Reduction",
  "de Espírito de Luta ganho": "Fighting Spirit acquired",
  "de Espírito de Luta no início da batalha": "Fighting Spirit at the start of the first battle",
  "Dano fixo": "Fixed Damage",
  "Alquimista das Chamas (não dissipável)": "Flame Alchemist (Undispellable)",
  "Foco": "Focus",
  "Reduz o ganho de Foco": "Focus Gain Reduction",
  "de Foco no início da batalha": "Focus at the start of the first battle",
  "Fratura (efeito único)": "Fracture (Unique Effect)",
  "Queima de alma grátis": "Free Soulburn",
  "Congelamento": "Frostbite",
  "Ganha alma": "Gain Soul",
  "de chance do efeito de Gambito": "Gambit effect chance",
  "Deus da Batalha (efeito único)": "God of Battle (Unique Effect)",
  "Olho de Falcão (não dissipável)": "Hawk's Eye (Undispellable)",
  "Cura": "Heal",
  "de cura sobre o dano causado": "Healing relative to damage dealt",
  "de Vida ao reviver": "Health recovered when revived",
  "de Chance de Acerto": "Hit Chance",
  "Sorvete (não dissipável)": "Ice Cream (Undispellable)",
  "Ídolo (efeito único)": "Idol (Unique Effect)",
  "Ignora divisão de dano": "Ignore Damage Sharing",
  "Ignora Resistência a Efeitos": "Ignore Effect Resistance",
  "Ilusão (efeito único)": "Illusion (Unique Effect)",
  "Poder Imenso (efeito único)": "Immense Power (Unique Effect)",
  "Imobilização": "Immobilize",
  "Imortalidade": "Immortal",
  "Imune a debuffs que impedem ação": "Immune to Debuffs Which Prevent Movement",
  "Imunidade": "Immunity",
  "Aumenta Ataque": "Increase Attack",
  "Aumenta Ataque (maior)": "Increase Attack (Greater)",
  "Aumenta a Prontidão de Combate": "Increase Combat Readiness",
  "Aumenta a Chance de Acerto Crítico": "Increase Critical Hit Chance",
  "Aumenta o Dano Crítico": "Increase Critical Hit Damage",
  "Aumenta a Resistência a Crítico": "Increase Critical Hit Resistance",
  "Aumenta o dano causado": "Increase Damage Dealt",
  "Aumenta Defesa": "Increase Defense",
  "Aumenta a Resistência a Efeitos": "Increase Effect Resistance",
  "Aumenta a Eficácia": "Increase Effectiveness",
  "Aumenta a Evasão": "Increase Evasion",
  "Aumenta a Chance de Acerto": "Increase Hit Chance",
  "Aumenta a recarga": "Increase Skill Cooldown",
  "Aumenta Velocidade": "Increase Speed",
  "Indomável (não dissipável)": "Indomitable (Undispellable)",
  "Ferimento": "Injury",
  "Invencibilidade": "Invincible",
  "Laceração": "Laceration",
  "Roubo de Vida": "Lifesteal",
  "Encanto (não dissipável)": "Loveliness (Undispellable)",
  "Prego Mágico": "Magic Nail",
  "Escala com a diferença de Vida máxima": "Max Health Difference Scaling",
  "Olho da Mente (não dissipável)": "Mind's Eye (Undispellable)",
  "Barreira em Camadas (não dissipável)": "Multilayer Barrier (Undispellable)",
  "Vários alvos": "Multiple Targets",
  "Nova Espada Fantasma (efeito único)": "Neo Phantom Sword (Unique Effect)",
  "Habilidade sem ataque": "Non Attack Skill",
  "Escala com a quantidade de buffs": "Number of Buffs Scaling",
  "Escala com a quantidade de debuffs": "Number of Debuffs Scaling",
  "Passe do Oásis (não dissipável)": "Oasis All-Ride Pass (Undispellable)",
  "Juramento de Punição (não dissipável)": "Oath of Punishment (Undispellable)",
  "Oferenda (efeito único)": "Offering (Unique Effect)",
  "Presságio (efeito único)": "Omen (Unique Effect)",
  "Sobrecarga (efeito único)": "Overload (Unique Effect)",
  "Penetração": "Penetration",
  "de Resistência a Penetração": "Penetration Resistance",
  "Percepção (não dissipável)": "Perception (Undispellable)",
  "Pestilência (não dissipável)": "Pestilence (Undispellable)",
  "Espada Fantasma (efeito único)": "Phantom Sword (Unique Effect)",
  "Furto (efeito único)": "Pilfer (Unique Effect)",
  "Veneno": "Poison",
  "Possessão (não dissipável)": "Possession (Undispellable)",
  "Provocação": "Provoke",
  "Radiância (não dissipável)": "Radiance (Undispellable)",
  "Fúria (não dissipável)": "Rage (Undispellable)",
  "Descontrole (não dissipável)": "Rampage (Undispellable)",
  "Buff aleatório": "Random Buff",
  "Debuff aleatório": "Random Debuff",
  "Provocação redirecionada": "Redirected Provoke",
  "Reduz perdas de Prontidão de Combate": "Reduce Combat Readiness decrease effects",
  "Reduz ganhos de Prontidão de Combate": "Reduce Combat Readiness increase effects",
  "Reflexão": "Reflect",
  "Reflete dano": "Reflect Damage",
  "Aumenta recurso": "Resource Increase",
  "Reduz recurso": "Resource Reduction",
  "Restrição": "Restrict",
  "Ressurreição": "Revive",
  "Ruptura": "Rupture",
  "Pacto Sagrado (não dissipável)": "Sacred Covenant (Undispellable)",
  "Selo": "Seal",
  "Timidez (não dissipável)": "Shyness (Undispellable)",
  "Silêncio": "Silence",
  "Alvo único": "Single Target",
  "Anula o efeito da habilidade": "Skill Effect Nullifier",
  "Anula a habilidade": "Skill Nullifier",
  "Sono": "Sleep",
  "Solução (efeito único)": "Solution (Unique Effect)",
  "Reduz o ganho de alma": "Soul Gain Reduction",
  "Remove alma": "Soul Removal",
  "de alma ganha": "Soul acquired",
  "Amizade Especial (não dissipável)": "Special Friendship (Undispellable)",
  "de Velocidade": "Speed",
  "Escala com a diferença de Velocidade": "Speed Difference Scaling",
  "Escala com a Velocidade": "Speed Scaling",
  "de Velocidade e Ataque": "Speed and Attack",
  "Proteção do Senhor dos Espíritos (não dissipável)": "Spirit Lord's Protection (Undispellable)",
  "Bênção do Espírito (não dissipável)": "Spirit's Blessing (Unidspellable)",
  "Dano em respingo": "Splash Damage",
  "Espólios (efeito único)": "Spoils (Unique Effect)",
  "Propagação": "Spread",
  "Bênção da Estrela (não dissipável)": "Star's Blessing (Undispellable)",
  "Furtividade": "Stealth",
  "Estigma": "Stigma",
  "Atordoamento": "Stun",
  "Sobre-humanização (não dissipável)": "Superhumanization (Undispellable)",
  "Ataque Veloz": "Swift Attack",
  "Alvo": "Target",
  "de Prontidão de Combate do alvo": "Target's Combat Readiness",
  "Escala com a Vida perdida do alvo": "Target's Lost Health Scaling",
  "Escala com a Vida máxima do alvo": "Target's Max Health Scaling",
  "Escala com a Velocidade do alvo": "Targets Speed Scaling",
  "Reversão Temporal": "Time Reversal",
  "Torrente (não dissipável)": "Torrent (Undispellable)",
  "Transferência": "Transfer",
  "Trauma (efeito único)": "Trauma (Unique Effect)",
  "Não sofre desvantagem elemental": "Unaffected by Elemental Disadvantage",
  "Incurável": "Unhealable",
  "Toque Vampírico": "Vampiric Touch",
  "Vampirismo": "Vampirism",
  "Peçonha": "Venom",
  "Vigor (não dissipável)": "Vigor (Undispellable)",
  "Volatilidade (efeito único)": "Volatility (Unique Effect)",
  "Deus da Guerra": "War God",
  "Fraqueza Compartilhada (não dissipável)": "Weakness Shared (Undispellable)",
  "Chama Obstinada (não dissipável)": "Willful Flame (Undispellable)",
  "de chance de ativação": "trigger chance",
  "de redução de dano adicional": "additional damage reduction",
  "de todos os atributos": "all stats",
  "de força da barreira": "barrier strength",
  "de barreira no início da batalha": "barrier strength at the start of battle",
  "de chance de dissipar buff": "buff dispel chance",
  "de chance de Queimadura": "burn effect chance",
  "de chance de Sangramento": "chance of inflicting bleeding",
  "de chance de contra-ataque": "counterattack chance",
  "de dano causado": "damage dealt",
  "de dano de Fogo Automático": "damage dealt by Automatic Fire",
  "de dano de Briga e Quebra-Rocha": "damage dealt by Brawl and Rock Smash",
  "de dano de Chama do Dragão": "damage dealt by Dragon Flame",
  "de dano de Golpe Descendente e Suma!": "damage dealt by Falling Strike and Get Lost!",
  "de dano de Investida": "damage dealt by Rush",
  "de dano da habilidade adicional": "damage dealt by additional skill",
  "de dano recebido": "damage received",
  "de dano recebido no lugar do aliado": "damage received in ally's place",
  "de limite de dano recebido": "damage received limit",
  "de redução de dano para os aliados": "damage reduction for all allies except for the caster",
  "de divisão de dano": "damage sharing",
  "de chance de reduzir Defesa": "decrease Defense chance",
  "de chance de dissipar": "dispel chance",
  "de chance de remover debuff": "dispel debuff effect chance",
  "de chance do efeito": "effect chance",
  "de chance do efeito de Atrito das Chamas": "effect chance of Flame Friction",
  "de cura": "healing",
  "de cura / Prontidão de Combate": "healing / Combat Readiness",
  "de redução de cura": "healing reduction",
  "de Vida máxima": "max Health",
  "de dano refletido": "reflected damage",
  "de aumento de atributo": "stat increase",
  "de chance de Atordoamento": "stun chance",
  "de recarga": "turn cooldown",
  "Defesa inimiga": "Enemy defense",
  "Seu time": "Your team"
};

function traduzirEfeitoOuBuff(texto) {
  if (!texto || !ehIngles()) return texto;
  const limpo = String(texto).trim();
  if (EFEITOS_BUFFS_EN[limpo]) return EFEITOS_BUFFS_EN[limpo];
  return texto;
}

// SVG Placeholder elegante caso a imagem demore ou falhe
// sem aspas duplas: o valor entra em `data-reserva="…"` (veja o ouvinte de erro
// de imagem logo abaixo)
const HEROI_FALLBACK_SVG = "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22%2364748b%22%3E%3Cpath d=%22M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z%22/%3E%3C/svg%3E";

// Imagem que falha troca pela reserva (data-reserva) ou some (data-ao-falhar).
// Era um onerror= escrito no HTML de cada <img>, que a CSP sem 'unsafe-inline'
// bloqueia. O evento de erro de imagem não sobe pela árvore, então o ouvinte
// fica na fase de captura do documento e vale para todo HTML gerado depois.
document.addEventListener("error", (ev) => {
  const img = ev.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.dataset.aoFalhar === "remover") { img.remove(); return; }
  const reserva = img.dataset.reserva;
  if (reserva && img.getAttribute("src") !== reserva) img.src = reserva;
}, true);

// Estado interno do módulo
const feEstado = {
  gvgDefesa: ["Ran", "Senya", "Choux"],
  garoPeriodo: "7d",
  slotGvgEditando: 0,
  carregandoHerois: false,
};

// Promise unificada para garantir que todos os pontos de chamada esperem os heróis
let _heroisPromise = null;

async function obterListaHerois() {
  if (window.herois && Array.isArray(window.herois) && window.herois.length > 0) {
    return window.herois;
  }
  if (_heroisPromise) {
    return _heroisPromise;
  }
  _heroisPromise = (async () => {
    try {
      const dados = await carregarCatalogoHerois();
      if (Array.isArray(dados) && dados.length > 0) {
        window.herois = dados;
        window.heroisPorNome = new Map(dados.map(h => [h.nome, h]));
        return dados;
      }
    } catch (err) {
      console.error("Erro ao buscar /api/herois:", err);
    } finally { _heroisPromise = null; }
    return window.herois || [];
  })();
  return _heroisPromise;
}

function normalizarTexto(txt) {
  return String(txt || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

// Nome do her\u00f3i para MOSTRAR no idioma da tela (`nomeHeroi`, do public.js). O
// ingl\u00eas continua sendo a chave de tudo neste arquivo \u2014 `feEstado`, as rotas de
// GvG e do otimizador, a configura\u00e7\u00e3o salva por her\u00f3i \u2014; s\u00f3 o texto muda.
function ferNomeHeroi(nome) {
  return typeof window.nomeHeroi === "function" ? window.nomeHeroi(nome) : String(nome || "");
}

// Casa o termo contra o nome em ingl\u00eas, o portugu\u00eas e os apelidos, sem acento e
// em qualquer ordem de palavras: o mesmo crit\u00e9rio da lista de Builds
// (`correspondeBusca`, do public.js), valendo nos dois idiomas da tela.
function ferHeroiCasaBusca(h, termo) {
  if (typeof correspondeBusca === "function") return correspondeBusca(termo, h.nome, h.nome_pt, h.apelidos);
  const q = normalizarTexto(termo);
  return !q || [h.nome, h.nome_pt, h.apelidos].some(v => normalizarTexto(v).includes(q));
}

// Alfabeto do nome que est\u00e1 na tela. O cat\u00e1logo chega na ordem do ingl\u00eas, que
// em portugu\u00eas p\u00f5e a Yufina Abissal (Abyssal Yufine) no meio dos "A".
function ferOrdemPorNome(a, b) {
  return ferNomeHeroi(a.nome).localeCompare(ferNomeHeroi(b.nome), "pt-BR");
}

// ---------------------------------------------------------------------------
// 2. CENTRAL DE GUERRA DE GUILDAS (GVG META)
// ---------------------------------------------------------------------------
async function carregarGvG() {
  await obterListaHerois();
  await carregarDefesasGvG();
}

let ultimasDefesasGvG = [];
// Cada chamada leva um número; só a mais recente desenha. Entrar e sair da aba
// (ou trocar de idioma) depressa dispara pedidos sobrepostos, e sem isso a
// resposta que chega por último — que pode ser a mais antiga — venceria.
let gvgDefesasPedido = 0;

async function carregarDefesasGvG() {
  const pedido = ++gvgDefesasPedido;
  try {
    const en = ehIngles();
    const r = await fetch(`/api/gvg/defesas${en ? "?idioma=en" : ""}`);
    const d = await r.json();
    if (pedido !== gvgDefesasPedido) return;
    if (d.ok && d.defesas) {
      ultimasDefesasGvG = d.defesas;
      renderizarPilulasDefesasPopulares(d.defesas);
    }
  } catch (err) {
    if (pedido !== gvgDefesasPedido) return;
    console.error("Erro ao carregar defesas de GvG:", err);
  }
  atualizarSlotsGvGVisual();
  buscarCountersDefesaAtual();
}

function renderizarPilulasDefesasPopulares(defesas) {
  const cxPilulas = $("gvg-defesas-populares");
  if (!cxPilulas) return;
  cxPilulas.innerHTML = "";

  // Sem relato nenhum a lista nasce vazia, e é assim que tem que ser: as
  // quatro defesas que apareciam aqui antes eram inventadas. Ela se enche
  // sozinha conforme as pessoas reportam.
  const en = ehIngles();
  const lista = defesas !== undefined ? defesas : ultimasDefesasGvG;
  if (!lista || !lista.length) {
    const vazio = document.createElement("span");
    vazio.className = "populares-vazio";
    vazio.textContent = en ? "no towers reported yet — choose the 3 heroes above" : "nenhuma torre reportada ainda — escolha os 3 heróis acima";
    cxPilulas.appendChild(vazio);
    return;
  }

  // Cartão com o rosto dos três: a lista em texto era uma parede de nomes
  // compridos ("Artista Marcial Ken + Purpúrio Réliquo + …") difícil de bater
  // o olho. Só as primeiras aparecem; o resto abre no botão.
  const rosto = nome => {
    const h = window.heroisPorNome?.get(nome)
      || (window.herois || []).find(x => x.nome.toLowerCase() === String(nome).toLowerCase());
    const mostrado = escaparFerramentas(ferNomeHeroi(nome));
    return `<img src="${escaparFerramentas(h?.icone || HEROI_FALLBACK_SVG)}" alt="${mostrado}" title="${mostrado}" width="40" height="40" loading="lazy" data-reserva="${HEROI_FALLBACK_SVG}">`;
  };
  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const visiveis = gvgPopularesAbertas ? lista : lista.slice(0, GVG_POPULARES_INICIAIS);
  visiveis.forEach(d => {
    const vitorias = (d.counters || []).reduce((s, c) => s + (c.wins || 0), 0);
    const derrotas = (d.counters || []).reduce((s, c) => s + (c.losses || 0), 0);
    const cartao = document.createElement("button");
    cartao.type = "button";
    cartao.className = "gvg-torre-relatada";
    cartao.dataset.chave = gvgChaveTrio(d.heroes);
    const nomes = d.heroes.map(ferNomeHeroi).join(" · ");
    const resultado = en
      ? `Attacks reported: ${vitorias} won, ${derrotas} lost`
      : `Ataques relatados: ${plural(vitorias, "venceu", "venceram")}, ${plural(derrotas, "perdeu", "perderam")}`;
    cartao.setAttribute("aria-label", `${nomes}. ${resultado}`);
    cartao.innerHTML = `
      <span class="torre-rostos">${d.heroes.map(rosto).join("")}</span>
      <span class="torre-nomes">${escaparFerramentas(nomes)}</span>
      <span class="torre-rodape" title="${escaparFerramentas(resultado)}">
        <span class="torre-relatos">${plural(d.total_battles, en ? "report" : "relato", en ? "reports" : "relatos")}</span>
        ${vitorias ? `<span class="torre-res venceu">✓ ${vitorias}</span>` : ""}
        ${derrotas ? `<span class="torre-res perdeu">✗ ${derrotas}</span>` : ""}
      </span>`;
    cartao.onclick = () => {
      feEstado.gvgDefesa = [...d.heroes];
      atualizarSlotsGvGVisual();
      buscarCountersDefesaAtual();
    };
    cxPilulas.appendChild(cartao);
  });
  if (lista.length > GVG_POPULARES_INICIAIS) {
    const mais = document.createElement("button");
    mais.type = "button";
    mais.className = "gvg-torres-mais";
    mais.textContent = gvgPopularesAbertas
      ? (en ? "Show fewer" : "Mostrar menos")
      : (en ? `Show all ${lista.length} towers` : `Ver todas as ${lista.length} torres`);
    mais.onclick = () => { gvgPopularesAbertas = !gvgPopularesAbertas; renderizarPilulasDefesasPopulares(); };
    cxPilulas.appendChild(mais);
  }
  const resumo = $("gvg-populares-resumo");
  if (resumo) {
    const relatos = lista.reduce((s, d) => s + (d.total_battles || 0), 0);
    resumo.textContent = en
      ? `${lista.length} towers · ${relatos} reports`
      : `${plural(lista.length, "torre", "torres")} · ${plural(relatos, "relato", "relatos")}`;
  }
  marcarTorreRelatadaEscolhida();
}

const GVG_POPULARES_INICIAIS = 8;
let gvgPopularesAbertas = false;

function gvgChaveTrio(herois) {
  return (herois || []).map(h => String(h).toLowerCase()).sort().join("|");
}

// Destaca o cartão da torre que está nos três espaços de cima, venha a escolha
// do cartão ou herói por herói.
function marcarTorreRelatadaEscolhida() {
  const chave = feEstado.gvgDefesa.every(Boolean) ? gvgChaveTrio(feEstado.gvgDefesa) : "";
  document.querySelectorAll("#gvg-defesas-populares .gvg-torre-relatada").forEach(c => {
    const escolhida = !!chave && c.dataset.chave === chave;
    c.classList.toggle("escolhida", escolhida);
    c.setAttribute("aria-pressed", String(escolhida));
  });
}

function atualizarSlotsGvGVisual() {
  for (let i = 0; i < 3; i++) {
    const nome = feEstado.gvgDefesa[i];
    const slotEl = $(`gvg-slot-${i}`);
    if (!slotEl) continue;

    const h = (window.herois || []).find(x => x.nome.toLowerCase() === (nome || "").toLowerCase());
    const en = ehIngles();
    const mostrado = ferNomeHeroi(nome);
    slotEl.innerHTML = `
      <img src="${escaparFerramentas(h ? h.icone : HEROI_FALLBACK_SVG)}" alt="${escaparFerramentas(mostrado)}" class="gvg-slot-foto" data-reserva="${HEROI_FALLBACK_SVG}">
      <span class="gvg-slot-nome">${escaparFerramentas(mostrado) || (en ? 'Select' : 'Selecionar')}</span>
      <span class="gvg-slot-hint">${en ? 'Change' : 'Trocar'}</span>
    `;
    slotEl.onclick = () => abrirModalEscolherHeroiGvG(i);
    slotEl.onkeydown = e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrirModalEscolherHeroiGvG(i); }
    };
  }
  marcarTorreRelatadaEscolhida();
}

let gvgModalOrigem = null;

function gvgModalAberto() {
  const modal = $("gvg-modal-seletor");
  return !!modal && !modal.classList.contains("oculto");
}

/**
 * Fecha o seletor. `devolverFoco` é falso quando ele fecha porque a aba mudou:
 * o slot que abriu o modal já não está à vista, e o foco ficaria num painel
 * escondido.
 */
function fecharModalEscolherHeroiGvG(devolverFoco = true) {
  const modal = $("gvg-modal-seletor");
  if (!modal || modal.classList.contains("oculto")) return;
  modal.classList.add("oculto");
  if (!devolverFoco) return;
  const slot = $(`gvg-slot-${feEstado.slotGvgEditando}`) || gvgModalOrigem;
  if (slot && slot.isConnected) slot.focus();
}

function gvgFocaveisDoModal(modal) {
  return Array.from(modal.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'))
    .filter(el => !el.disabled && el.getClientRects().length > 0);
}

/**
 * Liga uma vez o que o modal precisa para ser um diálogo de verdade: papel e
 * rótulo ARIA, Esc e clique no fundo para fechar, Tab preso dentro dele e
 * fechamento quando a aba muda — ele mora fora dos painéis, então sem isso
 * seguia aberto por cima de qualquer outra aba, com o fundo engolindo os cliques.
 */
function gvgModalLigar() {
  const modal = $("gvg-modal-seletor");
  if (!modal || modal.dataset.iniciado === "sim") return;
  modal.dataset.iniciado = "sim";

  const caixa = modal.querySelector(".modal-caixa") || modal;
  caixa.setAttribute("role", "dialog");
  caixa.setAttribute("aria-modal", "true");

  // Só fecha se o clique COMEÇOU no fundo: arrastar para selecionar o texto da
  // busca e soltar fora não pode fechar o modal.
  let comecouNoFundo = false;
  modal.addEventListener("mousedown", e => { comecouNoFundo = e.target === modal; });
  modal.addEventListener("click", e => {
    if (e.target === modal && comecouNoFundo) fecharModalEscolherHeroiGvG();
    comecouNoFundo = false;
  });

  document.addEventListener("keydown", e => {
    if (!gvgModalAberto()) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      fecharModalEscolherHeroiGvG();
      return;
    }
    if (e.key !== "Tab") return;
    const itens = gvgFocaveisDoModal(caixa);
    if (!itens.length) { e.preventDefault(); return; }
    const primeiro = itens[0];
    const ultimo = itens[itens.length - 1];
    if (!caixa.contains(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? ultimo : primeiro).focus();
    } else if (e.shiftKey && document.activeElement === primeiro) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && document.activeElement === ultimo) {
      e.preventDefault();
      primeiro.focus();
    }
  }, true);

  window.addEventListener("hashchange", () => fecharModalEscolherHeroiGvG(false));
  // a aba vive no caminho desde 11/2026: voltar/avançar chega por popstate
  window.addEventListener("popstate", () => fecharModalEscolherHeroiGvG(false));
  const painel = $("painel-gvg");
  if (painel && typeof MutationObserver === "function") {
    new MutationObserver(() => {
      if (painel.classList.contains("oculto")) fecharModalEscolherHeroiGvG(false);
    }).observe(painel, { attributes: true, attributeFilter: ["class"] });
  }
}

function abrirModalEscolherHeroiGvG(slotIndex) {
  feEstado.slotGvgEditando = slotIndex;
  const modal = $("gvg-modal-seletor");
  const buscaInput = $("gvg-seletor-busca");

  if (!modal) return;
  gvgModalLigar();
  gvgModalOrigem = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // O rótulo sai do título já traduzido, a cada abertura. Não dá id ao <h4>:
  // o public.js usa o id como chave do texto original em português.
  const titulo = modal.querySelector("h4");
  const caixa = modal.querySelector(".modal-caixa");
  if (titulo && caixa) caixa.setAttribute("aria-label", titulo.textContent.trim());
  const fechar = $("gvg-seletor-fechar");
  if (fechar) fechar.setAttribute("aria-label", ehIngles() ? "Close" : "Fechar");
  modal.classList.remove("oculto");
  if (buscaInput) {
    buscaInput.value = "";
    buscaInput.focus();
    buscaInput.oninput = () => filtrarGradeSeletorGvG(buscaInput.value);
  }

  filtrarGradeSeletorGvG("");
}

function filtrarGradeSeletorGvG(termo) {
  const grade = $("gvg-seletor-grade");
  if (!grade) return;
  grade.innerHTML = "";

  const filtrados = (window.herois || []).filter(h => {
    if (feEstado.gvgDefesa.some((nome, i) => i !== feEstado.slotGvgEditando && nome === h.nome)) return false;
    return ferHeroiCasaBusca(h, termo);
  }).sort(ferOrdemPorNome);

  filtrados.slice(0, 60).forEach(h => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "gvg-picker-item";
    const mostrado = ferNomeHeroi(h.nome);
    item.innerHTML = `
      <img src="${escaparFerramentas(h.icone || HEROI_FALLBACK_SVG)}" alt="${escaparFerramentas(mostrado)}" data-reserva="${HEROI_FALLBACK_SVG}">
      <span>${escaparFerramentas(mostrado)}</span>
    `;
    item.onclick = () => {
      feEstado.gvgDefesa[feEstado.slotGvgEditando] = h.nome;
      atualizarSlotsGvGVisual();
      fecharModalEscolherHeroiGvG();
      buscarCountersDefesaAtual();
    };
    grade.appendChild(item);
  });
}

let gvgPedido = 0;
// Última resposta de cada torre (trio + idioma). Voltar à aba com a mesma
// torre desenhava o "Buscando..." por cima do resultado e pedia de novo uma
// consulta de ~250 ms de CPU no servidor; agora ela sai na hora e só vai ao
// servidor depois de um minuto (ou logo depois de um relato, com `fresco`).
const gvgCountersGuardados = new Map();
const GVG_COUNTERS_VALIDADE = 60000;

function desenharCountersGvG(box, d, trio, en) {
  const temRelato = d.ok && d.defesa && (d.defesa.counters || []).length;
  const temPalpite = d.ok && d.rta && (d.rta.trios || []).length;

  if (!temRelato && !temPalpite) {
    const torre = trio.map(n => escaparFerramentas(ferNomeHeroi(n))).join(" + ");
    box.innerHTML = `
      <div class="aviso-vazio-card">
        <div class="vazio-icon">🛡️</div>
        <h4>${en ? "Nothing for this tower yet" : "Nada para essa torre ainda"}</h4>
        <p>${en ? `Nobody has reported <b>${torre}</b> yet, and the RTA library doesn't have enough matches against these three to provide a suggestion.<br>Fight and report the match to start this tower's history.` : `Ninguém reportou <b>${torre}</b>, e o acervo de RTA não tem confrontos suficientes contra esses três para arriscar um palpite.<br>Jogue e reporte o resultado para começar o histórico desta torre.`}</p>
      </div>
    `;
    return;
  }

  box.innerHTML = "";
  if (temRelato) renderizarCountersGvG(d.defesa);
  if (temPalpite) renderizarPalpiteRTA(d.rta, temRelato);
}

async function buscarCountersDefesaAtual(fresco = false) {
  const pedido = ++gvgPedido;
  const [h1, h2, h3] = feEstado.gvgDefesa;
  const box = $("gvg-lista-counters");
  if (!box || !h1 || !h2 || !h3) return;

  const en = ehIngles();
  const chave = [h1, h2, h3, en ? "en" : "pt"].join("|");
  const guardado = fresco ? null : gvgCountersGuardados.get(chave);
  if (guardado) {
    desenharCountersGvG(box, guardado.d, [h1, h2, h3], en);
    if (Date.now() - guardado.em < GVG_COUNTERS_VALIDADE) return;
  } else {
    box.innerHTML = `<div class="carregando-linha"><span class="spin"></span> ${en ? "Searching best counter-attacks..." : "Buscando os melhores contra-ataques..."}</div>`;
  }

  try {
    const r = await fetch(`/api/gvg/counters?h1=${encodeURIComponent(h1)}&h2=${encodeURIComponent(h2)}&h3=${encodeURIComponent(h3)}${en ? "&idioma=en" : ""}`);
    const d = await r.json();

    if (pedido !== gvgPedido) return;
    if (!r.ok) throw new Error("Falha na consulta de GvG");

    gvgCountersGuardados.set(chave, { em: Date.now(), d });
    if (gvgCountersGuardados.size > 32) gvgCountersGuardados.delete(gvgCountersGuardados.keys().next().value);
    // revalidou e nada mudou: o que está na tela já é o certo
    if (guardado && JSON.stringify(guardado.d) === JSON.stringify(d)) return;
    desenharCountersGvG(box, d, [h1, h2, h3], en);
  } catch (err) {
    // com resultado guardado na tela, uma falha ao revalidar não o apaga
    if (pedido === gvgPedido && !guardado) box.innerHTML = `<div class="aviso-erro">❌ ${en ? "Error fetching counters from server." : "Erro ao buscar contra-ataques no servidor."}</div>`;
  }
}

function renderizarCountersGvG(defesa) {
  const box = $("gvg-lista-counters");
  if (!box) return;

  const en = ehIngles();
  const counters = defesa.counters || [];
  if (counters.length) {
    const faixa = document.createElement("div");
    faixa.className = "gvg-faixa-origem relato";
    faixa.innerHTML = `<b>${en ? "⚔️ Reported by players" : "⚔️ Relatado por quem jogou"}</b>
      <span>${en ? "Real Guild War data, shared by players who fought this tower." : "Guerra de Guildas de verdade, contada por quem enfrentou essa torre."}</span>`;
    box.appendChild(faixa);
  }
  counters.forEach(cnt => {
    const card = document.createElement("div");
    card.className = "gvg-counter-card";

    // Heróis de Ataque
    const atkFotos = cnt.heroes.map(nome => {
      const h = (window.herois || []).find(x => x.nome.toLowerCase() === nome.toLowerCase());
      const mostrado = ferNomeHeroi(h ? h.nome : nome);
      return `
        <div class="gvg-heroi-chip">
          <img src="${escaparFerramentas(h ? h.icone : HEROI_FALLBACK_SVG)}" alt="${escaparFerramentas(mostrado)}" data-reserva="${HEROI_FALLBACK_SVG}">
          <span>${escaparFerramentas(mostrado)}</span>
        </div>
      `;
    }).join("");

    const winrate = cnt.winrate || 0;
    const wrClass = winrate >= 85 ? 'top' : (winrate >= 70 ? 'bom' : 'regular');

    card.innerHTML = `
      <div class="guia-titulo">${en ? "Team to use" : "Time a ser usado"}</div>
      <div class="cnt-topo">
        <div class="cnt-heroes">${atkFotos}</div>
        <div class="cnt-wr-box ${wrClass}">
          <span class="wr-pct">${winrate}%</span>
          <span class="wr-label">${en ? "Win Rate" : "Taxa de Vitória"}</span>
        </div>
      </div>
      <div class="cnt-metricas">
        <span>🏆 <b>${cnt.wins}</b> ${en ? "Wins" : "Vitórias"}</span>
        <span>❌ <b>${cnt.losses}</b> ${en ? "Losses" : "Derrotas"}</span>
        <span>📊 <b>${cnt.wins + cnt.losses}</b> ${en ? "Matches recorded" : "Batalhas registradas"}</span>
      </div>
      ${(cnt.skill_order || []).length ? `
      <div class="cnt-guia-skills">
        <div class="guia-titulo">${en ? "📋 Skill Priority &amp; Tactical Guide:" : "📋 Ordem das Habilidades &amp; Guia Tático:"}</div>
        <ol class="guia-passos">
          ${cnt.skill_order.map(p => `<li>${escaparFerramentas(p)}</li>`).join("")}
        </ol>
        ${cnt.notes ? `<div class="cnt-notas">💡 <i>${escaparFerramentas(cnt.notes)}</i></div>` : ''}
      </div>` : (cnt.notes ? `<div class="cnt-notas">💡 <i>${escaparFerramentas(cnt.notes)}</i></div>` : '')}
      <div class="cnt-feedback-acoes">
        <span>${en ? "Did you face this tower?" : "Você enfrentou essa torre?"}</span>
        <button type="button" class="btn-vitoria">${en ? "✅ Won" : "✅ Venci"}</button>
        <button type="button" class="btn-derrota">${en ? "❌ Defeated" : "❌ Fui Derrotado"}</button>
      </div>
    `;

    card.querySelector(".btn-vitoria").onclick = () => reportarFeedbackGvG(true, cnt.heroes.join(","));
    card.querySelector(".btn-derrota").onclick = () => reportarFeedbackGvG(false, cnt.heroes.join(","));
    box.appendChild(card);
  });
}

/* O palpite do RTA nunca se disfarça de dado de GvG: caixa própria, cor
   própria, e o aviso do que ele é logo acima. O que ele mostra é "vantagem" em
   pontos percentuais — quanto o herói vai acima da média dele contra aquele
   alvo — e não winrate, justamente para ninguém ler 70% e achar que setenta
   por cento das batalhas de GvG terminaram assim. */
/* A linha do tempo do primeiro turno. A ordem é observada (Prontidão inicial
   no acervo); a habilidade sai dos efeitos que o compêndio marca na skill. */
function ordemDeAberturaHTML(abertura) {
  if (!abertura.length) return "";
  const en = ehIngles();
  return abertura.map(l => {
    const h = (window.herois || []).find(x => x.nome.toLowerCase() === l.heroi.toLowerCase());
    const mostrado = ferNomeHeroi(h ? h.nome : l.heroi);
    const pc = l.pc == null
      ? `<span class="pc-sem" title="${en ? "the library does not have enough matches for this hero" : "o acervo não tem partidas suficientes desse herói"}">${en ? "no sample" : "sem amostra"}</span>`
      : `<span class="pc-val" title="${en ? `median of ${(l.amostra || 0).toLocaleString("en-US")} library matches` : `mediana de ${(l.amostra || 0).toLocaleString("pt-BR")} partidas do acervo`}">${l.pc}% ${en ? "CR" : "PC"}</span>`;

    const s = l.skill;
    const chips = s ? [
      ...(s.buff || []).map(b => `<span class="chip buff">+ ${escaparFerramentas(traduzirEfeitoOuBuff(b))}</span>`),
      ...(s.debuff || []).map(d => `<span class="chip debuff">− ${escaparFerramentas(traduzirEfeitoOuBuff(d))}</span>`),
      ...(s.efeitos || []).map(e => `<span class="chip efeito">${escaparFerramentas(traduzirEfeitoOuBuff(e))}</span>`),
    ].join("") : "";

    const cdTexto = s && s.recarga ? (en ? `cooldown ${s.recarga}` : `recarga ${s.recarga}`) : (en ? "no cooldown" : "sem recarga");
    const almaTexto = en ? "soulburn" : "queima de alma";
    const motivoTexto = s ? traduzirMotivoAbertura(s.motivo) : "";

    const vazioTexto = l.lado === "defesa"
      ? (en ? "Enemy defense — AI controlled" : "Defesa inimiga — controlada pela IA")
      : (en ? "Your team — skill suggestion unavailable" : "Seu time — sugestão de habilidade indisponível");

    const skillHTML = s && s.nome ? `
      <div class="ordem-skill">
        ${s.icone ? `<img class="ordem-skill-icone" src="${escaparFerramentas(s.icone)}" alt="" data-ao-falhar="remover">` : ""}
        <div class="ordem-skill-corpo">
          <div class="ordem-skill-nome">
            <b>S${s.indice}</b> ${escaparFerramentas(s.nome)}
            <span class="cd">${cdTexto}</span>
            ${s.alma_queima ? `<span class="cd alma">${almaTexto}</span>` : ""}
          </div>
          <div class="ordem-skill-motivo">${escaparFerramentas(motivoTexto)}</div>
          ${chips ? `<div class="ordem-chips">${chips}</div>` : ""}
        </div>
      </div>` : `<div class="ordem-skill vazio">${vazioTexto}</div>`;

    const ladoRotulo = l.lado === "defesa"
      ? (en ? "Enemy defense" : "Defesa inimiga")
      : (en ? "Your team" : "Seu time");

    return `
      <div class="ordem-linha ${l.lado}">
        <span class="ordem-num">${l.ordem}</span>
        <div class="ordem-heroi">
          <img src="${escaparFerramentas(h ? h.icone : HEROI_FALLBACK_SVG)}" alt="${escaparFerramentas(mostrado)}" data-reserva="${HEROI_FALLBACK_SVG}">
          <span class="ordem-nome">${escaparFerramentas(mostrado)}<small style="display:block;font-weight:400">${ladoRotulo}</small></span>
          ${pc}
        </div>
        ${skillHTML}
      </div>`;
  }).join("");
}


function renderizarPalpiteRTA(rta, jaTemRelato) {
  const box = $("gvg-lista-counters");
  if (!box) return;

  const en = ehIngles();
  const quando = rta.gerado_em
    ? new Date(rta.gerado_em * 1000).toLocaleDateString(en ? "en-US" : "pt-BR") : "—";

  const faixa = document.createElement("div");
  faixa.className = "gvg-faixa-origem palpite";
  faixa.innerHTML = `
    <b>🧭 ${en ? `RTA library suggestion${jaTemRelato ? " (in addition to reports above)" : ""}` : `Palpite do acervo de RTA${jaTemRelato ? " (além dos relatos acima)" : ""}`}</b>
    <span>${en
      ? `No one publishes Guild War data, so this is derived from <b>${(rta.partidas || 0).toLocaleString("en-US")}</b> World Arena matches from our library (${escaparFerramentas(rta.temporada || "—")}, assessed on ${quando}). In Arena it is 4v4 player-controlled; in GvG defense is <b>AI</b> in 3v3. Use this as a starting point — it is not GvG win rate.`
      : `Ninguém publica estatística de Guerra de Guildas, então isto é deduzido de <b>${(rta.partidas || 0).toLocaleString("pt-BR")}</b> partidas da Arena Mundial do acervo próprio (${escaparFerramentas(rta.temporada || "—")}, apurado em ${quando}). Na Arena os dois lados são jogadores e a luta é 4v4; no GvG a defesa é <b>IA</b> e a luta é 3v3. Serve para escolher por onde começar — não é taxa de vitória de GvG.`}</span>`;
  box.appendChild(faixa);

  rta.trios.forEach((trio, i) => {
    const card = document.createElement("div");
    card.className = "gvg-counter-card palpite";

    const fotos = trio.herois.map(nome => {
      const h = (window.herois || []).find(x => x.nome.toLowerCase() === nome.toLowerCase());
      const mostrado = ferNomeHeroi(h ? h.nome : nome);
      return `<div class="gvg-heroi-chip">
          <img src="${escaparFerramentas(h ? h.icone : HEROI_FALLBACK_SVG)}" alt="${escaparFerramentas(mostrado)}" data-reserva="${HEROI_FALLBACK_SVG}">
          <span>${escaparFerramentas(mostrado)}</span>
        </div>`;
    }).join("");

    const linhas = ordemDeAberturaHTML(trio.abertura || []);

    card.innerHTML = `
      <div class="guia-titulo">${en ? "Team to use" : "Time a ser usado"}</div>
      <div class="cnt-topo">
        <div class="cnt-heroes">${fotos}</div>
        <div class="cnt-wr-box palpite">
          <span class="wr-pct">${trio.counter >= 0 ? "+" : ""}${trio.counter.toFixed(1)}</span>
          <span class="wr-label">${en ? "advantage (pp)" : "vantagem (pp)"}</span>
        </div>
      </div>
      <div class="cnt-metricas">
        <span>🎯 ${en ? "counter" : "confronto"} <b>${trio.counter >= 0 ? "+" : ""}${trio.counter.toFixed(1)}</b></span>
        <span>🤝 ${en ? "synergy" : "sinergia"} <b>${trio.sinergia >= 0 ? "+" : ""}${trio.sinergia.toFixed(1)}</b></span>
        <span>📚 <b>${(trio.encontros || 0).toLocaleString(en ? "en-US" : "pt-BR")}</b> ${en ? "matches in database" : "confrontos no acervo"}</span>
      </div>
      ${linhas ? `
      <div class="palpite-detalhe">
        <div class="guia-titulo">${en ? "Suggested skill usage order" : "Sugestão de habilidades a serem utilizadas"}</div>
        ${linhas}
      </div>` : ''}
      <div class="cnt-feedback-acoes">
        <span>${en ? "Did you face this tower?" : "Testou esse trio no GvG?"}</span>
        <button type="button" class="btn-vitoria">${en ? "✅ Won" : "✅ Venci"}</button>
        <button type="button" class="btn-derrota">${en ? "❌ Defeated" : "❌ Fui Derrotado"}</button>
      </div>`;
    card.querySelector(".btn-vitoria").onclick = () => reportarFeedbackGvG(true, trio.herois.join(","));
    card.querySelector(".btn-derrota").onclick = () => reportarFeedbackGvG(false, trio.herois.join(","));
    box.appendChild(card);
  });
}


async function reportarFeedbackGvG(vitoria, ataqueStr) {
  const ataque = ataqueStr.split(",");
  try {
    const r = await fetch("/api/gvg/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        defesa: feEstado.gvgDefesa,
        ataque: ataque,
        vitoria: vitoria,
        reporter: "Web Feedback",
      }),
    });
    const d = await r.json().catch(() => ({}));
    const en = ehIngles();
    if (d.ok) {
      if (typeof mostrarToast === "function") {
        mostrarToast(en ? `✅ Battle recorded! New win rate: ${d.winrate}%` : `✅ Batalha computada! Nova taxa de vitória: ${d.winrate}%`);
      }
      buscarCountersDefesaAtual(true);   // o relato acabou de mudar a torre
    } else if (typeof mostrarToast === "function") {
      mostrarToast(r.status === 429
        ? (en ? "⏳ Too many reports in a short time. Wait a moment and try again." : "⏳ Relatos demais em pouco tempo. Aguarde um instante e tente de novo.")
        : (en ? "❌ The report was not accepted." : `❌ O relato não foi aceito${!en && d.erro ? `: ${d.erro}` : "."}`), 5000);
    }
  } catch (err) {
    if (typeof mostrarToast === "function") mostrarToast(ehIngles() ? "❌ Failed to send feedback." : "❌ Falha ao enviar feedback.");
  }
}

// ---------------------------------------------------------------------------
// 3. ESTATÍSTICAS DA LOJA DO GARO (SECRET SHOP)
// ---------------------------------------------------------------------------
async function carregarGaro() {
  await carregarGaroAnalytics(feEstado.garoPeriodo || "7d");
}

// Mesmo esquema do GvG: clicar 7d e logo 30d não pode terminar com o painel
// mostrando 7d porque essa resposta chegou depois.
let garoPedido = 0;

async function carregarGaroAnalytics(periodo = "7d") {
  const pedido = ++garoPedido;
  feEstado.garoPeriodo = periodo;
  document.querySelectorAll(".garo-periodo-btn").forEach(b => {
    b.classList.toggle("ativo", b.dataset.p === periodo);
  });

  try {
    const en = ehIngles(); const r = await fetch(`/api/garo/stats?periodo=${encodeURIComponent(periodo)}${en ? "&idioma=en" : ""}`);
    const d = await r.json();
    if (pedido !== garoPedido) return;
    if (d.ok && d.dados) {
      renderizarGaroDashboard(d.dados);
    }
  } catch (err) {
    if (pedido !== garoPedido) return;
    console.error("Erro ao carregar métricas do Garo:", err);
  }
}

function renderizarGaroDashboard(dados) {
  const t = dados.totais || {};
  const e = dados.eficiencia || {};

  if ($("garo-kpi-ss")) $("garo-kpi-ss").textContent = (t.skystones || 0).toLocaleString("pt-BR");
  if ($("garo-kpi-cov")) $("garo-kpi-cov").textContent = (t.covenant_bookmarks || 0).toLocaleString("pt-BR");
  if ($("garo-kpi-mys")) $("garo-kpi-mys").textContent = (t.mystic_medals || 0).toLocaleString("pt-BR");
  if ($("garo-kpi-ouro")) $("garo-kpi-ouro").textContent = `${((t.gold || 0) / 1000000).toFixed(1)}M`;

  if ($("garo-ss-cov")) $("garo-ss-cov").textContent = `${e.ss_por_covenant || 0} SS`;
  if ($("garo-ss-mys")) $("garo-ss-mys").textContent = `${e.ss_por_mystic || 0} SS`;
  const en = ehIngles();
  if ($("garo-vantagem")) {
    $("garo-vantagem").textContent = en
      ? `+${e.covenants_ganhos_a_mais || 0} Bookmarks and +${e.mystics_ganhos_gratis || 0} Mystic Medals vs Normal Shop!`
      : `+${e.covenants_ganhos_a_mais || 0} Marcadores e +${e.mystics_ganhos_gratis || 0} Medalhas Místicas vs Loja Normal!`;
  }

  renderizarGraficoGaro(dados.serie_temporal || []);
  renderizarTabelaGaro(dados.sessoes || []);
}

function renderizarGraficoGaro(serie) {
  const container = $("garo-grafico-svg");
  if (!container) return;

  const en = ehIngles();
  if (!serie.length) {
    container.innerHTML = `<div class="aviso-vazio">${en ? "No data in selected period." : "Sem dados no período selecionado."}</div>`;
    return;
  }

  const maxSS = Math.max(...serie.map(s => s.skystones), 100);
  const w = 680;
  const h = 180;
  const padding = 35;

  const barWidth = Math.max(16, Math.min(40, (w - padding * 2) / serie.length - 12));

  let barrasSvg = "";
  serie.forEach((item, idx) => {
    const x = padding + idx * ((w - padding * 2) / serie.length) + 8;
    const barHeight = (item.skystones / maxSS) * (h - padding * 2);
    const y = h - padding - barHeight;
    const dataFmt = item.date.slice(5);

    barrasSvg += `
      <rect x="${x}" y="${y}" width="${barWidth}" height="${barHeight}" rx="4" fill="url(#gradGaro)" class="bar-garo">
        <title>${item.date}: ${item.skystones} Skystones | ${item.covenants} Marcadores | ${item.mystics} Místicos</title>
      </rect>
      <text x="${x + barWidth/2}" y="${h - 12}" fill="#8892b0" font-size="10" text-anchor="middle">${dataFmt}</text>
      <text x="${x + barWidth/2}" y="${y - 6}" fill="#e5a93c" font-size="10" font-weight="bold" text-anchor="middle">${item.skystones}</text>
    `;
  });

  container.innerHTML = `
    <svg viewBox="0 0 ${w} ${h}" class="svg-grafico">
      <defs>
        <linearGradient id="gradGaro" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#e5a93c" stop-opacity="0.9"/>
          <stop offset="100%" stop-color="#d97706" stop-opacity="0.3"/>
        </linearGradient>
      </defs>
      <line x1="${padding}" y1="${h - padding}" x2="${w - padding}" y2="${h - padding}" stroke="#2f353f" stroke-width="1"/>
      ${barrasSvg}
    </svg>
  `;
}

function renderizarTabelaGaro(sessoes) {
  const corpo = $("garo-tabela-corpo");
  if (!corpo) return;
  corpo.innerHTML = "";

  const en = ehIngles();
  if (!sessoes.length) {
    corpo.innerHTML = `<tr><td colspan="6" class="vazio-td">${en ? "No sessions logged in this period." : "Nenhuma sessão registrada neste período."}</td></tr>`;
    return;
  }

  sessoes.forEach(s => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td><b>${s.date}</b></td>
      <td class="col-destaque-ss">💎 ${s.skystones_spent} SS</td>
      <td class="col-cov">📜 ${s.covenant_packs * 5} (${s.covenant_packs}x)</td>
      <td class="col-mys">🔮 ${s.mystic_packs * 50} (${s.mystic_packs}x)</td>
      <td class="col-ouro">💰 ${(s.gold_spent / 1000).toLocaleString("pt-BR")}k</td>
      <td class="col-notas"><small>${escaparFerramentas(s.notes || '—')}</small></td>
    `;
    corpo.appendChild(tr);
  });
}

async function submeterSessaoGaroManual() {
  const ss = Number($("garo-in-ss")?.value) || 0;
  const cov = Number($("garo-in-cov")?.value) || 0;
  const mys = Number($("garo-in-mys")?.value) || 0;

  if (ss <= 0) {
    if (typeof mostrarToast === "function") mostrarToast(ehIngles() ? "❌ Enter the amount of Skystones spent." : "❌ Informe a quantidade de Skystones gastas.");
    return;
  }

  try {
    const r = await fetch("/api/garo/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        skystones: ss,
        covenant_packs: cov,
        mystic_packs: mys,
        notes: "Registro manual via Web",
      }),
    });

    const d = await r.json().catch(() => ({}));
    const en = ehIngles();
    if (d.ok) {
      if (typeof mostrarToast === "function") mostrarToast(en ? "✅ Session saved!" : "✅ Sessão registrada com sucesso!");
      $("garo-modal-manual").classList.add("oculto");
      carregarGaroAnalytics(feEstado.garoPeriodo);
    } else if (typeof mostrarToast === "function") {
      mostrarToast(r.status === 429
        ? (en ? "⏳ Too many requests. Wait a moment and try again." : "⏳ Requisições demais. Aguarde um instante e tente de novo.")
        : (en ? "❌ The session was not saved." : `❌ A sessão não foi salva${d.erro ? `: ${d.erro}` : "."}`), 5000);
    }
  } catch (err) {
    if (typeof mostrarToast === "function") mostrarToast(ehIngles() ? "❌ Failed to save the shop session." : "❌ Falha ao salvar sessão da loja.");
  }
}

// ---------------------------------------------------------------------------
// INICIALIZAÇÃO DO MÓDULO E EXPORTAÇÕES GLOBAIS
// ---------------------------------------------------------------------------
function inicializarModuloFerramentas() {
  // Botões de período da Loja
  document.querySelectorAll(".garo-periodo-btn").forEach(btn => {
    btn.onclick = () => carregarGaroAnalytics(btn.dataset.p);
  });

  // Modais da Loja Manual
  if ($("btn-abrir-garo-manual")) $("btn-abrir-garo-manual").onclick = () => $("garo-modal-manual").classList.remove("oculto");
  if ($("btn-fechar-garo-manual")) $("btn-fechar-garo-manual").onclick = () => $("garo-modal-manual").classList.add("oculto");
  if ($("btn-salvar-garo-manual")) $("btn-salvar-garo-manual").onclick = submeterSessaoGaroManual;

  // Modal Seletor GvG
  gvgModalLigar();
  if ($("gvg-seletor-fechar")) $("gvg-seletor-fechar").onclick = () => fecharModalEscolherHeroiGvG();

  tlLigarEventos();

  // public.js waits for this module, then initializes only the selected tab.
}

window.carregarGvG = carregarGvG;
window.carregarGaro = carregarGaro;
window.reportarFeedbackGvG = reportarFeedbackGvG;
window.inicializarModuloFerramentas = inicializarModuloFerramentas;

// ---------------------------------------------------------------------------
// Auto-inicialização — precisa ser a ÚLTIMA coisa do arquivo.
// ---------------------------------------------------------------------------
// `inicializarModuloFerramentas` toca nomes `let` e `const` declarados no resto
// do arquivo. Chamar antes de essas linhas rodarem cai na zona morta temporal e
// levanta ReferenceError ainda no boot, sem sintoma além do erro no console.

// ===========================================================================
// LINHA DO TEMPO — banners e rotação de loja
// ===========================================================================
// Todo nome de topo daqui começa com `tl`: este arquivo divide o escopo léxico
// global com o public.js, e nome repetido entre os dois derruba o arquivo
// inteiro no parse, sem erro visível na tela.

// A chave é a mesma que vem do espelho; os rótulos seguem o idioma da tela.
const TL_TIPOS = {
  "covenant":           { pt: "Convocação do Pacto",     en: "Covenant Summon",       icone: "🔮", cor: "#a78bfa" },
  "mystic":             { pt: "Convocação Mística",      en: "Mystic Summon",         icone: "🌙", cor: "#60a5fa" },
  "powder-shop":        { pt: "Loja de Pó — artefatos",  en: "Powder Shop — artifacts", icone: "✨", cor: "#fbbf24" },
  "galaxy-coin-shop":   { pt: "Loja de Moeda Galáctica", en: "Galaxy Coin Shop",      icone: "🌌", cor: "#f472b6" },
  "covenant-coin-shop": { pt: "Loja de Moeda do Pacto",  en: "Covenant Coin Shop",    icone: "🪙", cor: "#34d399" },
};

const TL_DIA = 86400000;
// Geometria da faixa. O retrato é o que identifica o banner — num rosto de 24px
// não dá para saber quem é, que era a queixa da primeira versão. 44px é o menor
// tamanho em que o personagem se reconhece de relance, e barra e sublinha são
// dimensionadas a partir dele, não o contrário.
const TL_LADO_ROSTO = 44;
const TL_ALTURA_BARRA = 60;
// Largura mínima de barra: abaixo disto não cabe nem um retrato. Evento de dois
// dias na escala "Tudo" daria 10px, e uma barra de 10px é um risco no meio da
// tela — não dá para ver nem clicar.
const TL_LARGURA_MINIMA = TL_LADO_ROSTO + 12;
// Teto de fileiras de retratos numa barra. A sublinha atravessa os oito anos e
// tem a altura da barra mais alta dela, então um único banner raro de 8
// personagens empilhados em 8 fileiras abria um vão de 400 px na faixa inteira.
// Com duas, o Pacto (herói + artefato) cabe empilhado na coluna de 7 dias, e só
// o elenco maior que isso alarga a barra.
const TL_MAX_FILEIRAS = 2;

let tlDados = null;            // { itens, herois, artefatos } — buscado uma vez
let tlBuscando = null;         // promessa em voo, para dois cliques não baixarem duas vezes
let tlJanelaDias = 45;         // metade da janela; 0 = tudo
let tlTiposOcultos = new Set();
let tlRelogio = null;

function tlTipo(chave) {
  return TL_TIPOS[chave] || { pt: chave, en: chave, icone: "•", cor: "#94a3b8" };
}

function tlRotuloTipo(chave, en) {
  const t = tlTipo(chave);
  return en ? t.en : t.pt;
}

/** A ficha resolvida de um herói/artefato da entrada, ou um substituto. */
function tlFicha(apelido, ehArtefato) {
  const mapa = (tlDados && (ehArtefato ? tlDados.artefatos : tlDados.herois)) || {};
  return mapa[apelido] || { codigo: "", nome: apelido, nome_pt: "", icone: "", raridade: 0 };
}

function tlNome(ficha, en) {
  return (!en && ficha.nome_pt) ? ficha.nome_pt : ficha.nome;
}

function tlNomeEvento(evento, en) {
  return (!en && evento.nome_pt) ? evento.nome_pt : (evento.nome || "");
}

function tlLocale(en) {
  return en ? "en-US" : "pt-BR";
}

// toLocaleDateString com opções monta um Intl.DateTimeFormat novo a cada
// chamada. Na escala "Tudo" são ~1.900 datas por desenho, e isso era metade
// do tempo de tlDesenharLinha. Um formatador por idioma e formato basta.
const TL_FORMATOS_DATA = new Map();
function tlFormato(en, chave, opcoes) {
  const k = `${en ? "en" : "pt"}|${chave}`;
  let f = TL_FORMATOS_DATA.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat(tlLocale(en), opcoes);
    TL_FORMATOS_DATA.set(k, f);
  }
  return f;
}

function tlData(ms, en, comAno) {
  return comAno
    ? tlFormato(en, "dia-mes-ano", { day: "2-digit", month: "short", year: "numeric" }).format(ms)
    : tlFormato(en, "dia-mes", { day: "2-digit", month: "short" }).format(ms);
}

/** "11d 3h" / "3h 20min" — o que falta até `ms`. */
function tlFalta(ms, en) {
  const resto = Math.max(0, ms - Date.now());
  const dias = Math.floor(resto / TL_DIA);
  const horas = Math.floor((resto % TL_DIA) / 3600000);
  const min = Math.floor((resto % 3600000) / 60000);
  if (dias > 0) return `${dias}d ${horas}h`;
  if (horas > 0) return `${horas}h ${min}min`;
  return `${min}min`;
}

function tlEstaNoAr(e, agora) {
  return e.inicio <= agora && agora <= e.fim;
}

// ---------------------------------------------------------------------------
// Carga
// ---------------------------------------------------------------------------

async function tlCarregar() {
  if (tlDados) { tlDesenharTudo(); return; }
  if (tlBuscando) { await tlBuscando; return; }

  // O catálogo do Builds é o que permite clicar num retrato e cair na página do
  // herói; vai junto, sem travar o desenho da linha se ele demorar.
  obterListaHerois().catch(() => {});

  tlBuscando = (async () => {
    try {
      const r = await fetch("/api/codex/timeline");
      const d = await r.json();
      if (!d || !Array.isArray(d.itens)) throw new Error("resposta sem itens");
      tlDados = d;
      tlDesenharTudo();
    } catch (err) {
      console.error("Erro ao carregar a linha do tempo:", err);
      const cx = $("tl-carregando");
      if (cx) {
        cx.classList.remove("oculto");
        cx.textContent = ehIngles()
          ? "Could not load the timeline. Try again in a moment."
          : "Não deu para carregar a linha do tempo. Tente de novo daqui a pouco.";
      }
    } finally {
      tlBuscando = null;
    }
  })();
  await tlBuscando;
}

function tlDesenharTudo() {
  const carregando = $("tl-carregando");
  if (carregando) carregando.classList.add("oculto");
  for (const id of ["tl-agora", "tl-linha-secao", "tl-historico"]) {
    if ($(id)) $(id).classList.remove("oculto");
  }
  // Os filtros de tipo também: trocar o idioma com a aba escondida só avisa a
  // aba que está à vista, e voltar para cá mostrava os filtros no idioma velho.
  tlMontarFiltrosDeTipo();
  tlDesenharAgora();
  if (tlChaveLinha() !== tlChaveDesenhada) tlDesenharLinha();
  tlDesenharBusca();

  // A contagem regressiva só faz sentido enquanto a aba está aberta; o próprio
  // callback confere, então sair da aba não deixa trabalho rodando à toa.
  if (!tlRelogio) {
    tlRelogio = setInterval(() => {
      if (typeof guia !== "undefined" && guia === "timeline" && tlDados) tlDesenharAgora();
    }, 60000);
  }
}

// ---------------------------------------------------------------------------
// "Agora no jogo"
// ---------------------------------------------------------------------------

function tlChipHTML(apelido, ehArtefato, novo, en) {
  const f = tlFicha(apelido, ehArtefato);
  const nome = escaparFerramentas(tlNome(f, en));
  const reserva = ehArtefato ? "" : HEROI_FALLBACK_SVG;
  const img = f.icone || reserva;
  const clicavel = f.codigo ? ` tabindex="0" role="button"` : "";
  return `<span class="tl-chip${f.codigo ? " clicavel" : ""}${novo ? " novo" : ""}"
        data-cod="${escaparFerramentas(f.codigo)}" data-art="${ehArtefato ? "1" : ""}"
        title="${nome}"${clicavel}>
    ${img ? `<img class="tl-chip-img${ehArtefato ? " quadrada" : ""}" src="${escaparFerramentas(img)}" alt=""
             loading="lazy"${reserva ? ` data-reserva="${reserva}"` : ""}>`
          : `<span class="tl-chip-img vazia" aria-hidden="true">?</span>`}
    <span class="tl-chip-nome">${nome}</span>
    ${novo ? `<span class="tl-selo-novo">${en ? "NEW" : "NOVO"}</span>` : ""}
  </span>`;
}

function tlDesenharAgora() {
  const cx = $("tl-agora");
  if (!cx || !tlDados) return;
  const en = ehIngles();
  const agora = Date.now();

  const partes = [`<h3 class="tl-titulo-secao">${en ? "🟢 Live right now" : "🟢 No ar agora"}</h3>`,
                  `<div class="tl-agora-grade">`];

  let houve = 0;
  for (const chave of Object.keys(TL_TIPOS)) {
    const noAr = tlDados.itens.filter(e => e.tipo === chave && tlEstaNoAr(e, agora));
    const aSeguir = tlDados.itens
      .filter(e => e.tipo === chave && e.inicio > agora)
      .sort((a, b) => a.inicio - b.inicio)[0];

    for (const e of noAr) {
      houve++;
      const t = tlTipo(chave);
      const decorrido = Math.min(100, Math.max(0,
        ((agora - e.inicio) / Math.max(1, e.fim - e.inicio)) * 100));
      const chips = [...e.herois.map(h => tlChipHTML(h.id, false, h.novo, en)),
                     ...e.artefatos.map(a => tlChipHTML(a.id, true, a.novo, en))].join("");
      partes.push(`
        <article class="tl-cartao" style="--cor-tipo:${t.cor}">
          <header class="tl-cartao-topo">
            <span class="tl-cartao-tipo">${t.icone} ${escaparFerramentas(tlRotuloTipo(chave, en))}</span>
            <span class="tl-cartao-falta" title="${en ? "Ends on" : "Termina em"} ${tlData(e.fim, en, true)}">
              ${en ? "ends in" : "termina em"} <b>${tlFalta(e.fim, en)}</b>
            </span>
          </header>
          ${e.nome ? `<p class="tl-cartao-nome">${escaparFerramentas(tlNomeEvento(e, en))}</p>` : ""}
          <div class="tl-cartao-elenco">${chips || `<span class="tl-vazio-linha">${
            en ? "no featured units" : "sem destaque de unidade"}</span>`}</div>
          <div class="tl-barra-progresso" role="presentation">
            <span style="width:${decorrido.toFixed(1)}%"></span>
          </div>
          <footer class="tl-cartao-datas">${tlData(e.inicio, en)} → ${tlData(e.fim, en)}</footer>
        </article>`);
    }

    if (!noAr.length && aSeguir) {
      houve++;
      const t = tlTipo(chave);
      const chips = [...aSeguir.herois.map(h => tlChipHTML(h.id, false, h.novo, en)),
                     ...aSeguir.artefatos.map(a => tlChipHTML(a.id, true, a.novo, en))].join("");
      partes.push(`
        <article class="tl-cartao futuro" style="--cor-tipo:${t.cor}">
          <header class="tl-cartao-topo">
            <span class="tl-cartao-tipo">${t.icone} ${escaparFerramentas(tlRotuloTipo(chave, en))}</span>
            <span class="tl-cartao-falta">${en ? "starts in" : "começa em"} <b>${tlFalta(aSeguir.inicio, en)}</b></span>
          </header>
          ${aSeguir.nome ? `<p class="tl-cartao-nome">${escaparFerramentas(tlNomeEvento(aSeguir, en))}</p>` : ""}
          <div class="tl-cartao-elenco">${chips || `<span class="tl-vazio-linha">${
            en ? "not announced yet" : "ainda não anunciado"}</span>`}</div>
          <footer class="tl-cartao-datas">${tlData(aSeguir.inicio, en)} → ${tlData(aSeguir.fim, en)}</footer>
        </article>`);
    }
  }

  partes.push(`</div>`);
  if (!houve) {
    partes.push(`<p class="tl-vazio">${en
      ? "Nothing running — the mirror may be behind. It refreshes 3x a day."
      : "Nada no ar — o espelho pode estar atrasado. Ele se renova 3x por dia."}</p>`);
  }
  cx.innerHTML = partes.join("");
}

// ---------------------------------------------------------------------------
// A linha propriamente dita (barras posicionadas por data)
// ---------------------------------------------------------------------------

function tlMontarFiltrosDeTipo() {
  const cx = $("tl-filtros-tipo");
  if (!cx) return;
  const en = ehIngles();
  cx.innerHTML = Object.keys(TL_TIPOS).map(chave => {
    const t = tlTipo(chave);
    const ativo = !tlTiposOcultos.has(chave);
    return `<button type="button" class="tl-filtro-tipo${ativo ? " ativo" : ""}"
        data-tipo="${chave}" style="--cor-tipo:${t.cor}" aria-pressed="${ativo}">
      ${t.icone} ${escaparFerramentas(tlRotuloTipo(chave, en))}
    </button>`;
  }).join("");
}

/** Janela mostrada e a escala. Dias de folga de cada lado do dia de hoje. */
function tlJanela() {
  const agora = Date.now();
  // "Tudo" com espelho vazio daria Math.min() de lista vazia, que é Infinity, e
  // a largura do trilho viraria NaN.
  if (!tlJanelaDias && tlDados.itens.length) {
    const inicios = tlDados.itens.map(e => e.inicio);
    const fins = tlDados.itens.map(e => e.fim);
    return { ini: Math.min(...inicios), fim: Math.max(...fins), pxDia: 5 };
  }
  return {
    ini: agora - tlJanelaDias * TL_DIA,
    fim: agora + tlJanelaDias * TL_DIA,
    pxDia: tlJanelaDias <= 45 ? 26 : 10,
  };
}

/**
 * Largura e fileiras da barra de um banner com `qtd` retratos, entre `esq` e
 * `dir` (px do trecho visível no trilho). `larguraReal` é a do período
 * inteiro, antes de a janela cortar o que começou antes ou termina depois dela.
 *
 * Todo o elenco aparece. A versão anterior guardava o que não cabia num
 * contador "+N", e na escala "Tudo" (5 px por dia) isso escondia gente em 797
 * de 913 banners — a convocação do Pacto dura 7 dias, vira 35 px, e mostrava o
 * herói sem o artefato dele. Agora o que não cabe na largura desce para a
 * fileira de baixo; passando de `TL_MAX_FILEIRAS`, a barra se alarga em vez de
 * crescer mais. O início continua na data exata; só o elenco grande avança
 * além do fim do período, e a data de fim segue na dica.
 *
 * Largura útil: 1 px de borda e 5 px de respiro de cada lado (box-sizing é
 * border-box), e n retratos ocupam n*44 + (n-1)*4 — daí n*passo + 8 para n.
 */
function tlGeometria(qtd, esq, dir, larguraReal) {
  const passo = TL_LADO_ROSTO + 4;
  const cabemEm = larg => Math.max(1, Math.floor((larg - 8) / passo));
  const umaFileira = Math.max(TL_LARGURA_MINIMA, qtd * passo + 8);
  let larg = Math.max(TL_LARGURA_MINIMA, dir - esq - 2);
  // Barra estreita só porque a janela cortou o banner (começou antes do
  // primeiro dia visível): o período inteiro comporta o elenco numa fileira,
  // então ela alarga em vez de empilhar. Empilhada, uma lasca de dois dias na
  // borda esquerda deixava a sublinha inteira com o dobro da altura.
  if (cabemEm(larg) < qtd && larguraReal >= umaFileira) larg = umaFileira;
  let porFileira = cabemEm(larg);
  if (Math.ceil(qtd / porFileira) > TL_MAX_FILEIRAS) {
    porFileira = Math.ceil(qtd / TL_MAX_FILEIRAS);
    larg = porFileira * passo + 8;
  }
  const fileiras = Math.max(1, Math.ceil(qtd / porFileira));
  return {
    larg, porFileira, fileiras,
    altura: fileiras === 1 ? TL_ALTURA_BARRA : fileiras * passo + 12,
  };
}

/**
 * Reparte as entradas em sublinhas que não se sobrepõem.
 *
 * Duas correções sobre o empacotamento ingênuo por data, as duas pela mesma
 * razão — o que desenha não é a data crua, é o trecho visível:
 *
 * 1. Compara a largura desenhada (`_esq` + `_g.larg`), não o período. Barra
 *    curta é esticada até `TL_LARGURA_MINIMA` para caber o retrato, e barra de
 *    elenco grande se alarga (ver `tlGeometria`); duas entradas coladas no
 *    tempo se sobreporiam depois disso.
 * 2. Compara `_ini`/`_fim` (o trecho já recortado pela janela), não
 *    `inicio`/`fim`. Um banner que começou antes da janela é desenhado a
 *    partir da borda esquerda, e comparar pela data real punha na mesma
 *    sublinha algo que na tela sai por cima.
 */
function tlEmpacotar(entradas) {
  const linhas = [];
  for (const e of entradas.slice().sort((a, b) => a._ini - b._ini)) {
    const cabe = linhas.find(l => {
      const ultima = l[l.length - 1];
      return ultima._esq + ultima._g.larg <= e._esq && ultima._fim < e._ini;
    });
    if (cabe) cabe.push(e); else linhas.push([e]);
  }
  return linhas;
}

function tlMarcas(ini, fim, pxDia, en) {
  const marcas = [];
  if (pxDia >= 12) {
    // de semana em semana, começando na segunda-feira seguinte ao início
    const d = new Date(ini);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + ((8 - d.getDay()) % 7));
    for (let t = d.getTime(); t < fim; t += 7 * TL_DIA) {
      marcas.push({ ms: t, rotulo: tlData(t, en) });
    }
    return marcas;
  }
  const passo = pxDia >= 5 ? 1 : 3;
  const d = new Date(ini);
  let cursor = new Date(d.getFullYear(), d.getMonth(), 1);
  while (cursor.getTime() < fim) {
    if (cursor.getTime() >= ini) {
      marcas.push({
        ms: cursor.getTime(),
        rotulo: tlFormato(en, "mes-ano", { month: "short", year: "2-digit" }).format(cursor),
      });
    }
    cursor = new Date(cursor.getFullYear(), cursor.getMonth() + passo, 1);
  }
  return marcas;
}

// O que muda o desenho da linha. Voltar à aba sem mudar nada disso não
// redesenha: na escala "Tudo" eram ~1 s de tela parada no celular, e a rolagem
// voltava para "hoje", tirando quem estava olhando o passado do lugar.
let tlChaveDesenhada = "";
function tlChaveLinha() {
  return [tlDados && tlDados.itens.length, tlJanelaDias, [...tlTiposOcultos].sort().join(","),
          ehIngles(), new Date().toDateString(), window.innerWidth].join("|");
}

function tlDesenharLinha() {
  const cx = $("tl-grade");
  if (!cx || !tlDados) return;
  tlChaveDesenhada = tlChaveLinha();
  const en = ehIngles();
  const { ini, fim, pxDia } = tlJanela();
  const px = ms => ((ms - ini) / TL_DIA) * pxDia;
  let largura = Math.max(320, px(fim));
  const agora = Date.now();

  // A largura do trilho sai no fim: barra de elenco grande alargada perto da
  // borda direita passa do último dia, e ficaria cortada pela rolagem.
  const partes = [""];

  partes.push(`<div class="tl-eixo">`);
  for (const m of tlMarcas(ini, fim, pxDia, en)) {
    partes.push(`<span class="tl-marca" style="left:${px(m.ms).toFixed(1)}px">
      <i></i><b>${escaparFerramentas(m.rotulo)}</b></span>`);
  }
  partes.push(`</div>`);

  if (agora >= ini && agora <= fim) {
    partes.push(`<div class="tl-hoje" style="left:${px(agora).toFixed(1)}px"
      title="${en ? "now" : "agora"}"><span>${en ? "today" : "hoje"}</span></div>`);
  }

  let houve = 0;
  for (const chave of Object.keys(TL_TIPOS)) {
    if (tlTiposOcultos.has(chave)) continue;
    const t = tlTipo(chave);
    const naJanela = tlDados.itens
      .filter(e => e.tipo === chave && e.fim >= ini && e.inicio <= fim)
      .map(e => {
        const _ini = Math.max(e.inicio, ini);
        const _fim = Math.min(e.fim, fim);
        const _esq = px(_ini);
        const _g = tlGeometria(e.herois.length + e.artefatos.length, _esq, px(_fim),
                               px(e.fim) - px(e.inicio) - 2);
        largura = Math.max(largura, _esq + _g.larg + 8);
        return { ...e, _ini, _fim, _esq, _g };
      });
    if (!naJanela.length) continue;
    houve++;

    partes.push(`<div class="tl-faixa" style="--cor-tipo:${t.cor}">
      <div class="tl-faixa-nome">${t.icone} ${escaparFerramentas(tlRotuloTipo(chave, en))}</div>`);

    for (const linha of tlEmpacotar(naJanela)) {
      // A sublinha cresce até a barra mais alta dela: com altura fixa, as
      // fileiras de retratos de uma barra vazariam por cima da sublinha de baixo.
      const alturaSublinha = Math.max(...linha.map(e => e._g.altura));
      partes.push(`<div class="tl-sublinha" style="height:${alturaSublinha}px">`);
      for (const e of linha) {
        const esq = e._esq;
        const { larg, porFileira, fileiras, altura: alturaBarra } = e._g;
        const elenco = [...e.herois.map(h => ({ ...h, art: false })),
                        ...e.artefatos.map(a => ({ ...a, art: true }))];
        const nomes = elenco.map(x => tlNome(tlFicha(x.id, x.art), en));
        const dica = `${tlRotuloTipo(chave, en)}\n${tlData(e.inicio, en, true)} → ${tlData(e.fim, en, true)}`
          + (e.nome ? `\n${tlNomeEvento(e, en)}` : "")
          + (nomes.length ? `\n${nomes.join(", ")}` : "");

        const usado = 12 + Math.min(elenco.length, porFileira) * (TL_LADO_ROSTO + 4);
        // O nome do banner só entra ao lado dos retratos quando eles cabem numa
        // fileira só e ainda sobra espaço. Sem elenco nenhum (convocação de
        // classe, promoção de preço) o texto é o único conteúdo da barra, então
        // entra mesmo apertado e cortado por reticências — barra vazia não diz
        // nada a quem está olhando. Nos outros casos o nome segue na dica.
        const cabeTexto = elenco.length === 0 || (fileiras === 1 && larg - usado >= 70);

        const rostos = elenco.map(x => {
          const f = tlFicha(x.id, x.art);
          const reserva = x.art ? "" : HEROI_FALLBACK_SVG;
          const img = f.icone || reserva;
          const nome = escaparFerramentas(tlNome(f, en));
          const corpo = img
            ? `<img class="tl-rosto${x.art ? " quadrado" : ""}" src="${escaparFerramentas(img)}" alt="${nome}"
                 loading="lazy"${reserva ? ` data-reserva="${reserva}"` : ""}>`
            : `<span class="tl-rosto vazio" aria-hidden="true">?</span>`;
          return `<span class="tl-rosto-cx${x.novo ? " novo" : ""}" title="${nome}">
            ${corpo}${x.novo ? `<i class="tl-selo-n" title="${en ? "debut" : "estreia"}">N</i>` : ""}
          </span>`;
        }).join("");

        partes.push(`<div class="tl-barra${tlEstaNoAr(e, agora) ? " no-ar" : ""}${e.inicio > agora ? " futura" : ""}"
            style="left:${esq.toFixed(1)}px;width:${larg.toFixed(1)}px;height:${alturaBarra}px"
            title="${escaparFerramentas(dica)}">
          ${rostos}
          ${cabeTexto ? `<span class="tl-barra-texto">${escaparFerramentas(
              tlNomeEvento(e, en) || nomes.join(", ") || tlRotuloTipo(chave, en))}</span>` : ""}
        </div>`);
      }
      partes.push(`</div>`);
    }
    partes.push(`</div>`);
  }

  if (!houve) {
    partes.push(`<p class="tl-vazio">${en
      ? "Nothing in this window with the current filters."
      : "Nada nesta janela com os filtros atuais."}</p>`);
  }
  partes.push(`</div>`);
  partes[0] = `<div class="tl-trilho" style="width:${Math.round(largura)}px">`;
  cx.innerHTML = partes.join("");
  tlCentralizarHoje();
}

/** Rola a faixa até o dia de hoje ficar no meio da área visível. */
function tlCentralizarHoje() {
  const cx = $("tl-grade");
  if (!cx || !tlDados) return;
  const { ini, fim, pxDia } = tlJanela();
  const agora = Date.now();
  if (agora < ini || agora > fim) return;
  const alvo = ((agora - ini) / TL_DIA) * pxDia;
  cx.scrollLeft = Math.max(0, alvo - cx.clientWidth / 2);
}

// ---------------------------------------------------------------------------
// Histórico por herói
// ---------------------------------------------------------------------------

function tlDesenharBusca() {
  const campo = $("tl-busca");
  const saida = $("tl-busca-saida");
  if (!campo || !saida || !tlDados) return;
  const en = ehIngles();
  const termo = normalizarTexto(campo.value.trim());

  if (termo.length < 2) {
    saida.innerHTML = "";
    return;
  }

  // Casa contra os dois idiomas e contra o apelido cru: quem digita "politis"
  // acha o herói mesmo sem saber o nome completo do banner.
  const casa = (apelido, ehArt) => {
    const f = tlFicha(apelido, ehArt);
    return normalizarTexto(`${f.nome} ${f.nome_pt} ${apelido.replace(/-/g, " ")}`).includes(termo);
  };

  const achados = tlDados.itens
    .filter(e => e.herois.some(h => casa(h.id, false)) || e.artefatos.some(a => casa(a.id, true)))
    .sort((a, b) => b.inicio - a.inicio);

  if (!achados.length) {
    saida.innerHTML = `<p class="tl-vazio">${en
      ? "No banner or rotation found for that name."
      : "Nenhum banner ou rotação com esse nome."}</p>`;
    return;
  }

  const agora = Date.now();
  const linhas = achados.slice(0, 60).map(e => {
    const t = tlTipo(e.tipo);
    const chips = [...e.herois.map(h => tlChipHTML(h.id, false, h.novo, en)),
                   ...e.artefatos.map(a => tlChipHTML(a.id, true, a.novo, en))].join("");
    const estado = tlEstaNoAr(e, agora)
      ? `<span class="tl-estado no-ar">${en ? "live" : "no ar"}</span>`
      : e.inicio > agora
        ? `<span class="tl-estado futuro">${en ? "upcoming" : "em breve"}</span>`
        : "";
    return `<article class="tl-hist-linha" style="--cor-tipo:${t.cor}">
      <div class="tl-hist-quando">
        <b>${tlData(e.inicio, en, true)}</b>
        <span>→ ${tlData(e.fim, en, true)}</span>
      </div>
      <div class="tl-hist-corpo">
        <div class="tl-hist-cab">
          <span class="tl-hist-tipo">${t.icone} ${escaparFerramentas(tlRotuloTipo(e.tipo, en))}</span>
          ${estado}
        </div>
        ${e.nome ? `<p class="tl-hist-nome">${escaparFerramentas(tlNomeEvento(e, en))}</p>` : ""}
        <div class="tl-hist-elenco">${chips}</div>
      </div>
    </article>`;
  });

  const sobra = achados.length - linhas.length;
  saida.innerHTML = `<p class="tl-hist-conta">${achados.length} ${
    en ? (achados.length === 1 ? "result" : "results") : (achados.length === 1 ? "resultado" : "resultados")
  }${sobra > 0 ? (en ? ` — showing the ${linhas.length} most recent` : ` — mostrando os ${linhas.length} mais recentes`) : ""}</p>`
    + linhas.join("");
}

// ---------------------------------------------------------------------------
// Eventos
// ---------------------------------------------------------------------------

function tlAbrirFicha(cod, ehArtefato) {
  if (!cod) return;
  if (ehArtefato) {
    if (typeof trocarGuia === "function") trocarGuia("artefatos");
    // a aba de Artefatos é uma parte do public.js carregada sob demanda
    if (typeof garantirParte === "function") garantirParte("artefatos").then(() => artAbrir(cod), () => { });
    else if (typeof artAbrir === "function") artAbrir(cod);
    return;
  }
  // `abrirHeroi` é indexada pelo nome do catálogo oficial, não pelo código.
  const lista = window.herois || [];
  const heroi = lista.find(h => h.codigo === cod);
  if (heroi && typeof abrirHeroi === "function") abrirHeroi(heroi.nome);
}

function tlLigarEventos() {
  const painel = $("painel-timeline");
  if (!painel) return;

  painel.addEventListener("click", ev => {
    const janela = ev.target.closest(".tl-janela-btn");
    if (janela) {
      tlJanelaDias = Number(janela.dataset.dias) || 0;
      painel.querySelectorAll(".tl-janela-btn").forEach(b => b.classList.toggle("ativo", b === janela));
      tlDesenharLinha();
      return;
    }
    const tipo = ev.target.closest(".tl-filtro-tipo");
    if (tipo) {
      const chave = tipo.dataset.tipo;
      if (tlTiposOcultos.has(chave)) tlTiposOcultos.delete(chave); else tlTiposOcultos.add(chave);
      tipo.classList.toggle("ativo", !tlTiposOcultos.has(chave));
      tipo.setAttribute("aria-pressed", String(!tlTiposOcultos.has(chave)));
      tlDesenharLinha();
      return;
    }
    if (ev.target.closest("#tl-btn-hoje")) { tlCentralizarHoje(); return; }
    const chip = ev.target.closest(".tl-chip.clicavel");
    if (chip) tlAbrirFicha(chip.dataset.cod, chip.dataset.art === "1");
  });

  painel.addEventListener("keydown", ev => {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    const chip = ev.target.closest(".tl-chip.clicavel");
    if (chip) {
      ev.preventDefault();
      tlAbrirFicha(chip.dataset.cod, chip.dataset.art === "1");
    }
  });

  const busca = $("tl-busca");
  if (busca) {
    let timer = null;
    busca.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(tlDesenharBusca, 200);
    });
  }

  // The navigation loader calls tlCarregar after the module is ready.
}

function tlRedesenharIdioma() {
  if (!tlDados) return;
  tlMontarFiltrosDeTipo();
  tlDesenharAgora();
  tlDesenharLinha();
  tlDesenharBusca();
}

window.tlCarregar = tlCarregar;
window.tlRedesenharIdioma = tlRedesenharIdioma;

// ---------------------------------------------------------------------------
// REDESENHAR ABAS AO TROCAR IDIOMA
// ---------------------------------------------------------------------------
function gvgRedesenharIdioma() {
  renderizarPilulasDefesasPopulares(ultimasDefesasGvG);
  atualizarSlotsGvGVisual();
  buscarCountersDefesaAtual();
  // Seletor aberto também troca os nomes e a ordem, sem perder o que foi digitado.
  const seletor = $("gvg-modal-seletor");
  if (seletor && !seletor.classList.contains("oculto")) filtrarGradeSeletorGvG($("gvg-seletor-busca")?.value || "");
}
window.gvgRedesenharIdioma = gvgRedesenharIdioma;

function garoRedesenharIdioma() {
  carregarGaroAnalytics(feEstado.garoPeriodo || "7d");
}
window.garoRedesenharIdioma = garoRedesenharIdioma;

// Sem ouvinte próprio de "idiomaTrocado": o `redesenharAbaAtual` do public.js já
// chama o redesenho da aba à vista, e `trocarGuia` redesenha a escondida quando
// alguém volta a ela. O ouvinte daqui repetia o mesmo trabalho (duas buscas de
// counters no GvG).

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", inicializarModuloFerramentas);
} else {
  inicializarModuloFerramentas();
}
