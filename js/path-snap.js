/* Shift-click snapping for the Road and River tools (docs/path-snapping.md). No DOM, so Node can run it too (load it
   after util.js, hex.js, styles.js, kinds.js and areas.js).

   A plain click places a free point. A Shift-click snaps:
     - a road, on a hex map, to the middle of the hex under the mouse, and on an area map to the middle of the area;
       from the point before it the road is routed through the hexes (or areas) between, round water and the worst
       ground, and eased into a natural line;
     - a river, on a hex map, to the nearest hex corner, and on an area map to the nearest point on a border two
       areas share; from a snapped point before it the river follows the hex edges (or the borders as they are
       drawn, curves and all) to the new one. From a free point it runs straight to the snapped one.
   An area map snaps to its areas, never to the hidden terrain hexes; before the areas are made Shift-clicks are free.

   A line being drawn is { type, pts, steps, at }: steps holds one entry { n, at } per click (n points it added, at
   where it snapped, or null), so Backspace takes back a whole routed section; at is where the last click snapped.
   The points are ordinary path points, so a routed section is edited like any other. */
(function () {
  const MM = window.MM;
  const SQ3 = Math.sqrt(3);
  const mmU = () => MM.PXMM || 5;

  /* ---------- what Shift snaps to here ---------- */
  // 'hex', 'area' or null (this kind or tool has no Shift snapping)
  function mode(doc, type) {
    if (type !== 'road' && type !== 'river') return null;
    const k = MM.Kinds.of(doc);
    return k === 'hex' ? 'hex' : k === 'area' ? 'area' : null;
  }
  const hasAreas = (doc) => !!(doc.areas && doc.areas.list && doc.areas.list.some((a) => !a.water) && doc.areas.borders && doc.areas.borders.length);
  // '' when Shift can snap, else why not (shown to the user)
  function ready(doc, type) {
    const m = mode(doc, type);
    if (!m) return 'Shift snapping works on hex and area maps.';
    if (m === 'area' && !hasAreas(doc)) return 'No areas yet: <b>Make areas</b> in the Map tab, then Shift-click to snap. The point was placed freely.';
    return '';
  }

  /* ---------- small geometry ---------- */
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function segNear(px, py, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const x = a[0] + dx * t, y = a[1] + dy * t;
    return { x, y, t, d: Math.hypot(px - x, py - y) };
  }
  // Ramer–Douglas–Peucker, both ends kept
  function simplify(P, eps) {
    if (P.length < 3) return P.slice();
    const keep = new Uint8Array(P.length);
    keep[0] = keep[P.length - 1] = 1;
    const stack = [[0, P.length - 1]];
    while (stack.length) {
      const [i, j] = stack.pop();
      let bd = -1, bk = -1;
      for (let k = i + 1; k < j; k++) { const d = segNear(P[k][0], P[k][1], P[i], P[j]).d; if (d > bd) { bd = d; bk = k; } }
      if (bd > eps) { keep[bk] = 1; stack.push([i, bk], [bk, j]); }
    }
    return P.filter((_, i) => keep[i]);
  }
  const r1 = (v) => Math.round(v * 10) / 10;
  const roundPts = (P) => P.map(([x, y]) => [r1(x), r1(y)]);

  // a binary min-heap of [cost, value]
  function Heap() {
    const h = [];
    return {
      get size() { return h.length; },
      push(c, v) {
        h.push([c, v]);
        let i = h.length - 1;
        while (i > 0) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; }
      },
      pop() {
        const top = h[0], last = h.pop();
        if (h.length) {
          h[0] = last;
          let i = 0;
          for (;;) {
            const l = 2 * i + 1, r = l + 1;
            let m = i;
            if (l < h.length && h[l][0] < h[m][0]) m = l;
            if (r < h.length && h[r][0] < h[m][0]) m = r;
            if (m === i) break;
            [h[m], h[i]] = [h[i], h[m]]; i = m;
          }
        }
        return top;
      },
    };
  }

  /* ---------- hex maps ---------- */
  const hexAt = (doc, q, r) => doc.hexes[q + ',' + r] || null;
  // the cost of a road through a hex: water is all but closed, marsh and woods are avoided
  const GROUND = { water: 30, marsh: 3.5, forest: 2.2, field: 1.05 };
  const hexCost = (h) => (h && GROUND[h.t]) || 1;
  // the hexes on (or just off) the map, remembered by the grid's geometry
  let coverMemo = { key: '', set: null };
  function onMap(doc) {
    const o = MM.Hex.origin(doc), key = [doc.width, doc.height, doc.hexSize, doc.orient, o.x, o.y].join();
    if (coverMemo.key !== key) coverMemo = { key, set: new Set(MM.Hex.cover(doc, 1).map(([q, r]) => q + ',' + r)) };
    return coverMemo.set;
  }
  const hexDist = (a, b) => (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[0] + a[1] - b[0] - b[1])) / 2;

  // the hexes a road takes from hex a to hex b (both included), by A* over the ground
  function hexPath(doc, a, b) {
    const ok = onMap(doc), K = (h) => h[0] + ',' + h[1], goal = K(b);
    if (K(a) === goal) return [a];
    const g = new Map([[K(a), 0]]), from = new Map(), open = Heap();
    open.push(hexDist(a, b), a);
    while (open.size) {
      const [, cur] = open.pop(), ck = K(cur);
      if (ck === goal) break;
      const gc = g.get(ck), hc = hexAt(doc, cur[0], cur[1]);
      for (const nb of MM.Hex.neighbors(cur[0], cur[1])) {
        const nk = K(nb);
        if (!ok.has(nk) && nk !== goal) continue;
        const hn = hexAt(doc, nb[0], nb[1]);
        const step = (hexCost(hc) + hexCost(hn)) / 2 + 1.2 * Math.abs(((hc && hc.e) || 0) - ((hn && hn.e) || 0));
        const ng = gc + step;
        if (ng < (g.has(nk) ? g.get(nk) : Infinity)) { g.set(nk, ng); from.set(nk, cur); open.push(ng + hexDist(nb, b), nb); }
      }
    }
    if (!from.has(goal)) return MM.Hex.line(a[0], a[1], b[0], b[1]);
    const out = [b];
    for (let k = goal; from.has(k);) { const p = from.get(k); out.push(p); k = K(p); }
    return out.reverse();
  }

  /* A routed road eased into a natural line: corners rounded off (but not into worse ground than the hex they came
     from), then points on a near-straight run dropped. chain[0] is the point already on the line and stays. */
  function ease(doc, chain, eps, worse) {
    let P = chain.map((p) => p.slice());
    for (let pass = 0; pass < 2; pass++) {
      const N = P.map((p, i) => (i === 0 || i === P.length - 1 ? p : [0.25 * P[i - 1][0] + 0.5 * p[0] + 0.25 * P[i + 1][0], 0.25 * P[i - 1][1] + 0.5 * p[1] + 0.25 * P[i + 1][1]]));
      P = N.map((p, i) => (worse && worse(P[i], p) ? P[i] : p));
    }
    return simplify(P, eps);
  }

  // the corners of the hex grid as a graph (corner keys, edges between them), remembered by the grid's geometry
  let gridMemo = { key: '', g: null };
  const vKey = (x, y) => Math.round(x * 20) + ':' + Math.round(y * 20);
  function cornerGraph(doc) {
    const o = MM.Hex.origin(doc), key = [doc.width, doc.height, doc.hexSize, doc.orient, o.x, o.y].join();
    if (gridMemo.key === key) return gridMemo.g;
    const pos = new Map(), adj = new Map();
    const add = (k, x, y) => { if (!pos.has(k)) { pos.set(k, [x, y]); adj.set(k, []); } };
    const edges = new Map();
    for (const [q, r] of MM.Hex.cover(doc, 1)) {
      const [cx, cy] = MM.Hex.center(q, r, doc), C = MM.Hex.corners(cx, cy, doc.hexSize, doc.orient);
      for (let i = 0; i < 6; i++) {
        const p = C[i], n = C[(i + 1) % 6], a = vKey(p[0], p[1]), b = vKey(n[0], n[1]);
        add(a, p[0], p[1]); add(b, n[0], n[1]);
        const ek = a < b ? a + '|' + b : b + '|' + a;
        let e = edges.get(ek);
        if (!e) { e = { a, b, hexes: [] }; edges.set(ek, e); adj.get(a).push(e); adj.get(b).push(e); }
        e.hexes.push(q + ',' + r);
      }
    }
    gridMemo = { key, g: { pos, adj } };
    return gridMemo.g;
  }
  // the hex corner nearest p
  function nearCorner(doc, p) {
    const [q, r] = MM.Hex.fromPixel(p[0], p[1], doc), [cx, cy] = MM.Hex.center(q, r, doc);
    let best = null;
    for (const v of MM.Hex.corners(cx, cy, doc.hexSize, doc.orient)) if (!best || dist(v, p) < dist(best, p)) best = v;
    return best;
  }
  /* A river along hex edges from corner a to corner b: the shortest way, kept near the straight line between them
     (so of the many equally short zigzags it takes the even one) and, where it can choose, along lower ground. */
  function edgePath(doc, a, b) {
    const G = cornerGraph(doc), ka = vKey(a[0], a[1]), kb = vKey(b[0], b[1]);
    if (ka === kb) return [b.slice()];
    if (!G.pos.has(ka) || !G.pos.has(kb)) return [b.slice()];
    const s = doc.hexSize, g = new Map([[ka, 0]]), from = new Map(), open = Heap(), done = new Set();
    open.push(dist(a, b), ka);
    while (open.size) {
      const [, k] = open.pop();
      if (done.has(k)) continue;
      done.add(k);
      if (k === kb) break;
      const gk = g.get(k);
      for (const e of G.adj.get(k)) {
        const nk = e.a === k ? e.b : e.a, p = G.pos.get(k), q = G.pos.get(nk);
        const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], off = segNear(mid[0], mid[1], a, b).d;
        const lev = e.hexes.reduce((v, hk) => v + ((doc.hexes[hk] && doc.hexes[hk].e) || 0), 0) / e.hexes.length;
        const ng = gk + s * (1 + 0.15 * lev) + 0.08 * off;
        if (ng < (g.has(nk) ? g.get(nk) : Infinity)) { g.set(nk, ng); from.set(nk, k); open.push(ng + dist(q, b), nk); }
      }
    }
    if (!from.has(kb)) return [b.slice()];
    const out = [];
    for (let k = kb; k !== ka; k = from.get(k)) out.push(G.pos.get(k).slice());
    return out.reverse();
  }

  /* ---------- area maps ---------- */
  const land = (A, id) => { const a = id === null ? null : MM.Areas.areaById(A, id); return a && !a.water ? a : null; };
  /* the land areas' adjacency: for every pair that shares a border, the point on it where a road between their
     middles crosses most directly */
  function crossings(A) {
    const cross = new Map(), adj = new Map();
    for (const b of A.borders) {
      const L = land(A, b.l), R = land(A, b.r);
      if (!L || !R || L === R) continue;
      const key = Math.min(L.id, R.id) + '|' + Math.max(L.id, R.id);
      for (let i = 0; i < b.pts.length; i++) {
        const p = b.pts[i], c = Math.hypot(p[0] - L.x, p[1] - L.y) + Math.hypot(p[0] - R.x, p[1] - R.y);
        const cur = cross.get(key);
        if (!cur || c < cur.c) cross.set(key, { c, p });
      }
      for (const [u, v] of [[L.id, R.id], [R.id, L.id]]) (adj.get(u) || adj.set(u, new Set()).get(u)).add(v);
    }
    return { cross, adj, at: (u, v) => cross.get(Math.min(u, v) + '|' + Math.max(u, v)) };
  }
  // the areas a road takes from area a to area b (ids, both included), shortest through the area middles
  function areaPath(A, a, b, X = crossings(A)) {
    if (a === b) return [a];
    const g = new Map([[a, 0]]), from = new Map(), open = Heap(), done = new Set();
    open.push(0, a);
    while (open.size) {
      const [, u] = open.pop();
      if (done.has(u)) continue;
      done.add(u);
      if (u === b) break;
      for (const v of X.adj.get(u) || []) {
        const ng = g.get(u) + X.at(u, v).c;
        if (ng < (g.has(v) ? g.get(v) : Infinity)) { g.set(v, ng); from.set(v, u); open.push(ng, v); }
      }
    }
    if (!from.has(b)) return null;
    const out = [b];
    for (let k = b; from.has(k);) { k = from.get(k); out.push(k); }
    return out.reverse();
  }

  // the borders two areas share, each with its running length
  function sharedBorders(A) {
    const out = [];
    A.borders.forEach((b, bi) => {
      if (b.l === null || b.r === null || b.l === b.r || !b.pts || b.pts.length < 2) return;
      const cum = [0];
      for (let i = 1; i < b.pts.length; i++) cum.push(cum[i - 1] + dist(b.pts[i - 1], b.pts[i]));
      out.push({ b, bi, cum, L: cum[cum.length - 1] });
    });
    return out;
  }
  // the nearest point on a shared border: { bi, pos (along it), x, y, d }
  function nearBorder(A, p) {
    let best = null;
    for (const s of sharedBorders(A)) {
      const P = s.b.pts;
      for (let i = 0; i < P.length - 1; i++) {
        const n = segNear(p[0], p[1], P[i], P[i + 1]);
        if (!best || n.d < best.d) best = { bi: s.bi, pos: s.cum[i] + n.t * (s.cum[i + 1] - s.cum[i]), x: n.x, y: n.y, d: n.d };
      }
    }
    return best;
  }
  // the points of a border line from pos p0 to pos p1 (either way round), both ends included
  function cut(s, p0, p1) {
    const P = s.b.pts, cum = s.cum, at = (pos) => {
      let i = 0;
      while (i < P.length - 2 && cum[i + 1] < pos) i++;
      const t = cum[i + 1] > cum[i] ? (pos - cum[i]) / (cum[i + 1] - cum[i]) : 0;
      return [P[i][0] + (P[i + 1][0] - P[i][0]) * t, P[i][1] + (P[i + 1][1] - P[i][1]) * t];
    };
    const lo = Math.min(p0, p1), hi = Math.max(p0, p1), out = [at(lo)];
    for (let i = 0; i < P.length; i++) if (cum[i] > lo + 1e-6 && cum[i] < hi - 1e-6) out.push(P[i].slice());
    out.push(at(hi));
    return p0 <= p1 ? out : out.reverse();
  }
  /* A river along the borders from border point S to border point T ({ bi, pos }): the shortest way over the shared
     borders through their corners. Returns the points after S up to and including T. */
  function borderPath(A, S, T) {
    const list = sharedBorders(A), byBi = new Map(list.map((s) => [s.bi, s])), sS = byBi.get(S.bi), sT = byBi.get(T.bi);
    if (!sS || !sT) return [[T.x, T.y]];
    let best = S.bi === T.bi ? { c: Math.abs(T.pos - S.pos), pts: cut(sS, S.pos, T.pos) } : null;
    // Dijkstra over the corners, starting from both ends of S's border
    const atCorner = new Map();
    for (const s of list) for (const [c, end] of [[s.b.a, 0], [s.b.b, 1]]) (atCorner.get(c) || atCorner.set(c, []).get(c)).push({ s, end });
    const g = new Map(), from = new Map(), open = Heap(), done = new Set();
    const seed = (c, cost, pts) => { if (cost < (g.has(c) ? g.get(c) : Infinity)) { g.set(c, cost); from.set(c, { pts }); open.push(cost, c); } };
    seed(sS.b.a, S.pos, cut(sS, S.pos, 0));
    seed(sS.b.b, sS.L - S.pos, cut(sS, S.pos, sS.L));
    while (open.size) {
      const [, c] = open.pop();
      if (done.has(c)) continue;
      done.add(c);
      for (const { s, end } of atCorner.get(c) || []) {
        const o = end === 0 ? s.b.b : s.b.a, ng = g.get(c) + s.L;
        if (ng < (g.has(o) ? g.get(o) : Infinity)) { g.set(o, ng); from.set(o, { prev: c, s, rev: end === 1 }); open.push(ng, o); }
      }
    }
    const walk = (c) => {
      const parts = [];
      for (let k = c; ;) {
        const f = from.get(k);
        if (f.pts) { parts.push(f.pts); break; }
        parts.push(f.rev ? f.s.b.pts.slice().reverse() : f.s.b.pts);
        k = f.prev;
      }
      const out = [];
      for (const P of parts.reverse()) for (const p of P) if (!out.length || dist(out[out.length - 1], p) > 1e-6) out.push(p.slice());
      return out;
    };
    for (const [c, cost, tail] of [[sT.b.a, T.pos, () => cut(sT, 0, T.pos)], [sT.b.b, sT.L - T.pos, () => cut(sT, sT.L, T.pos)]]) {
      if (!g.has(c) || g.get(c) + cost >= (best ? best.c : Infinity)) continue;
      const P = walk(c);
      for (const p of tail()) if (dist(P[P.length - 1], p) > 1e-6) P.push(p);
      best = { c: g.get(c) + cost, pts: P };
    }
    if (!best) return [[T.x, T.y]];
    const P = best.pts;
    P[P.length - 1] = [T.x, T.y];
    const kept = simplify(P, 0.25 * mmU());
    return kept.slice(1);
  }

  /* ---------- snapping and routing ---------- */
  /* Where a Shift-click at p snaps: { k: 'hex', q, r } | { k: 'corner' } | { k: 'area', id } | { k: 'border', bi, pos },
     each with x, y; or null when there is nothing to snap to here. */
  function target(doc, type, p) {
    const m = mode(doc, type);
    if (!m) return null;
    if (m === 'hex') {
      if (type === 'road') { const [q, r] = MM.Hex.fromPixel(p[0], p[1], doc), [x, y] = MM.Hex.center(q, r, doc); return { k: 'hex', q, r, x, y }; }
      const v = nearCorner(doc, p);
      return { k: 'corner', x: v[0], y: v[1] };
    }
    if (!hasAreas(doc)) return null;
    const A = doc.areas;
    if (type === 'road') { const a = MM.Areas.areaAt(doc, p[0], p[1]); return a && !a.water ? { k: 'area', id: a.id, x: a.x, y: a.y } : null; }
    const n = nearBorder(A, p);
    return n ? { k: 'border', bi: n.bi, pos: n.pos, x: n.x, y: n.y } : null;
  }
  const same = (a, b) => !!a && !!b && a.k === b.k && (a.k === 'hex' ? a.q === b.q && a.r === b.r : a.k === 'area' ? a.id === b.id : Math.hypot(a.x - b.x, a.y - b.y) < 0.05);

  /* The points a snapped click adds after the line's last point `last` (null for the first point), where the click
     before snapped `at` (null if it was free), to reach target `to`. The last point returned is the snapped one. */
  function route(doc, type, last, at, to) {
    if (!last) return [[to.x, to.y]];
    if (to.k === 'hex') {
      const start = at && at.k === 'hex' ? [at.q, at.r] : MM.Hex.fromPixel(last[0], last[1], doc);
      const cells = hexPath(doc, start, [to.q, to.r]);
      if (cells.length < 2 && !(at && at.k === 'hex')) return [[to.x, to.y]];
      const chain = [last, ...cells.slice(1).map(([q, r]) => MM.Hex.center(q, r, doc))];
      const cost = (p) => hexCost(hexAt(doc, ...MM.Hex.fromPixel(p[0], p[1], doc)));
      return roundPts(ease(doc, chain, doc.hexSize * 0.12, (o, n) => cost(n) > cost(o)).slice(1));
    }
    if (to.k === 'area') {
      const A = doc.areas, X = crossings(A);
      let from = at && at.k === 'area' ? at.id : null;
      if (from === null) { const a = MM.Areas.areaAt(doc, last[0], last[1]); from = a && !a.water ? a.id : null; }
      const ids = from === null ? null : areaPath(A, from, to.id, X);
      if (!ids || ids.length < 2) return [[to.x, to.y]];
      const chain = [last];
      for (let i = 1; i < ids.length; i++) {
        const c = X.at(ids[i - 1], ids[i]).p, a = MM.Areas.areaById(A, ids[i]);
        chain.push(c.slice(), [a.x, a.y]);
      }
      return roundPts(ease(doc, chain, 1.5 * mmU()).slice(1));
    }
    if (to.k === 'corner') return at && at.k === 'corner' ? roundPts(edgePath(doc, [at.x, at.y], [to.x, to.y])) : [[to.x, to.y]];
    if (to.k === 'border') return at && at.k === 'border' && doc.areas.borders[at.bi] ? roundPts(borderPath(doc.areas, at, to)) : [[r1(to.x), r1(to.y)]];
    return [[to.x, to.y]];
  }

  /* ---------- a line being drawn ---------- */
  const start = (type) => ({ type, pts: [], steps: [], at: null });
  const lastPt = (d) => (d.pts.length ? d.pts[d.pts.length - 1] : null);
  /* What a click at p would add: { pts, at, why }. snap: a Shift-click; free(p) snaps a plain click as the tool
     always has (to roads, rivers and villages). why says why a Shift-click could not snap (it adds p freely). */
  function plan(doc, d, p, snap, free = (q) => q) {
    if (snap) {
      const why = ready(doc, d.type), to = why ? null : target(doc, d.type, p);
      if (to) {
        if (same(to, d.at)) return { pts: [], at: d.at, why: '' };
        return { pts: route(doc, d.type, lastPt(d), d.at, to), at: to, why: '' };
      }
      return { pts: [free(p)], at: null, why: why || (mode(doc, d.type) === 'area' && d.type === 'road' ? 'Shift snaps a road to a land area: the point was placed freely.' : '') };
    }
    return { pts: [free(p)], at: null, why: '' };
  }
  // put a planned click on the line
  function commit(d, o) {
    if (!o.pts.length) return o;
    for (const q of o.pts) d.pts.push(q.slice());
    d.steps.push({ n: o.pts.length, at: o.at });
    d.at = o.at;
    return o;
  }
  // add a click to the line; returns what plan() said
  const add = (doc, d, p, snap, free) => commit(d, plan(doc, d, p, snap, free));
  // take back the last click (all the points it added); false when the line is empty after it
  function back(d) {
    const s = d.steps && d.steps.length ? d.steps.pop() : { n: 1 };
    d.pts.splice(Math.max(0, d.pts.length - s.n), s.n);
    d.at = d.steps && d.steps.length ? d.steps[d.steps.length - 1].at : null;
    return d.pts.length > 0;
  }

  /* Dragging one point of a road or river with Shift: where it snaps (the hex middle or corner, the area middle or
     the nearest shared border), or null. */
  function snapOne(doc, type, p) {
    if (ready(doc, type)) return null;
    const t = target(doc, type, p);
    return t ? [r1(t.x), r1(t.y)] : null;
  }

  MM.PathSnap = { mode, ready, target, route, start, plan, commit, add, back, snapOne, hexPath, edgePath, areaPath, borderPath, nearBorder, simplify };
})();
