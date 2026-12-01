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


class CatalogueRelease(unittest.TestCase):
    def setUp(self):
        source = atlas.ROOT
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        shutil.copytree(source / 'site', self.root / 'site')
        shutil.copytree(source / 'fixtures', self.root / 'inputs')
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

    def release_urls(self):
        page = self.entry.read_text(encoding='utf-8')
        records = re.search(r'name="atlas-records" content="\./(_cache/records-[0-9a-f]{24}/records\.json)"', page)[1]
        app = re.search(r'src="\./(_cache/site-[0-9a-f]{24}/app\.js)"', page)[1]
        self.assertEqual(self.records.read_bytes(), (self.dist / records).read_bytes())
        self.assertTrue((self.dist / app).is_file())
        return records, app

    def test_import_updates_records_with_the_already_packaged_map(self):
        self.cli('import', '--config', self.config)
        first_records, first_app = self.release_urls()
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
        self.assertEqual(next_app, first_app)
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
