/* Keeps the last version that loaded, so the installed game opens offline. The page itself is always fetched fresh when
   there is a connection, which is how updates arrive; the files it points to carry a hash and never change. */
const CACHE = 'skyhenge-warriors';

/** On first visit, stores the page and everything it links to, so even the second launch can be offline. */
const stock = async () => {
  const cache = await caches.open(CACHE),
    res = await fetch(self.registration.scope + 'index.html', { cache: 'no-cache' });
  if (!res.ok) return;
  await cache.put(self.registration.scope, res.clone());
  const links = [...(await res.text()).matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map(
    m => new URL(m[1], self.registration.scope).href,
  );
  await Promise.allSettled(links.map(u => cache.add(u)));
};

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(stock());
});
// The game was first called Aether Drift: clear what it stored under that name.
self.addEventListener('activate', e => e.waitUntil(Promise.all([caches.delete('aether-drift'), self.clients.claim()])));

const keep = async (req, res) => {
  if (res.ok) await (await caches.open(CACHE)).put(req, res.clone());
  return res;
};
/** Drops builds the current page no longer uses. */
const sweep = async html => {
  const cache = await caches.open(CACHE);
  for (const req of await cache.keys()) {
    const name = new URL(req.url).pathname.split('/assets/')[1];
    if (name && !html.includes(name)) await cache.delete(req);
  }
};

self.addEventListener('fetch', e => {
  const { request } = e,
    url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    e.respondWith(
      fetch(request.url, { cache: 'no-cache' })
        .then(async res => {
          // the host can answer with an error page while it updates: the saved copy beats that
          if (!res.ok) return (await caches.match(self.registration.scope)) ?? res;
          e.waitUntil(res.clone().text().then(sweep));
          return keep(self.registration.scope, res);
        })
        .catch(async () => (await caches.match(self.registration.scope)) ?? Response.error()),
    );
    return;
  }
  const fresh = () => fetch(request).then(res => keep(request, res));
  if (url.pathname.includes('/assets/')) e.respondWith(caches.match(request).then(hit => hit ?? fresh()));
  else e.respondWith(fresh().catch(async () => (await caches.match(request)) ?? Response.error()));
});
