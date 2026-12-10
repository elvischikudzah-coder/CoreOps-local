// CoreOps service worker: the app keeps working when CoreOps can't be reached.
//
//   • The app itself (every script, style, font and image of the build, listed in
//     /asset-manifest.json) is saved when the worker installs; pages open from the saved copy
//     when the server doesn't answer.
//   • Data (GET /api/…): fresh from the server when it answers, saved for next time; without a
//     connection the last saved copy is returned (marked with X-CoreOps-Offline), so every page
//     already seen opens offline. Receipt photos and other files are kept too, up to a limit.
//   • Changes are not handled here: the app keeps them in its outbox (IndexedDB) and sends them
//     when the connection is back.
//   • Maps: OpenFreeMap tiles/fonts and this server's offline map (/map/…), as before.
// Signing out clears the saved data ({type: 'clear'}).
const MAP = 'co-map-v1'
const APP = 'co-app-v2'
const DATA = 'co-data-v1'
const FILES = 'co-files-v1'
const MAX_DATA = 1500
const MAX_FILES = 400

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(APP)
    try {
      const r = await fetch('/asset-manifest.json', { cache: 'no-store' })
      const list = r.ok ? await r.json() : []
      await Promise.all(['/', ...list].map((u) => fetch(u, { cache: 'no-store' }).then((x) => x.ok && c.put(u === '/' ? '/__shell' : u, x)).catch(() => {})))
    } catch { /* offline at install: pieces are saved as they load */ }
  })())
  self.skipWaiting()
})

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('co-app-') && k !== APP) await caches.delete(k)
  await self.clients.claim()
})()))

self.addEventListener('message', (e) => {
  if (e.data?.type === 'clear') e.waitUntil(Promise.all([caches.delete(DATA), caches.delete(FILES)]))
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.hostname === 'tiles.openfreemap.org') {
    e.respondWith(url.pathname === '/planet' ? networkFirst(req, MAP, 6000) : cacheFirst(req, MAP, url.pathname.startsWith('/fonts/')))
    return
  }
  if (url.origin !== self.location.origin) return
  const p = url.pathname
  if (p.startsWith('/map/tiles/') || p.startsWith('/map/fonts/')) { e.respondWith(cacheFirst(req, MAP, p.startsWith('/map/fonts/'))); return }
  if (p === '/api/live' || p.startsWith('/api/auth/') || req.headers.get('upgrade')) return
  if (p.startsWith('/api/')) { e.respondWith(data(req, url)); return }
  if (req.mode === 'navigate') { e.respondWith(shell(req)); return }
  if (p.startsWith('/assets/')) { e.respondWith(cacheFirst(req, APP, true)); return }
  e.respondWith(networkFirst(req, APP, 5000)) // icons, sw-adjacent files, /map/local.json…
})

/** A proxy in front of the server (the Cloudflare tunnel) answers for it when it is down: 502/504
 *  or 52x/530 with its own HTML page. Treat that like no connection. Our API's own JSON errors pass. */
const unreachable = (r) => {
  const s = r.status
  if (!(s === 502 || s === 503 || s === 504 || (s >= 520 && s <= 530))) return false
  return !(r.headers.get('content-type') || '').includes('application/json')
}

const offline = (msg) => new Response(JSON.stringify({ error: 'offline', message: msg }), {
  status: 503, headers: { 'Content-Type': 'application/json', 'X-CoreOps-Offline': '1' },
})

/** Pages: the server's copy when it answers within a few seconds, else the saved app. */
async function shell(req) {
  const c = await caches.open(APP)
  try {
    const r = await timed(fetch(req), 4000)
    if (unreachable(r)) throw new Error('unreachable')
    if (r.ok && (r.headers.get('content-type') || '').includes('text/html')) c.put('/__shell', r.clone()).catch(() => {})
    return r
  } catch {
    return (await c.match('/__shell')) || new Response('<h1>CoreOps is offline</h1><p>Open CoreOps once while connected so it can be used offline.</p>', { status: 503, headers: { 'Content-Type': 'text/html' } })
  }
}

/** Data and files from the API: fresh when possible, the saved copy when not. */
async function data(req, url) {
  const isJson = !/\/(file|crop|photo|avatar|thumb|image|download|export)\b/.test(url.pathname) && !url.pathname.endsWith('.pdf')
  const name = isJson ? DATA : FILES
  const c = await caches.open(name)
  const live = fetch(req)
  live.catch(() => {})
  try {
    const r = await timed(live, isJson ? 12000 : 30000)
    if (unreachable(r)) throw new Error('unreachable')
    if (r.ok && r.status === 200 && !r.headers.get('content-range')) {
      c.put(req.url, r.clone()).then(() => trim(name, isJson ? MAX_DATA : MAX_FILES)).catch(() => {})
    }
    return r
  } catch {
    const hit = await c.match(req.url)
    if (hit) {
      const h = new Headers(hit.headers)
      h.set('X-CoreOps-Offline', hit.headers.get('date') || '1')
      return new Response(hit.body, { status: hit.status, headers: h })
    }
    // Slow but connected, and nothing saved: keep waiting for the server.
    try { const r = await live; if (!unreachable(r)) return r } catch { /* offline */ }
    return offline("You're offline, and this hasn't been opened on this device yet.")
  }
}

let trimming = false
async function trim(name, max) {
  if (trimming) return
  trimming = true
  try {
    const c = await caches.open(name)
    const keys = await c.keys()
    for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]) // oldest first
  } finally { trimming = false }
}

function timed(p, ms) {
  return Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('slow')), ms))])
}

async function cacheFirst(req, name, keep) {
  const c = await caches.open(name)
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

async function networkFirst(req, name, ms) {
  const c = await caches.open(name)
  try {
    const r = await timed(fetch(req), ms)
    if (unreachable(r)) throw new Error('unreachable')
    if (r.ok) c.put(req.url, r.clone()).catch(() => {})
    return r
  } catch {
    const hit = await c.match(req.url)
    return hit || new Response('', { status: 504, statusText: 'Offline and not saved' })
  }
}
