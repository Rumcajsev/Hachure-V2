/* Real-world data -> the map, in stages. No DOM, so Node can use it too (load it after hex.js and geo.js).

   Land cover and elevation each go through a middle layer that is saved with the map (doc.landCover, doc.heights).
   Land cover:
     1. raw: the WorldCover class grid (MM.Coverage.landCover), view-only, not saved;
     2. land cover by hex (doc.landCover): each hex's main type, still in real-world terms (an ESA class code),
        and the share of each class in it. Reading the raw grid into hexes is where the thresholds and the
        neighbour cleanup happen;
     3. rules that turn the middle layer into things on the map. For now one: terrain (forest / field / water /
        marsh / clear). Other rules can read the same middle layer later without fetching anything.

   doc.landCover = {
     source, read: 'YYYY-MM-DD',
     at: { q, r, lat, lon }, mph, orient,   // where the hex grid lay on the ground when it was read (see stale())
     area: [x0, y0, x1, y1],                // the map area it was read for, in map units (see grown())
     hexes: { 'q,r': [main, code, pct, code, pct, ...] },  // main type, then each class present, largest first
     land: { 'q,r': code },                 // hexes with water in them: the main type of their land alone (the
   }                                        // water left out), drawn on a water hex's land side (see landMain)
   Elevation:
     1. raw: the Terrarium height grid (MM.Sources.elevation), view-only, not saved;
     2. heights by hex (doc.heights): each hex's median height and how steep it is inside (the heights 10% and 90%
        of the way up its samples), in metres;
     3. rule: height bands. Levels count up from the map's own lowest ground, not from sea level: level 0 starts at
        the lowest hex's height (in whole metres), and each level adds `step` metres. The start does not depend on
        the step, so a bigger step only ever moves hexes down a level.

   doc.heights = { source, read, at, mph, orient, step: metres per level or null (automatic),
                   hexes: { 'q,r': [median, low, high] } }

   Extend map moves the keys, at.q / at.r and area along with the painted hexes (MM.shiftContent). */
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
    // the main type of the land alone: the same rules over the shares with the water left out
    const decideLand = (k, adj) => {
      const land = total[k] - count[k * K + SLOT[80]];
      if (land <= 0) return 0;
      const ls = (code) => (code === 80 ? 0 : count[k * K + SLOT[code]] / land);
      for (const F of FEATURES) {
        if (F.main === 80) continue;
        let s = 0;
        for (const c of F.codes) s += ls(c);
        if (s + adj(F.main) >= F.need) return F.main;
      }
      let best = 0, bs = -Infinity;
      for (const c of OPEN) { const s = ls(c); if (s > 0 && s + adj(c) > bs) { bs = s + adj(c); best = c; } }
      if (best) return best;
      for (const F of FEATURES) { if (F.main === 80) continue; let s = 0; for (const c of F.codes) s += ls(c); if (s > bs) { bs = s; best = F.main; } }
      return best;
    };
    const raw = new Uint8Array(n), none = () => 0;
    for (let k = 0; k < n; k++) if (total[k]) raw[k] = decide(k, none);
    await rest();
    // one cleanup pass, read from the first answers so the order does not matter
    const out = {}, counts = {}, landOut = {};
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
      // a hex with water in it also keeps the main type of its land, whatever share the water has
      if (count[k * K + SLOT[80]] && count[k * K + SLOT[80]] < total[k]) { const lm = decideLand(k, adj); if (lm) landOut[Hex.key(q, r)] = lm; }
    }
    return { hexes: out, counts, land: landOut };
  }

  // a middle layer as saved with the map: its hexes plus where the hex grid lay on the ground when it was read
  // body: what the layer holds ({ hexes } for land cover and heights, { lines } for rivers, see js/import-lines.js)
  function record(doc, source, body) {
    const [lat, lon] = Geo.toLatLon(doc.geo, ...Hex.center(0, 0, doc));
    return Object.assign({
      source, read: new Date().toISOString().slice(0, 10),
      at: { q: 0, r: 0, lat: +lat.toFixed(7), lon: +lon.toFixed(7) }, mph: +Geo.metresPerHex(doc).toFixed(2), orient: doc.orient,
      area: [0, 0, +doc.width.toFixed(1), +doc.height.toFixed(1)],
    }, body);
  }
  /* The map reaches past the ground a saved layer was read for (Extend map made it bigger), so its new ground has no
     data yet. A layer read before `area` was saved never says so. */
  function grown(doc, rec) {
    const a = rec && rec.area, tol = doc.hexSize * 0.5;
    return !!a && (a[0] > tol || a[1] > tol || a[2] < doc.width - tol || a[3] < doc.height - tol);
  }
  const coverRecord = (doc, read) => record(doc, 'ESA WorldCover 2021 v200', { hexes: read.hexes, land: read.land || {} });
  // a hex's land-cover share of one class (0..1), from its saved record
  function classShare(rec, code) { if (!rec) return 0; for (let i = 1; i + 1 < rec.length; i += 2) if (rec[i] === code) return rec[i + 1] / 100; return 0; }
  /* The main type of a hex's land alone, the water left out: saved by readCover; for a map read before that, worked
     out from the saved shares (the same rules, without the neighbours). 0 when the hex is all water or not covered. */
  function landMain(lc, key) {
    const rec = lc && lc.hexes[key];
    if (!rec) return 0;
    if (lc.land && lc.land[key]) return lc.land[key];
    const w = classShare(rec, 80);
    if (!w) return rec[0];
    if (lc.land) return 0; // read with land types: none saved means no land in it
    const land = 1 - w;
    if (land <= 0.005) return 0;
    const ls = (code) => (code === 80 ? 0 : classShare(rec, code) / land);
    for (const F of FEATURES) { if (F.main === 80) continue; let s = 0; for (const c of F.codes) s += ls(c); if (s >= F.need) return F.main; }
    let best = 0, bs = 0;
    for (const c of OPEN) if (ls(c) > bs) { bs = ls(c); best = c; }
    if (best) return best;
    for (const F of FEATURES) { if (F.main === 80) continue; let s = 0; for (const c of F.codes) s += ls(c); if (s > bs) { bs = s; best = F.main; } }
    return best;
  }
  /* Why a saved middle layer (land cover by default) no longer fits the map, or '' when it does: the location, the
     scale or the hex grid changed after it was read (a sub-metre drift is fine). */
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
  const FOREST_NEEDS = { less: 0.65, balanced: 0.5, more: 0.35 };
  const terrainOf = (main) => TERRAIN[main] || null;
  function coverTerrain(rec, forestNeed, marsh, fields) {
    if (!rec) return null;
    if (forestNeed === 0.5 && marsh) {
      const t = terrainOf(rec[0]);
      return t === 'field' && !fields ? null : t;
    }
    if (rec[0] === 80) return 'water';
    if (marsh && (rec[0] === 90 || rec[0] === 95)) return 'marsh';
    if (classShare(rec, 10) >= forestNeed) return 'forest';
    if (fields && (rec[0] === 40 || (rec[0] === 10 && classShare(rec, 40) >= 0.35))) return 'field';
    return null;
  }
  const handCount = (doc, flag) => { let n = 0; for (const k in doc.hexes) if (doc.hexes[k] && doc.hexes[k][flag]) n++; return n; };
  /* What the terrain rule would do. only: 'all' (every hex the land cover covers) or 'empty' (only hexes with no
     terrain yet; a hex painted clear by hand counts as empty). Returns { result: {'q,r': terrain|null} for every
     hex it applies to, changes: [['q,r', terrain|null]], counts: {terrain|'clear': hexes} }.
     o.fields false: cropland stays clear; o.marsh false: wetlands stay clear; o.forestNeed: tree share threshold
     (0.35..0.65, default 0.5); o.keepHand: skip hexes marked hand-painted (h.ht). */
  /* With imported shores on the map (doc.coast, js/coast.js), the sea decides which hexes are water: o.sea, or the
     map's own (MM.Coast.gameSea; null when the shores leave the hexes alone). A hex the sea covers to its share
     (sea.need) is water; one it only reaches takes the terrain of its land (see seaTerrain). */
  function terrainPlan(doc, lc, only = 'all', o = {}) {
    const result = {}, changes = [], counts = {}, fields = o.fields !== false, marsh = o.marsh !== false;
    const forestNeed = o.forestNeed ?? 0.5, keepHand = !!o.keepHand;
    const sea = o.sea !== undefined ? o.sea : MM.Coast && MM.Coast.gameSea ? MM.Coast.gameSea(doc) : null;
    for (const key in lc.hexes) {
      const hx = doc.hexes[key], cur = (hx && hx.t) || null;
      if (keepHand && hx && hx.ht) continue;
      if (only === 'empty' && cur) continue;
      let t = sea ? seaTerrain(lc, key, sea.at(key), sea.need) : coverTerrain(lc.hexes[key], forestNeed, marsh, fields);
      if (sea && t !== 'water') {
        if (t === 'marsh' && !marsh) t = null;
        if (forestNeed !== 0.5 && t !== 'marsh') {
          const share = classShare(lc.hexes[key], 10);
          if (share >= forestNeed) t = 'forest';
          else if (t === 'forest') t = null;
        }
      }
      if (t === 'field' && !fields) t = null;
      result[key] = t;
      counts[t || 'clear'] = (counts[t || 'clear'] || 0) + 1;
      if (t !== cur) changes.push([key, t]);
    }
    return { result, changes, counts };
  }
  /* The terrain of hex `key` with share s (0..1) of it at sea, need the share that makes a hex water: water when the
     sea reaches need, or when inland water (the land cover's water beyond the sea) still fills half the hex; otherwise
     the main type of its land alone (landMain), whatever share of it is sea. */
  function seaTerrain(lc, key, s, need = 0.5) {
    const rec = lc.hexes[key];
    if (!rec) return s >= need ? 'water' : null;
    if (s >= need) return 'water';
    if (!(s > 0)) return terrainOf(rec[0]);
    if (classShare(rec, 80) - s >= 0.5) return 'water';
    return terrainOf(landMain(lc, key));
  }
  // what a hex's land side is drawn as (a water hex at the shore): the main type of its land alone, or null
  const landTerrain = (lc, key, fields = true) => { const t = terrainOf(landMain(lc, key)); return t === 'water' || (t === 'field' && !fields) ? null : t; };
  function applyTerrain(doc, changes, clearHand = false) {
    for (const [key, t] of changes) {
      const h = doc.hexes[key] || {};
      if (t) h.t = t; else delete h.t;
      if (clearHand) delete h.ht;
      if (!h.e) delete h.e;
      if (h.e || h.t || h.ht || h.he) doc.hexes[key] = h; else delete doc.hexes[key];
    }
  }

  /* ---------- elevation: heights by hex ---------- */
  /* Each hex's median height and the heights 10% and 90% of the way up its samples (metres, one decimal), for the
     same hexes as land cover. Missing samples (NaN) are left out. Returns { hexes: {'q,r': [median, low, high]} }.
     Memory: one 4-byte height a sample while it works (the samples sorted by hex, then each hex's run sorted). */
  async function readHeights(doc, grid, opt = {}) {
    const rest = breather(opt.signal), list = Hex.cover(doc, 0.5), n = list.length, index = new Map();
    list.forEach(([q, r], i) => index.set(Hex.key(q, r), i));
    const { w, h, data, step } = grid, hexOf = new Int32Array(w); // the hex of each sample in the current row
    const rowHexes = (j) => { const y = grid.y0 + (j + 0.5) * step; for (let c = 0; c < w; c++) { const k = index.get(Hex.key(...Hex.fromPixel(grid.x0 + (c + 0.5) * step, y, doc))); hexOf[c] = k === undefined ? -1 : k; } };
    // count the samples per hex, then place them in one array grouped by hex
    const count = new Uint32Array(n + 1);
    for (let j = 0; j < h; j++) {
      rowHexes(j);
      for (let c = 0, i = j * w; c < w; c++, i++) if (hexOf[c] >= 0 && data[i] === data[i]) count[hexOf[c] + 1]++;
      await rest();
    }
    for (let k = 0; k < n; k++) count[k + 1] += count[k]; // now count[k] = where hex k's run starts
    const all = new Float32Array(count[n]), fill = count.slice(0, n);
    for (let j = 0; j < h; j++) {
      rowHexes(j);
      for (let c = 0, i = j * w; c < w; c++, i++) if (hexOf[c] >= 0 && data[i] === data[i]) all[fill[hexOf[c]]++] = data[i];
      await rest();
    }
    const out = {}, r1 = (v) => Math.round(v * 10) / 10;
    for (let k = 0; k < n; k++) {
      const a = all.subarray(count[k], count[k + 1]);
      if (!a.length) continue;
      a.sort();
      const at = (p) => a[Math.min(a.length - 1, Math.floor(p * a.length))];
      out[Hex.key(...list[k])] = [r1(at(0.5)), r1(at(0.1)), r1(at(0.9))];
      if (k % 2000 === 1999) await rest();
    }
    return { hexes: out };
  }
  const heightsRecord = (doc, read) => record(doc, 'AWS Terrain Tiles (Terrarium)', { hexes: read.hexes, step: null });

  /* ---------- rule: height bands ---------- */
  const STEPS = [1, 2, 5, 10, 15, 20, 25, 50, 100, 200, 250, 500, 1000];
  const AUTO_TOP = 3; // the automatic step keeps the map within levels 0–3
  function medianRange(hd) {
    let lo = Infinity, hi = -Infinity;
    for (const k in hd.hexes) { const m = hd.hexes[k][0]; if (m < lo) lo = m; if (m > hi) hi = m; }
    return [lo, hi];
  }
  // where level 0 starts: the lowest hex, in whole metres
  const levelBase = (hd) => Math.floor(medianRange(hd)[0]);
  // the highest level the map reaches at this step
  const topLevel = (hd, step) => Math.floor((medianRange(hd)[1] - levelBase(hd)) / step);
  // the smallest round step that keeps the map within levels 0..top (AUTO_TOP; a campaign map allows 4)
  function autoStep(hd, top = AUTO_TOP) {
    for (const s of STEPS) if (topLevel(hd, s) <= top) return s;
    return STEPS[STEPS.length - 1];
  }
  /* The level each hex gets: floor((median - base) / step), base = the lowest median in whole metres,
     capped at maxLevel (the style's highest level). Cleanup, one pass over the first answers: a hex that 4 or more
     neighbours put on one other level joins it when its median is within a quarter step of that level's band.
     only: 'all' or 'empty' (only hexes with no elevation yet; level 0 counts as none). Returns { base, step, top,
     result: {'q,r': level}, changes: [['q,r', level]], counts: [hexes per level] }. */
  function levelsPlan(doc, hd, o = {}) {
    const step = o.step || hd.step || autoStep(hd, o.autoTop), maxLevel = o.maxLevel ?? 5, only = o.only || 'all', keepHand = !!o.keepHand;
    const base = o.base ?? levelBase(hd); // o.base: keep an earlier base (Extend map filling in new ground)
    const band = (m) => Math.max(0, Math.min(maxLevel, Math.floor((m - base) / step)));
    const raw = {};
    for (const k in hd.hexes) raw[k] = band(hd.hexes[k][0]);
    const result = {}, changes = [], counts = new Array(maxLevel + 1).fill(0);
    let top = 0;
    for (const k in raw) {
      const hx = doc.hexes[k], cur = (hx && hx.e) | 0;
      if (keepHand && hx && hx.he) continue;
      if (only === 'empty' && cur) continue;
      const [q, r] = Hex.parse(k), tally = new Map();
      for (const [a, b] of Hex.neighbors(q, r)) { const v = raw[Hex.key(a, b)]; if (v !== undefined) tally.set(v, (tally.get(v) || 0) + 1); }
      let e = raw[k];
      for (const [v, t] of tally) {
        if (t < 4 || v === e) continue;
        const m = hd.hexes[k][0], lo = base + v * step;
        if (m >= lo - step / 4 && m < lo + step + step / 4) e = v;
      }
      result[k] = e; counts[e]++; top = Math.max(top, e);
      if (e !== cur) changes.push([k, e]);
    }
    return { base, step, top, result, changes, counts };
  }
  function applyLevels(doc, changes, clearHand = false) {
    for (const [key, e] of changes) {
      const h = doc.hexes[key] || {};
      if (e) h.e = e; else delete h.e;
      if (clearHand) delete h.he;
      if (h.e || h.t || h.ht || h.he) doc.hexes[key] = h; else delete doc.hexes[key];
    }
  }

  MM.Import = {
    CODES, FEATURES, OPEN, NEIGHBOUR, TERRAIN, FOREST_NEEDS, STEPS, AUTO_TOP, breather, record,
    readCover, coverRecord, stale, grown, countMains, terrainOf, terrainPlan, applyTerrain, handCount,
    classShare, landMain, landTerrain, seaTerrain,
    readHeights, heightsRecord, autoStep, medianRange, levelBase, topLevel, levelsPlan, applyLevels,
  };
})();
