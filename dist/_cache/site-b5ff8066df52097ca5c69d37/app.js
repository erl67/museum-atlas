import { createRecordMap, groupRecords, layers } from './record-map.js';
import { createRecordSearch } from './search.js';
import { createCollectionControls } from './collections.js';
import { addGroups, readCompressedJSON } from './chunks.js';

const byId = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const classic = params.get('layout') === 'classic';
const formatter = new Intl.NumberFormat('en-US');
const collator = new Intl.Collator('en', { numeric: true });
const collectionTitleNames = new Map([
  ['birds', 'Bird'], ['herps', 'Herps'], ['mammals', 'Mammal'], ['mollusks', 'Mollusk'],
  ['paleontology', 'Paleo'], ['paleobotany', 'Paleobotany'], ['botany', 'Botany'],
]);

function collectionPageTitle(collection, detail = 'Collection') {
  const name = collectionTitleNames.get(collection?.toLowerCase()) ?? collection;
  return name ? `CM Atlas ${name} ${detail}` : 'Collection Atlas';
}

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function shape(layer) {
  const symbol = element('span', null, 'shape ' + (layers[layer].collection === 'Birds' ? layer : 'gbif'));
  symbol.style.backgroundColor = layers[layer].color;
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

function appendSections(parent, sections) {
  for (const [label, text] of Object.entries(sections)) {
    const section = element('details', null, 'record-section');
    section.append(element('summary', label), element('p', text));
    parent.append(section);
  }
}

function fossilNotes(record) {
  const block = element('section', null, 'fossil-notes');
  const heading = element('h3', 'About this fossil');
  heading.tabIndex = -1;
  block.append(heading);
  const { sections, sources, books, taxon } = record.fossil;
  appendSections(block, { ...sections, ...record.sections });
  const reading = element('details', null, 'record-section fossil-sources');
  reading.append(element('summary', 'Sources and further reading'));
  for (const [key, label] of Object.entries(sources)) {
    const { citation, url } = books[key];
    const source = element('p');
    source.append(element('strong', label), referenceLink(citation, url));
    reading.append(source);
  }
  if (taxon) {
    const credit = element('p', 'Taxonomy and ecological comparisons adapted from ');
    const url = 'https://paleobiodb.org/data1.2/taxa/single.json?id=' + taxon + '&show=full,ref&vocab=pbdb';
    credit.append(referenceLink('Paleobiology Database contributors', url), ' (',
      referenceLink('CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/'), ').');
    reading.append(credit);
  }
  block.append(reading);
  return block;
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

function recordIconLink(label, url, filename) {
  const mark = element('img', null, 'record-link-icon');
  mark.src = new URL('./art/' + filename, document.baseURI).href;
  mark.alt = '';
  return iconControl(referenceLink('', url), label, mark);
}

function shareButton(subject, getUrl) {
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(svgNamespace, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  const size = subject === 'map view' ? '15' : '18';
  icon.setAttribute('width', size);
  icon.setAttribute('height', size);
  icon.setAttribute('fill', 'none');
  icon.setAttribute('stroke', 'currentColor');
  icon.setAttribute('stroke-width', '2');
  icon.setAttribute('stroke-linecap', 'round');
  icon.setAttribute('stroke-linejoin', 'round');
  const mark = document.createElementNS(svgNamespace, 'path');
  const sharePath = 'M12 15V3m-5 5 5-5 5 5M4 13v7h16v-7';
  mark.setAttribute('d', sharePath);
  icon.append(mark);
  const status = element('span', '', 'sr-only');
  status.setAttribute('role', 'status');
  let reset;
  const button = action('', null, async () => {
    const url = getUrl();
    try {
      await navigator.clipboard.writeText(url.href);
    } catch {
      window.prompt('Copy this ' + subject + ' link', url.href);
      return;
    }
    mark.setAttribute('d', 'm5 12 4 4L19 6');
    status.textContent = subject === 'record' ? 'Record link copied' : 'Map view link copied';
    clearTimeout(reset);
    reset = setTimeout(() => {
      mark.setAttribute('d', sharePath);
      status.textContent = '';
    }, 2000);
  });
  return [iconControl(button, 'Share ' + subject, icon), status];
}

function atlasUrl(member) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  if (classic) url.searchParams.set('layout', 'classic');
  if (member) {
    url.searchParams.set('layer', member.layer);
    url.searchParams.set('record', member.record.id);
  }
  return url;
}

function sharedCamera(view, map) {
  const numbers = key => (view.get(key) || '').split(',').filter(Boolean).map(Number);
  const camera = numbers('map');
  if (camera.length !== 3 || !camera.every(Number.isFinite)) return;
  const [lng, lat, zoom] = camera;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || zoom < -5 || zoom > map.getMaxZoom()) return;
  const options = { center: [lng, lat], zoom };
  const padding = numbers('padding');
  const container = map.getContainer();
  if (padding.length === 4 && padding.every(n => Number.isFinite(n) && n >= 0 && n < 1)) {
    const [top, bottom, left, right] = padding;
    if (top + bottom < 1 && left + right < 1) options.padding = {
      top: top * container.clientHeight, bottom: bottom * container.clientHeight,
      left: left * container.clientWidth, right: right * container.clientWidth,
    };
  }
  return options;
}

function scientificName(schema, record) {
  return (record.species || record.values?.[schema.speciesField] || '').trim();
}

export function recordLinks(layer, schema, record, readers = {}) {
  const links = [];
  const bird = layers[layer]?.collection === 'Birds';
  const slip = layer === 'eggs' && /^\d/.test(record.id) ? 'E' + record.id : record.id;
  if (bird && (readers.eggs ? readers.eggs.has(slip) : layer === 'eggs')) {
    links.push(['View egg slip', '../egg-reader/?e=' + encodeURIComponent(slip)]);
  }
  if (bird && (readers.taxidermy ? readers.taxidermy.has(record.id) : layer === 'taxidermy')) {
    links.push(['View taxidermy catalogue record', '../taxidermy/?record=' + encodeURIComponent(record.id)]);
  }
  if (record.database) links.push(['Collection database', record.database]);
  if (/^\d+$/.test(record.gbif || '')) links.push(['GBIF occurrence', 'https://www.gbif.org/occurrence/' + record.gbif]);
  if (record.publication) links.push(['Original description', record.publication]);
  else if (record.fossil) {
    const sources = Object.entries(record.fossil.sources);
    const [key, role] = sources.find(([, label]) => label === 'Original description')
      || sources.find(([, label]) => label.startsWith('Naming paper')) || sources[0];
    const label = role.split(' · ')[0];
    const primary = ['Original description', 'Naming paper', 'Species reference', 'Species description', 'Specimen study'];
    const linkLabel = primary.includes(label) ? label : key.startsWith('mcintosh-') ? 'Catalogue scan' : 'View reference';
    links.push([linkLabel, record.fossil.books[key].url]);
  }
  let species = scientificName(schema, record).split(/\s+/, 2).join(' ');
  if (!bird && record.gbif) {
    const genus = record.values[schema.labels.indexOf('Genus')];
    const identification = record.values[schema.labels.indexOf('GBIF identification')];
    const uncertain = /\?|\b(?:zz|unknown|unidentified|indet|undetermined|incertae|cf|aff|sp|spp|cplx|plantae|animalia|biota|unplaced)\b/i;
    const qualifier = record.values[schema.labels.indexOf('Identification qualifier')];
    if (!genus || uncertain.test(scientificName(schema, record)) || uncertain.test(qualifier) ||
        !/^[A-Z][a-z-]+(?: [a-z-]+)?$/.test(species) || species.split(' ')[0] !== genus) {
      species = [identification, record.values[schema.labels.indexOf('GBIF genus')], genus,
        record.values[schema.labels.indexOf('GBIF family')], record.values[schema.labels.indexOf('Family')],
        record.values[schema.labels.indexOf('Order')]]
        .find(name => name && !uncertain.test(name) && /^[A-Z][a-z-]+(?: [a-z-]+){0,2}$/.test(name)) || '';
    }
  }
  if (record.wikipedia) {
    links.push(['Wikipedia article', record.wikipedia]);
  } else if (record.fossil?.wiki) {
    links.push(['Wikipedia article', 'https://en.wikipedia.org/wiki/' + encodeURIComponent(record.fossil.wiki.replaceAll(' ', '_'))]);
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
  if (classic) {
    const collections = byId('floating-controls').content.querySelector('.collection-controls').cloneNode(true);
    byId('atlas').prepend(collections);
    const add = createCollectionControls(collections);
    return (collection, control) => collection === 'Birds' && ['eggs', 'types', 'taxidermy', 'skins'].includes(control.querySelector('input')?.name)
      ? toggle.before(control) : add(collection, control);
  }

  notice('Loading the map…');
  const header = document.querySelector('.masthead');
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
  input.placeholder = 'Name, place or ID';
  input.removeAttribute('aria-describedby');
  byId('search-hint').remove();
  form.hidden = false;
  form.inert = true;
  layout.querySelector('.atlas-card').append(header.querySelector('.brand'), byId('guide-open'), form);
  header.className = 'map-dock';
  header.replaceChildren(layout);
  document.body.classList.add('map-first');
  byId('atlas').prepend(header);
  byId('guide-layers').textContent = 'Open a collection menu and check the layers you want to map and search.';
  byId('guide-search').textContent = 'In the search field, enter';
  byId('guide-search-view').textContent = 'A search with one match opens its record card and zooms to its marker when it has a map location.';
  byId('guide-result-view').textContent = 'Choosing a result with a map location centers the globe there at your current zoom.';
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
    disclosure.hidden = !expanded || (!classic && list.hidden && !choices.size);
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
  function submit(filter, { keepOpen = false, focus = true } = {}) {
    applied = filter;
    if (keepOpen) {
      input.value = '';
      choices.clear();
      displaySuggestions([]);
      input.focus();
    } else {
      close(focus);
    }
    const count = applied?.choices.length || 0;
    const label = count > 3 ? formatter.format(count) + ' selections' : applied?.choices.join(' · ') || applied?.term || '';
    byId('active-term').textContent = label;
    clear.hidden = !applied;
    clear.title = applied?.member ? 'Show all selected records' : 'Clear search for “' + label + '”';
    clear.setAttribute('aria-label', clear.title);
    if (reset) reset.hidden = !applied;
    toggle.classList.toggle('filtered', Boolean(applied));
    apply(applied, focus);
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
  byId('clear-search-panel').onclick = () => submit(null, { keepOpen: true });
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
    if (expanded && !form.contains(event.target) && !toggle.contains(event.target) && !event.target.closest('#share-view')) close();
  }
  document.addEventListener('pointerdown', dismissOutside);
  document.addEventListener('focusin', dismissOutside);
  function saveDraft(view) {
    if (!expanded) return;
    view.set('draft', input.value);
    for (const term of choices) view.append('checked', term);
    if (list.hidden) view.set('suggestions', 'hidden');
  }
  function restoreDraft(view) {
    if (!view.has('draft')) return;
    expanded = true;
    input.value = view.get('draft');
    choices = new Set(view.getAll('checked'));
    if (view.has('suggestions')) displaySuggestions([]);
    else updateSuggestions();
  }
  return { submit, saveDraft, restoreDraft, refreshSuggestions: () => { if (expanded) updateSuggestions(); } };
}

async function openAtlas() {
  const addLayerControl = configureLayout();
  configureGuide();
  const route = location.pathname.match(/\/atlas\/([a-z]+)$/)?.[1];
  const allCollections = route === 'all';
  const collectionId = route === 'paleo' ? 'paleontology' : route;
  let overviewTitle = allCollections ? 'CM Atlas All Collections' : collectionPageTitle(collectionId);
  document.title = overviewTitle;
  const layerId = params.get('layer');
  const sharedId = params.get('record');
  const view = new URLSearchParams(location.hash.slice(1));
  const sharedView = view.has('map');
  window.addEventListener('hashchange', () => {
    if (sharedView || new URLSearchParams(location.hash.slice(1)).has('map')) location.reload();
  });
  let openingSharedRecord = sharedId !== null;
  const panel = byId('details');
  const snapshotUrl = new URL(document.querySelector('meta[name="atlas-records"]').content, document.baseURI);
  let snapshot, cartography, readerCatalogues, visible, selectedKey, selectedMember;
  let search, filter;
  let pendingSearchView = false;
  let resultList, resultRow, resultScroll = 0;
  const layerCounts = new Map();
  const inputs = new Map();
  const collectionIndicators = new Map();

  function updatePageTitle() {
    document.title = selectedMember
      ? collectionPageTitle(layers[selectedMember.layer].collection, selectedMember.record.id)
      : overviewTitle;
  }

  function closeDetails(focus = false) {
    if (cartography) {
      cartography.select();
      if (classic && (!filter || filter.member) && !panel.hidden) cartography.resetPadding();
    }
    panel.hidden = true;
    panel.replaceChildren();
    selectedKey = selectedMember = undefined;
    updatePageTitle();
    if (focus) cartography.map.getCanvas().focus({ preventScroll: true });
  }

  function panelHeading(label, chooser = false) {
    updatePageTitle();
    panel.classList.remove('search-record');
    const close = action('×', 'close', () => {
      const location = selectedMember?.fromLocationList ? visible.locations.get(selectedKey) : undefined;
      if (location?.members.length > 1) show(location);
      else if (filter && !filter.member && (selectedMember || selectedKey)) showResults();
      else closeDetails(true);
    });
    close.setAttribute('aria-label', 'Close record panel');
    const title = element('h2', label, chooser ? 'chooser-title' : null);
    title.id = 'detail-title';
    title.tabIndex = -1;
    panel.replaceChildren(close);
    return title;
  }

  function makeChooser(members, choose) {
    const list = element('ul', null, 'chooser');
    const mixed = members.some(entry => layers[entry.layer].collection !== layers[members[0].layer].collection);
    const layerOrder = Object.keys(layers);
    const sorted = [...members].sort((a, b) =>
      layerOrder.indexOf(a.layer) - layerOrder.indexOf(b.layer) || collator.compare(a.record.id, b.record.id));
    let shown = 0;
    const pageSize = 250;
    const more = action('', 'chooser-more', appendRows);
    function appendRows() {
      more.parentElement?.remove();
      const end = Math.min(sorted.length, shown + pageSize);
      for (; shown < end; shown++) appendRow(sorted[shown]);
      if (shown < sorted.length) {
        more.textContent = 'Show more (' + formatter.format(sorted.length - shown) + ' remaining)';
        const li = element('li');
        li.append(more);
        list.append(li);
      }
    }
    function appendRow(entry) {
      const li = element('li');
      const button = action('', 'chooser-item', event => choose(entry, event.currentTarget));
      const layer = element('span', null, 'chooser-layer');
      layer.append(shape(entry.layer), layerLabel(entry.layer, mixed));
      button.append(layer);
      const name = scientificName(snapshot.layers[entry.layer], entry.record);
      if (name) button.append(element('i', name));
      button.append(element('strong', entry.record.id));
      if (!entry.record.point) button.append(element('small', 'No map location', 'chooser-unmapped'));
      li.append(button);
      list.append(li);
    }
    list.dataset.total = sorted.length;
    appendRows();
    return list;
  }

  function showResults(focus = true) {
    if (!resultList) {
      resultList = makeChooser(visible.matches, (entry, row) => {
        resultRow = row;
        resultScroll = panel.scrollTop;
        showMember(entry);
        if (!classic) panel.classList.add('search-record');
        if (entry.record.point) cartography.revealRecord(entry.record.point, panel);
      });
      resultList.classList.add('search-results');
    }
    selectedKey = selectedMember = undefined;
    cartography.select();
    const title = panelHeading('Search results (' + formatter.format(resultList.dataset.total) + ')', true);
    panel.append(title, resultList);
    panel.hidden = false;
    panel.scrollTop = resultScroll;
    if (focus) (resultRow || title).focus({ preventScroll: true });
  }

  function showSearchMatches(focus = true) {
    if (visible.matches.length > 1) return showResults(focus);
    showMember(visible.matches[0], focus);
    if (!classic && !filter?.member) panel.classList.add('search-record');
  }

  function showMember(member, focus = true) {
    show(visible.locationFor(member), member, { focus });
  }

  function show(group, member, { focus = true, fromLocationList = false } = {}) {
    if (!group && !member) return closeDetails();
    if (!member && group.members.length === 1) member = group.members[0];
    selectedKey = group?.key;
    selectedMember = member && { ...member, fromLocationList };
    cartography.select(selectedKey);
    const title = member
      ? panelHeading(member.record.id)
      : panelHeading('Shared location (' + formatter.format(group.members.length) + ')', true);
    const backLinks = element('div', null, 'record-back-links');
    if (member) {
      const { layer, record } = member;
      const schema = snapshot.layers[layer];
      const line = element('div', null, 'record-layer');
      line.append(shape(layer), layerLabel(layer));
      panel.append(line, title);
      if (!record.point) panel.append(element('p', 'No coordinates available for this record.', 'position unmapped-position'));
      const fields = element('dl');
      const scientific = scientificName(schema, record);
      if (scientific) {
        const row = element('div', null, 'field');
        const name = element('dd', scientific);
        if (record.commonName) name.append(element('span', record.commonName, 'common-name'));
        row.append(element('dt', 'Name'), name);
        fields.append(row);
      }
      const other = element('div', null, 'other-data');
      const entries = [...schema.labels.entries()];
      if (record.sections) {
        const first = ['Genus', 'Species', 'Type status', 'Family', 'Order'];
        const rank = label => first.includes(label) ? first.indexOf(label) : first.length;
        entries.sort((a, b) => rank(a[1]) - rank(b[1]));
      }
      for (const [index, label] of entries) {
        if (index === schema.speciesField) continue;
        let value = record.values?.[index];
        if (layers[layer].collection !== 'Birds') {
          if (label === 'Museum species') continue; // Binomial search alias for a trinomial.
          if (label === 'Coordinate uncertainty (m)') continue;
          if (label === 'Georeference remarks') {
            const meters = record.values[schema.labels.indexOf('Coordinate uncertainty (m)')];
            if (meters?.trim() && Number.isFinite(Number(meters))) {
              value = [value, 'Coordinate uncertainty ~' + formatter.format(Math.round(Number(meters))) + ' meters'].filter(Boolean).join('\n');
            }
          }
        }
        if (!value) continue;
        if (schema.ornis && ['Genus', 'Species'].includes(label)) continue;
        if (schema.ornis && ['Disposition', 'Source', 'Source date', 'Related catalogued items', 'Field number', 'Field notes'].includes(label)) {
          other.append(element('p', label + ': ' + value));
          continue;
        }
        const row = element('div', null, 'field');
        row.append(element('dt', label), element('dd', value));
        fields.append(row);
      }
      if (fields.children.length) panel.append(fields);
      if (record.point && record.method) {
        const corrected = (schema.ornis && record.method.startsWith('Estimated ')) ||
          record.method.startsWith('Coordinates corrected from Ornis.') ||
          record.method.startsWith('Atlas locality estimate corrected.');
        panel.append(element('p', corrected ? record.method : 'Approximate position · ' + record.method, 'position'));
      }
      if (other.childElementCount) {
        other.prepend(element('h3', 'Other data'));
        panel.append(other);
      }
      if (record.fossil) {
        const notes = fossilNotes(record);
        const jump = action('Fossil notes and sources ↓', 'fossil-jump', () => {
          notes.querySelector('h3').focus({ preventScroll: true });
          notes.scrollIntoView({ block: 'start' });
        });
        title.after(jump);
        panel.append(notes);
      } else if (record.sections) {
        appendSections(panel, record.sections);
      }
      for (const path of record.images || []) {
        const img = element('img', null, 'record-image');
        img.src = new URL(path, document.baseURI).href;
        img.alt = 'Collection image for ' + record.id;
        panel.append(img);
      }
      const links = element('nav', null, 'record-links');
      links.setAttribute('aria-label', 'Record references');
      const catalogues = element('nav', null, 'catalogue-links');
      catalogues.setAttribute('aria-label', 'Related catalogues');
      const actions = element('div', null, 'record-share-row');
      for (const [label, url] of recordLinks(layer, schema, record, readerCatalogues)) {
        if (label === 'View egg slip') catalogues.append(referenceLink(label, url, 'catalogue-link'));
        else if (label === 'View taxidermy catalogue record') catalogues.append(referenceLink(label, url, 'taxidermy-catalogue-link'));
        else if (label === 'GBIF occurrence') links.append(referenceLink(label, url, 'occurrence-link'));
        else if (label === 'Search Wikipedia' || label === 'Wikipedia article') actions.append(recordIconLink(label, url, 'wikipedia-w.svg'));
        else links.append(referenceLink(label, url));
      }
      if (catalogues.childElementCount) title.after(catalogues);
      if (group && group.members.length > 1) {
        backLinks.append(action('View all ' + formatter.format(group.members.length) + ' records here', 'back', () => show(group)));
      }
      if (record.point) {
        const [longitude, latitude] = record.point;
        const coordinates = `${latitude},${longitude}`;
        const satelliteUrl = `https://www.google.com/maps/place/${coordinates}/@${coordinates},500m/data=!3m1!1e3`;
        actions.append(recordIconLink('Open in Google Maps', satelliteUrl, 'google-maps-pin.svg'));
        actions.append(recordIconButton('Center map on record', 'center-icon', () => {
          cartography.focusRecord(record.point, panel, 2.375);
        }));
      }
      actions.append(...shareButton('record', () => atlasUrl(member)));
      links.append(actions);
      panel.append(links);
    } else {
      panel.append(title, makeChooser(group.members, entry => show(group, entry, { fromLocationList: true })));
    }
    if (visible.matches.length > 1) {
      backLinks.append(action('Back to search results', 'back', () => showResults()));
    }
    if (backLinks.children.length) panel.append(backLinks);
    panel.hidden = false;
    panel.scrollTop = 0;
    if (focus) title.focus({ preventScroll: true });
  }

  function refresh(focusResults = false) {
    if (!classic) {
      const parts = [];
      for (const collection of collectionNames) {
        const group = layerEntries.filter(([, layer]) => layer.collection === collection);
        const active = group.filter(([id]) => enabled.has(id));
        if (active.length) parts.push(collection + ': ' + (active.length === group.length
          ? 'All' : active.map(([, layer]) => layer.name).join(', ')));
      }
      byId('layer-summary').textContent = parts.join(' · ') || 'None';
    }
    resultList = resultRow = undefined;
    resultScroll = 0;
    const recordsByLayer = new Map();
    const linkedMember = filter?.member;
    for (const [id, badge] of layerCounts) {
      let number = 0;
      if (enabled.has(id) && !openingSharedRecord) {
        const records = linkedMember ? (linkedMember.layer === id ? [linkedMember.record] : []) : search.records(id, filter);
        recordsByLayer.set(id, records);
        number = records.length;
      } else if (!filter) {
        number = snapshot.layers[id].count ?? snapshot.layers[id].records.length;
      }
      badge.textContent = formatter.format(number);
    }
    visible = groupRecords(recordsByLayer, Boolean(filter));
    const { locations, matches, mappedCount } = visible;
    cartography.replace(locations);
    const total = formatter.format(matches.length);
    let countText = formatter.format(mappedCount) + (mappedCount === 1 ? ' record shown' : ' records shown');
    if (filter) {
      countText = total + (matches.length === 1 ? ' match' : ' matches');
      if (mappedCount < matches.length) countText += ' · ' + formatter.format(mappedCount) + ' mapped';
    }
    if (matches.length) {
      const button = action(countText, 'result-count-button', () => showSearchMatches());
      button.setAttribute('aria-label', matches.length === 1 ? 'Show matched record' : 'Show search results (' + total + ')');
      byId('map-count').replaceChildren(button);
    } else {
      byId('map-count').textContent = countText;
    }
    const loading = [...enabled].some(id => !snapshot.layers[id].records);
    if (loading) notice('Loading selected records…');
    else if (!enabled.size) notice('Select a layer to show records.');
    else if (filter && !matches.length) notice('No matches in the selected layers. Try another term or clear the search.');
    else if (!filter && !mappedCount) notice('No mapped records in the selected layers.');
    else notice('');
    if (matches.length) {
      showSearchMatches(focusResults);
    } else if (filter) {
      closeDetails();
    } else if (selectedMember && !enabled.has(selectedMember.layer)) {
      closeDetails();
    } else if (selectedKey) {
      const group = selectedMember ? visible.locationFor(selectedMember) : locations.get(selectedKey);
      const member = group?.members.find(e => e.layer === selectedMember?.layer && e.record.id === selectedMember?.record.id);
      if (!group || (selectedMember && !member)) closeDetails();
      else show(group, member, { focus: false, fromLocationList: selectedMember?.fromLocationList });
    }
    if (pendingSearchView && !loading) {
      pendingSearchView = false;
      if (locations.size === 1 && (classic || matches.length === 1)) {
        const magnification = linkedMember ? 2 : 1;
        cartography.focusRecord(locations.values().next().value.point, panel, magnification);
      } else if (classic && locations.size) {
        cartography.focusLocations(panel);
      }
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
  const readerRef = document.querySelector('meta[name="atlas-reader-catalogues"]');
  const readerRequest = readerRef ? fetch(readerRef.content).then(readCompressedJSON).then(data =>
    Object.fromEntries(Object.entries(data).map(([key, ids]) => [key, new Set(ids)]))).catch(() => ({})) : {};
  [snapshot, cartography, readerCatalogues] = await Promise.all([
    fetchSnapshot(),
    createRecordMap(byId('map'), group => show(group), coordinates,
      () => notice('Part of the map could not load. Refresh to try again.'),
      { classic, floatingControls: document.querySelectorAll(classic ? '.collection-strip' : '.map-dock') }),
    readerRequest,
  ]);
  addGroups(snapshot, layers, 'birds');
  const collections = new Map();
  for (const [key, manifest] of Object.entries(snapshot)) {
    if (key !== 'birds' && manifest.groups) collections.set(key, addGroups(snapshot, layers, key));
  }
  const layerEntries = Object.entries(layers);
  collections.set('birds', layerEntries.filter(([, layer]) => layer.collection === 'Birds').map(([id]) => id));
  const collectionNames = new Set(layerEntries.map(([, layer]) => layer.collection));
  function layerLabel(id, mixed = false) {
    const { collection, name } = layers[id];
    return mixed || collection !== 'Birds' ? collection + ' · ' + name : name;
  }
  const defaults = layerEntries.filter(([, layer]) => layer.defaultEnabled !== false).map(([id]) => id);
  const routeLayers = allCollections ? Object.keys(layers)
    : (collectionId ? collections.get(collectionId) ?? [] : defaults);
  const linked = collections.get(layerId) || layerEntries.filter(([id]) => id === layerId).map(([id]) => id);
  if (linked.length && sharedId === null) {
    overviewTitle = collectionPageTitle(layers[linked[0]].collection);
    updatePageTitle();
  }
  const initialLayers = linked.length && (!sharedView || sharedId === null) ? linked : routeLayers;
  const enabled = new Set(sharedView && view.has('layers')
    ? view.get('layers').split(',').filter(id => Object.hasOwn(layers, id)) : initialLayers);
  search = createRecordSearch(snapshot.layers);
  let restoringView = sharedView;
  const searchControls = configureSearch(search, enabled, (query, focus) => {
    openingSharedRecord = false;
    if (filter && !query) closeDetails();
    filter = query;
    pendingSearchView = Boolean(query) && !restoringView;
    refresh(Boolean(query) && focus);
  });
  byId('demo-label').hidden = snapshot.mode !== 'development';

  function indicateLayers() {
    for (const [id, input] of inputs) input.checked = enabled.has(id);
    for (const [collection, indicate] of collectionIndicators) {
      indicate([...enabled].some(id => layers[id].collection === collection));
    }
  }

  let revision = 0;
  async function selectionChanged() {
    const current = ++revision;
    indicateLayers();
    refresh();
    searchControls.refreshSuggestions();
    const firstLayers = ['types', 'taxidermy', 'eggs'];
    const remainingBirds = [...enabled].filter(id => layers[id].collection === 'Birds' && id !== 'skins' && !firstLayers.includes(id));
    const selectedGBIF = [...enabled].filter(id => layers[id].collection !== 'Birds');
    const sizeField = selectedGBIF.every(id => Number.isFinite(snapshot.layers[id].downloadBytes)) ? 'downloadBytes' : 'count';
    selectedGBIF.sort((a, b) => snapshot.layers[a][sizeField] - snapshot.layers[b][sizeField]);
    const stages = [...firstLayers.map(id => [id]), remainingBirds, ...selectedGBIF.map(id => [id]), ['skins']];
    const failed = [];
    for (const stage of stages) {
      const unloaded = stage.filter(id => enabled.has(id) && !snapshot.layers[id].records);
      if (!unloaded.length) continue;
      const results = await Promise.allSettled(unloaded.map(id => snapshot.layers[id].load()));
      if (revision !== current) return;
      for (const [i, id] of unloaded.entries()) {
        if (results[i].status !== 'rejected') continue;
        failed.push(id);
        enabled.delete(id);
      }
      indicateLayers();
      refresh();
      searchControls.refreshSuggestions();
    }
    if (failed.length) notice('Could not load ' + failed.map(id => layers[id].name).join(', ') + '. Select again to retry.');
  }

  const herps = collections.get('herps') || [];
  const firstHerps = ['herps-alcohol', 'herps-skeleton', 'herps-partial', 'herps-skull'];
  const lastHerps = ['herps-types', 'herps-other'];
  const herpsMenu = [
    ...firstHerps,
    ...herps.filter(id => !firstHerps.includes(id) && !lastHerps.includes(id)),
    ...lastHerps,
  ].filter(id => herps.includes(id));
  const menuEntries = [
    ...layerEntries.filter(([, layer]) => layer.collection === 'Birds'),
    ...herpsMenu.map(id => [id, layers[id]]),
    // Keep the four animal collections together in both visual and keyboard order.
    ...layerEntries.filter(([, layer]) => ['Mammals', 'Mollusks'].includes(layer.collection)),
    ...layerEntries.filter(([, layer]) => !['Birds', 'Herps', 'Mammals', 'Mollusks'].includes(layer.collection)),
  ];
  for (const [id, layer] of menuEntries) {
    snapshot.layers[id] ??= { labels: [], records: [] };
    if (!collectionIndicators.has(layer.collection)) {
      const group = layerEntries.filter(([, item]) => item.collection === layer.collection);
      const controls = element('div', null, 'collection-actions');
      for (const [label, selected] of [['Select all', true], ['Deselect all', false]]) {
        controls.append(action(label, null, () => {
          for (const [key] of group) {
            if (selected) enabled.add(key);
            else enabled.delete(key);
          }
          selectionChanged();
        }));
      }
      collectionIndicators.set(layer.collection, addLayerControl(layer.collection, controls));
    }
    const label = element('label', null, 'layer');
    const input = element('input');
    input.type = 'checkbox';
    input.checked = enabled.has(id);
    input.name = id;
    input.setAttribute('aria-label', layer.name);
    input.onchange = () => {
      if (input.checked) enabled.add(id);
      else enabled.delete(id);
      selectionChanged();
    };
    const badge = element('span', null, 'layer-count');
    layerCounts.set(id, badge);
    inputs.set(id, input);
    label.append(input, shape(id), element('span', layer.name), badge);
    addLayerControl(layer.collection, label);
  }
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !byId('guide').open && !panel.hidden) closeDetails(true);
  });
  if (sharedView && sharedId === null && view.has('q')) {
    searchControls.submit({ term: view.get('q'), choices: view.getAll('choice') }, { focus: false });
  }
  await selectionChanged();
  if (openingSharedRecord) {
    openingSharedRecord = false;
    let member;
    const candidateLayers = layerId === null ? routeLayers : linked;
    for (const key of candidateLayers) {
      const number = layers[key].collection === 'Herps' ? sharedId.replace(/^Herp(?=\d)/i, '') : sharedId;
      const schema = snapshot.layers[key];
      if (!enabled.has(key)) {
        // A shared view can keep a record filter while its layer is unchecked.
        if (!sharedView || key !== layerId) continue;
        if (!schema.records) {
          try { await schema.load(); } catch { continue; }
        }
      }
      const record = schema.records?.find(entry => entry.id === number);
      if (record) {
        member = { layer: key, record };
        break;
      }
    }
    if (member) {
      if (!sharedView) {
        enabled.clear();
        enabled.add(member.layer);
        indicateLayers();
      }
      searchControls.submit({ term: member.record.id, choices: [], member }, { focus: false });
    } else {
      refresh();
      notice('This shared record is unavailable. You can still explore the atlas.');
    }
  }
  const map = cartography.map;
  if (sharedView) {
    if (view.has('closed')) closeDetails();
    else if (view.has('card')) {
      const layer = view.get('cardLayer');
      const id = view.get('card');
      const record = filter ? visible.matches.find(entry => entry.layer === layer && entry.record.id === id)?.record :
        enabled.has(layer) && snapshot.layers[layer].records?.find(row => row.id === id);
      if (record) {
        showMember({ layer, record }, false);
        panel.classList.toggle('search-record', view.has('searchCard'));
      }
    } else if (view.has('group')) {
      const group = visible.locations.get(view.get('group'));
      if (group) show(group, undefined, { focus: false });
    }
    const camera = sharedCamera(view, map);
    if (camera) map.jumpTo(camera);
    searchControls.restoreDraft(view);
  }
  restoringView = false;

  function shareViewUrl() {
    const url = atlasUrl(filter?.member);
    const state = new URLSearchParams();
    const { lng, lat } = map.getCenter().wrap();
    state.set('map', [lng, lat, map.getZoom()].join(','));
    const { top, bottom, left, right } = map.getPadding();
    if (top || bottom || left || right) {
      const { clientWidth, clientHeight } = map.getContainer();
      state.set('padding', [top / clientHeight, bottom / clientHeight, left / clientWidth, right / clientWidth].join(','));
    }
    state.set('layers', [...enabled].join(','));
    if (filter && !filter.member) {
      state.set('q', filter.term);
      for (const term of filter.choices) state.append('choice', term);
    }
    searchControls.saveDraft(state);
    if (panel.hidden) state.set('closed', '1');
    else if (selectedMember) {
      state.set('cardLayer', selectedMember.layer);
      state.set('card', selectedMember.record.id);
      if (panel.classList.contains('search-record')) state.set('searchCard', '1');
    } else if (selectedKey) state.set('group', selectedKey);
    url.hash = state;
    return url;
  }
  const [share, status] = shareButton('map view', shareViewUrl);
  share.id = 'share-view';
  byId('reset-view').after(share, status);
  return map;
}

export const ready = openAtlas();
ready.catch(error => {
  console.error(error);
  notice('The atlas could not load. Refresh the page and check that your browser supports WebGL.');
  byId('map-count').textContent = 'Map unavailable';
});
