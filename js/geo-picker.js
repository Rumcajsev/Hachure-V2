/* Pick the map's ground on a world map. The map's frame (its paper shape, with its hex grid) stays in the middle of
   the dialog. Drag to move the world under it, and use the wheel to zoom. Zooming changes how much ground the frame covers, so
   it sets the scale, shown live as metres per hex. "Use this area" hands back the centre and metres per hex.
   MM.GeoPicker.open(doc, onPick(lat, lon, metresPerHex), start). Base map tiles come from MM.GeoPanel.tile.
   start (optional): { lat, lon, mph } to open at, for a map not placed yet. On a campaign map (js/campaign.js) the
   hexes are hidden, so the frame tells how many km the map covers instead. */
// The editor dialog and the wizard share navigation, but keep independent views.
(function (createPicker) {
  window.MM.GeoPicker = createPicker(false);
  window.MM.NewMapPicker = createPicker(true);
})(function (embedded) {
  const MM = window.MM;
  const Geo = MM.Geo, M = Geo.merc, SQ3 = Math.sqrt(3);
  const $ = (s) => document.querySelector(embedded ? s.replace('#geoPick', '#new') : s);
  const visible = () => $('#geoPickDialog').open && (!embedded || (!$('#newLocation').hidden && !$('#newSettings').hidden));
  const EARTH = 2 * Math.PI * 6378137; // Web Mercator circumference

  let doc = null, onPick = null;
  const campaign = () => !!(MM.Campaign && MM.Campaign.isCampaign(doc));
  // the frame's centre and scale; the zoom is derived from them and the frame's size on screen
  const st = { lat: 48.5, lon: 10, mph: 0 };
  let fw = 0, fh = 0, cw = 0, ch = 0, dpr = 1, drag = null, results = null;

  const hexW = () => doc.hexSize * SQ3;
  const groundW = () => (st.mph * doc.width) / hexW();
  // fractional zoom at which the frame (fw css px) covers groundW() metres at the centre's latitude
  const zoom = () => Math.log2((EARTH * Math.cos(st.lat * Math.PI / 180) * fw) / (256 * groundW()));
  const mphForZoom = (z) => ((fw * EARTH * Math.cos(st.lat * Math.PI / 180)) / (256 * 2 ** z)) * hexW() / doc.width;
  // 3 significant figures, so the scale reads as 452 m, not 451.837 m
  const round3 = (v) => { const p = 10 ** (Math.floor(Math.log10(v)) - 2); return Math.round(v / p) * p; };
  const clampMph = (v) => Math.min(200000, Math.max(5, v));

  // screen (css px in the canvas) <-> lat/lon at the current zoom
  function toScreen(lat, lon) {
    const z = zoom();
    return [(M.x(lon, z) - M.x(st.lon, z)) * 256 + cw / 2, (M.y(lat, z) - M.y(st.lat, z)) * 256 + ch / 2];
  }
  function toLatLon(sx, sy, z = zoom()) {
    return [M.lat(M.y(st.lat, z) + (sy - ch / 2) / 256, z), M.lon(M.x(st.lon, z) + (sx - cw / 2) / 256, z)];
  }

  function layout() {
    const cv = $('#geoPickCanvas'), r = cv.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    cw = r.width; ch = r.height;
    cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
    const a = doc.width / doc.height;
    fw = embedded ? Math.min(cw * 0.74, ch * 0.78 * a) : Math.min(cw * 0.62, ch * 0.62 * a); fh = fw / a;
  }

  /* ---------- drawing ---------- */
  let queued = false;
  function redraw() { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; draw(); }); } }
  function draw() {
    const cv = $('#geoPickCanvas');
    if (!doc || !cv.isConnected || !visible()) return;
    const c = cv.getContext('2d'), z = zoom();
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#d9d4c7'; c.fillRect(0, 0, cw, ch);
    // tiles: the zoom whose pixels match the screen's, fewer if there would be too many
    let tz = Math.max(0, Math.min(19, Math.round(z + Math.log2(dpr))));
    const span = () => { const s = 2 ** (tz - z); return [(M.x(st.lon, tz) * 256 - (cw / 2) * s) / 256, (M.y(st.lat, tz) * 256 - (ch / 2) * s) / 256, (cw * s) / 256, (ch * s) / 256]; };
    let [tx0, ty0, tw, th] = span();
    while ((Math.ceil(tw) + 1) * (Math.ceil(th) + 1) > 140 && tz > 0) { tz--; [tx0, ty0, tw, th] = span(); }
    const n = 2 ** tz, size = 256 * 2 ** (z - tz); // a tile's size on screen
    c.imageSmoothingEnabled = true;
    for (let ty = Math.max(0, Math.floor(ty0)); ty <= Math.min(n - 1, Math.floor(ty0 + th)); ty++) {
      for (let tx = Math.floor(tx0); tx <= Math.floor(tx0 + tw); tx++) {
        const x = ((tx % n) + n) % n;
        let src = MM.GeoPanel.tile(tz, x, ty, true), sx = 0, sy = 0, sw = 256;
        for (let up = 1; !(src && src.ok) && up <= 6 && tz - up >= 0; up++) {
          const k = 2 ** up, a = MM.GeoPanel.tile(tz - up, x >> up, ty >> up, false);
          if (a && a.ok) { src = a; sw = 256 / k; sx = (x % k) * sw; sy = (ty % k) * sw; }
        }
        if (src && src.ok) c.drawImage(src.img, sx, sy, sw, sw, (tx - tx0) * size - 0.3, (ty - ty0) * size - 0.3, size + 0.6, size + 0.6);
      }
    }
    const fx = (cw - fw) / 2, fy = (ch - fh) / 2;
    // where the map is now, dashed
    if (Geo.valid(doc.geo)) {
      const [n0, w0] = Geo.toLatLon(doc.geo, 0, 0), [s0, e0] = Geo.toLatLon(doc.geo, doc.width, doc.height);
      const [ax, ay] = toScreen(n0, w0), [bx, by] = toScreen(s0, e0);
      c.setLineDash([6, 5]); c.lineWidth = 1.5; c.strokeStyle = 'rgba(143,47,39,.9)';
      c.strokeRect(ax, ay, bx - ax, by - ay); c.setLineDash([]);
    }
    // dim the world outside the frame
    c.fillStyle = 'rgba(21,20,19,.42)';
    c.beginPath(); c.rect(0, 0, cw, ch); c.rect(fx, fy, fw, fh); c.fill('evenodd');
    // the hex grid inside the frame (skipped when the hexes would be smaller than a few pixels)
    const k = fw / doc.width;
    const showGrid = !embedded || (!campaign() && $('#newShow').checked);
    const list = showGrid && doc.hexSize * k > 3 ? MM.Hex.cover(doc, 0) : [];
    if (list.length && list.length < 6000) {
      c.save();
      c.beginPath(); c.rect(fx, fy, fw, fh); c.clip();
      c.beginPath();
      for (const [q, r] of list) {
        const [hx, hy] = MM.Hex.center(q, r, doc), cs = MM.Hex.corners(fx + hx * k, fy + hy * k, doc.hexSize * k, doc.orient);
        c.moveTo(cs[0][0], cs[0][1]);
        for (let i = 1; i < 6; i++) c.lineTo(cs[i][0], cs[i][1]);
        c.closePath();
      }
      c.lineWidth = 1; c.strokeStyle = 'rgba(30,28,24,.45)'; c.stroke();
      c.restore();
    }
    c.lineWidth = 2; c.strokeStyle = '#c9a75a'; c.strokeRect(fx, fy, fw, fh);
    // the scale, on the frame
    const label = campaign() ? `${fmtM(groundW())} across` : `1 hex = ${fmtM(st.mph)}`;
    c.font = '600 13px system-ui'; c.textBaseline = 'bottom'; c.textAlign = 'left';
    const lw = c.measureText(label).width;
    c.fillStyle = '#c9a75a'; c.fillRect(fx, fy - 22, lw + 14, 22);
    c.fillStyle = '#1d1c1a'; c.fillText(label, fx + 7, fy - 5);
    c.font = '11px system-ui'; c.textAlign = 'right';
    let credit = 'Tiles © ' + MM.GeoPanel.baseCredit();
    if (c.measureText(credit).width > cw * 0.8) credit = 'Tiles © Esri and its data providers';
    const crw = c.measureText(credit).width + 12;
    c.fillStyle = 'rgba(255,255,255,.85)'; c.fillRect(cw - crw, ch - 18, crw, 18);
    c.fillStyle = '#333'; c.fillText(credit, cw - 6, ch - 3);
    info();
  }
  const fmtM = (m) => (m >= 10000 ? `${+(m / 1000).toFixed(1)} km` : m >= 1000 ? `${+(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`);

  // the readout under the search box, and the metres-per-hex box (unless it is being typed in)
  function info() {
    const [gw, gh] = [groundW(), groundW() * (doc.height / doc.width)];
    const r = doc.hexSize, cols = doc.orient === 'flat' ? doc.width / (1.5 * r) : doc.width / (SQ3 * r), rows = doc.orient === 'flat' ? doc.height / (SQ3 * r) : doc.height / (1.5 * r);
    if (!embedded) $('#geoPickInfo').textContent = campaign() ? `The map covers ${fmtM(gw)} × ${fmtM(gh)} · centre ${Geo.fmtLatLon(st.lat, st.lon, 4)}`
      : `1 hex = ${fmtM(st.mph)} across · the map covers ${fmtM(gw)} × ${fmtM(gh)} (about ${Math.round(cols)} × ${Math.round(rows)} hexes) · centre ${Geo.fmtLatLon(st.lat, st.lon, 4)}`;
    if (embedded) $('#newInfo').textContent = fmtM(gw) + ' × ' + fmtM(gh) + ' · ' + Geo.fmtLatLon(st.lat, st.lon, 4);
    $('#geoPickMph').parentElement.style.display = campaign() ? 'none' : ''; // a campaign map's scale is its width, set by zooming
    const inp = $('#geoPickMph');
    if (document.activeElement !== inp) inp.value = +st.mph.toFixed(1);
  }

  /* ---------- input ---------- */
  function onDown(e) {
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    e.target.setPointerCapture(e.pointerId);
    const z = zoom();
    drag = { sx: e.offsetX, sy: e.offsetY, X: M.x(st.lon, z), Y: M.y(st.lat, z), z };
    e.target.style.cursor = 'grabbing';
  }
  function onMove(e) {
    if (!drag) return;
    st.lon = M.lon(drag.X - (e.offsetX - drag.sx) / 256, drag.z);
    st.lat = Math.max(-80, Math.min(80, M.lat(drag.Y - (e.offsetY - drag.sy) / 256, drag.z)));
    st.lon = ((st.lon + 540) % 360) - 180;
    redraw();
  }
  function onUp(e) { drag = null; e.target.style.cursor = 'grab'; }
  // zoom round the point under the cursor: it stays under the cursor
  function onWheel(e) {
    e.preventDefault();
    const dz = -e.deltaY * (e.ctrlKey ? 0.01 : 0.002) * (e.deltaMode === 1 ? 30 : 1);
    const [plat, plon] = toLatLon(e.offsetX, e.offsetY);
    st.mph = clampMph(round3(st.mph / 2 ** dz));
    const z = zoom();
    st.lon = M.lon(M.x(plon, z) - (e.offsetX - cw / 2) / 256, z);
    st.lat = Math.max(-80, Math.min(80, M.lat(M.y(plat, z) - (e.offsetY - ch / 2) / 256, z)));
    redraw();
  }

  // search box: coordinates jump straight there, anything else asks Nominatim (one request per Find)
  async function find() {
    const text = $('#geoPickQ').value.trim(), box = $('#geoPickResults');
    const id = ++searchId;
    box.replaceChildren();
    if (!text) return;
    const ll = Geo.parseCoords(text);
    if (ll) { jump(ll[0], ll[1]); return; }
    box.textContent = 'Searching…';
    try { results = await MM.Sources.searchPlace(text); } catch (e) { if (id === searchId) box.textContent = 'Search failed: ' + e.message; return; }
    if (id !== searchId) return;
    box.innerHTML = '';
    if (!results.length) box.textContent = 'Nothing found.';
    for (const p of results) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = p.name; b.title = `${p.name}\n${Geo.fmtLatLon(p.lat, p.lon)}`;
      b.onclick = () => { box.innerHTML = ''; jump(p.lat, p.lon); };
      box.append(b);
    }
  }
  function jump(lat, lon) {
    st.lat = Math.max(-80, Math.min(80, lat)); st.lon = lon;
    if (embedded) origin = { lat: st.lat, lon: st.lon };
    if (st.mph > 5000 && !campaign()) st.mph = 450; // from a world view, land at a battle-map scale
    else if (campaign() && groundW() > 400000) st.mph *= 100000 / groundW(); // a campaign map lands 100 km across
    redraw();
  }

  let wired = false, origin, searchId = 0;
  function wire() {
    if (wired) return;
    wired = true;
    const cv = $('#geoPickCanvas');
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('wheel', onWheel, { passive: false });
    $('#geoPickFind').onclick = find;
    $('#geoPickQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); find(); } });
    $('#geoPickMph').addEventListener('change', e => {
      if (+e.target.value > 0) st.mph = clampMph(+e.target.value);
      e.target.value = st.mph;
      redraw();
    });
    if (embedded) {
      $('#newShow').onchange = redraw;
      $('#newPlus').onclick = () => { st.mph = clampMph(round3(st.mph / 1.5)); redraw(); };
      $('#newMinus').onclick = () => { st.mph = clampMph(round3(st.mph * 1.5)); redraw(); };
      $('#newReset').onclick = () => { Object.assign(st, origin); redraw(); };
      new ResizeObserver(() => { if (visible()) { layout(); redraw(); } }).observe(cv);
    } else {
      $('#geoPickCancel').onclick = () => $('#geoPickDialog').close();
      $('#geoPickUse').onclick = () => { $('#geoPickDialog').close(); onPick(st.lat, st.lon, st.mph); };
    }
    window.addEventListener('resize', () => { if (visible()) { layout(); redraw(); } });
    MM.GeoPanel.onTile(redraw);
  }

  function open(d, cb, start) {
    doc = d; onPick = cb;
    wire();
    $('#geoPickResults').innerHTML = '';
    searchId++;
    if (embedded) {
      $('#newQ').value = '';
      origin = { lat: start.lat, lon: start.lon };
    } else $('#geoPickDialog').showModal();
    layout();
    if (Geo.valid(doc.geo)) {
      [st.lat, st.lon] = Geo.centre(doc);
      st.mph = Geo.metresPerHex(doc);
    } else if (start) {
      if (start.lat != null) { st.lat = start.lat; st.lon = start.lon; }
      if (start.mph) st.mph = start.mph;
    } else if (!st.mph) {
      st.mph = clampMph(round3(mphForZoom(4))); // a first look: most of Europe
    }
    draw();
  }

  return { open, position: () => ({ ...st }), update(d) { doc = d; layout(); redraw(); } };
});
