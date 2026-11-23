import { createContext, ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, ChevronLeft, ChevronRight, Download, Info, Inbox, Loader2, RefreshCw, Search, X, XCircle,
} from 'lucide-react'
import { api, ApiError } from './api'

// ------------------------------------------------------------------ data hook

export function useApi<T = any>(path: string | null, opts: { refetchInterval?: number } = {}) {
  return useQuery<T, ApiError>({
    queryKey: [path],
    queryFn: () => api<T>(path!),
    enabled: !!path,
    refetchInterval: opts.refetchInterval,
  })
}

// ------------------------------------------------------------------ layout bits

export function PageHeader({ title, description, actions, children, hero }: { title: string; description?: string; actions?: ReactNode; children?: ReactNode; hero?: boolean }) {
  // hero = dashboard greeting (Phinova "Welcome back, …": large heading + grey subline).
  return (
    <div className={`flex flex-col gap-3 md:flex-row md:justify-between ${hero ? 'mb-6 md:items-end' : 'mb-5 md:items-center'}`}>
      <div className="min-w-0">
        <h1 className={hero ? 'font-display text-[28px] font-medium leading-tight tracking-tight text-ink-strong sm:text-[32px]' : 'font-sans text-base font-medium text-ink'}>{title}</h1>
        {description && <p className={`max-w-2xl text-ink-2 ${hero ? 'mt-2 text-sm' : 'mt-1 text-[13px]'}`}>{description}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Card({ title, description, actions, children, className = '', pad = true }: { title?: ReactNode; description?: string; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 px-5 pb-1 pt-5">
          <div>
            {title && <h2 className="font-sans text-base font-medium text-ink">{title}</h2>}
            {description && <p className="mt-1 text-xs text-ink-3">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={pad ? 'p-5' : ''}>{children}</div>
    </section>
  )
}

// ------------------------------------------------------------------ stat-card history
// Every stat card draws a real sparkline, from (in order): an explicit `trend`; the page's own
// list (StatGrid `source` + card `of`), grouped by week; or the card's own daily values, which
// each card records once a day (/api/stats/history) so its graph fills in over time.

type StatSource = { rows: any[]; dateOf: (r: any) => string | null | undefined }
const StatSourceCtx = createContext<StatSource | null>(null)
const defaultDateOf = (r: any) => r.created_at ?? r.opened_at ?? r.submitted_at ?? r.expense_date ?? r.updated_at ?? r.purchase_date ?? null
const WEEK = 7 * 86_400_000

/** Weekly totals for the last `n` weeks (oldest first) and the `n` weeks before. */
export function weekly(rows: any[], dateOf: StatSource['dateOf'], of: (r: any) => boolean, measure: (r: any) => number, n = 8) {
  const end = Date.now()
  const cur = Array(n).fill(0), prev = Array(n).fill(0)
  for (const r of rows) {
    if (!of(r)) continue
    const t = Date.parse(dateOf(r) ?? '')
    if (isNaN(t)) continue
    const w = Math.floor((end - t) / WEEK)
    if (w >= 0 && w < n) cur[n - 1 - w] += measure(r)
    else if (w >= n && w < n * 2) prev[n * 2 - 1 - w] += measure(r)
  }
  return { cur, prev }
}

const seen = new Set<string>()
/** The card's own recorded daily values; records today's value once per session. */
function useDailyHistory(label: string, value: ReactNode, enabled: boolean) {
  const key = `${typeof window !== 'undefined' ? window.location.pathname : ''}|${label}`
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : ''
  const m = text.match(/-?[\d,]+(?:\.\d+)?/)
  const num = m ? parseFloat(m[0].replace(/,/g, '')) : NaN
  const q = useQuery<any>({
    queryKey: ['stat-history', key],
    queryFn: () => api(`/api/stats/history?key=${encodeURIComponent(key)}`),
    enabled, retry: false, staleTime: 5 * 60_000,
  })
  useEffect(() => {
    if (!enabled || isNaN(num)) return
    const once = `${key}|${new Date().toISOString().slice(0, 10)}|${num}`
    if (seen.has(once)) return
    seen.add(once)
    api('/api/stats/history', { body: { key, value: num } }).catch(() => {})
  }, [enabled, key, num])
  const pts: number[] = (q.data?.items ?? []).map((x: any) => Number(x.value))
  const today = new Date().toISOString().slice(0, 10)
  const hasToday = (q.data?.items ?? []).some((x: any) => x.day === today)
  if (!isNaN(num) && !hasToday) pts.push(num)
  return { pts: enabled && !isNaN(num) ? pts : [], numeric: !isNaN(num) }
}

const fmtNum = (v: number, money: boolean) => v.toLocaleString('en-US', money ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 1 })

/** Stat cards sit together in one white panel; cards rise in one after another.
 *  `source` = the page's list; cards with `of` draw weekly graphs from it. */
export function StatGrid({ children, title, actions, source, dateOf }: { children: ReactNode; title?: string; actions?: ReactNode; source?: any[]; dateOf?: StatSource['dateOf'] }) {
  const ctx = useMemo(() => (source ? { rows: source, dateOf: dateOf ?? defaultDateOf } : null), [source, dateOf])
  return (
    <StatSourceCtx.Provider value={ctx}>
    <section className="co-rise mb-5 rounded-2xl bg-white p-2.5">
      {(title || actions) && <header className="flex items-center justify-between px-3 pb-3 pt-2"><h2 className="font-sans text-base font-medium text-ink-strong">{title}</h2>{actions}</header>}
      <div className="co-stagger grid grid-cols-2 gap-2.5 lg:grid-cols-4">{children}</div>
    </section>
    </StatSourceCtx.Provider>
  )
}

/** Animates the first number inside a string or number ("USD 1,051.83" counts up to 1,051.83). */
export function CountUp({ value }: { value: ReactNode }) {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : null
  const m = text?.match(/-?[\d,]+(?:\.\d+)?/)
  const target = m ? parseFloat(m[0].replace(/,/g, '')) : NaN
  const decimals = m && m[0].includes('.') ? m[0].split('.')[1].length : 0
  const [shown, setShown] = useState(isNaN(target) ? 0 : 0)
  useEffect(() => {
    if (isNaN(target)) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(target); return }
    let raf = 0
    const start = performance.now(), dur = 900
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / dur)
      setShown(target * (1 - Math.pow(1 - k, 3)))
      if (k < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target])
  if (!text || !m || isNaN(target)) return <>{value}</>
  const formatted = shown.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
  return <>{text.slice(0, m.index)}{formatted}{text.slice((m.index ?? 0) + m[0].length)}</>
}

/** Activity card (reference "Pipeline Runs"): title, smooth sparkline with a faded comparison
 *  line, large figure, then "Goal ····· value" rows. `featured` = dark card. */
export function StatCard({ label, value, hint, icon: Icon, onClick, active, tone, delta, featured, trend: trendIn, compare: compareIn, rows: rowsIn, of, measure, money }: {
  label: string; value: ReactNode; hint?: ReactNode; icon?: any; onClick?: () => void; active?: boolean; tone?: 'warning' | 'error' | 'success'
  delta?: { value: string; up: boolean; good?: boolean }; featured?: boolean; trend?: number[]; compare?: number[]; rows?: [string, ReactNode][]
  /** Which rows of the StatGrid source this card counts (weekly graph). */
  of?: (r: any) => boolean
  /** Sum this per row instead of counting rows. */
  measure?: (r: any) => number
  money?: boolean
}) {
  const src = useContext(StatSourceCtx)
  const fromList = !trendIn && src && of ? weekly(src.rows, src.dateOf, of, measure ?? (() => 1)) : null
  const daily = useDailyHistory(label, value, !trendIn && !fromList)
  const trend = trendIn ?? fromList?.cur ?? (daily.pts.length > 1 ? daily.pts : undefined)
  const compare = compareIn ?? fromList?.prev
  const sumArr = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const rows: [string, ReactNode][] | undefined = rowsIn ?? (fromList
    ? [['This week', fmtNum(fromList.cur[fromList.cur.length - 1], !!money)], ['Weekly average', fmtNum(sumArr(fromList.cur) / fromList.cur.length, !!money)]]
    : daily.pts.length > 1 ? [['Days tracked', String(daily.pts.length)], ['Lowest · highest', `${fmtNum(Math.min(...daily.pts), !!money)} · ${fmtNum(Math.max(...daily.pts), !!money)}`]]
    : daily.numeric ? [['Daily history', 'starts today']] : undefined)
  const Tag = onClick ? 'button' : 'div'
  const iconCls = featured ? 'border-white/20 text-white' : tone === 'error' ? 'border-error/30 text-error' : tone === 'success' ? 'border-success/30 text-success' : tone === 'warning' ? 'border-secondary text-secondary-ink' : 'border-line text-ink-body'
  const good = delta ? (delta.good ?? delta.up) : true
  return (
    <Tag
      onClick={onClick}
      aria-pressed={onClick ? !!active : undefined}
      className={`co-lift flex min-h-[132px] flex-col rounded-xl p-4 text-left ${featured ? 'bg-ink-strong text-white' : 'bg-bg'} ${onClick ? (featured ? 'cursor-pointer hover:bg-night' : 'cursor-pointer hover:bg-primary-tint') : ''} ${active ? 'ring-2 ring-primary' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={`text-[13px] ${featured ? 'text-white/85' : 'text-ink-body'}`}>{label}</span>
        {Icon && <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-transparent ${iconCls}`}><Icon aria-hidden className="h-4 w-4" strokeWidth={1.7} /></span>}
      </div>
      {trend && trend.length > 1 && <SparklineSlot trend={trend} compare={compare} dark={featured} />}
      <span className={`tabular mt-auto pt-3 font-display text-[26px] font-medium leading-tight tracking-tight [overflow-wrap:anywhere] ${featured ? 'text-white' : 'text-ink-strong'}`}><CountUp value={value} /></span>
      {rows && rows.length > 0 && (
        <dl className="mt-2 space-y-1">
          {rows.map(([k, v]) => (
            <div key={k} className={`flex items-baseline gap-2 text-[11px] ${featured ? 'text-white/60' : 'text-ink-3'}`}>
              <dt>{k}</dt><span aria-hidden className={`flex-1 border-b border-dotted ${featured ? 'border-white/25' : 'border-ink-4'}`} /><dd className={`tabular ${featured ? 'text-white' : 'text-ink'}`}>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {(delta || hint) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
          {delta && <span className={`rounded-full px-2 py-0.5 ${featured ? 'bg-white/10 text-white' : good ? 'bg-success-bg text-success-ink' : 'bg-error-bg text-error-ink'}`}>{delta.up ? '↑' : '↓'} {delta.value}</span>}
          {hint && <span className={featured ? 'text-white/60' : 'text-ink-3'}>{hint}</span>}
        </div>
      )}
    </Tag>
  )
}

// Lazy bridge to the chart module (keeps ui.tsx free of a circular import).
let SparkComp: any = null
function SparklineSlot(props: { trend: number[]; compare?: number[]; dark?: boolean }) {
  const [C, setC] = useState<any>(() => SparkComp)
  useEffect(() => { if (!C) import('./charts').then((m) => { SparkComp = m.Sparkline; setC(() => m.Sparkline) }) }, [C])
  return <div className="-mx-1 mt-2 h-16">{C ? <C data={props.trend} compare={props.compare} dark={props.dark} className="h-16 w-full" /> : null}</div>
}

// ------------------------------------------------------------------ badges

type Tone = 'neutral' | 'blue' | 'success' | 'warning' | 'error'
const toneCls: Record<Tone, string> = {
  // Figma status pills: 12% tints of Action Green / Red / Primary, peach for "waiting".
  neutral: 'bg-[#F4F5FA] text-ink-2',
  blue: 'bg-primary/10 text-primary',
  success: 'bg-[rgba(50,147,111,0.12)] text-success',
  warning: 'bg-secondary-tint text-secondary-ink',
  error: 'bg-[rgba(245,126,119,0.12)] text-error',
}

export function Badge({ tone = 'neutral', children, icon: Icon }: { tone?: Tone; children: ReactNode; icon?: any }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-3 py-0.5 text-xs ${toneCls[tone]}`}>
      {Icon && <Icon aria-hidden className="h-3 w-3" />}
      {children}
    </span>
  )
}

const STATUS_TONE: Record<string, Tone> = {
  Draft: 'neutral', Submitted: 'blue', Waiting: 'warning', 'Pending approval': 'warning', 'Auto-approved': 'success', Approved: 'success', Rejected: 'error',
  Paid: 'success', Cancelled: 'neutral', Fulfilled: 'success', Scheduled: 'blue', Failed: 'error', Processing: 'blue',
  Uploaded: 'blue', 'Needs your review': 'warning', Linked: 'success', Flagged: 'error', Verified: 'success',
  Open: 'blue', 'In progress': 'blue', 'Waiting for parts': 'warning', Completed: 'success', Disputed: 'error',
  active: 'success', invited: 'blue', suspended: 'error', Active: 'success', Assigned: 'blue', 'In stock': 'neutral', 'In repair': 'warning', Retired: 'neutral', Lost: 'error',
  Compliant: 'success', 'At risk': 'warning', 'Non-compliant': 'error', 'No data': 'neutral',
  Queued: 'neutral', Done: 'success', Extracted: 'blue', Confirmed: 'success',
}
const STATUS_ICON: Partial<Record<Tone, any>> = { success: CheckCircle2, warning: AlertTriangle, error: XCircle }
const STATUS_LABEL: Record<string, string> = { active: 'Active', invited: 'Invited', suspended: 'Suspended' }

const DOT: Record<Tone, string> = { neutral: 'bg-ink-4', blue: 'bg-primary', success: 'bg-success', warning: 'bg-secondary', error: 'bg-error' }

export function StatusBadge({ status }: { status?: string | null }) {
  if (!status) return <span className="text-ink-3">—</span>
  const tone = STATUS_TONE[status] ?? 'neutral'
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] text-ink-body">
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${DOT[tone]}`} />{STATUS_LABEL[status] ?? status}
    </span>
  )
}

export function complianceBand(score?: number | null): { label: string; tone: Tone; color: string } {
  if (score === null || score === undefined) return { label: 'No data', tone: 'neutral', color: '#94A3B8' }
  if (score >= 80) return { label: 'Compliant', tone: 'success', color: '#16A34A' }
  if (score >= 50) return { label: 'At risk', tone: 'warning', color: '#D97706' }
  return { label: 'Non-compliant', tone: 'error', color: '#DC2626' }
}

export function ScoreBadge({ score }: { score?: number | null }) {
  const b = complianceBand(score)
  return (
    <span className="inline-flex items-center gap-2">
      <span className="tabular font-semibold">{score ?? '—'}{score !== null && score !== undefined ? '%' : ''}</span>
      <Badge tone={b.tone} icon={STATUS_ICON[b.tone]}>{b.label}</Badge>
    </span>
  )
}

// ------------------------------------------------------------------ states

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <Loader2 aria-label={label} className="h-4 w-4 animate-spin" />
}

export function Skeleton({ className = 'h-4 w-full' }: { className?: string }) {
  return <div aria-hidden className={`co-skeleton rounded ${className}`} />
}

export function EmptyState({ title, text, action }: { title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <span className="mb-5 flex h-24 w-24 items-center justify-center rounded-full border border-line bg-bg"><Inbox aria-hidden className="h-9 w-9 text-ink-4" /></span>
      <p className="font-display text-base font-medium text-ink-strong">{title}</p>
      {text && <p className="mt-2 max-w-xs text-[13px] text-ink-2">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorState({ error, onRetry }: { error?: Error | null; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-center justify-between gap-3 rounded-xl bg-error-bg px-4 py-3 text-error-ink">
      <span className="flex items-center gap-2"><XCircle aria-hidden className="h-4 w-4" />{error?.message ?? 'Could not load this section.'}</span>
      {onRetry && <button className="btn-secondary btn-sm" onClick={onRetry}><RefreshCw aria-hidden className="h-3.5 w-3.5" />Retry</button>}
    </div>
  )
}

export function Notice({ tone = 'blue', children }: { tone?: 'blue' | 'warning' | 'error' | 'success'; children: ReactNode }) {
  const cls = { blue: 'bg-primary-tint text-primary-navy', warning: 'bg-secondary-tint text-secondary-ink', error: 'bg-error-bg text-error-ink', success: 'bg-success-bg text-success-ink' }[tone]
  const Icon = { blue: Info, warning: AlertTriangle, error: XCircle, success: CheckCircle2 }[tone]
  return <div className={`flex gap-2 rounded-xl px-4 py-3 ${cls}`}><Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /><div>{children}</div></div>
}

// ------------------------------------------------------------------ forms

export function Field({ label, hint, error, required, optional = true, children, className = '' }: { label: string; hint?: string; error?: string; required?: boolean; optional?: boolean; children: (id: string) => ReactNode; className?: string }) {
  const id = useId()
  return (
    <div className={className}>
      <label htmlFor={id} className="label">{label}{required ? <span className="text-error"> *</span> : optional ? <span className="text-ink-4"> (optional)</span> : null}</label>
      {children(id)}
      {hint && !error && <p className="mt-1 text-xs text-ink-2">{hint}</p>}
      {error && <p className="mt-1 text-xs font-medium text-error">{error}</p>}
    </div>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { value: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="seg mb-5 max-w-full flex-wrap">
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className="inline-flex items-center gap-2"
        >
          {t.label}
          {t.count !== undefined && <span className={`tabular rounded-md px-1.5 text-[11px] ${value === t.value ? 'bg-primary-tint text-primary' : 'bg-white text-ink-2'}`}>{t.count}</span>}
        </button>
      ))}
    </div>
  )
}

// ------------------------------------------------------------------ overlays

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
}

function useFocusTrap(open: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const el = ref.current
    const first = el?.querySelector<HTMLElement>('input, select, textarea, button:not([data-close])') ?? el
    first?.focus()
    return () => prev?.focus()
  }, [open])
  return ref
}

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEscape(open, onClose)
  const ref = useFocusTrap(open)
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[rgba(28,29,34,0.35)] p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`flex max-h-[92vh] w-full flex-col rounded-t-card bg-white sm:rounded-card ${wide ? 'sm:max-w-3xl' : 'sm:max-w-md'}`}>
        <div className="flex items-center justify-between px-6 pb-2 pt-6">
          <h2 className="font-display text-xl font-medium text-ink-strong">{title}</h2>
          <button data-close className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg bg-secondary-tint text-ink-strong hover:bg-secondary" aria-label="Close" onClick={onClose}><X aria-hidden className="h-4 w-4" /></button>
        </div>
        <div className="overflow-y-auto px-6 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-3 px-6 pb-6 pt-2 [&>button]:min-w-[120px]">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function Drawer({ open, onClose, title, subtitle, children, footer }: { open: boolean; onClose: () => void; title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  useEscape(open, onClose)
  const ref = useFocusTrap(open)
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="flex h-full w-full max-w-xl flex-col bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
          <div className="min-w-0"><h2 className="truncate text-lg font-semibold">{title}</h2>{subtitle && <div className="mt-1">{subtitle}</div>}</div>
          <button data-close className="btn-ghost btn-sm" aria-label="Close" onClick={onClose}><X aria-hidden className="h-4 w-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function DetailList({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k}><dt className="text-xs font-medium text-ink-2">{k}</dt><dd className="mt-0.5 break-words text-ink">{v ?? '—'}</dd></div>
      ))}
    </dl>
  )
}

export function Timeline({ events }: { events: { event: string; actor_name?: string; comment?: string; created_at: string }[] }) {
  if (!events?.length) return <p className="text-ink-2">No activity yet.</p>
  return (
    <ol className="relative ml-2 border-l border-line">
      {events.map((e, i) => (
        <li key={i} className="mb-4 ml-4 last:mb-0">
          <span aria-hidden className={`absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full border-2 border-white ${i === events.length - 1 ? 'bg-primary' : 'bg-ink-3'}`} />
          <p className="font-medium text-ink">{e.event}</p>
          <p className="text-xs text-ink-2">{e.actor_name ?? 'CoreOps'} · {new Date(e.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</p>
          {e.comment && <p className="mt-1 rounded-md bg-muted px-3 py-2 text-[13px] text-ink">{e.comment}</p>}
        </li>
      ))}
    </ol>
  )
}

// ------------------------------------------------------------------ snackbars

type Snack = { id: number; tone: 'success' | 'error' | 'warning' | 'info'; message: string; action?: { label: string; onClick: () => void } }
const SnackCtx = createContext<(s: Omit<Snack, 'id'>) => void>(() => {})
export const useSnack = () => useContext(SnackCtx)

export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Snack[]>([])
  const close = useCallback((id: number) => setItems((x) => x.filter((s) => s.id !== id)), [])
  const show = useCallback((s: Omit<Snack, 'id'>) => {
    const id = Date.now() + Math.random()
    setItems((x) => [...x.filter((y) => y.message !== s.message), { ...s, id }].slice(-3))
    const ms = s.tone === 'error' ? 0 : s.tone === 'warning' ? 8000 : 5000
    if (ms) setTimeout(() => close(id), ms)
  }, [close])
  return (
    <SnackCtx.Provider value={show}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4">
        {items.map((s) => {
          const Icon = { success: CheckCircle2, error: XCircle, warning: AlertTriangle, info: Info }[s.tone]
          const accent = { success: 'border-l-success bg-success-bg', error: 'border-l-error bg-error-bg', warning: 'border-l-warning bg-warning-bg', info: 'border-l-primary bg-primary-tint' }[s.tone]
          return (
            <div key={s.id} role={s.tone === 'error' ? 'alert' : 'status'} aria-live={s.tone === 'error' ? 'assertive' : 'polite'} className={`pointer-events-auto flex w-full max-w-[480px] items-center gap-3 rounded-lg border border-line border-l-4 px-4 py-3 text-ink shadow-lg ${accent}`}>
              <Icon aria-hidden className="h-4 w-4 shrink-0 text-ink" />
              <span className="flex-1">{s.message}</span>
              {s.action && <button className="link text-[13px]" onClick={() => { s.action!.onClick(); close(s.id) }}>{s.action.label}</button>}
              <button aria-label="Dismiss" className="cursor-pointer rounded p-1 text-ink-2 hover:bg-white/60" onClick={() => close(s.id)}><X aria-hidden className="h-3.5 w-3.5" /></button>
            </div>
          )
        })}
      </div>
    </SnackCtx.Provider>
  )
}

// ------------------------------------------------------------------ table

export type Column<T> = { key: string; header: string; render?: (r: T) => ReactNode; value?: (r: T) => any; align?: 'right'; sortable?: boolean; className?: string }

export function DataTable<T extends Record<string, any>>({
  columns, rows, loading, error, onRetry, onRowClick, searchKeys, pageSize = 25, emptyTitle = 'Nothing here yet', emptyText, toolbar, exportName, rowKey = 'id',
}: {
  columns: Column<T>[]; rows?: T[]; loading?: boolean; error?: Error | null; onRetry?: () => void; onRowClick?: (r: T) => void; searchKeys?: string[]
  pageSize?: number; emptyTitle?: string; emptyText?: string; toolbar?: ReactNode; exportName?: string; rowKey?: string
}) {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null)
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(pageSize)
  const val = (r: T, c: Column<T>) => (c.value ? c.value(r) : r[c.key])
  const filtered = useMemo(() => {
    let out = rows ?? []
    if (q && searchKeys?.length) {
      const s = q.toLowerCase()
      out = out.filter((r) => searchKeys.some((k) => String(r[k] ?? '').toLowerCase().includes(s)))
    }
    if (sort) {
      const c = columns.find((x) => x.key === sort.key)
      if (c) out = [...out].sort((a, b) => { const x = val(a, c), y = val(b, c); return (x === y ? 0 : x === null || x === undefined ? 1 : y === null || y === undefined ? -1 : x > y ? 1 : -1) * sort.dir })
    }
    return out
  }, [rows, q, sort, searchKeys, columns])
  useEffect(() => setPage(0), [q, rows?.length])
  const pages = Math.max(1, Math.ceil(filtered.length / size))
  const shown = filtered.slice(page * size, page * size + size)

  const exportCsv = () => {
    const esc = (v: any) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
    const lines = [columns.map((c) => esc(c.header)).join(','), ...filtered.map((r) => columns.map((c) => esc(val(r, c))).join(','))]
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${exportName}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="card overflow-hidden">
      {(searchKeys || toolbar || exportName) && (
        <div className="flex flex-wrap items-center gap-2 px-5 pb-2 pt-5">
          {searchKeys && (
            <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
              <input aria-label="Search" className="input h-9 border-line bg-white pl-9" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          )}
          <div className="flex flex-1 flex-wrap items-center gap-2">{toolbar}</div>
          {exportName && <button className="btn btn-sm border border-ink-4 bg-white text-ink-body hover:bg-muted" onClick={exportCsv} disabled={!filtered.length}><Download aria-hidden className="h-3.5 w-3.5" />Export</button>}
        </div>
      )}
      {error ? (
        <div className="p-4"><ErrorState error={error} onRetry={onRetry} /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-0 px-4 text-left">
            <thead className="sticky top-0">
              <tr>
                {columns.map((c) => {
                  const active = sort?.key === c.key
                  const canSort = c.sortable !== false
                  return (
                    <th key={c.key} scope="col" aria-sort={active ? (sort!.dir === 1 ? 'ascending' : 'descending') : undefined} className={`whitespace-nowrap bg-bg px-4 py-3 text-[13px] font-normal text-ink-2 first:rounded-l-xl last:rounded-r-xl ${c.align === 'right' ? 'text-right' : ''}`}>
                      {canSort ? (
                        <button className="inline-flex cursor-pointer items-center gap-1 hover:text-ink" onClick={() => setSort(active ? (sort!.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 })}>
                          {c.header}{active && (sort!.dir === 1 ? <ArrowUp aria-hidden className="h-3 w-3" /> : <ArrowDown aria-hidden className="h-3 w-3" />)}
                        </button>
                      ) : c.header}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {loading && Array.from({ length: 5 }).map((_, i) => (
                <tr key={i}>{columns.map((c) => <td key={c.key} className="border-b border-line px-4 py-3.5"><Skeleton /></td>)}</tr>
              ))}
              {!loading && shown.map((r, i) => (
                <tr
                  key={r[rowKey] ?? i}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  onKeyDown={onRowClick ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onRowClick(r)) : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  className={`text-ink-body ${onRowClick ? 'cursor-pointer hover:bg-bg focus:bg-primary-tint' : ''}`}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={`border-b border-line px-4 py-3.5 align-middle text-[13px] ${c.align === 'right' ? 'tabular text-right' : ''} ${c.className ?? ''}`}>{c.render ? c.render(r) : r[c.key] ?? '—'}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && !filtered.length && <EmptyState title={q ? 'No results' : emptyTitle} text={q ? 'Try a different search.' : emptyText} />}
        </div>
      )}
      {!loading && !error && filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[13px] text-ink-3">
          <span className="tabular">{page * size + 1}–{Math.min(filtered.length, (page + 1) * size)} of {filtered.length}</span>
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="rows">Rows per page</label>
            <select id="rows" className="input h-8 w-auto rounded-md py-0 pl-2 pr-6" value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(0) }}>
              {[25, 50, 100].map((n) => <option key={n} value={n}>{n} rows</option>)}
            </select>
            <button className="btn-secondary btn-sm px-2" aria-label="Previous page" disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft aria-hidden className="h-4 w-4" /></button>
            <button className="btn-secondary btn-sm px-2" aria-label="Next page" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}><ChevronRight aria-hidden className="h-4 w-4" /></button>
          </div>
        </div>
      )}
    </div>
  )
}

export function useMutate() {
  const snack = useSnack()
  const [busy, setBusy] = useState(false)
  const run = useCallback(async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    setBusy(true)
    try {
      const r = await fn()
      if (success) snack({ tone: 'success', message: success })
      return r
    } catch (e) {
      snack({ tone: 'error', message: (e as Error).message })
      return undefined
    } finally {
      setBusy(false)
    }
  }, [snack])
  return { busy, run }
}
