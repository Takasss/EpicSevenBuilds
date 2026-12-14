"""Regressões da revisão de dezembro/2026 nos módulos de dados e coleta:
explorador (e7_explorer), compêndio (e7_codex), notas (e7_patch_notes), PvE
(e7_pve), imagens (e7_image), busca do otimizador (e7_optimizer_search) e a
matriz de GvG (e7_gvg_rta).

Tudo sem rede (sessões falsas) e sem tocar em cache/ ou data/: cada teste usa
pasta temporária ou SQLite em memória."""
import asyncio
import contextlib
import datetime
import io
import json
import os
import random
import sqlite3
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image

from e7 import e7_api
from e7 import e7_codex
from e7 import e7_corpus
from e7 import e7_explorer
from e7 import e7_gvg_rta
from e7 import e7_image
from e7 import e7_optimizer as o
from e7 import e7_optimizer_kernel as nucleo
from e7 import e7_optimizer_search as motor
from e7 import e7_patch_notes as notas
from e7 import e7_pve as pve
from tests.herodata_minimo import usar_se_faltar


def setUpModule():
    # sem cache/herodata.json (cópia nova do repositório), usa a ficha mínima
    usar_se_faltar()


def _rodar(coro):
    return asyncio.run(coro)


def _calado():
    """Os módulos de coleta narram o que fazem com print; no teste é ruído."""
    return contextlib.redirect_stdout(io.StringIO())


class _ComTemp(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def usar(self, *trocas):
        for troca in trocas:
            troca.start()
            self.addCleanup(troca.stop)


def _png(lado=8, cor=(255, 0, 0, 255)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA", (lado, lado), cor).save(buf, "PNG")
    return buf.getvalue()


class _Resposta:
    """Resposta falsa do aiohttp: status, JSON, bytes ou erro ao abrir."""

    def __init__(self, status=200, corpo=None, bruto=b"", erro=None):
        self.status, self.corpo, self.bruto, self.erro = status, corpo, bruto, erro

    async def __aenter__(self):
        if self.erro:
            raise self.erro
        return self

    async def __aexit__(self, *_):
        return False

    async def json(self, content_type=None):
        return self.corpo

    async def read(self):
        return self.bruto


class _Sessao:
    """Sessão falsa: responde pelo fim do endereço; o que não conhece é 404."""

    def __init__(self, rotas):
        self.rotas, self.pedidos = rotas, []

    def get(self, url, **_):
        self.pedidos.append(url)
        for fim, resposta in self.rotas.items():
            if url.endswith(fim):
                return resposta
        return _Resposta(404)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False


# =============================================================== e7_explorer
HEROIS = [f"c{1000 + i}" for i in range(14)]
LIGAS = ["gold", "master", "challenger", "champion", "warlord", "emperor", "legend"]


def _acervo(n=260, semente=7, dias=30):
    """Acervo sintético em memória: duas temporadas, dias repetidos, horários
    empatados, e as linhas gravadas fora da ordem dos dias (como no acervo de
    verdade, onde a ordem de chegada não é a ordem das partidas)."""
    rng = random.Random(semente)
    con = sqlite3.connect(":memory:")
    con.executescript(e7_corpus.ESQUEMA)
    linhas = []
    for i in range(n):
        dia = (datetime.date(2026, 9, 1) + datetime.timedelta(days=rng.randrange(dias))).isoformat()
        hora = f"{rng.randrange(24):02d}:{rng.choice((0, 0, 15, 30)):02d}:00.0"
        picks = rng.sample(HEROIS, 10)
        dono = str(rng.randrange(1, 9))
        partida = {
            "battle_seq": str(i), "season": "s1", "date": dia, "datetime": f"{dia} {hora}",
            "result": rng.choice(("win", "loss")), "myRank": rng.choice(LIGAS),
            "myFirstPick": rng.random() < .5,
            "myFirstPickHero": picks[0], "enemyFirstPickHero": picks[5],
            "myPicks": picks[:5], "enemyPicks": picks[5:],
            "myPrebans": rng.sample(HEROIS, 2), "enemyPrebans": rng.sample(HEROIS, 2),
            "myBan": picks[5], "enemyBan": picks[0],
            "myGear": {picks[0]: {"artifact": "efa01", "gearSets": ["set_speed"], "damage": 10, "slot": 1}},
            "enemyGear": {picks[5]: {"artifact": "efw02", "gearSets": ["set_cri"], "kills": 2}},
            "opening_category": rng.choice(("rta_openingrule_category_1", "rta_openingrule_category_2", "")),
            "combat_readiness": [{"hero": picks[0], "cr": 100, "isMyTeam": True},
                                 {"hero": picks[5], "cr": 80, "isMyTeam": False}],
            "duration": "01:23", "turns": rng.randrange(5, 30),
            "opponent": {"id": str(rng.randrange(20, 28)), "name": f"Adv{rng.randrange(8)}",
                         "rank": rng.choice(LIGAS), "server": rng.choice(("Global", "Asia", ""))},
            "_dono": dono, "_dono_nome": f"Dono{dono}",
            "_dono_mundo": rng.choice(("world_global", "world_eu", "", "")),
        }
        linhas.append((partida["battle_seq"], "s1", dia, e7_corpus.empacotar(partida)))
    # outra temporada, que nunca pode entrar no recorte
    for i in range(20):
        outra = {"battle_seq": f"x{i}", "season": "s0", "date": "2026-09-15", "result": "win",
                 "myRank": "legend", "myPicks": HEROIS[:5], "enemyPicks": HEROIS[5:10],
                 "opponent": {"id": "99", "name": "Fora", "rank": "legend"}}
        linhas.append((outra["battle_seq"], "s0", "2026-09-15", e7_corpus.empacotar(outra)))
    rng.shuffle(linhas)
    con.executemany("INSERT INTO partidas (battle_seq, season, dia, dados) VALUES (?,?,?,?)", linhas)
    con.commit()
    return con


def _varrer_de_antes(con, temporada, desde=""):
    """O `_varrer` como era: a temporada inteira decodificada, e o corte de
    período feito só por quem chama."""
    cursor = con.execute(
        "SELECT dia, dados FROM partidas WHERE season = ? ORDER BY dia", (temporada,))
    for dia, bruto in cursor:
        yield dia, e7_corpus.desempacotar(bruto)


class CorteDePeriodoNoSql(_ComTemp):
    def setUp(self):
        super().setUp()
        self.con = _acervo()
        self.addCleanup(self.con.close)

    def test_devolve_as_mesmas_partidas_na_mesma_ordem(self):
        todas = list(_varrer_de_antes(self.con, "s1"))
        self.assertEqual(list(e7_explorer._varrer(self.con, "s1")), todas)
        for desde in ("2026-09-01", "2026-09-10", "2026-09-24", "2026-09-30", "2026-10-15"):
            with self.subTest(desde=desde):
                esperado = [(d, p) for d, p in todas if d >= desde]
                self.assertEqual(list(e7_explorer._varrer(self.con, "s1", desde)), esperado)
        self.assertEqual(list(e7_explorer._varrer(self.con, "nao_existe", "2026-09-10")), [])

    def test_so_decodifica_o_que_esta_no_periodo(self):
        desde = "2026-09-24"
        no_periodo = self.con.execute(
            "SELECT COUNT(*) FROM partidas WHERE season='s1' AND dia >= ?", (desde,)).fetchone()[0]
        na_temporada = self.con.execute(
            "SELECT COUNT(*) FROM partidas WHERE season='s1'").fetchone()[0]
        self.assertLess(no_periodo, na_temporada)
        with patch.object(e7_corpus, "desempacotar", wraps=e7_corpus.desempacotar) as decodificar:
            pano = e7_explorer._panorama(self.con, "s1", None, desde)
        self.assertEqual(decodificar.call_count, no_periodo)
        self.assertEqual(pano["partidas"], no_periodo)

    def test_consulta_do_periodo_usa_o_indice_e_nao_reordena(self):
        plano = " ".join(str(l[3]) for l in self.con.execute(
            "EXPLAIN QUERY PLAN SELECT dia, dados FROM partidas "
            "WHERE season = ? AND dia >= ? ORDER BY dia", ("s1", "2026-09-10")))
        self.assertIn("idx_partidas_temporada", plano)
        self.assertNotIn("TEMP B-TREE", plano.upper())

    def _gerar_tudo(self, pasta, varrer=None):
        trocas = [patch.object(e7_explorer, "SAIDA", pasta),
                  patch.object(e7_explorer, "LOTE_HEROIS", 4),
                  patch.object(e7_explorer.time, "strftime", return_value="2026-12-12 00:00:00")]
        if varrer is not None:
            trocas.append(patch.object(e7_explorer, "_varrer", varrer))
        with contextlib.ExitStack() as pilha, _calado():
            for troca in trocas:
                pilha.enter_context(troca)
            for filtro in e7_explorer.FILTROS:
                for periodo in e7_explorer.PERIODOS:
                    e7_explorer._gerar_recorte(self.con, "s1", filtro, periodo, 1)
        return {p.relative_to(pasta).as_posix(): p.read_bytes()
                for p in sorted(pasta.rglob("*.json"))}

    def test_arquivos_gerados_sao_identicos_byte_a_byte(self):
        antes = self._gerar_tudo(self.tmp / "antes", _varrer_de_antes)
        depois = self._gerar_tudo(self.tmp / "depois")
        self.assertEqual(sorted(antes), sorted(depois))
        for nome in antes:
            self.assertEqual(antes[nome], depois[nome], nome)
        # o teste só vale se os três períodos geraram arquivo e são diferentes
        self.assertTrue(any("/7dias/" in n for n in antes))
        self.assertTrue(any("/14dias/" in n for n in antes))
        self.assertNotEqual(antes["s1/todas/7dias/indice.json"], antes["s1/todas/temporada/indice.json"])


def _partida_do_heroi(seq, quando, venceu=True, cls=dict):
    return cls({
        "battle_seq": str(seq), "result": "win" if venceu else "loss",
        "datetime": quando, "date": quando[:10],
        "myPicks": ["c1000", "c1", "c2", "c3", "c4"], "enemyPicks": ["c5", "c6", "c7", "c8", "c9"],
        "myFirstPick": seq % 2 == 0,
        "opponent": {"name": "x", "id": "1", "rank": "legend", "server": ""}, "myRank": "legend",
        "combat_readiness": [{"hero": "c1000", "cr": 100, "isMyTeam": True}],
    })


def _acumular(partidas):
    acc = e7_explorer._Acumulador("c1000")
    for p in partidas:
        for lado in e7_explorer._lados(p):
            if "c1000" in lado["picks"]:
                acc.somar(lado, p["datetime"][:10], "_", p)
    return acc


class _PartidaContada(dict):
    """Conta quantas vezes o registro de "partida recente" foi montado: o
    `battle_seq` só é lido ali."""
    montagens = 0

    def get(self, chave, padrao=None):
        if chave == "battle_seq":
            type(self).montagens += 1
        return super().get(chave, padrao)


class RecentesSemMontarOQueNaoEntra(unittest.TestCase):
    def _partidas(self, n=400, semente=3):
        rng = random.Random(semente)
        partidas = []
        for i in range(n):
            # poucos horários distintos: muitos empates, que é onde a ordem de
            # chegada decide quem fica
            quando = (f"2026-09-{rng.randrange(1, 12):02d} {rng.randrange(0, 24, 6):02d}:00:00.0"
                      if rng.random() > .03 else "")
            partidas.append(_partida_do_heroi(i, quando, venceu=rng.random() < .5))
        return partidas

    def test_as_mesmas_partidas_na_mesma_ordem(self):
        for semente in (3, 11, 42):
            with self.subTest(semente=semente):
                partidas = self._partidas(semente=semente)
                real = _acumular(partidas).resultado(1000)
                # referência: sem teto todo registro é montado e guardado, e as
                # RECENTES maiores por (quando, ordem de chegada) são as que valem
                with patch.object(e7_explorer, "RECENTES", 10 ** 9):
                    tudo = _acumular(partidas)
                    referencia = tudo.resultado(1000)
                esperado = [r for _, _, r in sorted(tudo.recentes, reverse=True)][:e7_explorer.RECENTES]
                self.assertEqual(len(esperado), e7_explorer.RECENTES)
                self.assertEqual(real["recentes"], esperado)
                # e o resto do painel não muda por causa do atalho
                real.pop("recentes"); referencia.pop("recentes")
                self.assertEqual(real, referencia)

    def test_partida_velha_demais_nao_tem_o_registro_montado(self):
        n = e7_explorer.RECENTES
        _PartidaContada.montagens = 0
        novas = [_partida_do_heroi(i, f"2026-09-20 {i % 24:02d}:00:00.0", cls=_PartidaContada)
                 for i in range(n)]
        velhas = [_partida_do_heroi(1000 + i, f"2026-08-01 {i % 24:02d}:00:00.0", cls=_PartidaContada)
                  for i in range(150)]
        acc = _acumular(novas + velhas)
        self.assertEqual(_PartidaContada.montagens, n)          # só as que entraram
        self.assertEqual(acc.total, n + 150)                    # mas todas contam na estatística
        # empate com a mais velha guardada entra (a que chegou depois ganha), e
        # uma mais nova também
        mais_velha = min(r["quando"] for r in acc.resultado(1000)["recentes"])
        acc.somar(next(iter(e7_explorer._lados(
            _partida_do_heroi(5000, mais_velha, cls=_PartidaContada)))), mais_velha[:10], "_",
            _partida_do_heroi(5000, mais_velha, cls=_PartidaContada))
        self.assertIn("5000", [r["seq"] for r in acc.resultado(1000)["recentes"]])


class ServidorDoPiloto(unittest.TestCase):
    def _partida(self, seq, dono_mundo="", servidor_adv="Global"):
        return {
            "battle_seq": str(seq), "result": "win", "datetime": f"2026-09-0{seq} 10:00:00.0",
            "myPicks": ["c1000", "c1"], "enemyPicks": ["c1000", "c2"], "myRank": "legend",
            "opponent": {"id": "200", "name": "Rival", "rank": "legend", "server": servidor_adv},
            "_dono": "100", "_dono_nome": "Dono", "_dono_mundo": dono_mundo,
        }

    def test_lado_do_dono_sai_com_o_mundo_arquivado(self):
        meu, outro = e7_explorer._lados(self._partida(1, "world_asia", "Europe"))
        self.assertEqual(meu["servidor"], "Asia")               # o rótulo do e7_gg.MUNDOS
        self.assertEqual(meu["servidor_inimigo"], "Europe")
        self.assertEqual(outro["servidor"], "Europe")
        self.assertEqual(outro["servidor_inimigo"], "Asia")
        # partida arquivada antes de o mundo do dono ser gravado
        meu, outro = e7_explorer._lados(self._partida(2, "", "Europe"))
        self.assertEqual(meu["servidor"], "")
        self.assertEqual(outro["servidor_inimigo"], "")

    def _pilotos(self, partidas):
        acc = e7_explorer._Acumulador("c1000")
        for p in partidas:
            for lado in e7_explorer._lados(p):
                acc.somar(lado, "2026-09-01", "_", p)
        return {p["id"]: p for p in acc.resultado(100)["pilotos"]}

    def test_servidor_conhecido_nao_e_apagado_por_partida_sem_mundo(self):
        # três partidas do registro do Dono: só a primeira traz o mundo dele.
        # Antes a última vista (sem mundo) deixava o servidor em branco.
        pilotos = self._pilotos([self._partida(1, "world_global"), self._partida(2), self._partida(3)])
        self.assertEqual(pilotos["100"]["servidor"], "Global")
        self.assertEqual(pilotos["100"]["nome"], "Dono")
        self.assertEqual(pilotos["200"]["servidor"], "Global")

    def test_servidor_novo_substitui_o_antigo_e_vazio_continua_vazio(self):
        pilotos = self._pilotos([self._partida(1, "world_global"), self._partida(2, "world_eu"),
                                 self._partida(3)])
        self.assertEqual(pilotos["100"]["servidor"], "Europe")
        pilotos = self._pilotos([self._partida(i, "", "") for i in (1, 2, 3)])
        self.assertEqual(pilotos["100"]["servidor"], "")
        self.assertEqual(pilotos["200"]["servidor"], "")


# ================================================================= e7_codex
class LancamentosComUmaFonteFora(_ComTemp):
    ANTERIOR = {"itens": {"c0001": {"nome": "Velho"}},
                "artefatos": {"efa34": {"id": "art0247", "arte": "a.png", "nome": "Flame Dragon's Jewel"}},
                "ts": 1}
    UNIDADES = [{"kind": "unit", "base_id": "c1191", "hero_name": "Mei Lin", "released": "2026-10-08"}]
    ARTEFATOS = [{"id": "art0300", "name": "Novo Artefato", "rarity": 5, "role": "mage",
                  "art_full": "assets/novo.png"}]

    def setUp(self):
        super().setUp()
        self.arquivo = self.tmp / "lancamentos.json"
        self.usar(patch.object(e7_codex, "ARQ_LANCAMENTOS", self.arquivo),
                  patch.object(e7_codex, "PASTA", self.tmp),
                  patch.object(e7_codex, "_codigo_oficial_de_artefato_por_nome",
                               return_value={"Novo Artefato": "efm40",
                                             "Flame Dragon's Jewel": "efa34"}))

    def _espelhar(self, artefatos, com_anterior=True):
        if com_anterior:
            self.arquivo.write_text(json.dumps(self.ANTERIOR), encoding="utf-8")
        sessao = _Sessao({"/data/units.json": _Resposta(200, self.UNIDADES),
                          "/data/artifacts.json": artefatos})
        with _calado():
            _rodar(e7_codex._espelhar_lancamentos(sessao))
        return json.loads(self.arquivo.read_text(encoding="utf-8")) if self.arquivo.exists() else None

    def test_artefatos_fora_mantem_a_secao_anterior(self):
        for nome, resposta in (("http 500", _Resposta(500)),
                               ("rede", _Resposta(erro=OSError("sem rede"))),
                               ("lista vazia", _Resposta(200, [])),
                               ("nao e lista", _Resposta(200, {"erro": "x"}))):
            with self.subTest(falha=nome):
                gravado = self._espelhar(resposta)
                self.assertEqual(gravado["artefatos"], self.ANTERIOR["artefatos"])
                self.assertEqual(set(gravado["itens"]), {"c1191"})      # os heróis são os novos

    def test_as_duas_fontes_no_ar_gravam_os_artefatos_novos(self):
        gravado = self._espelhar(_Resposta(200, self.ARTEFATOS))
        self.assertEqual(set(gravado["artefatos"]), {"efm40"})
        self.assertEqual(gravado["artefatos"]["efm40"]["arte"], "assets/novo.png")

    def test_sem_arquivo_anterior_a_falha_grava_vazio_como_antes(self):
        gravado = self._espelhar(_Resposta(500), com_anterior=False)
        self.assertEqual(gravado["artefatos"], {})
        self.assertEqual(set(gravado["itens"]), {"c1191"})


class DownloadDeImagemDoCompendio(_ComTemp):
    def test_baixar_bruto_so_grava_imagem_de_verdade(self):
        destino = self.tmp / "portrait_c1_su.png"
        url = "https://x/face_c1_su.png"
        for nome, resposta in (("pagina de erro", _Resposta(200, bruto=b"<html>limite</html>")),
                               ("download cortado", _Resposta(200, bruto=_png()[:30])),
                               ("vazio", _Resposta(200, bruto=b"")),
                               ("http 503", _Resposta(503)),
                               ("rede", _Resposta(erro=OSError("caiu")))):
            with self.subTest(caso=nome):
                estado = _rodar(e7_codex._baixar_bruto(_Sessao({url: resposta}), url, destino))
                self.assertEqual(estado, "erro")
                self.assertEqual(list(self.tmp.iterdir()), [])          # nem arquivo, nem .tmp

    def test_baixar_bruto_grava_os_bytes_como_vieram_e_depois_pula(self):
        destino = self.tmp / "portrait_c1_su.png"
        url = "https://x/face_c1_su.png"
        png = _png(16)
        sessao = _Sessao({url: _Resposta(200, bruto=png)})
        with patch.object(e7_image, "_gravar_bytes", wraps=e7_image._gravar_bytes) as gravar:
            self.assertEqual(_rodar(e7_codex._baixar_bruto(sessao, url, destino)), "ok")
        gravar.assert_called_once()                                     # troca atômica, não write_bytes
        self.assertEqual(destino.read_bytes(), png)
        self.assertEqual([p.name for p in self.tmp.iterdir()], [destino.name])
        self.assertEqual(_rodar(e7_codex._baixar_bruto(sessao, url, destino)), "tinha")
        self.assertEqual(len(sessao.pedidos), 1)

    def test_arquivo_cortado_no_disco_e_baixado_de_novo(self):
        url = "https://x/face_c1_su.png"
        png = _png(16)
        for nome in ("portrait_c1_su.png", "skill_c1_1.webp"):
            with self.subTest(arquivo=nome):
                destino = self.tmp / nome
                destino.write_bytes(png[: len(png) // 2])               # queda no meio de uma gravação antiga
                self.assertFalse(e7_codex._ja_tem(destino))
                baixar = e7_codex._baixar_bruto if nome.endswith(".png") else e7_codex._baixar_webp
                sessao = _Sessao({url: _Resposta(200, bruto=png)})
                self.assertEqual(_rodar(baixar(sessao, url, destino)), "ok")
                self.assertTrue(e7_codex._ja_tem(destino))
                self.assertEqual(_rodar(baixar(sessao, url, destino)), "tinha")
                self.assertEqual(len(sessao.pedidos), 1)
                destino.unlink()
        self.assertEqual(list(self.tmp.iterdir()), [], "nenhum .tmp esquecido")

    def test_regra_da_lista_sem_imagem(self):
        regra = e7_codex._sem_imagem_da_passada
        # 404 de hoje entra; erro de rede fica como estava; o resto sai
        self.assertEqual(regra({"a", "b", "c"}, {"d"}, {"b", "x"}), {"d", "b"})
        self.assertEqual(regra(set(), set(), {"x"}), set())
        self.assertEqual(regra(["a"], [], []), set())


class IconesDeArtefatoSemCarta(_ComTemp):
    def setUp(self):
        super().setUp()
        self.registro = self.tmp / "sem_imagem.json"
        self.usar(patch.object(e7_codex, "ARQ_SEM_IMAGEM", self.registro),
                  patch.object(e7_codex, "PASTA", self.tmp))
        e7_codex._lido.cache_clear()
        self.addCleanup(e7_codex._lido.cache_clear)

    @staticmethod
    def _urls(cod):
        return (e7_api.ARTIFACT_ICON_TEMPLATE.format(code=cod),
                e7_image.ARTIFACT_ICON_MIRROR.format(code=cod))

    def _rodar_com(self, respostas, anteriores=()):
        """`respostas`: código -> (resposta da Smilegate, resposta do espelho)."""
        self.registro.write_text(json.dumps({"skills": ["c1001_1"], "artefatos": list(anteriores),
                                             "ts": 1}), encoding="utf-8")
        rotas = {}
        for cod, (oficial, espelho) in respostas.items():
            rotas[self._urls(cod)[0]], rotas[self._urls(cod)[1]] = oficial, espelho
        sessao = _Sessao(rotas)
        alvos = [(cod, self.tmp / f"artifact_{cod}_ico.png") for cod in respostas]
        with patch.object(e7_codex.aiohttp, "ClientSession", lambda *a, **k: sessao), _calado():
            _rodar(e7_codex._icones_de_artefato(alvos))
        return json.loads(self.registro.read_text(encoding="utf-8"))

    def test_so_o_nao_existe_das_duas_fontes_vira_sem_imagem(self):
        rede = _Resposta(erro=OSError("sem rede"))
        gravado = self._rodar_com({
            "semimg": (_Resposta(403), _Resposta(404)),             # não existe em lugar nenhum
            "rede": (rede, rede),                                   # não deu para saber
            "rede_ant": (rede, rede),                               # idem, mas já estava na lista
            "html": (_Resposta(200, bruto=b"<html>erro</html>"), _Resposta(404)),
            "e500": (_Resposta(403), _Resposta(500)),
            "bloq": (_Resposta(403), _Resposta(403)),               # 403 do espelho é bloqueio
            "veio": (_Resposta(403), _Resposta(200, bruto=_png())),
            "voltou": (_Resposta(200, bruto=_png()), _Resposta(404)),
        }, anteriores=["rede_ant", "voltou", "sumiu_do_catalogo"])
        self.assertEqual(gravado["artefatos"], ["rede_ant", "semimg"])
        self.assertEqual(gravado["skills"], ["c1001_1"])            # a outra chave do arquivo fica
        # só imagem de verdade foi para o disco, sem temporário esquecido
        self.assertEqual(sorted(p.name for p in self.tmp.iterdir()),
                         ["artifact_veio_ico.png", "artifact_voltou_ico.png", "sem_imagem.json"])
        self.assertTrue(e7_image.imagem_valida((self.tmp / "artifact_veio_ico.png").read_bytes()))


# idade (em segundos) de um arquivo que já está "em repouso" para a folga
PARADO = e7_codex.REPOUSO_DO_CARIMBO * 10


class CarimboComFolga(_ComTemp):
    def setUp(self):
        super().setUp()
        self.arq = self.tmp / "traducoes.json"
        self.usar(patch.object(e7_codex, "ARQ_TRADUCOES", self.arq),
                  patch.object(e7_codex, "TRADUCOES_DO_SITE", ()),
                  patch.object(e7_codex, "ARQ_STOVE_PT", self.tmp / "stove_pt.json"),
                  patch.object(e7_codex, "PASTA", self.tmp))
        self._limpar()
        self.addCleanup(self._limpar)

    @staticmethod
    def _limpar():
        e7_codex._esquecer_carimbos()
        e7_codex._traducoes_combinadas.cache_clear()
        e7_codex._lido.cache_clear()

    def _escrever(self, traducao, idade=0.0):
        self.arq.write_text(json.dumps({"Hello": traducao}), encoding="utf-8")
        quando = time.time() - idade
        os.utime(self.arq, (quando, quando))

    def test_arquivo_recem_mexido_e_conferido_a_cada_chamada(self):
        # quem acabou de gravar lê em seguida e espera ver o que gravou (é o
        # que o test_timeline_localization faz): a folga só vale em repouso
        self._escrever("Olá")
        with patch.object(e7_codex, "FOLGA_DO_CARIMBO", 3600):
            self.assertEqual(e7_codex.pt("Hello"), "Olá")
            self._escrever("Oi", idade=-2)
            self.assertEqual(e7_codex.pt("Hello"), "Oi")
            self.assertEqual(e7_codex.traducao_propria("Hello"), "Oi")

    def test_pt_nao_confere_o_disco_a_cada_chamada(self):
        self._escrever("Olá", idade=PARADO)
        with patch.object(e7_codex, "FOLGA_DO_CARIMBO", 3600), \
                patch.object(e7_codex, "_mtime", wraps=e7_codex._mtime) as conferir:
            for _ in range(300):
                self.assertEqual(e7_codex.pt("Hello"), "Olá")
                self.assertEqual(e7_codex.traducao_propria("Hello"), "Olá")
            self.assertEqual(e7_codex.pt("Sem tradução"), "Sem tradução")
        # um `stat` por arquivo de tradução (aqui são dois), não um por chamada
        self.assertEqual(conferir.call_count, 2)

    def test_arquivo_trocado_aparece_depois_da_folga(self):
        relogio = [100.0]
        falso = SimpleNamespace(monotonic=lambda: relogio[0], time=time.time)
        self._escrever("Olá", idade=PARADO)
        with patch.object(e7_codex, "time", falso), patch.object(e7_codex, "FOLGA_DO_CARIMBO", 1.0):
            self.assertEqual(e7_codex.pt("Hello"), "Olá")
            self._escrever("Oi")
            relogio[0] = 100.5
            self.assertEqual(e7_codex.pt("Hello"), "Olá")       # dentro da folga: ainda o antigo
            relogio[0] = 101.1
            self.assertEqual(e7_codex.pt("Hello"), "Oi")        # passou um segundo: relido
            self.assertEqual(e7_codex.traducao_propria("Hello"), "Oi")

    def test_esquecer_ou_zerar_a_folga_recarrega_na_hora(self):
        self._escrever("Olá", idade=PARADO)
        with patch.object(e7_codex, "FOLGA_DO_CARIMBO", 3600):
            self.assertEqual(e7_codex.pt("Hello"), "Olá")
            self._escrever("Oi", idade=PARADO / 2)
            self.assertEqual(e7_codex.pt("Hello"), "Olá")
            e7_codex._esquecer_carimbos(self.arq)
            self.assertEqual(e7_codex.pt("Hello"), "Oi")
            self._escrever("Opa")
            with patch.object(e7_codex, "FOLGA_DO_CARIMBO", 0):
                self.assertEqual(e7_codex.pt("Hello"), "Opa")

    def test_o_que_o_proprio_modulo_grava_aparece_na_leitura_seguinte(self):
        self._escrever("Olá", idade=PARADO)
        with patch.object(e7_codex, "FOLGA_DO_CARIMBO", 3600):
            self.assertEqual(e7_codex.pt("Hello"), "Olá")
            e7_codex._gravar(self.arq, {"Hello": "Salve"})
            self.assertEqual(e7_codex.pt("Hello"), "Salve")

    def test_mtime_exato_continua_exato(self):
        self._escrever("Olá", idade=PARADO)
        with patch.object(e7_codex, "FOLGA_DO_CARIMBO", 3600):
            antes = e7_codex._mtime_recente(self.arq)
            self._escrever("Oi")
            self.assertEqual(e7_codex._mtime_recente(self.arq), antes)
            self.assertNotEqual(e7_codex._mtime(self.arq), antes)
            self.assertEqual(e7_codex._mtime_recente(self.tmp / "nao_existe.json"), 0.0)


# ============================================================ e7_patch_notes
# guardado antes de o setUp trocar a função pelo substituto
_TRADUZIR_HTML_DE_VERDADE = notas.traduzir_html


class _NotasTemp(_ComTemp):
    def setUp(self):
        super().setUp()
        self.buscas = []            # ids pedidos à Stove
        self.quadro = notas.QUADRO
        self.conteudo = "<p>Hello Heirs, this is the weekly update.</p>"
        self.tradutor_no_ar = True

        async def pegar(_sessao, _caminho, params):
            self.buscas.append(params["article_id"])
            await asyncio.sleep(0)
            return {"board_seq": self.quadro, "content": self.conteudo, "title": "Weekly Update"}

        async def traduzir_html(_sessao, html):
            if not self.tradutor_no_ar:
                return html, False
            return html.replace("Hello Heirs", "Olá, Herdeiros"), True

        async def traduzir_titulos(_sessao, titulos):
            return list(titulos)

        self.usar(patch.object(notas, "CACHE_DIR", self.tmp),
                  patch.object(notas, "_pegar", pegar),
                  patch.object(notas, "traduzir_html", traduzir_html),
                  patch.object(notas, "traduzir_titulos", traduzir_titulos),
                  patch.dict(notas._travas, clear=True),
                  patch.dict(notas._recusados, clear=True),
                  patch.dict(os.environ, {"EPIC7_TRADUTOR": "google"}))

    def _envelhecer(self, article_id, segundos):
        caminho = self.tmp / notas._nome_artigo(article_id)
        guardado = json.loads(caminho.read_text(encoding="utf-8"))
        guardado["ts"] -= segundos
        caminho.write_text(json.dumps(guardado), encoding="utf-8")


class NotaSemTraducaoNaoFicaDozeHoras(_NotasTemp):
    def test_falha_do_tradutor_vale_poucos_minutos(self):
        self.tradutor_no_ar = False
        dados = _rodar(notas.artigo(None, 7))
        self.assertFalse(dados["traduzido"])
        self.assertTrue(dados["traducao_pendente"])
        # logo em seguida a cópia em inglês serve (não martela a Stove)...
        self.assertEqual(_rodar(notas.artigo(None, 7))["idioma"], "en")
        self.assertEqual(self.buscas, [7])
        # ...mas vencido o prazo curto ela é refeita, bem antes das 12 h
        self._envelhecer(7, notas.TTL_SEM_TRADUCAO + 1)
        self.assertLess(notas.TTL_SEM_TRADUCAO * 10, notas.TTL_ARTIGO)
        self.tradutor_no_ar = True
        dados = _rodar(notas.artigo(None, 7))
        self.assertEqual(self.buscas, [7, 7])
        self.assertTrue(dados["traduzido"])
        self.assertNotIn("traducao_pendente", dados)
        self.assertIn("Olá, Herdeiros", dados["conteudo"])
        # a tradução boa volta a valer o TTL normal
        self._envelhecer(7, notas.TTL_SEM_TRADUCAO + 1)
        _rodar(notas.artigo(None, 7))
        self.assertEqual(self.buscas, [7, 7])

    def test_sem_tradutor_ou_sem_texto_nao_e_falha(self):
        self.tradutor_no_ar = False
        with patch.dict(os.environ, {"EPIC7_TRADUTOR": "nenhum"}):
            dados = _rodar(notas.artigo(None, 8))
            self.assertNotIn("traducao_pendente", dados)
            self._envelhecer(8, notas.TTL_SEM_TRADUCAO + 1)
            _rodar(notas.artigo(None, 8))
            self.assertEqual(self.buscas, [8])
        self.conteudo = '<p><img src="https://x/y.png"></p><p>12/12</p>'       # nada a traduzir
        dados = _rodar(notas.artigo(None, 9))
        self.assertNotIn("traducao_pendente", dados)

    def test_falha_de_verdade_do_traduzir_html_e_reconhecida(self):
        # agora com o `traduzir_html` real: o tradutor levanta erro no meio
        async def sem_nomes(_sessao):
            return []

        async def tradutor_fora(_sessao, _textos):
            raise notas.FalhaAoBuscar("google HTTP 429")

        with patch.object(notas, "traduzir_html", _TRADUZIR_HTML_DE_VERDADE), \
                patch.object(notas, "_nomes_do_jogo", sem_nomes), \
                patch.object(notas, "_traduzir_lembrando", tradutor_fora):
            dados = _rodar(notas.artigo(None, 10))
        self.assertFalse(dados["traduzido"])
        self.assertEqual(dados["conteudo"], dados["conteudo_original"])
        self.assertTrue(dados["traducao_pendente"])

    def test_conferencia_agendada_refaz_a_nota_que_ficou_em_ingles(self):
        async def listar(_sessao, pagina=1, forcar=False):
            return {"total": 3, "itens": [{"id": 11, "titulo": "A"}, {"id": 12, "titulo": "B"},
                                          {"id": 13, "titulo": "C"}]}

        _rodar(notas.artigo(None, 11))                      # pronta e traduzida
        self.tradutor_no_ar = False
        _rodar(notas.artigo(None, 12))                      # ficou em inglês
        self._envelhecer(12, notas.TTL_SEM_TRADUCAO + 1)
        self.tradutor_no_ar = True
        self.buscas.clear()
        with patch.object(notas, "listar", listar):
            resultado = _rodar(notas.verificar(None))
        self.assertEqual(self.buscas, [12, 13])             # a 11 já estava pronta
        self.assertEqual([i["id"] for i in resultado["novidades"]], [13])     # a 12 não é "nova"
        self.assertFalse(notas._traducao_pendente(notas._nome_artigo(12)))


class TravasERecusasDasNotas(_NotasTemp):
    def test_trava_some_depois_do_uso(self):
        vistos = []
        original = notas._pegar

        async def pegar(sessao, caminho, params):
            vistos.append(dict(notas._travas))              # em uso: a entrada existe
            await asyncio.sleep(0.01)
            return await original(sessao, caminho, params)

        async def cenario():
            with patch.object(notas, "_pegar", pegar):
                return await asyncio.gather(notas.artigo(None, 5), notas.artigo(None, 5),
                                            notas.artigo(None, 6))

        a, b, c = _rodar(cenario())
        self.assertEqual(a, b)
        self.assertEqual(sorted(self.buscas), [5, 6])       # dois pedidos da 5, uma busca só
        self.assertTrue(all(vistos) and 5 in vistos[0])
        self.assertEqual(notas._travas, {})
        for article_id in range(100, 140):
            _rodar(notas.artigo(None, article_id))
        self.assertEqual(notas._travas, {})

    def test_trava_some_tambem_quando_a_busca_falha(self):
        async def fora(*_a, **_k):
            raise notas.FalhaAoBuscar("HTTP 500")

        with patch.object(notas, "_pegar", fora):
            with self.assertRaises(notas.FalhaAoBuscar):
                _rodar(notas.artigo(None, 5))
        self.assertEqual(notas._travas, {})
        self.assertEqual(len(notas._recusados), 0)          # falha de rede não é recusa

    def test_id_de_outro_quadro_e_lembrado_por_pouco_tempo(self):
        self.quadro = 12345
        for _ in range(3):
            with self.assertRaises(notas.ForaDosQuadros):
                _rodar(notas.artigo(None, 999))
        self.assertEqual(self.buscas, [999])                # só a primeira foi à Stove
        self.assertEqual(notas._travas, {})
        self.assertEqual(list(self.tmp.iterdir()), [])
        # vencida a lembrança, confere de novo; e o dono (forcar) confere sempre
        with patch.object(notas, "TTL_RECUSADO", 0):
            with self.assertRaises(notas.ForaDosQuadros):
                _rodar(notas.artigo(None, 999))
        self.assertEqual(self.buscas, [999, 999])
        self.quadro = notas.QUADRO_DEV
        dados = _rodar(notas.artigo(None, 999, forcar=True))
        self.assertEqual(dados["id"], 999)
        self.assertNotIn(999, notas._recusados)

    def test_lembranca_de_recusados_tem_teto(self):
        for article_id in range(notas.MAX_RECUSADOS + 60):
            notas._lembrar_recusa(article_id)
        self.assertEqual(len(notas._recusados), notas.MAX_RECUSADOS)
        self.assertFalse(notas._foi_recusado(0))            # os mais antigos saíram
        self.assertTrue(notas._foi_recusado(notas.MAX_RECUSADOS + 59))


class GravacaoAtomicaDasNotas(_ComTemp):
    def setUp(self):
        super().setUp()
        self.usar(patch.object(notas, "CACHE_DIR", self.tmp))

    def test_gravar_usa_temporario_unico_e_nao_deixa_resto(self):
        with patch.object(notas, "gravar_json", wraps=notas.gravar_json) as gravar:
            notas._gravar("artigo_1_google_v0.json", {"titulo": "Atualização"})
        gravar.assert_called_once()
        self.assertEqual([p.name for p in self.tmp.iterdir()], ["artigo_1_google_v0.json"])
        dados, idade = notas._ler("artigo_1_google_v0.json", 60)
        self.assertEqual(dados, {"titulo": "Atualização"})
        self.assertIsNotNone(idade)

    def test_gravacoes_simultaneas_do_mesmo_arquivo_nao_se_atropelam(self):
        erros = []

        def gravar(n):
            try:
                for i in range(40):
                    notas._gravar("lista.json", {"quem": n, "volta": i, "texto": "ção" * 200})
            except Exception as e:        # o _gravar não pode levantar
                erros.append(e)

        threads = [threading.Thread(target=gravar, args=(n,)) for n in range(4)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(erros, [])
        self.assertEqual([p.name for p in self.tmp.iterdir()], ["lista.json"])
        guardado = json.loads((self.tmp / "lista.json").read_text(encoding="utf-8"))
        self.assertEqual(guardado["dados"]["texto"], "ção" * 200)

    def test_memoria_de_traducao_tambem(self):
        arquivo = self.tmp / "traducoes.json"
        with patch.object(notas, "ARQUIVO_MEMORIA", arquivo), \
                patch.object(notas, "_memoria", {"google": {"Hello": "Olá"}}):
            notas._gravar_memoria()
        self.assertEqual([p.name for p in self.tmp.iterdir()], ["traducoes.json"])
        self.assertEqual(json.loads(arquivo.read_text(encoding="utf-8")), {"google": {"Hello": "Olá"}})


# ==================================================================== e7_pve
class CarimboDoPve(_ComTemp):
    def test_wal_vazio_nao_muda_o_carimbo(self):
        banco = self.tmp / "pve.sqlite3"
        wal = Path(str(banco) + "-wal")
        self.assertIsNone(pve._carimbo(banco))
        banco.write_bytes(b"x" * 100)
        sem_wal = pve._carimbo(banco)
        self.assertEqual(sem_wal[1], None)
        wal.write_bytes(b"")
        self.assertEqual(pve._carimbo(banco), sem_wal)
        os.utime(wal, (time.time() + 30,) * 2)              # recriado: outro horário, ainda vazio
        self.assertEqual(pve._carimbo(banco), sem_wal)
        # com gravação pendente no -wal o carimbo muda, e muda de novo a cada uma
        wal.write_bytes(b"y" * 10)
        com_dado = pve._carimbo(banco)
        self.assertNotEqual(com_dado, sem_wal)
        wal.write_bytes(b"y" * 20)
        self.assertNotEqual(pve._carimbo(banco), com_dado)

    def test_leitor_aberto_nao_derruba_o_cache_do_catalogo(self):
        banco = self.tmp / "pve.sqlite3"
        pve._catalog.cache_clear()
        self.addCleanup(pve._catalog.cache_clear)
        with pve.connection(banco):
            pass
        primeiro = pve.catalog(path=banco)
        # outra conexão aberta (a coleta, outra thread do painel) faz o SQLite
        # criar o -wal vazio; antes isso trocava a chave e o catálogo era relido
        segura = sqlite3.connect(banco)
        self.addCleanup(segura.close)
        segura.execute("SELECT count(*) FROM snapshots").fetchone()
        antes = pve._catalog.cache_info()
        self.assertIs(pve.catalog(path=banco), primeiro)
        segura.close()
        self.assertIs(pve.catalog(path=banco), primeiro)
        depois = pve._catalog.cache_info()
        self.assertEqual(depois.misses, antes.misses)
        self.assertEqual(depois.hits, antes.hits + 2)


# ================================================================== e7_image
def _icone_ruidoso(semente, lado=64) -> bytes:
    rng = random.Random(semente)
    imagem = Image.frombytes("RGBA", (lado, lado), bytes(rng.randrange(256) for _ in range(lado * lado * 4)))
    buf = io.BytesIO()
    imagem.save(buf, "PNG")
    return buf.getvalue()


class CacheDeIconesComTeto(_ComTemp):
    LADO = 64
    UM = LADO * LADO * 4                # bytes de um ícone decodificado

    def setUp(self):
        super().setUp()
        self.usar(patch.object(e7_image, "ASSET_CACHE_DIR", self.tmp),
                  patch.object(e7_image, "_ASSET_CACHE_SET", None),
                  patch.object(e7_image, "IMAGE_CACHE_MAX_BYTES", 3 * self.UM),
                  patch.dict(e7_image._image_cache, clear=True),
                  patch.dict(e7_image._resized_cache, clear=True))
        for i in range(5):
            (self.tmp / f"k{i}.png").write_bytes(_icone_ruidoso(i, self.LADO))

    def _carregar(self, i):
        # sessão None: o arquivo está em disco, não pode haver download
        with _calado():
            return _rodar(e7_image._cached_image(None, f"http://x/k{i}.png", f"k{i}.png"))

    def test_teto_em_bytes_tira_os_menos_usados(self):
        for i in range(5):
            self.assertIsNotNone(self._carregar(i))
        self.assertEqual(list(e7_image._image_cache), ["k2.png", "k3.png", "k4.png"])
        total = sum(e7_image._bytes_decodificados(i) for i in e7_image._image_cache.values())
        self.assertLessEqual(total, e7_image.IMAGE_CACHE_MAX_BYTES)

    def test_o_usado_ha_pouco_fica(self):
        for i in (0, 1, 2):
            self._carregar(i)
        primeiro = self._carregar(0)                    # usado de novo: vai para o fim da fila
        self._carregar(3)
        self.assertEqual(list(e7_image._image_cache), ["k2.png", "k0.png", "k3.png"])
        self.assertIs(self._carregar(0), primeiro)      # e continua sendo o mesmo objeto

    def test_icone_maior_que_o_teto_ainda_e_devolvido(self):
        with patch.object(e7_image, "IMAGE_CACHE_MAX_BYTES", 10):
            self.assertIsNotNone(self._carregar(0))
            self.assertIsNotNone(self._carregar(1))
            self.assertEqual(list(e7_image._image_cache), ["k1.png"])

    def test_card_sai_igual_com_o_icone_que_saiu_e_voltou(self):
        def colar(icone, tamanho):
            tela = Image.new("RGBA", (100, 100), e7_image.BG_COLOR)
            e7_image._paste_icon(tela, icone, (5, 5), tamanho)
            return tela.tobytes()

        original = self._carregar(0)
        self.assertEqual(original.size, (self.LADO, self.LADO))     # guardado no tamanho original
        referencia = {}
        for tamanho in (22, 30, 72):
            direto = Image.open(self.tmp / "k0.png").convert("RGBA").resize((tamanho, tamanho), Image.LANCZOS)
            tela = Image.new("RGBA", (100, 100), e7_image.BG_COLOR)
            tela.paste(direto, (5, 5), direto)
            referencia[tamanho] = tela.tobytes()
            self.assertEqual(colar(original, tamanho), referencia[tamanho])
        for i in (1, 2, 3, 4):                                       # empurra o k0 para fora
            self._carregar(i)
        self.assertNotIn("k0.png", e7_image._image_cache)
        e7_image._resized_cache.clear()                              # pior caso: refaz do zero
        de_volta = self._carregar(0)
        self.assertIsNot(de_volta, original)
        self.assertEqual(de_volta.size, original.size)
        self.assertEqual(de_volta.tobytes(), original.tobytes())
        self.assertEqual(de_volta.cache_key, "k0.png")
        for tamanho in (22, 30, 72):
            self.assertEqual(colar(de_volta, tamanho), referencia[tamanho])


# ======================================================= e7_optimizer_search
def _inventario(semente=9, n=6):
    rng = random.Random(semente)
    itens = []
    main = {'Weapon': ('att', 525), 'Helm': ('max_hp', 2835), 'Armor': ('def', 310),
            'Necklace': ('cri_dmg', 70), 'Ring': ('att_rate', 65), 'Boot': ('speed', 45)}
    for slot in o.SLOTS:
        for i in range(n):
            tipo, valor = main[slot]
            itens.append(dict(
                id=f'{slot}-{i}', slot=slot,
                set=rng.choice(['set_speed', 'set_max_hp', 'set_torrent', 'set_cri']),
                level=90, enhance=15, main_stat=dict(type=tipo, value=valor), substats=[
                    dict(type='speed', value=rng.randrange(3, 20)),
                    dict(type='att_rate', value=rng.randrange(3, 30)),
                    dict(type='max_hp_rate', value=rng.randrange(3, 30)),
                    dict(type='cri', value=rng.randrange(3, 20))]))
    return itens


class BuscaNormalizaUmaVez(unittest.TestCase):
    def _filtro_que_poda(self, itens):
        melhor = motor.search('Ran', itens, ordenar_por='spd', max_results=1)['builds'][0]['stats']['spd']
        # a dois pontos do máximo possível: várias peças lentas não cabem mais
        return {'spd': {'min': melhor - 2}}

    def test_vetor_de_cada_peca_e_calculado_uma_vez_so(self):
        itens = _inventario()
        filtros = self._filtro_que_poda(itens)
        # no motor NumPy a conta é exata: uma vez por peça elegível, mais as
        # seis de cada build que sai na resposta (calculate_build_stats)
        with patch.object(nucleo, 'disponivel', return_value=False), \
                patch.object(o, 'acumular_peca', wraps=o.acumular_peca) as acumular:
            r = motor.search('Ran', itens, filtros=filtros, ordenar_por='dmg', max_results=3)
        self.assertGreater(r['busca']['descartes']['fora_dos_limites'], 0)     # houve poda, e mais de uma volta
        self.assertTrue(r['builds'])
        elegiveis = sum(r['busca']['antes_da_poda'].values())
        self.assertEqual(elegiveis, len(itens))
        self.assertEqual(acumular.call_count, elegiveis + 6 * len(r['builds']))

    def test_inventario_nao_e_normalizado_tres_vezes(self):
        itens = _inventario()
        for i, slot in enumerate(o.SLOTS):
            itens[i * 6]['equipadoPor'] = 'Ran'                 # a build atual do herói
        with patch.object(o, 'normalize_gear_item', wraps=o.normalize_gear_item) as normalizar:
            r = motor.search('Ran', itens, max_results=3)
        self.assertIsNotNone(r['build_atual'])
        # uma vez no laço da busca, uma na montagem dos pools (e7_optimizer) e
        # só as seis da build atual — antes eram três passadas inteiras
        self.assertEqual(normalizar.call_count, 2 * len(itens) + 6)

    def test_build_atual_igual_a_do_inventario_inteiro(self):
        base = o.get_hero_base_stats('Ran')
        bonus = {'atk': 100, 'hp_pct': 12, 'spd': 2}
        # por dono, com o nome escrito de vários jeitos e peças de outro herói no meio
        itens = _inventario(21, 5)
        for i, (slot, dono) in enumerate(zip(o.SLOTS, ('Ran', 'ran', ' RAN ', 'Ran', 'rAN', 'Ran'))):
            itens[i * 5 + 2]['equipadoPor'] = dono
            itens[i * 5 + 3]['equipadoPor'] = 'Outro'
            itens[i * 5 + 4]['equippedByName'] = 'Achates'
        random.Random(1).shuffle(itens)
        r = motor.search('Ran', itens, heroi_bonus=bonus, max_results=2)
        self.assertIsNotNone(r['build_atual'])
        self.assertEqual(r['build_atual'], o.build_equipada(base, itens, None, bonus))
        # por id (pecas_atuais), com o dono apontando para outras peças
        ids = [f'{slot}-0' for slot in o.SLOTS]
        r = motor.search('Ran', itens, pecas_atuais=ids, heroi_bonus=bonus, max_results=2)
        self.assertEqual([p['id'] for p in r['build_atual']['items']], ids)
        self.assertEqual(r['build_atual'], o.build_equipada(base, itens, ids, bonus))
        # build incompleta continua sem linha de comparação
        r = motor.search('Ran', itens, pecas_atuais=ids[:4], max_results=2)
        self.assertIsNone(r['build_atual'])
        self.assertIsNone(o.build_equipada(base, itens, ids[:4]))
        # peça sem id (vira "item-N" só dentro da busca) e peça inválida
        sem_id = [dict(i) for i in _inventario(21, 3)]
        del sem_id[0]['id']
        sem_id[1]['substats'] = [dict(type='speed', value=None)]
        for pecas in (None, ['item-0', 'Helm-0', 'Armor-0', 'Necklace-0', 'Ring-0', 'Boot-0']):
            r = motor.search('Ran', sem_id, pecas_atuais=pecas, max_results=2)
            self.assertEqual(r['build_atual'], o.build_equipada(base, sem_id, pecas))

    def test_resultado_igual_ao_da_enumeracao_completa_com_poda(self):
        # o mesmo oráculo do test_optimizer, mas com filtro que faz a poda
        # iterativa rodar (é ela que agora reaproveita as matrizes)
        import itertools
        itens = _inventario(5, 3)
        base = o.get_hero_base_stats('Ran')
        pools = [[i for i in itens if i['slot'] == s] for s in o.SLOTS]
        todas = [o.calculate_build_stats(base, p) for p in itertools.product(*pools)]
        corte = sorted(r['spd'] for r in todas)[len(todas) * 3 // 4]
        for campo in ('dmg', 'spd', 'ehp', 'cp'):
            with self.subTest(campo=campo):
                esperado = sorted((r[campo] for r in todas if r['spd'] >= corte), reverse=True)[:6]
                for com_nucleo in (True, False):
                    with patch.object(nucleo, 'disponivel',
                                      return_value=com_nucleo and nucleo.disponivel()):
                        r = motor.search('Ran', itens, ordenar_por=campo,
                                         filtros={'spd': {'min': corte}}, max_results=6)
                    self.assertEqual([b['stats'][campo] for b in r['builds']], esperado)


# ================================================================ e7_gvg_rta
class MatrizDeGvgGravadaPorTroca(_ComTemp):
    def _acervo(self):
        con = sqlite3.connect(":memory:")
        con.executescript(e7_corpus.ESQUEMA)
        for i in range(12):
            partida = {"battle_seq": str(i), "season": "s1", "date": "2026-09-01",
                       "result": "win" if i % 3 else "loss",
                       "myPicks": ["c1", "c2", "c3", "c4"], "enemyPicks": ["c5", "c6", "c7", "c8"],
                       "myBan": "c8", "enemyBan": "c4",
                       "combat_readiness": [{"hero": "c1", "cr": 100}, {"hero": "c5", "cr": 55}]}
            con.execute("INSERT INTO partidas (battle_seq, season, dia, dados) VALUES (?,?,?,?)",
                        (str(i), "s1", "2026-09-01", e7_corpus.empacotar(partida)))
        con.commit()
        return con

    def test_arquivo_igual_ao_de_antes_e_sem_temporario(self):
        arquivo = self.tmp / "gvg" / "matriz_rta.json"
        with patch.object(e7_gvg_rta, "ARQUIVO", arquivo), \
                patch.object(e7_corpus, "abrir", self._acervo), \
                patch.object(e7_gvg_rta, "gravar_json", wraps=e7_gvg_rta.gravar_json) as gravar:
            dados = e7_gvg_rta.construir("s1", progresso=None)
        gravar.assert_called_once()                         # tmp único + troca com re-tentativa
        self.assertEqual(dados["partidas"], 12)
        self.assertEqual(dados["contra"]["c1|c5"][0], 12)
        # byte a byte o que o `json.dump(dados, f)` de antes escrevia
        self.assertEqual(arquivo.read_bytes(), json.dumps(dados).encode("utf-8"))
        self.assertEqual([p.name for p in arquivo.parent.iterdir()], ["matriz_rta.json"])


if __name__ == "__main__":
    unittest.main()
