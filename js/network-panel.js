/* The World tab's Network card, on campaign maps only (js/campaign.js): the settings, a preview over the map of what
   Apply would change, the network's numbers, Apply, Reset edits, and Make the whole map (land cover, heights, rivers
   and the network in one go, one undo step). Added to the World tab through MM.GeoPanel.addCard. */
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
  let status = null; // the line Make the whole map writes its progress to
  let making = null; // Make the whole map in progress: { ac, text }
  function fill(box) {
    const { api, layerRows } = kit(), { el, row } = api, doc = api.doc(), net = doc.network;
    ensurePlaces(doc);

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
    // the settings, saved with the map
    for (const [key, label, min, max, step, tip] of SETTINGS) {
      const inp = el('input', { type: 'number', min, max, step, value: net.params[key] }, {
        change: (e) => {
          const v = Math.min(max, Math.max(min, +e.target.value));
          if (!(v === v)) { e.target.value = net.params[key]; return; }
          api.snapshot();
          net.params[key] = v;
          api.dropSnapshotIfUnchanged(); api.saveSoon();
          if (key === 'spacing') ensurePlaces(doc); // the margin follows the spacing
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
  function draw(ctx, doc, v) {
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
    if (!best) return '';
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
    key: () => rev + '|' + (places ? places.key + !!places.list : ''),
  });
  MM.NetworkPanel = { makeAll, apply, regenerate, placeAt };
})();
