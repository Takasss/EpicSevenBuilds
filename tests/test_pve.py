import re
import tempfile
import time
from pathlib import Path
import unittest
from unittest.mock import patch

from e7 import e7_pve as pve


class PveTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.db=Path(self.tmp.name)/'pve.sqlite3'

    def save(self,rows,date='20261028',world='world_global',kind='heroes',hero=''):
        payload={'total_count':len(rows),'guide_list':[dict(row,date_code=date) for row in rows]}
        pve.save('abismo','51','0',world,kind,hero,payload,path=self.db)

    def test_queue_indexes_follow_failure_and_completion_without_stale_counts(self):
        self.save([{'hero_code':'c1','specific_gravity':10}])
        pve.enqueue('abismo','51','0','world_global',period='20261028',path=self.db)
        def counts():
            # o teste é das contas, não da memória: no Windows 10 duas gravações
            # no mesmo tique de 15 ms deixam o carimbo do arquivo igual
            pve._query.cache_clear()
            result=pve.query('abismo','51','0',path=self.db)
            return result['pending'],result['unavailable']
        self.assertEqual(counts(),(1,0))
        with pve.connection(self.db) as db:
            db.execute("UPDATE tasks SET error='temporary connection failure'")
        self.assertEqual(counts(),(1,1))
        with pve.connection(self.db) as db:
            db.execute('UPDATE tasks SET done=2,error=NULL')
        self.assertEqual(counts(),(0,1))
        with pve.connection(self.db) as db:
            db.execute('UPDATE tasks SET done=1,error=NULL')
            plan=' '.join(str(tuple(row)) for row in db.execute(
                "EXPLAIN QUERY PLAN SELECT count(*) FROM tasks WHERE done=0 "
                "AND json_extract(payload,'$.mode')='abismo' "
                "AND json_extract(payload,'$.target')='51'"))
            self.assertIn('pve_pending_lookup',plan)
        self.assertEqual(counts(),(0,0))

    def test_recollection_does_not_add_and_history_is_preserved(self):
        row={'hero_code':'c1','hero_name':'One','specific_gravity':10}
        self.save([row]);self.save([row]);self.save([dict(row,specific_gravity=30)],'20261104')
        data=pve.query('abismo','51','0',path=self.db)
        self.assertEqual(data['items'][0]['mean'],20)
        self.assertEqual(data['items'][0]['samples'],2)
        self.assertEqual(pve.catalog(self.db)['snapshots'],2)

    def test_team_obtained_through_two_heroes_is_not_counted_twice(self):
        row={'specific_gravity':7,'hero_list':[{'hero_code':'c1'},{'hero_code':'c2'}]}
        self.save([row],kind='teams',hero='c1');self.save([row],kind='teams',hero='c2')
        self.save([row],world='world_eu',kind='teams',hero='c1')
        data=pve.query('abismo','51','0',hero='c1',path=self.db)
        self.assertEqual(len(data['items']),1)
        self.assertEqual(data['items'][0]['samples'],2)

    def test_all_pages_collected_and_incomplete_response_preserves_previous(self):
        def fetch(endpoint,params):
            return {'total_count':2,'guide_list':[{'hero_code':'c'+str(params['current_page']),
                      'date_code':'20261028','specific_gravity':2}]}
        pve.fetch_snapshot('abismo','51','0','world_global',path=self.db,fetch=fetch)
        self.assertEqual(len(pve.query('abismo','51','0',path=self.db)['items']),2)
        with self.assertRaises(ValueError):
            pve.save('abismo','51','0','world_global','heroes','',
                     {'total_count':3,'guide_list':[{'date_code':'20261028'}]},path=self.db)
        self.assertEqual(len(pve.query('abismo','51','0',path=self.db)['items']),2)

    def test_empty_is_not_a_fake_hero_and_repeated_pages_rejected(self):
        pve.fetch_snapshot('rift','0','0','world_eu',path=self.db,
                          fetch=lambda *a:{'total_count':0,'guide_list':[]})
        self.assertEqual(pve.query('rift','0','0',path=self.db)['items'],[])
        with self.assertRaises(ValueError):
            pve.fetch_snapshot('abismo','51','0','world_global',path=self.db,
              fetch=lambda *a:{'total_count':3,'guide_list':[{'hero_code':'c1','date_code':'20261028'}]})

    def test_invalid_world_and_target_rejected(self):
        with self.assertRaises(ValueError):pve.params_for('abismo','121','0','world_global')
        with self.assertRaises(ValueError):pve.query('abismo','51','0',world='made-up',path=self.db)

    def test_rift_info_reaches_the_catalog(self):
        # sem temporada guardada o catálogo devolve {} e a tela usa o genérico
        self.assertEqual(pve.catalog(self.db)['rift'],{})
        pve.save_rift_info({'pt':{'crack_title':'Pesadelo do Oceano','crack_desc':'Só Terra',
                                  'season_code':'crevicehunt_ss5','season_start_date':'2026-01-08',
                                  'season_end_date':'2026-08-27','attribute_code':['wind']},
                            'en':{'code':90002}},path=self.db)
        rift=pve.catalog(self.db)['rift']
        self.assertEqual(sorted(rift),['pt'])
        self.assertEqual((rift['pt']['titulo'],rift['pt']['fim'],rift['pt']['elementos']),
                         ('Pesadelo do Oceano','2026-08-27',['wind']))
        # resposta sem temporada não apaga a que já está guardada
        pve.save_rift_info({'pt':{}},path=self.db)
        self.assertEqual(pve.catalog(self.db)['rift']['pt']['temporada'],'crevicehunt_ss5')

    def test_rift_seasons_are_not_mixed_in_default_view(self):
        for date,season,hero in [('20261021','old','c1'),('20261028','new','c2')]:
            pve.save('rift','0','0','world_global','heroes','',
              {'total_count':1,'guide_list':[{'date_code':date,'hero_code':hero,'specific_gravity':10}]},
              {'season_code':season},path=self.db)
        self.assertEqual([i['hero_code'] for i in pve.query('rift','0','0',path=self.db)['items']],['c2'])
        self.assertEqual([i['hero_code'] for i in pve.query('rift','0','0',period='20261021',path=self.db)['items']],['c1'])
        self.assertEqual([i['hero_code'] for i in pve.query('rift','0','0',period='latest',path=self.db)['items']],['c2'])

    def test_unavailable_source_finishes_task_without_fake_snapshot(self):
        from scripts.collect_pve import collect
        pve.enqueue('abismo','51','0','world_eu',period='20261028',path=self.db)
        with patch.object(pve,'request',side_effect=pve.SourceUnavailable('Indisponível')),patch('scripts.collect_pve.time.sleep'):
            result=collect(max_requests=10,path=self.db,seed_tasks=False)
        self.assertEqual(result['snapshots'],0)
        self.assertEqual(result['pending'],0)
        with pve.connection(self.db) as db:self.assertEqual(db.execute('select done from tasks').fetchone()[0],2)

    def test_rift_team_uses_official_hero_rank_and_control_section(self):
        pve.save('rift','0','0','world_global','heroes','',
          {'total_count':1,'guide_list':[{'hero_code':'c1','hero_ranking':2,'date_code':'20261028'}]},
          {'season_code':'season5'},path=self.db)
        def fetch(endpoint,params):
            self.assertEqual(params['floor'],'3')
            self.assertEqual(params['rank'],2)
            return {'total_count':1,'guide_list':[{'date_code':'20261028',
                    'hero_list':[{'hero_code':'c1'},{'hero_code':'c2'}],'specific_gravity':10}]}
        pve.fetch_snapshot('rift','0','3','world_global','c1',{'season_code':'season5'},self.db,fetch)
        self.assertEqual(len(pve.query('rift','0','3',hero='c1',path=self.db)['items']),1)

    def test_only_top_heroes_get_team_tasks_and_stale_cycle_is_purged(self):
        heroes=[{'hero_code':'c%d'%i,'hero_ranking':i} for i in range(1,40)]
        pve.enqueue_heroes('cacadas','1','13','world_global',heroes,'2026-10-28',path=self.db)
        pve.enqueue_heroes('cacadas','1','13','world_global',heroes,'20261028',path=self.db)
        with pve.connection(self.db) as db:
            self.assertEqual(db.execute('select count(*) from tasks').fetchone()[0],pve.TEAM_TOP['cacadas'])
        pve.enqueue('abismo','1','0','world_global',period='20261028',path=self.db)
        pve.purge_stale('cacadas','20261104',path=self.db)
        with pve.connection(self.db) as db:
            modes=[r[0] for r in db.execute("select json_extract(payload,'$.mode') from tasks")]
        self.assertEqual(modes,['abismo'])

    def test_saved_payload_keeps_only_what_the_page_reads(self):
        row={'hero_code':'c1','hero_name':'One','specific_gravity':10,'grade':5,'job_code':'knight',
             'hero_list':[{'hero_code':'c1','hero_name':'One','attribute_code':'ice'}]}
        self.save([row])
        with pve.connection(self.db) as db:
            stored=__import__('json').loads(db.execute('select payload from snapshots').fetchone()[0])
        self.assertEqual(stored['guide_list'][0],{'hero_code':'c1','hero_name':'One','specific_gravity':10,
                         'hero_list':[{'hero_code':'c1','hero_name':'One'}]})

    def test_query_sees_new_collection_despite_cache(self):
        self.save([{'hero_code':'c1','specific_gravity':10}])
        self.assertEqual(len(pve.query('abismo','51','0',path=self.db)['items']),1)
        # a coleta nunca grava duas vezes no mesmo tique do relógio do Windows
        # (15 ms), que é a resolução do carimbo do arquivo
        time.sleep(0.1)
        self.save([{'hero_code':'c2','specific_gravity':10}],'20261104')
        self.assertEqual(len(pve.query('abismo','51','0',path=self.db)['items']),2)

    def test_wal_reading_does_not_wait_for_collection_writing(self):
        # No journal antigo, uma gravação em andamento travava a aba PvE por até
        # 15 s (o timeout da conexão). Em WAL a leitura vê o último estado salvo.
        import sqlite3, time
        self.save([{'hero_code':'c1','specific_gravity':10}])
        self.assertEqual(pve.catalog(path=self.db)['snapshots'],1)
        raw=sqlite3.connect(self.db)   # `with` do sqlite3 não fecha a conexão
        self.assertEqual(raw.execute('PRAGMA journal_mode').fetchone()[0],'wal');raw.close()
        escritor=sqlite3.connect(self.db,timeout=1,isolation_level=None)
        self.addCleanup(escritor.close)
        escritor.execute('BEGIN EXCLUSIVE')
        escritor.execute("INSERT INTO snapshots VALUES ('abismo','52','0','world_global','heroes','','20261028','','','x',1,'{}')")
        pve._catalog.cache_clear();pve._query.cache_clear()
        inicio=time.monotonic()
        self.assertEqual(pve.catalog(path=self.db)['snapshots'],1,'a linha não confirmada não aparece')
        self.assertEqual(len(pve.query('abismo','51','0',path=self.db)['items']),1)
        self.assertLess(time.monotonic()-inicio,1,'a leitura não pode esperar a gravação')
        escritor.execute('COMMIT')
        self.assertEqual(pve.catalog(path=self.db)['snapshots'],2)

    def test_cache_sees_write_still_only_in_wal_file(self):
        # Com outra conexão aberta o SQLite não faz checkpoint ao fechar, e a
        # gravação fica só no -wal: o carimbo precisa olhar os dois arquivos.
        import sqlite3
        self.save([{'hero_code':'c1','specific_gravity':10}])
        self.assertEqual(len(pve.query('abismo','51','0',path=self.db)['items']),1)
        segura=sqlite3.connect(self.db);self.addCleanup(segura.close)
        segura.execute('SELECT count(*) FROM snapshots').fetchone()
        principal=self.db.stat().st_mtime_ns,self.db.stat().st_size
        self.save([{'hero_code':'c2','specific_gravity':10}],'20261104')
        self.assertTrue(Path(str(self.db)+'-wal').stat().st_size>0)
        self.assertEqual(len(pve.query('abismo','51','0',path=self.db)['items']),2)
        self.assertEqual(pve.catalog(path=self.db)['snapshots'],2)
        self.assertEqual((self.db.stat().st_mtime_ns,self.db.stat().st_size),principal,
                         'o teste só vale se a gravação ainda não chegou ao arquivo principal')

    def test_challenge_has_20_independent_floors_and_official_endpoints(self):
        for floor in ('1','20'):
            params=pve.params_for('abismo-desafio',floor,'0','world_global')
            self.assertEqual(params['floor'],floor)
        for floor in ('0','21','120'):
            with self.assertRaises(ValueError):pve.validate('abismo-desafio',floor,'0')
        def fetch(endpoint,params):
            self.assertEqual(endpoint,'abyss-challenge/hero-ranking/all')
            return {'total_count':0,'guide_list':[{'hero_code':'c1','date_code':'20261028','specific_gravity':43.75}]}
        pve.fetch_snapshot('abismo-desafio','1','0','world_global',path=self.db,fetch=fetch)
        self.assertEqual(pve.query('abismo','1','0',path=self.db)['items'],[])
        data=pve.query('abismo-desafio','1','0',path=self.db)
        self.assertEqual(data['items'][0]['mean'],43.75)
        self.assertTrue(data['source_url'].endswith('/abyssChallenge'))
        def teams(endpoint,params):
            self.assertEqual(endpoint,'abyss-challenge/hero-team-ranking')
            self.assertEqual(params['hero_code'],'c1')
            return {'total_count':1,'guide_list':[{'date_code':'20261028','specific_gravity':7,'hero_list':[{'hero_code':'c1'}]}]}
        pve.fetch_snapshot('abismo-desafio','1','0','world_global',hero='c1',path=self.db,fetch=teams)
        self.assertEqual(pve.query('abismo-desafio','1','0',hero='c1',path=self.db)['items'][0]['mean'],7)

    def test_latest_does_not_mix_history_or_show_teams_from_old_cycle(self):
        self.save([{'hero_code':'c1','specific_gravity':10}])
        self.save([{'hero_code':'c1','specific_gravity':30}],'20261104')
        self.save([{'hero_list':[{'hero_code':'c1'}],'specific_gravity':15}],kind='teams',hero='c1')
        latest=pve.query('abismo','51','0',period='latest',path=self.db)
        self.assertEqual(latest['items'][0]['mean'],30)
        self.assertEqual({s['period'] for s in latest['sources']},{'20261104'})
        self.assertEqual(pve.query('abismo','51','0',hero='c1',period='latest',path=self.db)['items'],[])

    def test_expedition_uses_success_metric_and_official_elements(self):
        pve.save('expedicoes','1','3','world_global','heroes','',{'guide_list':[
            {'date_code':'20261028','hero_code':'c1','specific_gravity':12,'success_rate':83.2}]},path=self.db)
        self.assertEqual(pve.query('expedicoes','1','3',path=self.db)['items'][0]['mean'],83.2)
        self.assertEqual(pve.catalog(self.db)['boss_elements']['expedicoes'],
                         {'1':'fire','2':'wind','3':'ice','4':'dark','5':'light'})

    def test_seed_and_collection_can_target_challenge_without_other_modes(self):
        from scripts.collect_pve import seed,collect
        calls=[]
        def metadata(endpoint,params):
            calls.append(endpoint)
            return {'week_end_date':'20261028','week_start_date':'20260731'}
        seed(metadata,self.db,modes=['abismo-desafio'])
        self.assertEqual(calls,['abyss-challenge/last-update-time'])
        with pve.connection(self.db) as db:self.assertEqual(db.execute('SELECT count(*) FROM tasks').fetchone()[0],100)
        pve.enqueue('abismo','51','0','world_global',period='20261028',path=self.db)
        with patch.object(pve,'request',return_value={'total_count':0,'guide_list':[]}),patch('scripts.collect_pve.time.sleep'):
            result=collect(max_requests=1,path=self.db,seed_tasks=False,modes=['abismo-desafio'])
        self.assertEqual(result['completed'],1)
        with pve.connection(self.db) as db:
            self.assertEqual(db.execute("SELECT done FROM tasks WHERE json_extract(payload,'$.mode')='abismo'").fetchone()[0],0)

    def test_old_team_publications_are_pruned_but_hero_rankings_stay(self):
        # Três publicações: times da mais velha saem, rankings de heróis ficam todos.
        for date in ('20261021','20261028','20261104'):
            self.save([{'hero_code':'c1','specific_gravity':10}],date)
            self.save([{'hero_list':[{'hero_code':'c1'},{'hero_code':'c2'}],'specific_gravity':5}],
                      date,kind='teams',hero='c1')
        pve.save('cacadas','1','13','world_global','teams','c1',
                 {'guide_list':[{'date_code':'20261021','hero_list':[{'hero_code':'c1'}],'specific_gravity':1}]},path=self.db)
        self.assertEqual(pve.prune_teams('abismo',path=self.db),1)
        with pve.connection(self.db) as db:
            rows=db.execute('SELECT mode,kind,period FROM snapshots ORDER BY mode,kind,period').fetchall()
        self.assertEqual([tuple(r) for r in rows],[
            ('abismo','heroes','20261021'),('abismo','heroes','20261028'),('abismo','heroes','20261104'),
            ('abismo','teams','20261028'),('abismo','teams','20261104'),
            # outra modalidade conta as próprias publicações: uma só, nada sai
            ('cacadas','teams','20261021')])
        self.assertEqual(pve.prune_teams('abismo',path=self.db),0)
        # a tela (periodo=latest) continua vendo os times da publicação nova
        self.assertEqual(len(pve.query('abismo','51','0',hero='c1',period='latest',path=self.db)['items']),1)

    def test_collect_prunes_and_compacts_without_spending_requests(self):
        from scripts.collect_pve import collect
        for date in ('20261021','20261028','20261104'):
            self.save([{'hero_list':[{'hero_code':'c%d'%i} for i in range(4)],'specific_gravity':5}]*1,
                      date,kind='teams',hero='c0')
        with patch.object(pve,'request',side_effect=AssertionError('não deveria consultar')),\
             patch.object(pve,'compact',wraps=pve.compact) as compact:
            result=collect(max_requests=0,path=self.db,seed_tasks=False)
        self.assertEqual(result['pruned_team_snapshots'],1)
        self.assertEqual(result['requests'],0)
        compact.assert_called_once()
        with patch.object(pve,'compact') as compact:
            self.assertEqual(collect(max_requests=0,path=self.db,seed_tasks=False)['pruned_team_snapshots'],0)
        compact.assert_not_called()


class OrcamentoDaRotinaTests(unittest.TestCase):
    def test_as_passadas_da_semana_cobrem_uma_publicacao_inteira(self):
        """A Stove publica toda semana e a fila recomeça: com 800 consultas por
        passada, os times do Abismo nunca terminavam."""
        texto=(Path(__file__).resolve().parent.parent/'windows'/'atualizar_dados.py').read_text(encoding='utf-8')
        teto=int(re.search(r"'scripts\.collect_pve', '--max-requests=(\d+)'",texto)[1])
        consultas_por_publicacao=32633   # medido na publicação de 28/10/2026
        self.assertGreater(teto*3*7,consultas_por_publicacao*1.1)
