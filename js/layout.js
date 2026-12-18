/* Production layout for hex boards: how the board sits on the sheet, drawn over the finished map (and the trace
   image) by the editor and by export alike, so the production preview and the PNG / PDF match.

   doc.layout (missing on older maps, which then lay out exactly as before):
     edge       'clip'  the map is cut at the map area's edge (the old behaviour)
                'whole' only hexes that fit whole are kept: a stepped edge
                'half'  the edges run through hex centres, so edge hexes are exact halves (corners quarters): no slivers
     centre     true: the sheet slides so the kept hexes sit in its middle (the drawing itself never moves)
     border     { style: 'none' | 'single' | 'double', color, width (mm, each line), shape: 'rect' | 'hex' }
                drawn just outside the kept hexes; a rectangle is pulled inside the sheet where it has no room
     excluded   hex keys left off the board. Nothing under them is changed: restoring a hex brings it all back
     excludedLook 'blank' (background colour) or 'outline' (background with the hex's outline in the grid colour)
     spaces     reserved blank rectangles for labels added later: { id, x, y, w, h } in mm from the sheet's top-left
                corner, fill (null: the background colour), outline (bool), outlineColor, outlineWidth (mm)
   The background is the paper's margin colour (doc.paper.marginColor): margins, cut edges, excluded hexes and
   reserved spaces all share it.

   Only Hex (Battle) maps have a layout: on other kinds the hexes are hidden terrain detail (js/kinds.js). */
(function () {
  const MM = window.MM;
  const SQ3 = Math.sqrt(3);
  const EDGES = ['clip', 'whole', 'half'], BORDERS = ['none', 'single', 'double'], SHAPES = ['rect', 'hex'], LOOKS = ['blank', 'outline'];
  const COLOR = /^#[0-9a-f]{6}$/i, KEY = /^-?\d+,-?\d+$/;
  const DEF_BORDER = { style: 'none', color: '#2c2c28', width: 0.6, shape: 'rect' };
  const defaults = () => ({ edge: 'clip', centre: false, border: Object.assign({}, DEF_BORDER), excluded: [], excludedLook: 'blank', spaces: [] });
  const applies = (doc) => !!doc && MM.Kinds.of(doc) === 'hex';
  const finite = Number.isFinite;

  function space(o = {}) {
    return {
      id: typeof o.id === 'string' && o.id ? o.id : MM.uid(),
      x: +o.x || 0, y: +o.y || 0, w: Math.max(1, +o.w || 0), h: Math.max(1, +o.h || 0),
      fill: typeof o.fill === 'string' && COLOR.test(o.fill) ? o.fill : null,
      outline: !!o.outline,
      outlineColor: typeof o.outlineColor === 'string' && COLOR.test(o.outlineColor) ? o.outlineColor : DEF_BORDER.color,
      outlineWidth: finite(o.outlineWidth) && o.outlineWidth > 0 ? o.outlineWidth : 0.3,
    };
  }
  /* A layout read from a file or a draft: its shape is checked (throws on nonsense, as js/files.js does), unknown
     choices fall back to the defaults, so a file from a later version still opens. */
  function normalize(raw) {
    const ok = (c, what) => { if (!c) throw new Error('Invalid layout ' + what + '.'); };
    ok(raw && typeof raw === 'object' && !Array.isArray(raw), 'settings');
    const L = defaults();
    if (EDGES.includes(raw.edge)) L.edge = raw.edge;
    L.centre = !!raw.centre;
    if (raw.border != null) {
      const b = raw.border;
      ok(typeof b === 'object' && !Array.isArray(b), 'border');
      if (BORDERS.includes(b.style)) L.border.style = b.style;
      if (SHAPES.includes(b.shape)) L.border.shape = b.shape;
      if (typeof b.color === 'string' && COLOR.test(b.color)) L.border.color = b.color;
      if (b.width != null) { ok(finite(b.width) && b.width >= 0, 'border width'); L.border.width = b.width; }
    }
    if (raw.excluded != null) {
      ok(Array.isArray(raw.excluded) && raw.excluded.every((k) => typeof k === 'string' && KEY.test(k)), 'excluded hexes');
      L.excluded = [...new Set(raw.excluded)].sort();
    }
    if (LOOKS.includes(raw.excludedLook)) L.excludedLook = raw.excludedLook;
    if (raw.spaces != null) {
      ok(Array.isArray(raw.spaces) && raw.spaces.every((s) => s && typeof s === 'object' && finite(s.x) && finite(s.y) && finite(s.w) && finite(s.h) && s.w > 0 && s.h > 0), 'reserved spaces');
      L.spaces = raw.spaces.map(space);
    }
    return L;
  }
  // the layout to draw with (defaults when the map has none); read only
  const get = (doc) => (applies(doc) && doc.layout ? doc.layout : DEFAULT);
  const DEFAULT = Object.freeze(defaults());
  // the map's own layout, made if it has none yet (for editing)
  function ensure(doc) {
    if (!doc.layout) doc.layout = defaults();
    return doc.layout;
  }
  // whether the layout changes anything at all on the sheet
  const active = (doc) => {
    const L = get(doc);
    return L !== DEFAULT && (L.edge !== 'clip' || L.excluded.length > 0 || (L.border.style !== 'none' && L.border.width > 0) || L.spaces.length > 0);
  };

  /* ---------- geometry (map units) ---------- */
  // the rectangle through hex centres nearest inside the map area (edge 'half'), or null when the map is too small
  function halfRect(doc) {
    const s = doc.hexSize, o = MM.Hex.origin(doc), eps = 1e-6;
    const [sx, sy] = doc.orient === 'flat' ? [1.5 * s, (SQ3 / 2) * s] : [(SQ3 / 2) * s, 1.5 * s];
    const lo = (o0, st) => o0 + Math.ceil(-o0 / st - eps) * st, hi = (o0, st, len) => o0 + Math.floor((len - o0) / st + eps) * st;
    const r = [lo(o.x, sx), lo(o.y, sy), hi(o.x, sx, doc.width), hi(o.y, sy, doc.height)];
    return r[2] - r[0] > s && r[3] - r[1] > s ? r : null;
  }
  // Sutherland–Hodgman against an axis-aligned rectangle
  function clipPoly(pts, [x0, y0, x1, y1]) {
    const sides = [[(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
      [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
      [(p) => p[1] >= y0, (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0]],
      [(p) => p[1] <= y1, (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1]]];
    let out = pts;
    for (const [inside, cut] of sides) {
      const src = out;
      out = [];
      for (let i = 0; i < src.length; i++) {
        const a = src[i], b = src[(i + 1) % src.length], ia = inside(a), ib = inside(b);
        if (ia) out.push(a);
        if (ia !== ib) out.push(cut(a, b));
      }
      if (!out.length) break;
    }
    return out;
  }
  const area = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length]; a += u[0] * v[1] - v[0] * u[1]; } return Math.abs(a) / 2; };

  /* Everything the drawing needs, remembered until the grid, the sheet or the layout changes:
     rect   the edge rectangle (the map area, or the half-hex rectangle)
     cells  hexes on the board: { key, q, r, poly (clipped to rect), excluded }
     bbox   the board's bounding box; off: how far the sheet slides to centre it
     edges  the board's outline as segments (hexes left off as blank count as off the board) */
  let memo = { key: null, g: null };
  function geometry(doc) {
    const L = get(doc), o = MM.Hex.origin(doc);
    const key = JSON.stringify([doc.width, doc.height, doc.hexSize, doc.orient, o.x, o.y, L.edge, L.centre, L.excluded, L.excludedLook, (doc.paper || {}).margin]);
    if (memo.key === key) return memo.g;
    const W = doc.width, H = doc.height, s = doc.hexSize, ex = new Set(L.excluded), eps = s * 1e-4;
    const rect = (L.edge === 'half' && halfRect(doc)) || [0, 0, W, H];
    const cells = [];
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    // (one hex beyond the map: a hex whose centre is off the map can still reach onto it)
    for (const [q, r] of MM.Hex.cover(doc, 1)) {
      const [cx, cy] = MM.Hex.center(q, r, doc), c = MM.Hex.corners(cx, cy, s, doc.orient);
      let poly;
      if (L.edge === 'whole') {
        if (!c.every((p) => p[0] >= -eps && p[0] <= W + eps && p[1] >= -eps && p[1] <= H + eps)) continue;
        poly = c;
        for (const p of c) { bx0 = Math.min(bx0, p[0]); by0 = Math.min(by0, p[1]); bx1 = Math.max(bx1, p[0]); by1 = Math.max(by1, p[1]); }
      } else {
        poly = clipPoly(c, rect);
        if (poly.length < 3 || area(poly) < s * s * 1e-7) continue; // only the zero-area touches: a clipped map keeps every scrap of hex
      }
      const k = MM.Hex.key(q, r);
      cells.push({ key: k, q, r, poly, excluded: ex.has(k) });
    }
    const bbox = L.edge === 'whole' && cells.length ? [bx0, by0, bx1, by1] : rect;
    const off = L.centre && L.edge !== 'clip' ? { x: (bbox[0] + bbox[2] - W) / 2, y: (bbox[1] + bbox[3] - H) / 2 } : { x: 0, y: 0 };
    // the outline: every cell edge that no other board cell shares
    const seen = new Map(), pt = (p) => Math.round(p[0] * 100) + ',' + Math.round(p[1] * 100);
    for (const c of cells) {
      if (c.excluded && L.excludedLook === 'blank') continue;
      for (let i = 0; i < c.poly.length; i++) {
        const a = c.poly[i], b = c.poly[(i + 1) % c.poly.length], ka = pt(a), kb = pt(b);
        if (ka === kb) continue;
        const k = ka < kb ? ka + '|' + kb : kb + '|' + ka;
        if (seen.has(k)) seen.delete(k); else seen.set(k, [a, b]);
      }
    }
    const g = { rect, cells, bbox, off, edges: [...seen.values()], paths: null };
    memo = { key, g };
    return g;
  }
  // the sheet in map units (the map area is 0..width, 0..height), slid by the centring
  function sheet(doc) {
    const m = ((doc.paper && doc.paper.margin) || 0) * MM.PXMM, off = applies(doc) && get(doc).centre ? geometry(doc).off : { x: 0, y: 0 };
    return { x: -m + off.x, y: -m + off.y, w: doc.width + 2 * m, h: doc.height + 2 * m, off };
  }
  // a reserved space in map units
  function spaceRect(doc, sp) {
    const sh = sheet(doc), u = MM.PXMM;
    return [sh.x + sp.x * u, sh.y + sp.y * u, sp.w * u, sp.h * u];
  }
  // the hexes whose centres fall inside a map-unit rectangle (rectangle selection)
  function hexesIn(doc, x0, y0, x1, y1) {
    const out = [], [a0, a1] = [Math.min(x0, x1), Math.max(x0, x1)], [b0, b1] = [Math.min(y0, y1), Math.max(y0, y1)];
    for (const [q, r] of MM.Hex.cover(doc, 1)) {
      const [cx, cy] = MM.Hex.center(q, r, doc);
      if (cx >= a0 && cx <= a1 && cy >= b0 && cy <= b1) out.push(MM.Hex.key(q, r));
    }
    return out;
  }
  // exclude (on) or restore (!on) hexes by key; returns how many changed
  function setExcluded(doc, keys, on) {
    if (!on && !doc.layout) return 0; // nothing to restore: no layout is made for it
    const L = ensure(doc), set = new Set(L.excluded), n = set.size;
    for (const k of keys) on ? set.add(k) : set.delete(k);
    const changed = Math.abs(set.size - n);
    if (changed) L.excluded = [...set].sort();
    return changed;
  }

  /* ---------- drawing (browser) ---------- */
  function paths(doc, g) {
    if (g.paths) return g.paths;
    const L = get(doc), poly = (P, pts) => { P.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) P.lineTo(pts[i][0], pts[i][1]); P.closePath(); };
    const cut = new Path2D(), excluded = new Path2D(), board = new Path2D(), outline = new Path2D(), solid = new Path2D();
    // the cut-away ground: the map area less the edge shape
    // (reaching past the map area, which is background anyway, so no hairline of map shows along its edge)
    const pad = doc.hexSize * 2, outer = (P) => P.rect(-pad, -pad, doc.width + 2 * pad, doc.height + 2 * pad);
    if (L.edge !== 'clip') {
      outer(cut);
      if (L.edge === 'half') cut.rect(g.rect[0], g.rect[1], g.rect[2] - g.rect[0], g.rect[3] - g.rect[1]);
      else for (const c of g.cells) poly(cut, c.poly);
    }
    // on paper, the cut-away ground and the excluded hexes in one shape (two fills would leave a hairline between)
    outer(solid);
    let nEx = 0;
    for (const c of g.cells) {
      if (c.excluded) { poly(excluded, c.poly); nEx++; } else poly(solid, c.poly);
      if (!(c.excluded && L.excludedLook === 'blank')) poly(board, c.poly);
    }
    for (const [a, b] of g.edges) { outline.moveTo(a[0], a[1]); outline.lineTo(b[0], b[1]); }
    g.paths = { cut, excluded, nEx, board, outline, solid };
    return g.paths;
  }
  const background = (doc) => (doc.paper && doc.paper.marginColor) || '#ffffff';

  /* Draw the layout over a finished map. ctx is in map units, the map area at 0..width × 0..height, and should be
     clipped to the sheet (Layout.sheet). opt.editor: the editor's view (excluded hexes faded and marked, reserved
     spaces marked); opt.px: one screen pixel in map units there. */
  function paint(ctx, doc, opt = {}) {
    if (!active(doc)) return;
    const L = get(doc), g = geometry(doc), P = paths(doc, g), bg = background(doc), px = opt.px || 1;
    ctx.save();
    ctx.fillStyle = bg;
    if (!opt.editor && (L.edge !== 'clip' || P.nEx)) ctx.fill(P.solid, 'evenodd');
    else if (L.edge !== 'clip') ctx.fill(P.cut, 'evenodd');
    if (P.nEx) {
      // the editor leaves a little of what is under an excluded hex showing
      if (opt.editor) { ctx.globalAlpha = 0.72; ctx.fill(P.excluded); ctx.globalAlpha = 1; }
      if (L.excludedLook === 'outline') {
        const st = doc.style;
        ctx.strokeStyle = st.gridColor || '#2c2c28';
        ctx.globalAlpha = Math.max(0.4, st.gridAlpha ?? 0.7);
        ctx.lineWidth = Math.max((st.gridWidth || 0.026) * doc.hexSize, 0.12 * MM.PXMM);
        ctx.lineJoin = 'round';
        ctx.stroke(P.excluded);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
    drawBorder(ctx, doc, L, g, P, bg);
    for (const sp of L.spaces) {
      const [x, y, w, h] = spaceRect(doc, sp);
      ctx.fillStyle = sp.fill || bg;
      ctx.fillRect(x, y, w, h);
      if (sp.outline && sp.outlineWidth > 0) {
        const lw = Math.min(sp.outlineWidth * MM.PXMM, w / 2, h / 2);
        ctx.strokeStyle = sp.outlineColor; ctx.lineWidth = lw; ctx.lineJoin = 'miter';
        ctx.strokeRect(x + lw / 2, y + lw / 2, w - lw, h - lw);
      }
    }
    if (opt.editor) {
      ctx.save();
      if (P.nEx) {
        ctx.fillStyle = 'rgba(192,57,43,.12)'; ctx.fill(P.excluded);
        ctx.strokeStyle = 'rgba(192,57,43,.85)'; ctx.lineWidth = 1.2 * px; ctx.setLineDash([4 * px, 3 * px]);
        ctx.stroke(P.excluded);
        ctx.setLineDash([]);
      }
      L.spaces.forEach((sp, i) => {
        const [x, y, w, h] = spaceRect(doc, sp);
        ctx.strokeStyle = opt.selectedSpace === sp.id ? '#ffd36a' : 'rgba(40,110,200,.85)';
        ctx.lineWidth = (opt.selectedSpace === sp.id ? 2 : 1.2) * px; ctx.setLineDash([5 * px, 3 * px]);
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(40,110,200,.85)'; ctx.font = `600 ${11 * px}px system-ui`; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
        ctx.fillText('Space ' + (i + 1), x + 4 * px, y + 3 * px);
      });
      ctx.restore();
    }
  }
  /* Keep the border outside the board when the sheet has room for it.
     A double border is two lines of the set width with a gap of the same width: 3× as wide in all. */
  function drawBorder(ctx, doc, L, g, P, bg) {
    const b = L.border;
    if (b.style === 'none' || !(b.width > 0)) return;
    const w = b.width * MM.PXMM, t = b.style === 'double' ? 3 * w : w, big = 1e6;
    const outside = new Path2D();
    let line;
    if (b.shape === 'hex' && g.cells.length) {
      // Flip the stroke to the inside if the outside would be cut off by the sheet.
      const sh = sheet(doc), [left, top, right, bottom] = g.bbox;
      if (Math.min(left - sh.x, top - sh.y, sh.x + sh.w - right, sh.y + sh.h - bottom) >= t - 1e-6) {
        outside.rect(-big, -big, 2 * big, 2 * big);
      }
      outside.addPath(P.board);
      line = P.outline;
    } else {
      let [x0, y0, x1, y1] = g.bbox;
      const sh = sheet(doc);
      // no room on the sheet outside the board: that side of the border comes in over the edge of the map
      x0 += Math.max(0, t - (x0 - sh.x)); y0 += Math.max(0, t - (y0 - sh.y));
      x1 -= Math.max(0, t - (sh.x + sh.w - x1)); y1 -= Math.max(0, t - (sh.y + sh.h - y1));
      outside.rect(-big, -big, 2 * big, 2 * big);
      outside.rect(x0, y0, x1 - x0, y1 - y0);
      line = new Path2D();
      line.rect(x0, y0, x1 - x0, y1 - y0);
    }
    ctx.save();
    ctx.clip(outside, 'evenodd');
    ctx.lineJoin = b.shape === 'hex' ? 'round' : 'miter';
    ctx.lineCap = 'round';
    const stroke = (lw, col) => { ctx.lineWidth = lw; ctx.strokeStyle = col; ctx.stroke(line); };
    if (b.style === 'double') { stroke(6 * w, b.color); stroke(4 * w, bg); stroke(2 * w, b.color); }
    else stroke(2 * w, b.color);
    ctx.restore();
  }

  MM.Layout = { EDGES, BORDERS, SHAPES, LOOKS, defaults, normalize, space, applies, get, ensure, active, halfRect, clipPoly, geometry, sheet, spaceRect, hexesIn, setExcluded, paint, background };
})();
