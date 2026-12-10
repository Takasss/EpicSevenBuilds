"""Catálogo de jogadores por mundo: cópia vencida sai na hora e renova por
trás (um download por mundo); sem cópia, quem pede junto espera o mesmo
download; parse e índice rodam fora do laço. Sem rede: sessão falsa."""
import asyncio
import json
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from e7 import e7_api
from e7 import e7_player_search as busca

MUNDO = "world_global"


class _Resposta:
    def __init__(self, corpo, liberar):
        self.corpo, self.liberar = corpo, liberar

    async def __aenter__(self):
        if self.liberar is not None:
            await self.liberar.wait()
        return self

    async def __aexit__(self, *a):
        return False

    def raise_for_status(self):
        pass

    async def read(self):
        return self.corpo


class _Sessao:
    def __init__(self, nomes, liberar=None):
        self.chamadas = 0
        self.liberar = liberar
        self.corpo = json.dumps({"users": [{"nick_nm": n, "nick_no": i + 1} for i, n in enumerate(nomes)]}).encode()

    def get(self, url, timeout=None):
        self.chamadas += 1
        return _Resposta(self.corpo, self.liberar)


class CatalogoSemBloquear(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.tmp = Path(self._tmp.name)
        for p in (patch.object(e7_api, "CACHE_DIR", self.tmp),
                  patch.dict(busca._cache, clear=True),
                  patch.dict(busca._locks, clear=True),
                  patch.dict(busca._falhou_em, clear=True),
                  patch.dict(busca._tarefas, clear=True),
                  patch.dict(busca._indices, clear=True),
                  patch.dict(busca._resultados, clear=True)):
            p.start()
            self.addCleanup(p.stop)

    def _vencido(self):
        velho = [{"nome": "Antigo", "nick_no": "9", "world_code": MUNDO, "servidor": "Global"}]
        busca._cache[MUNDO] = (time.time() - busca.TTL - 10, velho)

    def test_vencido_responde_na_hora_e_renova_uma_vez_so(self):
        self._vencido()

        async def cenario():
            liberar = asyncio.Event()
            sessao = _Sessao(["Novo"], liberar)
            t0 = time.monotonic()
            respostas = await asyncio.gather(*(busca.catalogo(sessao, MUNDO) for _ in range(3)))
            self.assertLess(time.monotonic() - t0, 0.5, "não esperou o download")
            for usuarios, antigo in respostas:
                self.assertFalse(antigo)
                self.assertEqual(usuarios[0]["nome"], "Antigo")
            self.assertEqual(sessao.chamadas, 1, "um download só por mundo")
            liberar.set()
            await asyncio.gather(busca._tarefas[MUNDO], return_exceptions=True)
            usuarios, antigo = await busca.catalogo(sessao, MUNDO)
            self.assertEqual([u["nome"] for u in usuarios], ["Novo"])
            self.assertIs(busca._indices[MUNDO][0], usuarios, "o índice vem pronto da renovação")
            self.assertEqual(sessao.chamadas, 1)
            self.assertTrue((self.tmp / f"busca_{MUNDO}.json").is_file())
        asyncio.run(cenario())

    def test_sem_copia_quem_pede_junto_espera_o_mesmo_download(self):
        async def cenario():
            liberar = asyncio.Event()
            sessao = _Sessao(["Fulano", "Beltrano"], liberar)
            pedidos = [asyncio.ensure_future(busca.catalogo(sessao, MUNDO)) for _ in range(3)]
            await asyncio.sleep(0.05)
            self.assertFalse(any(p.done() for p in pedidos), "sem cópia, espera")
            liberar.set()
            respostas = await asyncio.gather(*pedidos)
            self.assertEqual(sessao.chamadas, 1)
            for usuarios, antigo in respostas:
                self.assertFalse(antigo)
                self.assertEqual(len(usuarios), 2)
        asyncio.run(cenario())

    def test_parse_e_indice_rodam_fora_do_laco(self):
        threads = {}
        converter, ler = busca._converter, busca._ler_salvo

        def sonda_converter(*a):
            threads["converter"] = threading.get_ident()
            return converter(*a)

        def sonda_ler(*a):
            threads["ler"] = threading.get_ident()
            return ler(*a)

        async def cenario():
            laco = threading.get_ident()
            with patch.object(busca, "_converter", sonda_converter):
                await busca.catalogo(_Sessao(["Fulano"]), MUNDO)
            # cópia do disco (depois de reiniciar o painel): leitura também fora
            busca._cache.clear()
            busca._indices.clear()
            with patch.object(busca, "_ler_salvo", sonda_ler):
                usuarios, _ = await busca.catalogo(_Sessao([]), MUNDO)
            self.assertEqual(usuarios[0]["nome"], "Fulano")
            self.assertIn(MUNDO, busca._indices)
            return laco
        laco = asyncio.run(cenario())
        self.assertNotEqual(threads["converter"], laco)
        self.assertNotEqual(threads["ler"], laco)

    def test_busca_nao_marca_indisponivel_quem_so_esta_renovando(self):
        self._vencido()

        async def cenario():
            sessao = _Sessao(["Antigo"], asyncio.Event())   # renovação fica pendurada
            r = await busca.buscar(sessao, "antig", MUNDO)
            self.assertEqual(r["servidores_indisponiveis"], [])
            self.assertEqual([j["nome"] for j in r["jogadores"]], ["Antigo"])
            busca._tarefas[MUNDO].cancel()
            await asyncio.gather(busca._tarefas.get(MUNDO) or asyncio.sleep(0), return_exceptions=True)
        asyncio.run(cenario())

    def test_falha_sem_copia_e_recusada_durante_a_espera(self):
        class _Fora:
            chamadas = 0

            def get(self, *a, **k):
                _Fora.chamadas += 1
                raise ConnectionError("Stove fora")

        async def cenario():
            with self.assertRaises(ConnectionError):
                await busca.catalogo(_Fora(), MUNDO)
            with self.assertRaises(busca.e7_gg.FalhaAoBuscar):
                await busca.catalogo(_Fora(), MUNDO)
        asyncio.run(cenario())
        self.assertEqual(_Fora.chamadas, 1)


if __name__ == "__main__":
    unittest.main()
