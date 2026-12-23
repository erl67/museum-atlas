"""Locality evidence stays tied to the original context and subordinate to catalogue data."""

import csv
import gzip
import hashlib
import io
import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from importer import paleo_audit, paleontology as paleo
from importer.materials import COLLECTIONS


QUARRY = dict(datasetKey=paleo.DATASET, countryCode='US', stateProvince='Wyoming',
              verbatimLocality='USA | WYOMING | SHEEP CREEK, QUARRY D', formation='MORRISON')


@unittest.skipUnless(paleo.legacy_available(), 'Original locality references are optional')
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
        if 'Georeferencing details' in schema['labels']:
            self.check_occurrences(data, schema)
            return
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

    def check_occurrences(self, data, schema):
        audit = json.loads(gzip.decompress(paleo.AUDIT.read_bytes()))
        base = json.loads((paleo.REFERENCE.parent / 'dist/data/records.json').read_bytes())['paleontology']
        self.assertEqual(paleo.fingerprint(base), schema['basePaleontology'])
        if audit.get('restored'):
            self.assertEqual(set(audit['restored']), set(base['sharedNumbers']) - {'1271968507'})
            self.assertEqual(base['sharedNumbers'], schema['sharedNumbers'])
        else:
            self.assertEqual(audit['basePaleontology'], schema['basePaleontology'])
        self.assertEqual(schema['labels'][-len(paleo.AUDIT_LABELS):], list(paleo.AUDIT_LABELS))
        starts = [schema['labels'].index(k) for k in paleo.SEARCH_LABELS]
        supplied = []
        for group in schema['groups'].values():
            for name in group['files']:
                strings, rows, tables = json.loads(gzip.decompress((data / 'paleontology' / name).read_bytes()))
                text = {}
                for key, deltas in tables[0]:
                    offset = 0
                    text[key] = set()
                    for delta in deltas:
                        offset += delta
                        text[key].add(offset)
                for i, (number, x, y, extra, _, method, *values) in enumerate(rows):
                    gbif = extra['gbif'] if isinstance(extra, dict) else extra
                    _, _, expected, decision = audit['entries'].pop(gbif)
                    self.assertEqual(number, expected)
                    point, caption, *card = audit['cards'][decision]
                    self.assertEqual(card, [strings[v] for v in values[-len(card):]])
                    info = json.loads(card[-1] or '{}')
                    if info.get('unmapped'):
                        self.assertEqual([x, y, point, caption, card[-2]], [None, None, None, '', ''])
                        self.assertNotIn('radius', info)
                        self.assertNotIn('area', info)
                    if point:
                        self.assertEqual([x, y], point)
                        self.assertEqual(strings[method], caption)
                        self.assertTrue(card[1])
                    if caption.startswith('Supplied coordinates'):
                        supplied.append(number)
                        if info.get('status'):
                            self.assertEqual(gbif, '1271928639')
                            self.assertEqual(info['status'], 'provisional')
                            self.assertNotIn('radius', info)
                    self.assertEqual(card[-2], f'{y}, {x}' if x is not None else '')
                    for column in starts:
                        if values[column]:
                            self.assertIn(i, text[values[column]])
        self.assertFalse(audit['entries'])
        self.assertEqual(supplied, ['84'])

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
        audited = 'Georeferencing details' in json.loads((private / 'records.json').read_bytes())['paleontology']['labels']
        canonical = audited and 'checkpoint' in json.loads(gzip.decompress(paleo.AUDIT.read_bytes()))
        if canonical:
            cases = {
                '2312': ('Named locality and environs', 'Farrell'),
                '8615': ('Locality corridor', 'Robinson Run'),
                '24317': ('Road and stream vicinity', 'Hatcher Creek'),
                '87652': ('Local region', 'Dur At-Talah'),
                '40470': ('Cave district', 'Hondo Valle'),
                '21443': ('Multiple Miocene localities', 'North Macedonia'),
                '41798': ('Settlement vicinity', 'Washington Boro'),
                '38376': ('Tunnel vicinity', 'Shiriya'),
                '30287': ('Road corridor', 'Franklin'),
                '49918': ('Cave complex', 'Trout Cave'),
                '8614': ('Former limestone quarry vicinity', 'West Finley'),
                '34996': (None, 'V-3501'), '48154': (None, 'Ballenger'),
                '19529': ('Section area', 'Fence Hill'), '26279': ('Local region', 'As Sahabi'),
                '56023': ('Named geographic feature', 'Montouliers'),
                '91255': ('County', 'Doddridge County'), '20142': (None, 'Rampart Cave'),
            }
        elif audited:
            cases.update({'2312': ('Local region', 'Farrell'), '8615': ('Local region', 'Robinson Run'),
                          '41798': ('Settlement', 'Washington Boro'), '38376': ('Individual collection site', 'locality 4'),
                          '30287': ('District', 'Franklin'), '49918': ('Quarry or cave complex', 'Trout Cave'),
                          '21443': ('District', 'North Macedonia'), '8614': ('Offset', 'Kimmins'),
                          '34996': (None, 'V-3501'),
                          '48154': (None, 'Ballenger'), '19529': ('Local region', 'Huerfano'),
                          '26279': ('District', 'Published bounds'), '56023': ('District', 'Montouliers')})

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
                evidence_text = ' '.join(fields[k] for k in ('Interpreted locality', 'Locality aliases',
                                        'Locality review')) if canonical else fields['Locality review']
                self.assertIn(evidence, evidence_text)
                self.assertNotIn('Locality review', prior)
                if canonical:
                    info = json.loads(fields['Georeferencing details'])
                    self.assertEqual(bool(info.get('conflict')), number in ('8615', '38376', '91255'))
                    if not scale:
                        self.assertEqual((point, method), ((None, None), ''))
                        self.assertEqual(info['status'], 'provisional' if number == '20142' else 'unresolved')
                        self.assertFalse(fields['Map coordinates'])
                    else:
                        self.assertEqual(method, 'Research estimate · ' + scale)
                        self.assertEqual(info['status'], 'provisional' if number in ('38376', '91255') else 'accepted')
                        self.assertGreater(info['radius'], 0)
                        self.assertTrue(json.loads(fields['Locality sources']))
                        self.assertNotEqual(point, old)
                    if number == '91255':
                        self.assertEqual(info['radius'], 24000)
                        self.assertNotIn('mcz.harvard.edu', fields['Locality sources'])
                    continue
                if scale:
                    self.assertNotEqual(point, old)
                    disputed = number in ('21443', '8614')
                    title = 'Disputed location' if disputed else 'Research estimate'
                    self.assertEqual(method, title + ' · ' + scale)
                    if disputed:
                        self.assertTrue(json.loads(fields['Georeferencing details'])['conflict'])
                    if number == '41798':
                        self.assertIn('36LA12', fields['Interpreted locality'])
                        self.assertLess(paleo_audit.distance(point, (-76.467, 39.993)), 3000)
                else:
                    self.assertEqual((point, method), (old, baseline))
                if scale or number == '21443':
                    self.assertTrue(json.loads(fields['Locality sources']))


class OccurrenceChecks(unittest.TestCase):
    def test_contested_site_without_a_coordinate_proposal(self):
        record = {'Original Latitude': '', 'Review Outcome': 'Restricted or sensitive locality',
                  'Georeferencing Remarks': 'A named locality.', 'Research Source IDs': 'S0'}
        old = ('10', (1, 2), 'Country approximation', 'Cave', '', '')
        rule = dict(use='corrected', longitude=3, latitude=4, radius=1500, confidence='Moderate',
                    place='Cave', parent='Valley', note='Two references disagree.', conflict=True,
                    caption='Research estimate · District', links=[['Study', 'https://example.org/']])
        _, point, card = paleo_audit.reconcile(record, old, {}, {}, None, None, rule)
        self.assertEqual(point, (3, 4))
        self.assertEqual(card[1], 'Disputed location · District')
        self.assertEqual(card[4:6], ['Cave', 'Valley'])
        self.assertEqual(json.loads(card[-1]), dict(conflict=True, radius=1500, confidence='Moderate'))
        with self.assertRaises(ValueError):
            paleo_audit.reconcile(record, old, {}, {}, None, None, dict(rule, links=[]))

    def test_row_binding_and_export_guard(self):
        tmp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        raw, path = tmp / 'input.csv', tmp / 'ledger.gz'
        raw.write_bytes(b'source')
        row = dict(gbifID='1', catalogNumber='85', occurrenceID='a')
        payload = dict(entries={'1': [2, 'a', '85', 0]}, cards=['match'], basePaleontology=paleo.fingerprint({}),
                       rawSHA256=hashlib.sha256(raw.read_bytes()).hexdigest())
        path.write_bytes(gzip.compress(json.dumps(payload).encode()))
        for field in row:
            with self.assertRaises(ValueError):
                paleo.OccurrenceAudit(raw, path).take(dict(row, **{field: 'changed'}), 2)
        ledger = paleo.OccurrenceAudit(raw, path)
        with self.assertRaises(ValueError):
            ledger.check({})
        self.assertEqual(ledger.take(row, 2), 'match')
        ledger.check({})
        with self.assertRaises(ValueError):
            ledger.take(row, 2)
        raw.write_bytes(b'new export')
        with self.assertRaises(ValueError):
            paleo.OccurrenceAudit(raw, path)

    def test_evidence_and_an_independent_area(self):
        r = {'Original Latitude': '', 'Review Outcome': 'Georeferenced to parent locality',
             'Interpreted Locality': 'Creek', 'Research Source IDs': 'Q1',
             'Georeferencing Remarks': 'Q1 identifies the valley. Internal map held pending review.'}
        old = ('10', (1, 2), 'Research estimate · Town', 'Bridge', 'Town landmark.', '[]')
        reg = {'Parent locality': 'Valley', 'Historical aliases': ''}
        sources = {'Q1': ('Study', 'https://example.org/')}
        _, point, card = paleo_audit.reconcile(r, old, reg, sources, (1, 2.1), 15000, {'use': 'prior'})
        self.assertEqual(point, old[1])
        self.assertEqual(json.loads(card[-1]), {'area': [1, 2.1, 15000]})
        self.assertEqual(paleo_audit.narrative(r['Georeferencing Remarks'], (('Q1', 1),)),
                         '[1] identifies the valley.')
        with self.assertRaises(ValueError):
            paleo_audit.links([('Study', 'javascript:alert(1)')])
        self.assertAlmostEqual(paleo_audit.distance((179, 0), (-179, 0)), 222390, delta=1)


class DefaultRelease(unittest.TestCase):
    def test_dist_is_unaudited_and_only_has_active_chunks(self):
        root = paleo.REFERENCE.parent / 'dist'
        data = root / 'data'
        public = json.loads((data / 'records.json').read_bytes())
        base = public['paleontology']
        self.assertFalse(set(paleo.AUDIT_LABELS) & set(base['labels']))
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
