import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Banknote, Blocks, Car, ChefHat, ClipboardCheck, FileBarChart, FileCheck, Flame, Laptop, LineChart, Map as MapIcon, MapPinPlus, Pencil, Receipt,
  RotateCcw, ScanLine, ScanText, Search, ShieldAlert, TriangleAlert, UserMinus, UserPlus, Users, Utensils, Wallet, Wrench, FileText, LayoutDashboard,
} from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Badge, Drawer, EmptyState, Notice, PageHeader, Skeleton, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { roleLabel } from '@/shared/lib/format'

type Cat = 'Maps and locations' | 'Money and receipts' | 'Operations' | 'Finance portal' | 'Garage portal'

/** Plain-language description, icon and category for each small module. */
const INFO: Record<string, { text: string; icon: any; cat: Cat; tint: string }> = {
  'ops.map': { text: 'See all booths and branches on the map and in the list, with compliance colours.', icon: MapIcon, cat: 'Maps and locations', tint: 'from-primary to-cyan' },
  'ops.loc_add': { text: 'Capture a new location: details, tellers, managers, GPS pin and first checklist.', icon: MapPinPlus, cat: 'Maps and locations', tint: 'from-primary to-violet' },
  'ops.loc_edit': { text: 'Edit locations they manage, or any location with Manage.', icon: Pencil, cat: 'Maps and locations', tint: 'from-violet to-primary' },
  'ops.inspections': { text: 'View the checklist history and submit new inspections.', icon: ClipboardCheck, cat: 'Maps and locations', tint: 'from-cyan to-primary' },
  'ops.heatmap': { text: 'Zimbabwe demographic heat map: population, coverage gaps and compliance risk.', icon: Flame, cat: 'Maps and locations', tint: 'from-violet to-pink-500' },
  'emp.ocr': { text: 'Scan receipt photos and PDFs; many receipts per file, with shop, date, time, total and change.', icon: ScanText, cat: 'Money and receipts', tint: 'from-violet to-primary' },
  'emp.expenses': { text: 'Claim expenses and follow them through approval.', icon: Receipt, cat: 'Money and receipts', tint: 'from-primary to-cyan' },
  'emp.receipts': { text: 'Upload receipts and link them to expenses.', icon: ScanLine, cat: 'Money and receipts', tint: 'from-cyan to-primary' },
  'emp.requests': { text: 'Raise general requests.', icon: FileText, cat: 'Money and receipts', tint: 'from-primary to-violet' },
  'emp.petty_cash': { text: 'Request petty cash.', icon: Wallet, cat: 'Money and receipts', tint: 'from-primary to-cyan' },
  'emp.meals': { text: 'See their own canteen meals.', icon: Utensils, cat: 'Operations', tint: 'from-cyan to-primary' },
  'emp.assets': { text: 'See devices assigned to them.', icon: Laptop, cat: 'Operations', tint: 'from-primary to-cyan' },
  'ops.kitchen': { text: 'Mark daily meals and download monthly sheets.', icon: ChefHat, cat: 'Operations', tint: 'from-violet to-primary' },
  'ops.fleet': { text: 'Vehicles and service records.', icon: Car, cat: 'Operations', tint: 'from-primary to-violet' },
  'ops.it_assets': { text: 'IT asset registry: add, assign and return devices.', icon: Laptop, cat: 'Operations', tint: 'from-cyan to-violet' },
  'fin.dashboard': { text: 'Exception-first finance dashboard.', icon: LayoutDashboard, cat: 'Finance portal', tint: 'from-primary to-cyan' },
  'fin.exceptions': { text: 'Review and decide expense exceptions.', icon: TriangleAlert, cat: 'Finance portal', tint: 'from-violet to-pink-500' },
  'fin.expenses': { text: 'All expenses, by department and employee.', icon: Receipt, cat: 'Finance portal', tint: 'from-primary to-violet' },
  'fin.receipts': { text: 'All receipts from all users.', icon: ScanLine, cat: 'Finance portal', tint: 'from-cyan to-primary' },
  'fin.payments': { text: 'Schedule and mark payments.', icon: Banknote, cat: 'Finance portal', tint: 'from-primary to-cyan' },
  'fin.petty_cash': { text: 'Approve petty cash.', icon: Wallet, cat: 'Finance portal', tint: 'from-violet to-primary' },
  'fin.garage_invoices': { text: 'Approve garage invoices.', icon: FileCheck, cat: 'Finance portal', tint: 'from-primary to-violet' },
  'fin.reports': { text: 'Excel expense reports.', icon: FileBarChart, cat: 'Finance portal', tint: 'from-cyan to-primary' },
  'fin.stats': { text: 'Finance statistics.', icon: LineChart, cat: 'Finance portal', tint: 'from-primary to-cyan' },
  'fin.ocr': { text: 'See every receipt read by the scanner, company-wide.', icon: ScanText, cat: 'Finance portal', tint: 'from-violet to-primary' },
  'gar.jobs': { text: 'Garage jobs.', icon: Wrench, cat: 'Garage portal', tint: 'from-primary to-cyan' },
  'gar.vehicles': { text: 'Vehicles and service history.', icon: Car, cat: 'Garage portal', tint: 'from-cyan to-primary' },
  'gar.invoices': { text: 'Garage invoicing.', icon: FileText, cat: 'Garage portal', tint: 'from-primary to-violet' },
}
const CATS: Cat[] = ['Maps and locations', 'Money and receipts', 'Operations', 'Finance portal', 'Garage portal']
const ACTION_LABEL: Record<string, string> = { view: 'View', create: 'Create', edit: 'Edit', submit: 'Submit', approve: 'Approve', verify: 'Verify', manage: 'Manage' }
const initials = (n: string) => n.split(' ').map((s) => s[0]).slice(0, 2).join('')

function Avatars({ people }: { people: any[] }) {
  const shown = people.slice(0, 5)
  return (
    <span className="flex -space-x-2">
      {shown.map((p) => <span key={p.id} title={p.name} className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-primary-tint text-[10px] font-semibold text-primary-deep">{initials(p.name)}</span>)}
      {people.length > shown.length && <span className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-muted text-[10px] font-semibold text-ink-2">+{people.length - shown.length}</span>}
    </span>
  )
}

export function ModuleAccess() {
  const { data, isLoading, error } = useApi<any>('/api/admin/module-access')
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<Cat | 'All'>('All')
  const [open, setOpen] = useState<string | null>(null)
  const modules: any[] = data?.modules ?? []
  const filtered = modules.filter((m) => (cat === 'All' || INFO[m.key]?.cat === cat) && (!q || `${m.label} ${INFO[m.key]?.text ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  const grouped = CATS.map((c) => [c, filtered.filter((m) => (INFO[m.key]?.cat ?? 'Operations') === c)] as const).filter(([, l]) => l.length)
  const current = modules.find((m) => m.key === open)
  if (error) return <Notice tone="error">{error.message}</Notice>
  return (
    <>
      <PageHeader title="Module access" description="Every feature is a small module. Choose a module and add the people who should use it — no new group needed. Removing someone who has it through a group blocks it for them only." />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <label className="relative min-w-[220px] flex-1 md:max-w-sm">
          <span className="sr-only">Search modules</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input className="input pl-9" placeholder="Search modules" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <div role="radiogroup" aria-label="Category" className="seg flex-wrap">
          {(['All', ...CATS] as const).map((c) => (
            <button key={c} role="radio" aria-checked={cat === c} onClick={() => setCat(c)} >{c}</button>
          ))}
        </div>
      </div>
      {isLoading ? <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-44" />)}</div> : !filtered.length ? <div className="card"><EmptyState title="No modules match" /></div> : grouped.map(([c, list]) => (
        <section key={c} className="mb-8">
          <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wider text-ink-2">{c}</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {list.map((m) => {
              const info = INFO[m.key]
              const I = info?.icon ?? Blocks
              return (
                <button key={m.key} onClick={() => setOpen(m.key)} className="card group flex cursor-pointer flex-col p-5 text-left transition-colors hover:border-ink-3/40">
                  <span className="flex w-full items-start justify-between gap-3">
                    <span className="chip h-11 w-11 bg-muted text-ink-2 group-hover:bg-primary-tint group-hover:text-primary"><I aria-hidden className="h-5 w-5" /></span>
                    <Badge tone={m.members.length ? 'blue' : 'neutral'}><Users aria-hidden className="h-3 w-3" />{m.members.length}</Badge>
                  </span>
                  <span className="mt-4 font-semibold">{m.label}</span>
                  <span className="mt-1 line-clamp-2 text-[13px] text-ink-2">{info?.text}</span>
                  <span className="mt-4 flex items-center justify-between gap-2">
                    {m.members.length ? <Avatars people={m.members} /> : <span className="text-xs text-ink-3">Nobody yet</span>}
                    <span className="text-[13px] font-medium text-primary group-hover:underline">Manage people</span>
                  </span>
                </button>
              )
            })}
          </div>
        </section>
      ))}
      {current && <MembersDrawer module={current} people={data.people} onClose={() => setOpen(null)} />}
    </>
  )
}

function MembersDrawer({ module: m, people, onClose }: { module: any; people: any[]; onClose: () => void }) {
  const qc = useQueryClient()
  const snack = useSnack()
  const { busy, run } = useMutate()
  const [pick, setPick] = useState('')
  const [find, setFind] = useState('')
  const [acts, setActs] = useState<string[]>(m.actions)
  const memberIds = new Set(m.members.map((x: any) => x.id))
  const candidates = useMemo(() => people.filter((p) => !memberIds.has(p.id) && (!find || `${p.name} ${p.email} ${p.department ?? ''}`.toLowerCase().includes(find.toLowerCase()))), [people, m, find])
  const refresh = () => qc.invalidateQueries()
  const add = async (uid = pick) => {
    if (!uid) return
    const r = await run(() => api<any>(`/api/admin/module-access/${m.key}/members`, { body: { user_id: uid, actions: acts } }))
    if (r) { snack(r.warning ? { tone: 'warning', message: r.warning } : { tone: 'success', message: `Added to ${m.label}. The change applies within seconds.` }); setPick(''); refresh() }
  }
  const remove = async (p: any) => {
    const r = await run(() => api<any>(`/api/admin/module-access/${m.key}/members/${p.id}`, { method: 'DELETE' }))
    if (r) { snack({ tone: r.note ? 'warning' : 'success', message: r.note ?? `${p.name} removed from ${m.label}.` }); refresh() }
  }
  const info = INFO[m.key]
  return (
    <Drawer open onClose={onClose} title={m.label} subtitle={<p className="text-[13px] text-ink-2">{info?.text}</p>}>
      <section className="mb-6 rounded-xl border border-line bg-muted/60 p-4">
        <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><UserPlus aria-hidden className="h-4 w-4" />Add a person</h3>
        <input className="input mb-2" placeholder="Search people" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Search people" />
        <select className="input" size={Math.min(6, Math.max(2, candidates.length))} value={pick} onChange={(e) => setPick(e.target.value)} onDoubleClick={() => add()} aria-label="Person to add">
          {candidates.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.job_title ?? roleLabel(p.role)}{p.department ? ` · ${p.department}` : ''}</option>)}
        </select>
        {m.actions.length > 1 && (
          <fieldset className="mt-3">
            <legend className="mb-1 text-xs font-medium text-ink-2">What they can do</legend>
            <div className="flex flex-wrap gap-2">
              {m.actions.map((a: string) => (
                <label key={a} className={`flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${acts.includes(a) ? 'border-primary bg-white text-primary' : 'border-line bg-white/60 text-ink-2'}`}>
                  <input type="checkbox" className="accent-primary" checked={acts.includes(a)} onChange={() => setActs(acts.includes(a) ? acts.filter((x) => x !== a) : [...acts, a])} />{ACTION_LABEL[a]}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <button className="btn-primary mt-3 w-full" disabled={busy || !pick || !acts.length} onClick={() => add()}><UserPlus aria-hidden className="h-4 w-4" />Add to module</button>
      </section>

      <h3 className="mb-2 text-sm font-semibold">People with access ({m.members.length})</h3>
      {!m.members.length ? <p className="mb-6 text-[13px] text-ink-2">Nobody can use this module yet.</p> : (
        <ul className="mb-6 divide-y divide-line rounded-xl border border-line">
          {m.members.map((p: any) => (
            <li key={p.id} className="flex items-center gap-3 px-4 py-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-tint text-xs font-semibold text-primary-deep">{initials(p.name)}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{p.name}</p>
                <p className="truncate text-xs text-ink-2">{p.job_title ?? roleLabel(p.role)}{p.department ? ` · ${p.department}` : ''}</p>
                <p className="mt-1 flex flex-wrap gap-1">
                  {p.direct && <Badge tone="blue">Added directly</Badge>}
                  {p.groups.map((g: string) => <Badge key={g}>Group: {g}</Badge>)}
                  {p.actions.length < m.actions.length && <Badge tone="warning">{p.actions.map((a: string) => ACTION_LABEL[a]).join(', ')} only</Badge>}
                </p>
              </div>
              <button className="btn-ghost btn-sm text-error" disabled={busy} onClick={() => remove(p)} aria-label={`Remove ${p.name}`}><UserMinus aria-hidden className="h-4 w-4" /></button>
            </li>
          ))}
        </ul>
      )}

      {m.removed.length > 0 && <>
        <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><ShieldAlert aria-hidden className="h-4 w-4 text-warning" />Blocked from this module</h3>
        <p className="mb-2 text-xs text-ink-2">These people are in a group that includes this module, but it was removed for them.</p>
        <ul className="divide-y divide-line rounded-xl border border-line">
          {m.removed.map((p: any) => (
            <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="text-sm">{p.name}</span>
              <button className="btn-secondary btn-sm" disabled={busy} onClick={() => add(p.id)}><RotateCcw aria-hidden className="h-3.5 w-3.5" />Restore</button>
            </li>
          ))}
        </ul>
      </>}
      {m.portal !== 'employee' && <div className="mt-6"><Notice>This module is in the {m.portal === 'finance' ? 'Finance' : 'Garage'} portal. People also need access to that portal (Roles and Groups → Cross-portal access).</Notice></div>}
    </Drawer>
  )
}
