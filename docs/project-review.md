# Hex Map Atelier review

15 December 2026 · revision `f969554`

Start with **T1–T3 and U1–U2**. A user should be able to try a look, open an example, undo the change, close the editor and confidently resume their map.

P1 items protect work. P2 items address editing friction and responsiveness. P3 items improve maintainability or polish. Only T1 was reproduced end to end as a persistence failure. Other technical findings come from source inspection and the checks described below.

## Technical fixes and improvements

| Priority | Finding | Change and acceptance check |
| --- | --- | --- |
| P1 · T1 | **Undo can be lost on reload.** On Rivoli, choose Ink plan, wait a second, undo to Watercolour, wait and reload. Ink plan returns. Ordinary Undo and Redo call `setDoc`, which only schedules a save for its lightweight update path. Open, New and Random also depend on callers to save. [Document lifecycle](../js/app.js#L277) | Schedule persistence for every committed document change. Keep startup hydration separate. Test reload after Undo, Redo, New, Open, Random and example replacement, with no intervening edit. |
| P1 · T2 | **Autosave failures are invisible.** A single localStorage entry is written after 600 ms. Write errors are ignored and a restore error silently opens the demo. [Write](../js/app.js#L311) · [Restore](../js/app.js#L3016) | Flush pending edits when the page is hidden. Retain the last good revision and offer a JSON download if storage fails. Simulate a full store, unreadable draft and immediate tab close. Verify that opening another tab cannot silently overwrite a newer revision. |
| P1 · T3 | **A style file can be mistaken for a map.** Both use JSON. The map loader fills defaults without checking file type. A failed Open also takes a snapshot and clears Redo before parsing. Style import has no local error handler. [Map loader](../js/app.js#L2820) · [Style import](../js/app.js#L2754) | Identify file kind and version, recognize older formats, validate geometry and collections before replacing state. Try a style in Open, a map in Import style and broken JSON. Preserve map, Undo and Redo on failure. |
| P1 · T4 | **Trace images can disappear between projects.** Startup purges every stored image except the active map’s. A separate JSON saved without embedding depends on that cache. [Startup](../js/app.js#L3024) · [Purge](../js/trace.js#L42) | Keep referenced images with saved drafts and make cleanup explicit. Save A without embedding, work on B, reload and reopen A. Its image should still resolve on the same browser. |
| P2 · T5 | **Area generation blocks interaction.** A 30 ms delay lets the busy label appear, then generation runs synchronously. Node fixtures took about 2–4 seconds each. [Generation](../js/app.js#L2256) | Run generation in a worker or yield between rounds. Let users cancel. Discard results if the map has changed. Check that the editor repaints and Cancel leaves history intact. |
| P2 · T6 | **History copies the full document up to 150 times.** Even a label move duplicates imported terrain and networks. Undo also parses and serializes both states for comparison. [History](../js/app.js#L289) | Measure memory and undo latency on a large campaign. Share unchanged datasets, cap history by bytes and retain full checkpoints for bulk operations. Verify 150 small edits and a full undo/redo cycle. |
| P2 · T7 | **Keyboard handling depends on focus.** Focused form fields bypass Save. Global Space prevents normal button activation, and blur only ends paint drags. [Keyboard](../js/app.js#L1448) · [Blur](../js/app.js#L1367) | Handle Save consistently, preserve text editing and native button keys, and clear pan state on blur. Test typing a label, saving, tabbing to Export, pressing Space and switching windows during a pan. |
| P2 · T8 | **Editor workflows lack automated coverage.** The two checks exercise area and campaign logic. | Add browser tests for T1–T4, painting and undo, switching looks, and PNG/PDF dimensions. Run both existing scripts and browser tests with one command. |
| P3 · T9 | **Several independent features share a 3,029-line controller.** [Editor](../js/app.js) | Extract persistence and history first, then export. Keep the existing install-free launch and use T8 to check each extraction. |

## Product, UX and UI improvements

| Priority | Opportunity | Proposed behavior |
| --- | --- | --- |
| P1 · U1 | **Make saving visible.** Export is prominent, while Save, Open and Undo share a cog menu. | Show the project name, Undo/Redo and a File menu. Distinguish “Saved in this browser”, “Save project (.json)” and “Export PNG/PDF”. Show a persistent recovery action on save failure. |
| P1 · U2 | **Protect the current project when exploring.** Random map and both examples replace the canvas immediately. | Open examples as independent drafts or retain a named recovery point before replacement. Make the previous project recoverable after reload. |
| P1 · U3 | **Give trace saving a real Cancel action.** The current confirmation downloads a file without the image when Cancel is pressed. [Save dialog](../js/app.js#L2815) | Offer “Include image”, “Save without image” and “Cancel”. Show estimated size and explain when the original image will be needed. Cancel should produce no file. |
| P2 · U4 | **Use the empty Edit panel for onboarding.** A fresh visit shows Rivoli, 15 tool icons and one sentence. Campaign and Area are hidden inside New map. | Keep the sample visible. Add New map, Open project and a brief first edit such as “Select a village to move or rename it”. Preview all three map kinds in New map with their starting requirements. |
| P2 · U5 | **Make compact windows usable.** At 768 × 600 the preview selector covers hint text and the inspector obscures much of the sheet after resizing. | Collapse the inspector, reserve a separate row for hints and label preview quality. Keep a fitted sheet fitted on resize while preserving deliberate zoom and pan. |
| P2 · U6 | **Make controls understandable by keyboard and screen reader.** The initial Edit tab appeared selected visually but all four tabs reported unselected. Many form captions are spans. [Tabs](../js/app.js#L231) · [Rows](../js/app.js#L1551) | Expose selected tabs and pressed tools, associate labels with controls, add arrow navigation and restore focus after rebuilding a panel. Verify the active look and each slider name by keyboard. |
| P2 · U7 | **Explain area sizing before generation.** The lake fixture reached 123 mm for an 80 mm target. Width is intentionally flexible. The UI already lists exceptions after generation. | Rename “Largest” to “Target maximum”, explain the hard clearance requirement inline and block impossible combinations where minimum exceeds maximum. Keep the existing jump-to-area buttons. |
| P3 · U8 | **Make print output predictable.** The dialog gives good dimensions and print instructions, but the canvas may include reference layers. | Add a print preview with margins and a short list of hidden overlays, including trace and Staff checks. Explain that PDF contains a raster image at the chosen DPI. |

## Verification

- All JavaScript files in `js/` and `tools/` passed `node --check`. Both `node tools/check-areas.js` and `node tools/check-campaign.js` passed.
- Reviewed the local editor at 1280 × 720 and 768 × 600, including the menu, New map, World, Style and Export dialogs. Reproduced T1 on localhost.
- Live geographic imports, downloaded output fidelity, storage exhaustion and cross-browser behavior remain unverified. Generator timings are from Node, not browser measurements.
