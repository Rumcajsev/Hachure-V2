// Pass 04 · Roads, bridges, field parcels, settlements & fortifications (Imperial Survey).
// Same print scale as Pass 01B–03B (680 × 390, S = 39). Every specimen is a real Hachure document in
// plate coordinates; geometry comes from MM.densePaths, MM.bridges, MM.housePlace, MM.fortGeometry,
// MM._render.townWalls and MM.makeTown. Relief, woods and water reuse water.js internals unchanged.
(function () {
  const HY = (typeof window !== 'undefined' && window.hydrography) || require('./water.js');
  const I = HY._internals;
  const { W, H, S, PAPER, clamp, smoothstep, boxSmooth, traceContours, insideEDT, makeCanvas, sampleGrid } = I;
  const SQ = Math.SQRT1_2;
  const ink = (a) => 'rgba(35,44,35,' + a.toFixed(3) + ')';
  // read-only instrumentation for experiments (Pass 06 plate separation): a callback told which engraved
  // layer is about to draw, plus the geometry it uses. It never touches the canvas, so pixels are unchanged.
  let TAP = null;
  const tap = (name, info) => { if (TAP) TAP(name, info); };

  /* ---------- two engraving weights ---------- */
  const VARIANTS = [
    {
      key: 'A', name: 'A · Fine British (Waterloo)', solid: '#384136',
      road: { main: { edge: 0.58, shadow: 0.62, halo: 1.45 }, road: { edge: 0.46, shadow: 0.14, halo: 1.2 }, track: { halo: 1.15, w: 0.6, a: 0.74 } },
      furrow: { w: 0.34, a: 0.30, dash: [9, 34], gap: [0.9, 2.4] }, hedge: { w: 0.5, a: 0.58 },
      glacis: { w: 0.62, a: 0.72, sp: 2.3, rand: 0.18, jit: 0.14 }, scarp: 1.1, crest: 1.05, parapet: 1.3,
      works: { len: 4.6, sp: 2.45, w: 0.7, a: 0.78 },
      hatchBlocks: true, stipple: 0.055, tremor: 0.32, orchardA: 0.78
    },
    {
      key: 'B', name: 'B · Crisp Swiss (Dufour / Siegfried)', solid: '#1f251d',
      road: { main: { edge: 0.66, shadow: 1.0, halo: 1.55 }, road: { edge: 0.56, shadow: 0.28, halo: 1.3 }, track: { halo: 1.25, w: 0.56, a: 0.92 } },
      furrow: { w: 0.38, a: 0.42, dash: [16, 60], gap: [0.8, 1.6] }, hedge: { w: 0.55, a: 0.74 },
      glacis: { w: 0.8, a: 0.94, sp: 2.05, rand: 0.05, jit: 0 }, scarp: 1.5, crest: 1.4, parapet: 1.75,
      works: { len: 4.8, sp: 2.1, w: 0.86, a: 0.92 },
      hatchBlocks: false, stipple: 0.026, tremor: 0.16, orchardA: 0.92
    },
    {
      key: 'H', name: '04B · Hand-engraved', solid: '#262e24', hand: true,
      road: { main: { edge: 0.64, shadow: 0.86, halo: 1.6 }, road: { edge: 0.50, shadow: 0.22, halo: 1.3 }, track: { halo: 1.2, w: 0.58, a: 0.86 } },
      furrow: { w: 0.36, a: 0.34, dash: [5, 17], gap: [1.4, 3.8] }, hedge: { w: 0.52, a: 0.66 },
      glacis: { w: 0.72, a: 0.88, sp: 2.25, rand: 0.34, jit: 0.28 }, scarp: 1.35, crest: 1.25, parapet: 1.55,
      works: { len: 4.8, sp: 2.35, w: 0.78, a: 0.86 },
      hatchBlocks: true, stipple: 0.042, tremor: 0.54, orchardA: 0.88
    }
  ];

  /* ---------- small geometry helpers ---------- */
  function path(g, pts, close) {
    g.beginPath();
    for (let i = 0; i < pts.length; i++) i ? g.lineTo(pts[i][0], pts[i][1]) : g.moveTo(pts[i][0], pts[i][1]);
    if (close) g.closePath();
  }
  function normals(pts) {
    const n = pts.length, out = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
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
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1e-9;
    const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / l2, 0, 1);
    return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
  }
  function polyEdgeDist(P, x, y, closed = true) {
    let d = Infinity;
    const n = P.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) d = Math.min(d, segDist(x, y, P[i], P[(i + 1) % n]));
    return d;
  }
  function segX(a, b, c, d) {
    const r0 = b[0] - a[0], r1 = b[1] - a[1], s0 = d[0] - c[0], s1 = d[1] - c[1], den = r0 * s1 - r1 * s0;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den, u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + r0 * t, a[1] + r1 * t, t] : null;
  }
  function polyArea(P) {
    let a = 0;
    for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return a / 2;
  }
  function boxPts(b, m = 0) {
    const c = Math.cos(b.ang), s = Math.sin(b.ang), hw = b.w / 2 + m, hh = b.h / 2 + m;
    return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => [b.x + u * c - v * s, b.y + u * s + v * c]);
  }
  // every footprint rectangle of a village building, in world space (body + L wing as drawTowns places it)
  function buildingRects(b) {
    const out = [{ x: b.x, y: b.y, w: b.w, h: b.h, ang: b.ang }];
    if (b.L) {
      const c = Math.cos(b.ang), s = Math.sin(b.ang), u = b.L.dx, v = b.L.dy - b.h * 0.1;
      out.push({ x: b.x + u * c - v * s, y: b.y + u * s + v * c, w: b.L.w, h: b.L.h, ang: b.ang });
    }
    return out;
  }
  // a lone building's rectangles mapped to world space through translate · rotate · scale(1, flip)
  function houseWorld(gm, r) {
    const c = Math.cos(gm.ang), s = Math.sin(gm.ang);
    return [[r[0], r[1]], [r[0] + r[2], r[1]], [r[0] + r[2], r[1] + r[3]], [r[0], r[1] + r[3]]]
      .map(([u, v]) => { v *= gm.flip; return [gm.x + u * c - v * s, gm.y + u * s + v * c]; });
  }

  /* ---------- rasters on the shared padded water grid ---------- */
  function raster(wf, draw, blur = 0) {
    const { gw, gh, ox, oy } = wf;
    const c = makeCanvas(gw, gh), x = c.getContext('2d', { willReadFrequently: true });
    x.translate(-ox, -oy);
    x.fillStyle = x.strokeStyle = '#fff';
    x.lineCap = x.lineJoin = 'round';
    draw(x);
    const d = x.getImageData(0, 0, gw, gh).data, F = new Float32Array(gw * gh);
    for (let i = 0; i < F.length; i++) F[i] = d[i * 4 + 3] / 255;
    if (blur) MM.blur(F, gw, gh, blur, 2);
    return F;
  }
  const at = (wf, F) => (x, y) => sampleGrid(F, wf.gw, wf.gh, wf.ox, wf.oy, 1, x, y);

  /* ---------- documents in plate coordinates ---------- */
  function plateDoc(seed, gridOffset = { x: 340, y: 195 }) {
    const doc = MM.newDoc();
    Object.assign(doc, {
      width: W, height: H, hexSize: S, gridOffset, gridAnchor: false, seed,
      hexes: {}, parcels: [], roads: [], rivers: [], bigRivers: [], works: [], forts: [], towns: [], houses: [], crossings: [], labels: [], markers: []
    });
    return doc;
  }
  function terrain(doc, fn) {
    for (const [q, r] of MM.Hex.cover(doc, 4)) {
      const [x, y] = MM.Hex.center(q, r, doc), v = fn(x, y);
      doc.hexes[MM.Hex.key(q, r)] = { e: v.e | 0, t: v.t || 'clear' };
    }
  }
  let uid = 0;
  const id = (p) => p + (++uid);
  const road = (doc, cls, pts) => doc.roads.push({ id: id('r'), cls, w: MM.ROAD_CLASSES.find((c) => c[0] === cls)[2], pts });
  const parcel = (doc, texture, angle, pts, extra = {}) => doc.parcels.push(Object.assign({ id: id('p'), pts, texture, angle, thickness: 0.6, strength: 0.6, tint: 'none', seed: 300 + doc.parcels.length * 71 }, extra));
  const house = (doc, shape, x, y, rot = 0, size = 1) => doc.houses.push({ id: id('h'), x, y, shape, rot, size });
  // a placed crossing on the auto bridge nearest (x, y), so it takes that bridge's place (Hachure's own snapping)
  function crossingAt(doc, kind, x, y) {
    const auto = MM.bridges(Object.assign({}, doc, { crossings: [] }), MM.densePaths(doc));
    let best = null;
    for (const b of auto) if (!best || Math.hypot(b.x - x, b.y - y) < Math.hypot(best.x - x, best.y - y)) best = b;
    if (best) doc.crossings.push({ id: id('c'), x: best.x, y: best.y, kind });
  }

  function buildScene(index) {
    uid = 0; // ids seed works, forts and houses: keep them identical on every render
    if (index === 0) {
      // 01 · Crossroads village & parcels
      const doc = plateDoc(4101);
      terrain(doc, (x, y) => {
        const d = Math.hypot((x - 560) / 1.5, y - 38), n = Math.hypot((x - 130) / 1.9, y - 8);
        const e = +(d < 150) + +(d < 84) + +(n < 92);
        const t = Math.hypot((x - 604) / 1.3, y - 52) < 66 || Math.hypot(x - 28, y - 132) < 56 ? 'forest' : null;
        return { e, t };
      });
      road(doc, 'main', [[-40, 268], [90, 246], [200, 219], [300, 200], [420, 181], [540, 151], [720, 128]]);
      road(doc, 'road', [[334, -40], [319, 80], [300, 200], [283, 300], [252, 430]]);
      road(doc, 'track', [[420, 181], [468, 238], [522, 298], [602, 348], [720, 372]]);
      road(doc, 'track', [[319, 80], [232, 96], [150, 116], [60, 124]]);
      // a patchwork of strip fields with shared hedges, the furrows turning from plot to plot
      parcel(doc, 'lines', 15, [[455, 198], [535, 178], [548, 228], [488, 250]], { thickness: 0.55 });
      parcel(doc, 'lines', 100, [[535, 178], [600, 163], [612, 214], [548, 228]], { thickness: 0.5 });
      parcel(doc, 'cross', -10, [[600, 163], [690, 146], [690, 200], [612, 214]], { thickness: 0.7 });
      parcel(doc, 'lines', 62, [[494, 256], [548, 232], [570, 286], [538, 298]], { thickness: 0.5 });
      parcel(doc, 'lines', 18, [[548, 232], [612, 218], [630, 270], [570, 286]], { thickness: 0.6 });
      parcel(doc, 'lines', 96, [[612, 218], [690, 204], [690, 262], [630, 270]], { thickness: 0.55 });
      parcel(doc, 'cross', -24, [[62, 264], [150, 244], [168, 300], [82, 322]], { thickness: 0.7 });
      parcel(doc, 'lines', 70, [[150, 244], [230, 228], [246, 282], [168, 300]], { thickness: 0.5 });
      parcel(doc, 'lines', 8, [[82, 322], [168, 300], [184, 370], [98, 392]], { thickness: 0.6 });
      parcel(doc, 'lines', 112, [[168, 300], [246, 282], [258, 334], [184, 352]], { thickness: 0.5 });
      parcel(doc, 'orchard', 12, [[180, 130], [262, 116], [274, 168], [198, 182]], { thickness: 0.6 });
      parcel(doc, 'lines', 14, [[350, 238], [420, 222], [444, 276], [366, 302]], { thickness: 0.55 });
      parcel(doc, 'lines', 82, [[342, 100], [414, 92], [424, 148], [350, 158]], { thickness: 0.45 });
      parcel(doc, 'pale', 0, [[478, 44], [536, 30], [558, 78], [498, 94]]);
      doc.towns.push(MM.makeTown(doc, 300, 200, 'Mont', { tier: 'village', count: 14, seed: 4411, spread: 0.9 }));
      house(doc, 'L', 214, 92);
      house(doc, 'U', 640, 312, -12);
      house(doc, 'pair', 296, 300);
      house(doc, 'block', 420, 352, 8);
      return { doc, seed: 4101, title: 'Crossroads village & parcels' };
    }
    if (index === 1) {
      // 02 · River crossings & fortified town
      const doc = plateDoc(4202);
      terrain(doc, (x, y) => {
        const ridge = y - (58 + 18 * Math.sin(x / 95));
        const k = Math.hypot((x - 610) / 1.4, y - 392);
        const e = (ridge < 0 ? 1 : 0) + (ridge < -42 ? 1 : 0) + (k < 92 ? 1 : 0);
        const t = Math.hypot(x - 36, y - 352) < 62 ? 'forest' : null;
        return { e, t };
      });
      doc.rivers.push({ id: id('w'), size: 0.3, pts: [[-45, 200], [60, 214], [150, 240], [250, 232], [350, 206], [452, 212], [540, 240], [622, 232], [735, 205]] });
      doc.rivers.push({ id: id('w'), size: 0.12, canal: true, pts: [[-45, 336], [735, 336]] });
      road(doc, 'main', [[472, -40], [462, 50], [452, 122], [452, 212], [455, 336], [462, 430]]);
      road(doc, 'road', [[-40, 112], [130, 124], [300, 120], [452, 122]]);
      road(doc, 'road', [[640, -40], [630, 100], [624, 234], [640, 336], [660, 430]]);
      road(doc, 'track', [[130, 124], [148, 182], [160, 238], [172, 292], [188, 336], [204, 430]]);
      doc.towns.push(MM.makeTown(doc, 452, 116, 'Vieuxbourg', { tier: 'town', count: 22, seed: 9012, walls: 'bastion', ground: 'grey', rampart: 'earth', spread: 0.8 }));
      doc.towns.push(MM.makeTown(doc, 172, 290, 'Gué', { tier: 'village', count: 4, seed: 3307 }));
      crossingAt(doc, 'ford', 160, 238);
      crossingAt(doc, 'railroad', 624, 234);
      return { doc, seed: 4202, title: 'River crossings & fortified town' };
    }
    if (index === 2) {
      // 03 · Vauban fort & fieldworks
      const doc = plateDoc(4303);
      terrain(doc, (x, y) => {
        const p = Math.hypot((x - 250) / 1.25, y - 190), k = Math.hypot((x - 562) / 1.1, y - 104);
        const e = Math.max(+(p < 196) + +(p < 130), +(k < 100) + +(k < 44));
        const t = Math.hypot(x - 640, y - 262) < 50 || Math.hypot(x - 36, y - 70) < 58 ? 'forest' : null;
        return { e, t };
      });
      doc.forts.push({ id: id('f'), x: 248, y: 186, shape: 'bastion', sides: 5, size: 1.95, rot: 0, ravelins: true, barracks: true, bastion: 1 });
      doc.forts.push({ id: id('f'), x: 562, y: 100, shape: 'star', sides: 5, size: 1.05, rot: 0, ravelins: false, barracks: true });
      doc.works.push({ id: id('k'), pts: [[372, 262], [410, 292], [462, 314], [530, 318], [580, 306]], smooth: true, flip: false });
      doc.works.push({ id: id('k'), pts: [[44, 290], [86, 322], [140, 344], [190, 350]], smooth: true, flip: false });
      doc.works.push({ id: id('k'), pts: [[470, 186], [492, 214], [500, 246]], smooth: true, flip: true });
      road(doc, 'road', [[720, 384], [612, 352], [500, 352], [400, 334], [330, 306], [288, 290]]);
      road(doc, 'track', [[612, 352], [604, 270], [584, 180], [570, 140]]);
      road(doc, 'track', [[-40, 226], [60, 218], [146, 216]]);
      return { doc, seed: 4303, title: 'Vauban fort & fieldworks' };
    }
    // 04 · Real Rivoli (seed 1797), scaled to S = 39 and windowed on its central valley
    const src = MM.generateMap(MM.newDoc(), 1797);
    const k = S / src.hexSize, O = [850, 492];
    const tx = ([x, y]) => [340 + (x - O[0]) * k, 195 + (y - O[1]) * k];
    const o0 = MM.Hex.origin(src);
    const doc = plateDoc(1797, { x: 340 + (o0.x - O[0]) * k, y: 195 + (o0.y - O[1]) * k });
    doc.hexes = JSON.parse(JSON.stringify(src.hexes));
    doc.roads = src.roads.map((r) => Object.assign({}, r, { pts: r.pts.map(tx) }));
    doc.rivers = src.rivers.map((r) => Object.assign({}, r, { pts: r.pts.map(tx) }));
    doc.towns = src.towns.map((t) => { const [x, y] = tx([t.x, t.y]); return Object.assign({}, t, { x, y }); });
    doc.forts = (src.forts || []).map((f) => { const [x, y] = tx([f.x, f.y]); return Object.assign({}, f, { x, y }); });
    doc.houses = (src.houses || []).map((h) => { const [x, y] = tx([h.x, h.y]); return Object.assign({}, h, { x, y }); });
    doc.crossings = (src.crossings || []).map((c) => { const [x, y] = tx([c.x, c.y]); return Object.assign({}, c, { x, y }); });
    return { doc, seed: 1797, title: 'Combined Rivoli scene', rivoli: true };
  }

  /* ---------- water scene for water.js (same shape as Pass 03B scenes) ---------- */
  function waterScene(doc, seed) {
    const cells = MM.Hex.cover(doc, 4).map(([q, r]) => {
      const [x, y] = MM.Hex.center(q, r, doc), h = doc.hexes[MM.Hex.key(q, r)];
      const t = h && (h.t === 'forest' || h.t === 'water' || h.t === 'marsh') ? h.t : null;
      return { q, r, x, y, e: h ? h.e | 0 : 0, t };
    });
    return { cells, rivers: doc.rivers.filter((r) => !r.canal), canals: doc.rivers.filter((r) => r.canal), bigRivers: doc.bigRivers || [], seed };
  }

  /* ---------- road widths (Hachure's own road classes) ---------- */
  function roadSpec(doc, rd, V) {
    const cls = rd.ref.cls || 'road', outer = doc.style.roadWidth * S * (rd.ref.w ?? 1);
    const r = V.road[cls] || V.road.road;
    return { cls, outer, edge: r.edge || 0, shadow: r.shadow || 0, halo: r.halo, core: outer - 2 * (r.edge || 0) };
  }
  // the road's centreline with a slow hand drift (sub-pixel), shared by every pass of that road
  function handRoad(rd, seed, amp) {
    const P = new MM.Perlin(seed), pts = rd.pts, n = normals(pts), c = cumLen(pts);
    return pts.map((p, i) => { const o = amp * P.noise(c[i] / 46, 0.5); return [p[0] + n[i][0] * o, p[1] + n[i][1] * o]; });
  }

  /* ---------- 1. field parcels ---------- */
  // scanline runs of the polygon along direction ang (deg), lines spaced sp apart
  function scanRuns(poly, ang, sp, rnd, inset) {
    const a = ang * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const P = poly.map(([x, y]) => [x * ca + y * sa, -x * sa + y * ca]);
    const vs = P.map((p) => p[1]), v0 = Math.min(...vs), v1 = Math.max(...vs), out = [];
    for (let v = v0 + sp * 0.55; v < v1 - sp * 0.3; v += sp * (0.93 + 0.14 * rnd())) {
      const xs = [];
      for (let i = 0; i < P.length; i++) {
        const p = P[i], q = P[(i + 1) % P.length];
        if ((p[1] > v) !== (q[1] > v)) xs.push(p[0] + (q[0] - p[0]) * (v - p[1]) / (q[1] - p[1]));
      }
      xs.sort((m, n) => m - n);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const u0 = xs[i] + inset, u1 = xs[i + 1] - inset;
        if (u1 - u0 > 2) out.push({ v, u0, u1 });
      }
    }
    return { runs: out, toWorld: (u, v) => [u * ca - v * sa, u * sa + v * ca] };
  }
  function drawParcels(g, doc, V) {
    for (const p of doc.parcels) {
      const rnd = MM.rng(p.seed + 11), noise = new MM.Perlin(p.seed + 5), th = p.thickness ?? 0.6, str = p.strength ?? 0.6;
      const tex = p.texture || 'none';
      g.save();
      g.lineCap = 'round'; g.lineJoin = 'round';
      if (tex === 'lines' || tex === 'cross') {
        tap('furrows', p);
        const sp = (2.2 + th * 2.3) * S / 36 * (V.hand ? 1.02 : 0.92);
        const dirs = tex === 'cross' ? [[p.angle, sp, 1], [p.angle + 90, sp * 1.38, 0.68]] : [[p.angle, sp, 1]];
        for (const [ang, spacing, fade] of dirs) {
          const { runs, toWorld } = scanRuns(p.pts, ang, spacing, rnd, V.hand ? 2.8 : 2.4);
          for (const r of runs) {
            if (V.hand) {
              // Hand-engraved furrows: irregular feathered inset near hedges, organic breaks, slight drift & pockets of breathing paper.
              const insL = 1.6 + 2.8 * (0.5 + 0.5 * noise.noise(r.u0 / 16, r.v / 14));
              const insR = 1.6 + 2.8 * (0.5 + 0.5 * noise.noise(r.u1 / 16 + 7, r.v / 14));
              const a0 = r.u0 + insL, a1 = r.u1 - insR;
              if (a1 - a0 < 3) continue;
              let u = a0 + rnd() * 2.2;
              while (u < a1) {
                const len = V.furrow.dash[0] + rnd() * (V.furrow.dash[1] - V.furrow.dash[0]);
                const e = Math.min(a1, u + len);
                const mid = (u + e) * 0.5;
                const patch = noise.noise(mid / 28, r.v / 22);
                if (patch > -0.34 && rnd() < 0.88) {
                  const edgeFade = smoothstep(a0 - 1, a0 + 5, mid) * smoothstep(a1 + 1, a1 - 5, mid);
                  const breath = 0.72 + 0.52 * (0.5 + 0.5 * noise.noise(mid / 19, r.v / 11));
                  g.lineWidth = V.furrow.w * breath * (0.65 + 0.35 * edgeFade);
                  g.strokeStyle = ink(V.furrow.a * fade * (0.55 + 0.75 * str) * (0.55 + 0.45 * edgeFade) * (0.72 + 0.28 * rnd()));
                  g.beginPath();
                  for (let s = u; s <= e + 0.01; s += 2.2) {
                    const q = toWorld(Math.min(s, e), r.v + 0.42 * noise.noise(s / 13, r.v / 6 + 3));
                    s === u ? g.moveTo(q[0], q[1]) : g.lineTo(q[0], q[1]);
                  }
                  g.stroke();
                }
                u = e + V.furrow.gap[0] + rnd() * (V.furrow.gap[1] - V.furrow.gap[0]);
              }
            } else {
              let u = r.u0 + rnd() * 1.5;
              while (u < r.u1) {
                const len = V.furrow.dash[0] + rnd() * (V.furrow.dash[1] - V.furrow.dash[0]);
                const e = Math.min(r.u1, u + len);
                const breath = 0.78 + 0.44 * (0.5 + 0.5 * noise.noise(u / 23 + r.v, r.v / 9));
                g.lineWidth = V.furrow.w * breath;
                g.strokeStyle = ink(V.furrow.a * fade * (0.6 + 0.8 * str) * (0.75 + 0.3 * rnd()));
                g.beginPath();
                for (let s = u; s <= e + 0.01; s += 2.5) {
                  const q = toWorld(Math.min(s, e), r.v + V.tremor * 0.7 * noise.noise(s / 17, r.v / 5 + 3));
                  s === u ? g.moveTo(q[0], q[1]) : g.lineTo(q[0], q[1]);
                }
                g.stroke();
                u = e + V.furrow.gap[0] + rnd() * (V.furrow.gap[1] - V.furrow.gap[0]);
              }
            }
          }
        }
      } else if (tex === 'orchard') {
        tap('orchard', p);
        drawOrchard(g, p, V, rnd, noise);
      }
      tap('hedge', p);
      // the parcel edge: a hedge or ditch, thin, slightly irregular, with the odd break
      const ring = MM.densify([...p.pts, p.pts[0]], 1.6), nr = normals(ring), c = cumLen(ring);
      if (tex === 'pale') {
        g.fillStyle = ink(0.5);
        for (let s = 0, i = 0; i < ring.length; i++) {
          if (c[i] < s) continue;
          const o = V.tremor * noise.noise(c[i] / 13, 7);
          g.beginPath(); g.arc(ring[i][0] + nr[i][0] * o, ring[i][1] + nr[i][1] * o, 0.42, 0, 7); g.fill();
          s = c[i] + (V.hand ? 2.1 + rnd() * 1.4 : 2.3);
        }
      } else if (V.hand) {
        // Hand-engraved hedgerow: broken organic ditch/fence line + sparse tiny shrub/bush flecks along edges.
        const wall = tex === 'orchard';
        const bushNoise = new MM.Perlin(p.seed + 83);
        for (let i = 1; i < ring.length; i++) {
          const gap = !wall && noise.noise(c[i] / 10, 21) > 0.16;
          if (gap) continue;
          const o0 = 0.62 * noise.noise(c[i - 1] / 13, 2) + 0.24 * noise.noise(c[i - 1] / 5, 9);
          const o1 = 0.62 * noise.noise(c[i] / 13, 2) + 0.24 * noise.noise(c[i] / 5, 9);
          const x0 = ring[i - 1][0] + nr[i - 1][0] * o0, y0 = ring[i - 1][1] + nr[i - 1][1] * o0;
          const x1 = ring[i][0] + nr[i][0] * o1, y1 = ring[i][1] + nr[i][1] * o1;
          const press = 0.72 + 0.56 * (0.5 + 0.5 * noise.noise(c[i] / 14, 12));
          g.lineWidth = V.hedge.w * (wall ? 1.15 : 0.92) * press;
          g.strokeStyle = ink(V.hedge.a * (wall ? 1.08 : 0.92) * (0.72 + 0.28 * press));
          g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
        }
        // Subtle clustered hedgerow shrub flecks & stipple dots along parcel margins
        for (let s = 2 + rnd() * 5, i = 0; i < ring.length; i++) {
          if (c[i] < s) continue;
          const bv = bushNoise.noise(ring[i][0] / 22, ring[i][1] / 22);
          if (bv > (wall ? -0.05 : 0.08)) {
            const o = 0.62 * noise.noise(c[i] / 13, 2);
            const bx = ring[i][0] + nr[i][0] * (o + (rnd() - 0.5) * 1.1);
            const by = ring[i][1] + nr[i][1] * (o + (rnd() - 0.5) * 1.1);
            if (rnd() < 0.55) {
              // tiny broken shrub arc
              const r = 0.9 + rnd() * 0.95;
              g.strokeStyle = ink(0.62 + 0.2 * rnd()); g.lineWidth = 0.48;
              g.beginPath(); g.arc(bx, by, r, 2.5 + rnd() * 0.8, 6.1 + rnd() * 0.6); g.stroke();
            } else {
              g.fillStyle = ink(0.64);
              g.beginPath(); g.arc(bx, by, 0.45 + rnd() * 0.35, 0, 7); g.fill();
            }
          }
          s = c[i] + 3.2 + rnd() * 5.2;
        }
      } else {
        const wall = tex === 'orchard';
        g.strokeStyle = ink(V.hedge.a * (wall ? 1.18 : 1));
        let open = false;
        for (let i = 1; i < ring.length; i++) {
          const gap = noise.noise(c[i] / 9, 21) > 0.52 && !wall;
          if (gap) { if (open) { g.stroke(); open = false; } continue; }
          const o0 = V.tremor * noise.noise(c[i - 1] / 11, 2), o1 = V.tremor * noise.noise(c[i] / 11, 2);
          if (!open) { g.beginPath(); g.moveTo(ring[i - 1][0] + nr[i - 1][0] * o0, ring[i - 1][1] + nr[i - 1][1] * o0); open = true; }
          g.lineTo(ring[i][0] + nr[i][0] * o1, ring[i][1] + nr[i][1] * o1);
          g.lineWidth = V.hedge.w * (wall ? 1.2 : 1);
        }
        if (open) g.stroke();
      }
      g.restore();
    }
  }
  // Orchard: miniature engraved crowns (about 45% of a Fine woodland tree) in regular rotated rows.
  function drawOrchard(g, p, V, rnd, noise) {
    const th = p.thickness ?? 0.6, sp = (V.hand ? 7.2 : 6.4) + th * 1.6, row = sp * 1.04;
    const { runs, toWorld } = scanRuns(p.pts, p.angle, row, () => 0.5, 0);
    const trees = [];
    for (const r of runs) {
      for (let u = Math.ceil((r.u0 + 2.5) / sp) * sp; u < r.u1 - 2.5; u += sp) {
        const jit = V.hand ? 2.2 : 0.5;
        const [x, y] = toWorld(u + (rnd() - 0.5) * jit, r.v + (rnd() - 0.5) * jit);
        if (polyEdgeDist(p.pts, x, y) < (V.hand ? 4.0 : 3.4) || rnd() < (V.hand ? 0.13 : 0.035)) continue;
        trees.push([x, y]);
      }
    }
    g.save();
    for (const [x, y] of trees.sort((a, b) => a[1] - b[1])) {
      if (V.hand) {
        // True tiny Pass 02C-family scalloped tree crowns with varied size, lobes, trunk & shadow tick (not stamped "e" glyphs).
        const k = 0.74 + 0.54 * rnd(), R = 1.65 * k, n = 4 + Math.floor(rnd() * 3), ph = rnd() * 6.3;
        const sx = 0.85 + 0.30 * rnd(), sy = 0.80 + 0.28 * rnd();
        // subtle east/SE cast ground shadow + tiny trunk
        g.strokeStyle = ink(V.orchardA * 0.55); g.lineWidth = 0.36;
        g.beginPath(); g.moveTo(x + 0.2 * R, y + 1.45 * R); g.lineTo(x + (1.7 + rnd() * 1.2) * R, y + 1.52 * R); g.stroke();
        g.strokeStyle = ink(V.orchardA * 0.85); g.lineWidth = 0.45;
        g.beginPath(); g.moveTo(x, y + 1.45 * R); g.lineTo(x + (rnd() - 0.5) * 0.3, y + 0.3 * R); g.stroke();
        const pts = [];
        for (let i = 0; i < n; i++) {
          const a = ph + i * 2 * Math.PI / n, d = R * (0.58 + 0.34 * rnd());
          pts.push([x + d * Math.cos(a) * sx, y - 0.35 * R + d * Math.sin(a) * sy]);
        }
        g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
        for (let i = 0; i < n; i++) {
          const a = ph + (i + 0.5) * 2 * Math.PI / n, d = R * (1.32 + 0.36 * rnd());
          g.quadraticCurveTo(x + d * Math.cos(a) * sx, y - 0.35 * R + d * Math.sin(a) * sy, pts[(i + 1) % n][0], pts[(i + 1) % n][1]);
        }
        g.fillStyle = PAPER; g.fill();
        g.strokeStyle = ink(V.orchardA * 0.92); g.lineWidth = 0.48; g.stroke();
        // 2-3 tiny irregular internal SE foliage flecks (varied per tree!)
        g.strokeStyle = ink(V.orchardA * 0.86); g.lineWidth = 0.44;
        for (let j = 0; j < 3; j++) {
          const a = -0.2 + j * 0.65 + (rnd() - 0.5) * 0.35, d = R * (0.65 + 0.35 * rnd());
          const fx = x + d * Math.cos(a) * sx, fy = y - 0.35 * R + d * Math.sin(a) * sy;
          g.beginPath(); g.moveTo(fx, fy); g.lineTo(fx - 0.55 * R, fy - 0.45 * R * rnd()); g.stroke();
        }
      } else {
        const k = 0.92 + 0.16 * rnd(), R = 1.5 * k, n = 5 + (rnd() < 0.5 ? 1 : 0), ph = rnd() * 6.3;
        g.strokeStyle = ink(V.orchardA * 0.8); g.lineWidth = 0.5;
        g.beginPath(); g.moveTo(x + 0.6 * R, y + 1.55 * R); g.lineTo(x + 2.3 * R, y + 1.6 * R); g.stroke();
        const pts = [];
        for (let i = 0; i < n; i++) { const a = ph + i * 2 * Math.PI / n, d = R * (0.62 + 0.2 * rnd()); pts.push([x + d * Math.cos(a), y + d * Math.sin(a) * 0.88]); }
        g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
        for (let i = 0; i < n; i++) {
          const a = ph + (i + 0.5) * 2 * Math.PI / n, d = R * (1.42 + 0.26 * rnd());
          g.quadraticCurveTo(x + d * Math.cos(a), y + d * Math.sin(a) * 0.9, pts[(i + 1) % n][0], pts[(i + 1) % n][1]);
        }
        g.fillStyle = PAPER; g.fill();
        g.strokeStyle = ink(V.orchardA); g.lineWidth = 0.5; g.stroke();
        g.lineWidth = 0.62; g.strokeStyle = ink(V.orchardA * 0.95);
        g.beginPath(); g.ellipse(x + 0.15, y + 0.15, R * 1.22, R * 1.1, 0, -0.25, 1.75); g.stroke();
      }
    }
    g.restore();
  }

  /* ---------- 2. fortification engine: scarp, ditch, counterscarp, radiating glacis ---------- */
  // polys: closed traces (main + outworks); parade: polygon for the interior; o: sizes in px
  function fortify(g, polys, o, V, wet, seed) {
    const rnd = MM.rng(seed), noise = new MM.Perlin(seed + 3);
    const all = polys.flat(), pad = Math.ceil(o.ditch + o.glacis + 8);
    const x0 = Math.floor(Math.min(...all.map((p) => p[0])) - pad), y0 = Math.floor(Math.min(...all.map((p) => p[1])) - pad);
    const x1 = Math.ceil(Math.max(...all.map((p) => p[0])) + pad), y1 = Math.ceil(Math.max(...all.map((p) => p[1])) + pad);
    const gw = x1 - x0 + 1, gh = y1 - y0 + 1;
    const c = makeCanvas(gw, gh), x = c.getContext('2d', { willReadFrequently: true });
    x.translate(-x0, -y0); x.fillStyle = '#fff';
    for (const P of polys) { path(x, P, true); x.fill(); }
    const d = x.getImageData(0, 0, gw, gh).data, OUT = new Float32Array(gw * gh);
    for (let i = 0; i < OUT.length; i++) OUT[i] = 1 - d[i * 4 + 3] / 255;
    const DO = insideEDT(OUT, gw, gh, 0.5);
    MM.blur(DO, gw, gh, 1.1, 2);
    // hachure direction from a softer copy, so small salients fan gently instead of bristling
    const DS = DO.slice();
    MM.blur(DS, gw, gh, o.smooth ?? 2.6, 2);
    const dist = (px, py) => sampleGrid(DO, gw, gh, x0, y0, 1, px, py);
    const soft = (px, py) => sampleGrid(DS, gw, gh, x0, y0, 1, px, py);
    const grad = (px, py) => [(soft(px + 0.8, py) - soft(px - 0.8, py)) / 1.6, (soft(px, py + 0.8) - soft(px, py - 0.8)) / 1.6];
    g.save();
    g.lineCap = 'round'; g.lineJoin = 'round';
    // paper under the work: trace, ditch and the glacis band
    g.fillStyle = PAPER;
    for (const P of polys) { path(g, P, true); g.fill(); }
    tap('glacis', polys);
    // radiating glacis hachures: seeded along the counterscarp, traced down the distance gradient,
    // converging lines stop where a neighbour already runs (re-entrant angles), SE faces darker & longer
    const occ = new Map(), key = (px, py) => Math.round(px) + ',' + Math.round(py);
    const busy = (px, py) => {
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const l = occ.get(Math.round(px) + i + ',' + (Math.round(py) + j));
        if (l) for (const q of l) if (Math.hypot(q[0] - px, q[1] - py) < o.minGap) return true;
      }
      return false;
    };
    const start = o.ditch + 0.75;
    // outer loops only: a loop whose centre lies out in the ditch (between a ravelin and its curtain) is a hole
    const outer = (l) => {
      let cx = 0, cy = 0;
      for (const q of l) { cx += q[0]; cy += q[1]; }
      return dist(cx / l.length, cy / l.length) < o.ditch * 0.5;
    };
    const seeds = traceContours(DO, gw, gh, x0, y0, 1, start, 6).filter(outer).map((l) => boxSmooth(l, 2));
    const sp = V.glacis.sp * (o.spMul ?? 1);
    for (const line of seeds) {
      let rest = rnd() * sp;
      for (let i = 1; i < line.length; i++) {
        const ax = line[i - 1][0], ay = line[i - 1][1], dx = line[i][0] - ax, dy = line[i][1] - ay, L = Math.hypot(dx, dy);
        while (rest < L) {
          const sx = ax + dx * rest / L, sy = ay + dy * rest / L;
          rest += sp * (1 + (rnd() - 0.5) * V.glacis.rand * 0.6);
          let [gx, gy] = grad(sx, sy);
          const m0 = Math.hypot(gx, gy) || 1;
          const shade = (gx + gy) / m0 * SQ;
          const wave = V.hand ? (1 + 0.16 * noise.noise(sx / 18, sy / 18)) : 1;
          const len = o.glacis * wave * (1 + (V.hand ? o.shadeLen * 1.55 : o.shadeLen) * shade) * (1 - V.glacis.rand / 2 + V.glacis.rand * rnd());
          const pts = [[sx, sy]];
          let px = sx, py = sy;
          for (let s = 0; s < len; s += 0.75) {
            [gx, gy] = grad(px, py);
            const m = Math.hypot(gx, gy);
            if (m < 0.45) break;
            px += gx / m * 0.75; py += gy / m * 0.75;
            if (dist(px, py) > o.ditch + 0.75 + len || wet(px, py) || busy(px, py)) break;
            pts.push([px, py]);
          }
          if (pts.length < 3) continue;
          for (const q of pts) { const k = key(q[0], q[1]); (occ.get(k) || occ.set(k, []).get(k)).push(q); }
          const w0 = V.glacis.w * (o.wMul ?? 1) * (1 + (V.hand ? 0.55 : 0.42) * shade) * (V.hand ? 0.85 + 0.3 * rnd() : 1);
          const a0 = V.glacis.a * (V.hand ? 0.82 + 0.24 * shade : 0.9 + 0.14 * shade);
          const jit = V.glacis.jit;
          for (let j = 1; j < pts.length; j++) {
            const t = j / pts.length;
            // In Pass 04B, break the outer glacis tips into feathered fading burin ticks (no prickly ring!)
            if (V.hand && t > 0.62 && rnd() < (t - 0.58) * 1.15) continue;
            g.lineWidth = Math.max(0.15, w0 * Math.pow(1 - t, V.hand ? 1.1 : 0.9) + 0.06);
            g.strokeStyle = ink(clamp(a0 * (1 - (V.hand ? 0.82 : 0.62) * Math.pow(t, 1.35)), 0.06, 1));
            const jx = jit * noise.noise(pts[j][0] / 4, pts[j][1] / 4);
            const jy = jit * noise.noise(pts[j][0] / 4 + 9, pts[j][1] / 4 - 5);
            g.beginPath(); g.moveTo(pts[j - 1][0], pts[j - 1][1]); g.lineTo(pts[j][0] + jx, pts[j][1] + jy); g.stroke();
          }
        }
        rest -= L;
      }
    }
    tap('scarp', polys);
    // counterscarp (outer edge of the ditch)
    if (o.counterscarp) {
      for (const l of traceContours(DO, gw, gh, x0, y0, 1, o.ditch, 6).filter(outer)) {
        const sm = boxSmooth(l, 1);
        if (V.hand) {
          for (let i = 1; i < sm.length; i++) {
            if (noise.noise(sm[i][0] / 12, sm[i][1] / 12) > 0.48) continue;
            const press = 0.78 + 0.42 * (0.5 + 0.5 * noise.noise(sm[i][0] / 15, sm[i][1] / 15));
            g.strokeStyle = ink(0.68 * press); g.lineWidth = o.counterscarp * press;
            g.beginPath(); g.moveTo(sm[i - 1][0], sm[i - 1][1]); g.lineTo(sm[i][0], sm[i][1]); g.stroke();
          }
        } else {
          g.strokeStyle = ink(0.82); g.lineWidth = o.counterscarp;
          path(g, sm); g.stroke();
        }
      }
    }
    // scarp: crisp angular masonry, each face weighted by its exposure to the NW light
    for (const P of polys) {
      const sgn = polyArea(P) > 0 ? 1 : -1;
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const nx = (b[1] - a[1]) / L * sgn, ny = -(b[0] - a[0]) / L * sgn, shade = (nx + ny) * SQ;
        const baseW = o.scarp * (1 + 0.52 * Math.max(0, shade) - 0.16 * Math.max(0, -shade));
        if (V.hand) {
          const steps = Math.max(2, Math.ceil(L / 2.2));
          for (let k = 0; k < steps; k++) {
            const t0 = k / steps, t1 = (k + 1) / steps;
            const ax0 = a[0] + (b[0] - a[0]) * t0, ay0 = a[1] + (b[1] - a[1]) * t0;
            const ax1 = a[0] + (b[0] - a[0]) * t1, ay1 = a[1] + (b[1] - a[1]) * t1;
            const o0 = 0.16 * noise.noise(ax0 / 8, ay0 / 8), o1 = 0.16 * noise.noise(ax1 / 8, ay1 / 8);
            const press = 0.85 + 0.30 * (0.5 + 0.5 * noise.noise(ax0 / 12, ay0 / 12));
            g.lineWidth = baseW * press; g.strokeStyle = V.solid;
            g.beginPath(); g.moveTo(ax0 + nx * o0, ay0 + ny * o0); g.lineTo(ax1 + nx * o1, ay1 + ny * o1); g.stroke();
          }
        } else {
          g.lineWidth = baseW;
          g.strokeStyle = V.solid;
          g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
        }
      }
    }
    g.restore();
    return { dist };
  }
  // interior line of the rampart and an engraved parade ground
  function parade(g, P, o, V, seed) {
    const rnd = MM.rng(seed);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of P) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    x0 = Math.floor(x0 - 3); y0 = Math.floor(y0 - 3);
    const gw = Math.ceil(x1 - x0 + 6), gh = Math.ceil(y1 - y0 + 6);
    const c = makeCanvas(gw, gh), x = c.getContext('2d', { willReadFrequently: true });
    x.translate(-x0, -y0); x.fillStyle = '#fff'; path(x, P, true); x.fill();
    const d = x.getImageData(0, 0, gw, gh).data, M = new Float32Array(gw * gh);
    for (let i = 0; i < M.length; i++) M[i] = d[i * 4 + 3] / 255;
    const DI = insideEDT(M, gw, gh, 0.5);
    tap('parade', P);
    g.save();
    g.lineJoin = 'round';
    for (const inset of o.insets) {
      g.strokeStyle = ink(inset[1]); g.lineWidth = inset[2];
      for (const l of traceContours(DI, gw, gh, x0, y0, 1, inset[0], 6)) { path(g, l); g.stroke(); }
    }
    // parade: a sparse burin stipple or hand-broken ruling
    const pNoise = new MM.Perlin(seed + 41);
    if (o.ground === 'stipple' || o.ground === 'pale') {
      const n = gw * gh * (o.ground === 'pale' ? 0.04 : V.hand ? 0.065 : 0.07);
      for (let i = 0; i < n; i++) {
        const px = x0 + rnd() * gw, py = y0 + rnd() * gh;
        if (sampleGrid(DI, gw, gh, x0, y0, 1, px, py) < o.clear) continue;
        if (V.hand && pNoise.noise(px / 14, py / 14) < -0.22) continue;
        g.fillStyle = ink((o.ground === 'pale' ? 0.38 : 0.5) * (V.hand ? 0.65 + 0.5 * rnd() : 1));
        g.beginPath(); g.arc(px, py, 0.30 + 0.18 * rnd(), 0, 7); g.fill();
      }
    } else if (o.ground === 'grey' || o.ground === 'rose') {
      const ang = o.ground === 'grey' ? -45 : 0, sp = o.ground === 'grey' ? (V.hand ? 2.15 : 1.9) : 2.3;
      const { runs, toWorld } = scanRuns(P, ang, sp, rnd, 0);
      for (const r of runs) {
        if (V.hand) {
          // Hand-broken diagonal burin ruling with subtle gaps and pressure breath
          let u = r.u0 + rnd() * 2;
          while (u < r.u1) {
            const seg = 5 + rnd() * 14, e = Math.min(r.u1, u + seg);
            g.strokeStyle = ink((o.ground === 'grey' ? 0.28 : 0.22) * (0.72 + 0.45 * rnd()));
            g.lineWidth = 0.34 + 0.12 * rnd();
            let open = false;
            g.beginPath();
            for (let s = u; s <= e; s += 1.2) {
              const [px, py] = toWorld(s, r.v + 0.25 * pNoise.noise(s / 11, r.v / 9));
              const ok = sampleGrid(DI, gw, gh, x0, y0, 1, px, py) > o.clear;
              if (ok) { open ? g.lineTo(px, py) : g.moveTo(px, py); open = true; } else open = false;
            }
            g.stroke();
            u = e + 1.2 + rnd() * 3.0;
          }
        } else {
          g.strokeStyle = ink(o.ground === 'grey' ? 0.3 : 0.24); g.lineWidth = 0.38;
          let open = false;
          g.beginPath();
          for (let u = r.u0; u <= r.u1; u += 1) {
            const [px, py] = toWorld(u, r.v);
            const ok = sampleGrid(DI, gw, gh, x0, y0, 1, px, py) > o.clear;
            if (ok) { open ? g.lineTo(px, py) : g.moveTo(px, py); open = true; } else open = false;
          }
          g.stroke();
        }
      }
    }
    g.restore();
  }

  /* ---------- 3. fieldworks ---------- */
  function drawWorks(g, dense, V, wet) {
    g.save();
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const wk of dense.works) {
      const rnd = MM.rng(MM.hashStr(wk.ref.id)), noise = new MM.Perlin(MM.hashStr(wk.ref.id) + 9);
      const pts = MM.densify(wk.pts, 1.2), n = normals(pts), c = cumLen(pts), side = wk.ref.flip ? -1 : 1;
      const tot = c[c.length - 1];
      const off = (i, d) => [pts[i][0] + n[i][0] * side * d, pts[i][1] + n[i][1] * side * d];
      // ditch: short, disciplined ticks on the outer side, alternating long/short, darker & longer on SE faces
      let rest = 0.6, tick = 0;
      tap('worksDitch', wk);
      g.lineCap = 'butt';
      for (let i = 1; i < pts.length; i++) {
        const L = c[i] - c[i - 1];
        while (rest < L) {
          const t = rest / L, s = c[i - 1] + rest;
          const nx = n[i][0] * side, ny = n[i][1] * side, shade = (nx + ny) * SQ;
          const endFade = smoothstep(0, 5, s) * smoothstep(0, 5, tot - s);
          const len = V.works.len * (V.hand ? (0.58 + 0.54 * rnd()) : (tick++ & 1 ? 0.62 : 1)) * (1 + (V.hand ? 0.36 : 0.28) * shade) * (0.92 + 0.16 * rnd()) * (0.45 + 0.55 * endFade);
          const bx = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t + nx * 1.25, by = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t + ny * 1.25;
          const w0 = V.works.w * (1 + (V.hand ? 0.44 : 0.35) * shade) * (V.hand ? 0.85 + 0.3 * rnd() : 1);
          const jitterA = V.hand ? (rnd() - 0.5) * 0.22 : 0;
          const dnx = nx * Math.cos(jitterA) - ny * Math.sin(jitterA), dny = nx * Math.sin(jitterA) + ny * Math.cos(jitterA);
          for (let j = 0; j < 3; j++) {
            const f0 = j / 3, f1 = (j + 1) / 3;
            if (wet(bx + dnx * len * f1, by + dny * len * f1)) break;
            if (V.hand && j === 2 && rnd() < 0.22) break;
            g.lineWidth = Math.max(0.16, w0 * (1 - f0 * (V.hand ? 0.72 : 0.62)));
            g.strokeStyle = ink(V.works.a * (1 - (V.hand ? 0.58 : 0.45) * f0 * f0));
            g.beginPath(); g.moveTo(bx + dnx * len * f0, by + dny * len * f0); g.lineTo(bx + dnx * len * f1, by + dny * len * f1); g.stroke();
          }
          rest += V.works.sp * (1 + (rnd() - 0.5) * V.glacis.rand);
        }
        rest -= L;
      }
      g.lineCap = 'round';
      tap('worksCrest', wk);
      // parapet crest with burin pressure, heavier where it faces SE
      for (let i = 1; i < pts.length; i++) {
        const shade = (n[i][0] * side + n[i][1] * side) * SQ;
        const press = 0.86 + 0.28 * (0.5 + 0.5 * noise.noise(c[i] / 14, 1));
        g.lineWidth = V.crest * press * (1 + 0.22 * shade);
        g.strokeStyle = V.solid;
        const a = off(i - 1, V.tremor * 0.5 * noise.noise(c[i - 1] / 9, 4)), b = off(i, V.tremor * 0.5 * noise.noise(c[i] / 9, 4));
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      }
      // banquette: a fine line inside the parapet
      if (V.hand) {
        g.strokeStyle = ink(0.55); g.lineWidth = 0.4;
        for (let i = 1; i < pts.length; i++) {
          if (noise.noise(c[i] / 11, 23) > 0.32) continue;
          const a = off(i - 1, -1.9 + 0.25 * noise.noise(c[i - 1] / 9, 12)), b = off(i, -1.9 + 0.25 * noise.noise(c[i] / 9, 12));
          g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
        }
      } else {
        g.strokeStyle = ink(0.62); g.lineWidth = 0.42;
        g.beginPath();
        for (let i = 0; i < pts.length; i++) { const q = off(i, -1.9); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }
        g.stroke();
      }
    }
    g.restore();
  }

  /* ---------- 4. roads in layered passes ---------- */
  function drawRoads(plate, doc, dense, V, waterMask, wf) {
    const L = makeCanvas(W, H), g = L.getContext('2d');
    g.lineCap = 'round'; g.lineJoin = 'round';
    const items = dense.roads.map((rd, i) => ({ rd, sp: roadSpec(doc, rd, V), pts: handRoad(rd, 61 + i * 17, V.tremor * 0.7), seed: 811 + i * 37 }));
    const order = { track: 0, road: 1, main: 2 };
    items.sort((a, b) => order[a.sp.cls] - order[b.sp.cls]);
    const stroke = (pts, w) => { g.lineWidth = w; path(g, pts); g.stroke(); };
    // 1. paper halos for every road
    g.strokeStyle = PAPER;
    for (const it of items) stroke(it.pts, it.sp.outer + 2 * it.sp.halo);
    // 2. tracks: broken burin dashes (A) or one firm line + one finely dashed line (B)
    for (const it of items) {
      if (it.sp.cls !== 'track') continue;
      const rnd = MM.rng(it.seed), pts = MM.densify(it.pts, 1.2), c = cumLen(pts), n = normals(pts), T = V.road.track;
      // one offset line, alternating ink and gap lengths from dashFn(drawing)
      const run = (offset, dashFn, wMul) => {
        let draw = true, next = dashFn(true);
        g.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const q = [pts[i][0] + n[i][0] * offset, pts[i][1] + n[i][1] * offset];
          if (c[i] >= next) { draw = !draw; next = c[i] + dashFn(draw); if (draw) g.moveTo(q[0], q[1]); else g.lineTo(q[0], q[1]); continue; }
          if (draw && i) g.lineTo(q[0], q[1]); else g.moveTo(q[0], q[1]);
        }
        g.lineWidth = T.w * wMul; g.strokeStyle = ink(T.a); g.stroke();
      };
      if (V.key === 'A') run(0, (d) => d ? 2.6 + rnd() * 4.6 : 0.9 + rnd() * 1.3, 1.12);
      else if (V.hand) {
        // Hand-engraved Swiss track: one subtly breathing edge + one uneven broken dash edge (never sterile CAD rails).
        const half = it.sp.outer / 2 + 0.05;
        run(half, (d) => d ? 12 + rnd() * 24 : 0.7 + rnd() * 1.1, 0.96);
        run(-half, (d) => d ? 2.1 + rnd() * 2.4 : 1.1 + rnd() * 1.5, 0.88);
      } else {
        const half = it.sp.outer / 2 + 0.05;
        run(half, () => 1e9, 1);
        run(-half, (d) => d ? 2.3 + rnd() * 0.4 : 1.2 + rnd() * 0.25, 0.96);
      }
    }
    // 3. shadowed outer edges: the casing nudged towards the SE thickens only the SE bank
    const ribbons = items.filter((it) => it.sp.cls !== 'track');
    const casing = (it, dx, dy) => {
      const noise = new MM.Perlin(it.seed + 5), c = cumLen(it.pts);
      for (let i = 1; i < it.pts.length; i++) {
        const breath = 1 + (V.hand ? 0.28 : 0.16) * noise.noise(c[i] / 18, 3);
        const wMod = V.hand ? 1 + 0.07 * noise.noise(c[i] / 52, 11) : 1;
        g.lineWidth = it.sp.core * wMod + 2 * it.sp.edge * breath;
        g.beginPath(); g.moveTo(it.pts[i - 1][0] + dx, it.pts[i - 1][1] + dy); g.lineTo(it.pts[i][0] + dx, it.pts[i][1] + dy); g.stroke();
      }
    };
    g.strokeStyle = V.solid;
    for (const it of ribbons) if (it.sp.shadow) casing(it, it.sp.shadow * SQ, it.sp.shadow * SQ);
    // 4. primary dark edges
    for (const it of ribbons) casing(it, 0, 0);
    // 5. open paper ribbons last, across all roads at once, so junctions open with no seam
    g.strokeStyle = PAPER;
    if (V.hand) {
      for (const it of ribbons) {
        const noise = new MM.Perlin(it.seed + 5), c = cumLen(it.pts);
        for (let i = 1; i < it.pts.length; i++) {
          const wMod = 1 + 0.07 * noise.noise(c[i] / 52, 11);
          g.lineWidth = it.sp.core * wMod;
          g.beginPath(); g.moveTo(it.pts[i - 1][0], it.pts[i - 1][1]); g.lineTo(it.pts[i][0], it.pts[i][1]); g.stroke();
        }
      }
    } else {
      for (const it of ribbons) stroke(it.pts, it.sp.core);
    }
    // roads do not run over water: the crossing's own mark (bridge, ford, railroad) carries them
    g.globalCompositeOperation = 'destination-out';
    g.drawImage(waterMask, wf.ox, wf.oy);
    tap('roadItems', { items, waterMask, wf });
    plate.getContext('2d').drawImage(L, 0, 0);
    return items;
  }

  /* ---------- 5. crossings ---------- */
  function drawCrossings(g, doc, dense, V, wetStrict) {
    const list = MM.bridges(doc, dense);
    g.save();
    g.lineCap = 'butt'; g.lineJoin = 'miter';
    for (const b of list) {
      // measure the real wet stretch of the engraved water along the deck, and centre the deck on it
      const dx = Math.cos(b.ang), dy = Math.sin(b.ang);
      let t0 = null;
      for (let r = 0; r < 26 && t0 === null; r += 0.5) for (const s of [r, -r]) if (wetStrict(b.x + dx * s, b.y + dy * s)) { t0 = s; break; }
      if (t0 === null) t0 = 0;
      let a = t0, z = t0;
      while (a > t0 - 90 && wetStrict(b.x + dx * (a - 0.5), b.y + dy * (a - 0.5))) a -= 0.5;
      while (z < t0 + 90 && wetStrict(b.x + dx * (z + 0.5), b.y + dy * (z + 0.5))) z += 0.5;
      const span = Math.max(z - a, 2.5), cx = b.x + dx * (a + z) / 2, cy = b.y + dy * (a + z) / 2;
      // the road this crossing carries (nearest centreline)
      let rd = null, bd = Infinity;
      for (const r of dense.roads) { const q = MM.nearestOnPath(r.pts, cx, cy); if (q && q.d < bd) { bd = q.d; rd = r; } }
      const sp = rd && bd < 8 ? roadSpec(doc, rd, V) : { outer: doc.style.roadWidth * S, cls: 'road' };
      const T = Math.max(sp.outer, 3.0) + 0.8, Ld = span + 4.2, pw = V.parapet * (sp.cls === 'main' ? 1.08 : sp.cls === 'track' ? 0.82 : 1);
      g.save();
      g.translate(cx, cy); g.rotate(b.ang);
      // parapet exposure: the +y side's normal in world space is (-sin, cos); SE-facing parapets carry the shadow
      const shadeP = (-Math.sin(b.ang) + Math.cos(b.ang)) * SQ;
      const pwS = (side) => pw * (1 + 0.45 * Math.max(0, side * shadeP) - 0.1 * Math.max(0, -side * shadeP));
      if (b.kind === 'ford') {
        // no deck: two crisp broken lines step across the water-lining, which stays visible between them
        const F = span + 4.4, Tf = Math.max(T, 4.4) + 1.6;
        for (const side of [-1, 1]) {
          const y = side * Tf / 2;
          g.strokeStyle = PAPER; g.lineWidth = 2.1;
          g.beginPath(); g.moveTo(-F / 2, y); g.lineTo(F / 2, y); g.stroke();
          g.strokeStyle = ink(0.97); g.lineWidth = (V.key === 'A' ? 0.92 : 1.08) * (1 + 0.3 * Math.max(0, side * shadeP));
          g.beginPath();
          for (let x = -F / 2 + 0.3; x < F / 2; x += 2.3) { g.moveTo(x, y); g.lineTo(Math.min(F / 2, x + 1.15), y); }
          g.stroke();
        }
        // the wading line: faint stepping marks down the middle of the ford
        g.fillStyle = ink(0.8);
        for (let x = -F / 2 + 1.5; x < F / 2 - 1; x += 2.9) { g.beginPath(); g.arc(x, 0, 0.5, 0, 7); g.fill(); }
      } else if (b.kind === 'railroad') {
        const Tr = Math.max(T, 4.6);
        g.fillStyle = PAPER; g.fillRect(-Ld / 2 - 0.6, -Tr / 2 - 0.9, Ld + 1.2, Tr + 1.8);
        tap('deck', { x: cx, y: cy, ang: b.ang, rect: [-Ld / 2 - 0.6, -Tr / 2 - 0.9, Ld + 1.2, Tr + 1.8] });
        // tight cross-ties between the girders
        g.strokeStyle = ink(0.78); g.lineWidth = 0.42;
        g.beginPath();
        for (let x = -Ld / 2 + 0.9; x < Ld / 2 - 0.4; x += 1.5) { g.moveTo(x, -Tr / 2 + 0.75); g.lineTo(x, Tr / 2 - 0.75); }
        g.stroke();
        // twin rails, then the girder sides
        g.strokeStyle = V.solid; g.lineWidth = 0.55;
        for (const y of [-1.0, 1.0]) { g.beginPath(); g.moveTo(-Ld / 2, y); g.lineTo(Ld / 2, y); g.stroke(); }
        for (const side of [-1, 1]) { g.lineWidth = pwS(side) * 0.8; g.beginPath(); g.moveTo(-Ld / 2, side * Tr / 2); g.lineTo(Ld / 2, side * Tr / 2); g.stroke(); }
        // heavier masonry abutments on both banks, and slim piers
        g.fillStyle = V.solid;
        for (const e of [-1, 1]) g.fillRect(e > 0 ? Ld / 2 - 0.4 : -Ld / 2 - 1.4, -Tr / 2 - 1.5, 1.8, Tr + 3.0);
        const np = Math.floor(span / 11);
        for (let i = 1; i <= np; i++) { const x = -Ld / 2 + (i * Ld) / (np + 1); g.fillRect(x - 0.55, -Tr / 2 - 1.1, 1.1, 1.1); g.fillRect(x - 0.55, Tr / 2, 1.1, 1.1); }
      } else {
        // stone bridge: open paper deck, bold masonry parapets, flared wing walls gripping both banks (>===<)
        g.fillStyle = PAPER; g.fillRect(-Ld / 2 - 0.4, -T / 2 - 0.7, Ld + 0.8, T + 1.4);
        tap('deck', { x: cx, y: cy, ang: b.ang, rect: [-Ld / 2 - 0.4, -T / 2 - 0.7, Ld + 0.8, T + 1.4] });
        const wing = 3.3 + T * 0.18;
        for (const side of [-1, 1]) {
          g.strokeStyle = V.solid; g.lineWidth = pwS(side);
          g.beginPath();
          g.moveTo(-Ld / 2 - wing, side * (T / 2 + wing * 0.8));
          g.lineTo(-Ld / 2, side * T / 2);
          g.lineTo(Ld / 2, side * T / 2);
          g.lineTo(Ld / 2 + wing, side * (T / 2 + wing * 0.8));
          g.stroke();
        }
        // cutwaters on the piers of a long bridge
        const np = Math.floor(span / 12);
        g.fillStyle = V.solid;
        for (let i = 1; i <= np; i++) {
          const x = -Ld / 2 + (i * Ld) / (np + 1);
          for (const side of [-1, 1]) {
            g.beginPath(); g.moveTo(x - 1.0, side * T / 2); g.lineTo(x, side * (T / 2 + 1.7)); g.lineTo(x + 1.0, side * T / 2); g.closePath(); g.fill();
          }
        }
      }
      g.restore();
      b.cx = cx; b.cy = cy; b.span = span;
    }
    g.restore();
    return list;
  }

  /* ---------- 6. settlements: yards, buildings, walls ---------- */
  function nearestRoad(dense, x, y) {
    let best = null;
    for (const rd of dense.roads) { const q = MM.nearestOnPath(rd.pts, x, y); if (q && (!best || q.d < best.d)) best = q; }
    return best;
  }
  // garden/yard plots behind village houses and lone farms (map units), kept off roads and water
  function yardPlots(doc, dense, tws, gms) {
    const plots = [];
    for (const { town, tw } of tws) {
      if (MM.settlementTier(town) !== 'village' || tw.walls !== 'none') continue;
      const rnd = MM.rng((town.seed >>> 0) + 5);
      for (const b of tw.buildings) {
        const q = nearestRoad(dense, b.x, b.y);
        const nx = -Math.sin(b.ang), ny = Math.cos(b.ang);
        const s = q ? (Math.sign((b.x - q.x) * nx + (b.y - q.y) * ny) || 1) : 1;
        const depth = 5.5 + rnd() * 4.5, wide = b.w + 2.2 + rnd() * 2.6;
        const v0 = -s * (b.h / 2 + 0.6), v1 = s * (b.h / 2 + depth);
        const c = Math.cos(b.ang), sn = Math.sin(b.ang), u0 = -wide / 2 + (rnd() - 0.5) * 1.4, u1 = wide / 2 + (rnd() - 0.5) * 1.4;
        const P = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([u, v]) => [b.x + u * c - v * sn, b.y + u * sn + v * c]);
        plots.push({ P, back: [P[2], P[3]], sides: [[P[1], P[2]], [P[0], P[3]]] });
      }
    }
    for (const { h, gm } of gms) {
      const rnd = MM.rng(MM.hashStr(h.id) + 3);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const r of gm.rects) { x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[0] + r[2]); y1 = Math.max(y1, r[1] + r[3]); }
      const depth = 6 + rnd() * 4;
      const rr = [x0 - 2.4, y0 - 1.6, x1 - x0 + 4.8, y1 - y0 + 1.6 + depth];
      const P = houseWorld(gm, rr);
      plots.push({ P, sides: [] });
      // a second, smaller garden beside the farm
      const g2 = [x1 + 2.4, y0 + 1.5, 5 + rnd() * 3, y1 - y0 + depth - 1.5];
      plots.push({ P: houseWorld(gm, g2), sides: [] });
    }
    return plots;
  }
  // Yards: the crisp rectilinear outline of the union of all plots (stroke every plot at double width, then
  // erase every plot's interior), trimmed off roads and water, with plot divisions and a sparse garden stipple.
  function drawYards(g, plots, footprints, V, seed, erase) {
    if (!plots.length) return;
    const rnd = MM.rng(seed + 77), noise = new MM.Perlin(seed + 78);
    const M = makeCanvas(W, H), m = M.getContext('2d', { willReadFrequently: true });
    m.fillStyle = '#fff';
    for (const p of plots) { path(m, p.P, true); m.fill(); }
    m.globalCompositeOperation = 'destination-out'; erase(m);
    const md = m.getImageData(0, 0, W, H).data;
    const inside = (x, y) => x >= 0 && y >= 0 && x < W && y < H && md[((y | 0) * W + (x | 0)) * 4 + 3] > 150;
    const inHouse = (px, py) => footprints.some((P) => inPoly(P, px, py) || polyEdgeDist(P, px, py) < 0.9);
    // paper inside the yards (knocks out furrows and stray hachure tips)
    const Pp = makeCanvas(W, H), pp = Pp.getContext('2d');
    pp.fillStyle = PAPER; pp.fillRect(0, 0, W, H);
    pp.globalCompositeOperation = 'destination-in'; pp.drawImage(M, 0, 0);
    g.drawImage(Pp, 0, 0);
    // Pass 04B: crisp rectilinear broken hedgerow compound (zero overlapping interior boxes, zero rounded bubbles!)
    if (V.hand) {
      // Trace crisp outer union boundary via double-stroke minus interior (keeping authentic 90° wall/hedge corners!)
      const O = makeCanvas(W, H), o = O.getContext('2d');
      o.lineJoin = 'miter'; o.lineCap = 'round';
      for (const p of plots) {
        const ring = MM.densify([...p.P, p.P[0]], 1.4), nr = normals(ring), c = cumLen(ring);
        for (let i = 1; i < ring.length; i++) {
          // Organic dry-burin breaks so walls/hedges feel hand-drawn and never trap houses in solid boxes
          if (noise.noise(ring[i][0] / 8.5, ring[i][1] / 8.5) > 0.16) continue;
          const d0 = 0.28 * noise.noise(c[i - 1] / 9, 40), d1 = 0.28 * noise.noise(c[i] / 9, 40);
          const press = 0.72 + 0.50 * (0.5 + 0.5 * noise.noise(c[i] / 12, 7));
          o.lineWidth = 2 * (V.hedge.w * 0.92 * press);
          o.strokeStyle = ink(V.hedge.a * 0.92 * (0.74 + 0.26 * press));
          o.beginPath();
          o.moveTo(ring[i - 1][0] + nr[i - 1][0] * d0, ring[i - 1][1] + nr[i - 1][1] * d0);
          o.lineTo(ring[i][0] + nr[i][0] * d1, ring[i][1] + nr[i][1] * d1);
          o.stroke();
        }
      }
      // Erase all interiors & road corridors -> clean unified outer compound walls only (zero overlapping Post-it edges!)
      o.globalCompositeOperation = 'destination-out';
      o.fillStyle = '#000';
      for (const p of plots) { path(o, p.P, true); o.fill(); }
      erase(o);
      g.drawImage(O, 0, 0);

      // Add delicate garden hedge shrubs along the outer perimeter + sparse garden stipple & miniature garden bushes inside
      g.save();
      g.lineCap = 'round';
      const od = o.getImageData(0, 0, W, H).data;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of plots) for (const [px, py] of p.P) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); }
      const n = (x1 - x0) * (y1 - y0) * V.stipple;
      for (let i = 0; i < n; i++) {
        const px = x0 + rnd() * (x1 - x0), py = y0 + rnd() * (y1 - y0);
        if (!inside(px, py) || inHouse(px, py) || noise.noise(px / 9, py / 9) < -0.18) continue;
        if (!inside(px + 1.3, py) || !inside(px - 1.3, py) || !inside(px, py + 1.3) || !inside(px, py - 1.3)) continue;
        if (rnd() < 0.08 && !footprints.some((P) => polyEdgeDist(P, px, py) < 2.2)) {
          // Miniature backyard garden bush / fruit tree (like Ter la Haye / Hottingen)
          const r = 1.05 + rnd() * 0.75;
          g.fillStyle = PAPER; g.beginPath(); g.arc(px, py, r, 0, 7); g.fill();
          g.strokeStyle = ink(0.72); g.lineWidth = 0.45;
          g.beginPath(); g.arc(px, py, r, 2.5 + rnd() * 0.7, 6.2 + rnd() * 0.5); g.stroke();
          g.beginPath(); g.moveTo(px + 0.35, py + r + 0.15); g.lineTo(px + r + 1.0, py + r + 0.25); g.stroke();
        } else {
          g.fillStyle = ink(0.54);
          g.beginPath(); g.arc(px, py, 0.28 + 0.14 * rnd(), 0, 7); g.fill();
        }
      }
      // Subtle shrub flecks clinging to outer wall edges (sampled from O's surviving wall pixels)
      for (let i = 0; i < 160; i++) {
        const px = x0 - 2 + rnd() * (x1 - x0 + 4), py = y0 - 2 + rnd() * (y1 - y0 + 4);
        if (px < 1 || py < 1 || px >= W - 1 || py >= H - 1) continue;
        if (od[((py | 0) * W + (px | 0)) * 4 + 3] < 60) continue;
        if (inHouse(px, py)) continue;
        const r = 0.75 + rnd() * 0.65;
        g.strokeStyle = ink(0.62); g.lineWidth = 0.44;
        g.beginPath(); g.arc(px, py, r, 2.4 + rnd(), 6.0 + rnd() * 0.5); g.stroke();
      }
      g.restore();
      return;
    }
    // sparse garden stipple
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of plots) for (const [px, py] of p.P) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); }
    g.save();
    g.fillStyle = ink(0.62);
    const n = (x1 - x0) * (y1 - y0) * V.stipple;
    for (let i = 0; i < n; i++) {
      const px = x0 + rnd() * (x1 - x0), py = y0 + rnd() * (y1 - y0);
      if (!inside(px, py) || inHouse(px, py) || noise.noise(px / 7, py / 7) < -0.12) continue;
      if (!inside(px + 1.2, py) || !inside(px - 1.2, py) || !inside(px, py + 1.2) || !inside(px, py - 1.2)) continue;
      g.beginPath(); g.arc(px, py, 0.3 + 0.14 * rnd(), 0, 7); g.fill();
    }
    // plot divisions: short hedges between neighbouring gardens
    g.strokeStyle = ink(V.hedge.a * 0.8); g.lineWidth = V.hedge.w * 0.8; g.lineCap = 'butt';
    for (const p of plots) for (const [a, b] of p.sides) {
      g.beginPath();
      let open = false;
      for (const q of MM.densify([a, b], 0.7)) {
        const ok = inside(q[0], q[1]) && !inHouse(q[0], q[1]) && polyEdgeDist(p.P, q[0], q[1]) > -1;
        if (ok) { open ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); open = true; } else open = false;
      }
      g.stroke();
    }
    g.restore();
    // the enclosure walls / hedges: crisp, rectilinear, with a faint tremor in weight and the odd break
    const O = makeCanvas(W, H), o = O.getContext('2d');
    o.lineJoin = 'miter'; o.lineCap = 'butt';
    o.strokeStyle = ink(Math.min(1, V.hedge.a + 0.16));
    for (const p of plots) {
      const ring = MM.densify([...p.P, p.P[0]], 1.4), nr = normals(ring), c = cumLen(ring);
      o.lineWidth = 2 * (V.hedge.w + 0.05);
      o.setLineDash(V.key === 'A' ? [7 + rnd() * 9, 0.9 + rnd() * 0.6] : [18 + rnd() * 14, 0.8]);
      o.beginPath();
      ring.forEach((q, i) => {
        const d = V.tremor * 0.4 * noise.noise(c[i] / 6, 40 + q[0] / 50);
        const x = q[0] + nr[i][0] * d, y = q[1] + nr[i][1] * d;
        i ? o.lineTo(x, y) : o.moveTo(x, y);
      });
      o.stroke();
    }
    o.setLineDash([]);
    o.globalCompositeOperation = 'destination-out';
    o.fillStyle = '#000';
    for (const p of plots) { path(o, p.P, true); o.fill(); }
    erase(o);
    g.drawImage(O, 0, 0);
  }
  // a roof outline with Hachure's slight corner irregularity (kept inside the footprint)
  function roofPath(g, x, y, w, h, rnd) {
    const d = Math.min(w, h) * 0.08;
    g.moveTo(x + rnd() * d, y + rnd() * d);
    g.lineTo(x + w - rnd() * d, y + rnd() * d);
    g.lineTo(x + w - rnd() * d, y + h - rnd() * d);
    g.lineTo(x + rnd() * d, y + h - rnd() * d);
    g.closePath();
  }
  // buildings: SE cast shadow, then solid ink (small houses, farms, all of B) or hatched blocks (A, larger town blocks)
  function drawBuilding(g, V, rects, transform, rnd, big) {
    const jitter = Math.floor(rnd() * 1e9);
    if (TAP) { g.save(); transform(0, 0); const m = g.getTransform(); g.restore(); tap('roof', { rects, jitter, big, solid: !(V.hatchBlocks && big), m: [m.a, m.b, m.c, m.d, m.e, m.f] }); }
    // every pass traces the identical irregular outline
    const shapes = (dx, dy) => {
      const r = MM.rng(jitter);
      g.save(); transform(dx, dy); g.beginPath();
      for (const q of rects) roofPath(g, q[0], q[1], q[2], q[3], r);
      g.restore();
    };
    // shadow: same outline nudged towards the SE
    g.save();
    g.fillStyle = ink(V.key === 'A' ? 0.26 : 0.36);
    const sh = V.key === 'A' ? 0.6 : 0.75;
    shapes(sh, sh); g.fill();
    g.restore();
    if (V.hatchBlocks && big) {
      g.save();
      g.fillStyle = PAPER; shapes(0, 0); g.fill();
      shapes(0, 0); g.clip();
      g.strokeStyle = ink(0.95); g.lineWidth = 0.5;
      g.beginPath();
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const r of rects) { x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[0] + r[2]); y1 = Math.max(y1, r[1] + r[3]); }
      g.save(); transform(0, 0);
      for (let k = x0 - (y1 - y0); k < x1; k += 1.15) { g.moveTo(k, y1); g.lineTo(k + (y1 - y0), y0); }
      g.restore();
      g.stroke();
      g.restore();
      g.save(); g.strokeStyle = V.solid; g.lineWidth = 0.75; shapes(0, 0); g.stroke(); g.restore();
    } else {
      g.save(); g.fillStyle = V.solid; shapes(0, 0); g.fill();
      if (V.key === 'B') { g.strokeStyle = V.solid; g.lineWidth = 0.3; g.stroke(); }
      g.restore();
    }
  }

  /* ---------- overlay ---------- */
  function drawOverlay(g, doc, dense, tws, gms, bridges) {
    g.save();
    for (const [q, r] of MM.Hex.cover(doc, 2)) {
      const [x, y] = MM.Hex.center(q, r, doc), h = doc.hexes[MM.Hex.key(q, r)];
      path(g, MM.Hex.corners(x, y, S), true);
      g.strokeStyle = h && h.t === 'forest' ? '#a3442e88' : '#65492440'; g.lineWidth = 0.6; g.stroke();
      if (h && h.e) { g.fillStyle = '#7b321caa'; g.font = 'bold 10px Georgia'; g.textAlign = 'center'; g.fillText(h.e, x, y + 3); }
    }
    g.setLineDash([3, 2]);
    for (const p of doc.parcels) { path(g, p.pts, true); g.strokeStyle = '#8a3fa8cc'; g.lineWidth = 1; g.stroke(); }
    g.setLineDash([]);
    const col = { main: '#c0392bdd', road: '#d68910dd', track: '#7d6608dd' };
    for (const rd of dense.roads) { path(g, rd.pts); g.strokeStyle = col[rd.ref.cls || 'road']; g.lineWidth = 1.2; g.stroke(); }
    for (const rv of dense.rivers) { path(g, rv.pts); g.strokeStyle = rv.ref.canal ? '#6e2c8acc' : '#1b649ccc'; g.lineWidth = 1; g.stroke(); }
    for (const w of dense.works) { path(g, w.pts); g.strokeStyle = '#117a65dd'; g.lineWidth = 1.3; g.stroke(); }
    for (const f of doc.forts) {
      const fg = MM.fortGeometry(f, S);
      path(g, fg.main, true); g.strokeStyle = '#117a65dd'; g.lineWidth = 1.2; g.stroke();
      for (const ow of fg.outworks) { path(g, ow, true); g.stroke(); }
      for (const b of fg.buildings) { path(g, boxPts(b), true); g.strokeStyle = '#c0392bcc'; g.stroke(); }
    }
    for (const { tw } of tws) {
      if (tw.poly) { path(g, tw.poly, true); g.strokeStyle = '#117a65dd'; g.lineWidth = 1.2; g.stroke(); }
      for (const b of tw.buildings) for (const r of buildingRects(b)) { path(g, boxPts(r), true); g.strokeStyle = '#c0392bcc'; g.lineWidth = 0.8; g.stroke(); }
    }
    for (const { gm } of gms) for (const r of gm.rects) { path(g, houseWorld(gm, r), true); g.strokeStyle = '#c0392bcc'; g.lineWidth = 0.8; g.stroke(); }
    g.font = 'bold 9px system-ui'; g.textAlign = 'center';
    for (const b of bridges) {
      const x = b.cx ?? b.x, y = b.cy ?? b.y;
      g.beginPath(); g.arc(x, y, 7, 0, 7); g.strokeStyle = '#1b649c'; g.lineWidth = 1.2; g.stroke();
      g.fillStyle = '#1b649c'; g.fillText(b.kind, x, y - 10);
    }
    g.restore();
  }

  /* ---------- the plate ---------- */
  function features(plate, sceneIndex, variant, showOverlay = false, tapFn = null) {
    TAP = tapFn;
    try { return plateDraw(plate, sceneIndex, variant, showOverlay); } finally { TAP = null; }
  }
  function plateDraw(plate, sceneIndex, variant, showOverlay) {
    const V = VARIANTS[variant] || VARIANTS[0];
    plate.width = W; plate.height = H;
    const g = plate.getContext('2d', { willReadFrequently: true });
    const { doc, seed, title } = buildScene(sceneIndex);
    const dense = MM.densePaths(doc);
    const scene = waterScene(doc, seed);
    const wf = I.buildWaterFields(scene, true);
    const mf = I.buildMarshField(scene, wf);
    const water = at(wf, wf.F);

    // settlements, lone farms and works: geometry first, so relief and trees can clear round them
    const tws = doc.towns.map((town) => ({ town, tw: MM._render.townWalls(town, doc, dense) }));
    const gms = doc.houses.map((h) => ({ h, gm: MM.housePlace(h, doc, dense) }));
    const footprints = [];
    for (const { tw } of tws) for (const b of tw.buildings) for (const r of buildingRects(b)) footprints.push(boxPts(r));
    for (const { gm } of gms) for (const r of gm.rects) footprints.push(houseWorld(gm, r));
    const forts = doc.forts.map((f) => ({ f, fg: MM.fortGeometry(f, S) }));
    const plots = yardPlots(doc, dense, tws, gms);

    // engraved-water mask (lakes/rivers in the field, brooks and canals as lines)
    const narrow = [];
    for (const rv of wf.denseRivers) for (let i = 0; i < rv.pts.length - 1; i++) {
      const w = (rv.widths[i] + rv.widths[i + 1]) / 2;
      if (w < 4.7) narrow.push([rv.pts[i], rv.pts[i + 1], w]);
    }
    const wetLines = raster(wf, (x) => {
      for (const [a, b, w] of narrow) { x.lineWidth = Math.max(1.6, w + 0.6); x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); }
      for (const rv of wf.denseCanals) { x.lineWidth = rv.full + 2.6; path(x, rv.pts); x.stroke(); }
    });
    const wetL = at(wf, wetLines);
    const wetStrict = (x, y) => water(x, y) > 0.5 || wetL(x, y) > 0.5;
    const waterMask = makeCanvas(wf.gw, wf.gh);
    {
      const x = waterMask.getContext('2d'), img = x.createImageData(wf.gw, wf.gh);
      for (let i = 0; i < wf.F.length; i++) img.data[i * 4 + 3] = 255 * Math.max(smoothstep(0.42, 0.6, wf.F[i]), wetLines[i]);
      x.putImageData(img, 0, 0);
    }

    const fortPolys = forts.map(({ f, fg }) => ({ polys: [fg.main, ...fg.outworks], f, fg }));
    const townWorks = tws.filter(({ tw }) => tw.poly && tw.walls !== 'none');
    const FORT = { ditch: 4.2, glacis: 13 }, BASTION = { ditch: 3.0, glacis: 7 }, CURTAIN = { ditch: 1.5, glacis: 3.6 };

    // clearance for relief and woods: road corridors, works, forts & glacis, buildings & yards, canals
    const clear = raster(wf, (x) => {
      for (const rd of dense.roads) { const sp = roadSpec(doc, rd, V); x.lineWidth = sp.outer + 2 * sp.halo + 1.6; path(x, rd.pts); x.stroke(); }
      for (const { polys } of fortPolys) for (const P of polys) { x.lineWidth = 2 * (FORT.ditch + FORT.glacis + 1.5); path(x, P, true); x.stroke(); x.fill(); }
      for (const { tw } of townWorks) { const o = tw.walls === 'bastion' ? BASTION : CURTAIN; x.lineWidth = 2 * (o.ditch + o.glacis + 1.5); path(x, tw.poly, true); x.stroke(); x.fill(); }
      for (const w of dense.works) { x.lineWidth = 15; path(x, w.pts); x.stroke(); }
      for (const P of footprints) { x.lineWidth = 2.5; path(x, P, true); x.fill(); x.stroke(); }
      for (const p of plots) { path(x, p.P, true); x.fill(); }
      for (const rv of wf.denseCanals) { x.lineWidth = rv.full + 9; path(x, rv.pts); x.stroke(); }
    }, 1.2);
    const clr = at(wf, clear);
    const treeBlock = raster(wf, (x) => {
      x.lineWidth = 5;
      for (const p of doc.parcels) { path(x, p.pts, true); x.fill(); x.stroke(); }
      for (const { tw } of tws) if (tw.buildings.length) {
        let cx = 0, cy = 0;
        for (const b of tw.buildings) { cx += b.x; cy += b.y; }
        cx /= tw.buildings.length; cy /= tw.buildings.length;
        let r = 0;
        for (const b of tw.buildings) r = Math.max(r, Math.hypot(b.x - cx, b.y - cy) + b.w);
        x.beginPath(); x.arc(cx, cy, r + 4, 0, 7); x.fill();
      }
    });
    const tb = at(wf, treeBlock);
    const marsh = mf ? at(mf, mf.M) : () => 0;

    tap('fields', { doc, dense, scene, wf, mf, wetLines, waterMask, tws, gms, forts, plots, townWorks, footprints });
    tap('relief');
    // 1. Pass 01B relief, cleared from water, marsh, roads and the man-made footprint
    I.drawRelief(g, scene.cells, seed, (x, y) => Math.max(water(x, y), wetL(x, y), marsh(x, y) * 0.85, clr(x, y)));
    // 2. field parcels, under everything else
    drawParcels(g, doc, V);
    // 3. Pass 03B marsh and hand-engraved water
    tap('water');
    I.drawMarsh(g, mf, wf, 3, seed);
    I.drawWaterBodies(g, wf, 3, seed);
    I.drawBrooks(g, wf, 3);
    I.drawCanals(g, wf, 3);
    // 4. Pass 02C Fine woodland, kept out of water, roads, works, parcels and villages
    const forestCells = scene.cells.filter((c) => c.t === 'forest');
    tap('woods');
    I.drawWoods(g, forestCells, seed, (x, y) => water(x, y) > 0.14 || wetL(x, y) > 0.2 || marsh(x, y) > 0.35 || clr(x, y) > 0.12 || tb(x, y) > 0.1);
    // 5. fortifications and fieldworks, before the roads so gates open where a road passes
    const wetAny = (x, y) => water(x, y) > 0.3 || wetL(x, y) > 0.3;
    for (const { polys, f, fg } of fortPolys) {
      const o = { ditch: FORT.ditch, glacis: FORT.glacis, wMul: 1, shadeLen: 0.2, minGap: 1.05, counterscarp: 0.58, scarp: V.scarp, smooth: 2.2 };
      fortify(g, polys, o, V, wetAny, MM.hashStr(f.id) + 7);
      parade(g, fg.main, { insets: [[2.4, 0.72, 0.5], [3.9, 0.4, 0.36]], ground: 'stipple', clear: 5.2 }, V, MM.hashStr(f.id) + 9);
      for (const P of fg.outworks) parade(g, P, { insets: [[1.8, 0.55, 0.4]], ground: 'none', clear: 9 }, V, 3);
    }
    for (const { town, tw } of townWorks) {
      const bastion = tw.walls === 'bastion', stone = town.rampart === 'stone';
      const base = bastion ? BASTION : CURTAIN;
      const o = { ditch: base.ditch, glacis: base.glacis * (stone ? 0.8 : 1), wMul: bastion ? 0.88 : 0.8, shadeLen: 0.22, minGap: 1.0, counterscarp: bastion ? 0.5 : 0, scarp: V.scarp * (bastion ? 0.95 : 0.85), spMul: 0.9, smooth: 3.2 };
      fortify(g, [tw.poly], o, V, wetAny, (town.seed >>> 0) + 101);
      parade(g, tw.poly, { insets: bastion ? [[1.9, 0.58, 0.42]] : [[1.4, 0.5, 0.36]], ground: town.ground || 'none', clear: 3.2 }, V, (town.seed >>> 0) + 7);
      if (!bastion) {
        tap('towers');
        // curtain-wall towers at the corners
        g.fillStyle = V.solid;
        for (const [x, y] of tw.poly) { g.beginPath(); g.arc(x, y, 1.55, 0, 7); g.fill(); }
      }
    }
    drawWorks(g, dense, V, wetAny);
    // 6. roads, layered across every road at once, kept off water
    tap('roads');
    drawRoads(plate, doc, dense, V, waterMask, wf);
    // gate piers where a road passes a town wall or a fort trace
    g.save(); g.fillStyle = V.solid;
    const gatePolys = townWorks.map(({ tw }) => tw.poly).concat(forts.map(({ fg }) => fg.main));
    for (const P of gatePolys) for (const rd of dense.roads) {
      const sp = roadSpec(doc, rd, V);
      for (let j = 0; j < rd.pts.length - 1; j++) for (let i = 0; i < P.length; i++) {
        const hit = segX(rd.pts[j], rd.pts[j + 1], P[i], P[(i + 1) % P.length]);
        if (!hit) continue;
        const ang = Math.atan2(rd.pts[j + 1][1] - rd.pts[j][1], rd.pts[j + 1][0] - rd.pts[j][0]), nx = -Math.sin(ang), ny = Math.cos(ang);
        for (const s of [-1, 1]) {
          const px = hit[0] + nx * s * (sp.outer / 2 + sp.halo + 0.9), py = hit[1] + ny * s * (sp.outer / 2 + sp.halo + 0.9);
          g.save(); g.translate(px, py); g.rotate(ang); g.fillRect(-1.3, -1.1, 2.6, 2.2); g.restore();
        }
      }
    }
    g.restore();
    // 7. crossings over the engraved water
    tap('crossings');
    const bridges = drawCrossings(g, doc, dense, V, wetStrict);
    // 8. yards and gardens, then buildings on top
    tap('yards');
    drawYards(g, plots, footprints, V, seed, (x) => {
      x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#000';
      for (const rd of dense.roads) { const sp = roadSpec(doc, rd, V); x.lineWidth = sp.outer + 2 * sp.halo + 1.4; path(x, rd.pts); x.stroke(); }
      x.drawImage(waterMask, wf.ox, wf.oy);
      x.lineWidth = 7;
      for (const rv of wf.denseCanals) { path(x, rv.pts); x.stroke(); }
    });
    for (const { f, fg } of forts) {
      const rnd = MM.rng(MM.hashStr(f.id) + 1);
      for (const b of fg.buildings) {
        drawBuilding(g, V, [[-b.w / 2, -b.h / 2, b.w, b.h]], (dx, dy) => { g.translate(b.x + dx, b.y + dy); g.rotate(b.ang); }, rnd, !!V.hand);
      }
    }
    for (const { town, tw } of tws) {
      const rnd = MM.rng((town.seed >>> 0) + 17), tier = MM.settlementTier(town);
      for (const b of tw.buildings) {
        const rects = [[-b.w / 2, -b.h / 2, b.w, b.h]];
        if (b.L) rects.push([b.L.dx - b.L.w / 2, b.L.dy - b.L.h / 2 - b.h * 0.1, b.L.w, b.L.h]);
        const big = tier !== 'village';
        drawBuilding(g, V, rects, (dx, dy) => { g.translate(b.x + dx, b.y + dy); g.rotate(b.ang); }, rnd, big);
      }
    }
    for (const { h, gm } of gms) {
      const rnd = MM.rng(MM.hashStr(h.id) + doc.seed);
      // lone buildings honour gm.flip: ctx.scale(1, gm.flip)
      drawBuilding(g, V, gm.rects, (dx, dy) => { g.translate(gm.x + dx, gm.y + dy); g.rotate(gm.ang); g.scale(1, gm.flip); }, rnd, false);
    }

    tap('end');
    if (showOverlay) drawOverlay(g, doc, dense, tws, gms, bridges);
    return title;
  }

  features.SCENES = [
    '01 · Crossroads village & parcels',
    '02 · River crossings & fortified town',
    '03 · Vauban fort & fieldworks',
    '04 · Combined Rivoli scene'
  ];
  features.VARIANTS = VARIANTS.map((v) => v.name);
  features._buildScene = buildScene;
  features._internals = Object.freeze({ VARIANTS, roadSpec, buildingRects, houseWorld, boxPts, path, roofPath });

  if (typeof window !== 'undefined') window.features = features;
  if (typeof module !== 'undefined') module.exports = features;
})();
