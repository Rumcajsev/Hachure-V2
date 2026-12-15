/* The existing key remains readable by earlier versions. Keep one previous
   revision and never replace a draft we couldn't read or another tab changed. */
(function (MM) {
  const key = 'hexmap-atelier-doc-v2', backup = key + '-previous';
  MM.createDrafts = (storage, read, warn) => {
    let last = null, timer, dirty = false, blocked = false, unreadable = false;
    function stop(message) {
      blocked = true;
      warn(message);
    }
    function load(parse) {
      try { last = storage().getItem(key); }
      catch { stop('Browser storage unavailable. Save your map to a file.'); return; }
      if (last === null) return;
      try { return parse(last); }
      catch {
        unreadable = true;
        try {
          const previous = parse(storage().getItem(backup));
          if (previous) {
            stop('Recovered the previous draft. Autosave paused to protect the unreadable draft.');
            return previous;
          }
        } catch { /* neither revision is readable */ }
        stop('Could not read the draft. The example is open with autosave paused.');
      }
    }
    function flush() {
      clearTimeout(timer);
      if (!dirty || blocked) return;
      try {
        const store = storage(), next = JSON.stringify(read());
        if (next === last) { dirty = false; warn(''); return; }
        if (store.getItem(key) !== last) {
          stop('Another tab changed this draft. Autosave paused. Save a copy before reloading.');
          return;
        }
        // Preserve the valid backup when explicitly replacing a corrupt draft.
        if (last !== null && !unreadable) store.setItem(backup, last);
        store.setItem(key, next);
        last = next;
        unreadable = false;
        dirty = false;
        warn('');
      } catch {
        warn('Autosave failed. Browser storage may be full. Save a copy now.');
      }
    }
    return {
      load, flush,
      get canRecover() { return unreadable; },
      recover() {
        if (!unreadable) return;
        blocked = false;
        dirty = true;
        flush();
      },
      schedule() {
        dirty = true;
        clearTimeout(timer);
        timer = setTimeout(() => {
          // Serialize normal writes across tabs. Lifecycle events still need
          // synchronous writes before the browser suspends the page.
          const locks = globalThis.navigator?.locks;
          if (locks) locks.request(key, flush).catch(flush);
          else flush();
        }, 600);
      },
      get unsaved() { return dirty; },
      previous() { return storage().getItem(backup); },
      raw() { return last; },
    };
  };
})(window.MM);
