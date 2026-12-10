"""Imprint activation evidence, kept separate from the imprint grade.

The presence of a grade does not imply concentration is selected. Only exact
option values checked against the game UI are mapped; other options stay unknown.
"""

# Native PC client, checked on 2026-09-28: Ras opt=1 shows team HP +600;
# Muwi opt=21 shows self Effectiveness +18% (56% gear + 18% = 74% in game).
# Do not strip higher decimal digits or treat opt as a bitmask: those mappings
# have not been verified. A previously unseen option remains unverified.
VERIFIED_MODE_OPTIONS = {1: "team", 21: "self"}


def imprint_mode_info(raw, confirmations=None):
    raw = raw if isinstance(raw, dict) else {}
    evidence = (confirmations or {}).get(str(raw.get("id")), {})
    option = raw.get("opt")
    if (isinstance(evidence, dict) and evidence.get("code") == raw.get("code")
            and type(option) is int and evidence.get("rawOption") == option
            and evidence.get("rawValue") == raw.get("d")
            and evidence.get("mode") in ("self", "team")):
        return {"mode": evidence["mode"], "modeStatus": "confirmed",
                "modeSource": "user_checked_in_game"}
    if type(raw.get("d")) is int and raw["d"] > 0 and type(option) is int and option in VERIFIED_MODE_OPTIONS:
        return {"mode": VERIFIED_MODE_OPTIONS[option], "modeStatus": "calculated",
                "modeSource": "observed_game_option_mapping"}
    return {"mode": None, "modeStatus": "not_verified"}
