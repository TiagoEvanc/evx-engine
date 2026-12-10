// Guarda o motor e as bibliotecas para funcionar offline depois do primeiro uso
const CACHE = 'evx-engine-v3';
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
    if (!own) {                                         // bibliotecas com versão fixa: cache primeiro
      const hit = await c.match(req);
      if (hit) return hit;
      const r = await fetch(req); if (r.ok) c.put(req, r.clone()); return r;
    }
    try {                                               // arquivos do motor: rede primeiro, cache se offline
      const r = await fetch(req); if (r.ok) c.put(req, r.clone()); return r;
    } catch (err) {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      throw err;
    }
  }));
});
