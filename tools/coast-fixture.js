/* Real coastline fixtures for tools/check-coast.js: the ocean rings of OpenFreeMap's tiles (© OpenMapTiles,
   © OpenStreetMap contributors, ODbL) over a few test maps, as js/coast.js reads them, saved to tools/fixtures/.
   Usage: node tools/coast-fixture.js            (fetches the fixtures that are missing)
          node tools/coast-fixture.js --again    (fetches them all again)
   Each fixture holds the tiles for the default detail and for the finest. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'fixtures');
const ctx = { window: { MM: {} }, Math, JSON, Object, Array, Map, Set, Float32Array, Float64Array, Uint8Array, Int32Array, DataView, TextDecoder, Number, String, Infinity, NaN, console, fetch, setTimeout };
ctx.window.window = ctx.window;
vm.createContext(ctx);
for (const f of ['js/util.js', 'js/hex.js', 'js/geo.js', 'js/sources.js', 'js/mvt.js', 'js/osm.js', 'js/import.js', 'js/coast.js'])
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
const MM = ctx.window.MM;

// the test maps: centre, metres per hex, size in hexes (across flats × rows); shared with check-coast.js
const MAPS = require('./fixtures/coast-maps.json');
const SQ3 = Math.sqrt(3);
function makeDoc(m) {
  const hexSize = 40, mpu = m.mph / (hexSize * SQ3), width = Math.round(m.cols * hexSize * SQ3), height = Math.round(m.rows * hexSize * 1.5);
  return { width, height, hexSize, orient: 'pointy', gridOffset: { x: 0, y: 0 }, gridAnchor: true, hexes: {}, geo: { lat: m.lat, lon: m.lon, x: width / 2, y: height / 2, mpu } };
}
// rings as flat integer lists: smaller files
const pack = (raw) => ({ z: raw.z, extent: raw.extent, version: raw.version, tiles: raw.tiles.map((t) => ({ z: t.z, x: t.x, y: t.y, tx: t.tx, rings: t.rings.map((R) => R.flat()) })) });

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const again = process.argv.includes('--again');
  for (const m of MAPS) {
    const file = path.join(OUT, `coast-${m.name}.json`);
    if (fs.existsSync(file) && !again) continue;
    const doc = makeDoc(m), out = { name: m.name, sets: {} };
    for (const d of [MM.Coast.DETAIL, MM.Coast.MIN]) {
      const z = MM.Coast.plan(doc, d).z;
      if (out.sets[z]) continue;
      process.stdout.write(`${m.name}: zoom ${z}… `);
      const raw = await MM.Coast.read(doc, { detail: d });
      out.sets[z] = pack(raw);
      console.log(`${raw.tiles.length} tiles, ${raw.tiles.reduce((n, t) => n + t.rings.length, 0)} rings`);
    }
    fs.writeFileSync(file, JSON.stringify(out));
    console.log(`  ${path.relative(ROOT, file)}: ${(fs.statSync(file).size / 1024).toFixed(0)} KiB`);
  }
})().catch((e) => { console.error(e); process.exit(1); });
