"""Concorrência e cache vencido nas partes públicas do painel.

    python -m unittest tests.test_robustez -v
"""

import asyncio
import json
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from e7 import e7_api
from e7 import e7_gvg
from e7 import e7_patch_notes
from e7 import e7_visits


class _Trocas:
    """Força o interpretador a trocar de thread o tempo todo: é assim que a
    corrida aparece em teste, e não uma vez por semana em produção."""

    def __enter__(self):
        self.antes = sys.getswitchinterval()
        sys.setswitchinterval(1e-6)

    def __exit__(self, *_):
        sys.setswitchinterval(self.antes)


def _em_threads(n, alvo):
    erros = []

    def rodar(i):
        try:
            alvo(i)
        except Exception as e:  # noqa: BLE001 — o teste quer ver qualquer um
            erros.append(repr(e))

    ts = [threading.Thread(target=rodar, args=(i,)) for i in range(n)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    return erros


class ContadorDeVisitas(unittest.TestCase):
    def test_pulso_e_abertura_em_paralelo_nao_quebram(self):
        with tempfile.TemporaryDirectory() as pasta, \
             patch.object(e7_visits, "VISITAS_PATH", Path(pasta) / "visitas.json"), \
             patch.object(e7_visits, "_memoria", None), \
             patch.object(e7_visits, "INTERVALO_GRAVACAO", 0), \
             patch.object(e7_visits, "_presentes", {}), _Trocas():
            def visitante(i):
                for k in range(150):
                    e7_visits.registrar(f"10.0.{i}.{k}", "Mozilla/5.0")
                    e7_visits.presenca(f"10.1.{i}.{k}", "Mozilla/5.0")
                    e7_visits.online()

            self.assertEqual(_em_threads(8, visitante), [])
            self.assertEqual(e7_visits.resumo()["hoje"]["unicos"], 8 * 150)


class BancoDoGvG(unittest.TestCase):
    def test_relatos_simultaneos_nao_se_perdem(self):
        with tempfile.TemporaryDirectory() as pasta, \
             patch.object(e7_gvg, "ARQUIVO_GVG", Path(pasta) / "gvg.json"), _Trocas():
            def relator(i):
                for k in range(15):
                    e7_gvg.record_battle_result(["Ran", "Senya", "Choux"],
                                                [f"A{i}", "B", "C"], k % 2 == 0, "teste")

            self.assertEqual(_em_threads(6, relator), [])
            defesa = e7_gvg.get_all_defenses()[0]
            self.assertEqual(defesa["total_battles"], 6 * 15)
            self.assertEqual(len(defesa["counters"]), 6)
            self.assertEqual(list(Path(pasta).glob("*.tmp")), [])

    def test_arquivo_ilegivel_nao_e_gravado_por_cima(self):
        with tempfile.TemporaryDirectory() as pasta:
            arquivo = Path(pasta) / "gvg.json"
            arquivo.write_text('[{"def_id": "x", "heroes": ["a"', encoding="utf-8")
            with patch.object(e7_gvg, "ARQUIVO_GVG", arquivo):
                with self.assertRaises(json.JSONDecodeError):
                    e7_gvg.record_battle_result(["Ran", "Senya", "Choux"], ["A", "B", "C"], True)
                self.assertIn('"def_id": "x"', arquivo.read_text(encoding="utf-8"))


class ListaDeNotas(unittest.TestCase):
    def test_pagina_alem_do_fim_nao_despeja_o_quadro_do_dev(self):
        dev = [{"publicado_em": t} for t in (5, 4, 3)]
        self.assertEqual(e7_patch_notes._encaixar_dev([], dev, 900, False), [])
        self.assertEqual(len(e7_patch_notes._encaixar_dev([], dev, 1, False)), 3)

    def test_lista_vencida_sai_na_hora_e_renova_por_tras(self):
        chamadas = []

        async def buscar(session, nome, pagina, tamanho):
            chamadas.append(pagina)
            await asyncio.sleep(0.05)
            return {"itens": ["nova"], "cache_idade": 0}

        async def cenario():
            with tempfile.TemporaryDirectory() as pasta, \
                 patch.object(e7_patch_notes, "CACHE_DIR", Path(pasta)), \
                 patch.object(e7_patch_notes, "_buscar_lista", buscar):
                nome = (f"lista_1_24_{e7_patch_notes._provedor()}"
                        f"_v{e7_patch_notes.VERSAO_CACHE}.json")
                (Path(pasta) / nome).write_text(json.dumps(
                    {"ts": time.time() - 3600, "dados": {"itens": ["velha"]}}), encoding="utf-8")
                primeira = await e7_patch_notes.listar(None, pagina=1)
                segunda = await e7_patch_notes.listar(None, pagina=1)
                await asyncio.sleep(0.1)
                return primeira, segunda

        primeira, segunda = asyncio.run(cenario())
        self.assertEqual(primeira["itens"], ["velha"])
        self.assertGreaterEqual(primeira["cache_idade"], 3600 - 5)
        self.assertEqual(segunda["itens"], ["velha"])
        self.assertEqual(chamadas, [1], "dois pedidos seguidos renovam uma vez só")


class BuildsDoFribbels(unittest.TestCase):
    def _cenario(self, buscar, idade):
        dados = {"schema_version": e7_api.SUMMARY_SCHEMA_VERSION, "rows": [1], "summary": {"x": 1}}

        async def rodar():
            with patch.object(e7_api, "_builds_memory_cache", {}), \
                 patch.object(e7_api, "_builds_renovando", {}), \
                 patch.object(e7_api, "_load_disk_json", lambda _p: (dados, time.time() - idade)), \
                 patch.object(e7_api, "_buscar_builds", buscar):
                r = await e7_api._get_rows_and_summary(None, "Robin")
                await asyncio.sleep(0.05)
                return r

        return dados, asyncio.run(rodar())

    def test_copia_vencida_sai_na_hora(self):
        chamadas = []

        async def buscar(*a):
            chamadas.append(a[1])
            await asyncio.sleep(0.01)

        dados, r = self._cenario(buscar, idade=e7_api.BUILDS_TTL_SECONDS + 60)
        self.assertIs(r, dados)
        self.assertEqual(chamadas, ["Robin"])

    def _cenario_vazio(self, idade):
        """Cópia sem builds (herói que o fribbels ainda não recebeu)."""
        vazio = {"schema_version": e7_api.SUMMARY_SCHEMA_VERSION, "rows": None, "summary": None}
        nova = {"schema_version": e7_api.SUMMARY_SCHEMA_VERSION, "rows": [1], "summary": {"x": 1}}
        chamadas = []

        async def buscar(*a):
            chamadas.append(a[1])
            return nova

        async def rodar():
            with patch.object(e7_api, "_builds_memory_cache", {}), \
                 patch.object(e7_api, "_builds_renovando", {}), \
                 patch.object(e7_api, "_load_disk_json", lambda _p: (vazio, time.time() - idade)), \
                 patch.object(e7_api, "_buscar_builds", buscar):
                return await e7_api._get_rows_and_summary(None, "Cecilia")

        return vazio, nova, chamadas, asyncio.run(rodar())

    def test_resposta_vazia_vale_uma_hora(self):
        # 02-03/12/2026: a ficha da Cecília Coelhinha Maid ficou vazia por 24 h
        vazio, _, chamadas, r = self._cenario_vazio(idade=30 * 60)
        self.assertIs(r, vazio)
        self.assertEqual(chamadas, [])

    def test_resposta_vazia_vencida_espera_a_busca_nova(self):
        # a primeira visita depois da validade já vê as builds, não a cópia vazia
        _, nova, chamadas, r = self._cenario_vazio(idade=e7_api.BUILDS_TTL_VAZIO_SECONDS + 60)
        self.assertIs(r, nova)
        self.assertEqual(chamadas, ["Cecilia"])

    def test_copia_em_dia_nao_vai_ao_fribbels(self):
        chamadas = []

        async def buscar(*a):
            chamadas.append(a[1])

        self._cenario(buscar, idade=60)
        self.assertEqual(chamadas, [])

    def test_falha_segura_a_copia_velha_por_um_tempo(self):
        dados = {"schema_version": e7_api.SUMMARY_SCHEMA_VERSION, "rows": [1], "summary": {}}
        velho = time.time() - 3 * e7_api.BUILDS_TTL_SECONDS

        async def fora_do_ar(*_a, **_k):
            raise e7_api.aiohttp.ClientError("403")

        async def rodar():
            with patch.object(e7_api, "_builds_memory_cache", {}) as memoria, \
                 patch.object(e7_api, "_get_artifacts_by_code", fora_do_ar), \
                 patch.object(e7_api, "BUILDS_TENTATIVAS", 1):
                r = await e7_api._buscar_builds(None, "Robin", dados, velho)
                return r, memoria["Robin"][0]

        r, carimbo = asyncio.run(rodar())
        self.assertIs(r, dados)
        self.assertGreater(carimbo + e7_api.BUILDS_TTL_SECONDS, time.time() + 25 * 60,
                           "a próxima visita não deveria voltar ao fribbels logo em seguida")


class CatalogoDoFribbels(unittest.TestCase):
    def test_queda_do_s3_serve_o_catalogo_do_disco(self):
        class SessaoForaDoAr:
            def get(self, *_a, **_k):
                raise e7_api.aiohttp.ClientError("503")

        velho = time.time() - 2 * e7_api.CATALOG_TTL_SECONDS
        memoria = {"data": None, "ts": 0.0}
        with patch.object(e7_api, "_load_disk_json", lambda _p: ({"Robin": {}}, velho)):
            r = asyncio.run(e7_api._get_catalog(SessaoForaDoAr(), "http://x", memoria, Path("x")))
        self.assertEqual(r, {"Robin": {}})
        self.assertGreater(memoria["ts"], velho, "a próxima chamada não volta ao S3 na hora")

    def test_sem_disco_a_queda_continua_sendo_erro(self):
        class SessaoForaDoAr:
            def get(self, *_a, **_k):
                raise e7_api.aiohttp.ClientError("503")

        with patch.object(e7_api, "_load_disk_json", lambda _p: (None, 0.0)):
            with self.assertRaises(e7_api.aiohttp.ClientError):
                asyncio.run(e7_api._get_catalog(SessaoForaDoAr(), "http://x",
                                                {"data": None, "ts": 0.0}, Path("x")))


class TemporadaDoJogador(unittest.TestCase):
    def test_nome_de_temporada_nao_sai_da_pasta(self):
        from e7 import e7_gg
        with tempfile.TemporaryDirectory() as pasta, \
             patch.object(e7_gg, "PARTIDAS_DIR", Path(pasta) / "partidas"):
            (Path(pasta) / "segredo.json").write_text('{"a": 1}', encoding="utf-8")
            ident = {"world_code": "world_global", "nick_no": 1}
            self.assertEqual(e7_gg._ler_temporada(ident, "../../segredo"), {})
            self.assertEqual(e7_gg._ler_temporada(ident, "C:/Windows/win"), {})
            with self.assertRaises(ValueError):
                e7_gg._gravar_temporada(ident, "../fora", {})


class ArtigoDasNotas(unittest.TestCase):
    def test_post_de_outro_quadro_nao_e_traduzido(self):
        traduziu = []

        async def pegar(*_a, **_k):
            return {"board_seq": 12345, "content": "<p>outro jogo</p>", "title": "x"}

        async def traduzir(*a, **_k):
            traduziu.append(a)
            return "", False

        with tempfile.TemporaryDirectory() as pasta, \
             patch.object(e7_patch_notes, "CACHE_DIR", Path(pasta)), \
             patch.object(e7_patch_notes, "_pegar", pegar), \
             patch.object(e7_patch_notes, "traduzir_html", traduzir):
            with self.assertRaises(e7_patch_notes.ForaDosQuadros):
                asyncio.run(e7_patch_notes.artigo(None, 999))
            self.assertEqual(list(Path(pasta).iterdir()), [])
        self.assertEqual(traduziu, [])


if __name__ == "__main__":
    unittest.main()
