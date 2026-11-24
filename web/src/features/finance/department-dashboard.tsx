// Finance → department dashboard. Layout and look follow the "Finity" reference: a dark rounded
// frame with a pill top bar and an icon rail; Total balance, Transactions overview, Financial goals,
// All expenses, Your cards, Daily transactions limit and Recent transaction keep their places,
// with each card's content swapped for the department's figures (see the backend's definitions).
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Area, AreaChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ChevronDown, ChevronLeft, ChevronRight, Info, Pause, Play, Plus, Users, X } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { PillSelect, useApi, useSnack } from '@/shared/components/ui'
import { UserAvatar } from '@/shared/components/avatar'
import { relative } from '@/shared/lib/format'

// ------------------------------------------------------------------ palette (from the reference)
const C = {
  page: 'rgb(var(--c-page))', frame: 'rgb(var(--c-frame))', card: 'rgb(var(--c-surface))', inner: 'rgb(var(--c-bg))', line: 'rgb(var(--c-line))',
  text: 'rgb(var(--c-ink-strong))', muted: 'rgb(var(--c-ink-2))', faint: 'rgb(var(--c-ink-3))',
  // Accent (black / white with the theme) and the text that goes on it.
  purple: 'rgb(var(--c-primary))', onAccent: 'rgb(var(--c-on-primary))', violet: 'rgb(var(--c-primary-light))', cyan: 'rgb(var(--c-secondary))', pink: 'rgb(var(--c-coral))', slate: 'rgb(var(--c-line))',
  // Charts that compare several things keep distinct colours.
  chart1: 'rgb(var(--c-chart-1))', chart2: 'rgb(var(--c-chart-2))', chart3: 'rgb(var(--c-chart-3))', chart4: 'rgb(var(--c-chart-4))', chart5: 'rgb(var(--c-chart-5))',
  green: 'rgb(var(--c-success))', red: 'rgb(var(--c-error))', tint: 'rgb(var(--c-primary-tint))', track: 'rgb(var(--c-line))',
}
const DONUT = [C.chart1, C.chart2, C.chart3, C.chart5, C.chart4, '#7DD3FC', 'rgb(var(--c-ink-3))']

// ------------------------------------------------------------------ formatting
const sym = (cur: string) => (cur === 'USD' ? '$' : cur === 'EUR' ? '€' : cur === 'GBP' ? '£' : `${cur} `)
const fmt = (v: number | null | undefined, cur: string, dp = 2) => (v == null || Number.isNaN(v) ? '—' : `${v < 0 ? '−' : ''}${sym(cur)}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`)
const short = (v: number, cur: string) => (Math.abs(v) >= 1000 ? `${sym(cur)}${(v / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}k` : `${sym(cur)}${Math.round(v)}`)
const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? '—' : `${Math.round(v)}%`)
const monthName = (ym: string, opts: Intl.DateTimeFormatOptions = { month: 'long', year: 'numeric' }) => { const [y, m] = ym.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString('en-GB', opts) }
const shiftMonth = (ym: string, d: number) => { const [y, m] = ym.split('-').map(Number); const t = new Date(y, m - 1 + d, 1); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}` }
const thisMonth = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}` }
const change = (now: number, before: number) => (before > 0 ? ((now - before) / before) * 100 : now > 0 ? null : 0)

/** Big amount with the cents dimmed, like the reference ("$54,763.00"). */
function Amount({ v, cur, className = '' }: { v: number | null | undefined; cur: string; className?: string }) {
  if (v == null) return <span className={className}>—</span>
  const [whole, cents] = fmt(v, cur).split('.')
  return <span className={`tabular-nums ${className}`}>{whole}<span className="text-ink-3">.{cents}</span></span>
}

/** Initials avatar: CoreOps has no profile photos yet, so people show their initials (never a random picture). */
function Avatar({ name, size = 32, id, avatar, head }: { name: string; size?: number; id?: string; avatar?: string | null; head?: boolean | number }) {
  return <UserAvatar id={id} name={name} avatar={avatar} head={head} size={size} />
}

function Panel({ children, className = '', ...rest }: { children: ReactNode; className?: string } & React.HTMLAttributes<HTMLElement>) {
  return <section {...rest} className={`rounded-[22px] p-4 sm:p-5 ${className}`} style={{ background: C.card, ...(rest.style ?? {}) }}>{children}</section>
}
function CardTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-[15px] font-medium text-ink-strong">{children}</h2>{action}</div>
}
const roundBtn = 'flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border text-ink-body transition hover:bg-muted hover:text-ink-strong'

// ================================================================== page

export function DepartmentDashboard({ id }: { id: string }) {
  const nav = useNavigate()
  const [month, setMonth] = useState(thisMonth())
  const [period, setPeriod] = useState<'this_month' | 'last_month' | 'this_year' | 'last_year'>('this_year')
  const [allocOpen, setAllocOpen] = useState(false)
  const [help, setHelp] = useState(false)
  const q = useApi<any>(`/api/finance/departments/${id}/dashboard?month=${month}`)
  const chart = useApi<any>(`/api/finance/departments/${id}/chart?period=${period}`)
  const d = q.data
  const qc = useQueryClient()
  const refresh = () => { qc.invalidateQueries({ queryKey: [`/api/finance/departments/${id}/dashboard?month=${month}`] }); qc.invalidateQueries({ queryKey: [`/api/finance/departments/${id}/chart?period=${period}`] }) }

  const personLink = (uid: string) => `/f/expenses/by-employee/${uid}`


  return (
    <div className="text-ink-strong">
            
            {/* heading row */}
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <h1 className="truncate text-[22px] font-semibold tracking-tight">{d?.department?.name ?? '…'}</h1>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
                  <span>Manage this department’s allocations, spending and receipts in one place</span>
                  {d?.departments?.length > 1 && (
                    <PillSelect label="Department" size="sm" align="left" value={id} onChange={(v) => nav(`/f/expenses/by-department/${v}`)}
                      options={d.departments.map((x: any) => ({ value: x.id, label: x.name }))} />
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
              <Link to={`/f/expenses/by-department/${id}/people`} className="flex h-10 items-center gap-1.5 rounded-full border px-4 text-[13px] text-ink-body hover:text-ink-strong" style={{ borderColor: C.line }}><Users aria-hidden className="h-3.5 w-3.5" />People</Link>
              <button onClick={() => setHelp(!help)} aria-expanded={help} className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border text-ink-body hover:text-ink-strong" style={{ borderColor: C.line }} title="How these figures are worked out" aria-label="How these figures are worked out"><Info aria-hidden className="h-4 w-4" /></button>
              {/* the reference's "Add widget" pill: the reporting month */}
              <div className="flex h-10 items-center gap-1 rounded-xl border px-1.5 text-[13px]" style={{ borderColor: C.line }}>
                <button className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full hover:bg-muted" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Previous month"><ChevronLeft aria-hidden className="h-4 w-4" /></button>
                <span className="min-w-[120px] text-center">{monthName(month)}</span>
                <button className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full hover:bg-muted disabled:opacity-30" disabled={month >= thisMonth()} onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Next month"><ChevronRight aria-hidden className="h-4 w-4" /></button>
              </div>
              </div>
            </div>

            {help && (
              <div className="mb-4 rounded-2xl border p-4 text-[12px] leading-relaxed text-ink-body" style={{ borderColor: C.line, background: C.card }}>
                <p><b className="text-ink-strong">Processed</b> = expense claims approved, auto-approved or paid, dated in the month, in {d?.currency ?? 'the company currency'}. Pending claims are shown separately; rejected and cancelled claims never count.</p>
                <p className="mt-1"><b className="text-ink-strong">Allocation</b> = the amount Finance set for a person or the department. A person without one uses their expense policy’s monthly limit; a department without one adds up its people.</p>
                <p className="mt-1"><b className="text-ink-strong">Receipts</b> = what the receipt scanner read for this department’s people, by the time it was read.</p>
              </div>
            )}

            {q.error ? <Panel><p className="text-sm text-error">{q.error.message}</p></Panel> : !d ? <Loading /> : (
              <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
                <div className="grid min-w-0 content-start gap-4">
                  <div className="grid gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
                    <ProcessedCard d={d} onAllocations={() => setAllocOpen(true)} />
                    <DepartmentTransactionOverview chart={chart.data} loading={chart.isLoading} period={period} setPeriod={setPeriod} />
                  </div>
                  <div className="grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
                    <DepartmentFinancialGoals d={d} link={personLink} peopleLink={`/f/expenses/by-department/${id}/people`} />
                    <DepartmentExpenseBreakdown d={d} />
                  </div>
                </div>
                <div className="grid min-w-0 content-start gap-4 md:grid-cols-2 xl:grid-cols-1">
                  <MonthlyInsightsSlideshow d={d} />
                  <DepartmentBudgetProgress d={d} onSet={() => setAllocOpen(true)} link={personLink} />
                </div>
              </div>
            )}
      {allocOpen && d && <AllocationsDialog d={d} onClose={() => setAllocOpen(false)} onSaved={refresh} />}
    </div>
  )
}

function Loading() {
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]" aria-busy="true" aria-label="Loading">
      <div className="grid gap-4"><div className="grid gap-4 md:grid-cols-[240px_1fr]"><Sk h={240} /><Sk h={240} /></div><div className="grid gap-4 lg:grid-cols-[1.45fr_1fr]"><Sk h={300} /><Sk h={300} /></div></div>
      <div className="grid gap-4"><Sk h={220} /><Sk h={100} /><Sk h={240} /></div>
    </div>
  )
}
const Sk = ({ h }: { h: number }) => <div className="animate-pulse rounded-[22px]" style={{ height: h, background: C.card }} />

// ================================================================== Total balance → processed this month

function ProcessedCard({ d, onAllocations }: { d: any; onAllocations: () => void }) {
  const delta = change(d.processed, d.previous_processed)
  const r = d.receipts
  const reviewedPct = r.count ? (r.reviewed / r.count) * 100 : 0
  return (
    <Panel className="flex flex-col">
      <h2 className="text-[15px] font-medium">Processed this month</h2>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Amount v={d.processed} cur={d.currency} className="text-[26px] font-semibold leading-none" />
        {delta !== null && delta !== 0 && (
          <span className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px]" style={{ background: delta > 0 ? 'rgb(var(--c-error-bg))' : 'rgb(var(--c-success-bg))', color: delta > 0 ? C.red : C.green }} title={`Compared with ${monthName(d.previous_month)}`}>
            {Math.abs(delta).toFixed(1)}{delta > 0 ? '↗' : '↘'}
          </span>
        )}
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <button onClick={onAllocations} className="h-10 cursor-pointer rounded-full text-[13px] transition hover:brightness-125" style={{ background: C.tint }}>Allocations</button>
        <Link to="/f/ocr/review" className="flex h-10 items-center justify-center rounded-full text-[13px] font-medium transition hover:brightness-110" data-accent style={{ background: C.purple, color: C.onAccent }}>Review</Link>
      </div>
      <div className="my-4 h-px" style={{ background: C.line }} />
      <div className="grid grid-cols-2 gap-2">
        <div><p className="text-[11px] text-ink-2">Pending claims</p><p className="mt-1 text-[17px] font-semibold tabular-nums">{fmt(d.pending, d.currency, 0)}</p></div>
        <div><p className="text-[11px] text-ink-2">Remaining</p><p className="mt-1 text-[17px] font-semibold tabular-nums" style={{ color: d.remaining != null && d.remaining < 0 ? C.red : undefined }}>{d.remaining == null ? '—' : fmt(d.remaining, d.currency, 0)}</p></div>
      </div>
      <Segments value={reviewedPct} className="mt-5" />
      <div className="mt-2 flex justify-between text-[11px] text-ink-body"><span>{r.reviewed} of {r.count} receipts reviewed</span><span>{r.count ? pct(reviewedPct) : '—'}</span></div>
    </Panel>
  )
}

/** The reference's segmented bar: a long filled bar followed by short segments. */
function Segments({ value, className = '', segments = 6 }: { value: number; className?: string; segments?: number }) {
  const v = Math.max(0, Math.min(100, value))
  return (
    <div className={`flex gap-1 ${className}`} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100}>
      {Array.from({ length: segments }).map((_, k) => {
        const from = (k / segments) * 100, to = ((k + 1) / segments) * 100
        const fill = v >= to ? 1 : v <= from ? 0 : (v - from) / (to - from)
        return <span key={k} className="relative h-1.5 flex-1 overflow-hidden rounded-full" style={{ background: C.track }}><span className="co-grow absolute inset-y-0 left-0 rounded-full" style={{ width: `${fill * 100}%`, background: C.purple }} /></span>
      })}
    </div>
  )
}

// ================================================================== Transactions overview → spending over time

function DepartmentTransactionOverview({ chart, loading, period, setPeriod }: { chart: any; loading: boolean; period: string; setPeriod: (p: any) => void }) {
  const cur = chart?.currency ?? 'USD'
  const points = chart?.points ?? []
  const delta = chart ? change(chart.total, chart.previous_total) : null
  const prevLabel = period === 'this_month' || period === 'last_month' ? 'the month before' : 'the year before'
  return (
    <Panel className="flex min-w-0 flex-col">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-medium">Spending overview</h2>
          <div className="mt-2 flex flex-wrap items-baseline gap-2">
            <Amount v={chart?.total ?? null} cur={cur} className="text-[26px] font-semibold leading-none" />
            {delta !== null && chart?.previous_total > 0 && <span className="text-[11px]" style={{ color: delta > 0 ? C.red : C.green }}>{delta > 0 ? '↗' : '↘'} {Math.abs(delta).toFixed(0)}% vs {prevLabel}</span>}
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <PillSelect label="Period" value={period} onChange={setPeriod}
            options={[{ value: 'this_month', label: 'This Month' }, { value: 'last_month', label: 'Last Month' }, { value: 'this_year', label: 'This Year' }, { value: 'last_year', label: 'Previous Year' }]} />
          <div className="flex gap-3 text-[11px] text-ink-body">
            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: C.chart1 }} />Processed</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: C.chart2 }} />{chart?.budget_label ?? 'Allocation'}</span>
          </div>
        </div>
      </div>
      <div className="mt-2 min-h-[190px] min-w-0 flex-1" role="img" aria-label={`Processed spending ${chart?.cumulative ? 'to date by day' : 'by month'} against ${chart?.budget_label?.toLowerCase() ?? 'the allocation'}`}>
        {loading && !chart ? <div className="h-[190px] animate-pulse rounded-xl" style={{ background: C.inner }} /> : (
          <ResponsiveContainer width="100%" height={190}>
            <AreaChart data={points} margin={{ top: 22, right: 6, left: -8, bottom: 0 }}>
              <defs>
                <linearGradient id="dd-purple" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.chart1} stopOpacity={0.55} /><stop offset="100%" stopColor={C.chart1} stopOpacity={0.02} /></linearGradient>
                <linearGradient id="dd-cyan" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.chart2} stopOpacity={0.18} /><stop offset="100%" stopColor={C.chart2} stopOpacity={0} /></linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="rgba(255,255,255,.08)" strokeDasharray="3 4" />
              <XAxis dataKey="label" tick={{ fill: C.muted, fontSize: 11 }} axisLine={false} tickLine={false} interval={chart?.cumulative ? 4 : 'preserveStartEnd'} padding={{ left: 6, right: 14 }} />
              <YAxis tick={{ fill: C.muted, fontSize: 11 }} axisLine={false} tickLine={false} width={44} tickFormatter={(v) => short(v, cur)} />
              <Tooltip cursor={{ stroke: C.faint, strokeDasharray: '3 3' }} content={<ChartTip cur={cur} budgetLabel={chart?.budget_label} />} />
              {chart?.has_allocation && <Area type="monotone" dataKey="budget" stroke={C.chart2} strokeWidth={2} strokeDasharray={chart?.cumulative ? undefined : '6 5'} fill={chart?.cumulative ? 'url(#dd-cyan)' : 'none'} dot={false} isAnimationActive={false} />}
              <Area type="monotone" dataKey="processed" stroke={C.chart1} strokeWidth={2} fill="url(#dd-purple)" connectNulls={false} activeDot={{ r: 6, fill: C.chart1, stroke: '#fff', strokeWidth: 2 }} dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
      {chart && !chart.has_allocation && <p className="mt-1 text-[11px] text-ink-2">No allocation set, so there is no budget line.</p>}
    </Panel>
  )
}

function ChartTip({ active, payload, label, cur, budgetLabel }: any) {
  if (!active || !payload?.length) return null
  const p = payload.find((x: any) => x.dataKey === 'processed')?.value
  const b = payload.find((x: any) => x.dataKey === 'budget')?.value
  return (
    <div data-accent className="rounded-lg px-2.5 py-1.5 text-[11px] shadow-lg" style={{ background: C.purple, color: C.onAccent }}>
      <p className="font-semibold">{p == null ? '—' : fmt(p, cur)}</p>
      <p className="text-white/80">{label}{b != null ? ` · ${budgetLabel ?? 'Allocation'} ${fmt(b, cur, 0)}` : ''}</p>
    </div>
  )
}

// ================================================================== Financial goals → people and allocations

function Ring({ value, children, size = 46, color = C.purple }: { value: number | null; children?: ReactNode; size?: number; color?: string }) {
  const r = 20, c = 2 * Math.PI * r
  const v = value == null ? 0 : Math.max(0, Math.min(1, value / 100))
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg viewBox="0 0 46 46" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="23" cy="23" r={r} fill="none" stroke="rgb(var(--c-line))" strokeWidth="3.5" />
        <circle cx="23" cy="23" r={r} fill="none" stroke={color} strokeWidth="3.5" strokeLinecap="round" strokeDasharray={`${c * v} ${c}`} className="co-gauge" />
      </svg>
      {children}
    </span>
  )
}

function DepartmentFinancialGoals({ d, link, peopleLink }: { d: any; link: (id: string) => string; peopleLink: string }) {
  const nav = useNavigate()
  const users: any[] = d.users
  return (
    <Panel className="flex min-h-[320px] flex-col">
      <CardTitle action={<Link to={peopleLink} className={roundBtn} style={{ borderColor: C.line }} aria-label="All people in this department"><ChevronRight aria-hidden className="h-4 w-4" /></Link>}>People and allocations</CardTitle>
      {!users.length ? <Empty text="Nobody is in this department yet." /> : (
        <ul className="-mr-2 max-h-[300px] flex-1 overflow-y-auto pr-2 [scrollbar-color:rgb(var(--c-line))_transparent] [scrollbar-width:thin]">
          {users.map((u) => {
            const used = u.allocation ? (u.processed / u.allocation) * 100 : null
            const over = u.difference != null && u.difference < 0
            const full = u.difference != null && Math.abs(u.difference) < 0.005 && u.allocation > 0
            const color = over ? C.red : full ? C.cyan : used != null && used >= 85 ? C.pink : C.purple
            return (
              <li key={u.id}>
                <button onClick={() => nav(link(u.id))} className="grid w-full cursor-pointer grid-cols-[46px_minmax(0,1fr)_auto_auto] items-center gap-3 border-b py-2.5 text-left transition last:border-0 hover:bg-muted" style={{ borderColor: C.line }}
                  title={u.allocation_source === 'policy' ? 'Allocation from the expense policy’s monthly limit' : u.allocation_source === 'user' ? 'Allocation set by Finance' : 'No allocation set'}>
                  <Ring value={used} color={color}><Avatar id={u.id} avatar={u.avatar} head={u.is_head} name={u.name} size={32} /></Ring>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-medium">{u.name}</span>
                    <span className="block truncate text-[10px]" style={{ color: over ? C.red : C.muted }}>
                      {u.allocation == null ? 'No allocation' : over ? `Over by ${fmt(-u.difference, d.currency, 0)}` : full ? 'Allocation fully used' : `${fmt(u.difference, d.currency, 0)} left · ${pct(used)}`}
                    </span>
                  </span>
                  <span className="text-right"><span className="block text-[10px] text-ink-2">Processed</span><span className="block text-[14px] font-semibold tabular-nums">{fmt(u.processed, d.currency, 0)}</span></span>
                  <span className="min-w-[72px] text-right"><span className="block text-[10px] text-ink-2">Allocated</span><span className="block text-[14px] font-semibold tabular-nums">{u.allocation == null ? '—' : fmt(u.allocation, d.currency, 0)}</span></span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

function Empty({ text }: { text: string }) {
  return <div className="flex flex-1 items-center justify-center px-4 py-8 text-center text-[12px] text-ink-2">{text}</div>
}

// ================================================================== All expenses → categories (donut)

function DepartmentExpenseBreakdown({ d }: { d: any }) {
  const cats: any[] = d.categories
  const data = cats.map((c, k) => ({ name: c.category, value: c.amount, color: DONUT[k % DONUT.length] }))
  return (
    <Panel className="flex min-h-[320px] flex-col">
      <CardTitle action={<span className="text-ink-2" aria-hidden>•••</span>}>All Expenses</CardTitle>
      {!cats.length ? <Empty text={`No processed expenses in ${monthName(d.month)}.`} /> : (
        <>
          <div className="relative mx-auto h-[170px] w-full max-w-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={data} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="100%" paddingAngle={3} cornerRadius={10} stroke="none" startAngle={90} endAngle={-270}>
                  {data.map((x) => <Cell key={x.name} fill={x.color} />)}
                </Pie>
                <Tooltip content={({ active, payload }: any) => active && payload?.length ? <div className="rounded-lg px-2.5 py-1.5 text-[11px] text-ink-strong" style={{ background: C.tint }}>{payload[0].name}: {fmt(payload[0].value, d.currency)}</div> : null} />
              </PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-[11px] text-ink-body">Total</span>
              <span className="text-[19px] font-semibold tabular-nums">{fmt(d.processed, d.currency)}</span>
            </div>
          </div>
          <ul className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2">
            {data.map((x) => {
              const c = cats.find((y) => y.category === x.name)
              return (
                <li key={x.name} className="min-w-0 text-[11px]">
                  <span className="flex items-center gap-1.5 text-ink"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: x.color === C.slate ? 'rgb(var(--c-ink-4))' : x.color }} /><span className="truncate">{x.name}</span></span>
                  <span className="ml-3.5 block tabular-nums text-ink-2">{fmt(x.value, d.currency, 0)}{c ? ` · ${pct(c.pct)}` : ''}</span>
                </li>
              )
            })}
          </ul>
          {d.remaining != null && <p className="mt-3 flex items-center justify-between border-t pt-2.5 text-[11px] text-ink-2" style={{ borderColor: C.line }}><span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: 'rgb(var(--c-ink-4))' }} />Remaining allocation</span><span className="tabular-nums" style={{ color: d.remaining < 0 ? C.red : C.text }}>{fmt(d.remaining, d.currency, 0)}</span></p>}
        </>
      )}
    </Panel>
  )
}

// ================================================================== Your cards → monthly insights slideshow

type Slide = { key: string; title: string; body: ReactNode }

function useReducedMotion() {
  const [r, setR] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => { const m = window.matchMedia?.('(prefers-reduced-motion: reduce)'); if (!m) return; const f = () => setR(m.matches); m.addEventListener?.('change', f); return () => m.removeEventListener?.('change', f) }, [])
  return r
}

function MonthlyInsightsSlideshow({ d }: { d: any }) {
  const slides = useMemo(() => buildSlides(d), [d])
  const [i, setI] = useState(0)
  const [dir, setDir] = useState(1)
  const [paused, setPaused] = useState(false)
  const [userPaused, setUserPaused] = useState(false)
  const reduced = useReducedMotion()
  const resume = useRef<number>()
  const DURATION = 8000
  const playing = !paused && !userPaused && !reduced && slides.length > 1

  useEffect(() => { if (i >= slides.length) setI(0) }, [slides.length, i])
  useEffect(() => {
    if (!playing) return
    const t = window.setTimeout(() => { setDir(1); setI((x) => (x + 1) % slides.length) }, DURATION)
    return () => window.clearTimeout(t)
  }, [playing, i, slides.length])
  // Interacting pauses autoplay; it resumes 10 seconds after the last interaction.
  const touch = () => { setPaused(true); window.clearTimeout(resume.current); resume.current = window.setTimeout(() => setPaused(false), 10_000) }
  useEffect(() => () => window.clearTimeout(resume.current), [])
  const go = (n: number) => { touch(); setDir(n > i || (i === slides.length - 1 && n === 0) ? 1 : -1); setI((n + slides.length) % slides.length) }
  const s = slides[i] ?? slides[0]

  return (
    <Panel className="flex flex-col" onMouseEnter={() => setPaused(true)} onMouseLeave={() => { window.clearTimeout(resume.current); setPaused(false) }} onFocusCapture={touch}
      aria-roledescription="carousel" aria-label="Monthly insights">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-medium">Monthly insights</h2>
          <span className="mt-1 inline-block rounded-md px-1.5 py-0.5 text-[10px]" style={{ background: C.tint, color: C.violet }}>{monthName(d.month)}</span>
        </div>
        <div className="flex items-center gap-1">
          {!reduced && <button onClick={() => setUserPaused(!userPaused)} className={roundBtn} style={{ borderColor: C.line }} aria-label={userPaused ? 'Play insights' : 'Pause insights'}>{userPaused ? <Play aria-hidden className="h-3 w-3" /> : <Pause aria-hidden className="h-3 w-3" />}</button>}
          <button onClick={() => go(i - 1)} className={roundBtn} style={{ borderColor: C.line }} aria-label="Previous insight"><ChevronLeft aria-hidden className="h-3.5 w-3.5" /></button>
          <button onClick={() => go(i + 1)} className={roundBtn} style={{ borderColor: C.line }} aria-label="Next insight"><ChevronRight aria-hidden className="h-3.5 w-3.5" /></button>
        </div>
      </div>
      {/* the card face: same size and treatment as the reference's bank card */}
      <div className="relative min-h-[230px] flex-1 overflow-hidden rounded-2xl p-5" style={{ background: 'linear-gradient(160deg, rgb(var(--c-bg)) 0%, rgb(var(--c-surface)) 100%)' }}>
        <svg aria-hidden viewBox="0 0 300 150" className="pointer-events-none absolute inset-0 h-full w-full opacity-30" preserveAspectRatio="none">
          <defs><linearGradient id="dd-wave" x1="0" x2="1"><stop offset="0" stopColor="rgb(var(--c-primary-light))" stopOpacity=".05" /><stop offset=".5" stopColor="rgb(var(--c-primary-light))" stopOpacity=".55" /><stop offset="1" stopColor="rgb(var(--c-primary-light))" stopOpacity=".1" /></linearGradient></defs>
          <path d="M70 150 C 80 60, 120 20, 140 40 S 150 120, 185 100 S 210 30, 235 55 S 265 110, 300 70" fill="none" stroke="url(#dd-wave)" strokeWidth="9" strokeLinecap="round" />
        </svg>
        <div key={s.key} className={`relative h-full ${reduced ? '' : dir > 0 ? 'co-slide-next' : 'co-slide-prev'}`} aria-live={playing ? 'off' : 'polite'}>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-primary-medium">{s.title}</p>
          <div className="mt-2">{s.body}</div>
        </div>
      </div>
      <div className="mt-3 flex gap-1" aria-label="Slides">
        {slides.map((x, k) => (
          <button key={x.key} onClick={() => go(k)} aria-label={`${x.title} (${k + 1} of ${slides.length})`} aria-current={k === i ? 'true' : undefined} className="relative h-1 flex-1 cursor-pointer overflow-hidden rounded-full" style={{ background: C.track }}>
            <span className="absolute inset-y-0 left-0 rounded-full" style={{
              background: C.violet, width: k < i ? '100%' : k === i ? (playing ? '100%' : '100%') : '0%',
              opacity: k === i ? 1 : k < i ? 0.45 : 0,
              animation: k === i && playing ? `dd-progress ${DURATION}ms linear both` : undefined,
            }} />
          </button>
        ))}
      </div>
      <style>{'@keyframes dd-progress{from{width:0}to{width:100%}}'}</style>
    </Panel>
  )
}

const Big = ({ children }: { children: ReactNode }) => <p className="text-[22px] font-semibold leading-tight tabular-nums">{children}</p>
const Line = ({ l, v, tone }: { l: string; v: ReactNode; tone?: string }) => <p className="flex justify-between gap-2 text-[11px] text-ink-2"><span>{l}</span><span className="tabular-nums" style={{ color: tone ?? C.text }}>{v}</span></p>
const Up = ({ v }: { v: number | null }) => v === null ? <span>new</span> : <span style={{ color: v > 0 ? C.red : v < 0 ? C.green : undefined }}>{v > 0 ? '↗' : v < 0 ? '↘' : '→'} {Math.abs(v).toFixed(0)}%</span>
const NoData = ({ text }: { text: string }) => <p className="text-[12px] leading-relaxed text-ink-2">{text}</p>

/** The seven insight slides, all worked out from the dashboard data (nothing invented). */
function buildSlides(d: any): Slide[] {
  const cur = d.currency
  const prevName = monthName(d.previous_month, { month: 'long' })
  const top = [...d.users].sort((a, b) => b.processed - a.processed)[0]
  const dept = d.comparison.find((x: any) => x.selected)
  const others = d.comparison.filter((x: any) => !x.selected)
  const trend: any[] = d.trend
  const last3 = trend.slice(-3).reduce((a, x) => a + x.processed, 0) / 3
  const prev3 = trend.slice(-6, -3).reduce((a, x) => a + x.processed, 0) / 3
  const peak = trend.reduce((a, x) => (x.processed > a.processed ? x : a), trend[0])
  const cats: any[] = d.categories
  const rising = cats.map((c) => ({ ...c, ch: change(c.amount, c.previous) })).filter((c) => c.previous > 0 && (c.ch ?? 0) >= 25).sort((a, b) => (b.ch ?? 0) - (a.ch ?? 0))
  const r = d.receipts
  return [
    { key: 'summary', title: 'Monthly department summary', body: d.processed === 0 && d.allocation == null ? <NoData text="No processed expenses and no allocation for this month yet." /> : <>
      <Big>{fmt(d.processed, cur)}</Big>
      <div className="mt-2 space-y-0.5">
        <Line l="Allocation" v={d.allocation == null ? 'Not set' : fmt(d.allocation, cur, 0)} />
        <Line l="Remaining" v={d.remaining == null ? '—' : fmt(d.remaining, cur, 0)} tone={d.remaining != null && d.remaining < 0 ? C.red : undefined} />
        <Line l={`Processed · vs ${prevName}`} v={<>{pct(d.processed_pct)} · <Up v={change(d.processed, d.previous_processed)} /></>} />
      </div>
    </> },
    { key: 'top', title: 'Highest spending person', body: !top || top.processed <= 0 ? <NoData text="Nobody in this department has processed expenses this month." /> : <>
      <div className="flex items-center gap-3"><Avatar id={top.id} avatar={top.avatar} head={top.is_head} name={top.name} size={40} /><div className="min-w-0"><p className="truncate text-[14px] font-semibold">{top.name}</p><p className="truncate text-[11px] text-ink-2">{top.job_title ?? 'Department member'}</p></div></div>
      <div className="mt-3 space-y-0.5"><Line l="Processed" v={fmt(top.processed, cur)} /><Line l="Share of department spending" v={pct(d.processed > 0 ? (top.processed / d.processed) * 100 : null)} /></div>
    </> },
    { key: 'compare', title: 'Department comparison', body: !dept && !others.length ? <NoData text="No processed spending in any department this month." /> : <>
      <ul className="space-y-1">{d.comparison.slice(0, 4).map((x: any) => (
        <li key={x.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 text-[11px]" style={{ color: x.selected ? C.text : C.muted }}>
          <span className="truncate">{x.selected ? '● ' : ''}{x.name}</span><span className="tabular-nums">{fmt(x.current, cur, 0)}</span><span className="w-12 text-right"><Up v={change(x.current, x.previous)} /></span>
        </li>))}</ul>
      {dept && <p className="mt-1.5 text-[10px] text-ink-2">This month vs {prevName}. Ranked by spending.</p>}
    </> },
    { key: 'trend', title: 'Monthly spending trend', body: trend.every((x) => x.processed === 0) ? <NoData text="No processed spending in the last 12 months." /> : <>
      <MiniBars values={trend.map((x) => x.processed)} />
      <div className="mt-1.5 space-y-0.5">
        <Line l="Last 3 months vs 3 before" v={<Up v={change(last3, prev3)} />} />
        <Line l="Highest month" v={`${monthName(peak.month, { month: 'short', year: '2-digit' })} · ${fmt(peak.processed, cur, 0)}`} />
      </div>
    </> },
    { key: 'cats', title: 'Expense category insights', body: !cats.length ? <NoData text="No processed expenses this month, so no categories yet." /> : <>
      <p className="text-[14px] font-semibold">{cats[0].category} <span className="text-[12px] font-normal text-ink-2">is the biggest category</span></p>
      <div className="mt-1.5 space-y-0.5">{cats.slice(0, 3).map((c) => <Line key={c.category} l={c.category} v={`${fmt(c.amount, cur, 0)} · ${pct(c.pct)}`} />)}</div>
      {rising[0] && <p className="mt-1 text-[10px]" style={{ color: C.pink }}>{rising[0].category} up {Math.round(rising[0].ch)}% on {prevName}</p>}
    </> },
    { key: 'budget', title: 'Budget performance', body: d.allocation == null ? <NoData text="No allocation is set for this department, so budget performance can’t be measured. Set one with Allocations." /> : <>
      <Big>{pct(d.processed_pct)} <span className="text-[12px] font-normal text-ink-2">of the allocation used</span></Big>
      <div className="mt-2 space-y-0.5">
        <Line l="Remaining" v={fmt(d.remaining, cur, 0)} tone={d.remaining < 0 ? C.red : undefined} />
        <Line l="People at 85% or more" v={d.users.filter((u: any) => u.allocation && u.processed / u.allocation >= 0.85).length} />
      </div>
      {(d.processed_pct ?? 0) >= 85 && <p className="mt-1 text-[10px]" style={{ color: (d.processed_pct ?? 0) >= 100 ? C.red : C.pink }}>{(d.processed_pct ?? 0) >= 100 ? 'Over the allocation' : 'Close to the allocation limit'}</p>}
    </> },
    { key: 'receipts', title: 'Receipt processing activity', body: r.count === 0 ? <NoData text="The scanner hasn’t read any receipts for this department this month." /> : <>
      <Big>{r.count} <span className="text-[12px] font-normal text-ink-2">receipts read</span></Big>
      <div className="mt-2 space-y-0.5">
        <Line l="Total value" v={fmt(r.value, cur)} />
        <Line l="Average receipt" v={r.average == null ? '—' : fmt(r.average, cur)} />
        <Line l={`vs ${prevName}`} v={<Up v={change(r.count, r.previous_count)} />} />
      </div>
    </> },
  ]
}

function MiniBars({ values }: { values: number[] }) {
  const max = Math.max(...values, 1)
  return (
    <div className="flex h-[54px] items-end gap-1" aria-hidden>
      {values.map((v, k) => <span key={k} className="flex-1 rounded-t" style={{ height: `${Math.max(4, (v / max) * 100)}%`, background: k === values.length - 1 ? C.violet : 'rgb(var(--c-primary-pale))' }} />)}
    </div>
  )
}

// ================================================================== Daily transactions limit → department allocation

function DepartmentBudgetProgress({ d, onSet, link }: { d: any; onSet: () => void; link: (id: string) => string }) {
  const p = d.processed_pct
  return (
    <Panel className="relative flex flex-col overflow-hidden">
      <svg aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[150px] w-full opacity-[.06]"><defs><pattern id="dd-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="currentColor" strokeWidth="1" /></pattern></defs><rect width="100%" height="100%" fill="url(#dd-hatch)" /></svg>
      <div className="relative">
        <h2 className="text-[15px] font-medium">Department allocation</h2>
        {d.allocation == null ? (
          <div className="mt-3 flex items-center justify-between gap-2">
            <p className="text-[12px] text-ink-2">No allocation set for {monthName(d.month)}.</p>
            {d.can_manage && <button onClick={onSet} data-accent className="h-8 shrink-0 cursor-pointer rounded-full px-3 text-[12px]" style={{ background: C.purple, color: C.onAccent }}>Set allocation</button>}
          </div>
        ) : (
          <>
            <Segments value={p ?? 0} className="mt-4" segments={7} />
            <div className="mt-2 flex justify-between gap-2 text-[11px] text-ink-body">
              <span className="tabular-nums">{fmt(d.processed, d.currency, 0)} processed of {fmt(d.allocation, d.currency, 0)}</span>
              <span className="tabular-nums" style={{ color: (p ?? 0) > 100 ? C.red : undefined }}>{pct(p)}</span>
            </div>
            <p className="mt-1 text-[11px] text-ink-2">{d.remaining >= 0 ? `${fmt(d.remaining, d.currency, 0)} remaining` : `${fmt(-d.remaining, d.currency, 0)} over the allocation`}{d.allocation_source === 'members' ? ' · sum of people’s allocations' : ''}</p>
          </>
        )}
      </div>
      <div className="relative my-4 h-px" style={{ background: C.line }} />
      <RecentProcessedReceipts d={d} link={link} />
    </Panel>
  )
}

// ================================================================== Recent transaction → recently read receipts (inside the allocation card)

function RecentProcessedReceipts({ d, link }: { d: any; link: (id: string) => string }) {
  const nav = useNavigate()
  const rows: any[] = d.recent
  const statusText = (s: string) => (s === 'Extracted' || s === 'Confirmed' ? 'Waiting' : s)
  return (
    <div className="relative flex min-h-[260px] flex-1 flex-col">
      <CardTitle action={<Link to="/f/ocr/review" className={roundBtn} style={{ borderColor: C.line }} aria-label="Receipt review"><ChevronRight aria-hidden className="h-4 w-4" /></Link>}>Recent receipts</CardTitle>
      {!rows.length ? <Empty text="No receipts read for this department yet." /> : (
        <ul className="max-h-[380px] flex-1 space-y-2 overflow-y-auto [scrollbar-width:thin]">
          {rows.map((r) => (
            <li key={r.id}>
              <button onClick={() => nav(link(r.user_id))} className="flex w-full cursor-pointer items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition hover:bg-muted" style={{ background: C.inner }} title={`${r.name}${r.shop_name ? ` · ${r.shop_name}` : ''} — open their receipts`}>
                <Avatar id={r.user_id} avatar={r.avatar} head={r.is_head} name={r.name} size={30} />
                <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium">{r.name}</span><span className="block truncate text-[10px] text-ink-2">{relative(r.processed_at)}{r.shop_name ? ` · ${r.shop_name}` : ''}</span></span>
                <span className="text-right"><span className="block text-[13px] font-semibold tabular-nums">{r.total == null ? '—' : fmt(r.total, r.currency ?? d.currency)}</span>
                  <span className="block text-[10px]" style={{ color: r.status === 'Approved' ? C.green : r.status === 'Rejected' ? C.red : C.muted }}>{statusText(r.status)}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ================================================================== allocations dialog

function AllocationsDialog({ d, onClose, onSaved }: { d: any; onClose: () => void; onSaved: () => void }) {
  const snack = useSnack()
  const [vals, setVals] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  const save = async (kind: 'department' | 'user', subject: string, raw: string | undefined, clear = false) => {
    const amount = clear ? null : raw === undefined || raw === '' ? null : Number(raw)
    if (amount !== null && (Number.isNaN(amount) || amount < 0)) { snack({ tone: 'error', message: 'Enter an amount of 0 or more.' }); return }
    setBusy(subject)
    try {
      await api('/api/finance/allocations', { method: 'PUT', body: { kind, subject_id: subject, amount } })
      snack({ tone: 'success', message: amount === null ? 'Allocation cleared.' : 'Allocation saved.' })
      setVals((v) => { const n = { ...v }; delete n[subject]; if (kind === 'department') delete n.__dept; return n })
      onSaved()
    } catch (e: any) { snack({ tone: 'error', message: e.message }) } finally { setBusy(null) }
  }
  const input = 'h-9 w-28 rounded-lg border bg-transparent px-2 text-right text-[13px] tabular-nums text-ink-strong outline-none focus:border-primary'
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" role="dialog" aria-modal="true" aria-label="Allocations" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[22px] border p-5 text-ink-strong" style={{ background: C.card, borderColor: C.line }} onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-center justify-between"><h2 className="text-[16px] font-semibold">Monthly allocations · {d.department.name}</h2><button onClick={onClose} className={roundBtn} style={{ borderColor: C.line }} aria-label="Close"><X aria-hidden className="h-3.5 w-3.5" /></button></div>
        <p className="mb-4 text-[12px] text-ink-2">Amounts per month in {d.currency}. People without their own allocation use their expense policy’s monthly limit.{!d.can_manage ? ' You can view these; changing them needs “Department budgets” access.' : ''}</p>
        <div className="mb-4 flex items-center gap-3 rounded-2xl p-3" style={{ background: C.inner }}>
          <div className="min-w-0 flex-1"><p className="text-[13px] font-medium">Department</p><p className="text-[11px] text-ink-2">{d.allocation_source === 'department' ? 'Set by Finance' : d.allocation_source === 'members' ? `Now: sum of people (${fmt(d.allocation, d.currency, 0)})` : 'Not set'}</p></div>
          <input aria-label="Department allocation" className={input} style={{ borderColor: C.line }} type="number" min="0" step="0.01" disabled={!d.can_manage} placeholder={d.allocation != null ? String(d.allocation) : '0.00'} value={vals.__dept ?? (d.allocation_source === 'department' ? String(d.allocation) : '')} onChange={(e) => setVals({ ...vals, __dept: e.target.value })} />
          {d.can_manage && <button disabled={busy !== null} onClick={() => save('department', d.department.id, vals.__dept)} className="h-9 cursor-pointer rounded-full px-3 text-[12px]" data-accent style={{ color: C.onAccent, background: C.purple }}>Save</button>}
          {d.can_manage && d.allocation_source === 'department' && <button disabled={busy !== null} onClick={() => save('department', d.department.id, undefined, true)} className="text-[11px] text-ink-2 underline">Clear</button>}
        </div>
        <ul className="space-y-1.5">
          {d.users.map((u: any) => (
            <li key={u.id} className="flex items-center gap-3 rounded-xl px-2 py-1.5">
              <Avatar id={u.id} avatar={u.avatar} head={u.is_head} name={u.name} size={28} />
              <div className="min-w-0 flex-1"><p className="truncate text-[13px]">{u.name}</p><p className="text-[10px] text-ink-2">{u.allocation_source === 'user' ? 'Set by Finance' : u.allocation_source === 'policy' ? `Policy limit ${fmt(u.allocation, d.currency, 0)}` : 'Not set'}</p></div>
              <input aria-label={`Allocation for ${u.name}`} className={input} style={{ borderColor: C.line }} type="number" min="0" step="0.01" disabled={!d.can_manage} placeholder={u.allocation != null ? String(u.allocation) : '0.00'} value={vals[u.id] ?? (u.allocation_source === 'user' ? String(u.allocation) : '')} onChange={(e) => setVals({ ...vals, [u.id]: e.target.value })} />
              {d.can_manage && <button disabled={busy !== null || vals[u.id] === undefined} onClick={() => save('user', u.id, vals[u.id])} className="h-8 cursor-pointer rounded-full px-3 text-[11px] disabled:opacity-40" data-accent style={{ color: C.onAccent, background: C.purple }}>{busy === u.id ? '…' : 'Save'}</button>}
              {d.can_manage && u.allocation_source === 'user' && <button disabled={busy !== null} onClick={() => save('user', u.id, undefined, true)} className="text-[10px] text-ink-2 underline" title="Go back to the policy limit">Reset</button>}
            </li>
          ))}
        </ul>
        {!d.can_manage && <p className="mt-3 text-[11px] text-ink-2"><Plus aria-hidden className="mr-1 inline h-3 w-3" />Ask a Company Admin for “Department budgets and allocations” to change these.</p>}
      </div>
    </div>
  )
}
