# Offline catalogue references

The importer uses place references for Eggs, Types, Taxidermy and Herps when a catalogue supplies a place name but lacks usable coordinates. Each entry associates a place with its country and, where available, its state, province or county. The published record carries the estimated position and the method used. [How a record gets a position](../docs/maintenance.md#how-a-record-gets-a-position)

## ORNIS Birds

The August 2026 ORNIS import uses reviewed Eggs, Types and Taxidermy positions by full catalogue number. The bird reference retains the reviewed Madagascar coastal placement for E9877 with its country and locality. For other records, the importer consults geographically consistent localities from ORNIS and the offline place references. [Bird place reference](bird-places.json)

The additional bird reference contains Natural Earth country and administrative positions, US Census county internal points, and GeoNames towns matched within the available country, state and county. Some river or short-distance descriptions use the named town as an approximation. For captive records that name a US town or state, the reference identifies the captive locality and the resolution used. Unresolved localities are listed in the import report. [Natural Earth](https://www.naturalearthdata.com/) · [US Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) · [GeoNames, CC BY 4.0](https://download.geonames.org/export/dump/readme.txt)

## Herps

The occurrence source is M. Marques (2026), *CM Herps Collection*, Carnegie Museums, CC0, accessed via GBIF on December 7, 2026. The offline English-name lookup uses the December 1 iNaturalist taxonomy and the November 23 ITIS database. It matches scientific names, including museum synonyms with a single accepted ITIS taxon. A species-level name can be used for a subspecies. The original museum determination stays on the card. [CM Herps Collection](https://doi.org/10.15468/lxe6h4) · [iNaturalist taxonomy archive](https://www.inaturalist.org/taxa/inaturalist-taxonomy.dwca.zip) · [Integrated Taxonomic Information System](https://www.itis.gov/downloads/)

The Herps place lookup adds Natural Earth v5.1.2 administrative label points, 2025 US Census county internal points, and GeoNames towns matched by name and available administrative context. Duplicate town matches are skipped. Reviewed historic localities include Bunawan in Agusan, Boac and Amoingon on Marinduque, Foulassi near Sangmélima, and two named bays on Saint Martin. Gazetteer positions describe the named place and appear as estimates on specimen cards. [Natural Earth](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson) · [Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) · [GeoNames data, CC BY 4.0](https://download.geonames.org/export/dump/readme.txt) · [Bunawan](https://www.geonames.org/1722731/) · [Amoingon](https://www.geonames.org/1731023/) · [Foulassi](https://www.geonames.org/2231519/) · [Baie Rouge](https://www.geonames.org/3578504/) · [Baie de la Potence](https://www.geonames.org/3578574/)

## Shared place references

[`egg-places.json`](egg-places.json) preserves the place names, coordinates and methods from the [Eggs location notebook, revision d466eb9](https://github.com/erl67/museum-collection-analysis/blob/d466eb9d5a0b78febc52ec06a08c206a69dd8c09/Egg_collection_location_heatmap.ipynb). Its locality entries use [GeoNames](https://www.geonames.org/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). County positions come from the [US Census Bureau 2025 Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html), and state and province positions come from [Natural Earth](https://www.naturalearthdata.com/).

The Eggs import can also reuse positions previously assigned to individual catalogue records. Those decisions are recorded in the notebook’s [companion audit](https://github.com/erl67/museum-collection-analysis/blob/main/Egg_collection_location_audit.csv).

## Additional Taxidermy references

[`taxidermy-places.json`](taxidermy-places.json) adds representative points for countries, regions and localities named in the Taxidermy catalogue. Most come from Natural Earth v5.1.2 [administrative subdivisions](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson) and [map units](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_admin_0_map_units.geojson). Additional positions use GeoNames entries for [Daimiel](https://www.geonames.org/6357133/daimiel.html), [Castilla-La Mancha](https://www.geonames.org/2593111/castilla-la-mancha.html) and [Malawi’s Southern Region](https://www.geonames.org/923817/southern-region.html).

## Additional Types references

Types checks both shared files and [`types-places.json`](types-places.json). Its additional positions use Natural Earth v5.1.2 administrative subdivisions, map units and [populated places](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_populated_places_simple.geojson). For descriptions such as “Mombasa, 10 mi W,” the lookup uses the named town as an approximate reference point and preserves the direction and distance in the record panel.

The Maui County approximation uses the Census Bureau’s internal point for GEOID 15009. [Census Bureau TIGERweb county table](https://tigerweb.geo.census.gov/tigerwebmain/Files/bas26/tigerweb_bas26_county_2025_acs25_hi.html)

GeoNames supplies representative points for [Cozumel](https://www.geonames.org/8583280/cozumel.html), [Panay](https://www.geonames.org/1695623/panay.html), [Turbaco](https://www.geonames.org/3666577/turbaco.html), [Cumanacoa](https://www.geonames.org/3644767/cumanacoa.html), [Bwindi Impenetrable Forest](https://www.geonames.org/6940507/bwindi-impenetrable-national-park.html) and [Kibale Forest](https://www.geonames.org/7839149/kibale-national-park.html). The Uganda Wildlife Authority documents the forest names and regional context. [Bwindi](https://ugandawildlife.org/national-parks/bwindi-impenetrable-national-park/) · [Kibale](https://ugandawildlife.org/national-parks/kibale-national-park/)
