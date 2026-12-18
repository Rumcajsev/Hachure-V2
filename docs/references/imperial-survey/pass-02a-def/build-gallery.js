/* Builds index.html from gallery.src.html with img/manifest.json inlined, so the gallery opens from file:// too.
   Usage: node docs/references/imperial-survey/pass-02a-def/build-gallery.js */
const fs = require('node:fs'), path = require('node:path');
const here = __dirname;
const src = fs.readFileSync(path.join(here, 'gallery.src.html'), 'utf8');
const man = fs.readFileSync(path.join(here, 'img', 'manifest.json'), 'utf8');
fs.writeFileSync(path.join(here, 'index.html'), src.replace('/*MANIFEST*/null', JSON.stringify(JSON.parse(man))));
console.log('wrote index.html');
