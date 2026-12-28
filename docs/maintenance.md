# Maintaining Museum Atlas

The atlas is a static site. Its ready-to-upload package is in `dist/`. Catalogue updates package the records with the existing map and interface. When changes in `site/` are ready, build them with the current catalogue. To explore the included snapshot, use the [README preview instructions](../README.md#preview-locally).

## Update the catalogue

Run imports from the repository folder. In the production configuration, set `ornis.file` to the standardized bird CSV and `layers.herps.file` to the interpreted occurrence table from the extracted GBIF archive. For each other GBIF layer, set `file` to the dataset CSV and `verbatim` to the matching archive extension. Set the paths for the reviewed bird tables, Eggs location audit and AviList checklist there as well. Paths can be absolute or relative to the configuration file. [Production configuration](../atlas.config.json)

The configured ORNIS CSV and GBIF CSV and tab-separated text imports, builds and previews use standard Python 3.11 or later. If a supplementary bird table is an Excel workbook, create an environment and install its reader. These commands use PowerShell on Windows.

```powershell
py -m venv .venv
.\.venv\Scripts\python.exe -m pip install openpyxl
```

Import all configured catalogues to package a release, then preview it. Use `.\.venv\Scripts\python.exe` in place of `py` if you installed the Excel reader in the preceding step. On macOS or Linux, use `python3` or the environment’s `.venv/bin/python`.

```powershell
py atlas.py import --config atlas.config.json
py atlas.py preview
```

To refresh one collection in an existing package, run `py atlas.py import --only-birds`, `py atlas.py import --only-herps`, `py atlas.py import --only-mammals` or one of the [four other GBIF commands](#import-paleontology-paleobotany-mollusks-and-botany). Each command reads the selected collection’s inputs and carries all other collections forward from the packaged snapshot.

Each import prints the paths to its reports under `.local/imports/`. Open `summary.json` for input, mapped and unmapped counts by collection. Records counted as unmapped have a searchable card and no map position. Open `report.csv` in a spreadsheet to review unresolved locations, retained shared catalogue numbers and missing images. A full import creates a snapshot from all configured inputs. Keep corrections in those inputs when possible. If a correction exists only in the packaged catalogue, carry it into the new snapshot during review.

Use `py atlas.py import --config atlas.config.json --review-only` to leave the release in place while you inspect or correct the candidate. When it is ready, pass the printed snapshot path to `py atlas.py update-records "<path-to-records.json>"`. The command installs the compatibility copy in `dist/data/` and switches the entry page to the versioned copy. Run `update-records --demo` with a reviewed development snapshot to install it in the development site.

### Edit the packaged catalogue

Specimen fields for all seven collections live in content-addressed chunks. To change those fields, edit the catalogue input or its reviewed geographic reference and rerun the corresponding import. The packaged JSON gives each preparation’s total searchable count, mapped count and chunk filenames, along with any supplementary records stored inline. The import indexes the source family and genus fields for whole-taxon searches. Supplementary bird tables can supply these through the `columns.family` and `columns.genus` settings. An import into an older map package upgrades the reader to support the configured collections and records with no coordinates.

For a hand edit, open a staged copy of the packaged JSON through `update-records`. Supply an editor command that waits until you close the file. This example uses the VS Code command-line launcher.

```powershell
py atlas.py update-records --edit code --wait
```

Save and close the file to package the edit. For scripted edits, write the candidate JSON and pass its path to `update-records`. If you already saved an edit directly to `dist/data/records.json`, run `py atlas.py update-records` to package that file.

### Maintain the search indexes

The [README search guide](../README.md#search-the-selected-collections) and the in-app [Map guide](../site/index.html) describe the general search rules and give examples for each collection. Check those examples when refreshing a catalogue. Include both mapped and unmapped records.

The [Birds importer](../importer/birds.py) and [GBIF importer](../importer/gbif.py) build text, scientific name, family and genus indexes. The [browser search](../site/search.js) adds catalogue numbers and their numeric aliases. Typed text can match part of a place, person, common name or fossil term. Checked suggestions match whole entries. Family and genus searches use their own indexes.

Both fossil collections index every field in `GEOLOGY` (era, period, epoch, age, stratigraphic group, formation, member and bed). Other card fields, including collection dates, mollusk depth and plant habitat, are outside the text index. When changing searchable fields, keep the browser’s fallback for inline records in sync and reimport the affected collections. `py atlas.py build` reuses the indexes already packaged with the records.

## Import the CM bird collection

Set `ornis.file` to the standardized ORNIS export. The snapshot documented here uses `ORNIS_2026-08.csv` from 20 August 2026, with `ornis.csv_encoding` set to `cp1252` (Windows-1252). One header row serves all preparations. The importer reads fields by their exact names, including `catalogNumber` for the full identifier, `CatalogNumberText` for the catalogue series, `preparations` for material and `scientificName` for the museum identification. It checks for missing or duplicate headers and rows with too few or too many fields. [Required ORNIS headings](../importer/birds.py) · [Source citations](../README.md#data-sources-and-citations)

Run `py atlas.py import --only-birds --review-only` to review a refresh. It reads the ORNIS CSV, the configured supplementary bird tables and AviList. Keep the generated `birds/` folder alongside the candidate `records.json`. The release packager verifies the hash of every referenced collection chunk.

The December 2026 coordinate audit checks each correction against the catalogue number, locality and original decimal coordinates. When these fields match, the importer puts the reviewed coordinates on the map and the correction method on the record card. The row report includes the supporting evidence. Only eligible site-level corrections with a usable original pair can supply a location to another specimen. A revised museum export is evaluated against its new values on import. [Reviewed coordinates and sources](../reference/ornis-coordinate-corrections.json)

The second audit pass covers distances and directions in Ornis bird localities. Each decision records its source, previous Atlas position and method, estimated position and card explanation. The importer checks the Ornis geography, decimal and verbatim coordinates, georeferencing remarks and previous Atlas placement before using an estimate. Published corrections take precedence. For route distances the evidence identifies the mapped route, junction, milepost or documented collecting site. The workbook’s **Pass 2 review** tab lists unresolved localities and possible conflicts with earlier decisions. [Locality estimates and sources](../reference/ornis-locality-offsets.json) · [Archived workbook](https://github.com/erl67/museum-atlas/raw/23f1f220976e0a016102007fd4e8c87f864054c4/reference/Ornis%20bird%20coordinate%20audit.xlsx)

The working audit and evidence now live in the private Museum Georeferencing checkout. Its Birds guide is `research/atlas_intake/CM_Ornis_Birds/HANDOFF.md` and its collection-specific export pointer is `research/atlas_exports/CM_Ornis_Birds/current.json`. Atlas imports use the local JSON decisions in `reference/`. A new research checkpoint requires a separate, authorized Atlas update.

The Birds summary reports input rows and counts each accepted catalogue number once as mapped or unmapped. Preparation totals count layer entries, including the egg `E841` in both Eggs and Types. Existing reviewed memberships and their positions take precedence. The reviewed `CM_Types.csv` catalogue determines membership in Types. Other specimens stay with their preparation and retain the ORNIS type-status text on their cards. Composite preparations use their catalogue series to distinguish related fluid, skeleton and flatskin items. Separate catalogue numbers remain separate records.

The public card uses the catalogue identification, preparation, locality, collector, date and credited preparator. Sex, life stage and age comments share a field. An explicit source credit moves from the occurrence remarks to **Other data** when it differs from the collector. The same section carries disposition, related items, field number and relevant field notes on collecting method, habitat or nests. The import reports unresolved locations and English names in the local review folder.

When the collector also supplied the specimen, a date attached to that source credit appears as **Source date**. To review unmapped ORNIS entries, filter the row report to `layer = birds` and `issue = unresolved`.

## Import the CM Herps collection

The source dataset is *CM Herps Collection* (Mariana Marques, 2026, Carnegie Museums, CC0 1.0). The citation for this snapshot is GBIF.org (12 December 2026) GBIF Occurrence Download <https://doi.org/10.15468/dl.bm2yek>. When using a new download, update its date and DOI here and in the README, Map guide and reference notes. [Collection DOI](https://doi.org/10.15468/lxe6h4) · [README citations](../README.md#data-sources-and-citations) · [Map guide source](../site/index.html) · [Reference notes](../reference/README.md#herps)

Extract the GBIF Darwin Core Archive and point `layers.herps.file` at its UTF-8, tab-separated `occurrence.txt`. Keep the matching `verbatim.txt` beside it. The importer joins by `gbifID` and requires identical `occurrenceID` and raw `catalogNumber` strings. A missing match, duplicate identity, conflicting designation or unrecognized nonempty status stops the import for review. Check the original rows in both tables before retrying. The following command replaces Herps and carries forward the other six collections, including the reviewed Birds positions and paired Paleontology editions.

```powershell
py atlas.py import --only-herps
```

Use `--review-only` to inspect the candidate, its counts and the row report before packaging. Keep the generated `herps/` directory alongside the candidate `records.json` when moving a snapshot. The release validates the content hashes of all referenced files. Each file contains at most 8,192 records, a shared string table and indexes for the search fields. The initial map loads the preparation counts. Selecting a preparation loads its records.

The museum’s `catalogNumber` identifies the specimen, including letters and leading zeros. Its `gbifID` builds the card’s **GBIF occurrence** link. The card uses the museum determination from `verbatimScientificName` when supplied. A differing GBIF identification and genus are searchable alongside it. English names come first from the source vernacular field and then from the bundled taxonomic lookup. To refresh that lookup with local reference downloads, run `py -m importer.herp_names <occurrence.txt> <inaturalist-taxonomy.dwca.zip> <ITIS.sqlite>`. [Taxonomic and geographic references](../reference/README.md#herps)

The importer trims and case-folds the explicit `typeStatus` in both files. **Holotypes** keeps `herps-types`. **Syntypes/Paratypes** uses `herps-syntypes-paratypes`. The card displays the individual designation. Names and remarks never determine membership. For this download, check 152 holotypes, 22 syntypes and 1,822 paratypes, all mapped. The combined layer moved 1,719 alcohol, 123 other and 2 cleared and stained specimens. Compare the full set of GBIF IDs, catalogue strings and coordinates with the prior release. Expect 170,040 unique records and 166,191 positions, including shared points.

The Herps manifest’s `formerGroups` lists the original preparation group and catalogue strings of the moved records. It routes older specimen links and shared map cards without duplicating records. A supplied GBIF ID must match. For either Herps review, use `?layer=herps-types&record=3312&gbif=785967935` or `?layer=herps-syntypes-paratypes&record=P1772&gbif=786176907` relative to the Atlas entry. Keep the shared website analytics allowlist and Atlas text fallback in sync. The website’s full web release refreshes sitemap links and text lookups from the published Atlas.

When the status is empty, the preparation group follows the primary material. A shell with fluid parts appears under **Shells & eggshells**, and a whole specimen in alcohol with a tissue sample appears under **Alcohol specimens**. Blanks and unclassifiable materials appear under **Other / unspecified**. Cards retain the full preparation, occurrence remarks and explicitly credited preparator.

GBIF coordinates flagged for geospatial issues are excluded from placement and from the pool of reference specimens. Where the source decimal coordinates have only hundredths of a degree, the importer can use more precise verbatim coordinates if both axes agree, the datum is compatible, and the record has no generalization or withholding notice. Cards identify that source and retain the reported uncertainty when present. Records without usable coordinates follow the locality, county, state or island, and country reference hierarchy. The import report lists unresolved records and unmatched English names.

## Import the CM Mammals collection

Hoeger E (2026). [Carnegie Museum of Natural History - Mammals](https://doi.org/10.15468/vqct69), version 1.3. Carnegie Museums, CC0 1.0. [GBIF occurrence download, 12 December 2026](https://doi.org/10.15468/dl.bm2yek), archive `0016268-261203113834103`. Update the citation here, in the README, reference notes and Map guide with a new release.

Run this command from the repository to replace only Mammals in the current package.

```powershell
py atlas.py import --only-mammals
```

The production configuration uses `G:/My Drive/ornis/GBIF/CM_Mammals.csv` (UTF-8 with BOM, 231 comma-separated columns) and the same archive’s `verbatim.txt` (UTF-8, unquoted tabs). Keep both local. The CSV must be the Mammals subset. The importer checks every `datasetKey` against `99adc7d8-c65c-44f1-b300-488bb6aef788`. Institution and collection codes are empty. Catalogue 1831 is identified as Reptilia and belongs to this dataset. The importer joins only matching `gbifID` rows, checks the catalogue numbers and stops if any required verbatim row is missing or ambiguous. The separate identification extension has no matching entries.

The original determination comes from verbatim genus, specific and infraspecific epithets, or the finest supplied higher rank. The GBIF interpretation can differ. The archive has 89,650 subspecies rows, including 40843 and 40844 with a missing species epithet. Those cards show *Crocidura sp. hirta* and link at genus level. A question mark in *Marmosa?* stays on the card. The importer preserves month/day fragments without inventing a year. [Offline English names and locality sources](../reference/README.md#mammals)

The current export has no preparation, type status, preparator, occurrence remarks, life stage or coordinate uncertainty values. All 119,840 rows are searchable in **Other / unspecified**. **Types** remains available with zero entries. Other material groups appear only when populated. A trimmed, case-insensitive exact `Holotype` takes precedence over preparation. Other statuses remain with their material. The original preparation stays on the card. Check `summary.json` and `report.csv` after a refresh, including any withheld identifiers, unmatched English names and unresolved localities.

For a candidate, append `--review-only`. Keep its `mammals/` directory beside `records.json`. For a partial import, the packager obtains unchanged chunks from the current release. Each compressed chunk contains at most 8,192 specimens and search postings. The preview and Apache cache hash-named chunks as immutable. The entry page selects versioned assets and a versioned manifest. Readers lacking the new collection support upgrade on import.

## Import Paleontology, Paleobotany, Mollusks and Botany

Use the matching CSV and `verbatim.txt` in `G:/My Drive/ornis/GBIF/`. Each command refreshes one collection and verifies the hashes of the files it carries forward. Run `py atlas.py build` after changing reader assets. For a data-only refresh the import packages the records automatically.

| Menu | CSV | CM collection code | Command |
| --- | --- | --- | --- |
| Paleontology | `CM_Vertebrate_Paleontology.csv` | VertPaleo | `py atlas.py import --only-paleontology` |
| Paleobotany | `CM_Paleobotany.csv` | Paleobotany | `py atlas.py import --only-paleobotany` |
| Mollusks | `CM_Mollusks.csv` | Mollusks | `py atlas.py import --only-mollusks` |
| Botany | `CM_Herbarium.csv` | botany or Botany | `py atlas.py import --only-botany` |

These extracts come from [GBIF download 0016268-261203113834103, 12 December 2026](https://doi.org/10.15468/dl.bm2yek). Carnegie Museums publishes [CM Vertebrate Paleontology Collection, Davis S (2024), v4.5](https://doi.org/10.15468/hw4khc), [Mollusks (2026)](https://doi.org/10.15468/4rfubm) and the [Herbarium (2026)](https://doi.org/10.15468/d51v1f) under CC0 1.0. [Paleobotany, Davis S (2024), v1.3](https://doi.org/10.15468/g5tg8u) is **CC BY-NC 4.0**. Retain the distinct license and attribution when reusing these data.

The 231-column UTF-8 CSVs have a BOM and normal CSV quoting. The archive extension is unquoted, tab-separated UTF-8. Keep the download local. The importer verifies the dataset UUID in [atlas.config.json](../atlas.config.json), institution and collection code, then joins by `gbifID` and checks the original catalogue string. The identification extension includes historical determinations for some mollusks and herbarium sheets. Cards use the occurrence’s museum determination. Missing numbers are excluded. Occurrences sharing a number remain separate by GBIF ID. The importer reports each one and excludes the entire shared number from coordinate donors. An identical number in another collection remains independent.

The interpreted CSV’s trimmed, case-insensitive `typeStatus` must equal `Holotype` for **Types**. Compare the exact IDs before release. The December export has 491, 25, 101 and 53 respectively. Paleontology `1159` includes both the *Armintodelphys blacki* holotype (GBIF 1271968507) and the Montana mammal (GBIF 1271929670). The holotype’s occurrence identifier and paper use [41159](../reference/fossils/README.md#paleontology-1159), while the Atlas follows the catalogue number field. The map uses the Wyoming state estimate for K-5 by default. The 16 Paleobotany records labeled `holotype?` only in the extension stay with their preparation. The Mollusks CSV calls ten holotypes of junior synonyms `Holotype`. Their cards retain the archive qualification. Compare the [packaged totals and groups](../README.md#whats-on-the-map) with the import summary and review `report.csv` after refreshing.

- **Paleontology** uses the main skeletal material, including tooth notation such as `R M/1`. Explicit casts and models have their own group. The card keeps both CSV and archive wording where the delimiter changed.
- **Paleobotany** supplies genus and epithet components, often an informal label such as `fern sp.`. The importer retains these identifications. It uses the verbatim geologic terms, including regional ages omitted by GBIF. The collection date can have a two-digit year and is left at source precision.
- **Mollusks** uses `d` for dry, `a` for alcohol and `a d` for mixed preservation. Distinct microscope slides have a filter. Ambiguous codes remain unspecified. The extension supplies depth bounds in meters. The catalogue places terms such as Recent and Pliocene in `verbatimElevation`, so the card labels those separately from elevation. No island field is populated in this extract. See [specimen notes and restrictions](#review-mollusk-specimen-notes).
- **Botany** has 892 ethanol preparations, one unrelated text fragment and 553,519 blanks. Avoid assuming that a blank is a dried sheet. Most names have offline English matches. The collection supports plant family suggestions ending in `-aceae`. Check `CM515761` and `CM515762` for compatible WGS84 verbatim coordinates with a 985 m uncertainty. At the same locality, `CM559137` uses the median of the catalogue points without inheriting their uncertainty.

GBIF-flagged pairs cannot supply map points or donate coordinates. The resolver prefers a compatible specimen position, then a supported locality, county, state or country. A restricted record can use only a valid published point. Uncertainty accompanies that position only. See the [offline references](../reference/README.md#fossils-mollusks-and-botany).

After importing, run `py tests/verify_gbif.py` to compare all four CSVs with the packaged chunks. Pass one or more collection keys to check only those sources, for example `py tests/verify_gbif.py paleontology mollusks`. Use `--demo` for the fixtures. The script verifies hashes, counts, catalogue text, GBIF IDs, preparation text and exact holotype membership. It reports any holotype withheld by the identifier rules.

If the [research inputs](#paleontology-location-editions) are present, compare `localityReviews` in the import summary with the local report. Run `py -m unittest discover -s tests -p test_paleontology.py` to check the packaged cards against the review table. Changes to locality decisions require a Paleontology import.

For [fossil research notes](../reference/fossils/README.md), run `py -m unittest discover -s tests -p test_fossils.py` after a refresh. It reports new holotypes without notes and checks that each note still matches its collection, GBIF occurrence, catalogue number, scientific name and preparation group. Review discrepancies against the literature. Editing only the notes needs a build, without a new GBIF import.

Dense maps can exceed MapLibre’s per-tile symbol capacity. The reader groups co-located specimens first, then draws at most 16,000 locations per symbol layer from a single GeoJSON source. Keep hit testing across every symbol layer. The Botany browser check opens a marker outside the first batch.

### Review Mollusk specimen notes

Only CM Mollusks uses the [reviewed vocabulary](../reference/mollusk-notes.json). The [importer](../importer/gbif.py) checks the CSV and `verbatim.txt` separately before using coordinates from either. Every part of a compound description must be recognized. The original wording appears once under **Specimen note** when both files agree. A note does not change preparation, vitality, identification or type status. The **GBIF country** field preserves the searchable name derived from the country code when it differs from the museum’s wording.

An `informationWithheld` notice in either file always overrides a recognized note. An explicit generalization, a mixed note containing a restriction, or an unrecognized phrase also blocks location estimates, verbatim refinement and use of the point to locate other records. Only a valid, unflagged published point may remain. The importer omits the more specific archive locality and country in these cases. It never copies unreviewed generalization text to a card.

Run `py atlas.py import --only-mollusks --review-only` for a new export. Check `annotations` in the local `summary.json` and filter `report.csv` to `review dataGeneralizations` for new wording, including records with published points. Counts can overlap when a specimen has both a note and a redaction. Check the original occurrence remarks, vitality and preparation in both tables before adding a phrase to the vocabulary. Reimport after a change. Other collections continue treating every nonempty generalization as a restriction.

The [12 December 2026 audit](../reference/mollusk-note-audit.csv) covers 25,377 nonempty entries with 552 distinct spellings. The two source tables agree on the catalogue number and both notice fields for every occurrence. Of these spellings, 550 describe specimens or refer to catalogue annotations. None explicitly generalizes a position. The two remaining entries need review. Catalogue `66-167` says “modified” without identifying what changed and keeps its published point. Catalogue `136159` says “straight line” without identifying a marking or measurement and stays unmapped.

| Check | Earlier import | Reviewed import |
| --- | ---: | ---: |
| Searchable records | 180,540 | 180,540 |
| Original positions | 71,974 | 71,974 |
| Estimated positions | 100,170 | 103,072 |
| Mapped records | 172,144 | 175,046 |
| Unmapped records | 8,396 | 5,494 |
| Mapped holotypes out of 101 | 97 | 98 |
| Cards with specimen notes | 19,641 | 25,372 |
| Explicit redactions, all unmapped | 387 | 387 |
| Unclassified records without explicit redactions | 5,700 | 2 |

This comparison predates restoration of 24 rows with shared numbers. The current Mollusks release adds 20 supplied positions, two estimates and two unmapped records, including three more cards with specimen notes.

Of the 387 `informationWithheld` notices, 354 name a locality or coordinate field, 32 name elevation without a locality or coordinate field, and one names only the collection date. The museum also supplied ordinary specimen notes on 67 of these records. Their redactions still apply.

Of the 2,976 previously blocked unmapped records without explicit redactions, 2,902 gained estimates. The importer placed 620 records at locality or town level, 1,508 at county level, 276 at state or province level and 498 at country level. This includes 20 records with GBIF geospatial flags. The estimates use place information and exclude the flagged coordinates. Another 73 records lacked a usable match and one needs review. Of the 2,724 mapped records with a warning, 2,723 had ordinary notes. The remaining card identifies a published position under review.

All original positions stayed fixed. Adding eligible source points changed 260 existing estimates, including 47 changes of method. Thirteen estimates moved more than 500 km. Eight Vancouver Island records fell back to the British Columbia reference point when the source points exceeded the 50 km locality limit. The resulting marker represents the province. The original locality remains on each card.

### Adding a GBIF collection

Inspect the export and archive extensions before choosing the dataset key, name sources and preparation rules. Use [the material rules](../importer/materials.py) to register a CM dataset with a collection code, or [the Mammals module](../importer/mammals.py) for a dataset without one. The [GBIF importer](../importer/gbif.py) handles ID checks, source joins, coordinates, cards and indexes. The materials registry feeds `GBIF_IMPORTERS`. Set the paths in both configurations and add the names and places references. Registration supplies the individual refresh flag, chunk copying, preview cache rules and collection metadata. Add colors in `site/chunks.js`, an icon in `site/collections.js`, source credits and tests. Keep collection keys separate from catalogue numbers.

## English bird names

The optional top-level `avilist` setting points to the extended CSV from the [AviList v2026 Checklist Explorer](https://www.avilist.org/checklist/v2026/). The importer adds the species-level English name alongside the original scientific name, including for named subspecies. It checks the [catalogue crosswalk](../reference/avilist-aliases.json), accepted names, and unambiguous original scientific names from AviList. For a trinomial without a match, it can use the English name of the listed species. Review `English name unresolved` entries in the import report. Update the crosswalk when older names or new checklist revisions need review.

The source checklist stays local. The built site includes the matched English names and the Map guide credits AviList. [AviList Core Team. 2026. AviList: The Global Avian Checklist, v2026](https://doi.org/10.2173/avilist.v2026) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

Hellmayr lists the Carnegie type of `Elaenia boliviana` under `Elaenia spectabilis`, now called Large Elaenia. `Aepyornis maximus` uses the broader English name Elephant Bird. Where the catalogue identifies only a group or a hybrid, the card uses that level of identification. [Field Museum catalogue, p. 406](https://archive.org/details/catalogueofbirdso135cory/page/406/mode/2up) · [Hansford and Turvey, 2018](https://doi.org/10.1098/rsos.181295)

## Map spreadsheet columns

These settings describe supplementary bird tables, including the reviewed Eggs, Types and Taxidermy catalogues. The standardized ORNIS and GBIF importers read their source headings directly.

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

Use GBIF ID for occurrence identity. Preserve catalogue text, including leading zeros. Shared numbers have a `sharedNumbers` mapping from GBIF ID to occurrence ID in each collection manifest. Record links add `gbif` to `layer` and `record`, and saved maps use `cardGBIF`. Keep existing unqualified links for unique records and the original 1159 holotype. The same number in another collection is independent. A duplicate GBIF ID fails the import. Production ORNIS and supplemental bird tables lack this join key, so an ambiguous number within one input stops replacement of the package.

1. **Check the supplied coordinates.** The Birds importer applies reviewed Ornis corrections that match the source record. Otherwise the importer accepts latitude and longitude in range. A single zero is valid on the equator or prime meridian. A pair of zeros is treated as missing.
2. **Check earlier Eggs work.** A reviewed position can be reused when the full catalogue number, geographic details and original coordinate values still match a unique audit entry.
3. **Match the place name for Eggs, Types and Taxidermy.** The importer tries locality, then county, then state or province, using the country and available administrative context. It consults both offline place references and other records in the same collection with supplied coordinates. A locality estimate from those records requires all contributing points to lie within 50 km of the median position. Types and Taxidermy can also use a country-level reference point.
4. **Apply a reviewed Birds locality estimate.** When the source and previous Atlas placement match a second-pass decision, the importer uses the recorded endpoint. The card gives the distance, direction or route while preserving the original locality.

The record panel labels an estimated position with its method. All canonical bird preparations use the same geographic fallback hierarchy. Rows that cannot be placed appear in the import report. The [reference notes](../reference/README.md) identify the geographic sources behind these decisions.

## Update the map or build a release

Edit the interface, map styles and entry-page cache configuration in `site/`. Run `py atlas.py build` when those changes are ready. The build uses the current `dist/data/records.json`. The first import into a checkout without a package builds the complete site automatically.

Atlas JavaScript and CSS in `_cache/site-*`, the catalogue manifest in `_cache/records-*`, and content-addressed catalogue and basemap chunks use a one-year immutable cache. The entry page and assets with stable names, including the tile index and relief images, use `Cache-Control: no-cache` so browsers revalidate them. Routine builds preserve static asset modification times so the publisher can skip files that already match on the host. Serve the complete `dist/` package, including both `.htaccess` files, at `/birds/atlas/`.

### Refresh specimen review links

After Collection Analysis prepares updated pages in the sibling website's `dist/`, run `py atlas.py build`. This refreshes the links for both location editions using the existing Atlas catalogue. A records-only update keeps the previous interface and its indexes. Set `CMBIRDS_WEBSITE` to the website checkout if automatic discovery cannot locate it.

The [review index builder](../importer/reviews.py) reads the embedded datasets. Its `REVIEWS` table supplies both the relative destinations and the local preview paths. When a reader moves, update that table and the browser examples together. Check changes to the embedded data or URL format against `review-style/README.md` in Museum Collection Analysis.

| Website directory | Eligible specimens |
| --- | --- |
| `research/avilist/` | Full prefixed catalogue numbers in taxonomy rows |
| `research/literature/` | Numbers with specimen evidence in `links` |
| `research/vp/mammals/` | VP catalogue numbers and matching GBIF IDs from the mammal rows |
| `research/vp/literature/` | VP occurrence IDs cited in `papers[].evidence`, paired with their numbers from `ix` |

The literature links follow each reader's **Specimen evidence** section, including findings that remain uncertain. An occurrence index entry or a download lead alone never qualifies. Keep catalogue suffixes. Include the GBIF ID in the link when the Atlas or the destination has a shared number, including collisions with records outside the VP snapshot. Only the identifiers and paths go into the versioned `reader-catalogues.json.gz` alongside the egg slip and taxidermy indexes.

When a page is unavailable locally, the build warns and keeps any packaged index for that same path. A missing page with no previous index contributes no links. An unreadable or incompatible dataset stops the build. The demo omits the indexes.

Run `node tests/browser.cjs reviews` with all four website pages and both Atlas editions present. The test serves the two URL layouts from loopback, blocks external requests and exercises the readers in new tabs. The taxonomy readers currently send their Atlas links to the primary domain. The literature readers use the current host. The review pages ship separately with the website.

### Keep one local release

Keep `dist/data/records.json`, its chunks and its images together. The package can be the only local input for a rebuild. Keep personal files, import reports and backups outside both generated trees, `dist/` and `.local/demo-site/`. Each successful build reconciles the entire selected tree.

The builder stages a replacement under `.local/` on the same volume. It follows the catalogue, image references, font URLs and `basemap/tiles/index.json`, checks the content addresses, record counts, terrain grid and entry-page references, and includes one interface and one records version. Unchanged large assets can use temporary hard links to the existing output. The builder preserves the timestamps of matching files and leaves an identical package in place.

The normal installation swaps directories and removes the previous output after the swap succeeds. If Windows holds the package directory open, the builder replaces changed files individually, keeping rollback copies until it installs the page last. It then removes surplus files and empty directories. A warning identifies a locked leftover. Close the program holding that file and repeat the build. A `.local/previous-build-*` directory left by a hard interruption may contain the last working catalogue. Preserve it for recovery. Only completed swaps are marked `retired-build-*` for automatic cleanup.

`update-records` stages the replacement catalogue and page, verifies the existing packaged map and interface in place and applies the same cleanup. It checks all chunk hashes and reuses counts for identical preparation groups. It leaves pending edits in `site/` for the next full build. Development commands use the separate demo package.

### Paleontology location editions

The publisher chooses one edition per release. The choice changes map markers, directions to the mapped point, grouping and the locality information on specimen cards. There is no visitor switch. Catalogue numbers, search links, Types and the other collections stay the same.

| Publisher setting | Local package | What visitors see |
| --- | --- | --- |
| `encumbered` (default) | `dist/` | The original Atlas locations and cards, including public GBIF locality text and existing fossil notes. No additional locality estimates, locality review text or locality sources. Both editions include the specimen review links. |
| `precise` | `.local/atlas-precise/` | Each card has a **Georeferencing** section. The search includes interpreted places, regions, aliases and mapped coordinate pairs. Some estimates cover broad areas or carry conflicting evidence. |

Both editions respect restrictions in the source records. Encumbered restores the pre-audit map. It does not redact place names or positions already present in that map. Before choosing precise, review whether the added material is appropriate for unrestricted download.

To compare editions locally, run `py atlas.py preview` and then `py atlas.py preview --paleo-locations precise` after stopping the first preview. Open the same specimen link each time. For the current export, both editions have 84,309 searchable specimens and 491 Types. The original edition maps 84,047 specimens and the reviewed edition maps 83,389. Run `py tests/verify_gbif.py paleontology` and `py tests/verify_gbif.py --paleo-locations precise paleontology` against the configured GBIF CSV.

**Keep a private backup.** Git excludes the current occurrence decisions in `reference/paleontology-audit.json.gz`, the earlier research inputs in `reference/paleontology-localities.csv` and `reference/paleontology-evidence.json`, the working files under `.local/paleo-comparison/` and the earlier report in `docs/paleontology-localities.md`. To regenerate both editions on another workstation, restore the current occurrence decisions and run `py atlas.py import --only-paleontology` with the matching GBIF export and verbatim extension. With only the earlier inputs, an import generates the earlier locality-based edition. Ordinary interface builds reuse an existing paired package. The publisher checks the base catalogue, other collections, assets and access rules before connecting.

The import verifies the raw checksum, source row, GBIF identifier, occurrence identifier, catalogue string and paired baseline. A changed export needs a new reconciliation. Keep the frozen prior Precise data, the previous comparison in `review/` and the 15 December decisions in `site-review/` together. The site review checks all 8,401 specimens with a locality hold in the research audit. The hold alone does not block an independently supported estimate in the internal Precise edition. The importer still checks the original source fields for restrictions.

**Restore r15 with shared numbers.** The scientific return has 84,309 rows, including 25 originally marked `no_card`. The separate Atlas restoration projects their saved decisions onto 24 markers and one unresolved card. The compiler requires the frozen 84,284-card base and the matching scientific files. The importer checks the original fingerprint before appending the new chunks. The Precise package then pairs to the expanded base. Keep the old release sealed. Run from the Atlas root with the matching verbatim archive.

```powershell
$release = ".local/releases/2026-12-22-r15"
$work = ".local/catalogue-conflicts"
$project = "../museum-georeferencing"
$verbatim = ".local/gbif-four/verbatim.txt"
py -B -m importer.paleo_return $project $verbatim "$release/policy.json" "$work/new-audit.json.gz" --base-data "$work/base" --restore-shared-numbers
```

The frozen base directory contains the pre-restoration `data/records.json` and `data/paleontology/` contents directly under `base/`. These also come from the Encumbered rollback ZIP in the sealed release. Compare the compiled ledger with the saved restoration, then install it as `reference/paleontology-audit.json.gz`. Use the matching raw file in the research checkout. Import with `py atlas.py import --config .local/catalogue-conflicts/restore.json --only-paleontology --review-only`. Verify unchanged chunk hashes before packaging. After building run `py -B tests/verify_paleo_return.py $project $release $verbatim`. Do not infer a new routing decision for a future scientific export.

**Historical comparison only.** The following commands reproduce the earlier December comparison, before r15 and the catalogue restoration.

```powershell
$audit = "../museum-georeferencing/output/CM_Vertebrate_Paleontology"
$raw = "../museum-georeferencing/data/raw/CM_Vertebrate_Paleontology.csv"
$work = ".local/paleo-comparison"
py -m importer.paleo_audit $audit $raw "$work/prior" "$work/site-review/rules.json" "$work/site-review"
py "$work/site_report.py"
```

Inspect `site-review/reviewed-sites.csv` and `site-review/changes.json` for differences from the previous Precise edition. The full `comparison.csv` uses the older, pre-reconciliation baseline. Keep this historical ledger separate from the current one. Keep the supplied coordinate separate from the references describing its locality. Other decisions use the paired registry and investigation IDs. When the research audit lacks a point, a cited correction can supply the position, geographic scope and estimated uncertainty. Otherwise the earlier map reference remains. The card identifies disputed interpretations and preserves the catalogue locality. The comparison files and research annex stay outside the deployment package.

After building both editions, run `node tests/paleo-search.mjs` to compare every set of mapped catalogue numbers against coordinate search results. Run `node tests/browser.cjs locations` for the desktop and phone cards, evidence, search and edition switch. The settings below select the publication package independently of any previous preparation.

From the website checkout, choose the same value for each command. The value is never remembered between invocations. Omitting the flag always selects `encumbered`.

```powershell
$locations = "encumbered"  # Set to "precise" for the reviewed edition.
python publish_webpage.py prepare --atlas --paleo-locations $locations
python publish_webpage.py dry-run --atlas --paleo-locations $locations
python publish_webpage.py publish --atlas --paleo-locations $locations
```

**To roll back**, set `$locations` to `"encumbered"` and repeat the steps. The publisher switches the access rules and catalogue, verifies the release, then removes verified obsolete `data/paleontology/precise-*` files without the ordinary seven-day wait. Check `local/atlas/publish.json` for any `remaining_precise` files. An unexpected or changed file stops a clean rollback and requires review. After a live switch, confirm the original card is displayed and prior precise file URLs are blocked or missing. The host must honor the access and caching rules. A rollback cannot recall downloaded files, open pages or external copies.

### Publish from PowerShell

Before the first analytics release or a registry change, publish the shared website script and privacy page first. The separate Atlas upload expects the shared module at `../assets/analytics.js?v=3`. See [Analytics checks and release order](../ANALYTICS.md#local-checks-and-publication) for the offline tests and publication lists.

After editing the interface or map, use the following commands. For a catalogue-only change, a successful import or `py atlas.py update-records` already packages the release.

```powershell
Set-Location "$HOME\Documents\GitHub\museum-atlas"
py atlas.py build
```

Then open PowerShell in the website checkout and run

```powershell
python publish_webpage.py prepare --atlas
python publish_webpage.py dry-run --atlas
python publish_webpage.py publish --atlas
```

`prepare` runs locally. The other two publisher commands use SFTP. The website publisher keeps ordinary superseded assets for seven days to protect open sessions. Verified, superseded precise Paleontology files are eligible for immediate removal. The website README covers setup, the first historical inventory, recovery and the reports in `local/atlas/`. To check the fictional package locally, use `py atlas.py build --demo` in the Atlas checkout after the first fixture import.

### Rebuild the basemap

Regular catalogue and interface builds reuse the assets in `site/basemap/`. To refresh the geography, put the 1:10 million GeoJSON files and the three zip archives listed in the [basemap source notes](../site/basemap/SOURCES.txt) in one folder. Keep the two overview GeoJSON files in place. Use Python with NumPy, Pillow, Shapely and pyshp, plus Node.js 22.12 or newer. The following versions generated the checked-in tiles.

```powershell
py -m pip install numpy==2.4.2 Pillow==12.1.1 shapely==2.1.2 pyshp==3.1.14
npm install --no-save --package-lock=false geojson-vt@4.0.2 vt-pbf@3.1.3
py build_basemap.py .local/natural-earth
py atlas.py build
py atlas.py build --demo
```

Use `--only vectors` or `--only relief` on the geography command to refresh one part. The Python script selects features, merges nearby duplicate names, extracts shared county edges and builds the shaded relief. It calls [build_tiles.cjs](../build_tiles.cjs) for Web Mercator vector tiles. Only the build machine needs those packages. On a new checkout, import the [development fixtures](../fixtures/README.md) before building the demo.

The opening globe uses `world.geojson`, `labels.geojson` and visible relief tiles. At zoom 3, [style.js](../site/basemap/style.js) reads `tiles/index.json` and requests regional groups. Each gzip file holds 16 base64-encoded vector tiles in a 4 × 4 square, ordered by x then y, just like the groups in each level of the index. The overview stays visible while downloads are pending. Each tile paints water over the old shoreline before drawing its own land. Blank entries reuse the open water tile in the index. The file name uses the first 24 hexadecimal digits of its compressed SHA-256 hash. The browser shares concurrent requests, keeps up to eight decoded groups and passes individual tiles to MapLibre. Static hosting requires only ordinary file requests.

Vector levels 3–6 omit features that become visible later. Level 7 carries the remaining geometry and names. MapLibre uses their zoom thresholds at larger scales, including county lines at 7, county names and highways at 8, major railroads at 9 and smaller towns through 11. Settlement labels use population for collision priority. Where a city and its administrative district have the same name and nearby positions, the district label gives way to the city. The marker layer reserves space at regional scales. The 512-pixel relief tiles run through level 5, then the same tiles enlarge and fade by zoom 11.

The map provides context at regional scales. Natural Earth has additional lake and river layers for Australia, Europe and North America. Its park layers cover selected US sites, and its wetland labels locate broad regions. Modern Census county edges can differ from generalized rivers or state lines. The basemap build does not geocode or move specimens.

## Check a change

Run the importer tests with the environment used for Excel imports.

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

The [development fixtures](../fixtures/README.md) provide a small catalogue for trying changes. The browser checks exercise both the production and development builds on desktop and phone layouts, including shared markers, record links, layer controls and local map resources. After building both sites, run the following with Node.js, Playwright and a local Chromium browser available.

```powershell
node tests/browser.cjs
```

To check one layout at a time, use `node tests/browser.cjs floating` and `node tests/browser.cjs classic`. The floating run also checks the production Mammals menu, the marker shared by Mammals 83537 and Birds E1839, and the links for 76609 and 72. Both layouts exercise the populated Types and preparation filters in the fictional Mammals catalogue.

Run `node tests/browser.cjs geography` to check deferred loading and zoom-dependent regional features on both viewport sizes. This check is part of the default suite. [The basemap tests](../tests/test_basemap.py) verify the group index and hashes, and compare all adjacent relief edges, including the antimeridian, when Pillow is installed.

Run `node tests/browser.cjs herps` after building both sites to check the type layers, shared marker totals, old and new record links, filtered badges and browser history on desktop and a narrow touch screen.

Run `node tests/browser.cjs collections` for the four additional GBIF collections on desktop and phone. This is also part of the default suite. It checks both packages, including shared number `491`, off-map cards, geologic and water data, and the full Botany index. Refresh the expected counts and specimen examples when changing source releases.

If needed, install Playwright with `npm install --no-save --package-lock=false playwright`. The check uses installed Microsoft Edge on Windows when available. Set `ATLAS_BROWSER` to select another Chromium executable. Screenshots are written to `.local/qa/`.
