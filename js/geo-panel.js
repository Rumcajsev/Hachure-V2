/* The World tab: place the map on real ground (doc.geo, see js/geo.js), auto-import real-world data into the map,
   tune how each layer is applied directly (one undo step per change), and optionally show view-only reference
   overlays (never exported). app.js calls init(), build(), draw(), touched(), toolCard(), before(), and extend(). */
(function () {
  const MM = window.MM;
  const Geo = MM.Geo;
  const I = () => MM.Import;
  const IL = () => MM.ImportLines;
  const C = () => MM.Campaign;
  const LAYER_KEY = 'hexmap-atelier-geo-layers';
  let api = null;

  // Per-browser settings (not saved with the map; map-specific tuning like heights.step & lines.freedom lives on doc)
  const DEFAULTS = {
    // View-only reference overlays
    base: { on: false, opacity: 0.6, style: 'topo' },
    places: { on: false, opacity: 1 },
    elev: { on: false, opacity: 0.7 },
    cover: { on: false, opacity: 0.6 },
    osm: { on: false, opacity: 0.9 },
    // Direct-apply import preferences
    impElev: { keepHand: true },
    impTerrain: { fields: null, forest: 'balanced', marsh: true, keepHand: true },
    rivers: { mode: 'edges', sizes: {}, keepHand: true },
    campRivers: { mode: 'real', mm: {} },
    roads: { classes: { main: 'main', regional: 'road', local: 'road', track: 'track' }, keepHand: true },
    network: { on: false, opacity: 0.9 },
  };
  const layers = Object.assign({}, DEFAULTS, (() => {
    try { return JSON.parse(localStorage.getItem(LAYER_KEY)) || {}; } catch (e) { return {}; }
  })());
  for (const k in DEFAULTS) layers[k] = Object.assign({}, DEFAULTS[k], typeof layers[k] === 'object' ? layers[k] : {});
  if (!MM.Sources.baseMaps[layers.base.style]) layers.base.style = 'topo';
  if (!layers.rivers.sizes || typeof layers.rivers.sizes !== 'object') layers.rivers.sizes = {};
  if (!layers.campRivers.mm || typeof layers.campRivers.mm !== 'object') layers.campRivers.mm = {};
  if (!layers.roads.classes || typeof layers.roads.classes !== 'object') layers.roads.classes = Object.assign({}, DEFAULTS.roads.classes);
  const saveLayers = () => { try { localStorage.setItem(LAYER_KEY, JSON.stringify(layers)); } catch (e) { /* private mode */ } };

  const located = () => !!(api && Geo.valid(api.doc().geo));
  const isCamp = () => !!(api && C() && C().isCampaign(api.doc()));
  const groundMoved = (doc) => { if (C() && C().isCampaign(doc)) C().dropNetwork(doc); };
  let mphNew = 450;
  let results = null, searching = false, searchErr = '';

  const OPEN_KEY = 'hexmap-atelier-world-open';
  let openCard = (() => { try { return localStorage.getItem(OPEN_KEY); } catch (e) { return null; } })() || 'elev';
  let creditsOpen = false, rawRefOpen = false;
  const setOpen = (id) => { openCard = id; try { localStorage.setItem(OPEN_KEY, id || ''); } catch (e) { /* private mode */ } };

  const WORLD_ART = {
    where: 'campaign-points',
    elev: 'wc-elevation',
    cover: 'wc-woods',
    coast: 'wc-water',
    osm: 'wc-roads',
    roads: 'wc-roads',
    network: 'campaign-points',
    ref: 'wc-labels',
  };
  const worldSample = (id) => {
    const s = api.el('span');
    s.style.backgroundImage = 'url("assets/details/' + (WORLD_ART[id] || 'wc-paper') + '.jpg")';
    return s;
  };
  const category = (textContent) => api.el('h4', { className: 'ui-category', textContent });

  /* ---------- helpers for terrain, levels, rivers, roads ---------- */
  const autoTop = () => (isCamp() ? 4 : I().AUTO_TOP);
  const autoKinds = () => (isCamp() ? ['river', 'canal'] : MM.Osm.autoKinds(Geo.metresPerHex(api.doc())));
  const terrainOpt = () => ({
    fields: layers.impTerrain.fields === null ? !isCamp() : !!layers.impTerrain.fields,
    forestNeed: I().FOREST_NEEDS[layers.impTerrain.forest] ?? 0.5,
    marsh: layers.impTerrain.marsh !== false,
    keepHand: layers.impTerrain.keepHand !== false,
  });

  const SQ3 = Math.sqrt(3);
  const WIDTHS = [[0, 'Off'], [0.04, '0.04 hex'], [0.06, '0.06 hex (brook)'], [0.1, '0.1 hex'], [0.15, '0.15 hex (river)'], [0.22, '0.22 hex'], [0.3, '0.3 hex'], [0.55, '0.55 hex']];
  const CAMP_MM = { river: 1.2, canal: 1, stream: 0, ditch: 0 };
  const WIDTHS_MM = [[0, 'Off'], [0.4, '0.4 mm'], [0.6, '0.6 mm'], [0.8, '0.8 mm'], [1, '1 mm'], [1.2, '1.2 mm'], [1.5, '1.5 mm'], [2, '2 mm']];
  const riverSet = () => (isCamp() ? layers.campRivers : layers.rivers);
  const riverMM = () => Object.assign({}, CAMP_MM, layers.campRivers.mm);
  const riverSizes = () => {
    if (!isCamp()) return Object.assign({}, IL().SIZES, layers.rivers.sizes);
    const mm = riverMM(), out = {}, across = api.doc().hexSize * SQ3;
    for (const k in mm) out[k] = (mm[k] * MM.PXMM) / across;
    return out;
  };
  const riverFreedom = (doc) => (doc.lines && doc.lines.freedom != null ? doc.lines.freedom : IL().FREEDOM);
  const roadClasses = () => Object.assign({}, IL().ROAD_DEFAULTS, layers.roads.classes);

  const hasElevOnMap = (doc) => Object.values(doc.hexes).some((h) => h && h.e > 0);
  const hasTerrainOnMap = (doc) => Object.values(doc.hexes).some((h) => h && h.t);
  const hasImportedRivers = (doc) => doc.rivers.some((r) => r.imported) || (!!doc.lines && doc.rivers.length > 0);
  const hasImportedRoads = (doc) => doc.roads.some((r) => r.imported);

  function anyStale(doc) {
    const checks = [doc.heights, doc.landCover, doc.lines].filter(Boolean);
    if (checks.some((rec) => I().stale(doc, rec) || I().grown(doc, rec))) return true;
    if (doc.coast && MM.Coast && (MM.Coast.stale(doc) || MM.Coast.grown(doc))) return true;
    return false;
  }
  function anyImported(doc) {
    return !!(doc.heights || doc.landCover || doc.lines || doc.coast || (isCamp() && doc.network && doc.network.nodes.length));
  }

  /* ---------- unified auto-import / refresh (one undo step) ---------- */
  let importing = null; // { ac, text }
  const tries = async (fn, signal, n = 3) => {
    for (let i = 1; ; i++) {
      try { return await fn(); } catch (e) { if (e.name === 'AbortError' || signal.aborted || i >= n) throw e; }
    }
  };

  async function importAll(opt = {}) {
    if (!api || !located()) return;
    if (importing) importing.ac.abort();
    const doc = api.doc(), camp = isCamp();
    const ac = new AbortController(), signal = ac.signal;
    const job = (importing = { ac, text: 'Importing real-world data…' });
    const tiles = {};
    const say = (t) => { job.text = t; if (importing === job) { updateOverlayPill(); build(); } };
    const progress = (k) => (d, t) => {
      tiles[k] = [d, t];
      let dd = 0, tt = 0;
      for (const v of Object.values(tiles)) { dd += v[0]; tt += v[1]; }
      job.text = tt ? `Importing real-world data: ${dd} of ${tt} tiles…` : 'Importing real-world data…';
      updateOverlayPill();
    };
    say('Importing real-world data…');

    const kinds = camp ? ['river', 'canal'] : MM.Osm.autoKinds(Geo.metresPerHex(doc));
    try {
      const [elev, cover, osm, coastRaw, places] = await Promise.all([
        tries(() => MM.Sources.elevation(doc, Object.assign({ signal, onProgress: progress('elev') }, camp ? { perHex: 12, maxTiles: 120 } : {})), signal).catch((e) => { if (signal.aborted) throw e; console.warn('Elevation failed:', e); return null; }),
        tries(() => MM.Coverage.landCover(doc, { signal, maxSide: 2048, onProgress: progress('cover') }), signal).catch((e) => { if (signal.aborted) throw e; console.warn('Land cover failed:', e); return null; }),
        tries(() => MM.Osm.riversRoads(doc, { signal, kinds, onProgress: progress('osm') }), signal).catch((e) => { if (signal.aborted) throw e; console.warn('OSM failed:', e); return null; }),
        MM.CoastPanel ? tries(() => MM.CoastPanel.fetchRaw(doc, { signal, onProgress: progress('coast') }), signal).catch((e) => { if (signal.aborted) throw e; console.warn('Shorelines failed:', e); return null; }) : null,
        camp && MM.NetworkPanel ? MM.NetworkPanel.places(doc).catch(() => null) : null,
      ]);
      if (signal.aborted || api.doc() !== doc) return;
      job.text = 'Applying real-world data to map…';
      updateOverlayPill();
      const hd = elev && await I().readHeights(doc, elev, { signal });
      const lc = cover && await I().readCover(doc, cover, { signal });
      const lines = osm && await IL().readLines(doc, osm, { signal });
      if (signal.aborted || api.doc() !== doc) return;

      api.snapshot();
      const keepHand = opt.keepHand !== false;
      if (hd) {
        doc.heights = Object.assign(I().heightsRecord(doc, hd), { step: doc.heights ? doc.heights.step : null });
        const plan = I().levelsPlan(doc, doc.heights, { maxLevel: doc.style.levels.length - 1, autoTop: autoTop(), keepHand });
        I().applyLevels(doc, plan.changes);
      }
      if (lc) {
        doc.landCover = I().coverRecord(doc, lc);
        const plan = I().terrainPlan(doc, doc.landCover, 'all', Object.assign(terrainOpt(), { keepHand }));
        I().applyTerrain(doc, plan.changes);
      }
      if (coastRaw && MM.CoastPanel && !(doc.coast && doc.coast.edited && keepHand)) {
        MM.CoastPanel.applyBatch(doc, coastRaw);
      }
      if (lines) {
        doc.lines = IL().linesRecord(doc, lines, doc.lines ? doc.lines.freedom : null);
        const rPlan = IL().riversPlan(doc, doc.lines, { mode: riverSet().mode, only: 'all', sizes: riverSizes(), freedom: riverFreedom(doc) });
        IL().applyRivers(doc, rPlan, keepHand ? 'imported' : 'all');
        if (!camp) {
          const rdPlan = IL().roadsPlan(doc, doc.lines, { classes: roadClasses() });
          IL().applyRoads(doc, rdPlan, keepHand);
        }
      }
      if (camp && places && C()) {
        C().applyNetwork(doc, C().plan(doc, places, doc.network.params, doc.network.edits));
      }
      api.dropSnapshotIfUnchanged();
      api.changed();
      for (const [layer, data] of Object.entries({ elevation: hd, cover: lc, lines, coast: coastRaw, places })) {
        if (data) MM.analytics?.event('world-import', doc, { layer });
      }
      api.flash('Real-world data imported. Tune any layer in the World tab, or Ctrl+Z to undo.');
    } catch (e) {
      if (e.name === 'AbortError' || signal.aborted) api.flash('Import cancelled.');
      else { MM.analytics?.event('world-import-failed', doc, { layer: 'batch' }); console.error(e); api.flash('Could not import some layers: ' + e.message); }
    } finally {
      if (importing === job) importing = null;
      updateOverlayPill();
      build();
      api.drawView();
    }
  }

  /* ---------- panel: the World tab ---------- */
  const extraCards = [];
  function build() {
    if (!api) return;
    const { el } = api, doc = api.doc(), box = document.querySelector('#geoForm');
    api.clearControls(box);
    dataRev++;
    for (const k in DATA) state[k].statusEls = [];
    if (MM.Kinds.of(doc) === 'area') {
      box.append(el('p', { className: 'help', textContent: 'Real-world ground for Area maps comes later. For now, paint the ground with the brushes, or put a picture under the map (Map tab → Trace image) and paint over it.' }));
      updateOverlayPill();
      return;
    }
    const g = located();
    box.append(el('h3', { textContent: 'Real world' }));

    if (g) {
      const [lat, lon] = Geo.centre(doc), [gw, gh] = Geo.groundSize(doc);
      const ov = el('div', { className: 'sheetOverview' });
      const thumb = el('span', { className: 'ui-sample' });
      thumb.style.backgroundImage = 'url("assets/details/campaign-points.jpg")';
      const meta = el('div', { textContent: 'Placed area' });
      const scale = isCamp() ? `${(gw / 1000).toFixed(1)} × ${(gh / 1000).toFixed(1)} km` : `${Math.round(Geo.metresPerHex(doc))} m/hex · ${(gw / 1000).toFixed(1)} × ${(gh / 1000).toFixed(1)} km`;
      meta.append(el('strong', { textContent: `${lat.toFixed(3)}°, ${lon.toFixed(3)}°` }), scale);
      ov.append(thumb, meta);
      box.append(ov);

      // Single top-level banner for active import, stale/moved area, or unimported placed map
      if (importing || extending) {
        const active = importing || extending;
        const ban = el('div', { className: 'worldBanner' });
        ban.append(el('p', { className: 'help', textContent: active.text }),
          MM.ui.buttons(MM.ui.button('Stop', () => active.ac.abort(), { small: true })));
        box.append(ban);
      } else if (anyStale(doc)) {
        const ban = el('div', { className: 'worldBanner warn' });
        ban.append(
          el('strong', { textContent: 'Map area changed' }),
          el('p', { className: 'help', textContent: 'Imported data is out of date for this area. Refresh updates all layers and keeps hand edits.' }),
          MM.ui.buttons(MM.ui.button('Refresh all layers', () => importAll({ keepHand: true }), { tone: 'primary', small: true }))
        );
        box.append(ban);
      } else if (!anyImported(doc)) {
        const ban = el('div', { className: 'worldBanner' });
        ban.append(
          el('p', { className: 'help', textContent: 'Import elevation, terrain, shorelines, rivers and roads for this area in one step.' }),
          MM.ui.buttons(MM.ui.button('Import real-world data', () => importAll({ keepHand: true }), { tone: 'primary', small: true }))
        );
        box.append(ban);
      }
    }

    box.append(category('Place'));
    card(box, 'where', 'Location', g ? whereSummary(doc) : 'Not placed yet', null, whereRows, !g);

    if (g) {
      box.append(category('Map data'));
      const extra = (after) => { for (const x of extraCards) if ((x.after || 'osm') === after && (!x.show || x.show(doc))) card(box, x.id, x.title, x.summary(doc), null, x.fill); };
      card(box, 'elev', 'Elevation', elevSummary(doc), null, elevRows);
      card(box, 'cover', 'Terrain', coverSummary(doc), null, terrainRows);
      extra('cover');
      card(box, 'osm', 'Rivers', riverSummary(doc), null, riverRows);
      if (!isCamp()) card(box, 'roads', 'Roads', roadSummary(doc), null, roadRows);
      extra('osm');

      box.append(category('Reference'));
      card(box, 'ref', 'Compare with real world', refSummary(), ['base', 'places', 'elev', 'cover', 'osm'], refRows);

      const cr = el('details', { className: 'credits', open: creditsOpen });
      cr.addEventListener('toggle', () => { creditsOpen = cr.open; });
      cr.append(el('summary', { textContent: 'Sources and credits' }));
      cr.append(el('p', { className: 'help', textContent: 'Base map tiles © ' + MM.Sources.baseMaps[layers.base.style].credit + '.' }));
      for (const name in DATA) cr.append(el('p', { className: 'help', textContent: typeof DATA[name].credit === 'function' ? DATA[name].credit() : DATA[name].credit }));
      box.append(cr);
    } else {
      box.append(el('p', { className: 'help worldNote', textContent: 'Pick an area on the world map and Hachure will automatically import elevation, terrain, shorelines, rivers, and roads.' }));
    }

    for (const name in DATA) ensure(name);
    updateOverlayPill();
    fillToolSlot();
  }

  /* ---------- Edit tab: "From the real world" tool slot ---------- */
  const TOOL_CARDS = {
    elev: ['elev', 'Elevation', (doc) => elevSummary(doc), (b) => elevRows(b)],
    terrain: ['cover', 'Terrain', (doc) => coverSummary(doc), (b) => terrainRows(b)],
    river: ['osm', 'Rivers', (doc) => riverSummary(doc), (b) => riverRows(b)],
    road: ['roads', 'Roads', (doc) => roadSummary(doc), (b) => roadRows(b)],
  };
  let toolSlot = null;
  function toolCard(box, tool) {
    const ok = api && TOOL_CARDS[tool] && MM.Kinds.of(api.doc()) !== 'area' && !(tool === 'road' && isCamp());
    toolSlot = ok ? { box, tool } : null;
    if (!toolSlot) { api.clearControls(box); return false; }
    fillToolSlot();
    return true;
  }
  function fillToolSlot() {
    if (!toolSlot || !toolSlot.box.isConnected) return;
    const { el } = api, doc = api.doc(), { box, tool } = toolSlot, [id, title, summary, fill] = TOOL_CARDS[tool];
    api.clearControls(box);
    box.append(el('h3', { textContent: 'From the real world' }));
    if (!located()) {
      box.append(el('p', { className: 'help', textContent: 'Pick the map\'s area on the world map to import real-world terrain, elevation, rivers, and roads.' }));
      box.append(MM.ui.buttons(MM.ui.button('Pick on world map…', pickArea, { tone: 'primary' })));
      return;
    }
    card(box, id, title, summary(doc), null, fill, true);
  }

  /* ---------- shared card & eye helpers ---------- */
  function card(box, id, title, summary, keys, fill, forceOpen) {
    const open = !!forceOpen || openCard === id;
    const trailing = keys ? eye(keys.some((k) => layers[k] && layers[k].on), () => toggleCard(keys), 'reference overlays') : null;
    let filled = false;
    const part = MM.ui.disclosure(title, {
      key: id, summary, sample: worldSample(id), open, name: forceOpen ? null : 'world', trailing,
      onBeforeToggle: (opening, body) => {
        if (opening && !filled) { fill(body); filled = true; }
        if (!forceOpen) setOpen(opening ? id : null);
      },
    });
    if (open) { fill(part.body); filled = true; }
    box.append(part.group);
  }

  const EYE = MM.Icons ? MM.Icons.svg('eye') : '<svg viewBox="0 0 24 24"><path d="M10 12a2 2 0 1 0 4 0a2 2 0 0 0-4 0"/><path d="M21 12q-3.6 6-9 6t-9-6q3.6-6 9-6t9 6"/></svg>';
  const EYE_OFF = MM.Icons ? MM.Icons.svg('eye-off') : '<svg viewBox="0 0 24 24"><path d="M10.585 10.587a2 2 0 0 0 2.829 2.828"/><path d="M16.681 16.673A8.7 8.7 0 0 1 12 18q-5.4 0-9-6q1.908-3.18 4.32-4.674m2.86-1.146A9 9 0 0 1 12 6q5.4 0 9 6q-1 1.665-2.138 2.87M3 3l18 18"/></svg>';
  function eye(on, click, what) {
    const t = (on ? 'Hide ' : 'Show ') + what + (on ? ' from the map' : ' on the map');
    const b = api.el('button', { type: 'button', className: 'eye' + (on ? ' on' : ''), title: t, innerHTML: on ? EYE : EYE_OFF });
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', what);
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); click(); });
    return b;
  }
  const cardHidden = {};
  function toggleCard(keys) {
    const on = keys.filter((k) => layers[k] && layers[k].on);
    if (on.length) { cardHidden[keys[0]] = on; for (const k of on) setLayer(k, false); }
    else for (const k of cardHidden[keys[0]] || [keys[0]]) setLayer(k, true);
    saveLayers(); build(); api.drawView();
  }
  function setLayer(k, on) {
    layers[k].on = on;
    if (DATA[k] && !on) free(k);
  }
  function layerRows(box, key, label, toggled) {
    const { el } = api, L = layers[key], r = el('div', { className: 'row layer' });
    r.append(eye(L.on, () => { L.on = !L.on; saveLayers(); if (toggled) toggled(); build(); api.drawView(); }, label.toLowerCase()), el('span', { textContent: label }));
    if (L.on) {
      const op = MM.ui.slider(L.opacity, { min: 0.05, max: 1, step: 0.01, label: label + ' opacity', title: 'Opacity', format: (v) => `${Math.round(v * 100)}%`,
        onInput: (v) => { if (v === L.opacity) return; L.opacity = v; api.drawView(); },
        onCommit: (v) => { L.opacity = v; saveLayers(); } });
      r.append(op);
    }
    box.append(r);
  }

  /* ---------- floating on-canvas overlay pill ---------- */
  function updateOverlayPill() {
    const pill = document.getElementById('geoOverlayPill');
    if (!pill || !api) return;
    const { el } = api;
    pill.replaceChildren();
    const activeJob = importing || extending;
    if (activeJob) {
      pill.hidden = false;
      pill.className = 'float loading';
      pill.append(
        el('span', { className: 'dot' }),
        el('span', { textContent: activeJob.text }),
        MM.ui.button('Stop', () => activeJob.ac.abort(), { small: true })
      );
      return;
    }
    if (!located()) { pill.hidden = true; return; }
    const refs = [
      layers.base.on && 'Base map',
      layers.places.on && 'Settlements',
      layers.elev.on && 'Hillshade',
      layers.cover.on && 'Raw cover',
      layers.osm.on && 'Raw OSM',
    ].filter(Boolean);
    if (!refs.length) { pill.hidden = true; return; }
    pill.hidden = false;
    pill.className = 'float ref';
    pill.append(
      el('span', { className: 'dot' }),
      el('span', { textContent: 'Reference: ' + refs.join(', ') }),
      MM.ui.button('Hide', () => {
        for (const k of ['base', 'places', 'elev', 'cover', 'osm']) setLayer(k, false);
        saveLayers(); build(); api.drawView();
      }, { small: true })
    );
  }

  /* ---------- card summaries ---------- */
  function whereSummary(doc) {
    const [lat, lon] = Geo.centre(doc);
    if (isCamp()) return `${lat.toFixed(3)}, ${lon.toFixed(3)} · ${Math.round(Geo.groundSize(doc)[0] / 1000)} km across`;
    return `${lat.toFixed(3)}, ${lon.toFixed(3)} · ${Math.round(Geo.metresPerHex(doc))} m/hex`;
  }
  function elevSummary(doc) {
    const hd = doc.heights;
    if (!hd) return 'Not imported';
    if (I().stale(doc, hd) || I().grown(doc, hd)) return 'Out of date';
    if (!hasElevOnMap(doc)) return 'Off';
    const step = hd.step || I().autoStep(hd, autoTop());
    return `${fmtM(step)} m/level${hd.step ? '' : ' (Auto)'}`;
  }
  function coverSummary(doc) {
    const lc = doc.landCover;
    if (!lc) return 'Not imported';
    if (I().stale(doc, lc) || I().grown(doc, lc)) return 'Out of date';
    if (!hasTerrainOnMap(doc)) return 'Off';
    const hand = I().handCount(doc, 'ht');
    const opt = terrainOpt();
    const parts = ['Woods', opt.fields && 'fields', opt.marsh && 'marsh'].filter(Boolean).join(', ');
    return hand ? `${parts} · ${hand} hand-edited` : parts;
  }
  function riverSummary(doc) {
    const lr = doc.lines;
    if (!lr) return 'Not imported';
    if (I().stale(doc, lr) || I().grown(doc, lr)) return 'Out of date';
    if (!lr.lines.length) return 'No rivers in area';
    if (!hasImportedRivers(doc)) return 'Off';
    return `${riverSet().mode === 'edges' ? 'Hex edges' : 'Natural'} · ${doc.rivers.length} river${doc.rivers.length === 1 ? '' : 's'}`;
  }
  function roadSummary(doc) {
    const lr = doc.lines;
    if (!lr || !Array.isArray(lr.roads)) return 'Not imported';
    if (I().stale(doc, lr) || I().grown(doc, lr)) return 'Out of date';
    if (!lr.roads.length) return 'No roads in area';
    if (!hasImportedRoads(doc)) return 'Off';
    const n = doc.roads.filter((r) => r.imported).length;
    return `${n} road${n === 1 ? '' : 's'}`;
  }
  const refSummary = () => [layers.base.on && 'Base map', layers.places.on && 'Settlements', layers.elev.on && 'Hillshade', layers.cover.on && 'Raw cover', layers.osm.on && 'Raw OSM'].filter(Boolean).join(', ') || 'Off';

  /* ---------- 1. Location ---------- */
  function pickArea() {
    const doc = api.doc();
    MM.GeoPicker.open(doc, (lat, lon, mph) => {
      const terrain = isCamp() && located() ? C().terrainM(doc) : null;
      api.snapshot();
      doc.geo = Geo.locate(doc, lat, lon, mph);
      if (terrain) C().setTerrain(doc, terrain);
      groundMoved(doc);
      mphNew = mph;
      geoChanged();
      importAll({ keepHand: true });
    });
  }
  function place(lat, lon) {
    const doc = api.doc(), first = !located();
    api.snapshot();
    doc.geo = first ? Geo.locate(doc, lat, lon, mphNew) : Object.assign(Geo.recentre(doc), { lat, lon });
    groundMoved(doc);
    geoChanged();
    importAll({ keepHand: true });
  }
  function geoChanged() {
    api.dropSnapshotIfUnchanged();
    api.saveSoon();
    build();
    api.drawView();
  }

  function whereRows(box) {
    const { el, row } = api, doc = api.doc(), g = located() ? doc.geo : null;
    if (g) {
      const [lat, lon] = Geo.centre(doc), [gw, gh] = Geo.groundSize(doc);
      const km = (m) => (m >= 10000 ? (m / 1000).toFixed(1) : (m / 1000).toFixed(2));
      box.append(el('p', { className: 'help geoInfo', textContent: `Centre ${Geo.fmtLatLon(lat, lon)}. Covers ${km(gw)} × ${km(gh)} km, north up.` }));
    } else {
      box.append(el('p', { className: 'help', textContent: 'Place the map on real ground. Picking an area automatically imports elevation, terrain, shorelines, rivers, and roads.' }));
    }
    box.append(MM.ui.buttons(MM.ui.button(g ? 'Change area on world map…' : 'Pick on world map…', pickArea, { tone: g ? undefined : 'primary' })));

    const q = MM.ui.text(build.q || '', { placeholder: 'Town, village, battlefield…', onInput: (v) => { build.q = v; } });
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') find(); });
    const find = async () => {
      const text = q.value.trim();
      if (!text || searching) return;
      searching = true; searchErr = ''; results = null; build();
      try { results = await MM.Sources.searchPlace(text); } catch (e) { searchErr = 'Search failed: ' + e.message; }
      searching = false; build();
    };
    box.append(row('Place', [q, MM.ui.button(searching ? '…' : 'Find', find, { disabled: searching })]));
    if (searchErr) box.append(el('p', { className: 'help warn', textContent: searchErr }));
    if (results) {
      const list = el('div', { className: 'geoResults' });
      if (!results.length) list.append(el('p', { className: 'help', textContent: 'Nothing found.' }));
      for (const p of results) list.append(el('button', { type: 'button', textContent: p.name, title: `${p.name}\n${Geo.fmtLatLon(p.lat, p.lon)}` }, { click: () => { results = null; place(p.lat, p.lon); } }));
      box.append(list);
    }

    const c = MM.ui.text('', { placeholder: '50.67375, 4.4126' });
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter') setCoords(); });
    const cErr = el('p', { className: 'help warn', hidden: true, textContent: 'Could not read those coordinates.' });
    const setCoords = () => { const ll = Geo.parseCoords(c.value); if (!ll) { cErr.hidden = false; return; } place(ll[0], ll[1]); };
    box.append(row('Coordinates', [c, MM.ui.button('Set', setCoords)]), cErr);

    if (isCamp() && g) { campScaleRows(box); return; }
    const mph = MM.ui.stepper(g ? +Geo.metresPerHex(doc).toFixed(1) : mphNew, { min: 1, step: 10, decimals: 1, unit: 'm', unitName: 'metres',
      onCommit: (v) => {
        if (!g) { mphNew = v; return; }
        api.snapshot();
        doc.geo = Geo.recentre(doc);
        doc.geo.mpu = v / (doc.hexSize * Math.sqrt(3));
        geoChanged();
      },
    });
    box.append(row('Metres per hex', mph));
    if (!g) return;
    box.append(MM.ui.buttons(MM.ui.button('Remove location', () => { api.snapshot(); delete doc.geo; geoChanged(); }, { tone: 'danger' })));
  }

  function campScaleRows(box) {
    const { el, row } = api, doc = api.doc();
    const km = MM.ui.stepper(Math.round(Geo.groundSize(doc)[0] / 1000), { min: 5, max: 2000, step: 5, unit: 'km', unitName: 'kilometres',
      onCommit: (v) => {
        const terrain = C().terrainM(doc);
        api.snapshot();
        doc.geo = Geo.recentre(doc);
        doc.geo.mpu = (v * 1000) / doc.width;
        C().setTerrain(doc, terrain);
        groundMoved(doc);
        geoChanged();
      },
    });
    box.append(row('Ground across', km));
    const t = MM.ui.stepper(Math.round(C().terrainM(doc)), { min: 100, max: 5000, step: 100, unit: 'm', unitName: 'metres',
      onCommit: (v) => { api.snapshot(); C().setTerrain(doc, v); api.dropSnapshotIfUnchanged(); api.changed(); build(); },
    });
    box.append(row('Terrain detail', t));
    box.append(el('p', { className: 'help', textContent: 'Campaign maps use a hidden hex grid for terrain. Smaller values are finer.' }));
  }

  /* ---------- 2. Elevation (direct apply) ---------- */
  const fmtM = (v) => String(+v.toFixed(1));
  function applyElevNow(doc, opt = {}) {
    const hd = doc.heights;
    if (!hd) return;
    const keepHand = opt.keepHand ?? (layers.impElev.keepHand !== false);
    const plan = I().levelsPlan(doc, hd, { maxLevel: doc.style.levels.length - 1, autoTop: autoTop(), keepHand });
    if (!plan.changes.length && !opt.force) return;
    if (!opt.noSnapshot) api.snapshot();
    I().applyLevels(doc, plan.changes, !keepHand);
    if (!opt.noSnapshot) { api.dropSnapshotIfUnchanged(); api.changed(); build(); }
  }
  function clearElevNow(doc) {
    const keepHand = layers.impElev.keepHand !== false;
    const changes = [];
    for (const k in doc.hexes) if (doc.hexes[k].e && !(keepHand && doc.hexes[k].he)) changes.push([k, 0]);
    if (!changes.length) return;
    api.snapshot();
    I().applyLevels(doc, changes, !keepHand);
    api.dropSnapshotIfUnchanged();
    api.changed();
    build();
  }
  function elevRows(box) {
    const { el, row } = api, doc = api.doc(), hd = doc.heights;
    if (!hd || I().stale(doc, hd)) {
      box.append(el('p', { className: 'help', textContent: hd ? 'Elevation data is out of date for this area.' : 'No elevation imported yet.' }));
      box.append(MM.ui.buttons(MM.ui.button(hd ? 'Refresh elevation' : 'Import elevation', () => importSingle('elev'), { tone: 'primary' })));
      return;
    }
    const on = hasElevOnMap(doc);
    box.append(MM.ui.toggle('Use real elevation', on, (v) => { if (v) applyElevNow(doc); else clearElevNow(doc); }));
    if (!on) return;

    const [lo, hi] = I().medianRange(hd), top = doc.style.levels.length - 1;
    const auto = I().autoStep(hd, autoTop()), fine = auto < 5 ? 0.5 : 1;
    let min = fine;
    while (I().topLevel(hd, min) > top) min += fine;
    const max = Math.max(auto * 4, Math.ceil(hi - lo) + 1, min + fine);
    const step0 = hd.step, v0 = Math.min(max, Math.max(min, hd.step || auto));
    const info = el('p', { className: 'help' });
    const updateInfo = (s) => {
      const p = I().levelsPlan(doc, hd, { step: s, maxLevel: top, autoTop: autoTop() });
      info.textContent = `${Math.round(lo)}–${Math.round(hi)} m on this map · ${p.top + 1} level${p.top ? 's' : ''} (0–${p.top}).`;
    };
    updateInfo(v0);

    const slider = MM.ui.slider(v0, {
      min, max, step: fine, format: (v) => `${fmtM(v)} m`,
      onInput: (v) => { updateInfo(v); },
      onCommit: (v) => {
        api.snapshot();
        hd.step = v;
        applyElevNow(doc, { noSnapshot: true });
        api.dropSnapshotIfUnchanged();
        api.changed();
        build();
      },
    });
    box.append(row('Metres per level', slider));
    box.append(MM.ui.buttons(MM.ui.button(`Auto (${fmtM(auto)} m)`, () => {
      if (!hd.step) return;
      api.snapshot();
      hd.step = null;
      applyElevNow(doc, { noSnapshot: true });
      api.dropSnapshotIfUnchanged();
      api.changed();
      build();
    }, { small: true, pressed: !hd.step })));

    const hand = I().handCount(doc, 'he');
    box.append(MM.ui.toggle(hand ? `Keep hand-painted (${hand})` : 'Keep hand-painted', layers.impElev.keepHand !== false, (v) => {
      layers.impElev.keepHand = v; saveLayers();
      applyElevNow(doc, { keepHand: v });
    }));
    box.append(info);
  }

  /* ---------- 3. Terrain (direct apply) ---------- */
  function applyTerrainNow(doc, opt = {}) {
    const lc = doc.landCover;
    if (!lc) return;
    const o = Object.assign(terrainOpt(), opt);
    const plan = I().terrainPlan(doc, lc, 'all', o);
    if (!plan.changes.length && !opt.force) return;
    if (!opt.noSnapshot) api.snapshot();
    I().applyTerrain(doc, plan.changes, !o.keepHand);
    if (!opt.noSnapshot) { api.dropSnapshotIfUnchanged(); api.changed(); build(); }
  }
  function clearTerrainNow(doc) {
    const keepHand = layers.impTerrain.keepHand !== false;
    const changes = [];
    for (const k in doc.hexes) if (doc.hexes[k].t && !(keepHand && doc.hexes[k].ht)) changes.push([k, null]);
    if (!changes.length) return;
    api.snapshot();
    I().applyTerrain(doc, changes, !keepHand);
    api.dropSnapshotIfUnchanged();
    api.changed();
    build();
  }
  function terrainRows(box) {
    const { el, row } = api, doc = api.doc(), lc = doc.landCover;
    if (!lc || I().stale(doc, lc)) {
      box.append(el('p', { className: 'help', textContent: lc ? 'Land cover data is out of date for this area.' : 'No land cover imported yet.' }));
      box.append(MM.ui.buttons(MM.ui.button(lc ? 'Refresh terrain' : 'Import terrain', () => importSingle('cover'), { tone: 'primary' })));
      return;
    }
    const on = hasTerrainOnMap(doc);
    box.append(MM.ui.toggle('Use real terrain', on, (v) => { if (v) applyTerrainNow(doc); else clearTerrainNow(doc); }));
    if (!on) return;

    const opt = terrainOpt();
    box.append(MM.ui.toggle('Fields (cropland)', opt.fields, (v) => {
      layers.impTerrain.fields = v; saveLayers();
      applyTerrainNow(doc);
    }, { title: 'Paint cropland as fields, or leave open ground clear' }));

    box.append(row('Forest density', MM.ui.segments(layers.impTerrain.forest || 'balanced', [
      { value: 'less', label: 'Less', title: 'Require 65% tree cover for forest' },
      { value: 'balanced', label: 'Balanced', title: 'Require 50% tree cover for forest' },
      { value: 'more', label: 'More', title: 'Require 35% tree cover for forest' },
    ], { onPick: (v) => { layers.impTerrain.forest = v; saveLayers(); applyTerrainNow(doc); }, ariaLabel: 'Forest density' })));

    box.append(MM.ui.toggle('Marsh & wetlands', opt.marsh, (v) => {
      layers.impTerrain.marsh = v; saveLayers();
      applyTerrainNow(doc);
    }));

    const hand = I().handCount(doc, 'ht');
    box.append(MM.ui.toggle(hand ? `Keep hand-painted (${hand})` : 'Keep hand-painted', opt.keepHand, (v) => {
      layers.impTerrain.keepHand = v; saveLayers();
      applyTerrainNow(doc, { keepHand: v });
    }));
  }

  /* ---------- 4. Rivers (direct apply, clean 4 water rows) ---------- */
  function applyRiversNow(doc, opt = {}) {
    const lr = doc.lines;
    if (!lr) return;
    const L = riverSet(), keepHand = layers.rivers.keepHand !== false;
    const plan = IL().riversPlan(doc, lr, { mode: L.mode, only: 'all', sizes: riverSizes(), freedom: riverFreedom(doc) });
    if (!opt.noSnapshot) api.snapshot();
    IL().applyRivers(doc, plan, keepHand ? 'imported' : 'all');
    if (!opt.noSnapshot) { api.dropSnapshotIfUnchanged(); api.changed(); build(); }
  }
  function clearRiversNow(doc) {
    const keepHand = layers.rivers.keepHand !== false;
    const left = keepHand ? doc.rivers.filter((r) => !r.imported) : [];
    if (left.length === doc.rivers.length) return;
    api.snapshot();
    doc.rivers = left;
    api.dropSnapshotIfUnchanged();
    api.changed();
    build();
  }
  function riverRows(box) {
    const { el, row } = api, doc = api.doc(), lr = doc.lines, L = riverSet();
    if (!lr || I().stale(doc, lr)) {
      box.append(el('p', { className: 'help', textContent: lr ? 'River data is out of date for this area.' : 'No rivers imported yet.' }));
      box.append(MM.ui.buttons(MM.ui.button(lr ? 'Refresh rivers' : 'Import rivers', () => importSingle('osm'), { tone: 'primary' })));
      return;
    }
    if (!lr.lines.length) {
      box.append(el('p', { className: 'help', textContent: 'No rivers or streams found in this map area.' }));
      return;
    }
    const on = hasImportedRivers(doc);
    box.append(MM.ui.toggle('Use real rivers', on, (v) => { if (v) applyRiversNow(doc); else clearRiversNow(doc); }));
    if (!on) return;

    if (!isCamp()) {
      box.append(row('Course', MM.ui.segments(L.mode, [
        { value: 'edges', label: 'Hex edges', title: 'Follow the closest hex borders' },
        { value: 'real', label: 'Natural', title: 'Follow the true geographic course' },
      ], { onPick: (v) => { L.mode = v; saveLayers(); applyRiversNow(doc); }, ariaLabel: 'River course' })));

      if (L.mode === 'edges') {
        const v0 = Math.round(riverFreedom(doc) * 100) / 100;
        const slider = MM.ui.slider(v0, {
          min: 0, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)}%`,
          onCommit: (v) => {
            api.snapshot();
            lr.freedom = v;
            applyRiversNow(doc, { noSnapshot: true });
            api.dropSnapshotIfUnchanged();
            api.changed();
            build();
          },
        });
        box.append(row('Freedom', slider));
      }
    }

    const c = IL().countKinds(lr), sizes = riverSizes(), mm = riverMM();
    const KINDS = [['river', 'Rivers'], ['canal', 'Canals'], ['stream', 'Streams'], ['ditch', 'Ditches & drains']];
    for (const [k, label] of KINDS) {
      if (!c[k] && !(k === 'ditch' && c.drain)) continue;
      if (isCamp()) {
        box.append(row(label, MM.ui.select(mm[k], WIDTHS_MM, (v) => { L.mm[k] = v; saveLayers(); applyRiversNow(doc); }, { numeric: true })));
      } else {
        box.append(row(label, MM.ui.select(sizes[k], WIDTHS, (v) => { L.sizes[k] = v; saveLayers(); applyRiversNow(doc); }, { numeric: true })));
      }
    }

    box.append(MM.ui.toggle('Keep hand-drawn rivers', layers.rivers.keepHand !== false, (v) => {
      layers.rivers.keepHand = v; saveLayers();
      applyRiversNow(doc);
    }));
  }

  /* ---------- 5. Roads (Hex maps, direct apply, 4 clean cartographic tiers) ---------- */
  function applyRoadsNow(doc, opt = {}) {
    const lr = doc.lines;
    if (!lr || !Array.isArray(lr.roads)) return;
    const keepHand = layers.roads.keepHand !== false;
    const plan = IL().roadsPlan(doc, lr, { classes: roadClasses() });
    if (!opt.noSnapshot) api.snapshot();
    IL().applyRoads(doc, plan, keepHand);
    if (!opt.noSnapshot) { api.dropSnapshotIfUnchanged(); api.changed(); build(); }
  }
  function clearRoadsNow(doc) {
    const keepHand = layers.roads.keepHand !== false;
    const left = keepHand ? doc.roads.filter((r) => !r.imported) : doc.roads.filter((r) => r.net);
    if (left.length === doc.roads.length) return;
    api.snapshot();
    doc.roads = left;
    api.dropSnapshotIfUnchanged();
    api.changed();
    build();
  }
  function roadRows(box) {
    const { el, row } = api, doc = api.doc(), lr = doc.lines;
    if (!lr || !Array.isArray(lr.roads) || I().stale(doc, lr)) {
      box.append(el('p', { className: 'help', textContent: lr && Array.isArray(lr.roads) ? 'Road data is out of date for this area.' : 'No roads imported yet.' }));
      box.append(MM.ui.buttons(MM.ui.button('Import roads', () => importSingle('osm'), { tone: 'primary' })));
      return;
    }
    if (!lr.roads.length) {
      box.append(el('p', { className: 'help', textContent: 'No roads found in this map area.' }));
      return;
    }
    const on = hasImportedRoads(doc);
    box.append(MM.ui.toggle('Use real roads', on, (v) => { if (v) applyRoadsNow(doc); else clearRoadsNow(doc); }));
    if (!on) return;

    const cls = roadClasses(), counts = IL().countRoadTiers(lr);
    const FULL = [['off', 'Off'], ['main', 'Chaussée'], ['road', 'Road'], ['track', 'Track']];
    const TRACK_OPTS = [['off', 'Off'], ['road', 'Road'], ['track', 'Track']];
    const TIERS = [
      ['main', 'Main roads', 'Highways and primary roads', FULL],
      ['regional', 'Regional roads', 'Secondary and tertiary roads', FULL],
      ['local', 'Local lanes', 'Village and country roads', FULL],
      ['track', 'Tracks & paths', 'Farm and forest tracks', TRACK_OPTS],
    ];
    for (const [k, label, tip, opts] of TIERS) {
      if (!counts[k]) continue;
      const r = row(label, MM.ui.select(cls[k], opts, (v) => {
        layers.roads.classes[k] = v; saveLayers();
        applyRoadsNow(doc);
      }));
      r.title = tip;
      box.append(r);
    }

    box.append(MM.ui.toggle('Keep hand-drawn roads', layers.roads.keepHand !== false, (v) => {
      layers.roads.keepHand = v; saveLayers();
      applyRoadsNow(doc);
    }));
  }

  /* ---------- single-source import fallback (for older maps missing one layer) ---------- */
  async function importSingle(which) {
    if (!api || !located()) return;
    const doc = api.doc(), camp = isCamp();
    if (importing) importing.ac.abort();
    const ac = new AbortController(), signal = ac.signal;
    const job = (importing = { ac, text: `Importing ${which === 'elev' ? 'elevation' : which === 'cover' ? 'terrain' : 'rivers & roads'}…` });
    updateOverlayPill(); build();
    try {
      if (which === 'elev') {
        const g = await tries(() => MM.Sources.elevation(doc, Object.assign({ signal }, camp ? { perHex: 12, maxTiles: 120 } : {})), signal);
        const hd = await I().readHeights(doc, g, { signal });
        if (signal.aborted || api.doc() !== doc) return;
        api.snapshot();
        doc.heights = Object.assign(I().heightsRecord(doc, hd), { step: doc.heights ? doc.heights.step : null });
        applyElevNow(doc, { noSnapshot: true });
        api.dropSnapshotIfUnchanged(); api.changed();
      } else if (which === 'cover') {
        const g = await tries(() => MM.Coverage.landCover(doc, { signal, maxSide: 2048 }), signal);
        const lc = await I().readCover(doc, g, { signal });
        if (signal.aborted || api.doc() !== doc) return;
        api.snapshot();
        doc.landCover = I().coverRecord(doc, lc);
        applyTerrainNow(doc, { noSnapshot: true });
        api.dropSnapshotIfUnchanged(); api.changed();
      } else if (which === 'osm') {
        const kinds = camp ? ['river', 'canal'] : MM.Osm.autoKinds(Geo.metresPerHex(doc));
        const g = await tries(() => MM.Osm.riversRoads(doc, { signal, kinds }), signal);
        const lr = await IL().readLines(doc, g, { signal });
        if (signal.aborted || api.doc() !== doc) return;
        api.snapshot();
        doc.lines = IL().linesRecord(doc, lr, doc.lines ? doc.lines.freedom : null);
        applyRiversNow(doc, { noSnapshot: true });
        if (!camp) applyRoadsNow(doc, { noSnapshot: true });
        api.dropSnapshotIfUnchanged(); api.changed();
      }
      MM.analytics?.event('world-import', doc, { layer: which });
    } catch (e) {
      if (e.name !== 'AbortError' && !signal.aborted) { MM.analytics?.event('world-import-failed', doc, { layer: which }); console.error(e); api.flash('Import failed: ' + e.message); }
    } finally {
      if (importing === job) importing = null;
      updateOverlayPill(); build(); api.drawView();
    }
  }

  /* ---------- 6. Reference overlays (strictly view-only, never exported) ---------- */
  function refRows(box) {
    const { el, row } = api;
    layerRows(box, 'base', 'Base map');
    if (layers.base.on) {
      const bm = MM.ui.segments(layers.base.style, Object.entries(MM.Sources.baseMaps).map(([k, b]) => ({ value: k, label: b.label })),
        { onPick: (v) => { layers.base.style = v; saveLayers(); build(); api.drawView(); }, ariaLabel: 'Base map style' });
      box.append(row('Style', bm));
    }
    refDataRow(box, 'places', 'Settlements');

    const raw = el('details', { className: 'credits', open: rawRefOpen });
    raw.addEventListener('toggle', () => { rawRefOpen = raw.open; });
    raw.append(el('summary', { textContent: 'Raw source data' }));
    refDataRow(raw, 'elev', 'Raw hillshade');
    refDataRow(raw, 'cover', 'Raw land cover');
    refDataRow(raw, 'osm', 'Raw OSM lines');
    box.append(raw);
    box.append(el('p', { className: 'help', textContent: 'View-only overlays for checking or tracing. Never exported.' }));
  }
  function refDataRow(box, name, label) {
    const { el } = api, st = state[name];
    layerRows(box, name, label, () => { if (!layers[name].on) free(name); });
    if (layers[name].on) {
      const statusEl = el('p', { className: 'help' + (st.err ? ' warn' : '') });
      st.statusEls.push(statusEl);
      box.append(statusEl);
      updateStatus(name);
      if (st.err) box.append(MM.ui.buttons(MM.ui.button('Try again', () => { st.key = null; ensure(name); build(); }, { small: true })));
    }
  }

  /* ---------- view-only raw data layers (only fetched when toggled on in Reference) ---------- */
  const DATA = {
    elev: {
      label: 'Raw hillshade', what: 'elevation',
      fetch: (doc, o) => MM.Sources.elevation(doc, o),
      image: (g) => shade(g),
      status: (g) => `${Math.round(g.min)}–${Math.round(g.max)} m. Point at the map to read height.`,
      hover: (g, x, y) => { const h = Geo.heightAt(g, x, y); return h === h ? `${h.toFixed(h < 100 ? 1 : 0)} m` : ''; },
      credit: 'Elevation: AWS Terrain Tiles (Mapzen Terrarium: SRTM, GMTED2010, ETOPO1, EU-DEM and others).',
    },
    cover: {
      label: 'Raw land cover', what: 'land cover', crisp: true,
      fetch: (doc, o) => MM.Coverage.landCover(doc, o),
      image: (g) => coverImage(g),
      status: (g) => `ESA WorldCover 2021 (${g.mPerPx.toFixed(0)} m). Point at the map to read class.`,
      hover: (g, x, y) => { const c = MM.Coverage.CLASSES[MM.Coverage.classAt(g, x, y)]; return c ? c[0] : ''; },
      credit: 'Land cover: © ESA WorldCover project 2021 (CC-BY 4.0), via Microsoft Planetary Computer.',
    },
    osm: {
      label: 'Raw OSM lines', what: 'rivers and roads',
      fetch: (doc, o) => MM.Osm.riversRoads(doc, Object.assign(o, { kinds: autoKinds() })),
      draw: (ctx, g, v) => drawOsm(ctx, g, v),
      status: (g) => `${g.ways.length} lines from OpenFreeMap (${g.version}). Point at a line for its name.`,
      hover: (g, x, y, v) => osmHover(g, x, y, v),
      credit: 'Rivers and roads: OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors (ODbL).',
    },
    places: {
      label: 'Settlements', what: 'settlements',
      fetch: (doc, o) => MM.Places.settlements(doc, o),
      draw: (ctx, g, v) => drawPlaces(ctx, g, v),
      status: (g) => `${g.places.length} places from GeoNames. Point at a dot for details.`,
      hover: (g, x, y, v) => placeHover(g, x, y, v),
      credit: 'Settlements: GeoNames (geonames.org, CC-BY 4.0).',
      release: () => MM.Places.unload(),
    },
  };
  const state = Object.fromEntries(Object.keys(DATA).map((k) => [k, { key: null, grid: null, img: null, loading: null, err: '', statusEls: [] }]));
  const dataKey = (doc) => JSON.stringify([doc.geo, doc.width, doc.height, doc.hexSize]);
  const ready = (name) => layers[name].on && state[name].grid && state[name].key === dataKey(api.doc());

  function ensure(name) {
    const doc = api.doc(), st = state[name], D = DATA[name];
    if (!layers[name].on || !located()) return;
    const key = dataKey(doc);
    if (st.key === key) return;
    stop(name);
    const ac = new AbortController(), job = { done: 0, total: 0, ac };
    Object.assign(st, { key, grid: null, img: null, err: '', loading: job });
    D.fetch(doc, { signal: ac.signal, onProgress: (d, t) => { job.done = d; job.total = t; updateStatus(name); } })
      .then((grid) => { if (st.loading === job) { st.grid = grid; st.img = D.image ? D.image(grid) : null; dataRev++; } })
      .catch((e) => { if (st.loading === job) { console.error(e); st.err = `Could not fetch ${D.what}: ${e.message}`; } })
      .finally(() => { if (st.loading === job) { st.loading = null; build(); api.drawView(); } });
  }
  function free(name) {
    stop(name);
    Object.assign(state[name], { key: null, grid: null, img: null, err: '' });
    if (DATA[name].release) DATA[name].release();
    dataRev++;
  }
  function stop(name) {
    const st = state[name];
    if (!st.loading) return;
    st.loading.ac.abort();
    Object.assign(st, { key: null, loading: null });
  }
  function updateStatus(name) {
    const st = state[name];
    if (!st.statusEls.length) return;
    const g = st.grid, j = st.loading;
    const text = j ? `Loading ${DATA[name].what}… ${j.total ? `${j.done} of ${j.total} tiles` : ''}`
      : st.err ? st.err : g ? DATA[name].status(g) : '';
    for (const e of st.statusEls) e.textContent = text;
  }

  /* ---------- raw overlay drawing ---------- */
  function coverImage(g) {
    const c = document.createElement('canvas');
    c.width = g.w; c.height = g.h;
    const cx = c.getContext('2d'), im = cx.createImageData(g.w, g.h), px = im.data, rgb = {};
    for (const k in MM.Coverage.CLASSES) rgb[k] = MM.hexToRgb(MM.Coverage.CLASSES[k][1]).map((v) => Math.round(v * 255));
    for (let i = 0; i < g.data.length; i++) {
      const v = rgb[g.data[i]];
      if (!v) continue;
      px[i * 4] = v[0]; px[i * 4 + 1] = v[1]; px[i * 4 + 2] = v[2]; px[i * 4 + 3] = 255;
    }
    cx.putImageData(im, 0, 0);
    return c;
  }
  function shade(gr) {
    const { w, h, data, min, max } = gr, c = document.createElement('canvas');
    c.width = w; c.height = h;
    const cx = c.getContext('2d'), im = cx.createImageData(w, h), px = im.data;
    const span = Math.max(1, max - min), k = 3 / (2 * gr.mPerSample);
    const alt = Math.PI / 4, lx = -Math.cos(alt) * Math.SQRT1_2, ly = -Math.cos(alt) * Math.SQRT1_2, lz = Math.sin(alt);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const idx = j * w + i, v = data[idx];
      if (v !== v) continue;
      const at = (ii, jj) => { const u = data[Math.min(h - 1, Math.max(0, jj)) * w + Math.min(w - 1, Math.max(0, ii))]; return u === u ? u : v; };
      const nx = -(at(i + 1, j) - at(i - 1, j)) * k, ny = -(at(i, j + 1) - at(i, j - 1)) * k;
      const s = Math.max(0, (nx * lx + ny * ly + lz) / Math.hypot(nx, ny, 1)) / lz;
      const t = Math.min(1, Math.max(0, (v - min) / span));
      const g = Math.min(255, Math.max(0, 255 * (0.12 + 0.76 * t) * (0.5 + 0.5 * s)));
      px[idx * 4] = px[idx * 4 + 1] = px[idx * 4 + 2] = g; px[idx * 4 + 3] = 255;
    }
    cx.putImageData(im, 0, 0);
    return c;
  }
  function osmGroups(g) {
    if (g.groups) return g.groups;
    const T = MM.Osm.TYPES, by = new Map();
    for (const w of g.ways) {
      const t = T[w.type], dash = t.dash || (w.intermittent ? [4, 3] : null), k = [w.type, !!dash, w.tunnel, w.bridge].join('|');
      if (!by.has(k)) by.set(k, { t, dash, tunnel: w.tunnel, bridge: w.bridge, path: new Path2D() });
      const p = by.get(k).path, q = w.pts;
      p.moveTo(q[0], q[1]);
      for (let i = 2; i < q.length; i += 2) p.lineTo(q[i], q[i + 1]);
    }
    return (g.groups = [...by.values()]);
  }
  function drawOsm(ctx, g, v) {
    const px = 1 / v.z, a = ctx.globalAlpha;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const G of osmGroups(g)) {
      ctx.globalAlpha = a * (G.tunnel ? 0.35 : 1);
      ctx.setLineDash(G.dash ? G.dash.map((d) => d * px) : []);
      if (G.bridge) { ctx.strokeStyle = '#1b1915'; ctx.lineWidth = (G.t.w + 2) * px; ctx.stroke(G.path); }
      ctx.strokeStyle = G.t.color; ctx.lineWidth = G.t.w * px; ctx.stroke(G.path);
    }
    ctx.setLineDash([]); ctx.globalAlpha = a;
  }
  function osmHover(g, x, y, v) {
    let best = null, bd = 7 / v.z;
    for (const w of g.ways) for (let q = w.pts, i = 2; i < q.length; i += 2) {
      const ax = q[i - 2], ay = q[i - 1], dx = q[i] - ax, dy = q[i + 1] - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (d < bd) { bd = d; best = w; }
    }
    if (!best) return '';
    return `${best.name || best.ref || 'No name'}: ${MM.Osm.TYPES[best.type].label.toLowerCase()}`;
  }

  const dotR = (p) => (p.group === 'section' ? 2.2 : 2.6 + Math.min(4.5, Math.log10(1 + p.pop) * 0.9));
  function drawPlaces(ctx, g, v) {
    const px = 1 / v.z, G = MM.Places.GROUPS;
    for (let i = g.places.length - 1; i >= 0; i--) {
      const p = g.places[i], r = dotR(p) * px;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.lineWidth = 1.4 * px;
      if (p.group === 'section') { ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fill(); ctx.strokeStyle = G.section.color; ctx.stroke(); }
      else { ctx.fillStyle = G[p.group].color; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke(); }
    }
    ctx.font = `600 ${11.5 * px}px system-ui`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.lineJoin = 'round';
    const boxes = [];
    for (const p of g.places.slice(0, 600)) {
      const r = dotR(p) * px, w = ctx.measureText(p.name).width, bx = p.x + r + 3 * px, b = [bx, p.y - 7 * px, bx + w, p.y + 7 * px];
      if (boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
      boxes.push(b);
      ctx.lineWidth = 3 * px; ctx.strokeStyle = 'rgba(255,255,255,.88)'; ctx.strokeText(p.name, bx, p.y);
      ctx.fillStyle = p.group === 'gone' ? MM.Places.GROUPS.gone.color : '#1b1915'; ctx.fillText(p.name, bx, p.y);
    }
  }
  function placeHover(g, x, y, v) {
    let best = null, bd = 9 / v.z;
    for (const p of g.places) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } }
    if (!best) return '';
    const out = [`${best.name}: ${MM.Places.CODES[best.code] || best.code}${best.pop ? `, pop. ${best.pop.toLocaleString('en')}` : ''}`];
    if (best.hist) out.push('Historic: ' + best.hist.slice(0, 4).map(([n]) => n).join(', '));
    return out;
  }

  /* ---------- view canvas pass ---------- */
  let cache = null, dataRev = 0, tileRev = 0;
  function draw(ctx, v) {
    if (!api || !located()) return;
    const doc = api.doc();
    const x0 = Math.max(0, v.x), y0 = Math.max(0, v.y), x1 = Math.min(doc.width, v.x + v.w / v.z), y1 = Math.min(doc.height, v.y + v.h / v.z);
    if (x1 <= x0 || y1 <= y0) return;
    const W = ctx.canvas.width, H = ctx.canvas.height;
    if (!W || !H) return;
    const key = [v.x, v.y, v.z, W, H, dataKey(doc), JSON.stringify(layers), dataRev, layers.base.on ? tileRev : 0, ...extraCards.map((x) => (x.key ? x.key() : ''))].join('|');
    if (!cache || cache.key !== key) {
      if (!cache || cache.canvas.width !== W || cache.canvas.height !== H) cache = { canvas: Object.assign(document.createElement('canvas'), { width: W, height: H }) };
      const c = cache.canvas.getContext('2d');
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, W, H);
      c.setTransform(ctx.getTransform());
      c.save();
      c.beginPath(); c.rect(0, 0, doc.width, doc.height); c.clip();
      if (layers.base.on) drawBase(c, doc, v, [x0, y0, x1, y1]);
      for (const name in DATA) {
        if (!ready(name)) continue;
        const gr = state[name].grid;
        c.globalAlpha = layers[name].opacity;
        if (DATA[name].draw) DATA[name].draw(c, gr, v);
        else { c.imageSmoothingEnabled = !DATA[name].crisp; c.imageSmoothingQuality = 'low'; c.drawImage(state[name].img, gr.x0, gr.y0, gr.w * gr.step, gr.h * gr.step); }
        c.globalAlpha = 1;
      }
      for (const x of extraCards) if (x.draw && (!x.show || x.show(doc))) x.draw(c, doc, v);
      c.restore();
      cache.key = key;
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(cache.canvas, 0, 0);
    ctx.restore();

    const [mx, my] = v.hover || [-1, -1];
    if (!v.hover || mx < 0 || my < 0 || mx > doc.width || my > doc.height) return;
    const lines = Object.keys(DATA).filter(ready).flatMap((n) => DATA[n].hover(state[n].grid, mx, my, v))
      .concat(...extraCards.map((x) => (x.hover && (!x.show || x.show(doc)) ? x.hover(doc, mx, my, v) : ''))).filter(Boolean);
    if (!lines.length) return;
    const px = 1 / v.z, lh = 17 * px, bx = mx + 14 * px, by = my + 10 * px;
    ctx.font = `600 ${12 * px}px system-ui`;
    const tw = Math.max(...lines.map((t) => ctx.measureText(t).width));
    ctx.fillStyle = 'rgba(28,22,14,.82)';
    ctx.fillRect(bx - 5 * px, by - 2 * px, tw + 10 * px, lines.length * lh + 2 * px);
    ctx.fillStyle = '#f3ecd8'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    lines.forEach((t, i) => ctx.fillText(t, bx, by + 1.5 * px + i * lh));
  }

  /* ---------- Base map tiles (shared with GeoPicker) ---------- */
  const tiles = new Map();
  const tileWatchers = new Set([() => api.drawView()]);
  let redrawQueued = false;
  const redrawSoon = () => { if (!redrawQueued) { redrawQueued = true; requestAnimationFrame(() => { redrawQueued = false; for (const f of tileWatchers) f(); }); } };
  function tile(z, x, y, load) {
    const style = layers.base.style, k = style + '/' + z + '/' + x + '/' + y;
    let t = tiles.get(k);
    if (!t && load) {
      t = { img: new Image(), ok: false };
      t.img.crossOrigin = 'anonymous';
      t.img.onload = () => { t.ok = true; tileRev++; redrawSoon(); };
      t.img.onerror = () => { t.failed = true; };
      t.img.src = MM.Sources.baseTile(style, z, x, y);
      tiles.set(k, t);
      if (tiles.size > 200) for (const old of tiles.keys()) { const o = tiles.get(old); if (o.img) o.img.src = ''; tiles.delete(old); if (tiles.size <= 160) break; }
    }
    return t;
  }
  function drawBase(ctx, doc, v, [x0, y0, x1, y1]) {
    const g = doc.geo, M = Geo.merc;
    const [n, w] = Geo.toLatLon(g, x0, y0), [s, e] = Geo.toLatLon(g, x1, y1);
    const want = g.mpu / (v.z * v.dpr);
    let z = Math.max(1, Math.min(19, Math.round(Math.log2(M.res(g.lat, 0) / want))));
    let list = M.tiles({ n, s, w, e }, z);
    while (list.length > 80 && z > 1) list = M.tiles({ n, s, w, e }, --z);
    ctx.globalAlpha = layers.base.opacity;
    ctx.imageSmoothingEnabled = true;
    const pad = 0.4 / v.z;
    for (const t of list) {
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

  let touchTimer = null;
  function touched() {
    dataRev++;
    if (!api || !(api.doc().landCover || api.doc().heights || api.doc().lines)) return;
    clearTimeout(touchTimer);
    touchTimer = setTimeout(build, 300);
  }

  /* ---------- Extend map ---------- */
  let extending = null;
  function before(doc) {
    if (!Geo.valid(doc.geo)) return null;
    const fits = (rec) => rec && !I().stale(doc, rec), b = {};
    if (fits(doc.landCover)) b.cover = { same: !I().terrainPlan(doc, doc.landCover, 'all', terrainOpt()).changes.length };
    if (fits(doc.heights)) {
      const p = I().levelsPlan(doc, doc.heights, { maxLevel: doc.style.levels.length - 1, autoTop: autoTop() });
      b.elev = { same: !p.changes.length, base: p.base, step: p.step };
    }
    if (fits(doc.lines)) b.osm = { same: IL().riversPlan(doc, doc.lines, { mode: riverSet().mode, only: 'all', sizes: riverSizes(), freedom: riverFreedom(doc) }).same, roads: hasImportedRoads(doc) };
    if (isCamp() && doc.network && doc.network.nodes.length) b.network = true;
    if (doc.coast && MM.CoastPanel && !MM.Coast.stale(doc) && !doc.coast.edited) b.coast = true;
    return b;
  }
  async function extend(b, box) {
    if (extending) extending.ac.abort();
    const doc = api.doc(), S = doc.hexSize * 0.5;
    const grew = box[0] > S || box[1] > S || box[2] < doc.width - S || box[3] < doc.height - S;
    if (!b || !grew || !(b.cover || b.elev || b.osm || b.network || b.coast)) return;
    const ac = new AbortController(), signal = ac.signal, job = (extending = { ac, text: 'Extending real-world data onto new ground…' });
    const tiles = {}, progress = (k) => (d, t) => { tiles[k] = [d, t]; let dd = 0, tt = 0; for (const v of Object.values(tiles)) { dd += v[0]; tt += v[1]; } job.text = `Extending real-world data: ${dd} of ${tt} tiles…`; updateOverlayPill(); };
    updateOverlayPill(); build();
    const camp = isCamp(), keep = [box[0], box[1], box[2], box[3]];
    const outside = (key) => { const [x, y] = MM.Hex.center(...MM.Hex.parse(key), doc); return x < keep[0] || y < keep[1] || x > keep[2] || y > keep[3]; };
    try {
      const [cover, elev, osm, places, coast] = await Promise.all([
        b.cover && tries(() => MM.Coverage.landCover(doc, { signal, onProgress: progress('cover') }), signal),
        b.elev && tries(() => MM.Sources.elevation(doc, Object.assign({ signal, onProgress: progress('elev') }, camp ? { perHex: 12, maxTiles: 120 } : {})), signal),
        b.osm && tries(() => MM.Osm.riversRoads(doc, { signal, kinds: autoKinds(), onProgress: progress('osm') }), signal),
        b.network && MM.NetworkPanel.places(doc),
        b.coast && tries(() => MM.CoastPanel.extend(doc, { signal, onProgress: progress('coast') }), signal),
      ]);
      const lc = cover && await I().readCover(doc, cover, { signal });
      const hd = elev && await I().readHeights(doc, elev, { signal });
      const lines = osm && await IL().readLines(doc, osm, { signal });
      if (signal.aborted || api.doc() !== doc) return;
      api.snapshot();
      if (lc) {
        doc.landCover = I().coverRecord(doc, lc);
        let ch = I().terrainPlan(doc, doc.landCover, 'all', terrainOpt()).changes;
        if (!b.cover.same) ch = ch.filter(([k]) => outside(k));
        I().applyTerrain(doc, ch);
      }
      if (hd) {
        doc.heights = Object.assign(I().heightsRecord(doc, hd), { step: doc.heights.step });
        const o = { maxLevel: doc.style.levels.length - 1, autoTop: autoTop() };
        let ch = I().levelsPlan(doc, doc.heights, b.elev.same ? o : Object.assign(o, { base: b.elev.base, step: b.elev.step })).changes;
        if (!b.elev.same) ch = ch.filter(([k]) => outside(k));
        I().applyLevels(doc, ch);
      }
      if (lines) {
        doc.lines = IL().linesRecord(doc, lines, doc.lines.freedom);
        const o = { mode: riverSet().mode, sizes: riverSizes(), freedom: riverFreedom(doc) };
        if (b.osm.same) IL().applyRivers(doc, IL().riversPlan(doc, doc.lines, Object.assign(o, { only: 'all' })), layers.rivers.keepHand !== false ? 'imported' : 'all');
        else IL().applyRivers(doc, IL().riversPlan(doc, doc.lines, Object.assign(o, { beyond: keep })), 'new');
        if (!camp && b.osm.roads) IL().applyRoads(doc, IL().roadsPlan(doc, doc.lines, { classes: roadClasses() }), layers.roads.keepHand !== false);
      }
      if (coast) MM.CoastPanel.applyExtend(doc, coast, outside);
      if (b.network && places) C().applyNetwork(doc, C().plan(doc, places, doc.network.params, doc.network.edits));
      api.dropSnapshotIfUnchanged();
      api.changed();
      api.flash('Extended real-world data onto the new ground.');
    } catch (e) {
      if (e.name !== 'AbortError' && !signal.aborted) { console.error(e); api.flash('Could not extend real-world data: ' + e.message); }
    } finally {
      if (extending === job) extending = null;
      updateOverlayPill(); build(); api.drawView();
    }
  }

  MM.GeoPanel = {
    before, extend, importAll,
    init(a) { api = a; }, build, draw, touched, tile, onTile: (f) => tileWatchers.add(f), baseCredit: () => MM.Sources.baseMaps[layers.base.style].credit,
    addCard: (x) => extraCards.push(x),
    open: (id) => { setOpen(id); build(); },
    toolCard,
    kit: () => ({ api, layers, saveLayers, layerRows, eye, build, located, isCamp, terrainOpt, riverSizes, riverSet, autoTop, autoKinds }),
  };
})();
