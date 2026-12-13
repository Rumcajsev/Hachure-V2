# Hex Map Atelier

A hex-grid battle-map editor with two art styles. Pick one under *Look* at the top of the *Style* tab:
* **Watercolour**: hand-painted washes, based on the Rivoli (1797) reference map.
* **Ink plan**: a pen-and-ink battle plan on plain paper, with hachured ridges, little tree symbols, thin blue water, flat olive fields and villages, and hand lettering.

Each look keeps its own settings, so you can switch back and forth without losing anything. The Style tab shows only the settings of the current look, plus the shared ones (fieldworks, labels, hex grid).

In the watercolour look, pick a season (Spring, Summer, Autumn, Winter) on the *Style* tab to change all colours at once. Strengths, sizes and fonts stay as you set them. Every colour can still be fine-tuned, and *Reset to default* (in the ⋯ menu) restores the summer look.

Open `index.html` in Chrome or Edge. Nothing needs to be installed. Fonts load from Google Fonts, so the first run needs an internet connection.

## Tools
| Key | Tool | Notes |
|---|---|---|
| V | Select / move | Drag villages, labels, markers and the points of roads or rivers. Double-click a path to add a point. Del removes. |
| E | Elevation brush | Keys 0–5 pick the level. Right-click paints level 0. `[` and `]` change the brush size. |
| T | Terrain brush | 1 clear, 2 forest, 3 field, 4 water (lakes and ponds), 5 marsh. Right-click clears. |
| R | Road | Click to add points. Double-click, Enter or right-click finishes. Snaps to hex centres, other roads and villages (hold Alt to turn snapping off). Pick a class first: *Chaussée* (wide, main road), *Road* or *Track* (thin, fainter, softer edge). Select a road to change its class; the Width slider fine-tunes it. Woods, field rows and marsh keep a clear verge along every road; set its width with *Verge* under Art style → Roads & villages (0 turns it off). |
| I | River | Same as Road. Pick a size (Brook, Stream, River, Broad river, or any width with the slider) and tick *Narrows at start* for a source or *Narrows at end* for a dead-end backwater. A river that runs into another river, a big river or a lake joins it without a seam. Bridges appear automatically where roads cross. |
| N | Big river | For water too wide for a line, like the braided Danube at Aspern. *Path* (the default): click along the middle of the river, set the width in hexes and press Enter; it becomes water that wide with corners on both banks, ready to drag into shape. The path is kept as the main current, so the flow streaks follow it. *Outline*: click the corners round both banks yourself and close on the first corner (or double-click / Enter); its streaks then follow the banks. Switch to *Island* and outline the islands inside it; paint woods on them with the Terrain brush. With the Select tool drag a corner to move a bank, double-click an edge to add a corner, Del removes the selected corner. Flow streaks cover the whole big river. |
| X | Bridge / ford | Click on a river to place a bridge or ford square across it where no road crosses. Click on a road's automatic bridge to turn it into a ford. Select it to switch Bridge / Ford, drag to move, Del removes. The bridge look (*Stone*, plain brown *Plank*, red-brown *Pontoon*) is set under Art style → Roads & villages. |
| W | Entrenchment | Draw like a road. Ditch ticks mark the front side; select the line and press *Flip side* to swap it. *Follow hex edges* snaps points to hex corners. Lines are straight-sided unless you tick *Smooth curves*. Roads cut a gap through them. |
| G | Field | Click the corners of a field and close it on the first corner (or double-click / Enter). Corners snap to other fields' corners, road and river points, and onto road and river lines (hold Alt to turn snapping off). Pick a tint (yellow-green, light green, green, deep green or bare paper) and a texture (lines, pale lines, cross-hatch, orchard or none), then set tint strength, and the lines' angle, thickness and strength. *Orchard* fills the field with rows of trees in the woods' dots and greens. The same three sliders become *Row angle*, *Tree size* and *Strength*. Orchards show in the watercolour look only for now. With the Select tool, drag a corner: matching corners of neighbouring fields move with it (Alt+drag pulls it free). Double-click an edge to add a corner; Del removes the selected corner. |
| B | Fort | Click to place. Select it to pick *Bastioned* (3–8 sides, bastion size, optional ravelins) or *Star redoubt*, and set size, rotation and barracks. A road crossing the walls gets a gate bridge. |
| H | Village | *Layout*: *Along roads* (the default) lines the buildings up along the roads through the village on their own. *Fill area* spreads them evenly over the whole area instead, for a town or fortress: *Spread* sets how much ground it covers (about a full hex at 1.4) and *Buildings* (up to 150) how many houses go in it. Houses still line the roads first and keep clear of them and of water, and more than fit just fill the area. Use *Reshuffle* for a new layout. *Walls*: none, a plain wall (farm / church) or a bastioned trace round the buildings, with gates where roads cross. The bastioned trace is laid out like a planned fortress (Vauban's proportions: a bastion at every corner, curtains between them), about one bastion per 1.2 hexes of wall (4–7, or 5–10 for a *Fill area* town). It hugs the village on every side, a street's width from the houses, and is turned so each road comes in through a gate in a curtain, never through a bastion. A walled village can be *Plain* inside, have a *Pale ground*, be *Grey stone* (a grey town with a light glacis round it, like an old fortress plan) or have a *Rose wash* (the pink of towns on old coloured plans). A bastioned one can have an *Earthwork* rampart (an earth bank with ditch ticks and a bridge at each gate) or a solid grey *Stone* one (a masonry wall with a shadowed outer face and plain gates, no ditch ticks). The greys are under Art style → Roads & villages. |
| U | Building | A lone farm or house with no label. Click to place, drag to move. Within about half a hex of a road it sits on the road edge and turns with the road. Shapes: block, pair, L, U courtyard. Colour dark, red or custom; size and rotation in the panel. |
| L | Label | Titles, dates and region names. You can set the font, size, rotation and spacing. |
| M | Hex marker | Lettered hex badges for entry areas or objectives. |
| A | Adjust trace image | Drag to move the image. Drag a corner to scale and rotate (Shift: scale only). Shift+wheel scales, Alt+wheel rotates (add Ctrl for fine steps), arrow keys nudge. |

Pan with the middle mouse button, Space+drag or right-drag. Zoom with the mouse wheel. F fits the map to the window. Ctrl+Z and Ctrl+Y undo and redo. Ctrl+S saves.

## Trace image
Load a scan or screenshot of a real or historical map under *Trace image* on the *Map* tab, or drop the image file onto the map. It shows over the map while you edit, so you can paint terrain and draw roads on top of it. It never appears in the exported PNG.
* **O** shows or hides it. You can set opacity, greyscale, contrast and *Multiply* blending, which keeps the dark lines and lets the watercolour show through. *Fade map* lightens the map under it.
* *Hex outline on top* draws a plain hex grid over the image so you can see which hex you are painting.
* **Align by two points**: click two spots on the image (two villages, say), then where each belongs on the map. The image is scaled, rotated and moved to fit. Map clicks snap to villages and markers. Alt turns snapping off.
* *Lock in place* stops you moving the image by accident.
* The placement is saved with the map and can be undone. The image file is kept in the browser. **Save** asks whether to include the image in the `.json`. If you leave it out and open the map in another browser, the panel asks you to pick the file again and keeps its placement.

## Real world
The *World* tab holds everything that comes from real ground; the *Map* tab keeps the sheet itself (paper, grid, trace image).
It is a column of folding cards, and only one is open at a time: opening a card closes the one before.
* *Location* places the map on real ground (below). Until the map is placed, it is the only card.
* *Elevation → levels*, *Land cover → terrain* and *Rivers & roads → rivers* each hold one source in three numbered steps: **1** look at the raw data, **2** read it into hexes or lines (saved with the map), **3** the rule that makes levels, terrain or rivers from it, with a preview and **Apply**.
* *Reference* holds layers that are only for looking: the base map and settlements.
* A closed card says where it stands (*59 to change*, *not read yet*). The eye on a card's header hides all its layers at once and brings the same ones back; the eye on a layer's own line shows or hides just that layer, with its opacity beside it.
* The credits for all sources are under *Sources and credits* at the bottom.

*Location* places the map on real ground, north up. The easiest way is **Pick on world map…**:
* A world map opens with your map's frame in the middle: the paper's shape with its hex grid.
* Drag to move the world under the frame, and scroll to zoom.
* Zooming sets the scale. The frame label and the line below the map show how much ground one hex covers (*1 hex = 450 m*), how many km the whole map covers, and the centre.
* You can also type an exact *Metres per hex*, or search for a place or paste coordinates in the box at the top.
* A dashed box shows where the map is placed now. **Use this area** applies the frame's ground (it can be undone).

Or, without the world map, search for a place (**Find** asks OpenStreetMap's Nominatim, one search per click) or paste coordinates (`50.67375, 4.4126`, degrees-minutes-seconds, or a Google Maps / OpenStreetMap link). Then set *Metres per hex* (ground across one hex, flat to flat). The panel shows the centre and how many km the map covers.
* The location is saved with the map and can be undone. Extend map and paper changes keep the ground under the drawing. Changing the hex size keeps the ground scale, so only the metres per hex change.
* **Check layers** draw real-world data raw over the map, so you can see it before anything is turned into hexes. They are only shown while editing, never exported. Whether each one is on is remembered by the browser, not saved with the map.
* The fetched data is never saved in the map file. It is kept in memory only while its layer is on. Switching a layer off frees its memory. Switching it back on, or reloading the page, reads the data again, normally from the browser's own cache within a fraction of a second. The browser trims that cache by itself.
  * *Base map*: a *Topographic*, *Street* or *Satellite* map from Esri's tile service (© Esri and its data providers, including OpenStreetMap contributors), to check the location and scale. The world-map picker uses the same choice. OpenStreetMap's own tile servers can't be used here: they block pages opened straight from disk.
  * *Elevation*: real heights from the AWS Terrain Tiles (Mapzen Terrarium: SRTM, GMTED2010, ETOPO1, EU-DEM and others), as greyscale from the map's lowest point (dark) to its highest (light), with hill shading lit from the north-west. While the layer is on, the height in metres under the cursor is shown next to it. The panel gives the lowest and highest point. About 64 samples are taken across each hex (zoom 14 at 450 m a hex). The heights are fetched when you switch the layer on, and again when the location or the map area changes. They are kept for this session only, so after a reload they are fetched again, mostly from the browser cache.
  * *Land cover*: ESA WorldCover 2021 (10 m, © ESA WorldCover project / Copernicus Sentinel data, CC-BY 4.0), read from Microsoft Planetary Computer, in ESA's class colours: tree cover, shrubland, grassland, cropland, built-up, bare, snow, water, wetland, mangroves, moss. The legend lists the classes on the map with the share of the map each covers. Pointing at the map shows the class under the cursor (and the height too, when Elevation is on). It reads full 10 m pixels, sampled every 10 m, or coarser on a big map, which keeps it to at most 2048 samples a side. Only the parts of the files the map touches are downloaded. Satellite under it (Base map → Map) is a good way to judge it.
  * *Rivers & roads*: the raw OpenStreetMap ways (© OpenStreetMap contributors, ODbL), coloured by kind: rivers, canals, streams, ditches; motorways down to minor roads and tracks. Bridges have a dark edge, tunnels are faint, and intermittent streams and tracks are dashed.
    *Kinds* picks what is fetched, one button per kind: river, canal, stream, ditch & drain; motorway, trunk, primary, secondary, tertiary, minor road, track, *service lane* and *path*.
    * A service lane is an access lane to a farm or estate, never a driveway or car park.
    * Paths are footpaths and bridleways, often old cart roads, not cycleways along roads.
    * **Auto (by scale)** chooses for you. Up to 600 m a hex it fetches everything down to tracks and ditches. Up to 2 km a hex it stops at tertiary roads and streams, and up to 6 km at secondary roads, rivers and canals. Beyond that it fetches main roads, rivers and canals only. Clicking a kind switches to your own choice, and Auto goes back.
    * The map's size sets a budget of about 250 tiles. A kind that needs more detail than that is greyed out, and its tooltip says why. For example, at 60 km across streams, ditches and service lanes are not available; across Europe only motorways, trunk roads and rivers are. So a huge map never tries to load every footpath. The legend gives the km of each kind on the map. Pointing at a line shows its name and road number. The data comes from **OpenFreeMap** (© OpenMapTiles), which serves ready-made OpenStreetMap tiles. It is fast (under a second for a battle map, about a second for a 60 km map) and reliable, and the data is a few weeks old. Its classes put village streets and country lanes together as *minor road*.
  * *Settlements*: every populated place in GeoNames (geonames.org, CC-BY 4.0), as a dot sized by population with its name. Colours: red for capitals and seats of government, dark for towns, villages and hamlets, a hollow dot for a section of a place, purple for historical, abandoned or destroyed places. Names are drawn largest place first and skipped where they would overlap. Pointing at a dot shows its kind, population and any historic names. GeoNames can't be read from the browser, so the data lives on your computer: run `node maps/geonames.js` once in the project folder. It downloads about 630 MB from GeoNames into `data/geonames-raw/` and builds small 1° tiles in `data/places/`, both git-ignored. The app then loads only the tiles your map touches. Afterwards you can delete `data/geonames-raw/`; run the script again to update.

The plan for importing elevation, land cover, roads, rivers and settlements is in `docs/geo-import-plan.md`.

## Campaign maps
A campaign map is a point-to-point map: towns joined by roads, made from real ground. **File → New map…**, pick *Campaign map*, set the paper, the ground across (km) and the terrain detail, then *Pick the area…* on the world map. The app reads the land cover, heights, rivers and settlements there and makes the map: the towns, the roads between them, woods, water, marsh, hills and rivers. It needs the settlement data (`node maps/geonames.js`, see *Settlements* above).
* There is no visible hex grid. Woods, water, marsh and hills are painted from hidden hexes the terrain detail across (1000 m by default); sizes of dots, roads and names are in mm on paper, so a finer terrain detail does not change the look.
* Every move is one road, from town to town, so roads are made about as long as each other. **Spacing** is the road length aimed at and **Give or take** the tolerance: at 15 and 3, no two towns are closer than 12 km, gaps are filled so neighbours come within 18 km, and only roads of 12–18 km (town to town, in a straight line) are built, except where a town would otherwise be cut off because there is no settlement to put in the gap (a forest, a marsh, mountains). On the test areas 97–100% of roads fall within the band.
* The **Network** card on the *World* tab holds the settings (spacing, give or take, key towns, bend, roads per town, meander, and whether roads show their km), how many roads fall within the band, a preview (what *Apply network* would change: new in blue, gone in red; roads outside the band in orange), and *Make the whole map* to read everything and make it again in one undo step.
* **Editing**, with the Select tool. Everything you change is kept when the network is made again; *Reset edits* on the Network card forgets it.
  * A **town**: drag the dot to move it (its roads follow), drag the name to move the name. Its panel renames it, makes it a key town, keeps it as a point whatever the spacing (*Always a point*), and lists its roads with their km town to town (and whether each is outside the band). **Del** removes it: the gap is refilled and the roads are made again.
  * A **road**: drag a point on it to reshape it (it then keeps its line), double-click to add a point. Drag an end onto another town to join the road there instead. Its panel gives its km town to town and along the road, sets *Chaussée* or *Road* and the width; *Reset shape* gives the line back to the generator. **Del** takes the road away (with a warning when that would cut a town off).
  * The **Road** tool draws a new road: start on a town, click along the way, finish on another town. Roads always run between two towns.
  * With the *Settlements* layer on (World → Reference), click a settlement that is not a town yet and *Make it a point*.
* The battle-map tools (fields, entrenchments, villages, buildings, forts, markers) are hidden on a campaign map. The plan and its notes are in `docs/campaign-map-plan.md`.

## Paper
**File → New map…** opens a dialog where you pick the paper first: A0–A5 in portrait or landscape, or a custom size in mm. You also set a margin in mm and its colour, the hex size (mm across flats) and the hex orientation. You can turn on random terrain there too.
The map fills the sheet minus the margins. You can change the paper later on the *Map* tab. What is already drawn stays where it is, in the top-left corner.
Map units are 5 px per mm at 1×.

### Extend map
To make a map bigger without redrawing it (say an A4 map that should print on A2), use **Extend map…** on the *Map* tab or in the *File* menu. Pick the new paper, then click a square in the 3×3 grid to choose where your map stays. Top-left grows it to the right and down, right-middle grows it to the left, the centre grows it on every side. The preview shows the new sheet with the new ground hatched, and the text below it says how many mm each side gains.
* Your map moves by whole hexes, so painted hexes stay lined up with roads, villages and labels. Because of this it can sit a few mm off the exact spot you picked.
* The new ground starts as plain level-0 paper, ready to paint.
* The washes, the outlines of woods, ridges, marsh and lakes, and the hand-drawn grid look the same as before. Only the finest scatter (individual stipple dots, ink hachure strokes and trees, paper grain) is drawn afresh in the same density.
* A smaller sheet hides the part of the map that no longer fits. Nothing is deleted: extend again and it comes back.
* One Ctrl+Z undoes the whole change.

## Files
* **Save / Open**: saves the whole map as `.json`. The map is also saved automatically in the browser.
* **Export…**: pick *PDF* or *PNG* and a resolution, then it renders the whole sheet, margins included, at 72–300 dpi. Settings above about 40 MP are turned off because they would run out of memory.
  * *PDF*: one page exactly the size of the sheet (A3 is 297 × 420 mm, a custom sheet is its own size), with the map embedded as a high-quality JPEG. The PDF asks print dialogs to default to *Actual size*, so it prints 1:1 and hexes keep their size in mm. Check the dialog is not set to *Fit* if your printer cannot print to the edge.
  * *PNG*: the DPI is written into the PNG so it prints at the right size, lossless.
* **Style tab → ⋯ → Export / Import style**: saves a tuned look as a reusable style file.

## How the look is made (js/render.js)
1. **Paper**: watercolour washes from noise, with darker "bloom" edges.
2. **Elevation**: one hill outline pipeline, after the hills on printed battle maps. Each level's hexes are blurred so the notches between hexes fill in, then shrunk and rounded so the hex tips go and the hill stays inside its hexes. Next a noise wobble adds soft lumps. Last, a jittered triangle mesh fixed to the map can re-cut the outline into short straight runs. The slope band lies inside the outline: darkest and crisp at the top of the slope, dissolving into stray dots at the foot. *Style → Elevation* sets how strong each step is with four controls:
   - **Shape**: organic (smooth curves) … angular (straight runs).
   - **Simplify**: follows the hexes … long, even runs.
   - **Wobble**: none … lumpy.
   - **Slope width**: the band's width.

   Maps saved before these controls existed open with an organic Shape and their old contour wobble as Wobble.
3. **Water**: lakes (water hexes, blurred and warped like the other terrain), big-river outlines (smoothed into curves, islands cut out) and river lines (kept crisp) make one water field, so joins and river mouths have no seams. It is all drawn one way, an even colour with a soft edge; *Style → Water* sets the colours and flow streaks. Woods painted under water only show on islands and banks.
4. **Woods and marsh**: dot stipple using jittered dots with per-dot tone. Marsh gets a clear under-wash and a few pools, shaded exactly like lakes, here.
5. **Field parcels**: each field is a soft blurred tint plus faint ruled lines that fade out before its edge. An orchard field gets the wood dots instead, in straight rows along its angle and kept a little inside its edge. A tileable paper-tooth mask (noise plus paper fibres) knocks holes in both, so the ink breaks up like a dry brush. Colours are under *Style → Field parcels* and follow the season. Woods and water are kept in a separate see-through layer from the terrain stage and laid back on top, so fields always sit under them.
6. **Vector ink**: hex field hatching, marsh water dashes and reed tufts (clipped to the marsh outline, kept off its pools), flow streaks (short light dashes along each river line that keep clear of banks and islands), pale roads (tracks first, fainter and softer), bridges and fords, entrenchments and forts (hand-drawn: watercolour earth, loose ditch ticks, wobbly parapet), villages, the edge-tick hex grid (each edge a separate pen stroke: with *Hand-drawn* above 0 the ends wander, the line bows a little, the weight varies and a faint second pass sits beside it), markers and labels.
7. **Finish**: paper grain and mottling, speckles and a vignette over everything, so the ink sits in the paper.

## How the ink plan look is made (js/render-ink.js)
Everything is drawn as vector pen work in map units, so it looks the same at every preview size and export resolution. Pen sizes are on paper: line weights are set in mm. Ridges and smoothing follow the hex size. Every pen line uses the same hand-drawn method as the hex grid. The pen is lifted every so often, so long lines are chains of overlapping strokes. The ends wander, lines bow a little, the weight varies from stroke to stroke, and some strokes get a faint second pass.
1. **Ridges**: each elevation level's hexes are blurred, roughened and traced into outlines. Short downhill strokes (hachures) run round every outline. The spacing is uneven and the start line bows in small festoons. Neighbouring strokes lean the same way. Each level draws one row. Where several levels share a border (a cliff), the rows stack up towards the hill. The lowest level's row stays at the foot, and each level above starts one row further in, nearly touching, so you can count the levels. Stacked rows are a quarter shorter so a cliff stays narrow. Where the levels part into terraces, each row slides smoothly back out to its own outline. All levels share the same roughening noise, so on a cliff their outlines coincide.
2. **Fields and ground**: *Field* hexes become small olive enclosures, and parcels become flat tinted patches with a hand-drawn outline. Ruled textures are thin pen lines. Each village building gets an olive plot behind it, running back from the road. A *Fill area* town gets one olive ground round all its houses instead.
3. **Water**: lakes, big rivers and rivers wider than the single-line setting form one area, filled pale blue with a blue pen bank. Narrower rivers (brooks) are a single blue line. Marsh is reed tufts, short level dashes and dots.
4. **Roads**: a chaussée is two hand-ruled edges with clear paper between them. A road is one line and a track is uneven dashes. Bridges are a paper deck with flared side lines, and fords are dashed.
5. **Buildings, works and forts**: buildings are solid ink, or red with an ink edge. Walls, fieldworks and forts use the watercolour look's hand-drawn earthworks, recoloured in ink and olive.
6. **Trees**: woods are filled with tree symbols on a jittered lattice inside the wood outline. Each tree has a lumpy crown in one of four greens, set slightly off its outline, and a leaning trunk. Lone trees and small clumps sit on open ground. Trees keep clear of roads, water, works and village plots.
7. **Lettering**: labels are set letter by letter with slight tilt, size and baseline jitter. Labels left on the default village font use the ink look's hand-lettering font.

Each slow layer (ridges, water, trees, marsh) is cached and rebuilt only when the hexes, paths or settings it depends on change.
