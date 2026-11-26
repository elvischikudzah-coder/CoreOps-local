// Finance receipt review: pick a person, see their scanned receipts (grid or list), open one
// and compare the uploaded file, the processed cut-out and the extracted values side by side.
// Approve (or reject) and the viewer slides to the next receipt, like a photo gallery.
// One finance person reviews a given person at a time: the review task shows who holds it.
import { LogoSpin } from '@/shared/components/logo'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowLeft, Calendar, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, ExternalLink, FileText, Hash, ImageOff,
  LayoutGrid, List, Loader2, Lock, Pencil, RotateCcw, Save, ScanText, Search, Store, UserPlus, X, XCircle, ZoomIn, ZoomOut, Layers, PenLine, History,
} from 'lucide-react'
import { api } from '@/shared/lib/api'
import { UserAvatar } from '@/shared/components/avatar'
import { Badge, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, StatCard, StatGrid, StatusBadge, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { date, dateTime, dmy, num } from '@/shared/lib/format'
import { Gauge, Progress } from '@/shared/components/charts'
import { DmyInput, Select } from '@/shared/components/pickers'
import { CategoryPicker } from '@/shared/components/category'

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
        <Select id={id} className="input" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Nobody (anyone can start it)</option>
          {options.map((r) => <option key={r.id} value={r.id}>{r.name}{r.id === me ? ' (you)' : ''}</option>)}
        </Select>
      )}</Field>
      {options.length <= 1 && <p className="mt-3 text-xs text-ink-3">Only finance people with “Receipt review” access are listed. Company Admin can give it to more people in Module access.</p>}
    </Modal>
  )
}

// ================================================================== people

export function ReviewPeople() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useApi<any>('/api/ocr/review/people')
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
          <StatCard label="Waiting for review" value={num(all.pending)} hint={`${num(people.filter((p) => p.pending > 0).length)} people`} />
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
                    <UserAvatar id={p.id} name={p.name} avatar={p.avatar} head={p.is_head} size={42} />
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
      {!error && !isLoading && <p className="mt-3 text-xs text-ink-3">Updates live. Someone counts as “reviewing now” while their review screen is open.</p>}
      <AssignModal subject={assign} reviewers={data?.reviewers ?? []} me={data?.me} current={assign?.reviewer_id} onClose={() => setAssign(null)} onDone={() => { setAssign(null); qc.invalidateQueries({ queryKey: ['/api/ocr/review/people'] }); refetch() }} />
    </>
  )
}

// ================================================================== one person

type Filter = 'waiting' | 'low' | 'approved' | 'rejected' | 'all'
const monthKey = (r: any) => String(r.receipt_date ?? r.claim_date ?? r.created_at ?? '').slice(0, 7)
const monthLabel = (k: string) => {
  const [y, m] = k.split('-').map(Number)
  return y && m ? new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : 'No date'
}
const sumLabel = (rows: any[]) => Object.entries(rows.reduce((m: Record<string, number>, r) => { if (r.total != null) m[r.currency ?? ''] = (m[r.currency ?? ''] ?? 0) + Number(r.total); return m }, {}))
  .map(([c, v]) => amount(v as number, c || null)).join(' · ')

/** A person's receipts. `from` = where Finance came from (Receipt review, or Expenses → By employee). */
export function ReviewPerson({ id, from = 'review' }: { id: string; from?: 'review' | 'employees' }) {
  const qc = useQueryClient()
  const base = useApi<any>(`/api/ocr/review/people/${id}`)
  const [task, setTask] = useState<any>(null)
  const [lock, setLock] = useState<{ msg: string; canTake: boolean } | null>(null)
  const [filter, setFilter] = useState<Filter>(from === 'review' ? 'waiting' : 'all')
  const [view, setView] = useState<'grid' | 'list'>(() => { try { return (localStorage.getItem('co-review-view') as any) || 'grid' } catch { return 'grid' } })
  const [open, setOpen] = useState<{ items: any[]; index: number } | null>(null)
  const [assign, setAssign] = useState(false)
  const snack = useSnack()
  const holding = useRef(false)

  /** Takes the review (when free or already ours). Returns whether we hold it. */
  const begin = useCallback(async (take_over = false) => {
    try {
      const r = await api<any>(`/api/ocr/review/people/${id}/start`, { body: { take_over } })
      setTask(r.task); setLock(null); holding.current = !!r.task.mine
      if (take_over) snack({ tone: 'success', message: 'You took over this review.' })
      return !!r.task.mine
    } catch (e: any) {
      setLock({ msg: e.message, canTake: e.status === 409 && /Take it over/.test(e.message) })
      return false
    }
  }, [id, snack])
  const leave = useCallback(() => {
    if (!holding.current) return
    holding.current = false
    api(`/api/ocr/review/people/${id}/leave`, { body: {} }).catch(() => {})
    setTask((t: any) => (t ? { ...t, active: false } : t))
  }, [id])

  // Leaving the page (or closing the tab) lets the review go: still assigned, no longer "reviewing now".
  useEffect(() => {
    const bye = () => { if (holding.current) try { fetch(`/api/ocr/review/people/${id}/leave`, { method: 'POST', credentials: 'same-origin', keepalive: true }) } catch { /* closing */ } }
    window.addEventListener('pagehide', bye)
    return () => { window.removeEventListener('pagehide', bye); leave() }
  }, [id, leave])

  // Heartbeat while the viewer is open and holds the review; if it was handed to someone else, go read-only.
  useEffect(() => {
    if (!open || !task?.mine) return
    const t = setInterval(async () => {
      try {
        const r = await api<any>(`/api/ocr/review/people/${id}/heartbeat`, { body: {} })
        setTask(r.task)
        if (!r.task.mine) { holding.current = false; setLock({ msg: r.task.reviewer_name ? `This review is now with ${r.task.reviewer_name}. You can look, but no longer approve.` : 'This review was unassigned.', canTake: !r.task.active }) }
      } catch { /* offline: try again next beat */ }
    }, 30_000)
    return () => clearInterval(t)
  }, [open, task?.mine, id])

  const setV = (v: 'grid' | 'list') => { setView(v); try { localStorage.setItem('co-review-view', v) } catch { /* private mode */ } }
  if (base.error) return <Notice tone="error">{base.error.message}</Notice>
  if (!base.data) return <Skeleton className="h-64" />
  const { person, receipts, files = [], reviewers, me, can_review, may_review_own } = base.data as { person: any; receipts: any[]; files: any[]; reviewers: any[]; me: string; can_review: boolean; may_review_own: boolean }
  const own = person.id === me
  const t = task ?? base.data.task
  // Own receipts: only when nobody else can review (a one-person finance team).
  const allowed = can_review && (!own || may_review_own)
  const canReview = !!task?.mine && allowed

  const isLow = (r: any) => WAITING.has(r.status) && (r.confidence === 'low' || r.total == null || !r.receipt_date)
  const counts = { waiting: receipts.filter((r) => WAITING.has(r.status)).length, low: receipts.filter(isLow).length, approved: receipts.filter((r) => r.status === 'Approved').length, rejected: receipts.filter((r) => r.status === 'Rejected').length, all: receipts.length }
  const rows = receipts.filter((r) => filter === 'all' || (filter === 'waiting' ? WAITING.has(r.status) : filter === 'low' ? isLow(r) : r.status.toLowerCase() === filter))
  // Grouped by month (receipt date; else the claim date; else when it was uploaded), newest first.
  const groups = Object.entries(rows.reduce((m: Record<string, any[]>, r) => { (m[monthKey(r)] ??= []).push(r); return m }, {})).sort((a, b) => b[0].localeCompare(a[0]))
  const ordered = groups.flatMap(([, g]) => g)
  const score = confScore(receipts)
  const byConf = (['high', 'medium', 'low'] as const).map((c) => ({ c, n: receipts.filter((r) => r.confidence === c).length }))
  const approvedValue = Object.entries(receipts.filter((r) => r.status === 'Approved' && r.total != null).reduce((m: Record<string, number>, r) => { m[r.currency ?? ''] = (m[r.currency ?? ''] ?? 0) + r.total; return m }, {})).sort((a, b) => b[1] - a[1])
  const refresh = () => { qc.invalidateQueries({ queryKey: [`/api/ocr/review/people/${id}`] }); qc.invalidateQueries({ queryKey: ['/api/ocr/review/people'] }) }

  // Opening a receipt starts the review (takes the lock) when this person may review.
  const openList = async (list: any[], index: number) => {
    if (allowed && !task?.mine) await begin()
    setOpen({ items: list, index })
  }
  const openAt = (r: any) => openList(ordered, ordered.findIndex((x) => x.id === r.id))
  const typeIn = async (f: any) => {
    if (!(await begin())) return
    try {
      const r = await api<any>(`/api/ocr/review/documents/${f.id}/manual`, { body: {} })
      refresh()
      setOpen({ items: [r.receipt], index: 0 })
    } catch (e: any) { snack({ tone: 'error', message: e.message }) }
  }
  const backTo = from === 'review' ? { to: '/f/ocr/review', label: 'All people' } : { to: '/f/expenses/by-employee', label: 'All employees' }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3 text-[13px]">
        <Link to={backTo.to} className="link inline-flex items-center gap-1"><ArrowLeft aria-hidden className="h-3.5 w-3.5" />{backTo.label}</Link>
        {from === 'employees' && person.department && person.department_id && <Link to={`/f/expenses/by-department/${person.department_id}`} className="link">{person.department} department</Link>}
      </div>
      <div className="mb-3"><UserAvatar id={person.id} name={person.name} avatar={person.avatar} head={person.is_head} size={56} /></div>
      <PageHeader title={person.name} description={[person.is_head ? 'Head of department' : null, person.job_title, person.department, person.email].filter(Boolean).join(' · ')}
        actions={<>
          {can_review && <button className="btn-secondary" onClick={() => setAssign(true)} disabled={!!t?.active && !t?.mine}><UserPlus aria-hidden className="h-4 w-4" />Assign</button>}
          <button className="btn-primary" disabled={!ordered.length} onClick={() => openList(ordered, 0)}><ScanText aria-hidden className="h-4 w-4" />{allowed ? 'Start reviewing' : 'Open receipts'}</button>
        </>}>
        {can_review && <div className="mt-3"><TaskPill t={t} /></div>}
      </PageHeader>

      {own && <div className="mb-5"><Notice tone="warning">{may_review_own ? 'These are your own receipts. You’re the only receipt reviewer, so you can correct and approve them — they’re recorded as self-approved. Once a colleague has review access, they approve your receipts instead.' : 'These are your own receipts. Another finance person has to approve them.'}</Notice></div>}
      {!can_review && <div className="mb-5"><Notice>You can look at these receipts. Approving them needs “Receipt review” access.</Notice></div>}
      {lock && !own && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-warning/30 bg-warning-bg px-4 py-3 text-[13px] text-warning-ink">
          <Lock aria-hidden className="h-4 w-4 shrink-0" /><span className="flex-1">{lock.msg}</span>
          {lock.canTake && <button className="btn-secondary btn-sm" onClick={() => { if (confirm('Take over this review? The person it’s assigned to will see it has moved to you.')) begin(true) }}>Take over</button>}
          {!lock.canTake && <button className="btn-ghost btn-sm" onClick={() => begin()}>Try again</button>}
        </div>
      )}

      <div className="mb-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <StatGrid source={receipts} dateOf={(r) => r.created_at}>
          <StatCard label="Waiting for review" active={filter === 'waiting'} onClick={() => setFilter('waiting')} value={num(counts.waiting)} of={(r) => WAITING.has(r.status)} />
          <StatCard label="Approved" active={filter === 'approved'} onClick={() => setFilter('approved')} value={num(counts.approved)} of={(r) => r.status === 'Approved'} hint={approvedValue[0] ? `${amount(approvedValue[0][1], approvedValue[0][0] || null)} approved` : undefined} />
          <StatCard label="Rejected" active={filter === 'rejected'} onClick={() => setFilter('rejected')} value={num(counts.rejected)} of={(r) => r.status === 'Rejected'} />
          <StatCard label="Receipts" active={filter === 'all'} onClick={() => setFilter('all')} value={num(counts.all)} of={() => true} hint={files.length ? `${files.length} file${files.length === 1 ? '' : 's'} not read yet` : undefined} />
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
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-line"><div className={`co-grow h-full rounded-full ${c === 'high' ? 'bg-primary' : c === 'medium' ? 'bg-secondary' : 'bg-coral'}`} style={{ width: `${receipts.length ? (n / receipts.length) * 100 : 0}%` }} /></div>
                <span className="tabular w-6 text-right text-ink-body">{n}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="seg" role="radiogroup" aria-label="Receipts to show">
          {([['waiting', 'Waiting'], ['low', 'Low confidence'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['all', 'All']] as [Filter, string][]).map(([k, l]) => (
            <button key={k} role="radio" aria-checked={filter === k} onClick={() => setFilter(k)}>{l} <span className="tabular text-ink-3">{counts[k]}</span></button>
          ))}
        </div>
        <span className="flex-1" />
        <div className="seg" role="radiogroup" aria-label="Layout">
          <button role="radio" aria-checked={view === 'grid'} onClick={() => setV('grid')} title="Grid"><LayoutGrid aria-hidden className="h-4 w-4" /><span className="sr-only">Grid</span></button>
          <button role="radio" aria-checked={view === 'list'} onClick={() => setV('list')} title="List"><List aria-hidden className="h-4 w-4" /><span className="sr-only">List</span></button>
        </div>
      </div>

      {files.length > 0 && (
        <section className="co-rise mb-6">
          <h2 className="mb-1 text-sm font-semibold text-ink-strong">Files with no receipt read</h2>
          <p className="mb-3 text-xs text-ink-2">The scanner is still reading these, or couldn’t find a receipt in them. Open the file and type the values in.</p>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {files.map((f) => {
              const reading = f.status === 'Queued' || f.status === 'Processing'
              return (
                <li key={f.id} className="card flex items-start gap-3 p-4">
                  <span className="chip bg-bg text-ink-body">{reading ? <LogoSpin className="h-4 w-4" /> : <FileText aria-hidden className="h-4 w-4" />}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-ink-strong">{f.original_name}</p>
                    <p className="mt-0.5 text-xs text-ink-2">{dateTime(f.created_at)}{f.claim_ref ? ` · claim ${f.claim_ref}` : ''}</p>
                    {f.claim_ref && <p className="mt-0.5 text-xs text-ink-2">Claimed {amount(f.claim_amount, f.claim_currency)} at {f.claim_merchant}</p>}
                    <p className="mt-1 text-xs text-ink-3">{reading ? 'Being read…' : f.error ?? 'No receipt found in this file.'}</p>
                    <div className="mt-2 flex gap-2">
                      <a className="btn-ghost btn-sm" href={`/api/ocr/documents/${f.id}/file`} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="h-3.5 w-3.5" />Open</a>
                      {allowed && !reading && <button className="btn-secondary btn-sm" onClick={() => typeIn(f)}><Pencil aria-hidden className="h-3.5 w-3.5" />Type it in</button>}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {!ordered.length ? <div className="card"><EmptyState title={filter === 'waiting' || filter === 'low' ? 'All caught up' : 'Nothing here'} text={filter === 'waiting' ? `Every receipt from ${person.name} has been reviewed.` : receipts.length ? 'No receipts match this filter.' : `${person.name} has no receipts yet.`} /></div>
        : groups.map(([k, g]) => (
          <section key={k} className="co-rise mb-6">
            <header className="mb-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-line pb-2">
              <h2 className="font-display text-lg text-ink-strong">{monthLabel(k)}</h2>
              <p className="text-xs text-ink-2">{g.length} receipt{g.length === 1 ? '' : 's'}{sumLabel(g) ? ` · ${sumLabel(g)}` : ''} · {g.filter((r) => WAITING.has(r.status)).length} waiting</p>
            </header>
            {view === 'grid' ? (
              <ul className="co-stagger grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
                {g.map((r) => (
                  <li key={r.id}>
                    <button onClick={() => openAt(r)} className="card co-lift group flex w-full cursor-pointer flex-col overflow-hidden text-left">
                      <span className="relative block h-44 overflow-hidden bg-muted">
                        {r.has_crop ? <img src={`/api/ocr/receipts/${r.id}/crop`} alt="" loading="lazy" className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]" />
                          : <span className="flex h-full items-center justify-center text-ink-4"><FileText aria-hidden className="h-8 w-8" /></span>}
                        {r.confidence && <span className="absolute right-2 top-2"><Badge tone={CONF_TONE[r.confidence]}>{r.confidence}</Badge></span>}
                        {r.claim_ref && <span className="absolute left-2 top-2 rounded-md bg-white/90 px-1.5 py-0.5 text-[10px] font-medium text-ink-body">{r.claim_ref}</span>}
                      </span>
                      <span className="block p-3">
                        <span className="block truncate text-[13px] font-medium text-ink-strong">{r.shop_name ?? r.claim_merchant ?? 'Shop not found'}</span>
                        <span className="mt-0.5 flex items-center justify-between gap-2 text-xs text-ink-2"><span>{r.receipt_date ? dmy(r.receipt_date) : 'No date'}</span><span className="tabular font-medium text-ink">{amount(r.total, r.currency)}</span></span>
                        <span className="mt-2 block"><StatusBadge status={r.status === 'Extracted' ? 'Waiting' : r.status} /></span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="overflow-x-auto rounded-2xl bg-white">
                <table className="w-full min-w-[640px] border-separate border-spacing-0 text-left text-[13px]">
                  <thead><tr>{['Shop', 'Date', 'Total', 'Claimed', 'Confidence', 'Status', 'File'].map((h, i) => <th key={h} className={`bg-bg px-3 py-2.5 text-xs font-normal text-ink-2 first:rounded-l-xl last:rounded-r-xl ${i === 2 || i === 3 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                  <tbody>{g.map((r) => {
                    const off = r.claim_amount != null && r.total != null && Math.abs(r.claim_amount - r.total) > 0.009
                    return (
                      <tr key={r.id} onClick={() => openAt(r)} className="cursor-pointer text-ink-body hover:bg-bg/60">
                        <td className="border-b border-line px-3 py-2.5 font-medium text-ink">{r.shop_name ?? r.claim_merchant ?? <span className="text-ink-3">Not found</span>}</td>
                        <td className="border-b border-line px-3 py-2.5">{dmy(r.receipt_date)}</td>
                        <td className="tabular border-b border-line px-3 py-2.5 text-right">{amount(r.total, r.currency)}</td>
                        <td className={`tabular border-b border-line px-3 py-2.5 text-right ${off ? 'font-medium text-error' : ''}`} title={off ? 'Claimed amount differs from the receipt' : undefined}>{r.claim_ref ? amount(r.claim_amount, r.claim_currency) : '—'}</td>
                        <td className="border-b border-line px-3 py-2.5">{r.confidence ? <Badge tone={CONF_TONE[r.confidence]}>{r.confidence}</Badge> : '—'}</td>
                        <td className="border-b border-line px-3 py-2.5"><StatusBadge status={r.status === 'Extracted' ? 'Waiting' : r.status} /></td>
                        <td className="border-b border-line px-3 py-2.5 text-ink-2">{r.document}{r.pages > 1 ? ` · p${r.page}` : ''}</td>
                      </tr>
                    )
                  })}</tbody>
                </table>
              </div>
            )}
          </section>
        ))}

      {open && <ReviewViewer items={open.items} start={open.index} person={person} canReview={canReview} lockMsg={!can_review ? 'Approving needs “Receipt review” access.' : own && !may_review_own ? 'These are your own receipts — a colleague has to approve them.' : lock?.msg}
        onDecided={refresh} onClose={() => { setOpen(null); leave(); refresh() }} />}
      {can_review && <AssignModal subject={assign ? person : null} reviewers={reviewers} me={me} current={t?.reviewer_id} onClose={() => setAssign(false)}
        onDone={async () => { setAssign(false); refresh(); const r = await api<any>(`/api/ocr/review/people/${id}`); setTask(r.task); holding.current = false; if (!r.task.mine && r.task.reviewer_id) setLock({ msg: `This review is assigned to ${r.task.reviewer_name}.`, canTake: true }); else setLock(null) }} />}
    </>
  )
}

// ================================================================== gallery viewer

// Per-field evidence from the hybrid reader (Tesseract for print, TrOCR for handwriting, the
// phone's ML Kit, or a rule like subtotal + VAT): confidence, engine, status and where it was read.
const FIELD_KEY: Record<string, string> = { shop_name: 'shop', receipt_date: 'date', receipt_time: 'time', currency: 'currency', total: 'total', receipt_number: 'number' }
const ENGINE: Record<string, string> = { tesseract: 'Printed text', trocr: 'Handwriting', 'tesseract+trocr': 'Print + handwriting agree', phone: 'Phone (ML Kit)', rules: 'Worked out', person: 'Typed in' }
const STATUS_TONE: Record<string, string> = {
  read: 'bg-success-bg text-success-ink', check: 'bg-warning-bg text-warning-ink', conflict: 'bg-error-bg text-error-ink',
  verified: 'bg-primary-tint text-primary-deep', corrected: 'bg-primary-tint text-primary-deep',
}
const STATUS_TEXT: Record<string, string> = { read: 'Read', check: 'Check', conflict: 'Engines disagree', verified: 'Verified', corrected: 'Corrected' }
function FieldEvidence({ f, onFocus }: { f: any; onFocus?: () => void }) {
  if (!f) return null
  const lvl = f.level === 'high' ? 'text-success-ink' : f.level === 'medium' ? 'text-warning-ink' : 'text-error-ink'
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1 text-[10.5px] leading-none" title={f.note ?? undefined}>
      <span className={`rounded-full px-1.5 py-0.5 font-medium ${STATUS_TONE[f.status] ?? 'bg-bg text-ink-2'}`}>{STATUS_TEXT[f.status] ?? f.status}</span>
      {f.confidence != null && <span className={`tabular font-medium ${lvl}`}>{Math.round(f.confidence)}%</span>}
      <button type="button" onClick={onFocus} disabled={!f.box} className="cursor-pointer text-ink-3 hover:text-primary disabled:cursor-default disabled:hover:text-ink-3">{ENGINE[f.engine] ?? f.engine}{f.variant && f.variant !== 'enhanced' ? ` · ${f.variant.replace('opencv-', '')}` : ''}</button>
      {f.note && <span className="w-full pt-0.5 text-ink-3">{f.note}</span>}
    </span>
  )
}

function FieldHistory({ id }: { id: string }) {
  const { data } = useApi<any>(`/api/ocr/receipts/${id}/history`)
  const rows: any[] = data?.items ?? []
  if (!rows.length) return null
  return (
    <details className="rounded-xl bg-bg px-3 py-2 text-[12px]">
      <summary className="flex cursor-pointer items-center gap-1.5 text-xs text-ink-2"><History aria-hidden className="h-3 w-3" />Checked and corrected ({rows.length})</summary>
      <ul className="mt-2 space-y-1.5">
        {rows.map((h, k) => (
          <li key={k} className="flex flex-wrap gap-x-1.5 border-t border-line pt-1.5 text-ink-body">
            <span className="font-medium capitalize text-ink-strong">{h.field}</span>
            {h.action === 'corrected' ? <span>{h.old_value ?? '—'} → <b>{h.new_value ?? '—'}</b></span> : <span>verified{h.new_value ? ` (${h.new_value})` : ''}</span>}
            <span className="text-ink-3">· {h.by_name ?? 'someone'} · {dateTime(h.created_at)}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}

const FIELDS: [string, string, 'text' | 'date' | 'time' | 'money'][] = [
  ['shop_name', 'Shop name', 'text'], ['receipt_date', 'Date', 'date'], ['receipt_time', 'Time', 'time'], ['currency', 'Currency', 'text'],
  ['total', 'Total', 'money'], ['amount_tendered', 'Tendered', 'money'], ['change_given', 'Change given', 'money'], ['payment_method', 'Payment', 'text'], ['receipt_number', 'Receipt no.', 'text'],
]

export function ReviewViewer({ items: initial, start, person, canReview: canReviewIn, lockMsg, onDecided, onClose, mode = 'finance' }: {
  items: any[]; start: number; person: any; canReview: boolean; lockMsg?: string | null; onDecided: () => void; onClose: () => void
  /** finance: approve / reject. self: the uploader checks, corrects and confirms their own receipts. */
  mode?: 'finance' | 'self'
}) {
  const self = mode === 'self'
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
  const [showRegions, setShowRegions] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [focusBox, setFocusBox] = useState<number[] | null>(null)
  const [rereading, setRereading] = useState(false)
  const snack = useSnack()
  const strip = useRef<HTMLDivElement>(null)
  const r = items[i]
  // Self-check: anything Finance hasn't approved or rejected can still be corrected.
  const canReview = self ? !!r && !['Approved', 'Rejected'].includes(r.status) : canReviewIn
  const isWaiting = (x: any) => (self ? x.status === 'Extracted' : WAITING.has(x.status))

  useEffect(() => { if (r) { setV({ ...r }); setEdited(false); setRejecting(false); setNote(r.review_note ?? ''); setSentFailed(false); setRaw(false) } }, [r?.id])
  useEffect(() => { strip.current?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }) }, [i])
  useEffect(() => { document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = '' } }, [])

  const go = useCallback((n: number) => { if (n < 0 || n >= items.length) return; setDir(n > i ? 'next' : 'prev'); setI(n); setDone(false) }, [i, items.length])
  // After a decision: the next receipt still waiting (after this one, then from the start).
  const nextWaiting = (list: any[], from: number) => {
    for (let k = 1; k <= list.length; k++) { const j = (from + k) % list.length; if (isWaiting(list[j])) return j }
    return -1
  }

  // Self-check: save corrections (keeps it "to check") or confirm (and move to the next one).
  const selfSave = async (confirm: boolean) => {
    if (!r || busy) return
    setBusy(true)
    try {
      const body: any = { confirm }
      for (const [k] of FIELDS) body[k] = v[k] === '' ? null : v[k]
      body.category = v.category || null
      await api(`/api/ocr/receipts/${r.id}`, { method: 'PUT', body })
      const updated = { ...r, ...body, status: confirm ? 'Confirmed' : 'Extracted' }
      const list = items.map((x) => (x.id === r.id ? updated : x))
      setItems(list)
      setV({ ...updated }); setEdited(false)
      onDecided()
      if (!confirm) { snack({ tone: 'success', message: 'Saved. It stays in your list to check.' }); return }
      snack({ tone: 'success', message: 'Confirmed.' })
      const n = nextWaiting(list, i)
      if (n === -1) setDone(true)
      else { setDir('next'); setI(n) }
    } catch (e: any) {
      snack({ tone: 'error', message: e.message })
    } finally { setBusy(false) }
  }

  const decide = async (action: 'approve' | 'reject' | 'reopen' | 'save') => {
    if (self) { if (action === 'save') selfSave(false); else if (action === 'approve') selfSave(true); return }
    if (!r || busy) return
    if (action === 'reject' && !note.trim()) { setRejecting(true); return }
    setBusy(true)
    try {
      const body: any = { action, note: action === 'reject' ? note : null, edited }
      if (edited) { for (const [k] of FIELDS) body[k] = v[k] === '' ? null : v[k]; body.category = v.category || null }
      const res = await api<any>(`/api/ocr/review/receipts/${r.id}`, { body })
      const list = items.map((x) => (x.id === r.id ? { ...x, ...res.receipt } : x))
      setItems(list)
      onDecided()
      if (action === 'reopen') { snack({ tone: 'success', message: 'Receipt moved back to waiting.' }); return }
      if (action === 'save') { setV({ ...res.receipt }); setEdited(false); snack({ tone: 'success', message: 'Corrections saved. The receipt is still waiting for approval.' }); return }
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
      else if (self && (e.key === 'c' || e.key === 'C' || e.key === 'Enter') && canReview) { e.preventDefault(); selfSave(true) }
      else if (!self && (e.key === 'a' || e.key === 'A') && canReview && WAITING.has(r?.status)) { e.preventDefault(); decide('approve') }
      else if (!self && (e.key === 'r' || e.key === 'R') && canReview && WAITING.has(r?.status)) { e.preventDefault(); setRejecting(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!r || !v) return null
  const region: number[] | null = (() => { try { const x = JSON.parse(r.region ?? 'null'); return Array.isArray(x) && x.length === 4 ? x : null } catch { return null } })()
  const pageUrl = `/api/ocr/documents/${r.document_id}/pages/${r.page ?? 1}`
  const fileUrl = `/api/ocr/documents/${r.document_id}/file`
  const waiting = self ? canReview : WAITING.has(r.status)
  const items_: any[] = (() => { try { return JSON.parse(r.items ?? '[]') ?? [] } catch { return [] } })()
  const set = (k: string, x: any) => { setV({ ...v, [k]: x }); setEdited(true) }
  const remaining = items.filter(isWaiting).length
  const fx: any = (() => { try { return JSON.parse(r.fields ?? 'null') ?? {} } catch { return {} } })()
  const regions: any[] = Array.isArray(fx._regions) ? fx._regions : []
  const img = fx._image ?? {}
  const hasHand = regions.some((g) => g.engine === 'trocr')
  const reread = async () => {
    setRereading(true)
    try { await api(`/api/ocr/documents/${r.document_id}/retry`, { method: 'POST' }); snack({ tone: 'success', message: 'Reading the file again — it appears here when done.' }); onDecided() }
    catch (e) { snack({ tone: 'error', message: (e as Error).message }) }
    finally { setRereading(false) }
  }

  // Portal: the page wrapper animates with a transform, which would trap a fixed overlay inside it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0A0A0C] text-white" role="dialog" aria-modal="true" aria-label={`Review receipts for ${person.name}`}>
      {/* top bar */}
      <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-4 py-3">
        <button onClick={onClose} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-white/10 hover:bg-white/20" aria-label="Close (Esc)"><X aria-hidden className="h-4 w-4" /></button>
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{self ? 'Your receipts' : person.name} · receipt {i + 1} of {items.length}</p>
          <p className="truncate text-xs text-white/60">{r.document}{r.pages > 1 ? ` · page ${r.page}` : ''} · uploaded {dateTime(r.created_at)}</p>
        </div>
        <span className="flex-1" />
        <span className="hidden rounded-full bg-white/10 px-3 py-1 text-xs text-white/80 sm:inline">{remaining} {self ? 'to check' : 'waiting'}</span>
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
          <p className="max-w-sm text-sm text-white/70">{self ? 'Every receipt in this list is checked and confirmed. Finance reviews them next.' : `Every receipt from ${person.name} in this list has been reviewed.`}</p>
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
                  <img src={pageUrl} alt={`Uploaded file, page ${r.page ?? 1}`} onError={() => setSentFailed(true)} className="block max-h-[calc(100vh-220px)] w-auto max-w-full rounded-lg bg-white" />
                  {region && <span aria-hidden className="pointer-events-none absolute rounded-md border-2 border-secondary shadow-[0_0_0_9999px_rgba(11,29,33,.45)]"
                    style={{ left: `${region[0] * 100}%`, top: `${region[1] * 100}%`, width: `${(region[2] - region[0]) * 100}%`, height: `${(region[3] - region[1]) * 100}%` }} />}
                </div>
              )}
            </div>
            {region && <p className="px-4 pb-2.5 text-[11px] text-white/50">The highlighted part is this receipt.</p>}
          </section>

          {/* 2. what the scanner processed */}
          <section className="flex min-h-[320px] flex-col overflow-hidden rounded-2xl bg-white/5">
            <h3 className="flex items-center gap-2 px-4 py-2 text-xs font-medium uppercase tracking-wide text-white/60">
              <span className="flex-1">Enhanced receipt</span>
              {regions.length > 0 && <button onClick={() => setShowRegions(!showRegions)} aria-pressed={showRegions} title="Show the text regions that were read"
                className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 normal-case tracking-normal ${showRegions ? 'bg-white text-ink' : 'bg-white/10 text-white/80 hover:bg-white/20'}`}><Layers aria-hidden className="h-3 w-3" />Regions</button>}
              <button onClick={() => setZoom(Math.max(1, zoom - 0.5))} disabled={zoom <= 1} className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-30" aria-label="Zoom out"><ZoomOut aria-hidden className="h-3.5 w-3.5" /></button>
              <button onClick={() => setZoom(Math.min(4, zoom + 0.5))} className="flex h-7 w-7 items-center justify-center rounded-full bg-white/10 hover:bg-white/20" aria-label="Zoom in"><ZoomIn aria-hidden className="h-3.5 w-3.5" /></button>
            </h3>
            <div className="flex min-h-0 flex-1 items-start justify-center overflow-auto p-3">
              {r.has_crop ? (
                <div className="relative inline-block" style={{ width: zoom > 1 ? `${zoom * 100}%` : undefined }}>
                  <img src={`/api/ocr/receipts/${r.id}/crop`} alt="Receipt as straightened and enhanced for reading" className="block w-full max-w-none rounded-lg bg-white" style={{ maxWidth: zoom > 1 ? 'none' : '100%' }} />
                  {showRegions && regions.map((g, k) => Array.isArray(g.box) && (
                    <span key={k} aria-hidden title={g.text} className={`pointer-events-none absolute rounded-sm border ${g.engine === 'trocr' ? 'border-2 border-[#F59E0B] bg-[#F59E0B]/15' : 'border-[#3B82F6]/70 bg-[#3B82F6]/10'}`}
                      style={{ left: `${g.box[0] * 100}%`, top: `${g.box[1] * 100}%`, width: `${(g.box[2] - g.box[0]) * 100}%`, height: `${(g.box[3] - g.box[1]) * 100}%` }} />
                  ))}
                  {focusBox && <span aria-hidden className="pointer-events-none absolute rounded-md border-2 border-secondary shadow-[0_0_0_9999px_rgba(11,29,33,.35)] transition-all"
                    style={{ left: `${focusBox[0] * 100}%`, top: `${focusBox[1] * 100}%`, width: `${(focusBox[2] - focusBox[0]) * 100}%`, height: `${(focusBox[3] - focusBox[1]) * 100}%` }} />}
                </div>
              ) : <div className="m-auto flex max-w-xs flex-col items-center gap-2 text-center text-sm text-white/60"><ImageOff aria-hidden className="h-10 w-10" />This receipt was scanned before cut-outs were kept. Reading the file again creates one.</div>}
            </div>
            {(showRegions || (img.ops?.length ?? 0) > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-white/10 px-4 py-2 text-[11px] text-white/60">
                {showRegions && <><span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border border-[#3B82F6] bg-[#3B82F6]/30" />Printed</span>
                  <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border-2 border-[#F59E0B] bg-[#F59E0B]/30" />Handwritten{hasHand ? '' : ' (none found)'}</span></>}
                {(img.ops ?? []).map((o: string) => <span key={o} className="rounded-full bg-white/10 px-2 py-0.5">{o}</span>)}
              </div>
            )}
            <div className="border-t border-white/10 px-4 py-2">
              <div className="flex items-center justify-between gap-2">
                <button className="text-xs text-white/70 hover:text-white" onClick={() => setRaw(!raw)} aria-expanded={raw}>{raw ? 'Hide' : 'Show'} the text the scanner read</button>
                {canReview && waiting && <button className="inline-flex items-center gap-1 text-xs text-white/70 hover:text-white disabled:opacity-40" disabled={rereading} onClick={reread} title="Read the file again (keeps the original)"><RotateCcw aria-hidden className="h-3 w-3" />Read again</button>}
              </div>
              {raw && <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap font-mono text-[11px] leading-relaxed text-white/80">{r.raw_text ?? '—'}</pre>}
            </div>
          </section>

          {/* 3. extracted data + decision */}
          <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl bg-white text-ink">
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
              <h3 className="text-sm font-semibold text-ink-strong">Extracted data</h3>
              <div className="flex items-center gap-2">
                {r.confidence && <Badge tone={CONF_TONE[r.confidence]}>{r.confidence} confidence</Badge>}
                <StatusBadge status={r.status === 'Extracted' ? (self ? 'To check' : 'Waiting') : r.status} />
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
              {r.notes && <p className="flex items-start gap-2 rounded-xl bg-warning-bg px-3 py-2 text-xs text-warning-ink"><AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />{r.notes}</p>}
              {r.claim_ref && (() => {
                const amountOff = r.claim_amount != null && v.total != null && v.total !== '' && Math.abs(Number(r.claim_amount) - Number(v.total)) > 0.009
                const dateOff = r.claim_date && v.receipt_date && r.claim_date !== v.receipt_date
                return (
                  <div className={`rounded-xl border px-3 py-2 text-xs ${amountOff || dateOff ? 'border-error/40 bg-error-bg/40' : 'border-line bg-bg'}`}>
                    <p className="mb-1 font-medium text-ink-strong">Claimed by {person.name.split(' ')[0]} · {r.claim_ref}{r.claim_status ? <span className="font-normal text-ink-2"> · {r.claim_status}</span> : null}</p>
                    <div className="grid grid-cols-3 gap-2 text-ink-body">
                      <span className="truncate" title={r.claim_merchant}>{r.claim_merchant}</span>
                      <span className={dateOff ? 'font-medium text-error' : ''}>{date(r.claim_date)}</span>
                      <span className={`tabular text-right ${amountOff ? 'font-semibold text-error' : 'font-medium'}`}>{amount(r.claim_amount, r.claim_currency)}</span>
                    </div>
                    {(amountOff || dateOff) && <p className="mt-1 text-error-ink">{amountOff ? 'The claimed amount doesn’t match the receipt total.' : 'The claim date doesn’t match the receipt date.'}</p>}
                  </div>
                )
              })()}
              {!canReview && lockMsg && <p className="flex items-start gap-2 rounded-xl bg-bg px-3 py-2 text-xs text-ink-2"><Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />{lockMsg}</p>}
              <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">
                {FIELDS.map(([k, label, type]) => {
                  const Icon = k === 'shop_name' ? Store : k === 'receipt_date' ? Calendar : k === 'receipt_time' ? Clock : k === 'receipt_number' ? Hash : null
                  const missing = (k === 'total' || k === 'shop_name' || k === 'receipt_date') && (v[k] === null || v[k] === undefined || v[k] === '')
                  return (
                    <label key={k} className={k === 'shop_name' ? 'col-span-2' : ''}>
                      <span className="mb-1 flex items-center gap-1 text-[11px] text-ink-2">{Icon && <Icon aria-hidden className="h-3 w-3" />}{label}{missing && <span className="text-error">· missing</span>}</span>
                      {type === 'date'
                        ? <DmyInput className={`input h-9 text-[13px] ${missing ? 'border-error/50' : ''}`} disabled={!canReview || !waiting} value={v[k]} onValue={(iso) => set(k, iso)} />
                        : <input className={`input h-9 text-[13px] ${k === 'total' ? 'font-semibold' : ''} ${missing ? 'border-error/50' : ''} ${type === 'money' ? 'tabular' : ''} ${k === 'currency' ? 'uppercase' : ''}`}
                        type={type === 'money' ? 'number' : type} step={type === 'money' ? '0.01' : undefined} min={type === 'money' ? '0' : undefined} maxLength={k === 'currency' ? 3 : undefined}
                        disabled={!canReview || !waiting} value={v[k] ?? ''}
                        onFocus={() => setFocusBox(fx[FIELD_KEY[k]]?.box ?? null)} onBlur={() => setFocusBox(null)}
                        onChange={(e) => set(k, type === 'money' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value)} />}
                      {FIELD_KEY[k] && <FieldEvidence f={fx[FIELD_KEY[k]]} onFocus={() => setFocusBox(fx[FIELD_KEY[k]]?.box ?? null)} />}
                    </label>
                  )
                })}
                <label className="col-span-2">
                  <span className="mb-1 flex items-center gap-1 text-[11px] text-ink-2">Category{!r.category && <span className="text-ink-3">· guessed from the shop when possible</span>}</span>
                  <CategoryPicker className="input h-9 text-[13px]" disabled={!canReview || !waiting} value={v.category} onChange={(c) => set('category', c)} />
                </label>
              </div>
              {edited && <p className="flex items-center gap-1.5 text-xs text-primary-deep"><Pencil aria-hidden className="h-3 w-3" />{self ? 'Not saved yet — Save keeps it to check; Confirm saves and moves on.' : 'Not saved yet — Save keeps it waiting; Approve saves and approves.'}</p>}
              {canReview && waiting && !edited && (r.confidence === 'low' || r.total == null) && <p className="flex items-center gap-1.5 text-xs text-ink-2"><Pencil aria-hidden className="h-3 w-3" />Correct any value from the receipt image, then Save or Approve.</p>}
              {Object.values(fx).some((f: any) => f?.status === 'conflict') && (
                <p className="flex items-start gap-2 rounded-xl bg-error-bg px-3 py-2 text-xs text-error-ink"><PenLine aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />The printed-text and handwriting readers (or the phone) disagree on a value. Check it against the receipt.</p>
              )}
              <FieldHistory id={r.id} />
              {items_.length > 0 && (
                <details className="rounded-xl bg-bg px-3 py-2 text-[13px]">
                  <summary className="cursor-pointer text-xs text-ink-2">{items_.length} line item{items_.length === 1 ? '' : 's'}</summary>
                  <table className="mt-2 w-full"><tbody>{items_.map((it, k) => <tr key={k} className="border-t border-line"><td className="py-1 pr-2">{it.description}</td><td className="tabular py-1 text-right">{amount(it.amount)}</td></tr>)}</tbody></table>
                </details>
              )}
              {!waiting && (
                <p className="rounded-xl bg-bg px-3 py-2 text-xs text-ink-2">
                  {r.status} by {r.reviewed_by_name ?? 'finance'}{r.reviewed_by_name === person.name ? ' (self-approved)' : ''}{r.reviewed_at ? ` · ${dateTime(r.reviewed_at)}` : ''}{r.review_note ? <><br /><span className="text-ink">“{r.review_note}”</span></> : null}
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
              {self ? (
                canReview ? (
                  <div className="flex flex-wrap gap-2">
                    {edited && <button className="btn-secondary" disabled={busy} onClick={() => selfSave(false)} title="Save the corrections"><Save aria-hidden className="h-4 w-4" />Save</button>}
                    <button className="btn-primary min-w-[150px] flex-1" disabled={busy} onClick={() => selfSave(true)} title="Confirm (C or Enter)"><Check aria-hidden className="h-4 w-4" />{r.status === 'Confirmed' ? 'Save & next' : 'Confirm & next'}</button>
                  </div>
                ) : <p className="text-center text-xs text-ink-3">Finance has {r.status.toLowerCase()} this receipt, so it can’t be changed.</p>
              ) : canReview && waiting ? (
                <div className="flex flex-wrap gap-2">
                  {rejecting
                    ? <><button className="btn-secondary flex-1" onClick={() => setRejecting(false)}>Cancel</button><button className="btn flex-1 bg-error text-white hover:bg-error/90" disabled={busy || !note.trim()} onClick={() => decide('reject')}><XCircle aria-hidden className="h-4 w-4" />Reject &amp; next</button></>
                    : <><button className="btn-secondary" disabled={busy} onClick={() => setRejecting(true)} title="Reject (R)"><XCircle aria-hidden className="h-4 w-4" />Reject</button>
                      {edited && <button className="btn-secondary" disabled={busy} onClick={() => decide('save')} title="Save the corrections and keep it waiting"><Save aria-hidden className="h-4 w-4" />Save</button>}
                      <button className="btn-primary min-w-[150px] flex-1" disabled={busy} onClick={() => decide('approve')} title="Approve (A)"><Check aria-hidden className="h-4 w-4" />Approve &amp; next</button></>}
                </div>
              ) : canReview ? (
                <button className="btn-secondary w-full" disabled={busy} onClick={() => decide('reopen')}><RotateCcw aria-hidden className="h-4 w-4" />Move back to waiting</button>
              ) : <p className="text-center text-xs text-ink-3">Viewing only — approving needs the review assigned to you.</p>}
              <p className="mt-2 hidden text-center text-[11px] text-ink-3 lg:block">{self ? 'Keys: C or Enter confirm · ← → move · Esc close' : 'Keys: A approve · R reject · ← → move · Esc close'}</p>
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
            <span aria-hidden className={`absolute bottom-1 right-1 h-2 w-2 rounded-full ring-2 ring-[#0A0A0C] ${x.status === 'Approved' || (self && x.status === 'Confirmed') ? 'bg-success' : x.status === 'Rejected' ? 'bg-error' : 'bg-white/60'}`} />
          </button>
        ))}
      </div>
    </div>,
    document.body,
  )
}

