// Guarda o motor e as bibliotecas para funcionar offline depois do primeiro uso
const CACHE = 'evx-engine-v2';
const CDN = 'https://cdn.jsdelivr.net/';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('evx-engine-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())
));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const own = new URL(req.url).origin === location.origin;
  if (!own && !req.url.startsWith(CDN)) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(req, { ignoreSearch: own });
    if (hit && !own) return hit;                       // bibliotecas com versão fixa: cache direto
    const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; });
    if (hit) { net.catch(() => {}); return hit; }      // arquivos do motor: cache + atualização em 2º plano
    return net;
  }));
});
