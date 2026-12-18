/* Core helpers: seeded RNG, Perlin noise, blur, distance transform, path math. */
(function () {
  const MM = (window.MM = window.MM || {});

  MM.rng = function (seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  MM.hashStr = function (s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };

  MM.uid = () => Math.random().toString(36).slice(2, 9);
  MM.clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  MM.smooth = (e0, e1, x) => { let t = (x - e0) / (e1 - e0); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
  MM.lerp = (a, b, t) => a + (b - a) * t;

  MM.hexToRgb = function (h) {
    if (!h) return [0, 0, 0];
    h = String(h).replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  };

  /* ---------- Perlin noise ---------- */
  class Perlin {
    constructor(seed) {
      const r = MM.rng(seed);
      const p = new Uint8Array(256);
      for (let i = 0; i < 256; i++) p[i] = i;
      for (let i = 255; i > 0; i--) { const j = (r() * (i + 1)) | 0; const t = p[i]; p[i] = p[j]; p[j] = t; }
      this.p = new Uint8Array(512);
      for (let i = 0; i < 512; i++) this.p[i] = p[i & 255];
    }
    static g(h, x, y) {
      switch (h & 7) {
        case 0: return x + y; case 1: return -x + y; case 2: return x - y; case 3: return -x - y;
        case 4: return x; case 5: return -x; case 6: return y; default: return -y;
      }
    }
    noise(x, y) {
      let X = Math.floor(x), Y = Math.floor(y);
      x -= X; y -= Y; X &= 255; Y &= 255;
      const u = x * x * x * (x * (x * 6 - 15) + 10), v = y * y * y * (y * (y * 6 - 15) + 10);
      const p = this.p, g = Perlin.g;
      const aa = p[p[X] + Y], ab = p[p[X] + Y + 1], ba = p[p[X + 1] + Y], bb = p[p[X + 1] + Y + 1];
      const l1 = g(aa, x, y) + u * (g(ba, x - 1, y) - g(aa, x, y));
      const l2 = g(ab, x, y - 1) + u * (g(bb, x - 1, y - 1) - g(ab, x, y - 1));
      return (l1 + v * (l2 - l1)) * 0.7;
    }
    fbm(x, y, oct = 4, lac = 2, gain = 0.5) {
      let s = 0, a = 1, n = 0;
      for (let i = 0; i < oct; i++) { s += a * this.noise(x, y); n += a; x = x * lac + 17.3; y = y * lac + 9.1; a *= gain; }
      return s / n;
    }
  }
  MM.Perlin = Perlin;

  /* ---------- separable box blur (approx. gaussian with sigma ~ r), mutates src ---------- */
  MM.blur = function (src, w, h, r, passes = 3) {
    r = Math.round(r);
    if (r < 1) return src;
    const tmp = new Float32Array(w * h);
    for (let p = 0; p < passes; p++) { blurH(src, tmp, w, h, r); blurV(tmp, src, w, h, r); }
    return src;
  };
  function blurH(s, d, w, h, r) {
    const inv = 1 / (2 * r + 1);
    for (let y = 0; y < h; y++) {
      const row = y * w, first = s[row], last = s[row + w - 1];
      let acc = (r + 1) * first;
      for (let i = 0; i < r; i++) acc += s[row + Math.min(i, w - 1)];
      for (let x = 0; x < w; x++) {
        acc += x + r < w ? s[row + x + r] : last;
        acc -= x - r - 1 >= 0 ? s[row + x - r - 1] : first;
        d[row + x] = acc * inv;
      }
    }
  }
  function blurV(s, d, w, h, r) {
    const inv = 1 / (2 * r + 1);
    for (let x = 0; x < w; x++) {
      const first = s[x], last = s[(h - 1) * w + x];
      let acc = (r + 1) * first;
      for (let i = 0; i < r; i++) acc += s[Math.min(i, h - 1) * w + x];
      for (let y = 0; y < h; y++) {
        acc += y + r < h ? s[(y + r) * w + x] : last;
        acc -= y - r - 1 >= 0 ? s[(y - r - 1) * w + x] : first;
        d[y * w + x] = acc * inv;
      }
    }
  }

  MM.bilinear = function (a, w, h, x, y) {
    if (x < 0) x = 0; else if (x > w - 1.001) x = w - 1.001;
    if (y < 0) y = 0; else if (y > h - 1.001) y = h - 1.001;
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * w + x0;
    const t = a[i] + (a[i + 1] - a[i]) * fx;
    const b = a[i + w] + (a[i + w + 1] - a[i + w]) * fx;
    return t + (b - t) * fy;
  };

  /* ---------- Euclidean distance transform (Felzenszwalb) ----------
     feature: Uint8Array (1 = feature). Returns Float32Array of distances to nearest feature. */
  MM.edt = function (feature, w, h) {
    const INF = 1e20, n = Math.max(w, h);
    const grid = new Float64Array(w * h);
    for (let i = 0; i < w * h; i++) grid[i] = feature[i] ? 0 : INF;
    const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
    const pass = (len) => {
      let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < len; q++) {
        let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
        while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
        k++; v[k] = q; z[k] = s; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const dq = q - v[k]; d[q] = dq * dq + f[v[k]]; }
    };
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) f[y] = grid[y * w + x];
      pass(h);
      for (let y = 0; y < h; y++) grid[y * w + x] = d[y];
    }
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) f[x] = grid[row + x];
      pass(w);
      for (let x = 0; x < w; x++) out[row + x] = Math.sqrt(Math.min(d[x], 1e12));
    }
    return out;
  };

  /* ---------- paths ---------- */
  // Centripetal Catmull-Rom through the points; returns a dense polyline.
  MM.smoothPath = function (pts, step) {
    const n = pts.length;
    if (n < 2) return pts.map((p) => [p[0], p[1]]);
    const out = [];
    const P = (i) => pts[Math.max(0, Math.min(n - 1, i))];
    for (let i = 0; i < n - 1; i++) {
      let p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
      if (i === 0) p0 = [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
      if (i === n - 2) p3 = [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
      const d01 = Math.max(1e-3, Math.pow(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), 0.5));
      const d12 = Math.max(1e-3, Math.pow(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), 0.5));
      const d23 = Math.max(1e-3, Math.pow(Math.hypot(p3[0] - p2[0], p3[1] - p2[1]), 0.5));
      // tangents (Barry-Goldman form converted to Hermite)
      const m1 = [0, 1].map((c) => d12 * ((p1[c] - p0[c]) / d01 - (p2[c] - p0[c]) / (d01 + d12)) + (p2[c] - p1[c]));
      const m2 = [0, 1].map((c) => d12 * ((p3[c] - p2[c]) / d23 - (p3[c] - p1[c]) / (d12 + d23)) + (p2[c] - p1[c]));
      const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const seg = Math.max(2, Math.ceil(len / step));
      for (let s = 0; s < seg; s++) {
        const t = s / seg, t2 = t * t, t3 = t2 * t;
        const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
        out.push([
          h00 * p1[0] + h10 * m1[0] + h01 * p2[0] + h11 * m2[0],
          h00 * p1[1] + h10 * m1[1] + h01 * p2[1] + h11 * m2[1],
        ]);
      }
    }
    out.push([pts[n - 1][0], pts[n - 1][1]]);
    return out;
  };

  // Straight segments through the points, subdivided every `step` units (keeps sharp corners).
  MM.densify = function (pts, step) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let s = 0; s < n; s++) out.push([a[0] + (b[0] - a[0]) * (s / n), a[1] + (b[1] - a[1]) * (s / n)]);
    }
    if (pts.length) out.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);
    return out;
  };

  // Imported waterways carry a type until they become editable river objects.
  MM.riverPath = function (doc, river, step) {
    const canal = river.canal || river.type === 'canal';
    if (canal) return MM.densify(river.pts, step);
    return MM.smoothPath(river.pts, step);
  };

  MM.cumLen = function (pts) {
    const c = [0];
    for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return c;
  };

  MM.nearestOnPath = function (pts, x, y) {
    let best = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1e-9;
      let t = ((x - a[0]) * dx + (y - a[1]) * dy) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = a[0] + dx * t, py = a[1] + dy * t, d = Math.hypot(x - px, y - py);
      if (!best || d < best.d) best = { d, x: px, y: py, idx: i, t, ang: Math.atan2(dy, dx) };
    }
    return best;
  };

  // walk `s` units along path from (idx,t); returns point and angle
  MM.walkPath = function (pts, cum, idx, t, s) {
    const segLen = cum[idx + 1] - cum[idx];
    let target = cum[idx] + segLen * t + s;
    target = Math.max(0, Math.min(cum[cum.length - 1], target));
    let i = 0;
    while (i < cum.length - 2 && cum[i + 1] < target) i++;
    const L = cum[i + 1] - cum[i] || 1e-9, u = (target - cum[i]) / L;
    const a = pts[i], b = pts[i + 1];
    return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, ang: Math.atan2(b[1] - a[1], b[0] - a[0]) };
  };

  // walk a polyline at regular arc-length intervals (starting at spacing / 2), invoking fn(x, y, nx, ny, s)
  MM.walkAlong = function (pts, spacing, fn) {
    if (!pts || pts.length < 2 || !(spacing > 0)) return;
    let next = spacing * 0.5, acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0], ay = pts[i - 1][1], dx = pts[i][0] - ax, dy = pts[i][1] - ay;
      const seg = Math.hypot(dx, dy);
      if (seg < 1e-6) continue;
      const nx = -dy / seg, ny = dx / seg;
      while (next <= acc + seg) {
        const u = (next - acc) / seg;
        fn(ax + dx * u, ay + dy * u, nx, ny, next);
        next += spacing;
      }
      acc += seg;
    }
  };

  MM.segIntersect = function (a, b, c, d) {
    const r0 = b[0] - a[0], r1 = b[1] - a[1], s0 = d[0] - c[0], s1 = d[1] - c[1];
    const den = r0 * s1 - r1 * s0;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den;
    const u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    return { x: a[0] + r0 * t, y: a[1] + r1 * t, t, u };
  };

  MM.getPath = (obj, path) => path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
  MM.setPath = function (obj, path, val) {
    const ks = path.split('.');
    let o = obj;
    for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
    o[ks[ks.length - 1]] = val;
  };
})();
