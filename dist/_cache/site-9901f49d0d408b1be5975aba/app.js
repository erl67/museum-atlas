import { createRecordMap, layers, positionKey, visibleLocations } from './record-map.js';
import { createRecordSearch } from './search.js';
import { createCollectionControls } from './collections.js';

const byId = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const classic = params.get('layout') === 'classic';
const formatter = new Intl.NumberFormat('en-US');
const collator = new Intl.Collator('en', { numeric: true });

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function shape(layer) {
  const symbol = element('span', null, 'shape ' + layer);
  symbol.setAttribute('aria-hidden', 'true');
  return symbol;
}

function action(text, className, callback) {
  const button = element('button', text, className);
  button.type = 'button';
  button.addEventListener('click', callback);
  return button;
}

function referenceLink(label, href, className) {
  const link = element('a', label, className);
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function iconControl(control, label, icon) {
  icon.setAttribute('aria-hidden', 'true');
  control.setAttribute('aria-label', label);
  control.title = label;
  control.append(icon);
  return control;
}

function recordIconButton(label, iconClass, callback) {
  return iconControl(action('', null, callback), label, element('span', null, iconClass));
}

function wikipediaIconLink(label, url) {
  const mark = element('img', null, 'wikipedia-icon');
  mark.src = new URL('./art/wikipedia-w.svg', document.baseURI).href;
  mark.alt = '';
  return iconControl(referenceLink('', url), label, mark);
}

function shareRecordButton(layer, id) {
  const status = element('span', '', 'sr-only');
  status.setAttribute('role', 'status');
  let reset;
  const button = recordIconButton('Share record', 'share-icon', async () => {
    const url = new URL(window.location.href);
    url.search = new URLSearchParams({ layer, record: id });
    if (classic) url.searchParams.set('layout', 'classic');
    url.hash = '';
    try {
      await navigator.clipboard.writeText(url.href);
    } catch {
      window.prompt('Copy this record link', url.href);
      return;
    }
    button.classList.add('copied');
    status.textContent = 'Record link copied';
    clearTimeout(reset);
    reset = setTimeout(() => {
      button.classList.remove('copied');
      status.textContent = '';
    }, 2000);
  });
  return [button, status];
}

function scientificName(schema, record) {
  return (record.species || record.values?.[schema.speciesField] || '').trim();
}

export function recordLinks(layer, schema, record) {
  const links = [];
  if (layer === 'eggs') {
    const slip = /^\d/.test(record.id) ? 'E' + record.id : record.id;
    links.push(['View egg slip', 'https://ericlaslo.com/birds/eggs/' + encodeURIComponent(slip)]);
  }
  if (record.database) links.push(['Collection database', record.database]);
  const species = scientificName(schema, record).split(/\s+/, 2).join(' ');
  if (record.wikipedia) {
    links.push(['Wikipedia article', record.wikipedia]);
  } else if (species && !/^(unknown|unidentified|no specimen|aves)$/i.test(species) && !/\bsp\.?$/i.test(species)) {
    links.push(['Search Wikipedia', 'https://en.wikipedia.org/w/index.php?' + new URLSearchParams({ search: species })]);
  }
  return links;
}

function notice(message) {
  byId('notice').textContent = message;
  byId('notice').hidden = !message;
}

function configureGuide() {
  const guide = byId('guide');
  byId('guide-open').onclick = () => guide.showModal();
  byId('guide-close').onclick = () => guide.close();
  guide.addEventListener('click', event => { if (event.target === guide) guide.close(); });
}

function configureLayout() {
  const toggle = byId('search-toggle');
  if (classic) return (_collection, label) => toggle.before(label);

  notice('Loading the map…');
  const header = document.querySelector('.masthead');
  header.querySelector('h1').textContent = 'Collection Atlas';
  const layout = byId('floating-controls').content.cloneNode(true);
  const form = byId('search-panel');
  const collections = layout.querySelector('.collection-controls');
  const row = form.querySelector('.search-row');
  row.prepend(toggle);
  const reset = element('button', '×', 'reset-search-bar');
  reset.type = 'button';
  reset.id = 'reset-search-bar';
  reset.hidden = true;
  reset.title = 'Reset search';
  reset.setAttribute('aria-label', 'Reset search');
  row.append(reset);
  form.querySelector('label').className = 'sr-only';
  const filterButton = element('button', 'Filter', 'search-filter');
  filterButton.type = 'submit';
  form.querySelector('.search-actions').append(filterButton);
  toggle.setAttribute('aria-controls', 'search-options');
  byId('search-options').hidden = true;
  const input = byId('search-term');
  input.placeholder = 'Number, name, or place';
  input.removeAttribute('aria-describedby');
  byId('search-hint').remove();
  form.hidden = false;
  form.inert = true;
  layout.querySelector('.atlas-card').append(header.querySelector('.brand'), byId('guide-open'), form);
  header.className = 'map-dock';
  header.replaceChildren(layout);
  document.body.classList.add('map-first');
  byId('atlas').prepend(header);
  byId('guide-layers').textContent = 'Open Birds and use its checkboxes to choose the layers.';
  byId('guide-search').textContent = 'In the search field, enter';
  byId('guide-search-view').textContent = 'Submitting a search filters the markers and opens the record card if there is a single match.';
  byId('guide-result-view').textContent = 'Choosing a row from the results list centers the globe over its location at your current zoom.';
  const summary = element('span', '', 'layer-summary');
  summary.id = 'layer-summary';
  byId('clear-search').before(summary);
  const projects = document.querySelector('.projects-link');
  const icon = element('img');
  icon.src = new URL('./art/bird-projects.svg', document.baseURI).href;
  icon.alt = 'Bird collection projects';
  icon.width = icon.height = 22;
  projects.title = icon.alt;
  projects.replaceChildren(icon);
  document.querySelector('.footer-right').append(projects);
  const contact = byId('floating-guide-contact');
  contact.replaceWith(contact.content.cloneNode(true));
  return createCollectionControls(collections);
}

function configureSearch(search, enabled, apply) {
  const toggle = byId('search-toggle'), form = byId('search-panel'), input = byId('search-term');
  const list = byId('suggestions'), clear = byId('clear-search');
  const selectAll = byId('select-suggestions');
  const selection = byId('search-selection');
  const clearSelections = byId('clear-selections');
  const disclosure = classic ? form : byId('search-options');
  const reset = byId('reset-search-bar');
  form.inert = false;
  let applied, choices = new Set(), active = -1, expanded = false;

  function markChoices() {
    for (const option of list.children) {
      option.setAttribute('aria-selected', String(choices.has(option.textContent)));
    }
    selectAll.disabled = [...list.children].every(option => choices.has(option.textContent));
    selection.hidden = !choices.size;
    byId('search-selection-count').textContent = formatter.format(choices.size) + ' selected';
  }
  function toggleChoice(option) {
    const value = option.textContent;
    if (choices.has(value)) choices.delete(value);
    else choices.add(value);
    markChoices();
  }

  function displaySuggestions(terms) {
    active = -1;
    input.removeAttribute('aria-activedescendant');
    list.replaceChildren(...terms.map((term, i) => {
      const option = element('li', term);
      option.id = 'suggestion-' + i;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-label', term);
      option.setAttribute('aria-selected', 'false');
      return option;
    }));
    list.hidden = !terms.length;
    selectAll.hidden = terms.length < 2;
    markChoices();
    input.setAttribute('aria-expanded', String(!list.hidden));
    list.scrollTop = 0;
    disclosure.hidden = !expanded || (!classic && !input.value.trim() && !choices.size);
    toggle.setAttribute('aria-expanded', String(!disclosure.hidden));
  }

  function updateSuggestions() {
    displaySuggestions([...new Set([...choices, ...search.suggestions(enabled, input.value)])]);
  }

  function close(focus = false) {
    expanded = false;
    input.value = applied?.term || '';
    choices = new Set(applied?.choices);
    displaySuggestions([]);
    if (focus) toggle.focus();
  }
  function submit(filter, keepOpen = false) {
    applied = filter;
    if (keepOpen) {
      input.value = '';
      choices.clear();
      displaySuggestions([]);
      input.focus();
    } else {
      close(true);
    }
    const count = applied?.choices.length || 0;
    const label = count > 3 ? formatter.format(count) + ' selections' : applied?.choices.join(' · ') || applied?.term || '';
    byId('active-term').textContent = label;
    clear.hidden = !applied;
    clear.title = 'Clear search for “' + label + '”';
    clear.setAttribute('aria-label', clear.title);
    if (reset) reset.hidden = !applied;
    toggle.classList.toggle('filtered', Boolean(applied));
    apply(applied);
  }
  function open() {
    if (expanded) return;
    expanded = true;
    input.value = applied?.term || '';
    choices = new Set(applied?.choices);
    updateSuggestions();
    input.focus();
    input.select();
  }
  toggle.onclick = () => {
    if (!disclosure.hidden) close(true);
    else if (expanded) input.focus();
    else open();
  };
  if (!classic) input.addEventListener('focus', open);
  clear.onclick = () => submit(null);
  if (reset) reset.onclick = () => submit(null);
  byId('clear-search-panel').onclick = () => submit(null, true);
  clearSelections.onclick = () => {
    choices.clear();
    updateSuggestions();
    input.focus();
  };
  selectAll.onclick = () => {
    for (const option of list.children) choices.add(option.textContent);
    markChoices();
    input.focus();
  };
  form.onsubmit = event => {
    event.preventDefault();
    const term = input.value.trim();
    submit(term || choices.size ? { term, choices: [...choices] } : null);
  };
  input.oninput = updateSuggestions;
  form.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      event.stopPropagation();
      if (list.hidden) close(true);
      else displaySuggestions([]);
    } else if (event.target === input && active >= 0 && (event.key === ' ' || event.key === 'Enter')) {
      event.preventDefault();
      if (event.key === ' ') toggleChoice(list.children[active]);
      else {
        choices.add(list.children[active].textContent);
        form.requestSubmit();
      }
    } else if (event.target === input && ['ArrowDown', 'ArrowUp'].includes(event.key) && !list.hidden) {
      event.preventDefault();
      const options = list.children;
      if (active !== -1) options[active].classList.remove('highlight');
      active = event.key === 'ArrowDown' ? (active + 1) % options.length :
        (active <= 0 ? options.length - 1 : active - 1);
      options[active].classList.add('highlight');
      input.setAttribute('aria-activedescendant', options[active].id);
      options[active].scrollIntoView({ block: 'nearest' });
    }
  };
  list.onmousedown = event => event.preventDefault();
  list.onclick = event => {
    const option = event.target.closest('[role=option]');
    if (option) toggleChoice(option);
  };
  function dismissOutside(event) {
    if (expanded && !form.contains(event.target) && !toggle.contains(event.target)) close();
  }
  document.addEventListener('pointerdown', dismissOutside);
  document.addEventListener('focusin', dismissOutside);
}

async function openAtlas() {
  const addLayerControl = configureLayout();
  configureGuide();
  const layerId = params.get('layer');
  const sharedId = params.get('record');
  const layerEntries = Object.entries(layers).filter(([, layer]) => !classic || !layer.floatingOnly);
  const knownLayer = layerEntries.some(([id]) => id === layerId);
  const defaults = layerEntries.filter(([, layer]) => classic || layer.defaultEnabled !== false).map(([id]) => id);
  const enabled = new Set(sharedId === null && knownLayer ? [layerId] : defaults);
  if (sharedId !== null && knownLayer) enabled.add(layerId);
  const panel = byId('details');
  const snapshotUrl = new URL(document.querySelector('meta[name="atlas-records"]').content, document.baseURI);
  let snapshot, cartography, locations, selectedKey, selectedMember;
  let search, filter;
  let resultList, resultRow, resultScroll = 0;
  const layerCounts = new Map();

  function closeDetails(focus = false) {
    if (cartography) {
      cartography.select();
      if (classic && !filter && !panel.hidden) cartography.resetPadding();
    }
    panel.hidden = true;
    panel.replaceChildren();
    selectedKey = selectedMember = undefined;
    if (focus) cartography.map.getCanvas().focus({ preventScroll: true });
  }

  function panelHeading(label, chooser = false) {
    panel.classList.remove('search-record');
    const close = action('×', 'close', () => closeDetails(true));
    close.setAttribute('aria-label', 'Close record panel');
    const title = element('h2', label, chooser ? 'chooser-title' : null);
    title.id = 'detail-title';
    title.tabIndex = -1;
    panel.replaceChildren(close);
    return title;
  }

  function makeChooser(members, choose) {
    const list = element('ul', null, 'chooser');
    const layerOrder = Object.keys(layers);
    const sorted = [...members].sort((a, b) =>
      layerOrder.indexOf(a.layer) - layerOrder.indexOf(b.layer) || collator.compare(a.record.id, b.record.id));
    for (const entry of sorted) {
      const li = element('li');
      const button = action('', 'chooser-item', event => choose(entry, event.currentTarget));
      const layer = element('span', null, 'chooser-layer');
      layer.append(shape(entry.layer), layers[entry.layer].name);
      button.append(layer);
      const name = scientificName(snapshot.layers[entry.layer], entry.record);
      if (name) button.append(element('i', name));
      button.append(element('strong', entry.record.id));
      li.append(button);
      list.append(li);
    }
    return list;
  }

  function showResults(focus = true) {
    if (!resultList) {
      const matches = [...locations.values()].flatMap(group => group.members);
      resultList = makeChooser(matches, (entry, row) => {
        resultRow = row;
        resultScroll = panel.scrollTop;
        const group = locations.get(positionKey(entry.record.point));
        show(group, entry);
        if (!classic) panel.classList.add('search-record');
        cartography.revealRecord(group.point, panel);
      });
      resultList.classList.add('search-results');
    }
    selectedKey = selectedMember = undefined;
    cartography.select();
    const title = panelHeading('Search results (' + formatter.format(resultList.children.length) + ')', true);
    panel.append(title, resultList);
    panel.hidden = false;
    panel.scrollTop = resultScroll;
    if (focus) (resultRow || title).focus({ preventScroll: true });
  }

  function showSearchMatches(count, focus = true) {
    if (count > 1) return showResults(focus);
    show(locations.values().next().value, undefined, focus);
    if (!classic) panel.classList.add('search-record');
  }

  function show(group, member, focus = true) {
    if (!group) return closeDetails();
    if (!member && group.members.length === 1) member = group.members[0];
    selectedKey = group.key;
    selectedMember = member;
    cartography.select(group.key);
    const title = member
      ? panelHeading(member.record.id)
      : panelHeading('Shared location (' + formatter.format(group.members.length) + ')', true);
    const backLinks = element('div', null, 'record-back-links');
    if (member) {
      const { layer, record } = member;
      const schema = snapshot.layers[layer];
      const line = element('div', null, 'record-layer');
      line.append(shape(layer), layers[layer].name);
      panel.append(line, title);
      const fields = element('dl');
      const scientific = scientificName(schema, record);
      if (scientific) {
        const row = element('div', null, 'field');
        const name = element('dd', scientific);
        if (record.commonName) name.append(element('span', record.commonName, 'common-name'));
        row.append(element('dt', 'Name'), name);
        fields.append(row);
      }
      for (const [index, label] of schema.labels.entries()) {
        if (index === schema.speciesField) continue;
        const value = record.values?.[index];
        if (!value) continue;
        const row = element('div', null, 'field');
        row.append(element('dt', label), element('dd', value));
        fields.append(row);
      }
      if (fields.children.length) panel.append(fields);
      if (record.method) panel.append(element('p', 'Approximate position · ' + record.method, 'position'));
      for (const path of record.images || []) {
        const img = element('img', null, 'record-image');
        img.src = new URL(path, document.baseURI).href;
        img.alt = 'Collection image for ' + record.id;
        panel.append(img);
      }
      const links = element('nav', null, 'record-links');
      links.setAttribute('aria-label', 'Record references');
      const actions = element('div', null, 'record-share-row');
      for (const [label, url] of recordLinks(layer, schema, record)) {
        if (label === 'View egg slip') title.after(referenceLink(label, url, 'egg-slip-link'));
        else if (label === 'Search Wikipedia' || label === 'Wikipedia article') actions.append(wikipediaIconLink(label, url));
        else links.append(referenceLink(label, url));
      }
      if (group.members.length > 1) {
        backLinks.append(action('View all ' + formatter.format(group.members.length) + ' records here', 'back', () => show(group)));
      }
      const center = recordIconButton('Center map on record', 'center-icon', () => {
        cartography.focusRecord(record.point, panel, 2.375);
      });
      actions.append(center, ...shareRecordButton(layer, record.id));
      links.append(actions);
      panel.append(links);
    } else {
      panel.append(title, makeChooser(group.members, entry => show(group, entry)));
    }
    if (filter && (locations.size > 1 || group.members.length > 1)) {
      backLinks.append(action('Back to search results', 'back', () => showResults()));
    }
    if (backLinks.children.length) panel.append(backLinks);
    panel.hidden = false;
    panel.scrollTop = 0;
    if (focus) title.focus({ preventScroll: true });
  }

  function refresh(focusResults = false) {
    if (!classic) {
      byId('layer-summary').textContent = 'Birds: ' + (enabled.size === layerEntries.length
        ? 'All'
        : layerEntries.filter(([id]) => enabled.has(id)).map(([, layer]) => layer.name).join(', ') || 'None');
    }
    resultList = resultRow = undefined;
    resultScroll = 0;
    const recordsByLayer = new Map();
    let count = 0;
    for (const [id, badge] of layerCounts) {
      let number = 0;
      if (enabled.has(id)) {
        const records = search.records(id, filter);
        recordsByLayer.set(id, records);
        number = records.length;
        count += number;
      } else if (!filter) {
        number = snapshot.layers[id].records.length;
      }
      badge.textContent = formatter.format(number);
    }
    locations = visibleLocations(recordsByLayer);
    cartography.replace(locations);
    const countText = formatter.format(count) + (count === 1 ? ' record shown' : ' records shown');
    if (filter && count) {
      const button = action(countText, 'result-count-button', () => showSearchMatches(count));
      button.setAttribute('aria-label', count === 1 ? 'Show matched record' : 'Show search results (' + formatter.format(count) + ')');
      byId('map-count').replaceChildren(button);
    } else {
      byId('map-count').textContent = countText;
    }
    if (count) notice('');
    else if (!enabled.size) notice(classic ? 'Select a layer in the header to show records.' : 'Open Birds and select a layer to show records.');
    else if (filter) notice('No matches in the selected layers. Try another term or clear the search.');
    else notice('No mapped records in the selected layers.');
    if (filter && count) {
      showSearchMatches(count, focusResults);
    } else if (filter) {
      closeDetails();
    } else if (selectedKey) {
      const group = locations.get(selectedKey);
      const member = group?.members.find(e => e.layer === selectedMember?.layer && e.record.id === selectedMember?.record.id);
      if (!group || (selectedMember && !member)) closeDetails();
      else show(group, member, false);
    }
  }

  const fetchSnapshot = async () => {
    const response = await fetch(snapshotUrl);
    if (!response.ok) throw new Error('Catalogue data returned HTTP ' + response.status);
    return response.json();
  };
  const coordinates = ({ lng, lat }) => {
    byId('coordinates').textContent = Math.abs(lat).toFixed(2) + '° ' + (lat < 0 ? 'S' : 'N') + '   ' +
      Math.abs(lng).toFixed(2) + '° ' + (lng < 0 ? 'W' : 'E');
  };
  [snapshot, cartography] = await Promise.all([
    fetchSnapshot(),
    createRecordMap(byId('map'), group => show(group), coordinates,
      () => notice('Part of the map could not load. Refresh to try again.'),
      { classic, floatingControls: document.querySelectorAll('.atlas-card, .collection-strip') }),
  ]);
  search = createRecordSearch(snapshot.layers);
  configureSearch(search, enabled, query => {
    if (filter && !query) closeDetails();
    filter = query;
    refresh(Boolean(query));
    if (!classic || !query || !locations.size) return;
    if (locations.size === 1) cartography.focusRecord(locations.values().next().value.point, panel);
    else cartography.focusLocations(panel);
  });
  byId('demo-label').hidden = snapshot.mode !== 'development';
  for (const [id, layer] of layerEntries) {
    snapshot.layers[id] ??= { labels: [], records: [] };
    const label = element('label', null, 'layer');
    const input = element('input');
    input.type = 'checkbox';
    input.checked = enabled.has(id);
    input.name = id;
    input.setAttribute('aria-label', layer.name);
    input.onchange = () => {
      if (input.checked) enabled.add(id);
      else enabled.delete(id);
      refresh();
    };
    const badge = element('span', null, 'layer-count');
    layerCounts.set(id, badge);
    label.append(input, shape(id), element('span', layer.name), badge);
    addLayerControl(layer.collection, label);
  }
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !byId('guide').open && !panel.hidden) closeDetails(true);
  });
  refresh();
  if (sharedId !== null) {
    const record = knownLayer && snapshot.layers[layerId].records.find(entry => entry.id === sharedId);
    if (record) {
      const group = locations.get(positionKey(record.point));
      show(group, group.members.find(entry => entry.record === record), false);
      cartography.focusRecord(record.point, panel);
    } else {
      notice('This shared record is unavailable. You can still explore the atlas.');
    }
  }
  return cartography.map;
}

export const ready = openAtlas();
ready.catch(error => {
  console.error(error);
  notice('The atlas could not load. Refresh the page and check that your browser supports WebGL.');
  byId('map-count').textContent = 'Map unavailable';
});
