"""Import, build and preview the static Museum Atlas. Run 'py atlas.py --help'."""

import argparse
import filecmp
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import uuid
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from importer.catalogue import GBIF_IMPORTERS, ROOT, import_config
from importer.fossils import stage_notes


LOCAL = ROOT / '.local'
BASE = '/birds/atlas/'
IMMUTABLE_CACHE = 'public, max-age=31536000, immutable'
CHUNK_COLLECTIONS = ('birds', *GBIF_IMPORTERS)
COLLECTION_ROUTES = frozenset((*CHUNK_COLLECTIONS, 'paleo', 'all'))
CHUNK_PATH = re.compile(r'/data/(?:' + '|'.join(CHUNK_COLLECTIONS) + r')/[0-9a-f]{24}\.json\.gz')
TILE_PATH = re.compile(r'/basemap/tiles/[0-9a-f]{24}\.json\.gz')
CHUNK_META = '<meta name="atlas-chunks" content="' + ' '.join(CHUNK_COLLECTIONS) + '">'
RECORDS_URL = re.compile(rb'(<meta name="atlas-records" content="\./_cache/)(records-[0-9a-f]{24})/records\.json">')
UNVERSIONED_RECORDS_URL = b'<meta name="atlas-records" content="./data/records.json">'


@contextmanager
def release_lock():
    LOCAL.mkdir(exist_ok=True)
    with (LOCAL / 'release.lock').open('a+b') as lock:
        try:
            if os.name == 'nt':
                import msvcrt
                lock.seek(0)
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise ValueError('Another atlas update is in progress. Try again when it finishes.') from error
        yield


def run_import(config, review_only=False, only=None):
    imports = LOCAL / 'imports'
    imports.mkdir(parents=True, exist_ok=True)
    run = Path(tempfile.mkdtemp(prefix='snapshot-', dir=imports))
    try:
        base = None
        if only:
            demo = json.loads(config.read_bytes())['mode'] == 'development'
            base = output_dir(demo) / 'data/records.json'
        mode, summary = import_config(config.resolve(), run, base_snapshot=base, only=only)
    except Exception:
        shutil.rmtree(run)
        raise
    for name, layer in summary.items():
        print(f"{name.title():7} {layer['mapped']:>6,} mapped, {layer['unmapped']:,} without coordinates / {layer['rows']:,} input rows")
    print(f'Local row report: {run / "report.csv"}\nImport summary:   {run / "summary.json"}')
    records = run / 'data' / 'records.json'
    if review_only:
        print(f'Records for review: {records}')
    else:
        update_records(mode == 'development', records)


def output_dir(demo):
    return LOCAL / 'demo-site' if demo else ROOT / 'dist'


def version_directory(directory):
    digest = hashlib.sha256()
    for file in sorted(directory.rglob('*')):
        if file.is_file():
            digest.update(file.relative_to(directory).as_posix().encode('utf-8') + bytes(1))
            with file.open('rb') as source:
                digest.update(hashlib.file_digest(source, 'sha256').digest())
    return digest.hexdigest()[:24]


def stage_records(records, data, mode, existing_media):
    contents = records.read_bytes()
    snapshot = json.loads(contents)
    if not isinstance(snapshot, dict) or snapshot.get('mode') != mode:
        raise ValueError(f'expected a {mode} snapshot')
    data.mkdir()
    (data / 'records.json').write_bytes(contents)
    for collection in CHUNK_COLLECTIONS:
        for group in snapshot.get(collection, {}).get('groups', {}).values():
            for name in group['files']:
                if not re.fullmatch(r'[0-9a-f]{24}\.json\.gz', name):
                    raise ValueError(f'Invalid {collection} data filename: {name}')
                source = records.parent / collection / name
                if not source.is_file():
                    source = existing_media.parent / collection / name
                with source.open('rb') as stream:
                    if hashlib.file_digest(stream, 'sha256').hexdigest()[:24] != name[:24]:
                        raise ValueError(f'{collection} data do not match their filename: {name}')
                (data / collection).mkdir(exist_ok=True)
                shutil.copy2(source, data / collection / name)
    images = set(snapshot.get('birds', {}).get('media', []))
    for layer in snapshot['layers'].values():
        for record in layer['records']:
            images.update(record.get('images', []))
    for image in images:
        rel = Path(image)
        if rel.parent.as_posix() != 'data/media' or rel.name in ('.', '..'):
            raise ValueError(f'invalid image path: {image}')
        source = records.parent / 'media' / rel.name
        if not source.is_file():
            source = existing_media / rel.name
        if not source.is_file():
            raise FileNotFoundError(f'Missing record image: {image}')
        (data / 'media').mkdir(exist_ok=True)
        shutil.copy2(source, data / 'media' / rel.name)


def stage_versioned_records(records, cache):
    version = cache / 'records'
    version.mkdir()
    shutil.copyfile(records, version / 'records.json')
    return version.rename(cache / f'records-{version_directory(version)}')


def update_records(demo, records=None):
    mode = 'development' if demo else 'production'
    target = output_dir(demo)
    records = records or target / 'data' / 'records.json'
    entry = target / 'index.html'
    if not entry.exists():
        build(demo, records=records)
        return

    page = entry.read_bytes()
    # Upgrade readers that require a map position or lack a collection loader.
    if b'name="atlas-record-format" content="2"' not in page or CHUNK_META.encode() not in page:
        build(demo, records=records)
        return
    reference = RECORDS_URL.search(page)
    if reference is None:
        if UNVERSIONED_RECORDS_URL in page:
            build(demo, records=records)
            return
        raise ValueError(f'Cannot find a versioned records URL in {entry}. Run atlas.py build to repair the package.')

    if not (target / 'vendor/maplibre-gl.js').is_file():
        # Older builds load assets and record images from versioned directories.
        build(demo, records=records)
        return

    cache = target / '_cache'
    if not (target / '.htaccess').is_file() or not (cache / '.htaccess').is_file():
        raise ValueError(f'Missing cache configuration in {target}. Run atlas.py build to repair the package.')
    LOCAL.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='records-', dir=LOCAL) as scratch:
        staging = Path(scratch)
        data = staging / 'data'
        stage_records(records, data, mode, target / 'data' / 'media')
        staged_version = stage_versioned_records(data / 'records.json', staging)
        version = staged_version.name
        cached_data = cache / version
        changed = not cached_data.exists()
        if changed:
            staged_version.rename(cached_data)
        elif version_directory(cached_data) != version.removeprefix('records-'):
            raise ValueError(f'Cached records do not match their version in {cached_data}. Run atlas.py build to repair the package.')

        for file in sorted(data.rglob('*')):
            if file.is_file():
                destination = target / 'data' / file.relative_to(data)
                if not destination.is_file() or not filecmp.cmp(file, destination, shallow=False):
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    file.replace(destination)
                    changed = True

        version_bytes = version.encode('ascii')
        if version_bytes != reference[2]:
            # Switch the entry page after both copies of the records are installed.
            updated = staging / 'index.html'
            updated.write_bytes(page[:reference.start(2)] + version_bytes + page[reference.end(2):])
            updated.replace(entry)
            changed = True
            previous = cache / reference[2].decode('ascii')
            # Keep dist focused on the current release. An older folder held open
            # by a local process can stay until the next full build.
            if previous.is_dir() and previous.resolve() == target.resolve() / '_cache' / previous.name:
                try:
                    previous.rename(staging / 'previous-records')
                except PermissionError:
                    pass
    if changed:
        print(f'Packaged {mode} records in {cached_data}')
    else:
        print(f'{mode.title()} records already packaged as {version}')


def edit_records(demo, editor):
    records = output_dir(demo) / 'data' / 'records.json'
    # Resolve Windows launchers such as code.cmd as well as native executables.
    launcher = shutil.which(editor[0])
    if launcher is None:
        raise ValueError(f'Editor command not found: {editor[0]}')
    with tempfile.TemporaryDirectory(prefix='edit-records-', dir=LOCAL) as scratch:
        draft = Path(scratch) / 'records.json'
        shutil.copyfile(records, draft)
        subprocess.run([launcher, *editor[1:], str(draft)], check=True)
        update_records(demo, draft)


def replace_locked_build(staging, target):
    # Some Windows processes hold the dist directory open. Install the files
    # individually and replace the page last so it only references complete files.
    staged_cache = staging / '_cache'
    cache = target / '_cache'
    cache.mkdir(exist_ok=True)
    for version in staged_cache.iterdir():
        if version.is_dir():
            destination = cache / version.name
            if not destination.exists():
                version.rename(destination)
            elif version_directory(destination) != version.name.rsplit('-', 1)[1]:
                raise ValueError(f'Cannot replace {destination} while {target} is open. Close it and retry the build.')
    (staged_cache / '.htaccess').replace(cache / '.htaccess')
    entry = staging / 'index.html'
    for file in staging.rglob('*'):
        if not file.is_file() or file == entry or file.is_relative_to(staged_cache):
            continue
        destination = target / file.relative_to(staging)
        if not destination.is_file() or not filecmp.cmp(file, destination, shallow=False):
            destination.parent.mkdir(parents=True, exist_ok=True)
            file.replace(destination)
    entry.replace(target / 'index.html')


def stage_reader_catalogues(assets, target):
    """Package exact public reader identifiers so Atlas cards work without a cross-site lookup."""
    website = ROOT.parent / 'ericlaslo-website'
    catalogues = {}
    previous_page = target / 'index.html'
    if previous_page.is_file():
        ref = re.search(r'<meta name="atlas-reader-catalogues" content="\./(_cache/site-[0-9a-f]{24}/reader-catalogues\.json\.gz)">',
                        previous_page.read_text(encoding='utf-8'))
        if ref and (target / ref[1]).is_file():
            catalogues = json.loads(gzip.decompress((target / ref[1]).read_bytes()))
    eggs = website / 'local/egg-site/egg-reader/catalogue.json'
    if eggs.is_file():
        places = json.loads(eggs.read_bytes())['locations']
        catalogues['eggs'] = sorted({key for place in places for key in place['keys'] if re.fullmatch(r'E[0-9]+', key)})
    mounts = website / 'dist/taxidermy/catalogue.json'
    if mounts.is_file():
        catalogues['taxidermy'] = sorted({record['id'] for record in json.loads(mounts.read_bytes())['records']})
    if catalogues:
        content = json.dumps(catalogues, separators=(',', ':')).encode()
        (assets / 'reader-catalogues.json.gz').write_bytes(gzip.compress(content, mtime=0))
    return bool(catalogues)


def build(demo, *, records=None):
    mode = 'development' if demo else 'production'
    target = output_dir(demo)
    records = records or target / 'data' / 'records.json'
    if not records.is_file():
        raise ValueError('Import this snapshot before its first build.')
    LOCAL.mkdir(exist_ok=True)
    # Stage the whole build on the same volume. Never mix old data or images into it.
    with tempfile.TemporaryDirectory(prefix='build-', dir=LOCAL) as scratch:
        staging = Path(scratch) / 'site'
        cache = staging / '_cache'
        assets = cache / 'site'
        assets.mkdir(parents=True)
        stage_records(records, staging / 'data', mode, target / 'data' / 'media')
        for name in ('atlas.css', 'app.js', 'collections.js', 'chunks.js', 'record-map.js', 'search.js'):
            shutil.copyfile(ROOT / 'site' / name, assets / name)
        has_readers = not demo and stage_reader_catalogues(assets, target)
        if not demo:
            stage_notes(assets)
        for name in ('vendor', 'basemap'):
            shutil.copytree(ROOT / 'site' / name, staging / name)
        (staging / 'art').mkdir()
        for name in ('atlas-icon.svg', 'bird.webp', 'bird-projects.svg', 'wikipedia-w.svg', 'google-maps-pin.svg', 'NOTICE.txt'):
            shutil.copy2(ROOT / 'site/art' / name, staging / 'art' / name)
        asset_version = f'site-{version_directory(assets)}'
        record_version = stage_versioned_records(staging / 'data/records.json', cache).name
        page = (ROOT / 'site' / 'index.html').read_text(encoding='utf-8')
        page = re.sub(r'<meta name="atlas-chunks" content="[^"]*">', CHUNK_META, page)
        if has_readers:
            page = page.replace('</head>', f'  <meta name="atlas-reader-catalogues" content="./_cache/{asset_version}/reader-catalogues.json.gz">\n</head>')

        def version_asset(match):
            attribute, filename = match.groups()
            if not (assets / filename).is_file():
                return match[0]
            return f'{attribute}="./_cache/{asset_version}/{filename}"'

        page = re.sub(r'\b(src|href)="\./([^"?]+)(?:\?[^"]*)?"', version_asset, page)
        page = page.replace('content="./data/records.json"', f'content="./_cache/{record_version}/records.json"')
        assets.rename(cache / asset_version)
        (staging / 'index.html').write_text(page, encoding='utf-8', newline='\n')
        shutil.copyfile(ROOT / 'site' / '.htaccess', staging / '.htaccess')
        (cache / '.htaccess').write_text(
            f'<IfModule mod_headers.c>\n    Header set Cache-Control "{IMMUTABLE_CACHE}"\n</IfModule>\n',
            encoding='ascii', newline='\n')
        if target.is_dir() and version_directory(staging) == version_directory(target):
            print(f'{mode.title()} site already built in {target}')
            return
        backup = LOCAL / ('previous-build-' + uuid.uuid4().hex)
        try:
            if target.exists():
                target.rename(backup)
        except PermissionError:
            replace_locked_build(staging, target)
        else:
            try:
                staging.rename(target)
            except OSError:
                if backup.exists() and not target.exists():
                    backup.rename(target)
                raise
            if backup.exists():
                shutil.rmtree(backup)
    print(f'Built {mode} site in {target}')


class AtlasHandler(SimpleHTTPRequestHandler):
    def send_response(self, code, message=None):
        super().send_response(code, message)
        if code in (200, 304):
            path = urlsplit(self.path).path
            immutable = path.startswith('/_cache/') or CHUNK_PATH.fullmatch(path) or TILE_PATH.fullmatch(path)
            policy = IMMUTABLE_CACHE if immutable else 'no-cache'
            self.send_header('Cache-Control', policy)

    def send_head(self):
        request = urlsplit(self.path)
        path = request.path
        base = next((prefix for prefix in (BASE, '/atlas/') if path.startswith(prefix) or path == prefix[:-1]), None)
        route = path[len(base):] if base else ''
        redirect = BASE if path == '/' else None
        if base and path == base[:-1]:
            redirect = base
        elif route.endswith('/') and route[:-1] in COLLECTION_ROUTES:
            redirect = path[:-1]
        if redirect:
            self.send_response(302)
            self.send_header('Location', redirect + (f'?{request.query}' if request.query else ''))
            self.end_headers()
            return None
        if not base:
            self.send_error(404)
            return None
        self.path = '/index.html' if route in COLLECTION_ROUTES else self.path[len(base) - 1:]
        return super().send_head()

    def list_directory(self, path):
        self.send_error(403)
        return None


class AtlasPreviewServer(ThreadingHTTPServer):
    # Tile and catalogue requests can arrive together when the map changes view.
    request_queue_size = 64


def preview(demo, port):
    root = output_dir(demo)
    if not (root / 'index.html').is_file():
        raise ValueError('Build this site before previewing it.')
    server = AtlasPreviewServer(('127.0.0.1', port), partial(AtlasHandler, directory=str(root)))
    print(f'Preview: http://127.0.0.1:{server.server_port}{BASE}  (Ctrl+C to stop)', flush=True)
    with server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    importer = commands.add_parser('import', help='import local catalogues and package their records')
    importer.add_argument('--config', type=Path, default=ROOT / 'atlas.config.json')
    importer.add_argument('--review-only', action='store_true', help='write a candidate snapshot and reports without packaging')
    partial_import = importer.add_mutually_exclusive_group()
    for collection in CHUNK_COLLECTIONS:
        partial_import.add_argument('--only-' + collection, action='store_const', const=collection, dest='only',
                                    help=f'refresh {collection.title()} and preserve all other packaged collections')
    updater = commands.add_parser('update-records', help='package a ready snapshot with the existing map release')
    updater.add_argument('snapshot', type=Path, nargs='?', help='path to the edited records.json, defaulting to the packaged copy')
    updater.add_argument('--demo', action='store_true')
    updater.add_argument('--edit', nargs=argparse.REMAINDER, metavar='EDITOR',
                         help='edit a staged copy using an editor command that waits for the file to close')
    builder = commands.add_parser('build', help='package site/ with the current production or development catalogue')
    builder.add_argument('--demo', action='store_true')
    # Keep accepting the website publisher's existing invocation during its cutover.
    builder.add_argument('--packaged', action='store_true', help=argparse.SUPPRESS)
    viewer = commands.add_parser('preview', help='serve only the built atlas at /birds/atlas/')
    viewer.add_argument('--demo', action='store_true')
    viewer.add_argument('--port', type=int, default=8765)
    args = parser.parse_args()
    if args.command == 'update-records' and args.edit is not None and (not args.edit or args.snapshot):
        updater.error('--edit requires an editor command and takes the place of a snapshot path')
    try:
        if args.command == 'preview':
            preview(args.demo, args.port)
        else:
            with release_lock():
                if args.command == 'import':
                    run_import(args.config, args.review_only, args.only)
                elif args.command == 'build':
                    build(args.demo)
                elif args.edit:
                    edit_records(args.demo, args.edit)
                else:
                    update_records(args.demo, args.snapshot)
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        print(f'Atlas: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
