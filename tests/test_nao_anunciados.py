"""Herói vazado nos arquivos do jogo sem anúncio e nome pt da ficha manual.

O cliente de 10/12/2026 trouxe o rosto e a animação de duas versões novas
(Ravi c5019, Sigret c7072) sem nome, elemento, classe nem habilidade. Eles
entram com nome provisório e o selo "Não anunciado". A ficha manual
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

    def test_dados_reais_tem_os_dois_vazados(self):
        codigos = admin._codigos_nao_anunciados()
        self.assertLessEqual({"c5019", "c7072"}, codigos)
        for chave, ficha in e7_codex.timeline_oficial()["herois"].items():
            if ficha.get("codigo") in codigos:
                with self.subTest(chave=chave):
                    self.assertTrue(ficha.get("nome_pt"))
                    self.assertTrue((admin.STATIC_DIR / "jogo" / f"rosto_{ficha['codigo']}.webp").is_file())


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
