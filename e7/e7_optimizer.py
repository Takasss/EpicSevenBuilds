"""
Regras de equipamento do Epic Seven: atributos, conjuntos e métricas.

Responsável por:
- Carregar status base oficiais de heróis nível 60 (totalmente despertos).
- Ler peças em qualquer formato de export e uniformizar os nomes.
- Calcular os atributos e as métricas de uma build de 6 peças, com bônus de
  conjunto (Speed, Attack, Destruction, Counter, etc.).

A busca de builds não mora mais aqui: desde 12/2026 ela roda no navegador de
quem usa a página (static/otimizador-motor.js). Este módulo segue como a
referência das contas, e os testes conferem o motor do navegador contra ele.
"""

from __future__ import annotations
import json
import math
from typing import Dict, List, Optional, Tuple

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


def _piso(x: float) -> int:
    """Parte inteira, com a mesma folga do motor do navegador: sem ela,
    12567 calculado como 12566,9999999999 viraria 12566 só de um dos lados."""
    return math.floor(x + 1e-8)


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
        "cp": _piso(cp),
        "ehp": _piso(ehp),
        "hpps": _piso(hp * spd_k),
        "ehpps": _piso(_piso(ehp) * spd_k),
        "dmg": _piso(dmg),
        "dmgps": _piso(_piso(dmg) * spd_k),
        "mcdmg": _piso(mcdmg),
        "mcdmgps": _piso(_piso(mcdmg) * spd_k),
        "dmgh": _piso((dano_crit * hp) / 10.0 * mult_pen * mult_dano),
        "dmgd": _piso((dano_crit * defesa) * mult_pen * mult_dano),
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
# Vocabulário da tela (/api/otimizador/opcoes)
# ---------------------------------------------------------------------------
METRICAS = ("cp", "ehp", "hpps", "ehpps", "dmg", "dmgps", "mcdmg", "mcdmgps", "dmgh", "dmgd")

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
