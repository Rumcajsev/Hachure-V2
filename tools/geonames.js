/* Build the settlement tiles the app's Settlements check layer reads, from GeoNames (CC-BY 4.0). Run once:
     node tools/geonames.js [rawDir=data/geonames-raw] [outDir=data/places]
   Downloads allCountries.zip (~420 MB) and alternateNamesV2.zip (~200 MB) from download.geonames.org into rawDir
   if they are not there yet, then streams them through `unzip -p` (macOS / Linux), so nothing is unpacked to disk.
   Keeps populated places (feature class P, every feature code: towns, villages, hamlets, sections, and historical,
   abandoned and destroyed places) with their historic names, and writes 1° tiles named after their south-west corner:
     outDir/N50E004.js:  (window.PLACES = window.PLACES || {})["N50E004"] = [[id, name, lat, lon, code, population, historic?], …]
   historic is a list of [name, language, period?] from the alternate names flagged historic. Places in a tile are
   sorted by population, largest first. outDir/_meta.js lists the tiles and the build date.
   The app loads tiles with <script> tags, because a page opened from disk (file://) cannot fetch local files.
   Both folders are git-ignored (data/). */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const ROOT = path.join(__dirname, '..');
const RAW = path.resolve(process.argv[2] || path.join(ROOT, 'data', 'geonames-raw'));
const OUT = path.resolve(process.argv[3] || path.join(ROOT, 'data', 'places'));
const DUMP = 'https://download.geonames.org/export/dump/';
// alternate-name "languages" that are really codes, links or postcodes
const NOT_NAMES = new Set(['link', 'wkdt', 'post', 'iata', 'icao', 'faac', 'tcid', 'unlc', 'abbr', 'phon', 'piny', 'fr_1793']);

const tileName = (lat, lon) => {
  const la = Math.floor(lat), lo = Math.floor(lon);
  return `${la < 0 ? 'S' : 'N'}${String(Math.abs(la)).padStart(2, '0')}${lo < 0 ? 'W' : 'E'}${String(Math.abs(lo)).padStart(3, '0')}`;
};

async function download(file) {
  const dest = path.join(RAW, file);
  if (fs.existsSync(dest)) return dest;
  fs.mkdirSync(RAW, { recursive: true });
  console.log('downloading', DUMP + file);
  const res = await fetch(DUMP + file);
  if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest + '.part'));
  fs.renameSync(dest + '.part', dest);
  return dest;
}

// every line of one file inside a zip, streamed
async function* zipLines(zip, entry) {
  const p = spawn('unzip', ['-p', zip, entry], { stdio: ['ignore', 'pipe', 'inherit'] });
  const done = new Promise((res, rej) => p.on('close', (c) => (c ? rej(new Error(`unzip ${entry} exited with ${c}`)) : res())));
  yield* readline.createInterface({ input: p.stdout, crlfDelay: Infinity });
  await done;
}

async function main() {
  const allZip = await download('allCountries.zip'), altZip = await download('alternateNamesV2.zip');

  // historic names: geonameid -> [[name, language, period?], …]
  console.log('reading historic names…');
  const hist = new Map();
  let nh = 0;
  for await (const line of zipLines(altZip, 'alternateNamesV2.txt')) {
    const c = line.split('\t');
    if (c[7] !== '1' || NOT_NAMES.has(c[2]) || !c[3]) continue;
    const id = +c[1], period = c[8] || c[9] ? `${c[8] || ''}–${c[9] || ''}` : '';
    const e = period ? [c[3], c[2] || '', period] : [c[3], c[2] || ''];
    if (!hist.has(id)) hist.set(id, []);
    hist.get(id).push(e);
    nh++;
  }
  console.log(`  ${nh} historic names for ${hist.size} features`);

  // populated places, bucketed by 1° tile
  console.log('reading populated places…');
  const tiles = new Map();
  let np = 0, withHist = 0;
  for await (const line of zipLines(allZip, 'allCountries.txt')) {
    const c = line.split('\t');
    if (c[6] !== 'P') continue;
    const id = +c[0], lat = +c[4], lon = +c[5];
    if (!isFinite(lat) || !isFinite(lon)) continue;
    const rec = [id, c[1], +lat.toFixed(5), +lon.toFixed(5), c[7], +c[14] || 0];
    const h = hist.get(id);
    if (h) { rec.push(h); withHist++; }
    const t = tileName(lat, lon);
    if (!tiles.has(t)) tiles.set(t, []);
    // stored as its own JSON text at once: the name is a slice of the whole line (alternate names and all), and
    // keeping the slice would keep every line in memory
    tiles.get(t).push({ pop: rec[5], json: JSON.stringify(rec) });
    np++;
    if (np % 1e6 === 0) console.log(`  ${np / 1e6}M places…`);
  }
  console.log(`  ${np} places (${withHist} with historic names) in ${tiles.size} tiles`);

  // write: clear old tiles first, so a rebuild leaves none behind
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (/^([NS]\d\d[EW]\d\d\d|_meta)\.js$/.test(f)) fs.unlinkSync(path.join(OUT, f));
  let bytes = 0;
  for (const [t, list] of tiles) {
    list.sort((a, b) => b.pop - a.pop);
    const js = `(window.PLACES = window.PLACES || {})[${JSON.stringify(t)}] = [\n${list.map((r) => r.json).join(',\n')}\n];\n`;
    fs.writeFileSync(path.join(OUT, t + '.js'), js);
    bytes += js.length;
  }
  const meta = { built: new Date().toISOString().slice(0, 10), places: np, tiles: [...tiles.keys()].sort() };
  fs.writeFileSync(path.join(OUT, '_meta.js'), `window.PLACES_META = ${JSON.stringify(meta)};\n`);
  console.log(`wrote ${tiles.size} tiles, ${(bytes / 1048576).toFixed(0)} MB, to ${OUT}`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { tileName };
