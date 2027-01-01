import base64
import gzip
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import atlas
from importer import reviews


class ReviewIndexes(unittest.TestCase):
    def test_split_literature_lookup(self):
        with tempfile.TemporaryDirectory() as folder:
            page = Path(folder) / "index.html"
            (page.parent / "reader").mkdir()
            def write(route, lookup):
                files = {}
                for name, obj in [("lookup", lookup), ("works", {"outside": {}})]:
                    data = json.dumps(obj).encode()
                    file = name+".json.gz"
                    (page.parent/"reader"/file).write_bytes(gzip.compress(data))
                    files[file] = hashlib.sha256(data).hexdigest()
                spec = dict(format=1,page=route+"/index.html",files=files)
                page.write_text('<script type="application/json" id="literature-files">'+json.dumps(spec)+'</script>')
                return reviews.embedded_data(page)
            birds = write("research/literature", dict(rows=[["A5","skin"]], birds={"S7":"skin"},
                                                       links=[["R1","S7","Confirmed"]]))
            self.assertEqual(reviews.bird_literature(birds)["ranges"], {"S":[[7,7]]})
            vp = write("research/vp/literature", dict(rows=[[0,"11","37","a"],[1,"12","37","b"]],
                                                       evidence=[[["e","11"]]]))
            self.assertEqual(reviews.paleo_literature(vp), {"runs":[[11,"37"]],"shared":["37"]})
            (page.parent/"reader/lookup.json.gz").write_bytes(gzip.compress(b"{}"))
            with self.assertRaises(ValueError):
                reviews.embedded_data(page)

    def test_bird_prefixes_gaps_and_exact_numbers(self):
        data = {'rows': [[number, 'same name'] for number in
                         ('S3', 'A3', 'E3', 'P3', 'AB3', 'S4', 'S6', 'S0007', 'S8A')]}
        index = reviews.bird_taxonomy(data)
        self.assertEqual(index['ranges'], {
            'A': [[3, 3]], 'AB': [[3, 3]], 'E': [[3, 3]], 'P': [[3, 3]], 'S': [[3, 4], [6, 6]],
        })
        self.assertEqual(index['exact'], ['S0007', 'S8A'])
        data['rows'].append(['S3', 'different name'])
        with self.assertRaisesRegex(ValueError, 'ambiguous'):
            reviews.bird_taxonomy(data)

    def test_bird_evidence_only(self):
        data = {
            'fields': ['taxon', 'catalog'], 'ix': [['same', 'P3'], ['same', 'S3']],
            'edges': [['lead', 'P3']], 'birds': {'A3': {}, 'E3': {}},
            'links': [{'catalog': 'A3'}, {'catalog': 'A3'}, {'catalog': 'S3'}],
        }
        self.assertEqual(reviews.bird_literature(data)['ranges'], {'A': [[3, 3]], 'S': [[3, 3]]})
        data['links'].append({'catalog': 'S4'})
        with self.assertRaisesRegex(ValueError, 'unknown specimen'):
            reviews.bird_literature(data)

    def test_mammal_rows_use_occurrences_and_named_columns(self):
        data = {'keys': ['cat', 'sid'], 'rows': [
            ['136 A', 'CMVP-203'], ['1159', 'CMVP-201'], ['1159', 'CMVP-200'], ['136', 'CMVP-205']]}
        self.assertEqual(reviews.mammal_taxonomy(data), {
            'runs': [[200, '1159', '1159'], [203, '136A'], [205, '136']], 'shared': ['1159'],
        })
        data['rows'].append(['37', 'CMVP-201'])
        with self.assertRaisesRegex(ValueError, 'repeated'):
            reviews.mammal_taxonomy(data)

    def test_herps_all_rows_preserve_literal_catalogues(self):
        data = {'keys': ['cat', 'status', 'gbif'], 'rows': [
            ['P007', 'unreviewed', '205'], ['001', 'transferred', '201'], ['r1b', '', '200']],
            'notes': {'205': 'private text'}}
        self.assertEqual(reviews.herps_taxonomy(data), {'runs': [[200, 'r1b', '001'], [205, 'P007']]})
        for bad in (['1', '', '200'], ['1', '', ''], ['1', '', '0202'], ['1', '', '2.3'],
                    ['1', '', None], [' ', '', '202'], [2, '', '202']):
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, 'Herps'):
                reviews.herps_taxonomy({**data, 'rows': [*data['rows'], bad]})
        with self.assertRaisesRegex(ValueError, 'Empty Herps'):
            reviews.herps_taxonomy({**data, 'rows': []})

    def test_paleo_evidence_checks_all_picker_collisions(self):
        data = {
            'ix': [['201', '1159'], ['202', '1159'], ['203', '84'], ['204', '136 A'], ['205', '6']],
            'outside': {'X1': ['Herps', '84'], 'X2': ['Other', '6']},
            'queue': [{'records': [['201'], ['205']]}],
            'papers': [{'evidence': [{'record': g} for g in ('202', '203', '204', 'X1', 'X2', '202')]}],
        }
        self.assertEqual(reviews.paleo_literature(data), {
            'runs': [[202, '1159', '84', '136A']], 'shared': ['1159', '84'],
        })

    def test_rebuild_replaces_available_indexes_and_preserves_offline_readers(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(atlas, 'website_root', return_value=root))
        target = root / 'atlas'
        ref = '_cache/site-' + 'a' * 24 + '/reader-catalogues.json.gz'
        asset = target / ref
        asset.parent.mkdir(parents=True)
        (target / 'index.html').write_text(f'<meta name="atlas-reader-catalogues" content="./{ref}">')
        asset.write_bytes(gzip.compress(b'{"eggs":["E2"],"taxidermy":["P1"]}'))
        taxonomy = root / 'dist/research/avilist/index.html'
        herps = root / 'dist/research/herps/taxonomy/index.html'
        herps.parent.mkdir(parents=True)
        herps.write_text('<script id="data">{"keys":["gbif","cat"],"rows":[["123","P07"]]}</script>')
        literature = root / 'dist/research/literature/index.html'
        taxonomy.parent.mkdir(parents=True)
        literature.parent.mkdir(parents=True)
        payload = base64.b64encode(gzip.compress(b'{"rows":[["E2","unused field"]]}')).decode()
        taxonomy.write_text(f'<script type="application/octet-stream" id="payload">{payload}</script>')
        data = {'fields': ['catalog'], 'ix': [], 'birds': {'E2': {}, 'P1': {}}, 'links': [{'catalog': 'E2'}]}

        def rebuild():
            literature.write_text(f'<script id="data" type="application/json">{json.dumps(data)}</script>')
            self.assertTrue(atlas.stage_reader_catalogues(asset.parent, target))
            return json.loads(gzip.decompress(asset.read_bytes()))

        first = rebuild()
        self.assertEqual(first['reviews']['herpsTaxonomy'], {
            'path': 'research/herps/taxonomy', 'runs': [[123, 'P07']]})
        self.assertEqual(first['eggs'], ['E2'])
        self.assertEqual(first['reviews']['birdTaxonomy']['path'], 'research/avilist')
        self.assertEqual(first['reviews']['birdLiterature']['path'], 'research/literature')
        self.assertEqual(first['taxidermy'], ['P1'])
        self.assertNotIn('unused field', str(first))
        self.assertEqual(first['reviews']['birdTaxonomy']['ranges'], {'E': [[2, 2]]})
        self.assertEqual(first['reviews']['birdLiterature']['ranges'], {'E': [[2, 2]]})
        taxonomy.unlink()
        herps.unlink()
        data['links'] = [{'catalog': 'P1'}]
        second = rebuild()
        self.assertEqual(second['reviews']['herpsTaxonomy'], first['reviews']['herpsTaxonomy'])
        self.assertEqual(second['reviews']['birdTaxonomy'], first['reviews']['birdTaxonomy'])
        self.assertEqual(second['reviews']['birdLiterature']['ranges'], {'P': [[1, 1]]})
        taxonomy.write_text('<html>Unexpected format</html>')
        with self.assertRaisesRegex(ValueError, 'Cannot index .*avilist'):
            rebuild()
        self.assertEqual(json.loads(gzip.decompress(asset.read_bytes())), second)
