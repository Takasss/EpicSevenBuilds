"""Versão do site na aba Sobre e o bloco do GitHub (admin._versao_do_site)."""
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import admin
from scripts import publicar


class VersaoDoSite(unittest.TestCase):
    def setUp(self):
        self.pasta = tempfile.TemporaryDirectory()
        self.marca = Path(self.pasta.name) / ".publicado"
        self.arquivo_versao = Path(self.pasta.name) / "VERSION"
        admin._VERSAO.update(chave="", valor=None)
        self.relogio = time.time_ns()

    def tearDown(self):
        admin._VERSAO.update(chave="", valor=None)
        self.pasta.cleanup()

    def gravar(self, conteudo, arquivo=None):
        arquivo = arquivo or self.marca
        if isinstance(conteudo, bytes):
            arquivo.write_bytes(conteudo)
        else:
            arquivo.write_text(conteudo, encoding="utf-8")
        # mtime sempre novo: o cache só relê quando data ou tamanho mudam, e
        # duas gravações no mesmo tique do NTFS saíam com o mesmo mtime
        self.relogio += 1_000_000_000
        os.utime(arquivo, ns=(self.relogio, self.relogio))

    def ler(self):
        return admin._versao_do_site(self.marca, self.arquivo_versao)

    def test_le_data_e_commit_do_publicado(self):
        self.gravar(json.dumps({"commit": "e42de2da72" + "0" * 30, "quando": "2026-12-07T19:58:00", "pendentes": []}))
        with patch.object(admin, "REPO_URL", ""):
            versao = self.ler()
        self.assertEqual(versao, {"numero": "", "data": "07/12/2026", "data_en": "Dec 7, 2026",
                                  "data_iso": "2026-12-07", "commit": "e42de2d", "url": ""})

    def test_data_em_ingles_nao_vira_mes_dia(self):
        # 07/12 em inglês seria lido como 12 de julho: o inglês leva o mês por extenso
        for quando, pt, en in (("2026-01-02T00:00:00", "02/01/2026", "Jan 2, 2026"),
                               ("2027-12-31T23:59:59", "31/12/2027", "Dec 31, 2027")):
            self.gravar(json.dumps({"commit": "d" * 40, "quando": quando}))
            versao = self.ler()
            self.assertEqual((versao["data"], versao["data_en"], versao["data_iso"]), (pt, en, quando[:10]))
        for impossivel in ("2026-13-01", "2026-12-00", "2026-02-31", "2026-12-99"):
            self.gravar(json.dumps({"commit": "d" * 40, "quando": impossivel + "T00:00:00"}))
            self.assertEqual(self.ler()["data"], "", impossivel)

    def test_link_do_commit_so_com_repositorio_configurado(self):
        commit = "a" * 40
        self.gravar(json.dumps({"commit": commit, "quando": "2026-12-09T10:00:00"}))
        with patch.object(admin, "REPO_URL", "https://github.com/dono/repo"):
            versao = self.ler()
        self.assertEqual(versao["url"], "https://github.com/dono/repo/commit/" + commit)

    def test_sem_arquivo_ou_ilegivel_vira_desenvolvimento(self):
        vazio = {"numero": "", "data": "", "data_en": "", "data_iso": "", "commit": "", "url": ""}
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

    def test_version_salvo_pelo_powershell_continua_valendo(self):
        # PowerShell 5.1: `Set-Content`/`Out-File -Encoding utf8` gravam BOM;
        # `>` e `Out-File` sem -Encoding gravam UTF-16
        for bruto, numero in (("\ufeff1.0.1\r\n".encode("utf-8"), "1.0.1"), ("1.0.2\r\n".encode("utf-16"), "1.0.2"),
                              (b"\xfe\xff" + "1.0.3".encode("utf-16-be"), "1.0.3")):
            self.gravar(bruto, self.arquivo_versao)
            self.assertEqual(self.ler()["numero"], numero, bruto)
        self.gravar(b"\xff\xfe1", self.arquivo_versao)  # UTF-16 truncado: não derruba a página
        self.assertEqual(self.ler()["numero"], "")

    def test_version_do_repositorio_e_valido(self):
        # lido como o site e o publicar.py leem (BOM e UTF-16 passam)
        numero = admin._texto_de_versao((Path(admin.__file__).parent / "VERSION").read_bytes())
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

    def test_pagina_mostra_numero_data_nos_dois_idiomas_e_commit(self):
        cliente = admin.app.test_client()
        publicado = {"numero": "1.2.3", "data": "07/12/2026", "data_en": "Dec 7, 2026", "data_iso": "2026-12-07",
                     "commit": "e42de2d", "url": "https://github.com/dono/repo/commit/" + "e" * 40}
        with patch.object(admin, "_versao_do_site", return_value=publicado):
            html = cliente.get("/sobre").get_data(as_text=True)
        self.assertIn('<span class="sobre-versao-numero">v1.2.3</span>', html)
        self.assertIn('<time datetime="2026-12-07" data-en="Dec 7, 2026">07/12/2026</time>', html)
        self.assertIn('href="https://github.com/dono/repo/commit/' + "e" * 40 + '"', html)
        self.assertIn(">e42de2d</a>", html)
        self.assertNotIn("Versão de desenvolvimento", html)

        desenvolvimento = {"numero": "1.0.0", "data": "", "data_en": "", "data_iso": "", "commit": "", "url": ""}
        with patch.object(admin, "_versao_do_site", return_value=desenvolvimento):
            html = cliente.get("/sobre").get_data(as_text=True)
        self.assertIn('<span class="sobre-versao-numero">v1.0.0</span>', html)
        self.assertIn('data-en="Development version">Versão de desenvolvimento</span>', html)
        self.assertNotIn("<time ", html)

    def test_texto_do_codigo_aberto_nao_promete_o_que_nao_e(self):
        # nem tudo é MIT (spine-player, arte do jogo) e o decodificador do extrator fica fora do repositório
        with patch.object(admin, "REPO_URL", "https://github.com/dono/repo"):
            html = admin.app.test_client().get("/sobre").get_data(as_text=True)
        inicio = html.index('id="sobre-codigo"')
        bloco = html[inicio:html.index("</section>", inicio)]
        for exagero in ("Cada linha", "Every line", "copiar", " copy"):
            self.assertNotIn(exagero, bloco)
        self.assertIn("material de terceiros", bloco)


class VersaoNaPublicacao(unittest.TestCase):
    """scripts/publicar.py lê o VERSION do commit do mesmo jeito que o admin.py
    e para antes de enviar um número que a aba Sobre não mostraria."""

    def test_le_bom_e_utf16(self):
        self.assertEqual(publicar.texto_de_versao("\ufeff1.0.1\r\n".encode("utf-8")), "1.0.1")
        self.assertEqual(publicar.texto_de_versao("1.0.2\r\n".encode("utf-16")), "1.0.2")
        self.assertEqual(publicar.texto_de_versao(b"1.0.3\n"), "1.0.3")

    def test_para_com_numero_invalido(self):
        for ruim in ("v1.0.0", "1.0.0.0", "versao 1", "<b>1</b>"):
            with self.assertRaises(SystemExit, msg=ruim):
                publicar.conferir_versao(ruim)
        for bom in (None, "1.0", "1.0.0", "12.34.56"):
            publicar.conferir_versao(bom)  # None: commit sem VERSION (anterior a 10/12/2026)

    def test_version_vazio_para_a_publicacao(self):
        # arquivo zerado por engano existe e não é número: o número sumiria da aba Sobre
        for vazio in (b"", b"\xef\xbb\xbf", b"  \r\n", b"\xff\xfe"):
            with self.assertRaises(SystemExit, msg=vazio):
                publicar.conferir_versao(publicar.texto_de_versao(vazio))

    def test_mesmo_formato_do_admin(self):
        self.assertEqual(publicar.VERSAO_VALIDA.pattern, admin._VERSAO_VALIDA.pattern)
        for texto in ("1.0", "1.0.0", "12.34.56", "v1.0.0", "1.0.0.0", "", "1.0.0 ", "١.٠.٠"):
            self.assertEqual(bool(publicar.VERSAO_VALIDA.fullmatch(texto)),
                             bool(admin._VERSAO_VALIDA.fullmatch(texto)), texto)


if __name__ == "__main__":
    unittest.main()
