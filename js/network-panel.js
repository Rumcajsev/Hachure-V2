/* The World tab's Network card, on campaign maps only (js/campaign.js): the settings, a preview over the map of what
   Apply would change, the network's numbers, Apply, Reset edits, and Make the whole map (land cover, heights, rivers
   and the network in one go, one undo step). Added to the World tab through MM.GeoPanel.addCard.

   Graph view (the card's Map / Graph switch): the network as a graph over the last painted map, faded and frozen.
   Towns as dots, roads as straight lines coloured by the length band, km on each road. The map is not painted while
   it is on (app.js asks graphOn()), and settings rebuild the network at once without road shapes (network.unshaped);
   switching back, saving or exporting draws the shapes and paints the map once (finish()). */
(function () {
  const MM = window.MM;
  const C = MM.Campaign, I = () => MM.Import, IL = () => MM.ImportLines;
  const kit = () => MM.GeoPanel.kit();

  /* ---------- the settlements the network is chosen from ---------- */
  // loaded for the map's ground plus the margin round it; kept until the ground or the spacing changes
  let places = null; // { key, list, err, loading }
  let rev = 0;      // bumped whenever the preview may have changed
  const placesKey = (doc) => JSON.stringify([doc.geo, doc.width, doc.height, C.margin(doc, doc.network.params)]);
  function ensurePlaces(doc) {
    const key = placesKey(doc);
    if (places && places.key === key) return places.loading || Promise.resolve(places.list);
    const job = { key, list: null, err: '', loading: null };
    places = job;
    job.loading = MM.Places.settlements(doc, { margin: C.margin(doc, doc.network.params) })
      .then((r) => { job.list = r.places; return r.places; })
      .catch((e) => { job.err = e.message; return null; })
      .finally(() => { job.loading = null; if (places === job) { rev++; redraw(); } });
    return job.loading;
  }
  const placesReady = (doc) => places && places.key === placesKey(doc) && places.list;
  function redraw() { const k = kit(); k.build(); k.api.drawView(); }

  /* ---------- what Apply would do ---------- */
  // the network the settings and edits give now (straight roads: quick enough to follow every change)
  let memo = null;
  function planNow(doc) {
    if (!placesReady(doc)) return null;
    const net = doc.network, hand = doc.roads.filter((r) => r.net && r.hand).map((r) => r.id).join(',');
    const key = [places.key, JSON.stringify(net.params), JSON.stringify(net.edits), hand].join('|');
    if (!memo || memo.key !== key || memo.list !== places.list) memo = { key, list: places.list, plan: C.plan(doc, places.list, net.params, net.edits, { shapes: false }) };
    return memo.plan;
  }
  // the points and roads Apply would add and take away, against the map's network
  function diff(doc) {
    const pl = planNow(doc), net = doc.network;
    if (!pl) return null;
    const haveN = new Set(net.nodes.map((n) => n.id)), haveE = new Set(net.edges.map((e) => e.id));
    const wantN = new Set(pl.nodes.map((n) => n.id)), wantE = new Set(pl.edges.map((e) => e.id));
    const settings = net.made !== C.madeKey(net.params, net.edits);
    return {
      pl, settings,
      addN: pl.nodes.filter((n) => !haveN.has(n.id)), goneN: net.nodes.filter((n) => !wantN.has(n.id)),
      addE: pl.edges.filter((e) => !haveE.has(e.id)), goneE: net.edges.filter((e) => !wantE.has(e.id)),
    };
  }
  const changes = (d) => d.addN.length + d.goneN.length + d.addE.length + d.goneE.length;

  function summary(doc) {
    const net = doc.network;
    if (!net.nodes.length) return 'not made yet';
    const d = diff(doc), n = d ? changes(d) : 0;
    return n ? `${n} to change` : d && d.settings ? 'settings changed' : `${net.nodes.filter((p) => C.onSheet(doc, p)).length} points, ${net.edges.length} roads`;
  }

  const fmtKm = (v) => String(+v.toFixed(1));
  /* ---------- the card ---------- */
  const SETTINGS = [
    ['spacing', 'Spacing (km)', 4, 60, 1, 'How long a road should be: the distance between neighbouring towns. Every move is one road.'],
    ['give', 'Give or take (km)', 0, 15, 0.5, 'How far a road may be from the spacing: no two towns are closer than spacing minus this, and roads longer than spacing plus this are built only where a town would otherwise be cut off'],
    ['keys', 'Key towns', 1, 30, 1, 'How many of the largest places on the map become key towns'],
    ['bend', 'Bend (°)', 90, 170, 2, 'A road A–B is dropped when a point C sits so close to it that A–C–B is wider than this angle (lower = sparser web)'],
    ['degree', 'Roads a point', 2.2, 6, 0.1, 'Roads a point on average: the roads with the shortest way round go until the web is this sparse'],
    ['meander', 'Meander', 0, 3, 0.25, 'How far roads swing off the straight line: 0 straight, 1 gentle, 2 strongly winding'],
  ];
  let graph = false;   // graph view on
  let finishing = null; // finish() in progress
  const graphOn = () => graph && C.isCampaign(kit().api.doc());
  // the network rebuilt at once without road shapes (graph view): its roads are straight until finish()
  function applyStraight(doc) {
    if (!placesReady(doc)) return false;
    C.applyNetwork(doc, C.plan(doc, places.list, doc.network.params, doc.network.edits, { shapes: false }));
    for (const r of doc.roads) if (r.net && !r.hand) r.unshaped = true;
    doc.network.unshaped = true;
    rev++;
    return true;
  }
  // in graph view the settings and edits are the network: make it again when they changed (within the caller's undo step)
  function syncGraph(doc) {
    if (graphOn() && doc.network.made !== C.madeKey(doc.network.params, doc.network.edits)) applyStraight(doc);
  }
  async function setGraph(on) {
    const { api } = kit(), doc = api.doc();
    if (on === graph) return;
    graph = on;
    if (api.clearSel) api.clearSel(); // a map pick and a graph pick are different things
    rev++; redraw();
    if (on) {
      await ensurePlaces(doc);
      if (api.doc() !== doc || !graph) return;
      api.snapshot(); syncGraph(doc); api.dropSnapshotIfUnchanged(); api.saveSoon();
      rev++; redraw();
    } else if (doc.network && doc.network.unshaped) await finish(); // shapes the roads, then paints
    else api.changed(); // paint what was paused
  }
  /* The roads left straight in graph view (new ones, and ones whose towns moved) get their lines, and the map is
     painted: on leaving graph view, before saving and exporting, and when a map saved that way is drawn. The network
     is taken as it stands: nothing is generated again. Not an undo step: it only finishes what is there. */
  function finish() {
    const { api } = kit(), doc = api.doc();
    if (!C.isCampaign(doc) || !doc.network.unshaped) return Promise.resolve();
    if (finishing) return finishing;
    if (status) status.textContent = 'Drawing the roads…';
    finishing = new Promise((res) => setTimeout(res, 20)).then(() => {
      if (api.doc() !== doc || !doc.network.unshaped) return;
      C.shapeNetwork(doc);
      api.saveSoon();
    }).finally(() => { finishing = null; rev++; redraw(); api.changed(); });
    return finishing;
  }
  // the graph changed (an edit on the view): draw it again
  const touch = () => { rev++; };
  /* What is under (x, y) in graph view, at zoom z: a town, else a settlement that could be a town (taken off by hand:
     always; the rest when they are drawn), else a road. { type: 'gnode' | 'gplace' | 'gedge', obj } or null. */
  function graphPick(doc, x, y, z) {
    const net = doc.network, tol = 10 / z;
    let best = null, bd = tol;
    for (const n of net.nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d < bd) { bd = d; best = n; } }
    if (best) return { type: 'gnode', obj: best };
    if (placesReady(doc)) {
      const have = new Set(net.nodes.map((n) => n.id)), removed = new Set(net.edits.removed);
      let pb = null, pd = 7 / z;
      for (const p of places.list) {
        if (have.has(p.id) || C.SKIP.has(p.code) || !candidateShown(doc, p, z, removed)) continue;
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < pd) { pd = d; pb = p; }
      }
      if (pb) return { type: 'gplace', obj: pb };
    }
    const byId = new Map(net.nodes.map((n) => [n.id, n]));
    let road = null, rd = 6 / z;
    for (const e of net.edges) {
      const A = byId.get(e.a), B = byId.get(e.b);
      if (!A || !B) continue;
      const dx = B.x - A.x, dy = B.y - A.y, t = Math.max(0, Math.min(1, ((x - A.x) * dx + (y - A.y) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(x - A.x - dx * t, y - A.y - dy * t);
      if (d < rd) { rd = d; road = e; }
    }
    return road ? { type: 'gedge', obj: road } : null;
  }
  /* Which settlements that are not towns are drawn (and can be picked): the ones taken off by hand always; real towns
     (a known size or a seat) once neighbouring towns are 70 px apart on screen; every village from 150 px. */
  const spacingPx = (doc, z) => ((doc.network.params.spacing * 1000) / doc.geo.mpu) * z;
  const isReal = (p) => (p.pop || 0) > 0 || /^PPL[AC]/.test(p.code || '');
  function candidateShown(doc, p, z, removed) {
    if (removed.has(p.id)) return 'removed';
    const sp = spacingPx(doc, z);
    return sp > 150 || (sp > 70 && isReal(p)) ? (isReal(p) ? 'real' : 'village') : null;
  }
  // the towns and settlements whose names show near (x, y) (within r map units), nearest first: [{ x, y, name, town, key, d }]
  function namesNear(doc, x, y, r, z) {
    const out = [], net = doc.network, have = new Set(net.nodes.map((n) => n.id)), removed = new Set(net.edits.removed);
    for (const n of net.nodes) { const d = Math.hypot(n.x - x, n.y - y); if (d < r) out.push({ x: n.x, y: n.y, name: n.name, town: true, key: n.key, pop: n.pop, code: n.code, d }); }
    if (placesReady(doc)) for (const p of places.list) {
      if (have.has(p.id) || C.SKIP.has(p.code)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < r && candidateShown(doc, p, z, removed)) out.push({ x: p.x, y: p.y, name: p.name, town: false, d });
    }
    return out.sort((a, b) => a.d - b.d);
  }

  let status = null; // the line Make the whole map writes its progress to
  let making = null; // Make the whole map in progress: { ac, text }
  function fill(box) {
    const { api, layerRows } = kit(), { el, row } = api, doc = api.doc(), net = doc.network;
    ensurePlaces(doc);

    // Map / Graph
    if (net.nodes.length || graph) {
      const sw = el('div', { className: 'chips' });
      for (const [on, label, tip] of [[false, 'Map', 'The painted map'], [true, 'Graph', 'The network as a graph over the faded map: quick to read and adjust. The map is painted again when you switch back.']])
        sw.append(el('button', { type: 'button', textContent: label, title: tip, className: graph === on ? 'active' : '' }, { click: () => setGraph(on) }));
      box.append(sw);
    }
    if (graph) { graphFill(box); return; }

    // everything at once
    const mk = el('div', { className: 'btnrow' });
    mk.append(el('button', { type: 'button', className: net.nodes.length || doc.landCover ? '' : 'primary', disabled: !!making, textContent: making ? 'Making the map…' : 'Make the whole map',
      title: 'Read land cover, heights and rivers into the map, make woods, water, marsh, hills and rivers from them, and generate the network: one undo step' }, { click: () => makeAll() }));
    if (making) mk.append(el('button', { type: 'button', textContent: 'Stop' }, { click: () => making && making.ac.abort() }));
    box.append(mk);
    status = el('p', { className: 'help', textContent: making ? making.text : 'Or one by one: the Elevation, Land cover and Rivers cards above, then Apply network below.' });
    box.append(status);

    if (places && places.err) {
      box.append(el('p', { className: 'help warn', textContent: `The settlements could not be loaded: ${places.err}` }));
      return;
    }
    settingsRows(box);

    if (!placesReady(doc)) { box.append(el('p', { className: 'help', textContent: 'Loading the settlements…' })); return; }
    layerRows(box, 'network', 'Preview');
    box.lastChild.title = 'What Apply would change: new roads and points in blue, ones it would take away in red. Roads outside the band in orange.';
    const d = diff(doc), pl = d.pl, onMap = pl.nodes.filter((n) => n.inMap), ids = new Set(onMap.map((n) => n.id));
    const roads = pl.edges.filter((e) => ids.has(e.a) || ids.has(e.b)), deg = new Map(onMap.map((n) => [n.id, 0]));
    for (const e of pl.edges) { if (deg.has(e.a)) deg.set(e.a, deg.get(e.a) + 1); if (deg.has(e.b)) deg.set(e.b, deg.get(e.b) + 1); }
    const km = roads.map((e) => e.dist).sort((a, b) => a - b), avg = [...deg.values()].reduce((a, b) => a + b, 0) / (deg.size || 1);
    const B = C.band(doc, net.params), sh = roads.filter((e) => e.band === 'short').length, lg = roads.filter((e) => e.band === 'long').length;
    box.append(el('p', { className: 'help', textContent: `${onMap.length} towns on the map (${onMap.filter((n) => n.key).length} key towns), ${roads.length} roads (${roads.filter((e) => e.major).length} chaussées), ${avg.toFixed(1)} roads a town. `
      + `${roads.length - sh - lg} of ${roads.length} roads within ${fmtKm(B.loKm)}–${fmtKm(B.hiKm)} km${sh || lg ? ` (${[sh && `${sh} shorter`, lg && `${lg} longer`].filter(Boolean).join(', ')}, in orange)` : ''}.`
      + (km.length ? ` Town to town: ${km[0].toFixed(1)} to ${km[km.length - 1].toFixed(1)} km, ${km[km.length >> 1].toFixed(1)} in the middle.` : '') }));
    const n = changes(d), what = [];
    if (d.addN.length) what.push(`${d.addN.length} new point${d.addN.length === 1 ? '' : 's'}`);
    if (d.goneN.length) what.push(`${d.goneN.length} point${d.goneN.length === 1 ? '' : 's'} gone`);
    if (d.addE.length) what.push(`${d.addE.length} new road${d.addE.length === 1 ? '' : 's'}`);
    if (d.goneE.length) what.push(`${d.goneE.length} road${d.goneE.length === 1 ? '' : 's'} gone`);
    if (net.nodes.length) box.append(el('p', { className: 'help', textContent: n ? `Apply would make ${what.join(', ')}.` : d.settings ? 'Same points and roads; Apply would draw the roads again with the new settings.' : 'The map has this network.' }));

    const ab = el('div', { className: 'btnrow' });
    ab.append(el('button', { type: 'button', className: 'primary', disabled: !!making || (net.nodes.length && !n && !d.settings), textContent: net.nodes.length ? 'Apply network' : 'Make the network',
      title: 'Choose the points, build the roads and draw them on the map: one undo step' }, { click: apply }));
    // everything set by hand: the edits, and the roads reshaped or drawn by hand (their lines)
    const e = net.edits, handRoads = doc.roads.filter((r) => r.net && r.hand);
    const ne = e.removed.length + e.pinned.length + Object.keys(e.key).length + Object.keys(e.links).length + Object.keys(e.major).length + Object.keys(e.names).length + Object.keys(e.moved).length + Object.keys(e.labels || {}).length + handRoads.length;
    if (ne) ab.append(el('button', { type: 'button', textContent: `Reset edits (${ne})`, title: 'Forget everything set by hand: towns removed, kept, made key towns, renamed and moved, names moved, roads forced in or out, chaussées, and roads reshaped or drawn by hand. Then Apply network to make it again.' }, {
      click: () => { api.snapshot(); net.edits = C.blankNetwork().edits; for (const r of handRoads) delete r.hand; api.dropSnapshotIfUnchanged(); api.saveSoon(); rev++; redraw(); },
    }));
    box.append(ab);
  }

  // the settings, saved with the map; in graph view a change rebuilds the network at once
  function settingsRows(box) {
    const { api } = kit(), { el, row } = api, doc = api.doc(), net = doc.network;
    for (const [key, label, min, max, step, tip] of SETTINGS) {
      const inp = el('input', { type: 'number', min, max, step, value: net.params[key] }, {
        change: (e) => {
          const v = Math.min(max, Math.max(min, +e.target.value));
          if (!(v === v)) { e.target.value = net.params[key]; return; }
          api.snapshot();
          net.params[key] = v;
          api.dropSnapshotIfUnchanged(); api.saveSoon();
          if (key === 'spacing') ensurePlaces(doc); // the margin follows the spacing
          syncGraph(doc);
          if (graphOn() && !placesReady(doc)) ensurePlaces(doc).then(() => { syncGraph(doc); api.saveSoon(); rev++; redraw(); });
          rev++; redraw();
        },
      });
      box.append(row(label, inp));
      box.lastChild.title = tip;
    }
    const show = el('select', {}, { change: (e) => { api.snapshot(); net.show = e.target.value; api.dropSnapshotIfUnchanged(); api.changed(); redraw(); } });
    for (const [v, t] of [['none', 'Nothing'], ['km', 'Km']]) show.append(el('option', { value: v, textContent: t, selected: net.show === v }));
    box.append(row('Roads show', show));
    box.lastChild.title = 'A badge half way along each road with its km, on the map and in the export';
  }

  /* The card in graph view: the settings (they rebuild the network at once), how well the roads fit the band, how
     many roads each town has, the roads outside the band (click one to go there), Reset edits. */
  function graphFill(box) {
    const { api } = kit(), { el, row } = api, doc = api.doc(), net = doc.network;
    settingsRows(box);
    if (places && places.err) { box.append(el('p', { className: 'help warn', textContent: `The settlements could not be loaded: ${places.err}` })); return; }
    if (!placesReady(doc)) { box.append(el('p', { className: 'help', textContent: 'Loading the settlements…' })); return; }
    const B = C.band(doc, net.params), onSheet = net.nodes.filter((n) => C.onSheet(doc, n)), ids = new Set(onSheet.map((n) => n.id));
    const roads = net.edges.filter((e) => ids.has(e.a) || ids.has(e.b)), out = roads.map((e) => ({ e, o: C.bandOf(doc, e), d: C.roadDist(doc, e) })).filter((r) => r.o);
    const sh = out.filter((r) => r.o === 'short').length, lg = out.length - sh;
    const tile = el('div', { className: 'statTile' });
    tile.append(el('div', { className: 'help', textContent: `Roads in ${fmtKm(B.loKm)}–${fmtKm(B.hiKm)} km` }), el('div', { className: 'statBig', textContent: `${roads.length - out.length} of ${roads.length}` }),
      el('div', { className: 'help', textContent: out.length ? [lg && `${lg} too long`, sh && `${sh} too short`].filter(Boolean).join(' · ') : 'All within the band' }));
    box.append(tile);
    const deg = new Map(onSheet.map((n) => [n.id, 0]));
    for (const e of net.edges) { if (deg.has(e.a)) deg.set(e.a, deg.get(e.a) + 1); if (deg.has(e.b)) deg.set(e.b, deg.get(e.b) + 1); }
    const hist = [0, 0, 0, 0];
    for (const d of deg.values()) hist[Math.min(3, Math.max(0, d - 2))]++;
    const ones = [...deg.values()].filter((d) => d < 2).length;
    box.append(el('p', { className: 'help', innerHTML: `${onSheet.length} towns · ${onSheet.filter((n) => n.key).length} key towns · ${roads.filter((e) => e.major).length} chaussées<br>`
      + `Roads a town: ${ones ? `1 <b>${ones}</b> · ` : ''}2 <b>${hist[0]}</b> · 3 <b>${hist[1]}</b> · 4 <b>${hist[2]}</b> · 5+ <b>${hist[3]}</b>` }));
    if (out.length) {
      box.append(el('div', { className: 'help', textContent: 'Outside the band' }));
      const list = el('div', { className: 'bandList' }), byId = new Map(net.nodes.map((n) => [n.id, n]));
      for (const r of out.sort((a, b) => Math.abs(b.d - (b.o === 'long' ? B.hiKm : B.loKm)) - Math.abs(a.d - (a.o === 'long' ? B.hiKm : B.loKm))).slice(0, 12)) {
        const A = byId.get(r.e.a), Bn = byId.get(r.e.b);
        list.append(el('button', { type: 'button', title: 'Show this road', innerHTML: `<span>${A.name} – ${Bn.name}</span><span class="${r.o === 'long' ? 'tooLong' : 'tooShort'}">${r.d.toFixed(1)} km</span>` },
          { click: () => api.centre && api.centre((A.x + Bn.x) / 2, (A.y + Bn.y) / 2) }));
      }
      if (out.length > 12) list.append(el('div', { className: 'help', textContent: `and ${out.length - 12} more` }));
      box.append(list);
    }
    const ab = el('div', { className: 'btnrow' });
    const e = net.edits, handRoads = doc.roads.filter((r) => r.net && r.hand);
    const ne = e.removed.length + e.pinned.length + Object.keys(e.key).length + Object.keys(e.links).length + Object.keys(e.major).length + Object.keys(e.names).length + Object.keys(e.moved).length + Object.keys(e.labels || {}).length + handRoads.length;
    if (ne) ab.append(el('button', { type: 'button', textContent: `Reset edits (${ne})`, title: 'Forget everything set by hand and make the network again' }, {
      click: () => { api.snapshot(); net.edits = C.blankNetwork().edits; for (const r of handRoads) delete r.hand; syncGraph(doc); api.dropSnapshotIfUnchanged(); api.saveSoon(); rev++; redraw(); },
    }));
    box.append(ab);
    status = el('p', { className: 'help', textContent: 'The map is paused: it is painted again when you switch back to Map.' });
    box.append(status);
  }

  function apply() {
    const { api } = kit(), doc = api.doc();
    if (!placesReady(doc)) return;
    api.snapshot();
    C.applyNetwork(doc, C.plan(doc, places.list, doc.network.params, doc.network.edits));
    api.dropSnapshotIfUnchanged();
    api.changed();
    rev++; redraw();
  }

  /* ---------- Make the whole map ---------- */
  // each source is tried up to three times (WorldCover's storage now and then drops a request)
  const tries = async (fn, signal, n = 3) => { for (let i = 1; ; i++) { try { return await fn(); } catch (e) { if (e.name === 'AbortError' || signal.aborted || i >= n) throw e; } } };
  async function makeAll() {
    const k = kit(), { api } = k, doc = api.doc();
    if (making || !C.isCampaign(doc) || !k.located()) return;
    const ac = new AbortController(), signal = ac.signal, job = (making = { ac, text: 'Reading land cover, heights, rivers and settlements…' });
    const say = (t) => { job.text = t; if (status) status.textContent = t; };
    const done = { cover: 0, elev: 0, osm: 0 }, total = { cover: 0, elev: 0, osm: 0 };
    const progress = (name) => (d, t) => { done[name] = d; total[name] = t; say(`Fetching tiles: land cover ${done.cover}/${total.cover || '…'}, heights ${done.elev}/${total.elev || '…'}, rivers ${done.osm}/${total.osm || '…'}…`); };
    redraw();
    try {
      const [cover, elev, osm, list] = await Promise.all([
        tries(() => MM.Coverage.landCover(doc, { signal, maxSide: 2048, onProgress: progress('cover') }), signal),
        tries(() => MM.Sources.elevation(doc, { signal, perHex: 12, maxTiles: 120, onProgress: progress('elev') }), signal),
        tries(() => MM.Osm.riversRoads(doc, { signal, kinds: k.layers.osm.kinds || k.autoKinds(), onProgress: progress('osm') }), signal),
        ensurePlaces(doc),
      ]);
      if (!list) throw new Error(places.err || 'no settlements');
      say('Reading them into the map…');
      const lc = await I().readCover(doc, cover, { signal }), hd = await I().readHeights(doc, elev, { signal }), lines = await IL().readLines(doc, osm, { signal });
      if (signal.aborted || api.doc() !== doc) return;
      api.snapshot();
      doc.landCover = I().coverRecord(doc, lc);
      doc.heights = I().heightsRecord(doc, hd);
      doc.lines = IL().linesRecord(doc, lines, doc.lines ? doc.lines.freedom : null);
      I().applyTerrain(doc, I().terrainPlan(doc, doc.landCover, 'all', k.terrainOpt()).changes);
      I().applyLevels(doc, I().levelsPlan(doc, doc.heights, { maxLevel: doc.style.levels.length - 1, autoTop: k.autoTop() }).changes);
      IL().applyRivers(doc, IL().riversPlan(doc, doc.lines, { mode: k.riverSet().mode, only: 'all', sizes: k.riverSizes() }), 'all');
      say('Generating the network…');
      C.applyNetwork(doc, C.plan(doc, list, doc.network.params, doc.network.edits));
      api.dropSnapshotIfUnchanged();
      api.changed();
      job.text = `Made: ${Object.keys(doc.hexes).length} terrain hexes, ${doc.rivers.length} rivers, ${doc.network.nodes.filter((n) => C.onSheet(doc, n)).length} points and ${doc.network.edges.length} roads. One undo step takes it all back.`;
    } catch (e) {
      job.text = e.name === 'AbortError' || signal.aborted ? 'Stopped.' : `Could not make the map: ${e.message}. Try again, or use the cards one by one.`;
      if (!(e.name === 'AbortError' || signal.aborted)) console.error(e);
    } finally {
      const text = job.text;
      if (making === job) making = null;
      rev++; redraw();
      if (status) status.textContent = text;
    }
  }

  /* ---------- the preview over the map ---------- */
  /* ---------- graph view ----------
     Drawn by the World tab's layer pass (cached per view), over the frozen map: a paper wash, then roads (straight,
     coloured by the band, chaussées thicker, roads off the sheet dashed), km pills where there is room, the towns
     (key towns large and ringed, set by hand ringed in blue, off the sheet hollow), names where there is room, and the
     settlements that could be towns, faint, when zoomed in. Sizes are in screen pixels. */
  const BAND_COLOR = { long: '#BA7517', short: '#E24B4A' };
  function drawGraph(ctx, doc, v) {
    const net = doc.network, px = 1 / v.z, ed = net.edits, byId = new Map(net.nodes.map((n) => [n.id, n]));
    const spacingPx = ((net.params.spacing * 1000) / doc.geo.mpu) * v.z, on = (n) => C.onSheet(doc, n);
    ctx.save();
    ctx.fillStyle = 'rgba(251,249,242,0.5)';
    ctx.fillRect(0, 0, doc.width, doc.height);
    ctx.lineCap = 'round';
    // the settlements that could be towns (see candidateShown): taken off by hand as rings, real towns as faint dots,
    // villages as fainter, smaller ones
    if (placesReady(doc)) {
      const have = new Set(net.nodes.map((n) => n.id)), removed = new Set(ed.removed);
      const x0 = v.x, y0 = v.y, x1 = v.x + v.w / v.z, y1 = v.y + v.h / v.z;
      for (const p of places.list) {
        if (have.has(p.id) || C.SKIP.has(p.code) || p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
        const k = candidateShown(doc, p, v.z, removed);
        if (k === 'removed') { ctx.beginPath(); ctx.arc(p.x, p.y, 3.5 * px, 0, 7); ctx.strokeStyle = 'rgba(95,94,90,0.8)'; ctx.lineWidth = 1.2 * px; ctx.stroke(); }
        else if (k === 'real') { ctx.beginPath(); ctx.arc(p.x, p.y, 2.6 * px, 0, 7); ctx.fillStyle = 'rgba(95,94,90,0.55)'; ctx.fill(); }
        else if (k) { ctx.beginPath(); ctx.arc(p.x, p.y, 1.8 * px, 0, 7); ctx.fillStyle = 'rgba(95,94,90,0.4)'; ctx.fill(); }
      }
    }
    // roads
    const pills = [];
    for (const e of net.edges) {
      const A = byId.get(e.a), B = byId.get(e.b);
      if (!A || !B) continue;
      const o = C.bandOf(doc, e), off = !on(A) || !on(B);
      ctx.setLineDash(off ? [4 * px, 3 * px] : []);
      ctx.strokeStyle = off ? 'rgba(136,135,128,0.8)' : o ? BAND_COLOR[o] : e.major ? '#3C3489' : '#5F5E5A';
      ctx.lineWidth = (e.major ? 3.2 : o ? 2.6 : 1.6) * px;
      ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke();
      if (!off && Math.hypot(A.x - B.x, A.y - B.y) * v.z > 56) pills.push({ x: (A.x + B.x) / 2, y: (A.y + B.y) / 2, t: String(Math.round(C.roadDist(doc, e))), o });
    }
    ctx.setLineDash([]);
    ctx.font = `${11 * px}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const p of pills) {
      const w = Math.max(22, ctx.measureText(p.t).width / px + 10) * px, h = 14 * px;
      ctx.fillStyle = p.o === 'long' ? '#FAEEDA' : p.o === 'short' ? '#FCEBEB' : 'rgba(255,255,255,0.95)';
      ctx.strokeStyle = p.o ? BAND_COLOR[p.o] : '#888780'; ctx.lineWidth = (p.o ? 0.9 : 0.6) * px;
      ctx.beginPath(); ctx.roundRect(p.x - w / 2, p.y - h / 2, w, h, h / 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = p.o === 'long' ? '#633806' : p.o === 'short' ? '#791F1F' : '#444441';
      ctx.fillText(p.t, p.x, p.y + 0.5 * px);
    }
    // towns
    const big = (n) => n.key ? 6 : n.pop > 0 || /^PPL[AC]/.test(n.code || '') ? 4 : 3;
    for (const n of net.nodes) {
      const r = big(n) * px;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, 7);
      if (on(n)) { ctx.fillStyle = '#993C1D'; ctx.fill(); ctx.strokeStyle = '#2C2C2A'; ctx.lineWidth = 1 * px; ctx.stroke(); }
      else { ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fill(); ctx.strokeStyle = '#888780'; ctx.lineWidth = 1 * px; ctx.stroke(); }
      if (n.key && on(n)) { ctx.beginPath(); ctx.arc(n.x, n.y, 9.5 * px, 0, 7); ctx.strokeStyle = '#2C2C2A'; ctx.stroke(); }
      if (ed.pinned.includes(n.id) || ed.key[n.id] === true) { ctx.beginPath(); ctx.arc(n.x, n.y, (n.key ? 12.5 : 7.5) * px, 0, 7); ctx.strokeStyle = '#378ADD'; ctx.lineWidth = 1.6 * px; ctx.stroke(); }
    }
    // names: key towns always, the rest when the towns are far enough apart on screen
    ctx.textAlign = 'left'; ctx.lineJoin = 'round';
    for (const n of net.nodes) {
      if (!n.key && spacingPx < 70) continue;
      ctx.font = `${n.key ? 500 : 400} ${(n.key ? 12 : 11) * px}px system-ui, sans-serif`;
      const x = n.x + (big(n) + 5) * px, y = n.y - (big(n) + 3) * px;
      ctx.lineWidth = 3 * px; ctx.strokeStyle = 'rgba(251,249,242,0.9)'; ctx.strokeText(n.name, x, y);
      ctx.fillStyle = on(n) ? (n.key ? '#2C2C2A' : '#444441') : '#888780'; ctx.fillText(n.name, x, y);
    }
    ctx.restore();
  }

  function draw(ctx, doc, v) {
    if (graphOn()) return drawGraph(ctx, doc, v);
    const L = kit().layers.network;
    if (!L.on || !doc.network.nodes.length) return; // a map with no network yet: Make the network is the preview
    const px = 1 / v.z, a = ctx.globalAlpha;
    ctx.globalAlpha = L.opacity;
    ctx.lineCap = 'round';
    const roads = new Map(doc.roads.filter((r) => r.net).map((r) => [r.id, r]));
    // the map's roads outside the band (town to town, as the towns stand now): orange, under the changes
    ctx.strokeStyle = 'rgba(235,130,20,.95)'; ctx.lineWidth = 4 * px;
    for (const e of doc.network.edges) {
      if (!C.bandOf(doc, e)) continue;
      const r = roads.get(e.id);
      if (!r) continue;
      ctx.beginPath(); r.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke();
    }
    const d = diff(doc);
    if (!d || !changes(d)) { ctx.globalAlpha = a; return; }
    ctx.strokeStyle = 'rgba(200,40,30,.9)'; ctx.lineWidth = 3 * px; ctx.setLineDash([7 * px, 5 * px]);
    for (const e of d.goneE) { const r = roads.get(e.id); if (!r) continue; ctx.beginPath(); r.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); }
    ctx.setLineDash([]);
    ctx.strokeStyle = '#1f5fd1'; ctx.lineWidth = 3 * px;
    for (const e of d.addE) { ctx.beginPath(); ctx.moveTo(e.pts[0][0], e.pts[0][1]); ctx.lineTo(e.pts[e.pts.length - 1][0], e.pts[e.pts.length - 1][1]); ctx.stroke(); }
    ctx.lineWidth = 2.5 * px;
    for (const n of d.goneN) { ctx.strokeStyle = 'rgba(200,40,30,.95)'; ctx.beginPath(); ctx.arc(n.x, n.y, 7 * px, 0, 7); ctx.stroke(); }
    for (const n of d.addN) { ctx.fillStyle = '#1f5fd1'; ctx.beginPath(); ctx.arc(n.x, n.y, 5 * px, 0, 7); ctx.fill(); }
    ctx.globalAlpha = a;
  }
  // the point under the cursor: its name, size and roads
  function hover(doc, x, y, v) {
    const net = doc.network;
    let best = null, bd = 9 / v.z;
    for (const n of net.nodes) { const dd = Math.hypot(n.x - x, n.y - y); if (dd < bd) { bd = dd; best = n; } }
    if (!best && graphOn()) {
      // a road under the cursor: its two towns, km and the band
      let road = null, rd = 6 / v.z;
      const byId0 = new Map(net.nodes.map((n) => [n.id, n]));
      for (const e of net.edges) {
        const A = byId0.get(e.a), B = byId0.get(e.b);
        if (!A || !B) continue;
        const dx = B.x - A.x, dy = B.y - A.y, t = Math.max(0, Math.min(1, ((x - A.x) * dx + (y - A.y) * dy) / (dx * dx + dy * dy || 1))), dd = Math.hypot(x - A.x - dx * t, y - A.y - dy * t);
        if (dd < rd) { rd = dd; road = e; }
      }
      if (!road) return '';
      const o = C.bandOf(doc, road), Bd = C.band(doc, net.params);
      return `${byId0.get(road.a).name} – ${byId0.get(road.b).name}: ${C.roadDist(doc, road).toFixed(1)} km${o ? `, ${o === 'long' ? 'longer' : 'shorter'} than ${fmtKm(Bd.loKm)}–${fmtKm(Bd.hiKm)}` : ''}${road.major ? ', chaussée' : ''}`;
    }
    if (!best) return '';
    if (graphOn()) return `${best.name}${best.key ? ' (key town)' : ''} · ${best.pop ? best.pop.toLocaleString() + ' people' : 'size not known'} · ${C.edgesAt(doc, best.id).length} roads`;
    const byId = new Map(net.nodes.map((n) => [n.id, n]));
    const roads = net.edges.filter((e) => e.a === best.id || e.b === best.id)
      .map((e) => { const o = C.bandOf(doc, e); return `${byId.get(e.a === best.id ? e.b : e.a).name} ${C.roadDist(doc, e).toFixed(1)} km${o ? ` (${o === 'long' ? 'longer' : 'shorter'} than the band)` : ''}${e.major ? ', chaussée' : ''}`; });
    return [`${best.name}${best.key ? ' (key town)' : ''}: ${best.pop ? best.pop.toLocaleString() + ' people' : 'size not known'}`, ...roads];
  }

  /* ---------- for edits by hand on the map (app.js) ---------- */
  // generate the network again after an edit (the caller has taken the undo snapshot); false if the map changed meanwhile
  async function regenerate() {
    const { api } = kit(), doc = api.doc();
    const list = await ensurePlaces(doc);
    if (!list) throw new Error((places && places.err) || 'the settlements could not be loaded');
    if (api.doc() !== doc) return false;
    C.applyNetwork(doc, C.plan(doc, list, doc.network.params, doc.network.edits));
    rev++;
    return true;
  }
  // the settlement under (x, y) that is not a point, while the Settlements layer shows; null otherwise
  function placeAt(doc, x, y, tol) {
    if (!kit().layers.places.on) return null;
    if (!placesReady(doc)) { ensurePlaces(doc); return null; }
    const have = new Set(doc.network.nodes.map((n) => n.id));
    let best = null, bd = tol;
    for (const p of places.list) {
      if (have.has(p.id) || C.SKIP.has(p.code)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  MM.GeoPanel.addCard({
    id: 'network', title: 'Network', keys: ['network'],
    show: (doc) => C.isCampaign(doc) && Array.isArray(doc.network && doc.network.nodes),
    summary, fill, draw, hover,
    key: () => rev + '|' + graph + '|' + (places ? places.key + !!places.list : ''),
  });
  MM.NetworkPanel = { places: ensurePlaces, makeAll, apply, regenerate, placeAt, graphOn, setGraph, finish, touch, graphPick, namesNear };
})();
