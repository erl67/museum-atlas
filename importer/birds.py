"""Map the CM bird catalogue, retaining reviewed layer-specific positions."""

import csv
import json
import re
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path

from .bird_coordinates import BirdCoordinateCorrections, BirdLocalityOffsets, correction_note

from .chunks import PreparationChunks
from .geography import CollectionLocations, context, coordinate_pair, normalize
from .tables import collection_date
from .taxidermy import preparator_names


REFERENCE = Path(__file__).resolve().parents[1] / 'reference'
GROUPS = {'eggs': 'Eggs', 'taxidermy': 'Taxidermy', 'types': 'Types', 'skins': 'Skins',
          'skeletons': 'Skeletons', 'fluids': 'Fluids', 'flatskins': 'Flatskins',
          'nests': 'Nests', 'misc': 'Misc / Other'}
GEO = dict(catalogue='catalogNumber', latitude='decimalLatitude', longitude='decimalLongitude',
           country='country', state='stateProvince', county='county', locality='locality')
LABELS = ['Scientific name', 'Original locality', 'County', 'State/province', 'Country', 'Island',
          'Water body', 'Collector', 'Collection date', 'Preparator', 'Sex / age', 'Preparation',
          'Type status', 'Occurrence remarks', 'Disposition', 'Source', 'Related catalogued items',
          'Field number', 'Field notes', 'Genus', 'Species', 'Source date', 'Family']
TEXT = [LABELS.index(k) for k in ('Original locality', 'County', 'State/province', 'Country', 'Island',
                                  'Water body', 'Collector', 'Preparator')]
TAXA = [LABELS.index(k) for k in ('Scientific name', 'Genus', 'Species')]
REQUIRED = {*GEO.values(), 'CatalogNumberText', 'preparations', 'typeStatus', 'scientificName',
            'genus', 'specificEpithet', 'occurrenceRemarks', 'Collector', 'sex', 'lifeStage',
            'AgeComment', 'year', 'month', 'MonthCollected', 'day', 'fieldNotes', 'disposition',
            'RelatedCatalogedItems', 'fieldNumber', 'island', 'waterBody'}


@lru_cache(maxsize=512)
def preparation_group(prefix, preparation):
    material = preparation.casefold()
    if prefix == 'A':
        return 'fluids'
    if prefix == 'E' or material.startswith('egg'):
        return 'eggs'
    if material.startswith('taxidermy'):
        return 'taxidermy'
    if prefix == 'F':
        return 'flatskins'
    if prefix == 'N' or material.startswith('nest'):
        return 'nests'
    if prefix == 'S' and (not material or any(k in material for k in ('skeleton', 'skull', 'bone', 'tarsometatar'))):
        return 'skeletons'
    if material.startswith(('study skin', 'shmoo')):
        return 'skins'
    if material.startswith('flatskin'):
        return 'flatskins'
    if any(k in material for k in ('skeleton', 'skull', 'tarsometatar')):
        return 'skeletons'
    if 'fluid' in material or 'alcohol' in material:
        return 'fluids'
    return 'misc'


# Stop at the next sentence or field, preserving personal initials, titles and decimals.
SENTENCE = re.compile(r'(?<!\b[A-Za-z])(?<!\bMrs)(?<!\bMr)(?<!\bDr)(?<!\bRev)(?<!\bSt)'
                      r'\.(?=\s|$)(?!\s+and\b)|[;\r\n]', re.I)
SOURCE = re.compile(r'\bSource\s*:\s*', re.I)
MONTH = r'(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*'
SOURCE_DATE = re.compile(rf',\s*((?:(?:early|late|ca\.?)\s+)?(?:\d{{1,4}}(?:[/-]\d{{1,4}}){{0,2}}'
                         rf'(?:\s+{MONTH}(?:\s+\d{{4}})?)?|{MONTH}(?:\s+\d{{1,4}})?(?:,?\s+\d{{4}})?))$', re.I)
CREDIT = re.compile(r'\b(?:preparators?\s*:\s*|prepared by\s+)', re.I)
NOTE = re.compile(r'\b(how collected|habitat|nest)\s*:\s*', re.I)
EVENT = re.compile(r'(?:^|[.;]\s+)((?:found dead|died in captivity|window kill|tower kill|'
                   r'caught in|shot (?:by|at|in)|mist[- ]netted|salvaged from)\b)', re.I)
MEASURE = re.compile(r'\b(?:length|weight|wing chord|stomach contents?|soft parts colou?r|bursa)\b|\b\d+(?:\.\d+)?\s*(?:mm|cm|kg|grams?)\b', re.I)
NEXT_NOTE = re.compile(r'[\s.,]+(?=(?:weight|length|wing|tail|stomach|bursa|soft parts|'
                       r'(?:light|no|little|moderate|heavy|medium|slight|some)\s+(?:general\s+)?'
                       r'(?:body\s+)?(?:fat|molt)|(?:general |traces of )?molt(?:ing)?|'
                       r'skull|plumage|how collected|prepared on|date prepared|'
                       r'orphaned original)\b)', re.I)


def clause(text, start):
    stop = SENTENCE.search(text, start)
    return text[start:stop.start() if stop else len(text)].strip(' ,'), stop.end() if stop else len(text)


@lru_cache(maxsize=16384)
def name_tokens(text):
    tokens = normalize(text).split()
    return sorted('rev' if token == 'reverend' else token for token in tokens)


def source_and_remarks(text, collector):
    sources, dates, remarks = [], [], []
    end = 0
    for match in SOURCE.finditer(text):
        if match.start() < end:
            continue
        remarks.append(text[end:match.start()].strip())
        source, end = clause(text, match.end())
        date = SOURCE_DATE.search(source)
        if date and name_tokens(source[:date.start()]) == name_tokens(collector):
            dates.append(date[1])
        elif normalize(source) and name_tokens(source) != name_tokens(collector):
            sources.append(source)
    remarks.append(text[end:].strip())
    return ' · '.join(dict.fromkeys(sources)), ' · '.join(dict.fromkeys(dates)), ' '.join(filter(None, remarks))


def field_details(notes):
    names = []
    for match in CREDIT.finditer(notes):
        name, _ = clause(notes, match.end())
        # Initials can end a credit immediately before another note or field.
        name = NEXT_NOTE.split(name, maxsplit=1)[0].strip(' ,')
        if name and normalize(name) and name.lower() != 'unknown':
            names.append(name)
    # Mounts often credit the taxidermist in prose, including later remounts.
    if 'mount' in notes.lower():
        for person in preparator_names(notes).split(' and '):
            if person and not any(name_tokens(person) == name_tokens(n) for n in names):
                names.append(person)
    kept = []
    for match in NOTE.finditer(notes):
        value, _ = clause(notes, match.end())
        value = MEASURE.split(value, maxsplit=1)[0].strip(' ,.')
        if value:
            kept.append(f'{match[1].capitalize()}: {value}')
    for match in EVENT.finditer(notes):
        value, _ = clause(notes, match.start(1))
        value = MEASURE.split(value, maxsplit=1)[0].strip(' ,.')
        if value:
            kept.append(value)
    return ' and '.join(dict.fromkeys(names)), '. '.join(kept)


AXIS = r'\d{1,3}(?:\.\d+)?(?:[ °]+\d{1,2}(?:\.\d+)?[′\x27]?)?'
EMBEDDED_COORDINATES = re.compile(
    rf',?\s*\b{AXIS}\s*[NS]\s*[,/]\s*{AXIS}\s*[EW]\b|'
    r'\s*\*{0,2}\b(?:lat(?:itude)?|long(?:itude)?)\.?\s*[:=]?\s*\d+(?:\.\d+)?'
    r'(?:\s*degrees|\s*°)?[NSEW]?\b\*{0,2}', re.I)


def card_text(value):
    return EMBEDDED_COORDINATES.sub('', value).strip(' ,')


def read_ornis(path, encoding):
    with path.open(encoding=encoding, newline='') as stream:
        reader = csv.DictReader(stream)
        headers = reader.fieldnames or []
        if missing := REQUIRED - set(headers):
            raise ValueError(f'{path.name} is missing columns {sorted(missing)}')
        if len(set(headers)) != len(headers):
            raise ValueError(f'{path.name} has duplicate column headers')
        for row in reader:
            if None in row or any(row[k] is None for k in REQUIRED):
                raise ValueError(f'{path.name} has an incomplete or extra field near line {reader.line_num}')
            public = {k: row[k].strip() for k in REQUIRED}
            public['family'] = (row.get('family') or '').strip()
            for field in ('verbatimCoordinates', 'georeferenceRemarks'):
                public[field] = (row.get(field) or '').strip()
            yield reader.line_num, public


def public_fields(row):
    collector = row['Collector']
    source, source_date, remarks = source_and_remarks(row['occurrenceRemarks'], collector)
    preparator, notes = field_details(row['fieldNotes'])
    if row['preparations'].casefold() == 'taxidermy mount':
        preparator = preparator_names(row['fieldNotes']) or preparator
    if not preparator and (credit := re.search(r'(?:^|[.;]\s+)((?:mounted|prepared) by\s+)', remarks, re.I)):
        preparator, _ = clause(remarks, credit.end())
        preparator = re.split(r'\s+in\s+\d{4}\b', preparator, maxsplit=1)[0]
    age = [row[k] for k in ('sex', 'lifeStage', 'AgeComment')
           if normalize(row[k]) not in {'', 'not recorded', 'undetermined', 'unknown'}]
    species = ' '.join(filter(None, (row['genus'], row['specificEpithet'])))
    return [row['scientificName'], card_text(row['locality']), row['county'], row['stateProvince'], row['country'],
            row['island'], row['waterBody'], collector,
            collection_date([row['year'], row['MonthCollected'] or row['month'], row['day']]),
            preparator, ' · '.join(dict.fromkeys(age)), row['preparations'], card_text(row['typeStatus']), card_text(remarks),
            row['disposition'], source, row['RelatedCatalogedItems'], row['fieldNumber'], notes, row['genus'], species, source_date,
            row['family']]


def import_birds(path, encoding, data_dir, layers, report, names, corrections=None):
    corrections = corrections or BirdCoordinateCorrections()
    offsets = BirdLocalityOffsets()
    reviewed = defaultdict(dict)
    for group, layer in layers.items():
        for record in layer['records']:
            reviewed[record['id']][group] = record
    ids = Counter()
    donors = []
    for _, row in read_ornis(path, encoding):
        identifier = row['catalogNumber']
        ids[identifier] += 1
        if coordinate_pair(row['decimalLatitude'], row['decimalLongitude']):
            if (donor := corrections.donor(row, GEO)) is not None:
                donors.append({k: donor[k] for k in GEO.values()})
    places = CollectionLocations((r for r in donors if r['catalogNumber'] and ids[r['catalogNumber']] == 1),
                                 GEO, [], *(REFERENCE / f'{key}-places.json' for key in
                                            ('egg', 'taxidermy', 'types', 'bird', 'herp')))
    del donors
    reference = json.loads((REFERENCE / 'bird-places.json').read_bytes())
    captive = {key: ((lat, lon), method) for key, lat, lon, method in reference['captiveLocalities']}
    manual = {(identifier, tuple(key)): ((lat, lon), method) for identifier, key, lat, lon, method
              in reference['reviewedRecords']}
    chunks = PreparationChunks(data_dir / 'birds', GROUPS, TEXT, TAXA,
                               family_columns=[LABELS.index('Family')], genus_columns=[LABELS.index('Genus')])
    counts, methods, missing_names = Counter(), Counter(), Counter()
    media = set()

    for line, row in read_ornis(path, encoding):
        identifier = row['catalogNumber']
        if not identifier or ids[identifier] != 1:
            issue = 'duplicate identifier' if identifier else 'missing identifier'
            report.writerow(['birds', line, identifier, issue, ''])
            counts[issue] += 1
            continue
        previous = reviewed.pop(identifier, {})
        prep = preparation_group(row['CatalogNumberText'].upper(), row['preparations'])
        kind = 'types' if 'types' in previous else prep
        # Keep separately reviewed memberships, e.g. the type egg E841.
        memberships = list(dict.fromkeys([kind, *previous]))
        decision = corrections.match(row, GEO)
        if decision:
            pair, method, origin = decision['new'], correction_note(decision), 'reviewed'
            report.writerow(['birds', line, identifier, 'coordinate correction', decision['evidence']])
        else:
            pair, method, origin, _ = places.resolve(row)
        if not decision and origin != 'original' and (site := manual.get((identifier, context(row, GEO)))):
            (pair, method), origin = site, 'reviewed'
        if not pair and not normalize(row['country']):
            if site := captive.get(normalize(row['locality'])):
                (pair, method), origin = site, 'fallback'
        # A supplement may still contain a position superseded in the main catalogue.
        located = {key: record for key, record in previous.items() if record['point'] is not None
                   and not corrections.supersedes(identifier, record['point'])}
        if not pair and not located:
            report.writerow(['birds', line, identifier, 'unresolved', ' | '.join(row[k] for k in ('country','stateProvince','county','locality'))])
        counts['reviewed' if located else origin] += 1
        values = public_fields(row)
        english = names.common_name(row['scientificName'], row['country']) if names else ''
        if not english:
            missing_names[row['scientificName']] += 1
        for key in memberships:
            prior = previous.get(key)
            position = located.get(key) or next(iter(located.values()), None)
            point = [pair[1], pair[0]] if pair else None
            how = method if pair and origin != 'original' else ''
            # A reviewed locality also takes precedence over a regional estimate
            # recalculated from the supplement's corrected coordinate donors.
            regional = position and position.get('method') in {
                'County approximation', 'State/province approximation', 'Country approximation'}
            if position and not (decision and (position['point'][::-1] == pair or regional)):
                point, how = position['point'], position.get('method', '')
            if not decision and (offset := offsets.match(row, point, how)):
                point, how = offset['new'][::-1], offset['note']
                values[LABELS.index('Original locality')] = row['locality']
                report.writerow(['birds', line, identifier, 'locality offset', how])
            extra = {k: prior[k] for k in ('images', 'database', 'wikipedia') if prior and k in prior}
            media.update(extra.get('images', []))
            chunks.add(key, identifier, point, extra or None, english or '', how, values)
            if point is not None:
                methods[how or 'Original coordinates'] += 1
    # A supplementary collection can contain records absent from ORNIS. Keep its
    # schema (including links and media) so these can be displayed independently.
    for layer in layers.values():
        layer['records'] = [r for r in layer['records'] if r['id'] in reviewed]
    groups = chunks.finish()
    for name, count in sorted(missing_names.items()):
        report.writerow(['birds', '', '', 'English name unresolved', f'{name} ({count} records)'])
    schema = {'labels': LABELS, 'speciesField': 0, 'groups': groups, 'media': sorted(media)}
    return schema, {'source': str(path), 'rows': ids.total(), 'mapped': sum(counts[k] for k in ('original', 'reviewed', 'fallback')),
                    'unmapped': counts['unresolved'], 'counts': dict(counts), 'positions': dict(methods), 'withoutCommonName': missing_names.total(),
                    'preparations': {g['name']: g['count'] for g in groups.values()}}

