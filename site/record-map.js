import { createStyle, loadMapFonts } from './basemap/style.js';

export const layers = {
  eggs: { name: 'Eggs', color: '#ae5536' },
  skins: { name: 'Skins', color: '#996b21' },
  taxidermy: { name: 'Taxidermy', color: '#784b87' },
  types: { name: 'Types', color: '#236653' },
};

export function positionKey([lon, lat]) {
  return [lon === 180 ? -180 : lon, lat].join(',');
}

export function visibleLocations(snapshot, enabled) {
  const locations = new Map();
  for (const layer of Object.keys(layers)) {
    if (!enabled.has(layer)) continue;
    for (const record of snapshot.layers[layer].records) {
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

function markerImage(layer, ring, secondLayer) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext('2d');
  ctx.translate(24, 24);
  let color = layers[layer].color;
  if (secondLayer) {
    const split = ctx.createLinearGradient(-24, 0, 24, 0);
    split.addColorStop(0, color);
    split.addColorStop(0.5, color);
    split.addColorStop(0.5, layers[secondLayer].color);
    split.addColorStop(1, layers[secondLayer].color);
    color = split;
  }
  if (ring) {
    ctx.beginPath();
    ctx.arc(0, 0, ring.radius, 0, Math.PI * 2);
    ctx.fillStyle = '#faf8ed';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = ring.width;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(0, 0, ring ? 9 : 15, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#fff9e6';
  ctx.stroke();
  return ctx.getImageData(0, 0, 48, 48);
}

function initialView(container) {
  const shorterSide = Math.min(container.clientWidth, container.clientHeight);
  return {
    center: [-79.996, 40.441], // Pittsburgh, Pennsylvania
    zoom: Math.max(0, Math.log2(shorterSide / 512) + 1.4),
    bearing: 0, pitch: 0,
  };
}

const emptyCollection = () => ({ type: 'FeatureCollection', features: [] });
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const noPadding = { top: 0, bottom: 0, left: 0, right: 0 };

export async function createRecordMap(container, onChoose, onCoordinates, onError) {
  const [style] = await Promise.all([createStyle(), loadMapFonts()]);
  maplibregl.setWorkerUrl(new URL('./vendor/maplibre-gl-worker.js', import.meta.url).href);
  const map = new maplibregl.Map({
    container, style, ...initialView(container), attributionControl: false,
    renderWorldCopies: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    maxPitch: 0, maxZoom: 20,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  map.addControl(new maplibregl.ScaleControl({ maxWidth: 88, unit: 'metric' }), 'bottom-left');
  await new Promise((resolve, reject) => {
    map.once('load', resolve);
    map.once('error', event => reject(event.error));
  });
  map.on('error', event => onError(event.error));
  for (const layer of Object.keys(layers)) {
    map.addImage(layer, markerImage(layer), { pixelRatio: 2 });
  }
  for (const ring of sharedRings) {
    const suffix = '-shared-' + ring.minCount;
    for (const layer of Object.keys(layers)) {
      map.addImage(layer + suffix, markerImage(layer, ring), { pixelRatio: 2 });
    }
    map.addImage('eggs-types' + suffix, markerImage('eggs', ring, 'types'), { pixelRatio: 2 });
  }
  map.addSource('catalogue', { type: 'geojson', data: emptyCollection(), maxzoom: 20 });
  map.addLayer({
    id: 'selection', type: 'circle', source: 'catalogue', filter: ['==', ['get', 'key'], ''],
    paint: { 'circle-radius': scaledMarkerSize(8), 'circle-pitch-alignment': 'map', 'circle-color': '#fffdfa', 'circle-opacity': 0.6,
      'circle-stroke-width': 2, 'circle-stroke-color': '#224e45' },
  });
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
  let locations = new Map();
  function replace(next) {
    locations = next;
    const data = emptyCollection();
    for (const { key, point, members } of locations.values()) {
      const first = members[0].layer;
      const eggsAndTypes = members.some(({ layer }) => layer === 'eggs') && members.some(({ layer }) => layer === 'types');
      const ring = sharedRings.find(({ minCount }) => members.length >= minCount);
      const icon = (eggsAndTypes ? 'eggs-types' : first) + (ring ? '-shared-' + ring.minCount : '');
      data.features.push({
        type: 'Feature', geometry: { type: 'Point', coordinates: point },
        properties: { key, icon, count: members.length, order: Object.keys(layers).indexOf(first) },
      });
    }
    map.getSource('catalogue').setData(data);
  }
  function focusRecord(point, panel) {
    const mapBox = container.getBoundingClientRect();
    const card = panel.getBoundingClientRect();
    const padding = { top: 16, bottom: 16, left: 16, right: 16 };
    if (card.width > mapBox.width * 0.75) padding.bottom += mapBox.bottom - card.top;
    else padding.right += mapBox.right - card.left;
    const availableWidth = mapBox.width - padding.left - padding.right;
    const availableHeight = mapBox.height - padding.top - padding.bottom;
    const shorterSide = Math.max(1, Math.min(availableWidth, availableHeight));
    // Target roughly 2,300 km across the clear map area. MapLibre zoom is latitude-adjusted.
    const latitude = Math.min(Math.abs(point[1]), 85) * Math.PI / 180;
    const parallelKm = 40075 * Math.cos(latitude);
    const zoom = Math.log2(shorterSide * parallelKm / (512 * 2300));
    map.jumpTo({ center: point, zoom, padding });
  }
  function select(key) {
    map.setFilter('selection', ['==', ['get', 'key'], key || '']);
    if (!key && map.getPadding().right) map.jumpTo({ padding: noPadding });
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
  map.getCanvas().setAttribute('aria-label', 'Bird collection map. Arrow keys pan, plus and minus zoom, Enter opens the nearest visible location.');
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
  return { map, replace, focusRecord, select };
}
