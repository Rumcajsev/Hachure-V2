/* node tools/check-ui.js: the inspector builds every setting from js/ui.js (docs/settings-components.md).
   Fails when a panel hand-builds a field, select, checkbox or slider instead of using MM.ui, and checks the slider
   track mapping the components share. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');

// Files that build inspector settings. js/ui.js and js/colours.js are the components themselves.
const PANELS = ['js/app.js', 'js/geo-panel.js', 'js/network-panel.js', 'js/coast-panel.js'];
// [pattern, why it is not allowed]
const RULES = [
  [/\b(?:el|mk)\(\s*['"](?:select|textarea)['"]/, 'a hand-built select or text area: use MM.ui.select or MM.ui.text'],
  [/\b(?:el|mk)\(\s*['"]input['"](?![^)]*type\s*:\s*['"](?:file|hidden)['"])/, 'a hand-built input: use MM.ui.toggle, stepper, slider or text'],
  [/createElement\(\s*['"](?:input|select|textarea)['"]\)/, 'a hand-built field: use MM.ui'],
  [/className:\s*['"]val['"]/, 'a slider readout span: MM.ui.slider shows its own value'],
  [/settingSegments|layoutSegments\b(?!\()/, 'old segment markup: use MM.ui.segments'],
];
const problems = [];
for (const file of PANELS) {
  fs.readFileSync(path.join(root, file), 'utf8').split('\n').forEach((line, i) => {
    for (const [re, why] of RULES) if (re.test(line)) problems.push(`${file}:${i + 1}: ${why}\n    ${line.trim().slice(0, 140)}`);
  });
}
if (problems.length) {
  console.error('Inspector controls must come from js/ui.js (see docs/settings-components.md):\n' + problems.join('\n'));
  process.exit(1);
}
console.log('  ok   inspector panels use MM.ui for every field');

// the component library has every control the guide lists
const ctx = vm.createContext({ window: { MM: {} } });
vm.runInContext(fs.readFileSync(path.join(root, 'js/ui.js'), 'utf8'), ctx, { filename: 'ui.js' });
const ui = ctx.window.MM.ui;
for (const name of ['section', 'disclosure', 'row', 'hint', 'toggle', 'segments', 'chips', 'select', 'stepper', 'slider', 'text', 'button', 'buttons', 'colour'])
  assert.equal(typeof ui[name], 'function', `MM.ui.${name} is missing`);
const guide = fs.readFileSync(path.join(root, 'docs/settings-components.md'), 'utf8');
for (const name of ['disclosure', 'toggle', 'segments', 'chips', 'select', 'stepper', 'slider', 'text', 'button', 'colour'])
  assert.ok(guide.includes('MM.ui.' + name), `docs/settings-components.md does not describe MM.ui.${name}`);
console.log('  ok   MM.ui has every component in the guide');

// slider track: the default sits in the middle with a detent, both halves reach the ends, logarithmic halves
{
  const m = ui.sliderMap({ min: 0.01, max: 1, def: 0.1, step: 0.005, log: true });
  assert.equal(m.toPos(0.1), 0.5);
  assert.equal(m.fromPos(0.5), 0.1);
  assert.equal(m.fromPos(0.505), 0.1, 'detent at the default');
  assert.equal(m.toPos(0.01), 0);
  assert.equal(m.toPos(1), 1);
  assert.ok(Math.abs(m.toPos(Math.sqrt(0.1 * 1)) - 0.75) < 1e-9, 'each half is logarithmic');
  const lin = ui.sliderMap({ min: 0, max: 1, step: 0.05 });
  assert.equal(lin.centred, false);
  assert.equal(lin.fromPos(0.5), 0.5);
  assert.equal(lin.fromPos(0.52), 0.5, 'snaps to the step');
  const end = ui.sliderMap({ min: 0, max: 2, def: 0, step: 0.1 });
  assert.equal(end.centred, false, 'a default at an end keeps a plain track');
}
console.log('  ok   slider track mapping');
console.log('ui checks passed');
