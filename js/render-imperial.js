/* Imperial Survey: 19th-century engraved survey sheet (Dufour / Waterloo / Wildkarte / Siegfried / Austrian 3rd Survey).
   One engraved copperplate (js/imperial-engrave.js) printed three ways on cotton rag paper:
     bw      Copperplate: charcoal-sepia ink, no colour;
     tinted  Hand-Tinted: the same plate over watercolour washes (powder-blue water, carmine roofs, celadon woods);
     chromo  Chromolithograph: black, burnt-sienna and Prussian-blue plates over flat sage, ice-blue and vermilion tints.
   Pass 05 (paper, intaglio bite, lettering) and Pass 06 (presets) of docs/imperial-survey-art-direction.md. */
(function () {
  const MM = window.MM, I = MM._imperial;
  const { PS, PAPER, clamp, smoothstep, makeCanvas, path, raster, PAPER_LUM, DEN } = I;
  const R = MM._render;

  const CORM = '"Cormorant Garamond", "Didot", "Baskerville", Georgia, serif';
  const CRIM = '"Crimson Pro", "Libre Baskerville", "Baskerville", Georgia, serif';
  const BASK = '"Libre Baskerville", "Crimson Pro", "Baskerville", Georgia, serif';
  // lettering pairings, sizes as shares of the label's own size; track and halo as shares of the type size
  const PAIRINGS = {
    hybrid: { city: ['700', CORM, false, 0.33, 0.137], town: ['700', CORM, false, 0.016, 0.15], village: ['400', CRIM, true, 0.007, 0.163], spot: ['400', CRIM, true, 0.02, 0.18] },
    cormorant: { city: ['700', CORM, false, 0.33, 0.137], town: ['700', CORM, false, 0.016, 0.15], village: ['500', CORM, true, 0.007, 0.152], spot: ['500', CORM, true, 0.02, 0.17] },
    baskerville: { city: ['700', BASK, false, 0.38, 0.18], town: ['700', BASK, false, 0.008, 0.2], village: ['400', CRIM, true, 0.007, 0.163], spot: ['400', CRIM, true, 0.02, 0.18] },
  };
  const hex = (h) => { const c = I.rgba(h); return [c[0], c[1], c[2]]; };
  const mixHex = (a, b, t) => { const A = hex(a), B = hex(b); return 'rgb(' + A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',') + ')'; };

  /* ---------- deterministic value noise (paper, washes) ---------- */
  function hash(x, y, s) {
    let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function vnoise(x, y, s) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, s, oct) {
    let t = 0, amp = 0.5, n = 0;
    for (let o = 0; o < oct; o++) { t += amp * vnoise(x, y, s + o * 31); n += amp; x *= 2.03; y *= 2.03; amp *= 0.5; }
    return t / n;
  }

  /* ---------- cotton rag paper (Pass 05), per output pixel at plate scale ---------- */
  let paperMemo = null;
  function paper(w, h, r, o) {
    const key = [w, h, r.toFixed(4), o.tooth, o.patina, o.seed, o.stock].join('|');
    if (paperMemo && paperMemo.key === key) return paperMemo.val;
    paperMemo = null;
    const N = w * h, T = new Float32Array(N), rgb = new Float32Array(N * 3), seed = o.seed, stock = hex(o.stock);
    const pw = w / r, ph = h / r;
    // low-frequency clouding on a coarse grid, then bilinear
    const cs = 8, cw = Math.ceil(w / cs) + 2, ch = Math.ceil(h / cs) + 2, CL = new Float32Array(cw * ch), WM = new Float32Array(cw * ch);
    for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
      const x = (i * cs) / r, y = (j * cs) / r;
      CL[j * cw + i] = (fbm(x / 150, y / 150, seed + 23, 4) - 0.5) * 2;
      WM[j * cw + i] = (fbm(x / 230 + 9, y / 230, seed + 29, 3) - 0.5) * 2;
    }
    for (let y = 0, i = 0; y < h; y++) {
      const py = y / r, gj = y / cs, j0 = gj | 0, fj = gj - j0;
      for (let x = 0; x < w; x++, i++) {
        const px = x / r;
        const white = vnoise(px / 0.85, py / 0.85, seed + 7) - 0.5;
        const grain = vnoise(px / 6.5, py / 1.25, seed + 11) - 0.5, pulp = vnoise(px / 2.6, py / 2.6, seed + 13) - 0.5;
        const laid = Math.sin(((py + 1.4 * vnoise(px / 40, py / 40, seed + 17)) * 2 * Math.PI) / 4.6) * 0.12;
        const t = clamp((white * 1.6 + grain * 0.95 + pulp * 0.6 + laid) * 1.35, -1.4, 1.4);
        T[i] = t;
        const gi = x / cs, i0 = gi | 0, fi = gi - i0, k = j0 * cw + i0;
        const cloud = (CL[k] * (1 - fi) + CL[k + 1] * fi) * (1 - fj) + (CL[k + cw] * (1 - fi) + CL[k + cw + 1] * fi) * fj;
        const warm = (WM[k] * (1 - fi) + WM[k + 1] * fi) * (1 - fj) + (WM[k + cw] * (1 - fi) + WM[k + cw + 1] * fi) * fj;
        const d = Math.min(px, py, pw - px, ph - py), edge = Math.exp(-d / 30) * 0.75 + Math.exp(-d / 110) * 0.25;
        const vx = px / pw - 0.5, vy = py / ph - 0.5, vig = (vx * vx + vy * vy) * 1.6;
        const cl = cloud * 5.2 * (0.55 + 0.45 * o.patina), tl = t * 5.4 * o.tooth, pe = (edge * 9 + vig * 4) * o.patina;
        rgb[i * 3] = stock[0] + cl + tl + warm * 1.6 * o.patina - pe * 0.55;
        rgb[i * 3 + 1] = stock[1] + cl + tl - pe * 0.8;
        rgb[i * 3 + 2] = stock[2] + cl * 1.1 + tl - warm * 2.6 * o.patina - pe * 1.35;
      }
    }
    // sparse cotton fibres and rare specks
    const fc = makeCanvas(w, h), g = fc.getContext('2d', { willReadFrequently: true }), rnd = MM.rng(seed + 41);
    g.setTransform(r, 0, 0, r, 0, 0); g.lineCap = 'round';
    const nF = Math.round(((pw * ph) / 5200) * (0.4 + 0.6 * o.tooth));
    for (let f = 0; f < nF; f++) {
      let x = rnd() * pw, y = rnd() * ph, a = rnd() * Math.PI * 2;
      const len = 5 + rnd() * 11, bend = (rnd() - 0.5) * 0.5, light = rnd() < 0.45;
      g.strokeStyle = light ? 'rgba(255,253,246,' + (0.18 + rnd() * 0.16).toFixed(3) + ')' : 'rgba(128,104,72,' + (0.06 + rnd() * 0.06).toFixed(3) + ')';
      g.lineWidth = 0.45 + rnd() * 0.4;
      g.beginPath(); g.moveTo(x, y);
      for (let s = 0; s < len; s += 1.5) { a += bend * 0.3 + (rnd() - 0.5) * 0.18; x += Math.cos(a) * 1.5; y += Math.sin(a) * 1.5; g.lineTo(x, y); }
      g.stroke();
    }
    for (let k = 0, nS = Math.round(((pw * ph) / 60000) * (0.5 + 0.5 * o.patina)); k < nS; k++) {
      g.fillStyle = 'rgba(96,74,48,' + (0.16 + rnd() * 0.14).toFixed(3) + ')';
      g.beginPath(); g.arc(rnd() * pw, rnd() * ph, 0.35 + rnd() * 0.5, 0, 7); g.fill();
    }
    const fd = g.getImageData(0, 0, w, h).data;
    fc.width = fc.height = 0;
    for (let i = 0; i < N; i++) {
      const a = fd[i * 4 + 3] / 255;
      if (a) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = rgb[i * 3 + c] * (1 - a) + fd[i * 4 + c] * a;
    }
    const val = { rgb, tooth: T };
    paperMemo = { key, val };
    return val;
  }

  /* ---------- lettering ---------- */
  function tracked(g, text, x, y, track) {
    if (!track) { g.fillText(text, x, y); return; }
    let u = 0;
    const chars = [...text], ws = chars.map((c) => g.measureText(c).width), total = ws.reduce((a, b) => a + b, 0) + track * (chars.length - 1);
    const al = g.textAlign;
    u = al === 'center' ? -total / 2 : al === 'right' || al === 'end' ? -total : 0;
    g.textAlign = 'left';
    chars.forEach((c, i) => { g.fillText(c, x + u, y); u += ws[i] + track; });
    g.textAlign = al;
  }
  function trackedStroke(g, text, x, y, track) {
    if (!track) { g.strokeText(text, x, y); return; }
    const chars = [...text], ws = chars.map((c) => g.measureText(c).width), total = ws.reduce((a, b) => a + b, 0) + track * (chars.length - 1), al = g.textAlign;
    let u = al === 'center' ? -total / 2 : al === 'right' || al === 'end' ? -total : 0;
    g.textAlign = 'left';
    chars.forEach((c, i) => { g.strokeText(c, x + u, y); u += ws[i] + track; });
    g.textAlign = al;
  }
  // a tight two-stage paper halo: a soft outer ring the hachures fade into, a firm inner ring that keeps the glyph
  // edges clean; never an oversized white blob (w is the full halo stroke width)
  const PAPER_A = (a) => 'rgba(252,250,233,' + a.toFixed(3) + ')';
  function haloText(g, text, x, y, track, w) {
    g.lineJoin = 'round'; g.miterLimit = 2;
    g.lineWidth = w; g.strokeStyle = PAPER_A(0.55); trackedStroke(g, text, x, y, track);
    g.lineWidth = w * 0.55; g.strokeStyle = PAPER; trackedStroke(g, text, x, y, track);
  }
  // a label prints on the hydrography plate when it is coloured as water (blue) or tagged as water
  function isWaterLabel(l) {
    if (l.water || l.kind === 'water') return true;
    if (!l.color || typeof l.color !== 'string') return false;
    const [r, gg, b] = I.rgba(l.color);
    return b - Math.max(r, gg) > 24 && b > 90;
  }
  /* every place name and label in the period hierarchy (Pass 06): wide-tracked capitals for cities, bold serif towns,
     italic villages, quiet italic terrain and water names; each item carries its measured box for the grid gaps */
  function labelItems(g, doc, st, dense, pairing, sc, info) {
    const P = PAIRINGS[pairing] || PAIRINGS.hybrid, items = [];
    const ldoc = Object.assign({}, doc, { style: Object.assign({}, st, { labelFont: MM.LOOKS.imperial.labelFont(st) }) });
    for (const t of doc.towns) {
      if (!t.name) continue;
      const l = MM.townLabel(t, ldoc, dense), tier = l.tier === 'city' ? 'city' : l.tier === 'town' ? 'town' : 'village';
      const [w, fam, it, tr, halo] = P[tier], size = l.size * (tier === 'village' ? 1.02 : tier === 'town' ? 1.05 : 0.95);
      // a village name left where it was made sits clear below its engraved houses and yards, not across them
      if (tier === 'village' && sc && !l.rot && !t.labelDx && Math.abs((t.labelDy ?? 0) - doc.hexSize * 0.46) < 1e-6) {
        let bottom = -Infinity;
        for (const p of info.plots) if (p.town === t) for (const q of p.P) bottom = Math.max(bottom, q[1]);
        const tw = sc.tws.find((o) => o.town === t);
        if (tw) for (const b of tw.tw.buildings) bottom = Math.max(bottom, b.y + (Math.abs(Math.sin(b.ang)) * b.w + Math.abs(Math.cos(b.ang)) * b.h) / 2);
        if (bottom > -Infinity) l.y = Math.min(Math.max(l.y, bottom / sc.f + size * 0.62), doc.height - size * 0.6);
      }
      items.push({ text: tier === 'city' ? l.text.toUpperCase() : l.text, x: l.x, y: l.y, rot: l.rot || 0, font: `${it ? 'italic ' : ''}${w} ${size}px ${fam}`, size, track: tr * size, halo: halo * size, colour: null, align: 'center', spacing: 0, layer: 'type' });
    }
    for (const l of doc.labels) {
      if (!l.text) continue;
      const water = isWaterLabel(l);
      let font = MM.labelFont(l, st).replace(/"([^"]+)", Georgia, serif$/, (m, f) => `"${f}", ${f === 'Cormorant Garamond' ? CORM : 'Georgia, serif'}`);
      if (water && !/italic/.test(font)) font = 'italic ' + font;
      items.push({ text: l.text, x: l.x, y: l.y, rot: l.rot || 0, font, size: l.size, track: 0, halo: l.size * (water ? 0.12 : 0.13), colour: water ? null : l.color || null, align: l.align || 'center', spacing: (l.spacing ?? st.labelSpacing) * l.size * 0.1, layer: water ? 'hydroType' : 'type' });
    }
    // measure each item once: its box in its own rotated frame, padded a touch for the grid gap
    for (const L of items) {
      g.save(); g.font = L.font;
      if ('letterSpacing' in g) g.letterSpacing = (L.spacing || 0).toFixed(2) + 'px';
      const w = [...L.text].reduce((s, c) => s + g.measureText(c).width, 0) + (L.track || 0) * Math.max(0, [...L.text].length - 1) + (L.spacing || 0) * [...L.text].length;
      if ('letterSpacing' in g) g.letterSpacing = '0px';
      g.restore();
      const dx = L.align === 'left' ? w / 2 : L.align === 'right' ? -w / 2 : 0, a = (L.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      L.box = { x: L.x + c * dx, y: L.y + s * dx, c, s, hw: w / 2 + L.size * 0.25, hh: L.size * 0.6 };
    }
    return items;
  }
  // density(x, y, w, h) in map units: the printed ink under a box; a name over woods or dark hachures gets a fuller
  // halo (up to 0.34 of its size), one on open paper keeps the tight one
  function drawLetters(g, items, st, density) {
    if (density) for (const L of items) {
      const b = L.box, ex = Math.abs(b.c) * b.hw + Math.abs(b.s) * b.hh, ey = Math.abs(b.s) * b.hw + Math.abs(b.c) * b.hh;
      L.halo = Math.max(L.halo, L.size * 0.34 * smoothstep(0.06, 0.22, density(b.x - ex, b.y - ey, 2 * ex, 2 * ey)));
    }
    const draw = (stroke) => {
      for (const L of items) {
        g.layer(L.layer);
        g.save(); g.translate(L.x, L.y); g.rotate((L.rot * Math.PI) / 180);
        g.font = L.font; g.textAlign = L.align; g.textBaseline = 'middle';
        if ('letterSpacing' in g) g.letterSpacing = (L.spacing || 0).toFixed(2) + 'px';
        if (stroke) haloText(g, L.text, 0, 0, L.track, L.halo);
        else { g.fillStyle = L.colour || st.impType || '#1f1d19'; tracked(g, L.text, 0, 0, L.track); }
        if ('letterSpacing' in g) g.letterSpacing = '0px';
        g.restore();
      }
    };
    // every halo first, so no halo cuts a neighbouring glyph
    draw(true); draw(false);
    g.layer('type');
  }

  /* spot heights (Pass 06): a delicate survey mark on the clear summits read off the printed plate (hex maps): an
     engraved micro-triangle on the highest ground, a small dot elsewhere, and an italic figure with a tight halo */
  function chooseSpots(doc, sc, mode, pairing, density) {
    const P = (PAIRINGS[pairing] || PAIRINGS.hybrid).spot, px = 10, S = sc.HS;
    const cells = sc.cells;
    const keepOut = sc.forts.map(({ f }) => [f.x * sc.f, f.y * sc.f, S * 1.4 * (f.size || 1)]).concat(doc.towns.map((t) => [t.x * sc.f, t.y * sc.f, S * 1.3]));
    const byKey = new Map(cells.map((c) => [c.q + ',' + c.r, c]));
    const cand = cells.filter((c) => {
      if (c.e < 1 || c.t === 'water' || c.x < 30 || c.x > sc.W - 46 || c.y < 28 || c.y > sc.H - 24) return false;
      if (keepOut.some(([x, y, r]) => Math.hypot(x - c.x, y - c.y) < r)) return false;
      for (const [dq, dr] of [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]) { const o = byKey.get(c.q + dq + ',' + (c.r + dr)); if (o && o.e > c.e) return false; }
      return true;
    });
    cand.sort((a, b) => b.e - a.e || hash(a.q, a.r, 5) - hash(b.q, b.r, 5));
    const top = cand.length ? cand[0].e : 0;
    const font = `italic ${P[0]} ${px}px ${P[1]}`, mc = makeCanvas(1, 1).getContext('2d');
    mc.font = font;
    const most = Math.max(3, Math.round((5 * sc.W * sc.H) / (680 * 390))), chosen = [];
    for (const c of cand) {
      if (chosen.length >= most) break;
      if (chosen.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < 120)) continue;
      const val = mode === 'levels' ? String(c.e) : String(92 + c.e * 31 + Math.floor(hash(c.q, c.r, 1797) * 9));
      const tw = mc.measureText(val).width;
      // the mark goes on the open summit paper nearest the cell's centre (sculpted relief rarely tops out exactly there)
      let at = null;
      for (const [u, v] of [[0, 0], [0.2, 0], [-0.2, 0], [0, 0.2], [0, -0.2], [0.2, 0.2], [-0.2, 0.2], [0.2, -0.2], [-0.2, -0.2], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]]) {
        const x = c.x + u * S, y = c.y + v * S, dv = density(x - 5, y - 5, 10, 10) + 0.04 * Math.hypot(u, v);
        if (!at || dv < at.dv) at = { x, y, dv };
      }
      let best = null;
      for (const [dx, dy] of [[3.4, -px * 0.5], [-3.4 - tw, -px * 0.5], [-tw / 2, -px - 4], [-tw / 2, 4]]) {
        const v = density(at.x + dx - 2, at.y + dy - 2, tw + 4, px + 4) + density(at.x - 2, at.y - 2, 4, 4) * 0.5;
        if (!best || v < best.v) best = { v, dx, dy };
      }
      if (best.v > 0.07) continue;
      chosen.push({ x: at.x, y: at.y, val, tw, px, font, halo: P[4] * px, trig: c.e === top && c.e >= 2, ...best });
    }
    return chosen;
  }
  function drawSpots(g, spots, st) {
    const inkC = st.impType || '#1f1d19';
    g.save(); g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    for (const s of spots) {
      g.font = s.font;
      const bx = s.x + s.dx, by = s.y + s.dy + s.px * 0.78;
      haloText(g, s.val, bx, by, 0, s.halo);
      // the survey mark: a small paper ring, then the triangle or the dot
      g.fillStyle = PAPER; g.beginPath(); g.arc(s.x, s.y, s.trig ? 2.6 : 1.7, 0, 7); g.fill();
      g.fillStyle = inkC; g.beginPath();
      if (s.trig) { const r = 1.55; g.moveTo(s.x, s.y - r); g.lineTo(s.x + r * 0.92, s.y + r * 0.55); g.lineTo(s.x - r * 0.92, s.y + r * 0.55); g.closePath(); }
      else g.arc(s.x, s.y, 0.72, 0, 7);
      g.fill();
      if (s.trig) { g.fillStyle = PAPER; g.beginPath(); g.arc(s.x, s.y + 0.12, 0.34, 0, 7); g.fill(); }
      g.fillStyle = inkC; g.fillText(s.val, bx, by);
    }
    g.restore();
  }

  /* ---------- the engraved copperplate hex grid (Pass 06) ----------
     Every grid mode (ticks, corners, lines) cut as fine tapered burinKit ribbons in the grid colour, weight and
     opacity, with the faintest hand tremor; each mark thins to nothing where it would cross a printed name or a spot
     height, so the lettering sits in a clean gap. gaps: [{ x, y, c, s, hw, hh }] boxes in map units. */
  function gapFeather(gaps, soft) {
    if (!gaps.length) return null;
    const R = gaps.map((b) => Math.hypot(b.hw, b.hh) + soft);
    return (x, y) => {
      let f = 1;
      for (let i = 0; i < gaps.length; i++) {
        const b = gaps[i], dx = x - b.x, dy = y - b.y;
        if (dx * dx + dy * dy > R[i] * R[i]) continue;
        const u = Math.abs(dx * b.c + dy * b.s) - b.hw, v = Math.abs(-dx * b.s + dy * b.c) - b.hh;
        const d = u > 0 && v > 0 ? Math.hypot(u, v) : Math.max(u, v);
        f = Math.min(f, smoothstep(0, soft, d));
      }
      return f;
    };
  }
  function engravedGrid(g, doc, gaps) {
    const st = doc.style, S = doc.hexSize;
    if (st.gridMode === 'none' || MM.Kinds.hiddenGrid(doc) || !(st.gridAlpha > 0)) return;
    const mm = MM.PXMM, K = I.burinKit((doc.seed | 0) + 9101, mm), ts = MM.Hex.texShift(doc), hand = st.gridHand ?? 0.6;
    const mode = st.gridMode, t = mode === 'lines' ? 1 : st.gridTick, lw = Math.max(0.07 * mm, st.gridWidth * S * 0.72);
    const base = { w: lw, a: 0.95, tremor: (0.02 + 0.035 * hand) * mm, tremorScale: 3.5 * mm, breathe: 0.15 + 0.15 * hand, ds: Math.max(0.15, 0.09 * mm), feather: gapFeather(gaps, 0.6 * mm), layer: 'type' };
    // a narrow paper relief under each mark, so the grid still reads where it crosses dark hachures or woods
    const halo = { w: lw + 0.32 * mm, a: 0.62 * clamp(st.gridAlpha * 1.3, 0, 1), layer: 'type' };
    const cut = (pts, o) => { K.halo(pts, halo); K.line(pts, Object.assign(o, base)); };
    const seen = new Set();
    for (const [q, r] of MM.Hex.cover(doc)) {
      const [cx, cy] = MM.Hex.center(q, r, doc), c = MM.Hex.corners(cx, cy, S, doc.orient);
      for (let e = 0; e < 6; e++) {
        if (mode === 'corners') {
          const [vx, vy] = c[e], key = 'c' + Math.round((vx - ts.x) * 2) + ',' + Math.round((vy - ts.y) * 2);
          if (seen.has(key)) continue;
          seen.add(key);
          // three arms from the shared corner, full weight at the corner and drawn out to a fine point
          const p = c[(e + 5) % 6], n = c[(e + 1) % 6], ox = vx - cx, oy = vy - cy, ol = Math.hypot(ox, oy), arm = (S * t) / 2;
          for (const [ux, uy] of [[(p[0] - vx) / S, (p[1] - vy) / S], [(n[0] - vx) / S, (n[1] - vy) / S], [ox / ol, oy / ol]]) {
            cut([[vx - ux * lw * 0.3, vy - uy * lw * 0.3], [vx + ux * arm * 0.5, vy + uy * arm * 0.5], [vx + ux * arm * 0.92, vy + uy * arm * 0.92]], { taperIn: 0.06 * arm, taperOut: 0.7 * arm });
          }
          continue;
        }
        const a = c[e], b = c[(e + 1) % 6], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        const key = Math.round((mx - ts.x) * 2) + ',' + Math.round((my - ts.y) * 2);
        if (seen.has(key)) continue;
        seen.add(key);
        const dx = ((b[0] - a[0]) * t) / 2, dy = ((b[1] - a[1]) * t) / 2, L = 2 * Math.hypot(dx, dy);
        // ticks swell in the middle and point at both ends; ruled lines keep their weight nearly to the corners
        const tp = (mode === 'lines' ? 0.08 : 0.42) * L, sh = mode === 'lines' ? 0 : 0.06;
        cut([[mx - dx * (1 - sh), my - dy * (1 - sh)], [mx, my], [mx + dx * (1 - sh), my + dy * (1 - sh)]], { taperIn: tp, taperOut: tp });
      }
    }
    const [cr, cg, cb] = I.rgba(st.gridColor || '#2c2c28'), ga = clamp(st.gridAlpha, 0, 1);
    K.flush(g, (a) => 'rgba(' + cr + ',' + cg + ',' + cb + ',' + clamp(a * ga, 0, 1).toFixed(3) + ')');
  }

  // true where a border point lies on a river bed (with a mm and a half each side): the river draws that line
  function riverTest(doc, dense) {
    const mm = MM.PXMM, beds = (dense || MM.densePaths(doc)).rivers.map((rd) => {
      const xs = rd.pts.map((p) => p[0]), ys = rd.pts.map((p) => p[1]), m = Math.max(...rd.widths) / 2 + 1.5 * mm;
      return { rd, x0: Math.min(...xs) - m, y0: Math.min(...ys) - m, x1: Math.max(...xs) + m, y1: Math.max(...ys) + m };
    });
    return (x, y) => {
      for (const { rd, x0, y0, x1, y1 } of beds) {
        if (x < x0 || y < y0 || x > x1 || y > y1) continue;
        const P = rd.pts, Wd = rd.widths;
        for (let i = 0; i < P.length - 1; i++) {
          const a = P[i], c = P[i + 1], dx = c[0] - a[0], dy = c[1] - a[1], l2 = dx * dx + dy * dy || 1e-9;
          const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / l2, 0, 1);
          if (Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t) < Wd[i] / 2 + 1.5 * mm) return true;
        }
      }
      return false;
    };
  }
  /* ---------- area borders (Pass 06): an engraved boundary of irregular tapered dashes and flecks ----------
     Same borders as the shared drawAreas (corners left open, never along a river or a lake shore), cut with
     burinKit instead of a stroked CAD dash-dot; the area numbers in the Imperial lettering with a tight halo. */
  function engravedAreas(g, doc, dense, inkC) {
    const A = doc.areas;
    if (!A || MM.Kinds.of(doc) !== 'area' || !A.borders || !A.borders.length) return;
    const st = doc.style, mm = MM.PXMM, K = I.burinKit((doc.seed | 0) + 9203, mm);
    const lw = Math.max(0.17 * mm, st.gridWidth * doc.hexSize * 0.85), gap = Math.max(0, st.areaGap ?? 4.5) * mm, alpha = clamp(st.gridAlpha + 0.15, 0, 1);
    const water = new Set(A.list.filter((a) => a.water).map((a) => a.id)), onRiver = riverTest(doc, dense);
    for (const b of A.borders) {
      if (b.l === null || b.r === null || water.has(b.l) || water.has(b.r) || b.pts.length < 2) continue;
      const P = MM.smoothPath(b.pts, 0.6 * mm), cum = MM.cumLen(P), L = cum[cum.length - 1];
      const g0 = b.a === b.b ? 0 : L - 2 * gap < 3 * mm ? L * 0.3 : gap;
      if (L - 2 * g0 < 0.8 * mm) continue;
      const rnd = MM.rng(((b.id | 0) * 7919) ^ (doc.seed | 0));
      const at = (s) => { let i = 1; while (i < cum.length - 1 && cum[i] < s) i++; const t = (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1); return [P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t]; };
      // a long cut, a pause, a fleck, a pause: lengths and spacing vary a little, as a hand keeps its rhythm
      let s = g0;
      while (s < L - g0 - 0.6 * mm) {
        const dl = Math.min((2.3 + 0.5 * rnd()) * mm, L - g0 - s), pts = [];
        for (let u = 0; u <= dl + 1e-6; u += 0.3 * mm) pts.push(at(s + Math.min(u, dl)));
        // each cut on a narrow paper relief, so the border holds its line across the darkest hachures
        if (dl > 0.7 * mm && !pts.some(([x, y]) => onRiver(x, y))) K.halo(pts, { w: lw + 0.42 * mm, a: 0.7, layer: 'type' });
        if (dl > 0.7 * mm && !pts.some(([x, y]) => onRiver(x, y))) K.line(pts, { w: lw, a: alpha, tremor: 0.05 * mm, tremorScale: 2.5 * mm, breathe: 0.3, taperIn: 0.3 * dl, taperOut: 0.3 * dl, ds: 0.12 * mm, layer: 'type' });
        s += dl + (0.55 + 0.2 * rnd()) * mm;
        if (s < L - g0 - 0.3 * mm) { const [x, y] = at(s); if (!onRiver(x, y)) K.fleck(x, y, { r: lw * (0.55 + 0.25 * rnd()), a: alpha, layer: 'type' }); }
        s += (0.55 + 0.2 * rnd()) * mm;
      }
    }
    const [cr, cg, cb] = I.rgba(inkC);
    K.flush(g, (a) => 'rgba(' + cr + ',' + cg + ',' + cb + ',' + a.toFixed(3) + ')');
    if (st.areaNumbers !== false) {
      const size = (st.areaNumberSize ?? 3.2) * mm;
      g.save(); g.font = `700 ${size}px ${CORM}`; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const a of A.list) if (!a.water && a.n) haloText(g, String(a.n), a.x, a.y, 0, size * 0.3);
      g.fillStyle = inkC;
      for (const a of A.list) if (!a.water && a.n) g.fillText(String(a.n), a.x, a.y);
      g.restore();
    }
  }
  // the neatline: a firm outer rule and a fine inner hairline, the margin paper between them
  function neatline(g, W, H) {
    const inner = 9;
    g.save();
    g.fillStyle = PAPER; g.beginPath(); g.rect(-2, -2, W + 4, H + 4); g.rect(inner, inner, W - 2 * inner, H - 2 * inner); g.fill('evenodd');
    g.strokeStyle = '#1f1d19';
    g.lineWidth = 1.5; g.strokeRect(4.85, 4.85, W - 9.7, H - 9.7);
    g.lineWidth = 0.5; g.strokeRect(inner + 0.3, inner + 0.3, W - 2 * inner - 0.6, H - 2 * inner - 0.6);
    g.restore();
  }

  /* ---------- wash footprints on the field grid (Pass 06), soft, drawn up to the output ---------- */
  function boxBlur(A, w, h, r, passes) { if (r >= 0.5) MM.blur(A, w, h, r, passes); return A; }
  function gridImage(G, fn) {
    const c = makeCanvas(G.gw, G.gh), x = c.getContext('2d'), img = x.createImageData(G.gw, G.gh), d = img.data;
    for (let j = 0, i = 0; j < G.gh; j++) for (let u = 0; u < G.gw; u++, i++) {
      const v = fn(i, G.ox + u * G.st, G.oy + j * G.st);
      if (!v) continue;
      d[i * 4] = v[0]; d[i * 4 + 1] = v[1]; d[i * 4 + 2] = v[2]; d[i * 4 + 3] = clamp(v[3], 0, 1) * 255;
    }
    x.putImageData(img, 0, 0);
    return c;
  }
  // the woods layer's own ink, averaged down to the field grid
  function trackOnGrid(data, w, h, r, G) {
    const A = new Float32Array(G.gw * G.gh), Nn = new Float32Array(G.gw * G.gh), step = Math.max(1, Math.floor(r * G.st / 3));
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
      const p = (y * w + x) * 4, lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      const i = Math.floor((x / r - G.ox) / G.st), j = Math.floor((y / r - G.oy) / G.st);
      if (i < 0 || j < 0 || i >= G.gw || j >= G.gh) continue;
      A[j * G.gw + i] += clamp((PAPER_LUM - lum) / DEN, 0, 1); Nn[j * G.gw + i]++;
    }
    for (let i = 0; i < A.length; i++) A[i] = Nn[i] ? A[i] / Nn[i] : 0;
    return A;
  }
  function washes(sc, info, st, preset, woodsInk, Wo, Ho, r, k) {
    const G = info.wf.G, N = G.gw * G.gh, wf = info.wf, mf = info.mf;
    const mulC = makeCanvas(Wo, Ho), mul = mulC.getContext('2d'), mixC = makeCanvas(Wo, Ho), mix = mixC.getContext('2d');
    mul.fillStyle = '#fff'; mul.fillRect(0, 0, Wo, Ho);
    for (const x of [mul, mix]) { x.setTransform(r, 0, 0, r, 0, 0); x.lineCap = x.lineJoin = 'round'; }
    if (st.impNeatline) for (const x of [mul, mix]) { x.beginPath(); x.rect(9.6, 9.6, sc.W - 19.2, sc.H - 19.2); x.clip(); }
    const put = (x, img, op) => { x.save(); x.globalCompositeOperation = op || 'source-over'; x.imageSmoothingEnabled = true; x.drawImage(img, G.ox, G.oy, G.gw * G.st, G.gh * G.st); x.restore(); };
    const brushed = (M, a, seed, amount, scale) => (i, px, py) => { const m = M[i]; return m > 0.002 ? m * a * (1 - amount / 2 + amount * fbm(px / scale, py / scale, seed, 3)) : 0; };
    const wash = (x, M, a, colour, seed, amount = 0.3, scale = 34, op = 'multiply') => {
      const c = hex(colour), f = brushed(M, a * k, seed, amount, scale);
      put(x, gridImage(G, (i, px, py) => { const v = f(i, px, py); return v > 0.002 ? [c[0], c[1], c[2], v] : null; }), op);
    };
    const B = (F, rpx, passes = 2) => boxBlur(F, G.gw, G.gh, rpx / G.st, passes);
    // water: lakes and wide rivers, brooks and canals, marsh pools; 1 at the bank, 0 in open water
    const lake = new Float32Array(N), wet = new Float32Array(N), shore = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const L = smoothstep(0.4, 0.6, wf.F[i]), pool = mf ? smoothstep(0.35, 0.65, mf.P[i]) : 0, Wl = info.wetLines[i];
      lake[i] = L; wet[i] = Math.max(L, Wl * 0.95, pool);
      const dist = L >= Math.max(Wl, pool) ? (wf.D ? wf.D[i] : 0) : pool > Wl ? mf.PD[i] * 1.6 : 0;
      shore[i] = Math.exp(-Math.max(0, dist) / 5.5);
    }
    B(wet, 1, 1);
    // woods: the canopy of the engraved trees themselves, brushed out round the crowns
    const canopy = (rpx, lo, hi) => { const A = woodsInk.slice(); B(A, rpx, 3); for (let i = 0; i < N; i++) A[i] = smoothstep(lo, hi, A[i]); return A; };
    const orch = raster(G, (x) => { for (const p of sc.parcels) if (p.texture === 'orchard') { path(x, p.pts, true); x.fill(); x.globalCompositeOperation = 'destination-out'; x.lineWidth = 3; x.stroke(); x.globalCompositeOperation = 'source-over'; } });
    if (preset === 'tinted') {
      for (const p of sc.parcels) {
        if (p.texture !== 'lines' && p.texture !== 'cross') continue;
        const M = raster(G, (x) => { path(x, p.pts, true); x.fill(); x.globalCompositeOperation = 'destination-out'; x.lineWidth = 2.4; x.stroke(); });
        B(M, 1); const kk = hash(p.seed | 0, 3, 911);
        wash(mul, M, 0.18 + 0.08 * kk, st.impFieldTint, 61 + ((kk * 1000) | 0), 0.35, 26);
      }
      // field hexes: the same field wash as a furrowed parcel, over the patchwork's footprint
      if (info.fields) {
        const M = new Float32Array(N);
        for (let j = 0, i = 0; j < G.gh; j++) for (let u = 0; u < G.gw; u++, i++) M[i] = info.fields.cover(G.ox + u * G.st, G.oy + j * G.st);
        wash(mul, B(M, 1), 0.22, st.impFieldTint, 63, 0.4, 24);
      }
      if (info.plots.length) wash(mul, B(raster(G, (x) => { for (const p of info.plots) { path(x, p.P, true); x.fill(); } }), 1), 0.3, st.impWoodTint, 67);
      if (info.townWorks.length || sc.forts.length) wash(mul, B(raster(G, (x) => { for (const { tw } of info.townWorks) { path(x, tw.poly, true); x.fill(); } for (const { fg } of sc.forts) { path(x, fg.main, true); x.fill(); for (const ow of fg.outworks) { path(x, ow, true); x.fill(); } } }), 1, 1), 0.22, '#dec3bd', 71, 0.25);
      const wood = canopy(5, 0.035, 0.14), o2 = B(orch.slice(), 1);
      for (let i = 0; i < N; i++) wood[i] = Math.max(wood[i], o2[i]);
      wash(mul, wood, 0.38, st.impWoodTint, 73, 0.42, 30);
      if (mf) { const M = new Float32Array(N); for (let i = 0; i < N; i++) M[i] = smoothstep(0.3, 0.6, mf.M[i]) * (1 - wet[i]); wash(mul, B(M, 2), 0.24, '#bcd0c6', 79, 0.4, 22); }
      const Wo2 = hex(st.impWaterTint), Ws = hex(st.impShoreTint);
      put(mix, gridImage(G, (i, px, py) => {
        const m = wet[i];
        if (m <= 0.002) return null;
        const s = shore[i], a = m * (0.78 + 0.12 * s) * (0.9 + 0.2 * fbm(px / 28, py / 28, 89, 3)) * k;
        return [Wo2[0] + (Ws[0] - Wo2[0]) * s, Wo2[1] + (Ws[1] - Wo2[1]) * s, Wo2[2] + (Ws[2] - Wo2[2]) * s, a];
      }));
    } else {
      const wood = canopy(4, 0.06, 0.12), o2 = B(orch.slice(), 1, 1);
      for (let i = 0; i < N; i++) wood[i] = Math.max(wood[i], o2[i]);
      B(wood, 1, 1);
      const kA = st.impAccent ?? 1, wc = hex(st.impWoodPlate), ic = hex(st.impWaterPlate);
      put(mul, gridImage(G, (i) => (wood[i] > 0.002 ? [wc[0], wc[1], wc[2], wood[i] * 0.34 * kA] : null)), 'multiply');
      put(mix, gridImage(G, (i) => (wet[i] > 0.002 ? [ic[0], ic[1], ic[2], wet[i] * 0.34 * kA] : null)));
    }
    // decks stay clean paper
    mix.save(); mix.globalCompositeOperation = 'destination-out'; mix.fillStyle = '#000';
    for (const d of info.decks) { mix.save(); mix.translate(d.x, d.y); mix.rotate(d.ang); mix.fillRect(d.rect[0] - 0.3, d.rect[1] - 0.3, d.rect[2] + 0.6, d.rect[3] + 0.6); mix.restore(); }
    mix.restore();
    // the main chaussée core, off the water and its approaches
    const mains = info.roads.filter((it) => it.sp.cls === 'main');
    if (mains.length) {
      const core = makeCanvas(Wo, Ho), x = core.getContext('2d');
      x.setTransform(r, 0, 0, r, 0, 0); x.lineCap = x.lineJoin = 'round';
      const tinted = preset === 'tinted', c = tinted ? st.impRoadTint : st.impRoadPlate, a = tinted ? 0.48 * k : 0.7 * (st.impAccent ?? 1);
      x.strokeStyle = c;
      for (const it of mains) { x.lineWidth = Math.max(0.6, it.sp.core - 0.4); path(x, it.pts); x.stroke(); }
      const near = wet.map((v) => (v > 0.3 ? 1 : 0));
      B(near, 6, 1);
      x.globalCompositeOperation = 'destination-out';
      x.drawImage(gridImage(G, (i) => (near[i] > 0.01 ? [0, 0, 0, smoothstep(0.01, 0.06, near[i])] : (lake[i] > 0.3 ? [0, 0, 0, 1] : null))), G.ox, G.oy, G.gw * G.st, G.gh * G.st);
      const target = tinted ? mul : mix;
      target.save(); target.setTransform(1, 0, 0, 1, 0, 0); target.globalAlpha = clamp(a, 0, 1); target.globalCompositeOperation = tinted ? 'multiply' : 'source-over';
      target.drawImage(core, 0, 0); target.restore();
      core.width = core.height = 0;
    }
    // carmine roofs (tinted) or the area ribbons
    if (preset === 'tinted') {
      mix.save(); mix.fillStyle = st.impRoofTint; mix.globalAlpha = clamp(0.9 * Math.min(1.15, 0.6 + 0.4 * k), 0, 1);
      for (const R2 of info.roofs) {
        if (R2.polys) { mix.beginPath(); for (const P of R2.polys) P.forEach(([x, y], i) => (i ? mix.lineTo(x, y) : mix.moveTo(x, y))); mix.fill(); continue; }
        const rr = MM.rng(R2.jitter);
        mix.save(); mix.transform(...R2.m); mix.beginPath();
        for (const q of R2.rects) I.roofPath(mix, q[0], q[1], q[2], q[3], rr);
        mix.fill(); mix.restore();
      }
      mix.restore();
    }
    return { mulC, mixC };
  }
  // area maps: a hand-coloured ribbon along each border (Hand-Tinted and Chromolithograph)
  function areaRibbons(x, doc, colour, alpha, dense) {
    const A = doc.areas;
    if (!A || MM.Kinds.of(doc) !== 'area' || !A.borders || !A.borders.length) return;
    const water = new Set(A.list.filter((a) => a.water).map((a) => a.id)), mm = MM.PXMM, onRiver = riverTest(doc, dense);
    x.save(); x.strokeStyle = colour; x.globalAlpha = alpha; x.lineWidth = 1.6 * mm; x.lineCap = x.lineJoin = 'round';
    x.globalCompositeOperation = 'multiply';
    for (const b of A.borders) {
      if (b.l === null || b.r === null || water.has(b.l) || water.has(b.r) || b.pts.length < 2) continue;
      // the ribbon follows the engraved border, and like it leaves the river to draw its own line
      x.beginPath();
      let open = false;
      for (const p of MM.smoothPath(b.pts, 0.6 * mm)) { if (onRiver(p[0], p[1])) { open = false; continue; } if (open) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); open = true; }
      x.stroke();
    }
    x.restore();
  }

  /* ---------- the press: washes and ink plates into the rag paper ---------- */
  function press(out, P, plates, mulC, mixC, o, r) {
    const W = out.width, H = out.height, N = W * H, bite = o.bite;
    const dens = (d, i) => { const p = i * 4, lum = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]; return lum >= PAPER_LUM ? 0 : (PAPER_LUM - lum) / DEN > 1 ? 1 : (PAPER_LUM - lum) / DEN; };
    // the whole printed density, and a small blur of it for the warm absorption fringe
    const A = new Float32Array(N);
    for (const pl of plates) { const d = pl.data; for (let i = 0; i < N; i++) A[i] += dens(d, i); }
    const Bl = A.slice();
    MM.blur(Bl, W, H, Math.max(1, Math.round(1.2 * r)), 2);
    const mul = mulC ? mulC.getContext('2d').getImageData(0, 0, W, H).data : null, mix = mixC ? mixC.getContext('2d').getImageData(0, 0, W, H).data : null;
    const g = out.getContext('2d'), img = g.createImageData(W, H), od = img.data, rgb = P.rgb, T = P.tooth;
    const inks = plates.map((pl) => ({ d: pl.data, ink: pl.ink, thin: pl.thin, k: pl.k ?? 1 }));
    for (let i = 0; i < N; i++) {
      const t = T[i], spread = Math.max(0, Bl[i] - A[i]) * bite, p = i * 4;
      let rr = rgb[i * 3] - spread * 26, gg = rgb[i * 3 + 1] - spread * 30, bb = rgb[i * 3 + 2] - spread * 38;
      if (mul) {
        const f = 1 + 0.12 * t;
        rr *= 1 - (1 - mul[p] / 255) * f; gg *= 1 - (1 - mul[p + 1] / 255) * f; bb *= 1 - (1 - mul[p + 2] / 255) * f;
      }
      if (mix && mix[p + 3]) {
        const a = clamp((mix[p + 3] / 255) * (1 + 0.12 * t), 0, 1);
        rr = rr * (1 - a) + mix[p] * a; gg = gg * (1 - a) + mix[p + 1] * a; bb = bb * (1 - a) + mix[p + 2] * a;
      }
      for (const L of inks) {
        let a = dens(L.d, i);
        if (a <= 0) continue;
        a = clamp(Math.pow(a, 0.9) * (1 - bite * 0.15 * t) * L.k, 0, 1);
        const m = a * a;
        rr = rr * (1 - a) + (L.thin[0] + (L.ink[0] - L.thin[0]) * m) * a;
        gg = gg * (1 - a) + (L.thin[1] + (L.ink[1] - L.thin[1]) * m) * a;
        bb = bb * (1 - a) + (L.thin[2] + (L.ink[2] - L.thin[2]) * m) * a;
      }
      od[p] = rr; od[p + 1] = gg; od[p + 2] = bb; od[p + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }

  /* ---------- fields kept between renders (they only change with the terrain or the water) ---------- */
  const memo = new Map();
  function cached(name, key, fn) {
    const c = memo.get(name);
    if (c && c.key === key) return c.val;
    const val = fn();
    memo.set(name, { key, val });
    return val;
  }
  function fieldKeys(doc, sc) {
    const geo = [sc.W, sc.H, sc.HS, doc.orient, JSON.stringify(doc.gridOffset), doc.gridAnchor, doc.seed, sc.f].join('|');
    let elev = '', wet = '', forest = '', tilled = '';
    for (const k in doc.hexes) {
      const h = doc.hexes[k];
      if (h.e) elev += k + ':' + h.e + ';';
      if (h.t === 'forest') forest += k + ';';
      if (h.t === 'field') tilled += k + ';';
      if (h.t === 'water' || h.t === 'marsh') wet += k + ':' + h.t + ';';
    }
    return { relief: geo + '#' + elev, stand: geo + '#' + forest, fields: geo + '#' + tilled, water: geo + '#' + wet + '#' + JSON.stringify(doc.rivers) + JSON.stringify(doc.bigRivers || []) + doc.style.riverWidth + '#' + (doc.sea ? doc.sea.key : '') };
  }

  /* ---------- engraved plates and washes kept between renders ----------
     I.engrave reads the scene (every document field but the labels, markers, areas and campaign network, which are
     drawn after it), five Imperial style keys and the shared style keys the scene builders read (road and river
     widths, building scale, ...). The key keeps the whole document minus those overlays and minus the style keys
     that only the lettering, grid, overlays, paper or press read, so it errs towards re-engraving. One entry each;
     an evicted entry's canvases are freed. opt.once renders (exports) neither read nor fill these caches. */
  const ENGRAVE_STYLE = new Set(['impRelief', 'impWoods', 'impWoodStyle', 'impWater', 'impPreset']);
  const TERRAIN_ENGRAVE_STYLE = ['impRelief', 'impWoods', 'impWoodStyle', 'impWater', 'riverWidth'];
  const OVERLAY_STYLE = /^(imp|label|title|subFont|grid|marker|net[A-Z]|area[A-Z])/;
  const OVERLAY_DOC = new Set(['labels', 'markers', 'areas', 'network']);
  const WASH_STYLE = ['impWash', 'impNeatline', 'impAccent', 'impFieldTint', 'impRoadPlate', 'impRoadTint', 'impRoofTint', 'impShoreTint', 'impWaterPlate', 'impWaterTint', 'impWoodPlate', 'impWoodTint'];
  function plateKey(doc, Wo, Ho, r, preset) {
    try {
      const d = {}, st = {};
      for (const k in doc) if (!OVERLAY_DOC.has(k) && k !== 'style' && k !== 'sea' && k[0] !== '_') d[k] = doc[k];
      for (const k in doc.style) if (ENGRAVE_STYLE.has(k) || !OVERLAY_STYLE.test(k)) st[k] = doc.style[k];
      d.style = st;
      d.sea = doc.sea ? doc.sea.key || doc.sea : null;
      return JSON.stringify([Wo, Ho, r, preset, d]);
    } catch (e) { return null; }
  }
  function terrainPlateKey(doc, Wo, Ho, r, preset) {
    try {
      const hexes = {};
      for (const k in doc.hexes) {
        const h = doc.hexes[k];
        if (!h) continue;
        const e = h.e | 0;
        const t = h.t === 'forest' || h.t === 'field' || h.t === 'water' || h.t === 'marsh' ? h.t : null;
        if (e || t) hexes[k] = [e, t];
      }
      return JSON.stringify([
        Wo, Ho, r, preset,
        doc.width, doc.height, doc.hexSize, doc.orient, doc.gridOffset, doc.gridAnchor, doc.seed, doc.texShift || 0,
        hexes,
        doc.rivers || [], doc.bigRivers || [],
        doc.sea ? doc.sea.key || doc.sea : null,
        doc.parcels || [],
        TERRAIN_ENGRAVE_STYLE.map((n) => doc.style[n]),
      ]);
    } catch (e) { return null; }
  }
  const freeCanvas = (c) => { if (c) c.width = c.height = 0; };
  const cloneCanvas = (src) => {
    const c = makeCanvas(src.width, src.height), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, 0, 0);
    return c;
  };
  let plateMemo = null; // { key, tKey, plates: [canvas per target], info }
  let terrainMemo = null; // { key, plates: [canvas per target], baseInfo }
  let washMemo = null; // { key, mulC, mixC }
  function storePlates(key, tKey, plates, info) {
    if (plateMemo) {
      for (const c of plateMemo.plates) freeCanvas(c);
      if (plateMemo.info && plateMemo.info.waterMask) freeCanvas(plateMemo.info.waterMask);
    }
    plateMemo = { key, tKey, plates, info };
  }
  function storeTerrainPlates(key, plates, baseInfo) {
    if (terrainMemo) {
      for (const c of terrainMemo.plates) freeCanvas(c);
      if (terrainMemo.baseInfo && terrainMemo.baseInfo.waterMask) freeCanvas(terrainMemo.baseInfo.waterMask);
    }
    terrainMemo = { key, plates, baseInfo };
  }
  function clearTerrainPlates() {
    if (!terrainMemo) return;
    for (const c of terrainMemo.plates) freeCanvas(c);
    if (terrainMemo.baseInfo && terrainMemo.baseInfo.waterMask) freeCanvas(terrainMemo.baseInfo.waterMask);
    terrainMemo = null;
  }
  function storeWashes(key, mulC, mixC) {
    if (washMemo) { freeCanvas(washMemo.mulC); freeCanvas(washMemo.mixC); }
    washMemo = { key, mulC, mixC };
  }

  /* ---------- the look ---------- */
  function renderImperial(doc, k, opt = {}) {
    const t0 = performance.now(), st = doc.style, stages = [], tick = (n) => { const now = performance.now(); stages.push([n, Math.round(now - (tick.t || t0))]); tick.t = now; };
    const Wo = Math.max(1, Math.round(doc.width * k)), Ho = Math.max(1, Math.round(doc.height * k));
    const sc = I.scene(doc), r = k / sc.f, preset = ['bw', 'tinted', 'chromo'].includes(st.impPreset) ? st.impPreset : 'bw';
    tick('scene');
    const keys = fieldKeys(doc, sc);
    const RF = opt.once ? I.reliefField(sc) : cached('relief', keys.relief, () => I.reliefField(sc));
    const fields = opt.once ? null : cached('water', keys.water, () => { const wf = I.waterFields(sc); return { wf, mf: I.marshFields(sc, wf) }; });
    const wf = fields ? fields.wf : I.waterFields(sc), mf = fields ? fields.mf : I.marshFields(sc, wf);
    // the woodland stand field: forest hexes and geometry only (not the woodland style, which is drawn from it)
    const SF = MM._imperialWoods && MM._imperialWoods.standField, standOf = () => (SF ? SF(sc, sc.cells.filter((c) => c.t === 'forest')) : undefined);
    const standField = opt.once ? standOf() : cached('stand', keys.stand, standOf);
    // the field-hex footprint (Pass 03a): field hexes and geometry only; clearances are applied when drawing
    const fieldFoot = opt.once ? I.fieldFootprint(sc) : cached('fieldHexes', keys.fields, () => I.fieldFootprint(sc));
    tick('fields');
    const kinds = preset === 'chromo' ? ['black', 'sienna', 'blue', 'woods'] : preset === 'tinted' ? ['mono', 'woods'] : ['mono'];
    const blank = () => kinds.map((kind) => {
      const c = makeCanvas(Wo, Ho), x = c.getContext('2d', { willReadFrequently: true });
      x.fillStyle = PAPER; x.fillRect(0, 0, Wo, Ho);
      x.setTransform(r, 0, 0, r, 0, 0);
      return { ctx: x, kind };
    });
    const engraveOpts = { RF, wf, mf, standField, fieldFoot, relief: st.impRelief ?? 1, woods: st.impWoods ?? 1, woodStyle: st.impWoodStyle || 'legacy', water: st.impWater ?? 1, tinted: preset === 'tinted' };
    const pKey = opt.once ? null : plateKey(doc, Wo, Ho, r, preset);
    const tKey = opt.once ? null : terrainPlateKey(doc, Wo, Ho, r, preset);
    let targets, info, mode = 'imperial', stale = false;
    const copyFrom = (plates) => {
      targets = blank();
      targets.forEach((t, i) => { t.ctx.save(); t.ctx.setTransform(1, 0, 0, 1, 0, 0); t.ctx.drawImage(plates[i], 0, 0); t.ctx.restore(); });
    };
    if (pKey === null) {
      // an export (or an uncacheable document): engrave straight onto the plates, as before
      targets = blank();
      info = I.engrave(I.plateCtx(targets, 'relief'), sc, engraveOpts);
    } else if (plateMemo && plateMemo.key === pKey) {
      copyFrom(plateMemo.plates);
      info = plateMemo.info;
    } else if (opt.fast && tKey !== null && ((terrainMemo && terrainMemo.key === tKey) || (plateMemo && plateMemo.tKey === tKey))) {
      // fast path: terrain/water/parcels unchanged (only roads, works, forts, towns, houses, or their style keys changed)
      if (!terrainMemo || terrainMemo.key !== tKey) {
        const base = blank();
        const baseInfo = I.engraveTerrain(I.plateCtx(base, 'relief'), sc, engraveOpts);
        storeTerrainPlates(tKey, base.map((t) => t.ctx.canvas), baseInfo);
      }
      copyFrom(terrainMemo.plates);
      const vecInfo = I.engraveVectors(I.plateCtx(targets, 'relief'), sc, Object.assign({}, engraveOpts, { wd: terrainMemo.baseInfo.wd }));
      info = Object.assign({}, terrainMemo.baseInfo, vecInfo);
      mode = 'fast';
      stale = true;
    } else {
      // engrave onto the cache's own plates, so a fresh and a cached render start from the same pixels and state
      const base = blank();
      const baseInfo = I.engrave(I.plateCtx(base, 'relief'), sc, engraveOpts);
      storePlates(pKey, tKey, base.map((t) => t.ctx.canvas), baseInfo);
      if (terrainMemo && terrainMemo.key !== tKey) clearTerrainPlates();
      copyFrom(plateMemo.plates);
      info = plateMemo.info;
    }
    const g = I.plateCtx(targets, 'relief');
    tick('engrave');
    // the map-unit overlays (Pass 06): the lettering and spot heights are placed first, so the engraved hex grid
    // can leave clean gaps under them; then the grid, markers, area borders, campaign network and the lettering
    g.layer('type');
    g.setTransform(k, 0, 0, k, 0, 0);
    const font = MM.LOOKS.imperial.labelFont(st), sdoc = Object.assign({}, doc, { style: Object.assign({}, st, { labelFont: font, titleFont: font }) });
    const items = labelItems(g, doc, st, sc.dense0, st.impLettering || 'hybrid', sc, info);
    let spots = [];
    // the printed ink share under a plate-px box (spot heights look for open summits; names for a fuller halo).
    // Each non-woods plate is read once per phase (snap = null starts a new one) and sampled from that copy:
    // the spot heights see the bare engraving, the names see it with the grid, markers, areas and network
    let snap = null;
    const plateDensity = (x0, y0, w, h) => {
      if (!snap) snap = targets.filter((t) => t.kind !== 'woods').map((t) => t.ctx.getImageData(0, 0, Wo, Ho).data);
      let s = 0, n = 0;
      for (const d of snap) {
        const X = Math.max(0, Math.floor(x0 * r)), Y = Math.max(0, Math.floor(y0 * r)), w2 = Math.max(1, Math.min(Wo - X, Math.ceil(w * r))), h2 = Math.max(1, Math.min(Ho - Y, Math.ceil(h * r)));
        if (X >= Wo || Y >= Ho) return 1;
        let ts = 0;
        for (let yy = Y; yy < Y + h2; yy++) for (let i = (yy * Wo + X) * 4, e = i + w2 * 4; i < e; i += 4) ts += clamp((PAPER_LUM - (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])) / DEN, 0, 1);
        s += ts; n = w2 * h2;
      }
      return n ? s / n : 1;
    };
    if (st.impSpots && st.impSpots !== 'off' && !sc.hidden) spots = chooseSpots(doc, sc, st.impSpots, st.impLettering || 'hybrid', plateDensity);
    // grid gaps: every name's box, and each spot height's figure and mark (plate px back to map units)
    const gaps = items.map((L) => L.box);
    for (const s of spots) {
      const f = sc.f, x = (s.x + s.dx + s.tw / 2) / f, y = (s.y + s.dy + s.px * 0.45) / f;
      gaps.push({ x, y, c: 1, s: 0, hw: (s.tw / 2 + 1.6) / f, hh: (s.px * 0.55 + 1) / f });
      gaps.push({ x: s.x / f, y: s.y / f, c: 1, s: 0, hw: 3 / f, hh: 3 / f });
    }
    engravedGrid(g, sdoc, gaps);
    R.drawMarkers(g, sdoc);
    engravedAreas(g, sdoc, sc.dense0, st.impType || '#1f1d19');
    R.drawNetwork(g, sdoc, sc.dense0, { fill: '#25231e', edge: '#25231e', ink: st.impType || '#1f1d19', badge: PAPER, halo: PAPER, haloAlpha: 0.92, text: null });
    snap = null;
    drawLetters(g, items, st, (x, y, w, h) => plateDensity(x * sc.f, y * sc.f, w * sc.f, h * sc.f));
    g.setTransform(r, 0, 0, r, 0, 0);
    if (spots.length) drawSpots(g, spots, st);
    if (st.impNeatline) neatline(g, sc.W, sc.H);
    snap = null;
    tick('lettering');
    // the press
    const out = makeCanvas(Wo, Ho);
    const P = paper(Wo, Ho, r, { tooth: st.impTooth ?? 1, patina: st.impPatina ?? 1, seed: (doc.seed | 0) + 1815, stock: st.impPaper || '#f2ebdc' });
    tick('paper');
    const read = (t) => t.ctx.getImageData(0, 0, Wo, Ho).data;
    let plates, mulC = null, mixC = null, ownMul = true, ownMix = true;
    if (preset === 'bw') plates = [{ data: read(targets[0]), ink: hex(st.impInk), thin: hex(st.impInkThin) }];
    else {
      const k2 = preset === 'tinted' ? st.impWash ?? 1 : 1;
      // the washes follow the engraving (the woods plate takes no lettering) and their own colour keys
      const wKey = pKey === null || stale ? null : pKey + '#' + JSON.stringify(WASH_STYLE.map((n) => st[n]));
      if (wKey !== null && washMemo && washMemo.key === wKey) ({ mulC, mixC } = washMemo);
      else {
        const woodsT = targets.find((t) => t.kind === 'woods');
        const woodsInk = trackOnGrid(read(woodsT), Wo, Ho, r, wf.G);
        ({ mulC, mixC } = washes(sc, info, st, preset, woodsInk, Wo, Ho, r, k2));
        if (wKey !== null) storeWashes(wKey, mulC, mixC);
      }
      if (wKey !== null) { ownMul = ownMix = false; }
      if (MM.Kinds.of(doc) === 'area') {
        // the ribbons go on a copy, so the cached wash stays clean
        if (!ownMul) { mulC = cloneCanvas(mulC); ownMul = true; }
        const x = mulC.getContext('2d'); x.setTransform(k, 0, 0, k, 0, 0);
        areaRibbons(x, doc, preset === 'tinted' ? st.impRoofTint : st.impRoadPlate, 0.22, sc.dense0);
      }
      if (preset === 'tinted') plates = [{ data: read(targets[0]), ink: hex(st.impInk), thin: hex(st.impInkThin) }];
      else {
        const by = (kind) => targets.find((t) => t.kind === kind);
        const kp = st.impPlates ?? 1;
        plates = [
          { data: read(by('sienna')), ink: hex(st.impSienna), thin: hex(mixHex(st.impSienna, '#f2ebdc', 0.25)), k: kp },
          { data: read(by('blue')), ink: hex(st.impBlue), thin: hex(mixHex(st.impBlue, '#f2ebdc', 0.2)), k: kp },
          { data: read(by('black')), ink: hex(st.impInk), thin: hex(st.impInkThin) },
        ];
      }
    }
    tick('read');
    press(out, P, plates, mulC, mixC, { bite: st.impBite ?? 1 }, r);
    for (const t of targets) t.ctx.canvas.width = t.ctx.canvas.height = 0;
    if (mulC && ownMul) freeCanvas(mulC);
    if (mixC && ownMix) freeCanvas(mixC);
    if (opt.once && info.waterMask) freeCanvas(info.waterMask);
    tick('press');
    const engraveMs = (stages.find((s) => s[0] === 'engrave') || [0, 0])[1];
    out.stats = { mode, stale, terrain: engraveMs, total: performance.now() - t0, stages };
    return out;
  }

  /* Presets: the printing method; every colour stays editable underneath. */
  const PRESET_LIST = [['bw', 'Copperplate', 'Charcoal-sepia ink on rag paper, no colour (Dufour, Waterloo)'], ['tinted', 'Hand-Tinted', 'Watercolour washes under the engraving (Wild, Zürich)'], ['chromo', 'Chromolithograph', 'Black, sienna and blue plates over flat tints (Siegfried, Austrian 3rd Survey)']];
  MM.imperialPresets = PRESET_LIST;

  function imperialSwatches(st) {
    const paperC = st.impPaper || '#f2ebdc', inkC = st.impInk || '#25231e';
    const a = MM.hexToRgb(paperC), b = MM.hexToRgb(st.impPreset === 'chromo' ? st.impSienna : inkC);
    const mix = (t) => '#' + [0, 1, 2].map((i) => Math.round((a[i] + (b[i] - a[i]) * t) * 255).toString(16).padStart(2, '0')).join('');
    const tinted = st.impPreset === 'tinted', chromo = st.impPreset === 'chromo';
    return {
      levels: [0, 0.12, 0.24, 0.36, 0.48, 0.6].map(mix),
      terrain: { clear: paperC, forest: tinted ? st.impWoodTint : chromo ? st.impWoodPlate : mix(0.35), field: tinted ? st.impFieldTint : mix(0.12), water: tinted ? st.impWaterTint : chromo ? st.impWaterPlate : mix(0.08), marsh: tinted ? '#bcd0c6' : mix(0.2) },
      parcels: [mix(0.08), mix(0.14), mix(0.2), mix(0.28)],
    };
  }

  /* A style saved before the woodland choice existed (it has the Imperial keys but no impWoodStyle) keeps the tree
     symbols it was drawn with; an unknown style name (from a newer version) opens as the default. Raw saved style. */
  MM.migrateImperialStyle = function (st) {
    if (!st || typeof st !== 'object') return st;
    if (!('impWoodStyle' in st)) { if ('impWoods' in st) st.impWoodStyle = 'legacy'; }
    else if (!['F', 'D', 'E', 'legacy'].includes(st.impWoodStyle)) st.impWoodStyle = 'F';
    return st;
  };

  MM.defineLook('imperial', {
    label: 'Imperial Survey', tip: '19th-century engraved survey: Dufour hachures, copperplate woods and water-lining on rag paper',
    render: renderImperial, drawsAreas: true, drawsNetwork: true, prefix: 'imp', swatches: imperialSwatches,
    labelFont: (st) => (st.impLettering === 'baskerville' ? 'Libre Baskerville' : 'Cormorant Garamond'),
    // lettering is impLettering and impType; works and forts are engraved in the plate's own inks and weights
    ignores: ['labelFont', 'labelColor', 'worksColor', 'worksEarth', 'fortGround', 'worksWidth', 'worksDetail'],
    defaults: {
      impPreset: 'bw', impLettering: 'hybrid', impSpots: 'off', impNeatline: false,
      // woodland style (js/imperial-woods.js): new maps use F; maps saved before the choice keep 'legacy' (MM.migrateImperialStyle)
      impWoodStyle: 'F',
      impRelief: 1, impWoods: 1, impWater: 1, impTooth: 1, impPatina: 1, impBite: 1, impWash: 1, impPlates: 1, impAccent: 1,
      impPaper: '#f2ebdc', impInk: '#25231e', impInkThin: '#4a4032', impType: '#1f1d19',
      impWaterTint: '#bcd5de', impShoreTint: '#89b5c7', impWoodTint: '#bccba8', impFieldTint: '#e6dab6', impRoofTint: '#b03446', impRoadTint: '#dac59c',
      impSienna: '#8a5029', impBlue: '#265c88', impWoodPlate: '#b7c89f', impWaterPlate: '#cce1ec', impRoadPlate: '#c9523b',
    },
  });
})();
