/* Imperial Survey: the engraved copperplate (relief, woods, hydrography, roads, parcels, settlements and works).
   Ported from the approved Waterloo experiments (Pass 01B relief, 02C Fine woods, 03B hydrography, 04B features).

   Every mark is drawn on a "plate" at the experiments' print scale: 39 plate px per mark-hex radius
   (MM.Kinds.markScale), so a battle map's hexes and an area or campaign map's reference hex engrave alike. The
   plate is drawn straight into the output canvas through a scaled transform; fields (water, marsh, clearances)
   live on grids of whole plate px. Sizes that exist to hide the terrain hexes follow the real hex (HS).

   The plate is drawn through a multi-target context (plateCtx): one canvas per printing plate. A layer's ink goes
   to its own plate and knocks back the others by its coverage; paper knocks back every plate. That is the
   read-back separation of Pass 06 done with ordinary compositing, so it costs nothing extra in Copperplate. */
(function () {
  const MM = window.MM;
  const PS = 39;
  const PAPER = '#fcfae9', INK = '#283126', SOLID = '#262e24';
  const SQ = Math.SQRT1_2;
  const ink = (a) => 'rgba(35,44,35,' + (a < 0 ? 0 : a > 1 ? 1 : a).toFixed(3) + ')';
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // the hand-engraved weights the look prints with (the settlements and works are burinKit cuts since Pass 05)
  const V = {
    solid: SOLID,
    road: { main: { edge: 0.64, halo: 1.6 }, road: { edge: 0.5, halo: 1.3 }, track: { halo: 1.2 }, railroad: { edge: 0.5, halo: 1.5 } },
    scarp: 1.35, hatchBlocks: true, tremor: 0.54,
  };

  /* ---------- small helpers ---------- */
  function makeCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, w | 0); c.height = Math.max(1, h | 0); return c; }
  function path(g, pts, close) {
    g.beginPath();
    for (let i = 0; i < pts.length; i++) i ? g.lineTo(pts[i][0], pts[i][1]) : g.moveTo(pts[i][0], pts[i][1]);
    if (close) g.closePath();
  }
  function normals(pts) {
    const n = pts.length, out = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      out.push([-(b[1] - a[1]) / L, (b[0] - a[0]) / L]);
    }
    return out;
  }
  function cumLen(pts) {
    const c = [0];
    for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return c;
  }
  function inPoly(P, x, y) {
    let o = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[i], b = P[j];
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) o = !o;
    }
    return o;
  }
  function segDist(x, y, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1e-9, t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / l2, 0, 1);
    return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
  }
  function polyEdgeDist(P, x, y, closed = true) {
    let d = Infinity;
    for (let i = 0; i < (closed ? P.length : P.length - 1); i++) d = Math.min(d, segDist(x, y, P[i], P[(i + 1) % P.length]));
    return d;
  }
  function segX(a, b, c, d) {
    const r0 = b[0] - a[0], r1 = b[1] - a[1], s0 = d[0] - c[0], s1 = d[1] - c[1], den = r0 * s1 - r1 * s0;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den, u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + r0 * t, a[1] + r1 * t, t] : null;
  }
  function polyArea(P) { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
  function boxPts(b, m = 0) {
    const c = Math.cos(b.ang), s = Math.sin(b.ang), hw = b.w / 2 + m, hh = b.h / 2 + m;
    return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => [b.x + u * c - v * s, b.y + u * s + v * c]);
  }
  function buildingRects(b) {
    const out = [{ x: b.x, y: b.y, w: b.w, h: b.h, ang: b.ang }];
    if (b.L) {
      const c = Math.cos(b.ang), s = Math.sin(b.ang), u = b.L.dx, v = b.L.dy - b.h * 0.1;
      out.push({ x: b.x + u * c - v * s, y: b.y + u * s + v * c, w: b.L.w, h: b.L.h, ang: b.ang });
    }
    return out;
  }
  function houseWorld(gm, r) {
    const c = Math.cos(gm.ang), s = Math.sin(gm.ang);
    return [[r[0], r[1]], [r[0] + r[2], r[1]], [r[0] + r[2], r[1] + r[3]], [r[0], r[1] + r[3]]]
      .map(([u, v]) => { v *= gm.flip; return [gm.x + u * c - v * s, gm.y + u * s + v * c]; });
  }
  function boxSmooth(pts, r) {
    const n = pts.length;
    if (n < 3) return pts;
    const closed = Math.hypot(pts[0][0] - pts[n - 1][0], pts[0][1] - pts[n - 1][1]) < 2.2, m = closed ? n - 1 : n, out = new Array(n);
    for (let i = 0; i < n; i++) {
      let sx = 0, sy = 0, c = 0;
      for (let k = -r; k <= r; k++) {
        let j = i + k;
        if (closed) j = ((j % m) + m) % m; else if (j < 0 || j >= n) continue;
        sx += pts[j][0]; sy += pts[j][1]; c++;
      }
      out[i] = [sx / c, sy / c];
    }
    if (closed) out[n - 1] = out[0];
    return out;
  }

  // marching squares: ordered polylines (plate px) where F crosses thr on a grid of `step` px cells
  function traceContours(F, gw, gh, ox, oy, step, thr, minPts = 5) {
    const adj = new Map(), segs = [], pos = new Map(), at = (i, j) => F[j * gw + i];
    const ip = (i0, j0, i1, j1) => {
      const a = at(i0, j0), b = at(i1, j1), t = Math.abs(b - a) < 1e-6 ? 0.5 : (thr - a) / (b - a);
      return [ox + (i0 + (i1 - i0) * t) * step, oy + (j0 + (j1 - j0) * t) * step];
    };
    const link = (e, k) => { const l = adj.get(e); if (l) l.push(k); else adj.set(e, [k]); };
    for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
      const a = at(i, j) > thr, b = at(i + 1, j) > thr, c = at(i + 1, j + 1) > thr, d = at(i, j + 1) > thr;
      if (a === b && b === c && c === d) continue;
      const T = (j * gw + i) * 2, R = (j * gw + i + 1) * 2 + 1, B = ((j + 1) * gw + i) * 2, L = (j * gw + i) * 2 + 1;
      const cross = [];
      if (a !== b) cross.push(T);
      if (b !== c) cross.push(R);
      if (c !== d) cross.push(B);
      if (d !== a) cross.push(L);
      let pairs;
      if (cross.length === 2) pairs = [cross];
      else { const mid = (at(i, j) + at(i + 1, j) + at(i + 1, j + 1) + at(i, j + 1)) * 0.25 > thr; pairs = mid === a ? [[T, R], [B, L]] : [[L, T], [R, B]]; }
      const put = (e) => { if (!pos.has(e)) pos.set(e, e === T ? ip(i, j, i + 1, j) : e === R ? ip(i + 1, j, i + 1, j + 1) : e === B ? ip(i, j + 1, i + 1, j + 1) : ip(i, j, i, j + 1)); };
      for (const [e1, e2] of pairs) { put(e1); put(e2); segs.push([e1, e2]); link(e1, segs.length - 1); link(e2, segs.length - 1); }
    }
    const used = new Uint8Array(segs.length), lines = [];
    const walk = (e, chain) => {
      for (;;) {
        const list = adj.get(e);
        let k = -1;
        if (list) for (let u = 0; u < list.length; u++) if (!used[list[u]]) { k = list[u]; break; }
        if (k < 0) return;
        used[k] = 1; e = segs[k][0] === e ? segs[k][1] : segs[k][0]; chain.push(e);
      }
    };
    for (let k = 0; k < segs.length; k++) {
      if (used[k]) continue;
      used[k] = 1;
      const fwd = [segs[k][0], segs[k][1]], back = [];
      walk(fwd[1], fwd); walk(fwd[0], back);
      const ids = [...back.reverse(), ...fwd];
      if (ids.length > minPts) lines.push(ids.map((e) => pos.get(e)));
    }
    return lines;
  }

  // exact squared EDT (Felzenszwalb & Huttenlocher); insideEDT: distance in cells from inside (F >= thr) to outside
  function edt1d(f, n, d, v, z) {
    let k = 0;
    v[0] = 0; z[0] = -1e20; z[1] = 1e20;
    for (let q = 1; q < n; q++) {
      let s;
      for (;;) { const vk = v[k]; s = ((f[q] + q * q) - (f[vk] + vk * vk)) / (2 * q - 2 * vk); if (s > z[k]) break; k--; }
      k++; v[k] = q; z[k] = s; z[k + 1] = 1e20;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; const dx = q - v[k]; d[q] = dx * dx + f[v[k]]; }
  }
  function insideEDT(F, gw, gh, thr = 0.5) {
    const INF = 1e12, N = Math.max(gw, gh), g = new Float32Array(gw * gh);
    const f = new Float32Array(N), d = new Float32Array(N), v = new Int32Array(N), z = new Float32Array(N + 1);
    for (let i = 0; i < gw * gh; i++) g[i] = F[i] >= thr ? INF : 0;
    for (let x = 0; x < gw; x++) { for (let y = 0; y < gh; y++) f[y] = g[y * gw + x]; edt1d(f, gh, d, v, z); for (let y = 0; y < gh; y++) g[y * gw + x] = d[y]; }
    for (let y = 0; y < gh; y++) { const row = y * gw; for (let x = 0; x < gw; x++) f[x] = g[row + x]; edt1d(f, gw, d, v, z); for (let x = 0; x < gw; x++) g[row + x] = Math.sqrt(d[x]); }
    return g;
  }
  function sampleGrid(F, gw, gh, ox, oy, step, x, y) {
    const fx = clamp((x - ox) / step, 0, gw - 1.001), fy = clamp((y - oy) / step, 0, gh - 1.001);
    const i = fx | 0, j = fy | 0, a = fx - i, b = fy - j, k = j * gw + i;
    return (1 - b) * ((1 - a) * F[k] + a * F[k + 1]) + b * ((1 - a) * F[k + gw] + a * F[k + gw + 1]);
  }
  const at = (G, F) => (x, y) => sampleGrid(F, G.gw, G.gh, G.ox, G.oy, G.st, x, y);
  // a [0, 1] coverage raster of vector drawing on grid G (plate px in, cells out)
  function raster(G, draw, blurPx = 0) {
    const c = makeCanvas(G.gw, G.gh), x = c.getContext('2d', { willReadFrequently: true });
    x.setTransform(1 / G.st, 0, 0, 1 / G.st, -G.ox / G.st, -G.oy / G.st);
    x.fillStyle = x.strokeStyle = '#fff';
    x.lineCap = x.lineJoin = 'round';
    draw(x);
    const d = x.getImageData(0, 0, G.gw, G.gh).data, F = new Float32Array(G.gw * G.gh);
    c.width = c.height = 0;
    for (let i = 0; i < F.length; i++) F[i] = d[i * 4 + 3] / 255;
    if (blurPx) MM.blur(F, G.gw, G.gh, blurPx / G.st, 2);
    return F;
  }
  const blurPx = (F, G, r, passes) => MM.blur(F, G.gw, G.gh, r / G.st, passes);

  /* ---------- the multi-plate drawing context ----------
     targets: [{ ctx, kind }] with kind 'mono' (everything as drawn), a plate name ('black' | 'sienna' | 'blue') or
     'woods' (a track of the woods layer's own ink, for the wash footprints). */
  const LAYER = {
    relief: 'sienna', furrows: 'sienna', glacis: 'sienna', worksDitch: 'sienna',
    water: 'blue', hydroType: 'blue',
    orchard: 'black', hedge: 'black', woods: 'black', scarp: 'black', parade: 'black', towers: 'black',
    worksCrest: 'black', roads: 'black', crossings: 'black', yards: 'black', buildings: 'black', type: 'black',
  };
  const PAPER_LUM = 0.299 * 252 + 0.587 * 250 + 0.114 * 233, DEN = PAPER_LUM - 35;
  const colours = new Map();
  let probe = null;
  function rgba(c) {
    let v = colours.get(c);
    if (v) return v;
    if (!probe) probe = makeCanvas(1, 1).getContext('2d');
    probe.fillStyle = '#000'; probe.fillStyle = c;
    const s = probe.fillStyle;
    if (s[0] === '#') v = [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16), 1];
    else { const m = s.match(/[\d.]+/g).map(Number); v = [m[0], m[1], m[2], m.length > 3 ? m[3] : 1]; }
    if (colours.size > 4000) colours.clear();
    colours.set(c, v);
    return v;
  }
  function modeOf(kind, layer) {
    if (kind === 'mono') return 'own';
    if (kind === 'woods') return layer === 'woods' ? 'own' : 'off';
    return LAYER[layer] === kind ? 'own' : 'other';
  }
  function trColour(c, mode) {
    if (mode === 'own' || typeof c !== 'string') return c;
    if (mode === 'off') return 'rgba(0,0,0,0)';
    const [r, g, b, a] = rgba(c), lum = 0.299 * r + 0.587 * g + 0.114 * b;
    // knock the other plates back by this mark's own ink coverage (paper knocks back fully)
    const k = lum >= PAPER_LUM - 0.5 ? a : a * clamp((PAPER_LUM - lum) / DEN, 0, 1);
    return 'rgba(252,250,233,' + k.toFixed(4) + ')';
  }
  const DRAWS = new Set(['fill', 'stroke', 'fillRect', 'strokeRect', 'fillText', 'strokeText', 'drawImage', 'clearRect']);
  function plateCtx(targets, layerName) {
    const state = { fill: '#000', stroke: '#000', layer: layerName || 'relief' };
    const stack = [];
    for (const t of targets) t.mode = modeOf(t.kind, state.layer);
    const apply = () => {
      for (const t of targets) { t.mode = modeOf(t.kind, state.layer); t.ctx.fillStyle = trColour(state.fill, t.mode); t.ctx.strokeStyle = trColour(state.stroke, t.mode); }
    };
    const fns = new Map();
    const api = {
      targets,
      isPlate: true,
      layer(name) { if (name !== state.layer) { state.layer = name; apply(); } },
      layerName: () => state.layer,
      save() { stack.push([state.fill, state.stroke]); for (const t of targets) t.ctx.save(); },
      restore() {
        for (const t of targets) t.ctx.restore();
        const s = stack.pop();
        if (s) { state.fill = s[0]; state.stroke = s[1]; }
        apply();
      },
      // an empty transparent layer the same size and transform, drawn later with composite()
      offscreen(name) {
        const t2 = targets.map((t) => {
          const c = makeCanvas(t.ctx.canvas.width, t.ctx.canvas.height), x = c.getContext('2d');
          x.setTransform(t.ctx.getTransform());
          return { ctx: x, kind: t.kind };
        });
        return plateCtx(t2, name || state.layer);
      },
      composite(L) {
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (t.mode === 'off' && L.targets[i].mode === 'off') continue;
          t.ctx.save(); t.ctx.setTransform(1, 0, 0, 1, 0, 0); t.ctx.globalAlpha = 1; t.ctx.globalCompositeOperation = 'source-over';
          t.ctx.drawImage(L.targets[i].ctx.canvas, 0, 0);
          t.ctx.restore();
        }
      },
      free() { for (const t of targets) t.ctx.canvas.width = t.ctx.canvas.height = 0; },
    };
    return new Proxy(api, {
      has(_, prop) { return prop in api || prop in targets[0].ctx; },
      get(_, prop) {
        if (prop in api) return api[prop];
        if (prop === 'fillStyle') return state.fill;
        if (prop === 'strokeStyle') return state.stroke;
        const t0 = targets[0].ctx, v = t0[prop];
        if (typeof v !== 'function') return v;
        let f = fns.get(prop);
        if (!f) {
          const draws = DRAWS.has(prop);
          f = (...args) => {
            let r;
            for (const t of targets) {
              if (draws && t.mode === 'off') continue;
              r = t.ctx[prop](...args);
            }
            return r;
          };
          fns.set(prop, f);
        }
        return f;
      },
      set(_, prop, val) {
        if (prop === 'fillStyle') { state.fill = val; for (const t of targets) t.ctx.fillStyle = trColour(val, t.mode); }
        else if (prop === 'strokeStyle') { state.stroke = val; for (const t of targets) t.ctx.strokeStyle = trColour(val, t.mode); }
        else for (const t of targets) t.ctx[prop] = val;
        return true;
      },
    });
  }

  // strokes bucketed by width and alpha, so tens of thousands of marks cost a few hundred stroke() calls
  class Batch {
    constructor() { this.m = new Map(); }
    path(w, a) {
      const wq = Math.max(1, Math.round(w * 25)), aq = Math.max(1, Math.round(clamp(a, 0, 1) * 50)), k = wq * 64 + aq;
      let p = this.m.get(k);
      if (!p) { p = new Path2D(); this.m.set(k, p); }
      return p;
    }
    seg(x0, y0, x1, y1, w, a) { const p = this.path(w, a); p.moveTo(x0, y0); p.lineTo(x1, y1); }
    flush(g, colour = ink) {
      for (const [k, p] of this.m) { g.lineWidth = Math.floor(k / 64) / 25; g.strokeStyle = colour((k % 64) / 50); g.stroke(p); }
      this.m.clear();
    }
  }

  /* ---------- burinKit: the shared copperplate primitives (Pass 03a, Standing Craft Rule) ----------
     Every mark is a FILLED ribbon, never a stroked constant-width line: tremor along the cut, pressure breathing,
     pointed entry and exit, natural ink pauses, and a feather(x, y) factor that thins a cut to nothing instead of
     clipping it. Ribbons are bucketed by plate layer and alpha, so a whole feature costs a handful of fill() calls.
       line(pts, o)   a hand-cut hairline along a polyline
                      o: w body width (plate px), a alpha, tremor (px), tremorScale, breathe 0..1, taper / taperIn /
                      taperOut / taperBreak (px), breaks { rate (share left uninked), scale, minInk }, feather, layer
       fleck(x, y, o) an irregular ink dot (jittered, slightly elongated polygon; no two alike)  o: r, a, layer
       curl(x, y, o)  a broken micro-curl: a short tapered curved cut                            o: r, w, a, layer
       halo(pts, o)   a narrow paper relief under a line, so it survives across hachures        o: w, a, layer
       flush(g, c)    paper first, then ink, each on its own plate layer (g.layer); c(a) an optional ink colour
     unit is plate px per mm (MM.PXMM × sc.f); sizes in the options are plate px unless noted. */
  function burinKit(seed, unit) {
    const nT = new MM.Perlin(seed + 201), nP = new MM.Perlin(seed + 211), nL = new MM.Perlin(seed + 223), rnd = MM.rng(seed + 233);
    const inks = new Map(), paper = new Map();
    const bucket = (store, key) => { let p = store.get(key); if (!p) store.set(key, (p = new Path2D())); return p; };
    const aq = (a) => Math.max(1, Math.round(clamp(a, 0, 1) * 40));
    let lineId = 0;
    // resample a polyline every ds, as flat [x, y, s] triples
    function resample(pts, ds) {
      const out = [pts[0][0], pts[0][1], 0];
      let s = 0, carry = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i][0], ay = pts[i][1], dx = pts[i + 1][0] - ax, dy = pts[i + 1][1] - ay, L = Math.hypot(dx, dy);
        if (!L) continue;
        let t = ds - carry;
        while (t <= L) { s += ds; out.push(ax + (dx * t) / L, ay + (dy * t) / L, s); t += ds; }
        carry = L - (t - ds);
      }
      const n = out.length, lx = pts[pts.length - 1][0], ly = pts[pts.length - 1][1], d = Math.hypot(lx - out[n - 3], ly - out[n - 2]);
      if (d > ds * 0.3) out.push(lx, ly, s + d);
      return out;
    }
    function ribbon(p, Q, NX, NY, HW, i0, i1) {
      p.moveTo(Q[3 * i0] + NX[i0] * HW[i0], Q[3 * i0 + 1] + NY[i0] * HW[i0]);
      for (let i = i0 + 1; i <= i1; i++) p.lineTo(Q[3 * i] + NX[i] * HW[i], Q[3 * i + 1] + NY[i] * HW[i]);
      for (let i = i1; i >= i0; i--) p.lineTo(Q[3 * i] - NX[i] * HW[i], Q[3 * i + 1] - NY[i] * HW[i]);
      p.closePath();
    }
    // o.wAt(x, y, nx, ny, s), when given, scales the cut's width point by point (a bank swelling into shadow)
    function line(pts, o) {
      if (!pts || pts.length < 2) return;
      const id = ++lineId * 7.31, ds = o.ds ?? (0.4 * unit) / 2.7;
      const Q = resample(pts, ds), n = Q.length / 3;
      if (n < 3) return;
      const NX = new Float32Array(n), NY = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = Q[3 * b] - Q[3 * a], dy = Q[3 * b + 1] - Q[3 * a + 1], L = Math.hypot(dx, dy) || 1;
        NX[i] = -dy / L; NY[i] = dx / L;
      }
      // tremor: two octaves of slow noise along the cut, displaced along the normal (the hand stays disciplined)
      const tr = o.tremor ?? 0.12, tl = o.tremorScale ?? 2.2 * unit;
      if (tr) for (let i = 0; i < n; i++) {
        const s = Q[3 * i + 2], off = tr * (0.72 * nT.noise(s / tl, id) + 0.28 * nT.noise(s / (0.33 * tl) + 9, id - 3));
        Q[3 * i] += NX[i] * off; Q[3 * i + 1] += NY[i] * off;
      }
      const Fe = new Float32Array(n);
      for (let i = 0; i < n; i++) Fe[i] = o.feather ? clamp(o.feather(Q[3 * i], Q[3 * i + 1]), 0, 1) : 1;
      // ink on/off along the cut: natural pauses from slow noise, never a regular dash cadence
      const br = o.breaks, on = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        let ok = Fe[i] > 0.1;
        if (ok && br && br.rate > 0) {
          const s = Q[3 * i + 2], v = 0.7 * nL.noise(s / br.scale, id + 40) + 0.3 * nL.noise(s / (0.37 * br.scale), id - 17);
          ok = v > (br.rate - 0.5) * 0.62;
        }
        on[i] = ok ? 1 : 0;
      }
      // pieces, dropping crumbs shorter than minInk (they would print as dirt)
      const minInk = br?.minInk ?? 0.5 * unit, w = o.w ?? 0.26, breathe = o.breathe ?? 0.35, layer = o.layer || 'furrows', wAt = o.wAt, HW = new Float32Array(n);
      for (let i = 0; i < n;) {
        if (!on[i]) { i++; continue; }
        let j = i;
        while (j + 1 < n && on[j + 1]) j++;
        const i0 = i, i1 = j, s0 = Q[3 * i0 + 2], s1 = Q[3 * i1 + 2], len = s1 - s0;
        i = j + 1;
        if (len < minInk) continue;
        // the true ends enter and leave with the full taper; a break only lifts the burin briefly
        const tIn = Math.min((i0 === 0 ? o.taperIn : o.taperBreak) ?? o.taper ?? 0.9 * unit, 0.45 * len) || 1;
        const tOut = Math.min((i1 === n - 1 ? o.taperOut : o.taperBreak) ?? o.taper ?? 0.9 * unit, 0.45 * len) || 1;
        const p = bucket(inks, layer + '|' + aq((o.a ?? 0.75) * (0.86 + 0.14 * rnd())));
        for (let k = i0; k <= i1; k++) {
          const s = Q[3 * k + 2], tip = Math.pow(smoothstep(0, 1, Math.min(1, (s - s0) / tIn)), 0.8) * Math.pow(smoothstep(0, 1, Math.min(1, (s1 - s) / tOut)), 0.8);
          const press = 1 - breathe + breathe * (0.5 + 0.5 * nP.noise(s / (1.7 * unit), id + 5)) * 1.25;
          HW[k] = 0.5 * w * (wAt ? wAt(Q[3 * k], Q[3 * k + 1], NX[k], NY[k], s) : 1) * (0.06 + 0.94 * tip) * press * smoothstep(0.1, 0.7, Fe[k]);
        }
        ribbon(p, Q, NX, NY, HW, i0, i1);
      }
    }
    function fleck(x, y, o) {
      const r = o.r, k = 5 + Math.floor(rnd() * 3), ang = rnd() * Math.PI, el = 1 + 0.7 * rnd(), ca = Math.cos(ang), sa = Math.sin(ang);
      const p = bucket(inks, (o.layer || 'hedge') + '|' + aq((o.a ?? 0.75) * (0.8 + 0.2 * rnd())));
      for (let i = 0; i < k; i++) {
        const t = (i / k) * Math.PI * 2 + (rnd() - 0.5) * 0.6, rr = r * (0.7 + 0.5 * rnd()), ex = Math.cos(t) * rr * el, ey = Math.sin(t) * rr;
        const px = x + ex * ca - ey * sa, py = y + ex * sa + ey * ca;
        if (i) p.lineTo(px, py); else p.moveTo(px, py);
      }
      p.closePath();
    }
    function curl(x, y, o) {
      const r = o.r * (0.7 + 0.6 * rnd()), span = 1.1 + 1.6 * rnd(), a0 = rnd() * Math.PI * 2, dir = rnd() < 0.5 ? 1 : -1, grow = 0.75 + 0.5 * rnd(), m = 9, pts = [];
      for (let i = 0; i <= m; i++) { const t = i / m, a = a0 + dir * span * t, rr = r * (1 + (grow - 1) * t); pts.push([x + Math.cos(a) * rr, y + Math.sin(a) * rr]); }
      line(pts, { w: o.w ?? 0.3, a: o.a ?? 0.7, tremor: 0, breathe: 0.2, taperIn: 0.4 * r * span, taperOut: 0.6 * r * span, layer: o.layer || 'hedge', ds: 0.15 });
    }
    function halo(pts, o) {
      if (!pts || pts.length < 2 || !(o.a > 0.01)) return;
      const p = bucket(paper, (o.layer || 'hedge') + '|' + aq(o.a) + '|' + Math.max(1, Math.round(o.w * 20)));
      p.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) p.lineTo(pts[i][0], pts[i][1]);
    }
    // colour(a): the ink colour at alpha a (default the plate ink); the hex grid prints in its own grid colour
    function flush(g, colour = ink) {
      if (!inks.size && !paper.size) return;
      g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
      for (const [k, p] of paper) {
        const [layer, q, w] = k.split('|');
        g.layer(layer); g.lineWidth = w / 20; g.strokeStyle = 'rgba(252,250,233,' + (q / 40).toFixed(3) + ')'; g.stroke(p);
      }
      for (const [k, p] of inks) { const [layer, q] = k.split('|'); g.layer(layer); g.fillStyle = colour(q / 40); g.fill(p); }
      g.restore();
      inks.clear(); paper.clear();
    }
    return { line, fleck, curl, halo, flush, rnd, noise: nL, unit };
  }
  
  /* ---------- the plate scene: the document in plate px ---------- */
  function scene(doc) {
    const MS = MM.Kinds.markScale(doc), f = PS / MS, T = (p) => [p[0] * f, p[1] * f];
    const R = MM._render, dense0 = MM.densePaths(doc);
    const dense = {
      roads: dense0.roads.map((r) => { const pts = r.pts.map(T); return { ref: r.ref, pts, cum: cumLen(pts) }; }),
      rivers: dense0.rivers.map((r) => ({ ref: r.ref, pts: r.pts.map(T), widths: r.widths.map((w) => w * f) })),
      works: dense0.works.map((w) => ({ ref: w.ref, pts: w.pts.map(T) })),
    };
    const hex = MM.Kinds.hiddenGrid(doc);
    const cells = MM.Hex.cover(doc, 4).map(([q, r]) => {
      const [x, y] = MM.Hex.center(q, r, doc), h = doc.hexes[MM.Hex.key(q, r)];
      return { q, r, x: x * f, y: y * f, e: h ? h.e | 0 : 0, t: h ? h.t || null : null };
    });
    const bigRivers = (doc.bigRivers || []).filter((b) => b.pts.length >= 3).map((b) => ({ island: !!b.island, pts: b.pts.map(T) }));
    const sea = doc.sea ? doc.sea.rings.map((R) => R.map(T)) : null; // the imported sea (js/coast.js), even-odd
    const scaleB = (b) => {
      const o = { x: b.x * f, y: b.y * f, w: b.w * f, h: b.h * f, ang: b.ang };
      if (b.L) o.L = { dx: b.L.dx * f, dy: b.L.dy * f, w: b.L.w * f, h: b.L.h * f };
      return o;
    };
    const tws = doc.towns.map((town) => {
      const tw = R.townWalls(town, doc, dense0);
      return { town, tw: { walls: tw.walls, poly: tw.poly ? tw.poly.map(T) : null, buildings: tw.buildings.map(scaleB) } };
    });
    const gms = (doc.houses || []).map((h) => {
      const gm = MM.housePlace(h, doc, dense0);
      return { h, gm: { x: gm.x * f, y: gm.y * f, ang: gm.ang, flip: gm.flip, rects: gm.rects.map((r) => r.map((v) => v * f)) } };
    });
    const forts = (doc.forts || []).map((ft) => {
      const fg = MM.fortGeometry(ft, doc.hexSize);
      return { f: ft, fg: { main: fg.main.map(T), outworks: fg.outworks.map((P) => P.map(T)), buildings: fg.buildings.map(scaleB), R: fg.R * f } };
    });
    const parcels = (doc.parcels || []).filter((p) => p.pts && p.pts.length >= 3).map((p) => Object.assign({}, p, { pts: p.pts.map(T), seed: p.seed | 0 }));
    const bridges = MM.bridges(doc, dense0).map((b) => Object.assign({}, b, { x: b.x * f, y: b.y * f, w: b.w * f }));
    return {
      doc, f, MS, HS: doc.hexSize * f, hk: (doc.hexSize * f) / PS, W: doc.width * f, H: doc.height * f, hidden: hex,
      orient: doc.orient, seed: doc.seed | 0, dense, dense0, cells, bigRivers, sea, tws, gms, forts, parcels, bridges,
      roadWidth: (doc.style.roadWidth * doc.hexSize) / MS, // renderDoc has already sized it for hidden hexes
    };
  }

  /* ---------- water and marsh fields (Pass 03B) ---------- */
  // organic river widths on the hand-engraved line: pinches at riffles, swells on bends
  function organicRiver(rv, seed) {
    const pts = rv.pts, cum = cumLen(pts), full = Math.max(...rv.widths, 0);
    const P = new MM.Perlin(seed + 773);
    const widths = rv.widths.map((w0, i) => {
      if (rv.ref.canal || w0 < 4) return w0;
      let bend = 0;
      if (i > 2 && i < pts.length - 3) {
        const ax = pts[i][0] - pts[i - 3][0], ay = pts[i][1] - pts[i - 3][1], bx = pts[i + 3][0] - pts[i][0], by = pts[i + 3][1] - pts[i][1];
        const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
        bend = Math.max(0, 1 - (ax * bx + ay * by) / (la * lb));
      }
      const mod = 1 + 0.24 * P.noise(cum[i] / 48, full * 0.13) + 0.12 * P.noise(cum[i] / 19, full * 0.37) + 0.22 * Math.min(0.6, bend);
      return w0 * clamp(mod, 0.68, 1.42);
    });
    return { ref: rv.ref, pts, cum, widths, full };
  }
  function waterFields(sc) {
    const { W, H, HS, hk, seed } = sc;
    const st = Math.max(1, Math.sqrt((W * H) / 2.6e6)), pad = 54;
    const G = { st, ox: -pad, oy: -pad, gw: Math.ceil((W + 2 * pad) / st) + 1, gh: Math.ceil((H + 2 * pad) / st) + 1 };
    const N = G.gw * G.gh, noise = new MM.Perlin(seed + 71);
    let F = new Float32Array(N);
    const each = (fn) => { for (let j = 0, i = 0; j < G.gh; j++) for (let u = 0; u < G.gw; u++, i++) fn(i, G.ox + u * st, G.oy + j * st); };
    const waterHexes = sc.cells.filter((c) => c.t === 'water');
    if (waterHexes.length) {
      F = raster(G, (x) => { for (const h of waterHexes) { path(x, MM.Hex.corners(h.x, h.y, HS * 1.03, sc.orient), true); x.fill(); } });
      blurPx(F, G, 13 * hk, 3);
      each((i, px, py) => { if (F[i] < 0.02 || F[i] > 0.995) return; F[i] += 0.24 * noise.fbm(px / (52 * hk), py / (52 * hk), 2) + 0.08 * noise.noise(px / (17 * hk), py / (17 * hk)); });
      blurPx(F, G, 1.5, 2);
    }
    const bigWater = sc.bigRivers.filter((b) => !b.island), islands = sc.bigRivers.filter((b) => b.island);
    if (bigWater.length) {
      const B = raster(G, (x) => { for (const b of bigWater) { path(x, MM.closedSmooth(b.pts, 3), true); x.fill(); } }, 2);
      for (let i = 0; i < N; i++) if (B[i] > F[i]) F[i] = B[i];
    }
    // the sea, exactly on the imported shore (the engraver's tremor below still works the edge)
    if (sc.sea) {
      const Sm = raster(G, (x) => { x.beginPath(); for (const R of sc.sea) { R.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.closePath(); } x.fill('evenodd'); });
      for (let i = 0; i < N; i++) if (Sm[i] > F[i]) F[i] = Sm[i];
    }
    const natural = sc.dense.rivers.filter((r) => !r.ref.canal);
    const denseRivers = natural.map((rv, idx) => organicRiver(rv, seed + idx * 97));
    const denseCanals = sc.dense.rivers.filter((r) => r.ref.canal && r.ref.pts.length >= 2).map((rv) => ({ ref: rv.ref, pts: rv.ref.pts.map((p) => [p[0] * sc.f, p[1] * sc.f]), dense: rv.pts, full: Math.max(...rv.widths, 1.8) }));
    const wide = denseRivers.filter((rv) => Math.max(...rv.widths) >= 4.4);
    if (wide.length) {
      const Rr = raster(G, (x) => {
        for (const rv of wide) for (let i = 0; i < rv.pts.length - 1; i++) {
          const w = (rv.widths[i] + rv.widths[i + 1]) * 0.5;
          if (w < 4.4) continue;
          x.lineWidth = w; x.beginPath(); x.moveTo(rv.pts[i][0], rv.pts[i][1]); x.lineTo(rv.pts[i + 1][0], rv.pts[i + 1][1]); x.stroke();
        }
      }, 1.4);
      for (let i = 0; i < N; i++) if (Rr[i] > F[i]) F[i] = Rr[i];
    }
    let islandMask = null;
    if (islands.length) {
      const I = raster(G, (x) => { for (const b of islands) { path(x, MM.closedSmooth(b.pts, 2), true); x.fill(); } }, 1.4);
      const iNoise = new MM.Perlin(seed + 409);
      each((i, px, py) => { if (I[i] < 0.04 || I[i] > 0.96) return; I[i] = clamp(I[i] + 0.17 * iNoise.noise(px / 19, py / 19) + 0.09 * iNoise.noise(px / 8.5, py / 8.5), 0, 1); });
      blurPx(I, G, 0.7, 1);
      islandMask = I;
      for (let i = 0; i < N; i++) F[i] = Math.min(F[i], 1 - I[i]);
    }
    const any = waterHexes.length || bigWater.length || wide.length || !!sc.sea;
    if (any) {
      const nMed = new MM.Perlin(seed + 223), nFine = new MM.Perlin(seed + 601);
      each((i, px, py) => {
        if (F[i] < 0.05 || F[i] > 0.95) return;
        const env = 4 * F[i] * (1 - F[i]);
        F[i] = clamp(F[i] + env * (0.14 * nMed.noise(px / 23, py / 23) + 0.095 * nFine.noise(px / 9.2, py / 9.2)), 0, 1);
      });
      blurPx(F, G, 0.75, 1);
    }
    // the margin keeps the edge values, so water leaving the sheet draws no bank along the frame
    const m = 4;
    for (let j = 0; j < G.gh; j++) for (let i = 0; i < G.gw; i++) {
      if (i < m || i >= G.gw - m || j < m || j >= G.gh - m) F[j * G.gw + i] = F[clamp(j, m, G.gh - m - 1) * G.gw + clamp(i, m, G.gw - m - 1)];
    }
    const wf = { F, G, gw: G.gw, gh: G.gh, ox: G.ox, oy: G.oy, st, denseRivers, denseCanals, any: !!any, islandMask };
    if (!any) return wf;
    const D = insideEDT(F, G.gw, G.gh, 0.5);
    for (let i = 0; i < N; i++) D[i] *= st;
    const Dnear = D.slice(), Dfar = D.slice();
    blurPx(Dnear, G, 1.4, 2); blurPx(Dfar, G, 7.2, 3);
    const Ds = new Float32Array(N);
    for (let i = 0; i < N; i++) { if (F[i] < 0.5) continue; const t = smoothstep(5, 22, D[i]); Ds[i] = Dnear[i] * (1 - t) + Dfar[i] * t; }
    const rN1 = new MM.Perlin(seed + 881), rN2 = new MM.Perlin(seed + 997), De = new Float32Array(N), Dg = new Float32Array(N);
    for (let j = 1; j < G.gh - 1; j++) for (let i = 1; i < G.gw - 1; i++) {
      const k = j * G.gw + i;
      if (F[k] < 0.5) continue;
      const px = G.ox + i * st, py = G.oy + j * st;
      De[k] = Math.max(0.01, Ds[k] + smoothstep(0.6, 5.0, D[k]) * (0.72 * rN1.noise(px / 32, py / 32) + 0.36 * rN2.noise(px / 13, py / 13)));
      Dg[k] = Math.hypot((Ds[k + 1] - Ds[k - 1]) * 0.5, (Ds[k + G.gw] - Ds[k - G.gw]) * 0.5) / st;
    }
    let islandDist = null;
    if (islandMask) { islandDist = insideEDT(islandMask, G.gw, G.gh, 0.5); for (let i = 0; i < N; i++) islandDist[i] *= st; }
    return Object.assign(wf, { D, Dsmooth: Ds, Dengraved: De, Dgrad: Dg, islandDist });
  }
  function marshFields(sc, wf) {
    const hexes = sc.cells.filter((c) => c.t === 'marsh');
    if (!hexes.length) return null;
    const G = wf.G, N = G.gw * G.gh, noise = new MM.Perlin(sc.seed + 313), hk = sc.hk;
    const M = raster(G, (x) => { for (const h of hexes) { path(x, MM.Hex.corners(h.x, h.y, sc.HS * 1.03, sc.orient), true); x.fill(); } });
    blurPx(M, G, 14 * hk, 3);
    for (let j = 0, i = 0; j < G.gh; j++) for (let u = 0; u < G.gw; u++, i++) {
      if (M[i] < 0.02) continue;
      const px = G.ox + u * G.st, py = G.oy + j * G.st;
      M[i] += 0.28 * noise.fbm(px / (44 * hk), py / (44 * hk), 2) + 0.09 * noise.noise(px / (14 * hk), py / (14 * hk));
      if (wf.F[i] > 0.25) M[i] = 0;
    }
    blurPx(M, G, 2, 2);
    const MD = insideEDT(M, G.gw, G.gh, 0.5);
    for (let i = 0; i < N; i++) MD[i] *= G.st;
    const P = new Float32Array(N), pN = new MM.Perlin(sc.seed + 523);
    for (let j = 0, i = 0; j < G.gh; j++) for (let u = 0; u < G.gw; u++, i++) {
      if (MD[i] < 13) continue;
      const px = G.ox + u * G.st, py = G.oy + j * G.st, v = pN.noise(px / 54, py / 21) + 0.3 * pN.noise(px / 22, py / 11), env = smoothstep(13, 28, MD[i]);
      if (v * env > 0.26) P[i] = clamp((v * env - 0.26) / 0.14, 0, 1);
    }
    blurPx(P, G, 2.2, 2);
    const PD = insideEDT(P, G.gw, G.gh, 0.5);
    for (let i = 0; i < N; i++) PD[i] *= G.st;
    return { M, MD, P, PD, G, gw: G.gw, gh: G.gh, ox: G.ox, oy: G.oy, st: G.st };
  }

  /* ---------- relief (Pass 01 Dufour hachures) ----------
     The field: each level is the outline of its hexes (Pass 07C), smoothed at landform scale and allowed to wander
     within a corridor round the true hex edge, then stacked as a terrace that is flat on top and slopes only at its
     outline. A run of same-level hexes is one hill, a lone hex a round one, and a summit stays open paper. */
  function reliefField(sc) {
    // LS is the landform scale. A battle map's plate hex is always PS; on maps with hidden hexes (area, campaign)
    // the terrain hexes are smaller, and landforms are shaped over a few of them rather than hex by hex
    const { W, H, hk } = sc, HS = sc.HS, LS = Math.max(HS, 0.8 * PS);
    const top = sc.cells.reduce((m, c) => Math.max(m, c.e), 0);
    if (!top) return null;
    const pad = 48, step = clamp(3 * hk, 1.2, 3), cols = Math.ceil((W + 2 * pad) / step) + 1, rows = Math.ceil((H + 2 * pad) / step) + 1;
    const G = { gw: cols, gh: rows, ox: -pad, oy: -pad, st: step }, N = cols * rows;
    const corr = 0.33 * LS, smoothR = (0.75 * LS) / step, close = 0.85 * HS;
    const P = (s) => new MM.Perlin(sc.seed + s), nWander = P(11), nOut = P(23), nIn = P(29), nSpur = P(31);
    // fields that do not depend on the level: where the outline wanders, how wide the slope is, where spurs run
    const wander = new Float32Array(N), outW = new Float32Array(N), inW = new Float32Array(N), spur = new Float32Array(N);
    const Lw = 2.6 * LS, Ls = 0.55 * LS;
    for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) {
      const x = i * step - pad, y = j * step - pad;
      // long swings plus a shorter lobe, so a lone hill is never a clean circle
      wander[k] = (nWander.noise(x / Lw, y / Lw) + 0.45 * nWander.noise(x / (Lw * 0.45) + 9, y / (Lw * 0.45)) + 0.9 * nWander.noise(x / (1.1 * LS) - 4, y / (1.1 * LS))) * 1.2;
      outW[k] = LS * 0.55 * (1 + 0.55 * nOut.noise(x / (1.9 * LS), y / (1.9 * LS)));
      inW[k] = LS * 0.5 * (1 + 0.35 * nIn.noise(x / (2.2 * LS), y / (2.2 * LS)));
      spur[k] = nSpur.noise(x / Ls, y / Ls) + 0.5 * nSpur.noise(x / (Ls * 0.5) + 3, y / (Ls * 0.5));
    }
    const raw = new Float32Array(N), inv = new Float32Array(N), not = (A) => { for (let k = 0; k < N; k++) inv[k] = 1 - A[k]; return inv; };
    for (let L = 1; L <= top; L++) {
      // the true outline of this level: signed distance to the union of its hexes. Inside, the distance is taken
      // from discs through the hex corners with the waists between them closed (grow, then shrink back), so a run
      // of hexes is one smooth hill and a summit opens as a round flat, never a little hexagon or a row of beads
      const M = raster(G, (x) => { for (const h of sc.cells) if (h.e >= L) { path(x, MM.Hex.corners(h.x, h.y, HS * 1.01, sc.orient), true); x.fill(); } });
      const C = raster(G, (x) => { for (const h of sc.cells) if (h.e >= L) { x.beginPath(); x.arc(h.x, h.y, HS, 0, 7); x.fill(); } });
      const grown = insideEDT(not(C), cols, rows, 0.5);
      for (let k = 0; k < N; k++) C[k] = grown[k] * step <= close ? 1 : 0;
      const kept = insideEDT(C, cols, rows, 0.5);
      for (let k = 0; k < N; k++) C[k] = kept[k] * step > close ? 1 : 0;
      const din = insideEDT(C, cols, rows, 0.5), dout = insideEDT(not(M), cols, rows, 0.5), sdHex = new Float32Array(N);
      for (let k = 0; k < N; k++) sdHex[k] = dout[k] > 0 ? -dout[k] * step : din[k] * step;
      // blurring a distance field rounds the outline without shrinking a lone hex much
      const sd = sdHex.slice();
      MM.blur(sd, cols, rows, smoothR, 3);
      for (let k = 0; k < N; k++) {
        // the wander moves the outline and the brow above it (so a summit opens off-centre and lobed), not the
        // middle of a broad hill; outside, the corridor keeps bays clear ground
        let s = sd[k] + wander[k] * corr * (1 - smoothstep(0.55 * LS, 0.95 * LS, Math.abs(sd[k])));
        s = clamp(s, Math.min(sdHex[k] - corr, 0.04 * LS), sdHex[k] + corr);
        // spurs and re-entrants: the foot of the slope breaks up, the brow stays put
        const ow = Math.max(0.25 * LS, outW[k]);
        s += spur[k] * 0.3 * LS * smoothstep(0, ow, -s);
        raw[k] += smoothstep(-ow, Math.max(0.3 * LS, inW[k]), s);
      }
    }
    // a slow warp, so the slope lines keep a hand-drawn drift
    const z = new Float64Array(N), w = new MM.Perlin(sc.seed), wp = 3.6 * (3 / step) * hk;
    z.set(raw);
    for (let j = 5; j < rows - 5; j++) for (let i = 5; i < cols - 5; i++) {
      const x = i * step - pad, y = j * step - pad;
      const u = clamp(i + wp * w.noise(x / (88 * hk), y / (88 * hk)), 0, cols - 2), v = clamp(j + wp * w.noise(x / (88 * hk) + 18, y / (88 * hk)), 0, rows - 2);
      const a = u % 1, b = v % 1, k = Math.floor(u) + Math.floor(v) * cols;
      z[j * cols + i] = (1 - b) * ((1 - a) * raw[k] + a * raw[k + 1]) + b * ((1 - a) * raw[k + cols] + a * raw[k + cols + 1]);
    }
    // the gradient per plate px, for the flow lines
    const gx = new Float32Array(N), gy = new Float32Array(N);
    for (let j = 1; j < rows - 1; j++) for (let i = 1, k = j * cols + 1; i < cols - 1; i++, k++) {
      gx[k] = (z[k + 1] - z[k - 1]) / (2 * step); gy[k] = (z[k + cols] - z[k - cols]) / (2 * step);
    }
    return { z, gx, gy, top, LS, pad, step, cols, rows };
  }

  /* The hachures are evenly spaced flow lines (after Jobard & Lefer): seeds along contours inside every level's
     slope, then beside every stroke already cut, so courses fill out without fanning on round hills or crowding in
     hollows. A line runs uphill and downhill until it reaches its terrace's flat, the foot of the course, clear
     ground or another line, so a hex level still reads as one course and a level step stays a clean break.
     Pass 01b, a disciplined burin: the landform stays organic, the cut does not. Lines follow a smoothed copy of the
     fall line, so neighbours run locally parallel and a group turns gradually with the slope; each piece is cut as
     a straight or barely bowed line of nearly even width. Tone comes from close fine strokes (closer and heavier
     facing south-east, wider-spaced hairlines facing north-west), never from a wiggle inside one line.
     Pass 01c, continuous tone: a long course is not cut as separate rows that butt (pale seams) or overlap (dark
     knots) along a contour, but as one flow line broken into short dashes (Lehmann's rows). Each line breaks at its
     own height, so the breaks scatter like brickwork and the direction carries straight on through them; weight
     rises gently with steepness, so a steep face darkens by a tone, not into a black band.
     Pass 02c, adaptive relief beneath woodland: cover(x, y) is the woods' own falloff depth (0 open ground and the
     thinning fringe, 1 full cover). Under full cover the hachure ink drops by up to half, so the curls read over the
     slope, while the brow of each level, the step down onto the next level and steep faces keep most of their tone,
     so ridgelines and level outlines carry on unbroken through a wood. The reduction is evaluated at every point of
     a cut (its width), with the cut's alpha taken from its least reduced point, so a stroke that leaves the wood
     prints at full strength on open ground. Geometry and spacing never change, only ink. */
  const HACH = { pitch: 1.35, step: 1.1, stop: 0.62, seed: 0.92, minSlope: 0.3, bow: 0.07, dirBlur: 0.22, rows: 2, gap: 1.1, stagger: 0.75, bend: 0.2 };
  const UNDER_WOODS = { lift: 0.5, from: 0.12, to: 0.85, keep: 0.85 };
  function drawRelief(g, sc, RF, exclude, gain = 1, cover = null) {
    if (!RF) return;
    const { W, H } = sc, { z, gx, gy, pad, step, cols, rows, top, LS: HS } = RF;
    const rand = MM.rng(sc.seed), noise = new MM.Perlin(sc.seed + 41), fills = new Map();
    // wedges are filled in a few paths by alpha; overlapping wedges of one path print once, as one cut would
    const fillFor = (a) => { const q = Math.max(1, Math.round(a * 50)); let p = fills.get(q); if (!p) fills.set(q, (p = new Path2D())); return p; };
    const ds = HACH.step, nr = HACH.rows;
    const sample = (F, x, y) => {
      const fx = clamp((x + pad) / step, 0, cols - 1.001), fy = clamp((y + pad) / step, 0, rows - 1.001);
      const i = fx | 0, j = fy | 0, k = i + j * cols, a = fx - i, b = fy - j;
      return (1 - b) * ((1 - a) * F[k] + a * F[k + 1]) + b * ((1 - a) * F[k + cols] + a * F[k + cols + 1]);
    };
    // the direction field: the gradient smoothed at a fraction of the landform scale, so strokes in a group stay
    // parallel and turn with the hill rather than with every ripple of the outline (kept on the cached field)
    if (!RF.dir) {
      const dx = Float32Array.from(gx), dy = Float32Array.from(gy), r = Math.max(1, (HACH.dirBlur * HS) / step);
      MM.blur(dx, cols, rows, r, 2); MM.blur(dy, cols, rows, r, 2);
      RF.dir = { dx, dy };
    }
    const { dx: sgx, dy: sgy } = RF.dir;
    // facing of the fall line: 1 = downhill to the south-east (shadow), 0 = north-west (light)
    const faceAt = (x, y) => { const a = sample(sgx, x, y), b = sample(sgy, x, y), m = Math.hypot(a, b) || 1; return clamp(0.5 - (0.354 * (a + b)) / m, 0, 1); };
    // stroke spacing tightens on the shadow side: the tone is carried by more strokes, not only by fatter ones
    const pitchAt = (face) => HACH.pitch * (1.3 - 0.42 * face);
    // every cut point, bucketed on a grid wide enough for the loosest spacing test
    const M = 40, cs = HACH.seed * pitchAt(0), ow = Math.ceil((W + 2 * M) / cs), oh = Math.ceil((H + 2 * M) / cs), cell = new Array(ow * oh);
    const cellOf = (x, y) => { const i = Math.floor((x + M) / cs), j = Math.floor((y + M) / cs); return i < 0 || j < 0 || i >= ow || j >= oh ? -1 : j * ow + i; };
    const near = (x, y, r, id) => {
      const i0 = Math.floor((x + M) / cs), j0 = Math.floor((y + M) / cs), r2 = r * r;
      for (let j = j0 - 1; j <= j0 + 1; j++) {
        if (j < 0 || j >= oh) continue;
        for (let i = i0 - 1; i <= i0 + 1; i++) {
          if (i < 0 || i >= ow) continue;
          const L = cell[j * ow + i];
          if (!L) continue;
          for (let q = 0; q < L.length; q += 3) if (L[q + 2] !== id && (L[q] - x) ** 2 + (L[q + 1] - y) ** 2 < r2) return true;
        }
      }
      return false;
    };
    const mark = (x, y, id) => { const c = cellOf(x, y); if (c < 0) return; (cell[c] || (cell[c] = [])).push(x, y, id); };
    const inside = (x, y) => x > -30 && y > -30 && x < W + 30 && y < H + 30;
    const slopeAt = (x, y) => Math.hypot(sample(gx, x, y), sample(gy, x, y)) * HS;
    // ink factor under woodland for a point of course c (1 = full); see Pass 02c above
    const UW = UNDER_WOODS, under = cover && ((x, y, c) => {
      const d = smoothstep(UW.from, UW.to, cover(x, y));
      if (!d) return 1;
      const h = sample(z, x, y);
      const brow = 1 - smoothstep(0.05, 0.2, c + 0.5 - h); // the brow of a level: its outline stays dark
      const foot = c > 0.6 ? 1 - smoothstep(0.04, 0.16, h - (c - 0.5)) : 0; // the step onto the next level down
      const steep = smoothstep(1.5, 2.3, slopeAt(x, y)); // steep faces keep their tone
      return 1 - UW.lift * d * (1 - UW.keep * Math.max(brow, steep, 0.6 * foot));
    });

    // one flow line from (x, y), uphill then downhill, kept inside course c (one level's slope)
    function trace(x0, y0, c, id, face, rStop) {
      const lo = c - 0.5, hi = c + 0.5, lit = 1 - face;
      // staggered ends in bundles: slow noise lifts the tops and feet of whole groups, with only a little scatter,
      // so ends step along the course instead of fraying one by one. The top stops short of the flat (open
      // summit), the foot feathers out early on the light side
      const rag = Math.max(0, noise.noise(x0 / 11 + 31, y0 / 11)), ragT = Math.max(0, noise.noise(x0 / 9 - 17, y0 / 9));
      const hiTop = hi - (0.03 + 0.035 * rand() + 0.025 * lit + 0.12 * ragT);
      const loFoot = lo + (c > 0.5 ? 0.03 * rand() - 0.025 : 0.04 + 0.025 * rand()) + 0.025 * lit + 0.16 * rag;
      const cap = 0.5 * HS + 8, out = [[], []];
      for (let side = 0; side < 2; side++) {
        const sgn = side ? -1 : 1, pts = out[side];
        let x = x0, y = y0, len = 0;
        while (len < cap) {
          if (slopeAt(x, y) < HACH.minSlope) break;
          let ax = sample(sgx, x, y), ay = sample(sgy, x, y);
          const m = Math.hypot(ax, ay);
          if (!m) break;
          ax /= m; ay /= m;
          const nx = x + sgn * ds * ax, ny = y + sgn * ds * ay;
          const h = sample(z, nx, ny);
          if (sgn > 0 ? h > hiTop : h < loFoot) break;
          if (!inside(nx, ny) || exclude(nx, ny) > 0.45 || near(nx, ny, rStop, id)) break;
          x = nx; y = ny; len += ds;
          pts.push(x, y);
        }
      }
      // top (brow) to foot
      const up = out[0], dn = out[1], P = [];
      for (let i = up.length - 2; i >= 0; i -= 2) P.push(up[i], up[i + 1]);
      P.push(x0, y0);
      for (let i = 0; i < dn.length; i += 2) P.push(dn[i], dn[i + 1]);
      return P;
    }

    // the line broken into dashes at its own row heights: each break is lifted or lowered per line (a little
    // scatter on a slow drift), so the breaks of neighbours never line up into a seam along the contour. Pieces
    // shorter than a few pitches would print as stipple, so a short (steep) course stays one cut
    function dashes(P, c, pitch) {
      const n = P.length / 2, minPts = Math.ceil((4.5 * pitch) / ds), out = [];
      if (n < 2 * minPts + 2) return [[0, n]];
      let a = 0;
      for (let j = nr - 1; j >= 1; j--) {
        const mx = P[0] + P[2 * n - 2], my = P[1] + P[2 * n - 1];
        const hb = c - 0.5 + (j + HACH.stagger * (rand() - 0.5) + 0.12 * noise.noise(mx / 14 + 3, my / 14 - 8)) / nr;
        if (n - a < 2 * minPts + 1) break;
        // where the chosen height falls too near either end, the break is scattered over the room there is, so
        // breaks on a short face never pile up at one distance from the brow
        let b = a + 1;
        while (b < n - 1 && sample(z, P[2 * b], P[2 * b + 1]) > hb) b++;
        if (b < a + minPts || b > n - minPts) b = a + minPts + Math.floor(rand() * (n - a - 2 * minPts + 1));
        out.push([a, b]);
        a = b + Math.max(0, Math.round(HACH.gap / ds) - 1);
      }
      out.push([a, n]);
      return out;
    }

    // the flow line straightened into a burin cut: a chord with at most a slight bow through the line's middle,
    // resampled every step so the spacing tests see the line as printed. Where the flow line bends more than a
    // fraction of a pitch away from its chord (a saddle, the nose of a spur) the chord would cut across its
    // neighbours and print as a dark knot, so the line is cut as a few straight pieces (Douglas-Peucker) whose
    // joints are eased, turning by degrees instead of in one kink
    function straighten(P, a, b, pitch) {
      const x0 = P[2 * a], y0 = P[2 * a + 1], x1 = P[2 * b - 2], y1 = P[2 * b - 1];
      const L = Math.hypot(x1 - x0, y1 - y0);
      if (L < 1e-3) return null;
      const tol = HACH.bend * pitch, keep = [a];
      (function split(i, j) {
        const ax = P[2 * i], ay = P[2 * i + 1], ex = P[2 * j] - ax, ey = P[2 * j + 1] - ay, el = Math.hypot(ex, ey) || 1;
        let best = 0, bi = -1;
        for (let t = i + 1; t < j; t++) {
          const d = Math.abs((P[2 * t] - ax) * ey - (P[2 * t + 1] - ay) * ex) / el;
          if (d > best) { best = d; bi = t; }
        }
        if (best > tol && bi - i > 1 && j - bi > 1) { split(i, bi); keep.push(bi); split(bi, j); }
      })(a, b - 1);
      keep.push(b - 1);
      if (keep.length === 2) {
        const h = (a + b - 1) >> 1, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
        // sagitta of the flow line at its middle, kept to a small fraction of the chord
        let sx = P[2 * h] - mx, sy = P[2 * h + 1] - my;
        const sm = Math.hypot(sx, sy), lim = HACH.bow * L;
        if (sm > lim) { sx *= lim / sm; sy *= lim / sm; }
        const cx = mx + 2 * sx, cy = my + 2 * sy, m = Math.max(2, Math.ceil(L / ds)), Q = new Float32Array(2 * (m + 1));
        for (let i = 0; i <= m; i++) {
          const t = i / m, u = (1 - t) * (1 - t), v = 2 * t * (1 - t), d = t * t;
          Q[2 * i] = u * x0 + v * cx + d * x1; Q[2 * i + 1] = u * y0 + v * cy + d * y1;
        }
        return { Q, L };
      }
      // the straight pieces, resampled every step, then the joints eased by a short running mean (ends fixed)
      const pts = [];
      for (let s = 0; s < keep.length - 1; s++) {
        const p = keep[s], q = keep[s + 1], ax = P[2 * p], ay = P[2 * p + 1], bx = P[2 * q], by = P[2 * q + 1];
        const m = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / ds));
        for (let i = s ? 1 : 0; i <= m; i++) pts.push(ax + ((bx - ax) * i) / m, ay + ((by - ay) * i) / m);
      }
      let Q = Float32Array.from(pts);
      const n = Q.length / 2;
      for (let pass = 0; pass < 2; pass++) {
        const R = Q.slice();
        for (let i = 1; i < n - 1; i++) { R[2 * i] = (Q[2 * i - 2] + 2 * Q[2 * i] + Q[2 * i + 2]) / 4; R[2 * i + 1] = (Q[2 * i - 1] + 2 * Q[2 * i + 1] + Q[2 * i + 3]) / 4; }
        Q = R;
      }
      return { Q, L };
    }

    // a nearly even burin cut along Q, weighted by light and steepness. brow / foot: the piece starts under the
    // brow or ends at the foot of the course; a break between two dashes of one line has both ends softly tapered
    function cut(P, a, b, id, pitch, brow, foot, lineW, c) {
      if (b - a < 3) return null;
      const S = straighten(P, a, b, pitch);
      if (!S) return null;
      const { Q, L } = S, n = Q.length / 2;
      for (let i = 0; i < n; i++) mark(Q[2 * i], Q[2 * i + 1], id);
      const x0 = Q[0], y0 = Q[1], x1 = Q[2 * n - 2], y1 = Q[2 * n - 1];
      // facing of the piece from its own downhill direction
      const face = clamp(0.5 + (0.354 * (x1 - x0 + y1 - y0)) / L, 0, 1), dark = face ** 1.3;
      if (L < 2.6 + 0.8 * (1 - face) || lineW <= 0) return Q;
      const cov = lineW * (0.14 + 0.52 * dark);
      const w = clamp(cov * pitch, 0.2, 0.5 * pitch), al = clamp((0.62 + 0.38 * dark) * Math.min(1.2, 0.6 + 0.4 * gain), 0.08, 1);
      // under woodland: ink factor per point; the alpha takes the square root of the least reduced point and the
      // width carries the rest, so every point prints at its own factor and nothing pale reaches open ground
      let K = null, ka = 1;
      if (under) {
        let kmax = 0;
        K = new Float32Array(n);
        for (let i = 0; i < n; i++) { K[i] = under(Q[2 * i], Q[2 * i + 1], c); if (K[i] > kmax) kmax = K[i]; }
        if (kmax >= 0.999 && K.every((k) => k >= 0.999)) K = null; else ka = Math.sqrt(kmax);
      }
      const p = fillFor(al * ka), R = new Float32Array(2 * n);
      // a slightly finer entry under the brow, a slight taper at the foot of the slope, and short soft ends at a break
      const t0 = brow ? 0.22 : 0.3, t1 = foot ? 0.4 : 0.3, e0 = brow ? 0.14 : 0.1, e1 = foot ? 0.6 : 0.9;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1), hw = (K ? K[i] / ka : 1) * 0.5 * w * (1 - t0 + t0 * smoothstep(0, e0, u)) * (1 - t1 * smoothstep(e1, 1, u));
        const x = Q[2 * i], y = Q[2 * i + 1], i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1);
        let tx = Q[2 * i1] - Q[2 * i0], ty = Q[2 * i1 + 1] - Q[2 * i0 + 1];
        const tl = Math.hypot(tx, ty) || 1;
        tx /= tl; ty /= tl;
        if (i) p.lineTo(x - ty * hw, y + tx * hw); else p.moveTo(x - ty * hw, y + tx * hw);
        R[2 * i] = x + ty * hw; R[2 * i + 1] = y - tx * hw;
      }
      for (let i = n - 1; i >= 0; i--) p.lineTo(R[2 * i], R[2 * i + 1]);
      p.closePath();
      return Q;
    }

    // seeds along the middle contour of every row, a little uneven, then beside each new stroke (breadth first);
    // rows go from the top of each level down, so the long lines of a course are laid before its short fill-ins
    let id = 0;
    const queue = [];
    for (let c = 0.5; c < top; c++)
      for (let k = nr - 1; k >= 0; k--)
        for (const pts of traceContours(z, cols, rows, -pad, -pad, step, c - 0.5 + (k + 0.5) / nr, 2)) {
          let rest = rand() * HACH.pitch;
          for (let i = 0; i < pts.length - 1; i++) {
            const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], len = Math.hypot(dx, dy);
            while (rest < len) { queue.push(pts[i][0] + (dx * rest) / len, pts[i][1] + (dy * rest) / len, c); rest += HACH.pitch * (0.96 + 0.08 * rand()); }
            rest -= len;
          }
        }
    for (let qi = 0; qi < queue.length; qi += 3) {
      const x = queue[qi], y = queue[qi + 1], c = queue[qi + 2];
      if (!inside(x, y) || exclude(x, y) > 0.6) continue;
      const h = sample(z, x, y);
      if (h < c - 0.52 || h > c + 0.52 || slopeAt(x, y) < HACH.minSlope * 1.5) continue;
      const face = faceAt(x, y), pitch = pitchAt(face);
      if (near(x, y, HACH.seed * pitch, -1)) continue;
      const P = trace(x, y, c, ++id, face, HACH.stop * pitch);
      if (P.length < 6) continue;
      // weight per line, never along it: steepness at the middle (Lehmann, gently, so a steep face is a tone and
      // not a band), light, and a slow group variation. The light side is thinned in bundles with a little scatter
      const n = P.length / 2, mi = n >> 1, mx = P[2 * mi], my = P[2 * mi + 1];
      const lf = clamp(0.5 + (0.354 * (P[2 * n - 2] - P[0] + P[2 * n - 1] - P[1])) / (Math.hypot(P[2 * n - 2] - P[0], P[2 * n - 1] - P[1]) || 1), 0, 1);
      const bundle = noise.noise(mx / 17 - 5, my / 17 + 11);
      const drop = lf < 0.5 && 0.42 + 1.2 * lf + 0.35 * bundle + 0.25 * (rand() - 0.5) < 0.45;
      const steep = clamp(slopeAt(mx, my) / 1.35, 0.5, 1.9), stone = 0.72 + 0.28 * Math.sqrt(steep) - 0.1 * smoothstep(1.2, 1.9, steep);
      const group = 1 + 0.1 * noise.noise(mx / 23 + 7, my / 23) + 0.05 * (rand() - 0.5);
      const lineW = drop ? 0 : gain * group * stone;
      const parts = dashes(P, c, pitch);
      for (let d = 0; d < parts.length; d++) {
        const [a, b] = parts[d];
        const Q = cut(P, a, b, id, pitch, d === 0, d === parts.length - 1, lineW, c);
        if (!Q) continue;
        // candidate neighbours one pitch to either side, every few px along the cut
        const m = Q.length / 2, ax = Q[2 * m - 2] - Q[0], ay = Q[2 * m - 1] - Q[1], L = Math.hypot(ax, ay) || 1;
        for (let i = 1; i < m - 1; i += 2) {
          const o = pitch * (1.01 + 0.04 * rand());
          queue.push(Q[2 * i] - (ay / L) * o, Q[2 * i + 1] + (ax / L) * o, c, Q[2 * i] + (ay / L) * o, Q[2 * i + 1] - (ax / L) * o, c);
        }
      }
    }
    for (const [q, p] of fills) { g.fillStyle = 'rgba(35,47,38,' + (q / 50).toFixed(3) + ')'; g.fill(p); }
  }

  /* ---------- woods (Pass 02C Fine, mixed copperplate) ---------- */
  // trees are emitted into y-bands: per band trunks, then crown paper, then crown lines, so nearer crowns still
  // cover the trees behind them while a whole forest costs a few calls per band
  // the woods layer in the map's woodland style (js/imperial-woods.js); 'legacy' or an unknown style is Pass 02C
  function drawWoods(g, sc, forestCells, clearFn, density = 1, style = 'legacy', fp = null) {
    const fn = MM._imperialWoods && MM._imperialWoods[style];
    return fn ? fn(g, sc, forestCells, clearFn, density, fp) : drawWoodsLegacy(g, sc, forestCells, clearFn, density);
  }
  function drawWoodsLegacy(g, sc, forestCells, clearFn, density = 1) {
    if (!forestCells.length) return;
    const { W, H, hk } = sc, rng = MM.rng(sc.seed + 1852), noise = new MM.Perlin(sc.seed + 1838);
    const scale = 0.75, weight = scale ** -0.36, trees = [], bins = new Map(), BIN = 18, BW = Math.ceil(W / BIN) + 4;
    // forest cells hashed by position, so membership is a handful of distance tests
    const CB = 60 * hk, fb = new Map();
    for (const p of forestCells) { const k = Math.floor(p.x / CB) + Math.floor(p.y / CB) * 100003; (fb.get(k) || fb.set(k, []).get(k)).push(p); }
    const inForest = (x, y, edge) => {
      const ci = Math.floor(x / CB), cj = Math.floor(y / CB), e2 = edge * edge;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const l = fb.get(ci + i + (cj + j) * 100003);
        if (l) for (const p of l) if ((x - p.x) ** 2 + (y - p.y) ** 2 < e2) return true;
      }
      return false;
    };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of forestCells) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    x0 = Math.max(10, x0 - 50 * hk); y0 = Math.max(10, y0 - 50 * hk); x1 = Math.min(W - 10, x1 + 50 * hk); y1 = Math.min(H - 10, y1 + 50 * hk);
    if (x1 <= x0 || y1 <= y0) return;
    const tries = Math.round((9500 * ((x1 - x0) * (y1 - y0))) / (660 * 370) * clamp(density, 0.3, 2.5));
    const spacing = 10.5 * scale / Math.sqrt(clamp(density, 0.4, 2));
    for (let i = 0; i < tries; i++) {
      const x = x0 + rng() * (x1 - x0), y = y0 + rng() * (y1 - y0);
      const edge = (34 + 12 * noise.noise(x / 40 + 17, y / 36)) * hk;
      if (!inForest(x, y, edge)) continue;
      if (clearFn(x, y)) continue;
      const dn = noise.noise(x / 54, y / 54) + 0.45 * noise.noise(x / 19, y / 19);
      if (dn < -0.3 || rng() > 0.5 + dn) continue;
      const small = rng() < 0.16, size = (small ? 0.47 : 1) * (0.78 + 0.46 * rng());
      const bx = Math.floor(x / BIN) + 2, by = Math.floor(y / BIN) + 2;
      let blocked = false;
      for (let j = -1; j <= 1 && !blocked; j++) for (let k = -1; k <= 1; k++) {
        const grp = bins.get(bx + k + (by + j) * BW);
        if (grp && grp.some((p) => Math.hypot(x - p.x, y - p.y) < spacing * (size + p.size) * 0.52)) { blocked = true; break; }
      }
      if (blocked) continue;
      const t = { x, y, size, small, seed: i + 845 + sc.seed };
      trees.push(t);
      const key = bx + by * BW;
      (bins.get(key) || bins.set(key, []).get(key)).push(t);
    }
    trees.sort((a, b) => a.y - b.y);
    g.lineCap = 'round'; g.lineJoin = 'round';
    let i = 0;
    while (i < trees.length) {
      const y0b = trees[i].y, band = [];
      while (i < trees.length && trees[i].y - y0b < 3) band.push(trees[i++]);
      const under = new Batch(), lines = new Batch(), crowns = new Path2D();
      for (const t of band) emitTree(t, under, lines, crowns, noise, scale, weight);
      under.flush(g, (a) => 'rgba(40,49,38,' + a.toFixed(3) + ')');
      g.fillStyle = PAPER; g.fill(crowns);
      lines.flush(g, (a) => 'rgba(40,49,38,' + a.toFixed(3) + ')');
    }
  }
  function emitTree(t, under, lines, crowns, noise, scale, weight) {
    const r = MM.rng(t.seed), variety = MM.rng(t.seed * 97);
    const pine = !t.small && variety() < 0.095 + 0.16 * noise.noise(t.x / 63, t.y / 63 + 5);
    // a little affine stack: x' = a*x + c*y + e, y' = b*x + d*y + f
    let m = [1, 0, 0, 1, t.x, t.y];
    const mul = (n) => { m = [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]; };
    const P = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    const sx = () => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    mul([t.size * scale, 0, 0, t.size * scale, 0, 0]);
    const seg = (B, x0, y0, x1, y1, w) => { const a = P(x0, y0), b = P(x1, y1); B.seg(a[0], a[1], b[0], b[1], w * sx(), 1); };
    const line = (B, x0, y0, x1, y1, w = 0.8) => seg(B, x0, y0, x1, y1, w * weight);
    if (t.small) {
      for (let j = 0; j < 3; j++) {
        const cx = (j - 1) * 3, cy = 1 - r() * 3, rr = 1.5 + r() * 1.6, p = lines.path(1.3 * sx(), 1);
        for (let k = 0; k <= 8; k++) { const a = 2.7 + (3.9 * k) / 8, q = P(cx + rr * Math.cos(a), cy + rr * Math.sin(a)); k ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1]); }
      }
      seg(lines, -3, 3, 5, 3.3, 0.95);
      return;
    }
    for (let j = 0; j < 2; j++) line(under, -1 + r(), 6 + j * 1.35, (3 + r() * 4 - j) * scale, 6.1 + j * 1.35, 0.42 + r() * 0.3);
    line(under, 0, 6, 0.45, -2, 1.05 * Math.sqrt(scale)); line(under, 0, 5, -2, 2, 0.72);
    if (pine) {
      mul([0.78 + 0.18 * r(), 0, 0, 0.92 + 0.25 * r(), 0, 0]);
      line(lines, 0, -8, 0, 5, 1.05);
      for (let i = 0; i < 8; i++) for (const s of [-1, 1]) {
        const y = -7 + i * 1.35;
        line(lines, 0, y, s * (0.7 + i * 0.56) * (0.7 + 0.5 * r()), y + 1.6 + r(), 0.65 + r() * 0.5);
      }
      return;
    }
    mul([1, 0, 0, 1, 0, -1.8]);
    const rot = (r() - 0.5) * 0.54, c = Math.cos(rot), s = Math.sin(rot);
    mul([c, s, -s, c, 0, 0]);
    mul([0.86 + 0.38 * r(), 0, 0, 0.78 + 0.38 * r(), 0, 0]);
    const n = 4 + Math.floor(5 * r()), phase = r() * 6.28, R = 5.25, pts = [];
    for (let i = 0; i < n; i++) { const a = (i * 2 * Math.PI) / n + phase, d = R * (0.61 + 0.36 * r()); pts.push([d * Math.cos(a), d * Math.sin(a) * 0.87]); }
    const outline = new Path2D(), o0 = P(pts[0][0], pts[0][1]);
    outline.moveTo(o0[0], o0[1]);
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) * 2 * Math.PI) / n + phase, d = R * (1.34 + 0.42 * r()), q = P(d * Math.cos(a), d * Math.sin(a) * 0.91), e = P(pts[(i + 1) % n][0], pts[(i + 1) % n][1]);
      outline.quadraticCurveTo(q[0], q[1], e[0], e[1]);
    }
    outline.closePath();
    crowns.addPath(outline);
    lines.path(1.04 * weight * sx(), 1).addPath(outline);
    for (let i = 0; i < 7; i++) {
      const a = -0.55 + i * 0.45, d = 3.45 + r() * 0.8, px = d * Math.cos(a), py = d * Math.sin(a) * 0.84;
      line(lines, px, py, px - 1.4, py - 1.5 * r(), 0.76 + 0.48 * variety());
    }
    for (let i = 0; i < 3; i++) line(lines, r() * 4 - 3, r() * 3 - 3, r() * 3 - 1, r() * 2 - 1, 0.6);
  }

  /* ---------- hydrography (Pass 04 copperplate: every bank, water-line and channel is a burinKit cut) ---------- */
  const SEd = [SQ, SQ];
  const offsetPts = (pts, d) => { const n = normals(pts); return pts.map((p, i) => [p[0] + n[i][0] * (typeof d === 'function' ? d(i) : d), p[1] + n[i][1] * (typeof d === 'function' ? d(i) : d)]); };
  // how much a line's side faces the SE (0 lit … 1 full shadow), for a normal (nx, ny) and side s
  const seFace = (nx, ny, s = 1) => clamp(s * (nx * SEd[0] + ny * SEd[1]), 0, 1);
  function bankShadow(F, G, x, y) {
    const gx = sampleGrid(F, G.gw, G.gh, G.ox, G.oy, G.st, x + 2, y) - sampleGrid(F, G.gw, G.gh, G.ox, G.oy, G.st, x - 2, y);
    const gy = sampleGrid(F, G.gw, G.gh, G.ox, G.oy, G.st, x, y + 2) - sampleGrid(F, G.gw, G.gh, G.ox, G.oy, G.st, x, y - 2);
    return (gx * SQ + gy * SQ) / (Math.hypot(gx, gy) + 1e-5);
  }
  function drawWaterBodies(g, sc, wf, reach = 1) {
    if (!wf.any) return;
    const G = wf.G, M = MM.PXMM * sc.f, K = burinKit(sc.seed + 5100, M);
    const shores = traceContours(wf.F, G.gw, G.gh, G.ox, G.oy, G.st, 0.5, 6).map((l) => boxSmooth(l, 1));
    if (!shores.length) return;
    g.save();
    g.fillStyle = PAPER; g.beginPath();
    for (const l of shores) { l.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); }
    g.fill('evenodd');
    g.strokeStyle = PAPER; g.lineWidth = 2.2; g.lineJoin = 'round'; g.stroke();
    const field = wf.Dengraved, Dg = at(G, wf.Dgrad), bank = (x, y) => smoothstep(-0.3, 0.85, bankShadow(wf.F, G, x, y));
    let maxD = 0;
    for (let i = 0; i < field.length; i++) if (field[i] > maxD) maxD = field[i];
    // concentric water-lining: fine and close at the bank, the gap opening offshore, the cut thinning and pausing
    // more as it goes out; the first line or two still answer the bank's shadow
    let d = 1.3, gap = 1.32, idx = 0;
    const most = Math.max(2, Math.round(40 * clamp(reach, 0.1, 1.6)));
    while (d < maxD - 1 && idx < most) {
      const f = clamp(idx / 20, 0, 1), medial = idx <= 1 ? 0.12 : clamp(0.42 + (idx - 2) * 0.07, 0, 0.95), sh = idx === 0 ? 0.75 : idx === 1 ? 0.35 : 0;
      for (const raw of traceContours(field, G.gw, G.gh, G.ox, G.oy, G.st, d, 5)) {
        let perim = 0;
        for (let i = 1; i < raw.length; i++) perim += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
        const closed = Math.hypot(raw[0][0] - raw[raw.length - 1][0], raw[0][1] - raw[raw.length - 1][1]) < 3;
        if (perim < (closed ? 22 + d * 4.4 : 20)) continue;
        K.line(boxSmooth(raw, d > 14 ? 4 : d > 6 ? 2 : 1), {
          w: 0.36 - 0.14 * f, a: 0.9 - 0.24 * f, tremor: 0.09 + 0.1 * f, tremorScale: 2.8 * M, breathe: 0.38, taper: 0.9 * M, taperBreak: 0.45 * M,
          breaks: idx < 2 ? { rate: 0.02, scale: 4 * M, minInk: 1.2 * M } : { rate: 0.05 + 0.3 * f, scale: (2.4 + 2.2 * f) * M, minInk: 1 * M },
          feather: medial ? (x, y) => 1 - medial + medial * smoothstep(0.56, 0.88, Dg(x, y)) : null,
          wAt: sh ? (x, y) => 1 - 0.25 * sh + 1.1 * sh * bank(x, y) : null, layer: 'water',
        });
      }
      d += gap; gap = Math.min(4.6, gap * 1.075); idx++;
    }
    // the bank: a hairline on the lit shore swelling into a velvet cut where the bank falls into shadow
    for (const l of shores) K.line(l, { w: 0.46, a: 0.96, tremor: 0.1, tremorScale: 2.4 * M, breathe: 0.3, taper: 0.6 * M, taperBreak: 0.3 * M, breaks: { rate: 0.015, scale: 4 * M, minInk: 1.5 * M }, wAt: (x, y) => 0.72 + 2.29 * Math.pow(bank(x, y), 1.3), layer: 'water' });
    if (wf.islandDist) {
      const sR = MM.rng(sc.seed + 7121), n = Math.round((6500 * sc.W * sc.H) / (680 * 390)), nz = new MM.Perlin(sc.seed + 909);
      for (let i = 0; i < n; i++) {
        const sx = 6 + sR() * (sc.W - 12), sy = 6 + sR() * (sc.H - 12), id = sampleGrid(wf.islandDist, G.gw, G.gh, G.ox, G.oy, G.st, sx, sy);
        if (id < 1.6 || id > 14) continue;
        const cl = nz.noise(sx / 19, sy / 19) + 0.35 * nz.noise(sx / 8, sy / 8);
        if (sR() > (1 - smoothstep(2, 14, id)) * (0.45 + 0.65 * cl)) continue;
        K.fleck(sx, sy, { r: 0.3 + sR() * 0.24, a: 0.78, layer: 'water' });
      }
    }
    K.flush(g);
    g.restore();
  }
  // brooks: one tapering cut from a pointed source, swelling slowly downstream, its shadowed side a touch heavier;
  // a small river (3.6–4.7) is two fine banks, the NW bank heavier
  function drawBrooks(g, wf, sc) {
    const G = wf.G, M = MM.PXMM * sc.f, K = burinKit(sc.seed + 5200, M), sF = at(G, wf.F);
    for (const rv of wf.denseRivers) {
      const n = rv.pts.length, ok = (i) => { const w = (rv.widths[i] + rv.widths[Math.min(n - 1, i + 1)]) * 0.5; return w > 0 && w < 4.7 && sF(rv.pts[i][0], rv.pts[i][1]) <= 0.52; };
      for (let i = 0; i < n - 1;) {
        if (!ok(i)) { i++; continue; }
        let j = i;
        while (j + 1 < n && ok(j + 1)) j++;
        const pts = rv.pts.slice(i, j + 2 > n ? n : j + 2), ws = rv.widths.slice(i, i + pts.length), c = cumLen(pts), tot = c[c.length - 1];
        const src = i === 0 && rv.widths[0] < 1.2, mouth = j + 2 >= n && rv.widths[n - 1] < 1.2;
        i = j + 1;
        if (pts.length < 2 || tot < 2) continue;
        const wAtS = (s) => { let k = 0; while (k < c.length - 2 && c[k + 1] < s) k++; const t = clamp((s - c[k]) / ((c[k + 1] - c[k]) || 1), 0, 1); return ws[k] + (ws[k + 1] - ws[k]) * t; };
        const maxW = Math.max(...ws);
        K.halo(pts, { w: maxW >= 3.6 ? maxW + 1.6 : clamp(0.45 + maxW * 0.36, 0.45, 1.75) + 1.9, a: 1, layer: 'water' });
        if (maxW < 3.6) {
          K.line(pts, { w: 1, a: 0.94, tremor: 0.12, tremorScale: 2.4 * M, breathe: 0.3, taperIn: src ? Math.min(0.45 * tot, 4 * M) : 0.3 * M, taperOut: mouth ? 2 * M : 0.3 * M,
            wAt: (x, y, nx, ny, s) => clamp(0.36 + wAtS(s) * 0.36, 0.36, 1.6) * (0.9 + 0.47 * seFace(nx, ny, -1)), layer: 'water' });
        } else {
          for (const s of [-1, 1]) {
            const e = offsetPts(pts, (k) => s * (0.45 + smoothstep(3.6, 4.7, ws[k]) * (ws[k] * 0.5 - 0.45)));
            K.line(e, { w: 0.5, a: 0.95, tremor: 0.1, breathe: 0.3, taper: 0.6 * M, wAt: (x, y, nx, ny) => 0.8 + 1.64 * seFace(nx, ny, -s), layer: 'water' });
          }
        }
      }
    }
    K.flush(g);
  }
  // canals: a crisp ruled channel (the burin held steady along a straightedge), its shadowed bank heavier, fine
  // broken water-lines inside, a faint coping hairline and short tapered embankment ticks outside
  function drawCanals(g, wf, sc) {
    const items = wf.denseCanals.map((rv) => { const p = new Path2D(); rv.pts.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1]))); return { pts: rv.pts, w: rv.full, path: p }; });
    if (!items.length) return;
    const M = MM.PXMM * sc.f, K = burinKit(sc.seed + 5300, M), rnd = K.rnd;
    g.save();
    g.lineCap = 'butt'; g.lineJoin = 'miter'; g.miterLimit = 2.5; g.strokeStyle = PAPER;
    for (const it of items) { g.lineWidth = it.w + 6.5; g.stroke(it.path); }
    g.restore();
    for (const it of items) {
      const w = Math.max(1.8, it.w), pts = MM.densify(it.pts, 1.2), half = w * 0.5 + 0.35;
      for (const s of [-1, 1]) {
        const e = offsetPts(pts, s * half);
        // the bank whose water lies to its SE is the shadowed one
        K.line(e, { w: 0.55, a: 0.98, tremor: 0.035, tremorScale: 3 * M, breathe: 0.12, taper: 0.35 * M, wAt: (x, y, nx, ny) => 0.9 + 1.8 * smoothstep(0.1, 0.8, seFace(nx, ny, -s)), layer: 'water' });
        // coping: a second, finer ruled hairline just outside the bank
        K.line(offsetPts(pts, s * (half + 0.95)), { w: 0.22, a: 0.7, tremor: 0.035, breathe: 0.25, taper: 0.5 * M, breaks: { rate: 0.12, scale: 3 * M, minInk: 1.2 * M }, layer: 'water' });
        // embankment ticks, longer and darker on the shadowed side
        const n = normals(pts), cc = cumLen(pts);
        for (let k = 0, next = rnd() * 0.6 * M; k < pts.length; k++) {
          if (cc[k] < next) continue;
          next = cc[k] + (0.5 + 0.25 * rnd()) * M;
          const nx = n[k][0] * s, ny = n[k][1] * s, sh = 0.35 + 0.65 * smoothstep(0, 0.8, nx * SEd[0] + ny * SEd[1]), L0 = half + 1.35, L = (0.32 + 0.3 * rnd()) * M * (0.6 + 0.6 * sh);
          const x0 = pts[k][0] + nx * L0, y0 = pts[k][1] + ny * L0;
          K.line([[x0, y0], [x0 + nx * L * 0.5, y0 + ny * L * 0.5], [x0 + nx * L, y0 + ny * L]], { w: 0.22 + 0.12 * sh, a: 0.4 + 0.4 * sh, tremor: 0, breathe: 0.1, taperIn: 0.15 * L, taperOut: 0.7 * L, ds: 0.15, layer: 'water' });
        }
      }
      // inner water-lines, drawn off the shadowed bank
      const lines = w >= 9 ? [0.3, -0.05] : w >= 5 ? [0.18] : [];
      for (const fpos of lines) K.line(offsetPts(pts, (k) => fpos * w), { w: 0.22, a: 0.6, tremor: 0.05, breathe: 0.35, taper: 0.8 * M, taperBreak: 0.4 * M, breaks: { rate: 0.38, scale: 2.4 * M, minInk: 1 * M }, layer: 'water' });
    }
    K.flush(g);
  }
  /* ---------- marshes: Pass 03c, Option A (classic engraved marsh, Dufour / Siegfried) ----------
     Fine tapered horizontal water-dashes grouped in wet hollows, small clusters of sedge on the rims of the
     hollows, a few etched pools with fine water-lining, and an organic thinning towards the marsh edge (a cluster
     field decides how far in the cover thins, as in the woods). A lone marsh hex is drawn a touch fuller so it still
     reads as wetland at playing scale, but stays as airy as a large fen. Every mark comes from burinKit. */
  function marshDash(C, x, y, L, w, a, feather) {
    const { K, M, rnd } = C, bow = (rnd() - 0.5) * 0.12 * M, tilt = (rnd() - 0.5) * 0.05 * M, m = Math.max(3, Math.ceil(L / (0.45 * M))), pts = [];
    for (let i = 0; i <= m; i++) { const t = i / m; pts.push([x + L * t, y + tilt * t + bow * Math.sin(Math.PI * t)]); }
    K.line(pts, { w, a, tremor: 0.07, tremorScale: 1.6 * M, breathe: 0.45, taperIn: (0.3 + 0.25 * rnd()) * L, taperOut: (0.3 + 0.25 * rnd()) * L, feather, layer: 'water' });
  }
  // a sedge tuft: tapered blades fanning up from one base, over a short base hairline
  function marshTuft(C, x, y, h, blades, w, a) {
    const { K, rnd } = C, half = (blades - 1) / 2;
    for (let b = 0; b < blades; b++) {
      const o = b - half, ang = -Math.PI / 2 + o * 0.3 + (rnd() - 0.5) * 0.14, bl = h * (1 - Math.abs(o) * 0.17) * (0.85 + 0.3 * rnd()), bx = x + o * 0.11 * h;
      const mx = bx + Math.cos(ang) * bl * 0.5 - o * 0.02 * h, my = y + Math.sin(ang) * bl * 0.5;
      K.line([[bx, y], [mx, my], [bx + Math.cos(ang) * bl, y + Math.sin(ang) * bl]], { w: w * (1 - (0.15 * Math.abs(o)) / (half || 1)), a, tremor: 0, breathe: 0.1, taperIn: 0.12 * bl, taperOut: 0.75 * bl, ds: 0.12, layer: 'water' });
    }
    const L = h * (1.2 + 0.4 * rnd());
    K.line([[x - L / 2, y + 0.06 * h], [x + L / 2, y + 0.08 * h]], { w: w * 0.85, a: a * 0.85, tremor: 0, taperIn: 0.35 * L, taperOut: 0.35 * L, ds: 0.15, layer: 'water' });
  }
  // a small etched pool in a wet hollow: a paper ellipse, a broken tapered bank (heavier on its SE shore) and
  // two fine water-lines inside
  function marshPool(g, C, x, y, rx, ry) {
    const { K, M, rnd } = C, n = 28, ph = rnd() * Math.PI * 2, P = [];
    for (let i = 0; i <= n; i++) { const t = (i / n) * Math.PI * 2, k = 1 + 0.12 * Math.sin(2 * t + ph) + 0.06 * Math.sin(3 * t - ph); P.push([x + Math.cos(t) * rx * k, y + Math.sin(t) * ry * k]); }
    g.save(); g.fillStyle = PAPER; path(g, P, true); g.fill(); g.restore();
    const i0 = Math.round((1.75 / 2) * n), loop = P.slice(0, n), rot = loop.slice(i0).concat(loop.slice(0, i0)), lit = rot.slice(n / 2);
    K.line(rot.slice(0, n / 2 + 1).concat([lit[0]]), { w: 0.42, a: 0.92, tremor: 0.05, breathe: 0.4, taper: 0.4 * rx, breaks: { rate: 0.04, scale: 2 * M, minInk: 0.5 * M }, layer: 'water' });
    K.line(lit, { w: 0.26, a: 0.75, tremor: 0.05, breathe: 0.4, taper: 0.35 * rx, breaks: { rate: 0.3, scale: 1.2 * M, minInk: 0.4 * M }, layer: 'water' });
    for (let k = 0; k < 2; k++) {
      const v = ((k + 1) / 3) * 2 - 1, half = rx * Math.sqrt(Math.max(0, 1 - v * v)) * (0.55 + 0.15 * rnd()), yy = y + v * ry * 0.7, ox = (rnd() - 0.5) * 0.2 * rx;
      if (half > 0.35 * M) K.line([[x - half + ox, yy], [x + ox, yy + 0.02 * M], [x + half + ox, yy]], { w: 0.22, a: 0.65, tremor: 0.04, taperIn: 0.4 * half, taperOut: 0.4 * half, ds: 0.15, layer: 'water' });
    }
  }
  function drawMarsh(g, sc, mf, wf) {
    if (!mf) return;
    const G = mf.G, M = MM.PXMM * sc.f, K = burinKit(sc.seed + 4400, M), rnd = K.rnd, TAU = Math.PI * 2;
    const sM = at(G, mf.MD), sP = at(G, mf.P), sW = at(G, wf.F), sMk = at(G, mf.M);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of sc.cells) if (c.t === 'marsh') { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x); y1 = Math.max(y1, c.y); }
    const pad = 1.2 * sc.HS;
    x0 = Math.max(4, x0 - pad); y0 = Math.max(4, y0 - pad); x1 = Math.min(sc.W - 4, x1 + pad); y1 = Math.min(sc.H - 4, y1 + pad);
    if (!(x1 > x0 && y1 > y0)) return;
    const C = { K, M, rnd };
    const wetOK = (x, y) => sP(x, y) < 0.14 && sW(x, y) < 0.16;
    // isolation: how little marsh lies round a point, 1.5 hex out (a lone hex reads 1, a broad fen 0)
    const iso = (x, y) => { let s = 0; for (let k = 0; k < 8; k++) { const a = (k * TAU) / 8; s += sMk(x + Math.cos(a) * 1.5 * sc.HS, y + Math.sin(a) * 1.5 * sc.HS) > 0.5 ? 1 : 0; } return 1 - smoothstep(0.2, 0.55, s / 8); };
    // organic falloff from the marsh edge; a lone hex keeps a narrower fringe so its core stays full
    const nK = new MM.Perlin(sc.seed + 4419), nD = new MM.Perlin(sc.seed + 4411);
    const fr = (x, y, lone = 0) => {
      const e = smoothstep(0.2 * M, (4.5 - 1.3 * lone) * M, sM(x, y));
      if (e >= 1) return 1;
      const c = 0.5 + 0.5 * (0.6 * nK.noise(x / (1.5 * M), y / (1.1 * M)) + 0.4 * nK.noise(x / (4.5 * M) + 5, y / (3 * M)));
      return smoothstep(-0.1, 0.25, c - (0.95 * Math.pow(1 - e, 0.8) - 0.1));
    };
    const wet = (x, y) => nD.noise(x / (11 * M), y / (4.2 * M)) + 0.45 * nD.noise(x / (4 * M) + 7, y / (1.7 * M));
    // the marsh's own pools (mf.P): open paper, a firm tapered bank and fine broken water-lines inside
    const ls = traceContours(mf.P, G.gw, G.gh, G.ox, G.oy, G.st, 0.5, 6).map((l) => boxSmooth(l, 1));
    if (ls.length) {
      g.save(); g.fillStyle = PAPER; g.beginPath();
      for (const l of ls) { l.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); }
      g.fill('evenodd'); g.restore();
      for (const l of ls) K.line(l, { w: 0.36, a: 0.9, tremor: 0.12, breathe: 0.45, taper: 0.5 * M, taperBreak: 0.3 * M, breaks: { rate: 0.08, scale: 2 * M, minInk: 0.8 * M }, layer: 'water' });
      [0.6, 1.3].forEach((d, k) => {
        for (const l of traceContours(mf.PD, G.gw, G.gh, G.ox, G.oy, G.st, d * M, 5)) K.line(boxSmooth(l, 1), { w: 0.26 - 0.04 * k, a: 0.7 - 0.15 * k, tremor: 0.08, breathe: 0.4, taper: 0.5 * M, taperBreak: 0.3 * M, breaks: { rate: 0.3 + 0.12 * k, scale: 1.6 * M, minInk: 0.6 * M }, layer: 'water' });
      });
    }
    // small etched pools in the wettest hollows, well inside the marsh
    const pl = [];
    for (let i = 0; i < 400; i++) {
      const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0);
      if (!(wet(x, y) > 0.3 && sM(x, y) > 3 * M && wetOK(x, y) && fr(x, y) > 0.9) || pl.some((q) => Math.hypot(q[0] - x, (q[1] - y) * 1.6) < 7 * M)) continue;
      pl.push([x, y]);
    }
    for (const q of pl) { q[2] = (0.9 + 0.7 * rnd()) * M; q[3] = q[2] * (0.38 + 0.14 * rnd()); }
    const inPool = (x, y, m = 0.5 * M) => pl.some((q) => { const rx = q[2] + m, ry = q[3] + m * 0.7; return ((x - q[0]) / rx) ** 2 + ((y - q[1]) / ry) ** 2 < 1; });
    const feather = (x, y) => (wetOK(x, y) && !inPool(x, y, 0.25 * M) ? fr(x, y, iso(x, y)) : 0);
    // water-dashes: rows of fine tapered cuts, kept where the hollows are wet, thinning to the edge
    for (let y = y0; y < y1;) {
      let x = x0 + rnd() * 2 * M;
      while (x < x1) {
        const L = (1.3 + 2.8 * rnd()) * M, mx = x + L / 2, lone = iso(mx, y), v = wet(mx, y) + 0.22 * lone, f = fr(mx, y, lone);
        if (f > 0.05 && rnd() < Math.min(1, smoothstep(-0.28, 0.22, v) * (0.25 + 0.75 * f) * (1 + 0.3 * lone)) && wetOK(mx, y)) marshDash(C, x, y, L * (0.65 + 0.35 * smoothstep(-0.1, 0.4, v)), 0.36, 0.9, feather);
        x += L + (0.45 + 1.4 * rnd() - 0.2 * lone) * M;
      }
      y += 0.6 * M * (0.85 + 0.3 * rnd());
    }
    for (const q of pl) marshPool(g, C, q[0], q[1], q[2], q[3]);
    // sedge: small clusters on the rims of the wet hollows and beside the pools
    for (let i = 0, n = Math.round((((x1 - x0) * (y1 - y0)) / (M * M)) * 0.1); i < n; i++) {
      const x = x0 + rnd() * (x1 - x0), y = y0 + rnd() * (y1 - y0), lone = iso(x, y), v = wet(x, y), f = fr(x, y, lone);
      if (f < 0.4 || !wetOK(x, y) || inPool(x, y) || v < -0.4 - 0.15 * lone || v > 0.18 + 0.1 * lone || rnd() > 0.5 * f * (1 + 0.45 * lone)) continue;
      const k = 1 + Math.floor(rnd() * 2.5);
      for (let j = 0; j < k; j++) {
        const tx = x + (j ? (rnd() - 0.5) * 1.8 * M : 0), ty = y + (j ? (rnd() - 0.5) * 0.6 * M : 0);
        if (fr(tx, ty, lone) < 0.3 || !wetOK(tx, ty) || inPool(tx, ty)) continue;
        marshTuft(C, tx, ty, (0.8 + 0.4 * rnd()) * M, 3 + Math.floor(rnd() * 3), 0.3, 0.9);
      }
    }
    K.flush(g);
  }

  /* ---------- roads (Pass 04B) ---------- */
  function roadSpec(sc, rd) {
    const cls = rd.ref.cls || 'road', outer = sc.roadWidth * sc.MS * sc.f * (rd.ref.w ?? 1), r = V.road[cls] || V.road.road;
    return { cls, outer, edge: r.edge || 0, halo: r.halo, core: outer - 2 * (r.edge || 0) };
  }
  function handRoad(rd, seed, amp) {
    const P = new MM.Perlin(seed), pts = rd.pts, n = normals(pts), c = cumLen(pts);
    return pts.map((p, i) => { const o = amp * P.noise(c[i] / 46, 0.5); return [p[0] + n[i][0] * o, p[1] + n[i][1] * o]; });
  }

  /* ---------- field parcels ---------- */
  function scanRuns(poly, ang, sp, rnd, inset) {
    const a = (ang * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
    const P = poly.map(([x, y]) => [x * ca + y * sa, -x * sa + y * ca]), vs = P.map((p) => p[1]), v0 = Math.min(...vs), v1 = Math.max(...vs), out = [];
    for (let v = v0 + sp * 0.55; v < v1 - sp * 0.3; v += sp * (0.93 + 0.14 * rnd())) {
      const xs = [];
      for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; if ((p[1] > v) !== (q[1] > v)) xs.push(p[0] + ((q[0] - p[0]) * (v - p[1])) / (q[1] - p[1])); }
      xs.sort((m, n) => m - n);
      for (let i = 0; i + 1 < xs.length; i += 2) { const u0 = xs[i] + inset, u1 = xs[i + 1] - inset; if (u1 - u0 > 2) out.push({ v, u0, u1 }); }
    }
    return { runs: out, toWorld: (u, v) => [u * ca - v * sa, u * sa + v * ca] };
  }
  // hand-drawn parcels: furrows, pale, hedges and orchards are all cut with burinKit so they match the field hexes
  function drawParcels(g, sc) {
    const M = MM.PXMM * sc.f;
    for (const p of sc.parcels) {
      const rnd = MM.rng(p.seed + 11), noise = new MM.Perlin(p.seed + 5), th = p.thickness ?? 0.6, str = p.strength ?? 0.6, tex = p.texture || 'none';
      const K = burinKit((p.seed | 0) + 600, M);
      const edge = (x, y) => polyEdgeDist(p.pts, x, y);
      if ((tex === 'lines' || tex === 'cross') && str > 0) {
        const sp = (((2.2 + th * 2.3) * PS) / 36) * 1.02, ang = p.angle ?? 0;
        const dirs = tex === 'cross' ? [[ang, sp, 1], [ang + 90, sp * 1.38, 0.68]] : [[ang, sp, 1]];
        const w = 0.2 + 0.1 * th, a0 = 0.8 * clamp(0.45 + 0.9 * str, 0.3, 1.25);
        for (const [a, spacing, fade] of dirs) {
          const { runs, toWorld } = scanRuns(p.pts, a, spacing, rnd, 1.2);
          for (const r of runs) {
            // each furrow enters and leaves at its own point and feathers out before the hedge
            const u0 = r.u0 + 0.6 + 2.2 * (0.5 + 0.5 * noise.noise(r.u0 / 16, r.v / 14)), u1 = r.u1 - 0.6 - 2.2 * (0.5 + 0.5 * noise.noise(r.u1 / 16 + 7, r.v / 14));
            if (u1 - u0 < 0.8 * M) continue;
            const m = Math.max(2, Math.ceil((u1 - u0) / (0.5 * M))), P = [];
            for (let j = 0; j <= m; j++) P.push(toWorld(u0 + ((u1 - u0) * j) / m, r.v));
            K.line(P, {
              w, a: a0 * fade, tremor: 0.13, tremorScale: 2.2 * M, breathe: 0.45, taper: 0.85 * M, taperBreak: 0.3 * M,
              breaks: { rate: 0.14, scale: 1.8 * M, minInk: 0.7 * M }, layer: 'furrows', feather: (x, y) => smoothstep(0.2 * M, 1.4 * M, edge(x, y)),
            });
          }
        }
      } else if (tex === 'orchard') drawOrchard(g, p, rnd, M);
      const ring = MM.densify([...p.pts, p.pts[0]], 1.6);
      if (tex === 'pale') {
        // a pale of irregular posts: uneven flecks at an uneven step, never stamped circles
        const nr = normals(ring), c = cumLen(ring);
        for (let s = 0, i = 0; i < ring.length; i++) {
          if (c[i] < s) continue;
          const o = V.tremor * noise.noise(c[i] / 13, 7);
          K.fleck(ring[i][0] + nr[i][0] * o, ring[i][1] + nr[i][1] * o, { r: (0.1 + 0.05 * rnd()) * M, a: 0.62 });
          s = c[i] + 2.1 + rnd() * 1.4;
        }
      } else if (tex === 'orchard') orchardWall(g, p, M);
      else hedgeLine(K, ring, M, null, 0.18);
      K.flush(g);
    }
  }
  // one hedge or plot boundary: a hand-cut hairline with natural pauses, and sparse hedge marks (a fleck, a pair,
  // a broken curl) clustered by noise. feather(x, y) thins it towards open ground (null: full)
  function hedgeLine(K, P, M, feather, rate = 0.13, o = {}) {
    const rnd = K.rnd;
    K.line(P, { w: o.w ?? 0.36, a: o.a ?? 0.9, tremor: 0.27, tremorScale: 1.8 * M, breathe: 0.4, taper: 0.7 * M, taperBreak: 0.35 * M, breaks: { rate, scale: 1.4 * M, minInk: 0.8 * M }, feather, layer: 'hedge' });
    // hedge marks walk the whole line at an uneven step, whatever its vertex spacing
    let next = rnd() * 1.4 * M, s = 0;
    for (let i = 0; i < P.length - 1; i++) {
      const a = P[i], b = P[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) continue;
      const tx = (b[0] - a[0]) / L, ty = (b[1] - a[1]) / L;
      for (; next < s + L; next += (0.9 + 1.6 * rnd()) * M) {
        const t = next - s, x = a[0] + tx * t, y = a[1] + ty * t;
        if (K.noise.noise(x / (2.2 * M) + 11, y / (2.2 * M)) < 0.05 || (feather && feather(x, y) < 0.5)) continue;
        const side = (rnd() - 0.5) * 0.9, px = x - ty * side, py = y + tx * side, q = rnd();
        if (q < 0.55) K.fleck(px, py, { r: (0.1 + 0.08 * rnd()) * M, a: 0.8 });
        else if (q < 0.8) { K.fleck(px, py, { r: (0.07 + 0.05 * rnd()) * M, a: 0.72 }); K.fleck(px + tx * 0.35 * M + (rnd() - 0.5) * 0.2 * M, py + ty * 0.35 * M + (rnd() - 0.5) * 0.2 * M, { r: (0.06 + 0.05 * rnd()) * M, a: 0.7 }); }
        else K.curl(px, py, { r: (0.18 + 0.08 * rnd()) * M, w: 0.26, a: 0.7 });
      }
      s += L;
    }
  }
  /* ---------- orchards: Pass 03b, Option A (survey orchard rows) ----------
     Regular planted rows along the parcel's angle: each tree a tiny imperfect engraved ring (some with a centre
     dot) over a delicate tick of ground to the SE, inside a crisp cut wall whose SE runs carry a faint cast-shadow
     hairline. thickness spaces the rows, strength sets the ink. Every mark comes from burinKit. */
  const SE = [Math.SQRT1_2, Math.SQRT1_2];
  function ringPts(P, step) {
    const out = [];
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length], m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let j = 0; j < m; j++) out.push([a[0] + ((b[0] - a[0]) * j) / m, a[1] + ((b[1] - a[1]) * j) / m]);
    }
    out.push(out[0]);
    return out;
  }
  function drawOrchard(g, p, rnd, M) {
    const K = burinKit((p.seed | 0) + 900, M), th = p.thickness ?? 0.6, sp = (1.7 + 0.35 * th) * M, aS = clamp(0.55 + 0.75 * (p.strength ?? 0.6), 0.4, 1.1);
    const { runs, toWorld } = scanRuns(p.pts, p.angle ?? 0, sp, () => 0.5, 0);
    for (const r of runs) for (let u = Math.ceil((r.u0 + 0.6 * sp) / sp) * sp; u < r.u1 - 0.6 * sp; u += sp) {
      const [x, y] = toWorld(u + (rnd() - 0.5) * 0.12 * sp, r.v + (rnd() - 0.5) * 0.12 * sp);
      if (polyEdgeDist(p.pts, x, y) < 0.95 * M || rnd() < 0.07) continue;
      // the ring: an almost-closed tapered cut, a little out of round, its start and end left open
      const rr = (0.28 + 0.07 * rnd()) * M, ry = rr * (0.88 + 0.16 * rnd()), a0 = rnd() * Math.PI * 2, span = 5.5 + 0.75 * rnd(), pts = [];
      for (let i = 0; i <= 14; i++) { const t = a0 + (span * i) / 14, k = 1 + 0.14 * (rnd() - 0.5); pts.push([x + Math.cos(t) * rr * k, y + Math.sin(t) * ry * k]); }
      K.line(pts, { w: 0.32, a: 0.9 * aS, tremor: 0, breathe: 0.35, taperIn: 0.25 * rr, taperOut: 0.55 * rr, ds: 0.12, layer: 'orchard' });
      if (rnd() < 0.45) K.fleck(x + (rnd() - 0.5) * 0.2 * rr, y + (rnd() - 0.5) * 0.2 * rr, { r: 0.06 * M, a: 0.8 * aS, layer: 'orchard' });
      // a short directional ground tick below and to the SE
      const ty = y + rr * 1.35, tx = x + rr * 0.2, L = (0.45 + 0.25 * rnd()) * M;
      K.line([[tx, ty], [tx + L * 0.5, ty + 0.03 * M], [tx + L, ty + 0.06 * M]], { w: 0.2, a: 0.5 * aS, tremor: 0, breathe: 0.2, taperIn: 0.25 * L, taperOut: 0.6 * L, ds: 0.15, layer: 'orchard' });
    }
    K.flush(g);
  }
  function orchardWall(g, p, M) {
    const K = burinKit((p.seed | 0) + 910, M), P = p.pts;
    K.line(ringPts(P, 0.5 * M), { w: 0.5, a: 0.95, tremor: 0.14, tremorScale: 3 * M, breathe: 0.25, taper: 0.35 * M, taperBreak: 0.25 * M, breaks: { rate: 0.04, scale: 3 * M, minInk: 1.2 * M }, layer: 'hedge' });
    // the wall's cast shadow: a faint broken hairline outside each run that faces the SE
    for (let i = 0; i < P.length; i++) {
      const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < M) continue;
      const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L, d = nx * SE[0] + ny * SE[1], s = Math.abs(d);
      if (s < 0.3) continue;
      const o = Math.sign(d) * 0.42 * M, m = Math.ceil(L / (0.5 * M)), pts = [];
      for (let j = 0; j <= m; j++) pts.push([a[0] + ((b[0] - a[0]) * j) / m + nx * o, a[1] + ((b[1] - a[1]) * j) / m + ny * o]);
      K.line(pts, { w: 0.22, a: 0.55 * s, tremor: 0.12, breathe: 0.5, taper: 0.6 * M, breaks: { rate: 0.3, scale: 1.2 * M, minInk: 0.5 * M }, layer: 'hedge' });
    }
    for (const c of P) K.fleck(c[0], c[1], { r: 0.13 * M, a: 0.9 });
    K.flush(g);
  }

  /* ---------- field hexes: Refined Option C (Pass 03a) ----------
     A mixed cultivated patchwork (furrowed plots, stippled pasture, open fallow) inside an organic footprint: the
     union of the field hexes with its outline wandered by slow noise, then inset by a noisy margin, so the block
     never shows the hex as a cookie cutter. Every mark comes from burinKit.
     fieldFootprint depends on the field hexes and the geometry only, so the renderer keeps it between renders;
     drawFields applies the clearances (water, marsh, roads, settlements, works, parcels, dense woods) each time. */
  function fieldFootprint(sc) {
    const cellsF = sc.cells.filter((c) => c.t === 'field');
    if (!cellsF.length) return null;
    const M = MM.PXMM * sc.f, HS = sc.HS, seed = sc.seed + 3100, nW = new MM.Perlin(seed + 1);
    const CB = HS, bk = new Map(), key = (i, j) => i * 100003 + j;
    for (const c of sc.cells) { const k = key(Math.floor(c.x / CB), Math.floor(c.y / CB)); (bk.get(k) || bk.set(k, []).get(k)).push(c); }
    const nearestCell = (x, y) => {
      let b = null, bd = Infinity;
      const ci = Math.floor(x / CB), cj = Math.floor(y / CB);
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const l = bk.get(key(ci + i, cj + j));
        if (l) for (const c of l) { const d = (c.x - x) ** 2 + (c.y - y) ** 2; if (d < bd) { bd = d; b = c; } }
      }
      return b;
    };
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of cellsF) { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x); y1 = Math.max(y1, c.y); }
    x0 = Math.max(-10, x0 - 1.3 * HS); y0 = Math.max(-10, y0 - 1.3 * HS); x1 = Math.min(sc.W + 10, x1 + 1.3 * HS); y1 = Math.min(sc.H + 10, y1 + 1.3 * HS);
    if (x1 <= x0 || y1 <= y0) return null;
    const st = 0.4 * M, gw = Math.ceil((x1 - x0) / st) + 2, gh = Math.ceil((y1 - y0) / st) + 2, Uf = new Float32Array(gw * gh), Aw = 0.2 * HS;
    // coarse occupancy (half-hex cells, grown by one), so plots and hedges far from any field cost nothing
    const cs = 0.5 * HS, ow = Math.ceil((x1 - x0) / cs) + 1, oh = Math.ceil((y1 - y0) / cs) + 1, occ = new Uint8Array(ow * oh);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const x = x0 + i * st, y = y0 + j * st;
      const wx = Aw * (nW.noise(x / (0.55 * HS), y / (0.55 * HS)) + 0.35 * nW.noise(x / (0.2 * HS) + 4, y / (0.2 * HS)));
      const wy = Aw * (nW.noise(x / (0.55 * HS) + 19, y / (0.55 * HS) - 7) + 0.35 * nW.noise(x / (0.2 * HS) - 9, y / (0.2 * HS) + 2));
      const c = nearestCell(x + wx, y + wy);
      if (c && c.t === 'field') {
        Uf[j * gw + i] = 1;
        const ci = Math.floor((x - x0) / cs), cj = Math.floor((y - y0) / cs);
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const u = ci + a, v = cj + b; if (u >= 0 && v >= 0 && u < ow && v < oh) occ[v * ow + u] = 1; }
      }
    }
    const D = insideEDT(Uf, gw, gh, 0.5);
    const near = (xa, ya, xb, yb) => {
      const i0 = Math.max(0, Math.floor((Math.min(xa, xb) - x0) / cs)), i1 = Math.min(ow - 1, Math.floor((Math.max(xa, xb) - x0) / cs));
      const j0 = Math.max(0, Math.floor((Math.min(ya, yb) - y0) / cs)), j1 = Math.min(oh - 1, Math.floor((Math.max(ya, yb) - y0) / cs));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (occ[j * ow + i]) return true;
      return false;
    };
    return { x0, y0, x1, y1, st, gw, gh, Uf, D, M, HS, seed, near, count: cellsF.length };
  }

  function drawFields(g, sc, FF, E) {
    const { x0, y0, x1, y1, st, gw, gh, Uf, D, M, HS, seed, near } = FF, N = gw * gh;
    const rnd = MM.rng(seed), nI = new MM.Perlin(seed + 7), nK = new MM.Perlin(seed + 9), K = burinKit(seed + 600, M);
    // the footprint with its noisy inset and the clearances: R = signed distance inside the field (plate px)
    const R = new Float32Array(N);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const k = j * gw + i, x = x0 + i * st, y = y0 + j * st;
      if (!Uf[k]) { R[k] = -M; continue; }
      const inset = (0.55 + 1.3 * (0.5 + 0.5 * nI.noise(x / (0.5 * HS) + 3, y / (0.5 * HS)))) * M;
      R[k] = E.cleared(x, y) ? -M : clamp(D[k] * st - inset, -M, 6 * M);
    }
    const sampleR = (x, y) => sampleGrid(R, gw, gh, x0, y0, st, x, y);
    const inside = (x, y, m = 0) => sampleR(x, y) > m;
    const depth = (x, y) => clamp(sampleR(x, y) / (2.6 * M), 0, 1); // 0 at the field's edge, 1 well inside
    // the woods-like cluster falloff, as a soft factor (0..1) rather than a keep/drop test
    const fringe = (x, y) => {
      const e = depth(x, y);
      if (e >= 1) return 1;
      const c = 0.5 + 0.5 * (0.6 * nK.noise(x / (1.4 * M), y / (1.4 * M)) + 0.4 * nK.noise(x / (4 * M) + 5, y / (4 * M)));
      return smoothstep(-0.12, 0.22, c - (0.92 * Math.pow(1 - e, 0.9) - 0.12));
    };
    // relief at a point: slope (Lehmann units, as drawRelief), facing (1 = SE shadow) and the contour direction
    const RF = E.RF, dir = RF && (RF.dir || { dx: RF.gx, dy: RF.gy });
    const rs = (F, x, y) => {
      const fx = clamp((x + RF.pad) / RF.step, 0, RF.cols - 1.001), fy = clamp((y + RF.pad) / RF.step, 0, RF.rows - 1.001), i = fx | 0, j = fy | 0, k = i + j * RF.cols, a = fx - i, b = fy - j;
      return (1 - b) * ((1 - a) * F[k] + a * F[k + 1]) + b * ((1 - a) * F[k + RF.cols] + a * F[k + RF.cols + 1]);
    };
    const slopeAt = (x, y) => (RF ? Math.hypot(rs(RF.gx, x, y), rs(RF.gy, x, y)) * RF.LS : 0);
    const faceAt = (x, y) => { const a = rs(dir.dx, x, y), b = rs(dir.dy, x, y), m = Math.hypot(a, b) || 1; return clamp(0.5 - (0.354 * (a + b)) / m, 0, 1); };
    const lieAt = (x, y, fallback) => { if (!RF) return fallback; const gx = rs(RF.gx, x, y), gy = rs(RF.gy, x, y); return Math.hypot(gx, gy) * RF.LS > 0.35 ? Math.atan2(gx, -gy) : fallback; };
    const onSlope = (x, y) => smoothstep(0.45, 1.3, slopeAt(x, y));
    // the paper relief under a line on a slope: full on gentle and medium slopes, eased right back on the steepest
    // dark SE faces, where a bright groove would carve the hachure tone instead of carrying the plot across it
    const haloK = (x, y) => {
      const s = slopeAt(x, y);
      if (s < 0.45) return 0;
      return smoothstep(0.45, 1.3, s) * (1 - 0.78 * smoothstep(0.9, 1.7, s) * smoothstep(0.5, 0.85, faceAt(x, y)));
    };
    function haloAlong(P, base, w, layer, test) {
      let run = [], q0 = -1;
      const out = () => { if (run.length > 1 && q0 > 0) K.halo(run, { w: w * (0.75 + 0.25 * q0), a: base * q0, layer }); };
      for (const p of P) {
        const k = test(p[0], p[1]) ? haloK(p[0], p[1]) : 0, q = k < 0.12 ? 0 : Math.round(k * 5) / 5;
        if (q !== q0) { out(); run = run.length && q && q0 > 0 ? [run[run.length - 1]] : []; q0 = q; }
        if (q) run.push(p);
      }
      out();
    }
    const hairPts = (a, b, step) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.max(2, Math.ceil(L / step)), P = []; for (let i = 0; i <= m; i++) P.push([a[0] + ((b[0] - a[0]) * i) / m, a[1] + ((b[1] - a[1]) * i) / m]); return P; };
    // keep a polyline from its first to its last point that passes test, with one point of margin
    const trim = (P, test) => {
      let a = -1, b = -1;
      for (let i = 0; i < P.length; i++) if (test(P[i][0], P[i][1])) { if (a < 0) a = i; b = i; }
      return a < 0 ? null : P.slice(Math.max(0, a - 1), Math.min(P.length, b + 2));
    };

    // ---------- the plan: recursive enclosures across the longer side, then a kind and a lie per plot ----------
    const area = (P) => Math.abs(polyArea(P));
    const cen = (P) => { let x = 0, y = 0; for (const p of P) { x += p[0]; y += p[1]; } return [x / P.length, y / P.length]; };
    const ext = (P, ang) => { const c = Math.cos(ang), s = Math.sin(ang); let lo = Infinity, hi = -Infinity; for (const p of P) { const u = p[0] * c + p[1] * s; lo = Math.min(lo, u); hi = Math.max(hi, u); } return [lo, hi]; };
    function clip(P, nx, ny, d) {
      const out = [], cut = [];
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length], da = nx * a[0] + ny * a[1] - d, db = nx * b[0] + ny * b[1] - d;
        if (da <= 0) out.push(a);
        if ((da < 0) !== (db < 0) && da !== db) { const t = da / (da - db), q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; out.push(q); cut.push(q); }
      }
      return [out, cut];
    }
    function cutAcross(P, ang, t, tilt) {
      const [lo, hi] = ext(P, ang), u = lo + (hi - lo) * t, c = Math.cos(ang), s = Math.sin(ang), [cx, cy] = cen(P);
      const v = -cx * s + cy * c, px = u * c - v * s, py = u * s + v * c, a2 = ang + tilt, nx = Math.cos(a2), ny = Math.sin(a2), d = nx * px + ny * py;
      const [A, ca] = clip(P, nx, ny, d), [B] = clip(P, -nx, -ny, -d);
      return A.length >= 3 && B.length >= 3 ? { A, B, seg: ca.length >= 2 ? [ca[0], ca[1]] : null } : null;
    }
    const bboxNear = (P) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const p of P) { a = Math.min(a, p[0]); b = Math.min(b, p[1]); c = Math.max(c, p[0]); d = Math.max(d, p[1]); } return near(a, b, c, d); };
    function enclose(P, base, minA, tilt, plots, segs, lvl = 0) {
      if (!bboxNear(P)) return; // nowhere near a field hex: nothing to plan
      if (area(P) < minA * (0.55 + 0.9 * rnd()) || lvl > 9) { plots.push(P); return; }
      const [ul, uh] = ext(P, base), [vl, vh] = ext(P, base + Math.PI / 2), along = uh - ul > vh - vl ? base : base + Math.PI / 2;
      const r = cutAcross(P, along, 0.32 + 0.36 * rnd(), (rnd() - 0.5) * 2 * tilt);
      if (!r) { plots.push(P); return; }
      if (r.seg && near(r.seg[0][0], r.seg[0][1], r.seg[1][0], r.seg[1][1])) segs.push({ a: r.seg[0], b: r.seg[1], lvl });
      enclose(r.A, base, minA, tilt, plots, segs, lvl + 1); enclose(r.B, base, minA, tilt, plots, segs, lvl + 1);
    }
    const baseAng = ((rnd() - 0.5) * 50 * Math.PI) / 180, plots = [], segs = [];
    enclose([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], baseAng, (0.5 * HS) ** 2, 0.28, plots, segs);

    // ---------- plot boundaries: one hand-cut hairline per hedge, with a paper relief where it crosses hachures
    const bFeather = (x, y) => (inside(x, y, 0) ? fringe(x, y) : 0);
    for (const s of segs) {
      const P = trim(hairPts(s.a, s.b, 0.6 * M), (x, y) => inside(x, y, -0.6 * M));
      if (!P) continue;
      haloAlong(P, 0.85, 0.9, 'hedge', (x, y) => inside(x, y, 0) && fringe(x, y) > 0.3);
      hedgeLine(K, P, M, bFeather, 0.13, { w: 0.34 + 0.05 * (s.lvl < 2) });
    }
    // a faint broken enclosure round small (isolated) fields only, so a lone hex still reads as a field
    const Rn = new Float32Array(N);
    for (let k = 0; k < N; k++) Rn[k] = clamp(R[k] / M, -1, 1);
    const hexA = 2.6 * HS * HS;
    for (const pts of traceContours(Rn, gw, gh, x0, y0, st, 0.05, 6)) if (area(pts) < 1.8 * hexA) {
      K.line(pts, { w: 0.24, a: 0.6, tremor: 0.22, breathe: 0.45, taper: 0.6 * M, taperBreak: 0.3 * M, breaks: { rate: 0.5, scale: 1.3 * M, minInk: 0.5 * M }, layer: 'hedge' });
    }

    // ---------- plots: furrowed (58%), stippled pasture (30%), open fallow (the rest)
    for (const F of plots) {
      const [cx, cy] = cen(F), u = rnd(), lie = lieAt(cx, cy, baseAng + (rnd() < 0.35 ? Math.PI / 2 : (rnd() - 0.5) * 0.5));
      if (u < 0.58) {
        // parallel burin furrows along the lie; each enters and leaves at its own point and feathers out before
        // the plot edge rather than stopping on a clipped box
        const sp = (0.62 + 0.12 * rnd()) * M * 0.96, ca = Math.cos(lie), sa = Math.sin(lie), Pl = F.map(([x, y]) => [x * ca + y * sa, -x * sa + y * ca]);
        let v0 = Infinity, v1 = -Infinity;
        for (const p of Pl) { v0 = Math.min(v0, p[1]); v1 = Math.max(v1, p[1]); }
        const toW = (uu, v) => [uu * ca - v * sa, uu * sa + v * ca], sl = onSlope(cx, cy), al = 0.8 * (1 - 0.1 * sl);
        const feather = (x, y) => (inside(x, y, 0.2 * M) ? fringe(x, y) * (0.55 + 0.45 * depth(x, y)) : 0);
        for (let v = v0 + sp * (0.3 + 0.5 * rnd()); v < v1 - sp * 0.3; v += sp * (0.94 + 0.12 * rnd())) {
          const xs = [];
          for (let i = 0; i < Pl.length; i++) { const p = Pl[i], q = Pl[(i + 1) % Pl.length]; if ((p[1] > v) !== (q[1] > v)) xs.push(p[0] + ((q[0] - p[0]) * (v - p[1])) / (q[1] - p[1])); }
          xs.sort((m, n) => m - n);
          for (let i = 0; i + 1 < xs.length; i += 2) {
            const u0 = xs[i] + (0.35 + 0.55 * rnd()) * M, u1 = xs[i + 1] - (0.35 + 0.55 * rnd()) * M;
            if (u1 - u0 < 0.8 * M) continue;
            const m = Math.max(2, Math.ceil((u1 - u0) / (0.5 * M))), P0 = [];
            for (let j = 0; j <= m; j++) P0.push(toW(u0 + ((u1 - u0) * j) / m, v));
            const P = trim(P0, (x, y) => inside(x, y, 0.2 * M));
            if (!P) continue;
            // on a slope: a hair of paper under each furrow, so cultivation reads across the hachures
            if (sl > 0.1) haloAlong(P, 0.55, 0.6, 'furrows', (x, y) => inside(x, y, 0.2 * M));
            K.line(P, { w: 0.25, a: al, tremor: 0.13, tremorScale: 2.2 * M, breathe: 0.45, taper: 0.85 * M, taperBreak: 0.3 * M, breaks: { rate: 0.14, scale: 1.8 * M, minInk: 0.7 * M }, layer: 'furrows', feather });
          }
        }
      } else if (u < 0.88) {
        // pasture: uneven flecks and the odd tapered grass tuft, thinning toward the fringe
        const [ux0, ux1] = ext(F, 0), [vy0, vy1] = ext(F, Math.PI / 2), n = Math.round(area(F) / (1.7 * M * M));
        for (let i = 0; i < n; i++) {
          const x = ux0 + rnd() * (ux1 - ux0), y = vy0 + rnd() * (vy1 - vy0);
          if (!inside(x, y, 0.5 * M) || !inPoly(F, x, y) || rnd() > fringe(x, y)) continue;
          if (rnd() < 0.8) K.fleck(x, y, { r: (0.045 + 0.05 * rnd() * rnd()) * M, a: 0.66, layer: 'furrows' });
          else {
            const h = (0.32 + 0.18 * rnd()) * M, lean = (rnd() - 0.5) * 0.5;
            for (const d of [-1, 1]) { const bx = x + d * 0.09 * M; K.line([[bx, y], [bx + (lean + d * 0.22) * h * 0.5, y - h * 0.55], [bx + (lean + d * 0.3) * h, y - h]], { w: 0.24, a: 0.66, tremor: 0, breathe: 0.1, taperIn: 0.15 * h, taperOut: 0.7 * h, layer: 'furrows', ds: 0.15 }); }
          }
        }
      }
    }
    K.flush(g);
    // the footprint for the hand-tinted wash: full well inside, soft at the fringe
    return { cover: (x, y) => { const r = sampleR(x, y); return r <= 0 ? 0 : smoothstep(0, 1.2 * M, r) * (0.45 + 0.55 * fringe(x, y)); } };
  }

  // a closed ring for burinKit.line: the polygon, then on past its start by half an edge so the two tapers overlap
  function closedRing(P, step) {
    const out = [];
    for (let i = 0; i <= P.length; i++) {
      const a = P[i % P.length], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.max(1, Math.ceil(L / step));
      const last = i === P.length ? Math.ceil(m / 2) : m;
      for (let j = 0; j < last; j++) out.push([a[0] + ((b[0] - a[0]) * j) / m, a[1] + ((b[1] - a[1]) * j) / m]);
    }
    return out;
  }
  // the outward-facing SE share of a ring point, from burinKit's left normal and the ring's winding (sA = ±1)
  const outSE = (sA, nx, ny) => clamp(-sA * (nx * SEd[0] + ny * SEd[1]), 0, 1);

  /* ---------- fortifications (Pass 05): closely spaced, tapered glacis hachures in two staggered rows (Pass 01c discipline: fine
     on the lit NW faces, fuller and longer on the SE), a double-lined masonry scarp, a crisp counterscarp ---------- */
  function fortify(g, polys, o, wet, seed) {
    const M = o.M, rnd = MM.rng(seed), noise = new MM.Perlin(seed + 3), all = polys.flat(), pad = Math.ceil(o.ditch + o.glacis + 8);
    const x0 = Math.floor(Math.min(...all.map((p) => p[0])) - pad), y0 = Math.floor(Math.min(...all.map((p) => p[1])) - pad);
    const x1 = Math.ceil(Math.max(...all.map((p) => p[0])) + pad), y1 = Math.ceil(Math.max(...all.map((p) => p[1])) + pad);
    const G = { st: 1, ox: x0, oy: y0, gw: x1 - x0 + 1, gh: y1 - y0 + 1 };
    const IN = raster(G, (x) => { for (const P of polys) { path(x, P, true); x.fill(); } }), OUT = IN.map((v) => 1 - v);
    const DO = insideEDT(OUT, G.gw, G.gh, 0.5);
    MM.blur(DO, G.gw, G.gh, 1.1, 2);
    const DS = DO.slice();
    MM.blur(DS, G.gw, G.gh, o.smooth ?? 2.6, 2);
    const dist = at(G, DO), soft = at(G, DS);
    const grad = (px, py) => [(soft(px + 0.8, py) - soft(px - 0.8, py)) / 1.6, (soft(px, py + 0.8) - soft(px, py - 0.8)) / 1.6];
    const face = (px, py) => { const [gx, gy] = grad(px, py), L = Math.hypot(gx, gy) || 1; return (gx * SEd[0] + gy * SEd[1]) / L; };
    g.save();
    g.fillStyle = PAPER;
    for (const P of polys) { path(g, P, true); g.fill(); }
    const K = burinKit(seed + 6100, M);
    const outer = (l) => { let cx = 0, cy = 0; for (const q of l) { cx += q[0]; cy += q[1]; } return dist(cx / l.length, cy / l.length) < o.ditch * 0.5; };
    const foot = o.ditch + 0.75, gl = o.glacis, small = gl < 6;
    const rows = small ? [{ d0: 0, len: 1, w: 1 }] : [{ d0: 0, len: 0.6, w: 1 }, { d0: 0.5, len: 0.52, w: 0.72 }];
    const pitch = (small ? 1.25 : 1.32) * (o.spMul ?? 1);
    for (const [ri, row] of rows.entries()) {
      const occ = new Map(), key = (px, py) => Math.round(px) + ',' + Math.round(py), minGap = pitch * 0.6;
      const busy = (px, py) => {
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const l = occ.get(Math.round(px) + i + ',' + (Math.round(py) + j));
          if (l) for (const q of l) if (Math.hypot(q[0] - px, q[1] - py) < minGap) return true;
        }
        return false;
      };
      const seeds = traceContours(DO, G.gw, G.gh, x0, y0, 1, foot + row.d0 * gl, 6).filter(outer).map((l) => boxSmooth(l, 2));
      for (const line of seeds) {
        let rest = (ri ? 0.5 : 0) * pitch + rnd() * 0.2 * pitch;
        for (let i = 1; i < line.length; i++) {
          const ax = line[i - 1][0], ay = line[i - 1][1], dx = line[i][0] - ax, dy = line[i][1] - ay, L = Math.hypot(dx, dy);
          while (rest < L) {
            const sx = ax + (dx * rest) / L, sy = ay + (dy * rest) / L, sh = face(sx, sy), sf = 0.5 + 0.5 * sh;
            // the lit NW faces carry a slightly wider, finer course; the SE faces close up
            rest += pitch * (1.12 - 0.22 * sf) * (1 + (rnd() - 0.5) * 0.12);
            const wave = 1 + 0.06 * noise.noise(sx / 18, sy / 18), len = gl * row.len * wave * (0.8 + 0.4 * sf) * (0.95 + 0.1 * rnd());
            const pts = [[sx, sy]];
            let px = sx, py = sy;
            for (let s = 0; s < len; s += 0.5) {
              const [gx, gy] = grad(px, py), mg = Math.hypot(gx, gy);
              if (mg < 0.45) break;
              px += (gx / mg) * 0.5; py += (gy / mg) * 0.5;
              if (dist(px, py) > foot + row.d0 * gl + len || wet(px, py) || busy(px, py)) break;
              pts.push([px, py]);
            }
            if (pts.length < 4) continue;
            for (const q of pts) { const k = key(q[0], q[1]); (occ.get(k) || occ.set(k, []).get(k)).push(q); }
            const tl = (pts.length - 1) * 0.5;
            K.line(pts, { w: (0.24 + 0.46 * sf) * row.w * (o.wMul ?? 1) * (0.9 + 0.2 * rnd()), a: 0.88 + 0.1 * sf, tremor: 0.05, tremorScale: 1.6 * M, breathe: 0.25, taperIn: 0.12 * tl, taperOut: 0.62 * tl, ds: 0.15, layer: 'glacis' });
          }
          rest -= L;
        }
      }
    }
    K.flush(g);
    // counterscarp: a crisp, slightly broken line at the ditch edge, fuller where it throws shadow into the ditch
    if (o.counterscarp) {
      for (const l of traceContours(DO, G.gw, G.gh, x0, y0, 1, o.ditch, 6).filter(outer)) {
        K.line(boxSmooth(l, 1), { w: 0.4 + 0.3 * o.counterscarp, a: 0.97, tremor: 0.05, tremorScale: 2.4 * M, breathe: 0.2, taper: 0.3 * M, taperBreak: 0.2 * M, breaks: { rate: 0.05, scale: 3.5 * M, minInk: 1.2 * M },
          wAt: (x, y) => 0.8 + 0.8 * clamp(-face(x, y), 0, 1), layer: 'scarp' });
      }
    }
    // the scarp: the masonry face cut heavier on its SE runs, with a fine cordon hairline just outside it
    for (const P of polys) {
      const sA = polyArea(P) > 0 ? 1 : -1, R = closedRing(P, 0.6);
      K.line(R, { w: 0.84 * (o.scarp / 1.35), a: 0.98, tremor: 0.03, tremorScale: 2.5 * M, breathe: 0.14, taper: 0.3 * M, ds: 0.14, wAt: (x, y, nx, ny) => 0.85 + 1.4 * outSE(sA, nx, ny), layer: 'scarp' });
      const n = normals(R), off = R.map((q, i) => [q[0] - sA * n[i][0] * 1.05, q[1] - sA * n[i][1] * 1.05]);
      K.line(off, { w: 0.24, a: 0.85, tremor: 0.04, breathe: 0.3, taper: 0.4 * M, taperBreak: 0.2 * M, breaks: { rate: 0.1, scale: 3 * M, minInk: 1 * M }, layer: 'scarp' });
    }
    K.flush(g);
    g.restore();
  }
  // parade ground: the parapet lines inside the rampart as fine engraved hairlines, the ground stippled or ruled
  function parade(g, P, o, seed) {
    const M = o.M, rnd = MM.rng(seed), K = burinKit(seed + 6200, M);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    x0 = Math.floor(x0 - 3); y0 = Math.floor(y0 - 3);
    const G = { st: 1, ox: x0, oy: y0, gw: Math.ceil(x1 - x0 + 6), gh: Math.ceil(y1 - y0 + 6) };
    const Mk = raster(G, (x) => { path(x, P, true); x.fill(); }), DI = insideEDT(Mk, G.gw, G.gh, 0.5), inside = at(G, DI);
    for (const [k, inset] of o.insets.entries()) for (const l of traceContours(DI, G.gw, G.gh, x0, y0, 1, inset[0], 6)) {
      K.line(boxSmooth(l, 1), { w: inset[2] * 0.82, a: Math.min(1, inset[1] * 1.15), tremor: 0.04, tremorScale: 2.4 * M, breathe: 0.25, taper: 0.4 * M, taperBreak: 0.2 * M, breaks: k ? { rate: 0.12, scale: 3 * M, minInk: 1 * M } : { rate: 0.02, scale: 4 * M, minInk: 1.2 * M }, layer: 'parade' });
    }
    const pN = new MM.Perlin(seed + 41);
    if (o.ground === 'stipple' || o.ground === 'pale') {
      const n = G.gw * G.gh * (o.ground === 'pale' ? 0.05 : 0.085);
      for (let i = 0; i < n; i++) {
        const px = x0 + rnd() * G.gw, py = y0 + rnd() * G.gh;
        if (inside(px, py) < o.clear || pN.noise(px / 14, py / 14) < -0.22) continue;
        K.fleck(px, py, { r: 0.18 + 0.13 * rnd(), a: (o.ground === 'pale' ? 0.45 : 0.58) * (0.7 + 0.4 * rnd()), layer: 'parade' });
      }
    } else if (o.ground === 'grey' || o.ground === 'rose') {
      const { runs, toWorld } = scanRuns(P, o.ground === 'grey' ? -45 : 0, o.ground === 'grey' ? 1.7 : 1.9, rnd, 0);
      for (const r of runs) {
        let u = r.u0 + rnd() * 2;
        while (u < r.u1) {
          const e = Math.min(r.u1, u + 6 + rnd() * 14), pts = [];
          const out = () => { if (pts.length > 2) K.line(pts.splice(0), { w: 0.26, a: (o.ground === 'grey' ? 0.42 : 0.34) * (0.8 + 0.3 * rnd()), tremor: 0.06, breathe: 0.35, taper: 0.4 * M, layer: 'parade' }); else pts.length = 0; };
          for (let s = u; s <= e; s += 0.8) {
            const [px, py] = toWorld(s, r.v + 0.25 * pN.noise(s / 11, r.v / 9));
            if (inside(px, py) > o.clear) pts.push([px, py]); else out();
          }
          out();
          u = e + 1.2 + rnd() * 3;
        }
      }
    }
    K.flush(g);
  }
  // round wall towers: a small solid drum with a short soft shadow
  function drawTowers(g, poly) {
    g.save();
    g.fillStyle = ink(0.28); g.beginPath();
    for (const [x, y] of poly) { g.moveTo(x + 1.75, y + 0.5); g.arc(x + 0.5, y + 0.5, 1.25, 0, 7); }
    g.fill();
    g.fillStyle = V.solid; g.beginPath();
    for (const [x, y] of poly) { g.moveTo(x + 1.25, y); g.arc(x, y, 1.25, 0, 7); }
    g.fill();
    g.restore();
  }

  /* ---- fieldworks: a crisp tapered earthwork crest (heavier where its face is in shadow), a fine banquette
     hairline behind, and close, finely tapered ditch hachures in front, longer on the SE ---- */
  function drawWorks(g, sc, wet) {
    const M = MM.PXMM * sc.f;
    for (const wk of sc.dense.works) {
      const id = MM.hashStr(wk.ref.id || 'w'), rnd = MM.rng(id), noise = new MM.Perlin(id + 9), K = burinKit(id + 6300, M);
      const pts = MM.densify(wk.pts, 0.8), n = normals(pts), c = cumLen(pts), side = wk.ref.flip ? -1 : 1, tot = c[c.length - 1];
      let rest = 0.5;
      const sp = 1.15;
      for (let i = 1; i < pts.length; i++) {
        const L = c[i] - c[i - 1];
        while (rest < L) {
          const t = rest / L, s = c[i - 1] + rest, nx = n[i][0] * side, ny = n[i][1] * side, sf = 0.5 + 0.5 * (nx * SEd[0] + ny * SEd[1]);
          const endFade = smoothstep(0, 4, s) * smoothstep(0, 4, tot - s);
          const len = 4.2 * (0.82 + 0.3 * rnd()) * (0.8 + 0.4 * sf) * (0.4 + 0.6 * endFade);
          const bx = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t + nx * 1.1, by = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t + ny * 1.1;
          const ja = (rnd() - 0.5) * 0.14, dnx = nx * Math.cos(ja) - ny * Math.sin(ja), dny = nx * Math.sin(ja) + ny * Math.cos(ja);
          const q = [];
          for (let k = 0; k <= 6; k++) { const f = (k / 6) * len; if (wet(bx + dnx * f, by + dny * f)) break; q.push([bx + dnx * f, by + dny * f]); }
          if (q.length > 3) K.line(q, { w: (0.3 + 0.34 * sf) * (0.9 + 0.2 * rnd()), a: 0.9, tremor: 0.03, breathe: 0.2, taperIn: 0.1 * len, taperOut: 0.62 * len, ds: 0.15, layer: 'worksDitch' });
          rest += sp * (1.1 - 0.2 * sf) * (1 + (rnd() - 0.5) * 0.15);
        }
        rest -= L;
      }
      K.flush(g);
      const off = (d) => pts.map((p, i) => [p[0] + n[i][0] * side * d, p[1] + n[i][1] * side * d]);
      K.line(off(0), { w: 0.72, a: 0.98, tremor: 0.08, tremorScale: 2.6 * M, breathe: 0.25, taper: 0.8 * M, wAt: (x, y, nx, ny) => 0.9 + 0.75 * clamp(side * (nx * SEd[0] + ny * SEd[1]), 0, 1), layer: 'worksCrest' });
      K.line(off(-1.5), { w: 0.22, a: 0.72, tremor: 0.08, breathe: 0.4, taper: 0.6 * M, taperBreak: 0.25 * M, breaks: { rate: 0.18, scale: 2.6 * M, minInk: 0.9 * M }, layer: 'worksCrest' });
      K.flush(g);
    }
  }

  /* ---------- roads in layered passes ---------- */
  // roads: a paper ribbon through everything; a main chaussée is double-ruled, its SE edge a crisp shadowed cut with a
  // faint cast-shadow hairline beside it, its NW edge a delicate hairline; a secondary road is the same, quieter; a
  // track is two hand-cut lines of tapered dashes (long on one side, short on the other)
  function drawRoads(g, sc, waterMask, G) {
    const L = g.offscreen('roads'), M = MM.PXMM * sc.f, K = burinKit(sc.seed + 5400, M);
    L.lineCap = 'round'; L.lineJoin = 'round';
    const items = sc.dense.roads.map((rd, i) => ({ rd, sp: roadSpec(sc, rd), pts: handRoad(rd, 61 + i * 17, V.tremor * 0.7), seed: 811 + i * 37 }));
    const order = { track: 0, road: 1, main: 2, railroad: 3 };
    items.sort((a, b) => (order[a.sp.cls] ?? 1) - (order[b.sp.cls] ?? 1));
    const stroke = (pts, w, c) => { L.strokeStyle = c; L.lineWidth = w; path(L, pts); L.stroke(); };
    for (const it of items) stroke(it.pts, it.sp.outer + 2 * it.sp.halo, PAPER);
    for (const it of items) {
      if (it.sp.cls !== 'track') continue;
      const pts = MM.densify(it.pts, 1.2), half = it.sp.outer / 2 + 0.05;
      K.line(offsetPts(pts, half), { w: 0.62, a: 0.95, tremor: 0.12, tremorScale: 2 * M, breathe: 0.4, taper: 0.5 * M, taperBreak: 0.3 * M, breaks: { rate: 0.2, scale: 2.4 * M, minInk: 1.2 * M }, wAt: (x, y, nx, ny) => 0.85 + 0.35 * seFace(nx, ny, 1), layer: 'roads' });
      K.line(offsetPts(pts, -half), { w: 0.55, a: 0.93, tremor: 0.1, tremorScale: 2 * M, breathe: 0.3, taper: 0.4 * M, taperBreak: 0.17 * M, breaks: { rate: 0.42, scale: 0.65 * M, minInk: 0.35 * M }, layer: 'roads' });
    }
    K.flush(L);
    const ribbons = items.filter((it) => it.sp.cls !== 'track' && it.sp.cls !== 'railroad');
    for (const it of ribbons) {
      const main = it.sp.cls === 'main', pts = MM.densify(it.pts, 1.1), half = it.sp.core / 2 + 0.3;
      for (const s of [-1, 1]) {
        // the edge whose outside faces the SE is in shadow
        K.line(offsetPts(pts, s * half), { w: main ? 0.42 : 0.38, a: 0.97, tremor: 0.07, tremorScale: 2.6 * M, breathe: 0.25, taper: 0.5 * M, wAt: (x, y, nx, ny) => 1 + (main ? 2.9 : 1.15) * smoothstep(0.05, 0.6, seFace(nx, ny, s)), layer: 'roads' });
      }
      if (main) {
        for (const s of [-1, 1]) K.line(offsetPts(pts, s * (half + 1.25)), { w: 0.3, a: 0.75, tremor: 0.1, breathe: 0.45, taper: 0.6 * M, breaks: { rate: 0.2, scale: 1.6 * M, minInk: 0.8 * M }, wAt: (x, y, nx, ny) => smoothstep(0.25, 0.8, seFace(nx, ny, s)), layer: 'roads' });
      }
    }
    K.flush(L);
    // the paper cores, last, so a crossing road's edges never cut across another's ribbon
    for (const it of ribbons) stroke(it.pts, Math.max(0.6, it.sp.core - 0.25), PAPER);
    // railroads: engraved twin rails and cross-ties over a clean paper bed, matching railroad bridges
    const rails = items.filter((it) => it.sp.cls === 'railroad');
    if (rails.length) {
      for (const it of rails) stroke(it.pts, Math.max(it.sp.outer, 2.4), PAPER);
      for (const it of rails) {
        const pts = MM.densify(it.pts, 1.1);
        const halfRail = Math.max(0.75, it.sp.outer * 0.3);
        const tieHalf = Math.max(halfRail + 0.95, it.sp.outer * 0.62);
        const tieStep = Math.max(1.9, it.sp.outer * 0.72);
        MM.walkAlong(pts, tieStep, (x, y, nx, ny) => {
          K.line([[x - nx * tieHalf, y - ny * tieHalf], [x + nx * tieHalf, y + ny * tieHalf]], {
            w: 0.42, a: 0.88, tremor: 0.02, breathe: 0.2, taper: 0.35, ds: 0.2, layer: 'roads',
          });
        });
        for (const s of [-1, 1]) {
          K.line(offsetPts(pts, s * halfRail), {
            w: 0.56, a: 0.98, tremor: 0.04, tremorScale: 2.6 * M, breathe: 0.18, taper: 0.4 * M,
            wAt: (x, y, nx, ny) => 1 + 0.45 * smoothstep(0.05, 0.6, seFace(nx, ny, s)),
            layer: 'roads',
          });
        }
      }
      K.flush(L);
    }
    if (waterMask) {
      L.globalCompositeOperation = 'destination-out';
      L.drawImage(waterMask, G.ox, G.oy, G.gw * G.st, G.gh * G.st);
      L.globalCompositeOperation = 'source-over';
    }
    g.composite(L);
    L.free();
    return items;
  }

  /* ---------- crossings ---------- */
  // crossings: a stone bridge is a paper deck between two hand-cut parapets that flare into curved abutment wings,
  // the SE parapet heavier with a broken shadow hairline on the water below it; a ford is two rows of delicate tapered
  // dashes with a few uneven stepping-stone flecks; a railroad bridge keeps its ties and girders, all burin-cut
  function drawCrossings(g, sc, wetStrict, decks) {
    const M = MM.PXMM * sc.f;
    let bi = 0;
    g.save(); g.lineCap = 'butt'; g.lineJoin = 'miter';
    for (const b of sc.bridges) {
      const K = burinKit(sc.seed + 5500 + 13 * bi++, M), rnd = K.rnd;
      const dx = Math.cos(b.ang), dy = Math.sin(b.ang);
      let t0 = null;
      for (let r = 0; r < 26 && t0 === null; r += 0.5) for (const s of [r, -r]) if (wetStrict(b.x + dx * s, b.y + dy * s)) { t0 = s; break; }
      if (t0 === null) t0 = 0;
      let a = t0, z = t0;
      while (a > t0 - 90 && wetStrict(b.x + dx * (a - 0.5), b.y + dy * (a - 0.5))) a -= 0.5;
      while (z < t0 + 90 && wetStrict(b.x + dx * (z + 0.5), b.y + dy * (z + 0.5))) z += 0.5;
      const span = Math.max(z - a, 2.5, (b.w || 0) * 0.6), cx = b.x + (dx * (a + z)) / 2, cy = b.y + (dy * (a + z)) / 2;
      let rd = null, bd = Infinity;
      for (const r of sc.dense.roads) { const q = MM.nearestOnPath(r.pts, cx, cy); if (q && q.d < bd) { bd = q.d; rd = r; } }
      const sp = rd && bd < 8 ? roadSpec(sc, rd) : { outer: sc.roadWidth * PS, cls: 'road' };
      const T = Math.max(sp.outer, 3) + 0.8, Ld = span + 4.2, pw = sp.cls === 'main' ? 1.08 : sp.cls === 'track' ? 0.82 : 1;
      g.save(); g.translate(cx, cy); g.rotate(b.ang);
      // which side of the deck (local ±y) faces the SE, in world terms
      const shadeP = (-Math.sin(b.ang) + Math.cos(b.ang)) * SQ, shade = (side) => clamp(side * shadeP, 0, 1);
      const seg = (x0, y0, x1, y1, m = 8) => { const out = []; for (let i = 0; i <= m; i++) out.push([x0 + ((x1 - x0) * i) / m, y0 + ((y1 - y0) * i) / m]); return out; };
      if (b.kind === 'ford') {
        const F = span + 4.4, Tf = Math.max(T, 4.4) + 1.4;
        for (const side of [-1, 1]) {
          const y = (side * Tf) / 2;
          g.strokeStyle = PAPER; g.lineWidth = 2; g.beginPath(); g.moveTo(-F / 2, y); g.lineTo(F / 2, y); g.stroke();
          K.line(seg(-F / 2, y, F / 2, y, 24), { w: 0.85 * (1 + 0.45 * shade(side)), a: 0.97, tremor: 0.06, tremorScale: 1.5 * M, breathe: 0.35, taper: 0.25 * M, taperBreak: 0.16 * M, breaks: { rate: 0.42, scale: 0.5 * M, minInk: 0.25 * M }, layer: 'crossings' });
        }
        for (let x = -F / 2 + 1.4; x < F / 2 - 1; x += 2.4 + rnd() * 1.2) K.fleck(x, (rnd() - 0.5) * 0.8, { r: 0.4 + 0.18 * rnd(), a: 0.85, layer: 'crossings' });
      } else if (b.kind === 'railroad') {
        const Tr = Math.max(T, 4.6), rect = [-Ld / 2 - 0.6, -Tr / 2 - 0.9, Ld + 1.2, Tr + 1.8];
        g.fillStyle = PAPER; g.fillRect(...rect);
        decks.push({ x: cx, y: cy, ang: b.ang, rect });
        for (let x = -Ld / 2 + 0.9; x < Ld / 2 - 0.4; x += 1.45) K.line(seg(x, -Tr / 2 + 0.8, x + (rnd() - 0.5) * 0.12, Tr / 2 - 0.8, 4), { w: 0.3, a: 0.78, tremor: 0, breathe: 0.2, taper: 0.4, ds: 0.15, layer: 'crossings' });
        const railY = Math.max(0.85, Math.min(Tr / 2 - 1.1, sp.outer * 0.3));
        for (const y of [-railY, railY]) K.line(seg(-Ld / 2, y, Ld / 2, y, 16), { w: 0.5, a: 0.95, tremor: 0.03, breathe: 0.15, taper: 0.5, layer: 'crossings' });
        for (const side of [-1, 1]) K.line(seg(-Ld / 2 - 0.8, (side * Tr) / 2, Ld / 2 + 0.8, (side * Tr) / 2, 16), { w: 0.85 * pw * (1 + 0.6 * shade(side)), a: 0.97, tremor: 0.04, breathe: 0.2, taper: 0.6, layer: 'crossings' });
        for (const e of [-1, 1]) for (const side of [-1, 1]) {
          const x = e * (Ld / 2 + 0.5), y0 = side * (Tr / 2 + 1.5);
          K.line(seg(x, side * (Tr / 2 - 0.3), x + e * 0.4, y0, 4), { w: 1.3, a: 0.95, tremor: 0, breathe: 0.1, taperIn: 0.3, taperOut: 0.8, ds: 0.12, layer: 'crossings' });
        }
      } else {
        const rect = [-Ld / 2 - 0.4, -T / 2 - 0.7, Ld + 0.8, T + 1.4];
        g.fillStyle = PAPER; g.fillRect(...rect);
        decks.push({ x: cx, y: cy, ang: b.ang, rect });
        const wing = 2.6 + T * 0.16;
        for (const side of [-1, 1]) {
          // the parapet with its flared wings: a smooth curve out at each abutment, the wing tips feathered
          const pts = [];
          // wing walls leave the parapet at a firm angle, easing only at the knee
          const wingPt = (t, e) => [e * (Ld / 2 + wing * 0.62 * t), side * (T / 2 + wing * 0.8 * Math.pow(t, 0.8))];
          for (let i = 6; i >= 1; i--) pts.push(wingPt(i / 6, -1));
          for (let i = 0; i <= 12; i++) pts.push([-Ld / 2 + (Ld * i) / 12, (side * T) / 2]);
          for (let i = 1; i <= 6; i++) pts.push(wingPt(i / 6, 1));
          const sh = shade(side);
          K.line(pts, { w: 0.8 * pw * (1 + 1.12 * sh), a: 0.97, tremor: 0.04, tremorScale: 2 * M, breathe: 0.2, taperIn: 0.4 * wing, taperOut: 0.4 * wing, ds: 0.15, layer: 'crossings' });
          // a broken cast-shadow hairline on the water under the shadowed parapet
          if (sh > 0.25) K.line(seg(-Ld / 2 + 0.6, side * (T / 2 + 1.05), Ld / 2 - 0.6, side * (T / 2 + 1.05), 16), { w: 0.3 * sh, a: 0.75, tremor: 0.05, breathe: 0.4, taper: 0.5, breaks: { rate: 0.3, scale: 0.9 * M, minInk: 0.4 * M }, layer: 'crossings' });
        }
        // cutwaters at the piers: small tapered wedges
        const np = Math.floor(span / 12);
        for (let i = 1; i <= np; i++) {
          const x = -Ld / 2 + (i * Ld) / (np + 1);
          for (const side of [-1, 1]) K.line([[x - 0.8, (side * T) / 2], [x, side * (T / 2 + 0.75)], [x, side * (T / 2 + 1.45)]], { w: 1.1, a: 0.92, tremor: 0, breathe: 0, taperIn: 0.6, taperOut: 0.9, ds: 0.1, layer: 'crossings' });
        }
      }
      K.flush(g);
      g.restore();
    }
    g.restore();
  }

  /* ---------- settlements: yards, buildings ---------- */
  function nearestRoad(dense, x, y) {
    let best = null;
    for (const rd of dense.roads) { const q = MM.nearestOnPath(rd.pts, x, y); if (q && (!best || q.d < best.d)) best = q; }
    return best;
  }
  function yardPlots(sc) {
    const plots = [];
    for (const { town, tw } of sc.tws) {
      if (MM.settlementTier(town) !== 'village' || tw.walls !== 'none') continue;
      const rnd = MM.rng((town.seed >>> 0) + 5);
      for (const b of tw.buildings) {
        const q = nearestRoad(sc.dense, b.x, b.y), nx = -Math.sin(b.ang), ny = Math.cos(b.ang), s = q ? Math.sign((b.x - q.x) * nx + (b.y - q.y) * ny) || 1 : 1;
        const depth = 5.5 + rnd() * 4.5, wide = b.w + 2.2 + rnd() * 2.6, v0 = -s * (b.h / 2 + 0.6), v1 = s * (b.h / 2 + depth);
        const c = Math.cos(b.ang), sn = Math.sin(b.ang), u0 = -wide / 2 + (rnd() - 0.5) * 1.4, u1 = wide / 2 + (rnd() - 0.5) * 1.4;
        plots.push({ town, P: [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => [b.x + u * c - v * sn, b.y + u * sn + v * c]) });
      }
    }
    for (const { h, gm } of sc.gms) {
      const rnd = MM.rng(MM.hashStr(h.id || 'house') + 3);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const r of gm.rects) { x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[0] + r[2]); y1 = Math.max(y1, r[1] + r[3]); }
      const depth = 6 + rnd() * 4;
      plots.push({ P: houseWorld(gm, [x0 - 2.4, y0 - 1.6, x1 - x0 + 4.8, y1 - y0 + 1.6 + depth]) });
      plots.push({ P: houseWorld(gm, [x1 + 2.4, y0 + 1.5, 5 + rnd() * 3, y1 - y0 + depth - 1.5]) });
    }
    return plots;
  }
  /* ---------- yards and gardens (Pass 05): crisp rectilinear yard walls cut with burinKit (outer runs heavier on
     their SE faces, a faint broken party wall where plots meet), kitchen-garden rows or micro-stipple inside, and a
     few small garden trees. The walls follow the plot edges themselves (never a traced raster contour), so they stay
     straight-ruled like Mont St Jean's yards and our orchard walls, with only the burin's subtle tremor. ---------- */
  function drawYards(g, sc, plots, footprints, erase) {
    if (!plots.length) return;
    const M = MM.PXMM * sc.f, rnd = MM.rng(sc.seed + 77), noise = new MM.Perlin(sc.seed + 78), K = burinKit(sc.seed + 5700, M);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of plots) for (const [px, py] of p.P) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); }
    const G = { st: 1, ox: Math.floor(x0 - 4), oy: Math.floor(y0 - 4), gw: Math.ceil(x1 - x0 + 9), gh: Math.ceil(y1 - y0 + 9) };
    const mc = makeCanvas(G.gw, G.gh), m = mc.getContext('2d', { willReadFrequently: true });
    m.translate(-G.ox, -G.oy); m.fillStyle = '#fff'; m.strokeStyle = '#fff';
    for (const p of plots) { path(m, p.P, true); m.fill(); }
    m.globalCompositeOperation = 'destination-out'; m.fillStyle = m.strokeStyle = '#000'; erase(m);
    const md = m.getImageData(0, 0, G.gw, G.gh).data;
    mc.width = mc.height = 0;
    const inside = (x, y) => { const i = Math.floor(x - G.ox), j = Math.floor(y - G.oy); return i >= 0 && j >= 0 && i < G.gw && j < G.gh && md[(j * G.gw + i) * 4 + 3] > 150; };
    const deep = (x, y, r) => inside(x, y) && inside(x + r, y) && inside(x - r, y) && inside(x, y + r) && inside(x, y - r);
    const inHouse = (px, py, d = 0.9) => footprints.some((P) => inPoly(P, px, py) || polyEdgeDist(P, px, py) < d);
    // paper in the yards (knocks out furrows and stray hachure tips)
    const Pp = g.offscreen('yards');
    Pp.fillStyle = PAPER;
    for (const p of plots) { path(Pp, p.P, true); Pp.fill(); }
    Pp.globalCompositeOperation = 'destination-out'; Pp.fillStyle = Pp.strokeStyle = '#000'; Pp.lineCap = Pp.lineJoin = 'round'; erase(Pp);
    g.composite(Pp); Pp.free();
    // walls: every plot edge sampled and classed outer (nothing of another plot just outside it) or party; runs of
    // one class are cut as one line, so an outer wall turns its corners crisply instead of lifting the burin
    const O = g.offscreen('yards'), step = 0.45 * M;
    const outer = { w: 0.56, a: 0.95, tremor: 0.05, tremorScale: 3.2 * M, breathe: 0.25, taper: 0.3 * M, taperBreak: 0.2 * M, breaks: { rate: 0.05, scale: 3.4 * M, minInk: 1.2 * M }, layer: 'yards' };
    const party = { w: 0.24, a: 0.62, tremor: 0.05, tremorScale: 2.6 * M, breathe: 0.4, taper: 0.4 * M, taperBreak: 0.2 * M, breaks: { rate: 0.28, scale: 2.2 * M, minInk: 0.8 * M }, layer: 'yards' };
    plots.forEach((plot, pi) => {
      const P = plot.P, sA = polyArea(P) > 0 ? 1 : -1, others = plots.filter((_, j) => j !== pi).map((q) => q.P), S = [];
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, k = Math.max(1, Math.ceil(L / step));
        let nx = (b[1] - a[1]) / L, ny = -(b[0] - a[0]) / L;
        if (inPoly(P, (a[0] + b[0]) / 2 + nx * 0.5, (a[1] + b[1]) / 2 + ny * 0.5)) { nx = -nx; ny = -ny; }
        for (let j = 0; j < k; j++) {
          const x = a[0] + ((b[0] - a[0]) * j) / k, y = a[1] + ((b[1] - a[1]) * j) / k, px = x + nx * 1.1, py = y + ny * 1.1;
          S.push({ x, y, out: !others.some((Q) => inPoly(Q, px, py)) });
        }
      }
      const opt = (o) => Object.assign({ wAt: o === outer ? (x, y, nx, ny) => 0.8 + 0.7 * outSE(sA, nx, ny) : undefined }, o);
      const start = S.findIndex((q, i) => q.out !== S[(i + S.length - 1) % S.length].out);
      if (start < 0) { K.line(closedRing(P, step), opt(S[0].out ? outer : party)); return; }
      let run = [];
      for (let k = 0; k <= S.length; k++) {
        const q = S[(start + k) % S.length], prev = run.length ? S[(start + k - 1) % S.length] : null;
        if (prev && (q.out !== prev.out || k === S.length)) { run.push([q.x, q.y]); K.line(run, opt(prev.out ? outer : party)); run = []; }
        if (k < S.length) run.push([q.x, q.y]);
      }
    });
    K.flush(O);
    O.globalCompositeOperation = 'destination-out'; O.fillStyle = O.strokeStyle = '#000'; O.lineCap = O.lineJoin = 'round';
    erase(O);
    g.composite(O); O.free();
    // gardens
    const tree = (x, y, s) => {
      const rr = (0.2 + 0.05 * rnd()) * M * s, ry = rr * (0.88 + 0.16 * rnd()), a0 = rnd() * Math.PI * 2, span = 5.5 + 0.75 * rnd(), pts = [];
      for (let i = 0; i <= 14; i++) { const t = a0 + (span * i) / 14, k = 1 + 0.14 * (rnd() - 0.5); pts.push([x + Math.cos(t) * rr * k, y + Math.sin(t) * ry * k]); }
      K.line(pts, { w: 0.3, a: 0.88, tremor: 0, breathe: 0.35, taperIn: 0.25 * rr, taperOut: 0.55 * rr, ds: 0.12, layer: 'yards' });
      const ty = y + rr * 1.35, tx = x + rr * 0.2, L = (0.38 + 0.2 * rnd()) * M * s;
      K.line([[tx, ty], [tx + L * 0.5, ty + 0.03 * M], [tx + L, ty + 0.06 * M]], { w: 0.2, a: 0.5, tremor: 0, breathe: 0.2, taperIn: 0.25 * L, taperOut: 0.6 * L, ds: 0.15, layer: 'yards' });
    };
    for (const p of plots) {
      const P = p.P, kind = rnd(), area = Math.abs(polyArea(P));
      if (kind < 0.42) {
        // kitchen-garden rows along the plot, a little wavering, with natural pauses
        const along = rnd() < 0.5, A = along ? P[0] : P[1], B = along ? P[1] : P[2], C = along ? P[3] : P[0];
        const uL = Math.hypot(B[0] - A[0], B[1] - A[1]), vL = Math.hypot(C[0] - A[0], C[1] - A[1]), ux = (B[0] - A[0]) / uL, uy = (B[1] - A[1]) / uL, vx = (C[0] - A[0]) / vL, vy = (C[1] - A[1]) / vL;
        const sp = (0.46 + 0.08 * rnd()) * M;
        for (let v = 0.8 + rnd() * 0.4; v < vL - 0.8; v += sp) {
          let run = [];
          const flush = () => { if (run.length > 3) K.line(run, { w: 0.24, a: 0.6, tremor: 0.05, tremorScale: 2 * M, breathe: 0.4, taper: 0.35 * M, taperBreak: 0.2 * M, breaks: { rate: 0.12, scale: 2.4 * M, minInk: 0.8 * M }, layer: 'yards' }); run = []; };
          for (let s = 0.6; s < uL - 0.6; s += 0.6) {
            const x = A[0] + ux * s + vx * v, y = A[1] + uy * s + vy * v;
            if (deep(x, y, 0.9) && !inHouse(x, y, 1.1)) run.push([x, y]); else flush();
          }
          flush();
        }
      } else {
        // micro-stipple: fine uneven flecks, clustered, thinning towards the walls
        const n = area * 0.13;
        let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
        for (const [x, y] of P) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
        for (let i = 0, got = 0; i < n * 3 && got < n; i++) {
          const x = bx0 + rnd() * (bx1 - bx0), y = by0 + rnd() * (by1 - by0);
          if (!inPoly(P, x, y) || !deep(x, y, 0.8) || inHouse(x, y, 0.8)) continue;
          got++;
          if (noise.noise(x / 7, y / 7) < -0.25 + 0.3 * rnd()) continue;
          K.fleck(x, y, { r: 0.17 + 0.13 * rnd(), a: 0.55 + 0.3 * rnd(), layer: 'yards' });
        }
      }
      // a few garden trees, kept off the houses
      const nt = area > 70 ? (rnd() < 0.6 ? 1 + Math.floor(rnd() * 2) : 0) : 0;
      for (let t = 0; t < nt; t++) {
        for (let k = 0; k < 8; k++) {
          const a = rnd(), b = rnd(), x = P[0][0] + (P[1][0] - P[0][0]) * a + (P[3][0] - P[0][0]) * b, y = P[0][1] + (P[1][1] - P[0][1]) * a + (P[3][1] - P[0][1]) * b;
          if (!deep(x, y, 1.6) || inHouse(x, y, 2.2)) continue;
          tree(x, y, 1.15); break;
        }
      }
    }
    K.flush(g);
  }

  function roofPath(g, x, y, w, h, rnd) {
    const d = Math.min(w, h) * 0.08;
    g.moveTo(x + rnd() * d, y + rnd() * d); g.lineTo(x + w - rnd() * d, y + rnd() * d); g.lineTo(x + w - rnd() * d, y + h - rnd() * d); g.lineTo(x + rnd() * d, y + h - rnd() * d); g.closePath();
  }
  /* ---------- buildings (Pass 05): crisp footprints; a short, soft SE cast shadow; small houses solid, larger blocks fine
     world-diagonal burin hatching inside an engraved outline whose SE-facing walls are cut heavier ---------- */
  function drawBuilding(g, rects, m, rnd, big, tinted, M) {
    const jitter = Math.floor(rnd() * 1e9), r = MM.rng(jitter);
    const W = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    // the same corner sequence roofPath makes (so the carmine roofs register), held crisper
    const polys = rects.map(([x, y, w, h]) => {
      const d = Math.min(w, h) * 0.08, q = [[x + r() * d, y + r() * d], [x + w - r() * d, y + r() * d], [x + w - r() * d, y + h - r() * d], [x + r() * d, y + h - r() * d]];
      return q.map(([a, b], i) => { const k = 0.5; const c = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]][i]; return W(c[0] + (a - c[0]) * k, c[1] + (b - c[1]) * k); });
    });
    const shape = (dx, dy) => { g.beginPath(); for (const P of polys) { P.forEach(([x, y], i) => (i ? g.lineTo(x + dx, y + dy) : g.moveTo(x + dx, y + dy))); g.closePath(); } };
    g.save();
    g.fillStyle = ink(0.16); shape(0.95, 0.95); g.fill();
    g.fillStyle = ink(0.3); shape(0.55, 0.55); g.fill();
    g.restore();
    const hatch = V.hatchBlocks && big, K = burinKit(jitter % 99991, M);
    const outline = (w, a, gain) => { for (const P of polys) { const sA = polyArea(P) > 0 ? 1 : -1; K.line(closedRing(P, 0.4), { w, a, tremor: 0.03, tremorScale: 2 * M, breathe: 0.15, taper: 0.25 * M, ds: 0.12, wAt: (x, y, nx, ny) => 1 + gain * outSE(sA, nx, ny), layer: 'buildings' }); } };
    if (hatch) {
      g.save(); g.fillStyle = PAPER; shape(0, 0); g.fill(); g.restore();
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const P of polys) for (const [x, y] of P) { bx0 = Math.min(bx0, x); by0 = Math.min(by0, y); bx1 = Math.max(bx1, x); by1 = Math.max(by1, y); }
      const sp = 0.36 * M, h = by1 - by0;
      for (let k = bx0 - h - 0.5 + (jitter % 7) * 0.05; k < bx1 + 0.5; k += sp) K.line([[k, by1 + 0.5], [k + (h + 1) * 0.5, by0 + (by1 - by0) * 0.5], [k + h + 1, by0 - 0.5]], { w: 0.3, a: 0.92 * (tinted ? 0.55 : 1), tremor: 0.04, tremorScale: 1.6 * M, breathe: 0.3, taper: 0.1 * M, ds: 0.15, layer: 'buildings' });
      g.save(); shape(0, 0); g.clip(); K.flush(g); g.restore();
      outline(0.5, 0.97, 0.7);
      K.flush(g);
    } else if (tinted) {
      g.save(); g.fillStyle = PAPER; shape(0, 0); g.fill(); g.restore();
      outline(0.55, 0.95, 0.5); K.flush(g);
    } else {
      g.save(); g.fillStyle = V.solid; shape(0, 0); g.fill(); g.restore();
      outline(0.28, 0.9, 0.9); K.flush(g);
    }
    return { rects, jitter, m, solid: !hatch, polys };
  }

  /* ---------- the whole engraved plate ---------- */
  /* Split cleanly into:
       waterData / vectorData  shared geometry and water masks
       engraveTerrain          steps 1–4 (relief, parcels, field hexes, marsh, water, woods)
       engraveVectors          steps 5–8 (forts, town walls, works, roads, crossings, yards, buildings)
       engrave                 coupled full pass (exact clearances between both stages)
     g: plateCtx with the plate transform set (plate px -> output px). o: { relief, woods, woodStyle, water, tinted }. */
  function waterData(sc, o = {}) {
    const wf = o.wf || waterFields(sc), mf = o.mf !== undefined ? o.mf : marshFields(sc, wf), G = wf.G;
    const narrow = [];
    for (const rv of wf.denseRivers) for (let i = 0; i < rv.pts.length - 1; i++) { const w = (rv.widths[i] + rv.widths[i + 1]) / 2; if (w < 4.7 && w > 0) narrow.push([rv.pts[i], rv.pts[i + 1], w]); }
    const wetLines = raster(G, (x) => {
      for (const [a, b, w] of narrow) { x.lineWidth = Math.max(1.6, w + 0.6); x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); }
      for (const rv of wf.denseCanals) { x.lineWidth = rv.full + 2.6; path(x, rv.pts); x.stroke(); }
    });
    let waterMask = null;
    if (wf.any || narrow.length || wf.denseCanals.length) {
      waterMask = makeCanvas(G.gw, G.gh);
      const x = waterMask.getContext('2d'), img = x.createImageData(G.gw, G.gh);
      for (let i = 0; i < wf.F.length; i++) img.data[i * 4 + 3] = 255 * Math.max(smoothstep(0.42, 0.6, wf.F[i]), wetLines[i]);
      x.putImageData(img, 0, 0);
    }
    return { wf, mf, G, water: at(G, wf.F), wetLines, wetL: at(G, wetLines), waterMask };
  }
  function vectorData(sc) {
    const footprints = [];
    for (const { tw } of sc.tws) for (const b of tw.buildings) for (const r of buildingRects(b)) footprints.push(boxPts(r));
    for (const { gm } of sc.gms) for (const r of gm.rects) footprints.push(houseWorld(gm, r));
    const plots = yardPlots(sc);
    const fortPolys = sc.forts.map(({ f, fg }) => ({ polys: [fg.main, ...fg.outworks], f, fg }));
    const townWorks = sc.tws.filter(({ tw }) => tw.poly && tw.walls !== 'none');
    return { footprints, plots, fortPolys, townWorks };
  }
  function engraveTerrain(g, sc, o = {}) {
    const wd = o.wd || waterData(sc, o), { wf, mf, G, water, wetLines, wetL, waterMask } = wd;
    const coupled = o.coupled || null;
    const marsh = coupled ? coupled.marsh : (mf ? at(G, mf.M) : () => 0);
    const forestCells = coupled ? coupled.forestCells : sc.cells.filter((c) => c.t === 'forest');
    let clr, tb, woodsClear, fp;
    if (coupled) {
      ({ clr, tb, woodsClear, fp } = coupled);
    } else {
      clr = () => 0;
      const treeBlock = raster(G, (x) => {
        x.lineWidth = 5;
        for (const p of sc.parcels) { path(x, p.pts, true); x.fill(); x.stroke(); }
      });
      tb = at(G, treeBlock);
      const W8 = MM._imperialWoods;
      woodsClear = (x, y) => water(x, y) > 0.14 || wetL(x, y) > 0.2 || marsh(x, y) > 0.35 || tb(x, y) > 0.1;
      fp = forestCells.length && W8 && W8.stand ? W8.stand(sc, forestCells, woodsClear, o.standField) : null;
    }
    // 1. relief, cleared from water, marsh, roads and the man-made footprint
    g.layer('relief');
    drawRelief(g, sc, o.RF, (x, y) => Math.max(water(x, y), wetL(x, y), marsh(x, y) * 0.85, clr(x, y)), o.relief ?? 1, fp && fp.edge);
    // 2. field parcels, then the field hexes (Refined C), kept out of water, marsh, roads, settlements, works,
    // parcels and the woodland stand; o.fieldFoot is the renderer's cached footprint (null: no field hexes)
    drawParcels(g, sc);
    const FF = o.fieldFoot !== undefined ? o.fieldFoot : fieldFootprint(sc);
    const fieldsOut = FF ? drawFields(g, sc, FF, { RF: o.RF, cleared: (x, y) => clr(x, y) > 0.1 || water(x, y) > 0.14 || wetL(x, y) > 0.2 || tb(x, y) > 0.08 || marsh(x, y) > 0.35 || !!(fp && fp.covered(x, y)) }) : null;
    // 3. marsh and water
    g.layer('water');
    drawMarsh(g, sc, mf, wf);
    drawWaterBodies(g, sc, wf, o.water ?? 1);
    drawBrooks(g, wf, sc);
    drawCanals(g, wf, sc);
    // 4. woods, kept out of water, roads, works, parcels and villages
    g.layer('woods');
    drawWoods(g, sc, forestCells, woodsClear, o.woods ?? 1, o.woodStyle, fp);
    return { wd, wf, mf, wetLines, waterMask, fields: fieldsOut };
  }
  function engraveVectors(g, sc, o = {}) {
    const wd = o.wd || waterData(sc, o), vd = o.vd || vectorData(sc);
    const { wf, G, water, wetL, waterMask } = wd, { footprints, plots, fortPolys, townWorks } = vd;
    const M = MM.PXMM * sc.f;
    const FORT = { ditch: 4.2, glacis: 13 }, BASTION = { ditch: 3, glacis: 7 }, CURTAIN = { ditch: 1.5, glacis: 3.6 };
    const wetStrict = (x, y) => water(x, y) > 0.5 || wetL(x, y) > 0.5;
    // 5. fortifications and fieldworks
    const wetAny = (x, y) => water(x, y) > 0.3 || wetL(x, y) > 0.3;
    for (const { polys, f, fg } of fortPolys) {
      g.layer('glacis');
      fortify(g, polys, { ditch: FORT.ditch, glacis: FORT.glacis, wMul: 1, shadeLen: 0.2, minGap: 1.05, counterscarp: 0.58, scarp: V.scarp, smooth: 2.2, M }, wetAny, MM.hashStr(f.id || 'f') + 7);
      parade(g, fg.main, { insets: [[2.4, 0.72, 0.5], [3.9, 0.4, 0.36]], ground: 'stipple', clear: 5.2, M }, MM.hashStr(f.id || 'f') + 9);
      for (const P of fg.outworks) parade(g, P, { insets: [[1.8, 0.55, 0.4]], ground: 'none', clear: 9, M }, 3);
    }
    for (const { town, tw } of townWorks) {
      const bastion = tw.walls === 'bastion', stone = town.rampart === 'stone', base = bastion ? BASTION : CURTAIN;
      g.layer('glacis');
      fortify(g, [tw.poly], { ditch: base.ditch, glacis: base.glacis * (stone ? 0.8 : 1), wMul: bastion ? 0.88 : 0.8, shadeLen: 0.22, minGap: 1, counterscarp: bastion ? 0.5 : 0, scarp: V.scarp * (bastion ? 0.95 : 0.85) * 1.13, spMul: 0.9, smooth: 3.2, M }, wetAny, (town.seed >>> 0) + 101);
      parade(g, tw.poly, { insets: bastion ? [[1.9, 0.58, 0.42]] : [[1.4, 0.5, 0.36]], ground: town.ground || 'none', clear: 3.2, M }, (town.seed >>> 0) + 7);
      if (!bastion) {
        g.layer('towers');
        drawTowers(g, tw.poly);
      }
    }
    drawWorks(g, sc, wetAny);
    // 6. roads, layered across every road at once, kept off water
    g.layer('roads');
    const roadItems = drawRoads(g, sc, waterMask, G);
    g.save(); g.fillStyle = V.solid;
    const gatePolys = townWorks.map(({ tw }) => tw.poly).concat(sc.forts.map(({ fg }) => fg.main));
    for (const P of gatePolys) for (const rd of sc.dense.roads) {
      const sp = roadSpec(sc, rd);
      for (let j = 0; j < rd.pts.length - 1; j++) for (let i = 0; i < P.length; i++) {
        const hit = segX(rd.pts[j], rd.pts[j + 1], P[i], P[(i + 1) % P.length]);
        if (!hit) continue;
        const ang = Math.atan2(rd.pts[j + 1][1] - rd.pts[j][1], rd.pts[j + 1][0] - rd.pts[j][0]), nx = -Math.sin(ang), ny = Math.cos(ang);
        for (const s of [-1, 1]) {
          g.save(); g.translate(hit[0] + nx * s * (sp.outer / 2 + sp.halo + 0.9), hit[1] + ny * s * (sp.outer / 2 + sp.halo + 0.9)); g.rotate(ang); g.fillRect(-1.3, -1.1, 2.6, 2.2); g.restore();
        }
      }
    }
    g.restore();
    // 7. crossings over the engraved water
    g.layer('crossings');
    const decks = [];
    drawCrossings(g, sc, wetStrict, decks);
    // 8. yards and gardens, then buildings
    g.layer('yards');
    drawYards(g, sc, plots, footprints, (x) => {
      x.lineCap = 'round'; x.lineJoin = 'round';
      for (const rd of sc.dense.roads) { const sp = roadSpec(sc, rd); x.lineWidth = sp.outer + 2 * sp.halo + 1.4; path(x, rd.pts); x.stroke(); }
      if (waterMask) x.drawImage(waterMask, G.ox, G.oy, G.gw * G.st, G.gh * G.st);
      x.lineWidth = 7;
      for (const rv of wf.denseCanals) { path(x, rv.pts); x.stroke(); }
    });
    g.layer('buildings');
    const roofs = [], tinted = !!o.tinted;
    for (const { f, fg } of sc.forts) {
      const rnd = MM.rng(MM.hashStr(f.id || 'f') + 1);
      for (const b of fg.buildings) roofs.push(drawBuilding(g, [[-b.w / 2, -b.h / 2, b.w, b.h]], [Math.cos(b.ang), Math.sin(b.ang), -Math.sin(b.ang), Math.cos(b.ang), b.x, b.y], rnd, true, tinted, M));
    }
    for (const { town, tw } of sc.tws) {
      const rnd = MM.rng((town.seed >>> 0) + 17), big = MM.settlementTier(town) !== 'village';
      for (const b of tw.buildings) {
        const rects = [[-b.w / 2, -b.h / 2, b.w, b.h]];
        if (b.L) rects.push([b.L.dx - b.L.w / 2, b.L.dy - b.L.h / 2 - b.h * 0.1, b.L.w, b.L.h]);
        roofs.push(drawBuilding(g, rects, [Math.cos(b.ang), Math.sin(b.ang), -Math.sin(b.ang), Math.cos(b.ang), b.x, b.y], rnd, big, tinted, M));
      }
    }
    for (const { h, gm } of sc.gms) {
      const rnd = MM.rng(MM.hashStr(h.id || 'house') + sc.seed), c = Math.cos(gm.ang), s = Math.sin(gm.ang);
      roofs.push(drawBuilding(g, gm.rects, [c, s, -s * gm.flip, c * gm.flip, gm.x, gm.y], rnd, false, tinted, M));
    }
    return { plots, townWorks, roofs, decks, roads: roadItems, footprints };
  }
  function engrave(g, sc, o = {}) {
    const wd = waterData(sc, o), vd = vectorData(sc);
    const { wf, mf, G, water, wetL } = wd, { footprints, plots, fortPolys, townWorks } = vd;
    const FORT = { ditch: 4.2, glacis: 13 }, BASTION = { ditch: 3, glacis: 7 }, CURTAIN = { ditch: 1.5, glacis: 3.6 };
    const clear = raster(G, (x) => {
      for (const rd of sc.dense.roads) { const sp = roadSpec(sc, rd); x.lineWidth = sp.outer + 2 * sp.halo + 1.6; path(x, rd.pts); x.stroke(); }
      for (const { polys } of fortPolys) for (const P of polys) { x.lineWidth = 2 * (FORT.ditch + FORT.glacis + 1.5); path(x, P, true); x.stroke(); x.fill(); }
      for (const { tw } of townWorks) { const b = tw.walls === 'bastion' ? BASTION : CURTAIN; x.lineWidth = 2 * (b.ditch + b.glacis + 1.5); path(x, tw.poly, true); x.stroke(); x.fill(); }
      x.lineWidth = 15;
      for (const w of sc.dense.works) { path(x, w.pts); x.stroke(); }
      x.lineWidth = 2.5;
      for (const P of footprints) { path(x, P, true); x.fill(); x.stroke(); }
      for (const p of plots) { path(x, p.P, true); x.fill(); }
      for (const rv of wf.denseCanals) { x.lineWidth = rv.full + 9; path(x, rv.pts); x.stroke(); }
    }, 1.2);
    const clr = at(G, clear);
    const treeBlock = raster(G, (x) => {
      x.lineWidth = 5;
      for (const p of sc.parcels) { path(x, p.pts, true); x.fill(); x.stroke(); }
      for (const { tw } of sc.tws) if (tw.buildings.length) {
        let cx = 0, cy = 0;
        for (const b of tw.buildings) { cx += b.x; cy += b.y; }
        cx /= tw.buildings.length; cy /= tw.buildings.length;
        let r = 0;
        for (const b of tw.buildings) r = Math.max(r, Math.hypot(b.x - cx, b.y - cy) + b.w);
        x.beginPath(); x.arc(cx, cy, r + 4, 0, 7); x.fill();
      }
    });
    const tb = at(G, treeBlock), marsh = mf ? at(G, mf.M) : () => 0;
    // the woodland stand, built once: it thins the woods (every style but the classic trees) and lightens the
    // hachures beneath them (Pass 02c). o.standField is the renderer's cached field (null: no forest)
    const forestCells = sc.cells.filter((c) => c.t === 'forest'), W8 = MM._imperialWoods;
    const woodsClear = (x, y) => water(x, y) > 0.14 || wetL(x, y) > 0.2 || marsh(x, y) > 0.35 || clr(x, y) > 0.12 || tb(x, y) > 0.1;
    const fp = forestCells.length && W8 && W8.stand ? W8.stand(sc, forestCells, woodsClear, o.standField) : null;
    const ti = engraveTerrain(g, sc, Object.assign({}, o, { wd, coupled: { clr, tb, marsh, forestCells, woodsClear, fp } }));
    const vi = engraveVectors(g, sc, Object.assign({}, o, { wd, vd }));
    return { wf: ti.wf, mf: ti.mf, wetLines: ti.wetLines, waterMask: ti.waterMask, plots: vi.plots, townWorks: vi.townWorks, roofs: vi.roofs, decks: vi.decks, roads: vi.roads, footprints: vi.footprints, fields: ti.fields };
  }

  MM._imperial = {
    PS, PAPER, INK, SOLID, LAYER, V, ink, clamp, smoothstep, makeCanvas, path, boxSmooth, cumLen, traceContours, insideEDT, sampleGrid, raster,
    plateCtx, Batch, burinKit, scene, fieldFootprint, drawFields, waterFields, marshFields, reliefField, drawRelief, engraveTerrain, engraveVectors, engrave, roofPath, roadSpec, rgba, PAPER_LUM, DEN,
  };
})();
