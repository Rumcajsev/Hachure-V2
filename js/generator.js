/* Random battlefield generator: hills, woods, fields, a river, villages and the roads between them. */
(function () {
  const MM = window.MM;
  const NAMES = ['Gazzoli', 'Cerdello', 'Caprino', 'Osteria', 'Lubiara', 'Gamberon', 'San Marco', 'San Giovanni', 'Pazzon', 'Affi',
    'Incanale', 'Castion', 'Zuane', 'Costermano', 'Garda', 'Calmasino', 'Pesina', 'Rivoli', 'Ceraino', 'Pastrengo', 'Bussolengo', 'Lazise'];

  MM.generateMap = function (doc, seed) {
    const rnd = MM.rng(seed), P = new MM.Perlin(seed * 7 + 3), Q = new MM.Perlin(seed * 13 + 5);
    const S = doc.hexSize, W = doc.width, H = doc.height;
    doc.seed = seed;
    doc.hexes = {}; doc.parcels = []; doc.roads = []; doc.rivers = []; doc.bigRivers = []; doc.works = []; doc.forts = []; doc.towns = []; doc.houses = []; doc.markers = []; doc.labels = [];
    const f = 1 / (S * 9), tilt = rnd() * Math.PI * 2;
    const height = (x, y) => P.fbm(x * f, y * f, 4) * 1.9 + 0.12 + (Math.cos(tilt) * (x / W - 0.5) + Math.sin(tilt) * (y / H - 0.5)) * 0.5;
    const cells = MM.Hex.cover(doc);
    for (const [q, r] of cells) {
      const [x, y] = MM.Hex.center(q, r, doc), h = height(x, y);
      const e = h < 0.08 ? 0 : h < 0.3 ? 1 : h < 0.5 ? 2 : h < 0.68 ? 3 : 4;
      const fv = Q.fbm(x * f * 2.2 + 40, y * f * 2.2, 3);
      let t;
      if (fv > 0.2) t = 'forest';
      else if (e <= 1 && Q.noise(x * f * 5, y * f * 5) > 0.25) t = 'field';
      if (e || t) doc.hexes[MM.Hex.key(q, r)] = t ? { e, t } : { e };
    }
    const hexAt = (x, y) => doc.hexes[MM.Hex.key(...MM.Hex.fromPixel(x, y, doc))];
    const elevAt = (x, y) => (hexAt(x, y)?.e | 0);

    // river: walk across the map following low ground
    const horizontal = rnd() < 0.6;
    const pts = [];
    let pos = horizontal ? [-S, H * (0.55 + rnd() * 0.35)] : [W * (0.15 + rnd() * 0.7), -S];
    const stepL = S * 1.1;
    let ang = horizontal ? 0 : Math.PI / 2;
    const phase = rnd() * 6, amp = 0.5 + rnd() * 0.5;
    for (let i = 0; i < 80; i++) {
      pts.push([pos[0], pos[1]]);
      if (pos[0] > W + S || pos[1] > H + S || pos[0] < -S * 2 || pos[1] < -S * 2) break;
      let best = null;
      for (let c = -3; c <= 3; c++) {
        const a = ang + c * 0.28, nx = pos[0] + Math.cos(a) * stepL, ny = pos[1] + Math.sin(a) * stepL;
        const base = (horizontal ? 0 : Math.PI / 2) + Math.sin(i * 0.45 + phase) * amp;
        const score = elevAt(nx, ny) * 2 + Math.abs(a - base) * 1.3 + rnd() * 0.9 + Math.abs(c) * 0.15;
        if (!best || score < best.s) best = { s: score, a, nx, ny };
      }
      ang = best.a;
      pos = [best.nx, best.ny];
    }
    const river = { id: MM.uid(), pts, size: 0.3 };
    doc.rivers.push(river);
    const rdense = MM.smoothPath(pts, S * 0.2);
    // carve the valley: river hexes become low ground, no woods
    for (const p of rdense) {
      const [q, r] = MM.Hex.fromPixel(p[0], p[1], doc), k = MM.Hex.key(q, r);
      if (doc.hexes[k]) { doc.hexes[k].e = 0; if (doc.hexes[k].t === 'forest') delete doc.hexes[k].t; }
    }
    const nearRiver = (x, y) => Math.min(...rdense.map((p) => Math.hypot(p[0] - x, p[1] - y)));

    // a small lake sometimes
    if (rnd() < 0.5) {
      const cand = cells.filter(([q, r]) => { const [x, y] = MM.Hex.center(q, r, doc); return x > S * 2 && x < W - S * 2 && y > S * 2 && y < H - S * 2 && !(doc.hexes[MM.Hex.key(q, r)]?.e) && nearRiver(x, y) > S * 2.5; });
      if (cand.length) {
        const [q, r] = cand[Math.floor(rnd() * cand.length)];
        const ring = [[q, r], ...MM.Hex.neighbors(q, r).filter(() => rnd() < 0.45)];
        for (const [a, b] of ring) doc.hexes[MM.Hex.key(a, b)] = { e: 0, t: 'water' };
      }
    }

    // villages
    const names = NAMES.slice().sort(() => rnd() - 0.5);
    const cand = cells.map(([q, r]) => MM.Hex.center(q, r, doc))
      .filter(([x, y]) => x > S * 1.2 && x < W - S * 1.2 && y > S * 1.2 && y < H - S * 1.2)
      .filter(([x, y]) => { const h = hexAt(x, y); return (!h || (h.e | 0) <= 2) && h?.t !== 'water' && nearRiver(x, y) > S * 0.9; })
      .sort(() => rnd() - 0.5);
    const want = 6 + Math.floor(rnd() * 3);
    for (const [x, y] of cand) {
      if (doc.towns.length >= want) break;
      if (doc.towns.some((t) => Math.hypot(t.x - x, t.y - y) < S * 3.6)) continue;
      const jx = x + (rnd() - 0.5) * S * 0.5, jy = y + (rnd() - 0.5) * S * 0.5;
      doc.towns.push(MM.makeTown(doc, jx, jy, names[doc.towns.length % names.length], { seed: Math.floor(rnd() * 1e9), color: rnd() < 0.3 ? 'dark' : 'red', count: 3 + Math.floor(rnd() * 5), walled: rnd() < 0.1 }));
      const h = hexAt(jx, jy);
      if (h && h.t === 'forest') delete h.t;
    }

    // roads: minimum spanning tree between villages + exits to the map edge
    const T = doc.towns, inTree = [0], edges = [];
    while (inTree.length < T.length) {
      let best = null;
      for (const i of inTree) for (let j = 0; j < T.length; j++) {
        if (inTree.includes(j)) continue;
        const d = Math.hypot(T[i].x - T[j].x, T[i].y - T[j].y);
        if (!best || d < best.d) best = { d, i, j };
      }
      inTree.push(best.j);
      edges.push([T[best.i], T[best.j]]);
    }
    const exits = [];
    for (let e = 0; e < 3; e++) {
      const t = T[Math.floor(rnd() * T.length)];
      if (!t) break;
      const dists = [t.x, W - t.x, t.y, H - t.y], side = dists.indexOf(Math.min(...dists));
      const ex = side === 0 ? -S : side === 1 ? W + S : t.x + (rnd() - 0.5) * S * 2;
      const ey = side === 2 ? -S : side === 3 ? H + S : t.y + (rnd() - 0.5) * S * 2;
      exits.push([t, { x: ex, y: ey }]);
    }
    for (const [a, b] of [...edges, ...exits]) {
      const d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.round(d / (S * 1.7)));
      const nx = -(b.y - a.y) / d, ny = (b.x - a.x) / d, rp = [[a.x, a.y]];
      for (let i = 1; i < n; i++) {
        const t = i / n, off = Math.sin(t * Math.PI) * (rnd() - 0.5) * S * 0.9;
        rp.push([a.x + (b.x - a.x) * t + nx * off, a.y + (b.y - a.y) * t + ny * off]);
      }
      rp.push([b.x, b.y]);
      doc.roads.push({ id: MM.uid(), pts: rp, w: 1 });
    }

    // marsh: low ground beside the river. Own RNG and placed last, so the rest of each seed's map is unchanged.
    // The Rivoli reference map (seed 1797) has none.
    if (seed !== 1797) {
      const mr = MM.rng(seed * 29 + 11);
      const free = (q, r) => {
        const k = MM.Hex.key(q, r), h = doc.hexes[k], [x, y] = MM.Hex.center(q, r, doc);
        return x > 0 && x < W && y > 0 && y < H && !(h?.e) && h?.t !== 'water' && h?.t !== 'marsh'
          && nearRiver(x, y) < S * 2.6 && !doc.towns.some((t) => Math.hypot(t.x - x, t.y - y) < S * 1.3);
      };
      const patches = mr() < 0.2 ? 0 : 1 + Math.floor(mr() * 2.4);
      const seeds = cells.filter(([q, r]) => free(q, r) && nearRiver(...MM.Hex.center(q, r, doc)) < S * 1.6).sort(() => mr() - 0.5);
      const centres = [];
      for (const [q0, r0] of seeds) {
        if (centres.length >= patches) break;
        const [x0, y0] = MM.Hex.center(q0, r0, doc);
        if (centres.some(([x, y]) => Math.hypot(x - x0, y - y0) < S * 7)) continue;
        if (!free(q0, r0)) continue;
        centres.push([x0, y0]);
        const want = 4 + Math.floor(mr() * 7), front = [[q0, r0]];
        let n = 0;
        while (front.length && n < want) {
          const [q, r] = front.splice(Math.floor(mr() * front.length), 1)[0];
          if (!free(q, r)) continue;
          doc.hexes[MM.Hex.key(q, r)] = { e: 0, t: 'marsh' };
          n++;
          for (const [a, b] of MM.Hex.neighbors(q, r)) if (mr() < 0.7) front.push([a, b]);
        }
      }
    }

    // title
    const st = doc.style, vertical = st.labelRot === 90;
    const title = seed === 1797 ? 'RIVOLI' : names[names.length - 1].toUpperCase();
    const date = 'Jan. 14th, 1797';
    if (vertical) {
      doc.labels.push({ id: MM.uid(), text: title, x: W - S * 0.55, y: S * 0.35, size: S * 0.55, font: st.titleFont, weight: 700, rot: 90, align: 'left', spacing: 0.4 });
      doc.labels.push({ id: MM.uid(), text: date, x: W - S * 1.02, y: S * 0.4, size: S * 0.3, font: st.subFont, weight: 400, rot: 90, align: 'left', spacing: 0.2 });
    } else {
      doc.labels.push({ id: MM.uid(), text: title, x: S * 0.35, y: S * 0.75, size: S * 0.55, font: st.titleFont, weight: 700, rot: 0, align: 'left', spacing: 0.3 });
      doc.labels.push({ id: MM.uid(), text: date, x: S * 0.4, y: S * 1.15, size: S * 0.28, font: st.subFont, weight: 400, rot: 0, align: 'left', spacing: 0.1 });
    }
    // reinforcement entry markers
    const letters = ['A', 'B', 'C'];
    for (let i = 0; i < 3; i++) {
      const ex = exits[i];
      if (!ex) break;
      const [q, r] = MM.Hex.fromPixel(Math.max(S, Math.min(W - S, ex[1].x)), Math.max(S, Math.min(H - S, ex[1].y)), doc);
      const [x, y] = MM.Hex.center(q, r, doc);
      doc.markers.push({ id: MM.uid(), x, y, text: letters[i] });
    }
    return doc;
  };

  MM.makeTown = function (doc, x, y, name, extra = {}) {
    const st = doc.style, S = doc.hexSize, vertical = st.labelRot === 90;
    const tier = extra.tier && MM.SETTLEMENT_TIERS[extra.tier] ? extra.tier : MM.settlementTier(extra);
    const def = MM.SETTLEMENT_TIERS[tier];
    const dy = tier === 'city' ? S * 0.95 : tier === 'town' ? S * 0.65 : S * 0.46;
    return Object.assign({
      id: MM.uid(), x, y, name, tier, seed: Math.floor(Math.random() * 1e9),
      layout: def.layout, count: def.count, spread: def.spread, walls: 'none', ground: 'none', rampart: 'earth',
      labelDx: vertical ? -S * 0.5 : 0, labelDy: vertical ? 0 : dy,
    }, extra);
  };
})();
