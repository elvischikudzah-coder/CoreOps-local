import { createContext, ReactNode, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useIsFetching, useIsMutating, useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, ArrowDown, ArrowUp, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Columns3, Download, Eye, EyeOff, GripVertical, Info, Inbox, RefreshCw, RotateCcw, Search, X, XCircle,
} from 'lucide-react'
import { api, ApiError, isQueued } from '@/shared/lib/api'
import { LogoSpin } from '@/shared/components/logo'
import { DateFilter, DateRange, FilterBanner, FilterMenu, SortMenu, dateBounds, dateLabel } from '@/shared/components/filters'
import { Select } from '@/shared/components/pickers'

// ------------------------------------------------------------------ data hook

export function useApi<T = any>(path: string | null, opts: { refetchInterval?: number } = {}) {
  return useQuery<T, ApiError>({
    queryKey: [path],
    queryFn: () => api<T>(path!),
    enabled: !!path,
    refetchInterval: opts.refetchInterval,
  })
}

/** The item open in a page's drawer, kept in the address (?open=…), so a notification or a
 *  shared link opens that very item, and Back closes it. */
export function useOpenParam(): [string | null, (id: string | null) => void] {
  const [params, setParams] = useSearchParams()
  const set = useCallback((id: string | null) => setParams((p) => {
    const n = new URLSearchParams(p)
    if (id) n.set('open', id); else n.delete('open')
    return n
  }), [setParams])
  return [params.get('open'), set]
}

// ------------------------------------------------------------------ layout bits

export function PageHeader({ title, description, actions, children, hero, back }: { title: string; description?: string; actions?: ReactNode; children?: ReactNode; hero?: boolean; back?: { to: string; label: string } }) {
  // hero = dashboard greeting (Phinova "Welcome back, …": large heading + grey subline).
  // back = a "← All receipts" style link above the title, to the page this one belongs to.
  const nav = useNavigate()
  return (
    <div className={`flex flex-col gap-3 md:flex-row md:justify-between ${hero ? 'mb-6 md:items-end' : 'mb-5 md:items-center'}`}>
      <div className="min-w-0">
        {back && (
          <button type="button" onClick={() => nav(back.to)} className="mb-2 inline-flex items-center gap-1 rounded-md text-[13px] font-medium text-ink-2 transition-colors hover:text-primary">
            <ChevronLeft aria-hidden className="h-4 w-4" />{back.label}
          </button>
        )}
        <h1 className={hero ? 'font-display text-[28px] font-semibold leading-tight tracking-tight text-ink-strong sm:text-[32px]' : 'text-[22px] font-semibold tracking-tight text-ink-strong'}>{title}</h1>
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
            {title && <h2 className="font-sans text-[15px] font-medium text-ink-strong">{title}</h2>}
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
/** Inside a StatGrid, cards share row tracks (subgrid) so their parts line up across a row. */
const InStatGrid = createContext(false)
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
    <InStatGrid.Provider value={true}>
    <section className="co-rise mb-5 rounded-card bg-surface p-2.5">
      {(title || actions) && <header className="flex items-center justify-between px-3 pb-3 pt-2"><h2 className="font-sans text-base font-medium text-ink-strong">{title}</h2>{actions}</header>}
      <div className="co-stagger grid grid-cols-2 gap-2.5 lg:grid-cols-4">{children}</div>
    </section>
    </InStatGrid.Provider>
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

/** Stat card in the Finity "Total balance" style: title (+ ring or icon), large figure with
 *  dimmed decimals and a change chip, a divider, two sub-figures side by side, and a segmented
 *  bar. Cards that are a share of the page's list show a ring chart. `to` opens the related page. */
export function StatCard({ label, value, hint, icon: Icon, onClick, active, tone, delta, featured: _featured, period: periodIn, trend: trendIn, compare: compareIn, rows: rowsIn, of, measure, money, to, ring: ringIn }: {
  label: string; value: ReactNode; hint?: ReactNode; icon?: any; onClick?: () => void; active?: boolean; tone?: 'warning' | 'error' | 'success'
  delta?: { value: string; up: boolean; good?: boolean }; featured?: boolean
  /** What one point of `trend` is (for the bar's caption). Cards fed by the page's list are weekly; daily history is daily. */
  period?: 'day' | 'week' | 'month' | 'year'; trend?: number[]; compare?: number[]; rows?: [string, ReactNode][]
  /** Which rows of the StatGrid source this card counts (weekly figures, ring share). */
  of?: (r: any) => boolean
  /** Sum this per row instead of counting rows. */
  measure?: (r: any) => number
  money?: boolean
  /** Page the card opens. */
  to?: string
  /** Show this percentage as a ring chart (0–100). */
  ring?: number | null
}) {
  // Every card uses the same colours (no dark "featured" card).
  const featured = false
  const sub = useContext(InStatGrid)
  const src = useContext(StatSourceCtx)
  const fromList = !trendIn && src && of ? weekly(src.rows, src.dateOf, of, measure ?? (() => 1)) : null
  const daily = useDailyHistory(label, value, !trendIn && !fromList)
  const trend = trendIn ?? fromList?.cur ?? (daily.pts.length > 1 ? daily.pts : undefined)
  const compare = compareIn ?? fromList?.prev
  const sumArr = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const rows: [string, ReactNode][] | undefined = rowsIn ?? (fromList
    ? [['This week', fmtNum(fromList.cur[fromList.cur.length - 1], !!money)], ['Weekly average', fmtNum(sumArr(fromList.cur) / fromList.cur.length, !!money)]]
    : daily.pts.length > 1 ? [['Days tracked', String(daily.pts.length)], ['Lowest · highest', `${fmtNum(Math.min(...daily.pts), !!money)} · ${fmtNum(Math.max(...daily.pts), !!money)}`]]
    : undefined)
  // Ring: explicit, or this card's share of the page's list (counts only).
  // Ring: explicit; a figure that is itself a percentage ("44%"); or this card's share of the page's list (counts only).
  const pctValue = typeof value === 'string' && /^\s*\d+(?:\.\d+)?\s*%\s*$/.test(value) ? parseFloat(value) : null
  const ring = ringIn !== undefined ? ringIn : pctValue != null ? pctValue : src && of && !measure && src.rows.length ? (src.rows.filter(of).length / src.rows.length) * 100 : null
  // Change chip: explicit, else the last 8 weeks against the 8 before.
  const autoDelta = !delta && trend && compare && sumArr(compare) > 0 ? ((sumArr(trend) - sumArr(compare)) / sumArr(compare)) * 100 : null
  // Segmented bar (cards without a ring): this week against the busiest week.
  const seg = ring == null && trend && trend.length > 1 && Math.max(...trend) > 0 ? (trend[trend.length - 1] / Math.max(...trend)) * 100 : null
  const period = periodIn ?? (trendIn ? 'week' : fromList ? 'week' : 'day')
  const segLabel = { day: 'Today vs busiest day', week: 'This week vs busiest week', month: 'This month vs busiest month', year: 'This year vs busiest year' }[period]
  const navTo = useNavigateSafe()
  const go = onClick ?? (to ? () => navTo(to) : undefined)
  const Tag = go ? 'button' : 'div'
  const iconCls = featured ? 'border-white/25 text-white' : tone === 'error' ? 'border-error/30 text-error' : tone === 'success' ? 'border-success/30 text-success' : tone === 'warning' ? 'border-secondary/40 text-secondary-ink' : 'border-line text-ink-body'
  const good = delta ? (delta.good ?? delta.up) : true
  const text = (a: string, b: string) => (featured ? a : b)
  return (
    <Tag
      onClick={go}
      aria-pressed={onClick ? !!active : undefined}
      title={to && !onClick ? 'Open' : undefined}
      className={`co-lift group rounded-[20px] p-4 text-left ${sub ? 'row-span-4 grid grid-rows-subgrid gap-y-0' : 'flex min-h-[160px] flex-col'} ${featured ? 'bg-feature text-white' : 'bg-bg'} ${go ? (featured ? 'cursor-pointer hover:bg-feature/90' : 'cursor-pointer hover:bg-primary-tint') : ''} ${active ? 'ring-2 ring-primary' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className={`text-[14px] font-medium ${text('text-white', 'text-ink-strong')}`}>{label}</span>
        {ring != null ? <RingMini value={ring} featured={featured} />
          : Icon ? <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border bg-transparent ${iconCls}`}><Icon aria-hidden className="h-4 w-4" strokeWidth={1.7} /></span>
          : go ? <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition ${featured ? 'border-white/25' : 'border-line text-ink-2 group-hover:text-ink-strong'}`}><ChevronRight aria-hidden className="h-3.5 w-3.5" /></span> : null}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className={`tabular font-display text-[26px] font-semibold leading-tight tracking-tight [overflow-wrap:anywhere] ${text('text-white', 'text-ink-strong')}`}><BigValue value={value} featured={featured} /></span>
        {delta ? <span className={`rounded-md px-1.5 py-0.5 text-[11px] ${featured ? 'bg-white/15 text-white' : good ? 'bg-success-bg text-success-ink' : 'bg-error-bg text-error-ink'}`}>{delta.value} {delta.up ? '↗' : '↘'}</span>
          : autoDelta != null && Math.abs(autoDelta) >= 0.5 ? <span className={`rounded-md px-1.5 py-0.5 text-[11px] ${featured ? 'bg-white/15 text-white' : autoDelta >= 0 ? 'bg-success-bg text-success-ink' : 'bg-error-bg text-error-ink'}`} title="Last 8 weeks against the 8 before">{pctChange(autoDelta)}{autoDelta >= 0 ? '↗' : '↘'}</span> : null}
      </div>
      {!sub && <span className="flex-1" />}
      <div className="flex min-w-0 flex-col justify-end">
      {rows && rows.length > 0 && (
        <>
          <div className={`my-3 h-px ${featured ? 'bg-white/20' : 'bg-line'}`} />
          <dl className="grid grid-cols-2 gap-2">
            {rows.slice(0, 2).map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className={`truncate text-[11px] ${text('text-white/70', 'text-ink-2')}`}>{k}</dt>
                <dd className={`tabular mt-0.5 truncate text-[15px] font-semibold ${text('text-white', 'text-ink-strong')}`}>{v}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      </div>
      <div className="min-w-0">
      {seg != null && (
        <div className="mt-3">
          <Segmented value={seg} featured={featured} />
          <p className={`mt-1.5 flex justify-between text-[10px] ${text('text-white/70', 'text-ink-3')}`}><span>{segLabel}</span><span>{Math.round(seg)}%</span></p>
        </div>
      )}
      {hint && <p className={`mt-2 text-[11px] ${text('text-white/70', 'text-ink-3')}`}>{hint}</p>}
      {to && !onClick && !rows?.length && seg == null && (
        <p className={`mt-3 flex items-center gap-1 border-t pt-3 text-[11px] ${featured ? 'border-white/20 text-white/80' : 'border-line text-ink-2 group-hover:text-ink-strong'}`}>Open {label.toLowerCase()}<ChevronRight aria-hidden className="h-3 w-3" /></p>
      )}
      </div>
    </Tag>
  )
}

/** "3.2%", "48%", "999%+" — readable change figures. */
function pctChange(v: number) {
  const a = Math.abs(v)
  return a >= 999.5 ? '999%+' : a >= 100 ? `${Math.round(a)}%` : `${a.toFixed(1)}%`
}

/** Navigation that also works outside a router (the console renders cards too). */
function useNavigateSafe() {
  try { return useNavigate() } catch { return (p: string) => { window.location.href = p } }
}

/** "USD 1,051.83" → the decimals dimmed, like the reference's balances. */
function BigValue({ value, featured }: { value: ReactNode; featured?: boolean }) {
  const counted = <CountUp value={value} />
  const text = typeof value === 'string' ? value : null
  const m = text?.match(/^(.*\d)(\.\d{2})(\D*)$/)
  if (!m) return counted
  return <><CountUp value={m[1]} /><span className={featured ? 'text-white/55' : 'text-ink-3'}>{m[2]}</span>{m[3]}</>
}

/** Small ring chart (the reference's "Financial goals" rings). */
function RingMini({ value, featured }: { value: number; featured?: boolean }) {
  const r = 19, c = 2 * Math.PI * r, v = Math.max(0, Math.min(100, value))
  return (
    <span className="relative inline-flex h-12 w-12 shrink-0 items-center justify-center" role="img" aria-label={`${Math.round(v)}% of all`}>
      <svg viewBox="0 0 46 46" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="23" cy="23" r={r} fill="none" stroke={featured ? 'rgba(255,255,255,.25)' : 'rgb(var(--c-line))'} strokeWidth="4" />
        <circle cx="23" cy="23" r={r} fill="none" stroke={featured ? '#fff' : 'rgb(var(--c-primary))'} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(c * v) / 100} ${c}`} className="co-gauge" />
      </svg>
      <span className={`text-[10px] font-semibold tabular-nums ${featured ? 'text-white' : 'text-ink-strong'}`}>{Math.round(v)}%</span>
    </span>
  )
}

/** The reference's segmented bar: one long filled run followed by short segments. */
function Segmented({ value, featured, segments = 6 }: { value: number; featured?: boolean; segments?: number }) {
  const v = Math.max(0, Math.min(100, value))
  return (
    <div className="flex gap-1" role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}>
      {Array.from({ length: segments }).map((_, k) => {
        const from = (k / segments) * 100, to = ((k + 1) / segments) * 100
        const fill = v >= to ? 1 : v <= from ? 0 : (v - from) / (to - from)
        return <span key={k} className={`relative h-1.5 flex-1 overflow-hidden rounded-full ${featured ? 'bg-white/25' : 'bg-line'}`}><span className={`co-grow absolute inset-y-0 left-0 rounded-full ${featured ? 'bg-white' : 'bg-primary'}`} style={{ width: `${fill * 100}%` }} /></span>
      })}
    </div>
  )
}

// Lazy bridge to the chart module (keeps ui.tsx free of a circular import).
let SparkComp: any = null
function SparklineSlot(props: { trend: number[]; compare?: number[]; dark?: boolean }) {
  const [C, setC] = useState<any>(() => SparkComp)
  useEffect(() => { if (!C) import('@/shared/components/charts').then((m) => { SparkComp = m.Sparkline; setC(() => m.Sparkline) }) }, [C])
  return <div className="-mx-1 mt-2 h-16">{C ? <C data={props.trend} compare={props.compare} dark={props.dark} className="h-16 w-full" /> : null}</div>
}

// ------------------------------------------------------------------ badges

type Tone = 'neutral' | 'blue' | 'success' | 'warning' | 'error'
const toneCls: Record<Tone, string> = {
  // Figma status pills: 12% tints of Action Green / Red / Primary, peach for "waiting".
  neutral: 'bg-muted text-ink-2',
  blue: 'bg-primary/10 text-primary',
  success: 'bg-success-bg text-success-ink',
  warning: 'bg-warning-bg text-warning-ink',
  error: 'bg-error-bg text-error-ink',
}

export function Badge({ tone = 'neutral', children, icon: Icon }: { tone?: Tone; children: ReactNode; icon?: any }) {
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2.5 py-0.5 text-xs ${toneCls[tone]}`}>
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
  // My Vehicle / Fleet
  'Under review': 'blue', Resolved: 'success', Closed: 'neutral', Accepted: 'success',
  'Up to date': 'success', 'Due soon': 'warning', Due: 'warning', Overdue: 'error', Unknown: 'neutral',
  Valid: 'success', 'Expires soon': 'warning', Expired: 'error', 'In garage': 'warning', 'Off road': 'error',
  Low: 'neutral', Medium: 'blue', High: 'warning', Critical: 'error',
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
  return <LogoSpin label={label} className="h-4 w-4 text-primary" />
}

/**
 * Anything taking a moment: a thin navy bar runs along the top while data loads, and a small
 * "Saving…" pill with the spinning logo shows while a change is being sent. Both appear only
 * after a short delay, so quick requests don't flicker.
 */
export function ActivityIndicator() {
  const fetching = useIsFetching() > 0
  const saving = useIsMutating() > 0
  const [show, setShow] = useState({ bar: false, pill: false })
  useEffect(() => {
    const t = setTimeout(() => setShow({ bar: fetching || saving, pill: saving }), fetching || saving ? 350 : 0)
    return () => clearTimeout(t)
  }, [fetching, saving])
  return (
    <>
      {show.bar && <div role="progressbar" aria-label="Loading" className="co-activity-bar pointer-events-none fixed inset-x-0 top-0 z-[90] h-[3px] overflow-hidden"><span /></div>}
      {show.pill && (
        <div role="status" className="co-rise pointer-events-none fixed left-1/2 top-3 z-[90] flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-surface/90 px-3.5 py-1.5 text-[12.5px] font-medium text-ink-strong shadow-pop backdrop-blur [animation-duration:.2s]">
          <LogoSpin label="Saving" className="h-4 w-4 text-primary" />Saving…
        </div>
      )}
    </>
  )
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

type AlertTone = 'blue' | 'warning' | 'error' | 'success'
const TONE_ICON = { blue: Info, warning: AlertTriangle, error: XCircle, success: CheckCircle2 }
const TONE_VAR = { blue: 'var(--c-primary)', warning: 'var(--c-warning)', error: 'var(--c-error)', success: 'var(--c-success)' }

/** Vantora couldn't be reached (offline, or the server is stopped) — not a refusal from the server. */
export const isOffline = (e: unknown) => (e as any)?.status === 0 || (e as any)?.code === 'network'

/**
 * Alert card used by notices and load errors: frosted glass tinted with the tone, a coloured
 * stripe on the left, the icon on a gradient tile, an optional bold title and an action.
 */
function AlertCard({ tone, title, children, action, live }: { tone: AlertTone; title?: ReactNode; children?: ReactNode; action?: ReactNode; live?: boolean }) {
  const Icon = TONE_ICON[tone]
  return (
    <div role={tone === 'error' ? 'alert' : live ? 'status' : undefined} style={{ ['--n' as any]: TONE_VAR[tone] }}
      className="co-alert relative flex items-start gap-3 overflow-hidden rounded-2xl border py-3 pl-4 pr-3">
      <span aria-hidden className="co-alert-bar absolute inset-y-0 left-0 w-[3px]" />
      <span className="co-alert-icon flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]"><Icon aria-hidden className="h-[17px] w-[17px]" strokeWidth={2.2} /></span>
      <div className="min-w-0 flex-1 pt-[1px]">
        {title && <p className="text-[13.5px] font-semibold leading-snug text-ink-strong">{title}</p>}
        {children && <div className={`text-[13px] leading-relaxed ${title ? 'mt-0.5 text-ink-2' : 'pt-[5px] text-ink-body'}`}>{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  )
}

export function ErrorState({ error, onRetry }: { error?: Error | null; onRetry?: () => void }) {
  const offline = isOffline(error)
  return (
    <AlertCard tone="error" live
      title={offline ? 'Can’t reach Vantora' : 'Couldn’t load this'}
      action={onRetry && <button className="btn-secondary btn-sm" onClick={onRetry}><RefreshCw aria-hidden className="h-3.5 w-3.5" />Try again</button>}>
      {offline ? 'Check your connection, or that the Vantora server is running.' : error?.message ?? 'Something went wrong while loading this section.'}
    </AlertCard>
  )
}

export function Notice({ tone = 'blue', title, action, children }: { tone?: AlertTone; title?: ReactNode; action?: ReactNode; children?: ReactNode }) {
  // "Cannot reach Vantora…" (from api.ts) gets a clear title and a calmer line.
  if (tone === 'error' && typeof children === 'string' && children.startsWith('Cannot reach Vantora') && !title) {
    return <AlertCard tone="error" live title="Can’t reach Vantora" action={action ?? <button className="btn-secondary btn-sm" onClick={() => location.reload()}><RefreshCw aria-hidden className="h-3.5 w-3.5" />Try again</button>}>Check your connection, or that the Vantora server is running.</AlertCard>
  }
  return <AlertCard tone={tone} title={title} action={action} live>{children}</AlertCard>
}

// ------------------------------------------------------------------ forms

export function Field({ label, hint, error, required, optional = true, children, className = '' }: { label: string; hint?: string; error?: string; required?: boolean; optional?: boolean; children: (id: string) => ReactNode; className?: string }) {
  const id = useId()
  return (
    <div className={className}>
      <label htmlFor={id} className="label">{label}{required ? <span className="text-error"> *</span> : optional ? <span className="text-ink-3"> (optional)</span> : null}</label>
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

export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean | 'xl' }) {
  useEscape(open, onClose)
  const ref = useFocusTrap(open)
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center co-scrim p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={`flex max-h-[92vh] w-full flex-col rounded-t-card bg-white sm:rounded-card ${wide === 'xl' ? 'sm:max-w-6xl' : wide ? 'sm:max-w-3xl' : 'sm:max-w-md'}`}>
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

/** Side panel. `aside` (e.g. a receipt) shows in its own panel on the left of the drawer on large screens. */
export function Drawer({ open, onClose, title, subtitle, children, footer, aside }: { open: boolean; onClose: () => void; title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; aside?: ReactNode }) {
  useEscape(open, onClose)
  const ref = useFocusTrap(open)
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end co-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="flex h-full shadow-xl">
      {aside && <div className="co-panel hidden h-full w-[min(560px,42vw)] flex-col border-r border-line lg:flex">{aside}</div>}
      <div className="flex h-full w-screen max-w-xl flex-col bg-white">
        <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
          <div className="min-w-0"><h2 className="truncate text-lg font-semibold">{title}</h2>{subtitle && <div className="mt-1">{subtitle}</div>}</div>
          <button data-close className="btn-ghost btn-sm" aria-label="Close" onClick={onClose}><X aria-hidden className="h-4 w-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">{footer}</div>}
      </div>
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
          <p className="text-xs text-ink-2">{e.actor_name ?? 'Vantora'} · {new Date(e.created_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</p>
          {e.comment && <p className="mt-1 rounded-md bg-muted px-3 py-2 text-[13px] text-ink">{e.comment}</p>}
        </li>
      ))}
    </ol>
  )
}

// ------------------------------------------------------------------ snackbars

type Snack = { id: number; tone: 'success' | 'error' | 'warning' | 'info'; title?: string; message: string; action?: { label: string; onClick: () => void } }
const SnackCtx = createContext<(s: Omit<Snack, 'id'>) => void>(() => {})
export const useSnack = () => useContext(SnackCtx)

export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Snack[]>([])
  const close = useCallback((id: number) => setItems((x) => x.filter((s) => s.id !== id)), [])
  const show = useCallback((s: Omit<Snack, 'id'>) => {
    const id = Date.now() + Math.random()
    setItems((x) => [...x.filter((y) => y.message !== s.message), { ...s, id }].slice(-3))
  }, [])
  return (
    <SnackCtx.Provider value={show}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[80] flex flex-col items-center gap-2 px-4 md:bottom-6">
        {items.map((s) => {
          const Icon = { success: CheckCircle2, error: XCircle, warning: AlertTriangle, info: Info }[s.tone]
          const tone = { success: 'var(--c-success)', error: 'var(--c-error)', warning: 'var(--c-warning)', info: 'var(--c-primary)' }[s.tone]
          const offline = s.tone === 'error' && s.message.startsWith('Cannot reach Vantora')
          const title = s.title ?? (offline ? 'Can’t reach Vantora' : undefined)
          const message = offline ? 'Check your connection, or that the Vantora server is running.' : s.message
          // Errors stay until dismissed; others close when the timer bar runs out (paused on hover / focus).
          const ms = s.tone === 'error' ? 0 : s.tone === 'warning' ? 8000 : 5000
          return (
            <div key={s.id} role={s.tone === 'error' ? 'alert' : 'status'} aria-live={s.tone === 'error' ? 'assertive' : 'polite'} style={{ ['--n' as any]: tone }}
              className="co-snack co-alert co-rise pointer-events-auto relative flex w-full max-w-[460px] items-center gap-3 overflow-hidden rounded-2xl border py-3 pl-4 pr-2 [animation-duration:.22s]">
              <span aria-hidden className="co-alert-bar absolute inset-y-0 left-0 w-[3px]" />
              <span className="co-alert-icon flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px]"><Icon aria-hidden className="h-[18px] w-[18px]" strokeWidth={2.2} /></span>
              <span className="min-w-0 flex-1">
                {title && <span className="block text-[13.5px] font-semibold leading-snug text-ink-strong">{title}</span>}
                <span className={`block text-[13px] leading-snug ${title ? 'mt-0.5 text-ink-2' : 'text-ink-strong'}`}>{message}</span>
              </span>
              {s.action && <button className="btn-secondary btn-sm shrink-0" onClick={() => { s.action!.onClick(); close(s.id) }}>{s.action.label}</button>}
              <button aria-label="Dismiss" title="Dismiss" className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-3 transition hover:bg-muted hover:text-ink-strong" onClick={() => close(s.id)}><X aria-hidden className="h-4 w-4" /></button>
              {ms > 0 && <span aria-hidden className="co-snack-timer absolute bottom-0 left-0 h-[2px] w-full origin-left" style={{ background: `rgb(${tone})`, animationDuration: `${ms}ms` }} onAnimationEnd={() => close(s.id)} />}
            </div>
          )
        })}
      </div>
    </SnackCtx.Provider>
  )
}

// ------------------------------------------------------------------ table

export type Column<T> = { key: string; header: string; /** Starts hidden; shown from the Columns menu. */ hidden?: boolean; render?: (r: T) => ReactNode; value?: (r: T) => any; align?: 'right'; sortable?: boolean; className?: string
  /** false: never offer a value filter for this column; true: always (if it has a few values). */
  filter?: boolean }

/** A table's column layout, remembered on this browser per page and table: order, hidden, widths. */
type ColLayout = { order: string[]; hidden: string[]; widths: Record<string, number> }
function useColumnLayout<T>(columns: Column<T>[]) {
  const keys = columns.map((c) => c.key)
  const storeKey = `co.cols:${typeof location === 'undefined' ? '' : location.pathname}:${keys.join(',')}`
  const initial = (): ColLayout => ({ order: [], hidden: columns.filter((c) => c.hidden).map((c) => c.key), widths: {} })
  const read = (): ColLayout => { try { return { ...initial(), ...JSON.parse(localStorage.getItem(storeKey) ?? '{}') } } catch { return initial() } }
  const [layout, setLayout] = useState<ColLayout>(read)
  useEffect(() => setLayout(read()), [storeKey])
  const save = (l: ColLayout) => { setLayout(l); try { localStorage.setItem(storeKey, JSON.stringify(l)) } catch { /* private mode */ } }
  // Known keys in the saved order first, then any new columns in their natural place.
  const ordered = [...layout.order.filter((k) => keys.includes(k)), ...keys.filter((k) => !layout.order.includes(k))]
    .map((k) => columns.find((c) => c.key === k)!)
  const visible = ordered.filter((c) => !layout.hidden.includes(c.key))
  return {
    ordered, visible: visible.length ? visible : ordered.slice(0, 1), layout,
    toggle: (k: string) => save({ ...layout, hidden: layout.hidden.includes(k) ? layout.hidden.filter((x) => x !== k) : [...layout.hidden, k] }),
    move: (from: string, to: string) => {
      const o = ordered.map((c) => c.key); const i = o.indexOf(from); const j = o.indexOf(to)
      if (i < 0 || j < 0 || i === j) return
      o.splice(j, 0, o.splice(i, 1)[0]); save({ ...layout, order: o })
    },
    resize: (k: string, w: number) => { const widths = { ...layout.widths }; if (w <= 0) delete widths[k]; else widths[k] = Math.max(70, Math.round(w)); save({ ...layout, widths }) },
    reset: () => save(initial()),
    custom: JSON.stringify(layout) !== JSON.stringify(initial()),
  }
}

/** "Columns" menu: show or hide each column and move it up or down. */
function ColumnsMenu<T>({ cols }: { cols: ReturnType<typeof useColumnLayout<T>> }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  const keys = cols.ordered.map((c) => c.key)
  return (
    <div ref={ref} className="relative">
      <button type="button" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)} className="btn btn-sm border border-line bg-surface text-ink-body hover:bg-muted">
        <Columns3 aria-hidden className="h-3.5 w-3.5" />Columns{cols.custom && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
      </button>
      {open && (
        <div data-co-popover role="menu" className="absolute right-0 z-30 mt-2 w-64 rounded-2xl border border-line bg-surface p-2 shadow-pop">
          <p className="px-2 pb-1 pt-1 text-[11px] text-ink-3">Show, hide and order columns. You can also drag a header to move it, or its edge to resize it.</p>
          {cols.ordered.map((c, i) => {
            const shown = !cols.layout.hidden.includes(c.key)
            return (
              <div key={c.key} className="flex items-center gap-1 rounded-xl px-1 py-0.5 hover:bg-muted">
                <button type="button" role="menuitemcheckbox" aria-checked={shown} onClick={() => cols.toggle(c.key)} className="flex flex-1 cursor-pointer items-center gap-2 px-1 py-1.5 text-left text-[13px] text-ink-strong">
                  {shown ? <Eye aria-hidden className="h-4 w-4 text-primary" /> : <EyeOff aria-hidden className="h-4 w-4 text-ink-3" />}
                  <span className={shown ? '' : 'text-ink-3 line-through'}>{c.header || c.key}</span>
                </button>
                <button type="button" aria-label={`Move ${c.header} up`} disabled={i === 0} onClick={() => cols.move(c.key, keys[i - 1])} className="rounded-lg p-1 text-ink-3 hover:text-ink-strong disabled:opacity-30"><ArrowUp aria-hidden className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label={`Move ${c.header} down`} disabled={i === keys.length - 1} onClick={() => cols.move(c.key, keys[i + 1])} className="rounded-lg p-1 text-ink-3 hover:text-ink-strong disabled:opacity-30"><ArrowDown aria-hidden className="h-3.5 w-3.5" /></button>
              </div>
            )
          })}
          {cols.custom && <button type="button" onClick={cols.reset} className="mt-1 flex w-full cursor-pointer items-center gap-2 rounded-xl px-2 py-2 text-[13px] text-ink-2 hover:bg-muted hover:text-ink-strong"><RotateCcw aria-hidden className="h-3.5 w-3.5" />Reset columns</button>}
        </div>
      )}
    </div>
  )
}

export function DataTable<T extends Record<string, any>>({
  columns, rows, loading, error, onRetry, onRowClick, searchKeys, pageSize = 25, emptyTitle = 'Nothing here yet', emptyText, toolbar, exportName, rowKey = 'id', groupBy,
}: {
  columns: Column<T>[]; rows?: T[]; loading?: boolean; error?: Error | null; onRetry?: () => void; onRowClick?: (r: T) => void; searchKeys?: string[]
  pageSize?: number; emptyTitle?: string; emptyText?: string; toolbar?: ReactNode; exportName?: string; rowKey?: string
  /** Rows under a heading per group (department, province…), groups A–Z, rows in their order within. */
  groupBy?: (r: T) => string | null | undefined
}) {
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null)
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(pageSize)
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [range, setRange] = useState<DateRange>(null)
  const cols = useColumnLayout(columns)
  const [dragCol, setDragCol] = useState<string | null>(null)
  const val = (r: T, c: Column<T>) => (c.value ? c.value(r) : r[c.key])
  const all = rows ?? []
  // Filters offered automatically: columns with a handful of text values (status, category,
  // department…) get a checkbox menu; the first date column gets a date filter.
  const ISO = /^\d{4}-\d{2}-\d{2}/
  const dateCol = useMemo(() => columns.find((c) => /(date|_at)$/i.test(c.key) && all.some((r) => ISO.test(String(r[c.key] ?? '')))), [columns, all])
  const facets = useMemo(() => {
    if (all.length < 4) return []
    return columns.filter((c) => c.filter !== false && c !== dateCol).map((c) => {
      const counts = new Map<string, number>()
      for (const r of all) {
        const v = c.value ? c.value(r) : r[c.key]
        if (v === null || v === undefined || v === '') continue
        if (typeof v !== 'string' || ISO.test(v) || v.length > 40) return null
        counts.set(v, (counts.get(v) ?? 0) + 1)
      }
      const filled = [...counts.values()].reduce((x, y) => x + y, 0)
      // A column that's different on every row (names, codes, references) isn't worth filtering by.
      if (counts.size < 2 || (c.filter !== true && (counts.size > 12 || counts.size === filled))) return null
      return { key: c.key, label: c.header, options: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count })) }
    }).filter(Boolean) as { key: string; label: string; options: { value: string; count: number }[] }[]
  }, [columns, all, dateCol])
  // "Order" menu: newest / oldest, name A–Z / Z–A, amount high / low.
  const nameCol = columns.find((c) => c.sortable !== false && c.align !== 'right' && c !== dateCol && all.some((r) => typeof val(r, c) === 'string'))
  const numCol = columns.find((c) => c.sortable !== false && c.align === 'right' && all.some((r) => typeof val(r, c) === 'number'))
  const orderOptions = [
    ...(dateCol ? [{ value: `${dateCol.key}:-1`, label: 'Newest first' }, { value: `${dateCol.key}:1`, label: 'Oldest first' }] : []),
    ...(nameCol ? [{ value: `${nameCol.key}:1`, label: `${nameCol.header} A–Z` }, { value: `${nameCol.key}:-1`, label: `${nameCol.header} Z–A` }] : []),
    ...(numCol ? [{ value: `${numCol.key}:-1`, label: `${numCol.header}: high to low` }, { value: `${numCol.key}:1`, label: `${numCol.header}: low to high` }] : []),
  ]
  const filtered = useMemo(() => {
    let out = all
    if (q.trim()) {
      // Search the given fields, or (by default) every column as shown.
      const s = q.trim().toLowerCase()
      out = out.filter((r) => searchKeys?.length
        ? searchKeys.some((k) => String(r[k] ?? '').toLowerCase().includes(s))
        : columns.some((c) => String(val(r, c) ?? '').toLowerCase().includes(s)))
    }
    for (const [k, vals] of Object.entries(picked)) {
      if (!vals.length) continue
      const c = columns.find((x) => x.key === k)
      if (c) out = out.filter((r) => vals.includes(String(val(r, c) ?? '')))
    }
    const b = dateBounds(range)
    if (b && dateCol) out = out.filter((r) => { const d = String(r[dateCol.key] ?? '').slice(0, 10); return d >= b[0] && d <= b[1] })
    if (sort) {
      const c = columns.find((x) => x.key === sort.key)
      if (c) out = [...out].sort((a, b) => { const x = val(a, c), y = val(b, c); return (x === y ? 0 : x === null || x === undefined ? 1 : y === null || y === undefined ? -1 : x > y ? 1 : -1) * sort.dir })
    }
    if (groupBy) {
      // Groups A–Z, rows without one last; the order inside a group stays as it was.
      const g = (r: T) => groupBy(r) || ''
      out = out.map((r, i) => [r, i] as const).sort((a, b) => { const x = g(a[0]), y = g(b[0]); return x === y ? a[1] - b[1] : !x ? 1 : !y ? -1 : x.localeCompare(y) }).map(([r]) => r)
    }
    return out
  }, [rows, q, sort, searchKeys, columns, picked, range, dateCol, groupBy])
  const groupCount = useMemo(() => {
    const m = new Map<string, number>()
    if (groupBy) for (const r of filtered) { const k = groupBy(r) || ''; m.set(k, (m.get(k) ?? 0) + 1) }
    return m
  }, [filtered, groupBy])
  useEffect(() => setPage(0), [q, rows?.length, picked, range])
  const chips = [
    ...(q ? [{ key: 'q', label: `Search: “${q}”`, onRemove: () => setQ('') }] : []),
    ...Object.entries(picked).flatMap(([k, vals]) => vals.map((v) => ({ key: `${k}:${v}`, label: `${columns.find((c) => c.key === k)?.header ?? k}: ${v}`, onRemove: () => setPicked((p) => ({ ...p, [k]: p[k].filter((x) => x !== v) })) }))),
    ...(range ? [{ key: 'date', label: `${dateCol?.header ?? 'Date'}: ${dateLabel(range)}`, onRemove: () => setRange(null) }] : []),
  ]
  const clearAll = () => { setQ(''); setPicked({}); setRange(null) }
  const pages = Math.max(1, Math.ceil(filtered.length / size))
  const shown = filtered.slice(page * size, page * size + size)

  const exportCsv = () => {
    const esc = (v: any) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
    const lines = [cols.visible.map((c) => esc(c.header)).join(','), ...filtered.map((r) => cols.visible.map((c) => esc(val(r, c))).join(','))]
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${exportName}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <div className="card">
      {/* Search on the left; filters, order and export on the right. */}
      <div className="flex flex-wrap items-center gap-2 px-5 pb-2 pt-5">
        <div className="relative w-full sm:w-72">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input aria-label="Search this list" type="search" className="input h-9 rounded-xl border-line bg-surface pl-9" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
          {toolbar}
          {facets.map((f) => <FilterMenu key={f.key} label={f.label} options={f.options} selected={picked[f.key] ?? []} onChange={(v) => setPicked((p) => ({ ...p, [f.key]: v }))} />)}
          {dateCol && all.length >= 4 && <DateFilter label={dateCol.header} value={range} onChange={setRange} />}
          {orderOptions.length > 0 && all.length >= 4 && <SortMenu options={orderOptions} value={sort ? `${sort.key}:${sort.dir}` : ''} onChange={(v) => { if (!v) setSort(null); else { const [k, d] = v.split(':'); setSort({ key: k, dir: Number(d) as 1 | -1 }) } }} />}
          <ColumnsMenu cols={cols} />
          {exportName && <button className="btn btn-sm border border-line bg-surface text-ink-body hover:bg-muted" onClick={exportCsv} disabled={!filtered.length}><Download aria-hidden className="h-3.5 w-3.5" />Export</button>}
        </div>
      </div>
      {!error && <FilterBanner chips={chips} shown={filtered.length} total={all.length} onClear={clearAll} />}
      {error ? (
        <div className="p-4"><ErrorState error={error} onRetry={onRetry} /></div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-separate border-spacing-0 px-4 text-left">
            <thead className="sticky top-0">
              <tr>
                {cols.visible.map((c) => {
                  const active = sort?.key === c.key
                  const canSort = c.sortable !== false
                  const w = cols.layout.widths[c.key]
                  return (
                    <th key={c.key} scope="col" aria-sort={active ? (sort!.dir === 1 ? 'ascending' : 'descending') : undefined}
                      draggable onDragStart={(e) => { setDragCol(c.key); e.dataTransfer.effectAllowed = 'move' }} onDragEnd={() => setDragCol(null)}
                      onDragOver={(e) => { if (dragCol && dragCol !== c.key) e.preventDefault() }} onDrop={() => { if (dragCol) cols.move(dragCol, c.key); setDragCol(null) }}
                      style={w ? { width: w, minWidth: w, maxWidth: w } : undefined}
                      className={`group/th relative whitespace-nowrap bg-bg px-4 py-3 text-[13px] font-normal text-ink-2 first:rounded-l-xl last:rounded-r-xl ${c.align === 'right' ? 'text-right' : ''} ${dragCol === c.key ? 'opacity-50' : ''}`}>
                      <GripVertical aria-hidden className="absolute left-0.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 cursor-grab text-ink-4 opacity-0 transition group-hover/th:opacity-100" />
                      {canSort ? (
                        <button className="inline-flex cursor-pointer items-center gap-1 hover:text-ink" onClick={() => setSort(active ? (sort!.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 })}>
                          {c.header}{active && (sort!.dir === 1 ? <ArrowUp aria-hidden className="h-3 w-3" /> : <ArrowDown aria-hidden className="h-3 w-3" />)}
                        </button>
                      ) : c.header}
                      {/* Drag the edge to resize; double-click it to fit the content again. */}
                      <span aria-hidden onDoubleClick={() => cols.resize(c.key, 0)} onMouseDown={(e) => {
                        e.preventDefault(); e.stopPropagation()
                        const th = (e.currentTarget.parentElement as HTMLElement), start = e.clientX, width = th.getBoundingClientRect().width
                        const move = (ev: MouseEvent) => { th.style.width = th.style.minWidth = th.style.maxWidth = `${Math.max(70, width + ev.clientX - start)}px` }
                        const up = (ev: MouseEvent) => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); cols.resize(c.key, width + ev.clientX - start) }
                        document.addEventListener('mousemove', move); document.addEventListener('mouseup', up)
                      }} className="absolute right-0 top-2 bottom-2 w-1.5 cursor-col-resize rounded-full transition hover:bg-primary/40" />
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {loading && Array.from({ length: 5 }).map((_, i) => (
                <tr key={i}>{cols.visible.map((c) => <td key={c.key} className="border-b border-line px-4 py-3.5"><Skeleton /></td>)}</tr>
              ))}
              {!loading && shown.map((r, i) => {
                const grp = groupBy ? groupBy(r) || '' : null
                const heading = grp !== null && (i === 0 || (groupBy!(shown[i - 1]) || '') !== grp)
                return [heading && (
                  <tr key={`group-${grp}-${i}`}><td colSpan={cols.visible.length} className="border-b border-line bg-bg/60 px-4 pb-2 pt-4 text-[12px] font-semibold uppercase tracking-wide text-ink-2">
                    {grp || 'Not set'} <span className="font-normal normal-case tracking-normal text-ink-3">· {groupCount.get(grp!) ?? 0}</span>
                  </td></tr>
                ), (
                <tr
                  key={r[rowKey] ?? i}
                  onClick={onRowClick ? () => onRowClick(r) : undefined}
                  onKeyDown={onRowClick ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onRowClick(r)) : undefined}
                  tabIndex={onRowClick ? 0 : undefined}
                  className={`text-ink-body ${onRowClick ? 'cursor-pointer hover:bg-bg focus:bg-primary-tint' : ''}`}
                >
                  {cols.visible.map((c) => (
                    <td key={c.key} className={`border-b border-line px-4 py-3.5 align-middle text-[13px] ${cols.layout.widths[c.key] ? 'truncate' : ''} ${c.align === 'right' ? 'tabular text-right' : ''} ${c.className ?? ''}`}>{c.render ? c.render(r) : r[c.key] ?? '—'}</td>
                  ))}
                </tr>
              )]})}
            </tbody>
          </table>
          {!loading && !filtered.length && <EmptyState title={chips.length ? 'No results' : emptyTitle} text={chips.length ? 'Try a different search or clear some filters.' : emptyText} action={chips.length ? <button className="btn-secondary btn-sm" onClick={clearAll}>Clear all filters</button> : undefined} />}
        </div>
      )}
      {!loading && !error && filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[13px] text-ink-3">
          <span className="tabular">{page * size + 1}–{Math.min(filtered.length, (page + 1) * size)} of {filtered.length}</span>
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor="rows">Rows per page</label>
            <Select id="rows" className="input h-8 w-auto rounded-md py-0 pl-2 pr-6" value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(0) }}>
              {[25, 50, 100].map((n) => <option key={n} value={n}>{n} rows</option>)}
            </Select>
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
      if (success && !isQueued(r)) snack({ tone: 'success', message: success }) // kept offline: the outbox says so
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

// ------------------------------------------------------------------ pill select

/** Dropdown in the app's style (pill button + rounded menu), instead of the browser's native list.
 *  Keyboard: Enter / Space / ↓ opens; ↑ ↓ move; Enter picks; Esc closes. */
export function PillSelect<T extends string>({ value, options, onChange, label, size = 'md', className = '', align = 'right' }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; size?: 'sm' | 'md'; className?: string; align?: 'left' | 'right'
}) {
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const listId = useId()
  const current = options.find((o) => o.value === value)
  const all = options
  const shown = all.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase()))
  useEffect(() => {
    if (!open) return
    setQ('')
    setHi(Math.max(0, all.findIndex((o) => o.value === value)))
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', off)
    return () => document.removeEventListener('mousedown', off)
  }, [open])
  const pick = (v: T) => { onChange(v); setOpen(false) }
  const onKey = (e: React.KeyboardEvent) => {
    if (!open && ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); setOpen(true); return }
    if (!open) return
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, shown.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
    else if (e.key === 'Enter' || (e.key === ' ' && (e.target as HTMLElement).tagName !== 'INPUT')) { e.preventDefault(); if (shown[hi]) pick(shown[hi].value) }
    else if (e.key === 'Tab') setOpen(false)
  }
  const h = size === 'sm' ? 'h-7 pl-3 pr-2 text-xs' : 'h-8 pl-3.5 pr-2.5 text-[12px]'
  return (
    <div ref={box} className={`relative inline-block ${className}`}>
      <button type="button" role="combobox" aria-haspopup="listbox" aria-expanded={open} aria-controls={listId} aria-label={label}
        aria-activedescendant={open ? `${listId}-${hi}` : undefined} onClick={() => setOpen(!open)} onKeyDown={onKey}
        className={`flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-surface text-ink-strong transition hover:border-primary-light ${open ? 'border-primary-light' : ''} ${h}`}>
        <span className="truncate">{current?.label ?? value}</span>
        <ChevronDown aria-hidden className={`h-3.5 w-3.5 shrink-0 text-ink-2 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className={`co-rise absolute top-full z-50 mt-2 min-w-full rounded-2xl border border-line bg-surface p-1.5 shadow-pop [animation-duration:.18s] ${align === 'right' ? 'right-0' : 'left-0'}`}>
        <label className="relative mb-1 block min-w-[180px]">
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setHi(0) }} onKeyDown={onKey} placeholder="Search" aria-label="Search"
            className="h-9 w-full rounded-xl border border-line bg-muted/50 pl-8 pr-2 text-[13px] text-ink-strong outline-none placeholder:text-ink-3 focus:border-ink-3" />
        </label>
        <ul id={listId} role="listbox" aria-label={label} className="max-h-64 overflow-y-auto">
          {shown.length === 0 && <li className="px-3 py-2 text-[13px] text-ink-3">No matches</li>}
          {shown.map((o, i) => {
            const sel = o.value === value
            return (
              <li key={o.value} id={`${listId}-${i}`} role="option" aria-selected={sel} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(o.value) }}
                className={`flex cursor-pointer items-center justify-between gap-4 whitespace-nowrap rounded-xl px-3 py-2 text-[13px] ${i === hi ? 'bg-primary-tint text-ink-strong' : 'text-ink-body'}`}>
                {o.label}{sel && <Check aria-hidden className="h-3.5 w-3.5 text-primary" />}
              </li>
            )
          })}
        </ul>
        </div>
      )}
    </div>
  )
}
