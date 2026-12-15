"""Compare the four CM dataset extracts with the packaged specimen rows, offline."""

import argparse
import csv
import gzip
import hashlib
import json
import re
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
COLLECTIONS = ('paleontology', 'paleobotany', 'mollusks', 'botany')


def verify(source, data, schema):
    # Read independently of the production classifier and archive join.
    identifiers = Counter()
    original = {}
    with source.open(encoding='utf-8-sig', newline='') as stream:
        reader = csv.reader(stream)
        header = next(reader)
        columns = [header.index(key) for key in ('gbifID', 'catalogNumber', 'preparations', 'typeStatus')]
        for row in reader:
            gbif, number, preparation, status = (row[i] for i in columns)
            if gbif in original:
                raise ValueError(f'Duplicate GBIF occurrence {gbif}')
            identifiers[number.strip()] += 1
            original[gbif] = number, preparation, status.strip().casefold() == 'holotype'
    total = len(original)
    holotypes = sum(typ for _, _, typ in original.values())
    # Only the reviewed Wyoming holotype can represent this particular duplicate pair.
    accepted = None
    if data.name == 'paleontology' and identifiers['1159'] == 2:
        pair = {gbif: typ for gbif, (number, _, typ) in original.items() if number == '1159'}
        if pair == {'1271968507': True, '1271929670': False}:
            accepted = '1271968507'
    prep_column = 6 + schema['labels'].index('Preparation')
    prefix = 'precise-' if data.name == 'paleontology' and schema.get('locationMode') == 'precise' else ''
    searchable = mapped = types = 0
    for key, group in schema['groups'].items():
        size = located = 0
        for filename in group['files']:
            match = re.fullmatch(prefix + r'([0-9a-f]{24})\.json\.gz', filename)
            if not match:
                raise ValueError(f'Invalid chunk name {filename}')
            contents = (data / filename).read_bytes()
            if hashlib.sha256(contents).hexdigest()[:24] != match[1]:
                raise ValueError(f'Chunk hash mismatch in {filename}')
            strings, rows, postings = json.loads(gzip.decompress(contents))
            if len(postings) != 4:
                raise ValueError(f'Incomplete search index in {filename}')
            for row in rows:
                number, lon, lat, extra = row[:4]
                gbif = extra['gbif'] if isinstance(extra, dict) else extra
                if not number.strip() or (identifiers[number.strip()] != 1 and gbif != accepted):
                    raise ValueError(f'Ineligible identifier {number!r} in {key}')
                if original.pop(gbif, None) != (number, strings[row[prep_column]], key == 'types'):
                    raise ValueError(f'Unexpected number, preparation or Types membership for {gbif} in {key}')
                if (lon is None) != (lat is None):
                    raise ValueError(f'Incomplete position for {gbif}')
                size += 1
                located += lon is not None
        if (size, located) != (group['count'], group['mapped']):
            raise ValueError(f'Manifest count mismatch in {key}')
        searchable += size
        mapped += located
        if key == 'types':
            types = size
    for gbif, (number, _, typ) in original.items():
        if gbif == accepted or (number.strip() and identifiers[number.strip()] == 1):
            raise ValueError(f'Missing eligible specimen {number!r}')
        if typ:
            print(f'  Withheld holotype with missing or duplicate identifier {number!r}')
    print(f'  {total:,} source, {searchable:,} searchable, {mapped:,} mapped, '
          f'{searchable - mapped:,} unmapped, {types:,}/{holotypes:,} holotypes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--demo', action='store_true')
    parser.add_argument('--paleo-locations', choices=('encumbered', 'precise'), default='encumbered')
    parser.add_argument('collections', nargs='*', default=COLLECTIONS)
    args = parser.parse_args()
    base = ROOT / 'fixtures' if args.demo else ROOT
    config = json.loads((base / 'atlas.config.json').read_bytes())
    data = ROOT / ('.local/demo-site' if args.demo else 'dist') / 'data'
    if args.paleo_locations == 'precise':
        if args.demo:
            parser.error('Precise localities are available only for the production catalogue.')
        data = ROOT / '.local/atlas-precise/data'
    snapshot = json.loads((data / 'records.json').read_bytes())
    if snapshot['paleontology'].get('locationMode', 'encumbered') != args.paleo_locations:
        parser.error('Wrong Paleontology edition for the requested check.')
    for slug in args.collections:
        if slug not in COLLECTIONS:
            parser.error(f'Choose from {", ".join(COLLECTIONS)}')
        print(slug.title())
        verify(base / config['layers'][slug]['file'], data / slug, snapshot[slug])
