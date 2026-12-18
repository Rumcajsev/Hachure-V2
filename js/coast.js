/* Sea and ocean shorelines from OpenStreetMap, through OpenFreeMap's vector tiles (the OpenMapTiles "water" layer,
   class "ocean": the OSM coastline closed into sea polygons). No DOM, so Node can run it too (load it after util.js,
   hex.js and geo.js; read() also needs sources.js, mvt.js and osm.js).

     1. raw (read): the ocean rings of every tile over the map plus two hexes, in tile units; kept in memory only.
     2. build: each ring is cut at its own tile's edge and the cut edges dropped, so what is left is shoreline; the
        pieces are joined across the tile edges into whole shorelines (no seams), turned into map units, cut at the
        map plus a hex, simplified to `detail` hexes (a simplified line that would cross another, or itself, gets
        points back until it does not, so narrow straits and spits stay open) and closed into sea rings along the cut.
        Islands down to about a tolerance across are kept.
     3. align: the drawn shore left where it runs, drawn towards the hex edges, or along them alone (see ALIGNS).
     4. apply: the rings saved with the map (doc.coast) and, by choice, the hexes mostly at sea painted water.

   doc.coast = { v: 1, id, source, read, osm (OSM data date), z (tile zoom read), detail (hexes),
                 align ('natural' | 'guided' | 'hex'), share (of a hex at sea that makes it water), hexRule,
                 x, y, lat, lon, mpu (a map point and its ground point when read, see stale()),
                 area: [x0, y0, x1, y1] (the map area it was read for), rings: [[[x, y], …], …] (as drawn),
                 painted: ['q,r', …] (the hexes these shores made water) }
   A record saved before align / share / painted reads as natural, a half and none.
   The sea is the even-odd fill of the rings (an island is a ring inside a ring), in map units. Every look draws it
   from these rings, and the water hexes it touches are left to it (renderDoc), so hex water never pokes past the
   shore; the hexes stay the game's terrain. The detail is geography (how closely the line follows the real coast);
   each look's own smoothing and wobble of the shore is drawn on top of it and is a style setting.
   Extend map moves the rings, x / y and area (MM.shiftContent). */
(function () {
  const MM = window.MM;
  const Geo = MM.Geo, Hex = MM.Hex, SQ3 = Math.sqrt(3);

  // detail: the simplification tolerance in hexes (across flats); the slider runs on a log scale between MIN and MAX
  const DETAIL = 0.04, MIN = 0.01, MAX = 0.2;
  const STOPS = [[0.01, 'High'], [0.04, 'Balanced'], [0.1, 'Low'], [0.2, 'Very low']];
  const HEX_RULES = ['clear', 'all', 'none'];
  /* The settings, each on its own (both the World tab card and New map show them, in this order):
       detail: how closely the line follows the real coast (above);
       align: how the drawn shore sits on the hex grid: natural (where it truly runs, across the hexes), guided (drawn
              gently towards hex edges near it, keeping bays, spits and islands) or hex (only along hex edges);
       share: how much of a hex must be sea for the game to count it water (also which hexes the hex-aligned shore
              takes in), worked on the true shore whatever the alignment;
       hexRule: what happens to the game's hexes (see hexChanges). */
  const ALIGNS = [
    ['natural', 'Natural', 'The true shore, cutting across hexes where it runs.'],
    ['guided', 'Guided', 'Drawn gently towards the hex edges near it, keeping bays, spits and islands.'],
    ['hex', 'Hex-aligned', 'Only along hex edges: each hex is wholly sea or wholly land.'],
  ];
  const SHARES = [[0.5, 'Over half of it is sea'], [0.25, 'A quarter of it is sea'], [0.75, 'Three quarters of it are sea']];
  const RULES = [['clear', 'Paint water, keep hand-painted terrain'], ['all', 'Paint water on every such hex'], ['none', 'Leave the hexes unchanged']];
  const ALIGN = 'natural', SHARE = 0.5;
  const clampAlign = (a) => (ALIGNS.some((x) => x[0] === a) ? a : ALIGN);
  const clampShare = (v) => (Number.isFinite(+v) && +v >= 0.05 && +v <= 0.95 ? +v : SHARE);
  const clampRule = (r) => (HEX_RULES.includes(r) ? r : 'clear');
  const alignName = (a) => (ALIGNS.find((x) => x[0] === a) || ALIGNS[0])[1];
  // every setting, filled in and checked: { detail, align, share, hexRule }
  const settings = (o = {}) => ({ detail: clampDetail(o.detail), align: clampAlign(o.align), share: clampShare(o.share), hexRule: clampRule(o.hexRule) });
  const MAX_TILES = 250, MAX_Z = 14;
  const hexW = (doc) => doc.hexSize * SQ3;
  const clampDetail = (d) => Math.max(MIN, Math.min(MAX, +d || DETAIL));
  const detailName = (d) => { let best = STOPS[0]; for (const s of STOPS) if (Math.abs(Math.log(d / s[0])) < Math.abs(Math.log(d / best[0]))) best = s; return best[1]; };

  /* What to read: the tile zoom whose pixels are no bigger than the tolerance (so the tiles carry the detail asked
     for), lowered while the map would need more than MAX_TILES. clip: the map plus a hex, where the shore is cut;
     the tiles cover the map plus two hexes, so every cut lies on joined shoreline. */
  function plan(doc, detail = DETAIL) {
    const tol = clampDetail(detail) * hexW(doc), m = hexW(doc);
    const tolM = tol * doc.geo.mpu, lat = doc.geo.lat;
    let z = MAX_Z;
    while (z > 4 && Geo.merc.res(lat, z - 1) <= tolM) z--;
    const bbox = Geo.bbox(doc, 2 * m);
    while (z > 4 && Geo.merc.tiles(bbox, z).length > MAX_TILES) z--;
    return { z, tiles: Geo.merc.tiles(bbox, z), tol, clip: { x0: -m, y0: -m, x1: doc.width + m, y1: doc.height + m } };
  }

  /* The ocean rings of the tiles over the map. Returns raw = { z, extent, version, tiles: [{ z, x, y, tx, rings }] }
     with rings in tile units (closed, no repeated last point). opt: { detail, z (instead of the planned zoom), signal, onProgress } */
  async function read(doc, opt = {}) {
    const pl = plan(doc, opt.detail), z = opt.z || pl.z, tiles = opt.z ? Geo.merc.tiles(Geo.bbox(doc, 2 * hexW(doc)), z) : pl.tiles;
    const { url, version } = await MM.Osm.tileUrl(opt.signal);
    let extent = 4096;
    const got = await MM.Sources.fetchTiles(tiles, (z, x, y) => url.replace('{z}', z).replace('{x}', x).replace('{y}', y), async (blob) => {
      const d = MM.Mvt.decode(new Uint8Array(await blob.arrayBuffer()), ['water']), rings = [];
      if (d.water) extent = d.water.extent || extent;
      for (const ft of d.water || []) if (ft.tags.class === 'ocean' && ft.type === 3) for (const L of ft.lines) rings.push(L);
      return rings;
    }, opt);
    return { z, extent, version, tiles: tiles.map((t) => ({ z: t.z, x: t.x, y: t.y, tx: t.tx, rings: tidy(got.get(t.z + '/' + t.x + '/' + t.y) || []) })) };
  }
  // drop each ring's repeated last point and repeated points
  function tidy(rings) {
    const out = [];
    for (const L of rings) {
      const r = [];
      for (const p of L) if (!r.length || p[0] !== r[r.length - 1][0] || p[1] !== r[r.length - 1][1]) r.push([p[0], p[1]]);
      if (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop();
      if (r.length >= 3) out.push(r);
    }
    return out;
  }

  /* ---------- 2. build ---------- */
  // Sutherland–Hodgman: the ring cut to the square [0, E]², cut points exactly on its edges
  function clipSquare(P, E) {
    let out = P;
    for (const [ax, v, s] of [[0, 0, 1], [0, E, -1], [1, 0, 1], [1, E, -1]]) {
      const inp = out;
      out = [];
      for (let i = 0; i < inp.length; i++) {
        const a = inp[i], b = inp[(i + 1) % inp.length], ia = s * (a[ax] - v) >= 0, ib = s * (b[ax] - v) >= 0;
        if (ia) out.push(a);
        if (ia !== ib) {
          const t = (v - a[ax]) / (b[ax] - a[ax]), p = [0, 0];
          p[ax] = v; p[1 - ax] = a[1 - ax] + t * (b[1 - ax] - a[1 - ax]);
          out.push(p);
        }
      }
      if (!out.length) break;
    }
    return out;
  }
  const onEdge = (a, b, E) => (a[0] === b[0] && (a[0] === 0 || a[0] === E)) || (a[1] === b[1] && (a[1] === 0 || a[1] === E));

  /* The shorelines in tile units at zoom raw.z (global: tile x × extent + x), sea always on the right (y down), as
     { pts, closed, t0, t1 (tile index of the first and last edge) }. A ring's cut edges along its tile's square are
     dropped, and so are edges two tiles' rings share (a sea split in two), leaving only shore. */
  function shorelines(raw) {
    const E = raw.extent, ids = new Map(), V = [], out = [], inn = [];
    const vid = (X, Y) => { const k = X + ',' + Y; let i = ids.get(k); if (i === undefined) { i = V.length; ids.set(k, i); V.push([X, Y]); out.push([]); inn.push(0); } return i; };
    const edges = [], seen = new Map();
    raw.tiles.forEach((t, ti) => {
      const X0 = t.tx * E, Y0 = t.y * E;
      for (const ring of t.rings) {
        const P = clipSquare(ring, E);
        for (let i = 0; i < P.length; i++) {
          const a = P[i], b = P[(i + 1) % P.length];
          if ((a[0] === b[0] && a[1] === b[1]) || onEdge(a, b, E)) continue;
          const u = vid(X0 + a[0], Y0 + a[1]), v = vid(X0 + b[0], Y0 + b[1]);
          if (u === v) continue;
          const back = seen.get(v + '>' + u);
          if (back && back.length) { edges[back.pop()].dead = true; continue; }
          const k = u + '>' + v;
          (seen.get(k) || seen.set(k, []).get(k)).push(edges.length);
          edges.push({ u, v, t: ti, dead: false });
        }
      }
    });
    for (let e = 0; e < edges.length; e++) if (!edges[e].dead) { out[edges[e].u].push(e); inn[edges[e].v]++; }
    const used = new Uint8Array(edges.length), chains = [];
    const walk = (v0) => {
      const pts = [V[v0]], es = [];
      let v = v0;
      for (;;) {
        const e = out[v].find((x) => !used[x]);
        if (e === undefined) break;
        used[e] = 1; es.push(e); v = edges[e].v; pts.push(V[v]);
        if (v === v0) break;
      }
      if (!es.length) return;
      const closed = v === v0 && pts.length > 3;
      if (closed) pts.pop();
      chains.push({ pts, closed, t0: edges[es[0]].t, t1: edges[es[es.length - 1]].t });
    };
    for (let v = 0; v < V.length; v++) if (!inn[v]) while (out[v].some((x) => !used[x])) walk(v);
    for (let e = 0; e < edges.length; e++) if (!edges[e].dead && !used[e]) walk(edges[e].u);
    return joinTiles(raw, chains);
  }
  /* An open shoreline ends on its tile's edge where the shore runs on into the next tile; there the next tile's
     shoreline starts, a little apart (each tile is simplified on its own). Join each end to the nearest such start
     across the edge (within 1/128 of a tile), and pieces that come round to themselves close into rings. */
  function joinTiles(raw, chains) {
    const E = raw.extent, tol = E / 128, byPos = new Map();
    raw.tiles.forEach((t, i) => byPos.set(t.tx + ',' + t.y, i));
    const sides = (P, t) => { // the tiles across the edges P lies on
      const X0 = t.tx * E, Y0 = t.y * E, out = [], dx = P[0] === X0 ? -1 : P[0] === X0 + E ? 1 : 0, dy = P[1] === Y0 ? -1 : P[1] === Y0 + E ? 1 : 0;
      const add = (a, b) => { const j = byPos.get((t.tx + a) + ',' + (t.y + b)); if (j !== undefined) out.push(j); };
      if (dx) add(dx, 0);
      if (dy) add(0, dy);
      if (dx && dy) add(dx, dy);
      return out;
    };
    const starts = new Map(); // tile -> open chains starting on its edge
    chains.forEach((c, i) => { if (!c.closed) (starts.get(c.t0) || starts.set(c.t0, []).get(c.t0)).push(i); });
    const pairs = [];
    chains.forEach((c, i) => {
      if (c.closed) return;
      const P = c.pts[c.pts.length - 1];
      for (const tj of sides(P, raw.tiles[c.t1])) for (const j of starts.get(tj) || []) {
        const Q = chains[j].pts[0], d = Math.hypot(P[0] - Q[0], P[1] - Q[1]);
        if (d <= tol) pairs.push([d, i, j]);
      }
    });
    pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
    const next = new Map(), prev = new Map();
    for (const [, i, j] of pairs) if (!next.has(i) && !prev.has(j)) { next.set(i, j); prev.set(j, i); }
    const done = new Uint8Array(chains.length), out = [];
    const follow = (i0) => {
      let pts = [], i = i0, closed = false;
      for (;;) {
        done[i] = 1;
        const p = chains[i].pts;
        if (pts.length) { const a = pts.pop(), b = p[0]; pts.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); pts = pts.concat(p.slice(1)); } else pts = p.slice();
        const j = next.get(i);
        if (j === undefined) break;
        if (j === i0) { closed = true; const a = pts.pop(), b = pts[0]; pts[0] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; break; }
        if (done[j]) break;
        i = j;
      }
      out.push({ pts, closed });
    };
    chains.forEach((c, i) => { if (c.closed) { done[i] = 1; out.push({ pts: c.pts, closed: true }); } });
    chains.forEach((c, i) => { if (!done[i] && !prev.has(i)) follow(i); });
    chains.forEach((c, i) => { if (!done[i]) follow(i); });
    return out;
  }

  // the pieces of an open line inside the box, cut exactly at the box edge
  function clipLine(P, b) {
    const ins = (p) => p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1, out = [];
    let cur = null;
    if (ins(P[0])) { cur = [P[0]]; out.push(cur); }
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], c = P[i];
      if (cur && ins(c)) { cur.push(c); continue; }
      // Liang–Barsky: the part of segment a–c inside the box
      const dx = c[0] - a[0], dy = c[1] - a[1];
      let t0 = 0, t1 = 1, s0 = null, s1 = null, ok = true;
      for (const [p, q, side] of [[-dx, a[0] - b.x0, 0], [dx, b.x1 - a[0], 1], [-dy, a[1] - b.y0, 2], [dy, b.y1 - a[1], 3]]) {
        if (p === 0) { if (q < 0) { ok = false; break; } continue; }
        const r = q / p;
        if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) { t0 = r; s0 = side; } } else { if (r < t0) { ok = false; break; } if (r < t1) { t1 = r; s1 = side; } }
      }
      if (!ok || t1 < t0) { cur = null; continue; }
      const at = (t, side) => {
        const p = [a[0] + t * dx, a[1] + t * dy];
        if (side === 0) p[0] = b.x0; else if (side === 1) p[0] = b.x1; else if (side === 2) p[1] = b.y0; else if (side === 3) p[1] = b.y1;
        return p;
      };
      if (!cur) { cur = [at(t0, s0)]; out.push(cur); }
      cur.push(t1 < 1 ? at(t1, s1) : c);
      if (t1 < 1) cur = null;
    }
    return out.filter((l) => l.length > 1);
  }

  // distance from p to segment a–b
  function segDist(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }
  // Douglas–Peucker over P[a..b] (distance to the segment, so no point ends up farther than eps): indices into keep
  function dp(P, a, b, eps, keep) {
    const stack = [a, b];
    while (stack.length) {
      const j = stack.pop(), i = stack.pop();
      let best = -1, bd = eps;
      for (let k = i + 1; k < j; k++) {
        const d = segDist(P[k], P[i], P[j]);
        if (d > bd) { bd = d; best = k; }
      }
      if (best >= 0) { keep[best] = 1; stack.push(i, best, best, j); }
    }
  }
  const area = (P) => { let s = 0; for (let i = 0, j = P.length - 1; i < P.length; j = i++) s += P[j][0] * P[i][1] - P[i][0] * P[j][1]; return s / 2; };
  // proper crossing of segments a–b and c–d (touching at a shared end does not count)
  function crosses(a, b, c, d) {
    const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  }
  /* Simplify every line (P: points; a closed line repeats its first point at the end) to tol, then give points back
     wherever two simplified segments cross, until none do (or the original segments themselves cross). */
  function simplifyAll(lines, tol, cell) {
    for (const L of lines) {
      const n = L.P.length, keep = new Uint8Array(n);
      keep[0] = keep[n - 1] = 1;
      if (L.closed) { // three anchors, so a small island stays a triangle at least
        const a = Math.round((n - 1) / 3), b = Math.round((2 * (n - 1)) / 3);
        keep[a] = keep[b] = 1;
        dp(L.P, 0, a, tol, keep); dp(L.P, a, b, tol, keep); dp(L.P, b, n - 1, tol, keep);
      } else dp(L.P, 0, n - 1, tol, keep);
      L.keep = keep;
    }
    for (let round = 0; round < 24; round++) {
      const grid = new Map(), segs = [];
      for (let li = 0; li < lines.length; li++) {
        const L = lines[li], P = L.P;
        let prev = 0;
        for (let k = 1; k < P.length; k++) {
          if (!L.keep[k]) continue;
          const s = { li, i: prev, j: k, a: P[prev], b: P[k] };
          segs.push(s);
          const x0 = Math.floor(Math.min(s.a[0], s.b[0]) / cell), x1 = Math.floor(Math.max(s.a[0], s.b[0]) / cell);
          const y0 = Math.floor(Math.min(s.a[1], s.b[1]) / cell), y1 = Math.floor(Math.max(s.a[1], s.b[1]) / cell);
          for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) { const key = gx + ',' + gy; (grid.get(key) || grid.set(key, []).get(key)).push(segs.length - 1); }
          prev = k;
        }
      }
      const bad = new Set();
      for (const list of grid.values())
        for (let p = 0; p < list.length; p++) for (let q = p + 1; q < list.length; q++) {
          const s = segs[list[p]], t = segs[list[q]];
          if (s.li === t.li && (s.j === t.i || t.j === s.i || (lines[s.li].closed && ((s.i === 0 && t.j === lines[s.li].P.length - 1) || (t.i === 0 && s.j === lines[s.li].P.length - 1))))) continue;
          if (crosses(s.a, s.b, t.a, t.b)) { bad.add(list[p]); bad.add(list[q]); }
        }
      let fixed = 0;
      for (const si of bad) {
        const s = segs[si];
        if (s.j - s.i < 2) continue;
        const P = lines[s.li].P, ax = s.a[0], ay = s.a[1], dx = s.b[0] - ax, dy = s.b[1] - ay, L = Math.hypot(dx, dy);
        let best = s.i + 1, bd = -1;
        for (let k = s.i + 1; k < s.j; k++) {
          const d = L ? Math.abs((P[k][0] - ax) * dy - (P[k][1] - ay) * dx) / L : Math.hypot(P[k][0] - ax, P[k][1] - ay);
          if (d > bd) { bd = d; best = k; }
        }
        lines[s.li].keep[best] = 1; fixed++;
      }
      if (!fixed) break;
    }
    return lines.map((L) => L.P.filter((_, k) => L.keep[k]));
  }

  /* Raw tiles -> { rings (the sea as drawn, even-odd, map units), lines (the drawn shore alone), islands, points, km,
     trueRings (the sea on the true shore at this detail, whatever the alignment: the game's water is worked on it),
     align, share }. detail in hexes; opt: { align, share } (see settings). */
  function build(doc, raw, detail = DETAIL, opt = {}) {
    const E = raw.extent, z = raw.z, g = doc.geo, pl = plan(doc, detail), C = pl.clip, tol = pl.tol;
    const toMap = (p) => Geo.toMap(g, Geo.merc.lat(p[1] / E, z), Geo.merc.lon(p[0] / E, z));
    let lines = shorelines(raw).map((l) => ({ pts: l.pts.map(toMap), closed: l.closed }));
    // a shoreline that stops inside the map (data that does not join up) is joined to the nearest other loose start
    const G = { x0: C.x0 - hexW(doc) * 0.5, y0: C.y0 - hexW(doc) * 0.5, x1: C.x1 + hexW(doc) * 0.5, y1: C.y1 + hexW(doc) * 0.5 };
    const loose = (p) => p[0] > G.x0 && p[0] < G.x1 && p[1] > G.y0 && p[1] < G.y1;
    const ends = [], starts = [];
    lines.forEach((l, i) => { if (l.closed) return; if (loose(l.pts[l.pts.length - 1])) ends.push(i); if (loose(l.pts[0])) starts.push(i); });
    if (ends.length || starts.length) {
      const pairs = [];
      for (const i of ends) for (const j of starts) { const a = lines[i].pts[lines[i].pts.length - 1], b = lines[j].pts[0]; pairs.push([Math.hypot(a[0] - b[0], a[1] - b[1]), i, j]); }
      pairs.sort((a, b) => a[0] - b[0]);
      const next = new Map(), prev = new Map();
      for (const [, i, j] of pairs) if (!next.has(i) && !prev.has(j)) { next.set(i, j); prev.set(j, i); }
      const done = new Set(), out = [];
      const follow = (i0) => {
        let pts = [], i = i0, closed = false;
        for (;;) {
          done.add(i); pts = pts.concat(lines[i].pts);
          const j = next.get(i);
          if (j === undefined) break;
          if (j === i0) { closed = true; break; }
          if (done.has(j)) break;
          i = j;
        }
        out.push({ pts, closed });
      };
      lines.forEach((l, i) => { if (l.closed) { done.add(i); out.push(l); } });
      lines.forEach((l, i) => { if (!done.has(i) && !prev.has(i)) follow(i); });
      lines.forEach((l, i) => { if (!done.has(i)) follow(i); });
      // still loose: it cannot be closed into a sea, so it is left out
      lines = out.filter((l) => l.closed || (!loose(l.pts[0]) && !loose(l.pts[l.pts.length - 1])));
    }
    // cut at the clip box: whole rings inside stay rings, the rest become pieces from edge to edge
    const inC = (p) => p[0] >= C.x0 && p[0] <= C.x1 && p[1] >= C.y0 && p[1] <= C.y1;
    const pieces = [], loops = [];
    for (const l of lines) {
      if (l.closed && l.pts.every(inC)) { loops.push(l.pts); continue; }
      let P = l.pts;
      if (l.closed) { const k = P.findIndex((p) => !inC(p)); P = P.slice(k).concat(P.slice(0, k + 1)); }
      for (const piece of clipLine(P, C)) pieces.push(piece);
    }
    // islands (and enclosed bits of sea) smaller than about a tolerance across are left out
    const minA = tol * tol * 0.5;
    const keptLoops = loops.filter((P) => Math.abs(area(P)) >= minA);
    const simp = simplifyAll([...pieces.map((P) => ({ P, closed: false })), ...keptLoops.map((P) => ({ P: [...P, P[0]], closed: true }))], tol, hexW(doc));
    const sPieces = simp.slice(0, pieces.length);
    let sLoops = simp.slice(pieces.length).map((P) => P.slice(0, -1)).filter((P) => P.length >= 3);
    const rings = walk(sPieces, C), full = !sPieces.length && seaAt(raw, doc, C.x0, C.y0);
    if (full) rings.push([[C.x0, C.y0], [C.x1, C.y0], [C.x1, C.y1], [C.x0, C.y1]]);
    /* an island must lie in the sea and a closed-in bit of sea on land; one that simplifying put on the wrong side of
       a shore (it lay within a tolerance of it) is left out, or it would draw as a pool of sea on the land */
    if (sLoops.length) {
      sLoops = sLoops.filter((P, i) => {
        const others = seaTest([...rings, ...sLoops.filter((_, j) => j !== i)], hexW(doc));
        const p = P[0], island = area(P) < 0;
        return others(p[0], p[1]) === island;
      });
    }
    for (const P of sLoops) rings.push(P);
    const natural = finish(doc, rings, sPieces, sLoops);
    const align = clampAlign(opt.align), need = clampShare(opt.share);
    let drawn = natural;
    if (align === 'guided' && (sPieces.length || sLoops.length)) {
      const gd = guide(doc, sPieces, sLoops);
      const gr = walk(gd.pieces, C);
      if (full) gr.push([[C.x0, C.y0], [C.x1, C.y0], [C.x1, C.y1], [C.x0, C.y1]]);
      for (const P of gd.loops) gr.push(P);
      drawn = finish(doc, gr, gd.pieces, gd.loops);
    } else if (align === 'hex') drawn = hexAligned(doc, natural.rings, need);
    return Object.assign(drawn, { trueRings: natural.rings, z, tol, detail: clampDetail(detail), align, share: need, version: raw.version, dropped: loops.length - keptLoops.length });
  }
  // rings rounded to a tenth of a map unit, and what they hold on the map itself
  function finish(doc, rings, pieces, loops) {
    const r1 = (v) => Math.round(v * 10) / 10;
    const outRings = [];
    for (const R of rings) {
      const o = [];
      for (const p of R) { const q = [r1(p[0]), r1(p[1])]; if (!o.length || q[0] !== o[o.length - 1][0] || q[1] !== o[o.length - 1][1]) o.push(q); }
      while (o.length > 1 && o[0][0] === o[o.length - 1][0] && o[0][1] === o[o.length - 1][1]) o.pop();
      if (o.length >= 3) outRings.push(o);
    }
    const lines = [...pieces, ...loops.map((P) => [...P, P[0]])];
    return Object.assign({ rings: outRings, lines }, measure(doc, lines), { islands: loops.filter((P) => area(P) < 0 && P.some((p) => inMap(doc, p[0], p[1]))).length });
  }
  const inMap = (doc, x, y) => x >= 0 && y >= 0 && x <= doc.width && y <= doc.height;
  function measure(doc, lines) {
    let len = 0, points = 0;
    for (const P of lines) {
      points += P.length;
      for (let i = 1; i < P.length; i++) if (inMap(doc, (P[i][0] + P[i - 1][0]) / 2, (P[i][1] + P[i - 1][1]) / 2)) len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    }
    return { points, km: (len * doc.geo.mpu) / 1000 };
  }

  /* ---------- alignment ---------- */
  // the nearest point to p on the edges of the hex it lies in (the nearest hex edge of all lies on its own hex)
  function nearestEdge(doc, p) {
    const [q, r] = Hex.fromPixel(p[0], p[1], doc), cs = Hex.corners(...Hex.center(q, r, doc), doc.hexSize, doc.orient);
    let best = null, bd = Infinity;
    for (let i = 0; i < 6; i++) {
      const a = cs[i], b = cs[(i + 1) % 6], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)), x = a[0] + t * dx, y = a[1] + t * dy, d = Math.hypot(p[0] - x, p[1] - y);
      if (d < bd) { bd = d; best = [x, y]; }
    }
    return { p: best, d: bd };
  }
  const densify = (P, step) => {
    const out = [P[0]];
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], b = P[i], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
      for (let k = 1; k <= n; k++) out.push(k === n ? b : [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
    }
    return out;
  };
  // the segments (line, first point) of lines that properly cross another (or the same line elsewhere)
  function crossings(lines, closed, cell) {
    const grid = new Map(), segs = [];
    lines.forEach((P, li) => {
      for (let i = 0; i + 1 < P.length; i++) {
        const a = P[i], b = P[i + 1];
        segs.push([li, i]);
        const x0 = Math.floor(Math.min(a[0], b[0]) / cell), x1 = Math.floor(Math.max(a[0], b[0]) / cell);
        const y0 = Math.floor(Math.min(a[1], b[1]) / cell), y1 = Math.floor(Math.max(a[1], b[1]) / cell);
        for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) { const key = gx + ',' + gy; (grid.get(key) || grid.set(key, []).get(key)).push(segs.length - 1); }
      }
    });
    const bad = new Set();
    for (const list of grid.values())
      for (let p = 0; p < list.length; p++) for (let q = p + 1; q < list.length; q++) {
        const [la, ia] = segs[list[p]], [lb, ib] = segs[list[q]];
        if (la === lb) { const n = lines[la].length - 1; if (Math.abs(ia - ib) <= 1 || (closed[la] && Math.abs(ia - ib) === n - 1)) continue; }
        const A = lines[la], B = lines[lb];
        if (crosses(A[ia], A[ia + 1], B[ib], B[ib + 1])) { bad.add(la + ':' + ia); bad.add(lb + ':' + ib); }
      }
    return bad;
  }
  /* Guided: each point of the shore near a hex edge is drawn part of the way onto it, the more the nearer it is (so a
     shore running along an edge settles on it and one crossing the hexes keeps its course). A point moves at most a
     third of its way to any other shore (spits, straits and islands keep open), the ends on the map's cut stay, an
     island that would shrink to under half its size is left as it was, and a move that would make the shore cross
     itself is taken back. pieces: open lines; loops: rings (not closed). */
  function guide(doc, pieces, loops) {
    const S = doc.hexSize, R = 0.3 * S, step = 0.18 * S, cell = 2 * R;
    const src = [...pieces.map((P) => densify(P, step)), ...loops.map((P) => densify([...P, P[0]], step))];
    const closed = src.map((_, i) => i >= pieces.length);
    const cum = src.map((P) => { const c = [0]; for (let i = 1; i < P.length; i++) c.push(c[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); return c; });
    const grid = new Map();
    src.forEach((P, li) => P.forEach((p, i) => { const k = Math.floor(p[0] / cell) + ',' + Math.floor(p[1] / cell); (grid.get(k) || grid.set(k, []).get(k)).push(li, i); }));
    const clearance = (li, i) => {
      const p = src[li][i], gx = Math.floor(p[0] / cell), gy = Math.floor(p[1] / cell), tot = cum[li][cum[li].length - 1];
      let c = Infinity;
      for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) {
        const L = grid.get(x + ',' + y);
        if (L) for (let k = 0; k < L.length; k += 2) {
          const lj = L[k], j = L[k + 1];
          if (lj === li) { let along = Math.abs(cum[li][i] - cum[li][j]); if (closed[li]) along = Math.min(along, tot - along); if (along < 3 * R) continue; }
          const q = src[lj][j], d = Math.hypot(p[0] - q[0], p[1] - q[1]);
          if (d < c) c = d;
        }
      }
      return c;
    };
    const out = src.map((P, li) => P.map((p, i) => {
      if ((!closed[li] && (i === 0 || i === P.length - 1)) || (closed[li] && i === P.length - 1)) return p;
      const n = nearestEdge(doc, p);
      if (n.d >= R || n.d === 0) return p;
      let m = 0.85 * (1 - (n.d / R) ** 2) * n.d;
      m = Math.min(m, clearance(li, i) / 3);
      return m > 0 ? [p[0] + ((n.p[0] - p[0]) * m) / n.d, p[1] + ((n.p[1] - p[1]) * m) / n.d] : p;
    }));
    out.forEach((P, li) => { if (closed[li]) P[P.length - 1] = P[0]; });
    // islands (and closed-in seas) keep their size and their side
    out.forEach((P, li) => {
      if (!closed[li]) return;
      const a0 = area(src[li]), a1 = area(P);
      if (Math.sign(a0) !== Math.sign(a1) || Math.abs(a1) < Math.abs(a0) * 0.5) out[li] = src[li].map((p) => p);
    });
    for (let round = 0; round < 10; round++) {
      const bad = crossings(out, closed, S);
      if (!bad.size) break;
      for (const k of bad) {
        const [li, i] = k.split(':').map(Number), P = out[li];
        P[i] = src[li][i]; P[i + 1] = src[li][i + 1];
        if (closed[li]) { if (i === 0) P[P.length - 1] = P[0]; if (i + 1 === P.length - 1) P[0] = P[P.length - 1]; }
      }
    }
    // straight runs back to a few points (simplifyAll keeps them from crossing)
    const simp = simplifyAll(out.map((P, li) => ({ P, closed: closed[li] })), 0.02 * hexW(doc), hexW(doc));
    return { pieces: simp.slice(0, pieces.length), loops: simp.slice(pieces.length).map((P) => P.slice(0, -1)).filter((P) => P.length >= 3) };
  }
  /* Hex-aligned: the sea is the hexes with at least `need` of them at sea on the true shore (rings), outlined along
     their edges. Each corner is named by its three hexes, so neighbouring hexes share it exactly. The outline round
     the hexes past the map (a hex beyond the map's margin) is no shore: it is left out of the lines. */
  function hexAligned(doc, rings, need) {
    const test = seaTest(rings, hexW(doc)), list = Hex.cover(doc, 1), sea = new Set(), known = new Set();
    for (const [q, r] of list) { const k = Hex.key(q, r); known.add(k); if (hexShare(doc, test, q, r) >= need) sea.add(k); }
    const S = doc.hexSize, next = new Map(), pos = new Map();
    for (const k of sea) {
      const [q, r] = Hex.parse(k), c = Hex.center(q, r, doc), cs = Hex.corners(c[0], c[1], S, doc.orient);
      // the hex across each side i (corner i to i + 1)
      const nb = cs.map((a, i) => { const b = cs[(i + 1) % 6]; return Hex.key(...Hex.fromPixel(a[0] + b[0] - c[0], a[1] + b[1] - c[1], doc)); });
      const vid = (i) => { const id = [k, nb[(i + 5) % 6], nb[i]].sort().join(';'); if (!pos.has(id)) pos.set(id, [Math.round(cs[i][0] * 10) / 10, Math.round(cs[i][1] * 10) / 10]); return id; };
      for (let i = 0; i < 6; i++) if (!sea.has(nb[i])) next.set(vid(i), { to: vid((i + 1) % 6), outer: !known.has(nb[i]) });
    }
    const outRings = [], lines = [], seen = new Set(), hexSign = Math.sign(area(Hex.corners(0, 0, S, doc.orient)));
    let islands = 0;
    for (const start of next.keys()) {
      if (seen.has(start)) continue;
      const ids = [], outer = [];
      let v = start;
      while (v !== undefined && !seen.has(v)) { seen.add(v); const e = next.get(v); if (!e) break; ids.push(v); outer.push(e.outer); v = e.to; }
      if (ids.length < 3) continue;
      const R = ids.map((id) => pos.get(id));
      outRings.push(R);
      if (Math.sign(area(R)) !== hexSign && R.some((p) => inMap(doc, p[0], p[1]))) islands++;
      // the shore: the runs of edges that are not the outline past the map
      const k0 = outer.indexOf(true);
      if (k0 < 0) { lines.push([...R, R[0]]); continue; }
      let cur = null;
      for (let s = 1; s <= R.length; s++) {
        const i = (k0 + s) % R.length; // edge i runs from R[i] to R[i + 1]
        if (outer[i]) { if (cur) { lines.push(cur); cur = null; } continue; }
        if (!cur) cur = [R[i]];
        cur.push(R[(i + 1) % R.length]);
      }
      if (cur) lines.push(cur);
    }
    return Object.assign({ rings: outRings, lines, islands }, measure(doc, lines));
  }

  /* Close the pieces (sea on the right, ends on the clip box) into rings along the box: from a piece's end, clockwise
     round the box (corners included) to the next piece's start. */
  function walk(pieces, C) {
    const W = C.x1 - C.x0, H = C.y1 - C.y0, per = 2 * (W + H), eps = 1e-6;
    const pos = (p) => {
      if (Math.abs(p[1] - C.y0) < eps) return p[0] - C.x0;
      if (Math.abs(p[0] - C.x1) < eps) return W + (p[1] - C.y0);
      if (Math.abs(p[1] - C.y1) < eps) return W + H + (C.x1 - p[0]);
      return 2 * W + H + (C.y1 - p[1]);
    };
    const corners = [[W, [C.x1, C.y0]], [W + H, [C.x1, C.y1]], [2 * W + H, [C.x0, C.y1]], [per, [C.x0, C.y0]]];
    const S = pieces.map((P) => ({ P, s: pos(P[0]), e: pos(P[P.length - 1]) }));
    const used = new Uint8Array(S.length), rings = [];
    for (let i0 = 0; i0 < S.length; i0++) {
      if (used[i0]) continue;
      const ring = [];
      let i = i0;
      for (let guard = 0; guard <= S.length; guard++) {
        used[i] = 1;
        for (const p of S[i].P) ring.push(p);
        const e = S[i].e;
        let best = -1, bd = Infinity;
        for (let j = 0; j < S.length; j++) {
          if (used[j] && j !== i0) continue;
          let d = S[j].s - e;
          if (d < 0) d += per;
          if (d < bd) { bd = d; best = j; }
        }
        if (best < 0) break;
        // the corners passed on the way, clockwise
        for (let lap = 0; lap < 2; lap++) for (const [c, pt] of corners) {
          const at = c + lap * per;
          if (at > e + eps && at < e + bd - eps) ring.push(pt);
        }
        if (best === i0) break;
        i = best;
      }
      if (ring.length >= 3) rings.push(ring);
    }
    return rings;
  }

  // is map point (x, y) in the raw tiles' sea? (even-odd over its tile's rings)
  function seaAt(raw, doc, x, y) {
    const [lat, lon] = Geo.toLatLon(doc.geo, x, y), E = raw.extent, z = raw.z;
    const X = Geo.merc.x(lon, z), Y = Geo.merc.y(lat, z), tx = Math.floor(X), ty = Math.floor(Y);
    const t = raw.tiles.find((u) => u.tx === tx && u.y === ty);
    if (!t) return false;
    const px = (X - tx) * E, py = (Y - ty) * E;
    let c = false;
    for (const P of t.rings) for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[i], b = P[j];
      if ((a[1] > py) !== (b[1] > py) && px < ((b[0] - a[0]) * (py - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }

  /* ---------- the sea as saved: tests and drawing ---------- */
  /* A point-in-sea test over rings (even-odd), the edges filed in rows so a test only crosses the edges in its row.
     Returns test(x, y) -> bool, with test.bbox. */
  function seaTest(rings, cell) {
    const rows = new Map();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const R of rings) for (let i = 0, j = R.length - 1; i < R.length; j = i++) {
      const a = R[j], b = R[i];
      if (a[0] < x0) x0 = a[0]; if (a[0] > x1) x1 = a[0]; if (a[1] < y0) y0 = a[1]; if (a[1] > y1) y1 = a[1];
      if (a[1] === b[1]) continue;
      for (let r = Math.floor(Math.min(a[1], b[1]) / cell); r <= Math.floor(Math.max(a[1], b[1]) / cell); r++) (rows.get(r) || rows.set(r, []).get(r)).push(a[0], a[1], b[0], b[1]);
    }
    const test = (x, y) => {
      const L = rows.get(Math.floor(y / cell));
      if (!L) return false;
      let c = false;
      for (let i = 0; i < L.length; i += 4) {
        const ay = L[i + 1], by = L[i + 3];
        if ((ay > y) !== (by > y) && x < ((L[i + 2] - L[i]) * (y - ay)) / (by - ay) + L[i]) c = !c;
      }
      return c;
    };
    test.bbox = { x0, y0, x1, y1 };
    return test;
  }
  // the share of hex q, r at sea, from 19 points spread over it
  function hexShare(doc, test, q, r) {
    const S = doc.hexSize, [cx, cy] = Hex.center(q, r, doc), cs = Hex.corners(0, 0, S, doc.orient);
    let n = test(cx, cy) ? 1 : 0;
    for (let i = 0; i < 6; i++) {
      const c = cs[i], d = cs[(i + 1) % 6];
      if (test(cx + c[0] * 0.45, cy + c[1] * 0.45)) n++;
      if (test(cx + c[0] * 0.85, cy + c[1] * 0.85)) n++;
      if (test(cx + (c[0] + d[0]) * 0.4, cy + (c[1] + d[1]) * 0.4)) n++;
    }
    return n / 19;
  }
  // the same for every hex of the map: Map 'q,r' -> 0..1
  function hexShares(doc, test) {
    const out = new Map();
    for (const [q, r] of Hex.cover(doc, 0)) out.set(Hex.key(q, r), hexShare(doc, test, q, r));
    return out;
  }
  // does any part of hex q, r lie at sea? (its middle and 12 points round its rim)
  function hexTouches(doc, test, q, r) {
    const S = doc.hexSize, [cx, cy] = Hex.center(q, r, doc);
    if (test(cx, cy)) return true;
    const cs = Hex.corners(cx, cy, S * 0.92, doc.orient);
    for (let i = 0; i < 6; i++) {
      const c = cs[i], d = cs[(i + 1) % 6];
      if (test(c[0], c[1]) || test((c[0] + d[0]) / 2, (c[1] + d[1]) / 2)) return true;
    }
    return false;
  }

  /* The land cover saved with the map, when it still fits it (js/import.js), for the hex rule and the drawing. */
  const coverOf = (doc) => (MM.Import && doc.landCover && doc.landCover.hexes && !MM.Import.stale(doc, doc.landCover) ? doc.landCover : null);
  const fieldsOf = (doc) => MM.Kinds.of(doc) !== 'campaign';
  // the terrain the land cover gave hex `key` (so not painted by hand), with or without the sea
  function fromCover(doc, lc, key, s, need) {
    const h = doc.hexes[key], cur = (h && h.t) || null, rec = lc && lc.hexes[key];
    if (!cur || !rec) return false;
    const I = MM.Import, f = fieldsOf(doc), fix = (t) => (t === 'field' && !f ? null : t);
    return cur === fix(I.terrainOf(rec[0])) || cur === fix(I.seaTerrain(lc, key, s, need)) || cur === I.landTerrain(lc, key, f);
  }
  /* The hex rule, worked on the true shore (rings). A hex with `need` of it at sea is water:
       'clear' paints it unless its terrain was painted by hand (terrain the land cover gave it does not count);
       'all' paints every such hex; 'none' leaves the hexes as they are.
     A water hex now short of `need` goes back to the terrain of its land (land cover, else clear) when these shores
     made it water (prev: the keys they painted), or the land cover did and the sea reaches it; inland water stays.
     Elevation is never touched. o: { need, prev (Set) }. Returns [['q,r', terrain|null]]. */
  function hexChanges(doc, rings, hexRule = 'clear', only = null, o = {}) {
    if (hexRule === 'none' || !rings.length) return [];
    const need = clampShare(o.need), prev = o.prev || new Set(), lc = coverOf(doc), I = MM.Import, fields = fieldsOf(doc);
    const shares = hexShares(doc, seaTest(rings, hexW(doc))), out = [];
    for (const [key, s] of shares) {
      if (only && !only(key)) continue;
      const h = doc.hexes[key], cur = (h && h.t) || null;
      if (s >= need) {
        if (cur === 'water') continue;
        if (hexRule === 'clear' && cur && !fromCover(doc, lc, key, s, need)) continue;
        out.push([key, 'water']);
      } else if (cur === 'water' && (prev.has(key) || (s > 0 && fromCover(doc, lc, key, s, need)))) {
        let t = lc && lc.hexes[key] ? I.seaTerrain(lc, key, s, need) : null;
        if (t === 'field' && !fields) t = null;
        if (t !== 'water') out.push([key, t]);
      }
    }
    return out;
  }
  const prevOf = (doc) => new Set(doc.coast && Array.isArray(doc.coast.painted) ? doc.coast.painted : []);

  /* What applying a build would do: { changes (hex rule), atSea (hexes with need of them at sea), same (the map
     already has these shores, settings and hexes) }. */
  function applyPlan(doc, built, hexRule = 'clear', only = null, o = {}) {
    const need = clampShare(o.need !== undefined ? o.need : built.share), rings = built.trueRings || built.rings;
    const changes = hexChanges(doc, rings, hexRule, only, { need, prev: prevOf(doc) });
    const shares = hexShares(doc, seaTest(rings, hexW(doc)));
    let atSea = 0;
    for (const s of shares.values()) if (s >= need) atSea++;
    const c = doc.coast;
    const same = !!c && JSON.stringify(c.rings) === JSON.stringify(built.rings) && !changes.length && clampAlign(c.align) === clampAlign(built.align) && clampShare(c.share) === need && clampRule(c.hexRule) === clampRule(hexRule);
    return { changes, atSea, same };
  }
  // the map record (see the top of this file)
  function record(doc, built, hexRule, need, painted = []) {
    const g = doc.geo, x = doc.width / 2, y = doc.height / 2, [lat, lon] = Geo.toLatLon(g, x, y);
    return {
      v: 1, id: MM.uid(), source: 'OpenStreetMap via OpenFreeMap', read: new Date().toISOString().slice(0, 10), osm: built.version || '',
      z: built.z, detail: built.detail, align: clampAlign(built.align), share: clampShare(need), hexRule: clampRule(hexRule),
      x, y, lat: +lat.toFixed(7), lon: +lon.toFixed(7), mpu: g.mpu,
      area: [0, 0, +doc.width.toFixed(1), +doc.height.toFixed(1)], rings: built.rings, painted: [...painted].sort(),
    };
  }
  /* Save the shores with the map and apply the hex rule (call between snapshot and dropSnapshotIfUnchanged: one undo
     step). only(key): limits the hexes (Extend map: the new ground). o: { need } (default: the build's share). */
  function apply(doc, built, hexRule = 'clear', only = null, o = {}) {
    const need = clampShare(o.need !== undefined ? o.need : built.share), prev = prevOf(doc);
    const changes = hexChanges(doc, built.trueRings || built.rings, hexRule, only, { need, prev });
    if (MM.Import) MM.Import.applyTerrain(doc, changes);
    else for (const [key, t] of changes) doc.hexes[key] = Object.assign({}, doc.hexes[key], { t });
    // the hexes these shores made water, so applying them again can give them back their land
    const painted = new Set();
    for (const k of prev) if (doc.hexes[k] && doc.hexes[k].t === 'water') painted.add(k);
    for (const [k, t] of changes) if (t === 'water') painted.add(k); else painted.delete(k);
    if (built.rings.length) doc.coast = record(doc, built, hexRule, need, painted); else delete doc.coast;
    return changes.length;
  }
  /* The map's own sea for the game's hexes (land cover read after the shores, js/import.js terrainPlan): { need,
     at(key) -> share at sea }, or null when there are no shores, they leave the hexes alone or no longer fit. */
  const gameMemo = { key: '', v: null };
  function gameSea(doc) {
    const c = doc.coast;
    if (!c || !Array.isArray(c.rings) || !c.rings.length || clampRule(c.hexRule) === 'none' || stale(doc)) return null;
    const key = [c.id, c.x, c.y, c.rings.length, doc.hexSize, doc.orient, JSON.stringify(doc.gridOffset), doc.gridAnchor, JSON.stringify(doc.texShift || 0)].join('|');
    if (gameMemo.key !== key || gameMemo.rings !== c.rings) {
      const test = seaTest(c.rings, hexW(doc)), memo = new Map();
      gameMemo.key = key; gameMemo.rings = c.rings;
      gameMemo.v = { need: clampShare(c.share), at: (k) => { let v = memo.get(k); if (v === undefined) { const [q, r] = Hex.parse(k); v = hexShare(doc, test, q, r); memo.set(k, v); } return v; } };
    }
    return gameMemo.v;
  }
  function remove(doc) { delete doc.coast; }

  /* Why the saved shores no longer fit the ground ('' when they do): the map was moved on the ground or its scale
     changed after they were read. */
  function stale(doc, c = doc.coast) {
    if (!c) return '';
    if (!Geo.valid(doc.geo)) return 'The map has no location.';
    if (Math.abs(doc.geo.mpu - c.mpu) > c.mpu * 0.005) return 'The map\'s scale changed since they were read.';
    const [lat, lon] = Geo.toLatLon(doc.geo, c.x, c.y), [my, mx] = Geo.mPerDeg(lat);
    if (Math.hypot((lat - c.lat) * my, (lon - c.lon) * mx) > Geo.metresPerHex(doc) * 0.02) return 'The map was moved on the ground since they were read.';
    return '';
  }
  // the map reaches past the ground they were read for (Extend map)
  const grown = (doc, c = doc.coast) => MM.Import ? MM.Import.grown(doc, c) : false;

  /* ---------- drawing ---------- */
  // the sea, prepared once per saved record: { id, rings, test, bbox }
  // (Extend map moves the rings in place, so the record's own x, y say whether a prepared sea still fits)
  const prepMemo = new WeakMap();
  function prepare(c) {
    let p = prepMemo.get(c);
    // (a hand edit moves points in place and gives the record a new id, so the id says the sea changed)
    if (!p || p.id !== (c.id || 'coast') || p.x !== c.x || p.y !== c.y || p.rings !== c.rings || p.n !== c.rings.length) {
      p = { id: c.id || 'coast', x: c.x, y: c.y, n: c.rings.length, rings: c.rings, test: seaTest(c.rings, 64) };
      p.bbox = p.test.bbox;
      p.key = p.id + '@' + c.x + ',' + c.y + ':' + p.n;
      prepMemo.set(c, p);
    }
    return p;
  }
  /* The doc as the renderers see it: doc.sea (the prepared sea), and the water hexes it touches drawn by the shore
     instead (so hex water never pokes past the coast): their land side takes the terrain of their land from the land
     cover (a hex 65% sea and 35% wood is water to the game and wooded up to the shore), or none. A water hex whose
     land cover is still mostly water beyond the sea stays a lake. The hexes themselves, the game's terrain, are not
     changed. */
  const touchMemo = { key: '', map: new Map() };
  function renderDoc(doc) {
    const c = doc.coast;
    if (!c || !Array.isArray(c.rings) || !c.rings.length || doc.sea) return doc;
    const sea = prepare(c), gk = [sea.key, doc.hexSize, doc.orient, JSON.stringify(doc.gridOffset), doc.gridAnchor, JSON.stringify(doc.texShift || 0)].join('|');
    if (touchMemo.key !== gk || touchMemo.sea !== sea) { touchMemo.key = gk; touchMemo.sea = sea; touchMemo.map = new Map(); }
    let hexes = doc.hexes;
    const lc = coverOf(doc), fields = fieldsOf(doc);
    for (const key in doc.hexes) {
      const h = doc.hexes[key];
      if (!h || h.t !== 'water') continue;
      let t = touchMemo.map.get(key);
      if (t === undefined) { const [q, r] = Hex.parse(key); t = hexTouches(doc, sea.test, q, r) ? hexShare(doc, sea.test, q, r) : -1; touchMemo.map.set(key, t); }
      if (t < 0) continue;
      let land = null;
      if (lc && lc.hexes[key]) {
        if (MM.Import.classShare(lc.hexes[key], 80) - t >= 0.5) continue; // a lake by the sea
        land = MM.Import.landTerrain(lc, key, fields);
      }
      if (hexes === doc.hexes) hexes = Object.assign({}, doc.hexes);
      const o = Object.assign({}, h);
      if (land) o.t = land; else delete o.t;
      hexes[key] = o;
    }
    const rivers = trimRivers(doc, sea);
    return Object.assign({}, doc, { hexes, sea, rivers });
  }
  /* River lines end at the shore: the part of a line out at sea is cut away, just past the coast (so the river
     still runs into the sea fill with no gap), and a line that crosses a bay goes on as a second piece on the far
     shore. The sea end of a cut is never narrowed. Lines wholly at sea go. The saved rivers are not changed. */
  // (rivers are edited in place, so the memo is keyed on their points, not on the objects)
  const riverMemo = { key: '', out: null };
  function trimRivers(doc, sea) {
    const list = doc.rivers || [];
    const key = sea.key + '|' + doc.hexSize + '|' + JSON.stringify(list);
    if (riverMemo.key === key) return riverMemo.out;
    const hexW = doc.hexSize * Math.sqrt(3), out = [];
    for (const r of list) {
      const P = r.pts;
      if (!P || P.length < 2) { out.push(r); continue; }
      const wet = P.map((p) => sea.test(p[0], p[1]));
      if (!wet.some(Boolean)) { out.push(r); continue; }
      const over = Math.max(0.6 * (r.size ?? 0.1) * hexW, 0.12 * hexW);
      // the point where a segment a (land) -> b (sea) meets the shore, by bisection, then pushed `over` on
      const cross = (a, b) => {
        let lo = 0, hi = 1;
        for (let k = 0; k < 18; k++) { const m = (lo + hi) / 2; if (sea.test(a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m)) hi = m; else lo = m; }
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, t = Math.min(1, hi + over / L);
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      };
      const runs = [];
      let cur = null;
      for (let i = 0; i < P.length; i++) {
        if (!wet[i]) {
          if (!cur) { cur = { pts: [], start: i === 0 ? 'own' : 'sea' }; if (i > 0) cur.pts.push(cross(P[i], P[i - 1])); }
          cur.pts.push(P[i]);
        } else if (cur) { cur.pts.push(cross(P[i - 1], P[i])); cur.end = 'sea'; runs.push(cur); cur = null; }
      }
      if (cur) { cur.end = 'own'; runs.push(cur); }
      let n = 0;
      for (const run of runs) {
        let len = 0;
        for (let i = 1; i < run.pts.length; i++) len += Math.hypot(run.pts[i][0] - run.pts[i - 1][0], run.pts[i][1] - run.pts[i - 1][1]);
        if (run.pts.length < 2 || len < 0.3 * hexW) continue;
        const o = Object.assign({}, r, { pts: run.pts });
        if (n++) o.id = (r.id || 'river') + '~' + n;
        if (run.start === 'sea') o.taperStart = false;
        if (run.end === 'sea') o.taperEnd = false;
        out.push(o);
      }
    }
    riverMemo.key = key; riverMemo.out = out;
    return out;
  }
  // add the sea's rings to the current path (fill it with 'evenodd')
  function addPath(ctx, sea) {
    for (const R of sea.rings) {
      ctx.moveTo(R[0][0], R[0][1]);
      for (let i = 1; i < R.length; i++) ctx.lineTo(R[i][0], R[i][1]);
      ctx.closePath();
    }
  }
  // clip ctx to the land (everything but the sea); false when there is no sea
  function clipLand(ctx, doc) {
    if (!doc.sea) return false;
    ctx.beginPath();
    ctx.rect(-1e6, -1e6, 2e6, 2e6);
    addPath(ctx, doc.sea);
    ctx.clip('evenodd');
    return true;
  }


  /* ---------- editing by hand ----------
     The saved rings edited on the map (js/app.js, the Shoreline mode of the Edit tab). Every change moves points in
     place and calls touch(c): a new id (so every cache of the sea, the rivers cut at it and the game's sea is made
     again) and edited: true (the World tab card says so, and asks before a read replaces it). The hexes are never
     changed by an edit; resync() paints them to the edited shore when asked.
     A point past the map's edge is locked: the cut along the map plus a hex (or the outline round the hexes past it,
     hex-aligned) is no shore, and dragging it in would draw that cut on the map. Points are kept inside the map, and
     a ring keeps at least 3 points. */
  const EPS = 0.05;
  const locked = (doc, p) => p[0] < -EPS || p[1] < -EPS || p[0] > doc.width + EPS || p[1] > doc.height + EPS;
  const r1 = (v) => Math.round(v * 10) / 10;
  const clampIn = (doc, x, y) => [r1(Math.max(0, Math.min(doc.width, x))), r1(Math.max(0, Math.min(doc.height, y)))];
  function touch(c) { c.id = MM.uid(); c.edited = true; return c; }
  const ringOk = (c, ri) => !!c && Array.isArray(c.rings) && ri >= 0 && ri < c.rings.length;
  // the nearest point within tol: { ri, vi, locked, d } or null (an editable point wins over a locked one as near)
  function vertexAt(doc, c, x, y, tol) {
    let best = null;
    if (!c || !Array.isArray(c.rings)) return null;
    c.rings.forEach((R, ri) => {
      for (let vi = 0; vi < R.length; vi++) {
        const p = R[vi], d = Math.hypot(p[0] - x, p[1] - y);
        if (d > tol) continue;
        const lk = locked(doc, p), score = d + (lk ? tol * 0.5 : 0);
        if (!best || score < best.score) best = { ri, vi, locked: lk, d, score };
      }
    });
    return best;
  }
  // the nearest shore segment within tol (from point i to i + 1), not one along the cut past the map:
  // { ri, i, p (the nearest point on it, kept in the map), d } or null
  function segmentAt(doc, c, x, y, tol) {
    let best = null;
    if (!c || !Array.isArray(c.rings)) return null;
    c.rings.forEach((R, ri) => {
      for (let i = 0; i < R.length; i++) {
        const a = R[i], b = R[(i + 1) % R.length];
        if (locked(doc, a) && locked(doc, b)) continue;
        const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
        const t = L2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2)) : 0;
        const px = a[0] + dx * t, py = a[1] + dy * t, d = Math.hypot(px - x, py - y);
        if (d <= tol && (!best || d < best.d)) best = { ri, i, p: clampIn(doc, px, py), d };
      }
    });
    return best;
  }
  // which ring a map point lies in, the innermost (smallest) one: its index or -1
  function ringAt(c, x, y) {
    let best = -1, ba = Infinity;
    if (!c || !Array.isArray(c.rings)) return -1;
    c.rings.forEach((R, ri) => {
      let o = false;
      for (let i = 0, j = R.length - 1; i < R.length; j = i++) {
        const a = R[i], b = R[j];
        if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) o = !o;
      }
      const A = Math.abs(area(R));
      if (o && A < ba) { ba = A; best = ri; }
    });
    return best;
  }
  // move point vi of ring ri to x, y (kept in the map); false when it is locked or did not move
  function moveVertex(doc, c, ri, vi, x, y) {
    if (!ringOk(c, ri)) return false;
    const R = c.rings[ri], p = R[vi];
    if (!p || locked(doc, p)) return false;
    const q = clampIn(doc, x, y);
    if (q[0] === p[0] && q[1] === p[1]) return false;
    p[0] = q[0]; p[1] = q[1];
    touch(c);
    return true;
  }
  // a new point after point i of ring ri (on the segment i to i + 1); its index, or -1 on the cut past the map
  function insertVertex(doc, c, ri, i, p) {
    if (!ringOk(c, ri)) return -1;
    const R = c.rings[ri], a = R[i], b = R[(i + 1) % R.length];
    if (!a || (locked(doc, a) && locked(doc, b))) return -1;
    R.splice(i + 1, 0, clampIn(doc, p[0], p[1]));
    touch(c);
    return i + 1;
  }
  // take point vi off ring ri: '' when done, else why not
  function deleteVertex(doc, c, ri, vi) {
    if (!ringOk(c, ri) || !c.rings[ri][vi]) return 'There is no such point.';
    const R = c.rings[ri];
    if (locked(doc, R[vi])) return 'Points past the map’s edge are locked: they close the sea along the cut.';
    if (R.length <= 3) return 'A ring keeps at least 3 points: delete the whole ring instead.';
    R.splice(vi, 1);
    touch(c);
    return '';
  }
  /* A new ring round x, y, `size` hexes across (an octagon, kept in the map): an island when x, y is at sea, a bit of
     sea (a lagoon, a pool) when it is on land (the sea is the even-odd fill of the rings). { ri, island } */
  function addRing(doc, c, x, y, size = 1) {
    const rad = (Math.max(0.2, size) * hexW(doc)) / 2, island = seaTest(c.rings, hexW(doc))(x, y), R = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 * (island ? -1 : 1), q = clampIn(doc, x + Math.cos(a) * rad, y + Math.sin(a) * rad);
      if (!R.length || q[0] !== R[R.length - 1][0] || q[1] !== R[R.length - 1][1]) R.push(q);
    }
    if (R.length < 3) return null;
    c.rings.push(R);
    touch(c);
    return { ri: c.rings.length - 1, island };
  }
  // take ring ri away; the record has no rings left after it when this returns 0
  function removeRing(c, ri) {
    if (!ringOk(c, ri)) return -1;
    c.rings.splice(ri, 1);
    touch(c);
    return c.rings.length;
  }
  // an island (land in the sea) or sea: the ring's inside is sea when an odd number of rings hold it
  function ringKind(c, ri) {
    if (!ringOk(c, ri)) return '';
    const R = c.rings[ri], others = c.rings.filter((_, j) => j !== ri);
    // a point just inside the ring, off its edge: the middle of a corner's two neighbours, nudged
    let p = null;
    for (let i = 0; i < R.length && !p; i++) {
      const a = R[(i + R.length - 1) % R.length], b = R[i], d = R[(i + 1) % R.length];
      const m = [(a[0] + d[0]) / 2 * 0.02 + b[0] * 0.98, (a[1] + d[1]) / 2 * 0.02 + b[1] * 0.98];
      if (ringAt({ rings: [R] }, m[0], m[1]) === 0) p = m;
    }
    if (!p) return 'sea';
    return others.length && seaTest(others, 64)(p[0], p[1]) ? 'island' : 'sea';
  }
  // the runs of editable points of ring R, between its locked ones: [[i0, i1, …]] (the whole ring, closed, when none is)
  function editRuns(doc, R) {
    const lk = R.map((p) => locked(doc, p)), k0 = lk.indexOf(true);
    if (k0 < 0) return { closed: true, list: [R.map((_, i) => i)] };
    const list = [];
    let cur = [k0];
    for (let s = 1; s <= R.length; s++) {
      const i = (k0 + s) % R.length;
      if (lk[i]) { if (cur) { cur.push(i); list.push(cur); } cur = [i]; } else if (cur) cur.push(i);
    }
    return { closed: false, list: list.filter((r) => r.length > 2) };
  }
  // keep the points of open run P (indices) that Douglas–Peucker keeps at tol
  function keepDP(R, P, tol, keep) {
    const stack = [[0, P.length - 1]];
    keep.add(P[0]); keep.add(P[P.length - 1]);
    while (stack.length) {
      const [a, b] = stack.pop(), A = R[P[a]], B = R[P[b]];
      let bi = -1, bd = tol;
      for (let i = a + 1; i < b; i++) {
        const p = R[P[i]], dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy;
        const t = L2 ? Math.max(0, Math.min(1, ((p[0] - A[0]) * dx + (p[1] - A[1]) * dy) / L2)) : 0;
        const d = Math.hypot(A[0] + dx * t - p[0], A[1] + dy * t - p[1]);
        if (d > bd) { bd = d; bi = i; }
      }
      if (bi >= 0) { keep.add(P[bi]); stack.push([a, bi], [bi, b]); }
    }
  }
  /* Fewer points on ring ri: each run of editable points simplified to `tol` hexes (the locked points stay). Returns
     how many points went. */
  function simplifyRing(doc, c, ri, tol = 0.1) {
    if (!ringOk(c, ri)) return 0;
    const R = c.rings[ri], t = tol * hexW(doc), { closed, list } = editRuns(doc, R), keep = new Set();
    R.forEach((p, i) => { if (locked(doc, p)) keep.add(i); });
    if (closed) {
      // split the ring at its point farthest from the first, so both halves are open runs
      let far = 0, fd = -1;
      R.forEach((p, i) => { const d = Math.hypot(p[0] - R[0][0], p[1] - R[0][1]); if (d > fd) { fd = d; far = i; } });
      const idx = R.map((_, i) => i);
      keepDP(R, idx.slice(0, far + 1), t, keep);
      keepDP(R, [...idx.slice(far), 0], t, keep);
    } else for (const P of list) keepDP(R, P, t, keep);
    if (keep.size < 3) return 0;
    const out = R.filter((_, i) => keep.has(i)), gone = R.length - out.length;
    if (!gone) return 0;
    c.rings[ri] = out;
    touch(c);
    return gone;
  }
  /* Ring ri smoothed: one round of corner cutting (Chaikin) over each run of editable points; the locked points, and
     the ends of each run, stay where they are. Returns the ring's new number of points. */
  function smoothRing(doc, c, ri) {
    if (!ringOk(c, ri)) return 0;
    const R = c.rings[ri], { closed, list } = editRuns(doc, R), cut = (a, b, t) => clampIn(doc, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t);
    let out;
    if (closed) {
      out = [];
      for (let i = 0; i < R.length; i++) { const a = R[i], b = R[(i + 1) % R.length]; out.push(cut(a, b, 0.25), cut(a, b, 0.75)); }
    } else {
      const start = new Map(list.map((P) => [P[0], P]));
      // in ring order: every locked point, and after it the smoothed run that starts there
      out = [];
      const k0 = R.findIndex((p) => locked(doc, p));
      for (let s = 0; s < R.length; s++) {
        const i = (k0 + s) % R.length;
        if (!locked(doc, R[i])) continue;
        out.push(R[i]);
        const P = start.get(i);
        if (!P) continue;
        const pts = P.map((j) => R[j]);
        for (let j = 0; j < pts.length - 1; j++) {
          const a = pts[j], b = pts[j + 1];
          if (j > 0) out.push(cut(a, b, 0.25));
          if (j < pts.length - 2) out.push(cut(a, b, 0.75));
        }
      }
    }
    const o = [];
    for (const q of out) if (!o.length || q[0] !== o[o.length - 1][0] || q[1] !== o[o.length - 1][1]) o.push(q);
    while (o.length > 1 && o[0][0] === o[o.length - 1][0] && o[0][1] === o[o.length - 1][1]) o.pop();
    if (o.length < 3) return R.length;
    c.rings[ri] = o;
    touch(c);
    return o.length;
  }
  /* The game's water hexes made to follow the saved (edited) shore, by the record's own hex rule and share (a hex
     painted by hand keeps its terrain under 'clear'). Returns the changes, applied; call between snapshot and
     dropSnapshotIfUnchanged. plan: true only works them out. */
  function resync(doc, plan = false) {
    const c = doc.coast;
    if (!c || !Array.isArray(c.rings) || !c.rings.length) return [];
    const rule = clampRule(c.hexRule) === 'none' ? 'clear' : clampRule(c.hexRule), need = clampShare(c.share), prev = prevOf(doc);
    const changes = hexChanges(doc, c.rings, rule, null, { need, prev });
    if (plan) return changes;
    if (MM.Import) MM.Import.applyTerrain(doc, changes);
    else for (const [key, t] of changes) doc.hexes[key] = Object.assign({}, doc.hexes[key], { t });
    const painted = new Set();
    for (const k of prev) if (doc.hexes[k] && doc.hexes[k].t === 'water') painted.add(k);
    for (const [k, t] of changes) if (t === 'water') painted.add(k); else painted.delete(k);
    c.painted = [...painted].sort();
    return changes;
  }
  const Edit = { locked, touch, vertexAt, segmentAt, ringAt, ringKind, moveVertex, insertVertex, deleteVertex, addRing, removeRing, simplifyRing, smoothRing, resync };

  MM.Coast = {
    DETAIL, MIN, MAX, STOPS, HEX_RULES, ALIGNS, SHARES, RULES, ALIGN, SHARE, detailName, alignName, clampDetail, clampAlign, clampShare, clampRule, settings,
    plan, read, build, apply, applyPlan, hexChanges, hexShare, hexShares, hexTouches, record, remove, stale, grown, gameSea,
    seaTest, seaAt, renderDoc, prepare, addPath, clipLand, Edit,
    _test: { clipSquare, clipLine, shorelines, simplifyAll, walk, area, crosses, guide, hexAligned, nearestEdge },
  };
})();
