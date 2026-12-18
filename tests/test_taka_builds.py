"""Private builds: instance links, real current stats and access control."""
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from e7 import e7_taka_builds
from tests.test_samuh import CATALOGO, peca
from tests.test_site import admin


def conta():
    return {"generatedAt": "2026-09-26T20:00:00+00:00",
            "heroes": [{"id": "101", "code": "c1", "stars": 6,
                        "imprint": {"grade": "SSS", "status": "confirmed"}},
                       {"id": "102", "code": "c1", "stars": 5,
                        "imprint": {"grade": "C", "status": "calculated"}}],
            "items": [peca(enhance=9, currentMain={"type": "AttackPercent", "value": 40})],
            "artifacts": [{"id": "artifact-private", "code": "ef0001", "equippedById": "102",
                           "name": "Artifact", "level": 12, "stats": [{"type": "Attack", "value": 45.5}]}],
            "inventory": {"private": "secret"}}


class TakaBuildsTests(unittest.TestCase):
    def test_own_imprint_uses_exact_grade_base_percent_and_single_rounding(self):
        data = conta()
        data["heroes"][0]["imprint"].update(grade="B", mode="self", modeStatus="confirmed")
        data["items"][0]["currentMain"]["value"] = 40.05
        data["artifacts"][0].update(equippedById="101", stats=[
            {"type": "Attack", "value": 45.6}, {"type": "Health", "value": 224}])
        tables = {"c1": {"concentracao": {"tipo": "att_rate", "graus": [["B", .07], ["SSS", .21]]}}}
        first, second = e7_taka_builds.montar_builds(data, CATALOGO, imprints_info=tables)["personagens"]["c1"]["copias"]
        self.assertEqual(first["atributos_referencia"]["atk"], 1516)  # floor(1000*1.4705+45.6)
        self.assertEqual(first["bonus_artefato"]["atk"], 45.6)
        self.assertEqual(first["bonus_imprint"], {"atk_pct": 7})
        self.assertEqual(first["imprint"]["atributo"], {"type": "att_rate", "value": 7})
        self.assertTrue(first["imprint"]["contabilizado"])
        self.assertEqual(second["bonus_imprint"], {})  # Another copy never inherits activation.

    def test_team_imprint_is_displayed_but_not_added_to_the_hero(self):
        data = conta()
        data["heroes"][0]["imprint"].update(mode="team", modeStatus="confirmed")
        tables = {"c1": {"liberacao": {"tipo": "max_hp", "graus": [["SSS", 600]]}}}
        copy = e7_taka_builds.montar_builds(data, CATALOGO, imprints_info=tables)["personagens"]["c1"]["copias"][0]
        self.assertEqual(copy["atributos_referencia"]["hp"], 5000)
        self.assertEqual(copy["imprint"], {"grau": "SSS", "modo": "time", "atributo": {"type": "max_hp", "value": 600}, "contabilizado": False})

    def test_flat_percentage_points_and_dual_attack_imprints(self):
        for kind, raw, stat, expected in [("max_hp", 920, "hp", 5920), ("res", .18, "efr", 18),
                                           ("cri", .12, "chc", 27), ("speed", 4, "spd", 124), ("coop", .07, "dac", 7)]:
            with self.subTest(kind=kind):
                data = conta()
                data["heroes"][0]["imprint"].update(mode="self", modeStatus="calculated")
                tables = {"c1": {"concentracao": {"tipo": kind, "graus": [["SSS", raw]]}}}
                copy = e7_taka_builds.montar_builds(data, CATALOGO, imprints_info=tables)["personagens"]["c1"]["copias"][0]
                actual = copy["bonus_imprint"]["dac"] if stat == "dac" else copy["atributos_referencia"][stat]
                self.assertEqual(actual, expected)

    def test_unverified_mode_grade_or_missing_catalog_never_adds_imprint(self):
        for update, table in [({}, {"tipo": "att_rate", "graus": [["SSS", .21]]}),
                ({"mode": "self", "modeStatus": "inferred"}, {"tipo": "att_rate", "graus": [["SSS", .21]]}),
                ({"mode": "self", "modeStatus": "confirmed", "status": "inferred"}, {"tipo": "att_rate", "graus": [["SSS", .21]]}),
                ({"mode": "self", "modeStatus": "confirmed"}, {}),
                ({"mode": "self", "modeStatus": "confirmed", "grade": "C"}, {"tipo": "att_rate", "graus": [["SSS", .21]]})]:
            with self.subTest(update=update, table=table):
                data = conta()
                data["heroes"][0]["imprint"].update(update)
                copy = e7_taka_builds.montar_builds(data, CATALOGO, imprints_info={"c1": {"concentracao": table}})["personagens"]["c1"]["copias"][0]
                self.assertEqual(copy["atributos_referencia"]["atk"], 1400)
                self.assertFalse(copy["imprint"]["contabilizado"])
                self.assertEqual(copy["bonus_imprint"], {})

    def test_old_export_can_use_matching_activation_evidence_without_rewriting_input(self):
        data = conta()
        data["heroes"][0]["raw"] = {"id": 101, "code": "c1", "d": 7, "opt": 1}
        proof = {"101": {"code": "c1", "rawValue": 7, "rawOption": 1, "mode": "team"}}
        before = deepcopy(data)
        copy = e7_taka_builds.montar_builds(data, CATALOGO, confirmations=proof)["personagens"]["c1"]["copias"][0]
        self.assertEqual(copy["imprint"]["modo"], "time")
        self.assertEqual(data, before)

    def test_new_export_null_mode_is_resolved_for_equipped_copy_only(self):
        data = conta()
        for i, hero in enumerate(data["heroes"]):
            hero["imprint"].update(mode=None, modeStatus="not_verified")
            hero["raw"] = {"id": int(hero["id"]), "code": hero["code"], "opt": 21 if i == 0 else 1}
        data["heroes"][0]["raw"]["d"] = 7
        data["heroes"][1]["imprint"].update(grade=None, status="not_reported")
        data["items"][0]["substats"].append({"type": "EffectivenessPercent", "value": 56})
        tables = {"c1": {"concentracao": {"tipo": "acc", "graus": [["SSS", .18]]}}}
        before = deepcopy(data)
        first, duplicate = e7_taka_builds.montar_builds(data, CATALOGO, imprints_info=tables)["personagens"]["c1"]["copias"]
        self.assertEqual(first["imprint"], {"grau": "SSS", "modo": "proprio", "atributo": {"type": "acc", "value": 18}, "contabilizado": True})
        self.assertEqual(first["atributos_referencia"]["eff"], 74)
        self.assertIsNone(duplicate["imprint"]["grau"])
        self.assertEqual(duplicate["bonus_imprint"], {})
        self.assertEqual(data, before)

    def test_unmapped_option_stays_unknown_and_verified_canonical_mode_wins(self):
        hero = {"raw": {"d": 7, "opt": 3021}, "imprint": {"grade": "SSS", "status": "calculated", "mode": None}}
        self.assertIsNone(e7_taka_builds.imprint_da_copia(hero, {})[0]["modo"])
        hero["imprint"].update(mode="self", modeStatus="confirmed")
        self.assertEqual(e7_taka_builds.imprint_da_copia(hero, {})[0]["modo"], "proprio")

    def test_copies_keep_their_own_imprint_artifact_and_current_gear(self):
        data = conta()
        before = deepcopy(data)
        result = e7_taka_builds.montar_builds(data, CATALOGO)
        a, b = result["personagens"]["c1"]["copias"]
        self.assertEqual(a["imprint"]["grau"], "SSS")
        self.assertEqual(b["imprint"]["grau"], "C")
        self.assertEqual(a["artefatos"], [])
        self.assertEqual(b["artefatos"][0]["nivel"], 12)
        self.assertEqual(b["pecas"], [])
        self.assertEqual(a["pecas"][0]["main_stat"]["value"], 40)
        self.assertEqual(a["atributos_referencia"]["atk"], 1400)
        self.assertEqual(result["resumo"]["personagens_com_build"], 1)
        self.assertEqual(data, before)
        for private in ("artifact-private", "item-privado", "inventory", "rawValue", "equippedById", "secret"):
            self.assertNotIn(private, json.dumps(result))

    def test_fribbels_autosave_links_gear_by_hero_and_code_by_name(self):
        autosave = {"heroes": [
            {"id": "uuid-a", "name": "Hero", "stars": 6, "equipment": {"Ring": peca(dono="undefined", enhance=9,
                main={"type": "AttackPercent", "value": 40})}},
            {"id": "uuid-b", "name": "Hero", "stars": 5, "equipment": {}},
            {"id": "uuid-c", "name": "Unknown hero", "equipment": {"Ring": peca(id="outro")}}], "items": []}
        self.assertTrue(e7_taka_builds.e_autosave_fribbels(autosave))
        self.assertFalse(e7_taka_builds.e_autosave_fribbels(conta()))
        dados = e7_taka_builds.converter_autosave_fribbels(autosave, CATALOGO)
        result = e7_taka_builds.montar_builds(dados, CATALOGO)
        a, b = result["personagens"]["c1"]["copias"]
        self.assertEqual(a["atributos_referencia"]["atk"], 1400)
        self.assertEqual((len(a["pecas"]), b["pecas"], b["estrelas"]), (1, [], 5))
        self.assertIsNone(a["imprint"]["grau"])
        self.assertNotIn("uuid-", json.dumps(result))

    def test_unknown_imprint_and_missing_current_stats_are_not_guessed(self):
        data = conta()
        data["heroes"][0]["imprint"] = {"grade": "SSS", "status": "inferred"}
        result = e7_taka_builds.montar_builds(data, CATALOGO)
        self.assertIsNone(result["personagens"]["c1"]["copias"][0]["imprint"]["grau"])
        data["items"][0].pop("currentMain")
        with self.assertRaisesRegex(ValueError, "atributo atual"):
            e7_taka_builds.montar_builds(data, CATALOGO)

    def test_artifact_adds_flat_stats_before_rounding_without_gear_multipliers(self):
        data = conta()
        data["items"][0]["currentMain"]["value"] = 40.05
        data["artifacts"][0].update(equippedById="101", stats=[
            {"type": "Attack", "value": 45.6}, {"type": "Health", "value": 224}])
        result = e7_taka_builds.montar_builds(data, CATALOGO)
        a, b = result["personagens"]["c1"]["copias"]
        self.assertEqual(a["atributos_referencia"]["atk"], 1446)  # floor(1000*1.4005+45.6)
        self.assertEqual(a["atributos_referencia"]["hp"], 5224)
        self.assertEqual(a["bonus_artefato"], {"atk": 45.6, "hp": 224})
        self.assertTrue(a["artefato_contabilizado"])
        self.assertEqual(b["bonus_artefato"], {"atk": 0, "hp": 0})

    def test_missing_artifact_stats_are_reported_without_inventing_values(self):
        data = conta()
        data["artifacts"][0].update(equippedById="101", stats=[])
        copy = e7_taka_builds.montar_builds(data, CATALOGO)["personagens"]["c1"]["copias"][0]
        self.assertFalse(copy["artefato_contabilizado"])
        self.assertEqual(copy["atributos_referencia"]["atk"], 1400)

    def test_remote_icons_and_orphan_artifacts_are_not_used(self):
        data = conta()
        data["artifacts"].append(dict(data["artifacts"][0], id="orphan", equippedById="999"))
        metadata = {"ef0001": {"icone": "https://attacker.invalid/tracker"}}
        result = e7_taka_builds.montar_builds(data, CATALOGO, metadata)
        copies = result["personagens"]["c1"]["copias"]
        self.assertEqual(sum(len(c["artefatos"]) for c in copies), 1)
        self.assertIsNone(copies[1]["artefatos"][0]["icone"])

    def test_game_art_icon_is_accepted_but_path_tricks_are_not(self):
        data = conta()
        for icone, esperado in (("/static/jogo/artifact_efh31_ico.webp", "/static/jogo/artifact_efh31_ico.webp"),
                                ("/static/jogo/../.env", None), ("/static/outra/x.webp", None)):
            metadata = {"ef0001": {"icone": icone}}
            copies = e7_taka_builds.montar_builds(data, CATALOGO, metadata)["personagens"]["c1"]["copias"]
            self.assertEqual([a["icone"] for c in copies for a in c["artefatos"]], [esperado])

    def test_new_artifact_without_mirror_icon_points_to_game_art(self):
        dados = {"artifacts": [{"code": "efh31"}, {"code": "ef0001"}, {"code": "efzz9"}]}
        with patch("e7.e7_image.icone_artefato_local", side_effect=lambda c: "/assets/icons/a.webp" if c == "ef0001" else None), \
                patch("e7.e7_codex.nomes_en_artefatos", return_value={"efh31": "Dreamless Sleep", "ef0001": "X"}), \
                patch("e7.e7_codex.nomes_pt", return_value={}), patch("e7.e7_codex.herois", return_value={}):
            metadata, _, _ = e7_taka_builds.extras_de_catalogo(dados)
        self.assertEqual(metadata["efh31"]["icone"], "/static/jogo/artifact_efh31_ico.webp")
        self.assertEqual(metadata["ef0001"]["icone"], "/assets/icons/a.webp")
        self.assertIsNone(metadata["efzz9"]["icone"])

    def test_retired_test_routes_never_expose_the_private_account(self):
        client = admin.app.test_client()
        with patch.object(admin, "_indice_em_dia"), patch.object(e7_taka_builds, "carregar_snapshot") as load:
            for headers in ({}, {"Authorization": "Bearer " + "x" * 43}, {"X-Companion-Token": "any"}):
                with client.get("/api/interno/builds-taka", headers=headers) as response:
                    self.assertEqual(response.status_code, 404)
            self.assertEqual(client.get("/interno/builds-taka").status_code, 404)
            with client.session_transaction() as sess:
                sess["autenticado"] = True
            self.assertEqual(client.get("/api/interno/builds-taka").status_code, 404)
            self.assertEqual(client.get("/interno/builds-taka").status_code, 404)
            load.assert_not_called()
            with patch.object(admin.e7_visits, "registrar"), client.get("/") as response:
                self.assertIn('data-owner="Samuh"', response.text)
                self.assertNotIn("Builds do Taka", response.text)
                self.assertNotIn("/api/interno/", response.text)
            client.post("/api/logout")
            self.assertEqual(client.get("/api/interno/builds-taka").status_code, 404)

    def test_snapshot_refreshes_and_stays_out_of_static_directory(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "private.json"
            with patch.object(e7_taka_builds, "SNAPSHOT_PATH", path):
                first = e7_taka_builds.montar_builds(conta(), CATALOGO)
                e7_taka_builds.salvar_snapshot(first, path)
                self.assertEqual(e7_taka_builds.carregar_snapshot()["dono"], "Taka")
                first["importado_em"] = "2027-01-01T00:00:00+00:00"
                e7_taka_builds.salvar_snapshot(first, path)
                self.assertEqual(e7_taka_builds.carregar_snapshot()["importado_em"], first["importado_em"])
        self.assertEqual(e7_taka_builds.SNAPSHOT_PATH.parent.name, "cache")


if __name__ == "__main__":
    unittest.main()
