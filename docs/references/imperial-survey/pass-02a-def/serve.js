/* Pass 02a-DEF render server (experiment only). Serves the repo read-only and accepts PNGs from harness.html.
   Usage: node docs/references/imperial-survey/pass-02a/serve.js [port]
   then open http://localhost:<port>/docs/references/imperial-survey/pass-02a-def/harness.html?post=1
   POST /save/<name>.png writes into ./img, POST /log appends to ./render-log.txt, POST /done exits. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const here = __dirname, root = path.resolve(here, '../../../..'), port = +process.argv[2] || 8765;
const types = { '.webp': 'image/webp', '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.css': 'text/css', '.json': 'application/json' };
fs.writeFileSync(path.join(here, 'render-log.txt'), '');
http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      if (url.startsWith('/save/')) {
        const name = path.basename(url.slice(6));
        fs.writeFileSync(path.join(here, 'img', name), body);
      } else if (url === '/log') {
        fs.appendFileSync(path.join(here, 'render-log.txt'), body.toString() + '\n');
        process.stdout.write(body.toString() + '\n');
      } else if (url === '/done') { res.end('ok'); setTimeout(() => process.exit(0), 200); return; }
      res.end('ok');
    });
    return;
  }
  const file = path.join(root, url);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end('404'); return; }
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  fs.createReadStream(file).pipe(res);
}).listen(port, () => console.log('pass-02a-def server on http://localhost:' + port));
