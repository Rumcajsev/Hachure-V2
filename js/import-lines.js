/* Rivers from OpenStreetMap -> the map, in stages, like land cover and elevation (js/import.js). No DOM, so Node can
   use it too (load it after hex.js, geo.js, util.js and import.js).

     1. raw: the OSM ways from OpenFreeMap (MM.Osm.riversRoads), view-only, cut at every tile edge;
     2. lines (doc.lines, saved with the map): the water ways joined back into whole rivers, cut to the map plus a
        quarter hex, lightly simplified. Still in OSM terms (river, canal, stream, ditch, drain) with their names, and
        in the direction the water flows;
     3. rule: rivers. Each kind gets a width (or is left out), and each river either follows the hex edges (the run of
        edges closest to the real river) or keeps its real course. Writes doc.rivers, as one undo step.

   doc.lines = { source, read, osm: 'YYYY-MM-DD' (OSM data date), at, mph, orient (see MM.Import.stale),
                 freedom: how freely rivers along hex edges may leave them, 0–1, or null (FREEDOM),
                 lines: [{ t: kind, n: name (when it has one), p: [x0, y0, x1, y1, …] map units, upstream first }] }
   Extend map moves the points and at.q / at.r (MM.shiftContent). */
(function () {
  const MM = window.MM;
  const Hex = MM.Hex, SQ3 = Math.sqrt(3);

  const WATER = ['river', 'canal', 'stream', 'ditch', 'drain'];
  // 4 cartographic road tiers grouping OpenStreetMap highway classes
  const ROAD_TIERS = {
    main: ['motorway', 'trunk', 'primary'],
    regional: ['secondary', 'tertiary'],
    local: ['unclassified'],
    track: ['track', 'path', 'service'],
  };
  const ROAD_DEFAULTS = { main: 'main', regional: 'road', local: 'road', track: 'track' };
  const roadTier = (t) => { for (const k in ROAD_TIERS) if (ROAD_TIERS[k].includes(t)) return k; return null; };
  const roadWidth = (cls) => {
    const found = MM.ROAD_CLASSES && MM.ROAD_CLASSES.find((c) => c[0] === cls);
    return found ? found[2] : ({ main: 1.5, road: 1, track: 0.65 }[cls] || 1);
  };
  // widths in hexes (flat side to flat side) by kind, as in the hand-made maps at 450 m a hex (the Dyle at Wavre
  // 0.15, brooks 0.05–0.07); 0 leaves the kind out. Drains go with ditches.
  const SIZES = { river: 0.15, canal: 0.15, stream: 0.06, ditch: 0 };
  const sizeKey = (t) => (t === 'drain' ? 'ditch' : t);
  const RANK = { river: 4, canal: 3, stream: 2, ditch: 1, drain: 1 };

  /* ---------- geometry on flat point arrays [x0, y0, x1, y1, …] ---------- */
  function length(p) {
    let s = 0;
    for (let i = 2; i < p.length; i += 2) s += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    return s;
  }
  // Douglas–Peucker: the points needed to stay within eps of the line
  function simplify(p, eps) {
    const n = p.length / 2;
    if (n < 3) return Float32Array.from(p);
    const keep = new Uint8Array(n), stack = [0, n - 1];
    keep[0] = keep[n - 1] = 1;
    while (stack.length) {
      const b = stack.pop(), a = stack.pop(), ax = p[a * 2], ay = p[a * 2 + 1], dx = p[b * 2] - ax, dy = p[b * 2 + 1] - ay, L = Math.hypot(dx, dy);
      let best = -1, bd = eps;
      for (let i = a + 1; i < b; i++) {
        const d = L ? Math.abs((p[i * 2] - ax) * dy - (p[i * 2 + 1] - ay) * dx) / L : Math.hypot(p[i * 2] - ax, p[i * 2 + 1] - ay);
        if (d > bd) { bd = d; best = i; }
      }
      if (best >= 0) { keep[best] = 1; stack.push(a, best, best, b); }
    }
    const out = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(p[i * 2], p[i * 2 + 1]);
    return Float32Array.from(out);
  }
  // the pieces of a line inside the box [x0, x1] × [y0, y1], each cut exactly at the box edge
  function clip(p, x0, y0, x1, y1) {
    const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1, out = [];
    // where the segment from inside point a towards b leaves the box
    const cut = (ax, ay, bx, by) => {
      let t = 1;
      for (const [d, a, lim] of [[bx - ax, ax, x0], [bx - ax, ax, x1], [by - ay, ay, y0], [by - ay, ay, y1]]) {
        if (!d) continue;
        const s = (lim - a) / d;
        if (s > 0 && s < t) t = s;
      }
      return [ax + (bx - ax) * t, ay + (by - ay) * t];
    };
    let run = [];
    for (let i = 0; i < p.length; i += 2) {
      const x = p[i], y = p[i + 1];
      if (inside(x, y)) {
        if (!run.length && i) run.push(...cut(x, y, p[i - 2], p[i - 1]));
        run.push(x, y);
      } else if (run.length) {
        run.push(...cut(p[i - 2], p[i - 1], x, y));
        out.push(Float32Array.from(run));
        run = [];
      }
    }
    if (run.length >= 4) out.push(Float32Array.from(run));
    return out.filter((q) => q.length >= 4);
  }
  // points every `step` along a line, as [x, y] pairs (ends included)
  function samples(p, step) {
    const out = [[p[0], p[1]]];
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2], ay = p[i - 1], n = Math.max(1, Math.ceil(Math.hypot(p[i] - ax, p[i + 1] - ay) / step));
      for (let k = 1; k <= n; k++) out.push([ax + ((p[i] - ax) * k) / n, ay + ((p[i + 1] - ay) * k) / n]);
    }
    return out;
  }
  // distance from (x, y) to a line
  function distTo(p, x, y) {
    let bd = Infinity;
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2], ay = p[i - 1], dx = p[i] - ax, dy = p[i + 1] - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      bd = Math.min(bd, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
    return bd;
  }
  /* Nearness to many lines at once: their points every tenth of a hex, filed by hex. near(x, y) is the distance to
     the nearest one (good to a twentieth of a hex), or Infinity beyond the hex around (x, y). */
  function pointIndex(doc) {
    const S = doc.hexSize, step = S * SQ3 * 0.1, cells = new Map();
    const add = (p, tag) => {
      for (const [x, y] of samples(p, step)) {
        const k = Hex.key(...Hex.fromPixel(x, y, doc));
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(x, y, tag);
      }
    };
    const near = (x, y, skip) => {
      const [q, r] = Hex.fromPixel(x, y, doc);
      let bd = Infinity;
      for (const [a, b] of [[q, r], ...Hex.neighbors(q, r)]) {
        const c = cells.get(Hex.key(a, b));
        if (c) for (let i = 0; i < c.length; i += 3) if (c[i + 2] !== skip) { const d = Math.hypot(c[i] - x, c[i + 1] - y); if (d < bd) bd = d; }
      }
      return bd;
    };
    return { add, near };
  }

  // the pieces of a line [[x, y], …] outside the box, each cut exactly at the box edge; first: the piece starts where
  // the line does
  function outside(pts, x0, y0, x1, y1) {
    const inside = ([x, y]) => x > x0 && x < x1 && y > y0 && y < y1, out = [];
    let run = inside(pts[0]) ? null : { pts: [pts[0]], first: true };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1];
      // the stretch of a–b inside the box, t0 to t1 (Liang–Barsky)
      let t0 = 0, t1 = 1;
      for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]]) {
        if (!p) { if (q <= 0) t1 = -1; continue; }
        if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
      }
      const at = (t) => [a[0] + dx * t, a[1] + dy * t];
      if (t1 - t0 > 1e-9) {
        if (run) { if (t0 > 0) run.pts.push(at(t0)); out.push(run); run = null; }
        if (t1 < 1) run = { pts: [at(t1), b], first: false };
      } else {
        if (!run) run = { pts: [a], first: false };
        run.pts.push(b);
      }
    }
    if (run) out.push(run);
    return out.filter((r) => r.pts.length >= 2);
  }

  /* ---------- joining ---------- */
  /* Join ways cut at tile edges (and split by OSM wherever a tag changes) back into whole lines: ends within tol map
     units are one node. Where only two ends of one kind meet, they join; at a junction a line carries straight on with
     the end of the same name, or else the end that continues it best (within 45°). Water only joins head to tail, so a river keeps
     flowing downstream. ways: [{ type, name, pts: Float32Array }]. Returns [{ type, name, pts }]. */
  async function join(ways, rest, tol = 0.5) {
    const TOL = tol, grid = new Map(), nodes = [];
    const nodeAt = (x, y) => {
      const gx = Math.floor(x / TOL), gy = Math.floor(y / TOL);
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++)
        for (const nd of grid.get(gx + a + ',' + (gy + b)) || []) if (Math.hypot(nodes[nd].x - x, nodes[nd].y - y) <= TOL) return nd;
      nodes.push({ x, y, ends: [] });
      const k = gx + ',' + gy;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(nodes.length - 1);
      return nodes.length - 1;
    };
    const C = ways.map((w) => ({ type: w.type, name: w.name || '', pts: w.pts, link: [null, null] }));
    C.forEach((c, i) => { const p = c.pts, n = p.length; nodes[nodeAt(p[0], p[1])].ends.push([i, 0]); nodes[nodeAt(p[n - 2], p[n - 1])].ends.push([i, 1]); });
    await rest();
    // the direction a line leaves a node in, along its end e (0 its start, 1 its end)
    const dir = ([i, e]) => {
      const p = C[i].pts, n = p.length, [ax, ay, bx, by] = e === 0 ? [p[0], p[1], p[2], p[3]] : [p[n - 2], p[n - 1], p[n - 4], p[n - 3]];
      const d = Math.hypot(bx - ax, by - ay) || 1;
      return [(bx - ax) / d, (by - ay) / d];
    };
    const directed = (t) => WATER.includes(t);
    for (const { ends } of nodes) {
      if (ends.length < 2) continue;
      const pairs = [];
      for (let a = 0; a < ends.length; a++) for (let b = a + 1; b < ends.length; b++) {
        const A = ends[a], B = ends[b], ca = C[A[0]], cb = C[B[0]];
        if (A[0] === B[0] || ca.type !== cb.type || (directed(ca.type) && A[1] === B[1])) continue;
        const da = dir(A), db = dir(B), straight = -(da[0] * db[0] + da[1] * db[1]), same = !!ca.name && ca.name === cb.name; // straight 1: straight on
        if (ends.length > 2 && straight < Math.SQRT1_2 && !same) continue;
        pairs.push([straight + (same ? 2 : 0), A, B]);
      }
      pairs.sort((x, y) => y[0] - x[0]);
      const used = new Set();
      for (const [, A, B] of pairs) {
        if (used.has(A) || used.has(B)) continue;
        used.add(A); used.add(B);
        C[A[0]].link[A[1]] = B; C[B[0]].link[B[1]] = A;
      }
    }
    // walk each chain from a free end (heads first, so water keeps its direction), then what is left: rings
    const seen = new Uint8Array(C.length), out = [];
    const walk = (i, e) => {
      const parts = [];
      for (let cur = [i, e]; cur && !seen[cur[0]]; ) {
        const c = C[cur[0]];
        seen[cur[0]] = 1;
        parts.push([c, cur[1] === 1]); // entered at its end: walk it backwards
        cur = c.link[1 - cur[1]];
      }
      const f = new Float32Array((parts.reduce((s, [c]) => s + c.pts.length / 2, 0) - (parts.length - 1)) * 2);
      let k = 0;
      parts.forEach(([c, rev], j) => {
        const p = c.pts, m = p.length / 2;
        for (let t = j ? 1 : 0; t < m; t++) { const s = rev ? m - 1 - t : t; f[k++] = p[s * 2]; f[k++] = p[s * 2 + 1]; }
      });
      return { type: parts[0][0].type, name: (parts.find(([c]) => c.name) || [{ name: '' }])[0].name, pts: f };
    };
    for (let i = 0; i < C.length; i++) if (!seen[i] && !C[i].link[0]) out.push(walk(i, 0));
    for (let i = 0; i < C.length; i++) if (!seen[i] && !C[i].link[1]) out.push(walk(i, 1));
    for (let i = 0; i < C.length; i++) if (!seen[i]) out.push(walk(i, 0));
    return out;
  }

  /* ---------- 2. lines, saved with the map ---------- */
  /* The water ways of the raw layer joined into whole lines, cut to the map plus a quarter hex and simplified to a
     fiftieth of a hex. data: what MM.Osm.riversRoads returned. Returns { lines: [{ t, n?, p }], version }. */
  async function readLines(doc, data, opt = {}) {
    const rest = MM.Import.breather(opt.signal), across = doc.hexSize * SQ3, m = across * 0.25;
    // ends a hundredth of a hex apart are one node: tile cuts meet exactly, but OSM ways can end a few metres apart
    const tol = Math.max(0.5, across * 0.01);
    const pack = async (ways, simpFactor) => {
      const chains = await join(ways, rest, tol), out = [];
      for (const c of chains) {
        for (const piece of clip(c.pts, -m, -m, doc.width + m, doc.height + m)) {
          const p = simplify(piece, across * simpFactor);
          if (length(p) < across * 0.1) continue;
          const rec = { t: c.type, p: Array.from(p, (v) => Math.round(v * 10) / 10) };
          if (c.name) rec.n = c.name;
          out.push(rec);
        }
        await rest();
      }
      return out;
    };
    const lines = await pack(data.ways.filter((w) => WATER.includes(w.type)), 0.02);
    const roads = await pack(data.ways.filter((w) => !!roadTier(w.type)), 0.025);
    return { lines, roads, version: data.version || '' };
  }
  const linesRecord = (doc, read, freedom = null) => MM.Import.record(doc, 'OpenStreetMap via OpenFreeMap', { osm: read.version, freedom, lines: read.lines, roads: read.roads || [] });
  const countKinds = (rec) => { const c = {}; for (const l of rec.lines) c[l.t] = (c[l.t] || 0) + 1; return c; };
  const countRoadTiers = (rec) => { const c = {}; for (const l of (rec && rec.roads) || []) { const k = roadTier(l.t); if (k) c[k] = (c[k] || 0) + 1; } return c; };

  /* ---------- hex edges ---------- */
  /* The hex corners over the map plus a hex, and the edges between them. Corners are numbered; xy holds their
     positions, nb their neighbours (three each, fewer at the rim), and hexes the hexes each corner belongs to. */
  function cornerGraph(doc) {
    const S = doc.hexSize, ids = new Map(), xy = [], nb = [], byHex = new Map();
    const id = (x, y) => {
      const k = Math.round(x * 2) + ',' + Math.round(y * 2);
      let i = ids.get(k);
      if (i === undefined) { i = xy.length / 2; ids.set(k, i); xy.push(x, y); nb.push([]); }
      return i;
    };
    for (const [q, r] of Hex.cover(doc, 1)) {
      const cs = Hex.corners(...Hex.center(q, r, doc), S, doc.orient).map(([x, y]) => id(x, y));
      byHex.set(Hex.key(q, r), cs);
      for (let i = 0; i < 6; i++) {
        const a = cs[i], b = cs[(i + 1) % 6];
        if (!nb[a].includes(b)) nb[a].push(b);
        if (!nb[b].includes(a)) nb[b].push(a);
      }
    }
    return { xy: Float64Array.from(xy), nb, byHex };
  }
  // a small binary heap of [cost, corner]
  function heap() {
    const a = [];
    return {
      get size() { return a.length; },
      push(c, v) {
        a.push([c, v]);
        for (let i = a.length - 1; i > 0; ) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; }
      },
      pop() {
        const top = a[0], last = a.pop();
        if (a.length) {
          a[0] = last;
          for (let i = 0; ; ) {
            const l = i * 2 + 1, r = l + 1;
            let m = i;
            if (l < a.length && a[l][0] < a[m][0]) m = l;
            if (r < a.length && a[r][0] < a[m][0]) m = r;
            if (m === i) break;
            [a[m], a[i]] = [a[i], a[m]]; i = m;
          }
        }
        return top;
      },
    };
  }
  /* The run of hex edges closest to the line p, from corner `from` to corner `to`: the cheapest path, where an edge
     costs its length, more the further it strays from the line (6 × the mean squared distance in hex radii). Only
     corners of hexes within one hex of the line are searched. Returns the corners, or null. */
  function edgeRoute(doc, G, p, from, to, extra) {
    const S = doc.hexSize, idx = pointIndex(doc);
    idx.add(p, 0);
    const allowed = new Set(extra);
    for (const [x, y] of samples(p, S * 0.5)) {
      const [q, r] = Hex.fromPixel(x, y, doc);
      for (const [a, b] of [[q, r], ...Hex.neighbors(q, r)]) for (const c of G.byHex.get(Hex.key(a, b)) || []) allowed.add(c);
    }
    allowed.add(from); allowed.add(to);
    const cost = (a, b) => {
      let s = 0;
      for (const t of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const d = Math.min(1.5, idx.near(G.xy[a * 2] + (G.xy[b * 2] - G.xy[a * 2]) * t, G.xy[a * 2 + 1] + (G.xy[b * 2 + 1] - G.xy[a * 2 + 1]) * t) / S);
        s += d * d;
      }
      return S * (1 + (6 * s) / 5);
    };
    const dist = new Map([[from, 0]]), prev = new Map(), h = heap();
    h.push(0, from);
    while (h.size) {
      const [d, u] = h.pop();
      if (d > dist.get(u)) continue;
      if (u === to) break;
      for (const w of G.nb[u]) {
        if (!allowed.has(w)) continue;
        const nd = d + cost(u, w);
        if (nd < (dist.has(w) ? dist.get(w) : Infinity)) { dist.set(w, nd); prev.set(w, u); h.push(nd, w); }
      }
    }
    if (!dist.has(to)) return null;
    const path = [to];
    while (path[0] !== from) path.unshift(prev.get(path[0]));
    return path;
  }
  // the corner nearest (x, y): among `among` when given, else among the corners of the hexes around it
  function nearestCorner(doc, G, x, y, among) {
    let list = among;
    if (!list) {
      const [q, r] = Hex.fromPixel(x, y, doc);
      list = [];
      for (const [a, b] of [[q, r], ...Hex.neighbors(q, r)]) list.push(...(G.byHex.get(Hex.key(a, b)) || []));
    }
    let best = -1, bd = Infinity;
    for (const c of list) { const d = Math.hypot(G.xy[c * 2] - x, G.xy[c * 2 + 1] - y); if (d < bd) { bd = d; best = c; } }
    return best;
  }

  // the point of a dense [[x, y]] line nearest (x, y)
  function nearestOnDense(L, x, y) {
    let best = L[0], bd = Infinity;
    for (let i = 1; i < L.length; i++) {
      const [ax, ay] = L[i - 1], dx = L[i][0] - ax, dy = L[i][1] - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), qx = ax + t * dx, qy = ay + t * dy, d = Math.hypot(qx - x, qy - y);
      if (d < bd) { bd = d; best = [qx, qy]; }
    }
    return best;
  }
  /* The points of a river along hex edges (corners: [[x, y]] of its route), for the editor to smooth. freedom 0: on
     the edges, with two extra points near the ends of each edge so the smoothing only rounds the corners. Higher: one
     anchor per edge may slide along its edge within its middle half (± a quarter edge at 1) and lean off it by up to
     0.12 hex radii toward the real river; 40 passes pull each anchor toward the middle of its neighbours (0.65) and
     the real river (0.35), so a staircase of edges straightens out, and the inner corners are cut toward the line
     between the anchors. The river still touches every one of its border edges, away from their corners.
     start / end: where the river must begin / end instead of its first / last corner (where it meets another).
     centreOf(x, y): the centre of the hex (x, y) lies in; no point comes nearer a hex centre than CLEAR hex radii
     (where a river wraps round a hex, cutting its corners would otherwise take it into the hex). */
  const FREEDOM = 0.5, CLEAR = 0.68;
  function swayed(corners, real, s, S, start, end, centreOf) {
    const n = corners.length - 1, E = [];
    for (let i = 0; i < n; i++) {
      const [ax, ay] = corners[i], [bx, by] = corners[i + 1], len = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / len, uy = (by - ay) / len;
      E.push({ ax, ay, len, ux, uy, nx: -uy, ny: ux });
    }
    const at = (e, t, o) => [e.ax + e.ux * t * e.len + e.nx * o, e.ay + e.uy * t * e.len + e.ny * o];
    const first = start || corners[0], last = end || corners[n];
    const T = new Float64Array(n).fill(0.5), O = new Float64Array(n), slide = 0.25 * s, lean = 0.12 * s * S;
    if (s > 0) {
      const realDense = [];
      for (let i = 0; i < real.length; i += 2) realDense.push([real[i], real[i + 1]]);
      const toward = E.map((e) => nearestOnDense(realDense, ...at(e, 0.5, 0))); // where the real river runs by each edge
      for (let pass = 0; pass < 40; pass++)
        for (let i = 0; i < n; i++) {
          const e = E[i], prev = i ? at(E[i - 1], T[i - 1], O[i - 1]) : first, next = i < n - 1 ? at(E[i + 1], T[i + 1], O[i + 1]) : last;
          const tx = 0.65 * (prev[0] + next[0]) / 2 + 0.35 * toward[i][0] - e.ax, ty = 0.65 * (prev[1] + next[1]) / 2 + 0.35 * toward[i][1] - e.ay;
          T[i] = Math.max(0.5 - slide, Math.min(0.5 + slide, (tx * e.ux + ty * e.uy) / e.len));
          O[i] = Math.max(-lean, Math.min(lean, tx * e.nx + ty * e.ny));
        }
    }
    const clear = (q) => {
      if (!centreOf) return q;
      const [cx, cy] = centreOf(q[0], q[1]), d = Math.hypot(q[0] - cx, q[1] - cy), m = CLEAR * S;
      return d >= m || !d ? q : [cx + ((q[0] - cx) * m) / d, cy + ((q[1] - cy) * m) / d];
    };
    const anchor = E.map((e, i) => clear(at(e, T[i], O[i]))), lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const ctrl = [first];
    for (let i = 0; i < n; i++) {
      ctrl.push(anchor[i]);
      ctrl.push(i < n - 1 ? clear(lerp(corners[i + 1], lerp(anchor[i], anchor[i + 1], 0.5), Math.min(1, s * 1.5))) : last);
    }
    // extra points keep the smoothing close to the straight pieces while the corners are still sharp
    const k = 0.3 * Math.max(0, 1 - s * 1.5), out = [ctrl[0]];
    for (let i = 1; i < ctrl.length; i++) { if (k > 0.04) out.push(lerp(ctrl[i - 1], ctrl[i], 0.5 - k), lerp(ctrl[i - 1], ctrl[i], 0.5 + k)); out.push(ctrl[i]); }
    return out;
  }

  /* ---------- 3. rule: rivers ---------- */
  /* What the rivers rule would do. o: { mode: 'edges' | 'real', only: 'all' (replace the map's rivers) | 'new' (keep
     them, add the rivers not drawn yet), sizes: {kind: width in hexes, 0 to leave it out}, freedom: 0–1 (see swayed),
     beyond: [x0, y0, x1, y1] (only the parts outside this box, as 'new': Extend map filling in its new ground) }.
     - lines shorter than half a hex on the map are left out, and so is a line that mostly runs alongside a bigger one
       already kept (a canal beside its river);
     - edges: bigger rivers first, each along the run of hex edges closest to it. An end that touches a river already
       placed ends on that river's own corners. Where it shares that river's edges at its ends, the shared part is
       dropped; a line that would mostly share them, or a side branch of three edges or fewer between two rivers
       (the two arms round one hex), is left out. How closely it keeps to the edges is its freedom (see swayed).
       A stream that ends on a river meets that river's drawn line;
     - real: the real course, simplified to a twentieth of a hex;
     - a river that rises on the map narrows at its source.
     Returns { rivers: [{ pts: [[x, y]], size, taperStart, taperEnd, type, name }], counts: {kind: rivers},
     replaced: rivers removed (only 'all'), skipped: rivers already drawn (only 'new'), same: the map already has
     exactly these rivers (rivers is then empty) }. */
  function riversPlan(doc, rec, o = {}) {
    const mode = o.mode || 'edges', only = o.beyond ? 'new' : o.only || 'all', sizes = Object.assign({}, SIZES, o.sizes);
    const freedom = Math.max(0, Math.min(1, o.freedom ?? FREEDOM));
    const S = doc.hexSize, across = S * SQ3, W = doc.width, H = doc.height;
    const onMap = (p) => clip(p, 0, 0, W, H).reduce((s, q) => s + length(q), 0);
    let L = rec.lines.map((l) => ({ type: l.t, name: l.n || '', p: Float32Array.from(l.p), size: sizes[sizeKey(l.t)] || 0 }))
      .filter((l) => l.size > 0 && onMap(l.p) >= across * 0.5);
    L.forEach((l) => (l.len = length(l.p)));
    L.sort((a, b) => RANK[b.type] - RANK[a.type] || b.len - a.len);

    // side by side with a bigger line already kept: left out
    const kept = [], idx = pointIndex(doc);
    for (const l of L) {
      const sm = samples(l.p, across * 0.1), close = sm.filter(([x, y]) => idx.near(x, y) < across * 0.15).length;
      if (kept.length && close / sm.length > 0.8) continue;
      kept.push(l);
      idx.add(l.p, kept.length);
    }
    // a source: an end on the map, away from its edge and from every other line
    const edge = across * 0.05;
    const source = (l, x, y) => l.type !== 'canal' && x > edge && y > edge && x < W - edge && y < H - edge && !kept.some((k) => k !== l && distTo(k.p, x, y) < S * 0.3);

    const rivers = [];
    if (mode === 'real') {
      for (const l of kept) {
        const p = simplify(l.p, across * 0.05), pts = [];
        for (let i = 0; i < p.length; i += 2) pts.push([+p[i].toFixed(2), +p[i + 1].toFixed(2)]);
        rivers.push({ pts, size: l.size, taperStart: source(l, p[0], p[1]), taperEnd: false, type: l.type, name: l.name });
      }
    } else {
      const G = cornerGraph(doc), placed = [], usedEdge = new Set(), ek = (a, b) => (a < b ? a + ',' + b : b + ',' + a);
      for (const l of kept) {
        const p = l.p, n = p.length;
        // an end touching a river already placed ends on that river's corners
        const attach = (x, y) => { for (const r of placed) if (distTo(r.p, x, y) < S * 0.3) return nearestCorner(doc, G, x, y, r.path); return -1; };
        const a0 = attach(p[0], p[1]), b0 = attach(p[n - 2], p[n - 1]);
        const from = a0 >= 0 ? a0 : nearestCorner(doc, G, p[0], p[1]), to = b0 >= 0 ? b0 : nearestCorner(doc, G, p[n - 2], p[n - 1]);
        if (from < 0 || to < 0 || from === to) continue;
        let path = edgeRoute(doc, G, p, from, to, []);
        if (!path) continue;
        const shared = path.slice(1).filter((c, i) => usedEdge.has(ek(path[i], c))).length;
        if (shared / (path.length - 1) >= 0.6) continue;
        // drop shared edges at either end
        while (path.length > 2 && usedEdge.has(ek(path[0], path[1]))) path.shift();
        while (path.length > 2 && usedEdge.has(ek(path[path.length - 2], path[path.length - 1]))) path.pop();
        if (path.length < 2) continue;
        if (a0 >= 0 && b0 >= 0 && path.length - 1 <= 3) continue; // two arms round one hex
        for (let i = 1; i < path.length; i++) usedEdge.add(ek(path[i - 1], path[i]));
        const corners = path.map((c) => [G.xy[c * 2], G.xy[c * 2 + 1]]);
        // an end on a river already placed meets that river's drawn line, wherever its freedom has taken it
        const meet = (c) => { for (const r of placed) if (r.corners.has(c)) return nearestOnDense(r.dense, G.xy[c * 2], G.xy[c * 2 + 1]); return null; };
        const centreOf = (x, y) => Hex.center(...Hex.fromPixel(x, y, doc), doc);
        const pts = swayed(corners, p, freedom, S, meet(path[0]), meet(path[path.length - 1]), centreOf).map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]);
        placed.push({ p, path, corners: new Set(path), dense: MM.riverPath(doc, { pts, type: l.type }, S * 0.06) });
        rivers.push({ pts, size: l.size, taperStart: a0 < 0 && source(l, p[0], p[1]), taperEnd: false, type: l.type, name: l.name });
      }
    }

    // beyond: only the new ground round the box o.beyond (the map before Extend map made it bigger). Each river keeps
    // its parts outside the box; a part starting or ending on the box edge carries on from a river drawn there.
    let out = rivers;
    if (o.beyond) {
      const [bx0, by0, bx1, by1] = o.beyond, ends = [];
      for (const r of doc.rivers) if (r.pts.length >= 2) ends.push(r.pts[0], r.pts[r.pts.length - 1]);
      const onEdge = ([x, y]) => Math.min(Math.abs(x - bx0), Math.abs(x - bx1), Math.abs(y - by0), Math.abs(y - by1)) < 1e-3;
      const meet = (p) => { let best = null, bd = S * 0.9; for (const e of ends) { const d = Math.hypot(e[0] - p[0], e[1] - p[1]); if (d < bd) { bd = d; best = e; } } return best; };
      out = [];
      for (const r of rivers) for (const piece of outside(r.pts, bx0, by0, bx1, by1)) {
        const pts = piece.pts;
        if (length(Float32Array.from(pts.flat())) < across * 0.5) continue;
        if (onEdge(pts[0])) { const m = meet(pts[0]); if (m) pts[0] = m.slice(); }
        if (onEdge(pts[pts.length - 1])) { const m = meet(pts[pts.length - 1]); if (m) pts[pts.length - 1] = m.slice(); }
        out.push(Object.assign({}, r, { pts: pts.map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]), taperStart: piece.first && r.taperStart }));
      }
    }

    // only new: a river that mostly runs along one already on the map is skipped
    let skipped = 0;
    if (only === 'new' && doc.rivers.length) {
      const have = pointIndex(doc);
      for (const r of doc.rivers) if (r.pts.length >= 2) have.add(Float32Array.from(r.pts.flat()), 1);
      out = out.filter((r) => {
        const sm = samples(Float32Array.from(r.pts.flat()), across * 0.1), close = sm.filter(([x, y]) => have.near(x, y) < across * 0.35).length;
        if (close / sm.length > 0.6) { skipped++; return false; }
        return true;
      });
    }
    const counts = {};
    for (const r of out) counts[r.type] = (counts[r.type] || 0) + 1;
    // Replace when the map already has exactly these rivers: nothing to do
    const look = (r) => JSON.stringify([r.pts, r.size, !!r.taperStart, !!r.taperEnd, !!r.canal || r.type === 'canal']);
    const same = only === 'all' && doc.rivers.length === out.length && doc.rivers.every((r, i) => look(r) === look(out[i]));
    return { rivers: same ? [] : out, counts, replaced: only === 'all' && !same ? doc.rivers.length : 0, skipped, same };
  }
  // put the planned rivers on the map; 'all' replaces every river, 'imported' replaces only imported rivers (keeping hand-drawn ones)
  function applyRivers(doc, plan, only) {
    if (only === 'all') doc.rivers = [];
    else if (only === 'imported') doc.rivers = doc.rivers.filter((r) => !r.imported);
    for (const r of plan.rivers) doc.rivers.push({ id: MM.uid(), pts: r.pts.map((q) => q.slice()), size: r.size, taperStart: r.taperStart, taperEnd: r.taperEnd, imported: true, ...(r.type === 'canal' ? { canal: true } : {}) });
  }

  /* ---------- 4. rule: roads ---------- */
  function roadsPlan(doc, rec, o = {}) {
    const classes = Object.assign({}, ROAD_DEFAULTS, o.classes);
    const S = doc.hexSize, across = S * SQ3, W = doc.width, H = doc.height;
    const roads = [], counts = {};
    for (const l of (rec && rec.roads) || []) {
      const tier = roadTier(l.t), cls = tier && classes[tier];
      if (!cls || cls === 'off') continue;
      for (const piece of clip(Float32Array.from(l.p), 0, 0, W, H)) {
        const p = simplify(piece, across * 0.035);
        if (p.length < 4 || length(p) < across * 0.25) continue;
        const pts = [];
        for (let i = 0; i < p.length; i += 2) pts.push([+p[i].toFixed(2), +p[i + 1].toFixed(2)]);
        roads.push({ pts, cls, w: roadWidth(cls), tier, name: l.n || '' });
        counts[tier] = (counts[tier] || 0) + 1;
      }
    }
    return { roads, counts };
  }
  function applyRoads(doc, plan, keepHand = true) {
    doc.roads = keepHand ? doc.roads.filter((r) => !r.imported) : doc.roads.filter((r) => r.net);
    for (const r of plan.roads) doc.roads.push({ id: MM.uid(), pts: r.pts.map((q) => q.slice()), cls: r.cls, w: r.w, imported: true });
  }

  MM.ImportLines = {
    WATER, ROAD_TIERS, ROAD_DEFAULTS, roadTier, SIZES, RANK, FREEDOM,
    readLines, linesRecord, countKinds, countRoadTiers, riversPlan, applyRivers, roadsPlan, applyRoads,
    join, simplify, clip, length,
  };
})();
