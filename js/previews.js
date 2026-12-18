/* Cached Home-screen preview images in IndexedDB so the landing page shows the
   last map or example immediately instead of re-rendering from scratch. */
(function (MM) {
  const DB_NAME = 'hexmap-atelier-previews', STORE = 'previews';
  const INSTANT_KEY = 'hexmap-atelier-home-instant';
  const FORMAT_VERSION = 1, MAX_DIM = 1800, JPEG_QUALITY = 0.88;
  const INSTANT_MAX_DIM = 1000, INSTANT_QUALITY = 0.8;

  // Fast 64-bit string fingerprint (two independent 32-bit FNV-1a lanes).
  function hashText(text) {
    let h1 = 0x811c9dc5, h2 = 0x01000193;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
    }
    return 'v' + FORMAT_VERSION + ':' + text.length + ':' +
      (h1 >>> 0).toString(36) + '-' + (h2 >>> 0).toString(36);
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(Error('IndexedDB unavailable')); return; }
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        function run(mode, fn) {
          return new Promise((done, fail) => {
            const tx = db.transaction(STORE, mode);
            const result = fn(tx.objectStore(STORE));
            tx.oncomplete = () => done(result());
            tx.onabort = () => fail(tx.error);
            tx.onerror = () => fail(tx.error);
          });
        }
        resolve({
          get(slot) {
            return run('readonly', store => {
              const req = store.get(slot);
              return () => req.result ?? null;
            });
          },
          getMany(slots) {
            return run('readonly', store => {
              const reqs = slots.map(slot => [slot, store.get(slot)]);
              return () => reqs.map(([slot, req]) => [slot, req.result ?? null]);
            });
          },
          put(slot, value) {
            return run('readwrite', store => {
              store.put(value, slot);
              return () => {};
            });
          },
          remove(slot) {
            return run('readwrite', store => {
              store.delete(slot);
              return () => {};
            });
          },
        });
      };
    });
  }

  function scaledCanvas(source, w, h, maxDim) {
    const scale = Math.min(1, maxDim / Math.max(w, h));
    if (scale >= 1 && typeof source.toBlob === 'function' && typeof source.toDataURL === 'function') {
      return { canvas: source, width: w, height: h };
    }
    const outW = Math.max(1, Math.round(w * scale));
    const outH = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, outW, outH);
    return { canvas, width: outW, height: outH };
  }

  function canvasToBlob(canvas, maxDim = MAX_DIM) {
    const w = canvas.width, h = canvas.height;
    if (!w || !h) return Promise.resolve(null);
    const { canvas: src, width: outW, height: outH } = scaledCanvas(canvas, w, h, maxDim);
    return new Promise(resolve => {
      src.toBlob(blob => resolve(blob ? { blob, width: outW, height: outH } : null), 'image/jpeg', JPEG_QUALITY);
    });
  }

  function canvasToDataURL(canvas, maxDim = INSTANT_MAX_DIM) {
    const w = canvas.width, h = canvas.height;
    if (!w || !h || typeof document === 'undefined') return null;
    const { canvas: src } = scaledCanvas(canvas, w, h, maxDim);
    return src.toDataURL('image/jpeg', INSTANT_QUALITY);
  }

  function defaultStorage() {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; }
    catch { return null; }
  }

  function validRecord(record, expectedSig) {
    return !!(record && record.sig === expectedSig && record.blob != null);
  }

  MM.createPreviews = (open = openDatabase, encode = canvasToBlob, getStorage = defaultStorage) => {
    const memory = new Map(); // slot -> { sig, blob, fontsReady, width, height }
    const writeGen = new Map(); // slot -> monotonically increasing write token
    const pending = new Set();
    let dbPromise = null;

    function getDb() {
      if (!dbPromise) dbPromise = open().catch(() => null);
      return dbPromise;
    }

    function track(promise) {
      pending.add(promise);
      return promise.finally(() => pending.delete(promise));
    }

    function nextGen(slot) {
      const g = (writeGen.get(slot) || 0) + 1;
      writeGen.set(slot, g);
      return g;
    }

    return {
      hash: hashText,
      exampleSig(id) {
        return 'v' + FORMAT_VERSION + ':example:' + id;
      },
      peek(slot, expectedSig) {
        if (!expectedSig) return null;
        const entry = memory.get(slot);
        return validRecord(entry, expectedSig) ? entry : null;
      },
      async warm(slots) {
        try {
          const db = await getDb();
          if (!db) return;
          const rows = db.getMany
            ? await db.getMany(slots)
            : await Promise.all(slots.map(async s => [s, await db.get(s)]));
          for (const [slot, record] of rows) {
            if (record && record.blob != null && !memory.has(slot)) memory.set(slot, record);
          }
        } catch { /* cache is optional */ }
      },
      async get(slot, expectedSig) {
        if (!expectedSig) return null;
        const cached = memory.get(slot);
        if (validRecord(cached, expectedSig)) return cached;
        try {
          const db = await getDb();
          if (!db) return null;
          const record = await db.get(slot);
          if (validRecord(record, expectedSig)) {
            memory.set(slot, record);
            return record;
          }
        } catch { /* cache is optional */ }
        return null;
      },
      put(slot, sig, blob, meta = {}) {
        if (!sig || blob == null) return Promise.resolve(false);
        const gen = nextGen(slot);
        const entry = {
          sig,
          blob,
          fontsReady: !!meta.fontsReady,
          width: meta.width || 0,
          height: meta.height || 0,
        };
        memory.set(slot, entry);
        return track((async () => {
          try {
            const db = await getDb();
            if (!db || writeGen.get(slot) !== gen) return false;
            await db.put(slot, entry);
            return true;
          } catch {
            return false;
          }
        })());
      },
      saveCanvas(slot, sig, canvas, meta = {}) {
        if (!sig || !canvas) return Promise.resolve(false);
        const gen = nextGen(slot);
        return track((async () => {
          try {
            const encoded = await encode(canvas, meta.maxDim || MAX_DIM);
            if (!encoded || !encoded.blob || writeGen.get(slot) !== gen) return false;
            const entry = {
              sig,
              blob: encoded.blob,
              fontsReady: !!meta.fontsReady,
              width: encoded.width || canvas.width || 0,
              height: encoded.height || canvas.height || 0,
            };
            memory.set(slot, entry);
            const db = await getDb();
            if (!db || writeGen.get(slot) !== gen) return false;
            await db.put(slot, entry);
            return true;
          } catch {
            return false;
          }
        })());
      },
      remove(slot) {
        nextGen(slot);
        memory.delete(slot);
        return track((async () => {
          try {
            const db = await getDb();
            if (db) await db.remove(slot);
          } catch { /* cache is optional */ }
        })());
      },
      flush() {
        return Promise.all([...pending]).then(() => {});
      },
      readInstant() {
        try {
          const store = getStorage();
          const raw = store && store.getItem(INSTANT_KEY);
          return raw ? JSON.parse(raw) : null;
        } catch {
          return null;
        }
      },
      saveInstant(meta, canvas) {
        if (!meta || !meta.slot || !meta.sig || !canvas) return false;
        try {
          const store = getStorage();
          if (!store) return false;
          const img = typeof canvas === 'string' ? canvas : canvasToDataURL(canvas);
          if (!img || !img.startsWith('data:image/')) return false;
          store.setItem(INSTANT_KEY, JSON.stringify({ ...meta, img }));
          return true;
        } catch {
          return false;
        }
      },
      saveInstantFromBlob(meta, blob) {
        if (!meta || !meta.slot || !meta.sig || !blob || typeof createImageBitmap !== 'function') return Promise.resolve(false);
        const cur = this.readInstant();
        if (cur && cur.slot === meta.slot && cur.sig === meta.sig && cur.hasMap === meta.hasMap &&
            cur.name === meta.name && cur.type === meta.type && (cur.fontsReady || !meta.fontsReady)) {
          return Promise.resolve(true);
        }
        return track((async () => {
          let bmp = null;
          try {
            bmp = await createImageBitmap(blob);
            const { canvas } = scaledCanvas(bmp, bmp.width, bmp.height, INSTANT_MAX_DIM);
            return this.saveInstant(meta, canvas);
          } catch {
            return false;
          } finally {
            if (bmp && bmp.close) bmp.close();
          }
        })());
      },
      clearInstant() {
        try {
          const store = getStorage();
          if (store) store.removeItem(INSTANT_KEY);
        } catch { /* storage is optional */ }
      },
    };
  };
})(window.MM);
