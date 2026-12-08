import { indexIdentifiers, indexPostings, newSearchIndex } from './search.js';

const preparationColors = {
  alcohol: '#2459b3',
  skeleton: '#197f9f',
  formalin: '#554fa7',
  shell: '#4895c7',
  partial: '#3d5278',
  cleared: '#687bdb',
  skull: '#233575',
  dry: '#2d6078',
  mount: '#367dd0',
  other: '#708cab',
};

// Leave connections available for the map while opening all ten preparations.
const waiting = [];
let active = 0;
async function loadChunk(file, index) {
  if (active < 3) active++;
  else await new Promise(resolve => waiting.push(resolve));
  try {
    return await readChunk(file, index);
  } finally {
    if (waiting.length) waiting.shift()();
    else active--;
  }
}

// Each preparation has its own files. Keep repeated taxon, place and field
// strings shared across the records in a chunk.
async function readChunk(file, index) {
  const url = new URL('./data/herps/' + file, document.baseURI);
  const response = await fetch(url);
  if (!response.ok) throw new Error('Herps data returned HTTP ' + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = new Response(bytes);
  const json = bytes[0] === 0x1f && bytes[1] === 0x8b
    ? new Response(body.body.pipeThrough(new DecompressionStream('gzip'))) : body;
  const [strings, rows, postings] = await json.json();
  const records = rows.map(([id, lon, lat, gbif, english, method, ...fields]) => ({
    id: id.replace(/^Herp(?=\d)/, ''), point: [lon, lat], gbif, commonName: strings[english], method: strings[method],
    values: fields.map(index => strings[index]),
  }));
  indexIdentifiers('herps', records, index.ids);
  if (postings) indexPostings(index, strings, records, postings);
  return { records, indexed: Boolean(postings) };
}

export function addHerps(snapshot, layers) {
  const groups = [];
  for (const [key, group] of Object.entries(snapshot.herps?.groups || {})) {
    const id = 'herps-' + key;
    layers[id] = { collection: 'Herps', name: group.name,
      color: preparationColors[key] ?? preparationColors.alcohol, defaultEnabled: false };
    const schema = { labels: snapshot.herps.labels, speciesField: snapshot.herps.speciesField,
      count: group.count, records: group.count ? null : [] };
    let pending;
    schema.load = () => {
      if (!pending) {
        const index = newSearchIndex();
        pending = Promise.all(group.files.map(file => loadChunk(file, index))).then(chunks => {
          schema.records = chunks.flatMap(chunk => chunk.records);
          if (chunks.every(chunk => chunk.indexed)) schema.index = index;
        }).finally(() => { pending = null; });
      }
      return pending;
    };
    snapshot.layers[id] = schema;
    groups.push(id);
  }
  return groups;
}

