/* node tools/check-layout.js: the production layout (js/layout.js): edge shapes, centring, excluded hexes,
   reserved spaces, files, undo and Extend map. The drawing itself is checked in tools/check-browser.html. */
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const ctx = vm.createContext({ window: {}, structuredClone, setTimeout, clearTimeout, console });
for (const name of ['util', 'hex', 'styles', 'kinds', 'geo', 'import-lines', 'campaign', 'areas', 'render', 'render-kit', 'imperial-engrave', 'imperial-woods', 'render-imperial', 'render-staff', 'render-operational', 'generator', 'layout', 'files', 'history']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), ctx, { filename: name });
}
const M = ctx.window.MM, L = M.Layout, { readMap, encode } = M.Files;
const ok = (name) => console.log('  ok  ', name);
const plain = (v) => JSON.parse(JSON.stringify(v)); // values from the vm's realm
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const SQ3 = Math.sqrt(3);

console.log('Production layout');
for (const orient of ['pointy', 'flat']) for (const anchor of [true, false]) {
  const doc = M.newDoc({ size: 'A4', landscape: true, margin: 10 });
  doc.orient = orient; doc.gridAnchor = anchor; doc.gridOffset = { x: 7, y: -11 };
  // an older map has no layout: it lays out exactly as before
  assert.equal(L.active(doc), false);
  assert.deepEqual(JSON.parse(JSON.stringify(L.sheet(doc))), { x: -50, y: -50, w: doc.width + 100, h: doc.height + 100, off: { x: 0, y: 0 } });

  const lay = L.ensure(doc);
  lay.edge = 'whole';
  let g = L.geometry(doc);
  assert.ok(g.cells.length > 20);
  for (const c of g.cells) for (const p of c.poly) assert.ok(p[0] > -1e-6 && p[1] > -1e-6 && p[0] < doc.width + 1e-6 && p[1] < doc.height + 1e-6, 'whole hexes stay on the map');
  // every hex that fits whole is kept
  const whole = M.Hex.cover(doc, 0).filter(([q, r]) => { const [x, y] = M.Hex.center(q, r, doc); return M.Hex.corners(x, y, doc.hexSize, orient).every((p) => p[0] >= -1e-3 && p[1] >= -1e-3 && p[0] <= doc.width + 1e-3 && p[1] <= doc.height + 1e-3); });
  assert.equal(g.cells.length, whole.length);
  assert.ok(g.bbox[0] >= 0 && g.bbox[2] <= doc.width);

  lay.edge = 'half';
  g = L.geometry(doc);
  const [x0, y0, x1, y1] = g.rect, s = doc.hexSize, o = M.Hex.origin(doc);
  const [sx, sy] = orient === 'flat' ? [1.5 * s, (SQ3 / 2) * s] : [(SQ3 / 2) * s, 1.5 * s];
  // the edges run through hex centres, as near the map area's edge as they can
  for (const [v, o0, st] of [[x0, o.x, sx], [x1, o.x, sx], [y0, o.y, sy], [y1, o.y, sy]]) assert.ok(near(((v - o0) / st) % 1 === 0 ? 0 : Math.abs(Math.round((v - o0) / st) - (v - o0) / st), 0, 1e-6));
  assert.ok(x0 >= 0 && x0 < sx + 1e-6 && y0 >= 0 && y0 < sy + 1e-6 && x1 <= doc.width && x1 > doc.width - sx - 1e-6 && y1 <= doc.height && y1 > doc.height - sy - 1e-6);
  // no slivers: every cell is a whole, a half or a quarter hex
  const full = (3 * SQ3 / 2) * s * s;
  const areaOf = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length]; a += u[0] * v[1] - v[0] * u[1]; } return Math.abs(a) / 2; };
  for (const c of g.cells) {
    const f = areaOf(c.poly) / full;
    assert.ok([1, 0.5, 0.25].some((t) => near(f, t, 1e-6)), `cell ${c.key} is ${f.toFixed(3)} of a hex`);
  }
  const total = g.cells.reduce((a, c) => a + areaOf(c.poly), 0);
  assert.ok(near(total, (x1 - x0) * (y1 - y0), 1e-3), 'the half hexes tile the rectangle');
  // its outline is the rectangle
  const perim = g.edges.reduce((a, [p, q]) => a + Math.hypot(q[0] - p[0], q[1] - p[1]), 0);
  assert.ok(near(perim, 2 * (x1 - x0 + y1 - y0), 1e-3));

  // a clipped board's cells cover the whole map area, the corners included
  lay.edge = 'clip';
  const clipped = L.geometry(doc).cells.reduce((a, c) => a + areaOf(c.poly), 0);
  assert.ok(near(clipped, doc.width * doc.height, 1e-3), 'clipped cells tile the map area');
  lay.edge = 'half';

  // centring slides the sheet so the board sits in the middle
  lay.centre = true;
  const sh = L.sheet(doc);
  assert.ok(near(x0 - sh.x, sh.x + sh.w - x1, 1e-6) && near(y0 - sh.y, sh.y + sh.h - y1, 1e-6));
  lay.edge = 'whole';
  const gw = L.geometry(doc), shw = L.sheet(doc);
  assert.ok(near(gw.bbox[0] - shw.x, shw.x + shw.w - gw.bbox[2], 1e-6) && near(gw.bbox[1] - shw.y, shw.y + shw.h - gw.bbox[3], 1e-6));
  lay.edge = 'clip';
  assert.deepEqual(JSON.parse(JSON.stringify(L.sheet(doc).off)), { x: 0, y: 0 }, 'a clipped map does not move');
}
ok('whole hexes stay on the map; half hexes run through centres, tile the rectangle and leave no slivers; clipped cells tile the map area (pointy and flat)');
ok('centring puts the board in the middle of the sheet');

{
  const doc = M.newDoc({ size: 'A5', landscape: true, margin: 8 });
  const lay = L.ensure(doc);
  // the outline round a whole-hex board goes round an excluded (blank) hex too, but not round one with an outline
  lay.edge = 'whole';
  const g0 = L.geometry(doc), inner = g0.cells.find((c) => M.Hex.neighbors(c.q, c.r).every(([a, b]) => g0.cells.some((d) => d.q === a && d.r === b)));
  assert.ok(inner);
  const len = (g) => g.edges.reduce((a, [p, q]) => a + Math.hypot(q[0] - p[0], q[1] - p[1]), 0);
  const base = len(g0);
  assert.equal(L.setExcluded(doc, [inner.key], true), 1);
  assert.equal(L.setExcluded(doc, [inner.key], true), 0, 'excluding twice changes nothing');
  assert.ok(near(len(L.geometry(doc)), base + 6 * doc.hexSize, 1e-3));
  lay.excludedLook = 'outline';
  assert.ok(near(len(L.geometry(doc)), base, 1e-3));
  assert.ok(L.geometry(doc).cells.find((c) => c.key === inner.key).excluded);
  assert.equal(L.setExcluded(doc, [inner.key], false), 1);
  assert.deepEqual([...lay.excluded], []);
  // rectangle selection: hexes whose centres are in the box
  const keys = L.hexesIn(doc, 0, 0, doc.width / 2, doc.height / 2);
  assert.ok(keys.length > 3 && keys.every((k) => { const [q, r] = M.Hex.parse(k), [x, y] = M.Hex.center(q, r, doc); return x <= doc.width / 2 && y <= doc.height / 2; }));
  ok('excluding and restoring hexes; a blank one opens a hole in the border, an outlined one does not; rectangle selection');

  // excluded hexes are not destructive: the terrain under them stays
  doc.hexes[inner.key] = { e: 2, t: 'forest' };
  L.setExcluded(doc, [inner.key], true);
  assert.deepEqual({ ...doc.hexes[inner.key] }, { e: 2, t: 'forest' });
  L.setExcluded(doc, [inner.key], false);
  assert.deepEqual({ ...doc.hexes[inner.key] }, { e: 2, t: 'forest' });
  ok('excluding a hex keeps what is painted on it');

  // reserved spaces are placed in mm from the sheet's corner, and slide with a centred sheet
  lay.spaces.push(L.space({ x: 10, y: 20, w: 50, h: 15, outline: true }));
  assert.deepEqual([...L.spaceRect(doc, lay.spaces[0])], [-40 + 50, -40 + 100, 250, 75]);
  lay.edge = 'half'; lay.centre = true;
  const sh = L.sheet(doc), r = L.spaceRect(doc, lay.spaces[0]);
  assert.ok(near(r[0], sh.x + 50) && near(r[1], sh.y + 100));
  lay.centre = false; lay.edge = 'clip';
  ok('reserved spaces sit at their mm position on the sheet');

  // files: saved and opened again, unknown choices fall back, nonsense is refused, older files have none
  L.setExcluded(doc, ['1,1', '2,1'], true);
  lay.border = { style: 'double', color: '#112233', width: 0.4, shape: 'hex' };
  lay.edge = 'half'; lay.centre = true; lay.excludedLook = 'outline';
  const again = readMap(encode(doc, 'map'));
  assert.deepEqual(plain(again.layout), plain(doc.layout));
  const fwd = readMap(JSON.stringify({ ...doc, layout: { ...doc.layout, edge: 'spiral', border: { style: 'wavy', width: 1 } } }));
  assert.equal(fwd.layout.edge, 'clip'); assert.equal(fwd.layout.border.style, 'none'); assert.equal(fwd.layout.border.width, 1);
  for (const bad of [{ excluded: ['a,b'] }, { spaces: [{ x: 0, y: 0, w: -1, h: 2 }] }, { border: { width: -2 } }, [], 'whole']) {
    assert.throws(() => readMap(JSON.stringify({ ...doc, layout: Array.isArray(bad) || typeof bad !== 'object' ? bad : { ...doc.layout, ...bad } })));
  }
  const legacy = JSON.parse(JSON.stringify(doc)); delete legacy.layout;
  assert.equal(readMap(JSON.stringify(legacy)).layout, undefined);
  assert.equal(L.active(readMap(JSON.stringify(legacy))), false);
  assert.equal(M.newDoc().layout, undefined, 'a new map starts with no layout');
  ok('layout saved and opened again; later choices fall back; invalid layouts refused; older maps open unchanged');

  // undo and redo take layout edits back and forth
  const h = M.createHistory();
  const before = JSON.stringify(doc.layout);
  h.snapshot(doc);
  L.setExcluded(doc, ['3,3'], true);
  doc.layout.spaces.push(L.space({ x: 1, y: 1, w: 5, h: 5 }));
  const after = JSON.stringify(doc.layout);
  let step = h.undo(doc);
  assert.equal(JSON.stringify(step.doc.layout), before);
  assert.equal(step.viewOnly, false);
  step = h.redo(step.doc);
  assert.equal(JSON.stringify(step.doc.layout), after);
  ok('undo and redo of layout edits');

  // Extend map slides excluded hexes with the drawing; reserved spaces stay on the sheet
  const sh2 = M.Hex.snapShift(doc, 300, 200), ex = [...doc.layout.excluded];
  M.shiftContent(doc, sh2);
  assert.deepEqual(plain(doc.layout.excluded), ex.map((k) => { const [q, r] = M.Hex.parse(k); return M.Hex.key(q + sh2.q, r + sh2.r); }).sort());
  ok('Extend map moves excluded hexes with the drawing');

  // only battle maps have a layout
  const area = M.Areas.setup(M.newDoc({ size: 'A5' }), { terrain: 4 });
  area.layout = JSON.parse(JSON.stringify(doc.layout));
  assert.equal(L.active(area), false);
  assert.equal(M.Kinds.hasTool(area, 'exclude'), false);
  assert.equal(M.Kinds.hasTool(doc, 'exclude'), true);
  ok('area and campaign maps have no layout or Exclude tool');
}
console.log('layout checks passed');
