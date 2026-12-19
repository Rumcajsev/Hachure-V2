# Imperial Survey — Art Direction & Implementation Plan

> **Moved out of the repo (19 Dec 2026):** the reference scans in `docs/references/` and the prototype pages in `experiments/` linked below are no longer in the project. Copies are in the `Hachure V2 archive` folder next to it, and they remain in git history up to commit `e782486`.

**Next pass — 01 Dufour relief.** Build an interlocking oblique-lit Dufour hachure engine from real Hachure hex elevation data (starting on the Rivoli or Staff example) and compare 1:1 against [Dufourkarte_Brienz.jpg](references/imperial-survey/Dufourkarte_Brienz.jpg) and [Waterloo_Alison_1852.jpg](references/imperial-survey/Waterloo_Alison_1852.jpg).

---

## Visual direction

**Imperial Survey** is Hachure's 19th-century engraved cartography look — sitting historically between **Watercolour** (late-18th-century hand-painted manuscript) and **Staff** (mid-20th-century contour survey).

The guiding craft principle is **one engraved master copperplate, three period printing variants**:
- Every terrain type, elevation slope, road class, waterway, marsh, field parcel, fort, and settlement must read cleanly in **pure monochrome ink alone**. Colour never replaces linework; it only adds period character and faster scanning.
- At sheet size, the map reads through sculptural north-west-lit relief, crisp white road ribbons, engraved water-lining, and authoritative serif/italic lettering.
- At print size (200–300 dpi), individual tapered burin hachures, clustered miniature trees with cast ground shadows, fine cross-hatched roofs, and subtle rag-paper tooth reward close inspection.

### Locked decisions
| Dimension | Decision |
|---|---|
| **Style name & prefix** | **Imperial Survey** (`look: 'imperial'`, style key prefix `imp`) |
| **Relief** | **Dufour oblique-lit hachures** (NW illumination: rich dark SE faces, delicate airy NW slopes, open white crests and valley floors) |
| **Printing variants (presets)** | **Copperplate (B&W)**, **Hand-Tinted**, **Chromolithograph (4-Plate)** — all sharing the same engraved grammar, with every colour editable underneath |
| **Woods** | **Miniature engraved trees** (organic clustered crowns & mixed conifers with cast ground-shadow ticks — open to refinement in Pass 02) |
| **Paper patina** | **Lightly aged rag paper** — warm ivory-cream with subtle tooth and gentle edge warmth, crisp and archival (not dark or heavily distressed parchment) |
| **Map kinds** | Full support for **Hex (Battle)**, **Area**, and **Point-to-Point (Campaign)** per [style-contract.md](style-contract.md) |

### Standing Craft Rule — Copperplate Linework (Applies to ALL Features)
**Never draw clinical, CAD-uniform vector strokes** anywhere in Imperial Survey — not on fields, parcels, hedges, marshes, water-lining, roads, walls, forts, borders, or grid ticks. Every engraved mark across every feature must feel cut by the same 19th-century burin on one copperplate:
- **Finer hairline gauge:** Match the delicate stroke scale established in Pass 01c hachures and Pass 02b woods; secondary textures sit back into the paper tooth rather than sitting on top as thick overlays.
- **Subtle hand tremor & organic flow:** Gentle micro-waver along strokes — never mathematically ruler-straight vector segments or rigid architectural hatch grids.
- **Burin pressure breathing & tapered ends:** Slight width and ink-density variation along each cut, with pointed/feathered entry and exit ends instead of blunt constant-width round-capped sticks.
- **Natural ink breaks, not mechanical dashes:** Replace uniform CAD dash-dot cadences with organic thinning/pausing ink and varied irregular micro-marks (uneven dots, broken curls/ticks — never identical stamped geometric circles or `c`-arcs).
- **Shared engraving primitives:** Prefer reusable copperplate stroke helpers so every upcoming pass (fields, orchards, marshes, hydrography, roads, settlements, fortifications, grid) inherits this line quality automatically.

---

## Reference library

Five public-domain 19th-century historical scans are stored in `docs/references/imperial-survey/`. Open them at full resolution before starting each pass to judge stroke density, spacing, ink contrast, and tone.

| Map | Era & Tradition | Where to look | What to carry forward |
|---|---|---|---|
| [Dufourkarte — Brienz](references/imperial-survey/Dufourkarte_Brienz.jpg) | Swiss *Topographische Karte der Schweiz* (1:100,000, 1845–1865) | *Brienzer Berg*, *Hofstetten*, Lake Brienz shoreline, *Aare Fl.* valley | **Gold standard for Copperplate B&W & steep Dufour relief.** Interlocking curving hachure bundles with zero onion-ring seams; dramatic NW light / SE velvet shadow; evenly spaced concentric lake water-lining widening slightly offshore; crisp white double-lined roads cutting cleanly through dark slopes; Didone bold town labels, italic river/ridge labels, hollow open-serif region letters (`H ... a`). |
| [Battle of Waterloo (Alison / Johnston)](references/imperial-survey/Waterloo_Alison_1852.jpg) | British engraved battle atlas (W. & A. K. Johnston, 1852) | *Bois de Paris*, *Bois d'Ohain*, *Hougomont*, *Mont St Jean*, rolling Belgian slopes | **Gold standard for gentle battlefield hills & miniature engraved trees.** Soft feathery copperplate hachures that fade smoothly into clean white hilltops (essential for 0–5 hex terrain that is gentler than the Alps); organic clustered miniature trees with soft edges and ground shadows; shadowed double-line chaussées (*To Brussels*, *To Charleroi*); crisp walled farms and battle-map typography. |
| [Wildkarte — Zürich](references/imperial-survey/Wildkarte_Zurich_1850s.jpg) | Johannes Wild, *Topographische Karte des Kantons Zürich* (1:25,000, 1843–1851) | *Zürich* lakefront, *Limmat* & *Sihl* channels, *Hottingen* & *Fluntern* slopes | **Gold standard for the Hand-Tinted variant.** Lightly aged warm ivory rag paper; pale powder-blue water wash stronger near banks; crisp carmine-red building blocks; soft celadon-green washes over gardens/woods; fine dark engraved roads, plots, and delicate italic place names. |
| [Siegfriedkarte — Klingnau](references/imperial-survey/Siegfriedkarte_Klingnau_1890.jpg) | Swiss *Topographischer Atlas* (1:25,000, c. 1890) | Braided *Aare* channels & islands, *Klingnau*, *Leuggern*, *Gippingen* | **Gold standard for 3-plate Chromolitho ink separation.** Razor-sharp plate discipline: Black for towns/roads/trees/labels, Burnt Sienna for slopes & escarpment hachures, Prussian Blue for braided river channels and delicate concentric blue water-lining around islands. |
| [Austrian 3rd Survey — Leipzig](references/imperial-survey/Austrian_3rd_Survey_Leipzig.jpg) | Austro-Hungarian *Generalkarte von Mitteleuropa* (1:200,000, 1890s) | *Leipzig*, *Lützen*, *Altenburg*, *Zeitz*, Elster/Mulde river plains | **Gold standard for Chromolitho 4th-plate tints & Campaign / Area sheets.** Muted flat sage-green wood tint sitting lightly over brown-sepia hachures; crisp vermilion-red main roads; dense multi-tier town symbols and legible engraved hierarchy across broad theatre maps; ideal subtle rag-paper aging. |

---

## Lessons from the initial concept sketch

The quick concept study in [experiments/imperial-survey.html](../experiments/imperial-survey.html) validated the overall architecture (Dufour relief + 3 printing variants + water-lining), and exposed four specific craft gaps to solve systematically across the passes below:

1. **No onion-ring banding in hachures:** Stepping along smooth evenly-spaced contour rings leaves faint white horizontal seams. True Dufour hachures need sculpted ridges/spurs (not smooth blobs), staggered start/end offsets, curved gradient-following strokes, and genuine Lehmann ink-coverage scaling (70–85% dark ink on steep SE faces fading to 10–15% hairlines on NW slopes and 0% on flat crests/valleys).
2. **No grid-stamped trees:** Miniature trees must be placed in organic multi-scale clusters (blue-noise / clumped distribution with soft feathery edges and lone fringe trees), drawn with irregular multi-lobed scalloped crowns and east/SE ground-shadow ticks — never uniform circles or stick figures.
3. **No CAD-uniform Canvas lines:** Engraved ink gains warmth from subtle weight taper, shadowed chaussée edges, cross-hatching in larger buildings/forts, and multiply-blended ink sitting *into* the paper tooth rather than floating over it.
4. **Test on real Hachure documents:** Every pass should render against real Hachure map data (Rivoli battle map, Staff example, an Area map, and a Campaign map), not synthetic test blobs.

---

## Session-by-session roadmap

Work through one visual pass per session. Keep the test scene, seed, and scale fixed during each pass so before/after comparisons isolate the craft improvement.

### Pass 01 — Dufour relief engine *(Core signature layer)*
* **Goal:** Turn Hachure's discrete 0–5 hex elevation data into convincing, sculptural 19th-century Dufour oblique-lit hachures that work equally well on steep ridges (*Brienz*) and gentle rolling battlefields (*Waterloo*).
* **Key work:**
  * Shape a continuous elevation field from hex levels that preserves **crisp ridgelines, spurs, and ravines** (using directional noise / ridge sharpening rather than heavy isotropic blur that makes hills pillowy).
  * Build an **interlocking flow-line hachure generator**: trace curved steepest-descent strokes with staggered tier boundaries (eliminating onion-ring seams), tapering burin tips, and NW oblique lighting + Lehmann slope-density modulation.
  * Keep hilltops/plateaus and level-0 valley floors clean open paper so towns, parcels, and roads breathe.
  * Verify readability of elevation tiers (0–5) on Hex battle maps (check whether subtle summit spot-heights or level-step contrast is needed).
* **References:** [Dufourkarte_Brienz.jpg](references/imperial-survey/Dufourkarte_Brienz.jpg), [Waterloo_Alison_1852.jpg](references/imperial-survey/Waterloo_Alison_1852.jpg).

### Pass 02 — Miniature engraved woodland
* **Goal:** Craft authentic 19th-century miniature trees that read unmistakably as woodland both on flat ground and draped across heavy Dufour hachures without turning muddy.
* **Key work:**
  * Replace uniform lattices with organic clustered placement (interior canopy clumps + softer scattered fringe trees, respecting road/river/village clearances and `forest-mask.js` / coarse-grid wood shapes).
  * Design 3–4 miniature engraved tree archetypes: multi-lobed leafy crowns (open NW, shaded SE crescent + tiny internal hatch), subtle conifers for high ground/variation, and tiny understory scrub dots.
  * Add delicate horizontal **east/SE cast ground-shadow ticks** anchoring each tree to the sheet.
  * Test subtle knock-out / hachure attenuation under dense woods (like *Bois d'Ohain* in *Waterloo*) so trees and relief stay mutually legible.
* **References:** [Waterloo_Alison_1852.jpg](references/imperial-survey/Waterloo_Alison_1852.jpg), [Siegfriedkarte_Klingnau_1890.jpg](references/imperial-survey/Siegfriedkarte_Klingnau_1890.jpg).

### Pass 03 — Water, concentric water-lining & marsh
* **Goal:** Deliver razor-sharp engraved hydrography across lakes, big rivers with islands, natural rivers, tapered brooks, straight canals, and marshes.
* **Key work:**
  * Build signed-distance concentric **water-lining** inside lakes, big rivers, and wide rivers: crisp dark bank line, 3–6 inward ripples with slightly expanding spacing (as in *Brienz* and *Klingnau*) and gentle fade, breaking cleanly where channels narrow and wrapping gracefully around islands.
  * Tapered single-stroke brooks, straight masonry-banked canals (`canal: true`), and subtle engraved sandbars/shallows on braided rivers if helpful.
  * Marsh rendered with crisp horizontal engraved water-dashes, tiny clustered reed strokes, and subtle open pools.
* **References:** [Dufourkarte_Brienz.jpg](references/imperial-survey/Dufourkarte_Brienz.jpg), [Siegfriedkarte_Klingnau_1890.jpg](references/imperial-survey/Siegfriedkarte_Klingnau_1890.jpg).

### Pass 04 — Roads, bridges, parcels, settlements & fortifications
* **Goal:** Elevate all man-made features to match the engraving craft of the terrain.
* **Key work:**
  * **Roads & crossings:** Shadowed double-ruled *Chaussées* (heavier bottom-right edge, crisp paper halo cutting cleanly through dark hachures), fine narrow-double secondary roads, finely dashed tracks; stone bridges with flared abutments, dashed fords, and period railway-bridge ticks (`railroad`).
  * **Field parcels & orchards:** Very delicate ruled parallel furrow hairlines, subtle enclosure hedges/fences, and tidy engraved orchard rows (miniature trees in regular rows with tiny cast shadows).
  * **Settlements & lone buildings:** Crisp road-aligned building footprints (solid ink in B&W/Chromo, carmine in Hand-Tinted; optional fine diagonal hatching on larger blocks), subtle enclosed garden/yard plots around villages (*Waterloo* / *Wildkarte*), tier-scaled *Village / Town / City* styling, walled towns (`wall` / `bastion`) with grey/rose/pale interior grounds.
  * **Fieldworks & forts:** Fine engraved entrenchment lines with crisp ditch hachures, and Vauban bastioned/star forts with radiating **engraved glacis hachures** and crisp masonry/earthwork parapets.
* **References:** [Waterloo_Alison_1852.jpg](references/imperial-survey/Waterloo_Alison_1852.jpg), [Wildkarte_Zurich_1850s.jpg](references/imperial-survey/Wildkarte_Zurich_1850s.jpg), [Siegfriedkarte_Klingnau_1890.jpg](references/imperial-survey/Siegfriedkarte_Klingnau_1890.jpg).

### Pass 05 — Paper patina, ink-on-paper finish & period typography
* **Goal:** Make the finished sheet feel printed on real cotton rag paper rather than rendered onto a flat `#f1ead8` canvas.
* **Key work:**
  * **Paper patina:** Lightly aged archival rag paper — fine micro-tooth, sparse subtle cotton fibres, gentle organic tonal warmth, and very restrained edge patina (never muddy or distressed).
  * **Ink integration:** Multiply/absorb ink subtly into paper grain so dense hachures have velvety letterpress/intaglio bite instead of digital flatness.
  * **Typography:** Add/pair period Google Fonts (e.g. *Cormorant Garamond*, *Libre Baskerville*, or *IM Fell English* alongside existing `MM.FONTS`) with classic 19th-century cartographic hierarchy: bold Didone/Old-Style serif for towns, italic serif for rivers/woods/ridges, wide-tracked capitals for regions, crisp subtle paper halos over heavy hachures.
* **References:** [Wildkarte_Zurich_1850s.jpg](references/imperial-survey/Wildkarte_Zurich_1850s.jpg), [Dufourkarte_Brienz.jpg](references/imperial-survey/Dufourkarte_Brienz.jpg), [Austrian_3rd_Survey_Leipzig.jpg](references/imperial-survey/Austrian_3rd_Survey_Leipzig.jpg).

### Pass 06 — Tuning the three printing variants
* **Goal:** Perfect the three one-click presets inside **Imperial Survey** so every preset looks museum-authentic on its own:
  1. **Copperplate (B&W):** Pure charcoal-sepia ink (`#23201b`) on lightly aged rag paper (`#f2ebda`). Zero colour washes; relies 100% on burin contrast.
  2. **Hand-Tinted:** Same monochrome engraved plate + restrained, softly feathered translucent washes inspired by *Wildkarte Zürich* (pale powder-blue water deeper along banks, carmine-red roofs & forts, warm buff chaussées, very pale sage/celadon woods & gardens).
  3. **Chromolithograph (4-Plate):** Clean late-XIX plate separation inspired by *Siegfriedkarte* & *Austrian 3rd Survey* — **Black plate** (roads, towns, trees, lettering, hex grid), **Burnt Sienna plate** (Dufour hachures, earthworks, parcels), **Prussian Blue plate** (rivers, water-lining, marsh, hydrography names), **Accent plate** (muted sage wood tint + vermilion chaussée core).
* **References:** All five scans side-by-side.

### Pass 07 — Production renderer (`js/render-imperial.js`) & all three map kinds
* **Goal:** Integrate the polished look cleanly into Hachure following [style-contract.md](style-contract.md).
* **Key work:**
  * Create `js/render-imperial.js`, load after `js/render-kit.js` in [index.html](../index.html), register `MM.defineLook('imperial', ...)` with `prefix: 'imp'`, `swatches(st)`, `labelFont(st)`, `drawsAreas: true`, `drawsNetwork: true`.
  * Wire `STYLE_UI` controls in [js/app.js](../js/app.js): Printing variant preset selector (Copperplate / Hand-Tinted / Chromolitho), relief strength/lighting, wood density, water-lining, paper patina, plus editable colours.
  * Tailor map-kind overlays cleanly using `MM.Kinds.markScale(doc)` and `MM.Kinds.hiddenGrid(doc)`:
    * **Hex (Battle):** Hairline ticks/grid tuned not to fight hachures.
    * **Area:** Engraved dot-dash area borders (`areaGap`, `areaNumbers`), plus an optional period **hand-tinted boundary wash ribbon** hugging the inside of each area in Hand-Tinted & Chromolitho modes.
    * **Campaign (Point-to-Point):** Classic ringed-dot engraved town marks (`⊙` key towns, `○`/`●` towns) and theatre-scale label hierarchy inspired by *Austrian 3rd Survey — Leipzig*.
  * Layer caching (matching `render.js` / `render-kit.js`) so interactive editing stays snappy while 300 dpi exports stay razor-sharp.

### Pass 08 — Final visual & automated verification
* **Goal:** Verify full feature parity, performance, and print-DPI quality.
* **Checklist:**
  * Run `node tools/check.js --node-only` and the browser suite (`node tools/check.js`).
  * Run `node tools/style-sheet.js` and visually inspect Imperial Survey across the kitchen-sink Hex, Area, and Campaign maps in all 3 printing variants.
  * Check 200–300 dpi PNG/PDF exports and verify switching between Watercolour, Staff, Operational, and Imperial Survey never drops features or leaks caches.

---

## How to run each pass

1. Read this plan, [style-contract.md](style-contract.md), and inspect the listed reference scan(s) at full size before writing code.
2. Focus on **one visual layer per session**. Render the same real Hachure test scene (fixed seed, scale, and camera) before and after, plus a 1:1 native-resolution detail crop alongside the reference scan.
3. Show the comparison inline (via `html_preview` + `html_render` or interactive canvas workbench in `experiments/`) and iterate until the mark-making genuinely holds up at print zoom.
4. Record decisions, tuned parameters, and rejected approaches in this document at the end of each pass before moving to the next.

---

## Starter for the next chat

> Read `docs/imperial-survey-art-direction.md` and inspect `docs/references/imperial-survey/Dufourkarte_Brienz.jpg` and `docs/references/imperial-survey/Waterloo_Alison_1852.jpg`. Start **Pass 01 — Dufour relief engine**. Build an experiment in `experiments/` using real Hachure hex elevation data (from Rivoli or the Staff example) to test true interlocking NW-lit Dufour hachures with sculpted ridges and zero onion-ring banding. Show me the result alongside a full-resolution detail crop so we can iterate on the relief before moving to woods.

### Pass 01 · Rivoli proof 01 (in review)

Open [the relief workbench](../experiments/dufour.html) and click the sheet to move the native crop. [Full plate](../experiments/dufour-rivoli.png) uses the editor’s Rivoli seed 1797 at 2×, 4000 × 2770 px. Compare the east ridge at (2870, 1250), 680 × 320 px. Keep both controls at 100 for the baseline.

- Reconstruct the hex levels with compact radial weights on a 4 px mesh. Warp the field with folds elongated along local descent. These sub-hex spurs are interpretive. Ridge shaping at zero isolates the reconstruction.
- Seed across slopes instead of on contours. Trace in both directions with 2 px steps, spacing neighbours 6.5–6.85 px apart. Vary tapered width by slope and SE exposure. Shorter strokes and tight collision margins fragmented the first proof. Longer paths and breadth-first placement improved continuity.
- No concentric seams visible in the proof. Some shadow bundles still have conspicuous white gaps. Compare those with Brienz and refine the light-side fade against Waterloo. Ink coverage targets remain unmeasured.
- The source overlay shows levels 0–4. Slope shading alone leaves absolute heights ambiguous. Test discreet summit figures and a level-5 scene before deciding on tier cues. Woods remain deferred.

### Pass 01 · Three treatments

Compare Original (ridge shaping 100), Waterloo and Dufour (both 52) at ink 100. The two course studies share half-level seeds at approximately 8 px pitch and taper where flow lines converge. Only the shadow weight changes between them. The 1140 × 1320 crop at (2410, 585) includes the level-3 summit and the direct 0–2 jump to its northwest. Successive courses read better south of the summit, but the radial summit and uneven gaps at level 2 still need work.

### Pass 01 · Waterloo specimen sheet

[Six interactive specimens](../experiments/waterloo/index.html) compare five synthetic hex fixtures and Rivoli’s east ridge with a native crop of ITBE0025.webp. Fixed 39 px hex radius, 27 px Gaussian kernel, 3 px reconstruction mesh, 4.65–5.30 px stroke pitch. Trace half-level boundaries by arc length and shorten inward strokes on tight bends. Wider smoothing shifted cliff centres into intermediate tiers. All 438 visible centres now round back to their source values. Compact peaks still look radial and compressed courses can merge at sheet size. No production changes.

### Pass 01B · Optional elevation numerals

[Compare the same plate with and without numerals](../experiments/waterloo/pass-01b.html). Fixed oblique smoothing, shorter marks at tight bends, separately feathered tips and a 0.47-level cutoff. Sparse italic numerals use actual hex centres ranked by clear paper, including zero. All 438 visible centres retain the source tier after rounding. Compact hills still fan out and closely spaced courses can merge at reduced size. Keep numerals optional for play. No production changes.

### Pass 02 · Woodland comparison

[Three woodland treatments](../experiments/waterloo/pass-02.html) on Pass 01B relief. Compare the four original Rivoli forest cells with a 22-cell test grove on the east ridge. A and B share tree locations. C adds a denser second group and mixed conifers. Only the crowns reserve paper. Check the narrow strip for slope legibility before choosing a treatment. Road and water clearances remain untested.

### Pass 02B · Mixed copperplate

[Original B and revised woodland](../experiments/waterloo/pass-02b.html). Retain B’s broadleaf trees, trunks and shadow ticks. Vary crown width, height and lobes, add small groups of lighter conifers and draw the smallest marks as scrub. Thin gaps and add neighbours in dense patches on the same relief. The forest overlay shows the source footprint. This remains an isolated experiment.

### Pass 02C · Woodland scale

[Three scale proofs](../experiments/waterloo/pass-02c.html) retain the original mixed woodland centres and place additional trees nearby. Current, Fine and Miniature use 100%, 75% and 60% symbol size. The four Rivoli forest cells contain 40, 66 and 92 trees respectively, excluding scrub. Relative ink estimates use the net change in green-channel darkness over the same unwooded relief, before the grid overlay.

### Pass 03 · Water, concentric water-lining & marsh

[Three hydrography treatments](../experiments/waterloo/pass-03.html) across five specimens (lake & peninsula, braided river & islands, natural river + tapered brooks + straight canal, riverbank marsh, and Rivoli river valley) on Pass 01B relief and Pass 02C Fine (75%) woodland. Lakes, big rivers, wide rivers, and island cutouts share a unified padded 1 px water field with an exact inside Euclidean distance transform and distance-adaptive smoothing so near-shore ripples hug coves while deep interior ripples round off medial kinks. Compare A (Coastal fringe, 4 fading ripples), B (Progressive Dufour/Siegfried expanding ripples), and C (NW-lit shadowed banks with directional ripples). Brooks taper continuously from single burin lines into double banks; canals render in layered passes so T-junctions open cleanly; marshes combine horizontal engraved dash-bands, elongated water-lined pools, and clustered miniature reed tufts. No production changes.

### Pass 03B · Hand-engraved hydrography (B + C)

[Before/after comparison](../experiments/waterloo/pass-03b.html) merges B's progressive water-lining with C's subtle NW bank shadow while removing uniform vector tells: organic river-width modulation along meanders, multi-octave micro-irregular shorelines, non-uniform burin ripple spacing with breathing stroke pressure and medial-axis feathering (eliminating mid-channel bullseyes), subtle island gravel stipple, fine canal embankment ticks with broken interior hairlines, and tightly clustered horizontal marsh dash-bundles with open paper pockets and broken SE pool edges. Original A/B/C treatments remain unchanged. No production changes.

### Pass 04 · Roads, parcels, settlements & fortifications

[Two engraving weights](../experiments/waterloo/pass-04.html) across four specimens (crossroads village & field patchwork, river crossings & bastioned town, Vauban fort & fieldworks, Rivoli at S = 39 windowed on Affi–Garda–Gazzoli with both river bridges) on Pass 01B relief, Pass 02C Fine woods and Pass 03B hydrography, reused read-only through `hydrography._internals` (water.js output unchanged, pixel-identical). Every specimen is a real Hachure document in plate coordinates: `MM.densePaths`, `MM.bridges` (placed `ford`/`railroad` snap onto auto bridges), `MM.housePlace` (with `flip`), `MM.fortGeometry`, `MM._render.townWalls`, `MM.makeTown`. Road widths follow Hachure's classes (`roadWidth × S × w`).
- **Roads** draw in passes across all roads at once: paper halos, tracks, an SE-nudged casing (so only the SE bank thickens, smoothly with the road's bearing), dark casing, then every paper core. Junctions open with no seams. Roads are erased over water; the crossing carries them. Tracks: broken burin dashes (A) or one firm + one dashed line (B).
- **Crossings** measure the real engraved wet span along the deck. Stone bridges: paper deck, bold parapets weighted to the SE, flared wing walls, pier cutwaters on long spans. Fords: two dotted lines plus a wading line, water-lining left visible. Railroad: rails, tight ties, girders, heavy abutments.
- **Parcels** are scanline furrows in uneven dashes with breathing weight and tremor, hedges with occasional breaks, pale clearings dotted, orchards as miniature scalloped crowns (~45 % of a Fine tree) on one planting grid with SE rim shade and a cast tick. A patchwork with turning furrow directions reads as cultivated land; isolated hexagonal polygons looked like CAD.
- **Settlements**: yards are the crisp union outline of per-house plots (stroke at double width, erase every plot interior, trim off roads and water), with plot divisions and sparse stipple. Contour-traced yards came out as rounded label boxes and were rejected. Village houses are solid in both; town/city blocks are hatched in A, solid in B. SE cast shadow on every footprint. Walled grounds: grey = fine diagonal ruling, rose = horizontal, pale = stipple.
- **Fortifications** share one engine: an outside distance field gives the counterscarp and seeds; glacis hachures trace down a softer copy of that field so small salients fan instead of bristling, converging strokes stop on a neighbour, SE faces run darker and longer. Inner (hole) loops between ravelin and curtain are skipped — they drew a hachure ladder in the ditch. Works: crest weighted to the SE, alternating long/short ditch ticks, banquette hairline.
- **A vs B**: A is quieter and reads as a British battle atlas — ground and furrows recede and the relief stays dominant. B holds up better at playing scale (blocks, chaussée shadow, parapets and glacis read instantly) and is the stronger default for game maps; A's hatched town blocks are worth keeping as an option for urban tiers. Gate piers are small; villages at S = 39 stay small because Hachure's building sizes are kept. No production changes.

### Pass 04B · Hand-engraved features

[Before/after comparison](../experiments/waterloo/pass-04b.html) adds a third hand-engraved treatment (`variant = 2`) alongside unchanged Pass 04 A/B baselines. Parcels use broken hedgerows with tiny shrub flecks and organically inset, breathing furrows; orchards use varied Pass 02C-family miniature crowns with subtle row jitter and occasional gaps; village yards keep crisp rectilinear union walls with dry-burin breaks, tiny garden bushes and zero overlapping interior plot lines (rounded contour-blurred yards were tried and rejected as blobby); roads carry stronger slow hand drift, subtle width breath and broken Swiss track edges; forts and bastioned towns use staggered, tip-feathered glacis hachures with stronger NW/SE contrast, burin-stepped scarp walls, hand-broken interior diagonal ruling, hatched urban/fort barracks blocks, and organic varied-length fieldwork ditch ticks. No production changes.

### Pass 05 · Paper patina, ink bite & period typography

[Flat digital vs rag paper, Pairing A vs B](../experiments/waterloo/pass-05.html) uses the unchanged Pass 04B plate (`features(…, 2)`) for all four scenes. `finish.js` engraves the lettering onto that monochrome plate first, then reads the whole plate back as ink density relative to `#fcfae9`: `clamp((248.6 − lum) / 213.6, 0, 1)`. Clear paper therefore stays the stock colour, so the ground is never tinted twice. Type and linework take the same bite.
- **Paper** `#f2ebdc`, deterministic. Tonal clouding is about ±5 RGB with a slight warm/cool drift. The tooth combines soft pulp, grain stretched along x and a faint laid chain; open paper measures about ±2.5 luminance standard deviation. About 50 short fibres, light and dark, sit at 0.06–0.34 alpha, with rare specks. Edge patina is an exponential falloff from the border plus a slight vignette. Open paper renders at about (241, 233, 218). At 150% on every slider the ground is still about (230, 223, 207), ivory rather than parchment.
- **Ink**: dense ink prints `#25231e`, and hairlines move towards warm `rgb(74,64,50)`, so water lining and furrows stay readable. Density is raised to the power 0.9, then the tooth changes it by ±15% × bite. A 5 × 5 blur of the density adds a faint warm fringe where ink would wick into the paper.
- **Neatline** (optional): a 1.7 px outer rule at 4.85 px from the edge and a 0.6 px inner hairline at 9 px. The map is cleared outside the inner rule.
- **Lettering**: all halos are drawn before any fill, so no halo cuts into a neighbouring glyph. Halos are `#fcfae9`, 1.9–2.6 px, with round joins. Tracked capitals are placed glyph by glyph; untracked names keep the font's kerning. River and fieldwork names follow the hand-engraved line that `water.js` draws, at the same seeds. They sit on a smoothed offset curve clear of the bank, with tangents averaged over a window and the text flipped where needed so it reads left to right. Spot heights are picked from local-maximum hexes (in metres, `92 + 31e` with jitter, or as level figures) and kept out of forts and towns. A figure is placed only where the printed plate is ≤ 5% ink around it, so it avoids hachures, water and existing labels.
- **A vs B**: A (Cormorant Garamond 19/16/14.5 px) is the more elegant and closest to Waterloo/Wildkarte: tracked titles like `R I V O L I`, sweeping italic river names. Its italics are hairline-thin at 11 px, though, and `BOIS DE MONT` among trees reads weakly. B (Libre Baskerville 14/12 px + Crimson Pro italics) is sturdier and reads better at playing scale and over hachures. **Recommendation:** use A for titles, towns and rivers and B's Crimson Pro for small italics (spot heights, woods), or B alone if legibility is the priority. Keep all sliders at 100%. Rejected: tinting `#fcfae9` straight onto the stock (muddy) and halos wider than 2.6 px (they look like stickers). No production changes.

### Pass 06 · Three printing variants

[Copperplate, Hand-Tinted and Chromolithograph side by side](../experiments/waterloo/pass-06.html), from `variants.js`. All three use the unchanged Pass 04B plate, Pass 05 rag paper and intaglio bite, and the new default **Hybrid** pairing: Cormorant Garamond for titles, towns and rivers, Crimson Pro italic for villages, woods, regions, fieldworks and spot heights. A · Cormorant and B · Baskerville remain selectable.
- **Plate separation**: `features()` takes an optional read-only tap (5th argument). It names each engraved layer before drawing it (relief, furrows, orchard, hedge, water, woods, glacis, scarp, parade, works ditch/crest, roads, crossings, yards) and reports road ribbons, bridge decks and each roof's exact outline, transform and jitter. Pixel output with and without the tap is byte-identical to Pass 04B for all 4 scenes × 3 variants. After each layer the plate is read back as density. New ink goes to that layer's plate and covers lower plates in proportion to its coverage. Paper reduces every plate (halos, decks, road cores, glacis ground). The three plates add up exactly to the monochrome plate, error 0, so Pass 04B knockouts carry over. Pressing their sum reproduces Pass 05 with zero difference.
- **Copperplate (B&W)**: Pass 05 `finish()` exactly. Ink `#25231e`, hairlines `#4a4032`, stock `#f2ebdc`.
- **Hand-Tinted** (Wildkarte): the lettered monochrome plate is printed over washes. Most washes multiply into the stock. Water and roofs use a normal blend, because multiplying them into the warm paper turned the water teal-grey and the roofs brown. Water `#bcd5de` (α 0.78) deepens to `#89b5c7` (α 0.90) at the bank over `exp(−D/5.5)` of the inside water distance. Narrow brooks, canals and marsh pools count as bank. Woods `#bccba8` α 0.38 come from the blurred tree ink itself, so the wash follows the crowns rather than the hexes. Orchards use the parcel polygon at the same alpha, because a canopy wash looked blotchy. Gardens (house plots) use `#bccba8` α 0.30. Furrowed parcels use `#e6dab6` at α 0.18–0.26, varied by parcel. Marsh uses `#bcd0c6` α 0.24, and the main chaussée core `#dac59c` α 0.48. Walled towns and fort interiors use `#dec3bd` α 0.22. Roofs use carmine `#b03446` α 0.90. Solid fill is removed 0.65 px inside the outline, which leaves a crisp dark edge and the SE shadow. Hatched town and fort blocks keep 55% of their ruling over the carmine. Washes vary with low-frequency noise, settle slightly into the tooth and stop at the inner neatline. Bridge decks stay clean paper.
- **Chromolithograph**: the **burnt-sienna** plate (`#8a5029` / hairlines `#a66e44`) carries relief, glacis, fieldwork ditch ticks and furrows. The **Prussian-blue** plate (`#265c88` / `#457ba4`) carries every water line, canal, marsh dash and pool, and the river names. The **black** plate (`#23211d` / `#474137`) carries trees, orchards, hedges, roads, bridges, buildings, scarps, counterscarps, parade, fieldwork crests, all other lettering and the neatline. A flat tint plate lies underneath: sage `#b7c89f` α 0.34 under woods and orchards, ice blue `#cce1ec` α 0.34 in water, and a vermilion `#c9523b` α 0.80 chaussée core. The core stays 6 px clear of water, so bridge decks remain paper. A single slider sets all three plates; `sienna`, `blue` and `accent` can also be set separately.
- **Checked at 1:1** on all four scenes: sienna never shows under road ribbons, lettering halos or the scarp. Ditch ticks print sienna and their crests black. Blue ripples stop at the bridge decks, and the core and washes no longer run onto decks. Rejected: hex-shaped wood washes (CAD-like); multiplied water (teal); a canopy-derived orchard wash (blotchy); the core running across bridges. No production changes.

### Pass 07 · Production renderer

The look is in the app as **Imperial Survey** (`look: 'imperial'`, prefix `imp`), on Hex, Area and Campaign maps. [Harness](../experiments/waterloo/pass-07.html) renders Rivoli, the Staff example, the kitchen-sink sheet, an Area map and a Campaign map in all three presets through `MM.renderMap`, with timings.
- **Files**: `js/imperial-engrave.js` is the engraved plate, ported from the Pass 01–04B experiments (`MM._imperial`): relief field and Dufour hachures, Fine woods, water fields and B+C hydrography, marsh, parcels, forts, works, roads, crossings, yards and buildings. `js/render-imperial.js` draws the overlays and lettering, prints the plate on rag paper with the Pass 05 intaglio bite, lays the Pass 06 washes and plates, and registers the look.
- **Scale**: the plate is drawn at the experiments' scale (39 plate px per mark hex, `MM.Kinds.markScale`) and up-scaled to the output by transform, so marks keep their proportions at every preview size and export resolution. Geometry comes from the shared pipeline (`densePaths`, `townWalls`, `housePlace`, `fortGeometry`, `bridges`) and is scaled into the plate.
- **Plate separation without read-back**: the Pass 06 tap read every layer back as density, which is too slow and too big at 300 dpi. Instead the plate context draws every mark into each target plate at once. A mark prints as itself on its own plate; on the other plates it prints as paper with alpha equal to its ink coverage, so it knocks them back by the same amount (not yet compared pixel for pixel with the Pass 06 read-back). Copperplate uses one plate, Hand-Tinted one plate plus a woods track (the canopy wash follows the trees), Chromolithograph black, sienna and blue plates plus the woods track.
- **Speed**: strokes are bucketed by width and alpha into a few hundred `Path2D` strokes; woods are drawn in 3 px bands. Relief, water and marsh fields are cached by the elevation and water content, so other edits reuse them. Paper is cached per output size. Rivoli at preview scale (2000 × 1385): Copperplate 1.1 s first, 0.5 s after; Hand-Tinted 0.8 s; Chromolithograph 1.3 s. At 300 dpi (4724 × 3271) Chromolithograph takes 6.5 s.
- **Map kinds**: Hex maps keep the document's own grid and markers in ink. Area maps get engraved dot-dash borders (2.6 / 0.7 / 0.25 / 0.7 mm), and in Hand-Tinted and Chromolithograph a 1.6 mm boundary wash ribbon (carmine or vermilion, α 0.22). Campaign maps draw the network's ringed-dot towns and km badges in ink on paper badges.
- **Bug fixed during testing**: `renderMap` already converts road width for hidden-grid maps; the plate scene converted it a second time, so campaign roads came out as wide slabs.
- **Controls** (Style tab): *Printing* chips (Copperplate / Hand-Tinted / Chromolithograph). The rest sit in the groups every look shares: *Paper* (rag paper, ink, thin ink, tooth, patina, bite, neatline); *Hand tints* (Hand-Tinted only); *Colour plates* (Chromolithograph only); *Relief* (hachures, spot heights); *Woods* (woodland style, density); *Water* (water-lining); *Roads* (width); *Settlements* (building size); *Labels* (type pairing, lettering ink, then the shared size, spacing, rotation and capitals). Shared settings the look never reads (label font and colour, fieldworks) are hidden. Cormorant Garamond and Libre Baskerville are now loaded by the app.
- **Not yet**: river and fieldwork names on curves (Pass 05 `curvedOps`) still need a label source in the document; the app's labels and town names are lettered straight. Pass 08 covers the style sheet, exports and look-switching checks.

### Pass 07B · Relief from level outlines (prototype, in review)

[Old and new side by side](../experiments/waterloo/pass-07b.html), with the new field in `experiments/waterloo/relief-levels.js`. Problem: the Pass 01 field averaged hex centres, so each hex was its own peak. A run of same-level hexes dipped between them (about 1.1 against 1.8 for a level-2 column), giving a starburst per hex and crossed strokes in every saddle. Vertical runs were worst, because the light's stretched distance counted vertical neighbours less.
- **New field**: for each level, every hex at that level or above becomes a disc (0.95 hex radius). The waists between neighbouring discs are closed (grow and shrink by 0.85 hex radius), so a run of hexes is one hill and a lone hex is a round hill, never a hexagon. Each level is then a terrace: a smoothstep on the signed distance to its outline, from 0.5 hex radius outside to 0.85 inside, so it is flat on top and slopes only at the outline. The outline wobble (0.2 hex radius) is the same for every level, so on a steep face the rows stay parallel. The Pass 01 warp is kept. `drawRelief` is unchanged.
- **Rejected**: blurring each level's hex union and taking the half-way line. A small blur left hexagon-shaped summits; a large one shrank lone hexes into tiny starbursts. Separate wobble per level made the rows of a steep face cross.
- Same speed or faster than Pass 01 (Rivoli 0.8 s against 1.2 s).

### Pass 07C · Natural landforms tied to their hexes (prototype, in review)

`reliefFieldNatural` in `experiments/waterloo/relief-levels.js`, shown as the third column of [pass-07b.html](../experiments/waterloo/pass-07b.html) (`?field=1` writes the height field itself). Goal: hills that read as ground, not hexes, while a player can still see which hexes are high.
- **Outline**: each level starts from the true hex outline as a signed distance, blurred at landform scale (0.75 hex radius), so it stops beading hex by hex and lone hexes stay full size. It then wanders with noise 2.6 hex radii long, applied only near the outline so it cannot sink a narrow ridge.
- **Tie to the hexes**: outside a hill the outline may stray at most ±0.33 hex radius (`corridor`) beyond the true edge, so bays between hills stay clear ground. Inside, only the sign is kept (the hill stays a hill), so the top does not bead. Every high hex keeps its centre well inside and every low hex outside. The corridor is the strict-to-loose setting (0.15 / 0.33 / 0.45 compared).
- **Uneven slopes**: the slope band varies along the outline, outside 0.55 hex radius ±55% and inside 0.5 ±35%, with noise about 2 hex radii long.
- **Spurs and re-entrants**: noise 0.55 hex radius long moves only the foot of the slope (up to 0.3 hex radius), so the brow stays put and the foot breaks into tongues and notches.
- **Rejected**: a crest dome rising to the hill's spine (gentle slopes all over the top gave long faint strokes wandering in every direction, so a flat top is kept and the crest shows as the white gap between facing rows); wide or strongly varied inner slopes (the top never went flat, same scribble); keeping 0.6 of the true hex depth inside (brought the beads back).
- **Known**: a few long strokes still cross at tight inside bends of one-hex-wide ridges; a lone summit hex can still look slightly hexagonal.

### Pass 01 · Production relief (in review)

`reliefField` and `drawRelief` in `js/imperial-engrave.js` replace the Pass 01B hex-centre average and its contour-seeded straight strokes. Before, a lone hex printed as a regular sunburst ring with ink across its summit, and a run of same-level hexes beaded into one starburst per hex.
- **Field**: the Pass 07C level outlines (true hex outline outside, corridor ±0.33, landform blur 0.75, spurs at the foot, flat terraces). Inside, the distance comes from discs through the hex corners with their waists closed (grow and shrink by 0.85 hex radius), so summits open round and runs of hexes are one hill. Inscribed discs (0.9) left holes at every interior vertex, which printed as dimples (specks on small hexes). A shorter wander lobe (1.1 hex radius), applied up to the brow, makes a lone knoll lobed and off-centre. Landform sizes use `LS = max(hex radius, 0.8 × 39)`: battle maps are unchanged, and area and campaign maps with small hidden hexes no longer break into stubs.
- **Hachures**: evenly spaced flow lines, Jobard–Lefer style, 3.05 plate px apart. Seeds go along each half-level outline and then one pitch beside every stroke, breadth first, so a round hill fills in without fanning and a hollow without crowding. Strokes follow the gradient with a slight drift. A stroke stops on its terrace's flat, on another stroke (0.5 pitch) or on cleared ground. Tops stop short of the flat at staggered heights. Feet in upper courses reach a little into the course below, so the two interlock. Slow noise lifts the feet of whole bundles, which leaves a ragged edge.
- **Mark**: each stroke is a filled wedge, blunt under the brow, swelling through the upper half and pointed at the foot. Width follows the local slope (Lehmann) and the facing: coverage `0.125 + 0.6 × face^1.35`, where face = 1 for SE and 0 for NW, alpha 0.6–1. On the light side up to 45% of strokes are left out, and the rest are shorter and start lower, so the open crest leans NW. Wedges are filled by alpha in a few paths. Stroked segments beaded at their joins.
- **Checks**: the browser suite renders a lone level-2 hex twice and compares the pixels. It also requires the summit within 3 of paper ink (before: 23.7) and SE ink above 2.5× NW (before: 45 / 12, now 34 / 4).
- **Speed**: hachures cost the same as before, 30–50 ms rasterised. The field adds ~35–50 ms and is cached by elevation. Cached Rivoli renders are unchanged within measurement noise.
- **Known**: NW slopes are light at playing size, so the SE faces carry most of the reading. A lone hex is still a roughly round knoll, though now lobed and lit asymmetrically. The light side of a one-hex-wide column shows the corridor's hex zigzag as small spurs. Summit figures (Pass 01B numerals) remain the option for absolute heights.

### Pass 01b · Disciplined hachures (in review)

[Before/after sheets](references/imperial-survey/pass-01b/index.html) for isolated hills, ridges and Rivoli, at playing size and close up, next to the local Waterloo crop. Problem: Pass 01 strokes read as noodles up close: swollen wedge heads, a hand drift inside every line, long curving cuts 3.05 plate px apart. `reliefField` is unchanged; only `drawRelief` was rewritten.
- **Direction**: strokes follow the gradient blurred at 0.16 landform scale (cached on the field), so neighbours run locally parallel and groups turn gradually. No per-line drift.
- **Cut**: each traced flow line is straightened to its chord with at most a 7% bow, then cut at one width per stroke (Lehmann steepness, light and slow group noise), with a slightly finer entry under the brow and a 40% taper at the slope foot only.
- **Spacing**: 1.35 plate px base pitch (about 2.7 px at Rivoli preview), tighter on SE faces (×0.88) than NW (×1.3). Tone comes from close fine strokes; weight and length vary by bundle, not inside a line.
- **Rows**: each level's slope is cut in two staggered rows (Lehmann), so strokes stay short and a round hill re-spaces at every row instead of fanning into a sunburst. Rows of one level interlock (a trace yields only 0.87 of the spacing to the other row); level steps keep the full spacing, so they remain a clean break. Where a level's slope is shorter than 5 pitches it is cut in one row.
- **Light side**: about 20% of NW strokes are left out in bundles; the rest are hairlines, so NW slopes read as a pale tone at playing size.
- **Known**: lone e3 hexes compress three levels into a narrow ring and still show short dashes; ends of interlocking rows occasionally merge into small dark knots on the steepest faces; render time +5–15% (Rivoli preview 0.70 s against 0.61 s, `once`).

### Pass 02b · Woodland styles and stand falloff (production)
The three approved Pass 02a-DEF treatments are selectable in the app: Style tab → *Engraving* → **Woodland**: *Imperial woods* (F, default for new maps), *Waterloo curls* (D), *Siegfried rings* (E), and *Classic trees* (the Pass 02C symbols). A map saved before the choice existed (it has `impWoods` but no `impWoodStyle`) opens as *Classic trees*, so it looks as it did; an unknown name opens as F. The choice is an ordinary style key: undo, autosave, map/style export and import, all three printing presets. *Wood density* still scales the marks.
- **Files**: `js/imperial-woods.js` (marks ported unchanged from `references/imperial-survey/pass-02a-def/woods-def.js`, plus the shared stand model); `drawWoods` in `js/imperial-engrave.js` dispatches on `impWoodStyle` and keeps the Pass 02C drawer as `drawWoodsLegacy`.
- **Stand**: the union of the forest hexes' noisy discs (unchanged radius, (34 ± 12) × hk) with seams between adjacent forest hexes closed. Depth is the exact distance to the union's outer edge on a ≈ 0.45 mm grid, so it never drops at a shared hex border, and roads, water and villages cut through without thinning the wood.
- **Falloff**: an outer band of about a third of the hex size (2.4–7 mm, width wandering ± along the edge, never over 0.425 hex so the waist between two hexes of a one-hex strip stays full) thins marks towards open ground. A fixed cluster field (1.3 mm and 3.6 mm noise) decides which marks survive, so the fringe breaks into irregular gaps and then scattered clumps; surviving marks keep full ink and shrink at most 16%. No opacity fade, no knock-out. D keeps its Waterloo clumps only as small air pockets inside the wood.
- **Stand boundaries** (E dotted, F scalloped) follow the thinned cover (blurred at 0.6 mm), not the hex footprint, only round loops longer than 14 mm, and break more often than in 02a.
- **Review**: [before/after sheets](references/imperial-survey/pass-02b/README.md) for a lone hex, seven connected hexes, a one-hex corridor, a wooded hillside and the battlefield, D/E/F, plus all three presets. Render time equal or lower than 02a-DEF (battlefield 1×: F 2.4 s vs 3.6 s).
- **Known**: the fringe thins from the noisy-disc edge, so a lone hex whose edge noise dips on one side thins further in on that side; heavy hachures show through a sparse fringe more than through the old cut edge; the hand-tinted and chromo wood tint follows the thinned marks, so it is paler and patchier in the fringe (by design: tint matches the engraving).

### Pass 03a · Field hexes (Refined C) and burinKit (production)
The approved Pass 03a-c2 prototype is in the app. `h.t === 'field'` hexes now engrave as a mixed patchwork (furrowed plots 58%, stippled pasture 30%, open fallow), and hand-drawn parcels share the same line.
- **burinKit** (`MM._imperial.burinKit(seed, unit)`, next to `Batch` in `js/imperial-engrave.js`): the shared copperplate primitives every later pass should use. `line` (filled ribbon with tremor, pressure breathing, tapered ends, natural ink pauses, feather), `fleck`, `curl`, `halo` (paper relief), `flush(g)` (paper then ink, bucketed by plate layer and alpha).
- **Footprint**: `fieldFootprint(sc)` is the union of the field hexes with a wandered outline (no hex cookie cutter). It depends only on field hexes and geometry, so `js/render-imperial.js` caches it (`fieldHexes`). `drawFields` applies the noisy inset and the clearances on every render: water, brooks, marsh, roads, works, settlements, parcels and the woodland stand's covered area. Small (isolated) fields get a faint broken enclosure.
- **Slope halo**: plot boundaries and furrows keep a paper relief across gentle and medium slopes; on the steepest dark SE faces it eases back to about 22% (slope 0.9 → 1.7, facing 0.5 → 0.85), so it no longer carves pale grooves across the hachure tone.
- **Presets**: furrows and pasture print on the furrow plate (sienna in Chromolithograph), hedges on black, halos knock back all plates. Hand-Tinted adds a soft `impFieldTint` wash over the footprint, as for furrowed parcels; Chromolithograph adds no field tint (parcels have none either).
- **Parcels**: `lines` / `cross` furrows, `pale` posts and non-orchard hedges are cut with burinKit; orchards (trees and wall) are unchanged until Pass 03b.
- **Checks**: node: footprint holds every field-hex centre, stays off open hexes, is repeatable and absent with no field hexes. Browser: a field block and a lone field hex print ink in all three presets, repeatably, with open ground and a road through the block left clear.
- **Cost**: about +110 ms per cached 1× render for 82 field hexes on a 280 × 200 mm sheet.
- **Next (study)**: [pass-03bc](references/imperial-survey/pass-03bc/) compares orchards (A survey rows / B miniature tufts) and marshes (A classic / B rich fen), all in burinKit.
