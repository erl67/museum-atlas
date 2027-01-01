/* Offline release acceptance checks. Run after building production and fixtures. */
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const qaRoot = path.join(root, '.local', 'qa');
let qa;
const servers = [];
const errors = [];
const external = [];
const requests = new Set();
const shortName = s => s.replace(/^.*\/birds\/atlas\//, '');

function serve(demo, precise = false) {
  const launcher = process.platform === 'win32' ? 'py' : 'python3';
  const python = process.env.ATLAS_PYTHON || execFileSync(launcher, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
  const server = spawn(python, ['atlas.py', 'preview', '--port', '0', ...(demo ? ['--demo'] : []),
    ...(!demo && !precise ? ['--paleo-locations', 'encumbered'] : [])],
    { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  servers.push(server);
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Local preview timed out: ' + output)), 12000);
    server.stdout.on('data', chunk => {
      output += chunk.toString();
      const url = output.match(/http:\/\/127\.0\.0\.1:\d+\/birds\/atlas\//);
      if (url) { clearTimeout(timer); resolve(url[0]); }
    });
    server.stderr.on('data', chunk => { output += chunk.toString(); });
    server.once('error', e => { clearTimeout(timer); reject(e); });
    server.once('exit', code => { clearTimeout(timer); reject(new Error('Preview exited ' + code + ': ' + output)); });
  });
}

async function browserPage(browser, url, mobile) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1366, height: 820 },
    isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const origin = new URL(url).origin;
  await context.route('**/*', route => {
    const target = new URL(route.request().url());
    if (['http:', 'https:'].includes(target.protocol) && target.origin !== origin) {
      external.push(target.href);
      return route.abort();
    }
    return route.continue();
  });
  context.on('request', request => {
    const target = new URL(request.url());
    if (!['http:', 'https:'].includes(target.protocol)) return;
    if (target.origin !== origin) external.push(target.href);
    else requests.add(shortName(target.pathname));
  });
  context.on('response', response => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + response.url());
  });
  const page = await context.newPage();
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text() + ' ' + message.location().url);
  });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', e => console.error('CSP blocked ' + e.blockedURI));
  });
  assert.equal((await page.goto(url)).status(), 200);
  await settle(page);
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
    .some(entry => entry.name.includes('/basemap/tiles/'))), false, 'The globe defers regional geography');
  assert.equal(page.url(), url);
  assert.equal((await page.reload()).status(), 200);
  await settle(page);
  return page;
}

async function settle(page) {
  await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const nextIdle = map.once('idle');
    map.triggerRepaint();
    await nextIdle;
  });
}

async function checkGeography(page) {
  const features = await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const view = async (center, zoom) => {
      map.jumpTo({ center, zoom });
      const idle = map.once('idle');
      map.triggerRepaint();
      await idle;
      return map.queryRenderedFeatures().filter(f => f.source === 'detail')
        .map(f => [f.layer.id, f.properties.name]);
    };
    const pittsburgh = [-79.996, 40.44];
    // The first regional frame precedes the response to the cold index request.
    const overview = map.once('render').then(() => map.getZoom() >= 3 &&
      map.queryRenderedFeatures({ layers: ['land'] }).length > 0);
    const region = await view(pittsburgh, 6.4);
    const highways = await view(pittsburgh, 8.9);
    const city = await view(pittsburgh, 9.5);
    const towns = await view(pittsburgh, 10.5);
    const andes = await view([-72.24, -13.35], 7.2);
    const yellowstone = await view([-110.55, 44.6], 8.2);
    const tiles = performance.getEntriesByType('resource').filter(e => e.name.includes('/basemap/tiles/') && e.name.endsWith('.json.gz'));
    return { overview: await overview, region, highways, city, towns, andes, yellowstone, files: new Set(tiles.map(e => e.name)).size };
  });
  const has = (rows, layer, name) => rows.some(([id, value]) => id === layer && (!name || name === value));
  assert.ok(features.overview, 'The overview remains visible until regional tiles arrive');
  assert.ok(has(features.region, 'regional-ocean') && has(features.region, 'detailed-land'));
  assert.ok(!has(features.region, 'county-lines') && !has(features.region, 'highways'));
  assert.ok(has(features.highways, 'highways') && !has(features.highways, 'railroads'), 'Roads appear before railroads');
  assert.ok(has(features.city, 'railroads'), 'Major railroads appear near Pittsburgh at zoom 9');
  assert.ok(has(features.city, 'county-lines') && has(features.city, 'highways'));
  assert.ok(has(features.city, 'city-names', 'Pittsburgh'));
  assert.ok(features.towns.some(([layer, name]) => layer === 'city-points' && !has(features.city, layer, name)),
    'Smaller towns appear at closer zoom levels');
  assert.ok(has(features.andes, 'state-province-lines'), 'Peruvian regional boundaries');
  assert.ok(has(features.yellowstone, 'parks') && has(features.yellowstone, 'detailed-lakes'));
  assert.ok(features.files > 0 && features.files < 40, 'Only nearby tiles load');
}

async function checkDiscovery(browser, url) {
  const page = await browser.newPage({ javaScriptEnabled: false, viewport: { width: 320, height: 740 } });
  try {
    assert.equal((await page.goto(url)).status(), 200);
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), 'https://cmbirds.org/atlas/');
    assert.match(await page.locator('main').innerText(), /Carnegie Museum of Natural History/);
    assert.match(await page.locator('main').innerText(), /Enable JavaScript/);
    assert.doesNotMatch(await page.locator('body').innerText(), /Loading/);
    assert.equal(await page.locator('button:visible').count(), 0);
    assert.ok(await page.locator('.projects-link').isVisible());
  } finally {
    await page.close();
  }
}

async function checkStartupLoading(browser, url, collection) {
  const directory = path.join(root, 'dist/data');
  const snapshot = JSON.parse(fs.readFileSync(path.join(directory, 'records.json')));
  const groups = snapshot[collection].groups;
  const otherBirds = Object.keys(groups).filter(id => !['types', 'taxidermy', 'eggs', 'skins'].includes(id));
  let order = [['types'], ['taxidermy'], ['eggs'], otherBirds, ['skins']];
  if (collection === 'herps') {
    order = Object.entries(groups).map(([id, group]) => {
      const size = group.files.reduce((bytes, file) => bytes + fs.statSync(path.join(directory, collection, file)).size, 0);
      return { id, size };
    }).sort((a, b) => a.size - b.size).map(({ id }) => [id]);
    url = new URL('?layer=herps', url).href;
  }
  const gates = new Map();
  const stages = order.map(ids => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    for (const id of ids) for (const file of groups[id].files) gates.set(file, gate);
    const mapped = ids.reduce((count, id) => count + groups[id].mapped, 0);
    return { release, mapped };
  });
  const page = await browser.newPage();
  try {
    await page.route(`**/data/${collection}/*.json.gz`, async route => {
      await gates.get(new URL(route.request().url()).pathname.split('/').at(-1));
      await route.continue();
    });
    await page.goto(url);
    if (collection === 'birds') assert.match(await page.title(), /Collection Atlas .*CMNH/);
    let mapped = 0;
    for (const stage of stages) {
      assert.ok(await page.isDisabled('#random-record'), 'Wait for every selected layer');
      stage.release();
      mapped += stage.mapped;
      const expected = mapped.toLocaleString('en-US') + ' records shown';
      await page.waitForFunction(count => document.querySelector('#map-count').textContent === count, expected);
    }
    await settle(page);
    assert.ok(await page.isEnabled('#random-record'));
    await page.click('#random-record');
    assert.ok(await page.isVisible('#detail-title'));
    assert.ok(await page.isHidden('#clear-search'));
    assert.ok(await page.isEnabled('#random-record'));
  } finally {
    for (const stage of stages) stage.release();
    await page.context().close();
  }
}

async function checkRandomRecords(page, mobile, classic) {
  const button = page.getByRole('button', { name: 'Open a random record' });
  assert.ok(await button.isEnabled());
  const viewport = page.viewportSize();
  if (!classic && mobile) {
    for (const width of [320, 651, 680, 681]) {
      await page.setViewportSize({ ...viewport, width });
      assert.ok(await button.locator('img').isVisible());
      assert.ok(await page.locator('.atlas-card').evaluate(card =>
        card.scrollWidth <= card.clientWidth &&
        card.querySelector('.brand h1').getBoundingClientRect().right <= card.querySelector('#guide-open').getBoundingClientRect().left
      ), 'Globe and guide fit at ' + width);
    }
    await page.setViewportSize(viewport);
  }
  if (mobile) await button.tap();
  else await button.press('Enter');
  assert.ok(await page.locator('#detail-title').evaluate(el => document.activeElement === el));
  assert.ok(await page.isHidden('#clear-search'));
  assert.ok(await button.isEnabled());
  await page.locator('#details .close').click();
  // The demo has four eggs, two skins, an empty Taxidermy layer and two types.
  async function draw(value, expected, layer) {
    await button.evaluate((button, value) => {
      const original = Math.random;
      try {
        Math.random = () => value;
        button.click();
      } finally { Math.random = original; }
    }, value);
    assert.equal(await title(page), expected);
    assert.equal(await page.locator('#details .record-layer').textContent(), layer);
  }
  await draw(0, 'E1234', 'Eggs');
  await draw(0, 'E0007-A', 'Eggs');
  await draw(3 / 8, 'E-UNRESOLVED', 'Eggs');
  assert.ok(await page.locator('.unmapped-position').isVisible());
  await draw(4 / 8, 'S0001', 'Skins');
  await draw(.999, '00019-B', 'Types');
  await page.locator('input[name="types"]').evaluate(input => input.click());
  await draw(.999, 'S0002', 'Skins');
  await enterSearch(page, 'E1234');
  assert.ok(await button.isDisabled());
  await page.locator('#clear-search').click();
  assert.ok(await button.isEnabled());
  await page.evaluate(() => {
    for (const input of document.querySelectorAll('.layer input:checked')) {
      if (input.name !== 'taxidermy') input.click();
    }
  });
  assert.ok(await button.isDisabled(), 'Empty layers have no records to pick');
}

async function checkCollectionLinks(browser, base) {
  const snapshot = JSON.parse(fs.readFileSync(path.join(root, '.local/demo-site/data/records.json')));
  const routes = [
    ['birds', 'Bird'], ['herps', 'Herps'], ['mammals', 'Mammal'], ['mollusks', 'Mollusk'],
    ['paleo', 'Paleo'], ['paleobotany', 'Paleobotany'], ['botany', 'Botany'],
  ];
  const allLayers = [];
  const page = await browser.newPage();
  const downloaded = new Set();
  page.on('request', request => {
    const chunk = new URL(request.url()).pathname.match(/\/data\/([a-z]+)\/[a-f0-9]{24}\.json\.gz$/);
    if (chunk) downloaded.add(chunk[1]);
  });
  try {
    await page.goto(base);
    await settle(page);
    assert.equal(await page.title(), 'Collection Atlas | Map CMNH specimens worldwide');
    for (const [route, titleName] of routes) {
      const collection = route === 'paleo' ? 'paleontology' : route;
      const url = new URL(route, base);
      if (route === 'paleo') url.searchParams.set('layout', 'classic');
      downloaded.clear();
      const address = route === 'paleo' ? new URL('paleo/?layout=classic', base) : url;
      assert.equal((await page.goto(address.href)).status(), 200);
      await settle(page);
      assert.equal(page.url(), url.href);
      assert.equal(await page.title(), `CM Atlas ${titleName} Collection`);
      const expected = collection === 'birds' ? ['eggs', 'skins', 'taxidermy', 'types'] :
        Object.keys(snapshot[collection].groups).map(id => collection + '-' + id);
      allLayers.push(...expected);
      assert.deepEqual((await enabledLayers(page)).sort(), expected.sort());
      assert.deepEqual([...downloaded], collection === 'birds' ? [] : [collection]);
      if (route === 'paleo') {
        await enterSearch(page, '203 A');
        assert.equal(await page.title(), 'CM Atlas Paleo 203 A');
        await page.getByRole('button', { name: 'Close record panel' }).click();
        assert.equal(await page.title(), 'CM Atlas Paleo Collection');
      }
    }
    assert.equal((await page.goto(new URL('/atlas/all/?layout=classic', base).href)).status(), 200);
    await settle(page);
    assert.equal(page.url(), new URL('/atlas/all?layout=classic', base).href);
    assert.equal(await page.title(), 'CM Atlas All Collections');
    assert.deepEqual((await enabledLayers(page)).sort(), allLayers.sort());
    const chunkedMapped = Object.values(snapshot).flatMap(manifest => Object.values(manifest?.groups || {}))
      .reduce((total, group) => total + group.mapped, 0);
    const inlineMapped = allLayers.flatMap(id => snapshot.layers[id]?.records || []).filter(record => record.point).length;
    const totalMapped = chunkedMapped + inlineMapped;
    assert.equal(await page.locator('#map-count').textContent(), totalMapped.toLocaleString('en-US') + ' records shown');
    await page.goto(new URL('mammals?record=00123', base).href);
    await settle(page);
    assert.equal(await title(page), '00123');
    assert.match(await page.locator('#details .record-layer').textContent(), /Mammals/);
    assert.equal(await page.title(), 'CM Atlas Mammal 00123');
  } finally {
    await page.context().close();
  }
}

function mapView(page) {
  return page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const { clientWidth, clientHeight } = map.getContainer();
    const center = map.getCenter();
    return { center: center.toArray(), zoom: map.getZoom(), padding: map.getPadding(),
      size: [clientWidth, clientHeight] };
  });
}

async function clickPoint(page, point, mobile = false, zoom = 14) {
  const openChip = page.locator('.collection-chip[aria-expanded="true"]');
  if (await openChip.count()) await openChip.press('Escape');
  const pixel = await page.evaluate(async ({ point, zoom }) => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    if (zoom != null) map.jumpTo({ center: point, zoom });
    const idle = map.once('idle');
    map.triggerRepaint();
    await idle;
    const p = map.project(point);
    const box = map.getCanvas().getBoundingClientRect();
    return { x: box.x + p.x, y: box.y + p.y };
  }, { point, zoom });
  if (mobile) await page.touchscreen.tap(pixel.x, pixel.y);
  else await page.mouse.click(pixel.x, pixel.y);
}

const layer = (page, name) => page.getByRole('checkbox', { name, exact: true });
const link = (page, name) => page.locator('#details').getByRole('link', { name, exact: true });
const title = page => page.locator('#detail-title').innerText();
const enabledLayers = page => page.locator('.layer input:checked').evaluateAll(inputs => inputs.map(input => input.name));
const classic = page => new URL(page.url()).searchParams.get('layout') === 'classic';
const comparisonLayers = ['eggs', 'taxidermy', 'types'];

async function assertBirdDefaults(page, expected) {
  const selected = (await enabledLayers(page)).sort();
  assert.deepEqual(selected, [...expected].sort());
}

async function selectComparisonLayers(page) {
  await page.locator('.layer input:checked').evaluateAll((inputs, keep) => {
    for (const input of inputs) {
      if (keep.includes(input.name)) continue;
      input.checked = false;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, comparisonLayers);
}

function productionData() {
  const directory = path.join(root, 'dist/data');
  const snapshot = JSON.parse(fs.readFileSync(path.join(directory, 'records.json')));
  for (const id of comparisonLayers) {
    const group = snapshot.birds.groups[id];
    const records = group.files.flatMap(file => {
      const [strings, rows] = JSON.parse(require('node:zlib').gunzipSync(fs.readFileSync(path.join(directory, 'birds', file))));
      return rows.map(([id, x, y, extra, name, method, ...fields]) => ({
        id, point: x === null ? null : [x, y], ...extra, commonName: strings[name], method: strings[method], values: fields.map(i => strings[i]),
      }));
    });
    assert.equal(records.length, group.count);
    assert.equal(records.filter(record => record.point).length, group.mapped);
    snapshot.layers[id] = { ...snapshot.birds, records };
  }
  return snapshot;
}

async function openLayers(page) {
  if (classic(page)) return;
  const chip = page.getByRole('button', { name: 'Birds', exact: true });
  if (await chip.getAttribute('aria-expanded') === 'false') await chip.press('ArrowDown');
}

async function setLayer(page, name, checked) {
  await openLayers(page);
  await layer(page, name).setChecked(checked);
  await page.waitForFunction(() => !document.querySelector('#notice').textContent.includes('Loading'));
}

async function checkFloatingControls(page, mobile, data) {
  const chip = page.getByRole('button', { name: 'Birds', exact: true });
  const menu = page.getByRole('group', { name: 'Birds collection layers' });
  const count = page.locator('#map-count');
  const summary = page.locator('#layer-summary');
  const initial = await count.innerText();
  const names = Object.keys(data.birds.groups);
  const catalogue = () => page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const source = await map.getSource('catalogue').getData();
    return source.features.map(f => [f.properties.key, f.properties.count, f.properties.icon]);
  });
  const original = await catalogue();
  assert.equal(await page.getByRole('combobox').isVisible(), true);
  await assertBirdDefaults(page, names);
  assert.equal(await summary.innerText(), 'Birds: All');
  assert.equal(await page.locator('.footer-right .projects-link img').isVisible(), true);
  assert.equal(await menu.isVisible(), false);
  if (mobile) {
    await chip.tap();
    assert.equal(await menu.isVisible(), true);
    await chip.tap();
    assert.equal(await menu.isVisible(), false);
    await chip.tap();
  } else {
    await chip.hover();
    assert.equal(await menu.isVisible(), true);
    const box = await chip.boundingBox();
    const first = await layer(page, 'Eggs').boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height + 1);
    await page.mouse.move(first.x + 3, first.y + 3, { steps: 8 });
    assert.equal(await menu.isVisible(), true, 'The hover path into the checkboxes stays open');
    await page.mouse.move(600, 200);
    assert.equal(await menu.isVisible(), false);
    await chip.click();
    await page.mouse.move(600, 200);
    assert.equal(await menu.isVisible(), true, 'A clicked chip keeps the menu open');
    await chip.click();
    assert.equal(await menu.isVisible(), false);
    await chip.press('Enter');
    assert.equal(await layer(page, 'Eggs').evaluate(el => el === document.activeElement), true);
  }
  assert.deepEqual(await catalogue(), original, 'Opening the collection preserves every marker');
  await assertBirdDefaults(page, names);
  await page.screenshot({ path: path.join(qa, mobile ? 'birds-menu-phone.png' : 'birds-menu-desktop.png') });
  const swatches = await menu.locator('.layer').evaluateAll(rows => rows.map(row => getComputedStyle(row.querySelector('.shape')).backgroundColor));
  assert.equal(new Set(swatches).size, swatches.length);
  const loaded = await page.evaluate(() => performance.getEntriesByType('resource').filter(r => r.name.includes('/data/birds/')).map(r => r.name.split('/').pop()));
  assert.deepEqual([...new Set(loaded)].sort(), names.flatMap(id => data.birds.groups[id].files).sort());
  const change = async name => {
    if (mobile) await layer(page, name).tap();
    else await layer(page, name).press('Space');
    assert.equal(await menu.isVisible(), true);
  };
  assert.equal(await layer(page, 'Field Notes').count(), 0);
  assert.equal(await layer(page, 'Skins').isChecked(), true);
  await menu.getByRole('button', { name: 'Deselect all' }).click();
  assert.deepEqual(await enabledLayers(page), []);
  await menu.getByRole('button', { name: 'Select all', exact: true }).click();
  assert.equal(await summary.innerText(), 'Birds: All');
  const all = Object.values(data.birds.groups).reduce((n, group) => n + group.mapped, 0);
  await page.waitForFunction(total => document.querySelector('#map-count').textContent === total.toLocaleString('en-US') + ' records shown', all);
  assert.equal(await count.innerText(), all.toLocaleString('en-US') + ' records shown');
  await change('Skins');
  assert.equal(await count.innerText(), (all - data.birds.groups.skins.mapped).toLocaleString('en-US') + ' records shown');
  await menu.getByRole('button', { name: 'Deselect all' }).click();
  for (const name of ['Eggs', 'Types']) await change(name);
  const remaining = data.birds.groups.eggs.mapped + data.birds.groups.types.mapped;
  assert.equal(await count.innerText(), remaining.toLocaleString('en-US') + ' records shown');
  assert.deepEqual(await enabledLayers(page), ['eggs', 'types']);
  const visiblePoints = new Map();
  for (const id of ['eggs', 'types']) {
    for (const { point } of data.layers[id].records) {
      if (!point) continue;
      const key = [point[0] === 180 ? -180 : point[0], point[1]].join(',');
      visiblePoints.set(key, (visiblePoints.get(key) || 0) + 1);
    }
  }
  await settle(page);
  const markers = await catalogue();
  assert.equal(markers.reduce((n, [, size]) => n + size, 0), remaining);
  assert.ok(markers.length < visiblePoints.size, 'Nearby visible Birds share markers');
  for (const [key, size] of markers) {
    assert.ok(visiblePoints.has(key) && size >= visiblePoints.get(key),
      'Each displayed marker is anchored to a visible specimen and includes its co-located records');
  }
  for (const name of ['Eggs', 'Types']) await change(name);
  assert.equal(await chip.evaluate(el => el.classList.contains('has-active')), false);
  await menu.getByRole('button', { name: 'Select all', exact: true }).click();
  assert.equal(await chip.evaluate(el => el.classList.contains('has-active')), true);
  assert.equal(await count.innerText(), initial);
  await page.keyboard.press('Escape');
  assert.equal(await menu.isVisible(), false);
  assert.equal(await chip.evaluate(el => el === document.activeElement), true);
  await chip.press('Space');
  if (mobile) {
    const map = await page.locator('#map').boundingBox();
    await page.touchscreen.tap(map.x + map.width - 30, map.y + map.height / 2);
  }
  else await page.mouse.click(600, 200);
  assert.equal(await menu.isVisible(), false);
  const input = page.getByRole('combobox');
  await input.click();
  assert.equal(await page.locator('#search-options').isVisible(), false);
  await input.fill('hoop');
  assert.equal(await page.getByRole('option', { name: 'Hooper Bay', exact: true }).isVisible(), true);
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  assert.equal(await page.locator('#search-options').isVisible(), false);
  await input.press('Escape');
  assert.equal(await input.isVisible(), true);
  if (mobile) {
    const viewport = page.viewportSize();
    for (const [width, height] of [[768, 1024], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await chip.tap();
      assert.equal(await menu.isVisible(), true);
      const panel = await menu.boundingBox(), tools = await page.locator('.map-tools').boundingBox();
      assert.ok(panel.y + panel.height < tools.y, 'The menu leaves the zoom controls exposed');
      await chip.tap();
      assert.equal(await menu.isVisible(), false);
    }
    await page.setViewportSize(viewport);
    await settle(page);
  }
}

async function checkLayerRow(page) {
  assert.equal(await page.locator('.masthead #layers').evaluate(fieldset => {
    const { left, right } = fieldset.getBoundingClientRect();
    const rows = new Set([...fieldset.querySelectorAll('.layer')].map(label => label.getBoundingClientRect().top));
    const hexagon = fieldset.querySelector('.shape.taxidermy');
    const hexagonStyle = getComputedStyle(hexagon);
    const lastLayer = fieldset.querySelector('.layer:last-of-type').getBoundingClientRect();
    const search = fieldset.querySelector('#search-toggle').getBoundingClientRect();
    return rows.size === 1 && fieldset.scrollWidth <= fieldset.clientWidth &&
      search.left >= lastLayer.right && search.bottom > lastLayer.top && search.right <= right &&
      left >= 0 && right <= innerWidth && Math.abs((left + right) / 2 - innerWidth / 2) <= 1 &&
      hexagon.getBoundingClientRect().width > 0 && hexagonStyle.clipPath !== 'none';
  }), true, 'The layer controls fit in one centered header row with the taxidermy hexagon');
}

async function checkCollectionRows(page) {
  const layout = await page.locator('.collection-strip').evaluate(strip => {
    const card = document.querySelector('.atlas-card');
    const bounds = (card || strip.parentElement).getBoundingClientRect();
    const chips = [...strip.children];
    return {
      count: chips.length,
      rows: new Set(chips.map(chip => chip.offsetTop)).size,
      fit: strip.scrollWidth <= strip.clientWidth && bounds.left >= 0 && bounds.right <= innerWidth &&
        chips.every(chip => {
          const box = chip.getBoundingClientRect();
          return box.left >= bounds.left - 1 && box.right <= bounds.right + 1 &&
            chip.scrollWidth <= chip.clientWidth && box.width > 0 && box.height > 0;
        }),
    };
  });
  assert.deepEqual(layout, { count: 7, rows: 2, fit: true }, 'All collections fit without scrolling at ' + page.viewportSize().width);
}

async function enterSearch(page, term) {
  await page.getByRole('button', { name: 'Search selected layers', exact: true }).click();
  const clearSelections = page.getByRole('button', { name: 'Clear selections' });
  if (await clearSelections.isVisible()) await clearSelections.click();
  const input = page.getByRole('combobox', { name: 'Search selected layers' });
  await input.fill(term);
  await input.press('Enter');
}

async function checkDesktopPanelHeight(panel) {
  const gaps = await panel.evaluate(panel => {
    const map = document.getElementById('atlas').getBoundingClientRect();
    const timeline = document.getElementById('timeline');
    const card = panel.getBoundingClientRect();
    return { top: card.top - map.top, bottom: map.bottom - timeline.offsetHeight - card.bottom };
  });
  assert.ok(Math.abs(gaps.top - 22) < 1 && Math.abs(gaps.bottom - 22) < 1,
    'Long desktop panels should use the map height with matching 22 px gaps: ' + JSON.stringify(gaps));
}

async function checkProductionSearch(page, mobile, data) {
  const count = page.locator('#map-count');
  const initial = await count.innerText();
  await page.locator('#search-toggle').click();
  const input = page.getByRole('combobox');
  await input.fill('hoop');
  const option = page.getByRole('option', { name: 'Hooper Bay', exact: true });
  assert.equal(await option.isVisible(), true);
  assert.equal(await count.innerText(), initial, 'Typing only changes suggestions');
  await page.screenshot({ path: path.join(qa, mobile ? 'search-phone.png' : 'search-desktop.png') });
  await option.click();
  assert.equal(await option.getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#search-hint').isVisible(), classic(page));
  await page.getByRole('button', { name: classic(page) ? 'Search' : 'Filter', exact: true }).click();
  assert.equal(await page.locator('#active-term').innerText(), 'Hooper Bay');
  await page.locator('#search-toggle').click();
  const clearSelections = page.getByRole('button', { name: 'Clear selections' });
  await clearSelections.click();
  await input.fill('Rogers');
  const rogers = page.getByRole('option');
  const labels = await rogers.evaluateAll(nodes => nodes.map(node => node.textContent));
  assert.ok(labels.length >= 3);
  const searchable = new Set(['Original locality', 'Collector', 'Preparator', 'County', 'State/province', 'Country', 'Island', 'Water body']);
  const creditMatches = choices => comparisonLayers.flatMap(id => {
    const schema = data.layers[id];
    return schema.records.filter(record => record.values.some((value, i) => searchable.has(schema.labels[i]) && choices.includes(value)));
  });
  function matchSummary(records) {
    const n = records.length, mapped = records.filter(record => record.point).length;
    const label = n.toLocaleString('en-US') + (n === 1 ? ' match' : ' matches');
    return n === mapped ? label : label + ' · ' + mapped.toLocaleString('en-US') + ' mapped';
  }
  await rogers.first().click();
  await rogers.last().click();
  await input.press('Enter');
  assert.equal(await count.innerText(), matchSummary(creditMatches([labels[0], labels.at(-1)])));
  await page.locator('#search-toggle').click();
  await page.getByRole('button', { name: /^Select all(?: shown)?$/ }).click();
  await input.press('Enter');
  assert.equal(await count.innerText(), matchSummary(creditMatches(labels)));
  const results = page.locator('#details');
  assert.equal(await results.locator('.chooser-item').count(), Math.min(250, creditMatches(labels).length));
  await settle(page);
  await page.screenshot({ path: path.join(qa, mobile ? 'search-results-phone.png' : 'search-results-desktop.png') });

  await page.locator('#search-toggle').click();
  await clearSelections.click();
  await input.fill('Smith,');
  const amelia = page.getByRole('option', { name: /^Smith, Amelia Woolworth/ });
  const herbert = page.getByRole('option', { name: 'Smith, Herbert Huntington', exact: true });
  assert.equal(await amelia.count(), 1);
  assert.equal(await herbert.count(), 1, 'Smith suggestions include names beyond the old six-item cutoff');
  const ameliaName = await amelia.textContent();
  const herbertName = await herbert.textContent();
  await amelia.click();
  await input.press('Enter');
  assert.equal(await count.innerText(), matchSummary(creditMatches([ameliaName])));
  await page.locator('#search-toggle').click();
  await input.fill('Smith, Her');
  assert.equal(await amelia.getAttribute('aria-selected'), 'true', 'A checked choice stays visible when refining the text');
  await herbert.click();
  await input.press('Enter');
  assert.equal(await count.innerText(), matchSummary(creditMatches([ameliaName, herbertName])));
  await page.locator('#search-toggle').click();
  assert.equal(await amelia.getAttribute('aria-selected'), 'true');
  assert.equal(await herbert.getAttribute('aria-selected'), 'true');
  await amelia.click();
  await input.press('Enter');
  assert.equal(await count.innerText(), matchSummary(creditMatches([herbertName])));

  for (const term of ['Hooper Bay', 'California', 'Brandt', 'Adolphus', 'E1234', 'P46024', '46024']) {
    const before = classic(page) ? null : await mapView(page);
    await enterSearch(page, term);
    const expected = [];
    for (const id of await enabledLayers(page)) {
      const schema = data.layers[id];
      const matches = schema.records.filter(record => {
        if (term === 'E1234' || term === 'P46024') return record.id === term;
        if (term === '46024') return record.id.match(/[0-9]+/)?.[0] === term;
        return record.commonName?.toLowerCase().includes(term.toLowerCase()) ||
          record.values.some((value, i) => i === schema.speciesField
          ? value.toLowerCase() === term.toLowerCase()
          : searchable.has(schema.labels[i]) && value.toLowerCase().includes(term.toLowerCase()));
      });
      expected.push(...matches);
      const badge = page.locator('input[name="' + id + '"]').locator('..').locator('.layer-count');
      assert.equal(await badge.innerText(), matches.length.toLocaleString('en-US'), id + ' ' + term);
    }
    const total = expected.length;
    assert.ok(total > 0, term);
    assert.equal(await count.innerText(), matchSummary(expected));
    if (total > 1) assert.equal(await results.locator('.chooser-item').count(), Math.min(250, total));
    else assert.equal(await title(page), term === '46024' ? 'P46024' : term);
    if (term === 'California') {
      if (!mobile) await checkDesktopPanelHeight(results);
      await results.evaluate(panel => { panel.scrollTop = panel.scrollHeight; });
      assert.ok(await results.locator('.clear-results').evaluate(button => {
        const box = button.getBoundingClientRect();
        return document.elementFromPoint(box.x + 5, box.y + 5) === button;
      }), 'Clear search stays accessible at the end of a long list');
      const disclosure = results.locator('.results-toggle');
      await disclosure.evaluate(button => button.focus({ preventScroll: true }));
      const expandedScroll = await results.evaluate(panel => panel.scrollTop);
      await disclosure.press('Enter');
      assert.equal(await disclosure.getAttribute('aria-expanded'), 'false');
      assert.equal(await results.locator('.search-results').isVisible(), false);
      assert.equal(await title(page), 'Search results (' + total.toLocaleString('en-US') + ')');
      assert.ok((await results.boundingBox()).height < 70);
      await disclosure.press('Enter');
      assert.equal(await results.evaluate(panel => panel.scrollTop), expandedScroll);
    }
    if (before && (total !== 1 || !expected[0].point)) {
      assert.deepEqual(await mapView(page), before, 'A search without a single mapped match preserves the view');
    }
  }
  if (classic(page)) {
    await page.locator('#clear-search').click();
  } else {
    const view = await mapView(page);
    assert.equal(await page.locator('#layer-summary').innerText(), 'Birds: Eggs, Taxidermy, Types');
    await results.getByRole('button', { name: 'Close record panel' }).click();
    assert.equal(await title(page), 'Search results (1)');
    assert.deepEqual(await mapView(page), view, 'Closing a record leaves the globe in place');
    await count.getByRole('button').click();
    assert.deepEqual(await mapView(page), view, 'Reopening the record leaves the globe in place');
    const reset = page.getByRole('button', { name: 'Reset search', exact: true });
    await reset.click();
    assert.equal(await input.inputValue(), '');
    assert.equal(await reset.isVisible(), false);
    assert.equal(await page.locator('#search-options').isVisible(), false);
    assert.equal(await results.isVisible(), false);
    assert.deepEqual(await mapView(page), view, 'Clearing the search leaves the globe and viewport in place');
  }
  assert.equal(await count.innerText(), initial);
}

async function checkCommonNameSearch(page, mobile) {
  const input = page.getByRole('combobox');
  const panel = page.locator('#details');
  const common = 'Coppersmith Barbet';
  const scientific = 'Psilopogon haemacephalus homochroa';
  await page.locator('#search-toggle').click();
  await input.fill('coppersm');
  await page.getByRole('option', { name: common, exact: true }).click();
  await input.press('Enter');
  assert.equal(await title(page), 'P137984');
  assert.equal(await panel.locator('.chooser-item').count(), 0);
  const name = panel.locator('.field').filter({ has: page.getByText('Name', { exact: true }) });
  assert.equal(await name.locator('dd').innerText(), scientific + '\n' + common);
  assert.equal(await name.locator('.common-name').evaluate(label => {
    const style = getComputedStyle(label), scientificStyle = getComputedStyle(label.parentElement);
    return style.display === 'block' && parseFloat(style.fontSize) < parseFloat(scientificStyle.fontSize) &&
      style.color !== scientificStyle.color;
  }), true);
  await page.screenshot({ path: path.join(qa, mobile ? 'common-name-phone.png' : 'common-name-desktop.png') });
  await page.locator('#clear-search').click();
  await enterSearch(page, 'coppersmith barbet');
  assert.equal(await title(page), 'P137984');
  await page.locator('#clear-search').click();
}

async function checkGlobeZoomLimit(page, mobile) {
  const viewport = page.viewportSize();
  const zoomOut = page.getByRole('button', { name: 'Zoom out', exact: true });
  for (let i = 0; i < 5; i++) await zoomOut.click();
  const measure = center => page.evaluate(async center => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    if (center) map.jumpTo({ center, zoom: -10 });
    const { width, height } = map.getCanvas().getBoundingClientRect();
    const { x, y } = map.project(map.getCenter());
    // Points beyond the globe unproject to opposite sides of its horizon.
    const left = map.project(map.unproject([x - width, y]));
    const right = map.project(map.unproject([x + width, y]));
    return { diameterRatio: (right.x - left.x) / Math.min(width, height), minZoom: map.getMinZoom() };
  }, center);
  const check = ({ diameterRatio }) => assert.ok(Math.abs(diameterRatio - 0.4) < 0.02, 'Smallest globe diameter was ' + diameterRatio);
  const overview = await measure(null);
  check(overview);
  check(await measure([-155, 75]));
  await page.setViewportSize(mobile ? { ...viewport, width: 320 } : { ...viewport, height: 700 });
  await page.waitForFunction(async zoom => (await (await import(document.querySelector('script[type=module]').src)).ready).getMinZoom() !== zoom, overview.minZoom);
  check(await measure([0, 0]));
  await page.setViewportSize(viewport);
  await page.waitForFunction(async zoom => (await (await import(document.querySelector('script[type=module]').src)).ready).getMinZoom() === zoom, overview.minZoom);
  await page.getByRole('button', { name: 'Reset world view', exact: true }).click();
  await settle(page);
}

async function checkFixtureSearch(page, shared, mobile) {
  const count = page.locator('#map-count'), panel = page.locator('#details');
  const toggle = page.locator('#search-toggle');
  const input = page.getByRole('combobox');
  const back = panel.getByRole('button', { name: 'Back to search results' });
  const close = panel.getByRole('button', { name: 'Close record panel' });
  const resultsToggle = panel.getByRole('button', { name: 'Search results (2)', exact: true });
  const camera = async () => {
    const { center, zoom, padding } = await mapView(page);
    return { center, zoom, padding };
  };
  const pinIsVisible = coordinates => page.evaluate(async coordinates => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const canvas = map.getCanvas();
    const { left, top } = canvas.getBoundingClientRect();
    const point = maplibregl.LngLat.convert(coordinates);
    const { x, y } = map.project(point);
    return !map.transform.isLocationOccluded(point) && document.elementFromPoint(left + x, top + y) === canvas;
  }, coordinates);
  function assertOverhead(view, point) {
    assert.ok(Math.abs(view.center[0] - point[0]) < 0.00001 && Math.abs(view.center[1] - point[1]) < 0.00001,
      `The globe centers directly over ${point}, got ${view.center}`);
    assert.deepEqual(view.padding, { top: 0, bottom: 0, left: 0, right: 0 });
  }
  const examplePoint = [-79.952, 40.446];
  await toggle.click();
  await input.fill('Turd');
  assert.equal(await page.getByRole('listbox').isVisible(), true);
  await input.fill('1234');
  assert.equal(await page.getByRole('listbox').isVisible(), false);
  assert.equal(await input.getAttribute('aria-expanded'), 'false');
  if (!classic(page)) assert.equal(await page.locator('#search-options').isVisible(), false);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  assert.equal(await count.innerText(), '2 matches');
  assert.equal(await title(page), 'Search results (2)');
  await page.evaluate(async center => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    map.jumpTo({ center, zoom: 14 });
  }, classic(page) ? shared : [shared[0] + 0.002, shared[1]]);
  const beforeFirstResult = await camera();
  await panel.getByRole('button', { name: 'Types Buteo jamaicensis E1234', exact: true }).click();
  assert.equal(await title(page), 'E1234');
  assert.equal(await panel.locator('.record-layer').innerText(), 'TYPES');
  const closeView = await camera();
  if (classic(page)) {
    assert.deepEqual(closeView, beforeFirstResult, 'Opening a visible result preserves a close-up view');
  } else {
    assertOverhead(closeView, shared);
    assert.equal(closeView.zoom, beforeFirstResult.zoom, 'Choosing a result preserves zoom');
    assert.equal(await pinIsVisible(shared), true, 'The selected pin is visible beside its record card');
  }
  const typeResult = panel.getByRole('button', { name: 'Types Buteo jamaicensis E1234', exact: true });
  await close.click();
  assert.equal(await title(page), 'Search results (2)', 'A record opened from search returns to the search list');
  await typeResult.click();
  const viewAll = panel.getByRole('button', { name: 'View all 2 records here', exact: true });
  const [icons, local, search] = await Promise.all([panel.locator('.record-share-row').boundingBox(), viewAll.boundingBox(), back.boundingBox()]);
  assert.ok(local.y >= icons.y + icons.height && search.y >= local.y + local.height, 'Location and search links are stacked beneath the icons');
  await viewAll.click();
  assert.equal(await title(page), 'Shared location (2)');
  assert.deepEqual(await camera(), closeView);
  await panel.getByRole('button', { name: 'Types Buteo jamaicensis E1234', exact: true }).click();
  assert.deepEqual(await camera(), closeView, 'Opening a record from a shared location preserves the view');
  await back.click();
  assert.equal(await title(page), 'Search results (2)');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'TypesButeo jamaicensisE1234');
  assert.deepEqual(await camera(), closeView);
  await resultsToggle.click();
  assert.equal(await resultsToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await typeResult.isVisible(), false);
  await clickPoint(page, shared, mobile, null);
  assert.equal(await title(page), 'Shared location (2)');
  assert.equal(await resultsToggle.count(), 0);
  assert.deepEqual(await camera(), closeView, 'Selecting a marker preserves the view');
  await typeResult.click();
  await close.click();
  assert.equal(await title(page), 'Shared location (2)', 'Closing a record opened from a marker returns to that marker’s list');
  await close.click();
  assert.equal(await title(page), 'Search results (2)', 'Closing a marker chooser returns to the search total');
  assert.equal(await resultsToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await typeResult.isVisible(), false);
  assert.equal(await close.count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await title(page), 'Search results (2)');
  await page.getByRole('button', { name: 'Show search results (2)', exact: true }).click();
  assert.equal(await resultsToggle.getAttribute('aria-expanded'), 'true');
  assert.equal(await panel.locator('.chooser-item').count(), 2);
  assert.deepEqual(await camera(), closeView, 'Reopening the search list preserves the view');
  await enterSearch(page, 'exAmple');
  assert.equal(await count.innerText(), '1 match');
  assert.equal(await title(page), 'E1234');
  assert.equal(await panel.locator('.record-layer').innerText(), 'EGGS');
  await setLayer(page, 'Eggs', false);
  assert.equal(await title(page), 'Search results (0)');
  assert.equal(await count.innerText(), '0 matches');
  assert.match(await panel.innerText(), /No matches/);
  assert.equal(await close.count(), 0);
  await toggle.click();
  await input.fill('Turd');
  assert.equal(await page.getByRole('option').count(), 0, 'Hidden layers supply no suggestions');
  await input.press('Escape');
  await setLayer(page, 'Eggs', true);
  assert.equal(await count.innerText(), '1 match');
  assert.equal(await title(page), 'E1234');
  await enterSearch(page, 'turd');
  assert.equal(await count.innerText(), '0 matches', 'Four scientific-name letters do not filter as a partial name');
  await enterSearch(page, 'UrDus');
  assert.equal(await count.innerText(), '0 matches');
  const clearResults = panel.getByRole('button', { name: 'Clear search', exact: true });
  const checked = await enabledLayers(page);
  await clearResults.click();
  assert.equal(await panel.isVisible(), false);
  assert.deepEqual(await enabledLayers(page), checked);
  await toggle.click();
  await input.fill('mig');
  await input.press('ArrowDown');
  const beforeSuggestion = await camera();
  await input.press('Enter');
  assert.equal(await count.innerText(), '2 matches');
  assert.equal(await page.locator('#active-term').innerText(), 'Turdus migratorius');
  assert.equal(await title(page), 'Search results (2)');
  if (classic(page)) {
    const { center: regional } = await camera();
    assert.ok(Math.abs(regional[0] - shared[0]) < 0.01 && Math.abs(regional[1] - shared[1]) < 0.01);
  } else {
    assert.deepEqual(await camera(), beforeSuggestion, 'Applying a suggestion preserves a manually zoomed view');
  }
  await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    map.jumpTo({ center: [-0.13, 51.51], zoom: 9 });
  });
  const distant = await camera();
  await panel.getByRole('button', { name: 'Eggs Turdus migratorius E0007-A', exact: true }).click();
  assert.equal(await title(page), 'E0007-A');
  const revealed = await camera();
  assert.equal(revealed.zoom, distant.zoom, 'An offscreen result pans at the current zoom');
  assert.equal(await pinIsVisible(examplePoint), true, 'Choosing an offscreen result reveals its pin');
  if (!classic(page)) assertOverhead(revealed, examplePoint);
  await settle(page);
  assert.deepEqual(await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const features = map.queryRenderedFeatures(map.project([-79.952, 40.446]), { layers: ['specimens', 'selection'] });
    return features.filter(feature => feature.properties.key === '-79.952,40.446').map(feature => feature.layer.id);
  }), ['selection', 'specimens'], 'The selection ring is drawn above the selected marker');
  await close.click();
  assert.equal(await title(page), 'Search results (2)', 'Closing a selected record returns to the complete search');
  assert.deepEqual(await camera(), revealed, 'Returning to results keeps the panned view');
  await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    map.jumpTo({ center: [100.048, -40.446], zoom: 1.6 });
  });
  const farSide = await camera();
  await panel.getByRole('button', { name: 'Eggs Turdus migratorius E0007-A', exact: true }).click();
  const rotated = await camera();
  assert.equal(await pinIsVisible(examplePoint), true, 'An occluded result rotates to the visible side of the globe');
  assert.equal(rotated.zoom, farSide.zoom);
  if (!classic(page)) assertOverhead(rotated, examplePoint);
  await panel.getByRole('button', { name: 'Center map on record' }).click();
  const centered = await camera();
  assert.equal(await pinIsVisible(examplePoint), true, 'The crosshair keeps the focused pin visible');
  await back.click();
  assert.equal(await title(page), 'Search results (2)');
  assert.deepEqual(await camera(), centered, 'Returning to results preserves the manually focused view');
  await clickPoint(page, shared, mobile);
  assert.equal(await title(page), 'E1234', 'A shared marker opens only its matching member');
  await close.click();
  assert.equal(await title(page), 'Search results (2)', 'Closing a record opened from a marker returns to the complete search');
  await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    map.jumpTo({ center: [100, -35], zoom: 2 });
  });
  assert.equal(await pinIsVisible(examplePoint), false);
  const beforeSingle = await camera();
  await enterSearch(page, '0007');
  assert.equal(await count.innerText(), '1 match');
  const singleView = await camera();
  if (classic(page)) {
    assert.ok(singleView.center.every((value, i) => Math.abs(value - examplePoint[i]) < 0.00001));
  }
  assert.ok(singleView.zoom > beforeSingle.zoom, 'A single mapped result zooms in from the wide view');
  assert.equal(await pinIsVisible(examplePoint), true, 'A single mapped result brings its pin into view');
  assert.equal(await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    return map.getFilter('selection').at(-1);
  }), examplePoint.join(','));
  assert.equal(await title(page), 'E0007-A');
  assert.equal(await back.count(), 0, 'A single match opens its record directly');
  await close.click();
  assert.equal(await title(page), 'Search results (1)', 'The results list can show a single match');
  assert.equal(await close.count(), 0);
  assert.deepEqual(await camera(), singleView, 'Closing the matched record preserves the view');
  await panel.locator('.chooser-item').click();
  assert.equal(await title(page), 'E0007-A');
  const selectedView = await camera();
  assert.equal(selectedView.zoom, singleView.zoom, 'Choosing the row preserves zoom');
  if (!classic(page)) assertOverhead(selectedView, examplePoint);
  await page.keyboard.press('Escape');
  assert.equal(await title(page), 'Search results (1)');
  await count.getByRole('button', { name: 'Show matched record' }).click();
  assert.equal(await title(page), 'E0007-A');
  assert.deepEqual(await camera(), selectedView, 'Escape and the footer count preserve the selected view');
  await clickPoint(page, shared, mobile);
  assert.equal(await title(page), 'Search results (1)', 'An empty map click returns to the search');
  await clickPoint(page, shared, mobile);
  assert.equal(await title(page), 'Search results (1)', 'A second empty map click keeps the search visible');
  const beforeLayers = await camera();
  await setLayer(page, 'Types', false);
  assert.deepEqual(await camera(), beforeLayers, 'Changing layers does not reframe search results');
  await toggle.click();
  await input.fill('Turd');
  assert.ok(await page.getByRole('option').count());
  await page.locator('#clear-search-panel').click();
  assert.equal(await input.inputValue(), '');
  assert.equal(await page.getByRole('option').count(), 0);
  assert.equal(await panel.isVisible(), false);
  assert.equal(await page.locator('#clear-search').isVisible(), false);
  assert.equal(await count.innerText(), '5 records shown', 'Clearing search preserves layer choices');
  assert.deepEqual(await camera(), beforeLayers, 'Clearing a search preserves the view');
  await input.press('Escape');
  await setLayer(page, 'Types', true);
  assert.equal(await count.innerText(), '7 records shown');
}

async function production(page, mobile) {
  const data = productionData();
  assert.equal(data.mode, 'production');
  const allBirds = Object.keys(data.birds.groups);
  const defaultCount = allBirds.reduce((n, id) => n + data.birds.groups[id].mapped, 0);
  const count = comparisonLayers.reduce((n, id) => n + data.birds.groups[id].mapped, 0);
  await assertBirdDefaults(page, allBirds);
  assert.equal(await page.locator('#map-count').textContent(), defaultCount.toLocaleString('en-US') + ' records shown');
  assert.equal(await page.locator('#demo-label').isVisible(), false);
  const checkControlsFit = async () => {
    await checkCollectionRows(page);
    if (classic(page)) return checkLayerRow(page);
    await page.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect();
      const map = box('#atlas'), footer = box('.map-footer'), tools = box('.map-tools'), dock = box('.map-dock');
      const bottom = map.bottom - box('#timeline').height, canvas = box('#map');
      if (map.top !== 0 || map.bottom !== footer.top || tools.bottom > bottom || tools.left > 25 ||
          Math.abs(canvas.top + canvas.bottom - map.top - bottom) > 1 || canvas.height !== map.height ||
          dock.left < 0 || dock.right > map.right || dock.bottom > map.height * 0.32 ||
          document.documentElement.scrollWidth > innerWidth) throw Error('Map control bounds at width ' + innerWidth);
    });
  };
  await checkControlsFit();
  if (mobile) {
    const viewport = page.viewportSize();
    for (const width of [320, 375, 520]) {
      await page.setViewportSize({ ...viewport, width });
      await checkControlsFit();
    }
    await page.setViewportSize(viewport);
    await settle(page);
  }
  assert.equal(await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    return map.getProjection().type;
  }), 'globe');
  await page.screenshot({ path: path.join(qa, mobile ? 'production-phone.png' : 'production-desktop.png') });
  await checkBirdHistogram(page, mobile);
  if (!classic(page)) await checkFloatingControls(page, mobile, data);
  await selectComparisonLayers(page);
  await checkGlobeZoomLimit(page, mobile);
  await page.getByRole('button', { name: 'Map guide', exact: true }).click();
  const guide = page.getByRole('dialog', { name: 'Map guide' });
  assert.equal(await guide.isVisible(), true);
  for (const name of ['Search', 'Read the map', 'Share', 'Keyboard shortcuts']) {
    assert.equal(await guide.getByRole('heading', { name, exact: true }).isVisible(), true);
  }
  const examples = guide.locator('details').filter({ hasText: 'Search examples by collection' });
  const exampleToggle = examples.locator('summary');
  assert.equal(await examples.evaluate(element => element.open), false);
  await exampleToggle.click();
  assert.equal(await examples.evaluate(element => element.open), true);
  assert.deepEqual(await examples.locator('dt').allTextContents(),
    await page.locator('.collection-chip').allTextContents());
  assert.match(await examples.innerText(), /Orellan.*Skidmore Coal/s);
  assert.ok(await guide.evaluate(element => element.scrollWidth <= element.clientWidth));
  await exampleToggle.click();
  const contact = page.getByRole('dialog').locator('bird-contact a');
  const source = page.getByRole('link', { name: 'Source Code on GitHub', exact: true });
  assert.equal(await contact.isVisible(), !classic(page));
  assert.equal(await source.isVisible(), !classic(page));
  if (!classic(page)) {
    assert.match(await contact.innerText(), /^[^@\s]+@[^@\s]+\.[^@\s]+$/);
    assert.equal(await source.getAttribute('href'), 'https://github.com/erl67/museum-atlas');
    assert.ok(await page.getByRole('dialog').getByRole('link', { name: 'Bird Projects Home' }).isVisible());
  }
  await page.getByRole('button', { name: 'Close map guide' }).click();
  await checkProductionSearch(page, mobile, data);
  await checkCommonNameSearch(page, mobile);
  const record = data.layers.eggs.records.find(r => r.id === 'E1234');
  if (record) {
    await clickPoint(page, record.point, mobile);
    const chooser = page.getByRole('button', { name: /^Eggs\b.*\bE1234$/ });
    if (await chooser.count()) await chooser.click();
    assert.equal(await title(page), 'E1234');
    assert.equal(await link(page, 'View egg slip').getAttribute('href'), '../egg-reader/?e=E1234');
    assert.equal(new URL(await link(page, 'Search Wikipedia').getAttribute('href')).searchParams.get('search'), 'Tityra inquisitor');
    const close = page.getByRole('button', { name: 'Close record panel' });
    await close.click();
    if (await chooser.count()) await close.click();
  }
  await openLayers(page);
  assert.equal(await layer(page, 'Taxidermy').isChecked(), true);
  await setLayer(page, 'Taxidermy', false);
  const mounts = data.layers.taxidermy.records.filter(record => record.point);
  assert.equal(await page.locator('#map-count').textContent(), (count - mounts.length).toLocaleString('en-US') + ' records shown');
  await setLayer(page, 'Taxidermy', true);
  const mount = mounts.find(r => r.id === 'P46024');
  await clickPoint(page, mount.point, mobile);
  const chooser = page.getByRole('button', { name: /^Taxidermy\b.*\bP46024$/ });
  if (await chooser.count()) await chooser.click();
  assert.equal(await title(page), 'P46024');
  const panel = page.locator('#details');
  assert.match(await panel.innerText(), /Collector\s+Bermejo, J\. S\.\s+Collection date\s+30 July 1913/);
  assert.match(await panel.innerText(), /Preparator\s+Gustav Adolphus Link, Jr\./);
  assert.match(await panel.innerText(), /Approximate position · Locality\/town approximation/);
  assert.equal(await link(page, 'View egg slip').count(), 0);
  await page.screenshot({ path: path.join(qa, mobile ? 'taxidermy-phone.png' : 'taxidermy-desktop.png') });
  await setLayer(page, 'Taxidermy', false);
  assert.equal(await panel.isVisible(), false);
  await setLayer(page, 'Taxidermy', true);

  const types = layer(page, 'Types');
  assert.equal(await types.locator('..').locator('.layer-count').textContent(), data.birds.groups.types.count.toLocaleString('en-US'));
  const approximateType = data.layers.types.records.find(record => record.id === 'P143356');
  await clickPoint(page, approximateType.point, mobile, 11);
  const typeChoice = panel.getByRole('button', { name: /^Types\b.*\bP143356$/ });
  if (await typeChoice.count()) await typeChoice.click();
  assert.equal(await title(page), 'P143356');
  assert.match(await panel.innerText(), /Original locality\s+Cedral/);
  assert.match(await panel.innerText(), /County\s+Cozumel/);
  assert.match(await panel.innerText(), /Approximate position · County approximation/);
  await page.screenshot({ path: path.join(qa, mobile ? 'types-phone.png' : 'types-desktop.png') });
  const close = page.getByRole('button', { name: 'Close record panel' });
  await close.click();
  if (await typeChoice.count()) await close.click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  if (!mobile) {
    const rings = [];
    for (const [id, count] of [['E2460', 2], ['E4968', 6]]) {
      const { point } = data.layers.eggs.records.find(record => record.id === id);
      await clickPoint(page, point);
      assert.equal(await title(page), 'Shared location (' + count + ')');
      rings.push(await page.evaluate(async point => {
        const map = await (await import(document.querySelector('script[type=module]').src)).ready;
        const hits = map.queryRenderedFeatures(map.project(point), { layers: ['specimens'] });
        const marker = hits.find(hit => hit.properties.key === point.join(','));
        const { data, width, height } = map.getImage(marker.properties.icon).data;
        let thickness = 0;
        for (let x = width / 2 + 11; x < width; x++) {
          const start = (width * (height / 2) + x) * 4;
          if (data[start] === 174 && data[start + 1] === 85 && data[start + 2] === 54) thickness++;
        }
        return thickness;
      }, point));
      await page.getByRole('button', { name: 'Close record panel' }).click();
    }
    assert.ok(rings[0] > 0 && rings[1] >= 2 * rings[0], 'Six visible records have a clearly thicker ring than two');

    const amazon = mounts.find(record => record.id === 'P73737').point;
    const amazonMarkerSize = () => page.evaluate(async point => {
      const map = await (await import(document.querySelector('script[type=module]').src)).ready;
      const hits = map.queryRenderedFeatures(map.project(point), { layers: ['specimens'] });
      return hits.find(hit => hit.properties.key === point.join(',')).layer.layout['icon-size'];
    }, amazon);
    await clickPoint(page, amazon, mobile, 6);
    const atAmazon = comparisonLayers.reduce((n, id) => n +
      data.layers[id].records.filter(record => record.point?.toString() === amazon.toString()).length, 0);
    assert.equal(await title(page), 'Shared location (' + atAmazon + ')');
    const sharedSize = await amazonMarkerSize();
    await page.getByRole('button', { name: 'Close record panel' }).click();
    await page.screenshot({ path: path.join(qa, 'amazon-shared-marker.png') });
    await setLayer(page, 'Types', false);
    await settle(page);
    const withoutTypes = await amazonMarkerSize();
    // The current catalogue has 17 records here, two with Types disabled.
    // Check the interpolated size between the 12- and 24-record stops.
    const ratio = 1.55 + (atAmazon - 12) * (1.9 - 1.55) / (24 - 12);
    assert.ok(atAmazon >= 12 && atAmazon <= 24 && Math.abs(sharedSize / withoutTypes - ratio) < .001,
      'Marker size follows the mapped record count at the shared Amazon locality');
    await setLayer(page, 'Types', true);

    const islandRecord = data.layers.types.records.find(r => r.id === 'P22963');
    const land = await page.evaluate(async point => {
      const map = await (await import(document.querySelector('script[type=module]').src)).ready;
      map.jumpTo({ center: point, zoom: 12 });
      const idle = map.once('idle');
      map.triggerRepaint();
      await idle;
      return map.queryRenderedFeatures(map.project(point), { layers: ['detailed-land', 'minor-islands'] }).length;
    }, islandRecord.point);
    assert.ok(land > 0, 'The San Benito Islands render under the catalogue position');
    await page.screenshot({ path: path.join(qa, 'san-benito-islands.png') });

    const layers = await page.evaluate(async () => {
      const map = await (await import(document.querySelector('script[type=module]').src)).ready;
      map.jumpTo({ center: [-78.9, 42.95], zoom: 7.5 });
      const idle = map.once('idle');
      map.triggerRepaint();
      await idle;
      return map.queryRenderedFeatures({ layers: ['city-names', 'detailed-lakes', 'detailed-rivers'] })
        .map(feature => feature.layer.id);
    });
    for (const name of ['city-names', 'detailed-lakes', 'detailed-rivers']) {
      assert.ok(layers.includes(name), 'Expected ' + name + ' in the Great Lakes view');
    }
    await page.screenshot({ path: path.join(qa, 'great-lakes.png') });
  }

  const texas = data.layers.eggs.records.find(record => record.id === 'E42');
  const antarctica = data.layers.taxidermy.records.find(record => record.id === 'P153184');
  await checkLayerLinks(page, mounts.length + data.birds.groups.eggs.mapped, mounts.length, allBirds, defaultCount);
  await selectComparisonLayers(page);
  const plover = data.layers.eggs.records.find(record => record.id === 'E3251');
  await checkSharedNames(page, mobile, plover.point);
  await checkSharing(page, mobile, texas, antarctica);
}

async function checkLayerLinks(page, eggsAndMounts, mounts, allBirds, total) {
  const atlasUrl = page.url();
  const url = new URL(atlasUrl);
  url.searchParams.set('layer', 'taxidermy');
  assert.equal((await page.goto(url.href)).status(), 200);
  await settle(page);
  assert.deepEqual(await enabledLayers(page), ['taxidermy']);
  assert.equal(await page.locator('#map-count').innerText(), mounts.toLocaleString('en-US') + ' records shown');
  assert.equal(await page.locator('#details').isVisible(), false);
  await setLayer(page, 'Eggs', true);
  assert.equal(await page.locator('#map-count').innerText(), eggsAndMounts.toLocaleString('en-US') + ' records shown');
  assert.equal((await page.reload()).status(), 200);
  await settle(page);
  assert.deepEqual(await enabledLayers(page), ['taxidermy']);

  url.searchParams.set('layer', 'unknown');
  assert.equal((await page.goto(url.href)).status(), 200);
  await settle(page);
  await assertBirdDefaults(page, allBirds);
  assert.equal(await page.locator('#map-count').innerText(), total.toLocaleString('en-US') + ' records shown');

  await page.goto(atlasUrl);
  await settle(page);
}

async function checkSharedNames(page, mobile, point) {
  await clickPoint(page, point, mobile);
  const panel = page.locator('#details');
  const row = panel.getByRole('button', { name: 'Eggs Charadrius melodus E3251', exact: true });
  assert.equal(await row.evaluate(row => {
    const layer = getComputedStyle(row.querySelector('.chooser-layer'));
    const name = getComputedStyle(row.querySelector('i'));
    return name.fontFamily === layer.fontFamily && name.fontStyle === 'normal' &&
      parseFloat(name.fontSize) < parseFloat(layer.fontSize) && Number(name.fontWeight) < Number(layer.fontWeight);
  }), true, 'Scientific names use smaller, lighter type than the collection label');
  if (!mobile) await checkDesktopPanelHeight(panel);
  const checkRows = async () => assert.equal(await panel.locator('.chooser-item').evaluateAll(rows => {
    return rows.length > 1 && rows.every(row => {
      const layer = row.querySelector('.chooser-layer').getBoundingClientRect();
      const number = row.querySelector('strong');
      const numberBox = number.getBoundingClientRect();
      const name = row.querySelector('i')?.getBoundingClientRect();
      const numberText = document.createRange();
      numberText.selectNodeContents(number);
      return numberText.getClientRects().length === 1 && layer.right <= numberBox.left &&
        numberBox.right <= row.getBoundingClientRect().right &&
        (!name || name.top >= Math.max(layer.bottom, numberBox.bottom));
    });
  }), true, 'Scientific names sit below the collection and unbroken catalogue number');
  await checkRows();
  if (mobile) {
    const viewport = page.viewportSize();
    await page.setViewportSize({ ...viewport, width: 320 });
    await checkRows();
    await page.setViewportSize(viewport);
  }
  await panel.screenshot({ path: path.join(qa, mobile ? 'shared-location-phone.png' : 'shared-location-desktop.png') });
  await row.click();
  assert.equal(await title(page), 'E3251');
  assert.equal(await panel.locator('#detail-title').evaluate(heading => getComputedStyle(heading).fontSize), '22px');
  const close = panel.getByRole('button', { name: 'Close record panel' });
  await close.click();
  assert.equal(await row.isVisible(), true);
  await close.click();
  assert.equal(await panel.isVisible(), false);
}

async function checkSharedMapView(page, url) {
  await page.goto(url + '?layer=skins');
  await settle(page);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    map.jumpTo({ center: [-155.55, 19.62], zoom: 7.25 });
  });
  const input = page.getByRole('combobox');
  const henry = page.getByRole('option', { name: 'Palmer, Henry Charles', exact: true });
  const sc = page.getByRole('option', { name: /^Palmer, S\.\s*C\.$/ });
  const share = page.getByRole('group', { name: 'Map controls' }).getByRole('button', { name: 'Share map view' });
  async function reopen() {
    const before = await mapView(page);
    const count = await page.locator('#map-count').innerText();
    await share.click();
    await page.getByText('Map view link copied', { exact: true }).waitFor({ state: 'attached' });
    const href = await page.evaluate(() => navigator.clipboard.readText());
    await page.goto('about:blank');
    await page.goto(href);
    await settle(page);
    assert.deepEqual(await enabledLayers(page), ['skins']);
    assert.equal(await page.locator('#map-count').innerText(), count);
    const restored = await mapView(page);
    before.center.forEach((coordinate, i) => assert.ok(Math.abs(coordinate - restored.center[i]) < 1e-7));
    assert.ok(Math.abs(before.zoom - restored.zoom) < 1e-7);
    assert.equal(await input.inputValue(), 'Palmer');
  }
  await input.fill('Palmer');
  await henry.click();
  await sc.click();
  await reopen();
  assert.equal(await henry.getAttribute('aria-selected'), 'true');
  assert.equal(await sc.getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#details').isVisible(), false);

  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const results = await title(page);
  assert.match(results, /^Search results/);
  await input.click();
  await sc.click();
  await reopen();
  assert.equal(await title(page), results);
  assert.equal(await henry.getAttribute('aria-selected'), 'true');
  assert.equal(await sc.getAttribute('aria-selected'), 'false');
  assert.equal(await page.locator('#active-term').innerText(), 'Palmer, Henry Charles · Palmer, S. C.');
}

async function checkSharing(page, mobile, record, antarctica) {
  const atlasUrl = page.url();
  const center = page.getByRole('button', { name: 'Center map on record', exact: true });
  const share = page.getByRole('button', { name: 'Share record', exact: true });
  const maps = page.getByRole('link', { name: 'Open in Google Maps', exact: true });
  await clickPoint(page, record.point, mobile);
  assert.equal(await center.count(), 0, 'The location chooser has no record center button');
  assert.equal(await share.count(), 0, 'The shared-location chooser has no share button');
  assert.equal(await maps.count(), 0, 'The shared-location chooser has no Google Maps link');
  await page.getByRole('button', { name: /^Eggs\b.*\bE42$/ }).click();
  assert.equal(await share.getAttribute('title'), 'Share record');
  const [longitude, latitude] = record.point;
  const coordinates = `${latitude},${longitude}`;
  assert.equal(await maps.getAttribute('href'),
    `https://www.google.com/maps/place/${coordinates}/@${coordinates},500m/data=!3m1!1e3`);
  assert.equal(await share.evaluate(async button => {
    const controls = [...button.parentElement.querySelectorAll(':scope > a, :scope > button')];
    const titles = controls.map(control => control.title);
    if (titles.join('|') !== 'Search Wikipedia|Open in Google Maps|Center map on record|Share record') return false;
    await Promise.all(controls.slice(0, 2).map(control => control.querySelector('img').decode()));
    const bounds = controls.map(control => control.getBoundingClientRect());
    const gap = bounds[1].left - bounds[0].right;
    return gap >= 0 && bounds.every((item, i) => item.width === bounds[0].width &&
      Math.abs(item.top - bounds[0].top) < 1 && (i === 0 || Math.abs(item.left - bounds[i - 1].right - gap) < 1));
  }), true, 'The four record actions appear in order with equal size and spacing');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await share.click();
  const copied = page.getByText('Record link copied', { exact: true });
  await copied.waitFor({ state: 'attached' });
  const sharedUrl = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  const expected = new URL(atlasUrl);
  expected.searchParams.set('layer', 'eggs');
  expected.searchParams.set('record', record.id);
  assert.equal(sharedUrl.origin + sharedUrl.pathname, expected.origin + expected.pathname);
  assert.deepEqual(Object.fromEntries(sharedUrl.searchParams), Object.fromEntries(expected.searchParams));
  assert.equal((await page.goto(sharedUrl.href)).status(), 200);
  await settle(page);
  assert.equal(await title(page), record.id);
  assert.deepEqual(await enabledLayers(page), ['eggs']);
  const markerCounts = () => page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const catalogue = await map.getSource('catalogue').getData();
    return catalogue.features.map(feature => feature.properties.count);
  });
  assert.deepEqual(await markerCounts(), [1], 'A shared link shows just the linked record');
  if (mobile && !classic(page)) {
    const viewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 568 });
    await page.reload();
    await settle(page);
    assert.equal(await page.evaluate(async point => {
      const map = await (await import(document.querySelector('script[type=module]').src)).ready;
      const { x, y } = map.project(point);
      const { left, top } = map.getCanvas().getBoundingClientRect();
      return [y - 11, y, y + 11].every(py => document.elementFromPoint(left + x, top + py) === map.getCanvas());
    }, record.point), true, 'The shared pin is exposed between the search card and record panel');
    await page.setViewportSize(viewport);
    await page.reload();
    await settle(page);
  }
  const readView = () => page.evaluate(async point => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const canvas = map.getCanvas().getBoundingClientRect();
    const card = document.getElementById('details').getBoundingClientRect();
    const pixel = map.project(point);
    const x = canvas.left + pixel.x;
    const y = canvas.top + pixel.y;
    return {
      zoom: map.getZoom(),
      visibleFraction: 1 - document.getElementById('timeline').offsetHeight / canvas.height,
      pin: document.elementFromPoint(x, y) === map.getCanvas() &&
        (x < card.left || x > card.right || y < card.top || y > card.bottom),
    };
  }, record.point);
  const inView = await readView();
  // Fitting the same region into a shorter map reduces zoom logarithmically.
  assert.ok(inView.pin && inView.zoom >= 3.5 + Math.log2(inView.visibleFraction) && inView.zoom < 7, JSON.stringify(inView));
  await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    map.jumpTo({ center: [-78, 40], zoom: 8 });
  });
  assert.equal((await readView()).pin, false, 'Panning away moves the selected pin out of view');
  await center.click();
  await settle(page);
  const recentered = await readView();
  assert.equal(recentered.pin, true, 'Centering shows the pin beside the open card');
  const magnification = 2 ** (recentered.zoom - inView.zoom);
  assert.ok(Math.abs(magnification - 2.375 / 2) < 0.01, 'Shared links open at twice the default record magnification');
  assert.equal(await title(page), record.id);
  await page.screenshot({ path: path.join(qa, mobile ? 'shared-texas-phone.png' : 'shared-texas-desktop.png') });
  await page.getByRole('button', { name: 'Show all selected records' }).click();
  await settle(page);
  assert.ok((await markerCounts()).length > 1, 'Clearing the record focus restores the selected layers');

  const polarUrl = new URL(atlasUrl);
  polarUrl.searchParams.set('layer', 'taxidermy');
  polarUrl.searchParams.set('record', antarctica.id);
  assert.equal((await page.goto(polarUrl.href)).status(), 200);
  await settle(page);
  assert.equal(await title(page), antarctica.id);
  const polarView = await page.evaluate(async coordinates => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const { x, y } = map.project(coordinates);
    const canvas = map.getCanvas().getBoundingClientRect();
    const card = document.getElementById('details').getBoundingClientRect();
    return {
      pinVisible: canvas.left + x < card.left || canvas.top + y < card.top,
      kmAcross80px: map.unproject([x - 40, y]).distanceTo(map.unproject([x + 40, y])) / 1000,
    };
  }, antarctica.point);
  assert.ok(polarView.pinVisible && polarView.kmAcross80px > 50 && polarView.kmAcross80px < 500, JSON.stringify(polarView));
  const beforeClose = await mapView(page);
  await page.getByRole('button', { name: 'Close record panel' }).click();
  assert.equal(await title(page), 'Search results (1)');
  await page.locator('#details .clear-results').click();
  assert.equal(await page.locator('#details').isVisible(), false);
  assert.deepEqual(await page.evaluate(async () => (await (await import(document.querySelector('script[type=module]').src)).ready).getPadding()),
    { top: 0, bottom: 0, left: 0, right: 0 });
  if (!classic(page)) assert.deepEqual(await mapView(page), beforeClose, 'Closing a shared record keeps the centered view');

  sharedUrl.searchParams.set('record', 'missing');
  assert.equal((await page.goto(sharedUrl.href)).status(), 200);
  await settle(page);
  assert.equal(await page.locator('#details').isVisible(), false);
  assert.match(await page.locator('#notice').innerText(), /This shared record is unavailable/);
}

async function fixtures(page, mobile) {
  assert.equal(await page.locator('#demo-label').isVisible(), true);
  await openLayers(page);
  assert.deepEqual(await page.locator('.layer').getByRole('checkbox').evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label'))),
    ['Eggs', 'Skins', 'Taxidermy', 'Types']);
  await assertBirdDefaults(page, ['eggs', 'skins', 'taxidermy', 'types']);
  await checkHerps(page);
  await checkMammalFixtures(page);
  const shared = [-79.948, 40.445];
  await checkFixtureSearch(page, shared, mobile);
  const sharedIcon = () => page.evaluate(async point => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const markers = map.queryRenderedFeatures(map.project(point), { layers: ['specimens'] });
    return markers.find(marker => marker.properties.key === point.join(','))?.properties.icon;
  }, shared);
  await clickPoint(page, shared, mobile);
  assert.equal(await sharedIcon(), 'eggs-types-shared-2');
  const colors = await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const { data, width, height } = map.getImage('eggs-types-shared-2').data;
    return [width / 2 - 5, width / 2 + 5].map(x => {
      const offset = (width * (height / 2) + x) * 4;
      return Array.from(data.slice(offset, offset + 4));
    });
  });
  assert.deepEqual(colors, [[174, 85, 54, 255], [35, 102, 83, 255]]);
  assert.equal(await title(page), 'Shared location (2)');
  const panel = page.locator('#details');
  await clickPoint(page, [-79.949, 40.445], mobile, null);
  assert.equal(await title(page), 'Shared location (2)', 'An empty map click keeps the shared location open');
  const chooserTitle = panel.getByRole('heading', { name: 'Shared location (2)', exact: true });
  const titleSize = await chooserTitle.evaluate(title => parseFloat(getComputedStyle(title).fontSize));
  const rowSize = await panel.locator('.chooser-item').first().evaluate(row => parseFloat(getComputedStyle(row).fontSize));
  assert.ok(titleSize < rowSize, 'The shared title is smaller than the chooser rows');
  await panel.getByRole('button', { name: 'Eggs Turdus migratorius E1234', exact: true }).click();
  assert.equal(await title(page), 'E1234');
  assert.equal(await link(page, 'View egg slip').getAttribute('href'), '../egg-reader/?e=E1234');
  assert.equal(await link(page, 'Collection database').getAttribute('href'), 'https://example.org/collection/E1234');
  assert.equal(new URL(await link(page, 'Search Wikipedia').getAttribute('href')).searchParams.get('search'), 'Turdus migratorius');
  await panel.getByRole('button', { name: 'Close record panel' }).click();
  assert.equal(await title(page), 'Shared location (2)', 'A shared marker’s list reopens without an active search');
  assert.equal(await panel.locator('.chooser-item').count(), 2);
  await panel.getByRole('button', { name: 'Types Buteo jamaicensis E1234', exact: true }).click();
  assert.equal(await link(page, 'Wikipedia article').getAttribute('href'), 'https://en.wikipedia.org/wiki/Red-tailed_hawk');
  assert.equal(await link(page, 'View egg slip').count(), 0);
  assert.equal(await link(page, 'Search Wikipedia').count(), 0);
  await setLayer(page, 'Types', false);
  assert.equal(await panel.isVisible(), false);
  await clickPoint(page, shared, mobile);
  assert.equal(await sharedIcon(), 'eggs');
  assert.equal(await title(page), 'E1234');
  assert.equal(await link(page, 'View egg slip').count(), 1);
  await setLayer(page, 'Eggs', false);
  await clickPoint(page, shared, mobile);
  assert.equal(await sharedIcon(), undefined);
  assert.equal(await panel.isVisible(), false);
  await setLayer(page, 'Types', true);
  await clickPoint(page, shared, mobile);
  assert.equal(await sharedIcon(), 'types');
  assert.equal(await link(page, 'View egg slip').count(), 0);
  assert.equal(await link(page, 'Wikipedia article').count(), 1);
  await setLayer(page, 'Eggs', true);
  await settle(page);
  assert.equal(await sharedIcon(), 'eggs-types-shared-2');
  await panel.getByRole('button', { name: 'Close record panel' }).click();
  await setLayer(page, 'Types', false);
  await clickPoint(page, [-79.952, 40.446], mobile);
  assert.equal(await title(page), 'E0007-A');
  assert.match(await panel.innerText(), /Pittsburgh east bank/);
  assert.match(await panel.innerText(), /Approximate position · Locality\/town approximation/);
  assert.deepEqual(await panel.locator('dt').allTextContents(), ['Name', 'Original locality']);
  await page.screenshot({ path: path.join(qa, mobile ? 'detail-phone.png' : 'detail-desktop.png') });
  await panel.getByRole('button', { name: 'Close record panel' }).click();
  await clickPoint(page, [-80.8431, 35.2271], mobile);
  assert.equal(await panel.isVisible(), false, 'Fluids records are hidden even when present in the snapshot');
  await clickPoint(page, [-0.1276, 51.5072], mobile);
  assert.equal(await title(page), 'S0001');
  await panel.getByRole('button', { name: 'Close record panel' }).click();
  if (!mobile) {
    await page.locator('#map canvas').focus();
    await page.keyboard.press('Enter');
    assert.equal(await title(page), 'S0001');
    await page.keyboard.press('Escape');
    assert.equal(await panel.isVisible(), false);
  }
  const scale = page.locator('#map-scale');
  const beforeZoom = await scale.boundingBox();
  const beforeLabel = await scale.innerText();
  assert.ok(beforeZoom?.width > 0);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await settle(page);
  assert.equal((await scale.boundingBox())?.width, beforeZoom.width);
  assert.notEqual(await scale.innerText(), beforeLabel);
  assert.equal(await scale.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await settle(page);
  assert.equal((await scale.boundingBox())?.width, beforeZoom.width);
  assert.equal(await scale.innerText(), beforeLabel);
  await page.getByRole('button', { name: 'Reset world view', exact: true }).click();
  await clickPoint(page, shared, mobile, null);
  // The two Pittsburgh fixture markers nearly overlap at the world zoom.
  assert.match(await title(page), /^(E1234|E0007-A)$/);
  await panel.getByRole('button', { name: 'Close record panel' }).click();
  if (!mobile) {
    await page.evaluate(async () => {
      const map = await (await import(document.querySelector('script[type=module]').src)).ready;
      map.jumpTo({ center: [179.8724, -51.5072], zoom: 1.5 });
    });
    await clickPoint(page, [-0.1276, 51.5072], mobile, null);
    assert.equal(await panel.isVisible(), false, 'A far-side record cannot be opened through the globe');
  }
  for (const name of ['Eggs', 'Skins', 'Taxidermy']) await setLayer(page, name, false);
  assert.match(await page.locator('#notice').innerText(), /select a layer/i);
  assert.equal(await page.locator('#map-count').innerText(), '0 records shown');
  await clickPoint(page, [-0.1276, 51.5072], mobile);
  assert.equal(await panel.isVisible(), false);
}

async function checkUnmappedResults(page) {
  const panel = page.locator('#details'), count = page.locator('#map-count');
  const back = panel.getByRole('button', { name: 'Back to search results' });
  const mapFilter = () => page.locator('#map canvas').evaluate(canvas => getComputedStyle(canvas).filter);
  const markerCounts = () => page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const { features } = await map.getSource('catalogue').getData();
    return features.map(f => [f.geometry.coordinates, f.properties.count]);
  });
  const center = panel.getByRole('button', { name: 'Center map on record' });
  async function checkCard(id) {
    assert.equal(await title(page), id);
    assert.equal(await panel.getByText('No coordinates available for this record.').isVisible(), true);
    assert.equal(await center.count(), 0);
    assert.equal(await panel.getByRole('link', { name: 'Open in Google Maps' }).count(), 0);
    assert.equal(await panel.getByRole('button', { name: 'Share record' }).isVisible(), true);
    assert.notEqual(await mapFilter(), 'none');
    assert.equal(await page.evaluate(async () => {
      const map = await (await import(document.querySelector('script[type=module]').src)).ready;
      return map.getFilter('selection').at(-1);
    }), '');
  }
  assert.equal(await count.innerText(), '3 matches · 2 mapped');
  assert.deepEqual(await markerCounts(), [[[-79.952, 40.446], 2]]);
  const view = await mapView(page);
  await panel.getByRole('button', { name: /00456.*No map location/ }).click();
  await checkCard('00456');
  assert.deepEqual(await mapView(page), view);
  await back.click();
  assert.equal(await mapFilter(), 'none');
  await panel.getByRole('button', { name: /00123/ }).click();
  assert.equal(await center.isVisible(), true);
  const before = await mapView(page);
  await enterSearch(page, 'River Survey');
  assert.equal(await count.innerText(), '2 matches · 0 mapped');
  assert.deepEqual(await markerCounts(), []);
  await panel.getByRole('button', { name: /E-UNRESOLVED.*No map location/ }).click();
  await checkCard('E-UNRESOLVED');
  assert.equal(await link(page, 'View egg slip').isVisible(), true);
  assert.deepEqual(await mapView(page), before);
  await back.click();
  await enterSearch(page, 'Herp 00456');
  await checkCard('00456');
  assert.equal(await count.innerText(), '1 match · 0 mapped');
  assert.equal(await link(page, 'GBIF occurrence').getAttribute('href'), 'https://www.gbif.org/occurrence/1003');
  await panel.getByRole('button', { name: 'Close record panel' }).click();
  assert.equal(await mapFilter(), 'none');
  await count.getByRole('button', { name: 'Show matched record' }).click();
  await checkCard('00456');
  assert.deepEqual(await mapView(page), before);
}

async function checkHerps(page) {
  const url = page.url();
  const chip = page.getByRole('button', { name: 'Herps', exact: true });
  const menu = page.getByRole('group', { name: 'Herps collection layers' });
  const initial = await page.locator('#map-count').innerText();
  const files = () => page.evaluate(() => performance.getEntriesByType('resource').filter(r => r.name.includes('/data/herps/')).length);
  const sharedMarker = () => page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const source = await map.getSource('catalogue').getData();
    const { icon } = source.features.find(f => f.properties.key === '-79.952,40.446').properties;
    const { data } = map.getImage(icon).data;
    const colors = new Set();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 255) colors.add(`rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`);
    }
    return { icon, colors: [...colors] };
  });
  assert.equal(await files(), 0);
  await chip.press('ArrowDown');
  assert.equal(await page.locator('.collection-menu[data-collection="Herps"] input:checked').count(), 0);
  assert.equal(await files(), 0);
  assert.equal(await menu.evaluate(menu =>
    [...menu.querySelectorAll('.layer-count')].every(badge => badge.getBoundingClientRect().right <= menu.getBoundingClientRect().right)), true);
  const swatches = await menu.locator('.layer').evaluateAll(rows => Object.fromEntries(rows.map(row =>
    [row.querySelector('input').name, getComputedStyle(row.querySelector('.shape')).backgroundColor])));
  const alcohol = swatches['herps-alcohol'];
  const combined = swatches['herps-syntypes-paratypes'];
  const eggs = 'rgb(174, 85, 54)';
  assert.equal(alcohol, 'rgb(36, 89, 179)', 'Alcohol specimens keep the original blue');
  assert.equal(new Set(Object.values(swatches)).size, 12, 'Each Herps category has a distinct swatch');
  await layer(page, 'Syntypes/Paratypes').check();
  await page.waitForFunction(() => !document.querySelector('#notice').textContent.includes('Loading'));
  assert.equal(await files(), 2);
  let marker = await sharedMarker();
  assert.equal(marker.icon, 'herps-syntypes-paratypes-eggs-shared-2');
  assert.ok([combined, eggs].every(color => marker.colors.includes(color)), 'Split marker matches the type and egg swatches');
  await menu.getByRole('button', { name: 'Select all', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('#notice').textContent.includes('Loading'));
  marker = await sharedMarker();
  assert.ok([swatches['herps-types'], combined, eggs].every(color => marker.colors.includes(color)), 'Mixed marker shows both Herps type layers and Eggs');
  await chip.press('Escape');
  await enterSearch(page, 'Herp 00123');
  marker = await sharedMarker();
  assert.equal(marker.icon, 'herps-syntypes-paratypes');
  assert.ok(marker.colors.includes(combined), 'Single specimen marker matches the combined swatch');
  assert.equal(await title(page), '00123');
  assert.match(await page.locator('#details').innerText(), /Painted Turtle/);
  assert.match(await page.locator('#details').innerText(), /shell;fluid parts/);
  assert.match(await page.locator('#details').innerText(), /Type status\s+Paratype/);
  assert.match(await page.locator('#details').innerText(), /Georeference remarks\s+Coordinate uncertainty ~30 meters/);
  assert.equal(await page.locator('#details dt').getByText('Coordinate uncertainty (m)', { exact: true }).count(), 0);
  assert.equal(await link(page, 'GBIF occurrence').getAttribute('href'), 'https://www.gbif.org/occurrence/1001');
  assert.match(await link(page, 'Search Wikipedia').getAttribute('href'), /Chrysemys\+picta/);
  await page.locator('#search-toggle').click();
  const term = page.getByRole('combobox');
  await term.fill('Emyd');
  await page.getByRole('option', { name: 'Family: Emydidae', exact: true }).click();
  await term.press('Enter');
  assert.equal(await page.locator('#map-count').innerText(), '3 matches · 2 mapped');
  await page.locator('#search-toggle').click();
  await term.fill('Turdid');
  await page.getByRole('option', { name: 'Family: Turdidae', exact: true }).click();
  await term.press('Enter');
  assert.equal(await page.locator('#map-count').innerText(), '7 matches · 5 mapped', 'Families can span Birds and Herps');
  await enterSearch(page, 'Genus: Chrysemys');
  assert.equal(await title(page), 'Search results (3)');
  marker = await sharedMarker();
  assert.ok([swatches['herps-types'], combined].every(color => marker.colors.includes(color)), 'Shared Herps marker shows both type layers');
  await checkUnmappedResults(page);
  await chip.press('ArrowDown');
  await page.getByRole('button', { name: 'Deselect all', exact: true }).click();
  await chip.press('Escape');
  assert.equal(await page.locator('#map-count').innerText(), '0 matches');
  await chip.press('ArrowDown');
  await menu.getByRole('checkbox', { name: 'Holotypes', exact: true }).check();
  await chip.press('Escape');
  await enterSearch(page, 'P007');
  assert.equal(await title(page), 'P007');
  assert.match(await page.locator('#details').innerText(), /Type status\s+Holotype/);
  const shared = new URL(url);
  shared.searchParams.set('layer', 'herps-shell');
  shared.searchParams.set('record', 'Herp00123');
  await page.goto(shared.href);
  await settle(page);
  assert.equal(await title(page), '00123');
  assert.equal(await files(), 2);
  shared.searchParams.set('layer', 'herps-dry');
  shared.searchParams.set('record', 'Herp00456');
  await page.goto(shared.href);
  await settle(page);
  assert.equal(await title(page), '00456');
  assert.equal(await page.locator('.unmapped-position').isVisible(), true);
  await chip.press('ArrowDown');
  await menu.getByRole('checkbox', { name: 'Syntypes/Paratypes' }).uncheck();
  assert.equal(await title(page), 'Search results (0)');
  assert.match(await page.locator('#details').innerText(), /Select a layer/);
  await page.goto(url);
  await settle(page);
  assert.equal(await page.locator('#map-count').innerText(), initial);
}

async function checkMammalFixtures(page) {
  const url = page.url();
  const chip = name => page.getByRole('button', { name, exact: true });
  const menu = page.getByRole('group', { name: 'Mammals collection layers' });
  const panel = page.locator('#details');
  const loaded = () => page.waitForFunction(() => !document.querySelector('#notice').textContent.includes('Loading'));
  await chip('Herps').press('ArrowDown');
  await layer(page, 'Syntypes/Paratypes').check();
  await loaded();
  await chip('Mammals').press('ArrowDown');
  await menu.getByRole('checkbox', { name: 'Types', exact: true }).check();
  await loaded();
  assert.deepEqual((await enabledLayers(page)).filter(id => id.startsWith('mammals-')), ['mammals-types']);
  await chip('Mammals').press('Escape');
  await enterSearch(page, '00-A.7');
  assert.equal(await title(page), '00-A.7');
  assert.match(await panel.innerText(), /Holotype/);
  assert.match(await panel.innerText(), /skeleton; frozen tissue/);
  assert.doesNotMatch(await panel.innerText(), /Rejected coordinates|Coordinate uncertainty/);
  await chip('Mammals').press('ArrowDown');
  await menu.getByRole('button', { name: 'Select all', exact: true }).click();
  await loaded();
  await chip('Mammals').press('Escape');
  await enterSearch(page, '00123');
  assert.equal(await title(page), 'Search results (2)');
  assert.match(await panel.innerText(), /Herps · Syntypes\/Paratypes/);
  const mammal = panel.getByRole('button', { name: /Mammals · Skins.*00123/ });
  assert.equal(await mammal.isVisible(), true);
  await settle(page);
  assert.deepEqual(await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const { features } = await map.getSource('catalogue').getData();
    return features.map(f => f.properties.icon);
  }), ['herps-syntypes-paratypes-mammals-skin-shared-2']);
  await mammal.click();
  assert.equal(await link(page, 'GBIF occurrence').getAttribute('href'), 'https://www.gbif.org/occurrence/2001');
  assert.match(await panel.innerText(), /Study skin, skull; tissue/);
  assert.match(await panel.innerText(), /Surveyed site\nCoordinate uncertainty ~1,235 meters/);
  for (const term of ['Dana Example', 'Fran Field', 'Demo Ground Squirrel', 'Spermophilus lateralis',
    'Callospermophilus lateralis', 'Family: Sciuridae', 'Genus: Callospermophilus']) {
    await enterSearch(page, term);
    assert.equal(await title(page), '00123', term);
  }
  await enterSearch(page, 'M-09/2');
  assert.equal(await title(page), 'M-09/2');
  assert.match(await panel.innerText(), /Marmosa\?/);
  assert.equal(new URL(await link(page, 'Search Wikipedia').getAttribute('href')).searchParams.get('search'), 'Marmosa');
  await page.goto(url);
  await settle(page);
}

async function checkProductionMammals(page, mobile) {
  const url = page.url();
  const chip = name => page.getByRole('button', { name, exact: true });
  const mammals = chip('Mammals');
  const menu = page.getByRole('group', { name: 'Mammals collection layers' });
  const panel = page.locator('#details');
  const count = page.locator('#map-count');
  const initial = await enabledLayers(page);
  const files = () => page.evaluate(() => performance.getEntriesByType('resource').filter(r => r.name.includes('/data/mammals/')).length);
  assert.equal(await files(), 0);
  assert.ok(initial.includes('skins') && initial.every(id => !id.startsWith('mammals-')));
  await mammals.press('ArrowDown');
  assert.equal(await menu.locator('input:checked').count(), 0);
  assert.equal(await mammals.locator('svg').count(), 1);
  assert.deepEqual(await menu.locator('.layer-count').allTextContents(), ['119,840', '0']);
  const layout = mobile ? 'phone' : 'desktop';
  assert.ok(await menu.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth));
  await page.screenshot({ path: path.join(qa, 'mammals-menu-' + layout + '.png') });
  await menu.getByRole('checkbox', { name: 'Types', exact: true }).check();
  assert.equal(await files(), 0);
  await menu.getByRole('button', { name: 'Deselect all' }).click();
  assert.deepEqual(await enabledLayers(page), initial);
  await chip('Birds').press('ArrowDown');
  await page.getByRole('group', { name: 'Birds collection layers' }).getByRole('button', { name: 'Deselect all' }).click();
  await mammals.press('ArrowDown');
  await menu.getByRole('button', { name: 'Select all', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('#map-count').textContent === '119,020 records shown');
  assert.deepEqual(await enabledLayers(page), ['mammals-other', 'mammals-types']);
  assert.ok(await files() > 0);
  const swatch = await menu.locator('input[name=mammals-other]').locator('..').locator('.shape')
    .evaluate(node => getComputedStyle(node).backgroundColor);
  await mammals.press('Escape');
  await setLayer(page, 'Eggs', true);
  await clickPoint(page, [-116.91142, 34.2439], mobile);
  assert.equal(await title(page), 'Shared location (2)');
  assert.ok(await panel.getByRole('button', { name: /Birds · Eggs.*E1839/ }).isVisible());
  await panel.getByRole('button', { name: /Mammals · Other.*83537/ }).click();
  assert.equal(await title(page), '83537');
  assert.match(await panel.innerText(), /Approximate position · Locality\/town approximation · GeoNames/);
  assert.match(await link(page, 'Open in Google Maps').getAttribute('href'), /34\.2439,-116\.91142/);
  const close = panel.getByRole('button', { name: 'Close record panel' });
  await close.click();
  assert.equal(await title(page), 'Shared location (2)');
  await close.click();
  await setLayer(page, 'Eggs', false);
  await chip('Birds').press('Escape');
  await enterSearch(page, '76609');
  assert.equal(await title(page), '76609');
  assert.match(await panel.innerText(), /Microtus pennsylvanicus drummondii/);
  assert.match(await panel.innerText(), /Meadow Vole/);
  assert.equal(await link(page, 'GBIF occurrence').getAttribute('href'), 'https://www.gbif.org/occurrence/6875074318');
  assert.match(await link(page, 'Open in Google Maps').getAttribute('href'), /61\.17,-128\.28/);
  assert.equal(await page.evaluate(async () => {
    const map = await (await import(document.querySelector('script[type=module]').src)).ready;
    const { data, width } = map.getImage('mammals-other').data;
    const i = (width * width / 2 + width / 2) * 4;
    return 'rgb(' + [...data.slice(i, i + 3)].join(', ') + ')';
  }), swatch);
  await settle(page);
  await page.screenshot({ path: path.join(qa, 'mammals-card-' + layout + '.png') });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  async function reopen(id) {
    await panel.getByRole('button', { name: 'Share record' }).click();
    await page.getByText('Record link copied', { exact: true }).waitFor({ state: 'attached' });
    const shared = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    assert.deepEqual(Object.fromEntries(shared.searchParams), { layer: 'mammals-other', record: id });
    await page.goto(shared.href);
    await settle(page);
    assert.equal(await title(page), id);
    assert.match(await panel.locator('.record-layer').innerText(), /MAMMALS/);
    assert.deepEqual(await enabledLayers(page), ['mammals-other']);
  }
  await reopen('76609');
  await enterSearch(page, '72');
  assert.equal(await title(page), '72');
  await reopen('72');
  assert.equal(await count.innerText(), '1 match · 0 mapped');
  assert.equal(await panel.locator('.unmapped-position').isVisible(), true);
  assert.equal(await link(page, 'Open in Google Maps').count(), 0);
  assert.equal(await link(page, 'GBIF occurrence').getAttribute('href'), 'https://www.gbif.org/occurrence/6875079903');
  await enterSearch(page, '2268');
  assert.equal(await title(page), '2268');
  assert.equal(new URL(await link(page, 'Search Wikipedia').getAttribute('href')).searchParams.get('search'), 'Marmosa');
  await page.locator('#search-toggle').click();
  const term = page.getByRole('combobox');
  await term.fill('Family: Cricetid');
  await page.getByRole('option', { name: 'Family: Cricetidae', exact: true }).waitFor();
  await term.press('ArrowDown');
  await term.press('Space');
  await term.press('Enter');
  assert.equal(await panel.locator('.chooser-item').count(), 250);
  await panel.getByRole('button', { name: /Show more/ }).click();
  assert.equal(await panel.locator('.chooser-item').count(), 500);
  await page.goto(url);
  await settle(page);
}

async function checkProductionBirds(page, url) {
  const shared = new URL(url);
  shared.searchParams.set('layer', 'fluids');
  shared.searchParams.set('record', 'A6840');
  await page.goto(shared.href);
  await settle(page);
  const panel = page.locator('#details');
  assert.equal(await title(page), 'A6840');
  assert.equal(await link(page, 'View ORNIS record').getAttribute('href'), '../ornis/?A6840');
  assert.match(await panel.innerText(), /Flatskin and fluid specimen in alcohol/);
  assert.match(await panel.innerText(), /Preparator\s+Stephen P\. Rogers/);
  assert.match(await panel.innerText(), /Sex \/ age\s+Male · Aged by plumage/);
  const other = panel.locator('.other-data');
  assert.equal(await other.getByRole('heading').innerText(), 'Other data');
  assert.match(await other.innerText(), /Related catalogued items: CM F436/);
  assert.match(await other.innerText(), /Field notes: How collected: shot/);
  assert.match(await other.innerText(), /Source date: 6\/27\/2005/);
  assert.doesNotMatch(await panel.innerText(), /Source:|Coordinate|Weight:|Soft parts color/i);
  await panel.screenshot({ path: path.join(qa, 'bird-fluid-card.png') });
  await enterSearch(page, 'A6840');
  assert.equal(await title(page), 'A6840');
  await page.goto(url);
  await settle(page);
  await enterSearch(page, 'E3230');
  assert.equal(await title(page), 'E3230');
  assert.equal(await link(page, 'View ORNIS record').getAttribute('href'), '../ornis/?E3230');
  assert.match(await panel.innerText(), /House Sparrow/);
  // E3230 now has coordinates. Use an unmapped egg for the location check.
  await enterSearch(page, 'E10213');
  assert.equal(await title(page), 'E10213');
  assert.equal(await panel.locator('.unmapped-position').isVisible(), true);
  await enterSearch(page, 'Monk Parakeet');
  await panel.getByRole('button', { name: /E10213.*No map location/ }).click();
  await page.screenshot({ path: path.join(qa, 'unmapped-egg-desktop.png') });

  await page.goto(new URL('?record=S17321', url).href);
  await settle(page);
  assert.equal(await title(page), 'S17321', 'A record link without a layer resolves against the default collections');
  assert.match(await panel.innerText(), /Merlin/);
  assert.deepEqual(await enabledLayers(page), ['misc']);
}

async function checkBirdLocalities(page, url) {
  const panel = page.locator('#details');
  await page.goto(new URL('?layer=skins&record=P135351', url).href);
  await settle(page);
  assert.equal(await title(page), 'P135351');
  const review = panel.locator('.position.locality-review');
  assert.match(await review.innerText(), /Existing map position confirmed[\s\S]*10 km displacement south of Tegucigalpa/);
  assert.equal(await review.getByText('Tegucigalpa, 10 km S', { exact: true }).count(), 1);
  assert.ok((await link(page, 'Open in Google Maps').getAttribute('href')).includes('/13.99142,-87.20681/'));
  await clickPoint(page, [-87.20681, 13.99142], false, 16);
  if (await title(page) !== 'P135351') await panel.getByRole('button', { name: /P135351$/ }).click();
  assert.equal(await title(page), 'P135351');

  await page.goto(new URL('?layer=skins', url).href);
  await settle(page);
  const nome = [-165.406314, 64.501089];
  const specimens = new Map([
    ['P34571', '64.501111,-165.406389'], ['P34572', '64.50111,-165.40639'], ['P34578', '64.501089,-165.406314'],
  ]);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await clickPoint(page, nome, false, 17);
  const choices = await panel.locator('.chooser-item strong').allTextContents();
  for (const [id, coords] of specimens) {
    assert.ok(choices.includes(id));
    await panel.getByRole('button', { name: new RegExp(id + '$') }).click();
    assert.equal(await title(page), id);
    assert.ok((await link(page, 'Open in Google Maps').getAttribute('href')).includes('/' + coords + '/'));
    if (id === 'P34572') assert.match(await panel.locator('.position').innerText(), /Coordinates corrected from Ornis\. Town estimate for Nome\./);
    await panel.getByRole('button', { name: 'Share record' }).click();
    await page.waitForFunction(id => navigator.clipboard.readText().then(u => new URL(u).searchParams.get('record') === id), id);
    const share = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    assert.equal(share.searchParams.get('layer'), 'skins');
    await panel.getByRole('button', { name: /View all .* records here/ }).click();
  }
  const chip = page.getByRole('button', { name: 'Herps', exact: true });
  await chip.press('ArrowDown');
  await page.getByRole('group', { name: 'Herps collection layers' }).getByRole('checkbox', { name: 'Alcohol specimens' }).check();
  await page.waitForFunction(() => !document.querySelector('#notice').textContent.includes('Loading'));
  await clickPoint(page, nome, false, 14);
  assert.deepEqual(await panel.locator('.chooser-item strong').allTextContents(), choices);
  await enterSearch(page, 'P34572');
  await clickPoint(page, [-165.40639, 64.50111], false, 18);
  assert.equal(await title(page), 'P34572');
  assert.equal(await panel.getByRole('button', { name: /View all .* records here/ }).count(), 0);
  console.log('PASS Tegucigalpa card and marker,', choices.length, 'Nome Skins on one marker, mixed collections and filtered click');
}

async function checkBirdDistanceLimit(page) {
  const result = await page.evaluate(async () => {
    const url = new URL('record-map.js', document.querySelector('script[type=module]').src);
    const { groupRecords } = await import(url.href);
    const site = (id, meters) => ({ id, point: [meters / 111319.49079327357, 0] });
    const a = site('A', 0), b = site('B', 40), c = site('C', 80);
    const herps = [site('H1', 0), site('H2', 20), site('H3', 40)];
    const entries = [['skins', [c, a]], ['eggs', [b]], ['herps-shell', herps]];
    const members = (v, layer, record) => v.locationFor({ layer, record }).members.map(m => m.record.id).sort();
    const combined = groupRecords(entries, false), reversed = groupRecords(entries.reverse(), false);
    const boundary = delta => groupRecords([['skins', [a, site('B', delta)]]], false).locations.size;
    const wrap = groupRecords([['skins', [{ point: [179.999, 85] }, { point: [-179.999, 85] }]]], false);
    return [members(combined, 'skins', a), members(reversed, 'eggs', b), members(combined, 'skins', c),
      members(combined, 'herps-shell', herps[1]), members(combined, 'herps-shell', herps[2]),
      boundary(49.99), boundary(50.01), wrap.locations.size];
  });
  assert.deepEqual(result, [['A', 'B', 'H1'], ['A', 'B', 'H1'], ['C'], ['H2'], ['H3'], 1, 2, 1]);
}

async function checkHerpsTypes(browser, preview, mobile) {
  const base = mobile ? preview : new URL('/atlas/', preview).href;
  const holo = 'herps-types', combined = 'herps-syntypes-paratypes', alcohol = 'herps-alcohol';
  const page = await browserPage(browser, base + '?layer=' + holo, mobile);
  const layout = mobile ? 'phone' : 'desktop';
  if (mobile) await page.setViewportSize({ width: 320, height: 720 });
  const chip = page.getByRole('button', { name: 'Herps', exact: true });
  const menu = page.locator('[data-collection="Herps"] fieldset');
  const panel = page.locator('#details');
  const input = id => menu.locator('input[name="' + id + '"]');
  const change = id => mobile ? input(id).tap() : input(id).press('Space');
  const badge = id => input(id).locator('..').locator('.layer-count').textContent();
  const count = async expected => {
    await page.waitForFunction(text => document.querySelector('#map-count').textContent === text,
      expected.toLocaleString('en-US') + ' records shown', { timeout: 90000 });
    await settle(page);
  };
  async function card(number, gbif, status, preparation = 'whole animal in alcohol') {
    assert.equal(await title(page), number);
    assert.equal(await link(page, 'GBIF occurrence').getAttribute('href'), 'https://www.gbif.org/occurrence/' + gbif);
    const fields = await panel.locator('.field').evaluateAll(rows => Object.fromEntries(rows.map(row =>
      [row.querySelector('dt').textContent, row.querySelector('dd').textContent])));
    assert.equal(fields['Type status'], status);
    assert.equal(fields.Preparation, preparation ?? undefined);
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
  }
  async function copy(button) {
    await page.evaluate(() => {
      window.copied = null;
      navigator.clipboard.writeText = async text => { window.copied = text; };
    });
    await button.click();
    return new URL(await page.evaluate(() => window.copied));
  }
  async function visit(url) {
    await page.goto(url);
    await settle(page);
  }
  try {
    await count(152);
    if (mobile) await chip.tap();
    else await chip.press('ArrowDown');
    assert.deepEqual((await menu.locator('input').evaluateAll(rows => rows.map(r => r.ariaLabel))).slice(-3),
      ['Holotypes', 'Syntypes/Paratypes', 'Other / unspecified']);
    assert.deepEqual(await Promise.all([badge(holo), badge(combined)]), ['152', '1,844']);
    assert.ok(await menu.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
    await change(holo);
    await count(0);
    if (!mobile) {
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.name), combined);
    }
    await input('herps-other').scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(qa, 'herps-types-' + layout + '.png') });
    await change(combined);
    await count(1844);
    await change(holo);
    await count(1996);
    const point = [125.13051, 7.66382];
    assert.deepEqual(await page.evaluate(async key => {
      const map = await (await import(document.querySelector('script[type=module]').src)).ready;
      const { features } = await map.getSource('catalogue').getData();
      return [features.reduce((sum, f) => sum + f.properties.count, 0),
        features.find(f => f.properties.key === key).properties.count];
    }, point.join(',')), [1996, 24]);
    await clickPoint(page, point, mobile, 8);
    assert.equal(await title(page), 'Shared location (24)');
    assert.equal(await panel.locator('.chooser-item').count(), 24);
    await panel.getByRole('button', { name: /\b3312$/ }).click();
    await card('3312', '785967935', 'Holotype');
    await enterSearch(page, 'P1772');
    await card('P1772', '786176907', 'Syntype');
    assert.deepEqual(await Promise.all([badge(holo), badge(combined)]), ['0', '1']);
    await page.screenshot({ path: path.join(qa, 'syntype-' + layout + '.png') });
    const shared = await copy(page.locator('#share-view'));
    await visit(shared.href);
    await card('P1772', '786176907', 'Syntype');
    assert.deepEqual(await enabledLayers(page), [holo, combined]);
    await page.locator('#clear-search').click();
    await chip.press('ArrowDown');
    await change('herps-cleared');
    await count(2293);
    await menu.getByRole('button', { name: 'Select all', exact: true }).click();
    await count(166191);
    assert.equal((await enabledLayers(page)).length, 12);
    await chip.press('Escape');
    await enterSearch(page, 'Herp157606');
    await card('157606', '1143471717', undefined, 'SPECIMEN IN ALCOHOL;Right hind foot removed for tissue sample');
    await chip.press('ArrowDown');
    await menu.getByRole('button', { name: 'Deselect all', exact: true }).click();
    assert.deepEqual(await enabledLayers(page), []);
    for (const [old, number, gbif, status, preparation] of [
      [holo, '3312', '785967935', 'Holotype'],
      [alcohol, '3283', '785967623', 'Paratype'],
      [alcohol, 'P1772', '786176907', 'Syntype'],
      ['herps-other', '3319', '785967105', 'Paratype', null],
      ['herps-cleared', '56838', '786245779', 'Paratype', 'cleared and stained'],
    ]) {
      const current = old === holo ? holo : combined;
      const oldLink = base + '?layer=' + old + '&record=' + number;
      await visit(oldLink + (mobile ? '' : '&gbif=' + gbif));
      await card(number, gbif, status, preparation);
      assert.deepEqual(await enabledLayers(page), [current]);
      const copied = await copy(panel.getByRole('button', { name: 'Share record' }));
      assert.equal(copied.href, base + '?layer=' + current + '&record=' + number);
      await visit(copied.href);
      await card(number, gbif, status, preparation);
    }
    await visit(base + '?layer=' + combined + '&record=P1772&gbif=786176907');
    await card('P1772', '786176907', 'Syntype');
    await visit(base + '?layer=' + combined + '&record=P1772&gbif=785967623');
    assert.equal(await panel.isVisible(), false);
    const oldView = base + '#map=121,14,4&layers=herps-cleared&cardLayer=herps-cleared&card=56838&cardGBIF=786245779';
    await visit(base + '?layer=herps-cleared&record=56838&gbif=785967623' + new URL(oldView).hash);
    assert.equal(await panel.isVisible(), false);
    await visit(oldView);
    await card('56838', '786245779', 'Paratype', 'cleared and stained');
    await visit(base + '?layer=herps-alcohol&record=3283&gbif=786176907');
    assert.equal(await panel.isVisible(), false);
    assert.match(await page.locator('#notice').innerText(), /unavailable/);
    await page.goBack();
    await settle(page);
    await card('56838', '786245779', 'Paratype', 'cleared and stained');
    await page.goForward();
    await settle(page);
    assert.equal(await panel.isVisible(), false);
    console.log('PASS Herps types, layer counts, grouped marker, links and history on', layout, base);
  } finally { await page.context().close(); }
}

async function checkProductionHerps(page) {
  const data = productionData();
  if (!data.herps) return;
  const birds = Object.values(data.birds.groups).reduce((n, group) => n + group.mapped, 0);
  const herps = Object.values(data.herps.groups).reduce((n, group) => n + group.mapped, 0);
  const chip = page.getByRole('button', { name: 'Herps', exact: true });
  await chip.press('ArrowDown');
  assert.equal(await page.locator('.collection-menu[data-collection="Herps"] input:checked').count(), 0);
  await page.screenshot({ path: path.join(qa, 'herps-menu-desktop.png') });
  await page.getByRole('button', { name: 'Select all', exact: true }).click();
  await page.waitForFunction(total => document.querySelector('#map-count').textContent === total,
    (herps + birds).toLocaleString('en-US') + ' records shown');
  await chip.press('Escape');
  const term = page.getByRole('combobox');
  await page.locator('#search-toggle').click();
  await term.fill('Colubr');
  await page.getByRole('option', { name: 'Family: Colubridae', exact: true }).click();
  await term.fill('Columb');
  await page.getByRole('option', { name: 'Family: Columbidae', exact: true }).click();
  await term.press('Enter');
  const badge = id => page.locator(`input[name="${id}"]`).locator('..').locator('.layer-count').textContent();
  for (const id of comparisonLayers) {
    const { labels, records } = data.layers[id];
    const family = labels.indexOf('Family');
    assert.equal(await badge(id), records.filter(record => record.values[family] === 'Columbidae').length.toLocaleString('en-US'));
  }
  assert.ok(Number((await badge('herps-alcohol')).replaceAll(',', '')) > 0);
  await page.locator('#search-toggle').click();
  await page.getByRole('button', { name: 'Clear selections' }).click();
  await term.fill('ge');
  assert.equal(await page.getByRole('option', { name: 'Genus: Bubo', exact: true }).count(), 0,
    'Taxonomic labels do not populate ordinary searches by their label prefix');
  await term.fill('Bubo');
  await page.getByRole('option', { name: 'Genus: Bubo', exact: true }).click();
  await term.press('Enter');
  for (const id of comparisonLayers) {
    const { labels, records } = data.layers[id];
    const genus = labels.indexOf('Genus');
    assert.equal(await badge(id), records.filter(record => record.values[genus] === 'Bubo').length.toLocaleString('en-US'));
  }
  assert.equal(await badge('herps-alcohol'), '0');
  await enterSearch(page, 'Herp157606');
  assert.equal(await title(page), '157606');
  const panel = page.locator('#details');
  assert.match(await panel.innerText(), /Toady Leaf Frog/);
  assert.match(await panel.innerText(), /GBIF genus\s+Callimedusa/);
  assert.match(await panel.innerText(), /SPECIMEN IN ALCOHOL;Right hind foot removed for tissue sample/);
  assert.equal(await link(page, 'GBIF occurrence').getAttribute('href'), 'https://www.gbif.org/occurrence/1143471717');
  await panel.getByRole('button', { name: 'Center map on record' }).click();
  await settle(page);
  await panel.evaluate(node => { node.scrollTop = 0; });
  await page.screenshot({ path: path.join(qa, 'herps-card-desktop.png') });
  await enterSearch(page, 'Herp32810');
  assert.equal(await title(page), '32810');
  assert.equal(new URL(await link(page, 'Search Wikipedia').getAttribute('href')).searchParams.get('search'), 'Caudata');
  await enterSearch(page, 'Callimedusa');
  assert.ok(await panel.getByRole('button', { name: /157606/ }).count(), 'GBIF genus finds the museum determination');
  await enterSearch(page, 'Pickerel Frog');
  assert.ok((await title(page)).startsWith('Search results ('));
  assert.equal(await panel.locator('.chooser-item').count(), 250);
  await panel.getByRole('button', { name: /Show more/ }).click();
  assert.equal(await panel.locator('.chooser-item').count(), 500);
  await enterSearch(page, 'Herp157276');
  assert.equal(await title(page), '157276');
  assert.match(await panel.innerText(), /King Ratsnake/);
  assert.equal(await panel.locator('.unmapped-position').isVisible(), true);
  assert.equal(await page.locator('#map-count').innerText(), '1 match · 0 mapped');
}

async function checkCollections(browser, url, demo, mobile) {
  const page = await browserPage(browser, url, mobile);
  page.setDefaultTimeout(120000);
  const layout = mobile ? 'phone' : 'desktop';
  const panel = page.locator('#details');
  const chip = name => page.getByRole('button', { name, exact: true });
  const menu = name => page.getByRole('group', { name: name + ' collection layers' });
  const names = ['Paleontology', 'Paleobotany', 'Mollusks', 'Botany'];
  const snapshot = JSON.parse(fs.readFileSync(path.join(root, demo ? '.local/demo-site' : 'dist', 'data/records.json')));
  const finished = async () => {
    await page.waitForFunction(() => !document.querySelector('#notice').textContent.includes('Loading'));
    assert.doesNotMatch(await page.locator('#notice').textContent(), /Could not load/);
    await settle(page);
  };
  async function toggle(name, control) {
    await chip(name).press('ArrowDown');
    const group = menu(name);
    if (control.endsWith('all')) await group.getByRole('button', { name: control, exact: true }).click();
    else await group.locator('input[name="' + name.toLowerCase() + '-' + control + '"]').check();
    await chip(name).press('Escape');
    await finished();
  }
  async function checkCard(id, gbif, terms, mapped = true, query = id) {
    await enterSearch(page, query);
    await settle(page);
    assert.equal(await title(page), id);
    const contents = await panel.innerText();
    for (const term of terms) assert.ok(contents.includes(term), id + ' missing ' + term + '\n' + contents);
    assert.equal(await link(page, 'GBIF occurrence').getAttribute('href'), 'https://www.gbif.org/occurrence/' + gbif);
    assert.equal(await link(page, 'Open in Google Maps').isVisible(), mapped);
    assert.equal(await panel.locator('.unmapped-position').isVisible(), !mapped);
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
  }
  async function reopen(layer, record, gbif) {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await panel.getByRole('button', { name: 'Share record' }).click();
    await page.getByText('Record link copied', { exact: true }).waitFor({ state: 'attached' });
    const shared = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    assert.deepEqual(Object.fromEntries(shared.searchParams), gbif ? { layer, record, gbif } : { layer, record });
    await page.goto(shared.href);
    await settle(page);
    assert.equal(await title(page), record);
    if (gbif) assert.equal(await link(page, 'GBIF occurrence').getAttribute('href'), 'https://www.gbif.org/occurrence/' + gbif);
    assert.ok((await panel.locator('.record-layer').textContent()).toLowerCase().startsWith(layer.split('-')[0]));
    assert.deepEqual(await enabledLayers(page), [layer]);
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
      .some(resource => resource.name.includes('/data/birds/'))), false, 'Shared GBIF record links skip Birds downloads');
  }
  try {
    const defaults = await enabledLayers(page);
    assert.ok(defaults.includes('skins') && defaults.every(id => !id.includes('-')));
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(r => /\/data\/(botany|paleobotany|paleontology|mollusks)\//.test(r.name)).length), 0);
    await checkCollectionRows(page);
    for (const name of names) {
      if (mobile) await chip(name).tap();
      else await chip(name).press('ArrowDown');
      assert.equal(await chip(name).locator('svg').count(), 1);
      const group = menu(name);
      assert.equal(await group.locator('input:checked').count(), 0);
      assert.deepEqual(await group.locator('.layer-count').allTextContents(),
        Object.values(snapshot[name.toLowerCase()].groups).map(g => g.count.toLocaleString('en-US')));
      assert.ok(await group.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth));
      if (!demo && name === 'Paleontology') await page.screenshot({ path: path.join(qa, name + '-' + layout + '.png') });
      await chip(name).press('Escape');
    }
    await toggle('Birds', 'Deselect all');
    if (demo) {
      await toggle('Mollusks', 'mixed');
      await toggle('Botany', 'ethanol');
      assert.ok(await page.evaluate(async () => {
        const map = await (await import(document.querySelector('script[type=module]').src)).ready;
        const { features } = await map.getSource('catalogue').getData();
        if (features.length !== 1 || features[0].properties.count !== 2) return false;
        const { data } = map.getImage(features[0].properties.icon).data;
        const colors = new Set();
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] === 255) colors.add('rgb(' + [...data.slice(i, i + 3)].join(', ') + ')');
        }
        return [...document.querySelectorAll('.layer input:checked')].every(input =>
          colors.has(getComputedStyle(input.parentElement.querySelector('.shape')).backgroundColor));
      }), 'Both collection swatches appear in the shared icon');
      await clickPoint(page, [-79.952, 40.446], mobile);
      assert.equal(await title(page), 'Shared location (2)');
      assert.match(await panel.innerText(), /Mollusks · Alcohol and dry/);
      assert.match(await panel.innerText(), /Botany · In ethanol/);
      await panel.getByRole('button', { name: 'Close record panel' }).click();
      await checkCard('00123', '5001', ['5 – 15 m', 'Demo island', 'a d'], true, 'Rose Shore');
      await toggle('Paleobotany', 'fern');
      await checkCard('00123', '4001', ['fern sp.', 'holotype?'], true, 'Demo mine');
      assert.match(await link(page, 'Search Wikipedia').getAttribute('href'), /Marattiaceae/);
      await toggle('Paleontology', 'Select all');
      await checkCard('00123', '3001', ['Cenozoic', 'ORELLAN'], true, 'cenozoic');
      await checkCard('203 A', '3002', ['Mesozoic'], false, 'Mesozoic');
      return;
    }
    await toggle('Paleontology', 'types');
    await checkCard('84', '1271928639', ['Diplodocus carnegii', 'Holotype', 'SHEEP CREEK, QUARRY D',
      'State/province approximation']);
    assert.equal(await panel.locator('.locality-review').count(), 0);
    const references = panel.getByRole('navigation', { name: 'Record references' });
    const notes = panel.locator('.fossil-notes');
    const sources = notes.locator('.fossil-sources');
    const fedexiaPaper = 'https://doi.org/10.2992/007.078.0401';
    async function checkDescription(url, label = 'Original description') {
      assert.equal(await panel.locator('a[href="' + url + '"]').count(), 1);
      const citation = sources.locator('p').filter({ has: page.getByText(label, { exact: true }) }).locator('a');
      assert.equal(await citation.getAttribute('href'), url);
      assert.equal(await citation.getAttribute('data-analytics'), 'atlas-specimen-reference-open');
    }
    assert.deepEqual(await references.locator(':scope > a').allTextContents(), ['GBIF occurrence']);
    await checkDescription('https://biostor.org/reference/222898');
    assert.ok(await references.evaluate(nav => {
      const [occurrence, icons] = nav.children;
      const style = getComputedStyle(occurrence);
      return style.borderTopWidth === '0px' && style.textDecorationLine.includes('underline') &&
        occurrence.getBoundingClientRect().bottom <= icons.getBoundingClientRect().top;
    }), 'The GBIF occurrence sits above the record icons');
    await checkCard('1159', '1271968507', ['Armintodelphys blacki', 'Holotype', 'USA | WYOMING | K-5',
      'State/province approximation', 'L JAW, M/3-M/4 & ALVEOLI']);
    assert.match(await panel.locator('.fossil-notes').textContent(), /CM 41159/);
    await checkDescription('https://doi.org/10.5962/p.215199');
    await checkCard('491', '1271929085', ['Daphoenus nebrascensis', 'Holotype', 'SKULL;cast: NO', 'BRULE', 'ORELLAN', '1901']);
    await page.screenshot({ path: path.join(qa, 'holotype-' + layout + '.png') });
    await panel.getByRole('button', { name: /Fossil notes and sources/ }).click();
    assert.ok(await notes.locator('h3').evaluate(heading => document.activeElement === heading));
    await notes.locator('summary').first().click();
    assert.match(await notes.innerText(), /Proamphicyon nebrascensis/);
    await sources.locator('summary').click();
    await checkDescription('https://doi.org/10.5962/p.234819', 'Original description · p. 95, fig. 6');
    assert.ok(await sources.locator('a').first().isVisible());
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
    await notes.locator('h3').evaluate(heading => heading.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: path.join(qa, 'fossil-notes-' + layout + '.png') });
    await toggle('Paleobotany', 'Select all');
    assert.equal(await panel.locator('.chooser-item').count(), 2);
    assert.ok(await panel.getByRole('button', { name: /Paleontology.*491/ }).isVisible());
    await panel.getByRole('button', { name: /Paleobotany.*491/ }).click();
    assert.match(await panel.innerText(), /Neuropteris scheuchzeri/);
    assert.equal(await notes.count(), 0, 'A shared catalogue number must not carry the other collection’s notes');
    await reopen('paleobotany-other', '491');
    await page.goto(url + '?layer=paleobotany');
    await settle(page);
    await checkCard('17261', '4947461303', ['unknown sp.', 'Judith River', 'Campanian', 'leaf, 2.5 cm']);
    assert.equal(await link(page, 'Search Wikipedia').count(), 0);
    await checkCard('5482', '4947468906', ['Alnus hollandiana', 'Holotype', 'leaves on ashy matrix']);
    assert.match(await notes.textContent(), /William J. Holland/);
    assert.equal(await notes.locator('a[href*="biostor-222917"]').count(), 2);
    assert.equal(await references.locator('.publication-link').count(), 0);
    await checkCard('4991', '4947474004', ['Fraxinus ungeri', 'holotype?']);
    assert.match(await notes.textContent(), /Uncertain type status/);
    await checkCard('4158', '4947468932', ['Betula multinervis']);
    assert.match(await notes.textContent(), /birch cones/);
    await checkCard('17118', '4947462340', ['Neuropteris sp.'], false);
    await enterSearch(page, 'Paleozoic');
    assert.ok(Number(await panel.locator('.chooser').getAttribute('data-total')) >= 12354);
    await toggle('Paleobotany', 'Deselect all');
    assert.deepEqual(await enabledLayers(page), []);
    await toggle('Paleontology', 'Select all');
    await checkCard('113', '1271928731', ['Camarasaurus']);
    assert.deepEqual(await notes.locator('summary').allTextContents(), ['Anatomy', 'Sources and further reading']);
    await sources.locator('summary').click();
    const scan = sources.getByRole('link', { name: /McIntosh.*p\. 15\./ });
    assert.equal(await scan.getAttribute('href'), 'https://archive.org/details/biostor-216740/page/n14/mode/1up');
    assert.equal(await scan.getAttribute('data-analytics'), 'atlas-specimen-reference-open');
    await enterSearch(page, '1159');
    await settle(page);
    assert.equal(await panel.locator('.chooser-item').count(), 2);
    await panel.getByRole('button', { name: /1271929670/ }).click();
    assert.match(await panel.innerText(), /EARL DOUGLASS/);
    await checkCard('1159', '1271968507', ['Armintodelphys blacki', 'Holotype', 'Wyoming'], true, '41159');
    await checkCard('9380', '1271938100', ['Tyrannosaurus rex', 'Holotype']);
    assert.match(await notes.textContent(), /AMNH 973/);
    assert.equal(await notes.locator('a[href*="biostor-216740/page/n7/"]').count(), 1);
    await checkCard('11338', '1271940034', ['Camarasaurus lentus']);
    assert.match(await notes.textContent(), /juvenile/);
    await checkCard('70436', '1271990903', ['Teilhardina magnoliana']);
    assert.match(await notes.textContent(), /Beard reversed its image/);
    await checkCard('76867', '1271996778', ['Fedexia striegeli']);
    assert.equal(await notes.locator('details:not(.fossil-sources)').count(), 7, 'Keep all six existing sections');
    await sources.locator('summary').click();
    await checkDescription(fedexiaPaper);
    assert.ok(await sources.getByRole('link', { name: /A new trematopid amphibian/ }).isVisible());
    await checkCard('96523', '4455686881', ['Anzu wyliei']);
    assert.doesNotMatch(await panel.locator('dl').innerText(), /Eoneophron|Holotype/);
    assert.match(await notes.textContent(), /Eoneophron infernalis/);
    await checkDescription('https://doi.org/10.1371/journal.pone.0294901');
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(r => r.name.endsWith('paleontology-notes.json.gz')).length), 1);
    await checkCard('203 A', '1271928680', ['Ovibos cavifrons', 'POSTERIOR SKULL;cast: NO']);
    await enterSearch(page, 'Cenozoic');
    assert.ok(Number(await panel.locator('.chooser').getAttribute('data-total')) >= 70052);
    await enterSearch(page, 'Orellan');
    assert.equal(await panel.locator('.chooser-item').count(), 250);
    await panel.locator('.chooser-more').click();
    assert.equal(await panel.locator('.chooser-item').count(), 500);
    // A bad supplement or a stale name must not prevent the original card from opening.
    const supplement = '**/paleontology-notes.json.gz';
    const stale = { notes: { '1271929085': { number: '491', group: 'types', name: 'Old identification' } }, books: {} };
    await page.route(supplement, route => route.fulfill({ status: 200, body: mobile ? 'invalid' : JSON.stringify(stale) }));
    await page.goto(url + '?layer=paleontology-types');
    await settle(page);
    await checkCard('491', '1271929085', ['Daphoenus nebrascensis', 'Holotype', 'BRULE']);
    assert.equal(await notes.count(), 0);
    await checkCard('76867', '1271996778', ['Fedexia striegeli']);
    assert.equal(await link(page, 'Original description').getAttribute('href'), fedexiaPaper);
    await page.unroute(supplement);
    console.log('PASS fossil collections, shared number, stratigraphy and pagination', layout);
    await page.goto(url + '?layer=mollusks-types');
    await settle(page);
    await checkCard('47379', '4110384987', ['Muricopsis zylmanae', 'Murexsul zylmanae', 'Holotype',
      'Great Isaac Cay (off)', 'Specimen note', 'Approximate position · Country approximation']);
    await reopen('mollusks-types', '47379');
    assert.match(await panel.innerText(), /Country approximation/);
    await checkCard('62.26774', '4110334217', ['Oreohelicidae', 'Holotype'], false);
    await reopen('mollusks-types', '62.26774');
    assert.ok(await panel.locator('.unmapped-position').isVisible());
    await page.goto(url + '?layer=mollusks-types');
    await settle(page);
    await toggle('Mollusks', 'Select all');
    assert.equal(await page.locator('#map-count').innerText(), '175,068 records shown');
    await checkCard('73558', '4110337595', ['Specimen note', 'tissue', 'Coordinate uncertainty ~900 meters']);
    assert.doesNotMatch(await panel.innerText(), /withholding|generalization|Approximate position/);
    await checkCard('164408', '4110395947', ['shiny, dull', 'Approximate position · State/province approximation']);
    await panel.getByText('shiny, dull', { exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(qa, 'mollusk-note-' + layout + '.png') });
    await checkCard('62.14595', '4110393295', ['UK', 'GBIF country', 'United Kingdom', 'unworn+worn']);
    await checkCard('66234', '4110425587', ['soft parts dried'], false);
    await checkCard('136159', '4110444824', ['Conus rufimaculosus'], false);
    assert.doesNotMatch(await panel.innerText(), /Specimen note|straight line/);
    await checkCard('66-167', '4110372872', ['Published position (catalogue wording under review)']);
    await enterSearch(page, '188820');
    await settle(page);
    assert.equal(await panel.locator('.chooser-item').count(), 2);
    await panel.getByRole('button', { name: /5762628963/ }).click();
    await checkCard('150212', '4110333352', ['Slender Walker', 'Creek', '1915-04', 'dry', 'Coordinate uncertainty ~5,000 meters']);
    await checkCard('69169', '4110339214', ['56 m', 'Oxychilus cyprius']);
    await page.screenshot({ path: path.join(qa, 'depth-' + layout + '.png') });
    await enterSearch(page, '5762628963');
    await settle(page);
    await reopen('mollusks-dry', '188820', '5762628963');
    console.log('PASS Mollusks, specimen notes, redactions, reviewed positions, uncertainty and depth', layout);
    await page.goto(url + '?layer=botany-types');
    await settle(page);
    await checkCard('CM385365', '2859142550', ['Platanthera shriveri', 'Holotype'], false);
    await page.goto(url + '?layer=botany-types');
    await settle(page);
    await toggle('Botany', 'Select all');
    assert.equal(await page.locator('#map-count').innerText(), '536,657 records shown');
    const point = await page.evaluate(async () => {
      const map = await (await import(document.querySelector('script[type=module]').src)).ready;
      const { features } = await map.getSource('catalogue').getData();
      if (features.reduce((total, f) => total + f.properties.count, 0) !== 536657) return null;
      return features.find(f => f.properties.batch > 0 && f.properties.count === 1 &&
        Math.abs(f.geometry.coordinates[1]) < 65)?.geometry.coordinates;
    });
    assert.ok(point, 'Dense herbarium markers span multiple symbol layers');
    await clickPoint(page, point, mobile, 17);
    assert.match(await panel.locator('.record-layer').textContent(), /Botany/);
    await panel.getByRole('button', { name: 'Close record panel' }).click();
    await checkCard('CM498116', '2858969528', ['Dryopteris intermedia', 'intermediate wood fern', 'Hawk Mountain']);
    await page.screenshot({ path: path.join(qa, 'herbarium-' + layout + '.png') });
    await checkCard('CM463242', '2859021669', ['in ethanol', 'Xanthosoma']);
    const input = page.getByRole('combobox');
    await input.fill('Genus: Dryopteris');
    assert.ok(await page.getByRole('option', { name: 'Genus: Dryopteris', exact: true }).isVisible());
    await input.fill('Family: Dryopteridaceae');
    assert.ok(await page.getByRole('option', { name: 'Family: Dryopteridaceae', exact: true }).isVisible());
    await input.press('ArrowDown');
    await input.press('Enter');
    assert.equal(await panel.locator('.chooser-item').count(), 250);
    console.log('PASS Botany, family and genus suggestions, keyboard selection', layout);
  } finally {
    await page.context().close();
  }
}

async function checkLocations(browser, base, mobile, precise) {
  const mode = precise ? 'precise' : 'encumbered';
  const page = await browserPage(browser, base + '?layer=paleontology-types', mobile);
  try {
    await page.goto(base + '?layer=paleontology-types&record=84');
    await settle(page);
    const panel = page.locator('#details');
    const review = panel.locator('details.georeferencing');
    const layout = mobile ? 'phone' : 'desktop';
    async function readReview() {
      const summary = review.locator('summary');
      assert.match(await summary.innerText(), /^Georeferencing/);
      assert.equal(await summary.getAttribute('data-analytics'), 'atlas-specimen-details-expand');
      assert.ok(await review.evaluate(section => section.open));
      assert.equal(await panel.locator(':scope > dl .locality-review').count(), 0);
      assert.doesNotMatch(await panel.locator(':scope > dl').innerText(), /Locality review|Locality sources|Map coordinates|Georeferencing details|Interpreted locality/);
      await summary.evaluate(el => el.scrollIntoView({ block: 'start' }));
      assert.ok(await review.locator('.locality-review').isVisible());
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth));
      const content = await review.innerText();
      assert.doesNotMatch(content, /The review could not verify the exact collecting point|Suppress map|Institutional review|Investigation ID|Source Row/);
      return content;
    }
    assert.equal(await title(page), '84');
    assert.equal(await panel.locator('.position').count(), 1);
    assert.equal(await review.count(), precise ? 1 : 0);
    const href = await link(page, 'Open in Google Maps').getAttribute('href');
    assert.equal(href.includes('42.9999,-107.552'), !precise);
    assert.equal(await page.locator('[data-paleo-research]:not([hidden])').count(), precise ? 2 : 0);
    const chunks = await page.evaluate(() => performance.getEntriesByType('resource')
      .map(r => r.name).filter(n => n.includes('/data/paleontology/')));
    assert.ok(chunks.length && chunks.every(n => n.includes('/precise-') === precise));
    if (precise) {
      assert.match(await panel.innerText(), /SHEEP CREEK, QUARRY D/);
      const content = await readReview();
      assert.match(content, /Locality sources/);
      assert.match(content, /Provisional · Supplied coordinates · Quarry D/);
      assert.match(content, /Positional uncertainty\s+Unknown/);
      assert.match(content, /project owner supplied this position separately/i);
      assert.match(content, /published accounts support the association/i);
      assert.equal(await review.locator('a').count(), 7);
      assert.doesNotMatch(content, /Uncertainty radius/);
      const pair = href.split('/place/')[1].split('/')[0].replace(',', ', ');
      assert.ok(content.includes(pair));
      assert.ok((await review.locator('a').count()) > 0);
      assert.equal(await review.locator('a').first().getAttribute('data-analytics'), 'atlas-specimen-reference-open');
      await page.screenshot({ path: path.join(qa, mode + '-' + layout + '.png') });
      await review.locator('summary').click();
      assert.ok(await review.locator('.locality-review').isHidden());
      await review.locator('summary').click();
      assert.ok(await review.locator('.locality-review').isVisible());
      await enterSearch(page, pair);
      await settle(page);
      assert.equal(await title(page), '84');
      await enterSearch(page, 'Bone Quarry Draw');
      await settle(page);
      assert.equal(await title(page), '84');
    } else {
      assert.match(await panel.innerText(), /State\/province approximation/);
      assert.doesNotMatch(await panel.innerText(), /Research estimate|Locality sources/);
      await page.screenshot({ path: path.join(qa, mode + '-' + layout + '.png') });
    }
    for (const [group, id, evidence] of [
      ['teeth', '2312', 'Farrell'], ['teeth', '8615', 'Robinson Run'],
      ['teeth', '24317', 'Hatcher Creek'], ['teeth', '87652', 'Dur At-Talah'],
      ['jaw', '40470', 'Hondo Valle'], ['other', '21443', 'North Macedonia'],
      ['teeth', '41798', 'Washington Boro'], ['axial', '8614', 'West Finley Township'],
      ['teeth', '48154', 'Ben Ballenger'], ['types', '76867', 'Moon Township'],
      ['teeth', '76132', 'Disputed'], ['cast', '26279', 'As Sahabi'],
      ['jaw', '367', 'No map location'], ['other', '20142', 'Rampart Cave'],
      ['types', '91255', 'Doddridge County'], ['axial', '94', 'Quarry D'],
    ]) {
      await page.goto(base + '?layer=paleontology-' + group + '&record=' + id);
      await settle(page);
      assert.equal(await title(page), id);
      assert.equal(await review.count(), precise ? 1 : 0);
      if (!precise) continue;
      const content = await readReview();
      assert.ok(content.includes(evidence), content);
      assert.equal(await review.locator('a').count() > 0, id !== '367');
      if (['48154', '76132', '367', '20142'].includes(id)) {
        assert.ok(content.includes((id === '20142' ? 'Provisional' : 'Unresolved') + ' · No map location'));
        assert.doesNotMatch(content, /Map coordinates|Uncertainty radius|Generalized location/);
        assert.equal(await link(page, 'Open in Google Maps').count(), 0);
        assert.equal(await page.getByRole('button', { name: 'Center map on record' }).count(), 0);
      } else {
        const url = await link(page, 'Open in Google Maps').getAttribute('href');
        const position = url.split('/place/')[1].split('/')[0].replace(',', ', ');
        assert.ok(content.includes(position));
        assert.notEqual(url, href);
      }
      assert.equal(await review.locator('.location-conflict').count(),
        ['8615', '76132', '76867', '91255'].includes(id) ? 1 : 0);
      if (id === '91255') {
        assert.match(content, /Provisional · Research estimate · County/);
        assert.match(content, /24 km/);
        assert.match(content, /cast record masks the finer locality/);
        assert.equal(await review.locator('a').count(), 3);
        assert.equal(await review.locator('a[href*="mcz.harvard.edu"]').count(), 0);
      }
      if (id === '41798') {
        assert.match(content, /36LA12/);
        assert.match(content, /Research estimate · Settlement/);
        assert.doesNotMatch(content, /marker represents the county/i);
        assert.ok((await review.locator('a').count()) >= 2);
      }
      if (id === '8615') assert.match(content, /1.4 km/);
      if (id === '24317') assert.match(content, /1.5 km/);
      if (id === '94') assert.match(content, /2.7 km/);
      if (id === '76867') assert.match(content, /Positional uncertainty\s+Unknown/);
      await page.screenshot({ path: path.join(qa, 'precise-' + id + '-' + layout + '.png') });
      if (id === '2312') {
        await enterSearch(page, 'South Sharon / Farrell');
        await settle(page);
        assert.equal(await title(page), '2312');
      }
      if (id === '41798') {
        // The link enables teeth only. The other 74 Eschelman records are in other groups.
        await enterSearch(page, '36LA12');
        await settle(page);
        assert.equal(await title(page), '41798');
        assert.match(await page.locator('#map-count').innerText(), /^1 match\b/);
      }
    }
    console.log('PASS Paleontology', mode, mobile ? 'phone' : 'desktop');
  } finally {
    await page.context().close();
  }
}

async function checkHerpsIndex(browser, preview, mobile) {
  const page = await browserPage(browser, preview, mobile);
  try {
    const result = await page.evaluate(async () => {
      const app = document.querySelector('script[type=module]').src;
      const { reviewLinks } = await import(app);
      const { readCompressedJSON } = await import(new URL('chunks.js', app));
      const meta = name => document.querySelector('meta[name="atlas-' + name + '"]').content;
      const { herps } = await (await fetch(meta('records'))).json();
      const start = performance.now();
      const { reviews } = await readCompressedJSON(await fetch(meta('reader-catalogues')));
      const ms = Math.round(performance.now() - start);
      const matches = (layer, id, gbif) => reviewLinks(layer, { id, gbif }, reviews);
      const combined = 'herps-syntypes-paratypes';
      for (const [id, gbif] of [['1772', '786176907'], ['P1772', '785967623'], ['P1772', undefined],
        ['P1772', '0786176907'], ['P1772', '786176907x'], [null, '786176907']]) {
        if (matches(combined, id, gbif).length) throw Error('Accepted invalid Herps identity');
      }
      if (matches('mammals-other', 'P1772', '786176907').length) throw Error('Cross-collection review');
      let checked = 0;
      for (const [group, { files }] of Object.entries(herps.groups)) {
        const layer = 'herps-' + group;
        for (const name of files) {
          const [, rows] = await readCompressedJSON(await fetch('./data/herps/' + name));
          for (const [id, , , extra] of rows) {
            const gbif = typeof extra === 'string' ? extra : extra.gbif;
            const links = matches(layer, id, gbif);
            const query = new URLSearchParams({ record: id });
            if (links.length !== 1 || links[0][1] !== '../research/herps/taxonomy/?' + query ||
                matches(layer, '0' + id, gbif).length) throw Error('Incorrect review for ' + id);
            checked++;
          }
        }
      }
      return { checked, ms, total: Object.values(herps.groups).reduce((n, g) => n + g.count, 0) };
    });
    assert.ok(result.checked > 0);
    assert.equal(result.checked, result.total);
    console.log('PASS', result.checked, 'Herps URLs and altered-number negatives, reader fetch and decode',
      result.ms, 'ms on loopback', mobile ? 'Precise' : 'Encumbered');
  } finally { await page.context().close(); }
}

// Opt-in, since this exercises the full readers in the sibling website.
// All public URLs are fulfilled from the local preview, including new tabs and
// the taxonomy readers' absolute return links. Never run a tracker here.
async function checkReviews(browser, preview, mobile, herpsOnly, alternateHost = false) {
  const primary = 'https://cmbirds.org/';
  const parent = 'https://' + (process.env.ATLAS_TEST_PARENT || 'ericlaslo.com') + '/birds/';
  const home = mobile !== alternateHost ? parent : primary;
  const layout = mobile ? 'phone' : 'desktop';
  const context = await browser.newContext({
    viewport: mobile ? { width: 360, height: 800 } : { width: 1366, height: 820 },
    isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  context.on('weberror', e => errors.push(e.error().message));
  context.setDefaultTimeout(60000);
  let reviewsLoaded = 0;
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const base = [primary, parent].find(root => url.href.startsWith(root));
    if (!base) {
      external.push(url.href);
      return route.abort();
    }
    const file = url.href.slice(base.length).split('?')[0];
    if (file === 'assets/analytics.js') return route.fulfill({ contentType: 'text/javascript', body: '' });
    if (file.startsWith('atlas/')) requests.add(file.slice(6));
    else if (file !== 'assets/contact.js') {
      assert.ok(route.request().isNavigationRequest(), 'Unexpected review download ' + file);
      assert.equal(route.request().headers().referer, undefined);
      reviewsLoaded++;
    }
    const response = await context.request.get(new URL(preview).origin + url.pathname + url.search, { maxRedirects: 0 });
    if (!response.ok()) errors.push(response.status() + ' ' + url.href);
    await route.fulfill({ response });
    await response.dispose();
  });
  const page = await context.newPage();
  const taxonomy = 'Taxonomy Review', literature = 'Literature review';
  async function card(layer, record, gbif, expected, classic = false) {
    const params = new URLSearchParams({ layer, record });
    if (gbif) params.set('gbif', gbif);
    if (classic) params.set('layout', 'classic');
    const vp = layer.startsWith('paleontology-');
    const before = reviewsLoaded;
    const collection = vp ? 'paleo' : layer.startsWith('herps-') ? 'herps' : '';
    await page.goto(home + 'atlas/' + collection + '?' + params);
    await settle(page);
    assert.equal(await title(page), record);
    assert.equal(reviewsLoaded, before);
    const line = page.locator('#details .record-links > .review-links');
    assert.equal(await line.count(), expected.length ? 1 : 0, record);
    assert.deepEqual((await page.locator('#details .review-link').allTextContents()).sort(),
      expected.map(([label]) => label).sort());
    if (!expected.length) return;
    const source = collection ? 'GBIF occurrence' : 'View ORNIS record';
    assert.equal(await line.textContent(), expected[0][0] + ' · ' + source);
    assert.ok(await line.evaluate(nav => {
      const a = nav.firstElementChild, style = getComputedStyle(a);
      return nav.nextElementSibling.matches('.record-share-row') && !nav.querySelector('button, svg, img') &&
        style.borderTopWidth === '0px' && style.textDecorationLine === 'underline' &&
        parseFloat(style.fontSize) < 14 && nav.parentElement.scrollWidth <= nav.parentElement.clientWidth &&
        a.offsetTop === nav.lastElementChild.offsetTop;
    }));
    for (const [label, route] of expected) {
      const a = link(page, label);
      assert.equal(await a.getAttribute('href'), '../' + route);
      assert.equal(await a.evaluate(a => a.href), home + route);
      assert.equal(await a.getAttribute('target'), '_blank');
      assert.equal(await a.getAttribute('rel'), 'noopener noreferrer');
    }
    await line.evaluate(nav => { const panel = nav.closest('#details'); panel.scrollTop = panel.scrollHeight; });
    if (['S11606', '37', '84', '1159', 'P1772', '157098'].includes(record)) {
      await page.screenshot({ path: path.join(qa, [record, layer, layout].join('-') + '.png') });
    }
  }

  async function follow(label, gbif, returnToAtlas = true, herpsLayer) {
    const camera = () => page.evaluate(async () => {
      const map = await (await import(document.querySelector('script[type=module]').src)).ready;
      return [location.href, map.getZoom(), map.getCenter().toArray(), document.querySelector('#detail-title').textContent];
    });
    const before = await camera(), record = await title(page);
    const [review] = await Promise.all([page.waitForEvent('popup'), link(page, label).click()]);
    const opened = review.locator(label === taxonomy ? '.record[open]' : '#info[open]');
    await opened.waitFor();
    assert.equal(new URL(review.url()).searchParams.get('record'), record.replaceAll(' ', ''));
    assert.equal(await review.locator('.specimen-picker[open]').count(), 0);
    assert.equal(await review.evaluate(() => !window.opener && !document.referrer), true);
    if (label === literature) {
      assert.ok(await opened.locator('[data-do^="e:"]').count(), 'No study evidence');
      if (gbif) assert.ok((await opened.innerText()).includes('GBIF ' + gbif));
    } else if (herpsLayer) {
      const expectedUrl = home + 'research/herps/taxonomy/?' + new URLSearchParams({ record });
      assert.equal(review.url(), expectedUrl);
      if (record === '1727' || record === 'P1772') {
        await review.reload();
        await opened.waitFor();
        assert.equal(review.url(), expectedUrl);
      }
      assert.equal(await opened.locator('a.occurrence').getAttribute('href'), 'https://www.gbif.org/occurrence/' + gbif);
    } else if (gbif) assert.equal(await opened.getAttribute('data-specimen'), 'CMVP-' + gbif);
    else assert.ok((await opened.locator('.cat').innerText()).includes(record));
    const back = herpsLayer ? opened.locator('.rowfoot a.globe') : opened.locator('a[href*="atlas/"][href*="record="]').first();
    if (herpsLayer) assert.equal(await back.getAttribute('href'),
      home + 'atlas/herps?' + new URLSearchParams({ layer: herpsLayer, record }));
    if (returnToAtlas) {
      const [returned] = await Promise.all([review.waitForEvent('popup'), back.click()]);
      await returned.locator('#detail-title').waitFor();
      await settle(returned);
      assert.equal(await title(returned), record);
      if (herpsLayer) assert.equal(await link(returned, taxonomy).getAttribute('href'), await link(page, taxonomy).getAttribute('href'));
      if (gbif) assert.equal(await link(returned, 'GBIF occurrence').getAttribute('href'),
        'https://www.gbif.org/occurrence/' + gbif);
      await returned.close();
    }
    await review.close();
    assert.deepEqual(await camera(), before);
  }

  try {
    if (herpsOnly) {
      const samples = [
        ['1727', '785960482', 'alcohol'], ['P1772', '786176907', 'syntypes-paratypes'],
        ['3312', '785967935', 'types'],
        ['3283', '785967623', 'syntypes-paratypes'], ['157606', '1143471717', 'alcohol'],
        ['157098', '1143472177', 'skeleton'], ['158061', '1143472904', 'formalin'],
        ['30132', '786092330', 'shell'], ['158189', '1143472988', 'partial'],
        ['6256', '785980463', 'cleared'], ['16515', '786032735', 'skull'],
        ['157696', '1143471722', 'dry'], ['5014', '785974571', 'mount'],
        ['P2504', '786181778', 'other'], ['R198', '786178940', 'types'],
        ['S5724', '786201004', 'alcohol'], ['39612', '786125653', 'syntypes-paratypes'],
        ['21462', '786058180', 'alcohol'],
      ];
      for (const [record, gbif, group] of samples) {
        if (alternateHost && !['1727', 'P1772', '157098'].includes(record)) continue;
        const layer = 'herps-' + group;
        const route = 'research/herps/taxonomy/?' + new URLSearchParams({ record });
        await card(layer, record, null, [[taxonomy, route]]);
        if (record === '157098') assert.ok(await page.locator('.unmapped-position').isVisible());
        await follow(taxonomy, gbif, true, layer);
        console.log('PASS Herps review round trip', home, layout, layer, record);
      }
      return;
    }
    await card('skeletons', 'S11606', null, [[taxonomy, 'research/avilist/?record=S11606'], [literature, 'research/literature/?record=S11606']]);
    await follow(taxonomy);
    await follow(literature);
    await card('paleontology-types', '37', null, [[taxonomy, 'research/vp/mammals/?record=37']]);
    await follow(taxonomy, '1271928605');
    await card('paleontology-types', '84', null, [[literature, 'research/vp/literature/?record=84']]);
    await follow(literature, '1271928639');
    await card('paleontology-types', '1159', '1271968507', [
      [taxonomy, 'research/vp/mammals/?record=1159&gbif=1271968507'],
      [literature, 'research/vp/literature/?record=1159&gbif=1271968507'],
    ]);
    await follow(taxonomy, '1271968507');
    await follow(literature, '1271968507');
    await card('paleontology-teeth', '1159', '1271929670', [[taxonomy, 'research/vp/mammals/?record=1159&gbif=1271929670']]);
    await follow(taxonomy, '1271929670', false);
    await card('paleontology-jaw', '1589 A', null, [
      [taxonomy, 'research/vp/mammals/?record=1589A'], [literature, 'research/vp/literature/?record=1589A'],
    ], true);
    await follow(literature, '1271930220');
    await card('paleontology-other', '29891', null, [[literature, 'research/vp/literature/?record=29891&gbif=1271957495']]);
    await follow(literature, '1271957495');
    await card('paleontology-teeth', '4267', '1271933055', []);
    await card('paleontology-teeth', '4267', '1271978613', [[taxonomy, 'research/vp/mammals/?record=4267&gbif=1271978613']]);
    await card('paleontology-skeleton', '1', null, []);
    await card('mammals-other', '36290', null, []);
    for (const [layer, id] of [['skins', 'P11606'], ['eggs', 'E841'], ['types', 'E841'],
      ['fluids', 'A103'], ['flatskins', 'F1'], ['nests', 'N121'], ['misc', 'R1']]) {
      await card(layer, id, null, [[taxonomy, 'research/avilist/?record=' + id]]);
    }
    console.log('PASS review links, membership, layout and round trips on', home, layout);
  } finally {
    await context.close();
  }
}

async function checkBirdHistogram(page, mobile) {
  assert.ok(await page.isHidden('#timeline'));
  await page.click('#year-toggle');
  const bar = await page.locator('#year-bars').boundingBox();
  const start = Number(await page.inputValue('#year-from'));
  const end = Number(await page.inputValue('#year-to'));
  const x = bar.x + (1917.5 - start) * bar.width / (end - start + 1);
  if (mobile) await page.touchscreen.tap(x, bar.y + 5);
  else await page.mouse.move(x, bar.y + 5);
  const result = await page.evaluate(() => {
    const number = text => Number(text.replaceAll(',', ''));
    const shapes = [...document.querySelectorAll('#year-stacks path')];
    const bin = 1917 - Number(document.querySelector('#year-from').value);
    const rows = [...document.querySelectorAll('.year-categories div')];
    const colors = rows.every(row => {
      const name = row.firstChild.textContent;
      const swatch = getComputedStyle(row, '::before').backgroundColor;
      const chip = [...document.querySelectorAll('.layer')].find(label => label.querySelector('input').ariaLabel === name);
      return chip?.querySelector('.shape').style.backgroundColor === swatch &&
        shapes.some(path => getComputedStyle(path).fill === swatch && path.getAttribute('d').includes('M' + bin + '.'));
    });
    const counts = rows.map(row => number(row.querySelector('b').textContent));
    return { colors, counts, total: document.querySelector('#year-tip strong').textContent };
  });
  assert.ok(result.colors && result.counts.length > 1, 'Each category matches its chip and segment of the 1917 stack');
  const sum = result.counts.reduce((a, b) => a + b, 0);
  assert.equal(result.total, '1917 · ' + sum.toLocaleString('en-US') + ' mapped');
  await page.keyboard.press('Escape');
  await page.click('#year-close');
}

async function checkTimeline(browser, base, mobile, useClassic) {
  const page = await browserPage(browser, base + '?layer=eggs' + (useClassic ? '&layout=classic' : ''), mobile);
  const control = id => page.locator('#' + id);
  const click = id => mobile ? control(id).tap() : control(id).click();
  const text = id => control(id).textContent();
  const value = id => control(id).inputValue();
  async function edit(id, year) {
    await control(id).fill(String(year));
    await control(id).press('Enter');
  }
  try {
    assert.deepEqual(await page.evaluate(async () => {
      const url = new URL('collections.js', document.querySelector('script[type=module]').src);
      const { collectionYear } = await import(url);
      return ['', '15 January', '1?98', '9/11/03', '1560', '9999', '1980-1981', '1911/1915',
        'ca.1909', '/1898-08', '1938 >', '1897?', '9/1940?', 'Spr1931', '1942-07-20/1942-07-22',
        '4/4-5/1933', 'year 1881, day 22'].map(collectionYear);
    }), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1897, 1940, 1931, 1942, 1933, 1881]);
    assert.ok(await control('timeline').isHidden());
    assert.equal(await control('year-toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('#year-stacks path').count(), 0);
    const before = await mapView(page);
    await click('year-toggle');
    assert.ok(await control('timeline').isVisible());
    assert.equal(await control('year-toggle').getAttribute('aria-expanded'), 'true');
    assert.ok(await control('year-marker').isHidden());
    assert.equal(await page.locator('.year-fields').getByText('Collection year').count(), 0);
    assert.ok(await control('year-undated').isChecked());
    assert.equal(await text('year-count'), '3 mapped');
    const tools = page.locator('.map-tools');
    assert.deepEqual(await tools.locator('button').evaluateAll(buttons => buttons.map(button => button.id)),
      ['reset-view', 'share-view', 'year-toggle', 'zoom-in', 'zoom-out']);
    assert.equal(await tools.getByRole('group', { name: 'Map controls' }).locator('button').count(), 3);
    assert.equal(await tools.getByRole('group', { name: 'Map zoom' }).locator('button').count(), 2);
    await click('year-toggle');
    assert.ok(await control('timeline').isHidden());
    assert.deepEqual(await mapView(page), before, 'Closing the clock preserves the map canvas and camera');
    await click('year-toggle');
    assert.deepEqual(await mapView(page), before, 'Opening the clock leaves the map canvas and camera unchanged');
    assert.equal(await text('year-count'), '3 mapped');
    assert.equal(await text('undated-count'), '(2)');
    assert.equal(await value('year-from'), '1908');
    assert.equal(await control('year-low').getAttribute('aria-valuemin'), '1908');
    const sources = () => page.evaluate(async () => {
      const map = await (await import(document.querySelector('script[type=module]').src)).ready;
      const counts = [];
      for (const id of ['catalogue', 'year-catalogue']) {
        const source = map.getSource(id);
        if (source) counts.push((await source.getData()).features.reduce((sum, f) => sum + f.properties.count, 0));
      }
      return counts;
    });
    assert.deepEqual(await sources(), [3]);
    for (const size of mobile ? [[320, 568], [844, 390], [568, 320], [667, 375], [390, 844]] : [[1366, 820]]) {
      await page.setViewportSize({ width: size[0], height: size[1] });
      assert.ok(await page.evaluate(() => {
        const box = id => document.getElementById(id).getBoundingClientRect();
        const scale = box('map-scale'), zoom = box('zoom-in'), clock = box('year-toggle');
        const buttons = [...document.querySelectorAll('.map-tools button, #year-close')];
        const reachable = buttons.every(button => {
          const rect = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        });
        return document.documentElement.scrollWidth <= document.documentElement.clientWidth && box('timeline').bottom <= innerHeight &&
          box('timeline').top >= zoom.bottom && box('year-low').left >= 0 && box('year-high').right <= innerWidth &&
          box('year-close').left >= box('year-to').right && clock.left > box('share-view').right &&
          zoom.width < box('reset-view').width && document.querySelector('.year-rail').offsetHeight === 1 &&
          reachable && zoom.left >= scale.right && (zoom.top >= clock.bottom || scale.left >= clock.right);
      }), 'Timeline fits ' + size);
    }
    await edit('year-to', 1940);
    assert.equal(await text('map-count'), '1 record shown');
    await settle(page);
    assert.deepEqual(await sources(), [3, 1], 'Keep the unfiltered map and just one filtered source');
    assert.ok(!await control('year-undated').isChecked());
    assert.ok(await control('random-record').isDisabled());
    await edit('year-from', 1890);
    const pathBefore = await page.locator('#year-bars path').first().getAttribute('d');
    assert.ok(pathBefore);
    const bar = await control('year-bars').boundingBox();
    const earliest = Number(await control('year-low').getAttribute('aria-valuemin'));
    assert.equal(earliest, 1890, 'Explicit earlier year expands the time scale');
    const years = Number(await control('year-high').getAttribute('aria-valuemax')) - earliest + 1;
    const x = y => bar.x + (y - earliest + .5) * bar.width / years;
    await page.mouse.move(x(1908), bar.y + 2);
    assert.equal(await page.locator('#year-tip strong').textContent(), '1908 · 1 mapped');
    assert.equal(await page.locator('.year-categories div').textContent(), 'Eggs1');
    const eggColor = await page.locator('label:has(input[name=eggs]) .shape').evaluate(s => s.style.backgroundColor);
    assert.equal(await page.locator('.year-categories div').evaluate(row => getComputedStyle(row, '::before').backgroundColor), eggColor);
    assert.equal(await page.locator('#year-stacks path').evaluate(path => getComputedStyle(path).fill), eggColor);
    if (mobile) await page.touchscreen.tap(x(1950), bar.y + 5);
    else await page.mouse.click(x(1950), bar.y + 5);
    const heading = page.locator('#year-tip strong');
    assert.equal(await heading.textContent(), '1950 · 0 mapped');
    await page.getByRole('button', { name: 'Inspect previous year' }).click();
    assert.equal(await heading.textContent(), '1949 · 0 mapped');
    await page.getByRole('button', { name: 'Inspect next year' }).click();
    assert.equal(await heading.textContent(), '1950 · 0 mapped');
    assert.equal(await value('year-to'), '1940', 'Inspecting an excluded year leaves the range intact');
    await control('year-chart').press('Home');
    assert.equal(await heading.textContent(), '1890 · 0 mapped');
    await control('year-chart').press('ArrowRight');
    assert.equal(await heading.textContent(), '1891 · 0 mapped');
    await control('year-chart').press('Escape');
    assert.ok(await control('year-tip').isHidden());
    // Move the whole selection, pausing before release to check that the map
    // does not rebuild on every pointer move.
    const session = mobile && await page.context().newCDPSession(page);
    const touch = (type, year) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: year ? [{ x: x(year), y: bar.y + bar.height + 2 }] : [],
    });
    if (mobile) {
      await touch('touchStart', 1915);
      await touch('touchMove', 1945);
    } else {
      await page.mouse.move(x(1915), bar.y + bar.height + 2);
      await page.mouse.down();
      await page.mouse.move(x(1945), bar.y + bar.height + 2, { steps: 5 });
    }
    await page.waitForFunction(() => document.querySelector('#year-count').textContent === '0 mapped');
    assert.equal(await text('map-count'), '1 record shown');
    if (mobile) await touch('touchEnd');
    else await page.mouse.up();
    assert.equal(await text('map-count'), '0 records shown');
    assert.equal(await value('year-from'), '1920');
    assert.equal(await value('year-to'), '1970');
    assert.equal(await page.locator('#year-bars path').first().getAttribute('d'), pathBefore);
    await clickPoint(page, [-79.948, 40.445], mobile);
    assert.ok(await control('details').isHidden(), 'The original marker cannot be picked while filtered out');
    const handle = await control('year-low').boundingBox();
    const mid = handle.x + handle.width / 2;
    await page.mouse.move(mid, handle.y + handle.height / 2);
    await page.mouse.down();
    await page.mouse.move(mid - 12 * bar.width / years, handle.y + handle.height / 2);
    await page.mouse.up();
    assert.equal(await value('year-from'), '1908');
    assert.equal(await text('map-count'), '1 record shown');
    await clickPoint(page, [-79.948, 40.445], mobile);
    assert.equal(await title(page), 'E1234', 'Picking a filtered marker uses the current locations');
    const selectedYear = page.locator('#year-ticks .selected-year');
    assert.equal(await selectedYear.textContent(), '1908');
    const marker = await control('year-marker').boundingBox();
    assert.ok(Math.abs(marker.x + marker.width / 2 - x(1908)) < 1, 'Highlight is centered over the record year');
    assert.equal(await value('year-to'), '1970', 'Opening the card leaves the interval unchanged');
    await edit('year-to', 1908);
    assert.equal(await page.locator('#year-clip rect').getAttribute('width'), '1');
    await control('year-high').press('ArrowRight');
    assert.equal(await value('year-to'), '1909');
    await control('year-low').press('ArrowRight');
    assert.equal(await text('map-count'), '0 records shown');
    assert.ok(await control('details').isHidden());
    assert.ok(await control('year-marker').isHidden());
    await click('year-undated');
    assert.equal(await text('map-count'), '2 records shown');
    await settle(page);
    assert.deepEqual(await sources(), [3, 2]);
    await click('year-close');
    assert.ok(await control('timeline').isHidden());
    assert.equal(await control('year-toggle').getAttribute('aria-expanded'), 'false');
    await settle(page);
    assert.deepEqual(await sources(), [3], 'Reset releases the second source');
    await clickPoint(page, [-79.948, 40.445], mobile);
    assert.equal(await title(page), 'E1234', 'The original marker works again after reset');
    await click('year-toggle');
    assert.equal(await selectedYear.textContent(), '1908', 'Reopening restores the highlight of the open card');
    await page.locator('#details .close').click();
    assert.ok(await control('year-marker').isHidden());
    await edit('year-from', 1909);
    await edit('year-to', 1909);
    await click('year-undated');
    await enterSearch(page, 'Turdus');
    await settle(page);
    assert.deepEqual(await sources(), [2], 'Search invalidates the earlier view');
    assert.equal(await text('map-count'), '3 matches · 2 mapped');
    assert.equal(await text('year-count'), '2 mapped');
    await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
    await click('share-view');
    const url = await page.evaluate(() => window.copied);
    assert.ok(url.includes('years=1909-1909') && url.includes('undated=1'));
    await page.goto(url);
    await settle(page);
    assert.equal(await value('year-from'), '1909');
    assert.equal(await text('map-count'), '3 matches · 2 mapped');
    await click('year-undated');
    assert.equal(await text('map-count'), '0 matches');
    await click('year-toggle');
    assert.ok(await control('timeline').isHidden());
    assert.equal(await text('map-count'), '4 matches · 3 mapped');
    assert.deepEqual(await enabledLayers(page), ['eggs']);
    await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.copied = text; }; });
    await click('share-view');
    const closed = await page.evaluate(() => window.copied);
    assert.ok(closed.includes('timeline=off') && !closed.includes('years='));
    await page.goto('about:blank');
    await page.goto(closed);
    await settle(page);
    assert.ok(await control('timeline').isHidden());
    await click('year-toggle');
    const results = control('details').locator('.chooser-item');
    await results.filter({ hasText: 'E1234' }).click();
    assert.equal(await selectedYear.textContent(), '1908', 'A card opened from search highlights its year');
    assert.equal(await text('year-count'), '3 mapped');
    await page.getByRole('button', { name: 'Back to search results' }).click();
    assert.ok(await control('year-marker').isHidden());
    await results.filter({ hasText: 'E0007-A' }).click();
    assert.equal(await title(page), 'E0007-A');
    assert.ok(await control('year-marker').isHidden(), 'An undated record never marks a year');
    await click('clear-search');
    assert.equal(await value('year-from'), '1908');
    assert.ok(await control('year-undated').isChecked());
    await edit('year-to', 1908);
    await enterSearch(page, 'E1234');
    assert.equal(await title(page), 'E1234');
    assert.equal(await selectedYear.textContent(), '1908');
    await edit('year-from', 1907);
    await edit('year-to', 1907);
    assert.equal(await text('map-count'), '0 matches');
    assert.equal(await control('details').locator('.record-layer').count(), 0);
    await click('clear-search');
    await edit('year-to', 1911);
    await page.locator('input[name=skins]').evaluate(input => input.click());
    assert.equal(await text('year-count'), '2 mapped');
    assert.equal(await text('map-count'), '2 records shown');
    assert.equal(await page.locator('#year-stacks path').count(), 2);
    assert.notEqual(await page.locator('#year-bars path').first().getAttribute('d'), pathBefore);
    await click('year-toggle');
    assert.deepEqual((await enabledLayers(page)).sort(), ['eggs', 'skins']);
    await click('year-toggle');
    await page.locator('input[name=eggs]').evaluate(input => input.click());
    assert.equal(await value('year-from'), '1911', 'A layer change updates the automatic lower limit');
    await page.locator('input[name=eggs]').evaluate(input => input.click());
    await enterSearch(page, 'Apus apus');
    assert.equal(await value('year-from'), '1911', 'Search sets the start before any date is chosen');
    assert.equal(await page.locator('#year-stacks path').count(), 1);
    await click('clear-search');
    assert.equal(await value('year-from'), '1908');
    console.log('PASS collection years', mobile ? 'phone' : 'desktop', useClassic ? 'classic' : 'floating');
  } finally {
    await page.context().close();
  }
}

async function main() {
  const [prod, demo] = await Promise.all([serve(false), serve(true)]);
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const executablePath = process.env.ATLAS_BROWSER || (fs.existsSync(edge) ? edge : undefined);
  const browser = await chromium.launch({ executablePath, headless: true, args: [
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking',
    '--disable-component-update', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  ] });
  try {
    const layouts = process.argv.slice(2);
    if (!layouts.length) layouts.push('geography', 'floating', 'classic', 'collections', 'random', 'herps', 'timeline');
    assert.ok(layouts.every(layout => ['geography', 'floating', 'classic', 'collections', 'random', 'locations', 'reviews', 'herps', 'herps-reviews', 'herps-index', 'timeline'].includes(layout)));
    const privateUrl = layouts.some(layout => ['locations', 'reviews', 'herps-reviews', 'herps-index'].includes(layout)) ? await serve(false, true) : null;
    await checkDiscovery(browser, prod);
    if (layouts.includes('collections')) await checkCollectionLinks(browser, demo);
    if (layouts.includes('floating') || layouts.includes('random')) {
      await checkStartupLoading(browser, prod, 'birds');
      await checkStartupLoading(browser, prod, 'herps');
    }
    for (const layout of layouts) {
      qa = path.join(qaRoot, layout);
      fs.mkdirSync(qa, { recursive: true });
      for (const mobile of [false, true]) {
        if (layout === 'timeline') {
          for (const useClassic of [false, true]) await checkTimeline(browser, demo, mobile, useClassic);
          continue;
        }
        if (layout === 'herps-index') {
          await checkHerpsIndex(browser, mobile ? privateUrl : prod, mobile);
          continue;
        }
        if (layout === 'herps') {
          if (!layouts.includes('floating') && !layouts.includes('classic')) {
            const page = await browserPage(browser, demo + (mobile ? '?layout=classic' : ''), mobile);
            await checkHerps(page);
            await checkMammalFixtures(page);
            await page.context().close();
          }
          await checkHerpsTypes(browser, prod, mobile);
          continue;
        }
        if (layout === 'reviews' || layout === 'herps-reviews') {
          await checkReviews(browser, mobile ? privateUrl : prod, mobile, layout === 'herps-reviews');
          if (layout === 'herps-reviews') await checkReviews(browser, privateUrl, mobile, true, true);
          continue;
        }
        if (layout === 'locations') {
          await checkLocations(browser, prod, mobile, false);
          await checkLocations(browser, privateUrl, mobile, true);
          continue;
        }
        if (layout === 'random') {
          for (const classic of [false, true]) {
            const page = await browserPage(browser, demo + (classic ? '?layout=classic' : ''), mobile);
            await checkRandomRecords(page, mobile, classic);
            await page.context().close();
          }
          console.log('PASS random records in both layouts on', mobile ? 'phone' : 'desktop');
          continue;
        }
        if (layout === 'geography') {
          const page = await browserPage(browser, demo, mobile);
          await checkGeography(page);
          await page.context().close();
          console.log('PASS regional geography on', mobile ? 'phone' : 'desktop');
          continue;
        }
        if (layout === 'collections') {
          await checkCollections(browser, demo, true, mobile);
          await checkCollections(browser, prod, false, mobile);
          continue;
        }
        for (const [url, check] of [[prod, production], [demo, fixtures]]) {
          const page = await browserPage(browser, url + (layout === 'classic' ? '?layout=classic' : ''), mobile);
          if (check === production && layout === 'floating') {
            await checkProductionMammals(page, mobile);
            console.log('PASS Mammals search, shared links and collection controls on', mobile ? 'phone' : 'desktop');
            await checkSharedMapView(page, prod);
            console.log('PASS Hawaii map view links and Palmer selections on', mobile ? 'phone' : 'desktop');
            await page.goto(prod);
            await settle(page);
          }
          await check(page, mobile);
          if (check === production && layout === 'floating' && !mobile) {
            await checkProductionBirds(page, prod);
            await checkBirdLocalities(page, prod);
            await checkBirdDistanceLimit(page);
            await page.goto(prod);
            await settle(page);
            await checkProductionHerps(page);
          }
          await page.context().close();
          console.log('PASS', layout, check.name, mobile ? 'phone' : 'desktop', 'direct visit, refresh and interactions');
        }
      }
    }
    assert.deepEqual(external, [], 'Off-origin request attempted');
    assert.deepEqual(errors, [], 'Browser, CSP or HTTP error');
    assert.ok([...requests].some(name => /^basemap\/relief\/.*\.webp$/.test(name)), 'Missing local relief tiles');
    assert.ok([...requests].some(name => /^_cache\/records-[a-f0-9]{24}\/records\.json$/.test(name)), 'Missing versioned records');
    if (layouts.some(layout => !['geography', 'herps-index'].includes(layout))) assert.ok(requests.has('art/wikipedia-w.svg'));
    for (const name of ['vendor/maplibre-gl.js', 'vendor/maplibre-gl-worker.js', 'art/atlas-icon.svg',
      'basemap/style.js', 'basemap/world.geojson', 'basemap/labels.geojson']) {
      assert.ok(requests.has(name), 'Missing local resource ' + name);
    }
    if (layouts.includes('geography')) {
      assert.ok(requests.has('basemap/tiles/index.json'));
      assert.ok([...requests].some(name => /^basemap\/tiles\/[a-f0-9]{24}\.json\.gz$/.test(name)));
      assert.ok([...requests].some(name => name.startsWith('basemap/relief/5/')));
    }
    console.log('PASS local resources only (' + requests.size + ' paths), no browser errors. Screenshots in .local/qa/');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  for (const server of servers) server.kill();
});
