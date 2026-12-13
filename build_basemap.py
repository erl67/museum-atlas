"""Build self-hosted regional vector tiles and shaded relief. See site/basemap/SOURCES.txt."""

import argparse
import io
import json
import math
import subprocess
import tempfile
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from PIL import Image
import shapefile
import shapely
from shapely.geometry import Point, mapping, shape


def features(directory, dataset):
    path = directory / f"ne_10m_{dataset}.geojson"
    for row in json.loads(path.read_bytes())["features"]:
        if row["geometry"]:
            yield {k.lower(): v for k, v in row["properties"].items()}, row["geometry"]


def feature(geometry, kind, zoom, **properties):
    return {"type": "Feature", "geometry": geometry,
            "properties": {"kind": kind, "zoom": zoom, **properties}}


def label(geometry, kind, name, zoom, **properties):
    if geometry["type"] != "Point":
        area = shape(geometry)
        if area.geom_type == "MultiPolygon":
            area = max(area.geoms, key=lambda p: p.area)
        point = area.centroid
        geometry = mapping(point if area.contains(point) else area.representative_point())
    return feature(geometry, kind, zoom, name=name, **properties)


def name_key(name):
    return "".join(c for c in unicodedata.normalize("NFKD", name.casefold()) if c.isalnum())


def nearby(a, b, km):
    dx = (a[0] - b[0] + 180) % 360 - 180
    return math.hypot(dx * math.cos(math.radians(a[1])), a[1] - b[1]) * 111.2 <= km


def settlements(source):
    # Keep the existing Natural Earth names, stations, capitals and label priorities.
    # Some places lack GeoNames IDs or have stale IDs. Check nearby spellings too.
    ids, names = defaultdict(list), defaultdict(list)
    occupied = set()
    places = sorted(features(source, "populated_places"), key=lambda f: f[0]["min_zoom"])
    for attrs, geo in places:
        point = geo["coordinates"]
        name = attrs["name"]
        if attrs["name_en"] and name_key(name) == name_key(attrs["name_en"]):
            name = attrs["name_en"]
        population = attrs["pop_max"] or 0
        city_id = attrs["geonamesid"] or 0
        if city_id > 0 and any(nearby(point, p, 10) for p in ids.get(city_id, ())):
            continue
        zoom = max(4, math.ceil(attrs["min_zoom"] or 7))
        if attrs["adm0cap"]:
            zoom = min(zoom, 5)
        yield feature(geo, "city", zoom, name=name, rank=-population)
        occupied.add(tuple(round(v, 3) for v in point))
        if city_id > 0:
            ids[city_id].append(point)
        for key in ("name", "nameascii", "name_en"):
            if attrs.get(key):
                names[name_key(attrs[key])].append(point)

    candidates = []
    with ZipFile(source / "cities500.zip") as archive:
        for line in archive.open("cities500.txt"):
            row = line.decode("utf-8").split("\t")
            population = int(row[14])
            if population >= 5000 and row[7] in {"PPL", "PPLC", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLA5"}:
                candidates.append((population, int(row[0]), row[1], row[2], [float(row[5]), float(row[4])]))
    for population, city_id, name, ascii_name, point in sorted(candidates, reverse=True):
        position = tuple(round(v, 3) for v in point)
        if position in occupied or any(nearby(point, p, 35) for p in ids.get(city_id, ())):
            continue
        keys = {name_key(name), name_key(ascii_name)}
        if any(nearby(point, p, 10) for key in keys for p in names.get(key, ())):
            continue
        occupied.add(position)
        for key in keys:
            names[key].append(point)
        zoom = next(z for z, minimum in enumerate((1000000, 200000, 50000, 15000, 7500, 5000), 5)
                    if population >= minimum)
        yield feature({"type": "Point", "coordinates": point}, "city", zoom, name=name, rank=-population)


def cities(source):
    # Defer close neighbors in metropolitan areas without penalizing isolated
    # towns. Reserve roughly one label's worth of space at each display scale.
    occupied = set()
    for city in sorted(settlements(source), key=lambda f: f["properties"]["rank"]):
        lon, lat = city["geometry"]["coordinates"]
        x = (lon + 180) / 360
        y = (1 - math.asinh(math.tan(math.radians(max(-85, min(85, lat))))) / math.pi) / 2
        attrs = city["properties"]
        for z in range(attrs["zoom"], 11):
            width = 512 << z
            cell = z, int(x * width / 80), int(y * width / 36)
            if attrs["zoom"] == z and cell in occupied:
                attrs["zoom"] += 1
            occupied.add(cell)
        yield city


def counties(source):
    # Keep only edges shared by two counties in the same state. This avoids
    # double strokes and a second, mismatched shoreline or state outline.
    states = defaultdict(list)
    with shapefile.Reader(str(source / "cb_2024_us_county_500k.zip")) as reader:
        for row in reader.iterShapeRecords():
            geo = row.shape.__geo_interface__
            yield label(geo, "county", row.record.NAMELSAD, 8)
            states[row.record.STATEFP].append(shape(geo).boundary)
    for lines in states.values():
        index = shapely.STRtree(lines)
        for i, line in enumerate(lines):
            for j in sorted(index.query(line)):
                if i < j:
                    shared = shapely.line_merge(line.intersection(lines[j]))
                    if not shared.is_empty:
                        yield feature(mapping(shared.simplify(0.0005)), "county-line", 7)


def admin_zoom(minimum):
    # Show large divisions early and defer dense networks of small districts.
    return min(8, max(3, math.ceil((minimum or 9) * 0.7)))


def administration(source, city_points):
    for attrs, geo in features(source, "admin_0_boundary_lines_land"):
        yield feature(geo, "border", 3)
    for attrs, geo in features(source, "admin_1_states_provinces_lines"):
        yield feature(geo, "province-line", admin_zoom(attrs["min_zoom"]))
    for attrs, geo in features(source, "admin_1_states_provinces"):
        name = attrs["name_en"] or attrs["name"]
        if not name or attrs["min_label"] == 18:
            continue
        point = Point(attrs["longitude"], attrs["latitude"])
        if shape(geo).contains(point):
            geo = mapping(point)
        zoom = max(4, admin_zoom(attrs["min_label"]))
        item = label(geo, "province", name, zoom, rank=attrs["scalerank"])
        # Avoid a second Paris or Bogotá label for the namesake district.
        distance = 75 if (attrs["sameascity"] or 0) >= 7 else 12
        city_zoom = min((z for p, z in city_points.get(name_key(name), ())
                         if nearby(item["geometry"]["coordinates"], p, distance)), default=21)
        if zoom < city_zoom:
            item["properties"]["until"] = city_zoom
            yield item
    yield from counties(source)


def river_sections(name, geo):
    if name != "Ucayali":
        yield name, geo
        return
    # Natural Earth joins four named rivers into one line from southern Peru.
    # Split at the vertices closest to the confluences, preserving the geometry.
    points, = geo["coordinates"]
    for reach, junction in (("Apurímac", (-73.979, -12.263)), ("Ene", (-74.25, -11.15)),
                            ("Tambo", (-73.75, -10.70))):
        end = min(range(len(points)), key=lambda i: math.dist(points[i], junction))
        if not 0 < end < len(points) - 1 or not nearby(points[end], junction, 5):
            raise ValueError("Check the new Ucayali geometry against the river junctions")
        yield reach, {"type": "LineString", "coordinates": points[:end + 1]}
        points = points[end:]
    yield name, {"type": "LineString", "coordinates": points}


def hydrography(source):
    for region in ("", "_north_america", "_europe", "_australia"):
        for attrs, geo in features(source, "lakes" + region):
            # The global layer misnames Maggiore and duplicates Lake Bolsena
            # as Bracciano. The European supplement has the correct Bolsena.
            if attrs["ne_id"] == 1159118119:
                continue
            yield feature(geo, "lake", max(3, math.ceil(attrs["min_zoom"])))
            name = attrs.get("name_en") or attrs.get("name")
            if attrs["ne_id"] == 1159116693:
                name = "Lake Maggiore"
            elif attrs["ne_id"] == 1159109333:
                name = "Lake Como"
            if name:
                yield label(geo, "water", name, max(5, math.ceil(attrs["min_label"] or 8)))
        for attrs, geo in features(source, "rivers" + (region or "_lake_centerlines")):
            if not attrs["featurecla"] or attrs["featurecla"] == "Lake Centerline":
                continue
            name = attrs.get("name_en") or attrs.get("name")
            for reach, line in river_sections(name, geo):
                props = {"name": reach, "labelZoom": max(5, math.ceil(attrs["min_label"] or 8))} if reach else {}
                yield feature(line, "river", max(3, math.ceil(attrs["min_zoom"])),
                              minor=int(attrs["scalerank"] >= 10), **props)


def physical(source):
    for attrs, geo in features(source, "land"):
        if attrs["featurecla"] != "Null island":
            # Split far-flung multipart features before spatial indexing.
            for polygon in geo["coordinates"]:
                yield feature({"type": "Polygon", "coordinates": polygon}, "land", 3)
    for attrs, geo in features(source, "minor_islands"):
        yield feature(geo, "islet", 4)
    for attrs, geo in features(source, "reefs"):
        yield feature(geo, "reef", 7)
    yield from hydrography(source)

    seen = defaultdict(list)
    # The overview omits many small islands, including Dominica and Barbados.
    overview = Path(__file__).with_name("site") / "basemap" / "labels.geojson"
    countries = {name_key(f["properties"]["name"]) for f in json.loads(overview.read_bytes())["features"]
                 if f["properties"]["kind"] == "country"}
    for attrs, _ in features(source, "admin_0_map_units"):
        name = attrs["name_en"] or attrs["name"]
        if (attrs["type"] not in {"Sovereign country", "Country", "Dependency", "Geo unit"}
                or attrs["iso_a2"] == "-99" or attrs["min_label"] < 3 or name_key(name) in countries
                or attrs["label_x"] is None):
            continue
        point = [attrs["label_x"], attrs["label_y"]]
        seen[name_key(name)].append(point)
        yield feature({"type": "Point", "coordinates": point}, "territory",
                      max(5, math.ceil(attrs["min_label"])), name=name)
    for dataset in ("geography_regions_points", "geography_regions_polys", "geography_regions_elevation_points",
                    "geography_marine_polys"):
        for attrs, geo in features(source, dataset):
            category = attrs["featurecla"].lower()
            name = attrs.get("name_en") or attrs["name"]
            if attrs["name"] == "CORD. CENTRAL":
                # The two Central ranges share a misleading English alias.
                name = "Cordillera Central"
            if not name or category in {"continent", "ocean", "river", "dragons-be-here", "pole", "spot elevation"}:
                continue
            if dataset == "geography_marine_polys":
                kind = "water"
            elif category in {"island", "island group", "cape", "pen/cape", "peninsula"}:
                kind = "island"
            elif category == "mountain":
                kind = "peak"
            else:
                kind = "landform"
            zoom = max(5, math.ceil(attrs.get("min_label") or attrs.get("min_zoom") or 7))
            item = label(geo, kind, name, zoom)
            point = item["geometry"]["coordinates"]
            key = name_key(name)
            if key not in countries and not any(nearby(point, p, 100) for p in seen[key]):
                yield item
                seen[key].append(point)


def parks_and_transport(source):
    for dataset in ("area", "point"):
        for attrs, geo in features(source, "parks_and_protected_lands_" + dataset):
            if dataset == "area":
                yield feature(geo, "park", 7)
            elif attrs["unit_type"] not in {"National Park", "National Preserve", "National Recreation Area",
                                            "National Seashore", "National Lakeshore", "National Monument"}:
                continue
            yield label(geo, "reserve", attrs["unit_name"], 7 if dataset == "area" else 9)
    for attrs, geo in features(source, "roads"):
        if attrs["featurecla"] != "Road" or attrs["ignore"]:
            continue
        if attrs["type"] in {"Major Highway", "Beltway"} or attrs["expressway"]:
            yield feature(geo, "road", 8)
        elif attrs["type"] == "Secondary Highway" or attrs["min_zoom"] <= 4:
            yield feature(geo, "road", 9)
    for attrs, geo in features(source, "railroads"):
        # Keep the three highest-priority ranks. Some ferry crossings use code 6
        # even when the source classifies the line as a railroad.
        if attrs["featurecla"] == "Railroad" and attrs["scalerank"] <= 6 and attrs["other_code"] != 6:
            yield feature(geo, "railroad", 9)


def vector_layers(source, output):
    counts = Counter()
    city_points = defaultdict(list)
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "detail.geojson"
        with path.open("w", encoding="utf-8") as out:
            out.write('{"type":"FeatureCollection","features":[')
            for group in (cities(source), physical(source), administration(source, city_points), parks_and_transport(source)):
                for item in group:
                    attrs = item["properties"]
                    if attrs["kind"] == "city":
                        city_points[name_key(attrs["name"])].append((item["geometry"]["coordinates"], attrs["zoom"]))
                    if counts:
                        out.write(",")
                    counts[attrs["kind"]] += 1
                    out.write(json.dumps(item, separators=(",", ":"), ensure_ascii=False, allow_nan=False))
            print(counts, flush=True)
            out.write("]}")
        subprocess.run(["node", Path(__file__).with_name("build_tiles.cjs"), path, output / "tiles"], check=True)


def match_tile_edges(alpha, tile_size):
    # MapLibre clamps sampling at each tile edge. Give the two sides of
    # every shared edge the same tone so that overzoom can't create a seam.
    def match(first, second):
        average = (first.astype(np.uint16) + second + 1) // 2
        first[:] = second[:] = average

    match(alpha[:, -1], alpha[:, 0])  # The world wraps at the antimeridian.
    for edge in range(tile_size, alpha.shape[0], tile_size):
        match(alpha[:, edge - 1], alpha[:, edge])
        match(alpha[edge - 1], alpha[edge])


def relief_tiles(source, output):
    tile_size, max_zoom = 512, 5
    side = tile_size << max_zoom
    # Permit the known 21600 x 10800 source, which exceeds Pillow's default limit.
    limit = Image.MAX_IMAGE_PIXELS
    try:
        Image.MAX_IMAGE_PIXELS = 21600 * 10800
        with ZipFile(source / "SR_HR.zip") as archive, Image.open(io.BytesIO(archive.read("SR_HR.tif"))) as original:
            if original.size != (21600, 10800) or original.mode != "L":
                raise ValueError("Expected Natural Earth 1:10m Shaded Relief Basic (large)")
            gray = np.asarray(original.resize((side, original.height), Image.Resampling.BILINEAR))
    finally:
        Image.MAX_IMAGE_PIXELS = limit
    rows = (np.arange(side) + 0.5) / side
    latitude = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * rows))))
    source_y = (90 - latitude) * gray.shape[0] / 180 - 0.5
    nearest = np.floor(source_y).astype(int)
    weight = (source_y - nearest).astype(np.float32)[:, None]
    # The Natural Earth raster fills water with gray 206. Turn that tone
    # transparent and keep the darker hillside shading over the base colors.
    alpha = np.empty((side, side), dtype=np.uint8)
    for start in range(0, side, tile_size):
        band = slice(start, start + tile_size)
        north, fraction = nearest[band], weight[band]
        shade = gray[north] * (1 - fraction) + gray[north + 1] * fraction
        # Roll off very dark slopes gradually so mountain ridges retain texture.
        alpha[band] = 125 * np.tanh(np.maximum(205 - shade, 0) * (1.65 / 125))
    relief = Image.fromarray(alpha)
    for zoom in range(max_zoom + 1):
        count = 1 << zoom
        level_size = tile_size * count
        level = np.array(relief.resize((level_size, level_size), Image.Resampling.BOX))
        match_tile_edges(level, tile_size)
        for x in range(count):
            folder = output / "relief" / str(zoom) / str(x)
            folder.mkdir(parents=True, exist_ok=True)
            for y in range(count):
                tile_alpha = level[y * tile_size:(y + 1) * tile_size, x * tile_size:(x + 1) * tile_size]
                tile = Image.new("RGBA", (tile_size, tile_size), (67, 82, 63, 0))
                tile.putalpha(Image.fromarray(tile_alpha))
                tile.save(folder / f"{y}.webp", lossless=True, method=3)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("downloads", type=Path)
    parser.add_argument("--only", choices=("vectors", "relief"))
    args = parser.parse_args()
    basemap = Path(__file__).resolve().parent / "site" / "basemap"
    if args.only != "relief":
        vector_layers(args.downloads, basemap)
    if args.only != "vectors":
        relief_tiles(args.downloads, basemap)
