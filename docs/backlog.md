# Product backlog

## U4 · First-time onboarding

Deferred for later review. See the [project review](project-review.md).

- Keep the Rivoli sample visible. When the Edit panel is empty, offer **New map** and **Open project** alongside a first editing tip, such as “Select a village to move or rename it.”
- Show the usual selection or tool controls as soon as the user starts editing.
- In **New map**, preview Hex, Campaign and Area maps and briefly explain what each needs to get started.

## City visuals across map styles

Revisit how **City** settlements look across Watercolour, Staff map, and Operational so cities read more authentically and distinctly in each style (footprint/urban blocks, roof/ground treatment, walls, and label hierarchy).

## Map imprint (“Made with hachure.app”)

Add a subtle, style-matched attribution imprint (`Made with hachure.app`) in one corner so exported and shared maps naturally credit Hachure without looking like a pasted-on badge.

- **Style per look:** Match each renderer's typography, ink colour, and paper finish—italic `labelFont` in warm ink drawn before the grain/vignette pass in Watercolour; engraved directly onto the ink plate before press/patina in Imperial Survey (tucked inside the inner neatline when enabled); matching lettering ink and paper halo in Staff map and Operational.
- **Sizing & placement:** Size in physical mm (~2.2–2.5 mm tall via `MM.PXMM`) in the bottom-right corner (inset inside the map edge so it works at any margin including `0` and shows in screenshots as well as exports; confirm whether outer-margin placement is preferred when a sheet margin is present). Suppress on tiny thumbnails such as the Home gallery preview.
- **Baked in & metadata:** Render directly onto the canvas (no DOM overlay or UI toggle) so it isn't trivially stripped; update PDF `/Creator` in `js/export.js` and add a PNG `tEXt` (`Software: hachure.app`) chunk. Consider bundling/minifying `js/` on deploy for light DevTools tamper friction.


## Production layout, second release

The first release (Map tab → Layout, `js/layout.js`) covers background, edge modes, centring, borders, excluded hexes, reserved spaces and the production preview. Deferred:

- **Layered exports:** the map, the border and the reserved spaces as separate layers (or separate files) for finishing in a layout program.
- **Bleed:** extra artwork past the trim line, with trim / crop marks, for professional printing.
- Possibly: layout for Area and Point to Point maps (border and reserved spaces only; their hexes are hidden terrain detail), dragging reserved spaces in the view, and the layout in Home previews.
