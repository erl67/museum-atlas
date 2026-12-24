// These are the published catalogue fields. The scientific-name column has its
// own index in the layer schema and can have a different display label.
const textFields = new Set([
  'collector', 'preparator', 'original locality', 'locality', 'county', 'state/province', 'country', 'gbif country',
  'island', 'island group', 'water body', 'continent', 'geologic era', 'geologic period', 'geologic epoch',
  'geologic age', 'stratigraphic group', 'formation', 'member', 'bed',
  'interpreted locality', 'parent locality', 'locality aliases', 'map coordinates',
]);
const rankLabels = { family: 'Family', genus: 'Genus' };
const postingFields = ['text', 'species', 'family', 'genus'];
const rankTerm = /^(family|genus)\s*:\s*(.*)$/;
// Archaeological site numbers can look like catalogue IDs. The original
// locality and its interpreted form often use different spacing.
const siteNumber = /^(\d{1,2}) ?([a-z]{2}) ?(\d+)$/;

function fold(value) {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
}

function coordinateKey(value) {
  // Preserve signs on pairs. Normal punctuation folding would conflate east and west.
  const pair = value.replaceAll('−', '-').match(/^([+-]?\d{1,2}(?:\.\d+)?)\s*,\s*([+-]?\d{1,3}(?:\.\d+)?)$/);
  if (pair && Math.abs(pair[1]) <= 90 && Math.abs(pair[2]) <= 180) {
    return Number(pair[1]) + ', ' + Number(pair[2]);
  }
  const dms = value.match(/^(\d{1,2})°\s*(\d+)['′]\s*(\d+(?:\.\d+)?)["″]\s*([ns])[\s,]+(\d{1,3})°\s*(\d+)['′]\s*(\d+(?:\.\d+)?)["″]\s*([ew])$/);
  if (dms) {
    const axis = i => Number(((Number(dms[i]) + dms[i + 1] / 60 + dms[i + 2] / 3600) *
      ('sw'.includes(dms[i + 3]) ? -1 : 1)).toFixed(8));
    if ([2, 3, 6, 7].every(i => dms[i] < 60) && Math.abs(axis(1)) <= 90 && Math.abs(axis(5)) <= 180) {
      return axis(1) + ', ' + axis(5);
    }
  }
  return '';
}

function words(value) {
  if (/^[+\d−-]/.test(value) && (value.includes(',') || value.includes('°'))) {
    const pair = coordinateKey(value);
    if (pair) return pair;
  }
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

export function newSearchIndex() {
  return { ids: new Map(), text: new Map(), species: new Map(), family: new Map(), genus: new Map(), vocabulary: new Map() };
}

function searchKey(field, label) {
  const key = words(fold(label));
  if (field === 'family' && !/^(?:[a-z]+(?:idae|aceae)|compositae|cruciferae|gramineae|guttiferae|labiatae|leguminosae|palmae|umbelliferae)$/.test(key)) return '';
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
    if (record.occurrenceID !== undefined) {
      // The occurrence suffix is a search alias only. Keep the original catalogue text.
      const suffix = /^urn:catalog:CM:VP:(\d+)$/i.exec(record.occurrenceID)?.[1];
      for (const alias of new Set([record.gbif, fold(record.occurrenceID), suffix])) {
        if (alias && alias !== id) addIdentifier(ids, alias, record);
      }
    }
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
  // Long herbarium localities contain millions of word starts. Keep just
  // the key and offset for each, indexed by the minimum two-letter query.
  const completions = new Map();
  function add(key, start) {
    if (start + 2 > key.length) return;
    const prefix = key.slice(start, start + 2);
    if (!completions.has(prefix)) completions.set(prefix, []);
    completions.get(prefix).push(key, start);
  }
  for (const key of index.vocabulary.keys()) {
    const separator = key.indexOf(': ');
    if (separator >= 0) {
      add(key, separator + 2);
      continue;
    }
    if ((index.family.has(key) || index.genus.has(key)) && !index.text.has(key)) continue;
    add(key, 0);
    for (let i = key.indexOf(' '); i !== -1; i = key.indexOf(' ', i + 1)) {
      add(key, i + 1);
    }
  }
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
      const trinomial = !exact && layer.startsWith('paleontology-') && siteNumber.exec(query);
      if (Array.isArray(exact)) for (const row of exact) matches.add(row);
      else if (exact) matches.add(exact);
      for (const table of [index.species, index.family, index.genus]) {
        for (const row of table.get(query) || []) matches.add(row);
      }
      if (query.includes(',')) {
        for (const row of index.text.get(query) || []) matches.add(row);
      } else if (trinomial) {
        const [, state, county, site] = trinomial;
        const code = new RegExp('\\b' + state + ' ?' + county + ' ?' + site + '\\b');
        for (const [key, rows] of index.text) {
          if (code.test(key)) for (const row of rows) matches.add(row);
        }
      } else if (query && !/^[a-z]*\d[\w-]*$/i.test(id)) {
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
      const pairs = completionsFor(index).get(query.slice(0, 2)) || [];
      for (let i = 0; i < pairs.length; i += 2) {
        const key = pairs[i], start = pairs[i + 1];
        if (key.includes(',') && !typed.includes(',') && !typed.includes('°')) continue;
        if (!key.startsWith(query, start) || (rankPrefix && !key.startsWith(rankPrefix))) continue;
        candidates.push({ prefix: key.slice(start), firstWord: !start || key[start - 2] === ':',
          key, label: index.vocabulary.get(key) });
      }
    }
    const labels = new Map();
    for (const { key, label } of candidates.sort(suggestionOrder)) {
      if (!labels.has(key)) labels.set(key, label);
    }
    return [...labels.values()];
  }
  // Classify a submitted search using only existing indexes. The text index
  // combines people, places and common names, so it cannot distinguish them.
  function category(enabled, filter) {
    const layers = [...enabled];
    const loaded = layers.map(layer => indexes.get(layer)).filter(Boolean);
    const selected = filter.choices.length > 0;
    const kinds = new Set();
    for (const term of selected ? filter.choices : [filter.term]) {
      const id = fold(term).replace(/^herp\s+(?=\d)/, 'herp');
      const rank = rankTerm.exec(id);
      const key = words(id);
      if (rank) kinds.add(rank[1]);
      else if (!selected && loaded.some(index => index.ids.has(id))) return 'catalogue';
      else if (!selected && siteNumber.test(key) && layers.some(layer => layer.startsWith('paleontology-'))) return;
      else if (!selected && /^[a-z]*\d[\w-]*$/i.test(id)) return 'catalogue';
      else if (loaded.some(index => index.text.has(key))) return;
      else if (!selected && loaded.some(index => index.genus.has(key))) kinds.add('genus');
      else if (!selected && loaded.some(index => index.family.has(key))) kinds.add('family');
      else if (loaded.some(index => index.species.has(key))) {
        // Species postings also contain higher ranks and one-word identifications.
        kinds.add(/^[a-z]+ [a-z-]+(?: [a-z-]+)?$/.test(id) && !/\b(?:sp|spp|cf|aff)\b/.test(id)
          ? 'species' : 'taxonomy');
      } else return;
    }
    return kinds.size === 1 ? [...kinds][0] : 'taxonomy';
  }
  return { records, suggestions, category };
}
