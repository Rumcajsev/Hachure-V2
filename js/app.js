/* Editor: viewport, tools, panels, undo, persistence, export. */
(function () {
  const MM = window.MM;
  const $ = (s) => document.querySelector(s);
  const RAD = Math.PI / 180;
  const STORE = 'hexmap-atelier-doc-v2';

  /* ---------- state ---------- */
  let doc;
  const S = {
    tool: 'select', level: 2, terrain: 'forest', brush: 0,
    snapRoad: true, snapRiver: false, snapWorks: false, worksSmooth: false,
    sel: null,          // {type:'town'|'house'|'label'|'marker'|'road'|'river'|'work'|'fort'|'townLabel'|'field', obj, vi?}
    fortNew: { shape: 'bastion', sides: 4, ravelins: false },
    fieldNew: { tint: 'yellow', tintStrength: 1, texture: 'lines', angle: 30, thickness: 0.6, strength: 0.5 }, // settings for the next field
    riverNew: { size: 0.1, taperStart: false, taperEnd: false }, // size and tapers for the next river
    bigNew: { mode: 'path', width: 2 }, // next Big river: 'path' (centre line + width), 'outline' (banks) or 'island'
    dragGroup: null,    // field / big-river corners being dragged together (excluded from snapping)
    drawing: null,      // {type:'road'|'river'|'works'|'field', pts:[]}
    hover: null,        // map coords
    view: { x: 0, y: 0, z: 0.5 },
    rendered: null, previewK: 0.5,
    painting: null,     // a brush stroke in progress: {keys: hexes it changed, last: [q, r] under the mouse}
    undo: [], redo: [],
    traceImg: null,     // {id, bmp?, missing?} decoded trace image for doc.trace
    align: null,        // two-point alignment in progress: {img:[], map:[]}
  };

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
  const ICON = {
    select: '<path d="M5 3l12 8-6 1.5L8 19z"/>',
    elev: '<path d="M3 19l6-10 4 6 3-4 5 8z"/><path d="M9 9l1.5 2.5"/>',
    terrain: '<circle cx="8" cy="9" r="3.5"/><circle cx="15" cy="8" r="3"/><circle cx="12" cy="14" r="3.5"/><path d="M12 17.5V21"/>',
    road: '<path d="M4 20c4-6 3-10 8-12s6-3 8-5"/><path d="M4 20c4-6 3-10 8-12s6-3 8-5" stroke-dasharray="1 3" transform="translate(1.5,1.5)"/>',
    river: '<path d="M3 7c3-2 5 2 8 0s5-2 8 0M3 13c3-2 5 2 8 0s5-2 8 0M3 19c3-2 5 2 8 0s5-2 8 0"/>',
    works: '<path d="M3 17l6-7 5 4 7-8"/><path d="M4 12.5l-1.5-1.5M8 8l-1-1.8M13 10.5l.2-2M18 6.5l-.6-1.9" />',
    fort: '<path d="M12 3l3 4h4l-1 4 3 3-4 1-1 5-4-2-4 2-1-5-4-1 3-3-1-4h4z"/>',
    town: '<rect x="4" y="11" width="6" height="8"/><rect x="12" y="7" width="8" height="12"/><path d="M14 11h4M14 15h4"/>',
    house: '<path d="M3 20c5-3 11-5 18-6"/><rect x="7" y="7" width="9" height="5" transform="rotate(-14 11.5 9.5)"/>',
    label: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
    marker: '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M10 15l2-6 2 6M10.7 13h2.6"/>',
    bigriver: '<path d="M2 5c5 1 9-2 13-1s5 2 7 1M2 19c5-1 8 1 12 0s6-2 8-1"/><path d="M8 12c2-2 5-2 7 0-2 2-5 2-7 0z"/>',
    crossing: '<path d="M3 8c3-2 5 2 8 0s5-2 8 0M3 17c3-2 5 2 8 0s5-2 8 0"/><rect x="9" y="4" width="6" height="16" rx="1"/>',
    field: '<path d="M4 7l8-3 8 4-1 11-13 1z"/><path d="M7 10l3 8M10 8l4 11M13 7l4 12"/>',
    trace: '<rect x="3" y="5" width="15" height="12" rx="1"/><path d="M3 14l4-4 4 4 2-2 5 5"/><path d="M15 21l6-6M18 21h3v-3"/>',
    key: '<path d="M12 21s-6-6.2-6-11a6 6 0 0112 0c0 4.8-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
  };
  // tools in rail order; groups are separated by a divider
  const TOOL_GROUPS = [
    [['select', 'Select / move (V)', 'V']],
    [['elev', 'Elevation brush (E)', 'E'], ['terrain', 'Terrain brush (T)', 'T']],
    [['road', 'Draw road (R)', 'R'], ['river', 'Draw river (I)', 'I'], ['bigriver', 'Draw big river (N)', 'N'], ['crossing', 'Place bridge or ford (X)', 'X'], ['works', 'Draw entrenchment (W)', 'W'], ['field', 'Draw field (G)', 'G']],
    [['town', 'Place village (H)', 'H'], ['house', 'Place building (U)', 'U'], ['fort', 'Place fort (B)', 'B'], ['label', 'Place label (L)', 'L'], ['marker', 'Place hex marker (M)', 'M'], ['key', 'Place key place (K)', 'K']],
    [['trace', 'Adjust trace image (A)', 'A']],
  ];
  const TOOLS = TOOL_GROUPS.flat();
  // one-line hint shown on the canvas
  const HINTS = {
    select: 'Click to select, drag to move · <b>Del</b> removes · <b>Space</b>+drag pans',
    elev: 'Paint elevation · <b>0–5</b> picks level · right-click paints 0',
    terrain: 'Paint terrain · <b>1–5</b> picks type · right-click clears',
    road: 'Click to add points · <b>Enter</b> finishes · <b>Alt</b> turns off snapping',
    river: 'Click to add points · <b>Enter</b> finishes',
    bigriver: '<b>Path</b>: click along the middle, <b>Enter</b> finishes · <b>Outline</b> / <b>Island</b>: click round it, close on the first corner',
    crossing: 'Click a river to place a bridge or ford · click a road bridge to restyle it',
    works: 'Click to add points · <b>Enter</b> finishes',
    field: 'Click to add corners · click the first corner or press <b>Enter</b> to close · <b>Alt</b> turns off snapping',
    fort: 'Click to place a fort',
    town: 'Click to place a village',
    house: 'Click to place a building · near a road it lines up with it',
    label: 'Click to place a label',
    marker: 'Click a hex to place a marker',
    trace: 'Drag to move · drag a corner to scale and rotate · <b>O</b> shows / hides',
    key: 'Click to mark a place that must get an area of its own · drag to move · <b>Del</b> removes',
  };
  // full explanation per tool, shown in the shortcuts popover
  const HINTS_FULL = {
    select: 'Click to select; drag to move. Drag road/river points. Double-click a path to add a point. <b>Del</b> removes. Middle-drag or <b>Space</b>+drag pans, wheel zooms.',
    elev: 'Paint elevation level (keys <b>0–5</b>). Right-click paints level 0.',
    terrain: 'Paint terrain (keys <b>1–5</b>). Right-click clears terrain.',
    road: 'Click to add points, double-click / <b>Enter</b> / right-click to finish, <b>Backspace</b> undo point, <b>Esc</b> cancel. Snaps to other roads &amp; villages (hold <b>Alt</b> to disable).',
    river: 'Click to add points, double-click / <b>Enter</b> / right-click to finish. Pick a size (brook, stream, river, broad river, or any width) and whether it narrows at its source or at its end (a dead-end backwater). A river that runs into another river, a big river or a lake joins it without a seam. Bridges appear where roads cross.',
    bigriver: 'For rivers too wide for a line (the Danube at Aspern). <b>Path</b> (the default): click along the middle of the river, set the width and press <b>Enter</b>; it becomes water that wide with corners on both banks to drag into shape, and the path stays as its main current for the flow streaks. <b>Outline</b>: click the corners of the water\'s outline round both banks and close it on the first corner (or double-click / <b>Enter</b>). Switch to <b>Island</b> and draw outlines inside it for islands; paint woods on them with the Terrain brush. Drag corners to move a bank, double-click an edge to add one, <b>Del</b> removes the selected corner. Flow streaks cover the whole big river.',
    crossing: 'Click on a river to place a bridge or a ford square across it, where no road crosses. Click on a road\'s automatic bridge to turn it into a ford. Select it to switch Bridge / Ford; drag to move, <b>Del</b> removes. The bridge look (stone, plank, pontoon) is set in Art style → Roads &amp; villages.',
    works: 'Click to add points of an entrenchment, double-click / <b>Enter</b> / right-click to finish. Ditch ticks face the front: select the line and use <b>Flip side</b>. Roads cut a gap through it.',
    field: 'Click to add the corners of a field; click the first corner, double-click or press <b>Enter</b> to close it. Corners snap to roads, rivers and other fields\' corners (hold <b>Alt</b> to place freely). Select a field to set its tint, texture, angle, thickness and strength. Dragging a corner moves the matching corner of neighbouring fields too; <b>Alt</b>+drag pulls it free.',
    fort: 'Click to place a fort. Select it to change its shape, sides, size and rotation. Roads crossing its walls get a gate bridge.',
    town: 'Click to place a village. Buildings line up along the nearest road automatically.',
    house: 'Click to place a lone building (farm or house, no label). Within about half a hex of a road it sits on the road edge on that side and turns with the road, also when the road is edited later. Select it to change shape (block, pair, L, U courtyard), colour, size and rotation; drag to move, <b>Del</b> removes.',
    label: 'Click to place a text label.',
    marker: 'Click a hex to place a lettered marker (entry areas, objectives…).',
    trace: 'Drag to move the trace image. Drag a corner to scale and rotate (<b>Shift</b>: scale only). <b>Shift</b>+wheel scales, <b>Alt</b>+wheel rotates, arrow keys nudge. <b>O</b> shows / hides it.',
    key: 'On an area map: click to mark a place that must get an area of its own (a village, a hilltop, a bridge). The areas are made round the key places the next time you make them (Map tab). Drag to move, <b>Del</b> removes.',
  };

  function buildToolbar() {
    const nav = $('#tools');
    nav.innerHTML = '';
    TOOL_GROUPS.forEach((group, gi) => {
      if (gi) nav.appendChild(el('div', { className: 'sep' }));
      for (const [id, title] of group) {
        const b = document.createElement('button');
        b.title = title;
        b.dataset.tool = id;
        b.innerHTML = `<svg viewBox="0 0 24 24">${ICON[id]}</svg>`;
        b.onclick = () => setTool(id);
        nav.appendChild(b);
      }
    });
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
    document.querySelectorAll('#tools button').forEach((b) => { b.hidden = !MM.Kinds.hasTool(doc, b.dataset.tool); });
    if (!MM.Kinds.hasTool(doc, S.tool)) setTool('select');
  }
  // a campaign map's roads run between its towns
  const hintFor = (t) => (doc && campaign() && t === 'road' ? 'Click a town, then along the way, and finish on another town · <b>Enter</b> finishes' : HINTS[t]);
  /* ---------- campaign maps: editing the network by hand (the rules are in js/campaign.js) ---------- */
  const C = MM.Campaign;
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
      const prev = S.undo.pop();
      if (prev) setDoc(JSON.parse(prev), true);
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
    flash.t = setTimeout(() => { $('#hint').innerHTML = hintFor(S.tool); }, 5000);
  }
  function setTool(t) {
    if (doc && !MM.Kinds.hasTool(doc, t)) return;
    if (t !== 'select' && graphView()) { flash('Graph view: only towns and roads of the graph can be changed. Switch the Network card back to <b>Map</b> for the other tools.'); return; }
    if (S.drawing) finishPath();
    // picking a drawing tool swaps the panel from the selected object to that tool's options
    if (t !== 'select' && S.sel) { S.sel = null; buildSelection(); }
    S.tool = t;
    document.querySelectorAll('#tools button').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
    if (t !== 'trace') S.align = null;
    $('#hint').innerHTML = hintFor(t);
    buildToolOptions();
    if (t === 'trace') { setTab('map'); $('#traceSection').scrollIntoView({ block: 'nearest' }); }
    else if (!$('#toolOptions').hidden) setTab('edit');
    drawView();
  }

  /* ---------- side panel tabs ---------- */
  const TAB_KEY = 'hexmap-atelier-tab';
  function setTab(name) {
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('#panel .tab').forEach((d) => { d.hidden = d.id !== 'tab-' + name; });
    try { localStorage.setItem(TAB_KEY, name); } catch (e) { /* private mode */ }
  }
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
    const r = anchor.getBoundingClientRect();
    m.style.top = r.bottom + 4 + 'px';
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
    doc = d;
    S.sel = null; S.drawing = null; S.align = null;
    buildMapForm(); buildStyleForm(); buildSelection(); buildToolOptions(); buildTraceForm();
    syncTools();
    syncTraceImage();
    if ($('#exportScale').options.length) updateExportOptions();
    if (!keepView) fitView();
    if (traceOnly) { saveSoon(); drawView(); } else requestRender();
  }
  // true when two serialised docs differ only in their trace placement (no re-render needed)
  // (the real-world location and the saved land cover, heights by hex and OSM lines are view-only too: they only change the check layers)
  const sansTrace = (json) => { const o = JSON.parse(json); delete o.trace; delete o.geo; delete o.landCover; delete o.heights; delete o.lines; return JSON.stringify(o); };
  const onlyTraceDiffers = (a, b) => sansTrace(a) === sansTrace(b);
  function snapshot() {
    S.undo.push(JSON.stringify(doc));
    if (S.undo.length > 150) S.undo.shift();
    S.redo = [];
  }
  function dropSnapshotIfUnchanged() {
    if (S.undo.length && S.undo[S.undo.length - 1] === JSON.stringify(doc)) S.undo.pop();
  }
  function undo() {
    if (!S.undo.length) return;
    const cur = JSON.stringify(doc), prev = S.undo.pop();
    S.redo.push(cur);
    setDoc(JSON.parse(prev), true, onlyTraceDiffers(cur, prev));
  }
  function redo() {
    if (!S.redo.length) return;
    const cur = JSON.stringify(doc), next = S.redo.pop();
    S.undo.push(cur);
    setDoc(JSON.parse(next), true, onlyTraceDiffers(cur, next));
  }
  let saveTimer = null;
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify(doc)); } catch (e) { /* quota */ } }, 600);
  }
  function changed(terrainOnlyLight) {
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
  function traceChanged() { saveSoon(); drawView(); }
  // one undo step for a burst of wheel / arrow-key adjustments
  let softTimer = null, softOpen = false;
  function softSnapshot() {
    if (!softOpen) { snapshot(); softOpen = true; }
    clearTimeout(softTimer);
    softTimer = setTimeout(() => { softOpen = false; dropSnapshotIfUnchanged(); buildTraceForm(); }, 500);
  }

  /* ---------- rendering ---------- */
  let renderQueued = false, rendering = false;
  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    $('#busy').hidden = false;
    requestAnimationFrame(() => setTimeout(doRender, 0));
  }
  function doRender() {
    renderQueued = false;
    if (rendering) return;
    // a campaign map in graph view is not painted; one whose roads were left straight there gets their shapes first
    if (campaign() && MM.NetworkPanel) {
      if (MM.NetworkPanel.graphOn()) { $('#busy').hidden = true; drawView(); return; }
      if (doc.network && doc.network.unshaped) { $('#busy').textContent = 'Drawing the roads…'; MM.NetworkPanel.finish(); return; }
    }
    rendering = true;
    // painting stays at the chosen preview quality: hex edits only redraw the terrain around the touched hexes
    const k = S.previewK;
    try {
      S.rendered = MM.renderMap(doc, k);
      renderRev++;
      const st = S.rendered.stats;
      $('#renderInfo').textContent = '';
      $('#previewQ').title = `Preview quality (export is always full quality)
Preview ${S.rendered.width}×${S.rendered.height}px · terrain ${st.terrain.toFixed(0)}ms${st.mode === 'partial' ? ' (patch)' : ''} · total ${st.total.toFixed(0)}ms`;
    } catch (e) {
      console.error(e);
      $('#renderInfo').textContent = 'Render error: ' + e.message;
    }
    rendering = false;
    $('#busy').hidden = !renderQueued;
    drawView();
  }

  function resizeCanvas() {
    const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    drawView();
  }
  // fits the map into the part of the window between the floating tools and the side panel
  function fitView() {
    const r = canvas.getBoundingClientRect(), m = marginPx();
    const left = Math.max(0, $('#tools').getBoundingClientRect().right - r.left);
    const right = Math.max(0, r.right - $('#panel').getBoundingClientRect().left);
    const w = Math.max(100, r.width - left - right);
    const z = Math.min(w / (doc.width + 2 * m), r.height / (doc.height + 2 * m)) * 0.94;
    S.view = { z, x: doc.width / 2 - (left + w / 2) / z, y: doc.height / 2 - r.height / 2 / z };
    drawView();
  }
  const marginPx = () => ((doc.paper && doc.paper.margin) || 0) * MM.PXMM;
  const toMap = (sx, sy) => [sx / S.view.z + S.view.x, sy / S.view.z + S.view.y];

  /* The sheet as the view shows it (the background, the paper and the map, scaled to the view) is kept in a
     screen-sized canvas and only drawn again when the view or the map changes: the view is redrawn on every mouse
     move (cursor readouts, hover), and scaling the map with the best smoothing costs ~20 ms a frame once it fills
     the window, so zoomed in every move lagged. While the view is moving (wheel, pan) the map is scaled with
     cheaper smoothing, and once it rests for a moment it is drawn again at the best. */
  let sheetCache = null, settleTimer = null, renderRev = 0;
  function viewMoved() {
    S.viewMoving = true;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => { S.viewMoving = false; drawView(); }, 180);
  }
  function drawSheet(ctx, z, dpr) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#151413';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr * z, 0, 0, dpr * z, -S.view.x * dpr * z, -S.view.y * dpr * z);
    const m = marginPx();
    ctx.shadowColor = 'rgba(0,0,0,.5)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = m ? (doc.paper.marginColor || '#ffffff') : '#c9bf8a';
    ctx.fillRect(-m, -m, doc.width + 2 * m, doc.height + 2 * m);
    ctx.shadowBlur = 0;
    if (m) { ctx.fillStyle = '#c9bf8a'; ctx.fillRect(0, 0, doc.width, doc.height); }
    // in a campaign map's graph view, the terrain alone (the network is drawn as a graph over it)
    const img = (graphView() && MM.cachedTerrain && MM.cachedTerrain(S.previewK)) || S.rendered;
    if (img) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = S.viewMoving ? 'low' : 'high';
      ctx.drawImage(img, 0, 0, doc.width, doc.height);
    }
  }
  function drawView() {
    if (!doc) return;
    const dpr = window.devicePixelRatio || 1, z = S.view.z, W = canvas.width, H = canvas.height;
    if (!W || !H) return;
    const key = [S.view.x, S.view.y, z, dpr, W, H, doc.width, doc.height, marginPx(), doc.paper.marginColor, renderRev, !!S.viewMoving, graphView()].join('|');
    if (!sheetCache || sheetCache.key !== key) {
      if (!sheetCache || sheetCache.canvas.width !== W || sheetCache.canvas.height !== H) sheetCache = { canvas: Object.assign(document.createElement('canvas'), { width: W, height: H }) };
      drawSheet(sheetCache.canvas.getContext('2d'), z, dpr);
      sheetCache.key = key;
    }
    vctx.setTransform(1, 0, 0, 1, 0, 0);
    vctx.drawImage(sheetCache.canvas, 0, 0);
    vctx.setTransform(dpr * z, 0, 0, dpr * z, -S.view.x * dpr * z, -S.view.y * dpr * z);
    drawTrace(vctx, z);
    MM.GeoPanel.draw(vctx, { x: S.view.x, y: S.view.y, z, w: canvas.width / dpr, h: canvas.height / dpr, dpr, hover: S.hover });
    drawOverlay(vctx, z);
  }

  /* ---------- trace image (view only, never exported) ---------- */
  const traceShown = () => doc.trace && doc.trace.visible && S.traceImg && S.traceImg.bmp;
  let gridCache = null;
  function drawTrace(ctx, z) {
    if (!traceShown()) return;
    const t = doc.trace;
    if (t.dim > 0) { ctx.fillStyle = `rgba(250,248,240,${t.dim})`; ctx.fillRect(0, 0, doc.width, doc.height); }
    MM.Trace.draw(ctx, t, S.traceImg);
    if (!t.grid) return;
    // plain hex outline over the image, limited to what is on screen
    const key = [doc.hexSize, doc.orient, doc.gridAnchor, doc.width, doc.height, (doc.gridOffset || {}).x, (doc.gridOffset || {}).y].join('|');
    if (!gridCache || gridCache.key !== key) gridCache = { key, list: MM.Hex.cover(doc, 0).map(([q, r]) => MM.Hex.center(q, r, doc)) };
    const r = canvas.getBoundingClientRect(), s = doc.hexSize;
    const x0 = S.view.x - s, y0 = S.view.y - s, x1 = S.view.x + r.width / z + s, y1 = S.view.y + r.height / z + s;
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
    if (S.tool === 'marker' && S.hover) {
      const [q, r] = MM.Hex.fromPixel(S.hover[0], S.hover[1], doc);
      hexPath(ctx, q, r, 0.21);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * px; guideStroke(ctx, px);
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
    if (S.live && S.live.kind === 'town') MM.drawTownPreview(ctx, doc, S.live.obj, S.live.dense);
    if (S.live && S.live.kind === 'label') MM.drawLabelPreview(ctx, doc, S.live.obj);
    if (S.live && S.live.kind === 'path' && S.live.obj.pts.length >= 2) {
      const lp = S.live.obj, isRoad = doc.roads.includes(lp);
      ctx.strokeStyle = isRoad ? (doc.style.roadColor || '#e8e4d0') : doc.rivers.includes(lp) ? (doc.style.riverFill || '#2a95a9') : (doc.style.worksColor || '#3e3424');
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = Math.max(2 * px, isRoad ? doc.style.roadWidth * doc.hexSize * (lp.w ?? 1) : doc.hexSize * 0.06);
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      MM.smoothPath(lp.pts, doc.hexSize * 0.06).forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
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
      const pts = S.hover ? [...S.drawing.pts, snapPoint(S.hover, S.drawing.type, S.altKey)] : S.drawing.pts;
      const col = { road: '#fff3c9', river: '#9fd3ff', works: '#f0c48c', field: '#ffe9a8', bigriver: S.bigNew.mode === 'island' ? '#ffc48c' : '#9fd3ff' }[S.drawing.type];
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
        ctx.beginPath(); ctx.arc(o.x, o.y, townRing(o, live) + 6 * px, 0, Math.PI * 2); guideStroke(ctx, px);
        const l = MM.townLabel(o, doc);
        if (l.text) outlineLabel(ctx, l);
      } else if (S.sel.type === 'house') { const g = MM.housePlace(o, doc, MM.densePaths(doc)); ctx.beginPath(); ctx.arc(g.x, g.y, g.r + 4 * px, 0, Math.PI * 2); guideStroke(ctx, px); }
      else if (S.sel.type === 'crossing') { const dn = MM.densePaths(doc), g = MM.crossingPlace(o, doc, dn, MM.bridges(Object.assign({}, doc, { crossings: [] }), dn)); ctx.beginPath(); ctx.arc(g.x, g.y, doc.hexSize * 0.3, 0, Math.PI * 2); guideStroke(ctx, px); }
      else if (S.sel.type === 'fort') { ctx.beginPath(); ctx.arc(o.x, o.y, (o.size ?? 1) * doc.hexSize * 1.1, 0, Math.PI * 2); guideStroke(ctx, px); }
      else if (S.sel.type === 'label') outlineLabel(ctx, o);
      else if (S.sel.type === 'marker') { const c = MM.Hex.corners(o.x, o.y, doc.hexSize * 0.3, doc.orient); ctx.beginPath(); c.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); guideStroke(ctx, px); }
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
  function drawAreaGuides(ctx, px) {
    const Ar = MM.Areas, A = doc.areas;
    const outline = (id) => { for (const R of Ar.rings(A, id)) { ctx.beginPath(); R.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); guideStroke(ctx, px); } };
    ctx.save();
    ctx.lineWidth = 2 * px; ctx.setLineDash([5 * px, 3 * px]);
    if (S.sel && S.sel.type === 'area') {
      ctx.strokeStyle = '#ffd36a'; outline(S.sel.obj.id);
      const c = S.areaClear;
      if (c && c.id === S.sel.obj.id) { ctx.strokeStyle = c.small ? '#e05a4a' : '#7fd17f'; ctx.setLineDash([3 * px, 3 * px]); ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); guideStroke(ctx, px, 0.4); }
    }
    if (S.hoverArea) { ctx.strokeStyle = '#8fd0ff'; ctx.setLineDash([5 * px, 3 * px]); outline(S.hoverArea.id); }
    ctx.setLineDash([]);
    if (S.live && S.live.kind === 'acorner') {
      ctx.strokeStyle = doc.style.gridColor; ctx.lineWidth = 1.5 * px; ctx.lineCap = ctx.lineJoin = 'round';
      for (const b of A.borders) if (b.a === S.live.obj.id || b.b === S.live.obj.id) { ctx.beginPath(); b.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); }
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

  function labelBox(l) {
    vctx.save();
    vctx.font = MM.labelFont(l, doc.style);
    if ('letterSpacing' in vctx) vctx.letterSpacing = ((l.spacing ?? doc.style.labelSpacing) * l.size * 0.1).toFixed(2) + 'px';
    const w = vctx.measureText(l.text || ' ').width;
    vctx.restore();
    const align = l.align || 'center';
    const x0 = align === 'left' ? 0 : align === 'right' ? -w : -w / 2;
    return { x0, x1: x0 + w, y0: -l.size * 0.6, y1: l.size * 0.6 };
  }
  function outlineLabel(ctx, l) {
    const b = labelBox(l), pad = 4 / S.view.z;
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate((l.rot || 0) * RAD);
    ctx.beginPath(); ctx.rect(b.x0 - pad, b.y0 - pad, b.x1 - b.x0 + pad * 2, b.y1 - b.y0 + pad * 2);
    guideStroke(ctx, 1 / S.view.z);
    ctx.restore();
  }
  function hitLabel(l, mx, my) {
    const b = labelBox(l), a = -(l.rot || 0) * RAD, dx = mx - l.x, dy = my - l.y;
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
    for (const m of [...doc.markers].reverse()) if (Math.hypot(m.x - mx, m.y - my) < Sx * 0.24) return { type: 'marker', obj: m };
    for (const l of [...doc.labels].reverse()) if (hitLabel(l, mx, my)) return { type: 'label', obj: l };
    if (doc.houses && doc.houses.length) {
      const dn = MM.densePaths(doc);
      for (const h of [...doc.houses].reverse()) { const g = MM.housePlace(h, doc, dn); if (Math.hypot(g.x - mx, g.y - my) < g.r + tol) return { type: 'house', obj: h }; }
    }
    if (doc.crossings && doc.crossings.length) {
      const dn = MM.densePaths(doc), autos = MM.bridges(Object.assign({}, doc, { crossings: [] }), dn);
      for (const c of [...doc.crossings].reverse()) { const g = MM.crossingPlace(c, doc, dn, autos); if (Math.hypot(g.x - mx, g.y - my) < Sx * 0.2 + tol) return { type: 'crossing', obj: c }; }
    }
    for (const t of [...doc.towns].reverse()) if (t.name && hitLabel(MM.townLabel(t, doc), mx, my)) return { type: 'townLabel', obj: t };
    for (const t of [...doc.towns].reverse()) if (Math.hypot(t.x - mx, t.y - my) < Sx * 0.45) return { type: 'town', obj: t };
    for (const f of [...doc.forts].reverse()) if (Math.hypot(f.x - mx, f.y - my) < (f.size ?? 1) * Sx * 0.8) return { type: 'fort', obj: f };
    const dense = MM.densePaths(doc);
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
    // big rivers (islands first, they sit inside), then fields under everything else
    const bigs = [...(doc.bigRivers || [])].reverse();
    for (const b of [...bigs.filter((b) => b.island), ...bigs.filter((b) => !b.island)]) if (inPolygon(b.pts, mx, my)) return { type: 'bigriver', obj: b };
    for (const f of [...doc.parcels].reverse()) if (inPolygon(f.pts, mx, my)) return { type: 'field', obj: f };
    if (campaign()) { const p = MM.NetworkPanel.placeAt(doc, mx, my, tol); if (p) return { type: 'place', obj: p }; }
    // an area map's area, under everything else
    if (areaMap()) { const a = MM.Areas.areaAt(doc, mx, my); if (a && !a.water) return { type: 'area', obj: a }; }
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
    if (best) return [best.x, best.y];
    if (!MM.Kinds.hiddenGrid(doc) && ((type === 'road' && S.snapRoad) || (type === 'river' && S.snapRiver))) {
      const [q, r] = MM.Hex.fromPixel(p[0], p[1], doc);
      const [cx, cy] = MM.Hex.center(q, r, doc);
      if (type === 'road') return [cx, cy];
      // rivers snap to hex vertices
      const c = MM.Hex.corners(cx, cy, doc.hexSize, doc.orient);
      let bv = c[0];
      for (const v of c) if (Math.hypot(v[0] - p[0], v[1] - p[1]) < Math.hypot(bv[0] - p[0], bv[1] - p[1])) bv = v;
      return [bv[0], bv[1]];
    }
    return [p[0], p[1]];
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
        if (S.tool === 'elev') h.e = erase ? 0 : S.level;
        else if (erase || S.terrain === 'clear') delete h.t;
        else h.t = S.terrain;
        if (!h.e) delete h.e;
        if (h.e || h.t) doc.hexes[key] = h; else delete doc.hexes[key];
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
    if (st && S.undo.length) doc.hexes = JSON.parse(S.undo.pop()).hexes;
    drawView();
  }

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
      if (!a || !b || a === b) flash('A road on a campaign map runs between two towns: start on a town and finish on another.');
      else if (C.edgeById(doc, 'c' + C.linkKey(a.id, b.id))) flash(`${a.name} and ${b.name} already have a road.`);
      else { snapshot(); campaignRegen({ type: 'road', id: C.addRoad(doc, a.id, b.id, pts) }); }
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
    const r = canvas.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    const [mx, my] = toMap(sx, sy);
    S.altKey = e.altKey;
    if (e.button === 1 || (e.button === 0 && spaceDown)) {
      drag = { kind: 'pan', sx, sy, vx: S.view.x, vy: S.view.y };
      return;
    }
    const t = S.tool;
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
      if (!S.drawing) S.drawing = { type: t, pts: [] };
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
      const town = MM.makeTown(doc, mx, my, 'Village ' + n, { color: S.townColor || 'red' });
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
        h = Object.assign({ id: MM.uid(), x: mx, y: my, shape: 'block', color: 'dark', size: 1, rot: 0 }, S.houseNew);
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
      const l = { id: MM.uid(), text: 'Label', x: mx, y: my, size: MM.Kinds.markScale(doc) * 0.3, rot: doc.style.labelRot, font: doc.style.labelFont, weight: doc.style.labelWeight };
      doc.labels.push(l);
      S.sel = { type: 'label', obj: l };
      buildSelection(true);
      changed();
      return;
    }
    if (t === 'marker') {
      snapshot();
      const [q, rr] = MM.Hex.fromPixel(mx, my, doc), [x, y] = MM.Hex.center(q, rr, doc);
      const m = { id: MM.uid(), x, y, text: S.markerText || 'A' };
      doc.markers.push(m);
      S.sel = { type: 'marker', obj: m };
      buildSelection(true);
      changed();
      return;
    }
    // select tool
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
      else if (hit.type === 'area') drag = null;
      else if (hit.vi !== undefined) drag = { kind: 'vertex', hit };
      else if (o.net) drag = null; // a network road moves with its towns, not on its own
      else if (hit.type === 'townLabel') drag = { kind: 'move', ox: mx - (o.x + (o.labelDx ?? 0)), oy: my - (o.y + (o.labelDy ?? doc.hexSize * 0.42)), hit };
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
    const inside = sx >= 0 && sy >= 0 && sx <= r.width && sy <= r.height;
    S.hover = inside ? [mx, my] : null;
    if (!drag) { if (inside) drawView(); return; }
    if (drag.kind === 'pan') {
      S.view.x = drag.vx - (sx - drag.sx) / S.view.z;
      S.view.y = drag.vy - (sy - drag.sy) / S.view.z;
      viewMoved();
      drawView();
    } else if (drag.kind === 'paint') {
      paintAt(mx, my, drag.erase);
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
      const p = snapPoint([mx, my], type, e.altKey || (obj.net && vi > 0 && vi < obj.pts.length - 1));
      others[vi] = p || save;
      liveChanged(obj);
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
      drag.move(mx - drag.ox, my - drag.oy);
      liveChanged(drag.hit.obj, 'acorner');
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
        const [q, rr] = MM.Hex.fromPixel(mx, my, doc);
        [obj.x, obj.y] = e.altKey ? [mx, my] : MM.Hex.center(q, rr, doc);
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
    if (kind !== 'pan') dropSnapshotIfUnchanged();
    if (kind === 'paint') endStroke();
    if (kind === 'fieldVertex') S.dragGroup = null;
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
    if (kind === 'acorner') { MM.Areas.cornerDone(doc, dr.hit.obj.id); buildSelection(); buildMapForm(); }
  }
  window.addEventListener('mouseup', endDrag);
  // switching windows mid-stroke can swallow the mouse up: finish the stroke so its render isn't left waiting
  window.addEventListener('blur', () => { if (drag && drag.kind === 'paint') endDrag(); });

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
    S.align = { img: [], map: [] };
    $('#hint').innerHTML = ALIGN_STEPS[0] + ' <b>Esc</b> cancels.';
    drawView();
  }
  function cancelAlign() { S.align = null; $('#hint').innerHTML = hintFor(S.tool); drawView(); }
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
    $('#hint').innerHTML = HINTS[S.tool];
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
    const f = Math.exp(-e.deltaY * 0.0015);
    S.view.z = Math.max(0.08, Math.min(8, S.view.z * f));
    S.view.x = mx - sx / S.view.z;
    S.view.y = my - sy / S.view.z;
    viewMoved();
    drawView();
  }, { passive: false });

  /* ---------- keyboard ---------- */
  window.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (document.querySelector('dialog[open]')) return;
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const k = e.key;
    // mid-stroke: Esc or undo takes the stroke back; switching tools waits until the mouse is up
    if (S.painting) {
      if (k === 'Escape' || ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z')) { e.preventDefault(); cancelStroke(); return; }
      if (/^[a-z]$/i.test(k) && !e.ctrlKey && !e.metaKey) return;
    }
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 's') { e.preventDefault(); saveJSON(); return; }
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
      if (k === 'Backspace') { S.drawing.pts.pop(); if (!S.drawing.pts.length) S.drawing = null; drawView(); return; }
    }
    if (k === 'Delete' || k === 'Backspace') { deleteSelection(); return; }
    if (k === 'Escape') { S.sel = null; buildSelection(); drawView(); return; }
    const map = { v: 'select', e: 'elev', t: 'terrain', r: 'road', i: 'river', n: 'bigriver', h: 'town', u: 'house', x: 'crossing', l: 'label', m: 'marker', a: 'trace', w: 'works', b: 'fort', g: 'field', k: 'key' };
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
  window.addEventListener('keyup', (e) => { if (e.key === ' ') spaceDown = false; });

  function deleteSelection() {
    const s = S.sel;
    if (!s) return;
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
    if (s.type === 'area' || s.type === 'acorner') return flash('Areas change by dragging their corners or merging them (Edit tab), or are made again on the Map tab.');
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
  function row(label, ctl, val) {
    const d = document.createElement('div');
    d.className = 'row';
    const s = document.createElement('span');
    s.textContent = label;
    const c = document.createElement('div');
    c.className = 'ctl';
    const parts = [].concat(ctl);
    c.append(...parts);
    if (val) c.append(val);
    // sliders with a default: double-clicking the label resets them too
    if (parts[0] && parts[0]._reset) { s.addEventListener('dblclick', parts[0]._reset); s.title = 'Double-click to reset to the default'; s.classList.add('resettable'); }
    d.append(s, c);
    return d;
  }
  function el(tag, props = {}, on = {}) {
    const e = document.createElement(tag);
    Object.assign(e, props);
    for (const k in on) e.addEventListener(k, on[k]);
    return e;
  }
  // a control bound to obj[key]; commit() after change
  function control(obj, key, spec, onChange) {
    const v = MM.getPath(obj, key);
    const done = (nv) => { MM.setPath(obj, key, nv); onChange && onChange(); };
    let snapTaken = false;
    const begin = () => { if (!snapTaken) { snapshot(); snapTaken = true; } };
    const end = () => { snapTaken = false; dropSnapshotIfUnchanged(); };
    // colours and sliders apply once, when the picker closes or the slider is let go: re-rendering on every
    // step of a drag makes them lag. While dragging only the slider's number follows along.
    const commit = (nv) => { snapshot(); done(nv); dropSnapshotIfUnchanged(); };
    if (spec.type === 'color') {
      return el('input', { type: 'color', value: v || '#000000' }, { change: (e) => commit(e.target.value) });
    }
    if (spec.type === 'range' && spec.def != null) return defaultSlider(v, spec, commit);
    if (spec.type === 'range') {
      const out = el('span', { className: 'val', textContent: fmt(v, spec.step) });
      const inp = el('input', { type: 'range', min: spec.min, max: spec.max, step: spec.step, value: v }, {
        input: (e) => { out.textContent = fmt(+e.target.value, spec.step); },
        change: (e) => commit(+e.target.value),
      });
      return [inp, out];
    }
    if (spec.type === 'select') {
      const s = el('select', {}, { change: (e) => { snapshot(); const nv = spec.numeric ? +e.target.value : e.target.value; done(nv); dropSnapshotIfUnchanged(); } });
      for (const o of spec.options) {
        const [val, lab] = Array.isArray(o) ? o : [o, o];
        s.append(el('option', { value: val, textContent: lab, selected: String(val) === String(v) }));
      }
      return s;
    }
    if (spec.type === 'check') {
      return el('input', { type: 'checkbox', checked: !!v }, { change: (e) => { snapshot(); done(e.target.checked); } });
    }
    if (spec.type === 'number') {
      return el('input', { type: 'number', value: v, step: spec.step || 1 }, { change: (e) => { snapshot(); done(+e.target.value); dropSnapshotIfUnchanged(); } });
    }
    return el('input', { type: 'text', value: v ?? '' }, { focus: begin, input: (e) => done(e.target.value), blur: end });
  }
  const fmt = (v, step) => (step >= 1 ? String(Math.round(v)) : (+v).toFixed(step >= 0.1 ? 1 : 2));

  /* A slider with its default in the middle of the track. The left half runs from min to the default, the right
     half from the default to max (each half logarithmic when spec.log, so ½× and 2× sit equally far out). The number
     shows the value as a multiple of the default (1.00×), or in real units when spec.unit formats it. A default at
     either end of the range keeps a plain linear track. Double-click (slider, number or label) resets to the default.
     The stored value is unchanged: only the track and the number are remapped. */
  const SLIDER_N = 1000;
  function sliderMap(spec) {
    const { min, max, def, step } = spec;
    const centred = def > min && def < max, log = spec.log && min > 0;
    const half = (a, b) => (log ? [(v) => Math.log(v / a) / Math.log(b / a), (t) => a * Math.pow(b / a, t)] : [(v) => (v - a) / (b - a), (t) => a + (b - a) * t]);
    const [lo, loInv] = half(min, def), [hi, hiInv] = half(def, max), [all, allInv] = half(min, max);
    const dec = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    const snap = (v) => +Math.min(max, Math.max(min, min + Math.round((v - min) / step) * step)).toFixed(dec);
    const toPos = (v) => {
      v = Math.min(max, Math.max(min, v));
      return centred ? (v <= def ? lo(v) * 0.5 : 0.5 + hi(v) * 0.5) : all(v);
    };
    const fromPos = (p) => {
      if (!centred) return snap(allInv(p));
      if (Math.abs(p - 0.5) < 0.012) return def; // a small detent at the default
      return snap(p < 0.5 ? loInv(p * 2) : hiInv((p - 0.5) * 2));
    };
    return { toPos, fromPos };
  }
  const isDefault = (v, spec) => Math.abs(v - spec.def) < spec.step / 2;
  const sliderText = (v, spec) => (spec.unit ? spec.unit(v) : spec.def ? `${(v / spec.def).toFixed(2)}×` : fmt(v, spec.step));
  function defaultSlider(v, spec, commit) {
    const m = sliderMap(spec);
    const out = el('span', { className: 'val' });
    const inp = el('input', { type: 'range', min: 0, max: SLIDER_N, step: 1 });
    const show = (val) => {
      out.textContent = sliderText(val, spec);
      out.classList.toggle('changed', !isDefault(val, spec));
      inp.title = out.title = `${isDefault(val, spec) ? 'Default' : 'Changed'} · stored value ${val} (default ${spec.def}) · double-click to reset`;
    };
    let cur = v;
    const set = (val) => { cur = val; inp.value = Math.round(m.toPos(val) * SLIDER_N); show(val); };
    set(v);
    inp.addEventListener('input', () => show(m.fromPos(inp.value / SLIDER_N)));
    inp.addEventListener('change', () => {
      const val = m.fromPos(inp.value / SLIDER_N), was = cur;
      set(val);
      if (val !== was) commit(val);
    });
    const reset = () => { const was = cur; set(spec.def); if (was !== spec.def) commit(spec.def); };
    inp.addEventListener('dblclick', reset);
    out.addEventListener('dblclick', reset);
    inp._reset = reset;
    return [inp, out];
  }

  // brush radii in hexes: a map with hidden hexes has small ones, so its brushes reach further
  const brushRadii = () => (MM.Kinds.hiddenGrid(doc) ? [0, 2, 4, 7, 11] : [0, 1, 2, 3]);
  const brushRadius = () => brushRadii()[Math.min(S.brush, brushRadii().length - 1)];
  /* River widths are stored in hexes. On an area map they are shown and set on the reference hex the other marks are
     sized by (js/kinds.js), so Brook, Stream and River are as wide on paper as on a battle map's 25 mm hex. */
  const riverUnit = () => (areaMap() ? MM.Kinds.markScale(doc) / doc.hexSize : 1);

  /* ---------- river controls (River tool options and a selected river) ---------- */
  function riverControls(box, o, onChange, f = 1) {
    // f: the river's stored width per width shown
    if (f !== 1) { const src = o; o = { get size() { return (src.size ?? 0) / f; }, set size(v) { src.size = v * f; }, get taperStart() { return src.taperStart; }, set taperStart(v) { src.taperStart = v; }, get taperEnd() { return src.taperEnd; }, set taperEnd(v) { src.taperEnd = v; } }; }
    const rebuild = () => (onChange ? buildSelection() : buildToolOptions());
    const commit = () => { onChange && onChange(); rebuild(); };
    const chips = el('div', { className: 'chips' });
    for (const [v, name] of MM.RIVER_SIZES)
      chips.append(el('button', { textContent: name, className: Math.abs((o.size ?? 0) - v) < 0.005 ? 'active' : '' }, { click: () => { if (onChange) snapshot(); o.size = v; commit(); } }));
    box.append(row('Size', chips));
    // logarithmic track, 0.01–1 hex with 0.1 in the middle, so the thin end gets as much travel as the wide end
    const widthText = (v) => `${v < 0.1 ? v.toFixed(3) : v.toFixed(2)} hex`;
    box.append(row('Width (hexes)', control(o, 'size', { type: 'range', min: 0.01, max: 1, step: 0.005, def: 0.1, log: true, unit: widthText }, () => onChange && onChange())));
    box.append(row('Narrows at start', control(o, 'taperStart', { type: 'check' }, () => onChange && onChange())));
    box.append(row('Narrows at end', control(o, 'taperEnd', { type: 'check' }, () => onChange && onChange())));
    box.lastChild.title = 'A dead-end backwater, or a river flowing out of view';
  }

  /* ---------- field controls (Field tool options and a selected field) ---------- */
  const FIELD_TINTS = [['yellow', 'Yellow-green'], ['light', 'Light green'], ['green', 'Green'], ['deep', 'Deep green'], ['none', 'Paper']];
  const FIELD_TEXTURES = [['none', 'None'], ['lines', 'Lines'], ['pale', 'Pale lines'], ['cross', 'Cross-hatch'], ['orchard', 'Orchard']];
  function fieldControls(box, o, onChange) {
    const rebuild = () => (onChange ? buildSelection() : buildToolOptions());
    const chipRow = (label, key, opts, swatch) => {
      const chips = el('div', { className: 'chips' });
      for (const [v, name] of opts) {
        const sw = swatch ? `<span class="sw" style="background:${swatch(v)}"></span>` : '';
        chips.append(el('button', { innerHTML: sw + name, className: o[key] === v ? 'active' : '' }, {
          click: () => { if (onChange) snapshot(); o[key] = v; if (onChange) { onChange(); dropSnapshotIfUnchanged(); } rebuild(); },
        }));
      }
      box.append(row(label, []), chips);
    };
    chipRow('Tint', 'tint', FIELD_TINTS, (v) => { const i = MM.PARCEL_TINTS.indexOf(v); return i >= 0 ? doc.style.parcelTints[i] : 'transparent'; });
    if (o.tintStrength == null) o.tintStrength = 1;
    if (o.tint !== 'none') box.append(row('Tint strength', control(o, 'tintStrength', { type: 'range', min: 0, max: 2, step: 0.05 }, onChange)));
    chipRow('Texture', 'texture', FIELD_TEXTURES);
    // an orchard reuses the same three settings: row angle, tree size, strength
    const orchard = o.texture === 'orchard';
    box.append(row(orchard ? 'Row angle' : 'Angle', control(o, 'angle', { type: 'range', min: -90, max: 90, step: 5 }, onChange)));
    box.append(row(orchard ? 'Tree size' : 'Thickness', control(o, 'thickness', { type: 'range', min: 0.3, max: 4, step: 0.1 }, onChange)));
    box.append(row(orchard ? 'Strength' : 'Line strength', control(o, 'strength', { type: 'range', min: 0, max: 1, step: 0.05 }, onChange)));
  }

  /* ---------- tool options ---------- */
  function buildToolOptions() {
    const box = $('#toolOptions');
    box.innerHTML = '';
    const title = TOOLS.find((t) => t[0] === S.tool)[1].replace(/ \(.\)/, '');
    box.append(el('h3', { textContent: title }));
    const brushRow = () => {
      const chips = el('div', { className: 'chips seg' });
      // on a map with hidden hexes the brush is as wide as it paints, in mm; on a battle map, how many hexes
      const hidden = MM.Kinds.hiddenGrid(doc), across = (r) => Math.round(((2 * r + 1) * doc.hexSize * Math.sqrt(3)) / MM.PXMM);
      if (S.brush >= brushRadii().length) S.brush = brushRadii().length - 1;
      brushRadii().forEach((r, i) => { const n = 3 * r * (r + 1) + 1; chips.append(el('button', { textContent: hidden ? across(r) : n, title: hidden ? `About ${across(r)} mm across  ( [ / ] )` : `${n} ${n === 1 ? 'hex' : 'hexes'}  ( [ / ] )`, className: S.brush === i ? 'active' : '' }, { click: () => { S.brush = i; buildToolOptions(); } })); });
      box.append(row(hidden ? 'Brush (mm)' : 'Brush (hexes)', chips));
      box.lastChild.title = 'Brush size: [ and ] change it';
    };
    if (S.tool === 'elev') {
      const chips = el('div', { className: 'chips' });
      doc.style.levels.forEach((c, i) => chips.append(el('button', { innerHTML: `<span class="sw" style="background:${c}"></span>${i}`, title: `Level ${i} (${i})`, className: S.level === i ? 'active' : '' }, { click: () => { S.level = i; buildToolOptions(); } })));
      box.append(chips);
      brushRow();
    } else if (S.tool === 'terrain') {
      const chips = el('div', { className: 'chips' });
      const sw = { clear: '#c4b977', forest: doc.style.forestColors[0], field: doc.style.fieldColor, water: doc.style.waterColor, marsh: doc.style.marshColor };
      ['clear', 'forest', 'field', 'water', 'marsh'].forEach((t, i) => chips.append(el('button', { innerHTML: `<span class="sw" style="background:${sw[t]}"></span>${t[0].toUpperCase() + t.slice(1)}`, title: `${t[0].toUpperCase() + t.slice(1)} (${i + 1})`, className: S.terrain === t ? 'active' : '' }, { click: () => { S.terrain = t; buildToolOptions(); } })));
      box.append(chips);
      brushRow();
    } else if (S.tool === 'road') {
      const chips = el('div', { className: 'chips' });
      for (const [id, name] of MM.ROAD_CLASSES) chips.append(el('button', { textContent: name, className: (S.roadCls || 'road') === id ? 'active' : '' }, { click: () => { S.roadCls = id; buildToolOptions(); } }));
      box.append(row('Class', chips));
      box.append(row('Snap to hex centres', el('input', { type: 'checkbox', checked: S.snapRoad }, { change: (e) => (S.snapRoad = e.target.checked) })));
    } else if (S.tool === 'fort') {
      box.append(row('Shape', control(S.fortNew, 'shape', { type: 'select', options: [['bastion', 'Bastioned'], ['star', 'Star redoubt']] })));
      box.append(row('Sides', control(S.fortNew, 'sides', { type: 'range', min: 3, max: 8, step: 1 })));
      box.append(row('Ravelins', el('input', { type: 'checkbox', checked: S.fortNew.ravelins }, { change: (e) => (S.fortNew.ravelins = e.target.checked) })));
    } else if (S.tool === 'works') {
      box.append(row('Follow hex edges', el('input', { type: 'checkbox', checked: S.snapWorks }, { change: (e) => (S.snapWorks = e.target.checked) })));
      box.append(row('Smooth curves', el('input', { type: 'checkbox', checked: S.worksSmooth }, { change: (e) => (S.worksSmooth = e.target.checked) })));
    } else if (S.tool === 'field') {
      fieldControls(box, S.fieldNew, null);
    } else if (S.tool === 'river') {
      box.append(row('Snap to hex corners', el('input', { type: 'checkbox', checked: S.snapRiver }, { change: (e) => (S.snapRiver = e.target.checked) })));
      riverControls(box, S.riverNew, null);
    } else if (S.tool === 'bigriver') {
      const chips = el('div', { className: 'chips' });
      for (const [v, name] of [['path', 'Path'], ['outline', 'Outline'], ['island', 'Island']]) chips.append(el('button', { textContent: name, className: S.bigNew.mode === v ? 'active' : '' }, { click: () => { S.bigNew.mode = v; S.drawing = null; buildToolOptions(); drawView(); } }));
      box.append(row('Draw', chips));
      if (S.bigNew.mode === 'path') box.append(row('Width (hexes)', control(S.bigNew, 'width', { type: 'range', min: 0.8, max: 5, step: 0.1 }, drawView)));
      box.append(el('p', { className: 'help', textContent: { path: 'Click along the middle of the river and press Enter: it becomes water this wide, with corners on both banks to drag into shape. The path stays as the main current for the flow streaks.', outline: 'Click round both banks and close on the first corner.', island: 'Outline an island inside a big river; paint woods on it with the Terrain brush.' }[S.bigNew.mode] }));
    } else if (S.tool === 'town') {
      S.townColor = S.townColor || 'red';
      box.append(row('Roof colour', control(S, 'townColor', { type: 'select', options: [['red', 'Red'], ['dark', 'Dark']] })));
    } else if (S.tool === 'crossing') {
      S.crossingKind = S.crossingKind || 'bridge';
      box.append(row('Kind', control(S, 'crossingKind', { type: 'select', options: [['bridge', 'Bridge'], ['ford', 'Ford']] })));
    } else if (S.tool === 'house') {
      S.houseNew = S.houseNew || { shape: 'block', color: 'dark', size: 1, rot: 0 };
      houseControls(box, S.houseNew, () => {}, buildToolOptions);
    } else if (S.tool === 'marker') {
      S.markerText = S.markerText || 'A';
      box.append(row('Letter', control(S, 'markerText', { type: 'text' })));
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
    MM.Trace.getBlob(id)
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
    S.traceImg = { id, bmp };
    traceChanged(); buildTraceForm();
    if (!replace) setTool('trace'); else buildToolOptions();
  }
  function buildTraceForm() {
    const box = $('#traceForm');
    box.innerHTML = '';
    const t = doc.trace;
    if (!t) {
      const br = el('div', { className: 'btnrow' });
      br.append(el('button', { textContent: 'Load image…' }, { click: () => loadTraceDialog() }));
      box.append(br, el('p', { className: 'help', textContent: 'Or drop an image on the map. Never exported.' }));
      return;
    }
    const upd = () => traceChanged();
    box.append(el('p', { className: 'help', textContent: `${t.name} · ${t.w}×${t.h}px`, title: t.name }));
    if (S.traceImg && S.traceImg.missing) {
      box.append(el('p', { className: 'help warn', textContent: 'This image is not stored in this browser. Pick the same file again to show it; its placement is kept.' }));
      box.append(el('div', { className: 'btnrow' }, {}));
      box.lastChild.append(el('button', { textContent: 'Find image…', className: 'primary' }, { click: () => loadTraceDialog(true) }));
    }
    box.append(row('Show (O)', control(t, 'visible', { type: 'check' }, upd)));
    box.append(row('Opacity', control(t, 'opacity', { type: 'range', min: 0.05, max: 1, step: 0.01 }, upd)));
    box.append(row('Blend', control(t, 'blend', { type: 'select', options: [['normal', 'Normal'], ['multiply', 'Multiply (lines only)']] }, upd)));
    box.append(row('Greyscale', control(t, 'gray', { type: 'check' }, upd)));
    box.append(row('Contrast', control(t, 'contrast', { type: 'range', min: 0.5, max: 3, step: 0.05 }, upd)));
    box.append(row('Fade map', control(t, 'dim', { type: 'range', min: 0, max: 0.9, step: 0.01 }, upd)));
    box.append(row('Hex outline on top', control(t, 'grid', { type: 'check' }, upd)));
    box.append(row('Lock in place', control(t, 'locked', { type: 'check' }, () => { upd(); buildToolOptions(); })));
    // placement, shown in mm on the sheet
    const mm = (v) => +(v / MM.PXMM).toFixed(1);
    const num = (val, step, set) => el('input', { type: 'number', step, value: val, disabled: t.locked }, {
      change: (e) => { const v = +e.target.value; if (!isFinite(v)) return; snapshot(); set(v); dropSnapshotIfUnchanged(); upd(); buildTraceForm(); },
    });
    box.append(row('Centre (mm)', [num(mm(t.x), 0.5, (v) => (t.x = v * MM.PXMM)), num(mm(t.y), 0.5, (v) => (t.y = v * MM.PXMM))]));
    box.append(row('Width (mm)', num(mm(t.w * t.scale), 0.5, (v) => { if (v > 0) t.scale = (v * MM.PXMM) / t.w; })));
    box.append(row('Rotation (°)', num(+(t.rot || 0).toFixed(2), 0.1, (v) => (t.rot = ((v + 540) % 360) - 180))));
    const br = el('div', { className: 'btnrow' });
    br.append(
      el('button', { textContent: 'Align by two points', disabled: !(S.traceImg && S.traceImg.bmp) }, { click: startAlign }),
      el('button', { textContent: 'Fit to map', disabled: t.locked }, { click: () => { snapshot(); Object.assign(t, MM.Trace.fitPlacement(doc, t.w, t.h)); upd(); buildTraceForm(); } }),
      el('button', { textContent: 'Replace…' }, { click: () => loadTraceDialog(true) }),
      el('button', { textContent: 'Remove', className: 'danger' }, { click: () => { snapshot(); delete doc.trace; S.align = null; syncTraceImage(); upd(); buildTraceForm(); buildToolOptions(); } }),
    );
    box.append(br);
  }

  /* ---------- lone building controls (Building tool options and a selected building) ---------- */
  function houseControls(box, o, upd, rebuild) {
    if (o.size == null) o.size = 1;
    if (o.rot == null) o.rot = 0;
    box.append(row('Shape', control(o, 'shape', { type: 'select', options: [['block', 'Block'], ['pair', 'Pair'], ['L', 'L-shape'], ['U', 'U courtyard']] }, upd)));
    const custom = !!(o.color && o.color[0] === '#');
    const cs = el('select', {}, { change: (e) => {
      snapshot();
      const v = e.target.value;
      o.color = v === 'custom' ? (custom ? o.color : doc.style.townDark) : v;
      dropSnapshotIfUnchanged(); upd(); rebuild();
    } });
    for (const [v, lab] of [['dark', 'Dark'], ['red', 'Red'], ['custom', 'Custom']])
      cs.append(el('option', { value: v, textContent: lab, selected: v === (custom ? 'custom' : o.color || 'red') }));
    box.append(row('Colour', cs, custom ? control(o, 'color', { type: 'color' }, upd) : null));
    box.append(row('Size', control(o, 'size', { type: 'range', min: 0.5, max: 2, step: 0.05 }, upd)));
    box.append(row('Rotation', control(o, 'rot', { type: 'range', min: -180, max: 180, step: 1 }, upd)));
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
    const m = Ar.measure(A, o.id), small = m.clear < p.min - 0.5, wide = m.across > p.max + 0.5;
    S.areaClear = { id: o.id, x: m.x, y: m.y, r: (m.clear / 2) * MM.PXMM, small };
    box.append(el('h3', { textContent: `Area ${o.n}` }));
    box.append(row('Clear space', el('span', { textContent: `${m.clear.toFixed(0)} mm` + (small ? ` · under ${p.min} mm` : ''), style: small ? 'color:#c0392b' : '' })));
    box.lastChild.title = 'The largest circle that fits inside the area: the room for counters';
    box.append(row('Across', el('span', { textContent: `${m.across.toFixed(0)} mm` + (wide ? ` · over ${p.max} mm` : ''), style: wide ? 'color:#b9770e' : '' })));
    const nb = Ar.neighbours(A, o.id).filter((a) => !a.water).sort((a, b) => a.n - b.n);
    if (nb.length) {
      const chips = el('div', { className: 'chips' });
      for (const a of nb) chips.append(el('button', { textContent: String(a.n), title: `Merge area ${a.n} into area ${o.n}` }, {
        mouseenter: () => { S.hoverArea = a; drawView(); },
        mouseleave: () => { S.hoverArea = null; drawView(); },
        click: () => { snapshot(); Ar.merge(doc, o.id, a.id); S.hoverArea = null; S.sel = { type: 'area', obj: o }; buildSelection(); buildMapForm(); changed(); },
      }));
      box.append(row('Merge with', chips));
      box.lastChild.title = 'The neighbour becomes part of this area, which keeps its number';
    }
  }

  /* ---------- panels for a campaign map's towns, roads and settlements ---------- */
  const fmtPop = (n) => (n ? `${n.toLocaleString()} people` : 'size not known');
  function pointPanel(box, n) {
    const ed = doc.network.edits, sel = { type: 'point', id: n.id };
    box.append(el('h3', { textContent: n.key ? 'Key town' : 'Town' }));
    const name = el('input', { type: 'text', value: n.name }, { change: (e) => {
      const v = e.target.value.trim();
      if (!v || v === n.name) { e.target.value = n.name; return; }
      snapshot(); C.rename(doc, n.id, v); dropSnapshotIfUnchanged(); changed(); buildSelection();
    } });
    box.append(row('Name', name));
    box.append(row('Key town', el('input', { type: 'checkbox', checked: !!n.key }, { change: (e) => { snapshot(); C.setKey(doc, n.id, e.target.checked); campaignRegen(sel); } })));
    box.lastChild.title = 'A key town is always a point and gets chaussées to its neighbouring key towns';
    box.append(row('Always a point', el('input', { type: 'checkbox', checked: ed.pinned.includes(n.id) }, { change: (e) => { snapshot(); C.pin(doc, n.id, e.target.checked); campaignRegen(sel); } })));
    box.lastChild.title = 'Kept as a point whatever the spacing and the towns round it';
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
    box.append(el('h3', { textContent: r.cls === 'main' ? 'Chaussée' : 'Road' }));
    if (!e) return;
    const A = C.nodeById(doc, e.a), B = C.nodeById(doc, e.b);
    const bd = C.band(doc, doc.network.params), out = C.bandOf(doc, e);
    box.append(el('p', { className: 'help', textContent: `${A ? A.name : '?'} – ${B ? B.name : '?'}: ${C.roadDist(doc, e).toFixed(1)} km town to town, ${e.km.toFixed(1)} km along the road.`
      + (out ? ` ${out === 'long' ? 'Longer' : 'Shorter'} than the band (${+bd.loKm.toFixed(1)}–${+bd.hiKm.toFixed(1)} km): ${out === 'long' ? 'no town to put between' : 'a town kept close by hand'}.` : '') }));
    const cls = el('select', {}, { change: (ev) => { snapshot(); C.setMajor(doc, r.id, ev.target.value === 'main'); dropSnapshotIfUnchanged(); changed(); buildSelection(); MM.GeoPanel.build(); } });
    for (const [v, t] of [['main', 'Chaussée'], ['road', 'Road']]) cls.append(el('option', { value: v, textContent: t, selected: r.cls === v }));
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
    box.innerHTML = '';
    const s = S.sel;
    box.hidden = !s;
    updateEditEmpty();
    if (!s) { buildSelection.last = null; return; }
    if (s.obj !== buildSelection.last) { buildSelection.last = s.obj; setTab('edit'); }
    const o = s.obj, upd = () => changed();
    let focusEl = null;
    if (s.type === 'gnode' || s.type === 'gedge' || s.type === 'gplace') { graphPanel(box, s); return; }
    if (s.type === 'key' || s.type === 'area' || s.type === 'acorner') { areaPanel(box, s, focusName); return; }
    if (campaign() && (s.type === 'point' || s.type === 'pointLabel' || s.type === 'place' || (s.type === 'road' && o.net))) {
      if (s.type === 'road') netRoadPanel(box, o);
      else if (s.type === 'place') placePanel(box, o);
      else focusEl = pointPanel(box, o);
      if (focusName && focusEl) setTimeout(() => { focusEl.focus(); focusEl.select && focusEl.select(); }, 0);
      return;
    }
    if (s.type === 'town' || s.type === 'townLabel') {
      box.append(el('h3', { textContent: 'Village' }));
      const name = control(o, 'name', { type: 'text' }, upd);
      focusEl = name;
      box.append(row('Name', name));
      if (!o.layout) o.layout = 'roads';
      const fill = o.layout === 'fill';
      box.append(row('Layout', control(o, 'layout', { type: 'select', options: [['roads', 'Along roads'], ['fill', 'Fill area']] }, () => {
        if (o.layout === 'roads' && o.count > 24) o.count = 24;
        upd(); buildSelection();
      })));
      box.append(row('Buildings', control(o, 'count', { type: 'range', min: 1, max: fill ? 150 : 24, step: 1 }, upd)));
      box.append(row('Spread', control(o, 'spread', { type: 'range', min: 0.3, max: 3, step: 0.05 }, upd)));
      if (o.bsize == null) o.bsize = 1;
      box.append(row('Building size', control(o, 'bsize', { type: 'range', min: 0.5, max: 2, step: 0.05 }, upd)));
      box.append(row('Roof colour', control(o, 'color', { type: 'select', options: [['red', 'Red'], ['dark', 'Dark']] }, upd)));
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
      box.append(row('Label rotation', control(o, 'labelRot', { type: 'range', min: -180, max: 180, step: 1 }, upd)));
      box.append(el('div', { className: 'btnrow' }, {}));
      box.lastChild.append(
        el('button', { textContent: 'Reshuffle buildings' }, { click: () => { snapshot(); o.seed = Math.floor(Math.random() * 1e9); upd(); } }),
        el('button', { textContent: 'Delete', className: 'danger' }, { click: deleteSelection }),
      );
      box.append(el('p', { className: 'help', textContent: (fill ? 'Fill area: Spread sets how much ground the town covers, and its buildings spread evenly over it, keeping clear of roads. ' : '') + 'Drag the name to move the label.' }));
    } else if (s.type === 'crossing') {
      box.append(el('h3', { textContent: 'Crossing' }));
      if (!o.kind) o.kind = 'bridge';
      box.append(row('Kind', control(o, 'kind', { type: 'select', options: [['bridge', 'Bridge'], ['ford', 'Ford']] }, upd)));
      box.append(el('p', { className: 'help', innerHTML: 'Sits square across the nearest river; on a road bridge it replaces it. Bridge look: Art style → Roads &amp; villages.' }));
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
      box.append(row('Rotation', control(o, 'rot', { type: 'range', min: -180, max: 180, step: 1 }, upd)));
      if (o.spacing == null) o.spacing = doc.style.labelSpacing;
      box.append(row('Letter spacing', control(o, 'spacing', { type: 'range', min: -0.5, max: 3, step: 0.05 }, upd)));
      if (!o.color) o.color = doc.style.labelColor;
      box.append(row('Colour', control(o, 'color', { type: 'color' }, upd)));
      box.append(row('Italic', control(o, 'italic', { type: 'check' }, upd)));
      box.append(row('Align', control(o, 'align', { type: 'select', options: ['center', 'left', 'right'] }, upd)));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(el('button', { textContent: 'Delete', className: 'danger' }, { click: deleteSelection }));
    } else if (s.type === 'marker') {
      box.append(el('h3', { textContent: 'Hex marker' }));
      const t = control(o, 'text', { type: 'text' }, upd);
      focusEl = t;
      box.append(row('Letter', t));
      if (o.scale == null) o.scale = 1;
      box.append(row('Scale', control(o, 'scale', { type: 'range', min: 0.5, max: 2.5, step: 0.05 }, upd)));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(el('button', { textContent: 'Delete', className: 'danger' }, { click: deleteSelection }));
    } else if (s.type === 'road') {
      box.append(el('h3', { textContent: 'Road' }));
      if (o.w == null) o.w = 1;
      if (!o.cls) o.cls = 'road';
      box.append(row('Class', control(o, 'cls', { type: 'select', options: MM.ROAD_CLASSES.map((c) => [c[0], c[1]]) }, () => { o.w = MM.ROAD_CLASSES.find((c) => c[0] === o.cls)[2]; S.roadCls = o.cls; upd(); buildSelection(); })));
      box.append(row('Width', control(o, 'w', { type: 'range', min: 0.3, max: 2.5, step: 0.05 }, upd)));
      // same setting as the road tool: dragged points snap to hex centres (Alt still places freely)
      box.append(row('Snap to hex centres', el('input', { type: 'checkbox', checked: S.snapRoad }, { change: (e) => (S.snapRoad = e.target.checked) })));
      box.append(el('p', { className: 'help', innerHTML: `${o.pts.length} points · double-click adds one · <kbd>Del</kbd> removes one` }));
      box.append(el('div', { className: 'btnrow' }));
      box.lastChild.append(el('button', { textContent: 'Delete road', className: 'danger' }, { click: () => { S.sel = { type: 'road', obj: o }; deleteSelection(); } }));
    } else if (s.type === 'fort') {
      box.append(el('h3', { textContent: 'Fort' }));
      const updShape = () => { upd(); buildSelection(); };
      box.append(row('Shape', control(o, 'shape', { type: 'select', options: [['bastion', 'Bastioned'], ['star', 'Star redoubt']] }, updShape)));
      box.append(row('Sides', control(o, 'sides', { type: 'range', min: 3, max: 8, step: 1 }, upd)));
      box.append(row('Size', control(o, 'size', { type: 'range', min: 0.4, max: 3, step: 0.05 }, upd)));
      box.append(row('Rotation', control(o, 'rot', { type: 'range', min: -180, max: 180, step: 1 }, upd)));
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
      riverControls(box, o, () => { upd(); Object.assign(S.riverNew, { size: o.size / riverUnit(), taperStart: o.taperStart, taperEnd: o.taperEnd }); }, riverUnit());
      // same setting as the river tool: dragged points snap to hex corners (Alt still places freely)
      box.append(row('Snap to hex corners', el('input', { type: 'checkbox', checked: S.snapRiver }, { change: (e) => (S.snapRiver = e.target.checked) })));
      box.append(el('p', { className: 'help', innerHTML: `${o.pts.length} points · double-click adds one` }));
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
  function buildMapForm() {
    const box = $('#mapForm');
    box.innerHTML = '';
    const upd = () => { changed(); drawView(); };
    const p = Object.assign({}, doc.paper);
    box.append(...paperControls(p, () => {
      snapshot();
      MM.applyPaper(doc, p);
      dropSnapshotIfUnchanged();
      upd(); fitView(); buildMapForm(); updateExportOptions();
    }));
    const ext = el('div', { className: 'btnrow' });
    ext.append(el('button', { type: 'button', textContent: 'Extend map…', title: 'A bigger (or smaller) sheet, with your map kept on the side you pick' }, { click: extendMapDialog }));
    box.append(ext, el('p', { className: 'help', textContent: 'Changing the paper above keeps the map in the top-left corner. To grow it on another side, or all round, use Extend map.' }));
    if (campaign()) {
      box.append(el('p', { className: 'help', textContent: 'A campaign map has no visible hex grid. Its ground, width and terrain detail are on the World tab, under Location.' }));
      box.append(row('Texture seed', control(doc, 'seed', { type: 'number', step: 1 }, upd)));
      MM.GeoPanel.build();
      return;
    }
    if (areaMap()) {
      box.append(el('p', { className: 'help', textContent: 'An area map has no visible hex grid: the hexes are only the detail the ground is painted in.' }));
      box.append(row('Terrain detail (mm)', el('input', { type: 'number', step: 0.5, min: 1.5, max: 20, value: MM.Areas.terrainMM(doc) }, {
        change: (e) => { const v = +e.target.value; if (!(v >= 1.5)) return; snapshot(); MM.Areas.setTerrain(doc, v); dropSnapshotIfUnchanged(); upd(); },
      })));
      box.lastChild.title = 'The size of the hidden hexes woods, water, marsh and hills are painted in: smaller is finer and slower. Painted ground keeps its hexes, so it grows or shrinks with them: set this before painting.';
      box.append(row('Texture seed', control(doc, 'seed', { type: 'number', step: 1 }, upd)));
      areasCard(box);
      MM.GeoPanel.build();
      return;
    }
    const hexMM = el('input', { type: 'number', step: 0.5, min: 3, value: hexFlatsMM(doc.hexSize) }, {
      change: (e) => { const v = +e.target.value; if (!(v > 0)) return; snapshot(); doc.hexSize = hexRadiusPx(v); dropSnapshotIfUnchanged(); upd(); MM.GeoPanel.build(); },
    });
    box.append(row('Hex size (mm across flats)', hexMM));
    box.append(row('Orientation', control(doc, 'orient', { type: 'select', options: [['pointy', 'Pointy top'], ['flat', 'Flat top']] }, upd)));
    box.append(row('Top-left hex touches borders', control(doc, 'gridAnchor', { type: 'check' }, upd)));
    box.lastChild.title = 'Starts the grid with a whole hex in the top-left corner, touching both the left and the top border. Turning it on or off moves painted terrain relative to roads, rivers and labels.';
    box.append(row('Grid offset X', control(doc, 'gridOffset.x', { type: 'number', step: 1 }, upd)));
    box.append(row('Grid offset Y', control(doc, 'gridOffset.y', { type: 'number', step: 1 }, upd)));
    box.append(row('Texture seed', control(doc, 'seed', { type: 'number', step: 1 }, upd)));
    box.lastChild.title = 'Drives the watercolour washes, grain and speckles. Change it for a different "sheet of paper".';
    MM.GeoPanel.build();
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
    box.append(el('h3', { textContent: 'Areas' }));
    const num = (key, label, min, max, tip) => {
      box.append(row(label, el('input', { type: 'number', step: 1, min, max, value: p[key] }, {
        change: (e) => { const v = +e.target.value; if (!(v >= min && v <= max)) { e.target.value = p[key]; return; } snapshot(); p[key] = v; saveSoon(); buildMapForm(); },
      })));
      box.lastChild.title = tip;
    };
    num('min', 'Smallest (mm)', 10, 200, 'The clear space every area must hold: the largest circle that fits inside it, clear of its borders. A 16 mm counter needs about 23 mm; a 2×2 block of them about 45 mm.');
    num('max', 'Largest (mm)', 20, 400, 'The most an area may measure across. Where woods, hills or rivers squeeze the ground an area can come out wider: those are listed below.');
    box.append(row('Follow features', control(p, 'follow', { type: 'range', min: 0, max: 1.5, step: 0.05 }, () => { saveSoon(); })));
    box.lastChild.title = 'How strongly borders keep to the edges of woods, fields, marsh and hills. Rivers and lakes are always borders.';
    const d = Ar.spacingMM(p), est = Math.round((doc.width / MM.PXMM) * (doc.height / MM.PXMM) / (0.87 * d * d));
    box.append(el('p', { className: 'help', textContent: `About ${est} areas on this sheet. ${A.keys.length ? A.keys.length + ' key place' + (A.keys.length > 1 ? 's' : '') + ' get areas of their own.' : 'Mark places that must have an area of their own with the Key place tool (K).'}` + (p.max < p.min * 1.6 ? ' Largest is close to Smallest, so many areas will come out wider than Largest.' : '') }));
    const br = el('div', { className: 'btnrow' });
    br.append(el('button', { type: 'button', className: 'primary', textContent: A.list.length ? 'Make areas again' : 'Make areas' }, { click: makeAreas }));
    box.append(br);
    if (!A.list.length) return;
    if (Ar.stale(doc)) box.append(el('p', { className: 'help', textContent: 'The sheet has changed size since the areas were made: make them again to cover it.' }));
    if (A.edited) box.append(el('p', { className: 'help', textContent: 'Changed by hand. Making them again replaces those changes.' }));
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
  async function makeAreas() {
    if (doc.areas.edited && !confirm('The areas were changed by hand. Making them again replaces those changes. Go on?')) return;
    $('#busy').hidden = false; $('#busy').textContent = 'Making the areas…';
    await new Promise((r) => setTimeout(r, 30));
    snapshot();
    let info;
    try { info = MM.Areas.generate(doc); } catch (e) {
      const prev = S.undo.pop();
      if (prev) setDoc(JSON.parse(prev), true);
      $('#busy').hidden = true; $('#busy').textContent = 'Rendering…';
      alert('Could not make the areas: ' + e.message);
      return;
    }
    $('#busy').textContent = 'Rendering…';
    S.sel = null; buildSelection(); buildMapForm();
    changed();
    flash(`${info.areas} areas made (${(info.ms / 1000).toFixed(1)} s).`);
  }

  /* ---------- paper ---------- */
  const SQ3 = Math.sqrt(3);
  const hexFlatsMM = (r) => +((r * SQ3) / MM.PXMM).toFixed(1);
  const hexRadiusPx = (mm) => (mm / SQ3) * MM.PXMM;
  const PAPER_OPTS = [...Object.keys(MM.PAPERS).reverse().map((k) => [k, `${k} · ${MM.PAPERS[k][0]}×${MM.PAPERS[k][1]} mm`]), ['custom', 'Custom…']];

  // controls editing paper object p in place; onChange() after every edit (p is already normalised)
  function paperControls(p, onChange) {
    const commit = () => { Object.assign(p, MM.applyPaper({}, p).paper); onChange(); };
    const sel = el('select', {}, { change: (e) => {
      if (e.target.value === 'custom') { p.size = 'custom'; } else { p.size = e.target.value; }
      commit();
    } });
    for (const [v, lab] of PAPER_OPTS) sel.append(el('option', { value: v, textContent: lab, selected: v === p.size }));
    const orient = el('div', { className: 'chips seg' });
    [['Portrait', false], ['Landscape', true]].forEach(([lab, land]) => orient.append(el('button', { type: 'button', textContent: lab, className: !!p.landscape === land ? 'active' : '' }, {
      click: () => {
        if (!!p.landscape === land) return;
        if (p.size === 'custom') [p.w, p.h] = [p.h, p.w];
        p.landscape = land; commit();
      },
    })));
    const custom = p.size === 'custom';
    const num = (key, step, min) => el('input', { type: 'number', step, min, value: p[key], disabled: key !== 'margin' && !custom }, {
      change: (e) => { const v = +e.target.value; if (!(v >= min)) { e.target.value = p[key]; return; } p[key] = v; commit(); },
    });
    const mapW = p.w - 2 * p.margin, mapH = p.h - 2 * p.margin;
    return [
      row('Paper', sel),
      row('Orientation', orient),
      row('Sheet (mm)', [num('w', 1, 20), el('span', { textContent: '×' }), num('h', 1, 20)]),
      row('Margin (mm)', [num('margin', 1, 0), el('input', { type: 'color', value: p.marginColor || '#ffffff', title: 'Margin colour' }, {
        input: (e) => { p.marginColor = e.target.value; },
        change: () => commit(),
      })]),
      el('p', { className: 'help', textContent: `Map area ${+mapW.toFixed(1)} × ${+mapH.toFixed(1)} mm (${Math.round(mapW * MM.PXMM)} × ${Math.round(mapH * MM.PXMM)} px at 1×).` }),
    ];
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
      form.innerHTML = '';
      form.append(...paperControls(p, draw));
      const grid = el('div', { className: 'anchor' });
      [0, 0.5, 1].forEach((y, j) => [0, 0.5, 1].forEach((x, i) => grid.append(el('button', {
        type: 'button', className: x === a.x && y === a.y ? 'active' : '',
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
      saveSoon();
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
    const dlg = $('#newDialog'), form = $('#newForm');
    const p = Object.assign({}, doc.paper || MM.defaultPaper());
    const opts = { kind: MM.Kinds.of(doc), tmm: areaMap() ? MM.Areas.terrainMM(doc) : 4, hexMM: campaign() ? 42 : hexFlatsMM(doc.hexSize), orient: doc.orient || 'pointy', random: false,
      km: campaign() && doc.geo ? Math.round(MM.Geo.groundSize(doc)[0] / 1000) : 100, terrain: campaign() && doc.geo ? Math.round(MM.Campaign.terrainM(doc)) : 1000 };
    const draw = () => {
      form.innerHTML = '';
      const kinds = el('div', { className: 'chips' });
      for (const [k, label, tip] of [['hex', 'Hex battle map', 'A battle map on a hex grid'], ['campaign', 'Campaign map', 'Towns joined by roads (point to point), made from real ground: you pick the area, the app makes the map'], ['area', 'Area map', 'A battle map divided into areas sized for counters, made from the ground you paint: borders follow woods, hills and rivers']])
        kinds.append(el('button', { type: 'button', textContent: label, title: tip, className: opts.kind === k ? 'active' : '' }, { click: () => { opts.kind = k; draw(); } }));
      form.append(row('Kind', kinds));
      form.append(...paperControls(p, draw));
      $('#newCreate').textContent = opts.kind === 'campaign' ? 'Pick the area…' : 'Create map';
      if (opts.kind === 'campaign') {
        form.append(row('Ground across (km)', el('input', { type: 'number', step: 5, min: 5, max: 2000, value: opts.km }, { change: (e) => { if (+e.target.value > 0) opts.km = +e.target.value; } })));
        form.lastChild.title = 'How much ground the sheet covers from left to right, to start with: zooming the world map changes it';
        form.append(row('Terrain detail (m)', el('input', { type: 'number', step: 100, min: 100, max: 5000, value: opts.terrain }, { change: (e) => { if (+e.target.value >= 50) opts.terrain = +e.target.value; } })));
        form.lastChild.title = 'The size of the hidden hexes woods, water, marsh and hills are read into: smaller is finer and slower';
        form.append(el('p', { className: 'help', textContent: 'Next you pick the area on a world map. The app then reads the land cover, heights, rivers and settlements there, and makes the map: the towns, the roads between them, woods, hills and rivers. It needs the settlement data on this computer (node tools/geonames.js).' }));
        return;
      }
      if (opts.kind === 'area') {
        form.append(row('Terrain detail (mm)', el('input', { type: 'number', step: 0.5, min: 1.5, max: 20, value: opts.tmm }, { change: (e) => { if (+e.target.value >= 1.5) opts.tmm = +e.target.value; } })));
        form.lastChild.title = 'The size of the hidden hexes the ground is painted in: smaller is finer and slower';
        form.append(el('p', { className: 'help', textContent: 'Paint the ground with the Elevation and Terrain brushes, draw rivers, mark key places (K), then make the areas on the Map tab. A trace image under the map helps.' }));
        return;
      }
      form.append(row('Hex size (mm across flats)', el('input', { type: 'number', step: 0.5, min: 3, value: opts.hexMM }, {
        change: (e) => { if (+e.target.value > 0) opts.hexMM = +e.target.value; draw(); },
      })));
      const gridO = el('select', {}, { change: (e) => { opts.orient = e.target.value; draw(); } });
      [['pointy', 'Pointy top'], ['flat', 'Flat top']].forEach(([v, l]) => gridO.append(el('option', { value: v, textContent: l, selected: v === opts.orient })));
      form.append(row('Hex orientation', gridO));
      const d = MM.applyPaper({ hexSize: hexRadiusPx(opts.hexMM), orient: opts.orient }, p);
      const r = d.hexSize, cols = opts.orient === 'flat' ? d.width / (1.5 * r) : d.width / (SQ3 * r), rows = opts.orient === 'flat' ? d.height / (SQ3 * r) : d.height / (1.5 * r);
      form.append(el('p', { className: 'help', textContent: `About ${Math.floor(cols)} × ${Math.floor(rows)} hexes.` }));
      form.append(row('Random terrain', el('input', { type: 'checkbox', checked: opts.random }, { change: (e) => { opts.random = e.target.checked; } })));
    };
    draw();
    $('#newCancel').onclick = () => dlg.close();
    $('#newCreate').onclick = () => {
      if (opts.kind === 'campaign') { newCampaign(p, opts); dlg.close(); return; }
      snapshot();
      const d = MM.newDoc(p);
      // the new kind's own grid, roads and slope band instead of the old one's; colours and look stay
      d.style = MM.Kinds.startStyle(opts.kind, doc.style, MM.Kinds.of(doc));
      if (opts.kind === 'area') {
        MM.Areas.setup(d, { terrain: opts.tmm });
        if (doc.trace) d.trace = doc.trace;
        dlg.close();
        setDoc(d);
        updateExportOptions();
        setTab('map');
        return;
      }
      d.hexSize = hexRadiusPx(opts.hexMM);
      d.orient = opts.orient;
      if (opts.random) MM.generateMap(d, Math.floor(Math.random() * 1e6));
      if (doc.trace) d.trace = doc.trace;
      dlg.close();
      setDoc(d);
      updateExportOptions();
    };
    dlg.showModal();
  }

  /* A new campaign map: the sheet, then the area on the world map (its frame starts opts.km across, on the current
     map's centre if it has one), then the World tab's Network card makes the whole map. Cancelling the world map
     leaves the current map as it is. */
  function newCampaign(p, opts) {
    const C = MM.Campaign, d = MM.newDoc(p);
    d.style = MM.Kinds.startStyle('campaign', doc.style, MM.Kinds.of(doc));
    d.kind = 'campaign'; // the world map shows the width in km
    d.hexSize = (opts.terrain / SQ3) / ((opts.km * 1000) / d.width);
    const start = { mph: opts.terrain };
    if (doc.geo && MM.Geo.valid(doc.geo)) [start.lat, start.lon] = MM.Geo.centre(doc);
    MM.GeoPicker.open(d, (lat, lon, mph) => {
      snapshot();
      C.setup(d, { lat, lon, widthKm: (mph * d.width) / (d.hexSize * SQ3) / 1000, terrain: opts.terrain });
      setDoc(d);
      updateExportOptions();
      setTab('world');
      if (MM.NetworkPanel.graphOn()) MM.NetworkPanel.setGraph(false); // a new map is shown painted
      MM.GeoPanel.open('network');
      MM.NetworkPanel.makeAll();
    }, start);
  }

  /* ---------- style form ----------
     [group, items, tag]: tag is the look the group belongs to (a name in MM.LOOKS), 'campaign' for campaign maps
     only, or none for a group every look reads. A new look adds its groups here, tagged with its name. */
  const STYLE_UI = [
    ['Paper & watercolour', [
      ['wash.0', 'Wash colour A', 'color'], ['wash.1', 'Wash colour B', 'color'],
      ['washAmount', 'Wash strength', 'range', 0, 1, 0.01], ['washLum', 'Wash light/dark', 'range', 0, 1, 0.01],
      ['washScale', 'Wash size', 'range', 150, 2000, 10], ['bloom', 'Bloom edges', 'range', 0, 1.5, 0.01],
      ['grain', 'Paper grain', 'range', 0, 2.5, 0.01], ['speckle', 'Speckles', 'range', 0, 3, 0.01], ['vignette', 'Vignette', 'range', 0, 1, 0.01],
    ], 'watercolour'],
    ['Elevation', [
      ['levels.0', 'Level 0', 'color'], ['levels.1', 'Level 1', 'color'], ['levels.2', 'Level 2', 'color'],
      ['levels.3', 'Level 3', 'color'], ['levels.4', 'Level 4', 'color'], ['levels.5', 'Level 5', 'color'],
      ['hillShape', 'Shape (organic … angular)', 'range', 0, 1, 0.01], ['hillSimplify', 'Simplify (follow hexes … long runs)', 'range', 0, 1, 0.01],
      ['hillWobble', 'Wobble', 'range', 0, 0.8, 0.01], ['hillSlope', 'Slope width', 'range', 0.15, 0.6, 0.01],
      ['edgeRough', 'Edge roughness', 'range', 0, 4, 0.05],
      ['slopeColor', 'Stipple colour', 'color'],
      ['slopeDensity', 'Stipple density', 'range', 0, 1, 0.01], ['slopeFalloff', 'Stipple falloff', 'range', 0.3, 4, 0.05],
      ['slopeDotSize', 'Stipple dot size', 'range', 0.005, 0.04, 0.001], ['slopeDotSpacing', 'Stipple spacing', 'range', 0.02, 0.12, 0.001],
    ], 'watercolour'],
    ['Woods & fields', [
      ['forestColors.0', 'Wood colour A', 'color'], ['forestColors.1', 'Wood colour B', 'color'], ['forestTint', 'Under-tint', 'color'],
      ['forestTintAmt', 'Under-tint amount', 'range', 0, 1, 0.01], ['forestDensity', 'Dot density', 'range', 0, 1, 0.01],
      ['forestDotSize', 'Dot size', 'range', 0.01, 0.07, 0.001], ['forestDotSpacing', 'Dot spacing', 'range', 0.04, 0.25, 0.001],
      ['forestSmooth', 'Outline smoothing', 'range', 0, 1.4, 0.01], ['forestWarp', 'Outline wobble', 'range', 0, 0.8, 0.01],
      ['fieldColor', 'Field hatching', 'color'], ['fieldAlpha', 'Hatching strength', 'range', 0, 0.8, 0.01],
    ], 'watercolour'],
    ['Field parcels', [
      ['parcelTints.0', 'Yellow-green', 'color'], ['parcelTints.1', 'Light green', 'color'], ['parcelTints.2', 'Green', 'color'], ['parcelTints.3', 'Deep green', 'color'],
      ['parcelInk', 'Line ink', 'color'], ['parcelPale', 'Pale line ink', 'color'],
      ['parcelTint', 'Tint strength', 'range', 0, 2, 0.01], ['parcelTooth', 'Paper tooth', 'range', 0, 1.5, 0.01],
    ], 'watercolour'],
    ['Marsh', [
      ['marshColor', 'Water dashes', 'color'], ['marshAlpha', 'Dash strength', 'range', 0, 1, 0.01],
      ['marshSpacing', 'Dash row spacing', 'range', 0.03, 0.2, 0.001], ['marshTint', 'Under-tint', 'color'],
      ['marshTintAmt', 'Under-tint amount', 'range', 0, 1, 0.01], ['marshPools', 'Pools', 'range', 0, 1, 0.01],
      ['marshReed', 'Reed colour', 'color'], ['marshTufts', 'Reed tufts', 'range', 0, 1, 0.01],
      ['marshSmooth', 'Outline smoothing', 'range', 0, 1.4, 0.01], ['marshWarp', 'Outline wobble', 'range', 0, 0.8, 0.01],
    ], 'watercolour'],
    ['Water', [
      ['waterColor', 'Water colour', 'color'], ['waterEdge', 'Bank colour', 'color'],
      ['waterStreaks', 'Flow streaks', 'range', 0, 1, 0.01], ['waterStreak', 'Streak colour', 'color'],
      ['waterSmooth', 'Lake smoothing', 'range', 0, 1.6, 0.01], ['waterWarp', 'Bank wobble', 'range', 0, 0.8, 0.01],
    ], 'watercolour'],
    ['Fieldworks', [
      ['worksColor', 'Parapet & ditch', 'color'], ['worksEarth', 'Earth', 'color'], ['worksEarthAlpha', 'Earth strength', 'range', 0, 1, 0.01],
      ['worksTicks', 'Ditch ticks', 'range', 0, 1, 0.01], ['worksWidth', 'Size', 'range', 0.4, 2.5, 0.05],
      ['worksWobble', 'Hand wobble', 'range', 0, 2, 0.01], ['fortGround', 'Fort parade ground', 'color'],
    ]],
    ['Roads & villages', [
      ['roadColor', 'Road colour', 'color'], ['roadWidth', 'Road width', 'range', 0.02, 0.25, 0.005], ['roadAlpha', 'Road opacity', 'range', 0.2, 1, 0.01],
      ['roadClearance', 'Verge (clear of trees, fields, marsh)', 'range', 0, 0.25, 0.005],
      ['bridgeStyle', 'Bridge style', 'select', [['stone', 'Stone'], ['plank', 'Plank'], ['pontoon', 'Pontoon']]], ['bridgeColor', 'Stone bridge colour', 'color'], ['bridgeEdge', 'Stone bridge edge', 'color'],
      ['townRed', 'Red roofs', 'color'], ['townDark', 'Dark roofs', 'color'], ['wallColor', 'Walls', 'color'],
      ['townStone', 'Grey stone town', 'color'], ['townGlacis', 'Glacis round it', 'color'], ['townRampart', 'Stone rampart', 'color'],
      ['buildingScale', 'Building size', 'range', 0.4, 2.5, 0.05],
    ], 'watercolour'],
    ['Labels', [
      ['labelFont', 'Village font', 'select', MM.FONTS], ['labelWeight', 'Weight', 'select', [400, 500, 600, 700], true],
      ['labelColor', 'Colour', 'color'], ['labelSize', 'Default size', 'range', 0.08, 0.6, 0.01],
      ['labelSpacing', 'Letter spacing', 'range', -0.5, 3, 0.05], ['labelRot', 'Default rotation', 'range', -180, 180, 1],
      ['labelUpper', 'Village names in capitals', 'check'],
    ]],
    // campaign maps only (js/campaign.js): the points' dots and names, in mm
    ['Campaign points', [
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
    ['Hex grid & markers', [
      ['gridMode', 'Grid', 'select', [['ticks', 'Edge ticks'], ['lines', 'Full lines'], ['none', 'Hidden']]],
      ['gridColor', 'Grid colour', 'color'], ['gridAlpha', 'Grid opacity', 'range', 0, 1, 0.01],
      ['gridWidth', 'Line weight', 'range', 0.005, 0.06, 0.001], ['gridTick', 'Tick length', 'range', 0.1, 1, 0.01],
      ['gridHand', 'Hand-drawn', 'range', 0, 1, 0.01],
      ['markerFill', 'Marker fill', 'color'], ['markerText', 'Marker letter', 'color'],
    ]],
    // ink look (js/render-ink.js)
    ['Ink & paper', [
      ['inkPaper', 'Paper', 'color'], ['inkColor', 'Ink', 'color'],
      ['inkLineWeight', 'Line weight (mm)', 'range', 0.1, 0.6, 0.01], ['inkJitter', 'Hand wobble', 'range', 0, 1.6, 0.05],
      ['inkGrain', 'Paper grain', 'range', 0, 1.5, 0.01],
    ], 'ink'],
    ['Ridges', [
      ['inkHachColor', 'Hachure ink', 'color'], ['inkHachLength', 'Hachure length', 'range', 0.08, 0.6, 0.01],
      ['inkHachDensity', 'Hachure density', 'range', 0.4, 2, 0.05], ['inkHachWeight', 'Hachure weight (mm)', 'range', 0.05, 0.4, 0.01],
      ['inkFestoon', 'Festoons (the swing of the hand)', 'check'],
      ['levelSmooth', 'Outline smoothing', 'range', 0, 1.4, 0.01], ['levelWarp', 'Outline roughness', 'range', 0, 0.8, 0.01],
    ], 'ink'],
    ['Woods & fields ', [
      ['inkTreeColors.0', 'Tree green A', 'color'], ['inkTreeColors.1', 'Tree green B', 'color'], ['inkTreeColors.2', 'Tree green C', 'color'], ['inkTreeColors.3', 'Tree green D', 'color'],
      ['inkTreeOutline', 'Tree outline', 'color'], ['inkTreeSize', 'Tree size', 'range', 0.5, 2.5, 0.05], ['inkTreeSpacing', 'Tree spacing in woods', 'range', 0.6, 2.5, 0.05],
      ['inkLoneTrees', 'Lone trees', 'range', 0, 2, 0.05],
      ['forestSmooth', 'Wood outline smoothing', 'range', 0, 1.4, 0.01], ['forestWarp', 'Wood outline wobble', 'range', 0, 0.8, 0.01],
      ['inkOlive', 'Field & village ground', 'color'], ['inkOliveEdge', 'Field outline', 'color'],
      ['inkParcelTints.0', 'Parcel yellow-green', 'color'], ['inkParcelTints.1', 'Parcel light green', 'color'], ['inkParcelTints.2', 'Parcel green', 'color'], ['inkParcelTints.3', 'Parcel deep green', 'color'],
    ], 'ink'],
    ['Water & marsh', [
      ['inkWater', 'Water ink', 'color'], ['inkWaterFill', 'Water fill', 'color'],
      ['inkBrookMax', 'Single line up to (hex widths)', 'range', 0, 0.6, 0.01],
      ['waterSmooth', 'Lake smoothing', 'range', 0, 1.6, 0.01], ['waterWarp', 'Bank wobble', 'range', 0, 0.8, 0.01],
      ['inkMarsh', 'Marsh reeds', 'color'], ['marshSmooth', 'Marsh outline smoothing', 'range', 0, 1.4, 0.01],
    ], 'ink'],
    ['Roads & villages ', [
      ['roadWidth', 'Chaussée width', 'range', 0.02, 0.25, 0.005],
      ['inkBuilding', 'Dark buildings', 'color'], ['inkRoof', 'Red roofs', 'color'], ['buildingScale', 'Building size', 'range', 0.4, 2.5, 0.05],
    ], 'ink'],
    ['Lettering', [
      ['inkLabelFont', 'Hand lettering font', 'select', MM.FONTS], ['inkLetterJitter', 'Letter jitter', 'range', 0, 2, 0.05],
    ], 'ink'],
    // topographic look (js/render-topo.js)
    ['Sheet', [
      ['topoPaper', 'Paper', 'color'], ['topoGrain', 'Paper grain', 'range', 0, 1, 0.01],
      ['topoHexColor', 'Hex grid overprint', 'color'],
    ], 'topo'],
    ['Woods', [
      ['topoWood', 'Wood green', 'color'], ['topoWoodEdge', 'Wood edge', 'color'],
      ['topoWoodAngular', 'Strip-cut edges (0 = round)', 'range', 0, 1.5, 0.01], ['topoWoodSmooth', 'Outline smoothing', 'range', 0, 1.4, 0.01],
      ['topoWoodRough', 'Ragged outline', 'range', 0, 1.2, 0.01],
      ['topoRides', 'Forest rides (hexes apart, 0 = none)', 'range', 0, 4, 0.05], ['topoCopses', 'Copses on open ground', 'range', 0, 3, 0.05],
    ], 'topo'],
    ['Relief', [
      ['topoContour', 'Contour brown', 'color'], ['topoContours', 'Contours per level', 'range', 1, 7, 2],
      ['topoContourWeight', 'Contour weight (mm)', 'range', 0.05, 0.3, 0.01], ['topoReliefSmooth', 'Slope spread', 'range', 0.2, 2, 0.01],
      ['levelWarp', 'Contour wobble', 'range', 0, 0.8, 0.01],
      ['topoSpotHeights', 'Spot heights', 'check'], ['topoBaseHeight', 'Lowland height (m)', 'range', 0, 1000, 10], ['topoLevelHeight', 'Metres per level', 'range', 5, 100, 5],
    ], 'topo'],
    ['Water & marsh  ', [
      ['topoWater', 'Water line', 'color'], ['topoWaterFill', 'Water fill', 'color'], ['topoMarsh', 'Marsh sign', 'color'],
      ['topoBrookMax', 'Single line up to (hex widths)', 'range', 0, 0.5, 0.01],
      ['waterSmooth', 'Lake smoothing', 'range', 0, 1.6, 0.01], ['marshSmooth', 'Marsh outline smoothing', 'range', 0, 1.4, 0.01],
    ], 'topo'],
    ['Roads & settlements', [
      ['topoMainRoad', 'Chaussée', 'color'], ['topoMainWidth', 'Chaussée width (mm)', 'range', 0.3, 1.6, 0.05],
      ['topoRoad', 'Road', 'color'], ['topoRoadWidth', 'Road width (mm)', 'range', 0.15, 1, 0.05],
      ['topoBuilding', 'Buildings & black plate', 'color'], ['topoBuiltUp', 'Built-up area', 'color'],
    ], 'topo'],
    // staff map (js/render-staff.js); its road and elevation switches are in staffSection
    ['Survey colours', [
      ['staffPaper', 'Paper', 'color'], ['staffForest', 'Woodland', 'color'], ['staffContour', 'Contours', 'color'],
      ['staffRoad', 'Main roads', 'color'], ['staffWater', 'Water', 'color'],
    ], 'staff'],
    ['Terrain detail', [
      ['staffRough', 'Forest edge', 'range', 0, 1.4, 0.05], ['staffTrees', 'Tree symbols', 'range', 0, 1, 0.05],
      ['roadWidth', 'Road width', 'range', 0.02, 0.16, 0.005], ['buildingScale', 'Building size', 'range', 0.3, 1.5, 0.01],
    ], 'staff'],
    // operational map (js/render-operational.js); its region presets are in opRegionSection
    ['Operational terrain', [
      ['opDensity', 'Tree density', 'range', 0.15, 2, 0.05], ['opCover', 'Forest coverage', 'range', 0.7, 1.3, 0.05],
      ['opRelief', 'Slope contrast', 'range', 0, 2, 0.05], ['opGrain', 'Paper grain', 'range', 0, 2, 0.05],
      ['opPeaks', 'Summits', 'check'], ['opLevels', 'Elevation numbers', 'check'], ['opCoords', 'Hex numbers', 'check'],
    ], 'operational'],
    ['Routes & settlements', [
      ['opDirect', 'Straight roads', 'check'], ['roadWidth', 'Road width', 'range', 0.02, 0.12, 0.005],
      ['opTowns', 'Settlements', 'select', [['auto', 'Match region'], ['dots', 'Circles'], ['blocks', 'Buildings']]],
      ['buildingScale', 'Building size', 'range', 0.3, 1.5, 0.05],
    ], 'operational'],
    ['Names', [
      ['topoLabelFont', 'Font', 'select', MM.FONTS], ['topoLabelColor', 'Names', 'color'], ['topoRegionColor', 'Landscape names (big labels)', 'color'],
    ], 'topo'],
  ];
  // style sliders: sizes and spacings move on a ratio scale; real units keep their units instead of 1.00×
  const STYLE_LOG = new Set(['washScale', 'slopeWidth', 'slopeDotSize', 'slopeDotSpacing', 'forestDotSize', 'forestDotSpacing',
    'marshSpacing', 'worksWidth', 'roadWidth', 'buildingScale', 'labelSize', 'gridWidth', 'gridTick',
    'inkHachLength', 'inkHachDensity', 'inkTreeSize', 'inkTreeSpacing']);
  const STYLE_UNITS = {
    labelRot: (v) => `${Math.round(v)}°`,
    labelSpacing: (v) => `${(v * 10).toFixed(1)}%`, // of the letter height
    inkLineWeight: (v) => `${v.toFixed(2)} mm`, inkHachWeight: (v) => `${v.toFixed(2)} mm`,
    inkBrookMax: (v) => `${v.toFixed(2)} hex`,
    topoBrookMax: (v) => `${v.toFixed(2)} hex`, topoContourWeight: (v) => `${v.toFixed(2)} mm`, topoMainWidth: (v) => `${v.toFixed(2)} mm`, topoRoadWidth: (v) => `${v.toFixed(2)} mm`,
    topoRides: (v) => (v ? `${v.toFixed(2)} hex` : 'none'), topoContours: (v) => `${Math.round(v)}`,
    topoBaseHeight: (v) => `${Math.round(v)} m`, topoLevelHeight: (v) => `${Math.round(v)} m`,
    areaGap: (v) => `${v.toFixed(1)} mm`, areaNumberSize: (v) => `${v.toFixed(1)} mm`,
    netDot: (v) => `${v.toFixed(2)} mm`, netKeyDot: (v) => `${v.toFixed(2)} mm`, netLabel: (v) => `${v.toFixed(1)} mm`, netKeyLabel: (v) => `${v.toFixed(1)} mm`,
    hillShape: (v) => v.toFixed(2), hillSimplify: (v) => v.toFixed(2), hillWobble: (v) => v.toFixed(2),
  };

  /* Operational look: the region presets, each a set of colours and densities (MM.operationalPresets). */
  function opRegionSection() {
    const sec = el('section'), chips = el('div', { className: 'chips' }), presets = MM.operationalPresets;
    sec.append(el('h3', { textContent: 'Region', title: 'Colours and densities of a region; the sliders below adjust them' }), chips);
    for (const [key, p] of Object.entries(presets)) {
      const sw = [p.bands[0], p.bands[3], p.wood, p.road, p.water].map((c) => `<span class="sw" style="background:${c};margin-right:1px"></span>`).join('');
      chips.append(el('button', { innerHTML: `${sw}&nbsp;${p.name}`, className: doc.style.opPreset === key ? 'active' : '', title: p.note }, {
        click: () => { if (doc.style.opPreset === key) return; snapshot(); doc.style.opPreset = key; buildStyleForm(); changed(); },
      }));
    }
    sec.append(el('p', { className: 'help', textContent: (presets[doc.style.opPreset] || presets.low).note }));
    return sec;
  }
  /* Staff look: roads and elevation as switches. Tint and shading are one saved key (staffMode A–D); each switch's
     strength slider shows while it is on. Check hexes is preview only: export leaves it out. */
  function staffSection() {
    const sec = el('section'), st = doc.style;
    const tint = () => ['B', 'D'].includes(st.staffMode), shade = () => ['C', 'D'].includes(st.staffMode);
    const setMode = (t, h) => { st.staffMode = t ? (h ? 'D' : 'B') : (h ? 'C' : 'A'); };
    const toggle = (label, read, write, tip, strength) => {
      const box = el('input', { type: 'checkbox', checked: read(), title: tip });
      const r = row(label, box);
      r.title = tip;
      sec.append(r);
      let level = null;
      if (strength) {
        const [key, max, step] = strength;
        level = row('Strength', control(st, key, { type: 'range', min: step, max, step, def: MM.DEFAULT_STYLE[key] }, () => changed()));
        level.hidden = !read();
        sec.append(level);
      }
      box.addEventListener('change', () => { snapshot(); write(box.checked); if (level) level.hidden = !read(); changed(); });
    };
    sec.append(el('h3', { textContent: 'Roads & relief' }));
    toggle('Straight roads', () => st.staffGeometry === 'straight', (v) => { st.staffGeometry = v ? 'straight' : 'smooth'; }, 'Straight runs with rounded bends; off for smooth curves');
    toggle('Level tint', tint, (v) => setMode(v, shade()), 'Darken each level up', ['staffTint', 0.21, 0.005]);
    toggle('Relief shading', shade, (v) => setMode(tint(), v), 'Light the slopes from the north-west', ['staffShade', 0.65, 0.01]);
    toggle('Major contours', () => st.staffMajor !== false, (v) => { st.staffMajor = v; }, 'A line between game levels');
    toggle('Intermediate contours', () => !!st.staffMinor, (v) => { st.staffMinor = v; }, 'Fine lines between the levels');
    toggle('Elevation numbers', () => !!st.staffNumbers, (v) => { st.staffNumbers = v; }, 'Level numbers on raised hexes, in the map and the export');
    toggle('Check hexes', () => !!st.staffCheck, (v) => { st.staffCheck = v; }, 'Preview only: each hex centre shows its terrain (W woods, M marsh, L lake, F field, C clear) and level');
    return sec;
  }

  function buildStyleForm() {
    const box = $('#styleForm');
    box.innerHTML = '';
    const L = MM.Kinds.lookFor(doc), look = L.name;
    // Look: which renderer draws the map. Each keeps its own settings, so switching back and forth loses nothing.
    const looks = el('div', { className: 'chips' });
    for (const { name, label, tip } of Object.values(MM.LOOKS).filter((l) => MM.Kinds.hasLook(doc, l))) {
      looks.append(el('button', { textContent: label, className: look === name ? 'active' : '', title: tip }, {
        click: () => { if (look === name) return; snapshot(); doc.style.look = name; buildStyleForm(); changed(); },
      }));
    }
    const lookSec = el('section');
    lookSec.append(el('h3', { textContent: 'Look', title: 'Which art style draws the map. Each keeps its own settings.' }), looks);
    box.append(lookSec);
    if (look === 'operational') box.append(opRegionSection());
    if (look === 'staff') box.append(staffSection());
    const seasons = el('div', { className: 'chips' });
    for (const name in MM.PALETTES) {
      const p = MM.PALETTES[name];
      const sw = [p.levels[0], p.levels[3], p.forestColors[0], p.riverFill].map((c) => `<span class="sw" style="background:${c};margin-right:1px"></span>`).join('');
      seasons.append(el('button', { innerHTML: `${sw}&nbsp;${p.label}`, className: doc.style.palette === name ? 'active' : '', title: `Apply ${p.label.toLowerCase()} colours` }, {
        click: () => { snapshot(); MM.applyPalette(doc.style, name); buildStyleForm(); buildToolOptions(); changed(); },
      }));
    }
    const more = el('button', { className: 'icon', title: 'Style file: reset, export, import', innerHTML: '⋯' });
    menuButton(more, [
      ['Export style…', () => download(new Blob([JSON.stringify(doc.style, null, 2)], { type: 'application/json' }), 'map-style.json')],
      ['Import style…', () => pickFile((txt) => { snapshot(); doc.style = Object.assign({}, MM.DEFAULT_STYLE, MM.migrateHillStyle(JSON.parse(txt))); buildStyleForm(); buildToolOptions(); changed(); })],
      '-',
      ['Reset to default', () => { snapshot(); doc.style = JSON.parse(JSON.stringify(Object.assign({}, MM.DEFAULT_STYLE, MM.Kinds.STYLE[MM.Kinds.of(doc)]))); buildStyleForm(); buildToolOptions(); changed(); }],
    ]);
    const head = el('div', { className: 'stylehead' });
    head.append(el('h3', { textContent: L.seasons ? 'Season' : 'Style file', title: L.seasons ? 'Seasons change colours only; strengths, sizes and fonts stay.' : 'Reset, export or import the style' }), more);
    const top = el('section');
    top.append(head);
    if (L.seasons) top.append(seasons);
    box.append(top);
    // one group open at a time; remember which across rebuilds
    const kindStyle = MM.Kinds.STYLE[MM.Kinds.of(doc)];
    for (const [group, items, tag] of STYLE_UI) {
      // each kind of map shows the groups it has something to style with (js/kinds.js); a look's own groups show in it
      if (!MM.Kinds.showsStyle(doc, group, tag)) continue;
      if (tag && !MM.Kinds.KINDS.includes(tag) && tag !== look) continue;
      const d = el('details', { className: 'acc', open: S.styleOpen === group });
      d.append(el('summary', { textContent: group }));
      d.addEventListener('toggle', () => {
        if (d.open) { S.styleOpen = group; box.querySelectorAll('details.acc').forEach((o) => { if (o !== d) o.open = false; }); }
        else if (S.styleOpen === group) S.styleOpen = null;
      });
      const body = el('div', { className: 'accbody' });
      for (const [key, label, type, a, b, c] of items) {
        let spec;
        if (type === 'range') {
          // a kind's own starting values are its defaults, and its sliders reach them
          const def = key in kindStyle ? kindStyle[key] : MM.getPath(MM.DEFAULT_STYLE, key);
          spec = { type, min: def < a ? def * 0.5 : a, max: def > b ? def * 2 : b, step: c, def, log: STYLE_LOG.has(key), unit: STYLE_UNITS[key] };
        }
        else if (type === 'select') spec = { type, options: a, numeric: !!b };
        else spec = { type };
        body.append(row(label, control(doc.style, key, spec, () => { changed(); if (key.startsWith('levels') || key.startsWith('forest') || key === 'fieldColor' || key.startsWith('parcel') || key === 'waterColor' || key === 'marshColor') buildToolOptions(); })));
      }
      d.append(body);
      box.append(d);
    }
  }

  /* ---------- files ---------- */
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function pickFile(cb) {
    const inp = $('#fileInput');
    inp.value = '';
    inp.onchange = () => { const f = inp.files[0]; if (f) f.text().then(cb); };
    inp.click();
  }
  const baseName = () => ((doc.labels[0] && doc.labels[0].text) || 'map').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  async function saveJSON() {
    if (campaign() && MM.NetworkPanel) await MM.NetworkPanel.finish(); // roads left straight in graph view get their shapes
    let out = doc;
    const blob = doc.trace && (await MM.Trace.getBlob(doc.trace.id));
    if (blob) {
      const mb = (blob.size * 1.37) / 1048576;
      const embed = confirm(`Include the trace image in the saved file? It adds about ${mb < 1 ? '<1' : Math.round(mb)} MB.\n\nOK: include it, so the file opens with the image anywhere.\nCancel: save the map without it. The image stays in this browser and you can pick the file again elsewhere.`);
      if (embed) out = Object.assign({}, doc, { trace: Object.assign({}, doc.trace, { data: await MM.Trace.blobToDataURL(blob) }) });
    }
    download(new Blob([JSON.stringify(out)], { type: 'application/json' }), baseName() + '.json');
  }
  function loadDocText(txt) {
    const d = JSON.parse(txt);
    const def = MM.newDoc();
    delete d.preset;
    d.style = Object.assign({}, def.style, MM.migrateHillStyle(d.style || {}));
    for (const k of ['hexes', 'parcels', 'roads', 'rivers', 'bigRivers', 'works', 'forts', 'towns', 'houses', 'crossings', 'labels', 'markers']) d[k] = d[k] || def[k];
    d.gridOffset = d.gridOffset || { x: 0, y: 0 };
    for (const r of d.rivers) MM.migrateRiver(r, d.style);
    MM.applyPaper(d, d.paper || MM.paperFromSize(d));
    if (d.geo && !MM.Geo.valid(d.geo)) delete d.geo;
    MM.Campaign.normalize(d);
    MM.Areas.normalize(d);
    if (d.trace) {
      if (!(d.trace.w > 0 && d.trace.h > 0 && d.trace.scale > 0)) delete d.trace;
      else {
        d.trace = Object.assign(MM.Trace.defaults(), d.trace);
        if (!d.trace.id) d.trace.id = MM.uid();
        // an embedded image goes into browser storage; the doc keeps only its placement
        if (d.trace.data) { MM.Trace.putBlob(d.trace.id, MM.Trace.dataURLToBlob(d.trace.data)); delete d.trace.data; }
      }
    }
    return d;
  }

  function randomMap() {
    snapshot();
    const d = MM.newDoc(doc.paper);
    d.style = JSON.parse(JSON.stringify(doc.style));
    d.hexSize = doc.hexSize; d.orient = doc.orient;
    MM.generateMap(d, Math.floor(Math.random() * 1e6));
    if (doc.trace) d.trace = doc.trace;
    setDoc(d, true);
  }
  const openMap = () => pickFile((txt) => { try { snapshot(); setDoc(loadDocText(txt)); } catch (e) { alert('Could not open file: ' + e.message); } });
  // the cog next to the app's name: file, undo and the shortcuts
  menuButton($('#btnMenu'), [
    ['New map…', newMapDialog],
    ['Extend map…', extendMapDialog],
    ['Random map', randomMap],
    ['Staff map example', () => { snapshot(); setDoc(MM.staffExample()); setTab('style'); saveSoon(); }],
    ['Operational map example', () => { snapshot(); setDoc(MM.operationalExample()); setTab('style'); saveSoon(); }],
    '-',
    ['Open…', openMap],
    ['Save', saveJSON, 'Ctrl+S'],
    '-',
    ['Undo', undo, 'Ctrl+Z'],
    ['Redo', redo, 'Ctrl+Y'],
    '-',
    ['Keyboard shortcuts', () => toggleHelp(true), '?'],
  ]);
  $('#btnFit').onclick = fitView;
  document.addEventListener('mousedown', (e) => { if (!$('#helpPop').hidden && !e.target.closest('#helpPop, .menu')) toggleHelp(false); });
  $('#previewQ').onchange = (e) => { S.previewK = +e.target.value; requestRender(); };
  /* Export at a print resolution: the map is rendered at k = dpi / 25.4 / PXMM and placed on a full sheet with margins. */
  const MAX_EXPORT_PX = 40e6; // terrain rendering needs ~50 bytes per pixel
  function exportSize(dpi) {
    const ppmm = dpi / 25.4, p = doc.paper;
    return { k: ppmm / MM.PXMM, W: Math.round(p.w * ppmm), H: Math.round(p.h * ppmm) };
  }
  function updateExportOptions() {
    const sel = $('#exportScale'), keep = sel.value;
    sel.innerHTML = '';
    let best = null;
    for (const dpi of [72, 100, 150, 200, 300]) {
      const { W, H } = exportSize(dpi), ok = W * H <= MAX_EXPORT_PX;
      sel.append(el('option', { value: dpi, disabled: !ok, textContent: `${dpi} dpi · ${W}×${H}${ok ? '' : ' (too large)'}` }));
      if (ok) best = dpi;
    }
    const want = [...sel.options].find((o) => o.value === keep && !o.disabled) || [...sel.options].find((o) => o.value === String(Math.min(best, 200)));
    if (want) sel.value = want.value;
  }
  // whether a rendered canvas holds anything: a few pixels across it are not all fully transparent
  function drew(c) {
    const g = c && c.width && c.getContext('2d', { willReadFrequently: true });
    if (!g) return false;
    for (let j = 1; j < 8; j++) for (let i = 1; i < 8; i++) if (g.getImageData(Math.floor((c.width * i) / 8), Math.floor((c.height * j) / 8), 1, 1).data[3]) return true;
    return false;
  }
  // PNG pHYs chunk so the file prints at the right physical size
  function withDpi(buf, dpi) {
    const src = new Uint8Array(buf), ppm = Math.round(dpi / 0.0254);
    const chunk = new Uint8Array(21), dv = new DataView(chunk.buffer);
    dv.setUint32(0, 9); chunk.set([112, 72, 89, 115], 4); dv.setUint32(8, ppm); dv.setUint32(12, ppm); chunk[16] = 1;
    let c = ~0;
    for (let i = 4; i < 17; i++) { c ^= chunk[i]; for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
    dv.setUint32(17, ~c >>> 0);
    const out = new Uint8Array(src.length + 21);
    out.set(src.subarray(0, 33)); out.set(chunk, 33); out.set(src.subarray(33), 54);
    return new Blob([out], { type: 'image/png' });
  }
  /* Single-page PDF whose page is exactly the sheet size, with the render embedded as a JPEG.
     PrintScaling /None makes print dialogs default to "Actual size" instead of "Fit". */
  function makePdf(jpeg, W, H, wMM, hMM, title) {
    const NL = '\n';
    const pt = (mm) => +(mm * 72 / 25.4).toFixed(3), pw = pt(wMM), ph = pt(hMM);
    const enc = new TextEncoder(), parts = [], offs = [];
    let len = 0;
    const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (n, body) => { offs[n] = len; put(`${n} 0 obj${NL}${body}${NL}endobj${NL}`); };
    // title as UTF-16BE hex so any characters survive
    let t = 'FEFF';
    for (const ch of title) { const c = ch.charCodeAt(0); t += c.toString(16).padStart(4, '0').toUpperCase(); }
    const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
    put(`%PDF-1.4${NL}%\u00E2\u00E3\u00CF\u00D3${NL}`);
    obj(1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>');
    obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /TrimBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
    offs[4] = len;
    put(`4 0 obj${NL}<< /Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>${NL}stream${NL}`);
    put(jpeg);
    put(`${NL}endstream${NL}endobj${NL}`);
    obj(5, `<< /Length ${content.length} >>${NL}stream${NL}${content}${NL}endstream`);
    const d = new Date(), z = (n) => String(n).padStart(2, '0');
    obj(6, `<< /Title <${t}> /Creator (Hex Map Atelier) /CreationDate (D:${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}) >>`);
    const xref = len;
    let x = `xref${NL}0 7${NL}0000000000 65535 f ${NL}`;
    for (let i = 1; i <= 6; i++) x += String(offs[i]).padStart(10, '0') + ` 00000 n ${NL}`;
    put(`${x}trailer${NL}<< /Size 7 /Root 1 0 R /Info 6 0 R >>${NL}startxref${NL}${xref}${NL}%%EOF${NL}`);
    return new Blob(parts, { type: 'application/pdf' });
  }
  function updateExportInfo() {
    const p = doc.paper, pdf = $('#exportFormat').value === 'pdf';
    $('#exportInfo').textContent = `${p.size === 'custom' ? 'Custom' : p.size} sheet · ${p.w} × ${p.h} mm, margins included. ` +
      (pdf ? 'The PDF page is exactly this size; print at 100% / Actual size. ' : '') + 'Use 150–300 dpi for print.';
  }
  $('#exportScale').onchange = updateExportInfo;
  $('#exportFormat').onchange = () => { try { localStorage.setItem('hexmap-atelier-export-format', $('#exportFormat').value); } catch (e) {} updateExportInfo(); };
  try { const f = localStorage.getItem('hexmap-atelier-export-format'); if (f) $('#exportFormat').value = f; } catch (e) {}
  $('#btnExport').onclick = () => { updateExportOptions(); updateExportInfo(); $('#exportDialog').showModal(); };
  $('#exportCancel').onclick = () => $('#exportDialog').close();
  $('#exportGo').onclick = async () => {
    const dpi = +$('#exportScale').value, fmt = $('#exportFormat').value;
    $('#exportDialog').close();
    $('#busy').hidden = false;
    $('#busy').textContent = 'Exporting…';
    await new Promise((r) => setTimeout(r, 30));
    let map = null, sheet = null;
    try {
      await document.fonts.ready;
      if (campaign() && MM.NetworkPanel) await MM.NetworkPanel.finish(); // roads left straight in graph view get their shapes
      const { k, W, H } = exportSize(dpi);
      map = MM.renderMap(Object.assign({}, doc, { style: Object.assign({}, doc.style, { staffCheck: false }) }), k, { once: true }); // the hex check is preview only
      // a browser short of memory hands back a canvas that draws nothing: say so rather than save an empty file
      if (!drew(map)) throw new Error(`the browser ran out of memory for ${W} × ${H} pixels. Try a lower dpi, or close other tabs`);
      sheet = document.createElement('canvas');
      sheet.width = W; sheet.height = H;
      const sc = sheet.getContext('2d');
      sc.fillStyle = doc.paper.marginColor || '#ffffff';
      sc.fillRect(0, 0, W, H);
      sc.drawImage(map, Math.round((W - map.width) / 2), Math.round((H - map.height) / 2));
      const name = `${baseName()}-${doc.paper.size === 'custom' ? `${doc.paper.w}x${doc.paper.h}mm` : doc.paper.size}-${dpi}dpi.${fmt}`;
      if (fmt === 'pdf') {
        const jpg = await new Promise((res) => sheet.toBlob(res, 'image/jpeg', 0.95));
        if (!jpg) throw new Error('the browser could not encode the image');
        const title = (doc.labels[0] && doc.labels[0].text) || 'Map';
        download(makePdf(new Uint8Array(await jpg.arrayBuffer()), W, H, doc.paper.w, doc.paper.h, title), name);
      } else {
        const blob = await new Promise((res) => sheet.toBlob(res, 'image/png'));
        if (!blob) throw new Error('the browser could not encode the image');
        download(withDpi(await blob.arrayBuffer(), dpi), name);
      }
    } catch (e) { alert('Export failed: ' + e.message); }
    // let go of the big canvases now, not whenever the browser gets round to it
    if (map) map.width = map.height = 0;
    if (sheet) sheet.width = sheet.height = 0;
    $('#busy').textContent = 'Rendering…';
    $('#busy').hidden = true;
  };

  // drop an image to trace over it, or a .json map to open it
  canvas.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  canvas.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    if (!f) return;
    if (/^image\//.test(f.type)) loadTraceFile(f, false);
    else if (/\.json$/i.test(f.name)) f.text().then((txt) => { try { snapshot(); setDoc(loadDocText(txt)); } catch (err) { alert('Could not open file: ' + err.message); } });
  });

  /* ---------- boot ---------- */
  window.addEventListener('resize', resizeCanvas);
  buildToolbar();
  buildHelp();
  // centre the view on a map point (the Network card's list of roads outside the band)
  const centre = (x, y) => { const r = canvas.getBoundingClientRect(); S.view.x = x - r.width / 2 / S.view.z; S.view.y = y - r.height / 2 / S.view.z; drawView(); };
  const clearSel = () => { S.sel = null; if (S.tool !== 'select') setTool('select'); buildSelection(); drawView(); };
  MM.GeoPanel.init({ doc: () => doc, el, row, snapshot, dropSnapshotIfUnchanged, saveSoon, drawView, changed, centre, clearSel, flash });
  // the hex under the pointer, in the canvas corner (battle maps only: other kinds' hexes are hidden terrain detail)
  canvas.addEventListener('pointermove', (ev) => {
    const b = canvas.getBoundingClientRect(), [x, y] = toMap(ev.clientX - b.left, ev.clientY - b.top);
    if (MM.Kinds.hiddenGrid(doc) || x < 0 || y < 0 || x > doc.width || y > doc.height) { $('#hexInfo').textContent = ''; return; }
    const [q, r] = MM.Hex.fromPixel(x, y, doc), h = doc.hexes[MM.Hex.key(q, r)] || {};
    $('#hexInfo').textContent = `${q}, ${r} · ${h.t || 'clear'} · L${h.e || 0}`;
  });
  canvas.addEventListener('pointerleave', () => { $('#hexInfo').textContent = ''; });
  let initial = null;
  try { const s = localStorage.getItem(STORE); if (s) initial = loadDocText(s); } catch (e) { initial = null; }
  if (!initial) initial = MM.generateMap(MM.newDoc(), 1797);
  resizeCanvas();
  setDoc(initial);
  updateExportOptions();
  setTool('select');
  document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
  setTab((() => { try { return localStorage.getItem(TAB_KEY); } catch (e) { return null; } })() || 'edit');
  MM.Trace.purge(doc.trace ? [doc.trace.id] : []);
  // re-render once web fonts arrive so labels use them
  MM.loadFonts().then(() => requestRender());
  document.fonts.addEventListener && document.fonts.addEventListener('loadingdone', () => requestRender());
  window.MMapp = { get doc() { return doc; }, S, setDoc, requestRender };
})();
