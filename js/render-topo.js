/* Topographic look: a 1970s–80s military / civil topographic sheet (style.look === 'topo'), the 1:100 000 kind.
   Everything is flat printed colour and fine line, one ink per element, like the separate printing plates:
   - paper: open ground and fields are bare paper;
   - woods: flat green with cut, straight-sided edges (the outline is simplified to long runs, like parcel
     boundaries), forest rides on a rectangular grid, and many small copses on open ground;
   - relief: brown contours from the elevation levels (a smooth height field, several contours per level, every
     level boundary an index contour), spot heights on the tops;
   - water: pale blue with a blue edge; narrow rivers a single blue line; marsh as rows of short blue dashes;
   - roads: chaussées red-orange cased in black, roads a single red-brown line, tracks black dashes;
   - settlements: black building squares, towns as a hatched built-up block.
   Only the map itself: sheet furniture (a kilometre grid, the neat line, margins) is not part of a look.
   Sizes are in mm on paper (MM.PXMM map units per mm), so it reads the same at every hex size. Shapes that follow
   the terrain (smoothing) scale with the hex. Builds on the ink look's field and outline helpers (MM._inkKit). */
(function () {
  const MM = window.MM;
  const mm = MM.PXMM;

  // Printed line weights are fine (0.1 mm); on a preview that shows the sheet small they would fall below a pixel and
  // vanish. hw() keeps a line at least a hairline on the canvas being drawn (HAIR is set per render).
  let HAIR = 0;
  const hw = (w) => Math.max(w, HAIR);

  const memo = new Map();
  function cached(name, key, fn) {
    const c = memo.get(name);
    if (c && c.key === key) return c.val;
    const val = fn();
    memo.set(name, { key, val });
    return val;
  }
  const trace = (ctx, pts, close) => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); if (close) ctx.closePath(); };
  const addRing = (p2, pts) => { pts.forEach((p, i) => (i ? p2.lineTo(p[0], p[1]) : p2.moveTo(p[0], p[1]))); p2.closePath(); };

  // Douglas–Peucker: keeps the corners, drops the wiggle between them (long straight runs)
  function simplify(pts, tol) {
    const n = pts.length;
    if (n < 4 || tol <= 0) return pts;
    const keep = new Uint8Array(n), stack = [[0, n - 1]];
    keep[0] = keep[n - 1] = 1;
    while (stack.length) {
      const [a, b] = stack.pop(), [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
      let md = 0, mi = -1;
      for (let i = a + 1; i < b; i++) {
        const d = L > 1e-6 ? Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L : Math.hypot(pts[i][0] - ax, pts[i][1] - ay);
        if (d > md) { md = d; mi = i; }
      }
      if (mi > 0 && md > tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  }
  // the direction the land is divided along (field strips, forest rides), one per map
  const landAngle = (doc) => ((MM.hashStr('land' + (doc.seed | 0)) % 1000) / 1000 - 0.5) * 0.7;

  /* ---------- woods ---------- */
  function woodLayer(doc) {
    const K = MM._inkKit, st = doc.style, S = doc.hexSize;
    const key = [K.gridKey(doc), K.hexKey(doc, (h) => h.t === 'forest' && 1), st.topoWoodSmooth, st.topoWoodRough, st.topoWoodAngular].join('|');
    return cached('woods', key, () => {
      const g = K.makeGrid(doc, S * 0.04), m = K.rasterHexes(doc, g, (h) => h.t === 'forest');
      if (!m) return null;
      const F = K.closeField(doc, g, K.shapeField(doc, g, m, st.topoWoodSmooth * S * 0.45, st.topoWoodRough, (doc.seed | 0) * 7 + 44));
      const cut = st.topoWoodAngular ?? 0.6, edge = cut > 0 ? stripCut(doc, g, F, cut) : F, path = new Path2D();
      for (const l of K.contours(edge, g, 0.5, 6)) { const r = simplify(l, cut > 0 ? S * 0.025 : 0); if (r.length >= 3) addRing(path, r); }
      return { path, F, g };
    });
  }
  /* The land is held in long narrow strips (the field pattern of the plain): a wood ends where a strip ends. Each
     strip (ws wide, along the land's grain) is cut into lengths of its own; a length is wood or not as a whole, by
     the wood's field at its middle, give or take a little per length. So the edge steps along strip boundaries and
     runs straight between, like the parcel-cut woods on the sheets. cut 0…1.5: how coarse the strips are. */
  function stripCut(doc, g, F, cut) {
    const K = MM._inkKit, S = doc.hexSize, seed = doc.seed | 0, a = landAngle(doc), c = Math.cos(a), s = Math.sin(a);
    const ws = S * 0.1 * (0.5 + cut), ls = S * 0.45 * (0.5 + cut), ts = MM.Hex.texShift(doc);
    const hash = (i, j, k) => { let h = (i * 374761393 + j * 668265263 + (seed + k) * 1442695041) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
    const out = new Float32Array(F.length);
    for (let j = 0, i = 0; j < g.gh; j++) for (let x = 0; x < g.gw; x++, i++) {
      if (F[i] < -0.5) { out[i] = F[i]; continue; } // the closing ring round the grid stays closed
      const mx = g.ox + x * g.step - ts.x, my = g.oy + j * g.step - ts.y, u = mx * c + my * s, v = -mx * s + my * c;
      const sv = Math.floor(v / ws), len = ls * (0.5 + hash(sv, 0, 1)), ph = hash(sv, 0, 2) * len, su = Math.floor((u + ph) / len);
      const uc = (su + 0.5) * len - ph, vc = (sv + 0.5) * ws;
      out[i] = K.sampleF(F, g, uc * c - vc * s + ts.x, uc * s + vc * c + ts.y) + (hash(su, sv, 3) - 0.5) * 0.35;
    }
    return out;
  }

  // little copses on open ground: small, mostly rectangular patches turned to the land's grain
  function copseLayer(doc, dense, woods, towns) {
    const K = MM._inkKit, st = doc.style, S = doc.hexSize;
    const key = [K.gridKey(doc), K.hexKey(doc, (h) => h.t || ''), st.topoCopses, st.topoWoodSmooth, st.topoWoodRough,
      JSON.stringify(doc.roads.map((r) => r.pts)), JSON.stringify(doc.rivers.map((r) => [r.pts, r.size])), JSON.stringify(doc.towns.map((t) => [t.x, t.y, t.seed]))].join('|');
    return cached('copses', key, () => {
      const out = [], amount = st.topoCopses ?? 1;
      if (amount <= 0) return out;
      const g = K.makeGrid(doc, mm);
      const block = K.shapeRaster(g, (x) => {
        for (const rd of dense.roads) { x.lineWidth = 2.5 * mm; trace(x, rd.pts); x.stroke(); }
        for (const rv of dense.rivers) { x.lineWidth = Math.max(...rv.widths, 0) + 2 * mm; trace(x, rv.pts); x.stroke(); }
        for (const t of towns) for (const pl of t.plots) { x.lineWidth = 2 * mm; trace(x, pl, true); x.fill(); x.stroke(); }
        return true;
      });
      const rnd = MM.rng((doc.seed | 0) * 131 + 7), th = landAngle(doc);
      const n = Math.round(((doc.width * doc.height) / (S * S)) * 0.8 * amount);
      for (let k = 0; k < n; k++) {
        const x = rnd() * doc.width, y = rnd() * doc.height;
        const [q, r] = MM.Hex.fromPixel(x, y, doc), h = doc.hexes[MM.Hex.key(q, r)];
        if (h && h.t && h.t !== 'clear') continue;
        if (K.sampleF(block, g, x, y) > 0.05) continue;
        if (woods && K.sampleF(woods.F, woods.g, x, y) > 0.2) continue;
        const w = (1.5 + rnd() * rnd() * 7) * mm, d = (1 + rnd() * 2.5) * mm, a = th + (rnd() < 0.5 ? 0 : Math.PI / 2) + (rnd() - 0.5) * 0.25;
        const c = Math.cos(a), s = Math.sin(a), sk = (rnd() - 0.5) * w * 0.3;
        out.push([[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2 + sk, d / 2], [-w / 2 + sk * 0.4, d / 2]].map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]));
      }
      return out;
    });
  }

  /* ---------- relief: contours from a smooth height field ---------- */
  function reliefLayer(doc) {
    const K = MM._inkKit, st = doc.style, S = doc.hexSize;
    const key = [K.gridKey(doc), K.hexKey(doc, (h) => h.e | 0), st.topoReliefSmooth, st.topoContours, st.levelWarp, st.topoBaseHeight, st.topoLevelHeight].join('|');
    return cached('relief', key, () => {
      let maxE = 0;
      for (const k in doc.hexes) maxE = Math.max(maxE, doc.hexes[k].e | 0);
      const out = { lines: [], index: [], spots: [] };
      if (!maxE) return out;
      const g = K.makeGrid(doc, S * 0.05), seed = doc.seed | 0, H = new Float32Array(g.gw * g.gh);
      // every level gets the same noise, so the levels' slopes stay in step
      for (let L = 1; L <= maxE; L++) {
        const m = K.rasterHexes(doc, g, (h) => (h.e | 0) >= L);
        if (!m) break;
        K.shapeField(doc, g, m, st.topoReliefSmooth * S, (st.levelWarp ?? 0.45) * 0.5, seed * 31);
        for (let i = 0; i < H.length; i++) H[i] += Math.max(0, Math.min(1, m[i]));
      }
      K.closeField(doc, g, H);
      // c contours per level (odd, so the middle one sits on the level boundary: the index contour)
      const c = 2 * Math.round(((st.topoContours ?? 3) - 1) / 2) + 1;
      for (let i = 0; (i + 0.5) / c < maxE; i++) {
        const lines = K.contours(H, g, (i + 0.5) / c, 8).map((l) => K.boxSmooth(l, 2));
        (i % c === (c - 1) / 2 ? out.index : out.lines).push(...lines);
      }
      // spot heights: one on each top (a patch of hexes no neighbour rises above), at the hex nearest its middle
      const E = (q, r) => { const h = doc.hexes[MM.Hex.key(q, r)]; return h ? h.e | 0 : 0; };
      const tops = new Map();
      for (const key in doc.hexes) {
        const e = doc.hexes[key].e | 0;
        if (e < 1) continue;
        const [q, r] = MM.Hex.parse(key);
        if (MM.Hex.neighbors(q, r).every(([a, b]) => E(a, b) <= e)) tops.set(key, [q, r, e]);
      }
      const seen = new Set();
      for (const [key, [q0, r0, e]] of tops) {
        if (seen.has(key)) continue;
        const group = [], todo = [[q0, r0]];
        seen.add(key);
        while (todo.length) {
          const [q, r] = todo.pop();
          group.push(MM.Hex.center(q, r, doc));
          for (const [a, b] of MM.Hex.neighbors(q, r)) { const k2 = MM.Hex.key(a, b); if (!seen.has(k2) && tops.has(k2) && tops.get(k2)[2] === e) { seen.add(k2); todo.push([a, b]); } }
        }
        const mx = group.reduce((s, p) => s + p[0], 0) / group.length, my = group.reduce((s, p) => s + p[1], 0) / group.length;
        const [x, y] = group.reduce((b, p) => (Math.hypot(p[0] - mx, p[1] - my) < Math.hypot(b[0] - mx, b[1] - my) ? p : b));
        const rnd = MM.rng(MM.hashStr(key) + seed), lh = st.topoLevelHeight ?? 20;
        const v = (st.topoBaseHeight ?? 180) + e * lh + (rnd() - 0.2) * lh * 0.6;
        out.spots.push({ x, y, text: v.toFixed(1).replace('.', ',') });
      }
      return out;
    });
  }

  /* ---------- water and marsh ---------- */
  const isBrook = (rv, st) => MM.riverSize(rv.ref, st).size <= (st.topoBrookMax ?? 0.12);
  function waterLayer(doc, dense) {
    const K = MM._inkKit, st = doc.style, S = doc.hexSize;
    const key = [K.gridKey(doc), K.hexKey(doc, (h) => h.t === 'water' && 1), JSON.stringify(doc.rivers), JSON.stringify(doc.bigRivers || []), st.waterSmooth, st.waterWarp, st.topoBrookMax].join('|');
    return cached('water', key, () => {
      const g = K.makeGrid(doc, S * 0.035), seed = doc.seed | 0;
      let F = K.rasterHexes(doc, g, (h) => h.t === 'water');
      if (F) K.shapeField(doc, g, F, st.waterSmooth * S * 0.45, st.waterWarp * 0.5, seed * 17 + 3);
      else F = new Float32Array(g.gw * g.gh);
      const bigs = (doc.bigRivers || []).filter((b) => b.pts.length >= 3);
      const layer = (island) => K.shapeRaster(g, (x) => {
        let any = false;
        for (const b of bigs) if (!!b.island === island) { trace(x, MM.closedSmooth(b.pts, S * 0.05), true); x.fill(); any = true; }
        return any;
      });
      const pm = layer(false), im = layer(true);
      if (pm) for (let i = 0; i < F.length; i++) F[i] = Math.max(F[i], pm[i]);
      if (im) for (let i = 0; i < F.length; i++) F[i] = Math.min(F[i], 1 - im[i]);
      const wide = dense.rivers.filter((rv) => !isBrook(rv, st));
      if (wide.length) {
        const m = K.shapeRaster(g, (x) => {
          for (const rv of wide) for (let i = 0; i < rv.pts.length - 1; i++) {
            x.lineWidth = (rv.widths[i] + rv.widths[i + 1]) / 2;
            if (x.lineWidth > 0) { x.beginPath(); x.moveTo(rv.pts[i][0], rv.pts[i][1]); x.lineTo(rv.pts[i + 1][0], rv.pts[i + 1][1]); x.stroke(); }
          }
          return true;
        });
        for (let i = 0; i < F.length; i++) F[i] = Math.max(F[i], m[i]);
      }
      K.closeField(doc, g, F);
      const fill = new Path2D();
      for (const l of K.contours(F, g, 0.5, 6)) addRing(fill, K.boxSmooth(l, 2));
      return { fill, brooks: dense.rivers.filter((rv) => isBrook(rv, st)), wet: (x, y) => K.sampleF(F, g, x, y) > 0.4 };
    });
  }
  // the swamp sign: rows of short level dashes, staggered
  function marshLayer(doc, water) {
    const K = MM._inkKit, st = doc.style, S = doc.hexSize;
    const key = [K.gridKey(doc), K.hexKey(doc, (h) => h.t === 'marsh' && 1), st.marshSmooth, st.marshWarp].join('|');
    return cached('marsh', key, () => {
      const g = K.makeGrid(doc, S * 0.05), m = K.rasterHexes(doc, g, (h) => h.t === 'marsh'), p = new Path2D();
      if (!m) return p;
      const F = K.closeField(doc, g, K.shapeField(doc, g, m, st.marshSmooth * S * 0.45, st.marshWarp * 0.9, (doc.seed | 0) * 3 + 21));
      const rnd = MM.rng((doc.seed | 0) * 5 + 9), row = 1.3 * mm;
      for (let y = 0, j = 0; y < doc.height; y += row, j++) {
        let x = (j & 1) * 1.6 * mm - rnd() * 2 * mm;
        while (x < doc.width) {
          const d = (1.4 + rnd() * 1.8) * mm, cx = x + d / 2;
          if (K.sampleF(F, g, cx, y) > 0.5 && K.sampleF(F, g, x, y) > 0.35 && K.sampleF(F, g, x + d, y) > 0.35 && !water.wet(cx, y)) { p.moveTo(x, y); p.lineTo(x + d, y); }
          x += d + (0.9 + rnd() * 1.2) * mm;
        }
      }
      return p;
    });
  }

  /* ---------- roads and bridges ---------- */
  function drawRoads(ctx, doc, dense) {
    const st = doc.style, by = (c) => dense.roads.filter((rd) => (rd.ref.cls || 'road') === c);
    const stroke = (list, w, col, dash) => {
      if (!list.length) return;
      ctx.save(); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = dash ? 'butt' : 'round'; ctx.lineJoin = 'round';
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath(); for (const rd of list) rd.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); ctx.restore();
    };
    const mw = (st.topoMainWidth ?? 0.8) * mm, rw = (st.topoRoadWidth ?? 0.4) * mm;
    stroke(by('track'), hw(0.16 * mm), st.topoBuilding, [1.8 * mm, 0.9 * mm]);
    stroke(by('road'), rw, st.topoRoad);
    stroke(by('main'), mw + 0.3 * mm, st.topoBuilding);
    stroke(by('main'), mw, st.topoMainRoad);
  }
  function drawBridges(ctx, doc, dense) {
    const st = doc.style;
    for (const b of MM.bridges(doc, dense)) {
      const half = b.w / 2 + 0.6 * mm, off = ((b.rw ?? 1) >= 1.5 ? (st.topoMainWidth ?? 0.8) : (st.topoRoadWidth ?? 0.4)) * mm / 2 + 0.35 * mm, e = 0.6 * mm;
      ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.ang);
      ctx.strokeStyle = st.topoBuilding; ctx.lineWidth = hw(0.15 * mm);
      if (b.kind === 'ford') ctx.setLineDash([0.6 * mm, 0.5 * mm]);
      ctx.beginPath();
      for (const sd of [-1, 1]) { ctx.moveTo(-half - e, sd * (off + e)); ctx.lineTo(-half, sd * off); ctx.lineTo(half, sd * off); ctx.lineTo(half + e, sd * (off + e)); }
      ctx.stroke(); ctx.restore();
    }
  }

  /* ---------- settlements ---------- */
  function drawSettlements(ctx, doc, towns) {
    const st = doc.style, S = doc.hexSize, R = MM._render;
    // a town is a built-up block, hatched; a village is its houses only
    for (const t of towns) {
      if (!t.town) continue;
      const block = t.tw.poly || (t.town.layout === 'fill' && t.plots[0]) || (t.tw.buildings.length >= 14 && R.townCurtain(t.tw.buildings, S));
      if (!block) continue;
      ctx.save();
      trace(ctx, block, true);
      ctx.fillStyle = st.topoBuiltUp; ctx.globalAlpha = 0.6; ctx.fill(); ctx.globalAlpha = 1;
      ctx.clip();
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of block) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      ctx.strokeStyle = st.topoBuilding; ctx.lineWidth = hw(0.08 * mm); ctx.globalAlpha = 0.7; ctx.beginPath();
      for (let v = x0 - (y1 - y0); v < x1; v += 0.75 * mm) { ctx.moveTo(v, y1); ctx.lineTo(v + (y1 - y0), y0); }
      ctx.stroke(); ctx.restore();
      ctx.strokeStyle = st.topoBuilding; ctx.lineWidth = hw(0.18 * mm); trace(ctx, block, true); ctx.stroke();
    }
    ctx.fillStyle = st.topoBuilding;
    const min = 0.55 * mm;
    for (const t of towns) {
      if (t.town) for (const b of t.tw.buildings) {
        ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.ang);
        const w = Math.max(min, b.w), h = Math.max(min, b.h);
        ctx.fillRect(-w / 2, -h / 2, w, h);
        ctx.restore();
      } else {
        const g = t.gm;
        ctx.save(); ctx.translate(g.x, g.y); ctx.rotate(g.ang); ctx.scale(1, g.flip);
        for (const r of g.rects) ctx.fillRect(r[0], r[1], Math.max(min, r[2]), Math.max(min, r[3]));
        ctx.restore();
      }
    }
  }

  /* ---------- lettering ---------- */
  function drawText(ctx, st, l, region) {
    const font = !l.font || l.font === st.labelFont ? st.topoLabelFont : l.font;
    ctx.save();
    ctx.translate(l.x, l.y); ctx.rotate((l.rot || 0) * (Math.PI / 180));
    ctx.font = MM.labelFont(Object.assign({}, l, { font, weight: region ? 400 : l.weight }), st);
    ctx.textAlign = l.align || 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    if ('letterSpacing' in ctx) ctx.letterSpacing = (region ? l.size * 0.6 : (l.spacing ?? st.labelSpacing) * l.size * 0.1) + 'px';
    if (region) {
      // a landscape name: big, widely spaced, hollow letters that let the map show through
      ctx.strokeStyle = l.color || st.topoRegionColor; ctx.lineWidth = 0.18 * mm; ctx.strokeText(l.text, 0, 0);
    } else {
      ctx.strokeStyle = st.topoPaper; ctx.lineWidth = 0.5 * mm; ctx.globalAlpha = 0.75; ctx.strokeText(l.text, 0, 0);
      ctx.globalAlpha = 1; ctx.fillStyle = l.color || st.topoLabelColor; ctx.fillText(l.text, 0, 0);
    }
    ctx.restore();
  }

  /* ---------- the whole sheet ---------- */
  MM.renderTopo = function (doc, k) {
    const t0 = performance.now(), st = doc.style, S = doc.hexSize, R = MM._render, K = MM._inkKit;
    HAIR = 0.7 / k;
    const W = Math.max(1, Math.round(doc.width * k)), H = Math.max(1, Math.round(doc.height * k));
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = st.topoPaper; ctx.fillRect(0, 0, W, H);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    const dense = MM.densePaths(doc), towns = K.townLayer(doc, dense);

    // woods: flat green, rides cut through on a rectangular grid, copses on open ground
    const woods = woodLayer(doc);
    ctx.fillStyle = st.topoWood;
    if (woods) {
      ctx.fill(woods.path, 'evenodd');
      const rs = (st.topoRides ?? 1.6) * S;
      if (rs > 0) {
        ctx.save(); ctx.clip(woods.path, 'evenodd');
        const a = landAngle(doc), c = Math.cos(a), s = Math.sin(a), Rr = Math.hypot(doc.width, doc.height), cx = doc.width / 2, cy = doc.height / 2;
        ctx.strokeStyle = st.topoPaper; ctx.lineWidth = hw(0.22 * mm); ctx.beginPath();
        for (const [sp, ux, uy] of [[rs, c, s], [rs * 1.5, -s, c]]) for (let v = -Rr; v < Rr; v += sp) {
          const px = cx - uy * v, py = cy + ux * v;
          ctx.moveTo(px - ux * Rr, py - uy * Rr); ctx.lineTo(px + ux * Rr, py + uy * Rr);
        }
        ctx.stroke(); ctx.restore();
      }
      ctx.save(); ctx.strokeStyle = st.topoWoodEdge; ctx.lineWidth = hw(0.1 * mm); ctx.globalAlpha = 0.7; ctx.stroke(woods.path); ctx.restore();
    }
    ctx.fillStyle = st.topoWood;
    for (const q of copseLayer(doc, dense, woods, towns)) { trace(ctx, q, true); ctx.fill(); }

    // relief: brown contours, index contours heavier
    const relief = reliefLayer(doc), cw = (st.topoContourWeight ?? 0.1) * mm;
    ctx.save(); ctx.strokeStyle = st.topoContour; ctx.lineJoin = 'round';
    const runs = (list) => { const p = new Path2D(); for (const l of list) l.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1]))); return p; };
    ctx.lineWidth = hw(cw); ctx.stroke(runs(relief.lines));
    ctx.lineWidth = hw(cw) * 2.2; ctx.stroke(runs(relief.index));
    ctx.restore();

    // water: pale fill, blue edge, single-line rivers; the marsh sign
    const water = waterLayer(doc, dense);
    ctx.save();
    ctx.fillStyle = st.topoWaterFill; ctx.fill(water.fill, 'evenodd');
    ctx.strokeStyle = st.topoWater; ctx.lineJoin = ctx.lineCap = 'round'; ctx.lineWidth = hw(0.13 * mm); ctx.stroke(water.fill);
    for (const rv of water.brooks) {
      const w = rv.widths.reduce((a, b) => a + b, 0) / Math.max(1, rv.widths.length);
      ctx.lineWidth = hw(Math.max(0.13 * mm, Math.min(0.45 * mm, w * 0.6)));
      trace(ctx, rv.pts); ctx.stroke();
    }
    ctx.strokeStyle = st.topoMarsh; ctx.lineWidth = hw(0.13 * mm); ctx.lineCap = 'butt'; ctx.stroke(marshLayer(doc, water));
    ctx.restore();

    const topoDoc = Object.assign({}, doc, { style: Object.assign({}, st, { worksColor: st.topoBuilding, worksEarth: st.topoBuiltUp, fortGround: st.topoPaper, townRampart: st.topoBuiltUp, wallColor: st.topoBuilding, gridColor: st.topoHexColor, gridAlpha: st.gridAlpha * 0.7 }) });
    R.drawFortGrounds(ctx, topoDoc);
    drawRoads(ctx, doc, dense);
    drawBridges(ctx, doc, dense);
    R.drawWorks(ctx, topoDoc, dense);
    R.drawForts(ctx, topoDoc, dense);
    drawSettlements(ctx, doc, towns);

    R.drawGrid(ctx, topoDoc);

    // spot heights: a dot and the height in metres
    if (st.topoSpotHeights !== false) {
      ctx.save(); ctx.fillStyle = st.topoLabelColor; ctx.font = `italic 400 ${1.9 * mm}px "${st.topoLabelFont}", sans-serif`; ctx.textBaseline = 'middle';
      for (const p of relief.spots) { ctx.beginPath(); ctx.arc(p.x, p.y, 0.25 * mm, 0, 7); ctx.fill(); ctx.fillText(p.text, p.x + 0.7 * mm, p.y); }
      ctx.restore();
    }
    R.drawMarkers(ctx, doc);
    R.drawNetwork(ctx, Object.assign({}, doc, { style: Object.assign({}, st, { labelFont: st.topoLabelFont }) }), dense, {
      fill: st.topoMainRoad, edge: st.topoBuilding, ink: st.topoLabelColor, badge: st.topoPaper, halo: st.topoPaper, haloAlpha: 0.8, text: null,
    });
    for (const t of doc.towns) if (t.name) drawText(ctx, st, MM.townLabel(t, doc));
    const regionSize = st.labelSize * S * 2;
    for (const l of doc.labels) if (l.text) drawText(ctx, st, l, l.size >= regionSize);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    // printed on paper: the faintest grain
    if ((st.topoGrain ?? 0) > 0) {
      const mul = R.getFinish(W, H, k, doc.seed | 0, st.topoGrain, 0, MM.Hex.texShift(doc)), id = ctx.getImageData(0, 0, W, H), d = id.data;
      for (let i = 0, p = 0, n = W * H; i < n; i++, p += 4) { const m = mul[i]; d[p] *= m; d[p + 1] *= m; d[p + 2] *= m; }
      ctx.putImageData(id, 0, 0);
    }
    out.stats = { terrain: 0, total: performance.now() - t0, mode: 'topo' };
    return out;
  };

  /* Sizes in mm unless noted: topoRides in hex widths (0 = none), topoContours per elevation level. Shared keys it reads: waterSmooth/Warp, marshSmooth/Warp, levelWarp, labelSize. */
  MM.defineLook('topo', {
    label: 'Topographic', tip: '1970s–80s topographic sheet: flat green woods, brown contours, red roads, kilometre grid', render: MM.renderTopo,
    prefix: 'topo', labelFont: (st) => st.topoLabelFont,
    defaults: {
      topoPaper: '#f5efd2', topoGrain: 0.12,
      topoWood: '#9acf78', topoWoodEdge: '#5e9c48', topoWoodSmooth: 0.45, topoWoodRough: 0.5, topoWoodAngular: 0.6, topoRides: 1.6, topoCopses: 1,
      topoContour: '#b8703c', topoContours: 3, topoContourWeight: 0.1, topoReliefSmooth: 0.9, topoSpotHeights: true, topoBaseHeight: 180, topoLevelHeight: 20,
      topoWater: '#1f6fc0', topoWaterFill: '#a9d4ef', topoBrookMax: 0.12, topoMarsh: '#1f6fc0',
      topoMainRoad: '#e5562f', topoRoad: '#c4552f', topoMainWidth: 0.8, topoRoadWidth: 0.4,
      topoBuilding: '#1d1c1a', topoBuiltUp: '#e3a079',
      topoHexColor: '#7b4a9e',
      topoLabelFont: 'Oswald', topoLabelColor: '#1d1c1a', topoRegionColor: '#8b8b95',
    },
  });
})();
