"""Regressões de e7_api / e7_optimizer: sets da API, nomes de atributo, gema de
modificação, entradas ruins e cache do catálogo de artefatos. Sem rede e sem
tocar em dados reais. Sem cache/herodata.json, o status base dos heróis vem da
ficha mínima de tests/test_fixtures."""
import asyncio
import json
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import aiohttp

from e7 import e7_api
from e7 import e7_optimizer as o
from tests.herodata_minimo import usar_se_faltar


def setUpModule():
    usar_se_faltar()


# Chaves que a API do fribbels realmente devolve (conferidas nos caches).
CHAVES_DA_API = set(e7_api.SET_DISPLAY_NAMES) | {
    "set_opener", "set_weak", "set_chase", "set_might",
}


class SetsDaApi(unittest.TestCase):
    def test_opener_e_weak_so_ativam_com_quatro_pecas(self):
        conv = e7_api._convert_to_full_sets
        self.assertEqual(conv({"set_opener": 2, "set_weak": 2}), {})
        self.assertEqual(conv({"set_opener": 3, "set_weak": 3}), {})
        self.assertEqual(conv({"set_opener": 4, "set_weak": 4}), {"set_opener": 4, "set_weak": 4})
        self.assertEqual(conv({"set_opener": 6}), {"set_opener": 4})

    def test_sets_de_duas_pecas_seguem_empilhando(self):
        conv = e7_api._convert_to_full_sets
        self.assertEqual(conv({"set_chase": 2, "set_might": 3}), {"set_chase": 2, "set_might": 2})
        self.assertEqual(conv({"set_might": 6}), {"set_might": 6})

    def test_tabela_da_api_concorda_com_o_otimizador(self):
        for chave in sorted(CHAVES_DA_API):
            with self.subTest(chave=chave):
                mapeada = o.normalize_gear_item({"set": chave})["set"]
                self.assertIn(mapeada, o.SET_INDICE, f"{chave} não chega a um conjunto do otimizador")
                self.assertEqual(o.SET_PECAS[mapeada] == 4, chave in e7_api.FOUR_PIECE_SETS_INGAME)

    def test_resumo_de_ponta_a_ponta_mostra_opener_de_quatro(self):
        rows = [{"atk": 1, "def": 1, "hp": 1, "spd": 1, "chc": 1, "chd": 1, "eff": 1, "efr": 1,
                 "sets": {"set_opener": 4, "set_weak": 2}} for _ in range(6)]
        resumo = e7_api._aggregate(rows, {})
        self.assertEqual([c["text"] for c in resumo["set_combos"]], ["Opener Set (4)"])


class NomesDeSet(unittest.TestCase):
    def test_chaves_reais_da_api_viram_conjuntos_do_otimizador(self):
        esperado = {"set_weak": "set_weakening", "set_might": "set_fervor",
                    "set_opener": "set_warfare", "set_chase": "set_pursuit"}
        for chave, alvo in esperado.items():
            self.assertEqual(o.normalize_gear_item({"set": chave})["set"], alvo)

    def test_peca_de_set_weak_conta_no_otimizador(self):
        base = {"atk": 1000, "hp": 5000, "def": 500, "spd": 100, "chc": 15, "chd": 150, "eff": 0, "efr": 0}
        pecas = [o.normalize_gear_item({"slot": s, "set": "set_weak"}) for s in o.SLOTS[:4]]
        self.assertEqual(o.calculate_build_stats(base, pecas)["spd"], 115)


class NomesDeAtributo(unittest.TestCase):
    def test_variantes_com_e_sem_porcentagem(self):
        esperado = {
            "Attack": "att", "Attack %": "att_rate", "AttackPercent": "att_rate", "ATK %": "att_rate",
            "Defense": "def", "Defense %": "def_rate", "DefensePercent": "def_rate",
            "Health": "max_hp", "Health %": "max_hp_rate", "HealthPercent": "max_hp_rate",
            "HP": "max_hp", "HP %": "max_hp_rate", "Max HP %": "max_hp_rate",
            "Speed": "speed",
            "Crit Chance %": "cri", "Crit Dmg %": "cri_dmg", "Crit Damage %": "cri_dmg",
            "Effectiveness %": "acc", "Effectiveness": "acc",
            "Effect Resistance %": "res", "Effect Resistance": "res",
            "att_rate": "att_rate", "max_hp_rate": "max_hp_rate", "att": "att", "cri_dmg": "cri_dmg",
        }
        for nome, tipo in esperado.items():
            with self.subTest(nome=nome):
                self.assertEqual(o.normalize_stat_name(nome), tipo)

    def test_peca_importada_com_percentual_usa_a_versao_percentual(self):
        item = o.normalize_gear_item({
            "slot": "Ring", "set": "Speed",
            "main_stat": ["Attack %", 65],
            "substats": [{"type": "Crit Dmg %", "value": 9}, ["Health %", 8], {"stat": "HP", "value": 200}],
        })
        self.assertEqual(item["main_stat"]["type"], "att_rate")
        self.assertEqual([s["type"] for s in item["substats"]], ["cri_dmg", "max_hp_rate", "max_hp"])


class GemaDeModificacao(unittest.TestCase):
    def test_deficit_de_escalas_diferentes_nao_decide_pelo_numero_cru(self):
        base = o.get_hero_base_stats("Abigail")
        itens = [dict(slot=s, set="set_speed", main_stat=dict(type="att", value=1),
                      substats=[dict(type="def", value=10), dict(type="max_hp", value=100)])
                 for s in o.SLOTS]
        atual = o.calculate_build_stats(base, itens)
        metas = {"spd": atual["spd"] + 10, "hp": atual["hp"] + 3000}
        sugestao = o.suggest_mod_stone(itens, base, metas)
        self.assertEqual(sugestao["substat_sugerido"], "+4 Velocidade")

    def test_meta_unica_de_vida_segue_sugerindo_vida(self):
        base = o.get_hero_base_stats("Abigail")
        itens = [dict(slot=s, set="set_speed", main_stat=dict(type="att", value=1),
                      substats=[dict(type="def", value=10)]) for s in o.SLOTS]
        atual = o.calculate_build_stats(base, itens)
        sugestao = o.suggest_mod_stone(itens, base, {"hp": atual["hp"] + 3000})
        self.assertEqual(sugestao["substat_sugerido"], "+8% Vida")


def _inventario_minimo(**extra):
    principal = {"Weapon": ("att", 525), "Helm": ("max_hp", 2835), "Armor": ("def", 310),
                 "Necklace": ("cri_dmg", 70), "Ring": ("att_rate", 65), "Boot": ("speed", 45)}
    itens = []
    for slot in o.SLOTS:
        tipo, valor = principal[slot]
        itens.append(dict(id=slot, slot=slot, set="set_speed", level=90, enhance=15,
                          main_stat=dict(type=tipo, value=valor),
                          substats=[dict(type="speed", value=10)], **extra))
    return itens


class EntradasRuins(unittest.TestCase):
    def test_nivel_e_aprimoramento_em_texto_nao_derrubam_o_filtro(self):
        itens = _inventario_minimo()
        itens[0]["level"] = "90"
        itens[1]["enhance"] = "15"
        itens[2]["level"] = "abc"      # ilegível: peça não confirmada, sai
        itens[3]["enhance"] = None
        pools, descartes = o._preparar_pools(
            {}, itens, conjuntos_exigidos=None, conjuntos_excluidos=None, mains_por_slot=None,
            itens_excluidos=None, incluir_travados=True, apenas_nivel_maximo=True)
        self.assertEqual(len(pools["Weapon"]), 1)
        self.assertEqual(len(pools["Helm"]), 1)
        self.assertEqual(len(pools["Armor"]), 0)
        self.assertEqual(len(pools["Necklace"]), 0)
        self.assertEqual(descartes["nao_maximizado"], 2)

    def test_valor_nulo_ou_nao_finito_e_valueerror_e_nao_typeerror(self):
        ruins = [
            {"slot": "Ring", "main_stat": {"type": "att_rate", "value": None}},
            {"slot": "Ring", "main_stat": ["Speed", None]},
            {"slot": "Ring", "mainStatType": "Speed", "mainStatValue": "inf"},
            {"slot": "Ring", "substats": [{"type": "speed", "value": None}]},
            {"slot": "Ring", "substats": [["cri", "x"]]},
            {"slot": "Ring", "substats": [{"type": "cri_dmg", "value": float("nan")}]},
            {"slot": "Ring", "substats": {"speed": None}},
        ]
        for cru in ruins:
            with self.subTest(cru=cru), self.assertRaises(ValueError):
                o.normalize_gear_item(cru)

    def test_busca_descarta_a_peca_invalida_e_segue(self):
        itens = _inventario_minimo()
        itens.append(dict(id="ruim", slot="Ring", set="set_speed", level=90, enhance=15,
                          main_stat=dict(type="att_rate", value=None), substats=[]))
        itens.append(dict(id="ruim2", slot="Boot", set="set_speed", level=90, enhance=15,
                          main_stat=dict(type="speed", value=45), substats=[dict(type="speed", value=None)]))
        r = o.otimizar("Ran", itens, incluir_travados=True)
        self.assertNotIn("erro", r)
        self.assertEqual(r["busca"]["descartes"]["invalido"], 2)
        self.assertEqual(len(r["builds"]), 1)
        json.dumps(r, allow_nan=False)

    def test_filtro_infinito_e_recusado_e_o_eco_e_json_valido(self):
        for minimo in (1e999, "1e999", "inf", float("inf")):
            with self.subTest(minimo=minimo):
                r = o.otimizar("Ran", _inventario_minimo(), filtros={"spd": {"min": minimo}})
                self.assertIn("erro", r)
                json.dumps(r, allow_nan=False)
        r = o.otimizar("Ran", _inventario_minimo(), filtros={"spd": {"max": "-inf"}})
        self.assertIn("erro", r)

    def test_extremos_abertos_saem_como_null(self):
        r = o.otimizar("Ran", _inventario_minimo(), filtros={"spd": {"min": 100, "max": "1e999"},
                                                            "chd": {"min": "-inf", "max": 400}})
        self.assertNotIn("erro", r)
        self.assertEqual(r["filtros"]["spd"], {"min": 100.0, "max": None})
        self.assertEqual(r["filtros"]["chd"], {"min": None, "max": 400.0})
        json.dumps(r, allow_nan=False)

    def test_saida_nunca_emite_nao_finito(self):
        saida = o._filtros_para_saida({"spd": (float("inf"), float("inf")), "chc": (float("-inf"), 5.0)})
        self.assertEqual(saida, {"spd": {"min": None, "max": None}, "chc": {"min": None, "max": 5.0}})


class CatalogoDeArtefatos(unittest.TestCase):
    def setUp(self):
        for nome in ("_artifacts_by_code", "_artifacts_by_code_de"):
            p = patch.object(e7_api, nome, None)
            p.start()
            self.addCleanup(p.stop)

    def test_mapa_acompanha_o_catalogo_renovado(self):
        catalogo = {"Sword": {"code": "ef1"}}
        atual = {"c": catalogo}

        async def get(_session):
            return atual["c"]

        async def cenario():
            with patch.object(e7_api, "get_artifact_catalog", get):
                a = await e7_api._get_artifacts_by_code(None)
                b = await e7_api._get_artifacts_by_code(None)
                atual["c"] = {"Sword": {"code": "ef1"}, "Novo": {"code": "ef2"}, "Sem": {}}
                c = await e7_api._get_artifacts_by_code(None)
                return a, b, c

        a, b, c = asyncio.run(cenario())
        self.assertIs(a, b, "sem catálogo novo o mapa não é refeito")
        self.assertEqual(a, {"ef1": "Sword"})
        self.assertEqual(c, {"ef1": "Sword", "ef2": "Novo"})


class _Resposta:
    def __init__(self, texto):
        self._texto = texto

    def raise_for_status(self):
        pass

    async def text(self):
        return self._texto


class _Post:
    def __init__(self, sessao):
        self.sessao = sessao

    async def __aenter__(self):
        self.sessao.chamadas += 1
        efeito = self.sessao.efeito
        if isinstance(efeito, Exception):
            raise efeito
        return _Resposta(efeito)

    async def __aexit__(self, *a):
        return False


class _Sessao:
    def __init__(self, efeito):
        self.efeito = efeito
        self.chamadas = 0

    def post(self, *_a, **_k):
        return _Post(self)


class DisjuntorDoFribbels(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

        async def sem_artefatos(_s):
            return {}

        for p in (patch.object(e7_api, "BUILDS_CACHE_DIR", Path(self.tmp.name)),
                  patch.object(e7_api, "_builds_memory_cache", {}),
                  patch.object(e7_api, "_get_artifacts_by_code", sem_artefatos),
                  patch.object(e7_api, "INTERVALO_MINIMO", 0.0),
                  patch.object(e7_api, "BUILDS_BACKOFF", 0.0),
                  patch.object(e7_api, "_falha_de_rede_ate", 0.0)):
            p.start()
            self.addCleanup(p.stop)

    def _buscar(self, sessao, heroi):
        return asyncio.run(e7_api._get_rows_and_summary(sessao, heroi))

    def test_depois_de_esgotar_tentativas_os_seguintes_falham_na_hora(self):
        sessao = _Sessao(asyncio.TimeoutError())
        with self.assertRaises(e7_api.FalhaAoBuscar):
            self._buscar(sessao, "Ran")
        self.assertEqual(sessao.chamadas, e7_api.BUILDS_TENTATIVAS)
        with self.assertRaises(e7_api.FalhaAoBuscar):
            self._buscar(sessao, "Achates")
        self.assertEqual(sessao.chamadas, e7_api.BUILDS_TENTATIVAS, "o segundo herói não deve tentar a rede")

    def test_fila_de_pedidos_nao_repete_o_fracasso(self):
        sessao = _Sessao(asyncio.TimeoutError())

        async def cenario():
            return await asyncio.gather(
                *(e7_api._get_rows_and_summary(sessao, h) for h in ("A", "B", "C", "D")),
                return_exceptions=True)

        resultados = asyncio.run(cenario())
        self.assertTrue(all(isinstance(r, e7_api.FalhaAoBuscar) for r in resultados))
        self.assertEqual(sessao.chamadas, e7_api.BUILDS_TENTATIVAS)

    def test_disjuntor_fecha_com_o_tempo(self):
        sessao = _Sessao(asyncio.TimeoutError())
        with self.assertRaises(e7_api.FalhaAoBuscar):
            self._buscar(sessao, "Ran")
        e7_api._falha_de_rede_ate = time.time() - 1
        sessao.efeito = json.dumps({"data": [
            {"atk": 1, "def": 1, "hp": 1, "spd": 1, "chc": 1, "chd": 1, "eff": 1, "efr": 1,
             "sets": {"set_opener": 4}} for _ in range(6)]})
        resumo = self._buscar(sessao, "Ran")["summary"]
        self.assertEqual(resumo["set_combos"][0]["text"], "Opener Set (4)")

    def test_erro_de_pedido_invalido_nao_abre_o_disjuntor(self):
        erro = aiohttp.ClientResponseError(MagicMock(), (), status=404)
        sessao = _Sessao(erro)
        with self.assertRaises(e7_api.FalhaAoBuscar):
            self._buscar(sessao, "Inexistente")
        self.assertEqual(sessao.chamadas, 1)
        self.assertEqual(e7_api._falha_de_rede_ate, 0.0)


if __name__ == "__main__":
    unittest.main()
