/* Terrain by area on an area map (docs/area-map-plan.md, "Terrain presets"): pick areas, give them a preset (forest,
   farmland, marsh, open) and a cover, and the hidden hexes are painted for you. No DOM, so Node can run it too (load
   it after util.js, hex.js and areas.js; coast.js is used when there).

   How the hexes are chosen (apply):
     1. every hex whose centre is on the sheet belongs to the area round its centre; water (water hexes, big rivers,
        the sea) is never painted and never counted;
     2. each terrain has map-wide multiscale noise (Perlin fbm in mm on paper, ranked so its values are spread evenly
        0–1). It is the same field on both sides of a border, so a wood that crosses a border carries on across it;
     3. each hex blends the wishes of the areas round it (within TUNE.blend mm): their thresholds and, where an area has been
        rerolled, their noise fields, so a forest area next to an open one thins out across the border instead of
        stopping at it. Areas without a preset take no part;
     4. a hex gets the first terrain (marsh, forest, field) whose blended noise is under its blended threshold. An
        area's threshold is the quantile of its own noise for the share asked; its own is nudged a few rounds to come
        close to that share (neighbours blend in their first thresholds, so a change in one area reaches no further
        than its neighbours' hexes by the border);
     5. patches and holes smaller than MIN_PATCH_MM across are taken out (once, across borders).

   Hand painting is kept: doc.areas.terrain.gen holds what this last wrote in each hex. A hex is free to change only
   if it is blank and was never written, or still holds what was written. A hex painted (or cleared) by hand since is
   left alone, and its terrain still counts towards its area's share. Hexes outside areas with a preset are never
   touched, except that terrain written here is taken away again when its area loses its preset.

   doc.areas.terrain = { v: 1, seed, next, org: [x, y], by: { [areaId]: { p, c, s? } }, gen: { [hexKey]: t } }
   p: a PRESETS key; c: its cover 0–1 (of the preset's main terrain); s: the area's reroll (areas with the same s
   share one noise field, 0 = the map's own); org: where the noise is anchored (moves with Extend map). */
(function () {
  const MM = window.MM;
  const SQ3 = Math.sqrt(3);

  const PRESETS = {
    forest: { label: 'Forest', main: 'forest', cover: 0.75, max: 1, extra: {} },
    farmland: { label: 'Farmland', main: 'field', cover: 0.65, max: 1, extra: { forest: 0.05 } },
    marsh: { label: 'Marsh', main: 'marsh', cover: 0.55, max: 1, extra: { forest: 0.06 } },
    // open ground: the cover is a scatter of copses
    open: { label: 'Open', main: 'forest', cover: 0.05, max: 0.3, extra: {} },
  };
  const ORDER = ['marsh', 'forest', 'field'];   // a hex takes the first of these that it wins
  const TUNE = { blend: 16, wave: 0.6 };        // how far (mm) the areas' wishes blend across a border; noise wavelength, × Smallest
  const MIN_PATCH_MM = 9;                       // patches and holes smaller than this across go
  const ROUNDS = 8;                             // rounds of nudging the targets towards the cover asked
  const mmU = () => MM.PXMM || 5;

  const blank = () => ({ v: 1, seed: 1, next: 0, org: [0, 0], by: {}, gen: {} });
  function state(A) {
    if (!A.terrain || typeof A.terrain !== 'object') A.terrain = blank();
    return A.terrain;
  }
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  const clampCover = (p, c) => Math.max(0, Math.min(PRESETS[p].max, finite(c) ? c : PRESETS[p].cover));
  // the share of each terrain an area with entry e should have
  function targets(e) {
    const P = PRESETS[e.p], t = { marsh: 0, forest: 0, field: 0 };
    t[P.main] += clampCover(e.p, e.c);
    let rest = 1 - t[P.main];
    for (const k in P.extra) { const v = Math.min(P.extra[k], Math.max(0, rest)); t[k] += v; rest -= v; }
    return t;
  }

  /* ---------- the hexes of the sheet and their areas ---------- */
  function inRings(R, x, y) {
    let c = false;
    for (const P of R) for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[i], b = P[j];
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  function waterTest(doc) {
    const bigs = (doc.bigRivers || []).filter((b) => b.pts && b.pts.length >= 3);
    const sea = doc.coast && Array.isArray(doc.coast.rings) && doc.coast.rings.length && MM.Coast ? MM.Coast.prepare(doc.coast).test : null;
    return (h, x, y) => {
      if (h && h.t === 'water') return true;
      if (sea && sea(x, y)) return true;
      let wet = false;
      for (const b of bigs) if (inRings([b.pts], x, y)) wet = !b.island;
      return wet;
    };
  }
  /* The sheet's hexes: keys, centres, area index (into land, -1 for none) and water. Memoised per doc and geometry. */
  function sheet(doc) {
    const A = doc.areas, land = A.list.filter((a) => !a.water);
    const polys = land.map((a) => {
      const R = MM.Areas.rings(A, a.id), all = R.flat();
      const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
      return { R, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    });
    const wet = waterTest(doc), cells = [], index = new Map();
    for (const [q, r] of MM.Hex.cover(doc)) {
      const [x, y] = MM.Hex.center(q, r, doc);
      if (x < 0 || y < 0 || x > doc.width || y > doc.height) continue;
      const key = MM.Hex.key(q, r), h = doc.hexes[key];
      let area = -1;
      for (let k = 0; k < polys.length; k++) {
        const P = polys[k];
        if (x < P.x0 || x > P.x1 || y < P.y0 || y > P.y1) continue;
        if (inRings(P.R, x, y)) { area = k; break; }
      }
      index.set(key, cells.length);
      cells.push({ key, q, r, x, y, area, water: wet(h, x, y) });
    }
    return { land, cells, index };
  }

  /* ---------- noise ---------- */
  // one ranked noise field (values spread evenly 0–1) over the sheet's hexes, for seed s and terrain ti
  function field(doc, T, cells, s, ti) {
    const lambda = Math.max(12, Math.min(50, (doc.areas.params.min || 35) * TUNE.wave)) * mmU();
    const P = new MM.Perlin(((T.seed * 7919) ^ (s * 104729) ^ (ti * 15485863)) >>> 0);
    const W = new MM.Perlin(((T.seed * 31337) ^ (s * 7) ^ (ti * 977) ^ 0x5bd1e995) >>> 0);
    const n = cells.length, v = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const X = (cells[i].x - T.org[0]) / lambda, Y = (cells[i].y - T.org[1]) / lambda;
      // a gentle warp, so patch edges wander rather than follow the noise lattice
      const wx = W.noise(X * 0.7 + 3.1, Y * 0.7) * 0.6, wy = W.noise(X * 0.7, Y * 0.7 + 8.3) * 0.6;
      v[i] = P.fbm(X + wx, Y + wy, 4, 2, 0.5);
    }
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => v[a] - v[b] || a - b), u = new Float32Array(n);
    for (let k = 0; k < n; k++) u[order[k]] = (k + 0.5) / n;
    return u;
  }

  /* ---------- painting ---------- */
  const curT = (h) => (h && h.t) || '';
  // whether apply may change this hex: blank and never written, or still as written
  const free = (T, key, h) => (key in T.gen ? T.gen[key] === curT(h) : curT(h) === '');

  /* Paint the areas with presets. Returns { changed, areas: { [id]: { want, got } } }, the shares per terrain. */
  function apply(doc, opt = {}) {
    const A = doc.areas, T = state(A), S = opt.sheet || sheet(doc), { land, cells, index } = S, n = cells.length;
    const flat = (doc.hexSize * SQ3) / mmU();
    // the areas taking part: their index in land, targets and noise seed
    const want = land.map((a) => (T.by[a.id] && PRESETS[T.by[a.id].p] ? targets(T.by[a.id]) : null));
    const seedOf = land.map((a) => (T.by[a.id] && finite(T.by[a.id].s) ? T.by[a.id].s : 0));
    // per hex: blank-able (cand), and the blend of the areas round it [[area, w], …]
    const cand = new Uint8Array(n), blend = new Array(n), rad = Math.max(1, Math.round(TUNE.blend / flat));
    const N = land.map(() => 0), held = land.map(() => ({ marsh: 0, forest: 0, field: 0 }));
    for (let i = 0; i < n; i++) {
      const c = cells[i];
      if (c.area < 0 || !want[c.area] || c.water) continue;
      const h = doc.hexes[c.key];
      N[c.area]++;
      if (!free(T, c.key, h)) { const t = curT(h); if (t in held[c.area]) held[c.area][t]++; continue; }
      cand[i] = 1;
      const w = new Map();
      for (const [q, r] of MM.Hex.range(c.q, c.r, rad)) {
        const j = index.get(MM.Hex.key(q, r));
        if (j === undefined) continue;
        const o = cells[j];
        if (o.area < 0 || !want[o.area] || o.water) continue;
        const d = (Math.abs(q - c.q) + Math.abs(r - c.r) + Math.abs(q + r - c.q - c.r)) / 2;
        w.set(o.area, (w.get(o.area) || 0) + (1 - d / (rad + 1)));
      }
      let sum = 0;
      for (const v of w.values()) sum += v;
      blend[i] = [...w].map(([a, v]) => [a, v / sum]);
    }
    // the noise fields used: one per reroll seed and terrain
    const fields = new Map();
    const U = (s, ti) => { const k = s + ':' + ti; if (!fields.has(k)) fields.set(k, field(doc, T, cells, s, ti)); return fields.get(k); };
    const res = new Array(n).fill('');
    /* Thresholds: a hex takes terrain t if its (blended) noise is under its (blended) threshold. Each area's
       threshold is the quantile of its own noise that gives the share asked for, among the hexes it may paint and
       after the terrains before t (so it depends on nothing but the area itself). The area's own threshold is then
       nudged a few rounds to make up for the blending; its neighbours blend in their first,
       un-nudged thresholds, so a change in one area reaches no further than its neighbours' hexes by the border. */
    const mine = land.map(() => []);
    for (let i = 0; i < n; i++) if (cand[i]) mine[cells[i].area].push(i);
    const sorted = land.map((_, k) => (want[k] ? ORDER.map((t, ti) => Float32Array.from(mine[k], (i) => U(seedOf[k], ti)[i]).sort()) : null));
    const quantile = (k, ti, f) => {
      const a = sorted[k][ti], m = Math.round(f * a.length);
      if (!a.length) return f;
      return m <= 0 ? 0 : m >= a.length ? 1.01 : (a[m - 1] + a[m]) / 2;
    };
    const frac = want.map((w, k) => {
      if (!w) return null;
      const f = {};
      let rem = mine[k].length;
      for (const t of ORDER) {
        const need = Math.max(0, w[t] * N[k] - held[k][t]);
        f[t] = rem > 0 ? Math.min(1, need / rem) : w[t];
        rem -= Math.min(need, rem);
      }
      return f;
    });
    const th = (fr) => fr.map((f, k) => (f ? ORDER.map((t, ti) => (want[k][t] ? quantile(k, ti, f[t]) : 0)) : null));
    const th0 = th(frac);
    let thOwn = th0;
    const pick = (i) => {
      const own = cells[i].area;
      for (let ti = 0; ti < ORDER.length; ti++) {
        let c = 0, u = 0;
        for (const [a, w] of blend[i]) { c += w * (a === own ? thOwn : th0)[a][ti]; u += w * U(seedOf[a], ti)[i]; }
        if (u < c) return ORDER[ti];
      }
      return '';
    };
    const tally = () => {
      const got = land.map((_, k) => Object.assign({}, held[k]));
      for (let i = 0; i < n; i++) if (cand[i] && res[i]) got[cells[i].area][res[i]]++;
      return got;
    };
    const minHex = Math.max(2, Math.round((Math.PI * (MIN_PATCH_MM / 2) ** 2) / ((SQ3 / 2) * flat * flat)));
    // the patches are cleaned up once, after the last round and across borders as they lie: cleaning up in the
    // rounds would cut patches at the borders and tie each area's nudge to its neighbours
    for (let round = 0; round < ROUNDS; round++) {
      for (let i = 0; i < n; i++) if (cand[i]) res[i] = pick(i);
      if (round === ROUNDS - 1) { cleanup(doc, S, cand, res, minHex); break; }
      const got = tally();
      for (let k = 0; k < land.length; k++) {
        if (!want[k] || !mine[k].length) continue;
        let left = 1;
        for (const t of ORDER) {
          if (want[k][t]) frac[k][t] = Math.max(0, Math.min(1, frac[k][t] + ((want[k][t] - got[k][t] / N[k]) * N[k]) / (mine[k].length * Math.max(0.05, left))));
          left -= want[k][t];
        }
      }
      thOwn = th(frac);
    }
    // write the hexes, and take back what was written in areas that have no preset now
    let changed = 0;
    const set = (key, t) => {
      const h = doc.hexes[key] || {};
      if (curT(h) === t) return;
      if (t) h.t = t; else delete h.t;
      if (Object.keys(h).length) doc.hexes[key] = h; else delete doc.hexes[key];
      changed++;
    };
    for (let i = 0; i < n; i++) {
      if (!cand[i]) continue;
      const key = cells[i].key;
      set(key, res[i]);
      if (res[i]) T.gen[key] = res[i]; else delete T.gen[key];
    }
    for (const key of Object.keys(T.gen)) {
      const i = index.get(key), c = i === undefined ? null : cells[i];
      if (c && c.area >= 0 && want[c.area] && !c.water) continue;
      if (T.gen[key] === curT(doc.hexes[key])) set(key, '');
      delete T.gen[key];
    }
    const out = {};
    const got = tally();
    for (let k = 0; k < land.length; k++) if (want[k] && N[k]) {
      out[land[k].id] = { want: want[k], got: Object.fromEntries(ORDER.map((t) => [t, got[k][t] / N[k]])) };
    }
    return { changed, areas: out };
  }

  /* Repaint after an area geometry edit if any presets or previously generated hexes exist. */
  function sync(doc, opt = {}) {
    const T = doc && doc.areas && doc.areas.terrain;
    if (!T) return null;
    const hasBy = T.by && Object.keys(T.by).length > 0;
    const hasGen = T.gen && Object.keys(T.gen).length > 0;
    if (!hasBy && !hasGen) return null;
    return apply(doc, opt);
  }

  /* Small patches (fewer than minHex hexes, all written here) go; small blank holes inside one terrain fill with it. */
  function cleanup(doc, S, cand, res, minHex) {
    const { cells, index } = S, n = cells.length;
    const now = (i) => (cand[i] ? res[i] : cells[i].water ? 'water' : curT(doc.hexes[cells[i].key]));
    const nb = (i) => {
      const out = [];
      for (const [q, r] of MM.Hex.neighbors(cells[i].q, cells[i].r)) { const j = index.get(MM.Hex.key(q, r)); out.push(j === undefined ? -1 : j); }
      return out;
    };
    const comps = (test) => {
      const seen = new Uint8Array(n), out = [];
      for (let i = 0; i < n; i++) {
        if (seen[i] || !test(i)) continue;
        const comp = [i], t = now(i);
        seen[i] = 1;
        for (let k = 0; k < comp.length; k++)
          for (const j of nb(comp[k])) if (j >= 0 && !seen[j] && now(j) === t && test(j)) { seen[j] = 1; comp.push(j); }
        out.push(comp);
      }
      return out;
    };
    // patches: grown over any hex of the same terrain (a bit joined to hand painting is not small)
    for (const comp of comps((i) => ORDER.includes(now(i)))) {
      if (comp.length >= minHex || !comp.every((i) => cand[i])) continue;
      for (const i of comp) res[i] = '';
    }
    // holes: blank hexes written here, wholly surrounded by one terrain
    for (const comp of comps((i) => now(i) === '')) {
      if (comp.length >= minHex || !comp.every((i) => cand[i])) continue;
      const inside = new Set(comp), round = new Set();
      let open = false;
      for (const i of comp) for (const j of nb(i)) { if (j < 0) open = true; else if (!inside.has(j)) round.add(now(j)); }
      if (open || round.size !== 1) continue;
      const t = [...round][0];
      if (ORDER.includes(t)) for (const i of comp) res[i] = t;
    }
  }

  /* ---------- the choices ---------- */
  const entry = (doc, id) => (doc.areas && doc.areas.terrain && doc.areas.terrain.by[id]) || null;
  // give the areas ids preset p (null takes the preset away); a new preset starts at its own cover
  function assign(doc, ids, p) {
    const T = state(doc.areas);
    for (const id of ids) {
      if (!p || !PRESETS[p]) { delete T.by[id]; continue; }
      const e = T.by[id];
      if (e && e.p === p) continue;
      T.by[id] = Object.assign({ p, c: PRESETS[p].cover }, e && finite(e.s) ? { s: e.s } : {});
    }
  }
  function setCover(doc, ids, c) {
    const T = state(doc.areas);
    for (const id of ids) { const e = T.by[id]; if (e) e.c = Math.round(clampCover(e.p, c) * 100) / 100; }
  }
  // new noise for the areas ids, the same for all of them (so they stay one landscape together)
  function reroll(doc, ids) {
    const T = state(doc.areas), s = (T.next = (T.next || 0) + 1);
    for (const id of ids) if (T.by[id]) T.by[id].s = s;
  }
  // the share of each terrain in the areas ids together, hand painting included
  function coverage(doc, ids, S = sheet(doc)) {
    const want = new Set(ids), out = { marsh: 0, forest: 0, field: 0, n: 0 };
    for (const c of S.cells) {
      if (c.area < 0 || c.water || !want.has(S.land[c.area].id)) continue;
      out.n++;
      const t = curT(doc.hexes[c.key]);
      if (t in out) out[t]++;
    }
    if (out.n) for (const t of ORDER) out[t] /= out.n;
    return out;
  }
  // hexes in the areas ids painted (or cleared) by hand over what was written here, or painted where it had a preset
  function handCount(doc, ids, S = sheet(doc)) {
    const T = state(doc.areas), want = new Set(ids);
    let k = 0;
    for (const c of S.cells) if (c.area >= 0 && !c.water && want.has(S.land[c.area].id) && !free(T, c.key, doc.hexes[c.key])) k++;
    return k;
  }

  /* ---------- the map file ---------- */
  /* The areas were made again (Make areas): each new area takes the preset of the old area round its middle. */
  function carry(oldA, newA) {
    const T = oldA && oldA.terrain;
    if (!T) return newA;
    const by = {};
    for (const a of newA.list) {
      if (a.water) continue;
      const o = oldA.list.find((b) => !b.water && T.by[b.id] && inRings(MM.Areas.rings(oldA, b.id), a.x, a.y));
      if (o) by[a.id] = Object.assign({}, T.by[o.id]);
    }
    newA.terrain = Object.assign(JSON.parse(JSON.stringify(T)), { by });
    return newA;
  }
  // a loaded map: a broken or missing record is made good; presets of areas that are gone are dropped
  function normalize(A) {
    if (A.terrain == null) return A;
    const t = A.terrain, T = blank();
    if (t && typeof t === 'object') {
      if (finite(t.seed)) T.seed = t.seed;
      if (finite(t.next)) T.next = t.next;
      if (Array.isArray(t.org) && t.org.length === 2 && t.org.every(finite)) T.org = t.org.slice();
      const ids = new Set(A.list.map((a) => a.id));
      for (const id in t.by || {}) {
        const e = t.by[id];
        if (!e || !PRESETS[e.p] || !ids.has(+id)) continue;
        T.by[id] = Object.assign({ p: e.p, c: clampCover(e.p, e.c) }, finite(e.s) ? { s: e.s } : {});
      }
      for (const key in t.gen || {}) if (/^-?\d+,-?\d+$/.test(key) && ORDER.includes(t.gen[key])) T.gen[key] = t.gen[key];
    }
    A.terrain = T;
    return A;
  }
  // Extend map moved everything by the whole-hex step sh: the written hexes and the noise move with the ground
  function shift(A, sh) {
    const T = A && A.terrain;
    if (!T) return;
    const gen = {};
    for (const key in T.gen) { const [q, r] = MM.Hex.parse(key); gen[MM.Hex.key(q + sh.q, r + sh.r)] = T.gen[key]; }
    T.gen = gen;
    T.org = [T.org[0] + sh.x, T.org[1] + sh.y];
  }

  MM.AreaTerrain = { PRESETS, ORDER, TUNE, MIN_PATCH_MM, blank, state, targets, sheet, field, apply, sync, assign, setCover, reroll, entry, coverage, handCount, carry, normalize, shift, free };
})();
