export const layers = {
  eggs: { collection: 'Birds', name: 'Eggs', color: '#ae5536' },
  fieldnotes: { collection: 'Birds', name: 'Field Notes', color: '#526f82', floatingOnly: true, defaultEnabled: false },
  skins: { collection: 'Birds', name: 'Skins', color: '#996b21', defaultEnabled: false },
  taxidermy: { collection: 'Birds', name: 'Taxidermy', color: '#784b87' },
  types: { collection: 'Birds', name: 'Types', color: '#236653' },
};

export function positionKey([lon, lat]) {
  return [lon === 180 ? -180 : lon, lat].join(',');
}

export function visibleLocations(recordsByLayer) {
  const locations = new Map();
  for (const [layer, records] of recordsByLayer) {
    for (const record of records) {
      const key = positionKey(record.point);
      if (!locations.has(key)) locations.set(key, { key, point: record.point, members: [] });
      locations.get(key).members.push({ layer, record });
    }
  }
  return locations;
}

// Choose the first matching ring. Cap its size so dense locations remain legible.
const sharedRings = [
  { minCount: 24, radius: 18, width: 10 },
  { minCount: 12, radius: 18, width: 8 },
  { minCount: 6, radius: 17, width: 7 },
  { minCount: 4, radius: 16, width: 5 },
  { minCount: 2, radius: 15, width: 3 },
];

// Increase the whole marker as well as the ring. Cap the diameter for very busy locations.
const markerScale = ['interpolate', ['linear'], ['get', 'count'],
  2, 1, 6, 1.28, 12, 1.55, 24, 1.9, 35, 2.2, 100, 2.6];
const scaledMarkerSize = size => ['*', size, markerScale];

const markerColors = { ...Object.fromEntries(Object.entries(layers).map(([id, layer]) => [id, layer.color])), herps: '#2459b3' };

function markerImage(layer, ring, secondLayer) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext('2d');
  ctx.translate(24, 24);
  let color = markerColors[layer];
  if (secondLayer) {
    const split = ctx.createLinearGradient(-24, 0, 24, 0);
    split.addColorStop(0, color);
    split.addColorStop(0.5, color);
    split.addColorStop(0.5, markerColors[secondLayer]);
    split.addColorStop(1, markerColors[secondLayer]);
    color = split;
  }
  function outline(radius) {
    ctx.beginPath();
    if (layer === 'herps') ctx.rect(-radius, -radius, 2 * radius, 2 * radius);
    else ctx.arc(0, 0, radius, 0, Math.PI * 2);
  }
  if (ring) {
    outline(ring.radius);
    ctx.fillStyle = '#faf8ed';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = ring.width;
    ctx.stroke();
  }
  outline(ring ? 9 : 15);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#fff9e6';
  ctx.stroke();
  return ctx.getImageData(0, 0, 48, 48);
}

const noPadding = { top: 0, bottom: 0, left: 0, right: 0 };

function viewSize(width, height, padding) {
  return Math.max(1, Math.min(width - padding.left - padding.right, height - padding.top - padding.bottom));
}

function globeZoom(radius, height) {
  // MapLibre's default camera distance is 1.5 times the viewport height.
  const perspective = radius / (1.5 * Math.max(1, height));
  const globeRadius = radius * (Math.hypot(1, perspective) + perspective);
  return Math.log2(2 * Math.PI * globeRadius / 512);
}

function minimumGlobeZoom(container) {
  // Keep the globe at least 40% of the shorter map dimension. MapLibre adjusts the limit for latitude.
  const radius = Math.max(1, Math.min(container.clientWidth, container.clientHeight) * 0.2);
  return Math.max(-2, globeZoom(radius, container.clientHeight));
}

function initialView(container, center = [-79.996, 40.441], padding = noPadding) {
  const size = viewSize(container.clientWidth, container.clientHeight, padding);
  // Fit the projected globe with a 10 px margin on its limiting axis.
  const radius = Math.max(1, size / 2 - 10);
  const latitudeZoom = Math.log2(Math.cos(center[1] * Math.PI / 180));
  return {
    center,
    zoom: Math.max(0, globeZoom(radius, container.clientHeight) + latitudeZoom),
    bearing: 0, pitch: 0,
  };
}

const emptyCollection = () => ({ type: 'FeatureCollection', features: [] });
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Average directions on the globe so results either side of 180° stay together.
function resultRegion(locations) {
  const rad = Math.PI / 180;
  const points = Array.from(locations.values(), ({ point, members }) => {
    const [lon, lat] = point.map(value => value * rad);
    return { x: Math.cos(lat) * Math.cos(lon), y: Math.cos(lat) * Math.sin(lon),
      z: Math.sin(lat), weight: members.length };
  });
  function centerOf(points) {
    let x = 0, y = 0, z = 0, weight = 0, largest = points[0];
    for (const p of points) {
      x += p.x * p.weight; y += p.y * p.weight; z += p.z * p.weight;
      weight += p.weight;
      if (p.weight > largest.weight) largest = p;
    }
    const length = Math.hypot(x, y, z);
    if (length < weight * 0.05) return largest;
    return { x: x / length, y: y / length, z: z / length };
  }
  const distance = (p, c) => Math.acos(Math.max(-1, Math.min(1, p.x*c.x + p.y*c.y + p.z*c.z))) / rad;
  let center = centerOf(points);
  for (const p of points) p.distance = distance(p, center);
  points.sort((a, b) => a.distance - b.distance);
  const total = points.reduce((sum, p) => sum + p.weight, 0);
  let weight = 0, end = 0;
  while (end < points.length && (points.length <= 4 || weight < total * 0.85)) weight += points[end++].weight;
  const core = points.slice(0, end);
  center = centerOf(core);
  // Widely separated groups can have a midpoint on an empty ocean.
  if (core.every(p => distance(p, center) > 65)) center = core.reduce((a, b) => a.weight >= b.weight ? a : b);
  const radius = core.reduce((max, p) => Math.max(max, distance(p, center)), 0);
  return { center: [Math.atan2(center.y, center.x) / rad, Math.asin(center.z) / rad], radius };
}

function addDistanceScale(map) {
  const scale = document.getElementById('map-scale');
  const width = 96;
  const formatter = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 });
  scale.style.width = width + 'px';

  function update() {
    const { x, y } = map.project(map.getCenter());
    const left = map.unproject([x - width / 2, y]);
    const right = map.unproject([x + width / 2, y]);
    // On the globe, unproject clamps points outside its edge to the horizon.
    scale.hidden = Math.abs(map.project(right).x - map.project(left).x - width) > 1;
    if (scale.hidden) return;
    const meters = left.distanceTo(right);
    const label = '≈ ' + (meters >= 1000 ? formatter.format(meters / 1000) + ' km' : formatter.format(meters) + ' m');
    if (scale.textContent !== label) scale.textContent = label;
  }

  map.on('move', update);
  map.on('resize', update);
  update();
}

export async function createRecordMap(container, onChoose, onCoordinates, onError, { classic, floatingControls }) {
  const basemapUrl = new URL('./basemap/style.js', document.baseURI);
  const { createStyle, loadMapFonts } = await import(basemapUrl.href);
  const [style] = await Promise.all([createStyle(), loadMapFonts()]);
  maplibregl.setWorkerUrl(new URL('./vendor/maplibre-gl-worker.js', document.baseURI).href);
  const map = new maplibregl.Map({
    container, style, ...initialView(container), attributionControl: false,
    renderWorldCopies: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    maxPitch: 0, minZoom: minimumGlobeZoom(container), maxZoom: 20,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  await new Promise((resolve, reject) => {
    map.once('load', resolve);
    map.once('error', event => reject(event.error));
  });
  map.on('error', event => onError(event.error));
  map.on('resize', () => {
    const minZoom = minimumGlobeZoom(container);
    if (minZoom === map.getMinZoom()) return;
    const zoom = map.getZoom();
    map.setMinZoom(minZoom);
    // Reapply the current zoom through the camera's latitude-aware constraint.
    if (map.getZoom() > zoom) map.jumpTo({ zoom });
  });
  addDistanceScale(map);
  for (const layer of Object.keys(markerColors)) {
    map.addImage(layer, markerImage(layer), { pixelRatio: 2 });
  }
  for (const ring of sharedRings) {
    const suffix = '-shared-' + ring.minCount;
    for (const layer of Object.keys(markerColors)) {
      map.addImage(layer + suffix, markerImage(layer, ring), { pixelRatio: 2 });
      if (layer !== 'herps') map.addImage('herps-' + layer + suffix, markerImage('herps', ring, layer), { pixelRatio: 2 });
    }
    map.addImage('eggs-types' + suffix, markerImage('eggs', ring, 'types'), { pixelRatio: 2 });
  }
  map.addSource('catalogue', { type: 'geojson', data: emptyCollection(), maxzoom: 20 });
  map.addLayer({
    id: 'specimens', type: 'symbol', source: 'catalogue',
    layout: {
      'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-ignore-placement': true,
      // Map-aligned icons are clipped against the globe as it turns.
      'icon-pitch-alignment': 'map',
      'icon-size': ['interpolate', ['linear'], ['zoom'],
        0, scaledMarkerSize(0.23), 2, scaledMarkerSize(0.30), 5, scaledMarkerSize(0.45), 9, scaledMarkerSize(0.55)],
      'symbol-sort-key': ['get', 'order'],
    },
  });
  map.addLayer({
    id: 'selection', type: 'circle', source: 'catalogue', filter: ['==', ['get', 'key'], ''],
    paint: {
      'circle-radius': scaledMarkerSize(9.5), 'circle-pitch-alignment': 'map',
      'circle-color': '#b9deed', 'circle-opacity': 0.24,
      'circle-stroke-width': 2.5, 'circle-stroke-color': '#164f75',
    },
  });
  let locations = new Map();
  function replace(next) {
    locations = next;
    const data = emptyCollection();
    for (const { key, point, members } of locations.values()) {
      const first = members[0].layer;
      const hasHerps = members.some(({ layer }) => layers[layer].marker === 'herps');
      const bird = hasHerps && members.find(({ layer }) => layers[layer].collection === 'Birds');
      const eggsAndTypes = members.some(({ layer }) => layer === 'eggs') && members.some(({ layer }) => layer === 'types');
      const ring = sharedRings.find(({ minCount }) => members.length >= minCount);
      const symbol = hasHerps ? (bird ? 'herps-' + bird.layer : 'herps') : (eggsAndTypes ? 'eggs-types' : first);
      const icon = symbol + (ring ? '-shared-' + ring.minCount : '');
      data.features.push({
        type: 'Feature', geometry: { type: 'Point', coordinates: point },
        properties: { key, icon, count: members.length, order: Object.keys(layers).indexOf(first) },
      });
    }
    map.getSource('catalogue').setData(data);
  }
  function panelPadding(panel) {
    const mapBox = container.getBoundingClientRect();
    const card = panel.getBoundingClientRect();
    const padding = { top: 16, bottom: 16, left: 16, right: 16 };
    if (card.width > mapBox.width * 0.75) padding.bottom += mapBox.bottom - card.top;
    else padding.right += mapBox.right - card.left;
    return padding;
  }
  // Keep a focused pin clear of the controls without changing the record's zoom.
  function coveringControl(x, y) {
    for (const control of floatingControls) {
      const box = control.getBoundingClientRect();
      if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return box;
    }
  }
  function clearControlPadding(padding) {
    const box = container.getBoundingClientRect();
    const x = box.left + (box.width + padding.left - padding.right) / 2;
    const y = box.top + (box.height + padding.top - padding.bottom) / 2;
    const control = coveringControl(x, y);
    if (!control) return padding;
    const top = Math.min(control.bottom - box.top + 16, box.height - padding.bottom - 1);
    return { ...padding, top: Math.max(padding.top, top) };
  }
  function moveToRecord(target, zoom, panel, padding) {
    const center = maplibregl.LngLat.convert(target);
    const clearPadding = clearControlPadding(padding);
    if (classic) {
      map.jumpTo({ center, zoom, padding: clearPadding });
      return;
    }
    // Move the pin into the open area without moving the center of the projection.
    const view = { center, zoom, duration: 0 };
    const offset = [(clearPadding.left - clearPadding.right) / 2, (clearPadding.top - clearPadding.bottom) / 2];
    map.easeTo({ ...view, offset });
    if (recordIsVisible(center, panel)) return;

    // At a pole or low zoom, the globe may not reach that far into the open area.
    const { left, top, width, height } = container.getBoundingClientRect();
    const x = Math.min(width / 2, width - padding.right);
    const bottom = height - padding.bottom;
    const y = Math.min(height / 2, bottom);
    const control = coveringControl(left + x, top + y);
    const clearY = control ? Math.min(control.bottom - top + 16, bottom) : y;
    map.easeTo({ ...view, offset: [x - width / 2, clearY - height / 2] });
  }
  function focusRecord(point, panel, magnification = 1) {
    const padding = panelPadding(panel);
    const size = viewSize(container.clientWidth, container.clientHeight, padding);
    // Target roughly 2,300 km across the clear map area. MapLibre zoom is latitude-adjusted.
    const latitude = Math.min(Math.abs(point[1]), 85) * Math.PI / 180;
    const parallelKm = 40075 * Math.cos(latitude);
    const zoom = Math.log2(size * parallelKm * magnification / (512 * 2300));
    moveToRecord(point, zoom, panel, padding);
  }
  function recordIsVisible(target, panel) {
    if (map.transform.isLocationOccluded(target)) return false;
    const canvas = map.getCanvas().getBoundingClientRect();
    const { x, y } = map.project(target);
    const onCanvas = x >= 0 && x < canvas.width && y >= 0 && y < canvas.height;
    if (!onCanvas) return false;
    const card = panel.getBoundingClientRect();
    const screenX = x + canvas.left;
    const screenY = y + canvas.top;
    const behindCard = screenX >= card.left && screenX <= card.right &&
      screenY >= card.top && screenY <= card.bottom;
    return !behindCard && !coveringControl(screenX, screenY);
  }
  function revealRecord(point, panel) {
    const target = maplibregl.LngLat.convert(point);
    const zoom = map.getZoom();
    if (!classic) {
      map.jumpTo({ center: target, zoom, padding: noPadding });
    } else if (!recordIsVisible(target, panel)) {
      moveToRecord(target, zoom, panel, panelPadding(panel));
    }
  }
  function focusLocations(panel) {
    const { center, radius } = resultRegion(locations);
    const padding = panelPadding(panel);
    const world = initialView(container, center, padding);
    const size = viewSize(container.clientWidth, container.clientHeight, padding);
    const latitude = Math.min(85, Math.abs(center[1])) * Math.PI / 180;
    const span = Math.max(21, 2.8 * radius);
    const zoom = Math.log2(size * 360 * Math.cos(latitude) / (512 * span));
    map.jumpTo({ ...world, zoom: Math.max(world.zoom, zoom), padding: clearControlPadding(padding) });
  }
  function select(key) {
    map.setFilter('selection', ['==', ['get', 'key'], key || '']);
  }
  function resetPadding() {
    if (map.getPadding().right) map.jumpTo({ padding: noPadding });
  }
  function nearest(pixel, radius) {
    const { x, y } = pixel;
    const box = radius == null
      ? [[0, 0], [container.clientWidth, container.clientHeight]]
      : [[x - radius, y - radius], [x + radius, y + radius]];
    let nearestGroup, distance = Infinity;
    for (const hit of map.queryRenderedFeatures(box, { layers: ['specimens'] })) {
      const group = locations.get(hit.properties.key);
      if (!group || map.transform.isLocationOccluded(maplibregl.LngLat.convert(group.point))) continue;
      const candidate = map.project(group.point).dist(pixel);
      if (candidate < distance) {
        nearestGroup = group;
        distance = candidate;
      }
    }
    return nearestGroup;
  }
  map.on('click', event => {
    const group = nearest(event.point, matchMedia('(pointer: coarse)').matches ? 15 : 5);
    onChoose(group);
  });
  map.on('mousemove', event => {
    map.getCanvas().style.cursor = nearest(event.point, 3) ? 'pointer' : '';
    onCoordinates(event.lngLat);
  });
  map.on('moveend', () => onCoordinates(map.getCenter()));
  onCoordinates(map.getCenter());
  map.getCanvas().setAttribute('aria-label', 'Collection map. Arrow keys pan, plus and minus zoom, Enter opens the nearest visible location.');
  map.getCanvas().addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.repeat) return;
    event.preventDefault();
    const middle = map.project(map.getCenter());
    const closest = nearest(middle);
    if (closest) onChoose(closest);
  });
  document.getElementById('zoom-in').onclick = () => map.zoomIn({ duration: reducedMotion() ? 0 : 230 });
  document.getElementById('zoom-out').onclick = () => map.zoomOut({ duration: reducedMotion() ? 0 : 230 });
  document.getElementById('reset-view').onclick = () => map.easeTo({
    ...initialView(container), padding: noPadding, duration: reducedMotion() ? 0 : 420,
  });
  return { map, replace, focusRecord, revealRecord, focusLocations, select, resetPadding };
}
