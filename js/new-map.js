/* New maps stay separate from the editor and its autosave until creation succeeds. */
(function (MM) {
  const $ = id => document.getElementById('new' + id);
  const dialog = $('Dialog'), picker = MM.NewMapPicker;
  const types = {
    hex: 'Use a hex grid to track movement and measure range.',
    area: 'Divide the battlefield into territories that follow rivers, hills and woods.',
    campaign: 'Move armies along routes between towns.',
  };
  const starts = {
    blank: ['Blank map', 'Paint the terrain yourself.'],
    world: ['Real-world data', 'Choose a location and import terrain and routes.'],
    random: ['Generated terrain', 'Generate a battlefield with hills, woods, roads and villages.'],
    trace: ['Trace an image', 'Place a scan or screenshot beneath your map and draw over it.'],
  };

  /* Shorelines (js/coast.js) read over the new map and applied with the settings chosen: after land cover, so the
     sea decides the water hexes and their land keeps its terrain (either order gives the same hexes). Returns the
     read, handed to the World tab's Shorelines card. */
  async function importCoast(d, set, options, status) {
    const Co = MM.Coast;
    status('Loading shorelines…');
    const raw = await Co.read(d, { detail: set.detail, ...options('shorelines') });
    status('Drawing the shorelines…');
    const built = Co.build(d, raw, set.detail, { align: set.align, share: set.share });
    Co.apply(d, built, set.hexRule, null, { need: set.share });
    return raw;
  }
  const progress = (signal, status) => name => ({ signal, onProgress: (done, total) => {
    if (!signal.aborted) status('Loading ' + name + '… ' + done + ' / ' + total);
  } });

  async function importGround(d, layers, signal, status, coastSet) {
    const I = MM.Import, L = MM.ImportLines;
    const options = progress(signal, status);
    let coast = null;
    if (layers.has('elevation')) {
      status('Loading elevation…');
      const grid = await MM.Sources.elevation(d, options('elevation'));
      d.heights = I.heightsRecord(d, await I.readHeights(d, grid, { signal }));
      I.applyLevels(d, I.levelsPlan(d, d.heights, { maxLevel: d.style.levels.length - 1 }).changes);
    }
    signal.throwIfAborted();
    if (layers.has('cover')) {
      status('Loading land cover…');
      const grid = await MM.Coverage.landCover(d, options('land cover'));
      d.landCover = I.coverRecord(d, await I.readCover(d, grid, { signal }));
      I.applyTerrain(d, I.terrainPlan(d, d.landCover).changes);
    }
    signal.throwIfAborted();
    if (layers.has('coast')) coast = await importCoast(d, coastSet, options, status);
    signal.throwIfAborted();
    if (!layers.has('rivers') && !layers.has('roads')) return coast;
    status('Loading OpenStreetMap data…');
    const kinds = MM.Osm.autoKinds(MM.Geo.metresPerHex(d)).filter(k =>
      layers.has(MM.Osm.TYPES[k].kind === 'road' ? 'roads' : 'rivers'));
    const data = await MM.Osm.riversRoads(d, { ...options('OpenStreetMap'), kinds });
    d.lines = L.linesRecord(d, await L.readLines(d, data, { signal }));
    if (layers.has('rivers')) L.applyRivers(d, L.riversPlan(d, d.lines), 'all');
    if (layers.has('roads')) L.applyRoads(d, L.roadsPlan(d, d.lines), false);
    return coast;
  }

  MM.newMapWizard = function (current, confirmReplacement, commit) {
    const paper = current.paper || MM.defaultPaper();
    let location;
    let created = false;
    let kind = MM.Kinds.of(current), source = 'blank', step = 1, job, image, seed = randomSeed();
    const world = () => source === 'world' || kind === 'campaign';
    const status = text => { $('Status').textContent = text; };
    const number = id => +$(id).value;
    const show = (id, on) => { $(id).parentElement.hidden = !on; };
    function randomSeed() { return Math.floor(Math.random() * 1e6); }
    $('Paper').replaceChildren(...Object.keys(MM.PAPERS).map(k => new Option(k, k)), new Option('Custom', 'custom'));
    $('Paper').value = paper.size;
    $('Orientation').selectedIndex = paper.landscape ? 0 : 1;
    $('Width').value = paper.w;
    $('Height').value = paper.h;
    $('Margin').value = paper.margin;
    let marginColour = paper.marginColor || '#ffffff';
    $('Colour').replaceChildren(MM.colourStrip('paper', marginColour, value => {
      marginColour = value;
      preview();
    }));
    $('Area').value = 4;
    $('Terrain').value = 1000;
    $('Hex').value = 25;
    $('Mph').value = 500;
    $('Grid').value = current.orient || 'pointy';
    $('Image').value = '';
    $('Show').checked = true;
    for (const input of $('Layers').querySelectorAll('input')) input.checked = input.defaultChecked;
    // the Shorelines settings: the World tab card's own (the same controls, remembered per browser)
    const coastPrefs = MM.CoastPanel ? MM.CoastPanel.prefs() : null, coastSet = MM.Coast.settings(coastPrefs || {});
    const coastBox = $('Coast'), coastCheck = $('Layers').querySelector('input[value=coast]');
    function coastRows() {
      coastBox.replaceChildren(coastBox.firstElementChild);
      if (!MM.CoastPanel) return;
      for (const f of MM.CoastPanel.fields(coastSet, (key, final) => {
        if (final && coastPrefs) { Object.assign(coastPrefs, coastSet); MM.CoastPanel.save(); }
      }, { campaign: kind === 'campaign' })) {
        const l = document.createElement('label');
        l.title = f.title;
        l.append(f.label, f.input);
        if (f.out) l.append(f.out);
        coastBox.append(l);
      }
    }
    const coastShown = () => { coastBox.hidden = !coastCheck.checked; };
    coastCheck.onchange = coastShown;

    function build() {
      const d = MM.newDoc({ size: $('Paper').value, landscape: !$('Orientation').selectedIndex,
        w: number('Width'), h: number('Height'), margin: number('Margin'), marginColor: marginColour });
      d.style = MM.Kinds.startStyle(kind, current.style, MM.Kinds.of(current));
      if (kind === 'area') MM.Areas.setup(d, { terrain: number('Area') });
      else if (kind === 'campaign') {
        d.kind = kind;
        // Hold the initial frame at 100 km. Zoom determines its final width.
        d.hexSize = d.width / (100 * Math.sqrt(3));
      } else {
        d.hexSize = number('Hex') * MM.PXMM / Math.sqrt(3);
        d.orient = $('Grid').value;
        if (source === 'random') MM.generateMap(d, seed);
      }
      return d;
    }
    function preview(first = false) {
      $('Margin').removeAttribute('max');
      const custom = $('Paper').value === 'custom';
      show('Width', custom); show('Height', custom);
      const fields = [...$('Fields').querySelectorAll('input[type=number]')];
      const invalid = fields.find(f => !f.parentElement.hidden && (!f.value || f.validity.rangeUnderflow || f.validity.rangeOverflow));
      $('Create').disabled = !!invalid || (source === 'trace' && !image);
      if (invalid) { status('Check ' + invalid.parentElement.textContent.toLowerCase() + '.'); return; }
      status('');
      const d = build(), p = d.paper;
      if (!custom) { $('Width').value = p.w; $('Height').value = p.h; }
      $('Margin').max = Math.min(p.w, p.h) / 2 - 5;
      if (number('Margin') > +$('Margin').max) {
        $('Create').disabled = true;
        status('Reduce the margin to fit the sheet.');
        return;
      }
      if (world()) {
        if (first) {
          const [lat, lon] = MM.Geo.valid(current.geo) ? MM.Geo.centre(current) : [45.57, 10.81];
          picker.open(d, null, location || { lat, lon, mph: kind === 'campaign' ? 1000 : 500 });
        } else picker.update(d);
        return;
      }
      const k = Math.min(900 / d.width, 660 / d.height, 1);
      const canvas = MM.renderMap(d, k);
      if (image && source === 'trace') {
        const c = canvas.getContext('2d'), f = Math.min(canvas.width / image.width, canvas.height / image.height);
        c.save(); c.resetTransform(); c.globalAlpha = 0.65;
        c.drawImage(image, (canvas.width - image.width * f) / 2, (canvas.height - image.height * f) / 2, image.width * f, image.height * f);
        c.restore();
      }
      const sheet = document.createElement('div');
      sheet.style.cssText = 'background:' + p.marginColor + ';aspect-ratio:' + p.w + '/' + p.h + ';width:min(100%, ' + (260 * p.w / p.h) + 'px)';
      canvas.style.width = (100 * (1 - 2 * p.margin / p.w)) + '%';
      sheet.append(canvas);
      $('Art').replaceChildren(sheet);
      const flat = d.orient === 'flat', across = Math.sqrt(3) * d.hexSize;
      const cols = Math.floor(d.width / (flat ? 1.5 * d.hexSize : across));
      const rows = Math.floor(d.height / (flat ? across : 1.5 * d.hexSize));
      $('Stats').textContent = p.w + ' × ' + p.h + ' mm' + (kind === 'hex' ? ' · About ' + cols + ' × ' + rows + ' hexes' : '');
    }

    function card(key, title, description) {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.choice = key;
      const art = document.createElement('span');
      art.className = 'newThumb ' + key;
      const label = document.createElement('strong'), detail = document.createElement('span');
      label.textContent = title;
      detail.textContent = description;
      b.append(art, label, detail);
      b.setAttribute('aria-pressed', key === (step === 1 ? kind : source));
      b.onclick = () => {
        if (step === 1) {
          if (key !== kind) { source = 'blank'; location = null; }
          kind = key;
        } else source = key;
        for (const other of $('Form').children) other.setAttribute('aria-pressed', other === b);
        steps();
      };
      $('Form').append(b);
    }
    function steps() {
      const names = ['Map type', 'Starting point', 'Settings'];
      if (kind === 'campaign') names.splice(1, 1);
      $('Steps').replaceChildren(...names.map((name, i) => {
        const li = document.createElement('li');
        li.textContent = (step === 3 || i < step - 1) && name !== 'Settings' ? '✓ ' + name : (i + 1) + '  ' + name;
        if (name === (step === 3 ? 'Settings' : names[step - 1])) li.setAttribute('aria-current', 'step');
        return li;
      }));
    }
    function page(next) {
      step = next;
      steps();
      status('');
      $('Form').replaceChildren();
      $('Form').hidden = step === 3;
      $('Settings').hidden = step !== 3;
      $('Path').textContent = step === 1 ? 'New map' : 'New map / ' + MM.Kinds.names[kind] +
        (step === 3 && kind !== 'campaign' ? ' / ' + starts[source][0] : '');
      $('Title').textContent = step === 1 ? 'Choose a map type' : step === 2 ? 'Choose a starting point' : world() ? 'Choose your map area' : 'Set up your map';
      $('Cancel').textContent = step === 1 ? 'Cancel' : step === 2 || kind === 'campaign' ? '← Map type' : '← Starting point';
      $('Create').disabled = false;
      $('Create').textContent = step === 3 ? 'Create map →' : 'Next →';
      if (step === 1) {
        for (const k in types) card(k, MM.Kinds.names[k], types[k]);
      } else if (step === 2) {
        for (const k of kind === 'hex' ? Object.keys(starts) : ['blank', 'trace']) card(k, ...starts[k]);
      } else {
        $('Location').hidden = !world();
        $('Preview').hidden = world();
        // a campaign map imports only its shorelines here (its network comes from the World tab)
        $('Layers').hidden = !world();
        for (const input of $('Layers').querySelectorAll('input')) input.parentElement.hidden = kind === 'campaign' && input.value !== 'coast';
        coastRows(); coastShown();
        $('GridLabel').hidden = kind !== 'hex';
        $('Roll').hidden = source !== 'random';
        show('Hex', kind === 'hex'); show('Grid', kind === 'hex');
        show('Mph', world() && kind === 'hex');
        show('Area', kind === 'area'); show('Terrain', kind === 'campaign');
        show('Image', source === 'trace');
        preview(true);
      }
      dialog.scrollTop = 0;
      ($('Form').querySelector('[aria-pressed=true]') || (world() ? $('Q') : $('Paper'))).focus({ preventScroll: true });
    }
    function busy(on) {
      $('Settings').inert = on;
      $('Create').disabled = on;
      $('Cancel').textContent = on ? 'Cancel import' : kind === 'campaign' ? '← Map type' : '← Starting point';
    }
    function cancel() {
      if (!job) return;
      if (world()) MM.analytics?.event('world-import-cancel', null, { kind });
      job.abort();
      job = null;
      busy(false);
      status('Cancelled. Your current map is unchanged.');
    }
    async function create() {
      if (job) return;
      job = new AbortController();
      const { signal } = job;
      busy(true);
      let coastRaw = null, layers;
      try {
        const d = build();
        if (world()) {
          const { lat, lon, mph } = picker.position();
          layers = new Set([...$('Layers').querySelectorAll('input:checked')].filter(f => !f.parentElement.hidden).map(f => f.value));
          if (kind === 'campaign') {
            MM.Campaign.setup(d, { lat, lon, widthKm: mph * d.width / (d.hexSize * Math.sqrt(3) * 1000), terrain: number('Terrain') });
            if (layers.has('coast')) coastRaw = await importCoast(d, { ...coastSet, align: 'natural' }, progress(signal, status), status);
          } else {
            d.geo = MM.Geo.locate(d, lat, lon, mph);
            coastRaw = await importGround(d, layers, signal, status, coastSet);
          }
        }
        signal.throwIfAborted();
        status('');
        if (!await confirmReplacement('Creating a new map')) return;
        signal.throwIfAborted();
        if (source === 'trace') {
          const file = $('Image').files[0], id = MM.uid();
          d.trace = { ...MM.Trace.defaults(), ...MM.Trace.fitPlacement(d, image.width, image.height),
            id, name: file.name, w: image.width, h: image.height, visible: true, locked: false };
          await MM.Trace.putBlob(id, file);
          signal.throwIfAborted();
        }
        dialog.close();
        // the World tab's Shorelines card can preview and apply other settings without reading again
        if (coastRaw && MM.CoastPanel) MM.CoastPanel.adopt(d, coastRaw);
        commit(d);
        created = true;
        for (const layer of ['elevation', 'cover', 'coast', 'rivers', 'roads']) {
          if (layers?.has(layer) && (kind !== 'campaign' || layer === 'coast')) MM.analytics?.event('world-import', d, { layer });
        }
        MM.analytics?.event('map-create', d, { source: world() ? 'world' : source, paper: d.paper.size, orientation: d.paper.w > d.paper.h ? 'landscape' : d.paper.w === d.paper.h ? 'square' : 'portrait' });
        if (image && source === 'trace') MM.analytics?.event('trace-load', d);
      } catch (error) {
        if (!signal.aborted) {
          if (world()) MM.analytics?.event('world-import-failed', null, { kind, layer: 'wizard' });
          const stage = $('Status').textContent.split('…')[0];
          status((stage || 'Map creation') + ' failed. ' + error.message + ' Check the settings and try again.');
          job.abort();
          job = null;
          busy(false);
        }
      } finally {
        if (!signal.aborted) { job = null; busy(false); }
      }
    }
    $('Fields').onchange = e => {
      if (e.target === $('Image') || e.target === $('Mph')) return;
      if (e.target === $('Orientation') && $('Paper').value === 'custom') {
        [$('Width').value, $('Height').value] = [$('Height').value, $('Width').value];
      }
      if (e.target === $('Width') || e.target === $('Height')) $('Orientation').selectedIndex = number('Width') >= number('Height') ? 0 : 1;
      preview();
    };
    $('Image').onchange = async () => {
      const file = $('Image').files[0];
      image?.close(); image = null;
      $('Create').disabled = true;
      if (!file) return;
      try {
        const bmp = await createImageBitmap(file);
        if (!dialog.open || $('Image').files[0] !== file || step !== 3) { bmp.close(); return; }
        image = bmp;
        preview();
      } catch { status('Choose a readable PNG, JPEG or WebP image.'); }
    };
    $('Roll').onclick = () => { seed = randomSeed(); preview(); };
    $('Cancel').onclick = () => {
      if (job) cancel();
      else if (step === 1) dialog.close();
      else {
        if (step === 3 && world()) location = picker.position();
        page(kind === 'campaign' ? 1 : step - 1);
      }
    };
    $('Create').onclick = () => step === 3 ? create() : page(kind === 'campaign' ? 3 : step + 1);
    $('Close').onclick = () => { cancel(); dialog.close(); };
    dialog.oncancel = e => { if (job) { e.preventDefault(); cancel(); } };
    dialog.onclose = () => {
      if (!created) MM.analytics?.event('wizard-exit', null, { kind, step });
      cancel(); image?.close(); $('Art').replaceChildren(); };
    dialog.showModal();
    page(1);
  };
})(window.MM);
