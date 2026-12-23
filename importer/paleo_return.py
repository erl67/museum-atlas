"""Compile an explicitly selected, hash-pinned CM Atlas return into a local display ledger.

The scientific checkout stays read-only. There is no geocoding, case matching or
reuse of earlier display choices here. A subsequent import still checks the
companion export and the regenerated base fingerprint.
"""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path

from . import paleontology as paleo
from .paleo_audit import digest, links, packed, position, read_csv

COLLECTION = 'CM_Vertebrate_Paleontology'
OWNER = '1271928639'
COUNTY = '4455689773'


def require(test, message):
    if not test:
        raise ValueError(message)


def verify(root, pins):
    pointer = root / 'research/atlas_exports/current.json'
    require(digest(pointer) == pins['pointerSHA256'], 'Unexpected current pointer')
    head = json.loads(pointer.read_bytes())
    version = pins['checkpoint']
    folder = pointer.parent / version
    path = folder / 'manifest.json'
    require(head['checkpoint'] == version and head['manifest'] == path.relative_to(root).as_posix()
            and head['sha256'] == digest(path) == pins['manifestSHA256'], 'Unexpected research manifest')
    m = json.loads(path.read_bytes())
    raw = root / 'data/raw' / (COLLECTION + '.csv')
    output = root / 'output' / COLLECTION / version
    result = folder / (COLLECTION + '_Atlas_Return.jsonl.gz')
    require(m['schema'] == 'cm-atlas-return-v1' and m['datasetKey'] == paleo.DATASET
            and m['checkpoint'] == version and m['scientificDirectory'] == output.relative_to(root).as_posix()
            and m['returnFile'] == result.name and m['returnSHA256'] == pins['returnSHA256'] == digest(result)
            and m['rawSHA256'] == digest(raw), 'Wrong release inputs')
    require(pins['edition'] == 'precise' and pins['authorizedSuppliedGBIF'] == OWNER
            and pins['authorizedFor'] == 'public-package-review'
            and head['importReady'] is m['importReady'] is False and m['internalOnly'] is True,
            'Expected separately authorized Atlas preparation from the sealed internal export')
    require(m['reviewedOccurrences'] == m['rows'] == 84309 and m['types'] == 491
            and m['completedPairs'] == m['pairs'] == 3758 and not m['pendingPairs']
            and m['dispositions']['pending'] == 0, 'Research is incomplete')
    for directory, key in ((root, 'caseFiles'), (output, 'products')):
        for name, expected in m[key].items():
            source = (directory / name).resolve()
            require(source.is_relative_to(directory.resolve()) and digest(source) == expected,
                    f'Changed research input {name}')
    require(m['reviewSHA256'] == m['products'][COLLECTION + '_Georeferencing_Review.csv']
            and m['reviewBatches'] == len(m['caseFiles'])
            and all(m['snapshotFiles']['inputs/' + k] == h for k, h in m['caseFiles'].items()),
            'Unexpected research file inventory')
    return m, raw, result


def base_index(data=None):
    data = data or paleo.REFERENCE.parent / 'dist/data'
    schema = json.loads((data / 'records.json').read_bytes())['paleontology']
    require(not set(schema['labels']).intersection(paleo.AUDIT_LABELS), 'Expected Encumbered base')
    records = {}
    for layer, group in schema['groups'].items():
        for name in group['files']:
            path = data / 'paleontology' / name
            require(name == digest(path)[:24]+'.json.gz', f'Invalid base chunk {name}')
            with gzip.open(path) as src:
                _, rows, _ = json.load(src)
            for number, x, y, extra, *_ in rows:
                gb = extra['gbif'] if isinstance(extra, dict) else extra
                require(gb not in records, f'Duplicate base ID {gb}')
                records[gb] = number, layer, [x, y] if x is not None else None
    return paleo.fingerprint(schema), records


def project_text(text):
    """Remove administrative wording from display copy, retaining geographic qualifications."""
    return (text.replace('The internal position represents', 'The marker represents')
            .replace('Use only the named jurisdiction with internal review.', 'Only the county is known.')
            .replace('Internal town-level hypothesis only. Human remains. No mound location or public release.',
                     'The town vicinity is a tentative reference. The burial location is unknown.')
            .replace('Independent interpolation reproduces the Atlas candidate.', '')
            .replace('Replace the original Atlas county approximation with this tract.', '')
            .replace('No tie to the Atlas landmark to the northwest.', 'The landmark to the northwest is unconfirmed.')
            .replace('Independent historical and specimen cross-check, locality withheld from estimation pending evidence',
                     'Historical accounts and specimen records leave the locality uncertain.')
            .removesuffix(' Provisional interpretation.').strip())


def card(row):
    """Project only public-facing fields. Exclude budgets, internal claims, holds and hidden links."""
    gb, action = row['gbifID'], row['internalDisplay']
    status, origin, selection = row['status'], row['origin'], row['selection']
    shown = links([(s['title'], s['url']) for s in row['sources'] if s['showOnCard']])
    mapped = action in ('use_selected', 'keep_base')
    info = dict(status=status, scope=row['scope'], confidence=row['confidence'],
                method=project_text(row['method']))
    if row['disputed']:
        info['conflict'] = True
    title = 'Research estimate'
    note = project_text(row['cardNote'])
    evidence = project_text(row['specimenEvidence'])
    aliases = list(row['aliases'])
    if gb == OWNER:
        title = 'Supplied coordinates'
        note = ('The project owner supplied this position separately for CM 84. The published accounts support '
                'the association with Sheep Creek, Quarry D. They do not establish this exact point. '
                'Hatcher’s field-book reference and plate disagree on the quarry letter.')
        info['method'] = 'Converted from degrees, minutes and seconds. WGS 84 is assumed for display.'
        evidence = ''
    elif gb == COUNTY:
        note = ('The marker represents Doddridge County, West Virginia. The link between this specimen and '
                'the Harvard cast is provisional. The cast record masks the finer locality.')
        info['method'] = 'County reference point and extent from US Census boundaries.'
        evidence = ''
    elif origin == 'catalogue':
        note = ('The catalogue supplies this position. The coordinates fall in Moon Township, while a later '
                'account names Robinson Township. The original datum and positional uncertainty are unknown.')
    elif gb == '1271930932' and 'historical name for Farrell' in row['rationale']:
        aliases.append('South Sharon / Farrell')
    if evidence and evidence not in note and note not in evidence:
        info['evidence'] = evidence
    coords, point, caption = '', None, ''
    if mapped:
        require(shown and selection and origin in ('supplied', 'research', 'catalogue'), f'No public basis {gb}')
        lat, lon = selection['latitude'], selection['longitude']
        coords = f'{lat}, {lon}'
        if action == 'use_selected':
            point = [lon, lat]
        if selection['radiusM'] is not None:
            info['radius'] = selection['radiusM']
        if action == 'use_selected':
            scale = 'Quarry D' if gb == OWNER else 'County' if gb == COUNTY else info['scope']
            caption = title + ' · ' + scale
        if row['widerArea']:
            area = row['widerArea']
            info['area'] = [area['longitude'], area['latitude'], area['radiusM']]
    else:
        require(action == 'unmapped' and status in ('provisional', 'unresolved'), f'Invalid suppression {gb}')
        info['unmapped'] = True
        if status == 'provisional':
            note = note + ' The available evidence cannot establish a reliable uncertainty radius for a map point.'
    require(note and info['scope'], f'Missing card text {gb}')
    return [point, caption, note, packed(shown) if shown else '', row['interpretedLocality'],
            row['parentLocality'], ' / '.join(dict.fromkeys(aliases)), coords, packed(info)]


def validate(row, source, index, base, pins):
    gb = source['gbifID']
    status, action, pos = row['status'], row['internalDisplay'], row['selection']
    require(row['sourceRow'] == index and row['checkpoint'] == pins['checkpoint']
            and row['schema'] == 'cm-atlas-return-v1' and source['datasetKey'] == paleo.DATASET
            and all(row[k] == source[k] for k in ('gbifID', 'occurrenceID', 'catalogNumber', 'verbatimLocality'))
            and not row['decisionID'].startswith('OPEN/') and row['method'] != 'Awaiting review',
            f'Unmatched or pending occurrence at row {index}')
    require(not source['informationWithheld'] and not source['dataGeneralizations']
            and source['hasGeospatialIssues'].lower() != 'true', f'Source flags require review {gb}')
    require(row['atlasTarget'] == ('specimen' if base else 'collection')
            and (action == 'no_card') == (base is None), f'Route mismatch {gb}')
    require((status == 'unresolved') == (pos is None) and row['scope']
            and status in ('accepted', 'provisional', 'unresolved'), f'Incomplete decision {gb}')
    if pos:
        pair = position(pos['longitude'], pos['latitude'])
        require(pos['datum'] == 'WGS84' and pair and pos['budgetOrReason']
                and (pos['radiusM'] > 0 if pos['radiusM'] is not None else status == 'provisional'),
                f'Invalid uncertainty or datum {gb}')
        require((list(pair) == pins['suppliedLonLat']) == (gb == OWNER), f'Incorrect supplied grid {gb}')
    if not base:
        return
    require(base[0] == row['catalogNumber'] and (base[1] == 'types') ==
            (source['typeStatus'].strip().casefold() == 'holotype'), f'Catalogue mismatch {gb}')
    if gb == OWNER:
        require(row['catalogNumber'] == '84' and status == 'provisional' and row['origin'] == 'supplied'
                and pos['radiusM'] is None and action == 'use_selected', 'CM 84 provenance mismatch')
    elif gb == COUNTY:
        require(row['catalogNumber'] == '91255' and status == 'provisional' and action == 'use_selected'
                and row['scope'] == 'Administrative region' and 'Doddridge County' in row['interpretedLocality']
                and pos['radiusM'] == 24000 and list(pair) == pins['countyLonLat']
                and not row['aliases'] and not row['widerArea']
                and all('mcz.harvard.edu' not in s['url'] for s in row['sources'] if s['showOnCard']),
                'Masked cast locality requires county-level display')
    elif action == 'keep_base':
        require(gb == '1271996778' and row['origin'] == 'catalogue' and base[2] == list(pair)
                and pair == position(source['decimalLongitude'], source['decimalLatitude']),
                f'Unexpected catalogue coordinate {gb}')
    elif action == 'use_selected':
        require(row['origin'] == 'research' and pos and pos['radiusM'] and paleo.lookup_allowed(source, {}),
                f'Unsupported selection {gb}')
    else:
        require(action == 'unmapped' and (not pos or pos['radiusM'] is None), f'Unexpected map action {gb}')


def restored_card(row, source):
    """Apply the separately requested routing change to r15's former collection-only rows."""
    gb, pos = row['gbifID'], row['selection']
    require(row['checkpoint'] == '2026-12-22-r15' and row['internalDisplay'] == 'no_card'
            and row['atlasTarget'] == 'collection' and source['typeStatus'].casefold() != 'holotype'
            and paleo.lookup_allowed(source, {}), f'Unexpected restoration {gb}')
    require((pos and row['origin'] == 'research' and pos['radiusM'] and row['status'] in ('accepted', 'provisional'))
            or (not pos and row['status'] == 'unresolved' and row['origin'] == 'none'),
            f'Unusable restoration decision {gb}')
    # Preserve the scientific decision and original return. Keep old routing instructions
    # and internal identity work notes out of visitor-facing copy.
    note = row['cardNote']
    if 'Keep excluded from Atlas catalogue routing.' in note:
        note = 'This estimate applies only to the occurrence at ' + row['interpretedLocality'] + '.'
    return card(dict(row, internalDisplay='use_selected' if pos else 'unmapped',
                     cardNote=note, specimenEvidence=''))


def compile_return(root, verbatim, pins, output, *, base_data=None, restore=False):
    manifest, raw, result = verify(root, pins)
    key, base = base_index(base_data)
    require(key == manifest['basePaleontology'], 'Base data no longer match r15')
    require(digest(verbatim) == pins['verbatimSHA256'], 'Verbatim file changed')
    entries, cards, seen, ids = {}, {}, set(), set()
    actions, counts, layers = Counter(), Counter(), Counter()
    numbers, restored = Counter(), {}
    with gzip.open(result, 'rt', encoding='utf-8') as stream:
        for i, (source, line) in enumerate(zip(read_csv(raw), stream, strict=True), 2):
            r = json.loads(line)
            gb = source['gbifID']
            old = base.pop(gb, None)
            validate(r, source, i, old, pins)
            require(gb and gb not in seen and r['occurrenceID'] and r['occurrenceID'] not in ids,
                    f'Duplicate source key {gb}')
            seen.add(gb)
            ids.add(r['occurrenceID'])
            numbers[r['catalogNumber']] += 1
            actions[r['internalDisplay']] += 1
            counts[r['status']] += 1
            layers[old[1] if old else 'excluded'] += 1
            if old:
                idx = cards.setdefault(packed(card(r)), len(cards))
                entries[gb] = [i, r['occurrenceID'], r['catalogNumber'], idx]
            elif restore:
                restored[gb] = [i, r['occurrenceID'], r['catalogNumber'], restored_card(r, source)]
    require(not base and len(seen) == manifest['rows'] and len(entries) == 84284
            and counts == Counter(manifest['dispositions']) and layers == manifest['occurrencesByLayer']
            and actions == manifest['internalDisplay'] and actions['no_card'] == 25,
            'Return differs from the scientific checkpoint')
    if restore:
        require(len(restored) == 25 and all(numbers[v[2]] == 2 for v in restored.values())
                and sum(v[3][0] is not None for v in restored.values()) == 24,
                'Unexpected coverage of restored catalogue numbers')
        for gb, (i, occ, number, display) in restored.items():
            entries[gb] = [i, occ, number, cards.setdefault(packed(display), len(cards))]
    data = dict(rawSHA256=manifest['rawSHA256'], basePaleontology=key, entries=entries,
                cards=[json.loads(c) for c in cards], checkpoint=manifest['checkpoint'],
                returnSHA256=manifest['returnSHA256'], verbatimSHA256=pins['verbatimSHA256'])
    if restore:
        data['restored'] = sorted(restored)
    output.write_bytes(gzip.compress(packed(data).encode(), compresslevel=6, mtime=0))
    print(manifest['checkpoint'], counts, actions, len(entries), 'entries,', len(cards), 'cards', digest(output))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('root', 'verbatim', 'pins', 'output'):
        parser.add_argument(name, type=Path)
    parser.add_argument('--base-data', type=Path, help='Frozen pre-restoration Encumbered data directory')
    parser.add_argument('--restore-shared-numbers', action='store_true', help='Restore the 25 r15 catalogue conflicts')
    args = parser.parse_args()
    compile_return(args.root, args.verbatim, json.loads(args.pins.read_bytes()), args.output,
                   base_data=args.base_data, restore=args.restore_shared_numbers)
