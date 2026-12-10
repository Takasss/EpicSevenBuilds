"""Execuções temporárias do otimizador, limitadas e isoladas por sessão."""
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from e7 import e7_optimizer
from e7 import e7_optimizer_kernel


class BuscaOcupada(Exception):
    pass


class Buscas:
    # Seis buscas ao mesmo tempo. Quem calcula é o núcleo compilado, em
    # fatias numa fila única de threads de CPU (e7_optimizer_kernel): as
    # buscas simultâneas dividem os núcleos em vez de uma esperar a outra.
    def __init__(self, workers=6, ttl=180):
        self.executor=ThreadPoolExecutor(max_workers=workers,thread_name_prefix='otimizador')
        self.lock=threading.RLock()
        self.jobs={}
        self.workers=workers
        self.completas=2
        # A busca completa tem prazo longo (10 min, no admin): antes dele,
        # quem para é a página. Sem pedido de progresso por este tempo (aba
        # fechada, rede caiu), ela é cancelada e a vaga volta para a fila.
        self.abandono=30
        threading.Thread(target=self._vigiar,daemon=True,name='otimizador-vigia').start()
        self.ttl=ttl

    def _vigiar(self):
        while True:
            time.sleep(5)
            self.cancelar_abandonadas()

    def cancelar_abandonadas(self):
        agora=time.monotonic()
        with self.lock:
            for job in self.jobs.values():
                if not job['fim'] and agora-job.get('visto',agora)>self.abandono:
                    job['evento'].set()

    def _limpar(self):
        agora=time.monotonic()
        for ident,job in list(self.jobs.items()):
            if job['fim'] and agora-job['fim']>self.ttl:
                del self.jobs[ident]

    def iniciar(self, dono, heroi, itens, opcoes, completa=False):
        with self.lock:
            self._limpar()
            ativos=[j for j in self.jobs.values() if not j['fim']]
            if any(j['dono']==dono for j in ativos):
                raise BuscaOcupada('A busca anterior está encerrando. Aguarde um instante e tente novamente.')
            # Sem o núcleo compilado a busca roda em Python puro e segura o GIL:
            # seis delas juntas travariam o site. Aí o teto volta a 2.
            limite=self.workers if e7_optimizer_kernel.disponivel() else min(self.workers,2)
            # Completa segura uma vaga por até 10 min: duas de cada vez, para a
            # busca rápida dos outros visitantes nunca ficar sem lugar.
            if completa and sum(1 for j in ativos if j.get('completa'))>=self.completas:
                raise BuscaOcupada('Já há buscas completas em andamento. Use a busca rápida ou tente de novo em alguns minutos.')
            if len(ativos)>=limite:
                raise BuscaOcupada('O otimizador está ocupado. Tente novamente em alguns segundos.')
            # Só um resultado concluído por visitante; limite global impede
            # acumular resultados grandes em RAM mesmo com sessões distintas.
            for ident,job in list(self.jobs.items()):
                if job['dono']==dono and job['fim']: del self.jobs[ident]
            concluidos=sorted(((j['fim'],i) for i,j in self.jobs.items() if j['fim']))
            for _,ident in concluidos[:-30]: del self.jobs[ident]
            ident=secrets.token_urlsafe(24)
            job={'dono':dono,'evento':threading.Event(),'fim':None,'estado':'executando','completa':completa,'visto':time.monotonic(),
                 'progresso':{'fase':'preparando','avaliadas':0,'segundos':0},'resultado':None}
            self.jobs[ident]=job

        def progresso(dados):
            with self.lock: job['progresso']=dados

        def executar():
            try:
                resultado=e7_optimizer.otimizar(heroi,itens,**opcoes,cancelar=job['evento'],progresso=progresso)
                with self.lock:
                    job['resultado']=resultado
                    job['estado']='cancelada' if job['evento'].is_set() else ('erro' if 'erro' in resultado else 'concluida')
            except Exception:
                import logging
                logging.getLogger(__name__).exception('Falha interna no motor de busca')
                with self.lock:
                    job['resultado']={'erro':'Não foi possível concluir a busca. Revise os filtros e tente novamente.'}
                    job['estado']='erro'
            finally:
                with self.lock: job['fim']=time.monotonic()
        self.executor.submit(executar)
        return ident

    def obter(self, dono, ident):
        with self.lock:
            self._limpar()
            j=self.jobs.get(ident)
            if not j or j['dono']!=dono: return None
            j['visto']=time.monotonic()
            return {'id':ident,'estado':j['estado'],'progresso':dict(j['progresso']),
                    'resultado':j['resultado']}

    def cancelar(self, dono, ident):
        with self.lock:
            j=self.jobs.get(ident)
            if not j or j['dono']!=dono: return False
            j['evento'].set()
            return True


buscas=Buscas()
