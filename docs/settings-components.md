# Inspector settings components

Every setting in the side panel is built from the components in `js/ui.js` (`MM.ui`), styled by `css/ui.css`. New tools, panels and settings use them too. Don't hand-build inputs, selects, checkboxes or sliders, and don't add per-panel sizes for controls. `node tools/check-ui.js` (part of `node tools/check.js`) fails when a panel does.

`experiments/settings-components.html` shows every control working together on a small map.

## Pick the control by what the user does

| The user wants to… | Component | Examples |
| --- | --- | --- |
| Group related settings | `MM.ui.section(title)` or an `<h3>` in a `section` | Paper & grid, Layout, Border |
| Collapse a group of settings | `MM.ui.disclosure(title, opts)` | Paper size, Margins, Map details |
| Name a setting | `MM.ui.row(label, control, opts)` | Every setting |
| Turn one option on or off | `MM.ui.toggle(checked, onChange)` | Follow hex edges, Centre on sheet |
| Choose among 2–4 options, all visible | `MM.ui.segments(selected, choices, opts)` | Border style, Hex edges, Tier, Orientation |
| Pick one preset from a longer list that wraps | `MM.ui.chips(selected, choices, opts)` | River size, Terrain, Look, Season |
| Choose from a long list | `MM.ui.select(value, options, onChange)` | Paper size, Font |
| Set an exact number | `MM.ui.stepper(value, opts)` | Margin, border width, hex size, sides, counts, angles |
| Adjust a value by eye | `MM.ui.slider(value, opts)` | Opacity, strength, spread, contrast, cover |
| Pick a colour | `MM.ui.colour(key, value, commit, opts)` (js/colours.js) | Ink, background, border colour |
| Name or describe something | `MM.ui.text(value, opts)` | Town name, symbol text |
| Run a command, or switch a tool on | `MM.ui.button(label, onClick, opts)`, `MM.ui.buttons(...)` | Make areas, Remove, Fit hex |
| Explain a setting or a problem | `MM.ui.hint(text, { tone })`, or `row(..., { hint })` | Map area size, invalid input |

### Stepper or slider?

Ask whether anyone would type a specific number for the setting.

- **Yes: use a stepper.** `[ −  12 mm  + ]`. Sizes in mm, counts, sides, metres, angles. Type a value, then Enter or leave the field to commit; Escape restores the value. − and + step, and holding repeats. Shift gives ten steps, and so do PageUp and PageDown in the field. Steps settle briefly before they commit, so a run of clicks is one change, and the app merges repeated changes to one setting into a single undo step. Angles step in 15° and accept any typed whole degree.
- **No, it's judged by eye: use a slider.** Label, track and read-only value, all on one row; there is no reset button. Give a `def` and double-clicking the slider (or pressing Delete on it) resets to it, in one undo step. When the default lies strictly inside the range it sits in the middle of the track, marked, and the thumb snaps to it when dragged close. The value commits when the thumb is released; arrow keys step by value, and Escape restores.
- **Never both for one setting.** Don't put a slider next to a number box, and don't stretch a slider across the full panel width.

### Segments, chips or select?

- **2–4 short choices: segments.** Every option is visible, and the arrow keys move between them. `control()` in app.js turns a `select` spec with up to 3 short options into segments automatically. Pass `ui: 'select'` to keep a dropdown.
- **A wrapping list of presets: chips.** Chips can show a colour swatch, and `multi: true` lets several be on at once. A list of commands, such as areas to jump to, is buttons in a `.chips` box, not chips.
- **A long list: select.**

## How components behave

- **Commits.** Components only report values. `onCommit(value)` runs when the user settles on a value, and the panel does the undo snapshot, the save and the redraw. A component never commits the value it was built with, so clicking the selected option adds no undo step.
- **Previews.** `onInput` (stepper, slider, text) and `onPreview` / `onCancel` (segments) are for a temporary look that leaves the saved map untouched, like the border width and the Layout segments.
- **Labels.** `row()` links its label to a single field. A row with several controls becomes a named group, and a toggle row is one big label. Steppers and sliders take their accessible names from the row, so don't pass `label` when they are in a row.
- **Layout.** Every row has a label column and a 208 px control column (`--ui-ctl`), and every control is 32 px tall. Rows sit 14 px apart (`--ui-row-gap`) and panels have 18 px side padding (`--ui-pad`); use those tokens, not new numbers. Colour swatches are 26 px squares (`--ui-swatch`). Anything selected or on uses the one accent (`--accent` with `--on-accent` text): segments, chips, pressed buttons, switches, the slider thumb and fill, the ring round a chosen swatch. Use `{ stack: true }` when the control needs the full width: long segment lists, wrapping chips, text areas. Hide a setting that doesn't apply instead of disabling it, as width and colour are hidden when the border is off.
- **Keyboard.** All of these use native controls, so Tab reaches each one. Arrow keys move inside segment groups and chips.

## In app.js

For a setting bound to an object property, `control(obj, key, spec, onChange)` picks the component and handles undo:

```js
box.append(row('Opacity', control(t, 'opacity', { type: 'range', min: 0.05, max: 1, step: 0.01 }, upd)));         // slider
box.append(row('Sides', control(o, 'sides', { type: 'range', ui: 'stepper', min: 3, max: 8, step: 1 }, upd)));      // stepper
box.append(row('Rotation', control(o, 'rot', ROTATION, upd)));                                                       // 15° stepper
box.append(row('Canal', control(o, 'canal', { type: 'check' }, upd)));                                               // toggle
box.append(row('Orientation', control(doc, 'orient', { type: 'select', options: [['pointy', 'Pointy top'], ['flat', 'Flat top']] }, upd))); // segments
```

`mmStepper(value, { min, max, step }, apply)` is a stepper for sizes on the sheet in mm. For anything else, call the component and commit in the callback:

```js
box.append(row('Follow hex edges', MM.ui.toggle(S.snapWorks, (on) => (S.snapWorks = on))));
box.append(row('Tier', MM.ui.segments(tier, [['village', 'Village'], ['town', 'Town'], ['city', 'City']], { onPick: setTier })));
box.append(row('Cover', MM.ui.slider(cover, { min: 0, max: 100, step: 1, format: (v) => v + '%', onCommit: setCover })));
```

The World, Network and Coast panels get `row` from app.js and call `MM.ui` directly.

## Adding a component

If no component fits, add one to `js/ui.js` and `css/ui.css`. Add a row to the table above and an example to the prototype page, and list it in `tools/check-ui.js`. Don't build a one-off control inside a panel.

### Collapsible sections and illustrated choices

Use `MM.ui.disclosure(title, { key, summary, open, sample, name, trailing, onBeforeToggle })` for a related set of settings. Append its `group` to the panel and rows to its `body`. Keep the key stable across value changes so focus and open state survive rebuilds. Update `note.textContent` when a setting changes without a rebuild. Pass a shared `name` to make sibling groups close automatically (one open at a time) with a short expand/collapse animation that respects `prefers-reduced-motion`. Use `trailing` for a header action (like an eye toggle) placed before the chevron, and `onBeforeToggle(opening, body)` to lazily fill a body right before it opens.

For measurements, put the current value and unit in the summary. For visual settings, pass a decorative sample element and describe the controls in a short subtitle. Map details use the close-up thumbnails in `assets/details/` mapped by `detailSamples` in `js/app.js`. Replacing a tile does not change the setting or its stored name.

For a style picker, use `MM.ui.chips` with an `image` URL and optional `caption` on each choice. Use the same scene for each style. The image fades under the label and stays sharp at the opposite edge. Leave unselected cards free of status badges. Pass `drawer` (a DOM node) only on choices that have presets to expand beneath the active card; choices without a `drawer` stay collapsed when selected. For compact equal-width preset grids inside a drawer, call `MM.ui.chips(selected, choices, { layout: 'tiles' })` with `swatches` (colour bar) or `dots` (dot trio) on each choice; pass `null` when customised so no preset tile is selected, and call `box.setSelected(next)` to sync after edits without rebuilding the panel. Keep ordinary presets as compact chips.
