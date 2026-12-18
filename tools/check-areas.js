/* Checks for js/areas.js on painted test grounds.
   Usage: node tools/check-areas.js [--svg dir]   (--svg writes each test map's areas as an SVG to look at)
   For each ground it makes the areas and checks: the areas cover the sheet with no gaps or overlaps, every border
   ends on its corners, the sizes keep to the range, rivers are borders, key places get areas of their own, the same
   result twice; then hand edits (a corner dragged, two areas merged) and the map file (set up, saved and loaded). */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = { window: { MM: {} }, Math, JSON, Object, Array, Map, Set, Float32Array, Float64Array, Uint8Array, Int32Array, Number, String, Infinity, NaN, console, Date };
ctx.window.window = ctx.window;
vm.createContext(ctx);
const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
for (const f of ['js/util.js', 'js/hex.js', 'js/styles.js', 'js/kinds.js', 'js/areas.js']) run(f);
const MM = ctx.window.MM, A = MM.Areas, mm = MM.PXMM;

let fails = 0;
const check = (ok, what) => { console.log((ok ? '  ok   ' : '  FAIL ') + what); if (!ok) fails++; };
const svgDir = process.argv.includes('--svg') ? process.argv[process.argv.indexOf('--svg') + 1] : null;

// an A3 landscape area map with 4 mm hidden hexes
function makeDoc() {
  const d = MM.newDoc({ size: 'A3', landscape: true, margin: 10 });
  return A.setup(d, { terrain: 4 });
}
// paint every hex whose centre is within r mm of (x, y) mm, with a little noise on the edge
function blob(doc, x, y, r, set, seed = 1) {
  const rnd = MM.rng(seed);
  const bumps = Array.from({ length: 5 }, () => [rnd() * 6.28, 0.08 + rnd() * 0.12, 2 + Math.floor(rnd() * 3)]);
  for (const [q, s] of MM.Hex.cover(doc)) {
    const [cx, cy] = MM.Hex.center(q, s, doc), dx = cx / mm - x, dy = cy / mm - y, a = Math.atan2(dy, dx);
    const R = r * (1 + bumps.reduce((v, [p, amp, k]) => v + amp * Math.sin(k * a + p), 0));
    if (Math.hypot(dx, dy) <= R) { const key = q + ',' + s, h = doc.hexes[key] || {}; set(h); doc.hexes[key] = h; }
  }
}
const river = (doc, pts, size = 0.4) => doc.rivers.push({ id: MM.uid(), pts: pts.map(([x, y]) => [x * mm, y * mm]), size });

const GROUNDS = {
  plain: () => makeDoc(),
  valley: () => {
    const d = makeDoc();
    blob(d, 90, 80, 45, (h) => { h.t = 'forest'; }, 3);
    blob(d, 300, 200, 55, (h) => { h.e = 1; }, 5);
    blob(d, 300, 200, 28, (h) => { h.e = 2; }, 6);
    blob(d, 220, 70, 30, (h) => { h.t = 'field'; }, 7);
    river(d, [[-5, 150], [80, 140], [160, 170], [240, 150], [330, 120], [405, 135]]);
    return d;
  },
  lake: () => {
    const d = makeDoc();
    blob(d, 200, 140, 40, (h) => { h.t = 'water'; }, 9);
    blob(d, 330, 70, 35, (h) => { h.t = 'marsh'; }, 11);
    blob(d, 80, 220, 40, (h) => { h.t = 'forest'; }, 13);
    river(d, [[200, 180], [190, 230], [210, 282]], 0.5);
    A.addKey(d, 60 * mm, 60 * mm);
    A.addKey(d, 300 * mm, 230 * mm);
    return d;
  },
};

function toSvg(doc, file) {
  const s = 1 / mm, Ar = doc.areas, rows = [];
  rows.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${doc.width * s} ${doc.height * s}" width="${doc.width * s * 2}">`);
  rows.push(`<rect width="100%" height="100%" fill="#f4efd9"/>`);
  for (const key in doc.hexes) {
    const h = doc.hexes[key], [q, r] = MM.Hex.parse(key), [x, y] = MM.Hex.center(q, r, doc);
    const col = h.t === 'forest' ? '#7fa36b' : h.t === 'water' ? '#7fb3c9' : h.t === 'marsh' ? '#a9c2b0' : h.t === 'field' ? '#e0d58e' : h.e === 2 ? '#c9b98a' : '#ddd0a0';
    rows.push(`<circle cx="${x * s}" cy="${y * s}" r="${doc.hexSize * s}" fill="${col}"/>`);
  }
  for (const r of doc.rivers) rows.push(`<polyline points="${r.pts.map((p) => p.map((v) => v * s).join(',')).join(' ')}" fill="none" stroke="#2a7fa0" stroke-width="1.6"/>`);
  for (const b of Ar.borders) if (b.l !== null && b.r !== null) rows.push(`<polyline points="${b.pts.map((p) => p.map((v) => (v * s).toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#222" stroke-width="0.5"/>`);
  for (const m of A.check(doc)) rows.push(`<circle cx="${m.x * s}" cy="${m.y * s}" r="${m.clear / 2}" fill="none" stroke="${m.small ? '#c33' : '#6a6'}" stroke-width="0.3" stroke-dasharray="1 1"/><text x="${m.x * s}" y="${m.y * s + 1.5}" font-size="4" text-anchor="middle" fill="${m.big ? '#c33' : '#333'}">${m.n}</text>`);
  for (const k of Ar.keys) rows.push(`<circle cx="${k.x * s}" cy="${k.y * s}" r="1.5" fill="#b22"/>`);
  rows.push('</svg>');
  fs.writeFileSync(file, rows.join('\n'));
}

function sheetCovered(doc) {
  const Ar = doc.areas;
  let total = 0, bad = 0;
  for (const a of Ar.list) { const R = A.rings(Ar, a.id); if (!R.length) bad++; total += A.measure(Ar, a.id).area; }
  const sheet = (doc.width / mm) * (doc.height / mm);
  return { bad, ratio: total / sheet };
}

for (const [name, make] of Object.entries(GROUNDS)) {
  console.log(`\n${name}`);
  const doc = make(), info = A.generate(doc);
  const Ar = doc.areas, p = Ar.params, sizes = A.check(doc);
  console.log(`       ${info.areas} areas in ${info.rounds} rounds, ${info.ms} ms`);
  const cov = sheetCovered(doc);
  check(cov.bad === 0 && Math.abs(cov.ratio - 1) < 0.01, `the areas cover the sheet once (${(cov.ratio * 100).toFixed(1)}%)`);
  const cs = new Map(Ar.corners.map((c) => [c.id, c]));
  check(Ar.borders.every((b) => { const a = cs.get(b.a), e = cs.get(b.b); return a && e && Math.hypot(b.pts[0][0] - a.x, b.pts[0][1] - a.y) < 0.2 && Math.hypot(b.pts.at(-1)[0] - e.x, b.pts.at(-1)[1] - e.y) < 0.2; }), 'every border runs from its corner to its corner');
  const small = sizes.filter((m) => m.small), big = sizes.filter((m) => m.big);
  console.log(`       clear ${Math.min(...sizes.map((m) => m.clear)).toFixed(0)}–${Math.max(...sizes.map((m) => m.clear)).toFixed(0)} mm (min ${p.min}), across ${Math.min(...sizes.map((m) => m.across)).toFixed(0)}–${Math.max(...sizes.map((m) => m.across)).toFixed(0)} mm (max ${p.max})`);
  // the counters must fit (a hard rule); width gives way where features squeeze the ground (a soft one)
  check(!small.length, `every area holds the clear space (${small.length} too small)`);
  check(big.length <= Math.ceil(sizes.length * 0.15), `nearly every area keeps within the width: ${sizes.length - big.length} of ${sizes.length}`);
  check(new Set(Ar.list.filter((a) => !a.water).map((a) => a.n)).size === sizes.length, 'every land area has its own number');
  for (const r of doc.rivers) {
    // a point a little each side of the river is in two different areas, all along it on the sheet
    const pts = MM.densify(r.pts, 10 * mm).filter(([x, y]) => x > 5 * mm && y > 5 * mm && x < doc.width - 5 * mm && y < doc.height - 5 * mm);
    let same = 0, tried = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i + 1], L = Math.hypot(bx - ax, by - ay), nx = -(by - ay) / L, ny = (bx - ax) / L, [x, y] = pts[i];
      const u = A.areaAt(doc, x + nx * 3 * mm, y + ny * 3 * mm), v = A.areaAt(doc, x - nx * 3 * mm, y - ny * 3 * mm);
      if (!u || !v) continue;
      tried++;
      if (u === v) same++;
    }
    check(tried > 3 && same === 0, `the river is a border all along it (${tried} places tried)`);
  }
  for (const k of Ar.keys) {
    const a = A.areaAt(doc, k.x, k.y), others = Ar.keys.filter((o) => o !== k && A.areaAt(doc, o.x, o.y) === a);
    check(a && !others.length, 'a key place has an area of its own');
  }
  const again = make();
  A.generate(again);
  check(JSON.stringify(again.areas.borders) === JSON.stringify(Ar.borders), 'the same ground and settings give the same areas');
  if (svgDir) { fs.mkdirSync(svgDir, { recursive: true }); toSvg(doc, path.join(svgDir, name + '.svg')); }
}

console.log('\nEditing by hand');
{
  const doc = GROUNDS.valley();
  A.generate(doc);
  const Ar = doc.areas, inner = Ar.corners.find((c) => c.x > 50 * mm && c.y > 50 * mm && c.x < doc.width - 50 * mm && c.y < doc.height - 50 * mm);
  const move = A.dragCorner(doc, inner.id);
  move(inner.x + 5 * mm, inner.y - 3 * mm);
  A.cornerDone(doc, inner.id);
  const own = Ar.borders.filter((b) => b.a === inner.id || b.b === inner.id);
  check(own.length >= 3 && own.every((b) => { const p = b.a === inner.id ? b.pts[0] : b.pts.at(-1); return Math.hypot(p[0] - inner.x, p[1] - inner.y) < 0.2; }), 'a dragged corner takes the ends of its borders with it');
  check(Math.abs(sheetCovered(doc).ratio - 1) < 0.01 && Ar.edited, 'the areas still cover the sheet, and count as edited');
  const a = Ar.list.find((x) => !x.water && A.neighbours(Ar, x.id).length >= 3), b = A.neighbours(Ar, a.id).find((x) => !x.water);
  const n0 = Ar.list.length, both = A.measure(Ar, a.id).area + A.measure(Ar, b.id).area, nA = a.n;
  check(A.merge(doc, a.id, b.id), 'two neighbours merge');
  check(Ar.list.length === n0 - 1 && !Ar.borders.some((x) => x.l === b.id || x.r === b.id), 'the merged area is gone from the list and the borders');
  check(Math.abs(A.measure(Ar, a.id).area - both) < 1 && A.rings(Ar, a.id).length === 1 && a.n === nA, 'the kept area is both together, in one piece, with its number');
  check(Math.abs(sheetCovered(doc).ratio - 1) < 0.01, 'the areas still cover the sheet');
  const deg = new Map();
  for (const x of Ar.borders) for (const e of x.a === x.b ? [] : [x.a, x.b]) deg.set(e, (deg.get(e) || 0) + 1);
  check(Ar.corners.every((c) => (deg.get(c.id) || 0) !== 2 || (c.x < 0.5 || c.y < 0.5 || c.x > doc.width - 0.5 || c.y > doc.height - 0.5)), 'no corner is left between just two borders of the same two areas');
  // borderAt, borderLengthMM, bendBorder & borderDone
  const bendTarget = Ar.borders.find((x) => x.l !== null && x.r !== null && x.a !== x.b && A.borderLengthMM(x) > 15);
  const midIdx = Math.floor(bendTarget.pts.length / 2), mid0 = bendTarget.pts[midIdx].slice();
  const c0a = Object.assign({}, Ar.corners.find((c) => c.id === bendTarget.a));
  const c0b = Object.assign({}, Ar.corners.find((c) => c.id === bendTarget.b));
  const hit = A.borderAt(doc, mid0[0], mid0[1], 2 * mm);
  check(hit && hit.border.id === bendTarget.id && hit.t > 0 && hit.t < 1, 'borderAt finds the clicked internal border and parameter');
  const pullX = mid0[0] + 4 * mm, pullY = mid0[1] - 3 * mm;
  check(A.bendBorder(doc, bendTarget.id, pullX, pullY), 'bendBorder bends an internal border');
  A.borderDone(doc, bendTarget.id);
  const endA = bendTarget.pts[0], endB = bendTarget.pts.at(-1);
  check(Math.hypot(endA[0] - c0a.x, endA[1] - c0a.y) < 0.2 && Math.hypot(endB[0] - c0b.x, endB[1] - c0b.y) < 0.2, 'bendBorder keeps both endpoint corners fixed');
  check(bendTarget.pts.length >= 5 && bendTarget.pts.some((p) => Math.hypot(p[0] - mid0[0], p[1] - mid0[1]) > 1 * mm), 'bendBorder moves interior points smoothly toward the cursor');
  // bendBorder also subdivides a 2-point border so it can bend smoothly
  const origPts = bendTarget.pts.map((p) => p.slice());
  bendTarget.pts = [[c0a.x, c0a.y], [c0b.x, c0b.y]];
  A.bendBorder(doc, bendTarget.id, (c0a.x + c0b.x) / 2 + 3 * mm, (c0a.y + c0b.y) / 2 + 3 * mm);
  check(bendTarget.pts.length > 2 && Math.hypot(bendTarget.pts[0][0] - c0a.x, bendTarget.pts[0][1] - c0a.y) < 0.2 && Math.hypot(bendTarget.pts.at(-1)[0] - c0b.x, bendTarget.pts.at(-1)[1] - c0b.y) < 0.2, 'bendBorder subdivides a 2-point border while fixing ends');
  bendTarget.pts = origPts;
  A.borderDone(doc, bendTarget.id);
  // collapseBorder
  const colTarget = Ar.borders.find((x) => {
    if (x.l === null || x.r === null || x.a === x.b) return false;
    const la = A.areaById(Ar, x.l), ra = A.areaById(Ar, x.r);
    if (!la || !ra || la.water || ra.water) return false;
    const ca = A.cornerById(Ar, x.a), cb = A.cornerById(Ar, x.b);
    return ca && cb && ca.x > 5 * mm && ca.x < doc.width - 5 * mm && ca.y > 5 * mm && ca.y < doc.height - 5 * mm && cb.x > 5 * mm && cb.x < doc.width - 5 * mm && cb.y > 5 * mm && cb.y < doc.height - 5 * mm;
  });
  const colB = colTarget.id, colCornerA = colTarget.a, colCornerB = colTarget.b, nBorders0 = Ar.borders.length, nCorners0 = Ar.corners.length;
  check(A.collapseBorder(doc, colB), 'collapseBorder collapses an internal land-land border');
  check(!A.borderById(Ar, colB) && !A.cornerById(Ar, colCornerB) && Ar.borders.length <= nBorders0 - 1 && Ar.corners.length <= nCorners0 - 1, 'collapsed border and merged corner are removed');
  const csAfter = new Map(Ar.corners.map((c) => [c.id, c]));
  check(Ar.borders.every((x) => { const p = csAfter.get(x.a), q = csAfter.get(x.b); return p && q && Math.hypot(x.pts[0][0] - p.x, x.pts[0][1] - p.y) < 0.2 && Math.hypot(x.pts.at(-1)[0] - q.x, x.pts.at(-1)[1] - q.y) < 0.2; }), 'every border still ends on its corners after collapse');
  check(A.cornerById(Ar, colCornerA) && Math.abs(sheetCovered(doc).ratio - 1) < 0.01, 'sheet coverage stays 100% after collapse');
  // split & autoSplit
  const splitTarget = Ar.list.find((x) => !x.water && A.measure(Ar, x.id).area > 1200);
  const preCount = Ar.list.length, preArea = A.measure(Ar, splitTarget.id).area, preN = splitTarget.n;
  const halved = A.autoSplit(doc, splitTarget.id);
  check(halved && Ar.list.length === preCount + 1 && halved.id !== splitTarget.id && halved.n !== preN && splitTarget.n === preN, 'autoSplit divides a land area into two distinct numbered areas');
  const a1 = A.measure(Ar, splitTarget.id).area, a2 = A.measure(Ar, halved.id).area;
  check(Math.abs(a1 + a2 - preArea) < 5 && a1 > 100 && a2 > 100, 'autoSplit preserves total area across both halves');
  const shared = Ar.borders.find((x) => (x.l === splitTarget.id && x.r === halved.id) || (x.l === halved.id && x.r === splitTarget.id));
  check(!!shared && shared.pts.length >= 2, 'split halves share a new border');
  const csSplit = new Map(Ar.corners.map((c) => [c.id, c]));
  check(Ar.borders.every((x) => { const p = csSplit.get(x.a), q = csSplit.get(x.b); return p && q && Math.hypot(x.pts[0][0] - p.x, x.pts[0][1] - p.y) < 0.2 && Math.hypot(x.pts.at(-1)[0] - q.x, x.pts.at(-1)[1] - q.y) < 0.2; }), 'every border still ends on its corners after autoSplit');
  check(Math.abs(sheetCovered(doc).ratio - 1) < 0.01, 'sheet coverage stays 100% after autoSplit');
  // explicit polyline split crossing the new area
  const mH = A.measure(Ar, halved.id), Rh = A.rings(Ar, halved.id).flat();
  const hy0 = Math.min(...Rh.map((p) => p[1])) - 5 * mm, hy1 = Math.max(...Rh.map((p) => p[1])) + 5 * mm;
  const hx0 = Math.min(...Rh.map((p) => p[0])) - 5 * mm, hx1 = Math.max(...Rh.map((p) => p[0])) + 5 * mm;
  const span = Math.max(hx1 - hx0, hy1 - hy0);
  const cutLine = (hy1 - hy0) >= (hx1 - hx0)
    ? [[hx0 - span, mH.y], [mH.x, mH.y + 2 * mm], [hx1 + span, mH.y]]
    : [[mH.x, hy0 - span], [mH.x + 2 * mm, mH.y], [mH.x, hy1 + span]];
  const split2 = A.split(doc, halved.id, cutLine);
  check(split2 && Math.abs(sheetCovered(doc).ratio - 1) < 0.01, 'split with a bent polyline divides cleanly and keeps 100% coverage');
  const badSplit = A.split(doc, split2.id, [[0, 0], [5 * mm, 5 * mm]]);
  check(badSplit === null, 'split returns null for a cut that misses the area');
}

console.log('\nMin border length & key sizes');
{
  const d0 = makeDoc(); d0.areas.params.minBorder = 0; A.generate(d0);
  const d1 = makeDoc(); d1.areas.params.minBorder = 15; A.generate(d1);
  const shortLand = (d) => d.areas.borders.filter((b) => {
    if (b.l === null || b.r === null || b.a === b.b) return false;
    const la = A.areaById(d.areas, b.l), ra = A.areaById(d.areas, b.r);
    return la && ra && !la.water && !ra.water && A.borderLengthMM(b) < 15;
  }).length;
  check(shortLand(d1) <= shortLand(d0) && shortLand(d1) === 0, `minBorder=15 eliminates short internal borders (${shortLand(d0)} -> ${shortLand(d1)})`);
  const cs1 = new Map(d1.areas.corners.map((c) => [c.id, c]));
  check(Math.abs(sheetCovered(d1).ratio - 1) < 0.01 && d1.areas.borders.every((b) => { const p = cs1.get(b.a), q = cs1.get(b.b); return p && q && Math.hypot(b.pts[0][0] - p.x, b.pts[0][1] - p.y) < 0.2 && Math.hypot(b.pts.at(-1)[0] - q.x, b.pts.at(-1)[1] - q.y) < 0.2; }), 'minBorder keeps sheet coverage 100% and valid corners');

  const dk = makeDoc();
  const kSmall = A.addKey(dk, 100 * mm, 140 * mm); kSmall.size = 'small';
  const kLarge = A.addKey(dk, 300 * mm, 140 * mm); kLarge.size = 'large';
  A.generate(dk);
  const aSmall = A.areaAt(dk, kSmall.x, kSmall.y), aLarge = A.areaAt(dk, kLarge.x, kLarge.y);
  const mSmall = A.measure(dk.areas, aSmall.id), mLarge = A.measure(dk.areas, aLarge.id);
  check(aSmall && aLarge && aSmall.id !== aLarge.id && mSmall.area < mLarge.area * 0.75, `key place sizes guide area size (small ${mSmall.area.toFixed(0)} mm² < large ${mLarge.area.toFixed(0)} mm²)`);
}

console.log('\nThe map file');
{
  const doc = GROUNDS.lake();
  A.generate(doc);
  const back = JSON.parse(JSON.stringify(doc));
  A.normalize(back);
  check(JSON.stringify(back.areas) === JSON.stringify(doc.areas) && back.kind === 'area', 'an area map saves and loads as it was');
  const hex = MM.newDoc();
  hex.areas = { junk: 1 };
  A.normalize(hex);
  check(!hex.areas && MM.Kinds.of(hex) === 'hex', 'any other map loses areas on load');
  check(Math.abs(A.terrainMM(doc) - 4) < 0.01 && MM.Kinds.hiddenGrid(doc) && MM.Kinds.markScale(doc) !== doc.hexSize, 'an area map has hidden hexes 4 mm across, and marks sized on the reference hex');
  const old = JSON.parse(JSON.stringify(doc));
  old.areas.params = { min: 30 };
  old.areas.keys.push({ id: 'kbad', x: 100 * mm, y: 100 * mm, size: 'huge' });
  old.areas.keys.push({ id: 'kok', x: 120 * mm, y: 120 * mm, size: 'large' });
  A.normalize(old);
  check(old.areas.params.max === A.PARAMS.max && old.areas.params.min === 30 && old.areas.params.minBorder === A.PARAMS.minBorder, 'missing settings are filled in, the saved ones kept');
  check(!old.areas.keys.find((k) => k.id === 'kbad').size && old.areas.keys.find((k) => k.id === 'kok').size === 'large', 'invalid key size is dropped while valid size is kept');
  const wider = JSON.parse(JSON.stringify(doc));
  MM.applyPaper(wider, Object.assign({}, wider.paper, { size: 'A2' }));
  check(A.stale(wider) && !A.stale(doc), 'a changed sheet shows the areas need making again');
}

console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
process.exit(fails ? 1 : 0);
