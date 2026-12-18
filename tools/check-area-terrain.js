/* Checks for js/area-terrain.js (terrain presets by area on an area map).
   Usage: node tools/check-area-terrain.js [--svg file]   (--svg writes the painted test map out to look at)
   On an A4 area map with a lake, a big river and a brook it checks: the cover asked for is met, the same choices give
   the same hexes, painting across a border between areas with the same preset is as if the border were not there, a
   forest thins out into an open neighbour rather than stopping at the border, water is never painted, no tiny patches,
   hand painting (in and out of the areas) is kept, Reroll changes only its areas and their edges, None takes the
   painting away, and the record survives saving, loading, Extend map and making the areas again. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = { window: { MM: {} }, Math, JSON, Object, Array, Map, Set, Float32Array, Float64Array, Uint8Array, Int32Array, Number, String, Infinity, NaN, console, Date };
ctx.window.window = ctx.window;
vm.createContext(ctx);
const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
for (const f of ['js/util.js', 'js/hex.js', 'js/styles.js', 'js/kinds.js', 'js/areas.js', 'js/area-terrain.js']) run(f);
const MM = ctx.window.MM, A = MM.Areas, AT = MM.AreaTerrain, mm = MM.PXMM, H = MM.Hex;

let fails = 0;
const check = (ok, what) => { console.log((ok ? '  ok   ' : '  FAIL ') + what); if (!ok) fails++; };
const clone = (d) => JSON.parse(JSON.stringify(d));
const svgOut = process.argv.includes('--svg') ? process.argv[process.argv.indexOf('--svg') + 1] : null;

/* ---------- the test map ---------- */
function makeDoc() {
  const d = A.setup(MM.newDoc({ size: 'A4', landscape: true, margin: 10 }), { terrain: 4 });
  // a lake, a big river (a wide band across the lower right) and a brook
  for (const [q, r] of H.cover(d)) {
    const [x, y] = H.center(q, r, d);
    if (Math.hypot(x / mm - 150, y / mm - 105) < 22) d.hexes[H.key(q, r)] = { t: 'water' };
  }
  d.bigRivers.push({ id: 'big', pts: [[200, 170], [300, 150], [300, 162], [200, 182]].map(([x, y]) => [x * mm, y * mm]) });
  d.rivers.push({ id: 'brook', pts: [[0, 60], [80, 70], [140, 80]].map(([x, y]) => [x * mm, y * mm]), size: 0.3 });
  A.generate(d);
  return d;
}
const base = makeDoc();
const land = base.areas.list.filter((a) => !a.water);
console.log(`       ${land.length} land areas`);

// hex helpers
const S0 = AT.sheet(base);
const cellOf = new Map(S0.cells.map((c) => [c.key, c]));
const areaIdOf = (key) => { const c = cellOf.get(key); return c && c.area >= 0 ? S0.land[c.area].id : null; };
const keysIn = (id) => S0.cells.filter((c) => c.area >= 0 && S0.land[c.area].id === id && !c.water).map((c) => c.key);
const tOf = (d, key) => (d.hexes[key] && d.hexes[key].t) || '';
const nbKeys = (key) => { const [q, r] = H.parse(key); return H.neighbors(q, r).map(([a, b]) => H.key(a, b)); };
const share = (d, keys, t) => (keys.length ? keys.filter((k) => tOf(d, k) === t).length / keys.length : 0);
// the hexes of areas ids and those within a smallest patch (MIN_PATCH_MM) of them: how far the patch cleanup can reach
function reach(ids) {
  const out = new Set(S0.cells.filter((c) => c.area >= 0 && ids.has(S0.land[c.area].id)).map((c) => c.key));
  let edge = [...out];
  for (let step = 0; step < Math.ceil(AT.MIN_PATCH_MM / ((base.hexSize * Math.sqrt(3)) / mm)) + 1; step++) {
    const next = [];
    for (const k of edge) for (const n of nbKeys(k)) if (!out.has(n)) { out.add(n); next.push(n); }
    edge = next;
  }
  return out;
}
// hexes of area id within one hex of area other
const edgeBand = (id, other) => keysIn(id).filter((k) => nbKeys(k).some((n) => areaIdOf(n) === other));

// presets in stripes: forest, farmland, marsh, open, and every fifth area left alone
const plan = new Map();
land.slice().sort((a, b) => a.y - b.y || a.x - b.x).forEach((a, i) => { if (i % 5 !== 4) plan.set(a.id, ['forest', 'farmland', 'marsh', 'open'][Math.floor((a.x / base.width) * 4)]); });
function painted(make = base) {
  const d = clone(make);
  for (const [id, p] of plan) AT.assign(d, [id], p);
  return { d, info: AT.apply(d) };
}

console.log('\nCover');
const { d: P, info } = painted();
{
  let worst = 0, n = 0;
  for (const [id, r] of Object.entries(info.areas)) {
    const p = AT.PRESETS[plan.get(+id)];
    if (keysIn(+id).length < 40) continue; // too few hexes to judge a share
    const off = Math.abs(r.got[p.main] - r.want[p.main]);
    if (off > 0.1) console.log(`       area ${id} (${plan.get(+id)}, ${keysIn(+id).length} hexes): ${(r.got[p.main] * 100).toFixed(0)}% for ${(r.want[p.main] * 100).toFixed(0)}%`);
    worst = Math.max(worst, off);
    n++;
  }
  check(n > 5 && worst <= 0.1, `every area's main terrain is within 10 points of the cover asked (worst ${(worst * 100).toFixed(1)}, ${n} areas)`);
  const forestArea = [...plan].find(([, p]) => p === 'forest')[0];
  const before = AT.coverage(P, [forestArea]).forest;
  const lower = clone(P);
  AT.setCover(lower, [forestArea], 0.35);
  AT.apply(lower);
  const after = AT.coverage(lower, [forestArea]).forest;
  check(Math.abs(after - 0.35) <= 0.1 && after < before - 0.2, `less cover gives less forest (${(before * 100).toFixed(0)}% → ${(after * 100).toFixed(0)}%)`);
  check(AT.apply(clone(P)).changed === 0, 'painting again with nothing changed changes nothing');
  check(JSON.stringify(painted().d.hexes) === JSON.stringify(P.hexes), 'the same areas and presets give the same hexes');
}

console.log('\nAcross borders');
{
  // two neighbours with the same preset are painted as one landscape: as if the border between them were not there.
  // Tried on the four longest borders, each pair at 50% forest, against the same two areas merged into one.
  const pairs = [];
  for (const a of land) for (const b of A.neighbours(base.areas, a.id)) if (a.id < b.id && !b.water && keysIn(a.id).length > 40 && keysIn(b.id).length > 40) pairs.push([a.id, b.id]);
  pairs.sort((x, y) => edgeBand(y[0], y[1]).length - edgeBand(x[0], x[1]).length);
  let same = 0, banded = 0;
  for (const [a, b] of pairs.slice(0, 4)) {
    const two = clone(base);
    AT.assign(two, [a, b], 'forest'); AT.setCover(two, [a, b], 0.5); AT.apply(two);
    const one = clone(base);
    A.merge(one, a, b);
    AT.assign(one, [a], 'forest'); AT.setCover(one, [a], 0.5); AT.apply(one);
    const band = [...edgeBand(a, b), ...edgeBand(b, a)];
    same += band.filter((k) => tOf(two, k) === tOf(one, k)).length;
    banded += band.length;
  }
  check(banded > 40 && same / banded >= 0.8, `along borders between two forest areas the hexes are as if the border were not there (${((same / banded) * 100).toFixed(0)}% of ${banded})`);
  // over the whole painted map: neighbouring hexes either side of a border between areas with the same preset agree
  // about as often as neighbouring hexes within an area (no seam), and woods carry on across such borders
  const across = [], inside = [];
  for (const c of S0.cells) {
    if (c.area < 0 || c.water) continue;
    const id = S0.land[c.area].id, p = plan.get(id);
    if (!p) continue;
    for (const n of nbKeys(c.key)) {
      const o = cellOf.get(n);
      if (!o || o.area < 0 || o.water || n < c.key) continue;
      const other = S0.land[o.area].id;
      if (other === id) inside.push([c.key, n]); else if (plan.get(other) === p) across.push([c.key, n]);
    }
  }
  const agree = (list) => list.filter(([x, y]) => tOf(P, x) === tOf(P, y)).length / list.length;
  check(across.length > 50 && agree(across) >= agree(inside) - 0.08, `across borders between areas with the same preset neighbours agree as often as within an area (${(agree(across) * 100).toFixed(0)}% vs ${(agree(inside) * 100).toFixed(0)}%, ${across.length} pairs)`);
  const woods = across.filter(([x, y]) => tOf(P, x) === 'forest' && tOf(P, y) === 'forest').length;
  check(woods > 10, `woods carry on across those borders (${woods} places)`);
  const [a, b] = pairs[0];

  // forest next to open: the forest thins out over the border instead of stopping at it
  const fo = clone(base);
  AT.assign(fo, [a], 'forest'); AT.assign(fo, [b], 'open'); AT.setCover(fo, [b], 0); AT.apply(fo);
  const openBand = edgeBand(b, a), openFar = keysIn(b).filter((k) => !openBand.includes(k));
  check(share(fo, openBand, 'forest') > 0.05 && share(fo, openFar, 'forest') < share(fo, openBand, 'forest') / 2,
    `the forest reaches a little into the open neighbour (${(share(fo, openBand, 'forest') * 100).toFixed(0)}% by the border, ${(share(fo, openFar, 'forest') * 100).toFixed(0)}% further in)`);
  // but not into an area with no preset
  const lone = clone(base);
  AT.assign(lone, [a], 'forest'); AT.apply(lone);
  check(keysIn(b).every((k) => tOf(lone, k) === tOf(base, k)), 'nothing spills into a neighbour with no preset');
}

console.log('\nWater and patches');
{
  const wet = S0.cells.filter((c) => c.water);
  check(wet.length > 20 && wet.every((c) => tOf(P, c.key) === tOf(base, c.key)), `water is never painted over (${wet.length} wet hexes)`);
  const bigWet = S0.cells.filter((c) => c.water && tOf(base, c.key) !== 'water');
  check(bigWet.length > 5 && bigWet.every((c) => !tOf(P, c.key)), `hexes under the big river stay unpainted (${bigWet.length})`);
  check(Object.keys(P.areas.terrain.gen).every((k) => !cellOf.get(k).water), 'no water hex is counted as painted');
  // patches written here, not touching hand painting of the same terrain: none smaller than the smallest patch
  const flat = (P.hexSize * Math.sqrt(3)) / mm, minHex = Math.max(2, Math.round((Math.PI * (AT.MIN_PATCH_MM / 2) ** 2) / ((Math.sqrt(3) / 2) * flat * flat)));
  const seen = new Set();
  let tiny = 0, patches = 0;
  for (const k of Object.keys(P.areas.terrain.gen)) {
    if (seen.has(k)) continue;
    const t = tOf(P, k), comp = [k];
    seen.add(k);
    for (let i = 0; i < comp.length; i++) for (const n of nbKeys(comp[i])) if (!seen.has(n) && tOf(P, n) === t) { seen.add(n); comp.push(n); }
    patches++;
    if (comp.length < minHex) tiny++;
  }
  check(patches > 10 && tiny === 0, `no patch smaller than ${minHex} hexes (${patches} patches)`);
}

console.log('\nHand painting');
{
  const d = clone(P), T = d.areas.terrain;
  const forestArea = [...plan].find(([id, p]) => p === 'forest' && keysIn(id).some((k) => T.gen[k] === 'forest') && keysIn(id).some((k) => !tOf(d, k)))[0];
  const ks = keysIn(forestArea);
  const over = ks.find((k) => T.gen[k] === 'forest'), erased = ks.filter((k) => T.gen[k] === 'forest' && k !== over)[0], blank = ks.find((k) => !tOf(d, k));
  d.hexes[over].t = 'field';               // painted over
  delete d.hexes[erased].t;                // cleared by hand
  if (!Object.keys(d.hexes[erased]).length) delete d.hexes[erased];
  d.hexes[blank] = { t: 'marsh' };          // painted where nothing was
  const loneArea = land.find((a) => !plan.has(a.id)).id, lk = keysIn(loneArea).slice(0, 6);
  for (const k of lk) d.hexes[k] = { t: 'forest', e: 1 };
  const before = clone(d);
  AT.setCover(d, [forestArea], 0.3); AT.reroll(d, [forestArea]); AT.apply(d);
  check(tOf(d, over) === 'field' && tOf(d, erased) === '' && tOf(d, blank) === 'marsh', 'hexes painted or cleared by hand in an area are kept when it is painted again');
  check(lk.every((k) => JSON.stringify(d.hexes[k]) === JSON.stringify(before.hexes[k])), 'painting in an area with no preset is never touched');
  check(AT.handCount(d, [forestArea]) === 3, 'the area panel counts the hand-painted hexes');
  const outside = Object.keys(before.hexes).filter((k) => areaIdOf(k) !== forestArea);
  const moved = outside.filter((k) => JSON.stringify(d.hexes[k]) !== JSON.stringify(before.hexes[k]));
  check(moved.every((k) => reach(new Set([forestArea, ...A.neighbours(d.areas, forestArea).map((a) => a.id)])).has(k)), `outside the area only its neighbours change, and hexes just beyond their borders (${moved.length})`);
  // elevation is never touched
  const e0 = Object.keys(base.hexes).filter((k) => base.hexes[k].e);
  check(Object.keys(d.hexes).every((k) => (d.hexes[k].e || 0) === ((before.hexes[k] && before.hexes[k].e) || 0)), 'levels are never changed');
  void e0;
}

console.log('\nReroll and None');
{
  const ids = [...plan].filter(([, p]) => p === 'farmland').slice(0, 2).map(([id]) => id);
  const d = clone(P);
  AT.reroll(d, ids); AT.apply(d);
  const inX = ids.flatMap(keysIn), diff = inX.filter((k) => tOf(d, k) !== tOf(P, k)).length / inX.length;
  check(diff > 0.15, `Reroll gives these areas new patches (${(diff * 100).toFixed(0)}% of hexes changed)`);
  const near = new Set(ids);
  for (const id of ids) for (const a of A.neighbours(d.areas, id)) near.add(a.id);
  const far = S0.cells.filter((c) => c.area >= 0 && !near.has(S0.land[c.area].id)).map((c) => c.key);
  const moved = far.filter((k) => tOf(d, k) !== tOf(P, k)), close = reach(near);
  check(moved.every((k) => close.has(k)) && moved.length < far.length * 0.02, `areas further away stay as they were, but for a few hexes by their neighbours' borders (${moved.length} of ${far.length})`);
  const e = clone(P), id = ids[0];
  e.hexes[keysIn(id).find((k) => !tOf(e, k))] = { t: 'marsh' };
  const handMarsh = keysIn(id).filter((k) => tOf(e, k) === 'marsh' && !(k in e.areas.terrain.gen));
  AT.assign(e, [id], null); AT.apply(e);
  check(keysIn(id).every((k) => !(k in e.areas.terrain.gen)) && keysIn(id).every((k) => tOf(e, k) === '' || handMarsh.includes(k) || tOf(base, k) === tOf(e, k)), 'None takes the painted terrain away and keeps hand painting');
}

console.log('\nThe map file');
{
  const back = clone(P);
  A.normalize(back);
  check(JSON.stringify(back.areas.terrain) === JSON.stringify(P.areas.terrain), 'presets, rerolls and the painted record save and load as they were');
  check(AT.apply(back).changed === 0, 'a loaded map paints the same');
  const junk = clone(P);
  Object.assign(junk.areas.terrain, { seed: 'x', org: [1] });
  junk.areas.terrain.by[9999] = { p: 'forest', c: 0.5 };
  junk.areas.terrain.by[land[0].id] = { p: 'lava', c: 2 };
  junk.areas.terrain.gen['nope'] = 'forest';
  junk.areas.terrain.gen['0,0'] = 'lava';
  A.normalize(junk);
  const J = junk.areas.terrain;
  check(J.seed === 1 && J.org.length === 2 && !J.by[9999] && !J.by[land[0].id] && !('nope' in J.gen) && !('0,0' in J.gen), 'a broken record is made good on load');
  const old = clone(base);
  A.normalize(old);
  check(!old.areas.terrain, 'a map without presets loads without a record');
  // Extend map: the painted record and the noise move with the hexes
  const sh = clone(P), step = H.snapShift(sh, 30 * mm, 20 * mm);
  MM.shiftContent(sh, step);
  const gk = Object.keys(sh.areas.terrain.gen);
  check(gk.length === Object.keys(P.areas.terrain.gen).length && gk.every((k) => tOf(sh, k) === sh.areas.terrain.gen[k]), 'Extend map moves the painted record with the hexes');
  const sx = AT.field(sh, sh.areas.terrain, [{ x: 100 * mm + step.x, y: 80 * mm + step.y }, { x: 10, y: 10 }], 0, 0);
  const px = AT.field(P, P.areas.terrain, [{ x: 100 * mm, y: 80 * mm }, { x: 10 - step.x, y: 10 - step.y }], 0, 0);
  check(sx[0] === px[0], 'and the noise moves with them');
  // Make areas again: each new area takes the preset of the old one round its middle
  const re = clone(P);
  re.areas.params.min = 30;
  const fresh = clone(re);
  A.generate(fresh);
  AT.carry(re.areas, fresh.areas);
  const T = fresh.areas.terrain;
  let ok = 0, tried = 0;
  for (const a of fresh.areas.list) {
    if (a.water) continue;
    const old = A.areaAt(re, a.x, a.y);
    if (!old) continue;
    tried++;
    if ((T.by[a.id] && T.by[a.id].p) === (P.areas.terrain.by[old.id] && P.areas.terrain.by[old.id].p)) ok++;
  }
  check(tried > 5 && ok === tried && Object.keys(T.gen).length === Object.keys(P.areas.terrain.gen).length, `making the areas again keeps the presets by place (${ok} of ${tried})`);
}

console.log('\nGeometry edits repaint terrain');
{
  const idAt = (d, S, key) => { const c = S.cells[S.index.get(key)]; return c && c.area >= 0 ? S.land[c.area].id : null; };
  // sync is a no-op without presets or generated hexes
  const empty = clone(base);
  empty.areas.terrain = AT.blank();
  check(AT.sync(empty) === null, 'sync is a no-op when by and gen are empty');

  // find an internal border between two land areas where both have enough hexes and a free interior corner
  const pairs = [];
  for (const b of base.areas.borders) {
    if (b.l === null || b.r === null || b.a === b.b) continue;
    const la = A.areaById(base.areas, b.l), ra = A.areaById(base.areas, b.r);
    if (!la || !ra || la.water || ra.water) continue;
    if (keysIn(la.id).length > 30 && keysIn(ra.id).length > 30) pairs.push({ b, la, ra });
  }
  const interior = pairs.find(({ b }) => {
    const ca = A.cornerById(base.areas, b.a), cb = A.cornerById(base.areas, b.b);
    return ca && cb && ca.x > 15 * mm && ca.x < base.width - 15 * mm && ca.y > 15 * mm && ca.y < base.height - 15 * mm && cb.x > 15 * mm && cb.x < base.width - 15 * mm && cb.y > 15 * mm && cb.y < base.height - 15 * mm;
  }) || pairs[0];
  const { b: border0, la: areaA, ra: areaB } = interior;

  // 1. Moving a corner pushes a forest area into a non-preset area and pulls back on the other side
  {
    const d = clone(base);
    AT.assign(d, [areaA.id], 'forest');
    AT.setCover(d, [areaA.id], 1);
    AT.apply(d);
    const S1 = AT.sheet(d);
    const c = A.cornerById(d.areas, border0.a);
    const mid = border0.pts[Math.floor(border0.pts.length / 2)];
    // move corner away from areaA centroid toward areaB to cross hexes from areaB into areaA
    const dirX = areaB.x - areaA.x, dirY = areaB.y - areaA.y, dL = Math.hypot(dirX, dirY) || 1;
    const ux = dirX / dL, uy = dirY / dL;
    // pick a hand-painted hex in areaB near the border that will cross into areaA (or sit inside it)
    const crossHand = S1.cells.find((cell) => !cell.water && cell.area >= 0 && S1.land[cell.area].id === areaB.id && Math.hypot(cell.x - c.x, cell.y - c.y) < 12 * mm);
    if (crossHand) d.hexes[crossHand.key] = { t: 'marsh' };
    const move = A.dragCorner(d, c.id);
    move(c.x + ux * 18 * mm, c.y + uy * 18 * mm);
    A.cornerDone(d, c.id);
    const S2 = AT.sheet(d);
    const gained = S2.cells.filter((cell) => !cell.water && idAt(d, S2, cell.key) === areaA.id && idAt(d, S1, cell.key) === areaB.id);
    const gainedFree = gained.filter((cell) => !crossHand || cell.key !== crossHand.key);
    check(gainedFree.length > 0 && gainedFree.some((cell) => tOf(d, cell.key) === 'forest' && d.areas.terrain.gen[cell.key] === 'forest'),
      `dragging a corner paints generated terrain in hexes that entered the preset area (${gainedFree.length} crossed)`);
    check(!crossHand || tOf(d, crossHand.key) === 'marsh', 'dragging a corner preserves hand-painted hexes');
    // pull corner back across original areaA hexes to verify leaving the preset area clears generated terrain
    const moveBack = A.dragCorner(d, c.id);
    moveBack(c.x - ux * 36 * mm, c.y - uy * 36 * mm);
    A.cornerDone(d, c.id);
    const S3 = AT.sheet(d);
    const left = S3.cells.filter((cell) => !cell.water && idAt(d, S3, cell.key) === areaB.id && idAt(d, S1, cell.key) === areaA.id);
    check(left.length > 0 && left.every((cell) => !(cell.key in d.areas.terrain.gen) && (tOf(d, cell.key) === '' || tOf(d, cell.key) === tOf(base, cell.key))),
      `dragging a corner clears generated terrain from hexes that left the preset area (${left.length} left)`);
    void mid;
  }

  // 2. Bending a border updates generated terrain in crossed hexes and keeps hand painting
  {
    const d = clone(base);
    AT.assign(d, [areaA.id], 'forest');
    AT.setCover(d, [areaA.id], 1);
    AT.apply(d);
    const S1 = AT.sheet(d);
    const mid = border0.pts[Math.floor(border0.pts.length / 2)];
    const dirX = areaB.x - areaA.x, dirY = areaB.y - areaA.y, dL = Math.hypot(dirX, dirY) || 1;
    const ux = dirX / dL, uy = dirY / dL;
    const hand = S1.cells.find((cell) => !cell.water && cell.area >= 0 && S1.land[cell.area].id === areaB.id && Math.hypot(cell.x - mid[0], cell.y - mid[1]) < 15 * mm);
    if (hand) d.hexes[hand.key] = { t: 'field' };
    A.bendBorder(d, border0.id, mid[0] + ux * 18 * mm, mid[1] + uy * 18 * mm);
    A.borderDone(d, border0.id);
    const S2 = AT.sheet(d);
    const crossed = S2.cells.filter((cell) => !cell.water && idAt(d, S2, cell.key) === areaA.id && idAt(d, S1, cell.key) === areaB.id && (!hand || cell.key !== hand.key));
    check(crossed.length > 0 && crossed.some((cell) => tOf(d, cell.key) === 'forest' && d.areas.terrain.gen[cell.key] === 'forest'),
      `bending a border paints generated terrain in crossed hexes (${crossed.length} crossed)`);
    check(!hand || tOf(d, hand.key) === 'field', 'bending a border preserves hand-painted hexes');
  }

  // 3. Collapsing a border updates terrain cleanly
  {
    const d = clone(P);
    const col = d.areas.borders.find((x) => {
      if (x.l === null || x.r === null || x.a === x.b) return false;
      const la = A.areaById(d.areas, x.l), ra = A.areaById(d.areas, x.r);
      if (!la || !ra || la.water || ra.water) return false;
      if (!d.areas.terrain.by[la.id] && !d.areas.terrain.by[ra.id]) return false;
      const ca = A.cornerById(d.areas, x.a), cb = A.cornerById(d.areas, x.b);
      return ca && cb && ca.x > 10 * mm && ca.x < d.width - 10 * mm && ca.y > 10 * mm && ca.y < d.height - 10 * mm && cb.x > 10 * mm && cb.x < d.width - 10 * mm && cb.y > 10 * mm && cb.y < d.height - 10 * mm;
    });
    const beforeGen = JSON.stringify(d.areas.terrain.gen);
    const ok = col && A.collapseBorder(d, col.id);
    check(ok && AT.apply(clone(d)).changed === 0, 'collapsing a border leaves generated terrain in sync with the new borders');
    void beforeGen;
  }

  // 4. Merging two areas removes dropped preset entry and updates terrain
  {
    // 4a. keep has a preset, gone has a different preset -> gone's entry removed, keep fills both
    const d = clone(base);
    AT.assign(d, [areaA.id], 'forest'); AT.setCover(d, [areaA.id], 1);
    AT.assign(d, [areaB.id], 'marsh'); AT.setCover(d, [areaB.id], 1);
    AT.apply(d);
    const goneKeys = keysIn(areaB.id);
    A.merge(d, areaA.id, areaB.id);
    check(!(areaB.id in d.areas.terrain.by) && d.areas.terrain.by[areaA.id].p === 'forest', 'merge removes the dropped area preset and keeps the surviving preset');
    check(goneKeys.every((k) => tOf(d, k) === 'forest' && d.areas.terrain.gen[k] === 'forest'), 'merge repaints the absorbed area with the surviving preset');

    // 4b. keep has NO preset, gone has a preset -> gone's entry removed and its generated hexes cleared, hand painting kept
    const e = clone(base);
    AT.assign(e, [areaB.id], 'forest'); AT.setCover(e, [areaB.id], 1);
    AT.apply(e);
    const handKey = goneKeys.find((k) => e.areas.terrain.gen[k] === 'forest');
    e.hexes[handKey] = { t: 'marsh' };
    A.merge(e, areaA.id, areaB.id);
    check(!(areaB.id in e.areas.terrain.by) && !Object.keys(e.areas.terrain.gen).length, 'merge into a non-preset area removes the dropped preset and clears generated hexes');
    check(tOf(e, handKey) === 'marsh' && goneKeys.filter((k) => k !== handKey).every((k) => tOf(e, k) === '' || tOf(e, k) === tOf(base, k)), 'merge into a non-preset area preserves hand-painted hexes');
  }

  // 5. Splitting an area propagates its preset to the new half and keeps terrain updated
  {
    const d = clone(base);
    const big = land.find((a) => keysIn(a.id).length > 50);
    AT.assign(d, [big.id], 'farmland');
    AT.setCover(d, [big.id], 0.7);
    AT.apply(d);
    const origEntry = Object.assign({}, d.areas.terrain.by[big.id]);
    const half = A.autoSplit(d, big.id);
    const T = d.areas.terrain;
    check(half && T.by[half.id] && T.by[half.id].p === origEntry.p && T.by[half.id].c === origEntry.c && T.by[half.id] !== T.by[big.id],
      'autoSplit copies the preset entry to the new half');
    check(AT.apply(clone(d)).changed === 0 && AT.coverage(d, [half.id]).field > 0.3,
      'autoSplit keeps generated terrain painted and in sync on both halves');
  }
}

if (svgOut) {
  const s = 1 / mm, rows = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${P.width * s} ${P.height * s}" width="${P.width * s * 3}"><rect width="100%" height="100%" fill="#f4efd9"/>`];
  const col = { forest: '#5f8f4b', water: '#7fb3c9', marsh: '#8fb7a8', field: '#e0c96e' };
  for (const key in P.hexes) { const h = P.hexes[key], [q, r] = H.parse(key), [x, y] = H.center(q, r, P); if (col[h.t]) rows.push(`<circle cx="${x * s}" cy="${y * s}" r="${P.hexSize * s * 1.05}" fill="${col[h.t]}"/>`); }
  for (const b of P.bigRivers) rows.push(`<polygon points="${b.pts.map((p) => p.map((v) => v * s).join(',')).join(' ')}" fill="#7fb3c9"/>`);
  for (const r of P.rivers) rows.push(`<polyline points="${r.pts.map((p) => p.map((v) => v * s).join(',')).join(' ')}" fill="none" stroke="#2a7fa0" stroke-width="1"/>`);
  for (const b of P.areas.borders) if (b.l !== null && b.r !== null) rows.push(`<polyline points="${b.pts.map((p) => p.map((v) => (v * s).toFixed(1)).join(',')).join(' ')}" fill="none" stroke="#222" stroke-width="0.5"/>`);
  for (const a of P.areas.list) if (!a.water) rows.push(`<text x="${a.x * s}" y="${a.y * s}" font-size="4" text-anchor="middle">${a.n} ${plan.get(a.id) || '–'}</text>`);
  rows.push('</svg>');
  fs.writeFileSync(svgOut, rows.join('\n'));
}

console.log(fails ? `\n${fails} check(s) failed` : '\nall checks passed');
process.exit(fails ? 1 : 0);
