# Museum Atlas

Museum Atlas is an independent project for exploring seven Carnegie Museum of Natural History collections. Select a collecting locality on the globe to see which specimens came from that place, or search across collections. [Open the atlas](https://cmbirds.org/atlas/) · [How to search](#search-the-selected-collections) · [Examples by collection](#search-by-collection) · [Preview locally](#preview-locally)

Select the globe icon beside **Collection Atlas** to open a random record from the selected layers. Each record has an equal chance, including those without coordinates. The button becomes available once the layers finish loading and any active search is cleared.

## What’s on the map

| Collection and source | Searchable records | With a map position | Without a map position |
| --- | ---: | ---: | ---: |
| Birds · ORNIS export, 20 August 2026 | 207,377 | 204,228 | 3,149 |
| Herps · GBIF download, 12 December 2026 | 170,040 | 166,191 | 3,849 |
| Mammals · GBIF download, 12 December 2026 | 119,840 | 119,020 | 820 |
| Paleontology · GBIF, 12 December 2026 | 84,309 | 83,389 | 920 |
| Paleobotany · GBIF, 12 December 2026 | 16,166 | 15,433 | 733 |
| Mollusks · GBIF, 12 December 2026 | 180,564 | 175,068 | 5,496 |
| Botany · GBIF, 12 December 2026 | 554,412 | 536,657 | 17,755 |

The atlas opens with all **Birds** layers selected. The six GBIF collections start off. The seven collection buttons sit in two rows below the search box. A green button means at least one layer is selected. Each menu’s **Select all** and **Deselect all** controls affect only that collection. Records without a map position have searchable, shareable catalogue cards.

The four newest datasets contain 835,451 rows. All have catalogue numbers. Every occurrence has a card, including all 13 pairs sharing a number in Paleontology and 12 in Mollusks. Search a shared number for both cards, or use the GBIF ID for one. For example, **1159** finds both the Montana mammal and the Wyoming holotype. **41159** also finds the holotype through its occurrence identifier. All four collections include every source holotype.

Open **Fossil notes and sources** on a specimen card for illustrated references, collection history and explanations of the preserved material. [Research notes](reference/fossils/README.md) cover all 516 fossil cards in Types and 594 other records. Try Paleontology **84** and **94** for the two skeletons behind Dippy, **9380** for the original Tyrannosaurus rex specimen, or Paleobotany **5482** for a fossil alder. The catalogue fields and map positions come from the existing Atlas data.

<details>
<summary>Paleontology, Paleobotany, Mollusks and Botany preparation counts</summary>

| Collection | Searchable specimens by preparation | Types |
| --- | --- | ---: |
| Paleontology | Teeth 45,194 · Jaws 16,734 · Skull material 4,297 · Skeletons 1,610 · Vertebrae and ribs 1,896 · Limbs and girdles 3,903 · Armor, scales and shells 881 · Whole specimens 878 · Casts and models 2,176 · Other / unspecified 6,248 | 491 |
| Paleobotany | Ferns and fronds 5,492 · Leaves 4,630 · Stems and branches 1,320 · Pith casts 471 · Bark 548 · Wood 199 · Roots 102 · Reproductive material 367 · Other / unspecified 3,012 | 25 |
| Mollusks | Dry 132,490 · Alcohol 6,140 · Alcohol and dry 1,838 · Microscope slides 4 · Other / unspecified 39,991 | 101 |
| Botany | In ethanol 892 · Other / unspecified 553,467 | 53 |

Each record belongs to one group. The **Types** column counts exact `Holotype` values in the interpreted CSV after trimming and ignoring case. Cards preserve the source preparation and show differing archive wording.

</details>

The Mammals download leaves both `preparations` and `typeStatus` blank throughout. Select **Mammals → Other / unspecified** for all 119,840 records. **Types** contains 0 records. This reflects the information supplied in this export. The importer assigns only an exact `Holotype` status to Types, ignoring case and surrounding spaces.

Each amphibian or reptile appears in one of 12 **Herps** layers. Select **Holotypes** for 152 records or **Syntypes/Paratypes** for 22 syntypes and 1,822 paratypes. Select both to see all 1,996 types. Each card shows its own **Type status** and the preparation when supplied. You can add any preparation layers without counting a specimen twice. Compound preparations follow the primary material, so a turtle shell with fluid parts appears under **Shells & eggshells** unless it belongs to a type layer.

Try [holotype 3312](https://cmbirds.org/atlas/?layer=herps-types&record=3312&gbif=785967935), [syntype P1772](https://cmbirds.org/atlas/?layer=herps-syntypes-paratypes&record=P1772&gbif=786176907) and [paratype 3283](https://cmbirds.org/atlas/?layer=herps-syntypes-paratypes&record=3283&gbif=785967623).

<details>
<summary>Herps counts by layer</summary>

| Herps layer | Searchable | Mapped |
| --- | ---: | ---: |
| Alcohol specimens | 157,504 | 155,522 |
| Skeletons | 3,836 | 2,430 |
| Formalin specimens | 1,644 | 1,632 |
| Shells & eggshells | 1,237 | 1,224 |
| Partial skeletons | 935 | 847 |
| Cleared & stained | 303 | 297 |
| Skulls | 229 | 193 |
| Dried specimens & skins | 238 | 197 |
| Mounts & casts | 101 | 80 |
| Holotypes | 152 | 152 |
| Syntypes/Paratypes | 1,844 | 1,844 |
| Other / unspecified | 2,017 | 1,773 |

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
- **Ornis coordinate audit.** Museum Georeferencing maintains the Birds audit. The archived two-pass workbook lists the original and revised coordinates, evidence for each correction and records awaiting label review. Select a catalogue number to open its Atlas card, or use the map columns to compare positions in Google Maps satellite view. [Download the archived Excel audit](https://github.com/erl67/museum-atlas/raw/23f1f220976e0a016102007fd4e8c87f864054c4/reference/Ornis%20bird%20coordinate%20audit.xlsx)
- **Herps dataset.** Mariana Marques (2026). *CM Herps Collection*. Carnegie Museums. Occurrence dataset via GBIF, CC0 1.0. [Dataset DOI](https://doi.org/10.15468/lxe6h4)
- **Mammals dataset.** Hoeger E (2026). *Carnegie Museum of Natural History - Mammals*. Version 1.3. Carnegie Museums. CC0 1.0. [Dataset DOI](https://doi.org/10.15468/vqct69)
- **Paleontology.** Davis S (2024). [CM Vertebrate Paleontology Collection](https://doi.org/10.15468/hw4khc), version 4.5. Carnegie Museums, CC0 1.0.
- **Paleobotany.** Davis S (2024). [Carnegie Museum of Natural History - Paleobotany](https://doi.org/10.15468/g5tg8u), version 1.3. Carnegie Museums, [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). The Atlas groups records and adds estimated positions and search fields.
- **Mollusks.** Carnegie Museums (2026). [Carnegie Museum of Natural History - Mollusks](https://doi.org/10.15468/4rfubm), CC0 1.0.
- **Botany.** Carnegie Museums (2026). [Carnegie Museum of Natural History Herbarium](https://doi.org/10.15468/d51v1f), CC0 1.0.
- **GBIF mass download.** GBIF.org (12 December 2026) GBIF Occurrence Download <https://doi.org/10.15468/dl.bm2yek>
- **English bird names.** AviList Core Team. 2026. *AviList: The Global Avian Checklist, v2026*. [Checklist DOI](https://doi.org/10.2173/avilist.v2026) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- **English names in GBIF collections.** The atlas uses the vernacular name supplied with the occurrence when available. Its offline lookup draws on iNaturalist contributors and the Integrated Taxonomic Information System (ITIS). [iNaturalist taxonomy](https://www.inaturalist.org/taxa) · [ITIS](https://www.itis.gov/)
- **Map and locality data.** Natural Earth supplies the basemap and regional reference points. The US Census Bureau supplies county outlines and reference points. GeoNames supplies town labels and locality coordinates. [Natural Earth](https://www.naturalearthdata.com/) · [Census boundaries](https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html) · [US Census Gazetteer Files](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) · [GeoNames data (CC BY 4.0)](https://download.geonames.org/export/dump/readme.txt)

## Reading the map

The atlas opens with all Birds categories selected. Types, Taxidermy and Eggs appear first, followed by the other selected layers. Skins load last. Use the collection menus to choose which layers appear on the map and are included in searches.

### Collection links

Each link starts with all layers in that collection selected. The other collections start unchecked.

| Collection | Link |
| --- | --- |
| Birds | [/atlas/birds](https://cmbirds.org/atlas/birds) |
| Herps | [/atlas/herps](https://cmbirds.org/atlas/herps) |
| Mammals | [/atlas/mammals](https://cmbirds.org/atlas/mammals) |
| Mollusks | [/atlas/mollusks](https://cmbirds.org/atlas/mollusks) |
| Paleontology | [/atlas/paleo](https://cmbirds.org/atlas/paleo) |
| Paleobotany | [/atlas/paleobotany](https://cmbirds.org/atlas/paleobotany) |
| Botany | [/atlas/botany](https://cmbirds.org/atlas/botany) |

On the parent host, use `/birds/atlas/` before the same collection name.

To test with every collection and category selected, open [/atlas/all](https://cmbirds.org/atlas/all).

Selected GBIF groups load from the smallest download to the largest. Circle colors match each menu, with blue for Herps, orange for Mammals, brown for Paleontology, pink for Paleobotany, teal for Mollusks and green for Botany. A ring marks a group of visible records and shows their preparation colors. Every pair of Birds positions in a group is within 50 meters on the ground at any zoom. GBIF records group at exact coordinates and can share a marker with Birds at that marker’s position. Select the marker to choose a catalogue number. Its card and Google Maps link use the specimen’s own coordinates.

Cards show the museum’s scientific name, preparation, original locality, collector and collection date when available. Egg cards link to the egg slip reader. Taxidermy cards credit preparators and link to the mount’s Taxidermy catalogue entry. GBIF cards link to the **GBIF occurrence** and can show a differing identification, sex, life stage, remarks and coordinate uncertainty. Fossil cards distinguish geologic age from collection date. Mollusk cards can include water body, count and depth. Herbarium cards can include habitat and reproductive condition. Other references can include a collection database link, a supplied Wikipedia article or a Wikipedia search for the genus and species.

Birds, Herps and Vertebrate Paleontology cards show **Taxonomy Review** beside the ORNIS or GBIF link when a matching review exists. All Herps specimens have a review link, including unresolved identifications and specimens without a map position. A **Literature review** link opens the evidence for that specimen when available. Reviews open in a new tab, preserving the map and selection. [Refreshing the review links](docs/maintenance.md#refresh-specimen-review-links)

Look for **Approximate position** in the record panel to see how a marker was placed. For example, several mounts known only to come from the same country can share a point even if they were collected far apart. The **Map guide** includes keyboard controls for navigating the globe and opening records.

### Search the selected collections

Open a collection link to search only that collection, or use the collection menus to check the layers you want. You can mix layers from several collections. In the classic layout, select the magnifying glass beside the layer checkboxes to open the search field.

Enter **one term** and press **Enter** or **Search**. A phrase such as `Hooper Bay` counts as one term. Search ignores case and accents and covers the checked layers worldwide, including records without coordinates. Zooming in does not restrict a search. Change the checked layers to narrow or expand the results.

| What to search | How to search |
| --- | --- |
| Catalogue number | Enter the full identifier with its letters, spaces and leading zeros. `E1234` finds the egg. `1234` also finds numbers with those digits under other prefixes. A number can occur in more than one collection. |
| Collector or preparator | A surname such as `Carriker` matches anywhere in a credit. Preparator names are available in Birds and Herps. |
| Collecting place | Enter all or part of the original locality, county, state, province or country. Try `Bonda`, `Hooper Bay` or `California`. Some collections also supply islands, water bodies or continents. |
| Paleontology | Search interpreted localities, surrounding regions and alternate names. Try `Robinson Run` or `Farrell`. Paste a complete latitude, longitude pair from **Georeferencing** to find all records at that marker. The signs matter. |
| Common or scientific name | Use part of a common name, such as `barbet`, or a complete scientific name. If you remember only part of the scientific name, type `melod` and choose *Charadrius melodus* from the suggestions. |
| Family or genus | Type or choose a ranked entry such as `Family: Columbidae` or `Genus: Bubo`. This restricts the match to that rank. A bare name such as `Bubo` can also match a text field. |

**Choose a suggestion** to match that full entry. Suggestions appear after two characters. For example, typing `Hooper Bay` also matches longer localities containing those words. Checking the suggestion **Hooper Bay** matches that exact entry.

**Combine several choices** by checking an entry, typing another term and checking more entries. **Select all shown** checks the whole suggestion list. Press **Search** or **Filter** to find records matching **any** checked entry. For example, choose `Genus: Bubo` and `Genus: Strix` to see owls from either genus. A record matching several choices in a layer appears once. Use **Clear selections** to search the typed text alone. The arrow keys move through suggestions, **Space** toggles a choice and **Enter** submits.

#### Search by collection

The six GBIF collections include both the museum and GBIF identifications when they differ. Mammals, Mollusks, Paleontology, Paleobotany and Botany also support a complete order name such as `Rodentia` and a continent such as `North America` where supplied. Enter the name directly. Only `Family:` and `Genus:` take a rank prefix.

| Collection | Search examples and layer choices |
| --- | --- |
| **Birds** | Try the English name `coppersmith barbet`, the preparator `Stephen P. Rogers`, the island `Luzon` or the water body `Caribbean Sea`. Choose **Eggs** for `E1234`. |
| **Herps** | In **Alcohol specimens**, `157606` and `Herp157606` both find the [Toady Leaf Frog](https://www.gbif.org/occurrence/1143471717). Try the museum name *Phyllomedusa atelopoides* or the GBIF name *Callimedusa atelopoides*. Search `Family: Colubridae`, an island such as `Jamaica` or a water body such as `Caribbean Sea`. |
| **Mammals** | **Other / unspecified** includes all mammals. Try `Rodentia` for the order, `76609` for a Meadow Vole or `72` for an unmapped American Buffalo. Both `Genus: Spermophilus` and `Genus: Callospermophilus` include specimen `51013`. |
| **Mollusks** | Search a water body such as `Coosa River` or try `Family: Unionidae`. Search `150212` for a Slender Walker. In **Types**, compare `47379` (a country estimate for the Bahamas) with `62.26774` (no map position). |
| **Paleontology** | Search vertebrate fossils by geologic time or rock layer, for example `Orellan` or `Brule`. Island and island group names such as `Madagascar` and `British Isles` also work. |
| **Paleobotany** | Try `Genus: Neuropteris` for fossil plants in that genus, or search a geologic term such as `Pennsylvanian` or `Skidmore Coal`. |
| **Botany** | **Other / unspecified** includes most herbarium sheets. Try `CM498116` for an intermediate wood fern, `Genus: Dryopteris` for its genus or `Family: Dryopteridaceae` for the family. |

**Fossil searches.** Paleontology and Paleobotany both support the following fields. Type the recorded term alone, without the field name. The search looks for that text wherever it occurs in the searchable fields. It does not infer geologic ages from dates or convert between time scales.

| Geologic time | Example | Rock layer | Example |
| --- | --- | --- | --- |
| Era | `Cenozoic` or `Paleozoic` | Stratigraphic group | `Conemaugh` |
| Period | `Pennsylvanian` | Formation | `Brule` |
| Epoch | `Oligocene` | Member | `Francis Creek Shale` |
| Age | `Orellan` | Bed | `Skidmore Coal` |

Select both fossil collections and search `491` to compare the *Daphoenus* holotype with a *Neuropteris* specimen. The **collection date** on each card records when someone collected the specimen.

**Collection years.** The timeline starts closed. Select the clock beside Share to open it with all years and undated records included. Type either year, drag a handle, or drag the line between them to move the interval. Keyboard users can focus a handle and use the arrows for single years, Page Up or Page Down for decades, and Home or End for the limits. Both endpoints are inclusive. Use the clock or the × at the top right to close the timeline and clear the year restriction while keeping your search, layers and map view. Shared map links preserve the timeline's visibility and any selected dates.

Opening a single record highlights its collection year on the chart and axis without changing the filter. The highlight clears when you close the card, return to a list or select an undated record. If an unmapped result predates the first mapped year, the scale extends temporarily to show its year.

Each bar stacks mapped records by category using the colors from the map and layer controls. The bars reflect the selected layers and search, with years outside the interval dimmed. Point to a year to see its total and category counts. Click or tap to keep the list open, scroll through it and step between years. Focus the chart and use the arrow keys to explore by keyboard. Press Escape or tap elsewhere to dismiss the list. Inspecting a year leaves the filter unchanged.

Each layer entry contributes once, including the egg E841 in each of its two layers when both are on. Shared markers can represent several records. The chart reuses the annual counts for each layer and draws one SVG path per category with dated records. The mapped total previews the selection while dragging. Releasing a handle updates the map, search results (including records without coordinates) and layer counts.

The scale starts at the earliest mapped year in the selected layers and search, before the year filter. With only unmapped dates available, it uses the earliest of those. Type an earlier first year to extend the scale back as far as 1754. The right limit is the current year. An active interval stays available across search and layer changes even when it gives zero results.

Only the **Collection date** supplies the year, including for fossils. An explicit year such as 1897? or an interval within one year counts in that year. Missing years, two-digit years, spans across years, open-ended or circa dates and years outside 1754 through the current year count as undated. They remain visible on opening and drop out when you narrow the range unless you check **Include undated**. Cards retain the original date.

The Atlas reuses the unfiltered locations when you reset the clock. It keeps just one temporary map source for the selected years and releases it on reset. On coarse-pointer devices and devices reporting at most 4 GB of memory, maps with more than 16,000 locations reuse the marker data with a single source instead. Changes to layers or search discard the previous view. Opening a shared link that starts filtered requires a full redraw the first time you clear the dates.

**Other filters.** Use the collection menus for preparation and **Types**. The Birds Types layer follows the reviewed list. Herps has separate **Holotypes** and **Syntypes/Paratypes** checkboxes. The five remaining collections include only holotypes in **Types**. Sex, depth, habitat, reproductive condition, remarks and other catalogue numbers can appear on cards but have no dedicated search fields.

#### Read and clear results

The footer shows all matches and, when some have no coordinates, how many are mapped. Use **Clear search** in the results or search controls, or **×** beside the term in the footer, to restore all records in the checked layers.

A single match opens its record card directly and zooms to its marker when it has a map location. For multiple matches, the side panel lists the collection, catalogue number and scientific name of each match. A result marked **No map location** opens its card and softens the map while keeping your current view. You can still share the record and follow its catalogue links. When you choose a mapped record from a results list in the floating layout, the globe keeps your current zoom. The classic layout frames the available markers when you submit a search and pans to a selected marker if needed. On a mapped record, the crosshair button centers and zooms in on its marker.

Close a card with ×, Escape or a click on empty map space to return to its search results or shared location. Both lists stay open as you explore the map. Use × or Escape to leave a shared location and return to the full search results if a search is active. The results stay visible until you clear the search, even with one match or none.

Direct record links select the record’s layer and open its card. If it has a location, the map shows its marker. Select the × beside the catalogue number in the footer to show all records in the checked layers.

Checking a preparation loads its records and search indexes once. Large results lists and shared localities display 250 records at a time.

## How the map is drawn

**MapLibre GL JS** is the open-source software that draws the globe in the browser. It handles panning and zooming and draws the geographic layers and catalogue markers in the order set by the atlas. The site bundles version 5.12.0 from the MapLibre contributors. [MapLibre GL JS release](https://github.com/maplibre/maplibre-gl-js/releases/tag/v5.12.0) · [License and third-party notices](site/vendor/MapLibre-LICENSE.txt)

**Natural Earth** supplies the public-domain geographic data underneath the records. The atlas combines several map scales so a coastline reads clearly across an ocean and a small island remains visible when you zoom in. The bundled vector data comes from Natural Earth v5.1.2. [Natural Earth data](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson) · [Natural Earth terms of use](https://www.naturalearthdata.com/about/terms-of-use/)

| Geographic layer | What it contributes |
| --- | --- |
| World geography | At the widest view, Natural Earth’s 1:110 million data draws land, coastlines, international boundaries, major rivers and lakes. The atlas adds a latitude–longitude grid and places the overview labels for continents, oceans and seas. |
| Regional boundaries | The 1:10 million data adds international borders and internal divisions worldwide. Closer views of the US show county lines and names from the 2024 Census cartographic boundaries. |
| Cities and towns | The atlas combines Natural Earth with [GeoNames](https://www.geonames.org/) to label 64,855 places. Larger towns get priority. Zoom in or narrow the specimen selection to see names in crowded areas. |
| Land and water | Regional views add more detailed shores, islands, reefs, lakes, reservoirs and rivers. North America, Europe and Australia have extra waterways. Labels identify features including peaks, mountain ranges, valleys, plateaus and selected wetlands. |
| Local landmarks | Closer views show major roads in tan, major railroads in gray dashes and selected US National Park Service sites. Routes are approximate and may differ from those in use when a specimen was collected. |
| Shaded relief | Natural Earth’s 1:10 million *Shaded Relief Basic* shows mountain ridges and other regional landforms. The shading fades out as you zoom beyond the source resolution. |

The atlas draws collection markers above these layers using positions from the catalogue snapshot. The globe starts with the overview and visible relief tiles. Zooming in loads nearby vector tiles, which the browser can reuse on return visits. The entire map, including the DM Sans and Spectral fonts, is served with the site. [Basemap datasets and preparation](site/basemap/SOURCES.txt) · [Software and font credits](site/vendor/SOURCES.txt)

## How records get their coordinates

**Birds.** ORNIS entries matching reviewed Eggs, Types or Taxidermy positions retain those coordinates and their approximation labels. Other entries use valid catalogue coordinates first. An Eggs audit position can be reused when the full catalogue number identifies one audit entry and the locality details and original coordinates still match. [Location notebook](https://github.com/erl67/museum-collection-analysis/blob/main/Egg_collection_location_heatmap.ipynb) · [Companion audit](https://github.com/erl67/museum-collection-analysis/blob/main/Egg_collection_location_audit.csv)

**Herps.** The importer uses valid GBIF decimal coordinates and skips coordinates flagged for geospatial issues. When GBIF gives a rounded position, the importer can recover more precise museum coordinates from the archive’s `verbatim.txt` if both axes agree, the datum is compatible and the record has no withholding or generalization notice. The card identifies those coordinates and shows the reported uncertainty when available.

**Mammals.** Of 30,107 coordinate pairs, 30,059 passed validation. The importer excluded 48 pairs flagged by GBIF. It found 88,961 offline estimates. A card specifies the geographic level and reference, including when a town represents a nearby site and the described offset has not been applied. The archive supplies no coordinate uncertainties for Mammals.

**Fossils.** The [Precise Atlas](docs/maintenance.md#paleontology-location-editions) uses reviewed Paleontology locations. **Georeferencing** opens by default and shows the position, evidence and source links. The original locality stays in the catalogue description. A marker can represent anything from an excavation to a whole region. Where available, the uncertainty radius describes the area around the estimated centre. Confidence rates the evidence for identifying the place. A disputed marker is a possible interpretation. Most Paleobotany estimates use a county or town.

**Mollusks.** The catalogue has 71,974 source positions and 103,072 estimates. The museum uses the GBIF `dataGeneralizations` field for notes such as “shiny, dull” and “shells paired.” Atlas shows [reviewed terms](reference/mollusk-notes.json) as **Specimen note** and uses the usual geographic checks. Both country names are searchable when the catalogue wording differs from the name for the GBIF country code. All 387 records with explicit redactions in this export remain off the map. [Review of the December export](docs/maintenance.md#review-mollusk-specimen-notes)

**Botany.** The catalogue has 333,763 source positions and 202,894 estimates. As with other GBIF collections, the importer leaves withheld sites without a published point off the map. Reported uncertainty stays with its source coordinates.

**Locality estimates.** For all collections, the importer checks the most specific place it can resolve, from a named locality to a county, state or province, or country. Herps references also cover named islands and bays. When other specimens supply a locality estimate, every contributing point must lie within 50 km of their median position. A country-level marker can represent many different collecting sites. Records that cannot be placed remain searchable. [Geographic sources, licenses and reference files](reference/README.md)

## Importing ORNIS and GBIF records

The release combines the ORNIS catalogue with GBIF exports. Set the input paths in the [production configuration](atlas.config.json).

| Input | Configuration | What the importer reads |
| --- | --- | --- |
| Standardized ORNIS bird export | `ornis.file` | One Windows-1252 CSV supplies all nine bird layers. The importer checks the expected headers, reads `catalogNumber` as text and uses the catalogue series (`CatalogNumberText`) and `preparations` to group specimens. |
| Reviewed bird catalogues and names | `layers.eggs`, `layers.types`, `layers.taxidermy`, `avilist` | The Eggs table and location audit, `CM_Types.csv` and the Taxidermy table match ORNIS entries by full catalogue number. The reviewed Types list determines the bird Types layer. The AviList checklist supplies English names. |
| GBIF Darwin Core Archive for Herps | `layers.herps.file` | Point this at the extracted, tab-separated `occurrence.txt`. The importer uses `catalogNumber` for the specimen and `gbifID` for its occurrence link. Keep `verbatim.txt` beside it for identity, type status and coordinate checks. |
| Mammals subset of the GBIF archive | `layers.mammals.file`, `layers.mammals.verbatim` | The UTF-8 `CM_Mammals.csv` and matching `verbatim.txt` supply GBIF determinations, museum name components, dates and original locality text. [Mammals import](docs/maintenance.md#import-the-cm-mammals-collection) |
| Four additional GBIF subsets | `layers.<collection>.file` and `.verbatim` | Match each configured CSV with the same archive’s `verbatim.txt`. [Fossil, mollusk and herbarium imports](docs/maintenance.md#import-paleontology-paleobotany-mollusks-and-botany) |

The importers preserve prefixes and leading zeros. They report missing or duplicate identifiers for review. Each release packages the records and search indexes by preparation, so visitors can explore any collection from the static site. [Standardized ORNIS import](docs/maintenance.md#import-the-cm-bird-collection) · [GBIF import](docs/maintenance.md#import-the-cm-herps-collection) · [Supplementary spreadsheet settings](docs/maintenance.md#map-spreadsheet-columns)

### Package catalogue updates

Run the appropriate command from the repository folder with Python 3.11 or later. A single-collection refresh reuses all other collections packaged in `dist/`.

| To refresh | Command |
| --- | --- |
| All configured collections | `py atlas.py import --config atlas.config.json` |
| Birds from ORNIS and the reviewed bird tables | `py atlas.py import --only-birds` |
| Herps from the GBIF download | `py atlas.py import --only-herps` |
| Mammals from the GBIF download | `py atlas.py import --only-mammals` |
| Paleontology | `py atlas.py import --only-paleontology` |
| Paleobotany | `py atlas.py import --only-paleobotany` |
| Mollusks | `py atlas.py import --only-mollusks` |
| Botany | `py atlas.py import --only-botany` |

Add `--review-only` to inspect the candidate before packaging it. The import prints the paths to `summary.json` and `report.csv`. Use `py atlas.py update-records <path-to-records.json>` to install a reviewed snapshot. [Catalogue update and release instructions](docs/maintenance.md#update-the-catalogue)

Run `py atlas.py build` when changes to the interface, map or cache configuration are ready. It uses the catalogue already in `dist/`, so it works without access to the source spreadsheets. The website publisher uses the [Precise release](docs/maintenance.md#paleontology-location-editions) in `.local/atlas-precise/`.

Keep the current catalogue and its chunks in place before building. A successful build retains only the active release, including the geographic groups selected by the tile index. The website publisher gives ordinary superseded assets seven days for visitors with open maps. It retires verified, superseded precise Paleontology files immediately. [Local cleanup, recovery and publishing commands](docs/maintenance.md#keep-one-local-release)

## Preview locally

Run `py atlas.py preview` and open the address it prints. The preview uses the local Precise release. If this is a fresh checkout, [restore the reviewed locations](docs/maintenance.md#paleontology-location-editions) first. On macOS or Linux, use `python3` in place of `py`.

The preview opens with the search field and collection controls over the map. Add `?layout=classic` to see the original header. On a link that already includes a layer or record, append `&layout=classic`.

## Development checks

The production Atlas shares aggregate GoatCounter statistics with the Birds website. Local previews and development builds exclude analytics. See [Analytics and privacy](ANALYTICS.md) for the event definitions, opt-out and offline checks.

The repository includes a small fictional catalogue for testing shared positions, missing fields, duplicate identifiers and optional links and images. It builds separately from production. Python tests check the importer, and Playwright checks the map on desktop and phone layouts, including selection, layer controls and locally served geography. [Development fixtures](fixtures/README.md) · [Maintainer guide and test commands](docs/maintenance.md)

## Licensing & Attribution

Original content is licensed under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).
The [software terms](LICENSE) allow noncommercial use, modification and sharing of the code.
Credit the project by name and link to the source where practicable.
Collection materials and third-party works retain their own terms.
See [Data sources and citations](#data-sources-and-citations) and the Map guide for dataset licenses and DOIs.
