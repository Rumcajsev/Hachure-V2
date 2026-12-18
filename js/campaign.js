/* Campaign maps: the point-to-point network, generated from an area (docs/campaign-map-plan.md). No DOM, so Node can
   run it too (load it after util.js, hex.js and geo.js).

     1. choosePoints: the campaign's points from the settlements (MM.Places records): the largest places as key towns,
        then every real town biggest first, then the best village in each gap left, then villages in the long gaps;
     2. buildNetwork: the road web, a pruned Delaunay triangulation, with major roads between neighbouring key towns;
   Every move is one road, so roads should be about as long as each other: the spacing is the road length aimed at,
   give or take `give` km (the band, see band()). No two points are closer than the band's low end, gaps are filled
   so neighbours come within it, and only roads within it are built, except where a town would otherwise be a dead
   end or cut off (no settlement to put in the gap: a forest, a marsh, mountains). Those are flagged (edge.band).
     3. shapeRoads: each road's line, wandering, skirting woods, marsh and water, avoiding climbs and crossing rivers
        roughly square. The ground is the map as drawn: doc.hexes (terrain and levels) and doc.rivers.
   plan() runs all three. The settings (PARAMS) are in km and degrees; everything else is in map units.

   edits (all optional; ids are GeoNames ids, link keys 'a-b' with a < b, see linkKey):
     removed: [id]               never a point; the gap is refilled
     pinned: [id]                always a point
     key: { id: true | false }   key town or not, whatever its size
     names: { id: name }, moved: { id: [x, y] }
     links: { 'a-b': 'add' | 'remove' }   a road forced in or out
     major: { 'a-b': bool }
     labels: { id: [dx, dy] }    a name moved by hand: its left end and middle line, from its point
   A road in doc.roads with `net` and `hand` (reshaped by hand) keeps its shape and counts as a forced link. */
(function () {
  const MM = window.MM;
  const SQ3 = Math.sqrt(3);

  const PARAMS = {
    spacing: 15,   // km a road should be: the distance between neighbouring points
    give: 3,       // give or take this many km
    keys: 6,       // how many of the largest places on the map become key towns
    bend: 118,     // a road A–B is dropped when a point C sits so close to it that A–C–B is wider than this (°)
    degree: 3.6,   // roads a point, on average: roads with a short way round go until the web is this sparse
    meander: 1.5,  // how far roads swing off the straight line: 0 straight, 1 gentle, 2 strongly winding
  };
  // GeoNames feature codes: sections of towns and places that no longer exist are left out; seats count extra
  const SKIP = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH']);
  const SEAT = { PPLC: 1, PPLG: 0.8, PPLA: 0.8, PPLA2: 0.6, PPLA3: 0.4, PPLA4: 0.2 };
  const REAL = 1.75; // a score above this is a real town (a known size, or a seat), not a nameless village
  const GROUND = { forest: 0.7, marsh: 2.5, water: 10 }; // extra cost a unit of road through each terrain

  /* ---------- small helpers ---------- */
  function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const hash2 = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const linkKey = (a, b) => (+a < +b ? a + '-' + b : b + '-' + a);
  const roadId = (a, b) => 'c' + linkKey(a, b);
  const params = (P) => Object.assign({}, PARAMS, P);
  const spacingUnits = (doc, P) => (P.spacing * 1000) / doc.geo.mpu;
  // the band a road's straight length should fall in, in map units (and km): the spacing give or take `give`
  function band(doc, P) {
    const u = 1000 / doc.geo.mpu, g = Math.max(0, Math.min(P.give ?? PARAMS.give, P.spacing * 0.8));
    return { lo: (P.spacing - g) * u, hi: (P.spacing + g) * u, loKm: P.spacing - g, hiKm: P.spacing + g };
  }
  // the band round the map where points are still chosen, so roads run off the sheet towards real towns
  const margin = (doc, P) => (Math.max(P.spacing, 10) * 1500) / doc.geo.mpu;
  const score = (p) => Math.log10(Math.max(p.pop || 0, 50)) + (SEAT[p.code] || 0);
  const pathLength = (P) => { let l = 0; for (let i = 1; i < P.length; i++) l += dist(P[i - 1], P[i]); return l; };

  /* ---------- 1. the points ---------- */
  // usable places over the map plus margin, best first (ties by id, so the choice never depends on load order)
  function candidates(places, doc, P, edits) {
    const m = margin(doc, P), names = edits.names || {}, moved = edits.moved || {}, out = [];
    for (const p of places) {
      if (SKIP.has(p.code)) continue;
      const mv = moved[p.id], x = mv ? mv[0] : p.x, y = mv ? mv[1] : p.y;
      if (x < -m || y < -m || x > doc.width + m || y > doc.height + m) continue;
      out.push({ id: p.id, name: names[p.id] ?? p.name, lat: p.lat, lon: p.lon, code: p.code, pop: p.pop || 0, x, y,
        score: score(p), inMap: x >= 0 && y >= 0 && x <= doc.width && y <= doc.height });
    }
    return out.sort((a, b) => b.score - a.score || a.id - b.id);
  }

  function choosePoints(places, doc, P = PARAMS, edits = {}) {
    P = params(P);
    const S = spacingUnits(doc, P), { lo, hi } = band(doc, P), keySep = 1.6 * S, R = 0.5 * S, m = margin(doc, P);
    const removed = new Set(edits.removed || []), pinned = new Set(edits.pinned || []), keyEd = edits.key || {};
    const pool = candidates(places, doc, P, edits).filter((p) => !removed.has(p.id));
    const nodes = [], used = new Set();
    const add = (p, key, hand) => { nodes.push(Object.assign({}, p, { key, pinned: pinned.has(p.id), hand: !!hand })); used.add(p.id); };
    const farFrom = (p, list, d) => list.every((q) => dist(p, q) >= d);
    /* What a place has to keep its distance from. Towns set by hand (a key town or Always a point) come first, but
       they never push out a bigger place: a big town only keeps its distance from what is at least its size, or was
       chosen by the rules. Two close towns then both stay, and the short road between them is flagged. */
    const rivals = (p, list) => list.filter((q) => !q.hand || q.score >= p.score);
    const byHand = (p) => keyEd[p.id] === true || pinned.has(p.id);

    // 1. key towns: those set by hand, and the `keys` largest places on the map kept apart; then places in the margin
    //    at least as big as the smallest chosen on the map. A key town set by hand does not take one of the places.
    const handKeys = pool.filter((p) => keyEd[p.id] === true).map((p) => Object.assign({}, p, { hand: true })), keys = [];
    let bar = Infinity;
    for (const p of pool) {
      if (keys.length >= P.keys) break;
      if (p.inMap && keyEd[p.id] !== true && keyEd[p.id] !== false && farFrom(p, rivals(p, [...handKeys, ...keys]), keySep)) { keys.push(p); bar = p.score; }
    }
    for (const p of pool) { if (p.score < bar) break; if (!p.inMap && keyEd[p.id] !== true && keyEd[p.id] !== false && farFrom(p, rivals(p, [...handKeys, ...keys]), keySep)) keys.push(p); }
    handKeys.forEach((p) => add(p, true, true));
    keys.forEach((p) => add(p, true, pinned.has(p.id)));
    // 2. pinned places, wherever they are
    for (const p of pool) if (pinned.has(p.id) && !used.has(p.id)) add(p, false, true);
    // 3. by importance: every real town, biggest first, taken when no point chosen is nearer than the band's low end.
    //    A nameless village can never take the spot of a real town close by, because the town is always asked first.
    for (const p of pool) if (p.score > REAL && !used.has(p.id) && !byHand(p) && farFrom(p, rivals(p, nodes), lo)) add(p, false);

    // 4. the patches still empty: find the biggest empty circle, put the best-scoring place near its centre there,
    //    repeat. A circle wider than hi / √3 means some neighbours there are more than the band's high end apart.
    const step = S / 8, gx = Math.ceil((doc.width + 2 * m) / step) + 1, gy = Math.ceil((doc.height + 2 * m) / step) + 1;
    const gd = new Float32Array(gx * gy).fill(Infinity), cx = new Float64Array(gx), cy = new Float64Array(gy);
    for (let i = 0; i < gx; i++) cx[i] = -m + i * step;
    for (let j = 0; j < gy; j++) cy[j] = -m + j * step;
    const gp = (i) => ({ x: cx[i % gx], y: cy[Math.floor(i / gx)] });
    // calls f(i, d) for every cell within r of p
    const near = (p, r, f) => {
      const i0 = Math.max(0, Math.floor((p.x - r + m) / step)), i1 = Math.min(gx - 1, Math.ceil((p.x + r + m) / step));
      const j0 = Math.max(0, Math.floor((p.y - r + m) / step)), j1 = Math.min(gy - 1, Math.ceil((p.y + r + m) / step));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const d = Math.hypot(cx[i] - p.x, cy[j] - p.y); if (d <= r) f(j * gx + i, d); }
    };
    // a new point only lowers cells nearer to it than their current gap, and no gap is wider than the widest
    const mark = (p, r = Infinity) => near(p, r, (i, d) => { if (d < gd[i]) gd[i] = d; });
    nodes.forEach((p) => mark(p));
    for (let guard = 0; guard < 4000; guard++) {
      let bi = -1, bd = hi / SQ3;
      for (let i = 0; i < gd.length; i++) if (gd[i] > bd) { bd = gd[i]; bi = i; }
      if (bi < 0) break;
      const g = gp(bi);
      let best = null, bv = -Infinity;
      for (const p of pool) {
        if (used.has(p.id)) continue;
        const d = dist(p, g);
        if (d > R || !farFrom(p, nodes, lo)) continue;
        const v = p.score - 1.5 * (d / R) ** 2;
        if (v > bv) { bv = v; best = p; }
      }
      if (best) { add(best, false); mark(best, bd); }
      else near(g, 0.6 * R, (i, d) => { if (d < 0.6 * R) gd[i] = 0; }); // nothing usable here
    }
    // 5. the long gaps: neighbours (in the triangulation) more than the band's high end apart, with nothing between
    //    them, get the best place near the middle that keeps the band's low end from every point. Again until none.
    for (let pass = 0; pass < 8; pass++) {
      nodes.forEach((n, i) => { n.i = i; });
      const long = edgesOf(delaunay(nodes)).map(([a, b]) => ({ a, b, len: dist(nodes[a], nodes[b]) }))
        .filter((e) => e.len > hi && !blocked(nodes, e.a, e.b, P.bend)).sort((x, y) => y.len - x.len || x.a - y.a || x.b - y.b);
      let added = 0;
      for (const e of long) {
        const A = nodes[e.a], B = nodes[e.b], mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 }, r = e.len * 0.3;
        let best = null, bv = -Infinity;
        for (const p of pool) {
          if (used.has(p.id)) continue;
          const d = dist(p, mid);
          if (d > r || !farFrom(p, nodes, lo)) continue;
          const v = p.score - 1.5 * (d / r) ** 2;
          if (v > bv) { bv = v; best = p; }
        }
        if (best) { add(best, false); added++; }
      }
      if (!added) break;
    }
    // 6. a nameless village that still ended up as a point gives way to a real town close by, when that town fits
    for (let k = 0; k < nodes.length; k++) {
      const n = nodes[k];
      if (n.key || n.pinned || n.score > REAL) continue;
      const others = nodes.filter((q) => q !== n);
      const best = pool.filter((p) => !used.has(p.id) && p.score > REAL && dist(p, n) < 0.5 * S && farFrom(p, others, lo))
        .sort((a, b) => b.score - a.score || a.id - b.id)[0];
      if (best) { used.delete(n.id); nodes[k] = Object.assign({}, best, { key: false, pinned: false }); used.add(best.id); }
    }
    nodes.forEach((n, i) => { n.i = i; });
    return nodes;
  }

  /* ---------- 2. the road web ---------- */
  // Bowyer–Watson; returns triangles as index triples
  function delaunay(pts) {
    const n = pts.length;
    if (n < 3) return [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    const d = Math.max(x1 - x0, y1 - y0) * 20, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const P = pts.map((p) => [p.x, p.y]).concat([[mx - d, my - d], [mx + d, my - d], [mx, my + d]]);
    const tri = (a, b, c) => {
      const [ax, ay] = P[a], [bx, by] = P[b], [cx, cy] = P[c], D = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / D;
      const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / D;
      return { v: [a, b, c], ux, uy, r2: (ax - ux) ** 2 + (ay - uy) ** 2 };
    };
    let tris = [tri(n, n + 1, n + 2)];
    for (let i = 0; i < n; i++) {
      const [px, py] = P[i], keep = [], edges = new Map();
      for (const t of tris) {
        if ((px - t.ux) ** 2 + (py - t.uy) ** 2 < t.r2) {
          const [a, b, c] = t.v;
          for (const [u, v] of [[a, b], [b, c], [c, a]]) { const k = u < v ? u + ',' + v : v + ',' + u; edges.set(k, edges.has(k) ? null : [u, v]); }
        } else keep.push(t);
      }
      for (const e of edges.values()) if (e) keep.push(tri(e[0], e[1], i));
      tris = keep;
    }
    return tris.filter((t) => t.v.every((v) => v < n)).map((t) => t.v);
  }
  function edgesOf(tris) {
    const m = new Map();
    for (const [a, b, c] of tris) for (const [u, v] of [[a, b], [b, c], [c, a]]) { const k = Math.min(u, v) + ',' + Math.max(u, v); if (!m.has(k)) m.set(k, [Math.min(u, v), Math.max(u, v)]); }
    return [...m.values()];
  }
  // is the angle at some third point C over a–b wider than maxDeg (C sits almost on the road)?
  function blocked(nodes, a, b, maxDeg) {
    const A = nodes[a], B = nodes[b], c0 = Math.cos((maxDeg * Math.PI) / 180), mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 }, r = dist(A, B) / 2;
    for (const C of nodes) {
      if (C.i === a || C.i === b || dist(C, mid) > r) continue;
      const ux = A.x - C.x, uy = A.y - C.y, vx = B.x - C.x, vy = B.y - C.y;
      if ((ux * vx + uy * vy) / Math.hypot(ux, uy) / Math.hypot(vx, vy) < c0) return true;
    }
    return false;
  }
  // union–find over the roads: returns find(i)
  function components(n, edges) {
    const p = Array.from({ length: n }, (_, i) => i), f = (i) => (p[i] === i ? i : (p[i] = f(p[i])));
    for (const e of edges) p[f(e.a)] = f(e.b);
    return f;
  }

  /* forced: link keys that must be roads (besides edits.links 'add'), e.g. roads reshaped by hand.
     Returns [{ a, b (node indices), k (link key), len, major, forced }]. */
  // the imported sea's point test, or null (js/coast.js; not loaded in every Node check)
  function seaOf(doc) {
    const c = doc.coast;
    if (!c || !Array.isArray(c.rings) || !c.rings.length || !MM.Coast) return null;
    return MM.Coast.prepare(c).test;
  }
  /* Does the straight line a–b cross open sea? Some of it over water is not enough (a road between two towns on the
     same shore cuts across the coves and still goes round by land): some point of it must lie out on the water,
     farther than an eighth of the link (and a hex) from any shore. */
  function overSea(a, b, sea, S) {
    const L = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(2, Math.ceil(L / (S * 0.5))), R = Math.max(S, L / 8);
    for (let i = 1; i < n; i++) {
      const x = a.x + ((b.x - a.x) * i) / n, y = a.y + ((b.y - a.y) * i) / n;
      if (!sea(x, y)) continue;
      let open = true;
      for (let k = 0; k < 12 && open; k++) for (const r of [R * 0.5, R]) if (!sea(x + Math.cos(k * 0.5236) * r, y + Math.sin(k * 0.5236) * r)) { open = false; break; }
      if (open) return true;
    }
    return false;
  }
  function buildNetwork(nodes, doc, P = PARAMS, edits = {}, forced = new Set()) {
    P = params(P);
    const S = spacingUnits(doc, P), links = edits.links || {}, idx = new Map(nodes.map((n) => [String(n.id), n.i]));
    const keyOf = (a, b) => linkKey(nodes[a].id, nodes[b].id);
    const make = (a, b) => ({ a: Math.min(a, b), b: Math.max(a, b), k: keyOf(a, b), len: dist(nodes[a], nodes[b]) });
    const all = edgesOf(delaunay(nodes)).map(([a, b]) => make(a, b)).filter((e) => links[e.k] !== 'remove');
    all.sort((e1, e2) => e1.len - e2.len || e1.a - e2.a || e1.b - e2.b);
    // a link across open water of the imported sea (js/coast.js) is no road; it is only used to join a cut-off piece
    const sea = seaOf(doc);
    if (sea) for (const e of all) e.sea = overSea(nodes[e.a], nodes[e.b], sea, doc.hexSize);

    // keep the direct links within the band; drop longer ones, and ones that run past another point
    const { hi } = band(doc, P);
    let keep = all.filter((e) => !e.sea && e.len <= hi && !blocked(nodes, e.a, e.b, P.bend));
    // roads forced in, whether or not the triangulation has them
    const want = new Set([...forced, ...Object.keys(links).filter((k) => links[k] === 'add')]);
    for (const k of want) {
      if (links[k] === 'remove') continue;
      const [ia, ib] = k.split('-').map((id) => idx.get(id));
      if (ia == null || ib == null || ia === ib) continue;
      let e = keep.find((x) => x.k === k);
      if (!e) { e = all.find((x) => x.k === k) || make(ia, ib); keep.push(e); }
      e.forced = true;
    }
    const has = new Set(keep.map((e) => e.k)), deg = new Array(nodes.length).fill(0);
    keep.forEach((e) => { deg[e.a]++; deg[e.b]++; });
    // no dead ends: a point with a single road gets its next shortest link back, up to half as long again as the band
    for (const e of all) {
      if (has.has(e.k) || e.sea || e.len > 1.5 * hi) continue;
      if ((deg[e.a] < 2 || deg[e.b] < 2) && !blocked(nodes, e.a, e.b, 150)) { keep.push(e); has.add(e.k); deg[e.a]++; deg[e.b]++; }
    }
    // one network: join separate pieces with their shortest triangulation link
    let f = components(nodes.length, keep);
    for (const e of all) if (f(e.a) !== f(e.b)) { keep.push(e); has.add(e.k); deg[e.a]++; deg[e.b]++; f = components(nodes.length, keep); }
    // too many roads at one point: drop its longest ones while both ends keep three
    keep.sort((e1, e2) => e2.len - e1.len || e1.a - e2.a || e1.b - e2.b);
    for (const e of [...keep]) {
      if (e.forced || Math.max(deg[e.a], deg[e.b]) <= 6 || Math.min(deg[e.a], deg[e.b]) <= 3) continue;
      const rest = keep.filter((x) => x !== e), g = components(nodes.length, rest);
      if (g(e.a) === g(e.b)) { keep = rest; deg[e.a]--; deg[e.b]--; }
    }
    keep = thin(nodes, keep, P.degree);
    const edges = keep.map((e) => ({ a: e.a, b: e.b, k: e.k, len: e.len, major: false, forced: !!e.forced }));
    markMajor(nodes, edges, S);
    const major = edits.major || {};
    for (const e of edges) if (major[e.k] != null) e.major = !!major[e.k];
    return edges;
  }

  /* Thin the web to about `target` roads a point: a road whose ends are already joined by a short detour adds little,
     so the roads with the smallest detour go first, a few at a time. Every point keeps at least two roads, and
     forced roads stay. */
  function thin(nodes, keep, target) {
    const n = nodes.length;
    const detour = (list, skip) => {
      const adj = nodes.map(() => []);
      list.forEach((e) => { if (e !== skip) { adj[e.a].push([e.b, e.len]); adj[e.b].push([e.a, e.len]); } });
      const cap = skip.len * 2, d = new Map([[skip.a, 0]]), done = new Set();
      while (true) {
        let u = -1, du = Infinity;
        for (const [v, dv] of d) if (!done.has(v) && dv < du) { du = dv; u = v; }
        if (u < 0 || du > cap) return Infinity;
        if (u === skip.b) return du / skip.len;
        done.add(u);
        for (const [v, l] of adj[u]) if (!done.has(v) && du + l < (d.get(v) ?? Infinity)) d.set(v, du + l);
      }
    };
    for (let round = 0; round < 40; round++) {
      const deg = new Array(n).fill(0);
      keep.forEach((e) => { deg[e.a]++; deg[e.b]++; });
      if ((2 * keep.length) / n <= target) break;
      const cands = keep.filter((e) => !e.forced && deg[e.a] > 2 && deg[e.b] > 2).map((e) => ({ e, r: detour(keep, e) }))
        .filter((c) => c.r < 1.7).sort((x, y) => x.r - y.r || x.e.a - y.e.a || x.e.b - y.e.b);
      const touched = new Set(), drop = new Set(), k = Math.max(1, Math.ceil(keep.length * 0.03));
      for (const { e } of cands) {
        if (drop.size >= k) break;
        if (touched.has(e.a) || touched.has(e.b)) continue;
        drop.add(e); touched.add(e.a); touched.add(e.b);
      }
      if (!drop.size) break;
      keep = keep.filter((e) => !drop.has(e));
    }
    return keep;
  }

  // major roads: the shortest routes between neighbouring key towns
  function markMajor(nodes, edges, S) {
    const keys = nodes.filter((n) => n.key);
    if (keys.length < 2) return;
    const adj = nodes.map(() => []);
    edges.forEach((e, k) => { adj[e.a].push([e.b, k]); adj[e.b].push([e.a, k]); });
    const kk = keys.map((k, n) => Object.assign({}, k, { i: n })), far = 3.4 * S;
    const pairs = keys.length === 2 ? [[0, 1]] : edgesOf(delaunay(keys)).filter(([i, j]) => dist(keys[i], keys[j]) < far && !blocked(kk, i, j, 92));
    for (const [i, j] of pairs) {
      const s = keys[i].i, t = keys[j].i, d = new Array(nodes.length).fill(Infinity), via = new Array(nodes.length).fill(-1), done = new Set();
      d[s] = 0;
      while (true) {
        let u = -1;
        for (let v = 0; v < nodes.length; v++) if (!done.has(v) && (u < 0 || d[v] < d[u])) u = v;
        if (u < 0 || d[u] === Infinity || u === t) break;
        done.add(u);
        for (const [v, k] of adj[u]) { const nd = d[u] + edges[k].len * (edges[k].major ? 0.85 : 1); if (nd < d[v]) { d[v] = nd; via[v] = k; } }
      }
      if (d[t] > 1.5 * dist(keys[i], keys[j])) continue; // the web is too roundabout here: no highway
      for (let v = t; v !== s && via[v] >= 0;) { const e = edges[via[v]]; e.major = true; v = e.a === v ? e.b : e.a; }
    }
  }

  /* ---------- 3. road shapes ----------
     Each road keeps its overall line but wanders: its midpoint is pushed sideways, then the midpoints of the two
     halves, and so on (4 rounds, 16 stretches). Every push has a random aim seeded by the road's two towns (so a road
     keeps its shape between runs), and the ground pulls it off that aim: a builder skirts woods and marsh, stays off
     open water, avoids climbing, and crosses a river once, roughly square, rather than running along it. */

  // the ground as a fine grid (half a hex) over the points, read once from the hexes so the many samples are lookups
  function groundGrid(doc, nodes) {
    const S = doc.hexSize, cell = S * 0.5;
    let x0 = 0, y0 = 0, x1 = doc.width, y1 = doc.height;
    for (const n of nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
    x0 -= 2 * S; y0 -= 2 * S;
    const w = Math.ceil((x1 + 2 * S - x0) / cell), h = Math.ceil((y1 + 2 * S - y0) / cell);
    const cost = new Float32Array(w * h), lev = new Float32Array(w * h), hexes = doc.hexes || {}, sea = seaOf(doc);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const x = x0 + (i + 0.5) * cell, y = y0 + (j + 0.5) * cell, [q, r] = MM.Hex.fromPixel(x, y, doc), hx = hexes[q + ',' + r];
      // the imported sea is water wherever it lies, whatever the hex says
      if (sea && sea(x, y)) { cost[j * w + i] = GROUND.water; if (hx) lev[j * w + i] = hx.e || 0; continue; }
      if (!hx) continue;
      cost[j * w + i] = GROUND[hx.t] || 0; lev[j * w + i] = hx.e || 0;
    }
    return { x0, y0, cell, w, h, cost, lev };
  }
  // rivers as segments with their boxes, filed in coarse buckets so a stretch only tests the river bits near it
  const BUCKET = 64;
  function riverIndex(rivers) {
    const cells = new Map();
    for (const rv of rivers || []) {
      const P = rv.pts;
      for (let i = 1; i < P.length; i++) {
        const [x0, y0] = P[i - 1], [x1, y1] = P[i];
        const r = { x0, y0, x1, y1, bx0: Math.min(x0, x1), bx1: Math.max(x0, x1), by0: Math.min(y0, y1), by1: Math.max(y0, y1), seen: 0 };
        for (let cx = Math.floor(r.bx0 / BUCKET); cx <= Math.floor(r.bx1 / BUCKET); cx++)
          for (let cy = Math.floor(r.by0 / BUCKET); cy <= Math.floor(r.by1 / BUCKET); cy++) {
            const k = cx + ',' + cy;
            (cells.get(k) || cells.set(k, []).get(k)).push(r);
          }
      }
    }
    return { cells, stamp: 0 };
  }
  // the cost of building straight from a to b
  function stretchCost(a, b, w) {
    const S = w.hexSize, G = w.ground, rivers = w.rivers, L = dist(a, b), n = Math.max(1, Math.ceil(L / (S * 0.5))), step = L / n;
    const at = (x, y) => { const i = Math.floor((x - G.x0) / G.cell), j = Math.floor((y - G.y0) / G.cell); return i < 0 || j < 0 || i >= G.w || j >= G.h ? -1 : j * G.w + i; };
    let cost = 0, p = at(a.x, a.y), pc = p < 0 ? 0 : G.cost[p], pe = p < 0 ? 0 : G.lev[p];
    for (let i = 1; i <= n; i++) {
      const t = i / n, k = at(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t), c = k < 0 ? 0 : G.cost[k], e = k < 0 ? 0 : G.lev[k];
      cost += step * (1 + (c + pc) / 2) + Math.abs(e - pe) * S * 1.5;
      pc = c; pe = e;
    }
    const bx0 = Math.min(a.x, b.x), bx1 = Math.max(a.x, b.x), by0 = Math.min(a.y, b.y), by1 = Math.max(a.y, b.y), dx = b.x - a.x, dy = b.y - a.y;
    const stamp = ++rivers.stamp;
    for (let cx = Math.floor(bx0 / BUCKET); cx <= Math.floor(bx1 / BUCKET); cx++)
      for (let cy = Math.floor(by0 / BUCKET); cy <= Math.floor(by1 / BUCKET); cy++)
        for (const r of rivers.cells.get(cx + ',' + cy) || []) {
          if (r.seen === stamp) continue;
          r.seen = stamp;
          if (r.bx1 < bx0 || r.bx0 > bx1 || r.by1 < by0 || r.by0 > by1) continue;
          const ex = r.x1 - r.x0, ey = r.y1 - r.y0, den = dx * ey - dy * ex;
          if (!den) continue;
          const u = ((r.x0 - a.x) * ey - (r.y0 - a.y) * ex) / den, v = ((r.x0 - a.x) * dy - (r.y0 - a.y) * dx) / den;
          if (u < 0 || u > 1 || v < 0 || v > 1) continue;
          const sin = Math.abs(den) / (L * Math.hypot(ex, ey) || 1);
          cost += S * (3 + 6 * (1 - sin)); // each crossing costs a bridge; a slanting one costs more
        }
    return cost;
  }
  // two stretches cross (shared endpoints do not count)
  function segsCross(a, b, c, d) {
    const dx = b.x - a.x, dy = b.y - a.y, ex = d.x - c.x, ey = d.y - c.y, den = dx * ey - dy * ex;
    if (!den) return false;
    const u = ((c.x - a.x) * ey - (c.y - a.y) * ex) / den, v = ((c.x - a.x) * dy - (c.y - a.y) * dx) / den;
    return u > 1e-6 && u < 1 - 1e-6 && v > 1e-6 && v < 1 - 1e-6;
  }
  function segDist(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
  }
  const angDiff = (u, v) => { const d = Math.abs(u - v) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
  // what a wide swing must keep clear of: other towns, the line of other roads, and the roads already leaving its towns
  function swingCost(a, b, w) {
    let c = 0;
    for (const t of w.towns) { const d = segDist(t, a, b); if (d < w.R) c += (1 - d / w.R) ** 2 * w.sp * 4; }
    for (const r of w.roads) if (segsCross(a, b, r.a, r.b)) c += w.sp * 1.5;
    for (const [end, from, to, dirs, own] of [[w.A, a, b, w.dirsA, w.ownA], [w.B, b, a, w.dirsB, w.ownB]]) {
      if (from !== end) continue;
      const ang = Math.atan2(to.y - from.y, to.x - from.x);
      for (const d of dirs) { const g = angDiff(ang, d); if (g < 0.4) c += (1 - g / 0.4) * w.sp; }   // within ~23° of another road
      const off = angDiff(ang, own); if (off > 0.7) c += (off - 0.7) * w.sp * 2;                      // leaving town sideways
    }
    return c;
  }
  /* The road's line: the first two rounds make the big turns (a wide swing, often an S), the last two the small
     wander. Roads differ: about one in four swings wide, the rest less; major roads stay the calmest. */
  const ROUNDS = [1, 0.75, 0.35, 0.15];
  function roadShape(nodes, edges, e, ctx) {
    const A = nodes[e.a], B = nodes[e.b], L = dist(A, B), sp = ctx.sp;
    const rnd = rng(Math.floor(hash2(Math.min(A.id, B.id), Math.max(A.id, B.id)) * 2147483647));
    const wild = rnd() < 0.25 ? 1.5 : 0.7 + rnd() * 0.5, base = L * (e.major ? 0.07 : 0.13) * wild * Math.max(0, ctx.meander || 0);
    if (!(base > 0)) return [{ x: A.x, y: A.y }, { x: B.x, y: B.y }];
    const reach = L * 0.5, bx0 = Math.min(A.x, B.x) - reach, bx1 = Math.max(A.x, B.x) + reach, by0 = Math.min(A.y, B.y) - reach, by1 = Math.max(A.y, B.y) + reach;
    const inBox = (p) => p.x > bx0 && p.x < bx1 && p.y > by0 && p.y < by1;
    const dirsAt = (n) => edges.filter((o) => o !== e && (o.a === n.i || o.b === n.i)).map((o) => { const m = nodes[o.a === n.i ? o.b : o.a]; return Math.atan2(m.y - n.y, m.x - n.x); });
    const w = {
      hexSize: ctx.hexSize, ground: ctx.ground, rivers: ctx.rivers,
      A, B, sp, R: sp * 0.3,
      towns: nodes.filter((n) => n !== A && n !== B && inBox(n)),
      roads: edges.filter((o) => o.a !== e.a && o.a !== e.b && o.b !== e.a && o.b !== e.b).map((o) => ({ a: nodes[o.a], b: nodes[o.b] })).filter((r) => inBox(r.a) || inBox(r.b)),
      dirsA: dirsAt(A), dirsB: dirsAt(B), ownA: Math.atan2(B.y - A.y, B.x - A.x), ownB: Math.atan2(A.y - B.y, A.x - B.x),
    };
    let pts = [A, B];
    ROUNDS.forEach((f, round) => {
      const amp = base * f, next = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], sl = dist(a, b), nx = -(b.y - a.y) / sl, ny = (b.x - a.x) / sl;
        const t = 0.5 + (rnd() - 0.5) * 0.2, mx = a.x + (b.x - a.x) * t, my = a.y + (b.y - a.y) * t;
        // the first swing always means it: at least half its full size, to one side or the other
        const r = rnd() * 2 - 1, aim = (round === 0 ? Math.sign(r) * (0.5 + Math.abs(r) * 0.5) : r) * amp;
        let best = null, bc = Infinity;
        for (let k = -4; k <= 4; k++) {
          const off = aim + k * amp * 0.5, m = { x: mx + nx * off, y: my + ny * off };
          const c = stretchCost(a, m, w) + stretchCost(m, b, w) + swingCost(a, m, w) + swingCost(m, b, w) + ((off - aim) / amp) ** 2 * sl * 0.05;
          if (c < bc) { bc = c; best = m; }
        }
        next.push(best, b);
      }
      pts = next;
    });
    // two rounds of corner cutting turn the 16 stretches into smooth bends
    for (let n = 0; n < 2; n++) {
      const out = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        if (i > 1) out.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
        if (i < pts.length - 1) out.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
      }
      out.push(pts[pts.length - 1]);
      pts = out;
    }
    return pts.map((p) => ({ x: p.x, y: p.y }));
  }
  // every road's line, [{x, y}] from its a end to its b end
  function shapeRoads(nodes, edges, doc, P = PARAMS) {
    P = params(P);
    const ctx = { sp: spacingUnits(doc, P), meander: P.meander, hexSize: doc.hexSize, ground: groundGrid(doc, nodes), rivers: riverIndex(doc.rivers) };
    return edges.map((e) => roadShape(nodes, edges, e, ctx));
  }

  /* ---------- all three ----------
     places: MM.Places records ({ id, name, lat, lon, code, pop, x, y }), over the map plus margin(doc, P).
     opt.shapes false: straight roads (fast, for a live preview).
     Returns { params, nodes: [{ id, name, lat, lon, code, pop, x, y, key, pinned, inMap }],
               edges: [{ id, k, a, b (node ids, a < b), major, forced, hand, km (along the road), dist (km, town to town),
                       band ('short' | 'long' when dist is outside the band, else absent), pts: [[x, y], …] from a to b }] }. */
  function plan(doc, places, P = PARAMS, edits = {}, opt = {}) {
    P = params(P);
    const hand = new Map();
    for (const r of doc.roads || []) if (r.net && r.hand && r.pts.length >= 2) hand.set(r.id, r.pts);
    const nodes = choosePoints(places, doc, P, edits);
    const edges = buildNetwork(nodes, doc, P, edits, new Set([...hand.keys()].map((id) => id.slice(1))));
    const shapes = opt.shapes === false ? edges.map((e) => [nodes[e.a], nodes[e.b]]) : shapeRoads(nodes, edges, doc, P);
    const kmPerUnit = doc.geo.mpu / 1000, { lo, hi } = band(doc, P), eps = 1e-6;
    return {
      params: P,
      nodes: nodes.map((n) => {
        const lb = (edits.labels || {})[n.id];
        return Object.assign({ id: n.id, name: n.name, lat: n.lat, lon: n.lon, code: n.code, pop: n.pop, x: n.x, y: n.y, key: n.key, pinned: n.pinned, inMap: n.inMap }, lb ? { labelDx: lb[0], labelDy: lb[1] } : {});
      }),
      edges: edges.map((e, i) => {
        // a road always runs from the point with the lower id to the other, so a saved shape keeps its direction
        const flip = +nodes[e.a].id > +nodes[e.b].id, A = nodes[flip ? e.b : e.a], B = nodes[flip ? e.a : e.b];
        const id = 'c' + e.k, own = hand.get(id);
        let pts = own ? own.map((p) => [p[0], p[1]]) : shapes[i].map((p) => [p.x, p.y]);
        if (!own && flip) pts.reverse();
        // a hand-shaped road's ends follow its points
        if (own) { pts[0] = [A.x, A.y]; pts[pts.length - 1] = [B.x, B.y]; }
        const km = pathLength(pts.map(([x, y]) => ({ x, y }))) * kmPerUnit;
        const out = e.len < lo - eps ? 'short' : e.len > hi + eps ? 'long' : null;
        const cls = edits.cls && edits.cls[e.k];
        return Object.assign({ id, k: e.k, a: A.id, b: B.id, major: e.major, forced: e.forced, hand: !!own, km, dist: e.len * kmPerUnit, pts }, out ? { band: out } : {}, cls ? { cls } : {});
      }),
    };
  }

  /* ---------- the map file ----------
     A campaign map is an ordinary map with doc.kind = 'campaign' and doc.network:
       { v: 1, params (PARAMS), show: 'none' | 'km' (the road badges),
         nodes: [{ id, name, lat, lon, code, pop, x, y, key, pinned? }],
         edges: [{ id, a, b (node ids, a < b), major, km (along the road), dist (km, town to town), band? }],
         edits (see the top of this file) }
     Each edge's line is the road in doc.roads with the same id and `net: true` (`hand: true` once reshaped by hand), so
     the shared road drawing, verges and bridges draw it. The grid is always hidden; the hexes are only the terrain
     detail, terrainM(doc) metres across. Whether a point is on the sheet is not stored: paper changes can move it. */
  const SHOW = ['none', 'km'];
  const isCampaign = (doc) => !!doc && doc.kind === 'campaign';
  const blankEdits = () => ({ removed: [], pinned: [], key: {}, names: {}, moved: {}, links: {}, major: {}, labels: {} });
  const blankNetwork = () => ({ v: 1, params: Object.assign({}, PARAMS), show: 'none', nodes: [], edges: [], edits: blankEdits() });
  const terrainM = (doc) => doc.hexSize * SQ3 * doc.geo.mpu;
  /* the terrain detail: metres across one hidden hex (sets the hex size; the ground scale stays). River widths are
     in hexes, so they are rescaled to stay as wide on paper. */
  function setTerrain(doc, metres) {
    const old = doc.hexSize;
    doc.hexSize = metres / SQ3 / doc.geo.mpu;
    if (old > 0 && isCampaign(doc)) for (const r of doc.rivers || []) if (typeof r.size === 'number') r.size *= old / doc.hexSize;
    return doc;
  }
  const onSheet = (doc, n) => n.x >= 0 && n.y >= 0 && n.x <= doc.width && n.y <= doc.height;

  // turn doc (a new map, sized to its paper) into an empty campaign map over widthKm of ground centred on lat, lon
  function setup(doc, { lat, lon, widthKm, terrain = 1000 }) {
    doc.kind = 'campaign';
    doc.geo = { lat, lon, x: doc.width / 2, y: doc.height / 2, mpu: (widthKm * 1000) / doc.width };
    setTerrain(doc, terrain);
    Object.assign(doc.style, STYLE);
    doc.network = blankNetwork();
    return doc;
  }

  /* ---------- the look ----------
     Mark sizes are read on a reference hex on every map with hidden hexes: see js/kinds.js (markScale, renderDoc). */
  const K = MM.Kinds;
  const { REF_HEX_MM, MARK_KEYS, markScale, renderDoc } = K;
  const STYLE = K.STYLE.campaign;

  /* Where each point's name goes: beside its dot on the side that hides the least (other names, dots, roads, the
     sheet edge). Key towns are placed first, then the rest by size. roads: road lines [[x, y], …] to keep clear of;
     measure(text, font, spacing px) gives a text's width. A point with labelDx / labelDy (moved by hand) keeps it.
     Returns [{ n, text, font, spacing, size, x, y }] with x, y the left end of the text's middle line. */
  function placeNames(doc, roads, measure) {
    const net = doc.network, st = doc.style, mm = MM.PXMM || 5, rects = [];
    const nodes = net.nodes.filter((n) => onSheet(doc, n));
    // road samples about 1 mm apart, filed in buckets, leaving out the bits next to the points
    const B = 40, cells = new Map(), file = (x, y) => { const k = Math.floor(x / B) + ',' + Math.floor(y / B); (cells.get(k) || cells.set(k, []).get(k)).push(x, y); };
    for (const P of roads) {
      let run = 0;
      for (let i = 1; i < P.length; i++) {
        run += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
        if (run < mm) continue;
        run = 0;
        const [x, y] = P[i], [ax, ay] = P[0], [bx, by] = P[P.length - 1];
        if (Math.hypot(x - ax, y - ay) > 2 * mm && Math.hypot(x - bx, y - by) > 2 * mm) file(x, y);
      }
    }
    const roadHits = (r) => {
      let s = 0;
      for (let cx = Math.floor(r.x0 / B); cx <= Math.floor(r.x1 / B); cx++) for (let cy = Math.floor(r.y0 / B); cy <= Math.floor(r.y1 / B); cy++) {
        const a = cells.get(cx + ',' + cy);
        if (a) for (let i = 0; i < a.length; i += 2) if (a[i] > r.x0 && a[i] < r.x1 && a[i + 1] > r.y0 && a[i + 1] < r.y1) s += 6;
      }
      return s;
    };
    const hits = (r) => {
      let s = roadHits(r);
      for (const q of rects) { const ox = Math.min(r.x1, q.x1) - Math.max(r.x0, q.x0), oy = Math.min(r.y1, q.y1) - Math.max(r.y0, q.y0); if (ox > 0 && oy > 0) s += 50 + ox * oy; }
      for (const n of nodes) if (n.x > r.x0 - 6 && n.x < r.x1 + 6 && n.y > r.y0 - 6 && n.y < r.y1 + 6) s += 400;
      if (r.x0 < 4 || r.y0 < 4 || r.x1 > doc.width - 4 || r.y1 > doc.height - 4) s += 5000;
      return s;
    };
    const out = [], order = nodes.slice().sort((a, b) => b.key - a.key || (b.pop || 0) - (a.pop || 0) || a.id - b.id);
    for (const n of order) {
      const size = (n.key ? st.netKeyLabel : st.netLabel) * mm, weight = n.key ? st.labelWeight : 600;
      const font = `${weight} ${size}px "${st.labelFont}"`, spacing = n.key ? 0.06 * size : 0;
      const text = n.key ? n.name.toUpperCase() : n.name, w = measure(text, font, spacing), h = size * 0.8;
      const gap = ((n.key ? st.netKeyDot * 1.6 : st.netDot) + 0.6) * mm;
      let best;
      if (n.labelDx != null && n.labelDy != null) best = { x0: n.x + n.labelDx, y0: n.y + n.labelDy - h / 2, x1: n.x + n.labelDx + w, y1: n.y + n.labelDy + h / 2 };
      else {
        const opts = [[gap, -h / 2], [-gap - w, -h / 2], [-w / 2, -gap - h], [-w / 2, gap], [gap * 0.7, -gap * 0.7 - h], [gap * 0.7, gap * 0.7], [-gap * 0.7 - w, -gap * 0.7 - h], [-gap * 0.7 - w, gap * 0.7]];
        let bs = Infinity;
        opts.forEach(([ox, oy], k) => { const r = { x0: n.x + ox, y0: n.y + oy, x1: n.x + ox + w, y1: n.y + oy + h }, s = hits(r) + k * 2; if (s < bs) { bs = s; best = r; } });
      }
      rects.push(best);
      out.push({ n, text, font, spacing, size, x: best.x0, y: (best.y0 + best.y1) / 2 });
    }
    return out;
  }

  // Douglas–Peucker on [[x, y], …]: the points needed to stay within eps of the line
  function simplify(pts, eps) {
    const n = pts.length;
    if (n < 3) return pts.slice();
    const keep = new Uint8Array(n), stack = [0, n - 1];
    keep[0] = keep[n - 1] = 1;
    while (stack.length) {
      const b = stack.pop(), a = stack.pop(), [ax, ay] = pts[a], dx = pts[b][0] - ax, dy = pts[b][1] - ay, L = Math.hypot(dx, dy) || 1e-9;
      let best = -1, bd = eps;
      for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L; if (d > bd) { bd = d; best = i; } }
      if (best >= 0) { keep[best] = 1; stack.push(a, best, best, b); }
    }
    return pts.filter((_, i) => keep[i]);
  }
  /* Write a plan into the doc: doc.network (its edits stay) and the network's roads in doc.roads. A road's line is
     thinned to the points that keep it within 0.15 mm of the generated line, since the renderer draws a smooth curve
     through a road's points anyway; that leaves a road a handful of points to drag. A road's width is kept when its
     class stays. Roads that are not the network's are left alone. */
  const ROUND = (v) => Math.round(v * 10) / 10;
  function applyNetwork(doc, pl) {
    const net = doc.network || (doc.network = blankNetwork()), eps = 0.15 * (MM.PXMM || 5);
    net.params = Object.assign({}, pl.params);
    net.made = madeKey(net.params, net.edits);
    net.nodes = pl.nodes.map((n) => Object.assign({ id: n.id, name: n.name, lat: n.lat, lon: n.lon, code: n.code, pop: n.pop, x: ROUND(n.x), y: ROUND(n.y), key: n.key },
      n.pinned ? { pinned: true } : {}, n.labelDx != null ? { labelDx: n.labelDx, labelDy: n.labelDy } : {}));
    net.edges = pl.edges.map((e) => Object.assign({ id: e.id, a: e.a, b: e.b, major: e.major, km: ROUND(e.km), dist: ROUND(e.dist) }, e.band ? { band: e.band } : {}, e.cls ? { cls: e.cls } : {}));
    const old = new Map(doc.roads.filter((r) => r.net).map((r) => [r.id, r])), width = (cls) => (MM.ROAD_CLASSES || []).find((c) => c[0] === cls)?.[2] ?? (cls === 'main' ? 1.7 : 1);
    doc.roads = doc.roads.filter((r) => !r.net).concat(pl.edges.map((e) => {
      const cls = e.cls || (e.major ? 'main' : 'road'), o = old.get(e.id), pts = (e.hand ? e.pts : simplify(e.pts, eps)).map(([x, y]) => [ROUND(x), ROUND(y)]);
      return Object.assign({ id: e.id, pts, cls, w: o && o.cls === cls ? o.w : width(cls), net: true }, e.hand ? { hand: true } : {});
    }));
    return doc;
  }
  // what the network was last made with (its settings and edits), so the panel can tell when they have changed since
  const madeKey = (params, edits) => JSON.stringify([params, edits]);
  // the ground moved (a new centre or scale): the points and roads go, the settings and edits stay
  function dropNetwork(doc) {
    const net = doc.network;
    if (!net) return doc;
    net.nodes = []; net.edges = []; delete net.made;
    doc.roads = doc.roads.filter((r) => !r.net);
    return doc;
  }
  // generate again from the places, with the doc's settings and edits
  function regenerate(doc, places, opt) {
    const net = doc.network || blankNetwork();
    return applyNetwork(doc, plan(doc, places, net.params, net.edits, opt));
  }
  // a loaded map: a campaign map gets every part of its network filled in; any other map loses them
  function normalize(doc) {
    if (!isCampaign(doc)) { if (MM.Kinds.of(doc) === 'hex') delete doc.kind; delete doc.network; return doc; } // an area map keeps its kind
    const net = (doc.network = Object.assign(blankNetwork(), doc.network));
    net.params = Object.assign({}, PARAMS, net.params);
    net.edits = Object.assign(blankEdits(), net.edits);
    // steps are gone (every move is one road): maps made before keep their km
    delete net.params.kmStep; delete net.edits.steps;
    if (net.show === 'steps') net.show = 'km';
    if (!SHOW.includes(net.show)) net.show = 'none';
    net.nodes = (net.nodes || []).filter((n) => n && n.id != null && Number.isFinite(n.x) && Number.isFinite(n.y));
    const ids = new Set(net.nodes.map((n) => n.id));
    net.edges = (net.edges || []).filter((e) => e && ids.has(e.a) && ids.has(e.b));
    for (const e of net.edges) delete e.steps;
    if (doc.style) doc.style.gridMode = 'none';
    return doc;
  }

  /* ---------- editing by hand ----------
     Each edit is recorded in network.edits, so generating again keeps it. Some show at once (a name, a place, a
     class, a reshaped road); the rest change which points and roads there are, and the caller generates the
     network again after them (regenerate, with the settlements). They return what the caller needs to know. */
  const nodeById = (doc, id) => doc.network.nodes.find((n) => n.id === id) || null;
  const edgeById = (doc, id) => doc.network.edges.find((e) => e.id === id) || null;
  const roadById = (doc, id) => doc.roads.find((r) => r.net && r.id === id) || null;
  const edgesAt = (doc, id) => doc.network.edges.filter((e) => e.a === id || e.b === id);
  // the edits change what the network is made with; the ones applied straight away keep it up to date
  const remade = (doc) => { doc.network.made = madeKey(doc.network.params, doc.network.edits); };
  // a road's straight length now, in km (from its towns as they stand), and whether it is outside the band
  function roadDist(doc, e) { const A = nodeById(doc, e.a), B = nodeById(doc, e.b); return A && B ? (dist(A, B) * doc.geo.mpu) / 1000 : 0; }
  function bandOf(doc, e) { const d = roadDist(doc, e), b = band(doc, doc.network.params); return d < b.loKm - 0.05 ? 'short' : d > b.hiKm + 0.05 ? 'long' : null; }
  // the point nearest (x, y) within tol, or null
  function pointAt(doc, x, y, tol) {
    let best = null, bd = tol;
    for (const n of doc.network.nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; best = n; } }
    return best;
  }
  // a point moved by hand: it stays there, and the ends of its roads come along
  function movePoint(doc, id, x, y) {
    const n = nodeById(doc, id);
    if (!n) return;
    n.x = x; n.y = y;
    doc.network.edits.moved[id] = [x, y];
    for (const e of edgesAt(doc, id)) {
      const r = roadById(doc, e.id);
      if (r && r.pts.length) r.pts[e.a === id ? 0 : r.pts.length - 1] = [x, y];
    }
    remade(doc);
  }
  function rename(doc, id, name) {
    const n = nodeById(doc, id);
    if (!n) return;
    n.name = name;
    doc.network.edits.names[id] = name;
    remade(doc);
  }
  // where a point's name sits, from its point (null: placed by itself again)
  function placeName(doc, id, d) {
    const n = nodeById(doc, id);
    if (!n) return;
    if (d) { n.labelDx = d[0]; n.labelDy = d[1]; doc.network.edits.labels[id] = [d[0], d[1]]; }
    else { delete n.labelDx; delete n.labelDy; delete doc.network.edits.labels[id]; }
    remade(doc);
  }
  // chaussée (major) or road
  function setMajor(doc, edgeId, major) {
    setClass(doc, edgeId, major ? 'main' : 'road');
  }
  // set a campaign link's class ('main', 'road', 'track', 'railroad')
  function setClass(doc, edgeId, cls) {
    const e = edgeById(doc, edgeId), r = roadById(doc, edgeId);
    if (!e) return;
    const k = edgeId.slice(1), ed = doc.network.edits, major = cls === 'main';
    e.major = major;
    ed.major[k] = major;
    if (cls === 'main' || cls === 'road') {
      delete e.cls;
      if (ed.cls) { delete ed.cls[k]; if (!Object.keys(ed.cls).length) delete ed.cls; }
    } else {
      e.cls = cls;
      (ed.cls || (ed.cls = {}))[k] = cls;
    }
    if (r) { r.cls = cls; r.w = (MM.ROAD_CLASSES || []).find((c) => c[0] === cls)?.[2] ?? (major ? 1.7 : 1); }
    remade(doc);
  }
  // a road's line changed by hand: kept when the network is generated again; its km follow the line
  function reshaped(doc, edgeId) {
    const r = roadById(doc, edgeId), e = edgeById(doc, edgeId);
    if (!r) return;
    r.hand = true;
    if (e) e.km = Math.round(pathLength(r.pts.map(([x, y]) => ({ x, y }))) * doc.geo.mpu / 100) / 10;
  }
  // --- the edits after which the network is generated again ---
  // a point taken away: never chosen again (the gap is refilled), and anything set for it goes
  function removePoint(doc, id) {
    const ed = doc.network.edits;
    if (!ed.removed.includes(id)) ed.removed.push(id);
    ed.pinned = ed.pinned.filter((p) => p !== id);
    for (const k of ['key', 'names', 'moved', 'labels']) delete ed[k][id];
    for (const k of Object.keys(ed.links)) if (k.split('-').includes(String(id))) delete ed.links[k];
    doc.roads = doc.roads.filter((r) => !(r.net && edgesAt(doc, id).some((e) => e.id === r.id)));
  }
  // a place that must be a point (and is no longer removed)
  function pin(doc, id, on = true) {
    const ed = doc.network.edits;
    ed.removed = ed.removed.filter((p) => p !== id);
    ed.pinned = ed.pinned.filter((p) => p !== id);
    if (on) ed.pinned.push(id);
  }
  // key town by hand (null: by size again)
  function setKey(doc, id, on) {
    const ed = doc.network.edits;
    if (on == null) delete ed.key[id]; else ed.key[id] = !!on;
  }
  // would taking this road away split the network in two?
  function splits(doc, edgeId) {
    const net = doc.network, adj = new Map(net.nodes.map((n) => [n.id, []]));
    for (const e of net.edges) if (e.id !== edgeId && adj.has(e.a) && adj.has(e.b)) { adj.get(e.a).push(e.b); adj.get(e.b).push(e.a); }
    const e0 = edgeById(doc, edgeId);
    if (!e0) return false;
    const seen = new Set([e0.a]), todo = [e0.a];
    while (todo.length) for (const v of adj.get(todo.pop()) || []) if (!seen.has(v)) { seen.add(v); todo.push(v); }
    return !seen.has(e0.b);
  }
  // a road taken away: never built again
  function removeRoad(doc, edgeId) {
    const k = edgeId.slice(1), ed = doc.network.edits;
    ed.links[k] = 'remove';
    delete ed.major[k];
    if (ed.cls) { delete ed.cls[k]; if (!Object.keys(ed.cls).length) delete ed.cls; }
    doc.roads = doc.roads.filter((r) => !(r.net && r.id === edgeId));
  }
  // a road drawn by hand between two points, along pts (its ends on the points): always built, with this line
  function addRoad(doc, a, b, pts, cls = 'road') {
    const k = linkKey(a, b), id = 'c' + k, A = nodeById(doc, a), B = nodeById(doc, b);
    if (!A || !B || a === b) return null;
    const ed = doc.network.edits;
    ed.links[k] = 'add';
    if (cls === 'main') ed.major[k] = true;
    else if (cls !== 'road') (ed.cls || (ed.cls = {}))[k] = cls;
    let line = pts.map((p) => [p[0], p[1]]);
    if (+a > +b) line.reverse(); // a road runs from the point with the lower id
    const lo = +a < +b ? A : B, hi = +a < +b ? B : A;
    line[0] = [lo.x, lo.y]; line[line.length - 1] = [hi.x, hi.y];
    const w = (MM.ROAD_CLASSES || []).find((c) => c[0] === cls)?.[2] ?? 1;
    doc.roads = doc.roads.filter((r) => !(r.net && r.id === id));
    doc.roads.push({ id, pts: line, cls, w, net: true, hand: true });
    return id;
  }
  // a road's end moved from one point onto another: the old road goes, a road to the new point comes, same line
  function reconnect(doc, edgeId, fromId, toId) {
    const e = edgeById(doc, edgeId), r = roadById(doc, edgeId);
    if (!e || !r || fromId === toId) return null;
    const other = e.a === fromId ? e.b : e.a;
    if (other === toId) return null;
    const pts = e.a === other ? r.pts : r.pts.slice().reverse(), cls = r.cls || 'road'; // from the end that stays
    removeRoad(doc, edgeId);
    return addRoad(doc, other, toId, pts, cls);
  }
  // a road handed back to the generator's line (a road drawn by hand stays: its link is still forced in)
  function resetShape(doc, edgeId) {
    const r = roadById(doc, edgeId);
    if (r) delete r.hand;
  }

  /* ---------- editing the graph (graph view) ----------
     Local edits: each changes only what it touches, and nothing is generated again; the network as it stands is the
     one confirmed. Roads made or moved here are straight and marked `unshaped` (and the network too) until
     shapeNetwork() draws their lines, on the way back to the painted map. Every edit is recorded (moved, links,
     removed, pinned), so settings that make the network again keep them. */
  function markUnshaped(doc, r) { if (r && !r.hand) { r.unshaped = true; doc.network.unshaped = true; } }
  // a town moved: its roads are shaped again later (a road shaped by hand keeps its line, its end moves along)
  function graphMove(doc, id, x, y) {
    movePoint(doc, id, x, y);
    for (const e of edgesAt(doc, id)) markUnshaped(doc, roadById(doc, e.id));
  }
  // two towns joined by a new road (null if they already are)
  function graphConnect(doc, a, b) {
    const A = nodeById(doc, a), B = nodeById(doc, b), k = linkKey(a, b), id = 'c' + k;
    if (!A || !B || a === b || edgeById(doc, id)) return null;
    doc.network.edits.links[k] = 'add';
    const lo = +a < +b ? A : B, hi = lo === A ? B : A, d = (dist(A, B) * doc.geo.mpu) / 1000;
    doc.network.edges.push({ id, a: lo.id, b: hi.id, major: false, km: Math.round(d * 10) / 10, dist: Math.round(d * 10) / 10 });
    const r = { id, pts: [[lo.x, lo.y], [hi.x, hi.y]], cls: 'road', w: 1, net: true };
    doc.roads.push(r);
    markUnshaped(doc, r);
    remade(doc);
    return id;
  }
  // a road taken away (never built again)
  function graphDisconnect(doc, edgeId) {
    removeRoad(doc, edgeId);
    doc.network.edges = doc.network.edges.filter((e) => e.id !== edgeId);
    remade(doc);
  }
  // a town taken off the map: back among the settlements not chosen, never chosen again unless added back; its roads go
  function graphRemoveTown(doc, id) {
    const gone = new Set(edgesAt(doc, id).map((e) => e.id));
    removePoint(doc, id);
    doc.network.nodes = doc.network.nodes.filter((n) => n.id !== id);
    doc.network.edges = doc.network.edges.filter((e) => !gone.has(e.id));
    remade(doc);
  }
  // a settlement (an MM.Places record) made a town: always a point from now on, with no roads until joined
  function graphAddTown(doc, p) {
    if (nodeById(doc, p.id)) return null;
    pin(doc, p.id);
    const ed = doc.network.edits, mv = ed.moved[p.id];
    const n = { id: p.id, name: ed.names[p.id] ?? p.name, lat: p.lat, lon: p.lon, code: p.code, pop: p.pop || 0, x: mv ? mv[0] : p.x, y: mv ? mv[1] : p.y, key: false, pinned: true };
    doc.network.nodes.push(n);
    remade(doc);
    return n;
  }
  /* Draw the lines of the roads marked unshaped, among the network as it stands (no town or road changes): the same
     wandering line the generator draws. Their km follow the line. */
  function shapeNetwork(doc) {
    const net = doc.network, P = params(net.params), idx = new Map(net.nodes.map((n, i) => [n.id, i]));
    const nodes = net.nodes.map((n, i) => Object.assign({}, n, { i }));
    const edges = net.edges.filter((e) => idx.has(e.a) && idx.has(e.b)).map((e) => ({ a: idx.get(e.a), b: idx.get(e.b), major: e.major, ref: e }));
    const todo = edges.filter((e) => { const r = roadById(doc, e.ref.id); return r && r.unshaped && !r.hand; });
    if (todo.length) {
      const ctx = { sp: spacingUnits(doc, P), meander: P.meander, hexSize: doc.hexSize, ground: groundGrid(doc, nodes), rivers: riverIndex(doc.rivers) };
      const eps = 0.15 * (MM.PXMM || 5);
      for (const e of todo) {
        let pts = roadShape(nodes, edges, e, ctx).map((p) => [p.x, p.y]);
        if (+nodes[e.a].id > +nodes[e.b].id) pts.reverse(); // from the end with the lower id
        const r = roadById(doc, e.ref.id);
        e.ref.km = ROUND(pathLength(pts.map(([x, y]) => ({ x, y }))) * doc.geo.mpu / 1000);
        r.pts = simplify(pts, eps).map(([x, y]) => [ROUND(x), ROUND(y)]);
      }
    }
    for (const r of doc.roads) if (r.net) delete r.unshaped;
    delete net.unshaped;
    return todo.length;
  }

  MM.Campaign = {
    PARAMS, SKIP, REAL, GROUND, SHOW, linkKey, roadId, margin, score, candidates, choosePoints, delaunay, edgesOf, buildNetwork, shapeRoads, plan,
    isCampaign, blankNetwork, terrainM, setTerrain, onSheet, setup, simplify, applyNetwork, regenerate, normalize,
    REF_HEX_MM, MARK_KEYS, STYLE, markScale, renderDoc, placeNames, madeKey, dropNetwork,
    nodeById, edgeById, roadById, edgesAt, pointAt, movePoint, rename, placeName, setMajor, setClass, reshaped, band, roadDist, bandOf,
    removePoint, pin, setKey, splits, removeRoad, addRoad, reconnect, resetShape,
    graphMove, graphConnect, graphDisconnect, graphRemoveTown, graphAddTown, shapeNetwork,
  };
})();
