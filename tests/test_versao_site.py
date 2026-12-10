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
        self.arquivo_versao = Path(self.pasta.name) / "VERSION"
        admin._VERSAO.update(chave="", valor=None)

    def tearDown(self):
        admin._VERSAO.update(chave="", valor=None)
        self.pasta.cleanup()

    def gravar(self, conteudo, arquivo=None):
        arquivo = arquivo or self.marca
        arquivo.write_text(conteudo, encoding="utf-8")
        # mtime de outro instante: o cache relê quando o arquivo muda
        estado = arquivo.stat()
        os.utime(arquivo, ns=(estado.st_atime_ns, estado.st_mtime_ns + 1_000_000_000))

    def ler(self):
        return admin._versao_do_site(self.marca, self.arquivo_versao)

    def test_le_data_e_commit_do_publicado(self):
        self.gravar(json.dumps({"commit": "e42de2da72" + "0" * 30, "quando": "2026-12-07T19:58:00", "pendentes": []}))
        with patch.object(admin, "REPO_URL", ""):
            versao = self.ler()
        self.assertEqual(versao, {"numero": "", "data": "07/12/2026", "commit": "e42de2d", "url": ""})

    def test_link_do_commit_so_com_repositorio_configurado(self):
        commit = "a" * 40
        self.gravar(json.dumps({"commit": commit, "quando": "2026-12-09T10:00:00"}))
        with patch.object(admin, "REPO_URL", "https://github.com/dono/repo"):
            versao = self.ler()
        self.assertEqual(versao["url"], "https://github.com/dono/repo/commit/" + commit)

    def test_sem_arquivo_ou_ilegivel_vira_desenvolvimento(self):
        vazio = {"numero": "", "data": "", "commit": "", "url": ""}
        self.assertEqual(self.ler(), vazio)
        for ruim in ("nao e json", json.dumps({"commit": "<script>", "quando": "2026-12-09"}), json.dumps([1, 2])):
            self.gravar(ruim)
            self.assertEqual(self.ler(), vazio, ruim)

    def test_relê_quando_o_arquivo_muda(self):
        self.gravar(json.dumps({"commit": "b" * 40, "quando": "2026-12-08T10:00:00"}))
        self.assertEqual(self.ler()["commit"], "bbbbbbb")
        self.gravar(json.dumps({"commit": "c" * 40, "quando": "2026-12-09T10:00:00"}))
        self.assertEqual(self.ler()["data"], "09/12/2026")

    def test_numero_vem_do_arquivo_version(self):
        self.gravar("1.2.3\n", self.arquivo_versao)
        self.assertEqual(self.ler()["numero"], "1.2.3")
        self.gravar("1.3\n", self.arquivo_versao)
        self.assertEqual(self.ler()["numero"], "1.3")
        for ruim in ("<b>1</b>", "v1.0.0", "1.0.0.0.0", ""):
            self.gravar(ruim, self.arquivo_versao)
            self.assertEqual(self.ler()["numero"], "", ruim)

    def test_version_do_repositorio_e_valido(self):
        numero = (Path(admin.__file__).parent / "VERSION").read_text(encoding="utf-8").strip()
        self.assertRegex(numero, r"^\d+\.\d+\.\d+$")

    def test_pagina_mostra_bloco_do_github_so_com_repositorio(self):
        cliente = admin.app.test_client()
        with patch.object(admin, "REPO_URL", ""):
            html = cliente.get("/sobre").get_data(as_text=True)
        self.assertNotIn('id="sobre-codigo"', html)
        self.assertIn('id="sobre-versao"', html)
        with patch.object(admin, "REPO_URL", "https://github.com/dono/repo"):
            html = cliente.get("/sobre").get_data(as_text=True)
        self.assertIn('id="sobre-codigo"', html)
        self.assertIn('href="https://github.com/dono/repo"', html)
        # problema vai por issue no GitHub; o site não tem mais formulário nem atalhos
        self.assertNotIn("issues/new", html)
        self.assertNotIn('id="relato-form"', html)


if __name__ == "__main__":
    unittest.main()
