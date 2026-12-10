"""Regressões: dia da partida em São Paulo e ordem/média móvel do Explorador.

Rode da raiz do projeto: py -3 -m unittest tests.test_regressoes_agenteA
Nada aqui toca em cache/ nem em arquivo do acervo."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from e7 import e7_explorer
from e7 import e7_gg


class DiaEmSaoPaulo(unittest.TestCase):
    def test_conversao_de_utc_para_sao_paulo(self):
        # 26/09 21:27 em São Paulo é 27/09 00:27 em UTC
        self.assertEqual(e7_gg.dia_sao_paulo("2026-09-27 00:27:00.0"), "2026-09-26")
        self.assertEqual(e7_gg.dia_sao_paulo("2026-09-27 02:59:59.0"), "2026-09-26")
        self.assertEqual(e7_gg.dia_sao_paulo("2026-09-27 03:00:00.0"), "2026-09-27")
        self.assertEqual(e7_gg.dia_sao_paulo("2026-01-01 00:00:00.0"), "2025-12-31")

    def test_sem_horario_legivel_mantem_o_dia_que_veio(self):
        self.assertEqual(e7_gg.dia_sao_paulo("", "2026-05-05"), "2026-05-05")
        self.assertEqual(e7_gg.dia_sao_paulo("lixo", "2026-05-05"), "2026-05-05")
        self.assertEqual(e7_gg.dia_sao_paulo(None, ""), "")

    def test_carregar_recalcula_o_dia_das_partidas_arquivadas_sem_mutar_o_cache(self):
        arquivada = {
            "1": {"battle_seq": "1", "date": "2026-09-27", "datetime": "2026-09-27 00:27:00.0"},
            "2": {"battle_seq": "2", "date": "2026-09-27", "datetime": "2026-09-27 15:00:00.0"},
            "3": {"battle_seq": "3", "date": "2026-09-01", "datetime": ""},
        }
        original = e7_gg._ler_temporada
        e7_gg._ler_temporada = lambda ident, temporada: arquivada
        try:
            partidas = e7_gg._carregar({"world_code": "w", "nick_no": "1"}, ["pvp_rta_ss99"])
        finally:
            e7_gg._ler_temporada = original
        dias = {p["battle_seq"]: p["date"] for p in partidas}
        self.assertEqual(dias, {"1": "2026-09-26", "2": "2026-09-27", "3": "2026-09-01"})
        # o dicionário do cache (e portanto o arquivo em disco) continua com o dia antigo
        self.assertEqual(arquivada["1"]["date"], "2026-09-27")


def _partida(seq, quando, venceu=True):
    return {
        "battle_seq": str(seq), "result": "win" if venceu else "loss",
        "datetime": quando, "date": quando[:10],
        "myPicks": ["c1000", "c1", "c2", "c3", "c4"], "enemyPicks": ["c5", "c6", "c7", "c8", "c9"],
        "myFirstPick": True, "opponent": {"name": "x", "id": "1", "rank": "legend", "server": ""},
        "myRank": "legend",
    }


def _acumular(partidas):
    acc = e7_explorer._Acumulador("c1000")
    for p in partidas:
        for lado in e7_explorer._lados(p):
            if "c1000" in lado["picks"]:
                acc.somar(lado, p["datetime"][:10], "_", p)
    return acc


class HistoricoDoExplorador(unittest.TestCase):
    def test_recentes_saem_do_mais_novo_para_o_mais_velho_mesmo_com_entrada_fora_de_ordem(self):
        # o acervo vem ordenado por dia, não por hora: dentro do dia a ordem é qualquer
        chegada = ["2026-09-01 10:00:00.0", "2026-09-02 23:00:00.0", "2026-09-02 08:00:00.0",
                   "2026-09-01 22:00:00.0", "2026-09-03 01:00:00.0"]
        acc = _acumular([_partida(i, q) for i, q in enumerate(chegada)])
        quando = [r["quando"] for r in acc.resultado(100)["recentes"]]
        self.assertEqual(quando, sorted(chegada, reverse=True))

    def test_guarda_as_mais_novas_e_nao_as_ultimas_que_chegaram(self):
        n = e7_explorer.RECENTES
        # as mais novas chegam PRIMEIRO; um deque descartaria justamente elas
        novas = [_partida(i, f"2026-09-20 {i % 24:02d}:{i % 60:02d}:00.0") for i in range(n)]
        velhas = [_partida(1000 + i, f"2026-08-01 {i % 24:02d}:{i % 60:02d}:00.0") for i in range(n)]
        acc = _acumular(novas + velhas)
        quando = [r["quando"] for r in acc.resultado(1000)["recentes"]]
        self.assertEqual(len(quando), n)
        self.assertTrue(all(q.startswith("2026-09-20") for q in quando))
        self.assertEqual(quando, sorted(quando, reverse=True))


class MediaMovelDeSeteDias(unittest.TestCase):
    def test_janela_e_de_calendario_nao_dos_ultimos_sete_dias_com_partida(self):
        diario = {"2026-09-01": [10, 10], "2026-09-02": [10, 0], "2026-09-20": [10, 5]}
        serie = {l["dia"]: l for l in e7_explorer._serie_diaria(diario, {})}
        # 20/09 não enxerga 01 e 02/09: são 18 dias antes
        self.assertEqual(serie["2026-09-20"]["win_rate_movel"], 50.0)
        # 02/09 enxerga 01 e 02/09
        self.assertEqual(serie["2026-09-02"]["win_rate_movel"], 50.0)
        self.assertEqual(serie["2026-09-01"]["win_rate_movel"], 100.0)

    def test_dia_exatamente_a_seis_dias_ainda_entra_e_a_sete_sai(self):
        diario = {"2026-09-01": [10, 10], "2026-09-07": [10, 0], "2026-09-08": [10, 0]}
        serie = {l["dia"]: l for l in e7_explorer._serie_diaria(diario, {})}
        self.assertEqual(serie["2026-09-07"]["win_rate_movel"], 50.0)   # 01 ainda entra (6 dias)
        self.assertEqual(serie["2026-09-08"]["win_rate_movel"], 0.0)    # 01 saiu (7 dias)


if __name__ == "__main__":
    unittest.main()
