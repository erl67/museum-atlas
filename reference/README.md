# Offline catalogue references

The Atlas importers use offline place references when a catalogue supplies a place name but lacks usable coordinates. The references preserve the available geographic context, such as country, state, province or county. The published record carries the estimated position and the method used. [How a record gets a position](../docs/maintenance.md#how-a-record-gets-a-position)

## ORNIS Birds

For the standardized ORNIS export from the Carnegie Museum of Natural History (20 August 2026), the importer matches reviewed Eggs, Types and Taxidermy positions by full catalogue number. The bird reference retains the reviewed Madagascar coastal placement for E9877 with its country and locality. For other records, the importer consults geographically consistent localities from ORNIS and the offline place references. [Bird place reference](bird-places.json)

English bird names come from AviList Core Team (2026), *AviList: The Global Avian Checklist, v2026*. The local crosswalk matches historical catalogue names to checklist entries. It includes exact synonyms with a single accepted ITIS bird name when that name also resolves in AviList, plus individually checked spellings and name changes such as *Alopecoenas rubescens* to *Pampusana rubescens*. The displayed scientific name stays as catalogued. [AviList DOI](https://doi.org/10.2173/avilist.v2026) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [ITIS database downloads](https://www.itis.gov/downloads/) · [Catalogue crosswalk](avilist-aliases.json)

The additional bird reference contains Natural Earth country and administrative positions, US Census county internal points, and GeoNames towns matched within the available country, state and county. Some river or short-distance descriptions use the named town as an approximation. For captive records that name a US town or state, the reference identifies the captive locality and the resolution used. Unresolved localities are listed in the import report. [Natural Earth](https://www.naturalearthdata.com/) · [US Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) · [GeoNames, CC BY 4.0](https://download.geonames.org/export/dump/readme.txt)

The second Ornis coordinate audit pass supplies specimen-level endpoints for measured distances and bearings. The decisions retain the Ornis wording, geographic context, old Atlas point and method, new point, reference source and card explanation. Straight-line distances use WGS84. Road and river decisions identify the mapped route or documented collecting site. Museum Georeferencing maintains the working audit. The Atlas importer reads the two decision files here. [Coordinate corrections](ornis-coordinate-corrections.json) · [Locality decisions](ornis-locality-offsets.json) · [Archived workbook](https://github.com/erl67/museum-atlas/raw/23f1f220976e0a016102007fd4e8c87f864054c4/reference/Ornis%20bird%20coordinate%20audit.xlsx)

## Herps

Mariana Marques (2026). *CM Herps Collection*. Carnegie Museums. Occurrence dataset via GBIF, CC0 1.0. [Dataset DOI](https://doi.org/10.15468/lxe6h4)

**Download used in this atlas.** GBIF.org (12 December 2026) GBIF Occurrence Download <https://doi.org/10.15468/dl.bm2yek>.

The offline English-name lookup uses the 1 December 2026 iNaturalist taxonomy and the 23 November 2026 ITIS database. It matches scientific names, including museum synonyms with a single accepted ITIS taxon. A species-level name can be used for a subspecies. The original museum determination stays on the card. [iNaturalist taxonomy archive](https://www.inaturalist.org/taxa/inaturalist-taxonomy.dwca.zip) · [Integrated Taxonomic Information System](https://www.itis.gov/downloads/) · [Bundled English names](herp-names.json)

The Herps place lookup adds Natural Earth v5.1.2 administrative label points, 2025 US Census county internal points, and GeoNames towns matched by name and available administrative context. Duplicate town matches are skipped. Reviewed historic localities include Bunawan in Agusan, Boac and Amoingon on Marinduque, Foulassi near Sangmélima, and two named bays on Saint Martin. Gazetteer positions describe the named place and appear as estimates on specimen cards. [Natural Earth](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson) · [Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) · [GeoNames data, CC BY 4.0](https://download.geonames.org/export/dump/readme.txt) · [Bunawan](https://www.geonames.org/1722731/) · [Amoingon](https://www.geonames.org/1731023/) · [Foulassi](https://www.geonames.org/2231519/) · [Baie Rouge](https://www.geonames.org/3578504/) · [Baie de la Potence](https://www.geonames.org/3578574/)

## Mammals

Hoeger E (2026). [Carnegie Museum of Natural History - Mammals](https://doi.org/10.15468/vqct69). Version 1.3. Carnegie Museums. CC0 1.0. [GBIF occurrence download, 12 December 2026](https://doi.org/10.15468/dl.bm2yek). The museum supplies separate genus and epithet fields in the archive extension. GBIF’s interpreted names can represent synonyms or broader ranks.

The [English names](mammal-names.json) come from the offline 1 December 2026 [iNaturalist taxonomy](https://www.inaturalist.org/taxa/inaturalist-taxonomy.dwca.zip) and 23 November 2026 [ITIS release](https://www.itis.gov/downloads/), restricted to Mammalia. The lookup uses nonregional English names and unambiguous ITIS synonyms. The importer prefers any supplied vernacular name, then the museum name or its species, followed by the accepted taxon when supported. It leaves 532 names blank. To regenerate the lookup from local copies, use the following command with your file paths.

```powershell
py -m importer.herp_names "G:/My Drive/ornis/GBIF/CM_Mammals.csv" .local/inaturalist-taxonomy.dwca.zip .local/herps-itis.sqlite --collection mammals --verbatim "G:/My Drive/ornis/GBIF/verbatim.txt"
```

The [Mammals place file](mammal-places.json) supplements the shared references with [Natural Earth v5.1.2](https://www.naturalearthdata.com/) region and country points, [2025 US Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) county points and [GeoNames](https://download.geonames.org/export/dump/readme.txt) populated places (CC BY 4.0). The lookup matches normalized town names within the available country, state and county, excluding ambiguous matches. Short directional descriptions can use the named town as a labeled approximation. The card retains the complete description. Reviewed spelling matches include Beit Sahur ([Bayt Sāḩūr](https://www.geonames.org/284304/)) and [Jericho](https://www.geonames.org/284899/). The archive supplies no finer verbatim coordinate pairs.

## Fossils, Mollusks and Botany

These files support the [12 December 2026 GBIF occurrence download](https://doi.org/10.15468/dl.bm2yek). Carnegie Museums publishes [CM Vertebrate Paleontology Collection](https://doi.org/10.15468/hw4khc) (Davis S, 2024, v4.5), [Mollusks](https://doi.org/10.15468/4rfubm) (2026) and the [Herbarium](https://doi.org/10.15468/d51v1f) (2026) under CC0 1.0. Its [Paleobotany dataset](https://doi.org/10.15468/g5tg8u) (Davis S, 2024, v1.3) is [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).

The [Paleontology](paleontology-names.json), [Paleobotany](paleobotany-names.json), [Mollusks](mollusk-names.json) and [Botany](botany-names.json) English lookups use the same offline [iNaturalist](https://www.inaturalist.org/taxa/inaturalist-taxonomy.dwca.zip) and [ITIS](https://www.itis.gov/downloads/) releases as Mammals. The lookup restricts names to the appropriate lineage and admits unambiguous ITIS synonym links. No occurrence in these four files supplies a vernacular name. Fossil labels have limited coverage in these references. The importer leaves 64,375, 16,071, 37,379 and 55,449 cards respectively without an English name. To regenerate the four files from the matching local archives, run this from the repository.

```powershell
$layers = (Get-Content -Raw atlas.config.json | ConvertFrom-Json).layers
foreach ($key in 'paleontology','paleobotany','mollusks','botany') {
    $source = $layers.$key
    py -m importer.herp_names $source.file .local/inaturalist-taxonomy.dwca.zip .local/herps-itis.sqlite --collection $key --verbatim $source.verbatim
}
```

The [additional places](gbif-places.json) supplement the shared references and Mammals. They include country names, 25 country points and 487 state or province points from [Natural Earth v5.1.2](https://www.naturalearthdata.com/), 2,104 [2025 US Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) county matches and 3,678 [GeoNames](https://download.geonames.org/export/dump/readme.txt) locality matches (CC BY 4.0). Matching uses normalized names, country and available subdivisions. The extract includes unambiguous town names in pipe-separated fossil localities and short directions from a town. A town reference point leaves the offset unapplied. Original site descriptions stay on the card.

### CM Vertebrate Paleontology localities

The optional research edition uses two local inputs. The table `paleontology-localities.csv` links locality and stratigraphy to a decision. The file `paleontology-evidence.json` supplies the position, scale, explanation and sources for the card. Both are excluded from Git. See [Paleontology location editions](../docs/maintenance.md#paleontology-location-editions) for setup and recovery.

For a new locality, check place names within the full label as well as the field number, historical spelling, collecting district and rock unit. Keep the literal label and stratigraphy in the decision table. Cite the evidence for the geographic feature represented by the point. A township or a landmark near a cave can be useful even when the excavation is unknown. Label the marker at that scale.

Use `broad` for a label that adds no geographic detail. Use `unresolved` for a reviewed locality without a reliable match. When specific evidence explains a conflict, give the decision its own key in the evidence file’s optional `unresolved` object. Each entry holds `[note, source_ids]`. These entries keep the existing position or lack of coordinates and show the references on the reviewed card. Only an entry in `estimates` can move a marker. Check each source URL appears once per card.

### CM Mollusks specimen notes

The [audit table](mollusk-note-audit.csv) lists all 552 distinct nonempty values with their interpretation and counts before and after the correction. Source counts include duplicate catalogue numbers. The candidate and warning columns count searchable records without `informationWithheld`. The table records the December review. Future imports use the vocabulary below and flag unfamiliar phrases in the local report.

The [Mollusks vocabulary](mollusk-notes.json) groups non-geographic terms from the 12 December 2026 occurrence and verbatim tables by meaning. It includes catalogue abbreviations and observed misspellings. Of 25,377 entries in `dataGeneralizations`, 25,367 occur alongside a verbatim vitality entry. All 92 instances of “shiny, dull” accompany mixed live and dead material. Of 3,424 lowercase “notes” entries, 3,423 accompany occurrence remarks. These patterns support interpreting “notes” as a pointer to catalogue remarks. The Atlas preserves the wording without inferring vitality from it.

Use lowercase phrases with single spaces in this file. The importer recognizes combinations separated by commas, plus signs, slashes, ampersands or a semicolon followed by whitespace. Numeric counts before “operculum” or “opercula” are allowed. Each phrase must match in full. Recognized words within a longer unreviewed phrase cannot clear a restriction. [Review procedure and counts](../docs/maintenance.md#review-mollusk-specimen-notes)

## Shared place references

[`egg-places.json`](egg-places.json) preserves the place names, coordinates and methods from the [Eggs location notebook, revision d466eb9](https://github.com/erl67/museum-collection-analysis/blob/d466eb9d5a0b78febc52ec06a08c206a69dd8c09/Egg_collection_location_heatmap.ipynb). Its locality entries use [GeoNames](https://www.geonames.org/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). County positions come from the [US Census Bureau 2025 Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html), and state and province positions come from [Natural Earth](https://www.naturalearthdata.com/).

The Eggs import can also reuse positions previously assigned to individual catalogue records. Those decisions are recorded in the notebook’s [companion audit](https://github.com/erl67/museum-collection-analysis/blob/main/Egg_collection_location_audit.csv).

## Additional Taxidermy references

[`taxidermy-places.json`](taxidermy-places.json) adds representative points for countries, regions and localities named in the Taxidermy catalogue. Most come from Natural Earth v5.1.2 [administrative subdivisions](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson) and [map units](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_admin_0_map_units.geojson). Additional positions use GeoNames entries for [Daimiel](https://www.geonames.org/6357133/daimiel.html), [Castilla-La Mancha](https://www.geonames.org/2593111/castilla-la-mancha.html) and [Malawi’s Southern Region](https://www.geonames.org/923817/southern-region.html).

## Additional Types references

Types checks both shared files and [`types-places.json`](types-places.json). Its additional positions use Natural Earth v5.1.2 administrative subdivisions, map units and [populated places](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_populated_places_simple.geojson). For descriptions such as “Mombasa, 10 mi W,” the lookup uses the named town as an approximate reference point and preserves the direction and distance in the record panel.

The Maui County approximation uses the Census Bureau’s internal point for GEOID 15009. [Census Bureau TIGERweb county table](https://tigerweb.geo.census.gov/tigerwebmain/Files/bas26/tigerweb_bas26_county_2025_acs25_hi.html)

GeoNames supplies representative points for [Cozumel](https://www.geonames.org/8583280/cozumel.html), [Panay](https://www.geonames.org/1695623/panay.html), [Turbaco](https://www.geonames.org/3666577/turbaco.html), [Cumanacoa](https://www.geonames.org/3644767/cumanacoa.html), [Bwindi Impenetrable Forest](https://www.geonames.org/6940507/bwindi-impenetrable-national-park.html) and [Kibale Forest](https://www.geonames.org/7839149/kibale-national-park.html). The Uganda Wildlife Authority documents the forest names and regional context. [Bwindi](https://ugandawildlife.org/national-parks/bwindi-impenetrable-national-park/) · [Kibale](https://ugandawildlife.org/national-parks/kibale-national-park/)
