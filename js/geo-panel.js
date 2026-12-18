/* The World tab: where the map lies on the ground (doc.geo, see js/geo.js), and the check
   layers that draw fetched data raw over the map. Check layers are drawn on the view canvas only, like the trace
   image: never rendered into the map, never exported.
   app.js calls init() once with its helpers, build() whenever the doc changes, and draw() from drawView(). */
(function () {
  const MM = window.MM;
  const Geo = MM.Geo;
  const LAYER_KEY = 'hexmap-atelier-geo-layers';
  let api = null;

  // which check layers are on, per browser (not saved with the map, not undoable)
  const layers = Object.assign({ base: { on: false, opacity: 0.6, style: 'topo' }, elev: { on: false, opacity: 0.75 }, cover: { on: false, opacity: 0.6 }, places: { on: false, opacity: 1 }, osm: { on: false, opacity: 0.9, kinds: null }, byHex: { on: false, opacity: 0.7, view: 'cover', only: 'all' }, elevHex: { on: false, opacity: 0.7, only: 'all' }, rivers: { on: false, opacity: 0.9, mode: 'edges', only: 'all', sizes: {} }, campRivers: { mode: 'real', only: 'all', mm: {} }, network: { on: true, opacity: 0.9 } }, (() => {
    try { return JSON.parse(localStorage.getItem(LAYER_KEY)) || {}; } catch (e) { return {}; }
  })());
  if (!MM.Sources.baseMaps[layers.base.style]) layers.base.style = 'topo';
  delete layers.osm.source; // there used to be a choice of source (Overpass); OpenFreeMap is the only one now
  if (!Array.isArray(layers.osm.kinds)) layers.osm.kinds = null; // null: chosen by the scale
  for (const k of ['base', 'elev', 'cover', 'osm', 'places', 'byHex', 'elevHex', 'rivers']) layers[k] = Object.assign({ on: false, opacity: 0.6 }, layers[k]);
  if (!layers.rivers.sizes || typeof layers.rivers.sizes !== 'object') layers.rivers.sizes = {};
  layers.campRivers = Object.assign({ mode: 'real', only: 'all' }, layers.campRivers);
  if (!layers.campRivers.mm || typeof layers.campRivers.mm !== 'object') layers.campRivers.mm = {};
  layers.network = Object.assign({ on: true, opacity: 0.9 }, layers.network);
  const saveLayers = () => { try { localStorage.setItem(LAYER_KEY, JSON.stringify(layers)); } catch (e) { /* private mode */ } };

  const located = () => Geo.valid(api.doc().geo);
  // a campaign map (js/campaign.js): hidden hexes, its scale set by its width, its own river choices and a Network card
  const C = () => MM.Campaign;
  const isCamp = () => !!(api && C() && C().isCampaign(api.doc()));
  // a campaign map's network was laid out on the old ground: it goes (its settings and edits stay) when the ground moves
  const groundMoved = (doc) => { if (C() && C().isCampaign(doc)) C().dropNetwork(doc); };
  let mphNew = 450; // metres per hex for a map that has no location yet
  let results = null, searching = false, searchErr = '';

  /* ---------- panel: the World tab, one folding card per task ---------- */
  /* Only one card is open at a time (opening one closes the other), remembered per browser. Each source's card holds
     its steps in order: 1 look at the raw data, 2 the middle layer saved with the map, 3 the rule that makes map content. */
  const OPEN_KEY = 'hexmap-atelier-world-open';
  let openCard = (() => { try { return localStorage.getItem(OPEN_KEY); } catch (e) { return null; } })() || 'elev';
  let creditsOpen = false;
  const setOpen = (id) => { openCard = id; try { localStorage.setItem(OPEN_KEY, id || ''); } catch (e) { /* private mode */ } };

  function build() {
    if (!api) return;
    const { el } = api, doc = api.doc(), box = document.querySelector('#geoForm');
    api.clearControls(box);
    dataRev++; // the doc may have changed under the check layers (undo, a loaded map)
    for (const k in DATA) state[k].statusEls = [];
    if (MM.Kinds.of(doc) === 'area') {
      box.append(el('p', { className: 'help', textContent: 'Real-world ground for Area maps comes later. For now, paint the ground with the brushes, or put a picture under the map (Map tab → Trace image) and paint over it.' }));
      return;
    }
    const g = located();
    extendStatusEl = null;
    if (extending) {
      const p = el('div', { className: 'btnrow' });
      extendStatusEl = el('p', { className: 'help', textContent: extending.text });
      p.append(el('button', { type: 'button', textContent: 'Stop' }, { click: () => extending && extending.ac.abort() }));
      box.append(extendStatusEl, p);
    }
    card(box, 'where', 'Location', g ? whereSummary(doc) : 'not placed yet', null, whereRows, !g);
    if (g) {
      const extra = (after) => { for (const x of extraCards) if ((x.after || 'osm') === after && (!x.show || x.show(doc))) card(box, x.id, x.title, x.summary(doc), x.keys || null, x.fill); };
      card(box, 'elev', 'Elevation → levels', elevSummary(doc), ['elev', 'elevHex'], (b) => dataLayerRows(b, 'elev'));
      card(box, 'cover', 'Land cover → terrain', coverSummary(doc), ['cover', 'byHex'], (b) => dataLayerRows(b, 'cover'));
      extra('cover');
      card(box, 'osm', 'Rivers & roads → rivers', riverSummary(doc), ['osm', 'rivers'], (b) => dataLayerRows(b, 'osm'));
      extra('osm');
      card(box, 'ref', 'Reference', refSummary(), ['base', 'places'], refRows);
      // where the data comes from, folded away
      const cr = el('details', { className: 'credits', open: creditsOpen });
      cr.addEventListener('toggle', () => { creditsOpen = cr.open; });
      cr.append(el('summary', { textContent: 'Sources and credits' }));
      cr.append(el('p', { className: 'help', textContent: 'Base map tiles © ' + MM.Sources.baseMaps[layers.base.style].credit + '.' }));
      for (const name in DATA) cr.append(el('p', { className: 'help', textContent: typeof DATA[name].credit === 'function' ? DATA[name].credit() : DATA[name].credit }));
      box.append(cr);
    } else {
      box.append(el('p', { className: 'help worldNote', textContent: 'Once the map is placed, real heights, land cover and rivers can be read in and turned into levels, terrain and rivers.' }));
    }
    for (const name in DATA) ensure(name); // a layer that is on fetches its data even while its card is closed
    fillToolSlot();
  }

  /* A tool's real-world section (the side panel's Edit tab, under the tool's options): the World tab's card for the
     data that tool paints, built open, or a way to place the map first. It is built again with the World tab. */
  const TOOL_CARDS = {
    elev: ['elev', 'Elevation → levels', (doc) => elevSummary(doc), ['elev', 'elevHex']],
    terrain: ['cover', 'Land cover → terrain', (doc) => coverSummary(doc), ['cover', 'byHex']],
    river: ['osm', 'Rivers & roads → rivers', (doc) => riverSummary(doc), ['osm', 'rivers']],
  };
  let toolSlot = null;
  function toolCard(box, tool) {
    toolSlot = api && TOOL_CARDS[tool] && MM.Kinds.of(api.doc()) !== 'area' ? { box, tool } : null;
    if (!toolSlot) { api.clearControls(box); return false; }
    fillToolSlot();
    return true;
  }
  function fillToolSlot() {
    if (!toolSlot || !toolSlot.box.isConnected) return;
    const { el } = api, doc = api.doc(), { box, tool } = toolSlot, [id, title, summary, keys] = TOOL_CARDS[tool];
    api.clearControls(box);
    for (const k in DATA) state[k].statusEls = state[k].statusEls.filter((e) => e.isConnected);
    box.append(el('h3', { textContent: 'From the real world' }));
    if (!located()) {
      box.append(el('p', { className: 'help', textContent: `Pick the map's area on the world map first. Then ${{ elev: 'real heights', cover: 'real land cover', osm: 'real rivers' }[id]} can be read in here.` }));
      const br = el('div', { className: 'btnrow' });
      br.append(el('button', { type: 'button', className: 'primary', textContent: 'Pick the area…' }, { click: pickArea }));
      box.append(br);
      return;
    }
    card(box, id, title, summary(doc), keys, (b) => dataLayerRows(b, id), true);
  }

  /* One card: a header with an eye (shows or hides the card's layers on the map), its title and, while closed, a
     short summary; fill(body) fills it while open. */
  /* Cards other modules add (js/network-panel.js): { id, title, summary(doc), keys (its layers, for the eye), fill(body),
     show(doc) (whether the card is there), draw(ctx, doc, v) and hover(doc, x, y, v) over the map, key() (what its
     drawing depends on), after ('cover' or 'osm', the default: the card they come after) }. */
  const extraCards = [];
  function card(box, id, title, summary, keys, fill, forceOpen) {
    const { el } = api, open = !!forceOpen || openCard === id;
    const d = el('details', { className: 'card', open });
    const s = el('summary');
    if (keys) s.append(eye(keys.some((k) => layers[k].on), () => toggleCard(keys), 'this card\'s layers'));
    s.append(el('span', { className: 'cardTitle', textContent: title }), el('span', { className: 'cardSum', textContent: open ? '' : summary, title: open ? '' : summary }));
    d.append(s);
    // opening a card closes the one open before; the toggle event also fires for the card built open, so only a change counts
    d.addEventListener('toggle', () => {
      // a card built open fires its toggle a moment later; by then a newer build may have replaced it
      if (!d.isConnected) return;
      if (d.open && openCard !== id) { setOpen(id); build(); }
      else if (!d.open && openCard === id && !forceOpen) { setOpen(null); build(); }
    });
    if (open) {
      const body = el('div', { className: 'cardBody' });
      fill(body);
      d.append(body);
    }
    box.append(d);
  }
  // a numbered step inside a card; returns the box its rows go into
  function step(box, n, title) {
    const { el } = api, s = el('div', { className: 'step' }), h = el('div', { className: 'stepHead' });
    h.append(el('span', { className: 'num', textContent: n }), el('span', { textContent: title }));
    s.append(h);
    box.append(s);
    return s;
  }
  // an eye button: shows or hides something on the map (inside a card header it must not fold the card)
  const EYE = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><path d="M4 20L20 4"/></svg>';
  function eye(on, click, what) {
    const t = (on ? 'Hide ' : 'Show ') + what + (on ? ' from the map' : ' on the map');
    const b = api.el('button', { type: 'button', className: 'eye' + (on ? ' on' : ''), title: t, innerHTML: on ? EYE : EYE_OFF });
    b.setAttribute('aria-pressed', String(on));
    b.setAttribute('aria-label', what);
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); click(); });
    return b;
  }
  /* A card's header eye: hides every layer of the card that is on, and brings the same ones back next time
     (the raw layer if there is nothing to bring back). */
  const cardHidden = {};
  function toggleCard(keys) {
    const on = keys.filter((k) => layers[k].on);
    if (on.length) { cardHidden[keys[0]] = on; for (const k of on) setLayer(k, false); }
    else for (const k of cardHidden[keys[0]] || [keys[0]]) setLayer(k, true);
    saveLayers(); build(); api.drawView();
  }
  function setLayer(k, on) {
    layers[k].on = on;
    if (DATA[k] && !on) free(k); // a switched-off data layer lets go of its data, as with its own eye
  }

  // what a closed card says about itself
  function whereSummary(doc) {
    const [lat, lon] = Geo.centre(doc);
    if (isCamp()) return `${lat.toFixed(3)}, ${lon.toFixed(3)} · ${Math.round(Geo.groundSize(doc)[0] / 1000)} km across`;
    return `${lat.toFixed(3)}, ${lon.toFixed(3)} · ${Math.round(Geo.metresPerHex(doc))} m/hex`;
  }
  function elevSummary(doc) {
    const hd = doc.heights;
    if (!hd) return 'not read yet';
    if (I().stale(doc, hd) || I().grown(doc, hd)) return extending ? 'extending…' : 'read again';
    const n = levelPlan(doc).changes.length;
    return n ? `${n} to change` : 'levels match';
  }
  function coverSummary(doc) {
    const lc = doc.landCover;
    if (!lc) return 'not read yet';
    if (I().stale(doc, lc) || I().grown(doc, lc)) return extending ? 'extending…' : 'read again';
    const n = I().terrainPlan(doc, lc, layers.byHex.only, terrainOpt()).changes.length;
    return n ? `${n} to change` : 'terrain matches';
  }
  function riverSummary(doc) {
    const lr = doc.lines;
    if (!lr) return 'not read yet';
    if (I().stale(doc, lr) || I().grown(doc, lr)) return extending ? 'extending…' : 'read again';
    if (!lr.lines.length) return 'no rivers read';
    const p = riverPlan(doc);
    return p.same ? 'rivers match' : p.rivers.length ? `${p.rivers.length} to draw` : p.replaced ? `${p.replaced} to remove` : 'nothing to draw';
  }
  const refSummary = () => [layers.base.on && 'base map', layers.places.on && 'settlements'].filter(Boolean).join(', ') || 'off';

  // Location: where the map lies on the ground
  // the world map: move the map's frame over the world; zooming sets the metres per hex
  function pickArea() {
    const doc = api.doc();
    MM.GeoPicker.open(doc, (lat, lon, mph) => {
      const first = !located(), terrain = isCamp() && located() ? C().terrainM(doc) : null;
      api.snapshot();
      doc.geo = Geo.locate(doc, lat, lon, mph);
      if (terrain) C().setTerrain(doc, terrain); // the picker sets the width; the terrain detail stays
      groundMoved(doc);
      mphNew = mph;
      if (first) { layers.base.on = true; saveLayers(); }
      geoChanged();
    });
  }
  function whereRows(box) {
    const { el, row } = api, doc = api.doc();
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
      click: pickArea,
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

    // scale: a campaign map's width in km and its terrain detail; a battle map's metres per hex
    if (isCamp() && g) { campScaleRows(box); return; }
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
  }

  // a campaign map's scale: how much ground the sheet covers, and the terrain detail (the hidden hexes)
  function campScaleRows(box) {
    const { el, row } = api, doc = api.doc();
    const km = el('input', { type: 'number', min: 5, max: 2000, step: 5, value: Math.round(Geo.groundSize(doc)[0] / 1000) }, {
      change: (e) => {
        const v = +e.target.value;
        if (!(v > 0)) { build(); return; }
        const terrain = C().terrainM(doc);
        api.snapshot();
        doc.geo = Geo.recentre(doc);
        doc.geo.mpu = (v * 1000) / doc.width;
        C().setTerrain(doc, terrain);
        groundMoved(doc);
        geoChanged();
      },
    });
    box.append(row('Ground across (km)', km));
    box.lastChild.title = 'How much ground the sheet covers from left to right. Changing it keeps the centre; the network is generated again on the new ground.';
    const t = el('input', { type: 'number', min: 100, max: 5000, step: 100, value: Math.round(C().terrainM(doc)) }, {
      change: (e) => {
        const v = +e.target.value;
        if (!(v >= 50)) { build(); return; }
        api.snapshot();
        C().setTerrain(doc, v);
        api.dropSnapshotIfUnchanged();
        api.changed();
        build();
      },
    });
    box.append(row('Terrain detail (m)', t));
    box.lastChild.title = 'The size of the hidden hexes that woods, water, marsh and hills are read into. Smaller is finer and slower. Land cover and heights are read again after a change.';
    box.append(el('p', { className: 'help', textContent: 'Point to Point (Campaign) maps use a hidden hex grid for terrain. This setting controls the width of each hex in metres.' }));
  }

  // Reference: layers only to look at, not turned into the map
  function refRows(box) {
    const { el, row } = api;
    layerRows(box, 'base', 'Base map');
    const bm = el('select', {}, { change: (e) => { layers.base.style = e.target.value; saveLayers(); build(); api.drawView(); } });
    for (const [k, b] of Object.entries(MM.Sources.baseMaps)) bm.append(el('option', { value: k, textContent: b.label, selected: k === layers.base.style }));
    box.append(row('Style', bm));
    dataLayerRows(box, 'places');
    box.append(el('p', { className: 'help', textContent: 'Drawn over the map to check it. Only shown while editing, never exported.' }));
  }

  /* A fetched data layer's rows: its eye and opacity, its own controls, its status, Try again after an error, its
     legend. A layer with a middle layer (D.after) gets them as step 1 of its card, with steps 2 and 3 after it. */
  function dataLayerRows(cardBody, name) {
    const { el } = api, D = DATA[name], st = state[name];
    const box = D.after ? step(cardBody, 1, 'Look at the raw data') : cardBody;
    layerRows(box, name, D.label, () => { if (!layers[name].on) free(name); });
    if (D.controls) D.controls(box);
    if (layers[name].on) {
      const statusEl = el('p', { className: 'help' + (st.err ? ' warn' : '') });
      st.statusEls.push(statusEl); // the card can show in the World tab and in a tool's options at once
      box.append(statusEl);
      updateStatus(name);
      if (st.err) {
        const br = el('div', { className: 'btnrow' });
        br.append(el('button', { type: 'button', textContent: 'Try again' }, { click: () => { st.key = null; ensure(name); build(); } }));
        box.append(br);
      }
      if (st.grid && D.legend && st.key === layerKey(name)) box.append(D.legend(st.grid));
    }
    if (D.after) D.after(cardBody);
  }

  // one line for a layer: its eye, its name and, while it shows, its opacity; toggled() after the eye changes it
  function layerRows(box, key, label, toggled) {
    const { el } = api, L = layers[key], r = el('div', { className: 'row layer' });
    r.append(eye(L.on, () => { L.on = !L.on; saveLayers(); if (toggled) toggled(); build(); api.drawView(); }, label.toLowerCase()), el('span', { textContent: label }));
    if (L.on) {
      const op = el('input', { type: 'range', min: 0.05, max: 1, step: 0.01, value: L.opacity, title: `Opacity ${Math.round(L.opacity * 100)}%` }, {
        input: (e) => { L.opacity = +e.target.value; e.target.title = `Opacity ${Math.round(L.opacity * 100)}%`; api.drawView(); },
        change: saveLayers,
      });
      op.setAttribute('aria-label', label + ' opacity');
      r.append(op);
    }
    box.append(r);
  }

  // centre the map on (lat, lon); a map placed for the first time gets the base map switched on to check it
  function place(lat, lon) {
    const doc = api.doc(), first = !located();
    api.snapshot();
    doc.geo = first ? Geo.locate(doc, lat, lon, mphNew) : Object.assign(Geo.recentre(doc), { lat, lon });
    groundMoved(doc);
    if (first) { layers.base.on = true; saveLayers(); }
    geoChanged();
  }
  function geoChanged() {
    api.dropSnapshotIfUnchanged();
    api.saveSoon();
    build();
    api.drawView();
  }

  /* ---------- data layers: fetched while the layer is on, again whenever the location or the map area changes ---------- */
  const DATA = {
    elev: {
      label: 'Elevation', what: 'elevation',
      fetch: (doc, o) => MM.Sources.elevation(doc, o),
      image: (g) => shade(g),
      status: (g) => `${Math.round(g.min)}–${Math.round(g.max)} m on the map. Zoom ${g.z}, ${g.tiles} tiles, a sample every ${g.mPerSample.toFixed(1)} m. Point at the map to read the height.`,
      hover: (g, x, y) => { const h = Geo.heightAt(g, x, y); return h === h ? `${h.toFixed(h < 100 ? 1 : 0)} m` : ''; },
      after: (box) => heightRows(box),
      credit: 'Elevation: AWS Terrain Tiles (Mapzen Terrarium: SRTM, GMTED2010, ETOPO1, EU-DEM and others).',
    },
    cover: {
      label: 'Land cover', what: 'land cover', crisp: true,
      fetch: (doc, o) => MM.Coverage.landCover(doc, o),
      image: (g) => coverImage(g),
      status: (g) => `ESA WorldCover 2021, ${g.level ? `overview level ${g.level}, ` : ''}${g.mPerPx.toFixed(0)} m pixels, ${g.tiles} tile${g.tiles === 1 ? '' : 's'}. Point at the map to read the class.`,
      hover: (g, x, y) => { const c = MM.Coverage.CLASSES[MM.Coverage.classAt(g, x, y)]; return c ? c[0] : ''; },
      legend: (g) => coverLegend(g),
      after: (box) => byHexRows(box),
      credit: 'Land cover: © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium (CC-BY 4.0), via Microsoft Planetary Computer.',
    },
    osm: {
      label: 'Rivers & roads', what: 'rivers and roads',
      extra: () => JSON.stringify(layers.osm.kinds || autoKinds()),
      fetch: (doc, o) => MM.Osm.riversRoads(doc, Object.assign(o, { kinds: layers.osm.kinds || autoKinds() })),
      controls: (box) => osmControls(box),
      draw: (ctx, g, v) => drawOsm(ctx, g, v),
      status: (g) => {
        const minor = g.plan.kinds.includes('unclassified') ? ' Minor roads include village streets.' : '';
        return `${g.ways.length} lines from OpenFreeMap (OpenStreetMap data of ${g.version}, zoom ${g.zoom}, ${g.tiles} tiles).${minor} Point at a line for its name.`;
      },
      hover: (g, x, y, v) => osmHover(g, x, y, v),
      legend: (g) => osmLegend(g),
      after: (box) => riverRows(box),
      credit: 'Rivers and roads: OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors (ODbL).',
    },
    places: {
      label: 'Settlements', what: 'settlements',
      fetch: (doc, o) => MM.Places.settlements(doc, o),
      draw: (ctx, g, v) => drawPlaces(ctx, g, v),
      status: (g) => `${g.places.length} places from GeoNames (${g.tiles} tile${g.tiles === 1 ? '' : 's'}, built ${g.built}). Point at a dot for its details.`,
      hover: (g, x, y, v) => placeHover(g, x, y, v),
      legend: (g) => placesLegend(g),
      credit: 'Settlements: GeoNames (geonames.org, CC-BY 4.0), from the local copy tools/geonames.js builds.',
      release: () => MM.Places.unload(),
    },
  };
  const state = Object.fromEntries(Object.keys(DATA).map((k) => [k, { key: null, grid: null, img: null, loading: null, err: '', statusEls: [] }]));
  const dataKey = (doc) => JSON.stringify([doc.geo, doc.width, doc.height, doc.hexSize]);
  // what a layer's data depends on: the map's ground and size, plus the layer's own choices (e.g. its kinds)
  const layerKey = (name) => dataKey(api.doc()) + '|' + (DATA[name].extra ? DATA[name].extra() : '');
  const ready = (name) => layers[name].on && state[name].grid && state[name].key === layerKey(name);
  function ensure(name) {
    const doc = api.doc(), st = state[name], D = DATA[name];
    if (!layers[name].on || !located()) return;
    const key = layerKey(name);
    if (st.key === key) return;
    stop(name);
    const ac = new AbortController(), job = { done: 0, total: 0, ac };
    Object.assign(st, { key, grid: null, img: null, err: '', loading: job });
    D.fetch(doc, { signal: ac.signal, onProgress: (d, t) => { job.done = d; job.total = t; updateStatus(name); } })
      .then((grid) => { if (st.loading === job) { st.grid = grid; st.img = D.image ? D.image(grid) : null; dataRev++; } })
      .catch((e) => { if (st.loading === job) { console.error(e); st.err = `Could not fetch ${D.what}: ${e.message}`; } })
      .finally(() => { if (st.loading === job) { st.loading = null; build(); api.drawView(); } });
  }
  // a switched-off layer lets go of its data; switching it back on reads it again, mostly from the browser's HTTP cache
  function free(name) {
    stop(name);
    Object.assign(state[name], { key: null, grid: null, img: null, err: '' });
    if (DATA[name].release) DATA[name].release();
    dataRev++;
  }
  // cancel a fetch in progress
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
      : st.err ? st.err
      : g ? DATA[name].status(g)
      : '';
    for (const e of st.statusEls) e.textContent = text;
  }

  // ESA's class colours; no data is see-through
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
  // the classes on the map, largest share first
  function coverLegend(g) {
    const { el } = api, box = el('div', { className: 'geoLegend' });
    const rows = Object.entries(g.share).sort((a, b) => b[1] - a[1]);
    for (const [code, f] of rows) {
      const c = MM.Coverage.CLASSES[code], pct = f * 100;
      const r = el('div');
      r.append(el('span', { className: 'sw', style: `background:${c ? c[1] : 'transparent'}` }), el('span', { textContent: c ? c[0] : 'No data' }),
        el('span', { className: 'pct', textContent: pct < 0.1 ? '<0.1%' : pct.toFixed(1) + '%' }));
      box.append(r);
    }
    return box;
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

  /* Rivers and roads: the raw OSM ways, coloured and sized by type (MM.Osm.TYPES), a fixed width on screen.
     Intermittent streams are dashed, tunnels faint. */
  // the ways grouped into one Path2D per look (kind, dashed, tunnel, bridge), in drawing order; built once per answer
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
  /* Which kinds to fetch: Auto follows the scale; clicking a kind switches to your own choice. Kinds the
     map is too big for (they would need more tiles than the budget) are greyed out, with the reason as a tooltip. */
  // what Auto fetches: on a campaign map only rivers and canals (the roads come from the network, never from OSM)
  const autoKinds = () => (isCamp() ? ['river', 'canal'] : null);
  function osmControls(box) {
    const { el } = api, L = layers.osm, O = MM.Osm, doc = api.doc();
    const refetch = () => { saveLayers(); ensure('osm'); build(); api.drawView(); };
    const pl = O.plan(doc, L.kinds), on = new Set(L.kinds || autoKinds() || O.autoKinds(Geo.metresPerHex(doc)));
    const head = el('div', { className: 'row' });
    head.append(el('span', { textContent: 'Kinds' }), el('button', { type: 'button', className: 'small', pressed: !L.kinds, textContent: 'Auto (by scale)', title: 'Fetch the kinds that suit this many metres per hex' }, {
      click: () => { if (L.kinds) { L.kinds = null; refetch(); } },
    }));
    box.append(head);
    for (const group of ['water', 'road']) {
      const chips = el('div', { className: 'chips osmKinds' });
      for (const k of O.KINDS.filter((t) => O.TYPES[t].kind === group)) {
        const T = O.TYPES[k], tooBig = T.minZ > pl.zMax;
        const b = el('button', { type: 'button', pressed: on.has(k) && !tooBig, disabled: tooBig,
          title: tooBig ? `This map is too big for ${T.label.toLowerCase()}s: they need zoom ${T.minZ} tiles, and this map allows up to zoom ${pl.zMax}. Cover less ground (fewer metres per hex, or a smaller sheet) to get them.` : (O.HINT[k] || T.label) },
          { click: () => { const cur = new Set(L.kinds || autoKinds() || O.autoKinds(Geo.metresPerHex(doc))); cur.has(k) ? cur.delete(k) : cur.add(k); L.kinds = O.KINDS.filter((t) => cur.has(t)); refetch(); } });
        b.append(el('span', { className: 'sw line', style: `background:${T.color}` }), document.createTextNode(k === 'ditch' ? 'Ditch & drain' : T.label));
        chips.append(b);
      }
      box.append(chips);
    }
    if (pl.unavailable.length) box.append(el('p', { className: 'help warn', textContent: `Left out, as the map is too big for them: ${pl.unavailable.map((k) => O.TYPES[k].label.toLowerCase()).join(', ')}.` }));
  }

  // the way nearest the cursor, within a few pixels
  function osmHover(g, x, y, v) {
    let best = null, bd = 7 / v.z;
    for (const w of g.ways) for (let q = w.pts, i = 2; i < q.length; i += 2) {
      const ax = q[i - 2], ay = q[i - 1], bx = q[i], by = q[i + 1], dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
      if (d < bd) { bd = d; best = w; }
    }
    if (!best) return '';
    // OpenFreeMap keeps road names in their own lines: take the nearest name line of the same kind
    if (!best.name && !best.ref && g.names) {
      let nd = 9 / v.z, hit = null;
      for (const n of g.names) {
        if (n.type !== best.type) continue;
        for (let q = n.pts, i = 2; i < q.length; i += 2) {
          const ax = q[i - 2], ay = q[i - 1], bx = q[i], by = q[i + 1], dx = bx - ax, dy = by - ay;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
          if (d < nd) { nd = d; hit = n; }
        }
      }
      if (hit) best = Object.assign({}, best, { name: hit.name, ref: hit.ref });
    }
    const name = best.name ? best.name + (best.ref ? ` (${best.ref})` : '') : best.ref || 'no name';
    const extra = [best.bridge && 'bridge', best.tunnel && 'tunnel', best.intermittent && 'intermittent'].filter(Boolean);
    return `${name}: ${MM.Osm.TYPES[best.type].label.toLowerCase()}${extra.length ? ', ' + extra.join(', ') : ''}`;
  }
  function osmLegend(g) {
    const { el } = api, box = el('div', { className: 'geoLegend' }), T = MM.Osm.TYPES;
    for (const k in T) {
      const st = g.stats[k];
      if (!st) continue;
      const r = el('div');
      r.append(el('span', { className: 'sw line', style: `background:${T[k].color}` }), el('span', { textContent: T[k].label }),
        el('span', { className: 'pct', textContent: `${st.km < 10 ? st.km.toFixed(1) : Math.round(st.km)} km` }));
      box.append(r);
    }
    if (!box.childNodes.length) box.append(el('p', { className: 'help', textContent: 'No rivers or roads of these kinds on the map.' }));
    return box;
  }

  /* Settlements: a dot per place, sized by population, coloured by kind (see MM.Places.GROUPS); a section of a place is
     a hollow dot. Names are drawn biggest place first and skipped where they would overlap a name already drawn. */
  const dotR = (p) => (p.group === 'section' ? 2.2 : 2.6 + Math.min(4.5, Math.log10(1 + p.pop) * 0.9));
  function drawPlaces(ctx, g, v) {
    const px = 1 / v.z, G = MM.Places.GROUPS;
    for (let i = g.places.length - 1; i >= 0; i--) { // small ones first, so big dots sit on top
      const p = g.places[i], r = dotR(p) * px;
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.lineWidth = 1.4 * px;
      if (p.group === 'section') { ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fill(); ctx.strokeStyle = G.section.color; ctx.stroke(); }
      else { ctx.fillStyle = G[p.group].color; ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.stroke(); }
    }
    ctx.font = `600 ${11.5 * px}px system-ui`; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.lineJoin = 'round';
    const boxes = [];
    for (const p of g.places.slice(0, 600)) {
      const r = dotR(p) * px, w = ctx.measureText(p.name).width, bx = p.x + r + 3 * px, b = [bx, p.y - 7 * px, bx + w, p.y + 7 * px];
      if (boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
      boxes.push(b);
      ctx.lineWidth = 3 * px; ctx.strokeStyle = 'rgba(255,255,255,.88)'; ctx.strokeText(p.name, bx, p.y);
      ctx.fillStyle = p.group === 'gone' ? MM.Places.GROUPS.gone.color : '#1b1915'; ctx.fillText(p.name, bx, p.y);
    }
  }
  // the place nearest the cursor, within a few pixels: name, kind, population, historic names
  function placeHover(g, x, y, v) {
    let best = null, bd = 9 / v.z;
    for (const p of g.places) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p; } }
    if (!best) return '';
    const out = [`${best.name}: ${MM.Places.CODES[best.code] || best.code}${best.pop ? `, pop. ${best.pop.toLocaleString('en')}` : ''}`];
    if (best.hist) {
      const h = best.hist.slice(0, 4).map(([n, lang, period]) => n + (lang || period ? ` (${[lang, period].filter(Boolean).join(', ')})` : ''));
      out.push('Historic: ' + h.join(', ') + (best.hist.length > 4 ? ` +${best.hist.length - 4}` : ''));
    }
    return out;
  }
  function placesLegend(g) {
    const { el } = api, box = el('div', { className: 'geoLegend' }), G = MM.Places.GROUPS;
    for (const k in G) {
      if (!g.counts[k]) continue;
      const r = el('div');
      r.append(el('span', { className: 'sw round' + (k === 'section' ? ' hollow' : ''), style: `background:${k === 'section' ? '#fff' : G[k].color};border-color:${G[k].color}` }),
        el('span', { textContent: G[k].label }), el('span', { className: 'pct', textContent: String(g.counts[k]) }));
      box.append(r);
    }
    const nh = g.places.filter((p) => p.hist).length;
    if (nh) box.append(el('p', { className: 'help', textContent: `${nh} with historic names (shown when you point at them).` }));
    return box;
  }

  /* ---------- land cover by hex: the middle layer, saved with the map (see js/import.js) ---------- */
  const I = () => MM.Import;
  const coverName = (code) => (MM.Coverage.CLASSES[code] || ['No data'])[0];
  const TERRAIN_LABEL = { forest: 'Forest', field: 'Field', water: 'Water', marsh: 'Marsh', clear: 'Clear' };
  const terrainColor = (doc, t) => ({ forest: doc.style.forestColors[0], field: doc.style.fieldColor, water: doc.style.waterColor, marsh: doc.style.marshColor }[t] || '#f1ead6'); // clear: pale paper, so it stands apart from field
  const byHexShown = () => layers.byHex.on && api.doc().landCover && !I().stale(api.doc());

  function byHexRows(card) {
    const { el, row } = api, doc = api.doc(), lc = doc.landCover, L = layers.byHex;
    let box = step(card, 2, 'Land cover by hex');
    const why = lc ? I().stale(doc) : '';
    box.append(el('p', { className: 'help', textContent: lc
      ? `Saved with the map: ${Object.keys(lc.hexes).length} hexes, read ${lc.read} from ${lc.source}.`
      : 'Each hex\'s main land cover, read from step 1 and saved with the map. Terrain and later steps are made from it.' }));
    if (why) box.append(el('p', { className: 'help warn', textContent: 'It no longer fits the map: ' + why + ' Read it again.' }));
    readRows(box, 'cover', 'Find each hex\'s main land cover and save it with the map (one undo step)');
    if (!lc || why) return;

    layerRows(box, 'byHex', 'By hex');
    const view = el('select', {}, { change: (e) => { L.view = e.target.value; saveLayers(); build(); api.drawView(); } });
    for (const [k, t] of [['cover', 'Land cover'], ['terrain', 'Terrain it would give']]) view.append(el('option', { value: k, textContent: t, selected: L.view === k }));
    box.append(row('Show as', view));
    if (L.view === 'terrain') box.append(terrainLegend(doc));
    else box.append(byHexLegend(lc));

    // the terrain rule
    box = step(card, 3, 'Make terrain from it');
    box.append(el('p', { className: 'help', textContent: isCamp() ? 'Woodland → forest, water → water, wetland → marsh, everything else (cropland too) → clear. Heights stay as they are.' : 'Woodland → forest, cropland → field, water → water, wetland → marsh, everything else → clear. Heights stay as they are.' }));
    const only = el('select', {}, { change: (e) => { L.only = e.target.value; saveLayers(); build(); api.drawView(); } });
    for (const [k, t] of [['all', 'All hexes'], ['empty', 'Only hexes with no terrain']]) only.append(el('option', { value: k, textContent: t, selected: L.only === k }));
    box.append(row('Apply to', only));
    const n = I().terrainPlan(doc, lc, L.only, terrainOpt()).changes.length, ab = el('div', { className: 'btnrow' });
    ab.append(el('button', { type: 'button', className: 'primary', disabled: !n, textContent: n ? `Apply terrain (${n} hex${n === 1 ? '' : 'es'})` : 'Terrain already matches',
      title: 'Paint the terrain onto the map: one undo step' }, { click: applyTerrain }));
    box.append(ab);
  }

  /* Reading a raw layer into hexes (the saved middle layers): which raw layer, where it is saved, and the
     by-hex layer that shows it */
  const MID = {
    cover: { prop: 'landCover', layer: 'byHex', label: 'Land cover', what: 'land cover', read: (d, g) => I().readCover(d, g), record: (d, r) => I().coverRecord(d, r) },
    elev: { prop: 'heights', layer: 'elevHex', label: 'Elevation', what: 'heights', read: (d, g) => I().readHeights(d, g),
      record: (d, r, old) => Object.assign(I().heightsRecord(d, r), { step: old ? old.step : null }) }, // keeps a chosen step
    osm: { prop: 'lines', layer: 'rivers', label: 'Rivers & roads', what: 'rivers', readLabel: 'Read into lines', read: (d, g) => IL().readLines(d, g), record: (d, r, old) => IL().linesRecord(d, r, old ? old.freedom : null) }, // keeps a chosen freedom
  };
  const midState = { cover: { reading: null, err: '' }, elev: { reading: null, err: '' }, osm: { reading: null, err: '' } };
  // the error line, the Read button and the hint under it
  function readRows(box, name, title) {
    const { el } = api, M = MID[name], ms = midState[name], rec = api.doc()[M.prop], why = rec ? I().stale(api.doc(), rec) : '';
    const grown = !!rec && !why && I().grown(api.doc(), rec);
    if (grown) box.append(el('p', { className: 'help warn', textContent: extending ? `The map grew: reading ${M.what} for the new ground…` : `The map grew since it was read: the new ground has no ${M.what} yet. Read it again.` }));
    if (ms.err) box.append(el('p', { className: 'help warn', textContent: `Could not read ${M.what} into hexes: ${ms.err}` }));
    const br = el('div', { className: 'btnrow' }), can = ready(name);
    br.append(el('button', { type: 'button', className: rec && !why && !grown ? '' : 'primary', disabled: !can || !!ms.reading, textContent: ms.reading ? 'Reading…' : rec ? 'Read again' : M.readLabel || 'Read into hexes',
      title: can ? title : `Show ${M.label} in step 1 first: hexes are read from its data` }, { click: () => readMid(name) }));
    box.append(br);
    if (!can && !ms.reading) box.append(el('p', { className: 'help', textContent: rec ? `To read it again, show ${M.label} in step 1.` : `Show ${M.label} in step 1 first.` }));
  }
  async function readMid(name) {
    const doc = api.doc(), M = MID[name], ms = midState[name];
    if (ms.reading || !ready(name)) return;
    const job = (ms.reading = {});
    ms.err = '';
    build();
    try {
      const res = await M.read(doc, state[name].grid);
      if (ms.reading !== job || api.doc() !== doc) return; // the map was replaced meanwhile
      api.snapshot();
      doc[M.prop] = M.record(doc, res, doc[M.prop]);
      api.dropSnapshotIfUnchanged();
      api.saveSoon();
      if (!layers[M.layer].on) { layers[M.layer].on = true; saveLayers(); }
    } catch (e) {
      console.error(e);
      ms.err = e.message;
    } finally {
      if (ms.reading === job) ms.reading = null;
      build(); api.drawView();
    }
  }

  // a campaign map leaves cropland clear: field hatching would cover most of the sheet
  const terrainOpt = () => ({ fields: !isCamp() });
  function applyTerrain() {
    const doc = api.doc(), lc = doc.landCover;
    if (!lc || I().stale(doc)) return;
    const { changes } = I().terrainPlan(doc, lc, layers.byHex.only, terrainOpt());
    if (!changes.length) return;
    api.snapshot();
    I().applyTerrain(doc, changes);
    api.dropSnapshotIfUnchanged();
    api.changed();
    build();
  }

  function byHexLegend(lc) {
    const { el } = api, box = el('div', { className: 'geoLegend' });
    for (const [code, n] of Object.entries(I().countMains(lc)).sort((a, b) => b[1] - a[1])) {
      const r = el('div');
      r.append(el('span', { className: 'sw', style: `background:${(MM.Coverage.CLASSES[code] || [0, 'transparent'])[1]}` }), el('span', { textContent: coverName(code) }),
        el('span', { className: 'pct', textContent: `${n} hex${n === 1 ? '' : 'es'}` }));
      box.append(r);
    }
    return box;
  }
  function terrainLegend(doc) {
    const { el } = api, box = el('div', { className: 'geoLegend' }), p = I().terrainPlan(doc, doc.landCover, layers.byHex.only, terrainOpt());
    for (const [t, n] of Object.entries(p.counts).sort((a, b) => b[1] - a[1])) {
      const r = el('div');
      r.append(el('span', { className: 'sw', style: `background:${terrainColor(doc, t)}` }), el('span', { textContent: TERRAIN_LABEL[t] }),
        el('span', { className: 'pct', textContent: `${n} hex${n === 1 ? '' : 'es'}` }));
      box.append(r);
    }
    box.append(el('p', { className: 'help', textContent: p.changes.length ? `Outlined: the ${p.changes.length} hex${p.changes.length === 1 ? '' : 'es'} it would change.` : 'It would change nothing.' }));
    return box;
  }

  /* The hexes filled by main land cover (ESA colours) or by the terrain the rule would give (map colours, with the
     hexes it would change outlined). One path per colour, rebuilt only when the hexes, the grid or the view kind change. */
  const hexMemo = {};
  /* One by-hex overlay: colorOf(key) for each hex (null: skip), and the set of hexes to outline. Built once per
     name until the hexes, the grid, a setting or the map change (dataRev). */
  function hexOverlay(doc, name, rec, settings, build1) {
    const key = [dataRev, settings, doc.hexSize, doc.orient, JSON.stringify(doc.gridOffset), doc.gridAnchor].join('|'), m = hexMemo[name];
    if (m && m.rec === rec && m.key === key) return m;
    const { colorOf, moved } = build1(), fills = new Map(), changed = new Path2D();
    const add = (p, cs) => { p.moveTo(cs[0][0], cs[0][1]); for (let i = 1; i < 6; i++) p.lineTo(cs[i][0], cs[i][1]); p.closePath(); };
    for (const k in rec.hexes) {
      const color = colorOf(k);
      if (!color) continue;
      const [q, r] = MM.Hex.parse(k), cs = MM.Hex.corners(...MM.Hex.center(q, r, doc), doc.hexSize, doc.orient);
      if (!fills.has(color)) fills.set(color, new Path2D());
      add(fills.get(color), cs);
      if (moved && moved.has(k)) add(changed, cs);
    }
    return (hexMemo[name] = { rec, key, fills, changed: moved && moved.size ? changed : null });
  }
  function byHexGroups(doc) {
    const L = layers.byHex, lc = doc.landCover;
    return hexOverlay(doc, 'cover', lc, [L.view, L.only].join(','), () => {
      if (L.view !== 'terrain') return { colorOf: (k) => (MM.Coverage.CLASSES[lc.hexes[k][0]] || [0, null])[1] };
      const plan = I().terrainPlan(doc, lc, L.only, terrainOpt());
      return { colorOf: (k) => (k in plan.result ? terrainColor(doc, plan.result[k] || 'clear') : null), moved: new Set(plan.changes.map((c) => c[0])) };
    });
  }
  function drawByHex(ctx, doc, v) { drawOverlay(ctx, byHexGroups(doc), v); }
  function drawOverlay(ctx, G, v) {
    for (const [color, p] of G.fills) { ctx.fillStyle = color; ctx.fill(p); }
    if (G.changed) {
      const a = ctx.globalAlpha;
      ctx.globalAlpha = 1; ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 4 / v.z; ctx.stroke(G.changed);
      ctx.strokeStyle = '#1b1915'; ctx.lineWidth = 2 / v.z; ctx.stroke(G.changed);
      ctx.globalAlpha = a;
    }
  }
  // the hex under the cursor: its main type and shares, and in the terrain view what it would become
  function byHexHover(doc, x, y) {
    const k = MM.Hex.key(...MM.Hex.fromPixel(x, y, doc)), rec = doc.landCover.hexes[k];
    if (!rec) return '';
    const shares = [];
    for (let i = 1; i < rec.length && shares.length < 4; i += 2) shares.push(`${coverName(rec[i]).toLowerCase()} ${rec[i + 1]}%`);
    const lines = [`Hex ${k}: ${coverName(rec[0])} (${shares.join(', ')})`];
    if (layers.byHex.view === 'terrain') {
      const t = I().terrainOf(rec[0]) || 'clear', cur = (doc.hexes[k] && doc.hexes[k].t) || 'clear';
      lines.push(layers.byHex.only === 'empty' && cur !== 'clear' ? `Keeps its ${cur} (only hexes with no terrain)` : t === cur ? `Terrain: ${t}, as now` : `Terrain: ${t} (now ${cur})`);
    }
    return lines;
  }

  /* ---------- heights by hex: the elevation middle layer, saved with the map (see js/import.js) ---------- */
  const elevHexShown = () => layers.elevHex.on && api.doc().heights && !I().stale(api.doc(), api.doc().heights);
  // what the level rule would do; kept until the map, the heights or a setting change (the hover asks on every move)
  let levelMemo = null;
  // the automatic step keeps a battle map within levels 0–3, a campaign map (more ground) within 0–4
  const autoTop = () => (isCamp() ? 4 : I().AUTO_TOP);
  function levelPlan(doc) {
    const key = [dataRev, layers.elevHex.only, doc.heights.step, doc.style.levels.length, autoTop()].join('|');
    if (!levelMemo || levelMemo.hd !== doc.heights || levelMemo.key !== key)
      levelMemo = { hd: doc.heights, key, plan: I().levelsPlan(doc, doc.heights, { maxLevel: doc.style.levels.length - 1, only: layers.elevHex.only, autoTop: autoTop() }) };
    return levelMemo.plan;
  }
  const hexes = (n) => `${n} hex${n === 1 ? '' : 'es'}`;

  function heightRows(card) {
    const { el, row } = api, doc = api.doc(), hd = doc.heights, L = layers.elevHex;
    let box = step(card, 2, 'Heights by hex');
    const why = hd ? I().stale(doc, hd) : '', [lo, hi] = hd ? I().medianRange(hd) : [0, 0];
    box.append(el('p', { className: 'help', textContent: hd
      ? `Saved with the map: ${Object.keys(hd.hexes).length} hexes, read ${hd.read}. Hex heights ${Math.round(lo)}–${Math.round(hi)} m.`
      : 'Each hex\'s height (the middle of its samples) and how steep it is inside, read from step 1 and saved with the map. Levels are made from it.' }));
    if (why) box.append(el('p', { className: 'help warn', textContent: 'It no longer fits the map: ' + why + ' Read it again.' }));
    readRows(box, 'elev', 'Find each hex\'s height and save it with the map (one undo step)');
    if (!hd || why) return;

    layerRows(box, 'elevHex', 'By hex');
    box = step(card, 3, 'Make levels from it');
    box.append(el('p', { className: 'help', textContent: 'Level 0 starts at this map\'s lowest ground, and each level adds the same height. Terrain stays as it is.' }));
    /* Metres per level: a slider from the smallest step that keeps the map within the style's levels up to a few
       times the automatic one (half metres on flat maps). Dragging previews live; the whole drag is one undo step. */
    const top = doc.style.levels.length - 1, auto = I().autoStep(hd, autoTop()), fine = auto < 5 ? 0.5 : 1;
    const fits = (s) => I().topLevel(hd, s) <= top;
    let min = fine;
    while (!fits(min)) min += fine;
    const max = Math.max(auto * 4, Math.ceil(hi - lo) + 1, min + fine);
    const out = el('span', { className: 'val', textContent: '' }), autoBtn = el('button', { type: 'button', className: 'small', pressed: !hd.step, textContent: `Auto (${fmtM(auto)} m)`,
      title: `The smallest round step that keeps the map within levels 0–${autoTop()}: ${auto} m here` });
    const show = () => { out.textContent = `${fmtM(hd.step || auto)} m`; autoBtn.classList.toggle('active', !hd.step); autoBtn.setAttribute('aria-pressed', String(!hd.step)); };
    let dragging = false;
    const slider = el('input', { type: 'range', min, max, step: fine, value: Math.min(max, Math.max(min, hd.step || auto)) }, {
      input: (e) => {
        if (!dragging) { api.snapshot(); dragging = true; }
        hd.step = +e.target.value;
        dataRev++; show(); refresh(); api.drawView();
      },
      change: () => { dragging = false; api.dropSnapshotIfUnchanged(); api.saveSoon(); build(); },
    });
    autoBtn.addEventListener('click', () => { if (!hd.step) return; api.snapshot(); hd.step = null; api.dropSnapshotIfUnchanged(); api.saveSoon(); dataRev++; build(); api.drawView(); });
    box.append(row('Metres per level', [slider, out]));
    box.lastChild.title = 'How much higher each level is';
    const ar = el('div', { className: 'btnrow' });
    ar.append(autoBtn);
    box.append(ar);
    show();
    let legend = levelLegend(doc);
    box.append(legend);
    // while dragging, only the legend and the Apply button follow (rebuilding the panel would drop the drag)
    const refresh = () => { const nl = levelLegend(doc); legend.replaceWith(nl); legend = nl; applyLabel(); };
    const only = el('select', {}, { change: (e) => { L.only = e.target.value; saveLayers(); build(); api.drawView(); } });
    for (const [k, t] of [['all', 'All hexes'], ['empty', 'Only hexes with no elevation']]) only.append(el('option', { value: k, textContent: t, selected: L.only === k }));
    box.append(row('Apply to', only));
    box.lastChild.title = 'Level 0 counts as no elevation';
    const ab = el('div', { className: 'btnrow' }), apply = el('button', { type: 'button', className: 'primary', title: 'Set the hexes\' elevation: one undo step' }, { click: applyLevels });
    const applyLabel = () => { const n = levelPlan(doc).changes.length; apply.disabled = !n; apply.textContent = n ? `Apply levels (${hexes(n)})` : 'Levels already match'; };
    applyLabel();
    ab.append(apply);
    box.append(ab);
  }
  const fmtM = (v) => String(+v.toFixed(1));
  // each level's height range on this map and how many hexes it would get
  function levelLegend(doc) {
    const { el } = api, box = el('div', { className: 'geoLegend' }), p = levelPlan(doc), top = doc.style.levels.length - 1;
    for (let i = 0; i <= p.top; i++) {
      const a = p.base + i * p.step, r = el('div');
      r.append(el('span', { className: 'sw', style: `background:${doc.style.levels[i]}` }),
        el('span', { textContent: `Level ${i}: ${i === top ? `from ${fmtM(a)} m` : `${fmtM(a)}–${fmtM(a + p.step)} m`}` }), el('span', { className: 'pct', textContent: hexes(p.counts[i]) }));
      box.append(r);
    }
    box.append(el('p', { className: 'help', textContent: p.changes.length ? `Outlined on the map: the ${hexes(p.changes.length)} it would change.` : 'It would change nothing.' }));
    return box;
  }
  function applyLevels() {
    const doc = api.doc();
    if (!doc.heights || I().stale(doc, doc.heights)) return;
    const { changes } = levelPlan(doc);
    if (!changes.length) return;
    api.snapshot();
    I().applyLevels(doc, changes);
    api.dropSnapshotIfUnchanged();
    api.changed();
    build();
  }
  // the hexes in the level colours they would get, with the ones that would change outlined
  function drawElevHex(ctx, doc, v) {
    const L = layers.elevHex, hd = doc.heights;
    drawOverlay(ctx, hexOverlay(doc, 'elev', hd, [L.only, hd.step, doc.style.levels.join()].join(','), () => {
      const p = levelPlan(doc);
      return { colorOf: (k) => (k in p.result ? doc.style.levels[p.result[k]] : null), moved: new Set(p.changes.map((c) => c[0])) };
    }), v);
    // the level colours are close to one another, so each hex also shows its number
    const p = levelPlan(doc), a = ctx.globalAlpha;
    ctx.globalAlpha = 1; ctx.font = `600 ${doc.hexSize * 0.42}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3 / v.z; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.fillStyle = '#1b1915'; ctx.lineJoin = 'round';
    for (const k in p.result) {
      const [x, y] = MM.Hex.center(...MM.Hex.parse(k), doc);
      ctx.strokeText(p.result[k], x, y); ctx.fillText(p.result[k], x, y);
    }
    ctx.globalAlpha = a;
  }
  function elevHexHover(doc, x, y) {
    const k = MM.Hex.key(...MM.Hex.fromPixel(x, y, doc)), rec = doc.heights.hexes[k];
    if (!rec) return '';
    const p = levelPlan(doc), cur = (doc.hexes[k] && doc.hexes[k].e) | 0, e = p.result[k];
    return [`Hex ${k}: ${Math.round(rec[0])} m (${Math.round(rec[1])}–${Math.round(rec[2])} m inside)`,
      e === undefined ? `Keeps its level ${cur} (only hexes with no elevation)` : e === cur ? `Level ${e}, as now` : `Level ${e} (now ${cur})`];
  }

  /* ---------- rivers: OSM lines saved with the map, then made into rivers (see js/import-lines.js) ---------- */
  const IL = () => MM.ImportLines;
  const riversShown = () => layers.rivers.on && api.doc().lines && !I().stale(api.doc(), api.doc().lines);
  const KIND_LABEL = { river: 'River', canal: 'Canal', stream: 'Stream', ditch: 'Ditch & drain', drain: 'Drain' };
  const KIND_PLURAL = { river: ['river', 'rivers'], canal: ['canal', 'canals'], stream: ['stream', 'streams'], ditch: ['ditch', 'ditches'], drain: ['drain', 'drains'] };
  const kindCount = (k, n) => `${n} ${KIND_PLURAL[k][n === 1 ? 0 : 1]}`;
  const SQ3 = Math.sqrt(3);
  // the widths offered per kind, in hexes: the hand-made maps' brooks and rivers, then the editor's sizes
  const WIDTHS = [[0, 'Leave out'], [0.04, '0.04 hex'], [0.06, '0.06 hex (brook)'], [0.1, '0.1 hex'], [0.15, '0.15 hex (river)'], [0.22, '0.22 hex'], [0.3, '0.3 hex'], [0.55, '0.55 hex'], [1.1, '1.1 hex']];
  // a campaign map's rivers: widths in mm on paper (its hexes are only the terrain detail), turned into hexes to plan
  const CAMP_MM = { river: 1.2, canal: 1, stream: 0, ditch: 0 };
  const WIDTHS_MM = [[0, 'Leave out'], [0.4, '0.4 mm'], [0.6, '0.6 mm'], [0.8, '0.8 mm'], [1, '1 mm'], [1.2, '1.2 mm'], [1.5, '1.5 mm'], [2, '2 mm'], [3, '3 mm']];
  const riverSet = () => (isCamp() ? layers.campRivers : layers.rivers);
  const riverMM = () => Object.assign({}, CAMP_MM, layers.campRivers.mm);
  const riverSizes = () => {
    if (!isCamp()) return Object.assign({}, IL().SIZES, layers.rivers.sizes);
    const mm = riverMM(), out = {}, across = api.doc().hexSize * SQ3;
    for (const k in mm) out[k] = (mm[k] * MM.PXMM) / across;
    return out;
  };
  const riverFreedom = (doc) => (doc.lines && doc.lines.freedom != null ? doc.lines.freedom : IL().FREEDOM);
  // what the rule would do; kept until the map, the lines or a setting change (the hover asks on every move)
  let riverMemo = null;
  function riverPlan(doc) {
    const L = riverSet(), freedom = riverFreedom(doc), key = [dataRev, doc.style.look, L.mode, L.only, freedom, JSON.stringify(riverSizes()), doc.hexSize, doc.orient, JSON.stringify(doc.gridOffset), doc.gridAnchor].join('|');
    if (!riverMemo || riverMemo.rec !== doc.lines || riverMemo.key !== key) {
      const plan = IL().riversPlan(doc, doc.lines, { mode: L.mode, only: L.only, sizes: riverSizes(), freedom });
      // smoothed as the editor draws them, for the preview and the hover
      for (const r of plan.rivers) r.dense = MM.riverPath(doc, r, doc.hexSize * 0.06);
      riverMemo = { rec: doc.lines, key, plan };
    }
    return riverMemo.plan;
  }
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  function riverRows(card) {
    const { el, row } = api, doc = api.doc(), lr = doc.lines, L = riverSet();
    let box = step(card, 2, 'River lines');
    const why = lr ? I().stale(doc, lr) : '';
    if (lr) {
      const c = IL().countKinds(lr), list = IL().WATER.filter((k) => c[k]).map((k) => kindCount(k, c[k])).join(', ');
      box.append(el('p', { className: 'help', textContent: `Saved with the map: ${plural(lr.lines.length, 'line', 'lines')}${list ? ` (${list})` : ''}, read ${lr.read} from OpenStreetMap data of ${lr.osm || 'unknown date'}.` }));
    } else {
      box.append(el('p', { className: 'help', textContent: 'The rivers and streams of step 1, joined into whole lines and saved with the map. Rivers are made from them.' }));
    }
    if (why) box.append(el('p', { className: 'help warn', textContent: 'They no longer fit the map: ' + why + ' Read them again.' }));
    readRows(box, 'osm', 'Join the water lines into whole rivers and save them with the map (one undo step)');
    if (!lr || why) return;
    if (!lr.lines.length) { box.append(el('p', { className: 'help', textContent: 'No rivers or streams were read. Choose some water kinds in step 1, then read again.' })); return; }

    box = step(card, 3, 'Make rivers from them');
    layerRows(box, 'rivers', 'Preview');
    const mode = el('select', {}, { change: (e) => { L.mode = e.target.value; saveLayers(); build(); api.drawView(); } });
    for (const [k, t] of [['edges', 'Along hex edges'], ['real', 'As they are']]) mode.append(el('option', { value: k, textContent: t, selected: L.mode === k }));
    box.append(row('Course', mode));
    box.lastChild.title = 'Along hex edges: each river follows the run of hex edges closest to it, so it is clear which hexes it runs between. As they are: the real course, lightly simplified.';
    /* Freedom: how freely a river along hex edges may leave them. Dragging previews live; the whole drag is one undo
       step, and the value is saved with the lines (like metres per level with the heights). */
    let refresh = () => {};
    if (L.mode === 'edges') {
      const out = el('span', { className: 'val' }), show = () => { out.textContent = `${Math.round(riverFreedom(doc) * 100)}%`; };
      let dragging = false;
      const slider = el('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round(riverFreedom(doc) * 100) }, {
        input: (e) => {
          if (!dragging) { api.snapshot(); dragging = true; }
          lr.freedom = +e.target.value / 100;
          dataRev++; show(); refresh(); api.drawView();
        },
        change: () => { dragging = false; api.dropSnapshotIfUnchanged(); api.saveSoon(); build(); },
      });
      box.append(row('Freedom', [slider, out]));
      box.lastChild.title = '0%: exactly on the hex edges. Higher: the corners are cut and each river may touch its border edges anywhere in their middle half, leaning toward the real river, so a staircase of edges straightens out. It always stays on the same borders.';
      show();
    }
    // a width per kind on this map
    const c = IL().countKinds(lr), sizes = riverSizes();
    for (const k of ['river', 'canal', 'stream', 'ditch']) {
      if (!c[k] && !(k === 'ditch' && c.drain)) continue;
      if (isCamp()) {
        const mm = riverMM(), sel = el('select', {}, { change: (e) => { L.mm[k] = +e.target.value; saveLayers(); build(); api.drawView(); } });
        for (const [v, t] of WIDTHS_MM) sel.append(el('option', { value: v, textContent: t, selected: v === mm[k] }));
        box.append(row(KIND_LABEL[k], sel));
        box.lastChild.title = `How wide to draw each ${KIND_LABEL[k].toLowerCase()} on paper`;
        continue;
      }
      const sel = el('select', {}, { change: (e) => { L.sizes[k] = +e.target.value; saveLayers(); build(); api.drawView(); } });
      for (const [v, t] of WIDTHS) sel.append(el('option', { value: v, textContent: t, selected: v === sizes[k] }));
      box.append(row(KIND_LABEL[k], sel));
      box.lastChild.title = `How wide to draw each ${KIND_LABEL[k].toLowerCase()}, in hexes across`;
    }
    const only = el('select', {}, { change: (e) => { L.only = e.target.value; saveLayers(); build(); api.drawView(); } });
    for (const [k, t] of [['all', 'Replace the map\'s rivers'], ['new', 'Only add rivers not drawn yet']]) only.append(el('option', { value: k, textContent: t, selected: L.only === k }));
    box.append(row('Apply to', only));
    // what it would do, and the Apply button; while the Freedom slider drags only these follow (rebuilding the panel would drop the drag)
    const note = el('p', { className: 'help' }), ab = el('div', { className: 'btnrow' });
    const apply = el('button', { type: 'button', className: 'primary', title: 'Draw the rivers on the map: one undo step' }, { click: applyRiversNow });
    refresh = () => {
      const p = riverPlan(doc), kinds = IL().WATER.filter((k) => p.counts[k]).map((k) => kindCount(k, p.counts[k])).join(', ');
      const notes = [p.same ? `The map already has these rivers (${kinds}).` : p.rivers.length ? `It would draw ${kinds}.` : 'It would draw no rivers.'];
      if (p.replaced) notes.push(`It replaces the ${plural(p.replaced, 'river', 'rivers')} on the map now (outlined in red).`);
      if (p.skipped) notes.push(p.skipped === 1 ? '1 river is already drawn and is left as it is.' : `${p.skipped} rivers are already drawn and are left as they are.`);
      notes.push('Short side branches and canals running beside their river are left out. Bridges appear where roads cross.');
      note.textContent = notes.join(' ');
      apply.disabled = !p.rivers.length && !p.replaced;
      apply.textContent = p.rivers.length ? `Apply rivers (${p.rivers.length})` : p.replaced ? 'Remove rivers' : p.same ? 'Rivers already match' : 'No rivers to add';
    };
    refresh();
    ab.append(apply);
    box.append(note, ab);
  }
  function applyRiversNow() {
    const doc = api.doc();
    if (!doc.lines || I().stale(doc, doc.lines)) return;
    const plan = riverPlan(doc);
    if (!plan.rivers.length && !plan.replaced) return;
    api.snapshot();
    IL().applyRivers(doc, plan, riverSet().only);
    api.dropSnapshotIfUnchanged();
    api.changed();
    build();
  }
  // the rivers it would draw, at their width, over the map; in Replace mode the rivers it would remove outlined in red
  function drawRivers(ctx, doc, v) {
    const p = riverPlan(doc), S = doc.hexSize, a = ctx.globalAlpha;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (p.replaced) {
      ctx.globalAlpha = 1; ctx.strokeStyle = 'rgba(200,40,30,.9)'; ctx.lineWidth = 3.5 / v.z; ctx.setLineDash([7 / v.z, 5 / v.z]);
      for (const r of doc.rivers) { if (r.pts.length < 2) continue; ctx.beginPath(); MM.riverPath(doc, r, S * 0.06).forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.stroke(); }
      ctx.setLineDash([]); ctx.globalAlpha = a;
    }
    for (const r of p.rivers) {
      const path = new Path2D();
      r.dense.forEach((q, i) => (i ? path.lineTo(q[0], q[1]) : path.moveTo(q[0], q[1])));
      ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = Math.max(r.size * SQ3 * S, 2 / v.z) + 3 / v.z; ctx.stroke(path);
      ctx.strokeStyle = '#1f5fd1'; ctx.lineWidth = Math.max(r.size * SQ3 * S, 2 / v.z); ctx.stroke(path);
    }
  }
  // the planned river under the cursor: its name, kind and width
  function riverHover(doc, x, y, v) {
    let best = null, bd = 7 / v.z;
    for (const r of riverPlan(doc).rivers) {
      const d = r.dense, w = (r.size * SQ3 * doc.hexSize) / 2;
      for (let i = 1; i < d.length; i++) {
        const ax = d[i - 1][0], ay = d[i - 1][1], dx = d[i][0] - ax, dy = d[i][1] - ay;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))), dd = Math.hypot(x - ax - t * dx, y - ay - t * dy) - w;
        if (dd < bd) { bd = dd; best = r; }
      }
    }
    if (!best) return '';
    const wide = isCamp() ? `${+((best.size * SQ3 * doc.hexSize) / MM.PXMM).toFixed(1)} mm` : `${best.size} hex`;
    return `${best.name || 'No name'}: ${KIND_LABEL[best.type].toLowerCase()}, ${wide} wide${best.taperStart ? ', rises here' : ''}`;
  }

  /* ---------- check layers on the view ---------- */
  // v: { x, y, z, w, h, dpr } — the view's top-left in map units, its zoom (screen px per map unit) and size in css px
  /* The view is redrawn on every mouse move (for the cursor readouts), so the layers are drawn once into a
     screen-sized canvas and only copied while nothing they show has changed: the view, the layers' settings,
     a fetched grid, a newly loaded base-map tile. */
  let cache = null, dataRev = 0, tileRev = 0;
  function draw(ctx, v) {
    if (!api || !located()) return;
    const doc = api.doc();
    // only the part of the map area on screen
    const x0 = Math.max(0, v.x), y0 = Math.max(0, v.y), x1 = Math.min(doc.width, v.x + v.w / v.z), y1 = Math.min(doc.height, v.y + v.h / v.z);
    if (x1 <= x0 || y1 <= y0) return;
    const W = ctx.canvas.width, H = ctx.canvas.height;
    if (!W || !H) return; // a view not laid out yet (a page opened in the background)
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
        else {
          c.imageSmoothingEnabled = !DATA[name].crisp; c.imageSmoothingQuality = 'low';
          c.drawImage(state[name].img, gr.x0, gr.y0, gr.w * gr.step, gr.h * gr.step);
        }
        c.globalAlpha = 1;
      }
      if (elevHexShown()) { c.globalAlpha = layers.elevHex.opacity; drawElevHex(c, doc, v); c.globalAlpha = 1; }
      if (byHexShown()) { c.globalAlpha = layers.byHex.opacity; drawByHex(c, doc, v); c.globalAlpha = 1; }
      if (riversShown()) { c.globalAlpha = layers.rivers.opacity; drawRivers(c, doc, v); c.globalAlpha = 1; }
      for (const x of extraCards) if (x.draw && (!x.show || x.show(doc))) x.draw(c, doc, v);
      c.restore();
      cache.key = key;
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(cache.canvas, 0, 0);
    ctx.restore();
    // what each layer says under the cursor, one line per layer
    const [mx, my] = v.hover || [-1, -1];
    if (!v.hover || mx < 0 || my < 0 || mx > doc.width || my > doc.height) return;
    const lines = Object.keys(DATA).filter(ready).flatMap((n) => DATA[n].hover(state[n].grid, mx, my, v)).concat(elevHexShown() ? elevHexHover(doc, mx, my) : [], byHexShown() ? byHexHover(doc, mx, my) : [], riversShown() ? riverHover(doc, mx, my, v) : [], ...extraCards.map((x) => (x.hover && (!x.show || x.show(doc)) ? x.hover(doc, mx, my, v) : ''))).filter(Boolean);
    if (!lines.length) return;
    const px = 1 / v.z, lh = 17 * px, bx = mx + 14 * px, by = my + 10 * px;
    ctx.font = `600 ${12 * px}px system-ui`;
    const tw = Math.max(...lines.map((t) => ctx.measureText(t).width));
    ctx.fillStyle = 'rgba(28,22,14,.82)';
    ctx.fillRect(bx - 5 * px, by - 2 * px, tw + 10 * px, lines.length * lh + 2 * px);
    ctx.fillStyle = '#f3ecd8'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
    lines.forEach((t, i) => ctx.fillText(t, bx, by + 1.5 * px + i * lh));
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
      t.img.onload = () => { t.ok = true; tileRev++; redrawSoon(); };
      t.img.onerror = () => { t.failed = true; };
      t.img.src = MM.Sources.baseTile(style, z, x, y);
      tiles.set(k, t);
      // at most ~200 tile images (about 50 MB decoded); the oldest go first, and come back from the HTTP cache
      if (tiles.size > 200) for (const old of tiles.keys()) { const o = tiles.get(old); if (o.img) o.img.src = ''; tiles.delete(old); if (tiles.size <= 160) break; }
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

  // the map changed (painting, Apply): the terrain preview redraws, and the panel's counts follow shortly after
  let touchTimer = null;
  function touched() {
    dataRev++;
    if (!api || !(api.doc().landCover || api.doc().heights || api.doc().lines)) return;
    clearTimeout(touchTimer);
    touchTimer = setTimeout(build, 300);
  }

  /* ---------- Extend map: the real-world data and what was made from it carried onto the new ground ----------
     before(doc), called before the sheet changes: which saved layers the map still follows exactly (made from them and
     not changed by hand since). extend(before, box), called after, with box the old map area in the new map units:
     fetches the data again for the whole map, reads it into the saved layers, and fills in the new ground. A layer
     the map followed is applied again everywhere; one changed by hand is only applied outside box (heights keep their
     old bands there). A campaign map's network is generated again over the new area, with its settings and edits.
     One undo step, after the Extend map one. */
  let extending = null; // { ac, text }
  function before(doc) {
    if (!Geo.valid(doc.geo)) return null;
    const fits = (rec) => rec && !I().stale(doc, rec), b = {};
    if (fits(doc.landCover)) b.cover = { same: !I().terrainPlan(doc, doc.landCover, 'all', terrainOpt()).changes.length };
    if (fits(doc.heights)) {
      const p = I().levelsPlan(doc, doc.heights, { maxLevel: doc.style.levels.length - 1, autoTop: autoTop() });
      b.elev = { same: !p.changes.length, base: p.base, step: p.step };
    }
    if (fits(doc.lines)) b.osm = { same: IL().riversPlan(doc, doc.lines, { mode: riverSet().mode, only: 'all', sizes: riverSizes(), freedom: riverFreedom(doc) }).same };
    if (isCamp() && doc.network && doc.network.nodes.length) b.network = true;
    // a shore edited by hand is kept as it is (reading it again would replace the edits; the Shorelines card says so)
    if (doc.coast && MM.CoastPanel && !MM.Coast.stale(doc) && !doc.coast.edited) b.coast = true;
    return b;
  }
  const tries = async (fn, signal, n = 3) => { for (let i = 1; ; i++) { try { return await fn(); } catch (e) { if (e.name === 'AbortError' || signal.aborted || i >= n) throw e; } } };
  async function extend(b, box) {
    if (extending) extending.ac.abort();
    const doc = api.doc(), S = doc.hexSize * 0.5;
    const grew = box[0] > S || box[1] > S || box[2] < doc.width - S || box[3] < doc.height - S;
    if (!b || !grew || !(b.cover || b.elev || b.osm || b.network || b.coast)) return;
    const ac = new AbortController(), signal = ac.signal, job = (extending = { ac, text: '' });
    const names = [b.cover && 'land cover', b.elev && 'heights', b.osm && 'rivers', b.coast && 'shores', b.network && 'settlements'].filter(Boolean);
    const list = (a) => a.length > 1 ? a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1] : a[0];
    const say = (t) => { job.text = t; if (extending === job) { api.flash(t); build(); } };
    const tiles = {}, progress = (k) => (d, t) => { tiles[k] = [d, t]; let dd = 0, tt = 0; for (const v of Object.values(tiles)) { dd += v[0]; tt += v[1]; } job.text = `Fetching ${list(names)} for the new ground: ${dd} of ${tt} tiles…`; updateExtendStatus(); };
    say(`Fetching ${list(names)} for the new ground…`);
    const camp = isCamp(), keep = [box[0], box[1], box[2], box[3]];
    const outside = (key) => { const [x, y] = MM.Hex.center(...MM.Hex.parse(key), doc); return x < keep[0] || y < keep[1] || x > keep[2] || y > keep[3]; };
    try {
      const [cover, elev, osm, places, coast] = await Promise.all([
        b.cover && tries(() => MM.Coverage.landCover(doc, { signal, onProgress: progress('cover') }), signal),
        b.elev && tries(() => MM.Sources.elevation(doc, Object.assign({ signal, onProgress: progress('elev') }, camp ? { perHex: 12, maxTiles: 120 } : {})), signal),
        b.osm && tries(() => MM.Osm.riversRoads(doc, { signal, kinds: layers.osm.kinds || autoKinds(), onProgress: progress('osm') }), signal),
        b.network && MM.NetworkPanel.places(doc),
        b.coast && tries(() => MM.CoastPanel.extend(doc, { signal, onProgress: progress('coast') }), signal),
      ]);
      if (b.network && !places) throw new Error('the settlements could not be loaded');
      job.text = 'Reading the new ground into the map…'; updateExtendStatus();
      const lc = cover && await I().readCover(doc, cover, { signal });
      const hd = elev && await I().readHeights(doc, elev, { signal });
      const lines = osm && await IL().readLines(doc, osm, { signal });
      if (signal.aborted || api.doc() !== doc) return;
      api.snapshot();
      const made = [];
      if (lc) {
        doc.landCover = I().coverRecord(doc, lc);
        let ch = I().terrainPlan(doc, doc.landCover, 'all', terrainOpt()).changes;
        if (!b.cover.same) ch = ch.filter(([k]) => outside(k));
        I().applyTerrain(doc, ch);
        made.push('land cover');
      }
      if (hd) {
        doc.heights = Object.assign(I().heightsRecord(doc, hd), { step: doc.heights.step });
        const o = { maxLevel: doc.style.levels.length - 1, autoTop: autoTop() };
        let ch = I().levelsPlan(doc, doc.heights, b.elev.same ? o : Object.assign(o, { base: b.elev.base, step: b.elev.step })).changes;
        if (!b.elev.same) ch = ch.filter(([k]) => outside(k));
        I().applyLevels(doc, ch);
        made.push('heights');
      }
      if (lines) {
        doc.lines = IL().linesRecord(doc, lines, doc.lines.freedom);
        const o = { mode: riverSet().mode, sizes: riverSizes(), freedom: riverFreedom(doc) };
        if (b.osm.same) IL().applyRivers(doc, IL().riversPlan(doc, doc.lines, Object.assign(o, { only: 'all' })), 'all');
        else IL().applyRivers(doc, IL().riversPlan(doc, doc.lines, Object.assign(o, { beyond: keep })), 'new');
        made.push('rivers');
      }
      if (coast) { // the whole shore again (it is cut at the map's edge); the hex rule only on the new ground
        MM.CoastPanel.applyExtend(doc, coast, outside);
        made.push('shores');
      }
      if (b.network) {
        job.text = 'Generating the network over the new area…'; updateExtendStatus();
        C().applyNetwork(doc, C().plan(doc, places, doc.network.params, doc.network.edits));
        made.push('the network');
      }
      api.dropSnapshotIfUnchanged();
      api.changed();
      job.text = `Extended ${list(made)} onto the new ground. Undo takes that back, and undo again the extension.`;
    } catch (e) {
      job.text = e.name === 'AbortError' || signal.aborted ? 'Stopped filling in the new ground.' : `Could not fill in the new ground: ${e.message}. The World tab cards can read each source again.`;
      if (!(e.name === 'AbortError' || signal.aborted)) console.error(e);
    } finally {
      if (extending === job) {
        const t = job.text;
        extending = null;
        if (api.doc() === doc) { api.flash(t); build(); api.drawView(); }
      }
    }
  }
  let extendStatusEl = null;
  function updateExtendStatus() { if (extendStatusEl && extending) extendStatusEl.textContent = extending.text; }

  MM.GeoPanel = {
    before, extend,
    init(a) { api = a; }, build, draw, touched, tile, onTile: (f) => tileWatchers.add(f), baseCredit: () => MM.Sources.baseMaps[layers.base.style].credit,
    // for cards in other modules: add one, and the pieces to build it with
    addCard: (x) => extraCards.push(x),
    open: (id) => { setOpen(id); build(); }, // open a card (and close the one open)
    toolCard, // a tool's real-world section: toolCard(box, tool) fills box, false when the tool has none
    kit: () => ({ api, layers, saveLayers, step, layerRows, eye, build, located, isCamp, terrainOpt, riverSizes, riverSet, autoTop, autoKinds }),
  };
})();
