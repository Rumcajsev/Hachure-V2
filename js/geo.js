/* Real-world location of the map: a local projection between latitude / longitude and map units, plus Web Mercator
   tile maths for the tiled sources. Pure maths, no DOM, so Node scripts can load it too (see maps/kit.js).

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
  };
  MM.Geo = Geo;
})();
