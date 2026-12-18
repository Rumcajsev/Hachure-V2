/* Area maps (docs/area-map-plan.md): the map is divided into areas, irregular shapes that share their borders, each
   big enough on paper for the game's counters. No DOM, so Node can run it too (load it after util.js, hex.js,
   styles.js and kinds.js).

   The areas are made from the ground (generate):
     1. the ground on a raster of about 1 mm cells: each cell's terrain and level from the hidden hexes, smoothed as
        the renderer smooths them, with rivers and water as barriers;
     2. seeds: the key places, then each patch of one ground big enough for an area, then an even fill;
     3. growth: every seed grows at once (multi-source Dijkstra over 8 neighbours); stepping from one ground to
        another costs extra (params.follow), and a river or water cannot be crossed, so borders settle on features;
     4. the fit loop: seeds move to the middle of their areas; an area without the clear space loses its seed, one
        wider than params.max is split, ground no seed reached gets one; until nothing changes;
     5. the outline: the cell edges between areas become borders between corners, smoothed and thinned.

   doc.areas = { v: 1, params: { min, max, follow, seed, minBorder }, keys: [{ id, x, y, name?, size? }],
                 corners: [{ id, x, y }], borders: [{ id, a, b, l, r, pts }], list: [{ id, n, x, y, water? }],
                 made?: [width, height], edited?: true }
   min and max are mm on paper: min the diameter of the largest circle an area must hold, max the most it may
   measure across. A border runs from corner a to corner b with area l on its left and r on its right (seen with y
   down, walking from a to b); null is off the sheet. pts is its line, both ends included. Area ids are numbers, n is
   the number printed on it, and x, y is the middle of its clear space. */
(function () {
  const MM = window.MM;
  const SQ2 = Math.SQRT2;

  const PARAMS = { min: 35, max: 80, follow: 0.6, seed: 1, minBorder: 10 };
  const KEY_SIZE = {
    small:  { rate: 1.65, min: 0.95, max: 0.75 },
    medium: { rate: 1.0,  min: 1.0,  max: 1.0 },
    large:  { rate: 0.62, min: 1.0,  max: 1.45 },
  };
  const keySpec = (s) => (s && s.size && KEY_SIZE[s.size]) || null;
  const seedRate = (s) => { const k = keySpec(s); return k ? k.rate : 1; };
  const seedMax = (s, maxC) => { const k = keySpec(s); return k ? maxC * k.max : maxC; };
  const CELL_MM = 1;            // raster cell, mm
  const ROUNDS = 16;            // fit loop rounds at most
  const OPEN = 0, FIELD = 1, WOOD = 2, MARSH = 3, WATER = 4;
  const CLASS = { field: FIELD, forest: WOOD, marsh: MARSH, water: WATER };
  const FREE = -1, BLOCK = -2;  // labels: not reached yet, a barrier (river or water)

  const isArea = (doc) => !!doc && doc.kind === 'area';
  const blankAreas = () => ({ v: 1, params: Object.assign({}, PARAMS), keys: [], corners: [], borders: [], list: [] });
  const mmU = () => MM.PXMM || 5;

  /* ---------- 1. the ground ---------- */
  // inside the polygon pts (even-odd)
  function inPoly(P, x, y) {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[i], b = P[j];
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  /* The raster: W × H cells of `cell` map units. cls and lvl per cell; bar = 1 where a river runs or water lies. */
  function ground(doc, cell) {
    const W = Math.max(2, Math.ceil(doc.width / cell)), H = Math.max(2, Math.ceil(doc.height / cell)), n = W * H;
    const S = doc.hexSize, masks = [null, new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    const elev = new Uint8Array(n);
    let maxE = 0;
    const memo = new Map();
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i++) {
        const [q, r] = MM.Hex.fromPixel((x + 0.5) * cell, (y + 0.5) * cell, doc), key = q + ',' + r;
        let h = memo.get(key);
        if (h === undefined) { h = doc.hexes[key] || null; memo.set(key, h); }
        if (!h) continue;
        const c = CLASS[h.t];
        if (c) masks[c][i] = 1;
        if (h.e) { elev[i] = h.e; if (h.e > maxE) maxE = h.e; }
      }
    // smoothed about as the renderer smooths the hexes away, so borders follow the edges as drawn
    const br = (0.55 * S) / cell, thr = (m) => { if (br >= 1) MM.blur(m, W, H, br, 2); return m; };
    for (const c of [FIELD, WOOD, MARSH, WATER]) thr(masks[c]);
    const cls = new Uint8Array(n), lvl = new Uint8Array(n);
    for (let i = 0; i < n; i++) cls[i] = masks[WATER][i] >= 0.5 ? WATER : masks[MARSH][i] >= 0.5 ? MARSH : masks[WOOD][i] >= 0.5 ? WOOD : masks[FIELD][i] >= 0.5 ? FIELD : OPEN;
    for (let L = 1; L <= maxE; L++) {
      const m = new Float32Array(n);
      for (let i = 0; i < n; i++) m[i] = elev[i] >= L ? 1 : 0;
      thr(m);
      for (let i = 0; i < n; i++) if (m[i] >= 0.5) lvl[i] = L;
    }
    // big rivers (outlines; islands are land again)
    for (const b of doc.bigRivers || []) {
      if (!b.pts || b.pts.length < 3) continue;
      const xs = b.pts.map((p) => p[0]), ys = b.pts.map((p) => p[1]);
      const x0 = Math.max(0, Math.floor(Math.min(...xs) / cell)), x1 = Math.min(W - 1, Math.ceil(Math.max(...xs) / cell));
      const y0 = Math.max(0, Math.floor(Math.min(...ys) / cell)), y1 = Math.min(H - 1, Math.ceil(Math.max(...ys) / cell));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (inPoly(b.pts, (x + 0.5) * cell, (y + 0.5) * cell)) cls[y * W + x] = b.island ? OPEN : WATER;
    }
    // the imported sea (js/coast.js) is water, whatever the hexes say
    if (doc.coast && Array.isArray(doc.coast.rings) && doc.coast.rings.length && MM.Coast) {
      const sea = MM.Coast.prepare(doc.coast).test;
      for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (sea((x + 0.5) * cell, (y + 0.5) * cell)) cls[i] = WATER;
    }
    const bar = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (cls[i] === WATER) bar[i] = 1;
    // rivers: every cell the river's bed touches, at least a cell wide
    for (const rv of doc.rivers || []) {
      if (!rv.pts || rv.pts.length < 2) continue;
      const size = MM.riverSize ? MM.riverSize(rv, doc.style).size : rv.size || 0.3;
      const half = Math.max(cell * 0.75, (size * Math.sqrt(3) * S) / 2), rc = Math.ceil(half / cell);
      const pts = MM.densify(rv.pts, cell * 0.5);
      for (const [px, py] of pts) {
        const cx = Math.floor(px / cell), cy = Math.floor(py / cell);
        for (let dy = -rc; dy <= rc; dy++) for (let dx = -rc; dx <= rc; dx++) {
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          if (Math.hypot((x + 0.5) * cell - px, (y + 0.5) * cell - py) <= half + cell * 0.5) bar[y * W + x] = 1;
        }
      }
    }
    return { W, H, cell, cls, lvl, bar };
  }

  /* ---------- 3. growth ---------- */
  // a binary heap of (key, value) pairs, smallest key first
  function Heap() {
    let k = new Float64Array(1024), v = new Int32Array(1024), n = 0;
    return {
      get size() { return n; },
      push(key, val) {
        if (n === k.length) { const k2 = new Float64Array(n * 2), v2 = new Int32Array(n * 2); k2.set(k); v2.set(v); k = k2; v = v2; }
        let i = n++;
        while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
        k[i] = key; v[i] = val;
      },
      pop() {
        const top = v[0], tk = k[0];
        const key = k[--n], val = v[n];
        let i = 0;
        for (;;) {
          let c = 2 * i + 1;
          if (c >= n) break;
          if (c + 1 < n && k[c + 1] < k[c]) c++;
          if (k[c] >= key) break;
          k[i] = k[c]; v[i] = v[c]; i = c;
        }
        k[i] = key; v[i] = val;
        this.key = tk;
        return top;
      },
    };
  }
  const NB8 = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, SQ2], [1, -1, SQ2], [-1, 1, SQ2], [-1, -1, SQ2]];
  // the extra cost of stepping from cell i to cell j (cells): a change of ground or of level
  function stepCost(G, i, j, P) {
    let c = 0;
    const a = G.cls[i], b = G.cls[j];
    if (a !== b) c += (a === OPEN && b === FIELD) || (a === FIELD && b === OPEN) ? 0.35 : 1;
    const dl = Math.abs(G.lvl[i] - G.lvl[j]);
    if (dl) c += 0.8 * Math.min(2, dl);
    return c * P;
  }
  /* Every seed grows at once. seeds: [{ c: cell index }]. Returns label (seed index, BLOCK, or FREE where no seed
     reached) and dist. A diagonal step may not cut the corner of a barrier, so a river a cell wide still holds. */
  function grow(G, seeds, P) {
    const { W, H, bar } = G, n = W * H, label = new Int32Array(n).fill(FREE), dist = new Float64Array(n).fill(Infinity);
    const rates = seeds.map(seedRate);
    for (let i = 0; i < n; i++) if (bar[i]) label[i] = BLOCK;
    const heap = Heap();
    seeds.forEach((s, si) => { if (bar[s.c]) return; dist[s.c] = 0; label[s.c] = si; heap.push(0, s.c); });
    while (heap.size) {
      const i = heap.pop(), d = heap.key;
      if (d > dist[i]) continue;
      const x = i % W, y = (i / W) | 0, li = label[i], mult = rates[li];
      for (const [dx, dy, len] of NB8) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (bar[j]) continue;
        if (dx && dy && (bar[y * W + nx] || bar[ny * W + x])) continue;
        const nd = d + (len + stepCost(G, i, j, P)) * mult;
        if (nd < dist[j]) { dist[j] = nd; label[j] = li; heap.push(nd, j); }
      }
    }
    return { label, dist };
  }

  /* ---------- measuring areas on the raster ---------- */
  // per label: cells, centroid, long axis and its extent, and the middle of its clear space (EDT to its boundary)
  function rasterStats(G, label, count) {
    const { W, H } = G, n = W * H, edge = new Uint8Array(n);
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i++) {
        const l = label[i];
        if (x === 0 || y === 0 || x === W - 1 || y === H - 1) edge[i] = 1;
        else if (label[i - 1] !== l || label[i + 1] !== l || label[i - W] !== l || label[i + W] !== l) edge[i] = 1;
      }
    const ed = MM.edt(edge, W, H);
    const st = Array.from({ length: count }, () => ({ n: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0, best: -1, bi: -1 }));
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i++) {
        const l = label[i];
        if (l < 0) continue;
        const s = st[l];
        s.n++; s.sx += x; s.sy += y; s.sxx += x * x; s.syy += y * y; s.sxy += x * y;
        if (ed[i] > s.best) { s.best = ed[i]; s.bi = i; }
      }
    for (const s of st) {
      if (!s.n) continue;
      s.cx = s.sx / s.n; s.cy = s.sy / s.n;
      const vxx = s.sxx / s.n - s.cx * s.cx, vyy = s.syy / s.n - s.cy * s.cy, vxy = s.sxy / s.n - s.cx * s.cy;
      const ang = 0.5 * Math.atan2(2 * vxy, vxx - vyy);
      s.ux = Math.cos(ang); s.uy = Math.sin(ang);
      s.lo = Infinity; s.hi = -Infinity;
      s.clear = 2 * (s.best + 0.5); // cells
    }
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i++) {
        const l = label[i];
        if (l < 0) continue;
        const s = st[l], t = (x - s.cx) * s.ux + (y - s.cy) * s.uy;
        if (t < s.lo) s.lo = t;
        if (t > s.hi) s.hi = t;
      }
    for (const s of st) if (s.n) s.across = s.hi - s.lo + 1;
    return st;
  }
  // which labels touch which (4 neighbours)
  function touching(G, label) {
    const { W, H } = G, nb = new Map(), add = (a, b) => { if (a < 0 || b < 0 || a === b) return; (nb.get(a) || nb.set(a, new Set()).get(a)).add(b); (nb.get(b) || nb.set(b, new Set()).get(b)).add(a); };
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) { if (x < W - 1) add(label[i], label[i + 1]); if (y < H - 1) add(label[i], label[i + W]); }
    return nb;
  }
  // connected pieces of the cells where keep(i) holds (4 neighbours): comp per cell (-1 elsewhere) and their cells
  function components(G, keep) {
    const { W, H } = G, n = W * H, comp = new Int32Array(n).fill(-1), list = [];
    const stack = new Int32Array(n);
    for (let s = 0; s < n; s++) {
      if (comp[s] >= 0 || !keep(s)) continue;
      const id = list.length, cells = [];
      let sp = 0;
      stack[sp++] = s; comp[s] = id;
      while (sp) {
        const i = stack[--sp], x = i % W, y = (i / W) | 0;
        cells.push(i);
        if (x > 0 && comp[i - 1] < 0 && keep(i - 1) && keep.same(i, i - 1)) { comp[i - 1] = id; stack[sp++] = i - 1; }
        if (x < W - 1 && comp[i + 1] < 0 && keep(i + 1) && keep.same(i, i + 1)) { comp[i + 1] = id; stack[sp++] = i + 1; }
        if (y > 0 && comp[i - W] < 0 && keep(i - W) && keep.same(i, i - W)) { comp[i - W] = id; stack[sp++] = i - W; }
        if (y < H - 1 && comp[i + W] < 0 && keep(i + W) && keep.same(i, i + W)) { comp[i + W] = id; stack[sp++] = i + W; }
      }
      list.push(cells);
    }
    return { comp, list };
  }

  /* ---------- 2 + 4. seeds and the fit loop ---------- */
  // the seed spacing (mm) for a size range: an even layout's areas hold about 0.8 of the spacing and measure
  // about 1.3 of it across
  function spacingMM(p) {
    const lo = p.min / 0.8, hi = p.max / 1.3;
    return lo <= hi ? (lo + hi) / 2 : Math.sqrt(lo * hi);
  }
  // The synchronous API and the file:// editor run the same deterministic steps.
  function complete(steps) {
    let result;
    do { result = steps.next(); } while (!result.done);
    return result.value;
  }
  const layout = (...args) => complete(layoutSteps(...args));
  function* layoutSteps(doc, G, params) {
    const { W, H, cell, bar } = G, n = W * H, rnd = MM.rng((params.seed | 0) * 7919 + 17);
    const cmm = cell / mmU(), minC = params.min / cmm, maxC = params.max / cmm, d = spacingMM(params) / cmm;
    const P = Math.max(0, params.follow) * d * 0.9;
    const seeds = [];
    const free = (c) => c >= 0 && c < n && !bar[c];
    const cellAt = (x, y) => Math.min(H - 1, Math.max(0, Math.floor(y / cell))) * W + Math.min(W - 1, Math.max(0, Math.floor(x / cell)));
    // the free cell nearest c (a key place dropped on a river)
    const nearFree = (c) => {
      if (free(c)) return c;
      const x0 = c % W, y0 = (c / W) | 0;
      for (let r = 1; r < 40; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = x0 + dx, y = y0 + dy;
        if (x >= 0 && y >= 0 && x < W && y < H && free(y * W + x)) return y * W + x;
      }
      return -1;
    };
    const far = (c, m) => { const x = c % W, y = (c / W) | 0; return seeds.every((s) => Math.hypot((s.c % W) - x, ((s.c / W) | 0) - y) >= m); };
    for (const k of doc.areas.keys) { const c = nearFree(cellAt(k.x, k.y)); if (c >= 0 && far(c, 1)) seeds.push(k.size && KEY_SIZE[k.size] ? { c, key: k.id, size: k.size } : { c, key: k.id }); }
    // patches of one ground and level big enough to be an area of their own
    {
      const keep = (i) => !bar[i];
      keep.same = (i, j) => G.cls[i] === G.cls[j] && G.lvl[i] === G.lvl[j];
      const { comp, list } = components(G, keep), pl = new Int32Array(n);
      for (let i = 0; i < n; i++) pl[i] = comp[i] < 0 ? BLOCK : comp[i];
      const st = rasterStats(G, pl, list.length);
      st.map((s, id) => ({ s, id })).filter(({ s, id }) => s.n && s.clear >= minC * 0.95 && (G.cls[list[id][0]] !== OPEN || G.lvl[list[id][0]] > 0))
        .sort((a, b) => b.s.n - a.s.n)
        .forEach(({ s }) => { if (far(s.bi, d * 0.7)) seeds.push({ c: s.bi }); });
    }
    // an even fill: candidates on a jittered grid in random order, each kept if far enough from the rest
    {
      const step = d / 3, cand = [];
      for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) {
        const cx = Math.floor(x + (rnd() - 0.5) * step), cy = Math.floor(y + (rnd() - 0.5) * step);
        if (cx >= 0 && cy >= 0 && cx < W && cy < H) cand.push(cy * W + cx);
      }
      for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [cand[i], cand[j]] = [cand[j], cand[i]]; }
      for (const c of cand) if (free(c) && far(c, d * 0.92)) seeds.push({ c });
    }
    let g, stats, rounds = 0;
    for (; rounds < ROUNDS; rounds++) {
      yield;
      g = grow(G, seeds, P);
      stats = rasterStats(G, g.label, seeds.length);
      const nb = touching(G, g.label), drop = new Set(), add = [];
      let moved = 0, changed = false;
      // too small: the smallest go first, and not two neighbours in one round
      const small = seeds.map((s, i) => i).filter((i) => !seeds[i].key && (!stats[i].n || stats[i].clear < minC)).sort((a, b) => (stats[a].clear || 0) - (stats[b].clear || 0));
      for (const i of small) {
        if ([...(nb.get(i) || [])].some((j) => drop.has(j))) continue;
        // an area with no neighbours (shut in by water) stays: there is nothing to give it to
        if (stats[i].n && !(nb.get(i) || new Set()).size) continue;
        drop.add(i); changed = true;
      }
      seeds.forEach((s, i) => {
        const t = stats[i];
        if (drop.has(i) || !t.n) return;
        // too wide: two seeds a quarter of the way along the long axis each side of the middle, if each half could
        // hold the clear space (a long thin area would only make two too small ones)
        const sMax = seedMax(s, maxC);
        if (t.across > sMax && t.across / 2 >= minC * 0.9 && t.n >= 1.1 * Math.PI * minC * minC * 0.25 * 2) {
          const q = t.across / 4, a = cellAt((t.cx + t.ux * q + 0.5) * cell, (t.cy + t.uy * q + 0.5) * cell), b = cellAt((t.cx - t.ux * q + 0.5) * cell, (t.cy - t.uy * q + 0.5) * cell);
          if (s.key) { if (free(b)) add.push({ c: b }); }
          else { if (free(a)) s.c = a; if (free(b)) add.push({ c: b }); }
          changed = true;
          return;
        }
        if (s.key) return;
        // the middle: the centroid if it is in the area, else the middle of its clear space
        const cc = Math.round(t.cy) * W + Math.round(t.cx), to = g.label[cc] === i ? cc : t.bi;
        if (to !== s.c) { moved += Math.hypot((to % W) - (s.c % W), ((to / W) | 0) - ((s.c / W) | 0)); s.c = to; }
      });
      // ground no seed reached (shut in by rivers): a seed for each piece that can hold an area
      {
        const keep = (i) => g.label[i] === FREE;
        keep.same = () => true;
        const { list } = components(G, keep);
        for (const cells of list) if (cells.length * 4 >= minC * minC) { add.push({ c: cells[(cells.length / 2) | 0] }); changed = true; }
      }
      const next = seeds.filter((s, i) => !drop.has(i)).concat(add);
      seeds.length = 0; seeds.push(...next);
      if (!changed && moved < Math.max(1, seeds.length * 0.3)) { g = grow(G, seeds, P); stats = rasterStats(G, g.label, seeds.length); rounds++; break; }
    }
    if (rounds >= ROUNDS) { g = grow(G, seeds, P); stats = rasterStats(G, g.label, seeds.length); }
    /* The counters must fit: an area still without the clear space goes, all at once, and its ground goes to its
       neighbours (they may come out wider than the range: that is flagged, not forced). */
    for (let k = 0; k < 3; k++) {
      const keepS = seeds.filter((s, i) => s.key || (stats[i].n && stats[i].clear >= minC));
      if (keepS.length === seeds.length) break;
      seeds.length = 0; seeds.push(...keepS);
      g = grow(G, seeds, P); stats = rasterStats(G, g.label, seeds.length);
    }
    /* Then each area still too wide is tried split in two, its seeds a quarter of the way along its long axis and
       a third of the way, and the split is kept only if no area comes out too small. */
    const wide = seeds.map((s, i) => i).filter((i) => stats[i].n && stats[i].across > seedMax(seeds[i], maxC)).sort((a, b) => stats[b].across - stats[a].across).slice(0, 16);
    const at = new Map(wide.map((i) => [seeds[i], stats[i]]));
    for (const s of at.keys()) {
      const t = at.get(s);
      for (const f of [4, 3]) {
        const q = t.across / f, a = cellAt((t.cx + t.ux * q + 0.5) * cell, (t.cy + t.uy * q + 0.5) * cell), b = cellAt((t.cx - t.ux * q + 0.5) * cell, (t.cy - t.uy * q + 0.5) * cell);
        if (!free(a) || !free(b)) continue;
        // a key place keeps its seed; the new one goes to whichever end is further from it
        const dk = (c) => Math.hypot((c % W) - (s.c % W), ((c / W) | 0) - ((s.c / W) | 0));
        const trial = s.key ? seeds.concat([{ c: dk(a) > dk(b) ? a : b }]) : seeds.map((x) => (x === s ? { c: a } : x)).concat([{ c: b }]);
        yield;
        const tg = grow(G, trial, P), ts = rasterStats(G, tg.label, trial.length);
        if (ts.every((x, i) => trial[i].key || !x.n || x.clear >= minC)) {
          seeds.length = 0; seeds.push(...trial);
          g = tg; stats = ts;
          break;
        }
      }
    }
    return { seeds, label: g.label, rounds };
  }

  /* ---------- 5. the outline ---------- */
  // every cell gets an area: barrier cells and pieces no seed reached go to the area nearest them (a river's
  // border runs down its middle), large water stays water (its own areas, marked water)
  function settle(G, label, seedCount, minC) {
    const { W, H, cls } = G, n = W * H, out = Int32Array.from(label);
    const water = [];
    {
      const keep = (i) => cls[i] === WATER;
      keep.same = () => true;
      const { list } = components(G, keep);
      for (const cells of list) {
        if (cells.length < minC * minC * 0.5) continue;
        const id = seedCount + water.length;
        water.push(id);
        for (const i of cells) out[i] = id;
      }
    }
    // multi-source BFS from every labelled cell into the rest
    const q = new Int32Array(n);
    let h = 0, t = 0;
    for (let i = 0; i < n; i++) if (out[i] >= 0) q[t++] = i;
    while (h < t) {
      const i = q[h++], x = i % W, y = (i / W) | 0, l = out[i];
      if (x > 0 && out[i - 1] < 0) { out[i - 1] = l; q[t++] = i - 1; }
      if (x < W - 1 && out[i + 1] < 0) { out[i + 1] = l; q[t++] = i + 1; }
      if (y > 0 && out[i - W] < 0) { out[i - W] = l; q[t++] = i - W; }
      if (y < H - 1 && out[i + W] < 0) { out[i + W] = l; q[t++] = i + W; }
    }
    // no checkerboard corners (two areas touching at a point), and every area in one piece
    for (let pass = 0; pass < 4; pass++) {
      let fixed = 0;
      for (let y = 0; y < H - 1; y++)
        for (let x = 0; x < W - 1; x++) {
          const i = y * W + x, a = out[i], b = out[i + 1], c = out[i + W], d = out[i + W + 1];
          if (a === d && b === c && a !== b) { out[i + 1] = a; fixed++; }
        }
      const keep = () => true;
      keep.same = (i, j) => out[i] === out[j];
      const { comp, list } = components(G, keep), biggest = new Map();
      list.forEach((cells, id) => { const l = out[cells[0]], b = biggest.get(l); if (b === undefined || list[b].length < cells.length) biggest.set(l, id); });
      list.forEach((cells, id) => {
        if (biggest.get(out[cells[0]]) === id) return;
        // a stray piece joins the area it borders most
        const votes = new Map();
        for (const i of cells) {
          const x = i % W, y = (i / W) | 0;
          for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && comp[j] !== id) votes.set(out[j], (votes.get(out[j]) || 0) + 1);
        }
        let best = null, bv = -1;
        for (const [l, v] of votes) if (v > bv) { bv = v; best = l; }
        if (best !== null) { for (const i of cells) out[i] = best; fixed++; }
      });
      if (!fixed) break;
    }
    return { label: out, water: new Set(water) };
  }

  // Douglas–Peucker on [[x, y], …]
  function simplify(pts, eps) {
    const n = pts.length;
    if (n < 3) return pts.slice();
    const keep = new Uint8Array(n), stack = [0, n - 1];
    keep[0] = keep[n - 1] = 1;
    while (stack.length) {
      const b = stack.pop(), a = stack.pop(), [ax, ay] = pts[a], dx = pts[b][0] - ax, dy = pts[b][1] - ay, L = Math.hypot(dx, dy);
      let best = -1, bd = eps;
      for (let i = a + 1; i < b; i++) {
        const dd = L > 1e-9 ? Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
        if (dd > bd) { bd = dd; best = i; }
      }
      if (best >= 0) { keep[best] = 1; stack.push(a, best, best, b); }
    }
    return pts.filter((_, i) => keep[i]);
  }
  /* The borders between areas from the label raster. Corners of the cell lattice where three or more areas meet
     (the sheet's outside counts as one) or on the sheet's own corners are the map's corners; the cell edges
     between two of them are one border. */
  function outline(doc, G, label) {
    const { W, H, cell } = G, CW = W + 1;
    const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? null : label[y * W + x]);
    // the lattice edges from corner (x, y): 0 east, 1 south, 2 west, 3 north; boundary if the two cells differ
    const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
    const sides = (x, y, dir) => {
      // [left, right] seen walking from (x, y) along dir, y down
      if (dir === 0) return [at(x, y - 1), at(x, y)];
      if (dir === 1) return [at(x, y), at(x - 1, y)];
      if (dir === 2) return [at(x - 1, y), at(x - 1, y - 1)];
      return [at(x - 1, y - 1), at(x, y - 1)];
    };
    const isB = (x, y, dir) => { const nx = x + DX[dir], ny = y + DY[dir]; if (nx < 0 || ny < 0 || nx > W || ny > H) return false; const [l, r] = sides(x, y, dir); return l !== r; };
    const junction = new Uint8Array(CW * (H + 1));
    for (let y = 0; y <= H; y++)
      for (let x = 0; x <= W; x++) {
        const s = new Set([at(x - 1, y - 1), at(x, y - 1), at(x - 1, y), at(x, y)]);
        let deg = 0;
        for (let d = 0; d < 4; d++) if (isB(x, y, d)) deg++;
        if ((s.size >= 3 && deg) || (deg && deg !== 2) || ((x === 0 || x === W) && (y === 0 || y === H))) junction[y * CW + x] = 1;
      }
    // visited lattice edges, by (corner, dir) for east and south from the lower corner
    const seen = new Uint8Array(CW * (H + 1) * 2);
    const eKey = (x, y, dir) => (dir === 0 ? (y * CW + x) * 2 : dir === 1 ? (y * CW + x) * 2 + 1 : dir === 2 ? (y * CW + x - 1) * 2 : ((y - 1) * CW + x) * 2 + 1);
    const pos = (x, y) => [Math.min(doc.width, x * cell), Math.min(doc.height, y * cell)];
    const corners = new Map(), chains = [];
    const cornerId = (x, y) => { const k = y * CW + x; if (!corners.has(k)) corners.set(k, { id: corners.size + 1, x, y }); return corners.get(k).id; };
    const walk = (x0, y0, dir0) => {
      const [l, r] = sides(x0, y0, dir0), pts = [[x0, y0]];
      let x = x0, y = y0, dir = dir0;
      for (;;) {
        seen[eKey(x, y, dir)] = 1;
        x += DX[dir]; y += DY[dir];
        pts.push([x, y]);
        if (junction[y * CW + x] || (x === x0 && y === y0)) break;
        // the other boundary edge at this corner (not back the way we came)
        let nd = -1;
        for (let d = 0; d < 4; d++) if (d !== ((dir + 2) & 3) && isB(x, y, d) && !seen[eKey(x, y, d)]) { nd = d; break; }
        if (nd < 0) break;
        dir = nd;
      }
      return { l, r, pts };
    };
    for (let y = 0; y <= H; y++)
      for (let x = 0; x <= W; x++) {
        if (!junction[y * CW + x]) continue;
        for (let d = 0; d < 4; d++) if (isB(x, y, d) && !seen[eKey(x, y, d)]) chains.push(walk(x, y, d));
      }
    // closed loops with no corner on them (an area inside another): start anywhere
    for (let y = 0; y <= H; y++)
      for (let x = 0; x <= W; x++)
        for (const d of [0, 1]) if (isB(x, y, d) && !seen[eKey(x, y, d)]) { junction[y * CW + x] = 1; chains.push(walk(x, y, d)); }
    const eps = 0.2 * mmU();
    const borders = chains.map((c, i) => {
      const a = c.pts[0], b = c.pts[c.pts.length - 1];
      let P = c.pts.map(([x, y]) => pos(x, y));
      // along the sheet edge the line stays straight; elsewhere smooth the cell steps away, ends fixed
      if (c.l !== null && c.r !== null) {
        for (let it = 0; it < 8; it++) {
          const Q = P.map((p) => p.slice());
          for (let k = 1; k < P.length - 1; k++) { Q[k][0] = (P[k - 1][0] + 2 * P[k][0] + P[k + 1][0]) / 4; Q[k][1] = (P[k - 1][1] + 2 * P[k][1] + P[k + 1][1]) / 4; }
          P = Q;
        }
      }
      P = simplify(P, eps).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
      return { id: i + 1, a: cornerId(a[0], a[1]), b: cornerId(b[0], b[1]), l: c.l, r: c.r, pts: P };
    });
    return {
      corners: [...corners.values()].map((c) => { const [x, y] = pos(c.x, c.y); return { id: c.id, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }; }),
      borders,
    };
  }

  /* ---------- areas as polygons ---------- */
  // the rings round area id (its borders put end to end, the area on the left), each [[x, y], …] not closed
  function rings(A, id) {
    const parts = [];
    for (const b of A.borders) {
      if (b.l === id) parts.push({ from: b.a, to: b.b, pts: b.pts });
      if (b.r === id) parts.push({ from: b.b, to: b.a, pts: b.pts.slice().reverse() });
    }
    const byFrom = new Map();
    for (const p of parts) (byFrom.get(p.from) || byFrom.set(p.from, []).get(p.from)).push(p);
    const used = new Set(), out = [];
    for (const p0 of parts) {
      if (used.has(p0)) continue;
      const ring = [];
      let p = p0;
      while (p && !used.has(p)) {
        used.add(p);
        for (let i = 0; i < p.pts.length - 1; i++) ring.push(p.pts[i]);
        p = (byFrom.get(p.to) || []).find((q) => !used.has(q));
      }
      if (ring.length >= 3) out.push(ring);
    }
    return out;
  }
  const segD = (px, py, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(px - a[0] - dx * t, py - a[1] - dy * t);
  };
  const inRings = (R, x, y) => { let c = false; for (const P of R) if (inPoly(P, x, y)) c = !c; return c; };
  function edgeDist(R, x, y) {
    let d = Infinity;
    for (const P of R) for (let i = 0; i < P.length; i++) { const v = segD(x, y, P[i], P[(i + 1) % P.length]); if (v < d) d = v; }
    return d;
  }
  /* An area's size on paper: clear (mm), the diameter of the largest circle inside it, with its middle (x, y);
     across (mm), the most it measures from one side to the other. */
  function measure(A, id) {
    const R = rings(A, id), mm = mmU();
    if (!R.length) return { clear: 0, across: 0, x: 0, y: 0, area: 0 };
    const all = R.flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    let best = { d: -1, x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, step = Math.max(mm, Math.max(x1 - x0, y1 - y0) / 32);
    for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) {
      if (!inRings(R, x, y)) continue;
      const d = edgeDist(R, x, y);
      if (d > best.d) best = { d, x, y };
    }
    for (let k = 0; k < 3; k++) {
      step /= 3;
      const c = best;
      for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) {
        const x = c.x + i * step, y = c.y + j * step;
        if (!inRings(R, x, y)) continue;
        const d = edgeDist(R, x, y);
        if (d > best.d) best = { d, x, y };
      }
    }
    let across = 0;
    const hull = all.length > 400 ? all.filter((_, i) => i % Math.ceil(all.length / 400) === 0) : all;
    for (let i = 0; i < hull.length; i++) for (let j = i + 1; j < hull.length; j++) { const v = Math.hypot(hull[i][0] - hull[j][0], hull[i][1] - hull[j][1]); if (v > across) across = v; }
    let area = 0;
    for (const P of R) for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; area += p[0] * q[1] - q[0] * p[1]; }
    return { clear: (2 * Math.max(0, best.d)) / mm, across: across / mm, x: best.x, y: best.y, area: Math.abs(area / 2) / (mm * mm) };
  }
  // numbers in reading order: rows about half an area tall, left to right
  function number(A) {
    const land = A.list.filter((a) => !a.water), row = spacingMM(A.params) * mmU() * 0.5;
    land.sort((a, b) => Math.floor(a.y / row) - Math.floor(b.y / row) || a.x - b.x);
    land.forEach((a, i) => { a.n = i + 1; });
    for (const a of A.list) if (a.water) delete a.n;
  }
  // every area's clear space and width, and whether it fits the size range
  function check(doc) {
    const A = doc.areas, p = A.params, out = [];
    for (const a of A.list) {
      if (a.water) continue;
      const m = measure(A, a.id);
      out.push(Object.assign({ id: a.id, n: a.n }, m, { small: m.clear < p.min - 0.5, big: m.across > p.max + 0.5 }));
    }
    return out;
  }

  /* ---------- making the areas ---------- */
  const generate = (...args) => complete(generateSteps(...args));
  function* generateSteps(doc, opt = {}) {
    const t0 = Date.now(), A = doc.areas || (doc.areas = blankAreas()), params = Object.assign({}, PARAMS, A.params);
    const cell = (opt.cellMM || CELL_MM) * mmU(), G = ground(doc, cell);
    const lay = yield* layoutSteps(doc, G, params);
    yield;
    const minC = params.min / (cell / mmU());
    const { label, water } = settle(G, lay.label, lay.seeds.length, minC);
    const o = outline(doc, G, label);
    // compact ids: 1, 2, 3 … in the order they appear in the borders
    const ids = new Map(), idOf = (l) => (l === null ? null : ids.get(l) || ids.set(l, ids.size + 1).get(l));
    for (const b of o.borders) { b.l = idOf(b.l); b.r = idOf(b.r); }
    const back = new Map([...ids].map(([l, id]) => [id, l]));
    A.params = params;
    A.corners = o.corners;
    A.borders = o.borders;
    A.list = [...ids.values()].map((id) => Object.assign({ id, n: 0, x: 0, y: 0 }, water.has(back.get(id)) ? { water: true } : {}));
    if (params.minBorder > 0) collapseShortBorders(doc, params.minBorder);
    for (const a of A.list) { const m = measure(A, a.id); a.x = Math.round(m.x * 10) / 10; a.y = Math.round(m.y * 10) / 10; }
    number(A);
    A.made = [doc.width, doc.height];
    delete A.edited;
    return { areas: A.list.filter((a) => !a.water).length, rounds: lay.rounds, ms: Date.now() - t0 };
  }

  /* ---------- editing by hand ---------- */
  const round1 = (v) => Math.round(v * 10) / 10;
  const cornerById = (A, id) => A.corners.find((c) => c.id === id) || null;
  const areaById = (A, id) => A.list.find((a) => a.id === id) || null;
  const borderById = (A, id) => A.borders.find((b) => b.id === id) || null;
  function borderLength(b) {
    if (!b || !b.pts || b.pts.length < 2) return 0;
    let len = 0;
    for (let i = 1; i < b.pts.length; i++) len += Math.hypot(b.pts[i][0] - b.pts[i - 1][0], b.pts[i][1] - b.pts[i - 1][1]);
    return len;
  }
  const borderLengthMM = (b) => borderLength(b) / mmU();
  const isSheetEdgeX = (c, W) => (c.x < 0.5 ? 0 : c.x > W - 0.5 ? W : null);
  const isSheetEdgeY = (c, H) => (c.y < 0.5 ? 0 : c.y > H - 0.5 ? H : null);
  const isSheetCorner = (c, W, H) => isSheetEdgeX(c, W) !== null && isSheetEdgeY(c, H) !== null;
  // the corner within tol of (x, y), or null
  function cornerAt(doc, x, y, tol) {
    let best = null, bd = tol;
    for (const c of (doc.areas && doc.areas.corners) || []) { const d = Math.hypot(c.x - x, c.y - y); if (d < bd) { bd = d; best = c; } }
    return best;
  }
  // the nearest internal border within tol of (x, y), plus closest point and arc-length parameter t (0..1)
  function borderAt(doc, x, y, tol) {
    const A = doc.areas;
    if (!A) return null;
    let best = null, bd = tol;
    for (const b of A.borders) {
      if (b.l === null || b.r === null || !b.pts || b.pts.length < 2) continue;
      const n = MM.nearestOnPath(b.pts, x, y);
      if (n && n.d < bd) {
        bd = n.d;
        const cum = MM.cumLen(b.pts), L = cum[cum.length - 1] || 1;
        const s = (cum[n.idx] + (cum[n.idx + 1] - cum[n.idx]) * n.t) / L;
        best = { border: b, d: n.d, x: n.x, y: n.y, idx: n.idx, t: s };
      }
    }
    return best;
  }
  // the area at (x, y), or null
  function areaAt(doc, x, y) {
    const A = doc.areas;
    if (!A) return null;
    for (const a of A.list) if (inRings(rings(A, a.id), x, y)) return a;
    return null;
  }
  // the areas that share a border with id
  function neighbours(A, id) {
    const s = new Set();
    for (const b of A.borders) { if (b.l === id && b.r !== null) s.add(b.r); if (b.r === id && b.l !== null) s.add(b.l); }
    s.delete(id);
    return [...s].map((n) => areaById(A, n)).filter(Boolean);
  }
  /* Dragging a corner: returns move(x, y), which puts the corner at (x, y) and bends its borders to follow, most
     near the corner and not at all at their other end (worked from the lines as they were when the drag began). */
  function dragCorner(doc, id) {
    const A = doc.areas, c = cornerById(A, id);
    if (!c) return () => {};
    const x0 = c.x, y0 = c.y, W = doc.width, H = doc.height, own = A.borders.filter((b) => b.a === id || b.b === id).map((b) => ({ b, pts: b.pts.map((p) => p.slice()) }));
    // a corner on the sheet's edge slides along it; one on the sheet's corner stays
    const onX = x0 < 0.5 ? 0 : x0 > W - 0.5 ? W : null, onY = y0 < 0.5 ? 0 : y0 > H - 0.5 ? H : null;
    return (x, y) => {
      x = onX ?? Math.max(0, Math.min(W, x)); y = onY ?? Math.max(0, Math.min(H, y));
      const dx = x - x0, dy = y - y0;
      c.x = Math.round(x * 10) / 10; c.y = Math.round(y * 10) / 10;
      for (const { b, pts } of own) {
        const cum = MM.cumLen(pts), L = cum[cum.length - 1] || 1, closed = b.a === b.b;
        b.pts = pts.map((p, i) => {
          let w = 0;
          if (closed) w = Math.max(0, 1 - 2 * Math.min(cum[i], L - cum[i]) / L);
          else if (b.a === id) w = 1 - cum[i] / L;
          else w = cum[i] / L;
          return [Math.round((p[0] + dx * w) * 10) / 10, Math.round((p[1] + dy * w) * 10) / 10];
        });
      }
      A.edited = true;
    };
  }
  // after a corner drag: the areas round it get their clear space found again
  function cornerDone(doc, id) {
    const A = doc.areas, near = new Set();
    for (const b of A.borders) if (b.a === id || b.b === id) { if (b.l !== null) near.add(b.l); if (b.r !== null) near.add(b.r); }
    for (const aid of near) { const a = areaById(A, aid), m = measure(A, aid); if (a) { a.x = round1(m.x); a.y = round1(m.y); } }
    if (MM.AreaTerrain) MM.AreaTerrain.sync(doc);
  }
  // subdivide a polyline so it has enough interior vertices to bend smoothly
  function subdivideForBend(pts) {
    const out = pts.map((p) => p.slice());
    if (out.length < 2) return out;
    const cum = MM.cumLen(out), L = cum[cum.length - 1] || 0;
    const targetSeg = Math.max(8, Math.min(20, Math.round(L / (4 * mmU()))));
    if (out.length >= targetSeg + 1) return out;
    const dense = [];
    for (let i = 0; i <= targetSeg; i++) {
      const s = (L * i) / targetSeg;
      let j = 0;
      while (j < cum.length - 2 && cum[j + 1] < s) j++;
      const d = cum[j + 1] - cum[j] || 1, u = (s - cum[j]) / d;
      dense.push([out[j][0] + (out[j + 1][0] - out[j][0]) * u, out[j][1] + (out[j + 1][1] - out[j][1]) * u]);
    }
    return dense;
  }
  /* Smoothly bend a border's interior points toward (px, py) with raised-cosine falloff to 0 at both corners.
     Optional `from` ({ pts, t0, ox, oy }) lets an interactive drag track the cursor from the border's original shape. */
  function bendBorder(doc, id, px, py, from) {
    const A = doc.areas, b = borderById(A, id);
    if (!b || !b.pts || b.pts.length < 2) return false;
    const W = doc.width, H = doc.height;
    const src = subdivideForBend(from ? from.pts : b.pts);
    const cum = MM.cumLen(src), L = cum[cum.length - 1] || 1;
    let u0, dx, dy;
    if (from) {
      u0 = from.t0;
      dx = px - from.ox;
      dy = py - from.oy;
    } else {
      const n = MM.nearestOnPath(src, px, py);
      if (!n) return false;
      u0 = (cum[n.idx] + (cum[n.idx + 1] - cum[n.idx]) * n.t) / L;
      dx = px - n.x;
      dy = py - n.y;
    }
    u0 = Math.max(0.15, Math.min(0.85, u0));
    b.pts = src.map((p, i) => {
      if (i === 0 || i === src.length - 1) return [round1(p[0]), round1(p[1])];
      const u = cum[i] / L;
      const s = u <= u0 ? u / u0 : (1 - u) / (1 - u0);
      const w = 0.5 - 0.5 * Math.cos(Math.PI * s);
      const nx = Math.max(0, Math.min(W, p[0] + dx * w));
      const ny = Math.max(0, Math.min(H, p[1] + dy * w));
      return [round1(nx), round1(ny)];
    });
    A.edited = true;
    return true;
  }
  function borderDone(doc, id) {
    const A = doc.areas, b = borderById(A, id);
    if (!b) return;
    for (const aid of [b.l, b.r]) {
      if (aid === null) continue;
      const a = areaById(A, aid), m = measure(A, aid);
      if (a) { a.x = round1(m.x); a.y = round1(m.y); }
    }
    if (MM.AreaTerrain) MM.AreaTerrain.sync(doc);
  }
  // remove degree-0 corners and merge degree-2 corners sitting between two borders of the same two areas
  function cleanupTopology(A, W, H) {
    for (let again = true; again;) {
      again = false;
      const at = new Map();
      for (const b of A.borders) for (const e of b.a === b.b ? [b.a] : [b.a, b.b]) (at.get(e) || at.set(e, []).get(e)).push(b);
      for (const c of A.corners.slice()) {
        const bs = at.get(c.id) || [];
        if (!bs.length) { A.corners = A.corners.filter((q) => q !== c); continue; }
        if (bs.length !== 2) continue;
        if (W && H && isSheetCorner(c, W, H)) continue;
        const [p, q] = bs;
        if (p === q || p.a === p.b || q.a === q.b) continue;
        // both in the same direction through c: p ends at c, q starts there
        const P = p.b === c.id ? p : { a: p.b, b: p.a, l: p.r, r: p.l, pts: p.pts.slice().reverse() };
        const Q = q.a === c.id ? q : { a: q.b, b: q.a, l: q.r, r: q.l, pts: q.pts.slice().reverse() };
        if (P.l !== Q.l || P.r !== Q.r) continue;
        Object.assign(p, { a: P.a, b: Q.b, l: P.l, r: P.r, pts: P.pts.concat(Q.pts.slice(1)) });
        A.borders = A.borders.filter((b) => b !== q);
        A.corners = A.corners.filter((k) => k !== c);
        again = true;
        break;
      }
    }
  }
  // move one end of border b smoothly to (tx, ty) while keeping its other end fixed
  function shiftBorderEnd(b, cid, tx, ty) {
    if (b.a === b.b || !b.pts || b.pts.length < 2) return;
    const isStart = b.a === cid;
    const p0 = isStart ? b.pts[0] : b.pts[b.pts.length - 1];
    const dx = tx - p0[0], dy = ty - p0[1];
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return;
    const cum = MM.cumLen(b.pts), L = cum[cum.length - 1] || 1;
    b.pts = b.pts.map((p, i) => {
      const w = isStart ? 1 - cum[i] / L : cum[i] / L;
      return [round1(p[0] + dx * w), round1(p[1] + dy * w)];
    });
    if (isStart) b.pts[0] = [tx, ty];
    else b.pts[b.pts.length - 1] = [tx, ty];
  }
  /* Collapse an internal border into a single corner (4-way+ junction). Keeps sheet corners fixed and edge corners
     on the sheet edge. Refuses closed loops, sheet-edge borders, duplicate-endpoint lenses, or collapses that leave
     an affected area degenerate. */
  function collapseBorder(doc, id, opt = {}) {
    const A = doc.areas, b = borderById(A, id);
    if (!b || b.a === b.b || b.l === null || b.r === null) return false;
    const W = doc.width, H = doc.height;
    const cA = cornerById(A, b.a), cB = cornerById(A, b.b);
    if (!cA || !cB) return false;
    // refuse another border sharing the same two endpoints (would turn into a pinched loop)
    if (A.borders.some((o) => o !== b && ((o.a === cA.id && o.b === cB.id) || (o.a === cB.id && o.b === cA.id)))) return false;
    const ax = isSheetEdgeX(cA, W), ay = isSheetEdgeY(cA, H);
    const bx = isSheetEdgeX(cB, W), by = isSheetEdgeY(cB, H);
    const cornerA = ax !== null && ay !== null, cornerB = bx !== null && by !== null;
    const edgeA = ax !== null || ay !== null, edgeB = bx !== null || by !== null;
    if (cornerA && cornerB) return false;
    if (edgeA && edgeB) {
      const sameEdge = (ax !== null && ax === bx) || (ay !== null && ay === by);
      if (!sameEdge) return false;
    }
    let tx, ty;
    if (cornerA) { tx = cA.x; ty = cA.y; }
    else if (cornerB) { tx = cB.x; ty = cB.y; }
    else if (edgeA && !edgeB) { tx = cA.x; ty = cA.y; }
    else if (edgeB && !edgeA) { tx = cB.x; ty = cB.y; }
    else {
      tx = ax ?? bx ?? (cA.x + cB.x) / 2;
      ty = ay ?? by ?? (cA.y + cB.y) / 2;
    }
    tx = round1(Math.max(0, Math.min(W, tx)));
    ty = round1(Math.max(0, Math.min(H, ty)));
    const affected = new Set([b.l, b.r]);
    for (const o of A.borders) if (o.a === cA.id || o.b === cA.id || o.a === cB.id || o.b === cB.id) { if (o.l !== null) affected.add(o.l); if (o.r !== null) affected.add(o.r); }
    // snapshot for rollback if validation fails
    const saveCorners = A.corners.map((c) => Object.assign({}, c));
    const saveBorders = A.borders.map((o) => Object.assign({}, o, { pts: o.pts.map((p) => p.slice()) }));
    const keepC = cornerById(A, cA.id);
    keepC.x = tx; keepC.y = ty;
    A.borders = A.borders.filter((o) => o !== b);
    A.corners = A.corners.filter((c) => c.id !== cB.id);
    for (const o of A.borders) {
      if (o.a === cB.id) { o.a = cA.id; shiftBorderEnd(o, cA.id, tx, ty); }
      else if (o.b === cB.id) { o.b = cA.id; shiftBorderEnd(o, cA.id, tx, ty); }
      else if (o.a === cA.id || o.b === cA.id) shiftBorderEnd(o, cA.id, tx, ty);
    }
    cleanupTopology(A, W, H);
    // verify every affected area still has valid polygon ring(s) and non-degenerate area
    for (const aid of affected) {
      if (!areaById(A, aid)) continue;
      const R = rings(A, aid);
      if (!R.length || R.some((r) => r.length < 3)) { A.corners = saveCorners; A.borders = saveBorders; return false; }
      const m = measure(A, aid);
      if (!(m.area > 1)) { A.corners = saveCorners; A.borders = saveBorders; return false; }
    }
    if (opt.measureAreas !== false) {
      for (const aid of affected) { const a = areaById(A, aid), m = measure(A, aid); if (a) { a.x = round1(m.x); a.y = round1(m.y); } }
    }
    if (opt.markEdited !== false) A.edited = true;
    if (opt.syncTerrain !== false && MM.AreaTerrain) MM.AreaTerrain.sync(doc);
    return true;
  }
  // collapse internal land-land borders shorter than minMM (in mm), shortest first, deterministically
  function collapseShortBorders(doc, minMM) {
    if (!(minMM > 0)) return 0;
    const A = doc.areas, minLen = minMM * mmU(), skipped = new Set();
    let count = 0;
    for (;;) {
      let shortest = null, sl = minLen;
      for (const b of A.borders) {
        if (skipped.has(b.id) || b.l === null || b.r === null || b.a === b.b) continue;
        const la = areaById(A, b.l), ra = areaById(A, b.r);
        if (!la || !ra || la.water || ra.water) continue;
        const L = borderLength(b);
        if (L < sl - 1e-6 || (Math.abs(L - sl) <= 1e-6 && shortest && b.id < shortest.id)) { sl = L; shortest = b; }
      }
      if (!shortest) break;
      if (collapseBorder(doc, shortest.id, { markEdited: false, measureAreas: false, syncTerrain: false })) count++;
      else skipped.add(shortest.id);
    }
    return count;
  }
  /* Merge area gone into area keep: the borders between them go, gone's other borders become keep's, and a corner
     left between just two borders of the same two areas joins them into one. keep keeps its number. */
  function merge(doc, keep, gone) {
    const A = doc.areas, K = areaById(A, keep), G = areaById(A, gone);
    if (!K || !G || keep === gone || K.water || G.water) return false;
    A.borders = A.borders.filter((b) => !((b.l === keep && b.r === gone) || (b.l === gone && b.r === keep)));
    for (const b of A.borders) { if (b.l === gone) b.l = keep; if (b.r === gone) b.r = keep; }
    A.list = A.list.filter((a) => a.id !== gone);
    cleanupTopology(A, doc.width, doc.height);
    const m = measure(A, keep);
    K.x = round1(m.x); K.y = round1(m.y);
    if (A.terrain && A.terrain.by) delete A.terrain.by[gone];
    if (MM.AreaTerrain) MM.AreaTerrain.sync(doc);
    A.edited = true;
    return true;
  }
  /* ---------- splitting an area ---------- */
  function segIntersect(a1, a2, b1, b2) {
    const dx1 = a2[0] - a1[0], dy1 = a2[1] - a1[1];
    const dx2 = b2[0] - b1[0], dy2 = b2[1] - b1[1];
    const denom = dx1 * dy2 - dy1 * dx2;
    if (Math.abs(denom) < 1e-9) return null;
    const dx = b1[0] - a1[0], dy = b1[1] - a1[1];
    const t = (dx * dy2 - dy * dx2) / denom;
    const u = (dx * dy1 - dy * dx1) / denom;
    if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
    const ct = Math.max(0, Math.min(1, t)), cu = Math.max(0, Math.min(1, u));
    return { t: ct, u: cu, x: a1[0] + dx1 * ct, y: a1[1] + dy1 * ct };
  }
  function pointAtLen(pts, cum, s) {
    const L = cum[cum.length - 1] || 0;
    s = Math.max(0, Math.min(L, s));
    let i = 0;
    while (i < cum.length - 2 && cum[i + 1] < s) i++;
    const seg = cum[i + 1] - cum[i] || 1, u = (s - cum[i]) / seg;
    return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u];
  }
  function slicePolyline(pts, cum, s1, s2) {
    const out = [pointAtLen(pts, cum, s1)];
    for (let i = 1; i < pts.length - 1; i++) if (cum[i] > s1 + 1e-4 && cum[i] < s2 - 1e-4) out.push(pts[i].slice());
    out.push(pointAtLen(pts, cum, s2));
    return out;
  }
  function cleanDupPts(pts) {
    const out = [];
    for (const p of pts) {
      const rp = [round1(p[0]), round1(p[1])];
      if (!out.length || Math.hypot(rp[0] - out[out.length - 1][0], rp[1] - out[out.length - 1][1]) > 0.05) out.push(rp);
    }
    return out.length >= 2 ? out : pts.slice(0, 2).map((p) => [round1(p[0]), round1(p[1])]);
  }
  function polySignedArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return a / 2;
  }
  // ordered border rings for area id (each entry is an array of { borderId, from, to, rev })
  function borderRings(A, id) {
    const parts = [];
    for (const b of A.borders) {
      if (b.l === id) parts.push({ borderId: b.id, from: b.a, to: b.b, rev: false });
      if (b.r === id) parts.push({ borderId: b.id, from: b.b, to: b.a, rev: true });
    }
    const byFrom = new Map();
    for (const p of parts) (byFrom.get(p.from) || byFrom.set(p.from, []).get(p.from)).push(p);
    const used = new Set(), out = [];
    for (const p0 of parts) {
      if (used.has(p0)) continue;
      const ring = [];
      let p = p0;
      while (p && !used.has(p)) {
        used.add(p);
        ring.push(p);
        p = (byFrom.get(p.to) || []).find((q) => !used.has(q));
      }
      if (ring.length) out.push(ring);
    }
    return out;
  }
  /* Split a land area into two valid areas along a polyline `cutPts` crossing its boundary.
     Returns the new area object, or null if `cutPts` doesn't cleanly divide the area. */
  function split(doc, areaId, cutPts) {
    const A = doc.areas, orig = areaById(A, areaId);
    if (!orig || orig.water || !Array.isArray(cutPts) || cutPts.length < 2) return null;
    const R = rings(A, areaId);
    const BR = borderRings(A, areaId);
    if (!R.length || !BR.length) return null;
    const ringOfBorder = new Map();
    BR.forEach((ring, ri) => ring.forEach((p) => ringOfBorder.set(p.borderId, ri)));
    const cutCum = MM.cumLen(cutPts), cutL = cutCum[cutCum.length - 1];
    if (cutL < mmU()) return null;
    const hits = [];
    for (const b of A.borders) {
      if (b.l !== areaId && b.r !== areaId) continue;
      const ri = ringOfBorder.get(b.id);
      if (ri === undefined) continue;
      const bCum = MM.cumLen(b.pts);
      for (let i = 0; i < cutPts.length - 1; i++) {
        for (let j = 0; j < b.pts.length - 1; j++) {
          const hit = segIntersect(cutPts[i], cutPts[i + 1], b.pts[j], b.pts[j + 1]);
          if (!hit) continue;
          const cutS = cutCum[i] + (cutCum[i + 1] - cutCum[i]) * hit.t;
          const borderDist = bCum[j] + (bCum[j + 1] - bCum[j]) * hit.u;
          hits.push({ cutS, x: hit.x, y: hit.y, borderId: b.id, segIdx: j, segT: hit.u, borderDist, ringIdx: ri });
        }
      }
    }
    hits.sort((a, b) => a.cutS - b.cutS);
    const uniq = [];
    for (const h of hits) {
      if (!uniq.length || Math.hypot(h.x - uniq[uniq.length - 1].x, h.y - uniq[uniq.length - 1].y) > 0.5) uniq.push(h);
    }
    if (uniq.length < 2) return null;
    // pick the longest consecutive pair along cutPts whose midpoint lies inside areaId on the same ring
    let bestPair = null, bestSpan = mmU();
    for (let i = 0; i < uniq.length - 1; i++) {
      const h1 = uniq[i], h2 = uniq[i + 1];
      if (h1.ringIdx !== h2.ringIdx) continue;
      const span = h2.cutS - h1.cutS;
      if (span <= bestSpan) continue;
      const mid = pointAtLen(cutPts, cutCum, (h1.cutS + h2.cutS) / 2);
      if (!inRings(R, mid[0], mid[1])) continue;
      bestSpan = span;
      bestPair = [h1, h2];
    }
    if (!bestPair) return null;
    const [h1, h2] = bestPair;
    // work on a cloned copy so any failed check leaves doc.areas untouched
    const saveCorners = A.corners.map((c) => Object.assign({}, c));
    const saveBorders = A.borders.map((o) => Object.assign({}, o, { pts: o.pts.map((p) => p.slice()) }));
    const saveList = A.list.map((a) => Object.assign({}, a));
    let nextCid = Math.max(0, ...A.corners.map((c) => c.id)) + 1;
    let nextBid = Math.max(0, ...A.borders.map((b) => b.id)) + 1;
    let nextAid = Math.max(0, ...A.list.map((a) => a.id)) + 1;
    const snapTol = Math.max(1.0, 0.2 * mmU());
    const splitBorderAt = (b, h) => {
      const cStart = cornerById(A, b.a), cEnd = cornerById(A, b.b);
      if (cStart && Math.hypot(h.x - cStart.x, h.y - cStart.y) <= snapTol) return cStart.id;
      if (cEnd && Math.hypot(h.x - cEnd.x, h.y - cEnd.y) <= snapTol) return cEnd.id;
      const cNew = { id: nextCid++, x: round1(h.x), y: round1(h.y) };
      A.corners.push(cNew);
      const pts1 = cleanDupPts(b.pts.slice(0, h.segIdx + 1).concat([[cNew.x, cNew.y]]));
      const pts2 = cleanDupPts([[cNew.x, cNew.y]].concat(b.pts.slice(h.segIdx + 1)));
      const b2 = { id: nextBid++, a: cNew.id, b: b.b, l: b.l, r: b.r, pts: pts2 };
      b.b = cNew.id;
      b.pts = pts1;
      A.borders.push(b2);
      return cNew.id;
    };
    let c1Id, c2Id;
    const b1Ref = borderById(A, h1.borderId), b2Ref = borderById(A, h2.borderId);
    if (!b1Ref || !b2Ref) return null;
    if (h1.borderId === h2.borderId) {
      const b = b1Ref;
      const [first, second, swapped] = h1.borderDist <= h2.borderDist ? [h1, h2, false] : [h2, h1, true];
      if (b.a === b.b) {
        // closed loop border: split into two open arcs joining the two new corners
        const pFirst = [round1(first.x), round1(first.y)], pSecond = [round1(second.x), round1(second.y)];
        const cStart = cornerById(A, b.a);
        const fId = cStart && Math.hypot(first.x - cStart.x, first.y - cStart.y) <= snapTol ? cStart.id : (A.corners.push({ id: nextCid, x: pFirst[0], y: pFirst[1] }), nextCid++);
        const sId = cStart && Math.hypot(second.x - cStart.x, second.y - cStart.y) <= snapTol ? cStart.id : (A.corners.push({ id: nextCid, x: pSecond[0], y: pSecond[1] }), nextCid++);
        if (fId === sId) { A.corners = saveCorners; A.borders = saveBorders; A.list = saveList; return null; }
        const cf = cornerById(A, fId), cs = cornerById(A, sId);
        const arc1 = cleanDupPts([[cf.x, cf.y]].concat(b.pts.slice(first.segIdx + 1, second.segIdx + 1), [[cs.x, cs.y]]));
        const arc2 = cleanDupPts([[cs.x, cs.y]].concat(b.pts.slice(second.segIdx + 1), b.pts.slice(1, first.segIdx + 1), [[cf.x, cf.y]]));
        const bOther = { id: nextBid++, a: sId, b: fId, l: b.l, r: b.r, pts: arc2 };
        b.a = fId; b.b = sId; b.pts = arc1;
        A.borders.push(bOther);
        c1Id = swapped ? sId : fId;
        c2Id = swapped ? fId : sId;
      } else {
        // split the later hit first so the earlier hit's segIdx stays valid
        const idSecond = splitBorderAt(b, second);
        const idFirst = splitBorderAt(b, first);
        c1Id = swapped ? idSecond : idFirst;
        c2Id = swapped ? idFirst : idSecond;
      }
    } else {
      c1Id = splitBorderAt(b1Ref, h1);
      c2Id = splitBorderAt(b2Ref, h2);
    }
    const c1 = cornerById(A, c1Id), c2 = cornerById(A, c2Id);
    if (!c1 || !c2 || c1Id === c2Id) { A.corners = saveCorners; A.borders = saveBorders; A.list = saveList; return null; }
    // find the two boundary arcs on the split ring between c1 and c2
    const BR2 = borderRings(A, areaId);
    const ring = BR2.find((r) => r.some((p) => p.from === c1Id) && r.some((p) => p.from === c2Id));
    if (!ring) { A.corners = saveCorners; A.borders = saveBorders; A.list = saveList; return null; }
    const i1 = ring.findIndex((p) => p.from === c1Id);
    const i2 = ring.findIndex((p) => p.from === c2Id);
    if (i1 < 0 || i2 < 0 || i1 === i2) { A.corners = saveCorners; A.borders = saveBorders; A.list = saveList; return null; }
    const arcA = [], arcB = [];
    for (let k = i1; k !== i2; k = (k + 1) % ring.length) arcA.push(ring[k]);
    for (let k = i2; k !== i1; k = (k + 1) % ring.length) arcB.push(ring[k]);
    if (!arcA.length || !arcB.length) { A.corners = saveCorners; A.borders = saveBorders; A.list = saveList; return null; }
    // interior polyline from c1 to c2
    const cutMid = cleanDupPts(slicePolyline(cutPts, cutCum, h1.cutS, h2.cutS));
    cutMid[0] = [c1.x, c1.y];
    cutMid[cutMid.length - 1] = [c2.x, c2.y];
    const usedN = new Set(A.list.filter((a) => !a.water && a.n != null).map((a) => a.n));
    const maxN = usedN.size ? Math.max(...usedN) : 0;
    const newArea = { id: nextAid++, n: maxN + 1, x: 0, y: 0 };
    A.list.push(newArea);
    // initially assign arcA -> areaId (on bNew.r), arcB -> newArea.id (on bNew.l)
    for (const part of arcB) {
      const b = borderById(A, part.borderId);
      if (part.rev) b.r = newArea.id; else b.l = newArea.id;
    }
    const bNew = { id: nextBid++, a: c1Id, b: c2Id, l: newArea.id, r: areaId, pts: cutMid };
    A.borders.push(bNew);
    // assign any inner holes (other rings) to whichever half contains them
    const R1 = rings(A, areaId), R2 = rings(A, newArea.id);
    const otherRings = BR2.filter((r) => r !== ring);
    for (const hr of otherRings) {
      const b0 = borderById(A, hr[0].borderId);
      if (!b0 || !b0.pts.length) continue;
      const pt = b0.pts[0];
      if (!inRings(R1, pt[0], pt[1]) && inRings(R2, pt[0], pt[1])) {
        for (const part of hr) {
          const b = borderById(A, part.borderId);
          if (part.rev) b.r = newArea.id; else b.l = newArea.id;
        }
      }
    }
    const m1 = measure(A, areaId), m2 = measure(A, newArea.id);
    const ok1 = rings(A, areaId), ok2 = rings(A, newArea.id);
    if (!ok1.length || !ok2.length || ok1.some((r) => r.length < 3) || ok2.some((r) => r.length < 3) || !(m1.area > 1) || !(m2.area > 1)) {
      A.corners = saveCorners; A.borders = saveBorders; A.list = saveList;
      return null;
    }
    // keep the original id/number on the larger half
    if (m2.area > m1.area) {
      for (const b of A.borders) {
        if (b.l === areaId) b.l = -1;
        else if (b.l === newArea.id) b.l = areaId;
        if (b.r === areaId) b.r = -1;
        else if (b.r === newArea.id) b.r = areaId;
      }
      for (const b of A.borders) { if (b.l === -1) b.l = newArea.id; if (b.r === -1) b.r = newArea.id; }
      orig.x = round1(m2.x); orig.y = round1(m2.y);
      newArea.x = round1(m1.x); newArea.y = round1(m1.y);
    } else {
      orig.x = round1(m1.x); orig.y = round1(m1.y);
      newArea.x = round1(m2.x); newArea.y = round1(m2.y);
    }
    if (A.terrain && A.terrain.by && A.terrain.by[areaId]) {
      A.terrain.by[newArea.id] = Object.assign({}, A.terrain.by[areaId]);
    }
    if (MM.AreaTerrain) MM.AreaTerrain.sync(doc);
    A.edited = true;
    return newArea;
  }
  /* Automatically split a land area perpendicular to its long axis through its centre. */
  function autoSplit(doc, areaId) {
    const A = doc.areas, a = areaById(A, areaId);
    if (!a || a.water) return null;
    const R = rings(A, areaId);
    if (!R.length) return null;
    const all = R.flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const diag = Math.hypot(x1 - x0, y1 - y0) + 10 * mmU();
    const step = Math.max(mmU() * 0.5, Math.max(x1 - x0, y1 - y0) / 24);
    let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) {
      if (!inRings(R, x, y)) continue;
      n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
    }
    const cx = n ? sx / n : (x0 + x1) / 2, cy = n ? sy / n : (y0 + y1) / 2;
    const vxx = n ? sxx / n - cx * cx : 1, vyy = n ? syy / n - cy * cy : 1, vxy = n ? sxy / n - cx * cy : 0;
    const ang = 0.5 * Math.atan2(2 * vxy, vxx - vyy);
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const nx = -uy, ny = ux;
    const line = (px, py, dx, dy) => [[px - dx * diag, py - dy * diag], [px + dx * diag, py + dy * diag]];
    return split(doc, areaId, line(cx, cy, nx, ny))
      || split(doc, areaId, line(a.x, a.y, nx, ny))
      || split(doc, areaId, line(cx, cy, ux, uy));
  }
  // key places
  function addKey(doc, x, y) { const k = { id: MM.uid(), x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }; doc.areas.keys.push(k); return k; }
  function keyAt(doc, x, y, tol) {
    let best = null, bd = tol;
    for (const k of (doc.areas && doc.areas.keys) || []) { const d = Math.hypot(k.x - x, k.y - y); if (d < bd) { bd = d; best = k; } }
    return best;
  }
  function removeKey(doc, id) { doc.areas.keys = doc.areas.keys.filter((k) => k.id !== id); }

  /* ---------- the map file ---------- */
  // the terrain detail of an area map: mm across one hidden hex, on paper
  const terrainMM = (doc) => +((doc.hexSize * Math.sqrt(3)) / mmU()).toFixed(2);
  function setTerrain(doc, mm) {
    const old = doc.hexSize;
    doc.hexSize = (mm / Math.sqrt(3)) * mmU();
    // river widths are in hexes: keep them as wide on paper
    if (old > 0) for (const r of doc.rivers || []) if (typeof r.size === 'number') r.size *= old / doc.hexSize;
    return doc;
  }
  // turn doc (a new map, sized to its paper) into an empty area map with hidden hexes terrain mm across
  function setup(doc, { terrain = 4 } = {}) {
    doc.kind = 'area';
    doc.hexSize = 0;
    setTerrain(doc, terrain);
    doc.gridAnchor = false;
    doc.areas = blankAreas();
    return doc;
  }
  // a loaded map: an area map gets every part of its areas filled in; any other map loses them
  function normalize(doc) {
    if (!isArea(doc)) { delete doc.areas; return doc; }
    const A = (doc.areas = Object.assign(blankAreas(), doc.areas));
    A.params = Object.assign({}, PARAMS, A.params);
    if (!Number.isFinite(A.params.minBorder) || A.params.minBorder < 0) A.params.minBorder = PARAMS.minBorder;
    for (const k of ['keys', 'corners', 'borders', 'list']) if (!Array.isArray(A[k])) A[k] = [];
    A.keys = A.keys.filter((k) => k && Number.isFinite(k.x) && Number.isFinite(k.y));
    for (const k of A.keys) if (k.size && !KEY_SIZE[k.size]) delete k.size;
    if (MM.AreaTerrain) MM.AreaTerrain.normalize(A); // terrain by area (js/area-terrain.js)
    if (doc.style) doc.style.gridMode = 'none';
    return doc;
  }
  // the sheet changed size since the areas were made
  const stale = (doc) => !!(doc.areas && doc.areas.made && (doc.areas.made[0] !== doc.width || doc.areas.made[1] !== doc.height));

  MM.Areas = {
    PARAMS, CELL_MM, KEY_SIZE, isArea, blankAreas, spacingMM, ground, grow, layout, outline, rings, measure, check, number, generate, generateSteps,
    cornerAt, borderAt, areaAt, cornerById, borderById, areaById, borderLengthMM, neighbours, dragCorner, cornerDone,
    bendBorder, borderDone, collapseBorder, merge, split, autoSplit, addKey, keyAt, removeKey,
    terrainMM, setTerrain, setup, normalize, stale,
  };
})();
