# Museum Atlas

Museum Atlas is an independent project for exploring bird, amphibian, reptile and mammal specimens from the Carnegie Museum of Natural History. Select a collecting locality on the globe to see which specimens came from that place, or search the catalogue by number, name, collector or locality. [Open the atlas](https://ericlaslo.com/birds/atlas/) · [Preview locally](#preview-locally)

## What’s on the map

| Collection and source | Searchable catalogue numbers | With a map position | Without a map position |
| --- | ---: | ---: | ---: |
| Birds · ORNIS export, 20 August 2026 | 207,377 | 204,228 | 3,149 |
| Herps · GBIF download, 12 December 2026 | 170,040 | 166,191 | 3,849 |
| Mammals · GBIF download, 12 December 2026 | 119,840 | 119,020 | 820 |

The atlas opens with all **Birds** layers selected. **Herps** and **Mammals** start off. Each menu’s **Select all** and **Deselect all** controls affect only that collection. Records without a map position have searchable, shareable catalogue cards.

The Mammals download leaves both `preparations` and `typeStatus` blank throughout. Select **Mammals → Other / unspecified** for all 119,840 records. **Types** contains 0 records. This reflects the information supplied in this export. The importer assigns only an exact `Holotype` status to Types, ignoring case and surrounding spaces.

Each amphibian or reptile record appears in one of 11 **Herps** groups. Compound preparations follow the primary material, so a turtle shell with fluid parts appears under **Shells & eggshells**. The **Types** group contains the 152 records marked `Holotype` in the GBIF `typeStatus` field. Their cards retain the original preparation. Other type statuses stay with their preparation group.

<details>
<summary>Herps counts by preparation</summary>

| Herps layer | Searchable | Mapped |
| --- | ---: | ---: |
| Alcohol specimens | 159,223 | 157,241 |
| Skeletons | 3,836 | 2,430 |
| Formalin specimens | 1,644 | 1,632 |
| Shells & eggshells | 1,237 | 1,224 |
| Partial skeletons | 935 | 847 |
| Cleared & stained | 305 | 299 |
| Skulls | 229 | 193 |
| Dried specimens & skins | 238 | 197 |
| Mounts & casts | 101 | 80 |
| Other / unspecified | 2,140 | 1,896 |
| Types | 152 | 152 |

</details>

<details>
<summary>Birds counts by preparation</summary>

| Bird layer | Searchable | Mapped |
| --- | ---: | ---: |
| Eggs | 10,422 | 10,325 |
| Taxidermy | 1,897 | 1,649 |
| Types | 534 | 534 |
| Skins | 169,811 | 167,772 |
| Skeletons | 17,217 | 16,589 |
| Fluids | 6,846 | 6,778 |
| Flatskins | 449 | 438 |
| Nests | 18 | 18 |
| Misc / Other | 184 | 126 |

The type egg `E841` appears in both Eggs and Types. The collection total counts its catalogue number once.

</details>

## Data sources and citations

- **Bird specimens.** Carnegie Museum of Natural History. *ORNIS bird catalogue*, standardized database export dated 20 August 2026 (`ORNIS_2026-08.csv`). Reviewed Eggs, Types and Taxidermy catalogues supply layer memberships and map positions. [Import configuration](atlas.config.json) · [Eggs locality audit](https://github.com/erl67/museum-collection-analysis/blob/main/Egg_collection_location_audit.csv)
- **Ornis coordinate audit.** The workbook lists original and revised coordinates, the evidence for each correction, and records awaiting label review. Select a catalogue number to open its Atlas card, or use the map columns to compare positions in Google Maps satellite view. [Download the Excel audit](reference/Ornis%20bird%20coordinate%20audit.xlsx)
- **Herps dataset.** Carnegie Museums publishes the *CM Herps Collection* (2026) through the Global Biodiversity Information Facility (GBIF) under CC0 1.0. [Dataset DOI](https://doi.org/10.15468/lxe6h4)
- **Mammals dataset.** Hoeger E (2026). *Carnegie Museum of Natural History - Mammals*. Version 1.3. Carnegie Museums. CC0 1.0. [Dataset DOI](https://doi.org/10.15468/vqct69)
- **GBIF mass download.** GBIF.org (12 December 2026) GBIF Occurrence Download <https://doi.org/10.15468/dl.bm2yek>
- **English bird names.** AviList Core Team. 2026. *AviList: The Global Avian Checklist, v2026*. [Checklist DOI](https://doi.org/10.2173/avilist.v2026) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- **English amphibian, reptile and mammal names.** The atlas uses the vernacular name supplied with the occurrence when available. Its offline lookup draws on iNaturalist contributors and the Integrated Taxonomic Information System (ITIS). [iNaturalist taxonomy](https://www.inaturalist.org/taxa) · [ITIS](https://www.itis.gov/)
- **Map and locality data.** Natural Earth v5.1.2 supplies the basemap and regional reference points. The US Census Bureau supplies county reference points, and GeoNames supplies locality coordinates. [Natural Earth](https://www.naturalearthdata.com/) · [US Census Gazetteer Files](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) · [GeoNames data (CC BY 4.0)](https://download.geonames.org/export/dump/readme.txt)

## Reading the map

The atlas opens with all Birds categories selected. Types, Taxidermy and Eggs appear first, followed by the other selected layers. Skins load last. Use the collection menus to choose which layers appear on the map and are included in searches.

Selected GBIF groups load from the smallest download to the largest. Blue circles represent Herps and orange circles represent Mammals. The same colors appear in the menus. A ring marks a group of visible records and shows their preparation colors. Every pair of Birds positions in a group is within 50 meters on the ground at any zoom. Herps and Mammals group at their exact coordinates and can share a marker with Birds at that marker’s position. Select the marker to choose a catalogue number. Its card and Google Maps link use the specimen’s own coordinates.

Cards show the museum’s scientific name, preparation, original locality, collector and collection date when available. Egg cards link to the egg slip reader. Taxidermy cards credit preparators and link to the mount’s Taxidermy catalogue entry. Herps and Mammals cards link to the **GBIF occurrence** and can show a differing GBIF identification, sex, life stage, remarks and coordinate uncertainty. Other references can include a collection database link, a supplied Wikipedia article or a Wikipedia search for the genus and species.

Look for **Approximate position** in the record panel to see how a marker was placed. For example, several mounts known only to come from the same country can share a point even if they were collected far apart. The **Map guide** includes keyboard controls for navigating the globe and opening records.

### Search the selected collections

Enter one name, place or catalogue number in the search field and press **Enter**. In the classic layout, select the magnifying glass beside the layer checkboxes to open the field. A term can contain spaces, as in `Hooper Bay`. The results and layer counts include every match in the checked layers. When some matches lack coordinates, the footer also gives the number mapped. Change the checked layers to refine the search. Use **Clear search** in the search panel or **×** beside the term in the footer to restore all records in the checked layers.

| To find | Example |
| --- | --- |
| A specimen number | `E1234` finds that catalogue number. `1234` also finds records with the same digits under other prefixes in the selected layers. Leading zeros are preserved. |
| A collector or preparator | `Brandt` matches a surname anywhere in the credit. |
| A collecting place | `Bonda`, `Hooper Bay` or `California` matches the original locality, county, state or province, or country. |
| A common bird name | `coppersmith barbet` matches the English name shown on the record card. |
| A Herps specimen or taxon | With **Alcohol specimens** selected, try `157606` or `Herp157606` for the Toady Leaf Frog. Both the museum name *Phyllomedusa atelopoides* and the GBIF name *Callimedusa atelopoides* find this record. [GBIF occurrence](https://www.gbif.org/occurrence/1143471717) |
| A mammal | With **Mammals** selected, try `76609` for a Meadow Vole or `72` for an unmapped American Buffalo. Search `51013` for the museum genus *Spermophilus* and GBIF genus *Callospermophilus*. Choose the Mammals result if a number occurs in multiple collections. |
| A scientific name | Type `melod` and choose *Charadrius melodus* from autocomplete, or submit its full scientific name. |
| A whole family or genus | Choose **Family: Columbidae** for pigeons and doves, **Family: Colubridae** for colubrid snakes, or **Genus: Bubo** for owls in that genus. Results come from all checked layers. |

Search ignores case and accents. After two characters, scroll through matching names and places from the checked layers. You can check Amelia Smith, then refine the text to find and check Herbert Smith. Checked names stay selected as you type and when you reopen the search. Submit to find records matching any checked entry. A record matching several entries is counted once. To use the typed text alone, choose **Clear selections** first. Use the arrow keys and **Space** to toggle suggestions by keyboard. **Enter** applies the search.

A single match opens its record card directly and zooms to its marker when it has a map location. For multiple matches, the side panel lists the collection, catalogue number and scientific name of each match. A result marked **No map location** opens its card and softens the map while keeping your current view. You can still share the record and follow its catalogue links. When you choose a mapped record from a results list in the floating layout, the globe keeps your current zoom. The classic layout frames the available markers when you submit a search and pans to a selected marker if needed. Use **Back to search results** to return to the list, or select the record count in the footer to reopen your matches. On a mapped record, the crosshair button centers and zooms in on its marker.

Direct record links open the card with just its own marker in view. Select the × beside the catalogue number in the footer to show all selected records.

The importers build name, place and taxonomic rank indexes for records with and without map positions. Families come from the ORNIS and GBIF catalogues. Herps and Mammals genus searches include both the museum and GBIF genus when they differ. Checking a preparation loads its compressed records and indexes once. Search uses only the checked layers. Large results lists and shared localities display 250 records at a time.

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

**Birds.** ORNIS entries matching reviewed Eggs, Types or Taxidermy positions retain those coordinates and their approximation labels. Other entries use valid catalogue coordinates first. An Eggs audit position can be reused when the full catalogue number identifies one audit entry and the locality details and original coordinates still match. [Location notebook](https://github.com/erl67/museum-collection-analysis/blob/main/Egg_collection_location_heatmap.ipynb) · [Companion audit](https://github.com/erl67/museum-collection-analysis/blob/main/Egg_collection_location_audit.csv)

**Herps.** The importer uses valid GBIF decimal coordinates and skips coordinates flagged for geospatial issues. When GBIF gives a rounded position, the importer can recover more precise museum coordinates from the archive’s `verbatim.txt` if both axes agree, the datum is compatible and the record has no withholding or generalization notice. The card identifies those coordinates and shows the reported uncertainty when available.

**Mammals.** Of 30,107 coordinate pairs, 30,059 passed validation. The importer excluded 48 pairs flagged by GBIF. It found 88,961 offline estimates. A card specifies the geographic level and reference, including when a town represents a nearby site and the described offset has not been applied. The archive supplies no coordinate uncertainties for Mammals.

**Locality estimates.** For all collections, the importer checks the most specific place it can resolve, from a named locality to a county, state or province, or country. Herps references also cover named islands and bays. When other specimens supply a locality estimate, every contributing point must lie within 50 km of their median position. A country-level marker can represent many different collecting sites. Records that cannot be placed remain searchable. [Geographic sources, licenses and reference files](reference/README.md)

## Importing ORNIS and GBIF records

The release combines the ORNIS catalogue with GBIF exports. Set the input paths in the [production configuration](atlas.config.json).

| Input | Configuration | What the importer reads |
| --- | --- | --- |
| Standardized ORNIS bird export | `ornis.file` | One Windows-1252 CSV supplies all nine bird layers. The importer checks the expected headers, reads `catalogNumber` as text and uses the catalogue series (`CatalogNumberText`) and `preparations` to group specimens. |
| Reviewed bird catalogues and names | `layers.eggs`, `layers.types`, `layers.taxidermy`, `avilist` | The Eggs table and location audit, `CM_Types.csv` and the Taxidermy table match ORNIS entries by full catalogue number. The reviewed Types list determines the bird Types layer. The AviList checklist supplies English names. |
| GBIF Darwin Core Archive for Herps | `layers.herps.file` | Point this at the extracted, tab-separated `occurrence.txt`. The importer uses `catalogNumber` for the specimen and `gbifID` for its occurrence link. An optional `verbatim.txt` in the same folder supplies the original coordinates. |
| Mammals subset of the GBIF archive | `layers.mammals.file`, `layers.mammals.verbatim` | The UTF-8 `CM_Mammals.csv` and matching `verbatim.txt` supply GBIF determinations, museum name components, dates and original locality text. [Mammals import](docs/maintenance.md#import-the-cm-mammals-collection) |

The importers preserve prefixes and leading zeros. They report missing or duplicate identifiers for review. Each release packages the records and search indexes by preparation, so visitors can explore any collection from the static site. [Standardized ORNIS import](docs/maintenance.md#import-the-cm-bird-collection) · [GBIF import](docs/maintenance.md#import-the-cm-herps-collection) · [Supplementary spreadsheet settings](docs/maintenance.md#map-spreadsheet-columns)

### Package catalogue updates

Run the appropriate command from the repository folder with Python 3.11 or later. A single-collection refresh reuses all other collections packaged in `dist/`.

| To refresh | Command |
| --- | --- |
| All configured collections | `py atlas.py import --config atlas.config.json` |
| Birds from ORNIS and the reviewed bird tables | `py atlas.py import --only-birds` |
| Herps from the GBIF download | `py atlas.py import --only-herps` |
| Mammals from the GBIF download | `py atlas.py import --only-mammals` |

Add `--review-only` to inspect the candidate before packaging it. The import prints the paths to `summary.json` and `report.csv`. Use `py atlas.py update-records <path-to-records.json>` to install a reviewed snapshot. [Catalogue update and release instructions](docs/maintenance.md#update-the-catalogue)

Run `py atlas.py build` when changes to the interface, map or cache configuration are ready. It uses the catalogue already in `dist/`, so it works without access to the source spreadsheets. The website publisher takes the finished package from `dist/`.

## Preview locally

Run `py atlas.py preview` and open the address it prints. The included site works offline. On macOS or Linux, use `python3` in place of `py`.

The preview opens with the search field and collection controls over the map. Add `?layout=classic` to see the original header. On a link that already includes a layer or record, append `&layout=classic`.

## Development checks

The repository includes a small fictional catalogue for testing shared positions, missing fields, duplicate identifiers and optional links and images. It builds separately from production. Python tests check the importer, and Playwright checks the map on desktop and phone layouts, including selection, layer controls and locally served geography. [Development fixtures](fixtures/README.md) · [Maintainer guide and test commands](docs/maintenance.md)
