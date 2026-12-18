/* Each checkpoint owns immutable JSON sections. Adjacent checkpoints share equal
   sections, so e.g. moving a label doesn't retain 150 copies of terrain. */
(function (MM) {
  const viewOnly = new Set(['trace', 'geo', 'landCover', 'heights', 'lines']);
  function capture(doc, previous) {
    const parts = Object.create(null);
    for (const [key, value] of Object.entries(doc)) {
      const json = JSON.stringify(value);
      if (json === undefined) continue;
      const old = previous && previous[key];
      parts[key] = old && old.json === json ? old : { json, refs: 0 };
    }
    return parts;
  }
  function same(a, b, skip) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => skip?.has(k) || a[k] === b[k]);
  }
  const restore = parts => Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, JSON.parse(v.json)]));

  MM.createHistory = (limit = 32 * 1024 * 1024) => {
    const undo = [], redo = [];
    let bytes = 0;
    function push(stack, parts) {
      stack.push(parts);
      for (const p of Object.values(parts)) if (++p.refs === 1) bytes += 2 * p.json.length;
    }
    function release(parts) {
      for (const p of Object.values(parts)) if (--p.refs === 0) bytes -= 2 * p.json.length;
      return parts;
    }
    function trim(stack) {
      // Always allow the latest operation to be reversed, even for an oversized document.
      while (stack.length > 1 && (bytes > limit || stack.length > 150)) release(stack.shift());
    }
    function move(doc, from, to) {
      if (!from.length) return;
      const target = from.pop(), current = capture(doc, target);
      push(to, current);
      release(target);
      // When the current state is larger than the state we left, discard
      // the most distant checkpoints before the immediate reverse step.
      while (from.length && bytes > limit) release(from.shift());
      trim(to);
      return { doc: restore(target), viewOnly: same(target, current, viewOnly) };
    }
    return {
      get bytes() { return bytes; },
      get depth() { return undo.length; },
      get canRedo() { return redo.length > 0; },
      snapshot(doc) {
        while (redo.length) release(redo.pop());
        push(undo, capture(doc, undo.at(-1)));
        trim(undo);
      },
      discardUnchanged(doc) {
        const last = undo.at(-1);
        if (last && same(last, capture(doc, last))) release(undo.pop());
      },
      rollback: () => undo.length ? restore(release(undo.pop())) : null,
      undo: doc => move(doc, undo, redo),
      redo: doc => move(doc, redo, undo),
    };
  };
})(window.MM);
