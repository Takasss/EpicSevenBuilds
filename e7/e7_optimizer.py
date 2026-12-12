"""
Motor de Otimização de Equipamentos (Gear Optimizer) para Epic Seven.

Responsável por:
- Carregar status base oficiais de heróis nível 60 (totalmente despertos).
- Simular combinações de 6 peças de equipamentos (Arma, Elmo, Armadura, Colar, Anel, Bota).
- Calcular bônus de conjuntos (Speed, Attack, Destruction, Counter, etc.).
- Sugerir substituição de atributos com Gemas de Modificação Maiores (Mod Stones)
  para atingir ou aproximar os atributos-alvo definidos pelo jogador.
"""

from __future__ import annotations
import copy
import heapq
import json
import math
import time
from pathlib import Path
from typing import Dict, List, Optional, Tuple, Any

from e7 import e7_api
from e7.e7_localization import sets_pt

# ---------------------------------------------------------------------------
# Constantes de Conjuntos (Sets)
# ---------------------------------------------------------------------------
# Tabela dos 24 conjuntos. Os bônus são valores do jogo, conferidos com o
# otimizador do Fribbels (enums/Set.java para a ordem, StatCalculator.java para
# os valores). O índice segue a mesma ordem da referência deles, e é ele que
# amarra as duas tabelas — mexer na ordem quebra a paridade.
#
# Regra de acúmulo, também deles: conjunto de 2 peças empilha (6 peças de Vida
# = 3x 20%), conjunto de 4 peças não. Como `vezes = quantidade // peças` já dá
# 3 e 1 nesses casos, uma conta só reproduz os dois comportamentos.
#
# `pct_base` é fração do status BASE do herói (nunca do status já equipado);
# `flat` entra somado direto; `dano_pct` alimenta o multiplicador de dano.
CONJUNTOS = [
    # índice, chave,          nome,               peças, pct_base,        flat,         dano_pct
    (0,  "set_max_hp",    "Vida",             2, {"hp": 0.20},   {},             0.0),
    (1,  "set_def",       "Defesa",           2, {"def": 0.20},  {},             0.0),
    (2,  "set_att",       "Ataque",           4, {"atk": 0.45},  {},             0.0),
    (3,  "set_speed",     "Velocidade",       4, {"spd": 0.25},  {},             0.0),
    (4,  "set_cri",       "Crítico",          2, {},             {"chc": 12},    0.0),
    (5,  "set_acc",       "Eficácia",         2, {},             {"eff": 20},    0.0),
    (6,  "set_cri_dmg",   "Destruição",       4, {},             {"chd": 60},    0.0),
    (7,  "set_vampire",   "Roubo de Vida",    4, {},             {},             0.0),
    (8,  "set_counter",   "Contra-Ataque",    4, {},             {},             0.0),
    (9,  "set_res",       "Resistência",      2, {},             {"efr": 20},    0.0),
    (10, "set_coop",      "União",            2, {},             {},             0.0),
    (11, "set_rage",      "Fúria",            4, {},             {},             0.30),
    (12, "set_immune",    "Imunidade",        2, {},             {},             0.0),
    (13, "set_penetrate", "Penetração",       2, {},             {},             0.0),
    (14, "set_revenge",   "Vingança",         4, {"spd": 0.12},  {},             0.0),
    (15, "set_scar",      "Ferimento",        4, {},             {},             0.0),
    (16, "set_shield",    "Proteção",         4, {},             {},             0.0),
    (17, "set_torrent",   "Torrente",         2, {"hp": -0.10},  {},             0.10),
    (18, "set_revenant",  "Reversão",         4, {"spd": 0.15},  {},             0.0),
    (19, "set_riposte",   "Represália",       4, {},             {},             0.0),
    (20, "set_warfare",   "Guerra",           4, {"hp": 0.20},   {},             0.0),
    (21, "set_pursuit",   "Perseguição",      2, {},             {},             0.0),
    (22, "set_weakening", "Enfraquecimento",  4, {"spd": 0.15},  {},             0.0),
    (23, "set_fervor",    "Fervor",           2, {},             {},             0.0),
]

SET_INDICE = {chave: idx for idx, chave, _, _, _, _, _ in CONJUNTOS}
SET_NOME = {chave: nome for _, chave, nome, _, _, _, _ in CONJUNTOS}
SET_NOME.update({key: name for key, name in sets_pt().items() if key in SET_NOME})
SET_PECAS = {chave: pecas for _, chave, _, pecas, _, _, _ in CONJUNTOS}
CONJUNTO_POR_INDICE = {idx: chave for idx, chave, _, _, _, _, _ in CONJUNTOS}

# Formato antigo, ainda consumido por quem só quer nome e nº de peças.
SET_BONUSES = {
    chave: {"pieces": pecas, "name": nome}
    for _, chave, nome, pecas, _, _, _ in CONJUNTOS
}

# Penetração: o multiplicador de dano depende da defesa que se assume no alvo.
# 1500 é o padrão do Fribbels (SETTING_PEN_DEFENSE).
DEFESA_ALVO_PENETRACAO = 1500.0

SLOTS = ["Weapon", "Helm", "Armor", "Necklace", "Ring", "Boot"]

NOMES_SLOT = {
    "Weapon": "Arma", "Helm": "Elmo", "Armor": "Armadura",
    "Necklace": "Colar", "Ring": "Anel", "Boot": "Botas",
}

# ---------------------------------------------------------------------------
# Gemas de Modificação Maiores (Nível 90 Reforjado - Base sem rolls)
# ---------------------------------------------------------------------------
MOD_GEM_MAX_VALUES = {
    "att_rate": 8.0,      # 8% Ataque
    "max_hp_rate": 8.0,   # 8% Vida
    "def_rate": 8.0,      # 8% Defesa
    "speed": 4.0,         # 4 Velocidade
    "cri": 5.0,           # 5% Taxa Crítica
    "cri_dmg": 7.0,       # 7% Dano Crítico
    "acc": 8.0,           # 8% Eficácia
    "res": 8.0,           # 8% Resistência
    "att": 57.0,          # 57 Ataque Flat
    "def": 38.0,          # 38 Defesa Flat
    "max_hp": 250.0,      # 250 Vida Flat
}

STAT_TRANSLATIONS = {
    "att": "Ataque Flat",
    "att_rate": "Ataque %",
    "def": "Defesa Flat",
    "def_rate": "Defesa %",
    "max_hp": "Vida Flat",
    "max_hp_rate": "Vida %",
    "speed": "Velocidade",
    "cri": "Taxa Crítica %",
    "cri_dmg": "Dano Crítico %",
    "acc": "Eficácia %",
    "res": "Resistência %",
}

# Atributos cujo valor é percentual. O rótulo em STAT_TRANSLATIONS já carrega o
# "%", então quem imprime o símbolo junto do número precisa tirá-lo do nome.
STAT_PERCENTUAIS = {"att_rate", "def_rate", "max_hp_rate", "cri", "cri_dmg", "acc", "res"}


def formatar_stat(stat: str, valor: float) -> str:
    """Formata um atributo de peça como '18% Ataque' ou '32 Defesa Flat'."""
    nome = STAT_TRANSLATIONS.get(stat, stat)
    if stat in STAT_PERCENTUAIS:
        return f"{valor:g}% {nome.replace(' %', '')}"
    return f"{valor:g} {nome}"


# Magnitude de UM roll máximo de cada atributo numa peça de nível alto. É a
# régua que põe atributo flat e percentual na mesma escala: sem ela, "350 de
# Vida Flat" (que quase não move a build) parece dezoito vezes maior que "19 de
# Velocidade", e qualquer heurística que some os dois crus escolhe errado.
ROLL_REFERENCIA = {
    "speed": 4.0,
    "cri": 4.0,
    "cri_dmg": 6.0,
    "att_rate": 6.0,
    "def_rate": 6.0,
    "max_hp_rate": 6.0,
    "acc": 6.0,
    "res": 6.0,
    "att": 35.0,
    "def": 31.0,
    "max_hp": 190.0,
}

# Qual atributo de peça alimenta cada meta que o jogador digita na tela.
META_PARA_STATS = {
    "spd": ("speed",),
    "atk": ("att_rate", "att"),
    "hp": ("max_hp_rate", "max_hp"),
    "def": ("def_rate", "def"),
    "chc": ("cri",),
    "chd": ("cri_dmg",),
    "eff": ("acc",),
    "efr": ("res",),
}

SLOT_MAP = {
    "weapon": "Weapon", "arma": "Weapon", "sword": "Weapon",
    "helm": "Helm", "helmet": "Helm", "elmo": "Helm",
    "armor": "Armor", "chest": "Armor", "cuirass": "Armor", "armadura": "Armor", "peitoral": "Armor",
    "necklace": "Necklace", "neck": "Necklace", "colar": "Necklace", "amuleto": "Necklace",
    "ring": "Ring", "anel": "Ring",
    "boot": "Boot", "boots": "Boot", "bota": "Boot", "botas": "Boot", "shoes": "Boot", "sapato": "Boot",
}

SET_MAP = {
    "speed": "set_speed", "set_speed": "set_speed", "speedset": "set_speed", "velocidade": "set_speed",
    "attack": "set_att", "att": "set_att", "set_att": "set_att", "attackset": "set_att", "ataque": "set_att",
    "destruction": "set_cri_dmg", "critdmg": "set_cri_dmg", "set_cri_dmg": "set_cri_dmg", "destructionset": "set_cri_dmg", "destruicao": "set_cri_dmg", "destruição": "set_cri_dmg",
    "critical": "set_cri", "crit": "set_cri", "set_cri": "set_cri", "criticalset": "set_cri", "critset": "set_cri", "critico": "set_cri", "crítico": "set_cri",
    "hit": "set_acc", "acc": "set_acc", "set_acc": "set_acc", "hitset": "set_acc", "eficacia": "set_acc", "eficácia": "set_acc",
    "resist": "set_res", "res": "set_res", "set_res": "set_res", "resistset": "set_res", "resistencia": "set_res", "resistência": "set_res",
    "health": "set_max_hp", "hp": "set_max_hp", "set_max_hp": "set_max_hp", "healthset": "set_max_hp", "vida": "set_max_hp",
    "defense": "set_def", "def": "set_def", "set_def": "set_def", "defenseset": "set_def", "defesa": "set_def",
    "counter": "set_counter", "set_counter": "set_counter", "counterset": "set_counter", "contra-ataque": "set_counter", "contra": "set_counter",
    "lifesteal": "set_vampire", "vampire": "set_vampire", "set_vampire": "set_vampire", "lifestealset": "set_vampire", "roubo": "set_vampire", "roubo de vida": "set_vampire",
    "immunity": "set_immune", "immune": "set_immune", "set_immune": "set_immune", "immunityset": "set_immune", "imunidade": "set_immune",
    "penetration": "set_penetrate", "penetrate": "set_penetrate", "set_penetrate": "set_penetrate", "penetrationset": "set_penetrate", "penetracao": "set_penetrate", "penetração": "set_penetrate",
    "rage": "set_rage", "set_rage": "set_rage", "rageset": "set_rage", "furia": "set_rage", "fúria": "set_rage",
    "revenge": "set_revenge", "set_revenge": "set_revenge", "revengeset": "set_revenge", "vinganca": "set_revenge", "vingança": "set_revenge",
    "injury": "set_scar", "scar": "set_scar", "set_scar": "set_scar", "injuryset": "set_scar", "ferimento": "set_scar",
    "protection": "set_shield", "shield": "set_shield", "set_shield": "set_shield", "protectionset": "set_shield", "protecao": "set_shield", "proteção": "set_shield",
    "torrent": "set_torrent", "set_torrent": "set_torrent", "torrentset": "set_torrent", "torrente": "set_torrent",
    "unity": "set_coop", "coop": "set_coop", "set_coop": "set_coop", "unityset": "set_coop", "uniao": "set_coop", "união": "set_coop",
    "revenant": "set_revenant", "reversal": "set_revenant", "set_revenant": "set_revenant", "revenantset": "set_revenant", "reversalset": "set_revenant", "reversao": "set_revenant", "reversão": "set_revenant",
    "riposte": "set_riposte", "set_riposte": "set_riposte", "riposteset": "set_riposte", "represalia": "set_riposte", "represália": "set_riposte",
    "warfare": "set_warfare", "opener": "set_warfare", "set_opener": "set_warfare", "set_warfare": "set_warfare", "warfareset": "set_warfare", "guerra": "set_warfare",
    "pursuit": "set_pursuit", "chase": "set_pursuit", "set_chase": "set_pursuit", "set_pursuit": "set_pursuit", "pursuitset": "set_pursuit", "perseguicao": "set_pursuit", "perseguição": "set_pursuit",
    "weakening": "set_weakening", "weak": "set_weakening", "set_weak": "set_weakening", "set_weakening": "set_weakening", "weakeningset": "set_weakening", "enfraquecimento": "set_weakening",
    "fervor": "set_fervor", "might": "set_fervor", "set_might": "set_fervor", "set_fervor": "set_fervor", "fervorset": "set_fervor",
}

STAT_NAME_MAP = {
    "attackpercent": "att_rate", "atk%": "att_rate", "att_rate": "att_rate", "ataque %": "att_rate", "ataque%": "att_rate", "atkpercent": "att_rate",
    "attack": "att", "atk": "att", "att": "att", "ataque": "att", "flatattack": "att", "flatatk": "att",
    "defensepercent": "def_rate", "def%": "def_rate", "def_rate": "def_rate", "defesa %": "def_rate", "defesa%": "def_rate", "defpercent": "def_rate",
    "defense": "def", "def": "def", "defesa": "def", "flatdefense": "def", "flatdef": "def",
    "healthpercent": "max_hp_rate", "hp%": "max_hp_rate", "max_hp_rate": "max_hp_rate", "vida %": "max_hp_rate", "vida%": "max_hp_rate", "hppercent": "max_hp_rate",
    "health": "max_hp", "hp": "max_hp", "max_hp": "max_hp", "vida": "max_hp", "flathealth": "max_hp", "flathp": "max_hp",
    "speed": "speed", "spd": "speed", "vel": "speed", "velocidade": "speed",
    "maxhp": "max_hp", "maxhealth": "max_hp",
    "critchancepercent": "cri", "critratepercent": "cri", "critdmg": "cri_dmg", "critdamagepercent": "cri_dmg", "cdmgpercent": "cri_dmg",
    "effectrespercent": "res", "effectres": "res", "efrpercent": "res",
    "criticalhitchancepercent": "cri", "criticalhitchance": "cri", "crit": "cri", "cri": "cri", "taxa crítica": "cri", "taxa crítica %": "cri", "taxa critica": "cri", "critchance": "cri", "critrate": "cri", "crit_chance": "cri", "crit_rate": "cri",
    "criticalhitdamagepercent": "cri_dmg", "criticalhitdamage": "cri_dmg", "cdmg": "cri_dmg", "cri_dmg": "cri_dmg", "dano crítico": "cri_dmg", "dano crítico %": "cri_dmg", "dano critico": "cri_dmg", "critdamage": "cri_dmg", "critdmgpercent": "cri_dmg", "crit_damage": "cri_dmg",
    "effectivenesspercent": "acc", "effectiveness": "acc", "eff": "acc", "acc": "acc", "eficácia": "acc", "eficácia %": "acc", "eficacia": "acc", "effpercent": "acc",
    "effectresistancepercent": "res", "effectresistance": "res", "efr": "res", "res": "res", "resistência": "res", "resistência %": "res", "resistencia": "res", "respercent": "res",
}

# Atributo flat -> versão percentual, para nomes escritos com "%" ("Attack %").
_PARA_PERCENTUAL = {"att": "att_rate", "def": "def_rate", "max_hp": "max_hp_rate"}


def normalize_stat_name(st: str) -> str:
    raw = str(st or "").strip().lower()
    s = raw.replace("_", "").replace(" ", "").replace("%", "")
    direto = STAT_NAME_MAP.get(raw)
    if direto:
        return direto
    achado = STAT_NAME_MAP.get(s)
    # O "%" diferencia "Attack %" (percentual) de "Attack" (flat). Só o nome sem
    # o símbolo era consultado, e "Attack %", "Defense %", "Health %" e "HP %"
    # viravam os atributos flat. Nos demais (Crit Dmg %, Effectiveness %...) o
    # atributo já é percentual e o mapa devolve o mesmo nome.
    if achado and "%" in raw:
        return _PARA_PERCENTUAL.get(achado, achado)
    return achado or raw


def _como_numero(valor) -> Optional[float]:
    """float finito, ou None para o que não for número utilizável (None, texto
    solto, NaN, Infinity)."""
    if isinstance(valor, bool):
        return None
    try:
        numero = float(valor)
    except (TypeError, ValueError):
        return None
    return numero if math.isfinite(numero) else None


def _valor_de_atributo(valor, onde: str) -> float:
    """Valor numérico de um atributo de peça. `value: null` (ou NaN, Infinity)
    dava TypeError/NaN no meio da importação; agora é ValueError, que quem
    importa já trata como "arquivo inválido" e a busca trata como peça descartada."""
    numero = _como_numero(valor)
    if numero is None:
        raise ValueError(f"Valor inválido em {onde}: {valor!r}")
    return numero

def normalize_gear_item(raw: dict) -> dict:
    item = dict(raw)
    raw_slot = str(item.get("slot") or item.get("gear") or "").strip().lower()
    slot = SLOT_MAP.get(raw_slot)
    if not slot:
        for s in SLOTS:
            if s.lower() in raw_slot:
                slot = s
                break
    item["slot"] = slot or ""

    raw_set = str(item.get("set") or item.get("setName") or "").strip().lower()
    set_mapped = SET_MAP.get(raw_set)
    if not set_mapped:
        cleaned_set = raw_set.replace("set", "").replace("_", "").strip()
        set_mapped = SET_MAP.get(cleaned_set)
    item["set"] = set_mapped or raw_set

    main = item.get("main_stat") or item.get("mainStat") or item.get("main")
    if isinstance(main, (list, tuple)) and len(main) >= 2:
        item["main_stat"] = {"type": normalize_stat_name(main[0]), "value": _valor_de_atributo(main[1], "atributo principal")}
    elif isinstance(main, dict):
        st_type = main.get("type") or main.get("stat") or main.get("name")
        st_val = main.get("value", 0)
        item["main_stat"] = {"type": normalize_stat_name(st_type), "value": _valor_de_atributo(st_val, "atributo principal")}
    elif item.get("mainStatType") and item.get("mainStatValue") is not None:
        item["main_stat"] = {"type": normalize_stat_name(item["mainStatType"]),
                             "value": _valor_de_atributo(item["mainStatValue"], "atributo principal")}

    raw_subs = item.get("substats") or item.get("subStats") or []
    norm_subs = []
    if isinstance(raw_subs, dict):
        for k, v in raw_subs.items():
            norm_subs.append({"type": normalize_stat_name(k), "value": _valor_de_atributo(v, "subatributo")})
    elif isinstance(raw_subs, list):
        for s in raw_subs:
            if isinstance(s, (list, tuple)) and len(s) >= 2:
                norm_subs.append({"type": normalize_stat_name(s[0]), "value": _valor_de_atributo(s[1], "subatributo")})
            elif isinstance(s, dict):
                st_type = s.get("type") or s.get("stat") or s.get("name")
                norm_subs.append({**s, "type": normalize_stat_name(st_type),
                                  "value": _valor_de_atributo(s.get("value", 0), "subatributo")})
    item["substats"] = norm_subs

    # Campos que o export do Fribbels traz e que o otimizador usa para filtrar:
    # `enhance` é o +15 (diferente de `level`, que é o nível da peça) e `locked`
    # marca o que o jogador travou no jogo para não vender.
    if item.get("enhance") is None:
        item["enhance"] = raw.get("enhance", raw.get("aprimoramento"))
    item["locked"] = bool(raw.get("locked", raw.get("travado", False)))
    item["equipadoPor"] = raw.get("equipadoPor") or raw.get("equippedByName") or raw.get("heroName")
    item["equippedById"] = raw.get("equippedById") or raw.get("ingameEquippedId")
    return item

# ---------------------------------------------------------------------------
# Carregador de Status de Heróis
# ---------------------------------------------------------------------------
_HERODATA_CACHE = None
_HERODATA_MTIME = 0.0

def get_herodata() -> dict:
    """Relê do disco só quando o mtime muda.

    O `cache/herodata.json` se renova sozinho (TTL de 24h no e7_api), e o
    cache antigo era preenchido uma vez e nunca mais: o otimizador seguia
    calculando com a ficha velha até alguém reiniciar o painel. Mesmo padrão
    do `e7_overrides.carregar()` — o mtime evita pagar o parse do JSON (é um
    arquivo grande) quando nada mudou.
    """
    global _HERODATA_CACHE, _HERODATA_MTIME

    arquivo = e7_api.HERO_CACHE_FILE
    try:
        mtime = arquivo.stat().st_mtime
    except OSError:
        # Arquivo ainda não baixado, ou sumiu no meio da troca atômica.
        return {}
    if _HERODATA_CACHE is not None and mtime == _HERODATA_MTIME:
        return _HERODATA_CACHE

    try:
        with open(arquivo, "r", encoding="utf-8") as f:
            conteudo = json.load(f)
        _HERODATA_CACHE = conteudo.get("data", conteudo)
        _HERODATA_MTIME = mtime
        return _HERODATA_CACHE
    except Exception:
        # Leitura falhou (JSON pela metade durante a atualização, por ex.):
        # o carimbo NÃO é atualizado, então a próxima chamada tenta de novo.
        return {}

def get_hero_base_stats(hero_name: str) -> Optional[dict]:
    """Retorna os status de despertar total nv. 60 de um herói."""
    data = get_herodata()
    hero = data.get(hero_name)
    if not hero:
        for k, v in data.items():
            if k.lower() == hero_name.lower() or v.get("name", "").lower() == hero_name.lower():
                hero = v
                break
    if not hero:
        return None
    
    calc = hero.get("calculatedStatus", {}).get("lv60SixStarFullyAwakened", {})
    if not calc:
        return None
    
    return {
        "name": hero.get("name", hero_name),
        "code": hero.get("code", ""),
        "role": hero.get("role", ""),
        "attribute": hero.get("attribute", ""),
        "rarity": hero.get("rarity", 5),
        "atk": calc.get("atk", 1000),
        "hp": calc.get("hp", 5000),
        "def": calc.get("def", 600),
        "spd": calc.get("spd", 100),
        "chc": round(calc.get("chc", 0.15) * 100, 1),
        "chd": round(calc.get("chd", 1.50) * 100, 1),
        "eff": round(calc.get("eff", 0.0) * 100, 1),
        "efr": round(calc.get("efr", 0.0) * 100, 1),
        "dac": round(calc.get("dac", 0.0) * 100, 1),
        "zodiac": hero.get("zodiac", ""),
    }

# ---------------------------------------------------------------------------
# Cálculo de Atributos com Equipamentos
# ---------------------------------------------------------------------------
# Ordem canônica dos atributos no vetor acumulador de cada peça. É a mesma ideia
# do `buildStatAccumulatorArr` do Fribbels: a peça é reduzida uma única vez a um
# vetor de contribuições, e a combinação de 6 peças vira uma soma de 6 vetores.
ORDEM_STATS = ("atk", "hp", "def", "spd", "chc", "chd", "eff", "efr")
_IDX = {nome: i for i, nome in enumerate(ORDEM_STATS)}

# Atributo da peça -> (posição no vetor, é porcentagem do status base?)
_CONTRIBUICAO = {
    "att":         ("atk", False), "att_rate":    ("atk", True),
    "max_hp":      ("hp",  False), "max_hp_rate": ("hp",  True),
    "def":         ("def", False), "def_rate":    ("def", True),
    "speed":       ("spd", False),
    "cri":         ("chc", False), "cri_dmg":     ("chd", False),
    "acc":         ("eff", False), "res":         ("efr", False),
}


def acumular_peca(base_stats: dict, item: dict) -> List[float]:
    """Reduz uma peça a um vetor de contribuições, na ordem de ORDEM_STATS.

    As porcentagens já saem convertidas em valor cheio contra o status BASE do
    herói — nunca contra o status dele com equipamento. É por isso que a ordem
    em que as peças entram não muda o resultado, e é o que permite somar seis
    vetores no laço interno em vez de refazer a conta toda vez.
    """
    acc = [0.0] * len(ORDEM_STATS)
    if not item:
        return acc

    partes = []
    main = item.get("main_stat") or item.get("mainStat") or {}
    if main:
        partes.append((main.get("type", ""), main.get("value", 0)))
    for sub in (item.get("substats") or []):
        partes.append((sub.get("type", ""), sub.get("value", 0)))

    for tipo, valor in partes:
        destino = _CONTRIBUICAO.get(tipo)
        if not destino:
            continue
        alvo, e_porcentagem = destino
        try:
            v = float(valor)
        except (TypeError, ValueError):
            continue
        if e_porcentagem:
            acc[_IDX[alvo]] += v / 100.0 * float(base_stats[alvo])
        else:
            acc[_IDX[alvo]] += v
    return acc


def aplicar_conjuntos(base_stats: dict, set_counts: Dict[str, int]) -> Tuple[List[float], float, float, List[str]]:
    """Converte a contagem de conjuntos em bônus, multiplicador de dano e nomes."""
    bonus = [0.0] * len(ORDEM_STATS)
    dano_pct = 0.0
    penetracao = False
    ativos: List[str] = []

    for _, chave, nome, pecas, pct_base, flat, dano in CONJUNTOS:
        quantidade = set_counts.get(chave, 0)
        vezes = quantidade // pecas
        if vezes <= 0:
            continue
        ativos.extend([nome] * vezes)
        for alvo, fracao in pct_base.items():
            bonus[_IDX[alvo]] += fracao * float(base_stats[alvo]) * vezes
        for alvo, valor in flat.items():
            bonus[_IDX[alvo]] += valor * vezes
        dano_pct += dano * vezes
        if chave == "set_penetrate":
            penetracao = True

    return bonus, dano_pct, penetracao, ativos


def multiplicador_penetracao() -> float:
    """Ganho de dano do conjunto de Penetração contra a defesa-alvo assumida."""
    d = DEFESA_ALVO_PENETRACAO
    return (d / 300.0 + 1.0) / (0.00283333 * d + 1.0)


def calcular_metricas(atk: float, hp: float, defesa: float, spd: float,
                      chc: float, chd: float, eff: float, efr: float,
                      dano_pct: float = 0.0, penetracao: bool = False) -> dict:
    """Métricas derivadas, com as fórmulas do StatCalculator do Fribbels.

    São elas que fazem o otimizador servir para decidir de verdade: comparar
    duas builds por "Ataque" não diz nada quando uma tem mais crítico e a outra
    mais velocidade. `dmgps` (dano por velocidade) e `ehp` (vida efetiva) dizem.
    """
    # StatCalculator conserva ATK/HP/DEF e CR durante a conta; os demais
    # atributos são inteiros antes das métricas. Métricas por velocidade usam
    # EHP/DMG/MCD já truncados, exatamente como a referência.
    spd, chd, eff, efr = map(math.floor, (spd, chd, eff, efr))
    taxa_crit = min(chc, 100.0) / 100.0
    dano_crit = min(chd, 350.0) / 100.0
    mult_pen = multiplicador_penetracao() if penetracao else 1.0
    mult_dano = 1.0 + dano_pct
    spd_k = spd / 1000.0

    ehp = hp * (defesa / 300.0 + 1.0)
    dmg = ((taxa_crit * atk * dano_crit) + (1 - taxa_crit) * atk) * mult_pen * mult_dano
    mcdmg = atk * dano_crit * mult_pen * mult_dano

    cp = ((atk * 1.6 + atk * 1.6 * taxa_crit * dano_crit) * (1.0 + (spd - 45.0) * 0.02)
          + hp + defesa * 9.3) * (1.0 + (efr / 100.0 + eff / 100.0) / 4.0)

    return {
        "cp": int(cp),
        "ehp": int(ehp),
        "hpps": int(hp * spd_k),
        "ehpps": int(int(ehp) * spd_k),
        "dmg": int(dmg),
        "dmgps": int(int(dmg) * spd_k),
        "mcdmg": int(mcdmg),
        "mcdmgps": int(int(mcdmg) * spd_k),
        "dmgh": int((dano_crit * hp) / 10.0 * mult_pen * mult_dano),
        "dmgd": int((dano_crit * defesa) * mult_pen * mult_dano),
    }


BONUS_CAMPOS = tuple(META_PARA_STATS) + ("atk_pct", "hp_pct", "def_pct",
                                       "atk_final_pct", "hp_final_pct", "def_final_pct")


def vetores_bonus(base_stats, bonus=None):
    """Bônus flat/percentual sobre a base; multiplicadores finais após gear/sets."""
    bonus = bonus or {}
    aditivo = [float(bonus.get(s) or 0) for s in ORDEM_STATS]
    multiplicador = [1.0] * len(ORDEM_STATS)
    for s in ("atk", "hp", "def"):
        aditivo[_IDX[s]] += float(base_stats[s]) * float(bonus.get(s + "_pct") or 0) / 100
        multiplicador[_IDX[s]] += float(bonus.get(s + "_final_pct") or 0) / 100
    return aditivo, multiplicador


def calculate_build_stats(base_stats: dict, items: List[dict], heroi_bonus: Optional[dict] = None) -> dict:
    """Status finais de um herói com 6 peças, mais as métricas derivadas.

    `heroi_bonus` traz Impressão de Memória, Equipamento Exclusivo e artefato,
    que vêm no arquivo do Fribbels já consolidados em valor cheio. Como no
    `StatCalculator` deles, esse bônus entra por FORA da conta de porcentagem do
    equipamento: a % do gear sempre incide sobre o status base puro do catálogo.
    """
    heroi_bonus = heroi_bonus or {}

    set_counts: Dict[str, int] = {}
    total = [0.0] * len(ORDEM_STATS)
    for it in items:
        if not it:
            continue
        chave = it.get("set")
        if chave:
            set_counts[chave] = set_counts.get(chave, 0) + 1
        vetor = acumular_peca(base_stats, it)
        for i, v in enumerate(vetor):
            total[i] += v

    bonus_set, dano_pct, penetracao, ativos = aplicar_conjuntos(base_stats, set_counts)

    aditivo, multiplicador = vetores_bonus(base_stats, heroi_bonus)
    valores = {}
    for nome in ORDEM_STATS:
        i = _IDX[nome]
        valores[nome] = (float(base_stats[nome]) + total[i] + bonus_set[i] + aditivo[i]) * multiplicador[i]

    final_atk = math.floor(valores["atk"] + 1e-8)
    final_hp = math.floor(valores["hp"] + 1e-8)
    final_def = math.floor(valores["def"] + 1e-8)
    final_spd = math.floor(valores["spd"] + 1e-8)
    # Sem teto aqui, de propósito: o Fribbels guarda o crítico cru (a Cermia do
    # arquivo de teste deles aparece com 102% de taxa) e só aplica os limites de
    # 100% / 350% dentro da conta de dano, onde eles realmente valem.
    final_chc = math.floor(valores["chc"] + 1e-8)
    final_chd = math.floor(valores["chd"] + 1e-8)
    final_eff = math.floor(valores["eff"] + 1e-8)
    final_efr = math.floor(valores["efr"] + 1e-8)

    resultado = {
        "atk": final_atk,
        "def": final_def,
        "hp": final_hp,
        "spd": final_spd,
        "chc": final_chc,
        "chd": final_chd,
        "eff": final_eff,
        "efr": final_efr,
        "active_sets": ativos,
        "set_counts": set_counts,
    }
    resultado.update(calcular_metricas(valores["atk"], valores["hp"], valores["def"], final_spd,
                                       valores["chc"], final_chd, final_eff, final_efr,
                                       dano_pct, penetracao))
    return resultado


# ---------------------------------------------------------------------------
# Avaliação de Distância da Meta (Fitness Score)
# ---------------------------------------------------------------------------
# Teto do desconto que sobrar de um atributo pode dar no score. Segura a sobra
# no papel de desempate: errar a meta de Velocidade por 1 já custa 4 pontos.
BONUS_MAXIMO_POR_SOBRA = 2.0

# Quanto cada ponto que falta de um atributo custa no score.
PESOS_META = {
    "spd": 4.0,
    "chc": 2.0,
    "chd": 1.2,
    "atk": 0.05,
    "hp": 0.02,
    "def": 0.15,
    "eff": 1.0,
    "efr": 1.0,
}

# Meta digitada -> atributo de peça que a gema de modificação reforça.
GEMA_PARA_META = {
    "atk": "att_rate", "hp": "max_hp_rate", "def": "def_rate", "spd": "speed",
    "chc": "cri", "chd": "cri_dmg", "eff": "acc", "efr": "res",
}


def calculate_target_score(current: dict, targets: dict) -> Tuple[float, Dict[str, float]]:
    diffs = {}
    penalidade = 0.0

    pesos = PESOS_META

    for stat, target_val in targets.items():
        if target_val is None or target_val <= 0:
            continue
        curr_val = current.get(stat, 0)
        gap = target_val - curr_val
        diffs[stat] = gap
        if gap > 0:
            penalidade += gap * pesos.get(stat, 1.0)
        else:
            # A sobra é desempate entre builds que já bateram a meta, não um
            # prêmio. Antes ela valia 0,05 por ponto para qualquer atributo, e
            # como Vida e Ataque se contam aos milhares enquanto Velocidade se
            # conta às dezenas, sobrar 5000 de Vida rendia -250 de score: a
            # build gorda e lenta passava na frente da que bateu a Velocidade
            # pedida. Agora a sobra usa o peso do próprio atributo e tem teto.
            sobra = abs(gap) * pesos.get(stat, 1.0) * 0.10
            penalidade -= min(sobra, BONUS_MAXIMO_POR_SOBRA)

    return penalidade, diffs

# ---------------------------------------------------------------------------
# Sugestão de Gemas de Modificação (Mod Stones)
# ---------------------------------------------------------------------------
def suggest_mod_stone(items: List[dict], base_stats: dict, targets: dict,
                      heroi_bonus: Optional[dict] = None) -> Optional[dict]:
    curr_stats = calculate_build_stats(base_stats, items, heroi_bonus)
    _, initial_diffs = calculate_target_score(curr_stats, targets)

    stats_faltando = [(s, diff) for s, diff in initial_diffs.items() if diff > 0]
    if not stats_faltando:
        return None

    # A gema é uma só, então vence a meta em que ela mais reduz o score: quanto
    # do que falta ela fecha (limitado pelo próprio déficit), vezes o peso do
    # atributo. Ordenar pelo déficit cru comparava pontos de escalas diferentes:
    # faltar 3000 de Vida "vencia" faltar 10 de Velocidade, e a gema ia para
    # +8% Vida (~400) em vez de +4 Velocidade.
    _, multiplicador = vetores_bonus(base_stats, heroi_bonus)

    def ganho_da_gema(meta: str, falta: float) -> float:
        gema = GEMA_PARA_META.get(meta)
        maximo = MOD_GEM_MAX_VALUES.get(gema, 0.0)
        if meta in ("atk", "hp", "def"):
            maximo = maximo / 100.0 * float(base_stats[meta]) * multiplicador[_IDX[meta]]
        return min(falta, maximo) * PESOS_META.get(meta, 1.0)

    stats_faltando.sort(key=lambda x: ganho_da_gema(*x), reverse=True)
    wanted_stat, gap = stats_faltando[0]

    gem_target_type = GEMA_PARA_META.get(wanted_stat, wanted_stat)

    max_gain = MOD_GEM_MAX_VALUES.get(gem_target_type, 0.0)
    if max_gain <= 0:
        return None

    candidatos = []
    descartaveis_candidatos = ["res", "acc", "def", "max_hp", "att"]
    if "efr" in targets and targets["efr"] > 50:
        if "res" in descartaveis_candidatos: descartaveis_candidatos.remove("res")
    if "eff" in targets and targets["eff"] > 50:
        if "acc" in descartaveis_candidatos: descartaveis_candidatos.remove("acc")

    for i, it in enumerate(items):
        if not it:
            continue
        substats = it.get("substats") or []
        sub_types_in_item = {s.get("type") for s in substats}
        
        if gem_target_type in sub_types_in_item:
            continue

        for sub in substats:
            st = sub.get("type", "")
            val = sub.get("value", 0)
            if st in descartaveis_candidatos or val <= 6.0:
                candidatos.append({
                    "item_index": i,
                    "slot": it.get("slot", SLOTS[i]),
                    "item_name": it.get("name", f"Item #{it.get('id', i+1)}"),
                    "item_level": it.get("level", 90),
                    "original_sub": sub,
                    "target_gem": gem_target_type,
                    "gem_gain": max_gain,
                })

    if not candidatos:
        return None

    # Sacrifica o atributo que menos custa: medido em rolls (para não comparar
    # "300 de Vida Flat" com "6 de Velocidade" na escala crua) e dobrado quando
    # o atributo alimenta alguma meta que o jogador pediu.
    def custo_do_sacrificio(cand):
        sub = cand["original_sub"]
        st = sub.get("type", "")
        referencia = ROLL_REFERENCIA.get(st, 1.0)
        try:
            rolls = float(sub.get("value", 0)) / referencia
        except (TypeError, ValueError):
            rolls = 0.0
        alimenta_meta = any(
            st in META_PARA_STATS.get(meta, ()) and (targets.get(meta) or 0) > 0
            for meta in targets
        )
        return rolls * (2.0 if alimenta_meta else 1.0)

    candidatos.sort(key=custo_do_sacrificio)
    melhor = candidatos[0]
    sub_orig = melhor["original_sub"]
    orig_label = formatar_stat(sub_orig.get("type", ""), float(sub_orig.get("value", 0) or 0))
    novo_label = "+" + formatar_stat(melhor["target_gem"], melhor["gem_gain"])

    return {
        "slot": melhor["slot"],
        "item_name": melhor["item_name"],
        "substat_original": orig_label,
        "substat_sugerido": novo_label,
        "grau_gema": "Gema de Modificação Maior (Nível 90)",
        "motivo": f"Aumenta {STAT_TRANSLATIONS.get(gem_target_type, gem_target_type)} para atingir sua meta.",
    }

# ---------------------------------------------------------------------------
# Poda: escolha das peças candidatas de cada slot
# ---------------------------------------------------------------------------
def montar_pesos_poda(targets: dict) -> Dict[str, float]:
    """Peso de cada atributo de peça na hora de escolher quem entra na simulação.

    Atributo que alimenta uma meta do jogador vale cheio; o resto fica num piso
    baixo, para ainda desempatar sem sequestrar a escolha. Sem isso a poda era
    fixa em velocidade/crítico e um jogador montando Eficácia ou tanque perdia
    justamente as peças de que precisava.
    """
    pesos = {st: 0.15 for st in ROLL_REFERENCIA}
    for meta, valor in (targets or {}).items():
        try:
            if not valor or float(valor) <= 0:
                continue
        except (TypeError, ValueError):
            continue
        for st in META_PARA_STATS.get(meta, ()):
            pesos[st] = 1.0
    if all(peso <= 0.15 for peso in pesos.values()):
        # Jogador não pediu nada: cai no perfil ofensivo, que era o antigo padrão.
        for st in ("speed", "cri", "cri_dmg", "att_rate"):
            pesos[st] = 1.0
    return pesos


def pontuar_item(item: dict, pesos: Dict[str, float]) -> float:
    """Quanto uma peça entrega das metas do jogador, medido em rolls.

    Cada atributo é dividido pelo seu roll máximo antes de somar, senão flat e
    percentual entram na mesma conta em escalas diferentes: com a soma crua,
    "350 de Vida Flat" pontuava 105 e "19 de Velocidade" pontuava 38, então a
    peça ruim sobrevivia à poda e a boa era descartada antes de ser simulada.
    O atributo principal também conta — é ele que separa uma bota de Velocidade
    de uma bota de Vida %.
    """
    score = 0.0
    main = item.get("main_stat") or item.get("mainStat") or {}
    partes = [(main.get("type", ""), main.get("value", 0))]
    partes += [(sub.get("type", ""), sub.get("value", 0)) for sub in (item.get("substats") or [])]

    for st, val in partes:
        referencia = ROLL_REFERENCIA.get(st)
        if not referencia:
            continue
        try:
            valor = float(val)
        except (TypeError, ValueError):
            continue
        score += (valor / referencia) * pesos.get(st, 0.15)
    return score


# ---------------------------------------------------------------------------
# Otimizador Combinatório com Poda Inteligente
# ---------------------------------------------------------------------------
def run_optimizer(
    hero_name: str,
    inventory: List[dict],
    targets: dict,
    allowed_sets: Optional[List[str]] = None,
    use_mod_stones: bool = True,
    max_results: int = 5,
    heroi_bonus: Optional[dict] = None,
) -> dict:
    base_stats = get_hero_base_stats(hero_name)
    if not base_stats:
        return {"erro": f"Herói '{hero_name}' não encontrado no catálogo oficial."}

    por_slot: Dict[str, List[dict]] = {s: [] for s in SLOTS}
    for raw_item in inventory:
        item = normalize_gear_item(raw_item)
        slot = item.get("slot")
        if slot in por_slot:
            if allowed_sets and item.get("set") not in allowed_sets:
                continue
            por_slot[slot].append(item)

    slots_vazios = [s for s, lista in por_slot.items() if not lista]
    if slots_vazios:
        return {
            "erro": f"Faltam equipamentos no seu inventário para os slots: {', '.join(slots_vazios)}. Adicione ou importe mais itens."
        }

    MAX_PER_SLOT = 8
    pesos_poda = montar_pesos_poda(targets)
    for slot in SLOTS:
        por_slot[slot].sort(key=lambda it: pontuar_item(it, pesos_poda), reverse=True)
        por_slot[slot] = por_slot[slot][:MAX_PER_SLOT]

    w_list = por_slot["Weapon"]
    h_list = por_slot["Helm"]
    a_list = por_slot["Armor"]
    n_list = por_slot["Necklace"]
    r_list = por_slot["Ring"]
    b_list = por_slot["Boot"]

    def combinacoes():
        for w in w_list:
            for h in h_list:
                for a in a_list:
                    for n in n_list:
                        for r in r_list:
                            for b in b_list:
                                candidate_items = [w, h, a, n, r, b]
                                stats = calculate_build_stats(base_stats, candidate_items, heroi_bonus)
                                penalidade, diffs = calculate_target_score(stats, targets)

                                yield {
                                    "score": penalidade,
                                    "stats": stats,
                                    "items": candidate_items,
                                    "diffs": diffs,
                                }

    # Só as `max_results` melhores ficam na memória. Antes as 8^6 combinações
    # (262 mil, cada uma com seus dicionários) iam todas para uma lista que era
    # ordenada para se aproveitar cinco: ~470 MB por pedido, numa rota aberta a
    # quem não tem login. O `nsmallest` dá a mesma ordem da ordenação antiga,
    # inclusive no empate (fica na frente a combinação gerada primeiro).
    top_builds = heapq.nsmallest(max(0, max_results), combinacoes(), key=lambda x: x["score"])

    resultados = []
    for rank, b in enumerate(top_builds, 1):
        items = b["items"]
        stats = b["stats"]
        mod_rec = None
        if use_mod_stones:
            mod_rec = suggest_mod_stone(items, base_stats, targets, heroi_bonus)

        resultados.append({
            "rank": rank,
            "score": round(b["score"], 1),
            "stats": stats,
            "mod_suggestion": mod_rec,
            "items": [
                {
                    "id": it.get("id"),
                    "name": it.get("name", it.get("slot")),
                    "slot": it.get("slot"),
                    "set": it.get("set"),
                    "setName": SET_BONUSES.get(it.get("set", ""), {}).get("name", it.get("set")),
                    "level": it.get("level", 90),
                    "grade": it.get("grade", "Epic"),
                    "mainStat": it.get("main_stat") or it.get("mainStat"),
                    "substats": it.get("substats") or [],
                }
                for it in items
            ],
        })

    return {
        "heroi": base_stats["name"],
        "base_stats": base_stats,
        "metas": targets,
        "heroi_bonus": heroi_bonus or None,
        "builds": resultados,
    }

# ---------------------------------------------------------------------------
# Gerador de Inventário de Demonstração (Para teste imediato)
# ---------------------------------------------------------------------------
def get_sample_inventory() -> List[dict]:
    return [
        {
            "id": "wp_01",
            "name": "Espada da Tempestade",
            "slot": "Weapon",
            "set": "set_speed",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "att", "value": 525},
            "substats": [
                {"type": "speed", "value": 16},
                {"type": "cri", "value": 8},
                {"type": "cri_dmg", "value": 14},
                {"type": "res", "value": 6},
            ],
        },
        {
            "id": "wp_02",
            "name": "Lâmina do Dragão",
            "slot": "Weapon",
            "set": "set_cri",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "att", "value": 525},
            "substats": [
                {"type": "att_rate", "value": 18},
                {"type": "cri", "value": 9},
                {"type": "cri_dmg", "value": 17},
                {"type": "speed", "value": 11},
            ],
        },
        {
            "id": "hl_01",
            "name": "Elmo da Rapidez Estelar",
            "slot": "Helm",
            "set": "set_speed",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "max_hp", "value": 2800},
            "substats": [
                {"type": "speed", "value": 17},
                {"type": "cri", "value": 7},
                {"type": "att_rate", "value": 12},
                {"type": "def_rate", "value": 8},
            ],
        },
        {
            "id": "hl_02",
            "name": "Máscara da Destruição",
            "slot": "Helm",
            "set": "set_cri",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "max_hp", "value": 2800},
            "substats": [
                {"type": "cri_dmg", "value": 21},
                {"type": "cri", "value": 8},
                {"type": "att_rate", "value": 14},
                {"type": "speed", "value": 9},
            ],
        },
        {
            "id": "ar_01",
            "name": "Cota do Vento Noturno",
            "slot": "Armor",
            "set": "set_speed",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "def", "value": 310},
            "substats": [
                {"type": "speed", "value": 15},
                {"type": "cri", "value": 10},
                {"type": "cri_dmg", "value": 12},
                {"type": "max_hp_rate", "value": 9},
            ],
        },
        {
            "id": "ar_02",
            "name": "Armadura de Fogo Sagrado",
            "slot": "Armor",
            "set": "set_penetrate",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "def", "value": 310},
            "substats": [
                {"type": "cri_dmg", "value": 18},
                {"type": "cri", "value": 9},
                {"type": "speed", "value": 12},
                {"type": "res", "value": 7},
            ],
        },
        {
            "id": "nk_01",
            "name": "Amuleto do Carrasco Estelar",
            "slot": "Necklace",
            "set": "set_speed",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "cri_dmg", "value": 70},
            "substats": [
                {"type": "speed", "value": 14},
                {"type": "cri", "value": 9},
                {"type": "att_rate", "value": 15},
                {"type": "def", "value": 32},
            ],
        },
        {
            "id": "nk_02",
            "name": "Pingente de Taxa Letal",
            "slot": "Necklace",
            "set": "set_cri",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "cri", "value": 60},
            "substats": [
                {"type": "speed", "value": 11},
                {"type": "cri_dmg", "value": 16},
                {"type": "att_rate", "value": 16},
                {"type": "max_hp_rate", "value": 8},
            ],
        },
        {
            "id": "rg_01",
            "name": "Selo do Poder Cósmico",
            "slot": "Ring",
            "set": "set_speed",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "att_rate", "value": 65},
            "substats": [
                {"type": "speed", "value": 15},
                {"type": "cri", "value": 8},
                {"type": "cri_dmg", "value": 14},
                {"type": "acc", "value": 6},
            ],
        },
        {
            "id": "rg_02",
            "name": "Anel da Perfuração Dracônica",
            "slot": "Ring",
            "set": "set_penetrate",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "att_rate", "value": 65},
            "substats": [
                {"type": "speed", "value": 13},
                {"type": "cri_dmg", "value": 16},
                {"type": "cri", "value": 7},
                {"type": "max_hp_rate", "value": 10},
            ],
        },
        {
            "id": "bt_01",
            "name": "Botas do Relâmpago",
            "slot": "Boot",
            "set": "set_speed",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "speed", "value": 45},
            "substats": [
                {"type": "att_rate", "value": 16},
                {"type": "cri", "value": 8},
                {"type": "cri_dmg", "value": 15},
                {"type": "res", "value": 7},
            ],
        },
        {
            "id": "bt_02",
            "name": "Grevas de Combate",
            "slot": "Boot",
            "set": "set_penetrate",
            "level": 90,
            "grade": "Epic",
            "main_stat": {"type": "speed", "value": 45},
            "substats": [
                {"type": "att_rate", "value": 19},
                {"type": "cri", "value": 9},
                {"type": "cri_dmg", "value": 14},
                {"type": "max_hp_rate", "value": 8},
            ],
        },
    ]


# ---------------------------------------------------------------------------
# Busca combinatória — o modelo do Fribbels
# ---------------------------------------------------------------------------
# A busca aplica mínimos/máximos e ordena por uma métrica escolhida, como no
# Fribbels. O motor em e7_optimizer_search confirma o top-K usando limites
# conservadores: não precisa enumerar ramos incapazes de melhorar o resultado.
#
# O numpy NÃO é importado aqui em cima de propósito: ele custa ~0,38s no
# startup do painel e só a aba do Otimizador precisa dele — a maioria dos
# visitantes nunca abre essa aba. Neste módulo há um único ponto que usa numpy
# (`_bonus_extremos_de_conjunto`), e ele importa na hora; o resto do motor mora
# em e7_optimizer_search, que também só é importado quando a busca roda
# (`buscar_builds`, lá embaixo). As anotações continuam escrevendo `np.ndarray`
# porque o `from __future__ import annotations` do topo deixa tudo como texto,
# sem avaliar nome nenhum em tempo de import.

METRICAS = ("cp", "ehp", "hpps", "ehpps", "dmg", "dmgps", "mcdmg", "mcdmgps", "dmgh", "dmgd")
CAMPOS_ORDENAVEIS = ORDEM_STATS + METRICAS

ROTULOS_METRICAS = {
    "cp": "Poder de Combate",
    "ehp": "Vida Efetiva",
    "hpps": "Vida por Velocidade",
    "ehpps": "Vida Efetiva por Velocidade",
    "dmg": "Dano Médio",
    "dmgps": "Dano por Velocidade",
    "mcdmg": "Dano Crítico Máximo",
    "mcdmgps": "Dano Crítico por Velocidade",
    "dmgh": "Dano Escalado em Vida",
    "dmgd": "Dano Escalado em Defesa",
}

# Referência de tamanho para a interface. O motor atual usa limites do top-K
# e pode concluir espaços maiores sem enumerar cada combinação.
LIMITE_COMBINACOES = 150_000_000

# Teto de tempo da varredura. A poda por prefixo (branch and bound) torna
# possível atacar um espaço grande sem varrer tudo, mas "possível" não é
# "rápido": há filtro que corta pouco e deixa a árvore enorme. Vencido o prazo,
# a busca para e a resposta DIZ que está incompleta — devolver o topo de uma
# varredura truncada como se fosse o melhor do inventário seria mentira.
SEGUNDOS_MAXIMOS_DE_BUSCA = 12.0

# Atributo principal que cada slot pode ter. Arma, Elmo e Armadura são fixos no
# jogo; os três acessórios é que variam, e é neles que o filtro rende.
MAIN_POSSIVEL = {
    "Weapon": ("att",),
    "Helm": ("max_hp",),
    "Armor": ("def",),
    "Necklace": ("max_hp", "max_hp_rate", "def", "def_rate", "att", "att_rate", "cri", "cri_dmg"),
    "Ring": ("max_hp", "max_hp_rate", "def", "def_rate", "att", "att_rate", "acc", "res"),
    "Boot": ("max_hp", "max_hp_rate", "def", "def_rate", "att", "att_rate", "speed"),
}


def _normalizar_filtros(filtros: Optional[dict]) -> Dict[str, Tuple[float, float]]:
    """Aceita {"spd": 250} (só mínimo) ou {"spd": {"min": 250, "max": 280}}."""
    saida: Dict[str, Tuple[float, float]] = {}
    for campo, valor in (filtros or {}).items():
        if campo not in CAMPOS_ORDENAVEIS:
            continue
        minimo, maximo = None, None
        if isinstance(valor, dict):
            minimo = valor.get("min", valor.get("minimo"))
            maximo = valor.get("max", valor.get("maximo"))
        else:
            minimo = valor
        try:
            minimo = float(minimo) if minimo not in (None, "") else float("-inf")
        except (TypeError, ValueError):
            minimo = float("-inf")
        try:
            maximo = float(maximo) if maximo not in (None, "") else float("inf")
        except (TypeError, ValueError):
            maximo = float("inf")
        if minimo == float("-inf") and maximo == float("inf"):
            continue
        saida[campo] = (minimo, maximo)
    return saida


def _preparar_pools(base_stats: dict, inventario: List[dict], *,
                    conjuntos_exigidos: Optional[List[str]],
                    conjuntos_excluidos: Optional[List[str]],
                    mains_por_slot: Optional[Dict[str, List[str]]],
                    itens_excluidos: Optional[List[str]],
                    incluir_travados: bool,
                    apenas_nivel_maximo: bool = False) -> Tuple[Dict[str, List[dict]], Dict[str, list]]:
    """Aplica os filtros de candidato e devolve as peças elegíveis por slot."""
    excluidos = set(itens_excluidos or [])
    exigidos = [s for s in (conjuntos_exigidos or []) if s in SET_INDICE]
    banidos = {s for s in (conjuntos_excluidos or []) if s in SET_INDICE}

    # Quando os conjuntos exigidos já ocupam as 6 peças, nenhuma peça de outro
    # conjunto pode entrar na build. Esse corte é exato, sem ranquear peças.
    pecas_exigidas = sum(SET_PECAS[s] for s in exigidos)
    fecha_a_build = pecas_exigidas >= len(SLOTS)

    # Conjunto exigido que NÃO fecha a build ainda corta candidato: uma peça de
    # conjunto banido está fora, e o resto continua elegível porque as peças
    # sobrando podem ser de qualquer conjunto.

    pools: Dict[str, List[dict]] = {s: [] for s in SLOTS}
    descartes: Dict[str, list] = {"conjunto": 0, "atributo_principal": 0, "travado": 0,
                                 "excluido": 0, "nao_maximizado": 0, "invalido": 0}

    for cru in inventario:
        try:
            item = normalize_gear_item(cru)
        except ValueError:
            descartes["invalido"] += 1
            continue
        slot = item.get("slot")
        if slot not in pools:
            continue
        if item.get("id") is not None and str(item.get("id")) in excluidos:
            descartes["excluido"] += 1
            continue
        if item.get("locked") and not incluir_travados:
            descartes["travado"] += 1
            continue

        # Só peças prontas: nível 85+ e +15. É o `inputOnlyMaxedGear` deles, e
        # junto com o filtro de atributo principal é o que mais corta candidato.
        if apenas_nivel_maximo:
            # "90"/"15" em texto (JSON escrito à mão, CSV) também vale; o que não
            # for número é peça não confirmada como pronta, e sai.
            nivel = _como_numero(item.get("level")) or 0
            aprimoramento = _como_numero(item.get("enhance"))
            if nivel < 85 or aprimoramento != 15:
                descartes["nao_maximizado"] += 1
                continue

        chave_set = item.get("set")
        if chave_set in banidos or (fecha_a_build and chave_set not in exigidos):
            descartes["conjunto"] += 1
            continue

        permitidos = (mains_por_slot or {}).get(slot)
        if permitidos:
            tipo_main = (item.get("main_stat") or {}).get("type")
            if tipo_main not in permitidos:
                descartes["atributo_principal"] += 1
                continue

        pools[slot].append(item)

    return pools, descartes


def _bonus_extremos_de_conjunto(base_stats: dict) -> Tuple[np.ndarray, np.ndarray]:
    """Maior e menor bônus de conjunto que uma build de 6 peças pode ter, por atributo.

    Serve de folga na poda: como não se sabe ainda qual composição de conjunto a
    build vai ter, assume-se a mais generosa possível para o mínimo e a mais
    avara para o máximo. O limite fica frouxo de propósito — poda só pode
    descartar peça que NÃO cabe em build nenhuma que passe.

    O menor costuma ser zero, com uma exceção que importa: Torrente tira 10% da
    Vida base por par, então três pares tiram 30%.
    """
    # Único uso de numpy no módulo, e quem chama é o motor de busca (que já
    # carregou numpy por conta própria). Importar aqui tira ~0,38s do startup
    # do painel sem custo real: a partir da segunda chamada isso é só uma
    # consulta ao sys.modules.
    import numpy as np

    maior = np.zeros(len(ORDEM_STATS), dtype=np.float64)
    menor = np.zeros(len(ORDEM_STATS), dtype=np.float64)

    for _, _chave, _nome, pecas, pct_base, flat, _dano in CONJUNTOS:
        vezes = len(SLOTS) // pecas
        for alvo, fracao in pct_base.items():
            valor = fracao * float(base_stats[alvo]) * vezes
            i = _IDX[alvo]
            maior[i] = max(maior[i], valor)
            menor[i] = min(menor[i], valor)
        for alvo, bruto in flat.items():
            valor = bruto * vezes
            i = _IDX[alvo]
            maior[i] = max(maior[i], valor)
            menor[i] = min(menor[i], valor)

    return maior, menor


def _filtros_para_saida(limites: Dict[str, Tuple[float, float]]) -> dict:
    """Ponta aberta vai como null: `jsonify` escreve `Infinity`, que é JSON
    inválido e o `JSON.parse` do navegador recusa."""
    return {
        c: {"min": mi if math.isfinite(mi) else None,
            "max": ma if math.isfinite(ma) else None}
        for c, (mi, ma) in limites.items()
    }


def build_equipada(base_stats: dict, inventario: List[dict],
                   pecas_atuais: Optional[List[str]] = None,
                   heroi_bonus: Optional[dict] = None) -> Optional[dict]:
    """A build que o herói já usa, para servir de linha de comparação.

    É a linha fixada no topo da grade do Fribbels (`setPinnedHero`), e é ela que
    dá sentido ao resultado: sem saber o que o herói tem hoje, "3.100 de Dano
    por Velocidade" não diz se vale a pena trocar as seis peças.

    As peças vêm por id (`pecas_atuais`) ou, na falta disso, do campo
    `equipadoPor` que o export do Fribbels traz em cada peça. A busca do
    inventário é feita ANTES dos filtros de propósito: o que está equipado
    costuma ser justamente o que os filtros descartam (peça travada, por
    exemplo), e mesmo assim é o que precisa aparecer na comparação.
    """
    alvo = {str(x) for x in (pecas_atuais or [])}
    nome_heroi = str(base_stats.get("name") or "").strip().lower()

    por_slot: Dict[str, dict] = {}
    for cru in inventario:
        try:
            item = normalize_gear_item(cru)
        except ValueError:
            continue    # peça com valor inválido não entra na comparação
        slot = item.get("slot")
        if slot not in NOMES_SLOT:
            continue
        if alvo:
            if str(item.get("id")) not in alvo:
                continue
        else:
            dono = str(item.get("equipadoPor") or item.get("equippedByName") or "").strip().lower()
            if not dono or dono != nome_heroi:
                continue
        por_slot.setdefault(slot, item)

    # Build incompleta não vira linha de comparação: somar 4 peças e chamar de
    # "atual" mostraria a build do jogador mais fraca do que ela é.
    if len(por_slot) != len(SLOTS):
        return None

    ordenadas = [por_slot[s] for s in SLOTS]
    return {
        "stats": calculate_build_stats(base_stats, ordenadas, heroi_bonus),
        "items": [_peca_para_saida(p) for p in ordenadas],
    }


def exigencia_de_conjuntos(exigidos: Optional[List[str]]) -> Dict[int, int]:
    """Quantas peças de cada conjunto a build precisa ter para o pedido valer.

    É o `setFormat` do Fribbels traduzido para contagem. Lá o jogador escolhe a
    FORMA ([4][2][0], [2][2][2]…) e depois quais conjuntos cabem em cada vaga;
    aqui ele escolhe os conjuntos e a forma sai das peças deles — pedir
    Velocidade (4) + Crítico (2) é o [4][2][0], e pedir três conjuntos de 2 é o
    [2][2][2]. O mesmo conjunto pedido duas vezes soma: Vida + Vida exige 4
    peças de Vida, que é como o jogo empilha o bônus de 2 peças.

    O retorno é indexado pelo índice do conjunto porque é assim que a contagem
    vive dentro do laço vetorizado.
    """
    minimo: Dict[int, int] = {}
    for chave in exigidos or []:
        if chave not in SET_INDICE:
            continue
        indice = SET_INDICE[chave]
        minimo[indice] = minimo.get(indice, 0) + SET_PECAS[chave]
    return minimo


ROTULO_ATRIBUTO = {
    "atk": "Ataque", "def": "Defesa", "hp": "Vida", "spd": "Velocidade",
    "chc": "Chance de Crítico", "chd": "Dano Crítico",
    "efr": "Resistência", "eff": "Eficácia",
}


def _peca_para_saida(item: dict) -> dict:
    return {
        "id": item.get("id"),
        "name": item.get("name", item.get("slot")),
        "slot": item.get("slot"),
        "set": item.get("set"),
        "setName": SET_NOME.get(item.get("set", ""), item.get("set")),
        "level": item.get("level", 90),
        "enhance": item.get("enhance"),
        "grade": item.get("grade", "Epic"),
        "locked": bool(item.get("locked")),
        "equipadoPor": item.get("equipadoPor") or item.get("equippedByName") or None,
        "mainStat": item.get("main_stat") or item.get("mainStat"),
        "substats": item.get("substats") or [],
    }


def otimizar(hero_name, inventario, **opcoes):
    from e7.e7_optimizer_search import search
    return search(hero_name, inventario, **opcoes)
