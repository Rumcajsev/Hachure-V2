# Map Style Contract

Every map style ("look") in Hachure draws the **same** map data with the **same** editor tools and item options. Switching looks must never hide, rename, or silently drop terrain types, items, or map kinds.

## 1. Registering a new style

Create `js/render-<name>.js`, load it in [index.html](../index.html) after `js/render-kit.js`, and register it with `MM.defineLook(name, spec)` ([js/styles.js](../js/styles.js)):

- `label`, `tip` — button label and tooltip in the **Style → Look** switcher.
- `render(doc, k, opt)` — returns an opaque `<canvas>` sized `Math.round(doc.width * k) × Math.round(doc.height * k)`.
- `prefix` — unique camelCase prefix (e.g. `'ink'` → `inkPaper`, `inkWood`). Every key in `defaults` **must** start with `prefix` followed by an uppercase letter so `MM.lookOwning(key)` isolates caches cleanly.
- `defaults` — initial values for all style-owned keys (auto-merged into `MM.DEFAULT_STYLE`).
- `labelFont(st)` — returns the active font name used for place/campaign lettering (used for hit-testing & name placement).
- `swatches(st)` — returns `{ levels: [6 hexes], terrain: { clear, forest, field, water, marsh }, parcels: [4 hexes] }` so Edit-panel chips automatically reflect the style.
- `drawsAreas` / `drawsNetwork` — set `true` if `render()` calls `MM._render.drawAreas` / `MM._render.drawNetwork` in its own layer order; otherwise `MM.renderMap` draws them on top automatically.
- `straightRoads(st)` (optional) — return `true` to render roads as straight runs with filleted corners.

Add the look's Style-tab groups to `STYLE_UI` in [js/app.js](../js/app.js) tagged with its `name`. Never add look-specific branches to tool options or object selection panels.

## 2. Feature coverage checklist

Every style must render all of the following in its own visual language:

| Category | Required variants |
|---|---|
| **Hex terrain** | `clear`, `forest`, `field`, `water`, `marsh` |
| **Elevation** | Levels `0`–`5` |
| **Field parcels** (`doc.parcels`) | Tints `yellow`/`light`/`green`/`deep`/`none` + `tintStrength`; textures `none`, `lines`, `pale`, `cross`, `orchard` (drawn **under** woods & marsh) |
| **Roads** (`doc.roads`) | `main` (Main road), `road` (Secondary road), `track` (Track), `railroad` (Railroad — auto railroad bridges over water) + width `w` |
| **Waterways** (`doc.rivers`, `doc.bigRivers`) | Natural rivers & tapered brooks (`size`, `taperStart`, `taperEnd`), straight banked **Canals** (`canal: true`), big rivers & islands (`island: true`) |
| **Crossings** (`doc.crossings` + auto) | `bridge`, `ford`, `railroad` (Railroad bridge) |
| **Fieldworks** (`doc.works`) | Entrenchments (`flip`, `smooth`), via `MM._render.drawWorks` |
| **Forts** (`doc.forts`) | `bastion` & `star`, sides/size/rot/ravelins/barracks, **and** parade grounds (`MM._render.drawFortGrounds` under roads/rivers + `MM._render.drawForts`) |
| **Settlements** (`doc.towns`) | Unified `tier` (`village`, `town`, `city` via `MM.settlementTier`), `layout`, `count`, `spread`, `bsize`, Style-controlled roof colours, `walls` (`none`/`wall`/`bastion`), `ground` (`none`/`pale`/`grey`/`rose`), `rampart` (`earth`/`stone`), tier-scaled labels |
| **Lone buildings** (`doc.houses`) | Shapes `block`, `pair`, `L`, `U` — honouring `gm.flip` (`ctx.scale(1, gm.flip)`) and Style-controlled roof colour |
| **Labels & Markers** (`doc.labels`, `doc.markers`) | Respect `font`, `weight`, `size`, `rot`, `spacing`, `color`, `italic`, `align`; hex markers via `MM._render.drawMarkers` |
| **Map kinds** | `hex` (Battle), `area` (Area), `campaign` (Point-to-Point). Use `MM.Kinds.markScale(doc)` for paper-sized marks and hide hex-only overlays when `MM.Kinds.hiddenGrid(doc)` is `true` |

## 3. Verifying a new style

1. **Automated parity checks** (automatically iterate every look in `MM.LOOKS`):
   ```sh
   node tools/check.js --node-only
   ```
   And run browser checks (`node tools/check.js`, then open the printed URL) to verify real canvas rendering across Hex, Area, and Campaign maps for every look.
2. **Side-by-side visual comparison sheet** (auto-discovers every look in `MM.LOOKS`):
   ```sh
   node tools/style-sheet.js
   ```
   Opens/writes a self-contained HTML sheet rendering a kitchen-sink Hex map, Area map, and Campaign map in every registered style.
