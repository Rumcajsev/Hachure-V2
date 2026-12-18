/* Parse and migrate detached data before the editor takes a checkpoint. */
(function (MM) {
  const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const finite = Number.isFinite;
  const positive = n => finite(n) && n > 0;
  const position = p => object(p) && finite(p.x) && finite(p.y);
  const point = p => Array.isArray(p) && finite(p[0]) && finite(p[1]);
  const path = (p, min = 2) => object(p) && Array.isArray(p.pts) && p.pts.length >= min && p.pts.every(point);
  function check(ok, field) {
    if (!ok) throw new Error('Invalid ' + field + '.');
  }
  function list(o, key, valid) {
    if (key in o) check(Array.isArray(o[key]) && o[key].every(v => valid(v)), key);
  }
  function parse(text, kind) {
    const data = JSON.parse(text);
    check(object(data), 'JSON document');
    if (data.fileType && data.fileType !== kind) throw new Error('Expected a ' + kind + ' file.');
    if (data.fileVersion != null && data.fileVersion !== 1) throw new Error('Unsupported file version.');
    delete data.fileType;
    delete data.fileVersion;
    return data;
  }
  function style(raw) {
    check(object(raw), 'style');
    let migrated = MM.migrateHillStyle(raw);
    if (MM.migrateOperationalStyle) migrated = MM.migrateOperationalStyle(migrated);
    if (MM.migrateImperialStyle) migrated = MM.migrateImperialStyle(migrated);
    const out = structuredClone(MM.DEFAULT_STYLE);
    for (const [k, v] of Object.entries(migrated)) {
      if (!Object.hasOwn(out, k)) continue;
      const def = out[k];
      if (Array.isArray(def)) {
        check(Array.isArray(v) && v.length === def.length && v.every((item, i) => typeof item === typeof def[i]), k);
      } else if (def != null) {
        check(typeof v === typeof def && (typeof v !== 'number' || finite(v)), k);
      }
      out[k] = v;
    }
    if (out.look === 'ink' || out.look === 'topo') out.look = 'watercolour';
    check(Object.hasOwn(MM.LOOKS, out.look), 'look');
    return out;
  }
  function readStyle(text) {
    const data = parse(text, 'style');
    check(!('hexes' in data || 'paper' in data || 'style' in data) &&
      Object.keys(data).some(k => Object.hasOwn(MM.DEFAULT_STYLE, k)), 'style file');
    return style(data);
  }
  function readMap(text) {
    const d = parse(text, 'map');
    check(positive(d.hexSize) && object(d.hexes), 'map file (use Import style for styles)');
    const def = MM.newDoc();
    check(d.version == null || (Number.isInteger(d.version) && d.version >= 1 && d.version <= def.version), 'map version');
    if (d.kind != null) check(['hex', 'area', 'campaign'].includes(d.kind), 'map kind');
    if (d.orient != null) check(['flat', 'pointy'].includes(d.orient), 'grid orientation');
    if (d.gridOffset != null) check(position(d.gridOffset), 'grid offset');
    if (d.paper != null) {
      const p = d.paper;
      check(object(p) && (Object.hasOwn(MM.PAPERS, p.size) ||
        (p.size === 'custom' && positive(p.w) && positive(p.h))), 'paper');
      check(p.margin == null || (finite(p.margin) && p.margin >= 0), 'margin');
    } else check(positive(d.width) && positive(d.height), 'sheet size');
    MM.applyPaper(d, d.paper || MM.paperFromSize(d));
    check(positive(d.width) && positive(d.height) && d.width * d.height / d.hexSize ** 2 < 1e8, 'grid dimensions');
    delete d.preset;
    d.style = style(d.style === undefined ? {} : d.style);
    for (const [k, h] of Object.entries(d.hexes)) {
      check(/^-?\d+,-?\d+$/.test(k) && object(h) && (h.e == null || finite(h.e)), 'terrain cell');
    }
    for (const k of ['parcels', 'roads', 'rivers', 'bigRivers', 'works', 'forts', 'towns', 'houses', 'crossings', 'labels', 'markers']) {
      const min = ['parcels', 'bigRivers'].includes(k) ? 3 : 2;
      list(d, k, ['parcels', 'roads', 'rivers', 'bigRivers', 'works'].includes(k) ? p => path(p, min) : position);
      d[k] ??= [];
    }
    for (const m of d.markers) {
      if (!m.mode) continue; // original lettered hex
      check(['symbol','line','area'].includes(m.mode), 'annotation type');
      if (m.mode !== 'symbol') {
        check(Array.isArray(m.points) && m.points.length >= (m.mode === 'line' ? 4 : 6) &&
          m.points.length % 2 === 0 && m.points.every(finite), 'annotation points');
      } else check(m.points == null, 'symbol geometry');
      for (const key of ['size','weight','factor']) if (m[key] != null) check(positive(m[key]), 'annotation ' + key);
      if (m.bitmap != null) check(typeof m.bitmap === 'string' && /^[A-Za-z0-9+/]{87382}==$/.test(m.bitmap), 'symbol image');
    }
    check(d.labels.every(l => typeof l.text === 'string'), 'label text');
    d.gridOffset ??= { x: 0, y: 0 };
    for (const r of d.rivers) MM.migrateRiver(r, d.style);
    for (const t of d.towns) MM.migrateTown(t);
    if (d.geo && !MM.Geo.valid(d.geo)) delete d.geo;
    for (const k of ['heights', 'landCover', 'lines']) {
      const layer = d[k];
      if (layer == null) continue;
      check(object(layer) && object(layer.at) && finite(layer.at.q) && finite(layer.at.r), k);
      if (k === 'lines') {
        check(Array.isArray(layer.lines), k);
        list(layer, 'lines', l => object(l) && Array.isArray(l.p) && l.p.length >= 4 &&
          l.p.length % 2 === 0 && l.p.every(finite));
        if (layer.roads != null) {
          check(Array.isArray(layer.roads), k + '.roads');
          list(layer, 'roads', l => object(l) && Array.isArray(l.p) && l.p.length >= 4 &&
            l.p.length % 2 === 0 && l.p.every(finite));
        }
      } else {
        check(object(layer.hexes) && Object.values(layer.hexes).every(Array.isArray), k);
        // land cover's land types of hexes with water in them (js/import.js): worked out again when broken
        if (k === 'landCover' && layer.land != null && (!object(layer.land) || !Object.values(layer.land).every(finite))) delete layer.land;
      }
    }
    // imported shores (js/coast.js): rings of finite points; a broken one is dropped, the map still opens
    if (d.coast != null) {
      const c = d.coast, pt = p => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]);
      if (!object(c) || !Array.isArray(c.rings) || !finite(c.x) || !finite(c.y) || !finite(c.lat) || !finite(c.lon) || !positive(c.mpu)) delete d.coast;
      else {
        c.rings = c.rings.filter(R => Array.isArray(R) && R.length >= 3 && R.every(pt));
        if (!c.rings.length) delete d.coast;
        else if (!Array.isArray(c.area) || c.area.length !== 4 || !c.area.every(finite)) c.area = [0, 0, d.width, d.height];
        if (c && d.coast) { // settings from before alignment read as the defaults (js/coast.js settings)
          if (c.edited != null) c.edited = c.edited === true;
          if (c.painted != null && !(Array.isArray(c.painted) && c.painted.every(k => typeof k === 'string' && /^-?\d+,-?\d+$/.test(k)))) delete c.painted;
          if (MM.Coast) { c.align = MM.Coast.clampAlign(c.align); c.share = MM.Coast.clampShare(c.share); c.hexRule = MM.Coast.clampRule(c.hexRule); }
        }
      }
    }
    if (d.network != null) {
      check(object(d.network), 'network');
      if (d.network.edits != null) {
        check(object(d.network.edits), 'network edits');
        for (const key of ['removed', 'pinned']) list(d.network.edits, key, id => id != null);
      }
      list(d.network, 'nodes', n => position(n) && n.id != null);
      list(d.network, 'edges', e => object(e) && e.a != null && e.b != null);
    }
    if (d.areas != null) {
      check(object(d.areas), 'areas');
      for (const k of ['keys', 'corners', 'list']) list(d.areas, k, position);
      const corners = new Set(d.areas.corners?.map(c => c.id));
      const ids = new Set(d.areas.list?.map(a => a.id));
      list(d.areas, 'borders', b => path(b) && corners.has(b.a) && corners.has(b.b) &&
        (b.l === null || ids.has(b.l)) && (b.r === null || ids.has(b.r)));
      const p = d.areas.params;
      if (p != null) check(object(p) && ['min', 'max'].every(k => !(k in p) || positive(p[k])), 'area dimensions');
    }
    if (d.layout != null) d.layout = MM.Layout.normalize(d.layout); // production layout (js/layout.js); older maps have none
    MM.Campaign.normalize(d);
    MM.Areas.normalize(d);
    if (d.trace) {
      const t = d.trace;
      check(position(t) && positive(t.w) && positive(t.h) && positive(t.scale), 'trace placement');
      d.trace = Object.assign(MM.Trace.defaults(), t);
      if (!t.id) d.trace.id = MM.uid();
      if (t.data) {
        const image = MM.Trace.dataURLToBlob(t.data);
        // An embedded image must never overwrite another draft's local reference.
        d.trace.id = MM.uid();
        MM.Trace.putBlob(d.trace.id, image);
        delete d.trace.data;
      }
    }
    return d;
  }
  MM.Files = {
    readMap, readStyle,
    encode: (data, fileType) => JSON.stringify({ ...data, fileType, fileVersion: 1 }, null, fileType === 'style' ? 2 : 0),
  };
})(window.MM);
