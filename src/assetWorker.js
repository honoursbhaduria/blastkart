// Generated with the expected file hashes for this build, even after browser eviction of worker globals.
const PACK = 'bk-pack';
const want = __PACK_HASHES__;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || req.cache === 'reload') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const h = want[url.pathname];
  if (!h) return; // not a pack file
  e.respondWith(
    caches
      .open(PACK)
      .then((c) => c.match(url.pathname))
      .then((hit) => (hit && hit.headers.get('x-bk-hash') === h ? hit : fetch(req)))
      .catch(() => fetch(req)),
  );
});
