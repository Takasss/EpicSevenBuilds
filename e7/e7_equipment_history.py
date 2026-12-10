"""Reconstruct public roll history without publishing account records.

Raw options contain the main stat, the rarity's initial substats, then one
entry per +3 milestone. Reforge ('u') and modification ('c') are separate.
Modification replaces old entries with zeros; their original stat/value must
remain unknown. Never infer individual rolls from an accumulated total.
"""
import math
from collections import defaultdict


INITIAL_STATS = {"Normal": 0, "Good": 1, "Rare": 2, "Heroic": 3, "Epic": 4}
FLAT_STATS = {"att", "def", "max_hp", "speed"}
STAT_TYPES = FLAT_STATS | {"att_rate", "def_rate", "max_hp_rate", "cri", "cri_dmg", "acc", "res"}


def equipment_history(item, piece):
    """Only validated, whitelisted stat values cross into the public snapshot."""
    modifications = [{"type": s["type"], "value": s["value"]}
                     for s in piece["substats"] if s.get("modified")]

    def unavailable(reason):
        return {"estado": "unavailable", "motivo": reason, "modificacoes": modifications}

    raw = item.get("raw")
    options = raw.get("op") if isinstance(raw, dict) and "op" in raw else item.get("op")
    if options is None:
        return unavailable("missing_options")
    initial_count = INITIAL_STATS.get(piece["grade"])
    if initial_count is None:
        return unavailable("unsupported_rarity")
    enhancement = piece["enhance"]
    if not 0 <= enhancement <= 15:
        return unavailable("inconsistent_options")
    # A normal +15 item has six options; an epic +15 has ten, plus at most
    # four reforge entries and one modified-substat entry.
    if not isinstance(options, list) or not 1 <= len(options) <= 20:
        return unavailable("invalid_options")
    if not isinstance(options[0], list) or len(options[0]) < 2 or options[0][0] != piece["main_stat"]["type"]:
        return unavailable("inconsistent_options")

    rolls, reforge, changed = [], [], []
    totals = defaultdict(float)
    for option in options[1:]:
        if not isinstance(option, list) or len(option) < 2:
            return unavailable("invalid_options")
        kind, value = option[:2]
        annotation = option[2] if len(option) > 2 else None
        if (not isinstance(kind, str) or kind not in STAT_TYPES or
                type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= 1e7 or
                annotation not in (None, "u", "c")):
            return unavailable("invalid_options")
        value = round(value * (1 if kind in FLAT_STATS else 100), 4)
        stat = {"type": kind, "value": value}
        totals[kind] += value
        if annotation == "c":
            changed.append(stat)
        elif annotation == "u":
            reforge.append(stat)
        else:
            rolls.append(stat)
    if len(changed) > 1 or len(rolls) != initial_count + enhancement // 3:
        return unavailable("inconsistent_options")
    changed_types = {s["type"] for s in changed}
    flagged_types = {s["type"] for s in modifications}
    if changed_types != flagged_types:
        return unavailable("inconsistent_options")
    if len({s["type"] for s in rolls[:initial_count]}) != initial_count:
        return unavailable("inconsistent_options")
    expected = {s["type"]: s["value"] for s in piece["substats"]}
    if (set(totals) != set(expected) or len(expected) > 4 or
            any(not math.isclose(totals[k], value, abs_tol=0.051, rel_tol=0) for k, value in expected.items())):
        return unavailable("inconsistent_options")
    if any(s["value"] != 0 for s in rolls if s["type"] in changed_types):
        return unavailable("inconsistent_options")
    if any(s["value"] == 0 for s in rolls if s["type"] not in changed_types):
        return unavailable("inconsistent_options")

    def public_roll(stat):
        if stat["type"] in changed_types:
            return {"indisponivel": True}
        return dict(stat)

    return {
        "estado": "partial" if changed else "reconstructed",
        "iniciais": [public_roll(s) for s in rolls[:initial_count]],
        "aprimoramentos": [dict(public_roll(s), nivel=3 * (i + 1))
                           for i, s in enumerate(rolls[initial_count:])],
        "reforja": [public_roll(s) for s in reforge],
        "modificacoes": modifications,
    }
