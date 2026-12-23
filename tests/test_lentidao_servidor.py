"""Lentidão do servidor: o que é lento (disco, S3, conta pesada) não pode
segurar quem não depende dele.

Cobre o laço do painel (builds, catálogos, vigia), as rotas que continuam
respondendo com ele parado, o contador de visitas, o catálogo do PvE e a busca
de jogador em blocos de texto. Sem rede e sem os arquivos de `cache/`: a
lentidão é simulada com eventos, não com esperas longas."""
import asyncio
import contextlib
import heapq
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import admin
from e7 import e7_api
from e7 import e7_atomico
from e7 import e7_gg
from e7 import e7_player_search as busca
from e7 import e7_pve
from e7 import e7_vigia
from e7 import e7_visits
from scripts import warm_cache

NAVEGADOR = "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0"
HEROI = "Heroi De Teste"
DIA = 24 * 3600


def _dados(marca=1, rows=True):
    return {"schema_version": e7_api.SUMMARY_SCHEMA_VERSION,
            "rows": [{"atk": marca}] if rows else None,
            "summary": {"sample_size": marca, "set_combos": [], "artifacts": []} if rows else None}


class _ComPatches(unittest.TestCase):
    def ligar(self, *patches):
        for p in patches:
            p.start()
            self.addCleanup(p.stop)


# ------------------------------------------------------- builds fora do laço
class BuildsForaDoLaco(_ComPatches):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

        async def sem_artefatos(_s):
            return {}

        self.ligar(patch.object(e7_api, "BUILDS_CACHE_DIR", self.dir),
                   patch.object(e7_api, "_builds_memory_cache", {}),
                   patch.object(e7_api, "_builds_abrindo", {}),
                   patch.object(e7_api, "_builds_renovando", {}),
                   patch.object(e7_api, "_builds_recusado_ate", {}),
                   patch.object(e7_api, "_get_artifacts_by_code", sem_artefatos),
                   patch.object(e7_api, "INTERVALO_MINIMO", 0.0),
                   patch.object(e7_api, "_falha_de_rede_ate", 0.0))

    def test_disco_lento_nao_para_o_laco(self):
        """Quem solta a leitura é o próprio laço: se ela rodasse nele, os dois
        ficariam esperando um pelo outro."""
        lendo, soltar, soltou = threading.Event(), threading.Event(), []

        def lenta(_p):
            lendo.set()
            soltou.append(soltar.wait(3))
            return _dados(), time.time()

        async def cenario():
            pedido = asyncio.ensure_future(e7_api._get_rows_and_summary(None, "Tori"))
            while not lendo.is_set():
                await asyncio.sleep(0.005)
            soltar.set()
            return await pedido

        with patch.object(e7_api, "_load_disk_json", lenta):
            r = asyncio.run(cenario())
        self.assertEqual(soltou, [True], "o laço ficou parado esperando o disco")
        self.assertEqual(r["summary"]["sample_size"], 1)

    def test_dois_pedidos_do_mesmo_heroi_leem_o_arquivo_uma_vez(self):
        leituras = []

        def ler(_p):
            leituras.append(1)
            time.sleep(0.05)
            return _dados(), time.time()

        async def cenario():
            return await asyncio.gather(*(e7_api._get_rows_and_summary(None, "Tori") for _ in range(5)))

        with patch.object(e7_api, "_load_disk_json", ler):
            respostas = asyncio.run(cenario())
        self.assertEqual(len(leituras), 1)
        self.assertTrue(all(r is respostas[0] for r in respostas))

    def test_copia_vencida_nao_e_relida_enquanto_a_nova_nao_chega(self):
        leituras, buscas = [], []
        velha = _dados(7)

        def ler(_p):
            leituras.append(1)
            return velha, time.time() - 2 * e7_api.BUILDS_TTL_SECONDS

        async def cenario():
            soltar = asyncio.Event()

            async def buscar(_s, nome, *_a):
                buscas.append(nome)
                await soltar.wait()
                return _dados(8)

            with patch.object(e7_api, "_buscar_builds", buscar):
                for _ in range(3):
                    self.assertIs(await e7_api._get_rows_and_summary(None, "Tori"), velha)
                soltar.set()
                await asyncio.sleep(0.01)

        with patch.object(e7_api, "_load_disk_json", ler):
            asyncio.run(cenario())
        self.assertEqual((len(leituras), buscas), (1, ["Tori"]))
        # guardada com a data antiga: ela não passa por cópia em dia
        self.assertIsNone(e7_api.builds_em_dia("Tori"))

    def test_conta_e_gravacao_rodam_no_grupo_de_threads_proprio(self):
        onde = {}

        def sonda(nome, real):
            def f(*a):
                onde[nome] = threading.current_thread().name
                return real(*a)
            return f

        linhas = [{"atk": 1000, "def": 1, "hp": 1, "spd": 1, "chc": 1, "chd": 1, "eff": 1, "efr": 1,
                   "sets": {"set_speed": 4}} for _ in range(e7_api.MIN_SAMPLE_SIZE)]

        class Resposta:
            async def __aenter__(self): return self
            async def __aexit__(self, *a): return False
            def raise_for_status(self): pass
            async def text(self): return json.dumps({"data": linhas})

        class Sessao:
            def post(self, *a, **k): return Resposta()

        with patch.object(e7_api, "_aggregate", sonda("conta", e7_api._aggregate)), \
             patch.object(e7_api, "_save_disk_json", sonda("grava", e7_api._save_disk_json)), \
             patch.object(e7_api, "_load_disk_json", sonda("le", e7_api._load_disk_json)):
            r = asyncio.run(e7_api._get_rows_and_summary(Sessao(), "Ran"))
        self.assertEqual(r["summary"]["avg_atk"], 1000)
        self.assertEqual(set(onde), {"conta", "grava", "le"})
        for nome in onde.values():
            self.assertTrue(nome.startswith("e7-disco"), nome)
        self.assertEqual(e7_api._load_disk_json(e7_api._builds_cache_path("Ran"))[0], r)

    def test_leitura_da_memoria_sem_o_laco(self):
        agora = time.time()
        e7_api._lembrar_builds("A", agora, _dados(1))
        e7_api._lembrar_builds("B", agora, _dados(2))
        e7_api._lembrar_builds("Velho", agora - 2 * DIA, _dados(3))
        e7_api._lembrar_builds("Vazio", agora - 2 * 3600, _dados(rows=False))
        self.assertEqual(e7_api.builds_em_dia("A")["summary"]["sample_size"], 1)
        self.assertEqual(list(e7_api._builds_memory_cache)[-1], "A", "o usado agora vai para o fim da fila")
        for nome in ("Velho", "Vazio", "Ninguem"):
            self.assertIsNone(e7_api.builds_em_dia(nome), nome)
        self.assertEqual(e7_api.builds_na_memoria("Velho")["summary"]["sample_size"], 3)
        self.assertIsNone(e7_api.builds_na_memoria("Ninguem"))
        self.assertIsNone(e7_api.builds_na_memoria("Vazio"), "vencida e vazia não afirma nada")
        e7_api._lembrar_builds("Outro", agora, {"schema_version": -1, "rows": [1]})
        self.assertIsNone(e7_api.builds_em_dia("Outro"))
        self.assertIsNone(e7_api.builds_na_memoria("Outro"))

    def test_leitura_velha_nao_cai_por_cima_da_busca_que_terminou(self):
        nova, buscas = _dados(8), []

        def ler(_p):
            # a busca nova chega enquanto o arquivo velho ainda está sendo lido
            e7_api._lembrar_builds("Tori", time.time(), nova)
            return _dados(7), time.time() - 2 * DIA

        async def buscar(_s, nome, *_a):
            buscas.append(nome)
            return nova

        with patch.object(e7_api, "_load_disk_json", ler), patch.object(e7_api, "_buscar_builds", buscar):
            self.assertIs(asyncio.run(e7_api._get_rows_and_summary(None, "Tori")), nova)
        self.assertIs(e7_api.builds_em_dia("Tori"), nova)
        self.assertEqual(buscas, [], "não havia o que buscar de novo")


# ------------------------------------------------------- catálogos do fribbels
class _S3:
    """Sessão falsa: cada `get` espera `liberar` e devolve `corpo` (ou falha)."""

    def __init__(self, corpo=None, liberar=None, erro=None):
        self.corpo, self.liberar, self.erro, self.chamadas = corpo, liberar, erro, 0

    def get(self, *_a, **_k):
        self.chamadas += 1
        s3 = self

        class Resposta:
            async def __aenter__(self):
                if s3.liberar is not None:
                    await s3.liberar.wait()
                if s3.erro:
                    raise s3.erro
                return self

            async def __aexit__(self, *a): return False
            def raise_for_status(self): pass
            async def read(self): return json.dumps(s3.corpo).encode()
            async def json(self, content_type=None): return s3.corpo
        return Resposta()


class CatalogoVencido(_ComPatches):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.arquivo = Path(tmp.name) / "herodata.json"
        self.memoria = {"data": None, "ts": 0.0}
        self.ligar(patch.object(e7_api, "_catalogos_lendo", {}),
                   patch.object(e7_api, "_catalogos_renovando", {}),
                   patch.object(e7_api, "_catalogos_pausa_ate", {}))

    def _no_disco(self, dados, idade):
        e7_api._save_disk_json(self.arquivo, dados, time.time() - idade)

    def _pedir(self, sessao, **k):
        return e7_api._get_catalog(sessao, "http://x", self.memoria, self.arquivo, **k)

    def test_vencido_sai_na_hora_e_baixa_uma_vez_so(self):
        self._no_disco({"Velho": {}}, 2 * DIA)

        async def cenario():
            liberar = asyncio.Event()
            s3 = _S3({"Novo": {}}, liberar)
            for _ in range(2):
                respostas = await asyncio.wait_for(asyncio.gather(*(self._pedir(s3) for _ in range(4))), 2)
                self.assertEqual(respostas, [{"Velho": {}}] * 4)
            await asyncio.sleep(0.02)
            self.assertEqual(s3.chamadas, 1)
            liberar.set()
            await asyncio.gather(*e7_api._catalogos_renovando.values())
            self.assertEqual(await self._pedir(s3), {"Novo": {}})
            self.assertEqual(s3.chamadas, 1)
        asyncio.run(cenario())
        self.assertEqual(e7_api._load_disk_json(self.arquivo)[0], {"Novo": {}})

    def test_quem_espera_recebe_a_lista_nova(self):
        self._no_disco({"Velho": {}}, 2 * DIA)
        s3 = _S3({"Novo": {}})
        self.assertEqual(asyncio.run(self._pedir(s3, esperar=True)), {"Novo": {}})

    def test_quem_espera_entra_na_renovacao_que_ja_corre(self):
        self._no_disco({"Velho": {}}, 2 * DIA)

        async def cenario():
            liberar = asyncio.Event()
            s3 = _S3({"Novo": {}}, liberar)
            self.assertEqual(await self._pedir(s3), {"Velho": {}})
            espera = asyncio.ensure_future(self._pedir(s3, esperar=True))
            await asyncio.sleep(0.02)
            self.assertFalse(espera.done())
            liberar.set()
            self.assertEqual(await espera, {"Novo": {}})
            self.assertEqual(s3.chamadas, 1)
        asyncio.run(cenario())

    def test_a_rotina_renova_a_partir_de_seis_horas(self):
        self.assertEqual(warm_cache.CATALOGO_NOVO, {"esperar": True, "validade": 6 * 3600})
        s3 = _S3({"Novo": {}})
        self._no_disco({"DeHoje": {}}, 5 * 3600)
        self.assertEqual(asyncio.run(self._pedir(s3, **warm_cache.CATALOGO_NOVO)), {"DeHoje": {}})
        self.memoria.update(data=None, ts=0.0)
        self._no_disco({"DeHoje": {}}, 7 * 3600)
        self.assertEqual(asyncio.run(self._pedir(s3, **warm_cache.CATALOGO_NOVO)), {"Novo": {}})
        self.assertEqual(s3.chamadas, 1)

    def test_a_rotina_e_o_bot_pedem_para_esperar(self):
        pedidos = AsyncMock(return_value={})
        with patch.object(e7_api, "get_hero_catalog", pedidos), \
             patch.object(warm_cache, "print", lambda *a, **k: None, create=True):
            async def cenario():
                await warm_cache.baixar_portraits(None)
                await warm_cache.baixar_artes_do_catalogo(None)
                await warm_cache.baixar_rostos_do_catalogo(None)
            asyncio.run(cenario())
        self.assertEqual([c.kwargs for c in pedidos.call_args_list], [warm_cache.CATALOGO_NOVO] * 3)
        raiz = Path(admin.__file__).resolve().parent
        self.assertIn("get_hero_catalog(session, esperar=True)", (raiz / "bot.py").read_text(encoding="utf-8"))
        self.assertIn("get_artifact_catalog(session, **CATALOGO_NOVO)",
                      (raiz / "scripts" / "warm_cache.py").read_text(encoding="utf-8"))

    def test_depois_de_falhar_ninguem_insiste_por_meia_hora(self):
        self._no_disco({"Velho": {}}, 2 * DIA)
        s3 = _S3(erro=e7_api.aiohttp.ClientError("503"))

        async def cenario():
            for _ in range(3):
                self.assertEqual(await self._pedir(s3, **warm_cache.CATALOGO_NOVO), {"Velho": {}})
                self.assertEqual(await self._pedir(s3), {"Velho": {}})
        asyncio.run(cenario())
        self.assertEqual(s3.chamadas, 1)
        e7_api._catalogos_pausa_ate["http://x"] = time.time() - 1
        self.memoria["ts"] = time.time() - 2 * DIA
        asyncio.run(self._pedir(s3, esperar=True))
        self.assertEqual(s3.chamadas, 2, "passada a pausa, tenta de novo")

    def test_sem_copia_todos_esperam_o_mesmo_download(self):
        async def cenario():
            liberar = asyncio.Event()
            s3 = _S3({"Novo": {}}, liberar)
            pedidos = [asyncio.ensure_future(self._pedir(s3)) for _ in range(4)]
            await asyncio.sleep(0.05)
            self.assertFalse(any(p.done() for p in pedidos))
            pedidos[0].cancel()                 # quem desiste não derruba os outros
            liberar.set()
            respostas = await asyncio.gather(*pedidos[1:])
            self.assertEqual(respostas, [{"Novo": {}}] * 3)
            self.assertEqual(s3.chamadas, 1)
        asyncio.run(cenario())

    def test_arquivo_renovado_por_outro_processo_dispensa_o_download(self):
        self.memoria.update(data={"Velho": {}}, ts=time.time() - 2 * DIA)
        self._no_disco({"DaRotina": {}}, 3600)
        s3 = _S3({"DoS3": {}})

        async def cenario():
            self.assertEqual(await self._pedir(s3), {"Velho": {}})
            await asyncio.gather(*e7_api._catalogos_renovando.values())
            self.assertEqual(await self._pedir(s3), {"DaRotina": {}})
        asyncio.run(cenario())
        self.assertEqual(s3.chamadas, 0)


class QuemGuardaALista(_ComPatches):
    """A cópia vencida serve para mostrar. Quem guarda o que tirou dela (no
    arquivo do herói, na memória do processo, no índice) precisa da nova."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.ligar(patch.object(e7_api, "HERO_CACHE_FILE", self.dir / "herodata.json"),
                   patch.object(e7_api, "ARTIFACT_CACHE_FILE", self.dir / "artifactdata.json"),
                   patch.object(e7_api, "_hero_catalog", {"data": None, "ts": 0.0}),
                   patch.object(e7_api, "_artifact_catalog", {"data": None, "ts": 0.0}),
                   patch.object(e7_api, "_artifacts_by_code", None),
                   patch.object(e7_api, "_artifacts_by_code_de", None),
                   patch.object(e7_api, "_catalogos_lendo", {}),
                   patch.object(e7_api, "_catalogos_renovando", {}),
                   patch.object(e7_api, "_catalogos_pausa_ate", {}))
        for arquivo in (e7_api.HERO_CACHE_FILE, e7_api.ARTIFACT_CACHE_FILE):
            e7_api._save_disk_json(arquivo, {"Antigo": {"code": "a1"}}, time.time() - 2 * DIA)
        self.s3 = _S3({"Antigo": {"code": "a1"}, "Lançado Hoje": {"code": "a2"}})

    def test_nome_de_artefato_que_vai_para_o_arquivo_do_heroi(self):
        self.assertEqual(asyncio.run(e7_api._get_artifacts_by_code(self.s3))["a2"], "Lançado Hoje")

    def test_nomes_protegidos_na_traducao_das_notas(self):
        sessoes = {e7_api.HERO_CACHE_URL: _S3({"Heroi Novo": {}}), e7_api.ARTIFACT_CACHE_URL: _S3({"Artefato Novo": {}})}

        class Sessao:
            def get(self, url, **k):
                return sessoes[url].get(url, **k)

        with patch.object(admin.e7_patch_notes, "_nomes_cache", None):
            nomes = asyncio.run(admin.e7_patch_notes._nomes_do_jogo(Sessao()))
        self.assertIn("Heroi Novo", nomes)
        self.assertIn("Artefato Novo", nomes)

    def test_indice_montado_com_a_lista_velha_se_refaz_quando_a_nova_chega(self):
        indice = admin.e7_index.HeroIndex()
        construir = indice.construir

        def construir_devagar(catalogo):
            # a lista nova é gravada enquanto o índice ainda se monta com a velha
            if "Lançado Hoje" not in catalogo:
                e7_api._save_disk_json(e7_api.HERO_CACHE_FILE, self.s3.corpo, time.time())
            construir(catalogo)

        indice.construir = construir_devagar
        antes = time.time() - 60
        os.utime(e7_api.HERO_CACHE_FILE, (antes, antes))

        async def sessao():
            return self.s3

        self.ligar(patch.object(admin, "indice", indice),
                   patch.object(admin, "_get_session", sessao),
                   patch.object(admin, "_completar_com_o_compendio", dict),
                   patch.object(admin, "_indice_carimbo", 0.0),
                   patch.object(admin, "_compendio_carimbo", 0.0),
                   patch.object(admin, "_indice_conferido", 0.0),
                   patch.object(admin, "print", lambda *a, **k: None, create=True),
                   patch.object(e7_api, "get_hero_catalog", AsyncMock(return_value={"Antigo": {"code": "a1"}})))
        admin.preparar()
        self.assertNotIn("Lançado Hoje", indice.herois)
        admin._indice_em_dia()
        self.assertIn("Lançado Hoje", indice.herois)


# --------------------------------------------------- rotas com o laço parado
@contextlib.contextmanager
def laco_parado():
    """O laço do painel preso numa tarefa que não devolve o controle."""
    entrou, soltar = threading.Event(), threading.Event()

    def prender():
        entrou.set()
        soltar.wait(20)

    admin._loop.call_soon_threadsafe(prender)
    assert entrou.wait(5)
    try:
        yield
    finally:
        soltar.set()
        # o que ficou na fila termina ainda com os patches no lugar
        asyncio.run_coroutine_threadsafe(asyncio.sleep(0.05), admin._loop).result(5)


class RotasComOLacoParado(_ComPatches):
    def setUp(self):
        async def nada(*_a, **_k):
            return None

        async def sem_resposta(_nome):
            return None, True

        self.ligar(patch.object(admin, "_indice_em_dia"),
                   patch.object(admin.indice, "herois", {HEROI: {}}),
                   patch.object(admin, "_ficha_do_heroi", lambda nome: {}),
                   patch.object(admin, "_get_session", nada),
                   patch.object(e7_api, "get_hero_portrait_url", nada),
                   patch.object(e7_api, "get_build_rows", nada),
                   patch.object(admin, "_resumo_automatico_async", sem_resposta),
                   patch.object(admin.e7_overrides, "obter", lambda nome: {}),
                   patch.object(e7_api, "_builds_memory_cache", {}),
                   patch.object(e7_api, "_hero_catalog", {"data": {}, "ts": time.time()}),
                   # rodar() espera BUILDS_PRAZO_PAINEL + 3
                   patch.object(admin, "BUILDS_PRAZO_PAINEL", -2.7))
        admin.app.config.update(TESTING=False, PROPAGATE_EXCEPTIONS=False, SECRET_KEY="isolated-test-key")
        self.addCleanup(admin.app.config.update, TESTING=True, PROPAGATE_EXCEPTIONS=None)
        self.client = admin.app.test_client()

    def _get(self, url, **k):
        t0 = time.monotonic()
        r = self.client.get(url, **k)
        return r, time.monotonic() - t0

    def test_heroi_em_dia_na_memoria_nem_passa_pelo_laco(self):
        e7_api._lembrar_builds(HEROI, time.time(), _dados(42))
        with laco_parado(), patch.object(admin, "rodar", side_effect=AssertionError("foi ao laço")):
            ficha, _ = self._get(f"/api/heroi/{HEROI}")
            builds, _ = self._get(f"/api/heroi/{HEROI}/builds")
        self.assertEqual((ficha.status_code, builds.status_code), (200, 200))
        self.assertEqual(ficha.get_json()["automatico"]["sample_size"], 42)
        self.assertFalse(ficha.get_json()["falha_ao_buscar"])
        self.assertEqual(builds.get_json()["rows"], [{"atk": 42}])

    def test_catalogo_vencido_volta_ao_caminho_normal(self):
        # só ele renova o catálogo: pular sempre deixaria a arte velha para sempre
        e7_api._lembrar_builds(HEROI, time.time(), _dados(42))
        self.assertIsNotNone(admin._heroi_na_memoria(HEROI))
        e7_api._hero_catalog["ts"] = time.time() - 2 * DIA
        self.assertIsNone(admin._heroi_na_memoria(HEROI))

    def test_heroi_so_com_copia_vencida_sai_com_ela(self):
        e7_api._lembrar_builds(HEROI, time.time() - 3 * DIA, _dados(9))
        with laco_parado():
            ficha, _ = self._get(f"/api/heroi/{HEROI}")
            builds, _ = self._get(f"/api/heroi/{HEROI}/builds")
        self.assertEqual((ficha.status_code, builds.status_code), (200, 200))
        self.assertEqual(ficha.get_json()["automatico"]["sample_size"], 9)
        self.assertFalse(ficha.get_json()["falha_ao_buscar"])
        self.assertEqual(builds.get_json()["rows"], [{"atk": 9}])

    def test_busca_que_falha_com_o_laco_livre_tambem_usa_a_copia_vencida(self):
        # disco lento: o laço responde, mas a leitura não volta no prazo
        e7_api._lembrar_builds(HEROI, time.time() - 3 * DIA, _dados(9))

        async def nunca_volta(*_a):
            await asyncio.sleep(0.5)

        with patch.object(admin, "BUILDS_PRAZO_PAINEL", 0.05), \
             patch.object(e7_api, "get_build_rows", nunca_volta), \
             patch.object(admin, "_resumo_automatico_async", nunca_volta):
            ficha, _ = self._get(f"/api/heroi/{HEROI}")
            builds, _ = self._get(f"/api/heroi/{HEROI}/builds")
        self.assertEqual(ficha.get_json()["automatico"]["sample_size"], 9)
        self.assertEqual((builds.status_code, builds.get_json()), (200, {"rows": [{"atk": 9}]}))

    def test_copia_vazia_e_vencida_nao_vira_heroi_sem_builds(self):
        e7_api._lembrar_builds(HEROI, time.time() - 2 * 3600, _dados(rows=False))
        self._sem_builds_e_sem_500()

    def test_heroi_fora_da_memoria_sai_sem_builds_e_nao_500(self):
        self._sem_builds_e_sem_500()

    def _sem_builds_e_sem_500(self):
        with laco_parado():
            ficha, _ = self._get(f"/api/heroi/{HEROI}")
            builds, _ = self._get(f"/api/heroi/{HEROI}/builds")
        self.assertEqual(ficha.status_code, 200)
        self.assertTrue(ficha.get_json()["falha_ao_buscar"])
        self.assertNotIn("s-maxage", ficha.headers["Cache-Control"], "resposta degradada não vai para a borda")
        self.assertEqual(builds.status_code, 503)
        self.assertEqual(builds.headers["Retry-After"], "10")
        self.assertNotIn("s-maxage", builds.headers.get("Cache-Control", ""))

    def test_builds_separa_falha_de_heroi_sem_builds(self):
        with patch.object(admin, "BUILDS_PRAZO_PAINEL", 5):
            self.assertEqual(self._get(f"/api/heroi/{HEROI}/builds")[0].status_code, 404)

            async def fora(*_a):
                raise e7_api.FalhaAoBuscar("fribbels fora")
            with patch.object(e7_api, "get_build_rows", fora):
                self.assertEqual(self._get(f"/api/heroi/{HEROI}/builds")[0].status_code, 503)
        e7_api._lembrar_builds(HEROI, time.time(), _dados(rows=False))
        self.assertEqual(self._get(f"/api/heroi/{HEROI}/builds")[0].status_code, 404)

    def test_previa_de_artefato_nao_depende_do_laco(self):
        ficha = {"efz01": {"name": "Escudo", "rarity": 5, "role": "knight"}, "efz02": {"name": "Sem raridade"}}
        with patch.object(admin.e7_codex, "artefatos", lambda: ficha), \
             patch.object(e7_api, "_artifact_catalog", {"data": None, "ts": 0.0}), \
             patch.object(admin, "rodar", side_effect=AssertionError("foi ao laço")):
            r, _ = self._get("/api/codex/artefato/efz01")
            self.assertEqual((r.status_code, r.get_json()["raridade"]), (200, 5))
            self.assertIn("s-maxage", r.headers["Cache-Control"])
            etag = r.headers["ETag"]
            self.assertEqual(self._get("/api/codex/artefato/efz01", headers={"If-None-Match": etag})[0].status_code, 304)
            # raridade de reserva: do catálogo em memória, e zero sem ele
            self.assertEqual(self._get("/api/codex/artefato/efz02")[0].get_json()["raridade"], 0)
            e7_api._artifact_catalog["data"] = {"X": {"code": "efz02", "rarity": 4}, "Y": {}}
            self.assertEqual(self._get("/api/codex/artefato/efz02")[0].get_json()["raridade"], 4)


# --------------------------------------------------------------- vigia do laço
class VigiaDoLaco(unittest.TestCase):
    def setUp(self):
        self.laco = asyncio.new_event_loop()
        self.thread = threading.Thread(target=self.laco.run_forever, daemon=True)
        self.thread.start()
        self.avisos, self.parar = [], threading.Event()
        self.addCleanup(self._fim)

    def _vigiar(self, limite):
        vigia = threading.Thread(target=e7_vigia.vigiar, daemon=True, args=(self.laco, self.thread.ident),
                                 kwargs=dict(avisar=self.avisos.append, limite=limite, intervalo=0.01, parar=self.parar))
        vigia.start()
        return vigia

    def _aviso(self, texto):
        """O aviso com esse texto, em qualquer posição: numa máquina que engasga
        o vigia também avisa, com razão, que o processo inteiro parou."""
        self._esperar(lambda: any(texto in a for a in self.avisos))
        achados = [a for a in self.avisos if texto in a]
        self.assertTrue(achados, self.avisos)
        return achados[0]

    def _fim(self):
        self.parar.set()
        self.laco.call_soon_threadsafe(self.laco.stop)
        self.thread.join(5)
        self.laco.close()

    def _esperar(self, condicao, prazo=10):
        fim = time.monotonic() + prazo
        while not condicao() and time.monotonic() < fim:
            time.sleep(0.01)
        return condicao()

    def test_aponta_onde_o_laco_parou_e_quando_voltou(self):
        soltar = threading.Event()
        self.addCleanup(soltar.set)

        def funcao_que_prende():
            soltar.wait(20)

        self.laco.call_soon_threadsafe(funcao_que_prende)
        self._vigiar(limite=0.3)
        aviso = self._aviso("laço sem responder há")
        self.assertIn("funcao_que_prende", aviso)
        self.assertIn("test_lentidao_servidor.py", aviso)
        self.assertNotIn(str(Path(__file__).parent), aviso, "só o nome do arquivo, sem a pasta")
        soltar.set()
        self._aviso("laço voltou depois de")

    def test_laco_livre_nao_gera_aviso_e_o_vigia_para(self):
        vigia = self._vigiar(limite=8)
        time.sleep(0.2)
        self.parar.set()
        vigia.join(10)
        self.assertFalse(vigia.is_alive())
        self.assertEqual(self.avisos, [])


# ---------------------------------------------------------- contador de visitas
class VisitasComDiscoLento(_ComPatches):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.caminho = Path(tmp.name) / "visitas.json"
        self.ligar(patch.object(e7_visits, "VISITAS_PATH", self.caminho),
                   patch.object(e7_visits, "_memoria", None),
                   patch.object(e7_visits, "_sujo", False),
                   patch.object(e7_visits, "_ultima_gravacao", 0.0),
                   patch.object(e7_visits, "INTERVALO_GRAVACAO", 0),
                   patch.object(e7_visits, "_presentes", {}),
                   patch.object(e7_visits._gravador, "garantir", lambda: None))
        self.gravando, self.soltar = threading.Event(), threading.Event()
        self.addCleanup(self.soltar.set)

    def _visitas_no_arquivo(self):
        dias = json.loads(self.caminho.read_text(encoding="utf-8"))["dias"]
        return sum(d["visitas"] for d in dias.values())

    def _gravacao_presa(self):
        """Uma visita cuja gravação parou no disco; devolve a thread dela."""
        real = e7_atomico.substituir

        def lenta(*a, **k):
            if not self.gravando.is_set():
                self.gravando.set()
                self.soltar.wait(20)
            return real(*a, **k)

        self.ligar(patch.object(e7_atomico, "substituir", lenta))
        t = threading.Thread(target=e7_visits.registrar, args=("203.0.113.1", NAVEGADOR), daemon=True)
        t.start()
        self.assertTrue(self.gravando.wait(5))
        return t

    def _sem_travar(self, *chamadas):
        def tudo():
            for f in chamadas:
                f()
        t = threading.Thread(target=tudo, daemon=True)
        t.start()
        t.join(3)
        return not t.is_alive()

    def test_gravacao_lenta_nao_segura_o_visitante(self):
        presa = self._gravacao_presa()
        self.assertTrue(self._sem_travar(
            lambda: e7_visits.registrar("203.0.113.2", NAVEGADOR),
            lambda: e7_visits.presenca("203.0.113.2", NAVEGADOR, aba="inicio", aberturas={"inicio": 1}),
            e7_visits.online, e7_visits.resumo, e7_visits.em_alta),
            "a visita esperou a gravação de outra")
        self.soltar.set()
        presa.join(5)
        # o que chegou durante a gravação ficou pendente, não se perdeu
        self.assertEqual(self._visitas_no_arquivo(), 1)
        self.assertTrue(e7_visits._sujo)
        e7_visits.encerrar()
        self.assertEqual(self._visitas_no_arquivo(), 2)
        self.assertFalse(e7_visits._sujo)

    def test_gravacao_velha_nao_cai_por_cima_da_nova(self):
        presa = self._gravacao_presa()
        self.assertTrue(self._sem_travar(lambda: e7_visits.registrar("203.0.113.2", NAVEGADOR)))
        nova = threading.Thread(target=e7_visits.encerrar, daemon=True)
        nova.start()
        nova.join(0.2)
        self.assertTrue(nova.is_alive(), "a gravação nova espera a que está em curso")
        self.soltar.set()
        presa.join(5)
        nova.join(5)
        self.assertEqual(self._visitas_no_arquivo(), 2)

    def test_saida_do_processo_espera_a_gravacao_em_curso(self):
        # sem mais nada pendente: a visita está só na gravação que não terminou
        presa = self._gravacao_presa()
        self.assertFalse(e7_visits._sujo)
        saidas = [threading.Thread(target=f, daemon=True)
                  for f in (e7_visits.encerrar, e7_visits._gravador.descarregar)]
        for t in saidas:
            t.start()
            t.join(0.2)
            self.assertTrue(t.is_alive(), "saiu com a gravação pela metade")
        self.soltar.set()
        for t in (presa, *saidas):
            t.join(5)
        self.assertEqual(self._visitas_no_arquivo(), 1)

    def test_falha_ao_gravar_deixa_a_visita_pendente(self):
        with patch.object(e7_atomico, "substituir", side_effect=PermissionError("em uso")):
            e7_visits.registrar("203.0.113.1", NAVEGADOR)
        self.assertTrue(e7_visits._sujo)
        self.assertFalse(self.caminho.exists())
        self.assertEqual(list(self.caminho.parent.glob("*.tmp")), [])
        e7_visits.registrar("203.0.113.2", NAVEGADOR)
        self.assertEqual(self._visitas_no_arquivo(), 2)
        self.assertFalse(e7_visits._sujo)


# ------------------------------------------------------------------------- PvE
class CatalogoDoPve(unittest.TestCase):
    def test_a_data_da_ultima_coleta_sai_do_indice(self):
        with tempfile.TemporaryDirectory() as pasta:
            banco = Path(pasta) / "pve.sqlite3"
            with e7_pve.connection(banco) as db:
                for n, dia in enumerate(("2026-12-01", "2026-12-20", "2026-12-10")):
                    db.execute("INSERT INTO snapshots VALUES ('abismo',?,'0','world_global','heroes','','20261028','','',?,1,'{}')",
                               (str(n), dia))
                plano = " ".join(r[3] for r in db.execute("EXPLAIN QUERY PLAN SELECT max(observed) FROM snapshots"))
            self.assertIn("pve_snapshot_observed", plano)
            self.assertEqual(e7_pve.catalog(banco)["updated"], "2026-12-20")
            e7_pve._catalog.cache_clear()

    def test_falha_ao_preparar_nao_derruba_a_subida_do_painel(self):
        with patch.object(admin.e7_pve, "catalog", side_effect=OSError("disco")), \
             patch.object(admin, "print", create=True) as aviso:
            admin._aquecer_pve()
        self.assertEqual(aviso.call_count, 1)


# ------------------------------------------------------------ busca de jogador
def _busca_de_antes(chave, listas):
    """A varredura sobre dicionários que o `Catalogo` substituiu."""
    achados = [(n, u) for linhas in listas for n, u in linhas if chave in n]
    melhores = heapq.nsmallest(30, achados, key=lambda item: (
        item[0] != chave, not item[0].startswith(chave), item[0], item[1]["world_code"]))
    return [u for _, u in melhores], len(achados)


class BuscaEmBlocosDeTexto(_ComPatches):
    NOMES = (["Ana", "ANA", "ana", "Banana", "ana maria", "Mariana", "anaana", "Zed", "ß", "Straße", "STRASSE",
              "İzmir", "李雷", "李", "の", "김치", "😀ana", "an\na", "a\nb", "\n", " ana ", "\ud800x", "naan", "x" * 70]
             + [f"Outro{i}" for i in range(60)] + [f"banana{i % 7}" for i in range(40)])
    CHAVES = ["ana", "an", "na", "a", "anaana", "outro", "outro1", "banana", "ss", "ß", "i̇", "李", "の", "김",
              "😀", "a\nb", "n\na", "\n", "a\n", "\nana", "ana\nana", " ", "zz", "x" * 70, "x" * 71, "\ud800", "", "anaz"]

    def setUp(self):
        self.pares = {}
        for n, mundo in enumerate(("world_kor", "world_asia", "world_global")):
            nomes = self.NOMES[n:] + self.NOMES[:n]
            self.pares[mundo] = [(nome, str(1000 * n + i)) for i, nome in enumerate(nomes)]
        self.catalogos = [busca.Catalogo(m, p) for m, p in self.pares.items()]
        self.dicionarios = {m: [{"nome": nome, "nick_no": no, "world_code": m, "servidor": e7_gg.MUNDOS[m]}
                                for nome, no in p] for m, p in self.pares.items()}

    def test_por_fora_e_a_mesma_lista(self):
        for catalogo, lista in zip(self.catalogos, self.dicionarios.values()):
            self.assertEqual(len(catalogo), len(lista))
            self.assertEqual(list(catalogo), lista)
        with self.assertRaises(IndexError):
            self.catalogos[0][len(self.catalogos[0])]
        with self.assertRaises(IndexError):
            self.catalogos[0][-1]
        self.assertEqual(list(busca.Catalogo("world_kor", [])), [])
        self.assertIsNone(busca.Catalogo("world_kor", []).por_nome("ana"))

    def test_mesmos_resultados_na_mesma_ordem(self):
        listas = [[(u["nome"].casefold(), u) for u in lista] for lista in self.dicionarios.values()]
        for chave in self.CHAVES:
            with self.subTest(chave=chave):
                self.assertEqual(busca._varrer(chave, self.catalogos), _busca_de_antes(chave, listas))

    def test_nome_exato_como_no_dicionario(self):
        for catalogo, lista in zip(self.catalogos, self.dicionarios.values()):
            por_nome = {u["nome"].casefold(): u for u in lista}       # repetido: vale o último
            for nome in self.NOMES + self.CHAVES + ["ninguem", "Ana ", "outro"]:
                with self.subTest(nome=nome):
                    self.assertEqual(catalogo.por_nome(nome), por_nome.get(nome.casefold()))

    def test_arquivo_salvo_continua_no_formato_de_antes(self):
        with tempfile.TemporaryDirectory() as pasta:
            arquivo, referencia = Path(pasta) / "novo.json", Path(pasta) / "antes.json"
            muitos = [(f"Conta {i}", str(i)) for i in range(12001)]
            for pares in ([], self.pares["world_kor"], muitos):
                catalogo = busca.Catalogo("world_kor", pares)
                busca._salvar(arquivo, catalogo)
                e7_atomico.gravar_json(referencia, list(catalogo))
                self.assertEqual(arquivo.read_bytes(), referencia.read_bytes())
            _, relido = busca._ler_salvo(arquivo, "world_kor")
            self.assertEqual(list(relido), list(busca.Catalogo("world_kor", muitos)))

    def test_arquivo_de_outro_formato_e_baixado_de_novo(self):
        class Resposta:
            async def __aenter__(self): return self
            async def __aexit__(self, *a): return False
            def raise_for_status(self): pass
            async def read(self): return b'{"users": [{"nick_nm": "Fulano", "nick_no": 7}, {"nick_nm": ""}]}'

        class Sessao:
            def get(self, *a, **k): return Resposta()

        for conteudo in ("[1, 2]", '{"a": 1}', '[{"nome": "x"}]', '[{"nome": "x", "nick_no": 3}]', "{"):
            with self.subTest(conteudo=conteudo), tempfile.TemporaryDirectory() as pasta, \
                 patch.object(e7_api, "CACHE_DIR", Path(pasta)), patch.dict(busca._cache, clear=True), \
                 patch.dict(busca._locks, clear=True), patch.dict(busca._tarefas, clear=True), \
                 patch.dict(busca._falhou_em, clear=True):
                (Path(pasta) / "busca_world_kor.json").write_text(conteudo, encoding="utf-8")
                usuarios, antigo = asyncio.run(busca.catalogo(Sessao(), "world_kor"))
                self.assertFalse(antigo)
                self.assertEqual([(u["nome"], u["nick_no"]) for u in usuarios], [("Fulano", "7")])

    def test_ocupa_uma_fracao_dos_dicionarios(self):
        quantos = 20000
        catalogo = busca.Catalogo("world_kor", ((f"Jogador{i}", str(10 ** 9 + i)) for i in range(quantos)))
        partes = [getattr(catalogo, nome) for nome in catalogo.__slots__ if nome != "mundo"]
        self.assertEqual({type(p.bloco) for p in partes}, {bytes})
        total = sum(sys.getsizeof(p.bloco) + sys.getsizeof(p.inicio) for p in partes)
        self.assertEqual(len(catalogo), quantos)
        self.assertLess(total / quantos, 100, "em dicionários eram mais de 500 bytes por conta")

    def test_gravacao_presa_nao_ocupa_as_threads_das_builds(self):
        soltar, gravando = threading.Event(), threading.Event()
        self.addCleanup(soltar.set)

        def presa(*_a):
            gravando.set()
            soltar.wait(20)

        class Resposta:
            async def __aenter__(self): return self
            async def __aexit__(self, *a): return False
            def raise_for_status(self): pass
            async def read(self): return b'{"users": [{"nick_nm": "Fulano", "nick_no": 7}]}'

        class Sessao:
            def get(self, *a, **k): return Resposta()

        async def cenario():
            downloads = [asyncio.ensure_future(busca._baixar(Sessao(), m)) for m in e7_gg.MUNDOS]
            while not gravando.is_set() or len(busca._cache) < len(e7_gg.MUNDOS):
                await asyncio.sleep(0.005)
            try:
                return await asyncio.wait_for(e7_api._fora_do_laco(lambda: "livre"), 3)
            finally:
                soltar.set()
                await asyncio.gather(*downloads)

        with patch.object(busca, "_salvar", presa), patch.dict(busca._cache, clear=True), \
             patch.dict(busca._falhou_em, clear=True):
            self.assertEqual(asyncio.run(cenario()), "livre")


if __name__ == "__main__":
    unittest.main()
