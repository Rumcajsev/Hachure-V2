/* Fetching real-world data straight from public services (they all allow browser access). No DOM here: anything
   that needs a canvas (decoding images) is passed in, so Node scripts can use the same code. */
(function () {
  const MM = window.MM;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const tileKey = (t) => t.z + '/' + t.x + '/' + t.y;

  // browser decoder: PNG blob -> RGBA bytes, exactly as stored (no colour management, no premultiplying)
  async function decodeRGBA(blob) {
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = new OffscreenCanvas(bmp.width, bmp.height), cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(bmp, 0, 0);
    bmp.close();
    return cx.getImageData(0, 0, c.width, c.height).data;
  }

  const Sources = {
    /* Base maps for the check layer and the area picker. Esri's tile service, because it answers pages opened
       straight from disk: OpenStreetMap's own tile servers block requests without a Referer (as from file://),
       and CARTO's now need an API key. Note Esri's order: {z}/{y}/{x}. */
    baseMaps: {
      topo: { label: 'Topographic', credit: 'Esri, HERE, Garmin, USGS, © OpenStreetMap contributors and the GIS user community', service: 'World_Topo_Map' },
      street: { label: 'Street', credit: 'Esri, HERE, Garmin, USGS, © OpenStreetMap contributors and the GIS user community', service: 'World_Street_Map' },
      imagery: { label: 'Satellite', credit: 'Esri, Maxar, Earthstar Geographics and the GIS user community', service: 'World_Imagery' },
    },
    baseTile: (style, z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/${(Sources.baseMaps[style] || Sources.baseMaps.topo).service}/MapServer/tile/${z}/${y}/${x}`,
    // AWS Terrain Tiles (Mapzen Terrarium encoding), zoom 0–15
    terrariumTile: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,

    /* Fetch tiles a few at a time. decode(blob, tile) turns each response into data; a 404 gives null.
       Each tile is retried twice. opt: { concurrency, signal, onProgress(done, total) }.
       Returns a Map 'z/x/y' -> decoded data. */
    async fetchTiles(list, url, decode, opt = {}) {
      const out = new Map(), conc = Math.min(opt.concurrency || 6, list.length);
      let next = 0, done = 0;
      async function worker() {
        while (next < list.length) {
          const t = list[next++];
          for (let attempt = 0; ; attempt++) {
            try {
              const res = await fetch(url(t.z, t.x, t.y), { signal: opt.signal });
              if (res.status === 404) { out.set(tileKey(t), null); break; }
              if (!res.ok) throw new Error(`tile ${tileKey(t)}: HTTP ${res.status}`);
              out.set(tileKey(t), await decode(await res.blob(), t));
              break;
            } catch (e) {
              if ((opt.signal && opt.signal.aborted) || attempt >= 2) throw e;
              await sleep(500 * (attempt + 1));
            }
          }
          if (opt.onProgress) opt.onProgress(++done, list.length);
        }
      }
      await Promise.all(Array.from({ length: conc }, worker));
      return out;
    },

    /* Elevation over the map (doc.geo must be set): a height grid in metres, see MM.Geo.elevPlan / heightGrid.
       opt: { signal, onProgress, decode } — decode(blob) -> RGBA bytes, the browser's canvas by default. */
    async elevation(doc, opt = {}) {
      const plan = MM.Geo.elevPlan(doc, opt);
      const decode = opt.decode || decodeRGBA;
      const tiles = await Sources.fetchTiles(plan.tiles, Sources.terrariumTile, async (b) => MM.Geo.terrarium(await decode(b)), opt);
      return Object.assign(MM.Geo.heightGrid(doc, plan, tiles), { tiles: plan.tiles.length });
    },

    /* Place search (Nominatim). One request per call: call it on a button press, never while typing (usage policy).
       Returns [{ name, lat, lon, type }]. */
    async searchPlace(q, opt = {}) {
      MM.analytics?.event('place-search');
      const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=' + encodeURIComponent(q)
        + (opt.lang ? '&accept-language=' + encodeURIComponent(opt.lang) : '');
      const res = await fetch(url, { signal: opt.signal });
      if (!res.ok) throw new Error(`place search failed (${res.status})`);
      return (await res.json()).map((p) => ({ name: p.display_name, lat: +p.lat, lon: +p.lon, type: p.type }));
    },
  };
  MM.Sources = Sources;
})();
