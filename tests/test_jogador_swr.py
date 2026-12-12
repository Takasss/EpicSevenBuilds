"""Stale-while-revalidate do /api/jogador.

A rota esperava a API oficial dentro da requisição; com a Smilegate lenta,
oito jogadores vencidos prendiam as oito threads do waitress e o site inteiro
parava. Agora:

* jogador com arquivo e janela de 6 h vencida responde do arquivo na hora e
  sincroniza em segundo plano, numa tarefa só por jogador;
* jogador sem arquivo nenhum espera a sincronização, mas sem fila: sem vaga no
  `_limite_sync`, 503 com Retry-After na hora;
* o `?forcar=1` do dono segue síncrono.

Sem rede (o `_chamar` é falso) e sem tocar em cache/ de verdade.
"""
import asyncio
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_gg
from e7.e7_atomico import gravar_json

IDENT = {"nick_no": "77", "world_code": "world_global", "nome": "Fulano"}
CHAVE = "world_global_77"
TEMPORADA = "pvp_rta_ss99"


def _bruto(seq: int) -> dict:
    """Partida crua mínima no formato da API oficial."""
    return {"battle_seq": seq, "season_code": TEMPORADA,
            "battle_day": "2026-09-01 10:00:00.0", "iswin": 1}


class ApiFalsa:
    """Faz o papel do `e7_gg._chamar`. O `getBattleList` fica parado até
    `liberar` (um threading.Event, para servir tanto ao asyncio.run do teste
    quanto ao laço do admin, que roda em outra thread)."""

    def __init__(self, presa=False, falha=None):
        self.liberar = threading.Event()
        if not presa:
            self.liberar.set()
        self.falha = falha
        self.chamadas = []

    async def __call__(self, session, metodo, params):
        self.chamadas.append((metodo, dict(params)))
        if metodo == "getBattleList":
            limite = time.monotonic() + 15
            while not self.liberar.is_set():
                if time.monotonic() > limite:
                    raise e7_gg.FalhaAoBuscar("teste: API presa demais")
                await asyncio.sleep(0.005)
            if self.falha:
                raise self.falha
            return {"battle_list": [_bruto(2)] if params["current_page"] == 1 else []}
        if metodo in ("getUserInfo", "getUserInfoSeason"):
            return {"nickname": "Fulano", "rank": 5, "battle_info": {}}
        raise AssertionError(f"chamada inesperada: {metodo}")

    def listas(self) -> int:
        return sum(1 for m, _ in self.chamadas if m == "getBattleList")

    def perfis(self) -> int:
        return sum(1 for m, _ in self.chamadas if m.startswith("getUserInfo"))


class _Base(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp = Path(self._tmp.name)
        self.api = ApiFalsa()

        async def resolver(session, nome):
            return dict(IDENT)

        async def catalogo(session, dados, nomes_extra=None):
            return {}

        # quantas sincronizações começaram (a trava por jogador já evita
        # chamadas repetidas à API; aqui se conta tarefa, não chamada)
        self.syncs = []
        sincronizar_original = e7_gg.sincronizar

        async def sincronizar(session, ident, forcar=False, esperar_vaga=True):
            self.syncs.append({"forcar": forcar, "esperar_vaga": esperar_vaga})
            return await sincronizar_original(session, ident, forcar, esperar_vaga)

        for p in (patch.object(e7_gg, "PARTIDAS_DIR", self.tmp),
                  patch.object(e7_gg, "NICKS_FILE", self.tmp / "gg_nicks.json"),
                  patch.dict(e7_gg._temporadas_cache, clear=True),
                  patch.dict(e7_gg._memoria_sync, clear=True),
                  patch.dict(e7_gg._locks_jogadores, clear=True),
                  patch.dict(e7_gg._perfil_cache, clear=True),
                  patch.dict(e7_gg._tarefas_em_fundo, clear=True),
                  patch.object(e7_gg, "_limite_sync", asyncio.Semaphore(3)),
                  patch.object(e7_gg, "_esperas_de_sync", 0),
                  patch.object(e7_gg, "_chamar", self._chamar),
                  patch.object(e7_gg, "resolver", resolver),
                  patch.object(e7_gg, "sincronizar", sincronizar),
                  patch.object(e7_gg, "nomes_conhecidos", lambda: {}),
                  patch.object(e7_gg.e7_player, "montar_catalogo", catalogo),
                  patch.dict(os.environ, {"EPIC7_JOGADOR": "Fixo",
                                          "EPIC7_JOGADOR_NICKNO": "1",
                                          "EPIC7_JOGADOR_WORLD": "world_global"})):
            p.start()
            self.addCleanup(p.stop)
        # registrado depois dos patches, roda ANTES de desfazê-los: nenhuma
        # tarefa de fundo pode sobrar e cair no `_chamar` de verdade
        self.addCleanup(self._drenar)

    async def _chamar(self, session, metodo, params):
        # indireção: o teste pode trocar `self.api` depois do setUp
        return await self.api(session, metodo, params)

    def _drenar(self):
        self.api.liberar.set()
        limite = time.monotonic() + 15
        while e7_gg._tarefas_em_fundo and time.monotonic() < limite:
            time.sleep(0.01)
        self.assertFalse(e7_gg._tarefas_em_fundo, "tarefa de fundo não terminou")

    def _arquivar(self, idade: float):
        """Arquivo local com uma partida, sincronizado há `idade` segundos."""
        e7_gg._gravar_temporada(IDENT, TEMPORADA, {"1": e7_gg._normalizar(_bruto(1))})
        gravar_json(e7_gg._pasta(IDENT) / "_meta.json",
                    {"esquema": e7_gg.ESQUEMA, "sincronizado_em": time.time() - idade})

    def _guardadas(self) -> set:
        return set(e7_gg._ler_temporada(IDENT, TEMPORADA))


VENCIDO = e7_gg.TTL_SEGUNDOS + 600
EM_DIA = 60


# ------------------------------------------------------------ e7_gg.analisar
class AnaliseSWR(_Base):
    def test_arquivo_vencido_responde_na_hora_e_sincroniza_uma_vez_so(self):
        self._arquivar(VENCIDO)
        self.api = ApiFalsa(presa=True)

        async def cenario():
            respostas = await asyncio.wait_for(asyncio.gather(
                *(e7_gg.analisar(None, "Fulano") for _ in range(3))), timeout=3)
            await asyncio.sleep(0.05)            # a tarefa de fundo já começou
            listas_com_api_presa = self.api.listas()
            tarefa = e7_gg._tarefa_viva(("sync", CHAVE))
            self.api.liberar.set()
            await tarefa
            depois = await e7_gg.analisar(None, "Fulano")
            return respostas, listas_com_api_presa, depois

        respostas, listas_com_api_presa, depois = asyncio.run(cenario())
        for r in respostas:
            self.assertTrue(r["atualizando"])
            self.assertEqual(r["arquivo"]["novas"], 0)
            self.assertEqual([p["battle_seq"] for p in r["match_history"]], ["1"])
            self.assertGreater(r["cache_idade"], e7_gg.TTL_SEGUNDOS)
        self.assertEqual(listas_com_api_presa, 1, "três visitas, uma sincronização só")
        self.assertEqual(self.api.listas(), 1)
        self.assertEqual(self.syncs, [{"forcar": False, "esperar_vaga": True}],
                         "uma tarefa só para as três visitas")
        # a visita seguinte já vê a partida que entrou em segundo plano
        self.assertFalse(depois["atualizando"])
        self.assertEqual([p["battle_seq"] for p in depois["match_history"]], ["2", "1"])
        self.assertLess(depois["cache_idade"], 60)

    def test_arquivo_em_dia_nao_chama_a_api_nem_marca_atualizando(self):
        self._arquivar(EM_DIA)
        e7_gg._perfil_cache[("world_global", "77", TEMPORADA)] = {
            "ts": time.time(), "dados": {"nickname": "Fulano"}}
        r = asyncio.run(e7_gg.analisar(None, "Fulano"))
        self.assertFalse(r["atualizando"])
        self.assertEqual(self.api.chamadas, [])
        self.assertEqual(r["perfil"], {"nickname": "Fulano"})

    def test_sem_arquivo_espera_a_sincronizacao(self):
        r = asyncio.run(e7_gg.analisar(None, "Fulano"))
        self.assertEqual(r["arquivo"]["novas"], 1)
        self.assertEqual([p["battle_seq"] for p in r["match_history"]], ["2"])
        self.assertFalse(r["atualizando"])
        self.assertEqual(self.api.listas(), 1)
        self.assertEqual(self.syncs, [{"forcar": False, "esperar_vaga": False}])
        self.assertEqual(r["perfil"].get("nickname"), "Fulano")

    def test_sem_arquivo_e_sem_vaga_recusa_sem_chamar_a_api(self):
        async def cenario():
            sem = e7_gg._limite_sync
            for _ in range(3):
                await sem.acquire()               # três sincronizações lentas em curso
            inicio = time.monotonic()
            with self.assertRaises(e7_gg.SincronizacaoOcupada):
                await e7_gg.analisar(None, "Fulano")
            return time.monotonic() - inicio

        self.assertLess(asyncio.run(cenario()), 0.5)
        self.assertEqual(self.api.listas(), 0)
        self.assertEqual(self.syncs, [])
        self.assertFalse(e7_gg._tarefas_em_fundo)

    def test_sem_arquivo_com_esperas_demais_recusa(self):
        with patch.object(e7_gg, "_esperas_de_sync", e7_gg.MAX_ESPERAS_DE_SYNC):
            with self.assertRaises(e7_gg.SincronizacaoOcupada):
                asyncio.run(e7_gg.analisar(None, "Fulano"))
        self.assertEqual(self.api.listas(), 0)

    def test_duas_primeiras_visitas_ao_mesmo_jogador_esperam_a_mesma_tarefa(self):
        self.api = ApiFalsa(presa=True)

        async def cenario():
            pedidos = [asyncio.ensure_future(e7_gg.analisar(None, "Fulano")) for _ in range(2)]
            await asyncio.sleep(0.05)
            esperas = e7_gg._esperas_de_sync
            self.api.liberar.set()
            return esperas, await asyncio.gather(*pedidos)

        esperas, respostas = asyncio.run(cenario())
        self.assertEqual(esperas, 2)
        self.assertEqual(self.api.listas(), 1)
        self.assertEqual(len(self.syncs), 1)
        self.assertEqual(e7_gg._esperas_de_sync, 0)
        for r in respostas:
            self.assertEqual(len(r["match_history"]), 1)

    def test_arquivo_vencido_com_vagas_ocupadas_responde_do_arquivo(self):
        # o atalho do arquivo não entra na fila das sincronizações lentas
        self._arquivar(VENCIDO)

        async def cenario():
            for _ in range(3):
                await e7_gg._limite_sync.acquire()
            r = await asyncio.wait_for(e7_gg.analisar(None, "Fulano"), timeout=1)
            for _ in range(3):
                e7_gg._limite_sync.release()
            await e7_gg._tarefa_viva(("sync", CHAVE))
            return r

        r = asyncio.run(cenario())
        self.assertTrue(r["atualizando"])
        self.assertEqual(self.api.listas(), 1)        # só depois de liberadas as vagas

    def test_falha_em_segundo_plano_nao_prende_o_jogador(self):
        self._arquivar(VENCIDO)
        e7_gg._perfil_cache[("world_global", "77", TEMPORADA)] = {
            "ts": time.time(), "dados": {"nickname": "Fulano"}}
        self.api = ApiFalsa(falha=e7_gg.FalhaAoBuscar("HTTP 503"))

        async def cenario():
            r1 = await e7_gg.analisar(None, "Fulano")
            t1 = e7_gg._tarefa_viva(("sync", CHAVE))
            await asyncio.wait([t1])
            r2 = await e7_gg.analisar(None, "Fulano")
            t2 = e7_gg._tarefa_viva(("sync", CHAVE))
            await asyncio.wait([t2])
            return r1, r2, t1, t2

        r1, r2, t1, t2 = asyncio.run(cenario())
        self.assertTrue(r1["atualizando"])
        self.assertTrue(r2["atualizando"])          # nova tentativa, não ficou marcado em dia
        self.assertIsNot(t1, t2)
        self.assertIsInstance(t1.exception(), e7_gg.FalhaAoBuscar)
        self.assertEqual(self.api.listas(), 2)
        self.assertEqual(self._guardadas(), {"1"})
        self.assertEqual(r2["match_history"][0]["battle_seq"], "1")

    def test_forcar_continua_sincrono(self):
        self._arquivar(EM_DIA)
        e7_gg._perfil_cache[("world_global", "77", TEMPORADA)] = {
            "ts": time.time(), "dados": {"nickname": "Velho"}}
        r = asyncio.run(e7_gg.analisar(None, "Fulano", forcar=True))
        self.assertEqual(r["arquivo"]["novas"], 1)
        self.assertFalse(r["atualizando"])
        self.assertEqual(self.api.listas(), 1)
        self.assertEqual(self.syncs, [{"forcar": True, "esperar_vaga": True}])
        self.assertEqual(r["perfil"].get("nickname"), "Fulano")    # perfil buscado na hora
        self.assertEqual(self._guardadas(), {"1", "2"})

    def test_forcar_espera_a_vaga_em_vez_de_recusar(self):
        self._arquivar(EM_DIA)

        async def cenario():
            for _ in range(3):
                await e7_gg._limite_sync.acquire()
            pedido = asyncio.ensure_future(e7_gg.analisar(None, "Fulano", forcar=True))
            await asyncio.sleep(0.05)
            ainda_esperando = not pedido.done()
            for _ in range(3):
                e7_gg._limite_sync.release()
            return ainda_esperando, await pedido

        ainda_esperando, r = asyncio.run(cenario())
        self.assertTrue(ainda_esperando)
        self.assertEqual(r["arquivo"]["novas"], 1)


class PerfilSWR(_Base):
    CHAVE_PERFIL = ("world_global", "77", TEMPORADA)

    def test_perfil_vencido_sai_da_copia_e_renova_em_fundo(self):
        e7_gg._perfil_cache[self.CHAVE_PERFIL] = {"ts": 0, "dados": {"nickname": "Velho"}}

        async def cenario():
            dados = await e7_gg._perfil(None, IDENT, TEMPORADA, espera=1)
            await e7_gg._tarefa_viva(("perfil",) + self.CHAVE_PERFIL)
            return dados

        self.assertEqual(asyncio.run(cenario()), {"nickname": "Velho"})
        self.assertEqual(e7_gg._perfil_cache[self.CHAVE_PERFIL]["dados"]["nickname"], "Fulano")

    def test_sem_copia_espera_pouco_e_a_tarefa_continua(self):
        lenta = threading.Event()

        async def chamar(session, metodo, params):
            while not lenta.is_set():
                await asyncio.sleep(0.005)
            return {"nickname": "Fulano", "battle_info": {}}

        async def cenario():
            with patch.object(e7_gg, "_chamar", chamar):
                inicio = time.monotonic()
                dados = await e7_gg._perfil(None, IDENT, TEMPORADA, espera=0.05)
                gasto = time.monotonic() - inicio
                tarefa = e7_gg._tarefa_viva(("perfil",) + self.CHAVE_PERFIL)
                lenta.set()
                await tarefa
            return dados, gasto

        dados, gasto = asyncio.run(cenario())
        self.assertEqual(dados, {})
        self.assertLess(gasto, 0.5)
        self.assertEqual(e7_gg._perfil_cache[self.CHAVE_PERFIL]["dados"]["nickname"], "Fulano")

    def test_sem_espera_comportamento_antigo(self):
        e7_gg._perfil_cache[self.CHAVE_PERFIL] = {"ts": 0, "dados": {"nickname": "Velho"}}
        dados = asyncio.run(e7_gg._perfil(None, IDENT, TEMPORADA))
        self.assertEqual(dados["nickname"], "Fulano")
        self.assertFalse(e7_gg._tarefas_em_fundo)


# ------------------------------------------------------------- rota do admin
class RotaJogador(_Base):
    def setUp(self):
        super().setUp()

        async def sem_sessao():
            return None             # o `_chamar` é falso: nada de aiohttp de verdade

        for p in (patch.object(admin, "_indice_em_dia"),
                  patch.object(admin, "_get_session", sem_sessao),
                  patch.object(admin.e7_visits, "registrar")):
            p.start()
            self.addCleanup(p.stop)
        admin.app.config.update(TESTING=True, SECRET_KEY="isolated-test-key")

    def _get(self, url, cliente=None):
        cliente = cliente or admin.app.test_client()
        inicio = time.monotonic()
        r = cliente.get(url)
        return r, time.monotonic() - inicio

    def test_tres_visitas_simultaneas_com_api_presa_respondem_do_arquivo(self):
        self._arquivar(VENCIDO)
        self.api = ApiFalsa(presa=True)
        with ThreadPoolExecutor(3) as pool:
            resultados = list(pool.map(lambda _: self._get("/api/jogador/Fulano"), range(3)))
        for r, gasto in resultados:
            self.assertEqual(r.status_code, 200)
            self.assertLess(gasto, 3, "a resposta não pode esperar a API oficial")
            corpo = r.get_json()
            self.assertTrue(corpo["atualizando"])
            self.assertEqual(corpo["arquivo"]["novas"], 0)
            self.assertEqual(len(corpo["match_history"]), 1)
        time.sleep(0.1)
        self.assertEqual(self.api.listas(), 1, "uma sincronização só para três visitas")
        self.assertEqual(len(self.syncs), 1, "uma tarefa só para três visitas")

        self.api.liberar.set()
        limite = time.monotonic() + 10
        while e7_gg._tarefas_em_fundo and time.monotonic() < limite:
            time.sleep(0.01)
        r, _ = self._get("/api/jogador/Fulano")
        corpo = r.get_json()
        self.assertFalse(corpo["atualizando"])
        self.assertEqual(len(corpo["match_history"]), 2)
        self.assertEqual(self.api.listas(), 1)

    def test_sem_arquivo_espera_e_responde_com_as_partidas(self):
        r, _ = self._get("/api/jogador/Fulano")
        self.assertEqual(r.status_code, 200)
        corpo = r.get_json()
        self.assertEqual(corpo["arquivo"]["novas"], 1)
        self.assertFalse(corpo["atualizando"])
        # os campos de sempre continuam lá
        for campo in ("player_name", "generated_at", "total_matches", "overall",
                      "pick_position", "hero_stats", "match_history", "fonte",
                      "arquivo", "perfil", "catalogo"):
            self.assertIn(campo, corpo)
        # a idade em segundos saiu da resposta: com ela o corpo mudava a cada
        # segundo e o navegador nunca aproveitava a cópia que já tinha
        self.assertNotIn("cache_idade", corpo)

    def test_sem_arquivo_e_sem_vaga_e_503_na_hora(self):
        with patch.object(e7_gg, "_limite_sync", asyncio.Semaphore(0)):
            r, gasto = self._get("/api/jogador/Fulano")
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.headers.get("Retry-After"), "10")
        self.assertIn("erro", r.get_json())
        self.assertLess(gasto, 1)
        self.assertEqual(self.api.listas(), 0)
        self.assertEqual(self.syncs, [])

    def test_arquivo_vencido_sem_vaga_ainda_responde_200(self):
        self._arquivar(VENCIDO)
        sem = asyncio.Semaphore(0)
        with patch.object(e7_gg, "_limite_sync", sem):
            r, gasto = self._get("/api/jogador/Fulano")
            self.assertEqual(r.status_code, 200)
            self.assertLess(gasto, 3)
            self.assertTrue(r.get_json()["atualizando"])
            # libera as vagas no laço do admin para a tarefa de fundo terminar
            admin._loop.call_soon_threadsafe(lambda: [sem.release() for _ in range(3)])
            limite = time.monotonic() + 10
            while e7_gg._tarefas_em_fundo and time.monotonic() < limite:
                time.sleep(0.01)
        self.assertEqual(self.api.listas(), 1)

    def test_forcar_do_dono_sincroniza_na_requisicao(self):
        self._arquivar(EM_DIA)
        cliente = admin.app.test_client()
        with cliente.session_transaction() as sessao:
            sessao["autenticado"] = True
        r, _ = self._get("/api/jogador/Fulano?forcar=1", cliente)
        self.assertEqual(r.status_code, 200)
        corpo = r.get_json()
        self.assertEqual(corpo["arquivo"]["novas"], 1)
        self.assertFalse(corpo["atualizando"])
        self.assertEqual(self.api.listas(), 1)
        self.assertEqual(self.syncs, [{"forcar": True, "esperar_vaga": True}])
        self.assertFalse(e7_gg._tarefas_em_fundo)

    def test_forcar_de_visitante_e_ignorado(self):
        self._arquivar(EM_DIA)
        e7_gg._perfil_cache[("world_global", "77", TEMPORADA)] = {
            "ts": time.time(), "dados": {"nickname": "Fulano"}}
        r, _ = self._get("/api/jogador/Fulano?forcar=1")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["arquivo"]["novas"], 0)
        self.assertEqual(self.api.chamadas, [])


if __name__ == "__main__":
    unittest.main()
