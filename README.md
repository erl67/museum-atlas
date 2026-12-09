# Museum Atlas

Museum Atlas is an independent project that maps collecting localities from the Carnegie Museum of Natural History bird and herpetology collections. Select a point on the globe to read the catalogue records associated with that place. [Open the atlas](https://ericlaslo.com/birds/atlas/)

## What’s on the map

The atlas opens with **Eggs, Taxidermy and Types**, showing 12,508 layer entries at 2,335 positions. All 207,377 unique CM bird catalogue numbers in the August 2026 ORNIS export are searchable. Of these, 204,228 have a map position and 3,149 have no usable coordinates. E841 appears in both Eggs and Types.

| Bird layer | Mapped entries |
| --- | ---: |
| Eggs | 10,325 |
| Taxidermy | 1,649 |
| Types | 534 |
| Skins | 167,772 |
| Skeletons | 16,589 |
| Fluids | 6,778 |
| Flatskins | 438 |
| Nests | 18 |
| Misc / Other | 126 |

Open the **Birds** menu to choose preparations. Each card gives the original preparation wording. The **Herps** menu includes 170,040 amphibian and reptile records from the December 7, 2026 GBIF download. Of these, 166,191 have a map position and 3,849 have no usable coordinates. Both collections load their records by selected preparation.

## Reading the map

Open **Birds** in the upper-left corner and use its checkboxes to choose layers. A ring marks a position shared by several visible records. Select it and choose a catalogue number. A brown-and-green marker means both Eggs and Types are visible there.

Under Herps, select **Types** to search specimens identified as Holotype in the GBIF typeStatus field. Each holotype appears once, under Types, and its card retains the original preparation. Blue circles mark Herps localities. Alcohol specimens use the original blue, and each of the other preparation groups has a shade that matches its swatch in the Herps menu. At shared locations, circles combine the shades for the visible preparations and include a bird color when bird records are present.

Each record shows the scientific name, original locality wording, collector and collection date when available. Eggs, Types and Taxidermy also show the county, state or province, and country when recorded. Taxidermy shows the names of people credited with preparing, mounting or remounting the bird. Egg records link to the egg slip reader. Other references can include a collection database link, a supplied Wikipedia article or a Wikipedia search for the genus and species.

Look for **Approximate position** in the record panel to see how a marker was placed. For example, several mounts known only to come from the same country can share a point even if they were collected far apart. The **Map guide** includes keyboard controls for navigating the globe and opening records.

### Search the selected collections

Enter one name, place or catalogue number in the search field and press **Enter**. In the classic layout, select the magnifying glass beside the layer checkboxes to open the field. A term can contain spaces, as in `Hooper Bay`. The results and layer counts include every match in the checked layers. When some matches lack coordinates, the footer also gives the number mapped. Change the checked layers to refine the search. Use **Clear search** in the search panel or **×** beside the term in the footer to restore all records in the checked layers.

| To find | Example |
| --- | --- |
| A specimen number | `E1234` finds that catalogue number. `1234` also finds records with the same digits under other prefixes in the selected layers. Leading zeros are preserved. |
| A collector or preparator | `Brandt` matches a surname anywhere in the credit. |
| A collecting place | `Bonda`, `Hooper Bay` or `California` matches the original locality, county, state or province, or country. |
| A common bird name | `coppersmith barbet` matches the English name shown on the record card. |
| A Herps specimen or taxon | With Alcohol specimens selected, try `157606`, `Toady Leaf Frog`, or the genus `Phyllomedusa`. |
| A scientific name | Type `melod` and choose *Charadrius melodus* from autocomplete, or submit its full scientific name. |

Search ignores case and accents. After two characters, scroll through matching names and places from the checked layers. You can check Amelia Smith, then refine the text to find and check Herbert Smith. Checked names stay selected as you type and when you reopen the search. Submit to find records matching any checked entry. A record matching several entries is counted once. To use the typed text alone, choose **Clear selections** first. Use the arrow keys and **Space** to toggle suggestions by keyboard. **Enter** applies the search.

A single match opens its record card directly. For multiple matches, the side panel lists the collection, catalogue number and scientific name of each match. A result marked **No map location** opens its card and softens the map while keeping your current view. You can still share the record and follow its catalogue links. Choosing a mapped result centers the globe at your current zoom in the floating layout. The classic layout frames the available markers when you submit a search and pans to a selected marker if needed. Use **Back to search results** to return to the list, or select the record count in the footer to reopen your matches. On a mapped record, the crosshair button centers and zooms in on its marker.

Both importers build name and place indexes for records with and without map positions. Checking a preparation loads its compressed records and indexes once. Search uses only the checked layers. Large results lists and shared localities display 250 records at a time.

## How the map is drawn

**MapLibre GL JS** is the open-source software that draws the globe in the browser. It handles panning and zooming and draws the geographic layers and catalogue markers in the order set by the atlas. The site bundles version 5.12.0 from the MapLibre contributors. [MapLibre GL JS release](https://github.com/maplibre/maplibre-gl-js/releases/tag/v5.12.0) · [License and third-party notices](site/vendor/MapLibre-LICENSE.txt)

**Natural Earth** supplies the public-domain geographic data underneath the records. The atlas combines several map scales so a coastline reads clearly across an ocean and a small island remains visible when you zoom in. The bundled vector data comes from Natural Earth v5.1.2. [Natural Earth data](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson) · [Natural Earth terms of use](https://www.naturalearthdata.com/about/terms-of-use/)

| Geographic layer | What it contributes |
| --- | --- |
| World geography | At the widest view, Natural Earth’s 1:110 million data draws land, coastlines, international boundaries, major rivers and lakes. The atlas adds a latitude–longitude grid and places the overview labels for continents, oceans and seas. |
| States and provinces | The 1:50 million data adds regional boundaries in nine countries. Country and regional names appear as space permits. |
| Local geography and names | At closer zoom levels, the 1:10 million data draws more detailed shores, minor islands, rivers and lakes, with labels for populated places, islands and water features. |
| Shaded relief | Image tiles derived from Natural Earth’s *Shaded Relief Basic* show mountain ranges and other regional landforms. The shading fades out at close zooms, where the source lacks finer terrain detail. |

The atlas draws the collection markers over these layers using positions from the catalogue snapshot. The geography, relief tiles, map software and DM Sans and Spectral fonts are served with the site, so exploring the map does not require a third-party tile service. [Basemap datasets and preparation](site/basemap/SOURCES.txt) · [Software and font credits](site/vendor/SOURCES.txt)

## How records get their coordinates

1. **Retain reviewed positions.** ORNIS entries matching the reviewed Eggs, Types or Taxidermy records use the coordinates and approximation labels from those layers. Other entries use valid source latitude and longitude first. A single zero is valid on the equator or prime meridian. Two zeros together are treated as missing.
2. **Check previously reviewed egg locations.** The importer can reuse a position from the Eggs location audit when the catalogue number identifies one audit entry and the locality details and original coordinate values still match. [Location notebook](https://github.com/erl67/museum-collection-analysis/blob/main/Egg_collection_location_heatmap.ipynb) · [Companion audit](https://github.com/erl67/museum-collection-analysis/blob/main/Egg_collection_location_audit.csv)
3. **Work from the most specific place outward.** For birds without usable coordinates, the importer tries the named locality, then county, then state or province, keeping the country and other available regional context. It checks offline place references and records in the same collection with supplied coordinates. To estimate a named locality from other records, every contributing point must fall within 50 km of their median position. Country-level matches use an offline reference point.

The place references draw on GeoNames for localities, the US Census Bureau for US counties, and Natural Earth for administrative areas. Records without a usable position remain searchable and appear in the local import report for geographic review. [Geographic sources, licenses and reference files](reference/README.md)

## From spreadsheet to atlas

Each collection has an entry in the production configuration. It identifies the source file and tells the importer which spreadsheet headings hold the catalogue number, coordinates and fields to display. The importer reads CSV and Excel (`.xlsx` or `.xlsm`) and leaves the original files intact. [Production configuration](atlas.config.json)

| Setting | Purpose |
| --- | --- |
| `file`, `worksheet`, `header_row` | Identify the file, Excel tab and row containing the column headings. Paths can be relative to the configuration file. Use `"file": null` for a collection awaiting data. |
| `columns` | Match source headings to roles such as catalogue number, latitude and longitude. Eggs, Types and Taxidermy also use country, state or province, county and locality. Optional columns can supply a scientific name, reference links or local image filenames. |
| `fields` | Choose the public fields, their labels and their order. Dates can combine separate year, month and day columns while preserving partial dates or seasons. The Taxidermy configuration extracts preparator credits from field notes. |
| `audit`, `image_root`, `csv_encoding` | Optional settings point to the Eggs location audit, identify the folder for referenced images or specify a CSV encoding. The current Taxidermy export uses Windows-1252. |

Catalogue numbers are kept as text to preserve prefixes and leading zeros. Each number identifies a record within its own collection. If it repeats within that collection, all conflicting rows are held for review. The same number can appear independently in different collections.

### Package catalogue updates

Run this command from the repository folder with Python 3.11 or later and the source CSVs configured. If you configure an Excel source instead, install the workbook reader with `py -m pip install -r requirements.txt`.

```powershell
py atlas.py import --config atlas.config.json
```

The import prints the paths to `summary.json` and `report.csv` and packages the new catalogue in `dist/` with the existing map assets. Use `--review-only` to inspect an import before packaging it. Use `py atlas.py update-records <path-to-records.json>` to install a reviewed or hand-edited snapshot. [Catalogue update and release instructions](docs/maintenance.md#update-the-catalogue)

Run `py atlas.py build` when changes to the interface, map or cache configuration are ready. It uses the catalogue already in `dist/`, so it works without access to the source spreadsheets. The website publisher takes the finished package from `dist/`.

## Preview locally

Run `py atlas.py preview` and open the address it prints. The included site works offline. On macOS or Linux, use `python3` in place of `py`.

The preview opens with the search field and collection controls over the map. Add `?layout=classic` to see the original header. On a link that already includes a layer or record, append `&layout=classic`.

## Development checks

The repository includes a small fictional catalogue for testing shared positions, missing fields, duplicate identifiers and optional links and images. It builds separately from production. Python tests check the importer, and Playwright checks the map on desktop and phone layouts, including selection, layer controls and locally served geography. [Development fixtures](fixtures/README.md) · [Maintainer guide and test commands](docs/maintenance.md)
