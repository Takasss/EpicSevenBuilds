"""Revisão de dezembro de 2026: o que já está guardado não some por causa de
uma leitura que falhou.

* a varredura do acervo que cai no meio da paginação não deixa a passada
  seguinte achar que já tinha lido tudo;
* a varredura cancelada no meio não deixa página solta no banco;
* arquivo de temporada que existe mas não deu para ler aborta a
  sincronização, em vez de ser regravado só com a janela da API;
* o mesmo para as sessões da loja do Garo, e a lista de exemplo não ganha
  sessão de ninguém.

Sem rede e sem tocar em cache/ de verdade.
"""
import asyncio
import json
import os
import sqlite3
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from e7 import e7_corpus
from e7 import e7_garo
from e7 import e7_gg


def _rodar(coro):
    return asyncio.run(coro)


def _bruto(seq: int) -> dict:
    """Partida crua mínima no formato da API oficial."""
    return {"battle_seq": seq, "season_code": "pvp_rta_ss99",
            "battle_day": "2026-09-01 10:00:00.0", "iswin": 1}


class VarreduraQueCaiNoMeio(unittest.TestCase):
    """25 partidas novas em 3 páginas; a página 3 falha na primeira passada."""

    def setUp(self):
        self.con = sqlite3.connect(":memory:")
        self.con.executescript(e7_corpus.ESQUEMA)
        self.addCleanup(self.con.close)
        self.con.execute(
            "INSERT INTO jogadores (chave, nick_no, world_code, nome, varrido_em)"
            " VALUES ('world_global_1','1','world_global','Fulano',?)",
            (time.time() - 30 * 86400,))
        # o que o acervo já tinha deste jogador: as partidas mais antigas
        for seq in range(1, 11):
            e7_corpus.guardar_partida(self.con, e7_gg._normalizar(_bruto(seq)))
        self.con.commit()
        # registro na API, do mais novo para o mais velho: 25 novas + 10 velhas
        self.registro = [_bruto(seq) for seq in range(35, 0, -1)]
        self.falhar_na = 3
        self.pedidas = []

    async def _chamar(self, session, metodo, params):
        pagina = params["current_page"]
        self.pedidas.append(pagina)
        if pagina == self.falhar_na:
            raise e7_gg.FalhaAoBuscar("getBattleList: HTTP 502")
        inicio = (pagina - 1) * e7_gg.POR_PAGINA
        return {"battle_list": self.registro[inicio:inicio + e7_gg.POR_PAGINA]}

    def _passada(self):
        self.pedidas = []
        # -1, não 0: no Windows 10 o relógio anda de 15 em 15 ms, e com 0 o
        # jogador varrido agora mesmo empata com o limiar e sai da fila
        with patch.object(e7_gg, "_chamar", self._chamar), \
                patch.object(e7_corpus, "INTERVALO_VARREDURA", -1):
            return _rodar(e7_corpus.varredura(None, self.con, 10))

    def _no_acervo(self):
        return {int(seq) for (seq,) in self.con.execute("SELECT battle_seq FROM partidas")}

    def test_passada_seguinte_busca_o_que_ficou_para_tras(self):
        primeira = self._passada()
        self.assertEqual(primeira["falhas"], 1)
        # o que chegou antes da falha fica guardado
        self.assertEqual(self._no_acervo(), set(range(1, 11)) | set(range(16, 36)))
        falhas, varrido = self.con.execute(
            "SELECT falhas, varrido_em FROM jogadores WHERE chave='world_global_1'").fetchone()
        self.assertEqual(falhas, 1)
        self.assertLess(varrido, time.time() - 86400)

        self.falhar_na = None
        segunda = self._passada()
        # a página 1 já é toda conhecida, e mesmo assim a leitura segue
        self.assertEqual(self.pedidas, [1, 2, 3, 4])
        self.assertEqual(segunda["partidas"], 5)
        self.assertEqual(self._no_acervo(), set(range(1, 36)))
        self.assertEqual(self.con.execute(
            "SELECT falhas FROM jogadores WHERE chave='world_global_1'").fetchone()[0], 0)

    def test_depois_de_ler_tudo_volta_a_parar_na_pagina_conhecida(self):
        self.falhar_na = None
        self._passada()
        self._passada()
        self.assertEqual(self.pedidas, [1])

    def test_leitura_cancelada_no_meio_nao_deixa_pagina_solta(self):
        async def chamar(session, metodo, params):
            if params["current_page"] == 3:
                raise asyncio.CancelledError()
            return await self._chamar(session, metodo, params)

        self.falhar_na = None
        with patch.object(e7_corpus, "INTERVALO_VARREDURA", 0):
            jogador = e7_corpus._fila(self.con, 10)[0]

        async def rodar():
            with patch.object(e7_gg, "_chamar", chamar):
                await e7_corpus.varrer_jogador(None, self.con, jogador)

        with self.assertRaises(asyncio.CancelledError):
            _rodar(rodar())
        self.assertEqual(self._no_acervo(), set(range(1, 11)))


class _ComPasta(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)


class TemporadaIlegivel(_ComPasta):
    IDENT = {"nick_no": "77", "world_code": "world_global", "nome": "Fulano"}
    TEMPORADA = "pvp_rta_ss99"

    def setUp(self):
        super().setUp()
        for p in (patch.object(e7_gg, "PARTIDAS_DIR", self.tmp),
                  patch.object(e7_gg, "NICKS_FILE", self.tmp / "gg_nicks.json"),
                  patch.dict(e7_gg._temporadas_cache, clear=True),
                  patch.dict(e7_gg._memoria_sync, clear=True),
                  patch.dict(e7_gg._locks_jogadores, clear=True),
                  patch.dict(e7_gg._perfil_cache, clear=True),
                  patch.dict(os.environ, {"EPIC7_JOGADOR": "Fixo",
                                          "EPIC7_JOGADOR_NICKNO": "1",
                                          "EPIC7_JOGADOR_WORLD": "world_global"})):
            p.start()
            self.addCleanup(p.stop)
        # 750 partidas guardadas: muito além das 100 que a API ainda devolve
        e7_gg._gravar_temporada(self.IDENT, self.TEMPORADA, {
            str(seq): e7_gg._normalizar(_bruto(seq)) for seq in range(1, 751)})
        e7_gg._temporadas_cache.clear()
        self.arquivo = e7_gg._pasta(self.IDENT) / f"{self.TEMPORADA}.json"

    async def _chamar(self, session, metodo, params):
        pagina = params["current_page"]
        if pagina > 10:
            return {"battle_list": []}
        topo = 850 - (pagina - 1) * 10
        return {"battle_list": [_bruto(seq) for seq in range(topo, topo - 10, -1)]}

    def _sincronizar(self):
        with patch.object(e7_gg, "_chamar", self._chamar):
            return _rodar(e7_gg.sincronizar(None, self.IDENT, forcar=True))

    def test_arquivo_truncado_aborta_e_fica_como_estava(self):
        self.arquivo.write_text('{"1": {"battle_seq": "1"', encoding="utf-8")
        antes = self.arquivo.read_bytes()
        with self.assertRaises(e7_gg.FalhaAoBuscar):
            self._sincronizar()
        self.assertEqual(self.arquivo.read_bytes(), antes)

    def test_arquivo_preso_por_outro_processo_aborta(self):
        antes = self.arquivo.read_bytes()
        de_verdade = open

        def abrir(caminho, *a, **k):
            if str(caminho) == str(self.arquivo) and (not a or "r" in a[0]):
                raise PermissionError("em uso por outro processo")
            return de_verdade(caminho, *a, **k)

        with patch("builtins.open", abrir):
            with self.assertRaises(e7_gg.FalhaAoBuscar):
                self._sincronizar()
        self.assertEqual(self.arquivo.read_bytes(), antes)

    def test_arquivo_bom_soma_sem_perder_o_que_tinha(self):
        self.assertEqual(self._sincronizar(), 100)
        guardadas = json.loads(self.arquivo.read_text(encoding="utf-8"))
        self.assertEqual(len(guardadas), 850)

    def test_temporada_que_ainda_nao_existe_e_criada(self):
        self.arquivo.unlink()
        self.assertEqual(self._sincronizar(), 100)
        self.assertEqual(len(json.loads(self.arquivo.read_text(encoding="utf-8"))), 100)

    def test_leitura_para_exibir_continua_tolerante(self):
        self.arquivo.write_text("{", encoding="utf-8")
        self.assertEqual(e7_gg._ler_temporada(self.IDENT, self.TEMPORADA), {})


class SessoesDoGaro(_ComPasta):
    def setUp(self):
        super().setUp()
        self.arquivo = self.tmp / "garo_analytics.json"
        p = patch.object(e7_garo, "ARQUIVO_GARO", self.arquivo)
        p.start()
        self.addCleanup(p.stop)
        self.semente = json.dumps(e7_garo.SESSOES_SEMENTE, sort_keys=True)

    def test_arquivo_ilegivel_nao_e_regravado_com_o_exemplo(self):
        self.arquivo.write_text('[{"id": "sess_1"', encoding="utf-8")
        antes = self.arquivo.read_bytes()
        with self.assertRaises(Exception):
            e7_garo.record_shop_session(1000, 2, 1)
        self.assertEqual(self.arquivo.read_bytes(), antes)
        self.assertEqual(json.dumps(e7_garo.SESSOES_SEMENTE, sort_keys=True), self.semente)

    def test_lista_de_exemplo_nao_ganha_sessao(self):
        self.assertFalse(self.arquivo.exists())
        e7_garo.record_shop_session(1000, 2, 1)
        e7_garo.record_shop_session(2000, 4, 2)
        self.assertEqual(json.dumps(e7_garo.SESSOES_SEMENTE, sort_keys=True), self.semente)
        guardadas = json.loads(self.arquivo.read_text(encoding="utf-8"))
        self.assertEqual(len(guardadas), len(e7_garo.SESSOES_SEMENTE) + 2)


if __name__ == "__main__":
    unittest.main()
