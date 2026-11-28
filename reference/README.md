# Offline location references

The importer uses these files to place Eggs, Types and Taxidermy records when a catalogue supplies a place name but lacks usable coordinates. Each entry associates a place with its country and, where available, its state, province or county. That context helps distinguish places with the same name. The published record carries the estimated position and the method used. See [how a record gets a position](../docs/maintenance.md#how-a-record-gets-a-position) for the lookup order.

## Shared place references

[`egg-places.json`](egg-places.json) preserves the place names, coordinates and methods from the [Eggs location notebook, revision d466eb9](https://github.com/erl67/museum-collection-analysis/blob/d466eb9d5a0b78febc52ec06a08c206a69dd8c09/Egg_collection_location_heatmap.ipynb). Its locality entries use [GeoNames](https://www.geonames.org/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). County positions come from the [US Census Bureau 2025 Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html), and state and province positions come from [Natural Earth](https://www.naturalearthdata.com/).

The Eggs import can also reuse positions previously assigned to individual catalogue records. Those decisions are recorded in the notebook’s [companion audit](https://github.com/erl67/museum-collection-analysis/blob/main/Egg_collection_location_audit.csv).

## Additional Taxidermy references

[`taxidermy-places.json`](taxidermy-places.json) adds representative points for countries, regions and localities named in the Taxidermy catalogue. Most come from Natural Earth v5.1.2 [administrative subdivisions](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_admin_1_states_provinces.geojson) and [map units](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_admin_0_map_units.geojson). Additional positions use GeoNames entries for [Daimiel](https://www.geonames.org/6357133/daimiel.html), [Castilla-La Mancha](https://www.geonames.org/2593111/castilla-la-mancha.html) and [Malawi’s Southern Region](https://www.geonames.org/923817/southern-region.html).

## Additional Types references

Types checks both shared files and [`types-places.json`](types-places.json). Its additional positions use Natural Earth v5.1.2 administrative subdivisions, map units and [populated places](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_populated_places_simple.geojson). For descriptions such as “Mombasa, 10 mi W,” the lookup uses the named town as an approximate reference point and preserves the direction and distance in the record panel.

The Maui County approximation uses the Census Bureau’s internal point for GEOID 15009. [Census Bureau TIGERweb county table](https://tigerweb.geo.census.gov/tigerwebmain/Files/bas26/tigerweb_bas26_county_2025_acs25_hi.html)

GeoNames supplies representative points for [Cozumel](https://www.geonames.org/8583280/cozumel.html), [Panay](https://www.geonames.org/1695623/panay.html), [Turbaco](https://www.geonames.org/3666577/turbaco.html), [Cumanacoa](https://www.geonames.org/3644767/cumanacoa.html), [Bwindi Impenetrable Forest](https://www.geonames.org/6940507/bwindi-impenetrable-national-park.html) and [Kibale Forest](https://www.geonames.org/7839149/kibale-national-park.html). The Uganda Wildlife Authority documents the forest names and regional context. [Bwindi](https://ugandawildlife.org/national-parks/bwindi-impenetrable-national-park/) · [Kibale](https://ugandawildlife.org/national-parks/kibale-national-park/)
