"""Efeitos da ficha manual no mesmo formato do compêndio.

A ficha manual (data/timeline_official.json) cita o efeito da habilidade só
pelo nome em inglês. Sem id, descrição e arte, o termo marcado no texto não
ganhava ícone nem o cartão do efeito, e o selo embaixo da habilidade saía sem
descrição: Psyche, Nil, Moro, Yufine Coelhinha Máfia e Cecília Coelhinha Maid
ficavam diferentes dos heróis antigos. `e7_codex.completar_efeitos` completa
pelo nome; aqui também se confere que as fichas manuais de verdade casam.
"""
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_codex

PROVOCACAO = {"id": "stic_provoke", "nome": "Provoke", "texto": "Can only use basic skills.", "src": None}
VIGOR = {"id": "stic_att_up", "nome": "Increase Attack", "texto": "Increases Attack.", "src": None}
PRONTIDAO = {"id": "cmn_ab_up", "nome": "Increase Combat Readiness",
             "texto": "Increases the Combat Readiness of the target.", "src": "custom/cmn_ab_up"}
COMPENDIO = {"c0001": {"skills": [{"buff": [VIGOR], "debuff": [PROVOCACAO], "efeitos": [PRONTIDAO]}]}}


class CompletarEfeitos(unittest.TestCase):
    def setUp(self):
        e7_codex._efeitos_globais.cache_clear()
        e7_codex._comuns_globais.cache_clear()
        trava = patch.object(e7_codex, "herois", return_value=COMPENDIO)
        trava.start()
        self.addCleanup(trava.stop)
        self.addCleanup(e7_codex._comuns_globais.cache_clear)
        self.addCleanup(e7_codex._efeitos_globais.cache_clear)

    def test_nome_vira_o_efeito_do_compendio(self):
        skill = {"nome": "S3", "buff": [{"nome": "Increase Attack"}], "debuff": [{"nome": "Provoke"}],
                 "efeitos": [{"nome": "Increase Combat Readiness"}]}
        completa = e7_codex.completar_efeitos(skill)
        self.assertEqual(completa["buff"], [VIGOR])
        self.assertEqual(completa["debuff"], [PROVOCACAO])
        self.assertEqual(completa["efeitos"], [PRONTIDAO])
        self.assertTrue(e7_codex.icone_efeito(completa["debuff"][0]))
        # a ficha original não muda: o cache do arquivo é compartilhado
        self.assertEqual(skill["debuff"], [{"nome": "Provoke"}])

    def test_tipo_errado_nao_casa(self):
        # Provoke é debuff no compêndio: citado como buff, fica como veio
        completa = e7_codex.completar_efeitos({"buff": [{"nome": "Provoke"}]})
        self.assertEqual(completa["buff"], [{"nome": "Provoke"}])

    def test_efeito_que_o_compendio_nao_tem_fica_como_veio(self):
        proprio = {"nome": "Transcendent", "texto": "Efeito próprio do herói."}
        self.assertEqual(e7_codex.completar_efeitos({"buff": [proprio]})["buff"], [proprio])

    def test_o_que_a_ficha_traz_a_mais_fica_por_cima(self):
        completa = e7_codex.completar_efeitos({"debuff": [{"nome": "Provoke", "texto": "Texto da ficha."}]})
        self.assertEqual(completa["debuff"], [dict(PROVOCACAO, texto="Texto da ficha.")])

    def test_efeito_com_id_nao_e_trocado(self):
        proprio = {"id": "stic_outro", "nome": "Provoke", "texto": "", "src": None}
        self.assertEqual(e7_codex.completar_efeitos({"debuff": [proprio]})["debuff"], [proprio])

    def test_sufixo_de_categoria_nao_atrapalha(self):
        completa = e7_codex.completar_efeitos({"buff": [{"nome": "Increase Attack (Undispellable)"}]})
        self.assertEqual(completa["buff"], [VIGOR])


class FichasManuaisDeVerdade(unittest.TestCase):
    """Cada efeito citado nas fichas manuais do repositório existe no
    compêndio com o mesmo nome e tipo. Nome digitado errado não quebra nada,
    só tira o ícone em silêncio; por isso o teste."""

    def test_todo_efeito_citado_existe_no_compendio(self):
        if not e7_codex.herois():
            self.skipTest("sem o espelho do compêndio em cache/codex")
        faltando = []
        for chave, ficha in e7_codex.timeline_oficial().get("herois", {}).items():
            for i, skill in enumerate((ficha.get("ficha") or {}).get("skills") or []):
                completa = e7_codex.completar_efeitos(skill)
                for tipo in ("buff", "debuff", "efeitos"):
                    for b in completa.get(tipo) or []:
                        if not b.get("id") and not b.get("proprio"):
                            faltando.append(f"{chave} S{i + 1} {tipo}: {b.get('nome')}")
        self.assertEqual(faltando, [])

    # Efeito próprio do herói que ainda não tem nome em inglês conhecido: fica
    # colorido no texto, sem ícone e sem selo (Psyche S3).
    SEM_FICHA = {"Transcendente"}

    def test_termo_marcado_ganha_o_efeito_na_rota(self):
        """Todo ++buff++/--debuff-- do texto da ficha manual casa com um
        efeito: com ícone quando o compêndio o tem, como nos heróis antigos;
        sem ícone só o efeito próprio do herói (`proprio` na ficha)."""
        if not e7_codex.herois():
            self.skipTest("sem o espelho do compêndio em cache/codex")
        errados = []
        for url in ("/api/heroi/x", "/api/heroi/x?idioma=en"):
            with admin.app.test_request_context(url):
                for chave, ficha in e7_codex.timeline_oficial().get("herois", {}).items():
                    for i, skill in enumerate((ficha.get("ficha") or {}).get("skills") or []):
                        completa = e7_codex.completar_efeitos(skill)
                        pronta = admin._traduzir_skill(completa)
                        originais = (("texto", completa.get("texto_desperto") or completa.get("texto"), "efeitos_texto"),
                                     ("alma_texto", completa.get("alma_texto"), "efeitos_alma"))
                        for campo, original, lista in originais:
                            marcas = e7_codex.marcas_de_efeito(pronta[campo], comum=True)
                            achados = e7_codex.efeitos_no_texto(
                                original, pronta[campo], completa.get("buff"), completa.get("debuff"),
                                completa.get("efeitos") or [])
                            self.assertEqual(len(pronta[lista]), len(marcas), f"{chave} S{i + 1} {campo}")
                            for (tipo, termo), b in zip(marcas, achados):
                                if tipo == "comum" or termo in self.SEM_FICHA:
                                    continue
                                if not (b and (b.get("proprio") or e7_codex.icone_efeito(b))):
                                    errados.append(f"{url} {chave} S{i + 1} {campo}: {termo}")
        self.assertEqual(errados, [])

    def test_valor_sem_negrito_como_nos_antigos(self):
        """O texto dos antigos mostra o valor sem negrito; e um **{{variable}}**
        conta como marca e podia herdar o ícone do efeito do texto em inglês."""
        for chave, ficha in e7_codex.timeline_oficial().get("herois", {}).items():
            for skill in (ficha.get("ficha") or {}).get("skills") or []:
                for campo, texto in skill.items():
                    if isinstance(texto, str):
                        self.assertNotIn("**{{variable}}**", texto, f"{chave} {campo}")


class ArtefatoDaFichaManual(unittest.TestCase):
    def test_selo_de_efeito_traz_a_descricao(self):
        """O selo embaixo do efeito do artefato mostra a descrição ao passar
        o mouse; a ficha manual não traz `description`, o compêndio traz."""
        if not e7_codex.artefatos():
            self.skipTest("sem o espelho do compêndio em cache/codex")
        for chave, ficha in e7_codex.timeline_oficial().get("artefatos", {}).items():
            for b in admin._efeitos_comuns_artefato({}, ficha["codigo"]):
                if b.get("_id") in e7_codex._comuns_de_artefato(e7_codex._mtime(e7_codex.ARQ_ARTEFATOS)):
                    self.assertTrue(b.get("description"), f"{chave} {b.get('_id')}")
                    self.assertTrue(b.get("nome_pt"), f"{chave} {b.get('_id')}")

    def test_texto_so_em_portugues_conta_como_texto(self):
        """O Sono Sem Sonhos tem só o efeito em português: na grade em pt não
        leva o selo "sem texto"; em inglês leva, porque lá não há o que ler."""
        sono = next((a for a in e7_codex.timeline_oficial().get("artefatos", {}).values()
                     if a.get("efeito_pt") and not a.get("efeito_en")), None)
        if not sono or sono["codigo"] in e7_codex.artefatos():
            self.skipTest("nenhum artefato só da ficha manual com texto só em português")
        cliente = admin.app.test_client()
        # sem rede: a ficha manual entra na grade mesmo com o catálogo vazio
        with patch.object(admin.e7_api, "get_artifact_catalog", AsyncMock(return_value={})), \
             patch.object(admin, "_get_session", AsyncMock(return_value=None)):
            for url, esperado in (("/api/codex/artefatos", True), ("/api/codex/artefatos?idioma=en", False)):
                itens = {i["codigo"]: i for i in cliente.get(url).get_json()["itens"]}
                self.assertIs(itens[sono["codigo"]]["com_texto"], esperado, url)


if __name__ == "__main__":
    unittest.main()
