# Maintaining Museum Atlas

The atlas is a static site. Its ready-to-upload package is in `dist/`. Catalogue updates package the records with the existing map and interface. When changes in `site/` are ready, build them with the current catalogue. To explore the included snapshot, use the [README preview instructions](../README.md#preview-locally).

## Update the catalogue

From the repository folder, point each layer in [atlas.config.json](../atlas.config.json) to the source file you want to use. Paths can be absolute or relative to the configuration file. The production configuration uses the canonical ORNIS export and draws reviewed bird positions from the Eggs CSV and audit, `CM_Types.csv` and the Taxidermy export.

For Excel imports, create a Python 3.11+ environment and install the workbook reader once. These commands use PowerShell on Windows.

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Import the catalogues to package a release, then preview it. Use `\.venv\Scripts\python.exe` in place of `py` if you installed the Excel reader in the preceding step.

```powershell
py atlas.py import --config atlas.config.json
py atlas.py preview
```

CSV-only imports, builds and previews work with standard Python. On macOS or Linux, the environment’s interpreter is `.venv/bin/python`.

Each import prints the paths to its reports under `.local/imports/`. Open `summary.json` for input, mapped and unmapped counts by collection. Records counted as unmapped have a searchable card and no map position. Open `report.csv` in a spreadsheet to review unresolved locations, withheld duplicate identifiers and missing images. A source import creates a full snapshot from the configured inputs. Keep corrections in those inputs when possible. If a correction exists only in the packaged catalogue, carry it into the new snapshot during review.

Use `py atlas.py import --config atlas.config.json --review-only` to leave the release in place while you inspect or correct the candidate. When it is ready, pass the printed snapshot path to `py atlas.py update-records "<path-to-records.json>"`. The command installs the compatibility copy in `dist/data/` and switches the entry page to the versioned copy. Run `update-records --demo` with a reviewed development snapshot to install it in the development site.

### Edit the packaged catalogue

Bird and Herps specimen fields live in content-addressed chunks. To change those fields, edit the catalogue input or its reviewed geographic reference and rerun the corresponding import. The packaged JSON gives each preparation’s total searchable count, mapped count and chunk filenames, along with any supplementary records stored inline. An import into an older map package upgrades the reader to support records with no coordinates.

For a hand edit, open a staged copy of the packaged JSON through `update-records`. Supply an editor command that waits until you close the file. This example uses the VS Code command-line launcher.

```powershell
py atlas.py update-records --edit code --wait
```

Save and close the file to package the edit. For scripted edits, write the candidate JSON and pass its path to `update-records`. If you already saved an edit directly to `dist/data/records.json`, run `py atlas.py update-records` to package that file.

## Import the CM bird collection

Set `ornis.file` to the canonical Windows-1252 ORNIS CSV. Run `py atlas.py import --only-birds` to refresh Birds and carry forward the packaged Herps collection. The importer reads the reviewed bird sources and AviList on each refresh. For a candidate package, add `--review-only`. Keep its `birds/` folder alongside the candidate manifest. The release packager verifies the hash of every referenced bird and Herps chunk.

The Birds summary counts unique ORNIS rows. Its preparation totals count layer entries, including the egg E841 in both Eggs and Types. Existing reviewed memberships and their positions take precedence. The reviewed CM_Types.csv catalogue determines membership in Types. Other specimens stay with their preparation and retain the ORNIS type-status text on their cards. Composite preparations use their catalogue series to distinguish related fluid, skeleton and flatskin items. Separate catalogue numbers remain separate records.

The public card uses the catalogue identification, preparation, locality, collector, date and credited preparator. Sex, life stage and age comments share a field. An explicit source credit moves from the occurrence remarks to **Other data** when it differs from the collector. The same section carries disposition, related items, field number and relevant field notes on collecting method, habitat or nests. The import reports unresolved locations and English names in the local review folder.

When the collector also supplied the specimen, a date attached to that source credit appears as **Source date**. To review unmapped ORNIS entries, filter the row report to `layer = birds` and `issue = unresolved`.

## Import the CM Herps collection

Extract the GBIF Darwin Core download and point `layers.herps.file` at its interpreted, tab-separated `occurrence.txt`. Keep the companion `verbatim.txt` beside it to make higher-resolution catalogue coordinates available. The following command replaces Herps in the existing release and carries forward the packaged Birds layers, including reviewed map positions. The regular full import also reads Herps when configured.

```powershell
py atlas.py import --only-herps
```

Use `--review-only` to inspect the candidate, its counts and the row report before packaging. Keep the generated `herps/` directory alongside the candidate `records.json` when moving a snapshot. The release validates the content hashes of all referenced files. Each file contains at most 8,192 records, a shared string table and indexes for the search fields. The initial map loads the preparation counts. Selecting a preparation loads its records.

Herps catalogue numbers use the original source text, including letters and leading zeros. Museum determinations and differing GBIF identifications are both searchable. English names come first from the source vernacular field and then from the bundled taxonomic lookup. To refresh that lookup with local reference downloads, run `py -m importer.herp_names <occurrence.txt> <inaturalist-taxonomy.dwca.zip> <ITIS.sqlite>`. [Taxonomic and geographic references](../reference/README.md#herps)

Preparation groups follow the primary material in compound descriptions. For example, a shell with fluid parts appears under **Shells & eggshells**, and a whole specimen in alcohol with a tissue sample appears under **Alcohol specimens**. Blanks and unclassifiable materials appear under **Other / unspecified**. Cards retain the full preparation, occurrence remarks and explicitly credited preparator.

GBIF coordinates flagged for geospatial issues are excluded from placement and from the pool of reference specimens. Where the source decimal coordinates have only hundredths of a degree, the importer can use more precise verbatim coordinates if both axes agree, the datum is compatible, and the record has no generalization or withholding notice. Cards identify that source and retain the reported uncertainty when present. Records without usable coordinates follow the locality, county, state or island, and country reference hierarchy. The import report lists unresolved records and unmatched English names.

## English bird names

The optional top-level `avilist` setting points to the extended CSV from the [AviList v2026 Checklist Explorer](https://www.avilist.org/checklist/v2026/). The importer adds the species-level English name alongside the original scientific name, including for named subspecies. It checks the [catalogue crosswalk](../reference/avilist-aliases.json), accepted names, and unambiguous original scientific names from AviList. For a trinomial without a match, it can use the English name of the listed species. Review `English name unresolved` entries in the import report. Update the crosswalk when older names or new checklist revisions need review.

The source checklist stays local. The built site includes the matched English names and the Map guide credits AviList. [AviList Core Team. 2026. AviList: The Global Avian Checklist, v2026](https://doi.org/10.2173/avilist.v2026) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Hellmayr lists the Carnegie type of `Elaenia boliviana` under `Elaenia spectabilis`, now called Large Elaenia. `Aepyornis maximus` uses the broader English name Elephant Bird. Where the catalogue identifies only a group or a hybrid, the card uses that level of identification. [Field Museum catalogue, p. 406](https://archive.org/details/catalogueofbirdso135cory/page/406/mode/2up) · [Hansford and Turvey, 2018](https://doi.org/10.1098/rsos.181295)

## Map spreadsheet columns

| Configuration setting | How to use it |
| --- | --- |
| `file`, `worksheet`, `header_row` | Choose a CSV, `.xlsx` or `.xlsm` file and the row containing the column headings, counting from 1. For Excel, name the tab or leave it null to use the first. Use `"file": null` for an empty layer. |
| `csv_encoding` | CSV defaults to UTF-8. The current Taxidermy export uses `cp1252` (Windows-1252). |
| `columns.catalogue`, `columns.latitude`, `columns.longitude` | Enter the exact headers for the catalogue number and the two decimal-degree coordinate columns. Store identifiers as text to preserve prefixes, suffixes and leading zeros. |
| `columns.country`, `columns.state`, `columns.county`, `columns.locality` | Eggs, Types and Taxidermy use these four headers to interpret place names. Individual cells may be blank. |
| `columns.species`, `columns.wikipedia`, `columns.database` | Optionally supply a scientific name for Wikipedia searches, a specific Wikipedia article or a collection database link. Excel hyperlink targets are supported. |
| `columns.images`, `image_root` | Optionally supply local image filenames, one per line in a cell, relative to the image folder. The importer copies referenced JPEG, PNG, GIF and WebP files into the snapshot. |
| `audit` | For Eggs, an optional CSV of previously reviewed locations. |
| `fields` | The columns visitors see, in display order. Each entry gives a source header and a public label. Blank values are hidden. |

For example, this `fields` list displays the original locality and combines three columns into a collection date.

```json
[
  {"column": "verbatimLocality", "label": "Original locality"},
  {"date_parts": ["year", "month", "day"], "label": "Collection date"}
]
```

Use the headers from the source sheet. Dates retain the precision of the catalogue, including a year alone or a season. For Taxidermy, `{"preparator": "fieldNotes", "label": "Preparator"}` extracts names credited with preparing, mounting or remounting the bird. The build publishes the selected fields, identifiers, map positions and associated links and images. Raw workbooks and import reports stay local.

### Taxidermy database export

Keep `modified`, `institutionCode`, `collectionCode` and `basisOfRecord` at the start of `Taxidermy.csv`, followed by `catalogNumber`. The importer reads mapped fields by header name and skips these four database metadata columns. It reads preparator credits from `fieldNotes` in column AC in the full export. Earlier exports that start with `catalogNumber` still work.

## How a record gets a position

A catalogue number identifies a record within its collection. The same number can occur in two collections. If a number repeats within one collection, the importer withholds all conflicting rows and reports them for review.

1. **Use supplied coordinates first.** The importer accepts latitude and longitude in range. A single zero is valid on the equator or prime meridian. A pair of zeros is treated as missing.
2. **Check earlier Eggs work.** A reviewed position can be reused when the full catalogue number, geographic details and original coordinate values still match a unique audit entry.
3. **Match the place name for Eggs, Types and Taxidermy.** The importer tries locality, then county, then state or province, using the country and available administrative context. It consults both offline place references and other records in the same collection with supplied coordinates. A locality estimate from those records requires all contributing points to lie within 50 km of the median position. Types and Taxidermy can also use a country-level reference point.

The record panel labels an estimated position with its method. All canonical bird preparations use the same geographic fallback hierarchy. Rows that cannot be placed appear in the import report. The [reference notes](../reference/README.md) identify the geographic sources behind these decisions.

## Update the map or build a release

Edit the interface, map styles and entry-page cache configuration in `site/`. Run `py atlas.py build` when those changes are ready. The build uses the current `dist/data/records.json`. The first import into a checkout without a package builds the complete site automatically.

Atlas JavaScript and CSS in `_cache/site-*` and the catalogue JSON in `_cache/records-*` use a one-year immutable cache. The entry page and static assets use `Cache-Control: no-cache` so browsers revalidate when they reuse them. The basemap, artwork, vendor files, site icon and record images have stable paths under `/birds/atlas/`. Routine builds preserve static asset modification times so the publisher can skip files that already match on the host. Serve the complete `dist/` package, including both `.htaccess` files, at `/birds/atlas/`.

The base map bundles Natural Earth boundaries, shorelines, place names, waterways and shaded relief. Routine builds use the included files. To regenerate the detailed geographic layers and relief tiles, collect the downloads listed in the [basemap source notes](../site/basemap/SOURCES.txt), install NumPy, Pillow and Shapely, then run `py build_basemap.py <downloads-folder>` before building the site.

## Check a change

Run the importer tests with the environment used for Excel imports.

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

The [development fixtures](../fixtures/README.md) provide a small catalogue for trying changes. The browser checks exercise both the production and development builds on desktop and phone layouts, including shared markers, record links, layer controls and local map resources. After building both sites, run the following with Node.js, Playwright and a local Chromium browser available.

```powershell
node tests/browser.cjs
```

If needed, install Playwright with `npm install --no-save --package-lock=false playwright`. The check uses installed Microsoft Edge on Windows when available. Set `ATLAS_BROWSER` to select another Chromium executable. Screenshots are written to `.local/qa/`.
