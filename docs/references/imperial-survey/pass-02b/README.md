# Pass 02b · Woodland styles and stand falloff

Before: the approved Pass 02a-DEF designs (`../pass-02a-def/woods-def.js`). After: production `js/imperial-woods.js` with the shared stand falloff, chosen through `doc.style.impWoodStyle`. Same scenes, seeds and crops; Copperplate unless stated. Left column before, right column after.

Re-render: `sh docs/references/imperial-survey/pass-02b/run.sh` (headless Edge or Chrome; `only=seven`, `k3=0` to narrow). Log with timings, repeatability and ink metrics: [render-log.txt](render-log.txt).

| Scene | Playing size (k = 1, 5 px/mm) | Magnified edge (3×, 15 px/mm) |
|---|---|---|
| Lone hex, level 0 and on a hill slope | [img/isolated.jpg](img/isolated.jpg) | [img/isolated-3x.jpg](img/isolated-3x.jpg) |
| Seven connected hexes | [img/seven.jpg](img/seven.jpg) | [img/seven-3x.jpg](img/seven-3x.jpg) |
| One-hex corridor over a ridge | [img/narrow.jpg](img/narrow.jpg) | [img/narrow-3x.jpg](img/narrow-3x.jpg) |
| Wooded hillside | [img/hillside.jpg](img/hillside.jpg) | [img/hillside-3x.jpg](img/hillside-3x.jpg) |
| Battlefield (Staff example) | [img/battlefield.jpg](img/battlefield.jpg) | [img/battlefield-3x.jpg](img/battlefield-3x.jpg) |
| Battlefield, D/E/F × Copperplate / Hand-Tinted / Chromolithograph | [img/presets.jpg](img/presets.jpg) | |

Ink metrics on a flat copy of the seven-hex scene (mean darkness in 18 px squares; paper ≈ 0.147): see the `metrics` lines in the log. After: shared borders stay at or above the centre hex, the outer fringe (0.85 apothem out) drops by about a third, ring-hex centres stay full.
