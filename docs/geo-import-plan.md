# Real-world import: plan

Goal: build a map from real-world data inside the app, with no backend. Each source is added on its own:
first fetch it and draw it **raw** as a check layer you can switch on and off. Turning the data into hexes, roads,
rivers and villages comes later, as a separate stage.

Check layers are drawn on the view canvas only, like the trace image. They are never rendered into the map and
never exported.

## Modules
Plain JS that works in the browser and in Node, like `js/styles.js` does for `maps/kit.js`:

| File | Contents |
|---|---|
| `js/geo.js` | Pure maths: local projection (lat/lon ⇄ map units), Web Mercator tile maths, bounding boxes, Terrarium decoding, grid resampling. No DOM. |
| `js/sources.js` | Fetching: tile fetch queue (6 at a time, retry, progress, cancel), Nominatim search. Image decoding is passed in (a canvas in the browser, anything in Node). |
| `js/geo-panel.js` | The *Real world* section on the Map tab and the check-layer drawing. `app.js` only gets a few hooks: build the panel, draw the layers in `drawView`, show the value under the cursor. |

Later: `js/coverage.js` (WorldCover COG reader), `js/import.js` (data → hexes and V2 objects), `maps/geonames.js` (the one-time GeoNames extract).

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

## Step 3: rivers and roads (OpenStreetMap via Overpass): done
Implemented in `js/osm.js`, with these findings:
* The two named mirrors (kumi.systems, private.coffee) often answer 200 with an HTML "runtime error" page while their database is down, so an answer only counts when it parses as JSON.
* The main server can answer 502 under load, so a busy answer (429/502/503/504) is asked again after 3 s and then 8 s. lz4.overpass-api.de and maps.mail.ru are extra fallbacks.
* A Waterloo query took 33–45 s, so answers are cached in IndexedDB (`hexmap-atelier-geo`, the 30 newest).
* Residential streets are left out at every scale. At 450 m a hex they were half of all the ways and are of no use.

**Second source, now the default: OpenFreeMap vector tiles** (`https://tiles.openfreemap.org/planet`, OpenMapTiles schema), decoded by `js/mvt.js` (a small library-free protobuf / MVT reader).
* Speed and reliability: a CDN with no key, cached by the browser. Waterloo loads 12 tiles in about 0.2 s against 33–45 s from Overpass, and the km per kind match Overpass within a few percent.
* Trade-offs:
  * `minor` lumps unclassified and residential together.
  * Road names are a separate `transportation_name` layer, matched on hover.
  * Lines are cut at tile edges. They are clipped to their own tile, so nothing doubles; the later chain-joining stage will join them back up.
  * The data is a few weeks old.
* Zoom: 14 while the map needs at most 200 tiles, so a 60 km map runs at zoom 12. At zoom 11 and below the tiles leave canals out.
* Overpass stays as the *full detail* source.

**Kinds menu and tile budget.** Each kind has the lowest OpenFreeMap zoom that carries it, probed: motorway and river z4, trunk z6, primary z7, secondary z9, tertiary z11, minor, track, path and canal z12, service, stream, ditch and drain z13. `plan()` finds the most detailed zoom with at most 250 tiles over the map (zMax). Kinds above it are unavailable, and the read zoom is max(scale zoom, the chosen kinds' minZ), capped at zMax. Overpass uses the same availability, and refuses maps whose zMax is below 8.
* Service = `highway=service` with no `service=*` subtag (no driveways or parking aisles).
* Path = path, footway and bridleway.
* overpass-api.de answered this machine on 2026-12-08 with HTTP 200 `{"error": "You are permanently banned…"}`. An answer without an `elements` list now counts as a failure.

* One `out geom` query over the bbox, trying `overpass-api.de`, then `overpass.kumi.systems`, then `overpass.private.coffee`.
* The filters depend on the scale: at about 450 m/hex, all waterways (river, stream, canal, ditch?) and highways down to track. At large scales (km per hex), only rivers and canals, and motorway/trunk/primary/secondary roads.
* Check layer: the raw ways, coloured by type, with a legend.

## Step 4: settlements (GeoNames, saved locally): done
Implemented as planned: `maps/geonames.js` builds the tiles, and `js/places.js` loads them for the *Settlements* layer. Each record is stored as its own JSON text as it is read. Keeping slices of each line would keep every whole line in memory, and the first run ran out of memory at 4M places. GeoNames flags only about 42,000 alternate names as historic, so few places have one.

* `maps/geonames.js` (Node, run once): downloads `allCountries.zip` and `alternateNamesV2.zip`, keeps feature class P (name, lat, lon, feature code, population, historic alternate names) and writes 1° tiles `data/places/N50E004.js` (`window.PLACES['N50E004'] = [...]`). The folder is git-ignored.
* The app loads the tiles the map touches with `<script>` tags, because a page opened as `file://` cannot use fetch for local files. If the tiles are missing, the panel explains how to make them.
* Check layer: a dot per place, sized by population and kind, with its name.

## Later: turning the data into the map (not in the MVP)
* Elevation: the median height per hex, then the heights split into levels 0–5 (method and thresholds to be agreed then).
* Land cover: the fraction of each hex per terrain with a threshold per terrain, then cleanup (fill gaps, drop lone hexes).
* Roads and rivers: OSM ways joined into chains, simplified, and turned into V2 roads (chaussée / road / track) and rivers (by size).
* Settlements: V2 villages, with duplicates merged and buildings sized by population.
* Attribution on export: © OpenStreetMap contributors, ESA WorldCover 2021 (CC-BY 4.0), GeoNames (CC-BY 4.0), Terrarium sources.
