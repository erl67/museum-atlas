/* Offline release acceptance checks. Run after building production and fixtures. */
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const qa = path.join(root, '.local', 'qa');
const servers = [];
const errors = [];
const external = [];
const requests = new Set();
const shortName = s => s.replace(/^.*\/birds\/atlas\//, '');

function serve(demo) {
  const launcher = process.platform === 'win32' ? 'py' : 'python3';
  const python = process.env.ATLAS_PYTHON || execFileSync(launcher, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
  const server = spawn(python, ['atlas.py', 'preview', '--port', '0', ...(demo ? ['--demo'] : [])],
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
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', e => console.error('CSP blocked ' + e.blockedURI));
  });
  assert.equal((await page.goto(url)).status(), 200);
  await settle(page);
  assert.equal(page.url(), url);
  assert.equal((await page.reload()).status(), 200);
  await settle(page);
  return page;
}

async function settle(page) {
  await page.evaluate(async () => {
    const map = await (await import('./app.js')).ready;
    const nextIdle = map.once('idle');
    map.triggerRepaint();
    await nextIdle;
  });
}

async function clickPoint(page, point, mobile = false, zoom = 14) {
  const pixel = await page.evaluate(async ({ point, zoom }) => {
    const map = await (await import('./app.js')).ready;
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
const enabledLayers = page => page.locator('#layers input:checked').evaluateAll(inputs => inputs.map(input => input.name));

async function checkLayerRow(page) {
  assert.equal(await page.locator('.masthead #layers').evaluate(fieldset => {
    const { left, right } = fieldset.getBoundingClientRect();
    const rows = new Set([...fieldset.querySelectorAll('.layer')].map(label => label.getBoundingClientRect().top));
    const hexagon = fieldset.querySelector('.shape.taxidermy');
    const hexagonStyle = getComputedStyle(hexagon);
    return rows.size === 1 && fieldset.scrollWidth <= fieldset.clientWidth &&
      left >= 0 && right <= innerWidth && Math.abs((left + right) / 2 - innerWidth / 2) <= 1 &&
      hexagon.getBoundingClientRect().width > 0 && hexagonStyle.clipPath !== 'none';
  }), true, 'The layer controls fit in one centered header row with the taxidermy hexagon');
}

async function production(page, mobile) {
  const data = JSON.parse(fs.readFileSync(path.join(root, 'dist/data/records.json'), 'utf8'));
  assert.equal(data.mode, 'production');
  const count = ['eggs', 'skins', 'taxidermy', 'types'].reduce((n, id) => n + data.layers[id].records.length, 0);
  assert.equal(await page.locator('#map-count').textContent(), count.toLocaleString('en-US') + (count === 1 ? ' record shown' : ' records shown'));
  assert.equal(await page.locator('#demo-label').isVisible(), false);
  await checkLayerRow(page);
  if (mobile) {
    const viewport = page.viewportSize();
    for (const width of [320, 375, 520]) {
      await page.setViewportSize({ ...viewport, width });
      await checkLayerRow(page);
    }
    await page.setViewportSize(viewport);
    await settle(page);
  }
  assert.equal(await page.evaluate(async () => {
    const map = await (await import('./app.js')).ready;
    return map.getProjection().type;
  }), 'globe');
  await page.screenshot({ path: path.join(qa, mobile ? 'production-phone.png' : 'production-desktop.png') });
  await page.getByRole('button', { name: 'Map guide', exact: true }).click();
  assert.equal(await page.getByRole('dialog').isVisible(), true);
  assert.match(await page.locator('#guide').innerText(), /Read a location\s+Records can use an approximate locality/);
  await page.getByRole('button', { name: 'Close map guide' }).click();
  const record = data.layers.eggs.records.find(r => r.id === 'E1234');
  if (record) {
    await clickPoint(page, record.point, mobile);
    const chooser = page.getByRole('button', { name: /^Eggs\b.*\bE1234$/ });
    if (await chooser.count()) await chooser.click();
    assert.equal(await title(page), 'E1234');
    assert.equal(await link(page, 'View egg slip').getAttribute('href'), 'https://ericlaslo.com/birds/eggs/E1234');
    assert.equal(new URL(await link(page, 'Search Wikipedia').getAttribute('href')).searchParams.get('search'), 'Tityra inquisitor');
    await page.getByRole('button', { name: 'Close record panel' }).click();
  }
  const taxidermy = layer(page, 'Taxidermy');
  assert.equal(await taxidermy.isChecked(), true);
  await taxidermy.uncheck();
  const mounts = data.layers.taxidermy.records;
  assert.equal(await page.locator('#map-count').textContent(), (count - mounts.length).toLocaleString('en-US') + ' records shown');
  await taxidermy.check();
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
  await taxidermy.uncheck();
  assert.equal(await panel.isVisible(), false);
  await taxidermy.check();

  const types = layer(page, 'Types');
  assert.equal(await types.locator('..').locator('.layer-count').textContent(), '534');
  const approximateType = data.layers.types.records.find(record => record.id === 'P143356');
  await clickPoint(page, approximateType.point, mobile, 11);
  const typeChoice = panel.getByRole('button', { name: /^Types\b.*\bP143356$/ });
  if (await typeChoice.count()) await typeChoice.click();
  assert.equal(await title(page), 'P143356');
  assert.match(await panel.innerText(), /Original locality\s+Cedral/);
  assert.match(await panel.innerText(), /County\s+Cozumel/);
  assert.match(await panel.innerText(), /Approximate position · County approximation/);
  await page.screenshot({ path: path.join(qa, mobile ? 'types-phone.png' : 'types-desktop.png') });
  await page.getByRole('button', { name: 'Close record panel' }).click();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

  if (!mobile) {
    const rings = [];
    for (const [id, count] of [['E2460', 2], ['E4968', 6]]) {
      const { point } = data.layers.eggs.records.find(record => record.id === id);
      await clickPoint(page, point);
      assert.equal(await title(page), 'Shared location (' + count + ')');
      rings.push(await page.evaluate(async point => {
        const map = await (await import('./app.js')).ready;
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
      const map = await (await import('./app.js')).ready;
      const hits = map.queryRenderedFeatures(map.project(point), { layers: ['specimens'] });
      return hits.find(hit => hit.properties.key === point.join(',')).layer.layout['icon-size'];
    }, amazon);
    await clickPoint(page, amazon, mobile, 6);
    assert.equal(await title(page), 'Shared location (35)');
    const sharedSize = await amazonMarkerSize();
    await page.getByRole('button', { name: 'Close record panel' }).click();
    await page.screenshot({ path: path.join(qa, 'amazon-shared-marker.png') });
    await types.uncheck();
    await settle(page);
    const singleSize = await amazonMarkerSize();
    assert.ok(singleSize > 0 && sharedSize >= 2 * singleSize, 'A 35-record marker has visibly greater diameter');
    await types.check();

    const islandRecord = data.layers.types.records.find(r => r.id === 'P22963');
    const land = await page.evaluate(async point => {
      const map = await (await import('./app.js')).ready;
      map.jumpTo({ center: point, zoom: 12 });
      const idle = map.once('idle');
      map.triggerRepaint();
      await idle;
      return map.queryRenderedFeatures(map.project(point), { layers: ['detailed-land', 'minor-islands'] }).length;
    }, islandRecord.point);
    assert.ok(land > 0, 'The San Benito Islands render under the catalogue position');
    await page.screenshot({ path: path.join(qa, 'san-benito-islands.png') });

    const layers = await page.evaluate(async () => {
      const map = await (await import('./app.js')).ready;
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
  await checkLayerLinks(page, mounts.length + data.layers.eggs.records.length, mounts.length, count);
  const plover = data.layers.eggs.records.find(record => record.id === 'E3251');
  await checkSharedNames(page, mobile, plover.point);
  await checkSharing(page, mobile, texas, antarctica);
}

async function checkLayerLinks(page, eggsAndMounts, mounts, total) {
  const atlasUrl = page.url();
  const url = new URL(atlasUrl);
  url.searchParams.set('layer', 'taxidermy');
  assert.equal((await page.goto(url.href)).status(), 200);
  await settle(page);
  assert.deepEqual(await enabledLayers(page), ['taxidermy']);
  assert.equal(await page.locator('#map-count').innerText(), mounts.toLocaleString('en-US') + ' records shown');
  assert.equal(await page.locator('#details').isVisible(), false);
  await layer(page, 'Eggs').check();
  assert.equal(await page.locator('#map-count').innerText(), eggsAndMounts.toLocaleString('en-US') + ' records shown');
  assert.equal((await page.reload()).status(), 200);
  await settle(page);
  assert.deepEqual(await enabledLayers(page), ['taxidermy']);

  url.searchParams.set('layer', 'unknown');
  assert.equal((await page.goto(url.href)).status(), 200);
  await settle(page);
  assert.deepEqual(await enabledLayers(page), ['eggs', 'skins', 'taxidermy', 'types']);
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
  await panel.getByRole('button', { name: 'Close record panel' }).click();
}

async function checkSharing(page, mobile, record, antarctica) {
  const atlasUrl = page.url();
  const share = page.getByRole('button', { name: 'Share record', exact: true });
  await clickPoint(page, record.point, mobile);
  assert.equal(await share.count(), 0, 'The shared-location chooser has no share button');
  await page.getByRole('button', { name: /^Eggs\b.*\bE42$/ }).click();
  assert.equal(await share.getAttribute('title'), 'Share record');
  assert.equal(await share.evaluate(button => {
    const wikipedia = button.parentElement.querySelector('a');
    if (!wikipedia || wikipedia.textContent !== 'Search Wikipedia') return false;
    const icon = button.getBoundingClientRect();
    const link = wikipedia.getBoundingClientRect();
    return icon.left > link.right && Math.abs(icon.top - link.top) < 1;
  }), true, 'The share icon lines up to the right of Search Wikipedia');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await share.click();
  const copied = page.getByText('Record link copied', { exact: true });
  await copied.waitFor({ state: 'attached' });
  const sharedUrl = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  assert.deepEqual([...sharedUrl.searchParams], [['layer', 'eggs'], ['record', record.id]]);
  assert.equal(sharedUrl.origin + sharedUrl.pathname, atlasUrl);
  assert.equal((await page.goto(sharedUrl.href)).status(), 200);
  await settle(page);
  assert.equal(await title(page), record.id);
  assert.deepEqual(await enabledLayers(page), ['eggs', 'skins', 'taxidermy', 'types']);
  const inView = await page.evaluate(async point => {
    const map = await (await import('./app.js')).ready;
    const canvas = map.getCanvas().getBoundingClientRect();
    const card = document.getElementById('details').getBoundingClientRect();
    const visible = coordinates => {
      const pixel = map.project(coordinates);
      const x = canvas.left + pixel.x;
      const y = canvas.top + pixel.y;
      return x > canvas.left && x < canvas.right && y > canvas.top && y < canvas.bottom &&
        (x < card.left || x > card.right || y < card.top || y > card.bottom);
    };
    return {
      zoom: map.getZoom(),
      pin: visible(point),
      westTexas: visible([-106.6, 31.8]),
      kansas: visible([-98.6, 40]),
      northernMexico: visible([-102, 23.5]),
    };
  }, record.point);
  assert.ok(inView.zoom >= 2.5 && inView.zoom < 6, JSON.stringify(inView));
  assert.ok(inView.pin && inView.westTexas && inView.kansas && inView.northernMexico, JSON.stringify(inView));
  await share.scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(qa, mobile ? 'shared-texas-phone.png' : 'shared-texas-desktop.png') });

  const polarUrl = new URL(atlasUrl);
  polarUrl.search = new URLSearchParams({ layer: 'taxidermy', record: antarctica.id });
  assert.equal((await page.goto(polarUrl.href)).status(), 200);
  await settle(page);
  assert.equal(await title(page), antarctica.id);
  const polarView = await page.evaluate(async coordinates => {
    const map = await (await import('./app.js')).ready;
    const { x, y } = map.project(coordinates);
    const canvas = map.getCanvas().getBoundingClientRect();
    const card = document.getElementById('details').getBoundingClientRect();
    return {
      pinVisible: canvas.left + x < card.left || canvas.top + y < card.top,
      kmAcross80px: map.unproject([x - 40, y]).distanceTo(map.unproject([x + 40, y])) / 1000,
    };
  }, antarctica.point);
  assert.ok(polarView.pinVisible && polarView.kmAcross80px > 100 && polarView.kmAcross80px < 1000, JSON.stringify(polarView));
  await page.getByRole('button', { name: 'Close record panel' }).click();
  assert.deepEqual(await page.evaluate(async () => (await (await import('./app.js')).ready).getPadding()),
    { top: 0, bottom: 0, left: 0, right: 0 });

  sharedUrl.searchParams.set('record', 'missing');
  assert.equal((await page.goto(sharedUrl.href)).status(), 200);
  await settle(page);
  assert.equal(await page.locator('#details').isVisible(), false);
  assert.match(await page.locator('#notice').innerText(), /This shared record is unavailable/);
}

async function fixtures(page, mobile) {
  assert.equal(await page.locator('#demo-label').isVisible(), true);
  assert.deepEqual(await page.getByRole('checkbox').evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label'))),
    ['Eggs', 'Skins', 'Taxidermy', 'Types']);
  for (const name of ['Eggs', 'Skins', 'Taxidermy', 'Types']) assert.equal(await layer(page, name).isChecked(), true);
  const shared = [-79.948, 40.445];
  const sharedIcon = () => page.evaluate(async point => {
    const map = await (await import('./app.js')).ready;
    const markers = map.queryRenderedFeatures(map.project(point), { layers: ['specimens'] });
    return markers.find(marker => marker.properties.key === point.join(','))?.properties.icon;
  }, shared);
  await clickPoint(page, shared, mobile);
  assert.equal(await sharedIcon(), 'eggs-types-shared-2');
  const colors = await page.evaluate(async () => {
    const map = await (await import('./app.js')).ready;
    const { data, width, height } = map.getImage('eggs-types-shared-2').data;
    return [width / 2 - 5, width / 2 + 5].map(x => {
      const offset = (width * (height / 2) + x) * 4;
      return Array.from(data.slice(offset, offset + 4));
    });
  });
  assert.deepEqual(colors, [[174, 85, 54, 255], [35, 102, 83, 255]]);
  assert.equal(await title(page), 'Shared location (2)');
  const panel = page.locator('#details');
  const chooserTitle = panel.getByRole('heading', { name: 'Shared location (2)', exact: true });
  const titleSize = await chooserTitle.evaluate(title => parseFloat(getComputedStyle(title).fontSize));
  const rowSize = await panel.locator('.chooser-item').first().evaluate(row => parseFloat(getComputedStyle(row).fontSize));
  assert.ok(titleSize < rowSize, 'The shared title is smaller than the chooser rows');
  await panel.getByRole('button', { name: 'Eggs Turdus migratorius E1234', exact: true }).click();
  assert.equal(await title(page), 'E1234');
  assert.equal(await link(page, 'View egg slip').getAttribute('href'), 'https://ericlaslo.com/birds/eggs/E1234');
  assert.equal(await link(page, 'Collection database').getAttribute('href'), 'https://example.org/collection/E1234');
  assert.equal(new URL(await link(page, 'Search Wikipedia').getAttribute('href')).searchParams.get('search'), 'Turdus migratorius');
  await panel.getByRole('button', { name: 'All 2 records here' }).click();
  await panel.getByRole('button', { name: 'Types Buteo jamaicensis E1234', exact: true }).click();
  assert.equal(await link(page, 'Wikipedia article').getAttribute('href'), 'https://en.wikipedia.org/wiki/Red-tailed_hawk');
  assert.equal(await link(page, 'View egg slip').count(), 0);
  assert.equal(await link(page, 'Search Wikipedia').count(), 0);
  await layer(page, 'Types').uncheck();
  assert.equal(await panel.isVisible(), false);
  await clickPoint(page, shared, mobile);
  assert.equal(await sharedIcon(), 'eggs');
  assert.equal(await title(page), 'E1234');
  assert.equal(await link(page, 'View egg slip').count(), 1);
  await layer(page, 'Eggs').uncheck();
  await clickPoint(page, shared, mobile);
  assert.equal(await sharedIcon(), undefined);
  assert.equal(await panel.isVisible(), false);
  await layer(page, 'Types').check();
  await clickPoint(page, shared, mobile);
  assert.equal(await sharedIcon(), 'types');
  assert.equal(await link(page, 'View egg slip').count(), 0);
  assert.equal(await link(page, 'Wikipedia article').count(), 1);
  await layer(page, 'Eggs').check();
  await settle(page);
  assert.equal(await sharedIcon(), 'eggs-types-shared-2');
  await panel.getByRole('button', { name: 'Close record panel' }).click();
  await layer(page, 'Types').uncheck();
  await clickPoint(page, [-79.952, 40.446], mobile);
  assert.equal(await title(page), 'E0007-A');
  assert.match(await panel.innerText(), /Pittsburgh east bank/);
  assert.match(await panel.innerText(), /Approximate position · Locality\/town approximation/);
  assert.deepEqual(await panel.locator('dt').allTextContents(), ['Scientific name', 'Original locality']);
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
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click();
  await page.getByRole('button', { name: 'Reset world view', exact: true }).click();
  await clickPoint(page, shared, mobile, null);
  // The two Pittsburgh fixture markers nearly overlap at the world zoom.
  assert.match(await title(page), /^(E1234|E0007-A)$/);
  await panel.getByRole('button', { name: 'Close record panel' }).click();
  if (!mobile) {
    await page.evaluate(async () => {
      const map = await (await import('./app.js')).ready;
      map.jumpTo({ center: [179.8724, -51.5072], zoom: 1.5 });
    });
    await clickPoint(page, [-0.1276, 51.5072], mobile, null);
    assert.equal(await panel.isVisible(), false, 'A far-side record cannot be opened through the globe');
  }
  for (const name of ['Eggs', 'Skins', 'Taxidermy']) await layer(page, name).uncheck();
  assert.match(await page.locator('#notice').innerText(), /Select a layer in the header/);
  assert.equal(await page.locator('#map-count').innerText(), '0 records shown');
  await clickPoint(page, [-0.1276, 51.5072], mobile);
  assert.equal(await panel.isVisible(), false);
}

async function main() {
  fs.mkdirSync(qa, { recursive: true });
  const [prod, demo] = await Promise.all([serve(false), serve(true)]);
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const executablePath = process.env.ATLAS_BROWSER || (fs.existsSync(edge) ? edge : undefined);
  const browser = await chromium.launch({ executablePath, headless: true, args: [
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking',
    '--disable-component-update', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
  ] });
  try {
    for (const mobile of [false, true]) {
      for (const [url, check] of [[prod, production], [demo, fixtures]]) {
        const page = await browserPage(browser, url, mobile);
        await check(page, mobile);
        await page.context().close();
        console.log('PASS', check.name, mobile ? 'phone' : 'desktop', 'direct visit, refresh and interactions');
      }
    }
    assert.deepEqual(external, [], 'Off-origin request attempted');
    assert.deepEqual(errors, [], 'Browser, CSP or HTTP error');
    assert.ok([...requests].some(name => /^basemap\/relief\/.*\.webp$/.test(name)), 'Missing local relief tiles');
    for (const name of ['vendor/maplibre-gl-worker.js', 'basemap/world.geojson',
      'basemap/detail.geojson.gz', 'basemap/places.geojson.gz', 'data/records.json']) {
      assert.ok(requests.has(name), 'Missing local resource ' + name);
    }
    console.log('PASS local resources only (' + requests.size + ' paths), no browser errors. Screenshots in .local/qa/');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  for (const server of servers) server.kill();
});
