"""Regressões da auditoria de 28/09/2026.

Sem rede e sem tocar nos dados reais (cache/, overrides, inventário).
"""
import asyncio
import json
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_codex
from e7 import e7_corpus
from e7 import e7_gg
from e7 import e7_index


class RotasTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        for mock in (
            patch.object(admin, "_indice_em_dia"),
            patch.object(admin.e7_visits, "registrar"),
            patch.object(admin, "ARQUIVO_MEU_INVENTARIO", Path(self.tmp.name) / "inventario.json"),
        ):
            mock.start()
            self.addCleanup(mock.stop)
        admin.app.config.update(TESTING=True, SECRET_KEY="isolated-test-key")
        self.client = admin.app.test_client()

    def test_sanitizer_descarta_comentarios_em_vez_de_reinseri_los_como_html(self):
        # o str() de um Comment devolve só o miolo; sem descartar, o miolo voltava como HTML vivo
        for bruto in ("<p>x</p><!--<img src=x onerror=alert(1)>--><p>y</p>",
                      "<!--<img src=x onerror=alert(1)>--><p>y</p>",
                      "<p>a<!--<script>bad()</script>-->b</p>",
                      "<![CDATA[<img src=x onerror=alert(1)>]]><p>y</p>"):
            with self.subTest(bruto=bruto):
                limpo = admin.e7_patch_notes.limpar_html(bruto)
                for proibido in ("onerror", "<script", "<img", "alert(", "bad()"):
                    self.assertNotIn(proibido, limpo)
        self.assertIn("<p>y</p>", admin.e7_patch_notes.limpar_html("<!--c--><p>y</p>"))

    def test_proxy_de_imagem_recusa_barra_invertida_e_controle(self):
        # o urlsplit lê `evil.com\.onstove.com` como onstove.com; o navegador segue para evil.com
        for url in ("https://example.com\\.onstove.com/a.png",
                    "https://d2x8kymwjom7h7.cloudfront.net/a.png\r\nX:1",
                    "https://d2x8kymwjom7h7.cloudfront.net/a\x00.png"):
            with self.subTest(url=url):
                self.assertFalse(admin._url_imagem_permitida(url))
                self.assertEqual(
                    self.client.get("/api/notas/imagem", query_string={"url": url}).status_code, 403)
        # nome de arquivo coreano e espaço continuam valendo
        self.assertTrue(admin._url_imagem_permitida("https://d2x8kymwjom7h7.cloudfront.net/스토브 배너.png"))

    def test_auth_so_revela_o_usuario_a_quem_entrou(self):
        self.assertEqual(self.client.get("/api/auth").get_json(), {"logado": False})
        with self.client.session_transaction() as sess:
            sess["autenticado"] = True
        self.assertEqual(self.client.get("/api/auth").get_json(),
                         {"logado": True, "usuario": admin.ADMIN_USER})

    def test_otimizador_sincrono_recusa_quando_as_vagas_acabaram(self):
        cheio = threading.BoundedSemaphore(2)
        cheio.acquire()
        cheio.acquire()
        with patch.object(admin, "_otimizador_sincrono", cheio):
            self.assertEqual(self.client.post("/api/otimizador/buscar", json={"heroi": "Ran"}).status_code, 429)
            self.assertEqual(self.client.post("/api/otimizador/calcular", json={"heroi": "Ran"}).status_code, 429)

    def test_otimizador_sincrono_devolve_a_vaga_mesmo_com_erro(self):
        vagas = threading.BoundedSemaphore(2)
        with patch.object(admin, "_otimizador_sincrono", vagas), \
                patch.object(admin.e7_optimizer, "otimizar", side_effect=RuntimeError("falhou")), \
                patch.object(admin.e7_optimizer, "run_optimizer", side_effect=RuntimeError("falhou")):
            client = admin.app.test_client()
            with patch.dict(admin.app.config, PROPAGATE_EXCEPTIONS=False):
                client.post("/api/otimizador/buscar", json={"heroi": "Ran"})
                client.post("/api/otimizador/calcular", json={"heroi": "Ran"})
        self.assertTrue(vagas.acquire(blocking=False))
        self.assertTrue(vagas.acquire(blocking=False))


class ModulosTests(unittest.TestCase):
    def test_indice_reconstruido_mantem_os_herois_auto_agrupados(self):
        catalogo = {"Elvira": {}, "Tidal Rift Elvira": {}}
        personagens = {"elvira": {"variacoes": {"a": {"title": "Elvira"}}}}
        indice = e7_index.HeroIndex()
        for _ in range(3):
            indice.construir(catalogo, personagens, {})
            self.assertEqual(indice.irmaos("Tidal Rift Elvira"), ["Elvira", "Tidal Rift Elvira"])

    def test_sem_imagem_de_artefato_preserva_as_skills(self):
        with tempfile.TemporaryDirectory() as pasta:
            arquivo = Path(pasta) / "sem_imagem.json"
            arquivo.write_text(json.dumps({"skills": ["c1001_1"], "artefatos": [], "ts": 1}), encoding="utf-8")
            ja_existe = Path(pasta) / "efa01.webp"
            # imagem de verdade: arquivo que não abre conta como ausente
            from PIL import Image
            Image.new("RGBA", (2, 2)).save(ja_existe, "WEBP")
            e7_codex._lido.cache_clear()
            with patch.object(e7_codex, "ARQ_SEM_IMAGEM", arquivo):
                asyncio.run(e7_codex._icones_de_artefato([("efa01", ja_existe)]))
            gravado = json.loads(arquivo.read_text(encoding="utf-8"))
            e7_codex._lido.cache_clear()
        self.assertEqual(gravado["skills"], ["c1001_1"])
        self.assertEqual(gravado["artefatos"], [])

    def test_temporada_atual_e_a_mais_recente_com_partidas_suficientes(self):
        con = sqlite3.connect(":memory:")
        con.execute("CREATE TABLE partidas (season TEXT, dia TEXT)")

        def encher(temporada, dia, n):
            con.executemany("INSERT INTO partidas VALUES (?,?)", [(temporada, dia)] * n)

        self.assertEqual(e7_corpus.temporada_atual(con), "")                    # acervo vazio
        encher("ss20", "2026-05-01", 900)
        encher("ss21", "2026-09-01", 600)
        self.assertEqual(e7_corpus.temporada_atual(con, minimo=100), "ss21")    # não a mais volumosa
        encher("ss22", "2026-10-02", 30)                                        # recém-aberta
        self.assertEqual(e7_corpus.temporada_atual(con, minimo=100), "ss21")
        encher("ss22", "2026-10-05", 100)
        self.assertEqual(e7_corpus.temporada_atual(con, minimo=100), "ss22")
        encher("sem_temporada", "2030-01-01", 500)                              # nunca vira a atual
        self.assertEqual(e7_corpus.temporada_atual(con, minimo=100), "ss22")
        self.assertEqual(e7_corpus.temporada_atual(con, minimo=10 ** 6), "ss22")  # nenhuma chega: a mais recente

    def test_jogador_desconhecido_nao_rebaixa_os_indices_de_novo(self):
        # Os índices vêm do catálogo por mundo da busca de jogador: cada mundo é
        # baixado uma vez, e nem o MESMO nome nem um nome NOVO inventado baixa de
        # novo. Antes, cada nome desconhecido puxava os cinco (~52 MB).
        from e7 import e7_player_search as busca
        chamadas = []

        class Resposta:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            def raise_for_status(self):
                pass

            async def read(self):
                return json.dumps({"users": [{"nick_nm": "Fulano", "nick_no": 7}]}).encode()

        class Sessao:
            def get(self, url, timeout=None):
                chamadas.append(url)
                return Resposta()

        async def cenario():
            for nome in ("Ninguem Existe", "Ninguem Existe", "Outro Inventado"):
                with self.assertRaises(e7_gg.JogadorNaoEncontrado):
                    await e7_gg.resolver(Sessao(), nome)
            achado = await e7_gg.resolver(Sessao(), "fulano")
            with patch.object(e7_gg, "_resolucoes_ativas", e7_gg.MAX_RESOLUCOES_SIMULTANEAS):
                with self.assertRaises(e7_gg.ResolucaoOcupada):
                    await e7_gg.resolver(Sessao(), "Mais Um")
            return achado

        with tempfile.TemporaryDirectory() as pasta,                 patch.object(e7_gg, "NICKS_FILE", Path(pasta) / "nicks.json"),                 patch.object(busca, "_arquivo", lambda m: Path(pasta) / f"busca_{m}.json"),                 patch.dict(e7_gg._NAO_ENCONTRADOS, clear=True),                 patch.dict(busca._cache, clear=True), patch.dict(busca._indices, clear=True),                 patch.dict(busca._falhou_em, clear=True), patch.dict(busca._tarefas, clear=True),                 patch.dict(os.environ, {"EPIC7_JOGADOR_NICKNO": "", "EPIC7_JOGADOR_WORLD": ""}):
            achado = asyncio.run(cenario())
        self.assertEqual(len(chamadas), len(e7_gg.MUNDOS))      # um download por mundo, no total
        self.assertEqual((achado["nome"], achado["nick_no"]), ("Fulano", "7"))

if __name__ == "__main__":
    unittest.main()
