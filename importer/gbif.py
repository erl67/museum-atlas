"""Project the interpreted GBIF occurrence table into independently loadable preparation groups."""

import csv
import json
import re
from collections import Counter
from functools import cache
from pathlib import Path

from . import paleontology
from .chunks import PreparationChunks
from .geography import CollectionLocations, coordinate_pair, normalize
from .tables import collection_date


REFERENCE = Path(__file__).resolve().parents[1] / 'reference'
LABELS = ['Scientific name', 'Genus', 'GBIF identification', 'Original locality', 'County',
          'State/province', 'Country', 'Collection date', 'Collector', 'Preparator', 'Sex',
          'Life stage', 'Preparation', 'Occurrence remarks', 'Coordinate uncertainty (m)',
          'Georeference remarks', 'Coordinates from', 'Species', 'Island', 'Water body', 'Elevation',
          'GBIF genus', 'Type status', 'Family']
EXTRA_LABELS = ['GBIF family', 'Museum species', 'Order', 'Other catalogue numbers', 'Continent']
GEOLOGY = {
    'Geologic era': ('earliestEraOrLowestErathem', 'latestEraOrHighestErathem'),
    'Geologic period': ('earliestPeriodOrLowestSystem', 'latestPeriodOrHighestSystem'),
    'Geologic epoch': ('earliestEpochOrLowestSeries', 'latestEpochOrHighestSeries'),
    'Geologic age': ('earliestAgeOrLowestStage', 'latestAgeOrHighestStage'),
    'Stratigraphic group': ('group',), 'Formation': ('formation',), 'Member': ('member',), 'Bed': ('bed',),
}
DETAILS = {
    'Identified by': 'identifiedBy', 'Identification qualifier': 'identificationQualifier',
    'Identification remarks': 'identificationRemarks', 'Field number': 'fieldNumber',
    'Collector number': 'recordNumber', 'Habitat': 'habitat', 'Reproductive condition': 'reproductiveCondition',
    'Individual count': 'individualCount', 'Vitality': 'vitality', 'Island group': 'islandGroup',
    'Location remarks': 'locationRemarks', 'Sampling protocol': 'samplingProtocol',
}
FOSSILS = {'paleontology', 'paleobotany'}
FOSSIL_SECTIONS = {
    'Discovery and naming': 'eventRemarks',
    'Preservation': 'materialEntityRemarks',
    'Anatomy': 'organismRemarks',
    'Geological setting': 'lithostratigraphicTerms',
    'Classification': 'taxonRemarks',
    'Paleobiology': 'behavior',
}
SUPPLEMENTS = ('locality', 'country', 'family', 'genus', 'order', 'eventDate', 'preparations', 'typeStatus',
               'vernacularName', 'informationWithheld', 'dataGeneralizations')
GEO = dict(catalogue='catalogNumber', latitude='decimalLatitude', longitude='decimalLongitude',
           country='country', state='stateProvince', county='county', locality='locality')


def table(path, required, *, gbif_ids=None):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        # GBIF archive text is unquoted TSV. Extracted CSV subsets use normal CSV quoting.
        comma = path.suffix.lower() == '.csv'
        reader = csv.reader(stream) if comma else csv.reader(stream, delimiter='\t', quoting=csv.QUOTE_NONE)
        header = next(reader, [])
        if missing := set(required) - set(header):
            raise ValueError(f'{path.name} is missing columns {sorted(missing)}')
        id_index = header.index('gbifID') if gbif_ids is not None else None
        if id_index == 0 and not comma:
            # A shared verbatim extension can contain millions of unrelated rows.
            reader = csv.reader((line for line in stream if line.split('\t', 1)[0] in gbif_ids),
                                delimiter='\t', quoting=csv.QUOTE_NONE)
        for line, values in enumerate(reader, 2):
            if len(values) != len(header):
                raise ValueError(f'{path.name} row {line} has {len(values)} columns, expected {len(header)}')
            if gbif_ids is not None and values[id_index] not in gbif_ids:
                continue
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
    match = re.fullmatch(r"""\s*(\d+(?:\.\d+)?)(?:\s*(?:Â°|DEG|D|\s)\s*(\d+(?:\.\d+)?)(?:\s*['â€²]\s*(\d+(?:\.\d+)?)\s*["â€³]?)?\s*['â€²]?)?\s*""", text)
    if not match:
        return None
    degrees, minutes, seconds = [float(part or 0) for part in match.groups()]
    if minutes >= 60 or seconds >= 60 or (minutes and not degrees.is_integer()) or (seconds and not minutes.is_integer()):
        return None
    value = degrees + minutes / 60 + seconds / 3600
    return round(-value if hemisphere in 'SW' else value, 7)


def restricted(row):
    return bool(row.get('informationWithheld') or row.get('dataGeneralizations'))


COORDINATE_UNITS = str.maketrans({'°': 'D', '′': "'", '″': '"'})


@cache
def mollusk_terms():
    groups = json.loads((REFERENCE / 'mollusk-notes.json').read_bytes())
    return {term: category for category, terms in groups.items() for term in terms}


def mollusk_note_categories(text):
    """Every part of a CM Mollusks note must have a reviewed non-geographic meaning."""
    categories = []
    for part in re.split(r'[,/+&]|;\s+', text.casefold()):
        term = ' '.join(part.split()).removesuffix('.')
        term = re.sub(r'^[0-9]+ (operculum|opercula)$', r'\1', term)
        if not (category := mollusk_terms().get(term)):
            return ()
        if category not in categories:
            categories.append(category)
    return tuple(categories)


def specimen_rows(path, required, collection, **filters):
    for line, row in table(path, required, **filters):
        if collection == 'mollusks':
            row.pop('conditionNote', None)  # Internal field, only set for reviewed text.
            text = row.get('dataGeneralizations', '')
            if not text.strip():
                row.pop('dataGeneralizations', None)
            elif mollusk_note_categories(text):
                row['conditionNote'] = row.pop('dataGeneralizations')
        yield line, row


# This pattern only distinguishes explicit notices from entries needing review.
# Both remain restricted, including mixed notes such as "shiny, locality withheld".
GENERALIZATION_NOTICE = re.compile(
    r'\b(?:withheld|redacted|restricted|sensitive|obscured|masked|generali[sz](?:ed|ation)|rounded|'
    r'blurred|obfuscated|suppressed|truncated|coarsened|confidential)\b', re.I)


def mollusk_annotations(row, source, line, report, counts):
    """Merge safe notes and report unresolved wording, even for mapped records."""
    if not (row.get('conditionNote') or source.get('conditionNote') or restricted(row) or restricted(source)):
        return False
    withheld = [r['informationWithheld'] for r in (row, source) if r.get('informationWithheld')]
    if withheld:
        counts['informationWithheld'] += 1
        # Do not fill an explicitly removed field from the other half of the join.
        # GBIF can still publish a year separately from a redacted full date.
        redacted = set()
        for notice in withheld:
            if notice.casefold().startswith('field values redacted:'):
                redacted.update(field.strip() for field in notice.partition(':')[2].split(','))
        for key in redacted & {'eventDate', 'verbatimEventDate', 'year', 'month', 'day', 'locality', 'habitat',
                               'verbatimElevation', 'minimumDepthInMeters', 'maximumDepthInMeters',
                               'decimalLatitude', 'decimalLongitude', 'coordinateUncertaintyInMeters'}:
            source.pop(key, None)
            row.pop(key, None)
    notices = dict.fromkeys(r['dataGeneralizations'] for r in (row, source) if r.get('dataGeneralizations'))
    review = [text for text in notices if not GENERALIZATION_NOTICE.search(text)]
    explicit = len(review) < len(notices)
    if explicit:
        counts['geographicGeneralizations'] += 1
    if review:
        counts['review'] += 1
        report.writerow(['mollusks', line, row['catalogNumber'], 'review dataGeneralizations', ' | '.join(review)])

    notes = dict.fromkeys(r['conditionNote'] for r in (row, source) if r.get('conditionNote'))
    if any('datageneralizations' in notice.casefold() for notice in withheld):
        notes.clear()
    if notes:
        counts['specimenNotes'] += 1
    row['conditionNote'] = '\n'.join(notes)
    return bool(review) and not (explicit or withheld)


def museum_identification(row):
    """Some publishers supply only the individual Darwin Core name fields."""
    if name := row.get('scientificName') or row.get('verbatimIdentification'):
        return name
    if genus := row.get('genus'):
        species = row.get('specificEpithet')
        infra = row.get('infraspecificEpithet')
        return ' '.join(filter(None, (genus, species or ('sp.' if infra else ''), infra)))
    return row.get('family') or row.get('order') or row.get('class', '')


def read_verbatim(path, occurrences, *, details, collection=None, occurrence_ids=None):
    originals, supplements = {}, {}
    keep = list(SUPPLEMENTS)
    if collection in FOSSILS:
        keep.extend(field for fields in GEOLOGY.values() for field in fields)
    if collection == 'paleontology':
        keep.extend(['verbatimLocality', 'hasGeospatialIssues', *paleontology.COORDINATES])
    if collection == 'mollusks':
        keep.extend(['minimumDepthInMeters', 'maximumDepthInMeters', 'conditionNote'])
    combined = collection in {'mollusks', 'botany'}
    required = ['gbifID', 'catalogNumber']
    if occurrence_ids is not None:
        required.extend(['occurrenceID', 'typeStatus'])
    for _, row in specimen_rows(path, required, collection, gbif_ids=occurrences):
        key = row['gbifID']
        if occurrences[key] != row['catalogNumber'] or key in supplements:
            raise ValueError(f'{path.name}: conflicting verbatim record for gbifID {key}')
        datum = row.get('geodeticDatum', '')
        if combined and datum == 'WGS-84':
            datum = 'WGS84'
        if not restricted(row) and datum in {'WGS84', 'NAD83', 'not recorded (forced WGS84)'}:
            lat, lon = row.get('verbatimLatitude', ''), row.get('verbatimLongitude', '')
            if combined and not lat and not lon and (text := row.get('verbatimCoordinates')):
                lat, _, lon = text.removesuffix('; ,').translate(COORDINATE_UNITS).partition(',')
            pair = coordinate_pair(verbatim_axis(lat, 'NS'), verbatim_axis(lon, 'EW'))
            if combined and not pair and all(re.fullmatch(r'-?\d+\.\d+', part.strip()) for part in (lat, lon)):
                pair = coordinate_pair(lat, lon)
            if pair:
                originals[key] = (pair, datum)
        if occurrence_ids is not None:
            if occurrence_ids[key] != row['occurrenceID']:
                raise ValueError(f'{path.name}: conflicting occurrenceID for gbifID {key}')
            # Keep the interpreted Herps card intact. Only compare the original designation.
            supplements[key] = {'typeStatus': row['typeStatus']}
        elif details:
            # Never publish the raw extension. Keep a small allowlist for this join.
            fields = {k: row[k] for k in keep if row.get(k)}
            fields['name'] = museum_identification(row)
            supplements[key] = fields
        elif collection == 'paleontology':
            # Even a coordinates-only join must honor restrictions and conflicts.
            supplements[key] = {k: row[k] for k in (*paleontology.COORDINATES, 'locality', 'verbatimLocality',
                                'formation', 'member', 'bed', 'informationWithheld', 'dataGeneralizations')
                                if row.get(k)}
        elif collection == 'mollusks' and (restricted(row) or row.get('conditionNote')):
            # A sibling verbatim.txt can be detected without a configured details join.
            supplements[key] = {k: row[k] for k in ('informationWithheld', 'dataGeneralizations', 'conditionNote')
                                if row.get(k)}
    if (details or occurrence_ids is not None) and len(supplements) != len(occurrences):
        raise ValueError(f'{path.name}: missing {len(occurrences) - len(supplements)} verbatim records')
    return originals, supplements


def geography(row, originals, countries):
    geo = {key: row.get(key, '') for key in GEO.values()}
    if not geo['locality']:
        geo['locality'] = row.get('verbatimLocality', '')
    geo['country'] = geo['country'] or countries.get(row.get('countryCode'), row.get('countryCode', ''))
    pair = coordinate_pair(geo['decimalLatitude'], geo['decimalLongitude'])
    credit = ''
    if row.get('hasGeospatialIssues', '').lower() == 'true':
        geo['decimalLatitude'] = geo['decimalLongitude'] = ''
    elif pair and row['gbifID'] in originals and not restricted(row):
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


def taxon_fields(row, source, names, collection=None):
    scientific = source.get('name') or identification(row)
    genus = source.get('genus') or row.get('genericName') or row.get('genus', '')
    family = source.get('family') or row.get('family', '')
    if collection == 'paleobotany':
        # Informal museum labels such as "fern sp." belong on the card, not in the genus index.
        if not re.fullmatch(r'[A-Z][a-z-]+', genus):
            genus = row.get('genus', '')
        if family.lower() == 'unknown':
            family = row.get('family', '')
    rank = row.get('taxonRank', '').lower()
    species = row.get('species', '')
    accepted = species or row.get('genus', '')
    if rank == 'subspecies' and species:
        full = re.sub(r' \([A-Z][a-z-]+\) ', ' ', row.get('acceptedScientificName', ''))
        if match := re.match(re.escape(species) + r' ([a-z][a-z-]*)\b', full):
            accepted = match[0]
    if not accepted and rank in {'family', 'order', 'class', 'phylum', 'kingdom'}:
        accepted = row.get(rank, '')
    if source and not accepted:
        accepted = row.get('subfamily') or row.get('family') or row.get('order', '')
    binomial = ' '.join(scientific.split()[:2])
    if not genus and binomial.casefold() in names and len(binomial.split()) == 2:
        genus = binomial.split()[0]
    english = row.get('vernacularName') or source.get('vernacularName') or names.get(scientific.casefold())
    museum_species = ''
    if re.fullmatch(r"[A-Z][a-z-]+ [a-z'-]+ [a-z'-]+", scientific):
        english = english or names.get(binomial.casefold())
        if binomial.casefold() not in {species.casefold(), accepted.casefold()}:
            museum_species = binomial
    if not english and rank in {'species', 'subspecies', 'variety', 'form'} and collection not in FOSSILS:
        english = names.get(accepted.casefold()) or names.get(species.casefold())
    if not english and rank == 'genus' and re.fullmatch(r'\w+\s+sp\.?\s*\d*', scientific, re.I):
        english = names.get(genus.casefold())
    if accepted.casefold() == scientific.casefold():
        accepted = ''
    if species.casefold() in {scientific.casefold(), accepted.casefold()}:
        species = ''
    return english, {
        'Scientific name': scientific, 'Genus': genus, 'Family': family, 'Order': source.get('order', ''),
        'GBIF identification': accepted, 'Species': species, 'Museum species': museum_species,
        'GBIF genus': row.get('genus', '') if row.get('genus', '').casefold() != genus.casefold() else '',
        'GBIF family': row.get('family', '') if row.get('family', '').casefold() != family.casefold() else '',
    }


def specimen_date(row, source):
    date = source.get('eventDate') or row.get('eventDate') or row.get('verbatimEventDate')
    if date:
        start, _, end = date.partition('/')
        if start == end:
            return start
        # A missing year in the museum table can leave "-11-17" or "-04-".
        if match := re.fullmatch(r'-(\d\d)-(\d\d)?', date):
            return collection_date(['', match[1], match[2] or '']) + ' (year unknown)'
        return date
    return collection_date([row.get(k, '') for k in ('year', 'month', 'day')])


def collection_details(collection, row, source):
    result = {label: row.get(key, '') for label, key in DETAILS.items()}
    if not source.get('order') or source['order'].lower() == 'unknown':
        result['Order'] = row.get('order', '')
    if collection in FOSSILS:
        for label, keys in GEOLOGY.items():
            # GBIF drops many regional stages and historical terms during interpretation.
            interval = [source.get(key) or row.get(key, '') for key in keys]
            result[label] = ' – '.join(dict.fromkeys(value for value in interval if
                value.strip().upper() not in {'', 'NO DATA', 'UNKNOWN', 'NOT APPLICABLE'}))
    if collection == 'mollusks':
        low, high = (source.get(key) or row.get(key) for key in ('minimumDepthInMeters', 'maximumDepthInMeters'))
        if low and high:
            result['Depth'] = (low if low == high else f'{low} – {high}') + ' m'
        elif low or high:
            result['Depth'] = ('Minimum ' if low else 'Maximum ') + (low or high) + ' m'
        else:
            result['Depth'] = row.get('verbatimDepth') or (row['depth'] + ' m' if row.get('depth') else '')
        # This dataset's verbatimElevation contains terms like "Recent" and "Pliocene".
        result['Catalogue age'] = row.get('verbatimElevation', '')
        result['Elevation'] = row['elevation'] + ' m' if row.get('elevation') else ''
        result['Specimen note'] = row.get('conditionNote', '')
    return result


def fossil_type(row, source, fields):
    """Keep a holotype's published name and the catalogue's higher ranks together."""
    name = row['typifiedName'].strip()
    if name == row.get('species') and name == f"{row.get('genus')} {row.get('specificEpithet')}":
        fields.update({'Scientific name': name, 'Genus': row['genus'], 'Species': row['specificEpithet']})
        if fields['GBIF identification'] == name:
            fields['GBIF identification'] = ''
    for label in ('Geologic period', 'Geologic age'):
        start, end = GEOLOGY[label]
        term = row.get(start, '')
        regional = source.get(start) or source.get(end)
        if (term and term == row.get(end) and regional and regional in fields[label]
                and source.get(start, regional) == source.get(end, regional) and term.casefold() != regional.casefold()):
            fields[label] = f'{term} ({regional})'
    extra = {'gbif': row['gbifID']}
    article = row.get('associatedReferences', '')
    if re.fullmatch(r'https://[a-z-]+\.wikipedia\.org/wiki/[^\s|]+', article):
        extra['wikipedia'] = article
    publication = row.get('namePublishedInID', '')
    if re.fullmatch(r'https://doi\.org/10\.\d{4,9}/[^\s|]+', publication):
        extra['publication'] = publication
    notes = {label: row[key] for label, key in FOSSIL_SECTIONS.items() if row.get(key)}
    if notes:
        extra['sections'] = notes
    return extra if len(extra) > 1 else row['gbifID']


def import_gbif(collection, path, data_dir, report, groups, classify, *, reference,
                dataset_key=None, verbatim=None, omit_empty=False, legacy_schema=False,
                places_reference=None, collection_code=None, research_dir=None, classify_type=None):
    required = ['gbifID', 'catalogNumber', 'scientificName', 'preparations', 'decimalLatitude', 'decimalLongitude']
    companion = verbatim or path.with_name('verbatim.txt')
    if classify_type:
        required.append('typeStatus')
    occurrence_ids = {} if classify_type and (verbatim or companion.is_file()) else None
    if occurrence_ids is not None:
        required.append('occurrenceID')
    if dataset_key:
        required.append('datasetKey')
    if collection_code:
        required.extend(['institutionCode', 'collectionCode'])
    refs = ['egg', 'taxidermy', 'types', 'herp']
    if reference not in refs:
        refs.extend(['bird', 'mammal'])
    if places_reference:
        refs.append(places_reference)
    lookup = json.loads((REFERENCE / f'{places_reference or reference}-places.json').read_bytes())
    countries = lookup['countryNames']
    named_sites = {tuple(key): ((lat, lon), method) for key, lat, lon, method in lookup.get('namedSites', [])}
    names = json.loads((REFERENCE / f'{reference}-names.json').read_bytes())
    ids, occurrences, donors = Counter(), {}, []
    for line, row in specimen_rows(path, required, collection):
        if dataset_key and row['datasetKey'] != dataset_key:
            raise ValueError(f'{path.name} row {line}: expected dataset {dataset_key}, got {row["datasetKey"]}')
        if collection_code and (row['institutionCode'] != 'CM' or row['collectionCode'].casefold() != collection_code.casefold()):
            raise ValueError(f'{path.name} row {line}: expected CM {collection_code}')
        identifier = row['catalogNumber']
        ids[identifier.strip()] += 1
        key = row['gbifID']
        if not key.strip():
            raise ValueError(f'{path.name} row {line}: missing gbifID')
        if key in occurrences:
            raise ValueError(f'{path.name} row {line}: duplicate gbifID {key}')
        occurrences[key] = identifier
        if occurrence_ids is not None:
            if not row['occurrenceID'].strip():
                raise ValueError(f'{path.name} row {line}: missing occurrenceID for gbifID {key}')
            occurrence_ids[key] = row['occurrenceID']
        if row['decimalLatitude'] and row['decimalLongitude'] and not restricted(row):
            donors.append({k: row.get(k, '') for k in (*GEO.values(), 'verbatimLocality', 'countryCode', 'gbifID', 'hasGeospatialIssues')})
    if occurrence_ids is not None and len(set(occurrence_ids.values())) != len(occurrence_ids):
        raise ValueError(f'{path.name}: duplicate Herps occurrenceID, review archive before import')
    originals, sources = {}, {}
    if verbatim or companion.is_file():
        originals, sources = read_verbatim(companion, occurrences, details=bool(verbatim), collection=collection,
                                           occurrence_ids=occurrence_ids)
    del occurrences, occurrence_ids

    def donor_locations():
        for row in donors:
            # Repeated numbers must not move other records through the locality median.
            number = row['catalogNumber'].strip()
            if number and ids[number] == 1 and not restricted(sources.get(row['gbifID'], {})):
                yield geography(row, originals, countries)[0]

    places = CollectionLocations(donor_locations(), GEO, [], *(REFERENCE / f'{name}-places.json' for name in refs),
                                 describe_sources=not legacy_schema)
    del donors
    labels = list(LABELS) if legacy_schema else LABELS + EXTRA_LABELS
    if collection_code:
        labels += [*DETAILS, 'Verbatim preparation', 'Verbatim type status']
        if collection in FOSSILS:
            labels.extend(GEOLOGY)
        if collection == 'mollusks':
            labels.extend(['Depth', 'Catalogue age', 'Specimen note', 'GBIF country'])

    def columns(*names):
        return [labels.index(name) for name in names if name in labels]

    def writer(directory, search=()):
        return PreparationChunks(
            directory / collection, groups,
            columns('Collector', 'Preparator', 'Original locality', 'County', 'State/province', 'Country',
                    'GBIF country', 'Island', 'Island group', 'Water body', 'Continent', *GEOLOGY) + list(search),
            columns('Scientific name', 'Genus', 'GBIF genus', 'GBIF identification', 'Species', 'Museum species', 'Order'),
            family_columns=columns('Family', 'GBIF family'), genus_columns=columns('Genus', 'GBIF genus'))

    chunks = writer(data_dir)
    precise = None
    audit = None
    review_labels = paleontology.LABELS
    if collection == 'paleontology' and research_dir:
        research_dir.mkdir()
        if dataset_key == paleontology.DATASET and paleontology.AUDIT.is_file():
            audit = paleontology.OccurrenceAudit(path, paleontology.AUDIT, verbatim)
            review_labels = paleontology.AUDIT_LABELS
        precise = writer(research_dir, [len(labels) + review_labels.index(k)
                                        for k in paleontology.SEARCH_LABELS if k in review_labels])
    counts, methods, missing_names = Counter(), Counter(), Counter()
    locality_reviews = Counter()
    annotations = Counter(informationWithheld=0, geographicGeneralizations=0, review=0, specimenNotes=0)
    shared, additions = {}, []
    former_groups = {}

    def write_card(batch, separate, *args):
        if separate:
            additions.append((batch, args))
        else:
            batch.add(*args)

    for line, row in specimen_rows(path, required, collection):
        identifier = row['catalogNumber']
        gb = row['gbifID']
        if not identifier.strip():
            counts['missing identifier'] += 1
            report.writerow([collection, line, identifier, 'missing identifier', gb])
            continue
        repeated = ids[identifier.strip()] > 1
        if repeated:
            shared[gb] = row.get('occurrenceID', '')
            report.writerow([collection, line, identifier, 'shared catalogue number retained', gb])
        # Preserve the order and bytes of the audited base, including its existing holotype.
        append = gb in audit.restored if audit else repeated
        if append and not repeated:
            raise ValueError(f'Expected a shared catalogue number for {gb}')

        source = sources.pop(row['gbifID'], {})
        raw_status = source.get('typeStatus', '').strip()
        if classify_type:
            # The Herps join checks identity and status only. A nonempty source
            # would also switch on verbatim taxonomy and other card fallbacks.
            status, type_key = classify_type(row, source.pop('typeStatus', None))
        else:
            status = row.get('typeStatus', '').strip()
            if not collection_code:
                status = status or raw_status
            type_key = 'types' if status.casefold() == 'holotype' else None
        under_review = False
        if collection == 'mollusks':
            under_review = mollusk_annotations(row, source, line, report, annotations)
        if restricted(source):
            row['informationWithheld'] = 'true'
        if restricted(row):
            # The verbatim extension can be more specific than the public locality.
            source = {key: value for key, value in source.items() if key not in {'locality', 'country'}}
            row['verbatimLocality'] = ''
        if not row.get('countryCode') and not row.get('country') and not restricted(row):
            row['country'] = source.get('country', '')
        geo, credit = geography(row, originals, countries)
        if restricted(row):
            # Use only the published point, never refine or infer a withheld location.
            pair = coordinate_pair(geo['decimalLatitude'], geo['decimalLongitude'])
            method, origin = 'Published coordinates', 'original' if pair else 'unresolved'
            credit = ('Published position (catalogue wording under review)' if under_review
                      else 'Published position (withholding or generalization noted)')
        else:
            pair, method, origin, _ = places.resolve(geo)
            if not pair and not geo['country']:
                site = named_sites.get((normalize(row.get('higherGeography')), normalize(geo['locality'])))
                if site:
                    pair, method = site
                    origin = 'fallback'
        counts[origin] += 1
        if pair:
            methods[credit or method] += 1
        else:
            report.writerow([collection, line, identifier, origin, row.get('verbatimLocality') or geo['locality']])
        english, fields = taxon_fields(row, source, names, collection)
        holotype = type_key == 'types'
        preparation = row['preparations'] if collection_code else source.get('preparations') or row['preparations']
        key = type_key or classify(preparation)
        if type_key and not holotype:
            former_groups.setdefault(classify(preparation), []).append(identifier)
        fields.update({
            'Original locality': source.get('locality') or geo['locality'] or row.get('verbatimLocality', ''),
            'County': geo['county'], 'State/province': geo['stateProvince'],
            'Country': source.get('country') or geo['country'],
            'Continent': row.get('continent', '').replace('_', ' ').title(),
            'Collection date': specimen_date(row, source), 'Collector': row.get('recordedBy', ''),
            'Preparator': preparator(row), 'Sex': row.get('sex', ''), 'Life stage': row.get('lifeStage', ''),
            'Preparation': preparation, 'Type status': 'Holotype' if holotype else status,
            'Occurrence remarks': row.get('occurrenceRemarks', ''), 'Other catalogue numbers': row.get('otherCatalogNumbers', ''),
            'Island': row.get('island', ''), 'Water body': row.get('waterBody', ''),
            'Elevation': row.get('verbatimElevation') or (row['elevation'] + ' m' if row.get('elevation') else ''),
        })
        if collection_code:
            fields.update(collection_details(collection, row, source))
            # Restoring a museum country such as "UK" must not remove "United Kingdom" from search.
            if collection == 'mollusks' and fields['Country'] != geo['country']:
                fields['GBIF country'] = geo['country']
            if source.get('preparations') and source['preparations'] != preparation:
                fields['Verbatim preparation'] = source['preparations']
            if raw_status and raw_status.casefold() != status.casefold():
                fields['Verbatim type status' if status else 'Type status'] = raw_status
        if origin == 'original':
            fields['Coordinates from'] = credit
            fields['Coordinate uncertainty (m)'] = row.get('coordinateUncertaintyInMeters', '')
            fields['Georeference remarks'] = row.get('georeferenceRemarks', '')
        extra = row['gbifID']
        if collection in FOSSILS and holotype and row.get('typifiedName') and not restricted(row):
            extra = fossil_type(row, source, fields)
        if not english:
            missing_names[fields['Scientific name']] += 1
        point = [pair[1], pair[0]] if pair else None
        description = method if origin == 'fallback' else ''
        # Freeze the original card and point before adding any research fields.
        write_card(chunks, append, key, identifier, point, extra, english or '', description,
                   [fields.get(k, '') for k in labels])
        if precise:
            review = None
            if audit:
                estimate, caption, *details = audit.take(row, line)
                if not restricted(row):
                    fields.update(zip(review_labels, details, strict=True))
                    info = json.loads(fields['Georeferencing details'] or '{}')
                    if info.get('unmapped'):
                        if estimate is not None or fields['Map coordinates'] or info.get('area') or info.get('radius'):
                            raise ValueError(f'Unexpected coordinates for unmapped occurrence at row {line}')
                        point, description = None, ''
                    elif estimate is not None:
                        if origin == 'original' or not paleontology.lookup_allowed(row, source):
                            raise ValueError(f'Cannot apply a research estimate at row {line}')
                        point, description = estimate, caption
                    if info.get('status'):
                        coordinate_text = f'{point[1]}, {point[0]}' if point else ''
                        if fields['Map coordinates'] != coordinate_text or (info['status'] == 'unresolved' and point):
                            raise ValueError(f'Atlas coordinate disagrees with the return at row {line}')
                    locality_reviews[caption or ('Catalogue' if origin == 'original' else 'Unresolved')] += 1
            elif not restricted(row):
                if origin == 'original':
                    fields['Coordinates from'] = credit or 'Catalogue coordinates via GBIF'
                else:
                    review = paleontology.lookup(row, source)
            if review:
                locality_reviews[review.scale] += 1
                fields['Locality review'] = review.note
                fields['Locality sources'] = review.sources
                if review.point:
                    point = list(reversed(review.point))
                    description = 'Research estimate · ' + review.scale
            write_card(precise, append, key, identifier, point, extra, english or '', description,
                       [fields.get(k, '') for k in (*labels, *review_labels)])

    def finish(batch):
        result = batch.finish()
        if omit_empty:
            result = {k: g for k, g in result.items() if g['count'] or k in {'types', 'other'}}
        for group in result.values():
            group['downloadBytes'] = sum((batch.directory / name).stat().st_size for name in group['files'])
        return result

    groups = finish(chunks)
    schema = {'labels': labels, 'speciesField': 0, 'groups': groups}
    if former_groups:
        schema['formerGroups'] = former_groups
    if audit:
        audit.check(schema)
    if additions:
        if precise:
            precise.finish()
        for batch, args in additions:
            batch.add(*args)
        groups = schema['groups'] = finish(chunks)
    if shared:
        schema['sharedNumbers'] = shared
    for name, count in sorted(missing_names.items()):
        report.writerow([collection, '', '', 'English name unresolved', f'{name} ({count} records)'])
    summary = {'source': str(path), 'rows': ids.total(), 'searchable': sum(g['count'] for g in groups.values()),
               'mapped': sum(g['mapped'] for g in groups.values()), 'unmapped': counts['unresolved'],
               'counts': dict(counts), 'sharedNumberRows': len(shared),
               'positions': dict(methods), 'withoutCommonName': missing_names.total(),
               'preparations': {group['name']: group['count'] for group in groups.values()}}
    if collection == 'mollusks':
        summary['annotations'] = dict(annotations)
    if precise:
        private = finish(precise)
        for group in private.values():
            group['files'] = [(precise.directory / name).rename(precise.directory / ('precise-' + name)).name
                              for name in group['files']]
        alternate = dict(labels=[*labels, *review_labels], speciesField=0, groups=private,
                         locationMode='precise', basePaleontology=paleontology.fingerprint(schema))
        if shared:
            alternate['sharedNumbers'] = shared
        (research_dir / 'schema.json').write_text(json.dumps(alternate, ensure_ascii=False), encoding='utf-8')
        summary['preciseMapped'] = sum(g['mapped'] for g in private.values())
        summary['localityReviews'] = dict(locality_reviews)
    return schema, summary
