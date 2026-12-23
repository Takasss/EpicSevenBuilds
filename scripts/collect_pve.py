"""Arquiva PvE oficial com fila persistente e coleta retomável.

Cada passada tem um teto de pedidos à API (`--max-requests`).
"""
import argparse
from datetime import datetime, timezone
import json
import sys
import time
import urllib.error

from e7 import e7_pve as pve

TARGETS = {
    'cacadas': [(str(b),str(level)) for b in range(1,6) for level in (9,11,13)],
    'abismo': [(str(f),'0') for f in range(1,121)],
    'abismo-desafio': [(str(f),'0') for f in range(1,21)],
    'expedicoes': [(str(b),str(level)) for b in range(1,6) for level in (1,2,3)],
    'rift': [('0','0')],
}


def seed(fetch=pve.request,path=None,modes=None,failures=None):
    """Põe na fila os rankings da publicação atual de cada modalidade.

    Cada modalidade é preparada por conta própria: um timeout no
    last-update-time de uma delas derrubava a coleta inteira, inclusive as
    tarefas que já estavam na fila, até a rotina seguinte. Agora a falha é
    registrada, o nome da modalidade entra em `failures` (se a lista for
    passada) e as outras seguem."""
    metadata={}
    for mode,segment in pve.MODES.items():
        if modes and mode not in modes: continue
        try:
            # A Expedição não tem last-update-time (404); publica junto com as Caçadas.
            meta=dict(metadata['cacadas']) if mode=='expedicoes' and 'cacadas' in metadata else fetch(('hunt' if mode=='expedicoes' else segment)+'/last-update-time',{})
            if mode=='rift':
                info={'pt':fetch('crack/info',{'lang_code':'pt'})}
                meta.update(info['pt'])
                try: info['en']=fetch('crack/info',{'lang_code':'en'})
                except Exception: pass  # o nome em inglês é enfeite; sem ele a tela usa o PT
                pve.save_rift_info(info,path)
            metadata[mode]=meta
            cycle=pve.period_code(meta.get('week_end_date'))
            if not cycle: continue
            pve.purge_stale(mode,cycle,path)
            pve.enqueue_many([(mode,target,level,world,'',cycle) for world in pve.WORLDS
                              for target,level in TARGETS[mode]],path)
        except StopIteration: break  # orçamento de consultas encerrado: não é falha da fonte
        except Exception as error:
            print(f'PvE: falha ao preparar {mode}: {type(error).__name__}: {str(error)[:200]}',file=sys.stderr,flush=True)
            if failures is not None: failures.append(mode)
            # A fonte pedindo para ir devagar vale para todas: não insiste nas outras.
            if isinstance(error,urllib.error.HTTPError) and error.code in (429,503): break
    return metadata


def collect(max_requests=800,path=None,rankings_only=False,seed_tasks=True,modes=None):
    if modes and any(mode not in pve.MODES for mode in modes): raise ValueError('Modalidade inválida')
    remaining=max_requests
    def fetch(endpoint,params):
        nonlocal remaining
        if remaining<=0: raise StopIteration('Orçamento de consultas encerrado')
        remaining-=1
        time.sleep(.12)
        return pve.request(endpoint,params)
    seed_failed=[]
    metadata=seed(fetch,path,modes,seed_failed) if seed_tasks else {}
    # Times de publicações antigas saem antes da coleta: a tela não os mostra
    # mais e são o que faz o banco crescer (ver TEAM_PUBLICATIONS_KEPT). Não
    # gasta consulta à Stove; o VACUUM só roda se algo foi apagado.
    pruned=sum(pve.prune_teams(mode,path=path) for mode in (modes or pve.MODES))
    if pruned: pve.compact(path)
    completed=failed=0
    # Rankings primeiro; depois times de Caçadas/Expedição (semanais e poucos) e
    # por fim o Abismo, sempre do herói mais usado para o menos usado, para que
    # um orçamento curto cubra todos os andares antes de aprofundar algum.
    order=("json_extract(payload,'$.hero')!='', json_extract(payload,'$.mode') IN ('abismo','abismo-desafio'), "
           "coalesce(json_extract(payload,'$.rank'),999), error IS NOT NULL, rowid")
    with pve.connection(path) as db:
        where='done=0';args=[]
        if modes:
            where+=" AND json_extract(payload,'$.mode') IN ("+','.join('?' for _ in modes)+')';args.extend(modes)
        tasks=list(db.execute(f'SELECT key,payload FROM tasks WHERE {where} ORDER BY {order} LIMIT ?', (*args,max_requests)))
    for row in tasks:
        task=json.loads(row['payload'])
        if rankings_only and task['hero']: continue
        if remaining<=0: break
        mode=task['mode'];now=datetime.now(timezone.utc).isoformat()
        try:
            data=pve.fetch_snapshot(mode,task['target'],task['level'],task['world'],task['hero'],metadata.get(mode),path,fetch)
            if not task['hero']:
                pve.enqueue_heroes(mode,task['target'],task['level'],task['world'],data.get('guide_list',[]),task['period'],path)
            with pve.connection(path) as db:
                db.execute('UPDATE tasks SET done=1,updated=?,error=NULL WHERE key=?',(now,row['key']))
            completed+=1
        except StopIteration: break
        except pve.SourceUnavailable as error:
            with pve.connection(path) as db:
                db.execute('UPDATE tasks SET done=2,updated=?,error=? WHERE key=?',(now,str(error),row['key']))
        except Exception as error:
            with pve.connection(path) as db:
                db.execute('UPDATE tasks SET updated=?,error=? WHERE key=?',(now,str(error)[:200],row['key']))
            failed+=1
            if isinstance(error,urllib.error.HTTPError) and error.code in (429,503): break
    return {'completed':completed,'failed':failed,'requests':max_requests-remaining,
            'pruned_team_snapshots':pruned,'seed_failed':seed_failed,**pve.catalog(path)}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--max-requests',type=int,default=800)
    parser.add_argument('--rankings-only',action='store_true')
    parser.add_argument('--modes',nargs='+',choices=list(pve.MODES),help='Coletar somente estas modalidades')
    parser.add_argument('--min-hours',type=float,default=0)
    args=parser.parse_args()
    marker=pve.DATABASE.with_suffix('.last-run')
    if args.min_hours and marker.exists() and time.time()-marker.stat().st_mtime<args.min_hours*3600:
        print('PvE: intervalo mínimo ainda não atingido.');return
    result=collect(args.max_requests,rankings_only=args.rankings_only,modes=args.modes)
    marker.write_text(datetime.now(timezone.utc).isoformat(),encoding='utf-8')
    print(json.dumps(result,ensure_ascii=True))
    if 'pending' in result:
        print(f"PvE: {result['pending']} tarefas ainda na fila depois desta passada (cada uma pode custar várias consultas).")
    # A coleta das outras modalidades valeu, mas a rotina precisa saber que
    # alguma ficou sem preparo: a saída diferente de zero vai para o log dela.
    if result.get('seed_failed'):
        print('PvE: modalidades sem preparo nesta passada: '+', '.join(result['seed_failed']),file=sys.stderr)
        return 1
    return 0


if __name__=='__main__': raise SystemExit(main())
