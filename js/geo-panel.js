/* The Real world section of the Map tab: where the map lies on the ground (doc.geo, see js/geo.js), and the check
   layers that draw fetched data raw over the map. Check layers are drawn on the view canvas only, like the trace
   image: never rendered into the map, never exported.
   app.js calls init() once with its helpers, build() whenever the doc changes, and draw() from drawView(). */
(function () {
  const MM = window.MM;
  const Geo = MM.Geo;
  const LAYER_KEY = 'hexmap-atelier-geo-layers';
  let api = null;

  // which check layers are on, per browser (not saved with the map, not undoable)
  const layers = Object.assign({ base: { on: false, opacity: 0.6, style: 'topo' }, elev: { on: false, opacity: 0.75 } }, (() => {
    try { return JSON.parse(localStorage.getItem(LAYER_KEY)) || {}; } catch (e) { return {}; }
  })());
  if (!MM.Sources.baseMaps[layers.base.style]) layers.base.style = 'topo';
  const saveLayers = () => { try { localStorage.setItem(LAYER_KEY, JSON.stringify(layers)); } catch (e) { /* private mode */ } };

  const located = () => Geo.valid(api.doc().geo);
  let mphNew = 450; // metres per hex for a map that has no location yet
  let results = null, searching = false, searchErr = '';

  /* ---------- panel ---------- */
  function build() {
    if (!api) return;
    const { el, row } = api, doc = api.doc(), box = document.querySelector('#geoForm');
    box.innerHTML = '';
    elevStatus = null;
    const g = located() ? doc.geo : null;
    if (g) {
      const [lat, lon] = Geo.centre(doc), [gw, gh] = Geo.groundSize(doc);
      const km = (m) => (m >= 10000 ? (m / 1000).toFixed(1) : (m / 1000).toFixed(2));
      box.append(el('p', { className: 'help geoInfo', textContent: `Centre ${Geo.fmtLatLon(lat, lon)}. The map covers ${km(gw)} × ${km(gh)} km, north up.` }));
    } else {
      box.append(el('p', { className: 'help', textContent: 'Place the map on real ground: pick the area on a world map, or search for a place or paste coordinates. North is up.' }));
    }
    const pick = el('div', { className: 'btnrow' });
    pick.append(el('button', { type: 'button', textContent: 'Pick on world map…', className: g ? '' : 'primary', title: 'Move the map\'s frame over the world; zooming sets the metres per hex' }, {
      click: () => MM.GeoPicker.open(doc, (lat, lon, mph) => {
        const first = !located();
        api.snapshot();
        doc.geo = Geo.locate(doc, lat, lon, mph);
        mphNew = mph;
        if (first) { layers.base.on = true; saveLayers(); }
        geoChanged();
      }),
    }));
    box.append(pick);

    // place search: one request per click (Nominatim's usage policy)
    const q = el('input', { type: 'text', placeholder: 'Town, village, battlefield…', value: build.q || '' }, {
      input: (e) => { build.q = e.target.value; },
      keydown: (e) => { if (e.key === 'Enter') find(); },
    });
    const find = async () => {
      const text = q.value.trim();
      if (!text || searching) return;
      searching = true; searchErr = ''; results = null; build();
      try { results = await MM.Sources.searchPlace(text); } catch (e) { searchErr = 'Search failed: ' + e.message; }
      searching = false; build();
    };
    box.append(row('Place', [q, el('button', { type: 'button', textContent: searching ? '…' : 'Find', disabled: searching }, { click: find })]));
    if (searchErr) box.append(el('p', { className: 'help warn', textContent: searchErr }));
    if (results) {
      const list = el('div', { className: 'geoResults' });
      if (!results.length) list.append(el('p', { className: 'help', textContent: 'Nothing found.' }));
      for (const p of results) list.append(el('button', { type: 'button', textContent: p.name, title: `${p.name}\n${Geo.fmtLatLon(p.lat, p.lon)}` }, {
        click: () => { results = null; place(p.lat, p.lon); },
      }));
      box.append(list);
    }

    // pasted coordinates
    const c = el('input', { type: 'text', placeholder: '50.67375, 4.4126' }, { keydown: (e) => { if (e.key === 'Enter') setCoords(); } });
    const cErr = el('p', { className: 'help warn', hidden: true, textContent: 'Could not read those coordinates. Try "50.67375, 4.4126" or a map link.' });
    const setCoords = () => {
      const ll = Geo.parseCoords(c.value);
      if (!ll) { cErr.hidden = false; return; }
      place(ll[0], ll[1]);
    };
    box.append(row('Coordinates', [c, el('button', { type: 'button', textContent: 'Set' }, { click: setCoords })]), cErr);

    // scale
    const mph = el('input', { type: 'number', min: 1, step: 10, value: g ? +Geo.metresPerHex(doc).toFixed(1) : mphNew }, {
      change: (e) => {
        const v = +e.target.value;
        if (!(v > 0)) { e.target.value = g ? +Geo.metresPerHex(doc).toFixed(1) : mphNew; return; }
        if (!g) { mphNew = v; return; }
        api.snapshot();
        doc.geo = Geo.recentre(doc);
        doc.geo.mpu = v / (doc.hexSize * Math.sqrt(3));
        geoChanged();
      },
    });
    box.append(row('Metres per hex', mph));
    box.lastChild.title = 'Ground distance across one hex, flat side to flat side. Changing it keeps the centre where it is.';

    if (!g) return;
    const br = el('div', { className: 'btnrow' });
    br.append(el('button', { type: 'button', textContent: 'Remove location', className: 'danger' }, {
      click: () => { api.snapshot(); delete doc.geo; geoChanged(); },
    }));
    box.append(br);

    // check layers
    box.append(el('h4', { textContent: 'Check layers' }));
    box.append(el('p', { className: 'help', textContent: 'Raw data drawn over the map to check it. Only shown while editing, never exported.' }));
    layerRows(box, 'base', 'Base map');
    const bm = el('select', {}, { change: (e) => { layers.base.style = e.target.value; saveLayers(); build(); api.drawView(); } });
    for (const [k, b] of Object.entries(MM.Sources.baseMaps)) bm.append(el('option', { value: k, textContent: b.label, selected: k === layers.base.style }));
    box.append(row('Map', bm));
    box.append(el('p', { className: 'help', textContent: 'Base map tiles © ' + MM.Sources.baseMaps[layers.base.style].credit + '.' }));
    layerRows(box, 'elev', 'Elevation', () => { if (!layers.elev.on) stopElev(); ensureElev(); build(); });
    if (layers.elev.on) {
      elevStatus = el('p', { className: 'help' + (elev.err ? ' warn' : '') });
      box.append(elevStatus);
      updateElevStatus();
      if (elev.err) {
        const br = el('div', { className: 'btnrow' });
        br.append(el('button', { type: 'button', textContent: 'Try again' }, { click: () => { elev.key = null; ensureElev(); build(); } }));
        box.append(br);
      }
    }
    box.append(el('p', { className: 'help', textContent: 'Elevation: AWS Terrain Tiles (Mapzen Terrarium: SRTM, GMTED2010, ETOPO1, EU-DEM and others).' }));
    ensureElev();
  }

  // Show + opacity rows for one check layer; toggled() after the Show box changes
  function layerRows(box, key, label, toggled) {
    const { el, row } = api, L = layers[key];
    box.append(row(label, el('input', { type: 'checkbox', checked: L.on }, { change: (e) => { L.on = e.target.checked; saveLayers(); if (toggled) toggled(); api.drawView(); } })));
    const out = el('span', { className: 'val', textContent: L.opacity.toFixed(2) });
    box.append(row('Opacity', [el('input', { type: 'range', min: 0.05, max: 1, step: 0.01, value: L.opacity }, {
      input: (e) => { L.opacity = +e.target.value; out.textContent = L.opacity.toFixed(2); api.drawView(); },
      change: saveLayers,
    }), out]));
  }

  // centre the map on (lat, lon); a map placed for the first time gets the base map switched on to check it
  function place(lat, lon) {
    const doc = api.doc(), first = !located();
    api.snapshot();
    doc.geo = first ? Geo.locate(doc, lat, lon, mphNew) : Object.assign(Geo.recentre(doc), { lat, lon });
    if (first) { layers.base.on = true; saveLayers(); }
    geoChanged();
  }
  function geoChanged() {
    api.dropSnapshotIfUnchanged();
    api.saveSoon();
    build();
    api.drawView();
  }

  /* ---------- elevation: fetched while the layer is on, again whenever the location or the map area changes ---------- */
  const elev = { key: null, grid: null, img: null, loading: null, err: '' };
  let elevStatus = null;
  const elevKey = (doc) => JSON.stringify([doc.geo, doc.width, doc.height, doc.hexSize]);
  function ensureElev() {
    const doc = api.doc();
    if (!layers.elev.on || !located()) return;
    const key = elevKey(doc);
    if (elev.key === key) return;
    stopElev();
    const ac = new AbortController(), job = { done: 0, total: 0, ac };
    Object.assign(elev, { key, grid: null, img: null, err: '', loading: job });
    MM.Sources.elevation(doc, { signal: ac.signal, onProgress: (d, t) => { job.done = d; job.total = t; updateElevStatus(); } })
      .then((grid) => { if (elev.loading === job) { elev.grid = grid; elev.img = shade(grid); } })
      .catch((e) => { if (elev.loading === job) elev.err = 'Could not fetch elevation: ' + e.message; })
      .finally(() => { if (elev.loading === job) { elev.loading = null; build(); api.drawView(); } });
  }
  // cancel a fetch in progress (a finished grid is kept, so switching the layer back on shows it at once)
  function stopElev() {
    if (!elev.loading) return;
    elev.loading.ac.abort();
    Object.assign(elev, { key: null, loading: null });
  }
  function updateElevStatus() {
    if (!elevStatus) return;
    const g = elev.grid, j = elev.loading;
    elevStatus.textContent = j ? `Fetching elevation… ${j.total ? `${j.done} of ${j.total} tiles` : ''}`
      : elev.err ? elev.err
      : g ? `${Math.round(g.min)}–${Math.round(g.max)} m on the map. Zoom ${g.z}, ${g.tiles} tiles, a sample every ${g.mPerSample.toFixed(1)} m. Point at the map to read the height.`
      : '';
  }

  /* Greyscale from the map's lowest (dark) to highest (light) point, times a hillshade lit from the north-west.
     Heights are exaggerated 3× in the shading so gentle ground still reads. */
  function shade(gr) {
    const { w, h, data, min, max } = gr, c = document.createElement('canvas');
    c.width = w; c.height = h;
    const cx = c.getContext('2d'), im = cx.createImageData(w, h), px = im.data;
    const span = Math.max(1, max - min), k = 3 / (2 * gr.mPerSample);
    const alt = Math.PI / 4, lx = -Math.cos(alt) * Math.SQRT1_2, ly = -Math.cos(alt) * Math.SQRT1_2, lz = Math.sin(alt);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const idx = j * w + i, v = data[idx];
      if (v !== v) continue; // no data: see-through
      const at = (ii, jj) => { const u = data[Math.min(h - 1, Math.max(0, jj)) * w + Math.min(w - 1, Math.max(0, ii))]; return u === u ? u : v; };
      // surface normal (x east, y south, z up) from central differences
      const nx = -(at(i + 1, j) - at(i - 1, j)) * k, ny = -(at(i, j + 1) - at(i, j - 1)) * k;
      const s = Math.max(0, (nx * lx + ny * ly + lz) / Math.hypot(nx, ny, 1)) / lz; // 1 on level ground
      const t = Math.min(1, Math.max(0, (v - min) / span));
      const g = Math.min(255, Math.max(0, 255 * (0.12 + 0.76 * t) * (0.5 + 0.5 * s)));
      px[idx * 4] = px[idx * 4 + 1] = px[idx * 4 + 2] = g;
      px[idx * 4 + 3] = 255;
    }
    cx.putImageData(im, 0, 0);
    return c;
  }

  /* ---------- check layers on the view ---------- */
  // v: { x, y, z, w, h, dpr } — the view's top-left in map units, its zoom (screen px per map unit) and size in css px
  function draw(ctx, v) {
    if (!api || !located()) return;
    const doc = api.doc();
    // only the part of the map area on screen
    const x0 = Math.max(0, v.x), y0 = Math.max(0, v.y), x1 = Math.min(doc.width, v.x + v.w / v.z), y1 = Math.min(doc.height, v.y + v.h / v.z);
    if (x1 <= x0 || y1 <= y0) return;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, doc.width, doc.height); ctx.clip();
    if (layers.base.on) drawBase(ctx, doc, v, [x0, y0, x1, y1]);
    const gr = elev.grid;
    if (layers.elev.on && gr && elev.key === elevKey(doc)) {
      ctx.globalAlpha = layers.elev.opacity;
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(elev.img, gr.x0, gr.y0, gr.w * gr.step, gr.h * gr.step);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    // the height under the cursor
    if (layers.elev.on && gr && elev.key === elevKey(doc) && v.hover) {
      const [mx, my] = v.hover, hm = Geo.heightAt(gr, mx, my);
      if (hm === hm && mx >= 0 && my >= 0 && mx <= doc.width && my <= doc.height) {
        const px = 1 / v.z, text = `${hm.toFixed(hm < 100 ? 1 : 0)} m`;
        ctx.font = `600 ${12 * px}px system-ui`;
        const tw = ctx.measureText(text).width, bx = mx + 14 * px, by = my + 10 * px;
        ctx.fillStyle = 'rgba(28,22,14,.82)';
        ctx.fillRect(bx - 5 * px, by - 2 * px, tw + 10 * px, 18 * px);
        ctx.fillStyle = '#f3ecd8'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText(text, bx, by + 1.5 * px);
      }
    }
  }

  /* Base map: Esri tiles (see MM.Sources.baseMaps) at the zoom whose pixels best match the screen. A tile is a Mercator square, drawn
     as the rectangle between its projected corners (on a tile, Mercator and the local projection differ by far less
     than a pixel). While a tile loads, the nearest loaded ancestor stands in for it. */
  const tiles = new Map(); // 'style/z/x/y' -> { img, ok }, for the base map style chosen; shared with the world-map picker
  const tileWatchers = new Set([() => api.drawView()]);
  let redrawQueued = false;
  const redrawSoon = () => { if (!redrawQueued) { redrawQueued = true; requestAnimationFrame(() => { redrawQueued = false; for (const f of tileWatchers) f(); }); } };
  function tile(z, x, y, load) {
    const style = layers.base.style, k = style + '/' + z + '/' + x + '/' + y;
    let t = tiles.get(k);
    if (!t && load) {
      t = { img: new Image(), ok: false };
      t.img.crossOrigin = 'anonymous';
      t.img.onload = () => { t.ok = true; redrawSoon(); };
      t.img.onerror = () => { t.failed = true; };
      t.img.src = MM.Sources.baseTile(style, z, x, y);
      tiles.set(k, t);
      if (tiles.size > 600) for (const old of tiles.keys()) { tiles.delete(old); if (tiles.size <= 500) break; }
    }
    return t;
  }
  function drawBase(ctx, doc, v, [x0, y0, x1, y1]) {
    const g = doc.geo, M = Geo.merc;
    const [n, w] = Geo.toLatLon(g, x0, y0), [s, e] = Geo.toLatLon(g, x1, y1);
    // ground metres per screen pixel; the zoom whose tile pixels are about that size
    const want = g.mpu / (v.z * v.dpr);
    let z = Math.max(1, Math.min(19, Math.round(Math.log2(M.res(g.lat, 0) / want))));
    let list = M.tiles({ n, s, w, e }, z);
    while (list.length > 80 && z > 1) list = M.tiles({ n, s, w, e }, --z);
    ctx.globalAlpha = layers.base.opacity;
    ctx.imageSmoothingEnabled = true;
    const pad = 0.4 / v.z; // hides hairline seams between tiles
    for (const t of list) {
      // the tile itself, or the nearest loaded ancestor's matching part
      let src = tile(z, t.x, t.y, true), sx = 0, sy = 0, sw = 256;
      for (let up = 1; !(src && src.ok) && up <= 5 && z - up >= 0; up++) {
        const k = 2 ** up, a = tile(z - up, t.x >> up, t.y >> up, false);
        if (a && a.ok) { src = a; sw = 256 / k; sx = (t.x % k) * sw; sy = (t.y % k) * sw; }
      }
      if (!src || !src.ok) continue;
      const [a, b] = Geo.toMap(g, M.lat(t.y, z), M.lon(t.tx, z)), [c, d] = Geo.toMap(g, M.lat(t.y + 1, z), M.lon(t.tx + 1, z));
      ctx.drawImage(src.img, sx, sy, sw, sw, a - pad, b - pad, c - a + 2 * pad, d - b + 2 * pad);
    }
    ctx.globalAlpha = 1;
  }

  MM.GeoPanel = { init(a) { api = a; }, build, draw, tile, onTile: (f) => tileWatchers.add(f), baseCredit: () => MM.Sources.baseMaps[layers.base.style].credit };
})();
