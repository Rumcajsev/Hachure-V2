# Production & Launch Plan

Concise blueprint for taking Hachure (static browser-only web app, $0/month budget) to production on Cloudflare.

---

## 1. Hosting Architecture (Cloudflare, $0/month)

Hachure has no backend, no database, and no npm dependencies. Runtime assets total ~1.7 MB, plus the GeoNames settlement tiles (~292 MB).

### Core App — Cloudflare Worker `hachure` (Workers Static Assets)

*As deployed:* Workers Builds runs `npx wrangler deploy` on every push to `main`; `wrangler.jsonc` runs the checks and `tools/build.js`, then publishes only `dist/`.

Deploy **only** the runtime files:
- `index.html`
- `css/` (~32 KB)
- `js/` (~1.4 MB)
- `assets/` (~228 KB, plus self-hosted fonts once added)

**Exclude from deployment:** `docs/` (~448 MB), `experiments/` (~10 MB), `tools/`, `README.md`, and `data/geonames-raw/` (~599 MB). Use a small build/copy step into a `dist/` folder so deploys stay fast and clean.

- **URL & landing page structure:** Serve the app directly at the root (`https://yourdomain.com/`) so the built-in `#home` screen *is* the landing page — one Cloudflare Pages deployment, one origin for `IndexedDB` drafts, and one site in Umami's free tier. Replace the existing Cloudflare landing page deployment with Hachure (and optionally keep any extended FAQ/showcase as `/about.html` linked from `#home`).
- **Preview deployments (free):** Connect the GitHub repo (private or public — both are $0) to Cloudflare Pages so every branch/PR automatically gets a live `*.pages.dev` HTTPS preview URL for testing Workers, R2 CORS, Sentry, Umami, and bug tickets before merging to `main`.
- **Web Worker bonus:** Over HTTPS (unlike `file://`), `js/area-job.js` automatically runs area generation off the main thread via `js/area-worker.js`.
- **Build & caching (`dist/` + `_headers`):** Keep scripts separate for zero-build local dev, and have a small `dist/` packaging script for production that concatenates the 34 `js/` files into a single hashed bundle (`app.<hash>.js`, ~150 KB over Brotli) and injects `window.MM_BUILD` (git SHA + build date). Set `Cache-Control: public, max-age=0, must-revalidate` on HTML, long-lived `immutable` caching on hashed bundles/fonts/images, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: strict-origin-when-cross-origin` (do **not** use `no-referrer`, because Nominatim and tile servers expect a `Referer` over HTTPS).

### Settlement Data (`data/places/`) — Cloudflare R2
`data/places/` is gitignored and holds **14,523 JS tile files (~292 MB total, max 1.3 MB/file)** for the Settlements layer and Campaign map generation.

- **Why not Pages:** Uploading 14.5k files on every app deploy is slow and sits close to Cloudflare Pages' 20,000-file limit.
- **Recommended setup:**
  1. Upload `data/places/` once to a **Cloudflare R2** bucket (fits easily inside R2's 10 GB free tier; zero egress fees).
  2. Expose it via a custom domain (e.g. `places.yourdomain.com`) with `Cache-Control: public, max-age=31536000, immutable`.
  3. Point `BASE` in `js/places.js` to that URL (or allow a config override so local `file://` dev still falls back to `data/places/`).
  4. Replace the dev-only error message in `js/places.js` ("Run once: `node tools/geonames.js`") with a user-friendly network error message.

---

## 2. GDPR & Privacy Approach

Hachure is unusually privacy-friendly by design: **no accounts, no backend database, no cookies**. Drafts, trace images, and UI preferences stay exclusively in the user's browser (`localStorage` and `IndexedDB`), which qualifies as strictly necessary storage under the EU ePrivacy Directive — **no cookie banner required**.

### Required Pre-Launch Steps
1. **Self-host Google Fonts (high priority for EU/GDPR):** ✅ Done — `css/fonts.css` + `assets/fonts/` (latin and latin-ext, licences in `assets/fonts/LICENSES.txt`).
   - Currently `index.html` loads 11 font families from `fonts.googleapis.com` / `fonts.gstatic.com`, which transmits every visitor's IP address to Google on initial page load (ruled non-compliant without consent by EU courts, e.g. LG München I).
   - Download the `.woff2` files into `assets/fonts/` with a local `@font-face` stylesheet, include the OFL/Apache license file, and remove the Google `<link>` tags. Result: zero third-party network calls on page load.
2. **Short Privacy Policy (linked from Home screen, Editor menu, and landing page):**
   - Explain that maps, drafts, and trace images remain in the user's own browser and are never uploaded to your servers.
   - Disclose **Cloudflare** (hosting/CDN edge logs) and **Umami** (cookieless analytics).
   - Disclose that **only when the user actively triggers real-world search/import**, the browser fetches data directly from third-party geo services (Nominatim, OpenFreeMap, AWS Terrain Tiles, Microsoft Planetary Computer / ESA WorldCover, and the base map tile provider), sending the user's IP address (and search text to Nominatim) to those providers.
3. **Basic legal info:**
   - Contact email in the Privacy Policy (plus an Imprint / Impressum if operating from Germany/Austria/Switzerland).
   - Brief Terms of Use ("as-is" hobby software; note that maps derived from real-world open data may carry upstream attribution requirements if published).

---

## 3. Third-Party Data Attribution & Terms of Use

Zero third-party JS libraries are bundled, so all attribution obligations come from external data providers:

| Provider | Used For | Required Credit / License | Action Before Prod |
| --- | --- | --- | --- |
| **OpenStreetMap + OpenFreeMap** | Rivers & roads (`js/osm.js`) | `© OpenStreetMap contributors` (ODbL) + `© OpenMapTiles` | Already in World panel; surface in global Credits modal with link to `openstreetmap.org/copyright`. |
| **Nominatim (OSM)** | Place search (`js/sources.js`) | `© OpenStreetMap contributors` (ODbL) | Keep button-press-only search (never autocomplete); max 1 req/s policy. Note fallback plan (e.g. Photon) if traffic grows. |
| **Esri ArcGIS Online** | Basemap tiles (`js/sources.js`) | `© Esri` and data providers | **Review / replace:** Unauthenticated `server.arcgisonline.com` tiles have restrictive terms for public apps. Verify non-commercial terms or swap to an open/keyed tile source. |
| **ESA WorldCover 2021** (Microsoft Planetary Computer) | Land cover (`js/coverage.js`) | `© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium` (CC-BY 4.0) | Already in World panel; include clickable CC-BY 4.0 link in Credits modal. |
| **AWS Terrain Tiles** (Mapzen Terrarium) | Elevation (`js/sources.js`) | Upstream DEM attributions (SRTM, GMTED2010, ETOPO1, EU-DEM, etc.) | Already in World panel; link to Mapzen attribution list in Credits modal. |
| **GeoNames** | Settlements (`js/places.js`) | `GeoNames (geonames.org)` (CC-BY 4.0) | Update credit text in `js/geo-panel.js` once hosted on R2. |

Add a **Credits & Privacy** modal reachable from both the Home screen and Editor menu so attributions are always accessible even if a user never opens the World tab.

---

## 4. Analytics Approach (Umami Cloud — Free Hobby Tier)

- **Plan:** Umami Cloud Hobby — **$0/month**, up to **100,000 events/month** (pauses at limit, never bills), 6-month retention, 1 website, cookieless (no consent banner).
- **Domain tip:** Because `#home` is the landing page at `yourdomain.com/`, everything lives under a single origin and fits cleanly inside Umami's 1-website free tier.
- **How Umami tracks where users come from:**
  - **Referrers** (automatic): Shows exact referring domains (Reddit, Hacker News, Discord web, blogs, search engines like Google/DuckDuckGo). *Caveat:* Native apps (Discord desktop/mobile, WhatsApp, email clients) and some privacy browsers strip `Referer`, which appear as Direct/None.
  - **UTM parameters** (automatic): Append `?utm_source=...&utm_medium=...&utm_campaign=...` when sharing links (e.g. `?utm_source=reddit&utm_medium=post&utm_campaign=launch`). Umami parses and reports `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, and `utm_content` out of the box — essential for tracking shares in Discord/newsletters where referrers get stripped.
  - **Geo & environment** (automatic, anonymized): Country, region, city (IP-derived, never stored), browser, OS, device type, screen size.

### Planned Custom Events (Low-Noise, High-Signal)
Implement via a tiny `MM.track(name, props)` wrapper that no-ops on `file://` / `localhost` and silently ignores blocked requests:

- `new_map` — `{ kind: 'hex' | 'campaign' | 'area', source: 'blank' | 'random' | 'world' | 'trace' }`
- `open_example` — `{ name }`
- `open_project` / `save_project` — `{ kind }`
- `style_change` — `{ look }`
- `geo_import` — `{ layer: 'elev' | 'cover' | 'osm' | 'places', status: 'ok' | 'error' }`
- `export` — `{ format: 'pdf' | 'png', dpi, kind, look }`
- `tool_used` — `{ tool }` (deduplicated once per tool per session to avoid burning event quota)

---

## 5. Error Logging & In-App Bug Reporting ($0/month)

Designed so bugs are caught silently when users bounce **and** user-submitted tickets contain everything needed to reproduce and fix issues rapidly (including loading directly into a local test/fix workflow).

### A. Automatic Crash & Failure Logging — Sentry Free (Developer Plan)
- **Cost:** $0/month, **5,000 errors/month** (hard cap, never bills), 30-day retention, 1 seat, **EU residency (`de.sentry.io`)**.
- **What it captures:** Uncaught JS errors, unhandled promise rejections, and explicit failures (upstream geo API failures, export failures, IndexedDB save errors), grouped by stack trace with instant alerts on *new* regressions.
- **GDPR-clean config:** Disable Session Replays, `sendDefaultPii: false`, enable *"Prevent Storing of IP Addresses"* in Sentry settings. Disclose in Privacy Policy under legitimate interest (app stability) — no cookie banner needed.

### B. In-App Bug Ticket — Cloudflare Pages Function → GitHub Issues (+ R2 + optional Discord)
- **Why GitHub Issues as the canonical store:** Structured, searchable, linkable to commits, and immediately readable via `gh issue view` during debugging. No GitHub account required for the user.
- **Optional instant ping:** The same Pages Function (`functions/api/ticket.js`, free up to 100k req/day) can also fire a private Discord webhook with the issue title and GitHub link.
- **Attachments ($0 via Cloudflare R2):** Because GitHub's REST API does not accept binary image/file uploads, the Pages Function stores the screenshot and optional `.json` map in a dedicated R2 prefix (`tickets/<random-uuid>.jpg`, `tickets/<random-uuid>.json`) with an **R2 lifecycle rule auto-deleting files after 60 days**, then links/embeds them in the GitHub Issue body.
- **Anti-spam ($0):** Hidden honeypot field + Cloudflare Turnstile (free, mostly invisible) or Cloudflare's free WAF rate-limit rule (e.g., max 5 tickets / IP / 10 min).

### C. What Each Ticket Captures (Optimized for Fast Reproduction & Fixes)
Every submitted ticket creates a structured GitHub Issue with:

1. **Build identity (critical):** Git commit SHA and deploy timestamp injected at build time (`window.MM_BUILD`) so stack traces map to exact code and stale-cache bugs are spotted immediately.
2. **In-memory diagnostic log (opt-out checkbox, on by default):**
   - Last **10 errors** (`window.onerror`, `unhandledrejection`, `console.error`, caught failures) with messages + stack traces.
   - Last **40–50 action breadcrumbs** with relative timestamps (e.g. `+0.0s home:open_example`, `+4.2s style:look=imperial`, `+9.8s geo:osm_err HTTP 429`, `+12.1s export:pdf 200dpi`) — gives exact reproduction steps without logging sensitive user text.
   - **Environment & document snapshot** (JSON block): browser/OS, viewport `w×h`, `devicePixelRatio`, pointer type, Web Worker active/fallback, storage health, map `kind`/`look`/paper size/hex count/area count/active tool/tab/preview quality/zoom.
3. **Map canvas screenshot (opt-out checkbox, on by default, preview shown):**
   - Auto-captured from `<canvas id="view">` as a compressed JPEG (~80–150 KB) with a live thumbnail inside the dialog so users see exactly what they are sending.
   - Plus `Ctrl/Cmd+V` paste (or file picker) in the dialog so users can easily attach a full-screen screenshot for UI/panel bugs.
4. **Current map project `.json` (opt-in checkbox, unchecked by default):**
   - **Highest-leverage debugging asset:** Most hard bugs in Hachure (area layout, river joining, campaign network, Imperial engraving, export clipping) are data-dependent. Attaching the stripped `.json` (always excluding any trace image for size & privacy) lets us open the exact map locally and turn it into a deterministic regression fixture under `tools/`.
5. **Contextual entry points:**
   - Always available in the Editor menu (**Report an issue**) and Home screen.
   - Also surfaced as a one-click **"Report this problem"** link inside unexpected error states (save failure, export failure, geo import failure), pre-filling the error context.

### Privacy Guardrails for Tickets
- Nothing from the ring buffer, canvas, or map is transmitted unless the user explicitly submits the form.
- Separate checkboxes for **Technical log**, **Map screenshot (with preview)**, and **Map file `.json` (unchecked by default)**; email is optional (only if they want a reply).
- Always strip trace images, never include IP addresses in GitHub Issues, avoid logging raw search queries, and auto-expire R2 ticket attachments after 60 days.

---

## 6. Product Polish, Durability & Launch Readiness

### Integrated Landing Experience (`#home` at `/`)
- Add a **1-sentence tagline** directly under `<h1>Hachure</h1>` in `index.html` so first-time visitors immediately know what the app does (e.g., *"Print-ready tabletop wargame & campaign maps — free, in your browser, no account needed."*).
- Add a quiet **footer row** on `#home` with links to **Privacy**, **Credits**, **Report an issue** (and optionally **About / FAQ** if keeping copy from the current landing page).
- Publish a standalone `/privacy.html` (in addition to any in-app modal) so there is always a direct URL for privacy disclosures.

### Social Sharing, SEO & Brand Consistency
- **Unify naming:** Replace remaining `Hex Map Atelier` references with `Hachure` (`<title>` and `.brand` in `index.html`, `/Creator` in `js/export.js`).
- **Favicon:** Export the existing `#home` mountain/hachure `<svg>` mark as `/favicon.svg` + PNG/Apple Touch Icon fallback.
- **OpenGraph / Social Cards:** Add `og:title`, `og:description`, `og:image` (a crisp `1200×630` showcase of 2–3 Hachure map styles), and `twitter:card` (`summary_large_image`) so links shared on Reddit, Discord, and forums render rich previews.
- **Search basics:** Add `<meta name="description">`, `robots.txt`, and `sitemap.xml`.

### First-Load Speed
- Concatenate/minify `js/` into one hashed bundle in the `dist/` script (cuts 34 HTTP requests down to 1 and trims transfer size to ~150 KB Brotli).
- Self-host fonts as `.woff2` with `font-display: swap` so the `#home` screen paints immediately without blank-text flash.

### Local-First Data Durability & Browser Support
- **Safari 7-day eviction warning:** Safari wipes `IndexedDB` and `localStorage` after 7 days of inactivity. Update the autosave popover copy (`#saveDetails` in `index.html`) to clearly remind users: *"Saved in this browser — save a `.json` backup for long-term safekeeping."*
- **Persistent storage hint:** Call `navigator.storage?.persist?.()` silently on startup where supported to reduce eviction risk on Chromium/Firefox.
- **Browser & screen-size expectations:** Hachure uses `popover`, `inert`, `OffscreenCanvas`, and `DecompressionStream` (Chrome 114+, Firefox 125+, Safari 17+). Add a lightweight startup check showing a polite banner on unsupported browsers (and optionally a soft *"Best experienced on desktop or tablet"* hint on narrow phone screens).
- **Backward compatibility contract:** Once real users hold `.json` files and browser drafts, treat `fileVersion: 1` loading (`js/files.js`) as a strict contract — keep 2–3 real exported `.json` fixtures in `tools/` and verify they load cleanly on every release.

### Graceful Upstream Degradation
- Real-world imports depend on 4 free third-party services (Nominatim, OpenFreeMap, AWS Terrain, Microsoft Planetary Computer). Make sure error messages clearly name which service failed, explain that manual drawing / offline editing still works, and — on Nominatim throttling/failure — remind users they can paste coordinates (`50.67, 4.41`) directly to bypass place search.

### Repo Visibility & Secret Hygiene
- Decide whether the GitHub repository will be **private** or **public** (if public, add a `LICENSE` file). Cloudflare Pages and the GitHub Issues ticket endpoint both work at $0 with a private repo.
- Never commit tokens or webhooks (`GH_TOKEN`, `DISCORD_WEBHOOK_URL`, Turnstile secret, Sentry DSN if kept private) — store all secrets in **Cloudflare Pages Environment Variables**.

---

## 7. Pre-Launch Checklist (Quick Reference)

- [x] **Landing & branding:** (no tagline on `#home` — decided against); `Hex Map Atelier` → `Hachure`; PNG favicon + Apple touch icon; `1200×630` OG image (`assets/brand/og-image.jpg`); description/OG/Twitter meta; `robots.txt` + `sitemap.xml` written by `tools/build.js` for `https://hachure.app`. *Footer links (`Privacy`, `Credits`, `Report an issue`) land with the pages they point to.*
- [x] **GDPR & fonts:** Self-host the 11 Google Font families as `.woff2` in `assets/fonts/` with `font-display: swap`, include font license file, and remove Google `<link>` tags
- [x] **Legal & credits:** **Credits** dialog (home screen link + editor menu *Credits & privacy…*) and standalone `/privacy.html` with privacy policy + terms of use. Controller: Bartosz Mazurek (Poland, no Impressum needed); contact `hello@hachure.app` via Cloudflare Email Routing. *Update `/privacy.html` when analytics or error logging are added.*
- [x] **Settlements data:** live at `https://places.hachure.app/` (Pages project `hachure-places`, CNAME `places` → `hachure-places.pages.dev`). *(Changed: a separate Pages project `hachure-places` at `places.hachure.app` instead of R2 — 14.5k files fits the 20k limit, no API keys, one command: `tools/deploy-places.sh`. `js/places.js` reads it on the hosted site and `data/places/` locally.)* Upload `data/places/` to Cloudflare R2, point `js/places.js` at the R2 custom domain (with local fallback), and replace dev-only error copy
- [ ] **Basemaps & upstream resilience:** Verify Esri terms or switch basemap tiles to an open/keyed provider; ensure clear fallback messages (e.g., direct coordinate entry when Nominatim throttles)
- [ ] **Durability & compatibility:** Update `#saveDetails` copy with Safari/long-term backup reminder; add `navigator.storage?.persist?.()`, unsupported-browser check, and real `.json` regression fixtures in `tools/`
- [ ] **Build & Cloudflare config:** Add `dist/` build script (bundling `js/` into hashed bundle + injecting `MM_BUILD` git SHA/date) and Cloudflare Pages `_headers` (caching, `nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`); connect GitHub repo for preview deploys
- [ ] **Analytics:** Add Umami Cloud script + safe `MM.track()` wrapper for key editor events
- [ ] **Crash & ticket pipeline:** Add Sentry (EU, IP-stripped, no replays) + in-app **Report an issue** modal (breadcrumbs, build SHA, canvas screenshot + paste, optional stripped `.json`) backed by `functions/api/ticket.js` → R2 (60-day expiry) + GitHub Issues (+ optional Discord ping) + Turnstile/rate limit
- [ ] **Final smoke test (on Cloudflare Pages preview URL):** Verify Chrome, Firefox, and Safari — `#home` load speed, Web Worker area generation, real-world import + R2 settlements, PDF/PNG export, Umami events, Sentry capture, and end-to-end ticket creation
