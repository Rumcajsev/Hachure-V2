/* node tools/check.js [--node-only]. Browser tests use an isolated loopback origin. */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const root = path.join(__dirname, '..');
function run(...args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) process.exit(1);
}
for (const dir of ['js', 'tools']) for (const f of fs.readdirSync(path.join(root, dir))) {
  if (f.endsWith('.js')) run('--check', dir + '/' + f);
}
run('tools/check-editor.js');
run('tools/check-ui.js');
run('tools/check-analytics.js');
if (!process.argv.includes('--browser-only')) {
  run('tools/check-layout.js');
  run('tools/check-areas.js');
  run('tools/check-path-snap.js');
  run('tools/check-area-terrain.js');
  // It reads the local GeoNames tiles, which a fresh clone (and Cloudflare's build) does not have.
  if (fs.existsSync(path.join(root, 'data/places/_meta.js'))) run('tools/check-campaign.js');
  else console.log('Skipping tools/check-campaign.js: no data/places/ (run node tools/geonames.js).');
  run('tools/check-coast.js');
}
if (process.argv.includes('--node-only')) process.exit(0);
const server = http.createServer((req, res) => {
  const file = req.url.slice(1);
  if (req.method === 'POST' && ['pass', 'fail'].includes(file) && req.headers.origin === origin()) {
    res.end('done');
    console.log('Browser checks:', file);
    process.exitCode = file === 'pass' ? 0 : 1;
    server.close();
    return;
  }
  if (!/^(index\.html|tools\/check-browser\.html|js\/[\w-]+\.js|assets\/brand\/(saddle\.svg|BarlowCondensed-SemiBold-latin(-ext)?\.woff2|SourceSans3-latin(-ext)?\.woff2)|assets\/fonts\/[\w-]+\.woff2|assets\/[\w-]+\.jpg|css\/(fonts|app|ui)\.css)$/.test(file)) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Content-Type', file.endsWith('.woff2') ? 'font/woff2' : file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.jpg') ? 'image/jpeg' : file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'self' blob: data: 'unsafe-inline'");
  fs.createReadStream(path.join(root, file)).on('error', () => res.writeHead(404).end()).pipe(res);
});
const origin = () => 'http://127.0.0.1:' + server.address().port;
server.listen(0, '127.0.0.1', () => console.log('Open ' + origin() + '/tools/check-browser.html to run browser checks.'));
