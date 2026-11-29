import { canWait, enqueue, flush, formParts, newKey, outboxItems } from '@/shared/lib/outbox'

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

type Listener = (e: ApiError) => void
const listeners = new Set<Listener>()
/** Lets the shell react to 401 (signed out) and password_change_required globally. */
export function onAuthError(l: Listener) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** The reply to a change that was kept on this device to send later (no connection). */
export type Queued = { queued: true; key: string; message: string }
export const isQueued = (r: unknown): r is Queued => !!r && typeof r === 'object' && (r as any).queued === true

/** Connection state, as seen by requests (the browser's own "online" flag can't see a dead server). */
let reachable = true
const netSubs = new Set<(up: boolean) => void>()
export const onReachability = (f: (up: boolean) => void) => { netSubs.add(f); return () => { netSubs.delete(f) } }
export const isReachable = () => reachable
function setReachable(up: boolean) {
  if (up === reachable) return
  reachable = up
  netSubs.forEach((f) => f(up))
  // The desktop app shows it in its toolbar.
  try { (window as any).flutter_inappwebview?.callHandler('desktopNet', up) } catch { /* not in the desktop app */ }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const method = opts.method ?? (opts.body || opts.form ? 'POST' : 'GET')
  const init: RequestInit = { method, credentials: 'same-origin', headers: {} }
  const headers = init.headers as Record<string, string>
  if (opts.form) init.body = opts.form
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(opts.body)
  }
  // Every change carries a key, so a resend (after a timeout or from the offline queue) is never doubled.
  const key = method === 'GET' ? null : newKey()
  if (key) headers['Idempotency-Key'] = key
  let res: Response
  try {
    res = await fetch(path, init)
  } catch {
    setReachable(false)
    if (key && canWait(method, path)) return (await keep(key, method, path, opts)) as T
    throw new ApiError(0, 'network', "You're offline or CoreOps can't be reached.")
  }
  // The service worker answers with a saved copy (or a 503 "offline") when the server can't be reached.
  const fromCache = res.headers.get('x-coreops-offline')
  setReachable(!fromCache)
  if (fromCache && res.status === 503 && key && canWait(method, path)) return (await keep(key, method, path, opts)) as T
  const text = await res.text()
  const data = text ? safeJson(text) : null
  if (!res.ok) {
    const err = new ApiError(res.status, data?.error ?? 'error', data?.message ?? `Request failed (${res.status})`)
    if (res.status === 401 || err.code === 'password_change_required') listeners.forEach((l) => l(err))
    throw err
  }
  if (!fromCache) flushSoon()
  return data as T
}

async function keep(key: string, method: string, path: string, opts: { body?: unknown; form?: FormData }): Promise<Queued> {
  await enqueue({ key, method, path, body: opts.form ? undefined : opts.body, form: opts.form ? formParts(opts.form) : undefined })
  return { queued: true, key, message: 'Saved on this device. It will be sent when CoreOps can be reached again.' }
}

// After any answer from the server, send what waited (at most once every few seconds).
let lastFlush = 0
function flushSoon() {
  if (Date.now() - lastFlush < 5000 || !outboxItems().some((i) => !i.error)) return
  lastFlush = Date.now()
  flush()
}

function safeJson(t: string) {
  try {
    return JSON.parse(t)
  } catch {
    return null
  }
}

export function qs(params: Record<string, string | number | undefined | null | boolean>) {
  const p = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  })
  const s = p.toString()
  return s ? `?${s}` : ''
}
