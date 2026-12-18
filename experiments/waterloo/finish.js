// Pass 05 · Paper patina, intaglio ink-on-paper finish & period typography (Imperial Survey).
// Same print scale as Pass 01B–04B (680 × 390, S = 39). The base plate is features(…, 2) — Pass 04B
// hand-engraved, unchanged. Lettering is engraved onto that monochrome plate first, then the whole plate
// is read back as an ink-density mask and pressed into a procedural cotton rag paper, so type and
// linework take the same tooth and bite. Deterministic: same scene + settings give the same pixels.
(function () {
  const FE = (typeof window !== 'undefined' && window.features) || require('./features.js');
  const HY = (typeof window !== 'undefined' && window.hydrography) || require('./water.js');
  const I = HY._internals;
  const { W, H, S, clamp, boxSmooth, makeCanvas } = I;

  const PAPER = '#fcfae9';               // the digital plate ground features() draws on
  const PAPER_LUM = 0.299 * 252 + 0.587 * 250 + 0.114 * 233;
  const STOCK = [242, 235, 220];          // #f2ebdc warm archival ivory
  const INK = [37, 35, 30];               // #25231e charcoal-sepia copperplate ink
  const INK_THIN = [74, 64, 50];          // hairlines print a touch warmer than solid stems
  const TYPE = '#1f1d19';                 // lettering on the plate (reads as full ink density)

  const SERIF_A = "'Cormorant Garamond', 'Didot', 'Baskerville', Georgia, serif";
  const SERIF_B = "'Libre Baskerville', 'Crimson Pro', 'Baskerville', Georgia, serif";
  const ITAL_B = "'Crimson Pro', 'Libre Baskerville', 'Baskerville', Georgia, serif";

  /* ---------- lettering hierarchy, two pairings ---------- */
  // size in px at print scale; track = extra advance per glyph in px; halo = stroke width behind glyphs
  const PAIRINGS = {
    A: {
      name: 'A · Cormorant Garamond',
      title: { font: '700 19px ' + SERIF_A, track: 6.2, halo: 2.6 },
      town: { font: '700 16px ' + SERIF_A, track: 0.25, halo: 2.4 },
      village: { font: 'italic 500 14.5px ' + SERIF_A, track: 0.1, halo: 2.2 },
      region: { font: 'italic 600 11px ' + SERIF_A, track: 4.6, halo: 2.2 },
      river: { font: 'italic 500 14.5px ' + SERIF_A, track: 0.7, halo: 2.2 },
      works: { font: 'italic 500 12.5px ' + SERIF_A, track: 0.5, halo: 2.0 },
      spot: { font: 'italic 500 11px ' + SERIF_A, track: 0.2, halo: 1.9 }
    },
    B: {
      name: 'B · Libre Baskerville + Crimson Pro',
      title: { font: '700 14px ' + SERIF_B, track: 5.4, halo: 2.6 },
      town: { font: '700 12px ' + SERIF_B, track: 0.1, halo: 2.4 },
      village: { font: 'italic 400 13.5px ' + ITAL_B, track: 0.1, halo: 2.2 },
      region: { font: 'italic 500 10.5px ' + ITAL_B, track: 4.2, halo: 2.2 },
      river: { font: 'italic 400 13.5px ' + ITAL_B, track: 0.6, halo: 2.2 },
      works: { font: 'italic 400 12px ' + ITAL_B, track: 0.4, halo: 2.0 },
      spot: { font: 'italic 400 10.5px ' + ITAL_B, track: 0.2, halo: 1.9 }
    }
  };
  // faces the page must have loaded before the first draw
  const FONT_FACES = [
    '700 16px "Cormorant Garamond"', 'italic 500 14px "Cormorant Garamond"', 'italic 600 11px "Cormorant Garamond"',
    '700 12px "Libre Baskerville"', '400 12px "Libre Baskerville"', 'italic 400 13px "Crimson Pro"', 'italic 500 11px "Crimson Pro"'
  ];

  /* ---------- curated labels for the four Pass 04B scenes ----------
     k: title | town | village | region | river | works
     straight: x, y = anchor; align left|center|right; y is the visual centre line of the label.
     curved:   river = index into doc.rivers (or works = index into doc.works); at = fraction of length;
               side = +1 above / left of travel, -1 below; gap = clearance from the line in px. */
  const LABELS = [
    [ // 01 · Crossroads village & parcels
      { k: 'town', text: 'Mont-St-Jean', x: 343, y: 215, align: 'left', rot: -0.13 },
      { k: 'region', text: 'BOIS DE MONT', x: 584, y: 122, align: 'center' },
      { k: 'region', text: 'HAUTEURS', x: 118, y: 62, align: 'center' },
      { k: 'village', text: 'Ferme du Bois', x: 206, y: 74, align: 'center' },
      { k: 'village', text: 'la Haie', x: 640, y: 336, align: 'center' },
      { k: 'village', text: 'le Mesnil', x: 440, y: 356, align: 'left' },
      { k: 'village', text: 'Moulin', x: 310, y: 300, align: 'left' }
    ],
    [ // 02 · River crossings & fortified town
      { k: 'title', text: 'VIEUXBOURG', x: 270, y: 162, align: 'center' },
      { k: 'region', text: 'LES HAUTEURS', x: 210, y: 92, align: 'center' },
      { k: 'village', text: 'Gué', x: 190, y: 294, align: 'left' },
      { k: 'region', text: 'BOIS', x: 52, y: 257, align: 'center' },
      { k: 'river', text: 'Rivière de Gué', river: 0, at: 0.43, side: 1, gap: 6 },
      { k: 'river', text: 'Canal de Vieuxbourg', river: 1, at: 0.43, side: 1, gap: 5 },
      { k: 'village', text: 'Pont du Nord', x: 592, y: 262, align: 'right' }
    ],
    [ // 03 · Vauban fort & fieldworks
      { k: 'title', text: 'CITADELLE', x: 248, y: 24, align: 'center' },
      { k: 'town', text: 'Fort St-Pierre', x: 562, y: 32, align: 'center' },
      { k: 'region', text: 'BOIS', x: 42, y: 128, align: 'center' },
      { k: 'region', text: 'BOIS', x: 642, y: 216, align: 'center' },
      { k: 'works', text: 'Contrevallation', works: 0, at: 0.75, side: -1, gap: 3 },
      { k: 'village', text: 'Redoute', x: 520, y: 236, align: 'left' }
    ],
    [ // 04 · Combined Rivoli scene
      { k: 'title', text: 'RIVOLI', x: 160, y: 140, align: 'center' },
      { k: 'town', text: 'Garda', x: 252, y: 101, align: 'left' },
      { k: 'town', text: 'Gazzoli', x: 528, y: 62, align: 'left' },
      { k: 'town', text: 'Affi', x: 70, y: 214, align: 'left' },
      { k: 'village', text: 'Incanale', x: 592, y: 364, align: 'right' },
      { k: 'river', text: 'Adige Fl.', river: 0, at: 0.645, side: -1, gap: 5 },
      { k: 'region', text: 'MONTE MAGNONE', x: 584, y: 300, align: 'center' },
      { k: 'region', text: 'PIANO', x: 312, y: 255, align: 'center' }
    ]
  ];

  /* ---------- deterministic noise ---------- */
  function hash(x, y, s) {
    let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function vnoise(x, y, s) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi, s), b = hash(xi + 1, yi, s), c = hash(xi, yi + 1, s), d = hash(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y, s, oct) {
    let t = 0, amp = 0.5, n = 0;
    for (let o = 0; o < oct; o++) { t += amp * vnoise(x, y, s + o * 31); n += amp; x *= 2.03; y *= 2.03; amp *= 0.5; }
    return t / n;
  }

  /* ---------- cotton rag paper ---------- */
  // returns { rgb: Float32Array(w*h*3), tooth: Float32Array(w*h) in ~[-1, 1] }
  const paperCache = new Map();
  function paper(w, h, opts = {}) {
    const tooth = opts.tooth ?? 1, patina = opts.patina ?? 1, seed = opts.seed ?? 1815;
    const key = [w, h, tooth, patina, seed].join('|');
    if (paperCache.has(key)) return paperCache.get(key);
    const N = w * h, T = new Float32Array(N), rgb = new Float32Array(N * 3);
    // tooth: soft white noise (pulp), elongated fibre grain along x, faint laid chain
    const white = new Float32Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) white[y * w + x] = hash(x, y, seed + 7) - 0.5;
    const soft = new Float32Array(N);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const k = dx === 0 && dy === 0 ? 2 : 1;
        s += white[yy * w + xx] * k; c += k;
      }
      soft[y * w + x] = s / c;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const grain = vnoise(x / 6.5, y / 1.25, seed + 11) - 0.5;
      const pulp = vnoise(x / 2.6, y / 2.6, seed + 13) - 0.5;
      const laid = Math.sin((y + 1.4 * vnoise(x / 40, y / 40, seed + 17)) * 2 * Math.PI / 4.6) * 0.12;
      T[i] = clamp((soft[i] * 2.1 + grain * 0.95 + pulp * 0.6 + laid) * 1.35, -1.4, 1.4);
    }
    // tonal clouding, warm/cool drift and edge patina
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const cloud = (fbm(x / 150, y / 150, seed + 23, 4) - 0.5) * 2;      // ~±1
      const warm = (fbm(x / 230 + 9, y / 230, seed + 29, 3) - 0.5) * 2;
      const d = Math.min(x, y, w - 1 - x, h - 1 - y);
      const edge = Math.exp(-d / 30) * 0.75 + Math.exp(-d / 110) * 0.25;
      const vx = x / w - 0.5, vy = y / h - 0.5, vig = (vx * vx + vy * vy) * 1.6;
      const cl = cloud * 5.2 * (0.55 + 0.45 * patina);
      const tl = T[i] * 5.4 * tooth;
      const pe = (edge * 9 + vig * 4) * patina;
      rgb[i * 3] = STOCK[0] + cl + tl + warm * 1.6 * patina - pe * 0.55;
      rgb[i * 3 + 1] = STOCK[1] + cl + tl - pe * 0.8;
      rgb[i * 3 + 2] = STOCK[2] + cl * 1.1 + tl - warm * 2.6 * patina - pe * 1.35;
    }
    // sparse cotton/linen fibres and rare specks, drawn as vector strokes then folded in
    const fc = makeCanvas(w, h), g = fc.getContext('2d', { willReadFrequently: true });
    const rnd = (MM && MM.rng) ? MM.rng(seed + 41) : ((s) => () => (s = (s * 16807) % 2147483647) / 2147483647)(seed + 41);
    g.lineCap = 'round';
    const nF = Math.round((w * h) / 5200 * (0.4 + 0.6 * tooth));
    for (let f = 0; f < nF; f++) {
      let x = rnd() * w, y = rnd() * h, a = rnd() * Math.PI * 2;
      const len = 5 + rnd() * 11, bend = (rnd() - 0.5) * 0.5, light = rnd() < 0.45;
      g.strokeStyle = light ? 'rgba(255,253,246,' + (0.18 + rnd() * 0.16).toFixed(3) + ')'
        : 'rgba(128,104,72,' + (0.06 + rnd() * 0.06).toFixed(3) + ')';
      g.lineWidth = 0.45 + rnd() * 0.4;
      g.beginPath(); g.moveTo(x, y);
      for (let s = 0; s < len; s += 1.5) { a += bend * 0.3 + (rnd() - 0.5) * 0.18; x += Math.cos(a) * 1.5; y += Math.sin(a) * 1.5; g.lineTo(x, y); }
      g.stroke();
    }
    const nS = Math.round((w * h) / 60000 * (0.5 + 0.5 * patina));
    for (let k = 0; k < nS; k++) {
      g.fillStyle = 'rgba(96,74,48,' + (0.16 + rnd() * 0.14).toFixed(3) + ')';
      g.beginPath(); g.arc(rnd() * w, rnd() * h, 0.35 + rnd() * 0.5, 0, 7); g.fill();
    }
    const fd = g.getImageData(0, 0, w, h).data;
    for (let i = 0; i < N; i++) {
      const a = fd[i * 4 + 3] / 255;
      if (!a) continue;
      for (let c = 0; c < 3; c++) rgb[i * 3 + c] = rgb[i * 3 + c] * (1 - a) + fd[i * 4 + c] * a;
    }
    const out = { rgb, tooth: T, w, h };
    paperCache.set(key, out);
    if (paperCache.size > 12) paperCache.delete(paperCache.keys().next().value);
    return out;
  }

  /* ---------- intaglio compositing ---------- */
  // dst gets the inked rag paper; src is a monochrome plate drawn on #fcfae9
  function intaglio(dst, src, opts = {}) {
    const w = src.width, h = src.height, bite = opts.bite ?? 1;
    const P = paper(w, h, opts);
    const sd = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const N = w * h, A = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const lum = 0.299 * sd[i * 4] + 0.587 * sd[i * 4 + 1] + 0.114 * sd[i * 4 + 2];
      A[i] = clamp((PAPER_LUM - lum) / (PAPER_LUM - 35), 0, 1);
    }
    // ink spread: a 2-pass box blur of the density, for the warm absorption fringe round dense ink
    const B = new Float32Array(N), B2 = new Float32Array(N);
    for (let y = 0; y < h; y++) {
      let s = 0;
      for (let x = -2; x < w; x++) {
        if (x + 2 < w) s += A[y * w + x + 2];
        if (x - 3 >= 0) s -= A[y * w + x - 3];
        if (x >= 0) B[y * w + x] = s / 5;
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let y = -2; y < h; y++) {
        if (y + 2 < h) s += B[(y + 2) * w + x];
        if (y - 3 >= 0) s -= B[(y - 3) * w + x];
        if (y >= 0) B2[y * w + x] = s / 5;
      }
    }
    dst.width = w; dst.height = h;
    const g = dst.getContext('2d', { willReadFrequently: true }), img = g.createImageData(w, h), o = img.data;
    const rgb = P.rgb, T = P.tooth;
    for (let i = 0; i < N; i++) {
      let a = A[i];
      const t = T[i];
      // ink sits into the tooth: raised fibres take slightly less, valleys slightly more
      a = a > 0 ? clamp(Math.pow(a, 0.9) * (1 - bite * 0.15 * t), 0, 1) : 0;
      // absorption fringe: a faint warm plate-tone where ink has wicked into neighbouring fibres
      const spread = Math.max(0, B2[i] - A[i]) * bite;
      const pr = rgb[i * 3] - spread * 26, pg = rgb[i * 3 + 1] - spread * 30, pb = rgb[i * 3 + 2] - spread * 38;
      const m = a * a; // dense ink goes charcoal, thin hairlines stay warm sepia-grey
      const ir = INK_THIN[0] + (INK[0] - INK_THIN[0]) * m, ig = INK_THIN[1] + (INK[1] - INK_THIN[1]) * m, ib = INK_THIN[2] + (INK[2] - INK_THIN[2]) * m;
      o[i * 4] = clamp(pr * (1 - a) + ir * a, 0, 255);
      o[i * 4 + 1] = clamp(pg * (1 - a) + ig * a, 0, 255);
      o[i * 4 + 2] = clamp(pb * (1 - a) + ib * a, 0, 255);
      o[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return dst;
  }

  /* ---------- lettering ---------- */
  function measure(g, text, spec) {
    g.font = spec.font;
    const chars = [...text], ws = chars.map((c) => g.measureText(c).width);
    const whole = g.measureText(text).width;
    // untracked labels keep the font's own kerning; tracked labels place every glyph
    const total = spec.track ? ws.reduce((a, b) => a + b, 0) + spec.track * (chars.length - 1) : whole;
    return { chars, ws, total };
  }
  function fontPx(spec) { return parseFloat(spec.font.match(/([\d.]+)px/)[1]); }

  // a straight label → glyph ops
  function straightOps(g, L, spec) {
    const m = measure(g, L.text, spec), px = fontPx(spec), rot = L.rot || 0;
    let x0 = L.align === 'center' ? -m.total / 2 : L.align === 'right' ? -m.total : 0;
    const dy = px * 0.33, c = Math.cos(rot), s = Math.sin(rot), ops = [];
    const put = (u, ch) => ops.push({ ch, x: L.x + u * c - dy * s, y: L.y + u * s + dy * c, rot });
    if (!spec.track) put(x0, L.text);
    else m.chars.forEach((ch, i) => { put(x0, ch); x0 += m.ws[i] + spec.track; });
    return ops;
  }

  function resample(pts, step) {
    const out = [pts[0]];
    let carry = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let d = step - carry;
      while (d <= L) { const t = d / L; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); d += step; }
      carry = L - (d - step);
    }
    return out;
  }
  function at(pts, cum, s) {
    s = clamp(s, 0, cum[cum.length - 1]);
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
    const t = (s - cum[lo]) / ((cum[hi] - cum[lo]) || 1), a = pts[lo], b = pts[hi];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  function cumOf(pts) {
    const c = [0];
    for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return c;
  }
  // a label laid along a real polyline: offset curve, arc-length glyph placement, smoothed tangents
  function curvedOps(g, L, spec, line, halfWidth) {
    const m = measure(g, L.text, spec), px = fontPx(spec);
    let pts = resample(line, 1.5);
    let cum = cumOf(pts), len = cum[cum.length - 1];
    let s0 = len * L.at;
    // keep the lettering upright: read left to right at the label's centre
    const pa = at(pts, cum, s0 - 25), pb = at(pts, cum, s0 + 25);
    if (pb[0] < pa[0]) { pts = pts.slice().reverse(); cum = cumOf(pts); s0 = len - s0; }
    // offset curve on the requested side, clear of the banks by `gap`, then smoothed
    const off = (halfWidth + L.gap + px * 0.36) * (L.side || 1);
    const offPts = pts.map((p, i) => {
      const a = pts[Math.max(0, i - 6)], b = pts[Math.min(pts.length - 1, i + 6)];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
      return [p[0] + (dy / l) * off, p[1] - (dx / l) * off];
    });
    const sm = boxSmooth(boxSmooth(offPts, 10), 10), sc = cumOf(sm);
    const sMid = sc[sc.length - 1] * (s0 / (cum[cum.length - 1] || 1));
    let s = sMid - m.total / 2;
    const ops = [], win = Math.max(7, px * 0.75), dy = px * 0.33;
    m.chars.forEach((ch, i) => {
      const w = m.ws[i], c = s + w / 2;
      const p = at(sm, sc, c), q0 = at(sm, sc, c - win), q1 = at(sm, sc, c + win);
      const rot = Math.atan2(q1[1] - q0[1], q1[0] - q0[0]);
      // place the glyph's own centre on the curve, its baseline below the curve centre line
      ops.push({ ch, x: p[0] - (w / 2) * Math.cos(rot) - dy * Math.sin(rot), y: p[1] - (w / 2) * Math.sin(rot) + dy * Math.cos(rot), rot });
      s += w + spec.track;
    });
    return ops;
  }

  const sceneCache = new Map();
  function sceneData(index) {
    if (!sceneCache.has(index)) {
      const { doc, seed } = FE._buildScene(index);
      const rivers = doc.rivers.filter((r) => !r.canal), canals = doc.rivers.filter((r) => r.canal);
      // exactly the hand-engraved river lines water.js builds (same seeds, same width modulation)
      const denseRivers = rivers.map((rv, idx) => I.densifyRiver(rv, true, seed + idx * 97));
      const denseCanals = canals.map((rv) => I.densifyRiver(rv, false));
      const riverLines = doc.rivers.map((rv) => {
        const k = rivers.indexOf(rv);
        return k >= 0 ? denseRivers[k] : denseCanals[canals.indexOf(rv)];
      });
      const dense = MM.densePaths(doc);
      sceneCache.set(index, { doc, seed, riverLines, works: dense.works });
    }
    return sceneCache.get(index);
  }

  function labelOps(g, index, pairing) {
    const P = PAIRINGS[pairing] || PAIRINGS.A, sd = sceneData(index), out = [];
    for (const L of LABELS[index] || []) {
      const spec = P[L.k];
      let ops;
      if (L.river !== undefined) {
        const rv = sd.riverLines[L.river];
        const half = rv.widths ? Math.max(...rv.widths) / 2 : (rv.full || 3) / 2;
        ops = curvedOps(g, L, spec, rv.pts, half + (rv.full ? 3 : 0));
      } else if (L.works !== undefined) {
        ops = curvedOps(g, L, spec, sd.works[L.works].pts, 3);
      } else ops = straightOps(g, L, spec);
      out.push({ spec, ops, L });
    }
    return out;
  }

  function drawOps(g, labels) {
    g.save();
    g.textBaseline = 'alphabetic'; g.textAlign = 'left';
    g.lineJoin = 'round'; g.miterLimit = 2;
    // pass 1: every halo, so no halo ever cuts into a neighbouring glyph
    g.strokeStyle = PAPER;
    for (const { spec, ops } of labels) {
      g.font = spec.font; g.lineWidth = spec.halo;
      for (const o of ops) { g.save(); g.translate(o.x, o.y); g.rotate(o.rot); g.strokeText(o.ch, 0, 0); g.restore(); }
    }
    // pass 2: ink
    g.fillStyle = TYPE;
    for (const { spec, ops } of labels) {
      g.font = spec.font;
      for (const o of ops) { g.save(); g.translate(o.x, o.y); g.rotate(o.rot); g.fillText(o.ch, 0, 0); g.restore(); }
    }
    g.restore();
  }

  /* ---------- spot heights: clear summits, chosen from the plate itself ---------- */
  function spotHeights(g, index, pairing, mode) {
    const spec = (PAIRINGS[pairing] || PAIRINGS.A).spot, px = fontPx(spec);
    const { doc } = sceneData(index);
    const cells = MM.Hex.cover(doc, 2).map(([q, r]) => {
      const [x, y] = MM.Hex.center(q, r, doc), h = doc.hexes[MM.Hex.key(q, r)];
      return { x, y, e: h ? h.e | 0 : 0, t: h && h.t, q, r };
    });
    // never inside a fort's parade or a town's walls
    const keepOut = doc.forts.map((f) => [f.x, f.y, S * 1.4 * (f.size || 1)]).concat(doc.towns.map((t) => [t.x, t.y, S * 1.3]));
    const cand = cells.filter((c) => c.e >= 1 && c.t !== 'water' && c.x > 30 && c.x < W - 46 && c.y > 28 && c.y < H - 24 && !keepOut.some(([x, y, r]) => Math.hypot(x - c.x, y - c.y) < r) && cells.every((o) => {
      const d = Math.hypot(o.x - c.x, o.y - c.y);
      return d < 1 || d > S * 1.9 || o.e <= c.e;
    }));
    const img = g.getImageData(0, 0, W, H).data;
    const inkAt = (x0, y0, w, h) => {
      let s = 0, n = 0;
      for (let y = Math.max(0, y0 | 0); y < Math.min(H, y0 + h); y++) for (let x = Math.max(0, x0 | 0); x < Math.min(W, x0 + w); x++) {
        const i = (y * W + x) * 4, lum = 0.299 * img[i] + 0.587 * img[i + 1] + 0.114 * img[i + 2];
        s += clamp((PAPER_LUM - lum) / (PAPER_LUM - 35), 0, 1); n++;
      }
      return n ? s / n : 1;
    };
    g.font = spec.font;
    const chosen = [];
    cand.sort((a, b) => b.e - a.e || hash(a.q, a.r, 5) - hash(b.q, b.r, 5));
    for (const c of cand) {
      if (chosen.length >= 5) break;
      if (chosen.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < 120)) continue;
      const val = mode === 'levels' ? String(c.e) : String(92 + c.e * 31 + Math.floor(hash(c.q, c.r, 1797) * 9));
      const tw = g.measureText(val).width;
      // try the figure to the right, left, above and below the summit point
      const spots = [[3, -px * 0.5], [-3 - tw, -px * 0.5], [-tw / 2, -px - 4], [-tw / 2, 4]];
      let best = null;
      for (const [dx, dy] of spots) {
        const v = inkAt(c.x + dx - 2, c.y + dy - 2, tw + 4, px + 4) + inkAt(c.x - 2, c.y - 2, 4, 4) * 0.5;
        if (!best || v < best.v) best = { v, dx, dy };
      }
      if (best.v > 0.05) continue;
      chosen.push({ x: c.x, y: c.y, val, ...best, tw });
    }
    g.save();
    g.lineJoin = 'round'; g.textBaseline = 'alphabetic';
    for (const s of chosen) {
      g.font = spec.font;
      g.strokeStyle = PAPER; g.lineWidth = spec.halo;
      const bx = s.x + s.dx, by = s.y + s.dy + px * 0.78;
      g.strokeText(s.val, bx, by);
      g.fillStyle = TYPE; g.fillText(s.val, bx, by);
      g.beginPath(); g.arc(s.x, s.y, 0.8, 0, 7); g.fill();
    }
    g.restore();
    return chosen;
  }

  /* ---------- engraved double neatline ---------- */
  function neatline(g) {
    const w = g.canvas.width, h = g.canvas.height, inner = 9;
    g.save();
    g.fillStyle = PAPER;
    g.beginPath(); g.rect(0, 0, w, h); g.rect(inner, inner, w - 2 * inner, h - 2 * inner); g.fill('evenodd');
    g.strokeStyle = TYPE;
    g.lineWidth = 1.7; g.strokeRect(4.85, 4.85, w - 9.7, h - 9.7);
    g.lineWidth = 0.6; g.strokeRect(inner + 0.3, inner + 0.3, w - 2 * inner - 0.6, h - 2 * inner - 0.6);
    g.restore();
  }

  /* ---------- public entry points ---------- */
  const baseCache = new Map();
  function basePlate(index) {
    if (!baseCache.has(index)) {
      const c = makeCanvas(W, H);
      FE(c, index, 2, false);
      baseCache.set(index, c);
    }
    return baseCache.get(index);
  }

  // the lettered monochrome plate, still on the digital #fcfae9 ground
  function letteredPlate(index, o = {}) {
    const c = makeCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(basePlate(index), 0, 0);
    if (o.pairing) {
      drawOps(g, labelOps(g, index, o.pairing));
      if (o.spots) spotHeights(g, index, o.pairing, o.spotMode);
    }
    if (o.neatline) neatline(g);
    return c;
  }

  // o: { mode: 'flat' | 'paper', pairing: 'A' | 'B' | null, tooth, patina, bite, neatline, spots, spotMode }
  function finish(canvas, sceneIndex, o = {}) {
    const plate = letteredPlate(sceneIndex, o);
    canvas.width = W; canvas.height = H;
    if (o.mode === 'flat') canvas.getContext('2d').drawImage(plate, 0, 0);
    else intaglio(canvas, plate, o);
    return canvas;
  }

  finish.SCENES = FE.SCENES;
  finish.PAIRINGS = PAIRINGS;
  finish.FONT_FACES = FONT_FACES;
  finish.LABELS = LABELS;
  finish.paper = paper;
  finish.intaglio = intaglio;
  finish.basePlate = basePlate;
  finish.letteredPlate = letteredPlate;
  finish._internals = { labelOps, drawOps, spotHeights, neatline, sceneData };

  if (typeof window !== 'undefined') window.finish = finish;
  if (typeof module !== 'undefined') module.exports = finish;
})();
