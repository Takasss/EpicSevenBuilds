"""Abas mais acessadas do site público, contadas pelo pulso de presença.
Execute da raiz do projeto:
py -3 -m unittest tests.test_abas_mais_acessadas -v

* o pulso leva a aba à vista e as abas abertas desde o anterior;
* só nomes de aba conhecidos entram, com teto por pulso;
* o pulso de saída conta as aberturas sem renovar a presença;
* únicos por aba seguem o sal do dia e, dos dias passados, fica só o número;
* acesso local e robô não contam.

Sem rede e sem tocar em data/ de verdade.
"""
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_visits

NAVEGADOR = "Mozilla/5.0 (Windows NT 10.0) Chrome/156"


class _Isolado(unittest.TestCase):
    def setUp(self):
        pasta = tempfile.TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.caminho = Path(pasta.name) / "visitas.json"
        for p in (patch.object(e7_visits, "VISITAS_PATH", self.caminho),
                  patch.object(e7_visits, "_memoria", None),
                  patch.object(e7_visits, "_sujo", False),
                  patch.object(e7_visits, "INTERVALO_GRAVACAO", 0),
                  patch.object(e7_visits, "_presentes", {}),
                  # o pulso devolve o corpo de /api/status, que com o token no
                  # ambiente abre uma thread que fala com o Discord de verdade
                  patch.dict(os.environ, {"DISCORD_BOT_TOKEN": ""})):
            p.start()
            self.addCleanup(p.stop)


class ContagemPorAba(_Isolado):
    def test_aberturas_e_unicos_do_dia(self):
        e7_visits.presenca("203.0.113.1", NAVEGADOR, aba="personagens",
                           aberturas={"inicio": 1, "personagens": 2})
        e7_visits.presenca("203.0.113.2", NAVEGADOR, aba="gvg", aberturas={"personagens": 1})
        hoje = {l["aba"]: l for l in e7_visits.resumo()["abas"]["hoje"]}
        self.assertEqual(hoje["personagens"]["aberturas"], 3)
        self.assertEqual(hoje["personagens"]["unicos"], 2)
        self.assertEqual(hoje["inicio"]["unicos"], 1)
        self.assertEqual([l["aba"] for l in e7_visits.resumo()["abas"]["hoje"]][0], "personagens")

    def test_so_aba_conhecida_e_numero_positivo(self):
        e7_visits.presenca("203.0.113.1", NAVEGADOR, aberturas={
            "inventada": 4, "notas": True, "gvg": -1, "timeline": "3",
            "otimizador": 999, "artefatos": 1.5, "inicio": 1})
        hoje = {l["aba"]: l["aberturas"] for l in e7_visits.resumo()["abas"]["hoje"]}
        self.assertEqual(hoje, {"otimizador": e7_visits.TETO_ABERTURAS_POR_PULSO, "inicio": 1})

    def test_pulso_de_saida_conta_sem_renovar_presenca(self):
        e7_visits.presenca("203.0.113.1", NAVEGADOR, aberturas={"notas": 1}, saindo=True)
        self.assertEqual(e7_visits.online()["agora"], 0)
        self.assertEqual(e7_visits.resumo()["abas"]["hoje"][0]["aberturas"], 1)

    def test_unicos_por_aba_tem_teto(self):
        # um endereço só, trocando o navegador declarado a cada pulso
        with patch.object(e7_visits, "TETO_UNICOS_POR_ABA", 5):
            for i in range(12):
                e7_visits.presenca("203.0.113.1", f"{NAVEGADOR} v{i}", aberturas={"notas": 1})
        linha = e7_visits.resumo()["abas"]["hoje"][0]
        self.assertEqual(linha["aberturas"], 12, "as aberturas seguem contando")
        self.assertEqual(linha["unicos"], 5)

    def test_online_por_aba(self):
        e7_visits.presenca("203.0.113.1", NAVEGADOR, aba="personagens")
        e7_visits.presenca("203.0.113.2", NAVEGADOR, aba="personagens")
        e7_visits.presenca("203.0.113.3", NAVEGADOR, aba="nao-existe")
        e7_visits.presenca("203.0.113.4", NAVEGADOR)
        online = e7_visits.online()
        self.assertEqual(online["agora"], 4)
        self.assertEqual(online["por_aba"], {"personagens": 2})

    def test_local_e_robo_nao_contam(self):
        e7_visits.presenca("127.0.0.1", NAVEGADOR, aba="inicio", aberturas={"inicio": 1})
        e7_visits.presenca("203.0.113.1", "Googlebot/2.1", aba="inicio", aberturas={"inicio": 1})
        self.assertEqual(e7_visits.resumo()["abas"]["hoje"], [])
        self.assertEqual(e7_visits.online()["agora"], 0)

    def test_pulso_antigo_sem_aba_continua_valendo(self):
        e7_visits.presenca("203.0.113.1", NAVEGADOR)
        self.assertEqual(e7_visits.online(), {"agora": 1, "janela_segundos": e7_visits.JANELA_ONLINE, "por_aba": {}})


class DiasPassados(_Isolado):
    def test_dia_passado_guarda_so_o_numero_e_entra_na_media(self):
        ontem = (datetime.now(e7_visits.FUSO) - timedelta(days=1)).strftime("%Y-%m-%d")
        self.caminho.write_text(json.dumps({"dias": {ontem: {
            "unicos": ["a", "b"], "visitas": 5,
            "abas": {"jogador": {"aberturas": 7, "unicos": ["a", "b", "c", "d"]}}}}}), encoding="utf-8")
        e7_visits.presenca("203.0.113.1", NAVEGADOR, aberturas={"jogador": 1})
        e7_visits.encerrar()

        gravado = json.loads(self.caminho.read_text(encoding="utf-8"))["dias"]
        self.assertEqual(gravado[ontem]["abas"]["jogador"]["unicos"], 4)
        self.assertIsInstance(next(iter(gravado.values()))["unicos"], list)

        semana = {l["aba"]: l for l in e7_visits.resumo()["abas"]["7d"]}
        self.assertEqual(semana["jogador"]["aberturas"], 8)
        self.assertEqual(semana["jogador"]["unicos_dia"], 2.5)   # (4 + 1) / 2 dias
        self.assertEqual(e7_visits.resumo()["abas_desde"], ontem)

    def test_hoje_recarregado_do_disco_nao_duplica_unico(self):
        e7_visits.presenca("203.0.113.1", NAVEGADOR, aberturas={"inicio": 1})
        e7_visits.encerrar()
        with patch.object(e7_visits, "_memoria", None):
            e7_visits.presenca("203.0.113.1", NAVEGADOR, aberturas={"inicio": 1})
            hoje = e7_visits.resumo()["abas"]["hoje"][0]
        self.assertEqual((hoje["aberturas"], hoje["unicos"]), (2, 1))


class Rotas(_Isolado):
    def setUp(self):
        super().setUp()
        patch.object(admin, "_indice_em_dia").start()
        self.addCleanup(patch.stopall)
        admin.app.config.update(TESTING=True, SECRET_KEY="isolated-test-key")
        self.client = admin.app.test_client()

    def test_pulso_leva_aba_e_aberturas(self):
        cabecalhos = {"CF-Connecting-IP": "203.0.113.9", "User-Agent": NAVEGADOR}
        r = self.client.post("/api/presenca", json={"aba": "explorador", "abas": {"explorador": 2}},
                             headers=cabecalhos)
        self.assertEqual(r.status_code, 200)
        self.client.post("/api/presenca", json={"abas": {"notas": 1}, "saindo": True}, headers=cabecalhos)
        self.assertEqual(e7_visits.online()["por_aba"], {"explorador": 1})

        with self.client.session_transaction() as s:
            s["autenticado"] = True
        abas = {l["aba"]: l["aberturas"] for l in self.client.get("/api/visitas").get_json()["abas"]["hoje"]}
        self.assertEqual(abas, {"explorador": 2, "notas": 1})

    def test_abas_em_formato_errado_nao_derrubam_o_pulso(self):
        for corpo in ({"abas": [1, 2]}, {"abas": "inicio"}, {"aba": 3}, {"saindo": "sim"}):
            with self.subTest(corpo=corpo):
                r = self.client.post("/api/presenca", json=corpo,
                                     headers={"CF-Connecting-IP": "203.0.113.9", "User-Agent": NAVEGADOR})
                self.assertEqual(r.status_code, 200)

    def test_visitas_continua_fechado_sem_login(self):
        self.assertEqual(self.client.get("/api/visitas").status_code, 401)

    def test_pulso_leva_herois_abertos_so_do_indice(self):
        cabecalhos = {"CF-Connecting-IP": "203.0.113.9", "User-Agent": NAVEGADOR}
        with patch.object(admin.indice, "herois", {"Ras": {}, "Bunny Girl Maid Cecilia": {}}):
            r = self.client.post("/api/presenca", headers=cabecalhos, json={
                "abas": {"personagens": 1},
                "herois": {"personagens": {"Bunny Girl Maid Cecilia": 2, "Inventado": 4},
                           "samuh": {"Ras": 1}}})
            self.assertEqual(r.status_code, 200)
            for corpo in ({"herois": [1]}, {"herois": {"personagens": "Ras"}}, {"herois": "Ras"}):
                with self.subTest(corpo=corpo):
                    self.assertEqual(self.client.post("/api/presenca", json=corpo, headers=cabecalhos).status_code, 200)
        with self.client.session_transaction() as s:
            s["autenticado"] = True
        herois = self.client.get("/api/visitas").get_json()["herois"]
        self.assertEqual([(l["nome"], l["aberturas"]) for l in herois["personagens"]["hoje"]],
                         [("Bunny Girl Maid Cecilia", 2)])
        self.assertEqual([(l["nome"], l["aberturas"]) for l in herois["samuh"]["hoje"]], [("Ras", 1)])


class HeroisProcuradosRota(_Isolado):
    def setUp(self):
        super().setUp()
        patch.object(admin, "_indice_em_dia").start()
        self.addCleanup(patch.stopall)
        admin.app.config.update(TESTING=True, SECRET_KEY="isolated-test-key")
        self.client = admin.app.test_client()

    def test_em_alta_e_publico_e_so_traz_nome_do_indice(self):
        with patch.object(e7_visits, "em_alta", return_value=["Ras", "Renomeado", "Setsuka"]), \
             patch.object(admin.indice, "herois", {"Ras": {}, "Setsuka": {}}):
            r = self.client.get("/api/herois/em-alta")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json(), {"herois": ["Ras", "Setsuka"]})


class HeroisProcurados(_Isolado):
    """Fichas de herói abertas em Personagens e na aba do Samuh."""
    VALIDOS = {"Ras", "Mei Lin", "Bunny Girl Maid Cecilia"}.__contains__

    def pulso(self, ip, herois, **kw):
        e7_visits.presenca(ip, NAVEGADOR, herois=herois, heroi_valido=self.VALIDOS, **kw)

    def test_ranking_por_aba_com_aberturas_e_pessoas(self):
        self.pulso("203.0.113.1", {"personagens": {"Ras": 2, "Mei Lin": 1}, "samuh": {"Mei Lin": 1}})
        self.pulso("203.0.113.2", {"personagens": {"Mei Lin": 2}})
        r = e7_visits.resumo()["herois"]
        self.assertEqual([(l["nome"], l["aberturas"], l["unicos"]) for l in r["personagens"]["hoje"]],
                         [("Mei Lin", 3, 2), ("Ras", 2, 1)])
        self.assertEqual([l["nome"] for l in r["samuh"]["hoje"]], ["Mei Lin"])
        self.assertEqual(e7_visits.resumo()["herois_desde"], datetime.now(e7_visits.FUSO).strftime("%Y-%m-%d"))

    def test_so_heroi_conhecido_aba_conhecida_e_numero_positivo(self):
        self.pulso("203.0.113.1", {
            "personagens": {"Inventado": 5, "Ras": True, "Mei Lin": -1, 3: 1, "Bunny Girl Maid Cecilia": 1.5},
            "artefatos": {"Ras": 1}, "samuh": ["Ras"]})
        r = e7_visits.resumo()["herois"]
        self.assertEqual((r["personagens"]["hoje"], r["samuh"]["hoje"]), ([], []))
        self.assertIsNone(e7_visits.resumo()["herois_desde"])

    def test_teto_por_pulso_soma_as_abas(self):
        self.pulso("203.0.113.1", {"personagens": {"Ras": 25}, "samuh": {"Mei Lin": 25}})
        r = e7_visits.resumo()["herois"]
        total = sum(l["aberturas"] for aba in r.values() for l in aba["hoje"])
        self.assertEqual(total, e7_visits.TETO_HEROIS_POR_PULSO)

    def test_pulso_de_saida_conta_heroi_e_local_nao(self):
        self.pulso("203.0.113.1", {"samuh": {"Ras": 1}}, saindo=True)
        self.pulso("127.0.0.1", {"samuh": {"Ras": 5}})
        self.assertEqual(e7_visits.resumo()["herois"]["samuh"]["hoje"][0]["aberturas"], 1)
        self.assertEqual(e7_visits.online()["agora"], 0)

    def test_dia_passado_guarda_so_o_numero(self):
        ontem = (datetime.now(e7_visits.FUSO) - timedelta(days=1)).strftime("%Y-%m-%d")
        self.caminho.write_text(json.dumps({"dias": {ontem: {
            "unicos": [], "visitas": 0,
            "herois": {"personagens": {"Ras": {"aberturas": 4, "unicos": ["a", "b", "c"]}}}}}}),
            encoding="utf-8")
        self.pulso("203.0.113.1", {"personagens": {"Ras": 1}})
        e7_visits.encerrar()
        gravado = json.loads(self.caminho.read_text(encoding="utf-8"))["dias"]
        self.assertEqual(gravado[ontem]["herois"]["personagens"]["Ras"]["unicos"], 3)
        semana = e7_visits.resumo()["herois"]["personagens"]["7d"][0]
        self.assertEqual((semana["aberturas"], semana["unicos_dia"]), (5, 2.0))   # (3 + 1) / 2 dias

    def test_em_alta_conta_pessoas_nas_duas_abas_e_corta_ruido(self):
        validos = {"Ras", "Mei Lin", "Setsuka", "Belian"}.__contains__
        # Ras: uma pessoa clicando muito; Mei Lin: três pessoas, uma vez cada
        e7_visits.presenca("203.0.113.1", NAVEGADOR, herois={"personagens": {"Ras": 25}}, heroi_valido=validos)
        for i in range(3):
            e7_visits.presenca(f"203.0.113.{10 + i}", NAVEGADOR, heroi_valido=validos,
                               herois={"personagens" if i < 2 else "samuh": {"Mei Lin": 1}})
        for i in range(4):
            e7_visits.presenca(f"203.0.113.{20 + i}", NAVEGADOR, herois={"samuh": {"Setsuka": 1}},
                               heroi_valido=validos)
        self.assertEqual(e7_visits.em_alta(), ["Setsuka", "Mei Lin"])
        self.assertEqual(e7_visits.em_alta(quantos=1), ["Setsuka"])

    def test_em_alta_soma_a_semana_e_ignora_o_que_passou_dela(self):
        hoje = datetime.now(e7_visits.FUSO)
        dia = lambda n: (hoje - timedelta(days=n)).strftime("%Y-%m-%d")
        conta = lambda pessoas: {"aberturas": pessoas, "unicos": pessoas}
        self.caminho.write_text(json.dumps({"dias": {
            dia(1): {"herois": {"personagens": {"Belian": conta(2)}}},
            dia(6): {"herois": {"samuh": {"Belian": conta(2)}}},
            dia(7): {"herois": {"personagens": {"Ras": conta(50)}}}}}), encoding="utf-8")
        self.assertEqual(e7_visits.em_alta(), ["Belian"])

    def test_ranking_corta_no_topo(self):
        nomes = {f"Heroi {i:02d}" for i in range(60)}
        for i, nome in enumerate(sorted(nomes)):
            e7_visits.presenca(f"203.0.113.{i}", NAVEGADOR, herois={"personagens": {nome: 1}},
                               heroi_valido=nomes.__contains__)
        self.assertEqual(len(e7_visits.resumo()["herois"]["personagens"]["30d"]),
                         e7_visits.TAMANHO_RANKING_HEROIS)


if __name__ == "__main__":
    unittest.main()
