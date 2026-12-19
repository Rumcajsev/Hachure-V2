// Exercise the production adapter without loading Umami or sending requests.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../js/analytics.js'), 'utf8');
function run(origin, doNotTrack) {
  const events = [], listeners = {}, MM = { Kinds: { of: d => d.kind } };
  let script, flush;
  const document = {
    createElement: () => ({ dataset: {} }),
    head: { append: s => { script = s; } },
    getElementById: () => document,
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  const window = { MM, umami: { track: fn => events.push(fn({
    website: script.dataset.websiteId, hostname: 'hachure.app', url: '/?secret', title: 'secret', referrer: 'secret',
  })) } };
  vm.runInNewContext(source, { window, document, navigator: { doNotTrack }, location: { origin },
    setInterval: fn => { flush = fn; }, performance });
  script?.onload();
  return { script, events, MM, flush, window };
}
const origin = 'https://hachure.app';
assert.equal(run('http://localhost').script, undefined);
assert.equal(run('https://preview.hachure.app').script, undefined);
assert.equal(run(origin, '1').script, undefined);
const { script, events, MM, flush, window: browser } = run(origin);
assert.equal(script.dataset.autoTrack, 'false');
const doc = { kind: 'hex', style: { look: 'secret' }, labels: ['secret'] };
for (let i = 0; i < 2; i++) {
  MM.analytics.checkpoint();
  MM.analytics.edit(doc, 'road');
  MM.analytics.edit(doc, 'road');
}
MM.analytics.event('export-success', doc, { dpi: 300 });
flush();
flush();
assert.equal(events.filter(e => e.name === 'tool-used').length, 1);
assert.equal(events.find(e => e.name === 'tool-edits').data.count, 2);
assert.equal(events.filter(e => e.name === 'session-summary').length, 1);
assert.equal(events.find(e => e.name === 'session-summary').data.exports, 1);
assert.ok(!JSON.stringify(events).includes('secret'));
browser.umami.track = () => { throw Error('blocked'); };
MM.analytics.event('export-success', doc);
console.log('Analytics checks passed');
