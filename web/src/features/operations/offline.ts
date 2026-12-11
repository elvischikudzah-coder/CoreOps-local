// Offline navigation: when a route is calculated, the map for that journey is saved in the browser
// so navigation keeps working if the connection drops.
//   • Map tiles (OpenFreeMap vector tiles, zoom 6–14 — the map draws closer zooms from z14), in a
//     corridor along the route (wide at low zoom, ~1–2 km at street level) plus extra around the
//     start and the destination; map fonts and the tile index. Kept in Cache Storage and served by
//     the service worker (/sw.js) when there is no connection.
//   • The route itself (geometry, every turn with its distance, the destination) in IndexedDB, so
//     directions, progress and voice work without the routing server.
// Saved routes expire after EXPIRE_DAYS; tiles shared by several routes are kept until the last
// route using them is deleted. OpenFreeMap allows this kind of client-side caching (no key, no limits).
import { useEffect, useState } from 'react'
import type { Route } from '@/features/operations/navigation'

import { LOCAL_MAP, localTiles } from '@/shared/lib/localmap'
export const CACHE = 'co-map-v1'
export const EXPIRE_DAYS = 30
const TILEJSON = 'https://tiles.openfreemap.org/planet'
const FONTS = ['Noto Sans Regular', 'Noto Sans Bold']
const FONT_RANGES = ['0-255', '256-511', '8192-8447']
/** Corridor half-width (km) per zoom; low zooms cover more ground with few tiles. */
const BUFFER_KM: Record<number, number> = { 6: 25, 7: 20, 8: 15, 9: 12, 10: 10, 11: 7, 12: 5, 13: 2, 14: 1.2 }
const END_KM = 3 // extra street-level coverage around the start and the destination
const MAX_TILES = 6000

export type SavedRoute = {
  id: string; key: string; name: string; mode: string
  destination: { id: string; name: string; lat: number; lng: number }
  route: Route; createdAt: number; lastUsed: number
  tiles: string[]; bytes: number; total: number; failed: number; complete: boolean
}

// ------------------------------------------------------------------ status (shared by the map and the panel)

export type OfflineStatus = {
  online: boolean
  download: { routeId: string; done: number; total: number; failed: number; bytes: number } | null
  saved: Record<string, { complete: boolean; failed: number; bytes: number }>
}
let status: OfflineStatus = { online: typeof navigator === 'undefined' ? true : navigator.onLine, download: null, saved: {} }
const listeners = new Set<() => void>()
const set = (p: Partial<OfflineStatus>) => { status = { ...status, ...p }; listeners.forEach((l) => l()) }
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => set({ online: true }))
  window.addEventListener('offline', () => set({ online: false }))
}
export function useOfflineStatus() {
  const [s, setS] = useState(status)
  useEffect(() => { const l = () => setS(status); listeners.add(l); return () => { listeners.delete(l) } }, [])
  return s
}
/** Called when a request fails although the browser still says "online" (e.g. Wi-Fi without internet). */
export function markOffline() { if (status.online) set({ online: false }) }
export function markOnline() { if (!status.online) set({ online: true }) }

// ------------------------------------------------------------------ service worker

let registered = false
export function registerMapWorker() {
  if (registered || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  registered = true
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* not a secure context (e.g. plain http on a LAN address) */ })
  purgeExpired().catch(() => {})
}

// ------------------------------------------------------------------ IndexedDB

function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open('vantora-offline', 1)
    r.onupgradeneeded = () => { const s = r.result.createObjectStore('routes', { keyPath: 'id' }); s.createIndex('key', 'key') }
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db()
  return new Promise((res, rej) => { const q = fn(d.transaction('routes', mode).objectStore('routes')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error) })
}
export const listRoutes = () => tx<SavedRoute[]>('readonly', (s) => s.getAll()).then((a) => a.sort((x, y) => y.lastUsed - x.lastUsed)).catch(() => [] as SavedRoute[])
const putRoute = (r: SavedRoute) => tx('readwrite', (s) => s.put(r))

/** The newest saved route to this destination with this travel mode (for use offline). */
export async function savedRouteFor(key: string): Promise<SavedRoute | null> {
  const all = (await listRoutes()).filter((r) => r.key === key && Date.now() - r.createdAt < EXPIRE_DAYS * 864e5)
  const r = all[0] ?? null
  if (r) putRoute({ ...r, lastUsed: Date.now() }).catch(() => {})
  return r
}

/** Delete a saved route and the tiles no other saved route uses. */
export async function deleteRoute(id: string) {
  const all = await listRoutes()
  const gone = all.find((r) => r.id === id)
  if (!gone) return
  await tx('readwrite', (s) => s.delete(id))
  const keep = new Set(all.filter((r) => r.id !== id).flatMap((r) => r.tiles))
  const c = await caches.open(CACHE)
  await Promise.all(gone.tiles.filter((u) => !keep.has(u)).map((u) => c.delete(u)))
  const saved = { ...status.saved }; delete saved[id]; set({ saved })
}

export async function purgeExpired(days = EXPIRE_DAYS) {
  for (const r of await listRoutes()) if (Date.now() - r.lastUsed > days * 864e5) await deleteRoute(r.id)
}

/** When storage is nearly full, drop the least recently used routes (never the active one). */
async function makeRoom(activeId: string) {
  const est = await navigator.storage?.estimate?.()
  if (!est?.quota || !est.usage || est.usage / est.quota < 0.8) return
  for (const r of (await listRoutes()).reverse()) {
    if (r.id === activeId) continue
    await deleteRoute(r.id)
    const e2 = await navigator.storage.estimate()
    if (!e2.quota || (e2.usage ?? 0) / e2.quota < 0.7) return
  }
}

export async function storageUsed() {
  const routes = await listRoutes()
  const est = await navigator.storage?.estimate?.().catch(() => undefined)
  return { routes, bytes: routes.reduce((s, r) => s + r.bytes, 0), quota: est?.quota ?? null }
}

// ------------------------------------------------------------------ the corridor of tiles

const lon2x = (lng: number, z: number) => Math.floor(((lng + 180) / 360) * 2 ** z)
const lat2y = (lat: number, z: number) => { const r = (lat * Math.PI) / 180; return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z) }
const kmToDeg = (km: number, lat: number) => ({ lat: km / 110.57, lng: km / (111.32 * Math.cos((lat * Math.PI) / 180)) })

export function corridorTiles(coords: [number, number][]): { z: number; x: number; y: number }[] {
  const out = new Map<string, { z: number; x: number; y: number }>()
  const box = (z: number, lng: number, lat: number, km: number) => {
    const d = kmToDeg(km, lat)
    for (let x = lon2x(lng - d.lng, z); x <= lon2x(lng + d.lng, z); x++)
      for (let y = lat2y(lat + d.lat, z); y <= lat2y(lat - d.lat, z); y++) out.set(`${z}/${x}/${y}`, { z, x, y })
  }
  for (const zs of Object.keys(BUFFER_KM)) {
    const z = +zs, km = BUFFER_KM[z]
    // Sample the route every ~half a buffer so the boxes overlap into one continuous corridor.
    let last: [number, number] | null = null
    for (const c of coords) {
      if (last && Math.hypot((c[0] - last[0]) * 111 * Math.cos((c[1] * Math.PI) / 180), (c[1] - last[1]) * 111) < km / 2) continue
      box(z, c[0], c[1], km); last = c
    }
    const end = coords[coords.length - 1]
    box(z, end[0], end[1], km)
    if (z >= 13) { box(z, coords[0][0], coords[0][1], END_KM); box(z, end[0], end[1], END_KM) }
  }
  return [...out.values()].sort((a, b) => a.z - b.z).slice(0, MAX_TILES)
}

// ------------------------------------------------------------------ download

async function tileTemplate(c: Cache): Promise<string | null> {
  try {
    const r = await fetch(TILEJSON, { cache: 'no-cache' })
    if (r.ok) { await c.put(TILEJSON, r.clone()); return (await r.json()).tiles?.[0] ?? null }
  } catch { /* offline */ }
  const hit = await c.match(TILEJSON)
  return hit ? (await hit.json()).tiles?.[0] ?? null : null
}

const running = new Set<string>()

/** Save everything needed to navigate this route offline. Safe to call repeatedly. */
export async function cacheJourney(key: string, name: string, mode: string, destination: SavedRoute['destination'], route: Route) {
  if (typeof caches === 'undefined' || typeof indexedDB === 'undefined' || running.has(route.id)) return
  running.add(route.id)
  try {
    const prev = (await listRoutes()).find((r) => r.id === route.id)
    const rec: SavedRoute = prev
      ? { ...prev, lastUsed: Date.now() }
      : { id: route.id, key, name, mode, destination, route, createdAt: Date.now(), lastUsed: Date.now(), tiles: [], bytes: 0, total: 0, failed: 0, complete: false }
    await putRoute(rec) // the route and its directions first: these matter most offline
    if (prev?.complete) { set({ saved: { ...status.saved, [rec.id]: { complete: true, failed: 0, bytes: rec.bytes } } }); return }
    await makeRoom(rec.id)
    const c = await caches.open(CACHE)
    const tpl = LOCAL_MAP?.available ? localTiles() : await tileTemplate(c)
    if (!tpl) { set({ saved: { ...status.saved, [rec.id]: { complete: false, failed: 1, bytes: 0 } } }); return }
    const urls = [
      ...FONTS.flatMap((f) => FONT_RANGES.map((r) => LOCAL_MAP?.available && LOCAL_MAP.fonts ? `${location.origin}/map/fonts/${encodeURIComponent(f)}/${r}.pbf` : `https://tiles.openfreemap.org/fonts/${encodeURIComponent(f)}/${r}.pbf`)),
      ...corridorTiles(route.coords).map((t) => tpl.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y))),
    ]
    let done = 0, failed = 0, bytes = 0
    const update = () => set({ download: { routeId: rec.id, done, total: urls.length, failed, bytes } })
    update()
    let i = 0
    const worker = async () => {
      while (i < urls.length) {
        const u = urls[i++]
        try {
          const hit = await c.match(u)
          if (hit) { bytes += Number(hit.headers.get('content-length') ?? 0) || 0 }
          else {
            const r = await fetch(u)
            if (!r.ok) throw new Error(String(r.status))
            const size = (await r.clone().blob()).size
            try { await c.put(u, r) } catch { await makeRoom(rec.id); throw new Error('storage full') }
            bytes += size
          }
        } catch { failed++ }
        done++
        if (done % 10 === 0 || done === urls.length) update()
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker))
    const final: SavedRoute = { ...rec, tiles: urls, bytes, total: urls.length, failed, complete: failed === 0 }
    await putRoute(final)
    set({ download: null, saved: { ...status.saved, [rec.id]: { complete: final.complete, failed, bytes } } })
  } finally {
    running.delete(route.id)
  }
}

export const fmtBytes = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`)
