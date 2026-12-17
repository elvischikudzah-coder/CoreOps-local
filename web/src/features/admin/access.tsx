// Module access, in the style of Microsoft 365 "Licenses": each feature is a small module you can
// give to single people (or block for one person) without creating a group.
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  Activity, Banknote, Blocks, Car, Check, ChefHat, ChevronRight, ClipboardCheck, FileBarChart, FileCheck, Laptop, LineChart, Map as MapIcon, MapPinPlus, Pencil, Receipt,
  RotateCcw, ScanLine, ScanText, Search, TriangleAlert, UserMinus, UserPlus, Utensils, Wallet, Wrench, FileText, LayoutDashboard, X,
} from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Badge, EmptyState, Notice, PageHeader, Skeleton, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { UserAvatar } from '@/shared/components/avatar'
import { roleLabel } from '@/shared/lib/format'
import { AvatarStack, Flyout, PeoplePicker } from '@/features/admin/groups'

type Cat = 'Money and receipts' | 'Fleet and vehicles' | 'Maps and locations' | 'Operations' | 'Kitchen portal' | 'Finance portal' | 'Garage portal'

/** Plain-language description, icon and category for each small module. */
const INFO: Record<string, { text: string; icon: any; cat: Cat; tint: string }> = {
  'ops.map': { text: 'See all booths and branches on the map and in the list, with compliance colours.', icon: MapIcon, cat: 'Maps and locations', tint: 'from-primary to-cyan' },
  'ops.loc_add': { text: 'Capture a new location: details, tellers, managers, GPS pin and first checklist.', icon: MapPinPlus, cat: 'Maps and locations', tint: 'from-primary to-violet' },
  'ops.loc_edit': { text: 'Edit locations they manage, or any location with Manage.', icon: Pencil, cat: 'Maps and locations', tint: 'from-violet to-primary' },
  'ops.inspections': { text: 'View the checklist history and submit new inspections.', icon: ClipboardCheck, cat: 'Maps and locations', tint: 'from-cyan to-primary' },
  'emp.ocr': { text: 'Scan receipt photos and PDFs; many receipts per file, with shop, date, time, total and change.', icon: ScanText, cat: 'Money and receipts', tint: 'from-violet to-primary' },
  'emp.expenses': { text: 'Receipts you spent petty cash on, and their approval.', icon: Receipt, cat: 'Money and receipts', tint: 'from-primary to-cyan' },
  'emp.receipts': { text: 'Upload receipts; they are read and checked for you.', icon: ScanLine, cat: 'Money and receipts', tint: 'from-cyan to-primary' },
  'emp.requests': { text: 'Raise general requests.', icon: FileText, cat: 'Money and receipts', tint: 'from-primary to-violet' },
  'emp.petty_cash': { text: 'Request petty cash.', icon: Wallet, cat: 'Money and receipts', tint: 'from-primary to-cyan' },
  'emp.meals': { text: 'See their own canteen meals.', icon: Utensils, cat: 'Operations', tint: 'from-cyan to-primary' },
  'emp.assets': { text: 'See devices assigned to them.', icon: Laptop, cat: 'Operations', tint: 'from-primary to-cyan' },
  'ops.kitchen': { text: 'Mark daily meals and download monthly sheets.', icon: ChefHat, cat: 'Operations', tint: 'from-violet to-primary' },
  'ops.fleet': { text: 'Fleet Manager: vehicles, drivers, garages and their accounts, service records.', icon: Car, cat: 'Fleet and vehicles', tint: 'from-primary to-violet' },
  'ops.fleet_insights': { text: 'Vehicle monitoring (read only): service schedule, fuel use per month, value and problem predictions.', icon: Activity, cat: 'Fleet and vehicles', tint: 'from-cyan to-primary' },
  'ops.it_assets': { text: 'IT asset registry: add, assign and return devices.', icon: Laptop, cat: 'Operations', tint: 'from-cyan to-violet' },
  'fin.dashboard': { text: 'Exception-first finance dashboard.', icon: LayoutDashboard, cat: 'Finance portal', tint: 'from-primary to-cyan' },
  'fin.exceptions': { text: 'Review receipts with problems (missing or duplicate).', icon: TriangleAlert, cat: 'Finance portal', tint: 'from-violet to-pink-500' },
  'fin.expenses': { text: 'All receipts, by department and employee.', icon: Receipt, cat: 'Finance portal', tint: 'from-primary to-violet' },
  'fin.receipts': { text: 'All receipts from all users.', icon: ScanLine, cat: 'Finance portal', tint: 'from-cyan to-primary' },
  'fin.payments': { text: 'Schedule and mark payments.', icon: Banknote, cat: 'Finance portal', tint: 'from-primary to-cyan' },
  'fin.petty_cash': { text: 'Approve petty cash.', icon: Wallet, cat: 'Finance portal', tint: 'from-violet to-primary' },
  'fin.garage_invoices': { text: 'Approve garage invoices.', icon: FileCheck, cat: 'Finance portal', tint: 'from-primary to-violet' },
  'fin.reports': { text: 'Excel receipt reports.', icon: FileBarChart, cat: 'Finance portal', tint: 'from-cyan to-primary' },
  'fin.stats': { text: 'Finance statistics.', icon: LineChart, cat: 'Finance portal', tint: 'from-primary to-cyan' },
  'fin.ocr': { text: 'See every receipt read by the scanner, company-wide.', icon: ScanText, cat: 'Finance portal', tint: 'from-violet to-primary' },
  'gar.jobs': { text: 'Garage jobs.', icon: Wrench, cat: 'Garage portal', tint: 'from-primary to-cyan' },
  'gar.vehicles': { text: 'Vehicles and service history.', icon: Car, cat: 'Garage portal', tint: 'from-cyan to-primary' },
  'gar.invoices': { text: 'Garage invoicing.', icon: FileText, cat: 'Garage portal', tint: 'from-primary to-violet' },
}
const CATS: Cat[] = ['Money and receipts', 'Fleet and vehicles', 'Maps and locations', 'Operations', 'Kitchen portal', 'Finance portal', 'Garage portal']
const ACTION_LABEL: Record<string, string> = { view: 'View', create: 'Create', edit: 'Edit', submit: 'Submit', approve: 'Approve', verify: 'Verify', manage: 'Manage' }
const ACTION_HINT: Record<string, string> = { view: 'See it', create: 'Add new', edit: 'Change', submit: 'Send for approval', approve: 'Approve or reject', verify: 'Check and confirm', manage: 'Full control' }
const PORTAL: Record<string, string> = { employee: 'Employee app', finance: 'Finance site', garage: 'Garage site', kitchen: 'Kitchen site' }
const catOf = (m: any): Cat => INFO[m.key]?.cat ?? (m.portal === 'kitchen' ? 'Kitchen portal' : m.portal === 'finance' ? 'Finance portal' : m.portal === 'garage' ? 'Garage portal' : 'Operations')
const textOf = (m: any) => INFO[m.key]?.text ?? `${m.label}.`

function ModuleIcon({ m, size = 36 }: { m: any; size?: number }) {
  const I = INFO[m.key]?.icon ?? Blocks
  return <span aria-hidden className="flex shrink-0 items-center justify-center rounded-lg bg-primary text-on-primary" style={{ width: size, height: size }}><I style={{ width: size * 0.48, height: size * 0.48 }} /></span>
}

// ================================================================== list (like Microsoft 365 "Licenses")

export function ModuleAccess() {
  const { data, isLoading, error, refetch, isFetching } = useApi<any>('/api/admin/module-access')
  const [q, setQ] = useState('')
  const [cat, setCat] = useState<Cat | 'All'>('All')
  const [open, setOpen] = useState<string | null>(null)
  const modules: any[] = data?.modules ?? []
  const shown = modules.filter((m) => (cat === 'All' || catOf(m) === cat) && (!q || `${m.label} ${textOf(m)}`.toLowerCase().includes(q.toLowerCase())))
  const cats = CATS.filter((c) => modules.some((m) => catOf(m) === c))
  const current = modules.find((m) => m.key === open)
  if (error) return <Notice tone="error">{error.message}</Notice>
  return (
    <>
      <PageHeader title="Module access" description="Give one person a single feature without making a new group, like assigning a licence. Open a module to see who has it and how." />
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface px-2 py-2">
        <button className="btn-ghost btn-sm" onClick={() => refetch()} disabled={isFetching}><RotateCcw aria-hidden className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />Refresh</button>
        <span className="mx-1 hidden h-5 w-px bg-line sm:block" />
        <div role="radiogroup" aria-label="Area" className="flex flex-wrap gap-1">
          {(['All', ...cats] as const).map((c) => (
            <button key={c} role="radio" aria-checked={cat === c} onClick={() => setCat(c)} className={`rounded-lg px-3 py-1.5 text-[13px] transition ${cat === c ? 'bg-muted font-medium text-ink-strong' : 'text-ink-body hover:bg-muted/60'}`}>{c}</button>
          ))}
        </div>
        <span className="ml-auto text-[12px] text-ink-3">{shown.length} module{shown.length === 1 ? '' : 's'}</span>
        <label className="relative w-full sm:w-64">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input className="input h-9 pl-9" placeholder="Search modules" aria-label="Search modules" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>
      <div className="card overflow-hidden">
        {isLoading ? <div className="p-4"><Skeleton className="h-48" /></div> : !shown.length ? <EmptyState title="No modules match" /> : (
          <table className="w-full text-[13px]">
            <thead className="border-b border-line bg-muted/40 text-left text-[12px] text-ink-3">
              <tr><th className="px-4 py-2.5 font-medium">Module</th><th className="hidden px-4 py-2.5 font-medium lg:table-cell">Area</th><th className="px-4 py-2.5 font-medium">People with access</th><th className="hidden px-4 py-2.5 font-medium md:table-cell">How they have it</th><th className="w-10" /></tr>
            </thead>
            <tbody>
              {cats.filter((c) => shown.some((m) => catOf(m) === c)).flatMap((c) => [
                <tr key={`cat-${c}`} className="border-b border-line bg-muted/30"><th colSpan={5} scope="colgroup" className="px-4 py-2 text-left text-[11px] font-medium uppercase tracking-wider text-ink-3">{c}</th></tr>,
                ...shown.filter((m) => catOf(m) === c).map((m) => {
                const direct = m.members.filter((p: any) => p.direct).length
                const viaGroup = m.members.filter((p: any) => !p.direct && p.groups.length).length
                return (
                  <tr key={m.key} className={`cursor-pointer border-b border-line last:border-0 transition hover:bg-muted/50 ${open === m.key ? 'bg-muted/60' : ''}`} onClick={() => setOpen(m.key)}>
                    <td className="px-4 py-3">
                      <button className="flex items-center gap-3 text-left" onClick={(e) => { e.stopPropagation(); setOpen(m.key) }}>
                        <ModuleIcon m={m} />
                        <span className="min-w-0"><span className="block font-medium text-ink-strong hover:underline">{m.label}</span><span className="block max-w-md truncate text-[12px] text-ink-3">{textOf(m)}</span></span>
                      </button>
                    </td>
                    <td className="hidden px-4 py-3 text-ink-body lg:table-cell">{catOf(m)}</td>
                    <td className="px-4 py-3"><AvatarStack people={m.members.slice(0, 4)} total={m.members.length} /></td>
                    <td className="hidden px-4 py-3 text-ink-body md:table-cell">
                      {m.members.length ? <>{direct ? `${direct} direct` : ''}{direct && viaGroup ? ' · ' : ''}{viaGroup ? `${viaGroup} through groups` : ''}</> : <span className="text-ink-3">Nobody yet</span>}
                      {m.removed.length > 0 && <span className="text-warning-ink"> · {m.removed.length} blocked</span>}
                    </td>
                    <td className="px-2 py-3 text-ink-3"><ChevronRight aria-hidden className="h-4 w-4" /></td>
                  </tr>
                )
              })])}
            </tbody>
          </table>
        )}
      </div>
      <Flyout open={!!current} onClose={() => setOpen(null)} label="Module access">{current && <ModulePanel m={current} people={data.people} onClose={() => setOpen(null)} />}</Flyout>
    </>
  )
}

// ================================================================== the module panel

function ModulePanel({ m, people, onClose }: { m: any; people: any[]; onClose: () => void }) {
  const qc = useQueryClient()
  const snack = useSnack()
  const { busy, run } = useMutate()
  const [tab, setTab] = useState<'people' | 'blocked' | 'about'>('people')
  const [assigning, setAssigning] = useState(false)
  const [acts, setActs] = useState<string[]>(m.actions)
  const [q, setQ] = useState('')
  const memberIds = m.members.map((x: any) => x.id)
  const refresh = () => qc.invalidateQueries()
  const assign = async (ids: string[]) => {
    let warned: string | null = null
    let ok = 0
    for (const uid of ids) {
      const r = await run(() => api<any>(`/api/admin/module-access/${m.key}/members`, { body: { user_id: uid, actions: acts } }))
      if (r) { ok++; if ((r as any).warning) warned = (r as any).warning }
    }
    if (ok) snack(warned ? { tone: 'warning', message: warned } : { tone: 'success', message: `${ok} ${ok === 1 ? 'person' : 'people'} can now use ${m.label}. The change applies within seconds.` })
    setAssigning(false)
    refresh()
  }
  const remove = async (p: any) => {
    const r = await run(() => api<any>(`/api/admin/module-access/${m.key}/members/${p.id}`, { method: 'DELETE' }))
    if (r) { snack({ tone: (r as any).note ? 'warning' : 'success', message: (r as any).note ?? `${p.name} removed from ${m.label}.` }); refresh() }
  }
  const restore = async (p: any) => { if (await run(() => api<any>(`/api/admin/module-access/${m.key}/members`, { body: { user_id: p.id, actions: m.actions } }), `${p.name} can use ${m.label} again.`)) refresh() }
  const members = m.members.filter((p: any) => !q || `${p.name} ${p.email ?? ''} ${p.department ?? ''}`.toLowerCase().includes(q.toLowerCase()))
  const pickPeople = people.map((p) => ({ ...p, email: `${p.job_title ?? roleLabel(p.role)}${p.department ? ` · ${p.department}` : ''}` }))
  const tabs: [typeof tab, string][] = [['people', `People (${m.members.length})`], ['blocked', `Blocked (${m.removed.length})`], ['about', 'About']]
  return (
    <>
      <div className="border-b border-line px-6 pt-5">
        <div className="flex items-start gap-4">
          <ModuleIcon m={m} size={56} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[20px] font-semibold text-ink-strong">{m.label}</h2>
            <p className="mt-0.5 text-[13px] text-ink-3">{catOf(m)} · {PORTAL[m.portal] ?? m.portal} · {m.members.length} {m.members.length === 1 ? 'person' : 'people'}</p>
            <div className="mt-2"><button className="btn-ghost btn-sm" onClick={() => { setTab('people'); setAssigning(true) }}><UserPlus aria-hidden className="h-4 w-4" />Assign people</button></div>
          </div>
          <button className="co-icon-btn" aria-label="Close" title="Close" onClick={onClose}><X aria-hidden className="h-5 w-5" /></button>
        </div>
        <div role="tablist" aria-label="Module sections" className="mt-4 flex gap-1">
          {tabs.map(([v, l]) => (
            <button key={v} role="tab" aria-selected={tab === v} onClick={() => setTab(v)} className={`relative px-3 pb-3 pt-1 text-[14px] transition ${tab === v ? 'font-semibold text-ink-strong' : 'text-ink-body hover:text-ink-strong'}`}>
              {l}{tab === v && <span aria-hidden className="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-ink-strong" />}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {tab === 'people' && <>
          {assigning ? (
            <>
              {m.actions.length > 1 && (
                <div className="mb-3 rounded-2xl border border-line p-3">
                  <p className="mb-2 text-[13px] font-medium text-ink-strong">What they can do</p>
                  <div className="flex flex-wrap gap-1">
                    {m.actions.map((a: string) => {
                      const on = acts.includes(a)
                      return <button key={a} type="button" aria-pressed={on} title={ACTION_HINT[a]} onClick={() => setActs(on ? acts.filter((x) => x !== a) : [...acts, a])}
                        className={`flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[12px] transition ${on ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-body hover:border-ink-3'}`}>{on && <Check aria-hidden className="h-3 w-3" strokeWidth={3} />}{ACTION_LABEL[a]}</button>
                    })}
                  </div>
                </div>
              )}
              <PeoplePicker people={pickPeople} exclude={memberIds} onCancel={() => setAssigning(false)} onAdd={(ids) => (acts.length ? assign(ids) : snack({ tone: 'error', message: 'Choose at least one thing they can do.' }))} />
            </>
          ) : (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <button className="btn-secondary btn-sm" onClick={() => setAssigning(true)}><UserPlus aria-hidden className="h-4 w-4" />Assign people</button>
              <label className="relative ml-auto w-full sm:w-56"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
                <input className="input h-9 pl-9" placeholder="Search people" aria-label="Search people with access" value={q} onChange={(e) => setQ(e.target.value)} /></label>
            </div>
          )}
          {!members.length ? <EmptyState title={m.members.length ? 'No one matches' : 'Nobody can use this module yet'} text={m.members.length ? undefined : 'Assign people, or give it to a group under Groups.'} /> : (
            <ul className="divide-y divide-line rounded-2xl border border-line">
              {members.map((p: any) => (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                  <UserAvatar id={p.id} name={p.name} size={34} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px] font-medium text-ink-strong">{p.name}</p>
                    <p className="truncate text-[12px] text-ink-3">{p.job_title ?? roleLabel(p.role)}{p.department ? ` · ${p.department}` : ''}</p>
                    <p className="mt-1 flex flex-wrap gap-1">
                      {p.direct && <Badge tone="blue">Assigned directly</Badge>}
                      {p.groups.map((g: string) => <Badge key={g}>Group: {g}</Badge>)}
                      {p.actions.length < m.actions.length && <Badge tone="warning">{p.actions.map((a: string) => ACTION_LABEL[a]).join(', ')} only</Badge>}
                    </p>
                  </div>
                  <button className="btn-ghost btn-sm" disabled={busy} onClick={() => remove(p)} aria-label={`Remove ${p.name}`} title={p.direct && !p.groups.length ? 'Remove' : 'Block for this person only (their groups stay)'}><UserMinus aria-hidden className="h-4 w-4" /><span className="hidden sm:inline">Remove</span></button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[12px] text-ink-3">Removing someone who has this through a group blocks it for them only; the rest of the group keeps it.</p>
        </>}
        {tab === 'blocked' && (!m.removed.length ? <EmptyState title="Nobody is blocked" text="People are listed here when this module was removed for them although a group gives it." /> : (
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {m.removed.map((p: any) => (
              <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                <UserAvatar id={p.id} name={p.name} size={30} />
                <span className="min-w-0 flex-1 truncate text-[14px] text-ink-strong">{p.name}<span className="block text-[12px] text-ink-3">{p.email}</span></span>
                <button className="btn-secondary btn-sm" disabled={busy} onClick={() => restore(p)}><RotateCcw aria-hidden className="h-3.5 w-3.5" />Restore</button>
              </li>
            ))}
          </ul>
        ))}
        {tab === 'about' && (
          <div className="space-y-4 text-[14px] text-ink-body">
            <p>{textOf(m)}</p>
            <div className="rounded-2xl border border-line">
              {m.actions.map((a: string) => <div key={a} className="flex items-center justify-between border-b border-line px-4 py-2.5 text-[13px] last:border-0"><span className="font-medium text-ink-strong">{ACTION_LABEL[a]}</span><span className="text-ink-3">{ACTION_HINT[a]}</span></div>)}
            </div>
            {m.portal !== 'employee' && <Notice>This module lives in the {PORTAL[m.portal] ?? m.portal}. People also need that site switched on (Groups, open a group, Settings).</Notice>}
          </div>
        )}
      </div>
    </>
  )
}
