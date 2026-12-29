import { indexIdentifiers, indexPostings, indexRanks, newSearchIndex } from './search.js';

const colors = {
  birds: {
    skeletons: '#ac3546', fluids: '#bf850e', flatskins: '#bb528b', nests: '#7c812e', misc: '#695c53',
  },
  mammals: {
    other: '#e36014', types: '#a13b05', skin: '#c85222', skeleton: '#ea8b36',
    skull: '#ad5011', fluid: '#d77911', tissue: '#e98a6e', mount: '#ae613c',
  },
  paleontology: {
    teeth: '#85523d', jaw: '#b87059', skull: '#613c30', skeleton: '#aa7457', axial: '#805f53',
    limb: '#b18d69', armor: '#824137', whole: '#975543', cast: '#644f44', other: '#a68b7d', types: '#502419',
  },
  paleobotany: {
    fern: '#af3486', leaf: '#cc609c', stem: '#922068', pith: '#c04477', bark: '#924580',
    wood: '#b469ad', root: '#a2395c', seed: '#de748d', other: '#a47191', types: '#6e104a',
  },
  mollusks: {
    dry: '#008c93', alcohol: '#16acba', mixed: '#047574', slide: '#369d84', other: '#478b93', types: '#005361',
  },
  botany: { ethanol: '#82a425', other: '#399243', types: '#155920' },
  herps: {
    alcohol: '#2459b3', skeleton: '#197f9f', formalin: '#554fa7', shell: '#4895c7',
    partial: '#3d5278', cleared: '#687bdb', skull: '#233575', dry: '#2d6078',
    mount: '#367dd0', other: '#708cab', types: '#352879', 'syntypes-paratypes': '#009dc4',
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
    ...(typeof extra === 'string' ? { gbif: extra } : extra),
    id: collection === 'herps' ? id.replace(/^Herp(?=\d)/, '') : id,
    point: Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : null,
    commonName: strings[english], method: strings[method],
    values: fields.map(index => strings[index]),
  }));
  if (schema.sharedNumbers) {
    for (const record of records) {
      if (Object.hasOwn(schema.sharedNumbers, record.gbif)) {
        record.occurrenceID = schema.sharedNumbers[record.gbif];
      }
    }
  }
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
  const fossils = snapshot.mode === 'production' && ['paleontology', 'paleobotany'].includes(collection);
  let notes;
  for (const [key, group] of Object.entries(manifest?.groups || {})) {
    const birds = collection === 'birds';
    const id = birds ? key : collection + '-' + key;
    layers[id] ??= { collection: manifest.name || collection[0].toUpperCase() + collection.slice(1),
      name: group.name, color: colors[collection][key], defaultEnabled: birds };
    const supplement = snapshot.layers[id];
    const labels = [...new Set([...manifest.labels, ...(supplement?.labels || [])])];
    const additional = (supplement?.records || []).map(record => ({
      ...record, ornis: false, species: record.species || record.values?.[supplement.speciesField],
      values: labels.map(label => record.values?.[supplement.labels.indexOf(label)] || ''),
    }));
    const schema = { labels, speciesField: manifest.speciesField, ornis: birds, sharedNumbers: manifest.sharedNumbers,
      count: group.count + additional.length, downloadBytes: group.downloadBytes,
      records: group.count ? null : additional };
    let pending;
    schema.load = () => {
      if (!pending) {
        const index = newSearchIndex();
        if (fossils) {
          // Independent of the catalogue. A missing supplement must never hide a specimen.
          notes ??= fetch(new URL(collection + '-notes.json.gz', import.meta.url))
            .then(readCompressedJSON).catch(() => null);
        }
        pending = Promise.all(group.files.map(file => loadChunk(collection, id, file, index, schema))).then(async chunks => {
          const research = notes && await notes;
          schema.records = chunks.flatMap(chunk => chunk.records).concat(additional);
          if (research?.notes && research.books) {
            for (const record of schema.records) {
              const note = research.notes[record.gbif];
              if (note && note.number === record.id && note.group === key && note.name === record.values[schema.speciesField]) {
                record.fossil = { ...note, books: research.books };
              }
            }
          }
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
