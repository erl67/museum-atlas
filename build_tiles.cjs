/* Convert prepared Natural Earth, GeoNames and Census features into MapLibre vector tiles. */
const fs = require('node:fs');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const geojsonvt = require('geojson-vt').default;
const { fromGeojsonVt } = require('vt-pbf');

const [, , source, output] = process.argv;
const extent = 8192;
const maxZoom = 7;
const span = 4;
const index = geojsonvt(JSON.parse(fs.readFileSync(source)), {
  extent, maxZoom, indexMaxZoom: maxZoom, buffer: 128, tolerance: 5,
});

// A tile replaces the overview only inside its own bounds, once it arrives.
// Paint water first so a generalized shoreline never shows through the new one.
const ocean = { features: [{ type: 3, tags: {}, geometry: [
  [[0, 0], [extent, 0], [extent, extent], [0, extent], [0, 0]],
] }] };
const pack = layers => Buffer.from(fromGeojsonVt(layers, { version: 2, extent })).toString('base64');

function encode(z, x, y) {
  const tile = index.getTile(z, x, y);
  if (!tile) return '';
  const layers = {};
  for (const feature of tile.features) {
    const { kind, ...tags } = feature.tags;
    // MapLibre overzooms the last level, so keep all close-up features there.
    if (z < maxZoom && tags.zoom > z) continue;
    (layers[kind] ??= { features: [] }).features.push({ ...feature, tags });
  }
  return Object.keys(layers).length ? pack({ ocean, ...layers }) : '';
}

// Group 4 x 4 neighboring tiles in each static download. The browser gives
// MapLibre just the requested MVT, even at the highest detail level.
const levels = {};
const files = new Set();
fs.mkdirSync(output, { recursive: true });
for (let z = 3; z <= maxZoom; z++) {
  levels[z] = [];
  let bytes = 0, largest = 0;
  for (let x = 0; x < 2 ** z; x += span) {
    for (let y = 0; y < 2 ** z; y += span) {
      const tiles = [];
      for (let dx = 0; dx < span; dx++) {
        for (let dy = 0; dy < span; dy++) tiles.push(encode(z, x + dx, y + dy));
      }
      if (!tiles.some(Boolean)) {
        levels[z].push('');
        continue;
      }
      const data = gzipSync(JSON.stringify(tiles));
      const hash = createHash('sha256').update(data).digest('hex').slice(0, 24);
      levels[z].push(hash);
      if (!files.has(hash)) {
        fs.writeFileSync(path.join(output, hash + '.json.gz'), data);
        files.add(hash);
        bytes += data.length;
        largest = Math.max(largest, data.length);
      }
    }
  }
  console.log('Zoom', z, bytes, 'bytes, largest', largest, 'bytes');
}
fs.writeFileSync(path.join(output, 'index.json'), JSON.stringify({ span, levels, water: pack({ ocean }) }));
// Prune only generated groups after successfully writing the replacement index.
for (const file of fs.readdirSync(output)) {
  if (/^[a-f0-9]{24}\.json\.gz$/.test(file) && !files.has(file.slice(0, 24))) {
    fs.unlinkSync(path.join(output, file));
  }
}
console.log(files.size, 'distinct tile groups');
