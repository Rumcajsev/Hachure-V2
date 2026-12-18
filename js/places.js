/* Settlements from GeoNames (CC-BY 4.0), from the local 1° tiles that tools/geonames.js builds into data/places/.
   Tiles are loaded with <script> tags (a page opened from disk cannot fetch local files), and only the tiles the
   map touches. A tile row is [id, name, lat, lon, feature code, population, historic names?]. */
(function () {
  const MM = window.MM;
  const Geo = MM.Geo;
  // Local copies (from disk or a local server) read data/places/; the hosted app reads its own Pages project.
  const local = location.protocol === 'file:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const BASE = local ? 'data/places/' : 'https://places.hachure.app/';

  // GeoNames feature codes of class P: what each means, and the group the check layer draws it as
  const CODES = {
    PPL: 'populated place', PPLA: 'seat of a first-order division', PPLA2: 'seat of a second-order division', PPLA3: 'seat of a third-order division',
    PPLA4: 'seat of a fourth-order division', PPLA5: 'seat of a fifth-order division', PPLC: 'capital', PPLG: 'seat of government',
    PPLCH: 'historical capital', PPLF: 'farm village', PPLH: 'historical populated place', PPLL: 'locality', PPLQ: 'abandoned place',
    PPLR: 'religious populated place', PPLS: 'populated places', PPLW: 'destroyed place', PPLX: 'section of a place', STLMT: 'settlement',
  };
  const GROUPS = {
    seat: { label: 'Capitals and seats', color: '#9a2d26', codes: ['PPLC', 'PPLG', 'PPLA', 'PPLA2', 'PPLA3', 'PPLA4', 'PPLA5'] },
    place: { label: 'Towns, villages, hamlets', color: '#2a2520', codes: ['PPL', 'PPLS', 'PPLF', 'PPLR', 'PPLL', 'STLMT'] },
    section: { label: 'Sections of a place', color: '#77736a', codes: ['PPLX'] },
    gone: { label: 'Historical, abandoned, destroyed', color: '#6a3d9a', codes: ['PPLH', 'PPLCH', 'PPLQ', 'PPLW'] },
  };
  const GROUP_OF = {};
  for (const g in GROUPS) for (const c of GROUPS[g].codes) GROUP_OF[c] = g;
  const groupOf = (code) => GROUP_OF[code] || 'place';

  // the 1° tile holding (lat, lon), named by its south-west corner (as tools/geonames.js names them)
  const tileName = (lat, lon) => {
    const la = Math.floor(lat), lo = Math.floor(lon);
    return `${la < 0 ? 'S' : 'N'}${String(Math.abs(la)).padStart(2, '0')}${lo < 0 ? 'W' : 'E'}${String(Math.abs(lo)).padStart(3, '0')}`;
  };

  const scripts = new Map(); // src -> { p: promise, el: script element }
  function loadScript(src) {
    if (!scripts.has(src)) {
      const s = document.createElement('script');
      const p = new Promise((res, rej) => {
        s.onload = () => res();
        s.onerror = () => { scripts.delete(src); s.remove(); rej(new Error('could not load ' + src)); };
      });
      s.src = src; s.async = true;
      document.head.append(s);
      scripts.set(src, { p, el: s });
    }
    return scripts.get(src).p;
  }
  // let go of every loaded tile except `keep` (a tile is loaded again, from disk, when a map needs it)
  function unloadExcept(keep) {
    for (const t of Object.keys(window.PLACES || {})) {
      if (keep.has(t)) continue;
      delete window.PLACES[t];
      const sc = scripts.get(BASE + t + '.js');
      if (sc) { sc.el.remove(); scripts.delete(BASE + t + '.js'); }
    }
  }

  /* The places on the map plus a margin (opt.margin in map units, one hex by default), largest population first,
     each with its map position.
     Returns { places: [{ id, name, lat, lon, code, group, pop, hist, x, y }], counts: {group: n}, tiles, built }.
     Throws a readable error when the tiles have not been built on this computer. */
  async function settlements(doc, opt = {}) {
    try { await loadScript(BASE + '_meta.js'); } catch (e) {
      throw new Error(local
        ? 'there is no settlement data on this computer yet. Run once, in the project folder: node tools/geonames.js (it downloads about 630 MB from GeoNames and builds data/places/).'
        : 'the settlement data could not be loaded. Check your connection and try again; everything else keeps working.');
    }
    const meta = window.PLACES_META, have = new Set(meta.tiles), m = opt.margin ?? doc.hexSize * Math.sqrt(3);
    const b = Geo.bbox(doc, m), names = [];
    for (let la = Math.floor(b.s); la <= Math.floor(b.n); la++)
      for (let lo = Math.floor(b.w); lo <= Math.floor(b.e); lo++) { const t = tileName(la + 0.5, lo + 0.5); if (have.has(t)) names.push(t); }
    let done = 0;
    await Promise.all(names.map((t) => loadScript(BASE + t + '.js').then(() => opt.onProgress && opt.onProgress(++done, names.length))));
    const places = [], counts = {};
    for (const t of names) for (const r of (window.PLACES || {})[t] || []) {
      const [x, y] = Geo.toMap(doc.geo, r[2], r[3]);
      if (x < -m || y < -m || x > doc.width + m || y > doc.height + m) continue;
      const group = groupOf(r[4]);
      places.push({ id: r[0], name: r[1], lat: r[2], lon: r[3], code: r[4], group, pop: r[5], hist: r[6] || null, x, y });
      if (x >= 0 && y >= 0 && x <= doc.width && y <= doc.height) counts[group] = (counts[group] || 0) + 1;
    }
    places.sort((a, b2) => b2.pop - a.pop);
    unloadExcept(new Set(names));
    return { places, counts, tiles: names.length, built: meta.built };
  }

  MM.Places = { CODES, GROUPS, tileName, settlements, unload: () => unloadExcept(new Set()) };
})();
