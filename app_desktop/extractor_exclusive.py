"""Read exclusive-equipment rolls; skill selectors are not character stats."""
import math
import re

# Wire stat -> public stat name, optimizer bonus, percentage wire fraction.
EXCLUSIVE_STATS = {
    "att": ("Attack", "atk", False), "max_hp": ("Health", "hp", False),
    "def": ("Defense", "def", False), "speed": ("Speed", "spd", False),
    "att_rate": ("AttackPercent", "atk_pct", True),
    "max_hp_rate": ("HealthPercent", "hp_pct", True),
    "def_rate": ("DefensePercent", "def_pct", True),
    "cri": ("CriticalHitChancePercent", "chc", True),
    "cri_dmg": ("CriticalHitDamagePercent", "chd", True),
    "acc": ("EffectivenessPercent", "eff", True),
    "res": ("EffectResistancePercent", "efr", True),
    "coop": ("DualAttackChancePercent", "dac", True),
}
PUBLIC_TO_WIRE = {values[0]: key for key, values in EXCLUSIVE_STATS.items()}


def exclusive_values(item):
    """Supports old options/raw.op exports and normalized exports, without mutation.

    An EE carries one stat roll. Malformed or ambiguous stat rolls remain
    uncounted rather than borrowing the catalog's minimum/maximum roll.
    """
    raw = item.get("raw") if isinstance(item.get("raw"), dict) else {}
    options = item.get("options", raw.get("op"))
    result = {"stats": [], "statsStatus": "unmapped", "skillOption": None}
    if options is None:
        if item.get("statsStatus") != "captured" or not isinstance(item.get("stats"), list):
            return result
        options = []
        for stat in item["stats"]:
            if not isinstance(stat, dict) or stat.get("type") not in PUBLIC_TO_WIRE:
                return result
            kind = PUBLIC_TO_WIRE[stat["type"]]
            value = stat.get("value")
            if type(value) not in (int, float):
                return result
            options.append([kind, value / 100 if EXCLUSIVE_STATS[kind][2] else value])
        skill = item.get("skillOption")
        if isinstance(skill, dict):
            options.append([skill.get("code"), skill.get("variant")])
    if not isinstance(options, list):
        return result
    stats, invalid = [], False
    for option in options:
        if not isinstance(option, (list, tuple)) or len(option) != 2 or not isinstance(option[0], str):
            invalid = True
            continue
        kind, value = option
        if re.fullmatch(r"ek_c[0-9]{3,12}", kind):
            if type(value) is int and 1 <= value <= 3:
                result["skillOption"] = {"code": kind, "variant": value}
            continue
        if kind not in EXCLUSIVE_STATS:
            invalid = True
            continue
        public, _, percent = EXCLUSIVE_STATS[kind]
        if type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= (1 if percent else 100000):
            invalid = True
            continue
        stats.append({"type": public, "value": round(value * 100, 6) if percent else value})
    if not invalid and len(stats) == 1:
        result.update(stats=stats, statsStatus="captured")
    return result


def exclusive_bonus(values):
    if values.get("statsStatus") != "captured":
        return {}
    return {EXCLUSIVE_STATS[PUBLIC_TO_WIRE[stat["type"]]][1]: stat["value"] for stat in values["stats"]}
