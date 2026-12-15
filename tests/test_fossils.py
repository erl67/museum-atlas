"""The supplement must match real cards without becoming a second catalogue."""

import gzip
import json
import tempfile
import unittest
from pathlib import Path

from importer.fossils import COLLECTIONS, load_notes, stage_notes


DATA = Path(__file__).resolve().parents[1] / 'dist' / 'data'


class FossilNotes(unittest.TestCase):
    def test_all_packaged_types_and_exact_record_matches(self):
        snapshot = json.loads((DATA / 'records.json').read_bytes())
        for collection, supplement in load_notes():
            schema = snapshot[collection]
            notes = supplement['notes']
            unmatched = set(notes)
            for group, info in schema['groups'].items():
                for file in info['files']:
                    strings, rows, _ = json.loads(gzip.decompress((DATA / collection / file).read_bytes()))
                    for number, _, _, extra, _, _, *fields in rows:
                        gbif = extra if isinstance(extra, str) else extra['gbif']
                        if group == 'types':
                            self.assertIn(gbif, notes, f'Missing notes for {collection} {number}')
                        if gbif not in notes:
                            continue
                        unmatched.remove(gbif)
                        item = notes[gbif]
                        name = strings[fields[schema['speciesField']]]
                        self.assertEqual((number, name, group), (item['number'], item['name'], item['group']), gbif)
                        if isinstance(extra, dict):
                            self.assertFalse(item['sections'].keys() & extra.get('sections', {}).keys())
            self.assertFalse(unmatched, f'Notes without a matching {collection} record: {unmatched}')

    def test_packaged_references_and_profiles(self):
        path = Path(self.enterContext(tempfile.TemporaryDirectory()))
        stage_notes(path)
        for collection, expected in load_notes():
            raw = (path / f'{collection}-notes.json.gz').read_bytes()
            self.assertEqual(json.loads(gzip.decompress(raw)), expected)
            notes = expected['notes']
            self.assertEqual(set(expected['books']), {key for item in notes.values() for key in item['sources']})
            if collection == 'paleontology':
                for item in notes.values():
                    self.assertFalse({'Finding this specimen in print', 'Finding the specimen in print'}
                                     & item['sections'].keys(), item['number'])
                self.assertEqual(notes['1271928731']['sources'], {'mcintosh-15': 'Catalogue scan'})
                self.assertIn('DNM 150/B', notes['1271929849']['sources']['mcintosh-22'])
                self.assertIn('cast', notes['1271928628']['sources']['mcintosh-9'])
                self.assertNotIn('1271929670', notes)
                holotype = notes['1271968507']
                self.assertEqual((holotype['number'], holotype['name'], holotype['group']),
                                 ('1159', 'Armintodelphys blacki', 'types'))
                self.assertIn('pbdb-2180', holotype['sources'])
                self.assertIn('AMNH 973', notes['1271938100']['sections']['Discovery and naming'])
                self.assertEqual(notes['4455686881']['name'], 'Anzu wyliei')
                self.assertEqual(notes['4455686881']['group'], 'limb')
                self.assertIn('Eoneophron', notes['4455686881']['sections']['A later identification'])
            else:
                self.assertIn('jennings-XXV', notes['4947468906']['sources'])
                self.assertTrue(all(r['group'] != 'types' for r in notes.values()
                                    if 'Uncertain type status' in r['sections']))

    def test_invalid_notes_fail_the_build(self):
        path = Path(self.enterContext(tempfile.TemporaryDirectory()))
        book = path / 'publications.json'
        valid = '{"study":{"citation":"A study","url":"https://example.org/study"}}'
        book.write_text(valid)
        entry = dict(number='5', name='Test', group='types', sections={'History': 'Example'},
                     sources={'study': 'Further reading'})
        for key in COLLECTIONS:
            (path / f'{key}.json').write_text(json.dumps({'1': entry}))
        self.assertEqual(len(dict(load_notes(path))), 2)
        for invalid in (valid.replace('https:', 'http:'), '{"study":1,"study":2}'):
            book.write_text(invalid)
            with self.assertRaises(ValueError):
                dict(load_notes(path))
        book.write_text(valid)
        for changes in (dict(sources={'missing': 'Unknown'}), dict(sections={}), dict(point=[1, 2]),
                        dict(taxon='1&foo'), dict(wiki='x/y'), dict(group='')):
            (path / 'paleontology.json').write_text(json.dumps({'1': {**entry, **changes}}))
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                dict(load_notes(path))
