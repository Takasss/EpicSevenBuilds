"""Herói da ficha manual que ainda não saiu, e nome pt da ficha manual.

Ravi c5019 e Sigret c7072 novas, reveladas no E7WC 2026, têm ficha manual com
`anunciado: true` e o nome oficial em inglês. O `nao_anunciado` (selo "Não
anunciado", nome provisório) fica para herói sem anúncio nenhum. A ficha manual
(data/timeline_official.json) também dá o nome em pt de quem ainda não está
em fonte nenhuma: o Sono Sem Sonhos saía sem nome em português.
"""
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_codex

OFICIAL = {
    "herois": {
        "sem_anuncio": {"codigo": "c9019", "nome": "X (New Version)", "nome_pt": "X (nova versão)",
                        "nao_anunciado": True, "ficha": {"nao_anunciado": True}},
        "normal": {"codigo": "c9020", "nome": "Y", "nome_pt": "Ípsilon", "ficha": {"role": "mage"}},
    },
    "artefatos": {"a": {"codigo": "efh99", "nome": "Z", "nome_pt": "Zê"}},
}


class NaoAnunciados(unittest.TestCase):
    def test_so_quem_tem_a_marca(self):
        with patch.object(e7_codex, "timeline_oficial", return_value=OFICIAL):
            self.assertEqual(admin._codigos_nao_anunciados(), {"c9019"})

    def test_ravi_e_sigret_foram_anunciadas(self):
        # reveladas no E7WC 2026: não são "não anunciadas"
        self.assertFalse({"c5019", "c7072"} & admin._codigos_nao_anunciados())
        _, anunciados = admin._estado_de_lancamento()
        self.assertIn("c7072", anunciados)
        nomes = {f["codigo"]: f["nome"] for f in e7_codex.timeline_oficial()["herois"].values()}
        self.assertEqual(nomes["c5019"], "Azure Blood Dancer Ravi")
        self.assertEqual(nomes["c7072"], "Scythe of Illusion Sigret")

    def test_ravi_e_anunciada_ate_o_banner_abrir(self):
        # a ficha entrou em 30/12/2026, uma semana antes do banner (07/01 às 03:00 UTC)
        abre = 1799290800
        oficial = e7_codex.timeline_oficial()
        for agora, anunciada in ((abre - 60, True), (abre + 60, False)):
            with patch.object(admin.time, "time", return_value=agora):
                novos, anunciados = admin._selos_de_lancamento({}, oficial, "herois")
            self.assertEqual("c5019" in anunciados, anunciada)
            self.assertEqual("c5019" in novos, not anunciada)

    def test_ficha_manual_completa_heroi_anunciado_sem_dados(self):
        # o e7codex a listava como anunciada, só com o nome, e ela ficava sem
        # elemento, classe e raridade no site
        vazio = {"c5019": {"nome": "Azure Blood Dancer Ravi", "anunciado": True}}
        with patch.object(e7_codex, "lancamentos", return_value=vazio), patch.object(e7_codex, "herois", return_value={}):
            ravi = admin._completar_com_o_compendio({})["Azure Blood Dancer Ravi"]
        self.assertEqual((ravi["rarity"], ravi["attribute"], ravi["role"], ravi["zodiac"]),
                         (5, "ice", "assassin", "scorpion"))

    def test_ravi_tem_ficha_status_e_imprint_no_otimizador(self):
        with admin.app.test_request_context("/api/heroi/x"), \
             patch.object(admin.indice, "herois", {"R": {"code": "c5019", "role": "assassin", "attribute": "ice"}}):
            ficha = admin._ficha_do_heroi("R")
        self.assertNotIn("anunciado", ficha)
        self.assertEqual(ficha["nome_pt"], "Ravi Névoa de Sangue Índigo")
        self.assertEqual([s["nome"] for s in ficha["habilidades"]],
                         ["Corrente Azul", "Sangue Congelado", "Prova de Existência"])
        self.assertEqual((ficha["status"]["atk"], ficha["status"]["spd"]), (1228, 113))
        self.assertEqual(admin._imprints_do_otimizador()["c5019"][0], "hp_pct")
        with patch.object(admin, "_api_base_cache", None), admin.app.test_request_context("/api/herois/base"):
            base = admin.api_herois_base().get_json()["c5019"]
        self.assertEqual((base["atk"], base["chc"], base["chd"], base["zodiaco"]), (1228, 23, 150, "scorpion"))

    def test_anunciado_manual_sai_quando_o_banner_abre(self):
        oficial = {"herois": {"x": {"codigo": "c9019", "anunciado": True}},
                   "itens": [{"inicio": 0, "herois": [{"id": "x", "novo": True}]}]}
        _, anunciados = admin._selos_de_lancamento({}, oficial, "herois")
        self.assertNotIn("c9019", anunciados)
        oficial["itens"] = []
        _, anunciados = admin._selos_de_lancamento({}, oficial, "herois")
        self.assertIn("c9019", anunciados)


class NomePtDaFichaManual(unittest.TestCase):
    def test_ficha_manual_completa_os_nomes(self):
        with patch.object(e7_codex, "timeline_oficial", return_value=OFICIAL), \
             patch.object(e7_codex, "_lido", return_value={}):
            nomes = e7_codex.nomes_pt()
        self.assertEqual(nomes["herois"].get("c9020"), "Ípsilon")
        self.assertEqual(nomes["artefatos"].get("efh99"), "Zê")

    def test_nome_oficial_passa_na_frente(self):
        def lido(caminho, _mtime):
            if caminho == str(e7_codex.ARQ_STOVE_PT):
                return {"artefatos": {"efh99": "Oficial"}}
            return {}
        with patch.object(e7_codex, "timeline_oficial", return_value=OFICIAL), \
             patch.object(e7_codex, "_lido", side_effect=lido):
            self.assertEqual(e7_codex.nomes_pt()["artefatos"]["efh99"], "Oficial")

    def test_sono_sem_sonhos_tem_nome_pt(self):
        self.assertEqual(e7_codex.nomes_pt()["artefatos"].get("efh31"), "Sono Sem Sonhos")


if __name__ == "__main__":
    unittest.main()
