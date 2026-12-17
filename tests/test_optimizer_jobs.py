import os
import threading
import time
import unittest
from unittest.mock import patch

# rodando sozinho (sem outro teste ter preparado o login do painel antes)
os.environ.setdefault("EPIC7_ADMIN_USER", "audit")
os.environ.setdefault("EPIC7_ADMIN_SENHA", "audit-local-only")
import admin
from e7 import e7_optimizer
from e7.e7_optimizer_jobs import Buscas
from tests.herodata_minimo import usar_se_faltar


def setUpModule():
    # sem cache/herodata.json (cópia nova do repositório), usa a ficha mínima
    usar_se_faltar()


class OptimizerJobsTests(unittest.TestCase):
    def setUp(self):
        # 1 s de guarda: com 10 ms o resultado sumia antes da leitura no
        # servidor (tarefa agendada, relógio de 15 ms)
        self.jobs=Buscas(workers=1,ttl=1)
        self.addCleanup(lambda:self.jobs.executor.shutdown(wait=True,cancel_futures=True))
        for mock in (patch.object(admin,'buscas_otimizador',self.jobs),patch.object(admin,'_indice_em_dia')):
            mock.start();self.addCleanup(mock.stop)
        admin.app.config.update(TESTING=True,SECRET_KEY='optimizer-tests-only')
        self.a=admin.app.test_client();self.b=admin.app.test_client()
        self.payload={'heroi':'Ran','itens':e7_optimizer.get_sample_inventory(),'assincrono':True,'max_resultados':3}

    def test_execucao_assincrona_isolada_por_sessao(self):
        r=self.a.post('/api/otimizador/buscar',json=self.payload)
        self.assertEqual(r.status_code,202);ident=r.json['id']
        url='/api/otimizador/buscas/'+ident
        self.assertEqual(self.b.get(url).status_code,404)
        self.assertEqual(self.b.delete(url).status_code,404)
        # prazo em tempo, não em voltas: num servidor ocupado (ou com o núcleo
        # compilado aquecendo) a busca leva mais que 100 voltas de 1 ms
        prazo=time.monotonic()+30
        while time.monotonic()<prazo:
            r=self.a.get(url)
            if r.json.get('estado')!='executando':break
            time.sleep(.01)
        self.assertEqual(r.json['estado'],'concluida')
        self.assertEqual(len(r.json['resultado']['builds']),3)
        self.assertEqual(r.headers['Cache-Control'],'no-store')
        time.sleep(1.1)
        self.assertEqual(self.a.get(url).status_code,404)

    def test_cancelamento_cooperativo_e_limite_sem_fila_ilimitada(self):
        iniciou=threading.Event()
        def lento(*args,cancelar=None,progresso=None,**kwargs):
            iniciou.set();cancelar.wait(2)
            return {'builds':[],'busca':{'cancelada':cancelar.is_set()}}
        with patch.object(e7_optimizer,'otimizar',side_effect=lento):
            r=self.a.post('/api/otimizador/buscar',json=self.payload);ident=r.json['id']
            self.assertTrue(iniciou.wait(1))
            self.assertEqual(self.b.post('/api/otimizador/buscar',json=self.payload).status_code,429)
            url='/api/otimizador/buscas/'+ident
            self.assertEqual(self.a.delete(url).status_code,200)
            for _ in range(100):
                r=self.a.get(url)
                if r.json.get('estado')!='executando':break
                time.sleep(.001)
            self.assertEqual(r.json['estado'],'cancelada')
            self.assertTrue(r.json['resultado']['busca']['cancelada'])

    def test_api_preserva_bonus_percentuais_e_filtros_de_dono(self):
        recebido={}
        def motor(*args,**kwargs):
            recebido.update(kwargs);return {'builds':[]}
        with patch.object(e7_optimizer,'otimizar',side_effect=motor):
            r=self.a.post('/api/otimizador/buscar',json={**self.payload,'assincrono':False,
                'heroi_bonus':{'atk_pct':15,'atk_final_pct':20},'incluir_equipados':False,
                'manter_atuais':True,'herois_excluidos':['Achates']})
        self.assertEqual(r.status_code,200)
        self.assertEqual(recebido['heroi_bonus']['atk_pct'],15)
        self.assertEqual(recebido['heroi_bonus']['atk_final_pct'],20)
        self.assertFalse(recebido['incluir_equipados']);self.assertTrue(recebido['manter_atuais'])


    def test_busca_completa_tira_o_prazo_de_12s_e_tem_teto_proprio(self):
        recebido=[];liberar=threading.Event()
        def motor(*args,cancelar=None,progresso=None,**kwargs):
            recebido.append(kwargs.get('segundos'));liberar.wait(2)
            return {'builds':[],'busca':{}}
        jobs=Buscas(workers=6,ttl=.01);self.addCleanup(lambda:jobs.executor.shutdown(wait=False,cancel_futures=True))
        clientes=[admin.app.test_client() for _ in range(4)]
        with patch.object(admin,'buscas_otimizador',jobs), patch.object(admin.e7_optimizer_kernel,'disponivel',lambda:True),              patch.object(e7_optimizer,'otimizar',side_effect=motor):
            completa={**self.payload,'modo':'completa'}
            self.assertEqual(clientes[0].post('/api/otimizador/buscar',json=completa).status_code,202)
            self.assertEqual(clientes[1].post('/api/otimizador/buscar',json=completa).status_code,202)
            r=clientes[2].post('/api/otimizador/buscar',json=completa)
            self.assertEqual(r.status_code,429);self.assertIn('completas',r.json['erro'])
            # a rápida continua com vaga mesmo com as duas completas rodando
            self.assertEqual(clientes[3].post('/api/otimizador/buscar',json=self.payload).status_code,202)
            for _ in range(200):
                if len(recebido)>=3:break
                time.sleep(.005)
            liberar.set()
        self.assertEqual(sorted(recebido,key=lambda s:s or 0),[None,admin.SEGUNDOS_BUSCA_COMPLETA,admin.SEGUNDOS_BUSCA_COMPLETA])
        # o otimizador é aberto a anônimo: sem teto, duas sessões seguravam
        # as duas vagas de busca completa para sempre
        self.assertTrue(12<admin.SEGUNDOS_BUSCA_COMPLETA<=600)

    def test_busca_completa_sem_nucleo_vira_rapida(self):
        recebido={}
        def motor(*args,**kwargs):
            recebido.update(kwargs);return {'builds':[]}
        with patch.object(admin.e7_optimizer_kernel,'disponivel',lambda:False), patch.object(e7_optimizer,'otimizar',side_effect=motor):
            r=self.a.post('/api/otimizador/buscar',json={**self.payload,'modo':'completa','assincrono':False})
        self.assertEqual(r.status_code,200)
        self.assertNotIn('segundos',recebido)


    def test_busca_sem_acompanhamento_e_cancelada(self):
        # sem prazo, quem para a busca completa é a página: aba fechada, sem
        # pedido de progresso, a vaga volta para a fila
        iniciou=threading.Event()
        def lento(*args,cancelar=None,progresso=None,**kwargs):
            iniciou.set();cancelar.wait(5)
            return {'builds':[],'busca':{'cancelada':cancelar.is_set()}}
        self.jobs.abandono=0.05
        with patch.object(e7_optimizer,'otimizar',side_effect=lento):
            ident=self.jobs.iniciar('dono','Ran',[],{},completa=True)
            self.assertTrue(iniciou.wait(1))
            time.sleep(.1);self.jobs.cancelar_abandonadas()
            for _ in range(200):
                if self.jobs.jobs[ident]['fim']:break
                time.sleep(.005)
            self.assertEqual(self.jobs.jobs[ident]['estado'],'cancelada')


if __name__=='__main__':unittest.main()
