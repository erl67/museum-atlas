import csv
import gzip
import io
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

from importer.birds import LABELS, REQUIRED, import_birds
from importer.bird_coordinates import BirdLocalityOffsets
from importer.catalogue import ROOT, import_config, read_layer
from importer.gbif import mollusk_note_categories, read_verbatim, restricted, specimen_rows
from importer.geography import CollectionLocations, coordinate_pair
from importer.herps import geography, import_herps, verbatim_axis
from importer.mammals import import_mammals
from importer.materials import COLLECTIONS, mollusk_group, plant_group, vertebrate_group
from importer.tables import collection_date, excel_identifier, read_table
from importer.taxidermy import preparator_names


COL = dict(catalogue='id', latitude='lat', longitude='lon', country='country',
           state='state', county='county', locality='place')


def egg(identifier='E001', lat='', lon='', country='Demo country', state='North', county='One', place='Harbour'):
    return dict(id=identifier, lat=lat, lon=lon, country=country, state=state, county=county, place=place)


def audit(identifier='E001', **changes):
    values = dict(catalogNumber=identifier, country='Demo country', stateProvince='North', county='One',
                  locality='Harbour', original_lat='', original_lon='', map_latitude='10',
                  map_longitude='20', map_method='Locality/town approximation', eligible_for_map='False')
    return {**values, **changes}


def resolver(rows=(), audits=()):
    return CollectionLocations(rows, COL, audits, ROOT / 'reference' / 'egg-places.json')


class CanonicalBirdImport(unittest.TestCase):
    def test_offset_requires_the_audited_source_and_previous_point(self):
        offsets = BirdLocalityOffsets()
        row = dict(catalogNumber='P135351', country='Honduras', stateProvince='Francisco Morazán',
                   county='', locality='Tegucigalpa, 10 km S', island='', waterBody='',
                   decimalLatitude='', decimalLongitude='')
        old = [-87.20681, 14.0818]
        method = 'Locality/town approximation'
        decision = offsets.match(row, old, method)
        self.assertEqual(decision['new'], [13.99142, -87.20681])
        self.assertIsNone(offsets.match(row, decision['new'][::-1], decision['note']))
        self.assertIsNone(offsets.match(row, old, 'Field notebook'))
        for change in [dict(locality='Tegucigalpa, 1.0 km S'), dict(decimalLatitude='14.0818'),
                       dict(verbatimCoordinates='Field GPS'), dict(georeferenceRemarks='Measured along the road')]:
            self.assertIsNone(offsets.match({**row, **change}, old, method))

    def test_ornis_corrections_follow_source_and_protect_locality_estimates(self):
        base = dict(CatalogNumberText='P', preparations='Study skin', country='United States',
                    stateProvince='Texas', county='Brewster', locality='Chisos Mountains, Boot Spring',
                    decimalLatitude='29.2418677', decimalLongitude='29.2418677')
        rows = [dict(catalogNumber='P117310'), dict(catalogNumber='P117314'),
                dict(catalogNumber='P117312', locality='Revised locality', decimalLatitude='30', decimalLongitude='-104'),
                dict(catalogNumber='P117313', locality='Different collecting event'),
                dict(catalogNumber='P67547', country='Colombia', stateProvince='Valle del Cauca', county='',
                     locality='Bitaco Valley', decimalLatitude='', decimalLongitude=''),
                dict(catalogNumber='Blank', decimalLatitude='', decimalLongitude='')]
        stale = [29.2418677, 29.2418677]
        layers = {'skins': {'records': [{'id': 'P117310', 'point': stale}, {'id': 'P117312', 'point': stale},
                                       {'id': 'P117314', 'point': [-103.31, 29.242], 'method': 'Field notebook'},
                                       {'id': 'P67547', 'point': [-76.75, 3.75], 'method': 'State/province approximation'}]}}
        with tempfile.TemporaryDirectory() as folder:
            dest = Path(folder)
            path = dest / 'birds.csv'
            with path.open('w', newline='') as stream:
                writer = csv.DictWriter(stream, fieldnames=sorted(REQUIRED))
                writer.writeheader()
                writer.writerows({**base, **row} for row in rows)
            report = io.StringIO()
            schema, _ = import_birds(path, 'utf8', dest, layers, csv.writer(report), None)
            positions = {}
            for file in schema['groups']['skins']['files']:
                strings, records, _ = json.loads(gzip.decompress((dest / 'birds' / file).read_bytes()))
                for identifier, x, y, _, _, method, *_ in records:
                    positions[identifier] = ([x, y], strings[method])
        corrected = [-103.30879, 29.2418677]
        self.assertEqual(positions['P117310'][0], corrected)
        self.assertIn('Coordinates corrected from Ornis', positions['P117310'][1])
        self.assertEqual(positions['Blank'], (corrected, 'Matched locality in CSV'))
        self.assertEqual(positions['P117312'], ([-104, 30], ''))
        self.assertEqual(positions['P117313'], (stale, ''))
        self.assertEqual(positions['P117314'], ([-103.31, 29.242], 'Field notebook'))
        self.assertEqual(positions['P67547'][0], [-76.59946, 3.61097])
        self.assertIn('Atlas locality estimate corrected', positions['P67547'][1])

    def test_reviewed_overlap_composite_preparations_and_public_fields(self):
        with tempfile.TemporaryDirectory() as folder:
            dest = Path(folder)
            path = dest / 'ornis.csv'
            base = dict(scientificName='Example bird', country='Demo country', locality='Marsh',
                        family='Exampleidae', genus='Example', specificEpithet='bird', decimalLatitude='10', decimalLongitude='20')
            rows = [
                dict(catalogNumber='E001', CatalogNumberText='E', preparations='Eggs, partial clutch'),
                dict(catalogNumber='A002', CatalogNumberText='A', preparations='Flatskin and fluid specimen in alcohol',
                     Collector='Reis Jr., Reverend Jacob A.', occurrenceRemarks='Source: Rev. Jacob A. Reis, Jr., 25 Jan 1994. Salvaged.',
                     sex='Unknown', lifeStage='Adult', AgeComment='Second year', fieldNumber='0002',
                     fieldNotes='Preparator: Santos Farfán B. Weight: 10 g. How collected: found dead. Soft parts color on label.'),
                dict(catalogNumber='S003', CatalogNumberText='S', preparations='Flatskin and skeleton',
                     decimalLatitude='', decimalLongitude='', occurrenceRemarks='Source: City Museum. Exchanged.'),
                dict(catalogNumber='P004', CatalogNumberText='P', preparations='Study skin', typeStatus='Paratype of Example bird.'),
                dict(catalogNumber='F005', CatalogNumberText='F', preparations='Flatskin and skeleton', typeStatus='Topotype of Example bird.'),
                dict(catalogNumber='N006', CatalogNumberText='N', preparations='Nest', decimalLatitude='', decimalLongitude='', country=''),
                dict(catalogNumber='P007', CatalogNumberText='P', preparations='Study skin'),
                dict(catalogNumber='P007', CatalogNumberText='P', preparations='Study skin'),
            ]
            with path.open('w', encoding='cp1252', newline='') as stream:
                writer = csv.DictWriter(stream, fieldnames=[*sorted(REQUIRED), 'family', 'StorageLocation', 'georeferenceRemarks'])
                writer.writeheader()
                writer.writerows({**base, **r, 'StorageLocation': 'private cabinet', 'georeferenceRemarks': 'private note'} for r in rows)
            layers = {key: {'records': [{'id': 'E001', 'point': [lon, 30], 'method': 'Reviewed'}]}
                      for key, lon in [('eggs', 39), ('types', 40)]}
            layers['nests'] = {'records': [{'id': 'N006', 'point': None}]}
            layers['skins'] = {'records': [{'id': 'P004', 'point': None}]}
            report = io.StringIO()
            schema, summary = import_birds(path, 'cp1252', dest, layers, csv.writer(report), None)
            self.assertEqual((summary['rows'], summary['mapped'], summary['unmapped']), (8, 5, 1))
            self.assertEqual(summary['counts']['duplicate identifier'], 2)
            self.assertIn('N006,unresolved', report.getvalue())
            records = {}
            for key, group in schema['groups'].items():
                for file in group['files']:
                    strings, rows, postings = json.loads(gzip.decompress((dest / 'birds' / file).read_bytes()))
                    self.assertNotIn('private cabinet', strings)
                    self.assertNotIn('private note', strings)
                    self.assertTrue(postings[1])
                    self.assertEqual([strings[i] for i, _ in postings[2]], ['Exampleidae'])
                    self.assertEqual([strings[i] for i, _ in postings[3]], ['Example'])
                    for id, x, y, _, _, method, *values in rows:
                        records[key, id] = ([x, y], strings[method], dict(zip(LABELS, (strings[i] for i in values))))
            self.assertEqual(records['eggs', 'E001'][:2], ([39, 30], 'Reviewed'))
            self.assertEqual(records['types', 'E001'][:2], ([40, 30], 'Reviewed'))
            self.assertEqual(records['skeletons', 'S003'][:2], ([20, 10], 'Matched locality in CSV'))
            self.assertEqual(records['skeletons', 'S003'][2]['Source'], 'City Museum')
            self.assertNotIn(('types', 'P004'), records)
            self.assertEqual(records['skins', 'P004'][:2], ([20, 10], ''))
            self.assertEqual(records['skins', 'P004'][2]['Type status'], 'Paratype of Example bird.')
            self.assertEqual(records['nests', 'N006'][:2], ([None, None], ''))
            self.assertEqual(records['nests', 'N006'][2]['Scientific name'], 'Example bird')
            self.assertEqual((schema['groups']['nests']['count'], schema['groups']['nests']['mapped']), (1, 0))
            self.assertNotIn(('skins', 'P007'), records)
            self.assertIn(('flatskins', 'F005'), records)
            info = records['fluids', 'A002'][2]
            self.assertEqual(info['Sex / age'], 'Adult · Second year')
            self.assertEqual(info['Field number'], '0002')
            self.assertEqual(info['Source'], '')
            self.assertEqual(info['Source date'], '25 Jan 1994')
            self.assertEqual(info['Occurrence remarks'], 'Salvaged.')
            self.assertEqual(info['Preparator'].rstrip('.'), 'Santos Farfán B')
            self.assertEqual(info['Field notes'], 'How collected: found dead')


class EggPlacement(unittest.TestCase):
    def test_validation(self):
        for pair in [(0, 0), ('', 3), ('NaN', 8), (2, 'inf'), (91, 0), (40, -181)]:
            self.assertIsNone(coordinate_pair(*pair))
        for pair in [(0, -79), (42, 0), (-90, 180)]:
            self.assertEqual(coordinate_pair(*pair), pair)

    def test_original_wins_and_matching_audit_ignores_egg_weight(self):
        locations = resolver(audits=[audit()])
        self.assertEqual(locations.resolve(egg(lat='0', lon='5'))[:3], ((0, 5), 'Original coordinates', 'original'))
        self.assertEqual(locations.resolve(egg())[:3], ((10, 20), 'Locality/town approximation', 'audit'))

    def test_changed_geography_or_partial_coordinate_cannot_reuse_audit(self):
        locations = resolver(audits=[audit()])
        for row in [egg(lon='5'), egg(state='South'), egg(county='Two'), egg(country='Other'), egg(place='East')]:
            pair, _, origin, note = locations.resolve(row)
            self.assertIsNone(pair)
            self.assertEqual(origin, 'unresolved')
            self.assertIn('changed', note)

    def test_ambiguous_audit_id_and_invalid_resolved_pair(self):
        self.assertIsNone(resolver(audits=[audit(), audit()]).resolve(egg())[0])
        self.assertIsNone(resolver(audits=[audit(map_longitude='220')]).resolve(egg())[0])
        self.assertIsNone(resolver(audits=[audit('E1')]).resolve(egg())[0])

    def test_context_and_priority(self):
        locations = resolver([egg('A', '30', '12'), egg('B', '30.02', '12'), egg('C', '32', '13', county='Two', place='Other')])
        for place, expected in [('Hárbour', 'Matched locality in CSV'), ('Inlet', 'County approximation')]:
            pair, method, _, _ = locations.resolve(egg(place=place))
            self.assertAlmostEqual(pair[0], 30.01)
            self.assertEqual(pair[1], 12)
            self.assertEqual(method, expected)
        self.assertEqual(locations.resolve(egg(county='Elsewhere'))[1], 'State/province approximation')
        for row in [egg(country='Another'), egg(state='South'), egg(state='', county='', place='')]:
            self.assertIsNone(locations.resolve(row)[0])

    def test_widely_scattered_donors_do_not_imply_a_locality_match(self):
        locations = resolver([egg('A', '30', '10'), egg('B', '33', '12')])
        self.assertEqual(locations.resolve(egg())[1], 'County approximation')

    def test_offline_reference_hierarchy(self):
        row = egg(country='United States', state='Pennsylvania', county='Elk', place='Saint Marys, 8 mi N')
        locations = resolver()
        self.assertEqual(locations.resolve(row)[:2], ((41.42784, -78.56086), 'Locality/town approximation'))
        self.assertEqual(locations.resolve({**row, 'place': 'Unlisted'})[1], 'County approximation')
        self.assertEqual(locations.resolve({**row, 'county': 'No such county'})[1], 'State/province approximation')


class SpreadsheetImport(unittest.TestCase):
    def test_projections_reports_and_local_images(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            _, summary = import_config(ROOT / 'fixtures' / 'atlas.config.json', dest)
            snapshot = json.loads((dest / 'data/records.json').read_text(encoding='utf-8'))
            self.assertEqual(snapshot['mode'], 'development')
            self.assertEqual([layer['mapped'] for layer in summary.values()], [3, 2, 2, 2, 0, 2, 2, 1, 2, 1, 2])
            self.assertEqual([layer['unmapped'] for layer in summary.values()], [1, 0, 1, 0, 0, 1, 1, 1, 0, 1, 1])
            layers = snapshot['layers']
            egg_record = layers['eggs']['records'][0]
            self.assertEqual(egg_record['id'], layers['types']['records'][0]['id'])
            self.assertEqual(egg_record['point'], layers['types']['records'][0]['point'])
            self.assertEqual(layers['types']['records'][1]['id'], '00019-B')
            self.assertEqual(layers['eggs']['records'][1]['method'], 'Locality/town approximation')
            egg = layers['eggs']['records'][-1]
            self.assertEqual((egg['id'], egg['point']), ('E-UNRESOLVED', None))
            self.assertIn('River Survey', egg['values'])
            self.assertNotIn('method', egg)
            self.assertIsNone(layers['fluids']['records'][-1]['point'])
            image = layers['fluids']['records'][0]['images'][0]
            self.assertEqual((dest / image).read_bytes(), (ROOT / 'site/art/bird.webp').read_bytes())
            self.assertNotIn('EXCLUDED-FIXTURE-COLUMN', str(snapshot))
            self.assertNotIn('eggCount', str(snapshot))
            with (dest / 'report.csv').open(encoding='utf-8-sig', newline='') as stream:
                issues = [r['issue'] for r in csv.DictReader(stream)]
            self.assertCountEqual(issues, ['duplicate identifier'] * 2 + ['invalid coordinates'] +
                                  ['unresolved'] * 6 + ['English name unresolved'] * 5)

    def test_archive_projections_and_indexes(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            _, summary = import_config(ROOT / 'fixtures/atlas.config.json', dest)
            data = dest / 'data'
            snapshot = json.loads((data / 'records.json').read_bytes())

            def specimen(collection, key):
                schema = snapshot[collection]
                file, = schema['groups'][key]['files']
                strings, (row,), postings = json.loads(gzip.decompress((data / collection / file).read_bytes()))
                fields = dict(zip(schema['labels'], (strings[i] for i in row[6:]), strict=True))
                indexes = [{strings[i] for i, _ in table} for table in postings]
                return row[:4], strings[row[4]], fields, indexes

            for slug in COLLECTIONS:
                self.assertEqual(summary[slug]['preparations']['Types'], 1)
                self.assertEqual(summary[slug]['searchable'], summary[slug]['rows'])
            row, _, fields, indexes = specimen('paleontology', 'teeth')
            self.assertEqual(row[0], '00123')
            self.assertEqual(fields['Original locality'], 'USA | NEBRASKA | DEMO CREEK')
            self.assertEqual(fields['Preparation'], 'R M/1;cast: NO')
            self.assertEqual(fields['Verbatim preparation'], 'R M/1 | cast: NO')
            self.assertEqual(fields['Collection date'], '1900')
            self.assertEqual(fields['Geologic age'], 'ORELLAN')
            self.assertTrue({'Brule', 'Lower', 'White River', 'Cenozoic', 'TERTIARY', 'Oligocene', 'ORELLAN'} <= indexes[0])
            self.assertEqual(specimen('paleontology', 'types')[0], ['203 A', None, None, '3002'])
            row, _, fields, indexes = specimen('paleobotany', 'fern')
            self.assertEqual(fields['Scientific name'], 'fern sp.')
            self.assertEqual(fields['Genus'], '')
            self.assertEqual(fields['GBIF identification'], 'Marattiaceae')
            self.assertEqual(fields['Type status'], 'holotype?')
            self.assertEqual(fields['Collection date'], '8/2/09')
            self.assertTrue({'Pennsylvanian', 'Casselman', 'Seam 1'} <= indexes[0])
            self.assertIn('Marattiaceae', indexes[2])
            row, _, fields, indexes = specimen('mollusks', 'mixed')
            self.assertEqual(row, ['00123', -79.952, 40.446, '5001'])
            self.assertEqual(fields['Collection date'], '1915-04')
            self.assertEqual(fields['Depth'], '5 – 15 m')
            self.assertEqual(fields['Catalogue age'], 'Recent')
            self.assertEqual(fields['Elevation'], '')
            self.assertTrue({'Demo island', 'Demo river', 'Rose Shore'} <= indexes[0])
            row, _, fields, _ = specimen('mollusks', 'types')
            self.assertEqual(row, ['M.007/1', None, None, '5002'])
            self.assertEqual(fields['Original locality'], '')
            row, english, fields, indexes = specimen('botany', 'ethanol')
            self.assertEqual(row[0], 'CM00123')
            self.assertEqual(english, 'Demo fern')
            self.assertEqual(fields['Reproductive condition'], 'Fertile')
            self.assertIn('Dryopteridaceae', indexes[2])
            self.assertIn('Dryopteris', indexes[3])

    def test_fossil_type_name_references_and_search(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            table = dest / 'fossils.csv'
            row = dict(gbifID='123', institutionCode='CM', collectionCode='VertPaleo', catalogNumber='F01',
                       scientificName='Exemplum minor', genus='Exemplum', specificEpithet='minor',
                       species='Exemplum minor', typifiedName='Exemplum minor', family='Exemplidae',
                       typeStatus='Holotype', preparations='Skull', decimalLatitude='10', decimalLongitude='20',
                       earliestAgeOrLowestStage='Stage A', latestAgeOrHighestStage='Stage A',
                       eventRemarks='Found on a field trip.', associatedReferences='https://en.wikipedia.org/wiki/Exemplum',
                       namePublishedInID='https://doi.org/10.1234/example')
            with table.open('w', encoding='utf-8', newline='') as stream:
                writer = csv.DictWriter(stream, fieldnames=row)
                writer.writeheader()
                writer.writerow(row)
                writer.writerow(dict(row, gbifID='124', catalogNumber='F02', eventRemarks='',
                                     associatedReferences='https://en.wikipedia.org.example.com/wiki/Fake',
                                     namePublishedInID='javascript:alert(1)'))
            archive = dest / 'verbatim.txt'
            archive.write_text('gbifID\tcatalogNumber\tscientificName\tearliestAgeOrLowestStage\n'
                               '123\tF01\tExemplidae\tRegional stage\n124\tF02\tExemplidae\tRegional stage\n')
            schema, _ = COLLECTIONS['paleontology'](table, dest, csv.writer(io.StringIO()), verbatim=archive)
            filename, = schema['groups']['types']['files']
            strings, (first, second), postings = json.loads(gzip.decompress((dest / 'paleontology' / filename).read_bytes()))
            fields = dict(zip(schema['labels'], (strings[i] for i in first[6:]), strict=True))
            self.assertEqual(first[1:3], [20, 10])
            self.assertEqual(first[3], dict(gbif='123', wikipedia=row['associatedReferences'],
                                            publication=row['namePublishedInID'],
                                            sections={'Discovery and naming': row['eventRemarks']}))
            self.assertEqual(second[3], '124')
            self.assertEqual(fields['Scientific name'], 'Exemplum minor')
            self.assertEqual(fields['Geologic age'], 'Stage A (Regional stage)')
            indexes = [{strings[i] for i, _ in table} for table in postings]
            self.assertTrue({'Exemplum minor', 'Exemplum', 'minor'} <= indexes[1])
            self.assertEqual(indexes[2:], [{'Exemplidae'}, {'Exemplum'}])

    def test_paleontology_shared_numbers_keep_all_occurrences(self):
        holotype = dict(gbifID='1271968507', institutionCode='CM', collectionCode='VertPaleo',
                        catalogNumber='1159', scientificName='Armintodelphys blacki', species='Armintodelphys blacki',
                        typeStatus='Holotype', preparations='L JAW', decimalLatitude='', decimalLongitude='',
                        stateProvince='Wyoming', countryCode='US', verbatimLocality='USA | WYOMING | K-5')
        mammal = dict(holotype, gbifID='1271929670', scientificName='Mammalia', species='', typeStatus='',
                      stateProvince='Montana', verbatimLocality='Montana', preparations='BONES & TOOTH FRAGS')
        mammal['occurrenceID'] = 'urn:catalog:CM:VP:1159'
        holotype['occurrenceID'] = 'urn:catalog:CM:VP:41159'
        for rows in [[mammal, holotype], [holotype, mammal],
                     [mammal, holotype, dict(mammal, gbifID='999', occurrenceID='another')]]:
            with self.subTest(rows=rows), tempfile.TemporaryDirectory() as temp:
                dest = Path(temp)
                table = dest / 'paleontology.csv'
                with table.open('w', encoding='utf-8', newline='') as stream:
                    writer = csv.DictWriter(stream, fieldnames=holotype)
                    writer.writeheader()
                    writer.writerows(rows)
                report = io.StringIO()
                schema, summary = COLLECTIONS['paleontology'](table, dest, csv.writer(report))
                self.assertEqual(summary['searchable'], len(rows))
                self.assertEqual(schema['sharedNumbers'], {r['gbifID']:r['occurrenceID'] for r in rows})
                self.assertIn('shared catalogue number retained,1271929670', report.getvalue())
                seen = []
                for group, info in schema['groups'].items():
                    for filename in info['files']:
                        strings, records, _ = json.loads(gzip.decompress((dest / 'paleontology' / filename).read_bytes()))
                        for record in records:
                            seen.append(record[3])
                            self.assertEqual(record[0], '1159')
                            self.assertEqual(group == 'types', record[3] == '1271968507')
                            self.assertIn('State/province approximation', strings[record[5]])
                            self.assertEqual(strings[record[6 + schema['labels'].index('State/province')]],
                                             'Wyoming' if group == 'types' else 'Montana')
                self.assertCountEqual(seen, schema['sharedNumbers'].keys())

    def test_collection_identity_and_preparation_priority(self):
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaisesRegex(ValueError, 'expected CM VertPaleo'):
                COLLECTIONS['paleontology'](ROOT / 'fixtures/mollusks.csv', Path(temp), csv.writer(io.StringIO()))
        self.assertEqual(vertebrate_group('SKULL & JAWS;cast: YES'), 'cast')
        self.assertEqual(vertebrate_group('L DENTARY WITH M/1;cast: NO'), 'jaw')
        self.assertEqual(vertebrate_group('L M/1 OR M/2;cast: NO'), 'teeth')
        self.assertEqual(plant_group('fern leaves and stems'), 'fern')
        self.assertEqual(plant_group('partial pith cast'), 'pith')
        self.assertEqual(mollusk_group('95% borate buffered EtOH dry'), 'mixed')
        self.assertEqual(mollusk_group('d'), 'dry')
        self.assertEqual(mollusk_group('b'), 'other')

    def test_combined_verbatim_coordinates_are_dataset_specific(self):
        with tempfile.TemporaryDirectory() as temp:
            archive = Path(temp) / 'verbatim.txt'
            archive.write_text(
                'gbifID\tcatalogNumber\tgeodeticDatum\tverbatimCoordinates\tinformationWithheld\n'
                '1\t01\tWGS-84\t40°38\'06"N, 75°57\'58"W; ,\t\n'
                '2\t02\tNAD83\t41.560119, -83.735536\t\n'
                '3\t03\tNAD27\t41.560119, -83.735536\t\n'
                '4\t04\tWGS84\t41.560119, -83.735536\twithheld\n', encoding='utf-8')
            ids = {str(i): f'0{i}' for i in range(1, 5)}
            for collection in ('botany', 'mollusks'):
                pairs, _ = read_verbatim(archive, ids, details=True, collection=collection)
                self.assertEqual(pairs, {'1': ((40.635, -75.9661111), 'WGS84'),
                                         '2': ((41.560119, -83.735536), 'NAD83')})
            pairs, _ = read_verbatim(archive, ids, details=False, collection='herps')
            self.assertEqual(pairs, {})

    def test_reviewed_mollusk_generalizations(self):
        with (ROOT / 'reference/mollusk-note-audit.csv').open(encoding='utf-8', newline='') as stream:
            reviewed = {r['dataGeneralizations']: r['Decision'] for r in csv.DictReader(stream)}
        self.assertEqual(len(reviewed), 552)
        for value, decision in reviewed.items():
            self.assertEqual('Specimen note' if mollusk_note_categories(value) else 'Review', decision, value)

    def test_mollusk_note_vocabulary_is_scoped_and_requires_the_whole_value(self):
        for note in ('shiny, dull', 'tissue', 'shells paired', 'notes (opercula)', 'NOTES',
                     'in alc +dry', 'Dried(was in fluid)', 'articu;lated', '1 operculum, dull',
                     '12 opercula', 'org deb/ brocken, bleached', ' tissue + shiny; shells paired '):
            self.assertTrue(mollusk_note_categories(note), note)
        for notice in ('modified', 'straight line', 'notes (locality withheld)', 'tissue + coordinates rounded',
                       'shells paired; sensitive', 'shiny, unfamiliar note', 'notes / 10 km', 'in alc,'):
            self.assertFalse(mollusk_note_categories(notice), notice)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'subset.csv'
            path.write_text('gbifID,dataGeneralizations\n1,"shiny, dull"\n', encoding='utf8')
            for collection in ('herps', 'mammals', 'paleontology', 'paleobotany', 'botany'):
                (_, row), = specimen_rows(path, [], collection)
                self.assertTrue(restricted(row))
                self.assertNotIn('conditionNote', row)

    def test_mollusk_notes_restrictions_and_coordinate_donors(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            table, archive = dest / 'shells.csv', dest / 'verbatim.txt'
            base = dict(institutionCode='CM', collectionCode='Mollusks', scientificName='Example', preparations='d',
                        countryCode='GB', locality='Test shore', decimalLatitude='', decimalLongitude='',
                        informationWithheld='', dataGeneralizations='', hasGeospatialIssues='', typeStatus='',
                        coordinateUncertaintyInMeters='', year='')
            rows = [
                dict(decimalLatitude='51.11', decimalLongitude='-1.22', coordinateUncertaintyInMeters='45',
                     dataGeneralizations='shiny, dull'),
                dict(typeStatus='Holotype'),
                dict(decimalLatitude='51.15', decimalLongitude='-1.25', dataGeneralizations='tissue'),
                dict(informationWithheld='field values redacted: locality, eventDate', year='1900',
                     dataGeneralizations='shells paired'),
                dict(dataGeneralizations='notes (opercula), unfamiliar term'),
                dict(decimalLatitude='51.17', decimalLongitude='-1.27'),
                dict(dataGeneralizations='notes'),
                dict(dataGeneralizations='worn; coordinates rounded'),
                dict(decimalLatitude='51.19', decimalLongitude='-1.29', hasGeospatialIssues='true',
                     dataGeneralizations='tissue'),
            ]
            with table.open('w', encoding='utf8', newline='') as stream:
                writer = csv.DictWriter(stream, ['gbifID', 'catalogNumber', *base])
                writer.writeheader()
                for i, fields in enumerate(rows, 1):
                    writer.writerow(dict(base | fields, gbifID=str(i), catalogNumber=f'0{i}'))
            archive.write_text(
                'gbifID\tcatalogNumber\tdataGeneralizations\tinformationWithheld\tgeodeticDatum\t'
                'verbatimCoordinates\tlocality\tcountry\teventDate\n'
                '1\t01\tshiny, dull\t\tWGS-84\t51.114, -1.224\t\tUK\t\n'
                '2\t02\tnotes (opercula)\t\t\t\t\t\t\n'
                '3\t03\tshiny, locality withheld\t\tWGS84\t51.154, -1.254\tPrivate shore\t\t\n'
                '4\t04\tshells paired\t\t\t\tPrivate shore\t\t1900-06-04\n'
                '5\t05\t\t\t\t\tPrivate shore\t\t\n'
                '6\t06\tmodified\t\tWGS84\t51.174, -1.274\tPrivate shore\t\t\n'
                '7\t07\t\tfield values redacted: dataGeneralizations\t\t\tPrivate shore\t\t\n'
                '8\t08\t\t\t\t\tPrivate shore\t\t\n'
                '9\t09\tdull\t\t\t\t\t\t\n', encoding='utf8')
            # A sibling archive also protects the import when no details join was configured.
            for explicit in (True, False):
                out = dest / str(explicit)
                out.mkdir()
                report = io.StringIO()
                schema, summary = COLLECTIONS['mollusks'](table, out, csv.writer(report),
                                                          verbatim=archive if explicit else None)
                self.assertEqual(summary['annotations'], dict(informationWithheld=2, geographicGeneralizations=2,
                                                              review=2, specimenNotes=5))
                self.assertEqual(summary['counts'], dict(original=3, fallback=2, unresolved=4))
                self.assertIn('05,review dataGeneralizations', report.getvalue())
                self.assertIn('06,review dataGeneralizations,modified', report.getvalue())
                cards = {}
                for group, data in schema['groups'].items():
                    for name in data['files']:
                        strings, batch, postings = json.loads(gzip.decompress((out / 'mollusks' / name).read_bytes()))
                        for text in ('Private shore', 'modified', 'withheld', 'unfamiliar term', '1900-06-04'):
                            self.assertNotIn(text, str(strings))
                        for row in batch:
                            fields = dict(zip(schema['labels'], (strings[i] for i in row[6:]), strict=True))
                            cards[row[0]] = row[1:3], strings[row[5]], fields
                            if row[0] == '01' and explicit:
                                self.assertEqual((fields['Country'], fields['GBIF country']), ('UK', 'United Kingdom'))
                                self.assertTrue({'UK', 'United Kingdom'} <= {strings[i] for i, _ in postings[0]})
                            if row[0] == '02':
                                self.assertEqual(group, 'types')
                point = [-1.224, 51.114]
                self.assertEqual(cards['01'][0], point)
                self.assertIn('verbatim', cards['01'][2]['Coordinates from'])
                self.assertEqual(cards['01'][2]['Specimen note'], 'shiny, dull')
                for key in ('02', '09'):
                    self.assertEqual(cards[key][0], point)
                    self.assertIn('Locality', cards[key][1])
                    self.assertFalse(cards[key][2]['Coordinate uncertainty (m)'])
                self.assertEqual(cards['02'][2]['Specimen note'], 'notes (opercula)')
                self.assertEqual(cards['09'][2]['Specimen note'], 'tissue\ndull')
                self.assertEqual(cards['03'][0], [-1.25, 51.15])
                self.assertIn('withholding', cards['03'][2]['Coordinates from'])
                self.assertEqual(cards['06'][0], [-1.27, 51.17])
                self.assertIn('under review', cards['06'][2]['Coordinates from'])
                for key in ('04', '05', '07', '08'):
                    self.assertEqual(cards[key][0], [None, None])
                self.assertEqual(cards['04'][2]['Specimen note'], 'shells paired')
                self.assertEqual(cards['04'][2]['Collection date'], '1900')
                self.assertFalse(cards['04'][2]['Original locality'])
                self.assertFalse(cards['07'][2]['Specimen note'])

    def test_mammal_source_names_types_and_positions(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            source = ROOT / 'fixtures/mammals.csv'
            with self.assertRaisesRegex(ValueError, 'expected dataset'):
                import_mammals(source, dest, csv.writer(io.StringIO()), dataset_key='wrong')
            schema, summary = import_mammals(source, dest, csv.writer(io.StringIO()),
                                             verbatim=ROOT / 'fixtures/mammals-verbatim.tsv')
            self.assertEqual(summary['counts'], {'original': 1, 'fallback': 1, 'unresolved': 1})
            self.assertEqual(summary['searchable'], 3)
            self.assertEqual(summary['preparations'], {'Skins': 1, 'Types': 1, 'Other / unspecified': 1})

            def unpack(key):
                file, = schema['groups'][key]['files']
                strings, (row,), postings = json.loads(gzip.decompress((dest / 'mammals' / file).read_bytes()))
                fields = dict(zip(schema['labels'], (strings[i] for i in row[6:])))
                indexes = [{strings[i] for i, _ in table} for table in postings]
                return row[:4], strings[row[4]], strings[row[5]], fields, indexes

            core, english, _, fields, indexes = unpack('skin')
            self.assertEqual(core, ['00123', -79.952, 40.446, '2001'])
            self.assertEqual(english, 'Demo Ground Squirrel')
            self.assertEqual(fields['Original locality'], 'PITTSBURGH EAST BANK')
            self.assertEqual(fields['Preparation'], 'Study skin, skull; tissue')
            self.assertEqual(fields['Type status'], 'Paratype')
            self.assertEqual(fields['Coordinate uncertainty (m)'], '1234.6')
            self.assertTrue({'Dana Example', 'Fran Field', english, 'PITTSBURGH EAST BANK'} <= indexes[0])
            self.assertTrue({'Spermophilus lateralis cinerascens', 'Spermophilus lateralis',
                             'Callospermophilus lateralis'} <= indexes[1])
            self.assertEqual(indexes[2:], [{'Sciuridae'}, {'Spermophilus', 'Callospermophilus'}])
            core, english, method, fields, _ = unpack('types')
            self.assertEqual(core, ['00-A.7', -79.952, 40.446, '2002'])
            self.assertEqual(english, 'Meadow Vole')
            self.assertIn('median', method)
            self.assertFalse(fields['Georeference remarks'] or fields['Coordinate uncertainty (m)'])
            self.assertEqual(fields['Collection date'], '1911-05')
            self.assertEqual(fields['Preparation'], 'skeleton; frozen tissue')
            self.assertEqual(fields['Type status'], 'Holotype')
            core, english, _, fields, _ = unpack('other')
            self.assertEqual(core, ['M-09/2', None, None, '2003'])
            self.assertFalse(english)
            self.assertEqual(fields['Scientific name'], 'Marmosa?')
            self.assertEqual(fields['GBIF identification'], 'Marmosa')
            self.assertEqual(fields['Type status'], 'Syntype')

    def test_mammal_conflicting_ids_and_withheld_location(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            source = dest / 'subset.csv'
            source.write_text('gbifID,catalogNumber,scientificName,preparations,decimalLatitude,decimalLongitude,'
                              'countryCode,stateProvince,informationWithheld\n'
                              '1,001,Example,,12,23,,,\n2,001,Example,,20,20,,,\n3,,Example,,,,,,\n'
                              '4,001-B,Example,,,,US,Pennsylvania,sensitive\n', encoding='utf8')
            report = io.StringIO()
            schema, summary = import_mammals(source, dest, csv.writer(report))
            self.assertEqual(summary['counts'], {'original': 2, 'missing identifier': 1, 'unresolved': 1})
            self.assertEqual(schema['sharedNumbers'], {'1': '', '2': ''})
            self.assertEqual(schema['groups']['types']['count'], 0)
            self.assertEqual(schema['groups']['other']['mapped'], 2)
            self.assertIn('001-B,unresolved', report.getvalue())
            source_text = source.read_text()
            for invalid in ('1', ''):
                source.write_text(source_text.replace('2,001,', invalid + ',001,'))
                with self.assertRaisesRegex(ValueError, 'gbifID'):
                    import_mammals(source, dest, csv.writer(io.StringIO()))

    def test_mammal_verbatim_validation_and_generalization(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            source = dest / 'subset.csv'
            source.write_text('gbifID,catalogNumber,scientificName,preparations,decimalLatitude,decimalLongitude,'
                              'countryCode,locality,dataGeneralizations\n'
                              '1,0005,Example,,41.44,-78.04,US,Regional site,rounded\n', encoding='utf8')
            extension = dest / 'verbatim.tsv'
            header = 'gbifID\tcatalogNumber\tlocality\teventDate\tgeodeticDatum\tverbatimLatitude\tverbatimLongitude\n'
            row = '1\t0005\tPrivate site\t-11-17\tWGS84\t41.448N\t78.049W\n'
            report = csv.writer(io.StringIO())
            for content in ['', row * 2, row.replace('0005', '5')]:
                extension.write_text(header + content, encoding='utf8')
                with self.assertRaisesRegex(ValueError, 'verbatim record'):
                    import_mammals(source, dest, report, verbatim=extension)
            extension.write_text(header + row, encoding='utf8')
            schema, _ = import_mammals(source, dest, report, verbatim=extension)
            file, = schema['groups']['other']['files']
            strings, (record,), _ = json.loads(gzip.decompress((dest / 'mammals' / file).read_bytes()))
            self.assertEqual(record[:3], ['0005', -78.04, 41.44])
            self.assertIn('Regional site', strings)
            self.assertNotIn('Private site', strings)
            self.assertIn('17 November (year unknown)', strings)

    def test_herps_preparations_location_and_names(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            schema, summary = import_herps(ROOT / 'fixtures/herps.tsv', dest, csv.writer(io.StringIO()))
            self.assertEqual(summary['counts'], {'original': 1, 'fallback': 1, 'unresolved': 1})
            self.assertEqual((summary['mapped'], summary['unmapped']), (2, 1))
            self.assertEqual(len(schema['groups']), 12)
            self.assertEqual([group['count'] for group in schema['groups'].values() if group['count']], [1, 2])
            for group in schema['groups'].values():
                self.assertEqual(group['downloadBytes'], sum((dest / 'herps' / file).stat().st_size for file in group['files']))
            def unpack(group, part=0):
                file = schema['groups'][group]['files'][part]
                strings, (row,), postings = json.loads(gzip.decompress((dest / 'herps' / file).read_bytes()))
                self.assertEqual(len(postings), 4)
                self.assertEqual([(strings[i], offsets) for i, offsets in postings[2]], [('Emydidae', [0])])
                self.assertEqual([(strings[i], offsets) for i, offsets in postings[3]], [('Chrysemys', [0])])
                fields = dict(zip(schema['labels'], (strings[i] for i in row[6:])))
                return row[:4], strings[row[4]], strings[row[5]], fields
            core, name, method, fields = unpack('syntypes-paratypes')
            self.assertEqual(core, ['00123', -79.952, 40.446, '1001'])
            self.assertEqual(name, 'Painted Turtle')
            self.assertEqual(method, '')
            self.assertEqual(fields['Preparator'], 'Ada Example')
            self.assertEqual(fields['Preparation'], 'shell;fluid parts')
            self.assertEqual(fields['Type status'], 'Paratype')
            self.assertEqual(fields['Collection date'], '1920-06')
            self.assertEqual(unpack('types')[3]['Type status'], 'Holotype')
            self.assertEqual(unpack('types')[:3], (['P007', -79.952, 40.446, '1002'], name, 'Matched locality in CSV'))
            core, name, method, fields = unpack('syntypes-paratypes', 1)
            self.assertEqual(fields['Type status'], 'Paratype')
            self.assertEqual((core, name, method), (['Herp00456', None, None, '1003'], 'Painted Turtle', ''))
            self.assertEqual((fields['Original locality'], fields['Collector']), ('Unspecified pond', 'River Survey'))

    def test_herps_archive_identity_and_status(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            table, archive = dest / 'occurrence.txt', dest / 'verbatim.txt'
            identity = 'gbifID\toccurrenceID\tcatalogNumber\ttypeStatus'
            table.write_text(identity + '\tscientificName\tpreparations\tdecimalLatitude\tdecimalLongitude\toccurrenceRemarks\n'
                             '1\tcm:1\tP001\t SyNtYPe \tExample\tcleared and stained\t10\t20\t\n'
                             '2\tcm:2\t001\t\tExample\twhole animal in alcohol\t10\t20\tparatype\n',
                             encoding='utf8')
            raw = identity + '\n2\tcm:2\t001\t\n1\tcm:1\tP001\tsyntype\n'
            for bad, error in [('cm:1', 'occurrenceID'), ('P001', 'conflicting verbatim'), ('syntype', 'review typeStatus')]:
                archive.write_text(raw.replace(bad, 'other'), encoding='utf8')
                output = dest / bad.replace(':', '-')
                output.mkdir()
                with self.assertRaisesRegex(ValueError, error):
                    import_herps(table, output, csv.writer(io.StringIO()))
            archive.write_text(raw, encoding='utf8')
            schema, summary = import_herps(table, dest, csv.writer(io.StringIO()))
            self.assertEqual(summary['searchable'], 2)
            self.assertEqual(schema['formerGroups'], {'cleared': ['P001']})
            for group, number, status, preparation in [('syntypes-paratypes', 'P001', 'Syntype', 'cleared and stained'),
                                                       ('alcohol', '001', '', 'whole animal in alcohol')]:
                file, = schema['groups'][group]['files']
                strings, (row,), _ = json.loads(gzip.decompress((dest / 'herps' / file).read_bytes()))
                fields = dict(zip(schema['labels'], (strings[i] for i in row[6:])))
                self.assertEqual((row[0], fields['Type status'], fields['Preparation']), (number, status, preparation))

    def test_herps_ambiguous_designation_needs_review(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            source = dest / 'herps.tsv'
            source.write_bytes((ROOT / 'fixtures/herps.tsv').read_bytes().replace(b'Paratype', b'Paratype?'))
            with self.assertRaisesRegex(ValueError, 'review typeStatus'):
                import_herps(source, dest, csv.writer(io.StringIO()))

    def test_herps_dms_and_flagged_or_conflicting_coordinates(self):
        self.assertAlmostEqual(verbatim_axis('9 59.297\'S', 'NS'), -9.9882833)
        self.assertIsNone(verbatim_axis('19D 48\'S-21D 08\'S', 'NS'))
        row = {'gbifID': '1', 'decimalLatitude': '41.44', 'decimalLongitude': '-78.04', 'countryCode': 'US'}
        original = {'1': ((41.448, -78.049), 'WGS84')}
        loc, credit = geography(row, original, {})
        self.assertEqual(loc['decimalLatitude'], 41.448)
        self.assertIn('verbatim', credit)
        for changed in [{'informationWithheld': 'sensitive'}, {'decimalLatitude': '41.449'}]:
            self.assertFalse(geography({**row, **changed}, original, {})[1])
        loc, credit = geography({**row, 'hasGeospatialIssues': 'true'}, original, {})
        self.assertFalse(loc['decimalLatitude'] or loc['decimalLongitude'] or credit)

    def test_empty_layers_and_external_media(self):
        settings = dict(file=None, columns={'catalogue': 'Number'}, fields=[])
        report = io.StringIO()
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            result, _ = read_layer('skins', settings, path, 'production', path, csv.writer(report))
            self.assertEqual(result['records'], [])
            (path / 'rows.csv').write_text('id,lat,lon,img,url\n0003,10,0,https://example.org/p.jpg,javascript:alert(1)\n', encoding='utf-8')
            settings.update(file='rows.csv', image_root='.', columns=dict(catalogue='id', latitude='lat', longitude='lon', images='img', database='url'))
            record = read_layer('skins', settings, path, 'production', path, csv.writer(report))[0]['records'][0]
            self.assertEqual(record, {'id': '0003', 'point': [0, 10]})
            self.assertIn('image omitted', report.getvalue())
            self.assertIn('invalid database link', report.getvalue())

    def test_production_fixture_guard(self):
        config = json.loads((ROOT / 'fixtures/atlas.config.json').read_text(encoding='utf-8'))
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            config['mode'] = 'production'
            config['layers']['eggs']['file'] = str(ROOT / 'fixtures/eggs.csv')
            file = dest / 'config.json'
            file.write_text(json.dumps(config), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'fixtures'):
                import_config(file, dest)

    def test_id_formats(self):
        def formatted(value, fmt): return excel_identifier(SimpleNamespace(value=value, number_format=fmt))
        self.assertEqual(formatted('E0001-B', 'General'), 'E0001-B')
        self.assertEqual(formatted(7, '"E"0000"-B"'), 'E0007-B')
        self.assertEqual(formatted(7, '00000'), '00007')
        self.assertEqual(formatted(7.0, 'General'), '7')
        with self.assertRaises(ValueError):
            formatted(7.2, '00.00')

    def test_partial_dates(self):
        self.assertEqual(collection_date(['1905', '5', '3']), '3 May 1905')
        self.assertEqual(collection_date(['1905', '5', '']), 'May 1905')
        self.assertEqual(collection_date(['1905', '', '']), '1905')
        self.assertEqual(collection_date(['', '', '']), '')
        self.assertEqual(collection_date(['1905', '', '3']), 'year 1905, day 3')
        self.assertEqual(collection_date(['1893', 'Winter', '']), 'Winter 1893')

    def test_types_csv_prioritizes_supplied_coordinates_and_uses_geographic_context(self):
        config = json.loads((ROOT / 'atlas.config.json').read_text(encoding='utf-8'))
        settings = config['layers']['types']
        settings['file'] = 'types.csv'
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / settings['file']).write_text(
                'catalogNumber,Decimal Latitude,Decimal Long.,country,stateProvince,county,locality,'
                'Scientific Name,Collector,year,month,date collected m/d/y,Family,genus\n'
                'P1,20.4,-86.9,Mexico,Quintana Roo,Cozumel,Cedral,Myiarchus tyrannulus,,,,,Tyrannidae,Myiarchus\n'
                'P2,,,Mexico,Quintana Roo,Cozumel,Near San Miguel,Myiarchus tyrannulus,Todd,1916,4,20,Tyrannidae,Myiarchus\n'
                'P3,,,Mexico,Quintana Roo,,Locality unknown,Myiarchus tyrannulus,,,,,Tyrannidae,Myiarchus\n'
                'P4,,,Bermuda,,,Locality unknown,Puffinus puffinus,,,,,Procellariidae,Puffinus\n'
                'P5,,,Locality unknown,,,Locality unknown,Puffinus puffinus,,,,,Procellariidae,Puffinus\n'
                'P6,,,United States,Hawaii,Maui,Specific locality unknown,Palmeria dolei,,,,,Fringillidae,Palmeria\n',
                encoding='utf-8',
            )
            report = io.StringIO()
            result, summary = read_layer('types', settings, path, 'production', path, csv.writer(report))
            original, county, state, country, unmapped, maui = result['records']
            self.assertEqual((unmapped['id'], unmapped['point']), ('P5', None))
            self.assertEqual(summary['counts'], {'original': 1, 'fallback': 4, 'unresolved': 1})
            self.assertEqual(original['point'], [-86.9, 20.4])
            self.assertEqual((original['family'], original['genus']), ('Tyrannidae', 'Myiarchus'))
            self.assertNotIn('method', original)
            self.assertEqual(county['point'], [-86.92835, 20.4535])
            self.assertEqual(county['method'], 'County approximation')
            self.assertEqual(county['values'][1:], ['Near San Miguel', 'Todd', '20 April 1916', 'Cozumel', 'Quintana Roo', 'Mexico'])
            self.assertEqual(state['method'], 'State/province approximation')
            self.assertEqual(country['method'], 'Country approximation')
            self.assertEqual(maui['point'], [-156.6015502, 20.8559308])
            self.assertEqual(maui['method'], 'County approximation')
            self.assertIn('P5,unresolved,', report.getvalue())

    def test_taxidermy_projection_and_regional_fallback(self):
        config = json.loads((ROOT / 'atlas.config.json').read_text(encoding='utf-8'))
        settings = config['layers']['taxidermy']
        settings['file'] = 'taxidermy.csv'
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            (path / settings['file']).write_text(
                'catalogNumber,decimalLatitude,decimalLongitude,country,stateProvince,county,locality,'
                'scientificName,Collector,year,MonthCollected,day,fieldNotes,family,genus\n'
                'P1,,,Netherlands,,,Specific locality unknown,Turdus merula,José,1893,Winter,,'
                '"Preparator: Charles E. Eldon, Taxidermist, 6 Aug 1924.",Turdidae,Turdus\n'
                'P2,,,Netherlands,Zuid-Holland,,Specific locality unknown,Turdus merula,,,,,Purchased mounted.,Turdidae,Turdus\n'
                'P3,10,20,Locality Unknown,,,Specific locality unknown,Turdus merula,,1900,Apr,6,,Turdidae,Turdus\n'
                'P4,,,Locality Unknown,,,Specific locality unknown,Turdus merula,,,,,,Turdidae,Turdus\n',
                encoding='cp1252',
            )
            report = io.StringIO()
            result, summary = read_layer('taxidermy', settings, path, 'production', path, csv.writer(report))
            country, state, original, unmapped = result['records']
            self.assertEqual((unmapped['id'], unmapped['point']), ('P4', None))
            self.assertEqual(summary['counts'], {'original': 1, 'fallback': 2, 'unresolved': 1})
            self.assertEqual(country['method'], 'Country approximation')
            self.assertEqual(country['values'][:5],
                             ['Turdus merula', 'Specific locality unknown', 'José', 'Winter 1893', 'Charles E. Eldon'])
            self.assertEqual(state['method'], 'State/province approximation')
            self.assertEqual(state['values'][4], '')
            self.assertEqual(original['point'], [20, 10])
            self.assertNotIn('method', original)
            self.assertEqual(original['values'][3], '6 April 1900')
            self.assertIn('P4,unresolved,', report.getvalue())

    def test_taxidermy_full_database_export(self):
        header = (
            'modified,institutionCode,collectionCode,basisOfRecord,catalogNumber,occurrenceRemarks,'
            'CatalogNumberText,CatalogNumberNumeric,TNumber,SequenceNumber,StorageLocation,AccessionNumber,'
            'individualCount,sex,lifeStage,AgeComment,reproductiveCondition,preparations,disposition,'
            'RelatedCatalogedItems,OtherCatalogNumbers,Verify,year,month,MonthCollected,day,Collector,'
            'fieldNumber,fieldNotes,continent,waterBody,island group,island,country,stateProvince,county,'
            'locality,verbatimElevation,verbatimCoordinates,decimalLatitude,decimalLongitude,geodeticDatum,'
            'coordinateUncertaintyInMeters,georeferenceBy,georeferencedDate,georeferenceProtocol,'
            'georeferenceSources,georeferenceRemarks,typeStatus,scientificName,order,family,Subfamily,'
            'genus,specificEpithet,infraspecificEpithet,Howard & Moore Sequence Number,previousIdentifications'
        ).split(',')
        row = {
            'modified': '2026-12-07', 'institutionCode': 'CM', 'collectionCode': 'Birds',
            'basisOfRecord': 'PreservedSpecimen', 'catalogNumber': 'P001',
            'scientificName': 'Turdus merula', 'locality': 'Leiden', 'Collector': 'José',
            'year': '1893', 'month': '4', 'MonthCollected': 'Apr', 'day': '6',
            'fieldNotes': 'Preparator: Charles E. Eldon, Taxidermist, 6 Aug 1924.',
            'country': 'Netherlands', 'stateProvince': 'Zuid-Holland',
            'decimalLatitude': '52.16', 'decimalLongitude': '4.49',
        }
        config = json.loads((ROOT / 'atlas.config.json').read_text(encoding='utf-8'))
        settings = config['layers']['taxidermy']
        settings['file'] = 'Taxidermy.csv'
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp)
            with (path / settings['file']).open('w', encoding='cp1252', newline='') as stream:
                writer = csv.DictWriter(stream, fieldnames=header)
                writer.writeheader()
                writer.writerow(row)
            report = io.StringIO()
            result, summary = read_layer('taxidermy', settings, path, 'production', path, csv.writer(report))
            self.assertEqual(summary['counts'], {'original': 1})
            self.assertEqual(result['records'], [{
                'id': 'P001',
                'point': [4.49, 52.16],
                'values': ['Turdus merula', 'Leiden', 'José', '6 April 1893', 'Charles E. Eldon',
                           '', 'Zuid-Holland', 'Netherlands'],
            }])
            self.assertEqual(report.getvalue(), '')

    def test_preparator_names(self):
        self.assertEqual(preparator_names(
            'Preparator: Witmer Stone. Remounted in 1928 by Gustav Adolphus Link, Jr. Habitat: forest.'),
            'Witmer Stone and Gustav Adolphus Link, Jr.')
        self.assertEqual(preparator_names('Preparator: Edward, Jr. McGuire. Weight: 30g.'), 'Edward McGuire, Jr.')
        self.assertEqual(preparator_names('Originally mounted in 1988 by Stephen P. Rogers from old study skin.'),
                         'Stephen P. Rogers')
        self.assertEqual(preparator_names('Originally mounted in 1904. Repaired Gretchen Anderson, 2017.'), '')

    def test_bad_mapping_or_duplicate_header_fails_import(self):
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp) / 'test.csv'
            file.write_text('id,lat,lat\nX,1,2', encoding='utf-8')
            for column in ['missing', 'lat']:
                with self.assertRaises(ValueError):
                    read_table(file, required=[column])

    def test_excel_worksheet_header_date_and_mask(self):
        # Generate a small input in memory specifically to test Excel cell types.
        from openpyxl import Workbook
        from datetime import date
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'records.xlsx'
            book = Workbook()
            sheet = book.create_sheet('Types')
            sheet.append(['Introduction'])
            sheet.append(['ID', 'Collected', 'Article'])
            sheet.append([35, date(1910, 2, 1), 'Article'])
            sheet['A3'].number_format = '"E"0000"A"'
            sheet['C3'].hyperlink = 'https://en.wikipedia.org/wiki/Common_blackbird'
            book.save(path)
            rows = read_table(path, 'Types', 2, ['ID', 'Collected', 'Article'], 'ID', ['Article'])
            self.assertEqual(rows, [(3, {'ID': 'E0035A', 'Collected': '1910-02-01',
                                         'Article': 'https://en.wikipedia.org/wiki/Common_blackbird'}, '')])


if __name__ == '__main__':
    unittest.main()
