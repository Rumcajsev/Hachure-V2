/* Map renderer.
   Stage 1 (pixels, cached): paper wash, elevation, slopes, marsh tint and pools, forests, lakes.
   Stage 2 (vector, map units): fields, marsh dashes and reeds, rivers, roads, bridges, fieldworks and forts, towns, grid, markers, labels.
   Stage 3 (pixels): paper grain, speckles and vignette over everything. */
(function () {
  const MM = window.MM;
  const { clamp01, smooth, hexToRgb } = MM;
  const RAD = Math.PI / 180;

  const terrainCache = new Map(); // k -> {gkey, pkey, hexes, waters, canvas}; canvas.fields: see renderTerrain
  const FIELD_BUDGET = 512 * 1024 * 1024; // bytes of cached terrain fields (one preview size at a time)
  const dotCache = new Map();
  const grainCache = new Map();

  /* ---------- noise helpers ---------- */
  // ox, oy: window origin in full-image px (must be a multiple of step so samples line up with a full render)
  function lowField(W, H, step, fn, ox = 0, oy = 0) {
    const lw = Math.ceil(W / step) + 2, lh = Math.ceil(H / step) + 2, a = new Float32Array(lw * lh);
    for (let j = 0; j < lh; j++) for (let i = 0; i < lw; i++) a[j * lw + i] = fn(ox + i * step, oy + j * step);
    return { a, lw, lh, step };
  }
  // copy a w×h window at (ox, oy) out of a full-size W-wide array
  function crop(src, W, ox, oy, w, h) {
    if (ox === 0 && oy === 0 && w === W && src.length === w * h) return src;
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) out.set(src.subarray((oy + y) * W + ox, (oy + y) * W + ox + w), y * w);
    return out;
  }
  function upsample(f, W, H) {
    const out = new Float32Array(W * H), { a, lw, step } = f, inv = 1 / step;
    for (let y = 0; y < H; y++) {
      const fy = y * inv, y0 = fy | 0, ty = fy - y0, r0 = y0 * lw, r1 = r0 + lw;
      for (let x = 0; x < W; x++) {
        const fx = x * inv, x0 = fx | 0, tx = fx - x0;
        const t = a[r0 + x0] + (a[r0 + x0 + 1] - a[r0 + x0]) * tx;
        const b = a[r1 + x0] + (a[r1 + x0 + 1] - a[r1 + x0]) * tx;
        out[y * W + x] = t + (b - t) * ty;
      }
    }
    return out;
  }

  /* Fine paper tooth, fixed to the map rather than to the pixels, so the editor preview and every export dpi show
     the same paper. The tooth is white noise on a grid of cells the size of a 200 dpi export pixel, box-blurred
     over 3×3 cells. Each output pixel takes the average of the cells it covers. When pixels are smaller than cells
     (exports above 200 dpi), the cells are interpolated. Unit variance at 200 dpi, as the tooth always had there. */
  // REF_K: the render scale of a 200 dpi export. Effects sized in pixels are tuned at this scale and scale with k.
  const REF_K = 200 / 25.4 / MM.PXMM, TOOTH_SD = Math.sqrt(1 / 12 / 9);
  function cellNoise(i, j, seed) {
    let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ Math.imul(seed, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5;
  }
  // per output index n: the cells its footprint covers (from first[n]) and their weights (3×3 blur folded in)
  function toothTaps(n, s) {
    const hw = Math.max(s, 1) / 2, first = new Int32Array(n), len = new Int32Array(n), wts = [];
    for (let x = 0; x < n; x++) {
      const c = (x + 0.5) * s, a = c - hw, b = c + hw, i0 = Math.floor(a), i1 = Math.ceil(b), w = new Float64Array(i1 - i0 + 2);
      for (let i = i0; i < i1; i++) {
        const ov = (Math.min(b, i + 1) - Math.max(a, i)) / (b - a);
        if (ov > 0) for (let d = -1; d <= 1; d++) w[i - i0 + d + 1] += ov / 3;
      }
      first[x] = i0 - 1; len[x] = w.length; wts.push(w);
    }
    return { first, len, wts };
  }
  function toothField(W, H, k, seed, out) {
    const s = REF_K / k, tx = toothTaps(W, s), ty = toothTaps(H, s);
    const c0 = tx.first[0], c1 = tx.first[W - 1] + tx.len[W - 1];
    const rows = new Map(), row = new Float32Array(c1 - c0), sd = 1 / TOOTH_SD;
    const getRow = (j) => { // one row of cells, averaged over each pixel's footprint across
      let r = rows.get(j);
      if (r) return r;
      for (let i = c0; i < c1; i++) row[i - c0] = cellNoise(i, j, seed);
      r = new Float32Array(W);
      for (let x = 0; x < W; x++) {
        const w = tx.wts[x], o = tx.first[x] - c0;
        let v = 0;
        for (let t = 0; t < w.length; t++) v += w[t] * row[o + t];
        r[x] = v;
      }
      rows.set(j, r);
      return r;
    };
    for (let y = 0; y < H; y++) {
      const w = ty.wts[y], j0 = ty.first[y];
      for (const j of rows.keys()) if (j < j0) rows.delete(j);
      const o = y * W;
      for (let x = 0; x < W; x++) out[o + x] = 0;
      for (let t = 0; t < w.length; t++) {
        if (!w[t]) continue;
        const r = getRow(j0 + t), f = w[t] * sd;
        for (let x = 0; x < W; x++) out[o + x] += r[x] * f;
      }
    }
    return out;
  }

  // paper grain: unit-variance-ish noise (fine tooth + medium mottling)
  // keep = false (an export): the grain is not put in the cache, only held in onceGrain until the export is done
  let onceGrain = null;
  function getGrain(W, H, k, seed, ts, keep = true) {
    const tx = -ts.x * k, ty = -ts.y * k, key = W + 'x' + H + ':' + seed + ':' + tx + ',' + ty;
    if (grainCache.has(key)) return grainCache.get(key);
    if (onceGrain && onceGrain.key === key) return onceGrain.g;
    const N = W * H, g = toothField(W, H, k, seed * 7 + 99, new Float32Array(N));
    const P = new MM.Perlin(seed + 5), f = 1 / (16 * k), P2 = new MM.Perlin(seed + 6), f2 = 1 / (55 * k);
    const mott = upsample(lowField(W, H, Math.max(2, Math.round(4 * k)), (x, y) => P.fbm(x * f, y * f, 3) * 1.6 + P2.fbm(x * f2, y * f2, 2) * 1.2, tx, ty), W, H);
    for (let i = 0; i < N; i++) g[i] = g[i] * 0.6 + mott[i] * 1.1;
    if (!keep) { onceGrain = { key, g }; return g; }
    if (grainCache.size > 4) grainCache.clear();
    grainCache.set(key, g);
    return g;
  }

  // stipple texture: jittered dots, each with a random threshold & tone
  // Each dot carries the ink of its true area (πr²), however few pixels it covers, so a small preview shows the same
  // tone as a large export. Dots closer than 1.3 px are spaced out to 1.3 px and grown to keep the ink per area.
  function getDots(W, H, spacing, radius, seed, woods = false, keep = true) {
    const sp = Math.max(1.3, spacing);
    radius = Math.max(0.2, (radius * sp) / spacing);
    spacing = sp;
    const key = [W, H, spacing.toFixed(2), radius.toFixed(2), seed, woods].join(':');
    if (dotCache.has(key)) return dotCache.get(key);
    const N = W * H, thr = new Float32Array(N).fill(2), cov = new Float32Array(N), tone = new Float32Array(N);
    const dcx = new Float32Array(N), dcy = new Float32Array(N); // centre of the dot covering each pixel
    const rnd = MM.rng(seed * 131 + 7), rowH = spacing * 0.866;
    const jitter = woods ? 0.32 : 0.55;
    for (let gy = -1; gy * rowH < H + spacing; gy++)
      for (let gx = -1; gx * spacing < W + spacing; gx++) {
        const cx = gx * spacing + (gy & 1 ? spacing / 2 : 0) + (rnd() - 0.5) * spacing * jitter;
        const cy = gy * rowH + (rnd() - 0.5) * spacing * jitter;
        const t = rnd(), tn = rnd(), rr = radius * (0.7 + rnd() * 0.6);
        // the 1 px soft edge below spreads π(r² + 1/12) of ink (π(r + ½)³/3 when r < ½): scale it back to πr²
        const norm = (rr * rr) / (rr >= 0.5 ? rr * rr + 1 / 12 : (rr + 0.5) ** 3 / 3);
        // Vary the printed impression without consuming the placement RNG.
        const skew = woods ? cellNoise(gx, gy, 71) * 0.48 : 0;
        const stretch = woods ? 1 + cellNoise(gx, gy, 72) * 0.26 : 1;
        const reach = woods ? rr * 1.32 : rr;
        const x0 = Math.max(0, Math.floor(cx - reach - 1)), x1 = Math.min(W - 1, Math.ceil(cx + reach + 1));
        const y0 = Math.max(0, Math.floor(cy - reach - 1)), y1 = Math.min(H - 1, Math.ceil(cy + reach + 1));
        for (let y = y0; y <= y1; y++)
          for (let x = x0; x <= x1; x++) {
            const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
            const dist = woods ? Math.hypot(dx * stretch + dy * skew, dy / stretch) : Math.hypot(dx, dy);
            const c = clamp01(rr + 0.5 - dist) * norm;
            const i = y * W + x;
            if (c > 0 && c > cov[i]) { cov[i] = c; thr[i] = t; tone[i] = tn; dcx[i] = cx; dcy[i] = cy; }
          }
      }
    const d = { thr, cov, tone, cx: dcx, cy: dcy };
    if (!keep) return d;
    if (dotCache.size > 6) dotCache.clear();
    dotCache.set(key, d);
    return d;
  }

  /* ---------- hex masks → smoothed signed-distance fields ---------- */
  /* A scratch canvas's pixels live outside the script heap, so the browser frees them only when it gets round to
     collecting the canvas. A large render makes a dozen full-size ones; left to pile up they ran a 200 dpi export
     of a 175 km campaign map out of canvas memory, and its terrain came out empty. Done with one: free it now. */
  function free(c) { c.width = c.height = 0; }

  // blur (rounds hex corners), warp (organic wobble), then signed distance in px (+ inside)
  // post(F): optional last change to the warped field before the distance pass (river lines stay crisp)
  function buildField(mask, W, H, blurR, wx, wy, warp, post) {
    const N = W * H;
    if (blurR >= 1) MM.blur(mask, W, H, blurR, 3);
    let F = mask;
    if (warp > 0.3) {
      F = new Float32Array(N);
      for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) F[i] = MM.bilinear(mask, W, H, x + wx[i] * warp, y + wy[i] * warp);
    }
    if (post) post(F);
    const inside = new Uint8Array(N), outside = new Uint8Array(N);
    for (let i = 0; i < N; i++) { if (F[i] >= 0.5) inside[i] = 1; else outside[i] = 1; }
    const dOut = MM.edt(inside, W, H), dIn = MM.edt(outside, W, H);
    const D = new Float32Array(N);
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i++) {
        let d = inside[i] ? dIn[i] - 0.5 : -(dOut[i] - 0.5);
        if (d > -1.5 && d < 1.5) { // sub-pixel refinement from the field gradient
          const gx = (F[x < W - 1 ? i + 1 : i] - F[x > 0 ? i - 1 : i]) * 0.5;
          const gy = (F[y < H - 1 ? i + W : i] - F[y > 0 ? i - W : i]) * 0.5;
          const gl = Math.hypot(gx, gy);
          if (gl > 1e-4) d = Math.max(-1.5, Math.min(1.5, (F[i] - 0.5) / gl));
        }
        D[i] = d;
      }
    return { D };
  }

  /* Hill outlines: the same contour pipeline as the woods (organicField), driven by hillContour (−1..+1):
       −1  crisp per-hex: follows the hex borders closely, subtle hand-painted variation, softened corners
        0  reference ridges (Rivoli, Hagelberg, Quatre Bras): merged sweeping masses, hex notches ironed out,
           gentle facets and organic unevenness
       +1  bold whole-hill polygon: the hill mass cut into uneven, hand-cut straight runs across the hexes
     Kept smaller than the woods' settings: a one-hex hill must still hold its whole slope band and a crest.
     The slope band (hillSlope) is painted inside the outline in renderTerrain: D = 0 is the foot of the slope. */
  const hillGeom = (st) => {
    const s = Math.max(-1, Math.min(1, st.hillContour ?? 0));
    const mixv = (a, b, t) => a + (b - a) * t;
    if (s < 0) {
      const t = s + 1;
      return {
        blur: mixv(0.10, 0.40, t), cutAt: mixv(0.49, 0.44, t), inset: mixv(0.04, 0.025, t),
        eps: mixv(0.04, 0.13, t), cornerR: mixv(0.12, 0.30, t),
        macroWobble: mixv(0.09, 0.15, t), vertexJitter: mixv(0.05, 0.08, t),
        edgeWobble: mixv(0.05, 0.05, t), cornerVar: mixv(0.80, 0.70, t),
      };
    }
    const t = s;
    return {
      blur: mixv(0.40, 0.46, t), cutAt: mixv(0.44, 0.42, t), inset: mixv(0.025, 0.02, t),
      eps: mixv(0.13, 0.28, t), cornerR: mixv(0.30, 0.06, t),
      macroWobble: mixv(0.15, 0.20, t), vertexJitter: mixv(0.08, 0.13, t),
      edgeWobble: mixv(0.05, 0.04, t), cornerVar: mixv(0.70, 0.85, t),
    };
  };
  function hashU(i, j, s) {
    let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 1442695041)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  // the centres (map units) of the hexes that pass pred
  function hexCentres(doc, pred) {
    const out = [];
    for (const key in doc.hexes) {
      if (!pred(doc.hexes[key])) continue;
      const [q, r] = MM.Hex.parse(key);
      out.push(MM.Hex.center(q, r, doc));
    }
    return out;
  }
  /* One field per elevation level L = 1..maxE (hexes with e >= L). Every level reads the same noise, so stacked
     ridges move together, and a level never reaches past the one below it (its D is clamped to that level's), so
     contours nest and never cross. Exposed as MM.hillLevels for the checks. */
  function buildHillLevels(doc, k, W, H, win, maxE) {
    const G = hillGeom(doc.style), seed = ((doc.seed | 0) + 7919) | 0, lev = [];
    for (let L = 1; L <= maxE; L++) {
      const centres = hexCentres(doc, (hx) => (hx.e | 0) >= L);
      const f = centres.length ? organicField(doc, k, W, H, win, centres, G, seed) : null;
      const below = lev[L - 2];
      if (f && below) for (let i = 0; i < f.D.length; i++) if (below.D[i] < f.D[i]) f.D[i] = below.D[i];
      lev.push(f);
    }
    return lev;
  }
  MM.hillLevels = (doc, k, W, H, win) => {
    let maxE = 0;
    for (const key in doc.hexes) maxE = Math.max(maxE, doc.hexes[key].e | 0);
    return buildHillLevels(doc, k, W, H, win, Math.min(maxE, doc.style.levels.length - 1));
  };

  /* Forest outlines: contour extraction + local Visvalingam-Whyatt simplification + organic non-uniformity,
     driven by forestShape (−1..+1):
       −1  crisp per-hex border (follows individual hexes with hand-painted variation & softened corners)
        0  reference woodland look (Hagelberg & Quatre Bras: merged mass, organic curves & gentle facets)
       +1  bold whole-forest polygon (hex notches ironed out, non-uniform hand-cut straight runs across hexes) */
  const forestGeom = (st) => {
    const s = Math.max(-1, Math.min(1, st.forestShape ?? 0));
    const mixv = (a, b, t) => a + (b - a) * t;
    if (s < 0) {
      const t = s + 1;
      return {
        blur: mixv(0.10, 0.44, t), cutAt: mixv(0.49, 0.43, t), inset: mixv(0.08, 0.045, t),
        eps: mixv(0.05, 0.15, t), cornerR: mixv(0.14, 0.34, t),
        macroWobble: mixv(0.21, 0.27, t), vertexJitter: mixv(0.09, 0.12, t),
        edgeWobble: mixv(0.08, 0.07, t), cornerVar: mixv(0.80, 0.70, t),
        edge: mixv(0.026, 0.040, t), rough: mixv(0.72, 0.68, t),
      };
    }
    const t = s;
    return {
      blur: mixv(0.44, 0.50, t), cutAt: mixv(0.43, 0.41, t), inset: mixv(0.045, 0.02, t),
      eps: mixv(0.15, 0.36, t), cornerR: mixv(0.34, 0.06, t),
      macroWobble: mixv(0.27, 0.34, t), vertexJitter: mixv(0.12, 0.20, t),
      edgeWobble: mixv(0.07, 0.06, t), cornerVar: mixv(0.70, 0.85, t),
      edge: mixv(0.040, 0.024, t), rough: mixv(0.68, 0.55, t),
    };
  };
  /* Marsh outlines: the woods' contour pipeline (organicField), driven by marshShape (−1..+1), with a little more
     unevenness than the woods (a marsh edge is never a clean line):
       −1  crisp per-hex: follows the hex borders closely with hand-painted variation and softened corners
        0  soft organic marsh: merged silhouette, hex notches ironed out, gentle facets and natural unevenness
       +1  bold geometric marsh: uneven, hand-cut straight runs across the hexes
     edgeLo / edgeHi (hex radii) are the under-wash's soft edge: widest and most watery at 0, tighter at the ends
     so per-hex and geometric outlines read clearly. */
  const marshGeom = (st) => {
    const s = Math.max(-1, Math.min(1, st.marshShape ?? 0));
    const mixv = (a, b, t) => a + (b - a) * t;
    if (s < 0) {
      const t = s + 1;
      return {
        blur: mixv(0.10, 0.46, t), cutAt: mixv(0.49, 0.43, t), inset: mixv(0.05, 0.03, t),
        eps: mixv(0.05, 0.16, t), cornerR: mixv(0.16, 0.36, t),
        macroWobble: mixv(0.22, 0.30, t), vertexJitter: mixv(0.09, 0.13, t),
        edgeWobble: mixv(0.09, 0.08, t), cornerVar: mixv(0.85, 0.75, t),
        edgeLo: mixv(0.05, 0.10, t), edgeHi: mixv(0.10, 0.20, t),
      };
    }
    const t = s;
    return {
      blur: mixv(0.46, 0.52, t), cutAt: mixv(0.43, 0.41, t), inset: mixv(0.03, 0.02, t),
      eps: mixv(0.16, 0.38, t), cornerR: mixv(0.36, 0.06, t),
      macroWobble: mixv(0.30, 0.36, t), vertexJitter: mixv(0.13, 0.21, t),
      edgeWobble: mixv(0.08, 0.06, t), cornerVar: mixv(0.75, 0.90, t),
      edgeLo: mixv(0.10, 0.05, t), edgeHi: mixv(0.20, 0.10, t),
    };
  };
  /* Lake outlines: the woods' contour pipeline (organicField), driven by waterShape (−1..+1), with the woods' and
     marsh's uneven character:
       −1  crisp per-hex lake: follows the lake hexes closely with subtle unevenness and softened corners
        0  smooth merged lake (the Quatre Bras pond): one rounded organic silhouette over the hexes
       +1  bold geometric lake: uneven, hand-cut straight runs across the hexes
     bankWarp (hex radii) is the wobble of big-river banks and islands: calmer at both ends. */
  const waterGeom = (st) => {
    const s = Math.max(-1, Math.min(1, st.waterShape ?? 0));
    const mixv = (a, b, t) => a + (b - a) * t;
    if (s < 0) {
      const t = s + 1;
      return {
        blur: mixv(0.10, 0.48, t), cutAt: mixv(0.49, 0.43, t), inset: mixv(0.04, 0.025, t),
        eps: mixv(0.05, 0.12, t), cornerR: mixv(0.16, 0.42, t),
        macroWobble: mixv(0.20, 0.28, t), vertexJitter: mixv(0.08, 0.10, t),
        edgeWobble: mixv(0.08, 0.06, t), cornerVar: mixv(0.85, 0.75, t),
        bankWarp: mixv(0.10, 0.25, t),
      };
    }
    const t = s;
    return {
      blur: mixv(0.48, 0.52, t), cutAt: mixv(0.43, 0.41, t), inset: mixv(0.025, 0.02, t),
      eps: mixv(0.12, 0.38, t), cornerR: mixv(0.42, 0.06, t),
      macroWobble: mixv(0.28, 0.36, t), vertexJitter: mixv(0.10, 0.21, t),
      edgeWobble: mixv(0.06, 0.05, t), cornerVar: mixv(0.75, 0.90, t),
      bankWarp: mixv(0.25, 0.10, t),
    };
  };
  /* worksDetail −1..+1 over the stored fieldwork values: 0 gives them exactly; −1 clean minimal linework (faint
     earth, no ditch ticks, a steady hand); +1 rugged hand-drawn detail (strong earth, full ticks, a loose hand). */
  const worksDetailParams = (st) => {
    const s = Math.max(-1, Math.min(1, st.worksDetail ?? 0));
    const ea = st.worksEarthAlpha ?? 0.5, ti = st.worksTicks ?? 0.85, wo = st.worksWobble ?? 1;
    const to = (v, end) => v + (end - v) * Math.abs(s);
    if (s < 0) return { earthAlpha: to(ea, ea * 0.2), ticks: to(ti, 0), wobble: to(wo, wo * 0.25) };
    return { earthAlpha: to(ea, Math.min(1, ea * 1.8)), ticks: to(ti, Math.min(1, ti * 1.18)), wobble: to(wo, Math.min(2.2, wo * 1.9)) };
  };
  MM.worksDetailParams = worksDetailParams; // for the checks
  // marshWetness −1..+1: dry bog (no pools, a faint under-wash) .. 0 (the stored values) .. flooded fen
  const marshWetParams = (st) => {
    const s = Math.max(-1, Math.min(1, st.marshWetness ?? 0)), pools = st.marshPools, tint = st.marshTintAmt;
    if (s < 0) return { pools: pools * (1 + s), tintAmt: tint * (1 + s * (1 - 0.23)) };
    return { pools: pools + (Math.min(1, pools * (0.85 / 0.35)) - pools) * s, tintAmt: tint + (Math.min(1, tint * (0.75 / 0.35)) - tint) * s };
  };
  // marshVegetation −1..+1: sparse faint dashes, no reeds .. 0 (the stored values) .. dense dashes and reeds.
  // Spacing moves as a share of marshSpacing, so a campaign or area map's scaled spacing (MM.Kinds) is kept.
  const marshVegParams = (st) => {
    const s = Math.max(-1, Math.min(1, st.marshVegetation ?? 0)), a = st.marshAlpha, sp = st.marshSpacing, tu = st.marshTufts;
    if (s < 0) {
      const t = -s;
      return { alpha: a + (a * 0.27 - a) * t, spacing: sp + (sp * 1.55 - sp) * t, tufts: tu * (1 - t) };
    }
    return {
      alpha: a + (Math.min(1, a * 1.33) - a) * s, spacing: sp + (Math.max(0.02, sp * 0.72) - sp) * s,
      tufts: tu + (Math.min(1, tu * (0.95 / 0.3)) - tu) * s,
    };
  };
  MM.marshParams = { geom: marshGeom, wet: marshWetParams, veg: marshVegParams }; // for the checks
  function vnoise2(x, y, seed) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hashU(ix, iy, seed), b = hashU(ix + 1, iy, seed);
    const c = hashU(ix, iy + 1, seed), d = hashU(ix + 1, iy + 1, seed);
    return (a + (b - a) * ux + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uy) * 2 - 1;
  }
  function vfbm(x, y, seed, oct) {
    let v = 0, a = 0.5, f = 1;
    for (let o = 0; o < oct; o++) { v += vnoise2(x * f, y * f, seed + o * 79) * a; f *= 2.02; a *= 0.5; }
    return v;
  }
  // Sub-pixel marching squares returning closed loops (outer boundaries and inner clearings)
  function extractContours(field, W, H, iso) {
    const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : field[y * W + x]);
    const interp = (v0, v1) => { const d = v1 - v0; return Math.abs(d) < 1e-6 ? 0.5 : clamp01((iso - v0) / d); };
    const stride = W * 2 + 4;
    const eTop = (x, y) => (y * 2) * stride + (x * 2 + 1);
    const eRight = (x, y) => (y * 2 + 1) * stride + (x * 2 + 2);
    const eBot = (x, y) => (y * 2 + 2) * stride + (x * 2 + 1);
    const eLeft = (x, y) => (y * 2 + 1) * stride + (x * 2);
    const nextMap = new Map(), ptMap = new Map();
    const addEdge = (k1, p1, k2, p2) => { ptMap.set(k1, p1); ptMap.set(k2, p2); nextMap.set(k1, k2); };
    for (let y = -1; y < H; y++) {
      for (let x = -1; x < W; x++) {
        const tl = at(x, y), tr = at(x + 1, y), br = at(x + 1, y + 1), bl = at(x, y + 1);
        const m = (tl >= iso ? 8 : 0) | (tr >= iso ? 4 : 0) | (br >= iso ? 2 : 0) | (bl >= iso ? 1 : 0);
        if (m === 0 || m === 15) continue;
        const px = x + 1, py = y + 1;
        const pT = () => [x + interp(tl, tr), y], pR = () => [x + 1, y + interp(tr, br)];
        const pB = () => [x + interp(bl, br), y + 1], pL = () => [x, y + interp(tl, bl)];
        const kT = eTop(px, py), kR = eRight(px, py), kB = eBot(px, py), kL = eLeft(px, py);
        switch (m) {
          case 1:  addEdge(kL, pL(), kB, pB()); break;
          case 2:  addEdge(kB, pB(), kR, pR()); break;
          case 3:  addEdge(kL, pL(), kR, pR()); break;
          case 4:  addEdge(kR, pR(), kT, pT()); break;
          case 5:
            if ((tl + tr + br + bl) * 0.25 >= iso) { addEdge(kL, pL(), kT, pT()); addEdge(kR, pR(), kB, pB()); }
            else { addEdge(kL, pL(), kB, pB()); addEdge(kR, pR(), kT, pT()); }
            break;
          case 6:  addEdge(kB, pB(), kT, pT()); break;
          case 7:  addEdge(kL, pL(), kT, pT()); break;
          case 8:  addEdge(kT, pT(), kL, pL()); break;
          case 9:  addEdge(kT, pT(), kB, pB()); break;
          case 10:
            if ((tl + tr + br + bl) * 0.25 >= iso) { addEdge(kT, pT(), kR, pR()); addEdge(kB, pB(), kL, pL()); }
            else { addEdge(kT, pT(), kL, pL()); addEdge(kB, pB(), kR, pR()); }
            break;
          case 11: addEdge(kT, pT(), kR, pR()); break;
          case 12: addEdge(kR, pR(), kL, pL()); break;
          case 13: addEdge(kR, pR(), kB, pB()); break;
          case 14: addEdge(kB, pB(), kL, pL()); break;
        }
      }
    }
    const visited = new Set(), loops = [];
    for (const startKey of nextMap.keys()) {
      if (visited.has(startKey)) continue;
      const loop = [];
      let cur = startKey;
      while (cur != null && !visited.has(cur)) { visited.add(cur); loop.push(ptMap.get(cur)); cur = nextMap.get(cur); }
      if (loop.length >= 6) loops.push(loop);
    }
    return loops;
  }
  /* Local, rotation-invariant closed-loop simplification (Visvalingam-Whyatt by perpendicular deviation). A heap
     ordered by (score, index) takes the same points out, in the same order, as a plain scan for the lowest score,
     but stays fast on the long outlines of a campaign map. */
  function simplifyLoopVW(loop, eps, minStep) {
    if (eps <= 0.1 || loop.length <= 5) return loop;
    const pts = [loop[0]];
    for (let i = 1; i < loop.length; i++) {
      const p = pts[pts.length - 1];
      if (Math.hypot(loop[i][0] - p[0], loop[i][1] - p[1]) >= minStep) pts.push(loop[i]);
    }
    const m = pts.length;
    if (m <= 5) return pts;
    const prev = new Int32Array(m), next = new Int32Array(m), alive = new Uint8Array(m);
    const score = new Float64Array(m), ver = new Int32Array(m);
    for (let i = 0; i < m; i++) { prev[i] = (i - 1 + m) % m; next[i] = (i + 1) % m; alive[i] = 1; }
    const calc = (i) => {
      const a = pts[prev[i]], b = pts[i], c = pts[next[i]];
      const dx = c[0] - a[0], dy = c[1] - a[1], base = Math.hypot(dx, dy);
      if (base < 1e-6) return Math.hypot(b[0] - a[0], b[1] - a[1]);
      return Math.abs(dx * (b[1] - a[1]) - dy * (b[0] - a[0])) / base;
    };
    // binary min-heap of [score, index, version]; stale entries (older version) are skipped when popped
    const heap = [];
    const less = (x, y) => x[0] < y[0] || (x[0] === y[0] && x[1] < y[1]);
    const push = (e) => {
      heap.push(e);
      let c = heap.length - 1;
      while (c > 0) { const p = (c - 1) >> 1; if (!less(heap[c], heap[p])) break; [heap[c], heap[p]] = [heap[p], heap[c]]; c = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1, r = l + 1;
          let s = c;
          if (l < heap.length && less(heap[l], heap[s])) s = l;
          if (r < heap.length && less(heap[r], heap[s])) s = r;
          if (s === c) break;
          [heap[c], heap[s]] = [heap[s], heap[c]]; c = s;
        }
      }
      return top;
    };
    for (let i = 0; i < m; i++) { score[i] = calc(i); push([score[i], i, 0]); }
    let count = m;
    while (count > 5 && heap.length) {
      const [sc, best, v] = pop();
      if (!alive[best] || v !== ver[best]) continue;
      if (sc >= eps) break;
      alive[best] = 0;
      const p = prev[best], q = next[best];
      next[p] = q; prev[q] = p;
      score[p] = calc(p); push([score[p], p, ++ver[p]]);
      score[q] = calc(q); push([score[q], q, ++ver[q]]);
      count--;
    }
    const out = [];
    for (let i = 0; i < m; i++) if (alive[i]) out.push(pts[i]);
    return out;
  }
  // Trace a map-unit polygon into window pixel space with per-corner radius variation and subtle hand-drawn edge bow
  function traceOrganicPoly(ctx, pts, k, ox, oy, tx, ty, G, hs, seed) {
    const n = pts.length;
    if (n < 3) return;
    const f = 1 / (hs * 0.9), cornerR = G.cornerR * hs, edgeWobble = G.edgeWobble * hs;
    const px = (x) => x * k - ox, py = (y) => y * k - oy;
    const starts = [], ends = [];
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n], cur = pts[i], next = pts[(i + 1) % n];
      const dx1 = prev[0] - cur[0], dy1 = prev[1] - cur[1], l1 = Math.hypot(dx1, dy1) || 1;
      const dx2 = next[0] - cur[0], dy2 = next[1] - cur[1], l2 = Math.hypot(dx2, dy2) || 1;
      const vn = vnoise2((cur[0] - tx) * f, (cur[1] - ty) * f, seed + 911);
      const r = Math.min(Math.max(0, cornerR * (1 + vn * G.cornerVar)), l1 * 0.44, l2 * 0.44);
      starts.push([cur[0] + (dx1 / l1) * r, cur[1] + (dy1 / l1) * r]);
      ends.push([cur[0] + (dx2 / l2) * r, cur[1] + (dy2 / l2) * r]);
    }
    const drawEdge = (a, b) => {
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
      if (edgeWobble * k <= 0.25 || len < hs * 0.22) { ctx.lineTo(px(b[0]), py(b[1])); return; }
      const nx = -dy / len, ny = dx / len;
      const steps = Math.max(2, Math.min(8, Math.round(len / (hs * 0.32))));
      for (let j = 1; j <= steps; j++) {
        const t = j / steps, env = Math.sin(Math.PI * t);
        const x = a[0] + dx * t, y = a[1] + dy * t;
        const w = vfbm((x - tx) / (hs * 0.85), (y - ty) / (hs * 0.85), seed + 1301, 2) * edgeWobble * env;
        ctx.lineTo(px(x + nx * w), py(y + ny * w));
      }
    };
    ctx.moveTo(px(ends[n - 1][0]), py(ends[n - 1][1]));
    for (let i = 0; i < n; i++) {
      drawEdge(ends[(i - 1 + n) % n], starts[i]);
      if (cornerR * k > 0.4) ctx.quadraticCurveTo(px(pts[i][0]), py(pts[i][1]), px(ends[i][0]), py(ends[i][1]));
      else ctx.lineTo(px(pts[i][0]), py(pts[i][1]));
    }
    ctx.closePath();
  }
  function buildForestField(doc, k, W, H, win) {
    return organicField(doc, k, W, H, win, hexCentres(doc, (hx) => hx.t === 'forest'), forestGeom(doc.style), doc.seed | 0);
  }
  function buildMarshField(doc, k, W, H, win) {
    return organicField(doc, k, W, H, win, hexCentres(doc, (hx) => hx.t === 'marsh'), marshGeom(doc.style), ((doc.seed | 0) + 15401) | 0);
  }
  /* Water: lakes (hexes) take the organic outline (waterGeom); big-river outlines, islands and river lines stay a
     vector field (their banks wobble by bankWarp, river lines stay crisp). The two join as a union of signed
     distances, and islands are cut out of the lakes too, so a lake hex never buries an island. wx, wy: the warp noise. */
  function buildWaterField(doc, k, W, H, win, wx, wy) {
    const wg = waterGeom(doc.style), S = doc.hexSize * k;
    const lakeCentres = hexCentres(doc, (hx) => hx.t === 'water');
    const lake = lakeCentres.length ? organicField(doc, k, W, H, win, lakeCentres, wg, ((doc.seed | 0) + 23117) | 0) : null;
    if (lake && (doc.bigRivers || []).some((b) => b.island && b.pts.length >= 3)) {
      // the islands alone, blurred and warped exactly as addWaterShapes and buildField treat them in the vector field
      const im = new Float32Array(W * H).fill(1);
      addWaterShapes({ ...doc, bigRivers: doc.bigRivers.filter((b) => b.island) }, k, W, H, win, im);
      const land = buildField(im, W, H, 0, wy, wx, wg.bankWarp * S); // > 0 = water round the islands
      for (let i = 0; i < lake.D.length; i++) if (land.D[i] < lake.D[i]) lake.D[i] = land.D[i];
    }
    let out = lake;
    if (MM.hasWaterLines(doc)) {
      const wm = new Float32Array(W * H);
      addWaterShapes(doc, k, W, H, win, wm);
      const vec = buildField(wm, W, H, 0, wy, wx, wg.bankWarp * S, (F) => addRiverLines(doc, k, W, H, win, F));
      if (lake) for (let i = 0; i < vec.D.length; i++) if (lake.D[i] > vec.D[i]) vec.D[i] = lake.D[i];
      out = vec;
    }
    return doc.sea ? addSea(doc, k, W, H, win, wx, wy, out) : out;
  }
  /* The sea (js/coast.js): exactly on the imported shore, neither blurred nor warped, so the land features clipped
     to the same shore (fields, parcels, marsh ink) meet it; the edge's grain and the darker bank still make it a
     painted line. Joined to the other water as a union of signed distances, so rivers run into it with no seam. An
     island drawn by hand in the sea stays land. */
  function addSea(doc, k, W, H, win, wx, wy, out) {
    const sm = shapeMask(W, H, k, win, (g) => { g.beginPath(); MM.Coast.addPath(g, doc.sea); g.fill('evenodd'); return true; });
    const sea = buildField(sm, W, H, 0, wx, wy, 0);
    const isles = (doc.bigRivers || []).filter((b) => b.island && b.pts.length >= 3);
    if (isles.length) {
      const im = new Float32Array(W * H).fill(1);
      addWaterShapes({ ...doc, bigRivers: isles }, k, W, H, win, im);
      const land = buildField(im, W, H, 0, wx, wy, 0);
      for (let i = 0; i < sea.D.length; i++) if (land.D[i] < sea.D[i]) sea.D[i] = land.D[i];
    }
    if (!out) return sea;
    for (let i = 0; i < out.D.length; i++) if (sea.D[i] > out.D[i]) out.D[i] = sea.D[i];
    return out;
  }
  /* Woods, marsh and hills share one outline pipeline, worked in map units so contours and vertices come out the same at
     every zoom, in partial redraws and in exports:
       1. the hexes (centres: map units) are painted into a contour grid fixed to the map and blurred;
       2. marching squares cut the outlines at G.cutAt;
       3. macro wobble (smooth noise read at the point's map position) moves the outline;
       4. Visvalingam-Whyatt simplification (G.eps) leaves straight runs, then each vertex gets a small jitter;
       5. the polygons are traced into the window with uneven rounded corners and a slight hand-drawn bow;
       6. a signed distance transform: D in px, > 0 inside, shrunk by G.inset (hex radii).
     The noise is read at (position - texShift) and is the same for every call with the same seed, so several
     fields (the hill levels) move together. */
  function organicField(doc, k, W, H, win, centres, G, seed) {
    const N = W * H, hs = doc.hexSize, S = hs * k;
    const ts = MM.Hex.texShift(doc), tx = ts.x, ty = ts.y;
    const ox = win ? win.ox : 0, oy = win ? win.oy : 0;
    const empty = () => { const D = new Float32Array(N); D.fill(-1e6); return { D }; };
    if (!centres.length) return empty();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [cx, cy] of centres) {
      if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
    }
    // the grid's scale comes from the map's size and its cells sit on a lattice through texShift, so a hex painted
    // far away never shifts the other outlines (a partial redraw after the edit matches a full one)
    const pad = hs * 2.6;
    const kp = Math.min(24 / hs, 2048 / Math.max(doc.width || 0, doc.height || 0, hs * 8));
    const bx0 = Math.floor((minX - pad - tx) * kp) / kp + tx, by0 = Math.floor((minY - pad - ty) * kp) / kp + ty;
    const gw = Math.max(4, Math.ceil((maxX + pad - bx0) * kp)), gh = Math.max(4, Math.ceil((maxY + pad - by0) * kp));
    const mc = document.createElement('canvas');
    mc.width = gw; mc.height = gh;
    const mg = mc.getContext('2d', { willReadFrequently: true });
    mg.fillStyle = '#fff';
    const rs = hs * kp + 0.6;
    for (const [cx, cy] of centres) {
      const pts = MM.Hex.corners((cx - bx0) * kp, (cy - by0) * kp, rs, doc.orient);
      mg.beginPath();
      for (let i = 0; i < 6; i++) i ? mg.lineTo(pts[i][0], pts[i][1]) : mg.moveTo(pts[i][0], pts[i][1]);
      mg.closePath();
      mg.fill();
    }
    const md = mg.getImageData(0, 0, gw, gh).data;
    free(mc);
    const mask = new Float32Array(gw * gh);
    for (let i = 0; i < mask.length; i++) mask[i] = md[i * 4] / 255;
    MM.blur(mask, gw, gh, G.blur * hs * kp, 3);

    const loops = extractContours(mask, gw, gh, G.cutAt);
    const mAmp = G.macroWobble * hs, jAmp = G.vertexJitter * hs;
    const ff = 1 / (hs * 1.35), ff2 = 1 / (hs * 0.65), jf = 1 / (hs * 0.75);
    const wx0 = ox / k - hs * 2, wy0 = oy / k - hs * 2, wx1 = (ox + W) / k + hs * 2, wy1 = (oy + H) / k + hs * 2;
    const polys = [];
    for (const loop of loops) {
      const pts = new Array(loop.length);
      for (let i = 0; i < loop.length; i++) {
        let x = loop[i][0] / kp + bx0, y = loop[i][1] / kp + by0;
        if (mAmp > 0) {
          const rx = x - tx, ry = y - ty;
          x += (vfbm(rx * ff, ry * ff, seed + 501, 3) * 0.78 + vnoise2(rx * ff2, ry * ff2, seed + 701) * 0.28) * mAmp * 1.6;
          y += (vfbm(rx * ff + 7.1, ry * ff - 3.4, seed + 607, 3) * 0.78 + vnoise2(rx * ff2 - 3.2, ry * ff2 + 5.1, seed + 809) * 0.28) * mAmp * 1.6;
        }
        pts[i] = [x, y];
      }
      const poly = simplifyLoopVW(pts, G.eps * hs, hs * 0.04);
      let pMinX = Infinity, pMinY = Infinity, pMaxX = -Infinity, pMaxY = -Infinity;
      for (let i = 0; i < poly.length; i++) {
        let x = poly[i][0], y = poly[i][1];
        if (jAmp > 0) {
          const rx = x - tx, ry = y - ty;
          x += vnoise2(rx * jf, ry * jf, seed + 1103) * jAmp * 1.2;
          y += vnoise2(rx * jf + 9.4, ry * jf - 4.7, seed + 1217) * jAmp * 1.2;
          poly[i] = [x, y];
        }
        if (x < pMinX) pMinX = x; if (x > pMaxX) pMaxX = x;
        if (y < pMinY) pMinY = y; if (y > pMaxY) pMaxY = y;
      }
      if (pMaxX >= wx0 && pMinX <= wx1 && pMaxY >= wy0 && pMinY <= wy1) polys.push(poly);
    }
    if (!polys.length) return empty();

    const pc = document.createElement('canvas');
    pc.width = W; pc.height = H;
    const pg = pc.getContext('2d', { willReadFrequently: true });
    pg.fillStyle = '#fff';
    pg.beginPath();
    for (const poly of polys) traceOrganicPoly(pg, poly, k, ox, oy, tx, ty, G, hs, seed);
    pg.fill('evenodd');
    const pd = pg.getImageData(0, 0, W, H).data;
    free(pc);

    const F = new Float32Array(N), inside = new Uint8Array(N), outside = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const v = pd[i * 4 + 3] / 255;
      F[i] = v;
      if (v >= 0.5) inside[i] = 1; else outside[i] = 1;
    }
    const dOut = MM.edt(inside, W, H), dIn = MM.edt(outside, W, H);
    const D = new Float32Array(N), ins = G.inset * S;
    for (let y = 0, i = 0; y < H; y++)
      for (let x = 0; x < W; x++, i++) {
        let d = inside[i] ? dIn[i] - 0.5 : -(dOut[i] - 0.5);
        if (d > -1.5 && d < 1.5) {
          const gx = (F[x < W - 1 ? i + 1 : i] - F[x > 0 ? i - 1 : i]) * 0.5;
          const gy = (F[y < H - 1 ? i + W : i] - F[y > 0 ? i - W : i]) * 0.5;
          const gl = Math.hypot(gx, gy);
          if (gl > 1e-4) d = Math.max(-1.5, Math.min(1.5, (F[i] - 0.5) / gl));
        }
        D[i] = d - ins;
      }
    return { D };
  }

  /* ---------- water: lakes (hexes), big rivers (outlines), islands and river lines in one field ---------- */
  // closed Catmull-Rom outline through the corners, points about `step` apart
  MM.closedSmooth = function (P, step) {
    const n = P.length, out = [];
    if (n < 3) return P.slice();
    for (let i = 0; i < n; i++) {
      const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
      const segs = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
      for (let s = 0; s < segs; s++) {
        const t = s / segs, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    return out;
  };
  MM.hasWaterLines = (doc) => doc.rivers.some((r) => r.pts.length >= 2) || (doc.bigRivers || []).some((b) => !b.island && b.pts.length >= 3);

  // draws shapes (map units) into a window-sized alpha mask
  function shapeMask(W, H, k, win, draw) {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.setTransform(k, 0, 0, k, -win.ox, -win.oy);
    g.fillStyle = g.strokeStyle = '#fff';
    g.lineCap = g.lineJoin = 'round';
    if (!draw(g)) { free(c); return null; }
    const d = g.getImageData(0, 0, W, H).data, a = new Float32Array(W * H);
    free(c);
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255;
    return a;
  }

  // big-river outlines join the (already blurred) lake mask; island outlines cut it
  function addWaterShapes(doc, k, W, H, win, F) {
    const list = (doc.bigRivers || []).filter((b) => b.pts.length >= 3);
    if (!list.length) return;
    const step = doc.hexSize * 0.05, br = Math.round(doc.hexSize * k * 0.05);
    const layer = (island) => shapeMask(W, H, k, win, (g) => {
      let any = false;
      for (const b of list) {
        if (!!b.island !== island) continue;
        polyPath(g, MM.closedSmooth(b.pts, step));
        g.closePath(); g.fill(); any = true;
      }
      return any;
    });
    const pm = layer(false), im = layer(true);
    if (pm) { if (br >= 1) MM.blur(pm, W, H, br, 2); for (let i = 0; i < F.length; i++) if (pm[i] > F[i]) F[i] = pm[i]; }
    if (im) { if (br >= 1) MM.blur(im, W, H, br, 2); for (let i = 0; i < F.length; i++) F[i] = Math.min(F[i], 1 - im[i]); }
  }

  // river lines: crisp, not warped, so they stay where they are drawn
  function addRiverLines(doc, k, W, H, win, F) {
    const rivers = MM.densePaths(doc).rivers;
    if (!rivers.length) return;
    const m = shapeMask(W, H, k, win, (g) => {
      for (const rv of rivers) {
        const p = rv.pts, ws = rv.widths;
        for (let i = 0; i < p.length - 1; i++) {
          const lw = (ws[i] + ws[i + 1]) / 2;
          if (lw * k < 0.3) continue;
          g.lineWidth = lw;
          g.beginPath(); g.moveTo(p[i][0], p[i][1]); g.lineTo(p[i + 1][0], p[i + 1][1]); g.stroke();
        }
      }
      return true;
    });
    for (let i = 0; i < F.length; i++) if (m[i] > F[i]) F[i] = m[i];
  }

  // distance in px from the nearest road edge (window-sized), or null when there are no roads
  function roadEdgeDist(doc, k, W, H, win) {
    const roads = MM.densePaths(doc).roads;
    if (!roads.length) return null;
    const rw = doc.style.roadWidth * doc.hexSize;
    const m = shapeMask(W, H, k, win, (g) => {
      for (const rd of roads) { g.lineWidth = rw * (rd.ref.w ?? 1); polyPath(g, rd.pts); g.stroke(); }
      return true;
    });
    const on = new Uint8Array(W * H);
    for (let i = 0; i < on.length; i++) on[i] = m[i] >= 0.5 ? 1 : 0;
    return MM.edt(on, W, H);
  }

  /* ---------- stage 1: terrain pixels ---------- */
  // Which fields exist. A field that appears or disappears only changes pixels near the edited hexes, so a patch
  // stays valid; the full-size marsh and water fields (stage 2's marsh ink and flow streaks read them) start out
  // empty round the patch when their layer first appears (see renderTerrain).
  function terrainSig(doc) {
    let maxE = 0, f = 0, w = 0, m = 0;
    for (const key in doc.hexes) {
      const h = doc.hexes[key];
      maxE = Math.max(maxE, h.e | 0);
      if (h.t === 'forest') f = 1; else if (h.t === 'water') w = 1; else if (h.t === 'marsh') m = 1;
    }
    // water also exists when there are river lines or big-river outlines (they share the lake field)
    // and the sea (js/coast.js)
    return { maxE: Math.min(maxE, doc.style.levels.length - 1), forest: f, water: w || (MM.hasWaterLines(doc) ? 2 : doc.sea ? 3 : 0), marsh: m };
  }

  // How far (px) a hex edit can reach: `spread` = how far blur + warp move the mask edge,
  // `reach` = the distance beyond which every use of a distance field has flattened out.
  // layers: the terrain layers an edit touched (a Set of 'elev', 'forest', 'marsh', 'water', 'road'), or none for all
  function terrainReach(st, S, k, layers) {
    const rough = st.edgeRough * Math.max(0.5, k), has = (l) => !layers || layers.has(l);
    // hills, forests & marsh (organicField): blur, macro wobble, simplified runs, vertex jitter, corners and inset
    let spread = 0;
    if (has('elev')) {
      const G = hillGeom(st);
      spread = Math.max(spread, 3 * Math.round(G.blur * S) + (G.macroWobble * 1.8 + G.eps * 3 + G.vertexJitter * 1.4 + G.edgeWobble + G.cornerR + G.inset) * S + 10);
    }
    if (has('forest')) {
      const FG = forestGeom(st);
      spread = Math.max(spread, 3 * Math.round(FG.blur * S) + (FG.macroWobble * 1.8 + FG.eps * 2.2 + FG.vertexJitter * 1.4 + FG.edgeWobble + FG.inset) * S + 10);
    }
    if (has('marsh')) {
      const MG = marshGeom(st);
      spread = Math.max(spread, 3 * Math.round(MG.blur * S) + (MG.macroWobble * 1.8 + MG.eps * 2.2 + MG.vertexJitter * 1.4 + MG.edgeWobble + MG.inset + MG.edgeLo) * S + 10);
    }
    if (has('water')) {
      const WG = waterGeom(st);
      const lake = 3 * Math.round(WG.blur * S) + (WG.macroWobble * 1.8 + WG.eps * 2.2 + WG.vertexJitter * 1.4 + WG.edgeWobble + WG.inset) * S + 10;
      const bank = 3 * Math.round(S * 0.05) + WG.bankWarp * S * 1.4 + 4; // big rivers & islands: their small blur and the warp
      spread = Math.max(spread, lake, bank);
    }
    // roads: the road distance field is neither blurred nor warped (its dirty box already holds the road's verge)
    const reach = Math.max((st.hillSlope ?? 0.33) * S * 1.4, S * 0.75, 4 * k + 3) + rough * 6 + 4;
    return spread + reach;
  }

  /* The rect a patch writes (dx0..dx1, dy0..dy1: as far as the changed layers reach) and its work window
     (ox, oy, w, h): a margin round it so every field rebuilt inside the rect comes out exactly as in a full render.
     all: every field is rebuilt in the window (no cached full-size fields), so the margin is the widest reach;
     otherwise only the changed layers' fields are rebuilt and the rest are cut out of the cached ones. */
  function patchWindow(doc, k, dirty, changed, all) {
    const st = doc.style, W = Math.max(1, Math.round(doc.width * k)), H = Math.max(1, Math.round(doc.height * k));
    const S = doc.hexSize * k, step = Math.max(2, Math.round(5 * k)), pstep = Math.max(2, Math.round(2 * k)), al = step * pstep;
    const Md = terrainReach(st, S, k, changed), Mw = all ? terrainReach(st, S, k) : Md, hexR = S * 1.2 + 2;
    const dx0 = Math.max(0, Math.floor(dirty.x0 * k - hexR - Md)), dx1 = Math.min(W, Math.ceil(dirty.x1 * k + hexR + Md));
    const dy0 = Math.max(0, Math.floor(dirty.y0 * k - hexR - Md)), dy1 = Math.min(H, Math.ceil(dirty.y1 * k + hexR + Md));
    const ox = Math.max(0, Math.floor((dx0 - Mw) / al) * al), oy = Math.max(0, Math.floor((dy0 - Mw) / al) * al);
    return { dx0, dy0, dx1, dy1, ox, oy, w: Math.min(W, Math.ceil(dx1 + Mw)) - ox, h: Math.min(H, Math.ceil(dy1 + Mw)) - oy };
  }

  // whether a terrain's full-size fields are small enough to keep (the large preview sizes are not)
  function fieldsFit(W, H, f) {
    const arrays = 2 + f.lev.filter(Boolean).length + [f.forest, f.water, f.marsh, f.pool, f.roadD, f.hillVary].filter(Boolean).length;
    return W * H * 4 * arrays <= FIELD_BUDGET;
  }
  let terrainVer = 0; // bumped whenever terrain pixels are drawn: layers composed from the terrain (verges) follow it

  /* Full-size noise of the preview sizes, kept across terrain renders: the washes depend only on the size, seed,
     texShift and washScale, the warp on the hex size too, never on the hexes or paths. */
  const noiseCache = new Map();
  function getNoise(W, H, k, seed, st, S, ts) {
    if (W * H * 4 * 5 > FIELD_BUDGET) return null;
    const key = [W, H, k, seed, st.washScale, S, ts.x, ts.y].join(':');
    let e = noiseCache.get(key);
    if (e) { noiseCache.delete(key); noiseCache.set(key, e); return e; } // most recent last
    const P = [0, 1, 2, 3].map((i) => new MM.Perlin(seed * 31 + i * 977 + 11)), step = Math.max(2, Math.round(5 * k));
    const nx = -ts.x * k, ny = -ts.y * k, wf = 1 / (st.washScale * k), ff = 1 / (S * 1.25);
    e = {
      washA: upsample(lowField(W, H, step, (x, y) => P[0].fbm(x * wf, y * wf, 5), nx, ny), W, H),
      washB: upsample(lowField(W, H, step, (x, y) => P[1].fbm(x * wf * 1.9 + 5.2, y * wf * 1.9 + 1.3, 4), nx, ny), W, H),
      dilution: upsample(lowField(W, H, step, (x, y) => P[2].fbm(x * wf * 0.85 + 13.7, y * wf * 1.15 - 8.4, 5), nx, ny), W, H),
      wx: upsample(lowField(W, H, step, (x, y) => P[2].fbm(x * ff, y * ff, 3) * 1.4, nx, ny), W, H),
      wy: upsample(lowField(W, H, step, (x, y) => P[3].fbm(x * ff, y * ff, 3) * 1.4, nx, ny), W, H),
    };
    e.bytes = W * H * 4 * 5;
    noiseCache.set(key, e);
    // two sizes at most, and no more than half the field budget unless it is the one in use
    let total = 0;
    for (const v of noiseCache.values()) total += v.bytes;
    while (noiseCache.size > 1 && (noiseCache.size > 2 || total > FIELD_BUDGET / 2)) {
      const old = noiseCache.keys().next().value;
      total -= noiseCache.get(old).bytes; noiseCache.delete(old);
    }
    return e;
  }

  // base + dirty: re-render only the dirty box (map units) into the cached terrain canvas `base`.
  // reuse: the full-size fields of an earlier full render with the same geometry (see terrainKeys); only the
  // pixels are painted again, which is all a colour or strength change needs.
  // opt.changed: the layers that changed since `base` (or opt.prev) was drawn (a Set, see terrainReach; none: all);
  // opt.prev: for a full render, the full-size fields of the last one with the same geometry: the fields of the
  // layers that did not change are taken from it. opt.once: an export, nothing of it goes into a cache.
  function renderTerrain(doc, k, base, dirty, reuse, opt = {}) {
    const st = doc.style, W = Math.max(1, Math.round(doc.width * k)), H = Math.max(1, Math.round(doc.height * k));
    const S = doc.hexSize * k, seed = doc.seed | 0, keep = !opt.once;
    const step = Math.max(2, Math.round(5 * k)), pstep = Math.max(2, Math.round(2 * k));
    const part = !!(base && dirty);
    const changed = opt.changed || null;
    // full-size fields to take the unchanged layers from
    const noise = keep && !(!part && reuse) ? getNoise(W, H, k, seed, st, S, MM.Hex.texShift(doc)) : null;
    const prev = changed && noise ? (part ? base.fields : opt.prev) || null : null;
    /* Two kinds of patch. With cached full-size fields (exact): the changed layers' fields are drawn again over the
       whole map and the rest are taken from the cache, then only the box where a field moved is painted. Outlines
       are not local (one hex more on a hill can move its whole contour a little, far from the hex), so this is the
       only patch that always matches a full render. Without them: every field is drawn in a work window round the
       dirty box; the dirty rect (dx0..dx1, dy0..dy1) is what gets written, and the window (ox, oy, w, h) adds a margin
       so the blurred / warped / distance fields inside the rect come out as in a full render. */
    const exact = part && !!prev;
    let ox = 0, oy = 0, w = W, h = H, dx0 = 0, dy0 = 0, dx1 = W, dy1 = H;
    if (part && !exact) ({ dx0, dy0, dx1, dy1, ox, oy, w, h } = patchWindow(doc, k, dirty, changed, true));
    const N = w * h, win = { ox, oy };
    // noise is read at (position - texShift), so a map that grew left or up keeps its washes and outlines
    const ts = MM.Hex.texShift(doc), nx = ox - ts.x * k, ny = oy - ts.y * k;
    const built = new Set(); // the layers whose fields were drawn here (the rest: cut out of prev)
    let fields = (!part && reuse) || buildFields();
    if (exact) {
      // the box where a field changed, as far as painting can tell: a distance beyond the widest reach paints the same
      const R = terrainReach(st, S, k);
      let bx0 = W, by0 = H, bx1 = -1, by1 = -1;
      // lo..hi: the values painting tells apart (a field is read through edges that flatten out within R)
      const cmp = (a, b, none, lo = -R, hi = R) => {
        if (a === b) return;
        for (let y = 0, i = 0; y < H; y++) {
          let r0 = -1, r1 = -1;
          for (let x = 0; x < W; x++, i++) {
            const u = a ? a[i] : none, v = b ? b[i] : none;
            if (u !== v && (u < hi && u > lo || v < hi && v > lo)) { if (r0 < 0) r0 = x; r1 = x; }
          }
          if (r0 >= 0) { if (r0 < bx0) bx0 = r0; if (r1 > bx1) bx1 = r1; if (y < by0) by0 = y; if (y > by1) by1 = y; }
        }
      };
      const D = (f) => f && f.D;
      for (let i = 0; i < Math.max(prev.lev.length, fields.lev.length); i++) cmp(D(prev.lev[i]), D(fields.lev[i]), -1e6);
      cmp(D(prev.forest), D(fields.forest), -1e6); cmp(D(prev.water), D(fields.water), -1e6); cmp(D(prev.marsh), D(fields.marsh), -1e6);
      // pools (clamped to ±S) show only past −(4k + 3) less the grain's roughness: anything lower paints as dry marsh
      cmp(prev.pool, fields.pool, -S, -(4 * k + 3 + Math.abs(st.edgeRough * Math.max(0.5, k)) * 10 + 2), Infinity);
      if (fields.forest || fields.marsh) cmp(prev.roadD, fields.roadD, 1e6);
      // the cache takes the new full-size fields (the stage-2 marsh ink and the flow streaks read two of them)
      const full = fields;
      base.marsh = full.marsh ? { D: full.marsh.D, pool: full.pool, W, H, k } : null;
      base.water = full.water ? { D: full.water.D, W, H, k } : null;
      base.fields = fieldsFit(W, H, full) ? full : null;
      if (bx1 < 0) return base; // nothing that shows moved
      // the water's bank shading reads the field a little to either side
      const g = Math.max(1, Math.round(S * 0.12)) + 2;
      dx0 = ox = Math.max(0, bx0 - g); dy0 = oy = Math.max(0, by0 - g); dx1 = Math.min(W, bx1 + 1 + g); dy1 = Math.min(H, by1 + 1 + g);
      w = dx1 - dx0; h = dy1 - dy0;
      const c = (a) => a && crop(a, W, ox, oy, w, h), cf = (f) => f && { D: c(f.D) };
      fields = { washA: c(full.washA), washB: c(full.washB), dilution: c(full.dilution), lev: full.lev.map(cf), forest: cf(full.forest),
        water: cf(full.water), marsh: cf(full.marsh), pool: c(full.pool), roadD: c(full.roadD), hillVary: c(full.hillVary) };
    }
    const grain = crop(getGrain(W, H, k, seed, ts, keep), W, ox, oy, w, h);
    const { washA, washB, dilution, lev, forest, water, marsh, pool, roadD, hillVary } = fields;

    // everything here depends only on the hexes, paths, seed and the TERRAIN_GEOM style keys
    function buildFields() {
      let washA, washB, dilution, wx, wy;
      if (noise) {
        washA = crop(noise.washA, W, ox, oy, w, h); washB = crop(noise.washB, W, ox, oy, w, h); dilution = crop(noise.dilution, W, ox, oy, w, h);
        wx = crop(noise.wx, W, ox, oy, w, h); wy = crop(noise.wy, W, ox, oy, w, h);
      } else {
        const P = [0, 1, 2, 3].map((i) => new MM.Perlin(seed * 31 + i * 977 + 11));
        const wf = 1 / (st.washScale * k), ff = 1 / (S * 1.25);
        washA = upsample(lowField(w, h, step, (x, y) => P[0].fbm(x * wf, y * wf, 5), nx, ny), w, h);
        washB = upsample(lowField(w, h, step, (x, y) => P[1].fbm(x * wf * 1.9 + 5.2, y * wf * 1.9 + 1.3, 4), nx, ny), w, h);
        dilution = upsample(lowField(w, h, step, (x, y) => P[2].fbm(x * wf * 0.85 + 13.7, y * wf * 1.15 - 8.4, 5), nx, ny), w, h);
        wx = upsample(lowField(w, h, step, (x, y) => P[2].fbm(x * ff, y * ff, 3) * 1.4, nx, ny), w, h);
        wy = upsample(lowField(w, h, step, (x, y) => P[3].fbm(x * ff, y * ff, 3) * 1.4, nx, ny), w, h);
      }

      const sig = terrainSig(doc);
      // a layer's field is cut out of prev when the layer did not change and prev has it
      const cut = (f) => (f ? { D: crop(f.D, W, ox, oy, w, h) } : null);
      const same = (layer) => !!prev && !changed.has(layer);
      let lev;
      if (same('elev') && prev.lev.length === sig.maxE) lev = prev.lev.map(cut);
      else { lev = buildHillLevels(doc, k, w, h, win, sig.maxE); built.add('elev'); }
      let forest = null;
      if (sig.forest) {
        if (same('forest') && prev.forest) forest = cut(prev.forest);
        else { forest = buildForestField(doc, k, w, h, win); built.add('forest'); }
      }
      // lakes: organic outlines; big-river outlines, islands and river lines: the vector field (buildWaterField)
      let water = null;
      if (sig.water) {
        if (same('water') && prev.water) water = cut(prev.water);
        else { water = buildWaterField(doc, k, w, h, win, wx, wy); built.add('water'); }
      }
      let marsh = null, pool = null;
      const mPools = sig.marsh ? marshWetParams(st).pools : 0;
      if (sig.marsh && same('marsh') && prev.marsh && (prev.pool || !(mPools > 0))) {
        marsh = cut(prev.marsh);
        pool = mPools > 0 ? crop(prev.pool, W, ox, oy, w, h) : null;
      } else if (sig.marsh) { marsh = buildMarshField(doc, k, w, h, win); built.add('marsh'); }
      // marsh pools: a few wide, flat noise blobs kept away from the marsh edge. Stored as a signed distance (px)
      // to the pool bank, > 0 = water, so they can be shaded exactly like lakes.
      if (built.has('marsh') && mPools > 0) {
        const PP = new MM.Perlin(seed * 53 + 4421), pf = 1 / (S * 1.25), thr = 0.33 - mPools * 0.3;
        const pn = upsample(lowField(w, h, pstep, (x, y) => PP.fbm(x * pf, y * pf * 1.7, 3), nx, ny), w, h);
        const pv = new Float32Array(N);
        for (let i = 0; i < N; i++) pv[i] = pn[i] - thr - (1 - smooth(S * 0.15, S * 0.5, marsh.D[i])) * 0.9;
        // value / slope = distance to the zero line (good near the bank, which is all that matters)
        pool = new Float32Array(N);
        for (let y = 0, i = 0; y < h; y++)
          for (let x = 0; x < w; x++, i++) {
            const gx = pv[i + (x < w - 1 ? 1 : 0)] - pv[i - (x > 0 ? 1 : 0)], gy = pv[i + (y < h - 1 ? w : 0)] - pv[i - (y > 0 ? w : 0)];
            pool[i] = Math.max(-S, Math.min(S, pv[i] / Math.max(1e-5, Math.hypot(gx, gy) * 0.5)));
          }
      }

      // road verges: distance (px) from the nearest road edge, so woods and marsh keep clear of roads
      let roadD = null;
      if (forest || marsh) {
        if (same('road') && prev.roadD) roadD = crop(prev.roadD, W, ox, oy, w, h);
        else if (!exact && same('road') && prev && !prev.roadD) {
          // the cached fields have no verge field yet (the first wood or marsh): it spans the whole map, so draw it whole
          prev.roadD = roadEdgeDist(doc, k, W, H, { ox: 0, oy: 0 });
          roadD = prev.roadD && crop(prev.roadD, W, ox, oy, w, h);
        } else { roadD = roadEdgeDist(doc, k, w, h, win); built.add('road'); }
      }
      // hills: the slope band's width wanders along the outline with this noise
      const hillVary = lev.some(Boolean) ? wx : null;
      return { washA, washB, dilution, lev, forest, water, marsh, pool, roadD, hillVary };
    }

    const clr = (st.roadClearance ?? 0.06) * S, fR = st.forestDotSize * S;
    const hp = (0.5 * k) / REF_K; // half a pixel of a 200 dpi export, at this scale
    const verge = (i) => (roadD ? smooth(clr * 0.35, clr * 1.1 + hp, roadD[i]) : 1);
    const treeOk = (i) => { // whole trees: judged at the dot's centre (interpolated, not rounded to a pixel), canopy included
      if (!roadD) return 1;
      const fx = Math.min(w - 1.001, Math.max(0, fDots.cx[i] - ox - 0.5)), fy = Math.min(h - 1.001, Math.max(0, fDots.cy[i] - oy - 0.5));
      const x = fx | 0, y = fy | 0, tx = fx - x, ty = fy - y, j = y * w + x;
      const d = (roadD[j] * (1 - tx) + roadD[j + 1] * tx) * (1 - ty) + (roadD[j + w] * (1 - tx) + roadD[j + w + 1] * tx) * ty;
      return smooth(clr + fR * 0.6, clr + fR * 1.5 + hp, d);
    };
    const dots = (d, c) => ({ thr: crop(d.thr, W, ox, oy, w, h), cov: crop(d.cov, W, ox, oy, w, h), tone: crop(d.tone, W, ox, oy, w, h),
      cx: c ? crop(d.cx, W, ox, oy, w, h) : null, cy: c ? crop(d.cy, W, ox, oy, w, h) : null });
    const sDots = lev.length ? dots(getDots(W, H, st.slopeDotSpacing * S * 0.58, st.slopeDotSize * S * 0.56, 1, false, keep)) : null;
    const fDots = forest ? dots(getDots(W, H, st.forestDotSpacing * S, st.forestDotSize * S, 2, true, keep), true) : null;

    const levC = st.levels.map(hexToRgb), pw1 = hexToRgb(st.wash[0]), pw2 = hexToRgb(st.wash[1]);
    const slopeC = hexToRgb(st.slopeColor), localInk = [0, 0, 0], paper = hexToRgb('#faf8ef');
    const mTint = hexToRgb(st.marshTint), mG = marshGeom(st), mEdgeLo = mG.edgeLo, mEdgeHi = mG.edgeHi;
    const mTintK = Math.min(1, marshWetParams(st).tintAmt * 1.9);
    const fc0 = hexToRgb(st.forestColors[0]), fc1 = hexToRgb(st.forestColors[1]), fTint = hexToRgb(st.forestTint);
    const waC = hexToRgb(st.waterColor), waE = hexToRgb(st.waterEdge);
    const aaW = Math.max(0.8, 0.9 * k);
    const rough = st.edgeRough * Math.max(0.5, k);
    const fg = forestGeom(st);
    const woodEdge = Math.max(0.8, S * fg.edge);
    const woodRough = fg.rough;
    // hills: the slope band lies inside the outline (D = 0 is its foot), `hsw` wide on average
    const hsw = (st.hillSlope ?? 0.33) * S, hfz = 0.1 * S;
    const bandW = (i) => hsw * Math.max(0.4, 1 + 0.3 * hillVary[i]);
    // slopeShading −1..+1: 0 paints as before; below, a light airy tint and a few dots near the crest; above, a
    // darker wash and denser stipple carried further down the slope
    const shade = Math.max(-1, Math.min(1, st.slopeShading ?? 0));
    const toneK = shade < 0 ? 1 + 0.85 * shade : 1 + 0.55 * shade;
    const densK = shade < 0 ? 1 + 0.85 * shade : 1 + 0.45 * shade;
    const slopeFall = st.slopeFalloff * 0.7 * (shade < 0 ? 1 - 0.5 * shade : 1 - 0.45 * shade);
    const slopeTone = st.slopeDensity * toneK, slopeDens = st.slopeDensity * densK;

    const dw = dx1 - dx0, img = new ImageData(dw, dy1 - dy0), o = img.data;
    // woods also go into a see-through layer, so stage 2 can lay them back over field parcels
    // (water too: rivers and lakes sit over the fields)
    const ovImg = forest || water || pool ? new ImageData(dw, dy1 - dy0) : null, ov = ovImg && ovImg.data;
    let r, g, b;
    const mix = (c, t) => { r += (c[0] - r) * t; g += (c[1] - g) * t; b += (c[2] - b) * t; };
    // Sample inward from either bank. A narrow brook never has enough
    // clearance for a dark rim, even when it tapers out of a larger river.
    const probe = Math.max(1, Math.round(S * 0.12));
    const bankStrength = (i, x, y) => {
      const D = water.D;
      if (D[i] > S * 0.13) return 1;
      const left = Math.max(0, x - probe), right = Math.min(w - 1, x + probe);
      const up = Math.max(0, y - probe), down = Math.min(h - 1, y + probe);
      return smooth(S * 0.05, S * 0.13, Math.max(D[i], D[y * w + left], D[y * w + right], D[up * w + x], D[down * w + x]));
    };
    const shadeWater = (d, ga, wa, bank = null) => {
      let A = 0;
      const wA = clamp01(d / (aaW * 2.2) + 0.5);
      if (wA > 0) {
        const tex = 1 + ga * 0.05 + wa * 0.18, dp = Math.max(d, 0);
        const e = bank == null ? Math.exp(-dp / (S * 0.05)) * 0.1
          : bank * (0.08 + 0.68 * Math.exp(-dp / (S * 0.038)));
        const cr = (waC[0] + (waE[0] - waC[0]) * e) * tex, cg = (waC[1] + (waE[1] - waC[1]) * e) * tex, cb = (waC[2] + (waE[2] - waC[2]) * e) * tex;
        const lift = bank == null ? 0 : (1 - bank) * 0.23;
        mix([cr + (paper[0] - cr) * lift, cg + (paper[1] - cg) * lift, cb + (paper[2] - cb) * lift], wA * 0.96);
        A = Math.max(A, wA * 0.96);
      }
      return [A, wA];
    };

    const wash = washParams(st);
    for (let y = dy0, p = 0; y < dy1; y++)
      for (let x = dx0, i = (y - oy) * w + (dx0 - ox); x < dx1; x++, i++, p += 4) {
        const ga = grain[i], wa = washA[i], wb = washB[i], ro = ga * rough;
        r = levC[0][0]; g = levC[0][1]; b = levC[0][2];
        const bw = hillVary ? bandW(i) : 0;
        // elevation colour ramp (a hill takes its level's colour at the top of the slope, a fairly crisp line)
        for (let l = 0; l < lev.length; l++) {
          const f = lev[l];
          if (!f) continue;
          const a = clamp01((f.D[i] - bw + ro * 0.4) / aaW + 0.5);
          if (a > 0) mix(levC[l + 1], a);
        }
        // Broad overlapping glazes use the active season's pigments. Dilution
        // lifts the ground towards paper independently of the elevation edges.
        const wet = dilution[i], strength = wash.amount;
        mix(pw1, smooth(-0.15, 0.32, wa - wb * 0.35) * strength);
        mix(pw2, smooth(-0.18, 0.29, wb - wa * 0.4) * strength);
        mix(levC[levC.length - 1], smooth(-0.04, 0.26, -wet - wa * 0.4) * strength * 0.82);
        const lift = smooth(0, 0.28, wet + wb * 0.18) * strength * 0.24;
        mix(paper, lift);
        let lum = 1 + (wa * 0.38 - wb * 0.24 + wet * 0.22) * wash.lum;
        if (wash.bloom > 0) lum -= (Math.exp(-((wa - 0.08) ** 2) / 0.0010) + 0.7 * Math.exp(-((wb + 0.05) ** 2) / 0.0008)) * wash.bloom * 0.07;
        r *= lum; g *= lum; b *= lum;

        // slopes: stippled band inside each outline, darkest just under the top of the slope, fading to the foot,
        // a few stray dots past it
        for (let l = 0; l < lev.length; l++) {
          const f = lev[l];
          if (!f) continue;
          const d = f.D[i] + ro * 0.6;
          if (d <= -hfz - bw * 0.25 || d >= bw + aaW || !bw) continue;
          // Keep the original crest and elevation ramp. Only the stipple's foot wanders.
          const width = bw * (0.72 + 0.53 * clamp01(0.5 + hillVary[i] + wb));
          const foot = d - bw + width;
          if (foot <= -hfz) continue;
          // Tint the seasonal ink with the underlying glaze, retaining a dark crest.
          localInk[0] = slopeC[0] * 0.72 + r * 0.14;
          localInk[1] = slopeC[1] * 0.72 + g * 0.14;
          localInk[2] = slopeC[2] * 0.72 + b * 0.14;
          let tone, dens;
          if (foot >= 0) {
            const t = Math.min(1, foot / width), top = clamp01((d - bw) / aaW + 0.5);
            tone = (0.03 + 0.32 * Math.pow(t, 1.6)) * (1 - top);
            dens = (0.12 + 0.88 * Math.pow(t, slopeFall)) * (1 - top);
          } else { const u = 1 + foot / hfz; tone = 0.03 * u * u; dens = 0.12 * u; }
          mix(localInk, Math.min(0.92, tone * slopeTone));
          if (sDots.thr[i] < dens * slopeDens) mix(localInk, sDots.cov[i]);
        }
        // marsh: a clear under-wash (the slider's 0..1 reaches a full-strength wash) and a few pools that
        // look just like lakes
        const vg = marsh ? verge(i) : 1;
        if (marsh) {
          const d = marsh.D[i] + ro;
          if (d > -S * mEdgeLo - 1) mix(mTint, smooth(-S * mEdgeLo, S * mEdgeHi, d) * mTintK * vg);
        }
        // from here on, water: what it adds also goes into the see-through layer laid over field parcels
        const r0 = r, g0 = g, b0 = b;
        let A = 0, wA = 0;
        if (marsh) {
          if (pool && vg > 0) {
            const pd = pool[i] + ro - (1 - vg) * S * 0.3;
            if (pd > -4 * k - 3) A = shadeWater(pd, ga, wa)[0];
          }
        }

        // water: lakes, big rivers and river lines
        if (water) {
          const bank = water.D[i] + Math.max(0, ro) > -aaW * 1.1 ? bankStrength(i, x - ox, y - oy) : 1;
          const s = shadeWater(water.D[i] + ro * (0.25 + 0.55 * bank), ga, wa, bank);
          A = Math.max(A, s[0]); wA = s[1];
        }

        // forests
        if (forest) {
          const d = forest.D[i] + ro * woodRough;
          if (d > -woodEdge && wA < 1) {
            // no woods on water: a wood painted under a river or lake only shows on its islands and banks
            const dry = 1 - wA, cov = smooth(-woodEdge, woodEdge, d) * dry * verge(i), t1 = cov * st.forestTintAmt;
            let t2 = 0;
            mix(fTint, t1);
            const dens = st.forestDensity * smooth(-woodEdge * 0.5, woodEdge * 0.8, d) * dry * treeOk(i);
            if (dens > 0 && fDots.thr[i] < dens) {
              const sel = clamp01(0.5 + wb * 2.2 + (fDots.tone[i] - 0.5) * 0.7);
              // Local wash and the existing paper tooth break up the ink.
              const ink = 0.88 + wa * 0.12 + (fDots.tone[i] - 0.5) * 0.10;
              t2 = fDots.cov[i] * clamp01(ink - Math.max(0, ga) * 0.09);
              mix([fc0[0] + (fc1[0] - fc0[0]) * sel, fc0[1] + (fc1[1] - fc0[1]) * sel, fc0[2] + (fc1[2] - fc0[2]) * sel], t2);
            }
            // overlay: opaque inside the wood (hides fields), blending to the wood's own edge falloff outside it
            A = Math.max(1 - (1 - A) * (1 - t1) * (1 - t2), cov);
          }
        }
        if (A > 0.002) {
          ov[p] = ((r - r0 * (1 - A)) / A) * 255; ov[p + 1] = ((g - g0 * (1 - A)) / A) * 255; ov[p + 2] = ((b - b0 * (1 - A)) / A) * 255; ov[p + 3] = A * 255;
        }

        o[p] = r * 255; o[p + 1] = g * 255; o[p + 2] = b * 255; o[p + 3] = 255;
      }

    if (part) {
      base.getContext('2d').putImageData(img, dx0, dy0);
      if (base.woods || ovImg) {
        if (!base.woods) { base.woods = document.createElement('canvas'); base.woods.width = W; base.woods.height = H; }
        const wc = base.woods.getContext('2d', { willReadFrequently: true });
        if (ovImg) wc.putImageData(ovImg, dx0, dy0); else wc.clearRect(dx0, dy0, dw, dy1 - dy0);
      }
      /* Keep the full-size fields in step: the marsh field (the marsh ink in stage 2 reads it), the water field (flow
         streaks follow it) and the cached fields (later patches and repaints cut their unchanged layers out of them).
         Only the fields drawn here changed; their dirty rect goes in. A field that came with this edit starts out
         empty (far from anything) round the rect: nothing outside it had that layer before. One that went is dropped. */
      const into = (full, f, fill) => {
        const a = full || new Float32Array(W * H).fill(fill);
        if (a !== f) for (let y = dy0; y < dy1; y++) { const s = (y - oy) * w + (dx0 - ox); a.set(f.subarray(s, s + dw), y * W + dx0); }
        return a;
      };
      if (exact) { base.ver = ++terrainVer; return base; } // its fields went into the cache above
      const re = (l) => !prev || built.has(l); // drawn here (with no fields to cut from, every layer was)
      if (re('marsh') || !marsh)
        base.marsh = marsh ? { D: into(base.marsh && base.marsh.D, marsh.D, -1e6), pool: pool ? into(base.marsh && base.marsh.pool, pool, -S) : null, W, H, k } : null;
      if (re('water') || !water)
        base.water = water ? { D: into(base.water && base.water.D, water.D, -1e6), W, H, k } : null;
      const bf = base.fields;
      if (bf) {
        const hills = lev.some(Boolean);
        // the road field and the hills' noise span the whole map: one that is missing can't be patched in
        if ((re('road') && roadD && !bf.roadD) || (hills && !bf.hillVary && !noise)) base.fields = null;
        else {
          if (re('elev')) bf.lev = lev.map((f, i) => (f ? { D: into(bf.lev[i] && bf.lev[i].D, f.D, -1e6) } : null));
          if (re('forest') || !forest) bf.forest = forest ? { D: into(bf.forest && bf.forest.D, forest.D, -1e6) } : null;
          if (re('water') || !water) bf.water = base.water ? { D: base.water.D } : null;
          if (re('marsh') || !marsh) { bf.marsh = base.marsh ? { D: base.marsh.D } : null; bf.pool = base.marsh ? base.marsh.pool : null; }
          if (re('road')) bf.roadD = roadD ? into(bf.roadD, roadD, 1e6) : null;
          else if (!roadD) bf.roadD = null;
          bf.hillVary = hills ? bf.hillVary || noise.wx : null;
          if (!fieldsFit(W, H, bf)) base.fields = null;
        }
      }
      base.ver = ++terrainVer;
      return base;
    }
    // the cached terrain lives in memory, not on the graphics card: under memory pressure (a large export) the browser
    // may wipe a GPU canvas, and the map would go blank until the terrain was drawn again
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const cg = c.getContext('2d', { willReadFrequently: true });
    cg.putImageData(img, 0, 0);
    // every terrain pixel is opaque: a transparent one means the browser could not make the canvas (out of memory)
    if (!cg.getImageData(W >> 1, H >> 1, 1, 1).data[3]) { free(c); throw new Error(`the browser ran out of memory for the terrain at ${W} × ${H} pixels`); }
    if (ovImg) {
      c.woods = document.createElement('canvas');
      c.woods.width = W; c.woods.height = H;
      c.woods.getContext('2d', { willReadFrequently: true }).putImageData(ovImg, 0, 0);
    }
    if (marsh) c.marsh = { D: marsh.D, pool, W, H, k };
    if (water) c.water = { D: water.D, W, H, k };
    // keep the fields for repaints, unless they would take too much memory (the large preview sizes)
    if (keep && fieldsFit(W, H, fields)) c.fields = fields;
    c.ver = ++terrainVer;
    return c;
  }

  /* ---------- geometry shared by renderer and editor ---------- */
  /* River size: width in hex widths (flat side to flat side) plus a taper at either end.
     Maps saved before sizes had start/end width factors w0/w1 times style.riverWidth (hex radii). */
  MM.RIVER_SIZES = [[0.04, 'Brook'], [0.1, 'Stream'], [0.2, 'River'], [0.45, 'Broad river']];
  MM.riverSize = function (r, st) {
    if (r.size != null) return { size: r.size, taperStart: !!r.taperStart, taperEnd: !!r.taperEnd };
    const w0 = r.w0 ?? 1, w1 = r.w1 ?? 1, m = Math.max(w0, w1, 0.01);
    return { size: +((m * (st.riverWidth ?? 0.48)) / Math.sqrt(3)).toFixed(3), taperStart: w0 < m * 0.35, taperEnd: w1 < m * 0.35 };
  };
  // convert an old river in place
  MM.migrateRiver = function (r, st) {
    if (r.size != null) return r;
    Object.assign(r, MM.riverSize(r, st));
    delete r.w0; delete r.w1;
    return r;
  };

  // step: about 1 mm on a battle map's hex (6% of its radius); a campaign map's hexes are only its terrain detail, so
  // its paths take the same step on paper (markScale) instead of one six times finer, with six times the points
  /* A road as straight runs with rounded bends (looks with straightRoads): each corner becomes a curve whose size
     follows the road's class, trimming at most 40% of either run next to it. */
  function filletPath(r, step, S) {
    const pts = r.pts.filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 0.001);
    if (pts.length < 3) return MM.densify(r.pts, step);
    const out = [pts[0]], radius = S * ({ main: 0.69, road: 0.29, track: 0.11, railroad: 0.75 }[r.cls] ?? 0.29);
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1], v = pts[i], b = pts[i + 1], u = [a[0] - v[0], a[1] - v[1]], w = [b[0] - v[0], b[1] - v[1]];
      const la = Math.hypot(...u), lb = Math.hypot(...w);
      const turn = Math.acos(Math.max(-1, Math.min(1, -(u[0] * w[0] + u[1] * w[1]) / (la * lb))));
      const d = Math.min(la * 0.4, lb * 0.4, radius * Math.tan(turn / 2));
      if (d < 0.1) { out.push(v); continue; }
      const n = Math.max(4, Math.ceil((2 * d) / step));
      for (let j = 0; j <= n; j++) {
        const t = j / n, l = ((1 - t) ** 2 * d) / la, h = (t * t * d) / lb;
        out.push([v[0] + l * u[0] + h * w[0], v[1] + l * u[1] + h * w[1]]);
      }
    }
    out.push(pts[pts.length - 1]);
    return MM.densify(out, step);
  }

  MM.densePaths = function (doc) {
    const S = doc.hexSize, step = MM.Kinds.markScale(doc) * 0.06, look = MM.Kinds.lookFor(doc);
    const straight = !!(look.straightRoads && look.straightRoads(doc.style));
    const roads = doc.roads.filter((r) => r.pts.length >= 2).map((r) => ({ ref: r, pts: straight ? filletPath(r, step, S) : MM.smoothPath(r.pts, step) }));
    const rivers = doc.rivers.filter((r) => r.pts.length >= 2).map((r) => {
      const pts = MM.riverPath(doc, r, step);
      const cum = MM.cumLen(pts), tot = cum[cum.length - 1] || 1;
      const rs = MM.riverSize(r, doc.style), full = rs.size * Math.sqrt(3) * S;
      // a taper narrows the river over about two hexes at that end (a source, or a backwater's dead end)
      const L = Math.min(S * 3.5, tot * 0.45), f = (c) => Math.pow(Math.min(1, c / L), 0.75);
      const widths = cum.map((c) => full * (rs.taperStart ? f(c) : 1) * (rs.taperEnd ? f(tot - c) : 1));
      return { ref: r, pts, widths };
    });
    for (const rd of roads) rd.cum = MM.cumLen(rd.pts);
    const works = (doc.works || []).filter((w) => w.pts.length >= 2).map((w) => ({ ref: w, pts: w.smooth ? MM.smoothPath(w.pts, step) : MM.densify(w.pts, step) }));
    return { roads, rivers, works };
  };

  // world corners of an oriented box {x, y, w, h, ang}, optionally inflated by m
  function boxCorners(b, m = 0) {
    const c = Math.cos(b.ang), s = Math.sin(b.ang), hw = b.w / 2 + m, hh = b.h / 2 + m;
    return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => [b.x + u * c - v * s, b.y + u * s + v * c]);
  }
  // separating-axis test for two oriented boxes, each inflated by m
  function boxesOverlap(A, B, m) {
    const a = boxCorners(A, m), b = boxCorners(B, m);
    for (const P of [a, b]) for (let i = 0; i < 2; i++) {
      const nx = -(P[i + 1][1] - P[i][1]), ny = P[i + 1][0] - P[i][0];
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const p of a) { const d = p[0] * nx + p[1] * ny; if (d < a0) a0 = d; if (d > a1) a1 = d; }
      for (const p of b) { const d = p[0] * nx + p[1] * ny; if (d < b0) b0 = d; if (d > b1) b1 = d; }
      if (a1 < b0 || b1 < a0) return false;
    }
    return true;
  }
  // the boxes a building covers: its body and, if it has one, its L wing (as the renderer draws it)
  function buildingBoxes(b) {
    const out = [{ x: b.x, y: b.y, w: b.w, h: b.h, ang: b.ang }];
    if (b.L) {
      const c = Math.cos(b.ang), s = Math.sin(b.ang), u = b.L.dx, v = b.L.dy - b.h * 0.1;
      out.push({ x: b.x + u * c - v * s, y: b.y + u * s + v * c, w: b.L.w, h: b.L.h, ang: b.ang });
    }
    return out;
  }

  /* Village layout that follows every road through the village, not only the nearest one.

     1. Arms: every road within ~half a hex of the village point gives one or two arms, running out from the
        point nearest the village (a road passing through gives two, a road ending there gives one).
     2. Slots: each arm has two sides, each side a row of houses with a cursor that starts at the junction.
     3. Round robin: every slot places one house per round, so the corners fill first and the village grows
        outwards evenly along all its roads. A house slides along its row until it clears every road and every
        house already placed, so the first one on each row sits snug against the crossing road.
     4. Corner houses often get an L wing at the junction end, running back along the crossing road.
     5. Spread sets how loose the village is, whatever its size: at low spread houses almost touch and every
        corner is built; at high spread the gaps and empty plots widen, houses sit back from the road by varying
        amounts and at varying angles, some stand end-on, and some rows start a way out from the junction.

     Layouts are remembered: a render asks for every village several times (walls, grounds, houses), and laying
     one out tries hundreds of house spots against the roads. Only the roads within the village's reach go into
     the layout and its key, so drawing or moving a road elsewhere keeps every other village as it is. */
  const townMemo = new Map();
  // the road's points' bounding box, worked out once per densePaths() result
  const roadBox = (rd) => {
    if (!rd.box) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of rd.pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      rd.box = { x0, y0, x1, y1 };
    }
    return rd.box;
  };
  MM.townBuildings = function (town, doc, dense) {
    if (town.layout === 'fill') return fillTownBuildings(town, doc, dense);
    const S = doc.hexSize, st = doc.style, sc = (town.bsize ?? 1) * (st.buildingScale ?? 1);
    // the furthest a house can reach: ~2 spreads along a road (the last round robin pass), plus the road's own
    // distance from the village point, the house's setback, size and wing; then the road's half width on top
    const reach = 2 * (town.spread ?? 1) * S + S * (1 + 0.7 * sc);
    const roads = dense.roads.filter((rd) => {
      const b = roadBox(rd), m = reach + (st.roadWidth * S * (rd.ref.w ?? 1)) / 2;
      return town.x > b.x0 - m && town.x < b.x1 + m && town.y > b.y0 - m && town.y < b.y1 + m;
    });
    const key = JSON.stringify([town.x, town.y, town.seed, town.count, town.spread, town.bsize, town.angle, town.id, S, st.roadWidth, st.buildingScale,
      roads.map((rd) => [rd.ref.pts, rd.ref.w, rd.ref.cls])]);
    const hit = townMemo.get(key);
    if (hit) return hit;
    const res = roadLayout(town, doc, { ...dense, roads });
    townMemo.set(key, res);
    if (townMemo.size > 400) townMemo.delete(townMemo.keys().next().value);
    return res;
  };
  function roadLayout(town, doc, dense) {
    const S = doc.hexSize, st = doc.style, rnd = MM.rng(town.seed >>> 0);
    const rw = (rd) => st.roadWidth * S * (rd.ref.w ?? 1);
    const count = town.count ?? 6, spread = (town.spread ?? 1) * S;
    const sc = (town.bsize ?? 1) * (st.buildingScale ?? 1);

    // 1. arms
    const arms = [];
    for (const rd of dense.roads) {
      const n = MM.nearestOnPath(rd.pts, town.x, town.y);
      if (!n || n.d > S * 0.45) continue;
      const total = rd.cum[rd.cum.length - 1], s0 = rd.cum[n.idx] + (rd.cum[n.idx + 1] - rd.cum[n.idx]) * n.t;
      for (const dir of [1, -1]) {
        const len = dir > 0 ? total - s0 : s0;
        if (len > S * 0.1) arms.push({ rd, s0, dir, len, w: rw(rd), track: rd.ref.cls === 'track' });
      }
    }
    if (!arms.length) return scatterTownBuildings(town, doc, dense);
    const at = (arm, u) => MM.walkPath(arm.rd.pts, arm.rd.cum, 0, 0, arm.s0 + arm.dir * u);

    // road clearance: sample the box outline and centre against every road (skipping roads whose box is out of reach)
    const clr = S * 0.02;
    const hitsRoad = (b) => {
      const P = boxCorners(b), pts = [[b.x, b.y]];
      for (let i = 0; i < 4; i++) {
        const p = P[i], q = P[(i + 1) % 4];
        for (const t of [0, 0.25, 0.5, 0.75]) pts.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
      const bx0 = Math.min(P[0][0], P[1][0], P[2][0], P[3][0]), bx1 = Math.max(P[0][0], P[1][0], P[2][0], P[3][0]);
      const by0 = Math.min(P[0][1], P[1][1], P[2][1], P[3][1]), by1 = Math.max(P[0][1], P[1][1], P[2][1], P[3][1]);
      for (const rd of dense.roads) {
        const lim = rw(rd) / 2 + clr, r = roadBox(rd);
        if (bx1 < r.x0 - lim || bx0 > r.x1 + lim || by1 < r.y0 - lim || by0 > r.y1 + lim) continue;
        for (const [x, y] of pts) if (MM.nearestOnPath(rd.pts, x, y).d < lim) return true;
      }
      return false;
    };

    // looseness from the spread slider: 0 at spread 0.5 (tight, built-up) to 1 at spread 2.5 (a straggling hamlet)
    const loose = Math.max(0, Math.min(1, ((town.spread ?? 1) - 0.5) / 2));

    // 2. slots, in a seeded shuffled order; in a loose village some rows start a way out from the junction
    const slots = [];
    for (const arm of arms) for (const side of [-1, 1]) {
      const u = rnd() < loose * 0.7 ? S * (0.08 + rnd() * 0.45) * (0.5 + loose) : 0;
      slots.push({ arm, side, u, n: 0 });
    }
    for (let i = slots.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [slots[i], slots[j]] = [slots[j], slots[i]]; }

    const out = [], placed = [];
    let limit = spread * 0.45;
    const tryPlace = (sl) => {
      const { arm, side } = sl, end = Math.min(arm.len, limit);
      const w = S * (0.16 + rnd() * 0.16) * sc, h = S * (0.11 + rnd() * 0.07) * sc;
      // loose villages: some houses stand end-on to the road, and they sit back from it by varying amounts
      const endOn = rnd() < loose * 0.2, along = endOn ? h : w, depth = endOn ? w : h;
      const corner = sl.n === 0 && sl.u === 0, wing = !endOn && (corner ? rnd() < 0.6 : rnd() < 0.12), wingEnd = corner ? -1 : rnd() < 0.5 ? -1 : 1;
      const jit = (rnd() - 0.5) * (0.08 + loose * 0.35), back = Math.pow(rnd(), 1.5) * S * (0.015 + loose * 0.16);
      for (let k = 0; k < 80; k++) {
        const u = sl.u;
        if (u + along > end) return false;
        const a = at(arm, u), b = at(arm, u + along);
        const ra = Math.atan2(b.y - a.y, b.x - a.x) + jit, nx = -Math.sin(ra), ny = Math.cos(ra);
        const off = arm.w / 2 + S * 0.03 + depth / 2 + back;
        const bld = { x: (a.x + b.x) / 2 + nx * off * side, y: (a.y + b.y) / 2 + ny * off * side, w, h, ang: ra + (endOn ? Math.PI / 2 : 0), L: null };
        // the wing runs back from the road; at a corner it sits at the junction end, along the crossing road
        if (wing) bld.L = { dx: wingEnd * w * 0.32, dy: side > 0 ? h * 0.75 : -h * 0.65, w: w * 0.34, h: h * 0.7 };
        const boxes = buildingBoxes(bld);
        if (boxes.some(hitsRoad) || boxes.some((x) => placed.some((p) => boxesOverlap(x, p, S * 0.008)))) { sl.u += S * 0.025; continue; }
        out.push(bld); placed.push(...boxes); sl.n++;
        // gaps between neighbours, and the odd empty plot, both grow with looseness
        sl.u = u + along + S * (0.015 + rnd() * 0.035) * (1 + loose * 3) + (rnd() < 0.15 + loose * 0.35 ? S * (0.08 + rnd() * 0.12) * (1 + loose * 2) : 0);
        return true;
      }
      return false;
    };

    // 3. round robin, reaching further out along the arms until the count is met
    for (let pass = 0; pass < 6 && out.length < count; pass++, limit += spread * 0.3) {
      for (let progress = true; progress && out.length < count;) {
        progress = false;
        for (const sl of slots) {
          if (out.length >= count) break;
          if (sl.arm.track && sl.n > 0 && rnd() < 0.4) { progress = true; continue; } // tracks build up more thinly
          if (tryPlace(sl)) progress = true;
        }
        if (slots.every((sl) => sl.u + S * 0.16 * sc > Math.min(sl.arm.len, limit))) break;
      }
    }
    const a0 = at(arms[0], 0);
    return { buildings: out, baseAng: a0.ang };
  }

  /* Fill-area layout (town.layout 'fill'): the houses take up the village's whole area, not just the road sides.
     Spread sets the area (a slightly lumpy disc, about a full hex at 1.4) and Buildings how many houses go in it.
     1. Room: every spot in the area a house fits, worked out first. Both sides of every road through the area are
        built up shoulder to shoulder, then the rest of the area is filled on a jittered lattice, each house turned
        to the nearest road (or the main road's line) and now and then end-on.
        No house goes in a river or lake.
     2. Pick: Buildings of those spots, spread evenly. A spot is kept only if it is at least a set distance from every
        kept one, road fronts first, and the distance shrinks until the count is met. More houses than there is room
        for just fills the area.
     Results are remembered, since a render asks for the same village several times. */
  const fillMemo = new Map();
  function fillTownBuildings(town, doc, dense) {
    const S = doc.hexSize, st = doc.style;
    const key = JSON.stringify([town.x, town.y, town.seed, town.count, town.spread, town.bsize, town.angle, town.id, S, st.roadWidth, st.buildingScale,
      dense.roads.map((rd) => [rd.ref.pts, rd.ref.w, rd.ref.cls]), doc.rivers.map((r) => [r.pts, r.size, r.w0, r.w1, r.taperStart, r.taperEnd, !!r.canal]),
      (doc.bigRivers || []).map((b) => [b.pts, b.island]), Object.keys(doc.hexes).filter((k) => doc.hexes[k].t === 'water'), doc.sea ? doc.sea.key : '']);
    const hit = fillMemo.get(key);
    if (hit) return hit;
    const res = fillLayout(town, doc, dense);
    fillMemo.set(key, res);
    if (fillMemo.size > 48) fillMemo.delete(fillMemo.keys().next().value);
    return res;
  }
  function fillLayout(town, doc, dense) {
    const S = doc.hexSize, st = doc.style, seed = town.seed >>> 0, rnd = MM.rng(seed), P = new MM.Perlin(seed);
    const sc = (town.bsize ?? 1) * (st.buildingScale ?? 1), cx = town.x, cy = town.y;
    const R = (town.spread ?? 1) * S * 0.7;
    const rad = (a) => R * (1 + 0.13 * P.noise(Math.cos(a) * 1.4 + 7.1, Math.sin(a) * 1.4 + 3.3));
    const inside = (x, y, m = 0) => Math.hypot(x - cx, y - cy) <= rad(Math.atan2(y - cy, x - cx)) - m;

    // streets: the stretches of road within reach of the area
    const streets = [];
    let main = null;
    for (const rd of dense.roads) {
      const w = st.roadWidth * S * (rd.ref.w ?? 1), reach = R * 1.2 + w;
      let run = [];
      const flush = () => { if (run.length >= 2) { const cum = MM.cumLen(run); streets.push({ pts: run, cum, total: cum[cum.length - 1], w }); } run = []; };
      for (const p of rd.pts) { if (Math.hypot(p[0] - cx, p[1] - cy) <= reach) run.push(p); else flush(); }
      flush();
      const n = MM.nearestOnPath(rd.pts, cx, cy);
      if (n && n.d < R * 1.15) { const score = n.d - (rd.ref.cls === 'main' ? S * 0.3 : 0); if (!main || score < main.score) main = { score, ang: n.ang }; }
    }
    const baseAng = main ? main.ang : (town.angle ?? MM.hashStr(town.id || 'x') % 180) * RAD;

    // placed boxes in a coarse grid, so overlap tests only look nearby; no houses in rivers or lakes
    const cell = S * 0.3, grid = new Map(), out = [], wet = MM.waterTest(doc, dense);
    const cellsOf = (b) => {
      const P4 = boxCorners(b), xs = P4.map((p) => p[0]), ys = P4.map((p) => p[1]), keys = [];
      for (let j = Math.floor(Math.min(...ys) / cell); j <= Math.floor(Math.max(...ys) / cell); j++)
        for (let i = Math.floor(Math.min(...xs) / cell); i <= Math.floor(Math.max(...xs) / cell); i++) keys.push(i + ',' + j);
      return keys;
    };
    const clear = (bld) => {
      for (const b of buildingBoxes(bld)) {
        const P4 = boxCorners(b), pts = [[b.x, b.y]];
        for (let i = 0; i < 4; i++) { const p = P4[i], q = P4[(i + 1) % 4]; for (const t of [0, 0.33, 0.67]) pts.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
        for (const s of streets) { const lim = s.w / 2 + S * 0.018; for (const [x, y] of pts) if (MM.nearestOnPath(s.pts, x, y).d < lim) return false; }
        for (const [x, y] of pts) if (wet(x, y)) return false;
        for (const k of cellsOf(b)) for (const q of grid.get(k) || []) if (boxesOverlap(b, q, S * 0.005)) return false;
      }
      return true;
    };
    const put = (bld) => {
      out.push(bld);
      for (const b of buildingBoxes(bld)) for (const k of cellsOf(b)) { if (!grid.has(k)) grid.set(k, []); grid.get(k).push(b); }
    };
    const size = () => ({ w: S * (0.14 + rnd() * 0.15) * sc, h: S * (0.1 + rnd() * 0.06) * sc });

    // 1a. road fronts, shoulder to shoulder along both sides
    for (const s of streets) for (const side of [-1, 1]) {
      for (let u = 0; u < s.total;) {
        const { w, h } = size();
        const a = MM.walkPath(s.pts, s.cum, 0, 0, u), b = MM.walkPath(s.pts, s.cum, 0, 0, u + w);
        const ra = Math.atan2(b.y - a.y, b.x - a.x) + (rnd() - 0.5) * 0.06, nx = -Math.sin(ra), ny = Math.cos(ra);
        const off = s.w / 2 + S * 0.025 + h / 2;
        const bld = { x: (a.x + b.x) / 2 + nx * off * side, y: (a.y + b.y) / 2 + ny * off * side, w, h, ang: ra, L: null, front: true };
        if (rnd() < 0.18) bld.L = { dx: (rnd() < 0.5 ? -1 : 1) * w * 0.32, dy: side > 0 ? h * 0.75 : -h * 0.65, w: w * 0.34, h: h * 0.7 };
        if (inside(bld.x, bld.y, Math.max(w, h) * 0.55) && clear(bld)) { put(bld); u += w + S * (0.006 + rnd() * 0.016); }
        else u += S * 0.04;
      }
    }
    // 1b. the rest of the area, on a shuffled jittered lattice
    const g = S * 0.075, cand = [];
    for (let y = cy - R * 1.2; y <= cy + R * 1.2; y += g) for (let x = cx - R * 1.2; x <= cx + R * 1.2; x += g) cand.push([x + (rnd() - 0.5) * g, y + (rnd() - 0.5) * g]);
    const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    for (const [x, y] of shuffle(cand)) {
      if (!inside(x, y, S * 0.1)) continue;
      let best = null;
      for (const s of streets) { const n = MM.nearestOnPath(s.pts, x, y); if (!best || n.d < best.d) best = n; }
      const ang = (best && best.d < S * 0.45 ? best.ang : baseAng) + (rnd() < 0.3 ? Math.PI / 2 : 0) + (rnd() - 0.5) * 0.12;
      const { w, h } = size();
      const bld = { x, y, w: w * 0.9, h, ang, L: rnd() < 0.12 ? { dx: w * 0.3, dy: h * 0.75, w: w * 0.32, h: h * 0.7 } : null };
      if (clear(bld)) put(bld);
    }

    // 2. keep `count` of them, spread evenly, road fronts first
    const N = Math.min(town.count ?? 6, out.length), keep = [], taken = new Set();
    const order = [...shuffle(out.filter((b) => b.front)), ...shuffle(out.filter((b) => !b.front))];
    for (let d = Math.sqrt((Math.PI * R * R) / Math.max(1, N)) * 0.95; keep.length < N && d > S * 0.01; d *= 0.85)
      for (const b of order) {
        if (keep.length >= N) break;
        if (taken.has(b) || keep.some((k) => Math.hypot(k.x - b.x, k.y - b.y) < d)) continue;
        taken.add(b); keep.push(b);
      }
    return { buildings: keep, baseAng };
  }

  // A village with no road through it (or only a stub): houses scattered round the point, the old way.
  function scatterTownBuildings(town, doc, dense) {
    const S = doc.hexSize, st = doc.style, rnd = MM.rng(town.seed >>> 0);
    const roadW = st.roadWidth * S;
    let best = null, bestRoad = null;
    for (const rd of dense.roads) {
      const n = MM.nearestOnPath(rd.pts, town.x, town.y);
      if (n && (!best || n.d < best.d)) { best = n; bestRoad = rd; }
    }
    const along = best && best.d < S * 0.45;
    const baseAng = along ? best.ang : ((town.angle ?? MM.hashStr(town.id || 'x') % 180) * RAD);
    const count = town.count ?? 6, spread = (town.spread ?? 1) * S, out = [];
    const sc = (town.bsize ?? 1) * (st.buildingScale ?? 1);
    for (let t = 0; t < count * 14 && out.length < count; t++) {
      const w = S * (0.16 + rnd() * 0.18) * sc, h = S * (0.11 + rnd() * 0.08) * sc;
      let x, y, ang;
      if (along && rnd() < 0.85) {
        const p = MM.walkPath(bestRoad.pts, bestRoad.cum, best.idx, best.t, (rnd() * 2 - 1) * spread * 0.42);
        const side = rnd() < 0.5 ? -1 : 1, off = roadW / 2 + S * 0.03 + h / 2 + rnd() * S * 0.05;
        x = p.x - Math.sin(p.ang) * off * side; y = p.y + Math.cos(p.ang) * off * side;
        ang = p.ang + (rnd() - 0.5) * 0.35;
      } else {
        const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * spread * 0.38;
        x = town.x + Math.cos(a) * rr; y = town.y + Math.sin(a) * rr;
        ang = baseAng + (rnd() < 0.3 ? Math.PI / 2 : 0) + (rnd() - 0.5) * 0.35;
      }
      const R = Math.max(w, h);
      if (out.some((b) => Math.hypot(b.x - x, b.y - y) < (Math.max(b.w, b.h) + R) * 0.46)) continue;
      let onRoad = false;
      for (const rd of dense.roads) { const n = MM.nearestOnPath(rd.pts, x, y); if (n.d < roadW / 2 + Math.min(w, h) * 0.5) { onRoad = true; break; } }
      if (onRoad) continue;
      const L = rnd() < 0.22 ? { dx: (rnd() < 0.5 ? -1 : 1) * w * 0.32, dy: h * 0.75, w: w * 0.34, h: h * 0.7 } : null;
      out.push({ x, y, w, h, ang, L });
    }
    return { buildings: out, baseAng };
  }

  // Lone building (doc.houses): stored where it was placed; within ~half a hex of a road it sits on the road
  // edge on that side and turns with the road (rot is then an offset). Returns its pose and the rectangles
  // of its shape in local units (x along the road, +y away from it).
  MM.housePlace = function (h, doc, dense) {
    const S = doc.hexSize, st = doc.style, sc = (h.size ?? 1) * (st.buildingScale ?? 1);
    const w = S * 0.24 * sc, hh = S * 0.15 * sc, roadW = st.roadWidth * S, rot = (h.rot || 0) * RAD;
    let best = null;
    for (const rd of dense.roads) { const n = MM.nearestOnPath(rd.pts, h.x, h.y); if (n && (!best || n.d < best.d)) best = n; }
    let x = h.x, y = h.y, ang = rot, flip = 1;
    if (best && best.d < S * 0.45) {
      const nx = -Math.sin(best.ang), ny = Math.cos(best.ang);
      flip = (h.x - best.x) * nx + (h.y - best.y) * ny < 0 ? -1 : 1;
      const across = h.shape === 'U' ? hh * 0.35 : hh / 2;
      const off = roadW / 2 + S * 0.03 + across;
      x = best.x + nx * off * flip; y = best.y + ny * off * flip; ang = best.ang + rot;
    }
    let rects;
    if (h.shape === 'pair') { const a = w * 0.55; rects = [[-a - S * 0.02, -hh / 2, a, hh * 0.9], [S * 0.02, -hh / 2, a * 0.85, hh * 0.8]]; }
    else if (h.shape === 'L') rects = [[-w / 2, -hh / 2, w, hh], [w / 2 - hh * 0.8, hh / 2 - 0.5, hh * 0.8, w * 0.45]];
    else if (h.shape === 'U') { const W = w * 1.2, t = hh * 0.7; rects = [[-W / 2, -hh / 2, W, t], [-W / 2, -hh / 2 + t - 0.5, t, W * 0.55], [W / 2 - t, -hh / 2 + t - 0.5, t, W * 0.55]]; }
    else rects = [[-w / 2, -hh / 2, w, hh]];
    return { x, y, ang, flip, rects, r: Math.max(w, hh) * (h.shape === 'U' ? 0.75 : 0.6) };
  };

  /* Water test in map units, from the same shapes the water field is built from: river lines (within half
     their width), big-river outlines minus islands, and lake hexes. Close enough to the painted edge for bridges,
     which overhang the banks anyway. kind: 'line' | 'area' (big river or lake) | null */
  MM.waterTest = function (doc, dense) {
    const S = doc.hexSize, step = MM.Kinds.markScale(doc) * 0.05;
    const bigs = (doc.bigRivers || []).filter((b) => b.pts.length >= 3).map((b) => {
      const p = MM.closedSmooth(b.pts, step), xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
      return { p, island: !!b.island, x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    });
    /* river lines: each one's segments filed in square buckets as wide as the river, so a point only measures the
       segments near it (a long river has thousands; measuring them all for every road point took seconds) */
    const lines = dense.rivers.map((rv) => {
      const P = rv.pts, xs = P.map((q) => q[0]), ys = P.map((q) => q[1]), m = Math.max(...rv.widths) / 2, B = Math.max(2 * m, S * 0.25), cells = new Map();
      for (let i = 0; i < P.length - 1; i++) {
        const [ax, ay] = P[i], [bx, by] = P[i + 1];
        for (let cx = Math.floor((Math.min(ax, bx) - m) / B); cx <= Math.floor((Math.max(ax, bx) + m) / B); cx++)
          for (let cy = Math.floor((Math.min(ay, by) - m) / B); cy <= Math.floor((Math.max(ay, by) + m) / B); cy++) {
            const k = cx + ',' + cy;
            (cells.get(k) || cells.set(k, []).get(k)).push(i);
          }
      }
      return { rv, B, cells, x0: Math.min(...xs) - m, y0: Math.min(...ys) - m, x1: Math.max(...xs) + m, y1: Math.max(...ys) + m };
    });
    // the nearest point of a river line to (x, y) among the segments filed where (x, y) falls: [distance, segment]
    const nearLine = (l, x, y) => {
      const list = l.cells.get(Math.floor(x / l.B) + ',' + Math.floor(y / l.B)), P = l.rv.pts;
      let bd = Infinity, bi = -1;
      if (list) for (const i of list) {
        const a = P[i], b = P[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1e-9;
        let t = ((x - a[0]) * dx + (y - a[1]) * dy) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
        if (d < bd) { bd = d; bi = i; }
      }
      return [bd, bi];
    };
    const inside = (P, x, y) => {
      let o = false;
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const a = P[i], b = P[j];
        if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) o = !o;
      }
      return o;
    };
    const box = (o, x, y) => x >= o.x0 && x <= o.x1 && y >= o.y0 && y <= o.y1, sea = doc.sea ? doc.sea.test : null;
    return (x, y) => {
      let area = false;
      const [q, r] = MM.Hex.fromPixel(x, y, doc), h = doc.hexes[MM.Hex.key(q, r)];
      if (h && h.t === 'water') area = true;
      if (!area && sea && sea(x, y)) area = true;
      if (!area) for (const b of bigs) if (!b.island && box(b, x, y) && inside(b.p, x, y)) { area = true; break; }
      if (area && bigs.some((b) => b.island && box(b, x, y) && inside(b.p, x, y))) area = false;
      if (area) return 'area';
      for (const l of lines) {
        if (!box(l, x, y)) continue;
        const [d, i] = nearLine(l, x, y);
        if (i >= 0 && d < l.rv.widths[i] / 2) return 'line';
      }
      return null;
    };
  };

  // the shortest way across the water through (x, y): {x, y, ang (along the span), w (length)}, or null on land
  MM.waterSpan = function (wet, x, y, S) {
    if (!wet(x, y)) return null;
    let best = null;
    const st = S * 0.03, max = S * 8;
    for (let a = 0; a < 180; a += 7.5) {
      const ca = Math.cos(a * RAD), sa = Math.sin(a * RAD);
      let t1 = 0, t2 = 0;
      while (t1 < max && wet(x + ca * (t1 + st), y + sa * (t1 + st))) t1 += st;
      while (t2 < max && wet(x - ca * (t2 + st), y - sa * (t2 + st))) t2 += st;
      const w = t1 + t2 + st;
      if (!best || w < best.w) best = { x: x + ca * (t1 - t2) / 2, y: y + sa * (t1 - t2) / 2, ang: a * RAD, w };
    }
    return best;
  };

  // Auto bridges: wherever a road runs over water (river line, big river or lake), one bridge per wet stretch,
  // so a road hopping across islands gets several. Then the placed crossings (doc.crossings).
  MM.bridges = function (doc, dense) {
    const out = [], S = doc.hexSize;
    const hasWater = dense.rivers.length || (doc.bigRivers || []).length || doc.sea || Object.values(doc.hexes).some((h) => h.t === 'water');
    const wet = hasWater ? MM.waterTest(doc, dense) : null;
    if (wet)
      for (const rd of dense.roads) {
        const p = rd.pts, cum = rd.cum || MM.cumLen(p);
        let start = -1;
        for (let i = 0; i <= p.length; i++) {
          const w = i < p.length && wet(p[i][0], p[i][1]);
          if (w && start < 0) start = i;
          if (!w && start >= 0) {
            const e = i - 1, a = cum[start], b = cum[e];
            // the wet stretch reaches about half a step past its first and last wet points
            const gap = (i < p.length ? cum[i] - cum[e] : 0) / 2 + (start > 0 ? cum[start] - cum[start - 1] : 0) / 2;
            const mid = MM.walkPath(p, cum, Math.min(start, p.length - 2), 0, cum[start] - cum[Math.min(start, p.length - 2)] + (b - a) / 2);
            out.push({ x: mid.x, y: mid.y, ang: mid.ang, w: b - a + gap, rw: rd.ref.w ?? 1, kind: rd.ref.cls === 'railroad' ? 'railroad' : 'bridge' });
            start = -1;
          }
        }
      }
    // placed crossings (doc.crossings): on a road's bridge they replace it, elsewhere they sit square across the water
    const ctx = { wet };
    for (const c of doc.crossings || []) {
      const g = MM.crossingPlace(c, doc, dense, out, ctx);
      if (g.auto) Object.assign(g.auto, { kind: c.kind || 'bridge', placed: c });
      else out.push(g);
    }
    return out;
  };

  // where a placed crossing sits: snapped to an auto bridge within ~0.35 hex, else square across the nearest river
  // line, or across a big river / lake at its narrowest through the click
  MM.crossingPlace = function (c, doc, dense, autos, ctx) {
    const S = doc.hexSize;
    const auto = (autos || []).find((o) => !o.placed && Math.hypot(o.x - c.x, o.y - c.y) < S * 0.35);
    if (auto) return { auto, x: auto.x, y: auto.y };
    const wet = (ctx && ctx.wet) || MM.waterTest(doc, dense);
    if (wet(c.x, c.y) === 'area') {
      const sp = MM.waterSpan((x, y) => !!wet(x, y), c.x, c.y, S);
      if (sp) return { x: sp.x, y: sp.y, ang: sp.ang, w: sp.w, rw: 1, kind: c.kind || 'bridge', placed: c };
    }
    let best = null, bw = S * 0.3;
    for (const rv of dense.rivers) {
      const n = MM.nearestOnPath(rv.pts, c.x, c.y);
      if (n && n.d < S * 0.6 && (!best || n.d < best.d)) { best = n; bw = rv.widths[n.idx]; }
    }
    if (!best) return { x: c.x, y: c.y, ang: (c.ang || 0) * RAD, w: bw, rw: 1, kind: c.kind || 'bridge', placed: c };
    return { x: best.x, y: best.y, ang: best.ang + Math.PI / 2, w: bw, rw: 1, kind: c.kind || 'bridge', placed: c };
  };

  // road classes: one click sets the width; tracks also draw fainter with a softer edge; railroads draw as tracks with cross-ties and auto railroad bridges
  MM.ROAD_CLASSES = [['main', 'Main road', 1.7], ['road', 'Secondary road', 1], ['track', 'Track', 0.55], ['railroad', 'Railroad', 1]];

  MM.labelFont = function (l, st) {
    return `${l.italic ? 'italic ' : ''}${l.weight || st.labelWeight} ${l.size}px "${l.font || st.labelFont}", Georgia, serif`;
  };

  /* ---------- stage 2: vector layers ---------- */
  function polyPath(ctx, pts) {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
  }

  function drawFields(ctx, doc) {
    const st = doc.style, S = doc.hexSize;
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = st.fieldColor;
    const direction = new MM.Perlin(doc.seed + 147), shift = MM.Hex.texShift(doc);
    ctx.lineCap = 'round';
    for (const key in doc.hexes) {
      if (doc.hexes[key].t !== 'field') continue;
      const [q, r] = MM.Hex.parse(key), [cx, cy] = MM.Hex.center(q, r, doc);
      const rnd = MM.rng(MM.hashStr(MM.Hex.texKey(doc, q, r)) + doc.seed);
      // Neighbouring plots share a bearing. Subdivide one footprint to avoid
      // accidental cross-hatching and keep a strip of unpainted ground around it.
      const angle = direction.noise((cx - shift.x) / (4 * S), (cy - shift.y) / (4 * S)) * 1.8;
      const w = S * (1.03 + rnd() * 0.21), h = S * (0.76 + rnd() * 0.2);
      const split = w * (0.38 + rnd() * 0.24), cut = h * (0.4 + rnd() * 0.2);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.translate(-w / 2, -h / 2);
      const plot = (x, y, width, height, across, opacity) => {
        ctx.save();
        ctx.translate(x + width / 2, y + height / 2);
        ctx.rotate((across ? Math.PI / 2 : 0) + (rnd() - 0.5) * 0.09);
        const span = across ? height : width, run = across ? width : height;
        const sp = S * (0.035 + rnd() * 0.029);
        const weight = S * (0.009 + rnd() * 0.008);
        for (let v = -span / 2 + sp / 2; v < span / 2; v += sp * (0.9 + rnd() * 0.2)) {
          const start = run * (-0.48 + rnd() * 0.06), end = run * (0.48 - rnd() * 0.06);
          ctx.globalAlpha = clamp01(st.fieldAlpha * opacity * (0.58 + rnd() * 0.65));
          ctx.lineWidth = weight * (0.8 + rnd() * 0.4);
          ctx.beginPath();
          ctx.moveTo(v, start);
          if (rnd() < 0.48) {
            const gap = run * (rnd() * 0.58 - 0.35);
            ctx.lineTo(v, gap);
            ctx.moveTo(v, gap + run * (0.04 + rnd() * 0.16));
          }
          ctx.lineTo(v + (rnd() - 0.5) * sp * 0.28, end);
          ctx.stroke();
        }
        ctx.restore();
      };
      const across = rnd() < 0.5;
      plot(0, 0, split, h, across, 1.1 + rnd() * 0.45);
      plot(split, 0, w - split, cut, !across, 0.65 + rnd() * 0.5);
      if (rnd() > 0.28) plot(split, cut, w - split, h - cut, across, 0.35 + rnd() * 0.5);
      ctx.restore();
    }
    ctx.restore();
  }

  // Marsh ink: rows of short horizontal water dashes (the bulk of the symbol) and a few reed tufts.
  // Clipped by the organic marsh outline and the pools computed in the terrain stage.
  /* ---------- field parcels ----------
     Freehand polygons (doc.parcels). Each gets a soft blurred tint and a ruled texture (lines, pale lines or
     cross-hatch) that fades out before the edge. Both are drawn on an off-screen layer, then a tileable
     "paper tooth" mask knocks holes in them so the ink breaks up like a dry brush on rough paper.
     Sizes use u = hexSize / 36, so the look scales with the hex grid. */
  MM.PARCEL_TINTS = ['yellow', 'light', 'green', 'deep'];   // index into style.parcelTints
  const PARCEL_TINT_ALPHA = [0.5, 0.45, 0.47, 0.5];
  let toothCache = null;
  function getTooth(k, u, seed) {
    const T = Math.max(32, Math.min(2048, Math.round(160 * u * k)));
    const key = T + ':' + seed;
    if (toothCache && toothCache.key === key) return toothCache.canvas;
    const rnd = MM.rng(seed * 31 + 7), px = T / 160; // pixels per tooth unit
    const grid = (n) => { const g = new Float32Array(n * n); for (let i = 0; i < g.length; i++) g[i] = rnd(); return g; };
    const sample = (g, n, x, y) => { // wrap-around bilinear value noise, so the tile repeats without seams
      const fx = (x / T) * n, fy = (y / T) * n, x0 = Math.floor(fx), y0 = Math.floor(fy);
      let tx = fx - x0, ty = fy - y0; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const a = x0 % n, b = (x0 + 1) % n, c = y0 % n, d = (y0 + 1) % n;
      const top = g[c * n + a] + (g[c * n + b] - g[c * n + a]) * tx, bot = g[d * n + a] + (g[d * n + b] - g[d * n + a]) * tx;
      return top + (bot - top) * ty;
    };
    const nc = 32, nf = 107, nw = 320, gc = grid(nc), gf = grid(nf), gw = grid(nw);
    const cv = document.createElement('canvas');
    cv.width = cv.height = T;
    const c = cv.getContext('2d', { willReadFrequently: true });
    const id = c.createImageData(T, T), d = id.data;
    for (let y = 0, i = 0; y < T; y++) for (let x = 0; x < T; x++, i += 4) {
      const v = (sample(gc, nc, x, y) * 0.45 + sample(gf, nf, x, y) * 0.55) * 255;
      d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
    }
    c.putImageData(id, 0, 0);
    // paper fibres: short curved strokes, drawn wrapped round the tile edges
    c.lineCap = 'round';
    for (let i = 0; i < 90; i++) {
      const x = rnd() * T, y = rnd() * T, a = rnd() * Math.PI, l = (3 + rnd() * 15) * px, bx = (rnd() - 0.5) * 3 * px, by = (rnd() - 0.5) * 3 * px;
      c.strokeStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.35)';
      c.lineWidth = Math.max(0.5, (0.4 + rnd() * 0.7) * px);
      for (const ox of [-T, 0, T]) for (const oy of [-T, 0, T]) {
        c.beginPath();
        c.moveTo(x + ox, y + oy);
        c.quadraticCurveTo(x + ox + Math.cos(a) * l / 2 + bx, y + oy + Math.sin(a) * l / 2 + by, x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l);
        c.stroke();
      }
    }
    const id2 = c.getImageData(0, 0, T, T), e = id2.data;
    for (let y = 0, i = 0; y < T; y++) for (let x = 0; x < T; x++, i += 4) {
      const w = gw[(Math.floor((y / T) * nw) % nw) * nw + (Math.floor((x / T) * nw) % nw)];
      const a = MM.smooth(0.38, 0.68, e[i] / 255 + (w - 0.5) * 0.45);
      e[i] = e[i + 1] = e[i + 2] = 0; e[i + 3] = a * 255;
    }
    c.putImageData(id2, 0, 0);
    toothCache = { key, canvas: cv };
    return cv;
  }
  const insetPoly = (pts, d) => {
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p[0]; cy += p[1]; }
    cx /= pts.length; cy /= pts.length;
    return pts.map((p) => { const vx = p[0] - cx, vy = p[1] - cy, l = Math.hypot(vx, vy) || 1, f = Math.max(0, 1 - d / l); return [cx + vx * f, cy + vy * f]; });
  };
  // parallel lines across the polygon's extent (masked to the shape afterwards)
  function parcelLines(c, pts, ang, sp, w, col, rnd, u) {
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p[0]; cy += p[1]; }
    cx /= pts.length; cy /= pts.length;
    const t = ang * RAD, co = Math.cos(t), si = Math.sin(t);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of pts) {
      const a = (p[0] - cx) * co + (p[1] - cy) * si, b = -(p[0] - cx) * si + (p[1] - cy) * co;
      u0 = Math.min(u0, a); u1 = Math.max(u1, a); v0 = Math.min(v0, b); v1 = Math.max(v1, b);
    }
    u0 -= 5 * u; u1 += 5 * u;
    c.strokeStyle = col;
    c.lineCap = 'butt';
    for (let v = v0 + sp * rnd(); v < v1; v += sp * (0.88 + rnd() * 0.24)) {
      c.globalAlpha = 0.6 + 0.4 * rnd();
      c.lineWidth = w * (0.85 + 0.3 * rnd());
      const dv = (rnd() - 0.5) * 0.6 * u;
      c.beginPath();
      c.moveTo(cx + u0 * co - v * si, cy + u0 * si + v * co);
      c.lineTo(cx + u1 * co - (v + dv) * si, cy + u1 * si + (v + dv) * co);
      c.stroke();
    }
    c.globalAlpha = 1;
  }
  let parcelLayer = null;
  function drawParcels(ctx, doc, k) {
    const list = doc.parcels;
    if (!list || !list.length) return;
    const st = doc.style, u = doc.hexSize / 36, CW = ctx.canvas.width, CH = ctx.canvas.height;
    const tooth = getTooth(k, u, doc.seed | 0), toothAmt = st.parcelTooth ?? 1;
    if (!parcelLayer) parcelLayer = document.createElement('canvas');
    const L = parcelLayer;
    for (const p of list) {
      if (!p.pts || p.pts.length < 3) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const q of p.pts) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
      const pad = 16 * u;
      const px0 = Math.max(0, Math.floor((x0 - pad) * k)), py0 = Math.max(0, Math.floor((y0 - pad) * k));
      const lw = Math.min(CW, Math.ceil((x1 + pad) * k)) - px0, lh = Math.min(CH, Math.ceil((y1 + pad) * k)) - py0;
      if (lw <= 0 || lh <= 0) continue;
      if (L.width < lw || L.height < lh) { L.width = Math.max(L.width, lw); L.height = Math.max(L.height, lh); }
      const lc = L.getContext('2d');
      const rnd = MM.rng(((p.seed | 0) * 7919 + 1) >>> 0);
      const begin = () => {
        lc.setTransform(1, 0, 0, 1, 0, 0);
        lc.globalCompositeOperation = 'source-over'; lc.globalAlpha = 1; lc.filter = 'none';
        lc.clearRect(0, 0, lw, lh);
        lc.setTransform(k, 0, 0, k, -px0, -py0);
      };
      const shape = (pts) => { polyPath(lc, pts); lc.closePath(); };
      const roughen = (amt) => { // paper tooth: knock holes where the paper is high
        if (toothAmt <= 0) return;
        lc.setTransform(1, 0, 0, 1, 0, 0);
        lc.globalCompositeOperation = 'destination-out';
        lc.globalAlpha = Math.min(1, amt * toothAmt);
        const pat = lc.createPattern(tooth, 'repeat');
        if (pat.setTransform) pat.setTransform(new DOMMatrix([1, 0, 0, 1, -px0, -py0]));
        lc.fillStyle = pat;
        lc.fillRect(0, 0, lw, lh);
        lc.globalAlpha = 1;
      };
      const put = (op, alpha) => {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = op;
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.drawImage(L, 0, 0, lw, lh, px0, py0, lw, lh);
        ctx.restore();
      };
      // soft watercolour tint
      const ti = MM.PARCEL_TINTS.indexOf(p.tint), tintAmt = st.parcelTint ?? 1;
      if (ti >= 0 && tintAmt > 0 && (p.tintStrength ?? 1) > 0) {
        begin();
        lc.filter = `blur(${(7 * u * k).toFixed(2)}px)`;
        lc.fillStyle = st.parcelTints[ti];
        shape(insetPoly(p.pts, 2 * u));
        lc.fill();
        lc.filter = 'none';
        roughen(0.45);
        put('multiply', PARCEL_TINT_ALPHA[ti] * tintAmt * (p.tintStrength ?? 1));
      }
      // ruled texture
      const tex = p.texture || 'none', str = p.strength ?? 0.5;
      if (tex === 'none' || str <= 0) continue;
      if (tex === 'orchard') { drawOrchard(ctx, doc, p, str, rnd); continue; }
      const th = p.thickness ?? 0.6, w = th * u, sp = (2.2 + th * 2.3) * u * (0.93 + rnd() * 0.14), pale = tex === 'pale';
      const col = pale ? st.parcelPale : st.parcelInk;
      begin();
      parcelLines(lc, p.pts, p.angle ?? 0, sp, w, col, rnd, u);
      if (tex === 'cross') parcelLines(lc, p.pts, (p.angle ?? 0) + 90, sp * 1.1, w, col, rnd, u);
      lc.globalCompositeOperation = 'destination-in';
      lc.filter = `blur(${(5 * u * k).toFixed(2)}px)`;
      lc.fillStyle = '#000';
      shape(insetPoly(p.pts, 7 * u));
      lc.fill();
      lc.filter = 'none';
      roughen(0.9);
      put(pale ? 'source-over' : 'multiply', (str * (pale ? 0.85 : 0.75)) / (1 + th * 0.1));
    }
  }
  // Orchard: the wood dots (same size range, the same two greens) set out in straight rows along the field's angle,
  // kept a little inside its edge. Thickness sets the tree size (and with it the row spacing); strength the opacity.
  function drawOrchard(ctx, doc, p, str, rnd) {
    const st = doc.style, S = doc.hexSize, th = p.thickness ?? 0.6;
    const r0 = st.forestDotSize * S * (0.55 + th * 0.5), sp = Math.max(r0 * 3.4, S * 0.03);
    const inner = insetPoly(p.pts, r0 * 1.6 + S * 0.02);
    if (inner.length < 3) return;
    const inside = (x, y) => {
      let c = false;
      for (let i = 0, j = inner.length - 1; i < inner.length; j = i++) {
        const [xi, yi] = inner[i], [xj, yj] = inner[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    let cx = 0, cy = 0, R = 0;
    for (const q of p.pts) { cx += q[0]; cy += q[1]; }
    cx /= p.pts.length; cy /= p.pts.length;
    for (const q of p.pts) R = Math.max(R, Math.hypot(q[0] - cx, q[1] - cy));
    const a = ((p.angle ?? 0) * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a), n = Math.ceil(R / sp) + 1;
    const c0 = hexToRgb(st.forestColors[0]), c1 = hexToRgb(st.forestColors[1]);
    ctx.save();
    ctx.globalAlpha = Math.min(0.95, 0.35 + str * 1.1);
    for (let v = -n; v <= n; v++)
      for (let u = -n; u <= n; u++) {
        const x = cx + u * sp * co - v * sp * si + (rnd() - 0.5) * sp * 0.08, y = cy + u * sp * si + v * sp * co + (rnd() - 0.5) * sp * 0.08;
        const tone = rnd(), r = r0 * (0.85 + rnd() * 0.3), gap = rnd();
        if (gap < 0.05 || !inside(x, y)) continue;
        ctx.fillStyle = `rgb(${c0.map((c, i) => Math.round((c + (c1[i] - c) * tone * 0.8) * 255)).join(',')})`;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      }
    ctx.restore();
  }

  function drawMarsh(ctx, doc, m) {
    if (!m) return;
    const st = doc.style, S = doc.hexSize, k = m.k;
    const at = (a, x, y) => a[Math.min(m.H - 1, Math.max(0, Math.round(y * k))) * m.W + Math.min(m.W - 1, Math.max(0, Math.round(x * k)))];
    const dist = (x, y) => at(m.D, x, y) / k;
    // pools are a distance field (px, > 0 = water): keep the dashes a little clear of the water's edge
    const poolD = (x, y) => (m.pool ? at(m.pool, x, y) / k : -Infinity);
    const wet = (x, y) => poolD(x, y) > -(4 + 3 / k + S * 0.04);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const key in doc.hexes) {
      if (doc.hexes[key].t !== 'marsh') continue;
      const [q, r] = MM.Hex.parse(key), [cx, cy] = MM.Hex.center(q, r, doc);
      x0 = Math.min(x0, cx - S * 1.8); x1 = Math.max(x1, cx + S * 1.8); y0 = Math.min(y0, cy - S * 1.8); y1 = Math.max(y1, cy + S * 1.8);
    }
    if (x0 > x1) return;
    const rnd = MM.rng((doc.seed | 0) * 17 + 9137), veg = marshVegParams(st);
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.lineCap = 'round';
    ctx.strokeStyle = st.marshColor;
    // loose rows of few, bold dashes, at about the weight of the wood dots. Rows sit twice the slider's spacing
    // apart, wander a little, and each dash is a slightly bowed pen stroke of uneven length and weight.
    // Buckets: 3 strengths x 2 weights, one stroke() each.
    const sp = Math.max(0.02, veg.spacing) * S * 2, buckets = [[], [], [], [], [], []];
    for (let y = y0 + rnd() * sp; y < y1; y += sp * (0.85 + rnd() * 0.3)) {
      let x = x0 + rnd() * S * 0.3;
      const drift = (rnd() - 0.5) * sp * 0.3; // the whole row runs a touch off level
      while (x < x1) {
        const len = S * (0.13 + rnd() * 0.18), gap = S * (0.07 + rnd() * 0.14);
        const ya = y + drift * ((x - x0) / (x1 - x0 || 1)) + (rnd() - 0.5) * sp * 0.3, yb = ya + (rnd() - 0.5) * S * 0.025;
        const dm = Math.min(dist(x, ya), dist(x + len, yb), dist(x + len / 2, (ya + yb) / 2));
        if (dm > S * 0.04 && rnd() < smooth(S * 0.04, S * 0.3, dm) && !wet(x, ya) && !wet(x + len, yb) && !wet(x + len / 2, (ya + yb) / 2))
          buckets[Math.floor(rnd() * 3) * 2 + (rnd() < 0.5 ? 0 : 1)].push(x, ya, x + len, yb, (rnd() - 0.5) * S * 0.035);
        x += len + gap;
      }
    }
    buckets.forEach((b, j) => {
      ctx.globalAlpha = Math.min(1, veg.alpha * (0.7 + (j >> 1) * 0.18));
      ctx.lineWidth = S * (j & 1 ? 0.03 : 0.024);
      ctx.beginPath();
      for (let i = 0; i < b.length; i += 5) {
        ctx.moveTo(b[i], b[i + 1]);
        ctx.quadraticCurveTo((b[i] + b[i + 2]) / 2, (b[i + 1] + b[i + 3]) / 2 + b[i + 4], b[i + 2], b[i + 3]);
      }
      ctx.stroke();
    });
    // reed tufts: sparse, drawn more often beside pools
    if (veg.tufts > 0) {
      ctx.strokeStyle = st.marshReed;
      ctx.lineWidth = S * 0.011;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      const tries = Math.round(((x1 - x0) * (y1 - y0)) / (S * S) * 14 * veg.tufts);
      for (let t = 0; t < tries; t++) {
        const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0);
        if (dist(x, y) < S * 0.1 || wet(x, y)) continue;
        const nearPool = poolD(x, y) > -S * 0.25;
        if (!nearPool && rnd() > 0.35) continue;
        const s = S * (0.05 + rnd() * 0.035);
        for (let j = -2; j <= 2; j++) {
          const a = -Math.PI / 2 + j * 0.32 + (rnd() - 0.5) * 0.15, L = s * (1 - Math.abs(j) * 0.18), bx = x + j * s * 0.08;
          ctx.moveTo(bx, y); ctx.lineTo(bx + Math.cos(a) * L, y + Math.sin(a) * L);
        }
        ctx.moveTo(x - s * 0.55, y + s * 0.04); ctx.lineTo(x + s * 0.55, y + s * 0.04);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Flow streaks: short light dashes along the current, keeping a gap from every bank and island and growing with
  // the room they have (narrow rivers get none). River lines get them along their own width. Big rivers get them all
  // over: along the path they were drawn from (or a river line through them), else along the nearest bank.
  // Lakes get none, except around a river line that runs through one.
  function drawStreaks(ctx, doc, dense, wf) {
    const st = doc.style, S = doc.hexSize, amt = st.waterStreaks ?? 0;
    const bigs = (doc.bigRivers || []).filter((b) => b.pts.length >= 3);
    if (!wf || amt <= 0 || (!dense.rivers.length && !bigs.length)) return;
    const { D, W, H, k } = wf;
    const at = (x, y) => { const X = Math.round(x * k), Y = Math.round(y * k); return X < 0 || Y < 0 || X >= W || Y >= H ? -1e9 : D[Y * W + X] / k; };
    const gap = S * 0.08, seaAt = doc.sea ? doc.sea.test : null; // the sea has no current: no streaks on it
    const inside = (P, x, y) => {
      let o = false;
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const a = P[i], b = P[j];
        if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) o = !o;
      }
      return o;
    };
    const water = bigs.filter((b) => !b.island).map((b) => {
      const p = MM.closedSmooth(b.pts, S * 0.05), xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
      // main axis of the outline: the fallback direction where the banks give none
      let mx = 0, my = 0, sxx = 0, syy = 0, sxy = 0;
      for (const q of p) { mx += q[0]; my += q[1]; }
      mx /= p.length; my /= p.length;
      let area = 0;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        const dx = p[i][0] - mx, dy = p[i][1] - my;
        sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
        area += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]);
      }
      return { b, p, area: Math.abs(area / 2), axis: 0.5 * Math.atan2(2 * sxy, sxx - syy), flow: b.flow && b.flow.length >= 2 ? MM.smoothPath(b.flow, S * 0.1) : null,
        x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    });
    const islands = bigs.filter((b) => b.island).map((b) => MM.closedSmooth(b.pts, S * 0.1));
    const inBig = (x, y) => water.some((w) => x >= w.x0 && x <= w.x1 && y >= w.y0 && y <= w.y1 && inside(w.p, x, y));
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = S * 0.011;
    ctx.strokeStyle = st.waterStreak || '#eef6f2';
    const dash = (x, y, ang, rnd) => {
      const room = at(x, y) - gap;
      if (room <= 0) return;
      const len = Math.min(S * 0.46, room * 2.6) * (0.55 + rnd() * 0.55);
      if (len < S * 0.06) return;
      const ca = Math.cos(ang), sa = Math.sin(ang), x2 = x + ca * len, y2 = y + sa * len;
      if (at(x2, y2) < gap || at((x + x2) / 2, (y + y2) / 2) < gap) return;
      if (seaAt && (seaAt(x, y) || seaAt(x2, y2))) return;
      const bend = (rnd() - 0.5) * S * 0.02;
      ctx.globalAlpha = (0.36 + rnd() * 0.42) * Math.min(1, amt * 1.8);
      ctx.lineWidth = S * (0.008 + rnd() * 0.012);
      ctx.setLineDash(len > S * 0.14 && rnd() < 0.72 ? [len * (0.28 + rnd() * 0.31), len * 0.14, len, len] : []);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo((x + x2) / 2 - sa * bend, (y + y2) / 2 + ca * bend, x2, y2);
      ctx.stroke();
    };
    for (const rv of dense.rivers) {
      if (rv.ref.canal) continue;
      const pts = rv.pts, ws = rv.widths, n = pts.length;
      if (n < 3) continue;
      const cum = MM.cumLen(pts), tot = cum[n - 1];
      const rnd = MM.rng(MM.hashStr(rv.ref.id || 'r') + 7);
      const tries = Math.round((tot / S) * 38 * amt);
      for (let t = 0; t < tries; t++) {
        const idx = Math.floor(rnd() * (n - 1)), a = pts[idx], b = pts[idx + 1];
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), nx = -Math.sin(ang), ny = Math.cos(ang);
        // in a big river the big river's own streaks cover it; in a lake, streak round the line
        const wide = at(a[0], a[1]) > ws[idx] * 0.75 + S * 0.1;
        if (wide && inBig(a[0], a[1])) continue;
        const u = (rnd() * 2 - 1) * (wide ? S * 2.6 : ws[idx] / 2);
        dash(a[0] + nx * u, a[1] + ny * u, ang, rnd);
      }
    }
    for (const w of water) {
      const rnd = MM.rng(MM.hashStr(w.b.id || 'b') + 11);
      const tries = Math.round((w.area / (S * S)) * 45 * amt);
      const guides = [...(w.flow ? [w.flow] : []), ...dense.rivers.map((rv) => rv.pts)];
      const banks = [w.p, ...islands].map((q) => [...q, q[0]]);
      for (let t = 0; t < tries; t++) {
        const x = w.x0 + rnd() * (w.x1 - w.x0), y = w.y0 + rnd() * (w.y1 - w.y0);
        if (at(x, y) <= gap || !inside(w.p, x, y)) continue;
        let ang = null, bd = w.flow ? Infinity : S * 3;
        for (const g of guides) { const nr = MM.nearestOnPath(g, x, y); if (nr && nr.d < bd) { bd = nr.d; ang = nr.ang; } }
        if (ang == null) {
          // along the nearest bank (the outline or an island's)
          bd = Infinity;
          for (const g of banks) { const nr = MM.nearestOnPath(g, x, y); if (nr && nr.d < bd) { bd = nr.d; ang = nr.ang; } }
          if (ang == null) ang = w.axis;
        }
        dash(x, y, ang, rnd);
      }
    }
    ctx.restore();
  }

  // A big river from a drawn centre path: an outline `width` hexes wide with a corner about every 1.4 hexes
  // along each bank, ready to drag into shape. The path is kept as the main current for the flow streaks.
  MM.bigRiverFromPath = function (path, width, S) {
    const sm = MM.smoothPath(path, S * 0.05), cum = MM.cumLen(sm), L = cum[cum.length - 1];
    const n = Math.max(2, Math.round(L / (S * 1.4))), half = (width * Math.sqrt(3) * S) / 2, left = [], right = [];
    for (let i = 0; i <= n; i++) {
      const d = (L * i) / n, a = MM.walkPath(sm, cum, 0, 0, Math.max(0, d - S * 0.3)), b = MM.walkPath(sm, cum, 0, 0, Math.min(L, d + S * 0.3));
      const c = MM.walkPath(sm, cum, 0, 0, d), ang = Math.atan2(b.y - a.y, b.x - a.x), nx = -Math.sin(ang), ny = Math.cos(ang);
      left.push([c.x + nx * half, c.y + ny * half]);
      right.push([c.x - nx * half, c.y - ny * half]);
    }
    return { pts: [...left, ...right.reverse()], flow: path.map((p) => [p[0], p[1]]) };
  };

  // Road verges: field rows, parcels and marsh ink stop short of roads. The strip along each road is
  // put back from the terrain pixels, which already keep woods and marsh clear of it.
  // keep: cache the result for this size (k): the blurred road bands while the roads and the verge style stay the
  // same, the terrain cut out of them while the terrain (base.ver) does too. Without keep (an export) nothing is kept.
  const vergeCache = new Map(); // k -> { key, mask, layer, base, ver }
  function freeVerges(e) { free(e.mask); if (e.layer) free(e.layer); }
  function drawVerges(ctx, doc, dense, base, k, W, H, keep = false) {
    const st = doc.style, S = doc.hexSize, clr = (st.roadClearance ?? 0.06) * S;
    if (!dense.roads.length || clr <= 0) return;
    const hasInk = (doc.parcels && doc.parcels.length) || Object.values(doc.hexes).some((h) => h.t === 'field' || h.t === 'marsh');
    if (!hasInk) return;
    let e = null, key = null;
    if (keep) {
      // the bands' geometry: every dense point and width, hashed (a campaign map has hundreds of roads)
      let hs = 2166136261;
      const mix = (v) => { hs = Math.imul(hs ^ ((v * 1024) | 0), 16777619); };
      for (const rd of dense.roads) { mix(rd.ref.w ?? 1); mix(rd.pts.length); for (const p of rd.pts) { mix(p[0]); mix(p[1]); } }
      key = [W, H, k, S, st.roadWidth, clr, hs >>> 0].join(':');
      e = vergeCache.get(k);
      if (e && e.key !== key) { freeVerges(e); vergeCache.delete(k); e = null; }
    }
    if (!e) {
      // the roads' bands, sharp, then blurred once as a whole: a blur filter on every road's stroke cost a full-canvas
      // blur pass per road (15 s for the 400 roads of a campaign map at 200 dpi)
      const sharp = document.createElement('canvas');
      sharp.width = W; sharp.height = H;
      const sg = sharp.getContext('2d');
      sg.setTransform(k, 0, 0, k, 0, 0);
      sg.lineCap = sg.lineJoin = 'round';
      sg.strokeStyle = '#000';
      for (const rd of dense.roads) {
        sg.lineWidth = st.roadWidth * S * (rd.ref.w ?? 1) + clr * 1.5;
        polyPath(sg, rd.pts);
        sg.stroke();
      }
      const mask = document.createElement('canvas');
      mask.width = W; mask.height = H;
      const mg = mask.getContext('2d');
      mg.filter = `blur(${Math.max(0.5, clr * 0.3 * k).toFixed(2)}px)`;
      mg.drawImage(sharp, 0, 0);
      free(sharp);
      e = { key, mask, layer: null, base: null, ver: -1 };
      if (keep) {
        vergeCache.set(k, e);
        while (vergeCache.size > 2) { const old = vergeCache.keys().next().value; freeVerges(vergeCache.get(old)); vergeCache.delete(old); }
      }
    }
    if (!e.layer || e.base !== base || e.ver !== base.ver) {
      if (!e.layer) { e.layer = document.createElement('canvas'); e.layer.width = W; e.layer.height = H; }
      const g = e.layer.getContext('2d');
      g.globalCompositeOperation = 'copy';
      g.drawImage(e.mask, 0, 0);
      g.globalCompositeOperation = 'source-in';
      g.drawImage(base, 0, 0);
      g.globalCompositeOperation = 'source-over';
      e.base = base; e.ver = base.ver;
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(e.layer, 0, 0);
    ctx.restore();
    if (!keep) freeVerges(e);
  }

  function drawRoads(ctx, doc, dense, k, W, H) {
    const st = doc.style, S = doc.hexSize;
    if (!dense.roads.length) return;
    const layer = document.createElement('canvas');
    layer.width = W; layer.height = H;
    const g = layer.getContext('2d');
    // per road class: under-edge strength and blur, ink strength, ink blur. Tracks first so roads sit on top.
    const GROUPS = [['track', 0.13, 1.2, 0.76, 0.75], ['road', 0.22, 1.15, 1, 0.45], ['main', 0.28, 1.35, 1, 0.4]];
    for (const [cls, edgeA, edgeB, inkA, inkB] of GROUPS) {
      const list = dense.roads.filter((rd) => (rd.ref.cls || 'road') === cls);
      if (!list.length) continue;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      g.setTransform(k, 0, 0, k, 0, 0);
      g.strokeStyle = st.roadColor;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const rd of list) {
        g.lineWidth = st.roadWidth * S * (rd.ref.w ?? 1);
        polyPath(g, rd.pts);
        g.stroke();
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      // faint darker under-edge so pale roads read on pale paper
      ctx.globalAlpha = edgeA;
      ctx.globalCompositeOperation = 'multiply';
      ctx.filter = `brightness(45%) blur(${Math.max(0.6, edgeB * k)}px)`;
      ctx.drawImage(layer, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      // ink blur is tuned at 200 dpi and kept the same on the map at every scale
      const ib = (inkB * k) / REF_K;
      ctx.filter = ib >= 0.25 ? `blur(${ib.toFixed(2)}px)` : 'none';
      ctx.globalAlpha = st.roadAlpha * inkA;
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
    }
    const rails = dense.roads.filter((rd) => rd.ref.cls === 'railroad');
    if (rails.length) {
      const MS = MM.Kinds.markScale(doc);
      // subtle pale ballast bed under the dark iron line so tracks stay legible over dark woods and hills
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      g.setTransform(k, 0, 0, k, 0, 0);
      g.strokeStyle = st.roadColor;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const rd of rails) {
        g.lineWidth = st.roadWidth * S * (rd.ref.w ?? 1) * 1.15;
        polyPath(g, rd.pts);
        g.stroke();
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const bb = (0.7 * k) / REF_K;
      ctx.filter = bb >= 0.25 ? `blur(${bb.toFixed(2)}px)` : 'none';
      ctx.globalAlpha = st.roadAlpha * 0.55;
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
      // dark iron-charcoal track line with perpendicular cross-ties
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      g.setTransform(k, 0, 0, k, 0, 0);
      g.strokeStyle = st.railColor || '#2c2824';
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const rd of rails) {
        const rw = st.roadWidth * S * (rd.ref.w ?? 1);
        g.lineWidth = Math.max(rw * 0.34, MS * 0.02);
        polyPath(g, rd.pts);
        g.stroke();
      }
      g.lineCap = 'butt';
      for (const rd of rails) {
        const rw = st.roadWidth * S * (rd.ref.w ?? 1);
        const tieHalf = Math.max(rw * 0.62, MS * 0.045);
        const tieStep = Math.max(rw * 1.15, MS * 0.085);
        g.lineWidth = Math.max(rw * 0.22, MS * 0.014);
        g.beginPath();
        MM.walkAlong(rd.pts, tieStep, (x, y, nx, ny) => {
          g.moveTo(x - nx * tieHalf, y - ny * tieHalf);
          g.lineTo(x + nx * tieHalf, y + ny * tieHalf);
        });
        g.stroke();
      }
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const ib = (0.35 * k) / REF_K;
      ctx.filter = ib >= 0.25 ? `blur(${ib.toFixed(2)}px)` : 'none';
      ctx.globalAlpha = Math.min(1, (st.roadAlpha ?? 0.88) * 1.05);
      ctx.drawImage(layer, 0, 0);
      ctx.restore();
    }
    free(layer);
  }

  // Canals: crisp mitered embankments over the water field so engineered channels read distinctly from natural rivers.
  function drawCanals(ctx, doc, dense) {
    const canals = dense.rivers.filter((rv) => rv.ref.canal && rv.pts.length >= 2);
    if (!canals.length) return;
    const st = doc.style, S = MM.Kinds.markScale(doc);
    const runs = [];
    for (const rv of canals) {
      for (let i = 0; i + 1 < rv.pts.length;) {
        const w = (rv.widths[i] + rv.widths[i + 1]) / 2;
        const p = new Path2D();
        p.moveTo(rv.pts[i][0], rv.pts[i][1]);
        do { p.lineTo(rv.pts[++i][0], rv.pts[i][1]); } while (i + 1 < rv.pts.length && rv.widths[i] === w && rv.widths[i + 1] === w);
        if (w > 0) runs.push({ p, w });
      }
    }
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 2;
    ctx.strokeStyle = st.waterEdge;
    ctx.globalAlpha = 0.85;
    for (const { p, w } of runs) {
      ctx.lineWidth = w + Math.max(S * 0.022, Math.min(S * 0.04, w * 0.35));
      ctx.stroke(p);
    }
    ctx.strokeStyle = st.waterColor;
    ctx.globalAlpha = 0.96;
    for (const { p, w } of runs) {
      ctx.lineWidth = w;
      ctx.stroke(p);
    }
    ctx.restore();
  }

  // bridge styles: stone (pale deck, dark side lines), plank (plain dark-brown block), pontoon (red-brown deck on boats); fords are a pale dashed band; railroad bridges are dark iron girder spans with cross-ties
  function drawBridges(ctx, doc, dense) {
    // S: the hex radius the bridge's own marks are sized by (the reference hex on a campaign map); the deck's
    // thickness follows the road width, which is already converted
    const st = doc.style, S = MM.Kinds.markScale(doc), style = st.bridgeStyle || 'stone';
    for (const b of MM.bridges(doc, dense)) {
      const L = b.w + S * 0.14, T = st.roadWidth * doc.hexSize * 1.8 * Math.max(0.8, b.rw ?? 1);
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.ang);
      if (b.kind === 'ford') {
        const F = b.w + S * 0.06;
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = st.roadColor;
        ctx.fillRect(-F / 2, -T * 0.6, F, T * 1.2);
        ctx.globalAlpha = 0.7;
        ctx.strokeStyle = st.waterEdge;
        ctx.lineWidth = S * 0.012;
        ctx.setLineDash([S * 0.04, S * 0.04]);
        ctx.beginPath();
        ctx.moveTo(-F / 2, -T * 0.6); ctx.lineTo(F / 2, -T * 0.6);
        ctx.moveTo(-F / 2, T * 0.6); ctx.lineTo(F / 2, T * 0.6);
        ctx.stroke();
      } else if (b.kind === 'railroad') {
        const W = L + S * 0.04, H = Math.max(T * 1.05, S * 0.14), wing = S * 0.06;
        ctx.fillStyle = '#4a4a46';
        ctx.globalAlpha = 0.96;
        ctx.fillRect(-W / 2, -H / 2, W, H);
        // cross-ties along the span
        const step = Math.max(S * 0.045, H * 0.36);
        ctx.strokeStyle = '#d7d1c3';
        ctx.lineWidth = Math.max(S * 0.011, 1);
        ctx.beginPath();
        for (let x = -W / 2 + step * 0.6; x <= W / 2 - step * 0.5; x += step) {
          ctx.moveTo(x, -H * 0.36); ctx.lineTo(x, H * 0.36);
        }
        ctx.stroke();
        // outer steel girders with flared abutments
        ctx.strokeStyle = '#201e1c';
        ctx.lineWidth = S * 0.022;
        ctx.beginPath();
        for (const sd of [-1, 1]) {
          ctx.moveTo(-W / 2 - wing, sd * (H / 2 + wing * 0.7));
          ctx.lineTo(-W / 2, sd * (H / 2));
          ctx.lineTo(W / 2, sd * (H / 2));
          ctx.lineTo(W / 2 + wing, sd * (H / 2 + wing * 0.7));
        }
        ctx.stroke();
      } else if (style === 'plank') {
        ctx.globalAlpha = 0.92;
        ctx.fillStyle = '#6b4a32';
        ctx.fillRect(-L / 2, -T * 0.4, L, T * 0.8);
        ctx.globalAlpha = 0.35;
        ctx.strokeStyle = '#3e2a1c';
        ctx.lineWidth = S * 0.01;
        ctx.strokeRect(-L / 2, -T * 0.4, L, T * 0.8);
      } else if (style === 'pontoon') {
        const n = Math.max(3, Math.round(L / (S * 0.13)));
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = '#6d3528';
        for (let i = 0; i < n; i++) {
          ctx.beginPath();
          ctx.ellipse(-L / 2 + ((i + 0.5) * L) / n, 0, (L / n) * 0.28, T * 0.75, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#a8604c';
        ctx.fillRect(-L / 2, -T * 0.22, L, T * 0.44);
      } else {
        ctx.fillStyle = st.bridgeColor;
        ctx.globalAlpha = 0.95;
        ctx.fillRect(-L / 2, -T / 2, L, T);
        ctx.strokeStyle = st.bridgeEdge;
        ctx.lineWidth = S * 0.014;
        ctx.beginPath();
        ctx.moveTo(-L / 2, -T / 2); ctx.lineTo(L / 2, -T / 2);
        ctx.moveTo(-L / 2, T / 2); ctx.lineTo(L / 2, T / 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  /* Unified settlement tiers: Village, Town, City. Every style reads the same tier, count, layout and walls. */
  MM.SETTLEMENT_TIERS = {
    village: { label: 'Village', layout: 'roads', count: 6, spread: 1.0 },
    town:    { label: 'Town',    layout: 'roads', count: 24, spread: 1.1 },
    city:    { label: 'City',    layout: 'fill',  count: 65, spread: 1.35 },
  };
  MM.settlementTier = function (town) {
    if (town && town.tier && MM.SETTLEMENT_TIERS[town.tier]) return town.tier;
    if (town && town.opSymbol && MM.SETTLEMENT_TIERS[town.opSymbol]) return town.opSymbol;
    const count = town?.count ?? 6;
    return count >= 33 ? 'city' : count >= 10 ? 'town' : 'village';
  };
  MM.migrateTown = function (town) {
    if (!town) return town;
    town.tier = MM.settlementTier(town);
    if (!town.walls) town.walls = town.walled ? 'wall' : 'none';
    delete town.walled;
    if (town.tier === 'city' && town.opCityCount != null) town.count = town.opCityCount;
    else if (town.tier === 'town' && town.opTownCount != null) town.count = town.opTownCount;
    delete town.opSymbol;
    delete town.opTownCount;
    delete town.opCityCount;
    return town;
  };

  function settlementColor(town, st) {
    return MM.settlementTier(town) === 'city' ? st.townDark : st.townRed;
  }
  function townColor(town, st) {
    if (town.color === 'dark') return st.townDark;
    if (town.color && town.color[0] === '#') return town.color;
    return st.townRed;
  }

  /* ---------- hand-drawn earthworks: entrenchments, forts, bastioned village walls ---------- */
  // pts: dense polyline. Open lines face the side given by o.flip; closed outlines face outward.
  // A layered watercolour earth band with soft darker wet edges, loose ditch ticks on the front side and a
  // gently wobbling parapet of varying weight. Roads cut a gap; on closed outlines a small bridge spans the ditch.
  // o: {seed, flip, ws, mid, band, inner, bridges}
  function handWork(ctx, doc, dense, pts, closed, o) {
    const st = doc.style, S = doc.hexSize, ws = o.ws ?? (st.worksWidth ?? 1), wd = worksDetailParams(st), wob = wd.wobble;
    let n = pts.length;
    if (closed && n > 2 && Math.hypot(pts[0][0] - pts[n - 1][0], pts[0][1] - pts[n - 1][1]) < 1e-6) { pts = pts.slice(0, -1); n--; }
    if (n < 2) return;
    const rnd = MM.rng(o.seed), P = new MM.Perlin(o.seed);
    const at = (i) => (closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));
    const cum = [0];
    for (let i = 1; i <= (closed ? n : n - 1); i++) cum.push(cum[i - 1] + Math.hypot(pts[at(i)][0] - pts[i - 1][0], pts[at(i)][1] - pts[i - 1][1]));
    const total = cum[cum.length - 1] || 1;
    const cu = (i) => (closed ? cum[at(i)] + Math.floor(i / n) * total : cum[i]);
    // 1-D noise along the line, seamless around closed outlines
    const noise = closed
      ? (s, scale, ch) => { const a = (s / total) * Math.PI * 2, r = total / (Math.PI * 2 * scale); return P.noise(Math.cos(a) * r + ch * 13.7, Math.sin(a) * r + ch * 5.3); }
      : (s, scale, ch) => P.noise(s / scale, ch);
    const nx = [], ny = [];
    for (let i = 0; i < n; i++) {
      const a = pts[at(i - 1)], b = pts[at(i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      nx.push(-(b[1] - a[1]) / L); ny.push((b[0] - a[0]) / L);
    }
    let side = o.flip ? -1 : 1;
    if (closed) {
      let cx = 0, cy = 0, v = 0;
      for (const p of pts) { cx += p[0]; cy += p[1]; }
      cx /= n; cy /= n;
      for (let i = 0; i < n; i++) v += nx[i] * (pts[i][0] - cx) + ny[i] * (pts[i][1] - cy);
      side = v >= 0 ? 1 : -1;
    }
    for (let i = 0; i < n; i++) { nx[i] *= side; ny[i] *= side; }
    // continuous runs between road gaps (closed outlines wrap round)
    const roadGap = (st.roadWidth * S) / 2 + S * 0.05 * ws;
    const open = pts.map((p) => dense.roads.every((rd) => MM.nearestOnPath(rd.pts, p[0], p[1]).d > roadGap));
    const runs = [];
    if (closed && open.every(Boolean)) runs.push([...Array(n + 1).keys()]);
    else {
      const s0 = closed ? open.indexOf(false) : -1;
      for (let k = 1, cur = null; k <= n; k++) {
        const i = s0 + k;
        if (open[at(i)]) { if (!cur) runs.push((cur = [])); cur.push(i); } else cur = null;
      }
    }
    // the hand: a slow drift plus a little tremor, along the normal
    const amp = S * 0.016 * ws * wob;
    const drift = (i) => noise(cu(i), S * 0.25, 0.5) * amp + noise(cu(i), S * 0.07, 7.5) * amp * 0.35;
    const off = (i, d) => { const j = at(i), w = drift(i) + d; return [pts[j][0] + nx[j] * w, pts[j][1] + ny[j] * w]; };
    const line = (run, dfn) => { ctx.beginPath(); run.forEach((i, j) => { const p = off(i, dfn(i)); j ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }); };
    const band = (o.band ?? 0.11) * S * ws, mid = (o.mid ?? 0.03) * S * ws;
    const bandW = (i) => band * (1 + noise(cu(i), S * 0.16, 3.5) * 0.6);
    const ec = MM.hexToRgb(st.worksEarth).map((c) => Math.round(c * 255 * 0.62));
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // watercolour earth: a few translucent, uneven layers, then faint darker wet edges
    ctx.globalCompositeOperation = 'multiply';
    ctx.strokeStyle = st.worksEarth;
    ctx.globalAlpha = wd.earthAlpha * 0.26;
    for (let pass = 0; pass < 5; pass++) {
      ctx.lineWidth = band * (0.75 + pass * 0.2);
      for (const run of runs) if (run.length > 1) { line(run, (i) => mid + noise(cu(i), S * 0.14, 11.5 + pass * 3) * S * 0.03 * ws); ctx.stroke(); }
    }
    ctx.strokeStyle = `rgb(${ec[0]},${ec[1]},${ec[2]})`;
    ctx.globalAlpha = wd.earthAlpha * 0.5;
    ctx.lineWidth = S * 0.01 * ws;
    for (const sgn of [-1, 1]) for (const run of runs) if (run.length > 1) { line(run, (i) => mid + (sgn * bandW(i)) / 2); ctx.stroke(); }
    // loose ditch ticks: uneven spacing, length, angle and ink
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = st.worksColor;
    const t0 = S * 0.03 * ws, tl = (band / (0.11 * S * ws)) * ws;
    let tick = 0;
    for (const run of runs) {
      if (run.length < 2) continue;
      let acc = S * 0.02 * ws;
      for (let j = 1; j < run.length; j++) {
        const a = run[j - 1], b = run[j], seg = cu(b) - cu(a);
        while (acc <= seg) {
          const u = acc / seg, base = off(a, t0), end = off(b, t0), ia = at(a), ib = at(b);
          const x = base[0] + (end[0] - base[0]) * u, y = base[1] + (end[1] - base[1]) * u;
          const mx = nx[ia] + (nx[ib] - nx[ia]) * u, my = ny[ia] + (ny[ib] - ny[ia]) * u;
          const ml = Math.hypot(mx, my) || 1, ang = (rnd() - 0.5) * 0.5 * Math.min(1.5, wob + 0.3);
          const ca = Math.cos(ang), sa = Math.sin(ang), dx = (mx * ca - my * sa) / ml, dy = (mx * sa + my * ca) / ml;
          const len = S * tl * (tick++ & 1 ? 0.55 : 1) * (0.055 + rnd() * 0.055), bend = (rnd() - 0.5) * S * 0.025 * ws * wob;
          ctx.globalAlpha = wd.ticks * (0.45 + rnd() * 0.45);
          ctx.lineWidth = S * ws * (0.008 + rnd() * 0.007);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.quadraticCurveTo(x + dx * len * 0.5 - dy * bend, y + dy * len * 0.5 + dx * bend, x + dx * len, y + dy * len);
          ctx.stroke();
          acc += S * ws * (0.027 + rnd() * 0.03);
        }
        acc -= seg;
      }
    }
    // parapet crest: one pass of ink whose weight follows the pen pressure; a faint inner edge on closed works
    ctx.globalAlpha = 0.85;
    for (const run of runs)
      for (let j = 1; j < run.length; j++) {
        const a = off(run[j - 1], 0), b = off(run[j], 0);
        ctx.lineWidth = S * ws * (0.026 + noise(cu(run[j]), S * 0.1, 19.5) * 0.02);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      }
    if (o.inner) {
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = S * 0.008 * ws;
      for (const run of runs) if (run.length > 1) { line(run, () => -S * 0.055 * ws); ctx.stroke(); }
    }
    ctx.restore();
    // gates: a small bridge over the ditch where a road crosses a closed work
    if (o.bridges) {
      const L = mid + band * 0.9 + S * 0.08 * ws, T = st.roadWidth * S * 1.8;
      for (const rd of dense.roads)
        for (let j = 0; j < rd.pts.length - 1; j++)
          for (let i = 0; i < n; i++) {
            const p = MM.segIntersect(rd.pts[j], rd.pts[j + 1], pts[i], pts[at(i + 1)]);
            if (!p) continue;
            const ang = Math.atan2(rd.pts[j + 1][1] - rd.pts[j][1], rd.pts[j + 1][0] - rd.pts[j][0]);
            const dir = Math.sign(Math.cos(ang) * nx[i] + Math.sin(ang) * ny[i]) || 1, cx = p.x + Math.cos(ang) * dir * (L / 2 - S * 0.02 * ws), cy = p.y + Math.sin(ang) * dir * (L / 2 - S * 0.02 * ws);
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(ang);
            ctx.fillStyle = st.bridgeColor;
            ctx.globalAlpha = 0.95;
            ctx.fillRect(-L / 2, -T / 2, L, T);
            ctx.strokeStyle = st.bridgeEdge;
            ctx.lineWidth = S * 0.014;
            ctx.beginPath();
            ctx.moveTo(-L / 2, -T / 2); ctx.lineTo(L / 2, -T / 2);
            ctx.moveTo(-L / 2, T / 2); ctx.lineTo(L / 2, T / 2);
            ctx.stroke();
            ctx.restore();
          }
    }
  }

  function drawWorks(ctx, doc, dense) {
    for (const wk of dense.works) handWork(ctx, doc, dense, wk.pts, false, { seed: MM.hashStr(wk.ref.id || 'w') + (doc.seed | 0), flip: wk.ref.flip });
  }

  // Bastioned trace round a polygon: each corner becomes an arrowhead bastion (flank fl, salient sal).
  MM.bastionTrace = function (V, fl, sal, frac = 0.3) {
    const n = V.length;
    let cx = 0, cy = 0;
    for (const p of V) { cx += p[0]; cy += p[1]; }
    cx /= n; cy /= n;
    const nrm = (a, b) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      let x = (b[1] - a[1]) / L, y = -(b[0] - a[0]) / L;
      if (x * ((a[0] + b[0]) / 2 - cx) + y * ((a[1] + b[1]) / 2 - cy) < 0) { x = -x; y = -y; }
      return [x, y];
    };
    const out = [];
    for (let i = 0; i < n; i++) {
      const Pp = V[(i - 1 + n) % n], C = V[i], N = V[(i + 1) % n], n1 = nrm(Pp, C), n2 = nrm(C, N);
      const c1 = [C[0] + (Pp[0] - C[0]) * frac, C[1] + (Pp[1] - C[1]) * frac], c2 = [C[0] + (N[0] - C[0]) * frac, C[1] + (N[1] - C[1]) * frac];
      const dx = C[0] - cx, dy = C[1] - cy, dl = Math.hypot(dx, dy) || 1;
      out.push(c1, [c1[0] + n1[0] * fl, c1[1] + n1[1] * fl], [C[0] + (dx / dl) * sal, C[1] + (dy / dl) * sal], [c2[0] + n2[0] * fl, c2[1] + n2[1] * fl], c2);
    }
    return out;
  };

  // Fort outline, outworks (ravelins) and barracks blocks, in map units.
  MM.fortGeometry = function (f, S) {
    const R = (f.size ?? 1) * S * 0.75, n = Math.max(3, Math.min(8, f.sides | 0 || 4)), star = f.shape === 'star';
    const rot = (f.rot || 0) * RAD - Math.PI / 2 + (n % 2 ? 0 : Math.PI / n), b = f.bastion ?? 1;
    const V = [];
    for (let i = 0; i < n; i++) { const a = rot + (i * 2 * Math.PI) / n; V.push([f.x + Math.cos(a) * R, f.y + Math.sin(a) * R]); }
    let main;
    if (star) {
      main = [];
      for (let i = 0; i < 2 * n; i++) { const a = rot + (i * Math.PI) / n, rr = i % 2 ? R * 0.6 : R; main.push([f.x + Math.cos(a) * rr, f.y + Math.sin(a) * rr]); }
    } else main = MM.bastionTrace(V, R * 0.11 * b, R * 0.38 * b);
    const outworks = [], buildings = [];
    const ap = R * Math.cos(Math.PI / n) * (star ? 0.6 : 1);
    for (let i = 0; i < n; i++) {
      const a = V[i], c = V[(i + 1) % n], mx = (a[0] + c[0]) / 2, my = (a[1] + c[1]) / 2;
      const ang = rot + ((i + 0.5) * 2 * Math.PI) / n, ux = Math.cos(ang), uy = Math.sin(ang), px = -uy, py = ux;
      if (f.ravelins && !star) {
        const d = R * 0.3, w = R * 0.24, h = R * 0.32;
        outworks.push([[mx + ux * d + px * w, my + uy * d + py * w], [mx + ux * (d + h), my + uy * (d + h)], [mx + ux * d - px * w, my + uy * d - py * w]]);
      }
      if (f.barracks !== false && i % Math.ceil(n / 4) === 0) {
        const e = Math.hypot(c[0] - a[0], c[1] - a[1]) * (star ? 0.6 : 1);
        buildings.push({ x: f.x + ux * ap * 0.52, y: f.y + uy * ap * 0.52, w: e * 0.42, h: R * 0.13, ang: ang + Math.PI / 2, dark: i % 2 === 0 });
      }
    }
    return { main, outworks, buildings, R };
  };

  function closedDense(poly, step) { return MM.densify([...poly, poly[0]], step); }

  // parade grounds go under roads and rivers
  function drawFortGrounds(ctx, doc) {
    const st = doc.style;
    ctx.save();
    ctx.fillStyle = st.fortGround;
    ctx.globalAlpha = 0.45;
    for (const f of doc.forts || []) {
      const g = MM.fortGeometry(f, doc.hexSize);
      polyPath(ctx, g.main);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawForts(ctx, doc, dense) {
    const st = doc.style, S = doc.hexSize, step = S * 0.04;
    for (const f of doc.forts || []) {
      const g = MM.fortGeometry(f, S), seed = MM.hashStr(f.id || 'f') + (doc.seed | 0);
      handWork(ctx, doc, dense, closedDense(g.main, step), true, { seed, mid: 0.045, band: 0.14, inner: true, bridges: true });
      g.outworks.forEach((ow, i) => handWork(ctx, doc, dense, closedDense(ow, step), true, { seed: seed + 7 * (i + 1), ws: (st.worksWidth ?? 1) * 0.75, bridges: true }));
      ctx.save();
      for (const b of g.buildings) {
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.ang);
        ctx.fillStyle = b.dark ? st.townDark : st.townRed;
        ctx.globalAlpha = 0.92;
        ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
        ctx.restore();
      }
      ctx.restore();
    }
  }

  const cross2 = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

  // Convex hull (counter-clockwise in canvas terms: positive cross) of the buildings' corners.
  function buildingHull(buildings) {
    const P = [];
    for (const b of buildings) {
      const c = Math.cos(b.ang), s = Math.sin(b.ang);
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) P.push([b.x + (u * b.w * c) / 2 - (v * b.h * s) / 2, b.y + (u * b.w * s) / 2 + (v * b.h * c) / 2]);
    }
    P.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const lo = [], hi = [];
    for (const p of P) { while (lo.length >= 2 && cross2(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (hi.length >= 2 && cross2(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
    return lo.slice(0, -1).concat(hi.slice(0, -1));
  }

  const lineX = (a, b, c, d) => {
    const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
    return [a[0] + r[0] * t, a[1] + r[1] * t];
  };

  // Village curtain wall: the buildings' hull, short sides merged away by extending their neighbours
  // (so it only grows and stays round the houses), pushed out by a margin, sharp corners cut off.
  // Gives the irregular 5-8 sided enclosure of old town plans.
  function townCurtain(buildings, S) {
    let H = buildingHull(buildings);
    if (H.length < 3) return null;
    const cost = (i) => {
      const n = H.length, a = H[(i - 1 + n) % n], b = H[i], c = H[(i + 1) % n], d = H[(i + 2) % n], x = lineX(a, b, c, d);
      if (!x || cross2(b, c, x) >= 0) return { x: null, area: Infinity };   // neighbours don't meet outside
      return { x, area: Math.abs(cross2(b, x, c)) / 2 };
    };
    while (H.length > 4) {
      let bi = -1, best = { area: Infinity };
      for (let i = 0; i < H.length; i++) { const c = cost(i); if (c.area < best.area) { best = c; bi = i; } }
      if (bi < 0 || (H.length <= 8 && best.area > S * S * 0.008)) break;
      const n = H.length;
      H[bi] = best.x;
      H.splice((bi + 1) % n, 1);
    }
    // offset each side outward and re-intersect, so sides stay parallel to the houses
    const pad = S * 0.16, n = H.length, sgn = H.reduce((a, p, i) => a + cross2([0, 0], p, H[(i + 1) % n]), 0) > 0 ? -1 : 1;
    const sides = H.map((a, i) => {
      const b = H[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ox = (-(b[1] - a[1]) / L) * pad * sgn, oy = ((b[0] - a[0]) / L) * pad * sgn;
      return [[a[0] + ox, a[1] + oy], [b[0] + ox, b[1] + oy]];
    });
    let V = sides.map((s, i) => lineX(sides[(i - 1 + n) % n][0], sides[(i - 1 + n) % n][1], s[0], s[1]) || s[0]);
    // chamfer corners sharper than ~115 degrees
    const out = [];
    for (let i = 0; i < V.length; i++) {
      const p = V[(i - 1 + V.length) % V.length], c = V[i], q = V[(i + 1) % V.length];
      const u = [p[0] - c[0], p[1] - c[1]], v = [q[0] - c[0], q[1] - c[1]], lu = Math.hypot(...u) || 1, lv = Math.hypot(...v) || 1;
      const ang = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / (lu * lv))));
      if (ang < 2.0) {
        const cut = Math.min(S * 0.1, lu * 0.28, lv * 0.28);
        out.push([c[0] + (u[0] / lu) * cut, c[1] + (u[1] / lu) * cut], [c[0] + (v[0] / lv) * cut, c[1] + (v[1] / lv) * cut]);
      } else out.push(c);
    }
    return out;
  }

  // A stone curtain wall: a soft, slightly wobbly wash of the wall colour with darker edges, broken where roads pass.
  function drawCurtain(ctx, doc, dense, poly, seed) {
    const st = doc.style, S = doc.hexSize, pts = MM.densify([...poly, poly[0]], S * 0.03).slice(0, -1), n = pts.length;
    if (n < 3) return;
    const P = new MM.Perlin(seed), at = (i) => ((i % n) + n) % n, ts = MM.Hex.texShift(doc);
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p[0]; cy += p[1]; }
    cx /= n; cy /= n;
    const gap = (st.roadWidth * S) / 2 + S * 0.06;
    const open = pts.map((p) => dense.roads.every((rd) => MM.nearestOnPath(rd.pts, p[0], p[1]).d > gap));
    const runs = [];
    if (open.every(Boolean)) runs.push([...Array(n + 1).keys()]);
    else {
      const s0 = open.indexOf(false);
      for (let k = 1, cur = null; k <= n; k++) { const i = s0 + k; if (open[at(i)]) { if (!cur) runs.push((cur = [])); cur.push(i); } else cur = null; }
    }
    // wobble along the radial direction (fine for a convex enclosure)
    const off = (i, d, ch) => {
      const p = pts[at(i)], dx = p[0] - cx, dy = p[1] - cy, L = Math.hypot(dx, dy) || 1, w = d + P.noise((p[0] - ts.x) / (S * 0.2) + ch, (p[1] - ts.y) / (S * 0.2)) * S * 0.008;
      return [p[0] + (dx / L) * w, p[1] + (dy / L) * w];
    };
    const path = (run, d, ch) => { ctx.beginPath(); run.forEach((i, j) => { const q = off(i, d, ch); j ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); };
    const W = S * 0.105;
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';
    ctx.strokeStyle = st.wallColor;
    for (const [lw, a, ch] of [[1, 0.42, 0], [0.8, 0.3, 3.1], [0.55, 0.25, 6.7]]) {
      ctx.globalAlpha = a;
      ctx.lineWidth = W * lw;
      for (const run of runs) if (run.length > 1) { path(run, 0, ch); ctx.stroke(); }
    }
    const ec = MM.hexToRgb(st.wallColor).map((c) => Math.round(c * 255 * 0.7));
    ctx.strokeStyle = `rgb(${ec[0]},${ec[1]},${ec[2]})`;
    ctx.globalAlpha = 0.35;
    ctx.lineWidth = S * 0.008;
    for (const sg of [-1, 1]) for (const run of runs) if (run.length > 1) { path(run, (sg * W) / 2, 9.3); ctx.stroke(); }
    ctx.restore();
  }

  /* A stone rampart round a bastioned village: a solid band of the rampart grey in a gently wobbling hand,
     with a dark outer face in the wall colour, its outer half in shadow and a faint inner edge. No ditch ticks:
     those are what make the earthwork read as earth. The wall is built in its own small layer so road gaps can be
     cut cleanly, with short dark jambs either side. */
  const rgbStr = (c, a = 1) => `rgba(${c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255)).join(',')},${a})`;
  function stoneRampart(ctx, doc, dense, poly, seed) {
    const st = doc.style, S = doc.hexSize;
    // the outline the wall follows, with a slow drift and a little tremor
    const pts = closedDense(poly, S * 0.025).slice(0, -1), n = pts.length, P = new MM.Perlin(seed);
    const line = pts.map((p, i) => {
      const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const w = (P.noise(p[0] / (S * 0.3), p[1] / (S * 0.3)) + P.noise(p[0] / (S * 0.08) + 9, p[1] / (S * 0.08)) * 0.3) * S * 0.012;
      return [p[0] - ((b[1] - a[1]) / L) * w, p[1] + ((b[0] - a[0]) / L) * w];
    });
    const inA = S * 0.03, outB = S * 0.075;
    // a small layer covering the wall, in device pixels, with the map transform
    const T = ctx.getTransform(), M = outB + S * 0.06;
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const corners = [[Math.min(...xs) - M, Math.min(...ys) - M], [Math.max(...xs) + M, Math.min(...ys) - M], [Math.min(...xs) - M, Math.max(...ys) + M], [Math.max(...xs) + M, Math.max(...ys) + M]]
      .map(([x, y]) => [T.a * x + T.c * y + T.e, T.b * x + T.d * y + T.f]);
    const x0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[0])))), y0 = Math.max(0, Math.floor(Math.min(...corners.map((c) => c[1]))));
    const x1 = Math.min(ctx.canvas.width, Math.ceil(Math.max(...corners.map((c) => c[0])))), y1 = Math.min(ctx.canvas.height, Math.ceil(Math.max(...corners.map((c) => c[1]))));
    if (x1 <= x0 || y1 <= y0) return;
    const layer = document.createElement('canvas');
    layer.width = x1 - x0; layer.height = y1 - y0;
    const L = layer.getContext('2d');
    L.setTransform(T.a, T.b, T.c, T.d, T.e - x0, T.f - y0);
    const outline = () => line.forEach((p, i) => (i ? L.lineTo(p[0], p[1]) : L.moveTo(p[0], p[1])));
    const big = S * 1e3;
    // a band from the outline out to distance d (outside) or in to distance d (inside), as a clipped fat stroke
    const side = (inside, d, color) => {
      L.save();
      L.beginPath();
      if (!inside) L.rect(-big, -big, big * 3, big * 3);
      outline(); L.closePath();
      L.clip('evenodd');
      L.beginPath(); outline(); L.closePath();
      L.lineJoin = 'miter'; L.miterLimit = 12;
      L.lineWidth = d * 2; L.strokeStyle = color; L.stroke();
      L.restore();
    };
    const ink = MM.hexToRgb(st.wallColor), stone = MM.hexToRgb(st.townRampart);
    side(false, outB + S * 0.02, rgbStr(ink));
    side(true, inA + S * 0.009, rgbStr(ink, 0.7));
    side(false, outB, rgbStr(stone.map((v) => v * 0.78)));
    side(false, outB * 0.45, rgbStr(stone));
    side(true, inA, rgbStr(stone));
    // gates: cut the roads through, leaving short dark jambs either side
    const gapOf = (rd) => (st.roadWidth * S * (rd.ref.w ?? 1)) / 2 + S * 0.045;
    const roadPath = (rd) => { L.beginPath(); rd.pts.forEach((p, i) => (i ? L.lineTo(p[0], p[1]) : L.moveTo(p[0], p[1]))); };
    L.lineCap = 'butt'; L.lineJoin = 'round';
    L.globalCompositeOperation = 'source-atop';
    L.strokeStyle = rgbStr(ink);
    for (const rd of dense.roads) { roadPath(rd); L.lineWidth = (gapOf(rd) + S * 0.016) * 2; L.stroke(); }
    L.globalCompositeOperation = 'destination-out';
    for (const rd of dense.roads) { roadPath(rd); L.lineWidth = gapOf(rd) * 2; L.stroke(); }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 0.96;
    ctx.drawImage(layer, x0, y0);
    free(layer);
    ctx.restore();
  }

  /* Bastioned village walls: a bastioned trace in the manner of Vauban's first system, hugging the village.
     1. Shape: the buildings' main axis and extent (an ellipse, kept within 3:4) place the bastion tips.
     2. Count: about one bastion per 1.2 hexes of wall (4-7 bastions, 5-10 for fill-area towns).
     3. Each side is a front: the curtain set back side/8 (square), /7 (pentagon) or /6, faces 2/7 of the side
        along the lines of defence, flanks cut to the opposite line of defence.
     4. Gates first, as a fortress engineer would: find where each road meets the wall, then space the bastions
        between the gates, a whole number of sides from gate to gate, so every gate is in the middle of a
        curtain. No road (with the rampart's band) may touch a bastion. The smallest wall tucks the outermost
        houses (which sit along the roads) into bastion tips, so such a wall grows a little instead.
     5. Hug: each corner then moves in, and slides sideways, until the curtains are a street's width from the
        houses. Sides stay within 65% of the longest, corners within 70% of the farthest and 60-140% of an even
        step apart, so it reads as planned.
     The result is cached: the search tries a few hundred traces. A village with no roads gets evenly turned layouts instead. */
  const FRONT = { face: 2 / 7, perp: (n) => (n <= 4 ? 1 / 8 : n === 5 ? 1 / 7 : 1 / 6), street: 0.08 };
  // The bastioned trace on tips V: per side the tip A, face end E, flank end H, curtain end G, face end F.
  function bastionFronts(V) {
    const n = V.length, perp = FRONT.perp(n);
    let cx = 0, cy = 0;
    for (const p of V) { cx += p[0]; cy += p[1]; }
    cx /= n; cy /= n;
    const out = [];
    for (let i = 0; i < n; i++) {
      const A = V[i], B = V[(i + 1) % n], l = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
      let x = -(B[1] - A[1]) / l, y = (B[0] - A[0]) / l;
      if (x * (cx - (A[0] + B[0]) / 2) + y * (cy - (A[1] + B[1]) / 2) < 0) { x = -x; y = -y; }
      const D = [(A[0] + B[0]) / 2 + x * l * perp, (A[1] + B[1]) / 2 + y * l * perp];
      const unit = (P) => { const L = Math.hypot(D[0] - P[0], D[1] - P[1]) || 1; return [(D[0] - P[0]) / L, (D[1] - P[1]) / L]; };
      const dA = unit(A), dB = unit(B), f = l * FRONT.face;
      const E = [A[0] + dA[0] * f, A[1] + dA[1] * f], F = [B[0] + dB[0] * f, B[1] + dB[1] * f];
      // flanks: an arc of radius EF round F cuts the line of defence B-D at H; round E it cuts A-D at G
      const ef = Math.hypot(F[0] - E[0], F[1] - E[1]);
      out.push(A, E, [F[0] + dB[0] * ef, F[1] + dB[1] * ef], [E[0] + dA[0] * ef, E[1] + dA[1] * ef], F);
    }
    return out;
  }
  const segDist = (p, a, b) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  const inPoly = (p, P) => {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c; }
    return c;
  };
  const segSegDist = (a, b, c, d) => (MM.segIntersect(a, b, c, d) ? 0 : Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b)));
  const polyArea = (T) => { let A = 0; for (let i = 0; i < T.length; i++) { const p = T[i], q = T[(i + 1) % T.length]; A += p[0] * q[1] - q[0] * p[1]; } return Math.abs(A / 2); };
  const traceCache = new Map();
  function townTrace(buildings, S, spaced, roads, roadW) {
    const P = [];
    for (const b of buildings) {
      const c = Math.cos(b.ang), s = Math.sin(b.ang);
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) P.push([b.x + (u * b.w * c) / 2 - (v * b.h * s) / 2, b.y + (u * b.w * s) / 2 + (v * b.h * c) / 2]);
    }
    // 1. shape: the buildings' principal axes and half-extents; the size is fitted to the houses below
    let mx = 0, my = 0;
    for (const p of P) { mx += p[0]; my += p[1]; }
    mx /= P.length; my /= P.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of P) { const dx = p[0] - mx, dy = p[1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ct = Math.cos(th), st = Math.sin(th);
    const us = P.map((p) => (p[0] - mx) * ct + (p[1] - my) * st), vs = P.map((p) => -(p[0] - mx) * st + (p[1] - my) * ct);
    const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs), v1 = Math.max(...vs), cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
    let a = Math.max((u1 - u0) / 2, S * 0.25), b = Math.max((v1 - v0) / 2, S * 0.25);
    b = Math.max(b, a * 0.75); a = Math.max(a, b * 0.75);
    const cx = mx + cu * ct - cv * st, cy = my + cu * st + cv * ct, street = S * FRONT.street;
    const world = (ang, R) => { const u = Math.cos(ang) * R * a, v = Math.sin(ang) * R * b; return [cx + u * ct - v * st, cy + u * st + v * ct]; };
    // the roads near enough to meet the wall (past the largest trace fit() can return)
    const reach = Math.max(a, b) * 6 + S, near = [];
    for (const rd of roads || []) {
      const half = (roadW * S * (rd.ref.w ?? 1)) / 2;
      for (let j = 0; j < rd.pts.length - 1; j++) { const p = rd.pts[j], q = rd.pts[j + 1]; if (segDist([cx, cy], p, q) < reach) near.push({ p, q, half }); }
    }
    const r1 = (v) => Math.round(v * 10);
    const key = [S, spaced ? 1 : 0, P.map((p) => r1(p[0]) + ',' + r1(p[1])).join(' '), near.map((r) => [r.p, r.q].map((p) => r1(p[0]) + ',' + r1(p[1])).join(' ') + ',' + r1(r.half)).join(' ')].join('|');
    const cached = traceCache.get(key);
    if (cached) return cached;

    // tips at turns A (in the ellipse frame) and radius R (one, or one per corner)
    const build = (A, R) => bastionFronts(A.map((t, i) => world(t, Array.isArray(R) ? R[i] : R)));
    const holds = (T) => P.every((p) => inPoly(p, T) && T.every((t, i) => segDist(p, t, T[(i + 1) % T.length]) > street));
    const fit = (A) => {   // the smallest uniform radius that holds every house
      let lo = 0.3, hi = 6;
      for (let it = 0; it < 14; it++) { const mid = (lo + hi) / 2; if (holds(build(A, mid))) hi = mid; else lo = mid; }
      return hi;
    };
    // how far roads cut into the bastions: a road needs its half-width, the rampart's outer band and a little
    // air clear of every face and flank (segments 0, 1, 3, 4 of each front; 2 is the curtain). The summed
    // overlap, 0 when every road keeps clear; a road leaving a gate at a slant must clear the next bastion too.
    const clash = (T) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sum = 0;
      for (const p of T) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
      for (const r of near) {
        const need = r.half + S * 0.11;
        if (Math.max(r.p[0], r.q[0]) < x0 - need || Math.min(r.p[0], r.q[0]) > x1 + need || Math.max(r.p[1], r.q[1]) < y0 - need || Math.min(r.p[1], r.q[1]) > y1 + need) continue;
        for (let i = 0; i < T.length; i++) {
          if (i % 5 === 2) continue;
          const d = segSegDist(r.p, r.q, T[i], T[(i + 1) % T.length]);
          if (d < need) sum += need - d;
        }
      }
      return sum / S;
    };
    // cost: through a bastion is bad, through a curtain's end poor, through its middle good
    const gateCost = (T) => {
      let cost = 0;
      for (const r of near)
        for (let i = 0; i < T.length; i++) {
          const c = T[i], d = T[(i + 1) % T.length], x = MM.segIntersect(r.p, r.q, c, d);
          if (!x) continue;
          if (i % 5 !== 2) { cost += 8; continue; }
          const clear = Math.min(x.u, 1 - x.u) * Math.hypot(d[0] - c[0], d[1] - c[1]) - (r.half + S * 0.05);
          cost += clear < 0 ? 3 - (clear / S) * 5 : (2 * Math.abs(x.u - 0.5)) ** 2 * 0.6;
        }
      return cost;
    };
    const fitGated = (A) => {
      let R = fit(A);
      for (let g = 0; g < 12 && clash(build(A, R)) > 0; g++) R *= 1.03;
      return R;
    };
    const TAU = 2 * Math.PI, even = (n, rot) => Array.from({ length: n }, (_, i) => rot + (i * TAU) / n);
    // 2. how many bastions
    const per = Math.PI * (a + b) * fit(even(6, 0));
    const nLo = spaced ? 5 : 4, nHi = spaced ? 10 : 7, nBase = Math.max(nLo, Math.min(nHi, Math.round(per / (S * 1.2))));
    // 4. gates first: where each road meets the wall's rough line (a ring inside the tips, near the curtains),
    //    as turns in the ellipse frame; gates closer than half a side share one curtain
    const ring = fit(even(nBase, 0)) * 0.75, gates = [];
    const rho = (p) => { const dx = p[0] - cx, dy = p[1] - cy, u = dx * ct + dy * st, v = -dx * st + dy * ct; return [Math.hypot(u / a, v / b), Math.atan2(v / b, u / a)]; };
    for (const r of near) {
      const f0 = rho(r.p)[0] - ring, f1 = rho(r.q)[0] - ring;
      if (f0 * f1 > 0 || f0 === f1) continue;
      const t = f0 / (f0 - f1);
      gates.push(rho([r.p[0] + (r.q[0] - r.p[0]) * t, r.p[1] + (r.q[1] - r.p[1]) * t])[1]);
    }
    gates.sort((p, q) => p - q);
    const merged = [];
    for (const g of gates) {
      const last = merged[merged.length - 1];
      if (last && g - last.g / last.k < (0.5 * TAU) / nBase) { last.g += g; last.k++; } else merged.push({ g, k: 1 });
    }
    let G = merged.map((m) => m.g / m.k);
    if (G.length > 1 && G[0] + TAU - G[G.length - 1] < (0.5 * TAU) / nBase) G = [(G[0] + TAU + G[G.length - 1]) / 2].concat(G.slice(1, -1));
    // bastions spaced between the gates: each stretch from gate to gate gets a whole number of sides, so every
    // gate falls in the middle of a curtain
    const between = (target) => {
      const step = TAU / target, A = [];
      G.forEach((g, j) => {
        const gap = (j + 1 < G.length ? G[j + 1] : G[0] + TAU) - g, k = Math.max(1, Math.round(gap / step));
        for (let i = 0; i < k; i++) A.push(g + (gap / k) * (i + 0.5));
      });
      return A;
    };
    // 5a. hug, corners moving in only; a corner stops early rather than bring a road nearer a bastion
    const hug = (A, r0) => {
      const r = r0.slice(), n = A.length;
      let g0 = gateCost(build(A, r)), b0 = clash(build(A, r));
      for (let pass = 0; pass < 3; pass++)
        for (let i = 0; i < n; i++) {
          const at = (v) => { const t = r.slice(); t[i] = v; return t; };
          let lo = Math.max(...r.filter((_, j) => j !== i)) * 0.7, hi = r[i];
          if (lo >= hi) continue;
          if (holds(build(A, at(lo)))) hi = lo;
          else for (let it = 0; it < 9; it++) { const mid = (lo + hi) / 2; if (holds(build(A, at(mid)))) hi = mid; else lo = mid; }
          for (let k = 0; k <= 4; k++) {
            const v = hi + ((r[i] - hi) * k) / 4, T = build(A, at(v));
            if (k === 4 || (gateCost(T) <= g0 + 0.15 && clash(T) <= b0 + 1e-9)) { r[i] = v; break; }
          }
          const T = build(A, r);
          g0 = gateCost(T); b0 = clash(T);
        }
      return r;
    };
    const score = (A, r) => { const T = build(A, r); return gateCost(T) + clash(T) * 100 + Math.abs(A.length - nBase) * 0.4 + (polyArea(T) / (S * S)) * 0.3; };
    // candidates: the gate-spaced layouts for about nBase bastions; with no roads (or none that fit), even turns
    const layouts = [];
    if (G.length)
      for (let t = nBase - 1; t <= nBase + 1; t++) {
        const A = between(t);
        if (A.length >= nLo && A.length <= nHi + 1 && !layouts.some((L) => L.length === A.length && L.every((x, i) => Math.abs(x - A[i]) < 1e-6))) layouts.push(A);
      }
    // how far the roads come in from their curtains' middles: 0 when every gate is centred, 1 per road
    // crossing off the curtains
    const offCentre = (T) => {
      let c = 0;
      for (const r of near)
        for (let i = 0; i < T.length; i++) {
          const x = MM.segIntersect(r.p, r.q, T[i], T[(i + 1) % T.length]);
          if (x) c += i % 5 === 2 ? (x.u - 0.5) ** 2 * 4 : 1;
        }
      return c;
    };
    // slide the corners round (turns kept 55-145% of an even step apart) until each road meets its curtain's
    // middle: the gate positions above are only estimates, and a gate near a curtain's end needs a longer wall
    const centre = (A0, R) => {
      const A = A0.slice(), n = A.length;
      let c0 = offCentre(build(A, R));
      for (let round = 0, step = 0.06; round < 10 && c0 > 1e-4; round++, step *= 0.75)
        for (let i = 0; i < n; i++)
          for (const da of [step, -step]) {
            const B = A.slice();
            B[i] += da;
            if (!B.every((t, k) => { const d = ((((B[(k + 1) % n] - t) % TAU) + TAU) % TAU) / (TAU / n); return d >= 0.55 && d <= 1.45; })) continue;
            const c = offCentre(build(B, R));
            if (c < c0 - 1e-6) { A[i] = B[i]; c0 = c; }
          }
      return A;
    };
    const cands = layouts.map((A0) => {
      let A = centre(A0, fit(A0));
      A = centre(A, fit(A));
      return { A, R: fitGated(A) };
    });
    if (!cands.length || cands.every((cd) => clash(build(cd.A, cd.R)) > 0))
      for (let n = Math.max(nLo, nBase - 1); n <= Math.min(nHi, nBase + 1); n++)
        for (let s = 0; s < 12; s++) { const A = even(n, (s / 12) * (TAU / n)); cands.push({ A, R: fitGated(A) }); }
    let best = null;
    for (const cd of cands) {
      const R = hug(cd.A, new Array(cd.A.length).fill(cd.R)), c = score(cd.A, R);
      if (!best || c < best.c) best = { A: cd.A, R, c };
    }
    // 5b. settle: each corner may also slide sideways, so a curtain between two pinned corners still comes in.
    //     Kept regular: turns 60-140% of an even step apart, sides within 65% of the longest, corners within 70%
    //     of the farthest (or no worse than where it started)
    const ang = best.A.slice(), r = best.R.slice(), n = ang.length;
    const shape = (A, Rr) => {
      const d = A.map((t, i) => ((((A[(i + 1) % n] - t) % TAU) + TAU) % TAU) / (TAU / n));
      const V = A.map((t, i) => world(t, Rr[i])), L = V.map((v, i) => Math.hypot(V[(i + 1) % n][0] - v[0], V[(i + 1) % n][1] - v[1]));
      return { dLo: Math.min(...d), dHi: Math.max(...d), side: Math.min(...L) / Math.max(...L), rad: Math.min(...Rr) / Math.max(...Rr) };
    };
    const s0 = shape(ang, r), lim = { dLo: Math.min(0.6, s0.dLo), dHi: Math.max(1.4, s0.dHi), side: Math.min(0.65, s0.side), rad: Math.min(0.7, s0.rad) };
    const regular = (A, Rr) => { const s = shape(A, Rr); return s.dLo >= lim.dLo && s.dHi <= lim.dHi && s.side >= lim.side && s.rad >= lim.rad; };
    const J = (T) => polyArea(T) / (S * S) + gateCost(T) * 0.3 + offCentre(T) * 3 + clash(T) * 30;
    let T = build(ang, r), j0 = J(T);
    const b0 = clash(T);
    for (let round = 0, step = 0.08; round < 8; round++, step *= 0.7)
      for (let i = 0; i < n; i++)
        for (const [da, dr] of [[0, -step], [0, step * 0.5], [step * 0.5, 0], [-step * 0.5, 0], [step * 0.4, -step * 0.5], [-step * 0.4, -step * 0.5]]) {
          const A = ang.slice(), Rr = r.slice();
          A[i] += da; Rr[i] *= 1 + dr;
          if (!regular(A, Rr)) continue;
          const Tt = build(A, Rr);
          if (!holds(Tt) || clash(Tt) > b0 + 1e-9) continue;
          const jj = J(Tt);
          if (jj < j0 - 1e-4) { ang[i] = A[i]; r[i] = Rr[i]; j0 = jj; T = Tt; }
        }
    traceCache.set(key, T);
    if (traceCache.size > 200) traceCache.delete(traceCache.keys().next().value);
    return T;
  }

  // A village's walls: its buildings, the wall kind and the outline the wall follows (map units).
  // 'wall' is a rounded rectangle round the buildings, 'bastion' a bastioned trace hugging them (townTrace).
  function townWalls(town, doc, dense) {
    const S = doc.hexSize, { buildings, baseAng } = MM.townBuildings(town, doc, dense);
    const walls = buildings.length ? town.walls || (town.walled ? 'wall' : 'none') : 'none';
    const out = { buildings, baseAng, walls, poly: null };
    if (walls === 'bastion') out.poly = townTrace(buildings, S, town.layout === 'fill', dense.roads, doc.style.roadWidth);
    if (walls === 'wall') out.poly = townCurtain(buildings, S);
    if (!out.poly) out.walls = walls === 'bastion' ? 'bastion' : 'none';
    return out;
  }

  // Ground inside walled villages, under roads and rivers: 'pale' (the fort parade-ground tint), 'grey' (a
  // stone-grey town wash with a faint lighter glacis round it, the old fortress-plan look) or 'rose' (the pink
  // wash of towns on old coloured plans).
  const ROSE = '#d89a9c';
  function drawTownGrounds(ctx, doc, dense) {
    const st = doc.style, S = doc.hexSize, k = ctx.getTransform().a || 1;
    for (const town of doc.towns) {
      const g = town.ground || 'none';
      if (g === 'none') continue;
      const w = townWalls(town, doc, dense);
      if (!w.poly) continue;
      const shape = () => { polyPath(ctx, w.poly); ctx.closePath(); };
      const fill = (color, alpha, b) => { ctx.filter = `blur(${(S * b * k).toFixed(1)}px)`; ctx.fillStyle = color; ctx.globalAlpha = alpha; shape(); ctx.fill(); };
      ctx.save();
      ctx.lineJoin = 'round';
      if (g === 'grey') {
        // the glacis: a faint lighter halo round the walls, then the stone-grey town
        ctx.filter = `blur(${(S * 0.05 * k).toFixed(1)}px)`;
        ctx.fillStyle = ctx.strokeStyle = st.townGlacis;
        ctx.globalAlpha = 0.45;
        shape();
        ctx.lineWidth = S * (w.walls === 'bastion' ? 0.36 : 0.2);
        ctx.stroke(); ctx.fill();
        fill(st.townStone, 0.82, 0.012);
      } else if (g === 'pale') fill(st.fortGround, 0.45, 0.02);
      else if (g === 'rose') fill(ROSE, 0.6, 0.012);
      ctx.restore();
    }
  }

  function drawTowns(ctx, doc, dense) {
    const st = doc.style, S = doc.hexSize;
    const shift = MM.Hex.texShift(doc), pigment = new MM.Perlin(doc.seed + 267);
    // Keep each printed corner inside the footprint used for road clearance.
    const roof = (x, y, w, h, rnd, join = 0) => {
      const d = Math.min(w, h) * 0.13;
      const top = join < 0 ? 0 : d, bottom = join > 0 ? 0 : d;
      ctx.moveTo(x + rnd() * d, y + rnd() * top);
      ctx.lineTo(x + w - rnd() * d, y + rnd() * top);
      ctx.lineTo(x + w - rnd() * d, y + h - rnd() * bottom);
      ctx.lineTo(x + rnd() * d, y + h - rnd() * bottom);
      ctx.closePath();
    };
    for (const town of doc.towns) {
      const { buildings, walls, poly } = townWalls(town, doc, dense);
      const col = hexToRgb(settlementColor(town, st)), dark = hexToRgb(st.townDark);
      const region = pigment.noise((town.x - shift.x) / (5 * S), (town.y - shift.y) / (5 * S));
      const depth = 0.27 + 0.55 * region;
      const rnd = MM.rng((town.seed >>> 0) + 17);
      if (walls === 'bastion' && town.rampart === 'stone') stoneRampart(ctx, doc, dense, poly, (town.seed >>> 0) + 101);
      else if (walls === 'bastion') handWork(ctx, doc, dense, closedDense(poly, S * 0.04), true, { seed: (town.seed >>> 0) + 101, mid: 0.04, band: 0.12, inner: true, bridges: true });
      if (walls === 'wall') drawCurtain(ctx, doc, dense, poly, (town.seed >>> 0) + 202);
      for (const b of buildings) {
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.ang);
        const ink = clamp01(depth + (rnd() - 0.5) * 0.34);
        ctx.fillStyle = `rgb(${col.map((v, i) => Math.round(255 * (v + (dark[i] - v) * ink))).join(',')})`;
        ctx.globalAlpha = 0.84 + rnd() * 0.15;
        ctx.beginPath();
        const join = b.L ? Math.sign(b.L.dy) : 0;
        roof(-b.w / 2, -b.h / 2, b.w, b.h, rnd, join);
        if (b.L) roof(b.L.dx - b.L.w / 2, b.L.dy - b.L.h / 2 - b.h * 0.1, b.L.w, b.L.h, rnd, -join);
        ctx.fill();
        ctx.restore();
      }
    }
    // lone buildings: farms and houses without a label
    for (const h of doc.houses || []) {
      const g = MM.housePlace(h, doc, dense);
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.ang);
      ctx.scale(1, g.flip);
      ctx.fillStyle = h.color && h.color[0] === '#' ? h.color : st.townDark;
      ctx.globalAlpha = 0.92;
      ctx.beginPath();
      const rnd = MM.rng(MM.hashStr(h.id || 'house') + doc.seed);
      const joined = h.shape === 'L' || h.shape === 'U';
      g.rects.forEach((r, i) => roof(r[0], r[1], r[2], r[3], rnd, joined ? (i ? -1 : 1) : 0));
      ctx.fill();
      ctx.restore();
    }
  }

  /* Hex grid in ink. Each edge (or tick) is its own pen stroke: with style.gridHand > 0 the ends wander a little,
     the line bows slightly, the weight varies from stroke to stroke and a faint second pass sits just beside it,
     like a grid ruled by hand with a dip pen. All jitter is seeded by the edge's position, so it is stable. */
  function drawGrid(ctx, doc, names = []) {
    const st = doc.style, S = doc.hexSize;
    // on a campaign or area map the hexes are only the terrain detail (js/kinds.js)
    if (st.gridMode === 'none' || MM.Kinds.hiddenGrid(doc)) return;
    const quiet = st.look === 'watercolour' && (st.gridMode === 'ticks' || st.gridMode === 'corners');
    const alpha = st.gridAlpha * (quiet ? 0.75 : 1);
    const hand = st.gridHand ?? 0, lw = st.gridWidth * S * (quiet ? 0.8 : 1), seed = doc.seed | 0, ts = MM.Hex.texShift(doc);
    ctx.save();
    // Leave a narrow gap in ticks under the printed names, without covering terrain.
    if (quiet && names.length) {
      ctx.beginPath();
      ctx.rect(0, 0, doc.width, doc.height);
      for (const l of names) {
        ctx.save();
        ctx.translate(l.x, l.y);
        ctx.rotate((l.rot || 0) * RAD);
        ctx.font = MM.labelFont(l, st);
        if ('letterSpacing' in ctx) ctx.letterSpacing = (st.labelSpacing * l.size * 0.1).toFixed(2) + 'px';
        const w = ctx.measureText(l.text).width * l.condense + l.size * 0.32;
        ctx.rect(-w / 2, -l.size * 0.52, w, l.size * 1.04);
        ctx.restore();
      }
      ctx.clip('evenodd');
    }
    ctx.strokeStyle = st.gridColor;
    // corner marks always get round caps, so the three arms close up where they meet
    ctx.lineCap = hand > 0 || st.gridMode === 'corners' ? 'round' : 'butt';
    const seen = new Set(), t = st.gridMode === 'lines' ? 1 : st.gridTick;
    // strokes go into a few weight buckets so the whole grid is still only a handful of stroke() calls
    const NB = hand > 0 ? 4 : 1, main = [], ghost = [];
    for (let i = 0; i < NB; i++) { main.push(new Path2D()); ghost.push(new Path2D()); }
    // corner marks: a three-armed mark where three hexes meet, the middle of each edge left open
    if (st.gridMode === 'corners') cornerMarks(doc, main, ghost, NB, t, hand, lw, seed, ts);
    else for (const [q, r] of MM.Hex.cover(doc)) {
      const [cx, cy] = MM.Hex.center(q, r, doc), c = MM.Hex.corners(cx, cy, S, doc.orient);
      for (let e = 0; e < 6; e++) {
        const a = c[e], b = c[(e + 1) % 6], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        const key = Math.round((mx - ts.x) * 2) + ',' + Math.round((my - ts.y) * 2);
        if (seen.has(key)) continue;
        seen.add(key);
        const dx = ((b[0] - a[0]) * t) / 2, dy = ((b[1] - a[1]) * t) / 2;
        if (!hand) { main[0].moveTo(mx - dx, my - dy); main[0].lineTo(mx + dx, my + dy); continue; }
        const rnd = MM.rng(MM.hashStr(key) ^ seed), j = (v) => (rnd() * 2 - 1) * v;
        const L = Math.hypot(dx, dy) * 2, ux = (dx * 2) / L, uy = (dy * 2) / L, nx = -uy, ny = ux;
        // ends: a little short or long along the edge, a little off it across; bow: a gentle curve in the middle
        const e0 = j(0.05) * L * hand, e1 = j(0.05) * L * hand, s0 = j(0.025) * L * hand, s1 = j(0.025) * L * hand;
        const bow = j(0.035) * L * hand, slide = j(0.15) * L * hand;
        const x0 = mx - dx - ux * e0 + nx * s0, y0 = my - dy - uy * e0 + ny * s0;
        const x1 = mx + dx + ux * e1 + nx * s1, y1 = my + dy + uy * e1 + ny * s1;
        const kx = (x0 + x1) / 2 + nx * bow + ux * slide, ky = (y0 + y1) / 2 + ny * bow + uy * slide;
        const bi = Math.min(NB - 1, (rnd() * NB) | 0);
        main[bi].moveTo(x0, y0); main[bi].quadraticCurveTo(kx, ky, x1, y1);
        // second, lighter pass: starts a touch later, ends a touch sooner, drifts to one side
        const g = (0.4 + rnd() * 0.6) * lw * hand, f0 = 0.04 + rnd() * 0.12, f1 = 0.96 - rnd() * 0.12;
        const qp = (u) => { const w = 1 - u; return [w * w * x0 + 2 * w * u * kx + u * u * x1 + nx * g, w * w * y0 + 2 * w * u * ky + u * u * y1 + ny * g]; };
        const p0 = qp(f0), p1 = qp(f1), pm = qp((f0 + f1) / 2);
        ghost[bi].moveTo(p0[0], p0[1]); ghost[bi].quadraticCurveTo(2 * pm[0] - (p0[0] + p1[0]) / 2, 2 * pm[1] - (p0[1] + p1[1]) / 2, p1[0], p1[1]);
      }
    }
    for (let i = 0; i < NB; i++) {
      const wf = NB > 1 ? 1 + hand * (i / (NB - 1) - 0.5) * 0.7 : 1;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = lw * wf;
      ctx.stroke(main[i]);
      if (hand > 0) { ctx.globalAlpha = alpha * 0.35 * hand; ctx.lineWidth = lw * wf * 0.55; ctx.stroke(ghost[i]); }
    }
    ctx.restore();
  }

  /* Grid mode 'corners': at each hex corner, three arms run part way along the three edges that meet there. gridTick
     is how much of each edge is inked, as with edge ticks: each arm is half of it, so at 1 the arms meet as full lines.
     All three arms start from one shared corner point (and are drawn with round caps), so a hand-drawn mark still
     meets in the middle; the tips wander and each arm bows a little, seeded by the corner's position. */
  function cornerMarks(doc, main, ghost, NB, t, hand, lw, seed, ts) {
    const S = doc.hexSize, seen = new Set(), arm = S * t / 2;
    for (const [q, r] of MM.Hex.cover(doc)) {
      const [cx, cy] = MM.Hex.center(q, r, doc), c = MM.Hex.corners(cx, cy, S, doc.orient);
      for (let e = 0; e < 6; e++) {
        const [vx, vy] = c[e];
        const key = Math.round((vx - ts.x) * 2) + ',' + Math.round((vy - ts.y) * 2);
        if (seen.has(key)) continue;
        seen.add(key);
        // the three edges: back and forward round this hex, and straight out from its centre
        const p = c[(e + 5) % 6], n = c[(e + 1) % 6], ox = vx - cx, oy = vy - cy, ol = Math.hypot(ox, oy);
        const dirs = [[(p[0] - vx) / S, (p[1] - vy) / S], [(n[0] - vx) / S, (n[1] - vy) / S], [ox / ol, oy / ol]];
        if (!hand) {
          for (const [ux, uy] of dirs) { main[0].moveTo(vx, vy); main[0].lineTo(vx + ux * arm, vy + uy * arm); }
          continue;
        }
        const rnd = MM.rng(MM.hashStr('c' + key) ^ seed), j = (v) => (rnd() * 2 - 1) * v;
        const bi = Math.min(NB - 1, (rnd() * NB) | 0);
        // the shared corner point sits a touch off the true corner
        const kx = vx + j(0.02) * S * hand, ky = vy + j(0.02) * S * hand;
        const g = (0.4 + rnd() * 0.6) * lw * hand, gx = j(1) * g, gy = j(1) * g;
        for (const [ux, uy] of dirs) {
          const nx = -uy, ny = ux, L = arm * (1 + j(0.12) * hand);
          const tx = vx + ux * L + nx * j(0.03) * S * hand, ty = vy + uy * L + ny * j(0.03) * S * hand;
          const bow = j(0.05) * L * hand, mx = (kx + tx) / 2 + nx * bow, my = (ky + ty) / 2 + ny * bow;
          main[bi].moveTo(kx, ky); main[bi].quadraticCurveTo(mx, my, tx, ty);
          // the lighter second pass: drifts to one side and stops a little short of the tip
          const f = 0.8 - rnd() * 0.2;
          ghost[bi].moveTo(kx + gx, ky + gy);
          ghost[bi].quadraticCurveTo(kx + (mx - kx) * f + gx, ky + (my - ky) * f + gy, kx + (tx - kx) * f + gx, ky + (ty - ky) * f + gy);
        }
      }
    }
  }

  function drawMarkers(ctx, doc) {
    const st = doc.style, S = doc.hexSize;
    for (const m of doc.markers) {
      if (m.mode) { MM.Annotations.draw(ctx, doc, m); continue; }
      const R = S * 0.24 * (m.scale ?? 1);
      const c = MM.Hex.corners(m.x, m.y, R, doc.orient);
      ctx.save();
      ctx.fillStyle = st.markerFill;
      ctx.globalAlpha = 0.88;
      polyPath(ctx, c);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = st.markerText;
      ctx.font = `700 ${R * 1.05}px "${st.titleFont}", Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(m.text || '', m.x, m.y + R * 0.06);
      ctx.restore();
    }
  }

  /* An area map's areas (js/areas.js), the area map's grid: the borders in the grid's colour, opacity, weight and
     hand, left open at the corners (areaGap mm) and left out where a river or a lake shore already draws the line;
     then each area's number in the middle of its clear space. Both looks draw them with this. */
  function drawAreas(ctx, doc, dense) {
    const A = doc.areas;
    if (!A || MM.Kinds.of(doc) !== 'area' || !A.borders.length) return;
    const st = doc.style, mm = MM.PXMM, hand = st.gridHand ?? 0, lw = Math.max(0.1 * mm, st.gridWidth * doc.hexSize);
    const water = new Set(A.list.filter((a) => a.water).map((a) => a.id)), gap = Math.max(0, st.areaGap ?? 4.5) * mm;
    // river beds and a little room each side
    const beds = (dense || MM.densePaths(doc)).rivers.map((rd) => {
      const xs = rd.pts.map((p) => p[0]), ys = rd.pts.map((p) => p[1]), m = Math.max(...rd.widths) / 2 + 1.5 * mm;
      return { rd, m, x0: Math.min(...xs) - m, y0: Math.min(...ys) - m, x1: Math.max(...xs) + m, y1: Math.max(...ys) + m };
    });
    const onRiver = (x, y) => {
      for (const b of beds) {
        if (x < b.x0 || y < b.y0 || x > b.x1 || y > b.y1) continue;
        const P = b.rd.pts, Wd = b.rd.widths;
        for (let i = 0; i < P.length - 1; i++) {
          const a = P[i], c = P[i + 1], dx = c[0] - a[0], dy = c[1] - a[1], l2 = dx * dx + dy * dy || 1e-9;
          let t = ((x - a[0]) * dx + (y - a[1]) * dy) / l2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          if (Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) < Wd[i] / 2 + 1.5 * mm) return true;
        }
      }
      return false;
    };
    const main = new Path2D(), ghost = new Path2D();
    for (const b of A.borders) {
      if (b.l === null || b.r === null || water.has(b.l) || water.has(b.r) || b.pts.length < 2) continue;
      const P = MM.smoothPath(b.pts, 0.6 * mm), cum = MM.cumLen(P), L = cum[cum.length - 1];
      // the corners stay open; a border too short for both gaps is a dash in its middle
      const g = b.a === b.b ? 0 : L - 2 * gap < 3 * mm ? L * 0.3 : gap;
      if (L - 2 * g < 0.8 * mm) continue;
      // the hand: a slow wobble across the line, none at the ends; the ghost line drifts to one side
      const rnd = MM.rng(((b.id | 0) * 7919) ^ (doc.seed | 0)), p1 = rnd() * 6.28, p2 = rnd() * 6.28, amp = hand * 0.3 * mm, drift = (rnd() < 0.5 ? -1 : 1) * hand * lw * 0.9;
      const out = [];
      for (let i = 0; i < P.length; i++) {
        const s = cum[i];
        if (s < g || s > L - g) { out.push(null); continue; }
        const a = P[Math.max(0, i - 1)], c = P[Math.min(P.length - 1, i + 1)], dx = c[0] - a[0], dy = c[1] - a[1], n = Math.hypot(dx, dy) || 1;
        const env = Math.min(1, (s - g) / (3 * mm), (L - g - s) / (3 * mm));
        const w = amp * env * (0.6 * Math.sin(s / (7 * mm) + p1) + 0.4 * Math.sin(s / (2.9 * mm) + p2));
        const x = P[i][0] - (dy / n) * w, y = P[i][1] + (dx / n) * w;
        out.push(onRiver(x, y) ? null : [x, y, -dy / n, dx / n]);
      }
      // runs between the gaps, each at least a mm and a half long
      let run = [];
      const flush = () => {
        if (run.length >= 2 && Math.hypot(run[run.length - 1][0] - run[0][0], run[run.length - 1][1] - run[0][1]) >= 1.5 * mm) {
          run.forEach((p, k) => (k ? main.lineTo(p[0], p[1]) : main.moveTo(p[0], p[1])));
          if (hand > 0) { const f0 = Math.floor(run.length * 0.08), f1 = Math.ceil(run.length * 0.9); for (let k = f0; k < f1; k++) { const p = run[k], x = p[0] + p[2] * drift, y = p[1] + p[3] * drift; if (k === f0) ghost.moveTo(x, y); else ghost.lineTo(x, y); } }
        }
        run = [];
      };
      for (const p of out) { if (p) run.push(p); else flush(); }
      flush();
    }
    ctx.save();
    ctx.strokeStyle = st.gridColor; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.globalAlpha = st.gridAlpha; ctx.lineWidth = lw; ctx.stroke(main);
    if (hand > 0) { ctx.globalAlpha = st.gridAlpha * 0.35 * hand; ctx.lineWidth = lw * 0.55; ctx.stroke(ghost); }
    if (st.areaNumbers !== false) {
      const size = (st.areaNumberSize ?? 3.2) * mm;
      ctx.font = `700 ${size}px "${st.labelFont}", Georgia, serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = st.gridColor; ctx.globalAlpha = Math.min(1, st.gridAlpha + 0.25);
      for (const a of A.list) if (!a.water && a.n) ctx.fillText(String(a.n), a.x, a.y);
    }
    ctx.restore();
  }

  function drawText(ctx, st, l) {
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate((l.rot || 0) * RAD);
    ctx.font = MM.labelFont(l, st);
    if ('letterSpacing' in ctx) ctx.letterSpacing = ((l.spacing ?? st.labelSpacing) * l.size * 0.1).toFixed(2) + 'px';
    ctx.fillStyle = l.color || st.labelColor;
    ctx.globalAlpha = l.alpha ?? 0.95;
    ctx.textAlign = l.align || 'center';
    ctx.textBaseline = 'middle';
    if (l.condense < 1) {
      ctx.scale(l.condense, 1);
      ctx.lineJoin = 'round';
      ctx.lineWidth = l.size * 0.038;
      ctx.strokeStyle = ctx.fillStyle;
      ctx.strokeText(l.text, 0, 0);
    }
    ctx.fillText(l.text, 0, 0);
    ctx.restore();
  }

  MM.townLabel = function (town, doc, dense) {
    const st = doc.style, tier = MM.settlementTier(town);
    const scale = tier === 'city' ? 1.38 : tier === 'town' ? 1.15 : 1;
    const weight = tier === 'city' ? 700 : tier === 'town' ? Math.max(600, st.labelWeight || 600) : st.labelWeight;
    const upper = tier === 'city' || st.labelUpper;
    const size = (town.labelSize ?? st.labelSize) * doc.hexSize * scale, rot = town.labelRot ?? st.labelRot;
    const watercolour = st.look === 'watercolour';
    let dy = town.labelDy ?? doc.hexSize * 0.42;
    // Only the generated village offset follows the roofs. Keep edited offsets absolute.
    if (watercolour && tier === 'village' && !rot && !town.labelDx && Math.abs(dy - doc.hexSize * 0.46) < 1e-6) {
      for (const b of MM.townBuildings(town, doc, dense || MM.densePaths(doc)).buildings) {
        for (const box of buildingBoxes(b)) {
          const bottom = box.y + (Math.abs(Math.sin(box.ang)) * box.w + Math.abs(Math.cos(box.ang)) * box.h) / 2;
          dy = Math.max(dy, bottom - town.y + size * 0.68);
        }
      }
      dy = Math.min(dy, doc.height - town.y - size * 0.55);
    }
    return {
      text: upper ? (town.name || '').toUpperCase() : town.name || '', x: town.x + (town.labelDx ?? 0), y: town.y + dy,
      size, rot, condense: watercolour && st.labelFont === 'Zilla Slab' ? 0.83 : 1,
      font: st.labelFont, weight, tier,
    };
  };

  // cheap stand-ins the editor draws on the view while a village or label is dragged (no walls, grounds or grain)
  MM.drawLabelPreview = function (ctx, doc, l) { if (l.text) drawText(ctx, doc.style, l); };
  MM.drawTownPreview = function (ctx, doc, town, dense) {
    ctx.save();
    ctx.fillStyle = settlementColor(town, doc.style);
    ctx.globalAlpha = 0.9;
    for (const b of MM.townBuildings(town, doc, dense).buildings) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.ang);
      ctx.beginPath();
      ctx.rect(-b.w / 2, -b.h / 2, b.w, b.h);
      if (b.L) ctx.rect(b.L.dx - b.L.w / 2, b.L.dy - b.L.h / 2 - b.h * 0.1, b.L.w, b.L.h);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
    if (town.name) drawText(ctx, doc.style, MM.townLabel(town, doc, dense));
  };

  /* A campaign map's points (js/campaign.js): km or step badges half way along the roads, a dot for every point on the
     sheet (a ring round key towns), and the names beside them, placed clear of each other, the dots and the roads.
     look: the colours and the name lettering, so the ink look can draw them its own way. */
  const WATERCOLOUR_NET = (st) => ({ fill: st.townRed, edge: st.townDark, ink: st.labelColor, badge: 'rgba(250,246,230,0.92)', halo: st.netHalo, haloAlpha: 0.75, text: null });
  function drawNetwork(ctx, doc, dense, look) {
    const net = doc.network, C = MM.Campaign;
    if (!C || !C.isCampaign(doc) || !net || !net.nodes.length) return;
    const st = doc.style, mm = MM.PXMM, L = look || WATERCOLOUR_NET(st);
    const roads = dense.roads.filter((rd) => rd.ref.net);
    ctx.save();
    if (net.show === 'km') {
      const edges = new Map(net.edges.map((e) => [e.id, e])), size = st.netLabel * mm * 0.8;
      ctx.font = `600 ${size}px "${st.labelFont}"`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const rd of roads) {
        const e = edges.get(rd.ref.id);
        if (!e) continue;
        const half = rd.cum[rd.cum.length - 1] / 2;
        let i = 1;
        while (i < rd.cum.length - 1 && rd.cum[i] < half) i++;
        const a = rd.pts[i - 1], b = rd.pts[i], t = (half - rd.cum[i - 1]) / ((rd.cum[i] - rd.cum[i - 1]) || 1), x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        const text = e.km.toFixed(0), h = size * 1.3, w = Math.max(h, ctx.measureText(text).width + size * 0.6);
        ctx.fillStyle = L.badge; ctx.strokeStyle = L.edge; ctx.lineWidth = 0.16 * mm;
        ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = L.ink; ctx.fillText(text, x, y + size * 0.04);
      }
    }
    for (const n of net.nodes) {
      if (!C.onSheet(doc, n)) continue;
      ctx.beginPath(); ctx.arc(n.x, n.y, (n.key ? st.netKeyDot : st.netDot) * mm, 0, 7);
      ctx.fillStyle = L.fill; ctx.fill(); ctx.lineWidth = 0.24 * mm; ctx.strokeStyle = L.edge; ctx.stroke();
      if (n.key) { ctx.beginPath(); ctx.arc(n.x, n.y, st.netKeyDot * 1.6 * mm, 0, 7); ctx.lineWidth = 0.28 * mm; ctx.stroke(); }
    }
    const measure = (text, font, spacing) => { ctx.font = font; if ('letterSpacing' in ctx) ctx.letterSpacing = spacing + 'px'; return ctx.measureText(text).width; };
    const names = C.placeNames(doc, roads.map((rd) => rd.pts), measure);
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    for (const l of names) {
      if (L.text) { L.text(ctx, l); continue; }
      ctx.font = l.font;
      if ('letterSpacing' in ctx) ctx.letterSpacing = l.spacing + 'px';
      ctx.globalAlpha = L.haloAlpha; ctx.lineWidth = 0.6 * mm; ctx.strokeStyle = L.halo; ctx.strokeText(l.text, l.x, l.y);
      ctx.globalAlpha = 1; ctx.fillStyle = L.ink; ctx.fillText(l.text, l.x, l.y);
    }
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.restore();
  }

  function drawLabels(ctx, doc, names) {
    const st = doc.style;
    for (const name of names) drawText(ctx, st, name);
    for (const l of doc.labels) drawText(ctx, st, l);
  }

  /* The Paper & watercolour form's centred sliders. Each blends the base style keys between an end value at −1, the
     keys themselves at 0 (the default look, unchanged) and a richer end value at +1, linearly on each side. */
  const bipolar = (t, base, lo, hi) => {
    t = Math.max(-1, Math.min(1, Number(t) || 0));
    return t < 0 ? base + (base - lo) * t : base + (hi - base) * t;
  };
  // washIntensity: −1 = flat ground (no glazes or blooms), +1 = rich painted glazes
  function washParams(st) {
    const t = st.washIntensity, a = st.washAmount, l = st.washLum, b = st.bloom;
    return {
      amount: bipolar(t, a, 0, Math.min(1, a + 0.4)),
      lum: bipolar(t, l, 0, Math.min(1, l * 2.15)),
      bloom: bipolar(t, b, 0, Math.min(1.8, b * 1.875)),
    };
  }
  // paperAgeing: −1 = fresh sheet (no speckles or edge darkening), +1 = weathered antique paper
  function ageingParams(st) {
    const t = st.paperAgeing, sp = st.speckle, v = st.vignette;
    return { speckle: bipolar(t, sp, 0, sp * (3.0 / 1.4)), vignette: bipolar(t, v, 0, Math.min(0.85, v * 3)) };
  }

  function drawSpeckles(ctx, doc) {
    const st = doc.style, speckle = ageingParams(st).speckle;
    if (!(speckle > 0)) return;
    const rnd = MM.rng(doc.seed * 3 + 1), n = Math.floor(((doc.width * doc.height) / 2500) * speckle);
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    for (let i = 0; i < n; i++) {
      const x = rnd() * doc.width, y = rnd() * doc.height, ci = rnd();
      const col = st.speckleColors[ci < 0.6 ? 0 : ci < 0.9 ? 1 : 2];
      const rr = 0.4 + Math.pow(rnd(), 3) * 1.8;
      ctx.globalAlpha = 0.25 + rnd() * 0.5;
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.ellipse(x, y, rr, rr * (0.6 + rnd() * 0.4), rnd() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ---------- stage 3 + entry point ---------- */
  // One tapered fibre per jittered patch of paper. Hash patch coordinates so
  // changing output resolution never changes the placement or direction.
  function addFibres(field, W, H, k, seed, ts) {
    const pitch = 6.5, radius = Math.max(0.7, 0.72 * k);
    for (let j = Math.floor(-ts.y / pitch) - 1; j <= (H / k - ts.y) / pitch + 1; j++) {
      for (let i = Math.floor(-ts.x / pitch) - 1; i <= (W / k - ts.x) / pitch + 1; i++) {
        const rand = n => cellNoise(i, j, seed + n);
        const cx = ((i + 0.5 + rand(1)) * pitch + ts.x) * k;
        const cy = ((j + 0.5 + rand(2)) * pitch + ts.y) * k;
        const angle = rand(3) * 1.35, u = Math.cos(angle), v = Math.sin(angle);
        const len = (4.1 + 4.4 * rand(4)) * k, amp = rand(5) * 6.8 * Math.min(1, k);
        const bend = rand(6) * 1.2;
        const rx = len * u + radius, ry = len * Math.abs(v) + radius;
        for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(H, cy + ry); y++) {
          for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(W, cx + rx); x++) {
            const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
            const a = (dx * u + dy * v) / len;
            const b = (dy * u - dx * v) / radius + bend * (a * a - 0.25);
            field[y * W + x] += amp * Math.max(0, 1 - a * a - b * b);
          }
        }
      }
    }
  }

  // per-pixel paper grain × vignette multiplier; depends only on size, seed and two style values
  let finishCache = null;
  // keep = false (an export): the result is not cached
  function getFinish(W, H, k, seed, grain, vignette, ts, watercolour = false, keep = true) {
    const key = [W, H, k, seed, grain, vignette, ts.x, ts.y, watercolour].join(':');
    if (finishCache && finishCache.key === key) return finishCache.mul;
    const gr = getGrain(W, H, k, seed, ts, keep), gs = grain * 0.075, mul = new Float32Array(W * H);
    // Reuse the finish buffer for finer tooth. Leave terrain noise intact.
    if (watercolour && grain) {
      toothField(W, H, k / 1.65, seed + 731, mul);
      addFibres(mul, W, H, k, seed, ts);
    }
    for (let y = 0, i = 0; y < H; y++) {
      const dy = (y / H - 0.5) * 2;
      for (let x = 0; x < W; x++, i++) {
        const dx = (x / W - 0.5) * 2;
        const v = Math.max(0, Math.sqrt(dx * dx * 0.85 + dy * dy * 0.85) - 0.5);
        if (!watercolour) {
          mul[i] = (1 + gr[i] * gs) * (1 - vignette * v * v * 1.1);
          continue;
        }
        // Stronger pigment deposits in hollows, softer highlights on ridges.
        const absorption = 0.48 - 0.16 * Math.tanh(gr[i]);
        const relief = gr[i] * 0.69 + mul[i] * absorption;
        mul[i] = (1 + Math.min(1.35, relief) * gs) * (1 - vignette * v * v * 1.1);
      }
    }
    if (keep && W * H <= 16e6) finishCache = { key, mul }; // don't pin a print-size buffer in memory
    return mul;
  }
  /* The finish as canvases to composite, in place of a pass over every pixel in script. The multiplier goes above 1
     (the grain's ridges lift the paper: up to 1 + 1.35 × 0.075 × grain), which multiply cannot do, so it is split:
     the canvas itself holds min(mul, 1) (multiply), its .lift max(0, mul − 1) (a copy of the map multiplied by it,
     added back with 'lighter'), or null when nothing goes above 1. c × min(m, 1) + c × max(0, m − 1) = c × m; each
     part is rounded to 8 bits, so a pixel may differ from the exact product by a level. In-memory canvases, like the
     map they are drawn on (willReadFrequently). keep = false (an export): nothing is cached; the caller frees them. */
  const finishCanvases = new Map();
  function freeFinish(c) { if (c.lift) free(c.lift); if (c.scratch) free(c.scratch); free(c); }
  function getFinishCanvas(W, H, k, seed, grain, vignette, ts, watercolour = false, keep = true) {
    const key = [W, H, k, seed, grain, vignette, ts.x, ts.y, watercolour].join(':');
    if (keep && finishCanvases.has(key)) return finishCanvases.get(key);
    const mul = getFinish(W, H, k, seed, grain, vignette, ts, watercolour, keep), n = W * H;
    const make = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
    const c = make(), cg = c.getContext('2d', { willReadFrequently: true });
    const img = cg.createImageData(W, H), d = img.data;
    let lifts = false;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const v = Math.max(0, Math.min(255, Math.round(mul[i] * 255)));
      d[p] = d[p + 1] = d[p + 2] = v; d[p + 3] = 255;
      if (mul[i] > 1 + 0.5 / 255) lifts = true;
    }
    cg.putImageData(img, 0, 0);
    c.lift = null;
    if (lifts) {
      for (let i = 0, p = 0; i < n; i++, p += 4) d[p] = d[p + 1] = d[p + 2] = Math.max(0, Math.min(255, Math.round((mul[i] - 1) * 255)));
      c.lift = make();
      c.lift.getContext('2d', { willReadFrequently: true }).putImageData(img, 0, 0);
    }
    if (keep && n <= 16e6) {
      finishCanvases.set(key, c);
      while (finishCanvases.size > 4) { const old = finishCanvases.keys().next().value; freeFinish(finishCanvases.get(old)); finishCanvases.delete(old); }
    } else c.once = true;
    return c;
  }
  // paper grain + vignette over the finished map (an opaque W × H canvas context, identity transform)
  function applyFinish(ctx, fin, W, H) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.filter = 'none';
    let up = null;
    if (fin.lift) {
      // c × (m − 1) where the paper lifts, from the map as it is before the darkening pass
      if (!fin.scratch || fin.scratch.width !== W || fin.scratch.height !== H) {
        fin.scratch = document.createElement('canvas'); fin.scratch.width = W; fin.scratch.height = H;
      }
      up = fin.scratch;
      const ug = up.getContext('2d', { willReadFrequently: true });
      ug.globalCompositeOperation = 'copy';
      ug.drawImage(ctx.canvas, 0, 0);
      ug.globalCompositeOperation = 'multiply';
      ug.drawImage(fin.lift, 0, 0);
      ug.globalCompositeOperation = 'source-over';
    }
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(fin, 0, 0);
    if (up) { ctx.globalCompositeOperation = 'lighter'; ctx.drawImage(up, 0, 0); }
    ctx.restore();
  }
  /* Terrain cache keys. The terrain is built in two steps with different costs:
     - fields (distance fields, blurs, noise): the slow part. gkey = what they depend on.
     - painting the pixels from the fields: pkey = every other style key the terrain reads.
     Style keys in OVERLAY_KEYS are only read by the vector layers and finish drawn over the terrain (stages 2 and 3),
     so changing them leaves the terrain as it is; neither are other looks' keys (MM.lookOwning). A style key in neither list counts as a paint key: a new setting can cost a
     repaint it didn't need, but never leaves a stale terrain. */
  const TERRAIN_GEOM = ['washScale', 'hillContour', 'forestShape', 'forestSmooth', 'forestWarp', 'waterShape',
    'marshShape', 'marshWetness', 'marshPools', 'roadWidth', 'riverWidth'];
  const OVERLAY_KEYS = new Set(['grain', 'speckle', 'speckleColors', 'vignette', 'paperAgeing', 'fieldColor', 'fieldAlpha', 'parcelTints', 'parcelInk',
    'parcelPale', 'parcelTint', 'parcelTooth', 'marshColor', 'marshReed', 'marshAlpha', 'marshSpacing', 'marshTufts', 'marshVegetation', 'waterStreaks',
    'waterStreak', 'riverFill', 'riverEdge', 'riverOutline', 'worksColor', 'worksEarth', 'worksEarthAlpha', 'worksWidth', 'worksTicks',
    'worksWobble', 'worksDetail', 'fortGround', 'roadColor', 'roadAlpha', 'bridgeColor', 'bridgeEdge', 'bridgeStyle', 'townRed', 'townDark', 'wallColor',
    'buildingScale', 'townStone', 'townGlacis', 'townRampart', 'labelFont', 'labelWeight', 'labelColor', 'labelSize', 'labelSpacing',
    'labelRot', 'labelUpper', 'titleFont', 'subFont', 'gridMode', 'gridColor', 'gridAlpha', 'gridWidth', 'gridTick', 'gridHand',
    'markerFill', 'markerText', 'palette', 'areaGap', 'areaNumbers', 'areaNumberSize', 'netDot', 'netKeyDot', 'netLabel', 'netKeyLabel', 'netHalo',
    'waterBank', 'waterOutline', 'hillShape', 'hillSimplify', 'hillWobble', 'marshSmooth', 'marshWarp', 'waterSmooth', 'waterWarp', // no longer used; older maps still carry them
    'levelSmooth', 'levelWarp', 'slopeWidth']); // the old hill outline: only the ink look's ridges read the first two now
  function terrainKeys(doc) {
    const st = doc.style, g = [doc.width, doc.height, doc.hexSize, doc.orient, doc.gridOffset, doc.gridAnchor, doc.seed, doc.texShift || 0, (st.levels || []).length];
    for (const key of TERRAIN_GEOM) g.push(st[key]);
    const p = {};
    // other looks' own keys (ink*, …) and the look itself never touch the watercolour terrain
    for (const key of Object.keys(st).sort()) if (!OVERLAY_KEYS.has(key) && !TERRAIN_GEOM.includes(key) && key !== 'look' && !MM.lookOwning(key)) p[key] = st[key];
    return { gkey: JSON.stringify(g), pkey: JSON.stringify(p) };
  }
  MM.terrainKeys = terrainKeys; // for the checks

  /* opt.once: a one-off size (an export). Its terrain is drawn without the cache: nothing of it is kept afterwards,
     and the view's cached terrain and fields stay as they are. Keeping an export's terrain held hundreds of MB (a
     200 dpi A3 sheet: about 0.4 GB) and dropped the view's fields, so the next edit drew the whole map again. */
  MM.renderMap = function (doc, k, opt = {}) {
    doc = MM.Kinds.renderDoc(doc); // a map with hidden hexes: its mark sizes, converted for its hexes
    if (MM.Coast) doc = MM.Coast.renderDoc(doc); // the sea from the imported shore, in place of the water hexes it touches
    const look = MM.Kinds.lookFor(doc), out = look.render(doc, k, opt);
    // area borders and campaign networks: any look that does not place them in its own layers gets them on top
    const needsAreas = !look.drawsAreas && MM.Kinds.of(doc) === 'area';
    const needsNetwork = !look.drawsNetwork && MM.Campaign && MM.Campaign.isCampaign(doc);
    if (needsAreas || needsNetwork) {
      const ctx = out.getContext('2d');
      const styled = Object.assign({}, doc, { style: Object.assign({}, doc.style, { labelFont: look.labelFont(doc.style) }) });
      const dense = MM.densePaths(styled);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      if (needsAreas) drawAreas(ctx, styled, dense);
      if (needsNetwork) drawNetwork(ctx, styled, dense);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    return out;
  };

  /* The watercolour look (the Rivoli wash): cached raster terrain, then the vector layers and the paper finish. */
  function renderWatercolour(doc, k, opt = {}) {
    const W = Math.max(1, Math.round(doc.width * k)), H = Math.max(1, Math.round(doc.height * k));
    const { gkey, pkey } = terrainKeys(doc);
    const hexes = new Map();
    for (const key in doc.hexes) hexes.set(key, JSON.stringify(doc.hexes[key]));
    // river lines and big-river outlines are part of the terrain pixels too: key -> [json, bbox]
    const wkey = (o) => JSON.stringify([o.pts, o.size, o.taperStart, o.taperEnd, o.w0, o.w1, o.island, !!o.canal]);
    const waters = new Map();
    const pad = (o) => (o.size ?? 1.2) * doc.hexSize * 1.8 + doc.hexSize;
    for (const [pre, list] of [['r', doc.rivers], ['b', doc.bigRivers || []]])
      list.forEach((o, i) => {
        const xs = o.pts.map((p) => p[0]), ys = o.pts.map((p) => p[1]), m = pre === 'r' ? pad(o) : doc.hexSize * 0.5;
        waters.set(pre + (o.id || i), [wkey(o), { x0: Math.min(...xs) - m, y0: Math.min(...ys) - m, x1: Math.max(...xs) + m, y1: Math.max(...ys) + m }]);
      });
    if (doc.sea) waters.set('s', [doc.sea.key, doc.sea.bbox]);
    // roads too: woods and marsh keep a clear verge along them
    doc.roads.forEach((o, i) => {
      if (!o.pts.length) return;
      const xs = o.pts.map((p) => p[0]), ys = o.pts.map((p) => p[1]), m = doc.hexSize * 0.5;
      waters.set('d' + (o.id || i), [JSON.stringify([o.pts, o.w]), { x0: Math.min(...xs) - m, y0: Math.min(...ys) - m, x1: Math.max(...xs) + m, y1: Math.max(...ys) + m }]);
    });
    let tc = opt.once ? null : terrainCache.get(k), mode = 'cached';
    const t0 = performance.now();
    // hexes whose terrain changed since the cached terrain was drawn, and which layers (see terrainReach) changed
    let dirty = null;
    const layers = new Set();
    const LAYER_OF = { forest: 'forest', marsh: 'marsh', water: 'water' };
    if (tc && tc.gkey === gkey) {
      const touch = (key) => {
        const [q, r] = MM.Hex.parse(key), [cx, cy] = MM.Hex.center(q, r, doc);
        if (!dirty) dirty = { x0: cx, y0: cy, x1: cx, y1: cy };
        else { dirty.x0 = Math.min(dirty.x0, cx); dirty.y0 = Math.min(dirty.y0, cy); dirty.x1 = Math.max(dirty.x1, cx); dirty.y1 = Math.max(dirty.y1, cy); }
      };
      // the terrain reads a hex's elevation and its type (woods, marsh, lakes) and nothing else (terrainSig, hexCentres)
      const hexChange = (key, a, b) => {
        const x = a ? JSON.parse(a) : {}, y = b ? JSON.parse(b) : {};
        let hit = false;
        if ((x.e | 0) !== (y.e | 0)) { layers.add('elev'); hit = true; }
        if (x.t !== y.t) for (const t of [x.t, y.t]) if (LAYER_OF[t]) { layers.add(LAYER_OF[t]); hit = true; }
        if (hit) touch(key);
      };
      for (const [key, v] of hexes) { const o = tc.hexes.get(key); if (o !== v) hexChange(key, o, v); }
      for (const [key, o] of tc.hexes) if (!hexes.has(key)) hexChange(key, o, null);
      const box = (b) => {
        if (!dirty) dirty = { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
        else { dirty.x0 = Math.min(dirty.x0, b.x0); dirty.y0 = Math.min(dirty.y0, b.y0); dirty.x1 = Math.max(dirty.x1, b.x1); dirty.y1 = Math.max(dirty.y1, b.y1); }
      };
      // rivers, big rivers and the sea are water; roads ('d') only move the road verge field
      const old = tc.waters || new Map(), lay = (key) => layers.add(key[0] === 'd' ? 'road' : 'water');
      for (const [key, v] of waters) { const o = old.get(key); if (!o || o[0] !== v[0]) { box(v[1]); if (o) box(o[1]); lay(key); } }
      for (const [key, o] of old) if (!waters.has(key)) { box(o[1]); lay(key); }
    }
    // the cached full-size fields of the same geometry: a full render takes the unchanged layers' fields from them
    const prevFields = tc && tc.gkey === gkey && dirty ? tc.canvas.fields || null : null;
    let stale = false;
    const onlyRoad = layers.size === 1 && layers.has('road');
    if (!tc || tc.gkey !== gkey) mode = 'full';
    // colours / strengths only: paint again from the cached fields
    else if (tc.pkey !== pkey) mode = !dirty && tc.canvas.fields ? 'repaint' : 'full';
    else if (dirty) {
      if (opt.fast && !opt.once && onlyRoad) {
        // fast pass: reuse existing terrain pixels immediately and leave tc.hexes / tc.waters untouched
        // so the follow-up reconciliation pass (fast: false) still detects the exact road diff
        mode = 'fast';
        stale = true;
      } else if (tc.canvas.fields && getNoise(W, H, k, doc.seed | 0, doc.style, doc.hexSize * k, MM.Hex.texShift(doc))) mode = 'partial';
      else { const pw = patchWindow(doc, k, dirty, layers, true); mode = pw.w * pw.h < W * H * 0.65 ? 'partial' : 'full'; }
    }
    // a hex or path edit the terrain does not read (a town, a field hex): the cached terrain still holds
    if (mode === 'cached' && tc) { tc.hexes = hexes; tc.waters = waters; }
    const retire = (old) => { // a terrain canvas replaced in the cache
      if (!old || old === (tc && tc.canvas)) return;
      if (old.woods) free(old.woods);
      free(old);
    };
    if (mode === 'full' && opt.once) {
      tc = { canvas: renderTerrain(doc, k, null, null, null, { once: true }) };
      tc.canvas.fields = null;
    } else if (mode === 'full') {
      const was = tc && tc.canvas;
      tc = { gkey, pkey, hexes, waters, canvas: renderTerrain(doc, k, null, null, null, prevFields ? { changed: layers, prev: prevFields } : {}) };
      retire(was);
      if (terrainCache.size > 3) { for (const [kk, e] of terrainCache) if (kk !== k) retire(e.canvas); terrainCache.clear(); }
      terrainCache.set(k, tc);
      // fields are kept for one size at a time (memory)
      if (tc.canvas.fields) for (const [kk, e] of terrainCache) if (kk !== k) e.canvas.fields = null;
    } else if (mode === 'repaint') {
      const was = tc.canvas;
      tc.canvas = renderTerrain(doc, k, null, null, tc.canvas.fields);
      retire(was);
      tc.pkey = pkey; tc.hexes = hexes; tc.waters = waters;
    } else if (mode === 'partial') {
      renderTerrain(doc, k, tc.canvas, dirty, null, { changed: layers });
      tc.hexes = hexes; tc.waters = waters;
    }
    const t1 = performance.now();
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(tc.canvas, 0, 0);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    // how long each layer takes (stats.stages, ms), to find what makes a render slow
    const stages = [], tick = (name) => { const now = performance.now(); stages.push([name, Math.round(now - (tick.t || t1))]); tick.t = now; };
    const dense = MM.densePaths(doc);
    tick('paths');
    // field rows, parcels and marsh ink are land: they stop at the sea's shore (js/coast.js)
    ctx.save();
    if (MM.Coast) MM.Coast.clipLand(ctx, doc);
    drawFields(ctx, doc);
    if (doc.parcels && doc.parcels.length) {
      drawParcels(ctx, doc, k);
      // woods sit on top of the fields
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (tc.canvas.woods) ctx.drawImage(tc.canvas.woods, 0, 0);
      ctx.setTransform(k, 0, 0, k, 0, 0);
    }
    drawMarsh(ctx, doc, tc.canvas.marsh);
    ctx.restore(); tick('marsh');
    drawVerges(ctx, doc, dense, tc.canvas, k, W, H, !opt.once); tick('verges');
    drawFortGrounds(ctx, doc);
    drawTownGrounds(ctx, doc, dense);
    drawStreaks(ctx, doc, dense, tc.canvas.water); tick('streaks');
    drawCanals(ctx, doc, dense);
    drawRoads(ctx, doc, dense, k, W, H); tick('roads');
    drawBridges(ctx, doc, dense); tick('bridges');
    drawWorks(ctx, doc, dense);
    drawForts(ctx, doc, dense);
    drawTowns(ctx, doc, dense); tick('towns');
    const names = doc.towns.filter(t => t.name).map(t => MM.townLabel(t, doc, dense));
    drawGrid(ctx, doc, names);
    drawAreas(ctx, doc, dense); tick('areas');
    drawMarkers(ctx, doc);
    drawNetwork(ctx, doc, dense); tick('network');
    drawLabels(ctx, doc, names); tick('labels');
    drawSpeckles(ctx, doc); tick('speckles');
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // paper grain + vignette over everything (so ink and roads sit "in" the paper)
    const fin = getFinishCanvas(W, H, k, doc.seed | 0, doc.style.grain, ageingParams(doc.style).vignette, MM.Hex.texShift(doc), true, !opt.once);
    applyFinish(ctx, fin, W, H);
    if (fin.once) freeFinish(fin);
    if (opt.once) { onceGrain = null; free(tc.canvas); if (tc.canvas.woods) free(tc.canvas.woods); }
    tick('finish');
    out.stats = { terrain: t1 - t0, total: performance.now() - t0, mode, stale, stages };
    return out;
  }
  MM.defineLook('watercolour', {
    label: 'Watercolour', tip: 'Hand-painted watercolour wash (the Rivoli look)', render: renderWatercolour, seasons: true, drawsAreas: true, drawsNetwork: true,
  });

  // the cached terrain (washes, woods, water, hills; no roads, towns or names) at preview scale k, or null: the
  // campaign graph view's background, so the old network does not show under the graph
  MM.cachedTerrain = (k) => { const tc = terrainCache.get(k); return tc && tc.canvas ? tc.canvas : null; };

  /* Pieces other looks (render-staff.js, render-operational.js, render-kit.js) share with this renderer. */
  MM._render = {
    polyPath, closedDense, getFinish, getFinishCanvas, applyFinish, townWalls, townColor, settlementColor, handWork, drawCurtain, stoneRampart, townTrace, townCurtain,
    drawWorks, drawForts, drawFortGrounds, drawGrid, drawAreas, drawMarkers, drawNetwork,
  };
})();
