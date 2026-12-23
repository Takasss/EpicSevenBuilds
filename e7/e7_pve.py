"""Arquivo persistente das estatísticas públicas PvE da Stove.

Percentuais são observações, não contagens de batalhas. Recoletas da mesma
publicação substituem o recorte, e publicações anteriores são preservadas.
"""
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import lru_cache
import json
from pathlib import Path
import sqlite3
import urllib.parse
import urllib.request
from .e7_localization import expedition_bosses_pt

ROOT = Path(__file__).resolve().parents[1]
DATABASE = ROOT / 'data/pve.sqlite3'
BASE = 'https://api.onstove.com/pub-meta/v1.0/epic7/guide/'
# world_steam saiu: o Abismo responde 92002 "Invalid world code" e a Expedição
# 92500; as Caçadas devolvem lista vazia para qualquer código inventado.
WORLDS = {'world_global':'Global','world_eu':'Europa','world_asia':'Ásia',
          'world_kor':'Coreia','world_jpn':'Japão'}
MODES = {'cacadas':'hunt','abismo':'abyss','abismo-desafio':'abyss-challenge',
         'expedicoes':'expedition','rift':'crack'}
# Nomes como o guia oficial mostra. O guia não tem versão em português (/pt
# redireciona para /en) e expedition/boss-tip só traz o código (PHERUS, LICH…).
BOSSES = {'cacadas': [('1','Wyvern'),('2','Golem'),('3','Banshee'),('4','Azimanak'),('5','Caídes')],
          'expedicoes':[('1','Brutal Pherus'),('2','Blooming Snag Lich'),('3','Hopeless Symaqus'),
                        ('4','Destructive Gigantes'),('5','Pain Pursuer Moroi')]}
# Times só dos mais usados de cada ranking. O ranking tem até ~390 heróis e cada
# lista de times custa 3–4 páginas: buscar todos dava 176 mil consultas por
# publicação, quando a rotina faz algumas centenas por execução.
TEAM_TOP = {'cacadas':10,'expedicoes':10,'abismo':5,'abismo-desafio':5,'rift':10}
# Confirmado no módulo público expedition/ranking da Stove (02/11/2026).
BOSS_ELEMENTS = {'cacadas':dict(zip('12345',('fire','wind','ice','dark','light'))),
                 'expedicoes':dict(zip('12345',('fire','wind','ice','dark','light')))}
SOURCE_PAGES = {'cacadas':'hunt','abismo':'abyss','abismo-desafio':'abyssChallenge',
                'expedicoes':'expedition/ranking','rift':'rift'}
# Publicações de times guardadas por modalidade. A tela só mostra a mais recente
# (periodo=latest); a anterior fica de margem enquanto a nova ainda é coletada.
# Times do Abismo ocupam ~87 MB por publicação; guardar todas levaria o banco a
# gigabytes em um ano. Rankings de heróis (leves) continuam com histórico inteiro.
TEAM_PUBLICATIONS_KEPT = 2
# Só o que a tela usa; o resto (cargo, elemento, raridade) vem do catálogo de heróis.
ROW_FIELDS = ('hero_code','hero_name','hero_ranking','team_ranking','specific_gravity','success_rate')


class SourceUnavailable(ValueError):
    """A consulta pública é válida localmente, mas a origem não a disponibiliza."""


# Bancos já confirmados em WAL neste processo: a troca só é tentada uma vez.
_EM_WAL = set()


def _modo_wal(db, path):
    """Põe o banco em WAL (fica gravado no arquivo, vale para todo processo).

    No journal antigo, quem lê espera a gravação terminar: com a coleta
    gravando, o catálogo da aba PvE chegou a esperar os 15 s inteiros do
    `timeout` (medido no servidor em 08/11/2026). Em WAL a leitura enxerga o
    último estado confirmado e não espera a coleta. A troca precisa do banco
    livre por um instante; ocupado, fica para a próxima conexão em vez de
    atrasar quem só queria ler."""
    chave = str(path)
    if chave in _EM_WAL:
        return
    try:
        if db.execute('PRAGMA journal_mode').fetchone()[0].lower() != 'wal':
            db.execute('PRAGMA busy_timeout=250')
            try:
                db.execute('PRAGMA journal_mode=WAL')
            finally:
                db.execute('PRAGMA busy_timeout=15000')
        if db.execute('PRAGMA journal_mode').fetchone()[0].lower() == 'wal':
            _EM_WAL.add(chave)
    except sqlite3.OperationalError:
        pass


def _carimbo(path):
    """Muda a cada gravação confirmada. Em WAL a gravação vai primeiro para o
    `-wal` e o arquivo principal só muda no checkpoint, então os dois contam:
    olhar só o principal deixaria a tela com dados velhos até o checkpoint.

    Um `-wal` vazio não conta: o SQLite o cria quando uma conexão abre e o
    apaga quando a última fecha, sem gravação nenhuma, e cada vaivém desses
    trocava a chave do cache (leitura refeita, entradas repetidas na memória)."""
    partes = []
    for arquivo in (Path(path), Path(str(path) + '-wal')):
        try:
            st = arquivo.stat()
            partes.append((st.st_mtime_ns, st.st_size))
        except OSError:
            partes.append(None)
    if partes[1] and not partes[1][1]:
        partes[1] = None
    return tuple(partes) if partes[0] else None


@contextmanager
def connection(path=None):
    path = Path(path or DATABASE)
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=15)
    db.row_factory = sqlite3.Row
    try:
        _modo_wal(db, path)
        # Em WAL, NORMAL só arrisca a última transação numa queda de energia
        # (nunca corrompe o banco) e poupa um fsync por gravação da coleta.
        db.execute('PRAGMA synchronous=NORMAL')
        db.executescript('''
          CREATE TABLE IF NOT EXISTS snapshots (
            mode TEXT, target TEXT, level TEXT, world TEXT, kind TEXT, hero TEXT,
            period TEXT, start TEXT, season TEXT, observed TEXT, complete INTEGER,
            payload TEXT, PRIMARY KEY(mode,target,level,world,kind,hero,period,season));
          CREATE TABLE IF NOT EXISTS info (
            chave TEXT PRIMARY KEY, valor TEXT, observed TEXT);
          CREATE TABLE IF NOT EXISTS tasks (
            key TEXT PRIMARY KEY, payload TEXT, done INTEGER DEFAULT 0,
            updated TEXT, error TEXT);
          CREATE INDEX IF NOT EXISTS pve_snapshot_lookup
            ON snapshots(mode,target,level,kind,period,world,hero,season);
          CREATE INDEX IF NOT EXISTS pve_snapshot_period ON snapshots(mode,period DESC);
          CREATE INDEX IF NOT EXISTS pve_snapshot_observed ON snapshots(observed);
          CREATE INDEX IF NOT EXISTS pve_pending_lookup ON tasks (
            json_extract(payload,'$.mode'),json_extract(payload,'$.target'),
            json_extract(payload,'$.level'),json_extract(payload,'$.hero'),
            json_extract(payload,'$.world')) WHERE done=0;
          CREATE INDEX IF NOT EXISTS pve_unavailable_lookup ON tasks (
            json_extract(payload,'$.mode'),json_extract(payload,'$.target'),
            json_extract(payload,'$.level'),json_extract(payload,'$.hero'),
            json_extract(payload,'$.world')) WHERE done=2 OR error IS NOT NULL;
        ''')
        yield db
        db.commit()
    finally:
        db.close()


def period_code(value):
    """'2026-10-28' e '20261028' viram a mesma publicação."""
    return str(value or '').replace('-','')


def validate(mode, target, level):
    if mode not in MODES:
        raise ValueError('Modalidade inválida')
    target, level = str(target), str(level)
    valid = (mode == 'cacadas' and target in '12345' and len(target)==1 and level in ('9','11','13') or
             mode == 'abismo' and target.isdigit() and 1 <= int(target) <= 120 and level == '0' or
             mode == 'abismo-desafio' and target.isdigit() and 1 <= int(target) <= 20 and level == '0' or
             mode == 'expedicoes' and target in '12345' and len(target)==1 and level in ('1','2','3') or
             mode == 'rift' and target == '0' and level in ('0','1','2','3','4','5'))
    if not valid: raise ValueError('Fase ou dificuldade inválida')
    return target, level


def request(path, params):
    if not all(part and part.replace('-','').isalnum() for part in path.split('/')):
        raise ValueError('Consulta inválida')
    url = BASE + path + '?' + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={'User-Agent':'EpicSevenBuilds-PvE/1.0', 'Accept':'application/json'})
    with urllib.request.urlopen(req, timeout=20) as response:
        body = response.read(8*1024*1024+1)
    if len(body)>8*1024*1024: raise ValueError('Resposta PvE grande demais')
    data = json.loads(body)
    if data.get('code') in (400,92002):
        raise SourceUnavailable('A fonte oficial não disponibilizou este recorte')
    if data.get('code') != 0 or not isinstance(data.get('value'), dict):
        raise ValueError('A fonte oficial não forneceu dados válidos')
    return data['value']


def params_for(mode, target, level, world, hero=''):
    target, level = validate(mode,target,level)
    if world not in WORLDS: raise ValueError('Servidor inválido')
    if hero and (not hero.isalnum() or len(hero)>32): raise ValueError('Herói inválido')
    params = {'world_code':world,'lang_code':'pt'}
    if mode=='cacadas': params.update(dungeon=target,stage=level)
    elif mode in ('abismo','abismo-desafio'): params['floor']=target
    elif mode=='expedicoes': params.update(boss_type=target,boss_level=level)
    if hero: params['hero_code']=hero
    return params


def _compact(row):
    item = {key: row[key] for key in ROW_FIELDS if key in row}
    if isinstance(row.get('hero_list'), list):
        item['hero_list'] = [{'hero_code':h.get('hero_code'),'hero_name':h.get('hero_name')}
                             for h in row['hero_list'] if isinstance(h, dict)]
    return item


def save(mode,target,level,world,kind,hero,payload,metadata=None,path=None):
    """Só uma publicação completa pode substituir outra completa."""
    metadata=metadata or {}
    rows=payload.get('guide_list',[])
    if not isinstance(rows,list): raise ValueError('Lista PvE inválida')
    if any(row.get('world_code',world)!=world for row in rows):
        raise ValueError('Resposta pertence a outro servidor')
    dates={str(r.get('date_code') or r.get('release_date')) for r in rows if r.get('date_code') or r.get('release_date')}
    if len(dates)>1: raise ValueError('Resposta mistura publicações')
    period=period_code(next(iter(dates),metadata.get('week_end_date')))
    if not period: raise ValueError('Resposta sem data de publicação')
    if len(period)!=8 or not period.isdigit(): raise ValueError('Data PvE inválida')
    total=payload.get('total_count',len(rows))
    if len(rows)<int(total): raise ValueError('Recorte incompleto: faltam páginas')
    stored={'total_count':total,'guide_list':[_compact(row) for row in rows]}
    if 'top_specific_gravity' in payload: stored['top_specific_gravity']=payload['top_specific_gravity']
    now=datetime.now(timezone.utc).isoformat()
    with connection(path) as db:
        db.execute('INSERT OR REPLACE INTO snapshots VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
          (mode,str(target),str(level),world,kind,hero,period,metadata.get('week_start_date'),
           metadata.get('season_code',''),now,1,json.dumps(stored,ensure_ascii=False,allow_nan=False)))
    return period


def fetch_snapshot(mode,target,level,world,hero='',metadata=None,path=None,fetch=None):
    fetch=fetch or request
    params=params_for(mode,target,level,world,hero)
    if mode=='rift' and hero:
        with connection(path) as db:
            ranking=db.execute("SELECT payload FROM snapshots WHERE mode='rift' AND world=? AND kind='heroes' ORDER BY period DESC LIMIT 1",(world,)).fetchone()
        rank=next((h.get('hero_ranking') for h in json.loads(ranking['payload']).get('guide_list',[]) if h.get('hero_code')==hero),None) if ranking else None
        if rank is None: raise ValueError('Ranking da Fenda indisponível para este herói')
        params.update(floor=level if level!='0' else '1',rank=rank)
    segment=MODES[mode]
    endpoint=('team-ranking' if hero else 'ranking') if mode=='expedicoes' else ('hero-team-ranking' if hero else 'hero-ranking')
    if not hero and mode in ('cacadas','abismo','abismo-desafio'):
        # /all devolve o ranking inteiro numa resposta só (total_count vem 0).
        endpoint += '/all'
    result=None; rows=[]; signatures=set(); page=1
    while True:
        value=fetch(segment+'/'+endpoint,{**params,'current_page':page})
        batch=value.get('guide_list',[])
        if not isinstance(batch,list): raise ValueError('Lista de origem inválida')
        signature=json.dumps(batch,sort_keys=True)
        if batch and signature in signatures: raise ValueError('A origem repetiu uma página')
        signatures.add(signature)
        result=value if result is None else result
        rows.extend(batch)
        total=int(value.get('total_count',len(rows)))
        if len(rows)>=total: break
        if not batch or page>=1000: raise ValueError('Paginação oficial incompleta')
        page+=1
    result['guide_list']=rows
    if rows or (metadata or {}).get('week_end_date'):
        save(mode,target,level,world,'teams' if hero else 'heroes',hero,result,metadata,path)
    return result


def _task(mode,target,level,world,hero='',period='',rank=0):
    task={'mode':mode,'target':str(target),'level':str(level),'world':world,'hero':hero,'period':period_code(period)}
    # A posição no ranking só ordena a fila; fora da chave para não duplicar tarefa.
    return json.dumps(task,sort_keys=True), json.dumps({**task,'rank':rank})


def enqueue_many(tasks,path=None):
    with connection(path) as db:
        db.executemany('INSERT OR IGNORE INTO tasks(key,payload) VALUES (?,?)',[_task(*t) for t in tasks])


def enqueue(mode,target,level,world,hero='',period='',path=None):
    enqueue_many([(mode,target,level,world,hero,period)],path)


def enqueue_heroes(mode,target,level,world,heroes,period,path=None):
    ranked=sorted((h for h in heroes if h.get('hero_code')),key=lambda h:h.get('hero_ranking') or 999)
    tasks=[]
    for position,hero in enumerate(ranked[:TEAM_TOP[mode]],1):
        rank=hero.get('hero_ranking') or position
        for section in (('1','2','3','4','5') if mode=='rift' else (str(level),)):
            tasks.append((mode,target,section,world,hero['hero_code'],period,rank))
    enqueue_many(tasks,path)


def purge_stale(mode,period,path=None):
    """A Stove só serve a publicação atual: tarefa de ciclo anterior traria o
    dado novo com o rótulo velho e duplicaria consultas."""
    with connection(path) as db:
        db.execute("DELETE FROM tasks WHERE json_extract(payload,'$.mode')=? AND json_extract(payload,'$.period')<?",
                   (mode,period_code(period)))


def prune_teams(mode, keep=TEAM_PUBLICATIONS_KEPT, path=None):
    """Apaga os times das publicações mais velhas que as `keep` mais recentes
    desta modalidade e devolve quantos recortes saíram.

    Só `kind='teams'`: os rankings de heróis nunca são apagados. As
    publicações são contadas por modalidade porque cada uma tem seu ciclo
    (o Abismo e as Caçadas não precisam publicar na mesma data)."""
    with connection(path) as db:
        recent = [r[0] for r in db.execute(
            "SELECT DISTINCT period FROM snapshots WHERE mode=? AND kind='teams' ORDER BY period DESC LIMIT ?",
            (mode, keep))]
        if len(recent) < keep:
            return 0
        return db.execute("DELETE FROM snapshots WHERE mode=? AND kind='teams' AND period<?",
                          (mode, min(recent))).rowcount


def compact(path=None):
    """Devolve ao disco o espaço liberado por `prune_teams`. VACUUM reescreve o
    arquivo inteiro (segundos em ~130 MB) e trava escrita nesse intervalo; o
    painel só lê e espera até 15 s pelo lock (`timeout` em `connection`)."""
    db = sqlite3.connect(Path(path or DATABASE), timeout=60, isolation_level=None)
    try:
        db.execute('VACUUM')
    finally:
        db.close()


def save_rift_info(por_idioma, path=None):
    """Guarda o `crack/info` da Stove (nome, regra e datas da temporada).

    Sem isto a aba só sabia dizer "Temporada da Fenda" e, com a Fenda entre
    temporadas (a ss5 acabou em 27/08/2026 e a Stove passou a devolver lista
    vazia), mostrava "indisponível" sem dizer por quê.
    """
    saida = {}
    for idioma, info in (por_idioma or {}).items():
        if not isinstance(info, dict) or not info.get('season_code'):
            continue
        saida[idioma] = {'titulo': str(info.get('crack_title') or ''),
                         'regra': str(info.get('crack_desc') or ''),
                         'temporada': str(info.get('season_code') or ''),
                         'inicio': str(info.get('season_start_date') or ''),
                         'fim': str(info.get('season_end_date') or ''),
                         'elementos': [str(e) for e in (info.get('attribute_code') or []) if e]}
    if not saida:
        return
    with connection(path) as db:
        db.execute('INSERT OR REPLACE INTO info VALUES (?,?,?)',
                   ('rift', json.dumps(saida, ensure_ascii=False), datetime.now(timezone.utc).isoformat()))


def catalog(path=None):
    # O catálogo é lido a cada abertura da aba e só muda quando a coleta grava.
    file = Path(path or DATABASE)
    return _catalog(str(file), _carimbo(file))


@lru_cache(maxsize=4)
def _catalog(path, stamp):
    with connection(path) as db:
        periods=[r[0] for r in db.execute('SELECT DISTINCT period FROM snapshots ORDER BY period DESC')]
        count=db.execute('SELECT count(*) FROM snapshots').fetchone()[0]
        pending=db.execute('SELECT count(*) FROM tasks WHERE done=0').fetchone()[0]
        updated=db.execute('SELECT max(observed) FROM snapshots').fetchone()[0]
        rift=db.execute("SELECT valor FROM info WHERE chave='rift'").fetchone()
    return {'rift':json.loads(rift[0]) if rift else {},'worlds':WORLDS,'bosses':BOSSES,'boss_elements':BOSS_ELEMENTS,
            'expedition_bosses_pt':expedition_bosses_pt(),
            'abyss_floors':{'normal':120,'challenge':20},
            'periods':periods,'snapshots':count,'pending':pending,'updated':updated}


def query(mode,target,level,world='all',period='all',hero='',path=None):
    target,level=validate(mode,target,level)
    if world!='all' and world not in WORLDS: raise ValueError('Servidor inválido')
    if period not in ('all','latest') and not (len(period)==8 and period.isdigit()): raise ValueError('Período inválido')
    if hero and (not hero.isalnum() or len(hero)>32): raise ValueError('Herói inválido')
    file=Path(path or DATABASE)
    # Times de um herói exigem ler todas as listas do recorte; o carimbo do
    # arquivo (e do -wal) invalida a memória assim que a coleta grava algo.
    return _query(mode,target,level,world,period,hero,str(file),_carimbo(file))


@lru_cache(maxsize=256)
def _query(mode,target,level,world,period,hero,path,stamp):
    sql='SELECT * FROM snapshots WHERE mode=? AND target=? AND level=? AND kind=?'
    args=[mode,target,level,'teams' if hero else 'heroes']
    # Composições podem vir da consulta de qualquer membro; filtra e deduplica abaixo.
    if world!='all': sql+=' AND world=?';args.append(world)
    if period=='latest':
        # A publicação é comum a todos os recortes da modalidade. Times ainda
        # não coletados neste ciclo não devem reaparecer com números antigos.
        sql+=' AND period=(SELECT max(period) FROM snapshots WHERE mode=?)';args.append(mode)
    elif period!='all':
        sql+=' AND period=?';args.append(period)
    if mode=='rift' and period in ('all','latest'):
        # Não combinar chefes/elementos de temporadas diferentes no acumulado.
        sql+=" AND season=(SELECT season FROM snapshots WHERE mode='rift' AND season!='' ORDER BY period DESC,observed DESC LIMIT 1)"
    # Preserve the primary-key order used before adding lookup indexes: the
    # first observation of a composition wins when multiple members report it.
    sql+=' ORDER BY world,kind,hero,period,season'
    pending_sql="SELECT count(*) FROM tasks WHERE done=0 AND json_extract(payload,'$.mode')=? AND json_extract(payload,'$.target')=? AND json_extract(payload,'$.level')=? AND json_extract(payload,'$.hero')=?"
    pending_args=[mode,target,level,hero]
    if world!='all': pending_sql+=" AND json_extract(payload,'$.world')=?";pending_args.append(world)
    with connection(path) as db:
        snapshots=list(db.execute(sql,args))
        pending=db.execute(pending_sql,pending_args).fetchone()[0]
        unavailable=db.execute(pending_sql.replace('done=0','(done=2 OR error IS NOT NULL)'),pending_args).fetchone()[0]
    grouped={};seen=set();observations=[]
    for snapshot in snapshots:
        payload=json.loads(snapshot['payload'])
        observations.append({'world':snapshot['world'],'period':snapshot['period'],'start':snapshot['start'],
                             'season':snapshot['season'],'observed':snapshot['observed']})
        for row in payload.get('guide_list',[]):
            members=row.get('hero_list') or []
            if hero and not any(h.get('hero_code')==hero for h in members): continue
            identity=tuple(sorted(h.get('hero_code','') for h in members)) if hero else row.get('hero_code')
            if not identity: continue
            key=(snapshot['world'],snapshot['period'],snapshot['season'],identity)
            if key in seen: continue
            seen.add(key)
            item=grouped.setdefault(identity,{'hero_code':row.get('hero_code'),'hero_name':row.get('hero_name'),
                  'hero_list':members,'observations':[]})
            value=row.get('success_rate') if mode=='expedicoes' else row.get('specific_gravity')
            item['observations'].append({'world':snapshot['world'],'period':snapshot['period'],
                       'season':snapshot['season'],'value':value})
    for item in grouped.values():
        values=[o['value'] for o in item['observations'] if type(o['value']) in (int,float)]
        item['mean']=sum(values)/len(values) if values else None
        item['samples']=len(values)
    items=sorted(grouped.values(),key=lambda i:-(i['mean'] if i['mean'] is not None else -1))
    return {'items':items,'sources':observations,'pending':pending,'unavailable':unavailable,'kind':'teams' if hero else 'heroes',
            'metric':'Média dos percentuais nos recortes em que aparece, com o mesmo peso por servidor e publicação. Não é uma taxa global ponderada nem número de batalhas.',
            'source_url':'https://epic7.onstove.com/en/guide/'+SOURCE_PAGES[mode]}
