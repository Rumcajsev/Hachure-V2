(function () {
  const M = window.MM,
    H = M.Hex;
  const {
    makeGrid,
    rasterHexes,
    shapeField,
    closeField,
    sampleF,
    contours,
    boxSmooth,
    waterLayer,
    addRun,
    gridKey,
    hexKey,
  } = M._renderKit;

  /* Caches, so an edit that leaves the terrain alone (towns, roads, rivers, crossings, works, forts, the grid, areas,
     markers, labels, the network) costs only the vector layers:
     - fieldCache: each terrain field (hill heights, field and marsh outlines with the ditches, the woods field) by the
       grid and the hexes it reads, one entry each;
     - baseCache: the terrain drawn at one size (paper, hills, fields, parcels, marsh, canopy) and the drawing state it
       left, keyed by everything it reads; two sizes at most, evicted canvases freed.
     opt.once (an export) reads the field cache but writes neither, and draws its terrain straight onto its own canvas. */
  const fieldCache = new Map(), baseCache = [];
  function cachedField(name, key, once, fn) {
    const c = fieldCache.get(name);
    if (c && c.key === key) return c.val;
    const val = fn();
    if (!once) fieldCache.set(name, { key, val });
    return val;
  }
  const STATE_KEYS = ['fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin', 'miterLimit', 'lineDashOffset', 'globalAlpha',
    'globalCompositeOperation', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'font', 'textAlign', 'textBaseline', 'direction',
    'letterSpacing', 'filter', 'shadowBlur', 'shadowColor', 'shadowOffsetX', 'shadowOffsetY'];
  function snapState(ctx) {
    const st = { dash: ctx.getLineDash(), m: ctx.getTransform() };
    for (const key of STATE_KEYS) st[key] = ctx[key];
    return st;
  }
  // the cached terrain, copied pixel for pixel, and the drawing state it left
  function blitBase(ctx, e) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(e.canvas, 0, 0);
    ctx.restore();
    for (const key of STATE_KEYS) if (ctx[key] !== e.state[key]) ctx[key] = e.state[key];
    ctx.setLineDash(e.state.dash);
    ctx.setTransform(e.state.m);
  }
  function baseGet(key) {
    const i = baseCache.findIndex((e) => e.key === key);
    if (i < 0) return null;
    const e = baseCache[i];
    baseCache.splice(i, 1);
    baseCache.push(e);
    return e;
  }
  function basePut(e) {
    baseCache.push(e);
    while (baseCache.length > 2) { const old = baseCache.shift(); old.canvas.width = old.canvas.height = 0; }
  }
  const OP_TERRAIN_STYLE = ['opGrain', 'opRelief', 'opCover', 'opDensity'];
  const OP_COLOUR_MAP = [
    ['opBands', 'bands'], ['opPaperTint', 'paperTint'], ['opWood', 'wood'], ['opLeaf', 'leaf'],
    ['opField', 'field'], ['opDitch', 'ditch'], ['opCrops', 'crops'],
    ['opMarsh', 'marsh'], ['opReed', 'reed'],
    ['opWater', 'water'], ['opBank', 'bank'],
    ['opRoad', 'road'], ['opLane', 'lane'], ['opTrack', 'track'], ['opRail', 'rail'], ['opVerge', 'verge'], ['opBridge', 'bridge'],
    ['opDot', 'dot'], ['opRim', 'rim'], ['opCity', 'city'], ['opRoof', 'roof'], ['opCityRoof', 'cityRoof'],
    ['opInk', 'ink'], ['opVillageInk', 'villageInk'], ['opHalo', 'halo'], ['opCoord', 'coord'],
  ];
  const OP_LEGACY_PRESETS = { low: 'summer', med: 'autumn', ard: 'winter' };

  M.operationalPresets = {
    spring: {
      name: 'Spring',
      note: 'Bright ivory paper, fresh leaf-green woods, turquoise water and crimson roads',
      bands: ['#f5f2e2', '#dde2bd', '#bfd09a', '#9eb87d', '#829f66', '#6a8653', '#556e43'],
      paperTint: '#f5f2e2',
      wood: '#96be6f',
      leaf: '#5c8745',
      field: '#dce9cf',
      ditch: '#8ac4b8',
      crops: ['#edf0c2', '#d7e9c0', '#bddba0', '#9ec585'],
      marsh: '#a9c2b2',
      reed: '#2c807c',
      water: '#15aad8',
      bank: '#0f435e',
      road: '#a62a34',
      lane: '#6e7267',
      track: '#5a5f54',
      rail: '#181915',
      verge: '#fffffa',
      bridge: '#ffffff',
      dot: '#fffdf0',
      rim: '#cfd4b6',
      city: '#bcc4a5',
      roof: '#53664c',
      cityRoof: '#2e3c2c',
      ink: '#141612',
      villageInk: '#565c52',
      halo: '#ffffff',
      coord: '#1a1e16',
    },
    summer: {
      name: 'Summer',
      note: 'Warm cream paper, olive woods, cyan water and burgundy roads',
      bands: ['#f1ead8', '#d4cba9', '#b3a77f', '#94875e', '#796e49', '#625a3c', '#504a32'],
      paperTint: '#f1ead8',
      wood: '#93a669',
      leaf: '#687749',
      field: '#d8dfca',
      ditch: '#9dc5bc',
      crops: ['#e8e2bb', '#d8dfc7', '#c5d5b3', '#acbf9c'],
      marsh: '#aab7a7',
      reed: '#448788',
      water: '#009ed5',
      bank: '#123b56',
      road: '#912832',
      lane: '#716e64',
      track: '#615e54',
      rail: '#191815',
      verge: '#fffdf5',
      bridge: '#fffefa',
      dot: '#fffbe7',
      rim: '#cdc6ac',
      city: '#beb495',
      roof: '#626b57',
      cityRoof: '#363d32',
      ink: '#141411',
      villageInk: '#5e5e5a',
      halo: '#ffffff',
      coord: '#1c1b15',
    },
    autumn: {
      name: 'Autumn',
      note: 'Cool stone paper, turning olive-and-rust woods, muted olive-grey hills and slate water',
      bands: ['#e3e3db', '#c9cbbd', '#aeb2a0', '#8f9482', '#737868', '#5c6153', '#484d41'],
      paperTint: '#e3e3db',
      wood: '#95936a',
      leaf: '#734b30',
      field: '#d2d8cc',
      ditch: '#8ea4a0',
      crops: ['#dfe0cd', '#d0d7ca', '#bcc6b9', '#a6b3a5'],
      marsh: '#a3b2ad',
      reed: '#3d656d',
      water: '#2c749c',
      bank: '#153b52',
      road: '#8f362c',
      lane: '#686a64',
      track: '#535650',
      rail: '#1b1c19',
      verge: '#f7f7f2',
      bridge: '#fafaf6',
      dot: '#f3e0b6',
      rim: '#c1c3b7',
      city: '#aeb1a4',
      roof: '#50554c',
      cityRoof: '#2e332d',
      ink: '#161714',
      villageInk: '#52554e',
      halo: '#f9f9f4',
      coord: '#1b1d18',
    },
    winter: {
      name: 'Winter',
      note: 'Mottled snow paper, cool blue-grey hills, spruce woods and terracotta roads',
      bands: ['#eaeff2', '#d1dbe0', '#b7c5cd', '#9aaeb8', '#7f95a1', '#677c88', '#526570'],
      paperTint: '#f8fcfd',
      wood: '#7f988a',
      leaf: '#3b5950',
      field: '#d8e5e6',
      ditch: '#94b7c2',
      crops: ['#e1e9e9', '#d2e0dc', '#bed0cb', '#a7bcb8'],
      marsh: '#b6cacb',
      reed: '#416f7d',
      water: '#5b94b5',
      bank: '#24495e',
      road: '#9e4234',
      lane: '#6d7273',
      track: '#555b5d',
      rail: '#181c1e',
      verge: '#ffffff',
      bridge: '#ffffff',
      dot: '#f3cf8d',
      rim: '#c6ced0',
      city: '#b2bcb9',
      roof: '#485452',
      cityRoof: '#2b3536',
      ink: '#15181a',
      villageInk: '#525a5d',
      halo: '#ffffff',
      coord: '#192124',
    },
  };

  M.operationalPresetName = function (name) {
    const key = OP_LEGACY_PRESETS[name] || name;
    return M.operationalPresets[key] ? key : 'summer';
  };

  M.applyOperationalPalette = function (style, name) {
    const key = M.operationalPresetName(name), p = M.operationalPresets[key];
    for (const [sKey, pKey] of OP_COLOUR_MAP) style[sKey] = Array.isArray(p[pKey]) ? p[pKey].slice() : p[pKey];
    style.opPreset = key;
    return style;
  };

  /* Returns the matching operational season key if every op* colour key matches it exactly, or null if customised. */
  const sameOpColour = (a, b) => {
    if (Array.isArray(b)) return Array.isArray(a) && a.length === b.length && b.every((v, i) => sameOpColour(a[i], v));
    return typeof a === 'string' && typeof b === 'string' && a.trim().toLowerCase() === b.trim().toLowerCase();
  };
  M.matchOperationalPalette = function (style) {
    if (!style) return null;
    for (const key in M.operationalPresets) {
      const p = M.operationalPresets[key];
      if (OP_COLOUR_MAP.every(([sKey, pKey]) => sameOpColour(style[sKey], p[pKey]))) return key;
    }
    return null;
  };

  M.operationalPalette = function (style) {
    const key = M.operationalPresetName(style && style.opPreset), base = M.operationalPresets[key], out = { name: base.name, note: base.note };
    for (const [sKey, pKey] of OP_COLOUR_MAP) {
      const v = style && style[sKey];
      out[pKey] = v != null ? v : base[pKey];
    }
    return out;
  };

  /* Legacy maps saved with regional opPreset ('low' / 'ard' / 'med') and no editable op* colour keys
     migrate to their matching season while keeping any custom colours on newer saves untouched. */
  M.migrateOperationalStyle = function (raw) {
    if (!raw || typeof raw !== 'object' || !raw.opPreset) return raw;
    const key = M.operationalPresetName(raw.opPreset), p = M.operationalPresets[key];
    if (key === raw.opPreset && OP_COLOUR_MAP.every(([sKey]) => sKey in raw)) return raw;
    const out = Object.assign({}, raw, { opPreset: key });
    for (const [sKey, pKey] of OP_COLOUR_MAP) {
      if (!(sKey in out)) out[sKey] = Array.isArray(p[pKey]) ? p[pKey].slice() : p[pKey];
    }
    return out;
  };
  M.operationalExample = function () {
    const d = M.newDoc(),
      S = 96;
    Object.assign(d, { hexSize: S, orient: 'flat', seed: 382 });
    Object.assign(d.style, {
      look: 'operational',
      gridMode: 'lines',
      gridWidth: 0.015,
      gridAlpha: 0.72,
      gridHand: 0,
      gridColor: '#443e34',
      labelSize: 0.305,
      labelUpper: false,
      labelWeight: 600,
      roadWidth: 0.065,
      buildingScale: 0.56,
    });
    const at = (q, row) => H.center(q, row - Math.floor(q / 2), d);
    for (const [q, r] of H.cover(d, 2)) {
      const [x, y] = H.center(q, r, d),
        row = r + Math.floor(q / 2);
      const hill = (a, b, w, h, k) => k * (1 - Math.hypot((x - a) / w, (y - b + 0.35 * (x - a)) / h));
      const e = Math.max(
        0,
        Math.round(
          Math.max(
            hill(1640, 1010, 570, 410, 5.25),
            hill(1380, 1250, 400, 320, 3.8),
            hill(1620, 110, 550, 340, 3.4),
            hill(275, 245, 470, 320, 2.4),
          ),
        ),
      );
      let t;
      if (
        [
          '0,1',
          '1,0',
          '1,1',
          '2,1',
          '2,2',
          '3,1',
          '3,0',
          '4,0',
          '4,3',
          '3,4',
          '4,4',
          '0,4',
          '0,5',
          '7,0',
          '8,0',
          '8,1',
          '9,1',
          '10,2',
          '11,1',
          '11,2',
          '12,1',
          '12,2',
          '13,2',
          '9,4',
          '10,4',
          '12,6',
          '13,5',
          '13,6',
          '7,7',
          '6,7',
          '1,7',
        ].includes([q, row].join())
      )
        t = 'forest';
      if ((q === 5 || q === 4) && row >= 6) t = 'marsh';
      if ((q === 2 || q === 1) && [4, 5].includes(row)) t = 'field';
      if (t || e) d.hexes[H.key(q, r)] = { t, e };
    }
    function town(q, r, name, count, dx, dy) {
      const [x, y] = at(q, r);
      d.towns.push(M.makeTown(d, x, y, name, { count, seed: q * 103 + r, labelDx: dx, labelDy: dy, spread: 0.88 }));
      return [x, y];
    }
    const a = town(6, 3, 'VALMONT', 58, 122, -100),
      b = town(2, 3, 'Berchem', 19, -48, -80),
      c = town(10, 3, 'Rosières', 21, 15, -58),
      f = town(4, 1, 'Laar', 5, 30, -42),
      j = town(2, 6, 'Osterbeek', 8, 25, 48),
      l = town(7, 5, 'Bellen', 6, 58, 40),
      n = town(12, 4, 'Montel', 6, 30, 50),
      m = town(7, 1, 'Esne', 5, 28, -42);
    const add = (arr, pts, props) => arr.push({ id: M.uid(), pts, ...props });
    add(
      d.rivers,
      [
        [920, -30],
        [863, 83],
        [893, 158],
        [860, 270],
        [883, 366],
        [818, 484],
        [861, 583],
        [839, 656],
        [864, 748],
        [823, 822],
        [795, 948],
        [830, 1050],
        [786, 1162],
        [834, 1250],
        [810, 1340],
        [724, 1470],
      ],
      { size: 0.088 },
    );
    add(
      d.rivers,
      [
        [2070, 664],
        [1850, 695],
        [1690, 666],
        [1565, 694],
        [1450, 650],
        [1320, 706],
        [1190, 738],
        [1100, 803],
        [1003, 779],
        [864, 748],
      ],
      { size: 0.034 },
    );
    const road = (cls, ...pts) => add(d.roads, pts, { cls, w: cls === 'main' ? 1.5 : cls === 'track' ? 0.55 : 1 });
    road('main', [-50, 727], at(1, 3), b, [520, 557], [759, 582], a);
    road('main', a, [1180, 554], c, [1750, 527], [2050, 550]);
    road('main', [350, -50], f, [765, 399], a);
    road('main', a, at(7, 3), [1130, 800], l, at(8, 6), [1340, 1450]);
    road('road', [-50, 220], at(1, 1), b, at(3, 4), j, [215, 1450]);
    road('road', f, [822, 277], m, [1260, 260], [1420, 55], [1435, -30]);
    road('road', m, at(8, 2), c, n, [2080, 984]);
    road('road', [-30, 1060], j, [664, 1020], l, [1335, 897], [1530, 807], n);
    road('track', b, [558, 420], f, [720, -40]);
    road('track', at(3, 4), [721, 824], [845, 772], at(7, 3));
    road('track', c, [1550, 383], at(11, 1), [1960, 135], [2060, 130]);
    road('track', n, [1735, 932], [1710, 1108], [1530, 1220], [1598, 1460]);
    road('track', j, [512, 1200], [673, 1230], [720, 1420]);
    for (const [text, x, y, rot, color] of [
      ['Rivière de Lys', 901, 1140, -90, '#0052aa'],
      ['Bois de Vaux', 1775, 309, -19, '#28341e'],
      ['Mont Brun', 1680, 1100, 0, '#2d281c'],
    ])
      d.labels.push({ id: M.uid(), text, x, y, rot, color, size: 24, spacing: 1.5, italic: true, weight: 500 });
    return d;
  };
  // Keep the supplied two-colour print continuous across neighbouring hexes.
  let canopyTile, canopyColours;
  function canopyPattern(ctx, doc, palette) {
    const colours = palette.wood + palette.leaf;
    if (canopyColours !== colours) {
      const { width, height, bits } = M.forestMask;
      const mask = atob(bits);
      const tile = document.createElement('canvas');
      tile.width = width;
      tile.height = height;
      const c = tile.getContext('2d'), pixels = c.createImageData(width, height);
      const rgb = [palette.wood, palette.leaf].map(hex => parseInt(hex.slice(1), 16));
      for (let i = 0; i < width * height; i++) {
        const colour = rgb[(mask.charCodeAt(i >> 3) >> (i & 7)) & 1];
        pixels.data[4 * i] = colour >> 16;
        pixels.data[4 * i + 1] = (colour >> 8) & 255;
        pixels.data[4 * i + 2] = colour & 255;
        pixels.data[4 * i + 3] = 255;
      }
      c.putImageData(pixels, 0, 0);
      canopyTile = tile;
      canopyColours = colours;
    }
    const pattern = ctx.createPattern(canopyTile, 'repeat');
    const shift = H.texShift(doc);
    const scale = M.Kinds.markScale(doc) / (290 * Math.sqrt(Math.max(0.15, doc.style.opDensity)));
    pattern.setTransform(new DOMMatrix().translate(shift.x, shift.y).scale(scale));
    return pattern;
  }

  // Shallow lobes break up the rim of a crown at print scale. Generate
  // the silhouettes once, independent of the map seed and texture density.
  let crownShapes;
  function makeCrowns() {
    const random = M.rng(865);
    return Array.from({ length: 32 }, () => {
      const path = new Path2D(), lobes = 7 + Math.floor(random() * 6);
      const phase = random() * Math.PI * 2;
      const angle = 2 * Math.PI / lobes;
      path.moveTo(0.8 * Math.cos(phase), 0.8 * Math.sin(phase));
      for (let j = 1; j <= lobes; j++) {
        const a = phase + angle * j, b = a - angle / 2;
        const r = j === lobes ? 0.8 : 0.66 + random() * 0.29;
        const tip = 1.02 + random() * 0.42;
        path.quadraticCurveTo(tip * Math.cos(b), tip * Math.sin(b), r * Math.cos(a), r * Math.sin(a));
      }
      path.closePath();
      return path;
    });
  }

  function drawCanopy(ctx, doc, g, woods, palette) {
    const MS = M.Kinds.markScale(doc), random = M.rng(doc.seed + 729);
    const shapeRandom = M.rng(doc.seed + 730);
    const threshold = 0.77 + (1 - doc.style.opCover) * 0.50;
    const base = new Path2D();
    closeField(doc, g, woods);
    for (const loop of contours(woods, g, threshold, 4)) {
      addRun(base, loop);
      base.closePath();
    }
    ctx.save();
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = canopyPattern(ctx, doc, palette);
    ctx.fill(base, 'evenodd');
    // Scallop the boundary and scatter a few outlying clumps. Density
    // controls the printed crown size independently of this silhouette.
    const step = Math.max(MS * 0.17, Math.sqrt(doc.width * doc.height / 450000));
    crownShapes ||= makeCrowns();
    const edge = new Path2D(), transform = new DOMMatrix();
    for (let row = -1; row * step < doc.height + step; row++) {
      for (let col = -1; col * step < doc.width + step; col++) {
        const x = (col + (row & 1) * 0.5 + random() * 0.81) * step;
        const y = (row + random() * 0.81) * step;
        const radius = MS * (0.071 + random() * 0.091);
        const value = sampleF(woods, g, x, y);
        const outlier = random() < 0.065;
        const shape = crownShapes[Math.floor(shapeRandom() * crownShapes.length)];
        if (value > threshold + 0.23 || (value < threshold && !(value > threshold - 0.26 && outlier))) continue;
        transform.a = transform.d = radius;
        transform.e = x;
        transform.f = y;
        edge.addPath(shape, transform);
      }
    }
    ctx.fill(edge);
    ctx.restore();
  }

  // Each pair of neighbouring blocks shares its corner coordinates. Subdivide
  // opposite edges together so every ditch terminates on another ditch.
  function polderDitches(doc) {
    const S = M.Kinds.markScale(doc), shift = H.texShift(doc), size = S * 0.87;
    const blocks = new Set(), ditches = new Path2D();
    // Work in a skewed grid anchored to the map, visiting only painted areas.
    for (const key in doc.hexes) {
      if (doc.hexes[key].t !== 'field') continue;
      const [x, y] = H.center(...H.parse(key), doc);
      const u = (x - shift.x) / size - (y - shift.y) / size * 0.29;
      const v = (y - shift.y) / size + u * 0.22;
      for (let j = Math.floor(v) - 2; j <= v + 1.5; j++)
        for (let i = Math.floor(u) - 2; i <= u + 1.5; i++) blocks.add(H.key(i, j));
    }
    function corner(i, j) {
      const rnd = M.rng(M.hashStr(H.key(i, j)) ^ doc.seed);
      const u = i + (rnd() - 0.5) * 0.46, v = j + (rnd() - 0.5) * 0.46;
      const y = v - 0.22 * u;
      return [shift.x + size * (u + 0.29 * y), shift.y + size * y];
    }
    const between = (a, b, t) => [M.lerp(a[0], b[0], t), M.lerp(a[1], b[1], t)];
    function segment(a, b) {
      ditches.moveTo(...a);
      ditches.lineTo(...b);
    }
    for (const key of blocks) {
      const [i, j] = H.parse(key), rnd = M.rng(M.hashStr(key) ^ (doc.seed + 45));
      const corners = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
      segment(corners[0], corners[1]);
      segment(corners[0], corners[3]);
      if (rnd() < 0.5) corners.push(corners.shift());
      const [a, b, c, d] = corners;
      const count = 3 + Math.floor(rnd() * 4);
      let left = a, right = d;
      for (let k = 1; k <= count; k++) {
        const t = k === count ? 1 : (k + (rnd() - 0.5) * 0.48) / count;
        const nextL = between(a, b, t), nextR = between(d, c, t);
        if (k < count) segment(nextL, nextR);
        if (rnd() < 0.68) {
          const cross = 0.26 + rnd() * 0.48;
          segment(between(left, right, cross), between(nextL, nextR, cross));
        }
        left = nextL;
        right = nextR;
      }
    }
    return ditches;
  }

  // Hand-drawn plots retain their own corners, tint and row settings.
  function cultivatedFields(ctx, doc, palette) {
    const S = doc.hexSize;
    for (const parcel of doc.parcels || []) {
      if (!parcel.pts || parcel.pts.length < 3) continue;
      const outline = new Path2D();
      addRun(outline, parcel.pts);
      outline.closePath();
      const tint = M.PARCEL_TINTS.indexOf(parcel.tint);
      ctx.save();
      if (tint >= 0) {
        const strength = parcel.tintStrength ?? 1;
        ctx.globalAlpha = M.clamp01(strength);
        ctx.fillStyle = palette.crops[tint];
        ctx.fill(outline);
        if (strength > 1) {
          ctx.globalAlpha = M.clamp01(strength - 1) * 0.35;
          ctx.fillStyle = palette.wood;
          ctx.fill(outline);
        }
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = palette.ditch;
      ctx.lineWidth = S * 0.021;
      ctx.stroke(outline);
      const { texture, strength = 0.5, angle = 0 } = parcel;
      const thickness = Math.max(0.3, Math.min(4, parcel.thickness ?? 0.6));
      if (texture && texture !== 'none' && strength > 0) {
        ctx.clip(outline);
        const [cx, cy] = parcel.pts[0];
        let radius = 0;
        for (const [x, y] of parcel.pts) radius = Math.max(radius, Math.hypot(x - cx, y - cy));
        ctx.translate(cx, cy);
        ctx.rotate(angle * Math.PI / 180);
        ctx.globalAlpha = strength;
        ctx.strokeStyle = texture === 'pale' ? palette.bands[0] : palette.ditch;
        ctx.lineWidth = S * thickness / 36;
        ctx.fillStyle = palette.leaf;
        const spacing = S * (0.12 + thickness * 0.06);
        ctx.beginPath();
        for (let v = -radius; v <= radius; v += spacing) {
          if (texture === 'orchard') {
            const r = S * (0.018 + thickness * 0.02);
            for (let u = -radius; u <= radius; u += spacing) {
              ctx.moveTo(u + r, v);
              ctx.arc(u, v, r, 0, Math.PI * 2);
            }
          } else {
            ctx.moveTo(-radius, v);
            ctx.lineTo(radius, v);
            if (texture === 'cross') {
              ctx.moveTo(v, -radius);
              ctx.lineTo(v, radius);
            }
          }
        }
        if (texture === 'orchard') ctx.fill();
        else ctx.stroke();
      }
      ctx.restore();
    }
  }

  // A continuous engraved pattern, measured in units of 1/70 of a hex radius.
  // Leave the fans intact when the pattern crosses a tile boundary.
  const wetWidth = 164, wetHeight = 82;
  function marshMarks() {
    const marks = new Path2D();
    function dash(x, y, width) {
      marks.moveTo(x - width / 2, y);
      marks.lineTo(x + width / 2, y);
    }
    function fan(x, y, blades) {
      const wide = blades === 5;
      dash(x, y, wide ? 16 : 12);
      dash(x, y + 2.5, wide ? 9 : 6);
      for (let j = 0; j < blades; j++) {
        const t = 2 * j / (blades - 1) - 1;
        marks.moveTo(x + 2.7 * t, y);
        marks.quadraticCurveTo(x + 3.6 * t, y - 4.5, x + 5.8 * t, y - 8.7 + 3 * t * t);
      }
    }
    // Alternate small rushes and broad clumps between the ripple marks.
    for (const [x, y] of [[15, 16], [89, 46], [119, 17], [151, 68], [48, 69]])
      fan(x, y, 3);
    for (const [x, y] of [[57, 21], [149, 23], [32, 45], [72, 72], [116, 58]])
      fan(x, y, 5);
    // Each row lists centre/length pairs. Stagger the short and long marks
    // so the water doesn't read as parallel rules or a drainage grid.
    const ripples = [
      [3,  7, 5, 28, 19, 51, 10, 89, 11, 104, 3, 132, 18, 152, 5],
      [10, 35, 10, 75, 4, 88, 10, 102, 5, 135, 6, 160, 4],
      [17, 29, 5, 40, 4, 79, 10, 96, 11],
      [24, 9, 15, 33, 11, 92, 3, 106, 6, 123, 10],
      [30,  3, 4, 17, 3, 45, 10, 68, 19, 99, 10, 117, 5, 138, 11, 155, 4],
      [37,  9, 12, 49, 5, 67, 10, 108, 5, 126, 4, 148, 19],
      [44, 13, 5, 56, 18, 72, 3, 106, 10, 127, 5, 142, 10, 158, 3],
      [51,  6, 10, 46, 5, 61, 10, 81, 3, 96, 10, 139, 5, 155, 12],
      [58, 18, 19, 37, 5, 62, 5, 88, 12, 135, 4],
      [65,  9, 10, 26, 4, 90, 3, 101, 6, 125, 12],
      [72,  4, 5, 23, 16, 95, 10, 112, 5, 129, 10],
      [78, 13, 4, 37, 11, 54, 4, 83, 5, 105, 3, 121, 10, 143, 17],
    ];
    for (const [y, ...row] of ripples)
      for (let i = 0; i < row.length; i += 2) dash(row[i], y, row[i + 1]);
    return marks;
  }

  function drawMarsh(ctx, doc, cells, colour) {
    const S = M.Kinds.markScale(doc), unit = S / 70, shift = H.texShift(doc);
    const w = wetWidth * unit, h = wetHeight * unit;
    const marks = marshMarks(), visited = new Set();
    const pad = S * 1.1;
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.22;
    ctx.lineCap = 'butt';
    // Draw only tiles touched by marsh hexes, once per tile. The surrounding
    // clip follows the wetland outline, including any dry islands within it.
    for (const [x, y, hex] of cells) {
      if (hex.t !== 'marsh') continue;
      const v = y - shift.y;
      for (let j = Math.floor((v - pad) / h); j <= (v + pad) / h; j++) {
        const offset = shift.x + (j & 1) * w * 0.37;
        const u = x - offset;
        for (let i = Math.floor((u - pad) / w); i <= (u + pad) / w; i++) {
          const key = H.key(i, j);
          if (visited.has(key)) continue;
          visited.add(key);
          ctx.save();
          ctx.translate(offset + i * w, shift.y + j * h);
          ctx.scale(unit, unit);
          ctx.stroke(marks);
          ctx.restore();
        }
      }
    }
  }

  // Keep the printed elevation bands distinct while lighting a smoother
  // version of the same terrain. Coordinates stay in map units at export.
  function hillHeights(doc, g, high) {
    const { gw, gh } = g, S = doc.hexSize;
    const heights = new Float32Array(gw * gh);
    for (let z = 1; z <= high; z++) {
      const field = rasterHexes(doc, g, h => h.e >= z);
      if (!field) break;
      // Use the same displacement at every level so stacked edges stay nested.
      shapeField(doc, g, field, S * 0.34, 0.25, doc.seed + 15);
      const edge = z === 1 ? 0.58 : 0.64;
      for (let i = 0; i < heights.length; i++)
        heights[i] += M.smooth(edge - 0.055, edge + 0.055, field[i]);
    }
    return heights;
  }
  function drawHills(ctx, doc, g, bands, heights) {
    const { gw, gh, step, ox, oy } = g, S = doc.hexSize;
    const contrast = doc.style.opRelief;
    const slopes = contrast ? M.blur(heights.slice(), gw, gh, S * 0.34 / step) : null;
    const shift = H.texShift(doc), texture = new M.Perlin(doc.seed + 623);
    const colours = bands.map(hex => M.hexToRgb(hex).map(v => 255 * v));
    const canvas = document.createElement('canvas');
    canvas.width = gw;
    canvas.height = gh;
    const layer = canvas.getContext('2d'), pixels = layer.createImageData(gw, gh);
    const gradient = S / (2 * step);
    for (let y = 1; y < gh - 1; y++) {
      for (let x = 1, i = y * gw + 1; x < gw - 1; x++, i++) {
        const height = Math.min(heights[i], colours.length - 1);
        if (!height) continue;
        const level = Math.floor(height);
        const lower = colours[level], upper = colours[level + 1] || lower;
        let light = 0;
        if (slopes) {
          // North-west light with a soft shadow at the foot of higher ridges.
          const dx = (slopes[i + 1] - slopes[i - 1]) * gradient;
          const dy = (slopes[i + gw] - slopes[i - gw]) * gradient;
          const facing = (0.6 * dx + 0.8 * dy) / Math.sqrt(1 + dx * dx + dy * dy);
          const u = (ox + x * step - shift.x) / S, v = (oy + y * step - shift.y) / S;
          const mottling = texture.fbm(u * 3, v * 3, 3);
          light = contrast * (19 * facing - 13 * Math.max(0, slopes[i] - heights[i]) + 17 * mottling);
        }
        for (let c = 0; c < 3; c++)
          pixels.data[i * 4 + c] = M.lerp(lower[c], upper[c], height - level) + light * Math.min(1, height);
        pixels.data[i * 4 + 3] = 255;
      }
    }
    layer.putImageData(pixels, 0, 0);
    ctx.drawImage(canvas, ox, oy, gw * step, gh * step);
    canvas.width = canvas.height = 0;
  }

  /* The Shoreline slider (opShoreline −1 … 0 … +1) over the saved lake smoothing and bank variation:
     0 keeps opLakeSmooth/opShore exactly, −1 tightens to crisp geometric banks, +1 softens to irregular ones. */
  function opShoreParams(st) {
    const smooth0 = Number.isFinite(st.opLakeSmooth) ? st.opLakeSmooth : 0.75;
    const warp0 = Number.isFinite(st.opShore) ? st.opShore : 0.46;
    const t = Math.max(-1, Math.min(1, Number(st.opShoreline) || 0));
    if (t < 0) return { smooth: M.lerp(smooth0, smooth0 * 0.2, -t), warp: M.lerp(warp0, warp0 * 0.12, -t) };
    return { smooth: M.lerp(smooth0, Math.min(1.4, smooth0 * 1.8), t), warp: M.lerp(warp0, Math.min(0.85, warp0 * 1.74), t) };
  }
  M.opShoreParams = opShoreParams;

  // Paint all banks before any blue ink, leaving confluences and lake mouths open.
  // Keep the channels as vector paths so narrow brooks survive at print scale.
  function drawWaterways(ctx, doc, dense, palette) {
    const S = M.Kinds.markScale(doc);
    // waterLayer's cache keys on waterSmooth/waterWarp, so moving the Shoreline slider redraws the lakes
    const { smooth, warp } = opShoreParams(doc.style);
    const lakes = waterLayer({
      ...doc, rivers: [],
      style: { ...doc.style, waterSmooth: smooth, waterWarp: warp }
    }, { rivers: [] }).fill;
    const runs = [];
    for (const { ref, pts, widths } of dense.rivers) {
      // Coalesce the constant-width part of a river into one stroke. Only
      // tapering ends need short runs with progressively changing widths.
      for (let i = 0; i + 1 < pts.length;) {
        const width = (widths[i] + widths[i + 1]) / 2;
        const path = new Path2D();
        path.moveTo(...pts[i]);
        do {
          path.lineTo(...pts[++i]);
        } while (i + 1 < pts.length && widths[i] === width && widths[i + 1] === width);
        if (width > 0) runs.push({ path, width, canal: ref.canal });
      }
    }
    ctx.save();
    ctx.miterLimit = 2;
    ctx.strokeStyle = palette.bank;
    ctx.lineWidth = S * 0.035;
    ctx.stroke(lakes);
    for (const { path, width, canal } of runs) {
      const bank = S * (canal ? 0.016 : 0.018 * M.smooth(0.08, 0.21, width / S));
      if (!bank) continue;
      ctx.lineJoin = canal ? 'miter' : 'round';
      ctx.lineWidth = width + 2 * Math.min(bank, width * 0.2);
      ctx.stroke(path);
    }
    ctx.fillStyle = ctx.strokeStyle = palette.water;
    ctx.fill(lakes, 'evenodd');
    for (const { path, width, canal } of runs) {
      ctx.lineJoin = canal ? 'miter' : 'round';
      ctx.lineWidth = width;
      ctx.stroke(path);
    }
    ctx.restore();
  }

  // Seamless periodic 2D value noise for subtle ground mottling (e.g. winter snow drifts).
  function tileNoise(n, period, random) {
    const g = Float32Array.from({ length: period * period }, () => random() * 2 - 1);
    const out = new Float32Array(n * n);
    for (let y = 0; y < n; y++) {
      const fy = (y * period) / n, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
      const y1 = (y0 + 1) % period, r0 = y0 * period, r1 = y1 * period;
      for (let x = 0; x < n; x++) {
        const fx = (x * period) / n, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
        const x1 = (x0 + 1) % period;
        const a = g[r0 + x0] + (g[r0 + x1] - g[r0 + x0]) * sx;
        const b = g[r1 + x0] + (g[r1 + x1] - g[r1 + x0]) * sx;
        out[y * n + x] = a + (b - a) * sy;
      }
    }
    return out;
  }

  // Print the terrain over an opaque sheet. Small, balanced changes to the
  // paper colour keep the open ground light without speckling the ink; when
  // paperTint differs from paper, multi-scale periodic mottling adds soft
  // surface variation (such as windblown snow on Winter maps).
  let paperTile, paperKey;
  function drawPaper(ctx, doc, colour, tint) {
    const grain = doc.style.opGrain;
    if (!grain) {
      ctx.fillStyle = colour;
      ctx.fillRect(0, 0, doc.width, doc.height);
      return;
    }
    const key = [colour, tint || colour, grain, doc.seed].join('/');
    if (key !== paperKey) {
      const n = 512, random = M.rng(doc.seed + 1782);
      const tile = document.createElement('canvas');
      tile.width = tile.height = n;
      const c = tile.getContext('2d'), pixels = c.createImageData(n, n);
      const [r, g, b] = M.hexToRgb(colour).map(v => 255 * v);
      const [tr, tg, tb] = M.hexToRgb(tint || colour).map(v => 255 * v);
      const dr = tr - r, dg = tg - g, db = tb - b;
      const hasMottle = Math.abs(dr) + Math.abs(dg) + Math.abs(db) > 0.5;
      let mottle = null;
      if (hasMottle) {
        const mRng = M.rng(doc.seed + 3911);
        // Tight 1-2 px frosty stipple plus fine 2-4 px snow micro-clumps (no broad cloudy blotches).
        const raw = Float32Array.from({ length: n * n }, () => (mRng() + mRng() - 1));
        const clump = tileNoise(n, 176, mRng), drift = tileNoise(n, 72, mRng);
        mottle = new Float32Array(n * n);
        const scale = Math.min(1.6, grain);
        for (let y = 0; y < n; y++) {
          const row = y * n, up = ((y + n - 1) % n) * n, dn = ((y + 1) % n) * n;
          for (let x = 0; x < n; x++) {
            const xl = (x + n - 1) % n, xr = (x + 1) % n, i = row + x;
            const stipple = 0.56 * raw[i]
              + 0.09 * (raw[row + xl] + raw[row + xr] + raw[up + x] + raw[dn + x])
              + 0.02 * (raw[up + xl] + raw[up + xr] + raw[dn + xl] + raw[dn + xr]);
            const v = 1.45 * stipple + 1.15 * clump[i] + 0.28 * drift[i];
            mottle[i] = Math.max(-1.6, Math.min(1.6, scale * v));
          }
        }
      }
      const noise = Float32Array.from({ length: n * n }, () => random() - 0.5);
      // Average neighbouring samples into short fibres, wrapping both axes.
      // Keep the default subtle and reserve coarser grain for the upper range.
      const strength = 0.6 * grain + 2.2 * Math.max(0, grain - 1);
      for (let y = 0; y < n; y++) {
        const row = y * n, prev = ((y + n - 1) % n) * n;
        for (let x = 0; x < n; x++) {
          const i = row + x;
          const fibre = noise[row + (x + n - 1) % n] + noise[row + (x + 1) % n] + noise[prev + x];
          // Dither fractional steps so even the lowest slider settings have an effect.
          const delta = Math.floor(strength * (1.8 * noise[i] + 0.85 * fibre) + random());
          const m = mottle ? mottle[i] : 0;
          pixels.data[4 * i] = r + dr * m + delta;
          pixels.data[4 * i + 1] = g + dg * m + delta;
          pixels.data[4 * i + 2] = b + db * m + delta;
          pixels.data[4 * i + 3] = 255;
        }
      }
      c.putImageData(pixels, 0, 0);
      paperTile = tile;
      paperKey = key;
    }
    // One sample per 200 dpi print pixel, independent of preview/export zoom.
    const pattern = ctx.createPattern(paperTile, 'repeat');
    pattern.setTransform(new DOMMatrix().scale(M.PXMM * 25.4 / 200));
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, doc.width, doc.height);
  }

  function drawRoutes(ctx, doc, dense, palette) {
    const S = M.Kinds.markScale(doc), unit = doc.hexSize * doc.style.roadWidth;
    const bridges = M.bridges(doc, dense);
    const roads = dense.roads.map(({ ref, pts }) => {
      const path = new Path2D();
      addRun(path, pts);
      const cls = ref.cls === 'main' || ref.cls === 'track' || ref.cls === 'railroad' ? ref.cls : 'road';
      const width = unit * (ref.w ?? 1);
      // A minor road is two fine broken edges with a paper gap between them.
      const w = cls === 'track' ? width + S * 0.045 : width * 0.84;
      return { path, pts, cls, w };
    });
    ctx.save();
    // Leave the actual water visible through a ford.
    for (const b of bridges) {
      if (b.kind !== 'ford') continue;
      const mask = new Path2D(), gap = new Path2D();
      mask.rect(0, 0, doc.width, doc.height);
      const h = Math.max(S * 0.07, unit * b.rw * 0.6);
      gap.rect(-b.w / 2, -h, b.w, h * 2);
      mask.addPath(gap, new DOMMatrix().translate(b.x, b.y).rotate(b.ang * 180 / Math.PI));
      ctx.clip(mask, 'evenodd');
    }
    // Complete each class before the next, keeping its junctions continuous
    // and giving the larger road a clean verge across minor routes.
    for (const cls of ['track', 'road', 'main', 'railroad']) {
      const group = roads.filter(r => r.cls === cls);
      if (!group.length) continue;
      if (cls === 'railroad') {
        ctx.strokeStyle = palette.verge;
        for (const { path, w } of group) {
          ctx.lineWidth = Math.max(S * 0.026, w * 0.48) + S * 0.032;
          ctx.stroke(path);
        }
        ctx.strokeStyle = palette.rail;
        for (const { path, w } of group) {
          ctx.lineWidth = Math.max(S * 0.026, w * 0.48);
          ctx.stroke(path);
        }
        ctx.save();
        ctx.lineCap = 'butt';
        ctx.strokeStyle = palette.rail;
        for (const { pts, w } of group) {
          const tieHalf = Math.max(S * 0.055, w * 0.78);
          const tieStep = Math.max(S * 0.11, w * 1.65);
          ctx.lineWidth = Math.max(S * 0.017, w * 0.30);
          const ties = new Path2D();
          M.walkAlong(pts, tieStep, (x, y, nx, ny) => {
            ties.moveTo(x - nx * tieHalf, y - ny * tieHalf);
            ties.lineTo(x + nx * tieHalf, y + ny * tieHalf);
          });
          ctx.stroke(ties);
        }
        ctx.restore();
        continue;
      }
      ctx.strokeStyle = cls === 'track' ? palette.bands[0] : palette.verge;
      for (const { path, w } of group) {
        ctx.lineWidth = w + S * 0.034;
        ctx.stroke(path);
      }
      if (cls === 'track') {
        ctx.save();
        ctx.lineCap = 'butt';
        ctx.setLineDash([S * 0.126, S * 0.097]);
        ctx.strokeStyle = palette.track;
        for (const { path, w } of group) {
          ctx.lineWidth = w;
          ctx.stroke(path);
        }
        ctx.setLineDash([]);
        ctx.strokeStyle = palette.bands[0];
        for (const { path, w } of group) {
          ctx.lineWidth = w - Math.min(w * 0.48, S * 0.032);
          ctx.stroke(path);
        }
        ctx.restore();
      } else {
        ctx.strokeStyle = cls === 'main' ? palette.road : palette.lane;
        for (const { path, w } of group) {
          ctx.lineWidth = w;
          ctx.stroke(path);
        }
      }
    }
    ctx.restore();

    for (const b of bridges) {
      const ford = b.kind === 'ford', rail = b.kind === 'railroad';
      const span = Math.max(S * 0.235, b.w / 2 + S * 0.083);
      const h = Math.max(S * 0.069, unit * b.rw * 0.53);
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.ang);
      if (!ford) {
        ctx.fillStyle = rail ? '#ffdf12' : palette.bridge;
        ctx.fillRect(-span, -h, 2 * span, 2 * h);
      }
      ctx.strokeStyle = '#191713';
      ctx.lineWidth = S * (ford ? 0.017 : 0.024);
      if (ford) ctx.setLineDash([S * 0.04, S * 0.04]);
      ctx.beginPath();
      for (const side of [-1, 1]) {
        const y = side * h;
        if (ford) ctx.moveTo(-span, y);
        else {
          ctx.moveTo(-span - S * 0.069, y + side * S * 0.068);
          ctx.lineTo(-span, y);
        }
        ctx.lineTo(span, y);
        if (!ford) ctx.lineTo(span + S * 0.069, y + side * S * 0.068);
      }
      ctx.stroke();
      if (rail) {
        if (Math.cos(b.ang) < 0) ctx.rotate(Math.PI);
        ctx.font = 'bold ' + S * 0.11 + 'px Arial';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#191713';
        ctx.fillText('RR', 0, 0);
      }
      ctx.restore();
    }
  }

  // Resolve which Operational symbol renders a settlement from its unified tier and the map-wide Settlements setting.
  M.operationalSymbol = function (town, style) {
    const tier = M.settlementTier(town);
    if (style.opTowns === 'dots') return 'village';
    if (style.opTowns === 'blocks') return tier === 'city' ? 'city' : 'town';
    return tier;
  };

  M.operationalCount = function (town, city) {
    return town.count ?? M.SETTLEMENT_TIERS[city ? 'city' : 'town'].count;
  };

  const OP_GROUND = { pale: '#ede4be', grey: '#c4c5be', rose: '#dfb0b0' };
  function drawOpFortTrace(ctx, poly, S, palette, rampart, fillColor) {
    const trace = new Path2D();
    addRun(trace, poly);
    trace.closePath();
    ctx.save();
    if (fillColor) {
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = fillColor;
      ctx.fill(trace);
      ctx.globalAlpha = 1;
    }
    ctx.lineJoin = 'miter';
    ctx.miterLimit = 6;
    if (rampart === 'stone') {
      ctx.strokeStyle = palette.cityRoof;
      ctx.lineWidth = S * 0.068;
      ctx.stroke(trace);
      ctx.strokeStyle = '#9a9b93';
      ctx.lineWidth = S * 0.04;
      ctx.stroke(trace);
    } else {
      ctx.strokeStyle = '#b59862';
      ctx.lineWidth = S * 0.06;
      ctx.stroke(trace);
      ctx.strokeStyle = palette.ink;
      ctx.lineWidth = S * 0.02;
      ctx.stroke(trace);
      // outward ditch ticks around the bastioned trace
      const pts = M.densify([...poly, poly[0]], S * 0.075);
      let cx = 0, cy = 0;
      for (const p of poly) { cx += p[0]; cy += p[1]; }
      cx /= poly.length; cy /= poly.length;
      ctx.beginPath();
      ctx.lineWidth = S * 0.012;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
        let nx = -dy / L, ny = dx / L;
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        if (nx * (mx - cx) + ny * (my - cy) < 0) { nx = -nx; ny = -ny; }
        const len = S * (i & 1 ? 0.045 : 0.03);
        ctx.moveTo(mx + nx * S * 0.015, my + ny * S * 0.015);
        ctx.lineTo(mx + nx * (S * 0.015 + len), my + ny * (S * 0.015 + len));
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawVillage(ctx, town, S, palette) {
    const walls = town.walls || (town.walled ? 'wall' : 'none');
    const ground = town.ground || 'none';
    if (walls !== 'none') {
      const groundCol = OP_GROUND[ground] || null;
      if (walls === 'bastion') {
        const r = S * 0.28, sq = [[town.x - r, town.y - r], [town.x + r, town.y - r], [town.x + r, town.y + r], [town.x - r, town.y + r]];
        drawOpFortTrace(ctx, M.bastionTrace(sq, S * 0.032, S * 0.11, 0.3), S * 0.72, palette, town.rampart || 'earth', groundCol);
      } else {
        const oct = Array.from({ length: 8 }, (_, i) => {
          const a = (i * Math.PI) / 4 + Math.PI / 8;
          return [town.x + Math.cos(a) * S * 0.31, town.y + Math.sin(a) * S * 0.31];
        });
        const ring = new Path2D();
        addRun(ring, oct);
        ring.closePath();
        ctx.save();
        if (groundCol) { ctx.globalAlpha = 0.85; ctx.fillStyle = groundCol; ctx.fill(ring); ctx.globalAlpha = 1; }
        ctx.strokeStyle = palette.cityRoof;
        ctx.lineWidth = S * 0.032;
        ctx.stroke(ring);
        ctx.restore();
      }
    }
    ctx.beginPath();
    ctx.arc(town.x, town.y, S * 0.166, 0, Math.PI * 2);
    ctx.fillStyle = palette.dot;
    ctx.fill();
    ctx.strokeStyle = '#171610';
    ctx.lineWidth = S * 0.056;
    ctx.stroke();
  }

  function drawBuiltHex(ctx, doc, dense, town, city, palette) {
    const S = doc.hexSize, [x, y] = H.center(...H.fromPixel(town.x, town.y, doc), doc);
    const walls = town.walls || (town.walled ? 'wall' : 'none');
    const ground = town.ground || 'none';
    const bastionPoly = walls === 'bastion' ? M.bastionTrace(H.corners(x, y, S * 0.72, doc.orient), S * 0.055, S * 0.18, 0.34) : null;
    const bastionPath = bastionPoly ? new Path2D() : null;
    if (bastionPath) { addRun(bastionPath, bastionPoly); bastionPath.closePath(); }
    const hex = new Path2D();
    addRun(hex, H.corners(x, y, S, doc.orient));
    hex.closePath();
    ctx.save();
    ctx.clip(hex);
    ctx.fillStyle = city ? palette.city : palette.bands[0];
    ctx.fill(hex);
    if (!city && !bastionPath) {
      // Only the inside half of this border prints, including on shared edges.
      ctx.strokeStyle = palette.rim;
      ctx.lineWidth = S * 0.20;
      ctx.stroke(hex);
    }
    if (walls !== 'none' && OP_GROUND[ground]) {
      ctx.globalAlpha = 0.82;
      ctx.fillStyle = OP_GROUND[ground];
      ctx.fill(bastionPath || hex);
      ctx.globalAlpha = 1;
    }

    const rng = M.rng((town.seed || 0) + 91), roofs = [];
    const size = S * (city ? 0.083 : 0.078) * Math.sqrt(doc.style.buildingScale / 0.7) * (town.bsize ?? 1);
    const spacing = Math.max(size * 1.34, S * 0.10);
    const spread = Math.max(0.3, Math.min(1.35, town.spread ?? 1));
    const radius = S * Math.min(city ? 0.93 : 0.78, (city ? 0.85 : 0.55) * spread);
    const target = M.operationalCount(town, city);
    const routes = [], streets = [];
    for (const rd of dense.roads) {
      const near = M.nearestOnPath(rd.pts, x, y);
      if (!near || near.d > S * 1.15) continue;
      const half = doc.style.roadWidth * (rd.ref.w ?? 1) * 0.42;
      const gap = S * (half + (rd.ref.cls === 'track' || rd.ref.cls === 'railroad' ? 0.045 : 0.023)) + size * 0.58;
      routes.push({ rd, near, gap });
      // Only nearby segments can obstruct a rooftop. Keep checks local even
      // when a long intercity road passes through many built-up hexes.
      for (let i = 1; i < rd.pts.length; i++) {
        const [ax, ay] = rd.pts[i - 1], [bx, by] = rd.pts[i];
        const dx = bx - ax, dy = by - ay;
        if (Math.hypot(ax - x, ay - y) > radius + gap + Math.hypot(dx, dy)) continue;
        streets.push({ ax, ay, dx, dy, len2: dx * dx + dy * dy || 1, gap });
      }
    }
    const limit = (bastionPath ? (city ? 0.62 : 0.58) : city ? 0.84 : 0.74) * S - size * 0.7;
    function place(u, v, angle) {
      if (roofs.length >= target || Math.hypot(u - x, v - y) > radius) return;
      let a = Math.abs(u - x), b = Math.abs(v - y);
      if (doc.orient === 'flat') [a, b] = [b, a];
      if (Math.max(a, a * 0.5 + b * Math.sqrt(3) / 2) > limit) return;
      if (roofs.some(r => Math.hypot(u - r.u, v - r.v) < spacing * 0.93)) return;
      for (const { ax, ay, dx, dy, len2, gap } of streets) {
        const t = M.clamp01(((u - ax) * dx + (v - ay) * dy) / len2);
        if (Math.hypot(u - ax - t * dx, v - ay - t * dy) < gap - S * 0.005) return;
      }
      roofs.push({ u, v, angle });
    }
    // Work out from each junction, alternating sides and then adding back rows.
    if (town.layout !== 'fill') {
      for (let row = 0; row < 2; row++) {
        for (const { rd, near, gap } of routes) {
          for (let j = 0; j < 2 * S / spacing; j++) {
            const offset = (j % 2 ? -(j + 1) / 2 : j / 2) * spacing * 1.13;
            const pt = M.walkPath(rd.pts, rd.cum, near.idx, near.t, offset);
            for (const sign of [-1, 1]) {
              if (rng() < (row ? 0.49 : 0.12)) continue;
              const d = sign * (gap + spacing * (row * 1.2 + rng() * 0.3));
              place(pt.x - d * Math.sin(pt.ang), pt.y + d * Math.cos(pt.ang), pt.ang);
            }
          }
        }
      }
    }
    // Small groups of aligned buildings also work in hexes with no roads.
    const bearing = routes[0]?.near.ang ?? (rng() - 0.5) * 1.5;
    const phase = rng() * 2 * Math.PI;
    if (city && !routes.length) place(x, y, bearing);
    for (let i = 0; i < 80 && roofs.length < target; i++) {
      const direction = phase + i * 2.4, dist = radius * Math.sqrt(rng()) * 0.91;
      const u = x + Math.cos(direction) * dist, v = y + Math.sin(direction) * dist;
      const angle = bearing + (rng() - 0.5) * 1.25;
      for (let j = -1; j <= 1; j++)
        place(u + j * spacing * Math.cos(angle), v + j * spacing * Math.sin(angle), angle);
    }
    ctx.fillStyle = city ? palette.cityRoof : palette.roof;
    for (const { u, v, angle } of roofs) {
      const w = size * (0.86 + rng() * 0.37), h = size * (0.76 + rng() * 0.25);
      ctx.save();
      ctx.translate(u, v);
      ctx.rotate(angle + (rng() - 0.5) * 0.13 + (rng() < 0.3 ? Math.PI / 2 : 0));
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.restore();
    }
    if (bastionPoly) {
      drawOpFortTrace(ctx, bastionPoly, S, palette, town.rampart || 'earth', null);
    } else if (walls === 'wall') {
      const wall = new Path2D();
      addRun(wall, H.corners(x, y, S * 0.89, doc.orient));
      wall.closePath();
      ctx.strokeStyle = palette.cityRoof;
      ctx.lineWidth = S * 0.032;
      ctx.stroke(wall);
    }
    ctx.restore();
  }

  const OP_SERIF_FALLBACK = '"Times New Roman", "Iowan Old Style", Georgia, serif';
  const OP_COORD_FONT = '"PT Sans Narrow", "Arial Narrow", "Avenir Next Condensed", Arial, sans-serif';

  // Resolve a settlement or free label to the exact Operational typography used
  // for rendering, selection outlines, hit-testing and live drag previews.
  M.operationalLabel = function (l, doc, town) {
    const s = doc.style;
    const p = M.operationalPalette(s);
    const baseFont = s.opLabelFont || 'Crimson Pro';
    if (town) {
      const symbol = M.operationalSymbol(town, s);
      const city = symbol === 'city', village = symbol === 'village';
      const baseSize = (town.labelSize ?? s.labelSize) * doc.hexSize;
      const size = baseSize * (city ? 2.08 : village ? 1.24 : 1.38);
      const weight = city ? 500 : village ? 400 : 600;
      const rawText = town.name || '';
      const text = city || s.labelUpper ? rawText.toUpperCase() : rawText;
      // Keep default labelSpacing (0.25) tight for printed place names while still
      // responding if the user widens letter spacing in the Labels panel.
      const extra = Math.max(0, (s.labelSpacing ?? 0.25) - 0.25) * 0.1;
      const spacing = (extra + (city ? 0.018 : 0)) * size;
      return {
        text, x: l.x, y: l.y, rot: l.rot || 0, align: l.align || 'center',
        size, weight, italic: false, spacing,
        font: `${weight} ${size}px "${baseFont}", ${OP_SERIF_FALLBACK}`,
        color: village ? p.villageInk : p.ink,
        halo: p.halo,
        haloWidth: size * (city ? 0.115 : 0.145),
        haloAlpha: city ? 0.95 : village ? 0.92 : 0.94,
      };
    }
    const fontName = !l.font || l.font === s.labelFont ? baseFont : l.font;
    const size = l.size;
    const weight = l.weight || 500;
    const italic = !!l.italic;
    return {
      text: l.text || '', x: l.x, y: l.y, rot: l.rot || 0, align: l.align || 'center',
      size, weight, italic,
      spacing: (l.spacing ?? s.labelSpacing ?? 0) * size * 0.1,
      font: `${italic ? 'italic ' : ''}${weight} ${size}px "${fontName}", ${OP_SERIF_FALLBACK}`,
      color: l.color || p.ink,
      halo: p.halo,
      haloWidth: size * 0.15,
      haloAlpha: 0.9,
    };
  };

  M.drawOperationalLabel = function (ctx, doc, l, town) {
    if (!l || !l.text) return;
    const g = M.operationalLabel(l, doc, town);
    ctx.save();
    ctx.translate(g.x, g.y);
    ctx.rotate((g.rot * Math.PI) / 180);
    ctx.font = g.font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = g.spacing.toFixed(2) + 'px';
    ctx.textAlign = g.align;
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = g.haloWidth;
    ctx.strokeStyle = g.halo;
    ctx.globalAlpha = g.haloAlpha;
    ctx.strokeText(g.text, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = g.color;
    ctx.fillText(g.text, 0, 0);
    ctx.restore();
  };

  M.previewOperationalTown = function (ctx, doc, town, dense) {
    const palette = M.operationalPalette(doc.style);
    const symbol = M.operationalSymbol(town, doc.style);
    ctx.save();
    ctx.globalAlpha = 0.8;
    if (symbol === 'village') drawVillage(ctx, town, doc.hexSize, palette);
    else drawBuiltHex(ctx, doc, dense, town, symbol === 'city', palette);
    ctx.restore();
    M.drawOperationalLabel(ctx, doc, M.townLabel(town, doc), town);
  };

  function renderOperational(doc, k, opt = {}) {
    const start = performance.now(),
      S = doc.hexSize,
      MS = M.Kinds.markScale(doc),
      hidden = M.Kinds.hiddenGrid(doc),
      s = doc.style,
      R = M._render;
    const p = M.operationalPalette(s);
    const paper = p.bands[0],
      ink = p.ink;
    const out = document.createElement('canvas');
    out.width = Math.round(doc.width * k);
    out.height = Math.round(doc.height * k);
    const once = !!opt.once, octx = out.getContext('2d');
    let ctx = octx;
    const dense = M.densePaths(doc);
    const path = (pts) => {
      const a = new Path2D();
      addRun(a, pts);
      return a;
    };
    const line = (a, c, w, d = []) => {
      ctx.lineWidth = w;
      ctx.strokeStyle = c;
      ctx.setLineDash(d);
      ctx.stroke(a);
      ctx.setLineDash([]);
    };
    const fill = (a, c) => {
      ctx.fillStyle = c;
      ctx.fill(a, 'evenodd');
    };
    const inside = (a, fn) => {
      ctx.save();
      ctx.clip(a, 'evenodd');
      fn();
      ctx.restore();
    };
    const cells = H.cover(doc, 1).map(([q, r]) => [...H.center(q, r, doc), doc.hexes[H.key(q, r)] || {}, q, r]);
    const g = makeGrid(doc, hidden ? Math.max(S * 0.14, Math.sqrt((doc.width * doc.height) / 900000)) : Math.max(S * 0.028, Math.sqrt((doc.width * doc.height) / 3000000)));
    const geom = [gridKey(doc), hidden, g.step, g.gw, g.gh, MS].join('|');
    const baseKey = once ? null : JSON.stringify([out.width, out.height, k, geom, hexKey(doc, (h) => (h.t || '') + '/' + (h.e ?? '')),
      doc.parcels || [], p, OP_TERRAIN_STYLE.map((key) => s[key])]);
    let base = once ? null : baseGet(baseKey), terrainMs = 0;
    const hit = !!base;
    if (base) blitBase(octx, base);
    else {
    const t0 = performance.now();
    // the terrain goes on its own canvas, kept for the next render (an export draws it straight onto its own)
    const tc = once ? out : document.createElement('canvas');
    if (!once) { tc.width = out.width; tc.height = out.height; }
    ctx = tc.getContext('2d');
    ctx.scale(k, k);
    ctx.lineJoin = ctx.lineCap = 'round';
    drawPaper(ctx, doc, paper, p.paperTint);
    function region(test, blur, rough, threshold) {
      const f = rasterHexes(doc, g, test);
      if (!f) return;
      shapeField(doc, g, f, S * blur, rough, doc.seed + 15);
      closeField(doc, g, f);
      const a = new Path2D();
      for (const loop of contours(f, g, threshold, 4)) {
        addRun(a, boxSmooth(loop, 1));
        a.closePath();
      }
      return a;
    }
    const high = Math.min(
      12,
      cells.reduce((h, c) => Math.max(h, c[2].e || 0), 0),
    );
    if (high) drawHills(ctx, doc, g, p.bands, cachedField('hills', geom + '#' + high + '#' + hexKey(doc, (h) => h.e), once, () => hillHeights(doc, g, high)));
    const fieldHexes = hexKey(doc, (h) => h.t === 'field');
    const fields = cachedField('fields', geom + '#' + fieldHexes, once, () => region((h) => h.t === 'field', 0.15, 0.12, 0.57));
    if (fields) {
      fill(fields, p.field);
      inside(fields, () => line(cachedField('ditches', geom + '#' + fieldHexes, once, () => polderDitches(doc)), p.ditch, MS * 0.026));
    }
    cultivatedFields(ctx, doc, p);
    const marsh = cachedField('marsh', geom + '#' + hexKey(doc, (h) => h.t === 'marsh'), once, () => region((h) => h.t === 'marsh', 0.18, 0.35, 0.63));
    if (marsh) {
      fill(marsh, p.marsh);
      inside(marsh, () => drawMarsh(ctx, doc, cells, p.reed));
    }
    const woods = cachedField('woods', geom + '#' + hexKey(doc, (h) => h.t === 'forest'), once, () => {
      const f = rasterHexes(doc, g, (h) => h.t === 'forest');
      if (f) shapeField(doc, g, f, S * 0.25, 0.34, doc.seed + 15);
      return f;
    });
    // drawCanopy closes the field in place, which leaves an already closed field as it is
    if (woods) drawCanopy(ctx, doc, g, woods, p);
    if (!once) {
      base = { key: baseKey, canvas: tc, state: snapState(ctx) };
      basePut(base);
      ctx = octx;
      blitBase(octx, base);
    }
    terrainMs = performance.now() - t0;
    }

    const dots = [], cityHexes = new Set();
    for (const town of doc.towns) {
      const symbol = M.operationalSymbol(town, s);
      if (symbol === 'village') dots.push(town);
      else {
        if (symbol === 'city') cityHexes.add(H.key(...H.fromPixel(town.x, town.y, doc)));
        drawBuiltHex(ctx, doc, dense, town, symbol === 'city', p);
      }
    }
    for (const house of doc.houses || []) {
      const gm = M.housePlace(house, doc, dense);
      ctx.save();
      ctx.translate(gm.x, gm.y);
      ctx.rotate(gm.ang);
      ctx.scale(1, gm.flip);
      ctx.fillStyle = p.roof;
      for (const rect of gm.rects) ctx.fillRect(...rect);
      ctx.restore();
    }
    R.drawFortGrounds(ctx, doc);
    drawWaterways(ctx, doc, dense, p);
    R.drawGrid(ctx, doc);
    const flat = doc.orient === 'flat';
    if (!hidden && s.opCoords && s.gridMode !== 'none') {
      const pad = (n) => String(n).padStart(2, '0');
      const inset = S * 0.695;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      for (const [x, y, , q, r] of cells) {
        const i = flat ? q : q + Math.floor(r / 2),
          j = flat ? r + Math.floor(q / 2) : r;
        if (i < 0 || j < 0) continue;
        const str = pad(i + 1) + pad(j + 1);
        const onCity = cityHexes.has(H.key(q, r));
        ctx.save();
        if (flat) ctx.translate(x, y - inset);
        else {
          ctx.translate(x - inset, y);
          ctx.rotate(-Math.PI / 2);
        }
        ctx.font = (onCity ? '700 ' : '400 ') + S * 0.232 + 'px ' + OP_COORD_FONT;
        if (onCity) {
          ctx.lineWidth = S * 0.06;
          ctx.strokeStyle = p.halo;
          ctx.globalAlpha = 0.94;
          ctx.strokeText(str, 0, 0);
          ctx.globalAlpha = 0.95;
        } else {
          ctx.globalAlpha = 0.52;
        }
        ctx.fillStyle = p.coord;
        ctx.fillText(str, 0, 0);
        ctx.restore();
      }
      ctx.restore();
    }
    drawRoutes(ctx, doc, dense, p);
    for (const t of dots) drawVillage(ctx, t, S, p);
    R.drawWorks(ctx, doc, dense);
    R.drawForts(ctx, { ...doc, style: { ...s, townDark: p.cityRoof, townRed: p.roof, bridgeColor: p.bridge, bridgeEdge: p.ink } }, dense);
    R.drawMarkers(ctx, doc);
    const opNetDoc = { ...doc, style: { ...s, labelFont: s.opLabelFont || 'Crimson Pro' } };
    R.drawAreas(ctx, opNetDoc, dense);
    R.drawNetwork(ctx, opNetDoc, dense, { fill: p.road, edge: p.ink, ink: p.ink, badge: p.bands[0], halo: p.halo, haloAlpha: 0.9, text: null });
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    if (!hidden) for (const [x, y, h, q, r] of cells) {
      if (h.e && s.opLevels) {
        const y0 = y + S * 0.48;
        ctx.font = '700 ' + S * 0.20 + 'px ' + OP_COORD_FONT;
        ctx.lineWidth = S * 0.048;
        ctx.strokeStyle = p.halo;
        ctx.strokeText(h.e, x, y0);
        ctx.fillStyle = ink;
        ctx.fillText(h.e, x, y0);
      }
      if (h.e >= 3 && s.opPeaks && H.neighbors(q, r).every(([i, j]) => (doc.hexes[H.key(i, j)]?.e || 0) < h.e)) {
        const a = path([
          [x - S * 0.075, y + S * 0.045],
          [x, y - S * 0.083],
          [x + S * 0.075, y + S * 0.045],
        ]);
        a.closePath();
        line(a, p.halo, S * 0.024);
        fill(a, ink);
      }
    }
    for (const t of doc.towns) M.drawOperationalLabel(ctx, doc, M.townLabel(t, doc), t);
    for (const l of doc.labels) M.drawOperationalLabel(ctx, doc, l);
    out.stats = { mode: 'operational', terrain: terrainMs, cached: hit, total: performance.now() - start };
    return out;
  }

  /* A printed wargame map. opPreset records the last seasonal palette applied; every colour is
     stored in its own op* style key so individual colour pickers remain editable.
     Shared keys it reads: roadWidth, buildingScale, gridMode and the label settings. */
  const OP_DEFAULTS = M.applyOperationalPalette({
    opPreset: 'summer', opDensity: 1, opCover: 1, opGrain: 1, opRelief: 1, opLakeSmooth: 0.75, opShore: 0.46,
    opShoreline: 0, // −1 crisp … +1 soft banks, over opLakeSmooth/opShore (opShoreParams)
    opCoords: true, opPeaks: true, opLevels: false, opTowns: 'auto', opDirect: true, opLabelFont: 'Crimson Pro',
  }, 'summer');
  M.defineLook('operational', {
    label: 'Operational', tip: 'Printed hex wargame map with seasonal colour palettes', render: renderOperational, drawsAreas: true, drawsNetwork: true,
    prefix: 'op', straightRoads: (st) => !!st.opDirect,
    labelFont: (st) => st.opLabelFont || 'Crimson Pro',
    // names are lettered in opLabelFont, with weights by tier and the op* inks
    ignores: ['labelFont', 'labelWeight', 'labelColor'],
    swatches: (st) => {
      const p = M.operationalPalette(st);
      return { levels: p.bands.slice(0, 6), terrain: { clear: p.bands[0], forest: p.wood, field: p.field, water: p.water, marsh: p.marsh }, parcels: p.crops };
    },
    defaults: OP_DEFAULTS,
  });
})();
