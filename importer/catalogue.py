"""Project only configured fields and explicitly mapped media into the public snapshot."""

import csv
import hashlib
import json
import shutil
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

from . import paleontology
from .bird_coordinates import BirdCoordinateCorrections
from .birds import import_birds
from .geography import AUDIT_CONTEXT, CollectionLocations, coordinate_pair
from .herps import import_herps
from .mammals import import_mammals
from .materials import COLLECTIONS
from .tables import collection_date, read_table
from .taxidermy import preparator_names
from .taxonomy import BirdNames


ROOT = Path(__file__).resolve().parents[1]
LAYERS = ('eggs', 'types', 'fluids', 'skins', 'taxidermy')
GBIF_IMPORTERS = {'herps': import_herps, 'mammals': import_mammals, **COLLECTIONS}
GEOGRAPHY_LAYERS = {'eggs', 'taxidermy'}
ROLES = {'catalogue', 'latitude', 'longitude', 'country', 'state', 'county', 'locality',
         'species', 'family', 'genus', 'wikipedia', 'database', 'images'}
AUDIT_COLUMNS = ['catalogNumber', *AUDIT_CONTEXT.values(), 'original_lat', 'original_lon',
                 'map_latitude', 'map_longitude', 'map_method']


def local_path(base, setting):
    return (base / setting).resolve()


def read_audit(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.DictReader(stream)
        missing = set(AUDIT_COLUMNS) - set(reader.fieldnames or [])
        if missing:
            raise ValueError(f'{path.name}: missing notebook audit columns {sorted(missing)}')
        selected = AUDIT_COLUMNS + [k for k in ('Decimal Latitude', 'Decimal Long.', 'Decimal Longitude') if k in reader.fieldnames]
        return [{key: (row[key] or '').strip() for key in selected} for row in reader]


def check_field(field):
    if not isinstance(field.get('label'), str) or not field['label'].strip():
        raise ValueError('every published field needs a display label')
    for key in ('column', 'preparator'):
        if set(field) == {'label', key} and isinstance(field[key], str) and field[key]:
            return [field[key]]
    parts = field.get('date_parts')
    if set(field) == {'label', 'date_parts'} and isinstance(parts, list) and len(parts) == 3 and all(isinstance(x, str) and x for x in parts):
        return parts
    raise ValueError('a field needs column, preparator, or date_parts [year column, month column, day column]')


def field_value(row, field):
    if 'column' in field:
        return row[field['column']]
    if 'preparator' in field:
        return preparator_names(row[field['preparator']])
    return collection_date([row[key] for key in field['date_parts']])


def check_source(path, mode):
    if path.is_relative_to(ROOT / 'dist') or (mode == 'production' and path.is_relative_to(ROOT / 'fixtures')):
        raise ValueError(f'{path}: choose an original input outside dist and keep development fixtures in development')


def valid_link(value, wikipedia=False):
    try:
        parts = urlsplit(value)
        host = (parts.hostname or '').lower()
        if parts.scheme.lower() not in {'https', 'http'} or not host or parts.username or parts.password:
            return False
        return not wikipedia or host == 'wikipedia.org' or host.endswith('.wikipedia.org')
    except ValueError:
        return False


def import_image(root, entry, directory):
    relative = Path(entry)
    path = (root / relative).resolve()
    if relative.is_absolute() or not path.is_relative_to(root) or not path.is_file():
        raise ValueError('image must be a file below image_root')
    with path.open('rb') as stream:
        head = stream.read(12)
    if head.startswith(b'\xff\xd8\xff'):
        suffix = '.jpg'
    elif head.startswith(b'\x89PNG\r\n\x1a\n'):
        suffix = '.png'
    elif head[:6] in (b'GIF87a', b'GIF89a'):
        suffix = '.gif'
    elif head.startswith(b'RIFF') and head[8:] == b'WEBP':
        suffix = '.webp'
    else:
        raise ValueError('image must be a JPEG, PNG, GIF or WebP file')
    with path.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    name = digest + suffix
    directory.mkdir(exist_ok=True)
    if not (directory / name).exists():
        shutil.copyfile(path, directory / name)
    return 'data/media/' + name


def read_layer(layer, settings, base, mode, data_dir, report, bird_names=None, corrections=None):
    columns = settings['columns']
    if set(columns) - ROLES:
        raise ValueError(f'unknown column roles: {sorted(set(columns) - ROLES)}')
    fields = settings['fields']
    projected = [check_field(field) for field in fields]
    if len(set(field['label'] for field in fields)) != len(fields):
        raise ValueError('published field labels must be unique within a layer')
    result = {'labels': [f['label'] for f in fields], 'records': []}
    species_column = columns.get('species')
    species_field = next((i for i, f in enumerate(fields) if species_column and f.get('column') == species_column), None)
    if species_field is not None:
        result['speciesField'] = species_field
    if not settings['file']:
        return result, {'source': None, 'rows': 0, 'mapped': 0, 'unmapped': 0, 'status': 'no source configured'}
    resolve_places = layer in GEOGRAPHY_LAYERS or (layer == 'types' and columns.get('country'))
    required_roles = ['catalogue', 'latitude', 'longitude']
    if resolve_places:
        required_roles += ['country', 'state', 'county', 'locality']
    if any(not columns.get(role) for role in required_roles):
        raise ValueError(f'configure these column roles: {", ".join(required_roles)}')
    path = local_path(base, settings['file'])
    check_source(path, mode)
    required = {name for name in columns.values() if name} | {name for names in projected for name in names}
    rows = read_table(path, settings.get('worksheet'), settings.get('header_row', 1), required,
                      columns['catalogue'], [columns.get('wikipedia'), columns.get('database')],
                      csv_encoding=settings.get('csv_encoding', 'utf-8-sig'))
    id_column = columns['catalogue']
    ids = Counter(row[id_column] for _, row, issue in rows if row[id_column] and not issue)
    audit = []
    resolver = None
    if resolve_places:
        if layer == 'eggs' and settings.get('audit'):
            audit_file = local_path(base, settings['audit'])
            check_source(audit_file, mode)
            audit = read_audit(audit_file)
        unique_rows = (row for _, row, issue in rows if not issue and ids[row[id_column]] == 1)
        reference = ROOT / 'reference'
        references = [reference / 'egg-places.json']
        if layer in {'types', 'taxidermy'}:
            references.append(reference / 'taxidermy-places.json')
        if layer == 'types':
            references.append(reference / 'types-places.json')
        donors = (corrections.donor(row, columns) for row in unique_rows) if corrections else unique_rows
        resolver = CollectionLocations((row for row in donors if row is not None), columns, audit, *references)
        for duplicate, matches in resolver.audit.items():
            if len(matches) > 1:
                report.writerow([layer, '', duplicate, 'duplicate audit identifier', f'{len(matches)} audit rows; audit join skipped'])
    image_root = None
    if columns.get('images'):
        if not settings.get('image_root'):
            raise ValueError('configure image_root when mapping images')
        image_root = local_path(base, settings['image_root'])
        check_source(image_root, mode)
    counts = Counter()
    for line, row, format_issue in rows:
        identifier = row[id_column]
        def issue(kind, detail=''):
            report.writerow([layer, line, identifier, kind, detail])
        if format_issue or not identifier or ids[identifier] > 1:
            reason = 'invalid identifier format' if format_issue else ('duplicate identifier' if identifier else 'missing identifier')
            issue(reason, format_issue or (f'{ids[identifier]} input rows withheld' if identifier else ''))
            counts[reason] += 1
            continue
        if resolver:
            pair, method, origin, note = resolver.resolve(row)
            if note:
                issue('audit not reused', note)
        else:
            lat, lon = row[columns['latitude']], row[columns['longitude']]
            pair = coordinate_pair(lat, lon)
            origin = 'original' if pair else ('invalid coordinates' if lat and lon else 'missing coordinates')
            method = 'Original coordinates'
        counts[origin] += 1
        if pair is None:
            issue(origin, ' | '.join(row.get(columns.get(k), '') for k in ('country', 'state', 'county', 'locality')))
        values = [field_value(row, field) for field in fields]
        record = {'id': identifier, 'point': [pair[1], pair[0]] if pair else None}
        if values:
            record['values'] = values
        if pair and method != 'Original coordinates':
            record['method'] = method
        for role in ('wikipedia', 'database'):
            link = row.get(columns.get(role), '')
            if link and valid_link(link, wikipedia=role == 'wikipedia'):
                record[role] = link
            elif link:
                issue('invalid ' + role + ' link')
        scientific = row.get(species_column, '')
        for rank in ('family', 'genus'):
            if name := row.get(columns.get(rank), ''):
                record[rank] = name
        if scientific:
            if species_field is None:
                record['species'] = scientific
            if bird_names:
                english = bird_names.common_name(scientific, row.get(columns.get('country'), ''))
                if english:
                    record['commonName'] = english
                else:
                    issue('English name unresolved', scientific)
        if image_root:
            media = []
            for entry in row.get(columns['images'], '').splitlines():
                if entry.strip():
                    try:
                        media.append(import_image(image_root, entry.strip(), data_dir / 'media'))
                    except (OSError, ValueError) as error:
                        issue('image omitted', f'{entry}: {error}')
            if media:
                record['images'] = list(dict.fromkeys(media))
        result['records'].append(record)
    mapped = sum(record['point'] is not None for record in result['records'])
    return result, {'source': str(path), 'rows': len(rows), 'mapped': mapped,
                    'unmapped': len(result['records']) - mapped, 'counts': dict(counts)}


def import_config(config_path, directory, *, base_snapshot=None, only=None):
    config = json.loads(config_path.read_text(encoding='utf-8-sig'))
    mode = config['mode']
    configured = set(config['layers'])
    required_layers = set(LAYERS) - {'taxidermy'}
    if mode not in ('production', 'development') or not required_layers <= configured <= set(LAYERS) | GBIF_IMPORTERS.keys():
        raise ValueError('configure eggs, types, fluids, skins, optional taxidermy and GBIF collections in production/development mode')
    if bool(only) != bool(base_snapshot):
        raise ValueError('A partial import requires both a collection and a base snapshot')
    if mode == 'production' and config_path.is_relative_to(ROOT / 'fixtures'):
        raise ValueError('fixture configurations must use development mode')
    bird_names = None
    refresh_birds = only in (None, 'birds')
    if config.get('avilist') and refresh_birds:
        checklist = local_path(config_path.parent, config['avilist'])
        check_source(checklist, mode)
        bird_names = BirdNames(checklist, ROOT / 'reference' / 'avilist-aliases.json')
    data_dir = directory / 'data'
    data_dir.mkdir()
    snapshot = {'mode': mode, 'layers': {}}
    if base_snapshot is not None:
        snapshot = json.loads(base_snapshot.read_bytes())
        if snapshot.get('mode') != mode:
            raise ValueError('Partial import needs a matching base snapshot')
        if only != 'birds' and (only not in GBIF_IMPORTERS or not config['layers'].get(only, {}).get('file')):
            raise ValueError(f'{only.title()}-only import needs a configured {only.title()} source')
        if only == 'birds' and not config.get('ornis', {}).get('file'):
            raise ValueError('Birds-only import needs a configured ORNIS source')
    summary = {}
    with (directory / 'report.csv').open('w', newline='', encoding='utf-8-sig') as stream:
        report = csv.writer(stream)
        report.writerow(['layer', 'source_row', 'catalogue_number', 'issue', 'detail'])
        corrections = BirdCoordinateCorrections() if refresh_birds and config.get('ornis', {}).get('file') else None
        for layer in (LAYERS if refresh_birds else ()):
            try:
                settings = config['layers'].get(layer, {'file': None, 'columns': {}, 'fields': []})
                snapshot['layers'][layer], summary[layer] = read_layer(layer, settings, config_path.parent, mode,
                                                                       data_dir, report, bird_names, corrections)
            except (LookupError, ValueError, OSError) as error:
                raise ValueError(f'{layer.title()}: {error}') from error
        if refresh_birds and (source := config.get('ornis', {}).get('file')):
            path = local_path(config_path.parent, source)
            check_source(path, mode)
            snapshot['birds'], summary['birds'] = import_birds(path, config['ornis'].get('csv_encoding', 'cp1252'),
                                                               data_dir, snapshot['layers'], report, bird_names, corrections)
        for key, importer in GBIF_IMPORTERS.items():
            settings = config['layers'].get(key, {})
            if only not in (None, key) or not (source := settings.get('file')):
                continue
            path = local_path(config_path.parent, Path(source).expanduser())
            check_source(path, mode)
            verbatim = None
            if settings.get('verbatim'):
                verbatim = local_path(config_path.parent, Path(settings['verbatim']).expanduser())
                check_source(verbatim, mode)
            options = {}
            if (key == 'paleontology' and mode == 'production'
                    and settings.get('datasetKey') == paleontology.DATASET and paleontology.available()):
                options['research_dir'] = directory / 'paleo-precise'
            snapshot[key], summary[key] = importer(path, data_dir, report, dataset_key=settings.get('datasetKey'),
                                                   verbatim=verbatim, **options)
    # ORNIS and its supplements join on catalogue text. Do not replace a production
    # catalogue with a partial result when that join becomes ambiguous.
    if mode == 'production':
        for layer, stats in summary.items():
            if stats.get('counts', {}).get('duplicate identifier'):
                raise ValueError(f'{layer}: repeated catalogue numbers without stable occurrence IDs. '
                                 'Resolve these before replacing the catalogue.')
    (data_dir / 'records.json').write_text(json.dumps(snapshot, ensure_ascii=False, separators=(',', ':'), allow_nan=False), encoding='utf-8')
    (directory / 'summary.json').write_text(json.dumps(summary, indent=2, ensure_ascii=False), encoding='utf-8')
    return mode, summary
