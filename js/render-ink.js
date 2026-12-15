/* Ink plan look: a pen-and-ink battle plan on plain paper (style.look === 'ink').
   Everything is vector work in map units, so it is the same at every preview and export size:
   - ridges: each elevation level's outline (hexes blurred and roughened, traced with marching squares) gets a band
     of short hand-drawn strokes running downhill (hachures);
   - woods: little tree symbols on a jittered lattice inside the wood outline, plus a few lone trees;
   - water: one field for lakes, big rivers and rivers, filled pale and edged with a blue pen line; brooks are a
     single blue line; marsh is reed tufts and short dashes;
   - fields, parcels and village plots: flat olive patches with a thin outline; buildings in solid ink;
   - roads: chaussées as two hand-ruled lines, roads one line, tracks uneven dashes.
   Pen work follows the hex grid's hand-drawn recipe: each line is lifted every so often, its ends wander, it bows
   a little, the weight varies from stroke to stroke and some strokes get a faint second pass.
   Pen sizes are in paper units: U = 0.3 mm; line weights are set in mm. Shapes that follow the terrain (hachure
   length, smoothing) scale with the hex. The slow geometry is cached per layer and rebuilt only when what it
   depends on changes. */
(function () {
  const MM = window.MM;
  const U = 0.3 * MM.PXMM; // one "pen unit", 0.3 mm in map units

  /* ---------- caches ---------- */
  const memo = new Map();
  function cached(name, key, fn) {
    const c = memo.get(name);
    if (c && c.key === key) return c.val;
    const val = fn();
    memo.set(name, { key, val });
    return val;
  }
  const gridKey = (doc) => [doc.width, doc.height, doc.hexSize, doc.orient, JSON.stringify(doc.gridOffset), doc.gridAnchor, doc.seed, JSON.stringify(doc.texShift || 0)].join('|');
  const hexKey = (doc, f) => { const a = []; for (const key in doc.hexes) { const v = f(doc.hexes[key]); if (v) a.push(key + ':' + v); } return a.sort().join(';'); };

  /* ---------- path helpers ---------- */
  // evenly spaced points [x, y, angle] along a polyline
  function resample(path, step) {
    const out = [];
    let carry = 0;
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1], [bx, by] = path[i], L = Math.hypot(bx - ax, by - ay);
      if (!L) continue;
      const a = Math.atan2(by - ay, bx - ax);
      for (let d = carry; d < L; d += step) out.push([ax + ((bx - ax) * d) / L, ay + ((by - ay) * d) / L, a]);
      carry = (carry - L) % step;
      if (carry < 0) carry += step;
    }
    return out;
  }
  function pathLen(p) { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return s; }
  function pointAt(path, s) {
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1], [bx, by] = path[i], L = Math.hypot(bx - ax, by - ay);
      if (s <= L || i === path.length - 1) { const t = L ? Math.min(1, s / L) : 0; return [ax + (bx - ax) * t, ay + (by - ay) * t, Math.atan2(by - ay, bx - ax)]; }
      s -= L;
    }
    return [path[0][0], path[0][1], 0];
  }
  // moving average over ±r points (closed loops stay closed)
  function boxSmooth(p, r) {
    const n = p.length, closed = n > 2 && Math.hypot(p[0][0] - p[n - 1][0], p[0][1] - p[n - 1][1]) < 1e-3 * U + 3;
    return p.map((_, i) => {
      let x = 0, y = 0, c = 0;
      for (let k = -r; k <= r; k++) {
        let j = i + k;
        if (closed) j = ((j % n) + n) % n; else if (j < 0 || j >= n) continue; // a loop shorter than the window wraps more than once
        x += p[j][0]; y += p[j][1]; c++;
      }
      return [x / c, y / c];
    });
  }
  // a slow sideways drift so long lines are not ruler-straight
  function wob(path, amp, P, seed) {
    if (!amp) return path;
    let s = 0;
    return path.map((p, i) => {
      if (i) s += Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]);
      const q = path[Math.min(i + 1, path.length - 1)], o = path[Math.max(i - 1, 0)], dx = q[0] - o[0], dy = q[1] - o[1], L = Math.hypot(dx, dy) || 1;
      const d = P.fbm(s / (22 * U) + seed * 7.13, seed * 3.31, 2) * 2 * amp;
      return [p[0] - (dy / L) * d, p[1] + (dx / L) * d];
    });
  }

  /* ---------- fields on a coarse grid (map units) and their outlines ---------- */
  // The grid reaches `pad` cells past the map; there each value copies the nearest cell on the map, and the outer
  // ring is forced low, so every outline closes just outside the sheet.
  function makeGrid(doc, step) {
    const pad = 4, gw = Math.ceil(doc.width / step) + 2 * pad + 1, gh = Math.ceil(doc.height / step) + 2 * pad + 1;
    return { step, pad, gw, gh, ox: -pad * step, oy: -pad * step };
  }
  function rasterHexes(doc, g, pred) {
    const c = document.createElement('canvas');
    c.width = g.gw; c.height = g.gh;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.setTransform(1 / g.step, 0, 0, 1 / g.step, -g.ox / g.step, -g.oy / g.step);
    x.fillStyle = '#fff';
    const s = doc.hexSize + g.step * 0.6;
    let any = false;
    for (const key in doc.hexes) {
      if (!pred(doc.hexes[key])) continue;
      const [q, r] = MM.Hex.parse(key), [cx, cy] = MM.Hex.center(q, r, doc);
      const pts = MM.Hex.corners(cx, cy, s, doc.orient);
      x.beginPath();
      pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
      x.closePath(); x.fill();
      any = true;
    }
    if (!any) { c.width = c.height = 0; return null; }
    const d = x.getImageData(0, 0, g.gw, g.gh).data, a = new Float32Array(g.gw * g.gh);
    c.width = c.height = 0; // its pixels live outside the script heap: free them now (see free() in render.js)
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255;
    return a;
  }
  function shapeRaster(g, draw) {
    const c = document.createElement('canvas');
    c.width = g.gw; c.height = g.gh;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.setTransform(1 / g.step, 0, 0, 1 / g.step, -g.ox / g.step, -g.oy / g.step);
    x.fillStyle = x.strokeStyle = '#fff';
    x.lineCap = x.lineJoin = 'round';
    if (!draw(x)) { c.width = c.height = 0; return null; }
    const d = x.getImageData(0, 0, g.gw, g.gh).data, a = new Float32Array(g.gw * g.gh);
    c.width = c.height = 0;
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255;
    return a;
  }
  // blur (round the hex corners), rough noise (organic outline), extend past the edges
  function shapeField(doc, g, F, blur, rough, seed) {
    if (blur >= 1) MM.blur(F, g.gw, g.gh, blur / g.step, 3);
    if (rough > 0) {
      const S = doc.hexSize, P1 = new MM.Perlin(seed), P2 = new MM.Perlin(seed + 9), f1 = 1 / (S * 0.75), f2 = 1 / (S * 0.17), ts = MM.Hex.texShift(doc);
      for (let j = 0, i = 0; j < g.gh; j++) for (let x = 0; x < g.gw; x++, i++) {
        if (F[i] < 0.01) continue;
        const mx = g.ox + x * g.step - ts.x, my = g.oy + j * g.step - ts.y;
        F[i] += P1.fbm(mx * f1, my * f1, 2) * rough + P2.noise(mx * f2, my * f2) * rough * 0.3;
      }
    }
    return F;
  }
  function closeField(doc, g, F) {
    const { gw, gh, step, ox, oy } = g, cx = (x) => Math.round((Math.max(0, Math.min(doc.width, x)) - ox) / step), cy = (y) => Math.round((Math.max(0, Math.min(doc.height, y)) - oy) / step);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const x = ox + i * step, y = oy + j * step;
      if (i === 0 || j === 0 || i === gw - 1 || j === gh - 1) { F[j * gw + i] = -1; continue; }
      if (x < 0 || y < 0 || x > doc.width || y > doc.height) F[j * gw + i] = F[cy(y) * gw + cx(x)];
    }
    return F;
  }
  function sampleF(F, g, x, y) { return MM.bilinear(F, g.gw, g.gh, (x - g.ox) / g.step, (y - g.oy) / g.step); }

  // marching squares: closed outlines (map units) where F crosses thr
  function contours(F, g, thr, minPts = 10) {
    const { gw, gh } = g, adj = new Map(), segs = [], pos = new Map();
    const at = (i, j) => F[j * gw + i];
    const ip = (i0, j0, i1, j1) => { const a = at(i0, j0), b = at(i1, j1), t = (thr - a) / (b - a); return [g.ox + (i0 + (i1 - i0) * t) * g.step, g.oy + (j0 + (j1 - j0) * t) * g.step]; };
    const link = (e, k) => { const l = adj.get(e); if (l) l.push(k); else adj.set(e, [k]); };
    for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
      const a = at(i, j) > thr, b = at(i + 1, j) > thr, c = at(i + 1, j + 1) > thr, d = at(i, j + 1) > thr;
      if (a === b && b === c && c === d) continue;
      const T = (j * gw + i) * 2, R = (j * gw + i + 1) * 2 + 1, B = ((j + 1) * gw + i) * 2, L = (j * gw + i) * 2 + 1;
      const E = { [T]: () => ip(i, j, i + 1, j), [R]: () => ip(i + 1, j, i + 1, j + 1), [B]: () => ip(i, j + 1, i + 1, j + 1), [L]: () => ip(i, j, i, j + 1) };
      const cross = [];
      if (a !== b) cross.push(T);
      if (b !== c) cross.push(R);
      if (c !== d) cross.push(B);
      if (d !== a) cross.push(L);
      let pairs;
      if (cross.length === 2) pairs = [cross];
      else { const mid = (at(i, j) + at(i + 1, j) + at(i + 1, j + 1) + at(i, j + 1)) / 4 > thr; pairs = mid === a ? [[T, R], [B, L]] : [[L, T], [R, B]]; }
      for (const [e1, e2] of pairs) {
        if (!pos.has(e1)) pos.set(e1, E[e1]());
        if (!pos.has(e2)) pos.set(e2, E[e2]());
        segs.push([e1, e2]); link(e1, segs.length - 1); link(e2, segs.length - 1);
      }
    }
    const used = new Uint8Array(segs.length), lines = [];
    const walk = (e, chain) => {
      for (;;) {
        const k = (adj.get(e) || []).find((q) => !used[q]);
        if (k === undefined) return;
        used[k] = 1; e = segs[k][0] === e ? segs[k][1] : segs[k][0]; chain.push(e);
      }
    };
    for (let k = 0; k < segs.length; k++) {
      if (used[k]) continue;
      used[k] = 1;
      const fwd = [segs[k][0], segs[k][1]];
      walk(fwd[1], fwd);
      const back = [];
      walk(fwd[0], back);
      const ids = [...back.reverse(), ...fwd];
      if (ids.length > minPts) lines.push(ids.map((e) => pos.get(e)));
    }
    return lines;
  }

  /* ---------- pen strokes, kept in a few weight buckets so each layer is a handful of stroke() calls ---------- */
  const NB = 4;
  const newInk = () => ({ main: Array.from({ length: NB }, () => new Path2D()), ghost: Array.from({ length: NB }, () => new Path2D()) });
  function addRun(p2, pts) { pts.forEach(([x, y], k) => (k ? p2.lineTo(x, y) : p2.moveTo(x, y))); }
  function strokeInk(ctx, ink, lw, J, color, alpha = 1) {
    ctx.save();
    ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = 0; i < NB; i++) {
      const w = lw * (1 + J * (i / (NB - 1) - 0.5) * 0.6);
      ctx.globalAlpha = alpha; ctx.lineWidth = w; ctx.stroke(ink.main[i]);
      ctx.globalAlpha = alpha * 0.3 * Math.min(1, J); ctx.lineWidth = w * 0.6; ctx.stroke(ink.ghost[i]);
    }
    ctx.restore();
  }
  // A long line is never one stroke: the pen is lifted every 25–70 U, the runs overlap or leave a hair gap, each
  // run drifts sideways on its own with its own weight, and some get a faint second pass beside them.
  function penLine(path, seed, J, ink) {
    const pts = resample(path, 1.5 * U), rand = MM.rng(seed >>> 0), P = new MM.Perlin(seed), j = (v) => (rand() * 2 - 1) * v;
    for (let i = 0; i < pts.length - 1;) {
      const n = Math.round((25 + rand() * 45) / 1.5), i0 = Math.max(0, i - (rand() < 0.6 ? 1 : 0)), i1 = Math.min(pts.length - 1, i + n);
      const off = j(0.3 * U * J), amp = 0.35 * U * J, ph = rand() * 100, bi = Math.floor(rand() * NB), run = [];
      for (let k = i0; k <= i1; k++) {
        const [x, y, a] = pts[k], d = off + P.noise((k - i0) / 14 + ph, ph) * 2 * amp;
        run.push([x - Math.sin(a) * d, y + Math.cos(a) * d]);
      }
      addRun(ink.main[bi], run);
      if (rand() < 0.45 * J) {
        const g = (0.4 + rand() * 0.4) * U * (rand() < 0.5 ? -1 : 1), k0 = Math.floor(run.length * rand() * 0.3), k1 = run.length - Math.floor(run.length * rand() * 0.3);
        addRun(ink.ghost[bi], run.slice(k0, k1).map(([x, y], k) => { const a = pts[Math.min(pts.length - 1, i0 + k0 + k)][2]; return [x - Math.sin(a) * g, y + Math.cos(a) * g]; }));
      }
      i = i1 + (rand() < 0.25 ? 1 : 0);
    }
  }
  // tracks: uneven dashes, each a short bowed stroke whose ends wander
  function penDashes(path, seed, J, ink) {
    const L = pathLen(path), rand = MM.rng(seed >>> 0), j = (v) => (rand() * 2 - 1) * v;
    for (let s = rand() * 3 * U; s < L;) {
      const d = (3.5 + rand() * 3.5) * U, a = pointAt(path, s), b = pointAt(path, Math.min(L, s + d)), nx = -Math.sin(a[2]), ny = Math.cos(a[2]);
      const x0 = a[0] + nx * j(0.3 * U * J), y0 = a[1] + ny * j(0.3 * U * J), x1 = b[0] + nx * j(0.3 * U * J), y1 = b[1] + ny * j(0.3 * U * J), bow = j(0.35 * U * J);
      const p = ink.main[Math.floor(rand() * NB)];
      p.moveTo(x0, y0); p.quadraticCurveTo((x0 + x1) / 2 + nx * bow, (y0 + y1) / 2 + ny * bow, x1, y1);
      s += d + (1.8 + rand() * 1.8 * (0.5 + J * 0.5)) * U;
    }
  }

  /* ---------- ridges: hachures ---------- */
  /* One row of short downhill strokes per level. Starts are unevenly spaced; the start line bows out in small
     festoons (the swing of the hand) and lengths rise and fall with them; neighbouring strokes share a lean that
     drifts slowly. Direction comes from the row line's normal over a short window, not a field gradient, which the
     rough noise would make cross and bunch into tufts.
     Where several levels share a border (a cliff) the rows stack up towards the hill: the lowest level's row stays at
     the foot and each level above starts one row further in, nearly touching, so a 3-level cliff shows three rows
     you can count. That is the zero line of sigma_M = max over j <= M of (sdf_j + (M - j) * pitch), with sdf_j the
     signed distance to level j's outline (negative inside): on a lone slope it is the level's own outline; where the
     levels part into terraces each row slides back out to its own outline, smoothly, and rows never cross. Stacked
     rows are drawn a quarter shorter so a cliff stays narrow. */
  const smoothstep = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  // exact Euclidean distance transform (Felzenszwalb & Huttenlocher), in cells, to the nearest cell with feat = 1
  function edt(feat, w, h) {
    const INF = 1e20, n = Math.max(w, h), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1), out = new Float64Array(w * h);
    const one = (len) => {
      let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < len; q++) {
        let s;
        while ((s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])) <= z[k]) k--;
        k++; v[k] = q; z[k] = s; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) ** 2 + f[v[k]]; }
    };
    for (let i = 0; i < w * h; i++) out[i] = feat[i] ? 0 : INF;
    for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = out[y * w + x]; one(h); for (let y = 0; y < h; y++) out[y * w + x] = d[y]; }
    for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) f[x] = out[y * w + x]; one(w); for (let x = 0; x < w; x++) out[y * w + x] = Math.sqrt(d[x]); }
    return out;
  }
  // signed distance (map units) to the 0.5 outline of F: negative inside
  function signedDist(F, g) {
    const n = F.length, inside = new Uint8Array(n), outside = new Uint8Array(n);
    for (let i = 0; i < n; i++) { if (F[i] > 0.5) inside[i] = 1; else outside[i] = 1; }
    const dOut = edt(inside, g.gw, g.gh), dIn = edt(outside, g.gw, g.gh), D = new Float32Array(n);
    for (let i = 0; i < n; i++) D[i] = (inside[i] ? -(dIn[i] - 0.5) : dOut[i] - 0.5) * g.step;
    return D;
  }
  // strokes along the zero line(s) of row field Rf (level M's row), pointing out of it
  function rowHachures(doc, SD, M, Rf, g, lines, row, pitch, seed, st, ink) {
    const S = doc.hexSize, J = st.inkJitter ?? 1, fest = st.inkFestoon !== false, top = SD.length - 1;
    const rand = MM.rng(seed * 977 + 1), P = new MM.Perlin(seed * 13 + 5), P2 = new MM.Perlin(seed * 29 + 3);
    const rv = (x, y) => sampleF(Rf, g, x, y), sd = (k, x, y) => sampleF(SD[k], g, x, y), e = 3 * g.step;
    const spacing = (2.35 * U) / Math.max(0.2, st.inkHachDensity ?? 1);
    lines.forEach((line, li) => {
      const pts = wob(boxSmooth(resample(line, 1.5 * U), 4), 1.1 * U * J, P2, seed * 50 + li);
      let s = 0, next = 0, prev = pts[0];
      const swing = (8 + 5 * rand()) * U;
      for (let i = 1; i < pts.length; i++) {
        const [x, y] = pts[i];
        s += Math.hypot(x - prev[0], y - prev[1]); prev = pts[i];
        if (s < next) continue;
        const slow = Math.max(0, Math.min(1, P.fbm(s / (30 * U), li * 7.3, 2) + 0.5));
        next = s + spacing * (0.72 + 0.56 * rand() * J + (1 - Math.min(1, J)) * 0.28) * (0.85 + 0.3 * slow);
        if (rand() < 0.03 * J) { next += 2.5 * U; continue; }
        const pa = pts[Math.max(0, i - 4)], pb = pts[Math.min(pts.length - 1, i + 4)], tl = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) || 1;
        let ux = -(pb[1] - pa[1]) / tl, uy = (pb[0] - pa[0]) / tl;
        if (rv(x + ux * e, y + uy * e) < rv(x - ux * e, y - uy * e)) { ux = -ux; uy = -uy; } // down the slope = up the row field
        const ph = (s % swing) / swing, bump = fest ? Math.sin(ph * Math.PI) : 0.5;
        const lean = ((slow - 0.5) * 0.3 + (rand() - 0.5) * 0.12) * J;
        [ux, uy] = [ux * Math.cos(lean) - uy * Math.sin(lean), ux * Math.sin(lean) + uy * Math.cos(lean)];
        let Ln = row * (fest ? 0.85 + 0.3 * bump : 1) * (1 + (rand() - 0.5) * 0.25 * J);
        if (rand() < 0.06 * J) Ln *= 0.55;
        // stacked rows (a cliff) are a quarter shorter: this row was pushed in by the levels below, or the level
        // above has its row just uphill
        const pushed = smoothstep(0, pitch * 0.5, rv(x, y) - sd(M, x, y));
        const under = M < top ? 1 - smoothstep(pitch, pitch * 2.5, sd(M + 1, x, y)) : 0;
        Ln *= 1 - 0.25 * Math.max(pushed, under);
        const st0 = (0.4 + (rand() - 0.5) * 1.2 * J + (fest ? bump * 1.2 : 0)) * U;
        // stop where the stroke would run into another slope (the row field stops growing with distance)
        for (let t = S / 15; t < Ln; t += g.step) if (rv(x + ux * (st0 + t), y + uy * (st0 + t)) < st0 + t - S * 0.1) { Ln = Math.max(2 * U, t - S / 15); break; }
        if (Ln < 1.5 * U) continue;
        const nx = -uy, ny = ux, jj = (v) => (rand() * 2 - 1) * v;
        const x0 = x + ux * st0, y0 = y + uy * st0;
        const x1 = x0 + ux * Ln * (1 + jj(0.08 * J)) + nx * Ln * jj(0.06 * J), y1 = y0 + uy * Ln * (1 + jj(0.08 * J)) + ny * Ln * jj(0.06 * J);
        const bow = (jj(0.06) + (slow - 0.5) * 0.12) * Ln * J, kx = (x0 + x1) / 2 + nx * bow, ky = (y0 + y1) / 2 + ny * bow;
        const bi = Math.max(0, Math.min(NB - 1, Math.floor((rand() * 0.6 + (1 - slow) * 0.4) * NB)));
        ink.main[bi].moveTo(x0, y0); ink.main[bi].quadraticCurveTo(kx, ky, x1, y1);
        // faint second pass: starts a touch later, ends a touch sooner, drifts to one side
        const go = (0.35 + rand() * 0.6) * U * J * (rand() < 0.5 ? -1 : 1), f0 = 0.05 + rand() * 0.15, f1 = 0.95 - rand() * 0.2;
        const qp = (u) => { const w = 1 - u; return [w * w * x0 + 2 * w * u * kx + u * u * x1 + nx * go, w * w * y0 + 2 * w * u * ky + u * u * y1 + ny * go]; };
        const p0 = qp(f0), p1 = qp(f1), pm = qp((f0 + f1) / 2);
        ink.ghost[bi].moveTo(p0[0], p0[1]); ink.ghost[bi].quadraticCurveTo(2 * pm[0] - (p0[0] + p1[0]) / 2, 2 * pm[1] - (p0[1] + p1[1]) / 2, p1[0], p1[1]);
      }
    });
  }
  function ridgeLayer(doc) {
    const st = doc.style, S = doc.hexSize;
    const key = [gridKey(doc), hexKey(doc, (h) => h.e | 0), st.levelSmooth, st.levelWarp, st.inkHachLength, st.inkHachDensity, st.inkJitter, st.inkFestoon].join('|');
    return cached('ridges', key, () => {
      const g = makeGrid(doc, S * 0.05), seed = doc.seed | 0, ink = newInk();
      let maxE = 0;
      for (const k in doc.hexes) maxE = Math.max(maxE, doc.hexes[k].e | 0);
      // every level is roughened with the same noise, so where levels share a border (a cliff) their outlines coincide
      const SD = [null], top = Math.min(maxE, 5);
      for (let L = 1; L <= top; L++) {
        const m = rasterHexes(doc, g, (h) => (h.e | 0) >= L);
        if (!m) break;
        SD.push(signedDist(closeField(doc, g, shapeField(doc, g, m, st.levelSmooth * S * 0.45, st.levelWarp * 0.9, seed * 31)), g));
      }
      const row = (st.inkHachLength ?? 0.25) * S * 0.85, pitch = row * 0.9;
      for (let M = 1; M < SD.length; M++) {
        const Rf = new Float32Array(SD[M].length), neg = new Float32Array(Rf.length);
        for (let i = 0; i < Rf.length; i++) {
          let r = -1e9;
          for (let j = 1; j <= M; j++) r = Math.max(r, SD[j][i] + (M - j) * pitch);
          Rf[i] = r; neg[i] = -r;
        }
        rowHachures(doc, SD, M, Rf, g, contours(neg, g, 0), row, pitch, seed + M * 101, st, ink);
      }
      return [ink];
    });
  }

  /* ---------- water ---------- */
  // rivers up to this size (hex widths) are a single blue line; wider ones are banks with water between
  const isBrook = (rv, st) => MM.riverSize(rv.ref, st).size <= (st.inkBrookMax ?? 0.2);
  function waterLayer(doc, dense) {
    const st = doc.style, S = doc.hexSize;
    const key = [gridKey(doc), hexKey(doc, (h) => h.t === 'water' && 1), JSON.stringify(doc.rivers), JSON.stringify(doc.bigRivers || []), st.waterSmooth, st.waterWarp, st.inkBrookMax, st.inkJitter].join('|');
    return cached('water', key, () => {
      const g = makeGrid(doc, S * 0.035), seed = doc.seed | 0, J = st.inkJitter ?? 1;
      let F = rasterHexes(doc, g, (h) => h.t === 'water');
      if (F) shapeField(doc, g, F, st.waterSmooth * S * 0.45, st.waterWarp * 0.5, seed * 17 + 3);
      else F = new Float32Array(g.gw * g.gh);
      const bigs = (doc.bigRivers || []).filter((b) => b.pts.length >= 3), step = S * 0.05;
      const layer = (island) => shapeRaster(g, (x) => {
        let any = false;
        for (const b of bigs) {
          if (!!b.island !== island) continue;
          const p = MM.closedSmooth(b.pts, step);
          x.beginPath(); p.forEach((q, i) => (i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]))); x.closePath(); x.fill();
          any = true;
        }
        return any;
      });
      const pm = layer(false), im = layer(true);
      if (pm) for (let i = 0; i < F.length; i++) F[i] = Math.max(F[i], pm[i]);
      if (im) for (let i = 0; i < F.length; i++) F[i] = Math.min(F[i], 1 - im[i]);
      const wide = dense.rivers.filter((rv) => !isBrook(rv, st)), brooks = dense.rivers.filter((rv) => isBrook(rv, st));
      if (wide.length) {
        const m = shapeRaster(g, (x) => {
          for (const rv of wide) for (let i = 0; i < rv.pts.length - 1; i++) {
            x.lineWidth = (rv.widths[i] + rv.widths[i + 1]) / 2;
            if (x.lineWidth <= 0) continue;
            x.beginPath(); x.moveTo(rv.pts[i][0], rv.pts[i][1]); x.lineTo(rv.pts[i + 1][0], rv.pts[i + 1][1]); x.stroke();
          }
          return true;
        });
        for (let i = 0; i < F.length; i++) F[i] = Math.max(F[i], m[i]);
      }
      closeField(doc, g, F);
      const lines = contours(F, g, 0.5, 6).map((l) => boxSmooth(l, 2));
      const fill = new Path2D(), banks = newInk(), brookInk = newInk(), P = new MM.Perlin(seed + 77);
      for (const l of lines) { addRun(fill, l); fill.closePath(); }
      lines.forEach((l, i) => penLine([...l, l[0]], seed * 7 + i * 13 + 1, J, banks));
      brooks.forEach((rv, i) => penLine(wob(rv.pts, 0.8 * U * J, P, i + 3), seed * 11 + i * 17 + 5, J, brookInk));
      return { F, g, fill, banks, brookInk, wet: (x, y) => sampleF(F, g, x, y) > 0.4 };
    });
  }

  /* ---------- obstruction raster: where trees, tufts and fields must not go ---------- */
  function obstruction(doc, dense, water, towns) {
    const st = doc.style, S = doc.hexSize, g = makeGrid(doc, 2 * U);
    const roadW = st.roadWidth * S;
    const a = shapeRaster(g, (x) => {
      for (const rd of dense.roads) { x.lineWidth = roadW * (rd.ref.w ?? 1) + 6 * U; x.beginPath(); rd.pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.stroke(); }
      for (const rv of dense.rivers) { x.lineWidth = (isBrook(rv, st) ? 0 : Math.max(...rv.widths)) + 6 * U; x.beginPath(); rv.pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.stroke(); }
      for (const wk of dense.works) { x.lineWidth = S * 0.25; x.beginPath(); wk.pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.stroke(); }
      for (const f of doc.forts || []) { const gm = MM.fortGeometry(f, S); x.beginPath(); gm.main.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.closePath(); x.lineWidth = S * 0.3; x.fill(); x.stroke(); }
      for (const t of towns) for (const pl of t.plots) { x.beginPath(); pl.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.closePath(); x.lineWidth = 4 * U; x.fill(); x.stroke(); }
      return true;
    });
    return (x, y) => sampleF(a, g, x, y) > 0.05 || water.wet(x, y);
  }

  /* ---------- villages: olive plots behind the houses, solid ink buildings ---------- */
  function townLayer(doc, dense) {
    const st = doc.style, S = doc.hexSize, R = MM._render, out = [];
    const plotFor = (x, y, w, h, ang, seed, near) => {
      const rnd = MM.rng(seed >>> 0), c = Math.cos(ang), s = Math.sin(ang);
      // which side of the building faces away from the road: the plot runs back that way
      let side = 1;
      if (near) side = (x - near.x) * -s + (y - near.y) * c < 0 ? -1 : 1;
      const pw = w * (1.15 + rnd() * 0.35) + 2 * U, back = h * (1.6 + rnd() * 1.6) + 3 * U, front = h / 2 + (near ? 1.2 * U : h * 0.6);
      const sk = (rnd() - 0.5) * w * 0.25;
      return [[-pw / 2, -front], [pw / 2, -front], [pw / 2 + sk, back], [-pw / 2 + sk * 0.5, back]].map(([u, v]) => [x + u * c - v * side * s, y + u * s + v * side * c]);
    };
    const nearRoad = (x, y) => { let best = null; for (const rd of dense.roads) { const n = MM.nearestOnPath(rd.pts, x, y); if (n && (!best || n.d < best.d)) best = n; } return best && best.d < S * 0.6 ? best : null; };
    for (const town of doc.towns) {
      const tw = R.townWalls(town, doc, dense), plots = [];
      // a fill-area town is one built-up block: a single olive ground round all its houses, not a plot per house
      if (town.layout === 'fill') { const area = tw.buildings.length > 1 && R.townCurtain(tw.buildings, S); if (area) plots.push(area); }
      else tw.buildings.forEach((b, i) => plots.push(plotFor(b.x, b.y, b.w, b.h, b.ang, (town.seed >>> 0) + i * 31, nearRoad(b.x, b.y))));
      out.push({ town, tw, plots, color: R.townColor(town, st) });
    }
    for (const h of doc.houses || []) {
      const gm = MM.housePlace(h, doc, dense), w = Math.max(...gm.rects.map((r) => r[0] + r[2])) - Math.min(...gm.rects.map((r) => r[0]));
      const hh = Math.max(...gm.rects.map((r) => r[1] + r[3])) - Math.min(...gm.rects.map((r) => r[1]));
      out.push({ house: h, gm, plots: [plotFor(gm.x, gm.y, w, hh, gm.ang, MM.hashStr(h.id || 'h'), nearRoad(gm.x, gm.y))], color: R.townColor(h, st) });
    }
    return out;
  }
  function olive(ctx, pts, fill, edge, lw) {
    ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (edge) { ctx.strokeStyle = edge; ctx.lineWidth = lw; ctx.stroke(); }
  }

  /* ---------- trees ---------- */
  // A lumpy crown washed in one of a few greens that sits a touch off its ink line (a wash never quite registers
  // with the pen), an outline loop that may not close, and a short leaning trunk. Seeded by position.
  function drawTree(ctx, x, y, r, st, J, ts) {
    const rand = MM.rng((Math.round((x - ts.x) * 3.1) * 7919 + Math.round((y - ts.y) * 1.7)) >>> 0), j = (v) => (rand() * 2 - 1) * v;
    const cx = x + j(0.2 * U * J), cy = y - r * 0.8, n = 6 + Math.floor(rand() * 3), a0 = rand() * 6.283, pts = [];
    for (let k = 0; k < n; k++) { const a = a0 + ((k + j(0.25 * J)) / n) * 6.283, rr = r * (0.86 + j(0.18 * J)); pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr * 0.95]); }
    const loop = (dx, dy, to) => {
      ctx.beginPath();
      for (let k = 0; k <= to; k++) {
        const a = pts[k % n], b = pts[(k + 1) % n], mx = (a[0] + b[0]) / 2 + dx, my = (a[1] + b[1]) / 2 + dy;
        if (k === 0) ctx.moveTo(mx, my); else ctx.quadraticCurveTo(a[0] + dx, a[1] + dy, mx, my);
      }
    };
    ctx.strokeStyle = st.inkColor; ctx.lineWidth = (0.5 + rand() * 0.2) * U;
    ctx.beginPath(); ctx.moveTo(cx + j(0.2 * U), cy + r * 0.6); ctx.lineTo(x + j(0.5 * U * J), y + r * (0.75 + rand() * 0.3)); ctx.stroke();
    const greens = st.inkTreeColors;
    loop(j(0.45 * U * J), j(0.45 * U * J), n); ctx.fillStyle = greens[Math.floor(rand() * greens.length)]; ctx.fill();
    const gap = rand() < 0.5 * J ? Math.floor(rand() * 2) + 1 : 0;
    loop(0, 0, n - gap); ctx.strokeStyle = st.inkTreeOutline; ctx.lineWidth = (0.42 + rand() * 0.2) * U; ctx.stroke();
  }
  function treeLayer(doc, dense, blocked, depKey) {
    const st = doc.style, S = doc.hexSize;
    const key = [gridKey(doc), hexKey(doc, (h) => h.t || ''), depKey, st.forestSmooth, st.forestWarp, st.inkTreeSize, st.inkTreeSpacing, st.inkLoneTrees].join('|');
    return cached('trees', key, () => {
      const out = [], seed = doc.seed | 0, rand = MM.rng(seed * 41 + 5), r0 = 2 * U * (st.inkTreeSize ?? 1);
      const g = makeGrid(doc, S * 0.05), m = rasterHexes(doc, g, (h) => h.t === 'forest');
      if (m) {
        const F = closeField(doc, g, shapeField(doc, g, m, st.forestSmooth * S * 0.35, st.forestWarp * 1.1, seed * 7 + 44));
        const sp = 6.2 * U * (st.inkTreeSpacing ?? 1);
        for (let y = -sp, row = 0; y < doc.height + sp; y += sp * 0.87, row++) for (let x = (row & 1) * sp / 2 - sp; x < doc.width + sp; x += sp) {
          const tx = x + (rand() - 0.5) * sp * 0.75, ty = y + (rand() - 0.5) * sp * 0.75;
          if (sampleF(F, g, tx, ty) > 0.5 && !blocked(tx, ty)) out.push([tx, ty, r0 * (0.95 + rand() * 0.25)]);
        }
      }
      // lone trees and little clumps on open ground (not on fields, marsh or water)
      const M = MM.Kinds.markScale(doc); // lone trees a hex (the reference hex on a map with hidden hexes)
      const n = Math.round(((doc.width * doc.height) / (M * M)) * 0.35 * (st.inkLoneTrees ?? 0.4));
      for (let k = 0; k < n; k++) {
        const x = rand() * doc.width, y = rand() * doc.height, c = rand() < 0.3 ? 2 + Math.floor(rand() * 3) : 1;
        const [q, r] = MM.Hex.fromPixel(x, y, doc), h = doc.hexes[MM.Hex.key(q, r)];
        if (h && h.t && h.t !== 'clear') continue;
        for (let i = 0; i < c; i++) { const tx = x + (rand() - 0.5) * 12 * U, ty = y + (rand() - 0.5) * 8 * U; if (!blocked(tx, ty)) out.push([tx, ty, r0 * (0.9 + rand() * 0.3)]); }
      }
      out.sort((a, b) => a[1] - b[1]);
      return out;
    });
  }

  /* ---------- marsh: reed tufts and short water dashes ---------- */
  function marshLayer(doc, blocked, depKey) {
    const st = doc.style, S = doc.hexSize;
    const key = [gridKey(doc), hexKey(doc, (h) => h.t === 'marsh' && 1), depKey, st.marshSmooth, st.marshWarp, st.inkJitter].join('|');
    return cached('marsh', key, () => {
      const g = makeGrid(doc, S * 0.05), m = rasterHexes(doc, g, (h) => h.t === 'marsh'), ink = newInk(), dots = [];
      if (!m) return { ink, dots };
      const seed = doc.seed | 0, rand = MM.rng(seed * 5 + 9), J = st.inkJitter ?? 1;
      const F = closeField(doc, g, shapeField(doc, g, m, st.marshSmooth * S * 0.45, st.marshWarp * 0.9, seed * 3 + 21));
      const sp = 6.5 * U;
      for (let y = 0, row = 0; y < doc.height; y += sp * 0.8, row++) for (let x = (row & 1) * sp / 2; x < doc.width; x += sp) {
        const tx = x + (rand() - 0.5) * sp * 0.8, ty = y + (rand() - 0.5) * sp * 0.6;
        if (sampleF(F, g, tx, ty) < 0.5 || blocked(tx, ty) || rand() < 0.25) continue;
        const p = ink.main[Math.floor(rand() * NB)], s = (1.6 + rand() * 0.6) * U, kind = rand();
        if (kind < 0.5) { // tuft: a base line and five blades fanning up
          p.moveTo(tx - s * 1.3, ty); p.lineTo(tx + s * 1.3, ty);
          for (const k of [-1, -0.45, 0, 0.45, 1]) { p.moveTo(tx + k * s * 0.5, ty); p.lineTo(tx + k * s * 1.2 + (rand() - 0.5) * 0.3 * U * J, ty - s * (1.5 - Math.abs(k) * 0.5)); }
        } else if (kind < 0.8) { // a short level dash
          const d = (2.5 + rand() * 2.5) * U;
          p.moveTo(tx - d / 2, ty); p.quadraticCurveTo(tx, ty + (rand() - 0.5) * 0.6 * U, tx + d / 2, ty + (rand() - 0.5) * 0.4 * U);
        } else dots.push([tx, ty]);
      }
      return { ink, dots };
    });
  }

  /* ---------- fields: 'field' hexes as small olive enclosures; parcels as flat tinted patches ---------- */
  function fieldLayer(doc) {
    const S = doc.hexSize, out = [];
    for (const key in doc.hexes) {
      if (doc.hexes[key].t !== 'field') continue;
      const [q, r] = MM.Hex.parse(key), [cx, cy] = MM.Hex.center(q, r, doc), rnd = MM.rng(MM.hashStr(MM.Hex.texKey(doc, q, r)) + doc.seed);
      const n = 3 + Math.floor(rnd() * 2);
      for (let j = 0; j < n; j++) {
        const w = S * (0.3 + rnd() * 0.4), h = S * (0.22 + rnd() * 0.35), px = cx + (rnd() - 0.5) * S * 0.8, py = cy + (rnd() - 0.5) * S * 0.8;
        const a = (rnd() < 0.5 ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.5, sk = (rnd() - 0.5) * w * 0.2, c = Math.cos(a), s = Math.sin(a);
        // enclosures don't overlap: skip one whose centre comes too close to another's
        const rad = Math.max(w, h) * 0.5;
        if (out.some((f) => Math.hypot(f.x - px, f.y - py) < (f.rad + rad) * 0.85)) continue;
        out.push(Object.assign([[-w / 2, -h / 2], [w / 2 + sk, -h / 2], [w / 2, h / 2], [-w / 2 - sk * 0.5, h / 2]].map(([u, v]) => [px + u * c - v * s, py + u * s + v * c]), { x: px, y: py, rad }));
      }
    }
    return out;
  }
  function drawParcels(ctx, doc, J) {
    const st = doc.style, ink = newInk();
    for (const p of doc.parcels || []) {
      if (!p.pts || p.pts.length < 3) continue;
      const ti = MM.PARCEL_TINTS.indexOf(p.tint);
      if (ti >= 0 && (p.tintStrength ?? 1) > 0) {
        ctx.save(); ctx.globalAlpha = Math.min(1, p.tintStrength ?? 1);
        olive(ctx, p.pts, st.inkParcelTints[ti]); ctx.restore();
      }
      const tex = p.texture || 'none', str = p.strength ?? 0.5;
      if (tex !== 'none' && tex !== 'orchard' && str > 0) { // ruled lines as thin pen strokes, clipped to the parcel (orchards: watercolour only for now)
        ctx.save();
        ctx.beginPath(); p.pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.closePath(); ctx.clip();
        const lines = newInk(), rnd = MM.rng(((p.seed | 0) * 7919 + 3) >>> 0);
        for (const extra of tex === 'cross' ? [0, 90] : [0]) {
          const a = ((p.angle ?? 0) + extra) * (Math.PI / 180), co = Math.cos(a), si = Math.sin(a);
          let cx = 0, cy = 0; for (const q of p.pts) { cx += q[0]; cy += q[1]; } cx /= p.pts.length; cy /= p.pts.length;
          let R = 0; for (const q of p.pts) R = Math.max(R, Math.hypot(q[0] - cx, q[1] - cy));
          const sp = (3 + (p.thickness ?? 0.6) * 3) * U;
          for (let v = -R; v < R; v += sp * (0.85 + rnd() * 0.3)) penLine([[cx - R * co - v * si, cy - R * si + v * co], [cx + R * co - v * si, cy + R * si + v * co]], rnd() * 1e6, J, lines);
        }
        strokeInk(ctx, lines, (p.thickness ?? 0.6) * 0.5 * U, J, tex === 'pale' ? st.inkPaper : st.inkOliveEdge, Math.min(1, str * 1.2));
        ctx.restore();
      }
      penLine([...p.pts, p.pts[0]], MM.hashStr(p.id || 'p') + 7, J, ink);
    }
    strokeInk(ctx, ink, 0.45 * U, J, st.inkOliveEdge);
  }

  /* ---------- roads and bridges ---------- */
  function drawRoads(ctx, doc, dense, J) {
    const st = doc.style, S = doc.hexSize, lw = (st.inkLineWeight ?? 0.25) * MM.PXMM;
    const tracks = newInk(), roads = newInk(), sides = newInk();
    dense.roads.forEach((rd, i) => {
      const cls = rd.ref.cls || 'road', seed = MM.hashStr(rd.ref.id || 'r' + i) + (doc.seed | 0);
      if (cls === 'track') penDashes(rd.pts, seed, J, tracks);
      else if (cls === 'road') penLine(rd.pts, seed, J, roads);
      else {
        // chaussée: clear the ground, then each edge is its own hand-ruled line
        const w = st.roadWidth * S * (rd.ref.w ?? 1.7);
        ctx.save(); ctx.strokeStyle = st.inkPaper; ctx.lineWidth = w; ctx.lineCap = ctx.lineJoin = 'round';
        ctx.beginPath(); rd.pts.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); ctx.restore();
        const rs = resample(rd.pts, 1.5 * U), h = w / 2;
        for (const sd of [-1, 1]) penLine(rs.map(([x, y, a]) => [x - Math.sin(a) * h * sd, y + Math.cos(a) * h * sd]), seed * 2 + sd, J, sides);
      }
    });
    strokeInk(ctx, tracks, lw * 0.7, J, st.inkColor);
    strokeInk(ctx, roads, lw, J, st.inkColor);
    strokeInk(ctx, sides, lw * 0.8, J, st.inkColor);
  }
  function drawBridges(ctx, doc, dense, J) {
    const st = doc.style, S = doc.hexSize, lw = (st.inkLineWeight ?? 0.25) * MM.PXMM;
    for (const b of MM.bridges(doc, dense)) {
      const ts = MM.Hex.texShift(doc), rnd = MM.rng((Math.round(b.x - ts.x) * 31 + Math.round(b.y - ts.y)) >>> 0), j = (v) => (rnd() * 2 - 1) * v;
      const half = b.w / 2 + 2 * U, off = (st.roadWidth * S * Math.max(0.8, b.rw ?? 1)) / 2 + 1.2 * U;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.ang);
      ctx.strokeStyle = st.inkColor; ctx.lineCap = 'round';
      if (b.kind === 'ford') {
        ctx.lineWidth = lw * 0.7; ctx.setLineDash([2 * U, 1.6 * U]);
        ctx.beginPath(); for (const sd of [-1, 1]) { ctx.moveTo(-half, sd * off); ctx.lineTo(half, sd * off); } ctx.stroke();
      } else {
        ctx.fillStyle = st.inkPaper; ctx.fillRect(-half, -off, half * 2, off * 2);
        ctx.lineWidth = lw * 0.85; ctx.beginPath();
        for (const sd of [-1, 1]) {
          const e = 1.8 * U;
          ctx.moveTo(-half - e + j(0.3 * U * J), sd * (off + 1.6 * U)); ctx.lineTo(-half, sd * off + j(0.2 * U * J));
          ctx.quadraticCurveTo(0, sd * off + j(0.4 * U * J), half, sd * off + j(0.2 * U * J)); ctx.lineTo(half + e + j(0.3 * U * J), sd * (off + 1.6 * U));
        }
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /* ---------- lettering: glyph by glyph, each with a touch of tilt, size and baseline jitter ---------- */
  function drawText(ctx, st, l) {
    const jit = st.inkLetterJitter ?? 1;
    const font = !l.font || l.font === st.labelFont ? st.inkLabelFont : l.font;
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate((l.rot || 0) * (Math.PI / 180));
    ctx.font = MM.labelFont(Object.assign({}, l, { font }), st);
    ctx.fillStyle = l.color || st.labelColor;
    ctx.globalAlpha = l.alpha ?? 0.95;
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    const text = [...l.text], sp = (l.spacing ?? st.labelSpacing) * l.size * 0.1;
    const ws = text.map((ch) => ctx.measureText(ch).width), total = ws.reduce((a, b) => a + b, 0) + sp * Math.max(0, ws.length - 1);
    const al = l.align || 'center';
    let x = al === 'center' ? -total / 2 : al === 'right' || al === 'end' ? -total : 0;
    text.forEach((ch, i) => {
      const h = (a) => MM.rng(MM.hashStr(l.text + i + a))() - 0.5;
      ctx.save();
      ctx.translate(x + ws[i] / 2, h('y') * l.size * 0.07 * jit);
      ctx.rotate(h('r') * 0.09 * jit);
      const s = 1 + h('s') * 0.1 * jit;
      ctx.scale(s, s);
      ctx.fillText(ch, 0, 0);
      ctx.restore();
      x += ws[i] + sp;
    });
    ctx.restore();
  }

  /* ---------- compose ---------- */
  MM.renderInk = function (doc, k) {
    const t0 = performance.now(), st = doc.style, S = doc.hexSize, R = MM._render, J = st.inkJitter ?? 1;
    const W = Math.max(1, Math.round(doc.width * k)), H = Math.max(1, Math.round(doc.height * k));
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = st.inkPaper; ctx.fillRect(0, 0, W, H);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    const dense = MM.densePaths(doc);
    const lw = (st.inkLineWeight ?? 0.25) * MM.PXMM;

    // what trees, tufts and fields steer round: roads, water, works, forts and village plots
    const water = waterLayer(doc, dense), towns = townLayer(doc, dense);
    const depKey = JSON.stringify([doc.roads.map((r) => [r.pts, r.w, r.cls]), doc.rivers, doc.bigRivers, doc.works, doc.forts, doc.towns, doc.houses, st.roadWidth, st.buildingScale]);
    let blockedFn = null;
    const blocked = (x, y) => (blockedFn || (blockedFn = obstruction(doc, dense, water, towns)))(x, y);

    R.drawGrid(ctx, doc);
    for (const ink of ridgeLayer(doc)) strokeInk(ctx, ink, (st.inkHachWeight ?? 0.15) * MM.PXMM, J, st.inkHachColor, 0.92);

    // flat olive ground: field enclosures, parcels, village plots, walled-town and fort grounds
    const fields = fieldLayer(doc), fieldInk = newInk();
    for (const f of fields) { olive(ctx, f, st.inkOlive); penLine([...f, f[0]], Math.round(f[0][0] * 7 + f[0][1]), J, fieldInk); }
    strokeInk(ctx, fieldInk, 0.45 * U, J, st.inkOliveEdge);
    drawParcels(ctx, doc, J);
    const inkDoc = Object.assign({}, doc, { style: Object.assign({}, st, { worksColor: st.inkColor, worksEarth: st.inkOlive, fortGround: st.inkOlive, townRampart: st.inkOlive, wallColor: st.inkColor }) });
    R.drawFortGrounds(ctx, inkDoc);
    for (const t of towns) if (t.tw && t.tw.poly) olive(ctx, t.tw.poly, st.inkOlive);
    for (const t of towns) for (const p of t.plots) olive(ctx, p, st.inkOlive);
    for (const t of towns) for (const p of t.plots) olive(ctx, p, null, st.inkOliveEdge, 0.4 * U);

    // water: pale fill, then the blue banks and brooks; marsh over it
    ctx.save(); ctx.fillStyle = st.inkWaterFill; ctx.fill(water.fill, 'evenodd'); ctx.restore();
    strokeInk(ctx, water.banks, lw, J, st.inkWater);
    strokeInk(ctx, water.brookInk, lw * 1.15, J, st.inkWater);
    const marsh = marshLayer(doc, blocked, depKey);
    strokeInk(ctx, marsh.ink, lw * 0.6, J, st.inkMarsh);
    ctx.fillStyle = st.inkMarsh;
    for (const [x, y] of marsh.dots) { ctx.beginPath(); ctx.arc(x, y, 0.38 * U, 0, 7); ctx.fill(); }

    drawRoads(ctx, doc, dense, J);
    drawBridges(ctx, doc, dense, J);
    R.drawWorks(ctx, inkDoc, dense);
    R.drawForts(ctx, inkDoc, dense);

    // villages: walls in ink, then the buildings
    for (const t of towns) {
      if (!t.town) continue;
      const { buildings, walls, poly } = t.tw;
      if (walls === 'bastion') R.handWork(ctx, inkDoc, dense, R.closedDense(poly, S * 0.04), true, { seed: (t.town.seed >>> 0) + 101, mid: 0.04, band: 0.12, inner: true, bridges: true });
      if (walls === 'wall') R.drawCurtain(ctx, inkDoc, dense, poly, (t.town.seed >>> 0) + 202);
    }
    const roof = (c) => (c === st.townDark ? st.inkBuilding : c === st.townRed ? st.inkRoof : c);
    for (const t of towns) {
      const fill = roof(t.color), edged = fill !== st.inkBuilding;
      ctx.fillStyle = fill;
      ctx.strokeStyle = st.inkColor; ctx.lineWidth = 0.35 * U;
      if (t.town) for (const b of t.tw.buildings) {
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.ang);
        ctx.beginPath(); ctx.rect(-b.w / 2, -b.h / 2, b.w, b.h);
        if (b.L) ctx.rect(b.L.dx - b.L.w / 2, b.L.dy - b.L.h / 2 - b.h * 0.1, b.L.w, b.L.h);
        ctx.fill(); if (edged) ctx.stroke();
        ctx.restore();
      } else {
        const g = t.gm;
        ctx.save(); ctx.translate(g.x, g.y); ctx.rotate(g.ang); ctx.scale(1, g.flip);
        ctx.beginPath(); for (const r of g.rects) ctx.rect(r[0], r[1], r[2], r[3]); ctx.fill();
        ctx.restore();
      }
    }

    { const ts = MM.Hex.texShift(doc); for (const [x, y, r] of treeLayer(doc, dense, blocked, depKey)) drawTree(ctx, x, y, r, st, J, ts); }

    R.drawMarkers(ctx, doc);
    // an area map's borders and numbers, in the grid's ink and the hand lettering
    R.drawAreas(ctx, Object.assign({}, doc, { style: Object.assign({}, st, { labelFont: st.inkLabelFont }) }), dense);
    // a campaign map's points: red dots edged in ink, names in the hand lettering on a paper halo
    R.drawNetwork(ctx, Object.assign({}, doc, { style: Object.assign({}, st, { labelFont: st.inkLabelFont }) }), dense, {
      fill: st.inkRoof, edge: st.inkColor, ink: st.inkColor, badge: st.inkPaper, halo: st.inkPaper, haloAlpha: 0.85,
      text: (c, l) => {
        c.save(); c.font = l.font; c.globalAlpha = 0.85; c.lineWidth = 0.6 * MM.PXMM; c.strokeStyle = st.inkPaper; c.lineJoin = 'round';
        if ('letterSpacing' in c) c.letterSpacing = l.spacing + 'px';
        c.textAlign = 'left'; c.textBaseline = 'middle'; c.strokeText(l.text, l.x, l.y); c.restore();
        drawText(c, st, { text: l.text, x: l.x, y: l.y, size: l.size, align: 'left', spacing: l.spacing / (l.size * 0.1), font: st.inkLabelFont, weight: +l.font.split(' ')[0] });
      },
    });
    for (const t of doc.towns) if (t.name) drawText(ctx, st, MM.townLabel(t, doc));
    for (const l of doc.labels) if (l.text) drawText(ctx, st, l);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // a whisper of paper grain, so the ink sits in the paper
    if ((st.inkGrain ?? 0) > 0) {
      const mul = R.getFinish(W, H, k, doc.seed | 0, st.inkGrain, 0, MM.Hex.texShift(doc)), id = ctx.getImageData(0, 0, W, H), d = id.data;
      for (let i = 0, p = 0, n = W * H; i < n; i++, p += 4) { const m = mul[i]; d[p] *= m; d[p + 1] *= m; d[p + 2] *= m; }
      ctx.putImageData(id, 0, 0);
    }
    out.stats = { terrain: 0, total: performance.now() - t0, mode: 'ink' };
    return out;
  };

  // geometry other looks build on: fields on a coarse grid, their outlines, water, villages, parcels (render-topo.js,
  // render-staff.js, render-operational.js)
  MM._inkKit = { makeGrid, rasterHexes, shapeRaster, shapeField, closeField, sampleF, contours, boxSmooth, resample, townLayer, gridKey, hexKey,
    smoothstep, waterLayer, isBrook, drawParcels, addRun };

  /* Line weights are in mm, hachure length in hex radii, the others are multipliers. The ink look also reads a few
     shared keys: roadWidth, buildingScale, forest/water/marsh smoothing, levelSmooth / levelWarp (ridge outlines). */
  MM.defineLook('ink', {
    label: 'Ink plan', tip: 'Pen-and-ink battle plan: hachured ridges, tree symbols, flat colour', render: MM.renderInk, drawsAreas: true,
    prefix: 'ink', labelFont: (st) => st.inkLabelFont,
    defaults: {
      inkPaper: '#fcfbf6', inkColor: '#1c1b19', inkLineWeight: 0.25, inkJitter: 1, inkGrain: 0.12,
      inkHachColor: '#2f2c28', inkHachLength: 0.25, inkHachDensity: 1, inkHachWeight: 0.15, inkFestoon: true,
      inkTreeColors: ['#3f8b3b', '#4b9a43', '#35793a', '#5aa24a'], inkTreeOutline: '#1d3a1b', inkTreeSize: 1.4, inkTreeSpacing: 1, inkLoneTrees: 0.4,
      inkOlive: '#adc35a', inkOliveEdge: '#4f5d22', inkParcelTints: ['#c8c75c', '#adc35a', '#93b453', '#7aa04a'],
      inkWater: '#2350d2', inkWaterFill: '#b3d0f2', inkBrookMax: 0.2, inkMarsh: '#2b7186',
      inkBuilding: '#1c1b19', inkRoof: '#c9452f',
      inkLabelFont: 'Patrick Hand SC', inkLetterJitter: 1,
    },
  });
})();
