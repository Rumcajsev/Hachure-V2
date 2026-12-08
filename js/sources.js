/* Fetching real-world data straight from public services (they all allow browser access). No DOM here: anything
   that needs a canvas (decoding images) is passed in, so Node scripts can use the same code. */
(function () {
  const MM = window.MM;

  const Sources = {
    // OpenStreetMap standard tiles, for the Base map check layer. © OpenStreetMap contributors.
    osmTile: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,

    /* Place search (Nominatim). One request per call: call it on a button press, never while typing (usage policy).
       Returns [{ name, lat, lon, type }]. */
    async searchPlace(q, opt = {}) {
      const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=' + encodeURIComponent(q)
        + (opt.lang ? '&accept-language=' + encodeURIComponent(opt.lang) : '');
      const res = await fetch(url, { signal: opt.signal });
      if (!res.ok) throw new Error(`place search failed (${res.status})`);
      return (await res.json()).map((p) => ({ name: p.display_name, lat: +p.lat, lon: +p.lon, type: p.type }));
    },
  };
  MM.Sources = Sources;
})();
