"""Hero progression shared by the export and account importer (no UI formulas).

EXP columns use natural rarity; the level cap and growth use promoted stars.
Base stats are floored before gear, artifacts and self imprint are applied.
All percentage stats in baseStats use percentage points, like the optimizer.
"""
from collections import defaultdict
from fractions import Fraction
from functools import lru_cache
import json
import math
from pathlib import Path

STATS = ("atk", "def", "hp", "spd", "chc", "chd", "eff", "efr", "dac")


@lru_cache(maxsize=1)
def experience_table():
    return json.loads(Path(__file__).with_name("hero_experience.json").read_text(encoding="utf-8"))["rows"]


def level_from_experience(experience, rarity, stars, table=None):
    if (type(experience) is not int or experience < 0 or type(rarity) is not int
            or type(stars) is not int or not 1 <= rarity <= stars <= 6):
        raise ValueError("Experiência, raridade ou estrelas indisponíveis.")
    rows = experience_table() if table is None else table
    thresholds = [int(rows[str(level)][f"tier{rarity}"]) for level in range(1, stars * 10)]
    if thresholds[0] <= 0 or any(a >= b for a, b in zip(thresholds, thresholds[1:])):
        raise ValueError("Tabela de experiência inconsistente.")
    return 1 + sum(experience >= threshold for threshold in thresholds)


def calculate_base(camp, nodes, level, stars, awaken):
    if (type(level) is not int or type(stars) is not int or type(awaken) is not int
            or not 1 <= stars <= 6 or not 1 <= level <= stars * 10 or not 0 <= awaken <= stars
            or len(nodes) < awaken):
        raise ValueError("Progressão do personagem incompleta.")
    bra, intelligence, fai, dexterity = (Fraction(str(camp[key])) for key in ("bra", "int", "fai", "des"))
    if not all(0 < v < 1000 for v in (bra, intelligence, fai, dexterity)):
        raise ValueError("Atributos de acampamento inválidos.")
    growth = 1 + Fraction(3, 40) * (stars - 1)
    base = {
        "atk": math.floor(Fraction(3, 5) * bra * (Fraction(level, 6) + 1) * growth),
        "hp": math.floor((50 + Fraction(7, 5) * intelligence) * (Fraction(level, 3) + 1) * growth),
        "def": math.floor((30 + Fraction(3, 10) * fai) * (Fraction(level, 8) + 1) * growth),
        "spd": math.floor(60 + dexterity * Fraction(5, 8)),
        "chc": 15, "chd": 150, "eff": 0, "efr": 0, "dac": 3,
    }
    bonus = defaultdict(Fraction)
    for node in nodes[:awaken]:
        for kind, value in node.items():
            bonus[kind] += Fraction(str(value))
    for stat, kind in (("atk", "att"), ("hp", "max_hp"), ("def", "def")):
        base[stat] = math.floor(base[stat] * (1 + bonus[kind + "_rate"]) + bonus[kind])
    base["spd"] = math.floor(base["spd"] + bonus["speed"])
    for stat, kind in (("chc", "cri"), ("chd", "cri_dmg"), ("eff", "acc"), ("efr", "res"), ("dac", "coop")):
        base[stat] += float(bonus[kind] * 100)
    return base


def progression(raw, rarity, camp, nodes, table=None, source="account_exp_and_catalog"):
    result = {"version": 1, "status": "unavailable", "source": source}
    try:
        stars, awaken = raw.get("g"), raw.get("z", 0)
        level = level_from_experience(raw.get("exp"), rarity, stars, table)
        result.update(level=level, maxLevel=stars * 10, stars=stars, awaken=awaken)
        result["baseStats"] = calculate_base(camp, nodes, level, stars, awaken)
        result["status"] = "calculated"
    except (KeyError, TypeError, ValueError, ZeroDivisionError, OverflowError):
        # No default level 60 or fabricated awakening when an old export lacks EXP.
        pass
    return result


def valid_progression(value, stars, awaken):
    """Only use complete canonical values consistent with this specific copy."""
    if not isinstance(value, dict) or value.get("version") != 1 or value.get("status") != "calculated":
        return False
    level = value.get("level")
    if (type(stars) is not int or type(awaken) is not int or not 1 <= stars <= 6
            or not 0 <= awaken <= stars or type(level) is not int or not 1 <= level <= stars * 10
            or value.get("stars") != stars or value.get("awaken") != awaken or value.get("maxLevel") != stars * 10):
        return False
    base = value.get("baseStats")
    return isinstance(base, dict) and all(type(base.get(k)) in (int, float)
        and math.isfinite(base[k]) and 0 <= base[k] < 1e7 for k in STATS)
