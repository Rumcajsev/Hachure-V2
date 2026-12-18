/* Checks for js/path-snap.js: Shift-click snapping and routing for the Road and River tools on hex and area maps,
   and lines drawn with free and snapped clicks mixed (Backspace, repeated clicks, missing areas).
   Usage: node tools/check-path-snap.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = { window: { MM: {} }, Math, JSON, Object, Array, Map, Set, Float32Array, Float64Array, Uint8Array, Int32Array, Number, String, Infinity, NaN, console, Date };
ctx.window.window = ctx.window;
vm.createContext(ctx);
const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
for (const f of ['js/util.js', 'js/hex.js', 'js/styles.js', 'js/kinds.js', 'js/areas.js', 'js/path-snap.js']) run(f);
const MM = ctx.window.MM, P = MM.PathSnap, H = MM.Hex;

let fails = 0;
const check = (ok, what) => { console.log((ok ? '  ok   ' : '  FAIL ') + what); if (!ok) fails++; };
const near = (a, b, tol = 0.2) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
const free = (p) => [p[0], p[1]];
const segD = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
};
const lineD = (p, L) => { let d = Infinity; for (let i = 0; i < L.length - 1; i++) d = Math.min(d, segD(p, L[i], L[i + 1])); return d; };

/* ---------- hex maps ---------- */
console.log('Hex map');
{
  const doc = MM.newDoc();
  const c = (q, r) => H.center(q, r, doc);
  check(P.mode(doc, 'road') === 'hex' && P.mode(doc, 'river') === 'hex' && P.mode(doc, 'works') === null, 'Shift snaps roads and rivers on a hex map');
  check(P.ready(doc, 'road') === '', 'hex maps are always ready to snap');

  // a road snaps to the middle of the hex under the mouse
  const [x3, y3] = c(3, 3), t = P.target(doc, 'road', [x3 + doc.hexSize * 0.4, y3 - doc.hexSize * 0.3]);
  check(t.k === 'hex' && t.q === 3 && t.r === 3 && near([t.x, t.y], [x3, y3], 1e-6), 'road target is the hex middle');

  // plain ground: the routed road ends on the snapped hex and keeps near the straight line
  const a = { k: 'hex', q: 2, r: 3, x: c(2, 3)[0], y: c(2, 3)[1] }, b = P.target(doc, 'road', c(10, 6));
  const pts = P.route(doc, 'road', [a.x, a.y], a, b);
  check(near(pts[pts.length - 1], [b.x, b.y]), 'routed road ends on the snapped hex');
  check(pts.every((p) => segD(p, [a.x, a.y], [b.x, b.y]) < doc.hexSize * 1.1), 'routed road keeps within a hex of the straight line');
  check(pts.length < H.line(2, 3, 10, 6).length, 'routed road is eased: fewer points than hexes crossed');

  // a wall of water with one gap: the road goes through the gap, not across the water
  const wall = new Set();
  for (let r = -2; r < 20; r++) if (r !== 7) { const k = H.key(6, r); doc.hexes[k] = { t: 'water' }; wall.add(k); }
  const cells = P.hexPath(doc, [2, 4], [10, 4]);
  check(cells.every(([q, r]) => !wall.has(H.key(q, r))), 'road route avoids water hexes');
  check(cells.some(([q, r]) => q === 6 && r === 7), 'road route takes the gap in the water');
  for (let i = 1; i < cells.length; i++) if (H.neighbors(...cells[i - 1]).every(([q, r]) => q !== cells[i][0] || r !== cells[i][1])) { check(false, 'route steps between neighbouring hexes'); break; }
  const s = P.target(doc, 'road', c(2, 4)), e = P.target(doc, 'road', c(10, 4));
  const eased = P.route(doc, 'road', [s.x, s.y], s, e);
  check(eased.every((p) => !wall.has(H.key(...H.fromPixel(p[0], p[1], doc)))), 'eased road points stay out of the water');
  for (const k of wall) delete doc.hexes[k];

  // a river snaps to the nearest hex corner and follows the hex edges between two Shift-clicks
  const rv = P.target(doc, 'river', [x3 + 1, y3 + doc.hexSize * 0.9]);
  const corners = H.corners(x3, y3, doc.hexSize, doc.orient);
  check(rv.k === 'corner' && corners.some((v) => near(v, [rv.x, rv.y], 1e-6)), 'river target is a hex corner');
  const to = P.target(doc, 'river', c(9, 7));
  const edge = P.route(doc, 'river', [rv.x, rv.y], rv, to);
  check(near(edge[edge.length - 1], [to.x, to.y]), 'river along edges ends on the snapped corner');
  const full = [[rv.x, rv.y], ...edge];
  check(full.every((p, i) => !i || Math.abs(Math.hypot(p[0] - full[i - 1][0], p[1] - full[i - 1][1]) - doc.hexSize) < 0.2), 'every river step is one hex edge');
  const isCorner = (p) => { const [q, r] = H.fromPixel(p[0], p[1], doc), [cx, cy] = H.center(q, r, doc); return Math.abs(Math.hypot(p[0] - cx, p[1] - cy) - doc.hexSize) < 0.2; };
  check(full.every(isCorner), 'every river point is a hex corner');
  // from a free point a river runs straight to the snapped corner
  check(P.route(doc, 'river', [rv.x + 30, rv.y], null, to).length === 1, 'river from a free point goes straight to the snapped corner');

  // mixed clicks in one road: free, snapped, free, snapped; Backspace takes back whole sections
  const d = P.start('road');
  P.add(doc, d, [13, 17], false, free);
  check(d.pts.length === 1 && near(d.pts[0], [13, 17], 0) && d.at === null, 'plain click places a free point exactly');
  const o1 = P.add(doc, d, c(8, 2), true, free);
  check(near(d.pts[d.pts.length - 1], c(8, 2)) && d.at.k === 'hex' && o1.pts.length >= 1, 'Shift-click after a free point routes to the hex middle');
  const n1 = d.pts.length;
  P.add(doc, d, [c(8, 6)[0] + 7, c(8, 6)[1] - 3], false, free);
  check(d.pts.length === n1 + 1 && d.at === null, 'a free click after a snapped one adds just its point');
  const o2 = P.add(doc, d, c(14, 6), true, free);
  check(d.pts.length === n1 + 1 + o2.pts.length && near(d.pts[d.pts.length - 1], c(14, 6)), 'Shift-click after a free click routes from it');
  const before = d.pts.length, again = P.add(doc, d, [c(14, 6)[0] + 2, c(14, 6)[1] + 2], true, free);
  check(again.pts.length === 0 && d.pts.length === before, 'a second Shift-click in the same hex adds nothing');
  check(P.back(d) && d.pts.length === n1 + 1 && d.at === null, 'Backspace takes back the whole routed section');
  check(P.back(d) && d.pts.length === n1 && d.at && d.at.k === 'hex', 'Backspace again restores the snapped click before');
  P.back(d); check(!P.back(d) && d.pts.length === 0, 'Backspace empties the line');
  // a line of other tools (no steps) loses one point per Backspace
  const w = { type: 'works', pts: [[0, 0], [1, 1]] };
  check(P.back(w) && w.pts.length === 1, 'lines without steps lose one point');

  // a dragged point snaps with Shift
  check(near(P.snapOne(doc, 'road', [x3 + 3, y3 + 2]), [x3, y3]), 'Shift-drag snaps a road point to the hex middle');

  // campaign maps have no Shift snapping
  const camp = MM.newDoc(); camp.kind = 'campaign';
  check(P.mode(camp, 'road') === null && P.plan(camp, P.start('road'), [5, 5], true, free).pts[0][0] === 5, 'campaign maps leave Shift-clicks free');
}

/* ---------- area maps ---------- */
console.log('Area map');
{
  const A = MM.Areas, mm = MM.PXMM;
  const doc = A.setup(MM.newDoc({ size: 'A3', landscape: true, margin: 10 }), { terrain: 4 });

  // before the areas are made: Shift-clicks place free points and say why
  check(P.mode(doc, 'road') === 'area' && /Make areas/.test(P.ready(doc, 'road')), 'an area map without areas is not ready to snap');
  const pre = P.plan(doc, P.start('road'), [40, 50], true, free);
  check(pre.pts.length === 1 && near(pre.pts[0], [40, 50], 0) && pre.at === null && /Make areas/.test(pre.why), 'without areas a Shift-click is free and says why');
  doc.areas = undefined;
  check(/Make areas/.test(P.ready(doc, 'river')) && P.target(doc, 'river', [40, 50]) === null && P.snapOne(doc, 'river', [40, 50]) === null, 'no area layout at all is handled');
  A.setup(doc, { terrain: 4 });

  A.generate(doc);
  const Ar = doc.areas, landList = Ar.list.filter((a) => !a.water);
  check(landList.length > 6 && P.ready(doc, 'road') === '', 'areas made: ready to snap');

  // a road snaps to the area's middle, never to a hidden hex
  const a0 = landList[0], t = P.target(doc, 'road', [a0.x + 3, a0.y + 2]);
  check(t.k === 'area' && t.id === a0.id && near([t.x, t.y], [a0.x, a0.y], 1e-6), 'road target is the area middle');

  // two areas far apart: the road goes through areas that share borders, ending on the target's middle
  let far = null;
  for (const b of landList) if (!far || Math.hypot(b.x - a0.x, b.y - a0.y) > Math.hypot(far.x - a0.x, far.y - a0.y)) far = b;
  const from = { k: 'area', id: a0.id, x: a0.x, y: a0.y }, to = P.target(doc, 'road', [far.x, far.y]);
  const pts = P.route(doc, 'road', [a0.x, a0.y], from, to);
  check(near(pts[pts.length - 1], [far.x, far.y]), 'area road ends on the snapped area middle');
  check(pts.length >= 2, 'area road routes through the areas between');
  const ids = P.areaPath(Ar, a0.id, far.id);
  let neighbourly = ids && ids[0] === a0.id && ids[ids.length - 1] === far.id;
  for (let i = 1; neighbourly && i < ids.length; i++) if (!A.neighbours(Ar, ids[i - 1]).some((n) => n.id === ids[i])) neighbourly = false;
  check(neighbourly && ids.length > 2, 'area road goes through successive areas that share a border');
  check(ids.every((id) => !A.areaById(Ar, id).water), 'area road keeps to land areas');
  // the line itself only crosses areas on that route (the easing never cuts through another area)
  const line = [[a0.x, a0.y], ...pts], onRoute = new Set(ids);
  let inside = true;
  for (let i = 1; i < line.length; i++) for (let k = 0; k <= 8; k++) {
    const f = k / 8, at = A.areaAt(doc, line[i - 1][0] * (1 - f) + line[i][0] * f, line[i - 1][1] * (1 - f) + line[i][1] * f);
    if (at && !onRoute.has(at.id)) inside = false;
  }
  check(inside, 'area road line stays within the routed areas');
  // the hidden hexes play no part: water painted under the whole map changes nothing
  const saved = doc.hexes;
  doc.hexes = {};
  for (const [q, r] of H.cover(doc)) doc.hexes[H.key(q, r)] = { t: 'water' };
  const again = P.route(doc, 'road', [a0.x, a0.y], from, to);
  check(JSON.stringify(again) === JSON.stringify(pts), 'area routes ignore the hidden hexes');
  const tHex = P.target(doc, 'road', [a0.x + 3, a0.y + 2]);
  check(tHex.k === 'area' && tHex.id === a0.id, 'area targets ignore the hidden hexes');
  doc.hexes = saved;

  // a road Shift-clicked onto water is placed freely
  const wet = Ar.list.find((a) => a.water);
  if (wet) { const o = P.plan(doc, P.start('road'), [wet.x, wet.y], true, free); check(o.at === null && o.pts.length === 1, 'a road Shift-clicked on water is free'); }

  // a river snaps to a shared border and follows the borders as drawn, curves and all
  const shared = Ar.borders.filter((b) => b.l !== null && b.r !== null && b.l !== b.r);
  const lines = shared.map((b) => b.pts);
  const onBorder = (p) => lines.some((L) => lineD(p, L) < 0.3);
  const s0 = P.target(doc, 'river', [a0.x, a0.y]);
  check(s0.k === 'border' && onBorder([s0.x, s0.y]), 'river target lies on a shared border');
  const s1 = P.target(doc, 'river', [far.x, far.y]);
  const riv = P.route(doc, 'river', [s0.x, s0.y], s0, s1);
  check(near(riv[riv.length - 1], [s1.x, s1.y], 0.15), 'river along borders ends on the snapped border point');
  check(riv.every(onBorder), 'every river point lies on a shared border');
  // the points in between follow the border lines too, not shortcuts across areas
  const full = [[s0.x, s0.y], ...riv];
  let follows = true;
  for (let i = 1; i < full.length; i++) for (let k = 1; k < 4; k++) {
    const f = k / 4, m = [full[i - 1][0] * (1 - f) + full[i][0] * f, full[i - 1][1] * (1 - f) + full[i][1] * f];
    if (!lines.some((L) => lineD(m, L) < 0.3 * mm)) follows = false;
  }
  check(follows, 'river keeps to the border lines between its points');
  // along a single border: the stretch between two points on it, with its curve
  const long = shared.reduce((m, b) => (b.pts.length > m.pts.length ? b : m));
  const i0 = 1, i1 = long.pts.length - 2;
  const u = P.target(doc, 'river', long.pts[i0]), v = P.target(doc, 'river', long.pts[i1]);
  const along = P.route(doc, 'river', [u.x, u.y], u, v);
  check(along.every((p) => lineD(p, long.pts) < 0.3) && (i1 - i0 < 3 || along.length >= 2), 'river along one border keeps its curve');

  // mixed river: free, snapped, snapped (follows), free, snapped (straight)
  const d = P.start('river');
  P.add(doc, d, [20, 20], false, free);
  P.add(doc, d, [a0.x, a0.y], true, free);
  check(d.pts.length === 2 && d.at.k === 'border', 'river: Shift-click after a free point goes straight to the border');
  const n = d.pts.length, o = P.add(doc, d, [far.x, far.y], true, free);
  check(d.pts.length === n + o.pts.length && o.pts.length >= 2, 'river: Shift-click after a snapped one follows the borders');
  P.add(doc, d, [far.x + 5, far.y + 5], false, free);
  check(d.at === null && P.back(d) && d.at && d.at.k === 'border', 'river: Backspace after a free point restores the snap before');
  check(P.back(d) && d.pts.length === n, 'river: Backspace takes back the followed section');

  // a dragged river point snaps to the nearest border
  check(onBorder(P.snapOne(doc, 'river', [a0.x, a0.y])), 'Shift-drag snaps a river point onto a border');
}

console.log(fails ? `${fails} failed` : 'All path snapping checks passed');
process.exit(fails ? 1 : 0);
