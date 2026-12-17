# Watercolour art direction

**Approved Watercolour baseline — 17 December 2026.** All nine passes are complete. Preserve this appearance when making unrelated changes. Seasonal colours and style controls remain editable. Use one saved Rivoli document (seed 1797, Summer) for comparisons so object IDs and current strokes match.

## Visual direction

Aim for a hand-printed battlefield map on painted paper. At sheet size, broad areas of warm and cool colour establish the landscape. Roads, villages and names should be easy to follow. At print size, the paper tooth, broken ink and individual marks should reward closer inspection.

Keep **Spring, Summer, Autumn and Winter** and their editable colours. The four maps below are visual references, not proposed replacements for the seasons. Preserve the differences between seasons when adjusting texture or contrast.

## Reference library

The links below point to the original user-supplied PNGs in the local reference library. The images are kept outside the commit. Open the full-size files to judge mark spacing and grain.

| Map | Where to look | What to carry forward |
| --- | --- | --- |
| [Rivoli](references/watercolour/Rivoli_Battlefield_Map.png) | Follow the ground from Rivoli through Osteria towards Gamberon. | Ochre shifts through pale sage into cooler greens across several hexes. Faint fields and worn forest dots leave room for the wash. |
| [Hagelberg](references/watercolour/Hagelberg_1813_Battlefield_Map.png) | Compare the hill west of Hagelberg with the woods and fields south of it. | Fine slope stipple, strong emerald dots and delicate alternating furrows have distinct weights. |
| [Quatre Bras](references/watercolour/Quatre_Bras_1815_Battlefield_Map.png) | Trace the crossroads south to the stream at Gemioncourt. | Cream roads of different widths remain clear over varied fields. The small stream is a simple muted blue stroke. |
| [Aspern–Essling](references/watercolour/Aspern_Essling_1809_Battlefield_Map.png) | Inspect the island channels and the farmland below Essling. | Broken pale strokes follow the current. Neighbouring parcels vary in direction, spacing, colour and visibility. |

## Decisions and experiments

### 01 Ground wash

The broader warm and cool transitions were well received. Keep the overlapping seasonal pigments and the independent dilution pattern. Elevation remains legible through slope bands while colour can cross height boundaries.

The first pass exposed too much pale paper in patches. The current version reduces the lift multiplier from `0.64` to `0.24` in [render.js](../js/render.js). Use this softer version as the working baseline. The final review approved this softer setting. Seasonal palette values were unchanged.

### 02 Paper texture — B approved

Tested finer tooth, sparse angled fibres and stronger pigment deposits in hollows in the final finish only. The wash, palettes and grain control are unchanged. Compared Rivoli 1797 Summer at 200 dpi in Node Canvas, including the road and roofs at Rivoli. Inspected all four seasons at 1000 px wide. Firefox rendered a preview and a 200 dpi canvas encoded as PNG. The export dialog and PDF were not tested. Node-only checks passed. The user requested stronger fibres and selected B after comparison with A. B uses four times as many fibres with longer, gently curved strokes and stronger relief. Keep B for subsequent passes.

### 03 Hills — candidate A approved

Compared with approved paper B at 200 dpi on Rivoli Summer. Dot spacing is 58% of its previous value and radius is 56%. The foot of each band varies with local noise while the crest and elevation ramp stay fixed. A lighter tint lets more of the wash through. Slope ink picks up the local ground colour. Checked the ridge by the river and hills inside the bend, all four seasonal previews at 1000 px wide, and Firefox preview and PNG canvas encoding at 200 dpi. Node-only checks passed. Export dialog and PDF remain untested.

### 04 Fields — candidate A approved

Rivoli uses generated field hexes. Each now holds two or three adjoining plots with a shared local bearing, alternating directions, variable ink, broken rows and occasional open corners. Hand-drawn parcel settings and rendering are unchanged. Compared Summer at 200 dpi, inspected all four seasonal previews, and checked Firefox preview and PNG canvas encoding. Node-only checks passed. Export dialog and PDF remain untested.

### 05 Forests — candidate B approved

Reduced random displacement in the staggered rows and varied the shape of the printed dots. The local wash, individual dot tone and approved paper tooth vary the ink coverage. Forest tint, density controls, palette values and orchard marks are unchanged.

Compared northern and southern woodland on the same saved Summer document at 200 dpi. All changed pixels were within 210 pixels of the four forest hex centres. Inspected four seasonal previews, Firefox preview and a 200 dpi PNG encoded from the browser canvas. Node-only checks passed. Export dialog and PDF remain untested.

The user liked A’s shapes but found the ink wear too strong. B keeps the shapes and spacing and reduces variation from paper tooth, wash and dot tone by about 70–75%. Compared A and B on the saved Summer map at 200 dpi. No changes outside the woodland neighbourhoods. The seasonal and browser checks above apply to A.

### 06 Water — candidate A approved

Estimated local channel width from bank distances. Narrow brooks get a quieter, smoother stroke. Wider water and lake edges use more of the editable bank colour. Broken pale strokes follow the current. An initial trial crowded the Rivoli bend, so the candidate uses fewer strokes along river lines. Marsh pool shading and seasonal palette values are unchanged.

Compared the saved Summer Rivoli bend and Garda bridge at 200 dpi. Used a separate test scene with a brook, river and island channel to compare widths and inspect all four seasons. Verified Firefox preview and PNG canvas encoding. Node-only checks passed. Export dialog and PDF remain untested.

### 07 Settlements and roads — candidate A approved

Kept road alignment, building positions and road widths fixed. Roof corners vary within the original footprints, with shared edges kept straight to avoid splitting wings. Village ink mixes the editable red and dark colours by region and building. A darker soft edge separates cream roads from pale ground, and tracks have slightly stronger ink.

Compared Garda, Rivoli and Castion on the same saved Summer document at 200 dpi. Rivoli has only standard roads, so a separate sample shows main roads, secondary roads and tracks. Node-only checks passed. Inspected Garda in four seasons and checked Firefox preview and PNG canvas encoding. Export dialog and PDF remain untested. Existing label overlaps at Affi and Castion need attention in pass 08.

### 08 Typography and grid — candidate A approved

Watercolour settlement names in Zilla Slab are 83% of their original width with a fine same-colour stroke. Only horizontal village names at the generated offset move down to clear their roofs. A manually placed name at exactly that default offset is indistinguishable from an automatic one. Tick width is reduced by 20% and opacity by 25%, with gaps under settlement names. Full grid lines, custom fonts and free labels retain their styling.

Compared both versions of the same saved Summer document at 200 dpi with Zilla Slab Bold explicitly loaded. Affi and Castion clear their roofs. Affi still crosses the road. Inspected Castion in four seasonal previews, verified custom offset handling and checked Firefox preview and PNG canvas encoding. Node-only checks passed. Editor dragging, export dialog and PDF remain untested.

### 09 Final review

Compared the archived pre-wash renderer with pass 08 using the same saved document and Zilla Slab Bold. Reviewed four seasons, a denser Summer variant with extra woods, fields and buildings, a sparse variant with terrain removed, and 200 dpi details at Castion, Garda and the hill inside the bend. These variants are test scenes. No art settings changed in review.

The quieter ticks and finer slopes leave roads easier to follow. Winter tracks and small fields are faint at sheet size. Affi clears the buildings but still sits across a road. Manual label dragging and physical printing remain untested.

Node-only checks passed. Checked the editor at fit-to-sheet scale in a temporary Firefox harness with draft loading bypassed. Exercised the app export handler using Node Canvas with substituted controls and download capture. The 3307 × 2339 PNG at 200 dpi matches the Summer map pixel for pixel inside the margins. Verified one landscape A3 PDF page and inspected the rasterized result. The browser download dialog was not exercised.

## Approved passes

The following treatments were approved together at final review.

- [x] **01 Ground wash** — implemented with softer highlights.
- [x] **02 Paper texture** — B approved with more pronounced curved fibres, fine tooth and uneven pigment absorption.
- [x] **03 Hills** — approved finer stipple, varying band width and local colour.
- [x] **04 Fields** — approved adjoining plots with alternating directions, broken rows and open ground.
- [x] **05 Forests** — B approved with irregular shapes and restrained ink wear.
- [x] **06 Water** — approved muted streams, darker banks and broken current strokes.
- [x] **07 Settlements and roads** — approved irregular roofs, regional ink variation and clearer road edges.
- [x] **08 Typography and grid** — approved condensed Zilla Slab and quieter ticks.
- [x] **09 Final review** — comparisons and checks completed. Approved on 17 December 2026.

## How to run each pass

1. Read the local style contract when available. Check [style defaults](../js/styles.js) and the [renderer](../js/render.js). Inspect the relevant reference crops and describe the proposed change.
2. Work on one visual layer per chat. Capture the same document, seed, scale, fonts and season before and after. Keep other settings fixed.
3. Show an interactive before/after comparison with a draggable divider. Include a detail crop at native resolution for texture changes. Identify where to look and any rendering limitations.
4. Iterate with the user. Check the other seasons, run `node tools/check.js --node-only`, and verify browser preview and export where possible. Record what was actually checked.
5. Update the decisions and checklist after review. Distinguish user feedback from proposals and record any rejected settings. Keep unrelated workspace edits separate.
