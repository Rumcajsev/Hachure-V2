# Working on Hachure

## Settings and tool options

Build every setting, tool option and panel control from the shared components in `js/ui.js` (`MM.ui`), styled by `css/ui.css`. `docs/settings-components.md` says which component fits which job.

- Don't hand-build `input`, `select`, `textarea`, checkbox or range elements in a panel. Don't add control sizes or new control styles in `css/app.css`.
- Use one control per setting. If people would type an exact number (mm, counts, angles), it gets a stepper. If they judge it by eye (opacity, strength, spread), it gets a slider. 2–4 visible choices are segments, a wrapping preset list is chips, and a long list is a select. On/off is a toggle.
- In `js/app.js`, prefer `control(obj, key, spec, onChange)` and `row(label, control)`. They handle undo. Elsewhere, call `MM.ui.*` and commit in its callback.
- If nothing fits, extend `js/ui.js` and `css/ui.css`, update the guide and `experiments/settings-components.html`, then use the new component. Don't add a one-off.
- `node tools/check-ui.js` fails on hand-built controls in the panel files. Run `node tools/check.js --node-only` before handing work back.

## Icons

Use **Tabler Icons** (MIT, `24×24` stroke grid) vendored in `js/icons.js` (`MM.Icons`) for all UI icons.

- Prefer `MM.Icons.svg(name)` in JS and matching Tabler `24×24` paths in `index.html`. Keep CSS stroke widths consistent (`1.6px` on `#tools`, `1.65px` on buttons and chrome).
- When a new UI icon is needed, vendor its Tabler path into `js/icons.js` (stripping inline `fill`/`stroke`/`stroke-width` attributes so CSS controls them) rather than loading an external CDN or hand-drawing a mismatched icon.
- Only draw a bespoke SVG when a cartography concept has no Tabler equivalent (like `bigriver` and `works`), matching Tabler's `24×24` grid and rounded stroke caps/joins.
