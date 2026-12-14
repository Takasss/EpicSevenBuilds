"""Regressões da revisão de dezembro nas rotinas de manutenção e no bot.

Aqui: gravação inteira (temporário + troca) das traduções e do índice de
mídias, manifestos que não são regravados quando nada mudou, a preparação do
PvE isolada por modalidade e os botões de variação do bot, que carregam o nome
do herói no custom_id. Nada de rede: tudo em pasta temporária e com dublês.
"""
import contextlib
import gzip
import importlib
import inspect
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
import warnings
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

from e7 import e7_atomico
from e7 import e7_codex
from e7 import e7_pve as pve
from scripts import collect_pve
from scripts import converter_spine_webp as conversor
from scripts import download_animations as baixar
from scripts import translate_codex as tradutor
from scripts import update_builds_media as midias

try:
    import discord
except ImportError:  # o bot só roda onde o discord.py está instalado
    discord = None

SURROGATE = "\ud83d"  # metade de um emoji: não existe em UTF-8


def _calado():
    return contextlib.redirect_stdout(io.StringIO())


def _sobras(pasta: Path) -> list:
    return sorted(p.name for p in pasta.rglob("*.tmp"))


def _envelhecer(caminho: Path) -> int:
    """Data de modificação fixa no passado: se o arquivo for regravado ela muda."""
    os.utime(caminho, ns=(1_600_000_000 * 10**9, 1_600_000_000 * 10**9))
    return caminho.stat().st_mtime_ns


class PastaTemporaria(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)

    def ligar(self, *remendos):
        for remendo in remendos:
            remendo.start()
            self.addCleanup(remendo.stop)


def _troca_ocupada(vezes: int):
    """`Path.replace` que falha `vezes` vezes com PermissionError, como o
    Windows faz quando o painel está com o destino aberto."""
    real, conta = Path.replace, {"n": 0}

    def trocar(self, destino):
        conta["n"] += 1
        if conta["n"] <= vezes:
            raise PermissionError("arquivo em uso")
        return real(self, destino)

    return trocar, conta


# ---------------------------------------------------------------- item 1
class TraducoesInteiras(PastaTemporaria):
    TEXTO = "Deals damage {{variable}} to the enemy."

    def setUp(self):
        super().setUp()
        self.arquivo = self.base / "codex" / "traducoes.json"
        self.arquivo.parent.mkdir()
        self.arquivo.write_text(json.dumps({"antigo": "feito à mão"}, ensure_ascii=False), encoding="utf-8")
        vazio = {"skills": [self.TEXTO], "exclusivo": [], "artefatos": [], "historias": []}
        self.ligar(patch.object(e7_codex, "ARQ_TRADUCOES", self.arquivo),
                   patch.object(e7_codex, "PASTA", self.arquivo.parent),
                   patch.object(tradutor, "baldes", return_value=vazio))

    def test_auto_com_surrogate_solto_nao_zera_o_dicionario(self):
        traduzido = f"Causa dano {SURROGATE} {{{{variable}}}} ao inimigo."
        with patch.object(tradutor, "_traduzir_texto_online", return_value=traduzido), _calado():
            tradutor.auto("skills", 50)
        dados = json.loads(self.arquivo.read_bytes().decode("utf-8"))
        self.assertEqual(dados["antigo"], "feito à mão")
        self.assertIn("{{variable}}", dados[self.TEXTO])
        self.assertNotIn(SURROGATE, dados[self.TEXTO])
        self.assertEqual(_sobras(self.base), [])

    def test_falha_na_troca_deixa_o_arquivo_como_estava(self):
        antes = self.arquivo.read_bytes()
        with patch.object(tradutor, "_traduzir_texto_online", return_value="Causa dano {{variable}}."), \
             patch.object(e7_atomico, "substituir", side_effect=OSError("disco cheio")), _calado():
            with self.assertRaises(OSError):
                tradutor.auto("skills", 50)
        self.assertEqual(self.arquivo.read_bytes(), antes)
        self.assertEqual(_sobras(self.base), [])

    def test_juntar_grava_por_temporario_e_insiste_no_arquivo_ocupado(self):
        lote = self.base / "lote.json"
        lote.write_text(json.dumps({self.TEXTO: f" Causa dano {{{{variable}}}} {SURROGATE} "}), encoding="utf-8")
        trocar, conta = _troca_ocupada(2)
        with patch.object(tradutor, "conferir", return_value=[]), \
             patch.object(Path, "replace", trocar), patch.object(e7_atomico.time, "sleep"), _calado(), \
             warnings.catch_warnings():
            warnings.simplefilter("ignore", ResourceWarning)  # o `open().read()` antigo do juntar
            tradutor.juntar(str(lote))
        self.assertEqual(conta["n"], 3)
        dados = json.loads(self.arquivo.read_bytes().decode("utf-8"))
        self.assertEqual(set(dados), {"antigo", self.TEXTO})
        self.assertTrue(dados[self.TEXTO].startswith("Causa dano {{variable}}"))
        self.assertEqual(_sobras(self.base), [])


class IndiceDeMidias(PastaTemporaria):
    SAIDA = {"versao": 1, "fonte": "https://e7codex.com/",
             "herois": {"c1": {"pose": "c1/pose.png", "habilidades": [], "nome": "Ação"}}}

    def setUp(self):
        super().setUp()
        self.destino = self.base / "static" / "builds-media.json"

    def test_grava_o_mesmo_json_de_antes_e_nao_regrava_o_que_nao_mudou(self):
        self.assertTrue(midias.gravar_indice(self.SAIDA, self.destino))
        esperado = (json.dumps(self.SAIDA, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
        self.assertEqual(self.destino.read_bytes(), esperado)
        data = _envelhecer(self.destino)
        self.assertFalse(midias.gravar_indice(json.loads(json.dumps(self.SAIDA)), self.destino))
        self.assertEqual(self.destino.stat().st_mtime_ns, data)
        self.assertEqual(self.destino.read_bytes(), esperado)

    def test_mudanca_de_verdade_regrava(self):
        midias.gravar_indice(self.SAIDA, self.destino)
        data = _envelhecer(self.destino)
        nova = json.loads(json.dumps(self.SAIDA))
        nova["herois"]["c2"] = {"pose": None, "habilidades": []}
        self.assertTrue(midias.gravar_indice(nova, self.destino))
        self.assertNotEqual(self.destino.stat().st_mtime_ns, data)
        self.assertIn("c2", json.loads(self.destino.read_bytes())["herois"])
        self.assertEqual(_sobras(self.base), [])

    def test_surrogate_solto_nao_trunca_o_indice(self):
        midias.gravar_indice(self.SAIDA, self.destino)
        ruim = json.loads(json.dumps(self.SAIDA))
        ruim["herois"]["c1"]["nome"] = f"Arte {SURROGATE}"
        self.assertTrue(midias.gravar_indice(ruim, self.destino))
        self.assertEqual(set(json.loads(self.destino.read_bytes().decode("utf-8"))["herois"]), {"c1"})

    def test_falha_no_meio_deixa_o_indice_anterior(self):
        midias.gravar_indice(self.SAIDA, self.destino)
        antes = self.destino.read_bytes()
        nova = {**self.SAIDA, "versao": 2}
        with patch.object(e7_atomico, "substituir", side_effect=OSError("processo morto")):
            with self.assertRaises(OSError):
                midias.gravar_indice(nova, self.destino)
        self.assertEqual(self.destino.read_bytes(), antes)
        self.assertEqual(_sobras(self.base), [])

    def test_insiste_quando_o_painel_esta_entregando_o_arquivo(self):
        midias.gravar_indice(self.SAIDA, self.destino)
        trocar, conta = _troca_ocupada(2)
        with patch.object(Path, "replace", trocar), patch.object(e7_atomico.time, "sleep"):
            self.assertTrue(midias.gravar_indice({**self.SAIDA, "versao": 2}, self.destino))
        self.assertEqual(conta["n"], 3)
        self.assertEqual(json.loads(self.destino.read_bytes())["versao"], 2)


class GravarRigOcupado(PastaTemporaria):
    def test_gravar_insiste_em_permission_error_e_nao_deixa_temporario(self):
        destino = self.base / "c1" / "c1.json.gz"
        destino.parent.mkdir()
        destino.write_bytes(b"velho")
        real, conta = os.replace, {"n": 0}

        def trocar(origem, alvo):
            conta["n"] += 1
            if conta["n"] <= 2:
                raise PermissionError("arquivo em uso")
            return real(origem, alvo)

        with patch.object(conversor.os, "replace", trocar), patch.object(conversor.time, "sleep"):
            baixar._gravar(destino, b"novo")
        self.assertEqual(conta["n"], 3)
        self.assertEqual(destino.read_bytes(), b"novo")
        self.assertEqual(_sobras(self.base), [])

    def test_arquivo_ocupado_ate_o_fim_mantem_o_anterior(self):
        destino = self.base / "c1.atlas"
        destino.write_bytes(b"velho")
        with patch.object(conversor.os, "replace", side_effect=PermissionError("em uso")), \
             patch.object(conversor.time, "sleep"):
            with self.assertRaises(PermissionError):
                baixar._gravar(destino, b"novo")
        self.assertEqual(destino.read_bytes(), b"velho")
        self.assertEqual(_sobras(self.base), [])


# ---------------------------------------------------------------- item 2
def _manifesto(gerado_em: str, v: str = "aaaa", extra: dict | None = None) -> dict:
    rigs = {"c1": {"animacoes": ["idle"], "peles": ["normal"], "x": -10.5, "y": 0.0,
                   "largura": 100.0, "altura": 200.25, "v": v}}
    rigs.update(extra or {})
    return {"versao": 1, "gerado_em": gerado_em, "rigs": rigs, "por_heroi": {"c1": "c1"},
            "skins": {"c1": [{"rig": "c1", "variante": "s01", "nome": "Traje", "numero": 2, "nome_pt": "Traje"}]}}


ESQUELETO = {"skeleton": {"width": 100, "height": 200}, "bones": [{"name": "root"}], "slots": [],
             "skins": [{"name": "default", "attachments": {}}], "animations": {"idle": {}}}


def _rig_do_jogo(pasta: Path, rig: str):
    alvo = pasta / rig
    alvo.mkdir(parents=True)
    (alvo / f"{rig}.json.gz").write_bytes(gzip.compress(json.dumps(ESQUELETO).encode(), mtime=0))
    (alvo / f"{rig}.atlas").write_text(
        "p1.webp?v=abc\nsize: 4,4\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n", encoding="utf-8")
    (alvo / "p1.webp").write_bytes(b"RIFF")


class ManifestoDeAnimacoes(PastaTemporaria):
    ANTIGA = "2026-12-01T05:00:00+00:00"
    NOVA = "2026-12-12T13:00:00+00:00"

    def setUp(self):
        super().setUp()
        self.caminho = self.base / "static" / "animations.json"

    def _no_disco(self):
        return json.loads(self.caminho.read_bytes())

    def test_rotina_sem_novidade_nao_regrava_nem_troca_o_gerado_em(self):
        self.assertTrue(baixar.gravar_manifesto(_manifesto(self.ANTIGA), self.caminho))
        self.assertEqual(self._no_disco()["gerado_em"][:4], "2026")
        primeira = self._no_disco()["gerado_em"]
        antes, data = self.caminho.read_bytes(), _envelhecer(self.caminho)
        self.assertFalse(baixar.gravar_manifesto(_manifesto(self.NOVA), self.caminho))
        self.assertEqual(self.caminho.read_bytes(), antes)
        self.assertEqual(self.caminho.stat().st_mtime_ns, data)
        self.assertEqual(self._no_disco()["gerado_em"], primeira)

    def test_rig_alterado_ou_novo_muda_o_gerado_em(self):
        self.caminho.parent.mkdir()
        self.caminho.write_bytes(conversor.serializar_manifesto(_manifesto(self.ANTIGA)))
        self.assertTrue(baixar.gravar_manifesto(_manifesto(self.NOVA, v="bbbb"), self.caminho))
        depois = self._no_disco()
        self.assertEqual(depois["rigs"]["c1"]["v"], "bbbb")
        self.assertNotEqual(depois["gerado_em"], self.ANTIGA)
        carimbo = depois["gerado_em"]
        novo_rig = {"c2": {"animacoes": ["idle"], "peles": [], "x": 0.0, "y": 0.0,
                           "largura": 1.0, "altura": 1.0, "v": "cccc"}}
        with patch.object(baixar, "datetime") as relogio:
            relogio.now.return_value.isoformat.return_value = "2027-01-01T00:00:00+00:00"
            self.assertTrue(baixar.gravar_manifesto(_manifesto(carimbo, v="bbbb", extra=novo_rig), self.caminho))
        self.assertEqual(self._no_disco()["gerado_em"], "2027-01-01T00:00:00+00:00")
        self.assertEqual(_sobras(self.base), [])

    def test_mesmo_conteudo_em_outra_ordem_regrava_sem_perder_o_gerado_em(self):
        self.caminho.parent.mkdir()
        antigo = _manifesto(self.ANTIGA)
        self.caminho.write_bytes(json.dumps(dict(reversed(list(antigo.items())))).encode("utf-8"))
        self.assertTrue(baixar.gravar_manifesto(_manifesto(self.NOVA), self.caminho))
        self.assertEqual(self._no_disco()["gerado_em"], self.ANTIGA)

    def test_manifesto_ilegivel_ou_sem_data_e_regravado_com_data(self):
        self.caminho.parent.mkdir()
        self.caminho.write_bytes(b"{pela metade")
        sem_data = _manifesto(self.NOVA)
        del sem_data["gerado_em"]
        self.assertTrue(baixar.gravar_manifesto(sem_data, self.caminho))
        self.assertTrue(self._no_disco()["gerado_em"])

    def test_somar_rigs_do_jogo_so_regrava_quando_entra_rig(self):
        jogo = self.base / "jogo"
        _rig_do_jogo(jogo, "c9001_jogo")
        self.assertEqual(baixar.somar_rigs_do_jogo(self.caminho, jogo), 1)
        primeiro = self._no_disco()
        self.assertTrue(primeiro["gerado_em"])
        antes, data = self.caminho.read_bytes(), _envelhecer(self.caminho)
        self.assertEqual(baixar.somar_rigs_do_jogo(self.caminho, jogo), 1)
        self.assertEqual(self.caminho.read_bytes(), antes)
        self.assertEqual(self.caminho.stat().st_mtime_ns, data)
        _rig_do_jogo(jogo, "c9002_jogo")
        with patch.object(baixar, "datetime") as relogio:
            relogio.now.return_value.isoformat.return_value = "2027-01-01T00:00:00+00:00"
            self.assertEqual(baixar.somar_rigs_do_jogo(self.caminho, jogo), 2)
        depois = self._no_disco()
        self.assertEqual(depois["por_heroi"], {"c9001": "c9001_jogo", "c9002": "c9002_jogo"})
        self.assertEqual(depois["gerado_em"], "2027-01-01T00:00:00+00:00")

    def test_rotina_inteira_duas_vezes_deixa_o_manifesto_intocado(self):
        rigs = self.base / "espelho"
        rigs.mkdir()
        horas = iter(["2026-12-12T05:00:00+00:00", "2026-12-12T13:00:00+00:00"])
        self.ligar(patch.object(baixar, "_baixar", return_value=b"[]"),
                   patch.object(baixar, "DESTINO_MANIFESTO", self.caminho),
                   patch.object(baixar, "DESTINO_RIGS", rigs),
                   patch.object(baixar.conversor, "converter_rigs", return_value=[]),
                   patch.object(baixar, "montar_manifesto", side_effect=lambda *a, **k: _manifesto(next(horas))),
                   patch.object(sys, "argv", ["download_animations"]),
                   patch("e7.e7_optimizer.get_herodata", return_value={"x": {"code": "c1"}}),
                   patch("e7.e7_codex.codigos_de_heroi", return_value=set()))
        with _calado():
            self.assertEqual(baixar.main(), 0)
        antes, data = self.caminho.read_bytes(), _envelhecer(self.caminho)
        with _calado():
            self.assertEqual(baixar.main(), 0)
        self.assertEqual(self.caminho.read_bytes(), antes)
        self.assertEqual(self.caminho.stat().st_mtime_ns, data)
        self.assertRaises(StopIteration, next, horas)  # a rotina montou o manifesto nas duas vezes


# ---------------------------------------------------------------- item 3
META = {"week_end_date": "20261028", "week_start_date": "20260731"}


class PreparoDoPveIsolado(PastaTemporaria):
    def setUp(self):
        super().setUp()
        self.db = self.base / "pve.sqlite3"

    def _fila(self):
        with pve.connection(self.db) as db:
            return dict(db.execute("SELECT json_extract(payload,'$.mode'),count(*) FROM tasks GROUP BY 1").fetchall())

    def test_timeout_em_uma_modalidade_nao_derruba_as_outras(self):
        pedidos, falhas, erro = [], [], io.StringIO()

        def fonte(endpoint, params):
            pedidos.append(endpoint)
            if endpoint == "abyss/last-update-time":
                raise TimeoutError("timed out")
            if endpoint == "crack/info":
                raise urllib.error.URLError("fora do ar")
            return dict(META)

        with contextlib.redirect_stderr(erro):
            metadata = collect_pve.seed(fonte, self.db, failures=falhas)
        self.assertEqual(falhas, ["abismo", "rift"])
        self.assertEqual(set(metadata), {"cacadas", "abismo-desafio", "expedicoes"})
        self.assertEqual(self._fila(), {"cacadas": 75, "abismo-desafio": 100, "expedicoes": 75})
        self.assertIn("abyss-challenge/last-update-time", pedidos)
        self.assertIn("falha ao preparar abismo", erro.getvalue())
        self.assertIn("falha ao preparar rift", erro.getvalue())

    def test_sem_falha_a_lista_fica_vazia_e_a_assinatura_antiga_segue_valendo(self):
        falhas = []
        collect_pve.seed(lambda endpoint, params: dict(META), self.db, modes=["abismo-desafio"], failures=falhas)
        self.assertEqual(falhas, [])
        self.assertEqual(self._fila(), {"abismo-desafio": 100})
        # chamada antiga, sem a lista: falha continua isolada e não levanta
        with contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(collect_pve.seed(MagicMock(side_effect=TimeoutError("x")), self.db, modes=["abismo"]), {})

    def test_fonte_pedindo_calma_encerra_o_preparo(self):
        pedidos, falhas = [], []

        def fonte(endpoint, params):
            pedidos.append(endpoint)
            raise urllib.error.HTTPError("https://x", 429, "Too Many Requests", {}, None)

        with contextlib.redirect_stderr(io.StringIO()):
            collect_pve.seed(fonte, self.db, failures=falhas)
        self.assertEqual(pedidos, ["hunt/last-update-time"])
        self.assertEqual(falhas, ["cacadas"])

    def test_coleta_segue_com_a_fila_antiga_e_avisa_o_que_falhou(self):
        # tarefa que ficou na fila numa passada anterior, da modalidade que vai falhar agora
        pve.enqueue("abismo", "51", "0", "world_global", period="20261028", path=self.db)

        def fonte(endpoint, params):
            if endpoint == "abyss/last-update-time":
                raise TimeoutError("timed out")
            if endpoint.endswith("last-update-time"):
                return dict(META)
            return {"total_count": 0, "guide_list": []}

        with patch.object(pve, "request", side_effect=fonte), patch("scripts.collect_pve.time.sleep"), \
             contextlib.redirect_stderr(io.StringIO()):
            resultado = collect_pve.collect(max_requests=6, path=self.db, modes=["abismo", "abismo-desafio"])
        self.assertEqual(resultado["seed_failed"], ["abismo"])
        self.assertEqual(resultado["completed"], 4)
        self.assertEqual(resultado["requests"], 6)
        with pve.connection(self.db) as db:
            self.assertEqual(db.execute(
                "SELECT done FROM tasks WHERE json_extract(payload,'$.mode')='abismo'").fetchone()[0], 1)

    def test_orcamento_esgotado_no_preparo_nao_e_falha_nem_derruba(self):
        with patch.object(pve, "request", return_value=dict(META)), patch("scripts.collect_pve.time.sleep"):
            resultado = collect_pve.collect(max_requests=1, path=self.db, modes=["abismo", "abismo-desafio"])
        self.assertEqual(resultado["seed_failed"], [])
        self.assertEqual(resultado["requests"], 1)
        self.assertEqual(self._fila(), {"abismo": 600})

    def test_codigo_de_saida_conta_a_falha_para_a_rotina(self):
        base = {"completed": 3, "failed": 0, "requests": 5, "pruned_team_snapshots": 0}
        for falhas, esperado in ((["abismo"], 1), ([], 0)):
            with self.subTest(falhas=falhas), \
                 patch.object(pve, "DATABASE", self.base / "pve.sqlite3"), \
                 patch.object(collect_pve, "collect", return_value={**base, "seed_failed": falhas}), \
                 patch.object(sys, "argv", ["collect_pve"]), \
                 _calado(), contextlib.redirect_stderr(io.StringIO()) as erro:
                self.assertEqual(collect_pve.main(), esperado)
                self.assertEqual("abismo" in erro.getvalue(), bool(falhas))
        self.assertTrue((self.base / "pve.last-run").is_file())


# ---------------------------------------------------------------- item 4
_BOT = None


def _importar_bot():
    """Importa o bot.py sem subir nada: sem a trava de porta, sem token de
    verdade e sem a consulta à API do Discord que ele faz ao ser carregado."""
    global _BOT
    if _BOT is None:
        import aiohttp  # noqa: F401  (carregados antes de trocar o socket)
        from e7 import e7_api, e7_image, e7_index, e7_overrides, e7_stats  # noqa: F401
        with patch.dict(os.environ, {"DISCORD_BOT_TOKEN": "token-de-teste-sem-rede"}), \
             patch("socket.socket", return_value=MagicMock()), \
             patch("urllib.request.urlopen", side_effect=OSError("sem rede no teste")), \
             _calado(), contextlib.redirect_stderr(io.StringIO()):
            _BOT = importlib.import_module("bot")
    return _BOT


def _nomes_de_heroi() -> list:
    """Todos os nomes do characters.json (os mesmos que viram botão) e casos
    de borda: ponto, apóstrofo, "&", hífen, acento, outro alfabeto, emoji e o
    próprio prefixo dentro do nome."""
    from e7 import e7_api
    personagens = json.loads((RAIZ / "data" / "characters.json").read_text(encoding="utf-8"))
    nomes = [e7_api.hero_name_from_title(v["title"])
             for dados in personagens.values() for v in dados["variacoes"].values()]
    nomes += ["Ainos 2.0", "Archdemon's Shadow", "Baal & Sezan", "Sage Baal & Sezan",
              "Summer's Disciple Alexa", "ae-KARINA", "Señorita Ação", "ヒーロー 名前", "Gato 🐱",
              "variacao:Krau", "a:b:c", "  com  espaços  ", "linha\nquebrada", "x" * 91]
    return list(dict.fromkeys(n for n in nomes if n))


CATALOGO = {
    "Krau": {"attribute": "ice"},
    "Guard Captain Krau": {"attribute": "light"},
    "Baal & Sezan": {"attribute": "fire"},
    "Sage Baal & Sezan": {"attribute": "wind"},
    "Archdemon's Shadow": {"attribute": "dark"},
    "Ainos 2.0": {},
}


@unittest.skipIf(discord is None, "discord.py não instalado")
class CustomIdDeVariacao(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bot = _importar_bot()

    def test_ida_e_volta_para_todo_nome_de_heroi(self):
        nomes = _nomes_de_heroi()
        self.assertGreater(len(nomes), 300)
        molde = self.bot.BotaoVariacao.__discord_ui_compiled_template__
        vistos = set()
        for nome in nomes:
            with self.subTest(nome=nome):
                custom_id = self.bot.custom_id_variacao(nome)
                self.assertIsNotNone(custom_id)
                self.assertLessEqual(len(custom_id), 100)
                self.assertLessEqual(len(custom_id.encode("utf-16-le")) // 2, 100)
                self.assertEqual(self.bot.nome_do_custom_id(custom_id), nome)
                # o caminho que o discord.py faz no clique: fullmatch no molde
                self.assertEqual(molde.fullmatch(custom_id)["nome"], nome)
                # e o Discord aceita o custom_id num botão de verdade
                self.assertEqual(discord.ui.Button(label="x", custom_id=custom_id).custom_id, custom_id)
                vistos.add(custom_id)
        self.assertEqual(len(vistos), len(nomes))  # dois heróis nunca dividem um custom_id

    def test_nome_que_nao_cabe_fica_sem_custom_id(self):
        sobra = 100 - len(self.bot.PREFIXO_BOTAO)
        self.assertEqual(len(self.bot.custom_id_variacao("x" * sobra)), 100)
        self.assertIsNone(self.bot.custom_id_variacao("x" * (sobra + 1)))
        self.assertIsNone(self.bot.custom_id_variacao("é" * (sobra // 2 + 1)))  # conta em bytes
        self.assertIsNone(self.bot.custom_id_variacao(""))

    def test_custom_id_de_outra_origem_nao_e_de_variacao(self):
        molde = self.bot.BotaoVariacao.__discord_ui_compiled_template__
        for alheio in ("4f9a1c0de7b2a3c4d5e6f708192a3b4c", "variacao", "variacao:", "outra:Krau", "xvariacao:Krau"):
            with self.subTest(alheio=alheio):
                self.assertIsNone(self.bot.nome_do_custom_id(alheio))
                self.assertIsNone(molde.fullmatch(alheio))
        self.assertIsNone(self.bot.nome_do_custom_id(None))


@unittest.skipIf(discord is None, "discord.py não instalado")
class BotoesDeVariacao(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        cls.bot = _importar_bot()

    def setUp(self):
        from e7 import e7_index
        indice = e7_index.HeroIndex()
        indice.construir(CATALOGO, personagens={}, apelidos={})
        remendo = patch.object(self.bot, "indice", indice)
        remendo.start()
        self.addCleanup(remendo.stop)
        self.indice = indice

    def _clique(self):
        interacao = MagicMock()
        interacao.response.defer = AsyncMock()
        interacao.edit_original_response = AsyncMock()
        return interacao

    async def test_botoes_iguais_aos_de_antes_com_o_nome_no_custom_id(self):
        view = self.bot.VariacoesView("Krau")
        self.assertIsNone(view.timeout)
        botoes = view.children
        self.assertEqual([type(b) for b in botoes], [self.bot.BotaoVariacao] * 2)
        self.assertEqual([b.nome for b in botoes], ["Guard Captain Krau", "Krau"])
        self.assertEqual([b.custom_id for b in botoes], ["variacao:Guard Captain Krau", "variacao:Krau"])
        self.assertEqual([b.item.label for b in botoes],
                         [self.indice.rotulo("Guard Captain Krau"), self.indice.rotulo("Krau")])
        self.assertEqual([b.item.style for b in botoes], [discord.ButtonStyle.grey, discord.ButtonStyle.blurple])
        self.assertEqual([b.item.disabled for b in botoes], [False, True])
        enviados = [c for linha in view.to_components() for c in linha["components"]]
        self.assertEqual([(c["custom_id"], c["label"], c.get("disabled", False)) for c in enviados],
                         [("variacao:Guard Captain Krau", self.indice.rotulo("Guard Captain Krau"), False),
                          ("variacao:Krau", self.indice.rotulo("Krau"), True)])

    async def test_view_nao_fica_guardada_pelo_discord_py(self):
        # Só view não encerrada entra no armazém de views ao enviar a mensagem.
        view = self.bot.VariacoesView("Baal & Sezan")
        self.assertTrue(view.is_finished())
        self.assertEqual(len(view.children), 2)
        # Os dois envios que o bot usa (canal e resposta do comando) decidem
        # por `is_finished()`. Se uma versão nova do discord.py mudar isso, a
        # view volta a ser guardada e este teste avisa.
        for envio in (discord.abc.Messageable.send, discord.Interaction.edit_original_response):
            with self.subTest(envio=envio.__qualname__):
                self.assertIn("not view.is_finished()", inspect.getsource(envio))

    async def test_estilo_padrao_e_nome_sem_grupo(self):
        view = self.bot.VariacoesView("Ainos 2.0")
        self.assertEqual([(b.custom_id, b.item.style, b.item.disabled) for b in view.children],
                         [("variacao:Ainos 2.0", discord.ButtonStyle.primary, True)])
        # herói que saiu do catálogo depois que a mensagem foi enviada: um botão só, sem erro
        self.assertEqual([b.custom_id for b in self.bot.VariacoesView("Sumiu do Site").children],
                         ["variacao:Sumiu do Site"])

    async def test_nome_repetido_no_grupo_vira_um_botao_so(self):
        with patch.object(self.indice, "irmaos", return_value=["Krau", "Guard Captain Krau", "Krau"]):
            view = self.bot.VariacoesView("Krau")
        ids = [b.custom_id for b in view.children]
        self.assertEqual(ids, ["variacao:Krau", "variacao:Guard Captain Krau"])

    async def test_nome_grande_demais_fica_sem_botao_em_vez_de_derrubar_a_resposta(self):
        with patch.object(self.indice, "irmaos", return_value=["Krau", "x" * 200]):
            view = self.bot.VariacoesView("Krau")
        self.assertEqual([b.custom_id for b in view.children], ["variacao:Krau"])

    def _componente(self, custom_id, tipo=None):
        interacao = MagicMock()
        interacao.type = tipo or discord.InteractionType.component
        interacao.data = {"custom_id": custom_id, "component_type": 2}
        interacao.response.is_done = MagicMock(return_value=False)
        interacao.response.send_message = AsyncMock()
        return interacao

    async def test_botao_antigo_recebe_aviso_so_para_quem_clicou(self):
        # id aleatório, como o discord.py gerava para os botões de antes
        interacao = self._componente("3f2a9c1e0b7d4e8f9a6b5c4d3e2f1a0b")
        self.assertTrue(self.bot.e_botao_antigo(interacao))
        await self.bot.responder_botao_antigo(interacao)
        interacao.response.send_message.assert_awaited_once_with(self.bot.AVISO_BOTAO_ANTIGO, ephemeral=True)

    async def test_botao_de_variacao_e_comando_nao_recebem_aviso(self):
        for interacao in (self._componente(self.bot.custom_id_variacao("Krau")),
                          self._componente(None, tipo=discord.InteractionType.application_command)):
            with self.subTest(tipo=interacao.type):
                self.assertFalse(self.bot.e_botao_antigo(interacao))
                await self.bot.responder_botao_antigo(interacao)
                interacao.response.send_message.assert_not_awaited()

    async def test_clique_depois_de_reiniciar_remonta_o_botao_e_responde(self):
        # Depois do reinício só existe o custom_id que veio do Discord: o
        # discord.py casa o molde e pede o botão de volta ao from_custom_id.
        molde = self.bot.BotaoVariacao.__discord_ui_compiled_template__
        for alvo in ("Guard Captain Krau", "Archdemon's Shadow", "Sage Baal & Sezan"):
            with self.subTest(alvo=alvo):
                custom_id = self.bot.custom_id_variacao(alvo)
                da_mensagem = discord.ui.Button(label="rótulo antigo", custom_id=custom_id)
                botao = await self.bot.BotaoVariacao.from_custom_id(None, da_mensagem, molde.fullmatch(custom_id))
                self.assertEqual(botao.nome, alvo)
                self.assertIs(botao.item, da_mensagem)
                interacao = self._clique()
                with patch.object(self.bot, "montar_resposta", AsyncMock(return_value=("EMBED", None))) as montar, \
                     patch.object(self.bot, "registrar_consulta") as registrar:
                    await botao.callback(interacao)
                interacao.response.defer.assert_awaited_once_with()
                registrar.assert_called_once_with(alvo, interacao.guild)
                montar.assert_awaited_once_with(alvo)
                interacao.edit_original_response.assert_awaited_once()
                enviado = interacao.edit_original_response.await_args.kwargs
                self.assertEqual((enviado["embed"], enviado["attachments"]), ("EMBED", []))
                nova = enviado["view"]
                self.assertIsInstance(nova, self.bot.VariacoesView)
                self.assertEqual([b.nome for b in nova.children if b.item.disabled], [alvo])

    async def test_anexo_da_resposta_segue_junto(self):
        botao = self.bot.VariacoesView("Krau").children[0]
        interacao = self._clique()
        with patch.object(self.bot, "montar_resposta", AsyncMock(return_value=("EMBED", "ARQUIVO"))), \
             patch.object(self.bot, "registrar_consulta"):
            await botao.callback(interacao)
        self.assertEqual(interacao.edit_original_response.await_args.kwargs["attachments"], ["ARQUIVO"])

    async def test_botao_e_registrado_uma_vez_na_subida(self):
        with patch.object(self.bot.atualizar_indice, "start") as iniciar, \
             patch.object(self.bot.bot, "add_dynamic_items") as registrar, _calado():
            await self.bot.setup_hook()
        registrar.assert_called_once_with(self.bot.BotaoVariacao)
        iniciar.assert_called_once_with()

    async def test_discord_py_aceita_o_registro(self):
        cliente = discord.Client(intents=discord.Intents.none())
        cliente.add_dynamic_items(self.bot.BotaoVariacao)
        moldes = cliente._connection._view_store._dynamic_items
        self.assertIs(moldes[self.bot.BotaoVariacao.__discord_ui_compiled_template__], self.bot.BotaoVariacao)


if __name__ == "__main__":
    unittest.main()
