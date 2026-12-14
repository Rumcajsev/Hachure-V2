# Area maps: plan

Goal: a third kind of map in the app, an **area-movement map**. The game is played on areas: irregular shapes that
share borders, each big enough on paper for the game's counters. You paint the ground (woods, water, marsh, hills,
rivers), mark the places that must be areas of their own, and the app works out the layout. Hand editing is a
touch-up on top of that.

The prototype was `experiments/area-watercolour.html` (lost; its PDF exports were the reference).

## Decided

* **Areas are their own geometry**, not groups of hexes: polygons that share corners and borders. A border can take
  any shape; it follows a wood edge, the foot of a slope, a river.
* **Two layers.** The *ground* says what is there; the *areas* say how it is divided. The areas are made from the ground and
  adjusted by hand, so the same ground can be divided again with other settings.
* **Size is set in mm on paper**, because counters are physical. *Smallest* is the clear space every area must hold
  (the diameter of the largest circle that fits inside it); *Largest* is the most an area may measure across.
* **One drawing pipeline for every kind of map.** Hex, campaign and area maps are all drawn by `MM.renderMap` (and
  `MM.renderInk` for the Ink look) with the same terrain, rivers, roads, villages, labels and finish. What differs
  by kind is in one place, `js/kinds.js`: which tools there are, whether the hexes are hidden, and how mark sizes are
  read. The play layer (hex grid, or area borders) is one step, `drawGrid`, so a style change reaches every kind of
  map, in both looks.
* For now the ground is painted on small hidden hexes, as on campaign maps (the renderer smooths them away). Whether
  the ground should become free shapes too is open.

## The map file

```
doc.kind = 'area'
doc.areas = {
  v: 1,
  params: { min: 35, max: 80, follow: 0.6, seed: 1 },  // mm, mm, 0–1 how strongly borders keep to features
  keys: [{ id, x, y, name? }],          // key places: each gets an area of its own
  corners: [{ id, x, y }],              // where three or more areas (or an area and the sheet edge) meet
  borders: [{ id, a, b, l, r, pts }],   // a, b corner ids; l, r the areas left and right of a → b (null = off the sheet);
                                        // pts the line from a to b, ends included
  list: [{ id, n, x, y, water? }],      // n: the number shown; x, y: the middle of its clear space
  edited: true?,                        // changed by hand since it was made
}
```

The terrain detail (hidden hex size) is in mm on paper on an area map, since an area map need not be placed on real
ground.

## Making the areas (`js/areas.js`, no DOM, checked by `tools/check-areas.js`)

The work is done on a raster of about 1 mm cells over the sheet:

1. **Ground classes:** each cell gets its terrain (woods, marsh, water, fields, open) and level, from the hidden hexes,
   smoothed the way the renderer smooths them. River lines are drawn in as barriers. Water is not an area.
2. **Seeds:** every key place; then each patch of one ground (a wood, a hill top) big enough to hold the smallest
   area; then even fill to a spacing worked out from *Smallest* and *Largest*.
3. **Growth:** every seed grows over the cells at once (multi-source Dijkstra, 8 neighbours). Stepping from one
   ground to another costs extra (*Follow features*), and a river cannot be crossed, so borders settle on features.
4. **Fit loop:** move each seed to the middle of its area, grow again; an area without the clear space loses its
   seed; one wider than *Largest* is split in two along its long axis; ground no seed reached gets a seed. Repeat
   until nothing changes.
5. **Outline:** the cell edges between different areas become borders between corners. They are smoothed and
   thinned, so the shapes are free, and each area's clear space and width are measured on the final polygons.

## MVP

1. Area map kind in New map; tool list and style groups by kind (`js/kinds.js`).
2. Ground with the brushes, rivers and trace image already there.
3. Key place tool.
4. Areas card on the Map tab: Smallest, Largest, Follow features, Generate, and how many areas fit the range.
5. The generator above.
6. Borders drawn with the grid's style (colour, weight, hand-drawn), broken where areas meet, hidden along rivers;
   area numbers.
7. Drag a corner, merge two areas, undo, save and load.

## Later, one at a time

1. Size overlay: each area's clear space, red where too small.
2. Must-be borders.
3. Split an area along a drawn line.
4. Keep hand edits when generating again.
5. Real ground (Pick the area…), as on campaign maps.
6. Border kinds (river, bridge, crest, impassable).
7. Game data: area terrain, side bands, objectives.
8. Paint an area; Draw borders.
9. Random maps (areas first, then terrain).
