const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const ctx = vm.createContext({ window: {}, structuredClone, setTimeout, clearTimeout, console });
for (const name of ['util', 'hex', 'styles', 'kinds', 'geo', 'import-lines', 'coast', 'campaign', 'areas', 'area-terrain', 'render', 'render-kit', 'imperial-engrave', 'imperial-woods', 'render-imperial', 'render-staff', 'render-operational', 'generator', 'layout', 'files', 'history', 'drafts', 'previews']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), ctx, { filename: name });
}
const M = ctx.window.MM, { readMap, readStyle, encode } = M.Files;
// Placed annotations share the marker collection and must survive a sheet shift.
{
  const sheet = M.newDoc();
  sheet.markers.push(
    { id: 'legacy', x: 10, y: 20, text: 'A' },
    { id: 'badge', x: 40, y: 20, mode: 'symbol', shape: 'square', inside: 'star', ink: 2, size: 45 },
    { id: 'arrow', x: 50, y: 20, mode: 'line', points: [0,0,40,20], arrow: true },
    { id: 'zone', x: 55, y: 20, mode: 'area', points: [0,0,40,20,0,50], fill: 'hatch' }
  );
  const copy = readMap(encode(sheet, 'map'));
  assert.equal(JSON.stringify(copy.markers), JSON.stringify(sheet.markers));
  M.shiftContent(copy, {q: 1, r: 0, x: 30, y: 10});
  assert.equal(copy.markers[2].x, 80);
  assert.equal(copy.markers[2].points.join(), '0,0,40,20');
  copy.markers[2].points.pop();
  assert.throws(() => readMap(encode(copy, 'map')), /annotation points/);
}

// a shore edited by hand (js/coast.js MM.Coast.Edit): saved and loaded as edited, and one undo step per edit
{
  const sheet = M.newDoc(), Ed = M.Coast.Edit, w = sheet.width, h = sheet.height;
  sheet.geo = { lat: 54.6, lon: 18.8, x: w / 2, y: h / 2, mpu: 10 };
  // the sea past the right half, closed along the cut past the map, with an island
  sheet.coast = { v: 1, id: 'c1', rings: [[[w / 2, -60], [w + 60, -60], [w + 60, h + 60], [w / 2, h + 60], [w / 2 - 40, h / 2]], [[w * 0.8, h * 0.4], [w * 0.85, h * 0.5], [w * 0.75, h * 0.5]]],
    x: w / 2, y: h / 2, lat: 54.6, lon: 18.8, mpu: 10, area: [0, 0, w, h], align: 'natural', share: 0.5, hexRule: 'clear', painted: [] };
  const hist = M.createHistory(), before = JSON.stringify(sheet.coast.rings);
  assert.ok(Ed.locked(sheet, sheet.coast.rings[0][1]) && !Ed.locked(sheet, sheet.coast.rings[0][4]));
  hist.snapshot(sheet);
  assert.ok(Ed.moveVertex(sheet, sheet.coast, 0, 4, w / 2 - 120, h / 2 + 30));
  assert.equal(sheet.coast.edited, true);
  assert.notEqual(sheet.coast.id, 'c1');
  const moved = JSON.stringify(sheet.coast.rings);
  hist.snapshot(sheet);
  assert.equal(Ed.removeRing(sheet.coast, 1), 1);
  let cur = sheet;
  cur = hist.undo(cur).doc;
  assert.equal(JSON.stringify(cur.coast.rings), moved);
  cur = hist.undo(cur).doc;
  assert.equal(JSON.stringify(cur.coast.rings), before);
  assert.equal(cur.coast.edited, undefined);
  cur = hist.redo(cur).doc;
  assert.equal(JSON.stringify(cur.coast.rings), moved);
  assert.equal(cur.coast.edited, true);
  // the file keeps the edited rings and the flag; a broken flag reads as not edited
  const copy = readMap(encode(cur, 'map'));
  assert.equal(JSON.stringify(copy.coast.rings), moved);
  assert.equal(copy.coast.edited, true);
  assert.equal(copy.coast.id, cur.coast.id);
  assert.equal(M.Coast.prepare(copy.coast).key, M.Coast.prepare(cur.coast).key);
  cur.coast.edited = 'yes';
  assert.equal(readMap(encode(cur, 'map')).coast.edited, false);
}

const area = M.Areas.setup(M.newDoc({ size: 'A5' }), { terrain: 4 });
M.Areas.generate(area);
// terrain presets by area (js/area-terrain.js) are part of the map file
M.AreaTerrain.assign(area, [area.areas.list[0].id], 'forest');
M.AreaTerrain.reroll(area, [area.areas.list[0].id]);
M.AreaTerrain.apply(area);
assert.ok(Object.keys(area.areas.terrain.gen).length > 0);
assert.equal(JSON.stringify(readMap(encode(area, 'map')).areas.terrain), JSON.stringify(area.areas.terrain));
const campaign = M.newDoc();
M.Campaign.setup(campaign, { lat: 51, lon: 19, widthKm: 100, terrain: 1000 });
campaign.heights = { at: { q: 0, r: 0 }, hexes: { '0,0': [1, 0, 2] } };
const example = M.generateMap(M.newDoc(), 1797);
for (const doc of [example, M.staffExample(), M.operationalExample(), campaign, area]) {
  const reopened = readMap(encode(doc, 'map'));
  assert.equal(reopened.kind, doc.kind);
  assert.equal(readMap(JSON.stringify(doc)).kind, doc.kind);
  assert.equal(reopened.style.look, doc.style.look);
  assert.equal(JSON.stringify(reopened.hexes), JSON.stringify(doc.hexes));
  assert.equal(readMap(JSON.stringify(doc)).width, doc.width);
  assert.equal(readStyle(encode(doc.style, 'style')).look, doc.style.look);
}
assert.deepEqual(Object.keys(M.LOOKS), ['watercolour', 'imperial', 'staff', 'operational']);
// Style contract checks: every registered look must provide swatches, isolated default keys, and support all map kinds.
{
  const sink = M.newDoc({ size: 'A4', landscape: true });
  sink.hexes = {
    '0,0': { e: 0 }, '1,0': { e: 1, t: 'forest' }, '2,0': { e: 2, t: 'field' },
    '3,0': { e: 3, t: 'water' }, '4,0': { e: 4, t: 'marsh' }, '5,0': { e: 5 },
  };
  sink.parcels.push(
    { id: 'p1', tint: 'yellow', tintStrength: 1, texture: 'lines', angle: 15, thickness: 0.6, strength: 0.5, pts: [[20, 20], [90, 20], [90, 90], [20, 90]] },
    { id: 'p2', tint: 'green', tintStrength: 1, texture: 'orchard', angle: 0, thickness: 0.8, strength: 0.7, pts: [[100, 20], [180, 20], [180, 90], [100, 90]] },
  );
  sink.roads.push(
    { id: 'r1', cls: 'main', w: 1.7, pts: [[10, 150], [400, 150]] },
    { id: 'r2', cls: 'road', w: 1, pts: [[10, 250], [400, 250]] },
    { id: 'r3', cls: 'track', w: 0.55, pts: [[10, 350], [400, 350]] },
    { id: 'r4', cls: 'railroad', w: 1, pts: [[10, 310], [400, 310]] },
  );
  sink.rivers.push(
    { id: 'rv1', size: 0.2, taperStart: true, taperEnd: false, pts: [[180, 10], [190, 400]] },
    { id: 'cn1', size: 0.14, canal: true, pts: [[300, 10], [300, 200], [380, 200], [380, 400]] },
  );
  sink.bigRivers.push(
    { id: 'br1', island: false, pts: [[500, 100], [640, 100], [640, 240], [500, 240]] },
    { id: 'br2', island: true, pts: [[545, 145], [595, 145], [595, 195], [545, 195]] },
  );
  sink.crossings.push({ id: 'x1', x: 185, y: 250, kind: 'ford' }, { id: 'x2', x: 300, y: 150, kind: 'railroad' });
  sink.works.push({ id: 'w1', pts: [[420, 300], [520, 320]], flip: false, smooth: false });
  sink.forts.push(
    { id: 'f1', x: 700, y: 200, shape: 'bastion', sides: 4, size: 1, rot: 0, bastion: 1, ravelins: true, barracks: true },
    { id: 'f2', x: 860, y: 200, shape: 'star', sides: 5, size: 0.9, rot: 0, bastion: 1, ravelins: false, barracks: true },
  );
  sink.towns.push(
    M.makeTown(sink, 120, 150, 'V', { tier: 'village', walls: 'wall', ground: 'pale' }),
    M.makeTown(sink, 240, 150, 'T', { tier: 'town', walls: 'bastion', rampart: 'earth', ground: 'grey' }),
    M.makeTown(sink, 360, 150, 'C', { tier: 'city', walls: 'bastion', rampart: 'stone', ground: 'rose' }),
  );
  sink.houses.push(
    { id: 'h1', x: 80, y: 230, shape: 'block', size: 1, rot: 0 },
    { id: 'h2', x: 110, y: 230, shape: 'pair', size: 1, rot: 0 },
    { id: 'h3', x: 140, y: 230, shape: 'L', size: 1, rot: 0 },
    { id: 'h4', x: 170, y: 230, shape: 'U', size: 1, rot: 0 },
  );
  sink.markers.push({ id: 'm1', x: 60, y: 60, text: 'A' });
  sink.labels.push({ id: 'lb1', text: 'Title', x: 200, y: 40, size: 20, font: 'Georgia', color: '#222222' });

  for (const look of Object.values(M.LOOKS)) {
    assert.equal(typeof look.render, 'function', look.name + ' has render()');
    assert.equal(typeof look.labelFont(M.DEFAULT_STYLE), 'string', look.name + ' labelFont()');
    if (look.prefix) {
      for (const k of Object.keys(look.defaults)) {
        assert.equal(M.lookOwning(k), look.name, look.name + ' default key ' + k + ' uses prefix ' + look.prefix);
      }
    }
    const sw = look.swatches(M.DEFAULT_STYLE);
    assert.ok(Array.isArray(sw.levels) && sw.levels.length >= 6, look.name + ' level swatches');
    assert.deepEqual(Object.keys(sw.terrain).sort(), ['clear', 'field', 'forest', 'marsh', 'water'], look.name + ' terrain swatches');
    assert.ok(Array.isArray(sw.parcels) && sw.parcels.length === 4, look.name + ' parcel swatches');
    for (const kindDoc of [example, campaign, area]) {
      assert.equal(M.Kinds.hasLook(kindDoc, look), true, look.name + ' supports ' + M.Kinds.of(kindDoc));
    }
    sink.style.look = look.name;
    const reopened = readMap(encode(sink, 'map'));
    assert.equal(reopened.style.look, look.name);
    const dense = M.densePaths(reopened);
    const bridges = M.bridges(reopened, dense);
    assert.ok(M.ROAD_CLASSES.some(([id]) => id === 'railroad'), 'ROAD_CLASSES includes railroad');
    assert.ok(bridges.some(b => b.kind === 'railroad' && !b.placed && Math.abs(b.y - 310) < 15), look.name + ' auto-creates railroad bridge for railroad over water');
    assert.ok(bridges.some(b => b.kind === 'railroad' && b.placed), look.name + ' preserves placed railroad bridge');
    assert.ok(bridges.some(b => b.kind === 'ford'), look.name + ' preserves ford');
    for (const t of reopened.towns) {
      assert.ok(M.townBuildings(t, reopened, dense).buildings.length > 0, look.name + ' builds ' + t.tier);
      assert.ok(M.townLabel(t, reopened).text.length > 0, look.name + ' labels ' + t.tier);
    }
    for (const h of reopened.houses) assert.ok(M.housePlace(h, reopened, dense).rects.length > 0, look.name + ' places house ' + h.shape);
  }
  // A placed crossing overrides an automatic railroad bridge; removing it restores the railroad bridge.
  const ov = structuredClone(sink);
  const autoRR = M.bridges(ov, M.densePaths(ov)).find(b => b.kind === 'railroad' && !b.placed && Math.abs(b.y - 310) < 15);
  assert.ok(autoRR, 'railroad creates an automatic railroad bridge');
  ov.crossings.push({ id: 'xov', x: autoRR.x, y: autoRR.y, kind: 'bridge' });
  const replaced = M.bridges(ov, M.densePaths(ov)).find(b => b.placed && b.placed.id === 'xov');
  assert.equal(replaced.kind, 'bridge', 'placed crossing overrides auto railroad bridge');
}
// Imperial woodland style: F for new maps, legacy kept for maps saved before the choice, saved and reopened as set.
{
  assert.equal(M.newDoc().style.impWoodStyle, 'F');
  assert.equal(M.imperialWoodStyles.map(s => s[0]).join(), 'F,D,E,legacy');
  const saved = JSON.parse(encode(example, 'map'));
  delete saved.style.impWoodStyle;
  assert.equal(readMap(JSON.stringify(saved)).style.impWoodStyle, 'legacy', 'a map saved before the choice keeps its trees');
  const styleOnly = JSON.parse(encode(example.style, 'style'));
  delete styleOnly.impWoodStyle;
  assert.equal(readStyle(JSON.stringify(styleOnly)).impWoodStyle, 'legacy');
  for (const v of ['F', 'D', 'E', 'legacy']) {
    saved.style.impWoodStyle = v;
    assert.equal(readMap(JSON.stringify(saved)).style.impWoodStyle, v, v + ' survives save and reopen');
    assert.equal(readStyle(encode(Object.assign({}, example.style, { impWoodStyle: v }), 'style')).impWoodStyle, v);
  }
  saved.style.impWoodStyle = 'Z';
  assert.equal(readMap(JSON.stringify(saved)).style.impWoodStyle, 'F', 'an unknown woodland style opens as the default');
  assert.equal(readMap(JSON.stringify({ hexSize: 50, hexes: {}, width: 400, height: 300 })).style.impWoodStyle, 'F', 'a map from before Imperial gets the default');
}
// Woodland stand model: depth runs from the OUTER edge of the union of forest hexes, so shared hex borders, isolated
// hexes and one-hex strips keep full cover, the fringe thins, open hexes stay empty, and the field is repeatable.
{
  const stand = M._imperialWoods.stand;
  const make = (setup) => {
    const d = M.newDoc({ size: 'custom', w: 200, h: 140, margin: 0, marginColor: '#ffffff' });
    Object.assign(d, { hexSize: 90, orient: 'flat', seed: 2102, hexes: {} });
    const cells = M.Hex.cover(d, 1).map(([q, r]) => { const [x, y] = M.Hex.center(q, r, d); return { q, r, x, y }; });
    const near = (x, y) => cells.reduce((b, c) => ((c.x - x) ** 2 + (c.y - y) ** 2 < (b.x - x) ** 2 + (b.y - y) ** 2 ? c : b));
    const forest = setup(near);
    for (const c of forest) d.hexes[M.Hex.key(c.q, c.r)] = { e: 0, t: 'forest' };
    const sc = M._imperial.scene(d), f = sc.f;
    return { sc, f, forest, fp: stand(sc, sc.cells.filter(c => c.t === 'forest'), () => false) };
  };
  const ap = 90 * Math.sqrt(3) / 2;
  // seven-hex rosette
  const seven = make(near => { const c0 = near(450, 330), out = [c0]; for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; out.push(near(c0.x + 2 * ap * Math.cos(a), c0.y + 2 * ap * Math.sin(a))); } return out; });
  const [c0, ...ring] = seven.forest, P = (x, y) => [x * seven.f, y * seven.f];
  assert.equal(seven.fp.edge(...P(c0.x, c0.y)), 1, 'the centre hex is full cover');
  for (const c of ring) {
    assert.equal(seven.fp.edge(...P((c.x + c0.x) / 2, (c.y + c0.y) / 2)), 1, 'a shared border is full cover');
    assert.equal(seven.fp.edge(...P(c.x, c.y)), 1, 'an outer hex keeps a full-cover centre');
    const dx = (c.x - c0.x) / (2 * ap), dy = (c.y - c0.y) / (2 * ap);
    const fringe = seven.fp.edge(...P(c.x + dx * 0.85 * ap, c.y + dy * 0.85 * ap));
    assert.ok(fringe < 1, 'the outer fringe thins (' + fringe.toFixed(2) + ')');
    assert.ok(!seven.fp.inside(...P(c.x + dx * 2 * ap, c.y + dy * 2 * ap)), 'the open hex beyond stays empty');
  }
  for (let i = 0; i < 6; i++) { const a = ring[i], b = ring[(i + 1) % 6]; assert.equal(seven.fp.edge(...P((a.x + b.x) / 2, (a.y + b.y) / 2)), 1, 'a border between two outer hexes is full cover'); }
  // one-hex strip: the junctions of its hexes stay full cover
  const strip = make(near => { const s0 = near(150, 560), out = []; for (let k = 0; k < 6; k++) out.push(near(s0.x + k * 135, s0.y - k * 78)); return out; });
  for (let k = 0; k < 5; k++) {
    const a = strip.forest[k], b = strip.forest[k + 1];
    assert.equal(strip.fp.edge((a.x + b.x) / 2 * strip.f, (a.y + b.y) / 2 * strip.f), 1, 'a one-hex strip stays dense across its own hex borders');
    assert.equal(strip.fp.edge(a.x * strip.f, a.y * strip.f), 1, 'a one-hex strip keeps a dense spine');
  }
  // lone hex: a dense core, thinning all round
  const lone = make(near => [near(450, 330)]), L = lone.forest[0];
  assert.equal(lone.fp.edge(L.x * lone.f, L.y * lone.f), 1, 'a lone hex keeps a dense core');
  let thin = 0;
  for (let k = 0; k < 12; k++) { const a = k * Math.PI / 6; if (lone.fp.edge((L.x + 0.8 * ap * Math.cos(a)) * lone.f, (L.y + 0.8 * ap * Math.sin(a)) * lone.f) < 1) thin++; }
  assert.ok(thin >= 9, 'a lone hex thins towards open ground on most sides (' + thin + '/12)');
  // repeatable, and varying along the edge (not a uniform halo)
  const again = make(near => [near(450, 330)]).fp;
  const kept = (fp) => { let s = ''; for (let k = 0; k < 400; k++) { const a = k * 0.0157, r = 0.6 + 0.3 * ((k * 37) % 11) / 11; s += fp.keep((L.x + r * ap * Math.cos(a * 4)) * lone.f, (L.y + r * ap * Math.sin(a * 4)) * lone.f, 0.5) ? 1 : 0; } return s; };
  assert.equal(kept(lone.fp), kept(again), 'the fringe is deterministic');
  const k1 = kept(lone.fp);
  assert.ok(/1/.test(k1) && /0/.test(k1), 'the fringe keeps some marks and drops others');
  // the renderer keeps the stand field between renders (Pass 02c relief under woods reads the same field): a stand
  // built on a kept field matches one built fresh, and no forest means no field
  const cells = lone.sc.cells.filter(c => c.t === 'forest'), field = M._imperialWoods.standField(lone.sc, cells);
  const reuse = stand(lone.sc, cells, () => false, field);
  assert.equal(kept(reuse), k1, 'a stand on a kept field thins exactly as a fresh one');
  assert.equal(reuse.edge(L.x * lone.f, L.y * lone.f), 1, 'a stand on a kept field keeps the full-cover core');
  assert.equal(M._imperialWoods.standField(lone.sc, []), null, 'no forest, no stand field');
}
// Imperial plates (Pass 05/06): glacis and fieldwork ditches print sienna; masonry, yards, buildings, works crests
// and the grid and lettering print black; water-coloured lettering prints on the blue plate.
{
  const L = M._imperial.LAYER;
  for (const k of ['glacis', 'worksDitch', 'relief']) assert.equal(L[k], 'sienna', k + ' is on the sienna plate');
  for (const k of ['scarp', 'parade', 'towers', 'worksCrest', 'yards', 'buildings', 'type']) assert.equal(L[k], 'black', k + ' is on the black plate');
  for (const k of ['water', 'hydroType']) assert.equal(L[k], 'blue', k + ' is on the blue plate');
}
// Imperial field hexes (Pass 03a): the footprint is the union of the field hexes, wandered but never a hex cookie
// cutter: it holds every field hex's centre, stays off open hexes, is repeatable, and is absent with no field hex.
{
  const I = M._imperial;
  assert.equal(typeof I.burinKit, 'function', 'burinKit is shared on the Imperial engraver');
  const d = M.newDoc({ size: 'custom', w: 200, h: 140, margin: 0, marginColor: '#ffffff' });
  Object.assign(d, { hexSize: 90, orient: 'flat', seed: 3031, hexes: {} });
  assert.equal(I.fieldFootprint(I.scene(d)), null, 'no field hexes, no field footprint');
  const cells = M.Hex.cover(d, 1).map(([q, r]) => { const [x, y] = M.Hex.center(q, r, d); return { q, r, x, y }; });
  const near = (x, y) => cells.reduce((b, c) => ((c.x - x) ** 2 + (c.y - y) ** 2 < (b.x - x) ** 2 + (b.y - y) ** 2 ? c : b));
  const field = [near(300, 250), near(435, 328), near(300, 406)], open = near(620, 250);
  for (const c of field) d.hexes[M.Hex.key(c.q, c.r)] = { e: 0, t: 'field' };
  const sc = I.scene(d), FF = I.fieldFootprint(sc), again = I.fieldFootprint(I.scene(d));
  const u = (F, x, y) => { const i = Math.round((x * sc.f - F.x0) / F.st), j = Math.round((y * sc.f - F.y0) / F.st); return i < 0 || j < 0 || i >= F.gw || j >= F.gh ? 0 : F.Uf[j * F.gw + i]; };
  for (const c of field) assert.equal(u(FF, c.x, c.y), 1, 'a field hex centre is inside the footprint');
  assert.equal(u(FF, open.x, open.y), 0, 'an open hex stays outside the footprint');
  assert.deepEqual(Array.from(FF.Uf), Array.from(again.Uf), 'the field footprint is repeatable');
  assert.equal(FF.count, 3);
}
for (const removedLook of ['ink', 'topo']) {
  const legacyMap = JSON.parse(encode(example, 'map'));
  legacyMap.style.look = removedLook;
  assert.equal(readMap(JSON.stringify(legacyMap)).style.look, 'watercolour');
  const legacyStyle = JSON.parse(encode(example.style, 'style'));
  legacyStyle.look = removedLook;
  assert.equal(readStyle(JSON.stringify(legacyStyle)).look, 'watercolour');
}
// A canal keeps its corners on import, after reopening, at road crossings, and across all 4 looks.
{
  const map = M.newDoc();
  const lines = { lines: [{ t: 'canal', p: [50, 100, 400, 100, 400, 500] }] };
  const options = { mode: 'real', only: 'all' };
  const plan = M.ImportLines.riversPlan(map, lines, options);
  M.ImportLines.applyRivers(map, plan, 'all');
  const saved = readMap(encode(map, 'map'));
  assert.equal(saved.rivers[0].canal, true);
  assert.equal(saved.rivers[0].taperStart, false);
  assert.ok(M.ImportLines.riversPlan(saved, lines, options).same);
  saved.roads.push({ id: 'road', pts: [[250, 10], [250, 250]], w: 1 });
  for (const look of ['watercolour', 'imperial', 'staff', 'operational']) {
    saved.style.look = look;
    const dense = M.densePaths(saved);
    assert.ok(dense.rivers[0].pts.every(([x, y]) => y === 100 || x === 400), 'canal stays straight in ' + look);
    assert.ok(M.bridges(saved, dense).some(b => Math.abs(b.x - 250) < 1 && Math.abs(b.y - 100) < 1));
  }
  saved.rivers[0].canal = false;
  assert.ok(!M.ImportLines.riversPlan(saved, lines, options).same);
  assert.ok(M.densePaths(saved).rivers[0].pts.some(([x, y]) => x < 400 && y < 100));
}
// Unified Village / Town / City settlement tiers, legacy migration and Operational symbols.
{
  const map = M.operationalExample(), town = map.towns[0];
  delete town.tier;
  for (const [count, tier] of [[9, 'village'], [10, 'town'], [32, 'town'], [33, 'city']]) {
    town.count = count;
    assert.equal(M.settlementTier(town), tier);
    assert.equal(M.operationalSymbol(town, map.style), tier);
  }
  map.style.opTowns = 'dots';
  assert.equal(M.operationalSymbol(town, map.style), 'village');
  map.style.opTowns = 'blocks';
  town.tier = 'village';
  assert.equal(M.operationalSymbol(town, map.style), 'town');
  map.style.opTowns = 'auto';
  delete town.tier;
  town.opSymbol = 'city';
  town.opCityCount = 83;
  const saved = readMap(encode(map, 'map'));
  assert.equal(saved.towns[0].tier, 'city');
  assert.equal(saved.towns[0].count, 83);
  assert.equal(saved.towns[0].opSymbol, undefined);
  assert.equal(saved.towns[0].opCityCount, undefined);
  assert.equal(M.operationalSymbol(saved.towns[0], saved.style), 'city');
  assert.equal(M.operationalCount(saved.towns[0], true), 83);
  // Label hierarchy across Watercolour/Staff (townLabel) and Operational (operationalLabel).
  const wcCity = M.townLabel(saved.towns[0], saved);
  const wcTown = M.townLabel(saved.towns[1], saved);
  const wcVillage = M.townLabel(saved.towns[3], saved);
  assert.equal(wcCity.text, saved.towns[0].name.toUpperCase());
  assert.ok(wcCity.size > wcTown.size && wcTown.size > wcVillage.size);
  const cityLabel = M.operationalLabel(wcCity, saved, saved.towns[0]);
  const townObj = saved.towns[1], villageObj = saved.towns[3];
  const townLabel = M.operationalLabel(wcTown, saved, townObj);
  const villageLabel = M.operationalLabel(wcVillage, saved, villageObj);
  assert.equal(cityLabel.text, saved.towns[0].name.toUpperCase());
  assert.ok(cityLabel.size > townLabel.size && townLabel.size > villageLabel.size);
  assert.equal(villageLabel.weight, 400);
  assert.equal(townLabel.weight, 600);
  assert.equal(cityLabel.weight, 500);
  assert.notEqual(villageLabel.color, townLabel.color);
  assert.equal(M.LOOKS.operational.labelFont(saved.style), 'Crimson Pro');
  saved.style.opLabelFont = 'Alegreya';
  const reopenedFont = readMap(encode(saved, 'map'));
  assert.equal(reopenedFont.style.opLabelFont, 'Alegreya');
  assert.ok(M.operationalLabel(reopenedFont.labels[0], reopenedFont).font.includes('"Alegreya"'));
  // Operational seasonal palettes, individual colour overrides and legacy preset migration.
  M.applyOperationalPalette(reopenedFont.style, 'winter');
  assert.equal(reopenedFont.style.opPreset, 'winter');
  assert.equal(reopenedFont.style.opWood, M.operationalPresets.winter.wood);
  reopenedFont.style.opWood = '#123456';
  reopenedFont.style.opBands[0] = '#abcdef';
  const customSaved = readMap(encode(reopenedFont, 'map'));
  assert.equal(customSaved.style.opWood, '#123456');
  assert.equal(customSaved.style.opBands[0], '#abcdef');
  assert.equal(M.operationalPalette(customSaved.style).wood, '#123456');
  for (const [legacy, season] of [['low', 'summer'], ['med', 'autumn'], ['ard', 'winter']]) {
    const raw = JSON.parse(encode(M.operationalExample(), 'map'));
    for (const k of Object.keys(raw.style)) if (k.startsWith('op') && k !== 'opPreset') delete raw.style[k];
    raw.style.opPreset = legacy;
    const migrated = readMap(JSON.stringify(raw));
    assert.equal(migrated.style.opPreset, season);
    assert.equal(migrated.style.opWood, M.operationalPresets[season].wood);
    assert.deepEqual(migrated.style.opBands, M.operationalPresets[season].bands);
  }
}
assert.throws(() => readStyle(encode(example, 'map')));
assert.throws(() => readMap(encode(example.style, 'style')));
assert.throws(() => readMap(JSON.stringify(example.style)));
assert.throws(() => readStyle(JSON.stringify(example)));
assert.throws(() => readStyle('{"levels":"oops"}'));
for (const patch of [{ version: 500 }, { hexSize: 0 }, { towns: {} }, { roads: [{ pts: [[0, 0], [1, null]] }] }, { labels: [null] }]) {
  assert.throws(() => readMap(JSON.stringify({ ...example, ...patch })));
}
console.log('Map, style, legacy and invalid file checks passed');

let doc = M.newDoc();
doc.kind = 'campaign';
doc.network = { nodes: Array.from({ length: 2000 }, (_, id) => ({ id, name: 'Town ' + id, x: id, y: id })) };
doc.labels = [{ text: '0' }];
const history = M.createHistory();
const start = performance.now(), size = JSON.stringify(doc).length * 2;
for (let i = 1; i <= 150; i++) {
  history.snapshot(doc);
  doc.labels[0].text = String(i);
}
assert.equal(history.depth, 150);
assert.ok(history.bytes < size * 2);
const retained = history.bytes;
for (const direction of ['undo', 'redo']) for (let i = 1; i <= 150; i++) {
  const step = history[direction](doc);
  assert.equal(step.viewOnly, false);
  doc = step.doc;
  assert.equal(doc.labels[0].text, String(direction === 'undo' ? 150 - i : i));
}
console.log('150 edits + undo/redo in %d ms, %d KiB of JSON retained vs %d KiB full copies',
  Math.round(performance.now() - start), Math.round(retained / 1024), Math.round(150 * size / 1024));
const small = M.createHistory(200);
for (let i = 0; i < 10; i++) small.snapshot({ value: String(i).repeat(40) });
assert.ok(small.bytes <= 200);
small.snapshot(doc);
assert.equal(small.depth, 1);
doc.trace = { x: 1 };
assert.ok(small.undo(doc).viewOnly);
const growing = M.createHistory(200);
growing.snapshot({ a: 1 });
growing.snapshot({ a: 2 });
growing.undo({ a: 'x'.repeat(90) });
assert.ok(growing.bytes <= 200);

async function testDrafts() {
  let current = { value: 'A' }, message, state;
  const key = 'hexmap-atelier-doc-v2', backup = key + '-previous';
  const data = new Map(), records = new Map();
  const store = { getItem: k => data.get(k) ?? null, removeItem: k => data.delete(k) };
  const db = {
    async get(id) { return records.get(id); },
    async remove(id) { records.delete(id); },
    async commit(version, current, previous) {
      if ((records.get('active')?.version ?? 0) !== version) return false;
      records.set('active', { version: version + 1, current, previous });
      return true;
    },
  };
  const make = (open = async () => db) => M.createDrafts(() => store, () => current,
    m => { message = m; }, s => { state = s; }, open);
  const write = draft => { draft.schedule(); return draft.flush(); };
  const a = make(), b = make();
  await a.load(JSON.parse);
  await write(a);
  assert.equal(data.size, 0);
  assert.equal((await b.load(JSON.parse)).value, 'A');
  current = { value: 'B' };
  await write(a);
  assert.equal(JSON.parse(a.previous()).value, 'A');
  current = { value: 'C' };
  await write(b);
  assert.match(message, /Another tab/);
  const quota = new DOMException('Full', 'QuotaExceededError');
  const commit = db.commit;
  db.commit = async () => { throw quota; };
  await write(a);
  assert.ok(a.unsaved && message.includes('full'));
  assert.equal((await make().load(JSON.parse)).value, 'B');
  db.commit = commit;
  await a.flush();
  assert.equal(a.unsaved, false);
  records.get('active').current = '{';
  const broken = make();
  assert.equal((await broken.load(JSON.parse)).value, 'B');
  await write(broken);
  assert.equal(records.get('active').current, '{');
  await broken.recover();
  assert.equal((await make().load(JSON.parse)).value, 'C');
  assert.equal(JSON.parse(broken.previous()).value, 'B');

  current = { value: 'x'.repeat(6 * 1024 * 1024), edit: 1 };
  const saving = write(broken);
  assert.equal(state, 'Saving…');
  current.edit++;
  await write(broken);
  await saving;
  assert.equal(state, 'Saved in this browser');
  assert.equal((await make().load(JSON.parse)).edit, 2);
  assert.equal(JSON.parse(broken.previous()).edit, 1);
  assert.equal(records.size, 1);

  records.clear();
  const first = '{"value":"legacy"}', older = '{"value":"previous"}';
  data.set(key, first);
  data.set(backup, older);
  for (const open of [
    async () => { throw Error('unavailable'); },
    async () => ({ ...db, commit: async () => { throw quota; } }),
    async () => ({ ...db, get: async () => undefined }),
  ]) {
    const interrupted = make(open);
    assert.equal((await interrupted.load(JSON.parse)).value, 'legacy');
    assert.match(message, /paused/);
    assert.equal(data.get(key), first);
    assert.equal(data.get(backup), older);
  }
  const resumed = make();
  assert.equal((await resumed.load(JSON.parse)).value, 'legacy');
  assert.equal(resumed.previous(), older);
  assert.equal(data.size, 0);

  records.clear();
  data.set(key, 'idb:old');
  records.set('idb:old', { current: first, previous: older });
  const migrated = make();
  assert.equal((await migrated.load(JSON.parse)).value, 'legacy');
  assert.equal(migrated.previous(), older);
  assert.equal(data.size, 0);
  assert.deepEqual([...records.keys()], ['active']);
  data.set(key, '{"value":"divergent"}');
  assert.equal((await make().load(JSON.parse)).value, 'legacy');
  assert.ok(data.has(key));
  console.log('IndexedDB migration, recovery, pending edits, quota and stale tab checks passed');
}

async function testPreviews() {
  const rows = new Map();
  const db = {
    async get(slot) { return rows.get(slot) ?? null; },
    async getMany(slots) { return slots.map(s => [s, rows.get(s) ?? null]); },
    async put(slot, value) { rows.set(slot, value); },
    async remove(slot) { rows.delete(slot); },
  };
  let releaseSlow;
  const encode = (canvas) => {
    if (canvas.slow) return new Promise(resolve => { releaseSlow = () => resolve({ blob: canvas.blob, width: 100, height: 80 }); });
    return Promise.resolve({ blob: canvas.blob, width: canvas.width || 100, height: canvas.height || 80 });
  };
  const a = M.createPreviews(async () => db, encode);
  const sigA = a.hash('{"map":"A"}'), sigB = a.hash('{"map":"B"}');
  assert.notEqual(sigA, sigB);
  assert.equal(a.hash('{"map":"A"}'), sigA);
  assert.equal(a.peek('draft', sigA), null);
  assert.equal(await a.get('draft', sigA), null);

  assert.equal(await a.saveCanvas('draft', sigA, { blob: 'imgA', width: 900, height: 600 }, { fontsReady: true }), true);
  assert.equal(a.peek('draft', sigA)?.blob, 'imgA');
  assert.equal(a.peek('draft', sigA)?.fontsReady, true);
  assert.equal(a.peek('draft', sigB), null);
  assert.equal(await a.get('draft', sigB), null);

  // Fresh instance warms from IndexedDB for synchronous peek.
  const b = M.createPreviews(async () => db, encode);
  assert.equal(b.peek('draft', sigA), null);
  await b.warm(['draft', 'example:rivoli']);
  assert.equal(b.peek('draft', sigA)?.blob, 'imgA');
  assert.equal(b.peek('draft', sigB), null);

  // Out-of-order async encodes must not let an older write overwrite a newer preview.
  const slowWrite = b.saveCanvas('draft', sigA, { slow: true, blob: 'stale' }, { fontsReady: false });
  const fastWrite = b.saveCanvas('draft', sigB, { blob: 'fresh' }, { fontsReady: true });
  assert.equal(await fastWrite, true);
  releaseSlow();
  assert.equal(await slowWrite, false);
  assert.equal(b.peek('draft', sigB)?.blob, 'fresh');
  assert.equal(rows.get('draft').blob, 'fresh');

  // Storage failures degrade cleanly without throwing while keeping in-memory cache intact.
  const quota = new DOMException('Full', 'QuotaExceededError');
  const failing = M.createPreviews(async () => ({ ...db, put: async () => { throw quota; } }), encode);
  assert.equal(await failing.put('example:rivoli', failing.exampleSig('rivoli'), 'memBlob', { fontsReady: true }), false);
  assert.equal(failing.peek('example:rivoli', failing.exampleSig('rivoli'))?.blob, 'memBlob');
  const offline = M.createPreviews(async () => { throw Error('blocked'); }, encode);
  await offline.warm(['draft']);
  assert.equal(await offline.get('draft', sigA), null);

  // Instant localStorage preview round-trips and degrades cleanly when storage throws.
  const ls = new Map();
  const memStorage = () => ({
    getItem: k => ls.get(k) ?? null,
    setItem: (k, v) => ls.set(k, v),
    removeItem: k => ls.delete(k),
  });
  const instantCache = M.createPreviews(async () => db, encode, memStorage);
  assert.equal(instantCache.saveInstant({ slot: 'draft', sig: sigB, hasMap: true, name: 'Current map' }, 'data:image/jpeg;base64,abc'), true);
  assert.equal(instantCache.readInstant()?.sig, sigB);
  assert.equal(instantCache.readInstant()?.img, 'data:image/jpeg;base64,abc');
  instantCache.clearInstant();
  assert.equal(instantCache.readInstant(), null);
  const blockedLs = M.createPreviews(async () => db, encode, () => { throw Error('denied'); });
  assert.equal(blockedLs.saveInstant({ slot: 'draft', sig: sigB }, 'data:image/jpeg;base64,abc'), false);
  assert.equal(blockedLs.readInstant(), null);
  console.log('Home preview cache checks passed');
}

Promise.all([testDrafts(), testPreviews()]).catch(error => { console.error(error); process.exitCode = 1; });
