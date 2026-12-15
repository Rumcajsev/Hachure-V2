/* Trace image: a reference picture shown over the map while editing. Never rendered or exported.
   doc.trace holds placement only: { id, name, w, h, x, y, scale, rot, opacity, visible, locked, gray, contrast, blend, dim, grid }.
   (x, y) is the image centre in map units, scale is map units per image pixel, rot is in degrees.
   The image bytes live in IndexedDB under trace.id, so localStorage autosave stays small. */
(function () {
  const MM = window.MM;
  const RAD = Math.PI / 180;
  const DB = 'hexmap-atelier', STORE = 'traceImages';
  const blobs = new Map(); // id -> Blob, for this page session

  let dbp = null;
  function db() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(STORE, mode), req = fn(t.objectStore(STORE));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
    });
  }

  const Trace = {
    defaults: () => ({ opacity: 0.5, visible: true, locked: false, gray: false, contrast: 1, blend: 'normal', dim: 0, grid: true }),

    async putBlob(id, blob) {
      blobs.set(id, blob);
      try { await tx('readwrite', (s) => s.put(blob, id)); } catch (e) {
        window.dispatchEvent(new CustomEvent('trace-storage-error', { detail: id }));
      }
    },
    async getBlob(id) {
      if (blobs.has(id)) return blobs.get(id);
      try { const b = await tx('readonly', (s) => s.get(id)); if (b) blobs.set(id, b); return b || null; } catch (e) { return null; }
    },
    // Other JSON files may still refer to these images after a restart.
    async removeOthers(keepIds) {
      const keys = await tx('readonly', s => s.getAllKeys());
      const drop = keys.filter(k => !keepIds.includes(k));
      if (drop.length) await tx('readwrite', s => { for (const id of drop) s.delete(id); });
      return drop.length;
    },

    dataURLToBlob(url) {
      const [head, b64] = url.split(',');
      const mime = (head.match(/data:([^;]+)/) || [])[1] || 'image/png';
      const bin = atob(b64), a = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
      return new Blob([a], { type: mime });
    },
    blobToDataURL: (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); }),

    // placement that fits the whole image inside the map, centred
    fitPlacement(doc, w, h) {
      return { x: doc.width / 2, y: doc.height / 2, scale: Math.min(doc.width / w, doc.height / h), rot: 0 };
    },

    // image pixel (u, v) -> map point, and back
    toMap(t, u, v) {
      const a = (t.rot || 0) * RAD, c = Math.cos(a) * t.scale, s = Math.sin(a) * t.scale;
      const dx = u - t.w / 2, dy = v - t.h / 2;
      return [t.x + dx * c - dy * s, t.y + dx * s + dy * c];
    },
    toImage(t, x, y) {
      const a = -(t.rot || 0) * RAD, c = Math.cos(a) / t.scale, s = Math.sin(a) / t.scale;
      const dx = x - t.x, dy = y - t.y;
      return [dx * c - dy * s + t.w / 2, dx * s + dy * c + t.h / 2];
    },
    corners(t) { return [[0, 0], [t.w, 0], [t.w, t.h], [0, t.h]].map(([u, v]) => Trace.toMap(t, u, v)); },

    // two image points (pixels) matched to two map points -> scale, rotation, centre
    solveTwoPoint(t, img, map) {
      const [p1, p2] = img, [m1, m2] = map;
      const di = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]), dm = Math.hypot(m2[0] - m1[0], m2[1] - m1[1]);
      if (di < 1e-6 || dm < 1e-6) return null;
      const scale = dm / di;
      const rot = (Math.atan2(m2[1] - m1[1], m2[0] - m1[0]) - Math.atan2(p2[1] - p1[1], p2[0] - p1[0])) / RAD;
      const a = rot * RAD, c = Math.cos(a) * scale, s = Math.sin(a) * scale;
      const dx = p1[0] - t.w / 2, dy = p1[1] - t.h / 2;
      return { scale, rot: ((rot + 540) % 360) - 180, x: m1[0] - (dx * c - dy * s), y: m1[1] - (dx * s + dy * c) };
    },

    // bitmap with grey / contrast baked in (cached), downscaled if huge
    processed(entry, t) {
      const key = `${t.gray ? 1 : 0}|${t.contrast}`;
      if (key === '0|1') return entry.bmp;
      if (entry.procKey === key) return entry.proc;
      const max = 6000, k = Math.min(1, max / Math.max(entry.bmp.width, entry.bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(entry.bmp.width * k); c.height = Math.round(entry.bmp.height * k);
      const x = c.getContext('2d');
      x.filter = `${t.gray ? 'grayscale(1) ' : ''}contrast(${t.contrast})`;
      x.drawImage(entry.bmp, 0, 0, c.width, c.height);
      entry.proc = c; entry.procKey = key;
      return c;
    },

    draw(ctx, t, entry) {
      if (!t || !t.visible || !entry || !entry.bmp) return;
      const src = Trace.processed(entry, t);
      ctx.save();
      ctx.globalAlpha = t.opacity;
      if (t.blend === 'multiply') ctx.globalCompositeOperation = 'multiply';
      ctx.translate(t.x, t.y);
      ctx.rotate((t.rot || 0) * RAD);
      ctx.scale(t.scale, t.scale);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, -t.w / 2, -t.h / 2, t.w, t.h);
      ctx.restore();
    },
  };
  MM.Trace = Trace;
})();
