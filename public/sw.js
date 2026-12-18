/* Blastkart asset pack service worker (src/ui/assetPack.ts writes the pack, this serves it).
 *
 * The page downloads the heavy game files (textures, sky, map art) into the cache 'bk-pack' ahead of time, each
 * stored with its content fingerprint (header x-bk-hash). The page also tells this worker the fingerprints of the
 * CURRENT build (postMessage {type:'pack', files:{url: hash}}). A request is answered from the pack only when the
 * stored copy's fingerprint matches the current one: after a deploy a changed file is fetched fresh, never served
 * stale. Everything else (game code, the server, /api, /ws) passes straight through untouched.
 */
const PACK = 'bk-pack';
let want = null; // url path -> hash of the current build (null until the page reports it)

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('message', (e) => {
  const d = e.data;
  if (d && d.type === 'pack' && d.files && typeof d.files === 'object') want = d.files;
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !want) return;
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
