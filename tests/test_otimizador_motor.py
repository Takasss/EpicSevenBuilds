"""Otimizador que roda no navegador: motor da busca, leitura do arquivo de
equipamentos e o que o servidor entrega a ele.

O motor e o leitor são JavaScript puro (static/otimizador-motor.js e
static/otimizador-arquivo.js); aqui o Node os executa e o resultado é comparado
com a força bruta e com o cálculo em Python do `e7_optimizer`.
"""
import json
import math
import random
import shutil
import subprocess
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from e7 import e7_habilidades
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


def dano_esperado(efeitos, alvo, stats, itens):
    """O número da habilidade com esta build, pela fórmula de docs/OPTIMIZER.md."""
    if not efeitos:
        return 0
    e = efeitos[0].get
    ataque = stats["atk"] * (1 + alvo["ataque"])
    if e("tipo") != "dano":
        return ataque * e("atk", 0) + stats["hp"] * e("hp", 0) + stats["def"] * e("def", 0)
    quantas = lambda chave: sum(i["set"] == chave for i in itens)
    defesa = alvo["defesa"] * (0.3 if alvo["quebrada"] else 1)
    resta = (1 - e("penetra", 0)) * (0.85 if quantas("set_penetrate") >= 2 and e("alvos") == 1 else 1)
    causado = 1 + e("aumento", 0) + stats["spd"] * e("spd", 0) + 0.3 * (quantas("set_rage") // 4) + 0.1 * (quantas("set_torrent") // 2)
    critico = min(stats["chd"] / 100 + alvo["critico"], 3.5) + e("dano_critico", 0)
    chance = 0 if not e("critico") else 1 if "critico" == alvo["golpe"] or e("critico") == "sempre" else min(stats["chc"], 100) / 100
    golpe = (ataque * e("rate") + stats["hp"] * e("hp", 0) + stats["def"] * e("def", 0)) * 1960 / (1050 + 3.5 * defesa * resta)
    golpe *= e("pow") * (1 + e("melhoria")) * causado * (1.1 if alvo["elemento"] else 1) * (1.15 if alvo["marcado"] else 1) * (chance * critico + 1 - chance)
    adicional = ataque * e("extra_atk", 0) + stats["hp"] * e("extra_hp", 0) + stats["def"] * e("extra_def", 0)
    return golpe + adicional * 1960 / (1050 + 3.5 * defesa * 0.3)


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

    def test_busca_com_gemas_igual_a_forca_bruta(self):
        # aqui a força bruta também tenta todas as trocas de substat que o jogo aceita
        with ThreadPoolExecutor(4) as grupo:
            partes = list(grupo.map(lambda s: rodar(["tests/otimizador_oraculo.cjs"], CONJUNTOS, s, 300, "gemas"), (5, 66, 777, 8888)))
        self.assertEqual(sum(p["falhas"] for p in partes), 0)
        self.assertEqual(sum(p["casos"] for p in partes), 1200)
        self.assertLess(sum(p["vazios"] for p in partes), 400, "quase todo caso ficou sem build: o sorteio não prova nada")

    def test_dano_por_habilidade_igual_a_conta_escrita_em_python(self):
        rng = random.Random(41)
        casos = []
        for _ in range(300):
            def efeito():
                tipo = rng.choice(["dano", "dano", "dano", "cura", "barreira"])
                escalas = {k: round(rng.uniform(0.05, 1.5), 3) for k in rng.sample(["atk", "hp", "def"], rng.randrange(1, 3))}
                if tipo != "dano":
                    return {"tipo": tipo, **escalas}
                extras = {"spd": 0.00075, "penetra": 0.5, "dano_critico": 0.2, "aumento": 0.3, "extra_atk": 0.6, "extra_hp": 0.1, "extra_def": 1.4}
                return {"tipo": tipo, **escalas, "rate": round(rng.uniform(0.5, 2), 2), "pow": rng.choice([0.8, 0.9, 0.95, 1]),
                        "melhoria": rng.choice([0.3, 0.35, 0.4]), "alvos": rng.choice([1, 3]), "critico": rng.choice([True, True, True, False, "sempre"]),
                        **{k: extras[k] for k in rng.sample(list(extras), rng.randrange(0, 4))}}
            conjuntos = rng.sample(["set_rage", "set_torrent", "set_penetrate", "set_cri_dmg", "set_speed"], 3)
            casos.append({
                "hab": [[efeito()], [efeito()], None],
                "alvo": {"defesa": rng.randrange(0, 3000), "quebrada": rng.random() < 0.5, "marcado": rng.random() < 0.5, "elemento": rng.random() < 0.5,
                         "ataque": rng.choice([0, 0.5]), "critico": rng.choice([0, 0.7]), "golpe": rng.choice(["medio", "critico"])},
                "itens": [{"slot": slot, "set": rng.choice(conjuntos), "level": 90, "enhance": 15, "main_stat": {"type": "att", "value": 500},
                           "substats": [{"type": t, "value": rng.randrange(*FIXOS.get(t, (4, 60)))} for t in rng.sample(["att", "max_hp", "def", "speed", "cri", "cri_dmg"], 4)]}
                          for slot in o.SLOTS]})
        veio = js("D.casos.map(c=>M.statsDaBuild(M.contexto(D.base,D.conjuntos,{},M.danoDasHabilidades(c.hab,c.alvo,[])),c.itens,false))",
                  # base redonda e substats fixos: os atributos saem inteiros, e a conta tem que bater até a unidade
                  {"casos": casos, "conjuntos": CONJUNTOS, "base": {"atk": 1000, "hp": 5000, "def": 500, "spd": 100, "chc": 15, "chd": 150, "eff": 0, "efr": 0}})
        for caso, build in zip(casos, veio):
            for campo, efeitos in zip(("s1", "s2", "s3"), caso["hab"]):
                self.assertEqual(build[campo], math.floor(dano_esperado(efeitos, caso["alvo"], build, caso["itens"]) + 1e-8), (campo, caso))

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
class GemasTests(unittest.TestCase):
    PECA = {"slot": "Weapon", "set": "set_speed", "level": 88, "enhance": 15, "main_stat": {"type": "att", "value": 515},
            "substats": [{"type": "speed", "value": 4, "n": 1}, {"type": "cri", "value": 9, "n": 2}, {"type": "acc", "value": 7, "n": 1}, {"type": "max_hp", "value": 180, "n": 1}]}

    def trocas(self, peca=None, **gema):
        return js("M.trocasDaPeca(D[0],D[1])", [{**self.PECA, **(peca or {})}, {"max": 1, "tipo": "maior", "valor": 0.5, "preservar": [], **gema}])

    def test_so_entra_o_que_o_jogo_aceita_na_peca(self):
        novos = {x["para"]["type"] for x in self.trocas()}
        self.assertEqual(novos & {"def", "def_rate"}, set(), "arma não tem Defesa")
        self.assertNotIn("att", novos, "não repete o atributo principal")
        self.assertIn("att_rate", novos, "fixo e porcentagem são atributos diferentes")
        for x in self.trocas():
            outros = {s["type"] for i, s in enumerate(self.PECA["substats"]) if i != x["i"]}
            self.assertNotIn(x["para"]["type"], outros, "não repete outro substat")

    def test_valor_sai_da_tabela_pelo_numero_de_aumentos(self):
        def valor(i, entra, peca=None, **gema):
            return next(x["para"]["value"] for x in self.trocas(peca, **gema) if x["i"] == i and x["para"]["type"] == entra)
        # gema maior de Ataque%: 4 a 8 no valor inicial, 7 a 11 com um aumento
        self.assertEqual([valor(0, "att_rate", valor=v) for v in (0, 0.5, 1)], [4, 6, 8])
        self.assertEqual([valor(1, "att_rate", valor=v) for v in (0, 0.5, 1)], [7, 9, 11])
        self.assertEqual(valor(0, "att_rate", tipo="menor", valor=1), 5)
        self.assertEqual(valor(0, "att_rate", tipo="epica", valor=0), 8, "a épica dá sempre o maior valor")
        # na peça já reforjada o valor novo vem com o ganho da reforja
        self.assertEqual(valor(1, "att_rate", {"level": 90}, valor=1), 14)

    def test_depois_da_primeira_gema_so_o_mesmo_substat_muda(self):
        subs = [dict(s) for s in self.PECA["substats"]]
        subs[2]["gema"] = True
        self.assertEqual({x["i"] for x in self.trocas({"substats": subs})}, {2})

    def test_mesmo_atributo_so_quando_sobe_e_o_protegido_nao_vira_outro(self):
        def de_velocidade(valor):
            subs = [{"type": "speed", "value": valor, "n": 1}, *self.PECA["substats"][1:]]
            return [x for x in self.trocas({"substats": subs}, valor=1, preservar=["speed"]) if x["i"] == 0]
        self.assertEqual([x["para"]["value"] for x in de_velocidade(2)], [4])
        self.assertEqual(de_velocidade(4), [])

    def test_peca_que_nao_aceita_gema_fica_sem_troca(self):
        sem_n = [{k: v for k, v in s.items() if k != "n"} for s in self.PECA["substats"]]
        for peca in ({"enhance": 12}, {"level": 70}, {"substats": sem_n}):
            with self.subTest(peca=peca):
                self.assertEqual(self.trocas(peca), [])

    def buscas(self, voltas, por_slot, *gemas, **mudancas):
        """Uma busca atrás da outra no mesmo processo, uma para cada número de gemas: quantas builds cada uma testou."""
        itens = inventario(por_slot)
        for i, item in enumerate(itens):
            item["substats"] = [{**s, "n": 1 + (i + q) % 3} for q, s in enumerate(item["substats"])]
        return js("D.gemas.map(max=>{const m=M.montar({...D.p,gemas:{max,tipo:'maior',valor:.5,preservar:[]}}),P=M.preparar(m.problema),e=M.novoEstado(P),h=M.novoTopo(5);"
                  "for(let v=0;v<D.voltas&&!M.fatia(P,e,h,0,1,20000);v++);return h.testadas})",
                  {"p": pedido(itens=itens, **mudancas), "gemas": gemas, "voltas": voltas})

    def test_procurar_trocas_conta_no_limite_de_trabalho(self):
        # sem isto uma volta do trabalhador passava de dez segundos, e o Parar só valia depois dela
        self.assertLess(self.buscas(1, 12, 6, ordenar="cp")[0], 1500)

    # o que um aumento de cada substat dá, mais ou menos
    FAIXA = {"att_rate": 6, "max_hp_rate": 6, "def_rate": 6, "acc": 6, "res": 6, "cri": 4, "cri_dmg": 5, "speed": 3, "att": 40, "def": 31, "max_hp": 180}

    def test_escolher_as_trocas_de_uma_build_e_rapido(self):
        # uma build com seis gemas não pode ser interrompida no meio: já levou sete segundos no Poder.
        # Doze delas levam 0,3 s; antes de medir de novo a cada peça, levavam 7,5 s.
        pedidos = []
        for semente in range(1, 13):
            rng, itens = random.Random(semente), inventario(1, semente)
            for item in itens:
                tipos = rng.sample([t for t in self.FAIXA if t != item["main_stat"]["type"]], 4)
                item["substats"] = [{"type": t, "value": self.FAIXA[t] * n, "n": n} for t, n in ((t, rng.randrange(1, 4)) for t in tipos)]
            pedidos.append(pedido(itens=itens, ordenar="cp", gemas={"max": 6, "tipo": "maior", "valor": 0.5, "preservar": []}))
        ms = js("D.reduce((soma,p)=>{const P=M.preparar(M.montar(p).problema),e=M.novoEstado(P),h=M.novoTopo(1),t=performance.now();"
                "M.fatia(P,e,h,0,1,1e9);if(h.n!==1)throw Error('sem build');return soma+performance.now()-t},0)", pedidos)
        self.assertLess(ms, 3000)

    def test_maximo_num_atributo_tambem_corta_as_trocas(self):
        # sem isso, a busca vasculhava até o fim as trocas de builds que nunca caberiam no máximo, e o Parar esperava
        rng, itens = random.Random(5), inventario(40, 5)
        for item in itens:
            if item["slot"] == "Ring":
                item["main_stat"]["type"] = rng.choice(["att_rate", "max_hp_rate", "def_rate"])
            tipos = rng.sample([t for t in self.FAIXA if t != item["main_stat"]["type"]], 4)
            item["substats"] = [{"type": t, "value": self.FAIXA[t] * n, "n": n} for t, n in ((t, rng.randrange(1, 4)) for t in tipos)]
        for atributo, maximo in (("atk", 1800), ("def", 700), ("chc", 50)):
            conta = pedido(itens=itens, ordenar="cp", filtros={atributo: {"min": None, "max": maximo}},
                           gemas={"max": 6, "tipo": "maior", "valor": 0.5, "preservar": ["speed"]})
            ms = js("(()=>{const P=M.preparar(M.montar(D).problema),L=M.novaLargada(P,0),c=M.novoCaderno(100);let pior=0;"
                    "for(let i=0;i<30;i++){const t=performance.now();M.rodarLargada(P,L,t,c.guarda);pior=Math.max(pior,performance.now()-t)}return pior})()", conta)
            self.assertLess(ms, 700, atributo)   # leva menos de 100 ms; antes, de 1.200 a 4.200

    def test_busca_com_menos_gemas_nao_atrapalha_a_seguinte(self):
        filtros = {"spd": {"min": 170, "max": None}}
        depois = self.buscas(9999, 5, 1, 4, filtros=filtros)[1]
        self.assertEqual(self.buscas(9999, 5, 4, filtros=filtros), [depois])


class HabilidadesTests(unittest.TestCase):
    """Multiplicadores do catálogo e do compêndio no formato do navegador."""

    def test_junta_catalogo_e_compendio(self):
        heroi = {"skills": {
            "S1": {"hitTypes": ["crit", "normal"], "rate": 0.9, "pow": 0.9, "targets": 1, "selfSpdScaling": 0.00075},
            "S2": {"hitTypes": [], "options": [{"name": "S2 heal", "selfHpScaling": 0.15}, {"name": "S2 barrier", "selfAtkScaling": 0.7}]},
            "S3": {"hitTypes": ["crit", "normal"], "rate": 1.6, "pow": 1, "targets": 4, "penetration": 0.5}}}
        ficha = {"skills": [
            {"indice": 1, "melhorias": [{"campo": "enh_damage_dealt", "valor": 0.1}, {"campo": "enh_effect_chance", "valor": 0.5}, {"campo": "enh_damage_dealt", "valor": 0.3}]},
            {"indice": 3, "texto": "This attack cannot trigger a critical hit.", "multiplicadores": "Additional damage: 60% of caster's Attack"}]}
        s1, s2, s3 = e7_habilidades.do_heroi(heroi, ficha)
        self.assertEqual(s1, [{"tipo": "dano", "rate": 0.9, "pow": 0.9, "spd": 0.00075, "melhoria": 0.4, "alvos": 1, "critico": True}])
        self.assertEqual(s2, [{"tipo": "cura", "hp": 0.15}, {"tipo": "barreira", "atk": 0.7}])
        self.assertEqual((s3[0]["critico"], s3[0]["penetra"], s3[0]["extra_atk"], s3[0]["alvos"]), (False, 0.5, 0.6, 4))

    GOLPE = {"hitTypes": ["crit", "normal"], "rate": 1, "pow": 1, "targets": 1}

    def efeitos(self, bruto, ficha, n=1, codigo="c9999"):
        return e7_habilidades.do_heroi({"code": codigo, "skills": {f"S{n}": bruto}}, {"skills": [{"indice": n, **ficha}]})[n - 1]

    def test_golpe_que_sempre_da_critico(self):
        sempre = "Attacks the enemy. **A successful attack** always results in a **critical hit**."
        self.assertEqual(self.efeitos(self.GOLPE, {"texto": sempre})[0]["critico"], "sempre")
        # a frase que fala do golpe extra não vale para o golpe comum
        for frase in ("A successful attack always results in a critical hit.", "Cannot trigger a critical hit."):
            self.assertIs(self.efeitos(self.GOLPE, {"texto": f"Attacks the enemy.\n**Outro Golpe** (++gains 1 Soul++): Attacks. **{frase}**"})[0]["critico"], True)
        self.assertIs(self.efeitos(self.GOLPE, {"texto": sempre, "passiva": True}, 2)[0]["critico"], "sempre")

    def test_vida_do_alvo_nao_conta_como_a_do_personagem(self):
        bruto = {**self.GOLPE, "selfHpScaling": 0.07}
        self.assertNotIn("hp", self.efeitos(bruto, {"texto": "Damage dealt increases proportional to the **target\u2019s max Health**."})[0])
        self.assertEqual(self.efeitos(bruto, {"texto": "Barrier from the target's max Health. Damage increases with the **caster's max Health**."})[0]["hp"], 0.07)
        cura = {"options": [{"name": "S3 heal", "selfHpScaling": 0.2, "selfAtkScaling": 0.3}]}
        self.assertEqual(self.efeitos(cura, {"texto": "Heals proportional to the ally's max Health."}, 3), [{"tipo": "cura", "hp": 0.2, "atk": 0.3, "de_quem_recebe": True}])
        self.assertEqual(self.efeitos(cura, {"texto": "Heals proportional to the caster's max Health."}, 3), [{"tipo": "cura", "hp": 0.2, "atk": 0.3}])

    def test_aprimoramentos(self):
        mais = lambda campo, *valores, nome="": [{"campo": campo, "valor": v, "nome": nome} for v in valores]
        # um deles é "-1 turno de recarga" com o nome trocado na fonte
        self.assertEqual(self.efeitos(self.GOLPE, {"melhorias": mais("enh_damage_dealt", 0.05, 0.05, -1, 0.1, 0.15)}, 3)[0]["melhoria"], 0.35)
        self.assertEqual(self.efeitos(self.GOLPE, {"melhorias": mais("enh_xyz", 0.1, 0.2, nome="damage dealt by Rush")})[0]["melhoria"], 0.3)
        dois = {"skills": [{"indice": 1, "nome": "Falling", "melhorias": mais("enh_xyz", 0.3, nome="damage dealt by Falling and Get Lost!")}, {"indice": 2, "nome": "Get Lost!"}]}
        self.assertEqual([s and s[0]["melhoria"] for s in e7_habilidades.do_heroi({"skills": {"S1": self.GOLPE, "S2": self.GOLPE}}, dois)], [0.3, 0.3, None])
        self.assertEqual(self.efeitos({**self.GOLPE, "pow": 0.85}, {"melhorias": []})[0]["melhoria"], 0.45, "S1 sem a lista: usa a estimativa")
        self.assertEqual(self.efeitos({**self.GOLPE, "pow": 0.85}, {"melhorias": []}, 2)[0]["melhoria"], 0)
        suporte = {"options": [{"name": "S2 heal", "selfHpScaling": 0.1}, {"name": "S2 barrier", "selfAtkScaling": 0.5}, {"name": "S2 barrier", "selfAtkScaling": 0.6}]}
        ficha = {"melhorias": mais("enh_healing_eff", 0.1, 0.2) + mais("enh_barrier_strength", 0.5)}
        self.assertEqual(self.efeitos(suporte, ficha, 2), [{"tipo": "cura", "hp": 0.13}, {"tipo": "barreira", "atk": 0.75}, {"tipo": "barreira_alma", "atk": 0.9}])
        # Kluri: o aprimoramento soma à porcentagem da cura
        self.assertEqual(self.efeitos({"options": [{"name": "S2 heal", "selfHpScaling": 0.05}]}, {"melhorias": mais("enh_healing_eff", 0.05)}, 2, "c3003"), [{"tipo": "cura", "hp": 0.1}])

    def test_passiva_equipamento_exclusivo_e_correcoes_a_mao(self):
        area = {"texto": "When attacked, activates X.\n**X**: **Attacks all enemies** with a sword.", "passiva": True}
        self.assertEqual(self.efeitos(self.GOLPE, area, 2)[0]["alvos"], 3)
        self.assertEqual(self.efeitos(self.GOLPE, {**area, "passiva": False})[0]["alvos"], 1)
        self.assertTrue(self.efeitos({**self.GOLPE, "note": "S1 proc"}, area, 2)[0]["do_s1"])
        cura = {"options": [{"name": "S3 heal", "selfHpScaling": 0.3}]}
        self.assertIsNone(self.efeitos(cura, {"multiplicadores": "EE Heal strength: 30% target's max Health"}, 3))
        self.assertIsNotNone(self.efeitos(cura, {"multiplicadores": "att_rate: 1.5 (0.75 with EE)\nHeal strength: 30%"}, 3))
        self.assertIsNone(self.efeitos(self.GOLPE, {}, 2, "c1066"), "a S2 da Luna não ataca")
        lethe = self.efeitos(self.GOLPE, {}, 2, "c5149")[0]
        self.assertEqual((lethe["critico"], lethe["penetra"], lethe["do_s1"]), (False, 1, True))

    def test_efeito_que_so_o_equipamento_exclusivo_da_fica_de_fora(self):
        def barreira(texto, exclusivo, skill=2):
            ficha = {"skills": [{"indice": 2, "texto": texto}], "ex_equip": {"efeitos": [{"skill": skill, "texto": exclusivo}]}}
            return e7_habilidades.do_heroi({"skills": {"S2": {"options": [{"name": "S2 barrier", "selfAtkScaling": 1.2}]}}}, ficha)[1]
        da = "Grants the caster a ++barrier++ for 2 turns when using Hot Streak!."
        self.assertIsNone(barreira("Increases **Combat Readiness**.", da))
        self.assertIsNotNone(barreira("Increases **Combat Readiness**.", da, 3), "é de outra habilidade")
        self.assertIsNotNone(barreira("Grants a ++barrier++ to the caster.", da), "a habilidade já dá a barreira sozinha")
        self.assertIsNotNone(barreira("", "Increases barrier strength by 20%."), "só aumenta a que já existe")

    def test_passiva_que_ataca_com_o_s1_leva_os_aprimoramentos_dele(self):
        def melhoria(texto="When attacked, counterattacks.", passiva=True, **golpe):
            ficha = {"skills": [{"indice": 1, "melhorias": [{"campo": "enh_damage_dealt", "valor": 0.3}]}, {"indice": 2, "texto": texto, "passiva": passiva}]}
            return e7_habilidades.do_heroi({"skills": {"S1": self.GOLPE, "S2": {**self.GOLPE, **golpe}}}, ficha)[1][0]["melhoria"]
        self.assertEqual(melhoria(), 0.3)
        self.assertEqual(melhoria(pow=1.3), 0, "golpe com outra força não é o S1")
        self.assertEqual(melhoria(passiva=False), 0)
        self.assertEqual(melhoria("When attacked, activates X.\n**X**: Attacks the enemy."), 0, "golpe com nome próprio não é o S1")

    def test_de_quem_e_a_vida_sai_da_linha_do_efeito(self):
        cura = {"options": [{"name": "S1 heal", "selfHpScaling": 0.07}, {"name": "S1 soulburn heal", "selfHpScaling": 0.35}]}
        ficha = {"texto": "Heals proportional to the ally's max Health.", "multiplicadores": "Heal strength: 7% target max Health\nHeal strength: 35% self max Health (Soulburn)"}
        self.assertEqual([e.get("de_quem_recebe") for e in self.efeitos(cura, ficha)], [True, None])

    def test_heroi_fora_do_compendio_usa_a_estimativa_dos_aprimoramentos(self):
        s1, s2, s3 = e7_habilidades.do_heroi({"skills": {"S1": {"hitTypes": ["crit"], "rate": 1, "pow": 0.95}}}, None)
        self.assertEqual((s1[0]["melhoria"], s2, s3), (0.35, None, None))
        self.assertEqual(e7_habilidades.do_heroi({}, None), [None, None, None])

    def test_todas_viram_json_que_o_navegador_aceita(self):
        habilidades = e7_habilidades.todas()
        json.dumps(habilidades, allow_nan=False)
        for tres in habilidades.values():
            self.assertEqual(len(tres), 3)
            for efeito in (e for s in tres for e in s or []):
                self.assertIn(efeito["tipo"], ("dano", "cura", "barreira", "cura_alma", "barreira_alma"))
                self.assertGreaterEqual(efeito.get("melhoria", 0), 0)
            for s in tres:      # a escolha é guardada pelo tipo: dois iguais e o segundo nunca seria usado
                self.assertEqual(len({e["tipo"] for e in s or []}), len(s or []))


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
        self.assertEqual(d["habilidades"], e7_habilidades.todas())
        for retrato in d["retratos"].values():
            self.assertTrue(0 < retrato["x"] < 1)

    def test_opcoes_levam_artefatos_e_imprints(self):
        from e7 import e7_codex
        if not e7_codex.artefatos() or not e7_codex.herois():
            self.skipTest("o compêndio fica em cache/, fora do git")
        d = self.cliente.get("/api/otimizador/opcoes").get_json()
        artefatos = {a["codigo"]: a for a in d["artefatos"]}
        self.assertGreater(len(artefatos), 200)
        self.assertEqual(artefatos["efh05"]["base"], {"atk": 7, "hp": 63})
        self.assertEqual(artefatos["efa34"]["base"], {"atk": 21, "hp": 32})
        self.assertEqual(d["imprints"]["c1118"], ["chc", [["B", 6], ["A", 9], ["S", 12], ["SS", 15], ["SSS", 18]]])
        self.assertEqual(d["exclusivos"]["c1144"], ["eff", 8])
        self.assertEqual(d["exclusivos"]["c2101"], ["spd", 5])   # ainda fora do compêndio
        for campo, minimo in d["exclusivos"].values():
            self.assertTrue(5 <= minimo <= 8, campo)
        for campo, graus in d["imprints"].values():
            self.assertTrue(graus and all(v > 0 for _, v in graus), campo)
        for a in artefatos.values():
            self.assertTrue(a["nome"] and a["base"] and a["raridade"] >= 3, a)

    def test_busca_antiga_manda_recarregar_a_pagina(self):
        for idioma, trecho in (("pt", "Recarregue a página"), ("en", "Reload the page")):
            r = self.cliente.post(f"/api/otimizador/buscar?idioma={idioma}", json={"heroi": "Ran"})
            self.assertEqual(r.status_code, 410)
            self.assertIn(trecho, r.get_json()["erro"])


if __name__ == "__main__":
    unittest.main()
