# Real-world import: plan

Goal: build a map from real-world data inside the app, with no backend. Each source is added on its own:
first fetch it and draw it **raw** as a check layer you can switch on and off. Turning the data into hexes, roads,
rivers and villages comes later, as a separate stage.

Check layers are drawn on the view canvas only, like the trace image. They are never rendered into the map and
never exported.

## Modules
Plain JS that works in the browser and in Node, like `js/styles.js` and `js/geo.js` do for `tools/check-campaign.js`:

| File | Contents |
|---|---|
| `js/geo.js` | Pure maths: local projection (lat/lon ⇄ map units), Web Mercator tile maths, bounding boxes, Terrarium decoding, grid resampling. No DOM. |
| `js/sources.js` | Fetching: tile fetch queue (6 at a time, retry, progress, cancel), Nominatim search. Image decoding is passed in (a canvas in the browser, anything in Node). |
| `js/geo-panel.js` | The *World* tab (one folding card per source: look → saved by hex → rule) and the check-layer drawing. `app.js` only gets a few hooks: build the panel, draw the layers in `drawView`, show the value under the cursor. |

Later: `js/coverage.js` (WorldCover COG reader), `js/import.js` (data → hexes and V2 objects; land cover is done, see step 5), `js/import-lines.js` (OSM lines → rivers, step 7), `tools/geonames.js` (the one-time GeoNames extract).

## Step 0: map location
**Stored in the doc** (saved, undoable):
```
doc.geo = { lat, lon, x, y, mpu }
```
`lat, lon` is the ground point at map position `x, y` (map units). It is set to the map centre when you place the
map. `mpu` is metres per map unit. North is up. The centre and ground width are derived from these values:
`metres = mpu × doc.width`.

This form stores a ground point at a map position, not the centre itself, so nothing has to be projected again
when the sheet changes:
* *Extend map* slides the content. `MM.shiftContent` already moves every object that has `x, y`, so `geo` goes along with it and the ground stays under the drawing.
* Changing the paper keeps the top-left corner and the scale, so `geo` stays as it is.
* Changing the hex size keeps the ground scale. Only the metres per hex shown in the panel change.

**Projection:** a local equirectangular projection around `(lat, lon)`, with metres per degree taken from the
WGS84 ellipsoid at that latitude. On a 30 km map it is off by well under a metre. The Mercator sources are
resampled through it, so every layer shares the same ground.

**UI** (Map tab → new section *Real world*, below *Paper & grid*):
* *Place*: a search box and a **Find** button (Nominatim, one request per click, never while typing). Up to 5 results appear. Click one to centre the map there.
* *Coordinates*: paste `50.67375, 4.4126`, a Google or OSM map link, or degrees/minutes/seconds.
* *Metres per hex* (across flats). The panel shows the result: "Map covers 3.15 × 3.15 km, centre 50.67375° N 4.41260° E".
* *Remove location*.
* Check layer **Base map**: Esri tiles (Topographic, Street or Satellite) over the map at an adjustable opacity. This is the quickest way to check that the location and scale are right before any data is fetched. Not OpenStreetMap's own tiles: tile.openstreetmap.org serves an "Access blocked" tile to requests without a Referer, which is every request from a page opened as file://. CARTO's tiles now need an API key.
* **Pick on world map…**: the map's frame stays fixed over a slippy map. Drag and zoom it, and the metres per hex follow the zoom.

## Step 1: elevation (Terrarium)
* **Source:** `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`. Metres = R×256 + G + B/256 − 32768. Decoded with `createImageBitmap(blob, {colorSpaceConversion:'none', premultiplyAlpha:'none'})`, so the colour bytes are not changed. Checked from a page: a Waterloo z14 tile gives 113–141 m.
* **Zoom:** the smallest zoom that gives about 64 samples per hex across flats (Waterloo, 450 m/hex: about 7 m per sample → z14), capped at 15. If more than about 200 tiles would be needed, the zoom drops. Terrarium's real resolution in most of Europe is about 30 m, so zooms past 13 add smoothness but no detail.
* **Area:** the map area plus one hex on every side. Tiles are fetched with a progress count and can be cancelled.
* **Height grid:** a `Float32Array` over that area at about 64 samples per hex (capped at 2048 on the long side), bilinearly resampled from the Mercator tiles through the local projection. It is kept in memory only, not in the doc. After a reload, *Fetch* gets the tiles again from the browser cache.
* **Check layer *Elevation*:** greyscale from the map's lowest to highest point, with a soft hillshade lit from the north-west, at an adjustable opacity. The panel shows the lowest and highest point in metres. With the layer on, the hint line shows the height under the cursor.
* **Attribution:** the panel lists the Terrarium sources (Mapzen / AWS Terrain Tiles: SRTM, GMTED, ETOPO1, EU-DEM and others).

**Checked on** `maps/waterloo.json`: centre 50.67375, 4.4126, 450 m/hex → 3150 m across. The base map's roads
should lie on the map's Brussels–Charleroi and Nivelles chaussées. The elevation layer should show the
Mont-Saint-Jean ridge along the Ohain road and the La Belle Alliance ridge, with the valley between them.

## Step 2: land cover (ESA WorldCover 2021 v200): done
Implemented in `js/coverage.js` as planned. The files turned out to be classic little-endian TIFFs, with every level's tile table in the first 28 KB, and with the top-left corner and pixel size in the GeoTIFF tags (ModelTiepoint / ModelPixelScale), which the reader uses. Waterloo needs 2 tiles at the full 10 m. A 21 km map on the corner of four files reads 35 tiles in about 7 s, with no seams. The panel's elevation code became a general "data layer" (fetch, progress, error / try again, legend, cursor readout), which steps 3 and 4 will reuse.

* An anonymous SAS token from Planetary Computer (cached until it expires). The 3° tile name is computed from lat/lon, and a map that crosses a tile edge reads several tiles.
* COG reader in `js/coverage.js`: Range-read the header (IFD, tile offsets and byte counts), pick the overview level closest to the needed resolution (full 10 m for small maps), Range-read only the 1024² tiles it touches, inflate with `DecompressionStream('deflate')`, predictor 1 → raw uint8 class codes.
* Resample by nearest neighbour into a class grid over the map. Check layer: ESA class colours, plus a legend with the % of the map each class covers.

## Step 3: rivers and roads (OpenStreetMap via OpenFreeMap): done
Read from **OpenFreeMap vector tiles** (`https://tiles.openfreemap.org/planet`, OpenMapTiles schema) in `js/osm.js`, decoded by `js/mvt.js` (a small library-free protobuf / MVT reader).
* Speed and reliability: a CDN with no key, cached by the browser. Waterloo loads 12 tiles in about 0.2 s, and a 60 km map in about a second.
* Trade-offs:
  * `minor` lumps unclassified and residential together.
  * Road names are a separate `transportation_name` layer, matched on hover.
  * Lines are cut at tile edges. They are clipped to their own tile, so nothing doubles; the later chain-joining stage will join them back up.
  * The data is a few weeks old.
* Kinds menu and tile budget. Each kind has the lowest tile zoom that carries it, probed: motorway and river z4, trunk z6, primary z7, secondary z9, tertiary z11, minor, track, path and canal z12, service, stream, ditch and drain z13. `plan()` finds the most detailed zoom with at most 250 tiles over the map (zMax), and kinds above it are unavailable. The read zoom is max(scale zoom, the chosen kinds' minZ), capped at zMax.
  * Service = class service with no `service` subtag (no driveways or parking aisles).
  * Path = path, footway and bridleway.
* Residential streets cannot be left out (they are inside `minor`).

**Overpass was tried first and dropped.** The planned source, the Overpass API (one `out geom` query with mirror fallback), was implemented and then removed:
* A Waterloo query took 33–45 s.
* The mirrors kumi.systems and private.coffee answered 200 with an HTML "runtime error" page while their database was down.
* The main server answered 502 under load, and then this machine with HTTP 200 `{"error": "You are permanently banned…"}`.
* The browser database `hexmap-atelier-geo`, where its answers were cached, is deleted on load.

## Step 4: settlements (GeoNames, saved locally): done
Implemented as planned: `tools/geonames.js` builds the tiles, and `js/places.js` loads them for the *Settlements* layer. Each record is stored as its own JSON text as it is read. Keeping slices of each line would keep every whole line in memory, and the first run ran out of memory at 4M places. GeoNames flags only about 42,000 alternate names as historic, so few places have one.

* `tools/geonames.js` (Node, run once): downloads `allCountries.zip` and `alternateNamesV2.zip`, keeps feature class P (name, lat, lon, feature code, population, historic alternate names) and writes 1° tiles `data/places/N50E004.js` (`window.PLACES['N50E004'] = [...]`). The folder is git-ignored.
* The app loads the tiles the map touches with `<script>` tags, because a page opened as `file://` cannot use fetch for local files. If the tiles are missing, the panel explains how to make them.
* Check layer: a dot per place, sized by population and kind, with its name.

## Memory and smoothness review (2026-12-08)
Measured on Waterloo and on a 60 km map round Brussels, then fixed:
* **What is stored where:**
  * Only `doc.geo` is saved with the map.
  * Layer settings are kept in localStorage.
  * Fetched data lives in memory, and only while its layer is on: switching a layer off frees it (`free()`, plus `release()`, which unloads the settlement tiles).
  * A reload reads everything back from the browser's HTTP cache (1–8 ms a request). WorldCover's SAS token changes about hourly, so land cover then downloads again.
* **Caches capped or removed:**
  * WorldCover keeps no in-memory tile cache (up to 120 × 1 MB before).
  * The base-map image cache is capped at about 200 tiles (600 before).
  * Settlement tiles that are not on the current map are unloaded.
* **Road points:** packed into one `Float32Array` per line, 8 B a point against about 64 B. At 125,797 lines that is 4.3 MB against about 35 MB.
* **Land cover:**
  * It no longer holds per-sample lat/lon arrays: one `Uint32` a sample, packing the tile number and the pixel in it, against 24 B a sample before.
  * Its loops yield every ~25 ms and stop when cancelled. The 60 km map's freezes went from 505 + 134 + 58 ms to one of 111 ms.
* **Left as is:**
  * The land-cover image is 16 MB at 2048² on a big map.
  * Hover scans every road segment, which is fine up to ~125k lines.
  * Terrarium has spikes (−19 m near Brussels), so a per-hex median should be used later.

## Step 5: land cover into hexes: done
In three stages, so the editor can change how the data is used without fetching or reading it again:

1. **Raw**: the WorldCover class grid (step 2). View-only, not saved.
2. **Land cover by hex** (`doc.landCover`, **saved with the map**): each hex's main type, still in real-world
   terms (an ESA class code), and the share of each class in it. `MM.Import.readCover` in `js/import.js` (no DOM,
   Node can use it) puts each grid sample in the hex its centre falls in, for every hex whose centre lies on the
   map or within one hex radius of it.
   * Main type: water (≥ 50%), wetland and mangroves (≥ 40%) and woodland (≥ 50%) are checked in that order, and the
     first to reach its threshold wins. Otherwise the hex is open ground, and its main type is the largest of
     cropland, grassland, built-up, shrubland, bare, snow and moss.
   * Cleanup, one pass over the first answers: a type that 4 or more neighbours have counts 15 points more (fills
     gaps), and one that no neighbour has counts 15 points less (drops lone hexes).
   * Stored as `hexes: {'q,r': [main, code, pct, code, pct, …]}` plus where the grid lay on the ground (`at`: a hex
     and its lat/lon, `mph`, `orient`). The panel says when it no longer fits: the map was moved, rescaled, or the
     grid shifted or turned. Extend map moves it with the painted hexes (`MM.shiftContent`). Waterloo: 85 hexes, 2.6 KB.
3. **Rules** that turn the middle layer into map things. One so far, **terrain**: woodland → forest, cropland →
   field, water → water, wetland → marsh, the rest → clear. Elevation is kept. It applies to all hexes or only to
   hexes with no terrain yet, as one undo step.

Panel, under the Land cover layer: *Read into hexes* (needs the raw layer loaded), *Show by hex* as land cover or
as the terrain it would give (with the hexes it would change outlined), the hover shows a hex's shares, and
*Apply terrain*.

Waterloo (450 m/hex) reads as 63 cropland, 11 grassland, 8 built-up and 3 woodland hexes. Against the hand-made
1815 map, 25 hexes change: today's towns (Mont-Saint-Jean, Waterloo, Plancenoit) become clear, and most 1815 woods
are fields now. WorldCover is today's land, not 1815's.

## Step 6: elevation into hexes: done
The same three stages as land cover (step 5):

1. **Raw**: the Terrarium height grid (step 1), view-only.
2. **Heights by hex** (`doc.heights`, **saved with the map**): each hex's median height, and the heights 10% and
   90% of the way up its samples (how steep the hex is inside, for later rules such as slope marks), in metres.
   `MM.Import.readHeights` sorts the samples by hex into one `Float32Array`, then sorts each hex's run. The median
   ignores Terrarium's odd spikes. It has the same "does it still fit" check as land cover, and Extend map moves it too.
3. **Rule: height bands.** Levels count up from **the map's own lowest ground, not from sea level**. Level 0 starts
   at the lowest hex's median (in whole metres), and each level adds the step. The start does not depend on the step
   (rounding it down to the step made the levels jump about while the step slider moved). The step is automatic (the
   smallest of 1, 2, 5, 10, 15, 20, 25, 50… m that keeps the map within levels 0–3) or set with a slider in the
   panel (whole metres, half metres on flat maps; from the smallest step that keeps the map within the style's levels to
   a few times the automatic one). It previews live while dragging, one drag is one undo step, and the step is saved
   with the heights (`doc.heights.step`). Cleanup: a hex that 4 or more neighbours put on one other level
   joins it when its median is within a quarter step of that level. Only `e` is written, never terrain. It applies
   to all hexes or only to hexes with no elevation yet (level 0 counts as none), as one undo step.

Panel, under the Elevation layer: *Read into hexes*, *Show by hex* (the levels it would give, with each hex's
number and the hexes it would change outlined), *Metres per level* (slider plus *Auto*) with each level's height range and hex count,
and *Apply levels*. The hover shows a hex's height and its range inside.

Waterloo (hex heights 103.9–138 m) gets 10 m levels: level 0 103–113 m (12 hexes), 1 113–123 (38), 2 123–133 (32)
and 3 133–143 (3). The sketch drew the ridges as levels 2–3 and left the
higher ground to the south at 1.
Hand-made levels follow the real heights only loosely (a rank correlation of about 0.2–0.35 on Waterloo, Wavre and
Ligny). Wavre (41–111 m, the Dyle valley) gets 20 m levels and Ligny (134–156 m) 10 m levels.

## Step 7: rivers into the map: done
The same three stages, in `js/import-lines.js` (no DOM, runs in Node). Roads come next, on the same middle layer.

1. **Raw**: the OSM ways from OpenFreeMap (step 3), view-only, cut at every tile edge.
2. **Lines** (`doc.lines`, **saved with the map**): the water ways (river, canal, stream, ditch, drain) joined back
   into whole lines, still in OSM terms and with their names. Ends within a hundredth of a hex are one node: tile cuts
   meet exactly, but OSM ways can end a few metres apart. Where only two ends meet they join; at a junction a line
   carries straight on with the end of the same name, or else the straightest one within 45°. Water only joins head
   to tail, so every line runs downstream. Then cut to the map plus a quarter hex and simplified to a fiftieth of a
   hex. Stored as `lines: [{ t: kind, n: name, p: [x0, y0, x1, y1, …] }]` with the same fit check as the other two
   (`at`, `mph`, `orient`); Extend map moves the points. Wavre: 5 lines, 0.9 KB; Ligny 1.3 KB; a 10 km map 7.6 KB.
3. **Rule: rivers.** A width per kind (river 0.15, canal 0.15, stream 0.06 hex, as in the hand-made maps; ditches
   and drains left out) and a course:
   * **Along hex edges** (the default): each river takes the run of hex edges closest to it, the cheapest path over
     the hex corners, where an edge costs more the further it strays from the real river. At worst a corner lies
     about half a hex from the real river. Bigger rivers go first; a stream that flows into a river ends on that
     river's own corners, and edges it would share with it at its ends are dropped.
   * **Freedom** (a slider, saved with the lines as `doc.lines.freedom`, 50% by default; it previews live while
     dragging and one drag is one undo step): how freely a river may leave its edges. What says which border a river
     is on is that it touches the middle of that edge, not the corners, so at 0% it sits exactly on the edges (two
     extra points near the ends of each edge keep the editor's smoothing from turning the zigzag into a wave) and
     higher up each river gets one point per edge that may slide along its edge within the middle half and lean up to
     0.12 hex radii toward the real river. Forty passes pull each point toward the middle of its neighbours and the
     real river, so a staircase of edges straightens out (a line through the exact edge middles kept the staircase),
     and the corners are cut toward the line between the points. No point comes nearer a hex centre than 0.68 hex
     radii (where a river wraps round a hex). A stream that ends on a river meets that river's drawn line (within
     0.03 hex). Nearest approach to a hex centre on Wavre, Ligny, Namur, Waterloo: 0.87 at 0%, 0.72 at 50%, 0.67 at 100%.
   * **As they are**: the real course, simplified to a twentieth of a hex.
   * Lines with less than half a hex on the map are left out, and so is a line running beside a bigger one (Namur's
     canalised Sambre beside the Sambre), and in hex-edge mode a side branch of three edges or fewer between two
     rivers (two arms round one hex, at Ligny). A river that rises on the map narrows at its source.
   * Apply to: *Replace the map's rivers* or *Only add rivers not drawn yet* (a river that mostly runs within a third
     of a hex of one already drawn is skipped). One undo step. Bridges appear where roads cross, as before.

Panel, under Rivers & roads: *Read into lines*, then *Preview* (the rivers it would draw at their width; in Replace
mode the rivers it would remove dashed red; the hover gives a river's name, kind and width), *Course*, *Freedom*,
a width per kind on the map, *Apply to* and *Apply rivers*.

Results at 450 m a hex: Wavre, the Dyle along 16 edges; Ligny, the Ligne along 26 plus two brooks; Namur, the Meuse
and Sambre plus the Houyoux; Waterloo, one stream (la Légère Eau). A 10 km map round Wavre (1500 m a hex): 18 rivers
in about 20 ms. Wide rivers such as the Meuse come in as lines; drawing them as big rivers needs OSM's water areas,
which are not fetched yet.

## Later: turning the data into the map (not in the MVP)
* Elevation: done (step 6). A later rule on the same heights could show local relief (height above the surrounding hexes) or slope.
* Land cover: done (step 5). Later rules on the same middle layer, e.g. field parcels from cropland.
* Rivers: done (step 7). Later: wide rivers and lakes as big rivers, from OSM's water areas.
* Roads: the same lines, turned into V2 roads (chaussée / road / track), each passing clearly through the hexes it runs through.
* Settlements: V2 villages, with duplicates merged and buildings sized by population.
* Attribution on export: © OpenStreetMap contributors, ESA WorldCover 2021 (CC-BY 4.0), GeoNames (CC-BY 4.0), Terrarium sources.
