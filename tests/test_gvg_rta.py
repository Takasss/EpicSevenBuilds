import unittest
from unittest.mock import patch

from e7 import e7_gvg_rta as gvg


class GvgSuggestionTests(unittest.TestCase):
    def setUp(self):
        self.defense = ['d0', 'd1', 'd2']
        self.heroes = [f'h{i}' for i in range(6)]
        self.data = {'base': {h: [100, 50] for h in self.heroes},
                     'contra': {f'{h}|{d}': [100, 50]
                                for h in self.heroes for d in self.defense},
                     'junto': {}, 'temporada': 'test', 'partidas': 100}
        mock = patch.object(gvg, '_carregar', return_value=self.data)
        mock.start()
        self.addCleanup(mock.stop)

    def test_tied_scores_keep_order_diversity_and_public_details(self):
        with patch.object(gvg, '_sinergia', wraps=gvg._sinergia) as synergy:
            result = gvg.sugerir(self.defense)
        self.assertEqual(synergy.call_count, 15)  # Each of C(6,2) pairs once.
        self.assertEqual([t['herois'] for t in result['trios']], [
            ['h5', 'h4', 'h3'], ['h5', 'h2', 'h1'],
            ['h4', 'h2', 'h0'], ['h3', 'h1', 'h0']])
        for trio in result['trios']:
            self.assertEqual(trio['nota'], 0)
            self.assertEqual(trio['encontros'], 900)
            self.assertEqual([d['heroi'] for d in trio['detalhe']], trio['herois'])
            for detail in trio['detalhe']:
                self.assertEqual([c['alvo'] for c in detail['contra']], self.defense)

    def test_roster_and_limit_are_preserved_and_results_can_be_named(self):
        result = gvg.sugerir(self.defense, elegiveis=self.heroes[:4], teto=1)
        self.assertEqual(len(result['trios']), 1)
        self.assertTrue(set(result['trios'][0]['herois']) <= set(self.heroes[:4]))
        # admin.py replaces codes with names. This must not poison another call.
        result['trios'][0]['herois'][0] = 'Translated name'
        result['trios'][0]['detalhe'][0]['heroi'] = 'Translated name'
        fresh = gvg.sugerir(self.defense, elegiveis=self.heroes[:4], teto=1)
        self.assertNotIn('Translated name', str(fresh))

    def test_unknown_matchups_and_invalid_defense_do_not_invent_suggestions(self):
        self.assertFalse(gvg.sugerir(['d0', 'd0', 'd1'])['ok'])
        self.data['contra'] = {}
        self.assertEqual(gvg.sugerir(self.defense)['trios'], [])


if __name__ == '__main__':
    unittest.main()
