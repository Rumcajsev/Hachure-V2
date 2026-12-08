/* Land cover: ESA WorldCover 2021 v200 (10 m), read straight from Microsoft Planetary Computer's blob storage.
   No library: each 3° file is a Cloud Optimised GeoTIFF (classic TIFF, 36000² pixels of uint8 class codes, 1024²
   tiles, zlib DEFLATE, no predictor, 6 overview levels). We read its header with one Range request, then only the
   tiles the map touches, and inflate them with the built-in DecompressionStream. No DOM, so Node can use it too.
   © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover
   consortium. CC-BY 4.0. */
(function () {
  const MM = window.MM;
  const Geo = MM.Geo;
  const BASE = 'https://ai4edataeuwest.blob.core.windows.net/esa-worldcover/v200/2021/map/';
  const TOKEN_URL = 'https://planetarycomputer.microsoft.com/api/sas/v1/token/esa-worldcover';

  // class code -> [name, ESA's legend colour]
  const CLASSES = {
    10: ['Tree cover', '#006400'], 20: ['Shrubland', '#ffbb22'], 30: ['Grassland', '#ffff4c'], 40: ['Cropland', '#f096ff'],
    50: ['Built-up', '#fa0000'], 60: ['Bare / sparse vegetation', '#b4b4b4'], 70: ['Snow and ice', '#f0f0f0'],
    80: ['Permanent water', '#0064c8'], 90: ['Herbaceous wetland', '#0096a0'], 95: ['Mangroves', '#00cf75'], 100: ['Moss and lichen', '#fae6a0'],
  };

  // the 3° file holding (lat, lon), named by its south-west corner: N48E003 covers 48–51° N, 3–6° E
  function fileName(lat, lon) {
    const la = Math.floor(lat / 3) * 3, lo = Math.floor(lon / 3) * 3;
    return `${la < 0 ? 'S' : 'N'}${String(Math.abs(la)).padStart(2, '0')}${lo < 0 ? 'W' : 'E'}${String(Math.abs(lo)).padStart(3, '0')}`;
  }

  // an anonymous read token (SAS), kept until a few minutes before it expires
  let tok = null;
  async function token(signal, fresh) {
    if (!fresh && tok && tok.until > Date.now()) return tok.token;
    const res = await fetch(TOKEN_URL, { signal });
    if (!res.ok) throw new Error(`Planetary Computer token: HTTP ${res.status}`);
    const j = await res.json();
    tok = { token: j.token, until: (Date.parse(j['msft:expiry']) || Date.now() + 30 * 60e3) - 5 * 60e3 };
    return tok.token;
  }

  // bytes [start, end) of a file; null when the file does not exist (open sea has no WorldCover tile)
  async function range(name, start, end, signal) {
    const url = (t) => `${BASE}ESA_WorldCover_10m_2021_v200_${name}_Map.tif?${t}`;
    let res = await fetch(url(await token(signal)), { signal, headers: { Range: `bytes=${start}-${end - 1}` } });
    if (res.status === 403) res = await fetch(url(await token(signal, true)), { signal, headers: { Range: `bytes=${start}-${end - 1}` } });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`WorldCover ${name}: HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  /* The file's levels (full size first, then each overview) and where it sits. Classic little-endian TIFF only,
     which is what WorldCover is. Cached per file. */
  const headers = new Map();
  function header(name, signal) {
    if (!headers.has(name)) headers.set(name, readHeader(name, signal).catch((e) => { headers.delete(name); throw e; }));
    return headers.get(name);
  }
  async function readHeader(name, signal) {
    let buf = await range(name, 0, 65536, signal);
    if (!buf) return null;
    const need = async (end) => { if (end > buf.length) { const more = await range(name, buf.length, end + 65536, signal); const b = new Uint8Array(buf.length + more.length); b.set(buf); b.set(more, buf.length); buf = b; } };
    const dv = () => new DataView(buf.buffer);
    if (buf[0] !== 0x49 || buf[1] !== 0x49 || dv().getUint16(2, true) !== 42) throw new Error(`WorldCover ${name}: not a little-endian classic TIFF`);
    const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 12: 8 };
    const levels = [];
    let ifd = dv().getUint32(4, true), geo = null;
    while (ifd) {
      await need(ifd + 2);
      const n = dv().getUint16(ifd, true);
      await need(ifd + 2 + n * 12 + 4);
      const tags = {};
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12, d = dv(), tag = d.getUint16(e, true), type = d.getUint16(e + 2, true), count = d.getUint32(e + 4, true);
        const size = (SIZE[type] || 1) * count, at = size <= 4 ? e + 8 : d.getUint32(e + 8, true);
        tags[tag] = { type, count, at };
      }
      const vals = async (tag) => {
        const t = tags[tag];
        if (!t) return null;
        await need(t.at + (SIZE[t.type] || 1) * t.count);
        const d = dv(), out = [];
        for (let i = 0; i < t.count; i++) {
          const p = t.at + i * (SIZE[t.type] || 1);
          out.push(t.type === 3 ? d.getUint16(p, true) : t.type === 4 ? d.getUint32(p, true) : t.type === 12 ? d.getFloat64(p, true) : d.getUint8(p));
        }
        return out;
      };
      const [w] = await vals(256), [h] = await vals(257), [tw] = await vals(322), [th] = await vals(323), [comp] = await vals(259);
      const pred = (await vals(317)) || [1];
      if (comp !== 8 || pred[0] !== 1) throw new Error(`WorldCover ${name}: unexpected compression ${comp} / predictor ${pred[0]}`);
      levels.push({ w, h, tw, th, across: Math.ceil(w / tw), offsets: await vals(324), counts: await vals(325) });
      if (!geo) {
        const scale = await vals(33550), tie = await vals(33922);
        geo = { lon0: tie[3] - tie[0] * scale[0], lat0: tie[4] + tie[1] * scale[1], res: scale[0] };
      }
      const d = dv();
      ifd = d.getUint32(ifd + 2 + n * 12, true);
    }
    // an overview covers the same ground with fewer, bigger pixels
    for (const L of levels) L.res = (geo.res * levels[0].w) / L.w;
    return Object.assign(geo, { name, levels });
  }

  // one tile, inflated to tw × th class codes (cached)
  const tileCache = new Map();
  function tile(hd, k, idx, signal) {
    const key = hd.name + '/' + k + '/' + idx;
    if (!tileCache.has(key)) {
      const L = hd.levels[k], off = L.offsets[idx], len = L.counts[idx];
      tileCache.set(key, (async () => {
        if (!len) return null; // an empty tile: all no-data
        const raw = await range(hd.name, off, off + len, signal);
        const out = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
        return new Uint8Array(out);
      })().catch((e) => { tileCache.delete(key); throw e; }));
      if (tileCache.size > 120) tileCache.delete(tileCache.keys().next().value);
    }
    return tileCache.get(key);
  }

  /* Land-cover classes over the map plus one hex on every side, sampled (nearest pixel) about every 10 m, or
     coarser on a big map so the grid stays within maxSide samples. Reads the overview level whose pixels best fit
     the sample spacing. Returns { x0, y0, step, w, h, data: Uint8Array of class codes (0 = no data), share:
     {code: fraction of the map area}, level, mPerPx, tiles }. opt: { signal, onProgress(done, total), maxSide } */
  async function landCover(doc, opt = {}) {
    const g = doc.geo, hexW = doc.hexSize * Math.sqrt(3), maxSide = opt.maxSide || 2048;
    const area = { x0: -hexW, y0: -hexW, x1: doc.width + hexW, y1: doc.height + hexW };
    const step = Math.max(10 / g.mpu, Math.max(area.x1 - area.x0, area.y1 - area.y0) / maxSide);
    const w = Math.ceil((area.x1 - area.x0) / step), h = Math.ceil((area.y1 - area.y0) / step);
    // the lat/lon of every sample, and the files they fall in
    const lats = new Float64Array(w * h), lons = new Float64Array(w * h), names = new Set();
    for (let j = 0, i = 0; j < h; j++) for (let c = 0; c < w; c++, i++) {
      const [la, lo] = Geo.toLatLon(g, area.x0 + (c + 0.5) * step, area.y0 + (j + 0.5) * step);
      lats[i] = la; lons[i] = lo; names.add(fileName(la, lo));
    }
    const hds = new Map();
    for (const name of names) hds.set(name, await header(name, opt.signal));
    // the coarsest level whose pixels are still no bigger than a sample
    const mPerDegLat = Geo.mPerDeg(g.lat)[0], sampleM = step * g.mpu;
    const pick = (hd) => { let k = 0; while (k + 1 < hd.levels.length && hd.levels[k + 1].res * mPerDegLat <= sampleM * 1.05) k++; return k; };
    // which tiles are needed
    const where = new Int32Array(w * h * 2).fill(-1), files = [], jobs = new Map();
    for (let i = 0; i < w * h; i++) {
      const name = fileName(lats[i], lons[i]), hd = hds.get(name);
      if (!hd) continue;
      const k = pick(hd), L = hd.levels[k];
      const col = Math.floor((lons[i] - hd.lon0) / L.res), row = Math.floor((hd.lat0 - lats[i]) / L.res);
      if (col < 0 || row < 0 || col >= L.w || row >= L.h) continue;
      const idx = Math.floor(row / L.th) * L.across + Math.floor(col / L.tw);
      const key = name + '/' + k + '/' + idx;
      if (!jobs.has(key)) { jobs.set(key, { hd, k, idx, n: jobs.size }); }
      where[i * 2] = jobs.get(key).n;
      where[i * 2 + 1] = (row % L.th) * L.tw + (col % L.tw);
    }
    // fetch them, a few at a time
    const list = [...jobs.values()], got = new Array(list.length);
    let next = 0, done = 0;
    const worker = async () => {
      while (next < list.length) {
        const jb = list[next++];
        got[jb.n] = await tile(jb.hd, jb.k, jb.idx, opt.signal);
        if (opt.onProgress) opt.onProgress(++done, list.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, list.length) }, worker));
    // sample, and count the classes over the map area itself
    const data = new Uint8Array(w * h), count = {};
    let inMap = 0;
    for (let j = 0, i = 0; j < h; j++) {
      const y = area.y0 + (j + 0.5) * step;
      for (let c = 0; c < w; c++, i++) {
        const t = where[i * 2] >= 0 ? got[where[i * 2]] : null, v = t ? t[where[i * 2 + 1]] : 0;
        data[i] = v;
        const x = area.x0 + (c + 0.5) * step;
        if (x >= 0 && y >= 0 && x <= doc.width && y <= doc.height) { count[v] = (count[v] || 0) + 1; inMap++; }
      }
    }
    const share = {};
    for (const v in count) share[v] = count[v] / inMap;
    const anyHd = [...hds.values()].find(Boolean), level = anyHd ? pick(anyHd) : 0;
    return { x0: area.x0, y0: area.y0, step, w, h, data, share, level, mPerPx: anyHd ? anyHd.levels[level].res * mPerDegLat : 10, tiles: list.length };
  }
  const classAt = (grid, x, y) => {
    const c = Math.floor((x - grid.x0) / grid.step), r = Math.floor((y - grid.y0) / grid.step);
    return c < 0 || r < 0 || c >= grid.w || r >= grid.h ? 0 : grid.data[r * grid.w + c];
  };

  MM.Coverage = { CLASSES, fileName, landCover, classAt };
})();
