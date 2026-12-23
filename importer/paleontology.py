"""Offline, formation-specific locality decisions for the CM vertebrate fossil collection."""

import csv
import gzip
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
SEARCH_LABELS = ('Interpreted locality', 'Parent locality', 'Locality aliases', 'Map coordinates')
AUDIT_LABELS = (*LABELS, *SEARCH_LABELS, 'Georeferencing details')
AUDIT = REFERENCE / 'paleontology-audit.json.gz'


def available():
    return AUDIT.is_file() or legacy_available()


def legacy_available():
    return all((REFERENCE / f'paleontology-{name}').is_file()
               for name in ('evidence.json', 'localities.csv'))


class OccurrenceAudit:
    """A compiled review is valid for one raw export and one paired base catalogue."""

    def __init__(self, path, ledger, verbatim=None):
        with gzip.open(ledger, 'rb') as stream:
            data = json.load(stream)
        with path.open('rb') as stream:
            if hashlib.file_digest(stream, 'sha256').hexdigest() != data['rawSHA256']:
                raise ValueError('Paleontology audit and GBIF file differ. Reconcile the new export first.')
        if expected := data.get('verbatimSHA256'):
            if not verbatim or not verbatim.is_file():
                raise ValueError('The audited export requires its matching verbatim extension')
            with verbatim.open('rb') as stream:
                if hashlib.file_digest(stream, 'sha256').hexdigest() != expected:
                    raise ValueError('Paleontology verbatim extension and checkpoint differ')
        self.base = data['basePaleontology']
        self.entries = data['entries']
        self.restored = set(data.get('restored', []))
        self.cards = data['cards']

    def take(self, row, line):
        match = self.entries.pop(row['gbifID'], None)
        if not match or match[:3] != [line, row['occurrenceID'], row['catalogNumber']]:
            raise ValueError(f'Unmatched Paleontology decision at row {line}')
        return self.cards[match[3]]

    def check(self, schema):
        if self.entries or fingerprint(schema) != self.base:
            raise ValueError('Paleontology audit does not match the imported base catalogue')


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


def lookup_allowed(row, source):
    if row.get('datasetKey') != DATASET:
        return False
    for record in (row, source):
        if (record.get('informationWithheld') or record.get('dataGeneralizations')
                or record.get('hasGeospatialIssues', '').lower() == 'true'
                or any(record.get(name) for name in COORDINATES)):
            return False
    locality = row.get('locality') or row.get('verbatimLocality', '')
    # The GBIF verbatim extension collapses repeated spaces in field numbers.
    if any(value and value.split() != locality.split() for value in (
            row.get('verbatimLocality'), source.get('locality'), source.get('verbatimLocality'))):
        return False
    if any(source.get(k) and source[k] != row.get(k) for k in ('formation', 'member', 'bed')):
        return False
    return True


def lookup(row, source):
    """Only reuse an audit on the same public geography and stratigraphy, including blanks."""
    if not lookup_allowed(row, source):
        return None
    locality = row.get('locality') or row.get('verbatimLocality', '')
    return decisions().get(tuple(locality if k == 'locality' else row.get(k, '') for k in CONTEXT))
