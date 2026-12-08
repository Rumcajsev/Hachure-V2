/* Rivers and roads from OpenStreetMap (© OpenStreetMap contributors, ODbL), via the Overpass API: one query with
   `out geom` (each way comes with its own coordinates), trying the mirrors in turn. Which kinds of road and waterway
   are asked for depends on the scale, so a big map does not pull in every farm track. Answers are kept in the
   browser (IndexedDB), because Overpass is slow and shared: a reload does not ask again. No other DOM. */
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
    const ways = [], stats = {}, inMap = (x, y) => x >= 0 && y >= 0 && x <= doc.width && y <= doc.height;
    for (const e of json.elements || []) {
      if (e.type !== 'way' || !e.geometry || e.geometry.length < 2) continue;
      const t = e.tags || {}, type = TYPES[t.highway] ? t.highway : TYPES[t.waterway] ? t.waterway : null;
      if (!type) continue;
      const pts = e.geometry.map((g) => Geo.toMap(doc.geo, g.lat, g.lon));
      const w = { id: e.id, kind: TYPES[type].kind, type, name: t.name || '', ref: t.ref || '', bridge: !!t.bridge && t.bridge !== 'no', tunnel: !!t.tunnel && t.tunnel !== 'no', intermittent: t.intermittent === 'yes', pts };
      ways.push(w);
      // length inside the map (a segment counts when its middle is on the map)
      let len = 0;
      for (let i = 1; i < pts.length; i++) if (inMap((pts[i][0] + pts[i - 1][0]) / 2, (pts[i][1] + pts[i - 1][1]) / 2)) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (len > 0) { const s = stats[type] || (stats[type] = { n: 0, km: 0 }); s.n++; s.km += (len * doc.geo.mpu) / 1000; }
    }
    // water under roads; within each, small kinds first
    const order = Object.keys(TYPES);
    ways.sort((a, b) => (a.kind === b.kind ? order.indexOf(b.type) - order.indexOf(a.type) : a.kind === 'water' ? -1 : 1));
    return { ways, stats, filter: f, mirror, cached };
  }

  MM.Osm = { TYPES, MIRRORS, filters, query, riversRoads };
})();
