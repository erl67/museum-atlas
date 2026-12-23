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
    const batch = rows.map(([id, x, y, extra]) => {
      const gbif = extra.gbif || extra;
      return { id, x, y, gbif, occurrenceID: schema.sharedNumbers[gbif] };
    });
    indexIdentifiers('paleontology', batch, index.ids);
    indexPostings(index, strings, batch, tables);
    for (const record of batch) {
      records.push(record);
      if (record.x === null) continue;
      const pair = record.y + ', ' + record.x;
      if (!sites.has(pair)) sites.set(pair, new Set());
      sites.get(pair).add(record.gbif);
    }
  }
}
const layer = 'paleontology-all';
const search = createRecordSearch({ [layer]: { index, records } });
const lookup = term => search.records(layer, { term, choices: [] }).map(r => r.id);
const occurrences = term => search.records(layer, { term, choices: [] }).map(r => r.gbif).sort();
for (const [key, ids] of sites) assert.deepEqual(new Set(occurrences(key)), ids, key);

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
  ['Bone Quarry Draw', '84'], ['Robinson Cave', '8054'], ['Fossil Creek', '19529'], ['Hondo Valle', '40470'],
  ['Dur At-Talah', '87652'], ['Puech de Montredon', '56023'], ['As Sahabi', '26279'],
  ['Doddridge County', '91255'], ['Rampart Cave', '20142'], ['Ben Ballenger', '48154'],
  ['Washington Boro', '41798'], ['36LA12', '41798'], ['Huiyu', '38580'],
  ['North Macedonia', '21443'], ['West Finley Township', '8614'], ['Trout Cave', '49918'],
]) {
  assert.ok(lookup(query).includes(id), query);
  assert.ok(search.suggestions([layer], query).length, query + ' suggestions');
}
const siteIDs = new Set(lookup('36LA12'));
const eschelman = records.filter(r => siteIDs.has(r.id));
assert.equal(eschelman.length, 75);
assert.ok(eschelman.every(r => r.x !== null && r.y !== null));
assert.equal(new Set(eschelman.map(r => [r.x, r.y].join(','))).size, 1);
for (const query of ['36 LA 12', '36la12', '36-LA-12']) assert.deepEqual(new Set(lookup(query)), siteIDs);
assert.ok(!lookup('36LA1').includes('41798'));
assert.equal(search.category([layer], { term: '36LA12', choices: [] }), undefined);
assert.equal(search.category([layer], { term: '41798', choices: [] }), 'catalogue');
assert.equal(records.length, 84309);
assert.equal(records.filter(r => r.x === null && r.y === null).length, 920);
for (const id of ['48154', '76132', '367', '20142']) {
  assert.deepEqual(lookup(id), [id]);
  assert.equal(records.find(r => r.id === id).x, null);
}
assert.deepEqual(occurrences('1159'), ['1271929670', '1271968507']);
assert.deepEqual(occurrences('41159'), ['1271968507']);
for (const [gbif, urn] of Object.entries(schema.sharedNumbers)) {
  assert.deepEqual(occurrences(gbif), [gbif]);
  assert.deepEqual(occurrences(urn), [gbif]);
}
console.log('PASS built Precise search for', records.length, 'records and', sites.size, 'coordinate pairs');
