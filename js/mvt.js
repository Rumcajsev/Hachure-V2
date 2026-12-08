/* Mapbox Vector Tile reader (the .pbf tiles of OpenMapTiles-style servers such as OpenFreeMap), no library.
   MM.Mvt.decode(bytes, wanted) -> { layerName: [{ tags, type, lines }] } for the layers named in `wanted` (all when
   omitted). lines are arrays of [x, y] in tile units, 0..extent (also returned per layer as .extent).
   Only what line data needs: points and polygons come back as their rings, unclassified. No DOM. */
(function () {
  const MM = window.MM;

  // a protobuf reader over a Uint8Array
  function Reader(buf, pos = 0, end = buf.length) { this.buf = buf; this.pos = pos; this.end = end; }
  Reader.prototype.varint = function () {
    let r = 0, s = 1, b;
    do { b = this.buf[this.pos++]; r += (b & 0x7f) * s; s *= 128; } while (b & 0x80);
    return r;
  };
  Reader.prototype.sub = function () { const n = this.varint(), r = new Reader(this.buf, this.pos, this.pos + n); this.pos += n; return r; };
  Reader.prototype.skip = function (wire) {
    if (wire === 0) this.varint();
    else if (wire === 1) this.pos += 8;
    else if (wire === 2) { const n = this.varint(); this.pos += n; }
    else if (wire === 5) this.pos += 4;
    else throw new Error('vector tile: unknown wire type ' + wire);
  };
  const utf8 = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;
  Reader.prototype.string = function () { const r = this.sub(); return utf8.decode(this.buf.subarray(r.pos, r.end)); };
  Reader.prototype.packed = function () { const r = this.sub(), out = []; while (r.pos < r.end) out.push(r.varint()); return out; };

  function value(r) {
    let v = null;
    while (r.pos < r.end) {
      const k = r.varint(), f = k >> 3, w = k & 7;
      if (f === 1) v = r.string();
      else if (f === 2) { v = new DataView(r.buf.buffer, r.buf.byteOffset + r.pos, 4).getFloat32(0, true); r.pos += 4; }
      else if (f === 3) { v = new DataView(r.buf.buffer, r.buf.byteOffset + r.pos, 8).getFloat64(0, true); r.pos += 8; }
      else if (f === 4 || f === 5) v = r.varint();
      else if (f === 6) { const n = r.varint(); v = n % 2 ? -(n + 1) / 2 : n / 2; }
      else if (f === 7) v = !!r.varint();
      else r.skip(w);
    }
    return v;
  }
  // geometry commands -> lines: MoveTo starts a line, LineTo extends it, ClosePath closes a ring
  function geometry(cmds) {
    const lines = [];
    let x = 0, y = 0, cur = null;
    for (let i = 0; i < cmds.length;) {
      const c = cmds[i++], id = c & 7, n = c >> 3;
      if (id === 7) { if (cur && cur.length) cur.push(cur[0].slice()); continue; }
      for (let j = 0; j < n; j++) {
        const dx = cmds[i++], dy = cmds[i++];
        x += (dx >> 1) ^ -(dx & 1); y += (dy >> 1) ^ -(dy & 1);
        if (id === 1) { cur = [[x, y]]; lines.push(cur); } else cur.push([x, y]);
      }
    }
    return lines;
  }
  function layer(r, wanted) {
    let name = '', extent = 4096;
    const keys = [], vals = [], raw = [];
    while (r.pos < r.end) {
      const k = r.varint(), f = k >> 3, w = k & 7;
      if (f === 1) { name = r.string(); if (wanted && !wanted.has(name)) return null; }
      else if (f === 2) raw.push(r.sub());
      else if (f === 3) keys.push(r.string());
      else if (f === 4) vals.push(value(r.sub()));
      else if (f === 5) extent = r.varint();
      else r.skip(w);
    }
    const feats = raw.map((fr) => {
      let tags = {}, type = 0, geom = [];
      while (fr.pos < fr.end) {
        const k = fr.varint(), f = k >> 3, w = k & 7;
        if (f === 2) { const t = fr.packed(); for (let i = 0; i < t.length; i += 2) tags[keys[t[i]]] = vals[t[i + 1]]; }
        else if (f === 3) type = fr.varint();
        else if (f === 4) geom = fr.packed();
        else fr.skip(w);
      }
      return { tags, type, lines: geometry(geom) };
    });
    feats.extent = extent;
    return { name, feats };
  }
  function decode(bytes, wanted) {
    const r = new Reader(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)), out = {};
    const want = wanted ? new Set(wanted) : null;
    while (r.pos < r.end) {
      const k = r.varint(), f = k >> 3, w = k & 7;
      if (f === 3) { const L = layer(r.sub(), want); if (L) out[L.name] = L.feats; }
      else r.skip(w);
    }
    return out;
  }

  MM.Mvt = { decode };
})();
