"""Regressões: gravação atômica no Windows, surrogates, proxy de imagem, cache
de /api/herois, sessão do otimizador, .env, plano B da Twitch e gravação
periódica de visitas/estatísticas.

Nada aqui toca em dado real: tudo em pasta temporária ou com patch.
"""
import ast
import hashlib
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_atomico
from e7 import e7_garo
from e7 import e7_gvg
from e7 import e7_overrides
from e7 import e7_stats
from e7 import e7_twitch
from e7 import e7_visits

RAIZ = Path(__file__).resolve().parent.parent


class _LeitorSegurando:
    """Mantém o arquivo aberto para leitura em laços curtos: no Windows isso
    faz o replace() de quem grava levantar PermissionError."""

    def __init__(self, caminho):
        self.caminho = caminho
        self.parar = threading.Event()
        self.t = threading.Thread(target=self._laco, daemon=True)

    def _laco(self):
        while not self.parar.is_set():
            try:
                with open(self.caminho, "rb") as f:
                    f.read()
                    time.sleep(0.001)
                time.sleep(0.003)
            except OSError:
                time.sleep(0.001)

    def __enter__(self):
        self.t.start()
        return self

    def __exit__(self, *a):
        self.parar.set()
        self.t.join(2)


class GravacaoAtomica(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def test_substituir_tenta_de_novo_em_permission_error(self):
        origem = self.dir / "a.tmp"
        destino = self.dir / "a.json"
        origem.write_text("{}")
        real = Path.replace
        falhas = {"n": 0}

        def replace_que_falha(self_, alvo):
            if falhas["n"] < 4:
                falhas["n"] += 1
                raise PermissionError("arquivo em uso")
            return real(self_, alvo)

        with patch.object(Path, "replace", replace_que_falha):
            e7_atomico.substituir(origem, destino)
        self.assertEqual(falhas["n"], 4)
        self.assertTrue(destino.is_file())

    def test_substituir_propaga_outros_oserror_sem_repetir(self):
        chamadas = []

        def replace_que_falha(self_, alvo):
            chamadas.append(1)
            raise OSError("disco cheio")

        with patch.object(Path, "replace", replace_que_falha):
            with self.assertRaises(OSError):
                e7_atomico.substituir(self.dir / "x", self.dir / "y")
        self.assertEqual(len(chamadas), 1)

    def test_surrogate_solto_nao_deixa_tmp_orfao_nem_arquivo_ilegivel(self):
        destino = self.dir / "d.json"
        e7_atomico.gravar_json(destino, {"reporter": "ab\ud800cd"}, indent=2)
        self.assertEqual(json.loads(destino.read_text(encoding="utf-8"))["reporter"][:2], "ab")
        self.assertEqual([p.name for p in self.dir.iterdir()], ["d.json"])

    def test_falha_na_troca_apaga_o_tmp(self):
        destino = self.dir / "d.json"
        with patch.object(Path, "replace", side_effect=OSError("x")):
            with self.assertRaises(OSError):
                e7_atomico.gravar_json(destino, {"a": 1})
        self.assertEqual(list(self.dir.iterdir()), [])

    def test_overrides_salvar_com_leitor_segurando_o_arquivo(self):
        caminho = self.dir / "overrides.json"
        with patch.object(e7_overrides, "OVERRIDES_PATH", caminho), \
             patch.object(e7_overrides, "_cache_dados", None), \
             patch.object(e7_overrides, "_cache_mtime", 0):
            e7_overrides.salvar("Ran", {"stats": {"avg_atk": 1}})
            with _LeitorSegurando(caminho):
                for i in range(60):
                    e7_overrides.salvar("Ran", {"stats": {"avg_atk": i}})
            self.assertEqual(e7_overrides.obter("Ran")["stats"]["avg_atk"], 59)
        self.assertEqual([p.name for p in self.dir.iterdir()], ["overrides.json"])

    def test_gvg_registrar_com_leitor_segurando_o_arquivo(self):
        caminho = self.dir / "gvg.json"
        trio_d, trio_a = ["Ras", "Ran", "Ken"], ["Tenebria", "Luna", "Cidd"]
        with patch.object(e7_gvg, "ARQUIVO_GVG", caminho):
            e7_gvg.record_battle_result(trio_d, trio_a, True)
            with _LeitorSegurando(caminho):
                for i in range(50):
                    e7_gvg.record_battle_result(trio_d, trio_a, i % 2 == 0)
            db = e7_gvg.get_all_defenses()
        self.assertEqual(db[0]["total_battles"], 51)
        self.assertEqual([p.name for p in self.dir.iterdir()], ["gvg.json"])

    def test_gvg_torres_mais_relatadas_e_no_empate_a_mais_nova(self):
        caminho = self.dir / "gvg.json"
        with patch.object(e7_gvg, "ARQUIVO_GVG", caminho):
            for defesa in (["Ras", "Ran", "Ken"], ["Luna", "Cidd", "Ains"], ["Ras", "Ran", "Ken"],
                           ["Mort", "Amid", "Rinak"]):
                e7_gvg.record_battle_result(defesa, ["Tenebria", "Haste", "Vivian"], True)
            ordem = [sorted(d["heroes"]) for d in e7_gvg.get_all_defenses()]
        self.assertEqual(ordem, [["Ken", "Ran", "Ras"], ["Amid", "Mort", "Rinak"], ["Ains", "Cidd", "Luna"]])

    def test_gvg_reporter_com_surrogate_nao_quebra_nem_deixa_tmp(self):
        caminho = self.dir / "gvg.json"
        with patch.object(e7_gvg, "ARQUIVO_GVG", caminho):
            e7_gvg.record_battle_result(["Ras", "Ran", "Ken"], ["Luna", "Cidd", "Ains"], True, "\ud800")
            self.assertTrue(json.loads(caminho.read_text(encoding="utf-8")))
        self.assertEqual([p.name for p in self.dir.iterdir()], ["gvg.json"])

    def test_garo_salva_com_leitor_segurando_o_arquivo(self):
        caminho = self.dir / "garo.json"
        with patch.object(e7_garo, "ARQUIVO_GARO", caminho):
            e7_garo.record_shop_session(30, 1, 1)
            with _LeitorSegurando(caminho):
                for _ in range(40):
                    e7_garo.record_shop_session(30, 1, 1)
        self.assertEqual([p.name for p in self.dir.iterdir()], ["garo.json"])


class RotasDoAdmin(unittest.TestCase):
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
            patch.object(admin, "IMAGENS_NOTAS_DIR", d / "imagens"),
            patch.object(admin.time, "sleep"),
        ):
            mock.start()
            self.addCleanup(mock.stop)
        (d / "imagens").mkdir()
        admin._tentativas_login.clear()
        self.addCleanup(admin._tentativas_login.clear)
        admin.app.config.update(TESTING=True, SECRET_KEY="isolated-test-key")
        self.client = admin.app.test_client()
        self.dir = d

    # --- 1: surrogate solto ---
    def test_login_com_surrogate_no_usuario_ou_senha_nao_e_500(self):
        for corpo in ('{"usuario":"\\ud800","senha":"x"}', '{"usuario":"audit","senha":"\\udfff"}'):
            with self.subTest(corpo=corpo):
                r = self.client.post("/api/login", data=corpo, content_type="application/json")
                self.assertEqual(r.status_code, 401)

    def test_gvg_submit_com_reporter_surrogate_vira_400(self):
        admin._montar_indice({}) if not admin.indice.herois else None
        nomes = sorted(admin.indice.herois)[:6]
        if len(nomes) < 6:
            self.skipTest("sem catálogo de heróis em cache/; rode: py -3 scripts/warm_cache.py")
        corpo = json.dumps({"vitoria": True, "defesa": nomes[:3], "ataque": nomes[3:],
                            "reporter": "x"}).replace('"x"', '"\\ud800"')
        r = self.client.post("/api/gvg/submit", data=corpo, content_type="application/json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual([p.name for p in self.dir.iterdir() if p.suffix == ".tmp"], [])

    # --- 4: dono da busca do otimizador ---
    def test_login_e_logout_preservam_otimizador_dono(self):
        with self.client.session_transaction() as s:
            s["otimizador_dono"] = "dono-da-busca"
        r = self.client.post("/api/login", json={"usuario": "audit", "senha": "audit-local-only"})
        self.assertEqual(r.status_code, 200)
        with self.client.session_transaction() as s:
            self.assertTrue(s.get("autenticado"))
            self.assertEqual(s.get("otimizador_dono"), "dono-da-busca")
        self.assertEqual(self.client.post("/api/logout").status_code, 200)
        with self.client.session_transaction() as s:
            self.assertFalse(s.get("autenticado"))
            self.assertEqual(s.get("otimizador_dono"), "dono-da-busca")

    # --- 2: proxy de imagem ---
    def test_chave_do_cache_ignora_fragmento_e_query_do_cloudfront(self):
        base = "https://d2x8kymwjom7h7.cloudfront.net/a/b.png"
        for v in (base + "#1", base + "#2", base + "?v=9", base + "?v=10#x"):
            self.assertEqual(admin._url_imagem_normalizada(v), base)
        outra = "https://img.onstove.com/a.png?id=3#frag"
        self.assertEqual(admin._url_imagem_normalizada(outra), "https://img.onstove.com/a.png?id=3")

    def test_variantes_com_fragmento_servem_o_mesmo_arquivo_em_cache(self):
        url = "https://d2x8kymwjom7h7.cloudfront.net/a/b.png"
        nome = hashlib.sha1(url.encode("utf-8")).hexdigest() + ".png"
        (self.dir / "imagens" / nome).write_bytes(b"\x89PNG-fake")
        with patch.object(admin.threading, "Thread") as thread:
            for sufixo in ("", "#1", "#2", "#3"):
                r = self.client.get("/api/notas/imagem", query_string={"url": url + sufixo})
                self.assertEqual(r.status_code, 200, sufixo)
                r.close()
            thread.assert_not_called()

    def test_capa_da_lista_sai_em_webp_leve_e_a_original_segue_intacta(self):
        from PIL import Image
        import io
        url = "https://d2x8kymwjom7h7.cloudfront.net/a/banner.png"
        nome = hashlib.sha1(url.encode("utf-8")).hexdigest() + ".png"
        original = self.dir / "imagens" / nome
        Image.new("RGB", (940, 320), (200, 40, 40)).save(original, "PNG")
        with patch.object(admin.threading, "Thread") as thread:
            r = self.client.get("/api/notas/imagem", query_string={"url": url, "mini": "1"})
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.mimetype, "image/webp")
            self.assertIn("immutable", r.headers["Cache-Control"])
            with Image.open(io.BytesIO(r.get_data())) as mini:
                self.assertEqual(mini.size[0], admin.MINIATURA_NOTA_LARGURA)
                self.assertAlmostEqual(mini.size[1], 218, delta=1)   # 940×320 na mesma proporção
            r.close()
            # a segunda vez reaproveita o arquivo gerado
            self.assertTrue((self.dir / "imagens" / (original.stem + "_mini.webp")).is_file())
            r = self.client.get("/api/notas/imagem", query_string={"url": url, "mini": "1"})
            self.assertEqual(r.mimetype, "image/webp")
            r.close()
            # sem mini=1 (imagem dentro da nota): WebP do mesmo tamanho, se menor
            r = self.client.get("/api/notas/imagem", query_string={"url": url})
            self.assertEqual(r.mimetype, "image/webp")
            with Image.open(io.BytesIO(r.get_data())) as leve:
                self.assertEqual(leve.size, (940, 320))
            r.close()
            thread.assert_not_called()

    def test_imagem_da_nota_fica_png_quando_o_webp_nao_e_menor(self):
        url = "https://d2x8kymwjom7h7.cloudfront.net/a/pequena.png"
        nome = hashlib.sha1(url.encode("utf-8")).hexdigest() + ".png"
        original = self.dir / "imagens" / nome
        original.write_bytes(b"\x89PNG-fake")
        leve = self.dir / "imagens" / (original.stem + "_leve.webp")
        leve.write_bytes(b"x" * 100)          # "convertida" e maior que a original
        r = self.client.get("/api/notas/imagem", query_string={"url": url})
        self.assertEqual(r.get_data(), b"\x89PNG-fake")
        r.close()

    def test_capa_que_nao_abre_como_imagem_cai_na_original(self):
        url = "https://d2x8kymwjom7h7.cloudfront.net/a/quebrada.png"
        nome = hashlib.sha1(url.encode("utf-8")).hexdigest() + ".png"
        (self.dir / "imagens" / nome).write_bytes(b"\x89PNG-fake")
        r = self.client.get("/api/notas/imagem", query_string={"url": url, "mini": "1"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_data(), b"\x89PNG-fake")
        r.close()

    def test_pasta_de_imagens_tem_teto_e_apaga_as_mais_antigas(self):
        pasta = self.dir / "imagens"
        for i in range(10):
            arq = pasta / f"{i}.png"
            arq.write_bytes(b"x" * 100)
            os.utime(arq, (1000 + i, 1000 + i))
        with patch.object(admin, "LIMITE_IMAGENS_NOTAS_ARQUIVOS", 10), \
             patch.object(admin, "LIMITE_IMAGENS_NOTAS_BYTES", 10_000):
            self.assertTrue(admin._podar_imagens_notas(pasta, 100))
        restantes = sorted(p.name for p in pasta.iterdir())
        self.assertLessEqual(len(restantes), 8)
        self.assertNotIn("0.png", restantes)
        self.assertIn("9.png", restantes)

    def test_pasta_sem_espaco_recusa_o_download(self):
        pasta = self.dir / "imagens"
        with patch.object(admin, "LIMITE_IMAGENS_NOTAS_BYTES", 50):
            self.assertFalse(admin._podar_imagens_notas(pasta, 500))

    # --- 3: cache de /api/herois ---
    def test_api_herois_acompanha_arte_local_que_aparece_depois(self):
        catalogo, _ = admin.e7_api._load_disk_json(admin.e7_api.HERO_CACHE_FILE)
        if not catalogo:
            self.skipTest("sem cache/herodata.json; rode: py -3 scripts/warm_cache.py")
        admin._montar_indice(catalogo)
        nome = next(n for n, i in sorted(admin.indice.herois.items()) if i.get("code"))
        codigo = admin.indice.herois[nome]["code"]

        def arte():
            dados = json.loads(self.client.get("/api/herois").get_data(as_text=True))
            return next(h for h in dados if h["nome"] == nome)["arte"]

        sem = {"outro.png"}
        com = {"outro.png", f"arte_{codigo}.webp"}
        with patch.object(admin.e7_image, "_ASSET_CACHE_SET", sem), \
             patch.object(admin.e7_image, "_ASSET_CACHE_SET_TS", time.time()):
            self.assertFalse(arte().startswith("/assets/icons/"))
        with patch.object(admin.e7_image, "_ASSET_CACHE_SET", com), \
             patch.object(admin.e7_image, "_ASSET_CACHE_SET_TS", time.time() + 1):
            # a versão (?v=mtime) só existe quando o arquivo está em disco
            self.assertEqual(arte().split("?v=")[0], f"/assets/icons/arte_{codigo}.webp")


class EnvInline(unittest.TestCase):
    @staticmethod
    def _funcao(arquivo):
        arvore = ast.parse((RAIZ / arquivo).read_text(encoding="utf-8"))
        no = next(n for n in arvore.body if isinstance(n, ast.FunctionDef) and n.name == "_valor_env")
        ns = {}
        exec(compile(ast.Module([no], []), arquivo, "exec"), ns)
        return ns["_valor_env"]

    def test_comentario_inline_sai_e_aspas_e_hash_colado_ficam(self):
        for arquivo in ("admin.py", "bot.py"):
            f = self._funcao(arquivo)
            with self.subTest(arquivo=arquivo):
                self.assertEqual(f("world_global # Exemplos: world_asia, world_eu"), "world_global")
                self.assertEqual(f('"abc # nao e comentario" # sim'), "abc # nao e comentario")
                self.assertEqual(f("'senha#1'"), "senha#1")
                self.assertEqual(f("abc#123"), "abc#123")
                self.assertEqual(f("  valor  "), "valor")
                self.assertEqual(f(" # so comentario"), "")


class TwitchPlanoB(unittest.TestCase):
    def test_titulos_legitimos_nao_sao_erro(self):
        for titulo in ("[PT-BR] RTA Legend", "Rank 1? Try again tomorrow",
                       "Unable to sleep, so RTA", "Hero not found in my picks"):
            with self.subTest(titulo=titulo):
                self.assertFalse(e7_twitch._ruim(titulo))

    def test_respostas_de_erro_do_decapi_continuam_sendo_erro(self):
        for erro in ("[Error from Twitch API] 429: Too Many Requests",
                     "An error occurred retrieving data from the API.",
                     "No user with the name x", 'The user "x" was not found',
                     "Unable to get uptime", "", None, RuntimeError("x")):
            with self.subTest(erro=erro):
                self.assertTrue(e7_twitch._ruim(erro))


class GravacaoPeriodica(unittest.TestCase):
    def _esperar(self, cond, prazo=3.0):
        fim = time.time() + prazo
        while time.time() < fim:
            if cond():
                return True
            time.sleep(0.02)
        return cond()

    def test_stats_grava_o_pendente_sem_nova_consulta(self):
        with tempfile.TemporaryDirectory() as pasta:
            caminho = Path(pasta) / "estatisticas.json"
            with patch.object(e7_stats, "STATS_PATH", caminho), \
                 patch.object(e7_stats, "_memoria", None), \
                 patch.object(e7_stats, "_sujo", False), \
                 patch.object(e7_stats, "_ultima_gravacao", 0.0), \
                 patch.object(e7_stats, "INTERVALO_GRAVACAO", 3600), \
                 patch.object(e7_stats._gravador, "intervalo", 0.05), \
                 patch.object(e7_stats._gravador, "_thread", None):
                try:
                    e7_stats.registrar("Ran")      # grava na hora (1a vez)
                    e7_stats.registrar("Ran")      # dentro do intervalo: só memória
                    self.assertTrue(self._esperar(
                        lambda: caminho.is_file() and
                        sum(b["total"] for b in json.loads(caminho.read_text())["horas"].values()) == 2))
                finally:
                    e7_stats._gravador.parar()

    def test_visitas_gravam_o_pendente_sem_nova_visita(self):
        with tempfile.TemporaryDirectory() as pasta:
            caminho = Path(pasta) / "visitas.json"
            with patch.object(e7_visits, "VISITAS_PATH", caminho), \
                 patch.object(e7_visits, "_memoria", None), \
                 patch.object(e7_visits, "_sujo", False), \
                 patch.object(e7_visits, "_ultima_gravacao", 0.0), \
                 patch.object(e7_visits, "INTERVALO_GRAVACAO", 3600), \
                 patch.object(e7_visits._gravador, "intervalo", 0.05), \
                 patch.object(e7_visits._gravador, "_thread", None):
                try:
                    e7_visits.registrar("203.0.113.1", "Mozilla/5.0")
                    e7_visits.registrar("203.0.113.2", "Mozilla/5.0")
                    self.assertTrue(self._esperar(
                        lambda: caminho.is_file() and
                        sum(d["visitas"] for d in json.loads(caminho.read_text())["dias"].values()) == 2))
                finally:
                    e7_visits._gravador.parar()

    def test_importar_nao_inicia_thread_de_gravacao(self):
        g =e7_atomico.GravadorPeriodico("teste", lambda: False, lambda: None)
        self.assertIsNone(g._thread)

    def test_descarregar_nao_grava_em_paralelo_nem_sem_pendencia(self):
        chamadas = []
        g = e7_atomico.GravadorPeriodico("t", lambda: True, lambda: chamadas.append(1))
        g._gravando.acquire()
        g.descarregar()                 # já há uma gravação em curso
        g._gravando.release()
        self.assertEqual(chamadas, [])
        g.descarregar()
        self.assertEqual(chamadas, [1])
        g2 = e7_atomico.GravadorPeriodico("t2", lambda: False, lambda: chamadas.append(2))
        g2.descarregar()
        self.assertEqual(chamadas, [1])


if __name__ == "__main__":
    unittest.main()
