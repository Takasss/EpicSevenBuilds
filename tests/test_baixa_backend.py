"""Regressões de prioridade baixa do backend: JSON aninhado, surrogate solto,
apelidos de arquivo do Windows nas rotas de estáticos, datas do Garo, edição
manual sem resumo automático e o buraco entre páginas das notas do dev.

Nada aqui grava em dado real: arquivos em pasta temporária ou com patch; os
estáticos reais só são lidos.
"""
import asyncio
import gzip
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_garo
from e7 import e7_overrides
from e7 import e7_patch_notes

HEROI = "Heroi De Teste"


class _Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        d = Path(self.tmp.name)
        for mock in (
            patch.object(admin, "_indice_em_dia"),
            patch.object(admin.e7_visits, "registrar"),
            patch.object(admin.e7_overrides, "OVERRIDES_PATH", d / "overrides.json"),
            patch.object(admin.e7_overrides, "_cache_dados", None),
            patch.object(admin.e7_overrides, "_cache_mtime", 0),
            patch.object(admin.e7_gvg, "ARQUIVO_GVG", d / "gvg.json"),
            patch.object(admin.e7_garo, "ARQUIVO_GARO", d / "garo.json"),
            patch.object(admin, "ARQUIVO_MEU_INVENTARIO", d / "inventario.json"),
            patch.object(admin.time, "sleep"),
            # /api/presenca devolve o corpo de /api/status, que com o token no
            # ambiente abre uma thread que fala com o Discord de verdade
            patch.dict(os.environ, {"DISCORD_BOT_TOKEN": ""}),
        ):
            mock.start()
            self.addCleanup(mock.stop)
        admin._tentativas_login.clear()
        self.addCleanup(admin._tentativas_login.clear)
        admin.app.config.update(TESTING=True, SECRET_KEY="isolated-test-key")
        self.client = admin.app.test_client()
        self.dir = d

    def status(self, url, **k):
        r = self.client.get(url, **k)
        r.close()
        return r.status_code

    def logar(self):
        with self.client.session_transaction() as s:
            s["autenticado"] = True


class JsonDeEntrada(_Base):
    def test_json_aninhado_demais_vira_400_json_e_nao_500(self):
        for corpo in ("[" * 100000, '{"a":' * 5000, '{"a":' + "[" * 100000):
            with self.subTest(corpo=corpo[:12]):
                # rota com teto de megabytes: na /api/presenca (64 KB) estes
                # 100 KB já param no 413, antes de chegar ao decodificador
                r = self.client.post("/api/otimizador/calcular", data=corpo, content_type="application/json")
                self.assertEqual(r.status_code, 400)
                self.assertEqual(r.mimetype, "application/json")
                self.assertIn("erro", r.get_json())

    def test_surrogate_em_qualquer_campo_vira_400(self):
        corpos = ('{"x": "\\ud800"}', '{"x": ["ok", {"y": "a\\udfffb"}]}', '{"\\ud800": 1}')
        for rota in ("/api/presenca", "/api/otimizador/calcular", "/api/inventario/sync"):
            for corpo in corpos:
                with self.subTest(rota=rota, corpo=corpo):
                    r = self.client.post(rota, data=corpo, content_type="application/json")
                    self.assertEqual(r.status_code, 400)
                    self.assertEqual(r.mimetype, "application/json")

    def test_par_de_surrogates_valido_continua_aceito(self):
        # "😀" é um emoji legítimo: o decodificador junta o par.
        r = self.client.post("/api/presenca", data='{"x": "\\ud83d\\ude00"}', content_type="application/json")
        self.assertNotEqual(r.status_code, 400)

    def test_salvar_edicao_com_surrogate_vira_400_sem_gravar(self):
        self.logar()
        with patch.object(admin.indice, "herois", {HEROI: {}}):
            corpo = '{"artifacts": [{"name": "\\ud800", "pct": 10}]}'
            r = self.client.post(f"/api/heroi/{HEROI}", data=corpo, content_type="application/json")
            self.assertEqual(r.status_code, 400)
            r = self.client.post(f"/api/preview/{HEROI}", data=corpo, content_type="application/json")
            self.assertEqual(r.status_code, 400)
        self.assertFalse((self.dir / "overrides.json").exists())
        self.assertEqual([p.name for p in self.dir.iterdir() if p.suffix == ".tmp"], [])

    def test_inventario_sync_com_surrogate_nao_grava(self):
        self.logar()
        corpo = '{"itens": [{"id": "\\ud800"}]}'
        r = self.client.post("/api/inventario/sync", data=corpo, content_type="application/json")
        self.assertEqual(r.status_code, 400)
        self.assertFalse((self.dir / "inventario.json").exists())


class ApelidosDeArquivo(_Base):
    def test_static_recusa_apelidos_do_windows(self):
        self.assertEqual(self.status("/static/public.js"), 200)
        for apelido in ("public.js.", "public.js%20", "public.js::$DATA", "public.js:x",
                        "PUBLIC.JS", "Public.js", "public.JS"):
            with self.subTest(apelido=apelido):
                self.assertEqual(self.status(f"/static/{apelido}"), 404)

    def test_apelido_nao_cria_chave_nova_no_gzip(self):
        admin._GZIP_ARQUIVO.clear()
        cab = {"Accept-Encoding": "gzip"}
        self.status("/static/public.js", headers=cab)
        antes = len(admin._GZIP_ARQUIVO)
        for apelido in ("public.js.", "PUBLIC.JS", "public.js%20"):
            self.status(f"/static/{apelido}", headers=cab)
        self.assertEqual(len(admin._GZIP_ARQUIVO), antes)

    def test_fontes_recusam_caso_diferente(self):
        fonte = next(n for n in os.listdir(Path(admin.__file__).parent / "fonts") if n.endswith(".woff2"))
        self.assertEqual(self.status(f"/fonts/{fonte}"), 200)
        self.assertEqual(self.client.get(f"/fonts/{fonte.upper()}").status_code, 404)
        self.assertEqual(self.status(f"/fonts/{fonte}."), 404)

    def test_icones_e_spine_aceitam_so_o_nome_exato(self):
        icones = self.dir / "assets"
        (icones / "sub").mkdir(parents=True)
        (icones / "sub" / "ArteX.png").write_bytes(b"\x89PNG\r\n")
        spine = self.dir / "spine"
        spine.mkdir()
        (spine / "rig.json.gz").write_bytes(gzip.compress(b'{"ok": 1}'))
        (spine / "rig.atlas").write_text("atlas", encoding="utf-8")
        with patch.object(admin.e7_image, "ASSET_CACHE_DIR", icones), \
             patch.object(admin, "SPINE_DIR", spine):
            self.assertEqual(self.status("/assets/icons/sub/ArteX.png"), 200)
            for ruim in ("sub/artex.png", "SUB/ArteX.png", "sub/ArteX.png.", "sub/ArteX.png::$DATA"):
                with self.subTest(ruim=ruim):
                    self.assertEqual(self.status(f"/assets/icons/{ruim}"), 404)
            self.assertEqual(self.status("/assets/spine/rig.json", headers={"Accept-Encoding": "gzip"}), 200)
            r = self.client.get("/assets/spine/rig.json")
            self.assertEqual(r.get_json(), {"ok": 1})
            r.close()
            self.assertEqual(self.status("/assets/spine/rig.atlas"), 200)
            for ruim in ("RIG.json", "rig.ATLAS", "rig.atlas.", "rig.atlas%20"):
                with self.subTest(ruim=ruim):
                    self.assertEqual(self.status(f"/assets/spine/{ruim}"), 404)


class DatasDoGaro(_Base):
    def test_data_invalida_ou_intervalo_invertido_vira_400(self):
        for qs in ("periodo=custom&start=abc", "periodo=custom&end=2026-13-01",
                   "periodo=custom&start=2026-05-02&end=2026-05-01", "start=31/12/2026"):
            with self.subTest(qs=qs):
                r = self.client.get(f"/api/garo/stats?{qs}")
                self.assertEqual(r.status_code, 400)
                self.assertIn("erro", r.get_json())

    def test_inicio_no_futuro_distante_nao_devolve_o_historico_todo(self):
        r = self.client.get("/api/garo/stats?periodo=custom&start=9999-12-31")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["dados"]["totais"]["skystones"], 0)
        r = self.client.get("/api/garo/stats?periodo=custom&start=2000-01-01&end=9999-12-31")
        self.assertEqual(r.status_code, 200)
        self.assertGreater(r.get_json()["dados"]["totais"]["skystones"], 0)

    def test_validar_intervalo(self):
        self.assertEqual(e7_garo.validar_intervalo("", ""), (None, None))
        ini, fim = e7_garo.validar_intervalo("2026-05-01", "2026-05-01")
        self.assertEqual(fim - ini, 86399)
        with self.assertRaises(ValueError):
            e7_garo.validar_intervalo("2026-05-02", "2026-05-01")


class EdicaoSemResumoAutomatico(_Base):
    def test_aplicar(self):
        edicao = {"stats": {"avg_spd": 300}}
        self.assertIsNone(e7_overrides.aplicar(HEROI, None, edicao))
        self.assertIsNone(e7_overrides.aplicar(HEROI, None, {}, mesmo_sem_automatico=True))
        r = e7_overrides.aplicar(HEROI, None, edicao, mesmo_sem_automatico=True)
        self.assertEqual(r["avg_spd"], 300)
        self.assertIsNone(r["avg_atk"])
        self.assertEqual((r["set_combos"], r["artifacts"], r["sample_size"]), ([], [], 0))
        self.assertTrue(r["editado"])

    def _patches_de_rede(self, capturado):
        async def nada(*a, **k):
            return None

        async def sem_resumo(nome):
            return None, False

        async def render(session, portrait, resumo):
            capturado["resumo"] = resumo
            return io.BytesIO(b"\x89PNG")

        return (
            patch.object(admin.indice, "herois", {HEROI: {}}),
            patch.object(admin, "_get_session", nada),
            patch.object(admin.e7_api, "get_hero_portrait_url", nada),
            patch.object(admin, "_resumo_automatico_async", sem_resumo),
            patch.object(admin.e7_image, "render_build_card", render),
            patch.object(admin, "_ficha_do_heroi", lambda nome: {}),
        )

    def test_preview_e_ficha_usam_a_edicao_sem_resumo_automatico(self):
        self.logar()
        capturado = {}
        patches = self._patches_de_rede(capturado)
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        edicao = {"stats": {"avg_spd": 300}}
        r = self.client.post(f"/api/preview/{HEROI}", json=edicao)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.mimetype, "image/png")
        self.assertEqual(capturado["resumo"]["avg_spd"], 300)
        self.assertEqual(capturado["resumo"]["avg_atk"], "—")

        # sem edição continua sendo "sem dados de build"
        self.assertEqual(self.client.post(f"/api/preview/{HEROI}", json={}).status_code, 404)

        self.assertEqual(self.client.post(f"/api/heroi/{HEROI}", json=edicao).status_code, 200)
        r = self.client.get(f"/api/heroi/{HEROI}")
        self.assertEqual(r.status_code, 200)
        dados = r.get_json()
        self.assertIsNone(dados["automatico"])
        self.assertEqual(dados["efetivo"]["avg_spd"], 300)
        self.assertTrue(dados["efetivo"]["editado"])


class NotasDoDev(unittest.TestCase):
    @staticmethod
    def _itens(*ts):
        return [{"publicado_em": t, "id": t} for t in ts]

    def test_post_do_dev_entre_paginas_aparece_uma_vez(self):
        dev = self._itens(95, 85, 80, 70, 60, 30)
        p1 = e7_patch_notes._encaixar_dev(self._itens(100, 90, 80), dev, 1, True)
        p2 = e7_patch_notes._encaixar_dev(self._itens(60, 50, 40), dev, 2, False, piso_anterior=80)
        todos = [i["publicado_em"] for i in p1 + p2]
        for t in (95, 85, 70, 30):
            self.assertEqual(todos.count(t), 1, t)
        # 80 e 60 existem nos dois quadros: uma vez como nota, outra como dev
        self.assertEqual(todos.count(80), 2)
        self.assertEqual(todos.count(60), 2)
        self.assertIn(70, [i["publicado_em"] for i in p2])

    def test_buscar_lista_pede_o_piso_da_pagina_anterior(self):
        paginas = {
            (e7_patch_notes.QUADRO, 1): {"list": [{"article_id": t, "create_datetime": t} for t in (100, 90, 80)], "next_yn": "Y"},
            (e7_patch_notes.QUADRO, 2): {"list": [{"article_id": t, "create_datetime": t} for t in (60, 50, 40)], "next_yn": "N"},
        }

        async def pagina_bruta(session, quadro, pagina, tamanho):
            return paginas[(quadro, pagina)]

        async def quadro_dev(session):
            return [{"id": 7, "publicado_em": 70, "titulo": "dev", "resumo": ""}]

        async def traduzir(session, textos):
            return list(textos)

        async def cenario():
            with tempfile.TemporaryDirectory() as pasta, \
                 patch.object(e7_patch_notes, "CACHE_DIR", Path(pasta)), \
                 patch.object(e7_patch_notes, "_pagina_bruta", pagina_bruta), \
                 patch.object(e7_patch_notes, "_todo_o_quadro_dev", quadro_dev), \
                 patch.object(e7_patch_notes, "traduzir_titulos", traduzir):
                return await e7_patch_notes._buscar_lista(None, "lista_teste.json", 2, 3)

        dados = asyncio.run(cenario())
        self.assertIn(70, [i["publicado_em"] for i in dados["itens"]])


if __name__ == "__main__":
    unittest.main()
