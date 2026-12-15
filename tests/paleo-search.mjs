// Exercise the shipped JavaScript index, including whole-degree pairs and signed longitudes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const root = new URL('../.local/atlas-precise/', import.meta.url);
const read = path => readFileSync(new URL(path, root));
const version = read('index.html').toString().match(/_cache\/site-[0-9a-f]+/)[0];
const { newSearchIndex, indexPostings, indexIdentifiers, createRecordSearch } =
  await import('data:text/javascript;base64,' + read(version + '/search.js').toString('base64'));
const schema = JSON.parse(read('data/records.json')).paleontology;
const index = newSearchIndex();
const records = [];
const sites = new Map();
for (const group of Object.values(schema.groups)) {
  for (const file of group.files) {
    const [strings, rows, tables] = JSON.parse(gunzipSync(read('data/paleontology/' + file)));
    const batch = rows.map(([id, x, y]) => ({ id, x, y }));
    indexIdentifiers('paleontology', batch, index.ids);
    indexPostings(index, strings, batch, tables);
    for (const record of batch) {
      records.push(record);
      if (record.x === null) continue;
      const pair = record.y + ', ' + record.x;
      if (!sites.has(pair)) sites.set(pair, new Set());
      sites.get(pair).add(record.id);
    }
  }
}
const search = createRecordSearch({ p: { index, records } });
const lookup = term => search.records('p', { term, choices: [] }).map(r => r.id);
for (const [key, ids] of sites) assert.deepEqual(new Set(lookup(key)), ids, key);

const cm = records.find(r => r.id === '84');
assert.equal(lookup(cm.y + ', ' + Math.abs(cm.x)).length, 0);
function dms(value) {
  const a = Math.abs(value), d = Math.floor(a), m = Math.floor(60 * (a - d));
  const seconds = Number((3600 * (a - d) - 60 * m).toFixed(1));
  return d + '°' + m + "'" + seconds + '"';
}
assert.deepEqual(lookup(dms(cm.y) + 'N ' + dms(cm.x) + 'W'), ['84']);
for (const [query, id] of [
  ['Robinson Run', '8615'], ['South Sharon / Farrell', '2312'], ['Buck Spring Quarries', '34892'],
  ['Bone Quarry Draw', '84'], ['Armadillo Pit', '8054'], ['Fence Hill', '19529'], ['Hondo Valle', '40470'],
  ['Southern Sirt Basin', '87652'], ['Puech de Montredon', '56023'], ['As Sahabi', '26279'],
]) {
  assert.ok(lookup(query).includes(id), query);
  assert.ok(search.suggestions(['p'], query).length, query + ' suggestions');
}
console.log('PASS built Precise search for', records.length, 'records and', sites.size, 'coordinate pairs');
