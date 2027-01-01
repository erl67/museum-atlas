// Offline only. Serve the built interface, the real shared module and small
// catalogue fixtures. DNS is disabled and no route is ever continued.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const demo = path.join(root, '.local/demo-site');
// Use the reserved example host in intercepted production-host tests.
const testDigest = require('node:crypto').createHash('sha256').update('example.com').digest('hex');
const testHost = source => source.replace(/(const secondaryHost = ["'])[a-f0-9]{64}/, '$1' + testDigest);
const sibling = fs.readdirSync(path.dirname(root)).find(name =>
  fs.existsSync(path.resolve(root, '..', name, 'publish_webpage.py')));
const analyticsPath = process.env.CMBIRDS_ANALYTICS ||
  path.join(process.env.CMBIRDS_WEBSITE || path.resolve(root, '..', sibling || 'website'), 'dist/assets/analytics.js');
const shared = testHost(fs.readFileSync(analyticsPath, 'utf8'));
const main = 'https://example.com/birds/atlas/';
const alias = 'https://cmbirds.org/atlas/';
const canonical = '/birds/atlas/';
const classic = canonical + 'classic/';
const script = 'https://gc.zgo.at/count.js';
const endpoint = 'https://cmbirds.goatcounter.com/count';
const secret = 'PRIVATE-marker';
const mock = () => {
  const gc = window.goatcounter;
  if (!gc.no_onload || !gc.no_events) throw Error('Uncontrolled tracker initialization');
  gc.filter = () => localStorage.getItem('skipgc') === 't';
  gc.get_data = v => ({ p: v.path, t: v.title, e: v.event, ns: v.no_session, b: 0,
    q: location.search, r: document.referrer, s: screen.width, extra: document.title });
  gc.count = v => {
    if (gc.filter()) return;
    const fields = Object.entries(gc.get_data(v)).filter(([, value]) => value !== false && value !== undefined);
    const url = gc.endpoint + '?' + new URLSearchParams(fields) + '&rnd=' + Math.random().toString(36).slice(2, 7);
    if (!navigator.sendBeacon?.(url)) new Image().src = url;
  };
};
const mockScript = '(' + mock + ')()';
const tracker = process.argv[2] ? fs.readFileSync(process.argv[2], 'utf8') : mockScript;
const registered = new Map([...shared.matchAll(/"(atlas-[a-z-]+)": "([^"]+)"/g)].map(m => [m[1], m[2]]));

function fixtures() {
  const catalogue = JSON.parse(fs.readFileSync(path.join(demo, 'data/records.json')));
  const egg = catalogue.layers.eggs.records[0];
  egg.sections = { 'Scientific details': secret };
  egg.publication = 'https://example.org/' + secret;
  catalogue.layers.taxidermy.records.push({ id: '00123', point: null, values: [] });
  for (let n = 0; n < 20; n++) {
    catalogue.layers.skins.records.push({ id: 'S99' + n, point: null, species: 'Example repeated', values: [] });
  }
  return catalogue;
}

async function harness(browser, base, { mobile = false, mode = '', real = false } = {}) {
  const context = await browser.newContext({
    serviceWorkers: 'block', userAgent: 'Offline QA', isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce',
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 840 },
  });
  const assets = new URL('../assets/analytics.js?v=4', base).href;
  const birds = base.includes('cmbirds.org');
  const domain = birds ? 'domain-cmbirds' : 'domain-secondary';
  const hits = [], errors = [], requests = [], expected = [];
  const catalogue = fixtures();
  let release, signal;
  const delayed = new Promise(resolve => { release = resolve; });
  const waiting = new Promise(resolve => { signal = resolve; });
  const body = mode === 'broken' ? mockScript + ';goatcounter.count=()=>{throw Error("blocked")}' : tracker;
  await context.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const fail = reason => { errors.push(reason); return route.abort(); };
    if (url.href === new URL('../assets/contact.js', base).href) {
      return route.fulfill({ path: path.join(path.dirname(analyticsPath), 'contact.js') });
    }
    if (url.href === assets || url.href === script) {
      requests.push(url.href);
      if (request.headers().referer) return fail('Script referrer');
      if (url.href === assets && mode === 'no-module' || url.href === script && mode === 'blocked') return route.abort();
      if (url.href === assets && mode === 'slow') { signal(); await delayed; }
      return route.fulfill({ contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' },
        body: url.href === assets ? shared : body });
    }
    if (url.origin + url.pathname === endpoint) {
      hits.push({ data: Object.fromEntries(url.searchParams), method: request.method(),
        referrer: request.headers().referer, body: request.postData() });
      if (mode === 'offline') return route.abort();
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    }
    if (!url.href.startsWith(base)) return fail('Unexpected URL ' + url.href);
    const file = url.pathname.slice(new URL(base).pathname.length);
    if (request.isNavigationRequest()) return route.fulfill({ path: path.join(mode === 'demo' ? demo : dist, 'index.html') });
    if (!real && file.endsWith('/records.json')) return route.fulfill({ json: catalogue });
    if (!real && file.endsWith('/reader-catalogues.json.gz')) {
      return route.fulfill({ json: { eggs: ['E1234'], taxidermy: ['00123'], reviews: {
        birdTaxonomy: { path: 'research/avilist', ranges: { E: [[1234, 1234]] }, exact: [] },
        birdLiterature: { path: 'research/literature', ranges: { E: [[1234, 1234]] }, exact: [] },
      } } });
    }
    if (file.startsWith('data/herps/') && ['delay', 'failed'].includes(mode)) {
      if (mode === 'failed' && file.endsWith(catalogue.herps.groups.types.files[0])) return route.abort();
      signal();
      await delayed;
    }
    const folder = (!real && file.startsWith('data/')) || mode === 'demo' ? demo : dist;
    if (!/^[\w./-]+$/.test(file) || file.includes('..') || !fs.existsSync(path.join(folder, file))) {
      return fail('Missing asset ' + file);
    }
    if (file.endsWith('/app.js')) return route.fulfill({ contentType: 'text/javascript',
      body: testHost(fs.readFileSync(path.join(folder, file), 'utf8')) });
    return route.fulfill({ path: path.join(folder, file) });
  });
  await context.exposeFunction('violation', uri => errors.push('CSP blocked ' + uri));
  // Simulate a visitor only inside the isolated, intercepted browser context.
  await context.addInitScript(mode => {
    if (mode !== 'automation') Object.defineProperty(navigator, 'webdriver', { value: false });
    if (mode === 'image') Object.defineProperty(navigator, 'sendBeacon', { value: undefined });
    if (mode === 'optout') localStorage.setItem('skipgc', 't');
    if (mode === 'denied') Object.defineProperty(window, 'localStorage', { get() { throw Error('denied'); } });
    if (mode === 'preinstalled') window.CMBirdsAnalytics = { event() { throw Error('unavailable'); } };
    document.addEventListener('securitypolicyviolation', e => window.violation(e.blockedURI));
    // Exercise delegated primary, keyboard and middle clicks without leaving the page.
    for (const type of ['click', 'auxclick']) document.addEventListener(type, e => {
      if (e.target.closest('a')) e.preventDefault();
    });
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async value => {
        if (window.denyCopy) throw Error('denied');
        window.copied = value;
      },
    } });
    window.prompt = () => null;
  }, mode);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => dialog.accept());
  async function open(suffix = '') {
    await page.goto(base + suffix, { referer: base + '?origin=' + secret, waitUntil: 'domcontentloaded' });
    await page.evaluate(async () => {
      const app = await import(document.querySelector('script[type=module]').src);
      window.map = await app.ready;
    });
    const home = new URL('../', base).href;
    for (const selector of ['.birds-home', '.projects-link']) {
      assert.equal(await page.locator(selector).evaluate(a => a.href), home);
    }
    assert.equal(await page.locator('#guide a[href="../licensing/"]').evaluate(a => a.href), home + 'licensing/');
  }
  async function check(...additions) {
    // Only fresh page loads count the domain. A map restoration emits ready alone.
    if (additions.includes(canonical) || additions.includes(classic)) expected.push(domain);
    expected.push(...additions.map(key => key.startsWith('/') ? key : 'atlas-' + key));
    for (let n = 0; n < 100 && hits.length < expected.length; n++) await wait(25);
    await wait(75);
    assert.deepEqual(errors, []);
    assert.deepEqual(hits.map(hit => hit.data.p).sort(), [...expected].sort(), 'Unexpected counts in ' + page.url());
  }
  async function finish(modules = 1, trackers = 1) {
    await check();
    assert.equal(requests.filter(url => url === assets).length, modules);
    assert.equal(requests.filter(url => url === script).length, trackers);
    for (const { data, method, body, referrer } of hits) {
      assert.equal(method, mode === 'image' ? 'GET' : 'POST');
      assert.ok(!referrer && !body);
      assert.ok(Object.keys(data).every(k => ['p', 't', 'b', 'e', 'ns', 'rnd'].includes(k)), JSON.stringify(data));
      assert.doesNotMatch(data.p + data.t, /PRIVATE|E1234|00123|Turdus|Pittsburgh|79\.948|40\.445|[?#=]/i);
      assert.match(data.rnd, /^[a-z0-9]{1,5}$/);
      assert.equal(data.b, '0');
      if (data.p.startsWith('/')) {
        assert.equal(data.t, data.p === classic ? 'Atlas Classic' : 'Collection Atlas');
        assert.equal(data.e, undefined);
        assert.equal(data.ns, undefined);
      } else {
        if (data.p === domain) {
          assert.equal(data.t, birds ? 'Page load on cmbirds.org' : 'Page load on secondary host');
        } else {
          assert.ok(registered.has(data.p), data.p);
          assert.equal(data.t, registered.get(data.p));
        }
        assert.equal(data.e, 'true');
        assert.equal(data.ns, 'true');
      }
    }
    await context.close();
  }
  return { page, open, check, finish, waiting, release };
}

async function search(page, query) {
  const input = page.locator('#search-term');
  if (!await input.isVisible()) await page.click('#search-toggle');
  await input.fill(query);
  await input.press('Enter');
}

async function layer(page, collection, name, checked) {
  const input = page.locator('input[name="' + name + '"]');
  if (!await input.isVisible()) await page.getByRole('button', { name: collection, exact: true }).press('ArrowDown');
  await input.setChecked(checked);
}

async function marker(page, point, mobile) {
  const [x, y] = await page.evaluate(async point => {
    map.jumpTo({ center: point, zoom: 12 });
    const idle = map.once('idle');
    map.triggerRepaint();
    await idle;
    const pos = map.project(point);
    const rect = map.getCanvas().getBoundingClientRect();
    return [rect.x + pos.x, rect.y + pos.y];
  }, point);
  if (mobile) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

async function workflow(browser, base, mobile) {
  const { page, open, check, finish } = await harness(browser, base, { mobile, mode: mobile ? 'image' : '' });
  const input = page.locator('#search-term');
  const close = page.locator('#details .close');
  const rows = page.locator('#details .chooser-item');
  await open('birds?utm_campaign=' + secret + '&recording=E1234#draft=PRIVATE');
  await check(canonical, 'ready');
  assert.ok(await page.isHidden('#timeline'));
  await page.click('#year-toggle');
  await check('timeline-open');
  await page.click('#year-bars');
  await page.keyboard.press('Escape');
  await page.click('#year-toggle');
  await check();
  await page.click('#year-toggle');
  await check('timeline-open');
  await page.locator('#year-bars').hover();
  await page.locator('#year-high').press('End');
  await page.locator('#year-to').fill('bad');
  await page.locator('#year-to').press('Enter');
  await check();
  const handle = await page.locator('#year-high').boundingBox();
  const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 60, y, { steps: 6 });
  await check();
  await page.mouse.up();
  await check('timeline-range-change');
  await page.locator('#year-high').press('ArrowLeft');
  await check('timeline-range-change');
  await page.locator('#year-to').fill('1908');
  await page.locator('#year-to').press('Enter');
  await check('timeline-range-change');
  await page.click('#year-undated');
  await page.click('#year-close');
  await check();
  await page.click('#year-toggle');
  await page.locator('#year-from').fill('1800');
  await page.locator('#year-from').press('Enter');
  await page.click('#year-toggle');
  await check('timeline-open', 'timeline-range-change');
  await page.click('#guide-open');
  assert.equal(await page.getByRole('dialog').getByRole('link', { name: 'Bird Projects Home' })
    .evaluate(a => a.href), new URL('../', base).href);
  await page.click('#guide-close');
  await input.pressSequentially('Turdus migratorius');
  await check('help-open');
  await input.press('Enter');
  assert.equal(await rows.count(), 2);
  await check('search', 'search-species');
  await rows.filter({ hasText: 'E1234' }).click();
  assert.equal(await page.locator('.catalogue-link').evaluate(a => a.href), new URL('../egg-reader/?e=E1234', base).href);
  await page.locator('.catalogue-link').press('Enter');
  await page.getByText('Collection database', { exact: true }).click({ button: 'middle' });
  await page.locator('.record-section summary').click();
  await page.locator('.record-section summary').click();
  await page.getByText('Original description', { exact: true }).click();
  assert.equal(await page.locator('.review-links').innerText(), 'Taxonomy Review');
  await page.getByText('Taxonomy Review', { exact: true }).press('Enter');
  await page.getByText('Literature review', { exact: true }).click({ button: 'middle' });
  await page.click('[aria-label="Search Wikipedia"]');
  await page.click('[aria-label="Open in Google Maps"]');
  await page.click('[aria-label="Center map on record"]');
  await page.click('[aria-label="Share record"]');
  assert.equal(await page.evaluate(() => window.copied), base + 'birds?layer=eggs&record=E1234');
  await page.click('#share-view');
  assert.ok((await page.evaluate(() => window.copied)).startsWith(base + 'birds#map='));
  await page.evaluate(() => { window.denyCopy = true; });
  await page.click('#share-view');
  await check('specimen-open', 'egg-specimen-open', 'egg-slip-open', 'specimen-external-record-open',
    'specimen-details-expand', 'specimen-reference-open', 'specimen-reference-open', 'specimen-reference-open',
    'wikipedia-open', 'map-external-open',
    'map-center-record', 'specimen-link-copy', 'share-link-copy');
  await close.click();
  const resultsToggle = page.getByRole('button', { name: 'Search results (2)', exact: true });
  await resultsToggle.click();
  assert.equal(await resultsToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(await rows.first().isVisible(), false);
  await marker(page, [-79.952, 40.446], mobile);
  assert.equal(await page.locator('#detail-title').innerText(), 'E0007-A');
  assert.equal(await page.locator('.review-links').count(), 0);
  assert.equal(await resultsToggle.count(), 0);
  await close.click();
  assert.equal(await resultsToggle.getAttribute('aria-expanded'), 'false');
  await resultsToggle.click();
  assert.equal(await rows.first().isVisible(), true);
  await check('specimen-close', 'map-marker-select', 'specimen-open', 'egg-specimen-open', 'specimen-close');
  await rows.filter({ hasText: 'E0007-A' }).click();
  await page.getByRole('button', { name: 'Back to search results' }).click();
  await page.click('#reset-search-bar');
  await check('specimen-open', 'egg-specimen-open', 'specimen-close', 'filter-reset');
  await layer(page, 'Birds', 'types', false);
  await layer(page, 'Birds', 'types', true);
  await page.keyboard.press('Escape');
  await check('filter-category', 'filter-category', 'layer-types');
  await marker(page, [-79.948, 40.445], mobile);
  await page.getByText('Shared location (2)', { exact: true }).waitFor();
  await check('map-cluster-open');
  await rows.first().click();
  await close.click();
  await rows.last().click();
  await page.keyboard.press('Escape');
  await check('specimen-open', 'egg-specimen-open', 'specimen-close', 'specimen-open', 'type-specimen-open', 'specimen-close');
  await marker(page, [-6.2603, 53.3498], mobile);
  await page.getByRole('heading', { name: 'E0270' }).waitFor();
  await check('map-marker-select', 'specimen-open', 'egg-specimen-open');
  // A redraw of the same record, and a second explicit marker selection.
  await layer(page, 'Birds', 'skins', false);
  await page.keyboard.press('Escape');
  await page.locator('canvas.maplibregl-canvas').press('Enter');
  await check('filter-category', 'map-marker-select');
  await close.click();
  await page.click('#zoom-in');
  await page.click('#zoom-out');
  await page.click('#reset-view');
  await check('specimen-close', 'map-interact', 'map-reset');
  await search(page, 'E1234');
  await search(page, 'E1234');
  await check('search', 'search-catalogue', 'search', 'search-catalogue');
  await layer(page, 'Birds', 'types', false);
  await check('filter-category', 'specimen-open', 'egg-specimen-open');
  await page.keyboard.press('Escape');
  await search(page, 'E1234');
  await check('search', 'search-catalogue');
  await search(page, secret);
  await check('search', 'search-no-results');
  await page.locator('#details .clear-results').click();
  await check('filter-reset');
  await page.evaluate(() => {
    history.pushState({}, '', '?record=E1234#draft=PRIVATE');
    history.pushState({}, '', '?q=PRIVATE#draft=Turdus');
  });
  await page.goBack();
  await page.goForward();
  await check();
  await finish();
  console.log('PASS search, map, links, copy, duplicate and privacy checks on', base, mobile ? 'phone / image' : 'desktop / beacon');
}

async function filters(browser) {
  const h = await harness(browser, main);
  const { page, check } = h;
  await h.open();
  await check(canonical, 'ready');
  for (const [term, label, kind, filter] of [
    ['Family: Turd', 'Family: Turdidae', 'taxonomy', 'family'],
    ['Genus: Turd', 'Genus: Turdus', 'genus', 'genus'],
    ['Turdus mig', 'Turdus migratorius', 'species', 'species'],
  ]) {
    await page.fill('#search-term', term);
    await page.getByRole('option', { name: label, exact: true }).click();
    await check();
    await page.click('.search-filter');
    assert.ok(await page.isDisabled('#random-record'));
    await check('search', 'search-' + kind, 'filter-' + filter);
    await page.click('#search-term');
    await page.click('.search-filter');
    await page.click('#reset-search-bar');
    assert.ok(await page.isEnabled('#random-record'));
    await check('search', 'search-' + kind, 'filter-reset');
  }
  const birds = page.getByRole('group', { name: 'Birds collection layers' });
  await page.getByRole('button', { name: 'Birds', exact: true }).press('ArrowDown');
  for (const name of ['Select all', 'Deselect all', 'Deselect all', 'Select all']) {
    await birds.getByRole('button', { name, exact: true }).click();
    assert.equal(await page.isDisabled('#random-record'), name === 'Deselect all');
  }
  await check('filter-category', 'filter-category', 'collection-birds');
  await search(page, 'Example repeated');
  await check('search', 'search-species');
  for (let i = 0; i < 20; i++) {
    await page.locator('.chooser-item').nth(i).click();
    await page.locator('#details .close').click();
  }
  await check(...Array.from({ length: 20 }, () => ['specimen-open', 'skin-specimen-open', 'specimen-close']).flat());
  await h.finish();
  console.log('PASS exact filters, bulk layers, and 20 separate specimen openings');
}

async function asyncSearch(browser) {
  const h = await harness(browser, alias, { mode: 'delay' });
  const { page, check } = h;
  await h.open('?layer=taxidermy');
  await check(canonical, 'ready');
  const random = page.getByRole('button', { name: 'Open a random record' });
  await random.press('Enter');
  assert.ok(await page.locator('.unmapped-position').isVisible());
  await check('random', 'specimen-open', 'taxidermy-specimen-open');
  await page.locator('#details .close').click();
  await random.click();
  await page.locator('#details .close').click();
  await check('specimen-close', 'random', 'specimen-open', 'taxidermy-specimen-open', 'specimen-close');
  await layer(page, 'Herps', 'herps-syntypes-paratypes', true);
  await h.waiting;
  assert.ok(await random.isDisabled());
  await random.evaluate(button => button.click());
  await check();
  await search(page, secret);
  await search(page, '00123');
  assert.equal(await page.locator('#detail-title').innerText(), '00123');
  await check(); // One provisional match. Neither a zero nor a committed open.
  h.release();
  await page.getByText('Search results (2)', { exact: true }).waitFor();
  assert.ok(await random.isDisabled());
  await check('filter-category', 'layer-herps-syntypes-paratypes', 'search', 'search-catalogue');
  await page.locator('.chooser-item').first().click();
  await page.locator('.taxidermy-catalogue-link').click();
  await page.locator('#details .close').click();
  await page.locator('.chooser-item').last().click();
  await page.locator('.occurrence-link').click();
  await check('specimen-open', 'taxidermy-specimen-open', 'taxidermy-open', 'specimen-close',
    'specimen-open', 'herps-specimen-open', 'specimen-external-record-open');
  await h.finish();
  const failed = await harness(browser, alias, { mode: 'failed' });
  await failed.open('?layer=eggs');
  // The smaller Holotypes layer fails first. A new submission during the next load
  // should count against the remaining layers without reviving Holotypes.
  await failed.page.evaluate(() => {
    document.querySelector('[name="herps-types"]').click();
    document.querySelector('[name="herps-syntypes-paratypes"]').click();
  });
  await failed.waiting;
  await search(failed.page, 'E1234');
  await failed.check(canonical, 'ready');
  failed.release();
  await failed.page.getByText(/Could not load/).waitFor();
  await failed.check('filter-category', 'layer-herps-syntypes-paratypes', 'search', 'search-catalogue',
    'specimen-open', 'egg-specimen-open');
  await failed.finish();
  console.log('PASS superseded inputs, provisional cards, staged data and failed activation');
}

async function links(browser) {
  const herps = await harness(browser, alias, { real: true });
  await herps.open('herps?layer=herps-alcohol&record=P1772&gbif=786176907');
  await herps.check(canonical, 'ready', 'specimen-open', 'herps-specimen-open');
  const review = herps.page.getByRole('link', { name: 'Taxonomy Review' });
  assert.equal(await review.getAttribute('href'), '../research/herps/taxonomy/?record=P1772');
  await review.press('Enter');
  await herps.check('specimen-reference-open');
  await herps.page.keyboard.press('Tab');
  assert.equal(await herps.page.evaluate(() => document.activeElement.textContent), 'GBIF occurrence');
  await herps.page.keyboard.press('Enter');
  await herps.check('specimen-external-record-open');
  await herps.finish();

  const h = await harness(browser, main.replace('://', '://www.'), { real: true });
  await h.open('?layer=eggs&record=E51&campaign=' + secret);
  await h.page.getByRole('link', { name: 'View ORNIS record' }).click();
  await h.page.getByRole('link', { name: 'View egg slip' }).click();
  await h.check(canonical, 'ready', 'specimen-open', 'egg-specimen-open', 'ornis-open', 'egg-slip-open');
  await h.finish();

  const b = await harness(browser, alias.replace('://', '://www.'), { mobile: true });
  await b.open('herps?layout=classic&layer=herps-shell&record=00123');
  assert.ok(await b.page.isDisabled('#random-record'));
  await b.check(classic, 'ready', 'specimen-open', 'herps-specimen-open');
  await search(b.page, '00123');
  await b.check('search', 'search-catalogue');
  await b.open('paleo?record=missing');
  await b.check(canonical, 'ready');
  const state = '#map=-79.948,40.445,4&layers=eggs&q=E1234&draft=' + secret;
  await b.open('index.html' + state + '&closed=1');
  await b.check(canonical, 'ready');
  assert.equal(await b.page.locator('#detail-title').innerText(), 'Search results (1)');
  await b.page.locator('.results-toggle').click();
  await b.page.locator('#share-view').click();
  const copied = new URL(await b.page.evaluate(() => window.copied));
  assert.equal(new URLSearchParams(copied.hash.slice(1)).get('resultsCollapsed'), '1');
  await b.check('share-link-copy');
  await b.page.goto('about:blank');
  await b.open('index.html' + copied.search + copied.hash);
  assert.equal(await b.page.locator('.results-toggle').getAttribute('aria-expanded'), 'false');
  await b.check(canonical, 'ready');
  await b.open('birds' + state + '&cardLayer=eggs&card=E1234');
  await b.check(canonical, 'ready', 'specimen-open', 'egg-specimen-open');
  const restored = b.page.waitForEvent('domcontentloaded');
  await b.page.evaluate(() => { location.hash = 'map=14,43,4&layers=eggs&closed=1&years=1908-1940'; });
  await restored;
  await b.page.locator('#share-view').waitFor();
  assert.ok(await b.page.locator('#timeline').isVisible());
  assert.equal(await b.page.locator('#year-to').inputValue(), '1940');
  await b.check('ready');
  await b.page.reload();
  await b.page.locator('#share-view').waitFor();
  await b.check(canonical, 'ready');
  await b.finish(7, 7);
  console.log('PASS packaged ORNIS and egg links, both www aliases, Classic, invalid and restored deep links');
}

async function engagement(browser) {
  const h = await harness(browser, main, { mode: 'slow' });
  const { page, check } = h;
  await h.open('?layer=eggs&record=E1234');
  await h.waiting;
  await check();
  await page.evaluate(() => {
    let now = performance.now(), focused = true, visibility = 'visible';
    Object.defineProperty(performance, 'now', { value: () => now });
    Object.defineProperty(document, 'hasFocus', { value: () => focused });
    Object.defineProperty(document, 'visibilityState', { get: () => visibility });
    window.step = (seconds, type) => {
      now += seconds * 1000;
      if (type === 'blur' || type === 'focus') {
        focused = type === 'focus';
        window.dispatchEvent(new Event(type));
      } else {
        visibility = type;
        document.dispatchEvent(new Event('visibilitychange'));
      }
    };
  });
  h.release();
  await check(canonical, 'ready', 'specimen-open', 'egg-specimen-open');
  await page.evaluate(() => {
    step(20, 'hidden');
    step(90, 'visible');
    step(20, 'blur');
    step(90, 'focus');
    step(19, 'visible');
  });
  await check();
  await page.evaluate(() => { step(1, 'visible'); step(90, 'visible'); });
  await check('engaged');
  await page.locator('canvas.maplibregl-canvas').press('ArrowRight');
  await check('map-interact');
  await page.evaluate(() => {
    localStorage.setItem('skipgc', 't');
    window.CMBirdsAnalytics.event('atlas-ready', 'PRIVATE');
  });
  await h.finish();
  console.log('PASS slow module, active-time threshold, keyboard pan and mid-visit opt-out');
}

async function exclusions(browser) {
  for (const [mode, base = main] of [
    ['automation'], ['optout'], ['denied'], ['no-module'], ['blocked'], ['broken'], ['preinstalled'],
    ['demo'], ['preview', 'http://127.0.0.1:8765/birds/atlas/'], ['unknown', 'https://staging.cmbirds.org/atlas/'],
    ['port', 'https://example.com:444/birds/atlas/'],
  ]) {
    const h = await harness(browser, base, { mode });
    await h.open('?layer=eggs');
    await search(h.page, 'E1234');
    assert.equal(await h.page.locator('#detail-title').innerText(), 'E1234', mode);
    const loads = ['blocked', 'broken'].includes(mode);
    const local = loads || ['automation', 'optout', 'denied', 'no-module'].includes(mode);
    await h.finish(Number(local), Number(loads));
  }
  const h = await harness(browser, alias, { mode: 'offline' });
  await h.open('?layer=eggs&record=E1234');
  await h.check(canonical, 'ready', 'specimen-open', 'egg-specimen-open');
  await h.finish();
  console.log('PASS automation, opt-out, blocked storage, scripts and transport, previews, demo and production allowlist');
}

function checkRegistry() {
  const snapshot = JSON.parse(fs.readFileSync(path.join(dist, 'data/records.json')));
  const layers = [], collections = [];
  for (const [key, schema] of Object.entries(snapshot)) {
    if (!schema.groups) continue;
    collections.push('atlas-collection-' + key);
    for (const group of Object.keys(schema.groups)) layers.push('atlas-layer-' + (key === 'birds' ? '' : key + '-') + group);
  }
  assert.deepEqual([...registered.keys()].filter(k => k.startsWith('atlas-layer-')).sort(), layers.sort());
  assert.deepEqual([...registered.keys()].filter(k => k.startsWith('atlas-collection-')).sort(), collections.sort());
  assert.equal(registered.size, [...shared.matchAll(/"(atlas-[a-z-]+)": "/g)].length);
}

async function run() {
  checkRegistry();
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  const browser = await chromium.launch({ executablePath: process.env.ATLAS_BROWSER || (fs.existsSync(edge) ? edge : undefined),
    headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-background-networking',
      '--disable-component-update', '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND'] });
  try {
    await workflow(browser, main, false);
    await workflow(browser, alias, true);
    await filters(browser);
    await asyncSearch(browser);
    await links(browser);
    await engagement(browser);
    await exclusions(browser);
  } finally { await browser.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
