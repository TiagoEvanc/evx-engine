// EvanExport · ponte entre o plugin e o motor (que roda num Web Worker separado)
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch (e) {}

const target = window.parent !== window ? window.parent : null;
const post = (m, transfer) => { if (target) target.postMessage(m, '*', transfer || []); };

let worker = null, current = null; // current = id do trabalho em andamento

function startWorker() {
  worker = new Worker(new URL('./worker.js', location.href), { type: 'module' });
  worker.onmessage = e => {
    const m = e.data || {};
    if (m.type === 'result' || (m.type === 'error' && m.id)) current = null;
    post(m, m.png ? [m.png] : []);
  };
  // o worker morreu (ex.: falta de memória) -> avisa e prepara um novo
  worker.onerror = e => {
    e.preventDefault && e.preventDefault();
    const msg = (e && e.message) || 'O motor parou (provavelmente falta de memória).';
    post({ type: 'error', id: current, fatal: true, message: msg });
    current = null;
    try { worker.terminate(); } catch (x) {}
    worker = null;
  };
}

window.addEventListener('message', e => {
  if (target && e.source !== target) return;
  const m = e.data || {};
  if (!worker) startWorker();
  if (m.type === 'remove') {
    current = m.id;
    worker.postMessage(m, m.bytes ? [m.bytes] : []);
  } else if (m.type === 'init') worker.postMessage(m);
});

post({ type: 'hello', version: 2 });
