const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const ctx = vm.createContext({ window: {}, structuredClone, setTimeout, clearTimeout, console });
for (const name of ['util', 'hex', 'styles', 'kinds', 'geo', 'campaign', 'areas', 'render', 'render-ink', 'render-topo', 'render-staff', 'render-operational', 'generator', 'files', 'history', 'drafts']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js', name + '.js'), 'utf8'), ctx, { filename: name });
}
const M = ctx.window.MM, { readMap, readStyle, encode } = M.Files;
const area = M.Areas.setup(M.newDoc({ size: 'A5' }), { terrain: 4 });
M.Areas.generate(area);
const campaign = M.newDoc();
M.Campaign.setup(campaign, { lat: 51, lon: 19, widthKm: 100, terrain: 1000 });
campaign.heights = { at: { q: 0, r: 0 }, hexes: { '0,0': [1, 0, 2] } };
const example = M.generateMap(M.newDoc(), 1797);
for (const doc of [example, M.staffExample(), M.operationalExample(), campaign, area]) {
  const reopened = readMap(encode(doc, 'map'));
  assert.equal(reopened.style.look, doc.style.look);
  assert.equal(JSON.stringify(reopened.hexes), JSON.stringify(doc.hexes));
  assert.equal(readMap(JSON.stringify(doc)).width, doc.width);
  assert.equal(readStyle(encode(doc.style, 'style')).look, doc.style.look);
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
testDrafts().catch(error => { console.error(error); process.exitCode = 1; });
