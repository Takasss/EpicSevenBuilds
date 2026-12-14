"""Achados da revisão de código de dezembro de 2026, lado do servidor.

1. /api/herois: os selos "novo" e "anunciado" saem do relógio, então o JSON
   guardado vence com o tempo (balde de minutos), sem perder o ETag/304;
2. agendador: partidas e notas têm cada uma o seu horário, e o laço dorme até
   o compromisso mais próximo;
3. /api/jogador: sem `cache_idade` no corpo, o ETag se repete e o 304 sai;
4. hashes da CSP: a pasta de templates não é reolhada a cada resposta;
5. /api/inventario/sync: gravação com re-tentativa de PermissionError;
6. otimizador antigo: só as N melhores combinações ficam na memória;
7. live da Twitch: uma consulta por vez e pausa depois de uma falha;
8. builds do fribbels: resposta ou arquivo de outro formato não vira 500;
9. visitas: dia que passou guarda só o número de únicos, e o de hoje tem teto;
10. busca de jogador: a varredura dos nomes roda fora do laço.

Sem rede e sem tocar em cache/ nem data/ de verdade.
"""
import asyncio
import calendar
import copy
import itertools
import json
import os
import sys
import tempfile
import threading
import time
import tracemalloc
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_api, e7_optimizer, e7_patch_notes, e7_twitch, e7_visits
from e7 import e7_player_search as busca

NAVEGADOR = "Mozilla/5.0 (Windows NT 10.0) Chrome/156"


class _Painel(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)
        for p in (patch.object(admin, "_indice_em_dia"),
                  patch.object(admin.e7_visits, "registrar"),
                  patch.object(admin, "ARQUIVO_MEU_INVENTARIO", self.dir / "inventario.json"),
                  patch.object(admin.e7_overrides, "OVERRIDES_PATH", self.dir / "overrides.json"),
                  patch.object(admin.e7_overrides, "_cache_dados", None),
                  patch.object(admin.e7_overrides, "_cache_mtime", 0),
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


# ------------------------------------------------------------ 1: /api/herois
class _IndiceFalso:
    herois = {
        "Alfa": {"code": "c9001", "attribute": "fire", "rarity": 5, "role": "warrior", "assets": {}},
        "Beta": {"code": "c9002", "attribute": "ice", "rarity": 4, "role": "mage", "assets": {}},
    }

    def elemento(self, nome):
        return ("*", 0)


class SelosDoCatalogo(_Painel):
    def setUp(self):
        super().setUp()
        self.selos = (set(), {"c9001"})     # (novos, anunciados)
        self.balde = 100
        for p in (patch.object(admin, "indice", _IndiceFalso()),
                  patch.object(admin, "_api_herois_cache", None),
                  patch.object(admin, "_chave_catalogo_herois", lambda: ("fixa",)),
                  patch.object(admin, "_estado_de_lancamento", lambda: self.selos),
                  patch.object(admin, "_codigos_nao_anunciados", lambda: set()),
                  patch.object(admin, "_balde_dos_selos", lambda: self.balde)):
            p.start()
            self.addCleanup(p.stop)

    def _alfa(self, **cabecalhos):
        r = self.client.get("/api/herois", headers=cabecalhos)
        if r.status_code != 200:
            return r, None
        return r, next(h for h in r.get_json() if h["nome"] == "Alfa")

    def test_selo_vira_quando_o_balde_de_tempo_muda(self):
        r1, alfa = self._alfa()
        self.assertEqual((alfa["novo"], alfa["anunciado"]), (False, True))
        etag = r1.headers["ETag"]

        # o banner abriu, nenhum arquivo mudou: dentro do mesmo balde a
        # resposta guardada ainda vale (e o 304 também)
        self.selos = ({"c9001"}, set())
        _, alfa = self._alfa()
        self.assertEqual((alfa["novo"], alfa["anunciado"]), (False, True))
        self.assertEqual(self._alfa(**{"If-None-Match": etag})[0].status_code, 304)

        # balde seguinte: a lista é remontada e o selo vira
        self.balde += 1
        r3, alfa = self._alfa(**{"If-None-Match": etag})
        self.assertEqual(r3.status_code, 200)
        self.assertEqual((alfa["novo"], alfa["anunciado"]), (True, False))
        self.assertNotEqual(r3.headers["ETag"], etag)

    def test_balde_novo_sem_selo_virado_continua_dando_304(self):
        r1, _ = self._alfa()
        etag = r1.headers["ETag"]
        self.balde += 1
        r2, _ = self._alfa(**{"If-None-Match": etag})
        self.assertEqual(r2.status_code, 304)
        self.assertEqual(r2.headers["ETag"], etag)
        self.assertIn("must-revalidate", r2.headers["Cache-Control"])


class BaldeDosSelos(unittest.TestCase):
    def test_muda_a_cada_selos_segundos(self):
        passo = admin.SELOS_SEGUNDOS
        self.assertGreater(passo, 0)
        self.assertLessEqual(passo, 600, "selo não pode esperar mais que alguns minutos")
        with patch.object(admin.time, "time", return_value=1000 * passo + 1):
            a = admin._balde_dos_selos()
        with patch.object(admin.time, "time", return_value=1000 * passo + passo - 1):
            b = admin._balde_dos_selos()
        with patch.object(admin.time, "time", return_value=1001 * passo):
            c = admin._balde_dos_selos()
        self.assertEqual(a, b)
        self.assertEqual(c, a + 1)


# -------------------------------------------------------------- 2: agendador
class _Fim(Exception):
    pass


class _RelogioFalso:
    """Faz o papel do módulo `time` dentro do admin: dormir só anda o relógio."""

    def __init__(self, agora, fim):
        self.agora, self.fim = float(agora), fim
        self.sonos = []

    def __getattr__(self, nome):            # o resto (monotonic, strftime…) é o de verdade
        return getattr(time, nome)

    def time(self):
        return self.agora

    def sleep(self, segundos):
        self.sonos.append(segundos)
        self.agora += segundos
        if self.agora >= self.fim:
            raise _Fim()


class Agendador(unittest.TestCase):
    def test_passo_diz_o_que_venceu_e_quanto_dormir(self):
        passo = admin._passo_do_agendador
        minimo = admin.AGENDADOR_ESPERA_MINIMA
        # subida do painel: as duas tarefas vencidas
        self.assertEqual(passo(1000.0, 0.0, 0.0), (True, True, minimo))
        # nada vencido: dorme até o mais próximo dos dois
        self.assertEqual(passo(1000.0, 1000.0 + 21600, 1000.0 + 600), (False, False, 600.0))
        self.assertEqual(passo(1000.0, 1000.0 + 90, 1000.0 + 7200), (False, False, 90.0))
        # só uma vencida
        self.assertEqual(passo(1000.0, 900.0, 5000.0)[:2], (True, False))
        self.assertEqual(passo(1000.0, 5000.0, 1000.0)[:2], (False, True))
        # compromisso em cima da hora (ou já vencido) não vira laço apertado
        self.assertEqual(passo(1000.0, 1005.0, 9000.0)[2], minimo)
        self.assertEqual(passo(1000.0, 900.0, 800.0)[2], minimo)

    def test_notas_saem_no_horario_e_partidas_mantem_a_cadencia(self):
        inicio = calendar.timegm((2026, 12, 10, 5, 0, 0))      # 05:00 UTC
        relogio = _RelogioFalso(inicio, inicio + 48 * 3600)
        feito = {"sync": [], "notas": []}

        def rodar(tarefa, timeout=None):
            feito[tarefa].append(relogio.agora)
            return 0 if tarefa == "sync" else {"novidades": []}

        intervalo_real = e7_patch_notes.intervalo_de_checagem
        with patch.object(admin, "time", relogio), \
             patch.object(admin, "SYNC_SEGUNDOS", 21600), \
             patch.object(admin, "rodar", rodar), \
             patch.object(admin, "_sincronizar_jogador", lambda: "sync"), \
             patch.object(admin, "_verificar_notas", lambda: "notas"), \
             patch.object(admin.e7_patch_notes, "intervalo_de_checagem",
                          lambda: intervalo_real(time.gmtime(relogio.agora))):
            with self.assertRaises(_Fim):
                admin._agendador()

        # notas: uma na subida e depois às 11h e 23h UTC, sem as 6 h de atraso
        self.assertEqual(feito["notas"][0], inicio)
        horas = [(t - inicio) / 3600 + 5 for t in feito["notas"][1:]]
        self.assertEqual([round(h, 2) for h in horas], [11.0, 23.0, 35.0, 47.0])
        # partidas: de SYNC_SEGUNDOS em SYNC_SEGUNDOS, como antes
        self.assertEqual(feito["sync"][0], inicio)
        passos = [b - a for a, b in zip(feito["sync"], feito["sync"][1:])]
        self.assertEqual(len(passos), 7)
        for p in passos:
            self.assertGreaterEqual(p, 21600)
            self.assertLessEqual(p, 21600 + admin.AGENDADOR_ESPERA_MINIMA)
        self.assertGreaterEqual(min(relogio.sonos), admin.AGENDADOR_ESPERA_MINIMA)

    def test_nota_fora_do_passo_das_partidas_nao_espera_a_proxima_sincronizacao(self):
        # sobe às 10:50 UTC: a nota das 11h saía só às 16:50 (6 h depois)
        inicio = calendar.timegm((2026, 12, 10, 10, 50, 0))
        relogio = _RelogioFalso(inicio, inicio + 3600)
        notas = []

        def rodar(tarefa, timeout=None):
            if tarefa == "notas":
                notas.append(relogio.agora)
            return 0 if tarefa == "sync" else {"novidades": []}

        intervalo_real = e7_patch_notes.intervalo_de_checagem
        with patch.object(admin, "time", relogio), \
             patch.object(admin, "SYNC_SEGUNDOS", 21600), \
             patch.object(admin, "rodar", rodar), \
             patch.object(admin, "_sincronizar_jogador", lambda: "sync"), \
             patch.object(admin, "_verificar_notas", lambda: "notas"), \
             patch.object(admin.e7_patch_notes, "intervalo_de_checagem",
                          lambda: intervalo_real(time.gmtime(relogio.agora))):
            with self.assertRaises(_Fim):
                admin._agendador()
        self.assertEqual(notas, [inicio, inicio + 600])


# ------------------------------------------------------------ 3: /api/jogador
class JogadorSemCacheIdade(_Painel):
    def setUp(self):
        super().setUp()
        self.dados = {"player_name": "Fulano", "fonte": "oficial", "atualizando": False,
                      "match_history": [{"battle_seq": str(i), "result": "win"} for i in range(60)],
                      "cache_idade": 5}

        def pronto(trabalhos, chave, fabrica, espera):
            return True, self.dados

        for p in (patch.object(admin, "_em_segundo_plano", pronto),
                  patch.dict(admin._GZIP_ARQUIVO, clear=True)):
            p.start()
            self.addCleanup(p.stop)

    def test_etag_se_repete_e_o_304_sai(self):
        gzip = {"Accept-Encoding": "gzip"}
        r1 = self.client.get("/api/jogador/Fulano", headers=gzip)
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.headers["Cache-Control"], "private, max-age=0, must-revalidate")
        self.assertEqual(r1.headers.get("Content-Encoding"), "gzip")
        etag = r1.headers["ETag"]

        self.dados["cache_idade"] = 6           # um segundo depois
        r2 = self.client.get("/api/jogador/Fulano", headers=gzip)
        self.assertEqual(r2.headers["ETag"], etag)
        self.assertEqual(r2.get_data(), r1.get_data())
        r3 = self.client.get("/api/jogador/Fulano", headers={**gzip, "If-None-Match": etag})
        self.assertEqual(r3.status_code, 304)
        self.assertEqual(r3.headers["Cache-Control"], "private, max-age=0, must-revalidate")

        # o gzip é reaproveitado em vez de ganhar uma entrada por resposta
        chaves = [c for c in admin._GZIP_ARQUIVO if c[0] == "etag" and "/api/jogador/Fulano" in c[1]]
        self.assertEqual(len(chaves), 1)

    def test_campo_sai_da_resposta_sem_mexer_no_resultado_guardado(self):
        corpo = self.client.get("/api/jogador/Fulano").get_json()
        self.assertNotIn("cache_idade", corpo)
        for campo in ("player_name", "fonte", "atualizando", "match_history"):
            self.assertEqual(corpo[campo], self.dados[campo])
        self.assertEqual(self.dados["cache_idade"], 5, "o dicionário do trabalho não pode ser alterado")

    def test_partida_nova_muda_o_etag(self):
        etag = self.client.get("/api/jogador/Fulano").headers["ETag"]
        self.dados["match_history"] = self.dados["match_history"] + [{"battle_seq": "999", "result": "lose"}]
        r = self.client.get("/api/jogador/Fulano", headers={"If-None-Match": etag})
        self.assertEqual(r.status_code, 200)
        self.assertNotEqual(r.headers["ETag"], etag)


# ---------------------------------------------------------- 4: hashes da CSP
class HashesDaCsp(_Painel):
    def _olhadas_na_pasta(self):
        """Conta as listagens da pasta de templates."""
        contagem = {"n": 0}
        glob_real = Path.glob

        def glob(caminho, padrao, *a, **k):
            if caminho.name == "templates":
                contagem["n"] += 1
            return glob_real(caminho, padrao, *a, **k)

        p = patch.object(Path, "glob", glob)
        p.start()
        self.addCleanup(p.stop)
        return contagem

    def test_resposta_que_nao_e_pagina_nao_relista_a_pasta(self):
        admin._hashes_dos_scripts()             # deixa a lista conferida agora
        contagem = self._olhadas_na_pasta()
        for _ in range(5):
            self.assertEqual(self.client.get("/api/jogador").status_code, 200)
        self.assertEqual(contagem["n"], 0)
        # a página sempre confere
        admin._hashes_dos_scripts()
        self.assertEqual(contagem["n"], 1)

    def test_passado_o_intervalo_a_pasta_e_reolhada(self):
        admin._hashes_dos_scripts()
        contagem = self._olhadas_na_pasta()
        velho = time.monotonic() - admin.HASHES_CSP_INTERVALO - 1
        with patch.dict(admin._HASHES_CSP, {"conferido": velho}):
            self.client.get("/api/jogador").close()
            self.assertEqual(contagem["n"], 1)
            self.client.get("/api/jogador").close()     # de novo dentro do intervalo
            self.assertEqual(contagem["n"], 1)

    def test_csp_e_a_mesma_de_antes(self):
        certo = admin._hashes_dos_scripts()
        self.assertIn("'sha256-", certo)
        json_ = self.client.get("/api/jogador").headers["Content-Security-Policy"]
        pagina = self.client.get("/")
        self.assertEqual(pagina.mimetype, "text/html")
        self.assertEqual(json_, pagina.headers["Content-Security-Policy"])
        self.assertIn(f"script-src 'self' {certo}; ", json_)

    def test_pagina_nunca_sai_com_lista_velha(self):
        agora = time.monotonic()
        with patch.dict(admin._HASHES_CSP, {"chave": ("velha",), "valor": "'sha256-velho'",
                                            "conferido": agora}):
            # dentro do intervalo, quem não é página aceita o que está guardado
            self.assertEqual(admin._hashes_dos_scripts(conferir=False), "'sha256-velho'")
            # a página confere o disco e sai com os hashes de verdade
            csp = self.client.get("/").headers["Content-Security-Policy"]
            self.assertNotIn("sha256-velho", csp)
            self.assertIn("'sha256-", csp)


# ------------------------------------------------------- 5: inventário (sync)
class InventarioSync(_Painel):
    ITENS = [{"id": "wp_01", "slot": "Weapon", "set": "set_speed",
              "main_stat": {"type": "att", "value": 525}, "substats": [{"type": "speed", "value": 16}]}]

    def test_grava_e_devolve_o_total(self):
        self.logar()
        r = self.client.post("/api/inventario/sync", json={"itens": self.ITENS})
        self.assertEqual((r.status_code, r.get_json()), (200, {"ok": True, "total": 1}))
        self.assertEqual(json.loads(admin.ARQUIVO_MEU_INVENTARIO.read_text(encoding="utf-8")), self.ITENS)
        self.assertEqual([p.name for p in self.dir.iterdir()], ["inventario.json"])

    def test_arquivo_aberto_por_outra_thread_nao_perde_a_gravacao(self):
        self.logar()
        admin.ARQUIVO_MEU_INVENTARIO.write_text("[]", encoding="utf-8")
        replace_real = Path.replace
        tentativas = []

        def replace(caminho, destino):
            tentativas.append(caminho.name)
            if len(tentativas) <= 2:
                raise PermissionError(13, "arquivo em uso")     # o que o Windows devolve
            return replace_real(caminho, destino)

        with patch.object(Path, "replace", replace), patch.object(admin.e7_atomico.time, "sleep"):
            r = self.client.post("/api/inventario/sync", json={"itens": self.ITENS})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(tentativas), 3)
        self.assertEqual(json.loads(admin.ARQUIVO_MEU_INVENTARIO.read_text(encoding="utf-8")), self.ITENS)
        self.assertEqual([p.name for p in self.dir.iterdir()], ["inventario.json"])

    def test_validacao_continua_a_mesma(self):
        r = self.client.post("/api/inventario/sync", json={"itens": self.ITENS})
        self.assertEqual(r.status_code, 401)
        self.logar()
        for corpo in ({"itens": "x"}, {"itens": [1]},
                      {"itens": [{"slot": "Weapon", "main_stat": {"type": "att", "value": "abc"}}]}):
            with self.subTest(corpo=corpo):
                self.assertEqual(self.client.post("/api/inventario/sync", json=corpo).status_code, 400)
        r = self.client.post("/api/inventario/sync", data='{"itens": [{"level": NaN}]}',
                             content_type="application/json")
        self.assertEqual(r.status_code, 400)
        self.assertFalse(admin.ARQUIVO_MEU_INVENTARIO.exists())

    def test_gravacao_recusa_nan(self):
        # a validação da rota já barra; a gravação também não pode aceitar
        with self.assertRaises(ValueError):
            admin.e7_atomico.gravar_json(self.dir / "x.json", [float("nan")], allow_nan=False)
        self.assertEqual(list(self.dir.iterdir()), [])


# ------------------------------------------------------ 6: otimizador antigo
BASE_FALSA = {"name": "Teste", "code": "c0000", "role": "warrior", "attribute": "fire", "rarity": 5,
              "atk": 1000, "hp": 5000, "def": 600, "spd": 110, "chc": 15.0, "chd": 150.0,
              "eff": 0.0, "efr": 0.0, "dac": 5.0}


def _inventario(copias: int) -> list:
    """O inventário de demonstração (2 peças por slot) com cada peça repetida:
    peças iguais dão combinações empatadas, que é onde a ordem pode escapar."""
    itens = []
    for item in e7_optimizer.get_sample_inventory():
        for k in range(copias):
            copia = copy.deepcopy(item)
            copia["id"] = f"{item['id']}_{k}"
            itens.append(copia)
    return itens


def _referencia(inventario, metas, quantos, heroi_bonus=None):
    """O jeito antigo: todas as combinações numa lista, ordena, corta."""
    por_slot = {s: [] for s in e7_optimizer.SLOTS}
    for bruto in inventario:
        item = e7_optimizer.normalize_gear_item(bruto)
        por_slot[item["slot"]].append(item)
    pesos = e7_optimizer.montar_pesos_poda(metas)
    for slot in e7_optimizer.SLOTS:
        por_slot[slot].sort(key=lambda it: e7_optimizer.pontuar_item(it, pesos), reverse=True)
        por_slot[slot] = por_slot[slot][:8]
    todas = []
    for itens in itertools.product(*(por_slot[s] for s in e7_optimizer.SLOTS)):
        stats = e7_optimizer.calculate_build_stats(BASE_FALSA, list(itens), heroi_bonus)
        score, _ = e7_optimizer.calculate_target_score(stats, metas)
        todas.append({"score": score, "stats": stats, "ids": [it["id"] for it in itens]})
    todas.sort(key=lambda x: x["score"])
    return todas[:quantos]


class OtimizadorAntigo(unittest.TestCase):
    def setUp(self):
        p = patch.object(e7_optimizer, "get_hero_base_stats", lambda nome: dict(BASE_FALSA))
        p.start()
        self.addCleanup(p.stop)

    def _conferir(self, inventario, metas, quantos, heroi_bonus=None):
        esperado = _referencia(inventario, metas, quantos, heroi_bonus)
        saida = e7_optimizer.run_optimizer("Teste", inventario, metas, max_results=quantos,
                                           heroi_bonus=heroi_bonus)
        builds = saida["builds"]
        self.assertEqual([[i["id"] for i in b["items"]] for b in builds], [e["ids"] for e in esperado])
        self.assertEqual([b["score"] for b in builds], [round(e["score"], 1) for e in esperado])
        self.assertEqual([b["stats"] for b in builds], [e["stats"] for e in esperado])
        self.assertEqual([b["rank"] for b in builds], list(range(1, len(esperado) + 1)))
        return builds

    def test_mesmo_resultado_e_mesmo_desempate_da_ordenacao_completa(self):
        inventario = _inventario(2)                 # 4 por slot: 4096 combinações
        for metas in ({"spd": 200, "atk": 2500}, {"hp": 12000, "def": 1200, "efr": 60},
                      {"chc": 100, "chd": 250, "spd": 180}, {}):
            with self.subTest(metas=metas):
                builds = self._conferir(inventario, metas, 5)
                self.assertEqual(len(builds), 5)
        # o caso tem empate de verdade: sem ele o teste não provaria a ordem
        topo = _referencia(inventario, {"spd": 200, "atk": 2500}, 5)
        self.assertEqual(len({e["score"] for e in topo}), 1)

    def test_outros_tamanhos_de_topo_e_bonus_do_heroi(self):
        inventario = _inventario(1)                 # 2 por slot: 64 combinações
        metas = {"spd": 190, "atk": 3000, "chc": 90}
        for quantos in (1, 3, 64, 200):
            with self.subTest(quantos=quantos):
                self.assertEqual(len(self._conferir(inventario, metas, quantos)), min(quantos, 64))
        self._conferir(inventario, metas, 5, heroi_bonus={"atk": 120.0, "hp": 1809.0})

    def test_nao_guarda_todas_as_combinacoes(self):
        inventario = _inventario(2)
        tracemalloc.start()
        try:
            e7_optimizer.run_optimizer("Teste", inventario, {"spd": 200, "atk": 2500}, max_results=5)
            _, pico = tracemalloc.get_traced_memory()
        finally:
            tracemalloc.stop()
        # guardando as 4096 combinações o pico passava de 5 MB; com o topo
        # limitado fica em dezenas de KB
        self.assertLess(pico, 1024 * 1024)

    def test_erros_continuam_iguais(self):
        self.assertIn("erro", e7_optimizer.run_optimizer("Teste", [], {"spd": 200}))
        with patch.object(e7_optimizer, "get_hero_base_stats", lambda nome: None):
            self.assertIn("erro", e7_optimizer.run_optimizer("Ninguem", _inventario(1), {}))


# ------------------------------------------------------------ 7: live (Twitch)
class LiveDaTwitch(unittest.TestCase):
    def setUp(self):
        self.chamadas = 0
        self.falhar = False
        self.liberar = None                 # asyncio.Event criado dentro do cenário

        async def decapi(session):
            self.chamadas += 1
            if self.liberar is not None:
                await self.liberar.wait()
            if self.falhar:
                raise e7_twitch.FonteRuim("teste: fonte fora do ar")
            return e7_twitch._molde(online=True, titulo="RTA", segundos=100, fonte="decapi")

        for p in (patch.object(e7_twitch, "CLIENT_ID", ""),
                  patch.object(e7_twitch, "CLIENT_SECRET", ""),
                  patch.object(e7_twitch, "_pelo_decapi", decapi),
                  patch.dict(e7_twitch._cache, {"ts": 0.0, "dados": None}),
                  patch.dict(e7_twitch._falha, {"ts": 0.0}),
                  patch.dict(e7_twitch._em_voo, {"tarefa": None})):
            p.start()
            self.addCleanup(p.stop)

    def _guardar(self, idade):
        """Um resultado bom no cache, de `idade` segundos atrás."""
        dados = e7_twitch._molde(online=True, titulo="Antiga", segundos=50, fonte="decapi")
        dados["recarregar"] = e7_twitch._janela() * 1000
        e7_twitch._cache.update(ts=time.time() - idade, dados=dados)

    def test_pedidos_juntos_dividem_uma_consulta(self):
        async def cenario():
            self.liberar = asyncio.Event()
            tarefas = [asyncio.ensure_future(e7_twitch.estado(None)) for _ in range(6)]
            await asyncio.sleep(0.02)
            em_andamento = self.chamadas
            self.liberar.set()
            return em_andamento, await asyncio.gather(*tarefas)

        em_andamento, respostas = asyncio.run(cenario())
        self.assertEqual(em_andamento, 1)
        self.assertEqual(self.chamadas, 1)
        for r in respostas:
            self.assertTrue(r["online"])
            self.assertEqual(r["titulo"], "RTA")
            self.assertEqual(r["recarregar"], e7_twitch._janela() * 1000)

    def test_quem_desiste_nao_derruba_a_consulta_dos_outros(self):
        async def cenario():
            self.liberar = asyncio.Event()
            apressado = asyncio.ensure_future(asyncio.wait_for(e7_twitch.estado(None), 0.02))
            paciente = asyncio.ensure_future(e7_twitch.estado(None))
            with self.assertRaises(asyncio.TimeoutError):
                await apressado
            self.liberar.set()
            return await paciente

        r = asyncio.run(cenario())
        self.assertTrue(r["online"])
        self.assertEqual(self.chamadas, 1)

    def test_depois_da_falha_serve_o_guardado_sem_voltar_a_rede(self):
        janela = e7_twitch._janela()
        self._guardar(janela + 5)
        self.falhar = True
        primeira = asyncio.run(e7_twitch.estado(None))
        self.assertEqual(self.chamadas, 1)
        self.assertEqual(primeira["titulo"], "Antiga")
        self.assertGreaterEqual(primeira["segundos"], 50 + janela + 5)
        for _ in range(4):
            r = asyncio.run(e7_twitch.estado(None))
            self.assertEqual(r["titulo"], "Antiga")
        self.assertEqual(self.chamadas, 1, "dentro da janela ninguém volta à rede")

        # passada a janela, tenta de novo; dando certo, a pausa acaba
        e7_twitch._falha["ts"] = time.time() - janela - 1
        self.falhar = False
        r = asyncio.run(e7_twitch.estado(None))
        self.assertEqual((self.chamadas, r["titulo"]), (2, "RTA"))
        self.assertEqual(e7_twitch._falha["ts"], 0.0)

    def test_consulta_lenta_com_guardado_responde_o_guardado_logo(self):
        janela = e7_twitch._janela()
        self._guardar(janela + 5)              # vencido para a janela, válido para mostrar

        async def cenario():
            self.liberar = asyncio.Event()
            with patch.object(e7_twitch, "ESPERA_COM_GUARDADO", 0.05):
                r = await asyncio.wait_for(e7_twitch.estado(None), 1.0)
            consulta = e7_twitch._em_voo["tarefa"]
            self.assertFalse(consulta.done(), "a consulta segue por trás")
            self.liberar.set()
            await consulta
            return r

        r = asyncio.run(cenario())
        self.assertEqual(r["titulo"], "Antiga")
        self.assertEqual(e7_twitch._cache["dados"]["titulo"], "RTA", "a consulta gravou o novo")
        self.assertEqual(self.chamadas, 1)

    def test_falha_sem_nada_guardado_responde_desconhecido_e_tambem_pausa(self):
        self.falhar = True
        for _ in range(3):
            r = asyncio.run(e7_twitch.estado(None))
            self.assertIsNone(r["online"])
            self.assertEqual(r["fonte"], "indisponível")
        self.assertEqual(self.chamadas, 1)

    def test_guardado_velho_demais_nao_e_servido(self):
        self._guardar(e7_twitch.VALIDADE_MAXIMA + 5)
        self.falhar = True
        for _ in range(2):
            self.assertIsNone(asyncio.run(e7_twitch.estado(None))["online"])
        self.assertEqual(self.chamadas, 1)

    def test_cache_em_dia_nao_toca_na_rede(self):
        self._guardar(1)
        r = asyncio.run(e7_twitch.estado(None))
        self.assertEqual((self.chamadas, r["titulo"]), (0, "Antiga"))

    def test_falhas_juntas_gastam_uma_consulta_so(self):
        self.falhar = True

        async def cenario():
            self.liberar = asyncio.Event()
            tarefas = [asyncio.ensure_future(e7_twitch.estado(None)) for _ in range(5)]
            await asyncio.sleep(0.02)
            self.liberar.set()
            return await asyncio.gather(*tarefas)

        respostas = asyncio.run(cenario())
        self.assertEqual(self.chamadas, 1)
        self.assertEqual([r["online"] for r in respostas], [None] * 5)


# ------------------------------------------------------- 8: builds (fribbels)
class _Resposta:
    def __init__(self, texto):
        self._texto = texto

    def raise_for_status(self):
        pass

    async def text(self):
        return self._texto


class _Sessao:
    def __init__(self, texto):
        self.texto = texto
        self.chamadas = 0

    def post(self, *_a, **_k):
        sessao = self

        class _Post:
            async def __aenter__(self):
                sessao.chamadas += 1
                return _Resposta(sessao.texto)

            async def __aexit__(self, *a):
                return False
        return _Post()


FORMATOS_ESTRANHOS = ('{"data": null}', "[]", '[{"atk": 1}]', "null", "7", '"texto"',
                      '{"data": {"atk": 1}}', '{"data": "x"}', '{"outra": 1}',
                      '{"data": [1, null, "a", [2]]}')


class FormatoDasBuilds(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)

        async def sem_artefatos(_s):
            return {}

        for p in (patch.object(e7_api, "BUILDS_CACHE_DIR", self.dir),
                  patch.object(e7_api, "_builds_memory_cache", {}),
                  patch.object(e7_api, "_builds_recusado_ate", {}),
                  patch.object(e7_api, "_builds_renovando", {}),
                  patch.object(e7_api, "_get_artifacts_by_code", sem_artefatos),
                  patch.object(e7_api, "INTERVALO_MINIMO", 0.0),
                  patch.object(e7_api, "BUILDS_BACKOFF", 0.0),
                  patch.object(e7_api, "_falha_de_rede_ate", 0.0)):
            p.start()
            self.addCleanup(p.stop)

    def test_resposta_de_outro_formato_vira_sem_builds(self):
        for n, texto in enumerate(FORMATOS_ESTRANHOS):
            with self.subTest(texto=texto):
                heroi = f"Heroi{n}"
                sessao = _Sessao(texto)
                dados = asyncio.run(e7_api._get_rows_and_summary(sessao, heroi))
                self.assertEqual(sessao.chamadas, 1)
                self.assertEqual(dados, {"schema_version": e7_api.SUMMARY_SCHEMA_VERSION,
                                         "rows": None, "summary": None})
                # o que as rotas usam: None é o "sem builds" de sempre
                self.assertIsNone(asyncio.run(e7_api.get_build_rows(sessao, heroi)))
                self.assertIsNone(asyncio.run(e7_api.get_build_summary(sessao, heroi)))

    def test_resposta_de_outro_formato_nao_apaga_a_copia_boa(self):
        velho = time.time() - 3 * e7_api.BUILDS_TTL_SECONDS
        boa = {"schema_version": e7_api.SUMMARY_SCHEMA_VERSION, "rows": [{"atk": 1}], "summary": {"x": 1}}
        for texto in ('{"data": null}', "[]", "null"):
            with self.subTest(texto=texto):
                r = asyncio.run(e7_api._buscar_builds(_Sessao(texto), "Rose", boa, velho))
                self.assertEqual(r, boa)
                salvo, _ = e7_api._load_disk_json(e7_api._builds_cache_path("Rose"))
                self.assertEqual(salvo, boa)

    def test_resposta_boa_continua_igual(self):
        linhas = [{"atk": 1000 + i, "def": 500, "hp": 9000, "spd": 200, "chc": 50, "chd": 250,
                   "eff": 0, "efr": 0, "sets": {}, "artifactCode": ""} for i in range(e7_api.MIN_SAMPLE_SIZE)]
        dados = asyncio.run(e7_api._get_rows_and_summary(_Sessao(json.dumps({"data": linhas})), "Ran"))
        self.assertEqual(len(dados["rows"]), e7_api.MIN_SAMPLE_SIZE)
        self.assertEqual(dados["summary"]["sample_size"], e7_api.MIN_SAMPLE_SIZE)

    def test_arquivo_de_outro_formato_conta_como_ausente(self):
        caminho = self.dir / "x.json"
        for texto in ("[1, 2]", "null", "7", '"a"', "{", ""):
            with self.subTest(texto=texto):
                caminho.write_text(texto, encoding="utf-8")
                self.assertEqual(e7_api._load_disk_json(caminho), (None, 0.0))
        caminho.write_bytes(b"\xff\xfe\x00{")            # nem UTF-8 é
        self.assertEqual(e7_api._load_disk_json(caminho), (None, 0.0))
        caminho.write_text('{"data": null}', encoding="utf-8")
        self.assertEqual(e7_api._load_disk_json(caminho), (None, 0.0))
        caminho.write_text('{"data": {"a": 1}, "ts": "ontem"}', encoding="utf-8")
        self.assertEqual(e7_api._load_disk_json(caminho), ({"a": 1}, 0.0))
        caminho.write_text('{"data": {"a": 1}, "ts": 12.5}', encoding="utf-8")
        self.assertEqual(e7_api._load_disk_json(caminho), ({"a": 1}, 12.5))

    def test_copia_de_builds_que_nao_e_dicionario_e_ignorada(self):
        # arquivo de builds com uma lista em "data": antes estourava no `.get`
        e7_api._builds_cache_path("Aria").write_text(
            json.dumps({"data": [1, 2, 3], "ts": time.time()}), encoding="utf-8")
        sessao = _Sessao('{"data": []}')
        dados = asyncio.run(e7_api._get_rows_and_summary(sessao, "Aria"))
        self.assertEqual(sessao.chamadas, 1)
        self.assertIsNone(dados["rows"])
        self.assertFalse(e7_api._is_current_schema([1, 2, 3]))
        self.assertTrue(e7_api._is_current_schema(None))


# ---------------------------------------------------------------- 9: visitas
class VisitasPorDia(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.caminho = Path(self._tmp.name) / "visitas.json"
        for p in (patch.object(e7_visits, "VISITAS_PATH", self.caminho),
                  patch.object(e7_visits, "_memoria", None),
                  patch.object(e7_visits, "_sujo", False),
                  patch.object(e7_visits, "_ultima_gravacao", 0.0),
                  patch.object(e7_visits, "INTERVALO_GRAVACAO", 0),
                  patch.object(e7_visits, "_presentes", {})):
            p.start()
            self.addCleanup(p.stop)
        hoje = datetime.now(e7_visits.FUSO)
        self.hoje = hoje.strftime("%Y-%m-%d")
        self.ontem = (hoje - timedelta(days=1)).strftime("%Y-%m-%d")
        self.anteontem = (hoje - timedelta(days=2)).strftime("%Y-%m-%d")

    def _arquivo_antigo(self):
        """Como os arquivos do servidor estão hoje: lista de marcas em todo dia."""
        self.caminho.write_text(json.dumps({
            "sal_dia": self.hoje, "sal": "abc",
            "dias": {
                self.anteontem: {"unicos": ["a1", "a2", "a3", "a4"], "visitas": 9},
                self.ontem: {"unicos": ["b1", "b2", "b3"], "visitas": 7,
                             "abas": {"inicio": {"aberturas": 5, "unicos": ["b1", "b2"]}}},
                self.hoje: {"unicos": ["c1", "c2"], "visitas": 4},
            },
        }), encoding="utf-8")

    def _recarregar(self):
        e7_visits._memoria = None

    def _por_dia(self):
        return {d["dia"]: (d["unicos"], d["visitas"]) for d in e7_visits.resumo()["por_dia"]}

    def test_dia_que_passou_segue_legivel_e_os_totais_nao_mudam(self):
        self._arquivo_antigo()
        antes = e7_visits.resumo()
        self.assertEqual(self._por_dia()[self.anteontem], (4, 9))
        self.assertEqual(self._por_dia()[self.ontem], (3, 7))
        self.assertEqual(self._por_dia()[self.hoje], (2, 4))

        e7_visits.registrar("203.0.113.9", NAVEGADOR)       # grava (intervalo 0)
        gravado = json.loads(self.caminho.read_text(encoding="utf-8"))["dias"]
        # o dia inteiro segue como lista, que o código anterior também lê
        self.assertEqual(sorted(gravado[self.anteontem]["unicos"]), ["a1", "a2", "a3", "a4"])
        self.assertEqual(sorted(gravado[self.ontem]["unicos"]), ["b1", "b2", "b3"])
        self.assertEqual(gravado[self.ontem]["abas"]["inicio"]["unicos"], 2)
        # hoje segue com as marcas: é com elas que se sabe quem já veio
        self.assertIsInstance(gravado[self.hoje]["unicos"], list)
        self.assertEqual(len(gravado[self.hoje]["unicos"]), 3)

        # relido do disco já no formato novo, o painel mostra o mesmo
        self._recarregar()
        depois = e7_visits.resumo()
        self.assertEqual(self._por_dia()[self.anteontem], (4, 9))
        self.assertEqual(self._por_dia()[self.ontem], (3, 7))
        self.assertEqual(self._por_dia()[self.hoje], (3, 5))
        self.assertEqual(depois["visitas_7d"], antes["visitas_7d"] + 1)
        self.assertEqual(depois["visitas_30d"], antes["visitas_30d"] + 1)
        self.assertEqual(depois["dias_com_movimento"], antes["dias_com_movimento"])
        self.assertEqual(depois["unicos_7d_media"], round((4 + 3 + 3) / 7, 1))
        self.assertEqual(antes["unicos_7d_media"], round((4 + 3 + 2) / 7, 1))
        self.assertEqual(depois["abas"]["7d"], antes["abas"]["7d"])

    def test_arquivo_ja_resumido_abre_e_regrava_igual(self):
        self.caminho.write_text(json.dumps({
            "sal_dia": self.hoje, "sal": "abc",
            "dias": {self.ontem: {"unicos": 12, "visitas": 30},
                     self.hoje: {"unicos": ["c1"], "visitas": 2}},
        }), encoding="utf-8")
        self.assertEqual(self._por_dia()[self.ontem], (12, 30))
        e7_visits.registrar("203.0.113.9", NAVEGADOR)
        e7_visits.registrar("203.0.113.9", NAVEGADOR)       # a mesma pessoa de novo
        gravado = json.loads(self.caminho.read_text(encoding="utf-8"))["dias"]
        self.assertEqual(gravado[self.ontem], {"unicos": 12, "visitas": 30})
        self.assertEqual(self._por_dia()[self.hoje], (2, 4))

    def test_conjunto_de_hoje_tem_teto(self):
        with patch.object(e7_visits, "TETO_UNICOS_DO_DIA", 3):
            for n in range(6):
                e7_visits.registrar(f"203.0.113.{n}", NAVEGADOR)
        self.assertEqual(self._por_dia()[self.hoje], (3, 6))
        gravado = json.loads(self.caminho.read_text(encoding="utf-8"))["dias"]
        self.assertEqual(len(gravado[self.hoje]["unicos"]), 3)
        self.assertGreaterEqual(e7_visits.TETO_UNICOS_DO_DIA, e7_visits.TETO_UNICOS_POR_ABA)

    def test_dia_de_hoje_ja_resumido_nao_derruba_a_visita(self):
        # relógio que voltou: o "hoje" do arquivo já está em número
        self.caminho.write_text(json.dumps({
            "sal_dia": self.hoje, "sal": "abc",
            "dias": {self.hoje: {"unicos": 8, "visitas": 20}},
        }), encoding="utf-8")
        e7_visits.registrar("203.0.113.9", NAVEGADOR)
        e7_visits.presenca("203.0.113.9", NAVEGADOR, aba="inicio", aberturas={"inicio": 1})
        self.assertEqual(self._por_dia()[self.hoje], (8, 21))
        self.assertEqual(json.loads(self.caminho.read_text(encoding="utf-8"))["dias"][self.hoje]["unicos"], 8)

    def test_quantos_aceita_lista_conjunto_e_numero(self):
        self.assertEqual(e7_visits._quantos(["a", "b"]), 2)
        self.assertEqual(e7_visits._quantos({"a"}), 1)
        self.assertEqual(e7_visits._quantos(7), 7)
        for vazio in (None, 0, -3, True, "abc", 2.5):
            self.assertEqual(e7_visits._quantos(vazio), 0)


# ------------------------------------------------------- 10: busca de jogador
MUNDO = "world_global"


class BuscaForaDoLaco(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        for p in (patch.object(e7_api, "CACHE_DIR", Path(self._tmp.name)),
                  patch.dict(busca._cache, clear=True),
                  patch.dict(busca._locks, clear=True),
                  patch.dict(busca._falhou_em, clear=True),
                  patch.dict(busca._tarefas, clear=True),
                  patch.dict(busca._indices, clear=True),
                  patch.dict(busca._resultados, clear=True)):
            p.start()
            self.addCleanup(p.stop)
        nomes = ["Ana", "ANA2", "Banana", "Mariana", "Zed", "ana maria"] + [f"Outro{i}" for i in range(50)]
        self.usuarios = [{"nome": n, "nick_no": str(i + 1), "world_code": MUNDO, "servidor": "Global"}
                         for i, n in enumerate(nomes)]
        busca._cache[MUNDO] = (time.time(), self.usuarios)

    def test_varredura_roda_em_outra_thread_e_o_resultado_e_o_mesmo(self):
        onde = []
        varrer_real = busca._varrer

        def varrer(chave, listas):
            onde.append(threading.get_ident())
            return varrer_real(chave, listas)

        async def cenario():
            return threading.get_ident(), await busca.buscar(None, "ana", MUNDO)

        with patch.object(busca, "_varrer", varrer):
            laco, resultado = asyncio.run(cenario())
        self.assertEqual(len(onde), 1)
        self.assertNotEqual(onde[0], laco, "a varredura não pode rodar na thread do laço")
        # igual primeiro, depois quem começa com a busca, depois o resto em ordem
        self.assertEqual([u["nome"] for u in resultado["jogadores"]],
                         ["Ana", "ana maria", "ANA2", "Banana", "Mariana"])
        self.assertEqual(resultado["total"], 5)
        self.assertEqual(resultado["servidores_indisponiveis"], [])

    def test_resultado_repetido_sai_do_cache_sem_varrer_de_novo(self):
        vezes = []
        varrer_real = busca._varrer

        def varrer(chave, listas):
            vezes.append(chave)
            return varrer_real(chave, listas)

        async def cenario():
            a = await busca.buscar(None, "Outro", MUNDO)
            b = await busca.buscar(None, "outro", MUNDO)
            return a, b

        with patch.object(busca, "_varrer", varrer):
            a, b = asyncio.run(cenario())
        self.assertEqual(vezes, ["outro"])
        self.assertIs(a, b)
        self.assertEqual(a["total"], 50)
        self.assertEqual(len(a["jogadores"]), 30)

    def test_varrer_e_pura_e_junta_os_mundos(self):
        linhas_a = [("ana", {"nome": "Ana", "world_code": "world_kor"}),
                    ("bia", {"nome": "Bia", "world_code": "world_kor"})]
        linhas_b = [("ana", {"nome": "ANA", "world_code": "world_asia"}),
                    ("diana", {"nome": "Diana", "world_code": "world_asia"})]
        jogadores, total = busca._varrer("ana", [linhas_a, linhas_b])
        self.assertEqual(total, 3)
        self.assertEqual([(u["nome"], u["world_code"]) for u in jogadores],
                         [("ANA", "world_asia"), ("Ana", "world_kor"), ("Diana", "world_asia")])
        self.assertEqual(busca._varrer("xyz", [linhas_a, linhas_b]), ([], 0))


if __name__ == "__main__":
    unittest.main()
