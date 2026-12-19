// Loaded by the production build only. Keep the tracker off preview hosts.
(function (MM) {
  if (location.origin !== 'https://hachure.app' || navigator.doNotTrack === '1') return;
  const script = document.createElement('script');
  script.src = 'https://cloud.umami.is/script.js';
  script.referrerPolicy = 'no-referrer';
  script.dataset.websiteId = '5dd831ad-f830-4cdf-aac9-915725cfb002';
  script.dataset.autoTrack = 'false';
  script.dataset.doNotTrack = 'true';
  script.onload = () => {
    if (!window.umami?.track) return;
    start();
  };
  document.head.append(script);

  function start() {
    const app = document.getElementById('app');
    for (const type of ['pointerdown', 'keydown', 'wheel', 'input']) {
      app.addEventListener(type, activity, { capture: true, passive: true });
    }
    send();
    const seen = new Set(), tools = new Map();
    let totalActive = 0, totalEdits = 0;
    let active = 0, last = null, edits = 0, exports = 0, pending = false;
    function send(name, props) {
      try { Promise.resolve(window.umami.track(({ website, hostname }) => ({
        website, hostname, url: '/', title: 'Hachure', name, data: props,
      }))).catch(() => {}); }
      catch { /* Analytics must never interrupt editing. */ }
    }
    function activity() {
      const now = performance.now();
      if (last !== null && now - last < 60000) { active += now - last; totalActive += now - last; }
      last = now;
    }
    function summary() {
      if (edits || exports || active) send('session-summary', {
        active_seconds: Math.round(active / 1000), edits, exports, tools: tools.size,
      });
      for (const [tool, count] of tools) send('tool-edits', { tool, count });
      active = edits = exports = 0;
      tools.clear();
    }
    // Each summary covers only the interval since the last flush.
    setInterval(summary, 300000);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { last = null; summary(); }
    });
    MM.analytics = {
      checkpoint() { pending = true; },
      edit(doc, tool) {
        if (!pending) return;
        pending = false;
        edits++;
        totalEdits++;
        if (tool) {
          tools.set(tool, (tools.get(tool) || 0) + 1);
          this.event('tool-used', doc, { tool }, tool);
        }
      },
      event(name, doc, fields = {}, once) {
        const kind = doc && MM.Kinds.of(doc);
        const look = ['staff', 'imperial', 'operational', 'watercolour'].includes(doc?.style?.look) ? doc.style.look : 'other';
        if (once) {
          const id = [name, kind, look, once].join('/');
          if (seen.has(id)) return;
          seen.add(id);
        }
        if (name === 'export-success') {
          exports++;
          fields = { ...fields, visit_edits: totalEdits, visit_active_seconds: Math.round(totalActive / 1000) };
        }
        send(name, doc ? { kind, look, ...fields } : fields);
      },
    };
  }
})(window.MM);
