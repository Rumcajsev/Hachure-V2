window.MM.createExport = function ({ getDoc, el, download, baseName, drawTrace, traceReady }) {
  const MM = window.MM, $ = s => document.querySelector(s);
  /* Export at a print resolution: the map is rendered at k = dpi / 25.4 / PXMM and placed on a full sheet with margins. */
  const MAX_EXPORT_PX = 40e6; // terrain rendering needs ~50 bytes per pixel
  function exportSize(dpi) {
    const ppmm = dpi / 25.4, p = getDoc().paper;
    return { k: ppmm / MM.PXMM, W: Math.round(p.w * ppmm), H: Math.round(p.h * ppmm) };
  }
  const format = () => $('#exportFormat input:checked').value;
  const resolution = () => +$('#exportScale input:checked')?.value;
  const scales = [72, 100, 150, 200, 300].map(dpi => {
    const label = el('label');
    const radio = el('input', { type: 'radio', name: 'dpi', value: dpi });
    label.append(radio, el('span', { textContent: dpi }));
    $('#exportScale').append(label);
    return radio;
  });
  function updateExportOptions() {
    let best;
    for (const radio of scales) {
      const { W, H } = exportSize(+radio.value);
      radio.disabled = W * H > MAX_EXPORT_PX;
      radio.title = `${W} × ${H} px` + (radio.disabled ? ' · too large' : '');
      if (radio.disabled) radio.checked = false;
      else if (+radio.value <= 200) best = radio;
    }
    if (!resolution() && best) best.checked = true;
    updateExportInfo();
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
    obj(6, `<< /Title <${t}> /Creator (Hachure) /CreationDate (D:${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}) >>`);
    const xref = len;
    let x = `xref${NL}0 7${NL}0000000000 65535 f ${NL}`;
    for (let i = 1; i <= 6; i++) x += String(offs[i]).padStart(10, '0') + ` 00000 n ${NL}`;
    put(`${x}trailer${NL}<< /Size 7 /Root 1 0 R /Info 6 0 R >>${NL}startxref${NL}${xref}${NL}%%EOF${NL}`);
    return new Blob(parts, { type: 'application/pdf' });
  }
  /* The sheet as it prints: the background, the map, the trace image (clipped to the map) and the production layout
     (js/layout.js). The editor's production preview draws the same things in the same order. A centred layout
     slides the sheet, so the map sits off the middle of it by the layout's offset. */
  function paintSheet(sc, doc, map, k, W, H) {
    const off = MM.Layout.sheet(doc).off;
    sc.fillStyle = MM.Layout.background(doc);
    sc.fillRect(0, 0, W, H);
    sc.save();
    sc.translate(Math.round((W - map.width) / 2 - off.x * k), Math.round((H - map.height) / 2 - off.y * k));
    sc.drawImage(map, 0, 0);
    // Only artwork and the user trace belong on paper. Keep editor overlays off the sheet.
    sc.save();
    sc.beginPath();
    sc.rect(0, 0, map.width, map.height);
    sc.clip();
    sc.scale(k, k);
    drawTrace(sc);
    sc.restore();
    sc.scale(k, k);
    MM.Layout.paint(sc, doc);
    sc.restore();
  }
  function updateExportInfo() {
    const p = getDoc().paper, dpi = resolution(), fmt = format();
    $('#exportGo').disabled = !dpi;
    $('#exportGo').textContent = 'Export ' + fmt.toUpperCase();
    const sheet = `${p.size === 'custom' ? 'Custom' : p.size} · ${p.w} × ${p.h} mm including margins`;
    if (!dpi) {
      $('#exportInfo').textContent = sheet + '\nSheet exceeds 40 MP at all resolutions. Reduce the paper size.';
      return;
    }
    const { W, H } = exportSize(dpi);
    $('#exportInfo').textContent = sheet + `\n${W} × ${H} px · ${dpi} DPI\n` +
      (fmt === 'pdf' ? 'Print at 100% / Actual size. ' : '') + 'Use 150–300 DPI for print.';
  }
  $('#exportScale').onchange = updateExportInfo;
  $('#exportFormat').onchange = () => {
    try { localStorage.setItem('hexmap-atelier-export-format', format()); } catch (e) {}
    updateExportInfo();
  };
  try { if (localStorage.getItem('hexmap-atelier-export-format') === 'png') $('#exportFormat input[value=png]').checked = true; } catch (e) {}
  $('#btnExport').onclick = () => { updateExportOptions(); $('#exportDialog').showModal(); MM.analytics?.event('export-open', getDoc()); };
  $('#exportCancel').onclick = () => $('#exportDialog').close();
  $('#exportGo').onclick = async () => {
    const dpi = resolution(), fmt = format();
    if (!dpi) return;
    $('#exportDialog').close();
    $('#busy').hidden = false;
    $('#busy').textContent = 'Exporting…';
    await new Promise((r) => setTimeout(r, 30));
    const started = performance.now();
    const details = { format: fmt, dpi };
    let map = null, sheet = null, file;
    try {
      await document.fonts.ready;
      if (MM.Campaign.isCampaign(getDoc()) && MM.NetworkPanel) await MM.NetworkPanel.finish(); // roads left straight in graph view get their shapes
      await traceReady();
      const doc = getDoc();
      const { k, W, H } = exportSize(dpi);
      Object.assign(details, { paper: doc.paper.size, width_mm: doc.paper.w, height_mm: doc.paper.h,
        width_px: W, height_px: H, orientation: W > H ? 'landscape' : W === H ? 'square' : 'portrait' });
      if (W * H > MAX_EXPORT_PX) throw Error('Sheet too large. Choose a lower resolution.');
      map = MM.renderMap(doc, k, { once: true });
      // a browser short of memory hands back a canvas that draws nothing: say so rather than save an empty file
      if (!drew(map)) throw new Error(`the browser ran out of memory for ${W} × ${H} pixels. Try a lower dpi, or close other tabs`);
      sheet = document.createElement('canvas');
      sheet.width = W; sheet.height = H;
      const sc = sheet.getContext('2d');
      paintSheet(sc, doc, map, k, W, H);
      const name = `${baseName()}-${doc.paper.size === 'custom' ? `${doc.paper.w}x${doc.paper.h}mm` : doc.paper.size}-${dpi}dpi.${fmt}`;
      if (fmt === 'pdf') {
        const { w, h } = doc.paper;
        const title = (doc.labels[0] && doc.labels[0].text) || 'Map';
        const jpg = await new Promise((res) => sheet.toBlob(res, 'image/jpeg', 0.95));
        if (!jpg) throw new Error('the browser could not encode the image');
        file = makePdf(new Uint8Array(await jpg.arrayBuffer()), W, H, w, h, title);
      } else {
        const blob = await new Promise((res) => sheet.toBlob(res, 'image/png'));
        if (!blob) throw new Error('the browser could not encode the image');
        file = withDpi(await blob.arrayBuffer(), dpi);
      }
      download(file, name);
      MM.analytics?.event('export-success', doc, { ...details, size_kb: Math.round(file.size / 1024),
        render_ms: Math.round(performance.now() - started) });
    } catch (e) {
      const reason = /too large/.test(e.message) ? 'too-large' : /memory/.test(e.message) ? 'memory' : 'other';
      MM.analytics?.event('export-failed', getDoc(), { ...details, reason });
      alert('Export failed: ' + e.message);
    }
    // let go of the big canvases now, not whenever the browser gets round to it
    if (map) map.width = map.height = 0;
    if (sheet) sheet.width = sheet.height = 0;
    $('#busy').textContent = 'Rendering…';
    $('#busy').hidden = true;
  };

  return { updateExportOptions, paintSheet };
};
