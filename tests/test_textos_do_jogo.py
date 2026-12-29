"""O texto oficial das habilidades e os números que o jogo diz só de uma."""
import json
import re
import unittest
from unittest.mock import patch

import admin
from e7 import e7_codex


class TextosDoJogo(unittest.TestCase):
    def setUp(self):
        self.catalogo = json.loads(e7_codex.ARQ_STOVE_PT.read_text(encoding="utf-8"))

    def _skill(self, **mais):
        return dict({"indice": 1, "nome": "Strike", "texto": "Has a {{variable}} chance to --stun--.",
                     "valores": [[0.04]], "recarga": 4, "melhorias": [], "buff": [],
                     "debuff": [{"id": "stic_stun", "nome": "Stun", "texto": "", "src": None}], "efeitos": []}, **mais)

    def _com(self, dados, en=False, **mais):
        with patch.object(e7_codex, "_lido", return_value={"habilidades": {"c1": {"1": dados}}}):
            return e7_codex.com_dados_do_jogo("c1", 1, self._skill(**mais), en)

    def test_texto_so_em_portugues_e_numero_nos_dois(self):
        dados = {"texto": "Tem {{variable}} de chance de **atordoar**.", "valores": [[0.05]], "recarga": 3}
        pt, en = self._com(dados), self._com(dados, en=True)
        self.assertEqual((pt["texto_pt"], pt["valores"], pt["recarga"]), (dados["texto"], [[0.05]], 3))
        self.assertNotIn("texto_pt", en)
        self.assertEqual((en["valores"], en["recarga"]), ([[0.05]], 3))

    def test_valor_de_outra_versao_nao_entra_no_ingles(self):
        dados = {"texto": "Ataca.", "valores": [], "so_pt": True, "buff": [], "debuff": [], "efeitos": []}
        self.assertEqual(self._com(dados, en=True)["valores"], [[0.04]])
        pt = self._com(dados)
        self.assertEqual((pt["valores"], pt["debuff"]), ([], []))

    def test_habilidade_sem_dado_proprio_volta_igual(self):
        skill = self._skill()
        self.assertIs(e7_codex.com_dados_do_jogo("c0000", 1, skill), skill)

    def test_catalogo_nao_leva_formula_do_cliente_nem_valor_sem_numero(self):
        textos = list(self.catalogo["traducoes"].values())
        for numeros in self.catalogo["habilidades"].values():
            for item in numeros.values():
                textos += [item[c] for c in ("nome", "texto", "alma_texto") if c in item]
                if "valores" in item:
                    self.assertEqual(item["texto"].count("{{variable}}"), len(item["valores"]), item)
        for t in textos:
            self.assertIsNone(re.search(r"[{}]|#[a-zA-Z_]+#|</?[^>]*>", t.replace("{{variable}}", "")), t)
        json.dumps(self.catalogo, allow_nan=False)

    def test_traducao_tem_as_mesmas_variaveis_do_ingles(self):
        for en, pt in self.catalogo["traducoes"].items():
            self.assertEqual(en.count("{{variable}}"), pt.count("{{variable}}"), en[:80])

    def test_efeito_com_nome_oficial_ganha_cor(self):
        # sem o espelho do compêndio (cache/codex fica fora do git) não há de
        # onde tirar os efeitos do jogo: os dois do teste bastam
        compendio = {"c1": {"skills": [{"buff": [], "debuff": [{"id": n, "nome": n, "texto": "", "src": None}
                                                               for n in ("Stun", "Restrict")]}]}}
        e7_codex._efeitos_globais.cache_clear()
        self.addCleanup(e7_codex._efeitos_globais.cache_clear)
        nomes = {"Stun": "Atordoar", "Restrict": "Restrição"}
        with patch.object(e7_codex, "herois", return_value=compendio), \
             patch.object(e7_codex, "pt", side_effect=lambda t: nomes.get(t, t)), \
             admin.app.test_request_context("/?idioma=pt"):
            for termo in ("Stun", "Restrict"):
                with self.subTest(termo):
                    nome = {"Stun": "atordoar", "Restrict": "conter"}[termo]
                    skill = self._skill(texto=f"Has a chance to --{termo.lower()}--.", texto_pt=f"Pode **{nome}**.",
                                        debuff=[{"id": "x", "nome": termo, "texto": "", "src": None}])
                    self.assertEqual(admin._traduzir_skill(skill)["texto"], f"Pode --{nome}--.")


if __name__ == "__main__":
    unittest.main()
