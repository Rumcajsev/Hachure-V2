/* Served maps can use a worker. Local files cannot reliably load worker
   scripts, so yield between fitting rounds when opened directly from disk.
   One worker is kept between runs (its scripts load once); a run that is
   aborted or fails terminates it, since a running fit cannot be interrupted. */
let areaWorker = null;
function dropAreaWorker() {
  if (areaWorker) areaWorker.terminate();
  areaWorker = null;
}
window.MM.generateAreas = async function (doc, signal) {
  if (location.protocol !== 'file:' && window.Worker) {
    if (!areaWorker) {
      try { areaWorker = new Worker('js/area-worker.js'); } catch { areaWorker = null; /* use local steps below */ }
    }
    const worker = areaWorker;
    if (worker && !signal.aborted) {
      let ok = false;
      const onAbort = () => settle(null);
      let settle;
      try {
        const result = await new Promise((resolve, reject) => {
          settle = resolve;
          signal.addEventListener('abort', onAbort, { once: true });
          worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : (ok = true, resolve(data));
          worker.onerror = event => { event.preventDefault(); resolve(null); };
          worker.postMessage(doc);
        });
        if (result || signal.aborted) return result;
      } finally {
        signal.removeEventListener('abort', onAbort);
        worker.onmessage = worker.onerror = null;
        if (!ok && areaWorker === worker) dropAreaWorker();
      }
    }
    if (signal.aborted) return null;
  }
  const steps = window.MM.Areas.generateSteps(doc);
  while (!signal.aborted) {
    await new Promise(resolve => setTimeout(resolve, 0));
    if (signal.aborted) return;
    const result = steps.next();
    if (result.done) return { info: result.value, areas: doc.areas };
  }
};
