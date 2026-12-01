const water = "#c6dbdb";
const paper = "#f3f0e2";
const label = ["get", "name"];
const byKind = (kind) => ["==", ["get", "kind"], kind];
const zoomStops = (...stops) => ["interpolate", ["linear"], ["zoom"], ...stops];

function localSource(filename) {
  return { type: "geojson", data: new URL(filename, import.meta.url).href };
}

async function compressedSource(filename) {
  const response = await fetch(new URL(filename, import.meta.url));
  if (!response.ok) throw new Error("Basemap data returned HTTP " + response.status);
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Some hosts apply Content-Encoding to .gz files, which fetch decodes.
  const body = new Response(bytes);
  const json = bytes[0] === 0x1f && bytes[1] === 0x8b
    ? new Response(body.body.pipeThrough(new DecompressionStream("gzip")))
    : body;
  return { type: "geojson", data: await json.json() };
}

const detailFilter = (kind) => ["all", byKind(kind), ["<=", ["get", "zoom"], ["zoom"]]];

// Local canvas glyphs use the same bundled web fonts as the record panel.
// Wait before MapLibre measures characters, since it caches each glyph face.
export async function loadMapFonts() {
  if (!document.fonts) return;
  await Promise.allSettled([
    document.fonts.load('400 16px "DM Sans"', "Atlas Ł"),
    document.fonts.load('400 16px "Spectral"', "Atlas"),
    document.fonts.load('italic 400 16px "Spectral Italic"', "Ocean"),
  ]);
}

function graticule() {
  const features = [];
  const addLine = (degree, coordinates) => {
    features.push({
      type: "Feature",
      properties: { interval: degree % 30 === 0 ? "major" : "minor" },
      geometry: { type: "LineString", coordinates },
    });
  };
  for (let longitude = -180; longitude < 180; longitude += 10) {
    addLine(longitude, [[longitude, -85], [longitude, 0], [longitude, 85]]);
  }
  for (let latitude = -80; latitude <= 80; latitude += 10) {
    addLine(latitude, [[-180, latitude], [-90, latitude], [0, latitude], [90, latitude], [180, latitude]]);
  }
  return { type: "geojson", data: { type: "FeatureCollection", features } };
}

function countryLabel(tier, minzoom) {
  return {
    id: `country-label-${tier}`,
    source: "labels",
    type: "symbol",
    minzoom,
    filter: ["all", byKind("country"), ["==", ["get", "tier"], tier]],
    layout: {
      "text-field": label,
      "text-font": ["DM Sans"],
      "text-size": zoomStops(1, 5.5, 3, 6.5, 5.5, 8),
      "text-pitch-alignment": "map",
      "text-max-width": 9,
      "text-letter-spacing": 0.035,
      "text-padding": 2,
      "symbol-sort-key": ["get", "rank"],
    },
    paint: {
      "text-color": "#566654",
      "text-halo-color": "#f2efdf",
      "text-halo-width": 0.6,
    },
  };
}

function placeNames(kind, minzoom, color, font = "DM Sans") {
  return {
    id: kind + "-names", type: "symbol", source: "places", minzoom,
    filter: detailFilter(kind),
    layout: {
      "text-field": kind === "city" ? ["concat", "• ", label] : label,
      "text-font": [font],
      "text-size": zoomStops(4, 10, 7, 12, 11, 14),
      "text-max-width": 12,
      "text-padding": 3,
      "symbol-sort-key": ["get", "zoom"],
    },
    paint: { "text-color": color, "text-halo-color": kind === "water" ? "#e4eded" : paper, "text-halo-width": 1.1 },
  };
}

export async function createStyle() {
  const [detail, places] = await Promise.all([
    compressedSource("./detail.geojson.gz"),
    compressedSource("./places.geojson.gz"),
  ]);
  return {
    version: 8,
    name: "Museum Atlas",
    projection: { type: "globe" },
    sources: {
      geography: {
        ...localSource("world.geojson"),
        attribution: "Natural Earth",
      },
      labels: localSource("labels.geojson"),
      provinces: localSource("provinces.geojson"),
      detail,
      places,
      relief: {
        type: "raster",
        tiles: [new URL("./relief/", import.meta.url).href + "{z}/{x}/{y}.webp?v=2"],
        tileSize: 512,
        maxzoom: 4,
      },
      graticule: graticule(),
    },
    layers: [
      {
        id: "ocean",
        type: "background",
        paint: { "background-color": water },
      },
      {
        id: "outer-shore",
        source: "geography",
        type: "line",
        maxzoom: 3,
        filter: byKind("coast"),
        layout: { "line-join": "round" },
        paint: {
          "line-color": "#abc5c3",
          "line-width": zoomStops(0, 4.2, 3, 8, 7, 10),
          "line-opacity": 0.9,
        },
      },
      {
        id: "nearshore-water",
        source: "geography",
        type: "line",
        maxzoom: 3,
        filter: byKind("coast"),
        layout: { "line-join": "round" },
        paint: { "line-color": "#d9e7df", "line-width": zoomStops(0, 3.3, 3, 6.6, 7, 8.6) },
      },
      {
        id: "land",
        source: "geography",
        type: "fill",
        maxzoom: 3,
        filter: byKind("land"),
        paint: {
          "fill-color": ["match", ["get", "tone"], 1, "#eeeddd", 2, "#f4efdf", 3, "#edf0e2",
            4, "#f3f0e2", 5, "#ecebdc", 6, "#f2eedf", 7, "#f0f0e3", paper],
          "fill-outline-color": "#c0c6b4",
        },
      },
      {
        id: "shoreline",
        source: "geography",
        type: "line",
        maxzoom: 3,
        filter: byKind("coast"),
        paint: { "line-color": "#9cae9f", "line-width": zoomStops(0, 0.55, 5, 1.1) },
      },
      {
        id: "detailed-land", source: "detail", type: "fill", minzoom: 3,
        filter: byKind("land"),
        paint: { "fill-color": paper },
      },
      {
        id: "minor-islands", source: "detail", type: "fill", minzoom: 4,
        filter: byKind("island"),
        paint: { "fill-color": paper, "fill-outline-color": "#aab8a8" },
      },
      {
        id: "shaded-relief", source: "relief", type: "raster", maxzoom: 10,
        paint: { "raster-opacity": zoomStops(0, 0.48, 3, 0.85, 7.75, 0.85, 10, 0), "raster-fade-duration": 0 },
      },
      {
        id: "rivers",
        source: "geography",
        type: "line",
        filter: byKind("river"),
        minzoom: 1,
        maxzoom: 3,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#acc9c7",
          "line-width": zoomStops(1, 0.45, 4, 1.05, 7, 1.6),
        },
      },
      {
        id: "lakes",
        source: "geography",
        type: "fill",
        maxzoom: 3,
        filter: byKind("lake"),
        paint: { "fill-color": water, "fill-outline-color": "#a3bdb4" },
      },
      {
        id: "detailed-rivers", source: "detail", type: "line", minzoom: 3,
        filter: detailFilter("river"),
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#85b0b6", "line-width": zoomStops(3, 0.75, 6, 1.1, 10, 1.8) },
      },
      {
        id: "detailed-lakes", source: "detail", type: "fill", minzoom: 3,
        filter: detailFilter("lake"),
        paint: { "fill-color": water, "fill-outline-color": "#9db7ad" },
      },
      {
        id: "secondary-graticule",
        source: "graticule",
        type: "line",
        filter: ["==", ["get", "interval"], "minor"],
        minzoom: 2,
        paint: {
          "line-color": "#729a98",
          "line-width": 0.55,
          "line-opacity": zoomStops(2, 0.04, 3, 0.24, 7, 0.15),
          "line-dasharray": [2, 4],
        },
      },
      {
        id: "main-graticule",
        source: "graticule",
        type: "line",
        filter: ["==", ["get", "interval"], "major"],
        paint: { "line-color": "#83a3a0", "line-width": 0.65, "line-opacity": 0.35 },
      },
      {
        id: "state-province-lines",
        source: "provinces",
        type: "line",
        minzoom: 2.5,
        paint: {
          "line-color": "#aeb5a4",
          "line-width": zoomStops(2.5, 0.5, 5, 0.95),
          "line-opacity": zoomStops(2.5, 0.1, 3.5, 0.82),
          "line-dasharray": [3, 2],
        },
      },
      {
        id: "international-boundaries",
        source: "geography",
        type: "line",
        filter: byKind("border"),
        paint: { "line-color": "#afb5a3", "line-width": zoomStops(0, 0.55, 4, 0.95, 7, 1.35) },
      },
      {
        id: "province-names",
        source: "labels",
        type: "symbol",
        filter: byKind("province"),
        minzoom: 3.4,
        layout: {
          "text-field": label,
          "text-font": ["DM Sans"],
          "text-size": zoomStops(3.4, 10, 6, 13),
          "text-letter-spacing": 0.05,
          "text-max-width": 8,
          "text-padding": 4,
          "symbol-sort-key": ["get", "rank"],
        },
        paint: { "text-color": "#71816e", "text-halo-color": paper, "text-halo-width": 1.1 },
      },
      countryLabel(2, 3.4),
      countryLabel(1, 2.15),
      countryLabel(0, 1.15),
      {
        id: "sea-names",
        source: "labels",
        type: "symbol",
        filter: byKind("sea"),
        minzoom: 2.3,
        maxzoom: 5,
        layout: {
          "text-field": label,
          "text-font": ["Spectral Italic"],
          "text-size": zoomStops(2.3, 12, 5, 15),
          "text-letter-spacing": 0.035,
          "text-padding": 4,
        },
        paint: { "text-color": "#628b8e", "text-halo-color": water, "text-halo-width": 1 },
      },
      {
        id: "ocean-names",
        source: "labels",
        type: "symbol",
        filter: byKind("ocean"),
        maxzoom: 5,
        layout: {
          "text-field": label,
          "text-font": ["Spectral Italic"],
          "text-size": zoomStops(0, 6, 1.3, 8, 3.4, 10.5),
          "text-pitch-alignment": "map",
          "text-letter-spacing": 0.08,
          "text-max-width": 14,
          "text-padding": 3,
        },
        paint: { "text-color": "#567f85", "text-halo-color": water, "text-halo-width": 0.6 },
      },
      {
        id: "continent-names",
        source: "labels",
        type: "symbol",
        filter: byKind("continent"),
        maxzoom: 2.8,
        layout: {
          "text-field": label,
          "text-font": ["Spectral"],
          "text-transform": "uppercase",
          "text-size": zoomStops(0, 10, 1.25, 14, 2.5, 18),
          "text-pitch-alignment": "map",
          "text-letter-spacing": 0.19,
          "text-max-width": 18,
          "text-padding": 5,
        },
        paint: {
          "text-color": "#687a66",
          "text-halo-color": paper,
          "text-halo-width": 1.4,
          "text-opacity": zoomStops(2.3, 1, 2.79, 0.2),
        },
      },
      placeNames("water", 4, "#527d87", "Spectral Italic"),
      placeNames("island", 5, "#647958", "Spectral Italic"),
      placeNames("city", 4, "#505d56"),
    ],
  };
}
