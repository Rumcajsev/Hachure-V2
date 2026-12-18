# Shift snapping for roads and rivers

The Road and River tools place a **free point** on a plain click. A **Shift-click** snaps the point and, from the
click before, makes the stretch between. Hex (Battle) maps and area maps both do this. Campaign maps keep their own
town-to-town road tool, so Shift does nothing extra there. The rules live in `js/path-snap.js` (`MM.PathSnap`, no
DOM). `js/app.js` only wires them to the mouse, the keys and the preview.

## What a Shift-click does

| Tool | Hex map | Area map |
| --- | --- | --- |
| Road | Snaps to the middle of the hex under the mouse. From the point before, the road is routed through the hexes between: A* over the hexes, round water (all but closed), marsh and woods, and across few level changes. | Snaps to the middle of the land area under the mouse (`areas.list[].x, y`, the middle of its clear space). From the point before, the road is routed through the areas between: the shortest way through areas that share a border, crossing each border where it runs most directly from one middle to the next. Water areas are left out. |
| River | Snaps to the nearest hex corner. From a snapped corner before it, the river follows the hex edges: the shortest way, kept near the straight line between the two clicks and, where it has a choice, along lower ground. | Snaps to the nearest point on a border two areas share (borders on the sheet edge are left out). From a snapped border point before it, the river follows the borders, using their drawn lines, curves included, through the corners where they meet. |

* **Mixing free and snapped clicks.** Each click is one step. A road routes from the hex or area of the point
  before, even if that point was free. A river follows edges or borders only between two Shift-clicks; from a free
  point it runs straight to the snapped one. A free click after a snapped one adds just its own point.
* **Natural roads.** A routed road is eased before it is added: its corners are rounded off twice, and points on a
  near-straight run are dropped. On a hex map that is within 0.12 of a hex, and on an area map within 1.5 mm. A point
  that would move into worse ground than its hex is left where it was, so the easing never pulls a road into water.
  The renderer's own smoothing then gives the curve.
* **Area maps use the visible areas only.** The hidden terrain hexes play no part in snapping or routing on an area
  map. `tools/check-path-snap.js` paints the whole hidden grid as water to check this.
* **No areas yet.** Before *Make areas* has run, or if the layout is missing, a Shift-click places a free point. A
  flash says to make the areas first, and the tool options say so too. A road Shift-clicked onto a water area is placed
  freely too.
* **Same spot twice.** A second Shift-click in the same hex, area or corner adds nothing.

## Editing, finishing and undo

* While drawing, the preview shows the stretch the next click would add. With Shift held it also outlines the hex or
  area the click snaps to (a ring marks a corner or border point). The outline shows before the first click too.
* **Backspace** takes back the whole of the last click, a routed stretch included. **Enter**, double-click or
  right-click finishes; **Esc** cancels. The finished line is one undo step, as before, and is saved like any other
  road or river.
* The routed points are ordinary path points: drag them, double-click to add one, **Del** removes one. **Shift-drag**
  snaps a dragged road or river point to the hex or area middle, or to the hex corner or border.
* Free points still join other roads, rivers and villages as before (hold **Alt** to place them exactly). The old
  *Snap to hex centres* and *Snap to hex corners* toggles are gone: Shift does their job, per click.

## Limits

* Routes are worked out for each click alone: one road does not plan round another road, and a river routed along
  area borders does not go round existing rivers.
* A hex road routes round water but can still cross it when there is no way round on the map (a river, say). Bridges
  then come as usual.
* An area road goes through the middle of each area it passes, where the area's number sits. Drag a point to move it
  aside.
* On an area map, borders that touch water areas count as shared borders, so a river can follow a lake shore.

## Checks

`node tools/check-path-snap.js` (run by `node tools/check.js`) covers hex and area targets, routing round water,
edge-following along hex corners, border-following with curves, mixed free/snapped lines, Backspace, the same spot
twice, missing areas, and that area maps ignore the hidden hexes. `tools/check-browser.html` draws mixed roads and
snapped rivers in the editor on both kinds of map.
