import { ReactNode, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChevronRight, PieChart as PieIcon, Table2 } from 'lucide-react'
import { Card, EmptyState, Skeleton } from '@/shared/components/ui'
import { monthLabel } from '@/shared/lib/format'

// Chart format (Finity reference): trends are smooth areas — violet with a gradient fill, a second
// series in cyan — under a headline figure with legend dots; categories are rounded, spaced donuts
// with the total in the middle. No bar charts.
// Black and white UI: a chart with one series is drawn in ink; colours are used only when a chart
// compares several series or categories.
export const MONO = 'rgb(var(--c-ink-strong))'
export const SERIES = ['rgb(var(--c-chart-1))', 'rgb(var(--c-chart-2))', 'rgb(var(--c-chart-3))', 'rgb(var(--c-chart-4))']
const AREA = ['rgb(var(--c-chart-1))', 'rgb(var(--c-chart-2))', 'rgb(var(--c-chart-3))', 'rgb(var(--c-chart-4))']
const DONUT = ['rgb(var(--c-chart-1))', 'rgb(var(--c-chart-2))', 'rgb(var(--c-chart-3))', 'rgb(var(--c-chart-4))', 'rgb(var(--c-chart-5))', 'rgb(var(--c-ink-4))']
const AXIS = { fontSize: 11, fill: 'rgb(var(--c-ink-2))' }

type Datum = Record<string, any>
type Series = { key: string; label: string }

function fmtX(v: any) {
  return typeof v === 'string' && /^\d{4}-\d{2}$/.test(v) ? monthLabel(v) : v
}

/** Axis labels: 12500 → 12.5k; keeps a currency prefix out of the way. */
function axisFmt(_format?: (v: number) => string) {
  return (v: number) => {
    if (Math.abs(v) >= 1000) return `${+(v / 1000).toFixed(1)}k`
    return Number.isInteger(v) || Math.abs(v) >= 10 ? String(Math.round(v)) : String(+v.toFixed(1))
  }
}

function ChartTooltip({ active, payload, label, format }: any) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-xl bg-primary px-3 py-2 text-xs text-white shadow-pop">
      <p className="mb-1 text-white/60">{fmtX(label)}</p>
      {payload.map((p: any) => (
        <p key={p.dataKey} className="flex items-center gap-3">
          {payload.length > 1 && <span className="text-white/70">{p.name}</span>}
          <span className="tabular ml-auto font-semibold">{format ? format(p.value) : p.value}</span>
        </p>
      ))}
    </div>
  )
}

export function ChartCard({
  title, description, data, kind = 'bar', series, xKey = 'name', format, loading, height = 220, empty = 'No data for this period yet.', action, panelLabel, to,
}: {
  title: string; description?: string; data?: Datum[]; kind?: 'bar' | 'hbar' | 'line'; series?: Series[]; xKey?: string
  format?: (v: number) => string; loading?: boolean; height?: number; empty?: string; action?: ReactNode; panelLabel?: string
  /** Page the card's arrow opens (the related list). */
  to?: string
}) {
  const [asTable, setAsTable] = useState(false)
  const gid = `co-g-${useId().replace(/:/g, '')}`
  const s = series ?? [{ key: 'value', label: panelLabel ?? title }]
  const rows = data ?? []
  // Categories (formerly bar charts) → donut; anything over time → area chart (reference style).
  const circular = kind === 'hbar'
  const fmt = (v: number) => (format ? format(v) : Number(v ?? 0).toLocaleString('en-US', { maximumFractionDigits: 2 }))
  const isPct = !!format && /%\s*$/.test(format(1))
  const total = (k: string) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0)
  const headline = !rows.length ? null : isPct ? total(s[0].key) / rows.length : total(s[0].key)
  const actions = (
    <div className="flex items-center gap-2">
      {action}
      <button className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line px-3 text-xs text-ink-body hover:bg-muted" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>
        {asTable ? <PieIcon aria-hidden className="h-3.5 w-3.5" /> : <Table2 aria-hidden className="h-3.5 w-3.5" />}
        {asTable ? 'Chart' : 'Table'}
      </button>
      {to && <Link to={to} className="flex h-8 w-8 items-center justify-center rounded-full border border-line text-ink-body hover:bg-muted hover:text-ink-strong" aria-label={`Open ${title}`}><ChevronRight aria-hidden className="h-4 w-4" /></Link>}
    </div>
  )

  return (
    <Card title={title} description={description} actions={actions} className="flex flex-col">
      {loading ? (
        <Skeleton className="h-56 w-full" />
      ) : !rows.length ? (
        <EmptyState title={empty} />
      ) : asTable ? (
        <div className="overflow-x-auto rounded-2xl bg-bg p-3">
          <table className="w-full text-left text-[13px]">
            <thead><tr className="text-xs text-ink-2"><th className="py-2 font-normal">{circular ? 'Item' : 'Period'}</th>{s.map((x) => <th key={x.key} className="py-2 text-right font-normal">{x.label}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line"><td className="py-2 text-ink">{fmtX(r[xKey])}</td>{s.map((x) => <td key={x.key} className="tabular py-2 text-right text-ink">{fmt(r[x.key] ?? 0)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : circular ? (
        <Donut rows={rows} xKey={xKey} valueKey={s[0].key} fmt={fmt} />
      ) : (
        <>
          {/* headline figure + legend dots, as in "Transactions Overview" */}
          <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="text-[11px] text-ink-3">{isPct ? 'Average' : 'Total'} · {s[0].label}</p>
              <p className="font-display text-[26px] font-semibold leading-tight tracking-tight text-ink-strong"><BigNumber text={headline === null ? '—' : fmt(isPct ? Math.round(headline) : headline)} /></p>
            </div>
            <span className="flex flex-wrap items-center gap-3">{s.map((x, i) => (
              <span key={x.key} className="inline-flex items-center gap-1.5 text-[11px] text-ink-2"><span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: (s.length === 1 ? MONO : AREA[i % AREA.length]) }} />{x.label}</span>
            ))}</span>
          </div>
          <div style={{ height }} className="min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={rows} margin={{ top: 10, right: 6, bottom: 0, left: -6 }}>
                <defs>
                  {s.map((x, i) => (
                    <linearGradient key={x.key} id={`${gid}-${i}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={(s.length === 1 ? MONO : AREA[i % AREA.length])} stopOpacity={i === 0 ? 0.6 : 0.32} />
                      <stop offset="100%" stopColor={(s.length === 1 ? MONO : AREA[i % AREA.length])} stopOpacity={0.06} />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid stroke="rgb(var(--c-line))" strokeDasharray="3 4" vertical={false} />
                <XAxis dataKey={xKey} tickFormatter={fmtX} tick={AXIS} axisLine={false} tickLine={false} interval="preserveStartEnd" padding={{ left: 6, right: 10 }} />
                <YAxis tick={AXIS} axisLine={false} tickLine={false} width={44} tickFormatter={axisFmt(format)} />
                <Tooltip content={<ChartTooltip format={format} />} cursor={{ stroke: 'rgb(var(--c-ink-3))', strokeDasharray: '3 3' }} />
                {s.map((x, i) => (
                  <Area key={x.key} type="monotone" dataKey={x.key} name={x.label} stroke={(s.length === 1 ? MONO : AREA[i % AREA.length])} strokeWidth={2.75} fill={`url(#${gid}-${i})`} fillOpacity={1}
                    dot={false} activeDot={{ r: 6, fill: (s.length === 1 ? MONO : AREA[i % AREA.length]), stroke: '#fff', strokeWidth: 2 }} />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </Card>
  )
}

/** "$54,763.00" with the cents dimmed. */
function BigNumber({ text }: { text: string }) {
  const m = text.match(/^(.*\d)(\.\d+)(.*)$/)
  if (!m) return <>{text}</>
  return <>{m[1]}<span className="text-ink-3">{m[2]}</span>{m[3]}</>
}

/** The reference's "All Expenses" donut: rounded, spaced segments, total in the middle, legend below.
 *  More than six items: the smallest are grouped as "Other". */
function Donut({ rows, xKey, valueKey, fmt }: { rows: Datum[]; xKey: string; valueKey: string; fmt: (v: number) => string }) {
  const sorted = [...rows].map((r) => ({ name: String(fmtX(r[xKey]) ?? ''), value: Number(r[valueKey]) || 0 })).filter((r) => r.value > 0).sort((a, b) => b.value - a.value)
  const items = sorted.length > 6 ? [...sorted.slice(0, 5), { name: `Other (${sorted.length - 5})`, value: sorted.slice(5).reduce((a, r) => a + r.value, 0) }] : sorted
  const total = items.reduce((a, r) => a + r.value, 0)
  if (!items.length) return <EmptyState title="Nothing to show yet." />
  return (
    <div className="flex flex-1 flex-col">
      <div className="relative mx-auto h-[190px] w-full max-w-[230px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={items} dataKey="value" nameKey="name" innerRadius="56%" outerRadius="100%" paddingAngle={items.length > 1 ? 2 : 0} cornerRadius={8} stroke="none" startAngle={90} endAngle={-270}>
              {items.map((x, i) => <Cell key={x.name} fill={DONUT[i % DONUT.length]} />)}
            </Pie>
            <Tooltip content={({ active, payload }: any) => active && payload?.length ? <div className="rounded-xl bg-primary px-3 py-2 text-xs text-white shadow-pop">{payload[0].name}: <b>{fmt(payload[0].value)}</b></div> : null} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[11px] text-ink-2">Total</span>
          <span className="max-w-[130px] text-center text-[18px] font-semibold leading-tight tabular-nums text-ink-strong" title={fmt(total)}>{compactTotal(fmt, total)}</span>
        </div>
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5">
        {items.map((x, i) => (
          <li key={x.name} className="min-w-0 text-[12px]">
            <span className="flex items-center gap-1.5 text-ink"><span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: DONUT[i % DONUT.length] }} /><span className="truncate" title={x.name}>{x.name}</span></span>
            <span className="ml-3.5 block tabular-nums text-ink-3">{fmt(x.value)} · {total ? Math.round((x.value / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Centre of a donut: the full figure if short, else "USD 4.7k" (the legend keeps exact amounts). */
function compactTotal(fmt: (v: number) => string, total: number) {
  const full = fmt(total)
  if (full.length <= 9 || Math.abs(total) < 1000) return full
  const prefix = full.match(/^[^\d-]*/)?.[0] ?? ''
  const suffix = full.match(/[^\d.,]*$/)?.[0] ?? ''
  const n = Math.abs(total) >= 1e6 ? `${+(total / 1e6).toFixed(1)}M` : `${+(total / 1000).toFixed(1)}k`
  return `${prefix}${n}${suffix}`
}

export function ChartGrid({ children }: { children: ReactNode }) {
  return <div className="co-stagger mb-6 grid grid-cols-1 gap-4 md:grid-cols-2">{children}</div>
}

// ================================================================== sparkline, gauge, progress
// From the "Delivery Activity" reference: a smooth line with a faded comparison line and
// marker dots; a 270° gauge with rounded ends; a slim rounded progress bar. All animate in.

/** Smooth path through points (Catmull-Rom → cubic Bézier). */
function smoothPath(pts: [number, number][]) {
  if (pts.length < 2) return ''
  let d = `M${pts[0][0]},${pts[0][1]}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2
    // Control points stay within the two points' range, so the curve never dips past real values.
    const lo = Math.min(p1[1], p2[1]), hi = Math.max(p1[1], p2[1])
    const clamp = (y: number) => Math.min(hi, Math.max(lo, y))
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, clamp(p1[1] + (p2[1] - p0[1]) / 6)]
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, clamp(p2[1] - (p3[1] - p1[1]) / 6)]
    d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`
  }
  return d
}

export function Sparkline({ data, compare, dark, className = 'h-16 w-full' }: { data: number[]; compare?: number[]; dark?: boolean; className?: string }) {
  const id = `spk-${useId().replace(/:/g, '')}`
  const W = 200, H = 64, pad = 6
  const all = [...data, ...(compare ?? [])]
  const max = Math.max(...all, 1), min = Math.min(...all, 0)
  const toPts = (arr: number[]) => arr.map((v, i) => [pad + (i * (W - pad * 2)) / Math.max(1, arr.length - 1), H - pad - ((v - min) / (max - min || 1)) * (H - pad * 2)] as [number, number])
  if (data.length < 2) return <div className={className} />
  const pts = toPts(data)
  const line = smoothPath(pts)
  const area = `${line} L${pts[pts.length - 1][0]},${H} L${pts[0][0]},${H} Z`
  const stroke = dark ? 'rgb(var(--c-night-ink))' : 'rgb(var(--c-primary))'
  // Marker dots on the two most recent turning points, like the reference.
  const marks = pts.slice(-4, -1).filter((_, i) => i !== 1)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={className} aria-hidden>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={stroke} stopOpacity={dark ? 0.28 : 0.2} /><stop offset="1" stopColor={stroke} stopOpacity="0" /></linearGradient></defs>
      <path d={area} fill={`url(#${id})`} className="co-fade-slow" />
      {compare && compare.length > 1 && <path d={smoothPath(toPts(compare))} fill="none" stroke={stroke} strokeOpacity={0.3} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />}
      <path d={line} fill="none" stroke={stroke} strokeWidth="1.8" vectorEffect="non-scaling-stroke" pathLength={1} className="co-draw" />
      {marks.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3" fill={dark ? 'rgb(var(--c-primary))' : 'rgb(var(--c-surface))'} stroke={stroke} strokeWidth="1.5" vectorEffect="non-scaling-stroke" className="co-pop" style={{ animationDelay: `${0.6 + i * 0.1}s` }} />)}
    </svg>
  )
}

/** 270° gauge (reference "AI Delivery Score"). value and max in the same unit. */
export function Gauge({ value, max = 10, label, size = 140 }: { value: number | null; max?: number; label?: string; size?: number }) {
  const r = 52, c = 2 * Math.PI * r, arc = c * 0.75
  const pct = value === null ? 0 : Math.max(0, Math.min(1, value / max))
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 140 140" className="h-full w-full rotate-[135deg]" aria-hidden>
        <circle cx="70" cy="70" r={r} fill="none" stroke="rgb(var(--c-line))" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${arc} ${c}`} />
        <circle cx="70" cy="70" r={r} fill="none" stroke="rgb(var(--c-primary))" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${arc * pct} ${c}`} className="co-gauge" style={{ ['--arc' as any]: `${arc * pct}` }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-display text-[34px] font-medium leading-none text-ink-strong">{value === null ? '—' : value.toFixed(1)}</span>
        {label && <span className="mt-1 text-[11px] text-ink-3">{label}</span>}
      </div>
    </div>
  )
}

/** Slim rounded progress bar that fills in on mount. */
export function Progress({ value, className = '' }: { value: number; className?: string }) {
  return (
    <div className={`h-2.5 overflow-hidden rounded-full bg-line ${className}`} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className="co-grow h-full rounded-full bg-primary-light" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}
