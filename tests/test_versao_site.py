"""Versão do site na aba Sobre e o bloco do GitHub (admin._versao_do_site)."""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import admin


class VersaoDoSite(unittest.TestCase):
    def setUp(self):
        self.pasta = tempfile.TemporaryDirectory()
        self.marca = Path(self.pasta.name) / ".publicado"
        admin._VERSAO.update(chave="", valor=None)

    def tearDown(self):
        admin._VERSAO.update(chave="", valor=None)
        self.pasta.cleanup()

    def gravar(self, conteudo):
        self.marca.write_text(conteudo, encoding="utf-8")
        # mtime de outro instante: o cache relê quando o arquivo muda
        estado = self.marca.stat()
        os.utime(self.marca, ns=(estado.st_atime_ns, estado.st_mtime_ns + 1_000_000_000))

    def test_le_data_e_commit_do_publicado(self):
        self.gravar(json.dumps({"commit": "e42de2da72" + "0" * 30, "quando": "2026-12-07T19:58:00", "pendentes": []}))
        with patch.object(admin, "REPO_URL", ""):
            versao = admin._versao_do_site(self.marca)
        self.assertEqual(versao, {"data": "2026.12.07", "commit": "e42de2d", "url": ""})

    def test_link_do_commit_so_com_repositorio_configurado(self):
        commit = "a" * 40
        self.gravar(json.dumps({"commit": commit, "quando": "2026-12-09T10:00:00"}))
        with patch.object(admin, "REPO_URL", "https://github.com/dono/repo"):
            versao = admin._versao_do_site(self.marca)
        self.assertEqual(versao["url"], "https://github.com/dono/repo/commit/" + commit)

    def test_sem_arquivo_ou_ilegivel_vira_desenvolvimento(self):
        vazio = {"data": "", "commit": "", "url": ""}
        self.assertEqual(admin._versao_do_site(self.marca), vazio)
        for ruim in ("nao e json", json.dumps({"commit": "<script>", "quando": "2026-12-09"}), json.dumps([1, 2])):
            self.gravar(ruim)
            self.assertEqual(admin._versao_do_site(self.marca), vazio, ruim)

    def test_relê_quando_o_arquivo_muda(self):
        self.gravar(json.dumps({"commit": "b" * 40, "quando": "2026-12-08T10:00:00"}))
        self.assertEqual(admin._versao_do_site(self.marca)["commit"], "bbbbbbb")
        self.gravar(json.dumps({"commit": "c" * 40, "quando": "2026-12-09T10:00:00"}))
        self.assertEqual(admin._versao_do_site(self.marca)["data"], "2026.12.09")

    def test_pagina_mostra_bloco_do_github_so_com_repositorio(self):
        cliente = admin.app.test_client()
        with patch.object(admin, "REPO_URL", ""):
            html = cliente.get("/sobre").get_data(as_text=True)
        self.assertNotIn('id="sobre-codigo"', html)
        self.assertIn('id="sobre-versao"', html)
        with patch.object(admin, "REPO_URL", "https://github.com/dono/repo"):
            html = cliente.get("/sobre").get_data(as_text=True)
        self.assertIn('id="sobre-codigo"', html)
        self.assertIn('href="https://github.com/dono/repo/issues/new/choose"', html)


if __name__ == "__main__":
    unittest.main()
