/* Imperial Survey woodland styles (style.impWoodStyle), drawn into the copperplate's woods layer.
     F  Imperial woods    small connected curls at an even density with a fine scalloped stand boundary (default)
     D  Waterloo curls    chains of lobed scallops, loops and open crowns gathered into clumps (Alison 1852)
     E  Siegfried rings   tiny imperfect hollow rings with fine dots and a dotted stand boundary (Siegfried 1890)
   'legacy' (and anything unknown on an old map) is the earlier Pass 02C tree symbols in js/imperial-engrave.js.
   The approved Pass 02a-DEF designs (docs/references/imperial-survey/pass-02a-def/woods-def.js, archived; in git history up to e782486), ported unchanged
   in their marks and sizes, with one shared stand model (Pass 02b):

   Stand. The wood is the union of the forest hexes' noisy discs (radius (34 ± 12) × hk, as before), with the seams
   between two adjacent forest hexes closed, so a block of forest is one shape. Depth is the distance from a point
   to the outer edge of that union (an exact distance transform on a ≈ 0.45 mm grid), so it never drops at a border
   shared by two forest hexes, and roads, water and villages cut through a wood without thinning it.
   Falloff. The outer band (about a third of the hex size, 2.4–7 mm, its width wandering along the edge) thins
   towards open ground: a fixed cluster field decides which marks survive, so the fringe breaks into irregular
   gaps and then scattered clumps rather than an even dither or a fade; each surviving mark keeps full ink and
   shrinks only a little. Past the band the cover is full. A lone hex or a one-hex strip keeps a dense core.
   Stand boundaries (E, F) follow the thinned cover, not the hex footprint, and only round the main body.

   Units: plate px (js/imperial-engrave.js); M = plate px per paper mm. Every random choice is seeded from the map. */
(function () {
  const MM = window.MM, I = MM._imperial;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const INKC = (a) => 'rgba(40,49,38,' + clamp(a, 0, 1).toFixed(3) + ')';
  const TAU = Math.PI * 2;
  let STEP = 0.15; // arc sampling step in plate px, set per call to ≈ 0.07 mm
  const unit = (sc) => (MM.PXMM || 5) * sc.f;

  /* ---------- the stand: union footprint, depth from its outer edge, falloff and boundary fields ----------
     standField is the costly part and depends only on the forest hexes and the sheet geometry, so the renderer keeps
     it between renders (js/render-imperial.js); stand() wraps it with the clearings, which change more often. The
     same stand thins the woods and lightens the hachures beneath them (drawRelief's cover, Pass 02c). */
  function standField(sc, forestCells) {
    if (!forestCells.length) return null;
    const { W, H, hk, HS } = sc, noise = new MM.Perlin(sc.seed + 1838), M = unit(sc);
    const CB = 60 * hk, fb = new Map(), ab = new Map();
    const put = (m, p) => { const k = Math.floor(p.x / CB) + Math.floor(p.y / CB) * 100003; (m.get(k) || m.set(k, []).get(k)).push(p); };
    for (const p of forestCells) put(fb, p);
    for (const p of sc.cells) put(ab, p);
    const edgeAt = (x, y) => (34 + 12 * noise.noise(x / 40 + 17, y / 36)) * hk;
    // membership, as production drawWoods, plus closed seams between two adjacent forest hexes
    const inUnion = (x, y) => {
      const ci = Math.floor(x / CB), cj = Math.floor(y / CB);
      let best = Infinity;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const l = fb.get(ci + i + (cj + j) * 100003);
        if (l) for (const p of l) { const d = (x - p.x) ** 2 + (y - p.y) ** 2; if (d < best) best = d; }
      }
      const d = Math.sqrt(best) / edgeAt(x, y);
      if (d < 1) return true;
      if (d > 1.6) return false;
      let a = null, ad = Infinity, b = null, bd = Infinity;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const l = ab.get(ci + i + (cj + j) * 100003);
        if (l) for (const p of l) {
          const dd = (x - p.x) ** 2 + (y - p.y) ** 2;
          if (dd < ad) { b = a; bd = ad; a = p; ad = dd; } else if (dd < bd) { b = p; bd = dd; }
        }
      }
      return !!(a && b && a.t === 'forest' && b.t === 'forest');
    };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of forestCells) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    x0 = Math.max(10, x0 - 50 * hk); y0 = Math.max(10, y0 - 50 * hk); x1 = Math.min(W - 10, x1 + 50 * hk); y1 = Math.min(H - 10, y1 + 50 * hk);
    const box = [x0, y0, x1, y1];
    if (x1 <= x0 || y1 <= y0) return null;
    // the field grid; its edge is not the wood's edge, so a wood running off the sheet stays dense there
    const st = Math.max(0.6, 0.45 * M), gw = Math.ceil((x1 - x0) / st) + 2, gh = Math.ceil((y1 - y0) / st) + 2, N = gw * gh;
    const U = new Float32Array(N);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) U[j * gw + i] = inUnion(x0 + i * st, y0 + j * st) ? 1 : 0;
    const D = I.insideEDT(U, gw, gh, 0.5); // cells to the nearest outside cell
    // falloff: band width wanders along the edge; a cluster field decides which marks the fringe keeps
    // at most 0.425 HS anywhere: the waist where two hexes of a one-hex strip meet is ≥ 0.43 HS deep (the closed
    // seam spans the whole shared edge), so a strip never thins across its own hex borders
    const band = Math.min(0.34 * HS, clamp(0.36 * HS, 2.4 * M, 7 * M));
    const nA = new MM.Perlin(sc.seed + 2207), nB = new MM.Perlin(sc.seed + 2213), nC = new MM.Perlin(sc.seed + 2221);
    const E = new Float32Array(N), Mg = new Float32Array(N), P = new Float32Array(N);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const k = j * gw + i;
      if (!U[k]) { Mg[k] = -1; continue; }
      const x = x0 + i * st, y = y0 + j * st, d = D[k] * st;
      const w = band * clamp(0.8 + 0.5 * nA.noise(x / (0.75 * HS) + 9, y / (0.75 * HS) - 3), 0.55, 1.25);
      const e = Math.min(1, d / w);
      E[k] = e;
      if (e >= 1) { Mg[k] = 1; P[k] = 1; continue; }
      const c = smoothstep(-0.3, 0.3, 0.62 * nB.noise(x / (1.3 * M), y / (1.3 * M)) + 0.42 * nC.noise(x / (3.6 * M) + 4, y / (3.6 * M) + 1));
      const thr = 1.02 * Math.pow(1 - e, 0.8) - 0.04;
      Mg[k] = c - thr;
      P[k] = smoothstep(-0.06, 0.06, c - thr);
    }
    MM.blur(P, gw, gh, (0.6 * M) / st, 2);
    return { box, M, gw, gh, st, U, E, Mg, P };
  }
  function stand(sc, forestCells, clearFn, field) {
    const F0 = field !== undefined ? field : standField(sc, forestCells);
    if (!F0) return null;
    const { box, M, gw, gh, st, U, E, Mg, P } = F0, [x0, y0] = box, noise = new MM.Perlin(sc.seed + 1838);
    const sample = (F, x, y) => I.sampleGrid(F, gw, gh, x0, y0, st, x, y);
    const nearest = (F, x, y) => { const i = Math.round((x - x0) / st), j = Math.round((y - y0) / st); return i < 0 || j < 0 || i >= gw || j >= gh ? 0 : F[j * gw + i]; };
    return {
      box, noise, M,
      // inside the stand at all (union, not cleared)
      inside: (x, y) => nearest(U, x, y) > 0 && !clearFn(x, y),
      // falloff depth 0 (outer edge) … 1 (full cover)
      edge: (x, y) => sample(E, x, y),
      // does a mark at (x, y) survive the falloff? dither is the mark's own random in [0, 1)
      keep: (x, y, dither) => { const m = sample(Mg, x, y); return m >= 0.999 || m + 0.12 * (dither - 0.5) > 0; },
      // a surviving mark's size factor: slightly smaller towards open ground
      size: (x, y) => 0.84 + 0.16 * sample(E, x, y),
      // the thinned cover, for stand boundaries that follow the marks
      covered: (x, y) => sample(P, x, y) >= 0.4 && nearest(U, x, y) > 0 && !clearFn(x, y),
    };
  }

  // dart throwing with a spatial hash; minimum gap = gap × (ra + rb)
  function scatter(box, n, rng, cand, gap, preset = []) {
    const [x0, y0, x1, y1] = box, BIN = 6, BW = Math.ceil((x1 - x0) / BIN) + 8, bins = new Map(), out = [];
    const add = (t) => { const k = Math.floor((t.x - x0) / BIN) + 4 + (Math.floor((t.y - y0) / BIN) + 4) * BW; (bins.get(k) || bins.set(k, []).get(k)).push(t); };
    for (const t of preset) add(t);
    for (let i = 0; i < n; i++) {
      const x = x0 + rng() * (x1 - x0), y = y0 + rng() * (y1 - y0);
      const t = cand(x, y, i);
      if (!t) continue;
      const bx = Math.floor((t.x - x0) / BIN) + 4, by = Math.floor((t.y - y0) / BIN) + 4, reach = Math.ceil((t.r * 2 * gap + 2) / BIN);
      let blocked = false;
      for (let j = -reach; j <= reach && !blocked; j++) for (let k = -reach; k <= reach; k++) {
        const grp = bins.get(bx + k + (by + j) * BW);
        if (grp && grp.some((p) => (t.x - p.x) ** 2 + (t.y - p.y) ** 2 < (gap * (t.r + p.r)) ** 2)) { blocked = true; break; }
      }
      if (blocked) continue;
      add(t); out.push(t);
    }
    return out;
  }

  /* ---------- stand boundary: marching squares on a predicate, chained and smoothed; short loops dropped ---------- */
  function contours(box, inside, s, minLen = 0) {
    const [x0, y0, x1, y1] = box, nx = Math.ceil((x1 - x0) / s) + 1, ny = Math.ceil((y1 - y0) / s) + 1;
    const v = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) v[j * nx + i] = inside(x0 + i * s, y0 + j * s) ? 1 : 0;
    const H = (i, j) => 2 * (j * nx + i), V = (i, j) => 2 * (j * nx + i) + 1;
    const pos = (e) => { const c = e >> 1, i = c % nx, j = (c - i) / nx; return e & 1 ? [x0 + i * s, y0 + (j + 0.5) * s] : [x0 + (i + 0.5) * s, y0 + j * s]; };
    const segs = [], at = new Map();
    const push = (a, b) => { const id = segs.length; segs.push([a, b]); for (const e of [a, b]) (at.get(e) || at.set(e, []).get(e)).push(id); };
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const c = (v[j * nx + i] << 3) | (v[j * nx + i + 1] << 2) | (v[(j + 1) * nx + i + 1] << 1) | v[(j + 1) * nx + i];
      if (c === 0 || c === 15) continue;
      const T = H(i, j), B = H(i, j + 1), L = V(i, j), R = V(i + 1, j);
      switch (c) {
        case 1: case 14: push(L, B); break;
        case 2: case 13: push(B, R); break;
        case 3: case 12: push(L, R); break;
        case 4: case 11: push(T, R); break;
        case 6: case 9: push(T, B); break;
        case 7: case 8: push(L, T); break;
        case 5: push(L, T); push(B, R); break;
        case 10: push(T, R); push(L, B); break;
      }
    }
    const used = new Uint8Array(segs.length), lines = [];
    const walk = (id, from) => {
      const out = [];
      let e = from, cur = id;
      for (;;) {
        used[cur] = 1;
        const [a, b] = segs[cur], nxt = a === e ? b : a;
        out.push(nxt);
        const cand = (at.get(nxt) || []).find((k) => !used[k]);
        if (cand === undefined) break;
        e = nxt; cur = cand;
      }
      return out;
    };
    for (let id = 0; id < segs.length; id++) {
      if (used[id]) continue;
      const [a] = segs[id];
      const fwd = walk(id, a), back = [];
      const c2 = (at.get(a) || []).find((k) => !used[k]);
      if (c2 !== undefined) back.push(...walk(c2, a));
      const chain = back.reverse().concat([a], fwd);
      if (chain.length < 4 || chain.length * s < minLen) continue;
      let pts = chain.map(pos);
      for (let it = 0; it < 2; it++) { // Chaikin
        const q = [pts[0]];
        for (let k = 0; k < pts.length - 1; k++) { const p = pts[k], n = pts[k + 1]; q.push([0.75 * p[0] + 0.25 * n[0], 0.75 * p[1] + 0.25 * n[1]], [0.25 * p[0] + 0.75 * n[0], 0.25 * p[1] + 0.75 * n[1]]); }
        q.push(pts[pts.length - 1]); pts = q;
      }
      lines.push(pts);
    }
    return lines;
  }
  function along(pts, step, f, offset = 0) {
    let carry = offset;
    for (let k = 0; k < pts.length - 1; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1], L = Math.hypot(bx - ax, by - ay);
      if (L < 1e-6) continue;
      const tx = (bx - ax) / L, ty = (by - ay) / L;
      let d = carry;
      while (d < L) { f(ax + tx * d, ay + ty * d, tx, ty); d += step; }
      carry = d - L;
    }
  }

  /* ---------- engraved stroke kit (Pass 02a-DEF) ---------- */
  // SE-heavy weight: light from the NW, so strokes whose outward normal faces SE swell
  const seWeight = (a, w0, w1) => w0 + (w1 - w0) * Math.max(0, Math.cos(a - Math.PI / 4));
  function arcStroke(B, cx, cy, R, a0, sw, rf, w0, w1, alpha, sq = 0.92) {
    const steps = Math.max(6, Math.ceil((Math.abs(sw) * R) / STEP));
    let px = 0, py = 0;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, a = a0 + sw * t, rr = R * rf(t), x = cx + rr * Math.cos(a), y = cy + rr * Math.sin(a) * sq;
      if (i) B.seg(px, py, x, y, seWeight(a, w0, w1), alpha);
      px = x; py = y;
    }
    return [px, py];
  }
  const dot = (B, x, y, rad, a = 1) => B.seg(x, y, x + 0.01, y, rad * 2, a);
  // Waterloo chain: a wandering line of lobes, each an arc starting where the last ended
  function curlChain(B, x, y, h, n, rho, r, w0, w1, alpha) {
    let px = x, py = y;
    const h0 = h, dir = Math.cos(h) >= 0 ? 1 : -1;
    for (let k = 0; k < n; k++) {
      const R = rho * (0.72 + 0.56 * r()), sw = Math.PI * (0.8 + (r() < 0.35 ? 0.75 : 0.3) * r() + (r() < 0.25 ? 0.5 : 0));
      const cx = px + R * Math.cos(h), cy = py + R * Math.sin(h);
      const ph = r() * TAU, wob = 0.1 + 0.08 * r();
      const hook = k === n - 1 && r() < 0.45;
      [px, py] = arcStroke(B, cx, cy, R, h + Math.PI, dir * sw, (t) => 1 + wob * Math.sin(3 * t * Math.PI + ph), w0, w1, alpha, 1);
      if (hook) arcStroke(B, cx, cy, R, h + Math.PI + dir * sw, dir * (0.9 + 0.6 * r()), (t) => 1 - 0.6 * t, w0, w1, alpha, 1);
      h += dir * (sw - Math.PI) * 0.5 + (r() - 0.5) * 0.9;
      h = h0 + clamp(h - h0, -1.1, 1.1);
      if (r() < 0.12) { px += (r() - 0.5) * 0.6 * rho; py += 0.3 * rho * r(); }
    }
  }
  // Waterloo loop string: a prolate trochoid, the engraver's cursive "e e e"
  function loopString(B, x, y, h, n, R0, r, w0, w1, alpha) {
    const fx = Math.cos(h), fy = Math.sin(h), nx = Math.sin(h), ny = -Math.cos(h);
    const Rk = [], vk = [];
    for (let k = 0; k <= n + 1; k++) { Rk.push(R0 * (0.75 + 0.5 * r())); vk.push(0.42 + 0.3 * r()); }
    const t0 = Math.PI * (0.55 + 0.6 * r()), t1 = Math.PI * (1 + 2 * n) + Math.PI * (0.2 + 0.9 * r());
    const steps = Math.max(10, Math.ceil(((t1 - t0) * R0) / STEP));
    let px = 0, py = 0, u = 0, tp = t0;
    for (let i = 0; i <= steps; i++) {
      const t = t0 + ((t1 - t0) * i) / steps, kf = (t - Math.PI) / (2 * Math.PI), k = clamp(Math.floor(kf), 0, n), f = clamp(kf - k, 0, 1);
      const R = Rk[k] * (1 - f) + Rk[k + 1] * f, v = vk[k] * (1 - f) + vk[k + 1] * f;
      u += v * R * (t - tp); tp = t;
      const lu = u - R * Math.sin(t), lw = R * Math.cos(t);
      const X = x + lu * fx + lw * nx, Y = y + lu * fy + lw * ny;
      if (i) B.seg(px, py, X, Y, seWeight(Math.atan2(-Math.sin(t) * fy + Math.cos(t) * ny, -Math.sin(t) * fx + Math.cos(t) * nx), w0, w1), alpha);
      px = X; py = Y;
    }
  }
  // open lobed crown: a cauliflower outline over the top of a circle, open at the bottom, often with an inward hook
  function openCrown(B, x, y, R, r, w0, w1, alpha, dotRad) {
    const m = 2 + Math.floor(r() * 3), a0 = Math.PI * (0.5 + 0.35 * r()), sw = Math.PI * (1.25 + 0.6 * r()), ph = r(), ph2 = r() * TAU;
    const amp = r() < 0.65 ? 0.18 + 0.16 * r() : 0.05 + 0.07 * r(), sq = 0.78 + 0.2 * r();
    const rf = (t) => 1 + amp * (Math.abs(Math.sin((t * m + ph) * Math.PI)) - 0.6) + 0.09 * Math.sin(t * 4.7 + ph2);
    arcStroke(B, x, y, R, a0, sw, rf, w0, w1, alpha, sq);
    if (r() < 0.6) arcStroke(B, x, y, R * 0.93, a0 + sw, 0.6 + 0.9 * r(), (t) => 1 - 0.45 * t, w0, w1, alpha, sq);
    if (r() < 0.25) dot(B, x + 0.2 * R, y + 0.15 * R, dotRad, alpha);
  }
  // tiny imperfect ring (Siegfried): egg-shaped, wobbly, heavier on its lower right, sometimes not closed
  function ring(B, x, y, R, r, w0, w1, alpha) {
    const k = 7, ph = r() * TAU, rot = r() * TAU, ex = 1 + 0.18 * r(), jit = [];
    for (let i = 0; i < k; i++) jit.push(1 - 0.13 + 0.26 * r());
    const rad = (a) => { const u = ((a - ph) / TAU) * k, i = Math.floor(u), f = u - i, s = f * f * (3 - 2 * f); return jit[((i % k) + k) % k] * (1 - s) + jit[(((i + 1) % k) + k) % k] * s; };
    const open = r() < 0.22, gap = open ? 0.7 + 0.6 * r() : 0, g0 = Math.PI * (1.05 + 0.4 * r());
    const steps = 14;
    let px = 0, py = 0, has = false;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * TAU, inGap = open && a > g0 && a < g0 + gap;
      const rr = R * rad(a), lx = rr * Math.cos(a) * ex, ly = rr * Math.sin(a), c = Math.cos(rot), s = Math.sin(rot);
      const X = x + lx * c - ly * s, Y = y + lx * s + ly * c;
      if (has && !inGap) B.seg(px, py, X, Y, seWeight(Math.atan2(Y - y, X - x), w0, w1), alpha);
      px = X; py = Y; has = true;
    }
  }
  // ligatures: some crowns run on eastwards into a neighbour with one flowing stroke under both
  function ligatures(B, crowns, rng, p, reach, w, alpha) {
    const C = 4 * reach, grid = new Map(), key = (i, j) => i * 100003 + j;
    for (const c of crowns) { const k = key(Math.floor(c.x / C), Math.floor(c.y / C)); (grid.get(k) || grid.set(k, []).get(k)).push(c); }
    for (const a of crowns) {
      if (rng() > p) continue;
      let best = null, bd = Infinity;
      const ci = Math.floor(a.x / C), cj = Math.floor(a.y / C);
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (const b of grid.get(key(ci + i, cj + j)) || []) {
        if (b === a || b.x < a.x) continue;
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (d < bd && d < reach * (a.R + b.R)) { bd = d; best = b; }
      }
      if (!best) continue;
      const sx = a.x + a.R * 0.8, sy = a.y + a.R * 0.45, ex = best.x - best.R * 0.85, ey = best.y + best.R * 0.4;
      const mx = (sx + ex) / 2 + (rng() - 0.5) * 0.3 * a.R, my = (sy + ey) / 2 + (rng() - 0.35) * 0.5 * a.R;
      const path = B.path(w, alpha);
      path.moveTo(sx, sy); path.quadraticCurveTo(mx, my, ex, ey);
    }
  }
  // the curl marks shared by D and F
  function curlMark(B, t, W0, W1, crownW1, DOT, dotKind) {
    const r = MM.rng(t.seed);
    if (t.kind === 'loops') { const h = (r() - 0.5) * 1.1; loopString(B, t.x - Math.cos(h) * t.r * 0.85, t.y - Math.sin(h) * t.r * 0.85, h, t.n, t.R, r, W0, W1, 0.9); }
    else if (t.kind === 'chain') {
      const h = (r() - 0.5) * 1.0 + (r() < 0.5 ? 0 : Math.PI); // across the sheet, never up and down
      curlChain(B, t.x - Math.cos(h) * t.r * 0.8, t.y - Math.sin(h) * t.r * 0.5, h, t.n, t.rho, r, W0, W1, 0.9);
    } else if (t.kind === 'crown') openCrown(B, t.x, t.y, t.R, r, W0, crownW1, 0.9, DOT);
    else if (dotKind === 'cluster') { for (let k = 0; k < 2 + Math.floor(r() * 3); k++) dot(B, t.x + (r() - 0.5) * 0.5 * t.M, t.y + (r() - 0.5) * 0.4 * t.M, DOT * (0.8 + 0.5 * r()), 0.85); }
    else dot(B, t.x, t.y, DOT * 1.2, 0.88);
  }

  /* ---------- D · Waterloo curls ---------- */
  function variantD(g, sc, forestCells, clearFn, density = 1, fp0) {
    if (!forestCells.length) return;
    const fp = fp0 || stand(sc, forestCells, clearFn);
    if (!fp) return;
    const noise = fp.noise, rng = MM.rng(sc.seed + 1852 * 3 + 1), M = fp.M;
    const dens = clamp(density, 0.4, 2), [x0, y0, x1, y1] = fp.box, area = (x1 - x0) * (y1 - y0), B = new I.Batch();
    STEP = 0.07 * M;
    g.lineCap = 'round'; g.lineJoin = 'round';
    const W0 = 0.07 * M, W1 = 0.125 * M, DOT = 0.05 * M;
    // the Waterloo clumps stay as a texture inside the wood, with only small pockets of air between them; the
    // stand's own falloff does the thinning towards open ground
    const clumpAt = (x, y) => noise.noise(x / (1.6 * M) + 3, y / (1.6 * M)) * 0.75 + noise.noise(x / (5 * M), y / (5 * M) - 4) * 0.7;
    const marks = scatter(fp.box, Math.round((area / (M * M)) * 22 * dens), rng, (x, y, i) => {
      if (!fp.inside(x, y)) return null;
      const p = smoothstep(-0.3, 0.3, clumpAt(x, y));
      if (rng() > p || !fp.keep(x, y, rng())) return null;
      const u = rng(), seed = i * 13 + 7 + sc.seed, s = fp.size(x, y);
      if (u < 0.14) { const n = 1 + Math.floor(rng() * 2), R = (0.2 + 0.08 * rng()) * M * s; return { x, y, r: R * 1.5 * n, kind: 'loops', n, R, seed }; }
      if (u < 0.24) { const n = 2 + Math.floor(rng() * 2), rho = (0.18 + 0.07 * rng()) * M * s; return { x, y, r: rho * (0.6 + 0.55 * n), kind: 'chain', n, rho, seed }; }
      if (u < 0.92) { const R = (0.27 + 0.16 * rng()) * M * s; return { x, y, r: R * 1.02, kind: 'crown', R, seed }; }
      return { x, y, r: 0.22 * M, kind: 'dots', seed, M };
    }, 0.8);
    ligatures(B, marks.filter((t) => t.kind === 'crown'), MM.rng(sc.seed + 1852 * 3 + 4), 0.4, 1.4, W0, 0.88);
    for (const t of marks) curlMark(B, t, W0, W1, W1 * 1.05, DOT, 'cluster');
    // loose fine dots in the air between the curls, thinned with the rest
    const drng = MM.rng(sc.seed + 1852 * 3 + 2);
    for (let i = 0, n = Math.round((area / (M * M)) * 1.6 * dens); i < n; i++) {
      const x = x0 + drng() * (x1 - x0), y = y0 + drng() * (y1 - y0), u = drng(), dth = drng();
      if (u > 0.55 || !fp.inside(x, y) || !fp.keep(x, y, dth)) continue;
      dot(B, x, y, DOT * (0.8 + 0.4 * drng()), 0.8);
    }
    B.flush(g, INKC);
  }

  /* ---------- E · Siegfried rings ---------- */
  function variantE(g, sc, forestCells, clearFn, density = 1, fp0) {
    if (!forestCells.length) return;
    const fp = fp0 || stand(sc, forestCells, clearFn);
    if (!fp) return;
    const noise = fp.noise, rng = MM.rng(sc.seed + 1890 * 3 + 1), M = fp.M;
    const dens = clamp(density, 0.4, 2), [x0, y0, x1, y1] = fp.box, area = (x1 - x0) * (y1 - y0), B = new I.Batch();
    STEP = 0.07 * M;
    g.lineCap = 'round'; g.lineJoin = 'round';
    // blue-noise rings: outer radius 0.17–0.24 mm, centres at least 0.7 mm apart, very slight drift only
    const rings = scatter(fp.box, Math.round((area / (M * M)) * 9 * dens), rng, (x, y, i) => {
      if (!fp.inside(x, y)) return null;
      if (rng() > 0.93 + 0.07 * noise.noise(x / (6 * M) + 5, y / (6 * M)) || !fp.keep(x, y, rng())) return null;
      return { x, y, r: 0.35 * M, R: (0.17 + 0.07 * rng()) * M * fp.size(x, y), seed: i * 11 + 5 + sc.seed };
    }, 1 / Math.sqrt(dens));
    const drng = MM.rng(sc.seed + 1890 * 3 + 2);
    const dots = scatter(fp.box, Math.round((area / (M * M)) * 5 * dens), drng, (x, y) => {
      if (!fp.inside(x, y) || drng() > 0.8 || !fp.keep(x, y, drng())) return null;
      return { x, y, r: 0.15 * M, dot: true, rad: (0.045 + 0.025 * drng()) * M };
    }, 1.05, rings);
    for (const t of rings) ring(B, t.x, t.y, t.R, MM.rng(t.seed), 0.085 * M, 0.125 * M, 0.92);
    for (const t of dots) dot(B, t.x, t.y, t.rad, 0.88);
    // dotted stand boundary 0.42 mm apart, round the main body of the thinned cover (omitted against clearings)
    const lines = contours(fp.box, fp.covered, 0.5 * M, 14 * M);
    const brng = MM.rng(sc.seed + 1890 * 3 + 3), o = 0.5 * M;
    for (const pts of lines) along(pts, 0.42 * M, (x, y, tx, ty) => {
      const ox = x + o * ty, oy = y - o * tx, ix = x - o * ty, iy = y + o * tx;
      const out = fp.covered(ox, oy) ? [ix, iy] : [ox, oy];
      const rad = (0.075 + 0.015 * brng()) * M, gap = brng();
      if (clearFn(out[0], out[1]) || clearFn(x, y) || gap < 0.1) return;
      dot(B, x, y, rad, 0.95);
    }, brng() * 0.42 * M);
    B.flush(g, INKC);
  }

  /* ---------- F · Imperial woods ---------- */
  function variantF(g, sc, forestCells, clearFn, density = 1, fp0) {
    if (!forestCells.length) return;
    const fp = fp0 || stand(sc, forestCells, clearFn);
    if (!fp) return;
    const noise = fp.noise, rng = MM.rng(sc.seed + 1815 * 3 + 1), M = fp.M;
    const dens = clamp(density, 0.4, 2), [x0, y0, x1, y1] = fp.box, area = (x1 - x0) * (y1 - y0), B = new I.Batch();
    STEP = 0.07 * M;
    g.lineCap = 'round'; g.lineJoin = 'round';
    const W0 = 0.07 * M, W1 = 0.12 * M, DOT = 0.05 * M;
    // even cover like Siegfried: blue noise with a ±12 % drift
    const marks = scatter(fp.box, Math.round((area / (M * M)) * 18 * dens), rng, (x, y, i) => {
      if (!fp.inside(x, y)) return null;
      if (rng() > 0.88 + 0.12 * noise.noise(x / (3 * M) + 2, y / (3 * M)) || !fp.keep(x, y, rng())) return null;
      const u = rng(), seed = i * 17 + 3 + sc.seed, s = fp.size(x, y);
      if (u < 0.14) { const n = 1 + Math.floor(rng() * 2), R = (0.18 + 0.06 * rng()) * M * s; return { x, y, r: R * 1.5 * n, kind: 'loops', n, R, seed }; }
      if (u < 0.24) { const n = 2, rho = (0.16 + 0.06 * rng()) * M * s; return { x, y, r: rho * 1.7, kind: 'chain', n, rho, seed }; }
      if (u < 0.93) { const R = (0.22 + 0.1 * rng()) * M * s; return { x, y, r: R * 1.05, kind: 'crown', R, seed }; }
      return { x, y, r: 0.17 * M, kind: 'dot', seed };
    }, 1.28 / Math.sqrt(dens));
    ligatures(B, marks.filter((t) => t.kind === 'crown'), MM.rng(sc.seed + 1815 * 3 + 4), 0.35, 2, W0, 0.88);
    for (const t of marks) curlMark(B, t, W0, W1, W1, DOT, 'single');
    // fine dots between the curls, about one per three marks
    const drng = MM.rng(sc.seed + 1815 * 3 + 2);
    const dots = scatter(fp.box, Math.round((area / (M * M)) * 4 * dens), drng, (x, y) => (fp.inside(x, y) && drng() < 0.6 && fp.keep(x, y, drng()) ? { x, y, r: 0.15 * M } : null), 1.1, marks);
    for (const t of dots) dot(B, t.x, t.y, DOT, 0.85);
    // stand boundary: a hairline of tiny outward scallops (0.38 mm), broken now and then, round the main body of the
    // thinned cover, omitted against clearings
    const lines = contours(fp.box, fp.covered, 0.5 * M, 14 * M);
    const brng = MM.rng(sc.seed + 1815 * 3 + 3), o = 0.5 * M, step = 0.38 * M;
    for (const pts of lines) {
      let px = null, py = null, skip = 0;
      along(pts, step, (x, y, tx, ty) => {
        const outSide = fp.covered(x + o * ty, y - o * tx) ? -1 : 1;
        const nx = outSide * ty, ny = -outSide * tx;
        if (clearFn(x + o * nx, y + o * ny) || clearFn(x, y) || skip > 0 || brng() < 0.08) {
          if (skip > 0) skip--; else if (brng() < 0.35) skip = 1 + Math.floor(brng() * 3);
          px = null; return;
        }
        if (px !== null) {
          const bump = (0.11 + 0.06 * brng()) * M;
          const mx = (px + x) / 2 + nx * bump, my = (py + y) / 2 + ny * bump;
          const p = B.path(seWeight(Math.atan2(ny, nx), 0.07 * M, 0.11 * M), 0.9);
          p.moveTo(px, py); p.quadraticCurveTo(mx, my, x, y);
        }
        px = x; py = y;
      }, brng() * step);
    }
    B.flush(g, INKC);
  }

  MM._imperialWoods = { D: variantD, E: variantE, F: variantF };
  MM._imperialWoods.stand = stand; // the stand model alone: engrave builds it once for the woods and the relief
  MM._imperialWoods.standField = standField;
  // the selector's choices, in the order the Imperial settings list them (js/app.js)
  MM.imperialWoodStyles = [
    ['F', 'Imperial woods', 'Small connected curls at an even density with a fine scalloped stand boundary'],
    ['D', 'Waterloo curls', 'Chains of lobed scallops, loops and open crowns gathered into clumps (Alison, 1852)'],
    ['E', 'Siegfried rings', 'Tiny hollow rings with fine dots and a dotted stand boundary (Siegfried, 1890)'],
    ['legacy', 'Classic trees', 'The earlier engraved tree symbols, kept for maps made with them'],
  ];
})();
