/* Pass 02a · woodland design experiment. NOT production code.
   Three alternative woods drawers with the same signature as drawWoods(g, sc, forestCells, clearFn, density)
   in js/imperial-engrave.js. The harness swaps one of these in for the production drawWoods; everything
   else (relief, water, roads, parcels, villages, paper, press) is the real Imperial Copperplate renderer.

   All three keep the production woodland footprint: the same forest cells, the same noisy edge radius
   (34 ± 12 plate px × hk round each forest hex centre) and the same clearFn (water, marsh, roads, works,
   parcels, villages). Only the tree symbols, their size and their distribution change.

     A  Miniature engraved  baseline grammar at 70% size: fine outlines, 4–5 lobe crowns, 2–3 shade ticks,
                            a single hairline ground shadow; spacing shrinks with the trees, so more of them.
     B  Survey woodland     tiny irregular round crowns with a shaded SE rim, rare open conifers, scattered
                            dots between crowns; near-uniform dense cover (Siegfried / Dufour woods).
     C  Tonal woodland      very fine clustered curls and dots that read as a tone, gathered into clumps with
                            gaps and a feathered fringe, and a few distinct miniature trees (Waterloo, Bois de Paris). */
(function () {
  const MM = window.MM;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const INKC = (a) => 'rgba(40,49,38,' + clamp(a, 0, 1).toFixed(3) + ')';

  /* ---------- shared footprint (identical to production drawWoods) ---------- */
  function footprint(sc, forestCells) {
    const { W, H, hk } = sc, noise = new MM.Perlin(sc.seed + 1838);
    const CB = 60 * hk, fb = new Map();
    for (const p of forestCells) { const k = Math.floor(p.x / CB) + Math.floor(p.y / CB) * 100003; (fb.get(k) || fb.set(k, []).get(k)).push(p); }
    const edgeAt = (x, y) => (34 + 12 * noise.noise(x / 40 + 17, y / 36)) * hk;
    // distance to the nearest forest centre over the local edge radius (< 1 inside the woods)
    const depth = (x, y) => {
      const ci = Math.floor(x / CB), cj = Math.floor(y / CB);
      let best = Infinity;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const l = fb.get(ci + i + (cj + j) * 100003);
        if (l) for (const p of l) { const d = (x - p.x) ** 2 + (y - p.y) ** 2; if (d < best) best = d; }
      }
      return Math.sqrt(best) / edgeAt(x, y);
    };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of forestCells) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    x0 = Math.max(10, x0 - 50 * hk); y0 = Math.max(10, y0 - 50 * hk); x1 = Math.min(W - 10, x1 + 50 * hk); y1 = Math.min(H - 10, y1 + 50 * hk);
    return { depth, box: [x0, y0, x1, y1], noise };
  }

  // dart throwing with a spatial hash; minimum gap = gap × (ra + rb) between symbol radii
  function scatter(box, n, rng, cand, gap, preset = []) {
    const [x0, y0, x1, y1] = box, BIN = 8, BW = Math.ceil((x1 - x0) / BIN) + 6, bins = new Map(), out = [];
    const add = (t) => { const k = Math.floor((t.x - x0) / BIN) + 3 + (Math.floor((t.y - y0) / BIN) + 3) * BW; (bins.get(k) || bins.set(k, []).get(k)).push(t); };
    for (const t of preset) add(t);
    for (let i = 0; i < n; i++) {
      const x = x0 + rng() * (x1 - x0), y = y0 + rng() * (y1 - y0);
      const t = cand(x, y, i);
      if (!t) continue;
      const bx = Math.floor((t.x - x0) / BIN) + 3, by = Math.floor((t.y - y0) / BIN) + 3, reach = Math.ceil((t.r * 2 * gap + 2) / BIN);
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

  // draw trees back to front in 3 px bands: under-marks, crown paper, then lines
  function bands(g, trees, emit) {
    const I = MM._imperial;
    trees.sort((a, b) => a.y - b.y);
    g.lineCap = 'round'; g.lineJoin = 'round';
    let i = 0;
    while (i < trees.length) {
      const y0 = trees[i].y, band = [];
      while (i < trees.length && trees[i].y - y0 < 3) band.push(trees[i++]);
      const under = new I.Batch(), lines = new I.Batch(), crowns = new Path2D();
      for (const t of band) emit(t, under, lines, crowns);
      under.flush(g, INKC);
      g.fillStyle = I.PAPER; g.fill(crowns);
      lines.flush(g, INKC);
    }
  }

  /* ---------- symbol kit (plate px, widths absolute) ---------- */
  function lobedCrown(cx, cy, R, n, r, rot, sqx, sqy) {
    const P = (x, y) => { const c = Math.cos(rot), s = Math.sin(rot), X = x * sqx, Y = y * sqy; return [cx + c * X - s * Y, cy + s * X + c * Y]; };
    const phase = r() * 6.28, pts = [];
    for (let i = 0; i < n; i++) { const a = (i * 2 * Math.PI) / n + phase, d = R * (0.62 + 0.32 * r()); pts.push(P(d * Math.cos(a), d * Math.sin(a) * 0.88)); }
    const p = new Path2D();
    p.moveTo(pts[0][0], pts[0][1]);
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) * 2 * Math.PI) / n + phase, d = R * (1.3 + 0.36 * r()), q = P(d * Math.cos(a), d * Math.sin(a) * 0.9), e = pts[(i + 1) % n];
      p.quadraticCurveTo(q[0], q[1], e[0], e[1]);
    }
    p.closePath();
    return p;
  }
  function wobblyCircle(cx, cy, R, r, k = 9, j = 0.16) {
    const pts = [];
    const ph = r() * 6.28;
    for (let i = 0; i < k; i++) { const a = ph + (i * 2 * Math.PI) / k, d = R * (1 - j + 2 * j * r()); pts.push([cx + d * Math.cos(a), cy + d * Math.sin(a) * 0.92]); }
    const p = new Path2D(), m = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], s = m(pts[k - 1], pts[0]);
    p.moveTo(s[0], s[1]);
    for (let i = 0; i < k; i++) { const e = m(pts[i], pts[(i + 1) % k]); p.quadraticCurveTo(pts[i][0], pts[i][1], e[0], e[1]); }
    p.closePath();
    return p;
  }
  function arc(B, cx, cy, R, a0, a1, w, a, steps = 6) {
    const p = B.path(w, a);
    for (let i = 0; i <= steps; i++) { const t = a0 + ((a1 - a0) * i) / steps, x = cx + R * Math.cos(t), y = cy + R * Math.sin(t) * 0.92; i ? p.lineTo(x, y) : p.moveTo(x, y); }
  }
  const dot = (B, x, y, rad, a = 1) => B.seg(x, y, x + 0.01, y, rad * 2, a);

  // A-style miniature broadleaf / conifer, in baseline symbol units × s (baseline Fine trees are s = 0.75)
  function miniTree(t, under, lines, crowns, s, wts) {
    const r = MM.rng(t.seed), x = t.x, y = t.y;
    if (t.pine) {
      const h = 13 * s * (0.9 + 0.2 * r()), wd = 0.42 * h;
      under.seg(x + 0.1 * h, y + 0.42 * h, x + 0.1 * h + (0.25 + 0.15 * r()) * h, y + 0.44 * h, wts.shadow, 0.7);
      lines.seg(x, y + 0.42 * h, x, y - 0.55 * h, wts.trunk, 1);
      for (let i = 0; i < 5; i++) {
        const yy = y - 0.5 * h + i * 0.19 * h, ww = wd * (0.25 + 0.18 * i) * (0.8 + 0.4 * r());
        for (const sg of [-1, 1]) lines.seg(x, yy, x + sg * ww, yy + 0.13 * h, wts.shade, 1);
      }
      return;
    }
    // ground shadow: one hairline tick east of the foot
    under.seg(x - 0.3 * s * 4, y + 5.6 * s, x + (3.4 + 2.2 * r()) * s, y + 5.8 * s, wts.shadow, 0.72);
    under.seg(x, y + 5.2 * s, x + 0.3 * s, y + 0.5 * s, wts.trunk, 1);
    const R = 5.25 * s, cy = y - 1.8 * s, n = 4 + Math.floor(2 * r());
    const crown = lobedCrown(x, cy, R, n, r, (r() - 0.5) * 0.5, 0.88 + 0.3 * r(), 0.8 + 0.3 * r());
    crowns.addPath(crown);
    lines.path(wts.outline, 1).addPath(crown);
    // simplified SE shade: 2–3 short ticks inside the shadow crescent
    const k = 2 + (r() < 0.5 ? 1 : 0);
    for (let i = 0; i < k; i++) {
      const a = 0.05 + i * 0.55 + r() * 0.2, d = R * (0.62 + 0.12 * r()), px = x + d * Math.cos(a), py = cy + d * Math.sin(a) * 0.84;
      lines.seg(px, py, px - 1.2 * s, py - (0.6 + 0.8 * r()) * s, wts.shade, 1);
    }
  }

  /* ---------- A · Miniature engraved ---------- */
  function variantA(g, sc, forestCells, clearFn, density = 1) {
    if (!forestCells.length) return;
    const fp = footprint(sc, forestCells), noise = fp.noise, rng = MM.rng(sc.seed + 1852);
    const S = 0.75 * 0.7, dens = clamp(density, 0.4, 2);
    const [x0, y0, x1, y1] = fp.box;
    if (x1 <= x0 || y1 <= y0) return;
    const R0 = 5.6 * S; // nominal symbol radius
    const tries = Math.round(((x1 - x0) * (y1 - y0)) / (R0 * R0) * 2.2 * dens);
    const trees = scatter(fp.box, tries, rng, (x, y, i) => {
      if (fp.depth(x, y) >= 1 || clearFn(x, y)) return null;
      const dn = noise.noise(x / 54, y / 54) + 0.45 * noise.noise(x / 19, y / 19);
      if (dn < -0.36 || rng() > 0.62 + dn) return null;
      const small = rng() < 0.14, size = (small ? 0.62 : 1) * (0.8 + 0.42 * rng());
      const pine = !small && rng() < 0.08 + 0.12 * noise.noise(x / 63, y / 63 + 5);
      return { x, y, r: R0 * size, size, pine, seed: i + 845 + sc.seed };
    }, 0.92 / Math.sqrt(dens));
    const wts = { outline: 0.5, shade: 0.4, trunk: 0.48, shadow: 0.34 };
    bands(g, trees, (t, u, l, c) => miniTree(t, u, l, c, S * t.size, wts));
  }

  /* ---------- B · Survey woodland ---------- */
  function variantB(g, sc, forestCells, clearFn, density = 1) {
    if (!forestCells.length) return;
    const fp = footprint(sc, forestCells), noise = fp.noise, rng = MM.rng(sc.seed + 1890);
    const dens = clamp(density, 0.4, 2);
    const [x0, y0, x1, y1] = fp.box;
    if (x1 <= x0 || y1 <= y0) return;
    const tries = Math.round(((x1 - x0) * (y1 - y0)) / 3.2 * dens);
    const trees = scatter(fp.box, tries, rng, (x, y, i) => {
      if (fp.depth(x, y) >= 1 || clearFn(x, y)) return null;
      // near-uniform cover, only slight thinning in open patches
      const dn = noise.noise(x / 46, y / 46);
      if (rng() > 0.9 + dn) return null;
      const pine = rng() < 0.05 + 0.08 * Math.max(0, noise.noise(x / 70 + 9, y / 70));
      const r = pine ? 2.2 : (1.45 + 0.65 * rng());
      return { x, y, r, pine, seed: i + 377 + sc.seed };
    }, 1.22 / Math.sqrt(dens));
    // scattered dots in the gaps between crowns
    const drng = MM.rng(sc.seed + 1891);
    const dots = scatter(fp.box, Math.round(tries * 0.35), drng, (x, y) => {
      if (fp.depth(x, y) >= 0.97 || clearFn(x, y) || drng() > 0.55) return null;
      return { x, y, r: 0.55, dot: true };
    }, 1.25, trees);
    bands(g, trees.concat(dots), (t, under, lines, crowns) => {
      if (t.dot) { dot(under, t.x, t.y, 0.36, 0.9); return; }
      const r = MM.rng(t.seed);
      if (t.pine) {
        // small conifer: a closed paper triangle, heavier on its SE flank, on a short stem below
        const h = 4.2 + 0.8 * r(), w2 = h * 0.36, tri = new Path2D();
        tri.moveTo(t.x, t.y - h * 0.6); tri.lineTo(t.x + w2, t.y + h * 0.22); tri.lineTo(t.x - w2, t.y + h * 0.22); tri.closePath();
        crowns.addPath(tri);
        lines.path(0.38, 0.95).addPath(tri);
        lines.seg(t.x, t.y - h * 0.6, t.x + w2, t.y + h * 0.22, 0.55, 0.95);
        under.seg(t.x, t.y + h * 0.22, t.x, t.y + h * 0.48, 0.42, 1);
        return;
      }
      const c = wobblyCircle(t.x, t.y, t.r, r);
      crowns.addPath(c);
      lines.path(0.4, 0.95).addPath(c);
      // shaded SE rim: a slightly heavier arc outside the crown
      arc(lines, t.x, t.y, t.r + 0.12, -0.35 + 0.3 * r(), 1.75 + 0.3 * r(), 0.42, 0.9, 5);
      if (r() < 0.3) dot(lines, t.x + 0.25 * t.r, t.y + 0.2 * t.r, 0.26, 0.85);
    });
  }

  /* ---------- C · Tonal woodland ---------- */
  function variantC(g, sc, forestCells, clearFn, density = 1) {
    if (!forestCells.length) return;
    const fp = footprint(sc, forestCells), noise = fp.noise, rng = MM.rng(sc.seed + 1815);
    const dens = clamp(density, 0.4, 2);
    const [x0, y0, x1, y1] = fp.box;
    if (x1 <= x0 || y1 <= y0) return;
    const area = (x1 - x0) * (y1 - y0);
    // occasional distinct miniature trees, sparse and away from the fringe
    const S = 0.6;
    const distinct = scatter(fp.box, Math.round(area / 900 * dens), rng, (x, y, i) => {
      const d = fp.depth(x, y);
      if (d >= 0.8 || clearFn(x, y) || rng() > 0.5) return null;
      return { x, y, r: 5.6 * S * 2.4, size: 1, pine: rng() < 0.12, seed: i + 911 + sc.seed, distinct: true };
    }, 1);
    for (const t of distinct) t.r = 5.6 * S;
    // the tone: tiny curls and dots gathered into clumps, feathered towards the edge
    const crng = MM.rng(sc.seed + 1816);
    const marks = scatter(fp.box, Math.round(area / 1.4 * dens), crng, (x, y, i) => {
      const d = fp.depth(x, y);
      if (d >= 1 || clearFn(x, y)) return null;
      const clump = noise.noise(x / 13 + 3, y / 13) * 0.7 + noise.noise(x / 38, y / 38 - 4) * 0.6;
      const fringe = smoothstep(1, 0.62, d);
      const p = smoothstep(-0.55, 0.35, clump) * (0.25 + 0.75 * fringe);
      if (crng() > p) return null;
      const kind = crng() < 0.7 ? 'curl' : 'dot';
      return { x, y, r: kind === 'curl' ? (0.8 + 0.35 * crng()) * (0.85 + 0.35 * smoothstep(-0.2, 0.6, clump)) : 0.6, kind, seed: i * 7 + 13 + sc.seed };
    }, 0.96, distinct);
    const wts = { outline: 0.46, shade: 0.38, trunk: 0.44, shadow: 0.32 };
    bands(g, distinct.concat(marks), (t, under, lines, crowns) => {
      if (t.distinct) { miniTree(t, under, lines, crowns, S, wts); return; }
      if (t.kind === 'dot') { dot(under, t.x, t.y, 0.34, 0.82); return; }
      const r = MM.rng(t.seed);
      // a tiny crown: paper disc, a near-closed curl open to the NW light, a heavier SE flank
      const p = new Path2D(); p.arc(t.x, t.y, t.r * 0.95, 0, 6.3); crowns.addPath(p);
      const a0 = -2.36 + 0.55 + 0.3 * (r() - 0.5);
      arc(lines, t.x, t.y, t.r, a0, a0 + 5.0 + 0.4 * (r() - 0.5), 0.32 + 0.06 * r(), 0.82, 9);
      arc(lines, t.x, t.y, t.r * 1.02, -0.2 + 0.3 * r(), 1.5 + 0.3 * r(), 0.44, 0.9, 4);
    });
  }

  window.WOODS_VARIANTS = {
    A: { fn: variantA, label: 'A · Miniature engraved', note: 'Baseline grammar at 70% size: fine 4–5 lobe crowns, 2–3 shade ticks, hairline ground shadow, ~8–20% conifers.' },
    B: { fn: variantB, label: 'B · Survey woodland', note: 'Tiny irregular round crowns with a shaded SE rim, rare open conifers, dots between crowns; dense near-uniform cover.' },
    C: { fn: variantC, label: 'C · Tonal woodland', note: 'Very fine clustered curls and dots forming a tone with clumps, gaps and a feathered fringe; a few distinct miniature trees.' },
  };
})();
