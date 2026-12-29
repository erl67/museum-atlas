"""Compare both built Atlas editions with the prepared Herps register, offline."""

import gzip
import json
from pathlib import Path
import re
import sys


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from atlas import website_root
from importer.reviews import embedded_data, REVIEWS


def verify(folder, expected, route):
    html = (folder / 'index.html').read_text(encoding='utf8')

    def active(name):
        ref = re.search(rf'name="atlas-{name}" content="\./([^"]+)"', html)
        return folder / ref[1]

    manifest = json.loads(active('records').read_bytes())
    readers = active('reader-catalogues').read_bytes()
    review = json.loads(gzip.decompress(readers))['reviews']['herpsTaxonomy']
    assert review['path'] == route
    indexed = {}
    for start, *numbers in review['runs']:
        for offset, number in enumerate(numbers):
            gbif = str(start + offset)
            assert gbif not in indexed, gbif
            indexed[gbif] = number
    assert indexed == {key: number for key, (number, _) in expected.items()}
    mapped = 0
    groups = manifest['herps']['groups']
    for layer, group in groups.items():
        total = located = 0
        for name in group['files']:
            _, rows, _ = json.loads(gzip.decompress((folder / 'data/herps' / name).read_bytes()))
            for number, lon, lat, extra, *_ in rows:
                gbif = extra if isinstance(extra, str) else extra['gbif']
                assert expected.get(gbif) == (number, layer), (gbif, number, layer)
                assert indexed.pop(gbif) == number, gbif
                total += 1
                located += lon is not None and lat is not None
        assert (total, located) == (group['count'], group['mapped']), layer
        mapped += located
    assert not indexed, 'Review occurrences missing from Atlas'
    print(f'{folder.name}: {len(groups)} layers, {mapped:,} mapped and {len(expected)-mapped:,} unmapped, '
          f'{len(readers):,} bytes for all reader indexes')


if __name__ == '__main__':
    route, _ = REVIEWS['herpsTaxonomy']
    register = embedded_data(website_root() / 'dist' / route / 'index.html')
    occurrence, catalogue, layer = (register['keys'].index(k) for k in ('gbif', 'cat', 'layer'))
    expected = {r[occurrence]: (r[catalogue], r[layer]) for r in register['rows']}
    assert len(expected) == len(register['rows']) > 0
    assert len({number for number, _ in expected.values()}) == len(expected), 'Ambiguous Herps catalogue URL'
    print(f"{register['version']}: {len(expected):,} distinct GBIF occurrences")
    for folder in (ROOT / 'dist', ROOT / '.local/atlas-precise'):
        verify(folder, expected, route)
