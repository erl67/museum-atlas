// These are the published catalogue fields. The scientific-name column has its
// own index in the layer schema and can have a different display label.
const textFields = new Set(['collector', 'preparator', 'original locality', 'locality', 'county', 'state/province', 'country', 'island', 'water body', 'continent']);
const rankLabels = { family: 'Family', genus: 'Genus' };
const postingFields = ['text', 'species', 'family', 'genus'];
const rankTerm = /^(family|genus)\s*:\s*(.*)$/;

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
  return { ids: new Map(), text: new Map(), species: new Map(), family: new Map(), genus: new Map(), vocabulary: new Map() };
}

function searchKey(field, label) {
  const key = words(fold(label));
  if (field === 'family' && !/^[a-z]+idae$/.test(key)) return '';
  if (field === 'genus' && (!/^[a-z]+$/.test(key) || /^(unknown|unidentified|duck|passeriform)$/.test(key))) return '';
  return key;
}

function rememberLabel(index, field, key, label) {
  const rank = rankLabels[field];
  const id = rank ? field + ': ' + key : key;
  if (!index.vocabulary.has(id)) index.vocabulary.set(id, rank ? rank + ': ' + label : label);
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
    const id = fold(record.id);
    addIdentifier(ids, id, record);
    const digits = /^[a-z]*(\d+)(?:[-a-z].*)?$/.exec(id)?.[1];
    if (digits && digits !== id) addIdentifier(ids, digits, record);
    if (layer === 'eggs' && /^\d/.test(id)) addIdentifier(ids, 'e' + id, record);
    if (layer === 'herps' && /^\d/.test(id)) addIdentifier(ids, 'herp' + id, record);
  }
}

export function indexPostings(index, strings, records, tables) {
  for (const [i, table] of tables.entries()) {
    const field = postingFields[i];
    if (!field) continue;
    const target = index[field];
    for (const [stringId, deltas] of table) {
      const label = strings[stringId], key = searchKey(field, label);
      if (!key) continue;
      rememberLabel(index, field, key, label);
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

// Inline records and older chunks may only have the catalogue's taxon fields.
export function indexRanks(index, schema, records) {
  const families = ['Family', 'GBIF family'].map(label => schema.labels.indexOf(label)).filter(i => i >= 0);
  const genera = ['Genus', 'GBIF genus'].map(label => schema.labels.indexOf(label)).filter(i => i >= 0);
  function addRank(field, label, record) {
    if (!label) return;
    const key = searchKey(field, label);
    if (!key) return;
    addRecord(index[field], key, record);
    rememberLabel(index, field, key, label);
  }
  for (const record of records) {
    const familyNames = new Set([record.family, ...families.map(i => record.values?.[i])].filter(Boolean));
    for (const family of familyNames) addRank('family', family, record);
    const names = new Set([record.genus, ...genera.map(i => record.values?.[i])].filter(Boolean));
    if (!names.size) {
      const scientific = record.species || record.values?.[schema.speciesField] || '';
      const genus = /^([A-Z][a-z]+)\s+[a-z][a-z-]+\b/.exec(scientific)?.[1];
      if (genus) names.add(genus);
    }
    for (const genus of names) addRank('genus', genus, record);
  }
}

function indexLayer(layer, schema) {
  const index = newSearchIndex();
  const { ids, text, species, vocabulary } = index;
  indexIdentifiers(layer, schema.records, ids);
  const normalized = new Map();
  const fields = schema.labels.flatMap((label, i) => textFields.has(fold(label)) ? [i] : []);
  const taxonFields = schema.labels.flatMap((label, i) =>
    ['Genus', 'GBIF genus', 'GBIF identification', 'Species', 'Museum species', 'Order'].includes(label) ? [i] : []);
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
    for (const i of taxonFields) addValue(species, record.values?.[i], record);
    addValue(text, record.commonName, record);
  }
  indexRanks(index, schema, schema.records);
  return index;
}

function completionsFor(index) {
  if (index.completions) return index.completions;
  // Index word starts so "mig" can suggest "Turdus migratorius". Each
  // keystroke only visits the matching part of this sorted vocabulary.
  const completions = [];
  for (const [key, label] of index.vocabulary) {
    const separator = key.indexOf(': ');
    if (separator >= 0) {
      completions.push({ prefix: key.slice(separator + 2), firstWord: true, key, label });
      continue;
    }
    if ((index.family.has(key) || index.genus.has(key)) && !index.text.has(key)) continue;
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
    const selected = filter.choices.length > 0;
    for (const term of selected ? filter.choices : [filter.term]) {
      const id = fold(term).replace(/^herp\s+(?=\d)/, 'herp');
      const ranked = rankTerm.exec(id);
      if (ranked) {
        for (const row of index[ranked[1]].get(words(ranked[2])) || []) matches.add(row);
        continue;
      }
      const query = words(id);
      if (selected) {
        for (const table of [index.text, index.species]) {
          for (const row of table.get(query) || []) matches.add(row);
        }
        continue;
      }
      const exact = index.ids.get(id);
      if (Array.isArray(exact)) for (const row of exact) matches.add(row);
      else if (exact) matches.add(exact);
      for (const table of [index.species, index.family, index.genus]) {
        for (const row of table.get(query) || []) matches.add(row);
      }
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
    const typed = fold(term);
    const ranked = rankTerm.exec(typed);
    const query = words(ranked ? ranked[2] : typed);
    if (query.length < 2) return [];
    const rankPrefix = ranked ? ranked[1] + ': ' : '';
    const candidates = [];
    const loaded = [...enabled].filter(layer => schemas[layer].records).map(getIndex);
    for (const index of loaded) {
      const completions = completionsFor(index);
      const seen = new Set();
      for (let i = firstPrefix(completions, query); i < completions.length; i++) {
        const entry = completions[i];
        if (!entry.prefix.startsWith(query)) break;
        if (rankPrefix && !entry.key.startsWith(rankPrefix)) continue;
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
