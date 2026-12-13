# Campaign maps: plan

Goal: a second kind of map in the app, a **point-to-point campaign map**. You pick an area and the app does the work:
it chooses the towns, builds the road web between them and paints the ground in the app's own looks. Hand editing is
a touch-up on top of that, never the main way of making the map. The prototype was `experiments/campaign-map.html` (since removed; it is in the git history).

Decided so far:
* It is a separate mode of the same editor, not a separate page. A map is either a hex battle map or a campaign map.
* The terrain stays on small hidden hexes. They are only a paint surface for woods, water, marsh and hills and have no
  game meaning. The game is the network of points and roads. (The renderer only uses hexes to fill a pixel mask; the
  blur, warp and hill outline steps after it already make the ground look continuous.)
* Rivers edit exactly as on hex maps.
* Roads edit with the same handles, but **a campaign road only runs between two points**. There are no free roads, so
  every road is a game route, and every move is one road (see *Road length band*). Roads off the map edge run to points in a margin outside the sheet.
* A road shaped by hand is kept when the network is generated again.
* Towns and roads are never taken from OSM roads; the web is built from geometry. Rivers, woods and heights from the
  real-world sources are fine as the ground.

## What the two kinds share and what they don't

**Shared as is:** hex maths (for the hidden hexes), `geo.js`, `sources.js`, `coverage.js`, `mvt.js`, `osm.js`
(rivers only), `places.js`, land cover → terrain and elevation → levels (`import.js`), rivers from OSM lines
(`import-lines.js`), the terrain renderer and both looks, rivers, big rivers, bridges and fords, roads and their
classes, labels, the editor (undo, autosave, save and load, export), paper and Extend map, the trace image, the World
tab check layers, the Terrain and Elevation brushes.

**Shared, with a campaign version:**
* Style sizes (see *Style in mm* below).
* The hex size becomes *Terrain detail* (metres), and the grid is always hidden.
* The Location card and the world-map picker show the map's width in km, not metres per hex.
* Levels: up to 4 automatically (battle maps stop at 3).
* Rivers: *As they are* by default, and ditches and streams left out.
* OSM kinds: rivers only.
* The New map dialog and the tool rail.

**Hex battle maps only:** the visible grid, hex markers, rivers along hex edges, villages with buildings, lone
buildings, forts, entrenchments, fields and orchards, the random battlefield generator, road snapping to hex centres.

**Campaign maps only:** choosing the points, building the road web, road shapes, `doc.network`, point drawing, km or
step badges, the Network card, point and road editing rules, *Make battle map here*.

## The map file

A campaign map is an ordinary map file with two additions:

```
doc.kind = 'campaign'            // missing = 'hex'
doc.network = {
  v: 1,
  params: { spacing: 15, give: 3, keys: 6, bend: 118, degree: 3.6, meander: 1.5 },  // km, km, count, °, roads a point, 0–3
  show: 'none' | 'km',            // what the road badges show
  nodes: [{ id, name, lat, lon, x, y, key, pinned?, pop, code }],   // id = GeoNames id; x, y in map units
  edges: [{ id: 'c<a>-<b>', a, b, major, km, dist, band? }],  // a, b = node ids, a < b; km along the road, dist town to town
  edits: {
    removed: [id],                // points clicked away; the gap is refilled
    pinned: [id],                 // places that must be points
    key: { id: true | false },    // key town set by hand
    names: { id: 'name' },        // renamed points
    moved: { id: [x, y] },        // points dragged off their real place
    links: { 'a-b': 'add' | 'remove' },  // roads forced in or out
    major: { 'a-b': true | false },      // chaussée or road set by hand
    labels: { id: [dx, dy] },     // names moved by hand
  },
}
```

* The terrain detail is not stored: it is the hex size × √3 × `geo.mpu` (`MM.Campaign.terrainM`), and setting it
  sets the hex size (`setTerrain`). Storing both could only let them disagree.
* The roads themselves are in `doc.roads`, one per edge, with the edge's id and `net: true`. Their points are the
  road's shape, so there is one place for it, the shared road drawing, bridges and verges just work, and the renderer
  redraws only the ground round roads whose id changed. A road the user has reshaped gets `hand: true`.
* A generated road's line (about 60 points) is thinned to the points that keep it within 0.15 mm of it, about 12 a
  road. The renderer draws a smooth curve through a road's points anyway, so it looks the same, the file is smaller
  and a road has a handful of handles to drag. A road's width is kept while its class stays.
* The nodes are saved with their names and places, so a campaign map opens and renders without the GeoNames tiles.
  Only generating again needs them. Whether a point is on the sheet is not stored, since a paper change can move it.
* `MM.shiftContent` (Extend map) moves `network.nodes` and `edits.moved` with the rest. `loadDocText` calls
  `MM.Campaign.normalize`, which fills in a campaign map's network and drops `kind` and `network` from any other map.

## Generating the network

A new file, `js/campaign.js`, with no DOM so Node can run it (like `import.js`). It takes the prototype's code, cut
into pure functions that are given their settings instead of reading the page:

1. `choosePoints(places, params, edits, bounds)`: key towns (largest places on the map, kept apart, plus margin
   places as big), then every real town biggest first, then the gap fill for villages, then a village gives way to a
   real town close by. `removed` places are never chosen, `pinned` ones always are, `key` overrides the choice.
2. `buildNetwork(nodes, params, edits)`: triangulate, drop long and blocked links, no dead ends, one connected web,
   cap the roads per point, thin by detour, mark major roads between neighbouring key towns. `links` forces roads in
   or out before thinning (a forced road is never thinned), `major` overrides the marking, and a road with
   `hand: true` counts as forced.
3. `roadShape(edge, ground, rivers, net, params)`: the meandering line, seeded by the two towns' ids.
   * The ground is read from `doc.hexes` and the levels, i.e. the terrain as drawn, brush edits included, not from
     the raw land cover. Rivers are `doc.rivers`.
   * A road's shape depends on its neighbours too, so a regenerate reshapes every road that is not `hand`, not only
     the ones whose towns changed.
4. `applyNetwork(doc, plan)`: writes `doc.network` and replaces the `net` roads in `doc.roads`, keeping `hand` ones.
   Km is the length of the drawn line; `dist` is the straight line between the towns, which the band is about.
   One undo step.

Places come from `MM.Places.settlements`, which needs a `margin` option: the campaign needs about 1.5 × spacing round
the map, not one hex. The prototype's own script loader, tile naming and river reader go.

## Drawing

* **Terrain:** the shared renderer, unchanged, on the hidden hexes.
* **Points:** a new step in `render.js` (and `render-ink.js` for the Ink look) after roads: a dot in the town red, a
  ring round key towns, names through the label system so they follow the Style tab and export. Names are placed to
  stay clear of roads, dots and the sheet edge, as in the prototype. Points in the margin get no dot or name.
* **Badges:** km half way along each road, in the export too, set by `network.show`.

### Style in mm

The style's sizes are measured in hex radii. On a battle map that is right. On a campaign map the hex is only the
terrain detail, so changing it must not change the look. Two kinds of size:
* **Shape sizes** (forest and marsh smoothing and warp, hill simplify and wobble) exist to hide the hexes. They stay in
  hex radii.
* **Mark sizes** (tree dots, slope dots and band, marsh dashes, road width and verge, river widths, label sizes, town
  dots) become mm on paper. A campaign map stores them as on a 42 mm reference hex, so the Style tab's sliders keep
  their meaning, and `MM.renderMap` converts them for the current terrain detail (the prototype's `makeDoc` does this
  by hand, with a factor of 0.6 for the finer campaign textures).

## Editing

| Thing | On a campaign map |
|---|---|
| Rivers, big rivers, bridges and fords | As on hex maps. Rivers no longer snap to hex corners. |
| Terrain and Elevation brushes | As on hex maps; they paint the hidden hexes. Roads keep their shapes until the next regenerate. |
| Road: drag a middle point, add or delete one | Allowed; the road becomes `hand`. *Reset shape* hands it back to the generator. |
| Road: drag an end | Only onto another point, which reconnects the road (an `add` and a `remove` link). |
| Road tool | Starts and finishes on a point, or nothing is kept. Adds a link. |
| Road: Del | Removes the link (`remove`). Warns when it splits the web in two. |
| Road: Chaussée / Road | Sets `major`. |
| Road panel | From and to, km (town to town and along the road, flagged when outside the band), class, *Reset shape*. |
| Point: click | Selects it. Panel: name (rename), key town, pinned, population and kind, lat/lon, its roads with km, *Remove*. |
| Point: drag | Moves it (`moved`); its road ends follow. The name can be dragged on its own, like a village label. |
| Point: Remove / Del | `removed`: the gap is refilled and the roads rebuilt. |
| Adding a point | With the Settlements layer on, click a place to pin it. |
| Labels | As on hex maps. |

The tool rail on a campaign map: Select, Elevation, Terrain, Road, River, Big river, Bridge / ford, Label, Trace.
Hidden: Field, Entrenchment, Village, Building, Fort, Marker.

## The World tab

The same cards, plus **Network** after *Rivers & roads*:
* The settings: spacing, give or take, key towns, bend, roads a point, meander, badges.
* *Preview*: the web drawn over the view canvas (lines and dots, no full render) while sliders move, like the
  rivers preview. The hover shows a point's roads with km.
* Statistics: points on the map, key towns, roads, major roads, km min / median / max, roads a point.
* *Apply network*, one undo step, which renders the map.
* *Reset edits*: forget removed, pinned and forced links (with a count of each).
* When the GeoNames tiles are missing, it says how to build them, like the Settlements layer.

Changes elsewhere on the tab: the Location card shows the map's width in km and the terrain detail; the Rivers card
defaults to *As they are*; levels go up to 4. Changing the terrain detail makes the land cover and heights by hex
stale (the existing fit check), so they are read again, mostly from the browser cache.

## New map

The dialog first asks: *Hex battle map* or *Campaign map*. A campaign map asks for the paper, the ground width in km
(or a place and a width, through the world-map picker) and the terrain detail (1000 m by default). Then it places the
map, so the World tab's cards are ready.

## Make battle map here

From a point's panel: a new hex map centred on the point at 450 m a hex, with its location set, so the World tab can
read the heights, land cover and rivers straight away. The campaign map keeps a link to it by file name in the node
(later: open it from the point).

## Order of work

Each step leaves the app working and the prototype still runnable until step 4.

1. **`js/campaign.js`**: the generation as pure functions, run from Node on a real area. Checks: one connected web,
   no dead ends, roads a point near the setting, the same result twice from the same input, `removed` and `pinned`
   honoured. **Done**, see *Step 1* below.
2. **The file:** `doc.kind`, `doc.network`, roads with `net` and `hand`, loading, Extend map. **Done**, see *Step 2*
   below.
3. **Drawing:** points, names and badges in both looks; style in mm. **Done**, see *Step 3* below.
4. **New map and the Network card:** generate, preview, apply. **Done**, see *Step 4* below. The prototype stays
   for now: `tools/check-campaign.js` still compares against it.
5. **Editing:** the road and point rules above, *Reset shape*, *Reset edits*. **Done**, see *Step 5* below.
6. **Make battle map here.**

## Step 1: the generation in `js/campaign.js`: done

`MM.Campaign`: `choosePoints`, `buildNetwork`, `shapeRoads` and `plan`, which runs all three and returns the points
and roads in the file's terms (road ids `c<a>-<b>`, ends as GeoNames ids with the lower id first, the road's line
from that end, km from the drawn line). `opt.shapes: false` gives straight roads for a quick preview. All the edits in
*The map file* are honoured, and roads in `doc.roads` with `net` and `hand` keep their shape. The ground is
`doc.hexes` (terrain and levels) and `doc.rivers`. `MM.Places.settlements` takes a `margin` now.

Against the prototype: the places are taken in a fixed order (score, then id), so ties between the many villages of
unknown size never depend on load order. Otherwise the code is the prototype's, minus the page.

`node tools/check-campaign.js` runs it on four areas (Zamość ±50 km, Brabant ±40 km, the Alps round Bormio ±40 km,
Lombardy ±60 km at 8 km spacing) and checks 21 things on each: one connected web, no dead ends, roads a point, the
same result twice and from shuffled places, every edit, hand-shaped roads, roads skirting woods, and **exactly the
prototype's points, roads, major roads and road shapes**, on bare ground and on ground with woods, marsh, lakes,
hills and rivers (the prototype's code is read from `experiments/campaign-map.html`, so that check goes when the
prototype is retired). All 84 pass.

Times (Node, one run): Zamość 153 points, 273 roads, 0.5 s with shapes; Brabant 0.4 s; Alps 0.3 s; Lombardy 578
points, 1054 roads, 2.4 s (1.7 s without shapes). The gap fill now only updates the cells a new point can change,
which took Lombardy's point choice from 2.2 s to 0.9 s with the same result.

Seen on the way, as the prototype does it, to look at later:
* **Key towns at small spacing.** Key towns are kept 1.6 × spacing apart, and major roads only join key towns within
  3.4 × spacing. At 8 km spacing, Monza (15 km from Milan) becomes a key town, and the six key towns get only 2 major
  roads between them. Both distances should probably follow the map's size or the key towns' own spread, not the
  point spacing.
* **Margin key towns in sparse areas.** A margin place becomes a key town when it is as big as the smallest key town
  on the map. Round Bormio the key towns on the map are small, so 9 margin towns qualify (15 in all).
* **Live preview speed** on dense maps: 1.7 s without shapes is too slow for slider dragging. The rest is the gap
  fill's search over all places and the thinning's detour searches.

## Step 2: the map file: done

In `js/campaign.js`: `setup` (makes a new map a campaign map over a given width of ground, 1000 m terrain, grid
hidden), `applyNetwork` (writes a plan into `doc.network` and `doc.roads`, keeping the edits and any road that is not
the network's), `regenerate` (plan and apply with the doc's own settings and edits), `normalize` (on loading) and
`terrainM` / `setTerrain`. `js/styles.js`: Extend map moves the points and the points moved by hand. `js/app.js`:
loading calls `normalize`. `index.html` loads `js/campaign.js`.

`node tools/check-campaign.js --file` checks an A3 map 100 km across round Zamość (12 checks): set up, generated (123
points, 220 roads), every road on its two points with its edge's class, roads thinned from 62 to about 12 points and
at most 0.157 mm off the generated line, saved and loaded unchanged, a partial network filled in, a hex map stripped
of it, Extend map moving points, roads and moved points together, and generating again over a road reshaped and
widened by hand and a road made a chaussée by hand. The file is 85 KB (network 32 KB, roads 50 KB).

In the app: a campaign map made in the page (0.1 s to generate) loads through the normal path with no errors and
draws its roads as smooth curves meeting at the points. The roads are still hair-thin and there are no town dots;
that is step 3.

## Step 3: drawing: done

**Style in mm.** `MM.Campaign.renderDoc(doc)` is what the renderers draw: on a campaign map the mark sizes
(`MARK_KEYS`: slope band and dots, tree dots, marsh dashes, road width and verge, label size, hachure length) are read
as on a 25 mm reference hex (`REF_HEX_MM`, the prototype's textures) and converted for the real hex. Smoothing, warp
and hill shape stay in hexes. `setup` gives a campaign map its own starting values (`STYLE`: 1.6 mm slope band,
1.1 mm roads, 0.5 mm verges, as in the prototype), and `setTerrain` rescales river widths so a finer terrain keeps
roads and rivers as wide on paper. `markScale(doc)` gives the renderers the reference hex for marks they size
themselves: bridges (`render.js`) and the Ink look's lone trees. Other marks sized in hexes inside the renderers
(flow streaks, fords' dashes, marsh pools) are still in terrain hexes; none looked wrong on the test map.

**Points.** `drawNetwork` in `render.js` (shared with the Ink look through `MM._render`), after the markers and
before the labels: the badges (km or steps half way along each road, `network.show`), a dot for each point on the
sheet (town red, dark edge, a ring round key towns), then the names. `MM.Campaign.placeNames` (no DOM) places each
name on the side of its dot that hides the least, as the prototype did, with road samples filed in buckets (8 ms for
53 names); a point with `labelDx` / `labelDy` keeps its name where it was put. Sizes are new style keys in mm:
`netDot` 0.75, `netKeyDot` 1.2, `netLabel` 2.5, `netKeyLabel` 3.4, and `netHalo` (the pale halo round names). The
Ink look draws the dots in its roof red edged in ink and the names in its hand lettering on a paper halo.

**Fixed on the way:** the Ink look's hachures crashed on hill contours shorter than their smoothing window (a
wrap-round index went negative). Tiny campaign hexes made such contours; a battle map could have hit it too.

Checks (`--file`, 8 more): marks come out at 1.1 mm roads, 1.6 mm slope band, 0.5 mm verges; shape sizes and hex maps
untouched; 500 m terrain keeps roads and rivers as wide; a name for every point on the sheet, key towns first and in
capitals, none overlapping, off the sheet or over a dot; a name moved by hand stays. 104 checks in all pass.

In the app: the A3 map round Zamość, 100 km across, with land cover, heights (50 m levels, top level 3) and rivers
read in, and the network generated over them. Both looks draw without errors: towns, rings, names, step badges,
bridges, woods, hills and rivers at campaign scale. A 200 dpi export renders in 6.4 s (watercolour) and 1.4 s (Ink).

## Step 4: New map and the Network card: done

**New map** (File → New map…) starts with *Kind*: *Hex battle map* (as before) or *Campaign map*. A campaign map asks
for the paper, the ground across (km, 100 to start) and the terrain detail (1000 m), then *Pick the area…* opens the
world map with the frame that many km across, on the current map's centre when it has one. The frame says how many
km it covers instead of metres per hex, and zooming sets the width. *Use this area* makes the map (`setup`), opens
the World tab's Network card and runs **Make the whole map**. Cancelling leaves the current map alone. A hex map made
from a campaign map gets the battle map's grid, roads and slope band back.

**Network card** (World tab, campaign maps only, in `js/network-panel.js`, added through `MM.GeoPanel.addCard`):
* *Make the whole map*: fetches land cover, heights, rivers (rivers and canals only) and the settlements at once (each
  source tried three times), reads them into the saved middle layers, applies terrain, levels, rivers and the network:
  one undo step. It can be stopped. A 100 km map round Waterloo: 3584 terrain hexes, 101 rivers, 142 points (62 on
  the sheet), 251 roads, in about 20 s, mostly WorldCover.
* The settings (spacing, key towns, bend, roads a point, meander, km a step) as numbers saved with the map, and *Roads
  show* (nothing, km, steps).
* *Preview*: what Apply would change, over the map: new roads and points in blue, roads and points it would take away
  in red. Straight roads, so it follows every change (0.1 s on a 100 km map).
* The numbers: points on the map, key towns, roads, chaussées, roads a point, the spread of road lengths; and what
  Apply would change. *Apply network* (one undo step) and *Reset edits* (with a count).
* The hover over a point: its name, size, and its roads with km and steps.

**The other cards on a campaign map:**
* Location: *Ground across (km)* and *Terrain detail (m)* instead of metres per hex, and no *Remove location*.
  Changing the centre or the width drops the points and roads (`dropNetwork`; the settings and edits stay), since
  they were laid out on the old ground. The picker keeps the terrain detail.
* Land cover → terrain: cropland stays clear (`terrainPlan(…, { fields: false })`).
* Elevation → levels: the automatic step keeps the map within levels 0–4 (`autoStep(hd, 4)`).
* Rivers: *As they are* by default, widths in mm on paper (river 1.2, canal 1, streams and ditches left out), kept
  apart from a battle map's choices. Auto fetches rivers and canals only.

**Elsewhere:** the tool rail hides Field, Entrenchment, Village, Building, Fort and Marker; the Map tab has no hex
size, orientation or grid offsets (it points to Location); the Style tab hides Field parcels, Fieldworks and Hex grid
& markers, has a *Campaign points* group (dot and name sizes in mm, halo), and its sliders centre on the campaign's
own starting values; *Reset to default* keeps them.

**Fixed on the way:** a World tab card built open fires its toggle a moment later; when a newer build had replaced it
meanwhile, the old card's event switched the open card back. Opening a card from code right after a rebuild hit it.

Checks: 3 more in `tools/check-campaign.js` (cropland clear on campaign maps, 4 levels, `dropNetwork`); 107 in all
pass. In the app: New map → Campaign map → Waterloo → Use this area made the whole map; spacing 10 km previewed 163
new and 73 gone points, Apply made 123 points on the sheet and 413 roads, and two undos went back to 14 km; a new hex
map from it had ticks, battle-map roads and every tool, and undo brought the campaign map back. No console errors.

## Step 5: editing: done

**The rules** are in `js/campaign.js` (no DOM, checked in Node): `movePoint` (the road ends follow), `rename`,
`placeName` (`edits.labels`, a name's left end and middle line from its point), `setMajor`, `setSteps`, `reshaped`
(a road's line changed: `hand`, km from the line), and, after which the network is generated again, `removePoint`,
`pin`, `setKey`, `removeRoad`, `addRoad` (a drawn road: its link forced in, its line kept), `reconnect` (an end
moved onto another town) and `resetShape`; plus `pointAt`, `splits` (would taking a road away cut the web) and
lookups. Edits applied at once keep `network.made` up to date, so the Network card does not ask to apply them.

**In the editor** (`js/app.js`), on a campaign map with the Select tool:
* Towns and their names are picked first (names where the map draws them, in the current look's font). A town's
  dot drags the town; its name drags the name; both are previewed on the view and drawn on drop. **Del** removes the
  town. The panel: name, *Key town*, *Always a point*, size, kind and place, its roads with km and steps, *Back to its
  place*, *Name back in place*, *Remove*.
* A network road: its middle points reshape it (they do not snap); its ends snap to towns, and dropped on another
  town join the road there (dropped elsewhere they go back, with a hint). It cannot be dragged as a whole. **Del** on
  a point of it removes the point; on the road, takes the road away (a confirm when it would split the web). The
  panel: from and to with km, *Chaussée* / *Road*, width, steps with *Auto*, *Reset shape*, *Delete road*.
* The Road tool snaps to towns only and keeps a road only when it starts and finishes on two towns with no road
  between them yet; otherwise the hint line says why.
* With the Settlements layer on, a settlement that is not a town can be selected and made a point.
* Edits that change which towns and roads there are generate the network again with the settlements
  (`MM.NetworkPanel.regenerate`), as one undo step with the edit; if the settlements cannot be loaded the edit is
  taken back.

Checks: 14 more in `tools/check-campaign.js` (each edit, then the network generated again: moved and renamed towns,
moved names, chaussée and steps, a reshaped road and Reset shape, a town removed, a settlement pinned and made a key
town, roads taken away, drawn and reconnected, `splits`); 121 in all pass. In the app, on the 175 km map, through
the editor's own mouse and key handlers: selecting and dragging a town (its road ends follow, one undo step),
dragging its name, reshaping a road, dragging a road's end onto another town (rebuilt, one undo step) and onto
empty ground (back, no undo step), **Del** on a town and on a road, the class and steps from the panel, drawing a
road between two towns and refusing one that does not end on towns, making a settlement a point (undo and redo),
*Key town*, *Back to its place*, *Name back in place*; both looks draw a moved name. No console errors.

## Graph view (after the band)

Editing on the painted map is slow: every change that alters towns or roads reshapes the roads and repaints. So the
Network card has a **Map / Graph** switch (not a tool). In graph view:
* **The view**: the cached terrain (washes, woods, water, hills; no roads or names: `MM.cachedTerrain`) under a light
  paper wash, and the graph drawn by the World tab's layer pass (cached per view): roads straight, coloured by the
  band (grey, amber too long, red too short, purple chaussées, dashed off the sheet), km pills where there is room,
  towns sized by importance (key towns ringed, set by hand ringed in blue, off the sheet hollow), names where there
  is room, settlements not chosen as faint dots when neighbouring towns are 150 px apart on screen, towns taken off
  by hand always, as rings. The hover gives a town's roads or a road's km and band.
* **The map is paused** (`doRender` asks `MM.NetworkPanel.graphOn()`).
* **The card**: the settings (a change rebuilds the network at once without road shapes, `applyStraight`, about
  0.3 s on a 175 km map, one undo step), roads within the band, towns, key towns, chaussées, how many roads each town
  has, the roads outside the band (click one to centre the view on it), Reset edits.
* **Editing the graph only** (`app.js`, Select tool; the other tools are off and nothing of the painted map can be
  picked, `graphPick`): drag a town (`graphMove`), **Shift**-drag from a town to another (`graphConnect`), **Del** on a
  road (`graphDisconnect`) or a town (`graphRemoveTown`: back among the settlements, never chosen again unless added
  back), double-click a settlement or *Add town* (`graphAddTown`: kept, no roads until joined). Each is local (nothing
  generated again), recorded in the edits (so settings that make the network again keep it) and one undo step.
  Roads made or moved are straight and marked `unshaped`.
* **Confirming**: switching back to Map, saving or exporting runs `finish()` → `C.shapeNetwork`, which draws the
  lines of the `unshaped` roads only, among the network as it stands (no town or road changes), then paints once. A
  map saved with straight roads gets them drawn when it is next painted.

Then: settlements that are not towns can be dragged too. Shift-drag from or to one makes it a town and joins it
(both ends if both are settlements), and a plain drag makes it a town and moves it (once it really moves; a click
only selects it); each is one undo step. Real towns not chosen show (and can be picked) from 70 px between towns on
screen, villages from 150 px, towns taken off by hand always (`candidateShown`). Moving the mouse in graph view shows
the names within 60 px of the cursor dimly, nearest first, the one under it darker, skipping names the graph already
shows and any that would overlap one shown (`namesNear`, drawn on the view's overlay, not in the cached graph); the
hover box is one line (name, size, roads).

Checks: 10 more in `tools/check-campaign.js` (the straight network gets its lines with nothing changed; moving a town
marks and redraws only its roads; joining, a second join doing nothing, a road taken away, a town taken off with its
roads, added back with no roads, the network counting as made with these edits, and settings keeping the graph
edits). In the app, through the editor's handlers: moving a town (the painted map untouched), Shift-drag joining,
Del on a road and on a town, the ring brought back by double-click, map tools refused, and switching back keeping
the same towns and roads while drawing all their lines.

## Road length band (after step 5)

Movement is point to point: a unit moves from town to town, every road is one move. So steps (road km ÷ km a step)
repeated what the network already says, and they are gone (`kmStep`, `steps`, `edits.steps`, the panel's Steps row,
the steps badges; a map made with them loads with km badges). What matters instead is that roads are about as long as
each other. Before, at the old 14 km spacing, roads ran 7 to 21 km town to town (shortest to longest about 3×), from
rules set in multiples of the spacing: real towns allowed 0.5 × spacing apart, villages 0.72 ×, gaps filled from
0.6 ×, roads up to 2.1 ×.

Now `spacing` is the road length aimed at and `give` the tolerance (15 ± 3 by default; `band()` gives 12–18 km):
* **Towns:** none closer than the band's low end, real towns included (biggest first, so the larger of two close
  places wins). Towns set by hand (a key town, *Always a point*) are placed first but never push out a bigger place:
  a place only keeps its distance from towns at least its size or chosen by the rules, so both stay and the short
  road is flagged. (A village made a key town by hand next to Zamość had squeezed Zamość out.) A key town set by hand
  does not take one of the `keys` places. *Reset edits* now also gives back roads reshaped or drawn by hand. Empty circles wider than high end ÷ √3 get the
  best place near their centre. Then the **long gaps**: neighbours in the triangulation more than the high end apart,
  with no town on the line between them, get the best place near the middle that keeps the low end from every town,
  pass after pass until none is added.
* **Roads:** only roads within the band are built; a town that would be a dead end gets its next shortest road up to
  1.5 × the high end, and the web is joined into one as before. A road outside the band is flagged (`edge.band`:
  'long' or 'short').
* **Shown:** the Network card counts the roads within the band ("202 of 203 roads within 12–18 km (1 longer, in
  orange)") and the preview draws the ones outside it in orange; town and road panels and the hover give each road's
  km town to town and flag it (`roadDist`, `bandOf`, from the towns as they stand, so moving a town shows at once).

Measured (straight line, roads touching the sheet), 15 ± 3: Waterloo 100 km 33 towns, 100% of 83 roads within the
band; Zamość 100 km 99% of 69; Lublin–Zamość 175 km 100% of 195; Bormio (Alps) 98% of 58; medians 14.3–14.8 km.
15 ± 2 holds 87–93% and leaves the web thin (about 2.7 roads a town); 10 ± 2 holds 87–100%, 25 ± 4 94–100%. So
about ±20% is what real settlements allow. There are fewer towns than before at the same number: the old spacing
undershot (median road about 11 km at "14"). Left as it is: small patches (0.7–4% of the sheet, most in the Alps)
more than 11 km from any town, where settlements exist but every one is within the low end of a town already chosen.

`tools/check-campaign.js` now checks the band on its four areas (no two towns closer than the low end, at least 95% of
roads within it, the rest flagged and long) instead of comparing with the prototype, whose rules the generator has
left; 109 checks pass.

## Export memory (after step 4)

An export froze the browser and saved an empty map, and the map on screen went blank. Not reproduced in the app's
own browser pane (4.3 GB of heap), but the export kept far too much in memory, which fits both symptoms:
* The renderer cached the export's terrain like a preview size: its canvases and working fields (about 0.4 GB for a
  200 dpi A3 sheet) stayed in memory, and the view's own fields were dropped. After two exports the page held about
  1.6–1.9 GB. Exports now draw with `MM.renderMap(doc, k, { once: true })`: nothing of them is kept, and the view's
  cache is untouched (after a 300 dpi export the view is still cached and a colour change still only repaints).
* The cached terrain canvases could live on the graphics card, where the browser wipes them under memory pressure:
  the map then shows blank until the terrain is drawn again. They are kept in memory now (`willReadFrequently`).
* A canvas the browser could not fill comes back empty without an error. The export now checks the map it drew and
  says the browser ran out of memory (try a lower dpi) instead of saving an empty file; it also frees its two large
  canvases straight away, and the view redraws when the browser gives a wiped view canvas back.
Then an export of a bigger map (A3, about 175 km round Zamość and Lublin, 14,749 terrain hexes, 156 points on the
sheet) came out with roads, bridges and names but no terrain, after a minute or two. Reproduced in the pane at
200 dpi, and three causes found:
* **Scratch canvases piled up.** A render makes a dozen full-size scratch canvases (a mask per wood, water, marsh and
  hill level, road layers). Their pixels live outside the script heap, so the browser frees them only when it gets
  round to it; at 200 dpi the terrain canvas could then not be made and came out transparent, with no error. They
  are freed as soon as they are used now (`free()` in `render.js`, and in the Ink look's rasters), and a terrain
  canvas that came out transparent raises an error instead.
* **Bridges took 4.4 s on every render**, at any size: every road point was measured against every point of every
  river whose box it fell in. River segments are filed in buckets now, so a point only measures the segments near
  it: 0.02 s. On five battle maps (Waterloo, Namur, Wavre, Ligny, Austerlitz) the bridges and the water test over
  240,000 points each are exactly as before.
* **Verges took 15 s at 200 dpi**: a blur filter on every road's stroke is a full-canvas blur pass per road. The
  bands are now drawn sharp and blurred once (on Waterloo the mask differs only where roads overlap at junctions,
  0.3 of 255 on average).
Also, a campaign map's roads and rivers were cut into points a tenth of a millimetre apart, the step following its
tiny hexes; they now take the battle map's step on paper (about 1 mm, `densePaths` by `markScale`).

On that map: a view render 6.3 s → 1.4 s, a 200 dpi render 27 s → 7 s (6.7 s of it terrain), and the 200 dpi export
has its terrain (no white left; woods and water where they belong). `stats.stages` now gives each layer's time.
The export still blocks the page while it draws.

## View speed (after step 4)

Zoomed in, panning and even moving the mouse lagged; zoomed out it was better. The view redraws on every mouse move
(cursor readouts), and each redraw scaled the whole map image with the best smoothing: about 20 ms a frame once the
map fills the window (zoomed out, it covers less of it). A campaign map invites zooming in far, to read its small
names. The sheet as the view shows it is now kept in a screen-sized canvas and drawn again only when the view or the
map changes, and while the view moves (wheel, pan) the map is scaled with cheaper smoothing, then drawn sharp once
it rests (180 ms). On the 175 km map at 4×: a hover frame about 25 ms → 5.5 ms, a zoom step about 30 ms → 8 ms.

## Risks

* **Render time.** A 100 km map at 1 km detail is about 10,000 hexes, and the prototype's renders block the page for
  seconds. The per-pixel field work grows with paper size, not hexes, so measure at the preview scale first.
* **Road shapes on regenerate.** Reshaping every road that is not `hand` keeps the web tidy but means a small edit can
  move roads far away. If that annoys, keep shapes for roads whose towns and neighbours did not change.
* **GeoNames is today's data.** Town sizes are modern; a place that was important in 1800 may be small now. `pinned`
  and `key` are the way round it for now.

## Open questions

* ~~Should steps depend on terrain?~~ Steps are gone: every move is one road (see *Road length band*).
* Should points carry game data (fortress, supply, depot)?
* Points not in GeoNames (an inn at a crossroads): allow custom points?
* Should the area-movement map (`experiments/area-watercolour.html`) be a third kind on the same base?
