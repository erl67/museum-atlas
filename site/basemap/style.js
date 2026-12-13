const water = "#c6dbdb";
const paper = "#f3f0e2";
const label = ["get", "name"];
const byKind = (kind) => ["==", ["get", "kind"], kind];
const zoomStops = (...stops) => ["interpolate", ["linear"], ["zoom"], ...stops];

function localSource(filename) {
  return { type: "geojson", data: new URL(filename, import.meta.url).href };
}

// The opening globe needs neither the index nor the regional tile groups.
let tileIndex;
const groups = new Map();
async function readTiles(file) {
  const response = await fetch(new URL("tiles/" + file, import.meta.url));
  if (!response.ok) throw new Error("Basemap data returned HTTP " + response.status);
  // Some hosts apply Content-Encoding to .gz files, which fetch decodes.
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = new Response(bytes);
  return bytes[0] === 0x1f && bytes[1] === 0x8b
    ? new Response(body.body.pipeThrough(new DecompressionStream("gzip"))).json()
    : body.json();
}

function vectorTile(tile) {
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(tile) : Uint8Array.from(atob(tile), c => c.charCodeAt(0));
  return { data: bytes.buffer };
}

maplibregl.addProtocol("atlas", async ({ url }, { signal }) => {
  tileIndex ??= readTiles("index.json").catch(error => {
    tileIndex = undefined;
    throw error;
  });
  const { span, levels, water: waterTile } = await tileIndex;
  signal.throwIfAborted();
  const [z, x, y] = new URL(url).pathname.slice(1).split("/").map(Number);
  const hash = levels[z][Math.floor(x / span) * (2 ** z / span) + Math.floor(y / span)];
  if (hash === "") return vectorTile(waterTile);
  // Neighboring tiles share one request, even if the first tile gets cancelled.
  // Bound decoded groups in memory. Older files can be reused from HTTP cache.
  if (!groups.has(hash)) {
    if (groups.size >= 8) groups.delete(groups.keys().next().value);
    groups.set(hash, readTiles(hash + ".json.gz").catch(error => {
      groups.delete(hash);
      throw error;
    }));
  }
  const tiles = await groups.get(hash);
  signal.throwIfAborted();
  return vectorTile(tiles[(x % span) * span + y % span] || waterTile);
});

const detail = kind => ({
  source: "detail", "source-layer": kind,
  filter: ["<=", ["get", "zoom"], ["zoom"]],
});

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
  const city = kind === "city";
  const smallTown = [">", ["get", "rank"], -50000];
  const size = city
    ? zoomStops(4, 10, 7, ["case", smallTown, 10.5, 12], 11, ["case", smallTown, 12, 14])
    : zoomStops(4, 10, 7, 12, 11, 14);
  return {
    id: kind + "-names", type: "symbol", ...detail(kind), minzoom,
    layout: {
      "text-field": kind === "peak" ? ["concat", "△ ", label] : label,
      "text-font": [font],
      "text-size": kind === "county" ? zoomStops(8, 11.5, 11, 13) : size,
      "text-max-width": 12,
      "text-padding": city ? 3.5 : 3,
      "symbol-sort-key": ["get", city ? "rank" : "zoom"],
      ...(city ? {
        // Try the two sides first, then allow room for a marker on the town.
        "text-variable-anchor-offset": [
          "left", [0.45, 0], "right", [-0.45, 0], "top", [0, 1.3], "bottom", [0, -1.3],
          "top-left", [1, 1], "bottom-left", [1, -1], "top-right", [-1, 1], "bottom-right", [-1, -1],
        ],
      } : {
        "text-variable-anchor": ["center", "top", "bottom", "left", "right"],
      }),
    },
    paint: { "text-color": color, "text-halo-color": kind === "water" ? "#e4eded" : paper, "text-halo-width": 1.1 },
  };
}

export function createStyle() {
  return {
    version: 8,
    name: "Museum Atlas",
    projection: { type: "globe" },
    sources: {
      geography: {
        ...localSource("world.geojson"),
        maxzoom: 2,
        attribution: "Natural Earth",
      },
      labels: localSource("labels.geojson"),
      detail: {
        type: "vector",
        tiles: ["atlas://detail/{z}/{x}/{y}"],
        minzoom: 3, maxzoom: 7,
        attribution: "Natural Earth · US Census Bureau · GeoNames (CC BY 4.0)",
      },
      relief: {
        type: "raster",
        tiles: [new URL("./relief/", import.meta.url).href + "{z}/{x}/{y}.webp"],
        tileSize: 512,
        maxzoom: 5,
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
        id: "lakes",
        source: "geography",
        type: "fill",
        filter: byKind("lake"),
        paint: { "fill-color": water, "fill-outline-color": "#a3bdb4" },
      },
      // Keep the overview underneath until each regional tile can replace it.
      {
        id: "regional-ocean", source: "detail", "source-layer": "ocean", type: "fill", minzoom: 3,
        paint: { "fill-color": water, "fill-antialias": false },
      },
      {
        id: "detailed-land", ...detail("land"), type: "fill", minzoom: 3,
        paint: { "fill-color": paper },
      },
      {
        id: "minor-islands", ...detail("islet"), type: "fill", minzoom: 4,
        paint: { "fill-color": paper, "fill-outline-color": "#aab8a8" },
      },
      {
        id: "reefs", ...detail("reef"), type: "line", minzoom: 7,
        paint: { "line-color": "#89b3ad", "line-width": 1.1, "line-dasharray": [2, 2] },
      },
      {
        id: "parks", ...detail("park"), type: "fill", minzoom: 7,
        paint: { "fill-color": "#c5d6af", "fill-opacity": 0.45, "fill-outline-color": "#a4b793" },
      },
      {
        id: "shaded-relief", source: "relief", type: "raster", maxzoom: 11,
        paint: { "raster-opacity": zoomStops(0, 0.48, 3, 0.85, 7.5, 0.85, 8.75, 0.68, 11, 0), "raster-fade-duration": 0 },
      },
      {
        id: "highways", ...detail("road"), type: "line", minzoom: 8,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#c5aa83", "line-opacity": 0.7,
          "line-width": zoomStops(8, 0.8, 11, 1.6),
        },
      },
      {
        id: "railroads", ...detail("railroad"), type: "line", minzoom: 9,
        layout: { "line-join": "round" },
        paint: {
          "line-color": "#706b73", "line-dasharray": [5, 2.5],
          "line-width": zoomStops(9, 0.9, 11, 1.25, 14, 1.5),
          "line-opacity": zoomStops(9, 0.32, 10, 0.55, 12, 0.65),
        },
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
        id: "detailed-rivers", ...detail("river"), type: "line", minzoom: 3,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
          "line-color": "#85b0b6",
          "line-width": zoomStops(3, 0.75, 6, ["case", ["==", ["get", "minor"], 1], 0.6, 1.1],
            10, ["case", ["==", ["get", "minor"], 1], 1.1, 1.8]),
        },
      },
      {
        id: "detailed-lakes", ...detail("lake"), type: "fill", minzoom: 3,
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
        id: "county-lines", ...detail("county-line"), type: "line", minzoom: 7,
        paint: {
          "line-color": "#909883", "line-dasharray": [3, 2],
          "line-width": zoomStops(7, 0.55, 10, 1), "line-opacity": zoomStops(7, 0.44, 9, 0.72),
        },
      },
      {
        id: "state-province-lines",
        ...detail("province-line"),
        type: "line",
        minzoom: 3,
        paint: {
          "line-color": "#aeb5a4",
          "line-width": zoomStops(3, 0.65, 5, 0.95, 9, 1.65),
          "line-opacity": zoomStops(3, 0.5, 3.5, 0.82),
          "line-dasharray": [3, 2],
        },
      },
      {
        id: "international-boundaries",
        source: "geography",
        type: "line",
        maxzoom: 3,
        filter: byKind("border"),
        paint: { "line-color": "#afb5a3", "line-width": zoomStops(0, 0.55, 4, 0.95, 7, 1.35) },
      },
      {
        id: "detailed-boundaries", ...detail("border"), type: "line", minzoom: 3,
        paint: { "line-color": "#9da58e", "line-width": zoomStops(3, 0.95, 7, 1.35, 10, 2) },
      },
      {
        id: "city-points", ...detail("city"), type: "circle", minzoom: 4,
        paint: {
          "circle-color": "#596454", "circle-radius": zoomStops(4, 1.4, 9, 2),
          "circle-stroke-width": 0.8, "circle-stroke-color": paper,
        },
      },
      placeNames("county", 8, "#727b67", "Spectral Italic"),
      placeNames("landform", 5, "#748064", "Spectral Italic"),
      placeNames("reserve", 7, "#577451", "Spectral Italic"),
      placeNames("peak", 5, "#72684e", "Spectral Italic"),
      {
        id: "river-names", type: "symbol", source: "detail", "source-layer": "river", minzoom: 5,
        filter: ["all", ["has", "name"], ["<=", ["get", "labelZoom"], ["zoom"]]],
        layout: {
          "symbol-placement": "line", "symbol-spacing": 420, "text-max-angle": 28,
          "text-field": label, "text-font": ["Spectral Italic"], "text-offset": [0, -0.68],
          "text-size": zoomStops(5, 10, 9, 12), "text-padding": 4,
        },
        paint: { "text-color": "#527d87", "text-halo-color": paper, "text-halo-width": 1.1 },
      },
      {
        id: "province-names",
        source: "detail", "source-layer": "province",
        filter: ["all", ["<=", ["get", "zoom"], ["zoom"]], ["<", ["zoom"], ["get", "until"]]],
        type: "symbol",
        minzoom: 4,
        layout: {
          "text-field": label,
          "text-font": ["DM Sans"],
          "text-size": zoomStops(3.4, 10, 6, 13),
          "text-letter-spacing": 0.05,
          "text-max-width": 8,
          "text-variable-anchor": ["center", "top", "bottom", "left", "right"],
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
      placeNames("water", 5, "#527d87", "Spectral Italic"),
      placeNames("island", 5, "#647958", "Spectral Italic"),
      placeNames("territory", 5, "#566654"),
      placeNames("city", 4, "#505d56"),
    ],
  };
}
