export function money(v: number | null | undefined, currency = 'USD') {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return `${currency} ${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function num(v: number | null | undefined) {
  if (v === null || v === undefined) return '—'
  return Number(v).toLocaleString('en-US')
}

/** Receipt dates as dd/mm/yyyy ("2026-03-06" → "06/03/2026"). */
export function dmy(v?: string | null) {
  if (!v) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v
}

/** "06/03/2026", "6-3-26", "06.03.2026", "06032026" → "2026-03-06" (day first). Null if not a date. */
export function parseDmy(v: string): string | null {
  const t = v.trim()
  let m = /^(\d{1,2})[/.\-\s](\d{1,2})[/.\-\s](\d{2}|\d{4})$/.exec(t) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(t)
  if (!m) return null
  const d = +m[1], mo = +m[2], y = m[3].length === 2 ? 2000 + +m[3] : +m[3]
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function date(v?: string | null) {
  if (!v) return '—'
  const d = new Date(v.length === 10 ? v + 'T00:00:00' : v)
  if (Number.isNaN(d.getTime())) return v
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

export function dateTime(v?: string | null) {
  if (!v) return '—'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return v
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export function relative(v?: string | null) {
  if (!v) return '—'
  const d = new Date(v).getTime()
  const s = Math.round((Date.now() - d) / 1000)
  if (Number.isNaN(s)) return v
  const abs = Math.abs(s)
  const fmt = (n: number, u: string) => `${n} ${u}${n === 1 ? '' : 's'}`
  const out = abs < 60 ? 'just now' : abs < 3600 ? fmt(Math.round(abs / 60), 'minute') : abs < 86400 ? fmt(Math.round(abs / 3600), 'hour') : abs < 86400 * 30 ? fmt(Math.round(abs / 86400), 'day') : date(v)
  if (out === 'just now' || abs >= 86400 * 30) return out
  return s >= 0 ? `${out} ago` : `in ${out}`
}

export function monthLabel(ym: string) {
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m) return ym
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })
}

export function todayISO() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function roleLabel(r: string) {
  return ({ employee: 'Employee', finance: 'Finance', company_admin: 'Company Admin', garage: 'Garage' } as Record<string, string>)[r] ?? r
}
