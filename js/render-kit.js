/* Shared coarse-grid field, contour, water and vector helpers used by Staff and Operational renderers. */
(function () {
  const MM = window.MM;
  const U = 0.3 * MM.PXMM;

  const memo = new Map();
  function cached(name, key, fn) {
    const c = memo.get(name);
    if (c && c.key === key) return c.val;
    const val = fn();
    memo.set(name, { key, val });
    return val;
  }
  const gridKey = (doc) => [doc.width, doc.height, doc.hexSize, doc.orient, JSON.stringify(doc.gridOffset), doc.gridAnchor, doc.seed, JSON.stringify(doc.texShift || 0)].join('|');
  const hexKey = (doc, f) => { const a = []; for (const key in doc.hexes) { const v = f(doc.hexes[key]); if (v) a.push(key + ':' + v); } return a.sort().join(';'); };

  const smoothstep = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  function addRun(p2, pts) { pts.forEach(([x, y], k) => (k ? p2.lineTo(x, y) : p2.moveTo(x, y))); }

  // moving average over ±r points (closed loops stay closed)
  function boxSmooth(p, r) {
    const n = p.length, closed = n > 2 && Math.hypot(p[0][0] - p[n - 1][0], p[0][1] - p[n - 1][1]) < 1e-3 * U + 3;
    return p.map((_, i) => {
      let x = 0, y = 0, c = 0;
      for (let k = -r; k <= r; k++) {
        let j = i + k;
        if (closed) j = ((j % n) + n) % n; else if (j < 0 || j >= n) continue;
        x += p[j][0]; y += p[j][1]; c++;
      }
      return [x / c, y / c];
    });
  }

  /* ---------- fields on a coarse grid (map units) and their outlines ---------- */
  function makeGrid(doc, step) {
    const pad = 4, gw = Math.ceil(doc.width / step) + 2 * pad + 1, gh = Math.ceil(doc.height / step) + 2 * pad + 1;
    return { step, pad, gw, gh, ox: -pad * step, oy: -pad * step };
  }
  function rasterHexes(doc, g, pred) {
    const c = document.createElement('canvas');
    c.width = g.gw; c.height = g.gh;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.setTransform(1 / g.step, 0, 0, 1 / g.step, -g.ox / g.step, -g.oy / g.step);
    x.fillStyle = '#fff';
    const s = doc.hexSize + g.step * 0.6;
    let any = false;
    for (const key in doc.hexes) {
      if (!pred(doc.hexes[key])) continue;
      const [q, r] = MM.Hex.parse(key), [cx, cy] = MM.Hex.center(q, r, doc);
      const pts = MM.Hex.corners(cx, cy, s, doc.orient);
      x.beginPath();
      pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
      x.closePath(); x.fill();
      any = true;
    }
    if (!any) { c.width = c.height = 0; return null; }
    const d = x.getImageData(0, 0, g.gw, g.gh).data, a = new Float32Array(g.gw * g.gh);
    c.width = c.height = 0;
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255;
    return a;
  }
  function shapeRaster(g, draw) {
    const c = document.createElement('canvas');
    c.width = g.gw; c.height = g.gh;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.setTransform(1 / g.step, 0, 0, 1 / g.step, -g.ox / g.step, -g.oy / g.step);
    x.fillStyle = x.strokeStyle = '#fff';
    x.lineCap = x.lineJoin = 'round';
    if (!draw(x)) { c.width = c.height = 0; return null; }
    const d = x.getImageData(0, 0, g.gw, g.gh).data, a = new Float32Array(g.gw * g.gh);
    c.width = c.height = 0;
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3] / 255;
    return a;
  }
  function shapeField(doc, g, F, blur, rough, seed) {
    if (blur >= 1) MM.blur(F, g.gw, g.gh, blur / g.step, 3);
    if (rough > 0) {
      const S = doc.hexSize, P1 = new MM.Perlin(seed), P2 = new MM.Perlin(seed + 9), f1 = 1 / (S * 0.75), f2 = 1 / (S * 0.17), ts = MM.Hex.texShift(doc);
      for (let j = 0, i = 0; j < g.gh; j++) for (let x = 0; x < g.gw; x++, i++) {
        if (F[i] < 0.01) continue;
        const mx = g.ox + x * g.step - ts.x, my = g.oy + j * g.step - ts.y;
        F[i] += P1.fbm(mx * f1, my * f1, 2) * rough + P2.noise(mx * f2, my * f2) * rough * 0.3;
      }
    }
    return F;
  }
  function closeField(doc, g, F) {
    const { gw, gh, step, ox, oy } = g, cx = (x) => Math.round((Math.max(0, Math.min(doc.width, x)) - ox) / step), cy = (y) => Math.round((Math.max(0, Math.min(doc.height, y)) - oy) / step);
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const x = ox + i * step, y = oy + j * step;
      if (i === 0 || j === 0 || i === gw - 1 || j === gh - 1) { F[j * gw + i] = -1; continue; }
      if (x < 0 || y < 0 || x > doc.width || y > doc.height) F[j * gw + i] = F[cy(y) * gw + cx(x)];
    }
    return F;
  }
  function sampleF(F, g, x, y) { return MM.bilinear(F, g.gw, g.gh, (x - g.ox) / g.step, (y - g.oy) / g.step); }

  // marching squares: closed outlines (map units) where F crosses thr
  function contours(F, g, thr, minPts = 10) {
    const { gw, gh } = g, adj = new Map(), segs = [], pos = new Map();
    const at = (i, j) => F[j * gw + i];
    const ip = (i0, j0, i1, j1) => { const a = at(i0, j0), b = at(i1, j1), t = (thr - a) / (b - a); return [g.ox + (i0 + (i1 - i0) * t) * g.step, g.oy + (j0 + (j1 - j0) * t) * g.step]; };
    const link = (e, k) => { const l = adj.get(e); if (l) l.push(k); else adj.set(e, [k]); };
    for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
      const a = at(i, j) > thr, b = at(i + 1, j) > thr, c = at(i + 1, j + 1) > thr, d = at(i, j + 1) > thr;
      if (a === b && b === c && c === d) continue;
      const T = (j * gw + i) * 2, R = (j * gw + i + 1) * 2 + 1, B = ((j + 1) * gw + i) * 2, L = (j * gw + i) * 2 + 1;
      const E = { [T]: () => ip(i, j, i + 1, j), [R]: () => ip(i + 1, j, i + 1, j + 1), [B]: () => ip(i, j + 1, i + 1, j + 1), [L]: () => ip(i, j, i, j + 1) };
      const cross = [];
      if (a !== b) cross.push(T);
      if (b !== c) cross.push(R);
      if (c !== d) cross.push(B);
      if (d !== a) cross.push(L);
      let pairs;
      if (cross.length === 2) pairs = [cross];
      else { const mid = (at(i, j) + at(i + 1, j) + at(i + 1, j + 1) + at(i, j + 1)) / 4 > thr; pairs = mid === a ? [[T, R], [B, L]] : [[L, T], [R, B]]; }
      for (const [e1, e2] of pairs) {
        if (!pos.has(e1)) pos.set(e1, E[e1]());
        if (!pos.has(e2)) pos.set(e2, E[e2]());
        segs.push([e1, e2]); link(e1, segs.length - 1); link(e2, segs.length - 1);
      }
    }
    const used = new Uint8Array(segs.length), lines = [];
    const walk = (e, chain) => {
      for (;;) {
        const k = (adj.get(e) || []).find((q) => !used[q]);
        if (k === undefined) return;
        used[k] = 1; e = segs[k][0] === e ? segs[k][1] : segs[k][0]; chain.push(e);
      }
    };
    for (let k = 0; k < segs.length; k++) {
      if (used[k]) continue;
      used[k] = 1;
      const fwd = [segs[k][0], segs[k][1]];
      walk(fwd[1], fwd);
      const back = [];
      walk(fwd[0], back);
      const ids = [...back.reverse(), ...fwd];
      if (ids.length > minPts) lines.push(ids.map((e) => pos.get(e)));
    }
    return lines;
  }

  /* ---------- water ---------- */
  const isBrook = (rv, st) => MM.riverSize(rv.ref, st).size <= (st.brookMax ?? 0.2);
  function waterLayer(doc, dense) {
    const st = doc.style, S = doc.hexSize;
    const key = [gridKey(doc), hexKey(doc, (h) => h.t === 'water' && 1), JSON.stringify(doc.rivers), JSON.stringify(doc.bigRivers || []), doc.sea ? doc.sea.key : '', st.waterSmooth, st.waterWarp, st.brookMax].join('|');
    return cached('water', key, () => {
      const g = makeGrid(doc, Math.max(S * 0.035, Math.sqrt((doc.width * doc.height) / 2000000))), seed = doc.seed | 0;
      let F = rasterHexes(doc, g, (h) => h.t === 'water');
      if (F) shapeField(doc, g, F, st.waterSmooth * S * 0.45, st.waterWarp * 0.5, seed * 17 + 3);
      else F = new Float32Array(g.gw * g.gh);
      const bigs = (doc.bigRivers || []).filter((b) => b.pts.length >= 3), step = S * 0.05;
      const layer = (island) => shapeRaster(g, (x) => {
        let any = false;
        for (const b of bigs) {
          if (!!b.island !== island) continue;
          const p = MM.closedSmooth(b.pts, step);
          x.beginPath(); p.forEach((q, i) => (i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]))); x.closePath(); x.fill();
          any = true;
        }
        return any;
      });
      // the sea (js/coast.js) as imported, neither smoothed nor warped: the look's shoreline settings shape the lakes
      const sm = doc.sea && shapeRaster(g, (x) => { x.beginPath(); MM.Coast.addPath(x, doc.sea); x.fill('evenodd'); return true; });
      if (sm) for (let i = 0; i < F.length; i++) F[i] = Math.max(F[i], sm[i]);
      const pm = layer(false), im = layer(true);
      if (pm) for (let i = 0; i < F.length; i++) F[i] = Math.max(F[i], pm[i]);
      if (im) for (let i = 0; i < F.length; i++) F[i] = Math.min(F[i], 1 - im[i]);
      const wide = dense.rivers.filter((rv) => !isBrook(rv, st));
      if (wide.length) {
        const m = shapeRaster(g, (x) => {
          for (const rv of wide) for (let i = 0; i < rv.pts.length - 1; i++) {
            x.lineWidth = (rv.widths[i] + rv.widths[i + 1]) / 2;
            if (x.lineWidth <= 0) continue;
            x.beginPath(); x.moveTo(rv.pts[i][0], rv.pts[i][1]); x.lineTo(rv.pts[i + 1][0], rv.pts[i + 1][1]); x.stroke();
          }
          return true;
        });
        for (let i = 0; i < F.length; i++) F[i] = Math.max(F[i], m[i]);
      }
      closeField(doc, g, F);
      const lines = contours(F, g, 0.5, 6).map((l) => boxSmooth(l, 2));
      const fill = new Path2D();
      for (const l of lines) { addRun(fill, l); fill.closePath(); }
      return { F, g, fill, wet: (x, y) => sampleF(F, g, x, y) > 0.4 };
    });
  }

  /* ---------- settlements & parcels ---------- */
  function townLayer(doc, dense) {
    const st = doc.style, R = MM._render, out = [];
    for (const town of doc.towns) out.push({ town, tw: R.townWalls(town, doc, dense), color: R.townColor(town, st) });
    for (const h of doc.houses || []) out.push({ house: h, gm: MM.housePlace(h, doc, dense), color: R.townColor(h, st) });
    return out;
  }

  function drawParcels(ctx, doc, palette) {
    const S = doc.hexSize, tints = palette.tints, edge = palette.edge, pale = palette.pale, orchard = palette.orchard || edge;
    const outline = new Path2D();
    for (const p of doc.parcels || []) {
      if (!p.pts || p.pts.length < 3) continue;
      const poly = new Path2D();
      addRun(poly, p.pts); poly.closePath();
      const ti = MM.PARCEL_TINTS.indexOf(p.tint);
      if (ti >= 0 && (p.tintStrength ?? 1) > 0) {
        ctx.save(); ctx.globalAlpha = Math.min(1, p.tintStrength ?? 1);
        ctx.fillStyle = tints[ti]; ctx.fill(poly); ctx.restore();
      }
      const tex = p.texture || 'none', str = p.strength ?? 0.5;
      if (tex !== 'none' && str > 0) {
        ctx.save();
        ctx.clip(poly);
        let cx = 0, cy = 0; for (const q of p.pts) { cx += q[0]; cy += q[1]; } cx /= p.pts.length; cy /= p.pts.length;
        let R = 0; for (const q of p.pts) R = Math.max(R, Math.hypot(q[0] - cx, q[1] - cy));
        const th = Math.max(0.3, Math.min(4, p.thickness ?? 0.6));
        if (tex === 'orchard') {
          const sp = S * (0.12 + th * 0.06), r = S * (0.018 + th * 0.02);
          ctx.translate(cx, cy);
          ctx.rotate(((p.angle ?? 0) * Math.PI) / 180);
          ctx.fillStyle = orchard;
          ctx.globalAlpha = Math.min(0.95, 0.35 + str * 0.85);
          ctx.beginPath();
          for (let v = -R; v <= R; v += sp) for (let u = -R; u <= R; u += sp) {
            ctx.moveTo(u + r, v); ctx.arc(u, v, r, 0, Math.PI * 2);
          }
          ctx.fill();
        } else {
          const lines = new Path2D(), rnd = MM.rng(((p.seed | 0) * 7919 + 3) >>> 0);
          const sp = (3 + th * 3) * U;
          for (const extra of tex === 'cross' ? [0, 90] : [0]) {
            const a = ((p.angle ?? 0) + extra) * (Math.PI / 180), co = Math.cos(a), si = Math.sin(a);
            for (let v = -R; v < R; v += sp * (0.85 + rnd() * 0.3)) {
              lines.moveTo(cx - R * co - v * si, cy - R * si + v * co);
              lines.lineTo(cx + R * co - v * si, cy + R * si + v * co);
            }
          }
          ctx.strokeStyle = tex === 'pale' ? pale : edge;
          ctx.lineWidth = th * 0.5 * U;
          ctx.globalAlpha = Math.min(1, str * 1.2);
          ctx.stroke(lines);
        }
        ctx.restore();
      }
      addRun(outline, p.pts); outline.closePath();
    }
    ctx.save();
    ctx.strokeStyle = edge; ctx.lineWidth = 0.45 * U; ctx.stroke(outline);
    ctx.restore();
  }

  MM._renderKit = {
    makeGrid, rasterHexes, shapeRaster, shapeField, closeField, sampleF, contours, boxSmooth,
    townLayer, gridKey, hexKey, smoothstep, waterLayer, isBrook, drawParcels, addRun,
  };
})();
