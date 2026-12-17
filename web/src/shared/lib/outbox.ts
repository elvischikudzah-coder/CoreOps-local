// Changes made while Vantora can't be reached (web and the desktop app).
//
// A change that fails because there is no connection is kept in this browser (IndexedDB) — the JSON
// body, or every field and file of an upload — and sent in order when the connection is back. Each
// change carries an Idempotency-Key, so a resend never creates a duplicate on the server. Changes
// the server refuses (a 4xx) stay in the list with the server's reason until they are discarded.
// Receipts always go through here, online too: picked files are kept first and sent from here, so
// closing the app never loses them; they carry on the next time it opens.
import { useSyncExternalStore } from 'react'

export type FormPart = { name: string; value: string | Blob; filename?: string }
export type OutboxItem = {
  key: string; method: string; path: string; label: string
  body?: unknown; form?: FormPart[]
  created: number; attempts: number; error?: string
  /** Who made the change: only their own changes are sent with their session. */
  user?: string
  /** Not sent yet: this device is still reading it (receipt photos in the Windows app). */
  hold?: boolean
  /** Sent without the "made offline" notice (receipts, which show their own progress). */
  quiet?: boolean
}

const DB = 'vantora-outbox'
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'key' })
    r.onsuccess = () => res(r.result)
    r.onerror = () => rej(r.error)
  })
}
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await open()
  return new Promise((res, rej) => {
    const q = fn(d.transaction('items', mode).objectStore('items'))
    q.onsuccess = () => res(q.result)
    q.onerror = () => rej(q.error)
  })
}

// ------------------------------------------------------------------ state for the UI

let all: OutboxItem[] = []
let items: OutboxItem[] = []
let user: string | null = null
let sending = false
export function setOutboxUser(id: string) { user = id; items = all.filter((i) => !i.user || i.user === user); emit(); flush() }
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
async function reload() {
  try { all = (await run<OutboxItem[]>('readonly', (s) => s.getAll())).sort((a, b) => a.created - b.created) } catch { all = [] }
  items = user ? all.filter((i) => !i.user || i.user === user) : []
  emit()
}
export function useOutbox() {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb) }, () => items)
}
export const useSending = () => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb) }, () => sending)
export const outboxItems = () => items

export const newKey = () =>
  (globalThis.crypto && 'randomUUID' in crypto) ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

/** A short name for a waiting change ("Receipt", "Receipt claim"…). */
export function labelFor(method: string, path: string): string {
  if (path.startsWith('/api/receipts')) return method === 'DELETE' ? 'Delete receipt' : 'Receipt'
  if (path.startsWith('/api/ocr/documents')) return 'Scanned document'
  if (path.startsWith('/api/expenses')) return path.endsWith('/submit') ? 'Submit claim' : path.endsWith('/withdraw') ? 'Withdraw claim' : 'Receipt claim'
  if (path.startsWith('/api/requests')) return path.includes('decision') ? 'Approval' : path.endsWith('/cancel') ? 'Cancel request' : 'Request'
  if (path.startsWith('/api/petty')) return 'Petty cash'
  if (path.startsWith('/api/meals')) return 'Food order'
  if (path.startsWith('/api/my-vehicle')) return path.includes('/fuel') ? 'Fuel entry' : 'Vehicle'
  if (path.startsWith('/api/compliance')) return path.includes('inspection') ? 'Inspection' : 'Location'
  if (path.startsWith('/api/notifications')) return 'Mark notifications read'
  return 'Change'
}

/** Changes that need the server there and then (signing in, passwords, reading a photo). */
export function canWait(method: string, path: string) {
  if (method === 'GET' || method === 'HEAD') return false
  // Background bookkeeping (daily stat snapshots) isn't a change of yours: dropped when offline.
  return !(path.startsWith('/api/auth/') || path.startsWith('/api/stats/') || path.startsWith('/api/wifi/') || path.startsWith('/api/me/password') || path.endsWith('/read') || path.endsWith('/read-file') || path.startsWith('/api/admin/'))
}

export async function enqueue(it: Omit<OutboxItem, 'created' | 'attempts' | 'label'> & { label?: string }) {
  const item: OutboxItem = { ...it, label: it.label ?? labelFor(it.method, it.path), created: Date.now(), attempts: 0, user: user ?? undefined }
  await run('readwrite', (s) => s.put(item))
  await reload()
  window.dispatchEvent(new CustomEvent('vantora:queued', { detail: item }))
}

/** Replaces a waiting change (e.g. a receipt photo once this device has read it). */
export async function update(item: OutboxItem) {
  await run('readwrite', (s) => s.put(item))
  await reload()
}

export const formParts = (fd: FormData): FormPart[] =>
  [...fd.entries()].map(([name, v]) => (typeof v === 'string' ? { name, value: v } : { name, value: v, filename: (v as File).name }))

export async function discard(key: string) {
  await run('readwrite', (s) => s.delete(key))
  await reload()
}

/** Signing out: nothing of this person's stays in the browser. */
export async function clearOutbox() {
  try { await run('readwrite', (s) => s.clear()) } catch { /* nothing kept */ }
  await reload()
}

// ------------------------------------------------------------------ sending

/** Sends every waiting change in order; stops at the first one that can't reach the server. */
export async function flush(): Promise<number> {
  if (sending || !user) return 0
  await reload()
  const todo = items.filter((i) => !i.error && !i.hold)
  if (!todo.length) return 0
  sending = true; emit()
  let sent = 0, loud = 0
  try {
    for (const it of todo) {
      const init: RequestInit = { method: it.method, credentials: 'same-origin', headers: { 'Idempotency-Key': it.key, 'X-Vantora-Outbox': '1' } }
      if (it.form) {
        const fd = new FormData()
        for (const p of it.form) typeof p.value === 'string' ? fd.append(p.name, p.value) : fd.append(p.name, p.value, p.filename)
        init.body = fd
      } else if (it.body !== undefined && it.method !== 'DELETE') {
        ;(init.headers as Record<string, string>)['Content-Type'] = 'application/json'
        init.body = JSON.stringify(it.body)
      }
      let res: Response
      try { res = await fetch(it.path, init) } catch { break } // still offline
      if (res.headers.get('x-vantora-offline')) break // the service worker answered: no server
      // Busy, in progress or a server fault: try again later, in order.
      if (res.status === 409 && (await res.clone().json().catch(() => null))?.error === 'in_progress') break
      if (res.status === 429 || res.status >= 500) break
      if (res.ok) {
        await run('readwrite', (s) => s.delete(it.key))
        sent++
        if (!it.quiet) loud++
      } else {
        const data = await res.json().catch(() => null)
        await run('readwrite', (s) => s.put({ ...it, attempts: it.attempts + 1, error: data?.message ?? `Refused (${res.status})` }))
      }
    }
  } finally {
    sending = false
    await reload()
  }
  // More became ready while sending (e.g. a receipt read meanwhile): go round again.
  if (sent && items.some((i) => !i.error && !i.hold)) setTimeout(() => void flush(), 0)
  // detail: how many changes made offline were sent (quiet ones refresh the pages without a notice).
  if (sent) window.dispatchEvent(new CustomEvent('vantora:synced', { detail: loud }))
  return sent
}

/** Starts sending when the connection comes back, and every 20 s while something waits. */
export function startOutbox() {
  reload().then(() => flush())
  window.addEventListener('online', () => flush())
  setInterval(() => { if (items.some((i) => !i.error && !i.hold)) flush() }, 20_000)
}
