/* node tools/build.js — copies the runtime app into dist/ for Cloudflare Pages.
   Only index.html, privacy.html, css/, js/ and assets/ ship; docs, experiments, tools and data stay out. */
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist);
for (const dir of ['css', 'js', 'assets']) {
  fs.cpSync(path.join(root, dir), path.join(dist, dir), {
    recursive: true,
    filter: src => path.basename(src) !== '.DS_Store',
  });
}

// Cloudflare sets CF_PAGES_COMMIT_SHA; fall back to git for local builds.
let sha = process.env.CF_PAGES_COMMIT_SHA || '';
if (!sha) try { sha = execSync('git rev-parse HEAD', { cwd: root }).toString().trim(); } catch {}
const build = { sha: sha.slice(0, 12), branch: process.env.CF_PAGES_BRANCH || '', date: new Date().toISOString() };
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const stamp = `<script>window.MM_BUILD=${JSON.stringify(build)}</script>\n`;
if (!html.includes('</head>')) throw new Error('index.html has no </head> to stamp the build into');
fs.writeFileSync(path.join(dist, 'index.html'), html.replace('</head>', stamp + '<script defer src="js/analytics.js"></script>\n</head>'));
fs.copyFileSync(path.join(root, 'privacy.html'), path.join(dist, 'privacy.html'));

// Files are not content-hashed yet, so everything revalidates; the browser still
// reuses its copy when Cloudflare answers 304. Keep a Referer: tile servers and
// Nominatim expect one.
fs.writeFileSync(path.join(dist, '_headers'), `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Cache-Control: public, max-age=0, must-revalidate

/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=86400
`);

const site = 'https://hachure.app';
fs.writeFileSync(path.join(dist, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`);
fs.writeFileSync(path.join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${site}/</loc><lastmod>${build.date.slice(0, 10)}</lastmod></url>
  <url><loc>${site}/privacy.html</loc></url>
</urlset>
`);

console.log(`Built dist/ (${build.sha || 'no git sha'}${build.branch ? ', ' + build.branch : ''})`);
