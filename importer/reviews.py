"""Index prepared specimen readers without shipping their research data."""

import base64
from collections import Counter
import gzip
import hashlib
import json
import re


def split_data(page, html):
    """Read the public lookup, including every evidence ID and catalogue collision."""
    mark = b'<script type="application/json" id="literature-files">'
    if html.count(mark) != 1:
        raise ValueError("Unexpected literature inventory")
    spec = json.loads(html.split(mark)[1].split(b'</script>', 1)[0])
    if spec["format"] != 1:
        raise ValueError("Unexpected literature format")

    def read(name):
        raw = gzip.decompress((page.parent / "reader" / name).read_bytes())
        if hashlib.sha256(raw).hexdigest() != spec["files"][name]:
            raise ValueError("Stale literature component " + name)
        return json.loads(raw)

    lookup = read("lookup.json.gz")
    if spec["page"] == "research/literature/index.html":
        return dict(fields=["catalog"], ix=[[cat] for cat, layer in lookup["rows"]],
                    links=[dict(catalog=cat) for work, cat, grade in lookup["links"]],
                    birds=lookup["birds"])
    if spec["page"] == "research/vp/literature/index.html":
        # The review retains all occurrences sharing a displayed number, even
        # those without direct evidence, so the Atlas picker agrees with it.
        return dict(ix=[[key, cat] for pos, key, cat, layer in lookup["rows"]],
                    papers=[dict(evidence=[dict(record=e[1]) for e in group]) for group in lookup["evidence"]],
                    outside=read("works.json.gz")["outside"])
    raise ValueError("Unknown literature review")


def embedded_data(page):
    html = page.read_bytes()
    if b'id="literature-files"' in html:
        return split_data(page, html)
    blocks = re.findall(rb'<script\b[^>]*\bid="(data|payload)"[^>]*>(.*?)</script>', html, re.S)
    if len(blocks) != 1:
        raise ValueError('Expected one embedded review dataset')
    kind, content = blocks[0]
    if kind == b'payload':
        content = gzip.decompress(base64.b64decode(b''.join(content.split()), validate=True))
    return json.loads(content)


def bird_index(numbers):
    # Only coalesce consecutive numbers with the same full prefix. Keep gaps,
    # suffixes and zero-padded identifiers distinct.
    by_prefix = {}
    exact = []
    for number in numbers:
        if not re.fullmatch(r'[A-Z]+[0-9]+[A-Z]*', number):
            raise ValueError(f'Invalid bird catalogue number {number!r}')
        match = re.fullmatch(r'([A-Z]+)([1-9][0-9]{0,14})', number)
        if match:
            by_prefix.setdefault(match[1], []).append(int(match[2]))
        else:
            exact.append(number)
    ranges = {}
    for prefix in sorted(by_prefix):
        spans = []
        for n in sorted(by_prefix[prefix]):
            if spans and spans[-1][1] + 1 == n:
                spans[-1][1] = n
            else:
                spans.append([n, n])
        ranges[prefix] = spans
    return {'ranges': ranges, 'exact': sorted(exact)}


def bird_taxonomy(data):
    numbers = {row[0] for row in data['rows']}
    if not numbers or len(numbers) != len(data['rows']):
        raise ValueError('Empty or ambiguous bird taxonomy catalogue')
    return bird_index(numbers)


def bird_literature(data):
    # Match the reader's specimen evidence, never its download leads or index alone.
    evidence = {link['catalog'] for link in data['links']}
    column = data['fields'].index('catalog')
    available = set(data['birds']) | {row[column] for row in data['ix']}
    if not evidence <= available:
        raise ValueError('Bird evidence refers to an unknown specimen')
    return bird_index(evidence)


def paleo_index(pairs, other_numbers=()):
    # The reader also offers a picker when a number collides with an outside
    # record or an occurrence without evidence. Count those before filtering.
    counts = Counter(other_numbers)
    eligible = {}
    seen = set()
    for gbif, number, include in pairs:
        if not re.fullmatch(r'[1-9][0-9]{0,14}', gbif) or gbif in seen:
            raise ValueError(f'Invalid or repeated VP occurrence {gbif!r}')
        seen.add(gbif)
        if not re.fullmatch(r'[0-9]+[A-Z]*', number):
            raise ValueError(f'Invalid VP catalogue number {number!r}')
        counts[number] += 1
        if include:
            eligible[int(gbif)] = number
    if not seen:
        raise ValueError('Empty VP catalogue')
    shared = {number for number in eligible.values() if counts[number] > 1}
    return {'runs': occurrence_runs(eligible), 'shared': sorted(shared)}


def occurrence_runs(eligible):
    # A run holds its first GBIF ID and one complete catalogue number per
    # consecutive occurrence. A gap always starts a new run.
    runs = []
    previous = None
    for gbif, number in sorted(eligible.items()):
        if previous is None or gbif != previous + 1:
            runs.append([gbif])
        runs[-1].append(number)
        previous = gbif
    return runs


def herps_taxonomy(data):
    # The full register includes records with no determination or review note.
    keys = data['keys']
    if any(keys.count(key) != 1 for key in ('gbif', 'cat')):
        raise ValueError('Missing or ambiguous Herps identity columns')
    occurrence, catalogue = keys.index('gbif'), keys.index('cat')
    numbers = {}
    for row in data['rows']:
        gbif, number = row[occurrence], row[catalogue]
        if not isinstance(gbif, str) or not re.fullmatch(r'[1-9][0-9]{0,14}', gbif) or int(gbif) in numbers:
            raise ValueError(f'Invalid or repeated Herps occurrence {gbif!r}')
        if not isinstance(number, str) or not number.strip():
            raise ValueError(f'Invalid Herps catalogue number for {gbif}')
        numbers[int(gbif)] = number
    if not numbers:
        raise ValueError('Empty Herps catalogue')
    return {'runs': occurrence_runs(numbers)}


def vp_number(number):
    return re.sub(r'^0+(?=\d)', '', ''.join(number.upper().split()))


def mammal_taxonomy(data):
    sid, cat = (data['keys'].index(key) for key in ('sid', 'cat'))
    return paleo_index((row[sid].removeprefix('CMVP-'), vp_number(row[cat]), True)
                       for row in data['rows'])


def paleo_literature(data):
    evidence = {item['record'] for paper in data['papers'] for item in paper['evidence']}
    if evidence - data['outside'].keys() - {row[0] for row in data['ix']}:
        raise ValueError('VP evidence refers to an unknown specimen')
    return paleo_index(((row[0], vp_number(row[1]), row[0] in evidence) for row in data['ix']),
                       (vp_number(row[1]) for row in data['outside'].values()))


# These paths also supply the card destinations and the loopback preview.
REVIEWS = {
    'birdTaxonomy': ('research/avilist', bird_taxonomy),
    'birdLiterature': ('research/literature', bird_literature),
    'mammalTaxonomy': ('research/vp/mammals', mammal_taxonomy),
    'paleoLiterature': ('research/vp/literature', paleo_literature),
    'herpsTaxonomy': ('research/herps/taxonomy', herps_taxonomy),
}


def stage_reviews(website, catalogues):
    previous = catalogues.pop('reviews', {})
    reviews = {}
    for key, (route, index) in REVIEWS.items():
        page = website / 'dist' / route / 'index.html'
        if page.is_file():
            try:
                reviews[key] = {'path': route, **index(embedded_data(page))}
            except (ValueError, KeyError, IndexError, TypeError, AttributeError, OSError, EOFError) as error:
                raise ValueError(f'Cannot index {page}: {error}') from error
        elif previous.get(key, {}).get('path') == route:
            print(f'Missing {page}. Keeping the packaged {route} review index.')
            reviews[key] = previous[key]
    if reviews:
        catalogues['reviews'] = reviews
