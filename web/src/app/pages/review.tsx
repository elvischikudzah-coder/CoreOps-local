// Finance receipt review: pick a person, see their scanned receipts (grid or list), open one
// and compare the uploaded file, the processed cut-out and the extracted values side by side.
// Approve (or reject) and the viewer slides to the next receipt, like a photo gallery.
// One finance person reviews a given person at a time: the review task shows who holds it.
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowLeft, Calendar, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, ExternalLink, FileText, Hash, ImageOff,
  LayoutGrid, List, Lock, Pencil, RotateCcw, ScanText, Search, Store, UserPlus, X, XCircle,
} from 'lucide-react'
import { api } from '@/shared/api'
import { Badge, DataTable, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, StatCard, StatGrid, StatusBadge, useApi, useMutate, useSnack } from '@/shared/ui'
import { date, dateTime, num } from '@/shared/format'
import { Gauge, Progress } from '@/shared/charts'

const amount = (v: number | null | undefined, cur?: string | null) => (v === null || v === undefined ? '—' : `${cur ? cur + ' ' : ''}${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const CONF_TONE: Record<string, 'success' | 'warning' | 'error'> = { high: 'success', medium: 'warning', low: 'error' }
const CONF_SCORE: Record<string, number> = { high: 9.5, medium: 6.5, low: 3.5 }
const WAITING = new Set(['Extracted', 'Confirmed'])
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')
const confScore = (rows: any[]) => {
  const s = rows.filter((r) => r.confidence && CONF_SCORE[r.confidence] != null)
  return s.length ? s.reduce((a, r) => a + CONF_SCORE[r.confidence], 0) / s.length : null
}
const scoreText = (s: number | null) => s === null ? 'No receipts read yet' : s >= 8 ? 'Clear scans — quick to review' : s >= 6 ? 'Mostly clear — check the flagged values' : 'Hard to read — expect to type values in'

// ================================================================== who holds the review

function TaskPill({ t }: { t: any }) {
  if (!t?.reviewer_id) return <span className="inline-flex items-center gap-1.5 rounded-full bg-bg px-2.5 py-1 text-xs text-ink-2"><span className="h-1.5 w-1.5 rounded-full bg-ink-4" />Not assigned</span>
  const by = t.assigned_by_name ? ` · assigned by ${t.assigned_by_name}` : ''
  if (t.active) return (
    <span title={`Since ${dateTime(t.assigned_at)}${by}`} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${t.mine ? 'bg-primary-tint text-primary-deep' : 'bg-warning-bg text-warning-ink'}`}>
      <span className={`h-2 w-2 rounded-full ${t.mine ? 'co-live bg-primary' : 'co-live-amber bg-warning'}`} />{t.mine ? 'You’re reviewing' : `${t.reviewer_name} is reviewing now`}
    </span>
  )
  return (
    <span title={`Assigned ${dateTime(t.assigned_at)}${by}`} className="inline-flex items-center gap-1.5 rounded-full bg-bg px-2.5 py-1 text-xs text-ink-body">
      <span className="h-1.5 w-1.5 rounded-full bg-primary-light" />{t.mine ? 'Assigned to you' : `Assigned to ${t.reviewer_name}`}
    </span>
  )
}

function AssignModal({ subject, reviewers, me, current, onClose, onDone }: { subject: { id: string; name: string } | null; reviewers: any[]; me: string; current?: string | null; onClose: () => void; onDone: () => void }) {
  const { busy, run } = useMutate()
  const [to, setTo] = useState('')
  useEffect(() => setTo(current ?? ''), [current, subject?.id])
  if (!subject) return null
  const save = async () => {
    const ok = await run(() => api(`/api/ocr/review/people/${subject.id}/assign`, { body: { reviewer_id: to || null } }), to ? 'Review assigned.' : 'Review unassigned.')
    if (ok) onDone()
  }
  const options = reviewers.filter((r) => r.id !== subject.id)
  return (
    <Modal open onClose={onClose} title={`Assign ${subject.name}’s receipts`} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>Assign</button></>}>
      <p className="mb-4 text-[13px] text-ink-2">The person you choose owns this review: others can look at the receipts but can’t approve them until it’s handed back.</p>
      <Field label="Reviewer" optional={false}>{(id) => (
        <select id={id} className="input" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Nobody (anyone can start it)</option>
          {options.map((r) => <option key={r.id} value={r.id}>{r.name}{r.id === me ? ' (you)' : ''}</option>)}
        </select>
      )}</Field>
      {options.length <= 1 && <p className="mt-3 text-xs text-ink-3">Only finance people with “Receipt review” access are listed. Company Admin can give it to more people in Module access.</p>}
    </Modal>
  )
}

// ================================================================== people

export function ReviewPeople() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useApi<any>('/api/ocr/review/people', { refetchInterval: 15_000 })
  const [q, setQ] = useState('')
  const [only, setOnly] = useState<'waiting' | 'all'>('waiting')
  const [assign, setAssign] = useState<any>(null)
  const people: any[] = data?.items ?? []
  const shown = people.filter((p) => (only === 'all' || p.pending > 0) && (!q || `${p.name} ${p.email} ${p.department ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  const all = people.reduce((a, p) => ({ pending: a.pending + p.pending, approved: a.approved + p.approved, rejected: a.rejected + p.rejected, receipts: a.receipts + p.receipts }), { pending: 0, approved: 0, rejected: 0, receipts: 0 })
  const live = people.filter((p) => p.active).length
  const mine = people.filter((p) => p.mine && p.pending > 0).length
  const score = (() => {
    const n = people.reduce((a, p) => a + p.high + p.medium + p.low, 0)
    return n ? people.reduce((a, p) => a + p.high * 9.5 + p.medium * 6.5 + p.low * 3.5, 0) / n : null
  })()

  return (
    <>
      <PageHeader title="Receipt review" description="Choose a person and go through the receipts the scanner read for them: compare the uploaded file, the processed receipt and the extracted values, then approve or reject." />
      {error && <Notice tone="error">{error.message}</Notice>}
      <div className="mb-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <StatGrid>
          <StatCard label="Waiting for review" value={num(all.pending)} featured hint={`${num(people.filter((p) => p.pending > 0).length)} people`} />
          <StatCard label="Approved" value={num(all.approved)} hint={all.receipts ? `${Math.round((all.approved / all.receipts) * 100)}% of all receipts` : undefined} />
          <StatCard label="Rejected" value={num(all.rejected)} />
          <StatCard label="Assigned to you" value={num(mine)} hint={`${num(live)} review${live === 1 ? '' : 's'} in progress now`} />
        </StatGrid>
        <section className="co-rise mb-5 flex items-center justify-between gap-3 rounded-2xl bg-white p-5">
          <div className="min-w-0">
            <h2 className="font-sans text-base font-medium text-ink-strong">Receipt confidence</h2>
            <p className="mt-1 text-[13px] text-ink-2">{scoreText(score)}</p>
            <p className="mt-4 text-[11px] text-ink-3">All people · high 9.5 · medium 6.5 · low 3.5</p>
          </div>
          <Gauge value={score} max={10} label="out of 10" size={116} />
        </section>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <span className="sr-only">Search people</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input className="input pl-9" placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div className="seg" role="radiogroup" aria-label="Show">
          <button role="radio" aria-checked={only === 'waiting'} onClick={() => setOnly('waiting')}>Waiting for review</button>
          <button role="radio" aria-checked={only === 'all'} onClick={() => setOnly('all')}>Everyone</button>
        </div>
      </div>

      {isLoading ? <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-44" />)}</div>
        : !shown.length ? <div className="card"><EmptyState title={only === 'waiting' ? 'Nothing waiting for review' : 'No scanned receipts yet'} text={only === 'waiting' ? 'Every scanned receipt has been reviewed.' : 'People appear here once the scanner has read their receipts.'} action={only === 'waiting' && people.length ? <button className="btn-secondary" onClick={() => setOnly('all')}>Show everyone</button> : undefined} /></div>
        : (
          <ul className="co-stagger grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {shown.map((p) => {
              const done = p.approved + p.rejected
              const s = (p.high * 9.5 + p.medium * 6.5 + p.low * 3.5) / Math.max(1, p.high + p.medium + p.low)
              return (
                <li key={p.id} className="card co-lift flex flex-col p-4">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-tint text-sm font-semibold text-primary-deep">{initials(p.name)}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-ink-strong">{p.name}</p>
                      <p className="truncate text-xs text-ink-2">{p.department ?? p.email}</p>
                    </div>
                    <div className="text-right">
                      <p className="tabular font-display text-2xl leading-none text-ink-strong">{num(p.pending)}</p>
                      <p className="mt-1 text-[11px] text-ink-3">waiting</p>
                    </div>
                  </div>
                  <div className="mt-4">
                    <div className="mb-1.5 flex justify-between text-xs text-ink-2"><span>{num(done)} of {num(p.receipts)} reviewed</span><span>Clarity {p.receipts ? s.toFixed(1) : '—'}/10</span></div>
                    <Progress value={p.receipts ? (done / p.receipts) * 100 : 0} />
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <TaskPill t={p} />
                    <span className="flex-1" />
                    <button className="btn-ghost btn-sm" onClick={() => setAssign(p)} disabled={p.active && !p.mine} title={p.active && !p.mine ? `${p.reviewer_name} is reviewing now` : 'Assign to a colleague'}><UserPlus aria-hidden className="h-3.5 w-3.5" />Assign</button>
                    <button className="btn-primary btn-sm" onClick={() => nav(`/f/ocr/review/${p.id}`)}>{p.active && !p.mine ? <><Lock aria-hidden className="h-3.5 w-3.5" />View</> : <><ScanText aria-hidden className="h-3.5 w-3.5" />Review</>}</button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      {!error && !isLoading && <p className="mt-3 text-xs text-ink-3">Updates every 15 seconds. Someone counts as “reviewing now” while their review screen is open.</p>}
      <AssignModal subject={assign} reviewers={data?.reviewers ?? []} me={data?.me} current={assign?.reviewer_id} onClose={() => setAssign(null)} onDone={() => { setAssign(null); qc.invalidateQueries({ queryKey: ['/api/ocr/review/people'] }); refetch() }} />
    </>
  )
}

// ================================================================== one person

type Filter = 'waiting' | 'approved' | 'rejected' | 'all'

export function ReviewPerson({ id }: { id: string }) {
  const qc = useQueryClient()
  const base = useApi<any>(`/api/ocr/review/people/${id}`)
  const [task, setTask] = useState<any>(null)
  const [lock, setLock] = useState<{ msg: string; canTake: boolean } | null>(null)
  const [filter, setFilter] = useState<Filter>('waiting')
  const [view, setView] = useState<'grid' | 'list'>(() => { try { return (localStorage.getItem('co-review-view') as any) || 'grid' } catch { return 'grid' } })
  const [open, setOpen] = useState<{ items: any[]; index: number } | null>(null)
  const [assign, setAssign] = useState(false)
  const snack = useSnack()

  const begin = useCallback(async (take_over = false) => {
    try {
      const r = await api<any>(`/api/ocr/review/people/${id}/start`, { body: { take_over } })
      setTask(r.task); setLock(null)
      if (take_over) snack({ tone: 'success', message: 'You took over this review.' })
    } catch (e: any) {
      setLock({ msg: e.message, canTake: e.status === 409 && /Take it over/.test(e.message) })
    }
  }, [id, snack])

  // Take the review when the page opens; let it go (still assigned) when the page closes.
  useEffect(() => {
    begin()
    const bye = () => { try { fetch(`/api/ocr/review/people/${id}/leave`, { method: 'POST', credentials: 'same-origin', keepalive: true }) } catch { /* closing */ } }
    window.addEventListener('pagehide', bye)
    return () => { window.removeEventListener('pagehide', bye); api(`/api/ocr/review/people/${id}/leave`, { body: {} }).catch(() => {}) }
  }, [id, begin])

  // Heartbeat while this screen holds the review; if it was handed to someone else, go read-only.
  useEffect(() => {
    if (!task?.mine) return
    const t = setInterval(async () => {
      try {
        const r = await api<any>(`/api/ocr/review/people/${id}/heartbeat`, { body: {} })
        setTask(r.task)
        if (!r.task.mine) setLock({ msg: r.task.reviewer_name ? `This review is now with ${r.task.reviewer_name}. You can look, but no longer approve.` : 'This review was unassigned.', canTake: !r.task.active })
      } catch { /* offline: try again next beat */ }
    }, 30_000)
    return () => clearInterval(t)
  }, [task?.mine, id])

  const setV = (v: 'grid' | 'list') => { setView(v); try { localStorage.setItem('co-review-view', v) } catch { /* private mode */ } }
  if (base.error) return <Notice tone="error">{base.error.message}</Notice>
  if (!base.data) return <Skeleton className="h-64" />
  const { person, receipts, reviewers, me } = base.data as { person: any; receipts: any[]; reviewers: any[]; me: string }
  const own = person.id === me
  const canReview = !!task?.mine && !own
  const t = task ?? base.data.task

  const counts = { waiting: receipts.filter((r) => WAITING.has(r.status)).length, approved: receipts.filter((r) => r.status === 'Approved').length, rejected: receipts.filter((r) => r.status === 'Rejected').length, all: receipts.length }
  const rows = receipts.filter((r) => filter === 'all' || (filter === 'waiting' ? WAITING.has(r.status) : r.status.toLowerCase() === filter))
  const score = confScore(receipts)
  const byConf = (['high', 'medium', 'low'] as const).map((c) => ({ c, n: receipts.filter((r) => r.confidence === c).length }))
  const approvedValue = Object.entries(receipts.filter((r) => r.status === 'Approved' && r.total != null).reduce((m: Record<string, number>, r) => { m[r.currency ?? ''] = (m[r.currency ?? ''] ?? 0) + r.total; return m }, {})).sort((a, b) => b[1] - a[1])
  const refresh = () => { qc.invalidateQueries({ queryKey: [`/api/ocr/review/people/${id}`] }); qc.invalidateQueries({ queryKey: ['/api/ocr/review/people'] }) }
  const openAt = (r: any) => setOpen({ items: rows, index: rows.findIndex((x) => x.id === r.id) })

  return (
    <>
      <Link to="/f/ocr/review" className="link mb-4 inline-flex items-center gap-1 text-[13px]"><ArrowLeft aria-hidden className="h-3.5 w-3.5" />All people</Link>
      <PageHeader title={person.name} description={[person.job_title, person.department, person.email].filter(Boolean).join(' · ')}
        actions={<>
          <button className="btn-secondary" onClick={() => setAssign(true)} disabled={!!t?.active && !t?.mine}><UserPlus aria-hidden className="h-4 w-4" />Assign</button>
          <button className="btn-primary" disabled={!rows.length} onClick={() => setOpen({ items: rows, index: 0 })}><ScanText aria-hidden className="h-4 w-4" />{canReview ? 'Start reviewing' : 'Open receipts'}</button>
        </>}>
        <div className="mt-3"><TaskPill t={t} /></div>
      </PageHeader>

      {own && <div className="mb-5"><Notice tone="warning">These are your own receipts. Another finance person has to approve them.</Notice></div>}
      {lock && !own && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-warning/30 bg-warning-bg px-4 py-3 text-[13px] text-warning-ink">
          <Lock aria-hidden className="h-4 w-4 shrink-0" /><span className="flex-1">{lock.msg}</span>
          {lock.canTake && <button className="btn-secondary btn-sm" onClick={() => { if (confirm('Take over this review? The person it’s assigned to will see it has moved to you.')) begin(true) }}>Take over</button>}
          {!lock.canTake && <button className="btn-ghost btn-sm" onClick={() => begin()}>Try again</button>}
        </div>
      )}

      <div className="mb-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <StatGrid source={receipts} dateOf={(r) => r.created_at}>
          <StatCard label="Waiting for review" value={num(counts.waiting)} featured of={(r) => WAITING.has(r.status)} />
          <StatCard label="Approved" value={num(counts.approved)} of={(r) => r.status === 'Approved'} hint={approvedValue[0] ? `${amount(approvedValue[0][1], approvedValue[0][0] || null)} approved` : undefined} />
          <StatCard label="Rejected" value={num(counts.rejected)} of={(r) => r.status === 'Rejected'} />
          <StatCard label="Receipts scanned" value={num(counts.all)} of={() => true} />
        </StatGrid>
        <section className="co-rise mb-5 rounded-2xl bg-white p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-sans text-base font-medium text-ink-strong">Receipt confidence</h2>
              <p className="mt-1 text-[13px] text-ink-2">{scoreText(score)}</p>
            </div>
            <Gauge value={score} max={10} label="out of 10" size={112} />
          </div>
          <div className="mt-3 space-y-1.5">
            {byConf.map(({ c, n }) => (
              <div key={c} className="flex items-center gap-2 text-xs">
                <span className="w-14 capitalize text-ink-2">{c}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-[#E6ECEE]"><div className={`co-grow h-full rounded-full ${c === 'high' ? 'bg-primary' : c === 'medium' ? 'bg-secondary' : 'bg-coral'}`} style={{ width: `${receipts.length ? (n / receipts.length) * 100 : 0}%` }} /></div>
                <span className="tabular w-6 text-right text-ink-body">{n}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="seg" role="radiogroup" aria-label="Receipts to show">
          {([['waiting', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['all', 'All']] as [Filter, string][]).map(([k, l]) => (
            <button key={k} role="radio" aria-checked={filter === k} onClick={() => setFilter(k)}>{l} <span className="tabular text-ink-3">{counts[k]}</span></button>
          ))}
        </div>
        <span className="flex-1" />
        <div className="seg" role="radiogroup" aria-label="Layout">
          <button role="radio" aria-checked={view === 'grid'} onClick={() => setV('grid')} title="Grid"><LayoutGrid aria-hidden className="h-4 w-4" /><span className="sr-only">Grid</span></button>
          <button role="radio" aria-checked={view === 'list'} onClick={() => setV('list')} title="List"><List aria-hidden className="h-4 w-4" /><span className="sr-only">List</span></button>
        </div>
      </div>

      {!rows.length ? <div className="card"><EmptyState title={filter === 'waiting' ? 'All caught up' : 'Nothing here'} text={filter === 'waiting' ? `Every receipt from ${person.name} has been reviewed.` : 'No receipts match this filter.'} /></div>
        : view === 'grid' ? (
          <ul className="co-stagger grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
            {rows.map((r) => (
              <li key={r.id}>
                <button onClick={() => openAt(r)} className="card co-lift group flex w-full cursor-pointer flex-col overflow-hidden text-left">
                  <span className="relative block h-44 overflow-hidden bg-muted">
                    {r.has_crop ? <img src={`/api/ocr/receipts/${r.id}/crop`} alt="" loading="lazy" className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]" />
                      : <span className="flex h-full items-center justify-center text-ink-4"><FileText aria-hidden className="h-8 w-8" /></span>}
                    {r.confidence && <span className="absolute right-2 top-2"><Badge tone={CONF_TONE[r.confidence]}>{r.confidence}</Badge></span>}
                  </span>
                  <span className="block p-3">
                    <span className="block truncate text-[13px] font-medium text-ink-strong">{r.shop_name ?? 'Shop not found'}</span>
                    <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-ink-2"><span>{r.receipt_date ? date(r.receipt_date) : 'No date'}</span><span className="tabular font-medium text-ink">{amount(r.total, r.currency)}</span></span>
                    <span className="mt-2 block"><StatusBadge status={r.status === 'Extracted' ? 'Waiting' : r.status} /></span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <DataTable rows={rows} onRowClick={openAt} searchKeys={['shop_name', 'receipt_number', 'document']} exportName={`receipts-${person.name}`} columns={[
            { key: 'shop_name', header: 'Shop', className: 'font-medium', render: (r) => r.shop_name ?? <span className="text-ink-3">Not found</span> },
            { key: 'receipt_date', header: 'Date', render: (r) => date(r.receipt_date) },
            { key: 'total', header: 'Total', align: 'right', render: (r) => amount(r.total, r.currency) },
            { key: 'confidence', header: 'Confidence', render: (r) => r.confidence ? <Badge tone={CONF_TONE[r.confidence]}>{r.confidence}</Badge> : '—' },
            { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status === 'Extracted' ? 'Waiting' : r.status} /> },
            { key: 'reviewed_by_name', header: 'Reviewed by', render: (r) => r.reviewed_by_name ?? '—' },
            { key: 'document', header: 'File', render: (r) => <span className="text-ink-2">{r.document}{r.pages > 1 ? ` · p${r.page}` : ''}</span> },
          ]} />
        )}

      {open && <ReviewViewer items={open.items} start={open.index} person={person} canReview={canReview} lockMsg={own ? 'These are your own receipts.' : lock?.msg}
        onDecided={refresh} onClose={() => { setOpen(null); refresh() }} />}
      <AssignModal subject={assign ? person : null} reviewers={reviewers} me={me} current={t?.reviewer_id} onClose={() => setAssign(false)}
        onDone={async () => { setAssign(false); refresh(); const r = await api<any>(`/api/ocr/review/people/${id}`); setTask(r.task); if (!r.task.mine) setLock({ msg: r.task.reviewer_name ? `This review is assigned to ${r.task.reviewer_name}.` : 'This review is unassigned.', canTake: true }); else setLock(null) }} />
    </>
  )
}

// ================================================================== gallery viewer

const FIELDS: [string, string, 'text' | 'date' | 'time' | 'money'][] = [
  ['shop_name', 'Shop name', 'text'], ['receipt_date', 'Date', 'date'], ['receipt_time', 'Time', 'time'], ['currency', 'Currency', 'text'],
  ['total', 'Total', 'money'], ['amount_tendered', 'Tendered', 'money'], ['change_given', 'Change given', 'money'], ['payment_method', 'Payment', 'text'], ['receipt_number', 'Receipt no.', 'text'],
]

function ReviewViewer({ items: initial, start, person, canReview, lockMsg, onDecided, onClose }: {
  items: any[]; start: number; person: any; canReview: boolean; lockMsg?: string | null; onDecided: () => void; onClose: () => void
}) {
  const [items, setItems] = useState(initial)
  const [i, setI] = useState(Math.max(0, start))
  const [dir, setDir] = useState<'next' | 'prev'>('next')
  const [v, setV] = useState<any>(null)
  const [edited, setEdited] = useState(false)
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [sentFailed, setSentFailed] = useState(false)
  const [raw, setRaw] = useState(false)
  const snack = useSnack()
  const strip = useRef<HTMLDivElement>(null)
  const r = items[i]

  useEffect(() => { if (r) { setV({ ...r }); setEdited(false); setRejecting(false); setNote(r.review_note ?? ''); setSentFailed(false); setRaw(false) } }, [r?.id])
  useEffect(() => { strip.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }) }, [i])
  useEffect(() => { document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = '' } }, [])

  const go = useCallback((n: number) => { if (n < 0 || n >= items.length) return; setDir(n > i ? 'next' : 'prev'); setI(n); setDone(false) }, [i, items.length])
  // After a decision: the next receipt still waiting (after this one, then from the start).
  const nextWaiting = (list: any[], from: number) => {
    for (let k = 1; k <= list.length; k++) { const j = (from + k) % list.length; if (WAITING.has(list[j].status)) return j }
    return -1
  }

  const decide = async (action: 'approve' | 'reject' | 'reopen') => {
    if (!r || busy) return
    if (action === 'reject' && !note.trim()) { setRejecting(true); return }
    setBusy(true)
    try {
      const body: any = { action, note: action === 'reject' ? note : null, edited }
      if (edited) for (const [k] of FIELDS) body[k] = v[k] === '' ? null : v[k]
      const res = await api<any>(`/api/ocr/review/receipts/${r.id}`, { body })
      const list = items.map((x) => (x.id === r.id ? { ...x, ...res.receipt } : x))
      setItems(list)
      onDecided()
      if (action === 'reopen') { snack({ tone: 'success', message: 'Receipt moved back to waiting.' }); return }
      snack({ tone: 'success', message: action === 'approve' ? 'Approved.' : 'Rejected — the reason is saved with the receipt.' })
      const n = nextWaiting(list, i)
      if (n === -1) setDone(true)
      else { setDir('next'); setI(n) }
    } catch (e: any) {
      snack({ tone: 'error', message: e.message })
    } finally { setBusy(false) }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      const typing = el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
      if (e.key === 'Escape') { if (rejecting) setRejecting(false); else onClose(); return }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'ArrowRight') go(i + 1)
      else if (e.key === 'ArrowLeft') go(i - 1)
      else if ((e.key === 'a' || e.key === 'A') && canReview && WAITING.has(r?.status)) { e.preventDefault(); decide('approve') }
      else if ((e.key === 'r' || e.key === 'R') && canReview && WAITING.has(r?.status)) { e.preventDefault(); setRejecting(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!r || !v) return null
  const region: number[] | null = (() => { try { const x = JSON.parse(r.region ?? 'null'); return Array.isArray(x) && x.length === 4 ? x : null } catch { return null } })()
  const pageUrl = `/api/ocr/documents/${r.document_id}/pages/${r.page ?? 1}`
  const fileUrl = `/api/ocr/documents/${r.document_id}/file`
  const waiting = WAITING.has(r.status)
  const items_: any[] = (() => { try { return JSON.parse(r.items ?? '[]') ?? [] } catch { return [] } })()
  const set = (k: string, x: any) => { setV({ ...v, [k]: x }); setEdited(true) }
  const remaining = items.filter((x) => WAITING.has(x.status)).length

  // Portal: the page wrapper animates with a transform, which would trap a fixed overlay inside it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0B1D21] text-white" role="dialog" aria-modal="true" aria-label={`Review receipts for ${person.name}`}>
      {/* top bar */}
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-4 py-3">
        <button onClick={onClose} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white/10 hover:bg-white/20" aria-label="Close (Esc)"><X aria-hidden className="h-4 w-4" /></button>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{person.name} · receipt {i + 1} of {items.length}</p>
          <p className="truncate text-xs text-white/60">{r.document}{r.pages > 1 ? ` · page ${r.page}` : ''} · uploaded {dateTime(r.created_at)}</p>
        </div>
        <span className="flex-1" />
        <span className="hidden rounded-full bg-white/10 px-3 py-1 text-xs text-white/80 sm:inline">{remaining} waiting</span>
        {!canReview && <span className="inline-flex items-center gap-1.5 rounded-full bg-warning/20 px-3 py-1 text-xs text-[#F7D38B]"><Lock aria-hidden className="h-3 w-3" />View only</span>}
        <div className="flex gap-1.5">
          <button onClick={() => go(i - 1)} disabled={i === 0} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white/10 hover:bg-white/20 disabled:cursor-default disabled:opacity-30" aria-label="Previous (←)"><ChevronLeft aria-hidden className="h-5 w-5" /></button>
          <button onClick={() => go(i + 1)} disabled={i === items.length - 1} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white/10 hover:bg-white/20 disabled:cursor-default disabled:opacity-30" aria-label="Next (→)"><ChevronRight aria-hidden className="h-5 w-5" /></button>
        </div>
      </header>

      {done ? (
        <div className="co-rise flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/30"><CheckCircle2 aria-hidden className="h-8 w-8 text-primary-light" /></span>
          <h2 className="font-display text-2xl">All caught up</h2>
          <p className="max-w-sm text-sm text-white/70">Every receipt from {person.name} in this list has been reviewed.</p>
          <div className="flex gap-2"><button className="btn-secondary" onClick={() => setDone(false)}>Back to the last receipt</button><button className="btn-primary" onClick={onClose}>Finish</button></div>
        </div>
      ) : (
        <div key={r.id} className={`grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_380px] lg:overflow-hidden ${dir === 'next' ? 'co-slide-next' : 'co-slide-prev'}`}>
          {/* 1. what was sent */}
          <section className="flex min-h-[320px] flex-col overflow-hidden rounded-2xl bg-white/5">
            <h3 className="flex items-center justify-between px-4 py-2.5 text-xs font-medium uppercase tracking-wide text-white/60">Sent receipt<a href={fileUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 normal-case tracking-normal text-white/70 hover:text-white"><ExternalLink aria-hidden className="h-3 w-3" />Original</a></h3>
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-3">
              {sentFailed ? (
                <a href={fileUrl} target="_blank" rel="noreferrer" className="flex flex-col items-center gap-2 text-center text-sm text-white/70 hover:text-white"><FileText aria-hidden className="h-10 w-10" />Open the uploaded file{r.pages > 1 ? ` (page ${r.page})` : ''}</a>
              ) : (
                <div className="relative inline-block max-h-full">
                  <img src={pageUrl} alt={`Uploaded file, page ${r.page ?? 1}`} onError={() => setSentFailed(true)} className="block max-h-[calc(100vh-220px)] w-auto max-w-full rounded-lg bg-white object-contain" />
                  {region && <span aria-hidden className="pointer-events-none absolute rounded-md border-2 border-secondary shadow-[0_0_0_9999px_rgba(11,29,33,.45)]"
                    style={{ left: `${region[0] * 100}%`, top: `${region[1] * 100}%`, width: `${(region[2] - region[0]) * 100}%`, height: `${(region[3] - region[1]) * 100}%` }} />}
                </div>
              )}
            </div>
            {region && <p className="px-4 pb-2.5 text-[11px] text-white/50">The highlighted part is this receipt.</p>}
          </section>

          {/* 2. what the scanner processed */}
          <section className="flex min-h-[320px] flex-col overflow-hidden rounded-2xl bg-white/5">
            <h3 className="px-4 py-2.5 text-xs font-medium uppercase tracking-wide text-white/60">Processed receipt</h3>
            <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto p-3">
              {r.has_crop ? <img src={`/api/ocr/receipts/${r.id}/crop`} alt="Receipt as cut out and cleaned up for reading" className="w-auto max-w-full rounded-lg bg-white" />
                : <div className="m-auto flex max-w-xs flex-col items-center gap-2 text-center text-sm text-white/60"><ImageOff aria-hidden className="h-10 w-10" />This receipt was scanned before cut-outs were kept. Reading the file again creates one.</div>}
            </div>
            <div className="border-t border-white/10 px-4 py-2">
              <button className="text-xs text-white/70 hover:text-white" onClick={() => setRaw(!raw)} aria-expanded={raw}>{raw ? 'Hide' : 'Show'} the text the scanner read</button>
              {raw && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-white/80">{r.raw_text ?? '—'}</pre>}
            </div>
          </section>

          {/* 3. extracted data + decision */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl bg-white text-ink">
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
              <h3 className="text-sm font-semibold text-ink-strong">Extracted data</h3>
              <div className="flex items-center gap-2">
                {r.confidence && <Badge tone={CONF_TONE[r.confidence]}>{r.confidence} confidence</Badge>}
                <StatusBadge status={r.status === 'Extracted' ? 'Waiting' : r.status} />
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
              {r.notes && <p className="flex items-start gap-2 rounded-xl bg-warning-bg px-3 py-2 text-xs text-warning-ink"><AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />{r.notes}</p>}
              {!canReview && lockMsg && <p className="flex items-start gap-2 rounded-xl bg-bg px-3 py-2 text-xs text-ink-2"><Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />{lockMsg}</p>}
              <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                {FIELDS.map(([k, label, type]) => {
                  const Icon = k === 'shop_name' ? Store : k === 'receipt_date' ? Calendar : k === 'receipt_time' ? Clock : k === 'receipt_number' ? Hash : null
                  const missing = (k === 'total' || k === 'shop_name' || k === 'receipt_date') && (v[k] === null || v[k] === undefined || v[k] === '')
                  return (
                    <label key={k} className={k === 'shop_name' ? 'col-span-2' : ''}>
                      <span className="mb-1 flex items-center gap-1 text-[11px] text-ink-2">{Icon && <Icon aria-hidden className="h-3 w-3" />}{label}{missing && <span className="text-error">· missing</span>}</span>
                      <input className={`input h-9 text-[13px] ${k === 'total' ? 'font-semibold' : ''} ${missing ? 'border-error/50' : ''} ${type === 'money' ? 'tabular' : ''} ${k === 'currency' ? 'uppercase' : ''}`}
                        type={type === 'money' ? 'number' : type} step={type === 'money' ? '0.01' : undefined} min={type === 'money' ? '0' : undefined} maxLength={k === 'currency' ? 3 : undefined}
                        disabled={!canReview || !waiting} value={v[k] ?? ''}
                        onChange={(e) => set(k, type === 'money' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)} />
                    </label>
                  )
                })}
              </div>
              {edited && <p className="flex items-center gap-1.5 text-xs text-primary-deep"><Pencil aria-hidden className="h-3 w-3" />Your corrections are saved when you approve or reject.</p>}
              {items_.length > 0 && (
                <details className="rounded-xl bg-bg px-3 py-2 text-[13px]">
                  <summary className="cursor-pointer text-xs text-ink-2">{items_.length} line item{items_.length === 1 ? '' : 's'}</summary>
                  <table className="mt-2 w-full"><tbody>{items_.map((it, k) => <tr key={k} className="border-t border-line"><td className="py-1 pr-2">{it.description}</td><td className="tabular py-1 text-right">{amount(it.amount)}</td></tr>)}</tbody></table>
                </details>
              )}
              {!waiting && (
                <p className="rounded-xl bg-bg px-3 py-2 text-xs text-ink-2">
                  {r.status} by {r.reviewed_by_name ?? 'finance'}{r.reviewed_at ? ` · ${dateTime(r.reviewed_at)}` : ''}{r.review_note ? <><br /><span className="text-ink">“{r.review_note}”</span></> : null}
                </p>
              )}
              {rejecting && waiting && (
                <div className="co-rise">
                  <label className="mb-1 block text-[11px] text-ink-2" htmlFor="reject-note">Why is it rejected? The person sees this.</label>
                  <textarea id="reject-note" autoFocus rows={2} className="input min-h-0 py-2 text-[13px]" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Not a business expense / receipt is unreadable / duplicate" />
                </div>
              )}
            </div>
            <div className="border-t border-line px-4 py-3">
              {canReview && waiting ? (
                <div className="flex gap-2">
                  {rejecting
                    ? <><button className="btn-secondary flex-1" onClick={() => setRejecting(false)}>Cancel</button><button className="btn flex-1 bg-error text-white hover:bg-error/90" disabled={busy || !note.trim()} onClick={() => decide('reject')}><XCircle aria-hidden className="h-4 w-4" />Reject &amp; next</button></>
                    : <><button className="btn-secondary" disabled={busy} onClick={() => setRejecting(true)} title="Reject (R)"><XCircle aria-hidden className="h-4 w-4" />Reject</button>
                      <button className="btn-primary flex-1" disabled={busy} onClick={() => decide('approve')} title="Approve (A)"><Check aria-hidden className="h-4 w-4" />Approve &amp; next</button></>}
                </div>
              ) : canReview ? (
                <button className="btn-secondary w-full" disabled={busy} onClick={() => decide('reopen')}><RotateCcw aria-hidden className="h-4 w-4" />Move back to waiting</button>
              ) : <p className="text-center text-xs text-ink-3">Viewing only — approving needs the review assigned to you.</p>}
              <p className="mt-2 hidden text-center text-[11px] text-ink-3 lg:block">Keys: A approve · R reject · ← → move · Esc close</p>
            </div>
          </section>
        </div>
      )}

      {/* filmstrip */}
      <div ref={strip} className="flex gap-2 overflow-x-auto border-t border-white/10 px-3 py-2.5" role="list" aria-label="Receipts">
        {items.map((x, k) => (
          <button key={x.id} role="listitem" aria-current={k === i ? 'true' : undefined} onClick={() => go(k)} title={`${x.shop_name ?? 'Receipt'} · ${amount(x.total, x.currency)}`}
            className={`relative h-16 w-12 shrink-0 cursor-pointer overflow-hidden rounded-lg border-2 bg-white/10 transition ${k === i ? 'border-secondary' : 'border-transparent opacity-60 hover:opacity-100'}`}>
            {x.has_crop ? <img src={`/api/ocr/receipts/${x.id}/crop`} alt="" loading="lazy" className="h-full w-full object-cover object-top" /> : <span className="flex h-full items-center justify-center text-xs">{k + 1}</span>}
            <span aria-hidden className={`absolute bottom-1 right-1 h-2 w-2 rounded-full ring-2 ring-[#0B1D21] ${x.status === 'Approved' ? 'bg-success' : x.status === 'Rejected' ? 'bg-error' : 'bg-white/60'}`} />
          </button>
        ))}
      </div>
    </div>,
    document.body,
  )
}

