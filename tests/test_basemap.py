"""Check the bundled geography without downloading the original datasets."""

import base64
import gzip
import hashlib
import json
import unittest
from pathlib import Path

import atlas

try:
    from PIL import Image
except ImportError:
    Image = None


BASEMAP = atlas.ROOT / 'site' / 'basemap'


class Basemap(unittest.TestCase):
    def test_regional_tile_index(self):
        folder = BASEMAP / 'tiles'
        index = json.loads((folder / 'index.json').read_bytes())
        span = index['span']
        water = base64.b64decode(index['water'], validate=True)
        self.assertIn(b'ocean', water)
        self.assertEqual(set(index['levels']), {'3', '4', '5', '6', '7'})
        used = set()
        for zoom, groups in index['levels'].items():
            self.assertEqual(len(groups) * span ** 2, 4 ** int(zoom))
            used.update(filter(None, groups))
        self.assertEqual({f'{key}.json.gz' for key in used}, {p.name for p in folder.glob('*.gz')})
        self.assertFalse(atlas.TILE_PATH.fullmatch('/basemap/tiles/index.json'))
        for key in used:
            file = folder / f'{key}.json.gz'
            self.assertTrue(atlas.TILE_PATH.fullmatch('/basemap/tiles/' + file.name))
            data = file.read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest()[:24], key)
            tiles = json.loads(gzip.decompress(data))
            self.assertEqual(len(tiles), span ** 2)
            self.assertTrue(any(tiles))
            for tile in tiles:
                if tile:
                    # The water layer covers the old shoreline when each tile arrives.
                    self.assertTrue(base64.b64decode(tile, validate=True).startswith(water))

    @unittest.skipUnless(Image, "Install Pillow to compare relief pixels")
    def test_relief_edges_including_the_dateline(self):
        for z in range(6):
            count = 1 << z
            above = [None] * count
            for y in range(count):
                for x in range(count):
                    path = BASEMAP / 'relief' / str(z) / str(x) / f'{y}.webp'
                    with Image.open(path) as image:
                        self.assertEqual(image.size, (512, 512))
                        alpha = image.convert('RGBA').getchannel('A')
                    left = alpha.crop((0, 0, 1, 512)).tobytes()
                    if x == 0:
                        first = left
                    else:
                        self.assertEqual(right, left, str(path))
                    right = alpha.crop((511, 0, 512, 512)).tobytes()
                    if y:
                        self.assertEqual(above[x], alpha.crop((0, 0, 512, 1)).tobytes(), str(path))
                    above[x] = alpha.crop((0, 511, 512, 512)).tobytes()
                self.assertEqual(right, first, f'Antimeridian z={z} y={y}')
