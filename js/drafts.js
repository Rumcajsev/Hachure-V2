/* IndexedDB owns the active draft and one recovery point. Only migration
   reads the old localStorage keys. Trace images have their own database. */
(function (MM) {
  const key = 'hexmap-atelier-doc-v2', backup = key + '-previous';
  const active = 'active', counter = 'version';

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('hexmap-atelier-drafts', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('revisions');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        function transaction(mode, run) {
          return new Promise((done, fail) => {
            const tx = db.transaction('revisions', mode);
            const result = run(tx.objectStore('revisions'));
            tx.oncomplete = () => done(result());
            tx.onabort = () => fail(tx.error);
          });
        }
        resolve({
          get(id) {
            return transaction('readonly', store => {
              const request = store.get(id);
              return () => request.result;
            });
          },
          remove(id) {
            return transaction('readwrite', store => { store.delete(id); return () => {}; });
          },
          // Compare and write in the same transaction. The small counter avoids
          // reading both full maps on every edit just to detect another writer.
          commit(expected, current, previous) {
            return transaction('readwrite', store => {
              const request = store.get(counter);
              let committed = false;
              request.onsuccess = () => {
                if ((request.result ?? 0) !== expected) return;
                store.put({ version: expected + 1, current, previous }, active);
                store.put(expected + 1, counter);
                committed = true;
              };
              return () => committed;
            });
          },
        });
      };
    });
  }

  MM.createDrafts = (storage, read, warn, status = () => {}, open = openDatabase, onSave = () => {}) => {
    let db, version = 0, last = null, previous = null, timer, pending, revision = 0;
    let dirty = false, blocked = false, unreadable = false;
    function stop(message) {
      blocked = true;
      status('Autosave paused');
      warn(message);
    }
    function parseDraft(parse) {
      if (last === null) return;
      try { return parse(last); }
      catch {
        unreadable = true;
        try {
          const recovered = previous && parse(previous);
          if (recovered) {
            stop('Recovered the previous draft. Autosave paused to protect the unreadable draft.');
            return recovered;
          }
        } catch { /* neither revision is readable */ }
        stop('Could not read the draft. The example is open with autosave paused.');
      }
    }
    async function load(parse) {
      let store, ref, oldBackup;
      try {
        store = storage();
        ref = store.getItem(key);
        oldBackup = store.getItem(backup);
      } catch { /* IndexedDB may still be available */ }
      const pointer = ref?.startsWith('idb:');
      try {
        db = await open();
        let record = await db.get(active);
        if (ref != null) {
          const legacy = pointer ? await db.get(ref) : { current: ref, previous: oldBackup };
          if (!record) {
            if (typeof legacy?.current !== 'string') throw Error('Missing legacy draft');
            last = legacy.current;
            previous = legacy.previous ?? null;
            await db.commit(0, last, previous);
            record = await db.get(active);
            if (record?.current !== last || record.previous !== previous) throw Error('Migration not verified');
          }
          // Also finish cleanup if a prior session stopped after committing.
          // Leave divergent data from an older editor untouched.
          if (record.current === legacy?.current && record.previous === (legacy.previous ?? null) &&
              store.getItem(key) === ref && store.getItem(backup) === oldBackup) {
            try {
              store.removeItem(key);
              store.removeItem(backup);
              if (pointer) await db.remove(ref);
            } catch { /* the verified copy is already durable */ }
          }
        }
        if (!record) return;
        if (typeof record.current !== 'string' || !Number.isInteger(record.version)) throw Error('Invalid draft');
        version = record.version;
        last = record.current;
        previous = record.previous;
        status('Saved in this browser');
      } catch {
        if (last === null && ref != null && !pointer) { last = ref; previous = oldBackup; }
        stop('Could not load or migrate browser storage. Autosave paused. Save a map file before leaving.');
      }
      return parseDraft(parse);
    }

    async function save() {
      while (dirty && !blocked) {
        const start = revision;
        const next = JSON.stringify(read());
        if (next !== last) {
          const prior = unreadable ? previous : last;
          if (!await db.commit(version, next, prior)) {
            stop('Another tab changed this draft. Autosave paused. Save a copy before reloading.');
            return;
          }
          version++;
          last = next;
          previous = prior;
          unreadable = false;
        }
        dirty = revision !== start;
      }
      warn('');
      status('Saved in this browser');
      onSave(last);
    }
    function flush() {
      clearTimeout(timer);
      timer = null;
      if (!dirty || blocked) return;
      if (pending) return pending;
      pending = save().catch(error => {
        const reason = error?.name === 'QuotaExceededError' ? 'Browser storage is full.' :
          error?.name === 'SecurityError' ? 'Browser storage is blocked.' : 'The browser could not store this draft.';
        status('Unsaved changes');
        warn('Autosave failed. ' + reason + ' Save a copy now.');
      }).finally(() => { pending = null; });
      return pending;
    }
    return {
      load, flush,
      get canRecover() { return unreadable && version > 0; },
      recover() {
        if (!this.canRecover) return;
        blocked = false;
        dirty = true;
        status('Saving…');
        return flush();
      },
      schedule() {
        revision++;
        dirty = true;
        if (blocked) return;
        status('Saving…');
        // Bound the delay even when the user keeps dragging or typing.
        if (!timer) timer = setTimeout(flush, 250);
      },
      get unsaved() { return dirty; },
      get blocked() { return blocked; },
      previous() { return previous; },
      raw() { return last; },
    };
  };
})(window.MM);
