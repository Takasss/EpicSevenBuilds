"""Regressões de prioridade baixa da camada de dados: fila do acervo
(e7_corpus), nomes oficiais (e7_codex), cache de imagens (e7_image), arquivos
do explorador (e7_explorer), sincronização/caches do e7_gg e a busca de
jogadores (e7_player_search).

Tudo sem rede (sessões e chamadas falsas) e sem tocar nos dados reais: cada
teste aponta os caminhos do módulo para um diretório temporário."""
import asyncio
import io
import json
import os
import sqlite3
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import aiohttp
from PIL import Image

from e7 import e7_api
from e7 import e7_codex
from e7 import e7_corpus
from e7 import e7_explorer
from e7 import e7_gg
from e7 import e7_image
from e7 import e7_player_search


def _rodar(coro):
    return asyncio.run(coro)


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA", (8, 8), (255, 0, 0, 255)).save(buf, "PNG")
    return buf.getvalue()


def _bruto(seq: int) -> dict:
    """Partida crua mínima no formato da API oficial."""
    return {"battle_seq": seq, "season_code": "pvp_rta_ss99",
            "battle_day": "2026-09-01 10:00:00.0", "iswin": 1}


class _ComTemp(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        # registrado primeiro, roda por último (depois de fechar o sqlite)
        self.addCleanup(self._tmp.cleanup)


# ------------------------------------------------------------------ e7_corpus
class FilaDoAcervo(_ComTemp):
    def _abrir(self):
        banco = self.tmp / "corpus.db"
        with patch.object(e7_corpus, "BANCO", banco):
            con = e7_corpus.abrir()
        self.addCleanup(con.close)
        return con

    def _jogador(self, con, chave, falhas=0, varrido_em=1.0, tentado_em=0.0):
        con.execute(
            "INSERT INTO jogadores (chave, nick_no, world_code, nome, liga, descoberto,"
            " varrido_em, falhas, tentado_em) VALUES (?,?,?,?,?,?,?,?,?)",
            (chave, chave, "world_global", chave, "legend", 0, varrido_em,
             falhas, tentado_em))

    def test_queda_longa_nao_tira_ninguem_da_fila_para_sempre(self):
        con = self._abrir()
        agora = time.time()
        # bateu o limite durante uma queda e nunca mais foi tentado
        self._jogador(con, "a", falhas=e7_corpus.FALHAS_PARA_DESISTIR)
        # falhou agora há pouco: espera o intervalo
        self._jogador(con, "b", falhas=e7_corpus.FALHAS_PARA_DESISTIR + 1,
                      tentado_em=agora)
        # falhou há 3 dias com 6 falhas (espera de 2 dias): volta
        self._jogador(con, "c", falhas=e7_corpus.FALHAS_PARA_DESISTIR + 1,
                      tentado_em=agora - 3 * 86400)
        # muitas falhas, mas a espera tem teto de 7 dias
        self._jogador(con, "d", falhas=500, tentado_em=agora - 8 * 86400)
        self._jogador(con, "e", falhas=500, tentado_em=agora - 6 * 86400)
        chaves = {j["chave"] for j in e7_corpus._fila(con, 50)}
        self.assertEqual(chaves, {"a", "c", "d"})

    def test_falha_marca_a_tentativa_e_sucesso_zera(self):
        con = self._abrir()
        self._jogador(con, "x", falhas=0)

        async def quebra(session, con_, jogador):
            raise e7_gg.FalhaAoBuscar("API fora")

        with patch.object(e7_corpus, "varrer_jogador", quebra):
            for _ in range(e7_corpus.FALHAS_PARA_DESISTIR):
                _rodar(e7_corpus.varredura(None, con, 10))
        falhas, tentado = con.execute(
            "SELECT falhas, tentado_em FROM jogadores WHERE chave='x'").fetchone()
        self.assertEqual(falhas, e7_corpus.FALHAS_PARA_DESISTIR)
        self.assertGreater(tentado, time.time() - 60)
        # acabou de falhar pela 5ª vez: espera, mas não some de vez
        self.assertEqual(e7_corpus._fila(con, 10), [])
        con.execute("UPDATE jogadores SET tentado_em = ? WHERE chave='x'",
                    (time.time() - 2 * 86400,))
        self.assertEqual([j["chave"] for j in e7_corpus._fila(con, 10)], ["x"])

    def test_banco_antigo_ganha_a_coluna_sem_perder_dados(self):
        banco = self.tmp / "antigo.db"
        con = sqlite3.connect(banco)
        con.execute("CREATE TABLE jogadores (chave TEXT PRIMARY KEY, nick_no TEXT NOT NULL,"
                    " world_code TEXT NOT NULL, nome TEXT, liga TEXT, descoberto REAL,"
                    " varrido_em REAL DEFAULT 0, partidas INTEGER DEFAULT 0,"
                    " falhas INTEGER DEFAULT 0)")
        con.execute("INSERT INTO jogadores (chave, nick_no, world_code, nome, falhas, partidas)"
                    " VALUES ('w_1','1','world_global','Fulano',7,42)")
        con.commit()
        con.close()
        with patch.object(e7_corpus, "BANCO", banco):
            con = e7_corpus.abrir()
        self.addCleanup(con.close)
        colunas = {l[1] for l in con.execute("PRAGMA table_info(jogadores)")}
        self.assertIn("tentado_em", colunas)
        self.assertEqual(con.execute(
            "SELECT nome, falhas, partidas, tentado_em FROM jogadores").fetchone(),
            ("Fulano", 7, 42, 0))


class PrimeiraVarredura(_ComTemp):
    def setUp(self):
        super().setUp()
        self.con = sqlite3.connect(":memory:")
        self.con.executescript(e7_corpus.ESQUEMA)
        self.addCleanup(self.con.close)
        # a página 1 do jogador já entrou pelo registro dos adversários
        for seq in range(100, 110):
            e7_corpus.guardar_partida(self.con, e7_gg._normalizar(_bruto(seq)))
        self.paginas = []

    async def _chamar(self, session, metodo, params):
        pagina = params["current_page"]
        self.paginas.append(pagina)
        return {"battle_list": [_bruto(pagina * 100 + i) for i in range(10)]}

    def _varrer(self, varrido_em):
        jogador = {"chave": "world_global_1", "nick_no": "1",
                   "world_code": "world_global", "nome": "Fulano",
                   "varrido_em": varrido_em}
        with patch.object(e7_gg, "_chamar", self._chamar):
            return _rodar(e7_corpus.varrer_jogador(None, self.con, jogador))

    def test_jogador_nunca_varrido_percorre_a_janela_inteira(self):
        novas, _ = self._varrer(0)
        self.assertEqual(self.paginas, list(range(1, e7_corpus.PAGINAS_MAXIMAS + 1)))
        self.assertEqual(novas, 10 * (e7_corpus.PAGINAS_MAXIMAS - 1))

    def test_jogador_ja_varrido_para_na_primeira_pagina_conhecida(self):
        novas, _ = self._varrer(time.time() - 3600)
        self.assertEqual(self.paginas, [1])
        self.assertEqual(novas, 0)

    def test_fila_leva_o_varrido_em_ate_a_varredura(self):
        self.con.execute("INSERT INTO jogadores (chave, nick_no, world_code, varrido_em)"
                         " VALUES ('n','1','world_global',0)")
        self.assertEqual(e7_corpus._fila(self.con, 5)[0]["varrido_em"], 0)


# ------------------------------------------------------------------- e7_codex
class NomesOficiais(_ComTemp):
    ANTERIOR = {"herois": {"c1": "Herói Bom"}, "herois_en": {"c1": "Good Hero"},
                "artefatos": {"e1": "Arte Boa"}, "artefatos_en": {"e1": "Good Art"}}

    def _rodar_com(self, respostas):
        arq = self.tmp / "nomes_pt.json"
        arq.write_text(json.dumps(self.ANTERIOR), encoding="utf-8")

        async def pegar(session, url, tentativas=3):
            return respostas.get(url.rsplit("/", 1)[-1])

        with patch.object(e7_codex, "ARQ_NOMES_PT", arq), \
                patch.object(e7_codex, "PASTA", self.tmp), \
                patch.object(e7_codex, "_pegar", pegar), \
                patch.object(e7_codex, "_resolver_en", lambda en, *a: dict(en)), \
                patch.object(e7_codex, "_fribbels_por_codigo", lambda: {}), \
                patch.object(e7_codex, "artefatos", lambda: {}):
            _rodar(e7_codex._nomes_oficiais(None))
        return json.loads(arq.read_text(encoding="utf-8"))

    def test_catalogo_de_herois_fora_preserva_os_nomes_de_heroi(self):
        gravado = self._rodar_com({"epic7_artifact.json": {
            "pt": [{"code": "e2", "name": "Nova"}],
            "en": [{"code": "e2", "name": "New"}]}})
        self.assertEqual(gravado["herois"], self.ANTERIOR["herois"])
        self.assertEqual(gravado["herois_en"], self.ANTERIOR["herois_en"])
        self.assertEqual(gravado["artefatos"].get("e2"), "Nova")
        self.assertEqual(gravado["artefatos_en"], {"e2": "New"})

    def test_catalogo_de_artefatos_fora_preserva_os_nomes_de_artefato(self):
        gravado = self._rodar_com({"epic7_hero.json": {
            "pt": [{"code": "c2", "name": "Novo"}],
            "en": [{"code": "c2", "name": "New Hero"}]}})
        self.assertEqual(gravado["artefatos"], self.ANTERIOR["artefatos"])
        self.assertEqual(gravado["artefatos_en"], self.ANTERIOR["artefatos_en"])
        self.assertEqual(gravado["herois"].get("c2"), "Novo")

    def test_os_dois_fora_nao_grava_nada(self):
        gravado = self._rodar_com({})
        self.assertEqual(gravado, self.ANTERIOR)


# ------------------------------------------------------------------- e7_image
class CacheDeImagens(_ComTemp):
    def setUp(self):
        super().setUp()
        self.png = _png()
        for p in (patch.object(e7_image, "ASSET_CACHE_DIR", self.tmp),
                  patch.object(e7_image, "_ASSET_CACHE_SET", None),
                  patch.dict(e7_image._image_cache, clear=True)):
            p.start()
            self.addCleanup(p.stop)

    def _baixando(self, dados):
        return patch.object(e7_image, "_fetch_bytes", AsyncMock(return_value=dados))

    def test_resposta_que_nao_e_imagem_nao_vai_para_o_disco(self):
        with self._baixando(b"<html>limite excedido</html>"):
            img = _rodar(e7_image._cached_image(None, "http://x/a.png", "a.png"))
        self.assertIsNone(img)
        self.assertFalse((self.tmp / "a.png").exists())
        self.assertEqual(list(self.tmp.iterdir()), [])     # nem .tmp órfão

    def test_icone_corrompido_no_disco_e_baixado_de_novo(self):
        (self.tmp / "b.png").write_bytes(self.png[:20])     # download cortado
        with self._baixando(self.png) as baixar:
            img = _rodar(e7_image._cached_image(None, "http://x/b.png", "b.png"))
        self.assertIsNotNone(img)
        baixar.assert_awaited()
        self.assertEqual((self.tmp / "b.png").read_bytes(), self.png)

    def test_icone_valido_no_disco_nao_baixa(self):
        (self.tmp / "c.png").write_bytes(self.png)
        with self._baixando(b"") as baixar:
            img = _rodar(e7_image._cached_image(None, "http://x/c.png", "c.png"))
        self.assertIsNotNone(img)
        baixar.assert_not_awaited()

    def test_arte_corrompida_no_disco_e_baixada_de_novo(self):
        (self.tmp / "portrait_h.png").write_bytes(b"\x89PNG lixo")
        with self._baixando(self.png):
            dados = _rodar(e7_image._portrait_bytes(None, "http://x/h.png"))
        self.assertEqual(dados, self.png)
        self.assertEqual((self.tmp / "portrait_h.png").read_bytes(), self.png)

    def test_arte_que_nao_e_imagem_nao_vai_para_o_disco(self):
        with self._baixando(b"Not Found"):
            dados = _rodar(e7_image._portrait_bytes(None, "http://x/k.png"))
        self.assertIsNone(dados)
        self.assertEqual(list(self.tmp.iterdir()), [])


# ---------------------------------------------------------------- e7_explorer
class ArquivosDoExplorador(_ComTemp):
    def _corpus(self):
        con = sqlite3.connect(":memory:")
        con.executescript(e7_corpus.ESQUEMA)
        self.addCleanup(con.close)
        for i in range(4):
            e7_corpus.guardar_partida(con, {
                "battle_seq": str(i), "season": "s1", "date": "2026-09-0%d" % (i + 1),
                "result": "win" if i % 2 else "loss", "myRank": "legend",
                "myPicks": ["c1", "c2"], "enemyPicks": ["c3"],
                "opponent": {"id": "9", "name": "Outro", "rank": "legend"}})
        return con

    def test_grava_atomico_e_poda_herois_que_sairam_do_indice(self):
        con = self._corpus()
        pasta = self.tmp / "s1" / "todas" / "temporada"
        pasta.mkdir(parents=True)
        (pasta / "c_velho.json").write_text("{}", encoding="utf-8")
        (pasta / "notas.txt").write_text("x", encoding="utf-8")
        (pasta / "sub").mkdir()
        (pasta / "sub" / "c_velho.json").write_text("{}", encoding="utf-8")
        vizinha = self.tmp / "s1" / "todas" / "7dias"
        vizinha.mkdir(parents=True)
        (vizinha / "c_velho.json").write_text("{}", encoding="utf-8")

        def proibido(*a, **k):
            raise AssertionError("gravação direta (não atômica) no explorador")

        with patch.object(e7_explorer, "SAIDA", self.tmp), \
                patch.object(Path, "write_text", proibido):
            r = e7_explorer._gerar_recorte(con, "s1", "todas", "temporada", 1)

        self.assertEqual(r["herois"], 3)
        indice = json.loads((pasta / "indice.json").read_text(encoding="utf-8"))
        codigos = {h["codigo"] for h in indice["herois"]}
        self.assertEqual(codigos, {"c1", "c2", "c3"})
        self.assertEqual({p.name for p in pasta.glob("*.json")},
                         {"indice.json", "c1.json", "c2.json", "c3.json"})
        # nada fora dos arquivos de herói daquela pasta foi tocado
        self.assertTrue((pasta / "notas.txt").exists())
        self.assertTrue((pasta / "sub" / "c_velho.json").exists())
        self.assertTrue((vizinha / "c_velho.json").exists())
        self.assertEqual(list(pasta.glob("*.tmp")), [])


# --------------------------------------------------------------------- e7_gg
class _GgTemp(_ComTemp):
    IDENT = {"nick_no": "77", "world_code": "world_global", "nome": "Fulano"}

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


class SincronizacaoSemMentir(_GgTemp):
    def setUp(self):
        super().setUp()
        self.temporada = "pvp_rta_ss99"
        e7_gg._gravar_temporada(self.IDENT, self.temporada,
                                {"1": e7_gg._normalizar(_bruto(1))})
        e7_gg._temporadas_cache.clear()
        self.cache = e7_gg._ler_temporada(self.IDENT, self.temporada)
        self.assertEqual(set(self.cache), {"1"})

    def test_gravacao_recusada_nao_suja_o_cache_nem_marca_sincronizado(self):
        async def chamar(session, metodo, params):
            return {"battle_list": [_bruto(2)]}

        with patch.object(e7_gg, "_chamar", chamar), \
                patch.object(e7_gg, "gravar_json", side_effect=PermissionError("em uso")):
            with self.assertRaises(e7_gg.FalhaAoBuscar):
                _rodar(e7_gg.sincronizar(None, self.IDENT, forcar=True))
        self.assertEqual(set(self.cache), {"1"})
        self.assertEqual(set(e7_gg._ler_temporada(self.IDENT, self.temporada)), {"1"})
        self.assertFalse((self.tmp / "world_global_77" / "_meta.json").exists())
        self.assertFalse(e7_gg._memoria_sync.get("world_global_77"))

    def test_pagina_seguinte_falhando_nao_suja_o_cache(self):
        async def chamar(session, metodo, params):
            if params["current_page"] == 1:
                return {"battle_list": [_bruto(100 + i) for i in range(10)]}
            raise e7_gg.FalhaAoBuscar("HTTP 503")

        with patch.object(e7_gg, "_chamar", chamar):
            with self.assertRaises(e7_gg.FalhaAoBuscar):
                _rodar(e7_gg.sincronizar(None, self.IDENT, forcar=True))
        self.assertEqual(set(self.cache), {"1"})
        self.assertEqual(set(e7_gg._ler_temporada(self.IDENT, self.temporada)), {"1"})

    def test_sucesso_grava_e_atualiza(self):
        async def chamar(session, metodo, params):
            return {"battle_list": [_bruto(2)]}

        with patch.object(e7_gg, "_chamar", chamar):
            novas = _rodar(e7_gg.sincronizar(None, self.IDENT, forcar=True))
        self.assertEqual(novas, 1)
        self.assertEqual(set(e7_gg._ler_temporada(self.IDENT, self.temporada)), {"1", "2"})
        self.assertTrue(e7_gg._memoria_sync.get("world_global_77"))


class AnaliseComApiFora(_GgTemp):
    def test_ttl_vencido_e_api_fora_devolve_o_guardado(self):
        arq = self.tmp / "analise.json"
        guardado = {"c1": {"win_rate": 55}}
        arq.write_text(json.dumps({"legend": {"ts": 0, "dados": guardado}}), encoding="utf-8")

        async def temporadas(session):
            return [{"season_code": "pvp_rta_ss99", "is_now_season": True}]

        async def chamar(session, metodo, params):
            raise e7_gg.FalhaAoBuscar("HTTP 503")

        with patch.object(e7_gg, "ANALISE_FILE", arq), \
                patch.object(e7_gg, "temporadas", temporadas), \
                patch.object(e7_gg, "_chamar", chamar):
            self.assertEqual(_rodar(e7_gg.analise_de_herois(None, "legend")), guardado)


class NicksECachesLimitados(_GgTemp):
    def test_guardar_nick_concorrente_nao_perde_nomes(self):
        ler_original = e7_gg._nicks_salvos

        def ler_devagar():
            dados = ler_original()
            time.sleep(0.02)        # alarga a janela do read-modify-write
            return dados

        with patch.object(e7_gg, "_nicks_salvos", ler_devagar), \
                patch.object(e7_gg, "gravar_json", wraps=e7_gg.gravar_json) as gravar:
            threads = [threading.Thread(target=e7_gg._guardar_nick,
                                        args=(f"Nome{i}", {"nick_no": str(i)}))
                       for i in range(8)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()
        salvos = json.loads((self.tmp / "gg_nicks.json").read_text(encoding="utf-8"))
        self.assertEqual(set(salvos), {f"nome{i}" for i in range(8)})
        self.assertTrue(gravar.called)          # gravação atômica

    def test_cache_de_temporadas_tem_teto_e_poupa_o_jogador_fixo(self):
        fixo = {"nick_no": "1", "world_code": "world_global"}
        e7_gg._gravar_temporada(fixo, "pvp_rta_ss99", {"1": {}})
        for i in range(2, 12):
            e7_gg._gravar_temporada({"nick_no": str(i), "world_code": "world_asia"},
                                    "pvp_rta_ss99", {"1": {}})
        with patch.object(e7_gg, "MAX_TEMPORADAS_EM_MEMORIA", 3):
            e7_gg._temporadas_cache.clear()
            e7_gg._ler_temporada(fixo, "pvp_rta_ss99")
            for i in range(2, 12):
                e7_gg._ler_temporada({"nick_no": str(i), "world_code": "world_asia"},
                                     "pvp_rta_ss99")
        self.assertLessEqual(len(e7_gg._temporadas_cache), 3)
        donos = {Path(k).parent.name for k in e7_gg._temporadas_cache}
        self.assertIn("world_global_1", donos)
        self.assertIn("world_asia_11", donos)

    def test_cache_de_perfil_e_sync_tem_teto(self):
        async def chamar(session, metodo, params):
            return {"nickname": params["nick_no"], "battle_info": {}}

        with patch.object(e7_gg, "_chamar", chamar), \
                patch.object(e7_gg, "MAX_PERFIS_EM_MEMORIA", 3), \
                patch.object(e7_gg, "MAX_JOGADORES_EM_MEMORIA", 1):
            _rodar(e7_gg._perfil(None, {"nick_no": "1", "world_code": "world_global"}, ""))
            for i in range(2, 20):
                ident = {"nick_no": str(i), "world_code": "world_eu"}
                _rodar(e7_gg._perfil(None, ident, ""))
                e7_gg._ultima_sync(f"world_eu_{i}", ident)
        self.assertLessEqual(len(e7_gg._perfil_cache), 3)
        self.assertIn(("world_global", "1", ""), e7_gg._perfil_cache)
        self.assertLessEqual(len(e7_gg._memoria_sync), 4)

    def test_travas_por_jogador_tem_teto(self):
        async def chamar(session, metodo, params):
            return {"battle_list": []}

        with patch.object(e7_gg, "_chamar", chamar), \
                patch.object(e7_gg, "MAX_JOGADORES_EM_MEMORIA", 4):
            for i in range(2, 20):
                _rodar(e7_gg.sincronizar(
                    None, {"nick_no": str(i), "world_code": "world_eu"}, forcar=True))
        self.assertLessEqual(len(e7_gg._locks_jogadores), 4)


# ---------------------------------------------------------- e7_player_search
class _SessaoFora:
    def __init__(self):
        self.chamadas = 0

    def get(self, *a, **k):
        self.chamadas += 1
        raise aiohttp.ClientConnectionError("Stove fora")


class BuscaComStoveFora(_ComTemp):
    MUNDO = "world_global"

    def setUp(self):
        super().setUp()
        velho = (time.time() - e7_player_search.TTL - 10,
                 [{"nome": "Fulano", "nick_no": "1", "world_code": self.MUNDO,
                   "servidor": "Global"}])
        for p in (patch.object(e7_api, "CACHE_DIR", self.tmp),
                  patch.dict(e7_player_search._cache, {self.MUNDO: velho}, clear=True),
                  patch.dict(e7_player_search._locks, clear=True),
                  patch.dict(e7_player_search._falhou_em, clear=True),
                  patch.dict(e7_player_search._tarefas, clear=True),
                  patch.dict(e7_player_search._indices, clear=True)):
            p.start()
            self.addCleanup(p.stop)

    async def _renovacao(self):
        tarefa = e7_player_search._tarefas.get(self.MUNDO)
        if tarefa:
            await asyncio.gather(tarefa, return_exceptions=True)

    def test_depois_de_falhar_serve_o_velho_sem_refazer_a_rede(self):
        """A cópia vencida sai na hora (a renovação corre por trás); depois que
        ela falha, o mundo vira indisponível e a rede não é pedida de novo."""
        sessao = _SessaoFora()
        async def cenario():
            usuarios, antigo = await e7_player_search.catalogo(sessao, self.MUNDO)
            self.assertFalse(antigo)
            self.assertEqual(usuarios[0]["nome"], "Fulano")
            await self._renovacao()
            for _ in range(3):
                usuarios, antigo = await e7_player_search.catalogo(sessao, self.MUNDO)
                self.assertTrue(antigo)
                self.assertEqual(usuarios[0]["nome"], "Fulano")
        _rodar(cenario())
        self.assertEqual(sessao.chamadas, 1)

    def test_passado_o_atraso_tenta_de_novo(self):
        sessao = _SessaoFora()
        async def cenario():
            await e7_player_search.catalogo(sessao, self.MUNDO)
            await self._renovacao()
            e7_player_search._falhou_em[self.MUNDO] -= e7_player_search.ESPERA_APOS_FALHA + 1
            await e7_player_search.catalogo(sessao, self.MUNDO)
            await self._renovacao()
        _rodar(cenario())
        self.assertEqual(sessao.chamadas, 2)


if __name__ == "__main__":
    unittest.main()
