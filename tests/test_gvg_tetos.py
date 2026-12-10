"""Tetos do envio público de GvG: por rede, global, de clientes e do arquivo."""
import collections
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import admin
from e7 import e7_gvg

CORPO = {"vitoria": True, "defesa": ["A", "B", "C"], "ataque": ["D", "E", "F"]}


class TetosDoEnvioDeGvg(unittest.TestCase):
    def setUp(self):
        self.client = admin.app.test_client()
        estado = patch.multiple(admin, _relatos_gvg={}, _relatos_gvg_globais=collections.deque())
        estado.start()
        self.addCleanup(estado.stop)
        for alvo in (patch.object(admin, "_trio_valido", side_effect=lambda nomes: list(nomes)),
                     patch.object(admin.e7_gvg, "record_battle_result", return_value={"ok": True})):
            alvo.start()
            self.addCleanup(alvo.stop)

    def _enviar(self, ip):
        return self.client.post("/api/gvg/submit", json=CORPO, headers={"CF-Connecting-IP": ip})

    def test_trocar_de_endereco_dentro_do_mesmo_64_nao_fura_o_limite(self):
        for i in range(admin.LIMITE_RELATOS_GVG):
            self.assertEqual(self._enviar(f"2001:db8:1:2::{i + 1:x}").status_code, 200)
        self.assertEqual(self._enviar("2001:db8:1:2::ffff").status_code, 429)
        # outra rede segue livre
        self.assertEqual(self._enviar("2001:db8:9:9::1").status_code, 200)

    def test_teto_global_por_hora(self):
        with patch.object(admin, "LIMITE_RELATOS_GVG_GLOBAL", 3):
            for i in range(3):
                self.assertEqual(self._enviar(f"198.51.100.{i + 1}").status_code, 200)
            self.assertEqual(self._enviar("198.51.100.99").status_code, 429)

    def test_teto_de_clientes_lembrados(self):
        with patch.object(admin, "TETO_CLIENTES_GVG", 2):
            self.assertEqual(self._enviar("198.51.100.1").status_code, 200)
            self.assertEqual(self._enviar("198.51.100.2").status_code, 200)
            self.assertEqual(self._enviar("198.51.100.3").status_code, 429)
            # quem já está lembrado continua podendo enviar
            self.assertEqual(self._enviar("198.51.100.1").status_code, 200)
        self.assertLessEqual(len(admin._relatos_gvg), 2)

    def test_arquivo_cheio_responde_507_sem_gravar(self):
        with patch.object(admin.e7_gvg, "record_battle_result", side_effect=e7_gvg.GvgCheio("defesas")):
            r = self._enviar("198.51.100.7")
        self.assertEqual(r.status_code, 507)
        self.assertIn("erro", r.get_json())


class TetoDoArquivoDeGvg(unittest.TestCase):
    def test_defesa_nova_alem_do_teto_nao_entra(self):
        with tempfile.TemporaryDirectory() as pasta:
            caminho = Path(pasta) / "gvg.json"
            with patch.object(e7_gvg, "ARQUIVO_GVG", caminho), patch.object(e7_gvg, "TETO_DEFESAS", 1):
                e7_gvg.record_battle_result(["Ras", "Ran", "Ken"], ["Luna", "Cidd", "Ains"], True)
                with self.assertRaises(e7_gvg.GvgCheio):
                    e7_gvg.record_battle_result(["Mort", "Amid", "Rinak"], ["Luna", "Cidd", "Ains"], True)
                # a defesa que já existe continua recebendo relato
                e7_gvg.record_battle_result(["Ras", "Ran", "Ken"], ["Luna", "Cidd", "Ains"], False)
                db = e7_gvg.get_all_defenses()
        self.assertEqual(len(db), 1)
        self.assertEqual(db[0]["total_battles"], 2)

    def test_counter_novo_alem_do_teto_nao_entra(self):
        with tempfile.TemporaryDirectory() as pasta:
            caminho = Path(pasta) / "gvg.json"
            with patch.object(e7_gvg, "ARQUIVO_GVG", caminho), patch.object(e7_gvg, "TETO_COUNTERS_POR_DEFESA", 1):
                e7_gvg.record_battle_result(["Ras", "Ran", "Ken"], ["Luna", "Cidd", "Ains"], True)
                with self.assertRaises(e7_gvg.GvgCheio):
                    e7_gvg.record_battle_result(["Ras", "Ran", "Ken"], ["Tenebria", "Haste", "Vivian"], True)
                db = e7_gvg.get_all_defenses()
        self.assertEqual(len(db[0]["counters"]), 1)
        self.assertEqual(db[0]["total_battles"], 1)


if __name__ == "__main__":
    unittest.main()
