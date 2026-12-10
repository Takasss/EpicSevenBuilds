"""History reconstructed from options, never guessed from final stat totals."""
from copy import deepcopy
import json
import unittest

from e7.e7_equipment_history import equipment_history
from scripts.import_samuh_builds import _peca, montar_snapshot
from tests.test_samuh import CATALOGO, fonte


BOOT_OPTIONS = [["speed", 9], ["max_hp_rate", .08], ["att_rate", .08],
                ["def_rate", .08], ["cri", .05], ["att_rate", .05], ["max_hp_rate", .06]]
RING_OPTIONS = [["att_rate", .13, None, None, 0], ["speed", 3], ["cri_dmg", .07],
                ["cri", .05], ["res", .08], ["speed", 3], ["speed", 4],
                ["cri", .03], ["cri_dmg", .05], ["res", .07], ["speed", 2, "u"],
                ["cri_dmg", .02, "u"], ["cri", .02, "u"], ["res", .03, "u"]]
MOD_OPTIONS = [["att", 93], ["max_hp_rate", .07], ["speed", 4], ["max_hp", 0],
               ["res", .07], ["max_hp", 0], ["speed", 3], ["max_hp", 0],
               ["max_hp_rate", .05], ["max_hp_rate", .07],
               ["max_hp", 291, "c", "change1_max_hp_3_1"]]


def boot():
    return {"gear": "Boots", "rank": "Epic", "set": "SpeedSet", "enhance": 6, "level": 88,
            "main": {"type": "Speed", "value": 45}, "currentMain": {"type": "Speed", "value": 19.8},
            "substats": [{"type": "HealthPercent", "value": 14}, {"type": "AttackPercent", "value": 13},
                         {"type": "DefensePercent", "value": 8}, {"type": "CriticalHitChancePercent", "value": 5}],
            "raw": {"id": "do-not-publish", "op": deepcopy(BOOT_OPTIONS)}}


class EquipmentHistoryTests(unittest.TestCase):
    def test_public_import_keeps_history_in_build_and_inventory_without_raw_data(self):
        item = dict(boot(), id="private-item", ingameEquippedId="101")
        data = fonte(item)
        original = deepcopy(data)
        snapshot = montar_snapshot(data, CATALOGO, incluir_inventario=True)
        piece = snapshot["personagens"]["c1"]["copias"][0]["pecas"][0]
        self.assertEqual(piece["historico"], snapshot["equipamentos"][0]["historico"])
        self.assertEqual(piece["historico"]["estado"], "reconstructed")
        for private in ("raw", "private-item", "do-not-publish", "ingameEquippedId"):
            self.assertNotIn(private, json.dumps(snapshot))
        self.assertEqual(data, original)

    def test_single_export_recovers_initial_stats_and_two_observed_milestones(self):
        item = boot()
        original = deepcopy(item)
        history = _peca(item)["historico"]
        self.assertEqual(history["estado"], "reconstructed")
        self.assertEqual(history["iniciais"], [{"type": "max_hp_rate", "value": 8},
            {"type": "att_rate", "value": 8}, {"type": "def_rate", "value": 8}, {"type": "cri", "value": 5}])
        self.assertEqual(history["aprimoramentos"], [{"nivel": 3, "type": "att_rate", "value": 5},
                                                   {"nivel": 6, "type": "max_hp_rate", "value": 6}])
        self.assertEqual(item, original)
        self.assertNotIn("do-not-publish", json.dumps(history))

    def test_zero_and_between_milestones_do_not_invent_rolls(self):
        for enhancement, count in [(0, 0), (2, 0), (3, 1), (5, 1), (6, 2)]:
            item = boot()
            item["enhance"] = enhancement
            item["raw"]["op"] = item["raw"]["op"][:5 + count]
            item["substats"][0]["value"] = 14 if count == 2 else 8
            item["substats"][1]["value"] = 13 if count else 8
            with self.subTest(enhancement=enhancement):
                history = _peca(item)["historico"]
                self.assertEqual(history["estado"], "reconstructed")
                self.assertEqual(len(history["aprimoramentos"]), count)

    def test_reforge_keeps_five_rolls_and_separates_four_bonuses(self):
        item = {"gear": "Ring", "rank": "Epic", "set": "CriticalSet", "level": 90, "enhance": 15,
                "main": {"type": "AttackPercent", "value": 65}, "raw": {"op": RING_OPTIONS},
                "substats": [{"type": "Speed", "value": 12}, {"type": "CriticalHitDamagePercent", "value": 14},
                    {"type": "CriticalHitChancePercent", "value": 10}, {"type": "EffectResistancePercent", "value": 18}]}
        history = _peca(item)["historico"]
        self.assertEqual(history["estado"], "reconstructed")
        self.assertEqual([s["nivel"] for s in history["aprimoramentos"]], [3, 6, 9, 12, 15])
        self.assertEqual([s["value"] for s in history["aprimoramentos"]], [3, 4, 3, 5, 7])
        self.assertEqual(history["reforja"], [{"type": "speed", "value": 2}, {"type": "cri_dmg", "value": 2},
                                            {"type": "cri", "value": 2}, {"type": "res", "value": 3}])

    def test_modified_entries_hide_previous_stat_type_and_zeroed_values(self):
        item = {"gear": "Weapon", "rank": "Epic", "set": "HealthSet", "level": 75, "enhance": 15,
                "main": {"type": "Attack", "value": 465}, "raw": {"op": MOD_OPTIONS},
                "substats": [{"type": "HealthPercent", "value": 19}, {"type": "Speed", "value": 7},
                    {"type": "Health", "value": 291, "modified": True}, {"type": "EffectResistancePercent", "value": 7}]}
        history = _peca(item)["historico"]
        self.assertEqual(history["estado"], "partial")
        self.assertEqual(history["iniciais"][2], {"indisponivel": True})
        self.assertEqual(history["aprimoramentos"][0], {"nivel": 3, "indisponivel": True})
        self.assertEqual(history["aprimoramentos"][2], {"nivel": 9, "indisponivel": True})
        self.assertEqual(history["aprimoramentos"][1], {"nivel": 6, "type": "speed", "value": 3})
        self.assertEqual(history["modificacoes"], [{"type": "max_hp", "value": 291}])
        self.assertNotIn("change1_", json.dumps(history))

    def test_older_exports_cannot_reconstruct_from_totals_or_roll_counts(self):
        item = boot()
        item.pop("raw")
        item["substats"][0]["rolls"] = 2
        history = _peca(item)["historico"]
        self.assertEqual(history["estado"], "unavailable")
        self.assertEqual(history["motivo"], "missing_options")
        self.assertNotIn("aprimoramentos", history)

    def test_top_level_options_are_supported(self):
        item = boot()
        item["op"] = item.pop("raw")["op"]
        self.assertEqual(_peca(item)["historico"]["estado"], "reconstructed")

    def test_rarity_determines_initial_count_and_new_substat_keeps_its_milestone(self):
        stats = [{"type": "att_rate", "value": 8}, {"type": "max_hp_rate", "value": 7},
                 {"type": "cri", "value": 5}, {"type": "res", "value": 6}]
        rawstats = [["att_rate", .08], ["max_hp_rate", .07], ["cri", .05], ["res", .06]]
        for initial, grade in enumerate(["Normal", "Good", "Rare", "Heroic"]):
            piece = {"grade": grade, "enhance": 3, "main_stat": {"type": "speed", "value": 12},
                     "substats": stats[:initial + 1]}
            history = equipment_history({"op": [["speed", 4]] + rawstats[:initial + 1]}, piece)
            with self.subTest(grade=grade):
                self.assertEqual(history["estado"], "reconstructed")
                self.assertEqual(len(history["iniciais"]), initial)
                self.assertEqual(history["aprimoramentos"], [dict(stats[initial], nivel=3)])

    def test_invalid_or_inconsistent_options_never_produce_apparently_exact_history(self):
        for replacement in [None, [], {}, ["att_rate", float("nan")], ["att_rate", True],
                            ["att_rate", -.05], ["att_rate", .05, "unknown"],
                            ["unknown", .05], [["att_rate"], .05], ["att_rate", .07]]:
            item = boot()
            item["raw"]["op"][5] = replacement
            with self.subTest(replacement=replacement):
                self.assertEqual(_peca(item)["historico"]["estado"], "unavailable")
        for enhancement in [3, 9, 18]:
            item = boot()
            item["enhance"] = enhancement
            self.assertEqual(_peca(item)["historico"]["estado"], "unavailable")


if __name__ == "__main__":
    unittest.main()
