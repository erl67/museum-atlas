import csv
import gzip
import hashlib
import io
import json
import re
import shutil
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import atlas
from importer.birds import REQUIRED


class CatalogueRelease(unittest.TestCase):
    def setUp(self):
        source = atlas.ROOT
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        shutil.copytree(source / 'site', self.root / 'site')
        shutil.copytree(source / 'fixtures', self.root / 'inputs')
        # The demo deliberately contains two ambiguous skins. Production must reject them.
        self.skins = self.root / 'inputs/skins.csv'
        self.demo_skins = self.skins.read_bytes()
        self.skins.write_bytes(b''.join(line for line in self.demo_skins.splitlines(True)
                                       if not line.startswith(b'S-DUP,')))
        self.config = self.root / 'inputs/atlas.config.json'
        settings = json.loads(self.config.read_bytes())
        settings['mode'] = 'production'
        self.config.write_text(json.dumps(settings), encoding='utf-8')
        self.dist = self.root / 'dist'
        self.entry = self.dist / 'index.html'
        self.records = self.dist / 'data/records.json'
        self.local = self.root / '.local'
        self.enterContext(patch.multiple(atlas, ROOT=self.root, LOCAL=self.local))

    def cli(self, *args, result=0):
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.object(sys, 'argv', ['atlas.py', *map(str, args)]), redirect_stdout(stdout), redirect_stderr(stderr):
            self.assertEqual(atlas.main(), result, stderr.getvalue())
        return stdout.getvalue() + stderr.getvalue()

    def test_unkeyed_duplicate_does_not_replace_production(self):
        self.cli('import', '--config', self.config)
        before = self.records.read_bytes()
        self.skins.write_bytes(self.demo_skins)
        message = self.cli('import', '--config', self.config, result=1)
        self.assertIn('skins: repeated catalogue numbers', message)
        self.assertEqual(self.records.read_bytes(), before)

    def release_urls(self):
        page = self.entry.read_text(encoding='utf-8')
        self.assertEqual(page.count('<link rel="canonical" href="https://cmbirds.org/atlas/">'), 1)
        self.assertIn('<link rel="describedby" href="https://cmbirds.org/llms.txt">', page)
        self.assertNotIn('noindex', page)
        self.assertEqual(page.count('name="atlas-analytics" content="../assets/analytics.js?v=3"'), 1)
        self.assertIn('<meta name="referrer" content="no-referrer">', page)
        self.assertIn("script-src 'self' https://gc.zgo.at/count.js;", page)
        self.assertIn("connect-src 'self' blob: https://cmbirds.goatcounter.com/count;", page)
        self.assertIn("img-src 'self' data: blob: https://cmbirds.goatcounter.com/count;", page)
        self.assertNotIn('data-goatcounter', page)
        records = re.search(r'name="atlas-records" content="\./(_cache/records-[0-9a-f]{24}/records\.json)"', page)[1]
        app = re.search(r'src="\./(_cache/site-[0-9a-f]{24}/app\.js)"', page)[1]
        self.assertEqual(self.records.read_bytes(), (self.dist / records).read_bytes())
        self.assertTrue((self.dist / app).is_file())
        return records, app

    def plant_obsolete(self, root):
        leftovers = ['_cache/site-' + 'a' * 24 + '/basemap/relief/0/0/0.webp',
                     '_cache/records-' + 'b' * 24 + '/records.json',
                     'data/herps/' + 'c' * 24 + '.json.gz',
                     'basemap/tiles/' + 'd' * 24 + '.json.gz',
                     'basemap/detail.geojson.gz', 'data/media/obsolete.webp', 'index.html.tmp']
        for name in leftovers:
            path = root / name
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_bytes(b'old')
        return [root / name for name in leftovers]

    def test_repeated_build_removes_only_obsolete_files_and_keeps_times(self):
        self.cli('import', '--config', self.config)
        before = {p: (p.stat().st_mtime_ns, hashlib.sha256(p.read_bytes()).digest())
                  for p in self.dist.rglob('*') if p.is_file()}
        self.assertTrue(any(p.suffix == '.webp' and 'media' in p.parts for p in before))
        obsolete = self.plant_obsolete(self.dist)
        (self.root / 'site/basemap/detail.geojson.gz').write_bytes(b'old source')
        (self.root / 'site/basemap/tiles' / obsolete[3].name).write_bytes(b'old source')
        self.cli('build')
        self.assertIn('already built', self.cli('build'))
        self.assertFalse(any(path.exists() for path in obsolete))
        self.assertEqual(before, {p: (p.stat().st_mtime_ns, hashlib.sha256(p.read_bytes()).digest())
                                  for p in self.dist.rglob('*') if p.is_file()})

    def test_locked_build_switches_tile_groups_retries_cleanup_and_rolls_back(self):
        self.cli('import', '--config', self.config)
        previous = self.release_urls()
        obsolete = self.plant_obsolete(self.dist)
        locked = obsolete[0]
        tiles = self.root / 'site/basemap/tiles'
        original = (tiles / 'index.json').read_bytes()
        index = json.loads(original)
        old = next(filter(None, index['levels']['3']))
        tile = gzip.decompress((tiles / (old + '.json.gz')).read_bytes())
        replacement = gzip.compress(tile + b'\n', mtime=0)
        key = hashlib.sha256(replacement).hexdigest()[:24]
        (tiles / 'index.json').write_bytes(original.replace(old.encode(), key.encode()))
        self.assertIn(key, self.cli('build', result=1))
        self.assertEqual(self.release_urls(), previous)
        (tiles / (key + '.json.gz')).write_bytes(replacement)
        with (self.root / 'site/app.js').open('a') as script:
            script.write('\n// New release\n')
        rename, replace, unlink = Path.rename, Path.replace, Path.unlink

        def locked_rename(source, target):
            if source == self.dist:
                raise PermissionError(source)
            return rename(source, target)

        def locked_page(source, target):
            if target == self.entry:
                raise PermissionError(target)
            return replace(source, target)

        def locked_unlink(path, *args, **kwargs):
            if path == locked:
                raise PermissionError(path)
            return unlink(path, *args, **kwargs)

        with patch.object(Path, 'rename', locked_rename):
            with patch.object(Path, 'replace', locked_page):
                self.cli('build', result=1)
            self.assertEqual(self.release_urls(), previous)
            self.assertEqual((self.dist / 'basemap/tiles/index.json').read_bytes(), original)
            self.assertTrue(all(p.is_file() for p in obsolete))
            with patch.object(Path, 'unlink', locked_unlink):
                self.assertIn('retry cleanup', self.cli('build'))
            self.assertTrue(locked.exists())
            self.assertFalse(any(p.exists() for p in obsolete[1:]))
            self.assertFalse((self.dist / previous[1]).exists())
            self.assertFalse((self.dist / 'basemap/tiles' / (old + '.json.gz')).exists())
            self.assertEqual((self.dist / 'basemap/tiles' / (key + '.json.gz')).read_bytes(), replacement)
            self.cli('build')
            self.assertFalse(locked.exists())

    def test_demo_and_incremental_updates_prune_without_touching_production(self):
        settings = json.loads(self.config.read_bytes())
        settings['mode'] = 'development'
        self.config.write_text(json.dumps(settings), encoding='utf-8')
        self.cli('import', '--config', self.config)
        demo = self.local / 'demo-site'
        snapshot = demo / 'data/records.json'
        before = snapshot.read_bytes()
        obsolete = self.plant_obsolete(demo)
        self.cli('update-records', '--demo')
        self.assertFalse(any(path.exists() for path in obsolete))
        obsolete = self.plant_obsolete(demo)
        self.cli('build', '--demo')
        page = (demo / 'index.html').read_text(encoding='utf-8')
        self.assertNotIn('atlas-analytics', page)
        self.assertNotIn('rel="canonical"', page)
        self.assertNotIn('rel="describedby"', page)
        self.assertIn('<meta name="robots" content="noindex">', page)
        self.assertFalse(any(path.exists() for path in obsolete))
        self.assertEqual(snapshot.read_bytes(), before)
        self.assertTrue(list((demo / 'data/media').glob('*.webp')))
        self.assertFalse(self.dist.exists())

    def test_import_updates_records_with_the_already_packaged_map(self):
        self.cli('import', '--config', self.config)
        first_records, first_app = self.release_urls()
        tile = self.dist / 'basemap/relief/0/0/0.webp'
        first_tile = tile.stat()
        css = self.root / 'site/atlas.css'
        with css.open('a', encoding='utf-8') as file:
            file.write('\n/* Upcoming interface change */\n')
        types = self.root / 'inputs/types.csv'
        csv = types.read_text(encoding='utf-8')
        self.assertIn('00019-B', csv)
        types.write_text(csv.replace('00019-B', '00019-C'), encoding='utf-8')

        self.cli('import', '--config', self.config)
        next_records, next_app = self.release_urls()
        self.assertNotEqual(next_records, first_records)
        self.assertFalse((self.dist / first_records).parent.exists())
        self.assertEqual(next_app, first_app)
        self.assertEqual(tile.stat().st_mtime_ns, first_tile.st_mtime_ns)
        self.assertIn(b'00019-C', self.records.read_bytes())
        self.assertIn(b'no-cache', (self.dist / '.htaccess').read_bytes())
        self.assertIn(b'max-age=31536000, immutable', (self.dist / '_cache/.htaccess').read_bytes())
        entry_time = self.entry.stat().st_mtime_ns
        self.cli('import', '--config', self.config)
        self.assertEqual(self.release_urls(), (next_records, next_app))
        self.assertEqual(self.entry.stat().st_mtime_ns, entry_time)

        self.cli('build')
        built_records, built_app = self.release_urls()
        self.assertEqual(built_records, next_records)
        self.assertNotEqual(built_app, next_app)
        rebuilt_tile = tile.stat()
        self.assertEqual(rebuilt_tile.st_size, first_tile.st_size)
        self.assertEqual(rebuilt_tile.st_mtime_ns, first_tile.st_mtime_ns)

    def test_static_assets_and_record_images_stay_outside_versioned_folders(self):
        self.cli('import', '--config', self.config)
        records, app = self.release_urls()
        page = self.entry.read_text(encoding='utf-8')
        for name in ('vendor/fonts.css', 'vendor/maplibre-gl.css', 'vendor/maplibre-gl.js', 'art/atlas-icon.svg'):
            self.assertIn(f'"./{name}"', page)
        self.assertIn('src="./art/atlas-icon.svg"', page)
        self.assertFalse((self.dist / 'atlas-icon.svg').exists())
        for name in ('basemap/style.js', 'vendor/maplibre-gl-worker.js', 'art/wikipedia-w.svg', 'art/atlas-icon.svg'):
            self.assertTrue((self.dist / name).is_file(), name)
        self.assertTrue(list((self.dist / 'data/media').glob('*.webp')))
        app_dir = (self.dist / app).parent
        supplements = {'paleontology-notes.json.gz', 'paleobotany-notes.json.gz'}
        self.assertEqual({file.name for file in app_dir.iterdir() if file.suffix not in {'.css', '.js'}}, supplements)
        self.assertEqual(list((self.dist / records).parent.iterdir()), [self.dist / records])

        world = Path('basemap/world.geojson')
        with (self.root / 'site' / world).open('ab') as file:
            file.write(b'\n')

        rename = Path.rename

        def rename_unlocked(source, destination):
            if source == self.dist:
                raise PermissionError(source)
            return rename(source, destination)

        with patch.object(Path, 'rename', rename_unlocked):
            self.cli('build')
        self.assertEqual(self.release_urls(), (records, app))
        self.assertEqual((self.dist / world).read_bytes(), (self.root / 'site' / world).read_bytes())

    def test_reviewed_snapshot_and_packaged_edits(self):
        self.cli('import', '--config', self.config, '--review-only')
        candidate, = self.local.glob('imports/snapshot-*/data/records.json')
        self.assertFalse(self.entry.exists())
        self.cli('update-records', candidate)
        first_records, app = self.release_urls()

        script = self.root / 'edit.py'
        script.write_text(
            "from pathlib import Path\nimport sys\n"
            "path = Path(sys.argv[1])\n"
            "path.write_bytes(path.read_bytes().replace(b'00019-B', b'00019-C'))\n",
            encoding='utf-8')
        self.cli('update-records', '--edit', sys.executable, script)
        edited_records, edited_app = self.release_urls()
        self.assertNotEqual(edited_records, first_records)
        self.assertEqual(edited_app, app)

        self.records.write_bytes(self.records.read_bytes().replace(b'00019-C', b'00019-D'))
        self.cli('update-records')
        direct_records, direct_app = self.release_urls()
        self.assertNotEqual(direct_records, edited_records)
        self.assertEqual(direct_app, app)
        self.cli('build')
        self.assertEqual(self.release_urls(), (direct_records, app))

    def test_failed_update_leaves_package_available(self):
        self.cli('import', '--config', self.config)
        urls = self.release_urls()
        candidate = self.root / 'records.json'
        snapshot = json.loads(self.records.read_bytes())
        snapshot['layers']['types']['records'][0]['images'] = ['data/media/missing.webp']
        candidate.write_text(json.dumps(snapshot), encoding='utf-8')
        self.assertIn('missing.webp', self.cli('update-records', candidate, result=1))
        self.assertEqual(self.release_urls(), urls)
        snapshot = json.loads(self.records.read_bytes())
        snapshot['herps']['groups']['syntypes-paratypes']['count'] += 1
        candidate.write_text(json.dumps(snapshot), encoding='utf-8')
        self.assertIn('Inconsistent herps', self.cli('update-records', candidate, result=1))
        del snapshot['herps']
        candidate.write_text(json.dumps(snapshot), encoding='utf-8')
        self.assertIn('Missing herps', self.cli('update-records', candidate, result=1))
        self.assertEqual(self.release_urls(), urls)

    def test_records_update_upgrades_a_mapped_only_reader(self):
        self.cli('import', '--config', self.config)
        records, old_app = self.release_urls()
        marker = b'<meta name="atlas-record-format" content="2">'
        self.entry.write_bytes(self.entry.read_bytes().replace(marker, b''))
        with (self.root / 'site/app.js').open('a', encoding='utf-8') as script:
            script.write('\n/* Updated reader */\n')
        self.cli('update-records')
        new_records, new_app = self.release_urls()
        self.assertEqual(new_records, records)
        self.assertNotEqual(new_app, old_app)
        self.assertIn(marker, self.entry.read_bytes())

    def test_herps_only_refresh_preserves_packaged_birds_and_checks_chunks(self):
        self.cli('import', '--config', self.config)
        snapshot = json.loads(self.records.read_bytes())
        snapshot['layers']['eggs']['records'][0]['method'] = 'Reviewed location'
        candidate = self.root / 'reviewed.json'
        candidate.write_text(json.dumps(snapshot), encoding='utf-8')
        self.cli('update-records', candidate)
        (self.root / 'inputs/eggs.csv').unlink()
        self.cli('import', '--only-herps', '--config', self.config)
        fresh = json.loads(self.records.read_bytes())
        self.assertEqual(fresh['layers'], snapshot['layers'])
        self.assertEqual(fresh['herps'], snapshot['herps'])
        self.assertEqual(fresh['mammals'], snapshot['mammals'])
        for slug in ('paleontology', 'paleobotany', 'mollusks', 'botany'):
            self.assertEqual(fresh[slug], snapshot[slug])
        group = fresh['herps']['groups']['syntypes-paratypes']
        self.assertEqual((group['name'], group['count'], group['mapped']), ('Syntypes/Paratypes', 2, 1))
        self.assertEqual(fresh['herps']['groups']['types']['name'], 'Holotypes')
        self.assertEqual(fresh['herps']['formerGroups'], {'shell': ['00123'], 'dry': ['Herp00456']})
        file = self.dist / 'data/herps' / group['files'][0]
        self.assertTrue(file.is_file())
        urls = self.release_urls()
        group['files'] = ['0' * 24 + '.json.gz']
        candidate.write_text(json.dumps(fresh), encoding='utf-8')
        self.cli('update-records', candidate, result=1)
        self.assertEqual(self.release_urls(), urls)

    def test_independent_gbif_and_bird_imports_reuse_reviewed_chunks(self):
        settings = json.loads(self.config.read_bytes())
        settings['ornis'] = {'file': 'ornis.csv'}
        self.config.write_text(json.dumps(settings), encoding='utf-8')
        with (self.config.parent / 'ornis.csv').open('w', newline='', encoding='utf-8') as stream:
            writer = csv.DictWriter(stream, sorted(REQUIRED))
            writer.writeheader()
            writer.writerow(dict(catalogNumber='P002', CatalogNumberText='P', scientificName='Example bird',
                                 preparations='Study skin', decimalLatitude='10', decimalLongitude='20'))
        self.cli('import', '--config', self.config)
        snapshot = json.loads(self.records.read_bytes())
        self.assertIn(atlas.CHUNK_META, self.entry.read_text(encoding='utf-8'))
        self.assertIn(b'^[0-9a-f]{24}', (self.dist / '.htaccess').read_bytes())
        # Simulate a deployed two-collection reader and an archived Herps source.
        self.entry.write_bytes(self.entry.read_bytes().replace(b'birds herps mammals', b'birds herps'))
        (self.config.parent / 'herps.tsv').unlink()
        (self.config.parent / 'mammals.csv').write_bytes(
            (self.config.parent / 'mammals.csv').read_bytes().replace(b'Fran Field', b'Fran Corrected'))
        self.cli('import', '--only-mammals', '--config', self.config)
        refreshed = json.loads(self.records.read_bytes())
        self.assertIn(atlas.CHUNK_META, self.entry.read_text(encoding='utf-8'))
        for key in ('birds', 'herps', 'layers', 'paleontology', 'paleobotany', 'mollusks', 'botany'):
            self.assertEqual(refreshed[key], snapshot[key])
        self.assertNotEqual(refreshed['mammals'], snapshot['mammals'])
        (self.config.parent / 'mammals.csv').unlink()
        self.cli('import', '--only-birds', '--config', self.config)
        self.cli('build')
        self.assertEqual(json.loads(self.records.read_bytes())['mammals'], refreshed['mammals'])
        for slug in ('paleontology', 'paleobotany', 'mollusks', 'botany'):
            self.cli('import', '--only-' + slug, '--config', self.config)
            current = json.loads(self.records.read_bytes())
            self.assertEqual(current, refreshed)
            for group in current[slug]['groups'].values():
                for chunk in group['files']:
                    self.assertTrue(atlas.CHUNK_PATH.fullmatch(f'/data/{slug}/{chunk}'))
                    self.assertTrue((self.dist / 'data' / slug / chunk).is_file())
            (self.config.parent / (slug + '.csv')).unlink()
        name, = refreshed['mammals']['groups']['skin']['files']
        self.assertTrue(atlas.CHUNK_PATH.fullmatch('/data/mammals/' + name))
        self.assertFalse(atlas.CHUNK_PATH.fullmatch('/data/mammals/unversioned.json.gz'))
        file = self.dist / 'data/mammals' / name
        self.assertTrue(file.is_file())
        urls = self.release_urls()
        # A corrupt candidate must not replace a working package.
        candidate = self.root / 'records.json'
        candidate.write_bytes(self.records.read_bytes())
        (self.root / 'mammals').mkdir()
        (self.root / 'mammals' / name).write_bytes(b'corrupt')
        self.assertIn('do not match', self.cli('update-records', candidate, result=1))
        self.assertEqual(self.release_urls(), urls)
