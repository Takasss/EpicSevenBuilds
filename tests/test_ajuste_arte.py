"""Ajuste da arte do cartão da lista de Personagens (data/ajuste_arte_catalogo.json).

A Ravi e a Sigret novas vêm com o rosto mais à direita que os outros cartões;
o ajuste puxa a arte, mas só enquanto ela tiver a largura que foi medida.
"""
import json
import sys
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import admin
from e7 import e7_codex


class ArquivoDeAjuste(unittest.TestCase):
    def test_arquivo_bem_formado(self):
        dados = json.loads(e7_codex.ARQ_AJUSTE_ARTE.read_text(encoding="utf-8"))
        self.assertTrue(dados.get("sobre"))
        self.assertTrue(dados["herois"])
        for codigo, ajuste in dados["herois"].items():
            self.assertRegex(codigo, r"^c\d{4}$")
            self.assertIsInstance(ajuste["largura"], int)
            self.assertGreater(ajuste["largura"], 0)
            # mais que meia caixa tiraria o rosto do cartão
            self.assertLess(abs(ajuste["deslocamento"]), 0.5)

    def test_leitura(self):
        self.assertIn("c5019", e7_codex.ajustes_de_arte())


class ListaDePersonagens(unittest.TestCase):
    def setUp(self):
        self.client = admin.app.test_client()

    def test_ajuste_vai_so_para_quem_tem_arte_e_ajuste(self):
        catalogo, _ = admin.e7_api._load_disk_json(admin.e7_api.HERO_CACHE_FILE)
        if not catalogo:
            self.skipTest("sem cache/herodata.json; rode: py -3 scripts/warm_cache.py")
        admin._montar_indice(catalogo)
        com_codigo = [(n, i["code"]) for n, i in sorted(admin.indice.herois.items()) if i.get("code")]
        (nome, codigo), (outro, _) = com_codigo[0], com_codigo[1]
        assets = {f"arte_{c}.webp" for _, c in com_codigo}
        ajuste = {codigo: {"nome": nome, "largura": 150, "deslocamento": -0.1}}
        admin._invalidar_cache_herois()
        try:
            with patch.object(e7_codex, "ajustes_de_arte", return_value=ajuste), \
                 patch.object(admin.e7_image, "_ASSET_CACHE_SET", assets), \
                 patch.object(admin.e7_image, "_ASSET_CACHE_SET_TS", time.time() + 5):
                corpo = self.client.get("/api/herois").get_data(as_text=True)
        finally:
            admin._invalidar_cache_herois()
        dados = {h["nome"]: h for h in json.loads(corpo)}
        self.assertEqual(dados[nome]["arte_ajuste"], {"largura": 150, "deslocamento": -0.1})
        self.assertNotIn("arte_ajuste", dados[outro])


if __name__ == "__main__":
    unittest.main()
