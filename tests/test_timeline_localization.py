"""Timeline and PT text regressions; no production data is written."""
import json
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import admin
from e7 import e7_codex


class TimelineLocalizationTests(unittest.TestCase):
    def test_historical_aliases_and_compendium_card_fallback(self):
        event = {"tipo": "powder-shop", "nome": "Knight Class Summon", "inicio": 1, "fim": 2,
                 "herois": [], "artefatos": [{"id": "elhyas-knife"}, {"id": "rhianna-and-luciella"}]}
        artifacts = {
            "efa04": {"_id": "elyhas-knife", "name": "Elyha's Knife", "id": "art4_12"},
            "efa01": {"_id": "rhianna-luciella", "name": "Rhianna & Luciella", "id": "art5_11"},
        }
        with patch.object(admin, "_indice_em_dia"), \
             patch.object(admin.e7_visits, "registrar"), \
             patch.object(e7_codex, "linha_do_tempo", return_value=[event]), \
             patch.object(e7_codex, "artefatos", return_value=artifacts), \
             patch.object(admin.e7_image, "icone_artefato_local", return_value=""), \
             patch.object(e7_codex, "arte_por_codigo", side_effect=lambda code, art_id="": f"/assets/{art_id}.webp" if art_id else ""):
            data = admin.app.test_client().get('/api/codex/timeline').get_json()
        self.assertEqual(data['artefatos']['elhyas-knife']['codigo'], 'efa04')
        self.assertEqual(data['artefatos']['rhianna-and-luciella']['codigo'], 'efa01')
        self.assertEqual(data['artefatos']['elhyas-knife']['icone'], '/assets/art4_12.webp')
        self.assertEqual(data['artefatos']['rhianna-and-luciella']['icone'], '/assets/art5_11.webp')
        self.assertEqual(data['itens'][0]['nome_pt'], 'Convocação da classe Cavaleiro')
        self.assertEqual(data['itens'][0]['nome'], 'Knight Class Summon')
        self.assertNotIn('nome_pt', event, 'do not mutate the shared timeline cache')

    def test_new_translations_reload_without_overwriting_cache(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache, reviewed = Path(tmp) / 'cache.json', Path(tmp) / 'reviewed.json'
            cache.write_text('{"Original":"Antigo","Preserved":"Preservado"}', encoding='utf-8')
            reviewed.write_text('{"Original":"Revisado"}', encoding='utf-8')
            with patch.object(e7_codex, 'ARQ_TRADUCOES', cache), \
                 patch.object(e7_codex, 'TRADUCOES_DO_SITE', (reviewed,)):
                self.assertEqual(e7_codex.pt('Original'), 'Revisado')
                self.assertEqual(e7_codex.pt('Preserved'), 'Preservado')
                reviewed.write_text('{"Original":"Texto revisado novamente"}', encoding='utf-8')
                # Deterministic invalidation even on filesystems with coarse timestamps.
                import os
                os.utime(reviewed, (reviewed.stat().st_mtime + 2,) * 2)
                self.assertEqual(e7_codex.pt('Original'), 'Texto revisado novamente')
                self.assertEqual(json.loads(cache.read_text())['Original'], 'Antigo')

    def test_skill_and_effect_text_follow_request_language(self):
        skill = {'nome': 'Ambush', 'texto': 'Increases Attack by 50%.',
                 'buff': [{'nome': 'Fragment of Life (Unique Effect)',
                           'texto': 'Cannot die for a certain number of turns.'}]}
        with admin.app.test_request_context('/?idioma=pt'):
            translated = admin._traduzir_skill(skill)
        self.assertEqual(translated['nome'], 'Emboscada')
        self.assertEqual(translated['texto'], 'Aumenta o Ataque em 50%.')
        self.assertEqual(translated['buff'][0]['nome'], 'Fragmento de Vida (efeito único)')
        with admin.app.test_request_context('/?idioma=en'):
            original = admin._traduzir_skill(skill)
        self.assertEqual(original['nome'], skill['nome'])
        self.assertEqual(original['texto'], skill['texto'])
        self.assertEqual(original['buff'], skill['buff'])

    def test_reviewed_effects_preserve_numbers_and_format(self):
        path = Path(__file__).resolve().parents[1] / 'translations' / 'effects_pt.json'
        translations = json.loads(path.read_text(encoding='utf-8'))
        for source, translated in translations.items():
            with self.subTest(source=source):
                for marker in ('{{variable}}', '**', '++', '--', '\n'):
                    self.assertEqual(source.count(marker), translated.count(marker))
                numbers = lambda text: re.findall(r'\d+', re.sub(r'(?<=\d)[,.](?=\d{3}\b)', '', text))
                # "fourth" and "second" are written out in both versions.
                self.assertEqual(numbers(source), numbers(translated))

    def test_cached_catalog_has_no_untranslated_game_text(self):
        if not e7_codex.ARQ_HEROIS.exists():
            self.skipTest('sem cópia local do compêndio em cache/codex; rode: py -3 -m e7.e7_codex')
        from scripts.check_languages import verificar_compendio
        report = verificar_compendio()
        self.assertEqual(report['total_pendencias'], 0,
                         {k: report[k][:3] for k in ('skills', 'exclusivos', 'artefatos', 'historias')})
        untranslated = {e['nome'] for e in e7_codex.linha_do_tempo()
                        if e.get('nome') and e7_codex.pt(e['nome']) == e['nome']}
        self.assertEqual(untranslated, set())


if __name__ == '__main__':
    unittest.main()
