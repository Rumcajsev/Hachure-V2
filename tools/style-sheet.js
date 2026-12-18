/* Generates a self-contained HTML comparison sheet rendering a kitchen-sink Hex map,
   an Area map, and a Point-to-Point Campaign map across every look registered in MM.LOOKS.
   Usage: node tools/style-sheet.js [output.html] */
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const outPath = process.argv[2] ? path.resolve(process.argv[2]) : path.join(root, 'style-sheet.html');

// Discover every script loaded by index.html up through generator.js so new render-*.js looks are picked up automatically.
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script\s+src="(js\/[^"]+\.js)"><\/script>/g)]
  .map(m => m[1])
  .filter(f => !/(geo-panel|network-panel|geo-picker|files|history|drafts|export|new-map|app|trace|sources|coverage|mvt|osm|places|import)\.js$/.test(f));

const bundle = scripts
  .map(f => fs.readFileSync(path.join(root, f), 'utf8'))
  .join('\n;\n')
  .replace(/<\/script>/gi, '<\\/script>');

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Hachure Style Parity Sheet</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: var(--font-sans, system-ui, sans-serif); color: var(--foreground, #eee); }
  .stack { display: flex; flex-direction: column; gap: 10px; }
  .card { background: var(--card, rgba(128,128,128,0.08)); border: 1px solid var(--border, rgba(128,128,128,0.2)); border-radius: var(--radius, 8px); padding: 9px; }
  .head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-bottom: 4px; }
  .head h3 { margin: 0; font-size: 13px; font-weight: 600; }
  .head span { font-size: 11px; color: var(--muted-foreground, #888); }
  .swatches { display: flex; gap: 4px; align-items: center; }
  .sw { width: 11px; height: 11px; border-radius: 2px; border: 1px solid rgba(128,128,128,0.35); display: inline-block; }
  .sub { font-size: 11px; font-weight: 600; color: var(--muted-foreground, #999); margin: 5px 0 3px; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  canvas { display: block; width: 100%; height: auto; border-radius: 4px; }
</style>
</head>
<body>
<div class="stack" id="out"></div>
<script>
${bundle}
</script>
<script>
(function () {
  const MM = window.MM, H = MM.Hex;

  function kitchenSinkHex() {
    const d = MM.newDoc({ size: 'custom', w: 280, h: 140, margin: 0, marginColor: '#ffffff' });
    d.hexSize = 68; d.orient = 'flat'; d.seed = 1797;
    d.style.gridMode = 'lines'; d.style.gridAlpha = 0.4; d.style.gridHand = 0;
    d.style.roadWidth = 0.065; d.style.buildingScale = 0.78;
    const at = (c, r) => H.center(c, r - Math.floor(c / 2), d);
    for (const [q, r] of H.cover(d, 1)) {
      const [x, y] = H.center(q, r, d);
      const u = x / d.width, v = y / d.height;
      let e = 0, t;
      const hill = 4.6 * (1 - Math.hypot((u - 0.88) / 0.18, (v - 0.18) / 0.28));
      if (hill > 0.5) e = Math.min(5, Math.round(hill));
      if (u < 0.16 && v < 0.34) t = 'forest';
      else if (u < 0.16 && v > 0.68) t = 'marsh';
      else if (u > 0.82 && v > 0.68) t = 'field';
      else if (Math.hypot((u - 0.42) / 0.08, (v - 0.14) / 0.1) < 1) t = 'water';
      if (e || t) d.hexes[H.key(q, r)] = t ? { e, t } : { e };
    }
    // Field parcels: lines, pale, cross, orchard
    d.parcels.push(
      { id: 'p1', seed: 1, tint: 'yellow', tintStrength: 1, texture: 'lines', angle: 20, thickness: 0.7, strength: 0.65, pts: [[40, 175], [160, 175], [155, 290], [40, 290]] },
      { id: 'p2', seed: 2, tint: 'green', tintStrength: 1, texture: 'orchard', angle: 10, thickness: 0.8, strength: 0.8, pts: [[170, 175], [295, 175], [295, 290], [165, 290]] },
      { id: 'p3', seed: 3, tint: 'light', tintStrength: 1, texture: 'cross', angle: 35, thickness: 0.6, strength: 0.65, pts: [[40, 305], [155, 305], [150, 420], [40, 420]] }
    );
    // Waterways: meandering river, tapered brook, straight canal, big river + island
    d.rivers.push(
      { id: 'rv1', size: 0.18, pts: [[430, -20], [460, 180], [410, 380], [460, 560], [430, 720]] },
      { id: 'bk1', size: 0.045, taperStart: true, pts: [[260, 420], [340, 410], [415, 385]] },
      { id: 'cn1', size: 0.13, canal: true, pts: [[730, -20], [730, 250], [920, 250], [920, 720]] }
    );
    d.bigRivers.push(
      { id: 'br1', island: false, pts: [[530, 560], [670, 540], [700, 680], [510, 685]] },
      { id: 'br2', island: true, pts: [[585, 595], [635, 590], [640, 640], [580, 642]] }
    );
    // Roads & railroad: main, secondary, track, railroad (auto railroad bridges over river & canal)
    d.roads.push(
      { id: 'rd1', cls: 'main', w: 1.5, pts: [[20, 340], [420, 340], [600, 340], [920, 340], [1180, 340], [1380, 340]] },
      { id: 'rd2', cls: 'road', w: 1.0, pts: [[20, 510], [445, 510], [920, 510], [1380, 510]] },
      { id: 'rd3', cls: 'track', w: 0.55, pts: [[600, 340], [600, 140], [820, 110]] },
      { id: 'rd4', cls: 'railroad', w: 1.0, pts: [[20, 440], [435, 440], [720, 430], [920, 420], [1220, 390], [1380, 370]] }
    );
    // Crossings: auto bridge, ford, railroad bridge
    d.crossings.push(
      { id: 'x1', x: 448, y: 510, kind: 'ford' },
      { id: 'x2', x: 920, y: 510, kind: 'railroad' }
    );
    // Entrenchment & Forts
    d.works.push({ id: 'w1', pts: [[980, 160], [1080, 210], [1160, 180]], flip: false, smooth: false });
    d.forts.push(
      { id: 'f1', x: 1120, y: 520, shape: 'bastion', sides: 4, size: 1.15, rot: 0, bastion: 1, ravelins: true, barracks: true },
      { id: 'f2', x: 1295, y: 520, shape: 'star', sides: 5, size: 0.9, rot: 12, bastion: 1, ravelins: false, barracks: true }
    );
    // Settlements: Village, Bastioned Town, Stone City
    const pV = at(6, 2), pT = at(8, 3), pC = at(11, 3);
    d.towns.push(
      MM.makeTown(d, pV[0], pV[1], 'Village', { tier: 'village', walls: 'wall', ground: 'pale', seed: 11, labelDx: 0, labelDy: 46 }),
      MM.makeTown(d, pT[0], pT[1], 'Bastion Town', { tier: 'town', walls: 'bastion', rampart: 'earth', ground: 'grey', seed: 22, labelDx: 0, labelDy: 78 }),
      MM.makeTown(d, pC[0], pC[1], 'Stone City', { tier: 'city', walls: 'bastion', rampart: 'stone', ground: 'rose', seed: 33, labelDx: 0, labelDy: 88 })
    );
    // Lone buildings: block, pair, L, U
    d.houses.push(
      { id: 'h1', x: 310, y: 315, shape: 'block', size: 1.1, rot: 0 },
      { id: 'h2', x: 365, y: 315, shape: 'pair', size: 1.1, rot: 0 },
      { id: 'h3', x: 310, y: 365, shape: 'L', size: 1.15, rot: 0 },
      { id: 'h4', x: 365, y: 365, shape: 'U', size: 1.15, rot: 0 }
    );
    d.markers.push({ id: 'm1', x: at(2, 4)[0], y: at(2, 4)[1], text: 'A' });
    d.labels.push({ id: 'lb1', text: 'Style Parity Sheet', x: 180, y: 55, size: 22, weight: 700, font: 'Georgia', color: '#2b241d' });
    return d;
  }

  function areaDemo() {
    const d = MM.Areas.setup(MM.newDoc({ size: 'custom', w: 180, h: 110, margin: 0, marginColor: '#ffffff' }), { terrain: 5, min: 28, max: 60 });
    d.seed = 21; d.style.areaNumberSize = 4;
    for (const [q, r] of H.cover(d, 1)) {
      const [x, y] = H.center(q, r, d), u = x / d.width, v = y / d.height;
      const e = Math.max(0, Math.min(3, Math.round(2.6 * (1 - Math.hypot((u - 0.78) / 0.28, (v - 0.3) / 0.34)))));
      const t = Math.hypot((u - 0.22) / 0.2, (v - 0.32) / 0.26) < 1 ? 'forest' : u > 0.58 && v > 0.65 ? 'field' : u < 0.25 && v > 0.72 ? 'marsh' : undefined;
      if (e || t) d.hexes[H.key(q, r)] = t ? { e, t } : { e };
    }
    d.rivers.push({ id: 'rv1', size: 0.7, pts: [[310, -20], [380, 180], [450, 350], [390, 570]] });
    d.roads.push({ id: 'rd1', cls: 'main', w: 1.5, pts: [[-10, 280], [340, 270], [580, 300], [910, 240]] });
    MM.Areas.generate(d);
    return d;
  }

  function campaignDemo() {
    const d = MM.newDoc({ size: 'custom', w: 180, h: 110, margin: 0, marginColor: '#ffffff' });
    d.kind = 'campaign'; d.style = MM.Kinds.startStyle('campaign', d.style, 'hex');
    d.style.netLabel = 3.5; d.style.netKeyLabel = 4.4; d.style.netDot = 1; d.style.netKeyDot = 1.5;
    d.hexSize = 14; d.seed = 33;
    for (const [q, r] of H.cover(d, 1)) {
      const [x, y] = H.center(q, r, d), u = x / d.width, v = y / d.height;
      const e = Math.max(0, Math.min(3, Math.round(3 * (1 - Math.hypot((u - 0.25) / 0.3, (v - 0.75) / 0.32)))));
      const t = Math.hypot((u - 0.75) / 0.22, (v - 0.26) / 0.24) < 1 ? 'forest' : undefined;
      if (e || t) d.hexes[H.key(q, r)] = t ? { e, t } : { e };
    }
    d.rivers.push({ id: 'rv1', size: 0.65, pts: [[500, -20], [465, 200], [535, 390], [485, 570]] });
    const nodes = [
      { id: '1', name: 'Warszawa', x: 215, y: 140, key: true, pop: 120000 },
      { id: '2', name: 'Radom', x: 260, y: 365, key: false, pop: 24000 },
      { id: '3', name: 'Lublin', x: 685, y: 185, key: true, pop: 65000 },
      { id: '4', name: 'Sandomierz', x: 585, y: 425, key: false, pop: 18000 },
      { id: '5', name: 'Pulawy', x: 465, y: 240, key: false, pop: 14000 },
    ];
    const edges = [
      { id: 'c1-5', a: '1', b: '5', km: 28, major: true }, { id: 'c5-3', a: '5', b: '3', km: 24, major: true },
      { id: 'c1-2', a: '1', b: '2', km: 31, major: false }, { id: 'c2-5', a: '2', b: '5', km: 26, major: false },
      { id: 'c2-4', a: '2', b: '4', km: 35, major: false }, { id: 'c5-4', a: '5', b: '4', km: 27, major: false },
      { id: 'c3-4', a: '3', b: '4', km: 34, major: false },
    ];
    d.network = { nodes, edges, show: 'km', params: { spacing: 15, meander: 0.2 }, edits: { removed: [], pinned: [], keys: {}, moved: {}, links: {}, major: {}, shapes: {} } };
    const byId = new Map(nodes.map(n => [n.id, n]));
    for (const e of edges) {
      const A = byId.get(e.a), B = byId.get(e.b);
      d.roads.push({ id: e.id, net: true, cls: e.major ? 'main' : 'road', w: e.major ? 1.7 : 1, pts: [[A.x, A.y], [(A.x + B.x) / 2, (A.y + B.y) / 2 - 12], [B.x, B.y]] });
    }
    return d;
  }

  const out = document.getElementById('out');
  for (const look of Object.values(MM.LOOKS)) {
    const card = document.createElement('div'); card.className = 'card';
    const head = document.createElement('div'); head.className = 'head';
    const h3 = document.createElement('h3'); h3.textContent = look.label + ' (' + look.name + ')';
    const sw = look.swatches(MM.DEFAULT_STYLE);
    const swRow = document.createElement('div'); swRow.className = 'swatches';
    for (const c of [...sw.levels, sw.terrain.forest, sw.terrain.field, sw.terrain.water, sw.terrain.marsh]) {
      const dot = document.createElement('span'); dot.className = 'sw'; dot.style.background = c; swRow.appendChild(dot);
    }
    head.append(h3, swRow);
    const hexDoc = kitchenSinkHex(); hexDoc.style.look = look.name;
    const areaDoc = areaDemo(); areaDoc.style.look = look.name;
    const campDoc = campaignDemo(); campDoc.style.look = look.name;
    const sub1 = document.createElement('div'); sub1.className = 'sub'; sub1.textContent = 'Hex (all terrains, elevation 0–5, parcels & orchard, river/brook/canal/big river, roads & railroad, bridge/ford/RR, works, forts, Village/Town/City, houses, marker)';
    const pair = document.createElement('div'); pair.className = 'pair';
    const c1 = document.createElement('div'); c1.innerHTML = '<div class="sub">Area map</div>'; c1.appendChild(MM.renderMap(areaDoc, 0.55));
    const c2 = document.createElement('div'); c2.innerHTML = '<div class="sub">Point-to-Point Campaign</div>'; c2.appendChild(MM.renderMap(campDoc, 0.55));
    pair.append(c1, c2);
    card.append(head, sub1, MM.renderMap(hexDoc, 0.6), pair);
    out.appendChild(card);
  }
})();
</script>
</body>
</html>
`;

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, page);
console.log('Wrote style parity sheet:', outPath, '(' + Math.round(page.length / 1024) + ' KB)');
