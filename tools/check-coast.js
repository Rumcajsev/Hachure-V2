/* Checks for js/coast.js on real coasts: OpenFreeMap's ocean tiles saved in tools/fixtures/ (tools/coast-fixture.js)
   over the Hel Peninsula (whole, and its narrow neck at 300 m a hex), the Venetian lido and the Øresund.
   Usage: node tools/check-coast.js
   For each map and detail: the sea agrees with the tiles everywhere farther than the tolerance from the shore; no
   seam along a tile edge; no shore line crosses another (narrow spits and straits stay open); every ring lies within
   the map plus a hex; islands of a fair size are kept; the same result twice; fewer points at lower detail. Then the
   map side: the hex rule, the water hexes left to the sea when drawing, Extend map, a moved or rescaled map, the
   file check, and campaign roads and areas that keep off the sea. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = { window: { MM: {} }, Math, JSON, Object, Array, Map, Set, WeakMap, Float32Array, Float64Array, Uint8Array, Int32Array, Number, String, Infinity, NaN, console, Date, performance, setTimeout, DOMException, Promise };
ctx.window.window = ctx.window;
vm.createContext(ctx);
const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
ctx.MM = ctx.window.MM;
for (const f of ['js/util.js', 'js/hex.js', 'js/styles.js', 'js/kinds.js', 'js/geo.js', 'js/import.js', 'js/coast.js', 'js/campaign.js', 'js/areas.js']) run(f);
const MM = ctx.window.MM, Co = MM.Coast, Geo = MM.Geo, SQ3 = Math.sqrt(3);

let failed = 0;
const ok = (cond, msg) => { console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${msg}`); if (!cond) failed++; };

const MAPS = require('./fixtures/coast-maps.json');
function makeDoc(m) {
  const hexSize = 40, mpu = m.mph / (hexSize * SQ3), width = Math.round(m.cols * hexSize * SQ3), height = Math.round(m.rows * hexSize * 1.5);
  return { version: 3, width, height, hexSize, orient: 'pointy', gridOffset: { x: 0, y: 0 }, gridAnchor: true, seed: 1, hexes: {}, rivers: [], roads: [], bigRivers: [],
    style: JSON.parse(JSON.stringify(MM.DEFAULT_STYLE)), geo: { lat: m.lat, lon: m.lon, x: width / 2, y: height / 2, mpu } };
}
const unpack = (s) => ({ z: s.z, extent: s.extent, version: s.version, tiles: s.tiles.map((t) => ({ z: t.z, x: t.x, y: t.y, tx: t.tx, rings: t.rings.map((f) => { const r = []; for (let i = 0; i < f.length; i += 2) r.push([f[i], f[i + 1]]); return r; }) })) });
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `coast-${name}.json`), 'utf8'));
// the tiles read for this detail, or the nearest zoom the fixture holds
function rawFor(fx, doc, detail) {
  const z = Co.plan(doc, detail).z, zs = Object.keys(fx.sets).map(Number);
  return unpack(fx.sets[z] || fx.sets[zs.reduce((a, b) => (Math.abs(b - z) < Math.abs(a - z) ? b : a))]);
}
// every pair of crossing segments among the lines (a closed line repeats its first point)
function crossings(lines, cell) {
  const grid = new Map(), segs = [];
  lines.forEach((P, li) => { for (let i = 1; i < P.length; i++) {
    const s = { li, i, a: P[i - 1], b: P[i], n: P.length }; segs.push(s);
    for (let gx = Math.floor(Math.min(s.a[0], s.b[0]) / cell); gx <= Math.floor(Math.max(s.a[0], s.b[0]) / cell); gx++)
      for (let gy = Math.floor(Math.min(s.a[1], s.b[1]) / cell); gy <= Math.floor(Math.max(s.a[1], s.b[1]) / cell); gy++) { const k = gx + ',' + gy; (grid.get(k) || grid.set(k, []).get(k)).push(segs.length - 1); }
  } });
  const bad = new Set();
  for (const L of grid.values()) for (let p = 0; p < L.length; p++) for (let q = p + 1; q < L.length; q++) {
    const s = segs[L[p]], t = segs[L[q]];
    if (Co._test.crosses(s.a, s.b, t.a, t.b)) bad.add(Math.min(L[p], L[q]) + ',' + Math.max(L[p], L[q]));
  }
  return bad.size;
}
// largest connected component of cells where pred holds, on a grid of step; returns its cells' touching map sides
function components(doc, pred, step) {
  const W = Math.ceil(doc.width / step), H = Math.ceil(doc.height / step), lab = new Int32Array(W * H).fill(-1), out = [];
  for (let i0 = 0; i0 < W * H; i0++) {
    if (lab[i0] >= 0 || !pred(((i0 % W) + 0.5) * step, (Math.floor(i0 / W) + 0.5) * step)) continue;
    const c = { n: 0, left: false, right: false, top: false, bottom: false }, stack = [i0];
    lab[i0] = out.length;
    while (stack.length) {
      const i = stack.pop(), x = i % W, y = Math.floor(i / W);
      c.n++; if (!x) c.left = true; if (x === W - 1) c.right = true; if (!y) c.top = true; if (y === H - 1) c.bottom = true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = x + dx, Y = y + dy, j = Y * W + X;
        if (X < 0 || Y < 0 || X >= W || Y >= H || lab[j] >= 0 || !pred((X + 0.5) * step, (Y + 0.5) * step)) continue;
        lab[j] = out.length; stack.push(j);
      }
    }
    out.push(c);
  }
  return out.sort((a, b) => b.n - a.n);
}

const DETAILS = [0.01, 0.04, 0.1, 0.2];
for (const m of MAPS) {
  const fx = fixture(m.name), doc = makeDoc(m);
  console.log(`\n${m.name}: ${m.note}`);
  let prevPts = Infinity;
  const hi = rawFor(fx, doc, Co.MIN); // one set of tiles for the point counts, so only the detail differs
  for (const d of DETAILS) {
    const raw = rawFor(fx, doc, d), t0 = Date.now(), b = Co.build(doc, raw, d), ms = Date.now() - t0, tol = b.tol, C = Co.plan(doc, d).clip;
    const test = Co.seaTest(b.rings, doc.hexSize);
    // the sea agrees with the tiles away from the shore: a point counts when the tiles say the same within tol + a hair all round
    const r = tol * 1.05 + doc.hexSize * 0.01, step = Math.min(doc.width, doc.height) / 140;
    let checked = 0, wrong = 0, seaPts = 0;
    for (let y = step / 2; y < doc.height; y += step) for (let x = step / 2; x < doc.width; x += step) {
      const s = Co.seaAt(raw, doc, x, y);
      let far = true;
      for (let a = 0; a < 16 && far; a++) for (const rr of [r * 0.5, r]) if (Co.seaAt(raw, doc, x + Math.cos(a * 0.3927) * rr, y + Math.sin(a * 0.3927) * rr) !== s) { far = false; break; }
      if (!far) continue;
      checked++; if (s) seaPts++;
      if (test(x, y) !== s) wrong++;
    }
    // no seam: no ring edge inside the map runs along a tile edge (constant x or y in tile units)
    const E = raw.extent, z = raw.z, toTile = (p) => { const [la, lo] = Geo.toLatLon(doc.geo, p[0], p[1]); return [Geo.merc.x(lo, z) * E, Geo.merc.y(la, z) * E]; };
    let seams = 0;
    const inner = (p) => p[0] > 1 && p[1] > 1 && p[0] < doc.width - 1 && p[1] < doc.height - 1;
    for (const R of b.rings) for (let i = 0; i < R.length; i++) {
      const a = R[i], c = R[(i + 1) % R.length];
      if (!inner(a) || !inner(c)) continue;
      const A = toTile(a), B = toTile(c);
      for (const k of [0, 1]) { const line = Math.round(A[k] / E) * E; if (Math.abs(A[k] - line) < 0.6 && Math.abs(B[k] - line) < 0.6) seams++; }
    }
    const inside = b.rings.every((R) => R.every((p) => p[0] >= C.x0 - 0.1 && p[0] <= C.x1 + 0.1 && p[1] >= C.y0 - 0.1 && p[1] <= C.y1 + 0.1));
    const cross = crossings(b.rings.map((R) => [...R, R[0]]), doc.hexSize * 2);
    const again = JSON.stringify(Co.build(doc, raw, d).rings) === JSON.stringify(b.rings);
    const pts = Co.build(doc, hi, d).points;
    console.log(`  detail ${d} (${Co.detailName(d)}, ${(tol * doc.geo.mpu).toFixed(0)} m): zoom ${raw.z}, ${b.rings.length} rings, ${b.points} points, ${b.islands} islands, ${b.km.toFixed(1)} km of shore, ${ms} ms`);
    ok(checked > 1000 && wrong === 0, `sea and land agree with the tiles at all ${checked} points away from the shore (${wrong} wrong, ${seaPts} at sea)`);
    ok(seams === 0, `no seam along a tile edge (${seams})`);
    ok(cross === 0, `no shore crosses another or itself (${cross})`);
    ok(inside, 'every ring lies within the map plus a hex');
    ok(again, 'the same rings twice');
    ok(pts <= prevPts, `no more points than at finer detail (${pts} on the same tiles)`);
    prevPts = pts;
    // islands: every real island at least two tolerances across (area) and wholly on the map is still there
    const loops = Co._test.shorelines(raw).filter((l) => l.closed).map((l) => l.pts.map((p) => Geo.toMap(doc.geo, Geo.merc.lat(p[1] / E, z), Geo.merc.lon(p[0] / E, z))));
    const big = loops.filter((P) => Co._test.area(P) < -4 * tol * tol && P.every((p) => p[0] > 0 && p[1] > 0 && p[0] < doc.width && p[1] < doc.height));
    // (an island counts when the tiles have land points well inside it; one that thin is only a line either way)
    const fair = [], kept = [];
    for (const P of big) {
      const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]), inner = [];
      const st = Math.max(tol, (Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys)) / 60);
      for (let y = Math.min(...ys); y < Math.max(...ys); y += st) for (let x = Math.min(...xs); x < Math.max(...xs); x += st)
        if (!Co.seaAt(raw, doc, x, y) && [0, 1, 2, 3, 4, 5, 6, 7].every((a) => !Co.seaAt(raw, doc, x + Math.cos(a * 0.785) * r, y + Math.sin(a * 0.785) * r))) inner.push([x, y]);
      if (inner.length < 3) continue;
      fair.push(P);
      if (inner.filter(([x, y]) => !test(x, y)).length >= inner.length * 0.9) kept.push(P);
    }
    ok(kept.length === fair.length, `islands of a fair size kept: ${kept.length} of ${fair.length}`);
  }
}

console.log('\nNarrow land and water: the neck of the Hel Peninsula at 300 m a hex');
{
  const m = MAPS.find((x) => x.name === 'hel-battle'), fx = fixture(m.name), doc = makeDoc(m);
  for (const d of DETAILS) {
    const b = Co.build(doc, rawFor(fx, doc, d), d), test = Co.seaTest(b.rings, doc.hexSize), step = doc.hexSize * 0.08;
    const land = components(doc, (x, y) => !test(x, y), step), sea = components(doc, test, step);
    ok(land[0].left && land[0].right, `${Co.detailName(d)}: the peninsula stays one strip of land from edge to edge`);
    ok(sea.length >= 2 && sea[1].n > sea[0].n * 0.2, `${Co.detailName(d)}: the open sea and the Bay of Puck stay apart`);
  }
}

console.log('\nThe map: hex rule, drawing, Extend map, a moved map, the file');
{
  const m = MAPS.find((x) => x.name === 'hel'), fx = fixture(m.name), doc = makeDoc(m), b = Co.build(doc, rawFor(fx, doc, 0.04), 0.04);
  const test = Co.seaTest(b.rings, doc.hexSize), shares = Co.hexShares(doc, test);
  const atSea = [...shares].filter(([, s]) => s >= 0.5).map(([k]) => k), coastal = [...shares].filter(([, s]) => s > 0.1 && s < 0.5).map(([k]) => k);
  const inland = [...shares].filter(([k, s]) => s === 0 && MM.Hex.neighbors(...MM.Hex.parse(k)).every(([q, r]) => !shares.get(MM.Hex.key(q, r)))).map(([k]) => k);
  // a hand-painted forest out at sea, a land-cover water hex half on land, an inland lake
  doc.hexes[atSea[0]] = { t: 'forest', e: 1 };
  doc.hexes[coastal[0]] = { t: 'water' };
  doc.hexes[inland[0]] = { t: 'water' };
  const before = JSON.stringify(doc.hexes);
  const clear = Co.hexChanges(doc, b.rings, 'clear'), all = Co.hexChanges(doc, b.rings, 'all'), none = Co.hexChanges(doc, b.rings, 'none');
  ok(clear.length === atSea.length - 1 && !clear.some(([k]) => k === atSea[0]), `clear hexes only: ${clear.length} hexes mostly at sea painted water, the hand-painted forest kept`);
  ok(all.length === atSea.length && all.some(([k]) => k === atSea[0]), 'every hex: the forest out at sea too');
  ok(!none.length, 'leave the hexes: none changed');
  ok(!clear.some(([k]) => k === coastal[0] || k === inland[0]), 'no hex is made land, and hexes mostly on land are left alone');
  const n = Co.apply(doc, b, 'clear');
  ok(n === clear.length && doc.coast && doc.coast.rings.length === b.rings.length && doc.hexes[atSea[0]].t === 'forest' && doc.hexes[atSea[0]].e === 1, 'apply saves the rings and paints only those hexes');
  ok(JSON.stringify(Co.hexChanges(doc, b.rings, 'clear')) === '[]' && Co.applyPlan(doc, b, 'clear').same, 'applying again changes nothing');
  // drawing: water hexes touching the sea are left to it, the inland lake is kept, the doc itself is untouched
  const rd = Co.renderDoc(doc), snap = JSON.stringify(doc.hexes);
  ok(!rd.hexes[coastal[0]].t && rd.hexes[inland[0]].t === 'water' && rd.sea && rd.sea.test, 'drawing: the coastal water hex is drawn by the shore, the inland lake stays a lake');
  ok(rd.hexes[atSea[1]] && !rd.hexes[atSea[1]].t, 'drawing: water hexes out at sea are drawn by the shore');
  ok(JSON.stringify(doc.hexes) === snap && doc.hexes[coastal[0]].t === 'water', 'drawing leaves the game\'s hexes as they are');
  ok(Co.renderDoc({ ...doc, coast: undefined }).sea === undefined && Co.renderDoc(rd) === rd, 'no shores: drawn as before');
  // river lines stop just past the shore: inland -> sea -> far shore gives two land pieces, none of it out at sea
  {
    const hexW = doc.hexSize * Math.sqrt(3), dry = [...shares].filter(([, s]) => s === 0).map(([k]) => MM.Hex.center(...MM.Hex.parse(k), doc));
    let far = null, mid = null, land = null;
    for (const a of dry) for (const c of dry) {
      if (far) break;
      land = a;
      const d = Math.hypot(c[0] - land[0], c[1] - land[1]);
      if (d < 3 * hexW || d > 12 * hexW) continue;
      let wetRun = 0;
      for (let t = 0.02; t < 1; t += 0.02) if (rd.sea.test(land[0] + (c[0] - land[0]) * t, land[1] + (c[1] - land[1]) * t)) wetRun++;
      if (wetRun > 10 && wetRun < 40 && !rd.sea.test(land[0] + (c[0] - land[0]) * 0.02, land[1] + (c[1] - land[1]) * 0.02)) { far = c; mid = wetRun * 2; }
    }
    if (far) {
      const pts = []; for (let t = 0; t <= 1.0001; t += 0.01) pts.push([land[0] + (far[0] - land[0]) * t, land[1] + (far[1] - land[1]) * t]);
      const saved = doc.rivers; doc.rivers = [{ id: 'rx', pts, size: 0.1, taperStart: true, taperEnd: true }, { id: 'ry', pts: [land, [land[0] + 1, land[1] + 1]], size: 0.1 }];
      const rr = Co.renderDoc(doc).rivers, pieces = rr.filter((r) => /^rx/.test(r.id));
      const deepest = Math.max(...pieces.flatMap((r) => r.pts.filter((p) => rd.sea.test(...p)).map((p) => Math.min(...pieces.flatMap((q) => q.pts.filter((pp) => !rd.sea.test(...pp))).map((pp) => Math.hypot(pp[0] - p[0], pp[1] - p[1]))))), 0);
      ok(pieces.length >= 2 && pieces[0].taperStart && !pieces[0].taperEnd && !pieces[pieces.length - 1].taperStart && pieces[pieces.length - 1].taperEnd && rr.some((r) => r.id === 'ry'),
        `drawing: a river across ${mid}% sea stops at each shore (${pieces.length} pieces, narrowing kept only at its own ends, another river untouched)`);
      ok(deepest <= 0.2 * hexW, `drawing: the river reaches only just past the shore (${(deepest / hexW).toFixed(2)} hex)`);
      ok(doc.rivers[0].pts.length === pts.length, 'drawing leaves the saved river as it is');
      doc.rivers = saved;
    } else ok(false, 'found a line from land across the sea to land');
  }
  ok(Co.stale(doc) === '' && !Co.grown(doc), 'it fits the map it was read for');
  void before;
  // Extend map: the shore slides with the drawing and still fits the ground
  const probe = (() => { for (const R of doc.coast.rings) for (const p of R) if (p[0] > 50 && p[1] > 50 && p[0] < doc.width - 50 && p[1] < doc.height - 50) return [p[0] + 3, p[1] + 3]; })();
  const wasSea = rd.sea.test(...probe), sh = MM.Hex.snapShift(doc, 200, 120);
  MM.shiftContent(doc, sh);
  const rd2 = Co.renderDoc(doc);
  ok(rd2.sea.test(probe[0] + sh.x, probe[1] + sh.y) === wasSea, `Extend map slides the shore with the map (${sh.x.toFixed(1)}, ${sh.y.toFixed(1)})`);
  ok(Math.abs(doc.coast.area[0] - sh.x) < 0.1 && Co.stale(doc) === '', `it still fits the ground (${Co.stale(doc) || 'fits'})`);
  doc.width += sh.x; doc.height += sh.y;
  ok(Co.grown(doc), 'a map grown past the shore read says so');
  doc.width -= sh.x; doc.height -= sh.y;
  const g0 = Object.assign({}, doc.geo);
  doc.geo.lat += 0.05;
  ok(/moved/.test(Co.stale(doc)), 'a map moved on the ground: the shore no longer fits');
  doc.geo = Object.assign({}, g0, { mpu: g0.mpu * 1.2 });
  ok(/scale/.test(Co.stale(doc)), 'a map rescaled: the shore no longer fits');
  doc.geo = g0;
  // the map file keeps it (files.js needs the browser; its rule is checked in tools/check-browser.html)
  const copy = JSON.parse(JSON.stringify(doc));
  ok(JSON.stringify(Co.renderDoc(copy).sea.rings) === JSON.stringify(doc.coast.rings), 'saved and loaded, the shore draws the same');
  // tolerance is a share of a hex: the same detail on a map of twice the scale keeps about as many points per hex of shore
  const big = makeDoc(Object.assign({}, m, { mph: 2000, cols: 18, rows: 17 })), bb = Co.build(big, rawFor(fx, big, 0.04), 0.04);
  ok(Math.abs(bb.tol * big.geo.mpu - 2 * b.tol * doc.geo.mpu) < 1e-6, `the tolerance follows the scale: ${(b.tol * doc.geo.mpu).toFixed(0)} m at 1 km a hex, ${(bb.tol * big.geo.mpu).toFixed(0)} m at 2 km`);
}

console.log('\nAlignment: natural, guided, hex-aligned');
for (const m of MAPS) {
  const fx = fixture(m.name), doc = makeDoc(m), raw = rawFor(fx, doc, Co.DETAIL), S = doc.hexSize;
  const nat = Co.build(doc, raw, Co.DETAIL), natTest = Co.seaTest(nat.rings, S);
  const onEdge = (b) => { let n = 0, on = 0; for (const P of b.lines) for (const p of P) { if (p[0] < 0 || p[1] < 0 || p[0] > doc.width || p[1] > doc.height) continue; n++; if (Co._test.nearestEdge(doc, p).d < 0.02 * S) on++; } return n ? on / n : 0; };
  // where two seas disagree, they do so only near the true shore (within r of it)
  const disagree = (test, r) => {
    let bad = 0;
    const step = Math.min(doc.width, doc.height) / 90;
    for (let y = step / 2; y < doc.height; y += step) for (let x = step / 2; x < doc.width; x += step) {
      const v = natTest(x, y);
      if (test(x, y) === v) continue;
      let far = true;
      for (let a = 0; a < 16 && far; a++) for (const rr of [r * 0.35, r * 0.7, r]) if (natTest(x + Math.cos(a * 0.3927) * rr, y + Math.sin(a * 0.3927) * rr) !== v) { far = false; break; }
      if (far) bad++;
    }
    return bad;
  };
  const gd = Co.build(doc, raw, Co.DETAIL, { align: 'guided' }), gTest = Co.seaTest(gd.rings, S);
  const hx = Co.build(doc, raw, Co.DETAIL, { align: 'hex' }), hTest = Co.seaTest(hx.rings, S);
  console.log(`  ${m.name}: on hex edges natural ${(onEdge(nat) * 100).toFixed(0)}%, guided ${(onEdge(gd) * 100).toFixed(0)}%, hex ${(onEdge(hx) * 100).toFixed(0)}%; islands ${nat.islands} / ${gd.islands} / ${hx.islands}; points ${nat.points} / ${gd.points} / ${hx.points}`);
  ok(JSON.stringify(Co.build(doc, raw, Co.DETAIL, { align: 'natural' }).rings) === JSON.stringify(nat.rings) && nat.align === 'natural', `${m.name}: natural is the true shore, as before`);
  ok(JSON.stringify(gd.trueRings) === JSON.stringify(nat.rings) && JSON.stringify(hx.trueRings) === JSON.stringify(nat.rings), `${m.name}: every alignment keeps the true shore for the game's hexes`);
  ok(crossings(gd.rings.map((R) => [...R, R[0]]), S * 2) === 0 && crossings(hx.rings.map((R) => [...R, R[0]]), S * 2) === 0, `${m.name}: guided and hex-aligned shores never cross`);
  ok(onEdge(gd) > onEdge(nat) + 0.05, `${m.name}: guided draws the shore towards the hex edges`);
  ok(disagree(gTest, 0.32 * S) === 0, `${m.name}: guided stays within a third of a hex of the true shore`);
  ok(gd.islands >= Math.floor(nat.islands * 0.8), `${m.name}: guided keeps the islands (${gd.islands} of ${nat.islands})`);
  ok(JSON.stringify(Co.build(doc, raw, Co.DETAIL, { align: 'guided' }).rings) === JSON.stringify(gd.rings), `${m.name}: guided gives the same rings twice`);
  // hex-aligned: only hex edges, and the sea is exactly the hexes the game counts water
  ok(onEdge(hx) === 1, `${m.name}: hex-aligned runs only along hex edges`);
  const shares = Co.hexShares(doc, natTest), drawn = Co.hexShares(doc, hTest);
  let wrongHex = 0;
  for (const [k, sh] of shares) if ((sh >= 0.5) !== (drawn.get(k) >= 0.5) || (drawn.get(k) > 0 && drawn.get(k) < 1)) wrongHex++;
  ok(wrongHex === 0, `${m.name}: hex-aligned: each hex wholly sea or land, sea where over half of it is (${wrongHex} wrong)`);
  const q3 = Co.build(doc, raw, Co.DETAIL, { align: 'hex', share: 0.75 }), d3 = Co.hexShares(doc, Co.seaTest(q3.rings, S));
  let w3 = 0;
  for (const [k, sh] of shares) if ((sh >= 0.75) !== (d3.get(k) >= 0.5)) w3++;
  ok(w3 === 0, `${m.name}: hex-aligned follows the water share (three quarters: ${w3} wrong)`);
}
{
  const m = MAPS.find((x) => x.name === 'hel-battle'), fx = fixture(m.name), doc = makeDoc(m), step = doc.hexSize * 0.08;
  const b = Co.build(doc, rawFor(fx, doc, Co.DETAIL), Co.DETAIL, { align: 'guided' }), test = Co.seaTest(b.rings, doc.hexSize);
  const land = components(doc, (x, y) => !test(x, y), step), sea = components(doc, test, step);
  ok(land[0].left && land[0].right && sea.length >= 2 && sea[1].n > sea[0].n * 0.2, 'guided: the neck of the Hel Peninsula stays land and the two seas stay apart');
}

console.log('\nMixed hexes: the game\'s water and the terrain of the land, with land cover read before or after');
{
  const I = MM.Import, m = MAPS.find((x) => x.name === 'hel'), fx = fixture(m.name), raw = rawFor(fx, makeDoc(m), 0.04);
  const base = makeDoc(m), b = Co.build(base, raw, 0.04), shares = Co.hexShares(base, Co.seaTest(b.trueRings, base.hexSize));
  const pick = (lo, hi, not = []) => [...shares].find(([k, s]) => s >= lo && s <= hi && !not.includes(k))[0];
  const A = pick(0.58, 0.72), D = pick(0.2, 0.42), B = pick(0.2, 0.42, [D]), E = pick(0.8, 1), lake = [...shares].find(([k, s]) => s === 0 && MM.Hex.neighbors(...MM.Hex.parse(k)).every(([q, r]) => !shares.get(MM.Hex.key(q, r))))[0];
  const pa = Math.round(shares.get(A) * 100), pd = Math.round(shares.get(D) * 100), pb = Math.round(shares.get(B) * 100);
  // land cover: A sea and woodland (65 / 35), D sea and cropland that the land cover made water, B woodland by the sea, a lake inland
  const cover = (doc) => I.coverRecord(doc, { hexes: { [A]: [80, 80, pa, 10, 100 - pa], [D]: [80, 80, pd + 15, 40, 85 - pd], [B]: [10, 10, 100 - pb, 80, pb], [lake]: [80, 80, 100], [E]: [80, 80, 100] }, land: { [A]: 10, [D]: 40, [B]: 10 } });
  const readCover = (doc) => { doc.landCover = cover(doc); I.applyTerrain(doc, I.terrainPlan(doc, doc.landCover).changes); };
  const t = (doc, k) => (doc.hexes[k] && doc.hexes[k].t) || null;
  // 1. land cover, then the shores
  const d1 = makeDoc(m);
  readCover(d1);
  ok(t(d1, A) === 'water' && t(d1, D) === 'water' && t(d1, B) === 'forest', 'land cover alone: the 65% sea hex and the cropland it made water are water');
  d1.hexes[E] = { t: 'marsh' }; // painted by hand, out at sea
  Co.apply(d1, b, 'clear');
  ok(t(d1, A) === 'water' && t(d1, D) === 'field' && t(d1, B) === 'forest' && t(d1, lake) === 'water' && t(d1, E) === 'marsh',
    `then the shores (over half): ${pa}% sea stays water, ${pd}% sea gets its cropland back, the inland lake and the hand-painted marsh stay`);
  // 2. the shores, then land cover
  const d2 = makeDoc(m);
  d2.hexes[E] = { t: 'marsh' };
  Co.apply(d2, b, 'clear');
  ok(t(d2, A) === 'water' && !t(d2, D) && d2.coast.painted.includes(A), 'the shores alone paint the hexes over half at sea, and remember them');
  readCover(d2);
  ok(t(d2, A) === 'water' && t(d2, D) === 'field' && t(d2, B) === 'forest' && t(d2, lake) === 'water',
    'land cover read after the shores keeps their water: the same hexes as the other order');
  // the drawing: the water hex at the shore is woodland up to the coast; the game's hex stays water
  for (const d of [d1, d2]) {
    const rd = Co.renderDoc(d);
    ok(rd.hexes[A].t === 'forest' && d.hexes[A].t === 'water' && rd.hexes[lake].t === 'water', 'drawn: the 65% sea hex is woodland to the shore, the lake a lake, the game\'s hexes untouched');
  }
  const camp = Object.assign(makeDoc(m), { kind: 'campaign' });
  camp.landCover = cover(camp);
  ok(I.landTerrain(camp.landCover, D, false) === null && I.landTerrain(camp.landCover, D) === 'field', 'a campaign map draws no cropland on a water hex\'s land side');
  // apply again with three quarters: the 65% sea hex is land again (woodland); leave the hexes: nothing changes
  for (const d of [d1, d2]) {
    const before = JSON.stringify(d.hexes);
    ok(!Co.applyPlan(d, b, 'none').changes.length, 'leave the hexes unchanged: no change');
    Co.apply(d, b, 'clear', null, { need: 0.75 });
    ok(t(d, A) === 'forest' && d.coast.share === 0.75 && !d.coast.painted.includes(A), 'applied again at three quarters: the 65% sea hex goes back to its woodland');
    Co.apply(d, b, 'clear', null, { need: 0.5 });
    const diff = Object.keys(Object.assign({}, JSON.parse(before), d.hexes)).filter((k) => JSON.stringify(JSON.parse(before)[k]) !== JSON.stringify(d.hexes[k]));
    ok(t(d, A) === 'water' && !diff.length, `and at a half again: back as it was (${diff.slice(0, 3).map((k) => k + ' ' + JSON.stringify(JSON.parse(before)[k]) + '>' + JSON.stringify(d.hexes[k])).join(', ')})`);
  }
  // a map read before land types were saved works them out from the shares
  const old = JSON.parse(JSON.stringify(d1));
  delete old.landCover.land;
  ok(I.landMain(old.landCover, A) === 10 && I.landMain(old.landCover, D) === 40 && Co.renderDoc(old).hexes[A].t === 'forest', 'land cover saved before land types: worked out from the shares');
  const plain = JSON.parse(JSON.stringify(d1));
  delete plain.coast.align; delete plain.coast.share; delete plain.coast.painted;
  ok(Co.applyPlan(plain, b, 'clear', null, { need: 0.5 }).changes.length === 0 && Co.gameSea(plain).need === 0.5, 'a shore saved before the new settings reads as natural, half, nothing painted');
  // the file and Extend map keep the hexes the shores painted and the land types on their hexes
  const copy = JSON.parse(JSON.stringify(d2)), sh = MM.Hex.snapShift(copy, 200, 120);
  MM.shiftContent(copy, sh);
  const A2 = MM.Hex.key(MM.Hex.parse(A)[0] + sh.q, MM.Hex.parse(A)[1] + sh.r);
  ok(copy.coast.painted.includes(A2) && copy.landCover.land[A2] === 10 && Co.renderDoc(copy).hexes[A2].t === 'forest', 'Extend map moves the painted hexes and the land types with the hexes');
  // the land type is read independently of the water: readCover on a raw grid with sea and woodland
  {
    const d = makeDoc(m), [cx, cy] = MM.Hex.center(...MM.Hex.parse(A), d), step = d.hexSize / 12, w = 60, h = 60, data = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) data[j * w + i] = i < w / 2 + 3 ? 80 : 10; // the sea up to a quarter hex past the middle
    const rc = { x0: cx - w * step / 2, y0: cy - h * step / 2, w, h, step, data };
    I.readCover(d, rc).then((res) => {
      ok(res.hexes[A][0] === 80 && res.hexes[A][2] > 55 && res.hexes[A][2] < 75 && res.land[A] === 10, `land cover read: a hex ${res.hexes[A][2]}% water has woodland as its land`);
      finish();
    });
  }
}
console.log('\nCampaign roads and areas keep off the sea');
{
  const m = MAPS.find((x) => x.name === 'hel'), fx = fixture(m.name), doc = makeDoc(m), b = Co.build(doc, rawFor(fx, doc, 0.04), 0.04);
  Co.apply(doc, b, 'none');
  const test = Co.prepare(doc.coast).test;
  // the peninsula's towns, Władysławowo where it joins the mainland, and Puck and Rewa across the Bay of Puck
  const at = (lat, lon) => { const [x, y] = Geo.toMap(doc.geo, lat, lon); return { x, y }; };
  const towns = [[54.6085, 18.8012, 'p'], [54.6962, 18.6787, 'p'], [54.7353, 18.5797, 'p'], [54.7637, 18.5030, 'p'], [54.7909, 18.4012, 'm'], [54.7178, 18.4083, 'm'], [54.6312, 18.5049, 'm']];
  const nodes = towns.map(([la, lo, side], i) => Object.assign({ i, id: 100 + i, name: 'n' + i, key: false, score: 1, side }, at(la, lo)));
  ok(nodes.every((n) => !test(n.x, n.y)), 'the towns are on land');
  const P = Object.assign({}, MM.Campaign.PARAMS, { spacing: 12, give: 10 });
  const edges = MM.Campaign.buildNetwork(nodes, doc, P);
  // the peninsula joins the mainland only at Władysławowo (4): any other peninsula–mainland road crosses the bay
  const across = edges.filter((e) => nodes[e.a].side !== nodes[e.b].side && e.a !== 4 && e.b !== 4);
  ok(!across.length, `no road straight across the Bay of Puck (${edges.map((e) => e.a + '-' + e.b).join(' ')})`);
  const noCoast = MM.Campaign.buildNetwork(nodes, Object.assign({}, doc, { coast: undefined }), P);
  ok(noCoast.some((e) => nodes[e.a].side !== nodes[e.b].side && e.a !== 4 && e.b !== 4), 'without the shore some roads would cross the bay (the sea is what drops them)');
  const area = Object.assign({}, doc, { kind: 'area' });
  {
    const gr = MM.Areas.ground(area, doc.hexSize * 0.25);
    let seaCells = 0, wet = 0;
    for (let y = 0, i = 0; y < gr.H; y++) for (let x = 0; x < gr.W; x++, i++) if (test((x + 0.5) * gr.cell, (y + 0.5) * gr.cell)) { seaCells++; if (gr.bar[i]) wet++; }
    ok(seaCells > 0 && wet === seaCells, `area ground: every cell at sea is water (${wet} of ${seaCells})`);
  }
}

console.log('\nEditing the shore by hand');
{
  const m = MAPS.find((x) => x.name === 'hel'), fx = fixture(m.name), doc = makeDoc(m), b = Co.build(doc, rawFor(fx, doc, 0.04), 0.04), Ed = Co.Edit;
  Co.apply(doc, b, 'clear');
  const c = doc.coast, hexW = doc.hexSize * SQ3, hexesBefore = JSON.stringify(doc.hexes);
  ok(!c.edited, 'a shore just read is not marked edited');
  const inside = (p) => p[0] > hexW && p[1] > hexW && p[0] < doc.width - hexW && p[1] < doc.height - hexW;
  const lockedPts = () => c.rings.map((R) => R.filter((p) => Ed.locked(doc, p)).map((p) => p.join(',')).join(';')).join('|');
  // the cut past the map: locked
  let frame = null;
  c.rings.forEach((R, ri) => R.forEach((p, i) => { const q = R[(i + 1) % R.length]; if (!frame && Ed.locked(doc, p) && Ed.locked(doc, q)) frame = { ri, i, p, q }; }));
  ok(!!frame, 'the rings close along the cut past the map');
  {
    const v = Ed.vertexAt(doc, c, frame.p[0], frame.p[1], 1), id = c.id, P = frame.p.slice();
    ok(v && v.locked, 'a point past the map\'s edge is found as locked');
    ok(!Ed.moveVertex(doc, c, frame.ri, frame.i, doc.width / 2, doc.height / 2) && frame.p[0] === P[0] && frame.p[1] === P[1] && c.id === id, 'a locked point does not move');
    ok(/locked/.test(Ed.deleteVertex(doc, c, frame.ri, frame.i)) && c.id === id, 'a locked point is not deleted');
    const mid = [(frame.p[0] + frame.q[0]) / 2, (frame.p[1] + frame.q[1]) / 2], sg = Ed.segmentAt(doc, c, mid[0], mid[1], 1e-3);
    ok(!(sg && sg.ri === frame.ri && sg.i === frame.i) && Ed.insertVertex(doc, c, frame.ri, frame.i, mid) === -1 && c.id === id, 'no point is added on the cut past the map');
  }
  const locked0 = lockedPts();
  // move: a point well inside the map; every cache of the sea is made again
  let ri = -1, vi = -1;
  c.rings.forEach((R, r) => { if (ri < 0) { const k = R.findIndex(inside); if (k >= 0) { ri = r; vi = k; } } });
  {
    const R = c.rings[ri], p0 = R[vi].slice(), id0 = c.id, key0 = Co.prepare(c).key, rd0 = Co.renderDoc(doc), gs0 = Co.gameSea(doc);
    const far = [p0[0] + hexW * 0.6, p0[1] + hexW * 0.4], probe = [p0[0] * 0.15 + far[0] * 0.85, p0[1] * 0.15 + far[1] * 0.85];
    ok(Ed.moveVertex(doc, c, ri, vi, far[0], far[1]) && Math.abs(R[vi][0] - far[0]) < 0.06 && Math.abs(R[vi][1] - far[1]) < 0.06, 'a shore point moves');
    ok(c.id !== id0 && c.edited === true, 'an edit gives the shore a new id and marks it edited');
    const rd1 = Co.renderDoc(doc);
    ok(Co.prepare(c).key !== key0 && rd1.sea !== rd0.sea && rd1.sea.key !== rd0.sea.key && Co.gameSea(doc) !== gs0, 'the drawn sea, its rivers and the game\'s sea are made again at once');
    ok(!Ed.moveVertex(doc, c, ri, vi, R[vi][0], R[vi][1]), 'a move to the same place is no edit (no empty undo step)');
    Ed.moveVertex(doc, c, ri, vi, -500, -500);
    ok(R[vi][0] === 0 && R[vi][1] === 0 && !Ed.locked(doc, R[vi]), 'a point dragged off the map stays on its edge, still editable');
    Ed.moveVertex(doc, c, ri, vi, p0[0], p0[1]);
  }
  // insert and delete
  {
    const R = c.rings[ri], a = R[vi], q = R[(vi + 1) % R.length], mid = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2], n0 = R.length, id0 = c.id;
    const sg = Ed.segmentAt(doc, c, mid[0] + 0.5, mid[1], 3);
    ok(sg && sg.ri === ri && sg.i === vi, 'the shore segment under the cursor is found');
    const k = Ed.insertVertex(doc, c, sg.ri, sg.i, sg.p);
    ok(k === vi + 1 && R.length === n0 + 1 && Math.hypot(R[k][0] - mid[0], R[k][1] - mid[1]) < 0.2 && c.id !== id0, 'a point is added on the segment');
    ok(Ed.deleteVertex(doc, c, ri, k) === '' && R.length === n0, 'a point is deleted');
    const tri = { rings: [[[10, 10], [60, 10], [30, 50]]] };
    ok(/at least 3/.test(Ed.deleteVertex(doc, tri, 0, 1)) && tri.rings[0].length === 3, 'a ring keeps at least 3 points');
  }
  // islands and bits of sea
  {
    const shares = Co.hexShares(doc, Co.seaTest(c.rings, hexW));
    const deep = [...shares].filter(([k, s]) => s === 1 && inside(MM.Hex.center(...MM.Hex.parse(k), doc))).map(([k]) => MM.Hex.center(...MM.Hex.parse(k), doc));
    const dry = [...shares].filter(([k, s]) => s === 0 && inside(MM.Hex.center(...MM.Hex.parse(k), doc))).map(([k]) => MM.Hex.center(...MM.Hex.parse(k), doc));
    const n0 = c.rings.length, at = deep[Math.floor(deep.length / 2)], land = dry[Math.floor(dry.length / 2)];
    const isl = Ed.addRing(doc, c, at[0], at[1], 1);
    ok(isl && isl.island && c.rings.length === n0 + 1 && !Co.prepare(c).test(at[0], at[1]) && Ed.ringKind(c, isl.ri) === 'island', 'a ring added at sea is an island: land there now');
    ok(Ed.ringAt(c, at[0], at[1]) === isl.ri, 'clicking inside the island picks its ring');
    const pool = Ed.addRing(doc, c, land[0], land[1], 1);
    ok(pool && !pool.island && Co.prepare(c).test(land[0], land[1]) && Ed.ringKind(c, pool.ri) === 'sea', 'a ring added on land is a bit of sea');
    Ed.removeRing(c, pool.ri); Ed.removeRing(c, isl.ri);
    ok(c.rings.length === n0 && Co.prepare(c).test(at[0], at[1]) && !Co.prepare(c).test(land[0], land[1]), 'deleting the rings gives back the sea and the land');
    ok(Ed.removeRing({ rings: [[[0, 0], [1, 0], [0, 1]]] }, 0) === 0, 'deleting the last ring says none is left');
  }
  // smoothing and simplifying keep the cut past the map where it is
  {
    const big = c.rings.reduce((a, R, i) => (R.length > c.rings[a].length ? i : a), 0), n0 = c.rings[big].length;
    const n1 = Ed.smoothRing(doc, c, big);
    ok(n1 > n0 && lockedPts() === locked0, `smoothing rounds the ring (${n0} to ${n1} points), the locked points stay`);
    const gone = Ed.simplifyRing(doc, c, big, 0.1);
    ok(gone > 0 && c.rings[big].length === n1 - gone && lockedPts() === locked0, `simplifying takes ${gone} points off, the locked points stay`);
    ok(c.rings.every((R) => R.length >= 3), 'every ring keeps at least 3 points');
    // a ring whose editable run starts right after its first locked point keeps that run on smooth and simplify
    const edgeDoc = { width: 100, height: 100, hexSize: 20 };
    const edgeCoast = { id: 'e', rings: [[[-10, 50], [20, 45], [50, 55], [80, 45], [110, 50], [110, 110], [-10, 110]]] };
    Ed.smoothRing(edgeDoc, edgeCoast, 0);
    const insideAfterSmooth = edgeCoast.rings[0].filter((p) => !Ed.locked(edgeDoc, p));
    ok(insideAfterSmooth.length >= 4, 'smoothing keeps an editable run starting immediately after the first locked point');
    Ed.simplifyRing(edgeDoc, edgeCoast, 0, 0.05);
    const insideAfterSimplify = edgeCoast.rings[0].filter((p) => !Ed.locked(edgeDoc, p));
    ok(insideAfterSimplify.length >= 2, 'simplifying keeps an editable run starting immediately after the first locked point');
  }
  ok(JSON.stringify(doc.hexes) === hexesBefore, 'no edit changes the game\'s hexes');
  // the water hexes made to follow the edited shore, when asked
  {
    const shares = Co.hexShares(doc, Co.seaTest(c.rings, hexW));
    const deepKeys = [...shares].filter(([k, s]) => s === 1 && doc.hexes[k] && doc.hexes[k].t === 'water' && inside(MM.Hex.center(...MM.Hex.parse(k), doc))).map(([k]) => k);
    const k = deepKeys[Math.floor(deepKeys.length / 2)], at = MM.Hex.center(...MM.Hex.parse(k), doc);
    Ed.addRing(doc, c, at[0], at[1], 2.5);
    const plan = Ed.resync(doc, true);
    ok(plan.some(([key, t]) => key === k && t !== 'water') && JSON.stringify(doc.hexes) === hexesBefore, `matching the water hexes: ${plan.length} would change (the new island's land among them), worked out without changing them`);
    const done = Ed.resync(doc);
    ok(done.length === plan.length && (!doc.hexes[k] || doc.hexes[k].t !== 'water') && !c.painted.includes(k) && !Ed.resync(doc, true).length, 'and applied: the island is land to the game, and applying again changes nothing');
  }
  // a read applied again replaces the edits
  Co.apply(doc, b, 'clear');
  ok(!doc.coast.edited && JSON.stringify(doc.coast.rings) === JSON.stringify(b.rings), 'applying a read again replaces the edited shore');
}

let pending = 2;
function finish() {
  if (--pending) return;
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nall coast checks passed');
  process.exit(failed ? 1 : 0);
}
finish();
