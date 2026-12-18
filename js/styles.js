/* The map style (Rivoli look). Colours and strengths are editable; sizes are fractions of the hex radius (S). */
(function () {
  const MM = window.MM;

  MM.DEFAULT_STYLE = {
    // paper & watercolour wash: washIntensity −1 = flat ground, 0 = the values below, +1 = rich glazes (washAmount,
    // washLum, bloom); paperAgeing −1 = fresh sheet, 0 = the values below, +1 = weathered (speckle, vignette). The base
    // keys stay so saved maps and style files read back unchanged; washScale is no longer on the form.
    wash: ['#dcc777', '#93b066'], washAmount: 0.6, washLum: 0.35, washScale: 600, bloom: 0.8, washIntensity: 0,
    grain: 1.1, speckle: 1.4, speckleColors: ['#b5772c', '#7d5a2a', '#2b241c'], vignette: 0.25, paperAgeing: 0,
    // elevation
    levels: ['#c4b977', '#abb06b', '#90a96b', '#7c9f74', '#6c9378', '#5d8673'],
    // hill outline (the woods' contour pipeline, see buildHillLevels in render.js): hillContour −1 = crisp per-hex
    // border, 0 = reference merged ridges, +1 = bold whole-hill polygon; hillSlope = the slope band's width inside the
    // outline (hex radii); slopeShading −1 = light airy slopes, 0 = default stipple, +1 = heavy dark stipple.
    // hillShape / hillSimplify / hillWobble (the old outline), levelSmooth / levelWarp (now only the ink look's ridges)
    // and slopeWidth are kept so saved maps and styles read back unchanged; the watercolour terrain no longer reads them.
    hillContour: 0, hillShape: 0.85, hillSimplify: 0.55, hillWobble: 0, hillSlope: 0.33,
    levelSmooth: 1.0, levelWarp: 0.45, edgeRough: 1.2,
    slopeColor: '#335f33', slopeWidth: 0.5, slopeShading: 0, slopeDensity: 1.0, slopeFalloff: 1.8,
    slopeDotSpacing: 0.036, slopeDotSize: 0.014,
    // woods: forestShape −1 = per-hex border (lightly smoothed), 0 = reference woodland look, +1 = geometric whole-forest
    forestColors: ['#2d6a3a', '#1d6c6a'], forestTint: '#6f9a5c', forestTintAmt: 0.3,
    forestDensity: 0.85, forestDotSpacing: 0.1, forestDotSize: 0.032, forestShape: 0, forestSmooth: 0.8, forestWarp: 0.35,
    // fields
    fieldColor: '#4c6c2f', fieldAlpha: 0.22,
    // field parcels (Field tool): tints yellow-green, light green, green, deep green; ink for dark and pale lines
    parcelTints: ['#d8c050', '#b4cc60', '#7aa848', '#5a9440'], parcelInk: '#2c4418', parcelPale: '#f6f2cf',
    parcelTint: 1, parcelTooth: 1,
    // marsh: mostly horizontal water dashes, a few small pools and reed tufts. Three centred controls (−1..+1, 0 = the
    // stored values below): marshShape −1 per-hex .. +1 geometric outline; marshWetness dry bog .. flooded fen (pools,
    // under-tint); marshVegetation sparse dashes .. dense reeds (dash strength and spacing, reed tufts).
    // marshSmooth / marshWarp (the old outline) are kept so saved maps and styles read back unchanged; nothing reads them.
    marshColor: '#24626e', marshTint: '#86a580', marshTintAmt: 0.35, marshReed: '#3d5a2a',
    marshAlpha: 0.75, marshSpacing: 0.075, marshPools: 0.35, marshTufts: 0.3, marshSmooth: 0.8, marshWarp: 0.3,
    marshShape: 0, marshWetness: 0, marshVegetation: 0,
    // water: lakes, big rivers and river lines share one look: even colour, soft edge; waterStreaks 0 = no flow streaks
    // waterShape −1 per-hex lake .. 0 smooth merged lake .. +1 geometric lake (the woods' outline pipeline); waterSmooth
    // and waterWarp are no longer read by this look (the operational look's own water still reads them)
    waterColor: '#1e8094', waterEdge: '#13324a', waterSmooth: 0.9, waterWarp: 0.25, waterShape: 0,
    waterStreaks: 0.35, waterStreak: '#eef6f2',
    // riverWidth only converts old maps' river widths; the river colours are kept for bridges and old files
    riverWidth: 0.48, riverFill: '#1f8296', riverEdge: '#162c40', riverOutline: '#5f9440',
    // fieldworks: parapet line, earth band, ditch ticks on the front (enemy) side
    // worksDetail −1..+1: clean linework .. 0 (the stored earth, ticks and wobble) .. rugged hand-drawn detail
    worksColor: '#3e3224', worksEarth: '#a88d58', worksEarthAlpha: 0.5, worksWidth: 1, worksTicks: 0.85, worksWobble: 1, worksDetail: 0, fortGround: '#e6dca6',
    // roads & villages
    roadColor: '#e8e4d0', railColor: '#2c2824', roadWidth: 0.085, roadAlpha: 0.88, roadClearance: 0.06,
    bridgeColor: '#cdb3a4', bridgeEdge: '#5b4038', bridgeStyle: 'stone',
    townRed: '#9a2d26', townDark: '#3a2b28', wallColor: '#5f605a', buildingScale: 1,
    // walled villages: grey stone ground inside, the lighter glacis round it, and the stone rampart's wash
    townStone: '#b1b2ab', townGlacis: '#d6d6ce', townRampart: '#9b9a90',
    // labels
    labelFont: 'Zilla Slab', labelWeight: 700, labelColor: '#1b1915', labelSize: 0.22, labelSpacing: 0.25, labelRot: 0, labelUpper: true,
    titleFont: 'Zilla Slab', subFont: 'Alegreya',
    // grid
    gridMode: 'ticks', gridColor: '#2c2c28', gridAlpha: 0.72, gridWidth: 0.026, gridTick: 0.4, gridHand: 0.6,
    // markers
    markerFill: '#f3f0e3', markerText: '#ada27a',
    // campaign maps (js/campaign.js): the points' dots (radius) and names (letter size), in mm on paper, and the pale
    // halo round the names
    netDot: 0.75, netKeyDot: 1.2, netLabel: 2.5, netKeyLabel: 3.4, netHalo: '#eee6c4',
    // area maps (js/areas.js): the borders use the grid's colour, opacity, weight and hand; areaGap leaves the corners
    // open (mm), and the areas' numbers (mm letter size) can be shown
    areaGap: 4.5, areaNumbers: true, areaNumberSize: 3.2,
    // Look: which renderer draws the map, a name in MM.LOOKS (see MM.defineLook below). The keys above are the
    // watercolour look's and the shared ones; every other look adds its own, under its prefix, when it registers.
    look: 'watercolour',
  };

  /* A style saved before the hill controls existed (it carries the old contour keys but no hillShape) opens close to
     how it looked: smooth curves, its contour wobble as Wobble. Works on the raw saved style, before defaults merge in. */
  MM.migrateHillStyle = function (st) {
    if (!st || st.hillShape != null || (st.levelWarp == null && st.levelSmooth == null)) return st;
    st.hillShape = 0;
    st.hillWobble = st.levelWarp ?? 0.45;
    return st;
  };

  /* Centred sliders (−100 … 0 … +100) for a style value `def` at 0, `min` at −100 and `max` at +100: each side is
     linear on its own span, so the default is always the middle of the slider. */
  MM.centredScale = function (def, min, max) {
    const span = (n) => (n < 0 ? def - min : max - def);
    return {
      toSlider: (v) => {
        const d = (Number.isFinite(v) ? v : def) - def, sp = span(d);
        return Math.max(-100, Math.min(100, Math.round(sp > 0 ? (100 * d) / sp : 0))) || 0;
      },
      fromSlider: (n) => (n ? def + (n / 100) * span(n) : def),
    };
  };

  /* Looks: the art styles a map can be drawn in (style.look). The map's content is the same in every look; a look
     only decides how it is drawn. Each look's renderer file registers it:
       MM.defineLook(name, {
         label, tip,          the Look button in Art style, and its tooltip
         render(doc, k, opt)  draws the whole map at scale k; returns a canvas doc.width*k × doc.height*k
         prefix,              the start of the look's own style keys ('op' → opWood, opRoad…); keys with another
                              look's prefix never touch this look's caches. None for watercolour: its keys are the base.
         defaults,            those keys' starting values, added to MM.DEFAULT_STYLE
         labelFont(st),       the font the look letters names in (picking campaign names on the map must match it)
         ignores,             shared style keys the look never reads; the Art style form hides their controls
         seasons,             true when the season colour presets apply
         drawsAreas,          true when render draws an area map's borders itself (MM._render.drawAreas, in its
                              own layer order); otherwise renderMap draws them on top of the finished map
         drawsNetwork,        true when render draws a campaign map's network itself (MM._render.drawNetwork, in its
                              own layer order); otherwise renderMap draws it on top of the finished map
         swatches(st),        returns { levels[6], terrain{clear,forest,field,water,marsh}, parcels[4] } for Edit chips
         kinds,               the kinds of map it can draw (js/kinds.js), when not all of them
         straightRoads(st),   true when roads are drawn as straight runs with rounded bends instead of smooth curves
       })
     Its settings go in the Art style panel as STYLE_UI items tagged with its name, inside the shared groups (js/app.js). Shared pieces of
     drawing (grid, markers, fieldworks, forts, town walls, campaign points) are in MM._render (js/render.js). */
  const defaultSwatches = (st) => ({
    levels: st.levels,
    terrain: { clear: st.levels[0], forest: st.forestColors[0], field: st.fieldColor, water: st.waterColor, marsh: st.marshColor },
    parcels: st.parcelTints,
  });
  MM.LOOKS = {};
  MM.defineLook = function (name, spec) {
    const look = Object.assign({ name, label: name, tip: '', prefix: null, defaults: {}, ignores: [], labelFont: (st) => st.labelFont, swatches: defaultSwatches, seasons: false }, spec);
    for (const key in look.defaults) if (!(key in MM.DEFAULT_STYLE)) MM.DEFAULT_STYLE[key] = JSON.parse(JSON.stringify(look.defaults[key]));
    MM.LOOKS[name] = look;
    return look;
  };
  // the look a style is drawn in; an unknown look (a map from a newer version) falls back to watercolour
  MM.lookOf = (style) => MM.LOOKS[style && style.look] || MM.LOOKS.watercolour;
  // the look whose own key this is (by prefix), or null for a base / shared key
  MM.lookOwning = function (key) {
    for (const name in MM.LOOKS) { const p = MM.LOOKS[name].prefix; if (p && key.startsWith(p) && key.length > p.length && key[p.length] === key[p.length].toUpperCase()) return name; }
    return null;
  };

  /* Colour presets (seasons). They only change colours; strengths, sizes and fonts stay as you set them. */
  const COLOUR_KEYS = ['wash', 'levels', 'slopeColor', 'forestColors', 'forestTint', 'fieldColor', 'parcelTints', 'parcelInk', 'parcelPale', 'marshColor', 'marshTint', 'marshReed', 'waterColor', 'waterEdge',
    'riverFill', 'riverEdge', 'riverOutline', 'roadColor', 'worksColor', 'worksEarth', 'fortGround', 'speckleColors'];
  const pick = (o) => Object.fromEntries(COLOUR_KEYS.map((k) => [k, o[k]]));
  MM.PALETTES = {
    spring: {
      label: 'Spring',
      wash: ['#e0da8a', '#8cc068'], levels: ['#cac97f', '#aac170', '#8fb96f', '#79ae78', '#68a07c', '#589377'],
      slopeColor: '#2e6b35', forestColors: ['#3c8b3c', '#2a8a72'], forestTint: '#86b56a', fieldColor: '#4c8a2b',
      parcelTints: ['#d8d060', '#a8d060', '#78b048', '#58a040'], parcelInk: '#2c4a18', parcelPale: '#f4f4d0',
      marshColor: '#22707a', marshTint: '#93b878', marshReed: '#3f6a2c',
      waterColor: '#2a93a7', waterEdge: '#15405a',
      riverFill: '#2a95a9', riverEdge: '#173a52', riverOutline: '#6ea94a', roadColor: '#eeebd8', worksColor: '#3e3424', worksEarth: '#a99a5c', fortGround: '#e8e2a6',
      speckleColors: ['#b98a3a', '#7d6a2a', '#2b2a1c'],
    },
    summer: Object.assign({ label: 'Summer' }, pick(MM.DEFAULT_STYLE)),
    autumn: {
      label: 'Autumn',
      // Austerlitz-like: blue-grey low ground broken by ochre washes, olive-brown heights, mixed rust and green woods
      wash: ['#c99f50', '#8a9990'], levels: ['#a8ab97', '#bea776', '#ab935e', '#988455', '#86774c', '#766c48'],
      slopeColor: '#55492c', forestColors: ['#8e4624', '#4c7d62'], forestTint: '#9c9466', fieldColor: '#6c5a2c',
      parcelTints: ['#c9a04a', '#b0a65a', '#8f8a4a', '#7a6a3a'], parcelInk: '#4a3a1c', parcelPale: '#f2e6c8',
      marshColor: '#2a5470', marshTint: '#9a9a78', marshReed: '#6a5326',
      waterColor: '#1c5a8c', waterEdge: '#0e3457',
      riverFill: '#245a93', riverEdge: '#163a6a', riverOutline: '#7f8a6a', roadColor: '#ece2d5', worksColor: '#3b2b20', worksEarth: '#a8875a', fortGround: '#dccb9c',
      speckleColors: ['#c0702a', '#94501f', '#2a221a'],
    },
    winter: {
      label: 'Winter',
      wash: ['#f0f0ea', '#c6d1d5'], levels: ['#e4e2d8', '#dadfd8', '#ced6d3', '#c2ccca', '#b5c2c2', '#a9b8ba'],
      slopeColor: '#5f727b', forestColors: ['#2c463a', '#3a564f'], forestTint: '#b5c3ba', fieldColor: '#868b82',
      parcelTints: ['#d8d4c4', '#c8ccc0', '#aab4ac', '#93a09a'], parcelInk: '#4a5250', parcelPale: '#ffffff',
      marshColor: '#5d7a88', marshTint: '#c9d3d2', marshReed: '#6b6a5a',
      waterColor: '#7ea2b2', waterEdge: '#3c5969',
      riverFill: '#84abba', riverEdge: '#395465', riverOutline: '#b3c5ca', roadColor: '#bfb3a0', worksColor: '#4a4540', worksEarth: '#9c9384', fortGround: '#f2f1ea',
      speckleColors: ['#8a8f94', '#5d646a', '#2b2a2a'],
    },
  };
  MM.DEFAULT_STYLE.palette = 'summer';

  MM.applyPalette = function (style, name) {
    const p = MM.PALETTES[name];
    for (const k of COLOUR_KEYS) style[k] = Array.isArray(p[k]) ? p[k].slice() : p[k];
    style.palette = name;
  };

  /* Returns the matching season preset key if every colour key matches it exactly, or null if customised. */
  const sameColour = (a, b) => {
    if (Array.isArray(b)) return Array.isArray(a) && a.length === b.length && b.every((v, i) => sameColour(a[i], v));
    return typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
  };
  MM.matchPalette = function (style) {
    if (!style) return null;
    for (const name in MM.PALETTES) {
      const p = MM.PALETTES[name];
      if (COLOUR_KEYS.every((k) => sameColour(style[k], p[k]))) return name;
    }
    return null;
  };

  MM.FONTS = ['Zilla Slab', 'Crimson Pro', 'Cormorant Garamond', 'Libre Baskerville', 'Oswald', 'Alegreya', 'Alegreya SC', 'IM Fell English SC', 'Patrick Hand SC', 'Architects Daughter', 'Georgia'];

  /* Paper: sizes in mm. Map units are pixels at 1x, MM.PXMM per mm (5 px/mm = 127 dpi at 1x). */
  MM.PXMM = 5;
  MM.PAPERS = { A5: [148, 210], A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189] };
  MM.defaultPaper = () => ({ size: 'A3', landscape: true, w: 420, h: 297, margin: 10, marginColor: '#ffffff' });
  // normalise p (fills w/h from a preset + orientation) and size the map area to the sheet minus margins
  MM.applyPaper = function (doc, p) {
    p = Object.assign(MM.defaultPaper(), p);
    if (MM.PAPERS[p.size]) {
      const [a, b] = MM.PAPERS[p.size];
      [p.w, p.h] = p.landscape ? [b, a] : [a, b];
    } else {
      p.size = 'custom';
      p.w = Math.max(20, +p.w || 0); p.h = Math.max(20, +p.h || 0);
      p.landscape = p.w >= p.h;
    }
    p.margin = Math.max(0, Math.min(+p.margin || 0, Math.min(p.w, p.h) / 2 - 5));
    doc.paper = p;
    doc.width = Math.round((p.w - 2 * p.margin) * MM.PXMM);
    doc.height = Math.round((p.h - 2 * p.margin) * MM.PXMM);
    return doc;
  };
  // maps saved before paper sizes existed: treat their pixel size as a custom sheet with no margin
  MM.paperFromSize = (doc) => ({ size: 'custom', w: +(doc.width / MM.PXMM).toFixed(1), h: +(doc.height / MM.PXMM).toFixed(1), margin: 0, marginColor: '#ffffff' });

  /* Slide everything drawn on the map by the whole-hex step sh = Hex.snapShift(): painted hexes move to new keys,
     every point and position moves by (sh.x, sh.y). Anything stored as a point pair ([x, y] in an array such as
     pts or flow) or as x/y numbers is moved, so new kinds of map objects come along without changes here. */
  const SHIFT_LISTS = ['parcels', 'roads', 'rivers', 'bigRivers', 'works', 'forts', 'towns', 'houses', 'crossings', 'labels', 'markers'];
  const isPt = (p) => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number';
  function shiftObj(o, dx, dy) {
    if (typeof o.x === 'number' && typeof o.y === 'number') { o.x += dx; o.y += dy; }
    for (const k in o) {
      const v = o[k];
      if (Array.isArray(v) && v.length && v.every(isPt)) for (const p of v) { p[0] += dx; p[1] += dy; }
      else if (Array.isArray(v) && v.length && v.every((a) => Array.isArray(a) && a.every(isPt))) for (const a of v) for (const p of a) { p[0] += dx; p[1] += dy; }
    }
  }
  MM.shiftContent = function (doc, sh) {
    if (!sh.q && !sh.r) return doc;
    const hexes = {};
    for (const key in doc.hexes) {
      const [q, r] = MM.Hex.parse(key);
      hexes[MM.Hex.key(q + sh.q, r + sh.r)] = doc.hexes[key];
    }
    doc.hexes = hexes;
    if (doc.layout && doc.layout.excluded) doc.layout.excluded = doc.layout.excluded.map((key) => { const [q, r] = MM.Hex.parse(key); return MM.Hex.key(q + sh.q, r + sh.r); }).sort(); // excluded hexes (js/layout.js) stay on their hexes
    for (const name of SHIFT_LISTS) for (const o of doc[name] || []) shiftObj(o, sh.x, sh.y);
    if (doc.trace) { doc.trace.x += sh.x; doc.trace.y += sh.y; }
    if (doc.geo) { doc.geo.x += sh.x; doc.geo.y += sh.y; } // the real-world ground stays under the drawing
    if (doc.network) { // a campaign map's points (js/campaign.js) and any moved by hand; their roads are in doc.roads
      for (const n of doc.network.nodes || []) shiftObj(n, sh.x, sh.y);
      const mv = (doc.network.edits || {}).moved || {};
      for (const id in mv) { mv[id][0] += sh.x; mv[id][1] += sh.y; }
    }
    if (doc.areas) for (const name of ['keys', 'corners', 'borders', 'list']) for (const o of doc.areas[name] || []) shiftObj(o, sh.x, sh.y); // an area map's areas (js/areas.js)
    if (doc.areas && MM.AreaTerrain) MM.AreaTerrain.shift(doc.areas, sh); // and the hexes painted by area preset (js/area-terrain.js)
    for (const lc of [doc.landCover, doc.heights]) { // land cover and heights by hex (js/import.js) move with the painted hexes
      if (!lc) continue;
      const moved = {};
      for (const key in lc.hexes) { const [q, r] = MM.Hex.parse(key); moved[MM.Hex.key(q + sh.q, r + sh.r)] = lc.hexes[key]; }
      lc.hexes = moved;
      if (lc.land) { const land = {}; for (const key in lc.land) { const [q, r] = MM.Hex.parse(key); land[MM.Hex.key(q + sh.q, r + sh.r)] = lc.land[key]; } lc.land = land; }
      lc.at.q += sh.q; lc.at.r += sh.r;
    }
    if (doc.coast) { // the imported shore (js/coast.js): its rings, its ground point x, y and the hexes it painted
      shiftObj(doc.coast, sh.x, sh.y);
      if (Array.isArray(doc.coast.painted)) doc.coast.painted = doc.coast.painted.map((key) => { const [q, r] = MM.Hex.parse(key); return MM.Hex.key(q + sh.q, r + sh.r); }).sort();
    }
    for (const rec of [doc.landCover, doc.heights, doc.lines, doc.coast]) if (rec && rec.area) rec.area = [rec.area[0] + sh.x, rec.area[1] + sh.y, rec.area[2] + sh.x, rec.area[3] + sh.y].map((v) => +v.toFixed(1));
    if (doc.lines) { // OSM lines (js/import-lines.js): flat x, y lists in map units
      for (const l of doc.lines.lines) for (let i = 0; i < l.p.length; i += 2) { l.p[i] = +(l.p[i] + sh.x).toFixed(1); l.p[i + 1] = +(l.p[i + 1] + sh.y).toFixed(1); }
      if (Array.isArray(doc.lines.roads)) for (const l of doc.lines.roads) for (let i = 0; i < l.p.length; i += 2) { l.p[i] = +(l.p[i] + sh.x).toFixed(1); l.p[i + 1] = +(l.p[i + 1] + sh.y).toFixed(1); }
      doc.lines.at.q += sh.q; doc.lines.at.r += sh.r;
    }
    const t = MM.Hex.texShift(doc);
    doc.texShift = { x: t.x + sh.x, y: t.y + sh.y, q: t.q + sh.q, r: t.r + sh.r };
    return doc;
  };

  MM.newDoc = function (paper) {
    const d = {
      version: 3,
      width: 2000, height: 1414,
      hexSize: 90, orient: 'pointy', gridOffset: { x: 0, y: 0 }, gridAnchor: true,
      seed: 1797,
      style: JSON.parse(JSON.stringify(MM.DEFAULT_STYLE)),
      hexes: {}, parcels: [], roads: [], rivers: [], bigRivers: [], works: [], forts: [], towns: [], houses: [], crossings: [], labels: [], markers: [],
    };
    return MM.applyPaper(d, paper || MM.defaultPaper());
  };

  /* Web fonts are only fetched once used, so request every weight up front. */
  MM.loadFonts = function () {
    const link = typeof document !== 'undefined' && document.getElementById('webFonts');
    const sheetReady = !link || link.dataset.loaded
      ? Promise.resolve()
      : new Promise(resolve => {
          link.addEventListener('load', resolve, { once: true });
          link.addEventListener('error', resolve, { once: true });
        });
    return sheetReady.then(() => {
      if (link && link.media === 'print' && link.dataset.loaded === '1') link.media = 'all';
      const jobs = [];
      for (const f of MM.FONTS) for (const w of [400, 500, 600, 700]) jobs.push(document.fonts.load(`${w} 24px "${f}"`).catch(() => null));
      for (const f of ['Crimson Pro', 'Alegreya', 'Cormorant Garamond', 'Libre Baskerville']) for (const w of [400, 500, 600]) jobs.push(document.fonts.load(`italic ${w} 24px "${f}"`).catch(() => null));
      for (const w of [400, 700]) jobs.push(document.fonts.load(`${w} 24px "PT Sans Narrow"`).catch(() => null));
      return Promise.all(jobs).then(() => document.fonts.ready);
    });
  };
})();
