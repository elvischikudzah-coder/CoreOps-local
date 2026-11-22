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

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const init: RequestInit = { method: opts.method ?? (opts.body || opts.form ? 'POST' : 'GET'), credentials: 'same-origin', headers: {} }
  if (opts.form) init.body = opts.form
  else if (opts.body !== undefined) {
    ;(init.headers as Record<string, string>)['Content-Type'] = 'application/json'
    init.body = JSON.stringify(opts.body)
  }
  let res: Response
  try {
    res = await fetch(path, init)
  } catch {
    throw new ApiError(0, 'network', 'Cannot reach CoreOps. Check that the server is running.')
  }
  const text = await res.text()
  const data = text ? safeJson(text) : null
  if (!res.ok) {
    const err = new ApiError(res.status, data?.error ?? 'error', data?.message ?? `Request failed (${res.status})`)
    if (res.status === 401 || err.code === 'password_change_required') listeners.forEach((l) => l(err))
    throw err
  }
  return data as T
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
