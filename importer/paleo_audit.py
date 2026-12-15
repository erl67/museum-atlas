"""Reconcile an occurrence review with a frozen Precise release. No network or publication."""
import argparse
import csv
import gzip
import hashlib
import json
import math
import re
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from . import paleontology as paleo

ROOT = paleo.REFERENCE.parent
MATCH = {
    'gbifID': 'gbifID', 'occurrenceID': 'occurrenceID', 'catalogNumber': 'Catalogue Number',
    'verbatimLocality': 'Original Locality', 'countryCode': 'Country Code',
    'stateProvince': 'State or Province', 'county': 'County', 'formation': 'Formation',
    'member': 'Member', 'bed': 'Bed', 'scientificName': 'Scientific Name', 'typeStatus': 'Type Status',
    'recordedBy': 'Recorded By', 'eventDate': 'Event Date', 'fieldNumber': 'Field Number',
}
ANALYSIS = {
    'Recommended Latitude': 'Latitude', 'Recommended Longitude': 'Longitude',
    'Recommended Uncertainty (m)': 'Radius (m)', 'Research Source IDs': 'Source IDs',
    'Confidence': 'Confidence', 'Review Outcome': 'Outcome',
}
PREFIX = 'Research estimate · '
# Working directions, access decisions and individual QA annotations stay in the local ledger.
WORKFLOW = re.compile(
    r'\b(?:suppress\w*|held|holds?|publicat\w* review|map links?|sensitive|sensitivity|embargo|'
    r'confidential|private|restricted|access|internal|review\w*|quarantin\w*|recheck|batch|withh\w*|'
    r'publish|approval|release|snapshot|row[s]?|supplied|pending|unpublish\w*|workbook|export|'
    r'original object|ledger|project file|shared cent(?:er|re)|source table|data entry|do not|'
    r'file on|\.csv|\.json|local file|permissions?|registry|identifier audit|next step|'
    r'locality strings|geographically labelled strings|input|flagged as|national vertebrate index|'
    r'original voucher|processing queue|source identification|candidate only|lexical hit|'
    r'Bayet ownership|in this file|preparation in the catalogue|flag the|no transfer)\b|'
    r'^(?:Reject|Retain|Check|Keep|Compare|Resolve|Verify|Audit|Confirm|Include|Use|Treat|Preserve|'
    r'Apply|Allow|Avoid|Distinguish|Require|Exclude|Follow|Test|Search|See|Request|Reconcile|'
    r'Await|Separate|Add|Investigate|Consider|Place|Prefer|Consult|Crosswalk|Map|Round|Select|'
    r'Read|Modern administrative match)\b', re.I)


def packed(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False)


def read_csv(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        yield from csv.DictReader(stream)


def unique(rows, key):
    result = {}
    for row in rows:
        k = key(row)
        if not k or k in result:
            raise ValueError(f'Duplicate or missing audit key {k}')
        result[k] = row
    return result


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def prior_cards(directory, base):
    schema = json.loads((directory / 'records.json').read_bytes())['paleontology']
    if schema.get('basePaleontology') != base:
        raise ValueError('Previous research and base releases do not match')
    labels = schema['labels']
    cols = [labels.index(k) for k in ('Original locality', *paleo.LABELS)]
    cards = {}
    for group in schema['groups'].values():
        for name in group['files']:
            path = directory / 'paleontology' / name
            if name != f'precise-{digest(path)[:24]}.json.gz':
                raise ValueError(f'Previous chunk failed validation: {name}')
            strings, rows, _ = json.loads(gzip.decompress(path.read_bytes()))
            for number, x, y, obj, _, method, *fields in rows:
                key = obj['gbif'] if isinstance(obj, dict) else obj
                if key in cards:
                    raise ValueError(f'Duplicate occurrence in previous release {key}')
                cards[key] = (number, (x, y) if x is not None else None, strings[method],
                              *(strings[fields[i]] for i in cols))
    return cards


def distance(a, b):
    """Great-circle distance in metres for screening. Both points use GeoJSON order."""
    if a is None or b is None:
        return None
    x, y, u, v = map(math.radians, (*a, *b))
    h = math.sin((v-y)/2)**2 + math.cos(y)*math.cos(v)*math.sin((u-x)/2)**2
    return round(12742018 * math.asin(math.sqrt(min(1, h))))


def position(lon, lat):
    if lon == lat == '':
        return None
    if not paleo.coordinate_pair(lat, lon):
        raise ValueError(f'Invalid WGS 84 point: {lat}, {lon}')
    return float(lon), float(lat)


def validate(row, r, i, analysis, sources):
    if (int(r['Source Row']) != i or row['datasetKey'] != paleo.DATASET or
            any(row[k] != r[v] for k, v in MATCH.items())):
        raise ValueError(f'GBIF identity or locality mismatch on source row {i}')
    if (any(r[k] != analysis[v] for k, v in ANALYSIS.items()) or
            set(r['Research Source IDs'].split(', ')) != sources):
        raise ValueError(f'Inconsistent investigation evidence on source row {i}')
    point = position(r['Recommended Longitude'], r['Recommended Latitude'])
    radius = int(r['Recommended Uncertainty (m)'] or 0)
    if point:
        if (radius <= 0 or not sources - {'S0'} or r['Review Outcome'] != 'Georeferenced to parent locality'
                or not paleo.lookup_allowed(row, {})):
            raise ValueError(f'Unsupported position on source row {i}')
    elif radius or r['Review Outcome'] == 'Georeferenced to parent locality':
        raise ValueError(f'Incomplete position on source row {i}')
    return point, radius


def citation(r):
    title = r['Title'].strip()
    year = r['Publication year']
    if re.fullmatch(r'\d{4}', year) and year not in title:
        title += ' (' + year + ')'
    return title, r['Source URL']


def links(*lists):
    result = {}
    for items in lists:
        for title, url in items:
            parsed = urlsplit(url)
            if (not title or parsed.scheme != 'https' or not parsed.hostname or parsed.username
                    or parsed.password or any(c.isspace() for c in url)):
                raise ValueError(f'Invalid locality reference {title!r}')
            result.setdefault(url, title)
    return [[title, url] for url, title in result.items()]


@lru_cache(maxsize=10000)
def narrative(text, citations):
    # Convert references to the numbering on this card. Avoid breaking at fig., p., initials, etc.
    sentences = re.split(r'(?<!\bfig\.)(?<!\bp\.)(?<!\bsec\.)(?<!\bno\.)(?<!\b[A-Z]\.)(?<=\.) (?=[A-Z])',
                         text.split(' • ')[0])
    parts = [s for s in sentences if not WORKFLOW.search(s)]
    note = re.sub(r'\bS0\b', 'the catalogue', ' '.join(parts)).replace('The the catalogue', 'The catalogue').strip()
    for code, number in citations:
        note = re.sub(r'\b' + re.escape(code) + r'\b', f'[{number}]', note)
    return note


@lru_cache(maxsize=4096)
def technique(method):
    """Describe the evidence used, leaving workflow directions out of the public view."""
    for pattern, label in (
        ('affine|georectif|graticule|map registration|georegis', 'Published map aligned to geographic reference points'),
        ('PLSS|cadastral|survey section', 'Published locality matched to land survey boundaries'),
        ('drainage|hydrograph', 'Mapped stream course or drainage area'),
        ('LAU polygon|county boundar|Census polygon', 'Historical place name matched to administrative boundaries'),
        ('distance and compass|bearing|offset', 'Distance and direction from a mapped landmark'),
        ('field.number|project code|station list|field tag', 'Field identifiers matched to published localities'),
        ('topographic|quadrangle', 'Historical locality compared with topographic maps'),
        ('geology and survey', 'Locality and geology compared with survey or gazetteer records'),
        ('stratigraphic context', 'Published locality and rock units compared with geographic references'),
        ('collecting district|regional topography', 'Field records compared with local landforms'),
    ):
        if re.search(pattern, method, re.I):
            return label
    return ''


def reconcile(r, old, registry, books, point, radius, rule):
    """An uncertainty belongs to one centre. Never transfer it to another point."""
    _, previous, method, _, prev_note, prev_sources = old
    old_estimate = method.startswith(PREFIX)
    supplied = bool(r['Original Latitude'])
    conflict = r['Review Outcome'] == 'Conflicting evidence' or rule.get('conflict', False)
    decision = rule.get('use', 'audit' if point else 'prior' if old_estimate else 'catalogue' if supplied else 'base')
    if decision in ('audit', 'prior') and not (point if decision == 'audit' else old_estimate):
        raise ValueError('Missing evidence for chosen point')
    if decision == 'audit':
        final = point
        caption = PREFIX + r['Geographic Resolution']
    elif decision == 'prior':
        final, caption = previous, method
        if conflict:
            caption = 'Disputed location · ' + method.removeprefix(PREFIX)
    elif decision in ('catalogue', 'base'):
        final, caption = previous, ''
    elif decision in ('corrected', 'provided'):
        final = position(rule['longitude'], rule['latitude'])
        caption = rule['caption']
        if decision == 'corrected' and conflict and caption.startswith(PREFIX):
            caption = 'Disputed location · ' + caption.removeprefix(PREFIX)
    else:
        raise ValueError(f'Unknown decision: {decision}')
    if supplied and (decision != 'catalogue' or final != position(r['Original Longitude'], r['Original Latitude'])):
        raise ValueError('Catalogue coordinates changed')
    ref_ids = rule.get('refs', r['Research Source IDs'].split(', '))
    cited = {k: books[k] for k in ref_ids if k != 'S0'}
    previous_links = json.loads(prev_sources or '[]') if decision in ('prior', 'base') else []
    refs = links(previous_links, rule.get('links', []), cited.values())
    if caption and (not final or not refs):
        raise ValueError('Missing point or sources for a research estimate')
    nums = {url: n for n, (_, url) in enumerate(refs, 1)}
    markers = tuple((k, nums[url]) for k, (_, url) in cited.items())
    place = r['Interpreted Locality'] if point else ''
    parent = registry['Parent locality'] if point else ''
    aliases = registry['Historical aliases'] if point else ''
    if ' — ' in place and place.split(' — ')[0] == r['Original Locality'].split(' | ')[-1]:
        place = place.split(' — ', 1)[1]
    place = rule.get('place', place).removesuffix(', internal sites represented')
    parent = rule.get('parent', parent)
    if parent.casefold() == place.casefold():
        parent = ''
    aliases = rule.get('aliases', aliases)
    info = {}
    if decision == 'audit':
        info.update(radius=radius, confidence=r['Confidence'])
        if method_name := technique(r['Georeferencing Method']):
            info['method'] = method_name
    elif decision == 'prior' and point:
        info['area'] = [*point, radius]
    elif decision == 'corrected':
        info.update(radius=rule['radius'], confidence=rule['confidence'])
    if conflict:
        info['conflict'] = True
    evidence = narrative(r['Georeferencing Remarks'], markers)
    if decision == 'prior' and not conflict:
        note = prev_note
    elif decision == 'catalogue':
        note = 'The catalogue supplies this point. Its exact position has not been independently confirmed.'
    elif decision == 'base':
        note = prev_note if prev_note != paleo.UNRESOLVED.note else ''
        note = note or evidence or 'The available evidence does not establish a more specific location.'
    elif conflict:
        note = evidence or 'The catalogue and published evidence disagree about the collecting area.'
    else:
        note = evidence
    note = rule.get('note', note)
    if rule.get('method'):
        info['method'] = rule['method']
    if decision == 'audit' and r['Specimen Evidence']:
        specific = narrative(r['Specimen Evidence'], markers)
        if (40 <= len(specific) < 380 and specific not in note and
                re.search(r'(?<!\d)' + re.escape(r['Catalogue Number']) + r'(?!\d)', specific)):
            info['evidence'] = specific
    if decision == 'audit' and not (note or info.get('method')):
        info['method'] = 'Point and radius based on the documented collecting area'
    coordinate_text = f'{final[1]}, {final[0]}' if final else ''
    card = [final if caption else None, caption, note, packed(refs) if refs else '', place, parent,
            aliases, coordinate_text, packed(info) if info else '']
    return decision, final, card


def values(point):
    return (point[1], point[0]) if point is not None else ('', '')


def compile_audit(directory, raw, prior, rules_path, output):
    rules = json.loads(rules_path.read_bytes())
    raw_hash = digest(raw)
    if raw_hash != rules['rawSHA256']:
        raise ValueError('Unexpected GBIF snapshot')
    files = {key: directory / f'{directory.name}_{key}.csv' for key in (
        'Georeferencing_Review', 'Research_Sources', 'Locality_Registry',
        'Uncertainty_Analysis', 'Evidence_Associations')}
    hashes = {k: digest(p) for k, p in files.items()}
    if hashes != rules['files']:
        raise ValueError('Audit files changed. Check the review decisions against the new files.')
    def rows(name):
        return read_csv(files[name])
    def key(r):
        return r['Locality ID'], r['Investigation ID']
    stations = unique(rows('Locality_Registry'), lambda r: r['Locality ID'])
    analyses = unique(rows('Uncertainty_Analysis'), key)
    books = {k: citation(r) for k, r in unique(rows('Research_Sources'), lambda r: r['Source ID']).items()}
    evidence = defaultdict(set)
    for entry in rows('Evidence_Associations'):
        evidence[key(entry)].add(entry['Source ID'])
    base = json.loads((ROOT / 'dist/data/records.json').read_bytes())['paleontology']
    fingerprint = paleo.fingerprint(base)
    previous = prior_cards(prior, fingerprint)
    occurrences, cards, investigations, totals = {}, {}, Counter(), Counter()
    output.mkdir(parents=True, exist_ok=True)
    applied, seen = set(), set()
    with (output / 'comparison.csv').open('w', encoding='utf-8-sig', newline='') as handle:
        log = csv.writer(handle)
        log.writerow(['sourceRow', 'gbifID', 'occurrenceID', 'catalogNumber', 'originalLocality',
                      'registryID', 'investigationID', 'priorLat', 'priorLon', 'priorMethod', 'auditLat',
                      'auditLon', 'auditRadiusM', 'auditConfidence', 'auditOutcome', 'auditLocality',
                      'auditSources', 'priorToAuditM', 'finalLat', 'finalLon', 'priorToFinalM', 'decision',
                      'finalMethod', 'flags', 'reason', 'identityCheck', 'mixedContext', 'priorSources', 'finalSources'])
        for i, (row, r) in enumerate(zip(read_csv(raw), rows('Georeferencing_Review'), strict=True), 2):
            gb = row['gbifID']
            rid, case = r['Locality Registry ID'], r['Investigation ID']
            investigations[rid, case] += 1
            if not gb or gb in seen:
                raise ValueError(f'Duplicate GBIF identifier {gb}')
            seen.add(gb)
            point, radius = validate(row, r, i, analyses[rid, case], evidence[rid, case])
            old = previous.pop(gb, None)
            if bool(old) != (r['Atlas Target'] == 'Specimen') or old and row['catalogNumber'] != old[0]:
                raise ValueError(f'Unexpected Atlas identity for {gb}')
            flags = []
            if r['Identity Check']:
                flags.append('identity')
            if r['Mixed Context Check']:
                flags.append('mixed context')
            if r['Review Outcome'] == 'Conflicting evidence':
                flags.append('conflict')
            if old:
                _, old_point, old_method, locality, _, old_links = old
                if locality.split() != r['Original Locality'].split():
                    flags.append('verbatim differs')
                delta = distance(old_point, point)
                rule = {}
                for label in (rid + '/' + case, gb):
                    if label in rules['decisions']:
                        rule.update(rules['decisions'][label])
                        applied.add(label)
                if rule.get('conflict') and 'conflict' not in flags:
                    flags.append('conflict')
                if not point:
                    flags.append('no audit point')
                elif old_point is None:
                    flags.append('new map point')
                elif delta > radius:
                    flags.append('outside radius')
                if point and r['Confidence'] == 'Low':
                    flags.append('low confidence')
                if delta is not None and delta >= 50000:
                    flags.append('50 km or more')
                if rule.get('flag'):
                    flags.append(rule['flag'])
                decision, final, card = reconcile(r, old, stations[rid], books, point, radius, rule)
                if card[0] and not paleo.lookup_allowed(row, {}):
                    raise ValueError(f'Blocked coordinate change at GBIF {gb}')
                occurrences[gb] = (i, row['occurrenceID'], row['catalogNumber'],
                                   cards.setdefault(packed(card), len(cards)))
                reason = rule.get('reason') or {
                    'audit': 'Matched occurrence and investigation with a sourced point and radius.',
                    'prior': 'No replacement proposed. Retained the independently cited Atlas reference.',
                    'catalogue': 'Retained original published position.',
                    'base': 'No verified replacement for original Atlas placement.',
                }.get(decision, '')
                if 'conflict' in flags and not rule.get('reason'):
                    reason = 'Existing reference is disputed. ' + r['Georeferencing Remarks']
                moved = distance(old_point, final)
                if final != old_point:
                    flags.append('position changed')
                if moved and moved >= 50000:
                    totals['moves50km'] += 1
                caption, final_links = card[1] or old_method, card[3]
                totals['mapped'] += int(final is not None)
            else:
                old_point = final = delta = moved = None
                caption = old_method = old_links = final_links = ''
                decision = 'excluded'
                reason = 'Existing Atlas identifier rules. Missing or duplicate catalogue number.'
            totals[decision] += 1
            totals.update(flags)
            log.writerow([i, gb, row['occurrenceID'], row['catalogNumber'], r['Original Locality'], rid, case,
                          *values(old_point), old_method, *values(point), radius or '', r['Confidence'],
                          r['Review Outcome'], r['Interpreted Locality'], r['Research Source IDs'], delta,
                          *values(final), moved, decision, caption, ' | '.join(flags), reason,
                          r['Identity Check'], r['Mixed Context Check'], old_links, final_links])
    if previous or set(rules['decisions']) != applied:
        raise ValueError(f'Unmatched records or decisions: {len(previous)}, {set(rules["decisions"]) - applied}')
    if investigations != {k: int(v['Records']) for k, v in analyses.items()}:
        raise ValueError('Unbalanced investigation counts')
    summary = dict(records=len(seen), cards=len(occurrences), investigations=len(investigations),
                   decisions=len(cards), counts=totals, rawSHA256=raw_hash, files=hashes)
    (output / 'summary.json').write_text(json.dumps(summary, indent=2), encoding='utf8')
    payload = dict(rawSHA256=raw_hash, basePaleontology=fingerprint, entries=occurrences,
                   cards=[json.loads(c) for c in cards])
    candidate = output / 'paleontology-audit.json.gz'
    candidate.write_bytes(gzip.compress(packed(payload).encode(), compresslevel=6, mtime=0))
    print(json.dumps(summary['counts'], indent=2))
    print(f'Review {output} before installing {candidate.name} under reference/.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('directory', 'raw', 'prior', 'rules', 'output'):
        parser.add_argument(key, type=Path)
    opts = parser.parse_args()
    compile_audit(opts.directory, opts.raw, opts.prior, opts.rules, opts.output)
