"""Otimizador que roda no navegador: motor da busca, leitura do arquivo de
equipamentos e o que o servidor entrega a ele.

O motor e o leitor são JavaScript puro (static/otimizador-motor.js e
static/otimizador-arquivo.js); aqui o Node os executa e o resultado é comparado
com a força bruta e com o cálculo em Python do `e7_optimizer`.
"""
import json
import random
import shutil
import subprocess
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from e7 import e7_optimizer as o
from tests.herodata_minimo import usar_se_faltar

RAIZ = Path(__file__).resolve().parent.parent
NODE = shutil.which("node")
CONJUNTOS = []      # como o servidor os entrega ao navegador; preenchido no setUpModule
FIXOS = {"att": (30, 200), "max_hp": (150, 1000), "def": (28, 150), "speed": (2, 24)}


def setUpModule():
    global CONJUNTOS
    usar_se_faltar()
    import admin
    CONJUNTOS = admin.app.test_client().get("/api/otimizador/opcoes").get_json()["conjuntos"]


def rodar(script, entrada, *args):
    r = subprocess.run([NODE, *script, *map(str, args)], input=json.dumps(entrada), capture_output=True,
                       text=True, encoding="utf-8", cwd=RAIZ, timeout=120)
    if r.returncode:
        raise AssertionError(r.stderr[-1500:])
    if r.stderr:
        raise AssertionError(r.stderr[:3000])
    return json.loads(r.stdout)


def js(expressao, dados=None):
    """Valor de uma expressão JavaScript com M (motor), A (leitor) e D (dados)."""
    codigo = ("const M=require('./static/otimizador-motor.js'),A=require('./static/otimizador-arquivo.js');"
              "const D=JSON.parse(require('fs').readFileSync(0,'utf8'));"
              f"console.log(JSON.stringify({expressao}))")
    return rodar(["-e", codigo], dados)


def inventario(por_slot=3, semente=9):
    """Peças com atributo principal de verdade em cada lugar e substats sorteados."""
    rng = random.Random(semente)
    principais = {"Weapon": ("att", 525), "Helm": ("max_hp", 2835), "Armor": ("def", 310),
                  "Necklace": ("cri_dmg", 70), "Ring": ("att_rate", 65), "Boot": ("speed", 45)}
    return [{"id": f"{slot}-{i}", "slot": slot, "set": rng.choice(["set_speed", "set_max_hp", "set_torrent", "set_cri"]),
             "level": 90, "enhance": 15, "grade": "Epic", "locked": False, "equipadoPor": None,
             "main_stat": {"type": principais[slot][0], "value": principais[slot][1]},
             "substats": [{"type": t, "value": rng.randrange(3, 20)} for t in ("speed", "att_rate", "max_hp_rate", "cri")]}
            for slot in o.SLOTS for i in range(por_slot)]


def pedido(**mudancas):
    return {"base": o.get_hero_base_stats("Ran"), "conjuntos": CONJUNTOS, "bonus": {}, "itens": inventario(), "heroi": "Ran",
            "filtros": {}, "ordenar": "dmg", "exigidos": [], "outros": True, "travados": True, "aprimoramento": 15,
            "reforjar": False, "melhores": 100, **mudancas}


def montar(**mudancas):
    """`montar` do motor, sem o problema já compilado (que não vira JSON)."""
    return js("(({problema,ctx,...m})=>({...m,pronto:!!problema}))(M.montar(D))", pedido(**mudancas))


@unittest.skipUnless(NODE, "o Node não está instalado")
class BuscaTests(unittest.TestCase):
    def test_busca_igual_a_forca_bruta(self):
        # uma semente por processo, em paralelo: 1.200 inventários em poucos segundos
        with ThreadPoolExecutor(4) as grupo:
            partes = list(grupo.map(lambda s: rodar(["tests/otimizador_oraculo.cjs"], CONJUNTOS, s, 300), (11, 222, 3333, 44444)))
        self.assertEqual(sum(p["falhas"] for p in partes), 0)
        self.assertEqual(sum(p["casos"] for p in partes), 1200)
        self.assertLess(sum(p["vazios"] for p in partes), 400, "quase todo caso ficou sem build: o sorteio não prova nada")

    def test_atributos_e_pontuacoes_iguais_ao_calculo_em_python(self):
        rng = random.Random(74)
        tipos = ["att", "att_rate", "max_hp", "max_hp_rate", "def", "def_rate", "speed", "cri", "cri_dmg", "acc", "res"]
        casos = []
        for _ in range(400):
            conjuntos = rng.sample([c["chave"] for c in CONJUNTOS], 3)
            itens = [{"slot": slot, "set": rng.choice(conjuntos), "level": 90, "enhance": 15,
                      "main_stat": {"type": rng.choice(tipos), "value": rng.randrange(20, 70)},
                      "substats": [{"type": t, "value": rng.randrange(*FIXOS.get(t, (4, 36)))} for t in rng.sample(tipos, 4)]}
                     for slot in o.SLOTS]
            bonus = {k: rng.randrange(0, 30) for k in rng.sample(["atk", "hp", "def", "spd", "chc", "chd", "eff", "efr", "atk_pct",
                                                                  "hp_pct", "def_pct", "atk_final_pct", "hp_final_pct", "def_final_pct"], 5)}
            casos.append({"base": o.get_hero_base_stats(rng.choice(["Ran", "Achates", "Abigail"])), "itens": itens, "bonus": bonus})
        veio = js("D.casos.map(c=>M.statsDaBuild(M.contexto(c.base,D.conjuntos,c.bonus),c.itens,false))",
                  {"casos": casos, "conjuntos": CONJUNTOS})
        for caso, build in zip(casos, veio):
            esperado = o.calculate_build_stats(caso["base"], caso["itens"], caso["bonus"])
            for campo in ("atk", "hp", "def", "spd", "chc", "chd", "eff", "efr", *o.METRICAS):
                self.assertEqual(build[campo], esperado[campo], (campo, caso))

    def test_porcentagem_vale_sobre_a_base_e_o_multiplicador_final_sobre_o_total(self):
        base = {"atk": 1000, "hp": 5000, "def": 500, "spd": 101, "chc": 15, "chd": 150, "eff": 0, "efr": 0}
        itens = [{"slot": s, "set": "set_att", "main_stat": {"type": "att_rate", "value": 10}, "substats": []} for s in o.SLOTS[:4]]
        bonus = {"atk": 100, "atk_pct": 20, "atk_final_pct": 30}
        self.assertEqual(o.calculate_build_stats(base, itens, bonus)["atk"], 2795)  # (1000 + 400 + 450 + 100 + 200) * 1,3
        self.assertEqual(js("M.statsDaBuild(M.contexto(D[0],D[1],D[2]),D[3],false).atk", [base, CONJUNTOS, bonus, itens]), 2795)


@unittest.skipUnless(NODE, "o Node não está instalado")
class EscolhasTests(unittest.TestCase):
    """O que as opções da tela tiram da busca e como cada impedimento é explicado."""

    def test_pedidos_que_nao_dao_para_buscar_dizem_o_motivo(self):
        for motivo, mudancas in {
            "limites": {"filtros": {"spd": {"min": 200, "max": 100}}},
            "conjuntos": {"exigidos": ["set_speed", "set_cri", "set_penetrate"]},
            "impossivel": {"filtros": {"spd": {"min": 9999, "max": None}}},
            "vazio": {"itens": [i for i in inventario() if i["slot"] != "Boot"]},
            "repetidos": {"itens": inventario() + inventario()[:1]},
            "bonus": {"bonus": {"atk_final_pct": -100}},
        }.items():
            with self.subTest(motivo=motivo):
                m = montar(**mudancas)
                self.assertEqual(m["erro"], motivo)
                self.assertFalse(m["pronto"])
        for ponta in ({"min": "Infinity"}, {"max": "-Infinity"}, {"min": "abc"}):
            self.assertEqual(montar(filtros={"spd": {"min": None, "max": None, **ponta}})["erro"], "limites")
        self.assertTrue(montar(filtros={"spd": {"min": 100, "max": "Infinity"}})["pronto"])
        alcance = montar(filtros={"spd": {"min": 9999, "max": None}})["impossivel"][0]
        self.assertEqual((alcance["campo"], alcance["pedido"]), ("spd", 9999))
        self.assertLess(alcance["alcanca"], 400)
        self.assertEqual(montar(itens=[i for i in inventario() if i["slot"] != "Boot"])["slots"], ["Boot"])

    def test_cada_opcao_tira_so_as_pecas_dela(self):
        itens = inventario()
        alvo = itens[0]
        for motivo, peca, mudancas in (
            ("travado", {"locked": True}, {"travados": False}),
            ("aprimoramento", {"enhance": 12}, {}),
            ("aprimoramento", {"level": 84}, {}),
            ("dono", {"equipadoPor": "Achates"}, {"outros": False}),
            ("dono", {"equipadoPor": "Achates"}, {"protegidos": ["Achates"]}),
            ("excluido", {}, {"excluidos": [alvo["id"]]}),
            ("conjunto", {"set": "set_rage"}, {"banidos": ["set_rage"]}),
            ("invalido", {"substats": [{"type": "speed", "value": None}]}, {}),
        ):
            with self.subTest(motivo=motivo, peca=peca):
                m = montar(itens=[{**alvo, **peca}, *itens[1:]], **mudancas)
                self.assertEqual({k: v for k, v in m["descartes"].items() if v}, {motivo: 1})
                self.assertEqual(m["porSlot"][alvo["slot"]], 2)
        # arquivo que não diz o aprimoramento não tem como ser barrado por ele
        self.assertEqual(sum(montar(itens=[{**alvo, "enhance": None}, *itens[1:]])["descartes"].values()), 0)
        # a mesma peça entra quando a opção que a tiraria está ligada
        self.assertEqual(sum(montar(itens=[{**alvo, "locked": True, "equipadoPor": "Achates"}, *itens[1:]])["descartes"].values()), 0)
        m = montar(mains={"Necklace": ["cri"], "Ring": [], "Boot": ["speed"]})
        self.assertEqual((m["erro"], m["slots"], m["descartes"]["principal"]), ("vazio", ["Necklace"], 3))

    def test_peca_do_proprio_heroi_nunca_e_de_outro(self):
        itens = inventario()
        itens[0]["equipadoPor"] = "Ran"
        self.assertEqual(montar(itens=itens, outros=False, protegidos=["Ran"])["descartes"]["dono"], 0)
        # com duas cópias do herói, a peça da outra cópia é de outro
        self.assertEqual(montar(itens=itens, outros=False, atuais=[])["descartes"]["dono"], 1)

    def test_manter_atuais_prende_os_lugares_ocupados_e_libera_os_vazios(self):
        itens = inventario()
        for i in itens:
            if i["id"] in ("Weapon-1", "Helm-0"):
                i["equipadoPor"] = "Ran"
        m = montar(itens=itens, manter=True)
        self.assertEqual((m["porSlot"]["Weapon"], m["porSlot"]["Helm"], m["porSlot"]["Ring"]), (1, 1, 3))
        self.assertEqual({s: p["id"] for s, p in m["equipadas"].items()}, {"Weapon": "Weapon-1", "Helm": "Helm-0"})
        self.assertIsNone(m["atual"], "com lugares vazios não existe build atual completa")

    def test_build_atual_sai_das_pecas_vestidas(self):
        itens = inventario()
        for i in itens:
            if i["id"].endswith("-1"):
                i["equipadoPor"] = "Ran"
        atual = montar(itens=itens)["atual"]
        vestidas = [i for i in itens if i["id"].endswith("-1")]
        self.assertEqual(atual["stats"]["cp"], o.calculate_build_stats(o.get_hero_base_stats("Ran"), vestidas)["cp"])

    def test_prioridade_corta_pelos_melhores_de_cada_lugar(self):
        itens = inventario(10)
        m = montar(itens=itens, prioridade={"spd": 3}, melhores=30)
        self.assertEqual(set(m["porSlot"].values()), {3})
        self.assertEqual(m["descartes"]["prioridade"], 42)
        ficaram = js("M.montar(D).pecas.flat().map(i=>i.id)", pedido(itens=itens, prioridade={"spd": 3}, melhores=30))
        for slot in o.SLOTS:
            velocidades = sorted((i["substats"][0]["value"] for i in itens if i["slot"] == slot), reverse=True)
            usadas = [i["substats"][0]["value"] for i in itens if i["slot"] == slot and i["id"] in ficaram]
            self.assertEqual(sorted(usadas, reverse=True), velocidades[:3])
        # sem prioridade marcada o corte não vale: não há como dizer o que é melhor
        self.assertEqual(montar(itens=itens, melhores=30)["descartes"]["prioridade"], 0)

    def test_reforja_so_em_peca_85_mais_15(self):
        peca = {"slot": "Boot", "set": "set_speed", "level": 85, "enhance": 15, "grade": "Epic", "main_stat": {"type": "speed", "value": 40},
                "substats": [{"type": "speed", "value": 8, "n": 2}, {"type": "att_rate", "value": 8, "n": 1}]}
        v = js("D.map(p=>M.valoresDaPeca(p,true))", [peca, {**peca, "level": 88}, {**peca, "enhance": 14}])
        self.assertEqual([x["reforjada"] for x in v], [True, False, False])
        self.assertEqual(v[0]["principal"]["value"], 45)
        self.assertEqual([s["value"] for s in v[0]["substats"]], [9, 9])
        self.assertEqual(v[1]["principal"]["value"], 40)
        self.assertEqual([s["value"] for s in v[1]["substats"]], [8, 8])


@unittest.skipUnless(NODE, "o Node não está instalado")
class ArquivoTests(unittest.TestCase):
    def ler(self, texto):
        return js("A.converter(D)", texto)

    def test_mesmos_nomes_que_o_python_reconhece(self):
        stats = dict(o.STAT_NAME_MAP)
        veio = js("[D[0].map(A.nomeStat),D[1].map(A.nomeSet),D[2].map(A.nomeSlot)]", [list(stats), list(o.SET_MAP), list(o.SLOT_MAP)])
        self.assertEqual(dict(zip(stats, veio[0])), stats)
        self.assertEqual(dict(zip(o.SET_MAP, veio[1])), dict(o.SET_MAP))
        self.assertEqual(dict(zip(o.SLOT_MAP, veio[2])), dict(o.SLOT_MAP))
        self.assertLessEqual({c[1] for c in o.CONJUNTOS}, set(o.SET_MAP.values()), "conjunto sem nome de arquivo em SET_MAP (docs/OPTIMIZER.md)")

    def test_export_completo_traz_copias_donos_bonus_e_aumentos(self):
        arquivo = {"heroes": [
            {"name": "Ran", "id": "1", "bonusAtk": 100, "aeiAtk": 50, "bonusAtkPercent": 10, "aeiAtkPercent": 5, "finalAtkMultiplier": 20,
             "equipment": {"Boots": {"id": "b1"}}},
            {"name": "Ran", "id": "2", "bonusAtk": 300}, {"name": "", "id": "3"}],
            "items": [
                {"id": "b1", "gear": "Boots", "set": "SpeedSet", "level": 85, "enhance": 15, "rank": "Epic",
                 "main": {"type": "Speed", "value": 40},
                 "substats": [{"type": "CriticalHitChancePercent", "value": 9, "rolls": 3}, {"type": "Attack", "value": 40, "rolls": 1, "modified": True}]},
                {"id": "a1", "gear": "Weapon", "set": "AttackSet", "ingameEquippedId": "2", "locked": True, "main": {"type": "Attack", "value": 525},
                 "substats": [{"type": "Speed", "value": "nada"}]},
                {"id": "x", "gear": "Pet"}, None]}
        r = self.ler("\ufeff" + json.dumps(arquivo))
        self.assertEqual([c["id"] for c in r["herois"]["Ran"]["copias"]], ["1", "2"])
        bonus = r["herois"]["Ran"]["copias"][0]["bonus"]
        self.assertEqual((bonus["atk"], bonus["atk_pct"], bonus["atk_final_pct"]), (150, 15, 20))
        bota, arma = r["itens"]
        self.assertEqual((bota["slot"], bota["set"], bota["equipadoPor"], bota["equippedById"]), ("Boot", "set_speed", "Ran", "1"))
        self.assertEqual(bota["substats"], [{"type": "cri", "value": 9, "n": 3}, {"type": "att", "value": 40, "n": 1, "gema": True}])
        self.assertEqual((arma["equippedById"], arma["locked"], arma["enhance"]), ("2", True, None))
        self.assertIsNone(arma["substats"][0]["value"], "valor ilegível fica marcado para o motor deixar a peça de fora")
        self.assertEqual(r["herois"]["Ran"]["copias"][1]["equipados"], ["a1"])

    def test_porcentagem_escrita_no_nome_separa_do_valor_fixo(self):
        r = self.ler(json.dumps([{"slot": "arma", "set": "velocidade", "main": ["Ataque", 525], "substats": [["Attack %", 12], ["Vida", 200]]}]))
        self.assertEqual([s["type"] for s in r["itens"][0]["substats"]], ["att_rate", "max_hp"])
        self.assertIsNone(r["herois"])

    def test_nivel_e_aprimoramento_escritos_como_texto(self):
        base = {"slot": "Ring", "set": "SpeedSet", "main": ["Speed", "45"], "substats": []}
        r = self.ler(json.dumps([{**base, "level": "88", "enhance": "12"}, {**base, "level": "abc", "enhance": "abc"}]))
        self.assertEqual([(i["level"], i["enhance"], i["main_stat"]["value"]) for i in r["itens"]], [(88, 12, 45), (90, None, 45)])

    def test_tabela_em_texto_e_json_no_meio_do_texto(self):
        r = self.ler("slot;set;principal;valor;sub;v\nBota;Velocidade;Velocidade;45;Ataque %;12;Vida;300\nlinha solta\n")
        self.assertEqual(len(r["itens"]), 1)
        self.assertEqual(r["itens"][0]["main_stat"], {"type": "speed", "value": 45})
        self.assertEqual(r["itens"][0]["substats"], [{"type": "att_rate", "value": 12}, {"type": "max_hp", "value": 300}])
        r = self.ler('Minhas peças:\n[{"slot":"Ring","set":"HealthSet","main":["Health",2700],"substats":[]}]\nfim')
        self.assertEqual((r["itens"][0]["slot"], r["itens"][0]["set"]), ("Ring", "set_max_hp"))

    def test_tabela_com_a_primeira_coluna_vazia(self):
        r = self.ler("\tslot\tset\tprincipal\tvalor\n\tWeapon\tSpeed\tAttack\t500\tSpeed\t4\n\tHelm\tSpeed\tHealth\t2700\n")
        self.assertEqual([i["slot"] for i in r["itens"]], ["Weapon", "Helm"])

    def test_dono_escrito_como_undefined_e_peca_livre(self):
        for livre in ("undefined", "null", "None", "0", 0, "", None):
            with self.subTest(livre=livre):
                r = self.ler(json.dumps({"items": [{"id": "1", "gear": "Boots", "ingameEquippedId": livre, "main": {"type": "Speed", "value": 45}}]}))
                self.assertEqual((r["itens"][0]["equippedById"], r["itens"][0]["equipadoPor"]), ("", None))

    def test_arquivo_sem_pecas_nao_quebra(self):
        for texto in ("", "oi", "{}", "[]", "null", "[1,2]", '{"items":{}}', "{quebrado"):
            with self.subTest(texto=texto):
                self.assertEqual(self.ler(texto)["itens"], [])


class ServidorTests(unittest.TestCase):
    def setUp(self):
        import admin
        self.admin, self.cliente = admin, admin.app.test_client()

    def test_opcoes_levam_as_regras_que_o_navegador_usa(self):
        r = self.cliente.get("/api/otimizador/opcoes")
        self.assertEqual(r.status_code, 200)
        d = r.get_json()
        json.dumps(d, allow_nan=False)
        self.assertEqual(len(d["conjuntos"]), len(o.CONJUNTOS))
        por_chave = {c["chave"]: c for c in d["conjuntos"]}
        self.assertEqual(por_chave["set_att"]["pct_base"], {"atk": 0.45})
        self.assertEqual(por_chave["set_speed"]["pct_base"], {"spd": 0.25})
        self.assertEqual(por_chave["set_cri"]["flat"], {"chc": 12})
        for retrato in d["retratos"].values():
            self.assertTrue(0 < retrato["x"] < 1)

    def test_busca_antiga_manda_recarregar_a_pagina(self):
        for idioma, trecho in (("pt", "Recarregue a página"), ("en", "Reload the page")):
            r = self.cliente.post(f"/api/otimizador/buscar?idioma={idioma}", json={"heroi": "Ran"})
            self.assertEqual(r.status_code, 410)
            self.assertIn(trecho, r.get_json()["erro"])


if __name__ == "__main__":
    unittest.main()
