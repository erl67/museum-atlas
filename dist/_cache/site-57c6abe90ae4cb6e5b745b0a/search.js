// These are the published catalogue fields. The scientific-name column has its
// own index in the layer schema and can have a different display label.
const textFields = new Set(['collector', 'preparator', 'original locality', 'locality', 'county', 'state/province', 'country', 'island', 'water body']);

function fold(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
}

function words(value) {
  return value.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function addRecord(table, key, record) {
  if (!table.has(key)) table.set(key, []);
  table.get(key).push(record);
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function suggestionOrder(a, b) {
  return compare(a.prefix, b.prefix) || Number(b.firstWord) - Number(a.firstWord) || compare(a.key, b.key);
}

function firstPrefix(entries, query) {
  let low = 0, high = entries.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (entries[middle].prefix < query) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function newSearchIndex() {
  return { ids: new Map(), text: new Map(), species: new Map(), vocabulary: new Map() };
}

function addIdentifier(ids, id, record) {
  // Most identifiers are unique. Only allocate a list for a shared numeric alias.
  const previous = ids.get(id);
  if (!previous) ids.set(id, record);
  else if (Array.isArray(previous)) previous.push(record);
  else ids.set(id, [previous, record]);
}

export function indexIdentifiers(layer, records, ids) {
  for (const record of records) {
    const id = record.id.toLowerCase();
    addIdentifier(ids, id, record);
    const digits = /^[a-z]*(\d+)(?:[-a-z].*)?$/.exec(id)?.[1];
    if (digits && digits !== id) addIdentifier(ids, digits, record);
    if (layer === 'eggs' && /^\d/.test(id)) addIdentifier(ids, 'e' + id, record);
    if (layer === 'herps' && /^\d/.test(id)) addIdentifier(ids, 'herp' + id, record);
  }
}

export function indexPostings(index, strings, records, tables) {
  for (const [i, table] of tables.entries()) {
    const target = i === 0 ? index.text : index.species;
    for (const [stringId, deltas] of table) {
      const label = strings[stringId], key = words(fold(label));
      if (!key) continue;
      if (!index.vocabulary.has(key)) index.vocabulary.set(key, label);
      if (!target.has(key)) target.set(key, []);
      const matches = target.get(key);
      let offset = 0;
      for (const delta of deltas) {
        offset += delta;
        matches.push(records[offset]);
      }
    }
  }
}

function indexLayer(layer, schema) {
  const index = newSearchIndex();
  const { ids, text, species, vocabulary } = index;
  indexIdentifiers(layer, schema.records, ids);
  const normalized = new Map();
  const fields = schema.labels.flatMap((label, i) => textFields.has(fold(label)) ? [i] : []);
  const taxonFields = schema.labels.flatMap((label, i) => ['Genus', 'GBIF genus', 'GBIF identification', 'Species'].includes(label) ? [i] : []);
  function addValue(table, value, record) {
    if (!value) return;
    if (!normalized.has(value)) normalized.set(value, words(fold(value)));
    const key = normalized.get(value);
    if (!key) return;
    addRecord(table, key, record);
    if (!vocabulary.has(key)) vocabulary.set(key, value);
  }
  for (const record of schema.records) {
    for (const i of fields) addValue(text, record.values?.[i], record);
    addValue(species, record.species || record.values?.[schema.speciesField], record);
    for (const i of taxonFields) addValue(species, record.values[i], record);
    addValue(text, record.commonName, record);
  }
  return index;
}

function completionsFor(index) {
  if (index.completions) return index.completions;
  // Index word starts so "mig" can suggest "Turdus migratorius". Each
  // keystroke only visits the matching part of this sorted vocabulary.
  const completions = [];
  for (const [key, label] of index.vocabulary) {
    completions.push({ prefix: key, firstWord: true, key, label });
    for (let i = key.indexOf(' '); i !== -1; i = key.indexOf(' ', i + 1)) {
      completions.push({ prefix: key.slice(i + 1), firstWord: false, key, label });
    }
  }
  completions.sort(suggestionOrder);
  index.completions = completions;
  return completions;
}

export function createRecordSearch(schemas) {
  const indexes = new Map();
  function getIndex(layer) {
    if (!indexes.has(layer)) indexes.set(layer, schemas[layer].index || indexLayer(layer, schemas[layer]));
    return indexes.get(layer);
  }

  function records(layer, filter) {
    if (!schemas[layer].records) return [];
    if (!filter) return schemas[layer].records;
    const index = getIndex(layer);
    if (index.lastFilter === filter) return index.matches;
    const matches = new Set();
    if (filter.choices.length) {
      for (const choice of filter.choices) {
        const key = words(fold(choice));
        for (const table of [index.text, index.species]) {
          for (const row of table.get(key) || []) matches.add(row);
        }
      }
    } else {
      const id = fold(filter.term).replace(/^herp\s+(?=\d)/, 'herp');
      const query = words(id);
      const exact = index.ids.get(id);
      if (Array.isArray(exact)) for (const row of exact) matches.add(row);
      else if (exact) matches.add(exact);
      for (const row of index.species.get(query) || []) matches.add(row);
      if (query && !/^[a-z]*\d[\w-]*$/i.test(id)) {
        for (const [key, rows] of index.text) {
          if (key.includes(query)) for (const row of rows) matches.add(row);
        }
      }
    }
    index.lastFilter = filter;
    index.matches = [...matches];
    return index.matches;
  }

  function suggestions(enabled, term) {
    const query = words(fold(term));
    if (query.length < 2) return [];
    const candidates = [];
    for (const layer of enabled) {
      if (!schemas[layer].records) continue;
      const completions = completionsFor(getIndex(layer));
      const seen = new Set();
      for (let i = firstPrefix(completions, query); i < completions.length; i++) {
        const entry = completions[i];
        if (!entry.prefix.startsWith(query)) break;
        if (!seen.has(entry.key)) candidates.push(entry);
        seen.add(entry.key);
      }
    }
    const labels = new Map();
    for (const { key, label } of candidates.sort(suggestionOrder)) {
      if (!labels.has(key)) labels.set(key, label);
    }
    return [...labels.values()];
  }
  return { records, suggestions };
}
