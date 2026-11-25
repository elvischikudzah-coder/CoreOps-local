// CoreOps map service worker: serves saved map resources when the connection drops, so navigation
// keeps a map. Only OpenFreeMap requests (tiles, fonts, tile index) are handled; everything else
// (the app, the API) goes to the network as usual.
//   • Tiles: saved copy first (tile URLs are versioned, so a saved tile never goes stale), else network.
//   • Fonts: saved copy first; fetched fonts are saved for next time.
//   • Tile index (/planet): network first (to pick up new map versions), saved copy when offline.
const CACHE = 'co-map-v1'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // This server's own offline map: saved copy first (fonts kept once fetched).
  if (url.origin === self.location.origin && (url.pathname.startsWith('/map/tiles/') || url.pathname.startsWith('/map/fonts/'))) {
    e.respondWith(cacheFirst(req, url.pathname.startsWith('/map/fonts/')))
    return
  }
  if (url.hostname !== 'tiles.openfreemap.org') return
  if (url.pathname === '/planet') e.respondWith(networkFirst(req))
  else e.respondWith(cacheFirst(req, url.pathname.startsWith('/fonts/')))
})

async function cacheFirst(req, keep) {
  const c = await caches.open(CACHE)
  const hit = await c.match(req.url)
  if (hit) return hit
  try {
    const r = await fetch(req)
    if (keep && r.ok) c.put(req.url, r.clone()).catch(() => {})
    return r
  } catch {
    return new Response('', { status: 504, statusText: 'Offline and not saved' })
  }
}

async function networkFirst(req) {
  const c = await caches.open(CACHE)
  try {
    const r = await Promise.race([fetch(req), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 6000))])
    if (r.ok) c.put(req.url, r.clone()).catch(() => {})
    return r
  } catch {
    const hit = await c.match(req.url)
    return hit || new Response('', { status: 504, statusText: 'Offline and not saved' })
  }
}
