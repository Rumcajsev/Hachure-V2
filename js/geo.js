/* Real-world location of the map: a local projection between latitude / longitude and map units, plus Web Mercator
   tile maths for the tiled sources. Pure maths, no DOM, so Node scripts can load it too (see tools/check-campaign.js).

   doc.geo = { lat, lon, x, y, mpu }: the ground point (lat, lon) lies at map position (x, y), and one map unit is
   mpu metres on the ground. North is up. Extend map slides (x, y) along with everything else (MM.shiftContent),
   and a paper change keeps the top-left corner and the scale, so the ground always stays under the drawing.

   The projection is equirectangular round (lat, lon), with metres per degree from the WGS84 ellipsoid at that
   latitude: on a 30 km map it is out by well under a metre. */
(function () {
  const MM = window.MM;
  const RAD = Math.PI / 180, SQ3 = Math.sqrt(3);
  const A = 6378137, E2 = 0.00669437999014; // WGS84 semi-major axis and first eccentricity squared
  const fin = (v) => typeof v === 'number' && isFinite(v);

  const Geo = {
    // metres per degree of latitude and of longitude at latitude lat
    mPerDeg(lat) {
      const s = Math.sin(lat * RAD), w = 1 - E2 * s * s;
      return [(RAD * A * (1 - E2)) / Math.pow(w, 1.5), (RAD * A * Math.cos(lat * RAD)) / Math.sqrt(w)];
    },
    valid: (g) => !!g && fin(g.lat) && fin(g.lon) && fin(g.x) && fin(g.y) && fin(g.mpu) && g.mpu > 0 && Math.abs(g.lat) < 85,

    toMap(g, lat, lon) {
      const [my, mx] = Geo.mPerDeg(g.lat);
      return [g.x + ((lon - g.lon) * mx) / g.mpu, g.y - ((lat - g.lat) * my) / g.mpu];
    },
    toLatLon(g, x, y) {
      const [my, mx] = Geo.mPerDeg(g.lat);
      return [g.lat - ((y - g.y) * g.mpu) / my, g.lon + ((x - g.x) * g.mpu) / mx];
    },

    // a location with (lat, lon) at the map centre; metresPerHex is measured across flats
    locate(doc, lat, lon, metresPerHex) {
      return { lat, lon, x: doc.width / 2, y: doc.height / 2, mpu: metresPerHex / (doc.hexSize * SQ3) };
    },
    // the same ground, re-anchored at the map centre (keeps numbers tidy before changing the scale)
    recentre(doc) {
      const [lat, lon] = Geo.centre(doc);
      return { lat, lon, x: doc.width / 2, y: doc.height / 2, mpu: doc.geo.mpu };
    },
    centre: (doc) => Geo.toLatLon(doc.geo, doc.width / 2, doc.height / 2),
    metresPerHex: (doc) => doc.geo.mpu * doc.hexSize * SQ3,
    groundSize: (doc) => [doc.geo.mpu * doc.width, doc.geo.mpu * doc.height],
    // lat/lon box round the map area plus `margin` map units on every side
    bbox(doc, margin = 0) {
      const g = doc.geo, [n, w] = Geo.toLatLon(g, -margin, -margin), [s, e] = Geo.toLatLon(g, doc.width + margin, doc.height + margin);
      return { s, w, n, e };
    },

    /* Pasted coordinates: "50.67375, 4.4126", "50.67375 4.4126", degrees-minutes-seconds with N/S/E/W,
       a Google Maps link (@lat,lon) or an OpenStreetMap link (#map=z/lat/lon or mlat=…&mlon=…). [lat, lon] or null. */
    parseCoords(str) {
      const s = String(str || '').trim();
      if (!s) return null;
      const ok = (lat, lon) => (fin(lat) && fin(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null);
      let m = s.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/) || s.match(/#map=\d+(?:\.\d+)?\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)/);
      if (m) return ok(+m[1], +m[2]);
      const mlat = s.match(/mlat=(-?\d+(?:\.\d+)?)/), mlon = s.match(/mlon=(-?\d+(?:\.\d+)?)/);
      if (mlat && mlon) return ok(+mlat[1], +mlon[1]);
      // degrees, optional minutes and seconds, optional hemisphere letter before or after
      // (minutes and seconds need their marks, so "50.67 4.41" stays two numbers)
      const parts = [], re = /([NSEW])?\s*(-?\d+(?:[.,]\d+)?)\s*[°d:]?\s*(?:(\d+(?:[.,]\d+)?)\s*['′:]\s*(?:(\d+(?:[.,]\d+)?)\s*(?:"|″|''|(?=\s*[NSEW]))\s*)?)?([NSEW])?/gi;
      for (const p of s.matchAll(re)) {
        if (p[2] == null) continue;
        const num = (v) => (v == null ? 0 : +v.replace(',', '.'));
        let v = Math.abs(num(p[2])) + num(p[3]) / 60 + num(p[4]) / 3600;
        const hemi = (p[1] || p[5] || '').toUpperCase();
        if (p[2].startsWith('-') || hemi === 'S' || hemi === 'W') v = -v;
        parts.push({ v, hemi });
        if (parts.length === 2) break;
      }
      if (parts.length !== 2) return null;
      // "4.41 E, 50.67 N": the letters say which is which
      if ('EW'.includes(parts[0].hemi || '-') && 'NS'.includes(parts[1].hemi || '-')) return ok(parts[1].v, parts[0].v);
      return ok(parts[0].v, parts[1].v);
    },
    fmtLatLon: (lat, lon, dp = 5) => `${Math.abs(lat).toFixed(dp)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(dp)}° ${lon < 0 ? 'W' : 'E'}`,

    /* Web Mercator tiles (256 px, the slippy-map scheme). Fractional tile coordinates at zoom z. */
    merc: {
      x: (lon, z) => ((lon + 180) / 360) * 2 ** z,
      y: (lat, z) => ((1 - Math.log(Math.tan(lat * RAD) + 1 / Math.cos(lat * RAD)) / Math.PI) / 2) * 2 ** z,
      lon: (x, z) => (x / 2 ** z) * 360 - 180,
      lat: (y, z) => Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) / RAD,
      // ground metres per tile pixel at latitude lat
      res: (lat, z) => (2 * Math.PI * A * Math.cos(lat * RAD)) / (256 * 2 ** z),
      // the tiles covering a lat/lon box
      tiles(b, z) {
        const n = 2 ** z, list = [];
        const x0 = Math.floor(Geo.merc.x(b.w, z)), x1 = Math.floor(Geo.merc.x(b.e, z));
        const y0 = Math.max(0, Math.floor(Geo.merc.y(b.n, z))), y1 = Math.min(n - 1, Math.floor(Geo.merc.y(b.s, z)));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) list.push({ z, x: ((x % n) + n) % n, y, tx: x });
        return list;
      },
    },

    /* ---------- elevation ---------- */
    // Terrarium tile (RGBA bytes, 256 × 256) -> metres: R × 256 + G + B / 256 − 32768
    terrarium(rgba) {
      const out = new Float32Array(rgba.length / 4);
      for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = rgba[i] * 256 + rgba[i + 1] + rgba[i + 2] / 256 - 32768;
      return out;
    },
    /* What to fetch for a height grid over the map plus one hex on every side, at about `perHex` samples per hex
       (across flats). The zoom is the lowest whose pixels are no bigger than a sample, capped at maxZoom and lowered
       while more than maxTiles tiles would be needed. Returns { z, tiles, area, step } with area in map units and
       step = map units per sample. */
    elevPlan(doc, o = {}) {
      const perHex = o.perHex || 64, maxZoom = o.maxZoom ?? 15, maxTiles = o.maxTiles || 200, maxSide = o.maxSide || 2048;
      const g = doc.geo, hexW = doc.hexSize * SQ3, m = hexW;
      const area = { x0: -m, y0: -m, x1: doc.width + m, y1: doc.height + m };
      const step = Math.max(hexW / perHex, Math.max(area.x1 - area.x0, area.y1 - area.y0) / maxSide);
      const b = Geo.bbox(doc, m);
      let z = Math.max(0, Math.min(maxZoom, Math.ceil(Math.log2(Geo.merc.res(g.lat, 0) / (step * g.mpu)))));
      let tiles = Geo.merc.tiles(b, z);
      while (tiles.length > maxTiles && z > 0) tiles = Geo.merc.tiles(b, --z);
      return { z, tiles, area, step };
    },
    /* Resample decoded tiles (Map 'z/x/y' -> Float32Array of 256², null for a missing tile) into a grid over
       plan.area, bilinearly in Mercator pixels, through the local projection. Missing data stays NaN.
       min / max are taken over the map area only (not the one-hex margin). */
    heightGrid(doc, plan, tiles) {
      const { z, area, step } = plan, g = doc.geo, n = 2 ** z, M = Geo.merc;
      const w = Math.ceil((area.x1 - area.x0) / step), h = Math.ceil((area.y1 - area.y0) / step);
      const data = new Float32Array(w * h);
      const px = (ix, iy) => {
        const tx = Math.floor(ix / 256), ty = Math.floor(iy / 256);
        const t = tiles.get(z + '/' + (((tx % n) + n) % n) + '/' + ty);
        return t ? t[(iy - ty * 256) * 256 + (ix - tx * 256)] : NaN;
      };
      let min = Infinity, max = -Infinity;
      for (let j = 0; j < h; j++) {
        const y = area.y0 + (j + 0.5) * step;
        for (let i = 0; i < w; i++) {
          const x = area.x0 + (i + 0.5) * step, [lat, lon] = Geo.toLatLon(g, x, y);
          // global pixel coordinates, pixel centres at .5
          const gx = M.x(lon, z) * 256 - 0.5, gy = M.y(lat, z) * 256 - 0.5;
          const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
          const v = (px(ix, iy) * (1 - fx) + px(ix + 1, iy) * fx) * (1 - fy) + (px(ix, iy + 1) * (1 - fx) + px(ix + 1, iy + 1) * fx) * fy;
          data[j * w + i] = v;
          if (x >= 0 && y >= 0 && x <= doc.width && y <= doc.height && v === v) { if (v < min) min = v; if (v > max) max = v; }
        }
      }
      return { x0: area.x0, y0: area.y0, step, w, h, data, min, max, z, mPerSample: step * g.mpu };
    },
    // height in metres at map position (x, y), bilinear; NaN off the grid
    heightAt(grid, x, y) {
      const gx = (x - grid.x0) / grid.step - 0.5, gy = (y - grid.y0) / grid.step - 0.5;
      const i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j;
      if (i < 0 || j < 0 || i + 1 >= grid.w || j + 1 >= grid.h) return NaN;
      const d = grid.data, k = j * grid.w + i;
      return (d[k] * (1 - fx) + d[k + 1] * fx) * (1 - fy) + (d[k + grid.w] * (1 - fx) + d[k + grid.w + 1] * fx) * fy;
    },
  };
  MM.Geo = Geo;
})();
