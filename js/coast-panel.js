/* The World tab's Shorelines card (js/coast.js): read the real sea and ocean shores over the map from OpenStreetMap,
   choose how closely they follow the real coast, how they sit on the hex grid and which hexes the game counts water,
   preview them over the map, then apply them (saved with the map, one undo step) or take them off again. Added to
   the World tab through MM.GeoPanel.addCard; Extend map reads them again for the new ground (MM.CoastPanel.extend,
   called by js/geo-panel.js). New map (js/new-map.js) shows the same settings (MM.CoastPanel.fields) and hands its
   read over (MM.CoastPanel.adopt), so the card can preview and apply other settings without reading again. Lakes
   and wide rivers come later. */
(function () {
  const MM = window.MM;
  const Co = MM.Coast, Geo = MM.Geo;
  const kit = () => MM.GeoPanel.kit();
  let rev = 0; // bumps whenever what the card shows over the map changes
  let job = null; // the read under way: { ac, done, total, doc }
  let got = null; // the last read: { key (the ground and area it was read for), raw }
  let err = '';
  let memo = null; // the build of the last read at the chosen settings: { key, built, test }
  let seenCoast = null; // the saved shore the settings were last taken from

  /* The card's settings, per browser (with the other World layers): { on, opacity, detail, align, share, hexRule }.
     A map with saved shores shows the settings they were applied with, once each time a new shore comes in. */
  function prefs() {
    const L = kit().layers;
    // filled in place: the card's controls hold on to this object
    if (!L.coast || typeof L.coast !== 'object') L.coast = {};
    for (const [k, v] of Object.entries({ on: true, opacity: 0.85 })) if (L.coast[k] === undefined) L.coast[k] = v;
    Object.assign(L.coast, Co.settings(L.coast));
    return L.coast;
  }
  function setup(doc) {
    const L = prefs(), c = doc && doc.coast;
    if (c && c.id !== seenCoast) { seenCoast = c.id; Object.assign(L, Co.settings(c)); }
    return L;
  }
  const groundKey = (doc) => [doc.geo.lat, doc.geo.lon, doc.geo.x, doc.geo.y, doc.geo.mpu, doc.width, doc.height, doc.hexSize].join('|');
  const usable = (doc) => !!got && got.key === groundKey(doc);
  // the read's build at the chosen settings (kept until the read, the settings or the hex grid change); test: the true
  // shore (the game's hexes), drawn: the shore as drawn
  function current(doc) {
    const L = setup(doc);
    if (!usable(doc)) return null;
    const key = [got.key, L.detail, L.align, L.share, doc.orient, JSON.stringify(doc.gridOffset), doc.gridAnchor].join('|');
    if (!memo || memo.key !== key || memo.raw !== got.raw) {
      const built = Co.build(doc, got.raw, L.detail, { align: L.align, share: L.share });
      memo = { key, raw: got.raw, built, test: Co.seaTest(built.trueRings, doc.hexSize * 2), drawn: Co.seaTest(built.rings, doc.hexSize * 2) };
    }
    return memo;
  }
  // what applying it would do (hexes), kept like the build
  let planMemo = null;
  function applyPlan(doc) {
    const m = current(doc), L = setup(doc);
    if (!m) return null;
    // Equal-length terrain names (water, field, marsh) can have different paint rules.
    const terrain = [];
    if (L.hexRule !== 'none') {
      for (const k in doc.hexes) if (doc.hexes[k].t) terrain.push(k, doc.hexes[k].t);
    }
    const lc = doc.landCover;
    const key = JSON.stringify([m.key, L.hexRule, terrain, doc.coast?.id, lc ? [lc.read, Object.keys(lc.hexes).length, lc.at] : 0]);
    if (!planMemo || planMemo.key !== key || planMemo.m !== m) planMemo = { key, m, plan: Co.applyPlan(doc, m.built, L.hexRule) };
    return planMemo.plan;
  }

  const fmtKm = (km) => (km >= 10 ? Math.round(km) : km.toFixed(1)) + ' km';
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const pct = (v) => Math.round(v * 100) + '%';
  function detailText(doc, d) {
    const m = d * Geo.metresPerHex(doc);
    return `${Co.detailName(d)}: ${+d.toFixed(3)} hex (about ${m >= 100 ? Math.round(m / 10) * 10 : Math.round(m)} m)`;
  }
  function summary(doc) {
    const c = doc.coast;
    if (!c) return job ? 'reading…' : 'real sea coast, not read';
    return `${plural(c.rings.length, 'ring', 'rings')} of sea, ${c.edited ? 'edited by hand' : `${Co.alignName(c.align).toLowerCase()}, ${Co.detailName(c.detail || Co.DETAIL).toLowerCase()} detail`}`;
  }

  /* ---------- the settings, shared with New map ----------
     fields(L, onChange, opt) -> [{ key, label, title, input, out? }] in order: Alignment, Detail, Water hexes, Hexes.
     The inputs write into L ({ detail, align, share, hexRule }); onChange(key, final) runs on every change (final
     false while a slider is dragged). opt.campaign: hidden hexes, so only the detail (the shore is natural there). */
  const toV = (d) => Math.round((Math.log(d / Co.MIN) / Math.log(Co.MAX / Co.MIN)) * 100), fromV = (v) => +(Co.MIN * Math.pow(Co.MAX / Co.MIN, v / 100)).toPrecision(2);
  function fields(L, onChange, opt = {}) {
    const mk = (tag, props) => Object.assign(document.createElement(tag), props);
    const select = (key, list, cast = String) => {
      const s = mk('select', {});
      for (const [v, t, title] of list) { const o = mk('option', { value: String(v), textContent: t, title: title || '' }); o.selected = String(L[key]) === String(v); s.append(o); }
      s.addEventListener('change', () => { L[key] = cast(s.value); onChange(key, true); });
      return s;
    };
    const out = [];
    if (!opt.campaign) out.push({ key: 'align', label: 'Alignment', input: select('align', Co.ALIGNS),
      title: 'How the drawn shore sits on the hex grid. Natural: where it truly runs, across the hexes. Guided: drawn gently towards nearby hex edges, keeping bays, spits and islands. Hex-aligned: only along hex edges. The game\'s water hexes do not depend on it.' });
    const val = mk('span', { className: 'val' });
    const slider = mk('input', { type: 'range', min: 0, max: 100, step: 1, value: toV(L.detail) });
    const show = () => { val.textContent = Co.detailName(L.detail); };
    slider.setAttribute('aria-label', 'Shoreline detail');
    slider.addEventListener('input', () => { L.detail = fromV(+slider.value); show(); onChange('detail', false); });
    slider.addEventListener('change', () => onChange('detail', true));
    show();
    out.push({ key: 'detail', label: 'Detail', input: slider, out: val,
      title: 'How closely the shore follows the real coast, as a share of a hex: High keeps small bays and headlands, Very low only the main shape. Narrow spits, straits and islands are kept either way. Each look then draws the line in its own hand.' });
    if (!opt.campaign) {
      out.push({ key: 'share', label: 'Water hexes', input: select('share', Co.SHARES, Number),
        title: 'How much of a hex must be sea for the game to count it water, worked on the true shore. A water hex at the shore is still drawn with the terrain of its land up to the coast.' });
      out.push({ key: 'hexRule', label: 'Hexes', input: select('hexRule', Co.RULES),
        title: 'Whether the game\'s hexes follow the sea. Keep hand-painted terrain: hexes painted by hand keep it (terrain from land cover does not count). Leave unchanged: the shore is drawn, no hex changes. Inland water stays water.' });
    }
    return out;
  }

  /* ---------- reading ---------- */
  async function readNow() {
    const { api } = kit(), doc = api.doc(), L = setup(doc);
    if (job) job.ac.abort();
    const key = groundKey(doc);
    const ac = new AbortController(), me = (job = { ac, done: 0, total: 0, doc });
    err = '';
    redraw();
    try {
      const raw = await Co.read(doc, { detail: L.detail, signal: ac.signal, onProgress: (d, t) => { me.done = d; me.total = t; status(); } });
      if (job !== me || api.doc() !== doc) return;
      if (groundKey(doc) !== key) {
        err = 'The map changed while the shore was loading. Read the shore again.';
        return;
      }
      got = { key, raw };
      if (!L.on) { L.on = true; kit().saveLayers(); }
    } catch (e) {
      if (job === me && !ac.signal.aborted) { err = `OpenFreeMap could not be reached (${e.message}). The map still works offline; try again later.`; console.error(e); }
    } finally {
      if (job === me) job = null;
      redraw();
    }
  }
  // the detail asks for finer tiles than were read: read again at the finer zoom
  const needsFiner = (doc) => usable(doc) && Co.plan(doc, setup(doc).detail).z > got.raw.z;

  let statusEls = [];
  function status() {
    statusEls = statusEls.filter((e) => e.isConnected);
    const t = job ? (job.total ? `Reading the shore: ${job.done} of ${job.total} tiles…` : 'Reading the shore…') : '';
    for (const e of statusEls) e.textContent = t;
  }
  function redraw() { rev++; const k = kit(); k.build(); k.api.drawView(); }

  /* ---------- the card ---------- */
  function fill(body) {
    const { api, step, layerRows, saveLayers, isCamp } = kit(), { el, row } = api, doc = api.doc(), L = setup(doc), c = doc.coast, camp = isCamp();
    body.append(el('p', { className: 'help', textContent: 'The real sea and ocean coast from OpenStreetMap. Choose how it sits on the hexes and which hexes the game counts water, preview it over the map, then apply it. Lakes and wide rivers come later.' }));
    if (c) {
      const why = Co.stale(doc), grown = !why && Co.grown(doc);
      body.append(el('p', { className: 'help', textContent: `Saved with the map: ${plural(c.rings.length, 'ring', 'rings')} of sea, ${Co.alignName(c.align).toLowerCase()}, at ${Co.detailName(c.detail || Co.DETAIL).toLowerCase()} detail, read ${c.read} from OpenStreetMap data of ${c.osm || 'unknown date'}. Every look draws it, and exports carry it.` }));
      if (why) body.append(el('p', { className: 'help warn', textContent: `It no longer fits the map: ${why} Read it again.` }));
      if (grown) body.append(el('p', { className: 'help warn', textContent: c.edited ? 'The map grew since the shore was read, and Extend map kept your edits: the new ground has no shore yet. Reading and applying it again replaces the edits.' : 'The map grew since it was read: the new ground has no shore yet. Read it again.' }));
      editRows(body, doc, c, camp);
    }

    // 1. settings and reading
    let box = step(body, 1, 'Settings and reading');
    const hint = el('p', { className: 'help' });
    const onChange = (key, final) => {
      refresh(); rev++; api.drawView();
      if (!final) return;
      saveLayers();
      // a setting changed with no read in hand (a saved or loaded map): read so it can be previewed
      if (!usable(doc) && c && !job && Geo.valid(doc.geo)) readNow();
      else if (key === 'detail' && needsFiner(doc) && !job) readNow();
      else redraw();
    };
    for (const f of fields(L, onChange, { campaign: camp })) {
      box.append(row(f.label, f.input, f.out));
      box.lastChild.title = f.title;
    }
    box.append(hint);
    const st = el('p', { className: 'help' });
    statusEls.push(st);
    box.append(st);
    status();
    const br = el('div', { className: 'btnrow' });
    if (job) br.append(el('button', { type: 'button', textContent: 'Stop' }, { click: () => { if (job) { job.ac.abort(); job = null; redraw(); } } }));
    else br.append(el('button', { type: 'button', className: usable(doc) ? '' : 'primary', textContent: usable(doc) ? 'Read again' : c ? 'Read the shore again' : 'Read the shore',
      title: 'Fetch the sea polygons over the map from OpenFreeMap (OpenStreetMap data)' }, { click: readNow }));
    box.append(br);
    if (err) box.append(el('p', { className: 'help warn', textContent: err }));

    // 2. preview and apply
    const note = el('p', { className: 'help' }), ab = el('div', { className: 'btnrow' });
    let apply = null;
    function refresh() {
      const m = current(doc);
      hint.textContent = detailText(doc, L.detail) + (needsFiner(doc) ? '. Finer than what was read: it reads again when you let go.' : '.') +
        (!usable(doc) && c ? ' Changing a setting reads the shore again to preview it.' : '');
      if (!m || !apply) return;
      const b = m.built, p = applyPlan(doc);
      const parts = [b.rings.length ? `It would draw ${fmtKm(b.km)} of shore${b.islands ? ` with ${plural(b.islands, 'island', 'islands')}` : ''} (${b.points} points, ${Co.alignName(b.align).toLowerCase()}).` : 'There is no sea over this map.'];
      if (b.rings.length && !camp) parts.push(`${plural(p.atSea, 'hex has', 'hexes have')} ${pct(L.share)} or more at sea${L.hexRule === 'none' ? '; the hexes stay as they are' : `; ${p.changes.length ? `${plural(p.changes.length, 'hex', 'hexes')} would change (outlined)` : 'no hex would change'}`}.`);
      if (b.rings.length) parts.push('Water hexes at the shore are drawn by it, with the terrain of their land up to the coast.');
      note.textContent = parts.join(' ');
      apply.disabled = !b.rings.length && !doc.coast || p.same;
      apply.textContent = p.same ? 'Shores already match' : b.rings.length ? (doc.coast ? (doc.coast.edited ? 'Replace the edited shore' : 'Apply shores again') : 'Apply shores') : 'Remove the shores';
    }
    if (usable(doc)) {
      box = step(body, 2, 'Preview and apply');
      layerRows(box, 'coast', 'Preview');
      apply = el('button', { type: 'button', className: 'primary', title: 'Save the shores with the map: one undo step' }, { click: applyNow });
      ab.append(apply);
      box.append(note, ab);
    }
    if (c) {
      const rb = el('div', { className: 'btnrow' });
      rb.append(el('button', { type: 'button', textContent: 'Remove the shores', title: 'Take the imported sea off the map (one undo step). Hexes painted water stay water.' }, { click: removeNow }));
      body.append(rb);
    }
    refresh();
  }
  /* Editing by hand (js/app.js, MM.Coast.Edit): the button that starts the Shoreline mode of the Edit tab, and the
     water hexes made to follow the edited shore. */
  function editRows(body, doc, c, camp) {
    const { api } = kit(), { el } = api, editing = !!(api.coastEditing && api.coastEditing());
    if (c.edited) body.append(el('p', { className: 'help', textContent: 'Edited by hand on the map. The edits are kept until you apply a shore read again (it asks first); undo takes back each edit.' }));
    const br = el('div', { className: 'btnrow' });
    if (api.editCoast) br.append(el('button', { type: 'button', className: editing ? '' : 'primary', textContent: editing ? 'Done editing' : 'Edit the shore on the map', pressed: editing,
      title: 'Drag the shore\u2019s points, double-click a segment to add one, Del removes one; add or delete islands from the Edit tab' }, { click: () => api.editCoast(!editing) }));
    if (!camp) br.append(el('button', { type: 'button', textContent: 'Match water hexes to the shore',
      title: 'Paint the game\u2019s water hexes to follow the saved shore, by its Water hexes share (hand-painted terrain is kept unless the Hexes setting says every hex). One undo step.' }, { click: () => resyncNow() }));
    body.append(br);
  }
  // the water hexes painted to the saved shore (one undo step)
  function resyncNow() {
    const { api } = kit(), doc = api.doc();
    if (!doc.coast) return;
    api.snapshot();
    const n = Co.Edit.resync(doc).length;
    api.dropSnapshotIfUnchanged();
    api.changed();
    api.flash(n ? `${plural(n, 'hex', 'hexes')} changed to follow the shore. Undo takes them back.` : 'The water hexes already follow the shore.');
    redraw();
  }
  // a hand edit of the saved shore (js/app.js): the card keeps its settings, and shows the edit
  function edited(doc) { if (doc && doc.coast) seenCoast = doc.coast.id; rev++; }
  function applyNow() {
    const { api } = kit(), doc = api.doc(), m = current(doc), L = setup(doc);
    if (!m) return;
    if (doc.coast && doc.coast.edited && !confirm('Replace the shore you edited by hand with the one read from OpenStreetMap? Undo brings your edits back.')) return;
    api.snapshot();
    const n = Co.apply(doc, m.built, L.hexRule, null, { need: L.share });
    if (doc.coast) seenCoast = doc.coast.id;
    api.dropSnapshotIfUnchanged();
    api.changed();
    api.flash(m.built.rings.length ? `Shores applied${n ? `, ${plural(n, 'hex', 'hexes')} changed` : ''}. Undo takes them back.` : 'No sea here: shores removed.');
    redraw();
  }
  function removeNow() {
    const { api } = kit(), doc = api.doc();
    if (!doc.coast) return;
    if (api.editCoast && api.coastEditing && api.coastEditing()) api.editCoast(false);
    api.snapshot();
    Co.remove(doc);
    api.dropSnapshotIfUnchanged();
    api.changed();
    redraw();
  }

  /* ---------- over the map ---------- */
  function draw(ctx, doc, v) {
    const L = setup(doc), api = kit().api;
    if (!L.on || (api.coastEditing && api.coastEditing())) return; // editing by hand: the saved shore's handles only
    const m = current(doc);
    if (!m) return;
    const a = ctx.globalAlpha;
    ctx.globalAlpha = L.opacity;
    ctx.beginPath();
    Co.addPath(ctx, { rings: m.built.rings });
    ctx.fillStyle = 'rgba(31,95,209,.22)';
    ctx.fill('evenodd');
    // the shore itself (the cut along the map's edge is not shore)
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 4 / v.z;
    for (const P of m.built.lines) { ctx.beginPath(); P.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.stroke(); }
    ctx.strokeStyle = '#123f8c'; ctx.lineWidth = 1.8 / v.z;
    for (const P of m.built.lines) { ctx.beginPath(); P.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]))); ctx.stroke(); }
    // the hexes the rule would change: dashed blue to water, dashed brown back to land
    const p = applyPlan(doc);
    if (p && p.changes.length) {
      ctx.setLineDash([5 / v.z, 4 / v.z]); ctx.lineWidth = 1.5 / v.z;
      for (const [key, t] of p.changes) {
        const [q, r] = MM.Hex.parse(key), pts = MM.Hex.corners(...MM.Hex.center(q, r, doc), doc.hexSize * 0.9, doc.orient);
        ctx.strokeStyle = t === 'water' ? '#1f5fd1' : '#8a5a1c';
        ctx.beginPath(); pts.forEach((pt, i) => (i ? ctx.lineTo(pt[0], pt[1]) : ctx.moveTo(pt[0], pt[1]))); ctx.closePath(); ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = a;
  }
  function hover(doc, x, y) {
    const L = setup(doc), m = L.on && current(doc);
    if (!m) return '';
    const [q, r] = MM.Hex.fromPixel(x, y, doc), s = Co.hexShare(doc, m.test, q, r);
    return `${m.drawn(x, y) ? 'Sea' : 'Land'} (this hex ${pct(s)} at sea${s >= L.share ? ': water to the game' : ''})`;
  }

  /* ---------- New map: its read handed over, so the card can preview other settings at once ---------- */
  function adopt(doc, raw) { got = { key: groundKey(doc), raw }; if (doc.coast) seenCoast = doc.coast.id; rev++; }

  /* ---------- Extend map: the shore read again for the whole map, the hex rule only on the new ground ---------- */
  async function extend(doc, opt) {
    const c = doc.coast, set = Co.settings(c);
    const raw = await Co.read(doc, { detail: set.detail, signal: opt.signal, onProgress: opt.onProgress });
    return Object.assign({ raw }, set);
  }
  function applyExtend(doc, res, outside) {
    const built = Co.build(doc, res.raw, res.detail, { align: res.align, share: res.share });
    Co.apply(doc, built, res.hexRule, outside, { need: res.share });
    if (doc.coast) seenCoast = doc.coast.id;
    got = { key: groundKey(doc), raw: res.raw };
  }

  prefs(); // the card's header eye reads its layer before the card is first filled
  MM.GeoPanel.addCard({
    id: 'coast', title: 'Shorelines', keys: ['coast'], after: 'cover',
    show: (doc) => MM.Kinds.of(doc) !== 'area',
    summary, fill, draw, hover,
    key: () => rev + '|' + (got ? got.key : '') + '|' + (memo ? memo.key : ''),
  });
  MM.CoastPanel = { extend, applyExtend, read: readNow, adopt, fields, prefs, edited, resync: resyncNow, save: () => kit().saveLayers() };
})();
