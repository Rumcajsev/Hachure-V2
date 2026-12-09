/* Real-world data -> the map, in stages. No DOM, so Node can use it too (load it after hex.js and geo.js).

   Land cover goes through a middle layer that is saved with the map:
     1. raw: the WorldCover class grid (MM.Coverage.landCover), view-only, not saved;
     2. land cover by hex (doc.landCover): each hex's main type, still in real-world terms (an ESA class code),
        and the share of each class in it. Reading the raw grid into hexes is where the thresholds and the
        neighbour cleanup happen;
     3. rules that turn the middle layer into things on the map. For now one: terrain (forest / field / water /
        marsh / clear). Other rules can read the same middle layer later without fetching anything.

   doc.landCover = {
     source, read: 'YYYY-MM-DD',
     at: { q, r, lat, lon }, mph, orient,   // where the hex grid lay on the ground when it was read (see stale())
     hexes: { 'q,r': [main, code, pct, code, pct, ...] },  // main type, then each class present, largest first
   }
   Extend map moves the keys and at.q / at.r along with the painted hexes (MM.shiftContent). */
(function () {
  const MM = window.MM;
  const Hex = MM.Hex, Geo = MM.Geo;

  // ESA WorldCover classes, each with a slot in the per-hex counts
  const CODES = [10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100], K = CODES.length;
  const SLOT = new Int8Array(256).fill(-1);
  CODES.forEach((c, i) => (SLOT[c] = i));

  /* The main type of a hex. Water, wetland and woodland are features: checked in this order, the first whose share
     reaches its threshold wins. Otherwise the hex is open ground, and its main type is the open class with the
     largest share. Neighbours shift the shares: a type that 4 or more neighbours have counts NEIGHBOUR more
     (fills gaps), one that no neighbour has counts NEIGHBOUR less (drops lone hexes). */
  const FEATURES = [
    { main: 80, codes: [80], need: 0.5 },     // permanent water
    { main: 90, codes: [90, 95], need: 0.4 }, // herbaceous wetland, mangroves
    { main: 10, codes: [10], need: 0.5 },     // tree cover
  ];
  const OPEN = [40, 30, 50, 20, 60, 70, 100]; // cropland, grassland, built-up, shrubland, bare, snow, moss
  const NEIGHBOUR = 0.15;

  /* Long loops hand the page back every ~25 ms and stop when cancelled. */
  function breather(signal) {
    let last = Date.now();
    return async () => {
      if (Date.now() - last < 25) return;
      await new Promise((r) => setTimeout(r, 0));
      if (signal && signal.aborted) throw new DOMException('aborted', 'AbortError');
      last = Date.now();
    };
  }

  /* Read the raw class grid into hexes: every hex whose centre lies on the map or within one hex radius of it.
     Each sample goes to the hex its centre falls in. Returns { hexes: {'q,r': [main, code, pct, ...]}, counts:
     {main: number of hexes} }. opt: { signal }. Memory: one 4-byte count per hex per class while it works. */
  async function readCover(doc, grid, opt = {}) {
    const rest = breather(opt.signal), list = Hex.cover(doc, 0.5), n = list.length;
    // hex (q, r) -> its number, through a dense box of the grid
    let q0 = Infinity, q1 = -Infinity, r0 = Infinity, r1 = -Infinity;
    for (const [q, r] of list) { q0 = Math.min(q0, q); q1 = Math.max(q1, q); r0 = Math.min(r0, r); r1 = Math.max(r1, r); }
    const bw = q1 - q0 + 1, box = new Int32Array(bw * (r1 - r0 + 1)).fill(-1);
    list.forEach(([q, r], i) => (box[(r - r0) * bw + q - q0] = i));
    const num = (q, r) => (q < q0 || q > q1 || r < r0 || r > r1 ? -1 : box[(r - r0) * bw + q - q0]);

    const count = new Uint32Array(n * K), total = new Uint32Array(n), { w, h, data, step } = grid;
    for (let j = 0, i = 0; j < h; j++) {
      const y = grid.y0 + (j + 0.5) * step;
      for (let c = 0; c < w; c++, i++) {
        const s = SLOT[data[i]];
        if (s < 0) continue; // no data
        const [q, r] = Hex.fromPixel(grid.x0 + (c + 0.5) * step, y, doc), k = num(q, r);
        if (k < 0) continue;
        count[k * K + s]++; total[k]++;
      }
      await rest();
    }
    const share = (k, code) => count[k * K + SLOT[code]] / total[k];

    // main type with neighbour adjustments adj(code) -> extra share
    const decide = (k, adj) => {
      for (const F of FEATURES) {
        let s = 0;
        for (const c of F.codes) s += share(k, c);
        if (s + adj(F.main) >= F.need) return F.main;
      }
      let best = 0, bs = -Infinity;
      for (const c of OPEN) { const s = share(k, c); if (s > 0 && s + adj(c) > bs) { bs = s + adj(c); best = c; } }
      if (best) return best;
      // no open ground at all, and no feature reached its threshold: the biggest feature
      for (const F of FEATURES) { let s = 0; for (const c of F.codes) s += share(k, c); if (s > bs) { bs = s; best = F.main; } }
      return best;
    };
    const raw = new Uint8Array(n), none = () => 0;
    for (let k = 0; k < n; k++) if (total[k]) raw[k] = decide(k, none);
    await rest();
    // one cleanup pass, read from the first answers so the order does not matter
    const out = {}, counts = {};
    for (let k = 0; k < n; k++) {
      if (!total[k]) continue;
      const [q, r] = list[k], tally = new Map();
      let known = 0;
      for (const [a, b] of Hex.neighbors(q, r)) {
        const m = num(a, b), t = m < 0 ? 0 : raw[m];
        if (!t) continue;
        known++; tally.set(t, (tally.get(t) || 0) + 1);
      }
      const adj = (code) => { const t = tally.get(code) || 0; return t >= 4 ? NEIGHBOUR : t === 0 && known >= 3 ? -NEIGHBOUR : 0; };
      const main = decide(k, adj), rec = [main], cls = [];
      for (const c of CODES) { const p = Math.round(share(k, c) * 100); if (p >= 1) cls.push([c, p]); }
      cls.sort((a, b) => b[1] - a[1]);
      for (const [c, p] of cls) rec.push(c, p);
      out[Hex.key(q, r)] = rec;
      counts[main] = (counts[main] || 0) + 1;
    }
    return { hexes: out, counts };
  }

  // the middle layer as saved with the map
  function coverRecord(doc, read) {
    const [lat, lon] = Geo.toLatLon(doc.geo, ...Hex.center(0, 0, doc));
    return {
      source: 'ESA WorldCover 2021 v200', read: new Date().toISOString().slice(0, 10),
      at: { q: 0, r: 0, lat: +lat.toFixed(7), lon: +lon.toFixed(7) }, mph: +Geo.metresPerHex(doc).toFixed(2), orient: doc.orient,
      hexes: read.hexes,
    };
  }
  /* Why the saved land cover no longer fits the map, or '' when it does: the location, the scale or the hex grid
     changed after it was read (a sub-metre drift is fine). */
  function stale(doc, lc = doc.landCover) {
    if (!lc) return '';
    if (!Geo.valid(doc.geo)) return 'The map has no location.';
    if (lc.orient !== doc.orient) return 'The hex grid was turned since it was read.';
    const mph = Geo.metresPerHex(doc);
    if (Math.abs(mph - lc.mph) > lc.mph * 0.005) return `It was read at ${Math.round(lc.mph)} m per hex; the map is now ${Math.round(mph)} m.`;
    const [lat, lon] = Geo.toLatLon(doc.geo, ...Hex.center(lc.at.q, lc.at.r, doc)), [my, mx] = Geo.mPerDeg(lat);
    if (Math.hypot((lat - lc.at.lat) * my, (lon - lc.at.lon) * mx) > mph * 0.02) return 'The map was moved on the ground, or the hex grid shifted, since it was read.';
    return '';
  }
  const countMains = (lc) => { const c = {}; for (const k in lc.hexes) { const m = lc.hexes[k][0]; c[m] = (c[m] || 0) + 1; } return c; };

  /* ---------- rule: terrain ---------- */
  // main type -> painted terrain; everything else is clear (no terrain). Elevation is never touched.
  const TERRAIN = { 10: 'forest', 40: 'field', 80: 'water', 90: 'marsh', 95: 'marsh' };
  const terrainOf = (main) => TERRAIN[main] || null;
  /* What the terrain rule would do. only: 'all' (every hex the land cover covers) or 'empty' (only hexes with no
     terrain yet; a hex painted clear by hand counts as empty). Returns { result: {'q,r': terrain|null} for every
     hex it applies to, changes: [['q,r', terrain|null]], counts: {terrain|'clear': hexes} }. */
  function terrainPlan(doc, lc, only = 'all') {
    const result = {}, changes = [], counts = {};
    for (const key in lc.hexes) {
      const cur = (doc.hexes[key] && doc.hexes[key].t) || null;
      if (only === 'empty' && cur) continue;
      const t = terrainOf(lc.hexes[key][0]);
      result[key] = t;
      counts[t || 'clear'] = (counts[t || 'clear'] || 0) + 1;
      if (t !== cur) changes.push([key, t]);
    }
    return { result, changes, counts };
  }
  function applyTerrain(doc, changes) {
    for (const [key, t] of changes) {
      const h = doc.hexes[key] || {};
      if (t) h.t = t; else delete h.t;
      if (!h.e) delete h.e;
      if (h.e || h.t) doc.hexes[key] = h; else delete doc.hexes[key];
    }
  }

  MM.Import = { CODES, FEATURES, OPEN, NEIGHBOUR, TERRAIN, readCover, coverRecord, stale, countMains, terrainOf, terrainPlan, applyTerrain };
})();
