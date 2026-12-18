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

  // the hand-engraved (Pass 04B) weights, the one the look prints with
  const V = {
    solid: SOLID, hand: true,
    road: { main: { edge: 0.64, shadow: 0.86, halo: 1.6 }, road: { edge: 0.5, shadow: 0.22, halo: 1.3 }, track: { halo: 1.2, w: 0.58, a: 0.86 } },
    furrow: { w: 0.36, a: 0.34, dash: [5, 17], gap: [1.4, 3.8] }, hedge: { w: 0.52, a: 0.66 },
    glacis: { w: 0.72, a: 0.88, sp: 2.25, rand: 0.34, jit: 0.28 }, scarp: 1.35, crest: 1.25, parapet: 1.55,
    works: { len: 4.8, sp: 2.35, w: 0.78, a: 0.86 },
    hatchBlocks: true, stipple: 0.042, tremor: 0.54, orchardA: 0.88,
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
      orient: doc.orient, seed: doc.seed | 0, dense, dense0, cells, bigRivers, tws, gms, forts, parcels, bridges,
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
    const any = waterHexes.length || bigWater.length || wide.length;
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

  /* The hachures are evenly spaced flow lines (after Jobard & Lefer): seeds along each half-level outline, then
     beside every stroke already cut, so courses fill out without fanning on round hills or crowding in hollows. A
     stroke runs uphill and downhill until it reaches its terrace's flat, the next course, clear ground or another
     stroke. Each course stays its own band, so a hex level still reads as one row of strokes; the ends of
     neighbouring courses are staggered so they interlock instead of meeting on a seam.
     Pass 01b, a disciplined burin: the landform stays organic, the cut does not. Strokes follow a smoothed copy of
     the fall line, so neighbours run locally parallel and a group turns gradually with the slope; each is then cut
     as a straight or barely bowed line of nearly even width with a slight taper at the foot. Tone comes from close
     fine strokes (closer and heavier facing south-east, wider-spaced hairlines facing north-west), and variation
     between groups (weight and length in bundles), never from a wiggle inside one line. */
  const HACH = { pitch: 1.35, step: 1.1, stop: 0.62, seed: 0.92, minSlope: 0.3, bow: 0.07, dirBlur: 0.16, rows: 2 };
  function drawRelief(g, sc, RF, exclude, gain = 1) {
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
    // a trace keeps its full distance from strokes of its own row but less from the other rows of its level, so
    // the ends of neighbouring rows slip between each other and interlock instead of butting on a seam; levels
    // and seeds (row -1) keep the full distance, so a level step stays a clean break
    const near = (x, y, r, id, row = -1) => {
      const i0 = Math.floor((x + M) / cs), j0 = Math.floor((y + M) / cs), r2 = r * r, o2 = 0.75 * r2;
      for (let j = j0 - 1; j <= j0 + 1; j++) {
        if (j < 0 || j >= oh) continue;
        for (let i = i0 - 1; i <= i0 + 1; i++) {
          if (i < 0 || i >= ow) continue;
          const L = cell[j * ow + i];
          if (!L) continue;
          for (let q = 0; q < L.length; q += 4) if (L[q + 2] !== id && (L[q] - x) ** 2 + (L[q + 1] - y) ** 2 < (row >= 0 && L[q + 3] !== row && ((L[q + 3] / nr) | 0) === ((row / nr) | 0) ? o2 : r2)) return true;
        }
      }
      return false;
    };
    const mark = (x, y, id, row) => { const c = cellOf(x, y); if (c < 0) return; (cell[c] || (cell[c] = [])).push(x, y, id, row); };
    const inside = (x, y) => x > -30 && y > -30 && x < W + 30 && y < H + 30;
    const slopeAt = (x, y) => Math.hypot(sample(gx, x, y), sample(gy, x, y)) * HS;

    // one flow line from (x, y), uphill then downhill, kept inside sub-row k of course c. Each level's slope is cut
    // in a few rows (Lehmann), so strokes stay short, a round hill re-spaces its strokes at every row instead of
    // fanning into a sunburst, and a row's ends interlock with the next
    // k < 0 is a whole course in one row, used where a level's slope is too short to split
    function trace(x0, y0, c, k, id, face, rStop) {
      const one = k < 0, f = one ? 1 : 1 / nr, lo = one ? c - 0.5 : c - 0.5 + k / nr, hi = lo + f, lit = 1 - face;
      const top = one || k === nr - 1, foot = one || k === 0;
      // staggered ends in bundles: slow noise lifts the tops and feet of whole groups, with only a little scatter,
      // so ends step along a row instead of fraying one by one. The top row stops short of the flat (open summit),
      // the bottom row feathers out early on the light side; inner rows reach into their neighbours to interlock
      const rag = Math.max(0, noise.noise(x0 / 11 + 31, y0 / 11)), ragT = Math.max(0, noise.noise(x0 / 9 - 17, y0 / 9));
      const hiTop = top ? hi - (0.06 + 0.07 * rand() + 0.05 * lit + 0.24 * ragT) : hi + f * (0.12 + 0.2 * rand() - 0.3 * ragT);
      const loFoot = foot ? lo + (c > 0.5 ? 0.06 * rand() - 0.05 : 0.08 + 0.05 * rand()) + 0.05 * lit + 0.32 * rag : lo - f * (0.1 + 0.15 * rand() - 0.25 * rag);
      const cap = 0.5 * HS * f + 8, out = [[], []];
      for (let side = 0; side < 2; side++) {
        const sgn = side ? -1 : 1, pts = out[side], row = (c - 0.5) * nr + Math.max(0, k);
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
          if (!inside(nx, ny) || exclude(nx, ny) > 0.45 || near(nx, ny, rStop, id, row)) break;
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

    // the flow line straightened into a burin cut: a chord with at most a slight bow through the line's middle,
    // resampled every step so the spacing tests see the line as printed
    function straighten(P) {
      const n = P.length / 2, x0 = P[0], y0 = P[1], x1 = P[2 * n - 2], y1 = P[2 * n - 1];
      const L = Math.hypot(x1 - x0, y1 - y0);
      if (L < 1e-3) return null;
      const h = n >> 1, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      // sagitta of the flow line at its middle, kept to a small fraction of the chord
      let sx = P[2 * h] - mx, sy = P[2 * h + 1] - my;
      const sm = Math.hypot(sx, sy), lim = HACH.bow * L;
      if (sm > lim) { sx *= lim / sm; sy *= lim / sm; }
      const cx = mx + 2 * sx, cy = my + 2 * sy, m = Math.max(2, Math.ceil(L / ds)), Q = new Float32Array(2 * (m + 1));
      for (let i = 0; i <= m; i++) {
        const t = i / m, a = (1 - t) * (1 - t), b = 2 * t * (1 - t), d = t * t;
        Q[2 * i] = a * x0 + b * cx + d * x1; Q[2 * i + 1] = a * y0 + b * cy + d * y1;
      }
      return { Q, L };
    }

    // a nearly even burin cut along Q, weighted by light and steepness
    function cut(P, id, pitch, row, k) {
      if (P.length < 6) return null;
      const S = straighten(P);
      if (!S) return null;
      const { Q, L } = S, n = Q.length / 2;
      for (let i = 0; i < n; i++) mark(Q[2 * i], Q[2 * i + 1], id, row);
      const x0 = Q[0], y0 = Q[1], x1 = Q[2 * n - 2], y1 = Q[2 * n - 1], mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      // facing of the whole stroke from its own downhill direction
      const face = clamp(0.5 + (0.354 * (x1 - x0 + y1 - y0)) / L, 0, 1), dark = face ** 1.3;
      // the light side is thinned in bundles (slow noise) with a little random scatter, and short stubs are dropped
      const bundle = noise.noise(mx / 17 - 5, my / 17 + 11);
      if (L < 2.6 + 0.8 * (1 - face) || (face < 0.5 && 0.42 + 1.2 * face + 0.35 * bundle + 0.25 * (rand() - 0.5) < 0.45)) return Q;
      // weight per stroke, never along it: steepness at the middle (Lehmann), light, and a slow group variation
      const steep = clamp(slopeAt(mx, my) / 1.35, 0.5, 1.9);
      const group = 1 + 0.16 * noise.noise(mx / 23 + 7, my / 23) + 0.05 * (rand() - 0.5);
      const cov = gain * group * (0.13 + 0.58 * dark) * (0.6 + 0.4 * steep);
      const w = clamp(cov * pitch, 0.2, 0.62 * pitch), a = clamp((0.62 + 0.38 * dark) * Math.min(1.2, 0.6 + 0.4 * gain), 0.08, 1);
      // tangent is the chord: even width, a slightly finer entry under the brow and a slight taper at the foot of
      // the slope; where two rows meet inside a level the ends stay full, so the joint never prints as a pale seam
      const tx = (x1 - x0) / L, ty = (y1 - y0) / L, p = fillFor(a), R = new Float32Array(2 * n);
      const t0 = k < 0 || k === nr - 1 ? 0.22 : 0, t1 = k <= 0 ? 0.4 : 0.12;
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1), hw = 0.5 * w * (1 - t0 + t0 * smoothstep(0, 0.14, u)) * (1 - t1 * smoothstep(0.6, 1, u));
        const x = Q[2 * i], y = Q[2 * i + 1];
        if (i) p.lineTo(x - ty * hw, y + tx * hw); else p.moveTo(x - ty * hw, y + tx * hw);
        R[2 * i] = x + ty * hw; R[2 * i + 1] = y - tx * hw;
      }
      for (let i = n - 1; i >= 0; i--) p.lineTo(R[2 * i], R[2 * i + 1]);
      p.closePath();
      return Q;
    }

    // seeds along the middle contour of every row, a little uneven, then beside each new stroke (breadth first);
    // rows go from the top of each level down, so a lower row tucks its tops under the strokes above
    let id = 0;
    const queue = [];
    for (let c = 0.5; c < top; c++)
      for (let k = nr - 1; k >= 0; k--)
        for (const pts of traceContours(z, cols, rows, -pad, -pad, step, c - 0.5 + (k + 0.5) / nr, 2)) {
          let rest = rand() * HACH.pitch;
          for (let i = 0; i < pts.length - 1; i++) {
            const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], len = Math.hypot(dx, dy);
            while (rest < len) { queue.push(pts[i][0] + (dx * rest) / len, pts[i][1] + (dy * rest) / len, c, k); rest += HACH.pitch * (0.96 + 0.08 * rand()); }
            rest -= len;
          }
        }
    for (let qi = 0; qi < queue.length; qi += 4) {
      const x = queue[qi], y = queue[qi + 1], c = queue[qi + 2], k = queue[qi + 3];
      if (!inside(x, y) || exclude(x, y) > 0.6) continue;
      const h = sample(z, x, y), lo = c - 0.5 + k / nr;
      if (h < lo - 0.02 || h > lo + 1 / nr + 0.02 || slopeAt(x, y) < HACH.minSlope * 1.5) continue;
      const face = faceAt(x, y), pitch = pitchAt(face);
      if (near(x, y, HACH.seed * pitch, -1)) continue;
      // a row shorter than a few pitches would print as dashes: steep, narrow slopes take the course in one row
      const kk = HS / (slopeAt(x, y) * nr) < 5 * pitch ? -1 : k;
      const P = trace(x, y, c, kk, ++id, face, HACH.stop * pitch);
      const Q = cut(P, id, pitch, (c - 0.5) * nr + Math.max(0, kk), kk);
      if (!Q) continue;
      // candidate neighbours one pitch to either side, every few px along the cut
      const n = Q.length / 2, ax = Q[2 * n - 2] - Q[0], ay = Q[2 * n - 1] - Q[1], m = Math.hypot(ax, ay) || 1;
      for (let i = 1; i < n - 1; i += 2) {
        const o = pitch * (1.01 + 0.04 * rand());
        queue.push(Q[2 * i] - (ay / m) * o, Q[2 * i + 1] + (ax / m) * o, c, k, Q[2 * i] + (ay / m) * o, Q[2 * i + 1] - (ax / m) * o, c, k);
      }
    }
    for (const [q, p] of fills) { g.fillStyle = 'rgba(35,47,38,' + (q / 50).toFixed(3) + ')'; g.fill(p); }
  }

  /* ---------- woods (Pass 02C Fine, mixed copperplate) ---------- */
  // trees are emitted into y-bands: per band trunks, then crown paper, then crown lines, so nearer crowns still
  // cover the trees behind them while a whole forest costs a few calls per band
  function drawWoods(g, sc, forestCells, clearFn, density = 1) {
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

  /* ---------- hydrography (Pass 03B) ---------- */
  function bankShadow(F, G, x, y) {
    const gx = sampleGrid(F, G.gw, G.gh, G.ox, G.oy, G.st, x + 2, y) - sampleGrid(F, G.gw, G.gh, G.ox, G.oy, G.st, x - 2, y);
    const gy = sampleGrid(F, G.gw, G.gh, G.ox, G.oy, G.st, x, y + 2) - sampleGrid(F, G.gw, G.gh, G.ox, G.oy, G.st, x, y - 2);
    return (gx * SQ + gy * SQ) / (Math.hypot(gx, gy) + 1e-5);
  }
  // hand-engraved burin line: pressure breath, tremor, medial feathering and burin lifts (into a batch)
  function burin(B, pts, baseW, baseA, wf, o) {
    if (pts.length < 2) return;
    const { shadow = 0, medial = 0, lift = 0, wobble = 0.24, noise, liftNoise } = o, G = wf.G;
    const jp = new Array(pts.length);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[Math.max(0, i - 1)], n = pts[Math.min(pts.length - 1, i + 1)], dx = n[0] - p[0], dy = n[1] - p[1], len = Math.hypot(dx, dy) || 1;
      const off = wobble * (0.65 * noise.noise(pts[i][0] / 14, pts[i][1] / 14) + 0.35 * noise.noise(pts[i][0] / 6.5, pts[i][1] / 6.5));
      jp[i] = [pts[i][0] - (dy / len) * off, pts[i][1] + (dx / len) * off];
    }
    for (let i = 0; i < jp.length - 1; i += 2) {
      const j = Math.min(jp.length - 1, i + 2), mx = (jp[i][0] + jp[j][0]) * 0.5, my = (jp[i][1] + jp[j][1]) * 0.5;
      let mF = 1;
      if (medial > 0 && wf.Dgrad) { mF = 1 - medial + medial * smoothstep(0.56, 0.88, sampleGrid(wf.Dgrad, G.gw, G.gh, G.ox, G.oy, G.st, mx, my)); if (mF < 0.08) continue; }
      let lF = 1;
      if (lift > 0 && liftNoise) { const lv = liftNoise.noise(mx / 26, my / 26) + 0.4 * liftNoise.noise(mx / 10, my / 10); lF = smoothstep(-0.62 + lift * 0.95, -0.1 + lift * 0.95, lv); if (lF < 0.08) continue; }
      const press = 0.82 + 0.38 * (0.5 + 0.5 * noise.noise(mx / 17 + 4, my / 17 - 2));
      let w = baseW * press, a = baseA;
      if (shadow > 0) {
        const t = smoothstep(-0.35, 0.85, bankShadow(wf.F, G, mx, my));
        w = baseW * press * (0.8 + (0.2 + 0.7 * shadow) * t);
        a = clamp(baseA * (0.76 + (0.24 + 0.28 * shadow) * t), 0.1, 0.96);
      }
      const eff = mF * lF, p = B.path(Math.max(0.28, w * (0.52 + 0.48 * eff)), a * eff);
      p.moveTo(jp[i][0], jp[i][1]);
      for (let u = i + 1; u <= j; u++) p.lineTo(jp[u][0], jp[u][1]);
    }
  }
  function drawWaterBodies(g, sc, wf, reach = 1) {
    if (!wf.any) return;
    const G = wf.G, noise = new MM.Perlin(sc.seed + 909), liftNoise = new MM.Perlin(sc.seed + 1433);
    const shores = traceContours(wf.F, G.gw, G.gh, G.ox, G.oy, G.st, 0.5, 6).map((l) => boxSmooth(l, 1));
    if (!shores.length) return;
    g.save();
    g.fillStyle = PAPER;
    g.beginPath();
    for (const l of shores) { l.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); }
    g.fill('evenodd');
    g.strokeStyle = PAPER; g.lineWidth = 2.2; g.lineJoin = 'round'; g.stroke();
    const field = wf.Dengraved;
    let maxD = 0;
    for (let i = 0; i < field.length; i++) if (field[i] > maxD) maxD = field[i];
    const ripples = [];
    let d = 1.95, gap = 2.2, idx = 0;
    const most = Math.max(2, Math.round(22 * clamp(reach, 0.1, 1.6)));
    while (d < maxD - 1.2 && idx < most) {
      const f = clamp(idx / 12, 0, 1);
      ripples.push({ d, w: 0.64 - 0.19 * f, alpha: 0.84 - 0.3 * f, shadow: idx === 0 ? 0.44 : idx === 1 ? 0.24 : idx === 2 ? 0.1 : 0, medial: idx <= 1 ? 0.22 : clamp(0.48 + (idx - 2) * 0.13, 0, 0.96), lift: idx <= 1 ? 0 : clamp(0.05 + (idx - 2) * 0.045, 0, 0.44), wobble: 0.22 + 0.16 * f });
      d += gap; gap = Math.min(8, gap * 1.14); idx++;
    }
    const B = new Batch();
    for (const r of ripples) {
      for (const raw of traceContours(field, G.gw, G.gh, G.ox, G.oy, G.st, r.d, 5)) {
        let perim = 0;
        for (let i = 1; i < raw.length; i++) perim += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
        const closed = Math.hypot(raw[0][0] - raw[raw.length - 1][0], raw[0][1] - raw[raw.length - 1][1]) < 3;
        if (perim < (closed ? 24 + r.d * 4.8 : 22)) continue;
        burin(B, boxSmooth(raw, r.d > 14 ? 4 : r.d > 6 ? 2 : 1), r.w, r.alpha, wf, { shadow: r.shadow, medial: r.medial, lift: r.lift, wobble: r.wobble, noise, liftNoise });
      }
    }
    g.lineCap = 'round'; g.lineJoin = 'round';
    B.flush(g);
    for (const l of shores) burin(B, l, 1.02, 0.94, wf, { shadow: 0.56, wobble: 0.18, noise, liftNoise });
    B.flush(g);
    if (wf.islandDist) {
      const sR = MM.rng(sc.seed + 7121), n = Math.round((6500 * sc.W * sc.H) / (680 * 390));
      const dots = new Path2D();
      for (let i = 0; i < n; i++) {
        const sx = 6 + sR() * (sc.W - 12), sy = 6 + sR() * (sc.H - 12), id = sampleGrid(wf.islandDist, G.gw, G.gh, G.ox, G.oy, G.st, sx, sy);
        if (id < 1.6 || id > 14) continue;
        const cl = noise.noise(sx / 19, sy / 19) + 0.35 * noise.noise(sx / 8, sy / 8);
        if (sR() > (1 - smoothstep(2, 14, id)) * (0.45 + 0.65 * cl)) continue;
        const rad = 0.42 + sR() * 0.34;
        dots.moveTo(sx + rad, sy); dots.arc(sx, sy, rad, 0, Math.PI * 2);
      }
      g.fillStyle = 'rgba(35,44,35,0.72)'; g.fill(dots);
    }
    g.restore();
  }
  function drawBrooks(g, wf) {
    const G = wf.G, halo = new Batch(), inkB = new Batch();
    for (const rv of wf.denseRivers) {
      for (let i = 0; i < rv.pts.length - 1; i++) {
        const w = (rv.widths[i] + rv.widths[i + 1]) * 0.5;
        if (w >= 4.7 || w <= 0) continue;
        const p0 = rv.pts[i], p1 = rv.pts[i + 1];
        if (sampleGrid(wf.F, G.gw, G.gh, G.ox, G.oy, G.st, (p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5) > 0.52) continue;
        halo.seg(p0[0], p0[1], p1[0], p1[1], w >= 3.6 ? w + 1.4 : clamp(0.45 + w * 0.36, 0.45, 1.75) + 1.8, 1);
        if (w >= 3.6) {
          const dx = p1[0] - p0[0], dy = p1[1] - p0[1], len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
          const half = 0.45 + smoothstep(3.6, 4.7, w) * (w * 0.5 - 0.45);
          for (const s of [-1, 1]) inkB.seg(p0[0] + s * nx * half, p0[1] + s * ny * half, p1[0] + s * nx * half, p1[1] + s * ny * half, 0.9, 0.92);
        } else inkB.seg(p0[0], p0[1], p1[0], p1[1], clamp(0.45 + w * 0.36, 0.45, 1.75), 0.92);
      }
    }
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
    halo.flush(g, () => PAPER);
    inkB.flush(g, (a) => 'rgba(36,45,36,' + a.toFixed(3) + ')');
    g.restore();
  }
  function drawCanals(g, wf) {
    const items = wf.denseCanals.map((rv) => { const p = new Path2D(); rv.pts.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1]))); return { pts: rv.pts, w: rv.full, path: p }; });
    if (!items.length) return;
    g.save();
    g.lineCap = 'butt'; g.lineJoin = 'miter'; g.miterLimit = 2.5;
    g.strokeStyle = PAPER;
    for (const it of items) { g.lineWidth = it.w + 6.5; g.stroke(it.path); }
    const ticks = new Batch(), cR = MM.rng(4421);
    for (const it of items) {
      const pts = it.pts, half = it.w * 0.5 + 1.1;
      for (let i = 0; i < pts.length - 1; i++) {
        const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
        for (let d = 2.5; d < len - 2.5; d += 3.2 + cR() * 1.4) {
          const bx = pts[i][0] + ux * d, by = pts[i][1] + uy * d;
          for (const s of [-1, 1]) {
            const shade = 0.5 + 0.35 * (s * nx * 0.707 + s * ny * 0.707), tl = (1.6 + cR() * 1.1) * (0.75 + 0.45 * shade);
            ticks.seg(bx + s * nx * half, by + s * ny * half, bx + s * nx * (half + tl), by + s * ny * (half + tl), 0.42 + 0.25 * shade, 0.34 + 0.36 * shade);
          }
        }
      }
    }
    g.lineCap = 'round'; ticks.flush(g, (a) => 'rgba(38,47,38,' + a.toFixed(2) + ')'); g.lineCap = 'butt';
    g.strokeStyle = 'rgba(34,43,34,0.95)';
    for (const it of items) { g.lineWidth = it.w + 2.2; g.stroke(it.path); }
    g.strokeStyle = PAPER;
    for (const it of items) { g.lineWidth = Math.max(1.8, it.w); g.stroke(it.path); }
    const inner = new Batch(), cR2 = MM.rng(7719);
    for (const it of items) {
      if (it.w < 6) continue;
      const pts = it.pts, w = it.w;
      for (let i = 0; i < pts.length - 1; i++) {
        const dx = pts[i + 1][0] - pts[i][0], dy = pts[i + 1][1] - pts[i][1], len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
        let nx = -uy, ny = ux;
        if (nx * -0.707 + ny * -0.707 < 0) { nx = -nx; ny = -ny; }
        const sh = clamp(nx * -0.707 + ny * -0.707, 0.15, 1), off = w * 0.5 - 0.7;
        inner.seg(pts[i][0] + nx * off, pts[i][1] + ny * off, pts[i + 1][0] + nx * off, pts[i + 1][1] + ny * off, 0.55 + 0.45 * sh, 0.36 + 0.4 * sh);
        (w >= 10 ? [w * 0.5 - 2.3, 0, -(w * 0.5 - 2.3)] : [w * 0.5 - 2.2]).forEach((lo, li) => {
          let d = 2 + cR2() * 8;
          while (d < len - 3) {
            const d1 = Math.min(len - 2, d + 10 + cR2() * 26);
            inner.seg(pts[i][0] + ux * d + nx * lo, pts[i][1] + uy * d + ny * lo, pts[i][0] + ux * d1 + nx * lo, pts[i][1] + uy * d1 + ny * lo, li === 0 ? 0.46 : 0.38, li === 0 ? 0.46 : 0.3);
            d = d1 + 4 + cR2() * 14;
          }
        });
      }
    }
    inner.flush(g);
    g.restore();
  }
  function drawMarsh(g, sc, mf, wf) {
    if (!mf) return;
    const G = mf.G, rng = MM.rng(sc.seed + 4129), noise = new MM.Perlin(sc.seed + 617), area = (sc.W * sc.H) / (680 * 390);
    const sM = (x, y) => sampleGrid(mf.MD, G.gw, G.gh, G.ox, G.oy, G.st, x, y);
    const sP = (x, y) => sampleGrid(mf.P, G.gw, G.gh, G.ox, G.oy, G.st, x, y);
    const sW = (x, y) => sampleGrid(wf.F, G.gw, G.gh, G.ox, G.oy, G.st, x, y);
    // marsh extent: the tries only land where there is marsh
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const c of sc.cells) if (c.t === 'marsh') { x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x); y1 = Math.max(y1, c.y); }
    const pad = 50 * sc.hk;
    x0 = Math.max(8, x0 - pad); y0 = Math.max(8, y0 - pad); x1 = Math.min(sc.W - 8, x1 + pad); y1 = Math.min(sc.H - 8, y1 + pad);
    const box = Math.max(0, (x1 - x0) * (y1 - y0)) / (664 * 374);
    const B = new Batch();
    const pools = traceContours(mf.P, G.gw, G.gh, G.ox, G.oy, G.st, 0.5, 6).map((l) => boxSmooth(l, 1));
    g.save();
    g.lineCap = 'round'; g.lineJoin = 'round';
    if (pools.length) {
      g.fillStyle = PAPER; g.beginPath();
      for (const l of pools) { l.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); }
      g.fill('evenodd');
      const pwf = { F: mf.P, G };
      [1.8, 3.9, 6.4].forEach((d, idx) => {
        for (const l of traceContours(mf.PD, G.gw, G.gh, G.ox, G.oy, G.st, d, 5)) {
          const pts = boxSmooth(l, 1), bw = 0.48 - idx * 0.08, ba = 0.58 - idx * 0.15;
          for (let i = 0; i < pts.length - 1; i += 2) {
            const j = Math.min(pts.length - 1, i + 2), mx = (pts[i][0] + pts[j][0]) / 2, my = (pts[i][1] + pts[j][1]) / 2;
            if (noise.noise(mx / 11, my / 11) > 0.62 - 0.25) continue;
            let w = bw, a = ba;
            if (idx === 0) { const t = smoothstep(-0.35, 0.85, bankShadow(mf.P, G, mx, my)); w = bw * (0.76 + (0.24 + 0.92 * 0.45) * t); a = clamp(ba * (0.72 + (0.28 + 0.35 * 0.45) * t), 0.12, 0.98); }
            const p = B.path(w, a); p.moveTo(pts[i][0], pts[i][1]); for (let u = i + 1; u <= j; u++) p.lineTo(pts[u][0], pts[u][1]);
          }
        }
      });
      for (const l of pools) for (let i = 0; i < l.length - 1; i += 2) {
        const j = Math.min(l.length - 1, i + 2), mx = (l[i][0] + l[j][0]) * 0.5, my = (l[i][1] + l[j][1]) * 0.5, sh = bankShadow(pwf.F, G, mx, my);
        if (sh < -0.25 && noise.noise(mx / 9, my / 9) > 0.05) continue;
        const t = smoothstep(-0.55, 0.8, sh), p = B.path(0.42 + 0.72 * t, 0.38 + 0.54 * t);
        p.moveTo(l[i][0], l[i][1]); for (let u = i + 1; u <= j; u++) p.lineTo(l[u][0], l[u][1]);
      }
    }
    if (box > 0) {
      const clN = new MM.Perlin(sc.seed + 8087), bundles = Math.round(1200 * box);
      for (let b = 0; b < bundles; b++) {
        const bx = x0 + rng() * (x1 - x0), by = y0 + rng() * (y1 - y0), md = sM(bx, by);
        if (md < 1.8 || sP(bx, by) > 0.14 || sW(bx, by) > 0.18) continue;
        const patch = clN.noise(bx / 34, by / 21) + 0.52 * clN.noise(bx / 15, by / 9.5);
        if (patch < -0.18) continue;
        const rows = 2 + Math.floor(rng() * (patch > 0.22 ? 4 : 3)), fade = smoothstep(1.8, 13, md);
        for (let r = 0; r < rows; r++) {
          const yy = by + (r - (rows - 1) * 0.5) * (2 + rng() * 1.1) + (rng() - 0.5) * 0.45, fleck = rng() < 0.28;
          const len = fleck ? 1.8 + rng() * 3 : 5.5 + rng() * (14 + 6 * Math.max(0, patch));
          const xa = bx - len * (0.35 + rng() * 0.35) + (rng() - 0.5) * 8, xb = xa + len, mid = (xa + xb) * 0.5;
          if (sM(xa, yy) < 1 || sM(xb, yy) < 1) continue;
          if (sP(xa, yy) > 0.16 || sP(mid, yy) > 0.16 || sP(xb, yy) > 0.16) continue;
          if (sW(xa, yy) > 0.18 || sW(mid, yy) > 0.18 || sW(xb, yy) > 0.18) continue;
          const bow = (rng() - 0.5) * 0.55, w = (fleck ? 0.54 : 0.4 + rng() * 0.42) * (0.7 + 0.3 * fade), a = (0.46 + 0.42 * rng()) * (0.54 + 0.46 * fade);
          const p = B.path(w, a); p.moveTo(xa, yy); p.quadraticCurveTo(mid, yy + bow, xb, yy + (rng() - 0.5) * 0.3);
        }
      }
      for (let i = 0, n = Math.round(240 * box); i < n; i++) {
        const fx = x0 + rng() * (x1 - x0), fy = y0 + rng() * (y1 - y0), md = sM(fx, fy);
        if (md < 1 || md > 14 || sW(fx, fy) > 0.18 || sP(fx, fy) > 0.15) continue;
        const h = 2 + rng() * 1.6, p = B.path(0.46, 0.45 + 0.3 * rng());
        p.moveTo(fx - 0.6, fy); p.lineTo(fx - 1.1, fy - h); p.moveTo(fx + 0.5, fy); p.lineTo(fx + 1, fy - h * 0.85); p.moveTo(fx - 2.4, fy + 0.35); p.lineTo(fx + 2.4, fy + 0.35);
      }
      const placed = [];
      for (let i = 0, n = Math.round(130 * box); i < n; i++) {
        const cx = x0 + 6 + rng() * (x1 - x0 - 12), cy = y0 + 6 + rng() * (y1 - y0 - 12), md = sM(cx, cy);
        if (md < 5.5 || sP(cx, cy) > 0.12 || sW(cx, cy) > 0.15) continue;
        if (placed.some((p) => Math.hypot(p[0] - cx, p[1] - cy) < 16)) continue;
        const nearPool = sP(cx - 8, cy) > 0.2 || sP(cx + 8, cy) > 0.2 || sP(cx, cy - 6) > 0.2 || sP(cx, cy + 6) > 0.2;
        if (!nearPool && rng() > 0.48) continue;
        placed.push([cx, cy]);
        const members = nearPool ? 2 + (rng() < 0.55 ? 1 : 0) : 1 + (rng() < 0.55 ? 1 : 0);
        for (let m = 0; m < members; m++) {
          const tx = cx + (m ? (rng() - 0.5) * 14 : 0), ty = cy + (m ? (rng() - 0.5) * 6 : 0);
          if (sM(tx, ty) < 4 || sP(tx, ty) > 0.14 || sW(tx, ty) > 0.15) continue;
          const h = 3.4 + rng() * 2.1, blades = 3 + (rng() < 0.5 ? 2 : 0), half = (blades - 1) * 0.5, p = B.path(0.56, 0.86);
          for (let b = -half; b <= half; b++) {
            const ang = -Math.PI / 2 + b * 0.27 + (rng() - 0.5) * 0.11, bl = h * (1 - Math.abs(b) * 0.16), bx = tx + b * 0.65;
            p.moveTo(bx, ty); p.lineTo(bx + Math.cos(ang) * bl, ty + Math.sin(ang) * bl);
          }
          p.moveTo(tx - h * 0.78, ty + 0.45); p.lineTo(tx + h * 0.78, ty + 0.45);
        }
      }
    }
    B.flush(g);
    g.restore();
    void area;
  }

  /* ---------- roads (Pass 04B) ---------- */
  function roadSpec(sc, rd) {
    const cls = rd.ref.cls || 'road', outer = sc.roadWidth * sc.MS * sc.f * (rd.ref.w ?? 1), r = V.road[cls] || V.road.road;
    return { cls, outer, edge: r.edge || 0, shadow: r.shadow || 0, halo: r.halo, core: outer - 2 * (r.edge || 0) };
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
  function drawParcels(g, sc) {
    for (const p of sc.parcels) {
      const rnd = MM.rng(p.seed + 11), noise = new MM.Perlin(p.seed + 5), th = p.thickness ?? 0.6, str = p.strength ?? 0.6, tex = p.texture || 'none';
      g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
      if ((tex === 'lines' || tex === 'cross') && str > 0) {
        g.layer('furrows');
        const B = new Batch(), sp = (((2.2 + th * 2.3) * PS) / 36) * 1.02, ang = p.angle ?? 0;
        const dirs = tex === 'cross' ? [[ang, sp, 1], [ang + 90, sp * 1.38, 0.68]] : [[ang, sp, 1]];
        for (const [a, spacing, fade] of dirs) {
          const { runs, toWorld } = scanRuns(p.pts, a, spacing, rnd, 2.8);
          for (const r of runs) {
            const insL = 1.6 + 2.8 * (0.5 + 0.5 * noise.noise(r.u0 / 16, r.v / 14)), insR = 1.6 + 2.8 * (0.5 + 0.5 * noise.noise(r.u1 / 16 + 7, r.v / 14));
            const a0 = r.u0 + insL, a1 = r.u1 - insR;
            if (a1 - a0 < 3) continue;
            let u = a0 + rnd() * 2.2;
            while (u < a1) {
              const e = Math.min(a1, u + V.furrow.dash[0] + rnd() * (V.furrow.dash[1] - V.furrow.dash[0])), mid = (u + e) * 0.5;
              if (noise.noise(mid / 28, r.v / 22) > -0.34 && rnd() < 0.88) {
                const ef = smoothstep(a0 - 1, a0 + 5, mid) * smoothstep(a1 + 1, a1 - 5, mid), breath = 0.72 + 0.52 * (0.5 + 0.5 * noise.noise(mid / 19, r.v / 11));
                const path2 = B.path(V.furrow.w * breath * (0.65 + 0.35 * ef), V.furrow.a * fade * (0.55 + 0.75 * str) * (0.55 + 0.45 * ef) * (0.72 + 0.28 * rnd()));
                for (let s = u; s <= e + 0.01; s += 2.2) { const q = toWorld(Math.min(s, e), r.v + 0.42 * noise.noise(s / 13, r.v / 6 + 3)); s === u ? path2.moveTo(q[0], q[1]) : path2.lineTo(q[0], q[1]); }
              }
              u = e + V.furrow.gap[0] + rnd() * (V.furrow.gap[1] - V.furrow.gap[0]);
            }
          }
        }
        B.flush(g);
      } else if (tex === 'orchard') {
        g.layer('orchard');
        drawOrchard(g, p, rnd);
      }
      g.layer('hedge');
      const ring = MM.densify([...p.pts, p.pts[0]], 1.6), nr = normals(ring), c = cumLen(ring), B = new Batch();
      if (tex === 'pale') {
        const dots = new Path2D();
        for (let s = 0, i = 0; i < ring.length; i++) {
          if (c[i] < s) continue;
          const o = V.tremor * noise.noise(c[i] / 13, 7), x = ring[i][0] + nr[i][0] * o, y = ring[i][1] + nr[i][1] * o;
          dots.moveTo(x + 0.42, y); dots.arc(x, y, 0.42, 0, 7);
          s = c[i] + 2.1 + rnd() * 1.4;
        }
        g.fillStyle = ink(0.5); g.fill(dots);
      } else {
        const wall = tex === 'orchard', bushNoise = new MM.Perlin(p.seed + 83);
        for (let i = 1; i < ring.length; i++) {
          if (!wall && noise.noise(c[i] / 10, 21) > 0.16) continue;
          const o0 = 0.62 * noise.noise(c[i - 1] / 13, 2) + 0.24 * noise.noise(c[i - 1] / 5, 9), o1 = 0.62 * noise.noise(c[i] / 13, 2) + 0.24 * noise.noise(c[i] / 5, 9);
          const press = 0.72 + 0.56 * (0.5 + 0.5 * noise.noise(c[i] / 14, 12));
          B.seg(ring[i - 1][0] + nr[i - 1][0] * o0, ring[i - 1][1] + nr[i - 1][1] * o0, ring[i][0] + nr[i][0] * o1, ring[i][1] + nr[i][1] * o1, V.hedge.w * (wall ? 1.15 : 0.92) * press, V.hedge.a * (wall ? 1.08 : 0.92) * (0.72 + 0.28 * press));
        }
        const dots = new Path2D();
        for (let s = 2 + rnd() * 5, i = 0; i < ring.length; i++) {
          if (c[i] < s) continue;
          if (bushNoise.noise(ring[i][0] / 22, ring[i][1] / 22) > (wall ? -0.05 : 0.08)) {
            const o = 0.62 * noise.noise(c[i] / 13, 2), bx = ring[i][0] + nr[i][0] * (o + (rnd() - 0.5) * 1.1), by = ring[i][1] + nr[i][1] * (o + (rnd() - 0.5) * 1.1);
            if (rnd() < 0.55) {
              const r = 0.9 + rnd() * 0.95, a0 = 2.5 + rnd() * 0.8, a1 = 6.1 + rnd() * 0.6, q = B.path(0.48, 0.62 + 0.2 * rnd());
              q.moveTo(bx + r * Math.cos(a0), by + r * Math.sin(a0)); q.arc(bx, by, r, a0, a1);
            } else { const r = 0.45 + rnd() * 0.35; dots.moveTo(bx + r, by); dots.arc(bx, by, r, 0, 7); }
          }
          s = c[i] + 3.2 + rnd() * 5.2;
        }
        B.flush(g);
        g.fillStyle = ink(0.64); g.fill(dots);
      }
      g.restore();
    }
  }
  function drawOrchard(g, p, rnd) {
    const th = p.thickness ?? 0.6, sp = 7.2 + th * 1.6, row = sp * 1.04, { runs, toWorld } = scanRuns(p.pts, p.angle ?? 0, row, () => 0.5, 0), trees = [];
    for (const r of runs) for (let u = Math.ceil((r.u0 + 2.5) / sp) * sp; u < r.u1 - 2.5; u += sp) {
      const [x, y] = toWorld(u + (rnd() - 0.5) * 2.2, r.v + (rnd() - 0.5) * 2.2);
      if (polyEdgeDist(p.pts, x, y) < 4 || rnd() < 0.13) continue;
      trees.push([x, y]);
    }
    const A = V.orchardA * clamp(0.55 + (p.strength ?? 0.6) * 0.75, 0.4, 1.1);
    g.lineCap = 'round';
    for (const [x, y] of trees.sort((a, b) => a[1] - b[1])) {
      const k = 0.74 + 0.54 * rnd() * (0.8 + th * 0.35), R = 1.65 * k, n = 4 + Math.floor(rnd() * 3), ph = rnd() * 6.3, sx = 0.85 + 0.3 * rnd(), sy = 0.8 + 0.28 * rnd();
      const B = new Batch();
      B.seg(x + 0.2 * R, y + 1.45 * R, x + (1.7 + rnd() * 1.2) * R, y + 1.52 * R, 0.36, A * 0.55);
      B.seg(x, y + 1.45 * R, x + (rnd() - 0.5) * 0.3, y + 0.3 * R, 0.45, A * 0.85);
      B.flush(g);
      const pts = [];
      for (let i = 0; i < n; i++) { const a = ph + (i * 2 * Math.PI) / n, d = R * (0.58 + 0.34 * rnd()); pts.push([x + d * Math.cos(a) * sx, y - 0.35 * R + d * Math.sin(a) * sy]); }
      g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
      for (let i = 0; i < n; i++) { const a = ph + ((i + 0.5) * 2 * Math.PI) / n, d = R * (1.32 + 0.36 * rnd()); g.quadraticCurveTo(x + d * Math.cos(a) * sx, y - 0.35 * R + d * Math.sin(a) * sy, pts[(i + 1) % n][0], pts[(i + 1) % n][1]); }
      g.fillStyle = PAPER; g.fill();
      g.strokeStyle = ink(A * 0.92); g.lineWidth = 0.48; g.stroke();
      for (let j = 0; j < 3; j++) {
        const a = -0.2 + j * 0.65 + (rnd() - 0.5) * 0.35, d = R * (0.65 + 0.35 * rnd()), fx = x + d * Math.cos(a) * sx, fy = y - 0.35 * R + d * Math.sin(a) * sy;
        B.seg(fx, fy, fx - 0.55 * R, fy - 0.45 * R * rnd(), 0.44, A * 0.86);
      }
      B.flush(g);
    }
  }

  /* ---------- fortifications: scarp, ditch, counterscarp, radiating glacis ---------- */
  function fortify(g, polys, o, wet, seed) {
    const rnd = MM.rng(seed), noise = new MM.Perlin(seed + 3), all = polys.flat(), pad = Math.ceil(o.ditch + o.glacis + 8);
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
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
    g.fillStyle = PAPER;
    for (const P of polys) { path(g, P, true); g.fill(); }
    g.layer('glacis');
    const occ = new Map(), key = (px, py) => Math.round(px) + ',' + Math.round(py);
    const busy = (px, py) => {
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const l = occ.get(Math.round(px) + i + ',' + (Math.round(py) + j));
        if (l) for (const q of l) if (Math.hypot(q[0] - px, q[1] - py) < o.minGap) return true;
      }
      return false;
    };
    const outer = (l) => { let cx = 0, cy = 0; for (const q of l) { cx += q[0]; cy += q[1]; } return dist(cx / l.length, cy / l.length) < o.ditch * 0.5; };
    const seeds = traceContours(DO, G.gw, G.gh, x0, y0, 1, o.ditch + 0.75, 6).filter(outer).map((l) => boxSmooth(l, 2));
    const sp = V.glacis.sp * (o.spMul ?? 1), B = new Batch();
    for (const line of seeds) {
      let rest = rnd() * sp;
      for (let i = 1; i < line.length; i++) {
        const ax = line[i - 1][0], ay = line[i - 1][1], dx = line[i][0] - ax, dy = line[i][1] - ay, L = Math.hypot(dx, dy);
        while (rest < L) {
          const sx = ax + (dx * rest) / L, sy = ay + (dy * rest) / L;
          rest += sp * (1 + (rnd() - 0.5) * V.glacis.rand * 0.6);
          let [gx, gy] = grad(sx, sy);
          const shade = ((gx + gy) / (Math.hypot(gx, gy) || 1)) * SQ, wave = 1 + 0.16 * noise.noise(sx / 18, sy / 18);
          const len = o.glacis * wave * (1 + o.shadeLen * 1.55 * shade) * (1 - V.glacis.rand / 2 + V.glacis.rand * rnd());
          const pts = [[sx, sy]];
          let px = sx, py = sy;
          for (let s = 0; s < len; s += 0.75) {
            [gx, gy] = grad(px, py);
            const m = Math.hypot(gx, gy);
            if (m < 0.45) break;
            px += (gx / m) * 0.75; py += (gy / m) * 0.75;
            if (dist(px, py) > o.ditch + 0.75 + len || wet(px, py) || busy(px, py)) break;
            pts.push([px, py]);
          }
          if (pts.length < 3) continue;
          for (const q of pts) { const k = key(q[0], q[1]); (occ.get(k) || occ.set(k, []).get(k)).push(q); }
          const w0 = V.glacis.w * (o.wMul ?? 1) * (1 + 0.55 * shade) * (0.85 + 0.3 * rnd()), a0 = V.glacis.a * (0.82 + 0.24 * shade);
          for (let j = 1; j < pts.length; j++) {
            const t = j / pts.length;
            if (t > 0.62 && rnd() < (t - 0.58) * 1.15) continue;
            const jx = V.glacis.jit * noise.noise(pts[j][0] / 4, pts[j][1] / 4), jy = V.glacis.jit * noise.noise(pts[j][0] / 4 + 9, pts[j][1] / 4 - 5);
            B.seg(pts[j - 1][0], pts[j - 1][1], pts[j][0] + jx, pts[j][1] + jy, Math.max(0.15, w0 * Math.pow(1 - t, 1.1) + 0.06), clamp(a0 * (1 - 0.82 * Math.pow(t, 1.35)), 0.06, 1));
          }
        }
        rest -= L;
      }
    }
    B.flush(g);
    g.layer('scarp');
    if (o.counterscarp) {
      for (const l of traceContours(DO, G.gw, G.gh, x0, y0, 1, o.ditch, 6).filter(outer)) {
        const sm = boxSmooth(l, 1);
        for (let i = 1; i < sm.length; i++) {
          if (noise.noise(sm[i][0] / 12, sm[i][1] / 12) > 0.48) continue;
          const press = 0.78 + 0.42 * (0.5 + 0.5 * noise.noise(sm[i][0] / 15, sm[i][1] / 15));
          B.seg(sm[i - 1][0], sm[i - 1][1], sm[i][0], sm[i][1], o.counterscarp * press, 0.68 * press);
        }
      }
      B.flush(g);
    }
    const solid = new Batch();
    for (const P of polys) {
      const sgn = polyArea(P) > 0 ? 1 : -1;
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const nx = ((b[1] - a[1]) / L) * sgn, ny = (-(b[0] - a[0]) / L) * sgn, shade = (nx + ny) * SQ;
        const baseW = o.scarp * (1 + 0.52 * Math.max(0, shade) - 0.16 * Math.max(0, -shade)), steps = Math.max(2, Math.ceil(L / 2.2));
        for (let k = 0; k < steps; k++) {
          const t0 = k / steps, t1 = (k + 1) / steps, ax0 = a[0] + (b[0] - a[0]) * t0, ay0 = a[1] + (b[1] - a[1]) * t0, ax1 = a[0] + (b[0] - a[0]) * t1, ay1 = a[1] + (b[1] - a[1]) * t1;
          const o0 = 0.16 * noise.noise(ax0 / 8, ay0 / 8), o1 = 0.16 * noise.noise(ax1 / 8, ay1 / 8), press = 0.85 + 0.3 * (0.5 + 0.5 * noise.noise(ax0 / 12, ay0 / 12));
          solid.seg(ax0 + nx * o0, ay0 + ny * o0, ax1 + nx * o1, ay1 + ny * o1, baseW * press, 1);
        }
      }
    }
    solid.flush(g, () => V.solid);
    g.restore();
  }
  function parade(g, P, o, seed) {
    const rnd = MM.rng(seed);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    x0 = Math.floor(x0 - 3); y0 = Math.floor(y0 - 3);
    const G = { st: 1, ox: x0, oy: y0, gw: Math.ceil(x1 - x0 + 6), gh: Math.ceil(y1 - y0 + 6) };
    const M = raster(G, (x) => { path(x, P, true); x.fill(); }), DI = insideEDT(M, G.gw, G.gh, 0.5), inside = at(G, DI);
    g.layer('parade');
    g.save(); g.lineJoin = 'round';
    for (const inset of o.insets) {
      g.strokeStyle = ink(inset[1]); g.lineWidth = inset[2];
      for (const l of traceContours(DI, G.gw, G.gh, x0, y0, 1, inset[0], 6)) { path(g, l); g.stroke(); }
    }
    const pN = new MM.Perlin(seed + 41);
    if (o.ground === 'stipple' || o.ground === 'pale') {
      const n = G.gw * G.gh * (o.ground === 'pale' ? 0.04 : 0.065), dots = new Map();
      for (let i = 0; i < n; i++) {
        const px = x0 + rnd() * G.gw, py = y0 + rnd() * G.gh;
        if (inside(px, py) < o.clear || pN.noise(px / 14, py / 14) < -0.22) continue;
        const a = Math.round((o.ground === 'pale' ? 0.38 : 0.5) * (0.65 + 0.5 * rnd()) * 20), r = 0.3 + 0.18 * rnd();
        let p = dots.get(a); if (!p) dots.set(a, (p = new Path2D()));
        p.moveTo(px + r, py); p.arc(px, py, r, 0, 7);
      }
      for (const [a, p] of dots) { g.fillStyle = ink(a / 20); g.fill(p); }
    } else if (o.ground === 'grey' || o.ground === 'rose') {
      const { runs, toWorld } = scanRuns(P, o.ground === 'grey' ? -45 : 0, o.ground === 'grey' ? 2.15 : 2.3, rnd, 0), B = new Batch();
      for (const r of runs) {
        let u = r.u0 + rnd() * 2;
        while (u < r.u1) {
          const e = Math.min(r.u1, u + 5 + rnd() * 14), p = B.path(0.34 + 0.12 * rnd(), (o.ground === 'grey' ? 0.28 : 0.22) * (0.72 + 0.45 * rnd()));
          let open = false;
          for (let s = u; s <= e; s += 1.2) {
            const [px, py] = toWorld(s, r.v + 0.25 * pN.noise(s / 11, r.v / 9));
            if (inside(px, py) > o.clear) { open ? p.lineTo(px, py) : p.moveTo(px, py); open = true; } else open = false;
          }
          u = e + 1.2 + rnd() * 3;
        }
      }
      B.flush(g);
    }
    g.restore();
  }
  function drawWorks(g, sc, wet) {
    g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
    for (const wk of sc.dense.works) {
      const id = MM.hashStr(wk.ref.id || 'w'), rnd = MM.rng(id), noise = new MM.Perlin(id + 9);
      const pts = MM.densify(wk.pts, 1.2), n = normals(pts), c = cumLen(pts), side = wk.ref.flip ? -1 : 1, tot = c[c.length - 1];
      const off = (i, d) => [pts[i][0] + n[i][0] * side * d, pts[i][1] + n[i][1] * side * d];
      g.layer('worksDitch');
      const B = new Batch();
      let rest = 0.6;
      for (let i = 1; i < pts.length; i++) {
        const L = c[i] - c[i - 1];
        while (rest < L) {
          const t = rest / L, s = c[i - 1] + rest, nx = n[i][0] * side, ny = n[i][1] * side, shade = (nx + ny) * SQ;
          const endFade = smoothstep(0, 5, s) * smoothstep(0, 5, tot - s);
          const len = V.works.len * (0.58 + 0.54 * rnd()) * (1 + 0.36 * shade) * (0.92 + 0.16 * rnd()) * (0.45 + 0.55 * endFade);
          const bx = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t + nx * 1.25, by = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t + ny * 1.25;
          const w0 = V.works.w * (1 + 0.44 * shade) * (0.85 + 0.3 * rnd()), ja = (rnd() - 0.5) * 0.22;
          const dnx = nx * Math.cos(ja) - ny * Math.sin(ja), dny = nx * Math.sin(ja) + ny * Math.cos(ja);
          for (let j = 0; j < 3; j++) {
            const f0 = j / 3, f1 = (j + 1) / 3;
            if (wet(bx + dnx * len * f1, by + dny * len * f1)) break;
            if (j === 2 && rnd() < 0.22) break;
            B.seg(bx + dnx * len * f0, by + dny * len * f0, bx + dnx * len * f1, by + dny * len * f1, Math.max(0.16, w0 * (1 - f0 * 0.72)), V.works.a * (1 - 0.58 * f0 * f0));
          }
          rest += V.works.sp * (1 + (rnd() - 0.5) * V.glacis.rand);
        }
        rest -= L;
      }
      g.lineCap = 'butt'; B.flush(g); g.lineCap = 'round';
      g.layer('worksCrest');
      const crest = new Batch();
      for (let i = 1; i < pts.length; i++) {
        const shade = (n[i][0] * side + n[i][1] * side) * SQ, press = 0.86 + 0.28 * (0.5 + 0.5 * noise.noise(c[i] / 14, 1));
        const a = off(i - 1, V.tremor * 0.5 * noise.noise(c[i - 1] / 9, 4)), b = off(i, V.tremor * 0.5 * noise.noise(c[i] / 9, 4));
        crest.seg(a[0], a[1], b[0], b[1], V.crest * press * (1 + 0.22 * shade), 1);
      }
      crest.flush(g, () => V.solid);
      for (let i = 1; i < pts.length; i++) {
        if (noise.noise(c[i] / 11, 23) > 0.32) continue;
        const a = off(i - 1, -1.9 + 0.25 * noise.noise(c[i - 1] / 9, 12)), b = off(i, -1.9 + 0.25 * noise.noise(c[i] / 9, 12));
        crest.seg(a[0], a[1], b[0], b[1], 0.4, 0.55);
      }
      crest.flush(g);
    }
    g.restore();
  }

  /* ---------- roads in layered passes ---------- */
  function drawRoads(g, sc, waterMask, G) {
    const L = g.offscreen('roads');
    L.lineCap = 'round'; L.lineJoin = 'round';
    const items = sc.dense.roads.map((rd, i) => ({ rd, sp: roadSpec(sc, rd), pts: handRoad(rd, 61 + i * 17, V.tremor * 0.7), seed: 811 + i * 37 }));
    const order = { track: 0, road: 1, main: 2 };
    items.sort((a, b) => (order[a.sp.cls] ?? 1) - (order[b.sp.cls] ?? 1));
    const stroke = (pts, w) => { L.lineWidth = w; path(L, pts); L.stroke(); };
    L.strokeStyle = PAPER;
    for (const it of items) stroke(it.pts, it.sp.outer + 2 * it.sp.halo);
    for (const it of items) {
      if (it.sp.cls !== 'track') continue;
      const rnd = MM.rng(it.seed), pts = MM.densify(it.pts, 1.2), c = cumLen(pts), n = normals(pts), T = V.road.track;
      const run = (offset, dashFn, wMul) => {
        let draw = true, next = dashFn(true);
        L.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const q = [pts[i][0] + n[i][0] * offset, pts[i][1] + n[i][1] * offset];
          if (c[i] >= next) { draw = !draw; next = c[i] + dashFn(draw); if (draw) L.moveTo(q[0], q[1]); else L.lineTo(q[0], q[1]); continue; }
          if (draw && i) L.lineTo(q[0], q[1]); else L.moveTo(q[0], q[1]);
        }
        L.lineWidth = T.w * wMul; L.strokeStyle = ink(T.a); L.stroke();
      };
      const half = it.sp.outer / 2 + 0.05;
      run(half, (d) => (d ? 12 + rnd() * 24 : 0.7 + rnd() * 1.1), 0.96);
      run(-half, (d) => (d ? 2.1 + rnd() * 2.4 : 1.1 + rnd() * 1.5), 0.88);
    }
    const ribbons = items.filter((it) => it.sp.cls !== 'track');
    const casing = (it, dx, dy) => {
      const noise = new MM.Perlin(it.seed + 5), c = cumLen(it.pts), B = new Batch();
      for (let i = 1; i < it.pts.length; i++) {
        const breath = 1 + 0.28 * noise.noise(c[i] / 18, 3), wMod = 1 + 0.07 * noise.noise(c[i] / 52, 11);
        B.seg(it.pts[i - 1][0] + dx, it.pts[i - 1][1] + dy, it.pts[i][0] + dx, it.pts[i][1] + dy, it.sp.core * wMod + 2 * it.sp.edge * breath, 1);
      }
      B.flush(L, () => V.solid);
    };
    for (const it of ribbons) if (it.sp.shadow) casing(it, it.sp.shadow * SQ, it.sp.shadow * SQ);
    for (const it of ribbons) casing(it, 0, 0);
    for (const it of ribbons) {
      const noise = new MM.Perlin(it.seed + 5), c = cumLen(it.pts), B = new Batch();
      for (let i = 1; i < it.pts.length; i++) B.seg(it.pts[i - 1][0], it.pts[i - 1][1], it.pts[i][0], it.pts[i][1], it.sp.core * (1 + 0.07 * noise.noise(c[i] / 52, 11)), 1);
      B.flush(L, () => PAPER);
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
  function drawCrossings(g, sc, wetStrict, decks) {
    g.save(); g.lineCap = 'butt'; g.lineJoin = 'miter';
    for (const b of sc.bridges) {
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
      const T = Math.max(sp.outer, 3) + 0.8, Ld = span + 4.2, pw = V.parapet * (sp.cls === 'main' ? 1.08 : sp.cls === 'track' ? 0.82 : 1);
      g.save(); g.translate(cx, cy); g.rotate(b.ang);
      const shadeP = (-Math.sin(b.ang) + Math.cos(b.ang)) * SQ, pwS = (side) => pw * (1 + 0.45 * Math.max(0, side * shadeP) - 0.1 * Math.max(0, -side * shadeP));
      if (b.kind === 'ford') {
        const F = span + 4.4, Tf = Math.max(T, 4.4) + 1.6;
        for (const side of [-1, 1]) {
          const y = (side * Tf) / 2;
          g.strokeStyle = PAPER; g.lineWidth = 2.1; g.beginPath(); g.moveTo(-F / 2, y); g.lineTo(F / 2, y); g.stroke();
          g.strokeStyle = ink(0.97); g.lineWidth = 1.08 * (1 + 0.3 * Math.max(0, side * shadeP));
          g.beginPath();
          for (let x = -F / 2 + 0.3; x < F / 2; x += 2.3) { g.moveTo(x, y); g.lineTo(Math.min(F / 2, x + 1.15), y); }
          g.stroke();
        }
        g.fillStyle = ink(0.8); g.beginPath();
        for (let x = -F / 2 + 1.5; x < F / 2 - 1; x += 2.9) { g.moveTo(x + 0.5, 0); g.arc(x, 0, 0.5, 0, 7); }
        g.fill();
      } else if (b.kind === 'railroad') {
        const Tr = Math.max(T, 4.6), rect = [-Ld / 2 - 0.6, -Tr / 2 - 0.9, Ld + 1.2, Tr + 1.8];
        g.fillStyle = PAPER; g.fillRect(...rect);
        decks.push({ x: cx, y: cy, ang: b.ang, rect });
        g.strokeStyle = ink(0.78); g.lineWidth = 0.42; g.beginPath();
        for (let x = -Ld / 2 + 0.9; x < Ld / 2 - 0.4; x += 1.5) { g.moveTo(x, -Tr / 2 + 0.75); g.lineTo(x, Tr / 2 - 0.75); }
        g.stroke();
        g.strokeStyle = V.solid; g.lineWidth = 0.55;
        for (const y of [-1, 1]) { g.beginPath(); g.moveTo(-Ld / 2, y); g.lineTo(Ld / 2, y); g.stroke(); }
        for (const side of [-1, 1]) { g.lineWidth = pwS(side) * 0.8; g.beginPath(); g.moveTo(-Ld / 2, (side * Tr) / 2); g.lineTo(Ld / 2, (side * Tr) / 2); g.stroke(); }
        g.fillStyle = V.solid;
        for (const e of [-1, 1]) g.fillRect(e > 0 ? Ld / 2 - 0.4 : -Ld / 2 - 1.4, -Tr / 2 - 1.5, 1.8, Tr + 3);
        const np = Math.floor(span / 11);
        for (let i = 1; i <= np; i++) { const x = -Ld / 2 + (i * Ld) / (np + 1); g.fillRect(x - 0.55, -Tr / 2 - 1.1, 1.1, 1.1); g.fillRect(x - 0.55, Tr / 2, 1.1, 1.1); }
      } else {
        const rect = [-Ld / 2 - 0.4, -T / 2 - 0.7, Ld + 0.8, T + 1.4];
        g.fillStyle = PAPER; g.fillRect(...rect);
        decks.push({ x: cx, y: cy, ang: b.ang, rect });
        const wing = 3.3 + T * 0.18;
        for (const side of [-1, 1]) {
          g.strokeStyle = V.solid; g.lineWidth = pwS(side);
          g.beginPath();
          g.moveTo(-Ld / 2 - wing, side * (T / 2 + wing * 0.8)); g.lineTo(-Ld / 2, (side * T) / 2); g.lineTo(Ld / 2, (side * T) / 2); g.lineTo(Ld / 2 + wing, side * (T / 2 + wing * 0.8));
          g.stroke();
        }
        const np = Math.floor(span / 12);
        g.fillStyle = V.solid;
        for (let i = 1; i <= np; i++) {
          const x = -Ld / 2 + (i * Ld) / (np + 1);
          for (const side of [-1, 1]) { g.beginPath(); g.moveTo(x - 1, (side * T) / 2); g.lineTo(x, side * (T / 2 + 1.7)); g.lineTo(x + 1, (side * T) / 2); g.closePath(); g.fill(); }
        }
      }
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
        plots.push({ P: [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => [b.x + u * c - v * sn, b.y + u * sn + v * c]) });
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
  function drawYards(g, sc, plots, footprints, erase) {
    if (!plots.length) return;
    const rnd = MM.rng(sc.seed + 77), noise = new MM.Perlin(sc.seed + 78);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of plots) for (const [px, py] of p.P) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); }
    // a plate-px mask for sampling, covering the yards only
    const G = { st: 1, ox: Math.floor(x0 - 4), oy: Math.floor(y0 - 4), gw: Math.ceil(x1 - x0 + 9), gh: Math.ceil(y1 - y0 + 9) };
    const mc = makeCanvas(G.gw, G.gh), m = mc.getContext('2d', { willReadFrequently: true });
    m.translate(-G.ox, -G.oy); m.fillStyle = '#fff'; m.strokeStyle = '#fff';
    for (const p of plots) { path(m, p.P, true); m.fill(); }
    m.globalCompositeOperation = 'destination-out'; m.fillStyle = m.strokeStyle = '#000'; erase(m);
    const md = m.getImageData(0, 0, G.gw, G.gh).data;
    mc.width = mc.height = 0;
    const inside = (x, y) => { const i = Math.floor(x - G.ox), j = Math.floor(y - G.oy); return i >= 0 && j >= 0 && i < G.gw && j < G.gh && md[(j * G.gw + i) * 4 + 3] > 150; };
    const inHouse = (px, py) => footprints.some((P) => inPoly(P, px, py) || polyEdgeDist(P, px, py) < 0.9);
    // paper in the yards (knocks out furrows and stray hachure tips), at full resolution
    const Pp = g.offscreen('yards');
    Pp.fillStyle = PAPER;
    for (const p of plots) { path(Pp, p.P, true); Pp.fill(); }
    Pp.globalCompositeOperation = 'destination-out'; Pp.fillStyle = Pp.strokeStyle = '#000'; Pp.lineCap = Pp.lineJoin = 'round'; erase(Pp);
    g.composite(Pp); Pp.free();
    // the crisp union outline: every plot stroked at double width, every interior and the corridors erased
    const O = g.offscreen('yards');
    O.lineJoin = 'miter'; O.lineCap = 'round';
    const B = new Batch();
    for (const p of plots) {
      const ring = MM.densify([...p.P, p.P[0]], 1.4), nr = normals(ring), c = cumLen(ring);
      for (let i = 1; i < ring.length; i++) {
        if (noise.noise(ring[i][0] / 8.5, ring[i][1] / 8.5) > 0.16) continue;
        const d0 = 0.28 * noise.noise(c[i - 1] / 9, 40), d1 = 0.28 * noise.noise(c[i] / 9, 40), press = 0.72 + 0.5 * (0.5 + 0.5 * noise.noise(c[i] / 12, 7));
        B.seg(ring[i - 1][0] + nr[i - 1][0] * d0, ring[i - 1][1] + nr[i - 1][1] * d0, ring[i][0] + nr[i][0] * d1, ring[i][1] + nr[i][1] * d1, 2 * V.hedge.w * 0.92 * press, V.hedge.a * 0.92 * (0.74 + 0.26 * press));
      }
    }
    B.flush(O);
    O.globalCompositeOperation = 'destination-out'; O.fillStyle = O.strokeStyle = '#000'; O.lineCap = O.lineJoin = 'round';
    for (const p of plots) { path(O, p.P, true); O.fill(); }
    erase(O);
    g.composite(O); O.free();
    // garden stipple and the odd miniature bush inside; shrub flecks on the outer hedges
    g.save(); g.lineCap = 'round';
    const dots = new Path2D(), arcs = new Batch(), bushes = new Path2D();
    const n = (x1 - x0) * (y1 - y0) * V.stipple;
    for (let i = 0; i < n; i++) {
      const px = x0 + rnd() * (x1 - x0), py = y0 + rnd() * (y1 - y0);
      if (!inside(px, py) || inHouse(px, py) || noise.noise(px / 9, py / 9) < -0.18) continue;
      if (!inside(px + 1.3, py) || !inside(px - 1.3, py) || !inside(px, py + 1.3) || !inside(px, py - 1.3)) continue;
      if (rnd() < 0.08 && !footprints.some((P) => polyEdgeDist(P, px, py) < 2.2)) {
        const r = 1.05 + rnd() * 0.75, a0 = 2.5 + rnd() * 0.7, a1 = 6.2 + rnd() * 0.5;
        bushes.moveTo(px + r, py); bushes.arc(px, py, r, 0, 7);
        const p = arcs.path(0.45, 0.72); p.moveTo(px + r * Math.cos(a0), py + r * Math.sin(a0)); p.arc(px, py, r, a0, a1);
        arcs.seg(px + 0.35, py + r + 0.15, px + r + 1, py + r + 0.25, 0.45, 0.72);
      } else { const r = 0.28 + 0.14 * rnd(); dots.moveTo(px + r, py); dots.arc(px, py, r, 0, 7); }
    }
    for (const p of plots) {
      const ring = MM.densify([...p.P, p.P[0]], 2.6);
      for (const [px, py] of ring) {
        if (rnd() > 0.16 || inHouse(px, py) || noise.noise(px / 8.5, py / 8.5) > 0.16) continue;
        const r = 0.75 + rnd() * 0.65, a0 = 2.4 + rnd(), a1 = 6 + rnd() * 0.5, q = arcs.path(0.44, 0.62);
        q.moveTo(px + r * Math.cos(a0), py + r * Math.sin(a0)); q.arc(px, py, r, a0, a1);
      }
    }
    g.fillStyle = ink(0.54); g.fill(dots);
    g.fillStyle = PAPER; g.fill(bushes);
    arcs.flush(g);
    g.restore();
  }
  function roofPath(g, x, y, w, h, rnd) {
    const d = Math.min(w, h) * 0.08;
    g.moveTo(x + rnd() * d, y + rnd() * d); g.lineTo(x + w - rnd() * d, y + rnd() * d); g.lineTo(x + w - rnd() * d, y + h - rnd() * d); g.lineTo(x + rnd() * d, y + h - rnd() * d); g.closePath();
  }
  // a building: SE cast shadow, then solid ink or (larger town blocks) hatching; tinted lifts the solid fill for
  // the carmine wash (the plate keeps a 0.65 px dark edge) and keeps 55% of the hatching. Returns the roof record.
  function drawBuilding(g, rects, m, rnd, big, tinted) {
    const jitter = Math.floor(rnd() * 1e9);
    const shapes = (dx, dy) => {
      const r = MM.rng(jitter);
      g.save(); g.transform(m[0], m[1], m[2], m[3], m[4] + dx, m[5] + dy); g.beginPath();
      for (const q of rects) roofPath(g, q[0], q[1], q[2], q[3], r);
      g.restore();
    };
    g.save();
    g.fillStyle = ink(0.36); shapes(0.75, 0.75); g.fill();
    g.restore();
    const hatch = V.hatchBlocks && big;
    if (hatch) {
      g.save();
      g.fillStyle = PAPER; shapes(0, 0); g.fill();
      shapes(0, 0); g.clip();
      g.strokeStyle = ink(0.95 * (tinted ? 0.55 : 1)); g.lineWidth = 0.5;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const r of rects) { x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[0] + r[2]); y1 = Math.max(y1, r[1] + r[3]); }
      g.save(); g.transform(...m); g.beginPath();
      for (let k = x0 - (y1 - y0); k < x1; k += 1.15) { g.moveTo(k, y1); g.lineTo(k + (y1 - y0), y0); }
      g.restore(); g.stroke();
      g.restore();
      g.save(); g.strokeStyle = V.solid; g.lineWidth = 0.75; shapes(0, 0); g.stroke(); g.restore();
    } else if (tinted) {
      g.save(); g.fillStyle = PAPER; shapes(0, 0); g.fill(); shapes(0, 0); g.clip(); g.strokeStyle = V.solid; g.lineWidth = 1.3; g.stroke(); g.restore();
    } else {
      g.save(); g.fillStyle = V.solid; shapes(0, 0); g.fill(); g.restore();
    }
    return { rects, jitter, m, solid: !hatch };
  }

  /* ---------- the whole engraved plate ---------- */
  /* g: plateCtx with the plate transform set (plate px -> output px). o: { relief, woods, water, tinted }.
     Returns what the finish needs (fields, roofs, decks, road items). */
  function engrave(g, sc, o = {}) {
    const wf = o.wf || waterFields(sc), mf = o.mf !== undefined ? o.mf : marshFields(sc, wf), G = wf.G;
    const water = at(G, wf.F);
    const footprints = [];
    for (const { tw } of sc.tws) for (const b of tw.buildings) for (const r of buildingRects(b)) footprints.push(boxPts(r));
    for (const { gm } of sc.gms) for (const r of gm.rects) footprints.push(houseWorld(gm, r));
    const plots = yardPlots(sc);
    const narrow = [];
    for (const rv of wf.denseRivers) for (let i = 0; i < rv.pts.length - 1; i++) { const w = (rv.widths[i] + rv.widths[i + 1]) / 2; if (w < 4.7 && w > 0) narrow.push([rv.pts[i], rv.pts[i + 1], w]); }
    const wetLines = raster(G, (x) => {
      for (const [a, b, w] of narrow) { x.lineWidth = Math.max(1.6, w + 0.6); x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); }
      for (const rv of wf.denseCanals) { x.lineWidth = rv.full + 2.6; path(x, rv.pts); x.stroke(); }
    });
    const wetL = at(G, wetLines), wetStrict = (x, y) => water(x, y) > 0.5 || wetL(x, y) > 0.5;
    let waterMask = null;
    if (wf.any || narrow.length || wf.denseCanals.length) {
      waterMask = makeCanvas(G.gw, G.gh);
      const x = waterMask.getContext('2d'), img = x.createImageData(G.gw, G.gh);
      for (let i = 0; i < wf.F.length; i++) img.data[i * 4 + 3] = 255 * Math.max(smoothstep(0.42, 0.6, wf.F[i]), wetLines[i]);
      x.putImageData(img, 0, 0);
    }
    const fortPolys = sc.forts.map(({ f, fg }) => ({ polys: [fg.main, ...fg.outworks], f, fg }));
    const townWorks = sc.tws.filter(({ tw }) => tw.poly && tw.walls !== 'none');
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

    // 1. relief, cleared from water, marsh, roads and the man-made footprint
    g.layer('relief');
    drawRelief(g, sc, o.RF, (x, y) => Math.max(water(x, y), wetL(x, y), marsh(x, y) * 0.85, clr(x, y)), o.relief ?? 1);
    // 2. field parcels
    drawParcels(g, sc);
    // 3. marsh and water
    g.layer('water');
    drawMarsh(g, sc, mf, wf);
    drawWaterBodies(g, sc, wf, o.water ?? 1);
    drawBrooks(g, wf);
    drawCanals(g, wf);
    // 4. woods, kept out of water, roads, works, parcels and villages
    g.layer('woods');
    drawWoods(g, sc, sc.cells.filter((c) => c.t === 'forest'), (x, y) => water(x, y) > 0.14 || wetL(x, y) > 0.2 || marsh(x, y) > 0.35 || clr(x, y) > 0.12 || tb(x, y) > 0.1, o.woods ?? 1);
    // 5. fortifications and fieldworks
    const wetAny = (x, y) => water(x, y) > 0.3 || wetL(x, y) > 0.3;
    for (const { polys, f, fg } of fortPolys) {
      g.layer('glacis');
      fortify(g, polys, { ditch: FORT.ditch, glacis: FORT.glacis, wMul: 1, shadeLen: 0.2, minGap: 1.05, counterscarp: 0.58, scarp: V.scarp, smooth: 2.2 }, wetAny, MM.hashStr(f.id || 'f') + 7);
      parade(g, fg.main, { insets: [[2.4, 0.72, 0.5], [3.9, 0.4, 0.36]], ground: 'stipple', clear: 5.2 }, MM.hashStr(f.id || 'f') + 9);
      for (const P of fg.outworks) parade(g, P, { insets: [[1.8, 0.55, 0.4]], ground: 'none', clear: 9 }, 3);
    }
    for (const { town, tw } of townWorks) {
      const bastion = tw.walls === 'bastion', stone = town.rampart === 'stone', base = bastion ? BASTION : CURTAIN;
      g.layer('glacis');
      fortify(g, [tw.poly], { ditch: base.ditch, glacis: base.glacis * (stone ? 0.8 : 1), wMul: bastion ? 0.88 : 0.8, shadeLen: 0.22, minGap: 1, counterscarp: bastion ? 0.5 : 0, scarp: V.scarp * (bastion ? 0.95 : 0.85), spMul: 0.9, smooth: 3.2 }, wetAny, (town.seed >>> 0) + 101);
      parade(g, tw.poly, { insets: bastion ? [[1.9, 0.58, 0.42]] : [[1.4, 0.5, 0.36]], ground: town.ground || 'none', clear: 3.2 }, (town.seed >>> 0) + 7);
      if (!bastion) {
        g.layer('towers');
        g.fillStyle = V.solid; g.beginPath();
        for (const [x, y] of tw.poly) { g.moveTo(x + 1.55, y); g.arc(x, y, 1.55, 0, 7); }
        g.fill();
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
      for (const b of fg.buildings) roofs.push(drawBuilding(g, [[-b.w / 2, -b.h / 2, b.w, b.h]], [Math.cos(b.ang), Math.sin(b.ang), -Math.sin(b.ang), Math.cos(b.ang), b.x, b.y], rnd, true, tinted));
    }
    for (const { town, tw } of sc.tws) {
      const rnd = MM.rng((town.seed >>> 0) + 17), big = MM.settlementTier(town) !== 'village';
      for (const b of tw.buildings) {
        const rects = [[-b.w / 2, -b.h / 2, b.w, b.h]];
        if (b.L) rects.push([b.L.dx - b.L.w / 2, b.L.dy - b.L.h / 2 - b.h * 0.1, b.L.w, b.L.h]);
        roofs.push(drawBuilding(g, rects, [Math.cos(b.ang), Math.sin(b.ang), -Math.sin(b.ang), Math.cos(b.ang), b.x, b.y], rnd, big, tinted));
      }
    }
    for (const { h, gm } of sc.gms) {
      const rnd = MM.rng(MM.hashStr(h.id || 'house') + sc.seed), c = Math.cos(gm.ang), s = Math.sin(gm.ang);
      roofs.push(drawBuilding(g, gm.rects, [c, s, -s * gm.flip, c * gm.flip, gm.x, gm.y], rnd, false, tinted));
    }
    return { wf, mf, wetLines, waterMask, plots, townWorks, roofs, decks, roads: roadItems, footprints };
  }

  MM._imperial = {
    PS, PAPER, INK, SOLID, LAYER, V, ink, clamp, smoothstep, makeCanvas, path, boxSmooth, cumLen, traceContours, insideEDT, sampleGrid, raster,
    plateCtx, Batch, scene, waterFields, marshFields, reliefField, drawRelief, engrave, roofPath, roadSpec, rgba, PAPER_LUM, DEN,
  };
})();
