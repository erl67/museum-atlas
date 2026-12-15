"""Locality evidence stays tied to the original context and subordinate to catalogue data."""

import csv
import gzip
import io
import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from importer import paleontology as paleo
from importer.materials import COLLECTIONS


QUARRY = dict(datasetKey=paleo.DATASET, countryCode='US', stateProvince='Wyoming',
              verbatimLocality='USA | WYOMING | SHEEP CREEK, QUARRY D', formation='MORRISON')


@unittest.skipUnless(paleo.available(), 'Private locality references are optional')
class PaleontologyLocalities(unittest.TestCase):
    def test_geography_and_stratigraphy_are_required(self):
        quarry = paleo.lookup(QUARRY, {})
        self.assertIsNotNone(quarry.point)
        self.assertEqual(quarry.scale, 'Quarry area')
        self.assertTrue(json.loads(quarry.sources))
        for key in ['datasetKey', *paleo.CONTEXT, 'verbatimLocality']:
            self.assertIsNone(paleo.lookup(dict(QUARRY, **{key: 'different'}), {}), key)
        creek = dict(QUARRY, verbatimLocality='USA | WYOMING | SHEEP CREEK')
        self.assertEqual(paleo.lookup(creek, {}).scale, 'District')
        self.assertIs(paleo.lookup(dict(creek, formation='FORT BENTON'), {}), paleo.UNRESOLVED)
        twin = dict(QUARRY, verbatimLocality='USA | WYOMING | TWIN BUTTES')
        a = paleo.lookup(dict(twin, formation='FORT UNION', member='SHOTGUN'), {})
        b = paleo.lookup(dict(twin, formation='BRIDGER C', member='C'), {})
        self.assertNotEqual(a.point, b.point)
        badwater = dict(QUARRY, verbatimLocality='USA | WYOMING | BADWATER  6')
        self.assertEqual(paleo.lookup(QUARRY, {'verbatimLocality': QUARRY['verbatimLocality'].replace(' ', '  ')}), quarry)
        self.assertIsNone(paleo.lookup(QUARRY, badwater))

    def test_restrictions_coordinates_and_conflicts_in_either_table(self):
        for key in ['informationWithheld', 'dataGeneralizations', 'hasGeospatialIssues',
                    *paleo.COORDINATES, 'locality', 'formation', 'member', 'bed']:
            with self.subTest(field=key):
                override = {key: 'true'}
                self.assertIsNone(paleo.lookup(dict(QUARRY, **override), {}))
                self.assertIsNone(paleo.lookup(QUARRY, override))

    def test_import_priority_and_unreviewed_records(self):
        row = dict(QUARRY, institutionCode='CM', collectionCode='VertPaleo', scientificName='Example',
                   preparations='Skull', decimalLatitude='', decimalLongitude='', informationWithheld='')
        specimens = [
            row, dict(row, decimalLatitude='42', decimalLongitude='-106'),
            dict(row, informationWithheld='Location withheld'), row,
            dict(row, verbatimLocality='USA | WYOMING | A NEW QUARRY'),
            dict(row, stateProvince='Montana', verbatimLocality='USA | MONTANA | MONTANA UNKNOWN', formation='TULLOCK'),
            dict(row, stateProvince='Montana', verbatimLocality='USA | MONTANA | DOGTOWN MINE AREA', formation='CHADRON'),
        ]
        dest = Path(self.enterContext(tempfile.TemporaryDirectory()))
        path = dest / 'sample.csv'
        with path.open('w', encoding='utf-8', newline='') as stream:
            writer = csv.DictWriter(stream, fieldnames=['gbifID', 'catalogNumber', *row])
            writer.writeheader()
            for number, sample in enumerate(specimens, 1):
                writer.writerow(dict(sample, catalogNumber=number, gbifID=number))
        (dest / 'verbatim.txt').write_text('gbifID\tcatalogNumber\tdataGeneralizations\n4\t4\tGeneralized\n')
        directory = dest / 'paleo-precise'
        public, summary = COLLECTIONS['paleontology'](path, dest, csv.writer(io.StringIO()), research_dir=directory)
        self.assertFalse(set(paleo.LABELS) & set(public['labels']))
        schema = json.loads((directory / 'schema.json').read_bytes())
        self.assertEqual(schema['basePaleontology'], paleo.fingerprint(public))
        for name in public['groups']['skull']['files']:
            self.assertFalse(name.startswith('precise-'))
            raw = gzip.decompress((dest / 'paleontology' / name).read_bytes())
            self.assertNotIn(b'Research estimate', raw)
            self.assertNotIn(b'could not verify', raw)
        self.assertEqual(summary['localityReviews'], {'Quarry area': 1, 'broad': 1, 'unresolved': 1})
        cards = {}
        for name in schema['groups']['skull']['files']:
            self.assertTrue(name.startswith('precise-'))
            strings, rows, _ = json.loads(gzip.decompress((directory / 'paleontology' / name).read_bytes()))
            for entry in rows:
                fields = dict(zip(schema['labels'], [strings[i] for i in entry[6:]], strict=True))
                cards[entry[0]] = (entry[1:3], fields)
        self.assertEqual(cards['1'][0], list(reversed(paleo.lookup(QUARRY, {}).point)))
        self.assertEqual(cards['2'][0], [-106, 42])
        self.assertIn('Catalogue coordinates', cards['2'][1]['Coordinates from'])
        for number in ('3', '4'):
            self.assertEqual(cards[number][0], [None, None])
            self.assertFalse(cards[number][1]['Original locality'])
        for number in ('2', '3', '4', '5', '6'):
            self.assertFalse(cards[number][1]['Locality review'])
            self.assertFalse(cards[number][1]['Locality sources'])
        self.assertIn('could not verify', cards['7'][1]['Locality review'])
        self.assertTrue(json.loads(cards['7'][1]['Locality sources']))
        self.assertNotIn('Research estimate', cards['7'][1]['Coordinates from'])

    def test_full_review_matches_packaged_cards(self):
        data = paleo.REFERENCE.parent / '.local' / 'atlas-precise' / 'data'
        if not (data / 'records.json').is_file():
            self.skipTest('Build the private edition for the full comparison')
        schema = json.loads((data / 'records.json').read_bytes())['paleontology']
        expected = Counter()
        with (paleo.REFERENCE / 'paleontology-localities.csv').open(encoding='utf-8', newline='') as stream:
            for row in csv.DictReader(stream):
                result = paleo.decisions()[tuple(row[key] for key in paleo.CONTEXT)]
                if result.sources:
                    links = json.loads(result.sources)
                    self.assertEqual(len(links), len({url for _, url in links}), row['locality'])
                if result.note:
                    expected[row['locality'], result] += int(row['records'])
        indexes = [schema['labels'].index(label) for label in ('Original locality', *paleo.LABELS)]
        actual = Counter()
        quarry = set()
        for group in schema['groups'].values():
            for name in group['files']:
                strings, rows, _ = json.loads(gzip.decompress((data / 'paleontology' / name).read_bytes()))
                for number, lon, lat, _, _, method, *values in rows:
                    locality, note, sources = [strings[values[i]] for i in indexes]
                    if not note:
                        self.assertFalse(sources or strings[method].startswith('Research estimate'))
                        continue
                    if strings[method].startswith('Research estimate · '):
                        self.assertTrue(sources)
                        scale = strings[method].removeprefix('Research estimate · ')
                        review = paleo.Review((lat, lon), scale, note, sources)
                    else:
                        review = paleo.Review(None, 'unresolved', note, sources)
                    actual[locality, review] += 1
                    if locality == QUARRY['verbatimLocality']:
                        quarry.add(number)
        self.assertEqual(actual, expected)
        self.assertEqual(len(quarry), 13)
        self.assertTrue({'84', '94'} <= quarry)

    def test_named_places_and_conflicts_in_both_editions(self):
        root = paleo.REFERENCE.parent
        private = root / '.local/atlas-precise/data'
        if not (private / 'records.json').is_file():
            self.skipTest('Build the private edition for the full comparison')
        cases = {
            '2312': ('Town', 'Farrell'),
            '8615': ('Township', 'Allegheny County'),
            '24317': ('Landmark', 'Hatcher Creek'),
            '87652': ('District', 'Sirt Basin'),
            '40470': ('Town', 'Hondo Valle'),
            '21443': (None, 'North Macedonia'),
            '48154': (None, 'could not verify'),
        }

        def read_examples(data):
            schema = json.loads((data / 'records.json').read_bytes())['paleontology']
            selected = {}
            for group in schema['groups'].values():
                for name in group['files']:
                    strings, rows, _ = json.loads(gzip.decompress((data / 'paleontology' / name).read_bytes()))
                    for number, lon, lat, _, _, method, *values in rows:
                        if number in cases:
                            fields = dict(zip(schema['labels'], (strings[i] for i in values), strict=True))
                            selected[number] = ((lon, lat), strings[method], fields)
            self.assertEqual(selected.keys(), cases.keys())
            return selected

        original = read_examples(root / 'dist/data')
        researched = read_examples(private)
        for number, (scale, evidence) in cases.items():
            with self.subTest(number=number):
                old, baseline, prior = original[number]
                point, method, fields = researched[number]
                self.assertEqual(prior['Original locality'], fields['Original locality'])
                self.assertIn(evidence, fields['Locality review'])
                self.assertNotIn('Locality review', prior)
                if scale:
                    self.assertNotEqual(point, old)
                    self.assertEqual(method, 'Research estimate · ' + scale)
                else:
                    self.assertEqual((point, method), (old, baseline))
                if scale or number == '21443':
                    self.assertTrue(json.loads(fields['Locality sources']))


class DefaultRelease(unittest.TestCase):
    def test_dist_is_unaudited_and_only_has_active_chunks(self):
        root = paleo.REFERENCE.parent / 'dist'
        data = root / 'data'
        public = json.loads((data / 'records.json').read_bytes())
        base = public['paleontology']
        self.assertFalse(set(paleo.LABELS) & set(base['labels']))
        self.assertIn('RewriteRule ^data/paleontology/precise- - [F,NC,L]', (root / '.htaccess').read_text())
        expected = {filename for group in base['groups'].values() for filename in group['files']}
        self.assertEqual({p.name for p in (data / 'paleontology').iterdir()}, expected)
        for filename in expected:
            self.assertFalse(filename.startswith('precise-'))
            raw = gzip.decompress((data / 'paleontology' / filename).read_bytes())
            self.assertNotIn(b'Research estimate', raw)
            self.assertNotIn(b'could not verify a more precise collecting site', raw)
        private = root.parent / '.local/atlas-precise/data/records.json'
        if private.is_file():
            alternate = json.loads(private.read_bytes())
            schema = alternate.pop('paleontology')
            self.assertEqual(schema['basePaleontology'], paleo.fingerprint(public.pop('paleontology')))
            self.assertEqual(public, alternate)
            self.assertTrue(all(n.startswith('precise-') for g in schema['groups'].values() for n in g['files']))
