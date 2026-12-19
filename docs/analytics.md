# Hachure event guide

Open Hachure in [Umami Cloud](https://cloud.umami.is/). Use the event names below to inspect properties. Choose a date range beginning after deployment.

| Question | What to measure |
| --- | --- |
| Which tools reach the most editors? | Compare sessions with `tool-used` by `tool`. Filter to a map kind where each tool is available. |
| Which tools get the most work? | Sum `tool-edits.count` by `tool`. Counting events measures reporting intervals. |
| Which styles make it to print? | Compare `look` on `map-create` and `export-success`. Exports include reopened maps and repeats. |
| Which defaults need attention? | Filter `style-setting` by `look`, then compare `key` and `direction`. A change may be undone. |
| Which export sizes and quality matter? | Group `export-success` by `paper`, `format` and `dpi`. Compare failures at the same settings. |

## Reading the counts

One page load starts a fresh set of counters. A visit here means that page load, which may differ from Umami's session grouping. Map events include `kind` (hex, area, campaign) and `look` (watercolour, imperial, operational, staff or other). A page view records the app opening. Blocked tracking, Do Not Track, early interactions before the script loads and interrupted visits can leave gaps.

## Getting started

| Event | Trigger and properties |
| --- | --- |
| app-start | Home action clicked. `via` is new, continue, open or example. A click can be cancelled. |
| map-create | Wizard committed a map. `source` is blank, random, world or trace. Includes paper and orientation. |
| wizard-exit | Wizard closed without creating a map. Includes kind and last step (1 map type, 2 starting point, 3 setup). Going back alone does not count. Campaign skips step 2. |
| project-open | A project file loaded successfully. |
| project-save | Project JSON download initiated. Excludes autosaves. |

## Editing

| Event | Trigger and properties |
| --- | --- |
| tool-used | First recorded canvas edit per tool, kind and look per page load. Simply selecting a tool does not count. |
| tool-edits | Estimated edit count for one tool in a reporting interval, across maps and styles. |
| panel-open | Explicit tab selection by click or keyboard, once per panel, kind and look per page load. |
| style-select | Style picker selection. Compare previous `from` with current `look`. |
| style-setting | Style control change. Includes setting key and direction or toggle state. |
| colour-change | Colour control changed. Includes the setting key and direction, excludes the colour itself. |
| map-setting | Change to a tracked map or paper control such as grid offset. |
| tool-setting | Change to a tracked tool option. Brush size reports the zero-based preset index. |
| style-reset | Reset to default requested. Look refers to the previous style. |
| style-import | Style file read and applied. |
| style-export | Style download requested. |
| production-preview | Entered the sheet preview. |
| preview-quality | Editor quality changed. 0.35 Draft, 0.5 Normal, 0.75 Fine, 1 Full. Independent of export DPI. |

Setting events cover instrumented controls only. Repeated changes to the same key, direction and choice are generally counted once per page load, kind and look. Brush changes count individually. Direction is higher, lower or default relative to a known style default, otherwise changed. Centred sliders include the first adjustment per direction rounded to tens on a −100 to 100 scale. Options use zero-based menu position. Toggles report enabled.

## Real-world data

| Event | Trigger and properties |
| --- | --- |
| place-search | Place lookup requested. No search string or result. |
| trace-load | Reference image attached or trace map created. |
| world-import | Layer imported or selected in a completed world wizard. Layer names include elevation, cover, coast, rivers, roads, lines and places. Single-layer retries use elev, cover or osm. A batch can produce several events. |
| world-import-cancel | Active world wizard job cancelled. The wizard can stay open. |
| world-import-failed | World wizard, batch or single-layer operation failed. Partial failures handled inside a batch may be absent. |

## Export and activity

| Event | Trigger and properties |
| --- | --- |
| export-open | Export dialog opened. |
| export-success | PDF or PNG generated and download initiated. Does not confirm saving or printing. |
| export-failed | Export raised an error. Reason is too-large, memory or other. A disabled export button does not count. |
| session-summary | Incremental activity summary every five minutes and when the page becomes hidden, if there is activity. Sum active_seconds, edits and exports. Tools counts distinct tools per interval, so do not sum it for unique tools. |

Exports include format, dpi (72, 100, 150, 200 or 300), paper, orientation, width_mm, height_mm, width_px and height_px when available. Success adds size_kb (rounded bytes divided by 1024), render_ms (including preparation and encoding), visit_edits and visit_active_seconds. Visit totals are cumulative across maps and exports. Do not sum them.

Edit counts approximate undo checkpoints followed by a change. Merged changes may count once. Active time sums gaps under 60 seconds between editor pointer presses, keystrokes, wheel and input events. Hiding the page breaks the timer. Closing a tab may lose the last interval.
