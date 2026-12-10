"""Regressões do importador de mídias, sem rede nem gravações."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from scripts import update_builds_media as midias


# `gerar` também lê a linha do tempo oficial (artefato de herói que o compêndio
# ainda não tem). Os testes que não tratam disso recebem uma vazia.
SEM_OFICIAL = {"data/timeline_official.json": {"artefatos": {}, "herois": {}}}


class MidiasTests(unittest.TestCase):
    def test_video_versionado_e_imagem_sao_reconhecidos(self):
        self.assertEqual(midias.caminho("assets/c2185_1/intimacy.webm?v=1780959170", video=True),
                         "c2185_1/intimacy.webm?v=1780959170")
        self.assertIsNone(midias.caminho("assets/c2185_1/intimacy.webm?v=1780959170"))
        self.assertEqual(midias.caminho("assets/c5112_1/intimacy.webp"), "c5112_1/intimacy.webp")
        for invalido in ("https://outro.com/a.webm", "assets/../segredo.mp4", "assets/a.webm?url=x", "assets/a.svg", "assets/a.mp4#x"):
            with self.subTest(invalido=invalido):
                self.assertIsNone(midias.caminho(invalido, video=True))

    def test_cache_distingue_personagens_e_versoes(self):
        self.assertNotEqual(midias.nome_video("c2185/intimacy.webm?v=1"), midias.nome_video("c2185/intimacy.webm?v=2"))
        self.assertNotEqual(midias.nome_miniatura("c2185/intimacy.webm?v=1"), midias.nome_miniatura("c5112/intimacy.webm?v=1"))
        self.assertEqual(midias.nome_miniatura("c5112_1/skill_sk_c5112_3.webp"), "builds_frame_c5112_1_skill_sk_c5112_3.webp")

    def test_rig_partido_preserva_webm_e_numero_da_habilidade(self):
        catalogos = {
            "cache/codex/artefatos.json": {"itens": {}},
            "cache/codex/nomes_pt.json": {},
            "cache/herodata.json": {"data": {"Rhianna and Luciella": {"code": "c2185"}, "Politis": {"code": "c5112"}}},
            # O alvo não é só o herodata: herói recém-lançado chega primeiro
            # pelo compêndio e o anunciado só pelo espelho de lançamentos.
            "cache/codex/herois.json": {"itens": {}},
            "cache/codex/lancamentos.json": {"itens": {}},
        }
        unidades = [
            {"id": "c2185", "kind": "unit", "pose": "assets/c2185/pose.png"},
            {"id": "c2185_1", "kind": "unit", "spine": [{}], "pose": "assets/c2185_1/pose.png",
             "intimacy": "assets/c2185_1/intimacy.webm?v=1780959170",
             "skills": ["assets/c2185_1/skill_sk_c2185_3_1.webp", "assets/c2185_1/skill_sk_c2185_3_2.webp"]},
            {"id": "c5112_1", "kind": "unit", "spine": [{}], "intimacy": "assets/c5112_1/intimacy.webp"},
        ]
        with patch.object(midias, "ler", side_effect=lambda f: {**SEM_OFICIAL, **catalogos}[f]):
            resultado = midias.gerar(unidades)["herois"]
        self.assertEqual(resultado["c2185"]["pose"], "c2185_1/pose.png")
        self.assertEqual(resultado["c2185"]["ilustracao_tipo"], "video")
        self.assertEqual([m["numero"] for m in resultado["c2185"]["habilidades"]], [3, 3])
        self.assertEqual(resultado["c5112"]["ilustracao"], "c5112_1/intimacy.webp")

    def test_heroi_fora_do_herodata_entra_pelo_compendio_e_pelo_anuncio(self):
        """O herodata do fribbels atrasa dias depois do lançamento, e foi por
        isso que Haru e Renoa ficaram sem galeria e sem artefato associado na
        ficha. O alvo tem de somar o compêndio e os anunciados."""
        catalogos = {
            # O artefato novo é gravado com `id` vazio, então só o nome casa —
            # e sem casar não há código, que é o que acende o link "Ver efeitos
            # do artefato" e traz o nome em português.
            "cache/codex/artefatos.json": {"itens": {
                "efw42": {"id": "", "name": "Custom-Made Power Anchor"}}},
            "cache/codex/nomes_pt.json": {"artefatos": {"efw42": "Âncora Poderosa Personalizada"}},
            "cache/herodata.json": {"data": {}},
            "cache/codex/herois.json": {"itens": {"c1192": {"name": "Haru"}}},
            "cache/codex/lancamentos.json": {"itens": {"c1191": {"anunciado": True},
                                                       "c9999": {"anunciado": False}}},
        }
        unidades = [
            {"id": "c1192", "kind": "unit", "spine": [{}], "pose": "assets/c1192/pose.png",
             "skills": ["assets/c1192/skill_sk_c1192_3.webp"],
             "signature_artifacts": [{"id": "art0251", "name": "Custom-Made Power Anchor",
                                      "rarity": 5, "art_full": "assets/_artifacts/art0251_fu.png"}]},
            {"id": "c1191_1", "kind": "unit", "spine": [{}], "pose": "assets/c1191_1/pose.png"},
            {"id": "c9999", "kind": "unit", "spine": [{}], "pose": "assets/c9999/pose.png"},
        ]
        with patch.object(midias, "ler", side_effect=lambda f: {**SEM_OFICIAL, **catalogos}[f]):
            resultado = midias.gerar(unidades)["herois"]
        self.assertEqual(resultado["c1192"]["pose"], "c1192/pose.png")
        associado = resultado["c1192"]["artefatos"][0]
        self.assertEqual(associado["nome"], "Custom-Made Power Anchor")
        self.assertEqual(associado["codigo"], "efw42")
        self.assertEqual(associado["nome_pt"], "Âncora Poderosa Personalizada")
        self.assertEqual(resultado["c1191"]["pose"], "c1191_1/pose.png")
        # lançado e ausente das três fontes não entra: o alvo é união, não tudo
        self.assertNotIn("c9999", resultado)

    def test_heroi_da_linha_do_tempo_oficial_mantem_a_pose(self):
        # 02/12/2026: o e7codex tirou o `data` da Cecília Coelhinha Maid (c5002)
        # e a rotina das 13h refez a lista de mídias sem ela: a ficha perdeu a
        # pose grande e caiu na faixa pequena, esticada. A Linha do Tempo
        # oficial já tinha o código dela.
        catalogos = {
            "cache/codex/artefatos.json": {"itens": {}},
            "cache/codex/nomes_pt.json": {},
            "cache/herodata.json": {"data": {}},
            "cache/codex/herois.json": {"itens": {}},
            "cache/codex/lancamentos.json": {"itens": {"c5002": {"anunciado": False, "data": ""}}},
            "data/timeline_official.json": {"artefatos": {}, "herois": {
                "bunny-girl-maid-cecilia": {"codigo": "c5002"}, "sem-codigo": {}}},
        }
        unidades = [{"id": "c5002", "kind": "unit", "spine": [{}], "pose": "assets/c5002/pose.png"}]
        with patch.object(midias, "ler", side_effect=catalogos.__getitem__):
            resultado = midias.gerar(unidades)["herois"]
        self.assertEqual(resultado["c5002"]["pose"], "c5002/pose.png")


    def test_ilustracao_aponta_para_o_video_leve_quando_ele_existe(self):
        import tempfile
        from pathlib import Path
        catalogos = {
            "cache/codex/artefatos.json": {"itens": {}},
            "cache/codex/nomes_pt.json": {},
            "cache/herodata.json": {"data": {"Rhianna and Luciella": {"code": "c2185"}}},
            "cache/codex/herois.json": {"itens": {}},
            "cache/codex/lancamentos.json": {"itens": {}},
        }
        unidades = [{"id": "c2185_1", "kind": "unit", "spine": [{}], "pose": "assets/c2185_1/pose.png",
                     "intimacy": "assets/c2185_1/intimacy.webm?v=1780959170"}]
        with tempfile.TemporaryDirectory() as tmp:
            raiz = Path(tmp)
            (raiz / "cache" / "assets").mkdir(parents=True)
            original = raiz / "cache" / "assets" / midias.nome_video("c2185_1/intimacy.webm?v=1780959170")
            original.write_bytes(b"x")
            with patch.object(midias, "ROOT", raiz), patch.object(midias, "ler", side_effect=lambda f: {**SEM_OFICIAL, **catalogos}[f]):
                sem_leve = midias.gerar(unidades)["herois"]["c2185"]["ilustracao_local"]
                midias.versao_leve_video(original).write_bytes(b"y")
                com_leve = midias.gerar(unidades)["herois"]["c2185"]["ilustracao_local"]
        self.assertEqual(sem_leve, f"/assets/icons/{original.name}")
        self.assertEqual(com_leve, f"/assets/icons/{original.stem}_1280.webm")


    def test_artefato_da_linha_do_tempo_oficial_entra_no_heroi_dele(self):
        oficial = {"herois": {"h1": {"codigo": "c9001"}},
                   "artefatos": {
                       "a1": {"codigo": "efz01", "heroi": "h1", "nome": "New Art",
                              "nome_pt": "Arte Nova", "raridade": 5},
                       "a2": {"codigo": "efz02", "heroi": "h1", "nome": "Known Art",
                              "nome_pt": "Arte Conhecida", "raridade": 4},
                       "a3": {"codigo": "efz03", "heroi": "ninguem", "nome": "Orphan",
                              "nome_pt": "Sem dono", "raridade": 3}}}
        herois = {"c9001": {"artefatos": [{"nome": "Known Art"}]}}
        sem_lista = {"itens": {}}
        arquivos = {"data/timeline_official.json": oficial, "cache/codex/lancamentos.json": sem_lista,
                    "cache/codex/herois.json": sem_lista}
        with patch.object(midias, "ler", side_effect=arquivos.__getitem__):
            midias.aplicar_artefatos_oficiais(herois)
        associados = herois["c9001"]["artefatos"]
        # o que já estava ganha código e nome em português, sem duplicar
        self.assertEqual(associados[0], {"nome": "Known Art", "codigo": "efz02", "nome_pt": "Arte Conhecida"})
        self.assertEqual(associados[1], {"codigo": "efz01", "nome": "New Art", "nome_pt": "Arte Nova",
                                         "raridade": 5, "arte_local": "/assets/icons/arti_db_efz01.webp"})
        self.assertEqual(len(associados), 2)             # artefato sem herói conhecido fica de fora

    def test_dono_anunciado_fora_dos_dados_oficiais_recebe_o_artefato(self):
        # A Cecília Coelhinha Maid (c5002) não está nos heróis oficiais; o
        # e7codex a lista como anunciada pelo apelido.
        oficial = {"herois": {}, "artefatos": {
            "covert-service": {"codigo": "efh30", "heroi": "bunny-girl-maid-cecilia", "nome": "Covert Service",
                               "nome_pt": "Serviço Oculto", "raridade": 5}}}
        arquivos = {"data/timeline_official.json": oficial,
                    "cache/codex/lancamentos.json": {"itens": {"c5002": {"apelido": "bunny-girl-maid-cecilia"}}},
                    "cache/codex/herois.json": {"itens": {}}}
        herois = {}
        # static/artefatos mora só no servidor: monta a carta num temporário
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        raiz = Path(tmp.name)
        (raiz / "static" / "artefatos").mkdir(parents=True)
        (raiz / "static" / "artefatos" / "arti_db_efh30.webp").write_bytes(b"RIFF")
        with patch.object(midias, "ler", side_effect=arquivos.__getitem__), \
             patch.object(midias, "ROOT", raiz):
            midias.aplicar_artefatos_oficiais(herois)
        art = herois["c5002"]["artefatos"][0]
        self.assertEqual((art["codigo"], art["nome_pt"]), ("efh30", "Serviço Oculto"))
        # a pasta de imagens local não tem a carta: vale a versionada
        self.assertEqual(art["arte_local"], "/static/artefatos/arti_db_efh30.webp")


if __name__ == "__main__":
    unittest.main()
