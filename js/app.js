/* Editor: viewport, tools, panels, undo, persistence, export. */
(async function () {
  const MM = window.MM;
  const $ = (s) => document.querySelector(s);
  const RAD = Math.PI / 180;
  const history = MM.createHistory();
  const home = $('#home');

  /* ---------- state ---------- */
  let doc;
  window.addEventListener('trace-storage-error', () => {
    alert('The trace image is available only in this tab. Choose Save and include the image before closing.');
  });
  const saveState = $('#saveState');
  let collapseSave;
  function showSaveStatus(text) {
    const status = $('#draftStatus');
    if (status.textContent === text) return;
    const wasSaving = saveState.dataset.state === 'saving';
    clearTimeout(collapseSave);
    status.textContent = text;
    const saved = text === 'Saved in this browser';
    const saving = text === 'Saving…';
    const detail = saved && wasSaving ? text + ' at ' + new Date().toLocaleTimeString() : text;
    saveState.title = detail;
    saveState.setAttribute('aria-label', detail + '. Project save options');
    $('#saveInfo').textContent = detail;
    saveState.dataset.state = saved ? 'saved' : saving ? 'saving' : 'error';
    saveState.querySelector('span').textContent = saved ? 'Saved' :
      text === 'Unsaved changes' ? 'Unable to save' : text;
    saveState.classList.toggle('expanded', !saved || wasSaving);
    if (saved && wasSaving) {
      collapseSave = setTimeout(() => saveState.classList.remove('expanded'), 1500);
    }
  }
  const previews = MM.createPreviews();
  let docEditRev = 0, renderedEditRev = -1, renderedFontsReady = false, fontsReady = false;
  let homeDraftRender = null, savedDraftPreview = null;
  const drafts = MM.createDrafts(() => localStorage, () => doc, message => {
    $('#draftMessage').textContent = message;
    $('#draftWarning').hidden = !message;
    $('#downloadOriginal').hidden = !drafts.raw();
    $('#resumeDraft').hidden = !drafts.canRecover;
  }, showSaveStatus, undefined, () => syncDraftPreview());
  const [initialLoaded] = await Promise.all([
    drafts.load(MM.Files.readMap),
    previews.warm(['draft', 'example:rivoli', 'example:staff', 'example:operational']),
  ]);
  let initial = initialLoaded;
  let hasMap = !!initial;
  const S = {
    tool: 'select', level: 2, terrain: 'forest', brush: 0,
    snapWorks: false, worksSmooth: false,
    shiftKey: false,    // Shift held: the Road and River tools snap (js/path-snap.js)
    sel: null,          // {type:'town'|'house'|'label'|'marker'|'road'|'river'|'work'|'fort'|'townLabel'|'field', obj, vi?}
    fortNew: { shape: 'bastion', sides: 4, ravelins: false },
    fieldNew: { tint: 'yellow', tintStrength: 1, texture: 'lines', angle: 30, thickness: 0.6, strength: 0.5 }, // settings for the next field
    riverNew: { size: 0.1, canal: false, taperStart: false, taperEnd: false }, // size, canal and tapers for the next river
    bigNew: { mode: 'path', width: 2 }, // next Big river: 'path' (centre line + width), 'outline' (banks) or 'island'
    dragGroup: null,    // field / big-river corners being dragged together (excluded from snapping)
    drawing: null,      // {type:'road'|'river'|'works'|'field', pts:[]}
    hover: null,        // map coords
    view: { x: 0, y: 0, z: 0.5 },
    rendered: null, previewK: 0.5,
    painting: null,     // a brush stroke in progress: {keys: hexes it changed, last: [q, r] under the mouse}
    traceImg: null,     // {id, bmp?, missing?} decoded trace image for doc.trace
    align: null,        // two-point alignment in progress: {img:[], map:[]}
    production: false,  // production preview: the sheet as it exports, no editing guides
    space: null,        // id of the reserved space being edited (Map tab, Layout), marked in the view
    exclude: { mode: 'exclude', shape: 'brush' }, // Exclude hexes tool: exclude / restore, by brush or rectangle
  };

  let canvasEdit = false;
  const canvas = $('#view'), vctx = canvas.getContext('2d');
  // the browser may wipe the view under memory pressure (a large export); draw it again when it gives it back
  canvas.addEventListener('contextrestored', () => drawView());
  const isPath = (t) => t === 'road' || t === 'river' || t === 'work';
  const PATH_LIST = { road: () => doc.roads, river: () => doc.rivers, works: () => doc.works, work: () => doc.works };
  // closed outlines edited by their corners: field parcels and big rivers (with islands)
  const isPoly = (t) => t === 'field' || t === 'bigriver';
  const POLY_LIST = { field: () => doc.parcels, bigriver: () => doc.bigRivers };
  // a big river drawn from its centre path is an open line while drawing
  const closesOnFirst = (t) => isPoly(t) && !(t === 'bigriver' && S.bigNew.mode === 'path');

  /* ---------- tools ---------- */
  // Tabler Icons (js/icons.js), plus bespoke bigriver and works cartography icons
  const TOOL_ICON = {
    select: 'pointer',
    elev: 'mountain',
    terrain: 'trees',
    road: 'route',
    river: 'ripple',
    works: 'works',
    fort: 'building-castle',
    town: 'buildings',
    house: 'home',
    label: 'letter-t',
    marker: 'hexagon-letter-a',
    bigriver: 'bigriver',
    crossing: 'building-bridge-2',
    field: 'polygon',
    trace: 'photo-edit',
    key: 'map-pin',
    exclude: 'hexagon-off',
  };
  // tools in rail order; groups are separated by a divider
  const TOOL_GROUPS = [
    [['select', 'Select / move (V)', 'V']],
    [['elev', 'Elevation brush (E)', 'E'], ['terrain', 'Terrain brush (T)', 'T'], ['field', 'Draw field (G)', 'G']],
    [['road', 'Draw road or railroad (R)', 'R'], ['river', 'Draw river (I)', 'I'], ['bigriver', 'Draw big river (N)', 'N'], ['crossing', 'Place bridge or ford (X)', 'X']],
    [['town', 'Place settlement (H)', 'H'], ['house', 'Place building (U)', 'U'], ['fort', 'Place fort (B)', 'B'], ['works', 'Draw entrenchment (W)', 'W']],
    [['label', 'Place label (L)', 'L'], ['marker', 'Annotations (M)', 'M'], ['key', 'Place key place (K)', 'K']],
    [['exclude', 'Exclude hexes (C)', 'C'], ['trace', 'Adjust trace image (A)', 'A']],
  ];
  const TOOLS = TOOL_GROUPS.flat();
  // full explanation per tool, shown in the shortcuts popover
  const HINTS_FULL = {
    select: 'Click to select; drag to move. Drag road/river points. Double-click a path to add a point. <b>Del</b> removes. Middle-drag or <b>Space</b>+drag pans, wheel zooms. A sea shore is edited in its own mode: <b>Edit shoreline</b> here or in the World tab\'s Shorelines card.',
    elev: 'Paint elevation level (keys <b>0–5</b>). Right-click paints level 0.',
    terrain: 'Paint terrain (keys <b>1–5</b>). Right-click clears terrain.',
    road: 'Click to add free points, double-click / <b>Enter</b> / right-click to finish, <b>Backspace</b> takes back the last click, <b>Esc</b> cancel. <b>Shift</b>-click snaps to the middle of a hex (on an area map, of an area) and routes the road there through the hexes or areas between, round water and rough ground; mix free and Shift-clicks in one road. Free points snap to other roads &amp; villages (hold <b>Alt</b> to disable); <b>Shift</b>-drag a point to snap it. Railroads create railroad bridges across water by default.',
    river: 'Click to add free points, double-click / <b>Enter</b> / right-click to finish. <b>Shift</b>-click snaps to a hex corner (on an area map, to the border between two areas); from one Shift-click to the next the river follows the hex edges or the borders as drawn. Pick a size (brook, stream, river, broad river, or any width) and whether it narrows at its source or at its end (a dead-end backwater). A river that runs into another river, a big river or a lake joins it without a seam. Bridges appear where roads cross.',
    bigriver: 'For rivers too wide for a line (the Danube at Aspern). <b>Path</b> (the default): click along the middle of the river, set the width and press <b>Enter</b>; it becomes water that wide with corners on both banks to drag into shape, and the path stays as its main current for the flow streaks. <b>Outline</b>: click the corners of the water\'s outline round both banks and close it on the first corner (or double-click / <b>Enter</b>). Switch to <b>Island</b> and draw outlines inside it for islands; paint woods on them with the Terrain brush. Drag corners to move a bank, double-click an edge to add one, <b>Del</b> removes the selected corner. Flow streaks cover the whole big river.',
    crossing: 'Click a river to place a crossing, or click an automatic bridge to change its kind (bridge, ford or railroad bridge). Drag to move a placed crossing, or press <b>Del</b> to remove it.',
    works: 'Click to add points of an entrenchment, double-click / <b>Enter</b> / right-click to finish. Ditch ticks face the front: select the line and use <b>Flip side</b>. Roads cut a gap through it.',
    field: 'Click to add the corners of a field; click the first corner, double-click or press <b>Enter</b> to close it. Corners snap to roads, rivers and other fields\' corners (hold <b>Alt</b> to place freely). Select a field to set its tint, texture, angle, thickness and strength. Dragging a corner moves the matching corner of neighbouring fields too; <b>Alt</b>+drag pulls it free.',
    fort: 'Click to place a fort. Select it to change its shape, sides, size and rotation. Roads crossing its walls get a gate bridge.',
    town: 'Click to place a settlement (Village, Town or City). Free-placed in every style; in Operational, Towns and Cities fill their containing hex.',
    house: 'Click to place a lone building (farm or house, no label). Within about half a hex of a road it sits on the road edge on that side and turns with the road, also when the road is edited later. Select it to change shape (block, pair, L, U courtyard), size and rotation; drag to move, <b>Del</b> removes.',
    label: 'Click to place a text label.',
    marker: 'Click to stamp symbols or drag to draw lines and areas. Esc to finish.',
    trace: 'Drag to move the trace image. Drag a corner to scale and rotate (<b>Shift</b>: scale only). <b>Shift</b>+wheel scales, <b>Alt</b>+wheel rotates, arrow keys nudge. <b>O</b> shows / hides it.',
    exclude: 'Leave hexes off the board (for a production sheet). Paint over hexes to exclude them, right-drag (or pick <b>Restore</b>) to bring them back; <b>Rectangle</b> picks every hex whose centre is in the box you drag. Nothing under them is deleted. The Map tab\'s Layout section sets how they print (blank or with their outline) and clears them all.',
    key: 'On an Area map, click to mark a place that must get an area of its own (a village, a hilltop, a bridge). The areas are made round the key places the next time you make them (Map tab). Drag to move, <b>Del</b> removes.',
  };

  const available = id => MM.Kinds.hasTool(doc, id) && (id !== 'trace' || !!doc.trace);
  function buildToolbar() {
    const nav = $('#tools');
    nav.replaceChildren();
    for (const group of TOOL_GROUPS) {
      const tools = group.filter(([id]) => available(id));
      if (!tools.length) continue;
      if (nav.childElementCount) nav.append(el('div', { className: 'sep' }));
      for (const [id, title] of tools) {
        const button = el('button', { title, innerHTML: MM.Icons.svg(TOOL_ICON[id]) });
        button.setAttribute('aria-label', title);
        button.dataset.tool = id;
        // Leave Space available for panning after a pointer selection.
        button.onmousedown = e => { if (!e.button) e.preventDefault(); };
        button.onclick = () => setTool(id);
        nav.append(button);
      }
    }
    updateToolbar();
  }
  function updateToolbar() {
    for (const button of document.querySelectorAll('#tools button')) {
      const active = button.dataset.tool === S.tool;
      setPressed(button, active);
      if (active) button.scrollIntoView({ block: 'nearest' });
    }
  }

  /* ---------- shortcuts popover ---------- */
  function buildHelp() {
    const k = (s) => s.split(' ').map((x) => `<kbd>${x}</kbd>`).join(' ');
    const general = [
      ['Pan', 'Middle-drag or ' + k('Space') + ' + drag'], ['Zoom', 'Wheel'], ['Fit map', k('F')],
      ['Undo / redo', k('Ctrl+Z') + ' / ' + k('Ctrl+Y')], ['Save', k('Ctrl+S')],
      ['Delete selection', k('Del')], ['Deselect / cancel', k('Esc')],
      ['Brush size', k('[') + ' ' + k(']')], ['Trace image on / off', k('O')],
    ];
    let html = '<h3>Shortcuts</h3><table>';
    for (const [a, b] of general) html += `<tr><td>${a}</td><td>${b}</td></tr>`;
    html += '</table><h3>Tools</h3><table>';
    for (const [id, title, key] of TOOLS) html += `<tr><td>${k(key)}&nbsp; ${title.replace(/ \(.\)/, '')}</td><td>${HINTS_FULL[id]}</td></tr>`;
    html += '</table>';
    $('#helpPop').innerHTML = html;
  }
  function toggleHelp(force) {
    const p = $('#helpPop');
    p.hidden = force !== undefined ? !force : !p.hidden;
  }
  // each kind of map has its own tools (js/kinds.js)
  const campaign = () => MM.Campaign.isCampaign(doc);
  const areaMap = () => MM.Kinds.of(doc) === 'area';
  const graphView = () => !!(doc && campaign() && MM.NetworkPanel && MM.NetworkPanel.graphOn());
  function syncTools() {
    buildToolbar();
    if (!available(S.tool)) setTool('select');
  }
  // a campaign map's roads run between its towns
  const hintFor = (t) => (doc && campaign() && t === 'road' ? 'Click a town, then along the way, and finish on another town · <b>Enter</b> finishes' : HINTS[t]);
  /* ---------- campaign maps: editing the network by hand (the rules are in js/campaign.js) ---------- */
  const C = MM.Campaign;
  /* ---------- Shift snapping for the Road and River tools (js/path-snap.js) ---------- */
  const PS = MM.PathSnap;
  const shiftSnaps = (t) => !!PS.mode(doc, t);
  // what a click at p adds to the line being drawn (remembered while the mouse moves over the same spot)
  let planMemo = { key: null, res: null };
  function planClick(d, p, shift, alt) {
    const snap = shift && shiftSnaps(d.type), free = (q) => snapPoint(q, d.type, alt);
    const to = snap && !PS.ready(doc, d.type) ? PS.target(doc, d.type, p) : null;
    const key = JSON.stringify([docEditRev, d.type, d.pts.length, d.pts[d.pts.length - 1], d.at, snap, alt, to || p]);
    if (planMemo.key !== key || planMemo.doc !== doc) planMemo = { key, doc, res: Object.assign(PS.plan(doc, d, p, snap, free), { to }) };
    return planMemo.res;
  }
  // the points' names where the map draws them, with their boxes (for picking and dragging them)
  function netNames() {
    const font = MM.Kinds.lookFor(doc).labelFont(doc.style), d = font === doc.style.labelFont ? doc : Object.assign({}, doc, { style: Object.assign({}, doc.style, { labelFont: font }) });
    const roads = MM.densePaths(doc).roads.filter((r) => r.ref.net).map((r) => r.pts);
    const measure = (text, font, sp) => { vctx.save(); vctx.font = font; if ('letterSpacing' in vctx) vctx.letterSpacing = sp + 'px'; const w = vctx.measureText(text).width; vctx.restore(); return w; };
    return C.placeNames(d, roads, measure).map((l) => { const w = measure(l.text, l.font, l.spacing), h = l.size * 0.8; return Object.assign(l, { x0: l.x, x1: l.x + w, y0: l.y - h / 2, y1: l.y + h / 2 }); });
  }
  /* After an edit that changes which points and roads there are: generate the network again (the snapshot is taken
     before the edit), then select sel ({ type: 'point' | 'road', id }) again if it is still there. */
  async function campaignRegen(sel) {
    $('#busy').hidden = false;
    $('#busy').textContent = 'Generating the network…';
    try {
      await MM.NetworkPanel.regenerate();
    } catch (e) {
      const prev = history.rollback(); updateHistory();
      if (prev) setDoc(prev, true);
      $('#busy').hidden = true; $('#busy').textContent = 'Rendering…';
      alert('Could not generate the network: ' + e.message);
      return;
    }
    $('#busy').textContent = 'Rendering…';
    dropSnapshotIfUnchanged();
    S.sel = null;
    if (sel && sel.type === 'point') { const n = C.nodeById(doc, sel.id); if (n) S.sel = { type: 'point', obj: n }; }
    if (sel && sel.type === 'road') { const r = C.roadById(doc, sel.id); if (r) S.sel = { type: 'road', obj: r }; }
    buildSelection();
    changed();
    MM.GeoPanel.build();
  }
  // after an edit of the graph (graph view): the graph, the card and the panel follow; the map stays paused
  function graphEdited() {
    MM.NetworkPanel.touch();
    saveSoon();
    buildSelection();
    MM.GeoPanel.build();
    drawView();
  }
  // a network road's point let go: a middle one reshapes the road; an end dropped on another town joins it there
  function netVertexDone(dr) {
    const r = dr.hit.obj, vi = dr.hit.vi, e = C.edgeById(doc, r.id), last = r.pts.length - 1;
    if (!e) return;
    if (vi !== 0 && vi !== last) { C.reshaped(doc, r.id); dropSnapshotIfUnchanged(); buildSelection(); return; }
    const fromId = vi === 0 ? e.a : e.b, otherId = vi === 0 ? e.b : e.a, from = C.nodeById(doc, fromId), p = r.pts[vi];
    const to = C.pointAt(doc, p[0], p[1], 12 / S.view.z);
    const back = (msg) => { r.pts[vi] = [from.x, from.y]; dropSnapshotIfUnchanged(); requestRender(); buildSelection(); if (msg) flash(msg); };
    if (!to || to.id === fromId) return back(to ? '' : 'A road\'s end stays on a town: drop it on another town to join the road there.');
    if (to.id === otherId || C.edgeById(doc, 'c' + C.linkKey(to.id, otherId))) return back(`${to.name} and ${C.nodeById(doc, otherId).name} already have a road.`);
    const id = C.reconnect(doc, r.id, fromId, to.id);
    campaignRegen({ type: 'road', id });
  }

  // a message in the hint line for a few seconds
  function flash(html) {
    $('#hint').innerHTML = html;
    clearTimeout(flash.t);
    flash.t = setTimeout(() => { $('#hint').textContent = ''; }, 5000);
  }
  function setTool(t) {
    if (t === 'trace' && !doc.trace) { loadTraceDialog(); return; }
    if (doc && !available(t)) return;
    if (t !== 'select' && graphView()) { flash('Graph view: only towns and roads of the graph can be changed. Switch the Network card back to <b>Map</b> for the other tools.'); return; }
    if (S.drawing) finishPath();
    // picking a drawing tool swaps the panel from the selected object to that tool's options
    if (t !== 'select' && S.sel) { S.sel = null; buildSelection(); }
    if (drag?.kind === 'spaceBox' || drag?.kind === 'cutArea') drag = null;
    S.reserve = false;
    S.cutArea = null;
    S.tool = t;
    syncLayoutTools();
    updateToolbar();
    if (t !== 'trace') S.align = null;
    if (!S.align) $('#hint').textContent = '';
    buildToolOptions();
    if (t === 'trace') { setTab('map'); $('#traceSection').scrollIntoView({ block: 'nearest' }); }
    else if (!$('#toolOptions').hidden) setTab('edit');
    drawView();
  }

  /* ---------- side panel tabs ---------- */
  const TAB_KEY = 'hexmap-atelier-tab';
  const tabs = [...document.querySelectorAll('#tabs button')];
  function setTab(name) {
    if (!tabs.some(b => b.dataset.tab === name)) name = 'edit';
    for (const b of tabs) {
      const selected = b.dataset.tab === name;
      b.classList.toggle('active', selected);
      b.setAttribute('aria-selected', String(selected));
      b.tabIndex = selected ? 0 : -1;
      $('#tab-' + b.dataset.tab).hidden = !selected;
    }
    try { localStorage.setItem(TAB_KEY, name); } catch (e) { /* private mode */ }
  }
  $('#tabs').addEventListener('keydown', e => {
    const i = tabs.indexOf(e.target);
    if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const next = { ArrowLeft: (i + tabs.length - 1) % tabs.length, ArrowRight: (i + 1) % tabs.length,
      Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    setTab(tabs[next].dataset.tab);
    MM.analytics?.event('panel-open', doc, { panel: tabs[next].dataset.tab }, tabs[next].dataset.tab);
    tabs[next].focus();
  });
  // the Edit tab shows either the selected object or the current tool's options, never both
  function updateEditEmpty() {
    const opts = $('#toolOptions'), world = $('#toolWorld');
    opts.hidden = !!S.sel || !opts.dataset.has;
    world.hidden = !!S.sel || !world.dataset.has;
    $('#editEmpty').hidden = !($('#selection').hidden && opts.hidden);
  }

  /* ---------- popup menus ---------- */
  // items: [label, action, shortcut?] or '-' for a divider
  function openMenu(anchor, items) {
    closeMenu();
    const m = el('div', { className: 'menu', role: 'menu' });
    for (const it of items) {
      if (it === '-') { m.append(el('div', { className: 'sep' })); continue; }
      const [label, action, key] = it;
      const b = el('button', { role: 'menuitem', innerHTML: `<span>${label}</span>${key ? `<kbd>${key}</kbd>` : ''}` }, { click: () => { closeMenu(); action(); } });
      m.append(b);
    }
    document.body.append(m);
    const ref = anchor.id === 'btnMenu' ? $('#brandbar') : anchor;
    const r = ref.getBoundingClientRect();
    m.style.top = r.bottom + (anchor.id === 'btnMenu' ? 6 : 4) + 'px';
    m.style.left = Math.min(r.left, innerWidth - m.offsetWidth - 8) + 'px';
    anchor.classList.add('open');
    openMenu.cur = { m, anchor };
  }
  function closeMenu() {
    const c = openMenu.cur;
    if (!c) return;
    c.m.remove(); c.anchor.classList.remove('open');
    openMenu.cur = null;
  }
  document.addEventListener('mousedown', (e) => {
    const c = openMenu.cur;
    if (c && !c.m.contains(e.target) && !c.anchor.contains(e.target)) closeMenu();
  });
  function menuButton(btn, items) {
    btn.addEventListener('click', () => (openMenu.cur && openMenu.cur.anchor === btn ? closeMenu() : openMenu(btn, typeof items === 'function' ? items() : items)));
  }

  /* ---------- document lifecycle ---------- */
  function setDoc(d, keepView, traceOnly) {
    S.reserve = false; layoutPreview = null;
    canvas.classList.remove('placingSpace');
    const replacing = !!doc;
    areaJob?.abort();
    clearTimeout(softTimer);
    softOpen = false;
    doc = d;
    areaStatsMemo = null;
    S.sel = null; S.drawing = null; S.align = null;
    $('#hint').textContent = '';
    buildMapForm(); buildStyleForm(); buildSelection(); buildToolOptions(); buildTraceForm();
    syncTools();
    syncTraceImage();
    updateExportOptions();
    if (!keepView) fitView();
    if (!traceOnly) { homeDraftRender = null; savedDraftPreview = null; }
    if (replacing) saveSoon(traceOnly);
    cancelRefine();
    // undo / redo (keepView) is answered like an edit; a newly opened map renders straight at full quality
    if (traceOnly) drawView(); else if (keepView) requestRender(); else requestFullRender();
  }
  function updateHistory() {
    $('#btnUndo').disabled = !history.depth;
    $('#btnRedo').disabled = !history.canRedo;
  }
  const snapshot = () => { MM.analytics?.checkpoint(); history.snapshot(doc); updateHistory(); };
  const dropSnapshotIfUnchanged = () => { history.discardUnchanged(doc); updateHistory(); };
  function restore(step) {
    const coastMode = coastEditing();
    if (step) setDoc(step.doc, true, step.viewOnly);
    // undo / redo while editing the shore stays in the Shoreline mode (the restored map has its own rings)
    if (step && coastMode && doc.coast) { S.sel = { type: 'coast', obj: doc.coast, ri: -1, vi: -1, add: false }; buildSelection(); drawView(); }
    updateHistory();
  }
  const undo = () => restore(history.undo(doc));
  const redo = () => restore(history.redo(doc));

  function saveSoon(viewOnly) {
    if (!viewOnly) docEditRev++;
    drafts.schedule();
  }
  const draftMatchesDisk = () => !drafts.unsaved && !drafts.blocked && !!drafts.raw();
  const draftPreviewSig = () => (draftMatchesDisk() ? previews.hash(drafts.raw()) : null);
  const draftInstantMeta = (sig, ready) => ({
    slot: 'draft',
    sig,
    hasMap: true,
    name: 'Current map',
    type: 'In progress · ' + MM.Kinds.names[MM.Kinds.of(doc)],
    fontsReady: !!ready,
  });
  function syncDraftPreview() {
    if (S.live || refinePending) return; // a quick draft pass waiting for its full-quality refinement
    const sig = draftPreviewSig();
    if (!sig) return;
    let source = null, ready = false;
    if (S.rendered && renderedEditRev === docEditRev) {
      source = S.rendered;
      ready = renderedFontsReady;
    } else if (homeDraftRender && homeDraftRender.rev === docEditRev) {
      source = homeDraftRender.canvas;
      ready = homeDraftRender.fontsReady;
    }
    if (!source) return;
    const existing = previews.peek('draft', sig);
    if (existing && (existing.fontsReady || !ready)) {
      savedDraftPreview = { sig, fontsReady: existing.fontsReady };
      previews.saveInstantFromBlob(draftInstantMeta(sig, existing.fontsReady), existing.blob);
      return;
    }
    if (savedDraftPreview && savedDraftPreview.sig === sig && (savedDraftPreview.fontsReady || !ready)) return;
    savedDraftPreview = { sig, fontsReady: ready };
    previews.saveInstant(draftInstantMeta(sig, ready), source);
    previews.saveCanvas('draft', sig, source, { fontsReady: ready });
  }
  $('#downloadDraft').onclick = () => saveJSON();
  $('#resumeDraft').onclick = () => {
    if (confirm('Replace the unreadable draft with this map and resume autosaving? Download the original first if you need to keep it.')) drafts.recover();
  };
  $('#downloadOriginal').onclick = () => {
    if (drafts.raw()) download(new Blob([drafts.raw()], { type: 'application/json' }), 'original-draft.json');
  };
  window.addEventListener('pagehide', drafts.flush);
  document.addEventListener('visibilitychange', () => { if (document.hidden) drafts.flush(); });
  window.addEventListener('beforeunload', e => {
    drafts.flush();
    if (drafts.unsaved) { e.preventDefault(); e.returnValue = true; }
  });
  function changed(terrainOnlyLight) {
    MM.analytics?.edit(doc, canvasEdit ? S.tool : null);
    requestRender(terrainOnlyLight);
    saveSoon();
    MM.GeoPanel.touched();
  }
  // dragging a road / river / works node: a full map render takes far longer than a mouse move, so while the
  // drag lasts only the view redraws (with a live preview of the path) and the map catches up when the mouse rests
  // villages and labels likewise: the view draws a quick stand-in (buildings, name) at the new place.
  // A village never re-renders mid-drag, even when the mouse rests: it can be moved aside, looked at and moved
  // on, and the map is drawn once, on drop (the old place stays on the map underneath until then).
  let liveTimer = null;
  function liveChanged(obj, kind = 'path') {
    if (!S.live || S.live.obj !== obj) S.live = { kind, obj, dense: kind === 'town' ? MM.densePaths(doc) : null };
    drawView();
    saveSoon();
    clearTimeout(liveTimer);
    if (kind !== 'town' && kind !== 'point' && kind !== 'pointLabel') liveTimer = setTimeout(requestRender, 180);
  }
  function liveDone() {
    clearTimeout(liveTimer);
    S.live = null;
    requestRender();
  }
  // the trace image is drawn live on the view canvas, so changing it never re-renders the map
  function traceChanged() { saveSoon(true); drawView(); }
  // one undo step for a burst of wheel / arrow-key adjustments
  let softTimer = null, softOpen = false;
  function softSnapshot() {
    if (!softOpen) { snapshot(); softOpen = true; }
    clearTimeout(softTimer);
    softTimer = setTimeout(() => { softOpen = false; dropSnapshotIfUnchanged(); buildTraceForm(); }, 500);
  }

  /* ---------- rendering ---------- */
  // Above draft quality an edit is answered by a quick pass at DRAFT_K, and interactive edits pass fast: true
  // so coupled cross-layer effects settle in a background pass at S.previewK once edits rest for RECONCILE_MS.
  // A quality change or a new map renders straight at S.previewK with fast: false.
  const DRAFT_K = 0.5, RECONCILE_MS = 280;
  let renderQueued = false, rendering = false, wantFull = false, refineTimer = null, refinePending = false;
  function cancelRefine() {
    clearTimeout(refineTimer);
    refineTimer = null;
    refinePending = false;
  }
  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    $('#busy').hidden = false;
    requestAnimationFrame(() => setTimeout(doRender, 0));
  }
  function requestRender() { cancelRefine(); wantFull = false; queueRender(); }
  function requestFullRender() { cancelRefine(); wantFull = true; queueRender(); }
  function doRender() {
    renderQueued = false;
    if (!home.hidden) {
      cancelRefine();
      if (homeTarget && homeTarget.needsRender) paintHome();
      $('#busy').hidden = true;
      return;
    }
    if (rendering) return;
    // a campaign map in graph view is not painted; one whose roads were left straight there gets their shapes first
    if (campaign() && MM.NetworkPanel) {
      if (MM.NetworkPanel.graphOn()) { $('#busy').hidden = true; drawView(); return; }
      if (doc.network && doc.network.unshaped) { $('#busy').textContent = 'Drawing the roads…'; MM.NetworkPanel.finish(); return; }
    }
    rendering = true;
    // hex edits only redraw the terrain around the touched hexes (each quality keeps its own terrain cache)
    const fast = !wantFull;
    const draft = fast && S.previewK > DRAFT_K;
    wantFull = false;
    clearTimeout(refineTimer);
    refineTimer = null;
    const k = draft ? DRAFT_K : S.previewK, rev = docEditRev, fonts = fontsReady;
    let needsReconcile = false;
    try {
      S.rendered = MM.renderMap(doc, k, { fast });
      paintSheetOverview();
      renderRev++;
      renderedEditRev = rev;
      renderedFontsReady = fonts;
      const st = S.rendered.stats || {};
      needsReconcile = !!(st.stale || draft);
      $('#renderInfo').textContent = '';
      const modeTag = st.mode === 'partial' ? ' (patch)' : st.mode === 'fast' ? ' (fast)' : '';
      $('#previewQ').title = `Preview quality (export is always full quality)
Preview ${S.rendered.width}×${S.rendered.height}px · terrain ${(st.terrain || 0).toFixed(0)}ms${modeTag} · total ${(st.total || 0).toFixed(0)}ms`;
    } catch (e) {
      console.error(e);
      $('#renderInfo').textContent = 'Render error: ' + e.message;
    }
    rendering = false;
    refinePending = needsReconcile;
    if (needsReconcile) {
      refineTimer = setTimeout(() => { refineTimer = null; wantFull = true; queueRender(); }, RECONCILE_MS);
    }
    $('#busy').hidden = !renderQueued;
    drawView();
    if (!needsReconcile) syncDraftPreview();
  }

  const compact = matchMedia('(max-width: 900px)');
  const panel = $('#panel'), panelButton = $('#btnPanel');
  let fitted = true;
  const actualButton = $('#btnActual'), scaleDialog = $('#scaleDialog');
  const method = $('#scaleMethod'), diagonal = $('#scaleDiagonal');
  const percent = $('#scalePercent'), slider = $('#scaleSlider');
  const scaleKey = () => `hachure-print-scale:${screen.width}x${screen.height}@${window.devicePixelRatio}`;
  const screenScales = new Map();
  let activeScaleKey = null, activeScaleMethod = null;
  // Screen dimensions and the canvas viewport both use CSS pixels.
  const defaultPxPerMM = 96 / 25.4;
  const minZoom = 0.08, maxZoom = 8;
  const screenPixels = () => Math.hypot(screen.width, screen.height);
  function pxPerMM(settings) {
    if (settings.method === 'manual') return defaultPxPerMM * settings.percent / 100;
    if (settings.method === 'diagonal') return screenPixels() / (settings.diagonal * 25.4);
    return defaultPxPerMM;
  }
  function screenScale() {
    const key = scaleKey();
    if (screenScales.has(key)) return screenScales.get(key);
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      // Older versions saved the measured length of a 200 CSS pixel line.
      if (typeof saved === 'number' && saved >= 5 && saved <= 400)
        return { method: 'manual', percent: 200 / saved / defaultPxPerMM * 100 };
      if (saved?.method === 'manual' && saved.percent >= 11 && saved.percent <= 1058) return saved;
      if (saved?.method === 'diagonal' && saved.diagonal >= 1 && saved.diagonal <= 200) return saved;
    } catch { /* Storage may be disabled. */ }
    return { method: 'auto' };
  }
  function scaleSettings() {
    if (method.value === 'manual') return { method: 'manual', percent: percent.valueAsNumber };
    if (method.value === 'diagonal') return { method: 'diagonal', diagonal: diagonal.valueAsNumber };
    return { method: 'auto' };
  }
  function previewScale() {
    $('#scaleAuto').hidden = method.value !== 'auto';
    $('#scaleScreen').hidden = diagonal.disabled = method.value !== 'diagonal';
    $('#scaleManual').hidden = percent.disabled = method.value !== 'manual';
    const scale = pxPerMM(scaleSettings());
    const sample = $('#scaleSample');
    sample.hidden = !scaleDialog.querySelector('form').matches(':valid');
    if (sample.hidden) return;
    const length = [30, 20, 10, 5, 1].find(mm => mm * scale <= sample.clientWidth - 16);
    $('#scaleLine').style.width = length * scale + 'px';
    $('#scaleCaption').textContent = (method.value === 'manual' ? '' : '≈ ') + length + ' mm';
  }
  function setManualScale(settings) {
    percent.value = +(pxPerMM(settings) / defaultPxPerMM * 100).toFixed(3);
    slider.value = percent.value;
  }
  function calibrateScreen() {
    const inchesAtUnitZoom = screenPixels() / (25.4 * MM.PXMM);
    diagonal.min = Math.max(1, Math.ceil(10 * inchesAtUnitZoom / maxZoom) / 10);
    diagonal.max = Math.min(200, Math.floor(10 * inchesAtUnitZoom / minZoom) / 10);
    const settings = screenScale();
    method.value = settings.method;
    diagonal.value = settings.diagonal ?? '';
    setManualScale(settings);
    scaleDialog.showModal();
    previewScale();
  }
  method.onchange = () => {
    if (method.value === 'manual' && !diagonal.disabled && diagonal.validity.valid) {
      setManualScale({ method: 'diagonal', diagonal: diagonal.valueAsNumber });
    }
    previewScale();
  };
  diagonal.oninput = previewScale;
  slider.oninput = () => { percent.value = slider.value; previewScale(); };
  percent.oninput = () => { slider.value = percent.value; previewScale(); };
  function setActualMode(mode) {
    activeScaleMethod = mode;
    activeScaleKey = mode ? scaleKey() : null;
    actualButton.setAttribute('aria-pressed', String(!!mode));
    actualButton.title = mode ? 'Adjust print size' : 'Preview print size · Click again to adjust';
  }
  function showActualSize(settings) {
    zoomCenter(pxPerMM(settings) / MM.PXMM / S.view.z, settings.method);
  }
  actualButton.onclick = () => activeScaleKey ? calibrateScreen() : showActualSize(screenScale());
  $('#scaleCancel').onclick = () => scaleDialog.close();
  scaleDialog.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const settings = scaleSettings(), key = scaleKey();
    screenScales.set(key, settings);
    try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* Keep it for this session. */ }
    scaleDialog.close();
    showActualSize(settings);
  };
  function showPanel(open) {
    panel.hidden = !open;
    panelButton.setAttribute('aria-expanded', String(open));
    panelButton.title = open ? 'Hide inspector' : 'Show inspector';
  }
  panelButton.onclick = () => {
    showPanel(panel.hidden);
    if (fitted) fitView();
  };
  let wasCompact = compact.matches;
  showPanel(!wasCompact);
  function resizeCanvas() {
    if (scaleDialog.open) previewScale();
    if (activeScaleKey && activeScaleKey !== scaleKey()) setActualMode(false);
    if (compact.matches !== wasCompact) {
      wasCompact = compact.matches;
      showPanel(!wasCompact);
    }
    const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    if (doc && fitted) fitView(); else drawView();
  }
  // fits the map into the part of the window between the floating tools and the side panel
  function fitView() {
    setActualMode(false);
    const r = canvas.getBoundingClientRect(), sh = MM.Layout.sheet(doc);
    const left = Math.max(0, $('#tools').getBoundingClientRect().right - r.left);
    const footer = $('#viewFooter').getBoundingClientRect();
    const top = $('#brandbar').getBoundingClientRect().bottom - r.top;
    // The footer follows the inspector edge, including when it is collapsed.
    const w = Math.max(1, footer.right - r.left - left);
    const h = Math.max(1, footer.top - r.top - top);
    const z = Math.min(w / sh.w, h / sh.h) * 0.94;
    fitted = true;
    S.view = { z, x: sh.x + sh.w / 2 - (left + w / 2) / z, y: sh.y + sh.h / 2 - (top + h / 2) / z };
    drawView();
  }
  const marginPx = () => ((doc.paper && doc.paper.margin) || 0) * MM.PXMM;
  const toMap = (sx, sy) => [sx / S.view.z + S.view.x, sy / S.view.z + S.view.y];

  /* The sheet as the view shows it (the background, the paper and the map, scaled to the view) is kept in a
     screen-sized canvas and only drawn again when the view or the map changes: the view is redrawn on every mouse
     move (cursor readouts, hover), and scaling the map with the best smoothing costs ~20 ms a frame once it fills
     the window, so zoomed in every move lagged. While the view is moving (wheel, pan) the map is scaled with
     cheaper smoothing, and once it rests for a moment it is drawn again at the best. */
  let layoutPreview = null;
  let sheetCache = null, settleTimer = null, renderRev = 0;
  function viewMoved() {
    fitted = false;
    S.viewMoving = true;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { S.viewMoving = false; drawView(); }, 180);
  }
  function drawSheet(ctx, z, dpr, board) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--desk').trim();
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * z, 0, 0, dpr * z, -S.view.x * dpr * z, -S.view.y * dpr * z);
    const m = marginPx(), sh = MM.Layout.sheet(board);
    ctx.shadowColor = getComputedStyle(document.documentElement).getPropertyValue('--shadow').trim();
    ctx.shadowBlur = 18;
    ctx.fillStyle = m || MM.Layout.active(board) ? MM.Layout.background(doc) : '#c9bf8a';
    ctx.fillRect(sh.x, sh.y, sh.w, sh.h);
    ctx.shadowBlur = 0;
    // a centred layout can slide part of the map area off the sheet: only the sheet shows
    ctx.save();
    ctx.beginPath(); ctx.rect(sh.x, sh.y, sh.w, sh.h); ctx.clip();
    ctx.fillStyle = '#c9bf8a'; ctx.fillRect(0, 0, doc.width, doc.height);
    // in a campaign map's graph view, the terrain alone (the network is drawn as a graph over it)
    const img = (graphView() && doc.style.look === 'watercolour' && MM.cachedTerrain && MM.cachedTerrain(S.previewK)) || S.rendered;
    if (img) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = S.viewMoving ? 'low' : 'high';
      ctx.drawImage(img, 0, 0, doc.width, doc.height);
    }
    ctx.restore();
  }
  function drawView() {
    if (!doc) return;
    const dpr = window.devicePixelRatio || 1, z = S.view.z, W = canvas.width, H = canvas.height;
    if (!W || !H) return;
    const zoomLabel = activeScaleMethod ? (activeScaleMethod === 'manual' ? '1:1' : '≈1:1') : Math.round(z * 100) + '%';
    if ($('#zoomLevel').textContent !== zoomLabel) $('#zoomLevel').textContent = zoomLabel;
    if (layoutPreview && !layoutPreview.owner.isConnected) layoutPreview = null;
    const board = layoutPreview?.board || doc;
    const sh = MM.Layout.sheet(board);
    const key = [S.view.x, S.view.y, z, dpr, W, H, doc.width, doc.height, sh.x, sh.y, MM.Layout.active(board), doc.paper.marginColor, renderRev, !!S.viewMoving, graphView()].join('|');
    if (!sheetCache || sheetCache.key !== key) {
      if (!sheetCache || sheetCache.canvas.width !== W || sheetCache.canvas.height !== H) sheetCache = { canvas: Object.assign(document.createElement('canvas'), { width: W, height: H }) };
      drawSheet(sheetCache.canvas.getContext('2d'), z, dpr, board);
      sheetCache.key = key;
    }
    vctx.setTransform(1, 0, 0, 1, 0, 0);
    vctx.drawImage(sheetCache.canvas, 0, 0);
    vctx.setTransform(dpr * z, 0, 0, dpr * z, -S.view.x * dpr * z, -S.view.y * dpr * z);
    // what goes on paper: the map (above), the trace image and the production layout, as export draws them
    // (the editor shows all of the trace image, to place it; on paper it stops at the map's edge)
    vctx.save();
    if (S.production) { vctx.beginPath(); vctx.rect(0, 0, doc.width, doc.height); vctx.clip(); }
    drawTrace(vctx, S.view);
    vctx.restore();
    vctx.save();
    vctx.beginPath(); vctx.rect(sh.x, sh.y, sh.w, sh.h); vctx.clip();
    MM.Layout.paint(vctx, board, { editor: !S.production && !layoutPreview, px: 1 / z, selectedSpace: S.space });
    vctx.restore();
    // the production preview shows the sheet alone, without the editor's guides
    if (S.production) return;
    MM.GeoPanel.draw(vctx, { x: S.view.x, y: S.view.y, z, w: canvas.width / dpr, h: canvas.height / dpr, dpr, hover: S.hover });
    drawOverlay(vctx, z);
  }

  /* ---------- trace image shared by the editor and export ---------- */
  const traceShown = () => doc.trace && doc.trace.visible && S.traceImg && S.traceImg.bmp;
  let gridCache = null;
  function drawTrace(ctx, view) {
    if (!traceShown()) return;
    const t = doc.trace;
    if (t.dim > 0) { ctx.fillStyle = `rgba(250,248,240,${t.dim})`; ctx.fillRect(0, 0, doc.width, doc.height); }
    MM.Trace.draw(ctx, t, S.traceImg);
    if (!t.grid) return;
    // Cull offscreen hexes only in the editor. On paper use a fixed map-unit line width.
    const key = [doc.hexSize, doc.orient, doc.gridAnchor, doc.width, doc.height, (doc.gridOffset || {}).x, (doc.gridOffset || {}).y].join('|');
    if (!gridCache || gridCache.key !== key) gridCache = { key, list: MM.Hex.cover(doc, 0).map(([q, r]) => MM.Hex.center(q, r, doc)) };
    const s = doc.hexSize, z = view ? view.z : 1;
    const x0 = view ? view.x - s : -Infinity, y0 = view ? view.y - s : -Infinity;
    const x1 = view ? view.x + canvas.clientWidth / z + s : Infinity;
    const y1 = view ? view.y + canvas.clientHeight / z + s : Infinity;
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, doc.width, doc.height); ctx.clip();
    ctx.beginPath();
    for (const [cx, cy] of gridCache.list) {
      if (cx < x0 || cx > x1 || cy < y0 || cy > y1) continue;
      const c = MM.Hex.corners(cx, cy, s, doc.orient);
      ctx.moveTo(c[0][0], c[0][1]);
      for (let i = 1; i < 6; i++) ctx.lineTo(c[i][0], c[i][1]);
      ctx.closePath();
    }
    ctx.lineWidth = 2.2 / z; ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.stroke();
    ctx.lineWidth = 1 / z; ctx.strokeStyle = 'rgba(20,20,20,.6)'; ctx.stroke();
    ctx.restore();
  }
  function drawTraceGuides(ctx, px) {
    const t = doc.trace;
    if (!t || !S.traceImg || !S.traceImg.bmp) return;
    if (S.tool === 'trace' && t.visible && !S.align) {
      const c = MM.Trace.corners(t);
      ctx.strokeStyle = t.locked ? 'rgba(255,255,255,.5)' : '#ffd36a';
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([6 * px, 4 * px]);
      ctx.beginPath(); c.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); guideStroke(ctx, px);
      ctx.setLineDash([]);
      if (!t.locked) for (const p of c) { ctx.fillStyle = '#fff'; ctx.strokeStyle = '#222'; ctx.lineWidth = px; ctx.fillRect(p[0] - 5 * px, p[1] - 5 * px, 10 * px, 10 * px); ctx.strokeRect(p[0] - 5 * px, p[1] - 5 * px, 10 * px, 10 * px); }
    }
    if (S.align) {
      const pin = (x, y, letter, col) => {
        ctx.beginPath(); ctx.arc(x, y, 9 * px, 0, Math.PI * 2);
        ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = '#222'; ctx.lineWidth = 1.2 * px; ctx.stroke();
        ctx.fillStyle = '#222'; ctx.font = `700 ${11 * px}px system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(letter, x, y + 0.5 * px);
      };
      // image points follow the image; map points are fixed
      S.align.img.forEach((p, i) => { const [x, y] = MM.Trace.toMap(t, p[0], p[1]); pin(x, y, 'AB'[i], '#9fd3ff'); });
      S.align.map.forEach((p, i) => {
        const [ix, iy] = MM.Trace.toMap(t, S.align.img[i][0], S.align.img[i][1]);
        ctx.strokeStyle = '#ffd36a'; ctx.lineWidth = 1.2 * px; ctx.setLineDash([4 * px, 3 * px]);
        ctx.beginPath(); ctx.moveTo(ix, iy); ctx.lineTo(p[0], p[1]); guideStroke(ctx, px); ctx.setLineDash([]);
        pin(p[0], p[1], 'AB'[i], '#ffd36a');
      });
    }
  }

  // Editor guides are drawn twice: a soft dark casing under the current path, then the path in its own colour and
  // dash on top, so they read on pale paper as well as on dark woods and water. casing: the casing's opacity.
  function guideStroke(ctx, px, casing = 0.55) {
    const dash = ctx.getLineDash(), col = ctx.strokeStyle, w = ctx.lineWidth;
    ctx.setLineDash([]); ctx.strokeStyle = `rgba(28,22,14,${casing})`; ctx.lineWidth = w + 2.5 * px; ctx.stroke();
    ctx.setLineDash(dash); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.stroke();
  }
  // a selected village's ring: round the village point, out to its furthest building corner (so it follows the
  // spread, count and building size), remembered until the village or the roads change
  let townRingMemo = { key: null, r: 0 };
  function townRing(o, dense) {
    const key = JSON.stringify([o.x, o.y, o.layout, o.count, o.spread, o.bsize, o.seed, doc.hexSize, doc.style.roadWidth, doc.style.buildingScale, doc.roads]);
    if (townRingMemo.key === key) return townRingMemo.r;
    let r = 0;
    for (const b of MM.townBuildings(o, doc, dense || MM.densePaths(doc)).buildings) {
      const c = Math.cos(b.ang), s = Math.sin(b.ang), rects = [[-b.w / 2, -b.h / 2, b.w, b.h]];
      if (b.L) rects.push([b.L.dx - b.L.w / 2, b.L.dy - b.L.h / 2 - b.h * 0.1, b.L.w, b.L.h]);
      for (const [x0, y0, w, h] of rects) for (const [u, v] of [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]])
        r = Math.max(r, Math.hypot(b.x + u * c - v * s - o.x, b.y + u * s + v * c - o.y));
    }
    townRingMemo = { key, r: r || doc.hexSize * 0.5 };
    return townRingMemo.r;
  }

  function hexPath(ctx, q, r, scale = 1) {
    const [cx, cy] = MM.Hex.center(q, r, doc), c = MM.Hex.corners(cx, cy, doc.hexSize * scale, doc.orient);
    ctx.beginPath();
    c.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
  }

  function drawOverlay(ctx, z) {
    const px = 1 / z;
    ctx.save();
    // a stroke in progress isn't rendered yet: its hexes are filled over the old map with their level's colour
    // (bare ground) or the terrain's tint, until the map renders on mouse up
    if (S.painting && S.painting.keys.size) {
      const lv = doc.style.levels || [], tint = { forest: 'rgba(40,100,55,.7)', field: 'rgba(200,175,70,.7)', water: 'rgba(60,110,170,.7)', marsh: 'rgba(60,140,130,.7)' };
      for (const key of S.painting.keys) {
        const h = doc.hexes[key] || {}, [q, r] = MM.Hex.parse(key);
        hexPath(ctx, q, r, 1.02); // a hair over size: no seams between neighbours
        ctx.fillStyle = lv[Math.min(h.e | 0, lv.length - 1)] || '#c9bf8a';
        ctx.fill();
        if (h.t && tint[h.t]) { ctx.fillStyle = tint[h.t]; ctx.fill(); }
      }
    }
    // elevation numbers while sculpting
    if (S.tool === 'elev') {
      ctx.font = `600 ${11 * px}px system-ui`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const key in doc.hexes) {
        const e = doc.hexes[key].e | 0;
        if (!e) continue;
        const [q, r] = MM.Hex.parse(key), [x, y] = MM.Hex.center(q, r, doc);
        ctx.fillStyle = 'rgba(255,255,255,.75)';
        ctx.beginPath(); ctx.arc(x, y, 8 * px, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#222';
        ctx.fillText(e, x, y + 0.5 * px);
      }
    }
    if (S.tool === 'terrain') {
      const col = { forest: 'rgba(30,110,60,.35)', field: 'rgba(170,150,40,.35)', water: 'rgba(30,90,170,.35)', marsh: 'rgba(40,140,140,.35)' };
      for (const key in doc.hexes) {
        const t = doc.hexes[key].t;
        if (!t) continue;
        const [q, r] = MM.Hex.parse(key);
        hexPath(ctx, q, r, 0.25);
        ctx.fillStyle = col[t];
        ctx.fill();
      }
    }
    // brush footprint
    if ((S.tool === 'elev' || S.tool === 'terrain') && S.hover) {
      const [q, r] = MM.Hex.fromPixel(S.hover[0], S.hover[1], doc);
      ctx.strokeStyle = 'rgba(255,255,255,.9)';
      ctx.lineWidth = 2 * px;
      for (const [a, b] of MM.Hex.range(q, r, brushRadius())) { hexPath(ctx, a, b); guideStroke(ctx, px, 0.4); }
    }
    if (drag?.kind === 'spaceBox') {
      ctx.save();
      ctx.fillStyle = MM.Layout.background(doc);
      ctx.fillRect(drag.x0, drag.y0, drag.x1 - drag.x0, drag.y1 - drag.y0);
      ctx.strokeStyle = '#337acc'; ctx.lineWidth = 1.5 * px; ctx.setLineDash([5 * px, 3 * px]);
      ctx.strokeRect(drag.x0, drag.y0, drag.x1 - drag.x0, drag.y1 - drag.y0);
      ctx.restore();
    }
    if (S.tool === 'exclude') {
      const col = S.exclude.mode === 'exclude' ? 'rgba(255,140,120,.95)' : 'rgba(150,230,160,.95)';
      if (drag && drag.kind === 'exRect') {
        ctx.strokeStyle = drag.on ? 'rgba(255,140,120,.95)' : 'rgba(150,230,160,.95)';
        ctx.lineWidth = 1.5 * px;
        for (const key of MM.Layout.hexesIn(doc, drag.x0, drag.y0, drag.x1, drag.y1)) { const [q, r] = MM.Hex.parse(key); hexPath(ctx, q, r, 0.3); guideStroke(ctx, px, 0.4); }
        ctx.setLineDash([6 * px, 4 * px]);
        ctx.beginPath(); ctx.rect(Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.abs(drag.x1 - drag.x0), Math.abs(drag.y1 - drag.y0));
        guideStroke(ctx, px); ctx.setLineDash([]);
      } else if (S.hover && S.exclude.shape === 'brush') {
        const [q, r] = MM.Hex.fromPixel(S.hover[0], S.hover[1], doc);
        ctx.strokeStyle = col; ctx.lineWidth = 2 * px;
        for (const [a, b] of MM.Hex.range(q, r, brushRadius())) { hexPath(ctx, a, b); guideStroke(ctx, px, 0.4); }
      }
    }
    if (drag?.kind === 'annotation') A.draw(ctx,doc,drag.obj);
    else if (S.tool === 'marker' && S.hover && brush.mode==='symbol') {
      const [x,y]=markerAt(...S.hover,S.altKey);
      ctx.save(); ctx.globalAlpha=.72;
      A.draw(ctx,doc,{...brush,x,y}); ctx.restore();
    }
    // paths: thin guides when path tools active or selected
    const showPaths = S.tool === 'road' || S.tool === 'river' || S.tool === 'works' || S.tool === 'select';
    const drawHandles = (pts, color, selected) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = (selected ? 2 : 1.5) * px;
      ctx.setLineDash([4 * px, 4 * px]);
      ctx.beginPath();
      pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      guideStroke(ctx, px, selected ? 0.6 : 0.35);
      ctx.setLineDash([]);
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        ctx.beginPath(); ctx.arc(p[0], p[1], (selected ? 5 : 3.5) * px, 0, Math.PI * 2);
        ctx.fillStyle = selected && S.sel.vi === i ? '#ffd36a' : selected ? '#fff' : color;
        ctx.fill();
        ctx.strokeStyle = selected ? '#222' : 'rgba(28,22,14,.55)'; ctx.lineWidth = 1 * px; ctx.stroke();
      }
    };
    // live preview of a path being dragged: its smoothed line, as the map will draw it once re-rendered
    if (S.live && S.live.kind === 'town') {
      const preview = operationalPalette() ? MM.previewOperationalTown : MM.drawTownPreview;
      preview(ctx, doc, S.live.obj, S.live.dense);
    }
    if (S.live && S.live.kind === 'label') {
      if (operationalPalette()) MM.drawOperationalLabel(ctx, doc, S.live.obj);
      else MM.drawLabelPreview(ctx, doc, S.live.obj);
    }
    if (S.live && S.live.kind === 'path' && S.live.obj.pts.length >= 2) {
      const lp = S.live.obj, isRoad = doc.roads.includes(lp), isRail = isRoad && lp.cls === 'railroad';
      ctx.strokeStyle = isRail ? (doc.style.railColor || '#2c2824') : isRoad ? (doc.style.roadColor || '#e8e4d0') : doc.rivers.includes(lp) ? (doc.style.riverFill || '#2a95a9') : (doc.style.worksColor || '#3e3424');
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = Math.max(2 * px, isRoad ? doc.style.roadWidth * doc.hexSize * (lp.w ?? 1) : doc.hexSize * 0.06);
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      MM.riverPath(doc, lp, doc.hexSize * 0.06).forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (showPaths) {
      const selObj = S.sel && isPath(S.sel.type) ? S.sel.obj : null;
      if (S.tool !== 'select') {
        for (const r of doc.roads) if (r !== selObj) drawHandles(r.pts, 'rgba(255,240,200,.85)', false);
        for (const r of doc.rivers) if (r !== selObj) drawHandles(r.pts, 'rgba(140,200,255,.85)', false);
        for (const r of doc.works) if (r !== selObj) drawHandles(r.pts, 'rgba(230,190,140,.85)', false);
      }
      if (selObj) drawHandles(selObj.pts, '#ffd36a', true);
    }
    // fields are subtle on the map, so show their outlines while drawing or selecting them
    if (isPoly(S.tool) || S.tool === 'select') {
      const selF = S.sel && isPoly(S.sel.type) ? S.sel.obj : null;
      const outline = (pts, casing) => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); guideStroke(ctx, px, casing); };
      if (isPoly(S.tool)) {
        ctx.strokeStyle = 'rgba(255,255,255,.8)';
        ctx.lineWidth = 1.5 * px;
        ctx.setLineDash([3 * px, 4 * px]);
        for (const f of POLY_LIST[S.tool]()) if (f !== selF) outline(f.pts, 0.35);
        ctx.setLineDash([]);
      }
      if (selF) {
        ctx.strokeStyle = '#ffd36a';
        ctx.lineWidth = 2 * px;
        ctx.setLineDash([5 * px, 3 * px]);
        outline(selF.pts);
        if (selF.flow && selF.flow.length >= 2 && !selF.island) {
          // the path a big river was drawn from: its main current
          ctx.strokeStyle = 'rgba(160,215,255,.9)';
          ctx.setLineDash([2 * px, 5 * px]);
          ctx.beginPath(); MM.smoothPath(selF.flow, doc.hexSize * 0.1).forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); guideStroke(ctx, px, 0.4);
        }
        ctx.setLineDash([]);
        selF.pts.forEach((p, i) => {
          ctx.beginPath(); ctx.arc(p[0], p[1], 5 * px, 0, Math.PI * 2);
          ctx.fillStyle = S.sel.vi === i ? '#ffd36a' : '#fff';
          ctx.fill(); ctx.strokeStyle = '#222'; ctx.lineWidth = 1 * px; ctx.stroke();
        });
      }
    }
    if (S.drawing) {
      const road = S.drawing.type === 'road' || S.drawing.type === 'river';
      // a road or river shows what the click would add: with Shift, the routed section and where it snaps
      const plan = road && S.hover ? planClick(S.drawing, S.hover, S.shiftKey, S.altKey) : null;
      const pts = plan ? [...S.drawing.pts, ...plan.pts] : S.hover ? [...S.drawing.pts, snapPoint(S.hover, S.drawing.type, S.altKey)] : S.drawing.pts;
      if (plan && plan.to) drawSnapTarget(ctx, px, plan.to);
      const col ={ road: '#fff3c9', river: '#9fd3ff', works: '#f0c48c', field: '#ffe9a8', bigriver: S.bigNew.mode === 'island' ? '#ffc48c' : '#9fd3ff' }[S.drawing.type];
      if (S.drawing.type === 'bigriver' && S.bigNew.mode === 'path' && pts.length >= 2) {
        // preview of the water the path will make
        ctx.save();
        ctx.strokeStyle = 'rgba(80,160,230,.3)'; ctx.lineCap = ctx.lineJoin = 'round';
        ctx.lineWidth = S.bigNew.width * Math.sqrt(3) * doc.hexSize;
        ctx.beginPath(); MM.smoothPath(pts, doc.hexSize * 0.1).forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke();
        ctx.restore();
      }
      drawHandles(pts, col, false);
      if (closesOnFirst(S.drawing.type) && pts.length >= 3) {
        // closing edge back to the first corner, and a ring round that corner
        const a = pts[pts.length - 1], f = pts[0];
        ctx.strokeStyle = col; ctx.lineWidth = 1.5 * px; ctx.globalAlpha = 0.7;
        ctx.setLineDash([2 * px, 4 * px]);
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(f[0], f[1]); guideStroke(ctx, px, 0.35);
        ctx.setLineDash([]); ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.arc(f[0], f[1], 7 * px, 0, Math.PI * 2); guideStroke(ctx, px);
      }
    }
    // Shift held over the map with the Road or River tool, before the first click: where it would snap
    if (!S.drawing && S.shiftKey && S.hover && (S.tool === 'road' || S.tool === 'river') && shiftSnaps(S.tool) && !PS.ready(doc, S.tool)) {
      const to = PS.target(doc, S.tool, S.hover);
      if (to) drawSnapTarget(ctx, px, to);
    }
    // a campaign town or its name being dragged: the dot, its roads and its name where they are going
    if (S.live && (S.live.kind === 'point' || S.live.kind === 'pointLabel')) {
      const n = S.live.obj;
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.strokeStyle = doc.style.roadColor; ctx.globalAlpha = 0.9;
      ctx.lineWidth = Math.max(2 * px, MM.Kinds.renderDoc(doc).style.roadWidth * doc.hexSize);
      for (const e of C.edgesAt(doc, n.id)) {
        const r = C.roadById(doc, e.id);
        if (!r) continue;
        ctx.beginPath(); MM.smoothPath(r.pts, MM.Kinds.markScale(doc) * 0.06).forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(n.x, n.y, (n.key ? doc.style.netKeyDot : doc.style.netDot) * MM.PXMM, 0, Math.PI * 2);
      ctx.fillStyle = doc.style.townRed; ctx.fill();
      const l = netNames().find((q) => q.n === n);
      if (l) { ctx.font = l.font; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = doc.style.labelColor; ctx.fillText(l.text, l.x, l.y); }
    }
    if (areaMap() && doc.areas) drawAreaGuides(ctx, px);
    if (coastEditing()) drawCoastGuides(ctx, px);
    // selection outline
    if (S.sel && (S.sel.type === 'point' || S.sel.type === 'pointLabel' || S.sel.type === 'place')) {
      const n = S.sel.obj, R = ((S.sel.type === 'place' ? doc.style.netDot : n.key ? doc.style.netKeyDot * 1.6 : doc.style.netDot) * MM.PXMM) + 5 * px;
      ctx.strokeStyle = '#ffd36a'; ctx.lineWidth = 2 * px; ctx.setLineDash([5 * px, 3 * px]);
      ctx.beginPath(); ctx.arc(n.x, n.y, R, 0, Math.PI * 2); guideStroke(ctx, px);
      const l = S.sel.type !== 'place' && netNames().find((q) => q.n === n);
      if (l) { ctx.beginPath(); ctx.rect(l.x0 - 3 * px, l.y0 - 3 * px, l.x1 - l.x0 + 6 * px, l.y1 - l.y0 + 6 * px); guideStroke(ctx, px, 0.4); }
      ctx.setLineDash([]);
    } else if (S.sel) {
      ctx.strokeStyle = '#ffd36a';
      ctx.lineWidth = 2 * px;
      ctx.setLineDash([5 * px, 3 * px]);
      const o = S.sel.obj;
      if (S.sel.type === 'town') {
        const live = S.live && S.live.obj === o ? S.live.dense : null;
        ctx.beginPath();
        if (operationalPalette() && MM.operationalSymbol(o, doc.style) !== 'village') {
          const center = MM.Hex.center(...MM.Hex.fromPixel(o.x, o.y, doc), doc);
          MM.Hex.corners(...center, doc.hexSize, doc.orient).forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
          ctx.closePath();
        } else {
          const radius = operationalPalette() ? doc.hexSize * 0.20 : townRing(o, live);
          ctx.arc(o.x, o.y, radius + 6 * px, 0, Math.PI * 2);
        }
        guideStroke(ctx, px);
        const l = MM.townLabel(o, doc);
        if (l.text) outlineLabel(ctx, l, o);
      } else if (S.sel.type === 'townLabel') {
        const l = MM.townLabel(o, doc);
        if (l.text) outlineLabel(ctx, l, o);
      } else if (S.sel.type === 'house') { const g = MM.housePlace(o, doc, MM.densePaths(doc)); ctx.beginPath(); ctx.arc(g.x, g.y, g.r + 4 * px, 0, Math.PI * 2); guideStroke(ctx, px); }
      else if (S.sel.type === 'crossing') { const dn = MM.densePaths(doc), g = MM.crossingPlace(o, doc, dn, MM.bridges(Object.assign({}, doc, { crossings: [] }), dn)); ctx.beginPath(); ctx.arc(g.x, g.y, doc.hexSize * 0.3, 0, Math.PI * 2); guideStroke(ctx, px); }
      else if (S.sel.type === 'fort') { ctx.beginPath(); ctx.arc(o.x, o.y, (o.size ?? 1) * doc.hexSize * 1.1, 0, Math.PI * 2); guideStroke(ctx, px); }
      else if (S.sel.type === 'label') outlineLabel(ctx, o);
      else if (S.sel.type === 'marker') {
        const path=A.trace(ctx,doc,o);
        ctx.save(); ctx.strokeStyle='#fff'; ctx.lineWidth=3*px; ctx.stroke(path);
        ctx.strokeStyle='#382a11'; ctx.lineWidth=px; ctx.setLineDash([4*px,3*px]); ctx.stroke(path); ctx.restore();
      }
      ctx.setLineDash([]);
    }
    // graph view: the picked town, road or settlement, and the road being joined
    if (graphView()) {
      ctx.setLineDash([]);
      const g = S.sel;
      if (g && g.type === 'gedge') {
        const A = C.nodeById(doc, g.obj.a), B = C.nodeById(doc, g.obj.b);
        if (A && B) { ctx.strokeStyle = 'rgba(255,211,106,.85)'; ctx.lineWidth = 7 * px; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.stroke(); }
      }
      if (g && (g.type === 'gnode' || g.type === 'gplace')) {
        ctx.strokeStyle = '#ffd36a'; ctx.lineWidth = 2 * px; ctx.setLineDash([5 * px, 3 * px]);
        ctx.beginPath(); ctx.arc(g.obj.x, g.obj.y, 13 * px, 0, Math.PI * 2); guideStroke(ctx, px); ctx.setLineDash([]);
      }
      if (drag && drag.kind === 'gconnect') {
        const f = drag.from.obj, target = MM.NetworkPanel.graphPick(doc, drag.to[0], drag.to[1], S.view.z), ok = target && (target.type === 'gnode' || target.type === 'gplace') && target.obj !== f;
        ctx.strokeStyle = ok ? '#1f5fd1' : 'rgba(31,95,209,.6)'; ctx.lineWidth = 2.5 * px; ctx.setLineDash([6 * px, 4 * px]);
        ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(ok ? target.obj.x : drag.to[0], ok ? target.obj.y : drag.to[1]); ctx.stroke(); ctx.setLineDash([]);
      }
      // the names round the cursor, dim (the one under it darker): towns whose names are hidden at this zoom, and settlements
      if (S.hover && (!drag || drag.kind === 'gconnect')) {
        const sp = ((doc.network.params.spacing * 1000) / doc.geo.mpu) * z, list = MM.NetworkPanel.namesNear(doc, S.hover[0], S.hover[1], 60 * px, z).slice(0, 24);
        ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
        const boxes = []; // nearest first; a name that would overlap one already shown is left out
        list.forEach((n, i) => {
          const under = i === 0 && n.d < 10 * px;
          if (n.town && (n.key || sp >= 70) && !under) return; // the graph already shows this name
          const r = n.town ? (n.key ? 6 : 4) : 2.5;
          ctx.font = `${under ? 500 : 400} ${11 * px}px system-ui, sans-serif`;
          const x = n.x + (r + 5) * px, y = n.y - (r + 3) * px, w = ctx.measureText(n.name).width, h = 12 * px;
          if (boxes.some((q) => x < q[2] && x + w > q[0] && y - h < q[3] && y + 2 * px > q[1])) return;
          boxes.push([x, y - h, x + w, y + 2 * px]);
          ctx.lineWidth = 3 * px; ctx.strokeStyle = 'rgba(251,249,242,0.85)'; ctx.strokeText(n.name, x, y);
          ctx.fillStyle = under ? 'rgba(44,44,42,0.95)' : n.town ? 'rgba(68,68,65,0.7)' : 'rgba(95,94,90,0.6)'; ctx.fillText(n.name, x, y);
        });
      }
    }
    drawTraceGuides(ctx, px);
    ctx.restore();
  }

  /* An area map's guides on the view (never rendered or exported): the area picked with its clear space, the one a
     Merge button points at, the corners while selecting, the borders of a corner being dragged, and the key places. */
  // where a Shift-click snaps (js/path-snap.js): the hex or area it goes to, or the corner / border point
  function drawSnapTarget(ctx, px, to) {
    ctx.save();
    ctx.strokeStyle = '#ffd36a'; ctx.lineWidth = 1.5 * px; ctx.setLineDash([4 * px, 3 * px]);
    const ring = (P) => { ctx.beginPath(); P.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); guideStroke(ctx, px, 0.35); };
    if (to.k === 'hex') { const [cx, cy] = MM.Hex.center(to.q, to.r, doc); ring(MM.Hex.corners(cx, cy, doc.hexSize, doc.orient)); }
    if (to.k === 'area') for (const R of MM.Areas.rings(doc.areas, to.id)) ring(R);
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.arc(to.x, to.y, 6 * px, 0, Math.PI * 2); guideStroke(ctx, px);
    ctx.restore();
  }
  function drawAreaGuides(ctx, px) {
    const Ar = MM.Areas, A = doc.areas;
    const outline = (id) => { for (const R of Ar.rings(A, id)) { ctx.beginPath(); R.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); guideStroke(ctx, px); } };
    ctx.save();
    ctx.lineWidth = 2 * px; ctx.setLineDash([5 * px, 3 * px]);
    if (S.sel && S.sel.type === 'area') {
      ctx.strokeStyle = '#ffd36a'; for (const a of selectedAreas()) outline(a.id);
      const c = S.areaClear;
      if (c && c.id === S.sel.obj.id) { ctx.strokeStyle = c.small ? '#e05a4a' : '#7fd17f'; ctx.setLineDash([3 * px, 3 * px]); ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); guideStroke(ctx, px, 0.4); }
    }
    if (S.sel && S.sel.type === 'aborder') {
      const b = S.sel.obj;
      if (b && b.pts && b.pts.length >= 2) {
        ctx.strokeStyle = '#ffd36a'; ctx.lineWidth = 3 * px; ctx.setLineDash([]); ctx.lineCap = ctx.lineJoin = 'round';
        ctx.beginPath(); b.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        guideStroke(ctx, px, 0.5);
      }
    }
    if (S.cutArea) {
      ctx.strokeStyle = '#ffd36a'; ctx.lineWidth = 2 * px; ctx.setLineDash([5 * px, 3 * px]);
      outline(S.cutArea.id);
    }
    if (S.hoverArea) { ctx.strokeStyle = '#8fd0ff'; ctx.setLineDash([5 * px, 3 * px]); outline(S.hoverArea.id); }
    ctx.setLineDash([]);
    if (S.live && (S.live.kind === 'acorner' || S.live.kind === 'aborder')) {
      ctx.strokeStyle = doc.style.gridColor; ctx.lineWidth = 1.5 * px; ctx.lineCap = ctx.lineJoin = 'round';
      const list = S.live.kind === 'aborder' ? [S.live.obj] : A.borders.filter((b) => b.a === S.live.obj.id || b.b === S.live.obj.id);
      for (const b of list) { ctx.beginPath(); b.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); }
    }
    if (drag && drag.kind === 'cutArea' && drag.pts.length) {
      ctx.strokeStyle = '#e05a4a'; ctx.lineWidth = 2 * px; ctx.setLineDash([5 * px, 4 * px]); ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath(); drag.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      guideStroke(ctx, px, 0.45);
      ctx.setLineDash([]);
      for (const p of [drag.pts[0], drag.pts[drag.pts.length - 1]]) {
        ctx.beginPath(); ctx.arc(p[0], p[1], 3.5 * px, 0, Math.PI * 2);
        ctx.fillStyle = '#e05a4a'; ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2 * px; ctx.stroke();
      }
    }
    if (S.tool === 'select' && !graphView()) {
      for (const c of A.corners) {
        const on = S.sel && S.sel.type === 'acorner' && S.sel.obj === c;
        ctx.beginPath(); ctx.arc(c.x, c.y, (on ? 5 : 3) * px, 0, Math.PI * 2);
        ctx.fillStyle = on ? '#ffd36a' : 'rgba(255,255,255,.85)'; ctx.fill();
        ctx.strokeStyle = 'rgba(28,22,14,.7)'; ctx.lineWidth = 1 * px; ctx.stroke();
      }
    }
    ctx.font = `600 ${11 * px}px system-ui, sans-serif`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (const k of A.keys) {
      const on = S.sel && S.sel.type === 'key' && S.sel.obj === k, r = (on ? 7 : 6) * px;
      ctx.beginPath(); ctx.moveTo(k.x, k.y - r); ctx.lineTo(k.x + r, k.y); ctx.lineTo(k.x, k.y + r); ctx.lineTo(k.x - r, k.y); ctx.closePath();
      ctx.fillStyle = on ? '#ffd36a' : '#c8402f'; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * px; ctx.stroke();
      if (k.name) { ctx.lineWidth = 3 * px; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.strokeText(k.name, k.x + r + 4 * px, k.y); ctx.fillStyle = '#3a1d17'; ctx.fillText(k.name, k.x + r + 4 * px, k.y); }
    }
    ctx.restore();
  }

  function labelBox(l, town) {
    vctx.save();
    let text = l.text || ' ', size = l.size, align = l.align || 'center';
    if (operationalPalette() && MM.operationalLabel) {
      const g = MM.operationalLabel(l, doc, town);
      vctx.font = g.font;
      if ('letterSpacing' in vctx) vctx.letterSpacing = g.spacing.toFixed(2) + 'px';
      text = g.text || ' ';
      size = g.size;
      align = g.align;
    } else {
      vctx.font = MM.labelFont(l, doc.style);
      if ('letterSpacing' in vctx) vctx.letterSpacing = ((l.spacing ?? doc.style.labelSpacing) * l.size * 0.1).toFixed(2) + 'px';
    }
    const w = vctx.measureText(text).width * (l.condense || 1);
    vctx.restore();
    const x0 = align === 'left' ? 0 : align === 'right' ? -w : -w / 2;
    return { x0, x1: x0 + w, y0: -size * 0.6, y1: size * 0.6 };
  }
  function outlineLabel(ctx, l, town) {
    const b = labelBox(l, town), pad = 4 / S.view.z;
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate((l.rot || 0) * RAD);
    ctx.beginPath(); ctx.rect(b.x0 - pad, b.y0 - pad, b.x1 - b.x0 + pad * 2, b.y1 - b.y0 + pad * 2);
    guideStroke(ctx, 1 / S.view.z);
    ctx.restore();
  }
  function hitLabel(l, mx, my, town) {
    const b = labelBox(l, town), a = -(l.rot || 0) * RAD, dx = mx - l.x, dy = my - l.y;
    const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
    const pad = 4 / S.view.z;
    return lx >= b.x0 - pad && lx <= b.x1 + pad && ly >= b.y0 - pad && ly <= b.y1 + pad;
  }

  /* ---------- hit testing & snapping ---------- */
  function pick(mx, my) {
    if (graphView()) return MM.NetworkPanel.graphPick(doc, mx, my, S.view.z); // the graph only: nothing of the map underneath
    const tol = 9 / S.view.z, Sx = doc.hexSize;
    const selPath = S.sel && isPath(S.sel.type) ? S.sel : null;
    if (selPath) {
      const i = selPath.obj.pts.findIndex((p) => Math.hypot(p[0] - mx, p[1] - my) < tol);
      if (i >= 0) return { type: selPath.type, obj: selPath.obj, vi: i };
    }
    if (S.sel && isPoly(S.sel.type)) {
      const i = S.sel.obj.pts.findIndex((p) => Math.hypot(p[0] - mx, p[1] - my) < tol);
      if (i >= 0) return { type: S.sel.type, obj: S.sel.obj, vi: i };
    }
    if (campaign()) {
      for (const l of netNames()) if (mx >= l.x0 - 2 && mx <= l.x1 + 2 && my >= l.y0 - 2 && my <= l.y1 + 2) return { type: 'pointLabel', obj: l.n };
      const n = C.pointAt(doc, mx, my, Math.max(tol, doc.style.netKeyDot * 1.6 * MM.PXMM));
      if (n && C.onSheet(doc, n)) return { type: 'point', obj: n };
    }
    if (areaMap()) {
      // key places, then (selecting) the corners of the areas
      const k = MM.Areas.keyAt(doc, mx, my, Math.max(tol, 8 / S.view.z));
      if (k) return { type: 'key', obj: k };
      if (S.tool === 'select') { const c = MM.Areas.cornerAt(doc, mx, my, tol); if (c) return { type: 'acorner', obj: c }; }
    }
    for (const m of [...doc.markers].reverse()) if (A.hit(vctx,doc,m,mx,my,4/S.view.z)) return { type: 'marker', obj: m };
    for (const l of [...doc.labels].reverse()) if (hitLabel(l, mx, my)) return { type: 'label', obj: l };
    if (doc.houses && doc.houses.length) {
      const dn = MM.densePaths(doc);
      for (const h of [...doc.houses].reverse()) { const g = MM.housePlace(h, doc, dn); if (Math.hypot(g.x - mx, g.y - my) < g.r + tol) return { type: 'house', obj: h }; }
    }
    if (doc.crossings && doc.crossings.length) {
      const dn = MM.densePaths(doc), autos = MM.bridges(Object.assign({}, doc, { crossings: [] }), dn);
      for (const c of [...doc.crossings].reverse()) { const g = MM.crossingPlace(c, doc, dn, autos); if (Math.hypot(g.x - mx, g.y - my) < Sx * 0.2 + tol) return { type: 'crossing', obj: c }; }
    }
    const dense = MM.densePaths(doc);
    for (const t of [...doc.towns].reverse()) if (t.name && hitLabel(MM.townLabel(t, doc, dense), mx, my, t)) return { type: 'townLabel', obj: t };
    for (const t of [...doc.towns].reverse()) if (Math.hypot(t.x - mx, t.y - my) < Sx * 0.45) return { type: 'town', obj: t };
    for (const f of [...doc.forts].reverse()) if (Math.hypot(f.x - mx, f.y - my) < (f.size ?? 1) * Sx * 0.8) return { type: 'fort', obj: f };
    for (const [list, type] of [[dense.roads, 'road'], [dense.rivers, 'river']])
      for (const d of list) {
        const n = MM.nearestOnPath(d.pts, mx, my);
        const w = type === 'river' ? d.widths[n.idx] / 2 : (MM.Kinds.renderDoc(doc).style.roadWidth * Sx * (d.ref.w ?? 1)) / 2;
        if (n && n.d < w + tol) {
          const vi = d.ref.pts.findIndex((p) => Math.hypot(p[0] - mx, p[1] - my) < tol);
          return { type, obj: d.ref, vi: vi >= 0 ? vi : undefined };
        }
      }
    for (const d of dense.works) {
      const n = MM.nearestOnPath(d.pts, mx, my);
      if (n && n.d < Sx * 0.08 * (doc.style.worksWidth ?? 1) + tol) {
        const vi = d.ref.pts.findIndex((p) => Math.hypot(p[0] - mx, p[1] - my) < tol);
        return { type: 'work', obj: d.ref, vi: vi >= 0 ? vi : undefined };
      }
    }
    // Roads and rivers remain selectable inside an Operational settlement.
    if (operationalPalette()) {
      const [q, r] = MM.Hex.fromPixel(mx, my, doc);
      for (const t of [...doc.towns].reverse()) {
        if (MM.operationalSymbol(t, doc.style) === 'village') continue;
        const [i, j] = MM.Hex.fromPixel(t.x, t.y, doc);
        if (i === q && j === r) return { type: 'town', obj: t };
      }
    }
    // big rivers (islands first, they sit inside), then fields under everything else
    const bigs = [...(doc.bigRivers || [])].reverse();
    for (const b of [...bigs.filter((b) => b.island), ...bigs.filter((b) => !b.island)]) if (inPolygon(b.pts, mx, my)) return { type: 'bigriver', obj: b };
    for (const f of [...doc.parcels].reverse()) if (inPolygon(f.pts, mx, my)) return { type: 'field', obj: f };
    if (campaign()) { const p = MM.NetworkPanel.placeAt(doc, mx, my, tol); if (p) return { type: 'place', obj: p }; }
    // an area map's border or area, under everything else (priority: corner / key place > border > area)
    if (areaMap()) {
      if (S.tool === 'select') { const bh = MM.Areas.borderAt(doc, mx, my, Math.min(tol, 8 / S.view.z)); if (bh) return { type: 'aborder', obj: bh.border }; }
      const a = MM.Areas.areaAt(doc, mx, my); if (a && !a.water) return { type: 'area', obj: a };
    }
    return null;
  }

  function inPolygon(pts, x, y) {
    let o = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) o = !o;
    }
    return o;
  }

  function snapPoint(p, type, noSnap) {
    if (noSnap) return [p[0], p[1]];
    const tol = 12 / S.view.z;
    let best = null;
    const consider = (x, y, d) => { if (d < tol && (!best || d < best.d)) best = { x, y, d }; };
    if (isPoly(type)) {
      // corners join other outlines' corners, then road / river points, then sit on a road or river line
      const skip = S.dragGroup || [];
      for (const f of POLY_LIST[type]()) for (const q of f.pts) if (!skip.includes(q)) consider(q[0], q[1], Math.hypot(q[0] - p[0], q[1] - p[1]));
      if (S.drawing) for (const q of S.drawing.pts) consider(q[0], q[1], Math.hypot(q[0] - p[0], q[1] - p[1]));
      if (best) return [best.x, best.y];
      for (const r of [...doc.roads, ...doc.rivers]) for (const q of r.pts) consider(q[0], q[1], Math.hypot(q[0] - p[0], q[1] - p[1]));
      if (best) return [best.x, best.y];
      const dense = MM.densePaths(doc);
      for (const d of [...dense.roads, ...dense.rivers]) { const n = MM.nearestOnPath(d.pts, p[0], p[1]); if (n) consider(n.x, n.y, n.d); }
      return best ? [best.x, best.y] : [p[0], p[1]];
    }
    if (type === 'works' || type === 'work') {
      // entrenchments join other entrenchments; optionally follow hex edges
      for (const r of doc.works) for (const q of r.pts) if (q) consider(q[0], q[1], Math.hypot(q[0] - p[0], q[1] - p[1]));
      if (S.drawing) for (const q of S.drawing.pts) consider(q[0], q[1], Math.hypot(q[0] - p[0], q[1] - p[1]));
      if (best) return [best.x, best.y];
      if (!S.snapWorks) return [p[0], p[1]];
      const [q, r] = MM.Hex.fromPixel(p[0], p[1], doc), [cx, cy] = MM.Hex.center(q, r, doc);
      let bv = null;
      for (const v of MM.Hex.corners(cx, cy, doc.hexSize, doc.orient)) if (!bv || Math.hypot(v[0] - p[0], v[1] - p[1]) < Math.hypot(bv[0] - p[0], bv[1] - p[1])) bv = v;
      return [bv[0], bv[1]];
    }
    if (type === 'road' && campaign()) {
      for (const n of doc.network.nodes) consider(n.x, n.y, Math.hypot(n.x - p[0], n.y - p[1]) * 0.6);
      return best ? [best.x, best.y] : [p[0], p[1]];
    }
    for (const r of [...doc.roads, ...doc.rivers]) for (const q of r.pts) if (q) consider(q[0], q[1], Math.hypot(q[0] - p[0], q[1] - p[1]));
    if (S.drawing) for (const q of S.drawing.pts) consider(q[0], q[1], Math.hypot(q[0] - p[0], q[1] - p[1]));
    if (type === 'road') for (const t of doc.towns) consider(t.x, t.y, Math.hypot(t.x - p[0], t.y - p[1]) * 0.7);
    // the hex grid and the areas are Shift's (js/path-snap.js): a plain click stays where it is put
    return best ? [best.x, best.y] : [p[0], p[1]];
  }

  /* ---------- painting ---------- */
  /* A stroke (mouse down -> drag -> up) changes the hexes at once but renders the map only once, when it ends:
     a render takes far longer than a mouse move, and every one redraws roads, towns and labels over the whole map.
     While the stroke lasts the overlay shows the hexes it changed (S.painting = their keys) over the old map.
     The hexes between two mouse positions are painted too, so a fast drag leaves no gaps. */
  function paintAt(mx, my, erase) {
    const [q, r] = MM.Hex.fromPixel(mx, my, doc), st = S.painting;
    const path = st && st.last ? MM.Hex.line(st.last[0], st.last[1], q, r) : [[q, r]];
    if (st) st.last = [q, r];
    const done = new Set();
    for (const [pq, pr] of path)
      for (const [a, b] of MM.Hex.range(pq, pr, brushRadius())) {
        const key = MM.Hex.key(a, b);
        if (done.has(key)) continue;
        done.add(key);
        const h = doc.hexes[key] || {};
        const before = JSON.stringify(h);
        if (S.tool === 'elev') {
          h.e = erase ? 0 : S.level;
          if (doc.heights) h.he = 1;
        } else {
          if (erase || S.terrain === 'clear') delete h.t;
          else h.t = S.terrain;
          if (doc.landCover) h.ht = 1;
        }
        if (!h.e) delete h.e;
        if (h.e || h.t || h.ht || h.he) doc.hexes[key] = h; else delete doc.hexes[key];
        if (JSON.stringify(h) !== before) { if (st) st.keys.add(key); else changed(); }
      }
  }
  // the stroke ends (mouse up, the window loses focus): render everything it changed, once
  function endStroke() {
    const st = S.painting;
    S.painting = null;
    if (st && st.keys.size) changed();
  }
  // Esc / undo during a stroke: put the hexes back as they were before it (its snapshot), nothing to render
  function cancelStroke() {
    const st = S.painting;
    S.painting = null;
    drag = null;
    if (st && history.depth) { doc.hexes = history.rollback().hexes; updateHistory(); saveSoon(true); }
    drawView();
  }

  /* Exclude hexes tool: the brush leaves hexes off the board (or brings them back) as it goes, the hexes between two
     mouse positions too. Only the layout changes, so nothing is rendered again: the view draws it over the map. */
  function excludeAt(mx, my, st) {
    const [q, r] = MM.Hex.fromPixel(mx, my, doc);
    const path = st.last ? MM.Hex.line(st.last[0], st.last[1], q, r) : [[q, r]], keys = [];
    st.last = [q, r];
    for (const [pq, pr] of path) for (const [a, b] of MM.Hex.range(pq, pr, brushRadius())) keys.push(MM.Hex.key(a, b));
    MM.Layout.setExcluded(doc, keys, st.on);
  }
  // Both panels show the exclusion settings, even when edited from the canvas.
  function layoutEdited() {
    saveSoon();
    buildMapForm();
    if (S.tool === 'exclude') buildToolOptions();
    drawView();
  }
  function setProduction(on) {
    if (on && S.reserve) { S.reserve = false; syncLayoutTools(); }
    if (on && !S.production) MM.analytics?.event('production-preview', doc);
    S.production = !!on;
    setPressed($('#btnProduction'), S.production);
    $('#btnProduction').title = S.production ? 'Back to editing guides (P)' : 'Production preview: the sheet as it exports, without editing guides (P)';
    drawView();
  }
  $('#btnProduction').onclick = () => setProduction(!S.production);

  /* ---------- path drawing ---------- */
  function finishPath() {
    const d = S.drawing;
    S.drawing = null;
    if (!d) return;
    const pts = [];
    for (const p of d.pts) if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 3) pts.push(p);
    if (d.type === 'bigriver' && S.bigNew.mode === 'path') {
      if (pts.length >= 2) {
        snapshot();
        const obj = Object.assign({ id: MM.uid(), island: false }, MM.bigRiverFromPath(pts, S.bigNew.width, doc.hexSize));
        doc.bigRivers.push(obj);
        S.sel = { type: 'bigriver', obj };
        buildSelection();
        changed();
      }
      drawView();
      return;
    }
    if (isPoly(d.type)) {
      if (pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 3) pts.pop();
      if (pts.length >= 3) {
        snapshot();
        const obj = d.type === 'field' ? Object.assign({ id: MM.uid(), pts, seed: Math.floor(Math.random() * 1e9) }, S.fieldNew)
          : { id: MM.uid(), pts, island: S.bigNew.mode === 'island' };
        POLY_LIST[d.type]().push(obj);
        S.sel = { type: d.type, obj };
        buildSelection();
        changed();
      }
      drawView();
      return;
    }
    if (d.type === 'road' && campaign()) {
      const tol = 12 / S.view.z, a = pts.length >= 2 && C.pointAt(doc, pts[0][0], pts[0][1], tol), b = pts.length >= 2 && C.pointAt(doc, pts[pts.length - 1][0], pts[pts.length - 1][1], tol);
      if (!a || !b || a === b) flash('Start the road on one town and finish it on another.');
      else if (C.edgeById(doc, 'c' + C.linkKey(a.id, b.id))) flash(`${a.name} and ${b.name} already have a road.`);
      else { snapshot(); campaignRegen({ type: 'road', id: C.addRoad(doc, a.id, b.id, pts, S.roadCls || 'road') }); }
      drawView();
      return;
    }
    if (pts.length >= 2) {
      snapshot();
      const obj = d.type === 'road' ? { id: MM.uid(), pts, cls: S.roadCls || 'road', w: (MM.ROAD_CLASSES.find((c) => c[0] === (S.roadCls || 'road')) || [0, 0, 1])[2] }
        : d.type === 'works' ? { id: MM.uid(), pts, kind: 'entrench', flip: false, smooth: S.worksSmooth }
        : Object.assign({ id: MM.uid(), pts }, S.riverNew, { size: S.riverNew.size * riverUnit() });
      PATH_LIST[d.type]().push(obj);
      S.sel = { type: d.type === 'works' ? 'work' : d.type, obj };
      buildSelection();
      changed();
    }
    drawView();
  }

  /* ---------- mouse ---------- */
  let drag = null, spaceDown = false;
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('mousedown', (e) => {
    canvasEdit = true;
    const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [mx, my] = toMap(sx, sy);
    S.altKey = e.altKey;
    if (e.button === 1 || (e.button === 0 && spaceDown)) {
      drag = { kind: 'pan', sx, sy, vx: S.view.x, vy: S.view.y };
      return;
    }
    const t = S.tool;
    if (S.reserve && e.button === 0) {
      const sh = MM.Layout.sheet(doc);
      if (mx < sh.x || my < sh.y || mx > sh.x + sh.w || my > sh.y + sh.h) return;
      drag = { kind: 'spaceBox', x0: mx, y0: my, x1: mx, y1: my };
      return;
    }
    if (S.cutArea && e.button === 0) {
      drag = { kind: 'cutArea', id: S.cutArea.id, pts: [[mx, my]] };
      drawView();
      return;
    }
    if (t === 'exclude') {
      if (e.button !== 0 && e.button !== 2) return;
      const on = (S.exclude.mode === 'exclude') !== (e.button === 2);
      snapshot();
      if (S.exclude.shape === 'rect') drag = { kind: 'exRect', on, x0: mx, y0: my, x1: mx, y1: my };
      else { drag = { kind: 'exPaint', on, last: null }; excludeAt(mx, my, drag); }
      drawView();
      return;
    }
    if (t === 'elev' || t === 'terrain') {
      snapshot();
      S.painting = { keys: new Set(), last: null };
      drag = { kind: 'paint', erase: e.button === 2 };
      paintAt(mx, my, e.button === 2);
      drawView();
      return;
    }
    if (t === 'road' || t === 'river' || t === 'works' || isPoly(t)) {
      if (e.button === 2) { finishPath(); return; }
      if (e.button !== 0) return;
      if (e.detail >= 2) { finishPath(); return; }
      if (!S.drawing) S.drawing = t === 'road' || t === 'river' ? PS.start(t) : { type: t, pts: [] };
      if (t === 'road' || t === 'river') {
        // a plain click places a free point; Shift snaps it and routes the line from the click before
        const o = PS.commit(S.drawing, planClick(S.drawing, [mx, my], e.shiftKey, e.altKey));
        if (o.why) flash(o.why);
        if (!S.drawing.pts.length) S.drawing = null;
        drawView();
        return;
      }
      const sp = snapPoint([mx, my], t, e.altKey), first = S.drawing.pts[0];
      // a field closes when you click its first corner again
      if (closesOnFirst(t) && S.drawing.pts.length >= 3 && sp[0] === first[0] && sp[1] === first[1]) { finishPath(); return; }
      S.drawing.pts.push(sp);
      drawView();
      return;
    }
    if (e.button === 2) { drag = { kind: 'pan', sx, sy, vx: S.view.x, vy: S.view.y }; return; }
    if (t === 'trace') { traceMouseDown(e, mx, my, sx, sy); return; }
    if (t === 'fort') {
      snapshot();
      const f = Object.assign({ id: MM.uid(), x: mx, y: my, rot: 0, size: 1, bastion: 1, barracks: true }, S.fortNew);
      doc.forts.push(f);
      S.sel = { type: 'fort', obj: f };
      buildSelection();
      changed();
      return;
    }
    if (t === 'town') {
      snapshot();
      const n = doc.towns.length + 1;
      const tier = S.settlementTier || 'village';
      const def = MM.SETTLEMENT_TIERS[tier] || MM.SETTLEMENT_TIERS.village;
      const town = MM.makeTown(doc, mx, my, def.label + ' ' + n, { tier });
      doc.towns.push(town);
      S.sel = { type: 'town', obj: town };
      buildSelection(true);
      changed();
      return;
    }
    if (t === 'crossing') {
      // click an existing crossing to move it, a river (or a road bridge) to place a new one
      const hit = pick(mx, my);
      let c = hit && hit.type === 'crossing' ? hit.obj : null;
      if (!c) {
        const dn = MM.densePaths(doc), near = MM.waterTest(doc, dn)(mx, my) || dn.rivers.some((rv) => MM.nearestOnPath(rv.pts, mx, my).d < doc.hexSize * 0.6);
        if (!near) return; // crossings only go on water: rivers, big rivers and lakes
        snapshot();
        if (!doc.crossings) doc.crossings = [];
        c = { id: MM.uid(), x: mx, y: my, kind: S.crossingKind || 'bridge' };
        doc.crossings.push(c);
      } else snapshot();
      S.sel = { type: 'crossing', obj: c };
      buildSelection();
      drag = { kind: 'move', ox: mx - c.x, oy: my - c.y, hit: S.sel };
      changed();
      return;
    }
    if (t === 'house') {
      // click an existing building to move it, empty paper to place a new one (with the tool's settings)
      snapshot();
      const hit = pick(mx, my);
      let h = hit && hit.type === 'house' ? hit.obj : null;
      if (!h) {
        if (!doc.houses) doc.houses = [];
        h = Object.assign({ id: MM.uid(), x: mx, y: my, shape: 'block', size: 1, rot: 0 }, S.houseNew);
        doc.houses.push(h);
      }
      S.sel = { type: 'house', obj: h };
      buildSelection();
      drag = { kind: 'move', ox: mx - h.x, oy: my - h.y, hit: S.sel };
      changed();
      return;
    }
    if (t === 'key') {
      // click a key place to move it, anywhere else to add one
      snapshot();
      const old = MM.Areas.keyAt(doc, mx, my, 9 / S.view.z), k = old || MM.Areas.addKey(doc, mx, my);
      S.sel = { type: 'key', obj: k };
      buildSelection(!old); // a new one: its name, ready to type
      if (old) drag = { kind: 'move', ox: mx - k.x, oy: my - k.y, hit: S.sel };
      saveSoon(); drawView();
      return;
    }
    if (t === 'label') {
      snapshot();
      const l = { id: MM.uid(), text: 'Label', x: mx, y: my, size: MM.Kinds.markScale(doc) * 0.3, rot: doc.style.labelRot, font: MM.Kinds.lookFor(doc).labelFont(doc.style), weight: doc.style.labelWeight };
      doc.labels.push(l);
      S.sel = { type: 'label', obj: l };
      buildSelection(true);
      changed();
      return;
    }
    if (t === 'marker') {
      if (brush.mode==='symbol' && brush.shape==='none' && (brush.inside==='empty'||(!brush.text && (!brush.inside||brush.inside==='text')))) {
        flash('Choose a shape or content first.'); return;
      }
      if (brush.mode !== 'symbol') {
        drag={kind:'annotation',obj:{...brush,id:MM.uid(),x:mx,y:my,points:[0,0]}};
        return;
      }
      snapshot();
      const [x,y]=markerAt(mx,my,e.altKey);
      doc.markers.push({...brush,id:MM.uid(),x,y});
      changed();
      return;
    }
    // select tool
    if (coastEditing()) { coastMouseDown(e, mx, my); return; }
    if (graphView()) {
      // the graph: drag a town to move it, Shift-drag from a town to another to join them, double-click a settlement to add it
      const hit = MM.NetworkPanel.graphPick(doc, mx, my, S.view.z);
      if (e.detail >= 2 && hit && hit.type === 'gplace') {
        snapshot();
        const n = C.graphAddTown(doc, hit.obj);
        S.sel = n ? { type: 'gnode', obj: n } : null;
        graphEdited();
        return;
      }
      S.sel = hit;
      buildSelection();
      // Shift-drag from a town or a settlement joins it to where it is dropped (a settlement at either end becomes a
      // town); a plain drag moves a town, or makes a settlement a town and moves it
      if (hit && (hit.type === 'gnode' || hit.type === 'gplace')) {
        if (e.shiftKey) drag = { kind: 'gconnect', from: hit, to: [mx, my] };
        else if (hit.type === 'gnode') { snapshot(); drag = { kind: 'gmove', ox: mx - hit.obj.x, oy: my - hit.obj.y, hit }; }
        else drag = { kind: 'gplace', p: hit.obj, ox: mx - hit.obj.x, oy: my - hit.obj.y, sx, sy };
      }
      drawView();
      return;
    }
    if (e.detail >= 2 && S.sel && isPoly(S.sel.type)) {
      // double-click near an edge of the selected field adds a corner there
      const pts = S.sel.obj.pts;
      let bi = -1, bd = 9 / S.view.z, bp = null;
      for (let i = 0; i < pts.length; i++) {
        const n = MM.nearestOnPath([pts[i], pts[(i + 1) % pts.length]], mx, my);
        if (n.d < bd) { bd = n.d; bi = i; bp = [n.x, n.y]; }
      }
      if (bi >= 0) {
        snapshot();
        pts.splice(bi + 1, 0, bp);
        S.sel = { type: S.sel.type, obj: S.sel.obj, vi: bi + 1 };
        buildSelection();
        changed();
        return;
      }
    }
    const hit = pick(mx, my);
    if (e.detail >= 2 && hit && isPath(hit.type) && hit.vi === undefined) {
      // insert a vertex on the clicked segment
      snapshot();
      const pts = hit.obj.pts;
      let bi = 0, bd = Infinity;
      for (let i = 0; i < pts.length - 1; i++) {
        const n = MM.nearestOnPath([pts[i], pts[i + 1]], mx, my);
        if (n.d < bd) { bd = n.d; bi = i; }
      }
      pts.splice(bi + 1, 0, [mx, my]);
      if (hit.obj.net) C.reshaped(doc, hit.obj.id);
      S.sel = { type: hit.type, obj: hit.obj, vi: bi + 1 };
      buildSelection();
      changed();
      return;
    }
    if (e.shiftKey && hit && hit.type === 'area' && S.sel && S.sel.type === 'area') {
      // Shift-click: add the area to the areas picked, or take it out again
      const group = selectedAreas(), k = group.indexOf(hit.obj);
      if (k < 0) group.push(hit.obj); else if (group.length > 1) group.splice(k, 1);
      S.sel = group.length > 1 ? { type: 'area', obj: group[0], group } : { type: 'area', obj: group[0] };
      buildSelection();
      drawView();
      return;
    }
    S.sel = hit;
    buildSelection();
    if (hit) {
      snapshot();
      const o = hit.obj;
      if (isPoly(hit.type)) {
        if (hit.vi !== undefined) {
          // corners at the same spot in neighbouring outlines move together; Alt pulls this one free
          const v = o.pts[hit.vi], group = [];
          if (e.altKey) group.push(v);
          else for (const f of POLY_LIST[hit.type]()) for (const q of f.pts) if (Math.hypot(q[0] - v[0], q[1] - v[1]) < 0.5) group.push(q);
          S.dragGroup = group;
          drag = { kind: 'fieldVertex', group, hit };
        }
      } else if (hit.type === 'point') drag = { kind: 'point', ox: mx - o.x, oy: my - o.y, hit };
      else if (hit.type === 'pointLabel') { const l = netNames().find((q) => q.n === o); drag = { kind: 'pointLabel', ox: mx - (l ? l.x : o.x), oy: my - (l ? l.y : o.y), hit }; }
      else if (hit.type === 'place') drag = null;
      else if (hit.type === 'acorner') drag = { kind: 'acorner', move: MM.Areas.dragCorner(doc, o.id), ox: mx - o.x, oy: my - o.y, hit };
      else if (hit.type === 'aborder') {
        const bh = MM.Areas.borderAt(doc, mx, my, Infinity);
        drag = { kind: 'aborder', id: o.id, from: { pts: o.pts.map((p) => p.slice()), t0: bh ? bh.t : 0.5, ox: bh ? bh.x : mx, oy: bh ? bh.y : my }, hit };
      }
      else if (hit.type === 'area') drag = null;
      else if (hit.vi !== undefined) drag = { kind: 'vertex', hit };
      else if (o.net) drag = null; // a network road moves with its towns, not on its own
      else if (hit.type === 'townLabel') {
        const label = MM.townLabel(o, doc);
        drag = { kind: 'move', ox: mx - label.x, oy: my - label.y, hit };
      }
      else if (isPath(hit.type)) drag = { kind: 'path', lx: mx, ly: my, hit };
      else drag = { kind: 'move', ox: mx - o.x, oy: my - o.y, hit };
      if (!drag) dropSnapshotIfUnchanged(); // selected only: nothing to drag
    }
    drawView();
  });

  window.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [mx, my] = toMap(sx, sy);
    S.altKey = e.altKey;
    S.shiftKey = e.shiftKey;
    const inside = sx >= 0 && sy >= 0 && sx <= r.width && sy <= r.height;
    S.hover = inside ? [mx, my] : null;
    if (!drag) { if (inside) drawView(); return; }
    if (drag.kind==='annotation') {
      const o=drag.obj, a=o.points, x=mx-o.x, y=my-o.y;
      if(Math.hypot(x-a.at(-2),y-a.at(-1))*S.view.z>=3) a.push(x,y);
      drawView(); return;
    }
    if (drag.kind === 'pan') {
      S.view.x = drag.vx - (sx - drag.sx) / S.view.z;
      S.view.y = drag.vy - (sy - drag.sy) / S.view.z;
      viewMoved();
      drawView();
    } else if (drag.kind === 'paint') {
      paintAt(mx, my, drag.erase);
      drawView();
    } else if (drag.kind === 'exPaint') {
      excludeAt(mx, my, drag);
      drawView();
    } else if (drag.kind === 'exRect' || drag.kind === 'spaceBox') {
      if (drag.kind === 'spaceBox') {
        const sh = MM.Layout.sheet(doc);
        drag.x1 = Math.min(sh.x + sh.w, Math.max(sh.x, mx));
        drag.y1 = Math.min(sh.y + sh.h, Math.max(sh.y, my));
      } else { drag.x1 = mx; drag.y1 = my; }
      drawView();
    } else if (drag.kind === 'gmove') {
      C.graphMove(doc, drag.hit.obj.id, mx - drag.ox, my - drag.oy);
      MM.NetworkPanel.touch();
      saveSoon();
      drawView();
    } else if (drag.kind === 'gconnect') {
      drag.to = [mx, my];
      drawView();
    } else if (drag.kind === 'gplace') {
      // a settlement dragged: once it really moves, it becomes a town (one undo step with the move) and moves on as one
      if (!drag.node) {
        if (Math.hypot(sx - drag.sx, sy - drag.sy) < 4) return;
        snapshot();
        drag.node = C.graphAddTown(doc, drag.p);
        if (!drag.node) { drag = null; return; }
        S.sel = { type: 'gnode', obj: drag.node };
      }
      C.graphMove(doc, drag.node.id, mx - drag.ox, my - drag.oy);
      MM.NetworkPanel.touch();
      saveSoon();
      drawView();
    } else if (drag.kind === 'point') {
      C.movePoint(doc, drag.hit.obj.id, mx - drag.ox, my - drag.oy);
      liveChanged(drag.hit.obj, 'point');
    } else if (drag.kind === 'pointLabel') {
      const n = drag.hit.obj;
      C.placeName(doc, n.id, [mx - drag.ox - n.x, my - drag.oy - n.y]);
      liveChanged(n, 'pointLabel');
    } else if (drag.kind === 'vertex') {
      const { obj, vi, type } = drag.hit;
      const save = obj.pts[vi];
      obj.pts[vi] = null; // don't snap to itself
      const others = obj.pts;
      // a network road's middle points go where they are put; its ends snap to towns
      // Shift snaps a road or river point to the hex or area grid, as Shift-clicks do while drawing
      const grid = e.shiftKey && !obj.net && shiftSnaps(type) ? PS.snapOne(doc, type, [mx, my]) : null;
      const p = grid || snapPoint([mx, my], type, e.altKey || (obj.net && vi > 0 && vi < obj.pts.length - 1));
      others[vi] = p || save;
      liveChanged(obj);
    } else if (drag.kind === 'coastVertex') {
      if (doc.coast && MM.Coast.Edit.moveVertex(doc, doc.coast, drag.ri, drag.vi, mx, my)) { drag.moved = true; coastEdited(true); }
    } else if (drag.kind === 'fieldVertex') {
      const p = snapPoint([mx, my], drag.hit.type, e.altKey);
      for (const q of drag.group) { q[0] = p[0]; q[1] = p[1]; }
      changed();
    } else if (drag.kind === 'path') {
      const dx = mx - drag.lx, dy = my - drag.ly;
      drag.lx = mx; drag.ly = my;
      for (const p of drag.hit.obj.pts) { p[0] += dx; p[1] += dy; }
      liveChanged(drag.hit.obj);
    } else if (drag.kind === 'acorner') {
      drag.moved = true;
      drag.move(mx - drag.ox, my - drag.oy);
      liveChanged(drag.hit.obj, 'acorner');
    } else if (drag.kind === 'aborder') {
      if (MM.Areas.bendBorder(doc, drag.id, mx, my, drag.from)) drag.moved = true;
      liveChanged(drag.hit.obj, 'aborder');
    } else if (drag.kind === 'cutArea') {
      const last = drag.pts[drag.pts.length - 1];
      if (Math.hypot(mx - last[0], my - last[1]) * S.view.z >= 3) drag.pts.push([mx, my]);
      drawView();
    } else if (drag.kind === 'traceMove') {
      const tr = doc.trace;
      tr.x += mx - drag.lx; tr.y += my - drag.ly;
      drag.lx = mx; drag.ly = my;
      traceChanged();
    } else if (drag.kind === 'traceCorner') {
      const tr = doc.trace, vx = mx - tr.x, vy = my - tr.y, len = Math.hypot(vx, vy);
      if (len > 1e-3) {
        tr.scale = drag.scale0 * len / drag.len0;
        tr.rot = e.shiftKey ? drag.rot0 : ((drag.rot0 + (Math.atan2(vy, vx) - drag.ang0) / RAD + 540) % 360) - 180;
      }
      traceChanged();
    } else if (drag.kind === 'move') {
      const { type, obj } = drag.hit;
      if (type === 'townLabel') { obj.labelDx = mx - drag.ox - obj.x; obj.labelDy = my - drag.oy - obj.y; }
      else if (type === 'marker') {
        [obj.x,obj.y]=markerAt(mx-drag.ox,my-drag.oy,e.altKey||obj.points);
      } else { obj.x = mx - drag.ox; obj.y = my - drag.oy; }
      if (type === 'town' || type === 'townLabel') liveChanged(obj, 'town');
      else if (type === 'label') liveChanged(obj, 'label');
      else if (type === 'key') { saveSoon(); drawView(); } // key places only guide the areas: nothing to draw again
      else changed();
    }
  });

  function endDrag() {
    if (!drag) return;
    const kind = drag.kind, dr = drag;
    drag = null;
    if(kind==='annotation') {
      if(dr.obj.points.length >= (dr.obj.mode==='line'?4:6)) {
        snapshot(); doc.markers.push(dr.obj); changed();
      }
      drawView(); return;
    }
    if (kind === 'spaceBox') {
      const sh = MM.Layout.sheet(doc), u = MM.PXMM;
      const click = Math.hypot(dr.x1 - dr.x0, dr.y1 - dr.y0) * S.view.z < 4;
      const w = Math.min(sh.w / u, click ? 60 : Math.max(1, Math.abs(dr.x1 - dr.x0) / u));
      const h = Math.min(sh.h / u, click ? 20 : Math.max(1, Math.abs(dr.y1 - dr.y0) / u));
      const x = Math.max(0, Math.min(sh.w / u - w, (Math.min(dr.x0, dr.x1) - sh.x) / u));
      const y = Math.max(0, Math.min(sh.h / u - h, (Math.min(dr.y0, dr.y1) - sh.y) / u));
      const sp = MM.Layout.space({ x, y, w, h });
      S.reserve = false; S.space = sp.id;
      layoutEdit(l => l.spaces.push(sp));
      $('#mapForm .spaceCard:last-child')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (kind === 'exRect') MM.Layout.setExcluded(doc, MM.Layout.hexesIn(doc, dr.x0, dr.y0, dr.x1, dr.y1), dr.on);
    if (kind === 'acorner' && dr.moved) { MM.Areas.cornerDone(doc, dr.hit.obj.id); areaStatsMemo = null; }
    if (kind === 'aborder' && dr.moved) { MM.Areas.borderDone(doc, dr.id); areaStatsMemo = null; }
    if (kind !== 'pan') dropSnapshotIfUnchanged();
    if (kind === 'paint') endStroke();
    if (kind === 'exPaint' || kind === 'exRect') layoutEdited();
    if (kind === 'fieldVertex') S.dragGroup = null;
    if (kind === 'coastVertex') { clearTimeout(liveTimer); if (dr.moved) coastEdited(); else drawView(); }
    if (S.live) liveDone();
    if (kind === 'move' || kind === 'vertex' || kind === 'fieldVertex' || kind === 'point' || kind === 'pointLabel') buildSelection();
    if (kind === 'vertex' && dr.hit.obj.net && campaign()) netVertexDone(dr);
    if (kind === 'gmove' || (kind === 'gplace' && dr.node)) graphEdited();
    if (kind === 'gconnect') {
      const to = MM.NetworkPanel.graphPick(doc, dr.to[0], dr.to[1], S.view.z);
      if (to && (to.type === 'gnode' || to.type === 'gplace') && to.obj !== dr.from.obj) {
        // both ends as towns (a settlement becomes one), then the road: all one undo step
        snapshot();
        const end = (h) => (h.type === 'gnode' ? h.obj : C.nodeById(doc, h.obj.id) || C.graphAddTown(doc, h.obj));
        const A = end(dr.from), B = end(to), id = A && B && A !== B ? C.graphConnect(doc, A.id, B.id) : null;
        if (id) { S.sel = { type: 'gedge', obj: C.edgeById(doc, id) }; graphEdited(); }
        else if (A && B && A !== B) { flash(`${A.name} and ${B.name} already have a road.`); graphEdited(); }
        else dropSnapshotIfUnchanged();
      }
      drawView();
    }
    if (kind === 'traceMove' || kind === 'traceCorner') buildTraceForm();
    if (kind === 'cutArea') {
      const L = MM.cumLen(dr.pts).at(-1) || 0;
      if (L * S.view.z < 5) {
        const hit = MM.Areas.areaAt(doc, dr.pts[0][0], dr.pts[0][1]);
        if (!hit || hit.id !== dr.id) { S.cutArea = null; buildSelection(); }
        drawView(); return;
      }
      snapshot();
      const created = MM.Areas.split(doc, dr.id, dr.pts);
      if (created) {
        S.cutArea = null;
        areaStatsMemo = null;
        buildSelection(); buildMapForm(); changed();
      } else {
        dropSnapshotIfUnchanged();
        flash('Draw a line that enters and exits the area to split it.');
        drawView();
      }
      return;
    }
    if ((kind === 'acorner' || kind === 'aborder') && dr.moved) { buildSelection(); buildMapForm(); changed(); }
  }
  window.addEventListener('mouseup', endDrag);
  window.addEventListener('mouseup', () => { canvasEdit = false; });
  // switching windows mid-stroke can swallow the mouse up: finish the stroke so its render isn't left waiting
  window.addEventListener('blur', () => { spaceDown = false; S.altKey = false; S.shiftKey = false; endDrag(); });

  function traceMouseDown(e, mx, my, sx, sy) {
    const t = doc.trace;
    if (e.button !== 0) return;
    if (!t) { loadTraceDialog(); return; }
    if (S.traceImg && S.traceImg.missing) { loadTraceDialog(true); return; }
    if (!S.traceImg || !S.traceImg.bmp) return;
    if (S.align) { alignClick(mx, my, e.altKey); return; }
    if (t.locked || !t.visible) { drag = { kind: 'pan', sx, sy, vx: S.view.x, vy: S.view.y }; return; }
    const tol = 10 / S.view.z;
    snapshot();
    const corner = MM.Trace.corners(t).find((p) => Math.abs(p[0] - mx) < tol && Math.abs(p[1] - my) < tol);
    if (corner) drag = { kind: 'traceCorner', scale0: t.scale, rot0: t.rot || 0, len0: Math.max(1e-3, Math.hypot(mx - t.x, my - t.y)), ang0: Math.atan2(my - t.y, mx - t.x) };
    else drag = { kind: 'traceMove', lx: mx, ly: my };
  }

  /* two-point alignment: pick two spots on the image, then where they belong on the map */
  const ALIGN_STEPS = [
    'Align, step 1 of 4: click a recognisable spot <b>A</b> on the trace image.',
    'Align, step 2 of 4: click a second spot <b>B</b> on the image, as far from A as you can.',
    'Align, step 3 of 4: click where <b>A</b> belongs on the map. Snaps to villages and markers (<b>Alt</b> to turn off). <b>O</b> hides the image.',
    'Align, step 4 of 4: click where <b>B</b> belongs on the map.',
  ];
  function startAlign() {
    if (!doc.trace || !S.traceImg || !S.traceImg.bmp) return;
    if (S.tool !== 'trace') setTool('trace');
    if (!doc.trace.visible) { doc.trace.visible = true; buildTraceForm(); }
    clearTimeout(flash.t);
    S.align = { img: [], map: [] };
    $('#hint').innerHTML = ALIGN_STEPS[0] + ' <b>Esc</b> cancels.';
    drawView();
  }
  function cancelAlign() { S.align = null; $('#hint').textContent = ''; drawView(); }
  function alignClick(mx, my, noSnap) {
    const a = S.align, t = doc.trace;
    if (a.img.length < 2) a.img.push(MM.Trace.toImage(t, mx, my));
    else {
      let p = [mx, my];
      if (!noSnap) {
        const tol = 14 / S.view.z;
        let best = tol;
        for (const o of [...doc.towns, ...doc.markers]) { const d = Math.hypot(o.x - mx, o.y - my); if (d < best) { best = d; p = [o.x, o.y]; } }
      }
      a.map.push(p);
    }
    const step = a.img.length + a.map.length;
    if (step < 4) { $('#hint').innerHTML = ALIGN_STEPS[step] + ' <b>Esc</b> cancels.'; drawView(); return; }
    const fit = MM.Trace.solveTwoPoint(t, a.img, a.map);
    S.align = null;
    $('#hint').textContent = '';
    if (!fit) { alert('The two points are too close together. Try again with points further apart.'); drawView(); return; }
    snapshot();
    Object.assign(t, fit);
    traceChanged(); buildTraceForm();
  }

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [mx, my] = toMap(sx, sy);
    const t = doc.trace;
    if (S.tool === 'trace' && t && !t.locked && t.visible && (e.shiftKey || e.altKey)) {
      // scale or rotate the image around the point under the cursor
      const dy = e.deltaY || e.deltaX, [u, v] = MM.Trace.toImage(t, mx, my);
      softSnapshot();
      if (e.altKey) t.rot = ((t.rot || 0) + Math.sign(dy) * (e.ctrlKey ? 0.1 : 1) + 540) % 360 - 180;
      else t.scale *= Math.exp(-dy * (e.ctrlKey ? 0.0002 : 0.001));
      const [nx, ny] = MM.Trace.toMap(t, u, v);
      t.x += mx - nx; t.y += my - ny;
      traceChanged();
      return;
    }
    zoomAt(sx, sy, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });

  function zoomAt(sx, sy, f, actual = false) {
    setActualMode(actual);
    const [mx, my] = toMap(sx, sy);
    S.view.z = Math.max(minZoom, Math.min(maxZoom, S.view.z * f));
    S.view.x = mx - sx / S.view.z;
    S.view.y = my - sy / S.view.z;
    viewMoved();
    drawView();
  }
  function zoomCenter(factor, actual = false) {
    const footer = $('#viewFooter').getBoundingClientRect();
    const x = ($('#tools').getBoundingClientRect().right + footer.right) / 2;
    const y = ($('#brandbar').getBoundingClientRect().bottom + footer.top) / 2;
    zoomAt(x, y, factor, actual);
  }

  /* ---------- shoreline editing (doc.coast, MM.Coast.Edit) ----------
     A mode of the select tool, entered from the Shorelines card (World tab) or the select tool's options (Edit tab),
     so normal clicks never move the shore. While it lasts S.sel is { type: 'coast', obj: doc.coast, ri, vi, add }
     (the ring and point picked, -1 for none; add: the next click adds a ring there). Drag a point to move it (one
     undo step on release), double-click the shore to add a point, Del removes the point (or the ring) picked. Points
     past the map's edge are locked. The hexes are never changed by an edit (Match water hexes does that). Esc, Done
     or another tool ends it. */
  const coastEditable = () => !!(doc && doc.coast && MM.Coast && MM.Coast.Edit && Array.isArray(doc.coast.rings) && MM.Kinds.of(doc) !== 'area');
  function coastEditing() { return !!(S.sel && S.sel.type === 'coast'); }
  function editCoast(on) {
    if (on) {
      if (!coastEditable()) return;
      if (graphView()) { flash('Graph view: switch the Network card back to <b>Map</b> to edit the shore.'); return; }
      if (S.tool !== 'select') setTool('select');
      if (S.drawing) finishPath();
      S.sel = { type: 'coast', obj: doc.coast, ri: -1, vi: -1, add: false };
      setTab('edit');
      flash('Shoreline: drag a point to move it, double-click the shore to add one, <b>Del</b> removes it. <b>Esc</b> or <b>Done</b> finishes.');
    } else if (coastEditing()) S.sel = null;
    buildSelection();
    drawView();
  }
  // after an edit: the card keeps its settings; live (a drag) redraws the view now and the map once the mouse rests
  function coastEdited(live) {
    if (MM.CoastPanel) MM.CoastPanel.edited(doc);
    if (coastEditing()) S.sel.obj = doc.coast;
    if (live) { drawView(); saveSoon(); clearTimeout(liveTimer); liveTimer = setTimeout(requestRender, 180); return; }
    changed();
    buildSelection();
    MM.GeoPanel.build();
  }
  function coastMouseDown(e, mx, my) {
    const Ed = MM.Coast.Edit, c = doc.coast, s = S.sel, tol = 9 / S.view.z;
    if (!c) { editCoast(false); return; }
    if (e.button !== 0) return;
    if (s.add) {
      snapshot();
      const res = Ed.addRing(doc, c, mx, my, S.coastRing || 1);
      dropSnapshotIfUnchanged();
      s.add = false;
      if (res) { s.ri = res.ri; s.vi = -1; flash(res.island ? 'Island added: drag its points into shape.' : 'Sea added (a bay, lagoon or pool): drag its points into shape.'); }
      coastEdited();
      return;
    }
    const v = Ed.vertexAt(doc, c, mx, my, tol);
    if (v && !v.locked) {
      s.ri = v.ri; s.vi = v.vi;
      snapshot();
      drag = { kind: 'coastVertex', ri: v.ri, vi: v.vi, moved: false };
      buildSelection(); drawView();
      return;
    }
    const seg = Ed.segmentAt(doc, c, mx, my, tol);
    if (e.detail >= 2 && seg) {
      snapshot();
      const vi = Ed.insertVertex(doc, c, seg.ri, seg.i, seg.p);
      if (vi < 0) { dropSnapshotIfUnchanged(); return; }
      s.ri = seg.ri; s.vi = vi;
      drag = { kind: 'coastVertex', ri: seg.ri, vi, moved: true }; // the new point can be dragged at once; one undo step
      coastEdited(true);
      buildSelection();
      return;
    }
    if (v && v.locked) flash('Points past the map\u2019s edge are locked: they close the sea along the cut, which is not shore.');
    s.ri = seg ? seg.ri : v ? v.ri : Ed.ringAt(c, mx, my); s.vi = -1;
    buildSelection(); drawView();
  }
  function coastDelete() {
    const s = S.sel, c = doc.coast, Ed = MM.Coast.Edit;
    if (!c) { editCoast(false); return; }
    if (s.ri >= 0 && s.vi >= 0) {
      snapshot();
      const why = Ed.deleteVertex(doc, c, s.ri, s.vi);
      dropSnapshotIfUnchanged();
      if (why) { flash(why); return; }
      s.vi = -1;
      coastEdited();
    } else if (s.ri >= 0) coastRemoveRing();
  }
  function coastRemoveRing() {
    const s = S.sel, c = doc.coast;
    if (!c || s.ri < 0) return;
    snapshot();
    const left = MM.Coast.Edit.removeRing(c, s.ri);
    if (!left) MM.Coast.remove(doc);
    dropSnapshotIfUnchanged();
    s.ri = -1; s.vi = -1;
    if (!left) {
      S.sel = null;
      flash('That was the last ring: the map has no sea now. Undo brings it back.');
      changed(); buildSelection(); MM.GeoPanel.build();
      return;
    }
    coastEdited();
  }
  function coastPanel(box, s) {
    const c = doc.coast, Ed = MM.Coast.Edit;
    if (!c) { S.sel = null; box.hidden = true; updateEditEmpty(); return; }
    s.obj = c;
    if (!(s.ri >= 0 && c.rings[s.ri])) { s.ri = -1; s.vi = -1; }
    if (s.vi >= 0 && !c.rings[s.ri][s.vi]) s.vi = -1;
    const R = s.ri >= 0 ? c.rings[s.ri] : null, n = c.rings.reduce((a, r) => a + r.length, 0);
    box.append(el('h3', { textContent: 'Shoreline' }));
    box.append(el('p', { className: 'help', textContent: `${c.rings.length} ${c.rings.length === 1 ? 'ring' : 'rings'} of sea, ${n} points${c.edited ? ', edited by hand' : ''}.` +
      (R ? ` Picked: ${Ed.ringKind(c, s.ri) === 'island' ? 'an island' : 'a ring of sea'} of ${R.length} points${s.vi >= 0 ? `, point ${s.vi + 1}` : ''}.` : ' Click the shore to pick its ring.') }));
    const one = (text, title, fn, cls) => el('button', { type: 'button', textContent: text, title, className: cls || '' }, { click: fn });
    const act = (fn) => () => { snapshot(); const r = fn(); dropSnapshotIfUnchanged(); coastEdited(); return r; };
    let br = el('div', { className: 'btnrow' });
    br.append(el('button', { type: 'button', textContent: 'Add island or sea', pressed: !!s.add,
      title: 'Click the map: at sea it adds an island, on land a bit of sea (a lagoon or pool). Then drag its points into shape.' },
      { click: () => { s.add = !s.add; buildSelection(); drawView(); if (s.add) flash('Click at sea for an island, on land for a bit of sea. <b>Esc</b> cancels.'); } }));
    box.append(br);
    if (S.coastRing == null) S.coastRing = 1;
    if (s.add) box.append(row('Size (hexes)', control(S, 'coastRing', { type: 'range', min: 0.5, max: 4, step: 0.1 }, drawView)));
    if (R) {
      br = el('div', { className: 'btnrow' });
      br.append(
        one('Simplify', 'Fewer points on this ring (to a tenth of a hex); points past the map\u2019s edge stay', act(() => { const g = Ed.simplifyRing(doc, c, s.ri, 0.1); s.vi = -1; flash(g ? `${g} ${g === 1 ? 'point' : 'points'} fewer.` : 'Nothing to simplify.'); })),
        one('Smooth', 'Round off this ring\u2019s corners (one pass; it doubles the points)', act(() => { Ed.smoothRing(doc, c, s.ri); s.vi = -1; })),
      );
      if (s.vi >= 0) br.append(one('Delete point', 'Take the picked point off (Del)', () => coastDelete(), 'danger'));
      br.append(one('Delete ring', 'Take this whole ring away (an island goes back to sea, a bit of sea to land)', () => coastRemoveRing(), 'danger'));
      box.append(br);
    }
    br = el('div', { className: 'btnrow' });
    if (!campaign() && MM.CoastPanel) br.append(one('Match water hexes', 'Paint the game\u2019s water hexes to follow this shore (hand-painted terrain is kept unless the Shorelines card\u2019s Hexes setting says every hex). One undo step.', () => MM.CoastPanel.resync()));
    br.append(one('Done', 'Leave shoreline editing (Esc)', () => editCoast(false), 'primary'));
    box.append(br);
    box.append(el('p', { className: 'help', innerHTML: 'Drag a point to move it · double-click the shore to add one · <kbd>Del</kbd> removes the picked point (or ring). Grey points past the map\u2019s edge are locked. Editing never repaints hexes: <b>Match water hexes</b> does, when you want it.' }));
  }
  // the rings, their points (the picked ring's bigger) and the locked points past the edge; only what is in view
  function drawCoastGuides(ctx, px) {
    const c = doc.coast;
    if (!c) return;
    const s = S.sel, dpr = window.devicePixelRatio || 1, vw = canvas.width / dpr / S.view.z, vh = canvas.height / dpr / S.view.z;
    const x0 = S.view.x - 10 * px, y0 = S.view.y - 10 * px, x1 = S.view.x + vw + 10 * px, y1 = S.view.y + vh + 10 * px;
    const seen = (p) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1, Ed = MM.Coast.Edit;
    ctx.save();
    ctx.lineJoin = ctx.lineCap = 'round';
    c.rings.forEach((R, ri) => {
      const pick = ri === s.ri;
      ctx.beginPath(); R.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
      ctx.strokeStyle = pick ? '#ffd36a' : 'rgba(160,215,255,.95)'; ctx.lineWidth = (pick ? 2 : 1.4) * px;
      ctx.setLineDash(pick ? [] : [5 * px, 3 * px]);
      guideStroke(ctx, px, pick ? 0.6 : 0.4);
    });
    ctx.setLineDash([]);
    // the points: every ring's when they are not too crowded on screen, the picked ring's always
    let shown = 0;
    for (const R of c.rings) for (const p of R) if (seen(p)) shown++;
    const crowded = shown > 2500;
    c.rings.forEach((R, ri) => {
      const pick = ri === s.ri;
      if (crowded && !pick) return;
      for (let vi = 0; vi < R.length; vi++) {
        const p = R[vi];
        if (!seen(p)) continue;
        if (Ed.locked(doc, p)) { ctx.fillStyle = 'rgba(120,120,120,.8)'; ctx.fillRect(p[0] - 2.5 * px, p[1] - 2.5 * px, 5 * px, 5 * px); continue; }
        ctx.beginPath(); ctx.arc(p[0], p[1], (pick ? 4.5 : 3) * px, 0, Math.PI * 2);
        ctx.fillStyle = pick && vi === s.vi ? '#ffd36a' : pick ? '#fff' : 'rgba(225,240,255,.95)';
        ctx.fill(); ctx.strokeStyle = '#123f8c'; ctx.lineWidth = 1 * px; ctx.stroke();
      }
    });
    // a ring to be added: its outline under the cursor
    if (s.add && S.hover) {
      ctx.strokeStyle = '#ffd36a'; ctx.lineWidth = 1.5 * px; ctx.setLineDash([4 * px, 3 * px]);
      ctx.beginPath(); ctx.arc(S.hover[0], S.hover[1], ((S.coastRing || 1) * doc.hexSize * Math.sqrt(3)) / 2, 0, Math.PI * 2); guideStroke(ctx, px);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  /* ---------- keyboard ---------- */
  window.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (!home.hidden || document.querySelector('dialog[open]')) return;
    const k = e.key;
    if (k === 'Shift') { S.shiftKey = true; if (S.tool === 'road' || S.tool === 'river') drawView(); }
    if (k === 'Escape' && S.reserve) {
      if (drag?.kind === 'spaceBox') drag = null;
      S.reserve = false; buildMapForm(); drawView(); return;
    }
    if (k === 'Escape' && S.cutArea) {
      if (drag?.kind === 'cutArea') drag = null;
      S.cutArea = null; buildSelection(); drawView(); return;
    }
    if (k === 'Escape' && $(':popover-open')) return;
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 's') {
      e.preventDefault();
      if (!e.repeat) saveJSON();
      return;
    }
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    if ((k === ' ' || k === 'Enter') && e.target.closest?.('button, summary, a')) return;
    // mid-stroke: Esc or undo takes the stroke back; switching tools waits until the mouse is up
    if (S.painting) {
      if (k === 'Escape' || ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z')) { e.preventDefault(); cancelStroke(); return; }
      if (/^[a-z]$/i.test(k) && !e.ctrlKey && !e.metaKey) return;
    }
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (e.metaKey || e.ctrlKey) return;
    if (k === '?') { toggleHelp(); return; }
    if (k === 'Escape' && !$('#helpPop').hidden) { toggleHelp(false); return; }
    if (k === ' ') { spaceDown = true; e.preventDefault(); return; }
    if (S.align && k === 'Escape') { cancelAlign(); return; }
    if (k === 'Alt' && S.tool === 'trace') e.preventDefault(); // keep Alt+wheel from opening the browser menu
    if (k.toLowerCase() === 'o' && !e.ctrlKey && !e.metaKey && doc.trace) { doc.trace.visible = !doc.trace.visible; traceChanged(); buildTraceForm(); return; }
    if (S.tool === 'trace' && doc.trace && !doc.trace.locked && k.startsWith('Arrow')) {
      e.preventDefault();
      const step = (e.shiftKey ? 10 : 1) / S.view.z;
      softSnapshot();
      doc.trace.x += k === 'ArrowLeft' ? -step : k === 'ArrowRight' ? step : 0;
      doc.trace.y += k === 'ArrowUp' ? -step : k === 'ArrowDown' ? step : 0;
      traceChanged();
      return;
    }
    if (S.drawing) {
      if (k === 'Enter') { finishPath(); return; }
      if (k === 'Escape') { S.drawing = null; drawView(); return; }
      // a road or river takes back the whole of its last click, a routed section too
      if (k === 'Backspace') { if (!PS.back(S.drawing)) S.drawing = null; drawView(); return; }
    }
    if (k === 'Delete' || k === 'Backspace') { deleteSelection(); return; }
    if(k==='Escape' && S.tool==='marker') { drag=null; setTool('select'); return; }
    if (k === 'Escape' && coastEditing() && (S.sel.add || S.sel.ri >= 0)) { S.sel.add = false; S.sel.ri = -1; S.sel.vi = -1; buildSelection(); drawView(); return; }
    if (k === 'Escape') { S.sel = null; buildSelection(); drawView(); return; }
    const map = { v: 'select', e: 'elev', t: 'terrain', r: 'road', i: 'river', n: 'bigriver', h: 'town', u: 'house', x: 'crossing', l: 'label', m: 'marker', a: 'trace', w: 'works', b: 'fort', g: 'field', k: 'key', c: 'exclude' };
    if (k.toLowerCase() === 'p') { setProduction(!S.production); return; }
    if (map[k.toLowerCase()] && !e.ctrlKey && !e.metaKey) { setTool(map[k.toLowerCase()]); return; }
    if (k.toLowerCase() === 'f') { fitView(); return; }
    if (k === '[') { S.brush = Math.max(0, S.brush - 1); buildToolOptions(); drawView(); return; }
    if (k === ']') { S.brush = Math.min(brushRadii().length - 1, S.brush + 1); buildToolOptions(); drawView(); return; }
    if (/^[0-9]$/.test(k)) {
      const n = +k;
      if (S.tool === 'elev' && n < doc.style.levels.length) { S.level = n; buildToolOptions(); }
      if (S.tool === 'terrain' && n >= 1 && n <= 5) { S.terrain = ['clear', 'forest', 'field', 'water', 'marsh'][n - 1]; buildToolOptions(); }
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === ' ') spaceDown = false;
    if (e.key === 'Shift') { S.shiftKey = false; if (S.tool === 'road' || S.tool === 'river') drawView(); }
  });

  function deleteSelection() {
    const s = S.sel;
    if (!s) return;
    if (s.type === 'coast') { coastDelete(); return; }
    if (graphView() || s.type === 'gnode' || s.type === 'gedge' || s.type === 'gplace') {
      if (s.type === 'gnode') { snapshot(); C.graphRemoveTown(doc, s.obj.id); S.sel = null; graphEdited(); }
      else if (s.type === 'gedge') { snapshot(); C.graphDisconnect(doc, s.obj.id); S.sel = null; graphEdited(); }
      return;
    }
    if (campaign() && s.type === 'place') return;
    if (campaign() && (s.type === 'point' || s.type === 'pointLabel')) {
      snapshot();
      C.removePoint(doc, s.obj.id);
      S.sel = null;
      campaignRegen(null);
      return;
    }
    if (campaign() && s.type === 'road' && s.obj.net) {
      const r = s.obj;
      if (s.vi !== undefined) {
        if (s.vi === 0 || s.vi === r.pts.length - 1 || r.pts.length <= 2) return flash('A road\'s ends stay on its towns. Select the road (not a point on it) and press <b>Del</b> to take it away.');
        snapshot();
        r.pts.splice(s.vi, 1);
        C.reshaped(doc, r.id);
        S.sel = { type: 'road', obj: r };
        buildSelection();
        changed();
        return;
      }
      if (C.splits(doc, r.id) && !confirm('Taking this road away splits the network in two. Take it away anyway?')) return;
      snapshot();
      C.removeRoad(doc, r.id);
      S.sel = null;
      campaignRegen(null);
      return;
    }
    if (s.type === 'key') { snapshot(); MM.Areas.removeKey(doc, s.obj.id); S.sel = null; buildSelection(); buildMapForm(); saveSoon(); drawView(); return; }
    if (s.type === 'aborder') {
      const l = s.obj.l !== null ? MM.Areas.areaById(doc.areas, s.obj.l) : null;
      const r = s.obj.r !== null ? MM.Areas.areaById(doc.areas, s.obj.r) : null;
      if (l && r && !l.water && !r.water) {
        snapshot();
        const keep = l.n <= r.n ? l : r, gone = keep === l ? r : l;
        if (MM.Areas.merge(doc, keep.id, gone.id)) { areaStatsMemo = null; S.sel = { type: 'area', obj: keep }; buildSelection(); buildMapForm(); changed(); }
        else dropSnapshotIfUnchanged();
      }
      return;
    }
    if (s.type === 'area' || s.type === 'acorner') return flash('Areas change by dragging their corners or borders, splitting, or merging them (Edit tab), or are made again on the Map tab.');
    snapshot();
    if (isPoly(s.type) && s.vi !== undefined && s.obj.pts.length > 3) {
      s.obj.pts.splice(s.vi, 1);
      S.sel = { type: s.type, obj: s.obj };
    } else if (isPath(s.type) && s.vi !== undefined && s.obj.pts.length > 2) {
      s.obj.pts.splice(s.vi, 1);
      S.sel = { type: s.type, obj: s.obj };
    } else {
      const list = { town: doc.towns, townLabel: doc.towns, house: doc.houses, crossing: doc.crossings, label: doc.labels, marker: doc.markers, road: doc.roads, river: doc.rivers, bigriver: doc.bigRivers, work: doc.works, fort: doc.forts, field: doc.parcels }[s.type];
      const i = list.indexOf(s.obj);
      if (i >= 0) list.splice(i, 1);
      S.sel = null;
    }
    buildSelection();
    changed();
  }

  /* ---------- panel: generic controls ---------- */
  // Rebuilds are synchronous. Restore the same named control after its replacement
  // is attached, unless a dialog or another control has already taken focus.
  function clearControls(box) {
    const active = document.activeElement;
    if (box.contains(active)) {
      const controls = 'button, input, select, textarea, summary';
      const key = node => [
        node.type || node.tagName,
        node.closest('details')?.dataset.group || node.closest('details')?.querySelector('summary')?.textContent,
        node.closest('.row')?.querySelector('label, span')?.textContent,
        node.getAttribute('aria-label') || node.labels?.[0]?.textContent || node.textContent || node.title,
      ].join('|');
      const target = key(active);
      const matches = () => [...box.querySelectorAll(controls)].filter(node => key(node) === target);
      const index = matches().indexOf(active);
      queueMicrotask(() => {
        if (document.activeElement === document.body && box.isConnected) matches()[index]?.focus();
      });
    }
    box.replaceChildren();
  }
  // every setting row and control comes from js/ui.js (docs/settings-components.md)
  const row = MM.ui.row;
  function setPressed(button, pressed) {
    button.classList.toggle('active', !!pressed);
    button.setAttribute('aria-pressed', String(!!pressed));
  }
  function el(tag, { pressed, ...props } = {}, on = {}) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    if (pressed !== undefined) setPressed(e, pressed);
    for (const k in on) e.addEventListener(k, on[k]);
    return e;
  }
  /* A control bound to obj[key], built from js/ui.js. spec.type: color, range, select, check, number, text.
     A range is a slider unless spec.ui is 'stepper' (exact numbers: counts, angles, sizes; see
     docs/settings-components.md). spec.units is a stepper's unit text, spec.unit(v) a slider's readout text.
     Every change is one undo step; a run of stepper clicks on the same setting merges into one. */
  let lastStep = null;
  function control(obj, key, spec, onChange) {
    const v = MM.getPath(obj, key);
    const done = (nv) => {
      const previous = MM.getPath(obj, key);
      MM.setPath(obj, key, nv);
      onChange && onChange();
      if (!MM.analytics || previous === nv) return;
      const style = obj === doc.style, map = obj === doc || obj === doc.paper;
      const tool = [S, S.bigNew, S.fortNew].includes(obj);
      if (!style && !map && !tool) return;
      const event = spec.type === 'color' ? 'colour-change' : style ? 'style-setting' : map ? 'map-setting' : 'tool-setting';
      const base = style ? MM.getPath(MM.Kinds.STYLE[MM.Kinds.of(doc)], key) ?? MM.getPath(MM.DEFAULT_STYLE, key) : undefined;
      const direction = nv === base ? 'default' : typeof nv === 'number' && typeof base === 'number' ? (nv > base ? 'higher' : 'lower') : 'changed';
      const option = spec.options?.findIndex(o => (Array.isArray(o) ? o[0] : o) === nv);
      const choice = option >= 0 ? { option } : typeof nv === 'boolean' ? { enabled: nv } : {};
      MM.analytics.event(event, doc, { key, direction, ...choice, ...(tool && { tool: S.tool }) },
        (tool ? S.tool : '') + key + direction + (choice.option ?? choice.enabled ?? ''));
    };
    const commit = (nv) => { snapshot(); done(nv); dropSnapshotIfUnchanged(); };
    const label = spec.label;
    if (spec.type === 'color') {
      const property = key === 'color' ? 'labelColor' : key;
      return MM.ui.colour(property, v || '#000000', commit, {
        style: doc.style, base: MM.getPath(MM.Kinds.STYLE[MM.Kinds.of(doc)], property),
        memory: obj === doc.style ? key : 'label.' + key,
      });
    }
    if ((spec.type === 'range' && spec.ui === 'stepper') || spec.type === 'number') {
      const step = spec.ui === 'stepper' ? (spec.nudge || spec.step) : (spec.step || 1);
      return MM.ui.stepper(v ?? spec.def ?? 0, { min: spec.min ?? -Infinity, max: spec.max ?? Infinity, step, unit: spec.units, unitName: spec.unitName, label, decimals: spec.decimals,
        onCommit: (nv) => { mergedSnapshot(obj, key); done(nv); dropSnapshotIfUnchanged(); } });
    }
    if (spec.type === 'range') {
      return MM.ui.slider(v ?? spec.def ?? spec.min, { min: spec.min, max: spec.max, step: spec.step, def: spec.def, log: spec.log, label, title: spec.hint,
        format: spec.unit || (spec.def ? undefined : (x) => fmt(x, spec.step)), onCommit: commit });
    }
    if (spec.type === 'select') {
      // two or three short choices are segments (all visible at once); longer lists a select
      const opts = spec.options.map((o) => (Array.isArray(o) ? o : [o, o]));
      if (spec.ui !== 'select' && opts.length <= 3 && opts.reduce((n, o) => n + String(o[1]).length, 0) <= 26) {
        const nv = (x) => (spec.numeric ? +x : x);
        return MM.ui.segments(String(v), opts.map(([value, text]) => ({ value: String(value), label: text })), { onPick: (x) => commit(nv(x)) });
      }
      return MM.ui.select(v, spec.options, commit, { numeric: spec.numeric, ariaLabel: spec.label });
    }
    if (spec.type === 'check') return MM.ui.toggle(!!v, (on) => { snapshot(); done(on); dropSnapshotIfUnchanged(); }, { title: spec.hint });
    // text: the map follows each keystroke; the whole edit is one undo step
    let snapTaken = false;
    const f = MM.ui.text(v ?? '', {
      multiline: spec.multiline, placeholder: spec.placeholder, ariaLabel: spec.label,
      onInput: (nv) => { if (!snapTaken) { snapshot(); snapTaken = true; } done(nv); },
      onCancel: () => { done(v ?? ''); },
    });
    f.addEventListener('blur', () => { if (snapTaken) { snapTaken = false; dropSnapshotIfUnchanged(); } });
    return f;
  }
  // angles are exact numbers: a stepper in 15° steps, any whole degree typed
  const ROTATION = { type: 'range', ui: 'stepper', min: -180, max: 180, step: 15, decimals: 0, units: '°', unitName: 'degrees' };
  // one undo step for a run of changes to the same setting in quick succession (stepper clicks, arrow keys)
  function mergedSnapshot(obj, key) {
    const now = Date.now(), l = lastStep;
    if (l && l.obj === obj && l.key === key && now - l.t < 1500 && l.depth === history.depth && !history.canRedo) { l.t = now; return; }
    snapshot();
    lastStep = { obj, key, t: now, depth: history.depth };
  }
  const fmt = (v, step) => (step >= 1 ? String(Math.round(v)) : (+v).toFixed(step >= 0.1 ? 1 : 2));

  // brush radii in hexes: a map with hidden hexes has small ones, so its brushes reach further
  const brushRadii = () => (MM.Kinds.hiddenGrid(doc) ? [0, 2, 4, 7, 11] : [0, 1, 2, 3]);
  const brushRadius = () => brushRadii()[Math.min(S.brush, brushRadii().length - 1)];
  /* River widths are stored in hexes. On an area map they are shown and set on the reference hex the other marks are
     sized by (js/kinds.js), so Brook, Stream and River are as wide on paper as on a battle map's 25 mm hex. */
  const riverUnit = () => (areaMap() ? MM.Kinds.markScale(doc) / doc.hexSize : 1);

  /* ---------- river controls (River tool options and a selected river) ---------- */
  function riverControls(box, o, onChange, f = 1) {
    // f: the river's stored width per width shown
    if (f !== 1) { const src = o; o = { get size() { return (src.size ?? 0) / f; }, set size(v) { src.size = v * f; }, get canal() { return src.canal; }, set canal(v) { src.canal = v; }, get taperStart() { return src.taperStart; }, set taperStart(v) { src.taperStart = v; }, get taperEnd() { return src.taperEnd; }, set taperEnd(v) { src.taperEnd = v; } }; }
    const rebuild = () => (onChange ? buildSelection() : buildToolOptions());
    const commit = () => { onChange && onChange(); rebuild(); };
    const size = MM.RIVER_SIZES.find(([v]) => Math.abs((o.size ?? 0) - v) < 0.005);
    const chips = MM.ui.chips(size ? size[0] : null, MM.RIVER_SIZES, { onPick: (v) => { if (onChange) snapshot(); o.size = v; commit(); } });
    box.append(row('Canal', control(o, 'canal', { type: 'check' }, onChange), { title: 'Draw straight runs between points with dark banks' }));
    box.append(row('Size', chips, { stack: true }));
    // logarithmic track, 0.01–1 hex with 0.1 in the middle, so the thin end gets as much travel as the wide end
    const widthText = (v) => `${v < 0.1 ? v.toFixed(3) : v.toFixed(2)} hex`;
    box.append(row('Width (hexes)', control(o, 'size', { type: 'range', min: 0.01, max: 1, step: 0.005, def: 0.1, log: true, unit: widthText }, () => onChange && onChange())));
    box.append(row('Narrows at start', control(o, 'taperStart', { type: 'check' }, () => onChange && onChange())));
    box.append(row('Narrows at end', control(o, 'taperEnd', { type: 'check' }, () => onChange && onChange()), { title: 'A dead-end backwater, or a river flowing out of view' }));
  }

  /* ---------- field controls (Field tool options and a selected field) ---------- */
  const FIELD_TINTS = [['yellow', 'Yellow-green'], ['light', 'Light green'], ['green', 'Green'], ['deep', 'Deep green'], ['none', 'Paper']];
  const FIELD_TEXTURES = [['none', 'None'], ['lines', 'Lines'], ['pale', 'Pale lines'], ['cross', 'Cross-hatch'], ['orchard', 'Orchard']];
  function operationalPalette() {
    if (MM.Kinds.lookFor(doc).name === 'operational')
      return MM.operationalPalette(doc.style);
  }
  const SETTLEMENT_TIERS_UI = [['village', 'Village'], ['town', 'Town'], ['city', 'City']];
  // the Road and River tools' note on Shift snapping, for this kind of map (and whether its areas are made yet)
  function snapHelp(box, t) {
    if (!shiftSnaps(t)) return;
    const area = areaMap(), road = t === 'road';
    const what = road ? (area ? 'the middle of an area; the road is routed through the areas between' : 'the middle of a hex; the road is routed through the hexes between, round water and rough ground')
      : (area ? 'the border between two areas; from one Shift-click to the next the river follows the borders as drawn' : 'a hex corner; from one Shift-click to the next the river follows the hex edges');
    let html = `Click places a free point. <kbd>Shift</kbd>-click snaps to ${what}. Mix both in one line; <kbd>Backspace</kbd> takes back a whole routed section.`;
    if (area && PS.ready(doc, t)) html += ' <b>Make areas</b> in the Map tab first: until then Shift-clicks are free too.';
    box.append(el('p', { className: 'help', innerHTML: html }));
  }
  function roadOptions() {
    return MM.ROAD_CLASSES.map(([id, name]) => [id, name]);
  }
  function crossingOptions() {
    return [['bridge', 'Bridge'], ['ford', 'Ford'], ['railroad', 'Railroad bridge']];
  }
  function fieldControls(box, o, onChange) {
    const rebuild = () => (onChange ? buildSelection() : buildToolOptions());
    const chipRow = (label, key, opts, swatch) => {
      const chips = MM.ui.chips(o[key], opts.map(([value, name]) => ({ value, label: name, swatch: swatch && swatch(value) })), {
        onPick: (v) => { if (onChange) snapshot(); o[key] = v; if (onChange) { onChange(); dropSnapshotIfUnchanged(); } rebuild(); },
      });
      box.append(row(label, chips, { stack: true }));
    };
    const tints = MM.Kinds.lookFor(doc).swatches(doc.style).parcels;
    chipRow('Tint', 'tint', FIELD_TINTS, (v) => { const i = MM.PARCEL_TINTS.indexOf(v); return i >= 0 ? tints[i] : 'transparent'; });
    if (o.tintStrength == null) o.tintStrength = 1;
    if (o.tint !== 'none') box.append(row('Tint strength', control(o, 'tintStrength', { type: 'range', min: 0, max: 2, step: 0.05 }, onChange)));
    chipRow('Texture', 'texture', FIELD_TEXTURES);
    // an orchard reuses the same three settings: row angle, tree size, strength
    const orchard = o.texture === 'orchard';
    box.append(row(orchard ? 'Row angle' : 'Angle', control(o, 'angle', { type: 'range', ui: 'stepper', units: '°', unitName: 'degrees', min: -90, max: 90, step: 15 }, onChange)));
    box.append(row(orchard ? 'Tree size' : 'Thickness', control(o, 'thickness', { type: 'range', min: 0.3, max: 4, step: 0.1 }, onChange)));
    box.append(row(orchard ? 'Strength' : 'Line strength', control(o, 'strength', { type: 'range', min: 0, max: 1, step: 0.05 }, onChange)));
  }

  /* ---------- tool options ---------- */
  // The tool edits a brush. Only changes to a selected object enter map history.
  const A = MM.Annotations;
  const brushes = {
    symbol: { mode:'symbol', shape:'hex', text:'A', size:45 },
    line: { mode:'line', arrow:true, weight:3, ink:1 },
    area: { mode:'area', fill:'hatch', ink:2 }
  };
  let brush = brushes.symbol, snapSymbols = true;
  function markerAt(x,y,free) {
    return free || !snapSymbols ? [x,y] : MM.Hex.center(...MM.Hex.fromPixel(x,y,doc),doc);
  }
  function annotationPanel(box, obj) {
    const m=obj || brush, mode=m.mode || 'symbol', symbol=mode==='symbol';
    const panel=el('div',{className:'ann'}); box.append(panel);
    const preview=el('canvas',{width:144,height:104,className:'ann-preview'});
    function repaint() {
      if(!symbol) return;
      const g=preview.getContext('2d');
      g.clearRect(0,0,144,104);
      A.draw(g,{...doc,hexSize:42},{...m,x:72,y:52,size:100});
    }
    const refresh=()=>{ if(obj) buildSelection(); else buildToolOptions(); drawView(); };
    const edit=(patch,rebuild=true)=>{
      if(obj) snapshot();
      Object.assign(m,{mode},patch);
      A.stamps.delete(m);
      if(obj) changed();
      if(rebuild) refresh(); else {repaint(); drawView();}
    };
    const btn=(title,label,click,opt={})=>MM.ui.button(label,click,{title,...opt});
    const NAMES={hex:'Hex',circle:'Circle',square:'Square',triangle:'Triangle',diamond:'Diamond',rectangle:'Rectangle',star:'Star',none:'None',
      text:'Text',cross:'Cross',flag:'Flag',arrow:'Arrow',anchor:'Anchor',image:'Picture',empty:'Empty'};
    // glyph choices (shape, inside): one segment each, named for screen readers
    const glyphs=(items,active,choose)=>MM.ui.segments(active,Object.entries(items).map(([value,g])=>({value,label:NAMES[value]||value,
      icon:`<span class="glyph" aria-hidden="true">${g}</span>`})),{iconOnly:true,onPick:choose,className:'glyphs'});
    const words=(items,active,choose)=>MM.ui.segments(active,Object.entries(items).map(([value,label])=>({value,label})),{onPick:choose});
    if(!obj) panel.append(row('Draw',words({symbol:'Symbols',line:'Lines',area:'Areas'},mode,key=>{brush=brushes[key]; refresh();})));
    const details=el('details',{open:!!S.moreSymbol}); details.append(el('summary',{textContent:'More options'}));
    details.ontoggle=()=>{if(details.isConnected) S.moreSymbol=details.open;};
    // exact sizes and angles get steppers, the line weight a slider (judged by eye)
    const stepRow=(target,label,key,value,min,max,step,units,unitName)=>target.append(row(label,MM.ui.stepper(value,{min,max,step,units,unit:units,unitName,
      onCommit:v=>edit({[key]:v},false)})));
    async function upload() {
      const file=el('input',{type:'file',accept:'image/png,image/svg+xml'});
      file.onchange=async()=>{
        if(!file.files[0]) return;
        try {
          const bitmap=await A.importPicture(file.files[0]);
          if(panel.isConnected) edit({inside:'image',bitmap});
        } catch { alert('Cannot read this picture. Choose a PNG or SVG.'); }
      };
      file.click();
    }
    if(symbol) {
      panel.append(preview); repaint();
      panel.append(row('Shape',glyphs(A.shapes,m.shape||'hex',shape=>edit({shape})),{stack:true}));
      panel.append(row('Inside',glyphs(A.contents,m.inside||'text',inside=>inside==='image'?upload():edit({inside})),{stack:true}));
      if(!m.inside || m.inside==='text') {
        let started=false;
        const input=MM.ui.text(m.text||'',{placeholder:'A, HQ, 116 Pz…',
          onInput:v=>{ if(obj && !started) snapshot(); started=true; m.text=v; repaint(); if(obj) changed(); else drawView(); }});
        input.addEventListener('blur',()=>{started=false;});
        panel.append(row('Text',input));
      }
    }
    const ink = m.customInk || A.palette(doc)[m.ink ?? 0];
    const inks = MM.ui.colour('annotation', ink, (colour, i) =>
      edit(i < 0 ? { customInk: colour } : { ink: i, customInk: null }),
      { style: doc.style, choices: A.palette(doc), index: m.customInk ? -1 : m.ink ?? 0 });
    panel.append(row('Ink', inks));
    function color(key, value) {
      return MM.ui.colour(key === 'background' ? 'markerFill' : 'ink', m[key] || value,
        colour => edit({ [key]: colour }), { style: doc.style, memory: 'annotation.' + key });
    }
    if(mode!=='line' && m.shape!=='none') {
      panel.append(row('Fill',words({paper:'Paper',wash:'Tint',solid:'Solid',clear:'Clear',hatch:'Hatch'},m.fill||(symbol?'paper':'wash'),fill=>edit({fill,background:null})),{stack:true}));
      details.append(row('Fill colour',color('background',doc.style.markerFill)));
    }
    if(symbol) {
      if(m.shape!=='none') panel.append(row('Edge',words({none:'None',single:'Single',double:'Double'},m.border||(doc.style.look==='imperial'?'double':'single'),border=>edit({border}))));
      stepRow(panel,'Size','size',m.size??Math.round(24*(m.scale??1)),10,160,5,'%','per cent of a hex');
      panel.append(row('Snap to hexes',MM.ui.toggle(snapSymbols,on=>{snapSymbols=on;refresh();}),{title:'Hold Alt for free placement'}));
      panel.append(MM.ui.buttons(btn('Match the grid','Fit hex',()=>{snapSymbols=true; const [x,y]=obj?markerAt(m.x,m.y):[];
        edit({size:100,shape:'hex',turn:0,...(obj?{x,y}:{})});})));
      stepRow(details,'Inside size','factor',m.factor??100,25,160,5,'%','per cent');
      stepRow(details,'Turn','turn',m.turn||0,-180,180,15,'°','degrees');
    } else {
      panel.append(row('Dashed',MM.ui.toggle(!!m.dash,on=>edit({dash:on}))));
      if(mode==='line') panel.append(row('End arrow',MM.ui.toggle(!!m.arrow,on=>edit({arrow:on}))));
    }
    details.append(row('Edge colour',color('edge',ink)));
    details.append(row('Weight',MM.ui.slider(m.weight??(doc.style.look==='imperial'?1:1.55),{min:.5,max:8,step:.05,format:v=>v.toFixed(2),onCommit:v=>edit({weight:v},false)})));
    details.append(MM.ui.buttons(btn('Use map colours and rules','Match look',()=>edit({customInk:null,edge:null,background:null,weight:null,border:null}))));
    panel.append(details);
    const style=()=>{
      const {x,y,id,points,...rest}=m;
      if(rest.inside!=='image') delete rest.bitmap;
      return {...rest,mode};
    };
    const key='hachure.annotations.1';
    let saved=[];
    try { saved=JSON.parse(localStorage.getItem(key)||'[]'); } catch {}
    const store=()=>{try{localStorage.setItem(key,JSON.stringify(saved));refresh();}catch{alert('Browser storage is full. Preset changes could not be saved.');}};
    const presets=MM.ui.buttons(); presets.classList.add('compact');
    for(const entry of saved.filter(p=>p.style.mode===mode)) {
      presets.append(btn('Apply '+entry.name,entry.name,()=>{
        if(obj) snapshot();
        const {id,x,y,points}=m;
        for(const k of Object.keys(m)) delete m[k];
        Object.assign(m,entry.style,obj?{id,x,y,points}:{});
        A.stamps.delete(m); if(obj) changed(); refresh();
      },{small:true}),btn('Remove '+entry.name,'×',()=>{saved=saved.filter(p=>p!==entry);store();},{small:true,ariaLabel:'Remove '+entry.name}));
    }
    presets.append(btn('Save current style','+ Save preset',()=>{
      const name=prompt('Preset name')?.trim(); if(!name)return;
      saved.push({name,style:style()});store();
    },{small:true}));
    panel.append(row('Presets',presets,{stack:true}));
    if(obj) panel.append(MM.ui.buttons(btn('Use this style again','Place copies',()=>{brush=brushes[mode]=style();setTool('marker');})));
    else {
      panel.append(MM.ui.hint((symbol?'Click to stamp. Alt for free placement.':'Drag to draw.')+' Esc to finish.'));
      panel.append(MM.ui.buttons(btn('Switch to Select','Done',()=>setTool('select'))));
    }
  }

  function buildToolOptions() {
    const box = $('#toolOptions');
    clearControls(box);
    const title = TOOLS.find((t) => t[0] === S.tool)[1].replace(/ \(.\)/, '');
    box.append(el('h3', { textContent: title }));
    const brushRow = () => {
      // on a map with hidden hexes the brush is as wide as it paints, in mm; on a battle map, how many hexes
      const hidden = MM.Kinds.hiddenGrid(doc), across = (r) => Math.round(((2 * r + 1) * doc.hexSize * Math.sqrt(3)) / MM.PXMM);
      if (S.brush >= brushRadii().length) S.brush = brushRadii().length - 1;
      const sizes = brushRadii().map((r, i) => { const n = 3 * r * (r + 1) + 1; return { value: i, label: String(hidden ? across(r) : n), title: hidden ? `About ${across(r)} mm across  ( [ / ] )` : `${n} ${n === 1 ? 'hex' : 'hexes'}  ( [ / ] )` }; });
      box.append(row(hidden ? 'Brush (mm)' : 'Brush (hexes)', MM.ui.segments(S.brush, sizes, { onPick: (i) => { S.brush = i; MM.analytics?.event('tool-setting', doc, { tool: S.tool, key: 'brush', index: i }); buildToolOptions(); } }), { title: 'Brush size: [ and ] change it' }));
    };
    if (S.tool === 'elev') {
      const bands = MM.Kinds.lookFor(doc).swatches(doc.style).levels;
      const levels = bands.slice(0, doc.style.levels.length).map((c, i) => ({ value: i, label: String(i), swatch: c, title: `Level ${i} (${i})` }));
      box.append(row('Level', MM.ui.chips(S.level, levels, { onPick: (i) => { S.level = i; buildToolOptions(); } }), { stack: true }));
      brushRow();
    } else if (S.tool === 'terrain') {
      const sw = MM.Kinds.lookFor(doc).swatches(doc.style).terrain;
      const kinds = ['clear', 'forest', 'field', 'water', 'marsh'].map((t, i) => {
        const name = t[0].toUpperCase() + t.slice(1);
        return { value: t, label: name, swatch: sw[t], title: `${name} (${i + 1})` };
      });
      box.append(row('Terrain', MM.ui.chips(S.terrain, kinds, { onPick: (t) => { S.terrain = t; buildToolOptions(); } }), { stack: true }));
      brushRow();
    } else if (S.tool === 'road') {
      box.append(row('Class', MM.ui.chips(S.roadCls || 'road', roadOptions(), { onPick: (id) => { S.roadCls = id; buildToolOptions(); } }), { stack: true }));
      snapHelp(box, 'road');
    } else if (S.tool === 'fort') {
      box.append(row('Shape', control(S.fortNew, 'shape', { type: 'select', options: [['bastion', 'Bastioned'], ['star', 'Star redoubt']] })));
      box.append(row('Sides', control(S.fortNew, 'sides', { type: 'range', ui: 'stepper', min: 3, max: 8, step: 1 })));
      box.append(row('Ravelins', MM.ui.toggle(S.fortNew.ravelins, (on) => (S.fortNew.ravelins = on))));
    } else if (S.tool === 'works') {
      box.append(row('Follow hex edges', MM.ui.toggle(S.snapWorks, (on) => (S.snapWorks = on))));
      box.append(row('Smooth curves', MM.ui.toggle(S.worksSmooth, (on) => (S.worksSmooth = on))));
    } else if (S.tool === 'field') {
      fieldControls(box, S.fieldNew, null);
    } else if (S.tool === 'river') {
      riverControls(box, S.riverNew, null);
      snapHelp(box, 'river');
    } else if (S.tool === 'bigriver') {
      box.append(row('Draw', MM.ui.segments(S.bigNew.mode, [['path', 'Path'], ['outline', 'Outline'], ['island', 'Island']], { onPick: (v) => { S.bigNew.mode = v; S.drawing = null; buildToolOptions(); drawView(); } })));
      if (S.bigNew.mode === 'path') box.append(row('Width (hexes)', control(S.bigNew, 'width', { type: 'range', min: 0.8, max: 5, step: 0.1 }, drawView)));
      box.append(el('p', { className: 'help', textContent: { path: 'Click along the middle of the river and press Enter: it becomes water this wide, with corners on both banks to drag into shape. The path stays as the main current for the flow streaks.', outline: 'Click round both banks and close on the first corner.', island: 'Outline an island inside a big river; paint woods on it with the Terrain brush.' }[S.bigNew.mode] }));
    } else if (S.tool === 'town') {
      S.settlementTier = S.settlementTier || 'village';
      box.append(row('Tier', MM.ui.segments(S.settlementTier, SETTLEMENT_TIERS_UI, { onPick: (v) => { S.settlementTier = v; buildToolOptions(); } })));
      box.append(el('p', { className: 'help', textContent: 'Village, Town or City. Click anywhere to place; options work across every map style.' }));
    } else if (S.tool === 'crossing') {
      if (!S.crossingKind) S.crossingKind = 'bridge';
      box.append(row('Kind', control(S, 'crossingKind', { type: 'select', options: crossingOptions() })));
    } else if (S.tool === 'house') {
      S.houseNew = S.houseNew || { shape: 'block', size: 1, rot: 0 };
      houseControls(box, S.houseNew, () => {}, buildToolOptions);
    } else if (S.tool === 'exclude') {
      const seg = (label, key, opts) => box.append(row(label, MM.ui.segments(S.exclude[key], opts.map(([value, label, title]) => ({ value, label, title })), { onPick: (v) => { S.exclude[key] = v; buildToolOptions(); drawView(); } })));
      seg('Action', 'mode', [['exclude', 'Exclude', 'Leave hexes off the board'], ['restore', 'Restore', 'Bring excluded hexes back (right-drag does this too)']]);
      seg('Select', 'shape', [['brush', 'Brush', 'Paint over hexes'], ['rect', 'Rectangle', 'Drag a box: every hex whose centre is inside it']]);
      if (S.exclude.shape === 'brush') brushRow();
      const n = MM.Layout.get(doc).excluded.length;
      box.append(el('p', { className: 'help', textContent: `${n ? n + ' hex' + (n > 1 ? 'es' : '') + ' excluded.' : 'No hexes excluded.'} Excluded hexes keep everything drawn on them: restoring brings it back. They are marked red here; the production preview (P) and export show them as they print.` }));
      excludedControls(box);
    } else if (S.tool === 'marker') {
      annotationPanel(box);
    } else if (S.tool === 'select' && coastEditable()) {
      box.append(el('p', { className: 'help', textContent: 'The map has a sea shore (World tab, Shorelines). Edit it to reshape bays, harbours and headlands, or add and delete islands.' }));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(el('button', { type: 'button', textContent: 'Edit shoreline', title: 'Drag the shore\u2019s points on the map; Esc or Done finishes' }, { click: () => editCoast(true) }));
    }
    box.dataset.has = box.childElementCount > 1 ? '1' : ''; // only the title: nothing to show
    // the brushes and the river tool also show the World tab's card for the real-world data they match
    const world = $('#toolWorld');
    world.dataset.has = MM.GeoPanel.toolCard(world, S.tool) ? '1' : '';
    updateEditEmpty();
  }

  /* ---------- trace image panel ---------- */
  function syncTraceImage() {
    const t = doc.trace;
    if (!t) { S.traceImg = null; return; }
    if (S.traceImg && S.traceImg.id === t.id) return;
    const id = t.id;
    S.traceImg = { id, loading: true };
    S.traceImg.ready = MM.Trace.getBlob(id)
      .then((b) => (b ? createImageBitmap(b) : null))
      .catch(() => null)
      .then((bmp) => {
        if (!S.traceImg || S.traceImg.id !== id) return;
        S.traceImg = bmp ? { id, bmp } : { id, missing: true };
        buildTraceForm(); buildToolOptions(); drawView();
      });
  }
  function loadTraceDialog(replace) {
    const inp = $('#imageInput');
    inp.value = '';
    inp.onchange = () => { const f = inp.files[0]; if (f) loadTraceFile(f, replace); };
    inp.click();
  }
  async function loadTraceFile(file, replace) {
    let bmp;
    try { bmp = await createImageBitmap(file); } catch (e) { alert('Could not read that image. Use a PNG, JPG or WebP file.'); return; }
    const id = MM.uid(), old = doc.trace;
    await MM.Trace.putBlob(id, file);
    snapshot();
    const t = Object.assign(MM.Trace.defaults(), old || {}, { id, name: file.name || 'image', w: bmp.width, h: bmp.height });
    if (replace && old) t.scale = (old.scale * old.w) / bmp.width; // keep the same size on the map
    else Object.assign(t, MM.Trace.fitPlacement(doc, bmp.width, bmp.height), { visible: true, locked: false });
    doc.trace = t;
    MM.analytics?.event('trace-load', doc);
    S.traceImg = { id, bmp };
    traceChanged(); buildTraceForm(); syncTools();
    if (!replace) setTool('trace'); else buildToolOptions();
  }
  async function clearOldTraces() {
    if (!confirm('Remove other trace images from this browser? The current map and previous draft keep their images. Older files saved without an embedded image may need the original image again.')) return;
    try {
      const keep = [doc.trace?.id];
      for (const text of [drafts.raw(), drafts.previous()]) if (text) keep.push(JSON.parse(text).trace?.id);
      const n = await MM.Trace.removeOthers(keep);
      flash(n + ' stored trace image(s) removed.');
    } catch { alert('Could not safely clear stored images.'); }
  }
  function buildTraceForm() {
    const host = $('#traceSection');
    rememberGroups(host);
    clearControls(host);
    const t = doc.trace;
    const summary = !t ? 'None loaded' : `${t.visible ? Math.round((t.opacity ?? 1) * 100) + '% opacity' : 'Hidden'} · ${t.name}`;
    host.append(category('Overlay'));
    const part = inspectorGroup(host, 'trace', 'Trace image', summary, tileSample('map-trace'), false, 'map');
    const box = part.body;
    box.id = 'traceForm';
    const cleanup = el('button', { textContent: 'Clear other stored images…' }, { click: clearOldTraces });
    if (!t) {
      const br = el('div', { className: 'btnrow' });
      br.append(el('button', { textContent: 'Load image…' }, { click: () => loadTraceDialog() }));
      box.append(br, el('p', { className: 'help', textContent: 'Or drop an image on the map. Visible images appear in PNG and PDF exports.' }), cleanup);
      return;
    }
    const upd = () => traceChanged();
    box.append(cleanup);
    box.append(el('p', { className: 'help', textContent: `${t.name} · ${t.w}×${t.h}px`, title: t.name }));
    if (S.traceImg && S.traceImg.missing) {
      box.append(el('p', { className: 'help warn', textContent: 'This image is not stored in this browser. Pick the same file again to show it; its placement is kept.' }));
      box.append(el('div', { className: 'btnrow' }, {}));
      box.lastChild.append(el('button', { textContent: 'Find image…', className: 'primary' }, { click: () => loadTraceDialog(true) }));
    }
    box.append(row('Show & export (O)', control(t, 'visible', { type: 'check' }, upd)));
    box.append(row('Opacity', control(t, 'opacity', { type: 'range', min: 0.05, max: 1, step: 0.01 }, upd)));
    box.append(row('Blend', control(t, 'blend', { type: 'select', options: [['normal', 'Normal'], ['multiply', 'Multiply (lines only)']] }, upd)));
    box.append(row('Greyscale', control(t, 'gray', { type: 'check' }, upd)));
    box.append(row('Contrast', control(t, 'contrast', { type: 'range', min: 0.5, max: 3, step: 0.05 }, upd)));
    box.append(row('Fade map', control(t, 'dim', { type: 'range', min: 0, max: 0.9, step: 0.01 }, upd)));
    box.append(row('Hex outline on top', control(t, 'grid', { type: 'check' }, upd)));
    box.append(row('Lock in place', control(t, 'locked', { type: 'check' }, () => { upd(); buildToolOptions(); })));
    // placement, shown in mm on the sheet
    const mm = (v) => +(v / MM.PXMM).toFixed(1);
    const num = (val, opt, set) => MM.ui.stepper(val, { disabled: t.locked, ...opt,
      onCommit: (v) => { mergedSnapshot(t, opt.key); set(v); dropSnapshotIfUnchanged(); upd(); buildTraceForm(); } });
    const mmOpt = { step: 0.5, decimals: 1, unit: 'mm', unitName: 'millimetres' };
    box.append(row('Centre across', num(mm(t.x), { ...mmOpt, key: 'x' }, (v) => (t.x = v * MM.PXMM))));
    box.append(row('Centre down', num(mm(t.y), { ...mmOpt, key: 'y' }, (v) => (t.y = v * MM.PXMM))));
    box.append(row('Width', num(mm(t.w * t.scale), { ...mmOpt, min: 1, key: 'w' }, (v) => { if (v > 0) t.scale = (v * MM.PXMM) / t.w; })));
    box.append(row('Rotation', num(+(t.rot || 0).toFixed(2), { step: 15, decimals: 2, unit: '°', unitName: 'degrees', min: -180, max: 180, key: 'rot' }, (v) => (t.rot = ((v + 540) % 360) - 180))));
    const br = el('div', { className: 'btnrow' });
    br.append(
      el('button', { textContent: 'Align by two points', disabled: !(S.traceImg && S.traceImg.bmp) }, { click: startAlign }),
      el('button', { textContent: 'Fit to map', disabled: t.locked }, { click: () => { snapshot(); Object.assign(t, MM.Trace.fitPlacement(doc, t.w, t.h)); upd(); buildTraceForm(); } }),
      el('button', { textContent: 'Replace…' }, { click: () => loadTraceDialog(true) }),
      el('button', { textContent: 'Remove', className: 'danger' }, { click: () => { snapshot(); delete doc.trace; S.align = null; syncTools(); syncTraceImage(); upd(); buildTraceForm(); buildToolOptions(); } }),
    );
    box.append(br);
  }

  /* ---------- lone building controls (Building tool options and a selected building) ---------- */
  function houseControls(box, o, upd, rebuild) {
    if (o.size == null) o.size = 1;
    if (o.rot == null) o.rot = 0;
    box.append(row('Shape', control(o, 'shape', { type: 'select', options: [['block', 'Block'], ['pair', 'Pair'], ['L', 'L-shape'], ['U', 'U courtyard']] }, upd)));
    box.append(row('Size', control(o, 'size', { type: 'range', min: 0.5, max: 2, step: 0.05 }, upd)));
    box.append(row('Rotation', control(o, 'rot', ROTATION, upd)));
    box.append(el('div', { className: 'btnrow' }));
    box.lastChild.append(el('button', { textContent: 'Rotate 90°' }, { click: () => { snapshot(); o.rot = ((o.rot + 90 + 180) % 360) - 180; upd(); rebuild(); } }));
    return box.lastChild;
  }

  /* ---------- selection panel ---------- */
  /* ---------- an area map's key places, areas and corners (the rules are in js/areas.js) ---------- */
  function areaPanel(box, s, focusName) {
    const Ar = MM.Areas, A = doc.areas, o = s.obj, p = A.params;
    if (s.type === 'key') {
      box.append(el('h3', { textContent: 'Key place' }));
      const name = control(o, 'name', { type: 'text' }, () => saveSoon());
      box.append(row('Name', name));
      box.append(row('Size', MM.ui.segments(o.size || 'auto', [
        ['auto', 'Auto'],
        ['small', 'Small'],
        ['medium', 'Med'],
        ['large', 'Large'],
      ], { onPick: (v) => {
        snapshot();
        if (v === 'auto') delete o.size; else o.size = v;
        dropSnapshotIfUnchanged();
        saveSoon();
      } }), { stack: true, title: 'Optional target size for this key place\'s area the next time areas are made' }));
      box.append(el('p', { className: 'help', textContent: 'This spot gets an area of its own, roughly centred on it, the next time the areas are made (Map tab). The name is only for you; it is not printed.' }));
      const br = el('div', { className: 'btnrow' });
      br.append(el('button', { textContent: 'Delete', className: 'danger' }, { click: deleteSelection }));
      box.append(br);
      if (focusName) setTimeout(() => name.focus(), 0);
      return;
    }
    if (s.type === 'acorner') {
      box.append(el('h3', { textContent: 'Corner' }));
      box.append(el('p', { className: 'help', textContent: 'Drag it: the borders that meet here bend with it. A corner on the sheet edge slides along the edge.' }));
      return;
    }
    if (s.type === 'aborder') {
      const l = o.l !== null ? Ar.areaById(A, o.l) : null, r = o.r !== null ? Ar.areaById(A, o.r) : null;
      const nameOf = (a) => (!a ? 'Edge' : a.water ? 'Water' : `Area ${a.n}`);
      box.append(el('h3', { textContent: 'Border' }));
      box.append(row('Length', el('span', { textContent: `${Ar.borderLengthMM(o).toFixed(1)} mm` })));
      box.append(row('Between', el('span', { textContent: `${nameOf(l)} & ${nameOf(r)}` })));
      box.append(el('p', { className: 'help', textContent: 'Drag the border to bend it smoothly between its corners.' }));
      if (l && r && !l.water && !r.water) {
        box.append(MM.ui.buttons(
          MM.ui.button('Collapse', () => {
            snapshot();
            if (!Ar.collapseBorder(doc, o.id)) { dropSnapshotIfUnchanged(); flash('This border cannot be collapsed safely.'); return; }
            areaStatsMemo = null; S.sel = null; buildSelection(); buildMapForm(); changed();
          }, { title: 'Turn this border into a 4-way corner to break the connection between the two areas' }),
          MM.ui.button('Remove', () => {
            snapshot();
            const keep = l.n <= r.n ? l : r, gone = keep === l ? r : l;
            if (!Ar.merge(doc, keep.id, gone.id)) { dropSnapshotIfUnchanged(); return; }
            areaStatsMemo = null; S.sel = { type: 'area', obj: keep }; buildSelection(); buildMapForm(); changed();
          }, { tone: 'danger', title: 'Merge the two areas across this border' }),
        ));
      }
      return;
    }
    if (s.group) {
      S.areaClear = null;
      box.append(el('h3', { textContent: `${s.group.length} areas` }));
      box.append(el('p', { className: 'help', textContent: s.group.map((a) => a.n).sort((a, b) => a - b).join(', ') + '. Shift-click an area to add it or take it out.' }));
      areaTerrainPanel(box, s.group);
      return;
    }
    const m = Ar.measure(A, o.id), small = m.clear < p.min - 0.5, wide = m.across > p.max + 0.5;
    S.areaClear = { id: o.id, x: m.x, y: m.y, r: (m.clear / 2) * MM.PXMM, small };
    box.append(el('h3', { textContent: `Area ${o.n}` }));
    box.append(row('Clear space', el('span', { textContent: `${m.clear.toFixed(0)} mm` + (small ? ` · under ${p.min} mm` : ''), style: small ? 'color:#c0392b' : '' })));
    box.lastChild.title = 'The largest circle that fits inside the area: the room for counters';
    box.append(row('Across', el('span', { textContent: `${m.across.toFixed(0)} mm` + (wide ? ` · over ${p.max} mm` : ''), style: wide ? 'color:#b9770e' : '' })));
    const nb = Ar.neighbours(A, o.id).filter((a) => !a.water).sort((a, b) => a.n - b.n);
    box.append(row('Neighbours', el('span', { textContent: String(nb.length) }), { title: 'Land areas sharing a border with this area' }));
    const cutting = S.cutArea && S.cutArea.id === o.id;
    box.append(row('Split', MM.ui.buttons(
      MM.ui.button(cutting ? 'Cancel cut' : 'Draw cut', () => {
        S.cutArea = cutting ? null : { id: o.id };
        buildSelection();
        drawView();
      }, { pressed: cutting, title: 'Drag a line across this area to split it in two. Escape cancels.' }),
      MM.ui.button('Halve', () => {
        snapshot();
        const created = Ar.autoSplit(doc, o.id);
        if (!created) { dropSnapshotIfUnchanged(); flash('Could not halve this area cleanly.'); return; }
        S.cutArea = null; areaStatsMemo = null; buildSelection(); buildMapForm(); changed();
      }, { title: 'Split this area across its middle, perpendicular to its long axis' }),
    )));
    if (cutting) box.append(MM.ui.hint('Drag a line across the area to split it. Press <b>Esc</b> or click outside to cancel.'));
    if (nb.length) {
      const chips = el('div', { className: 'chips' });
      for (const a of nb) chips.append(el('button', { textContent: String(a.n), title: `Merge area ${a.n} into area ${o.n}` }, {
        mouseenter: () => { S.hoverArea = a; drawView(); },
        mouseleave: () => { S.hoverArea = null; drawView(); },
        click: () => { snapshot(); Ar.merge(doc, o.id, a.id); areaStatsMemo = null; S.hoverArea = null; S.sel = { type: 'area', obj: o }; buildSelection(); buildMapForm(); changed(); },
      }));
      box.append(row('Merge with', chips, { stack: true, title: 'The neighbour becomes part of this area, which keeps its number' }));
    }
    areaTerrainPanel(box, [o]);
  }
  // the areas picked: one, or several with Shift-click
  const selectedAreas = () => (S.sel && S.sel.type === 'area' ? (S.sel.group || [S.sel.obj]).slice() : []);
  /* Terrain by area (js/area-terrain.js): a preset for the picked areas, its cover, and Reroll. Every change paints
     the hexes again at once, as one undo step; hexes painted by hand are kept. */
  function areaTerrainPanel(box, list) {
    const AT = MM.AreaTerrain, ids = list.map((a) => a.id), entries = ids.map((id) => AT.entry(doc, id));
    const same = entries.every((e) => (e && e.p) === (entries[0] && entries[0].p)) ? (entries[0] && entries[0].p) || 'none' : null;
    const sw = MM.Kinds.lookFor(doc).swatches(doc.style).terrain;
    const paint = (edit) => {
      snapshot();
      edit();
      AT.apply(doc);
      dropSnapshotIfUnchanged();
      changed();
      buildSelection();
    };
    box.append(el('h4', { textContent: 'Terrain' }));
    const presets = [{ value: 'none', label: 'None', title: 'No preset: terrain painted here by a preset is taken away; hand painting stays' },
      ...Object.entries(AT.PRESETS).map(([k, P]) => ({ value: k, label: P.label, swatch: sw[k === 'farmland' ? 'field' : k === 'open' ? 'clear' : P.main],
        title: k === 'open' ? 'Open ground with a few copses' : `Mostly ${P.label.toLowerCase()}, in natural patches that carry on across borders into neighbours with the same preset` }))];
    box.append(row('Preset', MM.ui.chips(same, presets, { onPick: (k) => paint(() => AT.assign(doc, ids, k === 'none' ? null : k)) }), { stack: true }));
    const set = entries.filter(Boolean);
    if (!set.length) {
      box.append(el('p', { className: 'help', textContent: 'Pick a preset to paint these areas. Shift-click more areas to paint them together.' }));
      return;
    }
    const max = Math.min(...set.map((e) => AT.PRESETS[e.p].max)), mean = set.reduce((v, e) => v + e.c, 0) / set.length;
    const S0 = AT.sheet(doc), now = AT.coverage(doc, ids, S0), hand = AT.handCount(doc, ids, S0);
    const slider = MM.ui.slider(Math.round(mean * 100), { min: 0, max: Math.round(max * 100), step: 1, format: (v) => `${v}%`,
      onCommit: (v) => paint(() => AT.setCover(doc, ids, v / 100)) });
    box.append(row(same === 'open' ? 'Copses' : 'Cover', slider, { title: 'How much of the area its preset\'s terrain covers (for Open, the copses). The patches come out close to it.' }));
    const parts = AT.ORDER.filter((t) => now[t] >= 0.005).map((t) => `${t} ${Math.round(now[t] * 100)}%`);
    box.append(el('p', { className: 'help', textContent: `Now: ${parts.length ? parts.join(', ') : 'open'}.` + (hand ? ` ${hand} hex${hand > 1 ? 'es' : ''} painted by hand ${hand > 1 ? 'are' : 'is'} kept.` : '') }));
    const br = el('div', { className: 'btnrow' });
    br.append(el('button', { textContent: 'Reroll', title: 'New patches in these areas (areas rerolled together stay one landscape)' }, { click: () => paint(() => AT.reroll(doc, ids)) }));
    box.append(br);
  }

  /* ---------- panels for a campaign map's towns, roads and settlements ---------- */
  const fmtPop = (n) => (n ? `${n.toLocaleString()} people` : 'size not known');
  function pointPanel(box, n) {
    const ed = doc.network.edits, sel = { type: 'point', id: n.id };
    box.append(el('h3', { textContent: n.key ? 'Key town' : 'Town' }));
    const name = MM.ui.text(n.name, { onCommit: (raw) => {
      const v = raw.trim();
      if (!v || v === n.name) { name.value = n.name; return; }
      snapshot(); C.rename(doc, n.id, v); dropSnapshotIfUnchanged(); changed(); buildSelection();
    } });
    box.append(row('Name', name));
    box.append(row('Key town', MM.ui.toggle(!!n.key, (on) => { snapshot(); C.setKey(doc, n.id, on); campaignRegen(sel); }),
      { title: 'A key town is always a point and gets chaussées to its neighbouring key towns' }));
    box.append(row('Always a point', MM.ui.toggle(ed.pinned.includes(n.id), (on) => { snapshot(); C.pin(doc, n.id, on); campaignRegen(sel); }),
      { title: 'Kept as a point whatever the spacing and the towns round it' }));
    const kind = (MM.Places.CODES[n.code] || n.code || '').replace(/^./, (c) => c.toUpperCase());
    box.append(el('p', { className: 'help', textContent: `${fmtPop(n.pop)} · ${kind} · ${MM.Geo.fmtLatLon(n.lat, n.lon)}${ed.moved[n.id] ? ' · moved by hand' : ''}` }));
    const byId = new Map(doc.network.nodes.map((q) => [q.id, q])), roads = C.edgesAt(doc, n.id);
    if (roads.length) box.append(el('p', { className: 'help', innerHTML: roads.map((e) => { const o = byId.get(e.a === n.id ? e.b : e.a); const out = C.bandOf(doc, e); return `→ ${o ? o.name : '?'}: ${C.roadDist(doc, e).toFixed(1)} km${out ? ` <b>(${out === 'long' ? 'longer' : 'shorter'} than the band)</b>` : ''}${e.major ? ', chaussée' : ''}`; }).join('<br>') }));
    const br = el('div', { className: 'btnrow' });
    if (ed.moved[n.id]) br.append(el('button', { textContent: 'Back to its place', title: 'Put the town back where it really is' }, { click: () => {
      const [x, y] = MM.Geo.toMap(doc.geo, n.lat, n.lon);
      snapshot(); C.movePoint(doc, n.id, x, y); delete ed.moved[n.id]; doc.network.made = C.madeKey(doc.network.params, ed); dropSnapshotIfUnchanged(); changed(); buildSelection();
    } }));
    if (n.labelDx != null) br.append(el('button', { textContent: 'Name back in place', title: 'Let the map place the name again' }, { click: () => { snapshot(); C.placeName(doc, n.id, null); changed(); buildSelection(); } }));
    br.append(el('button', { textContent: 'Remove', className: 'danger', title: 'Take the town away: the gap is refilled and the roads are made again' }, { click: deleteSelection }));
    box.append(br);
    box.append(el('p', { className: 'help', innerHTML: 'Drag the dot to move the town, the name to move the name. <kbd>Del</kbd> removes the town. Everything set here is kept when the network is made again.' }));
    return name;
  }
  function netRoadPanel(box, r) {
    const e = C.edgeById(doc, r.id);
    box.append(el('h3', { textContent: r.cls === 'main' ? 'Chaussée' : r.cls === 'railroad' ? 'Railroad' : r.cls === 'track' ? 'Track' : 'Road' }));
    if (!e) return;
    const A = C.nodeById(doc, e.a), B = C.nodeById(doc, e.b);
    const bd = C.band(doc, doc.network.params), out = C.bandOf(doc, e);
    box.append(el('p', { className: 'help', textContent: `${A ? A.name : '?'} – ${B ? B.name : '?'}: ${C.roadDist(doc, e).toFixed(1)} km town to town, ${e.km.toFixed(1)} km along the road.`
      + (out ? ` ${out === 'long' ? 'Longer' : 'Shorter'} than the band (${+bd.loKm.toFixed(1)}–${+bd.hiKm.toFixed(1)} km): ${out === 'long' ? 'no town to put between' : 'a town kept close by hand'}.` : '') }));
    const cls = MM.ui.select(r.cls, [['main', 'Chaussée'], ['road', 'Road'], ['track', 'Track'], ['railroad', 'Railroad']],
      (v) => { snapshot(); C.setClass(doc, r.id, v); dropSnapshotIfUnchanged(); changed(); buildSelection(); MM.GeoPanel.build(); });
    box.append(row('Class', cls));
    box.append(row('Width', control(r, 'w', { type: 'range', min: 0.3, max: 2.5, step: 0.05 }, () => changed())));
    const br = el('div', { className: 'btnrow' });
    if (r.hand) br.append(el('button', { textContent: 'Reset shape', title: 'Let the generator draw this road\'s line again' }, { click: () => { snapshot(); C.resetShape(doc, r.id); campaignRegen({ type: 'road', id: r.id }); } }));
    br.append(el('button', { textContent: 'Delete road', className: 'danger' }, { click: () => { S.sel = { type: 'road', obj: r }; deleteSelection(); } }));
    box.append(br);
    box.append(el('p', { className: 'help', innerHTML: `${r.hand ? 'Shaped by hand: kept when the network is made again. ' : ''}Drag a point on it to reshape it; drag an end onto another town to join the road there instead. Double-click adds a point, <kbd>Del</kbd> removes it.` }));
  }
  // graph view: a town, a road or a settlement of the graph
  function graphPanel(box, s) {
    const o = s.obj, net = doc.network, bd = C.band(doc, net.params), band = `${+bd.loKm.toFixed(1)}–${+bd.hiKm.toFixed(1)} km`, br = el('div', { className: 'btnrow' });
    if (s.type === 'gnode') {
      box.append(el('h3', { textContent: o.name }));
      const kind = (MM.Places.CODES[o.code] || o.code || '').replace(/^./, (c) => c.toUpperCase());
      box.append(el('p', { className: 'help', textContent: `${o.key ? 'Key town · ' : ''}${fmtPop(o.pop)} · ${kind}${net.edits.moved[o.id] ? ' · moved' : ''}${net.edits.pinned.includes(o.id) ? ' · added or kept by hand' : ''}` }));
      const byId = new Map(net.nodes.map((q) => [q.id, q])), roads = C.edgesAt(doc, o.id);
      box.append(el('p', { className: 'help', innerHTML: roads.length ? roads.map((e) => { const q = byId.get(e.a === o.id ? e.b : e.a), out = C.bandOf(doc, e); return `→ ${q ? q.name : '?'}: ${C.roadDist(doc, e).toFixed(1)} km${out ? ` <b>(${out === 'long' ? 'longer' : 'shorter'} than ${band})</b>` : ''}`; }).join('<br>') : 'No roads yet: Shift-drag from it to another town to join them.' }));
      br.append(el('button', { textContent: 'Remove town', className: 'danger', title: 'Take it off the map: it goes back among the settlements and can be added again' }, { click: deleteSelection }));
      box.append(br);
      box.append(el('p', { className: 'help', innerHTML: 'Drag to move it. <b>Shift</b>-drag to another town to join them. <kbd>Del</kbd> takes it off the map.' }));
    } else if (s.type === 'gedge') {
      const A = C.nodeById(doc, o.a), B = C.nodeById(doc, o.b), out = C.bandOf(doc, o);
      box.append(el('h3', { textContent: 'Road' }));
      box.append(el('p', { className: 'help', textContent: `${A ? A.name : '?'} – ${B ? B.name : '?'}: ${C.roadDist(doc, o).toFixed(1)} km${out ? `, ${out === 'long' ? 'longer' : 'shorter'} than ${band}` : `, within ${band}`}${o.major ? ' · chaussée' : ''}` }));
      br.append(el('button', { textContent: 'Remove road', className: 'danger' }, { click: deleteSelection }));
      box.append(br);
      box.append(el('p', { className: 'help', innerHTML: '<kbd>Del</kbd> removes the road. It stays away when the network is made again.' }));
    } else {
      const removed = net.edits.removed.includes(o.id), kind = (MM.Places.CODES[o.code] || o.code || '').replace(/^./, (c) => c.toUpperCase());
      box.append(el('h3', { textContent: o.name }));
      box.append(el('p', { className: 'help', textContent: `${fmtPop(o.pop)} · ${kind}${removed ? ' · taken off by hand' : ''}` }));
      br.append(el('button', { className: 'primary', textContent: 'Add town', title: 'Make it a town of the map (no roads until you join it)' }, { click: () => { snapshot(); const n = C.graphAddTown(doc, o); S.sel = n ? { type: 'gnode', obj: n } : null; graphEdited(); } }));
      box.append(br);
      box.append(el('p', { className: 'help', textContent: 'Not a town of the map. Double-click a settlement to add it straight away.' }));
    }
  }
  function placePanel(box, p) {
    box.append(el('h3', { textContent: 'Settlement' }));
    const kind = (MM.Places.CODES[p.code] || p.code || '').replace(/^./, (c) => c.toUpperCase());
    box.append(el('p', { className: 'help', textContent: `${p.name} · ${fmtPop(p.pop)} · ${kind}` }));
    const br = el('div', { className: 'btnrow' });
    br.append(el('button', { className: 'primary', textContent: 'Make it a point', title: 'Always a point from now on: the roads are made again round it' }, { click: () => { snapshot(); C.pin(doc, p.id); campaignRegen({ type: 'point', id: p.id }); } }));
    box.append(br);
    box.append(el('p', { className: 'help', textContent: 'Not a point of the network. Points are chosen by size and spacing; making this one a point keeps it whatever they say.' }));
  }

  function buildSelection(focusName) {
    const box = $('#selection');
    clearControls(box);
    const s = S.sel;
    box.hidden = !s;
    updateEditEmpty();
    // the Shorelines card's Edit / Done button follows the mode
    if (coastEditing() !== !!buildSelection.coast) { buildSelection.coast = coastEditing(); MM.GeoPanel.build(); }
    if (S.cutArea && (!s || s.type !== 'area' || s.group || s.obj.id !== S.cutArea.id)) S.cutArea = null;
    if (!s) { buildSelection.last = null; return; }
    if (s.obj !== buildSelection.last) { buildSelection.last = s.obj; setTab('edit'); }
    const o = s.obj, upd = () => changed();
    let focusEl = null;
    if (s.type === 'gnode' || s.type === 'gedge' || s.type === 'gplace') { graphPanel(box, s); return; }
    if (s.type === 'coast') { coastPanel(box, s); return; }
    if (s.type === 'key' || s.type === 'area' || s.type === 'acorner' || s.type === 'aborder') { areaPanel(box, s, focusName); return; }
    if (campaign() && (s.type === 'point' || s.type === 'pointLabel' || s.type === 'place' || (s.type === 'road' && o.net))) {
      if (s.type === 'road') netRoadPanel(box, o);
      else if (s.type === 'place') placePanel(box, o);
      else focusEl = pointPanel(box, o);
      if (focusName && focusEl) setTimeout(() => { focusEl.focus(); focusEl.select && focusEl.select(); }, 0);
      return;
    }
    if (s.type === 'town' || s.type === 'townLabel') {
      box.append(el('h3', { textContent: 'Settlement' }));
      const name = control(o, 'name', { type: 'text' }, upd);
      focusEl = name;
      box.append(row('Name', name));
      const tier = MM.settlementTier(o);
      o.tier = tier;
      const tierChips = MM.ui.segments(tier, SETTLEMENT_TIERS_UI, {
          onPick: (v) => {
            if (o.tier === v) return;
            snapshot();
            const prevDef = MM.SETTLEMENT_TIERS[o.tier];
            const nextDef = MM.SETTLEMENT_TIERS[v];
            o.tier = v;
            o.layout = nextDef.layout;
            o.count = nextDef.count;
            o.spread = nextDef.spread;
            if (o.name && prevDef && o.name.startsWith(prevDef.label + ' ') && /^\d+$/.test(o.name.slice(prevDef.label.length + 1))) {
              o.name = nextDef.label + o.name.slice(prevDef.label.length);
            }
            S.settlementTier = v;
            upd(); buildSelection();
          },
      });
      box.append(row('Tier', tierChips));
      if (!o.layout) o.layout = MM.SETTLEMENT_TIERS[tier].layout;
      const fill = o.layout === 'fill';
      box.append(row('Layout', control(o, 'layout', { type: 'select', options: [['roads', 'Along roads'], ['fill', 'Fill area']] }, () => { upd(); buildSelection(); })));
      if (o.count == null) o.count = MM.SETTLEMENT_TIERS[tier].count;
      box.append(row('Buildings', control(o, 'count', { type: 'range', min: 1, max: 150, step: 1 }, upd)));
      if (o.spread == null) o.spread = MM.SETTLEMENT_TIERS[tier].spread;
      box.append(row('Spread', control(o, 'spread', { type: 'range', min: 0.3, max: 3, step: 0.05 }, upd)));
      if (o.bsize == null) o.bsize = 1;
      box.append(row('Building size', control(o, 'bsize', { type: 'range', min: 0.5, max: 2, step: 0.05 }, upd)));
      if (!o.walls) o.walls = o.walled ? 'wall' : 'none';
      delete o.walled;
      const updWalls = () => { upd(); buildSelection(); };
      box.append(row('Walls', control(o, 'walls', { type: 'select', options: [['none', 'None'], ['wall', 'Wall (farm / church)'], ['bastion', 'Bastioned']] }, updWalls)));
      if (o.walls !== 'none') {
        if (!o.ground) o.ground = 'none';
        box.append(row('Inside walls', control(o, 'ground', { type: 'select', options: [['none', 'Plain'], ['pale', 'Pale ground'], ['grey', 'Grey stone'], ['rose', 'Rose wash']] }, upd)));
      }
      if (o.walls === 'bastion') {
        if (!o.rampart) o.rampart = 'earth';
        box.append(row('Rampart', control(o, 'rampart', { type: 'select', options: [['earth', 'Earthwork'], ['stone', 'Stone (grey)']] }, upd)));
      }
      if (o.labelSize == null) o.labelSize = doc.style.labelSize;
      box.append(row('Label size', control(o, 'labelSize', { type: 'range', min: 0.08, max: 0.6, step: 0.01 }, upd)));
      if (o.labelRot == null) o.labelRot = doc.style.labelRot;
      box.append(row('Label rotation', control(o, 'labelRot', ROTATION, upd)));
      box.append(el('div', { className: 'btnrow' }, {}));
      box.lastChild.append(
        el('button', { textContent: 'Reshuffle buildings' }, { click: () => { snapshot(); o.seed = Math.floor(Math.random() * 1e9); upd(); } }),
        el('button', { textContent: 'Delete', className: 'danger' }, { click: deleteSelection }),
      );
      box.append(el('p', { className: 'help', textContent: (fill ? 'Fill area: Spread sets how much ground the settlement covers, keeping clear of roads. ' : '') + 'Drag to move; drag the name to move the label.' }));
    } else if (s.type === 'crossing') {
      box.append(el('h3', { textContent: 'Crossing' }));
      if (!o.kind) o.kind = 'bridge';
      box.append(row('Kind', control(o, 'kind', { type: 'select', options: crossingOptions() }, upd)));
      box.append(el('p', { className: 'help', textContent: 'Sits square across the nearest river and replaces any automatic road bridge underneath it.' }));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(el('button', { textContent: 'Delete', className: 'danger' }, { click: deleteSelection }));
    } else if (s.type === 'house') {
      box.append(el('h3', { textContent: 'Building' }));
      const br = houseControls(box, o, upd, () => buildSelection());
      br.append(el('button', { textContent: 'Delete', className: 'danger' }, { click: deleteSelection }));
      box.append(el('p', { className: 'help', textContent: 'Near a road it sits on the road edge and turns with the road; rotation is then added to the road direction.' }));
    } else if (s.type === 'label') {
      box.append(el('h3', { textContent: 'Label' }));
      const t = control(o, 'text', { type: 'text' }, upd);
      focusEl = t;
      box.append(row('Text', t));
      box.append(row('Font', control(o, 'font', { type: 'select', options: MM.FONTS }, upd)));
      box.append(row('Weight', control(o, 'weight', { type: 'select', options: [400, 500, 600, 700], numeric: true }, upd)));
      box.append(row('Size', control(o, 'size', { type: 'range', min: 6, max: doc.hexSize * 1.5, step: 1 }, upd)));
      box.append(row('Rotation', control(o, 'rot', ROTATION, upd)));
      if (o.spacing == null) o.spacing = doc.style.labelSpacing;
      box.append(row('Letter spacing', control(o, 'spacing', { type: 'range', min: -0.5, max: 3, step: 0.05 }, upd)));
      if (!o.color) o.color = doc.style.labelColor;
      box.append(row('Colour', control(o, 'color', { type: 'color' }, upd)));
      box.append(row('Italic', control(o, 'italic', { type: 'check' }, upd)));
      box.append(row('Align', control(o, 'align', { type: 'select', options: [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']] }, upd)));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(el('button', { textContent: 'Delete', className: 'danger' }, { click: deleteSelection }));
    } else if (s.type === 'marker') {
      box.append(el('h3', { textContent: ({line:'Line',area:'Area'})[o.mode] || 'Symbol' }));
      annotationPanel(box,o);
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(el('button', { textContent: 'Delete', className: 'danger' }, { click: deleteSelection }));
    } else if (s.type === 'road') {
      const isRail = o.cls === 'railroad';
      box.append(el('h3', { textContent: isRail ? 'Railroad' : 'Road' }));
      if (o.w == null) o.w = 1;
      if (!o.cls) o.cls = 'road';
      box.append(row('Class', control(o, 'cls', { type: 'select', options: roadOptions() }, () => { o.w = MM.ROAD_CLASSES.find((c) => c[0] === o.cls)[2]; S.roadCls = o.cls; upd(); buildSelection(); })));
      box.append(row('Width', control(o, 'w', { type: 'range', min: 0.3, max: 2.5, step: 0.05 }, upd)));
      box.append(el('p', { className: 'help', innerHTML: `${o.pts.length} points · double-click adds one · <kbd>Del</kbd> removes one${shiftSnaps('road') && !o.net ? ` · <kbd>Shift</kbd>-drag snaps a point to ${areaMap() ? 'an area' : 'a hex'}` : ''}` }));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(el('button', { textContent: isRail ? 'Delete railroad' : 'Delete road', className: 'danger' }, { click: () => { S.sel = { type: 'road', obj: o }; deleteSelection(); } }));
    } else if (s.type === 'fort') {
      box.append(el('h3', { textContent: 'Fort' }));
      const updShape = () => { upd(); buildSelection(); };
      box.append(row('Shape', control(o, 'shape', { type: 'select', options: [['bastion', 'Bastioned'], ['star', 'Star redoubt']] }, updShape)));
      box.append(row('Sides', control(o, 'sides', { type: 'range', min: 3, max: 8, step: 1 }, upd)));
      box.append(row('Size', control(o, 'size', { type: 'range', min: 0.4, max: 3, step: 0.05 }, upd)));
      box.append(row('Rotation', control(o, 'rot', ROTATION, upd)));
      if (o.shape !== 'star') {
        box.append(row('Bastion size', control(o, 'bastion', { type: 'range', min: 0.3, max: 1.8, step: 0.05 }, upd)));
        box.append(row('Ravelins', control(o, 'ravelins', { type: 'check' }, upd)));
      }
      box.append(row('Barracks', control(o, 'barracks', { type: 'check' }, upd)));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(el('button', { textContent: 'Delete fort', className: 'danger' }, { click: deleteSelection }));
    } else if (s.type === 'work') {
      box.append(el('h3', { textContent: 'Entrenchment' }));
      box.append(row('Smooth curves', control(o, 'smooth', { type: 'check' }, upd)));
      box.append(el('p', { className: 'help', innerHTML: `${o.pts.length} points · ticks mark the front · double-click adds one` }));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(
        el('button', { textContent: 'Flip side' }, { click: () => { snapshot(); o.flip = !o.flip; upd(); } }),
        el('button', { textContent: 'Delete entrenchment', className: 'danger' }, { click: () => { S.sel = { type: 'work', obj: o }; deleteSelection(); } }),
      );
    } else if (s.type === 'field') {
      box.append(el('h3', { textContent: 'Field' }));
      fieldControls(box, o, () => { upd(); Object.assign(S.fieldNew, { tint: o.tint, tintStrength: o.tintStrength, texture: o.texture, angle: o.angle, thickness: o.thickness, strength: o.strength }); });
      box.append(el('p', { className: 'help', innerHTML: `${o.pts.length} corners · drag a corner (neighbouring fields follow; <kbd>Alt</kbd> pulls it free) · double-click an edge adds one · <kbd>Del</kbd> removes the selected corner` }));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(
        el('button', { textContent: 'Reshuffle lines', title: 'New random spacing for the lines' }, { click: () => { snapshot(); o.seed = Math.floor(Math.random() * 1e9); upd(); } }),
        el('button', { textContent: 'Delete field', className: 'danger' }, { click: () => { S.sel = { type: 'field', obj: o }; deleteSelection(); } }),
      );
    } else if (s.type === 'river') {
      box.append(el('h3', { textContent: 'River' }));
      MM.migrateRiver(o, doc.style);
      riverControls(box, o, () => { upd(); Object.assign(S.riverNew, { size: o.size / riverUnit(), canal: !!o.canal, taperStart: o.taperStart, taperEnd: o.taperEnd }); }, riverUnit());
      box.append(el('p', { className: 'help', innerHTML: `${o.pts.length} points · double-click adds one${shiftSnaps('river') ? ` · <kbd>Shift</kbd>-drag snaps a point to ${areaMap() ? 'a border' : 'a hex corner'}` : ''}` }));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(
        el('button', { textContent: 'Reverse direction' }, { click: () => { snapshot(); o.pts.reverse(); [o.taperStart, o.taperEnd] = [o.taperEnd, o.taperStart]; buildSelection(); upd(); } }),
        el('button', { textContent: 'Delete river', className: 'danger' }, { click: () => { S.sel = { type: 'river', obj: o }; deleteSelection(); } }),
      );
    }
    else if (s.type === 'bigriver') {
      box.append(el('h3', { textContent: o.island ? 'Island' : 'Big river' }));
      box.append(row('Island', control(o, 'island', { type: 'check' }, () => { upd(); buildSelection(); })));
      if (o.flow && !o.island) box.append(el('p', { className: 'help', textContent: 'The dashed line is the path it was drawn from: flow streaks follow it.' }));
      box.append(el('p', { className: 'help', innerHTML: `${o.pts.length} corners · drag a corner to move the bank · double-click an edge adds one · <kbd>Del</kbd> removes the selected corner` }));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(el('button', { textContent: o.island ? 'Delete island' : 'Delete big river', className: 'danger' }, { click: () => { S.sel = { type: 'bigriver', obj: o }; deleteSelection(); } }));
    }
    if (focusName && focusEl) setTimeout(() => { focusEl.focus(); focusEl.select && focusEl.select(); }, 0);
  }

  /* ---------- map form ---------- */
  // UI state stays out of map files and undo. Read open directly before rebuilding,
  // since the native toggle event can arrive after an edit has replaced the panel.
  const inspectorOpen = new Map();
  function rememberGroups(box) {
    for (const group of box.querySelectorAll('.ui-group')) inspectorOpen.set(group.dataset.group, group.open && !group.dataset.closing);
  }
  function inspectorGroup(parent, key, title, summary, sample, initiallyOpen = false, name) {
    const part = MM.ui.disclosure(title, { key, summary, sample, open: inspectorOpen.get(key) ?? initiallyOpen, name });
    parent.append(part.group);
    return part;
  }
  const category = (textContent) => el('h4', { className: 'ui-category', textContent });
  const tileSample = (name) => {
    const s = el('span');
    s.style.backgroundImage = 'url("assets/details/' + name + '.jpg")';
    return s;
  };

  function paintSheetOverview() {
    const cv = $('#mapForm .sheetOverview canvas');
    if (!cv) return;
    const p = doc.paper, ctx = cv.getContext('2d');
    ctx.fillStyle = p.marginColor || '#ffffff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    const x = cv.width * p.margin / p.w, y = cv.height * p.margin / p.h;
    if (S.rendered) ctx.drawImage(S.rendered, x, y, cv.width - 2*x, cv.height - 2*y);
  }
  function sheetOverview(p) {
    const box = el('div', { className: 'sheetOverview' });
    const k = 88 / Math.max(p.w, p.h);
    const cv = el('canvas', { width: Math.max(1, Math.round(p.w*k*2)), height: Math.max(1, Math.round(p.h*k*2)), ariaHidden: 'true' });
    cv.style.width = cv.width / 2 + 'px';
    cv.style.height = cv.height / 2 + 'px';
    const text = el('div', { textContent: 'Usable map area' });
    text.append(el('strong', { textContent: (+(p.w - 2*p.margin).toFixed(1)) + ' × ' + (+(p.h - 2*p.margin).toFixed(1)) + ' mm' }),
      doc.width + ' × ' + doc.height + ' px at 1×');
    box.append(cv, text);
    return box;
  }

  function buildMapForm() {
    const box = $('#mapForm');
    rememberGroups(box);
    clearControls(box);
    const p = Object.assign({}, doc.paper);
    box.append(sheetOverview(p), category('Sheet'));
    paintSheetOverview();
    const size = inspectorGroup(box, 'paper', 'Paper size', (p.size === 'custom' ? 'Custom' : p.size) + ' · ' + p.w + ' × ' + p.h + ' mm', tileSample('imp-paper'), true, 'map');
    const margins = inspectorGroup(box, 'margins', 'Margins', p.margin + ' mm each side', tileSample('wc-paper'), false, 'map');
    const fields = paperControls(p, () => {
      snapshot();
      MM.applyPaper(doc, p);
      dropSnapshotIfUnchanged();
      changed(); fitView(); buildMapForm(); updateExportOptions();
    }, { background: !MM.Layout.applies(doc) });
    size.body.append(...fields.size, MM.ui.button('Extend map…', extendMapDialog),
      MM.ui.hint('Resizing keeps the top-left corner fixed. Use Extend map to choose another side.'));
    margins.body.append(...fields.margins);

    const area = areaMap(), world = campaign();
    box.append(category(area ? 'Terrain & areas' : world ? 'Terrain' : 'Grid'));
    const summary = () => world ? 'Seed ' + doc.seed : area ? MM.Areas.terrainMM(doc) + ' mm cells · Seed ' + doc.seed :
      hexFlatsMM(doc.hexSize) + ' mm · ' + (doc.orient === 'pointy' ? 'Pointy top' : 'Flat top');
    const grid = inspectorGroup(box, 'grid-' + MM.Kinds.of(doc), world ? 'Texture' : area ? 'Terrain detail' : 'Hex grid', summary(), tileSample(world ? 'wc-paper' : area ? 'wc-elevation' : 'wc-grid'), false, 'map');
    const upd = () => { grid.note.textContent = summary(); changed(); drawView(); };
    if (world) {
      grid.body.append(MM.ui.hint('Set terrain detail under Location on the World tab.'));
    } else if (area) {
      grid.body.append(row('Cell size', mmStepper(MM.Areas.terrainMM(doc), { min: 1.5, max: 20, step: 0.5 }, (v) => {
        snapshot(); MM.Areas.setTerrain(doc, v); dropSnapshotIfUnchanged(); upd();
      })), MM.ui.hint('Smaller hidden cells give finer detail. Changing cell size also scales painted terrain.'));
    } else {
      const hexMM = mmStepper(hexFlatsMM(doc.hexSize), { min: 3, max: 200, step: 0.5 }, (v) => { snapshot(); doc.hexSize = hexRadiusPx(v); dropSnapshotIfUnchanged(); upd(); MM.GeoPanel.build(); });
      grid.body.append(row('Hex size', hexMM, { title: 'Across the flats, in mm' }),
        row('Orientation', control(doc, 'orient', { type: 'select', options: [['pointy', 'Pointy top'], ['flat', 'Flat top']] }, upd)),
        row('Top-left hex touches borders', control(doc, 'gridAnchor', { type: 'check' }, upd), { title: 'Changing this moves painted terrain relative to roads, rivers and labels.' }),
        row('Grid offset across', control(doc, 'gridOffset.x', { type: 'number', step: 1, units: 'px', unitName: 'pixels' }, upd)),
        row('Grid offset down', control(doc, 'gridOffset.y', { type: 'number', step: 1, units: 'px', unitName: 'pixels' }, upd)));
    }
    grid.body.append(row('Texture seed', control(doc, 'seed', { type: 'number', step: 1 }, upd), { title: 'Changes the pattern of washes, grain and speckles.' }));
    if (area) areasCard(box);
    if (!world && !area) layoutCard(box);
    MM.GeoPanel.build();
  }

  /* The Layout card (Map tab, hex maps): how the board sits on the sheet for production (js/layout.js). Nothing here
     changes the drawing itself, so these edits redraw the view without rendering the map again. */
  function layoutEdit(fn, refit) {
    snapshot();
    fn(MM.Layout.ensure(doc));
    dropSnapshotIfUnchanged();
    layoutEdited();
    if (refit && fitted) fitView();
  }
  // a size in mm on the sheet: a stepper (exact numbers); apply(v) gets a valid value only
  function mmStepper(value, { min = 0, max = 1e4, step = 0.1, decimals = 2, disabled = false, label, onInput } = {}, apply) {
    return MM.ui.stepper(+(+value).toFixed(decimals), { min, max, step, decimals, disabled, label, unit: 'mm', unitName: 'millimetres', onInput, onCommit: apply });
  }
  // Previews share the saved artwork. Only the sheet and layout pass use the temporary settings.
  function previewLayout(owner, apply) {
    const L = MM.Layout.get(doc);
    const layout = { ...L, border: { ...L.border } };
    apply(layout);
    layoutPreview = { owner, board: { ...doc, layout } };
    drawView();
  }
  function stopPreview(owner) {
    if (layoutPreview?.owner !== owner) return;
    layoutPreview = null;
    drawView();
  }
  // Choices are [value, accessible name, SVG path in a 36 × 22 box, optional tool action].
  function segmentRow(label, selected, choices, { preview, cancel, commit, className }) {
    return row(label, MM.ui.segments(selected, choices.map(([value, name, icon, action]) => ({ value, label: name, icon, action })), {
      iconOnly: true, iconBox: '0 0 36 22', ariaLabel: label, className, onPick: commit, onPreview: preview && ((value, b) => preview(b, value)), onCancel: cancel,
    }));
  }
  function layoutSegments(box, label, selected, choices, apply, refit = false, className) {
    box.append(segmentRow(label, selected, choices, {
      preview: apply && ((owner, value) => previewLayout(owner, l => apply(l, value))),
      cancel: stopPreview,
      commit: value => { layoutPreview = null; layoutEdit(l => apply(l, value), refit); },
      className,
    }));
  }
  function syncLayoutTools() {
    const active = S.reserve ? 'space' : S.tool === 'exclude' ? 'hide' : null;
    for (const button of document.querySelectorAll('.layoutPanel .layoutTools button')) {
      setPressed(button, button.value === active);
    }
    canvas.classList.toggle('placingSpace', !!S.reserve);
  }
  function layoutCard(parent) {
    const L = MM.Layout.get(doc), b = L.border;
    const edgeNames = { clip: 'Clipped hexes', half: 'Half hexes', whole: 'Whole hexes only' };
    const borderSum = b.style === 'none' ? 'Off' : (b.style === 'double' ? 'Double' : 'Single') + ' · ' + b.width + ' mm';
    const spaceParts = [];
    if (L.spaces.length) spaceParts.push(L.spaces.length + (L.spaces.length === 1 ? ' box' : ' boxes'));
    if (L.excluded.length) spaceParts.push(L.excluded.length + ' hidden');
    const wrap = el('div', { className: 'layoutPanel' });
    parent.append(category('Layout'), wrap);

    const edges = inspectorGroup(wrap, 'layout-edges', 'Background & edges', edgeNames[L.edge] || 'Clipped hexes', tileSample('map-edges'), false, 'map').body;
    const border = inspectorGroup(wrap, 'layout-border', 'Border', borderSum, tileSample('map-border'), false, 'map').body;
    const spaces = inspectorGroup(wrap, 'layout-spaces', 'Label space', spaceParts.length ? spaceParts.join(' · ') : 'None reserved', tileSample('map-space'), false, 'map').body;

    const colour = (target, label, name, value, commit) => {
      target.append(row(label, MM.ui.colour(label === 'Background' ? 'paper' : 'ink', value, commit, { memory: name })));
    };
    colour(edges, 'Background', 'Background colour', MM.Layout.background(doc), value => {
      snapshot(); doc.paper.marginColor = value; dropSnapshotIfUnchanged(); layoutEdited();
    });
    layoutSegments(edges, 'Hex edges', L.edge, [
      ['clip', 'Clipped hexes', 'M2 3H34V19H2Z M2 13L10 8L18 13L26 8L34 13 M10 8V3M26 8V3M18 13V19'],
      ['half', 'Half hexes', 'M2 4H34V18H2Z M2 4L10 9L18 4L26 9L34 4 M10 9V18M26 9V18'],
      ['whole', 'Whole hexes only', 'M2 6L10 1.5L18 6L26 1.5L34 6V16L26 20.5L18 16L10 20.5L2 16Z M18 6V16'],
    ], (l, v) => { l.edge = v; }, true);
    if (L.edge !== 'clip') edges.append(row('Centre on sheet', MM.ui.toggle(L.centre, on => layoutEdit(l => { l.centre = on; }, true))));

    layoutSegments(border, 'Border', b.style, [
      ['none', 'No border', 'M26 11a8 8 0 1 1-16 0a8 8 0 1 1 16 0 M12.4 16.6L23.6 5.4'],
      ['single', 'Single border', 'M5 11H31'],
      ['double', 'Double border', 'M5 8H31M5 14H31'],
    ], (l, v) => { l.border.style = v; });
    if (b.style !== 'none') {
      layoutSegments(border, 'Shape', b.shape, [
        ['rect', 'Rectangular border', 'M5 3H31V19H5Z'],
        ['hex', 'Follow hex edges', 'M4 7L11 3L18 7L25 3L32 7V15L25 19L18 15L11 19L4 15Z'],
      ], (l, v) => { l.border.shape = v; });
      // the sheet follows each step at once (a preview); the width is saved when the stepping settles
      const width = mmStepper(b.width, { min: 0.05, max: 10, step: 0.1, onInput: v => (v === b.width ? stopPreview(width) : previewLayout(width, l => { l.border.width = v; })) },
        v => { layoutPreview = null; layoutEdit(l => { l.border.width = v; }); });
      width.input.addEventListener('blur', () => stopPreview(width));
      border.append(row('Width', width));
      colour(border, 'Colour', 'Border colour', b.color, value => layoutEdit(l => { l.border.color = value; }));
    }

    layoutSegments(spaces, 'Label space', null, [
      ['hide', 'Hide or restore hexes (C)', 'M18 1L27 6V16L18 21L9 16V6Z M14 11H22', () => {
        setProduction(false); S.exclude.mode = 'exclude'; S.exclude.shape = 'brush';
        setTool(S.tool === 'exclude' ? 'select' : 'exclude');
        setTab('map'); buildMapForm();
      }],
      ['space', 'Drag a blank rectangle or click for a 60 × 20 mm box', 'M6 7V3H10 M15 3H21 M26 3H30V7 M30 15V19H26 M21 19H15 M10 19H6V15 M6 10V12 M30 10V12', () => {
        const on = !S.reserve;
        setProduction(false); setTool('select'); setTab('map');
        S.reserve = on; buildMapForm();
        if (on) flash('Drag a blank rectangle on the sheet. Esc cancels.');
      }],
    ], null, false, 'layoutTools');
    syncLayoutTools();
    if (L.excluded.length) excludedControls(spaces);
    L.spaces.forEach((sp, i) => spaceControls(spaces, sp, i));
  }
  function excludedControls(box) {
    const L = MM.Layout.get(doc);
    layoutSegments(box, 'Print as', L.excludedLook, [
      ['blank', 'Blank background', 'M10 4H26V18H10Z M12 16L24 6'],
      ['outline', 'Empty hex with grid outline', 'M18 1L27 6V16L18 21L9 16V6Z'],
    ], (l, v) => { l.excludedLook = v; });
    box.append(MM.ui.buttons(MM.ui.button('Restore all', () => layoutEdit(l => { l.excluded = []; }), { disabled: !L.excluded.length })));
  }
  function spaceControls(box, sp, i) {
    const edit = (fn) => layoutEdit((l) => { const o = l.spaces.find((q) => q.id === sp.id); if (o) fn(o); });
    const focus = () => { if (S.space !== sp.id) { S.space = sp.id; drawView(); } };
    const card = el('div', { className: 'spaceCard' }, { focusin: focus, pointerdown: focus });
    card.append(el('h4', { textContent: 'Space ' + (i + 1) }));
    const num = (key, label, min) => card.append(row(label, mmStepper(sp[key], { min, step: 1, decimals: 1 }, (v) => edit((o) => { o[key] = v; }))));
    num('x', 'Left', -1e4); num('y', 'Top', -1e4); num('w', 'Width', 1); num('h', 'Height', 1);
    card.append(row('Own fill', MM.ui.toggle(!!sp.fill, (on) => edit((o) => { o.fill = on ? o.fill || '#ffffff' : null; }), { title: 'Off: the background colour' })));
    if (sp.fill) card.append(row('Fill colour', MM.ui.colour('paper', sp.fill, value => edit(o => { o.fill = value; }), { memory: 'space.fill' })));
    card.append(row('Outline', MM.ui.toggle(!!sp.outline, (on) => edit((o) => { o.outline = on; }))));
    if (sp.outline) {
      card.append(row('Outline colour', MM.ui.colour('ink', sp.outlineColor, value => edit(o => { o.outlineColor = value; }), { memory: 'space.outline' })));
      card.append(row('Outline width', mmStepper(sp.outlineWidth, { min: 0.05, max: 10, step: 0.1 }, (v) => edit((o) => { o.outlineWidth = v; }))));
    }
    card.append(MM.ui.buttons(MM.ui.button('Remove space', () => { if (S.space === sp.id) S.space = null; layoutEdit((l) => { l.spaces = l.spaces.filter((q) => q.id !== sp.id); }); })));
    box.append(card);
  }

  /* The Areas card (Map tab, area maps): the size range, how closely borders keep to the ground, Make areas, and how
     the areas fit the range. */
  let areaStatsMemo = null;
  function areaStats() {
    const A = doc.areas, key = JSON.stringify([A.params, A.corners, A.list.length, A.borders.length]);
    if (!areaStatsMemo || areaStatsMemo.key !== key) areaStatsMemo = { key, list: MM.Areas.check(doc) };
    return areaStatsMemo.list;
  }
  function areasCard(box) {
    const Ar = MM.Areas, A = doc.areas, p = A.params;
    const size = inspectorGroup(box, 'area-size', 'Area size', p.min + ' mm clear · ' + p.max + ' mm across', tileSample('area-borders'), false, 'map').body;
    const borders = inspectorGroup(box, 'area-borders', 'Area borders', 'Min. length ' + p.minBorder + ' mm', tileSample('area-borders'), false, 'map').body;
    const num = (key, label, min, max) => row(label, mmStepper(p[key], { min, max, step: 1, decimals: 0 }, (v) => {
      mergedSnapshot(p, key); p[key] = v; saveSoon(); buildMapForm();
    }));
    size.append(num('min', 'Clear diameter', 10, 200), num('max', 'Max. width', 20, 400),
      MM.ui.hint('Each area needs room for a circle of this diameter. A 16 mm square counter needs about 23 mm. Terrain can force some areas wider.'));
    borders.append(row('Follow terrain', control(p, 'follow', { type: 'range', min: 0, max: 1.5, step: 0.05 }, saveSoon)),
      MM.ui.hint('Higher values pull borders closer to terrain edges. Rivers and lakes always form borders.'),
      num('minBorder', 'Min. length', 0, 50), MM.ui.hint('Shorter borders collapse into four-way corners. Set to 0 to keep them.'));
    const d = Ar.spacingMM(p), est = Math.round((doc.width / MM.PXMM) * (doc.height / MM.PXMM) / (0.87 * d * d));
    box.append(el('p', { className: 'help', textContent: `About ${est} areas on this sheet. ${A.keys.length ? A.keys.length + ' key place' + (A.keys.length > 1 ? 's' : '') + ' get areas of their own.' : 'Mark places that must have an area of their own with the Key place tool (K).'}` + (p.max < p.min * 1.6 ? ' Many areas may exceed the maximum width because it is close to the clear diameter.' : '') }));
    box.append(MM.ui.buttons(MM.ui.button(A.list.length ? 'Make areas again' : 'Make areas', makeAreas, { tone: 'primary' })));
    if (!A.list.length) return;
    if (Ar.stale(doc)) box.append(el('p', { className: 'help', textContent: 'The sheet has changed size since the areas were made: make them again to cover it.' }));
    if (A.edited) box.append(el('p', { className: 'help', textContent: 'Changed by hand. Making them again replaces those changes.' }));
    box.append(el('p', { className: 'help', textContent: 'Terrain: click an area (Shift-click for more) and pick Forest, Farmland, Marsh or Open on the Edit tab.' }));
    const st = areaStats(), small = st.filter((m) => m.small), wide = st.filter((m) => m.big && !m.small);
    box.append(el('p', { className: 'help', textContent: `${st.length} areas · ${st.length - small.length - wide.length} within the range` + (small.length ? ` · ${small.length} too small` : '') + (wide.length ? ` · ${wide.length} too wide` : '') }));
    if (small.length || wide.length) {
      const chips = el('div', { className: 'chips' });
      for (const m of [...small, ...wide]) chips.append(el('button', { textContent: String(m.n), title: m.small ? `Area ${m.n}: ${m.clear.toFixed(0)} mm clear (under ${p.min})` : `Area ${m.n}: ${m.across.toFixed(0)} mm across (over ${p.max})`, style: m.small ? 'color:#c0392b' : '' }, {
        click: () => { const a = Ar.areaById(A, m.id); if (!a) return; S.view.x = a.x; S.view.y = a.y; viewMoved(); S.sel = { type: 'area', obj: a }; buildSelection(); drawView(); },
      }));
      box.append(chips);
    }
  }
  let areaJob;
  async function makeAreas() {
    if (areaJob) return;
    if (doc.areas.edited && !confirm('The areas were changed by hand. Making them again replaces those changes. Go on?')) return;
    const job = areaJob = new AbortController();
    const original = doc, before = JSON.stringify(doc);
    $('#areaProgress').hidden = false;
    try {
      const result = await MM.generateAreas(JSON.parse(before), job.signal);
      if (job.signal.aborted) return;
      if (original !== doc || drag || JSON.stringify(doc) !== before) {
        flash('The map changed. Run Make areas again to use the new ground.');
        return;
      }
      snapshot();
      doc.areas = MM.AreaTerrain.carry(doc.areas, result.areas); // the presets go to the new areas round the same places
      areaStatsMemo = null;
      S.sel = null; buildSelection(); buildMapForm();
      changed();
      flash(`${result.info.areas} areas made (${(result.info.ms / 1000).toFixed(1)} s).`);
    } catch (e) {
      if (!job.signal.aborted) alert('Could not make the areas: ' + e.message);
    } finally {
      areaJob = null;
      $('#areaProgress').hidden = true;
    }
  }
  $('#cancelAreas').onclick = () => areaJob?.abort();

  /* ---------- paper ---------- */
  const SQ3 = Math.sqrt(3);
  const hexFlatsMM = (r) => +((r * SQ3) / MM.PXMM).toFixed(1);
  const hexRadiusPx = (mm) => (mm / SQ3) * MM.PXMM;
  const PAPER_OPTS = [...Object.keys(MM.PAPERS).reverse().map((k) => [k, `${k} · ${MM.PAPERS[k][0]}×${MM.PAPERS[k][1]} mm`]), ['custom', 'Custom…']];

  // controls editing paper object p in place; onChange() after every edit (p is already normalised)
  function paperControls(p, onChange, opt = {}) {
    const commit = () => { Object.assign(p, MM.applyPaper({}, p).paper); onChange(); };
    const sel = MM.ui.select(p.size, PAPER_OPTS, (v) => { p.size = v; commit(); });
    const orient = MM.ui.segments(!!p.landscape, [[false, 'Portrait'], [true, 'Landscape']], { onPick: (land) => {
      if (p.size === 'custom') [p.w, p.h] = [p.h, p.w];
      p.landscape = land; commit();
    } });
    const custom = p.size === 'custom';
    const num = (key, min) => mmStepper(p[key], { min, step: 1, decimals: 1, disabled: key !== 'margin' && !custom }, (v) => { p[key] = v; commit(); });
    const mapW = p.w - 2 * p.margin, mapH = p.h - 2 * p.margin;
    return {
      size: [row('Paper', sel), ...(p.w === p.h ? [] : [row('Orientation', orient)]),
        ...(custom ? [row('Sheet width', num('w', 20)), row('Sheet height', num('h', 20))] : [])],
      margins: [row('Margin', num('margin', 0)), ...(opt.background === false ? [] : [
        row('Margin colour', MM.ui.colour('paper', p.marginColor || '#ffffff', value => { p.marginColor = value; commit(); })),
      ])],
      area: MM.ui.hint(`Map area ${+mapW.toFixed(1)} × ${+mapH.toFixed(1)} mm (${Math.round(mapW * MM.PXMM)} × ${Math.round(mapH * MM.PXMM)} px at 1×).`),
    };
  }

  /* ---------- extend map: a new sheet size, with the drawn map kept at the chosen side ---------- */
  const SIDE_X = ['left', 'centre', 'right'], SIDE_Y = ['top', 'middle', 'bottom'];
  function extendMapDialog() {
    const dlg = $('#extendDialog'), form = $('#extendForm');
    const p = Object.assign({}, doc.paper || MM.paperFromSize(doc));
    const a = { x: 0, y: 0 }; // where the drawn map stays: 0 left / top, 0.5 centre, 1 right / bottom
    // the new map area, and the whole-hex step that puts the drawn map at the anchor
    const plan = () => {
      const d = MM.applyPaper({}, p);
      return { d, sh: MM.Hex.snapShift(doc, a.x * (d.width - doc.width), a.y * (d.height - doc.height)) };
    };
    const draw = () => {
      clearControls(form);
      const fields = paperControls(p, draw);
      form.append(...fields.size, ...fields.margins, fields.area);
      const grid = el('div', { className: 'anchor' });
      [0, 0.5, 1].forEach((y, j) => [0, 0.5, 1].forEach((x, i) => grid.append(el('button', {
        type: 'button', pressed: x === a.x && y === a.y,
        title: x === 0.5 && y === 0.5 ? 'Centre: the map grows on every side' : `Keep the map at the ${j === 1 ? SIDE_X[i] : i === 1 ? SIDE_Y[j] : SIDE_Y[j] + ' ' + SIDE_X[i]}`,
      }, { click: () => { a.x = x; a.y = y; draw(); } }))));
      form.append(row('Keep the map at', grid));
      const pl = plan(), cv = el('canvas', { className: 'extendPreview' });
      form.append(cv, el('p', { className: 'help', textContent: extendSummary(pl) }));
      const same = pl.d.width === doc.width && pl.d.height === doc.height && !pl.sh.q && !pl.sh.r && pl.d.paper.margin === (doc.paper || {}).margin;
      $('#extendGo').disabled = same;
      requestAnimationFrame(() => drawExtendPreview(cv, pl));
    };
    $('#extendCancel').onclick = () => dlg.close();
    $('#extendGo').onclick = () => {
      const { sh } = plan(), data = MM.GeoPanel.before(doc), box = [sh.x, sh.y, sh.x + doc.width, sh.y + doc.height];
      snapshot();
      MM.applyPaper(doc, p);
      MM.shiftContent(doc, sh);
      dropSnapshotIfUnchanged();
      dlg.close();
      setDoc(doc);
      MM.GeoPanel.extend(data, box); // the real-world data and the network carried onto the new ground (its own undo step)
    };
    dlg.showModal();
    draw();
  }
  // "Adds 87 mm on the left …": what each side gains (or loses) on the map area, and the new hex count
  function extendSummary({ d, sh }) {
    const mm = (v) => Math.round(v / MM.PXMM), parts = [], cut = [];
    const sides = [['left', sh.x], ['right', d.width - doc.width - sh.x], ['top', sh.y], ['bottom', d.height - doc.height - sh.y]];
    for (const [side, v] of sides) {
      if (mm(v) > 0) parts.push(`${mm(v)} mm on the ${side}`);
      else if (mm(v) < 0) cut.push(`${-mm(v)} mm off the ${side}`);
    }
    let t = parts.length ? `Adds ${parts.join(', ')}.` : '';
    if (cut.length) t += `${t ? ' ' : ''}Hides ${cut.join(', ')} (it is not deleted, and comes back if you extend again).`;
    const [c, r] = hexCount(d.width, d.height, doc.hexSize, doc.orient);
    return `${t || 'The map area stays the same.'} About ${c} × ${r} hexes.`;
  }
  const hexCount = (W, H, r, orient) => orient === 'flat'
    ? [Math.floor(W / (1.5 * r)), Math.floor(H / (SQ3 * r))] : [Math.floor(W / (SQ3 * r)), Math.floor(H / (1.5 * r))];
  // the new sheet to scale: margins, the blank new ground, the current map where it will sit, and a dashed line round it
  function drawExtendPreview(cv, { d, sh }) {
    const dpr = window.devicePixelRatio || 1, cw = cv.clientWidth, ch = cv.clientHeight;
    if (!cw) return;
    cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
    const c = cv.getContext('2d'), np = d.paper, m = np.margin * MM.PXMM;
    const sheetW = d.width + 2 * m, sheetH = d.height + 2 * m;
    // fit the new sheet and the current map (which can reach past it when the sheet shrinks)
    const x0 = Math.min(0, sh.x), y0 = Math.min(0, sh.y), x1 = Math.max(d.width, sh.x + doc.width), y1 = Math.max(d.height, sh.y + doc.height);
    const bx0 = Math.min(-m, x0), by0 = Math.min(-m, y0), bw = Math.max(d.width + m, x1) - bx0, bh = Math.max(d.height + m, y1) - by0;
    const z = Math.min((cw - 24) / bw, (ch - 24) / bh);
    c.setTransform(dpr * z, 0, 0, dpr * z, dpr * ((cw - bw * z) / 2 - bx0 * z), dpr * ((ch - bh * z) / 2 - by0 * z));
    c.shadowColor = 'rgba(0,0,0,.5)'; c.shadowBlur = 10 * dpr;
    c.fillStyle = m ? np.marginColor || '#ffffff' : '#e9e2cc';
    c.fillRect(-m, -m, sheetW, sheetH);
    c.shadowBlur = 0;
    // new ground: pale paper with faint diagonal hatching
    c.fillStyle = '#e9e2cc'; c.fillRect(0, 0, d.width, d.height);
    c.save();
    c.beginPath(); c.rect(0, 0, d.width, d.height); c.clip();
    c.strokeStyle = 'rgba(143,47,39,.28)'; c.lineWidth = 1 / z;
    const stp = 9 / z;
    c.beginPath();
    for (let t = -d.height; t < d.width; t += stp) { c.moveTo(t, d.height); c.lineTo(t + d.height, 0); }
    c.stroke();
    // the current map, clipped to the new map area
    c.fillStyle = '#c9bf8a'; c.fillRect(sh.x, sh.y, doc.width, doc.height);
    if (S.rendered) { c.imageSmoothingQuality = 'high'; c.drawImage(S.rendered, sh.x, sh.y, doc.width, doc.height); }
    c.restore();
    // any part of the current map left off the new sheet, faded
    if (x0 < 0 || y0 < 0 || x1 > d.width || y1 > d.height) {
      c.save();
      c.beginPath(); c.rect(sh.x, sh.y, doc.width, doc.height); c.rect(0, 0, d.width, d.height); c.clip('evenodd');
      c.globalAlpha = 0.3;
      if (S.rendered) c.drawImage(S.rendered, sh.x, sh.y, doc.width, doc.height);
      c.restore();
    }
    c.setLineDash([5 / z, 4 / z]); c.lineWidth = 1.5 / z; c.strokeStyle = '#c9a75a';
    c.strokeRect(sh.x, sh.y, doc.width, doc.height);
  }

  function newMapDialog() {
    MM.newMapWizard(doc, confirmReplacement, d => {
      snapshot();
      setDoc(d);
      enterEditor();
      if (campaign()) {
        setTab('world');
        if (MM.NetworkPanel.graphOn()) MM.NetworkPanel.setGraph(false);
        MM.GeoPanel.open('network');
        MM.NetworkPanel.makeAll();
      } else {
        setTab(areaMap() ? 'map' : 'edit');
        setTool(d.trace ? 'trace' : 'select');
      }
    });
  }

  /* ---------- style form ----------
     [group, items, tag]. Every look shares one set of groups (STYLE_CATEGORIES, in that order): a look fills the
     groups it has something for, and a group shows only when some item in it applies. tag is the look the items
     belong to (a name in MM.LOOKS), 'campaign' / 'area' for those map kinds only, or none for items every look
     reads; a look hides the shared keys it never reads (its `ignores`, js/styles.js). Within a group the items
     keep this list's order, so the shared Grid & numbers comes before a look's own and the shared Labels after.
     A new look adds its items here under the shared group names, tagged with its name. */
  const STYLE_UI = [
    // watercolour (js/render.js)
    ['Paper', [
      ['wash.0', 'Wash colour A', 'color'], ['wash.1', 'Wash colour B', 'color'],
      ['washIntensity', 'Wash', 'centred', [-1, 1], 'Flat ground to rich painted glazes'],
      ['grain', 'Paper texture', 'centred', [0, 2.4], 'Smooth paper to rough handmade paper'],
      ['paperAgeing', 'Ageing', 'centred', [-1, 1], 'Fresh sheet to weathered antique paper'],
    ], 'watercolour'],
    ['Relief', [
      ['levels.0', 'Level 0', 'color'], ['levels.1', 'Level 1', 'color'], ['levels.2', 'Level 2', 'color'],
      ['levels.3', 'Level 3', 'color'], ['levels.4', 'Level 4', 'color'], ['levels.5', 'Level 5', 'color'],
      ['slopeColor', 'Stipple colour', 'color'],
      ['hillContour', 'Hill shape', 'centred', [-1, 1], 'Per-hex border to bold geometric hill'],
      // relative: the slider's ends are this share of the map kind's own default (0.33 on a battle map, 0.11 on the others)
      ['hillSlope', 'Slope width', 'centred', [0.45, 1.85], 'Narrow escarpment to wide hillside', 'relative'],
      ['slopeShading', 'Shading', 'centred', [-1, 1], 'Light airy slopes to heavy dark stipple'],
    ], 'watercolour'],
    ['Woods', [
      ['forestColors.0', 'Wood colour A', 'color'], ['forestColors.1', 'Wood colour B', 'color'], ['forestTint', 'Background', 'color'],
      ['forestShape', 'Edge shape', 'centred', [-1, 1], 'Per-hex border to geometric forest'],
      ['forestDensity', 'Tree density', 'centred', [0, 1], 'Sparse to dense'],
      ['forestTintAmt', 'Background tint', 'centred', [0, 1], 'Transparent to solid'],
    ], 'watercolour'],
    ['Fields', [
      ['fieldColor', 'Field hatching', 'color'],
      ['fieldAlpha', 'Hatching', 'centred', [0, 0.7], 'Subtle to strong hatching'],
    ], 'watercolour'],
    ['Field parcels', [
      ['parcelTints.0', 'Yellow-green', 'color'], ['parcelTints.1', 'Light green', 'color'], ['parcelTints.2', 'Green', 'color'], ['parcelTints.3', 'Deep green', 'color'],
      ['parcelInk', 'Line ink', 'color'], ['parcelPale', 'Pale line ink', 'color'],
      ['parcelTint', 'Tint strength', 'centred', [0, 2], 'Faint to rich parcel tints'],
      ['parcelTooth', 'Paper tooth', 'centred', [0, 1.5], 'Smooth to textured parcels'],
    ], 'watercolour'],
    ['Water', [
      ['waterColor', 'Water colour', 'color'], ['waterEdge', 'Bank colour', 'color'], ['waterStreak', 'Streak colour', 'color'],
      ['waterShape', 'Shore shape', 'centred', [-1, 1], 'Per-hex lake to geometric lake'],
      ['waterStreaks', 'Flow streaks', 'centred', [0, 1], 'Calm water to lively flow streaks'],
    ], 'watercolour'],
    ['Marsh', [
      ['marshColor', 'Water dashes', 'color'], ['marshTint', 'Under-tint', 'color'], ['marshReed', 'Reed colour', 'color'],
      ['marshShape', 'Edge shape', 'centred', [-1, 1], 'Per-hex border to geometric marsh'],
      ['marshWetness', 'Wetness', 'centred', [-1, 1], 'Dry bog to flooded fen'],
      ['marshVegetation', 'Vegetation', 'centred', [-1, 1], 'Sparse dashes to dense reeds'],
    ], 'watercolour'],
    // the verge (roadClearance) keeps each map kind's own default and has no slider
    ['Roads', [
      ['roadColor', 'Road colour', 'color'], ['railColor', 'Railroad colour', 'color'],
      ['bridgeStyle', 'Bridge style', 'select', [['stone', 'Stone'], ['plank', 'Plank'], ['pontoon', 'Pontoon']]], ['bridgeColor', 'Stone bridge colour', 'color'], ['bridgeEdge', 'Stone bridge edge', 'color'],
      // relative: the ends are shares of the map kind's own default (0.085 on a battle map, 0.076 on the others)
      ['roadWidth', 'Width', 'centred', [0.35, 2.4], 'Narrow lanes to wide highways', 'relative'],
      ['roadAlpha', 'Opacity', 'centred', [0.25, 1], 'Faint to solid roads'],
    ], 'watercolour'],
    ['Settlements', [
      ['townRed', 'Village & town roofs', 'color'], ['townDark', 'City roofs', 'color'], ['wallColor', 'Walls', 'color'],
      ['townStone', 'Grey stone town', 'color'], ['townGlacis', 'Glacis round it', 'color'], ['townRampart', 'Stone rampart', 'color'],
      ['buildingScale', 'Building size', 'centred', [0.45, 2.2], 'Small to large buildings'],
    ], 'watercolour'],

    // shared by every look that draws them (MM._render, js/render.js)
    ['Fieldworks', [
      ['worksColor', 'Parapet & ditch', 'color'], ['worksEarth', 'Earth', 'color'], ['fortGround', 'Fort parade ground', 'color'],
      ['worksWidth', 'Size', 'centred', [0.4, 2.2], 'Fine to heavy fortifications'],
      ['worksDetail', 'Detail', 'centred', [-1, 1], 'Clean linework to rugged hand-drawn detail'],
    ]],
    // campaign maps only (js/campaign.js): the points' dots and names, in mm
    ['Network points', [
      ['netDot', 'Dot', 'range', 0.3, 2.5, 0.05], ['netKeyDot', 'Key town dot', 'range', 0.5, 3, 0.05],
      ['netLabel', 'Name size', 'range', 1.5, 6, 0.1], ['netKeyLabel', 'Key town name size', 'range', 2, 8, 0.1],
      ['netHalo', 'Halo round names', 'color'],
    ], 'campaign'],
    // area maps only (js/areas.js): the borders are drawn with the grid's settings, so they read as the map's grid
    ['Area borders', [
      ['gridColor', 'Colour', 'color'], ['gridAlpha', 'Opacity', 'range', 0, 1, 0.01],
      ['gridWidth', 'Line weight', 'range', 0.01, 0.08, 0.001], ['gridHand', 'Hand-drawn', 'range', 0, 1, 0.01],
      ['areaGap', 'Open at the corners', 'range', 0, 10, 0.1],
      ['areaNumbers', 'Area numbers', 'check'], ['areaNumberSize', 'Number size', 'range', 1.5, 8, 0.1],
    ], 'area'],
    ['Grid & numbers', [
      ['gridMode', 'Grid', 'select', [['ticks', 'Edge ticks'], ['corners', 'Corner marks'], ['lines', 'Full lines'], ['none', 'Hidden']]],
      ['gridColor', 'Grid colour', 'color'], ['gridAlpha', 'Grid opacity', 'range', 0, 1, 0.01],
      ['gridWidth', 'Line weight', 'range', 0.005, 0.06, 0.001], ['gridTick', 'Tick / mark length', 'range', 0.1, 1, 0.01],
      ['gridHand', 'Hand-drawn', 'range', 0, 1, 0.01],
      ['markerFill', 'Marker fill', 'color'], ['markerText', 'Marker letter', 'color'],
    ]],

    // staff map (js/render-staff.js); 'switch' items are the on/off switches in STYLE_SWITCHES
    ['Paper', [['staffPaper', 'Paper', 'color']], 'staff'],
    ['Relief', [
      ['staffContour', 'Contours', 'color'],
      ['staffTint', 'Level tint', 'switch'], ['staffShade', 'Relief shading', 'switch'],
      ['staffMajor', 'Major contours', 'switch'], ['staffMinor', 'Intermediate contours', 'switch'],
      ['staffNumbers', 'Elevation numbers', 'switch'],
    ], 'staff'],
    ['Woods', [
      ['staffForest', 'Woodland', 'color'],
      ['staffRough', 'Forest edge', 'centred', [0, 1.4], 'Smooth to rough woodland edge'],
      ['staffTrees', 'Tree symbols', 'centred', [0, 1], 'Sparse to dense tree symbols'],
    ], 'staff'],
    ['Water', [['staffWater', 'Water', 'color']], 'staff'],
    ['Roads', [
      ['staffRoad', 'Main roads', 'color'], ['staffGeometry', 'Straight roads', 'switch'],
      ['roadWidth', 'Road width', 'centred', [0.35, 2.0], 'Narrow to wide roads', 'relative'],
    ], 'staff'],
    ['Settlements', [
      ['staffBuilding', 'Buildings', 'color'], ['staffCity', 'City ground', 'color'],
      ['buildingScale', 'Building size', 'centred', [0.3, 1.5], 'Small to large buildings'],
    ], 'staff'],
    ['Grid & numbers', [['staffCheck', 'Check hexes', 'switch']], 'staff'],

    // operational map (js/render-operational.js); its seasonal swatch tiles are in opSeasonDrawer
    ['Paper', [
      ['opBands.0', 'Paper', 'color'], ['opPaperTint', 'Ground mottling', 'color'],
      ['opGrain', 'Paper grain', 'centred', [0, 2], 'Smooth to grainy paper'],
    ], 'operational'],
    ['Relief', [
      ['opBands.1', 'Level 1', 'color'], ['opBands.2', 'Level 2', 'color'], ['opBands.3', 'Level 3', 'color'],
      ['opBands.4', 'Level 4', 'color'], ['opBands.5', 'Level 5', 'color'],
      ['opRelief', 'Slope contrast', 'centred', [0, 2], 'Flat to bold relief shading'],
      ['opPeaks', 'Summits', 'check'], ['opLevels', 'Elevation numbers', 'check'],
    ], 'operational'],
    ['Woods', [
      ['opWood', 'Forest canopy', 'color'], ['opLeaf', 'Foliage markings', 'color'],
      ['opDensity', 'Tree density', 'centred', [0.15, 2], 'Sparse to dense foliage markings'],
      ['opCover', 'Forest coverage', 'centred', [0.7, 1.3], 'Tight to generous canopy'],
    ], 'operational'],
    ['Fields', [
      ['opField', 'Field ground', 'color'], ['opDitch', 'Drainage ditches', 'color'],
      ['opCrops.0', 'Parcel tint 1', 'color'], ['opCrops.1', 'Parcel tint 2', 'color'],
      ['opCrops.2', 'Parcel tint 3', 'color'], ['opCrops.3', 'Parcel tint 4', 'color'],
    ], 'operational'],
    ['Water', [
      ['opWater', 'Water fill', 'color'], ['opBank', 'Water banks', 'color'],
      // one slider over opLakeSmooth and opShore (opShoreParams, js/render-operational.js); 0 keeps them as saved
      ['opShoreline', 'Shoreline', 'centred', [-1, 1], 'Crisp geometric to soft irregular banks'],
    ], 'operational'],
    ['Marsh', [['opMarsh', 'Marsh ground', 'color'], ['opReed', 'Marsh reeds', 'color']], 'operational'],
    ['Roads', [
      ['opRoad', 'Main road', 'color'], ['opLane', 'Secondary road', 'color'], ['opTrack', 'Track dashes', 'color'], ['opRail', 'Railroad', 'color'],
      ['opVerge', 'Road edging', 'color'], ['opBridge', 'Bridge deck', 'color'],
      ['opDirect', 'Straight roads', 'check'], ['roadWidth', 'Road width', 'centred', [0.35, 1.8], 'Narrow to wide roads', 'relative'],
    ], 'operational'],
    ['Settlements', [
      ['opTowns', 'Settlements', 'select', [['auto', 'By tier'], ['dots', 'All circles'], ['blocks', 'All buildings']]],
      ['opDot', 'Village circle', 'color'], ['opRim', 'Town border', 'color'], ['opCity', 'City ground', 'color'],
      ['opRoof', 'Town buildings', 'color'], ['opCityRoof', 'City buildings', 'color'],
      ['buildingScale', 'Building size', 'centred', [0.3, 1.5], 'Small to large buildings'],
    ], 'operational'],
    ['Labels', [
      ['opLabelFont', 'Place name font', 'select', MM.FONTS],
      ['opInk', 'Town & city ink', 'color'], ['opVillageInk', 'Village ink', 'color'], ['opHalo', 'Label halo', 'color'],
    ], 'operational'],
    ['Grid & numbers', [['opCoords', 'Hex numbers', 'check'], ['opCoord', 'Hex numbers ink', 'color']], 'operational'],

    // imperial survey (js/render-imperial.js); its printing-method tiles are in impPrintingDrawer
    ['Paper', [
      ['impPaper', 'Rag paper', 'color'], ['impInk', 'Ink', 'color'], ['impInkThin', 'Thin ink', 'color'],
      ['impTooth', 'Paper tooth', 'centred', [0, 2], 'Smooth to toothy paper'],
      ['impPatina', 'Age patina', 'centred', [0, 2], 'Fresh to aged sheet'],
      ['impBite', 'Intaglio bite', 'centred', [0, 2], 'Clean to inky, broken lines'],
      ['impNeatline', 'Neatline border', 'check'],
    ], 'imperial'],
    // Hand tints shows with the Hand-Tinted printing, Colour plates with Chromo (buildStyleForm)
    ['Hand tints', [
      ['impWash', 'Wash strength', 'centred', [0, 2], 'Pale to strong washes'],
      ['impWaterTint', 'Open water', 'color'], ['impShoreTint', 'Water at the bank', 'color'],
      ['impWoodTint', 'Woods & gardens', 'color'], ['impFieldTint', 'Fields', 'color'],
      ['impRoofTint', 'Roofs', 'color'], ['impRoadTint', 'Chaussée', 'color'],
    ], 'imperial'],
    ['Colour plates', [
      ['impSienna', 'Relief plate', 'color'], ['impBlue', 'Water plate', 'color'],
      ['impWoodPlate', 'Wood tint', 'color'], ['impWaterPlate', 'Water tint', 'color'], ['impRoadPlate', 'Road tint', 'color'],
      ['impPlates', 'Plate strength', 'centred', [0, 2], 'Faint to strong colour plates'],
      ['impAccent', 'Flat tints', 'centred', [0, 2], 'Faint to strong flat tints'],
    ], 'imperial'],
    ['Relief', [
      ['impRelief', 'Hachures', 'centred', [0, 2], 'Faint to heavy hill hachures'],
      ['impSpots', 'Spot heights', 'select', [['off', 'None'], ['metres', 'In metres'], ['levels', 'As levels']]],
    ], 'imperial'],
    ['Woods', [
      ['impWoodStyle', 'Woodland', 'select', MM.imperialWoodStyles.map(([k, label]) => [k, label])],
      ['impWoods', 'Wood density', 'centred', [0.3, 1.8], 'Sparse to dense woodland marks'],
    ], 'imperial'],
    ['Water', [['impWater', 'Water-lining', 'centred', [0, 1.6], 'Plain to closely lined water']], 'imperial'],
    ['Roads', [['roadWidth', 'Road width', 'centred', [0.35, 2.0], 'Narrow to wide roads', 'relative']], 'imperial'],
    ['Settlements', [['buildingScale', 'Building size', 'centred', [0.3, 1.5], 'Small to large buildings']], 'imperial'],
    ['Labels', [
      ['impLettering', 'Type', 'select', [['hybrid', 'Cormorant & Crimson'], ['cormorant', 'Cormorant throughout'], ['baskerville', 'Baskerville & Crimson']]],
      ['impType', 'Lettering ink', 'color'],
    ], 'imperial'],

    // shared, after each look's own lettering (a look's font and inks come first)
    ['Labels', [
      ['labelFont', 'Settlement font', 'select', MM.FONTS], ['labelWeight', 'Weight', 'select', [400, 500, 600, 700], true],
      ['labelColor', 'Colour', 'color'], ['labelSize', 'Default size', 'range', 0.08, 0.6, 0.01],
      ['labelSpacing', 'Letter spacing', 'range', -0.5, 3, 0.05], ['labelRot', 'Default rotation', 'range', -180, 180, 1],
      ['labelUpper', 'Settlement names in capitals', 'check'],
    ]],
  ];
  // the shared groups, in order, under their category headings
  const STYLE_CATEGORIES = [
    ['Paper & colour', ['Paper', 'Hand tints', 'Colour plates']],
    ['Land & water', ['Relief', 'Woods', 'Fields', 'Field parcels', 'Water', 'Marsh']],
    ['Routes & settlements', ['Roads', 'Settlements', 'Fieldworks', 'Network points']],
    ['Labels & markings', ['Labels', 'Area borders', 'Grid & numbers']],
  ];
  // numbers printed on the hexes: hidden with the grid (MM.Kinds.hiddenGrid)
  const HEX_NUMBER_KEYS = new Set(['opCoords', 'opCoord', 'opPeaks', 'opLevels', 'staffNumbers', 'staffCheck']);
  // style sliders: sizes and spacings move on a ratio scale; real units keep their units instead of 1.00×
  const STYLE_LOG = new Set(['washScale', 'slopeWidth', 'slopeDotSize', 'slopeDotSpacing', 'forestDotSize', 'forestDotSpacing',
    'marshSpacing', 'worksWidth', 'roadWidth', 'buildingScale', 'labelSize', 'gridWidth', 'gridTick']);
  const STYLE_UNITS = {
    labelRot: (v) => `${Math.round(v)}°`,
    labelSpacing: (v) => `${(v * 10).toFixed(1)}%`, // of the letter height
    areaGap: (v) => `${v.toFixed(1)} mm`, areaNumberSize: (v) => `${v.toFixed(1)} mm`,
    netDot: (v) => `${v.toFixed(2)} mm`, netKeyDot: (v) => `${v.toFixed(2)} mm`, netLabel: (v) => `${v.toFixed(1)} mm`, netKeyLabel: (v) => `${v.toFixed(1)} mm`,
  };

  /* Compact swatch-tile drawer for Watercolour seasons. Returns null when colours no longer match a stock preset. */
  function wcSeasonDrawer() {
    const body = el('div', { className: 'ui-lookDrawerBody' });
    const note = el('p', { className: 'ui-lookNote' });
    const choices = Object.entries(MM.PALETTES).map(([key, p]) => ({
      value: key, label: p.label, title: `Apply ${p.label.toLowerCase()} colours`,
      swatches: [p.levels[0], p.levels[3], p.forestColors[0], p.riverFill],
    }));
    const tiles = MM.ui.chips(MM.matchPalette(doc.style), choices, {
      layout: 'tiles', ariaLabel: 'Season',
      onPick: (key) => { snapshot(); MM.applyPalette(doc.style, key); buildStyleForm(); buildToolOptions(); changed(); },
    });
    const sync = () => {
      const match = MM.matchPalette(doc.style);
      tiles.setSelected(match);
      note.textContent = match ? `${MM.PALETTES[match].label} preset · colours only` : 'Custom colours · click a season to apply';
    };
    sync();
    body.append(tiles, note);
    return { node: body, sync };
  }
  /* Operational look: seasonal swatch-tile drawer populating editable op* colour pickers. */
  function opSeasonDrawer() {
    const body = el('div', { className: 'ui-lookDrawerBody' }), presets = MM.operationalPresets;
    const note = el('p', { className: 'ui-lookNote' });
    const choices = Object.entries(presets).map(([key, p]) => ({
      value: key, label: p.name, title: p.note,
      swatches: [p.bands[0], p.bands[3], p.wood, p.road, p.water],
    }));
    const tiles = MM.ui.chips(MM.matchOperationalPalette(doc.style), choices, {
      layout: 'tiles', ariaLabel: 'Season',
      onPick: (key) => { snapshot(); MM.applyOperationalPalette(doc.style, key); buildStyleForm(); buildToolOptions(); buildSelection(); changed(); },
    });
    const sync = () => {
      const match = MM.matchOperationalPalette(doc.style);
      tiles.setSelected(match);
      note.textContent = match ? presets[match].note : 'Custom colours · click a season to apply';
    };
    sync();
    body.append(tiles, note);
    return { node: body, sync };
  }
  /* Imperial Survey: printing-method tile drawer. Each keeps its own colours, so switching loses nothing. */
  const IMP_DOTS = { bw: ['#f2ebdc', '#888071', '#25231e'], tinted: ['#f2ebdc', '#b8cf9c', '#88b9c6'], chromo: ['#b06c42', '#5280a8', '#25231e'] };
  const IMP_SHORT = { bw: 'Copperplate', tinted: 'Hand-Tinted', chromo: 'Chromo' };
  function impPrintingDrawer() {
    const body = el('div', { className: 'ui-lookDrawerBody' }), st = doc.style;
    const active = st.impPreset || 'bw';
    const note = el('p', { className: 'ui-lookNote', textContent: (MM.imperialPresets.find((p) => p[0] === active) || MM.imperialPresets[0])[2] });
    const tiles = MM.ui.chips(active, MM.imperialPresets.map(([value, label, title]) => ({
      value, label: IMP_SHORT[value] || label, title: `${label}: ${title}`, dots: IMP_DOTS[value],
    })), {
      layout: 'tiles', ariaLabel: 'Printing method',
      onPick: (key) => { snapshot(); st.impPreset = key; buildStyleForm(); buildToolOptions(); changed(); },
    });
    body.append(tiles, note);
    return { node: body, sync: () => {} };
  }
  /* Staff look's on/off switches ('switch' items in STYLE_UI). Level tint and relief shading share the saved key
     staffMode A–D; a switch with a strength shows its slider (centred on the look's default) while it is on. */
  const staffMode = (st) => ({ tint: ['B', 'D'].includes(st.staffMode), shade: ['C', 'D'].includes(st.staffMode) });
  const setStaffMode = (st, tint, shade) => { st.staffMode = tint ? (shade ? 'D' : 'B') : (shade ? 'C' : 'A'); };
  const STYLE_SWITCHES = {
    staffGeometry: { read: (st) => st.staffGeometry === 'straight', write: (st, v) => { st.staffGeometry = v ? 'straight' : 'smooth'; }, tip: 'Straight runs with rounded bends; off for smooth curves' },
    staffTint: { read: (st) => staffMode(st).tint, write: (st, v) => setStaffMode(st, v, staffMode(st).shade), tip: 'Darken each level up', strength: [0.005, 0.21] },
    staffShade: { read: (st) => staffMode(st).shade, write: (st, v) => setStaffMode(st, staffMode(st).tint, v), tip: 'Light the slopes from the north-west', strength: [0.01, 0.65] },
    staffMajor: { read: (st) => st.staffMajor !== false, write: (st, v) => { st.staffMajor = v; }, tip: 'A line between game levels' },
    staffMinor: { read: (st) => !!st.staffMinor, write: (st, v) => { st.staffMinor = v; }, tip: 'Fine lines between the levels' },
    staffNumbers: { read: (st) => !!st.staffNumbers, write: (st, v) => { st.staffNumbers = v; }, tip: 'Level numbers on raised hexes, in the map and the export' },
    staffCheck: { read: (st) => !!st.staffCheck, write: (st, v) => { st.staffCheck = v; }, tip: 'Each hex centre shows its terrain (W woods, M marsh, L lake, F field, C clear) and level, including in exports' },
  };
  function styleSwitch(sec, key, label) {
    const st = doc.style, { read, write, tip, strength } = STYLE_SWITCHES[key];
    let level = null;
    const box = MM.ui.toggle(read(st), (on) => { snapshot(); write(st, on);
      MM.analytics?.event('style-setting', doc, { key, enabled: on }, key + on);
      if (level) level.hidden = !read(st); changed(); }, { title: tip });
    sec.append(row(label, box, { title: tip }));
    if (strength) {
      level = row('Strength', centredSlider(st, key, MM.DEFAULT_STYLE[key], strength, 'Lighter to stronger'));
      level.querySelector('input').setAttribute('aria-label', label + ' strength');
      level.hidden = !read(st);
      sec.append(level);
    }
  }

  /* A centred slider (−100 … 0 … +100, double-click resets to 0) over a style value: 0 is `def`, the ends are
     min and max (MM.centredScale). It writes the original style key, so saved maps keep their custom values. */
  function centredSlider(style, key, def, [min, max], hint) {
    const sc = MM.centredScale(def, min, max);
    return MM.ui.slider(sc.toSlider(style[key]), {
      min: -100, max: 100, step: 1, def: 0, title: hint, format: (n) => (n > 0 ? '+' + n : String(n)),
      onCommit: (n) => { snapshot(); style[key] = sc.fromSlider(n);
        const direction = n === 0 ? 'default' : n > 0 ? 'higher' : 'lower';
        MM.analytics?.event('style-setting', doc, { key, direction, adjustment: Math.round(n / 10) * 10 }, key + direction);
        changed(); buildToolOptions(); dropSnapshotIfUnchanged(); },
    });
  }

  const lookCaptions = { watercolour: 'Painted washes', imperial: 'Engraved slopes', staff: 'Fine contour lines', operational: 'Flat colour bands' };
  const lookImage = name => 'assets/look-' + name + '.jpg';
  // Each group's caption and close-up tile in assets/details/: one value, or one per look (watercolour's is the fallback).
  const detailSamples = {
    Paper: [{ watercolour: 'Wash · Grain · Ageing', staff: 'Paper colour', operational: 'Paper · Mottling · Grain', imperial: 'Paper · Ink · Press' },
      { watercolour: 'wc-paper', staff: 'st-survey', operational: 'op-relief', imperial: 'imp-paper' }],
    'Hand tints': ['Wash strength · Feature colours', 'imp-tints'],
    'Colour plates': ['Relief · Water · Plate strength', 'imp-plates'],
    Relief: [{ watercolour: 'Hill shape · Slope shading', staff: 'Contours · Tint · Shading', operational: 'Level colours · Slope contrast', imperial: 'Hachures · Spot heights' },
      { watercolour: 'wc-elevation', staff: 'st-roads', operational: 'op-relief', imperial: 'imp-engraving' }],
    Woods: [{ watercolour: 'Tree density · Forest edges', staff: 'Woodland · Edge · Trees', operational: 'Canopy · Density · Coverage', imperial: 'Woodland style · Density' },
      { watercolour: 'wc-woods', staff: 'st-woods', operational: 'op-woods', imperial: 'imp-engraving' }],
    Fields: [{ watercolour: 'Hatching colour · Strength', operational: 'Field ground · Ditches · Crops' }, { watercolour: 'wc-fields', operational: 'op-fields' }],
    'Field parcels': ['Parcel colours · Texture', 'wc-parcels'],
    Water: [{ watercolour: 'Shoreline · Flow streaks', staff: 'Water colour', operational: 'Water · Banks · Shoreline', imperial: 'Water-lining' },
      { watercolour: 'wc-water', staff: 'st-survey', operational: 'op-fields', imperial: 'imp-engraving' }],
    Marsh: [{ watercolour: 'Wetness · Reeds', operational: 'Marsh ground · Reeds' }, { watercolour: 'wc-marsh', operational: 'op-fields' }],
    Roads: [{ watercolour: 'Road width · Bridges · Railways', staff: 'Colour · Straight roads · Width', operational: 'Road colours · Straight roads · Width', imperial: 'Road width' },
      { watercolour: 'wc-roads', staff: 'st-roads', operational: 'op-routes', imperial: 'imp-engraving' }],
    Settlements: [{ watercolour: 'Buildings · Roofs · Walls', staff: 'Buildings · City ground · Size', operational: 'Town symbols · Colours · Size', imperial: 'Building size' },
      { watercolour: 'wc-settlements', staff: 'st-survey', operational: 'op-routes', imperial: 'imp-engraving' }],
    Fieldworks: [{ watercolour: 'Fortifications · Earthworks', staff: 'Size · Detail · Parade ground' }, 'wc-fieldworks'],
    'Network points': ['Town dots · Names', 'campaign-points'],
    Labels: [{ watercolour: 'Place names · Size · Spacing', operational: 'Font · Inks · Halo · Size', imperial: 'Typeface · Ink · Size' },
      { watercolour: 'wc-labels', operational: 'op-lettering', imperial: 'imp-lettering' }],
    'Area borders': ['Line weight · Area numbers', 'area-borders'],
    'Grid & numbers': [{ watercolour: 'Grid lines · Marker colours', staff: 'Grid · Check hexes · Markers', operational: 'Grid · Hex numbers · Markers' }, 'wc-grid'],
  };
  const forLook = (v, look) => (v && typeof v === 'object' ? (v[look] ?? v.watercolour) : v);
  function detailHeader(group, look) {
    const [caption, art] = detailSamples[group] || ['', null];
    const sample = el('span'), file = forLook(art, look);
    sample.style.backgroundImage = 'url("' + (file ? 'assets/details/' + file + '.jpg' : lookImage(look)) + '")';
    return { sample, summary: forLook(caption, look) || '' };
  }

  function buildStyleForm() {
    const box = $('#styleForm');
    rememberGroups(box);
    clearControls(box);
    const L = MM.Kinds.lookFor(doc), look = L.name;
    // Look: which renderer draws the map. Each keeps its own settings, so switching back and forth loses nothing.
    // Presets (seasons / printing method) expand inside the active card; looks without presets (Staff) stay closed.
    const drawers = { watercolour: wcSeasonDrawer(), imperial: impPrintingDrawer(), operational: opSeasonDrawer() };
    const syncActiveDrawer = () => { if (drawers[look]) drawers[look].sync(); };
    const looks = MM.ui.chips(look, Object.values(MM.LOOKS).filter((l) => MM.Kinds.hasLook(doc, l)).map(({ name, label, tip }) => ({
      value: name, label, title: tip, image: lookImage(name), caption: lookCaptions[name], drawer: drawers[name]?.node,
    })), {
      ariaLabel: 'Map style',
      onPick: (name) => { snapshot(); const from = doc.style.look; doc.style.look = name;
        MM.analytics?.event('style-select', doc, { from: Object.hasOwn(MM.LOOKS, from) ? from : 'other' }); buildStyleForm(); buildToolOptions(); buildSelection(); changed(); },
    });
    const more = el('button', { className: 'icon', ariaLabel: 'Style file options', title: 'Style file: export, import, reset', innerHTML: MM.Icons.svg('dots') });
    menuButton(more, [
      ['Export style…', () => { MM.analytics?.event('style-export', doc); download(new Blob([MM.Files.encode(doc.style, 'style')], { type: 'application/json' }), 'map-style.json'); }],
      ['Import style…', () => pickFile((txt) => { const style = MM.Files.readStyle(txt); snapshot(); doc.style = style; MM.analytics?.event('style-import', doc); buildStyleForm(); buildToolOptions(); changed(); })],
      '-',
      ['Reset to default', () => { MM.analytics?.event('style-reset', doc); snapshot(); doc.style = JSON.parse(JSON.stringify(Object.assign({}, MM.DEFAULT_STYLE, MM.Kinds.STYLE[MM.Kinds.of(doc)]))); buildStyleForm(); buildToolOptions(); changed(); }],
    ]);
    const head = el('div', { className: 'stylehead' });
    head.append(el('h3', { textContent: 'Map style', title: 'Which art style draws the map. Each keeps its own settings.' }), more);
    const lookSec = el('section');
    lookSec.append(head, looks);
    box.append(lookSec);
    const details = el('section');
    details.append(el('h3', { textContent: 'Map details' }));
    box.append(details);
    // gather each shared group's items for this map kind and look, then lay the groups out by category
    const groups = new Map(), ignores = new Set(L.ignores || []), hidden = MM.Kinds.hiddenGrid(doc);
    for (const [group, items, tag] of STYLE_UI) {
      // each kind of map shows the groups it has something to style with (js/kinds.js); a look's own items show in it
      if (!MM.Kinds.showsStyle(doc, group, tag)) continue;
      if (tag && !MM.Kinds.KINDS.includes(tag) && tag !== look) continue;
      if (look === 'imperial' && ((group === 'Hand tints' && doc.style.impPreset !== 'tinted') || (group === 'Colour plates' && doc.style.impPreset !== 'chromo'))) continue;
      for (const item of items) {
        if (ignores.has(item[0]) || (hidden && HEX_NUMBER_KEYS.has(item[0]))) continue;
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(item);
      }
    }
    const kindStyle = MM.Kinds.STYLE[MM.Kinds.of(doc)];
    const listed = new Set(STYLE_CATEGORIES.flatMap(([, names]) => names));
    const layout = STYLE_CATEGORIES.map(([name, names], i, all) =>
      [name, [...names, ...(i === all.length - 1 ? [...groups.keys()].filter((g) => !listed.has(g)) : [])].filter((g) => groups.has(g))]);
    for (const [categoryName, names] of layout) {
      if (!names.length) continue;
      const section = el('div');
      section.append(category(categoryName));
      details.append(section);
      for (const group of names) {
        const { sample, summary } = detailHeader(group, look);
        const { body } = inspectorGroup(section, look + ':' + group, group, summary, sample, false, 'style');
        for (const [key, label, type, a, b, c] of groups.get(group)) {
          if (type === 'switch') { styleSwitch(body, key, label); continue; }
          if (type === 'centred') {
            // a kind's own starting value is the slider's middle; 'relative' ends are shares of it
            const def = key in kindStyle ? kindStyle[key] : MM.getPath(MM.DEFAULT_STYLE, key);
            body.append(row(label, centredSlider(doc.style, key, def, c === 'relative' ? [a[0] * def, a[1] * def] : a, b)));
            continue;
          }
          let spec;
          if (type === 'range') {
            // a kind's own starting values are its defaults, and its sliders reach them
            const def = key in kindStyle ? kindStyle[key] : MM.getPath(MM.DEFAULT_STYLE, key);
            spec = { type, min: def < a ? def * 0.5 : a, max: def > b ? def * 2 : b, step: c, def, log: STYLE_LOG.has(key), unit: STYLE_UNITS[key] };
          }
          else if (type === 'select') spec = { type, options: a, numeric: !!b };
          else spec = { type };
          body.append(row(label, control(doc.style, key, spec, () => { changed(); syncActiveDrawer(); if (key.startsWith('levels') || key.startsWith('forest') || key === 'fieldColor' || key.startsWith('parcel') || key === 'waterColor' || key === 'marshColor' || key.startsWith('opBands') || key === 'opWood' || key === 'opField' || key.startsWith('opCrops') || key === 'opWater' || key === 'opMarsh' || key.startsWith('staff') || key.startsWith('imp')) buildToolOptions(); })));
        }
      }
    }
  }

  /* ---------- files ---------- */
  function dialogChoice(dialog) {
    if (dialog.open) return 'cancel';
    // Escape closes a native dialog without changing its previous return value.
    dialog.returnValue = 'cancel';
    dialog.showModal();
    return new Promise(resolve => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true });
    });
  }
  const replaceDialog = $('#replaceDialog');
  async function confirmReplacement(action) {
    if (!hasMap && !drafts.raw()) return true;
    $('#replaceMessage').textContent = action + ' will replace your current map and its browser autosave. You can download a copy before continuing.';
    return (await dialogChoice(replaceDialog)) === 'replace';
  }
  $('#replaceSave').onclick = async () => {
    const buttons = replaceDialog.querySelectorAll('button');
    buttons.forEach(b => b.disabled = true);
    try { await saveJSON(); }
    finally {
      buttons.forEach(b => b.disabled = false);
      if (replaceDialog.open) $('#replaceSave').focus();
    }
  };

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  async function readFile(file, apply) {
    try { await apply(await file.text()); }
    catch (e) { alert('Could not open file: ' + e.message); }
  }
  function pickFile(cb) {
    const inp = $('#fileInput');
    inp.value = '';
    inp.onchange = () => { const f = inp.files[0]; if (f) readFile(f, cb); };
    inp.click();
  }
  const baseName = () => ((doc.labels[0] && doc.labels[0].text) || 'map').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  async function saveJSON() {
    try { await writeMapFile(); }
    catch (e) { alert('Could not save map: ' + e.message); }
  }
  async function writeMapFile() {
    if (campaign() && MM.NetworkPanel) await MM.NetworkPanel.finish(); // roads left straight in graph view get their shapes
    const out = doc, name = baseName();
    const project = data => new Blob([MM.Files.encode(data, 'map')], { type: 'application/json' });
    let file = project(out);
    if (out.trace) {
      const image = await MM.Trace.getBlob(out.trace.id);
      const size = bytes => bytes < 1000000 ? Math.ceil(bytes / 1000) + ' KB' : (bytes / 1000000).toFixed(1) + ' MB';
      // Base64 stores three input bytes in four characters. Estimate before encoding.
      $('#traceSaveInfo').textContent = image
        ? `Include the image to open the project anywhere. Estimated file size is ${size(file.size + 4 * Math.ceil(image.size / 3))} with the image or ${size(file.size)} without it.`
        : `The trace image is unavailable in this browser. You can save the project without it (${size(file.size)}).`;
      $('#traceSaveInclude').disabled = !image;
      const choice = await dialogChoice($('#traceSaveDialog'));
      if (choice === 'include' && image) {
        const data = await MM.Trace.blobToDataURL(image);
        file = project({ ...out, trace: { ...out.trace, data } });
      } else if (choice !== 'without') return;
    }
    download(file, name + '.json');
    MM.analytics?.event('project-save', out);
  }
  function openText(txt) {
    const next = MM.Files.readMap(txt), previous = doc;
    try { setDoc(next); }
    catch (e) { setDoc(previous, true); throw e; }
    history.snapshot(previous); updateHistory();
    MM.analytics?.event('project-open', doc);
    enterEditor();
  }
  async function randomMap() {
    if (!await confirmReplacement('Generating a random map')) return;
    snapshot();
    const d = MM.newDoc(doc.paper);
    d.style = JSON.parse(JSON.stringify(doc.style));
    d.hexSize = doc.hexSize; d.orient = doc.orient;
    MM.generateMap(d, Math.floor(Math.random() * 1e6));
    if (doc.trace) d.trace = doc.trace;
    setDoc(d, true);
  }
  async function openProject(text) {
    if (await confirmReplacement('Opening this project')) openText(text);
  }
  async function openExample(name, generate) {
    if (!await confirmReplacement('Opening the ' + name + ' example')) return;
    snapshot();
    setDoc(generate());
    enterEditor();
    setTab('style');
  }
  const openMap = () => pickFile(openProject);
  /* ---------- home ---------- */
  const examples = [
    { id: 'rivoli', name: 'Rivoli', kind: 'hex', make: () => MM.generateMap(MM.newDoc(), 1797) },
    { id: 'staff', name: 'Staff map', kind: 'hex', make: MM.staffExample },
    { id: 'operational', name: 'Operational map', kind: 'hex', make: MM.operationalExample },
  ];
  let exampleIndex = 0, previewMap = null, homeTarget = null, homeToken = 0, homeBlobUrl = null;
  function clearHomeArt() {
    if (homeBlobUrl) { URL.revokeObjectURL(homeBlobUrl); homeBlobUrl = null; }
    window.__homeInstant = null;
    $('#homeArt').replaceChildren();
  }
  function showHomeBlob(blob, token, keepCurrent = false) {
    const url = URL.createObjectURL(blob);
    const img = el('img', { src: url, alt: '' });
    img.decoding = 'sync';
    if (!keepCurrent) {
      clearHomeArt();
      homeBlobUrl = url;
      $('#homeArt').replaceChildren(img);
      return;
    }
    const commit = () => {
      if (token !== homeToken || home.hidden) { URL.revokeObjectURL(url); return; }
      const oldUrl = homeBlobUrl;
      homeBlobUrl = url;
      window.__homeInstant = null;
      $('#homeArt').replaceChildren(img);
      if (oldUrl) URL.revokeObjectURL(oldUrl);
    };
    if (img.decode) img.decode().then(commit, commit);
    else img.onload = img.onerror = commit;
  }
  function showHomeCanvasCopy(src) {
    clearHomeArt();
    const copy = document.createElement('canvas');
    copy.width = src.width;
    copy.height = src.height;
    copy.getContext('2d').drawImage(src, 0, 0);
    $('#homeArt').replaceChildren(copy);
  }
  const landingInstantMeta = (target, ready) => {
    if (!target.sig) return null;
    if (!target.example) return draftInstantMeta(target.sig, ready);
    if (!hasMap && target.example.id === examples[0].id) {
      return {
        slot: target.slot,
        sig: target.sig,
        hasMap: false,
        name: target.example.name,
        type: 'Example · ' + MM.Kinds.names[target.example.kind],
        index: '1 / ' + examples.length,
        fontsReady: !!ready,
      };
    }
    return null;
  };
  function paintHome() {
    const target = homeTarget;
    if (!target || !target.needsRender) return;
    target.needsRender = false;
    const art = $('#homeArt');
    try {
      const map = target.example ? (previewMap || (previewMap = target.example.make())) : doc;
      const k = Math.min(1, 1800 / Math.max(map.width, map.height));
      const fonts = fontsReady;
      const cv = MM.renderMap(map, k, target.example ? { once: true } : {});
      clearHomeArt();
      art.replaceChildren(cv);
      target.fontsReady = fonts;
      if (target.example) {
        const meta = landingInstantMeta(target, fonts);
        if (meta) previews.saveInstant(meta, cv);
        previews.saveCanvas(target.slot, target.sig, cv, { fontsReady: fonts });
      } else {
        homeDraftRender = { rev: docEditRev, canvas: cv, fontsReady: fonts };
        syncDraftPreview();
      }
    } catch (error) {
      console.error(error);
      clearHomeArt();
      art.textContent = 'Preview unavailable';
    }
  }
  function applyCachedHome(target, hit, token, hasMatchingInstant) {
    showHomeBlob(hit.blob, token, hasMatchingInstant);
    target.fontsReady = hit.fontsReady;
    if (!target.example && target.sig) savedDraftPreview = { sig: target.sig, fontsReady: hit.fontsReady };
    const meta = landingInstantMeta(target, hit.fontsReady);
    if (meta) previews.saveInstantFromBlob(meta, hit.blob);
    target.needsRender = !hit.fontsReady && fontsReady;
    if (target.needsRender) requestRender();
  }
  function previewExample(index) {
    const token = ++homeToken;
    const browsing = index !== null;
    if (browsing) exampleIndex = (index + examples.length) % examples.length;
    const ex = browsing ? examples[exampleIndex] : null;
    previewMap = browsing ? null : doc;
    $('#homeExamples').hidden = !browsing;
    $('#homeBrowse').textContent = browsing ? 'Show current map' : 'Browse examples';
    $('#homeName').textContent = browsing ? ex.name : 'Current map';
    $('#homeType').textContent = (browsing ? 'Example' : 'In progress') + ' · ' + MM.Kinds.names[browsing ? ex.kind : MM.Kinds.of(doc)];
    $('#homeIndex').textContent = (exampleIndex + 1) + ' / ' + examples.length;

    const slot = browsing ? 'example:' + ex.id : 'draft';
    const sig = browsing ? previews.exampleSig(ex.id) : draftPreviewSig();
    const target = { example: ex, slot, sig, fontsReady: false, needsRender: false, loading: false };
    homeTarget = target;

    const boot = window.__homeInstant;
    const hasMatchingInstant = !!(boot && boot.slot === slot && boot.sig === sig && boot.el && boot.el.parentElement === $('#homeArt'));
    const instant = previews.peek(slot, sig);
    if (instant) {
      applyCachedHome(target, instant, token, hasMatchingInstant);
      return;
    }
    if (!browsing && S.rendered && renderedEditRev === docEditRev) {
      showHomeCanvasCopy(S.rendered);
      target.fontsReady = renderedFontsReady;
      target.needsRender = !renderedFontsReady && fontsReady;
      syncDraftPreview();
      if (target.needsRender) requestRender();
      return;
    }
    if (!hasMatchingInstant) clearHomeArt();
    if (!sig) {
      target.needsRender = true;
      requestRender();
      return;
    }
    target.loading = true;
    previews.get(slot, sig).then(hit => {
      if (token !== homeToken || home.hidden) return;
      target.loading = false;
      if (hit) { applyCachedHome(target, hit, token, hasMatchingInstant); return; }
      target.needsRender = true;
      requestRender();
    });
  }
  function onFontsReady() {
    if (home.hidden) { requestRender(); return; }
    if (homeTarget && !homeTarget.loading && !homeTarget.fontsReady) {
      homeTarget.needsRender = true;
      requestRender();
    }
  }
  function showHome() {
    cancelRefine();
    $('#app').inert = true;
    home.hidden = false;
    home.inert = false;
    $('#homeContinue').hidden = $('#homeBrowse').hidden = !hasMap;
    $('#homeNew').classList.toggle('primary', !hasMap);
    $('#homeWarning').hidden = $('#draftWarning').hidden;
    $('#homeWarning').textContent = $('#draftMessage').textContent;
    previewExample(hasMap ? null : 0);
    (hasMap ? $('#homeContinue') : $('#homeNew')).focus({ preventScroll: true });
  }
  function enterEditor() {
    if (home.hidden) return;
    hasMap = true;
    home.hidden = true;
    $('#app').inert = false;
    homeToken++;
    homeTarget = null;
    clearHomeArt();
    previewMap = null;
    $('#btnMenu').focus({ preventScroll: true });
    requestFullRender();
  }
  for (const via of ['Continue', 'New', 'Open', 'Example']) {
    $('#home' + via).addEventListener('click', () => MM.analytics?.event('app-start', null, { via: via.toLowerCase() }));
  }
  $('#homeContinue').onclick = enterEditor;
  $('#homeNew').onclick = newMapDialog;
  $('#homeOpen').onclick = openMap;
  $('#homeBrowse').onclick = () => previewExample($('#homeExamples').hidden ? 0 : null);
  $('#homePrev').onclick = () => previewExample(exampleIndex - 1);
  $('#homeNext').onclick = () => previewExample(exampleIndex + 1);
  $('#homeExample').onclick = () => {
    const ex = examples[exampleIndex];
    const selected = previewMap || ex.make();
    openExample(ex.name, () => selected);
  };

  // Appearance belongs to this browser, independent of the map and its undo history.
  const root = document.documentElement;
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  function syncTheme() {
    const mode = root.dataset.appearance;
    const dark = mode === 'auto' ? systemDark.matches : mode === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    for (const img of document.querySelectorAll('.homeMenu header img')) {
      img.src = 'assets/brand/saddle.svg#' + (dark ? 'espresso' : 'app');
    }
    sheetCache = null;
    if (home.hidden) drawView();
  }
  systemDark.addEventListener('change', () => {
    if (root.dataset.appearance === 'auto') syncTheme();
  });
  syncTheme();

  const options = $('#optionsDialog');
  const appearance = MM.ui.segments(root.dataset.appearance, [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Auto']], {
    ariaLabel: 'Appearance',
    onPick(mode) {
      root.dataset.appearance = mode;
      try { localStorage.setItem('hachure-theme', mode); } catch { /* Session only. */ }
      syncTheme();
    },
  });
  $('#appearance').append(row('Appearance', appearance, { stack: true, hint: 'Auto follows your system’s light or dark setting.' }));
  options.querySelector('.btnrow').append(MM.ui.button('Done', () => options.close(), { tone: 'primary' }));
  function openOptions() {
    options.showModal();
    appearance.querySelector('[aria-pressed=true]').focus();
  }
  $('#homeOptions').onclick = openOptions;
  const credits = $('#creditsDialog');
  credits.querySelector('.btnrow').append(MM.ui.button('Done', () => credits.close(), { tone: 'primary' }));
  const openCredits = () => credits.showModal();
  $('#homeCredits').onclick = (e) => { e.preventDefault(); openCredits(); };

  // Home icon, project menu and editor controls
  $('#btnHome').onclick = showHome;
  menuButton($('#btnMenu'), [
    ['New map…', newMapDialog],
    ['Random map', randomMap],
    '-',
    ['Open…', openMap],
    ['Save project (.json)', saveJSON, 'Ctrl+S'],
    '-',
    ['Options…', openOptions],
    ['Credits & privacy…', openCredits],
  ]);
  $('#btnFit').onclick = fitView;
  $('#zoomIn').onclick = () => zoomCenter(1.25);
  $('#zoomOut').onclick = () => zoomCenter(0.8);
  $('#btnUndo').onclick = undo;
  $('#btnRedo').onclick = redo;
  document.addEventListener('mousedown', (e) => { if (!$('#helpPop').hidden && !e.target.closest('#helpPop, .menu')) toggleHelp(false); });
  $('#previewQ').onchange = (e) => { S.previewK = +e.target.value; MM.analytics?.event('preview-quality', doc, { quality: S.previewK }); requestFullRender(); };
  const { updateExportOptions } = MM.createExport({
    getDoc: () => doc, el, download, baseName, drawTrace,
    traceReady: () => doc.trace?.visible && S.traceImg?.ready,
  });

  // drop an image to trace over it, or a .json map to open it
  canvas.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  canvas.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (!f) return;
    if (/^image\//.test(f.type)) loadTraceFile(f, false);
    else if (/\.json$/i.test(f.name)) readFile(f, openProject);
  });

  /* ---------- boot ---------- */
  window.addEventListener('resize', resizeCanvas);
  buildHelp();
  // centre the view on a map point (the Network card's list of roads outside the band)
  const centre = (x, y) => { fitted = false; const r = canvas.getBoundingClientRect(); S.view.x = x - r.width / 2 / S.view.z; S.view.y = y - r.height / 2 / S.view.z; drawView(); };
  const clearSel = () => { S.sel = null; if (S.tool !== 'select') setTool('select'); buildSelection(); drawView(); };
  MM.GeoPanel.init({ doc: () => doc, el, row, clearControls, snapshot, dropSnapshotIfUnchanged, saveSoon, drawView, changed: (...a) => { changed(...a); if (S.tool === 'select' && !S.sel) buildToolOptions(); }, centre, clearSel, flash, editCoast, coastEditing });
  // the hex under the pointer, in the canvas corner (battle maps only: other kinds' hexes are hidden terrain detail)
  canvas.addEventListener('pointermove', (ev) => {
    const b = canvas.getBoundingClientRect(), [x, y] = toMap(ev.clientX - b.left, ev.clientY - b.top);
    if (MM.Kinds.hiddenGrid(doc) || x < 0 || y < 0 || x > doc.width || y > doc.height) { $('#hexInfo').textContent = ''; return; }
    const [q, r] = MM.Hex.fromPixel(x, y, doc), h = doc.hexes[MM.Hex.key(q, r)] || {};
    $('#hexInfo').textContent = `${q}, ${r} · ${h.t || 'clear'} · L${h.e || 0}`;
  });
  canvas.addEventListener('pointerleave', () => { $('#hexInfo').textContent = ''; });
  if (!initial) initial = MM.generateMap(MM.newDoc(), 1797);
  resizeCanvas();
  setDoc(initial);
  updateExportOptions();
  setTool('select');
  tabs.forEach((b) => (b.onclick = () => { setTab(b.dataset.tab); MM.analytics?.event('panel-open', doc, { panel: b.dataset.tab }, b.dataset.tab); }));
  setTab((() => { try { return localStorage.getItem(TAB_KEY); } catch (e) { return null; } })() || 'edit');
  showHome();
  // re-render once web fonts arrive so labels use them (skipping Home when its cached preview already has them)
  MM.loadFonts().then(() => { fontsReady = true; onFontsReady(); });
  document.fonts.addEventListener && document.fonts.addEventListener('loadingdone', () => onFontsReady());
  window.MMapp = { get doc() { return doc; }, S, setDoc, requestRender, previews, buildSelection };
})();
