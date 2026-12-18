// Pass 06 · Three printing variants (Imperial Survey).
// Same print scale as Pass 01B–05 (680 × 390, S = 39) and the same Pass 04B hand-engraved plate.
//   bw      Copperplate (B&W): Pass 05 exactly — finish() with the chosen pairing.
//   tinted  Hand-Tinted (Wildkarte Zürich): the monochrome lettered plate pressed over feathered
//           watercolour washes (multiply), with carmine roofs replacing the solid roof fill.
//   chromo  Chromolithograph (Siegfriedkarte + Austrian 3rd Survey): the plate separated into
//           black, burnt-sienna and Prussian-blue ink plates over a flat accent tint plate.
// Plate separation: features() is drawn once more with a read-only tap that names each engraved layer
// before it draws. After each layer the plate is read back as ink density; added ink goes to that layer's
// ink plate and covers what lay beneath in proportion, paper (halos, decks, road cores) knocks every plate
// back. The three ink plates therefore add up exactly to the monochrome plate, with Pass 04B's knockouts.
(function () {
  const FE = (typeof window !== 'undefined' && window.features) || require('./features.js');
  const FIN = (typeof window !== 'undefined' && window.finish) || require('./finish.js');
  const HY = (typeof window !== 'undefined' && window.hydrography) || require('./water.js');
  const I = HY._internals, FI = FE._internals, NI = FIN._internals;
  const { W, H, clamp, smoothstep, makeCanvas } = I;
  const N = W * H;

  const PAPER_RGB = [252, 250, 233];
  const PAPER_LUM = 0.299 * 252 + 0.587 * 250 + 0.114 * 233;
  const DEN = PAPER_LUM - 35;
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

  /* ---------- typography: the recommended Hybrid pairing ---------- */
  const CORM = "'Cormorant Garamond', 'Didot', 'Baskerville', Georgia, serif";
  const CRIM = "'Crimson Pro', 'Libre Baskerville', 'Baskerville', Georgia, serif";
  FIN.PAIRINGS.H = {
    name: 'Hybrid · Cormorant Garamond + Crimson Pro',
    title: { font: '700 19px ' + CORM, track: 6.2, halo: 2.6 },
    town: { font: '700 16px ' + CORM, track: 0.25, halo: 2.4 },
    river: { font: 'italic 500 14.5px ' + CORM, track: 0.7, halo: 2.2 },
    village: { font: 'italic 400 13.5px ' + CRIM, track: 0.1, halo: 2.2 },
    region: { font: 'italic 500 10.5px ' + CRIM, track: 4.2, halo: 2.2 },
    works: { font: 'italic 400 12px ' + CRIM, track: 0.4, halo: 2.0 },
    spot: { font: 'italic 400 10.5px ' + CRIM, track: 0.2, halo: 1.9 }
  };
  const PAIRING = { hybrid: 'H', cormorant: 'A', baskerville: 'B', H: 'H', A: 'A', B: 'B' };

  /* ---------- the tuned archival palette ---------- */
  const PRESETS = {
    bw: {
      name: '1 · Copperplate (B&W)',
      paper: '#f2ebdc', ink: '#25231e', inkThin: '#4a4032'
    },
    tinted: {
      name: '2 · Hand-Tinted',
      paper: '#f2ebdc', ink: '#25231e', inkThin: '#4a4032',
      water: { open: '#bcd5de', shore: '#89b5c7', a: 0.78, shoreA: 0.9 },
      wood: { c: '#bccba8', a: 0.38 },
      garden: { c: '#bccba8', a: 0.30 },
      field: { c: '#e6dab6', a: [0.18, 0.26] },
      marsh: { c: '#bcd0c6', a: 0.24 },
      chaussee: { c: '#dac59c', a: 0.48 },
      roof: { c: '#b03446', a: 0.9, hatchKeep: 0.55 },
      walled: { c: '#dec3bd', a: 0.22 }
    },
    chromo: {
      name: '3 · Chromolithograph (4-Plate)',
      paper: '#f2ebdc',
      black: { ink: '#23211d', thin: '#474137' },
      sienna: { ink: '#8a5029', thin: '#a66e44' },
      blue: { ink: '#265c88', thin: '#457ba4' },
      wood: { c: '#b7c89f', a: 0.34 },
      water: { c: '#cce1ec', a: 0.34 },
      core: { c: '#c9523b', a: 0.8 }
    }
  };

  // which ink plate each tapped layer prints on
  const LAYER = {
    relief: 'sienna', furrows: 'sienna', glacis: 'sienna', worksDitch: 'sienna',
    water: 'blue', hydroType: 'blue',
    orchard: 'black', hedge: 'black', woods: 'black', scarp: 'black', parade: 'black', towers: 'black',
    worksCrest: 'black', roads: 'black', crossings: 'black', yards: 'black', type: 'black', halo: 'black', end: 'black'
  };
  const TRACK = { woods: 1, orchard: 1 }; // layers whose own ink is also kept, for wash footprints

  /* ---------- deterministic noise (washes) ---------- */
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
  function fbm(x, y, s) { return (vnoise(x, y, s) * 0.55 + vnoise(x * 2.1, y * 2.1, s + 7) * 0.3 + vnoise(x * 4.3, y * 4.3, s + 13) * 0.15); }

  /* ---------- raster helpers ---------- */
  function density(g, out) {
    const d = g.getImageData(0, 0, W, H).data;
    for (let i = 0; i < N; i++) {
      const a = d[i * 4 + 3] / 255;
      const lum = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) * a + PAPER_LUM * (1 - a);
      out[i] = clamp((PAPER_LUM - lum) / DEN, 0, 1);
    }
    return out;
  }
  function boxBlur(A, r, passes = 2) {
    const B = new Float32Array(N);
    let src = A;
    for (let p = 0; p < passes; p++) {
      for (let y = 0; y < H; y++) {
        let s = 0;
        for (let x = -r; x < W + r; x++) {
          if (x + r < W) s += src[y * W + Math.max(0, x + r)];
          if (x - r - 1 >= 0) s -= src[y * W + x - r - 1];
          if (x >= 0 && x < W) B[y * W + x] = s / (2 * r + 1);
        }
      }
      const C = new Float32Array(N);
      for (let x = 0; x < W; x++) {
        let s = 0;
        for (let y = -r; y < H + r; y++) {
          if (y + r < H) s += B[Math.max(0, y + r) * W + x];
          if (y - r - 1 >= 0) s -= B[(y - r - 1) * W + x];
          if (y >= 0 && y < H) C[y * W + x] = s / (2 * r + 1);
        }
      }
      src = C;
    }
    return src;
  }
  // rasterise vector drawing into a [0, 1] coverage mask
  function mask(draw) {
    const c = makeCanvas(W, H), x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#000'; x.strokeStyle = '#000'; x.lineCap = 'round'; x.lineJoin = 'round';
    draw(x);
    const d = x.getImageData(0, 0, W, H).data, M = new Float32Array(N);
    for (let i = 0; i < N; i++) M[i] = d[i * 4 + 3] / 255;
    return M;
  }
  const poly = (x, P) => { x.beginPath(); P.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.closePath(); };
  const line = (x, P) => { x.beginPath(); P.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); };
  // a field on the padded water grid, resampled onto the plate
  function fromGrid(F, gw, ox, oy) {
    const M = new Float32Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) M[y * W + x] = F[(y - oy) * gw + (x - ox)];
    return M;
  }

  /* ---------- plate separation ---------- */
  function separate(sceneIndex, pairingKey, o) {
    const c = makeCanvas(W, H), g = c.getContext('2d', { willReadFrequently: true });
    const plates = { black: new Float32Array(N), sienna: new Float32Array(N), blue: new Float32Array(N) };
    const track = { woods: new Float32Array(N), orchard: new Float32Array(N) };
    let prev = new Float32Array(N), cur = new Float32Array(N), layer = null;
    const info = { roofs: [], decks: [] };
    const flush = () => {
      density(g, cur);
      const p = layer ? plates[LAYER[layer]] : null, T = layer && TRACK[layer] ? track[layer] : null;
      const { black, sienna, blue } = plates;
      for (let i = 0; i < N; i++) {
        const d0 = prev[i], d1 = cur[i];
        if (d1 < d0 - 1e-5) {
          // paper over ink: every plate is knocked back together
          const k = d0 > 0 ? d1 / d0 : 0;
          black[i] *= k; sienna[i] *= k; blue[i] *= k;
          if (T) T[i] *= k;
        } else if (d1 > d0 + 1e-5 && p) {
          // new ink covers what lay beneath in proportion to its own coverage
          const a = d0 < 0.9999 ? (d1 - d0) / (1 - d0) : 1, k = 1 - a;
          black[i] *= k; sienna[i] *= k; blue[i] *= k;
          p[i] += a;
          if (T) T[i] += d1 - d0;
        }
      }
      const t = prev; prev = cur; cur = t;
    };
    const go = (name) => {
      if (!(name in LAYER)) return;
      // consecutive layers on the same plate need no read-back
      if (layer && LAYER[layer] === LAYER[name] && !TRACK[layer] && !TRACK[name]) { layer = name; return; }
      if (layer) flush();
      layer = name;
    };
    FE(c, sceneIndex, 2, false, (name, data) => {
      if (name === 'fields') info.fields = data;
      else if (name === 'roadItems') info.roads = data;
      else if (name === 'roof') info.roofs.push(data);
      else if (name === 'deck') info.decks.push(data);
      else go(name);
    });
    flush(); layer = null;
    // lettering: every halo first (paper), then hydrography names on the blue plate, the rest on black
    if (pairingKey) {
      const labels = NI.labelOps(g, sceneIndex, pairingKey);
      const hydro = labels.filter((l) => l.L.k === 'river'), other = labels.filter((l) => l.L.k !== 'river');
      g.save();
      g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.lineJoin = 'round'; g.miterLimit = 2;
      g.strokeStyle = '#fcfae9';
      for (const { spec, ops } of labels) {
        g.font = spec.font; g.lineWidth = spec.halo;
        for (const q of ops) { g.save(); g.translate(q.x, q.y); g.rotate(q.rot); g.strokeText(q.ch, 0, 0); g.restore(); }
      }
      g.restore();
      go('halo'); flush();
      const fill = (set) => {
        g.save(); g.textBaseline = 'alphabetic'; g.textAlign = 'left'; g.fillStyle = '#1f1d19';
        for (const { spec, ops } of set) {
          g.font = spec.font;
          for (const q of ops) { g.save(); g.translate(q.x, q.y); g.rotate(q.rot); g.fillText(q.ch, 0, 0); g.restore(); }
        }
        g.restore();
      };
      layer = 'hydroType'; fill(hydro); flush();
      layer = 'type'; fill(other);
      if (o.spots) NI.spotHeights(g, sceneIndex, pairingKey, o.spotMode);
      flush();
    }
    if (o.neatline) { layer = 'type'; NI.neatline(g); flush(); }
    const total = new Float32Array(prev);
    return { plates, track, total, info, canvas: c };
  }

  /* ---------- wash and tint footprints ---------- */
  function footprints(sep) {
    if (sep.fp) return sep.fp;
    const { fields: F, roads, roofs } = sep.info, wf = F.wf, mf = F.mf;
    const fp = {};
    // water: lakes, wide rivers, brooks & canals, with the inside distance to the bank
    const wet = new Float32Array(N), shore = new Float32Array(N);
    const Wl = fromGrid(F.wetLines, wf.gw, wf.ox, wf.oy), Fw = fromGrid(wf.F, wf.gw, wf.ox, wf.oy), Dw = fromGrid(wf.D, wf.gw, wf.ox, wf.oy);
    const Pm = mf ? fromGrid(mf.P, mf.gw, mf.ox, mf.oy) : null, PDm = mf ? fromGrid(mf.PD, mf.gw, mf.ox, mf.oy) : null;
    for (let i = 0; i < N; i++) {
      const lake = smoothstep(0.4, 0.6, Fw[i]), pool = Pm ? smoothstep(0.35, 0.65, Pm[i]) : 0;
      wet[i] = Math.max(lake, Wl[i] * 0.95, pool);
      // 0 in open water, 1 at the bank (narrow brooks, canals and pools are all bank)
      const dist = lake >= Math.max(Wl[i], pool) ? Dw[i] : pool > Wl[i] ? PDm[i] * 1.6 : 0;
      shore[i] = Math.exp(-Math.max(0, dist) / 5.5);
    }
    // stone and railroad bridge decks stay clean paper: no wash runs under the masonry
    const deck = mask((x) => {
      for (const d of sep.info.decks) { x.save(); x.translate(d.x, d.y); x.rotate(d.ang); x.fillRect(d.rect[0] - 0.3, d.rect[1] - 0.3, d.rect[2] + 0.6, d.rect[3] + 0.6); x.restore(); }
    });
    fp.wet = boxBlur(wet, 1, 1).map((v, i) => v * (1 - deck[i])); fp.shore = shore;
    fp.marsh = mf ? boxBlur(fromGrid(mf.M, mf.gw, mf.ox, mf.oy).map((v, i) => smoothstep(0.3, 0.6, v) * (1 - wet[i])), 2, 2) : new Float32Array(N);
    // woods & orchards: the canopy of the engraved trees themselves, brushed out round the crowns
    const canopy = (T, r, lo, hi) => { const B = boxBlur(T, r, 3); return B.map((v) => smoothstep(lo, hi, v)); };
    fp.woods = canopy(sep.track.woods, 5, 0.035, 0.14);
    // orchards: the planted parcel itself, brushed just inside its hedge (sparse crowns blotch a canopy wash)
    const orch = mask((x) => {
      for (const p of F.doc.parcels) if (p.texture === 'orchard') { poly(x, p.pts); x.fill(); x.globalCompositeOperation = 'destination-out'; x.lineWidth = 3; x.stroke(); x.globalCompositeOperation = 'source-over'; }
    });
    fp.orchard = boxBlur(orch, 1, 2);
    fp.woodsHard = canopy(sep.track.woods, 4, 0.06, 0.12);
    fp.orchardHard = boxBlur(orch, 1, 1);
    // village gardens: the union of house plots
    fp.garden = boxBlur(mask((x) => { for (const p of F.plots) { poly(x, p.P); x.fill(); } }), 1, 2);
    // cultivated parcels, each with its own pigment load
    fp.fields = [];
    for (const p of F.doc.parcels) {
      if (p.texture !== 'lines' && p.texture !== 'cross') continue;
      fp.fields.push({ M: boxBlur(mask((x) => { poly(x, p.pts); x.fill(); x.globalCompositeOperation = 'destination-out'; x.lineWidth = 2.4; x.stroke(); }), 1, 2), k: hash(p.seed | 0, 3, 911) });
    }
    // main chaussée core ribbon, off the water like the engraved road
    const coreMask = (shrink) => mask((x) => {
      for (const it of roads.items) {
        if (it.sp.cls !== 'main') continue;
        x.lineWidth = Math.max(0.6, it.sp.core - shrink); line(x, it.pts); x.stroke();
      }
      x.globalCompositeOperation = 'destination-out';
      x.drawImage(roads.waterMask, roads.wf.ox, roads.wf.oy);
    });
    // no colour on the bridge decks: keep the core clear of the water and the crossing's approach
    const nearWet = boxBlur(wet.map((v) => (v > 0.3 ? 1 : 0)), 6, 1);
    fp.core = coreMask(0.4).map((v, i) => (nearWet[i] > 0.01 ? v * (1 - smoothstep(0.01, 0.06, nearWet[i])) : v));
    // walled town interiors & fort ramparts
    fp.walled = boxBlur(mask((x) => {
      for (const { tw } of F.townWorks) { poly(x, tw.poly); x.fill(); }
      for (const { fg } of F.forts) { poly(x, fg.main); x.fill(); for (const ow of fg.outworks) { poly(x, ow); x.fill(); } }
    }), 1, 1);
    // roofs: the identical irregular outline features() drew, and its interior 0.65 px inside the edge
    const roof = (want, erode) => mask((x) => {
      for (const R of roofs) {
        if (R.solid !== want) continue;
        const r = MM.rng(R.jitter);
        x.save(); x.setTransform(R.m[0], R.m[1], R.m[2], R.m[3], R.m[4], R.m[5]); x.beginPath();
        for (const q of R.rects) FI.roofPath(x, q[0], q[1], q[2], q[3], r);
        x.fill();
        if (erode) { x.globalCompositeOperation = 'destination-out'; x.lineWidth = erode; x.stroke(); }
        x.restore();
      }
    });
    fp.roofSolid = roof(true, 1.3);
    fp.roofHatch = roof(false, 0.9);
    fp.roofAll = roof(true, 0).map((v, i) => Math.max(v, fp.roofHatch[i]));
    sep.fp = fp;
    return fp;
  }

  /* ---------- the press: washes and ink plates into cotton rag paper ---------- */
  // washes: [{ A, rgb(i) | rgb, under }] multiplied into the stock; inks: [{ D, ink, thin, k }] in print order
  function press(dst, washes, inks, total, o) {
    const P = FIN.paper(W, H, { tooth: o.tooth ?? 1, patina: o.patina ?? 1, seed: o.seed ?? 1815 });
    const bite = o.bite ?? 1, inner = 9.6;
    // with the neatline on, colour stops at the inner rule like the hand-colourist's brush
    // the same warm absorption fringe as Pass 05, from the whole printed density
    const B = boxBlur(total, 2, 1);
    dst.width = W; dst.height = H;
    const g = dst.getContext('2d', { willReadFrequently: true }), img = g.createImageData(W, H), out = img.data;
    const rgb = P.rgb, T = P.tooth;
    for (let i = 0; i < N; i++) {
      const t = T[i];
      const spread = Math.max(0, B[i] - total[i]) * bite;
      let r = rgb[i * 3] - spread * 26, gg = rgb[i * 3 + 1] - spread * 30, b = rgb[i * 3 + 2] - spread * 38;
      const px = i % W, py = (i - px) / W;
      const frame = o.neatline ? clamp(Math.min(px - inner, py - inner, W - 1 - inner - px, H - 1 - inner - py) + 1, 0, 1) : 1;
      for (const w of washes) {
        let a = w.A[i] * frame;
        if (a <= 0.002) continue;
        a = clamp(a * (1 + (w.tooth ?? 0.12) * t), 0, 1);
        const c = w.at ? w.at(i) : w.rgb;
        if (w.mix) { r = r * (1 - a) + c[0] * a; gg = gg * (1 - a) + c[1] * a; b = b * (1 - a) + c[2] * a; }
        else { r *= 1 - a + a * c[0] / 255; gg *= 1 - a + a * c[1] / 255; b *= 1 - a + a * c[2] / 255; }
      }
      for (const L of inks) {
        let a = L.D[i];
        if (a <= 0) continue;
        a = clamp(Math.pow(a, 0.9) * (1 - bite * 0.15 * t) * (L.k ?? 1), 0, 1);
        const m = a * a, ir = L.thin[0] + (L.ink[0] - L.thin[0]) * m, ig = L.thin[1] + (L.ink[1] - L.thin[1]) * m, ib = L.thin[2] + (L.ink[2] - L.thin[2]) * m;
        r = r * (1 - a) + ir * a; gg = gg * (1 - a) + ig * a; b = b * (1 - a) + ib * a;
      }
      out[i * 4] = clamp(r, 0, 255); out[i * 4 + 1] = clamp(gg, 0, 255); out[i * 4 + 2] = clamp(b, 0, 255); out[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return dst;
  }

  // a breathing, hand-brushed pigment load: low-frequency variation round a mean alpha
  function brushed(M, a, seed, amount = 0.3, scale = 34) {
    const A = new Float32Array(N);
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
      if (M[i] <= 0.002) continue;
      A[i] = M[i] * a * (1 - amount / 2 + amount * fbm(x / scale, y / scale, seed));
    }
    return A;
  }

  function tinted(dst, sep, o) {
    const Pr = PRESETS.tinted, fp = footprints(sep), k = o.wash ?? 1;
    const washes = [];
    const add = (A, c, tooth) => washes.push({ A: k === 1 ? A : A.map((v) => clamp(v * k, 0, 1)), rgb: hex(c), tooth });
    // cultivated parcels: a pale straw wash, its load varied parcel by parcel
    for (const f of fp.fields) add(brushed(f.M, Pr.field.a[0] + (Pr.field.a[1] - Pr.field.a[0]) * f.k, 61 + (f.k * 1000 | 0), 0.35, 26), Pr.field.c);
    add(brushed(fp.garden, Pr.garden.a, 67, 0.3), Pr.garden.c);
    add(brushed(fp.walled, Pr.walled.a, 71, 0.25), Pr.walled.c);
    const woods = fp.woods.map((v, i) => Math.max(v, fp.orchard[i]));
    add(brushed(woods, Pr.wood.a, 73, 0.42, 30), Pr.wood.c, 0.18);
    add(brushed(fp.marsh, Pr.marsh.a, 79, 0.4, 22), Pr.marsh.c);
    add(brushed(fp.core, Pr.chaussee.a, 83, 0.2, 18), Pr.chaussee.c, 0.08);
    // water: powder blue in open water, deepening along the banks (Wildkarte's shore-hugging wash)
    const Wo = hex(Pr.water.open), Ws = hex(Pr.water.shore);
    const wA = new Float32Array(N), wC = new Float32Array(N * 3);
    for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) {
      const m = fp.wet[i];
      if (m <= 0.002) continue;
      const s = fp.shore[i], pool = 0.9 + 0.2 * fbm(x / 28, y / 28, 89);
      wA[i] = clamp(m * (Pr.water.a + (Pr.water.shoreA - Pr.water.a) * s) * pool * k, 0, 1);
      for (let c = 0; c < 3; c++) wC[i * 3 + c] = Wo[c] + (Ws[c] - Wo[c]) * s;
    }
    washes.push({ A: wA, at: (i) => [wC[i * 3], wC[i * 3 + 1], wC[i * 3 + 2]], tooth: 0.14, mix: true });
    // carmine roofs: near-opaque madder inside every footprint, the solid black fill lifted out
    const roofA = fp.roofAll.map((v) => clamp(v * Pr.roof.a * Math.min(1.15, 0.6 + 0.4 * k), 0, 1));
    washes.push({ A: roofA, rgb: hex(Pr.roof.c), tooth: 0.05, mix: true });
    const D = sep.total.slice();
    for (let i = 0; i < N; i++) {
      if (fp.roofSolid[i] > 0) D[i] *= 1 - fp.roofSolid[i];
      if (fp.roofHatch[i] > 0) D[i] *= 1 - fp.roofHatch[i] * (1 - Pr.roof.hatchKeep);
    }
    return press(dst, washes, [{ D, ink: hex(Pr.ink), thin: hex(Pr.inkThin) }], D, o);
  }

  function chromo(dst, sep, o) {
    const Pr = PRESETS.chromo, fp = footprints(sep);
    const kS = o.sienna ?? o.plates ?? 1, kB = o.blue ?? o.plates ?? 1, kA = o.accent ?? o.plates ?? 1;
    const flat = (M, a) => M.map((v) => clamp(v * a * kA, 0, 1));
    const woods = fp.woodsHard.map((v, i) => Math.max(v, fp.orchardHard[i]));
    const washes = [
      { A: flat(boxBlur(woods, 1, 1), Pr.wood.a), rgb: hex(Pr.wood.c), tooth: 0.1 },
      { A: flat(fp.wet, Pr.water.a), rgb: hex(Pr.water.c), tooth: 0.1, mix: true },
      { A: flat(fp.core, Pr.core.a), rgb: hex(Pr.core.c), tooth: 0.06, mix: true }
    ];
    const { black, sienna, blue } = sep.plates;
    const inks = [
      { D: sienna, ink: hex(Pr.sienna.ink), thin: hex(Pr.sienna.thin), k: kS },
      { D: blue, ink: hex(Pr.blue.ink), thin: hex(Pr.blue.thin), k: kB },
      { D: black, ink: hex(Pr.black.ink), thin: hex(Pr.black.thin) }
    ];
    return press(dst, washes, inks, sep.total, o);
  }

  /* ---------- public entry point ---------- */
  const sepCache = new Map();
  function separation(sceneIndex, pairingKey, o) {
    const key = [sceneIndex, pairingKey, !!o.spots, o.spotMode || 'metres', !!o.neatline].join('|');
    if (!sepCache.has(key)) {
      if (sepCache.size > 16) sepCache.delete(sepCache.keys().next().value);
      sepCache.set(key, separate(sceneIndex, pairingKey, o));
    }
    return sepCache.get(key);
  }

  // o: { preset: 'bw'|'tinted'|'chromo', pairing: 'hybrid'|'cormorant'|'baskerville', spots, spotMode, neatline,
  //      patina, tooth, bite, wash (tinted), plates | sienna | blue | accent (chromo) }
  function variants(canvas, sceneIndex, o = {}) {
    const pairingKey = o.pairing === null ? null : PAIRING[o.pairing || 'hybrid'];
    const preset = o.preset || 'bw';
    if (preset === 'bw') return FIN(canvas, sceneIndex, Object.assign({}, o, { mode: 'paper', pairing: pairingKey }));
    const sep = separation(sceneIndex, pairingKey, o);
    return preset === 'tinted' ? tinted(canvas, sep, o) : chromo(canvas, sep, o);
  }

  variants.SCENES = FE.SCENES;
  variants.PRESETS = PRESETS;
  variants.PRESET_KEYS = ['bw', 'tinted', 'chromo'];
  variants.PAIRINGS = { hybrid: FIN.PAIRINGS.H.name, cormorant: FIN.PAIRINGS.A.name, baskerville: FIN.PAIRINGS.B.name };
  variants.FONT_FACES = FIN.FONT_FACES;
  variants._internals = { separate: separation, footprints, press, LAYER };

  if (typeof window !== 'undefined') window.variants = variants;
  if (typeof module !== 'undefined') module.exports = variants;
})();
