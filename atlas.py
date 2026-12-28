"""Import, build and preview the static Museum Atlas. Run 'py atlas.py --help'."""

import argparse
import base64
import gzip
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import uuid
import zlib
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from importer.catalogue import GBIF_IMPORTERS, ROOT, import_config
from importer.fossils import stage_notes
from importer.reviews import REVIEWS, stage_reviews
from importer import paleontology


LOCAL = ROOT / '.local'
BASE = '/birds/atlas/'
IMMUTABLE_CACHE = 'public, max-age=31536000, immutable'
CHUNK_COLLECTIONS = ('birds', *GBIF_IMPORTERS)
COLLECTION_ROUTES = frozenset((*CHUNK_COLLECTIONS, 'paleo', 'all'))
REVIEW_ROUTES = {f'/{route}/' for route, _ in REVIEWS.values()}
CHUNK_PATH = re.compile(r'/data/(?:' + '|'.join(CHUNK_COLLECTIONS) + r')/[0-9a-f]{24}\.json\.gz')
PRECISE_PATH = re.compile(r'/data/paleontology/precise-[0-9a-f]{24}\.json\.gz')
BLOCK_PRECISE = b'RewriteRule ^data/paleontology/precise- - [F,NC,L]'
TILE_PATH = re.compile(r'/basemap/tiles/[0-9a-f]{24}\.json\.gz')
CHUNK_META = '<meta name="atlas-chunks" content="' + ' '.join(CHUNK_COLLECTIONS) + '">'
RECORDS_URL = re.compile(rb'(<meta name="atlas-records" content="\./_cache/)(records-[0-9a-f]{24})/records\.json">')
UNVERSIONED_RECORDS_URL = b'<meta name="atlas-records" content="./data/records.json">'
INTERFACE = ('atlas.css', 'app.js', 'collections.js', 'chunks.js', 'record-map.js', 'search.js')
ART = ('atlas-icon.svg', 'bird.webp', 'bird-projects.svg', 'wikipedia-w.svg', 'google-maps-pin.svg', 'NOTICE.txt')
VENDOR = ('fonts.css', 'maplibre-gl.js', 'maplibre-gl-worker.js', 'maplibre-gl.css',
          'MapLibre-LICENSE.txt', 'SOURCES.txt', 'fonts/DM-Sans-OFL.txt', 'fonts/Spectral-OFL.txt')


def check_tree(root):
    """Never follow a link or Windows junction when installing or pruning a release."""
    def check(path):
        info = path.lstat()
        if (not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode)) or
                getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            raise ValueError(f'Unexpected link or special file in Atlas package: {path}')
    if os.path.lexists(root):
        check(root)
        for parent, folders, files in os.walk(root, onerror=raise_walk_error):
            for name in folders + files:
                check(Path(parent) / name)


def raise_walk_error(error):
    raise error


def static_files(root):
    """Select the published basemap from its index, including empty ocean cells."""
    names = {f'art/{name}' for name in ART} | {f'vendor/{name}' for name in VENDOR}
    css = (root / 'vendor/fonts.css').read_text(encoding='utf-8')
    fonts = re.findall(r'url\(\./fonts/([\w-]+\.woff2)\)', css)
    if not fonts or len(fonts) != css.count('url('):
        raise ValueError('Invalid local font URLs in vendor/fonts.css')
    names.update('vendor/fonts/' + font for font in fonts)
    names.update('basemap/' + name for name in ('style.js', 'world.geojson', 'labels.geojson', 'SOURCES.txt', 'tiles/index.json'))
    names.update(f'basemap/relief/{z}/{x}/{y}.webp'
                 for z in range(6) for x in range(1 << z) for y in range(1 << z))
    index = json.loads((root / 'basemap/tiles/index.json').read_bytes())
    levels = index['levels']
    if (index['span'] != 4 or set(levels) != set('34567') or
            b'ocean' not in base64.b64decode(index['water'], validate=True)):
        raise ValueError('Invalid basemap tile index')
    for zoom, groups in levels.items():
        if not isinstance(groups, list) or len(groups) != 4 ** int(zoom) // 16 or not any(groups):
            raise ValueError(f'Incomplete basemap tile level {zoom}')
        for key in set(groups) - {''}:
            if not re.fullmatch('[0-9a-f]{24}', key):
                raise ValueError(f'Invalid basemap tile key: {key}')
            name = f'basemap/tiles/{key}.json.gz'
            if hashlib.sha256((root / name).read_bytes()).hexdigest()[:24] != key:
                raise ValueError(f'Basemap data do not match {name}')
            names.add(name)
    for name in names:
        if not (root / name).is_file() or not (root / name).stat().st_size:
            raise ValueError(f'Missing or empty Atlas asset: {name}')
    return names


def same_contents(first, second):
    if not second.is_file():
        return False
    return first.samefile(second) or (first.stat().st_size == second.stat().st_size and
                                     first.read_bytes() == second.read_bytes())


def stage_file(source, destination, previous):
    """Only link to the previous output, never to editable sources or import snapshots."""
    destination.parent.mkdir(parents=True, exist_ok=True)
    if same_contents(source, previous):
        try:
            destination.hardlink_to(previous)
            return
        except OSError:  # e.g. a volume without hard links
            source = previous
    shutil.copy2(source, destination)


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
        if layer.get('sharedNumberRows'):
            print(f"Retained {layer['sharedNumberRows']:,} rows sharing catalogue numbers. See the row report for GBIF IDs.")
        if 'preciseMapped' in layer:
            print(f"Separate precise edition: {layer['preciseMapped']:,} mapped")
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


def stage_records(records, data, mode, existing_media, *, incremental=False, precise_dir=None):
    contents = records.read_bytes()
    snapshot = json.loads(contents)
    if not isinstance(snapshot, dict) or snapshot.get('mode') != mode:
        raise ValueError(f'expected a {mode} snapshot')
    if not snapshot.get('layers') or any(isinstance(v, dict) and 'groups' in v and k not in CHUNK_COLLECTIONS
                                         for k, v in snapshot.items()):
        raise ValueError('Missing layers or unsupported catalogue collection')
    fossil = snapshot.get('paleontology', {})
    if precise_dir is None and (fossil.get('locationMode', 'encumbered') != 'encumbered'
                                or set(paleontology.AUDIT_LABELS).intersection(fossil.get('labels', []))):
        raise ValueError('Research data cannot go into dist. Import Paleontology to build separate editions.')
    data.mkdir()
    (data / 'records.json').write_bytes(contents)
    previous = existing_media.parent
    reusable = {}
    # An incomplete replacement could otherwise discard a collection whose
    # only local chunks are in dist/. Use the active version, even for direct edits.
    page = previous.parent / 'index.html'
    if page.is_file() and (ref := RECORDS_URL.search(page.read_bytes())):
        active = previous.parent / '_cache' / ref[2].decode() / 'records.json'
        if active.is_file() and version_directory(active.parent) == active.parent.name[8:]:
            old = json.loads(active.read_bytes())
            for collection in CHUNK_COLLECTIONS:
                if old.get(collection, {}).get('groups') and not snapshot.get(collection, {}).get('groups'):
                    raise ValueError(f'Missing {collection} in replacement catalogue')
            if incremental and old.get('birds', {}).get('media') == snapshot.get('birds', {}).get('media'):
                reusable = old
    images = set(snapshot.get('birds', {}).get('media', []))
    for collection in CHUNK_COLLECTIONS:
        seen = set()
        private = collection == 'paleontology' and precise_dir is not None
        for key, group in snapshot.get(collection, {}).get('groups', {}).items():
            if (not isinstance(group['files'], list) or not 0 <= group['mapped'] <= group['count']
                    or bool(group['files']) != bool(group['count'])):
                raise ValueError(f'Inconsistent {collection} data group')
            total = count = mapped = 0
            unchanged = reusable.get(collection, {}).get('groups', {}).get(key) == group
            for name in group['files']:
                prefix = 'precise-' if private else ''
                if not re.fullmatch(prefix + r'[0-9a-f]{24}\.json\.gz', name) or name in seen:
                    raise ValueError(f'Invalid {collection} data filename: {name}')
                seen.add(name)
                source = (precise_dir if private else records.parent) / collection / name
                if not private and not source.is_file():
                    source = previous / collection / name
                raw = source.read_bytes()
                if hashlib.sha256(raw).hexdigest()[:24] != name.removeprefix(prefix)[:24]:
                    raise ValueError(f'{collection} data do not match their filename: {name}')
                total += len(raw)
                stage_file(source, data / collection / name, previous / collection / name)
                if unchanged:  # Identical manifest group and verified chunk hashes.
                    count, mapped = group['count'], group['mapped']
                    continue
                _, rows, *_ = json.loads(gzip.decompress(raw))
                if not rows or not isinstance(rows, list):
                    raise ValueError(f'Invalid {collection} chunk: {name}')
                count += len(rows)
                for row in rows:
                    if len(row) < 6 or not row[0]:
                        raise ValueError(f'Incomplete record in {name}')
                    mapped += type(row[1]) in (int, float) and type(row[2]) in (int, float)
                    if isinstance(row[3], dict) and not images.issuperset(row[3].get('images', [])):
                        raise ValueError(f'Missing catalogue image reference in {name}')
            if (count, mapped, total) != (group['count'], group['mapped'], group.get('downloadBytes', total)):
                raise ValueError(f'Inconsistent {collection} counts or download size')
    for layer in snapshot['layers'].values():
        for record in layer['records']:
            images.update(record.get('images', []))
    for image in images:
        rel = Path(image)
        if not re.fullmatch(r'data/media/[\w .-]+\.(?:webp|png|jpe?g|gif)', image, re.I):
            raise ValueError(f'invalid image path: {image}')
        source = records.parent / 'media' / rel.name
        if not source.is_file():
            source = existing_media / rel.name
        if not source.is_file():
            raise FileNotFoundError(f'Missing record image: {image}')
        if re.fullmatch('[0-9a-f]{64}', rel.stem) and hashlib.sha256(source.read_bytes()).hexdigest() != rel.stem:
            raise ValueError(f'Image does not match its filename: {image}')
        stage_file(source, data / 'media' / rel.name, existing_media / rel.name)


def stage_versioned_records(records, cache):
    version = cache / 'records'
    version.mkdir()
    shutil.copyfile(records, version / 'records.json')
    return version.rename(cache / f'records-{version_directory(version)}')


def refresh_precise(records):
    """Build the Precise release from reviewed fossils and the tracked import baseline."""
    standard = output_dir(False)
    target = LOCAL / 'atlas-precise'
    candidate = records.parent.parent / 'paleo-precise'
    saved = target / 'data/records.json'
    if (candidate / 'schema.json').is_file():
        check_tree(candidate)
        alternate = json.loads((candidate / 'schema.json').read_bytes())
    elif saved.is_file():
        candidate = saved.parent
        alternate = json.loads(saved.read_bytes())['paleontology']
    else:
        print('Import baseline only. Import reviewed Paleontology before publishing the Precise Atlas.')
        return
    check_tree(target)
    snapshot = json.loads((standard / 'data/records.json').read_bytes())
    original = snapshot['paleontology']
    if alternate.get('basePaleontology') != paleontology.fingerprint(original):
        print('Precise edition is out of date. Reimport Paleontology before using it.')
        return
    if (alternate.get('locationMode') != 'precise'
            or alternate.get('sharedNumbers') != original.get('sharedNumbers')
            or alternate['labels'] not in ([*original['labels'], *paleontology.LABELS],
                                            [*original['labels'], *paleontology.AUDIT_LABELS])
            or {k: g['count'] for k, g in alternate['groups'].items()} !=
               {k: g['count'] for k, g in original['groups'].items()}):
        raise ValueError('Invalid paired Paleontology catalogue')
    snapshot['paleontology'] = alternate
    assets = validate_release(standard, standard, False)
    rules = (standard / '.htaccess').read_bytes()
    if rules.count(BLOCK_PRECISE) != 1:
        raise ValueError('Run atlas.py build to install Paleontology access rules.')
    with tempfile.TemporaryDirectory(prefix='precise-', dir=LOCAL) as scratch:
        draft = Path(scratch) / 'records.json'
        draft.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        staging = Path(scratch) / 'release'
        staging.mkdir()
        stage_records(draft, staging / 'data', 'production', standard / 'data/media',
                      incremental=True, precise_dir=candidate)
        for name in assets - {'.htaccess'}:
            stage_file(standard / name, staging / name, target / name)
        (staging / '.htaccess').write_bytes(rules.replace(BLOCK_PRECISE, b'# Precise Paleontology release'))
        version = stage_versioned_records(draft, staging / '_cache').name
        page = (standard / 'index.html').read_bytes()
        ref = RECORDS_URL.search(page)
        page = page[:ref.start(2)] + version.encode('ascii') + page[ref.end(2):]
        (staging / 'index.html').write_bytes(page.replace(b'data-paleo-research hidden', b'data-paleo-research'))
        validate_release(staging, staging, False)
        install_build(staging, target)
    print(f'Precise Atlas ready for preview and publication in {target}')


def update_records(demo, records=None):
    mode = 'development' if demo else 'production'
    target = output_dir(demo)
    check_tree(target)
    records = records or target / 'data' / 'records.json'
    entry = target / 'index.html'
    if not entry.exists():
        build(demo, records=records)
        return

    page = entry.read_bytes()
    if not demo and (records.parent.parent / 'paleo-precise/schema.json').is_file() and (
            not (target / '.htaccess').is_file() or BLOCK_PRECISE not in (target / '.htaccess').read_bytes()):
        build(demo, records=records)
        return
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

    if not (target / 'vendor/maplibre-gl.js').is_file() or not (target / 'basemap/tiles/index.json').is_file():
        # Older builds load assets and record images from versioned directories.
        build(demo, records=records)
        return

    cache = target / '_cache'
    if not (target / '.htaccess').is_file() or not (cache / '.htaccess').is_file():
        raise ValueError(f'Missing cache configuration in {target}. Run atlas.py build to repair the package.')
    LOCAL.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='records-', dir=LOCAL) as scratch:
        staging = Path(scratch) / 'site'
        staging.mkdir()
        data = staging / 'data'
        stage_records(records, data, mode, target / 'data' / 'media', incremental=True)
        cache = staging / '_cache'
        cache.mkdir()
        version = stage_versioned_records(data / 'records.json', cache).name
        updated = page[:reference.start(2)] + version.encode('ascii') + page[reference.end(2):]
        (staging / 'index.html').write_bytes(updated)
        # Validate the existing map in place. A records refresh must never install
        # unrelated edits from site/ or recopy thousands of unmodified map files.
        keep = validate_release(staging, target, demo)
        changed = replace_locked_build(staging, target, keep=keep)
    if changed:
        print(f'Packaged {mode} records in {target / "_cache" / version}')
    else:
        print(f'{mode.title()} records already packaged as {version}')
    if not demo:
        refresh_precise(records)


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


def validate_release(staging, assets, demo):
    """Check both halves of a full build or a records-only replacement."""
    page = (staging / 'index.html').read_bytes()
    records = RECORDS_URL.findall(page)
    sites = set(re.findall(rb'\./_cache/(site-[0-9a-f]{24})/', page))
    if len(records) != 1 or len(sites) != 1 or CHUNK_META.encode() not in page:
        raise ValueError('Invalid Atlas release references in index.html')
    version = records[0][1].decode()
    cached = staging / '_cache' / version
    if (version_directory(cached) != version[8:] or
            not same_contents(staging / 'data/records.json', cached / 'records.json')):
        raise ValueError('Inconsistent versioned catalogue')
    site = sites.pop().decode()
    prefix = '_cache/' + site + '/'
    interface = set(INTERFACE)
    if not demo:
        interface.update(('paleontology-notes.json.gz', 'paleobotany-notes.json.gz'))
    if b'name="atlas-reader-catalogues"' in page:
        interface.add('reader-catalogues.json.gz')
    required = {'.htaccess', '_cache/.htaccess'} | {prefix + name for name in interface}
    for name in required:
        if not (assets / name).is_file() or not (assets / name).stat().st_size:
            raise ValueError(f'Missing or empty Atlas asset: {name}')
    required.update(static_files(assets))
    if version_directory(assets / prefix) != site[5:]:
        raise ValueError('Cached interface does not match its version. Run atlas.py build to repair it.')
    references = set(re.findall(r'(?:src|href|content)="\./([^"?]+)', page.decode()))
    if (not {prefix + 'app.js', prefix + 'atlas.css'} <= references or
            references - required - {f'_cache/{version}/records.json'}):
        raise ValueError('Missing or unexpected release URLs in index.html')
    return required


def warn_locked(path, error):
    print(f'Warning: Atlas installed but could not remove {path} ({error}). '
          'Close any process using it and rebuild to retry cleanup.', file=sys.stderr)


def retry_retired():
    # Only completed swaps receive this name. A previous-build-* folder may
    # still be the only copy of the package after a process or power failure.
    for path in LOCAL.glob('retired-build-*'):
        if re.fullmatch(r'retired-build-[0-9a-f]{32}', path.name):
            if path.resolve().parent != ROOT.resolve() / '.local':
                raise ValueError(f'Unexpected retired build location: {path}')
            try:
                check_tree(path)
                shutil.rmtree(path)
            except OSError as error:
                warn_locked(path, error)


def replace_locked_build(staging, target, *, keep=()):
    """Also used for incremental records. Roll back failed writes before pruning."""
    check_tree(target)
    files = {p.relative_to(staging).as_posix(): p for p in staging.rglob('*') if p.is_file()}
    wanted = set(files).union(keep)
    priorities = {'basemap/tiles/index.json': 1, 'basemap/style.js': 2, 'data/records.json': 2, 'index.html': 3}
    saved = staging.parent / 'undo'
    installed = []
    try:
        for name in sorted(files, key=lambda key: priorities.get(key, 0)):
            destination = target / name
            if same_contents(files[name], destination):
                continue
            original = None
            if destination.exists():
                original = saved / name
                original.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(destination, original)
            destination.parent.mkdir(parents=True, exist_ok=True)
            files[name].replace(destination)
            installed.append((destination, original))
    except BaseException:
        for destination, original in reversed(installed):
            if original:
                original.replace(destination)
            else:
                destination.unlink()
        raise

    # Unlink only surplus files in the generated package, then empty directories.
    for parent, _, names in os.walk(target, topdown=False, onerror=raise_walk_error):
        folder = Path(parent)
        for name in names:
            file = folder / name
            if file.relative_to(target).as_posix() not in wanted:
                try:
                    file.unlink()
                except OSError as error:
                    warn_locked(file, error)
        if folder != target and not any(folder.iterdir()):
            try:
                folder.rmdir()
            except OSError as error:
                warn_locked(folder, error)
    retry_retired()
    return bool(installed)


def install_build(staging, target):
    if target.is_dir():
        old = {p.relative_to(target) for p in target.rglob('*')}
        new = {p.relative_to(staging) for p in staging.rglob('*')}
        unchanged = old == new
        for name in new & old:
            file, previous = staging / name, target / name
            if file.is_file():
                if same_contents(file, previous):
                    if not file.samefile(previous):
                        shutil.copystat(previous, file)
                else:
                    unchanged = False
        if unchanged:
            retry_retired()
            return False
    backup = LOCAL / ('previous-build-' + uuid.uuid4().hex)
    try:
        if target.exists():
            target.rename(backup)
    except PermissionError:
        replace_locked_build(staging, target)
    else:
        try:
            staging.rename(target)
        except BaseException:
            if backup.exists() and not target.exists():
                backup.rename(target)
            raise
        if backup.exists():
            backup.rename(LOCAL / ('retired-build-' + uuid.uuid4().hex))
        retry_retired()
    return True


def website_root():
    """Find the shared assets without requiring a particular checkout name."""
    if os.environ.get('CMBIRDS_WEBSITE'):
        return Path(os.environ['CMBIRDS_WEBSITE'])
    matches = [folder for folder in ROOT.parent.iterdir() if (folder / 'publish_webpage.py').is_file()]
    if len(matches) > 1:
        raise ValueError('Set CMBIRDS_WEBSITE to select the website checkout.')
    return matches[0] if matches else ROOT.parent / 'website'


def stage_reader_catalogues(assets, target):
    """Package exact public reader identifiers so Atlas cards work without a cross-site lookup."""
    website = website_root()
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
    stage_reviews(website, catalogues)
    if catalogues:
        content = json.dumps(catalogues, separators=(',', ':')).encode()
        (assets / 'reader-catalogues.json.gz').write_bytes(gzip.compress(content, mtime=0))
    return bool(catalogues)


def build(demo, *, records=None):
    mode = 'development' if demo else 'production'
    target = output_dir(demo)
    check_tree(target)
    check_tree(ROOT / 'site')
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
        for name in INTERFACE:
            shutil.copyfile(ROOT / 'site' / name, assets / name)
        has_readers = not demo and stage_reader_catalogues(assets, target)
        if not demo:
            stage_notes(assets)
        for name in static_files(ROOT / 'site'):
            stage_file(ROOT / 'site' / name, staging / name, target / name)
        asset_version = f'site-{version_directory(assets)}'
        record_version = stage_versioned_records(staging / 'data/records.json', cache).name
        page = (ROOT / 'site' / 'index.html').read_text(encoding='utf-8')
        if demo:
            page = re.sub(r'  <link rel="(?:canonical|describedby)" [^>]+>\n', '', page)
            page = re.sub(r'<meta name="atlas-analytics" [^>]+>', '<meta name="robots" content="noindex">', page)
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
        validate_release(staging, staging, demo)
        changed = install_build(staging, target)
    print(f'Built {mode} site in {target}' if changed else f'{mode.title()} site already built in {target}')
    if not demo:
        refresh_precise(records)


class AtlasHandler(SimpleHTTPRequestHandler):
    def send_response(self, code, message=None):
        super().send_response(code, message)
        if code in (200, 304):
            path = urlsplit(self.path).path
            immutable = path.startswith('/_cache/') or CHUNK_PATH.fullmatch(path) or TILE_PATH.fullmatch(path)
            policy = 'no-store' if PRECISE_PATH.fullmatch(path) else IMMUTABLE_CACHE if immutable else 'no-cache'
            self.send_header('Cache-Control', policy)

    def send_head(self):
        request = urlsplit(self.path)
        path = request.path
        sibling = path.removeprefix('/birds') if path.startswith('/birds/') else path
        if sibling in REVIEW_ROUTES or sibling in ('/assets/contact.js', '/assets/analytics.js'):
            self.directory = str(website_root() / 'dist')
            self.path = sibling + 'index.html' if sibling in REVIEW_ROUTES else sibling
            return super().send_head()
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


def preview(demo, port, locations=None):
    root = output_dir(demo) if demo or locations == 'encumbered' else LOCAL / 'atlas-precise'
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
    viewer.add_argument('--paleo-locations', choices=('encumbered', 'precise'),
                        help='production defaults to Precise. Encumbered previews the import baseline for QA only')
    viewer.add_argument('--port', type=int, default=8765)
    args = parser.parse_args()
    if args.command == 'update-records' and args.edit is not None and (not args.edit or args.snapshot):
        updater.error('--edit requires an editor command and takes the place of a snapshot path')
    try:
        if args.command == 'preview':
            if args.demo and args.paleo_locations == 'precise':
                viewer.error('Precise localities are available only for the production catalogue.')
            preview(args.demo, args.port, args.paleo_locations)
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
    except (OSError, ValueError, KeyError, TypeError, AttributeError, EOFError, zlib.error, subprocess.CalledProcessError) as error:
        print(f'Atlas: {error}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
