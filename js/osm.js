/* Rivers and roads from OpenStreetMap (© OpenStreetMap contributors, ODbL), from one of two sources:
   * OpenFreeMap vector tiles (riversRoadsOfm, the default): fast and reliable (a CDN, about 0.1 s a tile, cached by
     the browser), a few weeks old. OpenMapTiles classes: village streets and country lanes are one "minor" class,
     and road names come in a separate layer (names[]).
   * the Overpass API (riversRoads): live OSM with every tag, but a shared service that can take a minute or fail.
     One query with `out geom`, trying the mirrors in turn; answers are kept in the browser (IndexedDB).
   Which kinds of road and waterway are kept depends on the scale, so a big map does not pull in every farm track.
   No other DOM. */
(function () {
  const MM = window.MM;
  const Geo = MM.Geo;
  // the main server, its second front door, then independent mirrors (the last is slow but often up)
  const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://lz4.overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
  const BUSY = new Set([429, 502, 503, 504]); // overloaded for now: worth asking again in a few seconds
  const sleep = (ms, signal) => new Promise((res, rej) => {
    const t = setTimeout(res, ms);
    if (signal) signal.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('aborted', 'AbortError')); }, { once: true });
  });

  // OSM highway / waterway values: label, colour, line width (screen px), dash
  const TYPES = {
    motorway: { kind: 'road', label: 'Motorway', color: '#c0392b', w: 3.2 },
    trunk: { kind: 'road', label: 'Trunk road', color: '#d35400', w: 2.8 },
    primary: { kind: 'road', label: 'Primary road', color: '#e08e0b', w: 2.5 },
    secondary: { kind: 'road', label: 'Secondary road', color: '#c9a227', w: 2.1 },
    tertiary: { kind: 'road', label: 'Tertiary road', color: '#8c7f3a', w: 1.7 },
    unclassified: { kind: 'road', label: 'Minor road', color: '#6b6457', w: 1.4 },
    track: { kind: 'road', label: 'Track', color: '#8b5a2b', w: 1.3, dash: [5, 3] },
    river: { kind: 'water', label: 'River', color: '#1f5fd1', w: 3.2 },
    canal: { kind: 'water', label: 'Canal', color: '#2b8fd0', w: 2.6 },
    stream: { kind: 'water', label: 'Stream', color: '#3f9be0', w: 1.7 },
    ditch: { kind: 'water', label: 'Ditch', color: '#78b6e4', w: 1.1, dash: [3, 2] },
    drain: { kind: 'water', label: 'Drain', color: '#78b6e4', w: 1.1, dash: [3, 2] },
  };

  // what to ask for at a scale (metres per hex)
  function filters(mph) {
    if (mph <= 600) return { highway: ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'track'], waterway: ['river', 'canal', 'stream', 'ditch', 'drain'] };
    if (mph <= 2000) return { highway: ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], waterway: ['river', 'canal', 'stream'] };
    if (mph <= 6000) return { highway: ['motorway', 'trunk', 'primary', 'secondary'], waterway: ['river', 'canal'] };
    return { highway: ['motorway', 'trunk', 'primary'], waterway: ['river', 'canal'] };
  }
  const query = (b, f) => {
    const box = `(${b.s.toFixed(5)},${b.w.toFixed(5)},${b.n.toFixed(5)},${b.e.toFixed(5)})`;
    return `[out:json][timeout:120];(way["highway"~"^(${f.highway.join('|')})$"]${box};way["waterway"~"^(${f.waterway.join('|')})$"]${box};);out geom;`;
  };

  /* ---------- browser cache of answers (IndexedDB), keyed by the query text ---------- */
  const idb = typeof indexedDB !== 'undefined';
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('hexmap-atelier-geo', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('overpass');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  async function cacheGet(key) {
    if (!idb) return null;
    try {
      const d = await db();
      return await new Promise((res) => { const q = d.transaction('overpass').objectStore('overpass').get(key); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); });
    } catch (e) { return null; }
  }
  async function cachePut(key, val) {
    if (!idb) return;
    try {
      const d = await db(), t = d.transaction('overpass', 'readwrite'), st = t.objectStore('overpass');
      st.put({ at: Date.now(), val }, key);
      // keep the 30 newest answers
      const all = await new Promise((res) => { const q = st.getAllKeys(); q.onsuccess = () => res(q.result); q.onerror = () => res([]); });
      if (all.length > 30) {
        const ages = await Promise.all(all.map((k) => new Promise((res) => { const q = st.get(k); q.onsuccess = () => res([k, (q.result || {}).at || 0]); q.onerror = () => res([k, 0]); })));
        ages.sort((a, b) => a[1] - b[1]).slice(0, all.length - 30).forEach(([k]) => st.delete(k));
      }
    } catch (e) { /* storage full or blocked: just do without the cache */ }
  }

  /* Ask Overpass, mirror by mirror. A mirror whose database is down still answers 200, with an HTML page, so the
     answer only counts when it parses as JSON. A busy server (429, 502–504) is asked twice more, after 3 and 8 s.
     Returns { json, mirror, cached }. */
  async function overpass(q, opt = {}) {
    const hit = await cacheGet(q);
    if (hit) return { json: hit.val, mirror: 'browser cache', cached: true };
    const errs = [];
    for (const url of MIRRORS) {
      if (opt.signal && opt.signal.aborted) throw new DOMException('aborted', 'AbortError');
      if (opt.onMirror) opt.onMirror(new URL(url).host);
      try {
        let res;
        for (let attempt = 0; ; attempt++) {
          res = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), signal: opt.signal });
          if (!BUSY.has(res.status) || attempt >= 2) break;
          if (opt.onMirror) opt.onMirror(new URL(url).host + ` (busy, asking again)`);
          await sleep(attempt ? 8000 : 3000, opt.signal);
        }
        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        let json;
        try { json = JSON.parse(text); } catch (e) { throw new Error('not JSON (' + (text.match(/Error<\/strong>: ([^<]{0,80})/) || [, 'server error'])[1] + ')'); }
        if (json.remark && /runtime error|timed out/i.test(json.remark)) throw new Error(json.remark.slice(0, 100));
        await cachePut(q, json);
        return { json, mirror: new URL(url).host, cached: false };
      } catch (e) {
        if (opt.signal && opt.signal.aborted) throw e;
        errs.push(`${new URL(url).host}: ${e.message}`);
      }
    }
    throw new Error('every Overpass server failed: ' + errs.join('; '));
  }

  /* The rivers and roads over the map plus one hex on every side, in map units.
     Returns { ways: [{ id, kind, type, name, ref, bridge, tunnel, intermittent, pts }], stats: {type: {n, km}} for the
     map area itself, filter, mirror, cached }. opt: { signal, onMirror(host) } */
  async function riversRoads(doc, opt = {}) {
    const m = doc.hexSize * Math.sqrt(3), f = filters(Geo.metresPerHex(doc));
    const { json, mirror, cached } = await overpass(query(Geo.bbox(doc, m), f), opt);
    const ways = [];
    for (const e of json.elements || []) {
      if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
      const t = e.tags || {}, type = TYPES[t.highway] ? t.highway : TYPES[t.waterway] ? t.waterway : null;
      if (!type) continue;
      const pts = e.geometry.map((g) => Geo.toMap(doc.geo, g.lat, g.lon));
      ways.push({ id: e.id, kind: TYPES[type].kind, type, name: t.name || '', ref: t.ref || '', bridge: !!t.bridge && t.bridge !== 'no', tunnel: !!t.tunnel && t.tunnel !== 'no', intermittent: t.intermittent === 'yes', pts });
    }
    return Object.assign(finish(doc, ways), { filter: f, mirror, cached, source: 'overpass' });
  }

  // km of each kind inside the map (a segment counts when its middle is on the map), and the drawing order:
  // water under roads; within each, small kinds first
  function finish(doc, ways) {
    const stats = {}, inMap = (x, y) => x >= 0 && y >= 0 && x <= doc.width && y <= doc.height;
    for (const w of ways) {
      const pts = w.pts;
      let len = 0;
      for (let i = 1; i < pts.length; i++) if (inMap((pts[i][0] + pts[i - 1][0]) / 2, (pts[i][1] + pts[i - 1][1]) / 2)) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (len > 0) { const s = stats[w.type] || (stats[w.type] = { n: 0, km: 0 }); s.n++; s.km += (len * doc.geo.mpu) / 1000; }
    }
    const order = Object.keys(TYPES);
    ways.sort((a, b) => (a.kind === b.kind ? order.indexOf(b.type) - order.indexOf(a.type) : a.kind === 'water' ? -1 : 1));
    return { ways, stats };
  }

  /* ---------- OpenFreeMap vector tiles ---------- */
  const OFM = 'https://tiles.openfreemap.org/planet';
  // OpenMapTiles transportation classes -> our types ("minor" holds unclassified lanes and residential streets alike)
  const OFM_ROAD = { motorway: 'motorway', trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', minor: 'unclassified', track: 'track' };
  let tilejson = null;
  async function ofmTileUrl(signal) {
    if (!tilejson) tilejson = fetch(OFM, { signal }).then((r) => { if (!r.ok) throw new Error(`OpenFreeMap: HTTP ${r.status}`); return r.json(); })
      .catch((e) => { tilejson = null; throw e; });
    const tj = await tilejson, url = tj.tiles[0], m = url.match(/\/(\d{4})(\d\d)(\d\d)_/);
    return { url, version: m ? `${m[1]}-${m[2]}-${m[3]}` : '' };
  }
  // the parts of a line inside the square [0, e]² (tiles overlap a little at their edges; this keeps each piece once)
  function clipToTile(L, e) {
    const out = [];
    let cur = null;
    for (let i = 1; i < L.length; i++) {
      let [x0, y0] = L[i - 1], [x1, y1] = L[i], t0 = 0, t1 = 1;
      const dx = x1 - x0, dy = y1 - y0;
      let ok = true;
      for (const [p, q] of [[-dx, x0], [dx, e - x0], [-dy, y0], [dy, e - y0]]) {
        if (p === 0) { if (q < 0) { ok = false; break; } continue; }
        const r = q / p;
        if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; } else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
      }
      if (!ok) { cur = null; continue; }
      const a = [x0 + t0 * dx, y0 + t0 * dy], b = [x0 + t1 * dx, y0 + t1 * dy];
      if (!cur || t0 > 0) { cur = [a]; out.push(cur); }
      cur.push(b);
      if (t1 < 1) cur = null;
    }
    return out.filter((l) => l.length > 1);
  }
  /* The same result as riversRoads, from OpenFreeMap's tiles: zoom 14 (full detail), or lower on a big map so it
     needs at most about 200 tiles (a 60 km map stays at zoom 12; below that the tiles drop canals). Adds names: [{ type, name, ref, pts }] (the road-name lines), version (OSM data
     date), zoom and tiles. opt: { signal, onProgress(done, total) } */
  async function riversRoadsOfm(doc, opt = {}) {
    const m = doc.hexSize * Math.sqrt(3), f = filters(Geo.metresPerHex(doc)), want = new Set([...f.highway, ...f.waterway]);
    const b = Geo.bbox(doc, m);
    let z = 14, tiles = Geo.merc.tiles(b, z);
    while (tiles.length > 200 && z > 6) tiles = Geo.merc.tiles(b, --z);
    const { url, version } = await ofmTileUrl(opt.signal);
    const got = await MM.Sources.fetchTiles(tiles, (z, x, y) => url.replace('{z}', z).replace('{x}', x).replace('{y}', y),
      async (blob) => MM.Mvt.decode(new Uint8Array(await blob.arrayBuffer()), ['transportation', 'transportation_name', 'waterway']), opt);
    const ways = [], names = [];
    for (const t of tiles) {
      const d = got.get(t.z + '/' + t.x + '/' + t.y);
      if (!d) continue;
      const lines = (feats) => {
        const e = feats.extent || 4096, out = [];
        for (const L of feats.lines) for (const c of clipToTile(L, e))
          out.push(c.map(([x, y]) => Geo.toMap(doc.geo, Geo.merc.lat(t.y + y / e, t.z), Geo.merc.lon(t.tx + x / e, t.z))));
        return out;
      };
      for (const ft of d.transportation || []) {
        const tg = ft.tags, type = OFM_ROAD[tg.class];
        if (!type || !want.has(type) || tg.ramp) continue;
        for (const pts of lines(Object.assign(ft, { extent: d.transportation.extent })))
          ways.push({ kind: 'road', type, name: '', ref: '', bridge: tg.brunnel === 'bridge', tunnel: tg.brunnel === 'tunnel', intermittent: false, pts });
      }
      for (const ft of d.waterway || []) {
        const tg = ft.tags, type = tg.class;
        if (!TYPES[type] || TYPES[type].kind !== 'water' || !want.has(type)) continue;
        for (const pts of lines(Object.assign(ft, { extent: d.waterway.extent })))
          ways.push({ kind: 'water', type, name: tg.name || '', ref: '', bridge: tg.brunnel === 'bridge', tunnel: tg.brunnel === 'tunnel', intermittent: !!tg.intermittent, pts });
      }
      for (const ft of d.transportation_name || []) {
        const tg = ft.tags, type = OFM_ROAD[tg.class];
        if (!type || !(tg.name || tg.ref)) continue;
        for (const pts of lines(Object.assign(ft, { extent: d.transportation_name.extent }))) names.push({ type, name: tg.name || '', ref: tg.ref || '', pts });
      }
    }
    return Object.assign(finish(doc, ways), { names, filter: f, mirror: 'OpenFreeMap', source: 'ofm', version, zoom: z, tiles: tiles.length, cached: false });
  }

  MM.Osm = { TYPES, MIRRORS, filters, query, riversRoads, riversRoadsOfm };
})();
