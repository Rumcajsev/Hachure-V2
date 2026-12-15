/* Served maps can use a worker. Local files cannot reliably load worker
   scripts, so yield between fitting rounds when opened directly from disk. */
window.MM.generateAreas = async function (doc, signal) {
  if (location.protocol !== 'file:' && window.Worker) {
    let worker;
    try { worker = new Worker('js/area-worker.js'); } catch { /* use local steps below */ }
    if (worker) {
      try {
        const result = await new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => resolve(null), { once: true });
          worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data);
          worker.onerror = event => { event.preventDefault(); resolve(null); };
          worker.postMessage(doc);
        });
        if (result || signal.aborted) return result;
      } finally { worker.terminate(); }
    }
  }
  const steps = window.MM.Areas.generateSteps(doc);
  while (!signal.aborted) {
    await new Promise(resolve => setTimeout(resolve, 0));
    if (signal.aborted) return;
    const result = steps.next();
    if (result.done) return { info: result.value, areas: doc.areas };
  }
};
