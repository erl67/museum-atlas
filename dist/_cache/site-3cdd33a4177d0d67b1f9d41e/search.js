// These are the published catalogue fields. The scientific-name column has its
// own index in the layer schema and can have a different display label.
const textFields = new Set(['collector', 'preparator', 'original locality', 'locality', 'county', 'state/province', 'country']);
const suggestionLimit = 6;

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

function indexLayer(layer, schema) {
  const ids = new Map(), text = new Map(), species = new Map(), vocabulary = new Map();
  const normalized = new Map();
  const fields = schema.labels.flatMap((label, i) => textFields.has(fold(label)) ? [i] : []);
  function addValue(table, value, record) {
    if (!value) return;
    if (!normalized.has(value)) normalized.set(value, words(fold(value)));
    const key = normalized.get(value);
    if (!key) return;
    addRecord(table, key, record);
    if (!vocabulary.has(key)) vocabulary.set(key, value);
  }
  for (const record of schema.records) {
    const id = fold(record.id);
    addRecord(ids, id, record);
    const digits = /^[a-z]*(\d+)(?:[-a-z].*)?$/.exec(id)?.[1];
    if (digits && digits !== id) addRecord(ids, digits, record);
    if (layer === 'eggs' && /^\d/.test(id)) addRecord(ids, 'e' + id, record);
    for (const i of fields) addValue(text, record.values?.[i], record);
    addValue(species, record.species || record.values?.[schema.speciesField], record);
    addValue(text, record.commonName, record);
  }
  // Index word starts so "mig" can suggest "Turdus migratorius". Each
  // keystroke only visits the matching part of this sorted vocabulary.
  const completions = [];
  for (const [key, label] of vocabulary) {
    completions.push({ prefix: key, firstWord: true, key, label });
    for (let i = key.indexOf(' '); i !== -1; i = key.indexOf(' ', i + 1)) {
      completions.push({ prefix: key.slice(i + 1), firstWord: false, key, label });
    }
  }
  completions.sort(suggestionOrder);
  return { ids, text, species, completions };
}

export function createRecordSearch(schemas) {
  const indexes = new Map();
  function getIndex(layer) {
    if (!indexes.has(layer)) indexes.set(layer, indexLayer(layer, schemas[layer]));
    return indexes.get(layer);
  }

  function records(layer, filter) {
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
      const id = fold(filter.term);
      const query = words(id);
      for (const row of index.ids.get(id) || []) matches.add(row);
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
      const { completions } = getIndex(layer);
      const seen = new Set();
      for (let i = firstPrefix(completions, query); i < completions.length && seen.size < suggestionLimit; i++) {
        const entry = completions[i];
        if (!entry.prefix.startsWith(query)) break;
        if (!seen.has(entry.key)) candidates.push(entry);
        seen.add(entry.key);
      }
    }
    const labels = new Map();
    for (const { key, label } of candidates.sort(suggestionOrder)) {
      if (!labels.has(key)) labels.set(key, label);
      if (labels.size === suggestionLimit) break;
    }
    return [...labels.values()];
  }
  return { records, suggestions };
}
