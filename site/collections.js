const collectionOutlines = new Map([
  ['Paleontology', 'M7.8 3C3.9 3 2 6 2 9.3c0 3 1.8 4.8 4.7 4.8H9l1.5 2.6 1.5-2.6h2l1.3 2.3 1.2-2.3h1.6l1.2 1.9 1.1-2H22v-3.1C18.5 6.8 13.6 3 7.8 3Z M6 8.4a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M16 10h1 M5 16l4 4h8l3-2'],
  ['Paleobotany', 'M4 22 19 3 M7 18Q0 14 4 10l4 6 M10 14Q4 9 9 6l2 6 M14 9Q10 3 16 2l-1 5 M7 18Q13 23 16 18l-7-2 M10 14Q18 18 20 12h-8 M14 9q7 2 8-4l-6 2'],
  ['Mollusks', 'M9 19C6 16 2 12 2 9a4 4 0 0 1 3-4q1-3 5-2 2-2 4 0 4-1 5 2a4 4 0 0 1 3 4c0 3-4 7-7 10l1 2H8l1-2Z M5 6l5 11 M19 6l-5 11 M12 5v12'],
  ['Botany', 'M12 16v6 M12 21Q5 21 4 16q6 0 8 5 M12 21q7 0 8-5-6 0-8 5 M12 6C8-2 3 4 7 8c-7 0-5 8 1 5 0 6 8 6 8 0 6 3 8-5 1-5 4-4-1-10-5-2Z M10 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
  ['Mammals', 'M12 10c-2.4 0-3 2.3-5.1 4.2-3.5 3-1.7 7.1 1.8 6.4 2.6-.6 4-.6 6.6 0 3.5.7 5.3-3.4 1.8-6.4C15 12.3 14.4 10 12 10Z M6.2 5.4a2.1 3 0 1 0 4.2 0 2.1 3 0 1 0-4.2 0 M13.6 5.4a2.1 3 0 1 0 4.2 0 2.1 3 0 1 0-4.2 0 M1.5 10.3a1.9 2.6 -20 1 0 3.6-1.2 1.9 2.6 -20 1 0-3.6 1.2 M18.9 9.1a1.9 2.6 20 1 0 3.6 1.2 1.9 2.6 20 1 0-3.6-1.2'],
  ['Birds', 'M2 20l6-6c.8-.8 1.4-2 1.7-3.2l.7-2.8a4.7 4.7 0 0 1 8.7-.9L22 9l-2.8 1.2c-.7 4.4-4.6 7.8-9.2 7.8H7l-5 2z M11 14.5c1.7 0 3.3-.9 4.4-2.3 M16.4 7.8h.1'],
  ['Herps', 'M3 14c.3-4.4 3.4-8 7.8-8 4.3 0 7.2 3.1 7.7 7l1.1-2.4c.7-1.5 3.4-1.4 3.4.5 0 2.3-1.9 4-4.9 4.1H4l-2.7-2.1L3 14z M5.8 15.4l-1 3.2h2.6l1.3-3.1m5.4 0 1.2 3.1H18l-1-3.2 M8 7.1l1.1 3.6 4 .5 2-3 M9.1 10.7l-2.5 3m6.5-2.5 2 2.4'],
]);

function collectionIcon(name) {
  const outline = collectionOutlines.get(name);
  if (!outline) return null;
  const ns = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(ns, 'svg');
  for (const [attribute, value] of Object.entries({
    width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true',
  })) icon.setAttribute(attribute, value);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', outline);
  icon.append(path);
  return icon;
}

// The active disclosure opens below all rows of collection buttons.
export function createCollectionControls(container) {
  const strip = container.querySelector('.collection-strip');
  const menus = new Map();
  let openMenu, hoverTimer, pinned = false;

  function positionMenu() {
    if (!openMenu) return;
    const left = openMenu.chip.getBoundingClientRect().left - container.getBoundingClientRect().left;
    openMenu.panel.style.left = Math.max(0, Math.min(left, container.clientWidth - openMenu.panel.offsetWidth)) + 'px';
    const toolsTop = document.querySelector('.map-tools').getBoundingClientRect().top;
    const room = toolsTop - openMenu.panel.getBoundingClientRect().top - 10;
    openMenu.panel.style.setProperty('--menu-room', Math.max(44, room) + 'px');
  }

  function close(restoreFocus = false) {
    clearTimeout(hoverTimer);
    if (!openMenu) return;
    const { chip, panel } = openMenu;
    openMenu = undefined;
    pinned = false;
    chip.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    if (restoreFocus) chip.focus({ preventScroll: true });
  }

  function open(menu, pin = false) {
    clearTimeout(hoverTimer);
    if (openMenu !== menu) close();
    openMenu = menu;
    pinned ||= pin;
    menu.chip.setAttribute('aria-expanded', 'true');
    menu.panel.hidden = false;
    positionMenu();
  }

  function createMenu(name) {
    const chip = document.createElement('button');
    chip.className = 'collection-chip';
    chip.type = 'button';
    chip.textContent = name;
    const icon = collectionIcon(name);
    if (icon) chip.prepend(icon);
    chip.setAttribute('aria-expanded', 'false');
    const panel = document.createElement('div');
    panel.className = 'collection-menu';
    panel.dataset.collection = name;
    panel.id = 'collection-menu-' + menus.size;
    panel.hidden = true;
    chip.setAttribute('aria-controls', panel.id);
    const fieldset = document.createElement('fieldset');
    fieldset.setAttribute('aria-label', name + ' collection layers');
    panel.append(fieldset);
    strip.append(chip);
    container.append(panel);
    const menu = { chip, panel, fieldset };
    menus.set(name, menu);

    // Allow the pointer to cross a lower row on its way into an open menu.
    chip.addEventListener('pointerenter', event => {
      if (pinned || event.pointerType !== 'mouse' || !matchMedia('(any-hover: hover)').matches) return;
      if (openMenu && chip.offsetTop > openMenu.chip.offsetTop) {
        hoverTimer = setTimeout(() => open(menu), 250);
      } else open(menu);
    });
    chip.addEventListener('pointerleave', () => clearTimeout(hoverTimer));
    chip.onclick = event => {
      if (openMenu === menu && pinned) return close();
      open(menu, true);
      if (event.detail === 0) (fieldset.querySelector('input') || fieldset.querySelector('button')).focus();
    };
    chip.onkeydown = event => {
      if (event.key !== 'ArrowDown') return;
      event.preventDefault();
      open(menu, true);
      (fieldset.querySelector('input') || fieldset.querySelector('button')).focus();
    };
    return menu;
  }

  container.addEventListener('pointerleave', () => {
    if (!pinned && !openMenu?.panel.contains(document.activeElement)) close();
  });
  function dismissOutside(event) {
    if (!container.contains(event.target)) close();
  }
  document.addEventListener('pointerdown', dismissOutside);
  document.addEventListener('focusin', dismissOutside);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !openMenu) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
  });
  new ResizeObserver(positionMenu).observe(strip);
  window.addEventListener('resize', positionMenu);

  return (collection, label) => {
    const { fieldset, chip } = menus.get(collection) || createMenu(collection);
    fieldset.append(label);
    return active => chip.classList.toggle('has-active', active);
  };
}

// Only the collection-date field supplies a year. Keep same-year spans and
// explicit years with a question mark. Never infer a century or split a range.
const earliestYear = 1754;
const lastYear = Math.max(2026, new Date().getFullYear());
const capacity = lastYear - earliestYear + 1;
const format = new Intl.NumberFormat('en-US');
function validYear(year) {
  return year >= earliestYear && year <= lastYear ? year : 0;
}
export function collectionYear(date) {
  if (!date || /^(?:\s*\/|ca\.|circa|before|after)|[<>]|\/\s*$/i.test(date)) return 0;
  const years = date.match(/(?<!\d)\d{4}(?!\d)/g);
  if (!years || years.some(y => y !== years[0])) return 0;
  return validYear(Number(years[0]));
}

// Full layers and the search engine's cached match arrays are immutable.
// Index each lazily. A replaced search can release its array and year index.
const yearIndexes = new WeakMap();
function indexYears(records, schema) {
  let index = yearIndexes.get(records);
  if (index) return index;
  const field = schema.labels.indexOf('Collection date');
  const years = new Uint16Array(records.length);
  const mapped = new Uint32Array(capacity);
  const present = new Set();
  let undated = 0;
  const parsed = new Map();
  for (let i = 0; i < records.length; i++) {
    const date = records[i].values?.[field];
    // Most large layers use ISO dates. Read those directly without caching
    // every distinct day or allocating a list of regex matches.
    let year;
    if (date?.[4] === '-' && /^\d{4}-\d{2}(?:-\d{2})?$/.test(date)) {
      year = validYear(Number(date.slice(0, 4)));
    } else {
      year = parsed.get(date);
      if (year === undefined) {
        year = collectionYear(date);
        parsed.set(date, year);
      }
    }
    present.add(year);
    years[i] = year;
    if (!records[i].point) continue;
    if (year) mapped[year - earliestYear]++;
    else undated++;
  }
  index = { years, mapped, undated, present };
  yearIndexes.set(records, index);
  return index;
}

// One SVG path per nonempty category. Both the full-color selection and
// the faded context reuse these paths, even while the handles move.
function drawStacks(group, series, offset, count, totals) {
  const peak = Math.max(1, ...totals);
  const base = new Uint32Array(count);
  const paths = [];
  for (const { layer, mapped } of series) {
    let path = '';
    for (let i = 0; i < count; i++) {
      const n = mapped[i + offset];
      if (!n) continue;
      // Give sparse years a visible baseline while preserving proportions.
      const step = Math.max(100 / peak, 4 / totals[i + 1]);
      const bottom = 100 - step * base[i];
      base[i] += n;
      const top = 100 - step * base[i];
      path += 'M' + i + '.06 ' + bottom.toFixed(3) + 'V' + top.toFixed(3) + 'h.88V' + bottom.toFixed(3) + 'Z';
    }
    if (!path) continue;
    const shape = document.createElementNS(group.namespaceURI, 'path');
    shape.setAttribute('fill', layer.color);
    shape.setAttribute('d', path);
    paths.push(shape);
  }
  group.replaceChildren(...paths);
}

function yearInspector(chart, tip) {
  const heading = tip.querySelector('strong');
  const categories = tip.querySelector('.year-categories');
  const [previous, next] = tip.querySelectorAll('button');
  let first, current, series, mixed, pointer;
  function dismiss() {
    tip.hidden = true;
    tip.classList.remove('pinned');
    chart.classList.remove('inspecting');
  }
  function inspect(year) {
    if (current === year && !tip.hidden) return;
    const position = (year - first + .5) / (lastYear - first + 1);
    const x = chart.parentElement.offsetLeft + chart.clientWidth * position;
    current = year;
    const rows = [];
    let total = 0;
    for (const { layer, mapped } of series) {
      const n = mapped[year - earliestYear];
      if (!n) continue;
      total += n;
      const label = mixed ? layer.collection + ' · ' + layer.name : layer.name;
      rows.push({ label, color: layer.color, n });
    }
    rows.sort((a, b) => b.n - a.n);
    heading.textContent = year + ' · ' + format.format(total) + ' mapped';
    const description = [heading.textContent];
    const items = rows.map(({ label, color, n }) => {
      const row = document.createElement('div');
      const value = document.createElement('b');
      value.textContent = format.format(n);
      row.style.setProperty('--swatch', color);
      row.append(label, value);
      description.push(label + ' ' + value.textContent);
      return row;
    });
    categories.replaceChildren(...items);
    categories.scrollTop = 0;
    previous.disabled = year === first;
    next.disabled = year === lastYear;
    previous.textContent = previous.disabled ? '‹' : '‹ ' + (year - 1);
    next.textContent = next.disabled ? '›' : (year + 1) + ' ›';
    chart.setAttribute('aria-valuenow', year);
    chart.setAttribute('aria-valuetext', description.join(', '));
    chart.style.setProperty('--cursor', position * 100 + '%');
    chart.classList.add('inspecting');
    tip.style.setProperty('--tip-x', x + 'px');
    tip.hidden = false;
  }
  function point(event) {
    const box = chart.getBoundingClientRect();
    const fraction = (event.clientX - box.left) / box.width;
    const year = first + Math.floor(fraction * (lastYear - first + 1));
    return Math.max(first, Math.min(lastYear, year));
  }
  chart.onpointerdown = event => {
    if (event.button !== 0 || pointer !== undefined) return;
    pointer = event.pointerId;
    chart.setPointerCapture(pointer);
    const year = point(event);
    if (tip.classList.contains('pinned') && current === year) dismiss();
    else {
      tip.classList.add('pinned');
      inspect(year);
    }
  };
  chart.onpointermove = event => {
    if (pointer === event.pointerId || (!tip.classList.contains('pinned') && event.pointerType !== 'touch')) inspect(point(event));
  };
  chart.onlostpointercapture = () => { pointer = undefined; };
  chart.onpointerleave = () => { if (!tip.classList.contains('pinned')) dismiss(); };
  chart.onfocus = () => { if (chart.matches(':focus-visible')) inspect(current); };
  previous.onclick = () => inspect(current - 1);
  next.onclick = () => inspect(current + 1);
  chart.onkeydown = event => {
    const step = { ArrowLeft: -1, ArrowDown: -1, ArrowUp: 1, ArrowRight: 1,
      PageDown: -10, PageUp: 10, Home: first - current, End: lastYear - current }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    tip.classList.add('pinned');
    inspect(Math.max(first, Math.min(lastYear, current + step)));
  };
  function dismissOutside(event) {
    if (!tip.hidden && !chart.contains(event.target) && !tip.contains(event.target)) dismiss();
  }
  document.addEventListener('pointerdown', dismissOutside, true);
  document.addEventListener('focusin', dismissOutside);
  document.addEventListener('keydown', event => {
    if (!tip.hidden && event.key === 'Escape') {
      event.stopPropagation();
      dismiss();
    }
  }, true);
  window.addEventListener('resize', dismiss);
  return { dismiss, update(start, layers) {
    dismiss();
    first = current = start;
    series = layers;
    mixed = new Set(series.map(s => s.layer.collection)).size > 1;
    chart.setAttribute('aria-valuemin', first);
    chart.setAttribute('aria-valuemax', lastYear);
    chart.setAttribute('aria-valuenow', current);
    chart.removeAttribute('aria-valuetext');
  } };
}

export function createTimeline(schemas, layers, view, refresh, trackEvent) {
  const get = id => document.getElementById(id);
  const toggle = get('year-toggle'), panel = get('timeline');
  const from = get('year-from'), to = get('year-to'), checkbox = get('year-undated');
  const track = get('year-track'), bars = get('year-bars'), chart = get('year-chart');
  const marker = get('year-marker');
  const inspector = yearInspector(chart, get('year-tip'));
  const clip = get('year-clip').firstElementChild;
  const low = get('year-low'), high = get('year-high');
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const percent = bins => 100 * bins / yearCount + '%';
  // A null start follows the data as layers arrive. A chosen interval keeps
  // its actual years even when a search yields no records in that interval.
  let firstYear = earliestYear, yearCount = capacity, earlierStart;
  let scaleStart = earliestYear, selectedYear = 0;
  let applied = { start: null, end: lastYear, include: true }, manualInclude, drag;
  let source = new Map();
  const sums = new Uint32Array(capacity + 1);
  const present = new Set();
  let undated = 0;
  function active() {
    return applied.start !== null || applied.end !== lastYear || !applied.include;
  }

  function includeUndated(start, end) {
    return manualInclude ?? (start === firstYear && end === lastYear);
  }

  function preview(start, end, include = includeUndated(start, end)) {
    start ??= firstYear;
    from.value = start;
    to.value = end;
    checkbox.checked = include;
    const before = start - firstYear, after = end - firstYear + 1;
    clip.setAttribute('x', before);
    clip.setAttribute('width', after - before);
    track.style.setProperty('--before', percent(before));
    track.style.setProperty('--after', percent(yearCount - after));
    low.setAttribute('aria-valuenow', start);
    low.setAttribute('aria-valuemax', end);
    high.setAttribute('aria-valuenow', end);
    high.setAttribute('aria-valuemin', start);
    const count = sums[after] - sums[before] + (include ? undated : 0);
    get('year-count').textContent = format.format(count) + ' mapped';
  }

  function matches(year, range) {
    return year ? year >= (range.start ?? earliestYear) && year <= range.end : range.include;
  }

  function commit(start, end, include) {
    start ??= firstYear;
    const rangeChanged = start !== (applied.start ?? firstYear) || end !== applied.end;
    if (start < firstYear) {
      earlierStart = start;
      histogram();
    }
    include ??= includeUndated(start, end);
    preview(start, end, include);
    if (!panel.hidden && rangeChanged) trackEvent?.('atlas-timeline-range-change');
    if (start === firstYear && end === lastYear) start = null;
    if (start === applied.start && end === applied.end && include === applied.include) return;
    const previous = applied;
    const wasActive = active();
    applied = { start, end, include };
    // Empty stretches of the timeline don't need a new map or results list.
    // Include unmapped search results and changes to the random button state.
    if (wasActive !== active() || [...present].some(y => matches(y, previous) !== matches(y, applied))) refresh();
  }

  function histogram() {
    sums.fill(0);
    present.clear();
    undated = 0;
    const series = [];
    for (const [id, records] of source) {
      if (!records.length) continue;
      const index = indexYears(records, schemas[id]);
      series.push({ layer: layers[id], mapped: index.mapped });
      for (const year of index.present) present.add(year);
      undated += index.undated;
      for (let i = 0; i < capacity; i++) sums[i + 1] += index.mapped[i];
    }
    const firstBin = sums.findIndex(n => n > 0);
    const earliest = firstBin > 0 ? earliestYear + firstBin - 1 :
      Math.min(...[...present].filter(Boolean), Infinity);
    const limit = Math.min(earliest, applied.start ?? Infinity, earlierStart ?? Infinity);
    scaleStart = Number.isFinite(limit) ? limit : earliestYear;
    firstYear = Math.min(scaleStart, selectedYear || Infinity);
    yearCount = lastYear - firstYear + 1;
    sums.copyWithin(1, firstYear - earliestYear + 1);
    sums.fill(0, yearCount + 1);
    low.setAttribute('aria-valuemin', firstYear);
    bars.setAttribute('viewBox', '0 0 ' + yearCount + ' 100');
    ticks();
    drawStacks(get('year-stacks'), series, firstYear - earliestYear, yearCount, sums);
    inspector.update(firstYear, series);
    for (let i = 0; i < yearCount; i++) sums[i + 1] += sums[i];
    get('undated-count').textContent = '(' + format.format(undated) + ')';
    if (!drag) {
      const field = [from, to].find(input => input === document.activeElement);
      const draft = field?.value;
      preview(applied.start, applied.end, applied.include);
      if (field) field.value = draft;
    }
  }

  function filter(recordsByLayer) {
    // A year-only change leaves the underlying layers and search intact.
    const changed = recordsByLayer.size !== source.size ||
      [...recordsByLayer].some(([id, records]) => source.get(id) !== records);
    source = recordsByLayer;
    if (panel.hidden) return source;
    if (changed) histogram();
    if (!active()) return source;
    const selected = new Map();
    for (const [id, records] of source) {
      const { years } = indexYears(records, schemas[id]);
      selected.set(id, records.filter((_, i) => matches(years[i], applied)));
    }
    return selected;
  }

  function show(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', open);
    toggle.title = open ? 'Close timeline and clear year filter' : 'Filter by collection year';
    if (open) histogram();
    else {
      inspector.dismiss();
      manualInclude = undefined;
      earlierStart = undefined;
      commit(firstYear, lastYear, true);
    }
  }
  toggle.disabled = false;
  toggle.onclick = () => {
    show(panel.hidden);
    if (!panel.hidden) trackEvent?.('atlas-timeline-open');
  };
  get('year-close').onclick = () => {
    show(false);
    toggle.focus({ preventScroll: true });
  };
  checkbox.onchange = () => {
    manualInclude = checkbox.checked;
    commit(applied.start, applied.end, manualInclude);
  };
  for (const field of [from, to]) {
    field.onfocus = () => field.select();
    field.onchange = () => {
      const year = /^\d{4}$/.test(field.value) ? Number(field.value) : NaN;
      if (!Number.isFinite(year)) preview(applied.start, applied.end, applied.include);
      else if (field === from) {
        commit(clamp(year, earliestYear, applied.end), applied.end);
      } else {
        const start = applied.start ?? firstYear;
        commit(start, clamp(year, start, lastYear));
      }
    };
    field.onkeydown = event => {
      if (event.key === 'Enter') field.blur();
      if (event.key === 'Escape') {
        event.stopPropagation();
        preview(applied.start, applied.end, applied.include);
        field.blur();
      }
    };
  }

  high.setAttribute('aria-valuemax', lastYear);
  for (const grip of [low, high]) {
    grip.onkeydown = event => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowUp: 1, ArrowRight: 1,
        PageDown: -10, PageUp: 10, Home: -yearCount, End: yearCount }[event.key];
      if (!step) return;
      event.preventDefault();
      if (grip === low) preview(clamp(+from.value + step, firstYear, +to.value), +to.value);
      else preview(+from.value, clamp(+to.value + step, +from.value, lastYear));
    };
    grip.onkeyup = grip.onblur = () => {
      if (!drag && !panel.hidden) commit(+from.value, +to.value, checkbox.checked);
    };
  }

  function highlight(member) {
    const year = member ? collectionYear(member.record.values?.[schemas[member.layer].labels.indexOf('Collection date')]) : 0;
    if (year === selectedYear) return;
    selectedYear = year;
    if (panel.hidden) return;
    // An unmapped search result can predate the first mapped bar. Only
    // rebuild the scale when it needs to expand or return to its old start.
    if (Math.min(scaleStart, year || Infinity) !== firstYear) histogram();
    else ticks();
  }

  function ticks() {
    const width = track.clientWidth;
    if (!width) return;
    const axis = get('year-ticks');
    axis.replaceChildren();
    marker.hidden = !selectedYear;
    if (selectedYear) {
      marker.style.left = percent(selectedYear - firstYear + .5);
      marker.style.width = percent(1);
      chart.setAttribute('aria-description', 'Selected record collected in ' + selectedYear);
    } else chart.removeAttribute('aria-description');
    const step = [1, 2, 5, 10, 20, 25, 50, 100].find(n => n * width / yearCount >= 54) ?? 100;
    for (let year = firstYear; year <= lastYear; year++) {
      if (year !== selectedYear) {
        if (selectedYear && Math.abs(year - selectedYear) * width / yearCount < 48) continue;
        if (year !== firstYear && year !== lastYear &&
            (year % step || Math.min(year - firstYear, lastYear - year) * width / yearCount < 46)) continue;
      }
      const label = document.createElement('span');
      if (year === selectedYear) label.className = 'selected-year';
      label.style.left = percent(year - firstYear + .5);
      label.textContent = year;
      axis.append(label);
    }
  }
  new ResizeObserver(ticks).observe(track);

  function move(event) {
    if (drag?.pointer !== event.pointerId) return;
    const box = track.getBoundingClientRect();
    const x = (event.clientX - box.left) * yearCount / box.width;
    const { target, start, end, origin } = drag;
    const delta = Math.round(x - origin);
    if (target === low) preview(clamp(start + delta, firstYear, end), end);
    else if (target === high) preview(start, clamp(end + delta, start, lastYear));
    else {
      const shift = clamp(delta, firstYear - start, lastYear - end);
      preview(start + shift, end + shift);
    }
  }
  track.onpointerdown = event => {
    if (drag || event.button !== 0 || chart.contains(event.target)) return;
    const start = applied.start ?? firstYear, end = applied.end;
    const box = track.getBoundingClientRect();
    let origin = (event.clientX - box.left) * yearCount / box.width;
    let target = event.target;
    // Overlapping touch targets must still let either end leave a single year.
    const nearest = origin < (start + end + 1) / 2 - firstYear ? low : high;
    if (target === low || target === high) {
      target = nearest;
    } else if (origin >= start - firstYear && origin < end - firstYear + 1) {
      target = get('year-window');
    } else {
      target = nearest;
      origin = (target === low ? start : end) - firstYear + .5;
    }
    drag = { pointer: event.pointerId, origin, target, start, end };
    track.setPointerCapture(event.pointerId);
    track.classList.add('dragging');
    move(event);
  };
  track.onpointermove = move;
  track.onpointerup = event => {
    if (drag?.pointer !== event.pointerId) return;
    move(event);
    drag = undefined;
    track.classList.remove('dragging');
    commit(+from.value, +to.value, checkbox.checked);
  };
  track.onlostpointercapture = event => {
    if (drag?.pointer !== event.pointerId) return;
    drag = undefined;
    track.classList.remove('dragging');
    preview(applied.start, applied.end, applied.include);
  };

  const range = !panel.hidden && /^(\d{4})-(\d{4})$/.exec(view?.get('years'));
  if (range && +range[1] >= earliestYear && +range[2] <= lastYear && +range[1] <= +range[2]) {
    if (view.has('undated')) manualInclude = view.get('undated') === '1';
    const start = +range[1], end = +range[2];
    applied = { start: start === earliestYear && end === lastYear ? null : start, end,
      include: includeUndated(start, end) };
    const earlier = Number(view.get('scaleFrom'));
    if (earlier >= earliestYear && earlier <= lastYear && Number.isInteger(earlier)) earlierStart = earlier;
  }
  show(!panel.hidden);
  function save(state) {
    state.set('timeline', panel.hidden ? 'off' : 'on');
    if (panel.hidden || (!active() && !earlierStart && manualInclude === undefined)) return;
    state.set('years', (applied.start ?? earliestYear) + '-' + applied.end);
    if (earlierStart) state.set('scaleFrom', earlierStart);
    if (manualInclude !== undefined) state.set('undated', manualInclude ? '1' : '0');
  }
  return { filter, active, save, highlight };
}
