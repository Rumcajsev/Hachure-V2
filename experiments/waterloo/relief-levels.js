/* Pass 07B · Relief from level outlines (prototype for js/imperial-engrave.js reliefField).
   The Pass 01 field averaged hex centres, so every hex was its own peak and a run of same-level hexes
   dipped between them (a starburst per hex, crossed strokes in each saddle). Here each level is the
   union of its hexes (as discs, waists closed), and stacked as a terrace: flat on top, sloping only at its outline.
   Same return shape as reliefField, so drawRelief draws it unchanged. */
(function () {
  const I = MM._imperial, { clamp, smoothstep, path, raster, insideEDT } = I;
  I.reliefFieldLevels = function (sc, o = {}) {
    const { W, H, hk, HS } = sc;
    const top = sc.cells.reduce((m, c) => Math.max(m, c.e), 0);
    if (!top) return null;
    const pad = 48, step = clamp(3 * hk, 1.2, 3), cols = Math.ceil((W + 2 * pad) / step) + 1, rows = Math.ceil((H + 2 * pad) / step) + 1;
    const G = { gw: cols, gh: rows, ox: -pad, oy: -pad, st: step }, N = cols * rows;
    const disc = (o.disc ?? 0.95) * HS, close = (o.close ?? 0.85) * HS / step, outA = (o.out ?? 0.5) * HS, inB = (o.in ?? 0.85) * HS;
    const noise = new MM.Perlin(sc.seed + 5), wob = (o.wobble ?? 0.2) * HS;
    const raw = new Float32Array(N), inv = new Float32Array(N), not = (A) => { for (let k = 0; k < N; k++) inv[k] = 1 - A[k]; return inv; };
    // the outline wobble, the same for every level, so where levels share an outline (a steep face) their rows stay parallel
    const wobble = new Float32Array(N);
    for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) wobble[k] = wob * 1.6 * noise.noise((i * step - pad) / (70 * hk), (j * step - pad) / (70 * hk));
    for (let L = 1; L <= top; L++) {
      // each hex of this level or above as a disc: a lone hex is a round hill, never a hexagon
      const M = raster(G, (x) => { for (const h of sc.cells) if (h.e >= L) { x.beginPath(); x.arc(h.x, h.y, disc, 0, 7); x.fill(); } });
      // close the waists between neighbouring discs (grow, then shrink back by the same amount): a run of hexes is one hill
      const grown = insideEDT(not(M), cols, rows, 0.5);
      for (let k = 0; k < N; k++) M[k] = grown[k] <= close ? 1 : 0;
      const keep = insideEDT(M, cols, rows, 0.5);
      for (let k = 0; k < N; k++) M[k] = keep[k] > close ? 1 : 0;
      const din = insideEDT(M, cols, rows, 0.5), dout = insideEDT(not(M), cols, rows, 0.5);
      // the terrace: 0 outside its reach, 1 on its flat top
      for (let k = 0; k < N; k++) raw[k] += smoothstep(-outA, inB, (din[k] - dout[k]) * step + wobble[k]);
    }
    // the Pass 01 warp, so the slope lines keep their hand-drawn drift
    const z = new Float64Array(N), w = new MM.Perlin(sc.seed), wp = 3.6 * (3 / step) * hk;
    z.set(raw);
    for (let j = 5; j < rows - 5; j++) for (let i = 5; i < cols - 5; i++) {
      const x = i * step - pad, y = j * step - pad;
      const u = clamp(i + wp * w.noise(x / (88 * hk), y / (88 * hk)), 0, cols - 2), v = clamp(j + wp * w.noise(x / (88 * hk) + 18, y / (88 * hk)), 0, rows - 2);
      const a = u % 1, b = v % 1, k = Math.floor(u) + Math.floor(v) * cols;
      z[j * cols + i] = (1 - b) * ((1 - a) * raw[k] + a * raw[k + 1]) + b * ((1 - a) * raw[k + cols] + a * raw[k + cols + 1]);
    }
    return { z, pad, step, cols, rows };
  };
})();

/* Pass 07C · Natural landforms tied to their hexes.
   Each level starts from the true hex outline (signed distance), smoothed at landform scale so it no longer beads
   hex by hex, then wanders with noise 2-3 hexes long. The brow (where the hachures start) is clamped to a corridor of
   ±corridor hex radii round the true hex edge, so every high hex keeps its centre well inside and every low one outside.
   Slopes vary in width along the outline, the foot breaks into spurs and re-entrants, and the top rises to a crest. */
(function () {
  const I = MM._imperial, { clamp, smoothstep, path, raster, insideEDT } = I;
  I.reliefFieldNatural = function (sc, o = {}) {
    const { W, H, hk, HS } = sc;
    const top = sc.cells.reduce((m, c) => Math.max(m, c.e), 0);
    if (!top) return null;
    const pad = 48, step = clamp(3 * hk, 1.2, 3), cols = Math.ceil((W + 2 * pad) / step) + 1, rows = Math.ceil((H + 2 * pad) / step) + 1;
    const G = { gw: cols, gh: rows, ox: -pad, oy: -pad, st: step }, N = cols * rows;
    const corr = (o.corridor ?? 0.33) * HS, smoothR = (o.smooth ?? 0.75) * HS / step;
    const P = (s) => new MM.Perlin(sc.seed + s), nWander = P(11), nOut = P(23), nIn = P(29), nSpur = P(31), nCrest = P(37);
    const X = (i) => i * step - pad, Y = (j) => j * step - pad;
    // fields that do not depend on the level: where the outline wanders, how wide the slope is, where spurs run
    const wander = new Float32Array(N), outW = new Float32Array(N), inW = new Float32Array(N), spur = new Float32Array(N), crestN = new Float32Array(N);
    const Lw = 2.6 * HS, Ls = 0.55 * HS;
    for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) {
      const x = X(i), y = Y(j);
      wander[k] = (nWander.noise(x / Lw, y / Lw) + 0.45 * nWander.noise(x / (Lw * 0.45) + 9, y / (Lw * 0.45))) * 1.25;
      outW[k] = HS * (o.out ?? 0.55) * (1 + 0.55 * nOut.noise(x / (1.9 * HS), y / (1.9 * HS)));
      inW[k] = HS * (o.in ?? 0.5) * (1 + 0.35 * nIn.noise(x / (2.2 * HS), y / (2.2 * HS)));
      spur[k] = nSpur.noise(x / Ls, y / Ls) + 0.5 * nSpur.noise(x / (Ls * 0.5) + 3, y / (Ls * 0.5));
      crestN[k] = nCrest.noise(x / (1.6 * HS), y / (1.6 * HS));
    }
    const raw = new Float32Array(N), inv = new Float32Array(N), not = (A) => { for (let k = 0; k < N; k++) inv[k] = 1 - A[k]; return inv; };
    for (let L = 1; L <= top; L++) {
      // the true outline of this level: signed distance to the union of its hexes (+ inside)
      const M = raster(G, (x) => { for (const h of sc.cells) if (h.e >= L) { path(x, MM.Hex.corners(h.x, h.y, HS * 1.01, sc.orient), true); x.fill(); } });
      const din = insideEDT(M, cols, rows, 0.5), dout = insideEDT(not(M), cols, rows, 0.5), sdHex = new Float32Array(N);
      for (let k = 0; k < N; k++) sdHex[k] = (din[k] - dout[k]) * step;
      // landform-scale smoothing: blurring a distance field rounds the outline without shrinking lone hexes much
      const sd = sdHex.slice();
      MM.blur(sd, cols, rows, smoothR, 3);
      for (let k = 0; k < N; k++) {
        // wander, then keep the brow inside the corridor round the true hex edge
        let s = sd[k] + wander[k] * corr * (1 - smoothstep(0.25 * HS, 0.6 * HS, Math.abs(sd[k]))); // the wander moves the outline, not the inside of a hill
        // (outside, the corridor is strict, so bays stay clear ground; inside, only the sign is kept, so the hill does not bead)
        s = clamp(s, Math.min(sdHex[k] - corr, 0.04 * HS), sdHex[k] + corr);
        // spurs and re-entrants: the foot of the slope breaks up, the brow stays put
        const ow = Math.max(0.25 * HS, outW[k]), foot = smoothstep(0, ow, -s);
        s += spur[k] * (o.spurs ?? 0.3) * HS * foot;
        // the terrace, then a crest: the top keeps rising gently towards the spine of the hill, dipping in places
        const iw = Math.max(0.3 * HS, inW[k]);
        raw[k] += smoothstep(-ow, iw, s) + (o.crest ?? 0) * (0.75 + 0.5 * crestN[k]) * smoothstep(iw, iw + 1.3 * HS, s);
      }
    }
    // the Pass 01 warp, so the slope lines keep their hand-drawn drift
    const z = new Float64Array(N), w = new MM.Perlin(sc.seed), wp = 3.6 * (3 / step) * hk;
    z.set(raw);
    for (let j = 5; j < rows - 5; j++) for (let i = 5; i < cols - 5; i++) {
      const x = X(i), y = Y(j);
      const u = clamp(i + wp * w.noise(x / (88 * hk), y / (88 * hk)), 0, cols - 2), v = clamp(j + wp * w.noise(x / (88 * hk) + 18, y / (88 * hk)), 0, rows - 2);
      const a = u % 1, b = v % 1, k = Math.floor(u) + Math.floor(v) * cols;
      z[j * cols + i] = (1 - b) * ((1 - a) * raw[k] + a * raw[k + 1]) + b * ((1 - a) * raw[k + cols] + a * raw[k + cols + 1]);
    }
    return { z, pad, step, cols, rows };
  };
})();
