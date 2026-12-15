"""Offline, formation-specific locality decisions for the CM vertebrate fossil collection."""

import csv
import hashlib
import json
from functools import cache
from pathlib import Path
from typing import NamedTuple
from urllib.parse import urlsplit

from .geography import coordinate_pair


REFERENCE = Path(__file__).resolve().parents[1] / 'reference'
DATASET = '6720aee6-2aad-446d-bb97-ba009d1b5666'
CONTEXT = ('countryCode', 'stateProvince', 'county', 'locality', 'formation', 'member', 'bed')
COORDINATES = ('decimalLatitude', 'decimalLongitude', 'verbatimLatitude', 'verbatimLongitude',
               'verbatimCoordinates')
LABELS = ('Locality review', 'Locality sources')


def available():
    return all((REFERENCE / f'paleontology-{name}').is_file()
               for name in ('evidence.json', 'localities.csv'))


def fingerprint(schema):
    return hashlib.sha256(json.dumps(schema, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


class Review(NamedTuple):
    point: tuple | None
    scale: str
    note: str
    sources: str


UNRESOLVED = Review(None, 'unresolved',
                    'We checked the recorded locality against public fossil and geographic references '
                    'but could not verify a more precise collecting site.', '')
BROAD = Review(None, 'broad', '', '')


@cache
def decisions():
    """Resolve references once per import. The browser needs only the evidence for each card."""
    evidence = json.loads((REFERENCE / 'paleontology-evidence.json').read_bytes())
    for label, url in evidence['sources'].values():
        link = urlsplit(url)
        if not label or link.scheme != 'https' or not link.hostname or link.username or link.password:
            raise ValueError(f'Invalid paleontology locality source {label!r}')
    options = {'unresolved': UNRESOLVED, 'broad': BROAD}

    def sources(name, note, refs):
        if not note or not refs or name in options:
            raise ValueError(f'Invalid paleontology locality decision {name!r}')
        links = [evidence['sources'][ref] for ref in refs]
        return json.dumps(links, ensure_ascii=False, separators=(',', ':'))

    # A cited conflict can explain a retained fallback without assigning a new point.
    for name, (note, refs) in evidence.get('unresolved', {}).items():
        options[name] = Review(None, 'unresolved', note, sources(name, note, refs))
    for name, (lat, lon, scale, note, refs) in evidence['estimates'].items():
        pair = coordinate_pair(lat, lon)
        if not pair or not scale or scale in ('broad', 'unresolved'):
            raise ValueError(f'Invalid paleontology locality estimate {name!r}')
        options[name] = Review(pair, scale, note, sources(name, note, refs))
    result = {}
    with (REFERENCE / 'paleontology-localities.csv').open(encoding='utf-8', newline='') as stream:
        for row in csv.DictReader(stream):
            key = tuple(row[name] for name in CONTEXT)
            if key in result:
                raise ValueError(f'Duplicate paleontology locality {key}')
            result[key] = options[row['decision']]
    return result


def lookup(row, source):
    """Only reuse an audit on the same public geography and stratigraphy, including blanks."""
    if row.get('datasetKey') != DATASET:
        return None
    for record in (row, source):
        if (record.get('informationWithheld') or record.get('dataGeneralizations')
                or record.get('hasGeospatialIssues', '').lower() == 'true'
                or any(record.get(name) for name in COORDINATES)):
            return None
    locality = row.get('locality') or row.get('verbatimLocality', '')
    # The GBIF verbatim extension collapses repeated spaces in field numbers.
    if any(value and value.split() != locality.split() for value in (
            row.get('verbatimLocality'), source.get('locality'), source.get('verbatimLocality'))):
        return None
    if any(source.get(k) and source[k] != row.get(k) for k in ('formation', 'member', 'bed')):
        return None
    return decisions().get(tuple(locality if k == 'locality' else row.get(k, '') for k in CONTEXT))
