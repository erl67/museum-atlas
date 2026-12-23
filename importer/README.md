# How a GBIF collection gets onto the Museum Atlas map

The importer is the program that turns a museum’s records from the Global Biodiversity Information Facility (GBIF) into searchable catalogue cards and map markers. These 36 steps follow a new collection from the first look at the download to a website ready for publication.

## Phase 1 – Understand the data

1. **Explore the existing map.** See how visitors choose a collection, find a specimen and open its catalogue card.
2. **Inspect the GBIF download.** Confirm which museum and collection it covers, count the records and see which files came with it.
3. **Read the columns.** Look at examples from across the collection to see what each column contains, how often it’s filled in and where the wording varies.
4. **Compare GBIF’s version with the museum’s original records.** Match the two versions of each record and look for changes to names, dates and places.
5. **Check for problems.** Flag missing or repeated catalogue numbers, unusual spellings and conflicting details. Keep every numbered GBIF occurrence under its own GBIF ID, including repeated numbers. Preserve letters and leading zeros in catalogue numbers.

## Phase 2 – Organize the records

6. **Choose useful groups.** Decide how visitors will browse the collection. For Mollusks, that includes dry specimens, specimens in alcohol and microscope slides.
7. **Decipher museum shorthand.** In the Mollusks file, `d` means dry, `a` means alcohol and `a d` means both. Leave unclear codes unspecified.
8. **Make scientific names searchable.** Keep the museum’s identification on the card. When GBIF uses a different name, let visitors search for either one.
9. **Find common names.** Use the English name supplied with the record when available, then check other species lists for missing names.
10. **Choose what belongs on the card.** Show details that matter for that collection, such as the age of a fossil or the depth at which someone collected a mollusk.

## Phase 3 – Work out where each specimen belongs

11. **Check the coordinates.** Look for missing or impossible values and set aside coordinates that GBIF has flagged as unreliable.
12. **Look for lost precision.** If GBIF rounded a location, check whether the museum supplied a more precise position that agrees with it and can be shared.
13. **Use the written location when coordinates are missing.** Compare the place description with maps, lists of place names and other specimens collected at the same site.
14. **Explain what each marker represents.** Distinguish supplied coordinates from estimates. If the only reliable information is a county, label the marker as a county estimate.
15. **Keep records searchable even without a marker.** Visitors can still find, read and share a specimen card when there isn’t enough information to place it.
16. **Respect withheld locations.** Check both versions of the record before using any location details. Never try to reconstruct a site the museum has deliberately hidden.

## Phase 4 – Add the collection to the website

17. **Teach the importer the collection’s rules.** Write instructions that apply the decisions above to every record and flag exceptions for review.
18. **Add the collection menu.** Give the collection a button, an icon, colors and controls for turning groups on and off.
19. **Build the specimen cards.** Arrange the name, catalogue number, collector, date, original location and collection-specific details so visitors can read them easily.
20. **Connect the collection to search.** Make it possible to find specimens by number, name, collector or place. Add useful searches such as a river name for mollusks or a rock layer for fossils.
21. **Draw the markers.** Group GBIF records that share coordinates so visitors can select one marker and choose among the specimens there.
22. **Add links to other resources.** Connect each card to its GBIF record and, where appropriate, Google Maps and further reading.
23. **Make links shareable.** Let visitors share an individual specimen or a map view with their chosen collections, search and zoom level.

## Phase 5 – Keep the map fast

24. **Shrink the files.** Store repeated text once where possible and compress the finished files for download.
25. **Split large collections into smaller files.** Let the website load the groups a visitor selects without downloading every collection first.
26. **Build a search index.** Like the index in a book, it tells the website where to find a name or term without reading every record again.
27. **Keep the map responsive.** Draw large numbers of markers in batches so visitors can still move around, zoom in and select a specimen.

## Phase 6 – Check the results and prepare for publication

28. **Account for every record.** Compare the original count with the number mapped, the number searchable without a marker and the number excluded. Record why any were excluded.
29. **Check important specimens individually.** Compare the catalogue numbers in the **Types** group with the source list of holotypes. A holotype is the single specimen a scientist designates as the reference for a new species’ name.
30. **Spot-check finished cards.** Pick examples from different groups and compare their names, dates, locations and other details with the original records.
31. **Try the website as a visitor.** Search, change filters, open markers, follow links and reopen a shared map view.
32. **Test on desktop and mobile.** Check that menus, cards and map controls are easy to read and use on both large and small screens.
33. **Recheck the other collections.** For example, make sure two specimens from different collections can share a catalogue number and still open the correct cards.
34. **Investigate surprises and repeat the checks.** Trace a problem back to the source record, adjust the rule if needed and see which other specimens the change affects.
35. **Document the work and credit the sources.** Record the download date, museum, licence, decisions and known limitations so someone else can understand the results.
36. **Prepare the website for publication.** Package the map, catalogue cards and search files together. Preview the finished site locally so it’s ready to upload once approved.

## A real example from the Mollusks collection

These historical counts predate restoration of 24 rows with shared numbers. The [current totals](../README.md#whats-on-the-map) include them.

Only **about 40%** of the 180,540 searchable Mollusks records had usable coordinates. The written collection locations made it possible to put many more specimens on the map. The first import reached **about 95%** coverage. A review of the museum’s notes brought that to **about 97%**.

| Mollusks records | First import | After review |
| --- | ---: | ---: |
| Mapped using supplied coordinates | 71,974 | 71,974 |
| Mapped using an estimated location | 100,170 | 103,072 |
| Searchable without a map marker | 8,396 | 5,494 |
| **Total searchable** | **180,540** | **180,540** |

What changed? One column in the download can warn that a location was deliberately made less precise. The museum also used that column for specimen notes such as “shells paired.” After a review identified those notes, the importer could use the written locations to estimate positions for **2,902 more records**. All 387 records with explicitly withheld information stayed off the map.

To see the difference, select **Mollusks → Types** and search for **47379**. The museum’s original location reads “Great Isaac Cay (off),” but the marker represents the Bahamas as a whole. Search for **62.26774** to see a card with no map position at all.

## Why the next update is easier

The importer applies the same rules to thousands of records in one pass. The work that takes judgment is deciding what the museum’s wording means, checking the results and investigating exceptions. A correction to one rule can improve thousands of cards at once.

Each new collection can reuse the Atlas’s existing search, map and card features. When the museum publishes a newer file for a familiar collection, the same rules can run again. The review can then focus on what changed, which records need attention and whether the totals still add up.

For more detail, see [how the Atlas assigns locations](../README.md#how-records-get-their-coordinates), the [Mollusks review for the 12 December 2026 download](../docs/maintenance.md#review-mollusk-specimen-notes) and the [technical guide to adding a GBIF collection](../docs/maintenance.md#adding-a-gbif-collection).
