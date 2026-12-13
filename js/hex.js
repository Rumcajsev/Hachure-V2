/* Hex grid geometry (axial coordinates). Pointy-top or flat-top. */
(function () {
  const MM = window.MM;
  const SQ3 = Math.sqrt(3);
  const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

  const Hex = {
    key: (q, r) => q + ',' + r,

    /* Pixel position of hex (0,0)'s centre. With doc.gridAnchor the top-left hex sits fully on the map,
       touching the left and top borders (pointy: flat side left, point on top; flat: point left, flat side on top);
       gridOffset then nudges from there. Maps saved before the anchor existed keep hex (0,0) on the corner. */
    origin(doc) {
      const s = doc.hexSize, o = doc.gridOffset || { x: 0, y: 0 };
      if (!doc.gridAnchor) return { x: o.x, y: o.y };
      return doc.orient === 'flat' ? { x: s + o.x, y: (s * SQ3) / 2 + o.y } : { x: (s * SQ3) / 2 + o.x, y: s + o.y };
    },
    parse: (k) => k.split(',').map(Number),

    center(q, r, doc) {
      const s = doc.hexSize, o = Hex.origin(doc);
      if (doc.orient === 'flat') return [s * 1.5 * q + o.x, s * SQ3 * (r + q / 2) + o.y];
      return [s * SQ3 * (q + r / 2) + o.x, s * 1.5 * r + o.y];
    },

    corners(cx, cy, s, orient) {
      const res = [], off = orient === 'flat' ? 0 : 30;
      for (let i = 0; i < 6; i++) {
        const a = ((off + 60 * i) * Math.PI) / 180;
        res.push([cx + s * Math.cos(a), cy + s * Math.sin(a)]);
      }
      return res;
    },

    round(q, r) {
      const s = -q - r;
      let rq = Math.round(q), rr = Math.round(r);
      const rs = Math.round(s);
      const dq = Math.abs(rq - q), dr = Math.abs(rr - r), ds = Math.abs(rs - s);
      if (dq > dr && dq > ds) rq = -rr - rs;
      else if (dr > ds) rr = -rq - rs;
      return [rq, rr];
    },

    fromPixel(x, y, doc) {
      const s = doc.hexSize, o = Hex.origin(doc);
      x -= o.x; y -= o.y;
      let q, r;
      if (doc.orient === 'flat') { q = ((2 / 3) * x) / s; r = ((-1 / 3) * x + (SQ3 / 3) * y) / s; }
      else { q = ((SQ3 / 3) * x - (1 / 3) * y) / s; r = ((2 / 3) * y) / s; }
      return Hex.round(q, r);
    },

    // every hex whose centre lies within the map (plus one hex margin)
    cover(doc, margin = 1) {
      const s = doc.hexSize, W = doc.width, H = doc.height, list = [];
      const pad = s * (margin + 0.5);
      const c = [[-pad, -pad], [W + pad, -pad], [-pad, H + pad], [W + pad, H + pad]].map(([x, y]) => {
        const o = Hex.origin(doc);
        x -= o.x; y -= o.y;
        return doc.orient === 'flat'
          ? [((2 / 3) * x) / s, ((-1 / 3) * x + (SQ3 / 3) * y) / s]
          : [((SQ3 / 3) * x - (1 / 3) * y) / s, ((2 / 3) * y) / s];
      });
      const qs = c.map((p) => p[0]), rs = c.map((p) => p[1]);
      const q0 = Math.floor(Math.min(...qs)) - 1, q1 = Math.ceil(Math.max(...qs)) + 1;
      const r0 = Math.floor(Math.min(...rs)) - 1, r1 = Math.ceil(Math.max(...rs)) + 1;
      for (let r = r0; r <= r1; r++)
        for (let q = q0; q <= q1; q++) {
          const [x, y] = Hex.center(q, r, doc);
          if (x >= -pad && x <= W + pad && y >= -pad && y <= H + pad) list.push([q, r]);
        }
      return list;
    },

    range(q, r, n) {
      const out = [];
      for (let dq = -n; dq <= n; dq++)
        for (let dr = Math.max(-n, -dq - n); dr <= Math.min(n, -dq + n); dr++) out.push([q + dq, r + dr]);
      return out;
    },

    // every hex on the straight line from (q0, r0) to (q1, r1), both ends included
    line(q0, r0, q1, r1) {
      const n = (Math.abs(q1 - q0) + Math.abs(r1 - r0) + Math.abs(q1 + r1 - q0 - r0)) / 2, out = [];
      for (let i = 0; i <= n; i++) {
        const t = n ? i / n : 0;
        // the tiny nudge keeps points that fall exactly on an edge from flipping sides along the line
        out.push(Hex.round(q0 + (q1 - q0) * t + 1e-6, r0 + (r1 - r0) * t + 1e-6));
      }
      return out;
    },

    neighbors: (q, r) => DIRS.map(([a, b]) => [q + a, r + b]),

    /* Moving the map's content on the sheet (Extend map): the content slides by whole hexes, so painted hexes
       stay lined up with roads, villages and labels. doc.texShift adds up every slide (map units and hexes), and
       the renderers read their paper textures, outline wobble and per-hex randomness at (position - texShift),
       so what was drawn before looks exactly the same after the slide. */
    texShift: (doc) => doc.texShift || { x: 0, y: 0, q: 0, r: 0 },
    // the key that seeds a hex's own randomness: the key it had before any slide
    texKey(doc, q, r) {
      const t = doc.texShift;
      return t ? Hex.key(q - t.q, r - t.r) : Hex.key(q, r);
    },
    // the whole-hex step (dq, dr) nearest to moving the content by (dx, dy) map units, and its exact length
    snapShift(doc, dx, dy) {
      const s = doc.hexSize;
      let q, r;
      if (doc.orient === 'flat') { q = Math.round(dx / (1.5 * s)); r = Math.round(dy / (SQ3 * s) - q / 2); }
      else { r = Math.round(dy / (1.5 * s)); q = Math.round(dx / (SQ3 * s) - r / 2); }
      q += 0; r += 0; // no -0 in keys
      const [x0, y0] = Hex.center(0, 0, doc), [x1, y1] = Hex.center(q, r, doc);
      return { q, r, x: x1 - x0, y: y1 - y0 };
    },
  };
  MM.Hex = Hex;
})();
