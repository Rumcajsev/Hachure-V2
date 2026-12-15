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
    isBrook,
    townLayer,
    drawParcels,
    addRun,
  } = M._inkKit;
  M.operationalPresets = {
    low: {
      name: 'Low Countries',
      note: 'Olive groves, inked buildings and burgundy roads',
      bands: ['#e9e4d7', '#dad1b6', '#c8bc98', '#b4a57f', '#9f906a', '#897b57', '#736748'],
      wood: '#858655',
      leaf: '#444a2a',
      water: '#4386b6',
      road: '#802933',
      dot: '#fbf6df',
      density: 1,
      edge: 0.61,
      shade: 0.08,
      grain: 0.035,
    },
    ard: {
      name: 'Ardennes',
      note: 'Dense woods, ochre towns and terracotta roads',
      bands: ['#dddcd5', '#c1c4af', '#acae90', '#96997a', '#808460', '#6a714f', '#545a40'],
      wood: '#657253',
      leaf: '#253825',
      water: '#347ba8',
      road: '#a45139',
      dot: '#e7ba77',
      density: 1.55,
      edge: 0.49,
      shade: 0.13,
      grain: 0.11,
    },
    med: {
      name: 'Mediterranean',
      note: 'Sculpted ridges, cream villages and slate roads',
      bands: ['#eee9d9', '#d5cba1', '#b9af7c', '#998f60', '#797448', '#5d5a39', '#49472d'],
      wood: '#a4a06b',
      leaf: '#565832',
      water: '#409cc3',
      road: '#63605a',
      dot: '#ffeec9',
      density: 0.58,
      edge: 0.65,
      shade: 0.24,
      grain: 0.05,
    },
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
    const a = town(6, 3, 'VALMONT', 58, 109, -88),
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
    const road = (cls, ...pts) => add(d.roads, pts, { cls, w: cls === 'main' ? 1.5 : 1 });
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
      ['Rivière de Lys', 901, 1140, -90, '#215f8e'],
      ['Bois de Vaux', 1775, 309, -19, '#28341e'],
      ['Mont Brun', 1680, 1100, 0, '#2d281c'],
    ])
      d.labels.push({ id: M.uid(), text, x, y, rot, color, size: 24, spacing: 1.5, italic: true, weight: 600 });
    return d;
  };
  function renderOperational(doc, k) {
    const start = performance.now(),
      S = doc.hexSize,
      s = doc.style,
      R = M._render;
    const p = M.operationalPresets[s.opPreset] || M.operationalPresets.low,
      low = p === M.operationalPresets.low,
      med = p === M.operationalPresets.med;
    const paper = p.bands[0],
      ink = '#26251e',
      rand = M.rng(doc.seed + 312);
    const out = document.createElement('canvas');
    out.width = Math.round(doc.width * k);
    out.height = Math.round(doc.height * k);
    const ctx = out.getContext('2d');
    ctx.scale(k, k);
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, doc.width, doc.height);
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
    const g = makeGrid(doc, Math.max(S * 0.028, Math.sqrt((doc.width * doc.height) / 3000000)));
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
    for (let z = 1; z <= high; z++) {
      const a = region((h) => h.e >= z, 0.39, 0.39, 0.51);
      if (!a) continue;
      fill(a, p.bands[Math.min(z, 6)]);
      ctx.save();
      inside(a, () => {
        ctx.globalAlpha = p.shade * s.opRelief;
        ctx.translate(S * 0.04, S * 0.054);
        line(a, '#fffada', S * 0.105);
        ctx.translate(-S * 0.08, -S * 0.108);
        line(a, '#282210', S * 0.105);
      });
      ctx.restore();
    }
    const fields = region((h) => h.t === 'field', 0.25, 0.25, 0.5);
    if (fields) {
      fill(fields, '#d9ceaa');
      inside(fields, () => {
        const a = new Path2D();
        for (let x = -doc.height; x < doc.width; x += S * 0.11) {
          a.moveTo(x, 0);
          a.lineTo(x + doc.height * 0.56, doc.height);
        }
        line(a, '#b3a581', S * 0.012);
      });
    }
    drawParcels(ctx, doc, 0);
    const marsh = region((h) => h.t === 'marsh', 0.27, 0.3, 0.51);
    if (marsh) {
      fill(marsh, '#b0b6a4');
      inside(marsh, () => {
        const a = new Path2D();
        for (let y = 0; y < doc.height; y += S * 0.18)
          for (let x = 0; x < doc.width; x += S * 0.3) {
            const X = x + rand() * S * 0.2,
              Y = y + rand() * S * 0.08;
            a.moveTo(X, Y);
            a.lineTo(X + S * 0.16, Y);
            if (rand() < 0.38)
              for (let j = -1; j < 2; j++) {
                a.moveTo(X + 0.07 * S, Y);
                a.lineTo(X + (0.07 + j * 0.05) * S, Y - S * 0.07);
              }
          }
        line(a, '#53665c', S * 0.011);
      });
    }
    const wood = region(
      (h) => h.t === 'forest',
      0.33,
      0.68,
      Math.min(0.76, Math.max(0.35, p.edge + (1 - s.opCover) * 0.45)),
    );
    if (wood) {
      ctx.save();
      ctx.globalAlpha = med ? 0.76 : 0.93;
      fill(wood, p.wood);
      ctx.restore();
      inside(wood, () => {
        const count = Math.min(400000, ((doc.width * doc.height) / (S * S)) * 81 * p.density * s.opDensity);
        for (let i = 0; i < count; i++) {
          const x = rand() * doc.width,
            y = rand() * doc.height,
            r = (0.028 + 0.045 * rand()) * S;
          const [q, t] = H.fromPixel(x, y, doc);
          if (doc.hexes[H.key(q, t)]?.t !== 'forest') continue;
          ctx.beginPath();
          for (let j = 0; j < 10; j++) {
            const a = (j * Math.PI) / 5,
              b = r * (j % 2 ? 0.65 : 1.08);
            ctx.lineTo(x + Math.cos(a) * b, y + Math.sin(a) * b);
          }
          ctx.closePath();
          ctx.globalAlpha = 0.35 + rand() * 0.45;
          ctx.fillStyle = p.leaf;
          ctx.fill();
          ctx.beginPath();
          ctx.arc(x - r * 0.19, y - r * 0.22, r * 0.61, 0, 6.29);
          ctx.fillStyle = rand() < 0.25 ? '#c3c393' : p.wood;
          ctx.globalAlpha = 0.57;
          ctx.fill();
        }
      });
      line(wood, p.leaf + '99', S * 0.009);
    }

    const dots = [];
    for (const { town, tw, gm } of townLayer(doc, dense)) {
      if (!town && gm) {
        ctx.save();
        ctx.translate(gm.x, gm.y);
        ctx.rotate(gm.ang);
        ctx.fillStyle = ink;
        for (const b of gm.rects) ctx.fillRect(...b);
        ctx.restore();
        continue;
      }
      if (!town) continue;
      const buildings =
        s.opTowns === 'blocks' || (s.opTowns === 'auto' && ((low && town.count >= 10) || town.count >= 33));
      if (!buildings) {
        dots.push(town);
        continue;
      }
      const [x, y] = H.center(...H.fromPixel(town.x, town.y, doc), doc);
      const a = path(H.corners(x, y, S * 0.97, doc.orient));
      a.closePath();
      fill(a, town.count >= 33 ? '#aba189' : '#eee8d7');
      line(a, '#847962', S * 0.046);
      // Infill the urban core between the roadside buildings.
      if (town.count >= 10) {
        const rng = M.rng(town.seed + 91);
        const occupied = tw.buildings.map((b) => [b.x, b.y]);
        const target = Math.min(60, town.count);
        let placed = 0;
        for (let i = 0; i < 220 && placed < target * 0.7; i++) {
          const dx = (rng() - 0.5) * 1.44,
            dy = (rng() - 0.5) * 1.44;
          if (Math.hypot(dx, dy) > 0.735) continue;
          const u = x + dx * S,
            v = y + dy * S;
          if (occupied.some(([a, b]) => Math.hypot(u - a, v - b) < S * 0.138)) continue;
          if (dense.roads.some((r) => M.nearestOnPath(r.pts, u, v).d < S * 0.127)) continue;
          occupied.push([u, v]);
          placed++;
          ctx.save();
          ctx.translate(u, v);
          ctx.rotate((rng() - 0.5) * 0.24 - 0.45);
          ctx.fillStyle = ink;
          ctx.fillRect(-S * 0.047, -S * 0.033, S * 0.094, S * 0.066);
          ctx.restore();
        }
      }
      for (const b of tw.buildings) {
        if (Math.hypot(b.x - town.x, b.y - town.y) > S * 0.88) continue;
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.ang);
        ctx.fillStyle = ink;
        ctx.fillRect(-b.w * 0.65, -b.h * 0.65, b.w * 1.3, b.h * 1.3);
        ctx.restore();
      }
      if (town.walled && tw.poly) {
        const perimeter = path(tw.poly);
        perimeter.closePath();
        line(perimeter, ink, S * 0.02);
      }
    }
    const grain = p.grain * s.opGrain;
    if (grain) {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 192;
      const tc = tile.getContext('2d'),
        im = tc.createImageData(192, 192),
        rng = M.rng(1782);
      for (let i = 0; i < im.data.length; i += 4) {
        im.data[i] = im.data[i + 1] = im.data[i + 2] = rng() < 0.5 ? 0 : 255;
        im.data[i + 3] = 255 * grain * rng();
      }
      tc.putImageData(im, 0, 0);
      ctx.fillStyle = ctx.createPattern(tile, 'repeat');
      ctx.fillRect(0, 0, doc.width, doc.height);
    }
    const ws = { ...s, inkJitter: 0, inkBrookMax: 0.05 };
    const water = waterLayer({ ...doc, style: ws }, dense);
    fill(water.fill, p.water);
    line(water.fill, '#254a62', S * 0.016);
    for (const rv of dense.rivers) if (isBrook(rv, ws)) line(path(rv.pts), p.water, S * 0.042);
    R.drawGrid(ctx, doc);
    const roads = dense.roads.map((r) => ({
      a: path(r.pts),
      cls: r.ref.cls || 'road',
      w: S * s.roadWidth * (r.ref.w ?? 1),
    }));
    for (const { a, cls, w } of roads) {
      line(a, paper, w + S * 0.033);
      if (cls === 'track') {
        ctx.save();
        ctx.lineCap = 'butt';
        line(a, ink, w, [S * 0.095, S * 0.065]);
        line(a, paper, w * 0.54);
        ctx.restore();
      }
    }
    for (const { a, cls, w } of roads) if (cls !== 'track') line(a, ink, w + S * 0.012);
    for (const { a, cls, w } of roads)
      if (cls === 'road') line(a, med ? '#fdf1cc' : low ? '#514c40' : '#ece9da', w * 0.75);
    for (const { a, cls, w } of roads) if (cls === 'main') line(a, p.road, w);
    for (const b of M.bridges(doc, dense)) {
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.ang);
      const w = b.w / 2 + S * 0.07,
        h = Math.max(S * 0.05, S * s.roadWidth * b.rw * 0.65);
      if (b.kind !== 'ford') {
        ctx.fillStyle = low ? '#fff9e6' : '#ffce42';
        ctx.fillRect(-w, -h, 2 * w, 2 * h);
      }
      for (const sign of [-1, 1])
        line(
          path([
            [-w - S * 0.028, sign * (h + S * 0.04)],
            [-w, sign * h],
            [w, sign * h],
            [w + S * 0.028, sign * (h + S * 0.04)],
          ]),
          ink,
          S * 0.021,
          b.kind === 'ford' ? [3, 3] : [],
        );
      ctx.restore();
    }
    for (const t of dots) {
      const a = new Path2D();
      a.arc(t.x, t.y, S * (t.count >= 12 ? 0.15 : 0.108), 0, Math.PI * 2);
      fill(a, p.dot);
      line(a, ink, low ? S * 0.034 : S * 0.019);
    }
    R.drawWorks(ctx, doc, dense);
    R.drawForts(ctx, doc, dense);
    R.drawMarkers(ctx, doc);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Reserve road and river corridors before placing coordinates.
    const reserved = new Set();
    const bucket = (x, y) => Math.floor(x / (S * 0.14)) + ',' + Math.floor(y / (S * 0.14));
    for (const line of [...dense.roads, ...dense.rivers]) for (const [x, y] of line.pts) reserved.add(bucket(x, y));
    const flat = doc.orient === 'flat';
    const pad = (n) => String(n).padStart(2, '0');
    for (const [x, y, h, q, r] of cells) {
      if (s.opCoords && s.gridMode !== 'none') {
        const i = flat ? q : q + Math.floor(r / 2),
          j = flat ? r + Math.floor(q / 2) : r;
        if (i >= 0 && j >= 0) {
          const str = pad(i + 1) + pad(j + 1);
          ctx.save();
          const off = S * (flat ? 0.734 : 0.762);
          const cy =
            [y - off, y - off * 0.78, y - off * 0.60].find((v) =>
              [-0.14, 0, 0.14].every((d) => !reserved.has(bucket(x + d * S, v))),
            ) ?? y - off;
          ctx.translate(x, cy);
          ctx.scale(0.86, 1);
          ctx.font = '500 ' + S * 0.15 + 'px Arial';
          ctx.lineWidth = S * 0.026;
          ctx.strokeStyle = paper + 'bc';
          ctx.strokeText(str, 0, 0);
          ctx.fillStyle = '#353329';
          ctx.fillText(str, 0, 0);
          ctx.restore();
        }
      }
      if (h.e && s.opLevels) {
        const y0 = y + S * 0.48;
        ctx.font = 'bold ' + S * 0.185 + 'px Arial';
        ctx.lineWidth = S * 0.045;
        ctx.strokeStyle = paper;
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
        line(a, paper, S * 0.019);
        fill(a, ink);
      }
    }
    function label(l, t) {
      if (!l.text) return;
      ctx.save();
      ctx.translate(l.x, l.y);
      ctx.rotate(((l.rot || 0) * Math.PI) / 180);
      const big = t?.count >= 33,
        size = l.size * (big ? 1.38 : 1);
      ctx.font =
        (l.italic ? 'italic ' : '') +
        (big ? 700 : l.weight || 500) +
        ' ' +
        size +
        'px ' +
        (low || !t ? 'Georgia,serif' : 'Arial,sans-serif');
      if (!low && t) ctx.scale(0.8, 1);
      ctx.textAlign = l.align || 'center';
      ctx.lineWidth = size * 0.145;
      ctx.strokeStyle = paper;
      ctx.strokeText(l.text, 0, 0);
      ctx.fillStyle = l.color || ink;
      ctx.fillText(l.text, 0, 0);
      ctx.restore();
    }
    for (const t of doc.towns) label(M.townLabel(t, doc), t);
    for (const l of doc.labels) label(l);
    out.stats = { mode: 'operational', terrain: performance.now() - start, total: performance.now() - start };
    return out;
  }

  /* A printed wargame map. opPreset picks one of the regions above; the other op* keys are multipliers on it.
     Shared keys it reads: roadWidth, buildingScale, gridMode and the label settings. */
  M.defineLook('operational', {
    label: 'Operational', tip: 'Printed hex wargame map in three regional colourings', render: renderOperational,
    prefix: 'op', kinds: ['hex'], straightRoads: (st) => !!st.opDirect,
    defaults: { opPreset: 'low', opDensity: 1, opCover: 1, opGrain: 1, opRelief: 1, opCoords: true, opPeaks: true, opLevels: false, opTowns: 'auto', opDirect: true },
  });
})();
