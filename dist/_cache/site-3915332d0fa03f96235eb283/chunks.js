import { indexIdentifiers, indexPostings, indexRanks, newSearchIndex } from './search.js';

const colors = {
  birds: {
    skeletons: '#ac3546', fluids: '#bf850e', flatskins: '#bb528b', nests: '#7c812e', misc: '#695c53',
  },
  mammals: {
    other: '#e36014', types: '#a13b05', skin: '#c85222', skeleton: '#ea8b36',
    skull: '#ad5011', fluid: '#d77911', tissue: '#e98a6e', mount: '#ae613c',
  },
  herps: {
    alcohol: '#2459b3', skeleton: '#197f9f', formalin: '#554fa7', shell: '#4895c7',
    partial: '#3d5278', cleared: '#687bdb', skull: '#233575', dry: '#2d6078',
    mount: '#367dd0', other: '#708cab', types: '#352879',
  },
};

// Leave connections available for the map when opening large collections.
const waiting = [];
let active = 0;
async function loadChunk(collection, layer, file, index, schema) {
  if (active < 3) active++;
  else await new Promise(resolve => waiting.push(resolve));
  try {
    return await readChunk(collection, layer, file, index, schema);
  } finally {
    if (waiting.length) waiting.shift()();
    else active--;
  }
}

export async function readCompressedJSON(response) {
  if (!response.ok) throw new Error('Catalogue data returned HTTP ' + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = new Response(bytes);
  const json = bytes[0] === 0x1f && bytes[1] === 0x8b
    ? new Response(body.body.pipeThrough(new DecompressionStream('gzip'))) : body;
  return json.json();
}

// Each preparation has its own files. Keep repeated taxon, place and field
// strings shared across the records in a chunk.
async function readChunk(collection, layer, file, index, schema) {
  const url = new URL('./data/' + collection + '/' + file, document.baseURI);
  const [strings, rows, postings] = await readCompressedJSON(await fetch(url));
  const records = rows.map(([id, lon, lat, extra, english, method, ...fields]) => ({
    ...(collection === 'birds' ? extra : { gbif: extra }),
    id: collection === 'herps' ? id.replace(/^Herp(?=\d)/, '') : id,
    point: Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null,
    commonName: strings[english], method: strings[method],
    values: fields.map(index => strings[index]),
  }));
  indexIdentifiers(collection === 'birds' ? layer : collection, records, index.ids);
  if (postings) {
    indexPostings(index, strings, records, postings);
    if (postings.length < 4) indexRanks(index, schema, records);
  }
  return { records, indexed: Boolean(postings) };
}

export function addGroups(snapshot, layers, collection) {
  const groups = [];
  const manifest = snapshot[collection];
  for (const [key, group] of Object.entries(manifest?.groups || {})) {
    const birds = collection === 'birds';
    const id = birds ? key : collection + '-' + key;
    layers[id] ??= { collection: manifest.name || collection[0].toUpperCase() + collection.slice(1),
      name: group.name, color: colors[collection][key], defaultEnabled: birds };
    const supplement = snapshot.layers[id];
    const labels = [...new Set([...manifest.labels, ...(supplement?.labels || [])])];
    const additional = (supplement?.records || []).map(record => ({
      ...record, species: record.species || record.values?.[supplement.speciesField],
      values: labels.map(label => record.values?.[supplement.labels.indexOf(label)] || ''),
    }));
    const schema = { labels, speciesField: manifest.speciesField, ornis: birds,
      count: group.count + additional.length, downloadBytes: group.downloadBytes,
      records: group.count ? null : additional };
    let pending;
    schema.load = () => {
      if (!pending) {
        const index = newSearchIndex();
        pending = Promise.all(group.files.map(file => loadChunk(collection, id, file, index, schema))).then(chunks => {
          schema.records = chunks.flatMap(chunk => chunk.records).concat(additional);
          if (!additional.length && chunks.every(chunk => chunk.indexed)) schema.index = index;
        }).finally(() => { pending = null; });
      }
      return pending;
    };
    snapshot.layers[id] = schema;
    groups.push(id);
  }
  return groups;
}
