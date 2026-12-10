"""Precisão contra enumeração completa; não escreve em inventários reais."""
import itertools
import math
import random
import threading
import unittest
from unittest.mock import patch

import numpy as np
from e7 import e7_optimizer as o
from e7 import e7_optimizer_search as motor
from tests.herodata_minimo import usar_se_faltar


def setUpModule():
    # sem cache/herodata.json (cópia nova do repositório), usa a ficha mínima
    usar_se_faltar()


def inventario(seed=9, n=3):
    rng=random.Random(seed)
    itens=[]
    main={'Weapon':('att',525),'Helm':('max_hp',2835),'Armor':('def',310),
          'Necklace':('cri_dmg',70),'Ring':('att_rate',65),'Boot':('speed',45)}
    for slot in o.SLOTS:
        for i in range(n):
            tipo,valor=main[slot]
            itens.append(dict(id=f'{slot}-{i}',slot=slot,set=rng.choice(['set_speed','set_max_hp','set_torrent','set_cri']),
                level=90,enhance=15,main_stat=dict(type=tipo,value=valor),substats=[
                    dict(type='speed',value=rng.randrange(3,20)),dict(type='att_rate',value=rng.randrange(3,30)),
                    dict(type='max_hp_rate',value=rng.randrange(3,30)),dict(type='cri',value=rng.randrange(3,20))]))
    return itens


class OptimizerTests(unittest.TestCase):
    def test_top_k_igual_enumeracao_completa_para_todos_os_atributos_e_metricas(self):
        itens=inventario();base=o.get_hero_base_stats('Ran')
        bonus={'atk':100,'hp_pct':12,'def_pct':8,'atk_final_pct':20,'spd':2}
        pools=[[i for i in itens if i['slot']==s] for s in o.SLOTS]
        referencia=[o.calculate_build_stats(base,p,bonus) for p in itertools.product(*pools)]
        for campo in o.CAMPOS_ORDENAVEIS:
            with self.subTest(campo=campo):
                resultado=o.otimizar('Ran',itens,ordenar_por=campo,heroi_bonus=bonus,max_results=7)
                self.assertTrue(resultado['busca']['exaustiva'])
                self.assertEqual([b['stats'][campo] for b in resultado['builds']],
                                 sorted((r[campo] for r in referencia),reverse=True)[:7])
                for b in resultado['builds']:
                    self.assertEqual(b['valor_ordenacao'],b['stats'][campo])

    def test_limites_inclusivos_e_conjuntos_iguais_ao_oraculo(self):
        itens=inventario(73,3);base=o.get_hero_base_stats('Achates')
        itens[0]['set']='set_max_hp';itens[3]['set']='set_max_hp'
        pools=[[i for i in itens if i['slot']==s] for s in o.SLOTS]
        todas=[o.calculate_build_stats(base,p) for p in itertools.product(*pools)]
        exemplar=next(r for r in todas if r['set_counts'].get('set_max_hp',0)>=2)
        for campo in o.CAMPOS_ORDENAVEIS:
            valor=exemplar[campo]
            with self.subTest(campo=campo):
                r=o.otimizar('Achates',itens,ordenar_por='dmg',filtros={campo:{'min':valor,'max':valor}},
                              conjuntos_exigidos=['set_max_hp'],max_results=5)
                esperado=sorted([x['dmg'] for x in todas if x[campo]==valor and x['set_counts'].get('set_max_hp',0)>=2],reverse=True)[:5]
                self.assertEqual([x['stats']['dmg'] for x in r['builds']],esperado)
                self.assertTrue(r['busca']['exaustiva'])

    def test_metrica_vetorizada_igual_calculo_escalar(self):
        rng=np.random.default_rng(74)
        valores=rng.uniform(10,1000,(200,8));valores[:,1]*=10
        dano=rng.choice([0,.1,.2,.3,.4],200);pen=rng.choice([True,False],200)
        lote=motor.metricas(valores,dano,pen)
        for i,v in enumerate(valores):
            escalar=o.calcular_metricas(*v,dano[i],pen[i])
            for campo in o.METRICAS:
                self.assertEqual(lote[campo][i],escalar[campo],campo)

    def test_bonus_percentual_nao_altera_base_dos_equipamentos(self):
        base=dict(atk=1000,hp=5000,spd=101,chc=15,chd=150,eff=0,efr=0,**{'def':500})
        itens=[dict(set='set_att',main_stat=dict(type='att_rate',value=10),substats=[]) for _ in range(4)]
        s=o.calculate_build_stats(base,itens,{'atk':100,'atk_pct':20,'atk_final_pct':30})
        self.assertEqual(s['atk'],2795) # (1000 + 400 + 450 + 100 + 200) * 1,3
        self.assertEqual(s['dmg'],3004) # ATK bruto e crítico parcial, truncado no final.

    def test_filtro_impossivel_com_bonus_nao_gera_excecao(self):
        r=o.otimizar('Ran',inventario(),heroi_bonus={'hp':123},filtros={'spd':99999})
        self.assertEqual(r['builds'],[]);self.assertTrue(r['busca']['exaustiva'])

    def test_minimo_maior_que_maximo_explicado(self):
        self.assertIn('erro',o.otimizar('Ran',inventario(),filtros={'spd':{'min':200,'max':100}}))

    def test_equipados_protegidos_e_manter_atuais(self):
        itens=inventario(n=2)
        for i in itens:
            i['equipadoPor']='Ran' if i['id'].endswith('-0') else 'Achates'
        r=o.otimizar('Ran',itens,incluir_equipados=False)
        self.assertEqual(len(r['builds']),1)
        self.assertTrue(all(i['id'].endswith('-0') for i in r['builds'][0]['items']))
        r=o.otimizar('Ran',itens,manter_atuais=True)
        self.assertEqual(len(r['builds']),1)
        r=o.otimizar('Ran',itens,herois_excluidos=['Achates'])
        self.assertEqual(len(r['builds']),1)

    def test_cancelamento_e_prazo_incluem_preparacao(self):
        evento=threading.Event();evento.set()
        r=o.otimizar('Ran',inventario(),cancelar=evento)
        self.assertTrue(r['busca']['cancelada']);self.assertFalse(r['busca']['exaustiva'])
        r=o.otimizar('Ran',inventario(),segundos=0)
        self.assertEqual(r['busca']['motivo_interrupcao'],'tempo')
        self.assertFalse(r['busca']['exaustiva'])

    def test_limite_memoria_nao_descarta_pecas_silenciosamente(self):
        # só o motor NumPy monta a tabela de pares; o compilado não tem esse teto
        with patch.object(motor,'MAX_PARES',1), patch.object(motor.nucleo,'disponivel',lambda: False):
            r=o.otimizar('Ran',inventario())
        self.assertEqual(r['busca']['motivo_interrupcao'],'memoria')
        self.assertFalse(r['busca']['exaustiva'])

    def test_ids_duplicados_recusados(self):
        itens=inventario();itens[1]['id']=itens[0]['id']
        self.assertIn('IDs',o.otimizar('Ran',itens)['erro'])

    def test_candidatos_iniciais_preservam_o_top_k_exato_sem_duplicar_builds(self):
        itens=inventario(74,3);base=o.get_hero_base_stats('Ran')
        pools=[[i for i in itens if i['slot']==s] for s in o.SLOTS]
        referencia=[o.calculate_build_stats(base,p) for p in itertools.product(*pools)]
        referencia=[r for r in referencia if r['spd']>=200 and r['hp']>=10000]
        with patch.object(motor,'MIN_COMBINACOES_SEMENTE',0):
            for campo in ('spd','dmg','ehp'):
                r=o.otimizar('Ran',itens,ordenar_por=campo,max_results=25,
                              filtros={'spd':{'min':200},'hp':{'min':10000}})
                self.assertTrue(r['busca']['exaustiva'])
                self.assertEqual([b['stats'][campo] for b in r['builds']],
                                 sorted((s[campo] for s in referencia),reverse=True)[:25])
                ids=[tuple(i['id'] for i in b['items']) for b in r['builds']]
                self.assertEqual(len(ids),len(set(ids)))

    def test_filtro_aplica_truncamento_antes_de_comparar_minimo_fracionario(self):
        itens=inventario(n=1)
        valor=o.otimizar('Ran',itens)['builds'][0]['stats']['spd']
        self.assertEqual(o.otimizar('Ran',itens,filtros={'spd':{'min':valor+.1}})['builds'],[])
        self.assertEqual(len(o.otimizar('Ran',itens,filtros={'spd':{'max':valor}})['builds']),1)

    def test_nivel_maximo_exige_mais_15_conhecido(self):
        itens=inventario(n=1);del itens[0]['enhance']
        self.assertIn('erro',o.otimizar('Ran',itens,apenas_nivel_maximo=True))


if __name__=='__main__':
    unittest.main()
