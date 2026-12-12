# Development fixtures

These fictional catalogue rows make it possible to try the importer and map without access to the collection spreadsheets. Run these commands from the repository folder.

```powershell
py atlas.py import --config fixtures/atlas.config.json
py atlas.py preview --demo --port 8766
```

Open the [development preview](http://127.0.0.1:8766/birds/atlas/) and look for **Development fixtures** in the header. Select the shared marker at Pittsburgh to see how Eggs and Types can use the same catalogue number. Toggle either layer to see how the marker and record choices change.

The Herps fixture uses the same tab-separated occurrence headings as a GBIF import. In **Herps**, select **Shells & eggshells** and search for `00123` to see a turtle shell catalogued with fluid parts. Select **Types** for the holotype `P007`, whose card retains its alcohol preparation. Under **Dried specimens & skins**, `00456` opens a searchable card marked **No map location**. [Fictional Herps occurrences](herps.tsv)

The [Mammals CSV](mammals.csv) and [verbatim rows](mammals-verbatim.tsv) use different row orders. Select Mammals and Herps together to compare `00123` at one shared location. In Mammals, `00-A.7` is a holotype with a compound preparation and a rejected point. Its estimated location omits the rejected point’s uncertainty. `M-09/2` is an unmapped syntype with an uncertain museum name.

Four more fictional CSVs share [one verbatim table](collections.tsv). Try `00123` in [Paleontology](paleontology.csv) for dental notation and a regional fossil age, in [Paleobotany](paleobotany.csv) for the informal identification “fern sp.” and in [Mollusks](mollusks.csv) for mixed material and a depth interval. The Mollusks point coincides with [Botany](botany.csv) `CM00123`. The two collections also include unmapped cards. The Mollusks verbatim locality for `M.007/1` must stay private.

The examples also cover approximate positions, optional links and images, and missing fields. The import report includes a duplicate identifier and locations that cannot be mapped. The Fluids rows exercise the importer only. Development imports package their own snapshot in `.local/demo-site/`. Use `py atlas.py build --demo` when you want to test changes in `site/`. See the [maintainer guide](../docs/maintenance.md#check-a-change) for automated checks.
