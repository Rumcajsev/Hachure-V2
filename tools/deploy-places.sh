#!/bin/sh
# Uploads data/places/ (built by `node tools/geonames.js`) to the hachure-places Cloudflare Pages
# project, served at https://places.hachure.app/. Run after `wrangler login`; rerun only when the data changes.
set -e
cd "$(dirname "$0")/.."
[ -f data/places/_meta.js ] || { echo "No data/places/ yet: run node tools/geonames.js first." >&2; exit 1; }
printf '/*\n  Cache-Control: public, max-age=604800\n  X-Content-Type-Options: nosniff\n' > data/places/_headers
wrangler pages deploy data/places --project-name hachure-places --branch main --commit-dirty=true
