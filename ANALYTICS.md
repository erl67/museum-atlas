# Collection Atlas analytics

Use the [shared GoatCounter dashboard](https://cmbirds.goatcounter.com/) to compare
visits, use of the map and search, specimen views and referrals to collection
resources. **Use event totals for actions.** A single search can open a specimen,
and a specimen view has a category breakdown. Adding those totals would count
the same interaction more than once. Counts cannot establish how many people
did research or whether they read, saved or cited a record.

## Ownership and delivery

[site/index.html](site/index.html) names the website's
`../assets/analytics.js?v=4` in the `atlas-analytics` meta element.
[site/app.js](site/app.js) loads that same-origin script asynchronously,
relative to the document, outside the versioned Atlas package. It reuses an
installed `window.CMBirdsAnalytics` and leaves an existing tracker alone.
The map, catalogue and controls never await analytics. There is no second
GoatCounter loader or custom transport. [atlas.py](atlas.py) omits the
analytics reference from demo builds.

The website owns [the shared module](https://cmbirds.org/assets/analytics.js)
and the common policy in its ANALYTICS.md.
In a local checkout these are `dist/assets/analytics.js` and `ANALYTICS.md`
in the website checkout. The module provides `window.CMBirdsAnalytics.page(path, title)`
and `window.CMBirdsAnalytics.event(name, title)`. It sends the initial page
itself. Atlas calls only `event`, with fixed names. The module ignores caller
titles, uses its own reviewed labels and drops unknown names. Its delegated
links and summaries use `data-analytics`. Do not add another click handler
for the same event.

### Visits

| Production entry | Canonical page | Title |
| --- | --- | --- |
| `https://cmbirds.org/atlas/` | `/birds/atlas/` | Collection Atlas |
| Either address with `layout=classic` | `/birds/atlas/classic/` | Atlas Classic |

Both `www` aliases are eligible. HTTPS on the default port is required.
Index files and the `birds`, `herps`, `mammals`, `mollusks`, `paleo`,
`paleontology`, `paleobotany`, `botany` and `all` routes share the same
labels. A new visible document requests one pageview with normal session
counting, including direct record links and ordinary reloads. Selecting or
closing records, queries, filters, map activity and history changes generate
no pageviews. A restored browser cache entry reuses its document.

The shared module counts each initial pageview once toward `domain-cmbirds`
or `domain-secondary`, including the corresponding `www` alias. These are
sitewide page-load totals shared with all other readers. Atlas and Classic
keep the same page and interaction labels on both domains. Internal map
restores skip the domain event along with the initial pageview.

When the Atlas itself reloads to restore a changed map fragment it sets a
one-use `atlasMapReload` flag on that history entry, preserving the previous
state. The next loader restores that state and marks the shared script with
`data-atlas-resume`. Readiness and engagement still belong to each
document. The flag contains no analytics identifier or map data.

All events have `event: true` and `no_session: true`. Repeated actions count
again. The following tables define the 109 Atlas events and the inherited
website links.

## Application, navigation and sharing

| Event | Trigger |
| --- | --- |
| `atlas-ready` | Once after the map, catalogue selection, initial state and sharing controls are usable. A rejected startup does not count. A recoverable layer failure can still leave a usable map. |
| `atlas-engaged` | Once after 60 cumulative seconds with a visible, focused document, starting when the shared module is available. Blur, hiding and page departure pause the timer. There is one timeout for the remaining time and no heartbeat. |
| `atlas-help-open` | Open the Map guide dialog. |
| `atlas-share-link-copy` | The clipboard accepts a shared map link. |
| `atlas-specimen-link-copy` | The clipboard accepts a record link. A manual copy prompt after clipboard failure does not count for either link. |

The website's existing `navigation-birds`, `contact-click`, `github-link-click`
and `licensing-open` events cover the project directory, email, source and
privacy links where present. Directory entries into the Atlas use the
website's `navigation-atlas` and `navigation-atlas-classic` events.

## Specimens and related resources

| Event | Trigger |
| --- | --- |
| `atlas-random` | Open a random record with the globe beside the title. Disabled during loading, with an applied filter or without eligible records. |
| `atlas-specimen-open` | A distinct card is presented from a random selection, result, single marker, shared-location row, single final match, active result count or resolved direct/shared link. Includes unmapped specimens. |
| `atlas-specimen-close` | Explicitly dismiss a presented card with its close control, Escape, an empty-map click, or a return to the location or results list. Replacing a card or clearing a filter does not count as closing it. |
| `atlas-specimen-details-expand` | Activate a closed record section, including fossil notes and sources. Collapsing it, the guide's examples and automatic images are excluded. |
| `atlas-egg-slip-open`, `atlas-taxidermy-open`, `atlas-ornis-open` | Activate the respective link on a specimen card. Each takes precedence over the website's general navigation event. |
| `atlas-specimen-external-record-open` | Activate a GBIF occurrence or supplied collection database link. |
| `atlas-specimen-reference-open` | Activate a specimen publication, taxonomy or literature review, locality reference, research source or Paleobiology Database credit. |
| `atlas-wikipedia-open` | Activate a card's Wikipedia article or search. |

Birds, Herps and Paleontology review links use the shared listener's `data-analytics` attribute. A click counts once under the existing research reference event. The adjacent GBIF and ORNIS links retain their own events. Looking up a review or displaying its link generates no event. Only the destination receives the specimen query.

The layer and record object identify the open card **in memory only**. This distinguishes same-layer specimens sharing a number. No catalogue, occurrence or GBIF ID is sent to analytics.
A redraw or a second selection of the displayed record cannot increment the
total. Returning from a list or reopening a closed card can. The same number
in two layers can represent different specimens. Only the final visible card
counts on restoration. Partial automatic search matches, location lists,
hover, prefetched chunks and generated markers never count as views.
Twenty distinct openings request twenty `atlas-specimen-open` events.

Each opening also requests **one breakdown** for its preparation in Birds
or its entire collection elsewhere. A Herps type, for example, contributes
to Herps. Types in the Birds breakdown refer specifically to Birds.

- Birds in the order Eggs, Skins, Skeletons, Fluids, Types, Taxidermy, Nests, Flatskins and Misc / Other use
  `atlas-egg-specimen-open`, `atlas-skin-specimen-open`, `atlas-skeleton-specimen-open`, `atlas-fluid-specimen-open`, `atlas-type-specimen-open`, `atlas-taxidermy-specimen-open`, `atlas-nest-specimen-open`, `atlas-flatskin-specimen-open`, `atlas-misc-specimen-open`.
- The other collections use `atlas-herps-specimen-open`, `atlas-mammals-specimen-open`, `atlas-paleontology-specimen-open`, `atlas-paleobotany-specimen-open`, `atlas-mollusks-specimen-open`, `atlas-botany-specimen-open`.

## Search and filters

[site/search.js](site/search.js) uses the existing identifier, rank and
scientific-name indexes. Typing only refreshes suggestions. Submitting via
Enter, Search or Filter runs the query. Checked choices replace typed text.
A pending submission completes after the active loads settle. Replacing or
clearing it, or a failed load during completion, discards the pending count.
Result redraws and URL restoration do not submit searches.

| Event | Trigger |
| --- | --- |
| `atlas-search` | A nonblank submission completes, including an intentional repeat or a checked selection. |
| `atlas-search-catalogue` | The submitted text matches an indexed identifier or the catalogue-number pattern used by the search engine. With Paleontology enabled, an archaeological site number counts as geographic text unless it matches a catalogue identifier. |
| `atlas-search-genus` | A genus-qualified query or a detected exact genus. |
| `atlas-search-species` | An exact scientific index match with two or three name components, excluding common uncertainty qualifiers. |
| `atlas-search-taxonomy` | Family-qualified or exact family searches, other exact taxonomic terms or a mix of recognized taxonomic categories. |
| `atlas-search-no-results` | A completed search across at least one enabled layer has zero matches, including unmapped rows in the check. |
| `atlas-filter-family`, `atlas-filter-genus`, `atlas-filter-species` | Apply a changed nonempty set of checked suggestions for that rank. Reordering or resubmitting the same choices adds no filter event. |
| `atlas-filter-reset` | Clear an applied search or record filter, including by submitting an empty form. Clearing only draft choices is excluded. |
| `atlas-filter-category` | One effective checkbox or bulk layer change after loading settles, in either direction. |
| `atlas-timeline-open` | Open the collection timeline with the clock. Restoring an open timeline from a shared link sends no event. |
| `atlas-timeline-range-change` | Apply a different start or end year by dragging a handle or the interval, selecting a year on the track, using the keyboard or editing a year field. One drag counts on release, even when both endpoints move. |

The four search categories are mutually exclusive subsets of `atlas-search`.
They describe recognized queries, not inferred intent. Ambiguous or general
text can contribute only to the total and applicable zero-result count.
Common names, collectors, geography and other text share an index.
No second record scan is made for classification.

## Layer registry

A successful individual activation also records its specific layer. Using
**Select all** records one collection activation in place of multiple layer activations.
Turning layers off only contributes to `atlas-filter-category`. A bulk action
with some successful changes can still count if another layer fails. No-op
selections, reversals during loading, failed individual activations, hover,
startup defaults, route layers and restored state are excluded.

| Collection | Select all | Individual checkbox turned on |
| --- | --- | --- |
| Birds | `atlas-collection-birds` | `atlas-layer-eggs`, `atlas-layer-skins`, `atlas-layer-taxidermy`, `atlas-layer-types`, `atlas-layer-skeletons`, `atlas-layer-fluids`, `atlas-layer-flatskins`, `atlas-layer-nests`, `atlas-layer-misc` |
| Herps | `atlas-collection-herps` | `atlas-layer-herps-alcohol`, `atlas-layer-herps-skeleton`, `atlas-layer-herps-formalin`, `atlas-layer-herps-shell`, `atlas-layer-herps-partial`, `atlas-layer-herps-cleared`, `atlas-layer-herps-skull`, `atlas-layer-herps-dry`, `atlas-layer-herps-mount`, `atlas-layer-herps-other`, `atlas-layer-herps-types`, `atlas-layer-herps-syntypes-paratypes` |
| Mammals | `atlas-collection-mammals` | `atlas-layer-mammals-other`, `atlas-layer-mammals-types` |
| Paleontology | `atlas-collection-paleontology` | `atlas-layer-paleontology-teeth`, `atlas-layer-paleontology-jaw`, `atlas-layer-paleontology-skull`, `atlas-layer-paleontology-skeleton`, `atlas-layer-paleontology-axial`, `atlas-layer-paleontology-limb`, `atlas-layer-paleontology-armor`, `atlas-layer-paleontology-whole`, `atlas-layer-paleontology-cast`, `atlas-layer-paleontology-other`, `atlas-layer-paleontology-types` |
| Paleobotany | `atlas-collection-paleobotany` | `atlas-layer-paleobotany-fern`, `atlas-layer-paleobotany-leaf`, `atlas-layer-paleobotany-stem`, `atlas-layer-paleobotany-pith`, `atlas-layer-paleobotany-bark`, `atlas-layer-paleobotany-wood`, `atlas-layer-paleobotany-root`, `atlas-layer-paleobotany-seed`, `atlas-layer-paleobotany-other`, `atlas-layer-paleobotany-types` |
| Mollusks | `atlas-collection-mollusks` | `atlas-layer-mollusks-dry`, `atlas-layer-mollusks-alcohol`, `atlas-layer-mollusks-mixed`, `atlas-layer-mollusks-slide`, `atlas-layer-mollusks-other`, `atlas-layer-mollusks-types` |
| Botany | `atlas-collection-botany` | `atlas-layer-botany-ethanol`, `atlas-layer-botany-other`, `atlas-layer-botany-types` |

The shared registry allowlists these exact names. The browser test compares
them with the seven collections and 53 layers in the production manifest.
When adding a supported layer, review its static title, selection event and
specimen breakdown together. Do not forward unchecked data values.

## Map

| Event | Trigger |
| --- | --- |
| `atlas-map-interact` | First pan or zoom with an input event, including the zoom buttons, per document. The MapLibre movement-start listener then detaches. |
| `atlas-map-cluster-open` | Select a shared marker by click, tap or Enter. The chooser alone opens no specimen. |
| `atlas-map-marker-select` | Select an individual marker by click, tap or Enter. A new card can count separately. |
| `atlas-map-reset` | Use Reset world view. |
| `atlas-map-center-record` | Use the crosshair to center on a record. |
| `atlas-map-external-open` | Activate the Google Maps link on a record. |

[site/record-map.js](site/record-map.js) excludes the automatic camera,
record and result movements. There are no analytics hooks on pointer moves,
marker generation, individual tiles, image loads, catalogue requests or
render frames.

## Privacy, exclusions and limitations

The shared script loads `https://gc.zgo.at/count.js` asynchronously with
`no_onload` and `no_events`. Its reviewed `get_data` wrapper returns only the
registered path or event `p`, static title `t`, bot code `b`, and flags `e`
and `ns`. The tracker adds the per-request cache buster `rnd`. This removes
the independent campaign field `q`, referrer `r`, screen dimensions `s` and
unknown fields. The page and script use `no-referrer`. No search text, names,
record numbers, clipboard data, coordinates, viewport or full URL is sent to
GoatCounter. No tracking cookie or visitor ID is created. Normal network
metadata still reaches service providers. Shared URLs, hosting logs and the
actual destinations of user-followed links are separate from analytics.

Use **Map guide → Website privacy** on the relevant domain to reach the
website's opt-out. The licensing toggle stores `skipgc=t` per browser origin.
Blocked storage disables counting. The shared script also excludes frames,
WebDriver and recognized automation. Loopback addresses, previews, HTTP, nonstandard
ports and unknown hosts are ineligible. The demo omits the loader reference.
A slow module can buffer up to 48 names in memory. The shared module separately
bounds its queue at 48 hits and waits for visibility. Early link activations
before delegation is installed, blocked requests, queue overflow and closing
a tab can lose events. No persistent retry or unload delay is used.

The entry page adds only `https://gc.zgo.at/count.js` to `script-src` and
`https://cmbirds.goatcounter.com/count` to both `connect-src` and `img-src`
for beacons and the image fallback. Retain all existing map, worker, blob,
data, style and font permissions. The Atlas and parent Apache rules supply no
additional CSP. Public header checks on 13 December 2026 found no CSP or
Referrer-Policy header on either main Atlas URL or the parent www alias.
The `www.cmbirds.org` certificate failed hostname validation. Its mapping is
tested offline. Resolve that certificate before relying on the alias.
Any future CSP header must allow the same three requests, including
`script-src-elem` if present.

The Atlas has no export or dataset download controls, photo viewer,
next/previous navigation, clipboard record-data or citation buttons, separate
about or Classic launcher, basemap picker, manual fit, fullscreen, measurement,
geocoder, comparison, sorting, table or bookmark controls. There are
no direct correspondence or field-note links. The guide's
AviList citation is a different destination. Types are layer selections.
Timeline events count deliberate openings and applied changes to the year range.
They exclude the default display, closing with the clock or ×, restoring a shared view,
highlighting a record's collection year,
inspecting categories by hover, tap, year buttons or keyboard,
drag previews, cancelled or unchanged edits, the undated toggle alone and
automatic changes from searches or layers. The selected years, earlier scale start
and undated preference stay out of analytics. Country, geography, institution and type status have no separate
filter controls. These are excluded, as are context menus and activity
after a visitor follows a link.

## Local checks and publication

Build with the existing production catalogue and imported development fixtures.
Run from this repository with Python, Node, Playwright and Edge or Chromium.

```powershell
py atlas.py build
py atlas.py build --demo
py -m unittest discover -s tests -v
node tests/browser.cjs
node tests/browser.cjs timeline
py tests/verify_herps_reviews.py
node tests/browser.cjs herps-index herps-reviews reviews
node tests/analytics.cjs
node tests/analytics.cjs "C:\path\to\local\count.js"
```

The last command uses a reviewed **local copy** of the hosted tracker.
The preceding command uses a mock that deliberately attempts to include the
query, referrer, screen size and an extra field. Both use the actual website
module. Set `CMBIRDS_ANALYTICS` to its local path if the sibling checkout has
another name. The suite blocks DNS and service workers, fulfills or aborts
every request, and checks actual beacon and image request fields. Only these
isolated contexts simulate eligible visitors. Recheck the hosted script
when it changes. Never send test traffic to the production dashboard.

For a release, run `python publish_webpage.py prepare --web-only` and
`python publish_webpage.py prepare --atlas` from the website checkout.
Review the payloads. The web-only list also includes the other readers.
Publish the shared script and licensing page before
the separate Atlas release. The Atlas publisher verifies the interface hashes
and installs the entry page last. It does not supply the parent script.
Use the [release procedure](docs/maintenance.md#update-the-map-or-build-a-release)
for authorized transfers. No reinsertion of tracking code, data reimport,
Apache change or dashboard login is required.
