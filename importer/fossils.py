"""Package the independent, cited fossil notes without rewriting catalogue chunks."""

import gzip
import json
import re
from pathlib import Path
from urllib.parse import urlsplit


DIRECTORY = Path(__file__).resolve().parents[1] / 'reference' / 'fossils'
COLLECTIONS = ('paleontology', 'paleobotany')
REQUIRED = {'number', 'name', 'group', 'sections', 'sources'}


def unique_keys(items):
    result = {}
    for key, value in items:
        if key in result:
            raise ValueError(f'Duplicate fossil note key {key}')
        result[key] = value
    return result


def load_notes(directory=DIRECTORY):
    def read(key):
        items = json.loads((directory / f'{key}.json').read_bytes(), object_pairs_hook=unique_keys)
        if not isinstance(items, dict) or not items:
            raise ValueError(f'Expected a non-empty object in {key}.json')
        return items

    def text(value):
        return isinstance(value, str) and value.strip()

    def labels(values):
        return isinstance(values, dict) and values and all(text(k) and text(v) for k, v in values.items())

    def valid_links(item):
        if 'taxon' in item and not (text(item['taxon']) and re.fullmatch(r'[0-9]+', item['taxon'])):
            return False
        return 'wiki' not in item or (text(item['wiki']) and re.fullmatch(r'[^/?#|]+', item['wiki']))

    books = read('publications')
    for key, book in books.items():
        if not labels(book) or book.keys() != {'url', 'citation'}:
            raise ValueError(f'Invalid publication {key}')
        url = urlsplit(book['url'])
        if url.scheme != 'https' or not url.hostname or url.username is not None:
            raise ValueError(f'Invalid publication {key}')

    for collection in COLLECTIONS:
        notes = read(collection)
        cited = set()
        for gbif, item in notes.items():
            if (not gbif.isdecimal() or not isinstance(item, dict)
                    or not REQUIRED <= item.keys() <= REQUIRED | {'wiki', 'taxon'}
                    or not all(text(item[key]) for key in ('number', 'name', 'group'))
                    or not labels(item['sections']) or not labels(item['sources'])
                    or not item['sources'].keys() <= books.keys() or not valid_links(item)):
                raise ValueError(f'Invalid {collection} notes for GBIF {gbif}')
            cited.update(item['sources'])
        yield collection, {'notes': notes, 'books': {key: books[key] for key in sorted(cited)}}


def stage_notes(assets):
    for collection, data in load_notes():
        raw = json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode()
        (assets / f'{collection}-notes.json.gz').write_bytes(gzip.compress(raw, mtime=0))
