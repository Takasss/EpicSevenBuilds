"""Importação das builds pessoais, sem acesso à rede ou aos dados da conta."""
from copy import deepcopy
import base64
import json
from pathlib import Path
import tempfile
import unittest

from scripts.import_samuh_builds import montar_snapshot, salvar_snapshot


CATALOGO = {"Hero": {"code": "c1", "calculatedStatus": {
    "lv60SixStarFullyAwakened": {"atk":1000,"hp":5000,"def":500,"spd":100,
                                "chc":.15,"chd":1.5,"eff":0,"efr":0}}}}


def peca(dono="101", slot="Ring", **extra):
    return dict({"id":"item-privado", "ingameEquippedId":dono, "gear":slot,
                 "set":"SpeedSet", "f":"set_speed", "level":90,"enhance":15,"rank":"Epic",
                 "main":{"type":"AttackPercent","value":65},
                 "mainStatType":"att_rate", "mainStatValue":.65,
                 "substats":[{"type":"Speed","value":20,"modified":True}],
                 "informacaoPrivada":"não publicar"}, **extra)


def fonte(*items):
    return {"heroes":[{"id":101,"code":"c1","name":"nome não confiável"},
                       {"id":102,"code":"c1"}], "items":list(items)}


class SamuhTests(unittest.TestCase):
    def test_inventario_publica_livres_imagens_e_atributo_atual_sem_ids(self):
        from tests.png_falso import png
        dados = fonte(peca(imageId="ring", currentMain={"type":"AttackPercent","value":40}),
                      peca("0",id="item-livre-privado",imageId="ring"))
        url = "data:image/png;base64," + base64.b64encode(png()).decode()
        dados["assets"] = {"images":{"ring":{"dataUrl":url}}}
        original = deepcopy(dados)
        s = montar_snapshot(dados,CATALOGO,incluir_inventario=True)
        self.assertEqual(len(s["equipamentos"]),2)
        self.assertEqual(s["equipamentos"][0]["main_stat"]["value"],40)
        self.assertEqual(s["equipamentos"][0]["portador"],{"nome":"Hero","copia":1})
        self.assertFalse(s["equipamentos"][1]["equipado"])
        self.assertEqual(s["imagens"],{"ring":url})
        self.assertEqual(s["personagens"]["c1"]["copias"][0]["pecas"][0]["imagem"],"ring")
        self.assertEqual(dados,original)
        for private in ("item-privado","item-livre-privado","informacaoPrivada","ingameEquippedId"):
            self.assertNotIn(private,json.dumps(s))

    def test_imagens_saem_do_json_para_arquivos_com_hash(self):
        import hashlib
        from scripts.import_samuh_builds import externalizar_imagens
        from tests.png_falso import png
        bruto = png()
        dados = {"imagens":{"ring":"data:image/png;base64,"+base64.b64encode(bruto).decode(),
                            "ja_fora":"/static/samuh-pecas/ja_fora.png?v=abcdef"}}
        with tempfile.TemporaryDirectory() as pasta:
            externalizar_imagens(dados, Path(pasta)/"samuh-pecas")
            self.assertEqual((Path(pasta)/"samuh-pecas"/"ring.png").read_bytes(), bruto)
            self.assertEqual(dados["imagens"]["ring"],
                             "/static/samuh-pecas/ring.png?v="+hashlib.sha256(bruto).hexdigest()[:12])
            self.assertEqual(dados["imagens"]["ja_fora"], "/static/samuh-pecas/ja_fora.png?v=abcdef")
            self.assertNotIn("base64", json.dumps(dados))
            for ruim in ({"../x":"data:image/png;base64,"+base64.b64encode(bruto).decode()},
                         {"x":"data:image/png;base64,"+base64.b64encode(b"nao-png").decode()}):
                with self.assertRaises(ValueError):
                    externalizar_imagens({"imagens":ruim}, Path(pasta)/"samuh-pecas")
            self.assertEqual(sorted(p.name for p in (Path(pasta)/"samuh-pecas").iterdir()), ["ring.png"])

    def test_data_de_obtencao_vira_so_o_dia_e_invalida_fica_fora(self):
        # 1793317839 = 2026-10-29 23:50:39 UTC. Extrator: raw.ct; Fribbels: ct.
        dados = fonte(peca(raw={"ct":1793317839}), peca("0",id="b",ct=1793317839.0),
                      peca("0",id="c",ct="1793317839"), peca("0",id="d",ct=99), peca("0",id="e"))
        s = montar_snapshot(dados,CATALOGO,incluir_inventario=True)
        self.assertEqual([p.get("obtido_em") for p in s["equipamentos"]],
                         ["2026-10-29","2026-10-29",None,None,None])
        self.assertNotIn("1793317839",json.dumps(s))

    def test_imagem_invalida_e_duplicata_livre_rejeitadas(self):
        dados = fonte(peca(imageId="bad"))
        dados["assets"] = {"images":{"bad":{"dataUrl":"data:image/png;base64,aW52YWxpZA=="}}}
        with self.assertRaises(ValueError):
            montar_snapshot(dados,CATALOGO,incluir_inventario=True)
        with self.assertRaises(ValueError):
            montar_snapshot(fonte(peca("0"),peca("0")),CATALOGO,incluir_inventario=True)

    def test_peca_livre_sem_principal_fica_fora_e_equipada_derruba(self):
        sem_valor = {"main":{"type":"Attack","value":None}, "currentMain":{"type":"Attack","value":None},
                     "level":None}
        s = montar_snapshot(fonte(peca(), peca("0", id="livre", **sem_valor)), CATALOGO, incluir_inventario=True)
        self.assertEqual(len(s["equipamentos"]), 1)
        self.assertEqual(s["resumo"]["equipamentos_livres_sem_principal"], 1)
        with self.assertRaises(ValueError):
            montar_snapshot(fonte(peca(**sem_valor)), CATALOGO, incluir_inventario=True)

    def test_conversor_completo_entra_so_com_copias_equipadas_e_numeracao_do_inventario(self):
        from scripts.import_samuh_builds import enriquecer_com_conta
        s = montar_snapshot(fonte(peca(102)), CATALOGO, incluir_inventario=True)
        equipada = deepcopy(s["personagens"]["c1"]["copias"][0])
        equipada.update(copia=2, artefatos=[{"nome": "Aurius", "atributos": []}], imprint={"grau": "SSS", "modo": "proprio"})
        # cópia 1 do conversor completo é a de alimentação, sem nada equipado
        completo = {"personagens": {"c1": {"nome": "Hero", "copias": [
            {"copia": 1, "pecas": [], "artefatos": []}, equipada]}}, "imagens": {}}
        enriquecer_com_conta(s, deepcopy(completo))
        copias = s["personagens"]["c1"]["copias"]
        self.assertEqual([c["copia"] for c in copias], [1])
        self.assertEqual(copias[0]["artefatos"][0]["nome"], "Aurius")
        self.assertEqual(s["equipamentos"][0]["portador"], {"nome": "Hero", "copia": 1})
        self.assertEqual((s["resumo"]["copias_com_artefato"], s["resumo"]["imprints_com_modo"]), (1, 1))
        divergente = deepcopy(completo)
        divergente["personagens"]["c1"]["copias"][1]["pecas"][0]["main_stat"]["value"] = 1
        with self.assertRaises(ValueError):
            enriquecer_com_conta(montar_snapshot(fonte(peca(102)), CATALOGO, incluir_inventario=True), divergente)

    def importar(self, dados):
        return montar_snapshot(dados, CATALOGO, agora="2026-09-12T00:00:00+00:00")

    def test_vinculo_por_instancia_separa_copias_do_mesmo_personagem(self):
        s = self.importar(fonte(peca(), peca(102, id="outro", main={"type":"HealthPercent","value":65})))
        h = s["personagens"]["c1"]
        self.assertEqual(h["nome"], "Hero")
        self.assertEqual(len(h["copias"]), 2)
        self.assertEqual([c["pecas"][0]["main_stat"]["type"] for c in h["copias"]], ["att_rate","max_hp_rate"])

    def test_percentuais_modificacoes_e_referencia_preservados(self):
        s = self.importar(fonte(peca()))
        c = s["personagens"]["c1"]["copias"][0]
        self.assertEqual(c["pecas"][0]["main_stat"]["value"], 65)
        self.assertTrue(c["pecas"][0]["substats"][0]["modified"])
        self.assertEqual(c["atributos_referencia"]["atk"], 1650)
        self.assertEqual(c["atributos_referencia"]["spd"], 120)
        self.assertFalse(c["completa"])
        self.assertEqual(c["conjuntos"][0]["ativos"], 0)

    def test_pecas_livres_e_orfas_nao_sao_atribuidas_por_nome(self):
        s = self.importar(fonte(peca(), peca("0",id="livre",equippedByName="Hero"),
                               peca("999",id="orfa",equippedByName="Hero")))
        self.assertEqual(s["resumo"]["equipamentos_equipados"], 1)
        self.assertEqual(s["resumo"]["equipamentos_sem_vinculo"], 1)

    def test_alias_de_conjunto_novo(self):
        s = self.importar(fonte(peca(set="WarfareSet",f="set_opener")))
        c = s["personagens"]["c1"]["copias"][0]
        self.assertEqual(c["pecas"][0]["set"], "set_warfare")
        self.assertEqual(c["conjuntos"][0]["nome_en"], "Warfare")

    def test_seis_slots_ativam_set_e_build_completa(self):
        s = self.importar(fonte(*[peca(slot=slot,id=str(i)) for i,slot in
                            enumerate(["Weapon","Helmet","Armor","Necklace","Ring","Boots"],1)]))
        c = s["personagens"]["c1"]["copias"][0]
        self.assertTrue(c["completa"])
        self.assertEqual(c["conjuntos"][0]["ativos"], 1)
        self.assertEqual(c["atributos_referencia"]["spd"], 245)

    def test_nao_publica_ids_nem_campos_extras_e_nao_muda_a_fonte(self):
        dados = fonte(peca())
        original = deepcopy(dados)
        s = self.importar(dados)
        self.assertEqual(dados, original)
        serializado = json.dumps(s)
        for trecho in ('item-privado','ingameEquippedId','informacaoPrivada','nome não confiável'):
            self.assertNotIn(trecho, serializado)
        self.assertNotIn('id', s['personagens']['c1']['copias'][0])

    def test_duplicatas_rejeitadas(self):
        casos = [fonte(peca(),peca(slot="Boots")), fonte(peca(),peca(id="outra"))]
        repetido = fonte(peca())
        repetido["heroes"].append({"id":"101","code":"c1"})
        for dados in [*casos, repetido]:
            with self.subTest(dados=dados), self.assertRaises(ValueError):
                self.importar(dados)

    def test_slot_ou_valor_invalido_nao_vira_build_aparentemente_valida(self):
        for item in [peca(slot="banana"), peca(main={"type":"Speed","value":float("nan")}),
                     peca(main={"type":"Magic","value":50}), peca(main=None)]:
            with self.subTest(item=item), self.assertRaises(ValueError):
                self.importar(fonte(item))

    def test_gravacao_invalida_preserva_snapshot_anterior(self):
        with tempfile.TemporaryDirectory() as pasta:
            path = Path(pasta) / "builds.json"
            path.write_text('{"anterior":true}', encoding="utf-8")
            with self.assertRaises(ValueError):
                salvar_snapshot({"valor":float("nan")},path)
            self.assertEqual(json.loads(path.read_text()), {"anterior":True})
            self.assertEqual(len(list(Path(pasta).iterdir())), 1)
            salvar_snapshot(self.importar(fonte(peca())),path)
            self.assertEqual(json.loads(path.read_text(encoding="utf-8"))["resumo"]["equipamentos_equipados"],1)


if __name__ == "__main__":
    unittest.main()
