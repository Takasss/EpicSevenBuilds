"""Carga do pico do patch 8.7 (29-30/10/2026). Execute da raiz do projeto:
py -3 -m unittest tests.test_carga_pico -v

* o pulso de presença devolve o corpo de /api/status;
* nota e jogador demorados respondem 202 "processando" em vez de prender a
  thread, um trabalho só por chave, e o pedido seguinte pega o resultado ou
  o mesmo erro de sempre;
* 403/429 do fribbels abrem o disjuntor e guardam a recusa do herói;
* log de acesso sem IP, cookie, User-Agent ou query;
* `s-maxage` só em 200 de rota pública, e nunca para quem traz cookie.

Sem rede e sem tocar em cache/ de verdade.
"""
import asyncio
import json
import os
import queue
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import aiohttp

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_api, e7_trabalhos


class _Base(unittest.TestCase):
    def setUp(self):
        for p in (patch.object(admin, "_indice_em_dia"),
                  patch.object(admin.e7_visits, "registrar"),
                  # /api/status com o token no ambiente abre uma thread que
                  # fala com o Discord de verdade
                  patch.dict(os.environ, {"DISCORD_BOT_TOKEN": ""})):
            p.start()
            self.addCleanup(p.stop)
        admin.app.config.update(TESTING=True, SECRET_KEY="isolated-test-key")
        self.client = admin.app.test_client()

    def logar(self):
        with self.client.session_transaction() as s:
            s["autenticado"] = True


class Pulso(_Base):
    def test_presenca_devolve_o_status(self):
        r = self.client.post("/api/presenca", json={})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers["Cache-Control"], "no-store")
        corpo = r.get_json()
        for campo in ("servidores", "personagens", "online"):
            self.assertIn(campo, corpo)
        self.assertEqual(set(corpo), set(self.client.get("/api/status").get_json()))


class NotaEmSegundoPlano(_Base):
    def setUp(self):
        super().setUp()
        self.liberar = threading.Event()
        self.chamadas = 0
        self.falha = None

        async def artigo(_s, article_id, forcar=False):
            self.chamadas += 1
            while not self.liberar.is_set():
                await asyncio.sleep(0.01)
            if self.falha:
                raise self.falha
            return {"id": article_id, "titulo": "Nota"}

        async def sem_sessao():
            return None

        trabalhos = e7_trabalhos.Trabalhos(admin._loop, limite=2, prazo=30)
        for p in (patch.object(admin.e7_patch_notes, "artigo", artigo),
                  patch.object(admin, "_get_session", sem_sessao),
                  patch.object(admin, "_trabalhos_notas", trabalhos),
                  patch.object(admin, "ESPERA_NA_REQUISICAO", 0.2)):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.liberar.set)

    def test_202_depois_200_e_um_trabalho_so(self):
        r = self.client.get("/api/notas/123")
        self.assertEqual(r.status_code, 202)
        self.assertEqual(r.get_json(), {"processando": True, "tentar_em": 3})
        self.assertEqual(r.headers["Cache-Control"], "no-store")
        self.assertEqual(self.client.get("/api/notas/123").status_code, 202)
        self.liberar.set()
        r = self.client.get("/api/notas/123")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["titulo"], "Nota")
        self.assertIn("s-maxage=", r.headers["Cache-Control"])
        self.assertEqual(self.chamadas, 1, "três pedidos, uma tradução")

    def test_falha_devolve_o_mesmo_erro_de_antes(self):
        self.falha = admin.e7_patch_notes.ForaDosQuadros(5)
        self.assertEqual(self.client.get("/api/notas/5").status_code, 202)
        self.liberar.set()
        r = self.client.get("/api/notas/5")
        self.assertEqual(r.status_code, 404)
        self.assertEqual(r.get_json(), {"erro": "essa publicação não é das notas do Epic Seven"})
        self.assertNotIn("s-maxage", r.headers["Cache-Control"])

    def test_esperar_1_bloqueia_como_antes_so_para_o_dono(self):
        self.logar()
        threading.Timer(0.5, self.liberar.set).start()
        r = self.client.get("/api/notas/7?esperar=1")
        self.assertEqual(r.status_code, 200)

    def test_esperar_1_de_visitante_nao_prende_a_thread(self):
        # aberto a todos, 16 pedidos assim seguravam as 16 threads do site
        inicio = time.monotonic()
        r = self.client.get("/api/notas/7?esperar=1")
        self.assertEqual(r.status_code, 202)
        self.assertLess(time.monotonic() - inicio, 2)

    def test_limite_de_trabalhos_vira_503(self):
        for i in (1, 2):
            self.assertEqual(self.client.get(f"/api/notas/{i}").status_code, 202)
        r = self.client.get("/api/notas/3")
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.headers["Retry-After"], "10")

    def test_forcar_repetido_se_junta_e_nao_refaz(self):
        # a página repete a mesma URL com forcar=1 a cada 202
        self.logar()
        self.assertEqual(self.client.get("/api/notas/11?forcar=1").status_code, 202)
        self.assertEqual(self.client.get("/api/notas/11?forcar=1").status_code, 202)
        self.liberar.set()
        time.sleep(2.5)     # pronto há alguns segundos quando a repetição chega
        r = self.client.get("/api/notas/11?forcar=1")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(self.chamadas, 1, "repetição do forcar não dispara outra busca")

    def test_esperar_combina_com_forcar(self):
        self.logar()
        threading.Timer(0.5, self.liberar.set).start()
        r = self.client.get("/api/notas/12?forcar=1&esperar=1")
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("s-maxage", r.headers["Cache-Control"])

    def test_forcar_do_dono_nao_vai_para_a_borda(self):
        self.liberar.set()
        self.logar()
        r = self.client.get("/api/notas/9?forcar=1")
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("s-maxage", r.headers["Cache-Control"])


class JogadorEmSegundoPlano(_Base):
    def setUp(self):
        super().setUp()
        self.liberar = threading.Event()
        self.chamadas = []

        async def analisar(_s, nome, **k):
            self.chamadas.append(k)
            while not self.liberar.is_set():
                await asyncio.sleep(0.01)
            return {"player_name": nome}

        async def sem_sessao():
            return None

        for p in (patch.object(admin.e7_gg, "analisar", analisar),
                  patch.object(admin, "_get_session", sem_sessao),
                  patch.object(admin, "_trabalhos_jogador", e7_trabalhos.Trabalhos(admin._loop, prazo=30)),
                  patch.object(admin, "ESPERA_NA_REQUISICAO", 0.2)):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.liberar.set)
        self.logar()

    def test_forcar_repetido_e_uma_sincronizacao_so(self):
        url = "/api/jogador/Fulano?forcar=1&rank=x"
        self.assertEqual(self.client.get(url).status_code, 202)
        self.assertEqual(self.client.get(url).status_code, 202)
        self.liberar.set()
        time.sleep(2.5)
        r = self.client.get(url)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(self.chamadas), 1)
        self.assertTrue(self.chamadas[0]["forcar"])
        self.assertEqual(self.chamadas[0]["rank"], "x")

    def test_esperar_1_com_forcar_bloqueia(self):
        threading.Timer(0.5, self.liberar.set).start()
        r = self.client.get("/api/jogador/Fulano?forcar=1&esperar=1")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json(), {"player_name": "Fulano"})


class Trabalhos(unittest.TestCase):
    def test_resultado_entregue_na_hora_nao_fica_guardado(self):
        t = e7_trabalhos.Trabalhos(admin._loop)

        async def rapido():
            return 1
        self.assertEqual(t.pedir("a", rapido, 2), (True, 1))
        limite = time.monotonic() + 2
        while t._itens and time.monotonic() < limite:
            time.sleep(0.01)
        self.assertEqual(t._itens, {})

    def test_teto_de_pedidos_esperando(self):
        # cada pedido que espera é uma thread do servidor parada: com as vagas
        # tomadas, o seguinte sai logo com "processando" em vez de esperar
        t = e7_trabalhos.Trabalhos(admin._loop, prazo=30, max_esperando=2)
        liberar = threading.Event()
        self.addCleanup(liberar.set)

        async def lento():
            while not liberar.is_set():
                await asyncio.sleep(0.01)
            return 1

        saidas = []
        esperando = [threading.Thread(target=lambda: saidas.append(t.pedir("a", lento, 5)))
                     for _ in range(2)]
        for th in esperando:
            th.start()
        limite = time.monotonic() + 2
        while t._esperando < 2 and time.monotonic() < limite:
            time.sleep(0.01)
        self.assertEqual(t._esperando, 2)
        inicio = time.monotonic()
        self.assertEqual(t.pedir("a", lento, 5), (False, None))
        self.assertLess(time.monotonic() - inicio, 1)
        liberar.set()
        for th in esperando:
            th.join(5)
        self.assertEqual(saidas, [(True, 1), (True, 1)])
        self.assertEqual(t._esperando, 0)
        # resultado pronto sai mesmo sem vaga: quem voltou para buscar acha
        t._esperando = t.max_esperando
        self.assertEqual(t.pedir("a", lento, 5), (True, 1))

    def test_prazo_cancela_e_vira_timeout(self):
        t = e7_trabalhos.Trabalhos(admin._loop, prazo=0.1)

        async def eterno():
            await asyncio.sleep(60)
        self.assertEqual(t.pedir("a", eterno, 0), (False, None))
        time.sleep(0.3)
        with self.assertRaises(TimeoutError):
            t.pedir("a", eterno, 0)


class _Resposta:
    def __init__(self, texto):
        self._texto = texto

    def raise_for_status(self):
        pass

    async def text(self):
        return self._texto


class _Sessao:
    def __init__(self, efeito):
        self.efeito = efeito
        self.chamadas = 0

    def post(self, *_a, **_k):
        sessao = self

        class _Post:
            async def __aenter__(self):
                sessao.chamadas += 1
                if isinstance(sessao.efeito, Exception):
                    raise sessao.efeito
                return _Resposta(sessao.efeito)

            async def __aexit__(self, *a):
                return False
        return _Post()


class FribbelsBloqueado(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

        async def sem_artefatos(_s):
            return {}

        for p in (patch.object(e7_api, "BUILDS_CACHE_DIR", Path(self.tmp.name)),
                  patch.object(e7_api, "_builds_memory_cache", {}),
                  patch.object(e7_api, "_builds_recusado_ate", {}),
                  patch.object(e7_api, "_get_artifacts_by_code", sem_artefatos),
                  patch.object(e7_api, "INTERVALO_MINIMO", 0.0),
                  patch.object(e7_api, "BUILDS_BACKOFF", 0.0),
                  patch.object(e7_api, "_falha_de_rede_ate", 0.0)):
            p.start()
            self.addCleanup(p.stop)

    def _buscar(self, sessao, heroi):
        return asyncio.run(e7_api._get_rows_and_summary(sessao, heroi))

    def _erro(self, status):
        return aiohttp.ClientResponseError(MagicMock(), (), status=status)

    def test_403_abre_o_disjuntor_e_guarda_o_heroi(self):
        sessao = _Sessao(self._erro(403))
        with self.assertRaises(e7_api.FalhaAoBuscar):
            self._buscar(sessao, "Rose")
        self.assertEqual(sessao.chamadas, 1)
        self.assertGreater(e7_api._falha_de_rede_ate, time.time())
        # disjuntor fechado de novo: a Rose continua recusada, sem rede
        e7_api._falha_de_rede_ate = 0.0
        with self.assertRaises(e7_api.FalhaAoBuscar):
            self._buscar(sessao, "Rose")
        self.assertEqual(sessao.chamadas, 1, "a recusa da Rose vale por BUILDS_ESPERA_APOS_FALHA")
        self.assertGreater(e7_api._builds_recusado_ate["Rose"],
                           time.time() + e7_api.BUILDS_ESPERA_APOS_FALHA - 5)

    def test_429_esgotado_conta_como_bloqueio(self):
        sessao = _Sessao(self._erro(429))
        with self.assertRaises(e7_api.FalhaAoBuscar):
            self._buscar(sessao, "Baiken")
        self.assertEqual(sessao.chamadas, e7_api.BUILDS_TENTATIVAS)
        self.assertIn("Baiken", e7_api._builds_recusado_ate)
        self.assertGreater(e7_api._falha_de_rede_ate, time.time())

    def test_recusado_com_copia_velha_entrega_a_copia(self):
        velho = time.time() - 3 * e7_api.BUILDS_TTL_SECONDS
        dados = {"schema_version": e7_api.SUMMARY_SCHEMA_VERSION, "rows": [1], "summary": {"x": 1}}
        e7_api._save_disk_json(e7_api._builds_cache_path("Rose"), dados, velho)
        e7_api._builds_recusado_ate["Rose"] = time.time() + 60
        sessao = _Sessao(self._erro(403))
        r = asyncio.run(e7_api._buscar_builds(sessao, "Rose", dados, velho))
        self.assertEqual(r, dados)
        self.assertEqual(sessao.chamadas, 0)

    def test_pior_caso_cabe_no_prazo_do_painel(self):
        pior = (e7_api.INTERVALO_MINIMO + e7_api.BUILDS_TENTATIVAS * e7_api.BUILDS_TIMEOUT.total
                + sum(e7_api.BUILDS_BACKOFF * 2 ** i for i in range(e7_api.BUILDS_TENTATIVAS - 1)))
        self.assertLessEqual(pior, 15)
        self.assertLessEqual(admin.BUILDS_PRAZO_PAINEL + 3, 15)

    def test_mesmo_heroi_frio_busca_uma_vez_so(self):
        linhas = [{"atk": 1, "def": 1, "hp": 1, "spd": 1, "chc": 1, "chd": 1, "eff": 1,
                   "efr": 1, "sets": {"set_speed": 4}} for _ in range(6)]
        sessao = _Sessao(json.dumps({"data": linhas}))

        async def cenario():
            return await asyncio.gather(*(e7_api._get_rows_and_summary(sessao, "Ran") for _ in range(4)))
        resultados = asyncio.run(cenario())
        self.assertEqual(sessao.chamadas, 1)
        self.assertTrue(all(r is resultados[0] for r in resultados))


class LogDeAcesso(_Base):
    def setUp(self):
        super().setUp()
        self.fila = queue.Queue()
        p = patch.object(admin, "_fila_acesso", self.fila)
        p.start()
        self.addCleanup(p.stop)
        admin.app.config.update(TESTING=False)
        self.addCleanup(admin.app.config.update, TESTING=True)

    def test_linha_sem_query_ip_nem_user_agent(self):
        self.client.get("/api/sets?segredo=1", headers={"CF-Connecting-IP": "203.0.113.5",
                                                        "User-Agent": "Navegador-Unico"})
        linha = self.fila.get_nowait()
        campos = linha.split("\t")
        self.assertEqual(len(campos), 6)
        self.assertEqual(campos[1:4], ["GET", "/api/sets", "200"])
        self.assertTrue(campos[4].isdigit() and campos[5].isdigit())
        for proibido in ("segredo", "203.0.113.5", "Navegador-Unico"):
            self.assertNotIn(proibido, linha)

    def test_jogador_grava_a_rota_e_nao_o_nome(self):
        self.client.get("/api/jogador/x")      # 400: nome curto, sem rede
        linha = self.fila.get_nowait()
        self.assertIn("/api/jogador/<path:nome>", linha)
        self.assertNotIn("/api/jogador/x\t", linha)

    def test_caminho_com_quebra_de_linha_nao_parte_a_linha(self):
        self.client.get("/nada%0Aaqui%09la")
        linha = self.fila.get_nowait()
        self.assertEqual(len(linha.split("\t")), 6)
        self.assertNotIn("\n", linha)

    def test_fila_cheia_nao_derruba_o_pedido(self):
        with patch.object(admin, "_fila_acesso", queue.Queue(maxsize=1)) as cheia:
            cheia.put_nowait("ocupado")
            self.assertEqual(self.client.get("/api/sets").status_code, 200)


class CacheNaBorda(_Base):
    def test_rota_publica_ganha_s_maxage_e_mantem_etag(self):
        r = self.client.get("/api/icones/equipamento")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.headers["Cache-Control"],
                         f"public, max-age=0, s-maxage={admin.BORDA_CATALOGO}, must-revalidate")
        etag = r.headers["ETag"]
        r2 = self.client.get("/api/icones/equipamento", headers={"If-None-Match": etag})
        self.assertEqual(r2.status_code, 304)

    def test_quem_traz_cookie_de_sessao_nunca_sai_publico(self):
        self.logar()
        for rota in ("/api/icones/equipamento", "/api/sets"):
            with self.subTest(rota=rota):
                r = self.client.get(rota)
                self.assertEqual(r.status_code, 200)
                self.assertNotIn("public", r.headers["Cache-Control"])
                self.assertNotIn("s-maxage", r.headers["Cache-Control"])

    def test_erro_nao_vai_para_a_borda(self):
        r = self.client.get("/api/codex/artefato/zz")
        self.assertEqual(r.status_code, 400)
        self.assertNotIn("s-maxage", r.headers.get("Cache-Control", ""))

    def test_rotas_de_fora_seguem_sem_borda(self):
        for metodo, rota in (("get", "/api/status"), ("post", "/api/presenca"), ("get", "/api/auth")):
            with self.subTest(rota=rota):
                r = getattr(self.client, metodo)(rota, **({"json": {}} if metodo == "post" else {}))
                self.assertNotIn("s-maxage", r.headers.get("Cache-Control", ""))

    def test_live_so_offline_vai_para_a_borda(self):
        for online, esperado in ((False, True), (True, False), (None, False)):
            async def estado(_s, online=online):
                return {"online": online, "segundos": 10 if online else None}
            with self.subTest(online=online), patch.object(admin.e7_twitch, "estado", estado):
                r = self.client.get("/api/live")
                self.assertEqual("s-maxage" in r.headers["Cache-Control"], esperado)


if __name__ == "__main__":
    unittest.main()
