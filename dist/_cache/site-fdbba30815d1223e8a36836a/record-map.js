export const layers = {
  eggs: { collection: 'Birds', name: 'Eggs', color: '#ae5536' },
  skins: { collection: 'Birds', name: 'Skins', color: '#996b21' },
  taxidermy: { collection: 'Birds', name: 'Taxidermy', color: '#784b87' },
  types: { collection: 'Birds', name: 'Types', color: '#236653' },
};

export function positionKey([lon, lat]) {
  return [lon === 180 ? -180 : lon, lat].join(',');
}

const birdLimit = 50; // metres

// WGS84 Earth-centred coordinates. Over 50 m the chord and surface distance
// differ by less than a nanometre, including at the poles and across 180°.
function surfacePoint([lon, lat]) {
  const rad = Math.PI / 180;
  const sin = Math.sin(lat * rad), cos = Math.cos(lat * rad);
  const e2 = 6.6943799901413165e-3;
  const radius = 6378137 / Math.sqrt(1 - e2 * sin * sin);
  return [radius * cos * Math.cos(lon * rad), radius * cos * Math.sin(lon * rad), radius * (1 - e2) * sin];
}

function withinBirdLimit(a, b) {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 <= birdLimit ** 2;
}

function groupBirdPositions(sites, locations) {
  // Visit unique bird positions in geographic order, independent of chunk
  // arrival, zoom or Herps. The first compatible group wins a tie.
  const sorted = [...sites.values()].sort((a, b) => a.point[1] - b.point[1] || a.point[0] - b.point[0]);
  const cells = new Map();
  for (const [order, site] of sorted.entries()) {
    const xyz = surfacePoint(site.point);
    const [x, y, z] = xyz.map(n => Math.floor(n / birdLimit));
    let chosen;
    for (let i = x - 1; i <= x + 1; i++) {
      for (let j = y - 1; j <= y + 1; j++) {
        for (let k = z - 1; k <= z + 1; k++) {
          for (const group of cells.get([i, j, k].join(',')) || []) {
            if ((!chosen || group.order < chosen.order) && group.points.every(p => withinBirdLimit(p, xyz))) chosen = group;
          }
        }
      }
    }
    if (!chosen) {
      const cell = [x, y, z].join(',');
      if (!cells.has(cell)) cells.set(cell, []);
      // GBIF specimens share markers only at their exact coordinates.
      const location = locations.get(site.key) || { key: site.key, point: site.point, members: [] };
      locations.set(site.key, location);
      chosen = { order, points: [], location };
      cells.get(cell).push(chosen);
    }
    chosen.points.push(xyz);
    for (const member of site.members) chosen.location.members.push(member);
    sites.set(site.key, chosen.location);
  }
}

export function groupRecords(recordsByLayer, searching) {
  const locations = new Map();
  const birdSites = new Map();
  const matches = [];
  let mappedCount = 0;
  for (const [layer, records] of recordsByLayer) {
    const sites = layers[layer].collection === 'Birds' ? birdSites : locations;
    for (const record of records) {
      const member = { layer, record };
      if (searching) matches.push(member);
      if (!record.point) continue;
      const key = positionKey(record.point);
      if (!sites.has(key)) sites.set(key, { key, point: record.point, members: [] });
      sites.get(key).members.push(member);
      mappedCount++;
    }
  }
  groupBirdPositions(birdSites, locations);
  function locationFor({ layer, record }) {
    const sites = layers[layer].collection === 'Birds' ? birdSites : locations;
    return record.point ? sites.get(positionKey(record.point)) : undefined;
  }
  return { locations, matches, mappedCount, locationFor };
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

function markerImage(colors, ring) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext('2d');
  ctx.translate(24, 24);
  let [color] = colors;
  if (colors.length > 1) {
    const split = colors.length === 2 ? ctx.createLinearGradient(-24, 0, 24, 0)
      : ctx.createConicGradient(Math.PI / 2, 0, 0);
    colors.forEach((fill, index) => {
      split.addColorStop(index / colors.length, fill);
      split.addColorStop((index + 1) / colors.length, fill);
    });
    color = split;
  }
  function outline(radius) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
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
  const width = parseFloat(getComputedStyle(scale).width);
  const formatter = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 2 });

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

export async function createRecordMap(container, onChoose, onCoordinates, onError, { classic, floatingControls, track }) {
  const basemapUrl = new URL('./basemap/style.js', document.baseURI);
  const { createStyle, loadMapFonts } = await import(basemapUrl.href);
  const [style] = await Promise.all([createStyle(), loadMapFonts()]);
  const timeline = document.getElementById('timeline');
  const overview = () => initialView(container, undefined, { ...noPadding, bottom: timeline.offsetHeight });
  maplibregl.setWorkerUrl(new URL('./vendor/maplibre-gl-worker.js', document.baseURI).href);
  const map = new maplibregl.Map({
    // Avoid re-placing both sets of symbols for every frame of a fade.
    container, style, ...overview(), attributionControl: false, fadeDuration: 0,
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
  // A dense tile overflows MapLibre's symbol opacity array above 32,768 icons.
  // Partition whole locations, leaving room for buffered copies at the dateline.
  const batchSize = 16000;
  function addMarkerLayer(group) {
    const batch = group.symbols.length;
    const id = group.prefix + 'specimens' + (batch ? '-' + batch : '');
    group.symbols.push(id);
    map.addLayer({
      id, type: 'symbol', source: group.source, filter: ['==', ['get', 'batch'], batch],
      paint: { 'icon-opacity-transition': { duration: 0 } },
      layout: {
        // Never suppress specimens. At regional scales reserve their space before placing labels.
        'icon-image': ['get', 'icon'], 'icon-allow-overlap': true,
        'icon-padding': 0,
        'icon-ignore-placement': ['step', ['zoom'], true, 4, false],
        // Map-aligned icons are clipped against the globe as it turns.
        'icon-pitch-alignment': 'map',
        'icon-size': ['interpolate', ['linear'], ['zoom'],
          0, scaledMarkerSize(0.23), 2, scaledMarkerSize(0.30), 5, scaledMarkerSize(0.45), 9, scaledMarkerSize(0.55)],
        'symbol-sort-key': ['get', 'order'],
      },
    }, batch ? group.selection : undefined);
  }
  function addGroup(prefix) {
    const group = { prefix, source: prefix + 'catalogue', selection: prefix + 'selection', symbols: [] };
    map.addSource(group.source, { type: 'geojson', data: emptyCollection(), maxzoom: 20 });
    addMarkerLayer(group);
    map.addLayer({
      id: group.selection, type: 'circle', source: group.source, filter: ['==', ['get', 'key'], ''],
      paint: {
        'circle-radius': scaledMarkerSize(9.5), 'circle-pitch-alignment': 'map',
        'circle-color': '#b9deed', 'circle-opacity': 0.24,
        'circle-stroke-width': 2.5, 'circle-stroke-color': '#164f75',
      },
    });
    return group;
  }
  const original = addGroup('');
  let current = original;
  // Large overlay sources also keep worker indexes, tiles and GPU buffers.
  // On touch or low-memory devices, retain just the original marker data
  // above a single batch and let one MapLibre source handle both views.
  const conserveMemory = matchMedia('(pointer: coarse)').matches || navigator.deviceMemory <= 4;
  let savedData;
  let locations = new Map();
  // At regional zooms an invisible symbol can still displace place names.
  // Drop it from placement there, but keep the expensive globe tiles warm.
  let hideFromPlacement = false;
  function updatePlacement() {
    const hidden = current !== original && map.getZoom() >= 4;
    if (hidden === hideFromPlacement) return;
    hideFromPlacement = hidden;
    for (const id of original.symbols) map.setLayoutProperty(id, 'visibility', hidden ? 'none' : 'visible');
  }
  map.on('zoomend', updatePlacement);
  function replace(next, { overlay = false, restore = false } = {}) {
    locations = next;
    if (restore && savedData) {
      map.getSource(original.source).setData(savedData);
      return;
    }
    if (overlay && !savedData && current === original) {
      // Changing visibility would discard placed symbols. Keep them ready
      // for reset, but only query the filtered symbols for mouse and keyboard.
      select();
      for (const id of original.symbols) map.setPaintProperty(id, 'icon-opacity', 0);
      current = addGroup('year-');
      updatePlacement();
    } else if (!overlay && current !== original) {
      for (const id of [...current.symbols, current.selection]) map.removeLayer(id);
      map.removeSource(current.source);
      current = original;
      updatePlacement();
      for (const id of original.symbols) map.setPaintProperty(id, 'icon-opacity', 1);
      if (restore) return;
    }
    const data = emptyCollection();
    const layerOrder = Object.keys(layers);
    for (const { key, point, members } of locations.values()) {
      const present = [...new Set(members.map(({ layer }) => layer))];
      const order = Math.min(...present.map(layer => layerOrder.indexOf(layer)));
      const markerLayers = [...present].sort((a, b) =>
        Number(layers[a].collection === 'Birds') - Number(layers[b].collection === 'Birds') ||
        layerOrder.indexOf(a) - layerOrder.indexOf(b));
      const ring = sharedRings.find(({ minCount }) => members.length >= minCount);
      const icon = markerLayers.join('-') + (ring ? '-shared-' + ring.minCount : '');
      if (!map.hasImage(icon)) {
        const colors = markerLayers.map(id => layers[id].color);
        map.addImage(icon, markerImage(colors, ring), { pixelRatio: 2 });
      }
      data.features.push({
        type: 'Feature', geometry: { type: 'Point', coordinates: point },
        properties: { key, icon, count: members.length, order },
      });
    }
    if (data.features.length > batchSize) {
      data.features.sort((a, b) => a.properties.order - b.properties.order);
    }
    for (const [i, feature] of data.features.entries()) feature.properties.batch = Math.floor(i / batchSize);
    while (current.symbols.length * batchSize < data.features.length) addMarkerLayer(current);
    if (!overlay) savedData = conserveMemory && locations.size > batchSize ? data : undefined;
    map.getSource(current.source).setData(data);
  }
  function panelPadding(panel) {
    const mapBox = container.getBoundingClientRect();
    const card = panel.getBoundingClientRect();
    const inset = 16 + timeline.offsetHeight / 2;
    const padding = { top: inset, bottom: inset, left: 16, right: 16 };
    if (card.width > mapBox.width * 0.75) padding.bottom = mapBox.bottom - card.top + 16;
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
    // If the pin would sit under the search controls, move it just below them.
    // Centering the remaining strip can bury nearby places under the record card.
    const offsetY = clearPadding.top > padding.top
      ? clearPadding.top - container.clientHeight / 2
      : (padding.top - padding.bottom) / 2;
    const offset = [(clearPadding.left - clearPadding.right) / 2, offsetY];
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
    const inset = timeline.offsetHeight / 2;
    const onCanvas = x >= 0 && x < canvas.width && y >= inset && y < canvas.height - inset;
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
    }
    if (!recordIsVisible(target, panel)) {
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
    map.setFilter(current.selection, ['==', ['get', 'key'], key || '']);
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
    for (const hit of map.queryRenderedFeatures(box, { layers: current.symbols })) {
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
  // Camera jumps, fitting a search and restoring a shared view have no input event.
  function firstGesture({ originalEvent }) {
    if (!originalEvent || originalEvent.type === 'resize') return;
    map.off('movestart', firstGesture);
    track('atlas-map-interact');
  }
  if (track) map.on('movestart', firstGesture);
  document.getElementById('zoom-in').onclick = originalEvent =>
    map.zoomIn({ duration: reducedMotion() ? 0 : 230 }, { originalEvent });
  document.getElementById('zoom-out').onclick = originalEvent =>
    map.zoomOut({ duration: reducedMotion() ? 0 : 230 }, { originalEvent });
  document.getElementById('reset-view').onclick = () => {
    map.easeTo({ ...overview(), padding: noPadding, duration: reducedMotion() ? 0 : 420 });
    track?.('atlas-map-reset');
  };
  return { map, replace, focusRecord, revealRecord, focusLocations, select, resetPadding };
}
