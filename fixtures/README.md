# Development fixtures

These fictional catalogue rows make it possible to try the importer and map without access to the collection spreadsheets. Run these commands from the repository folder.

```powershell
py atlas.py import --config fixtures/atlas.config.json
py atlas.py preview --demo --port 8766
```

Open the [development preview](http://127.0.0.1:8766/birds/atlas/) and look for **Development fixtures** in the header. Select the shared marker at Pittsburgh to see how Eggs and Types can use the same catalogue number. Toggle either layer to see how the marker and record choices change.

The examples also cover approximate positions, optional links and images, and missing fields. The import report includes a duplicate identifier and locations that cannot be mapped. The Fluids rows exercise the importer only. Development imports package their own snapshot in `.local/demo-site/`. Use `py atlas.py build --demo` when you want to test changes in `site/`. See the [maintainer guide](../docs/maintenance.md#check-a-change) for automated checks.
