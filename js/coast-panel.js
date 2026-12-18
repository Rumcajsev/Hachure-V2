/* The World tab's Shorelines card (js/coast.js): direct-apply sea and ocean shores from OpenStreetMap.
   Settings update the map directly on change (one undo step), using the cached raw ocean polygons when available
   and fetching automatically if needed. Added to the World tab through MM.GeoPanel.addCard. */
(function () {
  const MM = window.MM;
  const Co = MM.Coast, Geo = MM.Geo;
  const kit = () => MM.GeoPanel.kit();
  let rev = 0;
  let job = null; // { ac, done, total, doc }
  let got = null; // { key, raw }
  let err = '';
  let seenCoast = null;

  function prefs() {
    const L = kit().layers;
    if (!L.coast || typeof L.coast !== 'object') L.coast = {};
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
  const needsFiner = (doc) => usable(doc) && Co.plan(doc, setup(doc).detail).z > got.raw.z;

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  function summary(doc) {
    const c = doc.coast;
    if (job) return 'loading…';
    if (!c) return usable(doc) && !Co.build(doc, got.raw, setup(doc).detail, { align: setup(doc).align, share: setup(doc).share }).rings.length ? 'No sea in this area' : 'Off';
    if (Co.stale(doc) || Co.grown(doc)) return 'Out of date';
    return c.edited ? 'Edited by hand' : `${Co.alignName(c.align)} · ${Co.detailName(c.detail || Co.DETAIL)}`;
  }

  /* ---------- shared settings fields (used by New map wizard) ---------- */
  const toV = (d) => Math.round((Math.log(d / Co.MIN) / Math.log(Co.MAX / Co.MIN)) * 100);
  const fromV = (v) => +(Co.MIN * Math.pow(Co.MAX / Co.MIN, v / 100)).toPrecision(2);
  function fields(L, onChange, opt = {}) {
    const select = (key, list, numeric = false) => MM.ui.select(L[key], list.map(([v, t, title]) => [v, t, { title: title || '' }]),
      (v) => { L[key] = v; onChange(key, true); }, { numeric });
    const out = [];
    if (!opt.campaign) out.push({ key: 'align', label: 'Alignment', input: select('align', Co.ALIGNS),
      title: 'How the drawn shore sits on the hex grid: Natural, Guided, or Hex-aligned.' });
    const d0 = L.detail, v0 = toV(d0);
    let pos = v0;
    const slider = MM.ui.slider(v0, { min: 0, max: 100, step: 1, label: 'Shoreline detail', format: (v) => Co.detailName(v === v0 ? d0 : fromV(v)),
      onInput: (v) => { if (v === pos) return; pos = v; L.detail = v === v0 ? d0 : fromV(v); onChange('detail', false); },
      onCommit: (v) => { pos = v; L.detail = v === v0 ? d0 : fromV(v); onChange('detail', true); } });
    out.push({ key: 'detail', label: 'Detail', input: slider,
      title: 'How closely the shore follows the real coast.' });
    if (!opt.campaign) {
      out.push({ key: 'share', label: 'Water hexes', input: select('share', Co.SHARES, true),
        title: 'How much of a hex must be sea for the game to count it water.' });
      out.push({ key: 'hexRule', label: 'Hexes', input: select('hexRule', Co.RULES),
        title: 'Whether the game\'s water hexes follow the sea.' });
    }
    return out;
  }

  /* ---------- direct fetch & apply ---------- */
  function applyFromRaw(doc, raw, opt = {}) {
    const { api, isCamp } = kit(), L = setup(doc), camp = isCamp();
    const align = camp ? 'natural' : L.align, hexRule = camp ? 'none' : L.hexRule;
    const built = Co.build(doc, raw, L.detail, { align, share: L.share });
    if (!opt.noSnapshot) api.snapshot();
    Co.apply(doc, built, hexRule, null, { need: L.share });
    if (doc.coast) seenCoast = doc.coast.id;
    if (!opt.noSnapshot) {
      api.dropSnapshotIfUnchanged();
      api.changed();
      kit().build();
    }
    return built;
  }

  async function readAndApply(opt = {}) {
    const { api } = kit(), doc = api.doc(), L = setup(doc);
    if (!Geo.valid(doc.geo)) return null;
    if (doc.coast && doc.coast.edited && !opt.force && !confirm('Replace the shore you edited by hand with the one from OpenStreetMap? Undo brings your edits back.')) return null;
    if (job) job.ac.abort();
    const key = groundKey(doc), ac = new AbortController(), me = (job = { ac, done: 0, total: 0, doc });
    err = '';
    redraw();
    try {
      const raw = await Co.read(doc, { detail: L.detail, signal: ac.signal, onProgress: (d, t) => { me.done = d; me.total = t; status(); } });
      if (job !== me || api.doc() !== doc || groundKey(doc) !== key) return null;
      got = { key, raw };
      return applyFromRaw(doc, raw);
    } catch (e) {
      if (job === me && !ac.signal.aborted) { err = `Could not load shorelines: ${e.message}`; console.error(e); }
      return null;
    } finally {
      if (job === me) job = null;
      redraw();
    }
  }

  // Used by geo-panel.js auto-import (returns raw so caller commits everything in one undo step)
  async function fetchRaw(doc, opt = {}) {
    const L = setup(doc);
    const raw = await Co.read(doc, { detail: L.detail, signal: opt.signal, onProgress: opt.onProgress });
    got = { key: groundKey(doc), raw };
    return raw;
  }
  function applyBatch(doc, raw) {
    if (!raw) return;
    applyFromRaw(doc, raw, { noSnapshot: true });
  }

  function directChange(key) {
    const { api } = kit(), doc = api.doc();
    kit().saveLayers();
    if (doc.coast && doc.coast.edited && !confirm('Replace the shore you edited by hand? Undo brings your edits back.')) {
      Object.assign(setup(doc), Co.settings(doc.coast));
      redraw();
      return;
    }
    if (!usable(doc) || (key === 'detail' && needsFiner(doc))) {
      readAndApply({ force: true });
    } else {
      applyFromRaw(doc, got.raw);
    }
  }

  let statusEls = [];
  function status() {
    statusEls = statusEls.filter((e) => e.isConnected);
    const t = job ? (job.total ? `Loading shorelines: ${job.done} of ${job.total} tiles…` : 'Loading shorelines…') : '';
    for (const e of statusEls) e.textContent = t;
  }
  function redraw() { rev++; const k = kit(); k.build(); k.api.drawView(); }

  /* ---------- the card ---------- */
  function fill(body) {
    const { api, isCamp } = kit(), { el, row } = api, doc = api.doc(), L = setup(doc), c = doc.coast, camp = isCamp();
    const inland = !c && usable(doc) && !Co.build(doc, got.raw, L.detail, { align: L.align, share: L.share }).rings.length;

    if (inland && !job) {
      body.append(el('p', { className: 'help', textContent: 'No sea or ocean coast falls inside this map area.' }));
      return;
    }

    // Use real shorelines toggle
    body.append(MM.ui.toggle('Use real shorelines', !!c, (on) => {
      if (!on) removeNow();
      else if (usable(doc)) applyFromRaw(doc, got.raw);
      else readAndApply({ force: true });
    }, { title: 'Draw the real sea and ocean coast from OpenStreetMap' }));

    if (job) {
      const st = el('p', { className: 'help' });
      statusEls.push(st);
      body.append(st, MM.ui.buttons(MM.ui.button('Stop', () => { if (job) { job.ac.abort(); job = null; redraw(); } })));
      status();
      return;
    }
    if (err) body.append(el('p', { className: 'help warn', textContent: err }));
    if (!c) return;

    if (c.edited) {
      body.append(el('p', { className: 'help', textContent: 'Edited by hand on the map. Changing a setting below replaces hand edits (asks first).' }));
    }

    if (!camp) {
      body.append(row('Alignment', MM.ui.segments(L.align, [
        { value: 'natural', label: 'Natural', title: 'True shore, cutting across hexes' },
        { value: 'guided', label: 'Guided', title: 'Drawn gently towards nearby hex edges' },
        { value: 'hex', label: 'Hex', title: 'Only along hex edges' },
      ], { onPick: (v) => { L.align = v; directChange('align'); }, ariaLabel: 'Shoreline alignment' })));
    }

    const d0 = L.detail, v0 = toV(d0);
    let pos = v0;
    const slider = MM.ui.slider(v0, {
      min: 0, max: 100, step: 1, label: 'Shoreline detail',
      format: (v) => Co.detailName(v === v0 ? d0 : fromV(v)),
      onInput: (v) => { pos = v; },
      onCommit: (v) => { pos = v; L.detail = v === v0 ? d0 : fromV(v); directChange('detail'); },
    });
    body.append(row('Detail', slider));

    if (!camp) {
      body.append(row('Water hexes', MM.ui.segments(L.share, [
        { value: 0.25, label: '25%', title: 'At least a quarter sea' },
        { value: 0.5, label: '50%', title: 'Over half sea' },
        { value: 0.75, label: '75%', title: 'Three quarters sea' },
      ], { onPick: (v) => { L.share = v; directChange('share'); }, ariaLabel: 'Sea share for water hexes' })));

      body.append(row('Sync hexes', MM.ui.segments(L.hexRule, [
        { value: 'clear', label: 'Keep edits', title: 'Paint water hexes, preserve hand-painted terrain' },
        { value: 'all', label: 'All', title: 'Paint water on every qualifying hex' },
        { value: 'none', label: 'Off', title: 'Draw shore only, leave hexes unchanged' },
      ], { onPick: (v) => { L.hexRule = v; directChange('hexRule'); }, ariaLabel: 'Sync water hexes' })));
    }

    // Hand-editing button
    const editing = !!(api.coastEditing && api.coastEditing());
    body.append(MM.ui.buttons(
      api.editCoast && MM.ui.button(editing ? 'Done editing' : 'Edit on map', () => api.editCoast(!editing), {
        tone: editing ? 'primary' : undefined, pressed: editing,
        title: 'Drag shoreline points, double-click to add, Del to remove',
      }),
      !camp && c.edited && MM.ui.button('Match water hexes', () => resyncNow(), {
        title: 'Update water hexes to follow your edited shore',
      })
    ));
  }

  function resyncNow() {
    const { api } = kit(), doc = api.doc();
    if (!doc.coast) return;
    api.snapshot();
    const n = Co.Edit.resync(doc).length;
    api.dropSnapshotIfUnchanged();
    api.changed();
    api.flash(n ? `${plural(n, 'hex', 'hexes')} updated to match the shore.` : 'Water hexes already match the shore.');
    redraw();
  }
  function edited(doc) { if (doc && doc.coast) seenCoast = doc.coast.id; rev++; }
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

  function adopt(doc, raw) { got = { key: groundKey(doc), raw }; if (doc.coast) seenCoast = doc.coast.id; rev++; }

  /* ---------- Extend map ---------- */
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

  prefs();
  MM.GeoPanel.addCard({
    id: 'coast', title: 'Shorelines', after: 'cover',
    show: (doc) => MM.Kinds.of(doc) !== 'area',
    summary, fill,
    key: () => rev + '|' + (got ? got.key : ''),
  });
  MM.CoastPanel = {
    extend, applyExtend, read: readAndApply, fetchRaw, applyBatch, adopt, fields, prefs, edited, resync: resyncNow,
    save: () => kit().saveLayers(),
  };
})();
