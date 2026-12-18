/* Pass 02a-DEF · reference-driven woodland experiments. NOT production code.
   Same signature as drawWoods(g, sc, forestCells, clearFn, density) in js/imperial-engrave.js; the harness swaps
   one in for the production woods layer. Relief, water, roads, parcels, villages, paper and press are the real
   Imperial Copperplate renderer with the unchanged Pass 01c relief.

   Units: plate px. At playing size (k = 1) one plate px = 0.2 mm; the 3× render is 15 px/mm, about the pixel
   density of the local reference scans (Waterloo ≈ 14 px/mm, Siegfried ≈ 15 px/mm), so marks were sized by
   measuring the scans directly:
     Waterloo 1852, Bois de Paris   curl crowns 0.55–0.8 mm across, chain loops 0.35–0.55 mm, line ≈ 0.1 mm,
                                    clumps of 5–15 marks with paper between, hachures run on underneath.
     Siegfried 1890, Bergwald       rings 0.35–0.45 mm outside, line ≈ 0.09 mm, centres ≈ 0.7 mm apart,
                                    about one fine dot per ring, even cover, dotted stand boundary.

     D  Waterloo curls     connected chains of lobed scallops and loops, open crowns with an inward hook, fine
                           dots; gathered into irregular clumps with air; no paper knock-out, so hachures show.
     E  Siegfried rings    tiny imperfect hollow rings (≈ 0.4 mm, half the size of B), interspersed fine dots,
                           blue-noise even density and a dotted stand boundary.
     F  Imperial woods     D's connected curls, smaller, laid at E's even density with only mild variation, and a
                           fine scalloped stand boundary so a lone hex reads as a defined wood.

   All three keep the production footprint (same forest cells, noisy edge radius 34 ± 12 × hk, same clearFn), with
   one addition: paper seams between two adjacent forest hexes are closed, which even cover would otherwise expose.
   None fills crowns with paper: every mark is a stroke or a dot over the relief. */
(function () {
  const MM = window.MM;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const INKC = (a) => 'rgba(40,49,38,' + clamp(a, 0, 1).toFixed(3) + ')';
  const TAU = Math.PI * 2;
  let STEP = 0.15; // arc sampling step in plate px, set per call to ≈ 0.07 mm
  // plate px per paper mm: plate px are doc px × sc.f, and doc px are 1/PXMM mm (0.2 mm), so 1 mm ≈ 2.17 plate px
  const unit = (sc) => (MM.PXMM || 5) * sc.f;

  /* ---------- footprint: identical membership to production drawWoods ---------- */
  function footprint(sc, forestCells, clearFn) {
    const { W, H, hk } = sc, noise = new MM.Perlin(sc.seed + 1838);
    const CB = 60 * hk, fb = new Map();
    for (const p of forestCells) { const k = Math.floor(p.x / CB) + Math.floor(p.y / CB) * 100003; (fb.get(k) || fb.set(k, []).get(k)).push(p); }
    const ab = new Map();
    for (const p of sc.cells) { const k = Math.floor(p.x / CB) + Math.floor(p.y / CB) * 100003; (ab.get(k) || ab.set(k, []).get(k)).push(p); }
    const edgeAt = (x, y) => (34 + 12 * noise.noise(x / 40 + 17, y / 36)) * hk;
    const depth = (x, y) => {
      const ci = Math.floor(x / CB), cj = Math.floor(y / CB);
      let best = Infinity;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const l = fb.get(ci + i + (cj + j) * 100003);
        if (l) for (const p of l) { const d = (x - p.x) ** 2 + (y - p.y) ** 2; if (d < best) best = d; }
      }
      const d = Math.sqrt(best) / edgeAt(x, y);
      if (d < 1 || d > 1.6) return d;
      // seam closing: the production footprint is a union of noisy discs that can leave paper seams along the edge
      // shared by two forest hexes; if the two nearest hex centres are both forest, the point is inside the wood
      let a = null, ad = Infinity, b = null, bd = Infinity;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const l = ab.get(ci + i + (cj + j) * 100003);
        if (l) for (const p of l) {
          const dd = (x - p.x) ** 2 + (y - p.y) ** 2;
          if (dd < ad) { b = a; bd = ad; a = p; ad = dd; } else if (dd < bd) { b = p; bd = dd; }
        }
      }
      return a && b && a.t === 'forest' && b.t === 'forest' ? 0.6 : d;
    };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of forestCells) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    x0 = Math.max(10, x0 - 50 * hk); y0 = Math.max(10, y0 - 50 * hk); x1 = Math.min(W - 10, x1 + 50 * hk); y1 = Math.min(H - 10, y1 + 50 * hk);
    const inside = (x, y) => depth(x, y) < 1 && !clearFn(x, y);
    return { depth, inside, box: [x0, y0, x1, y1], noise };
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

  /* ---------- stand boundary: marching squares on the footprint, chained and smoothed ---------- */
  function contours(box, inside, s) {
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
    const walk = (id, from) => { // follow segments starting at edge `from` of segment id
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
      const [a, b] = segs[id];
      const fwd = walk(id, a); // a → b → …
      const back = [];
      const c2 = (at.get(a) || []).find((k) => !used[k]);
      if (c2 !== undefined) back.push(...walk(c2, a));
      const chain = back.reverse().concat([a], fwd);
      if (chain.length < 4) continue;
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
  // walk a polyline at a fixed arc-length step; f(x, y, tx, ty) gets the point and the unit tangent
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

  /* ---------- engraved stroke kit ---------- */
  // SE-heavy weight: light from the NW, so strokes whose outward normal faces SE (screen angle ≈ +45°) swell
  const seWeight = (a, w0, w1) => w0 + (w1 - w0) * Math.max(0, Math.cos(a - Math.PI / 4));
  // one arc around (cx, cy) from angle a0 sweeping `sw`, radius scaled by rf(t) (t 0..1); returns the end point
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

  // Waterloo chain: a wandering line of lobes. Each lobe is an arc that starts where the last ended; a sweep near
  // π gives a scallop, a larger sweep curls back into a loop. The last lobe may end in an inward hook.
  function curlChain(B, x, y, h, n, rho, r, w0, w1, alpha) {
    let px = x, py = y;
    const h0 = h, dir = Math.cos(h) >= 0 ? 1 : -1; // sweep sense that makes every lobe bulge upwards
    for (let k = 0; k < n; k++) {
      const R = rho * (0.72 + 0.56 * r()), sw = Math.PI * (0.8 + (r() < 0.35 ? 0.75 : 0.3) * r() + (r() < 0.25 ? 0.5 : 0));
      const cx = px + R * Math.cos(h), cy = py + R * Math.sin(h);
      const ph = r() * TAU, wob = 0.1 + 0.08 * r();
      const hook = k === n - 1 && r() < 0.45;
      [px, py] = arcStroke(B, cx, cy, R, h + Math.PI, dir * sw, (t) => 1 + wob * Math.sin(3 * t * Math.PI + ph), w0, w1, alpha, 1);
      if (hook) arcStroke(B, cx, cy, R, h + Math.PI + dir * sw, dir * (0.9 + 0.6 * r()), (t) => 1 - 0.6 * t, w0, w1, alpha, 1);
      // the next lobe heads on from the end of this one, wandering but staying near the chain's course
      h += dir * (sw - Math.PI) * 0.5 + (r() - 0.5) * 0.9;
      h = h0 + clamp(h - h0, -1.1, 1.1);
      if (r() < 0.12) { px += (r() - 0.5) * 0.6 * rho; py += 0.3 * rho * r(); } // a lift of the burin now and then
    }
  }
  // Waterloo loop string: a prolate trochoid, the cursive "e e e" of the engraver: each turn makes a small loop at the
  // top and moves on along the bottom, so loops come joined by their own ligature. Radius and pace drift per turn;
  // the string starts and stops at random phases, so first and last loops are often incomplete.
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
      // outward direction from the loop's own centre, for the SE swell
      if (i) B.seg(px, py, X, Y, seWeight(Math.atan2(-Math.sin(t) * fy + Math.cos(t) * ny, -Math.sin(t) * fx + Math.cos(t) * nx), w0, w1), alpha);
      px = X; py = Y;
    }
  }
  // open lobed crown: a cauliflower outline over the top of a circle, open at the bottom, ending in an inward hook
  function openCrown(B, x, y, R, r, w0, w1, alpha, dotRad) {
    // 2–4 lobes on most crowns (the cauliflower of Bois de Paris), a few nearly round; the outline is open at the
    // bottom by a varying amount and usually turns inwards into a hook; squashed and slightly tilted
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

  // ligatures: some crowns run on into a neighbour with one flowing stroke under both, which is what turns the
  // Waterloo curls into connected clusters rather than separate symbols
  function ligatures(B, crowns, rng, p, reach, w, alpha) {
    const C = 4 * reach, grid = new Map(), key = (i, j) => i * 100003 + j;
    for (const c of crowns) { const k = key(Math.floor(c.x / C), Math.floor(c.y / C)); (grid.get(k) || grid.set(k, []).get(k)).push(c); }
    for (const a of crowns) {
      if (rng() > p) continue;
      let best = null, bd = Infinity;
      const ci = Math.floor(a.x / C), cj = Math.floor(a.y / C);
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (const b of grid.get(key(ci + i, cj + j)) || []) {
        if (b === a || b.x < a.x) continue; // join eastwards only, so each pair is joined once and strokes run with the hand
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

  /* ---------- D · Waterloo curls (sizes in mm, from the Bois de Paris scan) ---------- */
  function variantD(g, sc, forestCells, clearFn, density = 1) {
    if (!forestCells.length) return;
    const fp = footprint(sc, forestCells, clearFn), noise = fp.noise, rng = MM.rng(sc.seed + 1852 * 3 + 1);
    const dens = clamp(density, 0.4, 2), [x0, y0, x1, y1] = fp.box;
    if (x1 <= x0 || y1 <= y0) return;
    const M = unit(sc), area = (x1 - x0) * (y1 - y0), B = new MM._imperial.Batch();
    STEP = 0.07 * M;
    g.lineCap = 'round'; g.lineJoin = 'round';
    const W0 = 0.07 * M, W1 = 0.125 * M, DOT = 0.05 * M;
    // irregular clumps 1.5–3 mm across with air between, on a slower drift; the outer fifth thins out
    const clumpAt = (x, y) => noise.noise(x / (1.6 * M) + 3, y / (1.6 * M)) * 0.75 + noise.noise(x / (5 * M), y / (5 * M) - 4) * 0.7;
    const marks = scatter(fp.box, Math.round((area / (M * M)) * 22 * dens), rng, (x, y, i) => {
      const d = fp.depth(x, y);
      if (d >= 1 || clearFn(x, y)) return null;
      const p = smoothstep(-0.12, 0.42, clumpAt(x, y)) * (0.3 + 0.7 * smoothstep(1, 0.72, d));
      if (rng() > p) return null;
      const u = rng(), seed = i * 13 + 7 + sc.seed;
      if (u < 0.14) { const n = 1 + Math.floor(rng() * 2), R = (0.2 + 0.08 * rng()) * M; return { x, y, r: R * 1.5 * n, kind: 'loops', n, R, seed }; }
      if (u < 0.24) { const n = 2 + Math.floor(rng() * 2), rho = (0.18 + 0.07 * rng()) * M; return { x, y, r: rho * (0.6 + 0.55 * n), kind: 'chain', n, rho, seed }; }
      if (u < 0.92) { const R = (0.27 + 0.16 * rng()) * M; return { x, y, r: R * 1.02, kind: 'crown', R, seed }; }
      return { x, y, r: 0.22 * M, kind: 'dots', seed };
    }, 0.8);
    ligatures(B, marks.filter((t) => t.kind === 'crown'), MM.rng(sc.seed + 1852 * 3 + 4), 0.4, 1.4, W0, 0.88);
    for (const t of marks) {
      const r = MM.rng(t.seed);
      if (t.kind === 'loops') { const h = (r() - 0.5) * 1.1; loopString(B, t.x - Math.cos(h) * t.r * 0.85, t.y - Math.sin(h) * t.r * 0.85, h, t.n, t.R, r, W0, W1, 0.9); }
      else if (t.kind === 'chain') {
        const h = (r() - 0.5) * 1.0 + (r() < 0.5 ? 0 : Math.PI); // running across the sheet, never up and down
        curlChain(B, t.x - Math.cos(h) * t.r * 0.8, t.y - Math.sin(h) * t.r * 0.5, h, t.n, t.rho, r, W0, W1, 0.9);
      } else if (t.kind === 'crown') openCrown(B, t.x, t.y, t.R, r, W0, W1 * 1.05, 0.9, DOT);
      else for (let k = 0; k < 2 + Math.floor(r() * 3); k++) dot(B, t.x + (r() - 0.5) * 0.5 * M, t.y + (r() - 0.5) * 0.4 * M, DOT * (0.8 + 0.5 * r()), 0.85);
    }
    // loose fine dots in the air between clumps, inside the stand
    const drng = MM.rng(sc.seed + 1852 * 3 + 2);
    for (let i = 0, n = Math.round((area / (M * M)) * 1.6 * dens); i < n; i++) {
      const x = x0 + drng() * (x1 - x0), y = y0 + drng() * (y1 - y0);
      if (fp.depth(x, y) >= 0.95 || clearFn(x, y) || drng() > 0.55) continue;
      dot(B, x, y, DOT * (0.8 + 0.4 * drng()), 0.8);
    }
    B.flush(g, INKC);
  }

  /* ---------- E · Siegfried rings (sizes in mm, from the Bergwald scan) ---------- */
  function variantE(g, sc, forestCells, clearFn, density = 1) {
    if (!forestCells.length) return;
    const fp = footprint(sc, forestCells, clearFn), noise = fp.noise, rng = MM.rng(sc.seed + 1890 * 3 + 1);
    const dens = clamp(density, 0.4, 2), [x0, y0, x1, y1] = fp.box;
    if (x1 <= x0 || y1 <= y0) return;
    const M = unit(sc), area = (x1 - x0) * (y1 - y0), B = new MM._imperial.Batch();
    STEP = 0.07 * M;
    g.lineCap = 'round'; g.lineJoin = 'round';
    // blue-noise rings: outer radius 0.17–0.24 mm, centres at least 0.7 mm apart, very slight drift only
    const rings = scatter(fp.box, Math.round((area / (M * M)) * 9 * dens), rng, (x, y, i) => {
      if (!fp.inside(x, y)) return null;
      if (rng() > 0.93 + 0.07 * noise.noise(x / (6 * M) + 5, y / (6 * M))) return null;
      return { x, y, r: 0.35 * M, R: (0.17 + 0.07 * rng()) * M, seed: i * 11 + 5 + sc.seed };
    }, 1 / Math.sqrt(dens));
    const drng = MM.rng(sc.seed + 1890 * 3 + 2);
    const dots = scatter(fp.box, Math.round((area / (M * M)) * 5 * dens), drng, (x, y) => {
      if (!fp.inside(x, y) || drng() > 0.8) return null;
      return { x, y, r: 0.15 * M, dot: true, rad: (0.045 + 0.025 * drng()) * M };
    }, 1.05, rings);
    for (const t of rings) ring(B, t.x, t.y, t.R, MM.rng(t.seed), 0.085 * M, 0.125 * M, 0.92);
    for (const t of dots) dot(B, t.x, t.y, t.rad, 0.88);
    // dotted stand boundary, dots 0.42 mm apart (omitted where the outside is a road, water or a built footprint)
    const lines = contours(fp.box, fp.inside, 0.5 * M);
    const brng = MM.rng(sc.seed + 1890 * 3 + 3), o = 0.5 * M;
    for (const pts of lines) along(pts, 0.42 * M, (x, y, tx, ty) => {
      const ox = x + o * ty, oy = y - o * tx, ix = x - o * ty, iy = y + o * tx;
      const out = fp.inside(ox, oy) ? [ix, iy] : [ox, oy];
      if (clearFn(out[0], out[1]) || clearFn(x, y)) return;
      dot(B, x, y, (0.075 + 0.015 * brng()) * M, 0.95);
    }, brng() * 0.42 * M);
    B.flush(g, INKC);
  }

  /* ---------- F · Imperial woods ---------- */
  function variantF(g, sc, forestCells, clearFn, density = 1) {
    if (!forestCells.length) return;
    const fp = footprint(sc, forestCells, clearFn), noise = fp.noise, rng = MM.rng(sc.seed + 1815 * 3 + 1);
    const dens = clamp(density, 0.4, 2), [x0, y0, x1, y1] = fp.box;
    if (x1 <= x0 || y1 <= y0) return;
    const M = unit(sc), area = (x1 - x0) * (y1 - y0), B = new MM._imperial.Batch();
    STEP = 0.07 * M;
    g.lineCap = 'round'; g.lineJoin = 'round';
    const W0 = 0.07 * M, W1 = 0.12 * M, DOT = 0.05 * M;
    // even cover like Siegfried: blue noise with a ±12 % drift, no air clumps, no feathered fringe
    const marks = scatter(fp.box, Math.round((area / (M * M)) * 18 * dens), rng, (x, y, i) => {
      if (!fp.inside(x, y)) return null;
      if (rng() > 0.88 + 0.12 * noise.noise(x / (3 * M) + 2, y / (3 * M))) return null;
      const u = rng(), seed = i * 17 + 3 + sc.seed;
      if (u < 0.14) { const n = 1 + Math.floor(rng() * 2), R = (0.18 + 0.06 * rng()) * M; return { x, y, r: R * 1.5 * n, kind: 'loops', n, R, seed }; }
      if (u < 0.24) { const n = 2, rho = (0.16 + 0.06 * rng()) * M; return { x, y, r: rho * 1.7, kind: 'chain', n, rho, seed }; }
      if (u < 0.93) { const R = (0.22 + 0.1 * rng()) * M; return { x, y, r: R * 1.05, kind: 'crown', R, seed }; }
      return { x, y, r: 0.17 * M, kind: 'dot', seed };
    }, 1.28 / Math.sqrt(dens));
    ligatures(B, marks.filter((t) => t.kind === 'crown'), MM.rng(sc.seed + 1815 * 3 + 4), 0.35, 2, W0, 0.88);
    for (const t of marks) {
      const r = MM.rng(t.seed);
      if (t.kind === 'loops') { const h = (r() - 0.5) * 1.1; loopString(B, t.x - Math.cos(h) * t.r * 0.85, t.y - Math.sin(h) * t.r * 0.85, h, t.n, t.R, r, W0, W1, 0.9); }
      else if (t.kind === 'chain') {
        const h = (r() - 0.5) * 1.0 + (r() < 0.5 ? 0 : Math.PI);
        curlChain(B, t.x - Math.cos(h) * t.r * 0.8, t.y - Math.sin(h) * t.r * 0.5, h, t.n, t.rho, r, W0, W1, 0.9);
      } else if (t.kind === 'crown') openCrown(B, t.x, t.y, t.R, r, W0, W1, 0.9, DOT);
      else dot(B, t.x, t.y, DOT * 1.2, 0.88);
    }
    // fine dots between the curls, Siegfried-style, about one per three marks
    const drng = MM.rng(sc.seed + 1815 * 3 + 2);
    const dots = scatter(fp.box, Math.round((area / (M * M)) * 4 * dens), drng, (x, y) => (fp.inside(x, y) && drng() < 0.6 ? { x, y, r: 0.15 * M } : null), 1.1, marks);
    for (const t of dots) dot(B, t.x, t.y, DOT, 0.85);
    // stand boundary: a hairline of tiny outward scallops (0.38 mm), broken now and then, omitted against clearings
    const lines = contours(fp.box, fp.inside, 0.5 * M);
    const brng = MM.rng(sc.seed + 1815 * 3 + 3), o = 0.5 * M, step = 0.38 * M;
    for (const pts of lines) {
      let px = null, py = null, skip = 0;
      along(pts, step, (x, y, tx, ty) => {
        const outSide = fp.inside(x + o * ty, y - o * tx) ? -1 : 1; // +1: the (ty, -tx) normal points out of the wood
        const nx = outSide * ty, ny = -outSide * tx;
        if (clearFn(x + o * nx, y + o * ny) || clearFn(x, y) || skip > 0 || brng() < 0.05) {
          if (skip > 0) skip--; else if (brng() < 0.3) skip = 1 + Math.floor(brng() * 2);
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

  window.WOODS_DEF = {
    D: { fn: variantD, label: 'D · Waterloo curls', note: 'Connected chains of lobed scallops and loops, open crowns with inward hooks and fine dots in irregular clumps with air; no paper knock-out.' },
    E: { fn: variantE, label: 'E · Siegfried rings', note: 'Tiny imperfect hollow rings ≈ 0.4 mm across with fine dots between, even blue-noise density and a dotted stand boundary.' },
    F: { fn: variantF, label: 'F · Imperial woods', note: 'D’s connected curls, a little smaller, at E’s even density, with a fine scalloped stand boundary.' },
  };
})();
