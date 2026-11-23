import { ReactNode, useId, useState } from 'react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Table2, BarChart3 } from 'lucide-react'
import { Card, EmptyState, Skeleton } from './ui'
import { monthLabel } from './format'

// Chart format (Phinova reference, CoreOps teal palette): the chart sits in a soft grey inner
// panel with its own label and legend chips; bars are rounded; the light series is hatched and
// the emphasis series is solid dark. One-series charts hatch every bar and make the largest solid.
export const SERIES = ['#1E7F89', '#7CC2C8', '#F4C152', '#EE7B5B']
const DARK = '#13252A'
const HATCH_BG = '#CDE8EA'
const HATCH_LINE = '#7CC2C8'
const AXIS = { fontSize: 11, fill: '#95A3A8' }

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
    <div className="rounded-xl bg-ink-strong px-3 py-2 text-xs text-white shadow-pop">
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

/** Diagonal hatch fill used for the light series. Called as a function (not <Component/>):
 *  Recharts only draws <defs> that are direct children of the chart. */
function hatchDefs(id: string) {
  return (
    <defs>
      <pattern id={id} patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
        <rect width="6" height="6" fill={HATCH_BG} />
        <line x1="0" y1="0" x2="0" y2="6" stroke={HATCH_LINE} strokeWidth="2.2" />
      </pattern>
    </defs>
  )
}

function LegendChip({ hatched, color, label }: { hatched?: boolean; color?: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-2">
      <span aria-hidden className={`h-2.5 w-2.5 rounded-[3px] ${hatched ? 'hatch' : ''}`} style={hatched ? undefined : { background: color }} />
      {label}
    </span>
  )
}

export function ChartCard({
  title, description, data, kind = 'bar', series, xKey = 'name', format, loading, height = 240, empty = 'No data for this period yet.', action, panelLabel,
}: {
  title: string; description?: string; data?: Datum[]; kind?: 'bar' | 'hbar' | 'line'; series?: Series[]; xKey?: string
  format?: (v: number) => string; loading?: boolean; height?: number; empty?: string; action?: ReactNode; panelLabel?: string
}) {
  const [asTable, setAsTable] = useState(false)
  const hatchId = `co-hatch-${useId().replace(/:/g, '')}`
  const s = series ?? [{ key: 'value', label: title }]
  const rows = data ?? []
  const multi = s.length > 1
  // Series styling: first = hatched light, second = solid dark, then palette colours.
  const fillFor = (i: number) => (i === 0 ? `url(#${hatchId})` : i === 1 ? DARK : SERIES[i % SERIES.length])
  const top = !multi && rows.length ? rows.reduce((m, r, i) => ((r[s[0].key] ?? 0) > (rows[m][s[0].key] ?? 0) ? i : m), 0) : -1
  const toggle = (
    <div className="flex items-center gap-2">
      {action}
      <button className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-white px-3 text-xs text-ink-body hover:bg-bg" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>
        {asTable ? <BarChart3 aria-hidden className="h-3.5 w-3.5" /> : <Table2 aria-hidden className="h-3.5 w-3.5" />}
        {asTable ? 'Chart' : 'Table'}
      </button>
    </div>
  )
  const hLeft = kind === 'hbar' ? Math.min(180, Math.max(70, ...rows.map((r) => String(r[xKey] ?? '').length * 7.4 + 14))) : 0
  const h = kind === 'hbar' ? Math.max(150, rows.length * 32 + 30) : height
  const legend = multi
    ? s.map((x, i) => <LegendChip key={x.key} hatched={i === 0} color={fillFor(i)} label={x.label} />)
    : kind === 'line'
      ? [<LegendChip key="l" color={DARK} label={s[0].label} />]
      : [<LegendChip key="a" hatched label="Others" />, <LegendChip key="b" color={DARK} label="Highest" />]

  return (
    <Card title={title} description={description} actions={toggle}>
      {loading ? (
        <Skeleton className="h-56 w-full" />
      ) : !rows.length ? (
        <EmptyState title={empty} />
      ) : asTable ? (
        <div className="overflow-x-auto rounded-xl bg-bg p-3">
          <table className="w-full text-left text-[13px]">
            <thead><tr className="text-xs text-ink-2"><th className="py-2 font-normal">{kind === 'hbar' ? 'Item' : 'Period'}</th>{s.map((x) => <th key={x.key} className="py-2 text-right font-normal">{x.label}</th>)}</tr></thead>
            <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-line"><td className="py-2 text-ink">{fmtX(r[xKey])}</td>{s.map((x) => <td key={x.key} className="tabular py-2 text-right text-ink">{format ? format(r[x.key] ?? 0) : r[x.key] ?? 0}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-xl bg-bg px-3 pb-2 pt-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs font-medium text-ink">{panelLabel ?? (multi ? s.map((x) => x.label).join(' and ') : s[0].label)}</span>
            <span className="flex flex-wrap items-center gap-3">{legend}</span>
          </div>
          <div style={{ height: h }}>
            <ResponsiveContainer width="100%" height="100%">
              {kind === 'line' ? (
                <AreaChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  {hatchDefs(hatchId)}
                  <CartesianGrid stroke="#E6ECEE" strokeDasharray="3 4" vertical={false} />
                  <XAxis dataKey={xKey} tickFormatter={fmtX} tick={AXIS} axisLine={false} tickLine={false} />
                  <YAxis tick={AXIS} axisLine={false} tickLine={false} width={44} tickFormatter={axisFmt(format)} />
                  <Tooltip content={<ChartTooltip format={format} />} cursor={{ stroke: '#BCC6CA', strokeDasharray: '3 3' }} />
                  {s.map((x, i) => <Area key={x.key} type="monotone" dataKey={x.key} name={x.label} stroke={i === 0 ? DARK : SERIES[i % SERIES.length]} strokeWidth={2} fill={i === 0 ? `url(#${hatchId})` : 'transparent'} fillOpacity={1} dot={{ r: 3, strokeWidth: 2, fill: '#fff', stroke: DARK }} activeDot={{ r: 5 }} />)}
                </AreaChart>
              ) : kind === 'hbar' ? (
                <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }} barCategoryGap={7}>
                  {hatchDefs(hatchId)}
                  <CartesianGrid stroke="#E6ECEE" strokeDasharray="3 4" horizontal={false} />
                  <XAxis type="number" tick={AXIS} axisLine={false} tickLine={false} tickFormatter={axisFmt(format)} />
                  <YAxis type="category" dataKey={xKey} tick={{ ...AXIS, fill: '#45545A' }} axisLine={false} tickLine={false} width={hLeft} />
                  <Tooltip content={<ChartTooltip format={format} />} cursor={{ fill: 'rgba(30,127,137,0.06)' }} />
                  {s.map((x, i) => (
                    <Bar key={x.key} dataKey={x.key} name={x.label} fill={fillFor(i)} radius={6} maxBarSize={18}>
                      {!multi && rows.map((_, j) => <Cell key={j} fill={j === top ? DARK : `url(#${hatchId})`} />)}
                    </Bar>
                  ))}
                </BarChart>
              ) : (
                <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={3}>
                  {hatchDefs(hatchId)}
                  <CartesianGrid stroke="#E6ECEE" strokeDasharray="3 4" vertical={false} />
                  <XAxis dataKey={xKey} tickFormatter={fmtX} tick={AXIS} axisLine={false} tickLine={false} />
                  <YAxis tick={AXIS} axisLine={false} tickLine={false} width={44} tickFormatter={axisFmt(format)} />
                  <Tooltip content={<ChartTooltip format={format} />} cursor={{ fill: 'rgba(30,127,137,0.06)' }} />
                  {s.map((x, i) => (
                    <Bar key={x.key} dataKey={x.key} name={x.label} fill={fillFor(i)} radius={6} maxBarSize={24}>
                      {!multi && rows.map((_, j) => <Cell key={j} fill={j === top ? DARK : `url(#${hatchId})`} />)}
                    </Bar>
                  ))}
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </Card>
  )
}

export function ChartGrid({ children }: { children: ReactNode }) {
  return <div className="co-stagger mb-6 grid grid-cols-1 gap-4 xl:grid-cols-2">{children}</div>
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
  const stroke = dark ? '#E2EFF0' : '#1E7F89'
  // Marker dots on the two most recent turning points, like the reference.
  const marks = pts.slice(-4, -1).filter((_, i) => i !== 1)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={className} aria-hidden>
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={stroke} stopOpacity={dark ? 0.28 : 0.2} /><stop offset="1" stopColor={stroke} stopOpacity="0" /></linearGradient></defs>
      <path d={area} fill={`url(#${id})`} className="co-fade-slow" />
      {compare && compare.length > 1 && <path d={smoothPath(toPts(compare))} fill="none" stroke={stroke} strokeOpacity={0.3} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />}
      <path d={line} fill="none" stroke={stroke} strokeWidth="1.8" vectorEffect="non-scaling-stroke" pathLength={1} className="co-draw" />
      {marks.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3" fill={dark ? '#13252A' : '#fff'} stroke={stroke} strokeWidth="1.5" vectorEffect="non-scaling-stroke" className="co-pop" style={{ animationDelay: `${0.6 + i * 0.1}s` }} />)}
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
        <circle cx="70" cy="70" r={r} fill="none" stroke="#E6ECEE" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${arc} ${c}`} />
        <circle cx="70" cy="70" r={r} fill="none" stroke="#1E7F89" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${arc * pct} ${c}`} className="co-gauge" style={{ ['--arc' as any]: `${arc * pct}` }} />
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
    <div className={`h-2.5 overflow-hidden rounded-full bg-[#E6ECEE] ${className}`} role="progressbar" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
      <div className="co-grow h-full rounded-full bg-primary-light" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}
