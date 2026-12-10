import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from e7 import e7_codex as codex


class OfficialTimelineTests(unittest.TestCase):
    def test_official_roster_replaces_matching_feed_event_without_duplicates(self):
        official = codex.timeline_oficial()
        event = official['itens'][0]
        stale = dict(event, herois=[{'id': 'moro', 'novo': True}])
        def read(path, stamp):
            return official if path == str(codex.ARQ_TIMELINE_OFICIAL) else {'itens': [stale]}
        with patch.object(codex, '_lido', side_effect=read):
            entries = codex.linha_do_tempo()
        matches = [e for e in entries if (e['tipo'], e['inicio'], e['fim']) ==
                   (event['tipo'], event['inicio'], event['fim'])]
        self.assertEqual(len(matches), 1)
        self.assertEqual([h['id'] for h in matches[0]['herois']], ['moro', 'shadow-rose'])
        self.assertEqual(len(stale['herois']), 1)

    def test_aviso_com_horario_diferente_substitui_o_mesmo_evento(self):
        # a troca de loja vinha do e7codex às 03:00 e do aviso às 09:00, ou
        # terminando um dia depois, e a tela mostrava as duas
        hora = 3600 * 1000
        oficial = {'tipo': 'powder-shop', 'inicio': 100 * hora, 'fim': 900 * hora,
                   'herois': [], 'artefatos': [{'id': 'cradle-of-life'}, {'id': 'nova'}],
                   'source_url': 'https://page.onstove.com/x'}
        loja = {'tipo': 'galaxy-coin-shop', 'inicio': 1000 * hora, 'fim': 1720 * hora,
                'herois': [{'id': 'eda'}, {'id': 'kane'}], 'artefatos': [], 'source_url': 'https://page.onstove.com/y'}
        base = [
            dict(oficial, inicio=94 * hora, source_url=None),                       # mesmo, 6 h antes
            dict(loja, fim=1696 * hora, herois=[{'id': 'eda'}], source_url=None),   # mesmo, um dia antes
            dict(oficial, inicio=0, fim=99 * hora, source_url=None),                # rotação anterior
            {'tipo': 'powder-shop', 'inicio': 200 * hora, 'fim': 300 * hora,         # outro evento no meio
             'herois': [], 'artefatos': [{'id': 'outro'}]},
        ]
        def read(path, stamp):
            return {'itens': [oficial, loja]} if path == str(codex.ARQ_TIMELINE_OFICIAL) else {'itens': base}
        with patch.object(codex, '_lido', side_effect=read):
            entries = codex.linha_do_tempo()
        self.assertEqual(len(entries), 4)
        self.assertIn(oficial, entries)
        self.assertIn(loja, entries)
        self.assertEqual(sum(1 for e in entries if e['tipo'] == 'galaxy-coin-shop'), 1)
        self.assertEqual(sorted(e['inicio'] for e in entries if e['tipo'] == 'powder-shop'),
                         [0, 100 * hora, 200 * hora])

    def test_banners_duplos_no_mesmo_horario_ficam_os_dois(self):
        # a chave antiga (tipo, início, fim) deixava só um dos dois
        par = {'tipo': 'covenant', 'inicio': 10, 'fim': 20, 'artefatos': []}
        base = [dict(par, herois=[{'id': 'ken'}]), dict(par, herois=[{'id': 'haste'}])]
        def read(path, stamp):
            return {'itens': []} if path == str(codex.ARQ_TIMELINE_OFICIAL) else {'itens': base}
        with patch.object(codex, '_lido', side_effect=read):
            entries = codex.linha_do_tempo()
        self.assertEqual(sorted(e['herois'][0]['id'] for e in entries), ['haste', 'ken'])

    def test_current_coin_shops_and_upcoming_banner_are_separate(self):
        now = datetime(2026, 11, 2, tzinfo=timezone.utc).timestamp() * 1000
        entries = codex.timeline_oficial()['itens']
        active = [e for e in entries if e['inicio'] <= now <= e['fim']]
        self.assertEqual({e['tipo'] for e in active},
                         {'mystic', 'covenant-coin-shop', 'galaxy-coin-shop'})
        for e in active:
            if e['tipo'].endswith('coin-shop'):
                self.assertEqual(len(e['herois']), 5)
        banner = next(e for e in entries if e['tipo'] == 'covenant')
        self.assertGreater(banner['inicio'], now)
        self.assertEqual(banner['herois'][0]['id'], 'bunny-girl-mafia-yufine')
        self.assertTrue(all(e.get('source_url', '').startswith('https://page.onstove.com/') for e in entries))
