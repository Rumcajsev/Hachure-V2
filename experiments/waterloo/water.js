// Pass 03 · Engraved hydrography: lakes, braided rivers & islands, brooks, canals, marshes.
// Shares the Pass 01B relief and Pass 02C Fine woodland print scale (680x390, S=39).
(function () {
  const W = 680, H = 390, S = 39;
  const PAPER = '#fcfae9', INK = '#283126';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smoothstep(a, b, v) { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

  function boxSmooth(pts, r) {
    const n = pts.length;
    if (n < 3) return pts;
    const closed = Math.hypot(pts[0][0] - pts[n - 1][0], pts[0][1] - pts[n - 1][1]) < 2.2;
    const m = closed ? n - 1 : n;
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      let sx = 0, sy = 0, c = 0;
      for (let k = -r; k <= r; k++) {
        let j = i + k;
        if (closed) j = ((j % m) + m) % m;
        else if (j < 0 || j >= n) continue;
        sx += pts[j][0]; sy += pts[j][1]; c++;
      }
      out[i] = [sx / c, sy / c];
    }
    if (closed) out[n - 1] = out[0];
    return out;
  }

  // Marching squares returning ordered polylines in plate coordinates.
  function traceContours(F, gw, gh, ox, oy, step, thr, minPts = 5) {
    const adj = new Map(), segs = [], pos = new Map();
    const at = (i, j) => F[j * gw + i];
    const ip = (i0, j0, i1, j1) => {
      const a = at(i0, j0), b = at(i1, j1);
      const t = Math.abs(b - a) < 1e-6 ? 0.5 : (thr - a) / (b - a);
      return [ox + (i0 + (i1 - i0) * t) * step, oy + (j0 + (j1 - j0) * t) * step];
    };
    const link = (e, k) => { const l = adj.get(e); if (l) l.push(k); else adj.set(e, [k]); };
    for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
      const a = at(i, j) > thr, b = at(i + 1, j) > thr, c = at(i + 1, j + 1) > thr, d = at(i, j + 1) > thr;
      if (a === b && b === c && c === d) continue;
      const T = (j * gw + i) * 2, R = (j * gw + i + 1) * 2 + 1;
      const B = ((j + 1) * gw + i) * 2, L = (j * gw + i) * 2 + 1;
      const cross = [];
      if (a !== b) cross.push(T);
      if (b !== c) cross.push(R);
      if (c !== d) cross.push(B);
      if (d !== a) cross.push(L);
      let pairs;
      if (cross.length === 2) pairs = [cross];
      else {
        const mid = (at(i, j) + at(i + 1, j) + at(i + 1, j + 1) + at(i, j + 1)) * 0.25 > thr;
        pairs = mid === a ? [[T, R], [B, L]] : [[L, T], [R, B]];
      }
      const getPos = (e) => {
        if (pos.has(e)) return;
        const p = e === T ? ip(i, j, i + 1, j)
          : e === R ? ip(i + 1, j, i + 1, j + 1)
          : e === B ? ip(i, j + 1, i + 1, j + 1)
          : ip(i, j, i, j + 1);
        pos.set(e, p);
      };
      for (const [e1, e2] of pairs) {
        getPos(e1); getPos(e2);
        const idx = segs.length;
        segs.push([e1, e2]);
        link(e1, idx); link(e2, idx);
      }
    }
    const used = new Uint8Array(segs.length), lines = [];
    const walk = (e, chain) => {
      for (;;) {
        const list = adj.get(e);
        let k = -1;
        if (list) for (let u = 0; u < list.length; u++) if (!used[list[u]]) { k = list[u]; break; }
        if (k < 0) return;
        used[k] = 1;
        e = segs[k][0] === e ? segs[k][1] : segs[k][0];
        chain.push(e);
      }
    };
    for (let k = 0; k < segs.length; k++) {
      if (used[k]) continue;
      used[k] = 1;
      const fwd = [segs[k][0], segs[k][1]];
      walk(fwd[1], fwd);
      const back = [];
      walk(fwd[0], back);
      const ids = back.reverse().concat(fwd);
      if (ids.length >= minPts) lines.push(ids.map((e) => pos.get(e)));
    }
    return lines;
  }

  // Exact 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher).
  function edt1d(f, n, d, v, z) {
    let k = 0;
    v[0] = 0; z[0] = -1e20; z[1] = 1e20;
    for (let q = 1; q < n; q++) {
      let s;
      for (;;) {
        const vk = v[k];
        s = ((f[q] + q * q) - (f[vk] + vk * vk)) / (2 * q - 2 * vk);
        if (s > z[k]) break;
        k--;
      }
      k++;
      v[k] = q; z[k] = s; z[k + 1] = 1e20;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (z[k + 1] < q) k++;
      const dx = q - v[k];
      d[q] = dx * dx + f[v[k]];
    }
  }

  // Distance in grid cells from every inside pixel (F >= thr) to nearest outside pixel (F < thr).
  function insideEDT(F, gw, gh, thr = 0.5) {
    const INF = 1e12, N = Math.max(gw, gh);
    const g = new Float32Array(gw * gh);
    const f = new Float32Array(N), d = new Float32Array(N);
    const v = new Int32Array(N), z = new Float32Array(N + 1);
    for (let i = 0; i < gw * gh; i++) g[i] = F[i] >= thr ? INF : 0;
    for (let x = 0; x < gw; x++) {
      for (let y = 0; y < gh; y++) f[y] = g[y * gw + x];
      edt1d(f, gh, d, v, z);
      for (let y = 0; y < gh; y++) g[y * gw + x] = d[y];
    }
    for (let y = 0; y < gh; y++) {
      const row = y * gw;
      for (let x = 0; x < gw; x++) f[x] = g[row + x];
      edt1d(f, gw, d, v, z);
      for (let x = 0; x < gw; x++) g[row + x] = Math.sqrt(d[x]);
    }
    return g;
  }

  function makeCanvas(w, h) {
    if (typeof document !== 'undefined' && document.createElement) {
      const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
    }
    const { createCanvas } = require('@napi-rs/canvas');
    return createCanvas(w, h);
  }

  function sampleGrid(F, gw, gh, ox, oy, step, x, y) {
    const fx = clamp((x - ox) / step, 0, gw - 1.001);
    const fy = clamp((y - oy) / step, 0, gh - 1.001);
    const i = fx | 0, j = fy | 0, a = fx - i, b = fy - j, k = j * gw + i;
    return (1 - b) * ((1 - a) * F[k] + a * F[k + 1]) + b * ((1 - a) * F[k + gw] + a * F[k + gw + 1]);
  }

  // Pass 01B relief renderer over arbitrary hex cells with elevations.
  function drawRelief(g, cells, seed, excludeFn) {
    g.fillStyle = PAPER;
    g.fillRect(0, 0, W, H);
    if (!cells.some((c) => c.e > 0)) return;
    const pad = 48, step = 3, cols = Math.ceil((W + 2 * pad) / step) + 1, rows = Math.ceil((H + 2 * pad) / step) + 1;
    const noise = new MM.Perlin(seed), rand = MM.rng(seed);
    const z = new Float64Array(cols * rows), weight = new Float64Array(z.length);
    for (const { x, y, e } of cells) {
      for (let j = Math.max(0, Math.floor((y + pad - 125) / step)); j < rows && j * step < y + pad + 125; j++)
        for (let i = Math.max(0, Math.floor((x + pad - 125) / step)); i < cols && i * step < x + pad + 125; i++) {
          const u = i * step - pad - x, v = j * step - pad - y;
          const d = 0.66 * (u + 0.46 * v) ** 2 + 1.48 * (v - 0.46 * u) ** 2;
          const w = Math.exp(-d / (2 * 27 ** 2)), k = j * cols + i;
          weight[k] += w; z[k] += w * e;
        }
    }
    for (let k = 0; k < z.length; k++) z[k] /= weight[k] || 1;
    const raw = z.slice();
    for (let j = 5; j < rows - 5; j++) for (let i = 5; i < cols - 5; i++) {
      const x = i * step - pad, y = j * step - pad;
      const u = i + 3.6 * noise.noise(x / 88, y / 88), v = j + 3.6 * noise.noise(x / 88 + 18, y / 88);
      const a = u % 1, b = v % 1, k = Math.floor(u) + Math.floor(v) * cols;
      z[j * cols + i] = (1 - b) * ((1 - a) * raw[k] + a * raw[k + 1]) + b * ((1 - a) * raw[k + cols] + a * raw[k + cols + 1]);
    }
    function height(x, y) {
      const gx = clamp((x + pad) / step, 0, cols - 1.001), gy = clamp((y + pad) / step, 0, rows - 1.001);
      const i = gx | 0, j = gy | 0, k = i + j * cols, a = gx - i, b = gy - j;
      return (1 - b) * ((1 - a) * z[k] + a * z[k + 1]) + b * ((1 - a) * z[k + cols] + a * z[k + cols + 1]);
    }
    function mark(x, y) {
      if (x < -35 || y < -35 || x > W + 35 || y > H + 35) return;
      if (excludeFn && excludeFn(x, y) > 0.72) return;
      const dx = height(x - 9, y) - height(x + 9, y), dy = height(x, y - 9) - height(x, y + 9);
      const m = Math.hypot(dx, dy);
      if (m < 0.01) return;
      const a = dx / m, b = dy / m, shade = 0.5 + 0.354 * (a + b);
      const h = height(x, y);
      const bend = height(x - 14 * b, y + 14 * a) + height(x + 14 * b, y - 14 * a) - 2 * h;
      const radius = 196 * m / (18 * Math.abs(bend) + 0.001);
      const tight = Math.max(0, 1 - radius / 65);
      const half = Math.min(39, 8.2 / m) * (0.86 + 0.26 * rand()) * (1 - 0.37 * tight);
      const lo = Math.min(half, bend < 0 ? 0.46 * radius : radius * 0.89);
      const hi = Math.min(half, bend > 0 ? 0.46 * radius : radius * 0.89);
      const gain = (0.87 + 0.84 * shade) * (0.92 + 0.16 * rand()) * (1 - 0.83 * tight * (1 - shade));
      const curve = 5.5 * noise.noise(x / 54, y / 54);
      for (const sign of [-1, 1]) {
        let length = (sign < 0 ? lo : hi) * (0.92 + 0.16 * rand());
        for (let d = 3; d < length; d += 2) {
          const px = x + a * sign * d, py = y + b * sign * d;
          const level = height(px, py);
          if (Math.abs(level - h) > 0.47 || sign * (level - h) > 0.01 || (excludeFn && excludeFn(px, py) > 0.45)) {
            length = d; break;
          }
        }
        for (let t = 0; t < length;) {
          const f = 1 - t / length;
          const end = Math.min(length, t + 1.5 + (3 + rand() * 7) * f);
          g.lineWidth = gain * (0.34 + 0.70 * f ** 0.72);
          g.strokeStyle = 'rgba(35,47,38,' + (0.07 + 0.89 * f ** 0.8) + ')';
          g.beginPath();
          const n = Math.ceil((end - t) / 1.4);
          for (let i = 0; i <= n; i++) {
            const s = sign * (t + (end - t) * i / n);
            const off = curve * (s / half) ** 2 + (rand() - 0.5) * 0.51;
            g.lineTo(x + a * s - b * off, y + b * s + a * off);
          }
          g.stroke();
          t = end + 0.28 + rand() * (1.55 - f);
        }
      }
    }
    for (let level = 0.5; level < 5; level++) {
      const lines = traceContours(z, cols, rows, -pad, -pad, step, level, 2);
      for (const pts of lines) {
        let rest = rand() * 4;
        for (let i = 0; i < pts.length - 1; i++) {
          const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], len = Math.hypot(dx, dy);
          while (rest < len) {
            mark(pts[i][0] + dx * rest / len, pts[i][1] + dy * rest / len);
            rest += 4.65 + 0.65 * rand();
          }
          rest -= len;
        }
      }
    }
  }

  // Pass 02C Fine (75%) mixed copperplate woodland, respecting water/marsh clearances.
  function drawWoods(g, forestCells, seed, clearFn) {
    if (!forestCells.length) return;
    const rng = MM.rng(seed + 1852), noise = new MM.Perlin(seed + 1838);
    const scale = 0.75, weight = scale ** -0.36;
    const trees = [], bins = new Map();
    for (let i = 0; i < 9500; i++) {
      const x = 10 + rng() * (W - 20), y = 10 + rng() * (H - 20);
      const edge = 34 + 12 * noise.noise(x / 40 + 17, y / 36);
      if (!forestCells.some((p) => (x - p.x) ** 2 + (y - p.y) ** 2 < edge ** 2)) continue;
      if (clearFn && clearFn(x, y)) continue;
      const density = noise.noise(x / 54, y / 54) + 0.45 * noise.noise(x / 19, y / 19);
      if (density < -0.30 || rng() > 0.50 + density) continue;
      const small = rng() < 0.16, size = (small ? 0.47 : 1) * (0.78 + 0.46 * rng());
      const key = Math.floor(x / 18) + 45 * Math.floor(y / 18);
      const spacing = 10.5 * scale;
      let blocked = false;
      for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        const grp = bins.get(key + j * 45 + k);
        if (grp && grp.some((p) => Math.hypot(x - p.x, y - p.y) < spacing * (size + p.size) * 0.52)) blocked = true;
      }
      if (blocked) continue;
      const t = { x, y, size, small, seed: i + 845 + seed };
      trees.push(t);
      if (!bins.has(key)) bins.set(key, []);
      bins.get(key).push(t);
    }
    g.save();
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const t of trees.sort((a, b) => a.y - b.y)) {
      const r = MM.rng(t.seed), variety = MM.rng(t.seed * 97);
      const pine = !t.small && variety() < 0.095 + 0.16 * noise.noise(t.x / 63, t.y / 63 + 5);
      g.save(); g.translate(t.x, t.y); g.scale(t.size * scale, t.size * scale);
      g.strokeStyle = INK; g.fillStyle = INK;
      const line = (x0, y0, x1, y1, w = 0.8) => {
        g.lineWidth = w * weight; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      };
      if (t.small) {
        for (let j = 0; j < 3; j++) {
          g.beginPath(); g.lineWidth = 1.3;
          g.arc((j - 1) * 3, 1 - r() * 3, 1.5 + r() * 1.6, 2.7, 6.6); g.stroke();
        }
        line(-3, 3, 5, 3.3, 0.95);
        g.restore(); continue;
      }
      for (let j = 0; j < 2; j++) line(-1 + r(), 6 + j * 1.35, (3 + r() * 4 - j) * scale, 6.1 + j * 1.35, 0.42 + r() * 0.30);
      line(0, 6, 0.45, -2, 1.05 * Math.sqrt(scale)); line(0, 5, -2, 2, 0.72);
      if (pine) {
        g.scale(0.78 + 0.18 * r(), 0.92 + 0.25 * r());
        line(0, -8, 0, 5, 1.05);
        for (let i = 0; i < 8; i++) for (const s of [-1, 1]) {
          const y = -7 + i * 1.35;
          line(0, y, s * (0.7 + i * 0.56) * (0.7 + 0.5 * r()), y + 1.6 + r(), 0.65 + r() * 0.5);
        }
      } else {
        g.translate(0, -1.8);
        g.rotate((r() - 0.5) * 0.54);
        g.scale(0.86 + 0.38 * r(), 0.78 + 0.38 * r());
        const n = 4 + Math.floor(5 * r()), phase = r() * 6.28, R = 5.25;
        const pts = [];
        for (let i = 0; i < n; i++) {
          const a = i * 2 * Math.PI / n + phase, d = R * (0.61 + 0.36 * r());
          pts.push([d * Math.cos(a), d * Math.sin(a) * 0.87]);
        }
        g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
        for (let i = 0; i < n; i++) {
          const a = (i + 0.5) * 2 * Math.PI / n + phase, d = R * (1.34 + 0.42 * r());
          g.quadraticCurveTo(d * Math.cos(a), d * Math.sin(a) * 0.91, pts[(i + 1) % n][0], pts[(i + 1) % n][1]);
        }
        g.fillStyle = PAPER; g.fill(); g.lineWidth = 1.04 * weight; g.stroke();
        g.fillStyle = INK;
        for (let i = 0; i < 7; i++) {
          const a = -0.55 + i * 0.45, d = 3.45 + r() * 0.8;
          const px = d * Math.cos(a), py = d * Math.sin(a) * 0.84;
          line(px, py, px - 1.4, py - 1.5 * r(), 0.76 + 0.48 * variety());
        }
        for (let i = 0; i < 3; i++) line(r() * 4 - 3, r() * 3 - 3, r() * 3 - 1, r() * 2 - 1, 0.6);
      }
      g.restore();
    }
    g.restore();
  }

  // Build dense river polyline + tapered widths (matching MM.densePaths).
  function densifyRiver(rv, organic = false, seed = 0) {
    const pts = rv.canal ? MM.densify(rv.pts, 3) : MM.smoothPath(rv.pts, 2.5);
    const cum = MM.cumLen(pts), tot = cum[cum.length - 1] || 1;
    const full = (rv.size || 0.25) * Math.sqrt(3) * S;
    const L = Math.min(S * 3.5, tot * 0.45);
    const taper = (c) => Math.pow(Math.min(1, c / L), 0.78);
    const wNoise = organic && !rv.canal ? new MM.Perlin(seed + 773) : null;
    const widths = cum.map((c, i) => {
      let w = full * (rv.taperStart ? taper(c) : 1) * (rv.taperEnd ? taper(tot - c) : 1);
      if (wNoise && w >= 4.0) {
        // Organic river width modulation: pinches at riffles, swells slightly on bends & shoals.
        let bend = 0;
        if (i > 2 && i < pts.length - 3) {
          const ax = pts[i][0] - pts[i - 3][0], ay = pts[i][1] - pts[i - 3][1];
          const bx = pts[i + 3][0] - pts[i][0], by = pts[i + 3][1] - pts[i][1];
          const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
          bend = Math.max(0, 1 - (ax * bx + ay * by) / (la * lb));
        }
        const mod = 1 + 0.24 * wNoise.noise(c / 48, full * 0.13) + 0.12 * wNoise.noise(c / 19, full * 0.37) + 0.22 * Math.min(0.6, bend);
        w *= clamp(mod, 0.68, 1.42);
      }
      return w;
    });
    return { ref: rv, pts, cum, widths, full };
  }

  // Build the 5 hydrography specimens at shared print scale.
  function buildScene(sceneIndex) {
    const grid = { width: W, height: H, hexSize: S, gridOffset: { x: 340, y: 195 } };
    const cells = MM.Hex.cover(grid, 4).map(([q, r]) => {
      const [x, y] = MM.Hex.center(q, r, grid);
      return { q, r, x, y, e: 0, t: null };
    });
    const scene = { cells, rivers: [], bigRivers: [], canals: [], seed: 1850 + sceneIndex * 37, title: '' };

    if (sceneIndex === 0) {
      // 01 · Lake & peninsula (multi-hex lake with cove, headland, islet, hillside north shore & woods)
      scene.title = 'Lake & peninsula';
      for (const c of cells) {
        const u = c.x - 355, v = c.y - 210;
        const pen = Math.hypot((u - 48) / 1.45, v + 32) < 58;
        const lake = (Math.hypot((u + 25) / 1.85, (v - 10) / 1.12) < 138 || Math.hypot((u - 125) / 1.15, (v + 35) / 1.05) < 92) && !pen;
        if (lake) { c.t = 'water'; c.e = 0; }
        else {
          const hill = Math.hypot((c.x - 165) / 2.2, c.y - 45 + 0.14 * (c.x - 165));
          c.e = +(hill < 145) + +(hill < 80);
          if (!c.t && Math.hypot((c.x - 535) / 1.2, c.y - 105) < 88) c.t = 'forest';
        }
      }
      // Small rocky islet in the western basin
      scene.bigRivers.push({
        island: true,
        pts: [[245, 224], [262, 212], [282, 219], [288, 236], [271, 246], [248, 241]]
      });
      // Inlet stream from northern hillside
      scene.rivers.push({
        size: 0.08, taperStart: true,
        pts: [[148, -35], [168, 28], [184, 72], [218, 108], [248, 140]]
      });
    } else if (sceneIndex === 1) {
      // 02 · Braided river & islands (Siegfriedkarte Klingnau inspired)
      scene.title = 'Braided river & islands';
      for (const c of cells) {
        const distHill = Math.hypot((c.x - 595) / 1.25, c.y - 95);
        c.e = +(distHill < 145) + +(distHill < 78);
        if (c.x < 120 && c.y > 235) c.t = 'forest';
      }
      // Wide braided river sweeping NW -> SE
      scene.bigRivers.push({
        island: false,
        pts: [
          [-60, 18], [55, 42], [178, 86], [308, 128], [442, 178], [558, 266], [695, 365],
          [735, 435], [565, 445], [445, 385], [326, 304], [210, 232], [92, 184], [-60, 152]
        ]
      });
      // Large wooded island in main braid
      scene.bigRivers.push({
        island: true,
        pts: [[202, 156], [272, 152], [352, 198], [392, 264], [358, 284], [292, 250], [226, 206]]
      });
      // Narrow upstream shoal island
      scene.bigRivers.push({
        island: true,
        pts: [[68, 92], [116, 98], [156, 120], [142, 134], [96, 122], [62, 106]]
      });
      // Compact downstream islet creating tight channel split
      scene.bigRivers.push({
        island: true,
        pts: [[442, 256], [492, 282], [526, 326], [504, 344], [462, 314], [434, 276]]
      });
      // Wooded island cells (tagged for trees inside the big island)
      scene.islandForest = [{ x: 282, y: 204 }, { x: 325, y: 230 }];
      // Side brook winding down from NE ridge
      scene.rivers.push({
        size: 0.055, taperStart: true,
        pts: [[632, -20], [596, 36], [568, 72], [526, 94], [504, 134], [464, 158], [430, 188], [398, 212]]
      });
    } else if (sceneIndex === 2) {
      // 03 · Natural river, tapered brook & straight canal
      scene.title = 'River, brook & canal';
      for (const c of cells) {
        const h1 = Math.hypot((c.x - 135) / 1.65, c.y - 72);
        const h2 = Math.hypot((c.x - 535) / 1.5, c.y - 335);
        c.e = +(h1 < 135) + +(h1 < 68) + +(h2 < 110);
        if (c.x > 460 && c.y < 110) c.t = 'forest';
      }
      // Natural meandering river
      scene.rivers.push({
        size: 0.28,
        pts: [[-45, 252], [42, 240], [128, 272], [224, 294], [308, 246], [378, 178], [456, 148], [552, 164], [634, 132], [735, 112]]
      });
      // Tapered brook winding down from NW hills into river
      scene.rivers.push({
        size: 0.068, taperStart: true,
        pts: [[46, -18], [76, 36], [126, 74], [142, 128], [188, 162], [206, 212], [250, 244], [276, 268]]
      });
      // Second fine tributary stream winding from NE woods into river (clear of canal)
      scene.rivers.push({
        size: 0.044, taperStart: true,
        pts: [[414, -18], [404, 34], [432, 74], [418, 114], [442, 148]]
      });
      // Engineered straight canal with crisp dogleg & side branch
      scene.canals.push({
        canal: true, size: 0.165,
        pts: [[-45, 342], [198, 342], [358, 342], [492, 238], [735, 238]]
      });
      scene.canals.push({
        canal: true, size: 0.095,
        pts: [[358, 342], [426, 420]]
      });
    } else if (sceneIndex === 3) {
      // 04 · Riverbank marsh beside hillside & woods
      scene.title = 'Riverbank marsh';
      for (const c of cells) {
        const slope = c.y - (132 + 28 * Math.sin((c.x - 120) / 115) - 0.11 * (c.x - 340));
        c.e = slope < 0 ? (slope < -64 ? 2 : 1) : 0;
        if (c.e === 0 && c.x > 110 && c.x < 565 && c.y > 142 && c.y < 332) {
          const d = Math.hypot((c.x - 335) / 1.95, (c.y - 236) / 1.05);
          if (d < 105) c.t = 'marsh';
        }
        if (c.e >= 1 && c.x > 425 && c.y < 148) c.t = 'forest';
        if (c.e === 0 && c.x < 128 && c.y > 250) c.t = 'forest';
      }
      // Winding floodplain river skirting the marsh
      scene.rivers.push({
        size: 0.24,
        pts: [[-45, 306], [62, 294], [156, 258], [238, 286], [336, 326], [442, 314], [526, 260], [608, 246], [735, 272]]
      });
      // Winding drainage brook trickling from hillside into marsh
      scene.rivers.push({
        size: 0.048, taperStart: true, taperEnd: true,
        pts: [[212, 12], [236, 56], [228, 102], [262, 138], [278, 184]]
      });
    } else {
      // 05 · Real Rivoli river valley (seed 1797) + floodplain marsh pocket & east grove
      scene.title = 'Rivoli river valley';
      const doc = MM.generateMap(MM.newDoc(), 1797);
      const origin = [1085, 650], kScale = S / doc.hexSize;
      for (const c of cells) {
        const mx = origin[0] + (c.x - 340) / kScale, my = origin[1] + (c.y - 195) / kScale;
        const key = MM.Hex.key(...MM.Hex.fromPixel(mx, my, doc));
        const h = doc.hexes[key];
        c.e = h ? (h.e | 0) : 0;
        c.t = h?.t || null;
        // Realistic floodplain marsh in the level-0 bend & small wood on NE ridge
        if (c.e === 0 && !c.t && Math.hypot((c.x - 255) / 1.45, c.y - 235) < 82) c.t = 'marsh';
        if (c.e >= 1 && Math.hypot((c.x - 565) / 1.25, c.y - 108) < 78) c.t = 'forest';
      }
      for (const rv of doc.rivers) {
        const pts = rv.pts.map(([mx, my]) => [340 + (mx - origin[0]) * kScale, 195 + (my - origin[1]) * kScale]);
        scene.rivers.push({ size: rv.size || 0.3, pts });
      }
      // Tributary brook winding from the western ridge into Rivoli's river
      scene.rivers.push({
        size: 0.056, taperStart: true,
        pts: [[38, 74], [94, 98], [148, 126], [202, 114], [248, 122], [298, 108]]
      });
    }
    return scene;
  }

  // Build unified smooth water field + exact EDT on a padded 1 px grid.
  function buildWaterFields(scene, handEngraved = false) {
    const pad = 54, gw = W + 2 * pad, gh = H + 2 * pad, ox = -pad, oy = -pad;
    const noise = new MM.Perlin(scene.seed + 71);
    const waterHexes = scene.cells.filter((c) => c.t === 'water');
    const F = new Float32Array(gw * gh);

    // 1. Rasterize water hexes & organic-warp shoreline so lakes never look hexagonal.
    if (waterHexes.length) {
      const c = makeCanvas(gw, gh), x = c.getContext('2d', { willReadFrequently: true });
      x.translate(-ox, -oy);
      x.fillStyle = '#fff';
      for (const h of waterHexes) {
        const pts = MM.Hex.corners(h.x, h.y, S * 1.03);
        x.beginPath(); pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
        x.closePath(); x.fill();
      }
      const d = x.getImageData(0, 0, gw, gh).data;
      for (let i = 0; i < F.length; i++) F[i] = d[i * 4 + 3] / 255;
      MM.blur(F, gw, gh, 13, 3);
      for (let j = 0, i = 0; j < gh; j++) for (let u = 0; u < gw; u++, i++) {
        if (F[i] < 0.02 || F[i] > 0.995) continue;
        const px = ox + u, py = oy + j;
        F[i] += 0.24 * noise.fbm(px / 52, py / 52, 2) + 0.08 * noise.noise(px / 17, py / 17);
      }
      MM.blur(F, gw, gh, handEngraved ? 1.5 : 2.2, 2);
    }

    // 2. Rasterize bigRivers (water polygons, then cut out islands) with gentle edge antialiasing.
    const bigWater = scene.bigRivers.filter((b) => !b.island);
    const islands = scene.bigRivers.filter((b) => b.island);
    if (bigWater.length) {
      const c = makeCanvas(gw, gh), x = c.getContext('2d', { willReadFrequently: true });
      x.translate(-ox, -oy); x.fillStyle = '#fff';
      for (const b of bigWater) {
        const p = MM.closedSmooth(b.pts, 3);
        x.beginPath(); p.forEach((q, i) => (i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]))); x.closePath(); x.fill();
      }
      const d = x.getImageData(0, 0, gw, gh).data;
      const B = new Float32Array(gw * gh);
      for (let i = 0; i < B.length; i++) B[i] = d[i * 4 + 3] / 255;
      MM.blur(B, gw, gh, 2.0, 2);
      for (let i = 0; i < F.length; i++) if (B[i] > F[i]) F[i] = B[i];
    }

    // 3. Natural rivers: merge wide sections (>= 4.4 px) into unified water field; keep narrow brooks separate.
    const denseRivers = scene.rivers.map((rv, idx) => densifyRiver(rv, handEngraved, scene.seed + idx * 97));
    const wideRivers = denseRivers.filter((rv) => Math.max(...rv.widths) >= 4.4);
    if (wideRivers.length) {
      const c = makeCanvas(gw, gh), x = c.getContext('2d', { willReadFrequently: true });
      x.translate(-ox, -oy); x.strokeStyle = '#fff'; x.lineCap = 'round'; x.lineJoin = 'round';
      for (const rv of wideRivers) {
        for (let i = 0; i < rv.pts.length - 1; i++) {
          const w = (rv.widths[i] + rv.widths[i + 1]) * 0.5;
          if (w < 4.4) continue;
          x.lineWidth = w;
          x.beginPath(); x.moveTo(rv.pts[i][0], rv.pts[i][1]); x.lineTo(rv.pts[i + 1][0], rv.pts[i + 1][1]); x.stroke();
        }
      }
      const d = x.getImageData(0, 0, gw, gh).data;
      const R = new Float32Array(gw * gh);
      for (let i = 0; i < R.length; i++) R[i] = d[i * 4 + 3] / 255;
      MM.blur(R, gw, gh, 1.4, 2);
      for (let i = 0; i < F.length; i++) if (R[i] > F[i]) F[i] = R[i];
    }

    // 4. Cut out islands cleanly from the combined water field.
    let islandMask = null;
    if (islands.length) {
      const c = makeCanvas(gw, gh), x = c.getContext('2d', { willReadFrequently: true });
      x.translate(-ox, -oy); x.fillStyle = '#fff';
      for (const b of islands) {
        // For hand-engraved pass, slightly sharpen upstream/downstream island spits instead of round jellybeans.
        const p = handEngraved ? MM.closedSmooth(b.pts, 2.0) : MM.closedSmooth(b.pts, 2.5);
        x.beginPath(); p.forEach((q, i) => (i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]))); x.closePath(); x.fill();
      }
      const d = x.getImageData(0, 0, gw, gh).data;
      const I = new Float32Array(gw * gh);
      for (let i = 0; i < I.length; i++) I[i] = d[i * 4 + 3] / 255;
      MM.blur(I, gw, gh, 1.4, 2);
      if (handEngraved) {
        const iNoise = new MM.Perlin(scene.seed + 409);
        for (let j = 0, i = 0; j < gh; j++) for (let u = 0; u < gw; u++, i++) {
          if (I[i] < 0.04 || I[i] > 0.96) continue;
          const px = ox + u, py = oy + j;
          I[i] = clamp(I[i] + 0.17 * iNoise.noise(px / 19, py / 19) + 0.09 * iNoise.noise(px / 8.5, py / 8.5), 0, 1);
        }
        MM.blur(I, gw, gh, 0.7, 1);
        islandMask = I;
      }
      for (let i = 0; i < F.length; i++) F[i] = Math.min(F[i], 1 - I[i]);
    }

    // 5. Hand-engraved micro-irregular shoreline perturbation (breaks smooth metaball / hose edges).
    if (handEngraved) {
      const nMed = new MM.Perlin(scene.seed + 223), nFine = new MM.Perlin(scene.seed + 601);
      for (let j = 0, i = 0; j < gh; j++) for (let u = 0; u < gw; u++, i++) {
        if (F[i] < 0.05 || F[i] > 0.95) continue;
        const px = ox + u, py = oy + j;
        const env = 4 * F[i] * (1 - F[i]);
        F[i] = clamp(F[i] + env * (0.14 * nMed.noise(px / 23, py / 23) + 0.095 * nFine.noise(px / 9.2, py / 9.2)), 0, 1);
      }
      MM.blur(F, gw, gh, 0.75, 1);
    }

    // Clamp padded margin to edge values so exiting rivers/lakes don't create fake frame shorelines.
    const m = 4;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      if (i < m || i >= gw - m || j < m || j >= gh - m) {
        const ci = clamp(i, m, gw - m - 1), cj = clamp(j, m, gh - m - 1);
        F[j * gw + i] = F[cj * gw + ci];
      }
    }

    // Exact inside EDT + distance-adaptive smoothing so near-shore ripples hug coves
    // while deep lake ripples round off medial-axis kinks smoothly (like Dufourkarte Brienz).
    const D = insideEDT(F, gw, gh, 0.5);
    const Dnear = D.slice(), Dfar = D.slice();
    MM.blur(Dnear, gw, gh, 1.4, 2);
    MM.blur(Dfar, gw, gh, 7.2, 3);
    const Dsmooth = new Float32Array(D.length);
    for (let i = 0; i < D.length; i++) {
      if (F[i] < 0.5) { Dsmooth[i] = 0; continue; }
      const t = smoothstep(5, 22, D[i]);
      Dsmooth[i] = Dnear[i] * (1 - t) + Dfar[i] * t;
    }

    // For Pass 03B: slightly non-uniform ripple field + distance gradient magnitude for medial-axis feathering.
    let Dengraved = Dsmooth, Dgrad = null, islandDist = null;
    if (handEngraved) {
      const rN1 = new MM.Perlin(scene.seed + 881), rN2 = new MM.Perlin(scene.seed + 997);
      Dengraved = new Float32Array(D.length);
      Dgrad = new Float32Array(D.length);
      for (let j = 1; j < gh - 1; j++) for (let i = 1; i < gw - 1; i++) {
        const k = j * gw + i;
        if (F[k] < 0.5) continue;
        const px = ox + i, py = oy + j;
        const warp = smoothstep(0.6, 5.0, D[k]) * (0.72 * rN1.noise(px / 32, py / 32) + 0.36 * rN2.noise(px / 13, py / 13));
        Dengraved[k] = Math.max(0.01, Dsmooth[k] + warp);
        // Gradient magnitude of unwarped Dsmooth drops sharply on medial axes & bullseye corners.
        const gx = (Dsmooth[k + 1] - Dsmooth[k - 1]) * 0.5;
        const gy = (Dsmooth[k + gw] - Dsmooth[k - gw]) * 0.5;
        Dgrad[k] = Math.hypot(gx, gy);
      }
      if (islandMask) islandDist = insideEDT(islandMask, gw, gh, 0.5);
    }

    return { F, D, Dsmooth, Dengraved, Dgrad, islandMask, islandDist, gw, gh, ox, oy, denseRivers, denseCanals: scene.canals.map((rv) => densifyRiver(rv, false)) };
  }

  // Build organic marsh field + elongated open marsh pools.
  function buildMarshField(scene, wf) {
    const marshHexes = scene.cells.filter((c) => c.t === 'marsh');
    if (!marshHexes.length) return null;
    const { gw, gh, ox, oy } = wf;
    const noise = new MM.Perlin(scene.seed + 313);
    const c = makeCanvas(gw, gh), x = c.getContext('2d', { willReadFrequently: true });
    x.translate(-ox, -oy); x.fillStyle = '#fff';
    for (const h of marshHexes) {
      const pts = MM.Hex.corners(h.x, h.y, S * 1.03);
      x.beginPath(); pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
      x.closePath(); x.fill();
    }
    const d = x.getImageData(0, 0, gw, gh).data;
    const M = new Float32Array(gw * gh);
    for (let i = 0; i < M.length; i++) M[i] = d[i * 4 + 3] / 255;
    MM.blur(M, gw, gh, 14, 3);
    for (let j = 0, i = 0; j < gh; j++) for (let u = 0; u < gw; u++, i++) {
      if (M[i] < 0.02) continue;
      const px = ox + u, py = oy + j;
      M[i] += 0.28 * noise.fbm(px / 44, py / 44, 2) + 0.09 * noise.noise(px / 14, py / 14);
      // Keep marsh cleanly out of open water + bank buffer
      if (wf.F[i] > 0.25) M[i] = 0;
    }
    MM.blur(M, gw, gh, 2, 2);
    const MD = insideEDT(M, gw, gh, 0.5);

    // Horizontally elongated organic marsh pools inside deep marsh interiors.
    const P = new Float32Array(gw * gh);
    const pNoise = new MM.Perlin(scene.seed + 523);
    for (let j = 0, i = 0; j < gh; j++) for (let u = 0; u < gw; u++, i++) {
      if (MD[i] < 13) continue;
      const px = ox + u, py = oy + j;
      const v = pNoise.noise(px / 54, py / 21) + 0.30 * pNoise.noise(px / 22, py / 11);
      const env = smoothstep(13, 28, MD[i]);
      if (v * env > 0.26) P[i] = clamp((v * env - 0.26) / 0.14, 0, 1);
    }
    MM.blur(P, gw, gh, 2.2, 2);
    const PD = insideEDT(P, gw, gh, 0.5);
    return { M, MD, P, PD, gw, gh, ox, oy };
  }

  // Compute signed bank shadow factor in [-1, 1]: +1 means land is to NW of water (casts shadow onto water).
  function bankShadow(wf, x, y) {
    const { F, gw, gh, ox, oy } = wf;
    const gx = sampleGrid(F, gw, gh, ox, oy, 1, x + 2, y) - sampleGrid(F, gw, gh, ox, oy, 1, x - 2, y);
    const gy = sampleGrid(F, gw, gh, ox, oy, 1, x, y + 2) - sampleGrid(F, gw, gh, ox, oy, 1, x, y - 2);
    const m = Math.hypot(gx, gy) + 1e-5;
    return (gx * 0.7071 + gy * 0.7071) / m;
  }

  function strokePolyline(g, pts) {
    g.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) g.moveTo(pts[i][0], pts[i][1]);
      else g.lineTo(pts[i][0], pts[i][1]);
    }
    g.stroke();
  }

  // Stroke polyline with subtle hand-engraved weight/alpha modulation (and optional NW bank shadow).
  function strokeEngraved(g, pts, baseW, baseAlpha, wf, shadowStrength, noise, breakProb = 0) {
    if (pts.length < 2) return;
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (shadowStrength === 0 && breakProb === 0) {
      g.lineWidth = baseW;
      g.strokeStyle = 'rgba(38,47,38,' + baseAlpha.toFixed(3) + ')';
      strokePolyline(g, pts);
      return;
    }
    const stride = 2;
    for (let i = 0; i < pts.length - 1; i += stride) {
      const j = Math.min(pts.length - 1, i + stride);
      const mx = (pts[i][0] + pts[j][0]) * 0.5, my = (pts[i][1] + pts[j][1]) * 0.5;
      if (breakProb > 0 && noise.noise(mx / 11, my / 11) > 0.62 - breakProb) continue;
      let w = baseW, a = baseAlpha;
      if (shadowStrength > 0 && wf) {
        const sh = bankShadow(wf, mx, my); // +1 = NW bank shadow, -1 = SE sunlit bank
        const t = smoothstep(-0.35, 0.85, sh);
        w = baseW * (0.76 + (0.24 + 0.92 * shadowStrength) * t);
        a = clamp(baseAlpha * (0.72 + (0.28 + 0.35 * shadowStrength) * t), 0.12, 0.98);
      } else {
        const n = noise.noise(mx / 26, my / 26);
        w = baseW * (0.92 + 0.16 * n);
      }
      g.lineWidth = w;
      g.strokeStyle = 'rgba(36,45,36,' + a.toFixed(3) + ')';
      g.beginPath();
      g.moveTo(pts[i][0], pts[i][1]);
      for (let u = i + 1; u <= j; u++) g.lineTo(pts[u][0], pts[u][1]);
      g.stroke();
    }
  }

  // Hand-engraved burin stroke for Pass 03B: organic pressure breath, subtle tremor,
  // medial-axis feathering (breaks cleanly at channel midlines), and natural burin lifts.
  function strokeBurin(g, pts, baseW, baseAlpha, wf, opts) {
    if (pts.length < 2) return;
    const { shadow = 0, medial = 0, lift = 0, wobble = 0.24, noise, liftNoise } = opts;
    const { Dgrad, gw, gh, ox, oy } = wf;
    g.lineCap = 'round'; g.lineJoin = 'round';

    // Apply subtle coherent perpendicular tremor so ripples never look CAD-drawn.
    const jPts = new Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
      const dx = next[0] - prev[0], dy = next[1] - prev[1], len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const off = wobble * (0.65 * noise.noise(pts[i][0] / 14, pts[i][1] / 14) + 0.35 * noise.noise(pts[i][0] / 6.5, pts[i][1] / 6.5));
      jPts[i] = [pts[i][0] + nx * off, pts[i][1] + ny * off];
    }

    const stride = 2;
    for (let i = 0; i < jPts.length - 1; i += stride) {
      const j = Math.min(jPts.length - 1, i + stride);
      const mx = (jPts[i][0] + jPts[j][0]) * 0.5, my = (jPts[i][1] + jPts[j][1]) * 0.5;

      // Medial-axis fade: drops smoothly to 0 where opposing bank ripples collide!
      let mFade = 1;
      if (medial > 0 && Dgrad) {
        const gm = sampleGrid(Dgrad, gw, gh, ox, oy, 1, mx, my);
        mFade = 1 - medial + medial * smoothstep(0.56, 0.88, gm);
        if (mFade < 0.08) continue;
      }

      // Natural burin lift / dry-burin feathering on deeper ripples.
      let lFade = 1;
      if (lift > 0 && liftNoise) {
        const lv = liftNoise.noise(mx / 26, my / 26) + 0.4 * liftNoise.noise(mx / 10, my / 10);
        lFade = smoothstep(-0.62 + lift * 0.95, -0.10 + lift * 0.95, lv);
        if (lFade < 0.08) continue;
      }

      const press = 0.82 + 0.38 * (0.5 + 0.5 * noise.noise(mx / 17 + 4, my / 17 - 2));
      let w = baseW * press, a = baseAlpha;
      if (shadow > 0) {
        const sh = bankShadow(wf, mx, my);
        const t = smoothstep(-0.35, 0.85, sh);
        w = baseW * press * (0.80 + (0.20 + 0.70 * shadow) * t);
        a = clamp(baseAlpha * (0.76 + (0.24 + 0.28 * shadow) * t), 0.10, 0.96);
      }

      const eff = mFade * lFade;
      g.lineWidth = Math.max(0.28, w * (0.52 + 0.48 * eff));
      g.strokeStyle = 'rgba(35,44,35,' + (a * eff).toFixed(3) + ')';
      g.beginPath();
      g.moveTo(jPts[i][0], jPts[i][1]);
      for (let u = i + 1; u <= j; u++) g.lineTo(jPts[u][0], jPts[u][1]);
      g.stroke();
    }
  }

  // Draw unified lakes, big rivers, islands, and wide rivers in treatment 0 (A), 1 (B), 2 (C), or 3 (Pass 03B).
  function drawWaterBodies(g, wf, variant, seed) {
    const { F, Dsmooth, Dengraved, islandDist, gw, gh, ox, oy } = wf;
    const noise = new MM.Perlin(seed + 909);
    const liftNoise = new MM.Perlin(seed + 1433);
    const hand = variant === 3;

    // 1. Knock out underlying hachures cleanly with paper inside water + tiny 1px bank collar.
    const shores = traceContours(F, gw, gh, ox, oy, 1, 0.5, 6).map((l) => boxSmooth(l, hand ? 1 : 1));
    if (!shores.length) return;
    g.save();
    g.fillStyle = PAPER;
    g.beginPath();
    for (const l of shores) {
      l.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
      g.closePath();
    }
    g.fill('evenodd');
    // Subtle paper collar on bank so hachure tips don't collide darkly with shoreline ink.
    g.strokeStyle = PAPER;
    g.lineWidth = 2.2;
    g.lineJoin = 'round';
    g.stroke();
    g.restore();

    // 2. Determine concentric ripple distances & styling per treatment.
    const field = hand ? Dengraved : Dsmooth;
    let maxD = 0;
    for (let i = 0; i < field.length; i++) if (field[i] > maxD) maxD = field[i];
    const ripples = [];
    if (variant === 0) {
      // A · Coastal fringe (restrained Waterloo / Wildkarte feel): 4 delicately fading bank ripples.
      const dists = [2.2, 5.0, 8.6, 13.0];
      dists.forEach((d, idx) => {
        if (d < maxD - 0.5) ripples.push({
          d, w: 0.62 - idx * 0.085, alpha: 0.76 - idx * 0.16,
          shadow: 0, breakProb: idx >= 2 ? 0.18 * (idx - 1) : 0
        });
      });
    } else if (variant === 1) {
      // B · Progressive Dufour / Siegfried water-lining: ripples expand all the way inward.
      let d = 2.05, gap = 2.25, idx = 0;
      while (d < maxD - 0.8 && idx < 28) {
        const f = clamp(idx / 12, 0, 1);
        ripples.push({
          d, w: 0.64 - 0.18 * f, alpha: 0.84 - 0.28 * f,
          shadow: 0, breakProb: 0
        });
        d += gap;
        gap = Math.min(7.8, gap * 1.135);
        idx++;
      }
    } else if (variant === 2) {
      // C · Shadowed-bank copperplate: tight NW shadow ripple + restrained directional ripples.
      const dists = [1.85, 4.1, 7.1, 10.9, 15.6];
      dists.forEach((d, idx) => {
        if (d < maxD - 0.5) ripples.push({
          d, w: 0.64 - idx * 0.075, alpha: 0.78 - idx * 0.125,
          shadow: idx === 0 ? 0.85 : Math.max(0.15, 0.55 - idx * 0.12),
          breakProb: idx >= 3 ? 0.16 * (idx - 2) : 0
        });
      });
    } else {
      // 03B · Hand-engraved B+C: progressive Dufour/Siegfried spacing + subtle NW shadow + medial feathering.
      let d = 1.95, gap = 2.2, idx = 0;
      while (d < maxD - 1.2 && idx < 22) {
        const f = clamp(idx / 12, 0, 1);
        ripples.push({
          d,
          w: 0.64 - 0.19 * f,
          alpha: 0.84 - 0.30 * f,
          shadow: idx === 0 ? 0.44 : idx === 1 ? 0.24 : idx === 2 ? 0.10 : 0,
          medial: idx <= 1 ? 0.22 : clamp(0.48 + (idx - 2) * 0.13, 0, 0.96),
          lift: idx <= 1 ? 0 : clamp(0.05 + (idx - 2) * 0.045, 0, 0.44),
          wobble: 0.22 + 0.16 * f
        });
        d += gap;
        gap = Math.min(8.0, gap * 1.14);
        idx++;
      }
    }

    // Draw inward ripples.
    g.save();
    for (const r of ripples) {
      const loops = traceContours(field, gw, gh, ox, oy, 1, r.d, 5);
      for (const raw of loops) {
        let perim = 0;
        for (let i = 1; i < raw.length; i++) perim += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
        const isClosed = Math.hypot(raw[0][0] - raw[raw.length - 1][0], raw[0][1] - raw[raw.length - 1][1]) < 3;
        // Pass 03B kills small closed mid-channel bullseyes (keeping shoreline-hugging loops).
        const minP = hand && isClosed ? 24 + r.d * 4.8 : 22;
        if (perim < minP) continue;
        const pts = boxSmooth(raw, r.d > 14 ? 4 : r.d > 6 ? 2 : 1);
        if (hand) {
          strokeBurin(g, pts, r.w, r.alpha, wf, {
            shadow: r.shadow, medial: r.medial, lift: r.lift, wobble: r.wobble, noise, liftNoise
          });
        } else {
          strokeEngraved(g, pts, r.w, r.alpha, wf, r.shadow, noise, r.breakProb);
        }
      }
    }

    // 3. Draw crisp dark shoreline on top of ripples.
    for (const l of shores) {
      if (hand) {
        strokeBurin(g, l, 1.02, 0.94, wf, { shadow: 0.56, medial: 0, lift: 0, wobble: 0.18, noise, liftNoise });
      } else if (variant === 2) {
        strokeEngraved(g, l, 1.02, 0.94, wf, 0.72, noise, 0);
      } else {
        const w = variant === 1 ? 1.16 : 1.06;
        strokeEngraved(g, l, w, 0.94, wf, 0, noise, 0);
      }
    }

    // 4. Pass 03B subtle gravel/sandbar stipple along low island margins (Siegfriedkarte Klingnau detail).
    if (hand && islandDist) {
      const sRng = MM.rng(seed + 7121);
      g.fillStyle = 'rgba(35,44,35,0.72)';
      for (let i = 0; i < 6500; i++) {
        const sx = 6 + sRng() * (W - 12), sy = 6 + sRng() * (H - 12);
        const id = sampleGrid(islandDist, gw, gh, ox, oy, 1, sx, sy);
        if (id < 1.6 || id > 14.0) continue;
        const cl = noise.noise(sx / 19, sy / 19) + 0.35 * noise.noise(sx / 8, sy / 8);
        const prob = (1 - smoothstep(2.0, 14.0, id)) * (0.45 + 0.65 * cl);
        if (sRng() > prob) continue;
        const rad = 0.42 + sRng() * 0.34;
        g.beginPath(); g.arc(sx, sy, rad, 0, Math.PI * 2); g.fill();
      }
    }
    g.restore();
  }

  // Draw tapered brooks and narrow reaches (< 4.4 px) in two passes (paper halo first, then continuous ink).
  function drawBrooks(g, wf, variant) {
    const { F, gw, gh, ox, oy } = wf;
    g.save();
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const rv of wf.denseRivers) {
      const segs = [];
      for (let i = 0; i < rv.pts.length - 1; i++) {
        const w = (rv.widths[i] + rv.widths[i + 1]) * 0.5;
        if (w >= 4.7) continue;
        const p0 = rv.pts[i], p1 = rv.pts[i + 1];
        const mx = (p0[0] + p1[0]) * 0.5, my = (p0[1] + p1[1]) * 0.5;
        if (sampleGrid(F, gw, gh, ox, oy, 1, mx, my) > 0.52) continue;
        segs.push({ p0, p1, w });
      }
      if (!segs.length) continue;

      // Pass 1: Continuous paper halo (keeps hachures clear without breaking our own ink!).
      g.strokeStyle = PAPER;
      for (const s of segs) {
        const sw = s.w >= 3.6 ? s.w + 1.4 : clamp(0.45 + s.w * 0.36, 0.45, 1.75) + 1.8;
        g.lineWidth = sw;
        g.beginPath(); g.moveTo(s.p0[0], s.p0[1]); g.lineTo(s.p1[0], s.p1[1]); g.stroke();
      }

      // Pass 2: Smooth tapered single-stroke brook (< 3.6 px), opening smoothly into double banks (>= 3.6 px).
      for (const s of segs) {
        if (s.w >= 3.6) {
          const dx = s.p1[0] - s.p0[0], dy = s.p1[1] - s.p0[1];
          const len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
          // Half-offset grows smoothly from 0.45 px (touching) at w=3.6 to w*0.5 at w=4.7.
          const t = smoothstep(3.6, 4.7, s.w);
          const half = 0.45 + t * (s.w * 0.5 - 0.45);
          for (const side of [-1, 1]) {
            const sh = variant === 2 ? smoothstep(-0.3, 0.8, -(side * nx * 0.707 + side * ny * 0.707)) : 0.4;
            g.lineWidth = variant === 2 ? 0.72 + 0.48 * sh : 0.90;
            g.strokeStyle = 'rgba(36,45,36,0.92)';
            g.beginPath();
            g.moveTo(s.p0[0] + side * nx * half, s.p0[1] + side * ny * half);
            g.lineTo(s.p1[0] + side * nx * half, s.p1[1] + side * ny * half);
            g.stroke();
          }
        } else {
          const sw = clamp(0.45 + s.w * 0.36, 0.45, 1.75);
          g.strokeStyle = 'rgba(36,45,36,0.92)';
          g.lineWidth = sw;
          g.beginPath(); g.moveTo(s.p0[0], s.p0[1]); g.lineTo(s.p1[0], s.p1[1]); g.stroke();
        }
      }
    }
    g.restore();
  }

  // Draw ruled architectural canals in layered passes so T-junctions and basins open cleanly.
  function drawCanals(g, wf, variant) {
    if (!wf.denseCanals.length) return;
    const items = wf.denseCanals.filter((rv) => rv.ref.pts.length >= 2).map((rv) => {
      const path = new Path2D();
      rv.ref.pts.forEach((p, i) => (i ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1])));
      return { pts: rv.ref.pts, w: rv.full, path };
    });
    if (!items.length) return;

    g.save();
    g.lineCap = 'butt'; g.lineJoin = 'miter'; g.miterLimit = 2.5;

    // Layer 1: Clean paper cutout beneath all canals & embankments
    g.strokeStyle = PAPER;
    for (const it of items) { g.lineWidth = it.w + 6.5; g.stroke(it.path); }

    // Layer 2: Exterior towpath / embankment line (Pass 03B replaces sterile offset with subtle embankment ticks)
    if (variant === 3) {
      const cRng = MM.rng(4421);
      g.lineCap = 'round';
      for (const it of items) {
        const pts = it.pts, half = it.w * 0.5 + 1.1;
        for (let i = 0; i < pts.length - 1; i++) {
          const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1];
          const len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
          const nx = -uy, ny = ux;
          for (let d = 2.5; d < len - 2.5; d += 3.2 + cRng() * 1.4) {
            const bx = pts[i][0] + ux * d, by = pts[i][1] + uy * d;
            for (const side of [-1, 1]) {
              const shade = 0.5 + 0.35 * (side * nx * 0.707 + side * ny * 0.707);
              const tLen = (1.6 + cRng() * 1.1) * (0.75 + 0.45 * shade);
              g.strokeStyle = 'rgba(38,47,38,' + (0.34 + 0.36 * shade).toFixed(2) + ')';
              g.lineWidth = 0.42 + 0.25 * shade;
              g.beginPath();
              g.moveTo(bx + side * nx * half, by + side * ny * half);
              g.lineTo(bx + side * nx * (half + tLen), by + side * ny * (half + tLen));
              g.stroke();
            }
          }
        }
      }
      g.lineCap = 'butt';
    } else {
      g.strokeStyle = 'rgba(38,47,38,0.42)';
      for (const it of items) { g.lineWidth = it.w + 4.4; g.stroke(it.path); }
      g.strokeStyle = PAPER;
      for (const it of items) { g.lineWidth = it.w + 3.1; g.stroke(it.path); }
    }

    // Layer 3: Primary dark ruled masonry banks
    g.strokeStyle = 'rgba(34,43,34,0.95)';
    for (const it of items) { g.lineWidth = it.w + 2.2; g.stroke(it.path); }

    // Layer 4: Open paper water interiors across all junctions
    g.strokeStyle = PAPER;
    for (const it of items) { g.lineWidth = Math.max(1.8, it.w); g.stroke(it.path); }

    // Layer 5: Interior ruled water-lining
    if (variant === 1) {
      g.strokeStyle = 'rgba(38,47,38,0.58)';
      for (const it of items) if (it.w >= 6.5) { g.lineWidth = it.w - 3.4; g.stroke(it.path); }
      g.strokeStyle = PAPER;
      for (const it of items) if (it.w >= 6.5) { g.lineWidth = Math.max(0.8, it.w - 4.4); g.stroke(it.path); }
      g.strokeStyle = 'rgba(38,47,38,0.34)';
      for (const it of items) if (it.w >= 11) { g.lineWidth = 0.45; g.stroke(it.path); }
    } else if (variant === 0) {
      g.strokeStyle = 'rgba(38,47,38,0.34)';
      for (const it of items) if (it.w >= 6.5) { g.lineWidth = 0.45; g.stroke(it.path); }
    } else if (variant === 3) {
      // Pass 03B: subtle NW-shadowed masonry inner edge + finely broken water hairlines
      const cRng = MM.rng(7719);
      for (const it of items) {
        if (it.w < 6.0) continue;
        const pts = it.pts, w = it.w;
        for (let i = 0; i < pts.length - 1; i++) {
          const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1];
          const len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
          let nx = -uy, ny = ux;
          if (nx * -0.707 + ny * -0.707 < 0) { nx = -nx; ny = -ny; }
          const sh = clamp(nx * -0.707 + ny * -0.707, 0.15, 1);
          const off = w * 0.5 - 0.7;
          g.strokeStyle = 'rgba(34,43,34,' + (0.36 + 0.40 * sh).toFixed(2) + ')';
          g.lineWidth = 0.55 + 0.45 * sh;
          g.beginPath();
          g.moveTo(pts[i][0] + nx * off, pts[i][1] + ny * off);
          g.lineTo(pts[i + 1][0] + nx * off, pts[i + 1][1] + ny * off);
          g.stroke();
          // Fine dashed/broken engraved interior water-lines (avoids sterile vector rails)
          const lines = w >= 10 ? [w * 0.5 - 2.3, 0, -(w * 0.5 - 2.3)] : [w * 0.5 - 2.2];
          lines.forEach((lo, li) => {
            let d = 2 + cRng() * 8;
            while (d < len - 3) {
              const seg = 10 + cRng() * 26;
              const d1 = Math.min(len - 2, d + seg);
              g.strokeStyle = 'rgba(38,47,38,' + (li === 0 ? 0.46 : 0.30) + ')';
              g.lineWidth = li === 0 ? 0.46 : 0.38;
              g.beginPath();
              g.moveTo(pts[i][0] + ux * d + nx * lo, pts[i][1] + uy * d + ny * lo);
              g.lineTo(pts[i][0] + ux * d1 + nx * lo, pts[i][1] + uy * d1 + ny * lo);
              g.stroke();
              d = d1 + 4 + cRng() * 14;
            }
          });
        }
      }
    } else {
      for (const it of items) {
        if (it.w < 6.5) continue;
        const pts = it.pts, w = it.w;
        for (let i = 0; i < pts.length - 1; i++) {
          const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1];
          const len = Math.hypot(dx, dy) || 1;
          let nx = -dy / len, ny = dx / len;
          if (nx * -0.707 + ny * -0.707 < 0) { nx = -nx; ny = -ny; }
          const sh = clamp(nx * -0.707 + ny * -0.707, 0.15, 1);
          const off = w * 0.5 - 0.75;
          g.strokeStyle = 'rgba(34,43,34,' + (0.42 + 0.44 * sh).toFixed(2) + ')';
          g.lineWidth = 0.65 + 0.55 * sh;
          g.beginPath();
          g.moveTo(pts[i][0] + nx * off, pts[i][1] + ny * off);
          g.lineTo(pts[i + 1][0] + nx * off, pts[i + 1][1] + ny * off);
          g.stroke();
          const off2 = w * 0.5 - 2.3;
          g.strokeStyle = 'rgba(38,47,38,0.36)';
          g.lineWidth = 0.44;
          g.beginPath();
          g.moveTo(pts[i][0] + nx * off2, pts[i][1] + ny * off2);
          g.lineTo(pts[i + 1][0] + nx * off2, pts[i + 1][1] + ny * off2);
          g.stroke();
        }
      }
    }
    g.restore();
  }

  // Draw engraved marshes: crisp horizontal dash-bands, miniature water-lined pools & reed tufts.
  function drawMarsh(g, mf, wf, variant, seed) {
    if (!mf) return;
    const { M, MD, P, PD, gw, gh, ox, oy } = mf;
    const rng = MM.rng(seed + 4129), noise = new MM.Perlin(seed + 617);
    const sampleM = (x, y) => sampleGrid(MD, gw, gh, ox, oy, 1, x, y);
    const sampleP = (x, y) => sampleGrid(P, gw, gh, ox, oy, 1, x, y);
    const sampleW = (x, y) => sampleGrid(wf.F, gw, gh, ox, oy, 1, x, y);

    // 1. Small open marsh pools (miniature shoreline + 1-2 fine ripples).
    const poolLoops = traceContours(P, gw, gh, ox, oy, 1, 0.5, 6).map((l) => boxSmooth(l, 1));
    if (poolLoops.length) {
      g.save();
      g.fillStyle = PAPER;
      g.beginPath();
      for (const l of poolLoops) {
        l.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
        g.closePath();
      }
      g.fill('evenodd');
      // Miniature inner ripples inside pools
      const rDists = variant === 1 ? [1.9, 4.1, 6.8] : variant === 3 ? [1.8, 3.9, 6.4] : [2.0, 4.5];
      rDists.forEach((d, idx) => {
        const inner = traceContours(PD, gw, gh, ox, oy, 1, d, 5);
        for (const l of inner) {
          if (variant === 3) {
            strokeEngraved(g, boxSmooth(l, 1), 0.48 - idx * 0.08, 0.58 - idx * 0.15, { F: P, gw, gh, ox, oy }, idx === 0 ? 0.45 : 0, noise, 0.25);
          } else {
            g.lineWidth = 0.5 - idx * 0.08;
            g.strokeStyle = 'rgba(38,47,38,' + (0.62 - idx * 0.16).toFixed(2) + ')';
            strokePolyline(g, boxSmooth(l, 1));
          }
        }
      });
      // Pool bank outline (in Pass 03B, crisp NW shadowed edge dissolving softly on sunlit SE side!)
      for (const l of poolLoops) {
        if (variant === 3) {
          const pWf = { F: P, gw, gh, ox, oy };
          g.lineCap = 'round';
          for (let i = 0; i < l.length - 1; i += 2) {
            const j = Math.min(l.length - 1, i + 2);
            const mx = (l[i][0] + l[j][0]) * 0.5, my = (l[i][1] + l[j][1]) * 0.5;
            const sh = bankShadow(pWf, mx, my);
            // Break gently along the brightest SE margin so pools blend into marsh dashes.
            if (sh < -0.25 && noise.noise(mx / 9, my / 9) > 0.05) continue;
            const t = smoothstep(-0.55, 0.80, sh);
            g.lineWidth = 0.42 + 0.72 * t;
            g.strokeStyle = 'rgba(35,44,35,' + (0.38 + 0.54 * t).toFixed(3) + ')';
            g.beginPath(); g.moveTo(l[i][0], l[i][1]);
            for (let u = i + 1; u <= j; u++) g.lineTo(l[u][0], l[u][1]);
            g.stroke();
          }
        } else {
          strokeEngraved(g, l, 0.85, 0.88, { F: P, gw, gh, ox, oy }, variant === 2 ? 0.75 : 0, noise, 0);
        }
      }
      g.restore();
    }

    // 2. Horizontal engraved water-dashes.
    g.save();
    g.lineCap = 'round';
    if (variant === 3) {
      // Pass 03B: organic tight dash-bundles separated by real open paper pockets (no wallpaper grid).
      const clNoise = new MM.Perlin(seed + 8087);
      const bundleCount = 1200;
      for (let b = 0; b < bundleCount; b++) {
        const bx = 8 + rng() * (W - 16), by = 8 + rng() * (H - 16);
        const md = sampleM(bx, by);
        if (md < 1.8 || sampleP(bx, by) > 0.14 || sampleW(bx, by) > 0.18) continue;
        // Strong spatial clustering leaves authentic open pockets of untouched paper.
        const patch = clNoise.noise(bx / 34, by / 21) + 0.52 * clNoise.noise(bx / 15, by / 9.5);
        if (patch < -0.18) continue;
        const rows = 2 + Math.floor(rng() * (patch > 0.22 ? 4 : 3));
        const fade = smoothstep(1.8, 13, md);
        for (let r = 0; r < rows; r++) {
          const yy = by + (r - (rows - 1) * 0.5) * (2.0 + rng() * 1.1) + (rng() - 0.5) * 0.45;
          const isFleck = rng() < 0.28;
          const len = isFleck ? (1.8 + rng() * 3.0) : (5.5 + rng() * (14.0 + 6 * Math.max(0, patch)));
          const x0 = bx - len * (0.35 + rng() * 0.35) + (rng() - 0.5) * 8;
          const x1 = x0 + len, midX = (x0 + x1) * 0.5;
          if (sampleM(x0, yy) < 1.0 || sampleM(x1, yy) < 1.0) continue;
          if (sampleP(x0, yy) > 0.16 || sampleP(midX, yy) > 0.16 || sampleP(x1, yy) > 0.16) continue;
          if (sampleW(x0, yy) > 0.18 || sampleW(midX, yy) > 0.18 || sampleW(x1, yy) > 0.18) continue;
          const bow = (rng() - 0.5) * 0.55;
          g.lineWidth = (isFleck ? 0.54 : 0.40 + rng() * 0.42) * (0.70 + 0.30 * fade);
          g.strokeStyle = 'rgba(35,44,35,' + ((0.46 + 0.42 * rng()) * (0.54 + 0.46 * fade)).toFixed(3) + ')';
          g.beginPath();
          g.moveTo(x0, yy);
          g.quadraticCurveTo(midX, yy + bow, x1, yy + (rng() - 0.5) * 0.3);
          g.stroke();
        }
      }
      // Subtle scattered fringe grass/sedge flecks feathering marsh into dry ground.
      for (let i = 0; i < 240; i++) {
        const fx = 12 + rng() * (W - 24), fy = 12 + rng() * (H - 24);
        const md = sampleM(fx, fy);
        if (md < 1.0 || md > 14 || sampleW(fx, fy) > 0.18 || sampleP(fx, fy) > 0.15) continue;
        g.strokeStyle = 'rgba(36,45,36,' + (0.45 + 0.3 * rng()).toFixed(2) + ')';
        g.lineWidth = 0.46;
        g.beginPath();
        const h = 2.0 + rng() * 1.6;
        g.moveTo(fx - 0.6, fy); g.lineTo(fx - 1.1, fy - h);
        g.moveTo(fx + 0.5, fy); g.lineTo(fx + 1.0, fy - h * 0.85);
        g.moveTo(fx - 2.4, fy + 0.35); g.lineTo(fx + 2.4, fy + 0.35);
        g.stroke();
      }
    } else {
      const rowStep = variant === 0 ? 4.3 : variant === 1 ? 3.55 : 3.85;
      const baseW = variant === 0 ? 0.55 : variant === 1 ? 0.66 : 0.62;
      const baseA = variant === 0 ? 0.68 : variant === 1 ? 0.82 : 0.76;

      for (let y = 6; y < H - 6; y += rowStep) {
        let x = 6 + rng() * 11;
        while (x < W - 6) {
          const md = sampleM(x, y);
          if (md < 1.5) { x += 9; continue; }
          const len = (variant === 0 ? 6.5 : 8.2) + rng() * 11.5;
          const midX = x + len * 0.5;
          const mdMid = Math.min(md, sampleM(midX, y), sampleM(x + len, y));
          const inPool = sampleP(x, y) > 0.15 || sampleP(midX, y) > 0.15 || sampleP(x + len, y) > 0.15;
          const inWater = sampleW(x, y) > 0.18 || sampleW(midX, y) > 0.18 || sampleW(x + len, y) > 0.18;
          const cluster = noise.noise(midX / 36, y / 22);
          const keepProb = smoothstep(1.5, 16, mdMid) * (0.64 + 0.42 * cluster);
          if (!inPool && !inWater && rng() < keepProb) {
            const yy = y + (rng() - 0.5) * 0.85;
            const fade = smoothstep(1.5, 13, mdMid);
            g.lineWidth = baseW * (0.72 + 0.48 * rng()) * (0.65 + 0.35 * fade);
            g.strokeStyle = 'rgba(36,45,36,' + (baseA * (0.45 + 0.55 * fade) * (0.78 + 0.22 * rng())).toFixed(3) + ')';
            g.beginPath();
            g.moveTo(x, yy);
            g.lineTo(x + len, yy + (rng() - 0.5) * 0.25);
            g.stroke();
          }
          x += len + 3.5 + rng() * 9.5;
        }
      }
    }

    // 3. Clustered miniature engraved reed tufts (families of 2-3 delicate fans on water ticks).
    const clusterTries = variant === 0 ? 75 : variant === 1 ? 115 : 130;
    const placed = [];
    for (let i = 0; i < clusterTries; i++) {
      const cx = 14 + rng() * (W - 28), cy = 14 + rng() * (H - 28);
      const md = sampleM(cx, cy);
      if (md < 5.5 || sampleP(cx, cy) > 0.12 || sampleW(cx, cy) > 0.15) continue;
      if (placed.some((p) => Math.hypot(p[0] - cx, p[1] - cy) < 16)) continue;
      const nearPool = sampleP(cx - 8, cy) > 0.2 || sampleP(cx + 8, cy) > 0.2 || sampleP(cx, cy - 6) > 0.2 || sampleP(cx, cy + 6) > 0.2;
      if (!nearPool && rng() > 0.48) continue;
      placed.push([cx, cy]);
      const members = nearPool ? (2 + (rng() < 0.55 ? 1 : 0)) : (1 + (rng() < 0.55 ? 1 : 0));
      for (let m = 0; m < members; m++) {
        const tx = cx + (m ? (rng() - 0.5) * 14 : 0);
        const ty = cy + (m ? (rng() - 0.5) * 6 : 0);
        if (sampleM(tx, ty) < 4 || sampleP(tx, ty) > 0.14 || sampleW(tx, ty) > 0.15) continue;
        const h = (3.4 + rng() * 2.1) * (variant === 0 ? 0.88 : 1.0);
        const blades = 3 + (rng() < 0.5 ? 2 : 0);
        const half = (blades - 1) * 0.5;
        g.strokeStyle = 'rgba(34,43,34,' + (variant === 0 ? 0.72 : 0.86) + ')';
        g.lineWidth = 0.56;
        g.beginPath();
        for (let b = -half; b <= half; b++) {
          const ang = -Math.PI / 2 + b * 0.27 + (rng() - 0.5) * 0.11;
          const bl = h * (1 - Math.abs(b) * 0.16);
          const bx = tx + b * 0.65;
          g.moveTo(bx, ty);
          g.lineTo(bx + Math.cos(ang) * bl, ty + Math.sin(ang) * bl);
        }
        g.moveTo(tx - h * 0.78, ty + 0.45);
        g.lineTo(tx + h * 0.78, ty + 0.45);
        g.stroke();
      }
    }
    g.restore();
  }

  // Optional source overlay showing water/marsh/forest hexes & vector river/canal/island paths.
  function drawOverlay(g, scene) {
    g.save();
    for (const c of scene.cells) {
      if (c.x < -S || c.x > W + S || c.y < -S || c.y > H + S) continue;
      if (!c.t && !c.e) continue;
      g.beginPath();
      for (const p of MM.Hex.corners(c.x, c.y, S)) g.lineTo(p[0], p[1]);
      g.closePath();
      if (c.t === 'water') { g.strokeStyle = '#1b649c99'; g.lineWidth = 1.25; g.stroke(); }
      else if (c.t === 'marsh') { g.strokeStyle = '#1d7a6499'; g.lineWidth = 1.25; g.stroke(); }
      else if (c.t === 'forest') { g.strokeStyle = '#a3442e88'; g.lineWidth = 0.9; g.stroke(); }
      else { g.strokeStyle = '#65492438'; g.lineWidth = 0.55; g.stroke(); }
    }
    g.setLineDash([4, 3]);
    for (const b of scene.bigRivers) {
      const p = MM.closedSmooth(b.pts, 4);
      g.beginPath(); p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.closePath();
      g.strokeStyle = b.island ? '#a85d18cc' : '#1b649ccc'; g.lineWidth = 1.1; g.stroke();
    }
    for (const rv of scene.rivers) {
      const p = MM.smoothPath(rv.pts, 4);
      g.beginPath(); p.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
      g.strokeStyle = '#1b649ccc'; g.lineWidth = 1.1; g.stroke();
    }
    for (const rv of scene.canals) {
      g.beginPath(); rv.pts.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1])));
      g.strokeStyle = '#6e2c8acc'; g.lineWidth = 1.2; g.stroke();
    }
    g.restore();
  }

  function hydrography(plate, sceneIndex, variant, showOverlay = false, stats = null) {
    plate.width = W; plate.height = H;
    const g = plate.getContext('2d', { willReadFrequently: !!stats });
    const scene = buildScene(sceneIndex);
    const wf = buildWaterFields(scene, variant === 3);
    const mf = buildMarshField(scene, wf);

    // Distance to canal centreline for clearing trees/hachures cleanly.
    const nearCanal = (x, y, extra = 0) => {
      for (const rv of wf.denseCanals) {
        const half = rv.full * 0.5 + extra;
        for (let i = 0; i < rv.pts.length - 1; i++) {
          const [ax, ay] = rv.pts[i], [bx, by] = rv.pts[i + 1];
          const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
          const t = clamp(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1);
          if (Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) < half) return true;
        }
      }
      return false;
    };

    const nearWater = (x, y) => sampleGrid(wf.F, wf.gw, wf.gh, wf.ox, wf.oy, 1, x, y);
    const nearMarsh = (x, y) => (mf ? sampleGrid(mf.M, mf.gw, mf.gh, mf.ox, mf.oy, 1, x, y) : 0);

    // 1. Pass 01B relief (excluding water interiors & canal corridors).
    drawRelief(g, scene.cells, scene.seed, (x, y) => {
      if (nearCanal(x, y, 4)) return 1;
      return Math.max(nearWater(x, y), nearMarsh(x, y) * 0.85);
    });

    // 2. Pass 03 marsh (drawn on low flat ground before river/canal banks).
    drawMarsh(g, mf, wf, variant, scene.seed);

    // 3. Pass 03 unified water-lined lakes, big rivers & islands, plus tapered brooks & canals.
    drawWaterBodies(g, wf, variant, scene.seed);
    drawBrooks(g, wf, variant);
    drawCanals(g, wf, variant);

    // 4. Pass 02C Fine woodland (clearly outside water, canals, and marsh pools).
    const forestCells = scene.cells.filter((c) => c.t === 'forest').concat(scene.islandForest || []);
    drawWoods(g, forestCells, scene.seed, (x, y) => {
      if (nearWater(x, y) > 0.14) return true;
      if (nearCanal(x, y, 6.5)) return true;
      if (mf && sampleGrid(mf.M, mf.gw, mf.gh, mf.ox, mf.oy, 1, x, y) > 0.35) return true;
      return false;
    });

    if (stats) {
      const px = g.getImageData(0, 0, W, H).data;
      let ink = 0;
      for (let i = 1; i < px.length; i += 4) ink += Math.max(0, 250 - px[i]);
      stats.ink = ink / (250 - 49);
    }

    if (showOverlay) drawOverlay(g, scene);
    return scene.title;
  }

  // Read-only building blocks for later passes (Pass 04 features.js); rendering here is unchanged.
  hydrography._internals = Object.freeze({
    W, H, S, PAPER, INK, clamp, smoothstep, boxSmooth, traceContours, insideEDT, makeCanvas, sampleGrid,
    drawRelief, drawWoods, densifyRiver, buildWaterFields, buildMarshField,
    drawWaterBodies, drawBrooks, drawCanals, drawMarsh, strokeBurin
  });

  hydrography.SCENES = [
    '01 · Lake & peninsula',
    '02 · Braided river & islands',
    '03 · River, brook & canal',
    '04 · Riverbank marsh',
    '05 · Rivoli river valley'
  ];

  if (typeof window !== 'undefined') window.hydrography = hydrography;
  if (typeof module !== 'undefined') module.exports = hydrography;
})();
