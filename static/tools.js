"use strict";

/**
 * Módulo de Ferramentas do EpicSevenBuilds:
 * 1. Otimizador de Builds (filtros de atributo e conjunto, no modelo do Fribbels)
 *    - Busca de Personagens por Digitação (Autocomplete sincronizado com o Builds)
 *    - Importação de Equipamentos via Drag & Drop ou Seleção (.JSON ou .TXT)
 *    - Isolamento 100% Privado por Usuário via LocalStorage (Multi-Tenant Seguro)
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

const METRICAS_EN = {
  cp: "Combat Power", ehp: "Effective HP", hpps: "HP / Speed",
  ehpps: "EHP / Speed", dmg: "Average Damage", dmgps: "Damage / Speed",
  mcdmg: "Max Crit Damage", mcdmgps: "Crit Damage / Speed",
  dmgh: "HP-Scaling Damage", dmgd: "Def-Scaling Damage",
};

const METRICAS_CURTAS_EN = {
  cp: "CP", ehp: "EHP", hpps: "HP/S", ehpps: "EHP/S",
  dmg: "Dmg", dmgps: "Dmg/S", mcdmg: "CritMax", mcdmgps: "CritMax/S",
  dmgh: "DmgHP", dmgd: "DmgDef",
};

function rotuloMetrica(chave, nomePadrao) {
  if (ehIngles() && METRICAS_EN[chave]) return METRICAS_EN[chave];
  return nomePadrao || chave;
}

function rotuloMetricaCurto(chave) {
  if (ehIngles() && METRICAS_CURTAS_EN[chave]) return METRICAS_CURTAS_EN[chave];
  return (METRICAS_CURTAS && METRICAS_CURTAS[chave]) || chave;
}

const NOMES_SLOT_EN = {
  Weapon: "Weapon", Helm: "Helmet", Armor: "Armor",
  Necklace: "Necklace", Ring: "Ring", Boot: "Boots",
};

function nomeSlot(slot) {
  if (ehIngles() && NOMES_SLOT_EN[slot]) return NOMES_SLOT_EN[slot];
  const nomesSlot = (otimOpcoes && otimOpcoes.nomes_slot) || {};
  return nomesSlot[slot] || slot;
}

const ELEMENTO_CORES = {
  fire: "#ef4444",
  ice: "#38bdf8",
  wind: "#10b981",
  light: "#f59e0b",
  dark: "#c084fc",
};

// SVG Placeholder elegante caso a imagem demore ou falhe
// sem aspas duplas: o valor entra em `data-reserva="…"` (veja o ouvinte de erro
// de imagem logo abaixo)
const HEROI_FALLBACK_SVG = "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 24 24%22 fill=%22%2364748b%22%3E%3Cpath d=%22M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z%22/%3E%3C/svg%3E";
const HEROI_VAZIO_SVG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2364748b' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2'/%3E%3Ccircle cx='12' cy='7' r='4'/%3E%3C/svg%3E";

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

// Dicionários para Normalização de Equipamentos Importados (Fribbels / Zarroc / TXT)
const SLOT_MAP_FE = {
  weapon: "Weapon", arma: "Weapon", sword: "Weapon",
  helm: "Helm", helmet: "Helm", elmo: "Helm",
  armor: "Armor", chest: "Armor", cuirass: "Armor", armadura: "Armor", peitoral: "Armor",
  necklace: "Necklace", neck: "Necklace", colar: "Necklace", amuleto: "Necklace",
  ring: "Ring", anel: "Ring",
  boot: "Boot", boots: "Boot", bota: "Boot", botas: "Boot", shoes: "Boot", sapato: "Boot"
};

const SET_MAP_FE = {
  speed: "set_speed", set_speed: "set_speed", speedset: "set_speed", velocidade: "set_speed",
  attack: "set_att", att: "set_att", set_att: "set_att", attackset: "set_att", ataque: "set_att",
  destruction: "set_cri_dmg", critdmg: "set_cri_dmg", set_cri_dmg: "set_cri_dmg", destructionset: "set_cri_dmg", destruicao: "set_cri_dmg", "destruição": "set_cri_dmg",
  critical: "set_cri", crit: "set_cri", set_cri: "set_cri", criticalset: "set_cri", critset: "set_cri", critico: "set_cri", "crítico": "set_cri",
  hit: "set_acc", acc: "set_acc", set_acc: "set_acc", hitset: "set_acc", eficacia: "set_acc", "eficácia": "set_acc",
  resist: "set_res", res: "set_res", set_res: "set_res", resistset: "set_res", resistencia: "set_res", "resistência": "set_res",
  health: "set_max_hp", hp: "set_max_hp", set_max_hp: "set_max_hp", healthset: "set_max_hp", vida: "set_max_hp",
  defense: "set_def", def: "set_def", set_def: "set_def", defenseset: "set_def", defesa: "set_def",
  counter: "set_counter", set_counter: "set_counter", counterset: "set_counter", "contra-ataque": "set_counter", contra: "set_counter",
  lifesteal: "set_vampire", vampire: "set_vampire", set_vampire: "set_vampire", lifestealset: "set_vampire", roubo: "set_vampire", "roubo de vida": "set_vampire",
  immunity: "set_immune", immune: "set_immune", set_immune: "set_immune", immunityset: "set_immune", imunidade: "set_immune",
  penetration: "set_penetrate", penetrate: "set_penetrate", set_penetrate: "set_penetrate", penetrationset: "set_penetrate", penetracao: "set_penetrate", "penetração": "set_penetrate",
  rage: "set_rage", set_rage: "set_rage", rageset: "set_rage", furia: "set_rage", "fúria": "set_rage",
  revenge: "set_revenge", set_revenge: "set_revenge", revengeset: "set_revenge", vinganca: "set_revenge", "vingança": "set_revenge",
  injury: "set_scar", scar: "set_scar", set_scar: "set_scar", injuryset: "set_scar", ferimento: "set_scar",
  protection: "set_shield", shield: "set_shield", set_shield: "set_shield", protectionset: "set_shield", protecao: "set_shield", "proteção": "set_shield",
  torrent: "set_torrent", set_torrent: "set_torrent", torrentset: "set_torrent", torrente: "set_torrent",
  unity: "set_coop", coop: "set_coop", set_coop: "set_coop", unityset: "set_coop", uniao: "set_coop", "união": "set_coop",
  revenant: "set_revenant", set_revenant: "set_revenant", revenantset: "set_revenant", reversao: "set_revenant", "reversão": "set_revenant",
};

const STAT_NAME_MAP_FE = {
  attackpercent: "att_rate", "atk%": "att_rate", att_rate: "att_rate", "ataque %": "att_rate", "ataque%": "att_rate", atkpercent: "att_rate",
  attack: "att", atk: "att", att: "att", ataque: "att", flatattack: "att", flatatk: "att",
  defensepercent: "def_rate", "def%": "def_rate", def_rate: "def_rate", "defesa %": "def_rate", "defesa%": "def_rate", defpercent: "def_rate",
  defense: "def", def: "def", defesa: "def", flatdefense: "def", flatdef: "def",
  healthpercent: "max_hp_rate", "hp%": "max_hp_rate", max_hp_rate: "max_hp_rate", "vida %": "max_hp_rate", "vida%": "max_hp_rate", hppercent: "max_hp_rate",
  health: "max_hp", hp: "max_hp", max_hp: "max_hp", vida: "max_hp", flathealth: "max_hp", flathp: "max_hp",
  speed: "speed", spd: "speed", vel: "speed", velocidade: "speed",
  criticalhitchancepercent: "cri", criticalhitchance: "cri", crit: "cri", cri: "cri", "taxa crítica": "cri", "taxa crítica %": "cri", "taxa critica": "cri", critchance: "cri", critrate: "cri", crit_chance: "cri", crit_rate: "cri",
  criticalhitdamagepercent: "cri_dmg", criticalhitdamage: "cri_dmg", cdmg: "cri_dmg", cri_dmg: "cri_dmg", "dano crítico": "cri_dmg", "dano crítico %": "cri_dmg", "dano critico": "cri_dmg", critdamage: "cri_dmg", critdmgpercent: "cri_dmg", crit_damage: "cri_dmg",
  effectivenesspercent: "acc", effectiveness: "acc", eff: "acc", acc: "acc", "eficácia": "acc", "eficácia %": "acc", eficacia: "acc", effpercent: "acc",
  effectresistancepercent: "res", effectresistance: "res", efr: "res", res: "res", "resistência": "res", "resistência %": "res", resistencia: "res", respercent: "res",
};

// Estado interno do módulo
const feEstado = {
  heroiSelecionado: null, // Começa neutro sem nenhum herói fixado
  inventarioLocal: null, // Itens privados do usuário carregados do localStorage
  heroisImportados: null, // Bônus de Impressão/EE e equipados, vindos do mesmo arquivo
  gvgDefesa: ["Ran", "Senya", "Choux"],
  garoPeriodo: "7d",
  slotGvgEditando: 0,
  carregandoHerois: false,
  heroiFocoIndice: -1,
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
        atualizarHeroiBaseOtimizador();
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

function normalizarStatFe(st) {
  const s = String(st || "").trim().toLowerCase().replace(/_/g, "").replace(/\s+/g, "").replace(/%/g, "");
  const raw = String(st || "").trim().toLowerCase();
  return STAT_NAME_MAP_FE[raw] || STAT_NAME_MAP_FE[s] || raw;
}

// ---------------------------------------------------------------------------
// PERSONAGENS QUE VÊM NO MESMO ARQUIVO (bônus de Impressão / EE e equipados)
// ---------------------------------------------------------------------------
// Preenchido por converterArquivoParaItens() quando o arquivo traz "heroes".
let ultimosHeroisImportados = null;

function extrairHeroisDoArquivo(listaCrua) {
  const mapa = {};
  (listaCrua || []).forEach(h => {
    if (!h || typeof h !== "object") return;
    const nome = String(h.name || h.nome || "").trim();
    if (!nome) return;

    // Quais peças este personagem já está usando. Serve para avisar que a build
    // sugerida vai tirar equipamento de outro herói.
    const equipados = [];
    const eq = h.equipment || h.equipamento;
    if (eq && typeof eq === "object") {
      Object.values(eq).forEach(peca => {
        if (peca && typeof peca === "object" && peca.id != null) equipados.push(String(peca.id));
      });
    }

    const registro = {
      nome,
      id: String(h.id || h.ingameId || nome),
      // Impressão de Memória + Equipamento Exclusivo, já consolidados em valor
      // cheio pelo Fribbels. Entram por fora da conta de porcentagem do gear.
      bonus_atk: (Number(h.bonusAtk)||0)+(Number(h.aeiAtk)||0),
      bonus_hp: (Number(h.bonusHp)||0)+(Number(h.aeiHp)||0),
      bonus_def: (Number(h.bonusDef)||0)+(Number(h.aeiDef)||0),
      bonus_spd: (Number(h.bonusSpeed)||0)+(Number(h.aeiSpeed)||0),
      bonus_cri: (Number(h.bonusCr)||0)+(Number(h.aeiCr)||0),
      bonus_cri_dmg: (Number(h.bonusCd)||0)+(Number(h.aeiCd)||0),
      bonus_acc: (Number(h.bonusEff)||0)+(Number(h.aeiEff)||0),
      bonus_res: (Number(h.bonusRes)||0)+(Number(h.aeiRes)||0),
      atk_pct: (Number(h.bonusAtkPercent)||0)+(Number(h.aeiAtkPercent)||0),
      hp_pct: (Number(h.bonusHpPercent)||0)+(Number(h.aeiHpPercent)||0),
      def_pct: (Number(h.bonusDefPercent)||0)+(Number(h.aeiDefPercent)||0),
      atk_final_pct: (Number(h.finalAtkMultiplier)||0)+(Number(h.bonusStats?.bonusMaxAtkPercent)||0),
      hp_final_pct: (Number(h.finalHpMultiplier)||0)+(Number(h.bonusStats?.bonusMaxHpPercent)||0),
      def_final_pct: (Number(h.finalDefMultiplier)||0)+(Number(h.bonusStats?.bonusMaxDefPercent)||0),
      // Status que o jogo mostra hoje, para comparar com a build sugerida.
      atuais: {
        atk: Number(h.atk) || 0, hp: Number(h.hp) || 0, def: Number(h.def) || 0,
        spd: Number(h.spd) || 0, chc: Number(h.cr) || 0, chd: Number(h.cd) || 0,
        eff: Number(h.eff) || 0, efr: Number(h.res) || 0,
      },
      equipados,
    };
    if (!mapa[nome]) mapa[nome] = {...registro,copias:[]};
    mapa[nome].copias.push(registro);
  });
  return Object.keys(mapa).length > 0 ? mapa : null;
}

// ---------------------------------------------------------------------------
// CONVERSOR ROBUSTO DE ARQUIVOS (JSON OU TXT) PARA ITENS DO OTIMIZADOR
// ---------------------------------------------------------------------------
function converterArquivoParaItens(textoBruto) {
  ultimosHeroisImportados = null;
  if (!textoBruto || typeof textoBruto !== "string") return [];
  // Remove UTF-8 BOM e espaços
  let textoLimpo = textoBruto.replace(/^\uFEFF/, "").trim();
  let itensArray = null;
  let donosPorId = new Map();
  let donosPorPeca = new Map();

  // 1. Tentar parse como JSON direto
  try {
    const jsonParsed = JSON.parse(textoLimpo);
    if (Array.isArray(jsonParsed)) {
      itensArray = jsonParsed;
    } else if (jsonParsed && typeof jsonParsed === "object") {
      // O export do Fribbels traz DUAS listas: "items" (o inventário inteiro) e
      // "heroes" (cada personagem com o bônus de Impressão/Equipamento
      // Exclusivo já somado em bonusAtk/bonusHp/bonusDef e o que ele tem
      // equipado). O gear equipado também aparece em "items", então ignorar
      // "heroes" não perdia peça nenhuma — perdia o bônus do personagem, que é
      // o que fazia o Ataque e a Vida calculados saírem abaixo do jogo.
      if (Array.isArray(jsonParsed.heroes)) {
        ultimosHeroisImportados = extrairHeroisDoArquivo(jsonParsed.heroes);
        Object.values(ultimosHeroisImportados || {}).forEach(h => (h.copias || [h]).forEach(c => {
          donosPorId.set(c.id,c);
          c.equipados.forEach(id => donosPorPeca.set(id,c));
        }));
      }
      if (Array.isArray(jsonParsed.items)) itensArray = jsonParsed.items;
      else if (Array.isArray(jsonParsed.equipment)) itensArray = jsonParsed.equipment;
      else if (Array.isArray(jsonParsed.itens)) itensArray = jsonParsed.itens;
      else if (Array.isArray(jsonParsed.gears)) itensArray = jsonParsed.gears;
      else if (Array.isArray(jsonParsed.data)) itensArray = jsonParsed.data;
      else if (Array.isArray(jsonParsed.equipamentos)) itensArray = jsonParsed.equipamentos;
    }
  } catch (errJson) {
    // 2. Se falhar, tentar extrair bloco JSON dentro de texto/markdown
    const matchJson = textoLimpo.match(/\[\s*\{[\s\S]*\}\s*\]/);
    if (matchJson) {
      try {
        itensArray = JSON.parse(matchJson[0]);
      } catch (e) { }
    }
  }

  // 3. Normalizar itens extraídos do JSON
  if (Array.isArray(itensArray) && itensArray.length > 0) {
    const normalizados = [];
    itensArray.forEach((raw, idx) => {
      if (!raw || typeof raw !== "object") return;

      // Slot
      const rawSlot = String(raw.slot || raw.gear || raw.type || "").trim().toLowerCase();
      let slotFinal = SLOT_MAP_FE[rawSlot];
      if (!slotFinal) {
        for (const s of ["Weapon", "Helm", "Armor", "Necklace", "Ring", "Boot"]) {
          if (rawSlot.includes(s.toLowerCase())) { slotFinal = s; break; }
        }
      }
      if (!slotFinal) return; // Ignora se não conseguir identificar o slot

      // Set
      const rawSet = String(raw.set || raw.setName || "").trim().toLowerCase();
      let setFinal = SET_MAP_FE[rawSet];
      if (!setFinal) {
        const sClean = rawSet.replace(/set/g, "").replace(/_/g, "").trim();
        setFinal = SET_MAP_FE[sClean] || rawSet;
      }

      // Main Stat
      let mainStat = { type: "att", value: 0 };
      const rawMain = raw.main_stat || raw.mainStat || raw.main;
      if (Array.isArray(rawMain) && rawMain.length >= 2) {
        mainStat = { type: normalizarStatFe(rawMain[0]), value: parseFloat(rawMain[1]) || 0 };
      } else if (rawMain && typeof rawMain === "object") {
        const t = rawMain.type || rawMain.stat || rawMain.name;
        const v = rawMain.value || rawMain.val;
        mainStat = { type: normalizarStatFe(t), value: parseFloat(v) || 0 };
      } else if (raw.mainStatType && raw.mainStatValue !== undefined) {
        mainStat = { type: normalizarStatFe(raw.mainStatType), value: parseFloat(raw.mainStatValue) || 0 };
      }

      // Substats
      const substats = [];
      const rawSubs = raw.substats || raw.subStats || [];
      if (Array.isArray(rawSubs)) {
        rawSubs.forEach(sb => {
          if (Array.isArray(sb) && sb.length >= 2) {
            substats.push({ type: normalizarStatFe(sb[0]), value: parseFloat(sb[1]) || 0 });
          } else if (sb && typeof sb === "object") {
            const t = sb.type || sb.stat || sb.name;
            const v = sb.value || sb.val;
            substats.push({ type: normalizarStatFe(t), value: parseFloat(v) || 0 });
          }
        });
      } else if (rawSubs && typeof rawSubs === "object") {
        Object.entries(rawSubs).forEach(([k, v]) => {
          substats.push({ type: normalizarStatFe(k), value: parseFloat(v) || 0 });
        });
      }

      // `enhance` (o +15) e `locked` são campos do export do Fribbels que os
      // filtros da tela consomem: sem eles, "só peças no nível máximo" só
      // conseguia olhar o nível, e "incluir peças travadas" não fazia nada
      // porque toda peça chegava destravada. `equippedByName` diz em quem a
      // peça está agora, que é o que permite avisar de onde ela vai sair.
      const aprimoramento = raw.enhance !== undefined && raw.enhance !== null
        ? parseInt(raw.enhance, 10) : null;
      const itemId=String(raw.id ?? `item_${idx + 1}`);
      const dono=donosPorId.get(String(raw.equippedById || raw.ingameEquippedId || '')) || donosPorPeca.get(itemId);
      if (dono && !dono.equipados.includes(itemId)) dono.equipados.push(itemId);

      normalizados.push({
        id: itemId,
        name: raw.name || `${slotFinal} #${idx + 1}`,
        slot: slotFinal,
        set: setFinal,
        level: parseInt(raw.level, 10) || 90,
        enhance: Number.isFinite(aprimoramento) ? aprimoramento : null,
        grade: raw.grade || raw.rank || "Epic",
        locked: !!(raw.locked ?? raw.travado),
        equipadoPor: raw.equipadoPor || raw.equippedByName || raw.heroName || dono?.nome || null,
        equippedById: String(raw.equippedById || raw.ingameEquippedId || dono?.id || ''),
        main_stat: mainStat,
        substats: substats,
      });
    });

    if (normalizados.length > 0) {
      return normalizados;
    }
  }

  // 4. Parser de TXT / CSV (Linhas separadas por vírgula, ponto-e-vírgula, pipe ou tab)
  const linhas = textoLimpo.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const itensTxt = [];

  linhas.forEach((linha, lIdx) => {
    // Pula linhas de cabeçalho comuns
    if (/slot|equipamento|gear/i.test(linha) && /set|conjunto/i.test(linha)) return;

    const colunas = linha.split(/[\t,;|]/).map(c => c.trim().replace(/^["']|["']$/g, ""));
    if (colunas.length < 3) return;

    const rawSlot = colunas[0].toLowerCase();
    let slotFinal = SLOT_MAP_FE[rawSlot];
    if (!slotFinal) {
      for (const s of ["Weapon", "Helm", "Armor", "Necklace", "Ring", "Boot"]) {
        if (rawSlot.includes(s.toLowerCase())) { slotFinal = s; break; }
      }
    }
    if (!slotFinal) return;

    const rawSet = colunas[1].toLowerCase();
    let setFinal = SET_MAP_FE[rawSet];
    if (!setFinal) {
      const sClean = rawSet.replace(/set/g, "").replace(/_/g, "").trim();
      setFinal = SET_MAP_FE[sClean] || rawSet;
    }

    // Tenta ler main stat (ex: Col 2=MainType, Col 3=MainVal)
    const mainType = normalizarStatFe(colunas[2] || "att");
    const mainVal = parseFloat(colunas[3]) || 0;

    const subs = [];
    for (let c = 4; c < colunas.length - 1; c += 2) {
      const st = normalizarStatFe(colunas[c]);
      const vl = parseFloat(colunas[c + 1]);
      if (st && !isNaN(vl)) {
        subs.push({ type: st, value: vl });
      }
    }

    itensTxt.push({
      id: `txt_${lIdx + 1}`,
      name: `${slotFinal} TXT #${lIdx + 1}`,
      slot: slotFinal,
      set: setFinal,
      level: 90,
      grade: "Epic",
      main_stat: { type: mainType, value: mainVal },
      substats: subs,
    });
  });

  return itensTxt;
}

// ---------------------------------------------------------------------------
// 1. OTIMIZADOR DE BUILDS (CONFIGURAÇÃO & CONTROLE)
// ---------------------------------------------------------------------------
const otimModeloInicial = $("otim-resultados")?.firstElementChild?.cloneNode(true);
function otimMostrarEstadoInicial() {
  if (!otimModeloInicial || _otimBuscando || otimUltimaBusca) return;
  const estado = otimModeloInicial.cloneNode(true);
  // o modelo foi clonado no carregamento, no idioma que a tela tinha então: quem
  // abriu em inglês ficava com o clone em inglês mesmo depois de voltar para PT.
  // O português original de cada texto é o que o public.js guardou em `_ptOriginal`.
  estado.querySelectorAll('[data-en]').forEach(el => {
    const pt = typeof _ptOriginal !== 'undefined' ? _ptOriginal.get('data-en:' + (el.id || el.dataset.en)) : undefined;
    el.textContent = ehIngles() ? el.dataset.en : (pt ?? el.textContent);
  });
  $("otim-resultados")?.replaceChildren(estado);
}

async function carregarOtimizador() {
  await carregarOpcoesOtimizador();
  montarPainelFiltros();
  await carregarHeroisNoSeletor();
  carregarInventarioUsuarioLocal();
  otimCarregarConfiguracao();
  estimarEspacoDeBusca();
  otimMostrarEstadoInicial();
}

/**
 * Tira o herói escolhido, mantendo o texto do campo e o inventário. Usado
 * quando o que está digitado não bate com ninguém: o herói de antes não pode
 * seguir valendo (e sendo calculado) enquanto o campo mostra outra coisa.
 */
function otimDesmarcarHeroi() {
  if (feEstado.heroiSelecionado) {
    otimSalvarConfiguracao(); otimCancelarBusca(false);
    feEstado.heroiSelecionado = null;
    otimCarregarConfiguracao();
  }
  atualizarHeroiBaseOtimizador();
}

/**
 * Auto-resolve o herói a partir do texto digitado no input
 */
function autoResolverHeroi() {
  const buscaIn = $("otim-heroi-busca");
  if (!buscaIn) return;
  const val = buscaIn.value.trim();
  if (!val) {
    feEstado.heroiSelecionado = null;
    atualizarHeroiBaseOtimizador();
    return;
  }
  const lista = window.herois || [];
  if (!lista.length) return;

  const match = otimHeroiDoTexto(val);

  if (match) {
    selecionarHeroiNoOtimizador(match);
  } else {
    // Mantém o texto para o usuário continuar digitando, mas sem herói.
    otimDesmarcarHeroi();
  }
}

/**
 * Inicializa a busca com autocomplete por digitação
 */
async function carregarHeroisNoSeletor() {
  const buscaIn = $("otim-heroi-busca");
  const dropdown = $("otim-heroi-dropdown");
  const btnLimpar = $("otim-heroi-limpar");
  const avatarBtn = $("otim-avatar-btn") || document.querySelector(".otim-avatar-wrapper");

  if (buscaIn && buscaIn.dataset.iniciado !== "sim") {
    buscaIn.dataset.iniciado = "sim";

    const abrirDropdownComLista = () => {
      renderizarHeroisDropdown(buscaIn.value);
    };

    // Ao focar ou clicar, abre a lista imediatamente
    buscaIn.addEventListener("focus", () => {
      buscaIn.select();
      abrirDropdownComLista();
    });

    buscaIn.addEventListener("click", () => {
      // o foco do mesmo clique já montou a lista: refazer aqui eram as
      // mesmas linhas montadas duas vezes
      if (dropdown && !dropdown.classList.contains("oculto")) return;
      abrirDropdownComLista();
    });

    // Ao digitar qualquer letra, pesquisa em tempo real
    buscaIn.addEventListener("input", () => {
      otimCancelarBusca(false);
      feEstado.heroiFocoIndice = -1;
      const val = buscaIn.value;
      // a lista (até todos os heróis) espera a digitação parar um instante
      otimCancelarListaAgendada();
      otimListaHeroisTimer = setTimeout(() => {
        otimListaHeroisTimer = null;
        renderizarHeroisDropdown(buscaIn.value);
      }, 100);

      // Campo apagado: fica sem herói. Procurar um "exato" para o texto vazio
      // achava quem não tem nome em português (nome_pt vazio) e o escolhia.
      if (!val.trim()) { otimDesmarcarHeroi(); return; }
      // Escolher regrava o campo, então no meio da digitação só vale quando o
      // nome está completo E ninguém mais casa com ele: "Ras" ainda pode virar
      // "Ras Aventureiro" (o campo perdia o espaço e o resto entrava colado).
      // Nos outros casos quem escolhe é o Enter, o clique ou a saída do campo.
      const achados = otimHeroisDaBusca(val);
      if (!achados.length) otimDesmarcarHeroi();
      else if (achados.length === 1 && [achados[0].nome, achados[0].nome_pt].some(n => normalizarTexto(n) === normalizarTexto(val))) {
        selecionarHeroiNoOtimizador(achados[0]);
      }
    });

    // Teclas de Atalho (Navegação por Setas, Enter e Escape)
    buscaIn.addEventListener("keydown", (e) => {
      // Enter e Esc fecham a lista: a que estava agendada não pode reabri-la.
      // As setas andam pelas linhas, então a lista do texto atual entra já.
      if (e.key === "Enter" || e.key === "Escape") otimCancelarListaAgendada();
      else if (otimListaHeroisTimer && (e.key === "ArrowDown" || e.key === "ArrowUp")) renderizarHeroisDropdown(buscaIn.value);
      if (e.key === "Enter") {
        e.preventDefault();
        const itens = dropdown ? dropdown.querySelectorAll(".otim-dropdown-item") : [];
        if (feEstado.heroiFocoIndice >= 0 && itens[feEstado.heroiFocoIndice]) {
          itens[feEstado.heroiFocoIndice].click();
        } else {
          autoResolverHeroi();
          if (dropdown) dropdown.classList.add("oculto");
        }
        return;
      }

      if (!dropdown || dropdown.classList.contains("oculto")) {
        if (e.key === "ArrowDown") {
          renderizarHeroisDropdown(buscaIn.value);
        }
        return;
      }

      const itens = dropdown.querySelectorAll(".otim-dropdown-item");
      if (!itens.length) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        feEstado.heroiFocoIndice = Math.min(feEstado.heroiFocoIndice + 1, itens.length - 1);
        atualizarDestaqueDropdown(itens);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        feEstado.heroiFocoIndice = Math.max(feEstado.heroiFocoIndice - 1, 0);
        atualizarDestaqueDropdown(itens);
      } else if (e.key === "Escape") {
        dropdown.classList.add("oculto");
      }
    });

    // Ao sair do campo, o herói digitado é escolhido. Se quem tirou o foco foi
    // um clique, a hora certa é o soltar do botão: antes dele a página se mexe
    // (o campo de cópia aparece ou some) e o clique erra o alvo; depois, o
    // filtro clicado iria para a configuração do herói anterior.
    // Nem todo apertar tem soltar (barra de rolagem, arrasto): a tecla seguinte
    // ou o mouse andando já sem botão também encerram a espera.
    const fimDoClique = ["mouseup", "dragend", "keydown", "mousemove"];
    const pararDeEsperar = () => fimDoClique.forEach(t => document.removeEventListener(t, sairDoCampo, true));
    function sairDoCampo(e) {
      if (e?.type === "mousemove" && e.buttons) return;
      pararDeEsperar();
      autoResolverHeroi();
      if (dropdown) dropdown.classList.add("oculto");
    }
    // o blur de um clique vem na mesma tarefa do mousedown; depois dela não vale
    let apertado = null;
    document.addEventListener("mousedown", (e) => { apertado = e.target; setTimeout(() => { apertado = null; }); }, true);
    buscaIn.addEventListener("focus", pararDeEsperar);
    buscaIn.addEventListener("blur", () => {
      otimCancelarListaAgendada();
      // <select> abre a lista nativa no apertar: ali o valor já tem de estar certo
      if (apertado && !apertado.closest?.("select")) fimDoClique.forEach(t => document.addEventListener(t, sairDoCampo, true));
      else sairDoCampo();
    });
    // clicar na lista (itens, "Tentar de novo", barra de rolagem) não tira o foco
    dropdown?.addEventListener("mousedown", (e) => e.preventDefault());

    if (btnLimpar) {
      btnLimpar.addEventListener("click", (e) => {
        e.stopPropagation();
        otimSalvarConfiguracao(); otimCancelarBusca(false);
        buscaIn.value = "";
        feEstado.heroiSelecionado = null;
        otimCarregarConfiguracao();
        atualizarHeroiBaseOtimizador();
        buscaIn.focus();
        renderizarHeroisDropdown("");
      });
    }

    // Clique na foto ou no card também foca o campo de busca e abre o catálogo
    if (avatarBtn) {
      avatarBtn.style.cursor = "pointer";
      avatarBtn.onclick = () => {
        buscaIn.focus();
        buscaIn.select();
        renderizarHeroisDropdown("");
      };
    }

    // Fechar dropdown ao clicar fora
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#otim-heroi-search-wrap, .otim-heroi-search-wrap, #otim-avatar-btn")) {
        if (dropdown) dropdown.classList.add("oculto");
      }
    });
  }

  // Carrega a lista completa de heróis da API/Catálogo
  await obterListaHerois();
  // The user may focus/type while the deferred module is still arriving.
  if (document.activeElement === buscaIn) renderizarHeroisDropdown(buscaIn.value, false);
  atualizarHeroiBaseOtimizador();
}

function atualizarDestaqueDropdown(itens) {
  itens.forEach((el, idx) => {
    el.classList.toggle("selecionado", idx === feEstado.heroiFocoIndice);
    if (idx === feEstado.heroiFocoIndice) {
      el.scrollIntoView({ block: "nearest" });
    }
  });
}

/**
 * Os heróis do seletor, na ordem em que aparecem: com termo, o nome exato vem
 * primeiro e depois quem começa por ele — em qualquer dos dois idiomas, para
 * "Ran" pôr a Rhan acima da Rangwald —; o resto segue o alfabeto do nome
 * mostrado. O Enter sem seta pega o primeiro daqui, então é a mesma ordem da tela.
 */
function otimHeroisDaBusca(termo) {
  const lista = window.herois || [];
  const q = normalizarTexto(termo);
  if (!q) return [...lista].sort(ferOrdemPorNome);
  const peso = h => {
    const nomes = [normalizarTexto(h.nome), normalizarTexto(h.nome_pt)];
    return nomes.includes(q) ? 2 : nomes.some(n => n.startsWith(q)) ? 1 : 0;
  };
  return lista.filter(h => ferHeroiCasaBusca(h, termo))
    .sort((a, b) => (peso(b) - peso(a)) || ferOrdemPorNome(a, b));
}

/**
 * O herói que o texto do campo indica: nome exato em inglês ou português,
 * senão o primeiro do seletor. O campo mostra o escolhido no idioma da tela,
 * então ele ganha o empate — o blur não troca de herói por coincidência de nome.
 */
function otimHeroiDoTexto(texto) {
  const q = normalizarTexto(texto);
  if (!q) return null;
  const exato = h => normalizarTexto(h.nome) === q || normalizarTexto(h.nome_pt) === q;
  const atual = (window.herois || []).find(h => h.nome === feEstado.heroiSelecionado);
  if (atual && exato(atual)) return atual;
  const candidatos = otimHeroisDaBusca(texto);
  return candidatos.find(exato) || candidatos[0] || null;
}

// Lista do seletor de herói pedida pela digitação e ainda não montada.
let otimListaHeroisTimer = null;
function otimCancelarListaAgendada() {
  clearTimeout(otimListaHeroisTimer);
  otimListaHeroisTimer = null;
}

function renderizarHeroisDropdown(termoBusca, tentarCarregar = true) {
  // quem monta agora dispensa a montagem que estava agendada
  otimCancelarListaAgendada();
  const dropdown = $("otim-heroi-dropdown");
  if (!dropdown) return;

  const lista = window.herois || [];
  if (!lista.length) {
    dropdown.textContent = ehIngles() ? "Loading heroes…" : "Carregando personagens…";
    dropdown.classList.remove("oculto");
    if (tentarCarregar) {
      obterListaHerois().then(() => {
        if (document.activeElement === $("otim-heroi-busca")) {
          renderizarHeroisDropdown($("otim-heroi-busca").value, false);
        }
      });
    } else {
      avisoComRetry(dropdown, ehIngles() ? "Could not load heroes." : "Não foi possível carregar os personagens.",
        () => { $("otim-heroi-busca").focus(); renderizarHeroisDropdown($("otim-heroi-busca").value); });
    }
    return;
  }

  const q = normalizarTexto(termoBusca);
  const filtrados = otimHeroisDaBusca(termoBusca);

  const en = ehIngles();
  if (!filtrados.length) {
    const vazio = document.createElement("div");
    vazio.className = "otim-drop-vazio";
    vazio.textContent = en ? `No heroes found for "${termoBusca}"` : `Nenhum personagem encontrado para "${termoBusca}"`;
    dropdown.replaceChildren(vazio);
    dropdown.classList.remove("oculto");
    return;
  }

  dropdown.innerHTML = "";

  // Cabeçalho elegante
  const header = document.createElement("div");
  header.className = "otim-drop-header";
  if (!q) {
    header.innerHTML = `<span>${en ? `All ${lista.length} heroes (A-Z)` : `Todos os ${lista.length} personagens (A-Z)`}</span> <small style="opacity:0.75">${en ? "Scroll or type" : "Role ou digite"}</small>`;
  } else {
    header.innerHTML = `<span>${en ? `${filtrados.length} found` : `${filtrados.length} encontrados`}</span> <small style="opacity:0.75">${en ? "Click to select" : "Clique para selecionar"}</small>`;
  }
  dropdown.appendChild(header);

  // Renderiza toda a lista para o usuário navegar por qualquer personagem
  filtrados.forEach(h => {
    const item = document.createElement("div");
    item.className = "otim-dropdown-item";
    item.setAttribute("role", "option");
    if (feEstado.heroiSelecionado && h.nome.toLowerCase() === feEstado.heroiSelecionado.toLowerCase()) {
      item.classList.add("selecionado");
    }

    const rotEl = rotuloElemento(h.elemento);
    const corEl = ELEMENTO_CORES[h.elemento] || "#38bdf8";
    // O outro nome vai entre parênteses: em português, o original em inglês dos
    // guias; em inglês, a tradução — como sempre foi.
    const mostrado = ferNomeHeroi(h.nome);
    const outro = mostrado === h.nome ? h.nome_pt : h.nome;

    item.innerHTML = `
      <img src="${escaparFerramentas(h.icone || HEROI_FALLBACK_SVG)}" alt="${escaparFerramentas(mostrado)}" class="otim-drop-avatar" loading="lazy" decoding="async" data-reserva="${HEROI_FALLBACK_SVG}">
      <div class="otim-drop-nome-wrap">
        <span class="otim-drop-nome">${escaparFerramentas(mostrado)}</span>
        ${outro && outro !== mostrado ? `<span class="otim-drop-nome-pt">(${escaparFerramentas(outro)})</span>` : ''}
      </div>
      <span class="otim-drop-badge" style="color: ${corEl}; border: 1px solid ${corEl}44; background: ${corEl}18;">
        ${h.raridade || 5}★ · ${escaparFerramentas(rotEl)}
      </span>
    `;

    item.onmousedown = (e) => {
      e.preventDefault();
      selecionarHeroiNoOtimizador(h);
    };

    item.onclick = (e) => {
      e.preventDefault();
      selecionarHeroiNoOtimizador(h);
    };

    dropdown.appendChild(item);
  });

  dropdown.classList.remove("oculto");
}

function selecionarHeroiNoOtimizador(h) {
  if (!h) return;
  const mudou = feEstado.heroiSelecionado !== h.nome;
  if (mudou) { otimSalvarConfiguracao(); otimCancelarBusca(false); }
  feEstado.heroiSelecionado = h.nome;
  const inB = $("otim-heroi-busca");
  if (inB) inB.value = ferNomeHeroi(h.nome);
  atualizarHeroiBaseOtimizador();
  otimCancelarListaAgendada();
  const dropdown = $("otim-heroi-dropdown");
  if (dropdown) dropdown.classList.add("oculto");
  if (mudou) otimCarregarConfiguracao();
}

function atualizarHeroiBaseOtimizador() {
  const nome = feEstado.heroiSelecionado;
  const portrait = $("otim-heroi-portrait");
  const elEl = $("otim-heroi-elemento");
  const buscaIn = $("otim-heroi-busca");

  const en = ehIngles();
  // Se nenhum herói estiver selecionado, exibe estado neutro
  if (!nome) {
    if (portrait) {
      portrait.src = HEROI_VAZIO_SVG;
      portrait.alt = en ? "No hero selected" : "Nenhum personagem selecionado";
    }
    if (elEl) {
      elEl.textContent = en ? "Select a hero" : "Selecione um personagem";
      elEl.className = "otim-subelemento otim-sem-heroi";
      elEl.style.color = "";
      elEl.style.borderColor = "";
      elEl.style.background = "";
    }
    return;
  }

  const lista = window.herois || [];
  if (!lista.length) {
    obterListaHerois().then(() => atualizarHeroiBaseOtimizador());
    return;
  }
  const h = lista.find(x => x.nome.toLowerCase() === (nome || "").toLowerCase());

  if (h) {
    if (elEl) {
      const rot = rotuloElemento(h.elemento);
      const cor = ELEMENTO_CORES[h.elemento] || "#38bdf8";
      elEl.textContent = `${h.raridade || 5}★ · ${rot}`;
      elEl.className = "otim-subelemento";
      elEl.style.color = cor;
      elEl.style.borderColor = `${cor}44`;
      elEl.style.background = `${cor}18`;
    }
    // Só o texto troca de idioma; quem o campo escolheu continua sendo
    // `feEstado.heroiSelecionado`, em inglês.
    const mostrado = ferNomeHeroi(h.nome);
    if (portrait) {
      portrait.src = h.icone || HEROI_FALLBACK_SVG;
      portrait.alt = mostrado;
      portrait.onerror = () => { portrait.src = HEROI_FALLBACK_SVG; };
    }
    if (buscaIn && buscaIn.value !== mostrado) {
      buscaIn.value = mostrado;
    }
  }
}

// ---------------------------------------------------------------------------
// GESTÃO DE EQUIPAMENTOS PRIVADOS (LOCALSTORAGE / MULTI-TENANT SEGURO)
// ---------------------------------------------------------------------------
const STORAGE_KEY_ITENS = "e7_meu_inventario_local";
const STORAGE_KEY_HEROIS = "e7_meus_herois_local";

function atualizarBadgeInventario(itens, herois) {
  const badge = $("otim-inv-badge");
  const dropTitulo = $("otim-drop-titulo");
  const dropSub = $("otim-drop-sub");
  const btnLimpar = $("otim-btn-limpar-inv");

  if (Array.isArray(itens) && itens.length > 0) {
    const slotsCont = { Weapon: 0, Helm: 0, Armor: 0, Necklace: 0, Ring: 0, Boot: 0 };
    itens.forEach(it => { if (slotsCont[it.slot] !== undefined) slotsCont[it.slot]++; });

    const detalheSlots = Object.entries(slotsCont).map(([slot, n]) => `${nomeSlot(slot)}: ${n}`).join(' · ');

    const en = ehIngles();
    const nHerois = herois ? Object.keys(herois).length : 0;
    const parteHerois = nHerois
      ? (en
          ? ` <span>· ${nHerois} imported ${nHerois === 1 ? "hero" : "heroes"}</span>`
          : ` <span>· ${nHerois} ${nHerois === 1 ? "personagem importado" : "personagens importados"}</span>`)
      : (en
          ? ` <span style="opacity:0.7" title="The file did not include heroes list, so default catalog stats are used.">· no hero data</span>`
          : ` <span style="opacity:0.7" title="O arquivo não trouxe a lista de personagens, então o cálculo usa só os status de catálogo (sem Impressão nem Equipamento Exclusivo).">· sem dados de personagem</span>`);
    if (badge) badge.innerHTML = en
      ? `<b title="${escaparFerramentas(detalheSlots)}">${itens.length} gear pieces</b>${parteHerois}`
      : `<b title="${escaparFerramentas(detalheSlots)}">${itens.length} equipamentos</b>${parteHerois}`;
    if (dropTitulo) dropTitulo.textContent = en
      ? `Your file with ${itens.length} items is loaded`
      : `Seu arquivo com ${itens.length} itens está carregado`;
    if (dropSub) dropSub.textContent = feEstado.inventarioSoMemoria
      ? (en ? `Not saved: too big for this browser's storage. Kept only while this tab is open.`
            : `Não salvo: grande demais para o armazenamento do navegador. Vale só enquanto esta aba estiver aberta.`)
      : en
      ? `Saved in this browser. Drag another file to replace.`
      : `Salvo neste navegador. Arraste outro arquivo para substituir.`;
    if (btnLimpar) btnLimpar.classList.remove("oculto");
  } else {
    const en = ehIngles();
    if (badge) badge.innerHTML = `<span class="inv-vazio">${en ? "No gear imported yet" : "Nenhum equipamento importado ainda"}</span>`;
    if (dropTitulo) dropTitulo.textContent = en ? "Drag your .json or .txt here" : "Arraste seu .json ou .txt aqui";
    if (dropSub) dropSub.textContent = en ? "or click to select (Fribbels, Zarroc or export)" : "ou clique para selecionar (Fribbels, Zarroc ou export)";
    if (btnLimpar) btnLimpar.classList.add("oculto");
  }

  // O tamanho da busca depende do inventário, então reestimar aqui cobre todo
  // caminho que troca as peças: importar arquivo, limpar, e o carregamento do
  // que estava salvo no navegador.
  if (typeof estimarEspacoDeBusca === "function") estimarEspacoDeBusca();
}

/**
 * Grava itens e heróis juntos, tudo ou nada: se um dos dois não couber, volta o
 * par que estava antes, para nunca ficar herói antigo ligado a itens novos.
 * Devolve false quando não coube (ou o navegador bloqueia o armazenamento).
 */
function gravarInventarioLocal(itens, herois) {
  let antesItens = null;
  let antesHerois = null;
  try {
    antesItens = localStorage.getItem(STORAGE_KEY_ITENS);
    antesHerois = localStorage.getItem(STORAGE_KEY_HEROIS);
    localStorage.setItem(STORAGE_KEY_ITENS, JSON.stringify(itens));
    if (herois) localStorage.setItem(STORAGE_KEY_HEROIS, JSON.stringify(herois));
    else localStorage.removeItem(STORAGE_KEY_HEROIS);
    return true;
  } catch (errStorage) {
    console.warn("LocalStorage cheio ou bloqueado, mantendo na memória desta aba:", errStorage);
    for (const [chave, antes] of [[STORAGE_KEY_ITENS, antesItens], [STORAGE_KEY_HEROIS, antesHerois]]) {
      try {
        if (antes === null) localStorage.removeItem(chave);
        else localStorage.setItem(chave, antes);
      } catch { /* sem armazenamento: nada a desfazer */ }
    }
    return false;
  }
}

function carregarInventarioUsuarioLocal() {
  // O que foi importado nesta sessão e não coube no armazenamento só existe na
  // memória: reler o storage (vazio, ou com o arquivo antigo) o jogaria fora
  // toda vez que a aba fosse revisitada.
  if (feEstado.inventarioSoMemoria && Array.isArray(feEstado.inventarioLocal) && feEstado.inventarioLocal.length > 0) {
    atualizarBadgeInventario(feEstado.inventarioLocal, feEstado.heroisImportados);
    configurarDropzoneItens();
    return;
  }
  let itensSalvos = null;
  let heroisSalvos = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_ITENS);
    if (raw) itensSalvos = JSON.parse(raw);
    const rawH = localStorage.getItem(STORAGE_KEY_HEROIS);
    if (rawH) heroisSalvos = JSON.parse(rawH);
  } catch (e) {
    try {
      localStorage.removeItem(STORAGE_KEY_ITENS);
      localStorage.removeItem(STORAGE_KEY_HEROIS);
    } catch { /* O navegador pode bloquear completamente o armazenamento. */ }
  }

  if (Array.isArray(itensSalvos) && itensSalvos.length > 0) {
    feEstado.inventarioLocal = itensSalvos;
    feEstado.heroisImportados = heroisSalvos || null;
    atualizarBadgeInventario(itensSalvos, feEstado.heroisImportados);
  } else {
    feEstado.inventarioLocal = null;
    feEstado.heroisImportados = null;
    atualizarBadgeInventario(null, null);
  }

  configurarDropzoneItens();
}

function configurarDropzoneItens() {
  const dropzone = $("otim-dropzone");
  const inputArquivo = $("otim-input-arquivo");
  const btnLimpar = $("otim-btn-limpar-inv");

  const dispararSeletorArquivo = () => {
    if (inputArquivo) {
      inputArquivo.value = "";
      inputArquivo.click();
    }
  };

  // A caixa de Dropzone é o ÚNICO ponto de abertura do seletor. Antes o rótulo
  // "Meus Equipamentos" e um botão abaixo da caixa abriam o mesmo diálogo, o
  // que dava três alvos para uma ação só e fazia parecer que existiam
  // importações diferentes.
  //
  // 1. Clique na caixa de Dropzone
  if (dropzone && dropzone.dataset.iniciado !== "sim") {
    dropzone.dataset.iniciado = "sim";

    dropzone.addEventListener("click", (e) => {
      if (e.target !== inputArquivo) {
        e.preventDefault();
        e.stopPropagation();
        dispararSeletorArquivo();
      }
    });

    dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        dispararSeletorArquivo();
      }
    });

    // 2. Eventos de Drag & Drop
    ["dragenter", "dragover"].forEach(evtName => {
      dropzone.addEventListener(evtName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.add("dragover");
      });
    });

    ["dragleave", "dragend"].forEach(evtName => {
      dropzone.addEventListener(evtName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.remove("dragover");
      });
    });

    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove("dragover");
      const files = e.dataTransfer ? e.dataTransfer.files : null;
      if (files && files.length > 0) {
        processarArquivoEquipamentos(files[0]);
      }
    });
  }

  // 3. Seleção de arquivo nativa (Windows / Navegador)
  if (inputArquivo && inputArquivo.dataset.iniciado !== "sim") {
    inputArquivo.dataset.iniciado = "sim";
    inputArquivo.addEventListener("change", () => {
      if (inputArquivo.files && inputArquivo.files.length > 0) {
        processarArquivoEquipamentos(inputArquivo.files[0]);
      }
    });
  }

  // 4. Botão Limpar
  if (btnLimpar && btnLimpar.dataset.iniciado !== "sim") {
    btnLimpar.dataset.iniciado = "sim";
    btnLimpar.addEventListener("click", (e) => {
      e.stopPropagation();
      try {
        localStorage.removeItem(STORAGE_KEY_ITENS);
        localStorage.removeItem(STORAGE_KEY_HEROIS);
      } catch { }
      feEstado.inventarioLocal = null;
      feEstado.heroisImportados = null;
      feEstado.inventarioSoMemoria = false;
      otimCancelarBusca(false);
      otimUltimaBusca = null;
      otimMostrarEstadoInicial();
      otimCarregarConfiguracao();
      atualizarBadgeInventario(null, null);
      if (typeof mostrarToast === "function") {
        mostrarToast(ehIngles() ? "Local gear cleared. Import a file to calculate builds." : "Equipamentos locais limpos. Importe um arquivo para calcular builds.", 3000);
      }
    });
  }
}

function processarArquivoEquipamentos(arquivo) {
  if (!arquivo) return;

  const leitor = new FileReader();
  leitor.onload = (e) => {
    try {
      const texto = e.target.result;
      const itens = converterArquivoParaItens(texto);

      if (itens && itens.length > 0) {
        const herois = ultimosHeroisImportados;
        const gravou = gravarInventarioLocal(itens, herois);
        feEstado.inventarioSoMemoria = !gravou;
        feEstado.inventarioLocal = itens;
        feEstado.heroisImportados = herois;
        otimCancelarBusca(false);
        otimUltimaBusca = null;
        otimMostrarEstadoInicial();
        otimCarregarConfiguracao();
        atualizarBadgeInventario(itens, herois);
        if (typeof mostrarToast === "function") {
          const en = ehIngles();
          const nH = herois ? Object.keys(herois).length : 0;
          if (gravou) {
            const extra = nH ? (en ? ` and ${nH} heroes` : ` e ${nH} personagens`) : "";
            mostrarToast(en
              ? `✅ ${itens.length} gear pieces${extra} imported from "${arquivo.name}"!`
              : `✅ ${itens.length} equipamentos${extra} importados de "${arquivo.name}"!`, 4500);
          } else {
            mostrarToast(en
              ? `⚠️ ${itens.length} gear pieces imported from "${arquivo.name}", but they did not fit in this browser's storage. They will be lost when this tab closes.`
              : `⚠️ ${itens.length} equipamentos importados de "${arquivo.name}", mas não couberam no armazenamento do navegador. Valem só até fechar esta aba.`, 8000);
          }
        }
      } else {
        const msg = ehIngles()
          ? "❌ Could not recognize valid gear in the uploaded file. Check that it is a Fribbels export (.json) or text with the items."
          : "❌ Não foi possível reconhecer equipamentos válidos no arquivo enviado. Verifique se é um export do Fribbels (.json) ou texto com os itens.";
        if (typeof mostrarToast === "function") {
          mostrarToast(msg, 6000);
        } else {
          alert(msg.replace(/^❌ /, ""));
        }
      }
    } catch (errParse) {
      console.error("Erro ao converter arquivo de equipamentos:", errParse);
      if (typeof mostrarToast === "function") {
        mostrarToast(ehIngles() ? "❌ Error reading the file data." : "❌ Erro ao ler os dados do arquivo.", 4000);
      }
    }
  };

  leitor.onerror = () => {
    if (typeof mostrarToast === "function") {
      mostrarToast(ehIngles() ? "❌ Error reading the selected file from disk." : "❌ Erro ao ler o arquivo selecionado no disco.", 3000);
    }
  };

  leitor.readAsText(arquivo, "utf-8");
}

// ---------------------------------------------------------------------------
// EXECUÇÃO DO OTIMIZADOR (MULTI-TENANT COM DADOS PRIVADOS)
// ---------------------------------------------------------------------------
// O par `executarOtimizacao` / `renderizarResultadosOtimizador` foi removido
// junto com o modelo de metas: ele lia campos (`meta-atk`, `meta-spd`…) que já
// não existem no HTML, então mandava meta zerada em toda chamada. Quem responde
// pelo botão agora é `executarBusca`, no fim deste arquivo. A rota antiga
// (`/api/otimizador/calcular`) saiu do servidor em 12/2026.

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
  // O botão dispara a busca do modelo do Fribbels (filtra e ordena), não o
  // otimizador antigo por distância da meta — as metas saíram da tela junto.
  if ($("otim-btn-calcular")) $("otim-btn-calcular").onclick = executarBusca;
  if ($("otim-btn-cancelar")) $("otim-btn-cancelar").onclick = () => otimCancelarBusca(true);

  // Limpa mínimo/máximo de atributo e de métrica de uma vez.
  if ($("otim-limpar-filtros")) {
    $("otim-limpar-filtros").onclick = () => {
      document.querySelectorAll(".otim-filtro-input").forEach(el => { el.value = ""; });
      estimarEspacoDeBusca();
      otimAgendarBusca();
    };
  }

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

  // As opções e filtros são montados por carregarOtimizador, ao abrir a aba.
  carregarHeroisNoSeletor();
  carregarInventarioUsuarioLocal();

  // public.js waits for this module, then initializes only the selected tab.
}

window.carregarOtimizador = carregarOtimizador;
window.carregarGvG = carregarGvG;
window.carregarGaro = carregarGaro;
window.reportarFeedbackGvG = reportarFeedbackGvG;
window.inicializarModuloFerramentas = inicializarModuloFerramentas;

// Ouvinte do evento disparado quando o catálogo do Builds carrega
window.addEventListener("heroisCarregados", () => {
  carregarHeroisNoSeletor();
});


// ---------------------------------------------------------------------------
// PAINEL DE FILTROS (modelo do Fribbels: mínimo/máximo + ordenação)
// ---------------------------------------------------------------------------
// O otimizador antigo pontuava distância até a meta. Este aqui aceita ou recusa
// a build, e ordena o que sobrou pela métrica escolhida — que é como o Fribbels
// funciona e, de quebra, é o que permite varrer todas as combinações sem
// descartar peça por heurística.

let otimOpcoes = null;

// Peças por conjunto, preenchido por `carregarOpcoesOtimizador` a partir do
// servidor. Declarado aqui porque a estimativa lê antes da primeira busca.
const PECAS_POR_CONJUNTO_FE = {};

function obterFiltrosAtributos() {
  const en = ehIngles();
  return [
    { chave: "atk", nome: en ? "Attack" : "Ataque" },
    { chave: "def", nome: en ? "Defense" : "Defesa" },
    { chave: "hp", nome: en ? "Health" : "Vida" },
    { chave: "spd", nome: en ? "Speed" : "Velocidade" },
    { chave: "chc", nome: en ? "Crit Chance %" : "Chance de Crítico %" },
    { chave: "chd", nome: en ? "Crit Damage %" : "Dano Crítico %" },
    { chave: "efr", nome: en ? "Effect Resistance %" : "Resistência %" },
    { chave: "eff", nome: en ? "Effectiveness %" : "Eficácia %" },
  ];
}
const FILTROS_ATRIBUTOS = obterFiltrosAtributos();

// A busca em andamento. Guardar só o resultado não basta: dois pontos do boot
// chamam `carregarOpcoesOtimizador` quase juntos e, enquanto a primeira
// resposta não volta, `otimOpcoes` ainda é nulo — então a segunda chamada
// disparava uma requisição idêntica. Guardando a promessa, a segunda espera a
// mesma resposta em vez de pedir de novo.
let otimOpcoesEmVoo = null;

async function carregarOpcoesOtimizador() {
  if (otimOpcoes) return otimOpcoes;
  if (otimOpcoesEmVoo) return otimOpcoesEmVoo;

  otimOpcoesEmVoo = (async () => {
    try {
      const en = ehIngles(); const r = await fetch(`/api/otimizador/opcoes${en ? "?idioma=en" : ""}`);
      const d = await r.json();
      if (d && d.ok) {
        otimOpcoes = d;
        // Quantas peças cada conjunto pede. Vem do servidor em vez de repetido
        // aqui para conjunto novo do jogo entrar num lugar só, e é o que a
        // estimativa usa para saber se o pedido fecha as seis peças.
        (d.conjuntos || []).forEach(c => { PECAS_POR_CONJUNTO_FE[c.chave] = c.pecas; });
      }
    } catch (err) {
      console.error("Erro ao buscar opções do otimizador:", err);
    } finally {
      // Se falhou, o próximo pedido tem de poder tentar de novo.
      otimOpcoesEmVoo = null;
    }
    return otimOpcoes;
  })();

  return otimOpcoesEmVoo;
}

/**
 * Linhas de mínimo/máximo com UM cabeçalho em cima, em vez do par de
 * placeholders "mín"/"máx" repetido dentro de cada um dos 36 campos. A palavra
 * aparece uma vez por bloco e a linha sobra para o nome do atributo, que é o
 * que o olho procura ao transcrever a ficha do jogo.
 */
function otimLinhasDeFiltro(campos) {
  const en = ehIngles();
  const tMin = en ? "min" : "mín";
  const tMax = en ? "max" : "máx";
  const cabecalho = `
    <div class="otim-filtro-cab">
      <span></span><span>${tMin}</span><span>${tMax}</span>
    </div>`;
  const linhas = campos.map(f => {
    const nome = f.nome_trad || f.nome;
    return `
    <div class="otim-filtro-linha">
      <label class="otim-filtro-rotulo" for="filtro-${f.chave}-min" title="${nome}">${nome}</label>
      <input type="number" class="otim-filtro-input" id="filtro-${f.chave}-min" min="0" inputmode="numeric" placeholder=" " aria-label="${nome} ${tMin}">
      <input type="number" class="otim-filtro-input" id="filtro-${f.chave}-max" min="0" inputmode="numeric" placeholder=" " aria-label="${nome} ${tMax}">
    </div>`;
  }).join("");
  return cabecalho + linhas;
}

/**
 * Impede número negativo nos campos de filtro.
 *
 * Nenhum dos oito atributos nem das dez métricas pode ser negativo, então -1
 * só entra por engano — e o `min="0"` do HTML sozinho não impede: ele marca o
 * campo como inválido mas deixa o valor lá, e `lerFiltrosDaTela` mandava o
 * negativo para o servidor.
 *
 * São duas camadas aqui (tecla e colagem) mais uma terceira na leitura do
 * valor. A da tecla existe porque num `type="number"` o valor só de "-" é
 * reportado como string vazia: dá para digitar o sinal e o `input` não tem o
 * que limpar. Delegado no contêiner para valer também para os campos de
 * métrica, que são montados depois.
 */
function otimBloquearNegativos(container) {
  if (!container || container.dataset.saneado) return;
  container.dataset.saneado = "sim";

  container.addEventListener("keydown", ev => {
    if (!ev.target.classList.contains("otim-filtro-input")) return;
    // `e`/`E` sai junto: notação científica num campo de meta não quer dizer
    // nada e é outro jeito de o valor virar algo que não é número inteiro.
    if (["-", "+", "e", "E"].includes(ev.key)) ev.preventDefault();
  });

  container.addEventListener("input", ev => {
    const el = ev.target;
    if (!el.classList.contains("otim-filtro-input")) return;
    if (el.value.includes("-")) el.value = el.value.replace(/-/g, "");
  });

  // `change`, não `input`: num campo de número ele só dispara quando o valor
  // mudou E o campo perdeu o foco (ou o jogador apertou Enter). É exatamente
  // "quando eu vou para outra linha" — com `input` a busca sairia a cada dígito
  // digitado, três varreduras para escrever "280".
  container.addEventListener("change", ev => {
    if (!ev.target.classList.contains("otim-filtro-input")) return;
    estimarEspacoDeBusca();
    otimAgendarBusca();
  });
}

function montarPainelFiltros(forcar = false) {
  const en = ehIngles();
  const valoresSalvos = {};
  if (forcar) {
    document.querySelectorAll(".otim-filtro-input").forEach(inp => {
      if (inp.value) valoresSalvos[inp.id] = inp.value;
    });
  }

  const attrs = obterFiltrosAtributos();
  const grid = $("otim-filtros-grid");
  if (grid && (!grid.dataset.montado || forcar)) {
    grid.dataset.montado = "sim";
    grid.innerHTML = otimLinhasDeFiltro(attrs);
  }
  otimBloquearNegativos(grid);

  const gridM = $("otim-metricas-grid");
  if (gridM && (!gridM.dataset.montado || forcar) && otimOpcoes) {
    gridM.dataset.montado = "sim";
    const metricasComTrad = (otimOpcoes.metricas || []).map(m => ({
      chave: m.chave,
      nome: rotuloMetrica(m.chave, m.nome),
    }));
    gridM.innerHTML = otimLinhasDeFiltro(metricasComTrad);
  }
  otimBloquearNegativos(gridM);

  const ordenar = $("otim-ordenar");
  if (ordenar && (!ordenar.dataset.montado || forcar) && otimOpcoes) {
    const valAntigo = ordenar.value || "dmg";
    ordenar.dataset.montado = "sim";
    const metricas = otimOpcoes.metricas.map(m => `<option value="${m.chave}">${rotuloMetrica(m.chave, m.nome)}</option>`).join("");
    const crus = attrs.map(f => `<option value="${f.chave}">${f.nome}</option>`).join("");
    ordenar.innerHTML = `<optgroup label="${en ? "Combined metrics" : "Métricas combinadas"}">${metricas}</optgroup>`
                      + `<optgroup label="${en ? "Raw stats" : "Atributos crus"}">${crus}</optgroup>`;
    ordenar.value = valAntigo;
  }

  if (otimOpcoes) {
    ["otim-conjunto-1", "otim-conjunto-2", "otim-conjunto-3"].forEach(id => {
      const el = $(id);
      if (!el || (el.dataset.montado && !forcar)) return;
      const valAntigo = el.value || "";
      el.dataset.montado = "sim";
      const cabe = id === "otim-conjunto-3"
        ? otimOpcoes.conjuntos.filter(c => c.pecas === 2)
        : otimOpcoes.conjuntos;
      el.innerHTML = `<option value="">${en ? "Any set" : "Qualquer conjunto"}</option>`
        + cabe.map(c => `<option value="${escaparFerramentas(c.chave)}">${escaparFerramentas(traduzirSet(c.chave, c.nome))} (${escaparFerramentas(c.pecas)})</option>`).join("");
      el.value = valAntigo;
    });

    [["otim-main-necklace", "Necklace"], ["otim-main-ring", "Ring"], ["otim-main-boot", "Boot"]]
      .forEach(([id, slot]) => {
        const el = $(id);
        if (!el || (el.dataset.montado && !forcar)) return;
        // Lista: dá para marcar mais de um atributo por peça (Vida % ou
        // Defesa % no colar, por exemplo). O servidor já recebia uma lista.
        const antigos = new Set(Array.from(el.selectedOptions).map(o => o.value).filter(Boolean));
        el.dataset.montado = "sim";
        const opcoes = (otimOpcoes.main_por_slot || {})[slot] || [];
        el.replaceChildren(...opcoes.map(o => new Option(traduzirStat(o.chave), o.chave, false, antigos.has(o.chave))));
        otimMultiMontar(id);
      });
  }

  if (forcar) {
    Object.entries(valoresSalvos).forEach(([id, val]) => {
      const el = $(id);
      if (el) el.value = val;
    });
  }

  const limparC = $("otim-limpar-conjuntos");
  if (limparC && !limparC.dataset.iniciado) {
    limparC.dataset.iniciado = "sim";
    limparC.addEventListener("click", () => {
      ["otim-conjunto-1", "otim-conjunto-2", "otim-conjunto-3"].forEach(id => { if ($(id)) $(id).value = ""; });
      atualizarVisibilidadeTerceiroConjunto();
      estimarEspacoDeBusca();
      otimAgendarBusca();
    });
  }
  const limparM = $("otim-limpar-mains");
  if (limparM && !limparM.dataset.iniciado) {
    limparM.dataset.iniciado = "sim";
    limparM.addEventListener("click", () => {
      ["otim-main-necklace", "otim-main-ring", "otim-main-boot"].forEach(id => {
        Array.from($(id)?.options || []).forEach(o => { o.selected = false; });
        otimMultiMontar(id);
      });
      estimarEspacoDeBusca();
      otimAgendarBusca();
    });
  }

  ["otim-conjunto-1", "otim-conjunto-2", "otim-conjunto-3", "otim-main-necklace",
   "otim-main-ring", "otim-main-boot", "otim-check-maximo", "otim-check-travados",
   "otim-ordenar"].forEach(id => {
    const el = $(id);
    if (el && !el.dataset.estimador) {
      el.dataset.estimador = "sim";
      el.addEventListener("change", () => {
        atualizarVisibilidadeTerceiroConjunto();
        estimarEspacoDeBusca();
        otimAgendarBusca();
      });
    }
  });

  atualizarVisibilidadeTerceiroConjunto();
}

/**
 * Mostra o terceiro seletor de conjunto só quando ele tem como caber.
 *
 * A build tem 6 peças e conjunto no E7 pede 2 ou 4. Um terceiro conjunto só
 * entra na composição 2+2+2 — com um de 4 nos dois primeiros já são 6 peças
 * ocupadas e não sobra nada. Então o campo aparece quando os dois primeiros
 * estão escolhidos e ambos são de 2 peças.
 *
 * Some E LIMPA: um campo escondido guardando valor continuaria indo no pedido,
 * e o jogador levaria um erro de "8 peças" por causa de algo que não vê.
 */
function atualizarVisibilidadeTerceiroConjunto() {
  const terceiro = $("otim-conjunto-3");
  const linha = terceiro && terceiro.closest(".otim-conjuntos-linha");
  if (!terceiro || !linha) return;

  const pecas = id => PECAS_POR_CONJUNTO_FE[$(id) ? $(id).value : ""] || 0;
  const cabeUmTerceiro = pecas("otim-conjunto-1") === 2 && pecas("otim-conjunto-2") === 2;

  if (cabeUmTerceiro) {
    terceiro.classList.remove("oculto");
  } else {
    terceiro.classList.add("oculto");
    if (terceiro.value) terceiro.value = "";
  }
}

// Espera antes de refazer a busca sozinha. Dá tempo de sair de um campo e
// entrar no seguinte sem disparar duas varreduras — e o `change` de um <select>
// costuma vir junto de um `blur`.
const OTIM_ESPERA_AUTO_MS = 450;
let _otimTimerAuto = null;
let _otimBuscando = false;

/**
 * Refaz a busca sozinha quando um filtro muda, sem esperar o botão.
 *
 * Não dispara às cegas: sem herói escolhido ou sem inventário importado a
 * chamada só trocaria a tabela por um aviso, e com o espaço de busca acima do
 * teto o servidor recusaria — nos três casos o certo é ficar quieto e deixar o
 * botão para quem quiser insistir.
 */
function otimAgendarBusca() {
  clearTimeout(_otimTimerAuto);
  otimSalvarConfiguracao();
  otimCancelarBusca(false);
  _otimTimerAuto = setTimeout(() => {
    if (guia !== 'otimizador') return;
    const digitado = (($("otim-heroi-busca") || {}).value || "").trim();
    if (!feEstado.heroiSelecionado && !digitado) return;
    if (digitado && !otimHeroiDoTexto(digitado)) return;
    const inv = feEstado.inventarioLocal;
    if (!Array.isArray(inv) || inv.length === 0) return;
    const aviso = $("otim-estimativa");
    if (aviso && aviso.classList.contains("ruim")) return;
    executarBusca();
  }, OTIM_ESPERA_AUTO_MS);
}

function lerFiltrosDaTela() {
  const filtros = {};
  const chaves = FILTROS_ATRIBUTOS.map(f => f.chave)
    .concat(((otimOpcoes && otimOpcoes.metricas) || []).map(m => m.chave));
  chaves.forEach(chave => {
    const mi = $(`filtro-${chave}-min`);
    const ma = $(`filtro-${chave}-max`);
    // Negativo é descartado aqui também, não só barrado na digitação: se um
    // valor escapar (autofill, extensão, campo restaurado pelo navegador), o
    // pedido sai limpo em vez de mandar um mínimo que nenhuma build viola.
    const limpar = el => {
      if (!el || el.value === "") return null;
      const n = Number(el.value);
      return Number.isFinite(n) && n >= 0 ? n : null;
    };
    const vMin = limpar(mi);
    const vMax = limpar(ma);
    if (vMin !== null || vMax !== null) filtros[chave] = { min: vMin, max: vMax };
  });
  return filtros;
}

function lerConjuntosExigidos() {
  return ["otim-conjunto-1", "otim-conjunto-2", "otim-conjunto-3"]
    .map(id => ($(id) ? $(id).value : ""))
    .filter(Boolean);
}

// Caixa de marcar do atributo principal dos acessórios. O <select multiple>
// escondido continua sendo o dado: o pedido ao servidor, a contagem de
// combinações e a configuração salva leem dele. Aqui só se desenha um botão
// com o resumo e uma lista de caixas de marcar que espelham as opções.
function otimMultiResumo(id) {
  const sel = $(id), caixa = document.querySelector(`.otim-multi[data-para="${id}"]`);
  if (!sel || !caixa) return;
  const marcados = Array.from(sel.selectedOptions).filter(o => o.value).map(o => o.textContent);
  const resumo = caixa.querySelector(".otim-multi-resumo");
  // a coluna é estreita: o primeiro e quantos mais ("Vida % +3"); a lista
  // inteira fica no title e nas marcas da lista aberta
  resumo.textContent = !marcados.length ? (ehIngles() ? "Any" : "Qualquer")
    : marcados.length === 1 ? marcados[0] : `${marcados[0]} +${marcados.length - 1}`;
  caixa.classList.toggle("marcado", marcados.length > 0);
  caixa.querySelector(".otim-multi-botao").title = marcados.join(", ");
}

function otimMultiMontar(id) {
  const sel = $(id), caixa = document.querySelector(`.otim-multi[data-para="${id}"]`);
  if (!sel || !caixa) return;
  const lista = caixa.querySelector(".otim-multi-lista");
  lista.replaceChildren(...Array.from(sel.options).filter(o => o.value).map(o => {
    const rotulo = document.createElement("label");
    rotulo.className = "otim-multi-opcao";
    const marcar = document.createElement("input");
    marcar.type = "checkbox";
    marcar.value = o.value;
    marcar.checked = o.selected;
    marcar.addEventListener("change", () => {
      o.selected = marcar.checked;
      otimMultiResumo(id);
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    rotulo.append(marcar, document.createTextNode(o.textContent));
    return rotulo;
  }));
  otimMultiResumo(id);
  const botao = caixa.querySelector(".otim-multi-botao");
  if (!botao.dataset.iniciado) {
    botao.dataset.iniciado = "sim";
    botao.addEventListener("click", () => otimMultiAbrir(caixa, lista.hidden));
  }
}

function otimMultiAbrir(caixa, abrir) {
  document.querySelectorAll(".otim-multi").forEach(c => {
    const aberta = abrir && c === caixa;
    c.querySelector(".otim-multi-lista").hidden = !aberta;
    c.querySelector(".otim-multi-botao").setAttribute("aria-expanded", aberta ? "true" : "false");
    c.classList.toggle("aberta", aberta);
  });
  if (abrir) {
    // A lista mora na barra lateral, que rola sozinha: no celular ela abria
    // cortada no pé do cartão. Rola até a lista caber inteira.
    // Só na vertical: `scrollIntoView` também rolava a barra para o lado.
    const lista = caixa.querySelector(".otim-multi-lista");
    // Quem rola muda com a tela: a barra no celular, o <main> no computador.
    for (let el = lista.parentElement; el; el = el.parentElement) {
      if (!/auto|scroll/.test(getComputedStyle(el).overflowY) || el.scrollHeight <= el.clientHeight) continue;
      const limite = Math.min(el.getBoundingClientRect().bottom, innerHeight);
      const falta = lista.getBoundingClientRect().bottom - limite + 8;
      if (falta > 0) el.scrollTop += falta;
    }
    lista.querySelector("input")?.focus({ preventScroll: true });
  }
}

// Restaurar a configuração salva marca as opções direto no <select>, sem
// evento; quem restaura chama isto para a caixa acompanhar.
function otimMultiSincronizar() {
  ["otim-main-necklace", "otim-main-ring", "otim-main-boot"].forEach(otimMultiMontar);
}

document.addEventListener("click", ev => {
  if (!ev.target.closest?.(".otim-multi")) {
    const aberta = document.querySelector(".otim-multi.aberta");
    if (aberta) otimMultiAbrir(aberta, false);
  }
});
document.addEventListener("keydown", ev => {
  if (ev.key !== "Escape") return;
  const aberta = document.querySelector(".otim-multi.aberta");
  if (!aberta) return;
  otimMultiAbrir(aberta, false);
  aberta.querySelector(".otim-multi-botao").focus();
});

function lerMainsPorSlot() {
  const mains = {};
  [["otim-main-necklace", "Necklace"], ["otim-main-ring", "Ring"], ["otim-main-boot", "Boot"]]
    .forEach(([id, slot]) => {
      const valores = Array.from($(id)?.selectedOptions || []).map(o=>o.value).filter(Boolean);
      if (valores.length) mains[slot] = valores;
    });
  return mains;
}

/**
 * Conta, no próprio navegador, quantas combinações os filtros atuais deixam de
 * pé. Serve para o jogador ver ANTES de calcular que 4 bilhões não vai rolar e
 * que falta apertar um filtro — em vez de mandar, esperar, e levar um erro.
 */
function estimarEspacoDeBusca() {
  const aviso = $("otim-estimativa");
  if (!aviso) return;

  const en = ehIngles();
  const itens = feEstado.inventarioLocal;
  if (!Array.isArray(itens) || itens.length === 0) {
    aviso.className = "otim-estimativa neutro";
    aviso.textContent = en ? "Import your gear to see the search size." : "Importe seus equipamentos para ver o tamanho da busca.";
    return;
  }

  const exigidos = lerConjuntosExigidos();
  const mains = lerMainsPorSlot();
  const soMaximo = $("otim-check-maximo") ? $("otim-check-maximo").checked : false;
  const comTravados = $("otim-check-travados") ? $("otim-check-travados").checked : false;

  // Dono da peça: as mesmas regras de `e7_optimizer_search.search`, senão a
  // estimativa diz "tem peça" para um slot que o servidor esvazia. Peça de
  // herói protegido sai sempre; peça equipada em outro herói sai quando
  // "usar peças equipadas" está desligado; "manter as atuais" deixa, no slot
  // em que este herói já tem peça, só a dele.
  const incluirEquipados = $("otim-check-equipados")?.checked ?? true;
  const manterAtuais = $("otim-check-manter")?.checked ?? false;
  const donosBanidos = new Set(
    Array.from($("otim-proteger-herois")?.selectedOptions || [])
      .map(o => String(o.value || "").trim().toLowerCase())
  );
  const copia = typeof otimCopiaAtual === "function" ? otimCopiaAtual() : null;
  const idsAtuais = new Set(((copia && copia.equipados) || []).map(String));
  const nomeHeroi = String(feEstado.heroiSelecionado || "").trim().toLowerCase();
  const ehDoHeroi = (it, dono) => idsAtuais.size ? idsAtuais.has(String(it.id)) : (!!dono && dono === nomeHeroi);
  const slotsComPropria = new Set();
  itens.forEach(it => {
    const dono = String(it.equipadoPor || "").trim().toLowerCase();
    if (ehDoHeroi(it, dono)) slotsComPropria.add(it.slot);
  });

  let pecasExigidas = 0;
  exigidos.forEach(c => { pecasExigidas += PECAS_POR_CONJUNTO_FE[c] || 0; });
  const fechaBuild = pecasExigidas >= 6;

  const porSlot = { Weapon: 0, Helm: 0, Armor: 0, Necklace: 0, Ring: 0, Boot: 0 };
  itens.forEach(it => {
    if (porSlot[it.slot] === undefined) return;
    const dono = String(it.equipadoPor || "").trim().toLowerCase();
    const propria = ehDoHeroi(it, dono);
    const ocupada = !!dono || !["", "0"].includes(String(it.equippedById ?? ""));
    if (donosBanidos.has(dono) || (ocupada && !propria && !incluirEquipados)) return;
    if (manterAtuais && slotsComPropria.has(it.slot) && !propria) return;
    if (it.locked && !comTravados) return;
    if (soMaximo) {
      const nivel = it.level || 0;
      const mais = it.enhance;
      if (nivel < 85 || mais !== 15) return;
    }
    if (fechaBuild && !exigidos.includes(it.set)) return;
    const permitido = mains[it.slot];
    if (permitido && !permitido.includes((it.main_stat || {}).type)) return;
    porSlot[it.slot]++;
  });

  const vazios = Object.keys(porSlot).filter(s => porSlot[s] === 0);
  if (vazios.length > 0) {
    aviso.className = "otim-estimativa ruim";
    aviso.textContent = en
      ? `No gear for: ${vazios.map(s => nomeSlot(s)).join(", ")}. Loosen your filters.`
      : `Sem nenhuma peça para: ${vazios.map(s => nomeSlot(s)).join(", ")}. Afrouxe os filtros.`;
    return;
  }

  const total = Object.values(porSlot).reduce((a, b) => a * b, 1);
  const limite = (otimOpcoes && otimOpcoes.limite_combinacoes) || 150000000;
  const detalhe = Object.entries(porSlot).map(([s, n]) => n).join(" × ");
  const totalFmt = total.toLocaleString(en ? "en-US" : "pt-BR");

  // Um mínimo/máximo de atributo CRU muda o que o servidor consegue fazer: ele
  // passa a descartar combinação pelo déficit, sem montá-la, em vez de varrer o
  // produto inteiro. Aí este número deixa de ser o que decide se cabe.
  //
  // Não é cosmético: a mensagem antiga seguia dizendo "demais, aperte um filtro"
  // DEPOIS de o filtro ter sido posto, porque o produto não muda com ele — foi
  // o que fez a tela parecer travada num inventário real.
  const filtrosAgora = lerFiltrosDaTela();
  const CHAVES_CRUAS = FILTROS_ATRIBUTOS.map(f => f.chave);
  const temFiltroCru = Object.keys(filtrosAgora).some(k => CHAVES_CRUAS.includes(k));

  if (temFiltroCru) {
    aviso.className = "otim-estimativa bom";
    aviso.textContent = en
      ? `${totalFmt} possible combinations. Filters and the best results found reduce the search. Completion depends on your gear.`
      : `${totalFmt} combinações possíveis. Os filtros e os melhores resultados encontrados reduzem a busca. A conclusão depende das suas peças.`;
  } else if (total > limite) {
    aviso.className = "otim-estimativa neutro";
    aviso.textContent = en
      ? `${totalFmt} possible combinations. You can search; limits and set filters help finish sooner.`
      : `${totalFmt} combinações possíveis. Você pode buscar; limites de atributo e conjuntos ajudam a terminar mais rápido.`;
  } else {
    aviso.className = "otim-estimativa bom";
    aviso.textContent = en
      ? `${totalFmt} possible combinations (${detalhe}).`
      : `${totalFmt} combinações possíveis (${detalhe}).`;
  }
}

/**
 * Executa a busca no modelo do Fribbels e desenha a grade de resultados.
 */
let otimExecucao = null;
let otimCancelamento = Promise.resolve();
let otimPedido = 0;

function otimEstadoBotoes(ocupado) {
  _otimBuscando=ocupado;
  const btn=$("otim-btn-calcular"), cancelar=$("otim-btn-cancelar");
  if(btn) { btn.disabled=ocupado; btn.textContent=ocupado
    ? (ehIngles()?"Searching…":"Buscando…")
    : (ehIngles()?"⚡ Calculate Best Builds":"⚡ Calcular Melhores Builds"); }
  if(cancelar) cancelar.hidden=!ocupado;
}

// Depois de cancelar uma busca sem avisar (filtro mudou, herói trocou, saiu da
// aba) o painel ainda mostrava "Buscando… N combinações avaliadas": se a busca
// seguinte não recomeçar (sem herói, sem inventário, estimativa ruim) ele ficava
// preso ali. Volta ao último resultado, ou ao estado inicial.
function otimRestaurarResultados() {
  if (otimUltimaBusca && otimUltimaBusca.resultado) renderizarBusca(otimUltimaBusca.resultado, otimUltimaBusca.dadosHeroi);
  else otimMostrarEstadoInicial();
}

function otimCancelarBusca(avisar=false, restaurar=true) {
  clearTimeout(_otimTimerAuto);
  // Invalida também uma busca que ainda espera o cancelamento anterior.
  otimPedido++;
  const exec=otimExecucao;
  if(!exec) return otimCancelamento;
  otimExecucao=null; exec.cancelada=true;
  otimEstadoBotoes(false);
  if(avisar) $("otim-resultados").textContent=ehIngles()?"Search cancelled.":"Busca cancelada.";
  else if(restaurar) otimRestaurarResultados();
  otimCancelamento=(async()=>{
    try {
      // Espera a identificação mesmo se o usuário cancelou durante o POST;
      // abortar esse POST perderia a possibilidade de cancelar no servidor.
      const d=await exec.inicio;
      if(d?.id) await otimEncerrarNoServidor(d.id);
    } catch { /* O limite de tempo também encerra buscas desconectadas. */ }
  })();
  return otimCancelamento;
}

/** Cancela a busca no servidor e espera ela parar de fato. Nunca lança. */
async function otimEncerrarNoServidor(ident) {
  try {
    const url='/api/otimizador/buscas/'+encodeURIComponent(ident);
    await fetch(url,{method:'DELETE',keepalive:true,signal:AbortSignal.timeout(5000)});
    for(let i=0;i<12;i++) {
      const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(5000)}); const estado=await r.json();
      if(estado.estado!=='executando') break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
  } catch { /* O limite de tempo também encerra buscas desconectadas. */ }
}
window.otimCancelarBusca=otimCancelarBusca;
window.addEventListener('pagehide',()=>{
  if(otimExecucao?.id) fetch('/api/otimizador/buscas/'+encodeURIComponent(otimExecucao.id),{method:'DELETE',keepalive:true}).catch(()=>{});
});

// Quanto tempo sem resposta a tela aguenta antes de desistir da busca. Sem
// contato o servidor a cancela em ~30 s e guarda o que achou por mais 180 s:
// insistir até perto disso recupera a busca ou, no mínimo, as builds parciais.
const OTIM_SEM_RESPOSTA_MAX = 200000;

/** Uma consulta de progresso. `null` é falha passageira (rede, prazo, 5xx,
 *  página de erro no lugar do JSON): a busca segue no servidor. */
async function otimConsultarBusca(ident) {
  try {
    const r = await fetch('/api/otimizador/buscas/' + encodeURIComponent(ident), { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (r.status === 404) return { estado: 'sumiu' };
    const estado = await r.json();
    return r.ok && estado?.estado ? estado : null;
  } catch { return null; }
}

/** Segura a tela acesa durante a busca completa (até 10 min): celular que apaga
 *  a tela suspende a página, e sem consulta o servidor cancela a busca. Quem não
 *  tem o recurso, ou está com ele bloqueado, segue sem. */
async function otimManterTelaAcesa(exec) {
  if (exec.pedindoTela || (exec.tela && !exec.tela.released) || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  exec.pedindoTela = true;
  try {
    exec.tela = await navigator.wakeLock.request('screen');
    if (exec.encerrada) exec.tela.release().catch(() => {});
    exec.pedindoTela = false;
  } catch { /* recusado (economia de bateria): não insiste a cada consulta */ }
}

async function executarBusca() {
  const btn = $("otim-btn-calcular");
  const resBox = $("otim-resultados");
  if (!btn || !resBox) return;

  const heroiNome = resolverHeroiDoCampo();
  const en = ehIngles();
  if (!heroiNome) {
    if (typeof mostrarToast === "function") {
      const digitado = ($("otim-heroi-busca")?.value || "").trim();
      mostrarToast(digitado
        ? (en ? `⚠️ No hero matches "${digitado}". Pick one from the list.` : `⚠️ Nenhum personagem corresponde a "${digitado}". Escolha um da lista.`)
        : (en ? "⚠️ Please type or select a hero first!" : "⚠️ Por favor, digite ou selecione um personagem primeiro!"), 3500);
    }
    const buscaIn = $("otim-heroi-busca");
    if (buscaIn) { buscaIn.focus(); renderizarHeroisDropdown(""); }
    return;
  }

  const inventario = feEstado.inventarioLocal;
  if (!Array.isArray(inventario) || inventario.length === 0) {
    resBox.innerHTML = `
      <div class="aviso-vazio-card" style="border-color: rgba(56,189,248,0.35);">
        <div class="vazio-icon">📥</div>
        <h4>${en ? "Please import your gear" : "Falta importar seus equipamentos"}</h4>
        <p>${en ? "Add your JSON or TXT file in the gear area above to find builds for your account." : "Adicione seu arquivo JSON ou TXT na área de equipamentos acima para encontrar builds para a sua conta."}</p>
      </div>`;
    const zona = $("otim-dropzone");
    if (zona) zona.classList.add("dropzone-pedindo");
    if (typeof mostrarToast === "function") {
      mostrarToast(en ? "📥 Import your gear to calculate builds." : "📥 Importe seus equipamentos para calcular as builds.", 4000);
    }
    return;
  }

  const filtros=lerFiltrosDaTela();
  if(Object.values(filtros).some(f=>f.min!==null&&f.max!==null&&f.min>f.max)) {
    resBox.textContent=en?"A minimum is greater than its maximum. Check the filters.":"Há um mínimo maior que o máximo. Revise os filtros.";
    return;
  }
  const encerramento=otimCancelarBusca(false,false);
  const pedido=otimPedido;
  await encerramento;
  if(pedido!==otimPedido) return;
  const exec={pedido,cancelada:false,inicio:null,id:null};
  otimExecucao=exec;
  const atual=()=>otimExecucao===exec && pedido===otimPedido && !exec.cancelada;
  otimEstadoBotoes(true);
  resBox.innerHTML = `
    <div class="aviso-vazio-card" style="border-color: rgba(56,189,248,0.4); background: rgba(14,18,27,0.8);">
      <span class="spin spin-grande" aria-hidden="true"></span>
      <h4>${en?'Searching builds for':'Buscando builds de'} ${escaparFerramentas(ferNomeHeroi(heroiNome))}…</h4>
      <p id="otim-progresso" role="status" aria-live="polite">${en?'Preparing eligible gear…':'Preparando os equipamentos elegíveis…'}</p>
    </div>`;

  const ordenarPor = $("otim-ordenar") ? $("otim-ordenar").value : "dmg";
  const payload = {
    heroi: heroiNome,
    filtros,
    ordenar_por: ordenarPor,
    conjuntos_exigidos: lerConjuntosExigidos(),
    mains_por_slot: lerMainsPorSlot(),
    apenas_nivel_maximo: $("otim-check-maximo") ? $("otim-check-maximo").checked : false,
    incluir_travados: $("otim-check-travados") ? $("otim-check-travados").checked : false,
    max_resultados: 25,
    assincrono: true,
    // Rápida: até 12 s. Completa: até 10 min, ou até provar o top-25; para se a página fechar.
    modo: otimModoBusca(),
    incluir_equipados: $("otim-check-equipados")?.checked ?? true,
    manter_atuais: $("otim-check-manter")?.checked ?? false,
    herois_excluidos: Array.from($("otim-proteger-herois")?.selectedOptions || []).map(o=>o.value),
  };
  payload.itens = inventario;
  const dadosHeroi = otimCopiaAtual();
  if (dadosHeroi) {
    payload.pecas_atuais = dadosHeroi.equipados || [];
  }
  payload.heroi_bonus=otimLerBonus();
  otimSalvarConfiguracao();

  try {
    // Antes do envio: o Safari só aceita o pedido logo depois do toque, e um
    // inventário grande em rede lenta demora mais do que isso para subir.
    if(payload.modo==='completa') otimManterTelaAcesa(exec);
    exec.inicio = fetch("/api/otimizador/buscar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal:AbortSignal.timeout(30000),
    }).then(async r=>({...(await r.json()),httpOk:r.ok}));
    let d=await exec.inicio;
    if(!atual()) return;
    if(d.id) {
      exec.id=d.id;
      let semResposta=0;
      while(atual()) {
        if(payload.modo==='completa') otimManterTelaAcesa(exec);
        const inicioDaVolta=Date.now();
        const estado=await otimConsultarBusca(d.id);
        if(!atual()) return;
        const progresso=$("otim-progresso");
        if(!estado) {
          if(progresso) progresso.textContent=en?'Connection dropped. Reconnecting to recover the search…':'A conexão caiu. Reconectando para recuperar a busca…';
          await new Promise(resolve=>setTimeout(resolve,1500));
          // página suspensa: a volta "dura" o tempo em que ela dormiu, e isso
          // não é tempo tentando falar com o servidor
          semResposta+=Math.min(Date.now()-inicioDaVolta,12000);
          if(semResposta>OTIM_SEM_RESPOSTA_MAX) throw new Error('Sem resposta do servidor');
          continue;
        }
        semResposta=0;
        if(estado.estado==='sumiu') {
          d={ok:false,httpOk:true,erro:en?'The server no longer has this search (the page lost contact for too long or the site restarted). Run it again.':'O servidor não tem mais esta busca (a página ficou tempo demais sem contato ou o site reiniciou). Rode de novo.'};
          break;
        }
        if(estado.estado!=='executando') {
          // Cancelada aqui é sempre por falta de contato (quem cancela pelo botão
          // já saiu do laço): o servidor guarda as builds achadas até ali.
          const parcial=estado.estado==='cancelada' && Array.isArray(estado.resultado?.builds);
          d={ok:estado.estado==='concluida'||parcial,httpOk:true,resultado:estado.resultado,erro:estado.resultado?.erro};
          break;
        }
        const p=estado.progresso || {};
        if(progresso) {
          const passaram = p.aprovadas ? ` · ${otimNum(p.aprovadas)} ${en?'passed the filters':'passaram nos filtros'}` : '';
          const completa = payload.modo === 'completa'
            ? (en ? ' — complete search, up to 10 minutes; keep this page open (closing it stops the search) or cancel at any time' : ' — busca completa, até 10 minutos; deixe esta página aberta (fechar para a busca) ou cancele quando quiser')
            : '';
          progresso.textContent=`${otimNum(p.avaliadas || 0)} ${en?'combinations evaluated':'combinações avaliadas'}${passaram} · ${p.segundos || 0}s${completa}`;
        }
        await new Promise(resolve=>setTimeout(resolve,350));
      }
    }
    if(!atual()) return;
    if (!d.httpOk || !d.ok) {
      resBox.innerHTML = `
        <div class="aviso-vazio-card" style="border-color:#f59e0b66;">
          <div class="vazio-icon">🔎</div>
          <h4>${en?'Search could not be completed':'Não foi possível concluir a busca'}</h4>
          <p>${escaparFerramentas(d.erro || "Não foi possível montar a busca.")}</p>
        </div>`;
      return;
    }
    renderizarBusca(d.resultado, dadosHeroi);
  } catch (err) {
    if(!atual()) return;
    console.error("Erro na busca do otimizador:", err);
    // Desistiu de uma busca que segue no servidor: encerra lá, e a próxima
    // espera esse encerramento em vez de ouvir "a anterior está encerrando".
    // Só um instante: com a rede pendurada, o clique ficaria 5 s sem reação.
    if(exec.id) otimCancelamento=Promise.race([otimEncerrarNoServidor(exec.id),new Promise(resolve=>setTimeout(resolve,1500))]);
    resBox.innerHTML = `
      <div class="aviso-vazio-card" style="border-color:#ef444466;">
        <div class="vazio-icon">⚠️</div>
        <h4>${en?'Connection error':'Erro de conexão'}</h4>
        <p>${en?'Could not complete the request. Try again.':'Não foi possível concluir a solicitação. Tente novamente.'}</p>
      </div>`;
  } finally {
    exec.encerrada=true;
    exec.tela?.release().catch(()=>{});
    if(atual()) { otimExecucao=null; otimEstadoBotoes(false); }
  }
}

/** "rapida" (até 12 s) ou "completa" (até 10 min, ou até provar o top-K). */
function otimModoBusca() {
  return $("otim-modo-completa")?.checked ? "completa" : "rapida";
}

/** Resolve o herói a partir do que está digitado no campo de busca. */
function resolverHeroiDoCampo() {
  const buscaIn = $("otim-heroi-busca");
  let heroiNome = feEstado.heroiSelecionado;
  if (buscaIn && buscaIn.value.trim()) {
    const match = otimHeroiDoTexto(buscaIn.value);
    if (match) { selecionarHeroiNoOtimizador(match); heroiNome = match.nome; }
    else { otimDesmarcarHeroi(); heroiNome = null; }
  }
  return heroiNome;
}

// ---------------------------------------------------------------------------
// GRADE DE RESULTADOS (modelo da tabela do Fribbels)
// ---------------------------------------------------------------------------
// O Fribbels não mostra build em cartão: mostra uma LINHA por build numa grade
// com os oito atributos e as métricas derivadas, e fixa no topo a build que o
// herói já usa (`setPinnedHero`). É essa linha fixa que dá sentido ao número —
// "3.100 de Dano por Velocidade" não diz se vale trocar as seis peças; "3.100
// contra os 1.838 de agora" diz. Clicar numa linha abre as seis peças.

function obterColunasStats() {
  const en = ehIngles();
  return [
    { chave: "atk", curto: en ? "Atk" : "Atq", nome: en ? "Attack" : "Ataque", pct: false },
    { chave: "def", curto: en ? "Def" : "Def", nome: en ? "Defense" : "Defesa", pct: false },
    { chave: "hp", curto: en ? "HP" : "Vida", nome: en ? "Health" : "Vida", pct: false },
    { chave: "spd", curto: en ? "Spd" : "Vel", nome: en ? "Speed" : "Velocidade", pct: false },
    { chave: "chc", curto: "CC", nome: en ? "Crit Chance" : "Chance de Crítico", pct: true },
    { chave: "chd", curto: "CD", nome: en ? "Crit Damage" : "Dano Crítico", pct: true },
    { chave: "efr", curto: "Res", nome: en ? "Effect Resistance" : "Resistência", pct: true },
    { chave: "eff", curto: en ? "Eff" : "Efic", nome: en ? "Effectiveness" : "Eficácia", pct: true },
  ];
}

const COLUNAS_STATS = obterColunasStats();

const METRICAS_PADRAO = ["cp", "ehp", "dmg", "dmgps"];

const METRICAS_CURTAS = {
  cp: "PC", ehp: "VidaEf", hpps: "Vida/V", ehpps: "VidaEf/V",
  dmg: "Dano", dmgps: "Dano/V", mcdmg: "CrtMáx", mcdmgps: "CrtMáx/V",
  dmgh: "DanoVida", dmgd: "DanoDef",
};

let otimMostrarTodasMetricas = false;
let otimUltimaBusca = null;

function otimNum(v) {
  return Number(v || 0).toLocaleString(ehIngles() ? "en-US" : "pt-BR");
}

function otimValorStat(coluna, valor) {
  return coluna.pct ? `${valor}` : otimNum(valor);
}

function otimEhPercentual(tipo) {
  return /rate$/.test(String(tipo)) || ["cri", "cri_dmg", "acc", "res"].includes(tipo);
}

function otimRotuloPeca(tipo, valor) {
  const nome = traduzirStat(tipo);
  return otimEhPercentual(tipo)
    ? `${valor}% ${nome.replace(" %", "")}`
    : `${valor} ${nome}`;
}

/** Quais métricas entram na tabela agora. */
function otimMetricasVisiveis(ordenarPor) {
  const todas = ((otimOpcoes && otimOpcoes.metricas) || []).map(m => m.chave);
  if (otimMostrarTodasMetricas) return todas;
  const visiveis = METRICAS_PADRAO.filter(k => todas.includes(k));
  // A coluna que ordenou tem que estar visível, senão a tabela aparece
  // ordenada por um número que não está em lugar nenhum da tela.
  if (todas.includes(ordenarPor) && !visiveis.includes(ordenarPor)) visiveis.push(ordenarPor);
  return visiveis;
}

/**
 * Classe de comparação de uma célula contra a build atual do herói.
 * Sem build atual conhecida, ninguém é pintado — não há do que comparar.
 */
function otimClasseDelta(valor, referencia) {
  if (referencia === null || referencia === undefined) return "";
  const d = Number(valor) - Number(referencia);
  if (Math.abs(d) < 0.05) return "igual";
  return d > 0 ? "melhor" : "pior";
}

function renderizarBusca(resultado, dadosHeroi) {
  const box = $("otim-resultados");
  if (!box) return;
  otimUltimaBusca = { resultado, dadosHeroi };

  const en = ehIngles();
  const builds = resultado.builds || [];
  const busca = resultado.busca || {};
  const motivoParada = busca.motivo_interrupcao === 'memoria'
    ? (en ? 'memory limit' : 'limite de memória')
    : busca.motivo_interrupcao === 'cancelada'
      ? (en ? 'loss of contact with this page (screen off or connection dropped)' : 'falta de contato com esta página (tela apagada ou conexão perdida)')
      : (en ? 'time limit' : 'limite de tempo');
  const atual = resultado.build_atual || null;
  const ordenarPor = resultado.ordenar_por || "cp";
  const metricas = otimMetricasVisiveis(ordenarPor);
  const listaMetricas = (otimOpcoes && otimOpcoes.metricas) || [];
  const cols = obterColunasStats();
  const nomeOrdem = listaMetricas.find(m => m.chave === ordenarPor);
  const rotuloOrdem = nomeOrdem
    ? rotuloMetrica(ordenarPor, nomeOrdem.nome)
    : ((cols.find(c => c.chave === ordenarPor) || {}).nome || ordenarPor);

  if (!builds.length) {
    // Três motivos diferentes para lista vazia, e confundi-los engana:
    // "provado impossível" é conclusão sobre o inventário, "varreu tudo e nada
    // passou" também é, mas "a varredura não terminou" NÃO é — ali a ausência
    // de resultado não prova nada.
    let titulo, corpo, dica, cor;
    if (busca.impossivel) {
      cor = "rgba(239,68,68,0.4)";
      titulo = en ? "No build can reach that" : "Nenhuma build alcança isso";
      corpo = busca.impossivel;
      dica = en
        ? "This is a fact about the gear you own, checked against every slot at once — not a search that gave up."
        : "Isso é um fato sobre as peças que você tem, conferido contra todos os slots de uma vez — não uma busca que desistiu.";
    } else if (!busca.exaustiva) {
      cor = "rgba(245,158,11,0.4)";
      titulo = en ? "Search did not finish" : "A busca não terminou";
      corpo = en
        ? `The search stopped due to ${motivoParada}, after evaluating ${otimNum(busca.avaliadas)} combinations. No valid build was found yet; a valid combination may still exist.`
        : `A busca parou por ${motivoParada}, após avaliar ${otimNum(busca.avaliadas)} combinações. Ainda não foi encontrada uma build válida; pode existir uma combinação que atenda aos filtros.`;
      dica = en
        ? "Tighten a minimum to shrink the space, or loosen one to make passing builds easier to find."
        : "Aperte um mínimo para encolher o espaço, ou afrouxe um para a build que passa ficar mais fácil de achar.";
    } else {
      cor = "rgba(245,158,11,0.4)";
      titulo = en ? "No combinations passed the filters" : "Nenhuma combinação passou nos filtros";
      corpo = en
        ? `The search confirmed that no eligible combination meets all minimums and maximums together.`
        : `A busca confirmou que nenhuma combinação elegível atende a todos os mínimos e máximos ao mesmo tempo.`;
      dica = en
        ? "Loosen the strictest filter — usually Speed or Crit Damage — and search again."
        : "Afrouxe o filtro mais apertado — normalmente Velocidade ou Dano Crítico — e busque de novo.";
    }
    box.innerHTML = `
      <div class="aviso-vazio-card" style="border-color: ${cor};">
        <div class="vazio-icon">🔍</div>
        <h4 style="color:#fbbf24;">${titulo}</h4>
        <p>${corpo}</p>
        <p style="margin-top:8px;">${dica}</p>
      </div>`;
    return;
  }

  // Faixa de resumo
  const descartes = busca.descartes || {};
  const partesDescarte = [
    [descartes.nao_maximizado, en ? "not max level" : "fora do nível máximo"],
    [descartes.travado, en ? "locked in-game" : "travadas no jogo"],
    [descartes.conjunto, en ? "from excluded sets" : "de conjunto descartado"],
    [descartes.atributo_principal, en ? "with another main stat" : "com outro atributo principal"],
    [descartes.excluido, en ? "manually excluded" : "excluídas à mão"],
    [descartes.equipado_protegido, en ? "protected or equipped elsewhere" : "protegidas ou equipadas em outro herói"],
    // Peça com atributo nulo/NaN no arquivo: o motor a deixa de fora e segue.
    [descartes.invalido, en ? "with invalid values in the file" : "com valores inválidos no arquivo"],
  ].filter(par => par[0] > 0).map(par => `${par[0]} ${par[1]}`);

  const resumo = `
    <div class="otim-busca-resumo">
      <div class="otim-resumo-principal">
        <div class="otim-resumo-numero"><span>${en?'Builds found':'Builds encontradas'}</span><strong>${builds.length}</strong></div>
        <div class="otim-resumo-numero destaque"><span>${en?'Best':'Melhor'} ${escaparFerramentas(rotuloOrdem)}</span><strong>${otimNum(builds[0].stats[ordenarPor])}</strong></div>
        <div class="otim-resumo-numero"><span>${en?'Search time':'Tempo da busca'}</span><strong>${busca.segundos!==undefined?`${otimNum(busca.segundos)} s`:'—'}</strong></div>
      </div>
      <div class="otim-resumo-status">
        ${busca.exaustiva
          ? `<span class="otim-selo-exaustivo" title="${en ? "All remaining combinations were evaluated or proven unable to improve these results." : "As demais combinações foram avaliadas ou comprovadamente não superam estes resultados."}">${en ? "best results confirmed" : "melhores resultados confirmados"}</span>`
          : `<span class="otim-selo-incompleto" title="${en ? `Stopped due to ${motivoParada}. These builds pass the filters; better builds may exist.` : `Busca interrompida por ${motivoParada}. Estas builds atendem aos filtros; pode haver builds melhores.`}">${en ? "incomplete search" : "busca incompleta"}</span>`}
        <button type="button" class="otim-mini-botao" id="otim-toggle-metricas">
          ${otimMostrarTodasMetricas ? (en ? "fewer columns" : "menos colunas") : (en ? "all metrics" : "todas as métricas")}
        </button>
      </div>
      <details class="otim-resumo-tecnico"><summary>${en?'Search details':'Detalhes da busca'}</summary>
        <p>${otimNum(busca.combinacoes)} ${en?'possible combinations':'combinações possíveis'} · ${otimNum(busca.avaliadas)} ${en?'evaluated':'avaliadas'} · ${busca.aprovadas_exatas===false?(en?'at least ':'pelo menos '):''}${otimNum(Math.max(busca.aprovadas || 0, builds.length))} ${en?'passed filters':'passaram nos filtros'}.</p>
        ${partesDescarte.length?`<p>${en?'Excluded pieces':'Peças de fora'}: ${partesDescarte.join(', ')}.</p>`:''}
      </details>
    </div>`;

  const cabecalho = `
    <tr>
      <th class="col-rank">#</th>
      <th class="col-sets">${en ? "Sets" : "Conjuntos"}</th>
      ${cols.map(c => `<th title="${c.nome}" class="${c.chave === ordenarPor ? "col-ordenada" : ""}">${c.curto}</th>`).join("")}
      ${metricas.map(k => {
        const m = listaMetricas.find(x => x.chave === k);
        const rot = rotuloMetrica(k, m ? m.nome : k);
        return `<th title="${rot}" class="col-metrica ${k === ordenarPor ? "col-ordenada" : ""}">${rotuloMetricaCurto(k)}</th>`;
      }).join("")}
    </tr>`;

  const linhaAtual = atual ? `
    <tr class="otim-linha-atual">
      <td class="col-rank" title="${en ? "What this hero has equipped now" : "O que este herói tem equipado agora"}">${en ? "now" : "agora"}</td>
      <td class="col-sets">${(atual.stats.active_sets || []).map(sn => `<span class="tag-set">${escaparFerramentas(traduzirSet(sn, sn))}</span>`).join("")}</td>
      ${cols.map(c => `<td class="${c.chave === ordenarPor ? "col-ordenada" : ""}">${otimValorStat(c, atual.stats[c.chave])}</td>`).join("")}
      ${metricas.map(k => `<td class="col-metrica ${k === ordenarPor ? "col-ordenada" : ""}">${otimNum(atual.stats[k])}</td>`).join("")}
    </tr>` : "";

  const linhas = builds.map(b => `
    <tr class="otim-linha-build" data-rank="${b.rank}" tabindex="0"
        title="${en ? "Click to view the six pieces of this build" : "Clique para ver as seis peças desta build"}">
      <td class="col-rank">${b.rank}</td>
      <td class="col-sets">${(b.stats.active_sets || []).map(sn => `<span class="tag-set">${escaparFerramentas(traduzirSet(sn, sn))}</span>`).join("")}</td>
      ${cols.map(c => {
        const cls = otimClasseDelta(b.stats[c.chave], atual ? atual.stats[c.chave] : null);
        return `<td class="${cls} ${c.chave === ordenarPor ? "col-ordenada" : ""}">${otimValorStat(c, b.stats[c.chave])}</td>`;
      }).join("")}
      ${metricas.map(k => {
        const cls = otimClasseDelta(b.stats[k], atual ? atual.stats[k] : null);
        return `<td class="col-metrica ${cls} ${k === ordenarPor ? "col-ordenada" : ""}">${otimNum(b.stats[k])}</td>`;
      }).join("")}
    </tr>`).join("");

  // Varredura truncada precisa DIZER que foi truncada: mostrar o topo de uma
  // busca incompleta como se fosse o melhor do inventário seria mentira.
  const avisoIncompleta = busca.exaustiva ? "" : `
    <div class="otim-aviso-incompleto">
      <b>${en ? "Search did not finish." : "A busca não terminou."}</b>
      ${en
        ? `Stopped due to ${motivoParada}, after evaluating ${otimNum(busca.avaliadas)} combinations. These builds pass the filters; better builds may exist. More specific equipment filters reduce the search space.`
        : `Busca interrompida por ${motivoParada}, após avaliar ${otimNum(busca.avaliadas)} combinações. As builds atendem aos filtros; pode haver builds melhores. Filtros de equipamento mais específicos reduzem o espaço de busca.`}
    </div>`;

  const semAtual = atual ? "" : `
    <p class="otim-dica" style="margin-top:10px;">
      ${en ? "No comparison line: the imported file does not indicate which pieces this hero is currently wearing. The Fribbels export includes this — with it, each number appears alongside your current stats." : "Sem linha de comparação: o arquivo importado não diz quais peças este herói tem equipadas agora. O export do Fribbels traz isso — com ele, cada número aparece ao lado do que você já tem."}
    </p>`;

  // As seis peças ficam num painel FORA da tabela, como na tela dele. Dentro,
  // a célula de detalhe herdava a largura da tabela — que é maior que a caixa
  // e rola de lado —, então o sexto slot nascia fora da área visível.
  box.innerHTML = resumo + `
    <div class="otim-tabela-legenda"><span>${en?'Select a row to inspect its gear':'Selecione uma linha para ver os equipamentos'}</span>${atual?`<span><span class="melhor">↑ ${en?'Above current':'Acima da atual'}</span><span class="pior">↓ ${en?'Below current':'Abaixo da atual'}</span></span>`:''}</div>
    <div class="otim-tabela-wrap" tabindex="0" role="region" aria-label="${en?'Build comparison':'Comparação de builds'}">
      <table class="otim-tabela">
        <thead>${cabecalho}</thead>
        <tbody>${linhaAtual}${linhas}</tbody>
      </table>
    </div>
    <div id="otim-detalhe-selecionada" class="otim-detalhe-painel"></div>` + avisoIncompleta + semAtual;

  const selecionar = tr => {
    const rank = Number(tr.dataset.rank);
    const build = builds.find(b => b.rank === rank);
    if (!build) return;
    box.querySelectorAll(".otim-linha-build.aberta").forEach(o => o.classList.remove("aberta"));
    tr.classList.add("aberta");
    const painel = $("otim-detalhe-selecionada");
    if (painel) painel.innerHTML = otimDetalheBuildHTML(build, atual);
  };

  box.querySelectorAll(".otim-linha-build").forEach(tr => {
    tr.addEventListener("click", () => selecionar(tr));
    tr.addEventListener("keydown", ev => {
      if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selecionar(tr); }
    });
  });

  // Abre já na primeira: painel vazio embaixo da tabela não ensina que dá para
  // clicar na linha, e a build do topo é a que o jogador quer ver primeiro.
  const primeira = box.querySelector(".otim-linha-build");
  if (primeira) selecionar(primeira);

  const toggle = $("otim-toggle-metricas");
  if (toggle) {
    toggle.onclick = () => {
      otimMostrarTodasMetricas = !otimMostrarTodasMetricas;
      // Redesenha do dado que já está na mão: trocar coluna não refaz a busca.
      renderizarBusca(otimUltimaBusca.resultado, otimUltimaBusca.dadosHeroi);
    };
  }
}

/** As seis peças de uma build, com o que muda em relação ao que está equipado. */
/** O herói do catálogo com este nome, para pegar o ícone. */
function otimHeroiPorNome(nome) {
  if (!nome) return null;
  const lista = window.herois || [];
  const alvo = normalizarTexto(String(nome));
  return lista.find(h => normalizarTexto(h.nome) === alvo)
      || lista.find(h => normalizarTexto(h.nome_pt) === alvo)
      // Nome do export pode divergir do catálogo por apóstrofo ou sufixo
      // (`Jack-O'` contra `Jack-O`), então sobra a comparação por prefixo.
      || lista.find(h => normalizarTexto(h.nome).startsWith(alvo)
                      || alvo.startsWith(normalizarTexto(h.nome)))
      || null;
}

/**
 * De onde a peça sai, com o rosto de quem está usando.
 *
 * Um retrato reconhece mais rápido que um nome lido — e resolve um problema de
 * layout junto: "SAI DE ETERNAL WANDERER LUDWIG" ocupava três linhas no pé do
 * cartão e empurrava a altura dos seis. Agora é uma linha só, com o nome
 * cortado por reticências e inteiro no `title`.
 */
function otimOrigemDaPecaHTML(item, jaEquipada, en) {
  if (jaEquipada) {
    return `<div class="gear-origem mantem" title="${en ? "This piece is already on this hero" : "Esta peça já está neste herói"}">
      <span class="origem-marca">✓</span>
      <span class="origem-texto">${en ? "already equipped" : "já equipada"}</span>
    </div>`;
  }

  if (item.equipadoPor) {
    const heroi = otimHeroiPorNome(item.equipadoPor);
    const nomeCurto = (heroi && (en ? heroi.nome : (heroi.nome_pt || heroi.nome))) || item.equipadoPor;
    const dica = en
      ? `Equipping this build takes this piece from ${nomeCurto}`
      : `Montar esta build tira esta peça de ${nomeCurto}`;
    return `<div class="gear-origem tira" title="${escaparFerramentas(dica)}">
      <img class="origem-retrato" src="${escaparFerramentas((heroi && heroi.icone) || HEROI_FALLBACK_SVG)}"
           alt="${escaparFerramentas(nomeCurto)}" loading="lazy"
           data-reserva="${HEROI_FALLBACK_SVG}">
      <span class="origem-texto">${escaparFerramentas(nomeCurto)}</span>
    </div>`;
  }

  if (item.locked) {
    return `<div class="gear-origem travada" title="${en ? "Locked in-game" : "Travada no jogo"}">
      <span class="origem-marca">🔒</span>
      <span class="origem-texto">${en ? "locked" : "travada"}</span>
    </div>`;
  }

  return `<div class="gear-origem livre">
    <span class="origem-marca">·</span>
    <span class="origem-texto">${en ? "free" : "livre"}</span>
  </div>`;
}

function otimDetalheBuildHTML(build, atual) {
  const en = ehIngles();
  const equipadasAgora = new Set(
    ((atual && atual.items) || []).map(i => String(i.id))
  );

  const pecas = (build.items || []).map(it => {
    const main = it.mainStat || it.main_stat || {};
    const jaEstava = equipadasAgora.has(String(it.id));
    const setNome = traduzirSet(it.set, it.setName || it.set);
    const nivel = it.level || 90;
    const maximizada = nivel >= 85 && (it.enhance === null || it.enhance === undefined || it.enhance >= 15);

    // O export costuma vir sem nome de peça ("Unknown" repetido nas seis), e
    // seis linhas dizendo "Unknown" não informam nada — só empurram para baixo
    // o atributo principal, que é o que se lê primeiro. Nome só aparece quando
    // existe de verdade.
    const nomeCru = String(it.name || "").trim();
    const temNome = nomeCru && !/^unknown$/i.test(nomeCru) && nomeCru !== nomeSlot(it.slot);

    const valorMain = main.value !== undefined && main.value !== null ? main.value : "";
    const sufixoMain = otimEhPercentual(main.type) ? "%" : "";

    return `
      <div class="otim-gear-card ${jaEstava ? "gear-mantida" : ""}">
        <div class="gear-topo">
          <span class="gear-slot">${escaparFerramentas(nomeSlot(it.slot))}</span>
          <span class="gear-lvl ${maximizada ? "" : "parcial"}"
                title="${en ? "Level and enhancement" : "Nível e aprimoramento"}">${escaparFerramentas(nivel)}${
            it.enhance !== null && it.enhance !== undefined ? `<i>+${escaparFerramentas(it.enhance)}</i>` : ""}</span>
        </div>
        <div class="gear-set-tag">${escaparFerramentas(setNome)}</div>
        ${temNome ? `<div class="gear-nome" title="${escaparFerramentas(nomeCru)}">${escaparFerramentas(nomeCru)}</div>` : ""}
        <div class="gear-main">
          <b class="gear-main-valor">${valorMain}${sufixoMain}</b>
          <span class="gear-main-rotulo">${escaparFerramentas(traduzirStat(main.type))}</span>
        </div>
        <div class="gear-substats">
          ${(it.substats || []).map(sb => `
            <div class="sub-linha">
              <span>${escaparFerramentas(traduzirStat(sb.type))}</span>
              <b>+${escaparFerramentas(sb.value)}${otimEhPercentual(sb.type) ? "%" : ""}</b>
            </div>`).join("")}
        </div>
        ${otimOrigemDaPecaHTML(it, jaEstava, en)}
      </div>`;
  }).join("");

  const mantidas = (build.items || []).filter(i => equipadasAgora.has(String(i.id))).length;
  const trocam = 6 - mantidas;
  let custo = "";
  if (atual) {
    if (en) {
      const trocTexto = trocam === 1 ? "1 of 6 pieces changes" : `${trocam} of 6 pieces change`;
      const mantTexto = mantidas ? ` · ${mantidas === 1 ? "1 stays where it is" : `${mantidas} stay where they are`}` : "";
      custo = `<span class="otim-detalhe-custo">${trocTexto}${mantTexto}</span>`;
    } else {
      const trocTexto = trocam === 1 ? "1 de 6 peças muda" : `${trocam} de 6 peças mudam`;
      const mantTexto = mantidas ? ` · ${mantidas === 1 ? "1 continua onde está" : `${mantidas} continuam onde estão`}` : "";
      custo = `<span class="otim-detalhe-custo">${trocTexto}${mantTexto}</span>`;
    }
  }

  const titulo = `
    <div class="otim-detalhe-cab">
      <h4 class="otim-detalhe-titulo">${en ? `Gear for build #${build.rank}` : `Peças da build #${build.rank}`}</h4>
      ${custo}
    </div>`;

  return titulo + `<div class="otim-gear-grid">${pecas}</div>`;
}

// ---------------------------------------------------------------------------
// Auto-inicialização — precisa ser a ÚLTIMA coisa do arquivo.
// ---------------------------------------------------------------------------
// `inicializarModuloFerramentas` toca `otimOpcoes`, que é um `let` declarado
// mais abaixo. Chamar antes dessa linha executar cai na zona morta temporal e
// levanta ReferenceError ainda no boot — o que matava o painel de filtros
// inteiro, com o resto do arquivo já carregado e nenhum sintoma além do erro no
// console. Registrar aqui garante que toda declaração de topo já rodou.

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
function otimRedesenharIdioma() {
  otimSalvarConfiguracao();
  montarPainelFiltros(true);
  otimCarregarConfiguracao();
  atualizarHeroiBaseOtimizador();
  if (feEstado.inventarioLocal) {
    atualizarBadgeInventario(feEstado.inventarioLocal, feEstado.heroisImportados);
  } else {
    atualizarBadgeInventario(null, null);
  }
  estimarEspacoDeBusca();
  if (otimUltimaBusca && otimUltimaBusca.resultado) {
    renderizarBusca(otimUltimaBusca.resultado, otimUltimaBusca.dadosHeroi);
  } else {
    otimMostrarEstadoInicial();
  }
}
window.otimRedesenharIdioma = otimRedesenharIdioma;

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
// counters no GvG) e remontava o otimizador mesmo com a aba fechada.

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", inicializarModuloFerramentas);
} else {
  inicializarModuloFerramentas();
}
