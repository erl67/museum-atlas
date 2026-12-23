# Fossil notes and sources

On a fossil card, select **Fossil notes and sources** below the catalogue number. Expand a topic or **Sources and further reading**. A paper can discuss the same fossil under an earlier number or a different name. The catalogue fields above the notes retain the museum identification, type status, preparation, locality and Atlas position.

## Coverage of the December 2026 Atlas

| Collection | Cards in Types | Additional cards | Total |
| --- | ---: | ---: | ---: |
| [Paleontology](paleontology.json) | 491 | 522 | 1,013 |
| [Paleobotany](paleobotany.json) | 25 | 72 | 97 |
| Total | 516 | 594 | 1,110 |

The additional records are a selection with published descriptions, identifiable illustrations, comparative material or a documented connection to a museum mount. Their groups still follow the export. The 16 Paleobotany entries marked `holotype?` each have a note explaining the uncertainty and remain outside Types.

- **CM 84 and 94** contributed different parts of the Diplodocus mount. Compare the [history of the reconstruction](https://doi.org/10.2992/007.091.0104) with the material listed on each card.
- **CM 9380** appears under AMNH 973 in [Osborn’s 1905 description](https://www.miketaylor.org.uk/dino/out-of-copyright/Osborn1905-tyrannosaurus.pdf). The notes connect the museum numbers and point to a skeletal diagram.
- **CM 96523** remains under Anzu wyliei in the limb group. The [2024 description of Eoneophron infernalis](https://doi.org/10.1371/journal.pone.0294901) gives a later interpretation.
- **Paleobotany 1677** illustrates how the interpretation of a fossil can change. A [2018 study](https://doi.org/10.1017/jpa.2018.14) examined the structure once described as an alga.

## Reading the evidence

**Original description** identifies a publication connected to the specimen or its documented earlier number. **Naming paper** indicates a bibliographic match based on the Paleobiology Database type number, name, authorship and year with a DOI. An indexed match does not imply that the printed type designation was independently checked. A **species reference** or **taxonomic reference** can support the name alone. Where identifiers disagree, the note states the discrepancy. Fourteen cards explicitly flag unresolved links between the catalogue and a published or indexed type number.

Catalogue scans point to entries for 495 records in [McIntosh’s 1981 Carnegie dinosaur catalogue](https://doi.org/10.5962/p.228597). These include casts and records in Types. The printed page number and the scan image number can differ. Historical identifications are preserved in context. Plant notes link to the [Jennings plates](https://doi.org/10.5962/p.234836) for comparison when the caption gives no individual catalogue number.

Anatomical explanations interpret the preparation field. Counts and comparisons between CM numbers use this [GBIF download](https://doi.org/10.15468/dl.bm2yek) as packaged in the Atlas. References about a formation, diet or related group supply context. They cannot establish an individual animal’s diet or a more precise collecting location. Taxonomy and ecological comparisons are adapted from [Paleobiology Database contributors](https://paleobiodb.org/data1.2/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The cards link back to the relevant taxon and the [bibliography](publications.json) credits the studies. See [collection credits and licenses](../../README.md) for the GBIF data, including Paleobotany’s noncommercial license.

## Paleontology 1159

[GBIF 1271968507](https://www.gbif.org/occurrence/1271968507) lists a partial left jaw with the third and fourth lower molars and tooth sockets as **1159**. The same number occurs on an unrelated [mammal record](https://www.gbif.org/occurrence/1271929670). The Atlas displays the *Armintodelphys blacki* holotype at **Paleontology → Types → 1159**. Searching Paleontology for 1159 also finds the Montana mammal. Searching for 41159 finds only the holotype. GBIF gives K-5 in Wyoming without coordinates, so the map labels the point as a state approximation.

[Krishtalka and Stucky (1983), pp. 221–223, figure 5B](https://doi.org/10.5962/p.215199) identify the type as **CM 41159**. Its preserved side, tooth positions and name agree with the holotype entry in GBIF. The authors named the species for Craig C. Black and illustrated the jaw beside the right lower molars of Armintodelphys dawsoni, CM 55569, in figure 5A. The exported occurrence identifier `urn:catalog:CM:VP:41159` agrees with the paper. The card explains both numbers and keeps the catalogue number `1159`.

## Maintaining the notes

The two collection files are keyed by GBIF occurrence ID. Each note has the exact catalogue `number`, `name` and `group` used for matching, plain-text `sections` and a `sources` object mapping publication keys to their relevance. Optional `taxon` and `wiki` fields link to a Paleobiology Database record and a Wikipedia article. Add a citation and HTTPS URL once in [publications.json](publications.json). A source can be reused with a different label on another card.

Keep directions for finding a specimen in **Sources and further reading**. Use the linked citation for the page number and add any specimen-specific details, such as a figure or field number, to its label. Reserve topic sections for information beyond the citation.

The production build packages the notes separately in the versioned site directory. Each collection loads its own supplement on demand. A missing supplement or a mismatch leaves the ordinary card available. Existing embedded sections, such as those for Fedexia, retain priority. The notes do not feed search, positioning, preparation groups or counts.

Run these checks from the repository root after editing. The GBIF comparison uses the original CSVs in the configured archive. The browser checks require the demo build and Playwright.

```powershell
py atlas.py build
py atlas.py build --demo
py -m unittest discover -s tests -p test_fossils.py
py tests/verify_gbif.py paleontology paleobotany
node tests/browser.cjs collections
```
