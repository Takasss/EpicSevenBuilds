"""Núcleo compilado do otimizador: mesmo top-K da enumeração completa.

Roda só com numba instalado. O aquecimento (busca nas melhores peças antes da
completa) é forçado aqui, para provar que ele nunca muda o resultado."""
import itertools
import random
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from e7 import e7_optimizer as o
from e7 import e7_optimizer_kernel as nucleo
from e7 import e7_optimizer_search as motor
from tests.herodata_minimo import usar_se_faltar


def setUpModule():
    # sem cache/herodata.json (cópia nova do repositório), usa a ficha mínima
    usar_se_faltar()


SETS = ['set_speed', 'set_max_hp', 'set_torrent', 'set_cri', 'set_cri_dmg', 'set_penetrate', 'set_att', 'set_acc']
SUBS = ['speed', 'att_rate', 'max_hp_rate', 'cri', 'cri_dmg', 'acc', 'res', 'def_rate', 'att', 'max_hp']


def inventario(seed, n):
    rng = random.Random(seed)
    main = {'Weapon': ['att'], 'Helm': ['max_hp'], 'Armor': ['def'],
            'Necklace': ['cri_dmg', 'cri', 'att_rate'], 'Ring': ['att_rate', 'max_hp_rate', 'acc'],
            'Boot': ['speed', 'att_rate', 'max_hp_rate']}
    valor = {'att': 525, 'max_hp': 2835, 'def': 310, 'cri_dmg': 70, 'cri': 60, 'att_rate': 65,
             'max_hp_rate': 65, 'acc': 65, 'speed': 45}
    itens = []
    for slot in o.SLOTS:
        for i in range(n):
            tipo = rng.choice(main[slot])
            subs = rng.sample([s for s in SUBS if s != tipo], 4)
            itens.append(dict(id=f'{slot}-{i}', slot=slot, set=rng.choice(SETS), level=90, enhance=15,
                              main_stat=dict(type=tipo, value=valor[tipo]),
                              substats=[dict(type=s, value=rng.randrange(2, 24) if s not in ('att', 'max_hp') else rng.randrange(30, 220)) for s in subs]))
    return itens


def oraculo(heroi, itens, filtros, exigidos, campo, k, bonus=None):
    base = o.get_hero_base_stats(heroi)
    pools = [[i for i in itens if i['slot'] == s] for s in o.SLOTS]
    limite = o._normalizar_filtros(filtros)
    exig = o.exigencia_de_conjuntos(exigidos)
    vals = []
    for p in itertools.product(*pools):
        s = o.calculate_build_stats(base, p, bonus)
        if motor._passa(s, limite, exig):
            vals.append(s[campo])
    return sorted(vals, reverse=True)[:k]


@unittest.skipUnless(nucleo.numba is not None, "numba não instalado")
class NucleoTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        assert nucleo.preparar(sincrono=True)

    def test_igual_enumeracao_completa_com_aquecimento_forcado(self):
        casos = [
            ('Ran', {}, None, 'dmg'),
            ('Ran', {'spd': {'min': 200}}, None, 'spd'),
            ('Ran', {'spd': {'min': 190}, 'chc': {'min': 60}, 'chd': {'min': 200}}, None, 'dmg'),
            ('Ran', {'atk': {'min': 2500}, 'spd': {'min': 180, 'max': 230}}, ['set_speed'], 'cp'),
            ('Achates', {'hp': {'min': 14000}, 'ehp': {'min': 30000}}, ['set_max_hp'], 'ehp'),
            ('Ran', {'dmg': {'min': 3000}, 'eff': {'max': 60}}, None, 'dmgps'),
            ('Ran', {'chd': {'min': 180}}, ['set_penetrate', 'set_cri'], 'mcdmg'),
            ('Achates', {'efr': {'min': 30}}, None, 'hp'),
        ]
        for seed in (1, 2, 3):
            itens = inventario(seed, 5)
            for heroi, filtros, exigidos, campo in casos:
                with self.subTest(seed=seed, filtros=filtros, campo=campo):
                    esperado = oraculo(heroi, itens, filtros, exigidos, campo, 9)
                    with patch.object(motor, 'AQUECER_ACIMA', 0):
                        r = o.otimizar(heroi, itens, filtros=filtros, conjuntos_exigidos=exigidos,
                                       ordenar_por=campo, max_results=9)
                    self.assertEqual(r['busca']['metodo'], 'nucleo_compilado')
                    self.assertTrue(r['busca']['exaustiva'])
                    self.assertEqual([b['stats'][campo] for b in r['builds']], esperado)
                    ids = [tuple(i['id'] for i in b['items']) for b in r['builds']]
                    self.assertEqual(len(ids), len(set(ids)))

    def test_bonus_do_heroi_e_maximos(self):
        itens = inventario(7, 4)
        bonus = {'atk': 150, 'atk_pct': 10, 'atk_final_pct': 15, 'spd': 3, 'chd': 20}
        filtros = {'atk': {'min': 2600, 'max': 3600}, 'spd': {'max': 260}}
        esperado = oraculo('Ran', itens, filtros, None, 'atk', 12, bonus)
        r = o.otimizar('Ran', itens, filtros=filtros, ordenar_por='atk', max_results=12, heroi_bonus=bonus)
        self.assertEqual([b['stats']['atk'] for b in r['builds']], esperado)

    def test_buscas_simultaneas_dao_o_mesmo_resultado(self):
        itens = inventario(11, 6)
        pedidos = [('dmg', {'spd': {'min': 190}}), ('ehp', {}), ('spd', {'chc': {'min': 50}}), ('cp', {})]
        sozinho = [o.otimizar('Ran', itens, ordenar_por=c, filtros=f, max_results=10) for c, f in pedidos]
        with ThreadPoolExecutor(4) as pool:
            juntos = list(pool.map(lambda p: o.otimizar('Ran', itens, ordenar_por=p[0], filtros=p[1], max_results=10), pedidos))
        for (c, _), a, b in zip(pedidos, sozinho, juntos):
            self.assertEqual([x['stats'][c] for x in a['builds']], [x['stats'][c] for x in b['builds']])

    def test_build_atual_entra_mesmo_com_busca_interrompida(self):
        itens = inventario(5, 6)
        atuais = [f'{s}-0' for s in o.SLOTS]
        # o caso do Jack-O: o prazo acabou e a varredura não achou nada que
        # passasse, mas a build que ele já usa passa nos filtros
        vazio = lambda *a, **k: ([], dict(avaliadas=0, aprovadas=0, podadas=0, podou_ranking=False), 'tempo')
        with patch.object(nucleo, 'buscar', vazio):
            r = o.otimizar('Ran', itens, pecas_atuais=atuais, filtros={'spd': {'min': 1}})
        self.assertTrue(r['busca']['incompleta'])
        self.assertEqual(len(r['builds']), 1)
        self.assertIn(tuple(atuais), [tuple(i['id'] for i in b['items']) for b in r['builds']])

    def test_cancelamento(self):
        evento = threading.Event(); evento.set()
        r = o.otimizar('Ran', inventario(3, 6), cancelar=evento)
        self.assertTrue(r['busca']['cancelada'])


if __name__ == '__main__':
    unittest.main()
