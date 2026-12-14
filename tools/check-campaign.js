/* Checks for js/campaign.js on real areas, from the local GeoNames tiles (data/places/, built by tools/geonames.js).
   Usage: node tools/check-campaign.js
   For each area it builds the network and checks: one connected web, no dead ends, roads a point near the setting,
   the same result twice and whatever order the places come in, the edits honoured (removed, pinned, key, links,
   major, hand-shaped roads), roads skirting woods, and the band: no two towns closer than its low end, nearly every
   road within it, the ones outside it flagged. Then the map file: a campaign map set up, generated,
   saved and loaded, slid by Extend map and generated again over hand edits.
   node tools/check-campaign.js --file runs only the map file checks. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const ctx = { window: { MM: {} }, Math, JSON, Object, Array, Map, Set, Float32Array, Uint8Array, Int32Array, Number, String, Infinity, NaN, console, performance };
ctx.window.window = ctx.window;
vm.createContext(ctx);
const run = (file) => vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
ctx.MM = ctx.window.MM;
for (const f of ['js/util.js', 'js/hex.js', 'js/styles.js', 'js/kinds.js', 'js/geo.js', 'js/import.js', 'js/campaign.js']) run(f);
const MM = ctx.window.MM, C = MM.Campaign, Geo = MM.Geo;

const SIZE = 1600, SQ3 = Math.sqrt(3);
function makeDoc(lat, lon, radiusKm, terrainM = 1000) {
  const mpu = (radiusKm * 2000) / SIZE;
  return {
    version: 3, width: SIZE, height: SIZE, hexSize: terrainM / mpu / SQ3, orient: 'pointy', gridOffset: { x: 0, y: 0 }, gridAnchor: true,
    geo: { lat, lon, x: SIZE / 2, y: SIZE / 2, mpu }, hexes: {}, rivers: [], roads: [],
  };
}
// the places over the map plus margin, as MM.Places.settlements gives them
function loadPlaces(doc, P) {
  const m = C.margin(doc, P), [n, w] = Geo.toLatLon(doc.geo, -m, -m), [s, e] = Geo.toLatLon(doc.geo, doc.width + m, doc.height + m);
  const out = [];
  for (let la = Math.floor(s); la <= Math.floor(n); la++)
    for (let lo = Math.floor(w); lo <= Math.floor(e); lo++) {
      const t = `${la < 0 ? 'S' : 'N'}${String(Math.abs(la)).padStart(2, '0')}${lo < 0 ? 'W' : 'E'}${String(Math.abs(lo)).padStart(3, '0')}`;
      const file = path.join(ROOT, 'data', 'places', t + '.js');
      if (!fs.existsSync(file)) continue;
      run(path.relative(ROOT, file));
      for (const r of ctx.window.PLACES[t]) {
        const [x, y] = Geo.toMap(doc.geo, r[2], r[3]);
        if (x < -m || y < -m || x > doc.width + m || y > doc.height + m) continue;
        out.push({ id: r[0], name: r[1], lat: r[2], lon: r[3], code: r[4], pop: r[5], x, y });
      }
    }
  return out;
}

let failures = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };
const degrees = (pl) => { const d = new Map(pl.nodes.map((n) => [n.id, 0])); for (const e of pl.edges) { d.set(e.a, d.get(e.a) + 1); d.set(e.b, d.get(e.b) + 1); } return d; };
function connected(pl) {
  const adj = new Map(pl.nodes.map((n) => [n.id, []]));
  for (const e of pl.edges) { adj.get(e.a).push(e.b); adj.get(e.b).push(e.a); }
  const seen = new Set([pl.nodes[0].id]), todo = [pl.nodes[0].id];
  while (todo.length) for (const v of adj.get(todo.pop())) if (!seen.has(v)) { seen.add(v); todo.push(v); }
  return seen.size === pl.nodes.length;
}
const lcg = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

/* ---------- the areas ---------- */
const AREAS = [
  { name: 'Zamość, ±50 km', lat: 50.7231, lon: 23.252, r: 50 },
  { name: 'Brabant round Waterloo, ±40 km', lat: 50.68, lon: 4.41, r: 40 },
  { name: 'Alps round Bormio, ±40 km (sparse, valleys)', lat: 46.47, lon: 10.37, r: 40 },
  { name: 'Lombardy, ±60 km, 8 km spacing (dense)', lat: 45.3, lon: 9.6, r: 60, spacing: 8 },
];

for (const A of process.argv.includes('--file') ? [] : AREAS) {
  console.log(`\n${A.name}`);
  const P = Object.assign({}, C.PARAMS, A.spacing ? { spacing: A.spacing } : {});
  const doc = makeDoc(A.lat, A.lon, A.r), places = loadPlaces(doc, P);
  let t0 = performance.now();
  const pl = C.plan(doc, places, P);
  const ms = performance.now() - t0;
  t0 = performance.now();
  C.plan(doc, places, P, {}, { shapes: false });
  const msStraight = performance.now() - t0;
  const inMap = pl.nodes.filter((n) => n.inMap), deg = degrees(pl), avg = [...deg.values()].reduce((a, b) => a + b, 0) / pl.nodes.length;
  console.log(`  ${places.length} places → ${pl.nodes.length} points (${inMap.length} on the map, ${pl.nodes.filter((n) => n.key).length} key towns), `
    + `${pl.edges.length} roads (${pl.edges.filter((e) => e.major).length} major), ${avg.toFixed(2)} roads a point; ${ms.toFixed(0)} ms, ${msStraight.toFixed(0)} ms without shapes`);
  console.log(`  key towns: ${pl.nodes.filter((n) => n.key).map((n) => n.name + (n.inMap ? '' : ' (margin)')).join(', ')}`);

  check(connected(pl), 'one connected web');
  const dead = pl.nodes.filter((n) => deg.get(n.id) < 2);
  check(dead.length === 0, `no dead ends${dead.length ? ': ' + dead.map((n) => n.name).join(', ') : ''}`);
  check(avg <= P.degree + 0.3, `roads a point ${avg.toFixed(2)} ≤ ${P.degree} + 0.3`);
  check(pl.edges.every((e) => +e.a < +e.b && e.pts[0][0] === pl.nodes.find((n) => n.id === e.a).x), 'every road runs from the lower id to the higher');
  check(pl.edges.every((e) => e.km > 0 && e.dist > 0 && e.km >= e.dist - 1e-6), 'every road has its km along the road and town to town');
  // the band: no two towns closer than its low end, nearly every road within it, the rest flagged (and only long)
  const B = C.band(doc, P), onSheetIds = new Set(inMap.map((n) => n.id)), mine = pl.edges.filter((e) => onSheetIds.has(e.a) || onSheetIds.has(e.b));
  let closest = Infinity;
  for (let i = 0; i < pl.nodes.length; i++) for (let j = i + 1; j < pl.nodes.length; j++) closest = Math.min(closest, Math.hypot(pl.nodes[i].x - pl.nodes[j].x, pl.nodes[i].y - pl.nodes[j].y) * doc.geo.mpu / 1000);
  check(closest >= B.loKm - 1e-6, `no two towns closer than ${B.loKm} km (closest ${closest.toFixed(2)})`);
  const flagged = mine.filter((e) => e.band), share = 1 - flagged.length / mine.length;
  check(share >= 0.95, `${(100 * share).toFixed(0)}% of roads within ${B.loKm}–${B.hiKm} km`);
  check(mine.every((e) => (e.band === 'long') === (e.dist > B.hiKm + 1e-6) && e.band !== 'short'), `the ${flagged.length} roads outside it are flagged, and all long`);

  const again = C.plan(doc, places, P);
  check(JSON.stringify(again) === JSON.stringify(pl), 'the same result twice');
  const shuffled = places.slice(), rnd = lcg(7);
  for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
  check(JSON.stringify(C.plan(doc, shuffled, P)) === JSON.stringify(pl), 'the same result whatever order the places come in');

  // edits
  const plain = inMap.filter((n) => !n.key && deg.get(n.id) >= 2).slice(0, 3).map((n) => n.id);
  const r1 = C.plan(doc, places, P, { removed: plain });
  check(plain.every((id) => !r1.nodes.some((n) => n.id === id)) && Math.abs(r1.nodes.length - pl.nodes.length) <= 4,
    `removed points stay out and the gaps are refilled (${pl.nodes.length} → ${r1.nodes.length} points)`);
  const chosen = new Set(pl.nodes.map((n) => n.id));
  const village = C.candidates(places, doc, P, {}).find((p) => p.inMap && !chosen.has(p.id) && p.x > 200 && p.x < 1400 && p.y > 200 && p.y < 1400);
  const r2 = C.plan(doc, places, P, { pinned: [village.id] });
  check(r2.nodes.some((n) => n.id === village.id && n.pinned) && connected(r2), `a pinned place is a point (${village.name}) and the web stays whole`);
  const small = inMap.filter((n) => !n.key).sort((a, b) => a.pop - b.pop)[0], firstKey = pl.nodes.find((n) => n.key && n.inMap);
  const r3 = C.plan(doc, places, P, { key: { [small.id]: true, [firstKey.id]: false } });
  check(r3.nodes.find((n) => n.id === small.id)?.key === true && r3.nodes.find((n) => n.id === firstKey.id)?.key !== true,
    `key towns set by hand (${small.name} in, ${firstKey.name} out)`);
  const cut = pl.edges.find((e) => deg.get(e.a) >= 3 && deg.get(e.b) >= 3 && !e.major);
  const byId = new Map(pl.nodes.map((n) => [n.id, n]));
  let add = null;
  for (const a of inMap) for (const b of inMap) {
    if (+a.id >= +b.id || pl.edges.some((e) => e.k === C.linkKey(a.id, b.id))) continue;
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d < 1.8 * (P.spacing * 1000) / doc.geo.mpu && (!add || d < add.d)) add = { a: a.id, b: b.id, d };
  }
  const r4 = C.plan(doc, places, P, { links: { [cut.k]: 'remove', [C.linkKey(add.a, add.b)]: 'add' } });
  check(!r4.edges.some((e) => e.k === cut.k) && r4.edges.some((e) => e.k === C.linkKey(add.a, add.b) && e.forced),
    `a road forced out (${byId.get(cut.a).name}–${byId.get(cut.b).name}) and one forced in (${byId.get(add.a).name}–${byId.get(add.b).name})`);
  const anyMajor = pl.edges.find((e) => e.major), anyMinor = pl.edges.find((e) => !e.major);
  const r5 = C.plan(doc, places, P, { major: { [anyMajor.k]: false, [anyMinor.k]: true } });
  const m5 = new Map(r5.edges.map((e) => [e.k, e]));
  check(m5.get(anyMajor.k).major === false && m5.get(anyMinor.k).major === true, 'major set by hand');
  // a road reshaped by hand keeps its shape when the meander changes, and the others reshape
  const handRoad = pl.edges.find((e) => !e.major && e.pts.length > 10), bent = handRoad.pts.map(([x, y], i) => [x + (i === 10 ? 25 : 0), y]);
  const doc6 = Object.assign({}, doc, { roads: [{ id: handRoad.id, net: true, hand: true, pts: bent }] });
  const r6 = C.plan(doc6, places, Object.assign({}, P, { meander: 2.5 }));
  const h6 = r6.edges.find((e) => e.id === handRoad.id), other = r6.edges.find((e) => e.id !== handRoad.id && !e.hand);
  check(h6 && h6.hand && JSON.stringify(h6.pts) === JSON.stringify(bent), 'a road reshaped by hand keeps its shape');
  check(other && JSON.stringify(other.pts) !== JSON.stringify(pl.edges.find((e) => e.id === other.id)?.pts), 'the other roads reshape');

  // the ground: woods in wide patches; roads should run through less of them than when blind to them (short roads
  // on a dense map cannot get round a patch, so the gain is small there)
  const docW = makeDoc(A.lat, A.lon, A.r), noise = (q, r) => Math.sin(q * 0.31) + Math.sin(r * 0.27) + Math.sin((q + r) * 0.19);
  const R = Math.ceil(SIZE / docW.hexSize) + 4;
  for (let q = -R; q <= R; q++) for (let r = -R; r <= R; r++) if (noise(q, r) > 0.9) docW.hexes[q + ',' + r] = { t: 'forest' };
  const inWood = (plan, d) => {
    let inside = 0, total = 0;
    for (const e of plan.edges) for (let i = 1; i < e.pts.length; i++) {
      const [x0, y0] = e.pts[i - 1], [x1, y1] = e.pts[i], L = Math.hypot(x1 - x0, y1 - y0);
      for (let s = 0.5; s < 4; s++) { const [q, r] = MM.Hex.fromPixel(x0 + ((x1 - x0) * s) / 4, y0 + ((y1 - y0) * s) / 4, d); total += L / 4; if (d.hexes[q + ',' + r]) inside += L / 4; }
    }
    return inside / total;
  };
  const blind = inWood(pl, docW), aware = inWood(C.plan(docW, places, P), docW);
  check(aware < blind * 0.95, `roads skirt woods: ${(100 * aware).toFixed(1)}% of road in woods, ${(100 * blind).toFixed(1)}% when blind to them`);

}

/* ---------- the map file ---------- */
{
  console.log('\nThe map file (an A3 campaign map, 100 km across, round Zamość)');
  const doc = C.setup(MM.newDoc(), { lat: 50.7231, lon: 23.252, widthKm: 100 });
  const P = doc.network.params, places = loadPlaces(doc, P);
  check(C.isCampaign(doc) && doc.style.gridMode === 'none' && Math.abs(C.terrainM(doc) - 1000) < 1e-6 && doc.geo.mpu === 100000 / doc.width,
    `set up: kind, hidden grid, 1000 m terrain (hex size ${doc.hexSize.toFixed(2)}), ${doc.geo.mpu.toFixed(1)} m a map unit`);
  doc.roads.push({ id: 'own', pts: [[10, 10], [50, 50]], cls: 'track', w: 0.55 });
  const pl = C.plan(doc, places, P, doc.network.edits);
  C.regenerate(doc, places);
  const net = doc.network, roads = new Map(doc.roads.filter((r) => r.net).map((r) => [r.id, r])), nodes = new Map(net.nodes.map((n) => [n.id, n]));
  check(net.nodes.length === pl.nodes.length && net.edges.length === pl.edges.length && roads.size === pl.edges.length,
    `regenerate: ${net.nodes.length} points, ${net.edges.length} roads, one doc road each`);
  check(doc.roads.some((r) => r.id === 'own'), 'a road that is not the network\'s is left alone');
  check(net.edges.every((e) => { const r = roads.get(e.id), A = nodes.get(e.a), B = nodes.get(e.b), p = r.pts, q = p[p.length - 1];
    return r.cls === (e.major ? 'main' : 'road') && Math.hypot(p[0][0] - A.x, p[0][1] - A.y) < 0.11 && Math.hypot(q[0] - B.x, q[1] - B.y) < 0.11; }),
  'every road ends on its two points, with the class of its edge');
  // the thinned roads stay within 0.15 mm (+ rounding) of the generated line
  const segD = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0; return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t); };
  let worst = 0, before = 0, after = 0;
  for (const e of pl.edges) {
    const r = roads.get(e.id).pts;
    before += e.pts.length; after += r.length;
    for (const p of e.pts) { let d = Infinity; for (let i = 1; i < r.length; i++) d = Math.min(d, segD(p, r[i - 1], r[i])); worst = Math.max(worst, d); }
  }
  check(worst <= 0.15 * MM.PXMM + 0.08, `roads thinned from ${(before / pl.edges.length).toFixed(0)} to ${(after / pl.edges.length).toFixed(1)} points on average, at most ${(worst / MM.PXMM).toFixed(3)} mm off the generated line`);
  const json = JSON.stringify(doc);
  console.log(`  file size ${(json.length / 1024).toFixed(0)} KB (network ${(JSON.stringify(net).length / 1024).toFixed(0)} KB, roads ${(JSON.stringify(doc.roads).length / 1024).toFixed(0)} KB)`);
  const back = C.normalize(JSON.parse(json));
  check(JSON.stringify(back) === json, 'saved and loaded unchanged');
  const partial = C.normalize({ kind: 'campaign', style: {}, network: { params: { spacing: 9 }, nodes: [{ id: 1, x: 1, y: 2 }, { id: 2 }], edges: [{ id: 'c1-3', a: 1, b: 3 }] } });
  check(partial.network.params.spacing === 9 && partial.network.params.keys === C.PARAMS.keys && partial.network.nodes.length === 1 && !partial.network.edges.length
    && Array.isArray(partial.network.edits.removed) && partial.network.show === 'none' && partial.style.gridMode === 'none', 'a partial network is filled in and cleaned up on loading');
  const old = C.normalize({ kind: 'campaign', style: {}, network: { params: { spacing: 14, kmStep: 6 }, show: 'steps', edits: { steps: { '1-2': 3 } }, nodes: [{ id: 1, x: 0, y: 0 }, { id: 2, x: 9, y: 9 }], edges: [{ id: 'c1-2', a: 1, b: 2, km: 9, steps: 2 }] } });
  check(!('kmStep' in old.network.params) && !('steps' in old.network.edits) && !('steps' in old.network.edges[0]) && old.network.show === 'km' && old.network.params.spacing === 14 && old.network.params.give === 3,
    'a map made with steps loads without them (badges show km), keeping its spacing');
  const hexMap = C.normalize({ kind: 'hex', network: net, style: {} });
  check(!('kind' in hexMap) && !('network' in hexMap), 'a hex map loses any network on loading');

  // Extend map: one hex to the right and two down
  const moved = net.nodes.find((n) => n.key);
  net.edits.moved[moved.id] = [moved.x + 30, moved.y];
  const s0 = JSON.parse(JSON.stringify(doc)), q = 1, r = 2, [hx0, hy0] = MM.Hex.center(0, 0, doc), [hx1, hy1] = MM.Hex.center(q, r, doc);
  const sh = { q, r, x: hx1 - hx0, y: hy1 - hy0 };
  MM.shiftContent(doc, sh);
  const n0 = s0.network.nodes[5], n1 = doc.network.nodes[5], e1 = doc.network.edges.find((e) => e.a === n1.id || e.b === n1.id), r1 = doc.roads.find((x) => x.id === e1.id);
  const end = e1.a === n1.id ? r1.pts[0] : r1.pts[r1.pts.length - 1];
  check(Math.abs(n1.x - n0.x - sh.x) < 1e-9 && Math.abs(n1.y - n0.y - sh.y) < 1e-9 && Math.hypot(end[0] - n1.x, end[1] - n1.y) < 0.11
    && Math.abs(net.edits.moved[moved.id][0] - (s0.network.edits.moved[moved.id][0] + sh.x)) < 1e-9 && n1.lat === n0.lat,
  `Extend map moves the points, their roads and points moved by hand together (by ${sh.x.toFixed(1)}, ${sh.y.toFixed(1)})`);

  // generate again after Extend map, over a road reshaped and widened by hand and a road made a chaussée by hand
  const docB = C.normalize(JSON.parse(json));
  const hr = docB.roads.find((x) => x.net && x.pts.length >= 4 && x.cls === 'road');
  hr.pts[1] = [hr.pts[1][0] + 20, hr.pts[1][1] - 10]; hr.hand = true; hr.w = 1.3;
  const wide = docB.roads.find((x) => x.net && x !== hr && x.cls === 'road');
  wide.w = 1.25;
  const bent = JSON.stringify(hr.pts), otherBefore = JSON.stringify(docB.roads.find((x) => x.net && x !== hr && x !== wide).pts);
  docB.network.params.meander = 2.5;
  docB.network.edits.major[wide.id.slice(1)] = true;
  C.regenerate(docB, places);
  const hr2 = docB.roads.find((x) => x.id === hr.id), wide2 = docB.roads.find((x) => x.id === wide.id);
  check(hr2 && hr2.hand && JSON.stringify(hr2.pts) === bent && hr2.w === 1.3, 'a road reshaped by hand keeps its line and width when generated again');
  check(wide2.cls === 'main' && wide2.w === 1.7, 'a road made a chaussée by hand gets the chaussée width');
  check(JSON.stringify(docB.roads.find((x) => x.net && x.id !== hr.id && x.id !== wide.id).pts) !== otherBefore, 'the other roads take the new meander');
}

/* ---------- the look ---------- */
{
  console.log('\nThe look (the same A3 map)');
  const doc = C.setup(MM.newDoc(), { lat: 50.7231, lon: 23.252, widthKm: 100 });
  const places = loadPlaces(doc, doc.network.params);
  C.regenerate(doc, places);
  doc.rivers.push({ id: 'r', pts: [[0, 700], [2000, 650]], size: 0.3 });
  const mmOf = (d, key) => (C.renderDoc(d).style[key] * d.hexSize) / MM.PXMM;
  check(Math.abs(mmOf(doc, 'roadWidth') - 1.1) < 0.01 && Math.abs(mmOf(doc, 'hillSlope') - 1.6) < 0.02 && Math.abs(mmOf(doc, 'roadClearance') - 0.5) < 0.01,
    `marks in mm: road ${mmOf(doc, 'roadWidth').toFixed(2)}, slope band ${mmOf(doc, 'hillSlope').toFixed(2)}, verge ${mmOf(doc, 'roadClearance').toFixed(2)}`);
  const r = C.renderDoc(doc);
  check(r.style.forestSmooth === doc.style.forestSmooth && r.style.hillWobble === doc.style.hillWobble && C.renderDoc(r) === r && doc.style.roadWidth === C.STYLE.roadWidth,
    'shape sizes stay in hexes, converting twice does nothing, and the saved style is untouched');
  const hexMap = MM.newDoc();
  check(C.renderDoc(hexMap) === hexMap && C.markScale(hexMap) === hexMap.hexSize, 'a hex map is drawn as it is');
  const road0 = mmOf(doc, 'roadWidth'), river0 = (doc.rivers[0].size * doc.hexSize * SQ3) / MM.PXMM;
  C.setTerrain(doc, 500);
  const river1 = (doc.rivers[0].size * doc.hexSize * SQ3) / MM.PXMM;
  check(Math.abs(C.terrainM(doc) - 500) < 1e-9 && Math.abs(mmOf(doc, 'roadWidth') - road0) < 1e-9 && Math.abs(river1 - river0) < 1e-9,
    `finer terrain (500 m) keeps roads at ${road0.toFixed(2)} mm and the river at ${river0.toFixed(2)} mm`);
  C.setTerrain(doc, 1000);

  // names, with a stand-in for the canvas's text measure: 0.55 of the letter size a letter
  const measure = (text, font, spacing) => text.length * (parseFloat(font.split(' ')[1]) * 0.55 + spacing);
  const roads = doc.roads.filter((x) => x.net).map((x) => x.pts);
  const t0 = performance.now(), names = C.placeNames(doc, roads, measure), ms = performance.now() - t0;
  const onSheet = doc.network.nodes.filter((n) => C.onSheet(doc, n));
  const box = (l) => { const w = measure(l.text, l.font, l.spacing), h = l.size * 0.8; return { x0: l.x, x1: l.x + w, y0: l.y - h / 2, y1: l.y + h / 2 }; };
  const B = names.map(box);
  let overlaps = 0, offSheet = 0, onDot = 0;
  B.forEach((a, i) => {
    for (let j = i + 1; j < B.length; j++) { const b = B[j]; if (Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0) && Math.min(a.y1, b.y1) > Math.max(a.y0, b.y0)) overlaps++; }
    if (a.x0 < 0 || a.y0 < 0 || a.x1 > doc.width || a.y1 > doc.height) offSheet++;
    for (const n of onSheet) if (n.x > a.x0 && n.x < a.x1 && n.y > a.y0 && n.y < a.y1) onDot++;
  });
  check(names.length === onSheet.length && names.every((l, i) => i === 0 || !l.n.key || names[i - 1].n.key), `a name for each of the ${onSheet.length} points on the sheet, key towns first (${ms.toFixed(0)} ms)`);
  check(overlaps <= 2 && offSheet === 0 && onDot === 0, `names: ${overlaps} overlapping pairs, ${offSheet} off the sheet, ${onDot} over a dot`);
  check(names.filter((l) => l.n.key).every((l) => l.text === l.n.name.toUpperCase()), 'key towns in capitals');
  const moved = doc.network.nodes.find((n) => C.onSheet(doc, n) && !n.key);
  moved.labelDx = -40; moved.labelDy = 25;
  const m = C.placeNames(doc, roads, measure).find((l) => l.n === moved);
  check(Math.abs(m.x - (moved.x - 40)) < 1e-9 && Math.abs(m.y - (moved.y + 25)) < 1e-9, 'a name moved by hand stays where it was put');
}

/* ---------- editing by hand ---------- */
{
  console.log('\nEditing by hand (the A3 map round Zamość; each edit, then the network generated again)');
  const doc = C.setup(MM.newDoc(), { lat: 50.7231, lon: 23.252, widthKm: 100 }), places = loadPlaces(doc, doc.network.params);
  C.regenerate(doc, places);
  const net = () => doc.network, node = (id) => C.nodeById(doc, id), road = (id) => C.roadById(doc, id);
  const inner = (n) => C.onSheet(doc, n) && n.x > 300 && n.x < doc.width - 300 && n.y > 300 && n.y < doc.height - 300;
  const deg = (id) => C.edgesAt(doc, id).length;
  const connected2 = () => { const adj = new Map(net().nodes.map((n) => [n.id, []])); for (const e of net().edges) { adj.get(e.a).push(e.b); adj.get(e.b).push(e.a); } const s0 = net().nodes[0].id, seen = new Set([s0]), todo = [s0]; while (todo.length) for (const v of adj.get(todo.pop())) if (!seen.has(v)) { seen.add(v); todo.push(v); } return seen.size === net().nodes.length; };

  // a point moved, renamed, its name moved
  const p = net().nodes.find((n) => inner(n) && !n.key && deg(n.id) >= 3);
  C.movePoint(doc, p.id, p.x + 30, p.y - 20);
  const ends = C.edgesAt(doc, p.id).every((e) => { const r = road(e.id), q = e.a === p.id ? r.pts[0] : r.pts[r.pts.length - 1]; return q[0] === p.x && q[1] === p.y; });
  C.rename(doc, p.id, 'Nowe Miasto');
  C.placeName(doc, p.id, [-60, 12]);
  check(ends && net().made === C.madeKey(net().params, net().edits), 'moving a point takes its road ends along, at once');
  C.regenerate(doc, places);
  const p2 = node(p.id);
  check(p2 && p2.x === Math.round((p.x) * 10) / 10 && p2.name === 'Nowe Miasto' && p2.labelDx === -60 && p2.labelDy === 12
    && C.edgesAt(doc, p.id).every((e) => { const r = road(e.id), q = e.a === p.id ? r.pts[0] : r.pts[r.pts.length - 1]; return Math.hypot(q[0] - p2.x, q[1] - p2.y) < 0.11; }),
  'generated again: the point stays moved and renamed, its name where it was put, its roads ending on it');

  // class
  const e1 = net().edges.find((e) => !e.major);
  C.setMajor(doc, e1.id, true);
  check(road(e1.id).cls === 'main', 'a road made a chaussée, at once');
  C.regenerate(doc, places);
  check(C.edgeById(doc, e1.id).major && road(e1.id).cls === 'main', 'generated again: still a chaussée');

  // a road reshaped, then handed back
  const e2 = net().edges.find((e) => road(e.id).pts.length >= 4 && e.id !== e1.id);
  road(e2.id).pts[1] = [road(e2.id).pts[1][0] + 15, road(e2.id).pts[1][1] + 15];
  C.reshaped(doc, e2.id);
  const bent = JSON.stringify(road(e2.id).pts);
  C.regenerate(doc, places);
  check(road(e2.id) && road(e2.id).hand && JSON.stringify(road(e2.id).pts) === bent, 'a reshaped road keeps its line when generated again');
  C.resetShape(doc, e2.id); C.regenerate(doc, places);
  check(road(e2.id) && !road(e2.id).hand && JSON.stringify(road(e2.id).pts) !== bent, 'Reset shape hands it back to the generator');

  // a point removed; a village pinned; a key town set
  const gone = net().nodes.find((n) => inner(n) && !n.key && n.id !== p.id);
  C.removePoint(doc, gone.id); C.regenerate(doc, places);
  check(!node(gone.id) && connected2(), `a point removed (${gone.name}) stays out and the web stays whole`);
  const have = new Set(net().nodes.map((n) => n.id));
  const v = C.candidates(places, doc, net().params, net().edits).find((q) => q.inMap && !have.has(q.id) && q.id !== gone.id && q.x > 300 && q.x < doc.width - 300 && q.y > 300 && q.y < doc.height - 300);
  C.pin(doc, v.id); C.regenerate(doc, places);
  check(node(v.id) && node(v.id).pinned && deg(v.id) >= 2, `a settlement pinned (${v.name}) is a point with roads`);
  C.setKey(doc, v.id, true); C.regenerate(doc, places);
  check(node(v.id).key, 'and made a key town');

  // towns set by hand never push out a bigger one: a village next to Zamość made a key town, another made a point
  {
    const d2 = C.setup(MM.newDoc(), { lat: 50.7231, lon: 23.252, widthKm: 100 }), pl2 = loadPlaces(d2, d2.network.params);
    const zam = C.candidates(pl2, d2, d2.network.params, {}).find((q) => q.name === 'Zamość');
    const close = C.candidates(pl2, d2, d2.network.params, {}).filter((q) => q.id !== zam.id && q.score <= C.REAL && Math.hypot(q.x - zam.x, q.y - zam.y) * d2.geo.mpu / 1000 < 9).slice(0, 2);
    d2.network.edits.key[close[0].id] = true; d2.network.edits.pinned.push(close[1].id);
    const r = C.plan(d2, pl2, d2.network.params, d2.network.edits, { shapes: false }), z = r.nodes.find((q) => q.id === zam.id);
    const short = r.edges.filter((e) => e.band === 'short' && (e.a === zam.id || e.b === zam.id)).length;
    check(z && z.key && r.nodes.some((q) => q.id === close[0].id && q.key) && r.nodes.some((q) => q.id === close[1].id),
      `Zamość stays a key town beside ${close[0].name} (key town by hand) and ${close[1].name} (a point by hand); ${short} short road(s) flagged`);
  }

  // roads: removed, drawn, reconnected
  const cut = net().edges.find((e) => !C.splits(doc, e.id) && deg(e.a) >= 3 && deg(e.b) >= 3);
  C.removeRoad(doc, cut.id); C.regenerate(doc, places);
  check(!C.edgeById(doc, cut.id) && connected2(), 'a road taken away stays away');
  // a point left with one road: taking that road away splits the web
  const lone = net().nodes.find((n) => inner(n)), [l1, ...rest] = C.edgesAt(doc, lone.id);
  const saved = JSON.parse(JSON.stringify(net().edges));
  net().edges = net().edges.filter((e) => !rest.includes(e));
  check(C.splits(doc, l1.id) && !C.splits(doc, net().edges.find((e) => e !== l1 && !C.edgesAt(doc, lone.id).includes(e) && deg(e.a) >= 4 && deg(e.b) >= 4).id), 'a road that is the only way to a point splits the web; a road in the mesh does not');
  net().edges = saved;
  const inMap = net().nodes.filter(inner);
  let pair = null;
  for (const a of inMap) for (const b of inMap) { if (+a.id >= +b.id || C.edgeById(doc, 'c' + C.linkKey(a.id, b.id))) continue; const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < 600 && (!pair || d < pair.d)) pair = { a, b, d }; }
  const mid = [(pair.a.x + pair.b.x) / 2 + 20, (pair.a.y + pair.b.y) / 2];
  const nid = C.addRoad(doc, pair.b.id, pair.a.id, [[pair.b.x, pair.b.y], mid, [pair.a.x, pair.a.y]]);
  C.regenerate(doc, places);
  const nr = road(nid);
  check(C.edgeById(doc, nid) && nr.hand && nr.pts.length === 3 && Math.abs(nr.pts[1][0] - mid[0]) < 0.11 && nr.pts[0][0] === C.nodeById(doc, C.edgeById(doc, nid).a).x,
    `a road drawn by hand (${pair.a.name}–${pair.b.name}) is built along its line, from its lower-id end`);
  const e3 = net().edges.find((e) => e.id !== nid && deg(e.a) >= 3 && deg(e.b) >= 3 && !C.splits(doc, e.id));
  const other = e3.b, target = net().nodes.find((n) => n.id !== e3.a && n.id !== e3.b && !C.edgeById(doc, 'c' + C.linkKey(n.id, e3.a)) && Math.hypot(n.x - node(other).x, n.y - node(other).y) < 600);
  const rid = C.reconnect(doc, e3.id, other, target.id);
  C.regenerate(doc, places);
  check(rid && !C.edgeById(doc, e3.id) && C.edgeById(doc, rid), `a road's end moved onto another point (${node(other).name} → ${target.name}) makes that road instead`);
}

/* ---------- editing the graph (graph view): local edits, then the lines ---------- */
{
  console.log('\nEditing the graph (local: nothing generated again)');
  const doc = C.setup(MM.newDoc(), { lat: 50.7231, lon: 23.252, widthKm: 100 }), places = loadPlaces(doc, doc.network.params), net = () => doc.network;
  C.applyNetwork(doc, C.plan(doc, places, net().params, net().edits, { shapes: false }));
  for (const r of doc.roads) if (r.net) r.unshaped = true;
  net().unshaped = true;
  const shaped = C.shapeNetwork(doc), topo = () => JSON.stringify([net().nodes.map((n) => n.id).sort(), net().edges.map((e) => e.id).sort()]);
  check(shaped === net().edges.length && !net().unshaped && doc.roads.filter((r) => r.net).every((r) => r.pts.length > 2 && !r.unshaped), `the straight network gets its lines (${shaped} roads), with no town or road changed`);
  const t0 = topo(), lines0 = JSON.stringify(doc.roads.filter((r) => r.net).map((r) => r.pts));
  const inner = net().nodes.filter((n) => C.onSheet(doc, n) && n.x > 300 && n.x < doc.width - 300 && n.y > 300 && n.y < doc.height - 300);
  const m = inner[0], before = C.edgesAt(doc, m.id).map((e) => e.id), others = doc.roads.filter((r) => r.net && !before.includes(r.id)).map((r) => JSON.stringify(r.pts));
  C.graphMove(doc, m.id, m.x + 25, m.y);
  check(topo() === t0 && C.edgesAt(doc, m.id).every((e) => C.roadById(doc, e.id).unshaped) && net().edits.moved[m.id], 'moving a town changes nothing else, and marks only its roads');
  C.shapeNetwork(doc);
  const othersAfter = doc.roads.filter((r) => r.net && !before.includes(r.id)).map((r) => JSON.stringify(r.pts));
  check(JSON.stringify(othersAfter) === JSON.stringify(others) && C.edgesAt(doc, m.id).every((e) => { const r = C.roadById(doc, e.id), q = e.a === m.id ? r.pts[0] : r.pts[r.pts.length - 1]; return Math.hypot(q[0] - m.x, q[1] - m.y) < 0.11; }),
    'only that town\'s roads are drawn again, ending on it');
  // join two towns, take a road away, take a town off, add a settlement
  let pair = null;
  for (const a of inner) for (const b of inner) { if (+a.id >= +b.id || C.edgeById(doc, 'c' + C.linkKey(a.id, b.id))) continue; const d = Math.hypot(a.x - b.x, a.y - b.y); if (!pair || d < pair.d) pair = { a, b, d }; }
  const nid = C.graphConnect(doc, pair.a.id, pair.b.id);
  check(nid && C.edgeById(doc, nid) && C.roadById(doc, nid).unshaped && net().edits.links[nid.slice(1)] === 'add' && net().edges.length === JSON.parse(t0)[1].length + 1, `joining ${pair.a.name} and ${pair.b.name} adds that one road`);
  check(C.graphConnect(doc, pair.a.id, pair.b.id) === null, 'joining them again does nothing');
  const cut = net().edges.find((e) => e.id !== nid);
  C.graphDisconnect(doc, cut.id);
  check(!C.edgeById(doc, cut.id) && !C.roadById(doc, cut.id) && net().edits.links[cut.id.slice(1)] === 'remove', 'a road taken away goes, and stays away');
  const off = inner.find((n) => n.id !== m.id && n.id !== pair.a.id && n.id !== pair.b.id), nTowns = net().nodes.length;
  const offRoads = C.edgesAt(doc, off.id).map((e) => e.id);
  C.graphRemoveTown(doc, off.id);
  check(!C.nodeById(doc, off.id) && net().nodes.length === nTowns - 1 && offRoads.every((id) => !C.edgeById(doc, id) && !C.roadById(doc, id)) && net().edits.removed.includes(off.id), `a town taken off (${off.name}) goes with its roads, and nothing else`);
  const back = places.find((p) => p.id === off.id), added = C.graphAddTown(doc, back);
  check(added && C.nodeById(doc, off.id) && !net().edits.removed.includes(off.id) && net().edits.pinned.includes(off.id) && C.edgesAt(doc, off.id).length === 0, 'added back: a town again, kept, with no roads until joined');
  C.shapeNetwork(doc);
  check(C.roadById(doc, nid).pts.length > 2 && !net().unshaped && net().made === C.madeKey(net().params, net().edits), 'the new road gets its line; the network counts as made with these edits');
  // settings that make the network again keep the graph edits
  const pl = C.plan(doc, places, net().params, net().edits, { shapes: false }), ids = new Set(pl.edges.map((e) => e.id)), nodes = new Set(pl.nodes.map((n) => n.id));
  check(ids.has(nid) && !ids.has(cut.id) && nodes.has(off.id) && pl.nodes.find((n) => n.id === m.id).x === net().edits.moved[m.id][0], 'made again from the settings, the graph edits stay');
}

/* ---------- the World tab's rules on a campaign map ---------- */
{
  console.log('\nThe rules on a campaign map');
  const I = MM.Import, d = MM.newDoc();
  const lc = { hexes: { '0,0': [40, 40, 100], '1,0': [10, 10, 100], '2,0': [80, 80, 100] } };
  const camp = I.terrainPlan(d, lc, 'all', { fields: false }).result, hex = I.terrainPlan(d, lc, 'all').result;
  check(camp['0,0'] === null && camp['1,0'] === 'forest' && camp['2,0'] === 'water' && hex['0,0'] === 'field', 'cropland stays clear on a campaign map, and is a field on a battle map');
  const hd = { hexes: {} };
  for (let i = 0; i <= 9; i++) hd.hexes[i + ',0'] = [i * 10, i * 10, i * 10];
  check(I.autoStep(hd) === 25 && I.autoStep(hd, 4) === 20, `the automatic step keeps a battle map within 3 levels (${I.autoStep(hd)} m) and a campaign map within 4 (${I.autoStep(hd, 4)} m)`);
  const doc = C.setup(MM.newDoc(), { lat: 50, lon: 4, widthKm: 100 });
  doc.network.nodes = [{ id: 1, x: 5, y: 5 }]; doc.network.edges = [{ id: 'c1-2', a: 1, b: 2 }]; doc.network.made = 'x';
  doc.roads.push({ id: 'c1-2', net: true, pts: [[0, 0], [1, 1]] }, { id: 'own', pts: [[0, 0], [1, 1]] });
  doc.network.edits.removed.push(7);
  C.dropNetwork(doc);
  check(!doc.network.nodes.length && !doc.network.edges.length && !doc.network.made && doc.roads.length === 1 && doc.network.edits.removed[0] === 7,
    'moving the ground drops the points and roads, and keeps the settings, edits and other roads');
}

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
