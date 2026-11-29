"""Generate the Atlas detail layers from downloaded Natural Earth files."""

import argparse
import gzip
import io
import json
import math
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from PIL import Image
from shapely.geometry import MultiPolygon, mapping, shape


def features(directory, dataset):
    return json.loads((directory / f"ne_10m_{dataset}.geojson").read_bytes())["features"]


def compact(value):
    if isinstance(value, float):
        return round(value, 5)
    if isinstance(value, (list, tuple)):
        return [compact(item) for item in value]
    return value


def feature(geometry, kind, **properties):
    geo = mapping(geometry)
    geo["coordinates"] = compact(geo["coordinates"])
    return {"type": "Feature", "geometry": geo, "properties": {"kind": kind, **properties}}


def write_collection(path, features):
    collection = json.dumps(
        {"type": "FeatureCollection", "features": features},
        ensure_ascii=False, separators=(",", ":"),
    ).encode("utf-8")
    path.write_bytes(gzip.compress(collection, mtime=0))


def land_parts(land, tolerance):
    parts = land.geoms if land.geom_type == "MultiPolygon" else [land]
    # Keep the original shoreline vertices on small islands.
    small, large = [], []
    for part in parts:
        (small if part.area < 0.05 else large).append(part)
    if large:
        yield MultiPolygon(large).simplify(tolerance, preserve_topology=True)
    if small:
        yield MultiPolygon(small)


def vector_layers(source, output):
    detail, places = [], []
    for dataset, kind, tolerance in (
        ("land", "land", 0.006),
        ("minor_islands", "island", 0),
        ("lakes", "lake", 0.003),
        ("rivers_lake_centerlines", "river", 0.004),
    ):
        for row in features(source, dataset):
            attrs = row["properties"]
            if attrs["featurecla"] == "Lake Centerline" or not row["geometry"]:
                continue
            geo = shape(row["geometry"])
            if not geo.is_valid:
                geo = geo.buffer(0)
            if kind == "land":
                detail.extend(feature(part, kind, zoom=0) for part in land_parts(geo, tolerance))
                continue
            simplified = geo.simplify(tolerance, preserve_topology=True) if tolerance else geo
            if simplified.is_empty:
                continue
            detail.append(feature(simplified, kind, zoom=math.ceil(attrs.get("min_zoom") or 0)))
            name = attrs.get("name_en") or attrs.get("name")
            if not name:
                continue
            zoom = max(4, math.ceil(attrs.get("min_label") or 7))
            if kind == "river":
                # Label one section of each feature along its longest branch.
                line = max(geo.geoms, key=lambda part: part.length) if geo.geom_type == "MultiLineString" else geo
                point = line.interpolate(0.5, normalized=True)
            else:
                point = geo.representative_point()
            places.append(feature(point, "water", name=name, zoom=zoom))

    for dataset, kind in (
        ("populated_places_simple", "city"),
        ("geography_regions_points", "island"),
        ("geography_marine_polys", "water"),
    ):
        for row in features(source, dataset):
            attrs = row["properties"]
            name = attrs.get("name_en") or attrs.get("name")
            if not name or not row["geometry"]:
                continue
            category = attrs["featurecla"]
            if kind == "island" and category not in {"island", "island group"}:
                continue
            if kind == "water" and category in {"ocean", "river"}:
                continue
            geo = shape(row["geometry"])
            zoom = math.ceil(attrs.get("min_label") or attrs.get("min_zoom") or 7)
            zoom = max(4 if kind == "city" else 5, zoom)
            places.append(feature(geo.representative_point(), kind, name=name, zoom=zoom))
    places.sort(key=lambda item: item["properties"]["zoom"])
    write_collection(output / "detail.geojson.gz", detail)
    write_collection(output / "places.geojson.gz", places)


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
    with ZipFile(source / "SR_50M.zip") as archive:
        original = Image.open(io.BytesIO(archive.read("SR_50M.tif")))
    tile_size, max_zoom = 512, 4
    side = tile_size << max_zoom
    gray = np.asarray(original.resize((side, original.height), Image.Resampling.BILINEAR))
    rows = (np.arange(side) + 0.5) / side
    latitude = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * rows))))
    source_y = (90 - latitude) * original.height / 180 - 0.5
    nearest = np.floor(source_y).astype(int)
    weight = (source_y - nearest).astype(np.float32)[:, None]
    # The Natural Earth raster fills water with gray 206. Turn that tone
    # transparent and keep the darker hillside shading over the base colors.
    alpha = np.empty((side, side), dtype=np.uint8)
    for start in range(0, side, tile_size):
        band = slice(start, start + tile_size)
        north, fraction = nearest[band], weight[band]
        shade = gray[north] * (1 - fraction) + gray[north + 1] * fraction
        alpha[band] = np.clip((205 - shade) * 1.65, 0, 125)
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
    args = parser.parse_args()
    basemap = Path(__file__).resolve().parent / "site" / "basemap"
    vector_layers(args.downloads, basemap)
    relief_tiles(args.downloads, basemap)
