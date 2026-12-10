"""Herói da ficha manual que ainda não saiu, e nome pt da ficha manual.

O cliente de 10/12/2026 trouxe só o rosto e a animação de duas versões novas
(Ravi c5019, Sigret c7072). Primeiro entraram como "Não anunciado", com nome
provisório; depois se achou a revelação no E7WC 2026, e viraram anunciadas com
o nome oficial em inglês (`anunciado: true` na ficha). O `nao_anunciado` segue
para herói que aparecer no cliente antes de qualquer anúncio. A ficha manual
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
        "vazado": {"codigo": "c9019", "nome": "X (New Version)", "nome_pt": "X (nova versão)",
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
        # reveladas no E7WC 2026: não são "não anunciadas", e o selo é Anunciado
        self.assertFalse({"c5019", "c7072"} & admin._codigos_nao_anunciados())
        _, anunciados = admin._estado_de_lancamento()
        self.assertLessEqual({"c5019", "c7072"}, anunciados)
        nomes = {f["codigo"]: f["nome"] for f in e7_codex.timeline_oficial()["herois"].values()}
        self.assertEqual(nomes["c5019"], "Azure Blood Dancer Ravi")
        self.assertEqual(nomes["c7072"], "Scythe of Illusion Sigret")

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
