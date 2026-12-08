"""Project the interpreted GBIF occurrence table into independently loadable preparation groups."""

import csv
import gzip
import hashlib
import json
import re
from collections import Counter, defaultdict
from functools import lru_cache
from itertools import pairwise
from pathlib import Path

from .geography import CollectionLocations, coordinate_pair, normalize
from .tables import collection_date


REFERENCE = Path(__file__).resolve().parents[1] / 'reference'
GROUPS = {
    'alcohol': 'Alcohol specimens', 'skeleton': 'Skeletons', 'formalin': 'Formalin specimens',
    'shell': 'Shells & eggshells', 'partial': 'Partial skeletons', 'cleared': 'Cleared & stained',
    'skull': 'Skulls', 'dry': 'Dried specimens & skins', 'mount': 'Mounts & casts',
    'other': 'Other / unspecified',
}
LABELS = ['Scientific name', 'Genus', 'GBIF identification', 'Original locality', 'County',
          'State/province', 'Country', 'Collection date', 'Collector', 'Preparator', 'Sex',
          'Life stage', 'Preparation', 'Occurrence remarks', 'Coordinate uncertainty (m)',
          'Georeference remarks', 'Coordinates from', 'Species', 'Island', 'Water body', 'Elevation', 'GBIF genus']
TEXT_COLUMNS = [LABELS.index(key) for key in ('Collector', 'Preparator', 'Original locality', 'County',
                                             'State/province', 'Country', 'Island', 'Water body')]
TAXON_COLUMNS = [LABELS.index(key) for key in ('Scientific name', 'Genus', 'GBIF genus', 'GBIF identification', 'Species')]
GEO = dict(catalogue='catalogNumber', latitude='decimalLatitude', longitude='decimalLongitude',
           country='country', state='stateProvince', county='county', locality='locality')


@lru_cache(maxsize=1024)
def preparation_group(value):
    # Use the primary material in a composite preparation. A turtle shell with
    # fluid parts and an alcohol specimen with a tissue sample keep their identities.
    primary = value.casefold().partition(';')[0].strip()
    if 'cleared' in primary and 'stained' in primary:
        return 'cleared'
    if re.match(r'(?:\d+ )?(?:whole animal|specimen\w*).*?in alcohol', primary):
        return 'alcohol'
    if 'partial skeleton' in primary:
        return 'partial'
    if primary.startswith('skeleton'):
        return 'skeleton'
    if 'shell' in primary and not primary.startswith('skull'):
        return 'shell'
    if 'mount' in primary or 'cast' in primary or 'model' in primary:
        return 'mount'
    if primary.startswith(('skull', 'dried skull')):
        return 'skull'
    if 'formalin' in primary:
        return 'formalin'
    if 'alcohol' in primary or primary.startswith('fluid'):
        return 'alcohol'
    if 'skin' in primary or 'dried' in primary or 'mummif' in primary:
        return 'dry'
    if primary in {'teeth', 'fangs', 'vertebrae', 'limb bones'}:
        return 'partial'
    return 'other'


def table(path, required):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.reader(stream, delimiter='\t', quoting=csv.QUOTE_NONE)
        header = next(reader, [])
        if missing := set(required) - set(header):
            raise ValueError(f'{path.name} is missing columns {sorted(missing)}')
        for line, values in enumerate(reader, 2):
            if len(values) != len(header):
                raise ValueError(f'{path.name} row {line} has {len(values)} columns, expected {len(header)}')
            yield line, dict(zip(header, values))


def verbatim_axis(text, hemispheres):
    # Only unambiguous decimal degrees or degrees/minutes[/seconds] with a hemisphere.
    text = text.strip().upper()
    if not text:
        return None
    if text[0] in hemispheres:
        hemisphere, text = text[0], text[1:]
    elif text[-1] in hemispheres:
        hemisphere, text = text[-1], text[:-1]
    else:
        return None
    match = re.fullmatch(r"""\s*(\d+(?:\.\d+)?)(?:\s*(?:°|DEG|D|\s)\s*(\d+(?:\.\d+)?)(?:\s*['′]\s*(\d+(?:\.\d+)?)\s*["″]?)?\s*['′]?)?\s*""", text)
    if not match:
        return None
    degrees, minutes, seconds = [float(part or 0) for part in match.groups()]
    if minutes >= 60 or seconds >= 60 or (minutes and not degrees.is_integer()) or (seconds and not minutes.is_integer()):
        return None
    value = degrees + minutes / 60 + seconds / 3600
    return round(-value if hemisphere in 'SW' else value, 7)


def original_positions(path):
    if not path.is_file():
        return {}
    positions = {}
    for _, row in table(path, ['gbifID', 'geodeticDatum', 'verbatimLatitude', 'verbatimLongitude']):
        if row['geodeticDatum'] not in {'WGS84', 'NAD83', 'not recorded (forced WGS84)'}:
            continue
        pair = coordinate_pair(verbatim_axis(row['verbatimLatitude'], 'NS'), verbatim_axis(row['verbatimLongitude'], 'EW'))
        if pair:
            positions[row['gbifID']] = (pair, row['geodeticDatum'])
    return positions


def geography(row, originals, countries):
    geo = {key: row.get(key, '') for key in GEO.values()}
    geo['country'] = geo['country'] or countries.get(row.get('countryCode'), row.get('countryCode', ''))
    pair = coordinate_pair(geo['decimalLatitude'], geo['decimalLongitude'])
    credit = ''
    if row.get('hasGeospatialIssues', '').lower() == 'true':
        geo['decimalLatitude'] = geo['decimalLongitude'] = ''
    elif pair and row['gbifID'] in originals and not (row.get('informationWithheld') or row.get('dataGeneralizations')):
        original, datum = originals[row['gbifID']]
        # The museum export often truncates its decimal columns to hundredths.
        # Confirm the higher-resolution transcription agrees with both GBIF axes.
        if original != pair and all(a == b or (round(a, 2) == a and round(b, 2) != b and abs(a - b) < 0.010001)
                                    for a, b in zip(pair, original)):
            geo['decimalLatitude'], geo['decimalLongitude'] = original
            credit = f'Catalogue verbatim coordinates ({datum})'
    return geo, credit


def identification(row):
    name = row.get('verbatimScientificName', '').strip() or row['scientificName'].strip()
    if name.isupper():
        name = name.capitalize()
    return name


PREPARATOR = re.compile(r'\b(?:preparator\s*:\s*|(?:prepared|mounted|skeletonized|cleared and stained) by\s+)([^,;\n]+)', re.I)


def preparator(row):
    if row.get('preparationsBy'):
        return row['preparationsBy']
    credits = []
    for text in (row.get('occurrenceRemarks', ''), row.get('fieldNotes', '')):
        for match in PREPARATOR.finditer(text):
            # Periods following initials belong to the credit.
            name = re.split(r'(?<!\b[A-Za-z])\.(?:\s|$)|\s+\d', match[1], maxsplit=1)[0].strip(' .')
            if name and name not in credits:
                credits.append(name)
    return ' and '.join(credits)


def pack_records(records, directory):
    # Repeated field strings are shared in memory after decoding on the client.
    strings = {'': 0}
    def index(value):
        return strings.setdefault(value, len(strings))
    rows = []
    postings = [defaultdict(list), defaultdict(list)]
    for row_index, record in enumerate(records):
        identifier, point, gbif, english, method, values = record
        fields = [index(value) for value in values]
        rows.append([identifier, *point, gbif, index(english), index(method), *fields])
        texts = {index(english), *(fields[i] for i in TEXT_COLUMNS)}
        taxa = {fields[i] for i in TAXON_COLUMNS}
        for table, keys in zip(postings, (texts, taxa)):
            for key in keys - {0}:
                table[key].append(row_index)
    # Delta coding keeps even the postings for common countries and genera small.
    tables = []
    for table in postings:
        entries = []
        for key, indices in sorted(table.items()):
            deltas = [value - previous for previous, value in pairwise([0, *indices])]
            entries.append([key, deltas])
        tables.append(entries)
    raw = json.dumps([list(strings), rows, tables], separators=(',', ':'), ensure_ascii=False).encode()
    contents = gzip.compress(raw, compresslevel=6, mtime=0)
    name = hashlib.sha256(contents).hexdigest()[:24] + '.json.gz'
    (directory / name).write_bytes(contents)
    return name


def import_herps(path, data_dir, report):
    required = ['gbifID', 'catalogNumber', 'scientificName', 'preparations', 'decimalLatitude', 'decimalLongitude']
    reference = json.loads((REFERENCE / 'herp-places.json').read_bytes())
    countries = reference['countryNames']
    named_sites = {tuple(key): ((lat, lon), method) for key, lat, lon, method in reference['namedSites']}
    names = json.loads((REFERENCE / 'herp-names.json').read_bytes())
    originals = original_positions(path.with_name('verbatim.txt'))
    ids = Counter()
    donors = []
    for _, row in table(path, required):
        identifier = row['catalogNumber'].strip()
        ids[identifier] += 1
        geo, _ = geography(row, originals, countries)
        if geo['decimalLatitude'] and geo['decimalLongitude']:
            donors.append((identifier, geo))
    places = CollectionLocations((geo for key, geo in donors if key and ids[key] == 1), GEO, [],
                                *(REFERENCE / f'{name}-places.json' for name in ('egg', 'taxidermy', 'types', 'herp')))
    del donors
    directory = data_dir / 'herps'
    directory.mkdir()
    groups = {key: {'name': label, 'count': 0, 'files': []} for key, label in GROUPS.items()}
    pending = {key: [] for key in GROUPS}
    counts, methods, missing_names = Counter(), Counter(), Counter()
    for line, row in table(path, required):
        identifier = row['catalogNumber'].strip()
        if not identifier or ids[identifier] > 1:
            issue = 'duplicate identifier' if identifier else 'missing identifier'
            counts[issue] += 1
            report.writerow(['herps', line, identifier, issue, row['gbifID']])
            continue
        geo, credit = geography(row, originals, countries)
        pair, method, origin, _ = places.resolve(geo)
        if not pair and not geo['country']:
            site = named_sites.get((normalize(row.get('higherGeography')), normalize(geo['locality'])))
            if site:
                pair, method = site
                origin = 'fallback'
        counts[origin] += 1
        if not pair:
            report.writerow(['herps', line, identifier, origin, row.get('verbatimLocality') or geo['locality']])
            continue
        methods[credit or method] += 1
        scientific = identification(row)
        rank = row.get('taxonRank', '').lower()
        genus = row.get('genericName') or row.get('genus', '')
        binomial = ' '.join(scientific.split()[:2])
        if not genus and binomial.casefold() in names and len(binomial.split()) == 2:
            genus = binomial.split()[0]
        accepted = row.get('species') or row.get('genus', '')
        if rank == 'subspecies' and accepted:
            subspecies = re.match(re.escape(accepted) + r' ([a-z][a-z-]*)\b', row.get('acceptedScientificName', ''))
            if subspecies:
                accepted = subspecies[0]
        english = row.get('vernacularName') or names.get(scientific.casefold())
        if not english and re.fullmatch(r'[A-Z][a-z-]+ [a-z-]+ [a-z-]+', scientific):
            english = names.get(binomial.casefold())
        if not english and rank in {'species', 'subspecies'}:
            english = names.get(accepted.casefold()) or names.get(row.get('species', '').casefold())
        if not english and rank == 'genus' and re.fullmatch(r'\w+\s+sp\.?\s*\d*', scientific, re.I):
            english = names.get(genus.casefold())
        if not english:
            missing_names[scientific] += 1
        if not accepted and rank in {'family', 'order', 'class'}:
            accepted = row.get(rank, '')
        if not accepted or accepted.casefold() == scientific.casefold():
            accepted = ''
        date = row.get('eventDate') or row.get('verbatimEventDate') or collection_date([row.get(k, '') for k in ('year', 'month', 'day')])
        values = [scientific, genus, accepted, row.get('locality') or row.get('verbatimLocality', ''),
                  geo['county'], geo['stateProvince'], geo['country'], date, row.get('recordedBy', ''),
                  preparator(row), row.get('sex', ''), row.get('lifeStage', ''), row['preparations'],
                  row.get('occurrenceRemarks', ''), row.get('coordinateUncertaintyInMeters', '') if origin == 'original' else '',
                  row.get('georeferenceRemarks', '') if origin == 'original' else '', credit,
                  row.get('species', '') if row.get('species', '').casefold() not in {scientific.casefold(), accepted.casefold()} else '',
                  row.get('island', ''), row.get('waterBody', ''), row.get('verbatimElevation', ''),
                  row.get('genus', '') if row.get('genus', '').casefold() != genus.casefold() else '']
        key = preparation_group(row['preparations'])
        group = groups[key]
        group['count'] += 1
        pending[key].append((identifier, (pair[1], pair[0]), row['gbifID'], english or '',
                             method if origin != 'original' else '', values))
        if len(pending[key]) >= 8192:
            group['files'].append(pack_records(pending[key], directory))
            pending[key].clear()
    for key, records in pending.items():
        if records:
            groups[key]['files'].append(pack_records(records, directory))
    for name, count in sorted(missing_names.items()):
        report.writerow(['herps', '', '', 'English name unresolved', f'{name} ({count} mapped)'])
    summary = {'source': str(path), 'rows': ids.total(), 'mapped': sum(group['count'] for group in groups.values()),
               'counts': dict(counts), 'positions': dict(methods), 'withoutCommonName': missing_names.total(),
               'preparations': {group['name']: group['count'] for group in groups.values()}}
    return {'labels': LABELS, 'speciesField': 0, 'groups': groups}, summary
