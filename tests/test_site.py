"""Regressões do site.

Sem serviços externos e sem alterar inventário, overrides ou estatísticas reais.
"""
import asyncio
import gzip
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
from concurrent.futures import ThreadPoolExecutor

# Rodado como script (o modo --serve do servidor de testes), o sys.path começa em
# tests/ e `import admin` não acha nada. Com -m a raiz já entra sozinha; somar
# aqui cobre as duas formas de chamar.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from tests.herodata_minimo import ficha_se_faltar
from scripts.converter_spine_webp import nomes_de_pagina


class SiteTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        for mock in (
            patch.object(admin, "_indice_em_dia"),
            patch.object(admin.e7_visits, "registrar"),
            patch.object(admin, "ARQUIVO_MEU_INVENTARIO", Path(self.tmp.name) / "inventario.json"),
            patch.object(admin.e7_overrides, "OVERRIDES_PATH", Path(self.tmp.name) / "overrides.json"),
            patch.object(admin.e7_overrides, "_cache_dados", None),
            patch.object(admin.e7_overrides, "_cache_mtime", 0),
            patch.object(admin.e7_gvg, "ARQUIVO_GVG", Path(self.tmp.name) / "gvg.json"),
            patch.object(admin.e7_garo, "ARQUIVO_GARO", Path(self.tmp.name) / "garo.json"),
            # Com o token no ambiente, /api/status e /api/presenca abrem uma
            # thread que conta os servidores do bot no Discord de verdade.
            patch.dict(os.environ, {"DISCORD_BOT_TOKEN": ""}),
        ):
            mock.start()
            self.addCleanup(mock.stop)
        admin.app.config.update(TESTING=True, SECRET_KEY="isolated-test-key")
        self.client = admin.app.test_client()

    def indice_real(self):
        """Monta o índice de heróis a partir do catálogo em disco. O setUp
        desliga a atualização automática, então sem isto /api/herois responde
        lista vazia e o teste passaria sem ter olhado nada."""
        catalogo, _ = admin.e7_api._load_disk_json(admin.e7_api.HERO_CACHE_FILE)
        if not catalogo:
            self.skipTest("sem cache/herodata.json (vem do scripts/warm_cache.py)")
        admin._montar_indice(catalogo)

    def auth(self):
        with self.client.session_transaction() as sess:
            sess["autenticado"] = True

    def test_extractor_binary_api_authenticates_without_affecting_other_json_routes(self):
        # The global JSON validator must not parse capture bytes before auth.
        result = self.client.post("/api/extractor/decode", data=b"not-json",
                                  content_type="application/vnd.epicseven.capture")
        self.assertEqual(result.status_code, 401)
        self.auth()
        self.assertEqual(self.client.get("/api/extractor/status").status_code, 401)
        self.assertEqual(self.client.post("/api/inventario/sync", data=b"not-json",
                                         content_type="application/json").status_code, 400)

    def test_pages_and_assets(self):
        for path in ("/", "/admin", "/static/public.js", "/static/tools.js", "/static/public.css", "/favicon.ico"):
            with self.subTest(path=path):
                with self.client.get(path) as r:
                    self.assertEqual(r.status_code, 200)
                    self.assertEqual(r.headers["X-Content-Type-Options"], "nosniff")

    def test_template_updates_are_visible_to_running_worker(self):
        from jinja2 import DictLoader
        loader = DictLoader({"reload-check.html": "old"})
        env = admin.app.jinja_env
        with patch.object(env, "loader", loader):
            self.assertEqual(env.get_template("reload-check.html").render(), "old")
            loader.mapping["reload-check.html"] = "new"
            self.assertEqual(env.get_template("reload-check.html").render(), "new")

    def test_timeline_resolves_recent_artifacts_without_compendium_entry(self):
        names = {"efa34": "Flame Dragon's Jewel", "efa01": "Twin Jewel", "efa02": "Twin-Jewel"}
        recent = {"efa34": {"nome": "Flame Dragon's Jewel", "raridade": 5, "classe": "assassin"}}
        ids = ["flame-dragons-jewel", "old-artifact", "twin-jewel", "unreleased-item"]
        entries = [{"herois": [], "artefatos": [{"id": slug} for slug in ids]}]
        with patch.object(admin.e7_codex, "herois", return_value={}), \
             patch.object(admin.e7_codex, "artefatos", return_value={"efw01": {"_id": "old-artifact", "name": "Old Artifact", "rarity": 4}}), \
             patch.object(admin.e7_codex, "nomes_pt", return_value={"artefatos": {"efa34": "Joia do Dragão de Fogo"}}), \
             patch.object(admin.e7_codex, "nomes_en_artefatos", return_value=names), \
             patch.object(admin.e7_codex, "lancamentos", return_value={}), \
             patch.object(admin.e7_codex, "artefatos_do_codex", return_value=recent), \
             patch.object(admin.e7_codex, "linha_do_tempo", return_value=entries), \
             patch.object(admin.e7_image, "icone_artefato_local", side_effect=lambda c: f"/assets/{c}.png"):
            response = self.client.get("/api/codex/timeline")
        self.assertEqual(response.status_code, 200)
        artifacts = response.get_json()["artefatos"]
        self.assertEqual(artifacts[ids[0]], {"codigo": "efa34", "nome": names["efa34"],
                         "nome_pt": "Joia do Dragão de Fogo", "icone": "/assets/efa34.png",
                         "raridade": 5, "classe": "assassin"})
        self.assertEqual(artifacts[ids[1]]["codigo"], "efw01")
        for slug in ids[2:]:
            self.assertEqual(artifacts[slug]["codigo"], "")
            self.assertEqual(artifacts[slug]["icone"], "")

    def test_catalogo_de_artefatos_mostra_lancamento_que_so_o_e7codex_tem(self):
        # A Joia do Dragão Flamejante (efa34), da Mei Lin, saiu em 08/10/2026 e
        # em 16/10 o compêndio ainda não a tinha: a grade a descartava, e só a
        # Mei Lin aparecia como "Novo". Com a carta em disco ela entra, nova e
        # "sem texto"; o que não tem carta segue fora.
        codex = {
            "efa34": {"id": "art0247", "nome": "Flame Dragon's Jewel", "raridade": 5,
                      "classe": "assassin", "data": "2026-10-08",
                      "heroi": {"codigo": "c1191", "nome": "Mei Lin"}},
            "efr40": {"id": "art0240", "nome": "Fora do Fribbels", "raridade": 5,
                      "classe": "ranger", "data": "2026-09-23", "heroi": {}},
            "efw99": {"id": "art0999", "nome": "Sem Carta", "raridade": 5,
                      "classe": "warrior", "data": "2026-09-01", "heroi": {}},
        }
        compendio = {"efw01": {"name": "Old Artifact", "rarity": 5, "role": "warrior", "id": "art0001",
                               "description": "texto", "hero": {"id": "c1001", "name": "Ras"}}}
        catalogo = {"Old Artifact": {"code": "efw01", "rarity": 5},
                    "Flame Dragon's Jewel": {"code": "efa34", "rarity": 5}}
        cartas = {"efw01": "/assets/icons/arti_art0001.webp", "efa34": "/assets/icons/arti_db_efa34.webp",
                  "efr40": "/assets/icons/arti_db_efr40.webp"}
        with patch.object(admin.e7_api, "get_artifact_catalog", AsyncMock(return_value=catalogo)), \
             patch.object(admin, "_get_session", AsyncMock(return_value=None)), \
             patch.object(admin.e7_codex, "artefatos", return_value=compendio), \
             patch.object(admin.e7_codex, "artefatos_do_codex", return_value=codex), \
             patch.object(admin.e7_codex, "nomes_pt", return_value={"artefatos": {"efa34": "Joia do Dragão Flamejante"}}), \
             patch.object(admin.e7_codex, "nomes_en_artefatos", return_value={}), \
             patch.object(admin.e7_codex, "sem_imagem", return_value=set()), \
             patch.object(admin.e7_codex, "timeline_oficial", return_value={}), \
             patch.object(admin.e7_codex, "arte_por_codigo", side_effect=lambda c, i="": cartas.get(c, "")):
            itens = {x["codigo"]: x for x in self.client.get("/api/codex/artefatos").get_json()["itens"]}
            ficha = self.client.get("/api/codex/artefato/efa34")
            sem_carta = self.client.get("/api/codex/artefato/efw99")
        self.assertEqual(sorted(itens), ["efa34", "efr40", "efw01"])
        joia = itens["efa34"]
        self.assertEqual((joia["novo"], joia["com_texto"], joia["heroi"], joia["arte"], joia["nome_pt"]),
                         (True, False, "Mei Lin", cartas["efa34"], "Joia do Dragão Flamejante"))
        self.assertEqual((itens["efr40"]["novo"], itens["efw01"]["novo"], itens["efw01"]["com_texto"]),
                         (False, False, True))
        self.assertEqual(ficha.status_code, 200)
        d = ficha.get_json()
        self.assertEqual((d["nome"], d["efeito"], d["heroi"]["nome"], d["novo"]),
                         ("Flame Dragon's Jewel", "", "Mei Lin", True))
        self.assertEqual(sem_carta.status_code, 404)

    def test_banner_de_estreia_mais_novo_tira_o_selo_do_lancamento_anterior(self):
        # 26/11/2026: o banner da Cecília Coelhinha (c5002) já estava no ar,
        # mas o e7codex ainda tinha a Mei Lin (c1191, 08/10) como lançamento
        # mais recente, e as duas ficavam com o selo Novo.
        import datetime as dt
        import time as relogio
        agora = relogio.time() * 1000
        dia = 86400000
        antes = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=40)).strftime("%Y-%m-%d")
        hoje = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
        oficial = {"itens": [{"inicio": agora - dia / 2, "fim": agora + 20 * dia,
                              "herois": [{"id": "ceci", "novo": True}],
                              "artefatos": [{"id": "art-c", "novo": True}]}],
                   "herois": {"ceci": {"codigo": "c5002"}},
                   "artefatos": {"art-c": {"codigo": "efh30"}}}
        with patch.object(admin.e7_codex, "timeline_oficial", return_value=oficial),              patch.object(admin.e7_codex, "lancamentos", return_value={"c1191": {"data": antes}}),              patch.object(admin.e7_codex, "artefatos_do_codex", return_value={"efa99": {"data": antes}}):
            self.assertEqual(admin._estado_de_lancamento(), ({"c5002"}, set()))
            self.assertEqual(admin._estado_de_artefato(), ({"efh30"}, set()))
        # e7codex já com a estreia datada: o banner do mesmo lançamento não
        # derruba ninguém e os dois códigos convivem
        with patch.object(admin.e7_codex, "timeline_oficial", return_value=oficial),              patch.object(admin.e7_codex, "lancamentos", return_value={"c5002": {"data": hoje}}):
            self.assertEqual(admin._estado_de_lancamento(), ({"c5002"}, set()))

    def test_heroi_so_com_ficha_oficial_entra_no_indice(self):
        # 02/12/2026: o e7codex tirou o `announced` da Cecília Coelhinha Maid
        # (c5002) sem pôr `released`, e o compêndio ainda não a tinha. Ela
        # sumia de Personagens com o banner de estreia no ar.
        oficial = {"herois": {
            "bunny-girl-maid-cecilia": {"codigo": "c5002", "nome": "Bunny Girl Maid Cecilia",
                                        "raridade": 5, "ficha": {"attribute": "wind", "role": "manauser",
                                                                 "zodiac": "crab", "rarity": 5}},
            "sem-ficha": {"codigo": "c9999", "nome": "Sem Ficha"}}}
        with patch.object(admin.e7_codex, "herois", return_value={}),              patch.object(admin.e7_codex, "lancamentos",
                          return_value={"c5002": {"data": "", "anunciado": False, "nome": "Bunny Girl Maid Cecilia"}}),              patch.object(admin.e7_codex, "timeline_oficial", return_value=oficial):
            juntos = admin._completar_com_o_compendio({"Ras": {"code": "c1001", "name": "Ras"}})
        ceci = juntos["Bunny Girl Maid Cecilia"]
        self.assertEqual((ceci["code"], ceci["rarity"], ceci["attribute"], ceci["role"], ceci["zodiac"]),
                         ("c5002", 5, "wind", "manauser", "crab"))
        self.assertNotIn("Sem Ficha", juntos)
        self.assertIn("Ras", juntos)

    def test_ficha_sabe_quais_herois_o_samuh_tem_equipados(self):
        # a ponte "Ver a build do Samuh" só aparece para herói com equipamento
        # no arquivo; o arquivo é relido só quando muda
        import json as _json
        import tempfile as _tmp
        with _tmp.TemporaryDirectory() as pasta:
            arquivo = Path(pasta) / "samuh-builds.json"
            arquivo.write_text(_json.dumps({"personagens": {
                "c1001": {"nome": "Ras", "copias": [{"pecas": [{"slot": "Weapon"}]}]},
                "c1002": {"nome": "Sem Peca", "copias": [{"pecas": []}]},
                "c1003": {"nome": "Sem Copia", "copias": []},
                "c1004": "lixo"}}), encoding="utf-8")
            with patch.object(admin, "STATIC_DIR", Path(pasta)), \
                 patch.dict(admin._SAMUH_HEROIS, {"chave": None, "nomes": frozenset()}):
                self.assertEqual(admin._herois_do_samuh(), frozenset({"Ras"}))
                arquivo.write_text("{quebrado", encoding="utf-8")
                os.utime(arquivo, ns=(1, 1))
                self.assertEqual(admin._herois_do_samuh(), frozenset())
                arquivo.unlink()
                self.assertEqual(admin._herois_do_samuh(), frozenset())

    def test_estreia_com_banner_por_vir_e_anuncio(self):
        import time as relogio
        agora = relogio.time() * 1000
        dia = 86400000
        oficial = {"itens": [{"inicio": agora + 3 * dia, "fim": agora + 24 * dia,
                              "herois": [{"id": "ceci", "novo": True}], "artefatos": []}],
                   "herois": {"ceci": {"codigo": "c5002"}}}
        with patch.object(admin.e7_codex, "timeline_oficial", return_value=oficial),              patch.object(admin.e7_codex, "lancamentos", return_value={}):
            self.assertEqual(admin._estado_de_lancamento(), (set(), {"c5002"}))
        # com o banner já no ar deixa de ser anúncio e vira Novo
        oficial["itens"][0]["inicio"] = agora - dia
        with patch.object(admin.e7_codex, "timeline_oficial", return_value=oficial),              patch.object(admin.e7_codex, "lancamentos", return_value={"c5002": {"anunciado": True}}):
            self.assertEqual(admin._estado_de_lancamento(), ({"c5002"}, set()))

    def test_novo_fica_ate_o_proximo_lancamento(self):
        # Regra do Taka (02/12/2026): o selo Novo só sai quando outro herói ou
        # artefato é lançado. Com o banner da Cecília já fechado, o selo não
        # pode voltar para a Mei Lin, o último lançamento que o e7codex datou.
        import datetime as dt
        import time as relogio
        agora = relogio.time() * 1000
        dia = 86400000
        antes = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=60)).strftime("%Y-%m-%d")
        oficial = {"itens": [{"inicio": agora - 40 * dia, "fim": agora - 19 * dia,
                              "herois": [{"id": "ceci", "novo": True}],
                              "artefatos": [{"id": "art-c", "novo": True}]}],
                   "herois": {"ceci": {"codigo": "c5002"}},
                   "artefatos": {"art-c": {"codigo": "efh30"}}}
        with patch.object(admin.e7_codex, "timeline_oficial", return_value=oficial),              patch.object(admin.e7_codex, "lancamentos", return_value={"c1191": {"data": antes}}),              patch.object(admin.e7_codex, "artefatos_do_codex", return_value={"efa34": {"data": antes}}):
            self.assertEqual(admin._estado_de_lancamento(), ({"c5002"}, set()))
            self.assertEqual(admin._estado_de_artefato(), ({"efh30"}, set()))
        # saiu outro (só no e7codex, sem banner): o selo passa para ele
        hoje = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
        with patch.object(admin.e7_codex, "timeline_oficial", return_value=oficial),              patch.object(admin.e7_codex, "lancamentos", return_value={"c1191": {"data": antes}, "c1200": {"data": hoje}}):
            self.assertEqual(admin._estado_de_lancamento(), ({"c1200"}, set()))
        # anunciado ainda não é lançamento: não tira o selo de ninguém
        with patch.object(admin.e7_codex, "timeline_oficial", return_value=oficial),              patch.object(admin.e7_codex, "lancamentos", return_value={"c1201": {"anunciado": True}}):
            self.assertEqual(admin._estado_de_lancamento(), ({"c5002"}, {"c1201"}))

    def test_catalogo_de_artefatos_usa_a_ficha_oficial_e_o_banner(self):
        # A Grandiosidade da Chefe (efk26) saiu em 05/11/2026 e em 24/11 nem o
        # compêndio nem o e7codex a tinham; o Serviço Oculto (efh30) estava
        # anunciado para 26/11. Os dois só existiam na ficha oficial.
        import time as relogio
        agora = relogio.time() * 1000
        dia = 86400000
        oficial = {
            "itens": [
                {"tipo": "covenant", "inicio": agora - 10 * dia, "fim": agora + 2 * dia,
                 "herois": [{"id": "dona-k", "novo": True}], "artefatos": [{"id": "art-k", "novo": True}]},
                {"tipo": "covenant", "inicio": agora + 2 * dia, "fim": agora + 23 * dia,
                 "herois": [{"id": "dona-h", "novo": True}], "artefatos": [{"id": "art-h", "novo": True}]},
            ],
            "herois": {"dona-k": {"codigo": "c7016", "nome": "Dona K"}},
            "artefatos": {
                "art-k": {"nome": "Art K", "codigo": "efk26", "raridade": 5, "classe": "knight",
                          "heroi": "dona-k", "efeito_en": "K {{variable}}", "efeito_pt": "K pt {{variable}}",
                          "valores": [[0.025, 0.05]], "status_base": {"att": 9, "max_hp": 76},
                          "historia_pt": "história K", "efeitos_comuns": []},
                "art-h": {"nome": "Art H", "codigo": "efh30", "raridade": 5, "classe": "manauser",
                          "heroi": "dona-h", "efeito_en": "H {{variable}}", "efeito_pt": "H pt {{variable}}",
                          "valores": [[0.008, 0.016]], "status_base": {"att": 9, "max_hp": 76},
                          "historia_pt": "história H", "efeitos_comuns": []},
            },
        }
        cartas = {"efh30": "/static/artefatos/arti_db_efh30.webp"}
        with patch.object(admin.e7_api, "get_artifact_catalog", AsyncMock(return_value={})), \
             patch.object(admin, "_get_session", AsyncMock(return_value=None)), \
             patch.object(admin.e7_codex, "artefatos", return_value={}), \
             patch.object(admin.e7_codex, "artefatos_do_codex", return_value={}), \
             patch.object(admin.e7_codex, "herois", return_value={}), \
             patch.object(admin.e7_codex, "lancamentos", return_value={"c5002": {"apelido": "dona-h", "nome": "Dona H", "anunciado": True}}), \
             patch.object(admin.e7_codex, "nomes_pt", return_value={"artefatos": {"efh30": "Art H pt"}}), \
             patch.object(admin.e7_codex, "nomes_en_artefatos", return_value={}), \
             patch.object(admin.e7_codex, "sem_imagem", return_value=set()), \
             patch.object(admin.e7_codex, "timeline_oficial", return_value=oficial), \
             patch.object(admin.e7_codex, "arte_por_codigo", side_effect=lambda c, i="": cartas.get(c, "")):
            itens = {x["codigo"]: x for x in self.client.get("/api/codex/artefatos").get_json()["itens"]}
            ficha_h = self.client.get("/api/codex/artefato/efh30").get_json()
            ficha_k = self.client.get("/api/codex/artefato/efk26?idioma=en").get_json()
        self.assertEqual(sorted(itens), ["efh30", "efk26"])
        self.assertEqual((itens["efh30"]["anunciado"], itens["efh30"]["novo"], itens["efh30"]["com_texto"]),
                         (True, False, True))
        self.assertEqual((itens["efk26"]["anunciado"], itens["efk26"]["novo"]), (False, True))
        self.assertEqual((itens["efh30"]["heroi"], itens["efh30"]["arte"], itens["efh30"]["nome_pt"]),
                         ("Dona H", cartas["efh30"], "Art H pt"))
        self.assertEqual((ficha_h["efeito"], ficha_h["valores"], ficha_h["status"]["base"],
                          ficha_h["historia"], ficha_h["heroi"]["nome"], ficha_h["heroi"]["codigo"]),
                         ("H pt {{variable}}", [[0.008, 0.016]], {"att": 9, "max_hp": 76}, "história H",
                          "Dona H", "c5002"))
        self.assertEqual((ficha_k["efeito"], ficha_k["heroi"]["nome"]), ("K {{variable}}", "Dona K"))

    def test_carta_versionada_so_para_codigo_com_arquivo(self):
        # static/artefatos mora só no servidor: a pasta é montada num temporário
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            pasta = raiz / "static" / "artefatos"
            pasta.mkdir(parents=True)
            for nome in ("arti_db_efh30.webp", "arti_db_efh30_1x.webp"):
                (pasta / nome).write_bytes(b"RIFF")
            with patch.object(admin.e7_codex, "PASTA_CARTAS_VERSIONADAS", pasta), \
                 patch.object(admin.e7_image, "__file__", str(raiz / "e7" / "e7_image.py")):
                self.assertEqual(admin.e7_codex.carta_versionada("efh30"), "/static/artefatos/arti_db_efh30.webp")
                self.assertEqual(admin.e7_image.versao_1x_url("/static/artefatos/arti_db_efh30.webp"),
                                 "/static/artefatos/arti_db_efh30_1x.webp")
                for codigo in ("efzz9", "../x", ""):
                    self.assertEqual(admin.e7_codex.carta_versionada(codigo), "")

    def test_espelho_de_lancamentos_guarda_o_dono_do_artefato(self):
        respostas = {
            "/data/units.json": [{"kind": "unit", "base_id": "c1191", "hero_name": "Mei Lin",
                                  "released": "2026-10-08"}],
            "/data/artifacts.json": [
                {"id": "art0247", "name": "Flame Dragon's Jewel", "rarity": 5, "role": "assassin",
                 "new_since": "2026-10-08", "art_full": "assets/_artifacts/art0247_fu.png",
                 "owner_units": [{"id": "c1191_1", "base_id": "c1191", "name": "Mei Lin"}]},
                {"id": "art0001", "name": "Old Artifact", "rarity": 5, "role": "warrior"}],
        }

        class Resposta:
            def __init__(self, corpo):
                self.status, self.corpo = 200, corpo
            async def __aenter__(self):
                return self
            async def __aexit__(self, *erro):
                return False
            async def json(self, content_type=None):
                return self.corpo

        class Sessao:
            def get(self, url, **_):
                return Resposta(next(v for k, v in respostas.items() if url.endswith(k)))

        gravado = {}
        codex = admin.e7_codex
        with patch.object(codex, "_codigo_oficial_de_artefato_por_nome",
                          return_value={"Flame Dragon's Jewel": "efa34", "Old Artifact": "efw01"}), \
             patch.object(codex, "_gravar", side_effect=lambda arq, dados: gravado.update(dados)):
            asyncio.run(codex._espelhar_lancamentos(Sessao()))
        self.assertEqual(gravado["artefatos"]["efa34"]["heroi"], {"codigo": "c1191", "nome": "Mei Lin"})
        self.assertEqual(gravado["artefatos"]["efw01"]["heroi"], {})

    def test_gzip_respects_quality_zero(self):
        with self.client.get("/static/public.js", headers={"Accept-Encoding": "gzip;q=0, identity"}) as r:
            self.assertNotIn("Content-Encoding", r.headers)
            self.assertIn("Accept-Encoding", r.vary)

    def test_javascript_is_compressed_and_revalidates(self):
        with self.client.get("/static/public.js", headers={"Accept-Encoding": "gzip"}) as r:
            self.assertEqual(r.headers.get("Content-Encoding"), "gzip")
            original = Path("static/public.js").read_bytes()
            self.assertEqual(gzip.decompress(r.data), original)
            self.assertLess(len(r.data), len(original) * 0.4)
            etag = r.headers["ETag"]
            self.assertTrue(etag.startswith('W/'))
        with self.client.get("/static/public.js", headers={"If-None-Match": etag, "Accept-Encoding": "identity"}) as r:
            self.assertEqual(r.status_code, 304)
            self.assertEqual(r.data, b"")
            self.assertIn("Accept-Encoding", r.vary)

    def test_compression_cache_reused(self):
        # Arquivo de /static passou a ser guardado por (caminho, data, tamanho)
        # em vez de pelo conteúdo cru, então o reaproveitamento se mede no
        # `_GZIP_ARQUIVO`. O `_gzip_static` continua atendendo o resto.
        admin._GZIP_ARQUIVO.clear()
        for _ in range(2):
            with self.client.get("/static/public.css", headers={"Accept-Encoding": "gzip"}) as r:
                self.assertEqual(r.status_code, 200)
        self.assertEqual(len(admin._GZIP_ARQUIVO), 1)

    def test_json_estatico_tambem_reaproveita_a_compressao(self):
        # Antes, `application/json` era excluído do cache de gzip e o
        # samuh-builds.json (634 KB) era recomprimido a cada visitante novo —
        # 5,8 ms de CPU na thread que atendia a visita.
        admin._GZIP_ARQUIVO.clear()
        for _ in range(2):
            with self.client.get("/static/samuh-builds.json", headers={"Accept-Encoding": "gzip"}) as r:
                self.assertEqual(r.status_code, 200)
                self.assertEqual(r.headers.get("Content-Encoding"), "gzip")
        self.assertEqual(len(admin._GZIP_ARQUIVO), 1)
        original = Path("static/samuh-builds.json").read_bytes()
        self.assertEqual(gzip.decompress(r.data), original)

    def test_marca_interna_do_estatico_nao_vaza(self):
        # A rota /static usa esse cabeçalho para avisar o after_request; ele
        # tem que ser consumido lá e nunca chegar ao navegador.
        with self.client.get("/static/public.css", headers={"Accept-Encoding": "gzip"}) as r:
            self.assertNotIn("X-Arquivo-Estatico", r.headers)

    def test_unversioned_script_revalidates(self):
        with self.client.get("/static/public.js") as r:
            self.assertEqual(r.cache_control.max_age, 0)
        with self.client.get("/static/public.js?v=revision") as r:
            self.assertEqual(r.cache_control.max_age, 2592000)

    def test_manifestos_de_midias_revalidam_e_video_tem_fonte_limitada(self):
        for arquivo in ("builds-media.json", "animations.json"):
            with self.client.get("/static/" + arquivo) as r:
                self.assertEqual(r.status_code, 200)
                self.assertEqual(r.cache_control.max_age, 0)
        with self.client.get("/") as r:
            self.assertIn("media-src 'self' https://e7codex.com;", r.headers["Content-Security-Policy"])

    def test_json_requires_object(self):
        for body in ('[1]', '"texto"', '1', 'true', 'null', '{invalido'):
            with self.subTest(body=body):
                r = self.client.post("/api/login", data=body, content_type="application/json")
                self.assertEqual(r.status_code, 400)
                self.assertIn("erro", r.json)

    def test_unicode_credentials(self):
        with patch.object(admin, "ADMIN_USER", "usuário"), patch.object(admin, "ADMIN_SENHA", "senha-çã"):
            r = self.client.post("/api/login", json={"usuario": "usuário", "senha": "senha-çã"})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(self.client.get("/api/auth").json["logado"])

    def test_nonfinite_json_rejected(self):
        for value in ("NaN", "Infinity", "-Infinity", "1e999"):
            r = self.client.post("/api/otimizador/buscar", data='{"heroi":"Ran","heroi_bonus":{"atk":' + value + '}}', content_type="application/json")
            self.assertEqual(r.status_code, 400)

    def test_optimizer_rejects_invalid_nested_data(self):
        for changes in ({"filtros": [1]}, {"metas": "ruim"}, {"itens": [1]}, {"sets": [1]},
                        {"heroi_bonus": {"atk": "Infinity"}}, {"filtros": {"spd": {"min": "NaN"}}},
                        {"itens": [{"main_stat": {"value": "erro"}}]},
                        {"itens": [{"level": "noventa"}]}, {"mains_por_slot": {"Ring": 3}}):
            with self.subTest(changes=changes):
                r = self.client.post("/api/otimizador/buscar", json={"heroi": "Ran", **changes})
                self.assertEqual(r.status_code, 400)

    def test_old_optimizer_route_is_gone(self):
        # o modelo antigo (distância até a meta) saiu em 12/2026; a tela usa só o buscar
        r = self.client.post("/api/otimizador/calcular", json={"heroi": "Ran"})
        self.assertIn(r.status_code, (404, 405))

    def test_optimizer_valid_build_is_strict_json(self):
        with ficha_se_faltar():
            r = self.client.post("/api/otimizador/buscar", json={
                "heroi": "Ran", "itens": admin.e7_optimizer.get_sample_inventory(),
                "filtros": {"spd": {"min": 200}}, "max_resultados": 2,
            })
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json["resultado"]["builds"])
        json.dumps(r.json, allow_nan=False)

    def test_owner_routes_require_auth(self):
        self.assertEqual(self.client.get("/api/inventario/meu").status_code, 401)
        self.assertEqual(self.client.post("/api/inventario/sync", json={"itens": []}).status_code, 401)
        self.assertEqual(self.client.post("/api/garo/submit", json={}).status_code, 401)
        # Sem isso, visitante manda uma URL em "featured_artifact.icon" e o
        # servidor busca essa URL para montar a prévia — um SSRF sem sessão.
        self.assertEqual(self.client.post("/api/preview/Ran", json={}).status_code, 401)

    def test_online_conta_visitante_e_ignora_local_e_robo(self):
        """O "online agora" tem o mesmo buraco que já inflou o contador de
        únicos em 04/09/2026: sem o header do túnel, todo acesso local vira
        127.0.0.1 e contaria o painel sendo mexido como se fosse visitante."""
        self.auth()
        admin.e7_visits._presentes.clear()
        self.assertEqual(self.client.get("/api/online").json["agora"], 0)

        def pulso(ip, ua="Mozilla/5.0 (Windows NT 10.0) Chrome/140"):
            return self.client.post("/api/presenca", json={},
                                    headers={"CF-Connecting-IP": ip, "User-Agent": ua})

        # o pulso devolve o mesmo corpo de /api/status (um pedido no lugar de dois)
        primeiro = pulso("203.0.113.55")
        self.assertEqual(primeiro.status_code, 200)
        self.assertEqual(set(primeiro.get_json()), set(self.client.get("/api/status").get_json()))
        pulso("203.0.113.55")                          # segunda aba da mesma pessoa
        pulso("198.51.100.7", "Mozilla/5.0 Safari/17")
        pulso("127.0.0.1")                             # painel aberto na própria máquina
        pulso("203.0.113.99", "curl/8.4")              # rastreador
        self.assertEqual(self.client.get("/api/online").json["agora"], 2)

        # quem fechou a aba para de pulsar e sai sozinho quando a janela vence
        for marca, (visto, aba) in admin.e7_visits._presentes.items():
            admin.e7_visits._presentes[marca] = (visto - admin.e7_visits.JANELA_ONLINE - 1, aba)
        pulso("198.51.100.7", "Mozilla/5.0 Safari/17")
        self.assertEqual(self.client.get("/api/online").json["agora"], 1)

    def test_online_so_aparece_para_quem_entrou(self):
        self.assertEqual(self.client.get("/api/online").status_code, 401)

    def test_inventory_sync_is_atomic(self):
        self.auth()
        original = [{"slot": "Weapon", "name": "Antiga"}]
        path = admin.ARQUIVO_MEU_INVENTARIO
        path.write_text(json.dumps(original))
        with patch.object(Path, "replace", side_effect=OSError("simulated failure")):
            with self.assertRaises(OSError):
                self.client.post("/api/inventario/sync", json={"itens": []})
        self.assertEqual(json.loads(path.read_text()), original)
        self.assertFalse(list(path.parent.glob("*.tmp")))
        r = self.client.post("/api/inventario/sync", json={"itens": original})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.client.get("/api/inventario/meu").json["itens"], original)

    def test_invalid_override_types_rejected(self):
        with admin.app.test_request_context():
            for data in ({"stats": [1]}, {"artifacts": [1]}, {"featured_artifact": {"icon": 2}},
                         {"set_combos": [{"set_names": [3]}]}, {"stats": {"atk": "Infinity"}}):
                with self.subTest(data=data), self.assertRaises(admin.BadRequest):
                    admin._limpar_edicao(data)

    def test_gvg_boolean_cannot_be_string(self):
        for value in ("false", 0, None):
            r = self.client.post("/api/gvg/submit", json={"vitoria": value})
            self.assertEqual(r.status_code, 400)

    def test_image_proxy_rejects_deceptive_domains(self):
        for url in ("https://evilonstove.com/a.png", "https://onstove.com.evil.test/a.png",
                    "https://user@onstove.com/a.png", "http://onstove.com:9000/a.png", "https://[invalid/a.png"):
            with self.subTest(url=url):
                self.assertEqual(self.client.get("/api/notas/imagem", query_string={"url": url}).status_code, 403)
        self.assertTrue(admin._url_imagem_permitida("https://img.onstove.com/a.png"))

    def test_proxy_redirect_is_validated(self):
        with self.assertRaises(ValueError):
            admin._RedirecionamentoImagem().redirect_request(None, None, 302, "", {}, "http://127.0.0.1/private")

    def test_request_size_limit(self):
        with patch.dict(admin.app.config, MAX_CONTENT_LENGTH=64):
            r = self.client.post("/api/login", data='{"padding":"' + "x" * 100 + '"}', content_type="application/json")
        self.assertEqual(r.status_code, 413)
        self.assertIn("erro", r.json)

    def test_failed_override_write_does_not_change_cache(self):
        ov = admin.e7_overrides
        ov.salvar("Ran", {"stats": {"avg_atk": 1000}})
        with patch.object(Path, "replace", side_effect=OSError("simulated failure")):
            with self.assertRaises(OSError):
                ov.salvar("Ran", {"stats": {"avg_atk": 9999}})
        self.assertEqual(ov.obter("Ran")["stats"]["avg_atk"], 1000)
        self.assertEqual(json.loads(ov.OVERRIDES_PATH.read_text())["Ran"]["stats"]["avg_atk"], 1000)

    def test_concurrent_override_writes_keep_all_heroes(self):
        ov = admin.e7_overrides
        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(lambda i: ov.salvar(f"hero-{i}", {"stats": {"avg_atk": i}}), range(20)))
        self.assertEqual(len(ov.carregar()), 20)

    def test_icone_do_override_so_aceita_endereco_do_catalogo(self):
        # O ícone vira download do bot e do /api/preview, e o fim da URL vira
        # nome de arquivo: URL livre baixava de qualquer host e, com `\..\`,
        # gravava fora de cache/assets.
        catalogo = admin.e7_api.ARTIFACT_ICON_TEMPLATE.format(code="efk21")
        for icone in (catalogo, "/assets/icons/artifact_efk21_ico.webp",
                      "https://fribbels.github.io/e7/assets/artifacts/efk21_ico.png"):
            with self.subTest(icone=icone):
                edicao = admin._limpar_edicao({"featured_artifact": {"name": "3F", "icon": icone}})
                self.assertEqual(edicao["featured_artifact"]["icon"], icone)
        for icone in ("https://atacante.example/a\\..\\..\\windows\\daily_explorer.bat",
                      "http://static.smilegatemegaport.com/x/efk21_ico.png",
                      "https://127.0.0.1:8711/static/x.png",
                      "https://static.smilegatemegaport.com/../x.png",
                      "https://static.smilegatemegaport.com.atacante.example/x/efk21_ico.png",
                      "javascript:alert(1)"):
            with self.subTest(icone=icone):
                with self.assertRaises(admin.BadRequest):
                    admin._limpar_edicao({"artifacts": [{"name": "3F", "icon": icone, "pct": 10}]})

    def test_cache_de_icone_recusa_nome_que_sai_da_pasta(self):
        class SemRede:
            def get(self, *a, **k):
                raise AssertionError("não devia baixar nada")
        for chave in ("artifact_a\\..\\..\\x.bat", "../x.png", "a/b.png", ".oculto.png", "x" * 200):
            with self.subTest(chave=chave):
                self.assertIsNone(asyncio.run(admin.e7_image._cached_image(SemRede(), "https://x/y.png", chave)))

    def test_nome_de_jogador_fora_do_tamanho_nao_vai_a_api(self):
        with patch.object(admin.e7_gg, "analisar", side_effect=AssertionError("não devia buscar")):
            for nome in ("a", "x" * 65):
                with self.subTest(n=len(nome)):
                    self.assertEqual(self.client.get(f"/api/jogador/{nome}").status_code, 400)


    # --- Ficha do personagem: animação idle, base de atributos e ícones de set ---
    def test_spine_json_desce_comprimido_e_descomprimido(self):
        """O esqueleto mora em disco como .json.gz e é pedido como .json. Quem
        anuncia gzip recebe o arquivo como está; quem não anuncia recebe JSON
        legível, nunca bytes comprimidos sem aviso."""
        rig = next((p.parent.name for p in admin.SPINE_DIR.glob("*/*.json.gz")), None)
        if not rig:
            self.skipTest("nenhum rig em cache/assets/spine (vem do scripts/download_animations.py)")
        caminho = f"/assets/spine/{rig}/{rig}.json"
        with self.client.get(caminho, headers={"Accept-Encoding": "gzip"}) as r:
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.headers.get("Content-Encoding"), "gzip")
            self.assertTrue(r.mimetype.startswith("application/json"))
            esqueleto = json.loads(gzip.decompress(r.data))
        with self.client.get(caminho, headers={"Accept-Encoding": "identity"}) as r:
            self.assertEqual(r.status_code, 200)
            self.assertNotIn("Content-Encoding", r.headers)
            self.assertEqual(json.loads(r.data), esqueleto)
        self.assertTrue(esqueleto.get("animations"))

    def test_ultimate_descontinuada_retorna_404(self):
        """URLs antigas da ferramenta removida não voltam a servir arquivos."""
        for caminho in ("/static/cutscene-demo.html", "/static/cutscene-demo.js",
                        "/assets/icons/cutscene-demo/salome/layers.json"):
            for headers in ({}, {"CF-Connecting-IP": "203.0.113.9"}, {"CF-Ray": "abc"}):
                with self.subTest(caminho=caminho, headers=headers), \
                        self.client.get(caminho, headers=headers) as r:
                    self.assertEqual(r.status_code, 404)
            with self.subTest(caminho=caminho, origem="ip de fora"), \
                    self.client.get(caminho, environ_base={"REMOTE_ADDR": "203.0.113.9"}) as r:
                self.assertEqual(r.status_code, 404)
        with self.client.get("/static/pve.js", headers={"CF-Connecting-IP": "203.0.113.9"}) as r:
            self.assertEqual(r.status_code, 200)

    def test_spine_nao_serve_nada_fora_da_pasta(self):
        for caminho in ("/assets/spine/../../admin.py", "/assets/spine/..%2f..%2fadmin.py",
                        "/assets/spine/nao-existe/nao-existe.json"):
            with self.subTest(caminho=caminho), self.client.get(caminho) as r:
                self.assertEqual(r.status_code, 404)

    def test_manifesto_so_aponta_para_rig_presente_em_disco(self):
        """A ficha desenha a animação a partir do manifesto. Um apontamento para
        rig que não está em disco vira personagem em branco no lugar da arte."""
        caminho = Path("static/animations.json")
        if not caminho.is_file():
            self.skipTest("sem manifesto (vem do scripts/download_animations.py)")
        manifesto = json.loads(caminho.read_text(encoding="utf-8"))
        self.assertEqual(manifesto["versao"], 1)
        for codigo, rig in manifesto["por_heroi"].items():
            self.assertIn(rig, manifesto["rigs"], codigo)
        for rig, meta in manifesto["rigs"].items():
            self.assertTrue(meta["animacoes"], rig)
        # O manifesto está no git, mas os rigs ficam em cache/assets/spine,
        # fora do git. Numa cópia nova não há nenhum; com algum em disco, a
        # falta de outro é falha de verdade.
        if not any(admin.SPINE_DIR.glob("*/*.json.gz")):
            self.skipTest("nenhum rig em cache/assets/spine (vem do scripts/download_animations.py)")
        for rig in manifesto["rigs"]:
            if rig.endswith("_jogo"):
                # Rig local de static/jogo/spine (só no servidor): o atlas
                # cita as páginas .webp, sem .png ao lado.
                pasta = admin.SPINE_JOGO_DIR / rig
                atlas = (pasta / f"{rig}.atlas").read_bytes()
                arquivos = [f"{rig}.json.gz"] + [n.partition("?")[0] for n in nomes_de_pagina(atlas)]
            else:
                pasta = admin.SPINE_DIR / rig
                arquivos = [f"{rig}.json.gz", f"{rig}.atlas", f"{rig}.png"]
            for arquivo in arquivos:
                self.assertTrue((pasta / arquivo).is_file(), arquivo)

    def test_manifesto_registra_a_pele_do_rosto(self):
        """A ficha escolhe a pele `normal` para o personagem não aparecer sem
        olhos: a pele `default` destes rigs traz o corpo e deixa o rosto nas
        peles de expressão. A aba lê essa lista do manifesto."""
        caminho = Path("static/animations.json")
        if not caminho.is_file():
            self.skipTest("sem manifesto (vem do scripts/download_animations.py)")
        manifesto = json.loads(caminho.read_text(encoding="utf-8"))
        rigs, por_heroi = manifesto["rigs"], manifesto["por_heroi"]
        com_rosto = [c for c, rig in por_heroi.items() if "normal" in (rigs[rig].get("peles") or [])]
        self.assertGreater(len(com_rosto), len(por_heroi) * 0.9,
                           "quase todo herói tem a pele do rosto; muito menos indica manifesto velho")

    def test_manifesto_traz_a_caixa_de_cada_rig(self):
        """Enquadramento inicial e formato do palco saem daqui; sem a caixa a
        aba cairia na medida automática do runtime, que conta anexo invisível
        longe do corpo e encolhe o personagem."""
        caminho = Path("static/animations.json")
        if not caminho.is_file():
            self.skipTest("sem manifesto (vem do scripts/download_animations.py)")
        rigs = json.loads(caminho.read_text(encoding="utf-8"))["rigs"]
        for rig, meta in rigs.items():
            self.assertGreater(meta.get("largura", 0), 0, rig)
            self.assertGreater(meta.get("altura", 0), 0, rig)

    def test_catalogo_publica_o_codigo_do_heroi(self):
        """Sem o código a ficha não acha nem o rig nem a base de atributos: os
        dois são indexados por código, e o catálogo só trazia o nome."""
        self.indice_real()
        with self.client.get("/api/herois") as r:
            catalogo = r.get_json()
        self.assertTrue(catalogo)
        self.assertTrue(all(h["codigo"] for h in catalogo))

    def test_base_de_atributos_cobre_o_catalogo(self):
        self.indice_real()
        with self.client.get("/api/herois/base") as r:
            self.assertEqual(r.status_code, 200)
            bases = r.get_json()
        with self.client.get("/api/herois") as r:
            codigos = [h["codigo"] for h in r.get_json()]
        # Herói que só o compêndio conhece não tem base, e isso é esperado: a
        # base sai do herodata do fribbels, que atrasa dias depois do
        # lançamento (parado desde 03/09 quando o Haru saiu, em 17/09). Eles
        # entram na lista assim mesmo, com a ficha escondendo o bloco de
        # status. O que o teste continua garantindo é que ninguém **com**
        # herodata perca a base — que é o caso que apagaria o ganho do
        # equipamento numa ficha que hoje o mostra.
        herodata, _ = admin.e7_api._load_disk_json(admin.e7_api.HERO_CACHE_FILE)
        com_herodata = {i["code"] for i in (herodata or {}).values() if i.get("code")}
        faltando = [c for c in codigos if c not in bases and c in com_herodata]
        self.assertEqual(faltando, [], "herói sem base não mostra o ganho do equipamento")
        exemplo = bases[codigos[0]]
        self.assertEqual(sorted(exemplo), ["atk", "chc", "chd", "dac", "def", "eff", "efr", "hp", "spd", "zodiaco"])
        # Percentuais em 0-100, como o snapshot de builds guarda; se um deles
        # voltasse como 0,15 o "ganho" da ficha viraria +14,85 de crítico.
        self.assertGreaterEqual(exemplo["chd"], 100)

    def test_icones_cobrem_conjunto_slot_e_atributo_das_builds(self):
        """A ficha desenha conjunto, slot e subatributo com a arte do jogo. Uma
        chave faltando aqui vira ícone sumido na tela, sem erro nenhum."""
        with self.client.get("/api/icones/equipamento") as r:
            self.assertEqual(r.status_code, 200)
            icones = r.get_json()
        snapshot = json.loads(Path("static/samuh-builds.json").read_text(encoding="utf-8"))
        conjuntos, slots, tipos = set(), set(), set()
        for heroi in snapshot["personagens"].values():
            for copia in heroi["copias"]:
                for peca in copia["pecas"]:
                    conjuntos.add(peca["set"])
                    slots.add(peca["slot"])
                    tipos.add(peca["main_stat"]["type"])
                    tipos.update(s["type"] for s in peca["substats"])
        for chave in conjuntos:
            self.assertTrue(icones["conjuntos"].get(chave, {}).get("icone"), chave)
        for slot in slots:
            self.assertTrue(icones["slots"].get(slot), slot)
        for tipo in tipos:
            self.assertTrue(icones["atributos"].get(tipo), tipo)

    def test_icone_de_set_sai_da_copia_local_leve(self):
        """Com a arte espelhada em cache/assets, a página recebe a versão leve
        (WebP sem perda) gerada ao lado do PNG, e não o endereço de fora."""
        if not admin.e7_image.local_icon_url("set_might.png"):
            self.skipTest("sem ícones em cache/assets (vem do scripts/warm_cache.py)")
        with self.client.get("/api/icones/equipamento") as r:
            self.assertEqual(r.status_code, 200)
            icones = r.get_json()
        self.assertEqual(icones["conjuntos"]["set_fervor"]["icone"], "/assets/icons/set_might.webp")
        with self.client.get(icones["conjuntos"]["set_fervor"]["icone"]) as r:
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.mimetype, "image/webp")
            self.assertTrue(r.data.startswith(b"RIFF") and r.data[8:12] == b"WEBP")

    def test_arte_de_equipamento_esta_espelhada_em_disco(self):
        """Espelho local é o que mantém a ficha inteira servida por este site.
        O que faltar cai no fribbels — funciona, mas depende de terceiro."""
        arquivos = (list(admin.e7_image.SLOT_ICON_FILES.values())
                    + list(admin.e7_image.SUBSTAT_ICON_FILES.values()))
        faltando = [arquivo for arquivo in arquivos
                    if not (admin.e7_image.ASSET_CACHE_DIR / arquivo).is_file()]
        # cópia nova do repositório: cache/assets fica fora do git e está vazia
        if len(faltando) == len(arquivos):
            self.skipTest("sem arte em cache/assets (vem do scripts/warm_cache.py)")
        self.assertEqual(faltando, [], "as artes vêm do scripts/warm_cache.py")

    def test_news_html_parser_installed_and_sanitizes(self):
        result = admin.e7_patch_notes.limpar_html('<script>alert(1)</script><p onclick="bad()">Texto</p><a href="javascript:bad()">Link</a>')
        self.assertIn("Texto", result)
        for forbidden in ("<script", "onclick", "javascript:"):
            self.assertNotIn(forbidden, result)

    def test_termo_destacado_casa_com_o_efeito_da_habilidade(self):
        """O termo de `++`/`--` aponta para o efeito do jogo, e o português
        herda o casamento pela ordem das marcas (o nome traduzido do efeito
        quase nunca é a palavra do texto: "ocultamento" x "Ocultação")."""
        c = admin.e7_codex
        imob = {"id": "stic_danger_4", "nome": "Immobilize", "texto": "x", "src": None}
        rest = {"id": "stic_ab_up_block", "nome": "Restrict", "texto": "y", "src": None}
        ocul = {"id": "stic_stealth_keep", "nome": "Concealment (Undispellable)", "texto": "z", "src": None}
        fura = {"id": "stic_att_up2", "nome": "Increase Attack (Greater)", "texto": "", "src": None}
        comum = {"id": "stic_att_up", "nome": "Increase Attack", "texto": "", "src": None}
        sono = {"id": "stic_sleep", "nome": "Sleep", "texto": "", "src": None}
        alea = {"id": "stic_random_debuff1", "nome": "Random Debuff", "texto": "", "src": None}
        compendio = {"c1": {"skills": [{"buff": [fura, comum], "debuff": [sono, alea]}]}}
        c._efeitos_globais.cache_clear()
        self.addCleanup(c._efeitos_globais.cache_clear)
        with patch.object(c, "herois", return_value=compendio):
            en = "**dispel** a --immobilize-- and --restrict--. ++Concealment++ stays."
            pt = "**dissipa** --imobilização-- e --restrição--. O ++ocultamento++ fica."
            ids = lambda r: [b and b["id"] for b in r]
            self.assertEqual(ids(c.efeitos_no_texto(en, en, [ocul], [imob, rest])),
                             ["stic_danger_4", "stic_ab_up_block", "stic_stealth_keep"])
            self.assertEqual(ids(c.efeitos_no_texto(en, pt, [ocul], [imob, rest])),
                             ["stic_danger_4", "stic_ab_up_block", "stic_stealth_keep"])
            # lista vazia na fonte: socorro no compêndio, com flexão e sem
            # confundir "(Greater)" com o aumento comum
            self.assertEqual(ids(c.efeitos_no_texto("--asleep-- ++increased Attack (Greater)++ ++Acquire 1 Soul++",
                                                    "--asleep-- ++increased Attack (Greater)++ ++Acquire 1 Soul++", [], [])),
                             ["stic_sleep", "stic_att_up2", None])
            # aninhado como em Champion Zerato: a mesma ordem que a página desenha
            self.assertEqual(c.marcas_de_efeito("**Imune a --a--, --b--** e ++c++"),
                             [("debuff", "a"), ("debuff", "b"), ("buff", "c")])
            # tradução que perdeu a marca não herda nada
            self.assertEqual(c.efeitos_no_texto(en, "texto sem marca", [ocul], [imob, rest]), [])
        self.assertEqual(c.icone_efeito(imob), f"{c.ASSETS}/buff/stic_danger_4.png")
        self.assertEqual(c.icone_efeito(dict(ocul, src="custom/x")), f"{c.ASSETS}/buff/custom/x.png")
        self.assertEqual(c.icone_efeito(alea), "")

    def test_texto_da_stove_ganha_de_volta_a_cor_dos_efeitos(self):
        """O texto oficial da Stove troca ++buff++/--debuff-- por **negrito**;
        a tradução nossa diz qual trecho é efeito e de que tipo."""
        c = admin.e7_codex
        barreira = {"id": "stic_protect", "nome": "Barrier", "texto": "", "src": None}
        imune = {"id": "stic_debuf_impossible", "nome": "Immunity", "texto": "", "src": None}
        sem_buff = {"id": "stic_buf_impossible", "nome": "Cannot Buff", "texto": "", "src": None}
        cri = {"id": "stic_cri_up", "nome": "Increase Critical Hit Chance", "texto": "", "src": None}
        acerto = {"id": "stic_increase_hit", "nome": "Increase Hit Chance", "texto": "", "src": None}
        nomes_pt = {"Barrier": "Barreira", "Immunity": "Imunidade", "Cannot Buff": "Não pode receber buff",
                    "Increase Critical Hit Chance": "Aumenta a Chance de Acerto Crítico",
                    "Increase Hit Chance": "Aumenta a Chance de Acerto"}
        en1 = "**Recovers** Health and grants a ++barrier++ for 1 turn, then --unable to be buffed--."
        en2 = "Grants ++immunity++ and ++barrier++ for 2 turns."
        en3 = "Grants ++Critical Hit Chance++ for 2 turns."
        propria = {en1: "**Recupera** Vida e concede ++barreira++ por 1 turno, então --não pode receber buff--.",
                   en2: "Concede ++imunidade++ e ++barreira++ por 2 turnos.",
                   en3: "Concede ++Chance de Acerto Crítico++ por 2 turnos."}
        compendio = {"c1": {"skills": [{"buff": [barreira, imune, cri, acerto], "debuff": [sem_buff]}]}}
        c._efeitos_globais.cache_clear()
        self.addCleanup(c._efeitos_globais.cache_clear)
        with patch.object(c, "herois", return_value=compendio), \
             patch.object(c, "traducao_propria", side_effect=propria.get), \
             patch.object(c, "pt", side_effect=lambda t: nomes_pt.get(t, t)):
            # o texto oficial fica; só o trecho que é efeito troca de marca
            stove = "Recupera Vida e concede uma **barreira** por 1 turno. Aplica **não pode receber buff**."
            novo = c.recolorir(en1, stove, [barreira], [sem_buff])
            self.assertEqual(novo, "Recupera Vida e concede uma ++barreira++ por 1 turno. Aplica --não pode receber buff--.")
            self.assertEqual([b["id"] for b in c.efeitos_no_texto(en1, novo, [barreira], [sem_buff])],
                             ["stic_protect", "stic_buf_impossible"])
            # nenhum trecho reconhecível: vale a tradução nossa, que tem as marcas
            self.assertEqual(c.recolorir(en1, "Texto sem destaque nenhum.", [barreira], [sem_buff]), propria[en1])
            # texto que já tem as marcas não é tocado
            self.assertEqual(c.recolorir(en1, propria[en1], [barreira], [sem_buff]), propria[en1])
            # a tradução inverteu a ordem: cada ícone segue o seu termo
            pt2 = "Concede ++barreira++ e ++imunidade++ por 2 turnos."
            self.assertEqual([b["id"] for b in c.efeitos_no_texto(en2, pt2, [imune, barreira], [])],
                             ["stic_protect", "stic_debuf_impossible"])
            # o texto oficial cita um buff que a lista da habilidade não tem
            # (Glenn S3): radical igual no compêndio, não o parecido da lista
            pt3 = c.recolorir(en3, "Ganha **aumento de Chance de Crítico** e **aumento de Chance de Acerto**.", [cri], [])
            self.assertEqual([b["id"] for b in c.efeitos_no_texto(en3, pt3, [cri], [])],
                             ["stic_cri_up", "stic_increase_hit"])

    def test_nome_da_stove_e_efeito_comum_ganham_icone(self):
        c = admin.e7_codex
        furia = {"id": "stic_madness", "nome": "Rage (Undispellable)", "texto": "", "src": None}
        penetra = {"id": "cmn_penetration", "nome": "Penetration", "texto": "", "src": "custom/cmn_penetration"}
        sobe = {"id": "cmn_ab_up", "nome": "Increase Combat Readiness", "texto": "", "src": "custom/cmn_ab_up"}
        desce = {"id": "cmn_ab_down", "nome": "Decrease Combat Readiness", "texto": "", "src": "custom/cmn_ab_down"}
        sem_arte = {"id": "cmn_extra_turn", "nome": "Extra Turn", "texto": "", "src": None}
        nao_contra = {"id": "cmn_no_counterattack", "nome": "Cannot Trigger a Counterattack", "texto": "", "src": "custom/x"}
        contra = {"id": "cmn_counterattack", "nome": "Counterattack", "texto": "", "src": "custom/y"}
        nomes_pt = {"Rage (Undispellable)": "Fúria (não dissipável)", "Penetration": "Penetração"}
        en = "Becomes ++enraged++ and **Penetrates** Defense, then grants an **extra turn**."
        compendio = {"c1": {"skills": [{"buff": [furia], "debuff": []}]}}
        c._efeitos_globais.cache_clear()
        self.addCleanup(c._efeitos_globais.cache_clear)
        with patch.object(c, "herois", return_value=compendio), \
             patch.object(c, "traducao_propria", return_value="Fica com ++fúria++ e **Penetra** a Defesa, e ganha um **turno extra**."), \
             patch.object(c, "pt", side_effect=lambda t: nomes_pt.get(t, t)):
            # "raiva" é o nome que a Stove dá à Fúria
            stove = "Fica com **raiva** e **Penetra** a Defesa, e ganha um **turno extra**."
            novo = c.recolorir(en, stove, [furia], [])
            self.assertEqual(novo, "Fica com ++raiva++ e **Penetra** a Defesa, e ganha um **turno extra**.")
            # com a lista de efeitos comuns, o negrito entra: Penetração tem
            # arte, turno extra não
            r = c.efeitos_no_texto(en, novo, [furia], [], [penetra, sem_arte])
            self.assertEqual([b and b["id"] for b in r], ["stic_madness", "cmn_penetration", None])
            self.assertEqual(len(r), len(c.marcas_de_efeito(novo, comum=True)))
            # sem a lista, só buff/debuff, como antes
            self.assertEqual([b["id"] for b in c.efeitos_no_texto(en, novo, [furia], [])], ["stic_madness"])
        # termo ambíguo não chuta; o nome mais longo dentro do termo vence
        self.assertIsNone(c._comum_do_termo("combat readiness", [sobe, desce]))
        self.assertIs(c._comum_do_termo("increases Combat Readiness of all allies", [sobe, desce]), sobe)
        self.assertIs(c._comum_do_termo("cannot trigger a counterattack", [contra, nao_contra]), nao_contra)
        # negrito que embrulha debuff fica sem ícone: o ícone é do de dentro
        r = c.efeitos_no_texto("**Immune to --stun--**", "**Imune a --atordoamento--**", [], [], [penetra])
        self.assertEqual(r[0], None)

    def test_ficha_manda_um_efeito_por_marca_do_texto(self):
        self.indice_real()
        if "Aube" not in admin.indice.herois:
            self.skipTest("Aube fora do catálogo em disco")
        for q, termos in (("", ["Imobilização", "Restrição", "Ocultação (não dissipável)"]),
                          ("?idioma=en", ["Immobilize", "Restrict", "Concealment (Undispellable)"])):
            r = self.client.get("/api/heroi/Aube" + q)
            self.assertEqual(r.status_code, 200)
            s3 = r.get_json()["ficha"]["habilidades"][2]
            self.assertEqual(len(s3["efeitos_texto"]), len(admin.e7_codex.marcas_de_efeito(s3["texto"], comum=True)))
            self.assertEqual([e["nome"] for e in s3["efeitos_texto"] if e and e["tipo"] != "comum"], termos)
            s3["efeitos_texto"] = [e for e in s3["efeitos_texto"] if e and e["tipo"] != "comum"]
            self.assertTrue(all(e["icone"].endswith(".png") and e["texto"] for e in s3["efeitos_texto"]))


if __name__ == "__main__":
    if "--serve" in sys.argv:
        # Cópia local descartável para test_site_browser.cjs; sem bot ou scheduler.
        import logging
        import secrets
        logging.getLogger("werkzeug").setLevel(logging.ERROR)
        catalogo, _ = admin.e7_api._load_disk_json(admin.e7_api.HERO_CACHE_FILE)
        if not catalogo:
            raise SystemExit("O servidor de testes precisa de cache/herodata.json, "
                             "que vem do scripts/warm_cache.py.")
        admin._montar_indice(catalogo)
        admin.app.secret_key = secrets.token_bytes(32)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.object(admin.e7_visits, "registrar"), \
                 patch.object(admin.e7_overrides, "OVERRIDES_PATH", root / "overrides.json"), \
                 patch.object(admin.e7_gvg, "ARQUIVO_GVG", root / "gvg.json"), \
                 patch.object(admin.e7_garo, "ARQUIVO_GARO", root / "garo.json"), \
                 patch.object(admin, "ARQUIVO_MEU_INVENTARIO", root / "inventario.json"):
                # --porta N: outra cópia em paralelo (duas sessões no mesmo PC)
                porta = int(sys.argv[sys.argv.index("--porta") + 1]) if "--porta" in sys.argv else 18711
                # Waitress, como em produção. O servidor do Flask responde tudo
                # com `Connection: close`: cada pedido abria uma conexão TCP
                # nova, e uma rodada das suítes de navegador deixava ~15 mil
                # conexões em TIME_WAIT. Com as portas locais do Windows
                # (16 384) esgotadas, a suíte seguinte caía com
                # net::ERR_ADDRESS_IN_USE. O waitress mantém a conexão aberta.
                try:
                    from waitress import serve
                except ImportError:
                    admin.app.run(host="127.0.0.1", port=porta, threaded=True, use_reloader=False)
                else:
                    logging.getLogger("waitress.queue").setLevel(logging.ERROR)
                    serve(admin.app, host="127.0.0.1", port=porta, threads=16, connection_limit=400)
    else:
        unittest.main()
