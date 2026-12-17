// Groups, in the style of the Microsoft 365 admin centre ("Active teams & groups"):
//   • a list with a command bar (Add a group · search · type filter), initials tiles and member avatars
//   • a panel that slides in from the right with tabs: General · Members · Access · Settings
//   • an "Add a group" wizard: type → basics → access (blank or copied from a group) → members → review
// Access is shown per area in plain words (View, Create, Edit, Approve…) instead of a checkbox grid.
// Every change goes through the same server checks as before (admin features can't be granted).
import { ReactNode, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  Check, ChevronDown, ChevronRight, Copy, Info, Plus, RefreshCw, Search, ShieldCheck, Trash2, UserMinus, UserPlus, Users as UsersIcon, X,
} from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Badge, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, useApi, useMutate } from '@/shared/components/ui'
import { UserAvatar } from '@/shared/components/avatar'
import { date, roleLabel } from '@/shared/lib/format'

const PORTAL_LABEL: Record<string, string> = { employee: 'Employee', finance: 'Finance', garage: 'Garage', kitchen: 'Kitchen' }
/** Lists of groups are shown by area: the most specific site a group opens (Kitchen, Garage,
 *  Finance before the everyday Employee app); guest groups together at the end. */
const AREA_ORDER = ['Employee', 'Finance', 'Kitchen', 'Garage', 'Guests', 'No site yet']
const siteAreaOf = (g: any) => g.is_guest ? 'Guests'
  : (['kitchen', 'garage', 'finance', 'employee'].map((p) => (g.portals ?? []).includes(p) ? PORTAL_LABEL[p] : null).find(Boolean) ?? 'No site yet')
function byArea<T>(list: T[]): [string, T[]][] {
  const m = new Map<string, T[]>()
  for (const g of list) { const a = siteAreaOf(g); if (!m.has(a)) m.set(a, []); m.get(a)!.push(g) }
  return [...m.entries()].sort((a, b) => AREA_ORDER.indexOf(a[0]) - AREA_ORDER.indexOf(b[0]))
}
/** The heading row of one area in a table. */
const AreaRow = ({ area, count, cols }: { area: string; count: number; cols: number }) => (
  <tr className="border-b border-line bg-muted/30"><td colSpan={cols} className="px-4 py-2 text-[12px] font-semibold uppercase tracking-wide text-ink-2">{area} <span className="font-normal normal-case tracking-normal text-ink-3">· {count}</span></td></tr>
)
const PORTAL_HELP: Record<string, string> = {
  employee: 'The everyday app: receipts, requests, meals and the areas below.',
  finance: 'The finance site: approvals, payments and reports.',
  garage: 'The garage site: vehicles in for service and job cards.',
  kitchen: 'The kitchen site: lunch orders, dishes, sheets and settings.',
}
const ACTION: Record<string, { label: string; hint: string }> = {
  view: { label: 'View', hint: 'See it' }, create: { label: 'Create', hint: 'Add new' }, edit: { label: 'Edit', hint: 'Change' },
  submit: { label: 'Submit', hint: 'Send for approval' }, approve: { label: 'Approve', hint: 'Approve or reject' },
  verify: { label: 'Verify', hint: 'Check and confirm' }, manage: { label: 'Manage', hint: 'Full control' },
}
const MODULE_LABEL: Record<string, string> = {
  compliance: 'Booths & Branches', kitchen: 'Kitchen', fleet: 'Fleet and vehicles', garage: 'Garage', devices: 'Phones and devices', ocr: 'Receipt scanning',
  finance: 'Finance', expenses: 'Receipts', requests: 'Requests',
}
const areaOf = (f: any) => f.module ? (MODULE_LABEL[f.module] ?? f.module.charAt(0).toUpperCase() + f.module.slice(1)) : `${PORTAL_LABEL[f.portal] ?? f.portal} basics`

/** A coloured initials tile, like Microsoft 365 group pictures (stays in the black-and-white palette). */
export function GroupTile({ name, guest, size = 36 }: { name: string; guest?: boolean; size?: number }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
  const shades = ['#18181b', '#3f3f46', '#52525b', '#27272a', '#44403c']
  const bg = guest ? '#a16207' : shades[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % shades.length]
  return <span aria-hidden className="flex shrink-0 items-center justify-center rounded-lg font-semibold text-white" style={{ width: size, height: size, background: bg, fontSize: size * 0.38 }}>{initials || '?'}</span>
}

export function AvatarStack({ people, total }: { people: any[]; total: number }) {
  if (!total) return <span className="text-[12px] text-ink-3">No members</span>
  return (
    <span className="flex items-center">
      {people.map((p, i) => <span key={p.id} className="rounded-full ring-2 ring-surface" style={{ marginLeft: i ? -8 : 0 }}><UserAvatar id={p.id} name={p.name} avatar={p.avatar} size={26} /></span>)}
      <span className="ml-2 text-[12px] text-ink-body">{total}</span>
    </span>
  )
}

/** The slide-in panel from the right (Microsoft 365 style). */
export function Flyout({ open, onClose, wide, children, label }: { open: boolean; onClose: () => void; wide?: boolean; children: ReactNode; label: string }) {
  useEffect(() => {
    if (!open) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement)?.closest?.('[data-co-popover]')) onClose() }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [open])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end co-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={label} className={`co-flyout flex h-full w-full flex-col border-l border-line bg-surface shadow-2xl ${wide ? 'max-w-[880px]' : 'max-w-[720px]'}`}>{children}</div>
    </div>, document.body)
}

// ================================================================== list

export function Groups({ openId }: { openId?: string } = {}) {
  const { data, isLoading, refetch, isFetching } = useApi<any>('/api/admin/groups')
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [type, setType] = useState<'all' | 'standard' | 'guest'>('all')
  const [adding, setAdding] = useState(false)
  const items: any[] = data?.items ?? []
  const shown = items.filter((g) => (type === 'all' || (type === 'guest') === g.is_guest) && (!q || `${g.name} ${g.description}`.toLowerCase().includes(q.toLowerCase())))
  const open = (id: string | null) => nav(id ? `/admin/groups/${id}` : '/admin/groups', { replace: !!openId })
  return (
    <>
      <PageHeader title="Groups" description="People get access through the groups they're in. Open a group to see its members and what it can do." />
      {/* Command bar */}
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface px-2 py-2">
        <button className="btn-ghost btn-sm" onClick={() => setAdding(true)}><Plus aria-hidden className="h-4 w-4" />Add a group</button>
        <button className="btn-ghost btn-sm" onClick={() => refetch()} disabled={isFetching}><RefreshCw aria-hidden className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} />Refresh</button>
        <span className="mx-1 hidden h-5 w-px bg-line sm:block" />
        <div role="radiogroup" aria-label="Group type" className="flex gap-1">
          {([['all', 'All'], ['standard', 'Standard'], ['guest', 'Guest']] as const).map(([v, l]) => (
            <button key={v} role="radio" aria-checked={type === v} onClick={() => setType(v)} className={`rounded-lg px-3 py-1.5 text-[13px] transition ${type === v ? 'bg-muted font-medium text-ink-strong' : 'text-ink-body hover:bg-muted/60'}`}>{l}</button>
          ))}
        </div>
        <span className="ml-auto text-[12px] text-ink-3">{shown.length} item{shown.length === 1 ? '' : 's'}</span>
        <label className="relative w-full sm:w-64">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input className="input h-9 pl-9" placeholder="Search groups" aria-label="Search groups" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>
      <div className="card overflow-hidden">
        {isLoading ? <div className="p-4"><Skeleton className="h-48" /></div> : !shown.length ? <EmptyState title="No groups match" /> : (
          <table className="w-full text-[13px]">
            <thead className="border-b border-line bg-muted/40 text-left text-[12px] text-ink-3">
              <tr><th className="px-4 py-2.5 font-medium">Group name</th><th className="hidden px-4 py-2.5 font-medium md:table-cell">Type</th><th className="px-4 py-2.5 font-medium">Members</th><th className="hidden px-4 py-2.5 font-medium lg:table-cell">Access</th><th className="hidden px-4 py-2.5 font-medium xl:table-cell">Created</th><th className="w-10" /></tr>
            </thead>
            <tbody>
              {byArea(shown).map(([area, list]) => [<AreaRow key={`a-${area}`} area={area} count={list.length} cols={6} />, ...list.map((g) => (
                <tr key={g.id} className={`cursor-pointer border-b border-line last:border-0 transition hover:bg-muted/50 ${openId === g.id ? 'bg-muted/60' : ''}`} onClick={() => open(g.id)}>
                  <td className="px-4 py-3">
                    <button className="flex items-center gap-3 text-left" onClick={(e) => { e.stopPropagation(); open(g.id) }}>
                      <GroupTile name={g.name} guest={g.is_guest} />
                      <span className="min-w-0"><span className="block font-medium text-ink-strong hover:underline">{g.name}</span><span className="block max-w-md truncate text-[12px] text-ink-3">{g.description || 'No description'}</span></span>
                    </button>
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">{g.is_guest ? <Badge tone="warning">Guest</Badge> : <span className="text-ink-body">Standard</span>}</td>
                  <td className="px-4 py-3"><AvatarStack people={g.preview ?? []} total={g.members} /></td>
                  <td className="hidden px-4 py-3 text-ink-body lg:table-cell">{g.features ? `${g.features} feature${g.features === 1 ? '' : 's'}` : 'No access yet'}{g.portals.length ? <span className="text-ink-3"> · {g.portals.map((p: string) => PORTAL_LABEL[p] ?? p).join(', ')}</span> : null}</td>
                  <td className="hidden px-4 py-3 text-ink-3 xl:table-cell">{g.created_at ? date(g.created_at) : '—'}</td>
                  <td className="px-2 py-3 text-ink-3"><ChevronRight aria-hidden className="h-4 w-4" /></td>
                </tr>
              ))])}
            </tbody>
          </table>
        )}
      </div>
      <Flyout open={!!openId} onClose={() => open(null)} label="Group details">{openId && <GroupPanel id={openId} onClose={() => open(null)} />}</Flyout>
      <Flyout open={adding} onClose={() => setAdding(false)} wide label="Add a group"><AddGroup groups={items} onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); open(id) }} /></Flyout>
    </>
  )
}

/** Old route /a/groups/:id → the list with that group's panel open. */
export function GroupEditor({ id }: { id: string }) { return <Groups openId={id} /> }

// ================================================================== the group panel

type Draft = { name: string; description: string; is_guest: boolean; guest_days: number; perms: Set<string>; portals: string[]; member_ids: string[] }

function useDraft(data: any): [Draft | null, (d: Draft) => void] {
  const [d, setD] = useState<Draft | null>(null)
  useEffect(() => {
    if (data) setD({
      name: data.name, description: data.description ?? '', is_guest: !!data.is_guest, guest_days: data.guest_days ?? 14,
      perms: new Set(data.permissions.map((p: any) => `${p.feature}|${p.action}`)), portals: data.portals ?? [], member_ids: data.members.map((m: any) => m.id),
    })
  }, [data])
  return [d, setD]
}

const body = (d: Draft, part: 'general' | 'members' | 'access' | 'settings' | 'all') => {
  const base = { name: d.name.trim(), description: d.description.trim(), is_guest: d.is_guest, guest_days: d.is_guest ? Number(d.guest_days || 14) : null }
  const perms = { permissions: [...d.perms].map((k) => { const [feature, action] = k.split('|'); return { feature, action } }), portals: d.portals }
  if (part === 'general') return base
  if (part === 'members') return { ...base, member_ids: d.member_ids }
  if (part === 'access') return { ...base, ...perms }
  if (part === 'settings') return { ...base, portals: d.portals }
  return { ...base, ...perms, member_ids: d.member_ids }
}

function GroupPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, isLoading } = useApi<any>(`/api/admin/groups/${id}`)
  const { data: catalog } = useApi<any>('/api/admin/catalog')
  const { data: users } = useApi<any>('/api/admin/users')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [tab, setTab] = useState<'general' | 'members' | 'access' | 'settings'>('general')
  const [d, setD] = useDraft(data)
  const [saved, setSaved] = useState<string>('')
  const [del, setDel] = useState(false)
  useEffect(() => { if (data) setSaved(JSON.stringify(body(draftOf(data), 'all'))) }, [data])
  if (isLoading || !d || !catalog) return <div className="p-6"><Skeleton className="h-64" /></div>
  const dirty = JSON.stringify(body(d, 'all')) !== saved
  const save = async () => { if (await run(() => api(`/api/admin/groups/${id}`, { method: 'PUT', body: body(d, 'all') }), 'Group saved. Members see the change within seconds.')) qc.invalidateQueries() }
  const remove = async () => { if (await run(() => api(`/api/admin/groups/${id}`, { method: 'DELETE' }), 'Group deleted.')) { qc.invalidateQueries(); onClose() } }
  const people: any[] = users?.items ?? []
  const featureCount = new Set([...d.perms].map((k) => k.split('|')[0])).size
  return (
    <>
      {/* Header */}
      <div className="border-b border-line px-6 pb-0 pt-5">
        <div className="flex items-start gap-4">
          <GroupTile name={d.name || data.name} guest={d.is_guest} size={56} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[20px] font-semibold text-ink-strong">{data.name}</h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-3">
              <span>{d.is_guest ? 'Guest group' : 'Standard group'}</span><span>·</span>
              <span>{d.member_ids.length} member{d.member_ids.length === 1 ? '' : 's'}</span><span>·</span>
              <span>{featureCount} feature{featureCount === 1 ? '' : 's'}</span>
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              <button className="btn-ghost btn-sm" onClick={() => setTab('members')}><UserPlus aria-hidden className="h-4 w-4" />Add members</button>
              <button className="btn-ghost btn-sm text-error" onClick={() => setDel(true)}><Trash2 aria-hidden className="h-4 w-4" />Delete group</button>
            </div>
          </div>
          <button className="co-icon-btn" aria-label="Close" title="Close" onClick={onClose}><X aria-hidden className="h-5 w-5" /></button>
        </div>
        <div role="tablist" aria-label="Group sections" className="mt-4 flex gap-1">
          {([['general', 'General'], ['members', `Members (${d.member_ids.length})`], ['access', 'Access'], ['settings', 'Settings']] as const).map(([v, l]) => (
            <button key={v} role="tab" aria-selected={tab === v} onClick={() => setTab(v)}
              className={`relative px-3 pb-3 pt-1 text-[14px] transition ${tab === v ? 'font-semibold text-ink-strong' : 'text-ink-body hover:text-ink-strong'}`}>
              {l}{tab === v && <span aria-hidden className="absolute inset-x-2 bottom-0 h-[3px] rounded-full bg-ink-strong" />}
            </button>
          ))}
        </div>
      </div>
      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {tab === 'general' && <GeneralTab d={d} setD={setD} people={people} catalog={catalog} />}
        {tab === 'members' && <MembersTab d={d} setD={setD} people={people} />}
        {tab === 'access' && <AccessTab d={d} setD={setD} catalog={catalog} />}
        {tab === 'settings' && <SettingsTab d={d} setD={setD} catalog={catalog} />}
      </div>
      {/* Save bar */}
      <div className={`flex items-center gap-3 border-t border-line px-6 py-3 ${dirty ? 'bg-muted/60' : ''}`}>
        <span className="flex-1 text-[13px] text-ink-3">{dirty ? 'You have unsaved changes.' : 'All changes saved.'}</span>
        {dirty && <button className="btn-ghost" onClick={() => setD(draftOf(data))}>Discard</button>}
        <button className="btn-primary" disabled={!dirty || busy || !d.name.trim()} onClick={save}><Check aria-hidden className="h-4 w-4" />Save</button>
      </div>
      <Modal open={del} onClose={() => setDel(false)} title={`Delete ${data.name}?`} footer={<><button className="btn-secondary" onClick={() => setDel(false)}>Cancel</button><button className="btn-danger" disabled={busy} onClick={remove}>Delete group</button></>}>
        <p className="text-[14px]">The {d.member_ids.length} member(s) lose everything this group gives them (unless another group gives it too). This can’t be undone.</p>
      </Modal>
    </>
  )
}

function draftOf(data: any): Draft {
  return {
    name: data.name, description: data.description ?? '', is_guest: !!data.is_guest, guest_days: data.guest_days ?? 14,
    perms: new Set(data.permissions.map((p: any) => `${p.feature}|${p.action}`)), portals: data.portals ?? [], member_ids: data.members.map((m: any) => m.id),
  }
}

// ------------------------------------------------------------------ tabs

function Section({ title, description, children, actions }: { title: string; description?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="mb-6">
      <div className="mb-2 flex items-end justify-between gap-3"><div><h3 className="text-[15px] font-semibold text-ink-strong">{title}</h3>{description && <p className="text-[12px] text-ink-3">{description}</p>}</div>{actions}</div>
      {children}
    </section>
  )
}

function GeneralTab({ d, setD, people, catalog }: { d: Draft; setD: (d: Draft) => void; people: any[]; catalog: any }) {
  const members = people.filter((p) => d.member_ids.includes(p.id))
  const areas = [...new Set((catalog.features as any[]).filter((f) => [...d.perms].some((k) => k.startsWith(f.key + '|'))).map(areaOf))]
  return (
    <>
      <Section title="Basic information">
        <div className="space-y-4">
          <Field label="Name" required>{(id) => <input id={id} className="input" value={d.name} maxLength={80} onChange={(e) => setD({ ...d, name: e.target.value })} />}</Field>
          <Field label="Description">{(id) => <textarea id={id} className="input min-h-[80px] py-3" value={d.description} maxLength={300} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder="What is this group for?" />}</Field>
        </div>
      </Section>
      <Section title="Group type" description="Guest groups give time-limited access, for visitors and contractors.">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {[[false, 'Standard', 'For employees. Access lasts until they leave the group.'], [true, 'Guest', 'Access ends automatically after a set number of days.']].map(([v, l, h]: any) => (
            <button key={l} type="button" aria-pressed={d.is_guest === v} onClick={() => setD({ ...d, is_guest: v })}
              className={`rounded-xl border p-3 text-left transition ${d.is_guest === v ? 'border-ink-strong bg-muted' : 'border-line hover:border-ink-3'}`}>
              <span className="flex items-center gap-2 text-[14px] font-medium text-ink-strong">{d.is_guest === v ? <span className="flex h-4 w-4 items-center justify-center rounded-full bg-ink-strong"><span className="h-1.5 w-1.5 rounded-full bg-surface" /></span> : <span className="h-4 w-4 rounded-full border border-ink-4" />}{l}</span>
              <span className="mt-1 block text-[12px] text-ink-3">{h}</span>
            </button>
          ))}
        </div>
        {d.is_guest && <div className="mt-3 max-w-xs"><Field label="Access lasts (days)" required>{(id) => <input id={id} type="number" min={1} max={365} className="input" value={d.guest_days} onChange={(e) => setD({ ...d, guest_days: Number(e.target.value) })} />}</Field></div>}
      </Section>
      <Section title="At a glance">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-xl border border-line p-3"><p className="text-[12px] text-ink-3">Members</p><p className="text-[20px] font-semibold text-ink-strong">{d.member_ids.length}</p><div className="mt-1"><AvatarStack people={members.slice(0, 5)} total={members.length} /></div></div>
          <div className="rounded-xl border border-line p-3 sm:col-span-2"><p className="text-[12px] text-ink-3">Can use</p><p className="mt-1 text-[13px] text-ink-body">{areas.length ? areas.join(' · ') : 'Nothing yet — open Access to choose.'}</p>
            <p className="mt-2 text-[12px] text-ink-3">Sites: {d.portals.length ? d.portals.map((p) => PORTAL_LABEL[p] ?? p).join(', ') : 'none'}</p></div>
        </div>
      </Section>
    </>
  )
}

export function PeoplePicker({ people, exclude, onAdd, onCancel }: { people: any[]; exclude: string[]; onAdd: (ids: string[]) => void; onCancel: () => void }) {
  const [q, setQ] = useState('')
  const [pick, setPick] = useState<string[]>([])
  const list = people.filter((p) => !exclude.includes(p.id) && (!q || `${p.name} ${p.email} ${p.department ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  return (
    <div className="mb-5 rounded-2xl border border-line p-3">
      <label className="relative block"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
        <input autoFocus className="input h-10 pl-9" placeholder="Search by name or email" aria-label="Search people" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      <ul className="mt-2 max-h-64 overflow-y-auto">
        {list.map((p) => {
          const on = pick.includes(p.id)
          return (
            <li key={p.id}><button type="button" role="checkbox" aria-checked={on} onClick={() => setPick(on ? pick.filter((x) => x !== p.id) : [...pick, p.id])}
              className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition ${on ? 'bg-muted' : 'hover:bg-muted/60'}`}>
              <span aria-hidden className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border ${on ? 'border-primary bg-primary text-on-primary' : 'border-ink-4'}`}>{on && <Check className="h-3 w-3" strokeWidth={3} />}</span>
              <UserAvatar id={p.id} name={p.name} avatar={p.avatar} size={30} />
              <span className="min-w-0"><span className="block truncate text-[13px] font-medium text-ink-strong">{p.name}</span><span className="block truncate text-[12px] text-ink-3">{p.email}</span></span>
            </button></li>
          )
        })}
        {!list.length && <li className="px-2 py-3 text-[13px] text-ink-3">No one else to add.</li>}
      </ul>
      <div className="mt-2 flex items-center justify-end gap-2 border-t border-line pt-2">
        <span className="mr-auto text-[12px] text-ink-3">{pick.length} selected</span>
        <button className="btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
        <button className="btn-primary btn-sm" disabled={!pick.length} onClick={() => onAdd(pick)}><UserPlus aria-hidden className="h-4 w-4" />Add {pick.length || ''}</button>
      </div>
    </div>
  )
}

function MembersTab({ d, setD, people }: { d: Draft; setD: (d: Draft) => void; people: any[] }) {
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')
  const members = people.filter((p) => d.member_ids.includes(p.id) && (!q || `${p.name} ${p.email}`.toLowerCase().includes(q.toLowerCase())))
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {!adding && <button className="btn-secondary btn-sm" onClick={() => setAdding(true)}><UserPlus aria-hidden className="h-4 w-4" />Add members</button>}
        <label className="relative ml-auto w-full sm:w-56"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input className="input h-9 pl-9" placeholder="Search members" aria-label="Search members" value={q} onChange={(e) => setQ(e.target.value)} /></label>
      </div>
      {adding && <PeoplePicker people={people} exclude={d.member_ids} onCancel={() => setAdding(false)} onAdd={(ids) => { setD({ ...d, member_ids: [...d.member_ids, ...ids] }); setAdding(false) }} />}
      {!members.length ? <EmptyState title={d.member_ids.length ? 'No members match' : 'No members yet'} text={d.member_ids.length ? undefined : 'Add people to give them this group’s access.'} /> : (
        <ul className="divide-y divide-line rounded-2xl border border-line">
          {members.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
              <UserAvatar id={p.id} name={p.name} avatar={p.avatar} size={34} />
              <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium text-ink-strong">{p.name}</span><span className="block truncate text-[12px] text-ink-3">{p.email}{p.role ? ` · ${roleLabel(p.role)}` : ''}</span></span>
              <button className="btn-ghost btn-sm" aria-label={`Remove ${p.name}`} title="Remove from group" onClick={() => setD({ ...d, member_ids: d.member_ids.filter((x) => x !== p.id) })}><UserMinus aria-hidden className="h-4 w-4" /><span className="hidden sm:inline">Remove</span></button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** Features grouped by area; each feature lists its actions as on/off buttons. */
function AccessEditor({ perms, onChange, catalog }: { perms: Set<string>; onChange: (s: Set<string>) => void; catalog: any }) {
  const [q, setQ] = useState('')
  const [onlyOn, setOnlyOn] = useState(false)
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const areas = useMemo(() => {
    const m = new Map<string, any[]>()
    for (const f of catalog.features as any[]) { const a = areaOf(f); m.set(a, [...(m.get(a) ?? []), f]) }
    return [...m.entries()]
  }, [catalog])
  const has = (f: any, a: string) => perms.has(`${f.key}|${a}`)
  const set = (keys: string[], on: boolean) => { const s = new Set(perms); keys.forEach((k) => (on ? s.add(k) : s.delete(k))); onChange(s) }
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative w-full sm:w-64"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input className="input h-9 pl-9" placeholder="Search features" aria-label="Search features" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <button role="switch" aria-checked={onlyOn} onClick={() => setOnlyOn(!onlyOn)} className={`rounded-lg px-3 py-1.5 text-[13px] ${onlyOn ? 'bg-muted font-medium text-ink-strong' : 'text-ink-body hover:bg-muted/60'}`}>Only what’s on</button>
        <span className="ml-auto flex items-center gap-1 text-[12px] text-ink-3"><Info aria-hidden className="h-3.5 w-3.5" />Admin features can’t be given through groups.</span>
      </div>
      <div className="space-y-3">
        {areas.map(([area, feats]) => {
          const list = feats.filter((f) => (!q || `${f.label} ${area}`.toLowerCase().includes(q.toLowerCase())) && (!onlyOn || f.actions.some((a: string) => has(f, a))))
          if (!list.length) return null
          const onCount = feats.filter((f) => f.actions.some((a: string) => has(f, a))).length
          const keys = feats.flatMap((f) => f.actions.map((a: string) => `${f.key}|${a}`))
          const isClosed = closed.has(area) && !q
          return (
            <div key={area} className="overflow-hidden rounded-2xl border border-line">
              <div className="flex items-center gap-2 bg-muted/40 px-3 py-2">
                <button className="flex flex-1 items-center gap-2 text-left" aria-expanded={!isClosed} onClick={() => { const s = new Set(closed); s.has(area) ? s.delete(area) : s.add(area); setClosed(s) }}>
                  <ChevronDown aria-hidden className={`h-4 w-4 text-ink-3 transition-transform ${isClosed ? '-rotate-90' : ''}`} />
                  <span className="text-[14px] font-semibold text-ink-strong">{area}</span>
                  <span className="text-[12px] text-ink-3">{onCount} of {feats.length} on</span>
                </button>
                <button className="btn-ghost btn-sm" onClick={() => set(keys, true)}>Allow all</button>
                <button className="btn-ghost btn-sm" onClick={() => set(keys, false)} disabled={!onCount}>Clear</button>
              </div>
              {!isClosed && (
                <ul className="divide-y divide-line">
                  {list.map((f) => (
                    <li key={f.key} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center">
                      <span className="min-w-0 flex-1 text-[13px] text-ink-strong">{f.label}<span className="ml-2 text-[11px] text-ink-3">{PORTAL_LABEL[f.portal] ?? f.portal}</span></span>
                      <span className="flex flex-wrap gap-1">
                        {f.actions.map((a: string) => {
                          const on = has(f, a)
                          return <button key={a} type="button" aria-pressed={on} title={ACTION[a]?.hint} onClick={() => set([`${f.key}|${a}`], !on)}
                            className={`flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[12px] transition ${on ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-body hover:border-ink-3'}`}>
                            {on && <Check aria-hidden className="h-3 w-3" strokeWidth={3} />}{ACTION[a]?.label ?? a}
                          </button>
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )
        })}
      </div>
    </>
  )
}

function AccessTab({ d, setD, catalog }: { d: Draft; setD: (d: Draft) => void; catalog: any }) {
  return <>
    <p className="mb-3 text-[13px] text-ink-2">Members can do what’s switched on here. If someone is in several groups, they get everything those groups allow.</p>
    <AccessEditor perms={d.perms} onChange={(perms) => setD({ ...d, perms })} catalog={catalog} />
  </>
}

function PortalToggles({ portals, onChange, catalog }: { portals: string[]; onChange: (p: string[]) => void; catalog: any }) {
  return (
    <ul className="divide-y divide-line rounded-2xl border border-line">
      {(catalog.portals as string[]).map((p) => {
        const on = portals.includes(p)
        return (
          <li key={p} className="flex items-center gap-3 px-3 py-3">
            <span className="min-w-0 flex-1"><span className="block text-[14px] font-medium text-ink-strong">{PORTAL_LABEL[p] ?? p} site</span><span className="block text-[12px] text-ink-3">{PORTAL_HELP[p] ?? ''}</span></span>
            <button role="switch" aria-checked={on} aria-label={`${PORTAL_LABEL[p] ?? p} site`} onClick={() => onChange(on ? portals.filter((x) => x !== p) : [...portals, p])}
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${on ? 'bg-primary' : 'bg-line'}`}>
              <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function SettingsTab({ d, setD, catalog }: { d: Draft; setD: (d: Draft) => void; catalog: any }) {
  return (
    <>
      <Section title="Sites members can open" description="Each site also needs its features switched on under Access. The Company Admin site is never given through a group.">
        <PortalToggles portals={d.portals} onChange={(portals) => setD({ ...d, portals })} catalog={catalog} />
      </Section>
    </>
  )
}

// ================================================================== add a group (wizard)

const STEPS = ['Group type', 'Basics', 'Access', 'Members', 'Review and finish']

function AddGroup({ groups, onClose, onCreated }: { groups: any[]; onClose: () => void; onCreated: (id: string) => void }) {
  const { data: catalog } = useApi<any>('/api/admin/catalog')
  const { data: users } = useApi<any>('/api/admin/users')
  const { busy, run } = useMutate()
  const qc = useQueryClient()
  const [step, setStep] = useState(0)
  const [d, setD] = useState<Draft>({ name: '', description: '', is_guest: false, guest_days: 14, perms: new Set(), portals: ['employee'], member_ids: [] })
  const [copyFrom, setCopyFrom] = useState('')
  const [picking, setPicking] = useState(false)
  const people: any[] = users?.items ?? []
  const taken = groups.some((g) => g.name.trim().toLowerCase() === d.name.trim().toLowerCase())
  const canNext = step === 1 ? !!d.name.trim() && !taken : true
  const copy = async (id: string) => {
    setCopyFrom(id)
    if (!id) { setD({ ...d, perms: new Set(), portals: ['employee'] }); return }
    const g = await api<any>(`/api/admin/groups/${id}`)
    setD({ ...d, perms: new Set(g.permissions.map((p: any) => `${p.feature}|${p.action}`)), portals: g.portals ?? [] })
  }
  const finish = async () => {
    const r = await run(() => api<any>('/api/admin/groups', { body: body(d, 'all') }), `${d.name.trim()} created.`)
    if (r) { qc.invalidateQueries(); onCreated((r as any).id) }
  }
  const areas = catalog ? [...new Set((catalog.features as any[]).filter((f) => [...d.perms].some((k) => k.startsWith(f.key + '|'))).map(areaOf))] : []
  return (
    <div className="flex h-full min-h-0">
      {/* Steps */}
      <nav aria-label="Steps" className="hidden w-56 shrink-0 border-r border-line bg-muted/30 px-5 py-6 md:block">
        <p className="mb-5 text-[15px] font-semibold text-ink-strong">Add a group</p>
        <ol className="space-y-4">
          {STEPS.map((s, i) => (
            <li key={s} className="flex items-center gap-3 text-[13px]" aria-current={i === step ? 'step' : undefined}>
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold ${i < step ? 'border-primary bg-primary text-on-primary' : i === step ? 'border-ink-strong text-ink-strong' : 'border-line text-ink-3'}`}>{i < step ? <Check className="h-3 w-3" strokeWidth={3} /> : i + 1}</span>
              <span className={i === step ? 'font-semibold text-ink-strong' : i < step ? 'text-ink-body' : 'text-ink-3'}>{s}</span>
            </li>
          ))}
        </ol>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 className="text-[18px] font-semibold text-ink-strong">{STEPS[step]}</h2>
          <button className="co-icon-btn" aria-label="Close" onClick={onClose}><X aria-hidden className="h-5 w-5" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {step === 0 && (
            <div className="space-y-2">
              <p className="mb-3 text-[13px] text-ink-2">Choose the kind of group you want.</p>
              {[[false, UsersIcon, 'Standard group', 'For employees. Members keep the access until they’re removed.'], [true, ShieldCheck, 'Guest group', 'For visitors, auditors and contractors. Access ends automatically after a set number of days.']].map(([v, Icon, l, h]: any) => (
                <button key={l} type="button" aria-pressed={d.is_guest === v} onClick={() => setD({ ...d, is_guest: v })}
                  className={`flex w-full items-start gap-3 rounded-2xl border p-4 text-left transition ${d.is_guest === v ? 'border-ink-strong bg-muted' : 'border-line hover:border-ink-3'}`}>
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface ring-1 ring-line"><Icon aria-hidden className="h-5 w-5 text-ink-strong" /></span>
                  <span><span className="block text-[14px] font-semibold text-ink-strong">{l}</span><span className="block text-[13px] text-ink-3">{h}</span></span>
                </button>
              ))}
              {d.is_guest && <div className="max-w-xs pt-2"><Field label="Access lasts (days)" required>{(id) => <input id={id} type="number" min={1} max={365} className="input" value={d.guest_days} onChange={(e) => setD({ ...d, guest_days: Number(e.target.value) })} />}</Field></div>}
            </div>
          )}
          {step === 1 && (
            <div className="max-w-lg space-y-4">
              <Field label="Name" required error={taken ? 'A group with this name already exists.' : undefined}>{(id) => <input id={id} autoFocus className="input" value={d.name} maxLength={80} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="e.g. Branch managers" />}</Field>
              <Field label="Description">{(id) => <textarea id={id} className="input min-h-[90px] py-3" value={d.description} maxLength={300} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder="What is this group for?" />}</Field>
            </div>
          )}
          {step === 2 && catalog && (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-line p-3">
                <Copy aria-hidden className="h-4 w-4 text-ink-3" />
                <span className="text-[13px] text-ink-body">Start from</span>
                <div className="flex flex-wrap gap-1">
                  <button className={`rounded-lg px-3 py-1.5 text-[13px] ${!copyFrom ? 'bg-muted font-medium text-ink-strong' : 'text-ink-body hover:bg-muted/60'}`} onClick={() => copy('')}>Nothing (blank)</button>
                  {groups.map((g) => <button key={g.id} className={`rounded-lg px-3 py-1.5 text-[13px] ${copyFrom === g.id ? 'bg-muted font-medium text-ink-strong' : 'text-ink-body hover:bg-muted/60'}`} onClick={() => copy(g.id)}>{g.name}</button>)}
                </div>
              </div>
              <AccessEditor perms={d.perms} onChange={(perms) => setD({ ...d, perms })} catalog={catalog} />
              <div className="mt-6"><Section title="Sites members can open"><PortalToggles portals={d.portals} onChange={(portals) => setD({ ...d, portals })} catalog={catalog} /></Section></div>
            </>
          )}
          {step === 3 && (
            <>
              {(picking || !d.member_ids.length) ? <PeoplePicker people={people} exclude={d.member_ids} onCancel={() => setPicking(false)} onAdd={(ids) => { setD({ ...d, member_ids: [...d.member_ids, ...ids] }); setPicking(false) }} />
                : <button className="btn-secondary btn-sm mb-3" onClick={() => setPicking(true)}><UserPlus aria-hidden className="h-4 w-4" />Add more</button>}
              {d.member_ids.length > 0 && (
                <ul className="divide-y divide-line rounded-2xl border border-line">
                  {people.filter((p) => d.member_ids.includes(p.id)).map((p) => (
                    <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                      <UserAvatar id={p.id} name={p.name} avatar={p.avatar} size={30} />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-strong">{p.name}<span className="block text-[12px] font-normal text-ink-3">{p.email}</span></span>
                      <button className="co-icon-btn" aria-label={`Remove ${p.name}`} onClick={() => setD({ ...d, member_ids: d.member_ids.filter((x) => x !== p.id) })}><X aria-hidden className="h-4 w-4" /></button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-[12px] text-ink-3">You can also add members later.</p>
            </>
          )}
          {step === 4 && (
            <div className="space-y-3">
              {[
                ['Group type', d.is_guest ? `Guest (access lasts ${d.guest_days} days)` : 'Standard', 0],
                ['Name', d.name, 1], ['Description', d.description || '—', 1],
                ['Access', areas.length ? `${new Set([...d.perms].map((k) => k.split('|')[0])).size} features · ${areas.join(', ')}` : 'Nothing yet', 2],
                ['Sites', d.portals.length ? d.portals.map((p) => PORTAL_LABEL[p] ?? p).join(', ') : 'None', 2],
                ['Members', d.member_ids.length ? people.filter((p) => d.member_ids.includes(p.id)).map((p) => p.name).join(', ') : 'None yet', 3],
              ].map(([k, v, s]: any) => (
                <div key={k} className="flex items-start gap-4 rounded-xl border border-line px-4 py-3">
                  <span className="w-28 shrink-0 text-[13px] text-ink-3">{k}</span>
                  <span className="min-w-0 flex-1 text-[13px] text-ink-strong">{v}</span>
                  <button className="link text-[12px]" onClick={() => setStep(s)}>Edit</button>
                </div>
              ))}
              {!d.perms.size && <Notice tone="warning">This group doesn’t give any access yet. Members won’t see anything new until you switch features on.</Notice>}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-line px-6 py-3">
          {step > 0 && <button className="btn-ghost" onClick={() => setStep(step - 1)}>Back</button>}
          <span className="flex-1" />
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          {step < STEPS.length - 1
            ? <button className="btn-primary" disabled={!canNext} onClick={() => setStep(step + 1)}>Next</button>
            : <button className="btn-primary" disabled={busy || !d.name.trim() || taken} onClick={finish}><Check aria-hidden className="h-4 w-4" />Create group</button>}
        </div>
      </div>
    </div>
  )
}

// ================================================================== groups of one person (like Azure: User → Groups)

/** The groups a person is in: add memberships (side panel), remove selected, open a group. Saved immediately. */
export function UserGroups({ userId, name, memberOf }: { userId: string; name: string; memberOf: string[] }) {
  const { data, isLoading } = useApi<any>('/api/admin/groups')
  const qc = useQueryClient()
  const nav = useNavigate()
  const { busy, run } = useMutate()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<string[]>([])
  const [adding, setAdding] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const all: any[] = data?.items ?? []
  const mine = all.filter((g) => memberOf.includes(g.id) && (!q || `${g.name} ${g.description}`.toLowerCase().includes(q.toLowerCase())))
  const save = async (ids: string[], msg: string) => {
    if (await run(() => api(`/api/admin/users/${userId}/groups`, { method: 'PUT', body: { group_ids: ids } }), msg)) { setSel([]); qc.invalidateQueries() }
  }
  const allOn = mine.length > 0 && mine.every((g) => sel.includes(g.id))
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface px-2 py-2">
        <button className="btn-ghost btn-sm" onClick={() => setAdding(true)}><Plus aria-hidden className="h-4 w-4" />Add memberships</button>
        <button className="btn-ghost btn-sm" disabled={!sel.length || busy} onClick={() => setConfirm(true)}><UserMinus aria-hidden className="h-4 w-4" />Remove memberships{sel.length ? ` (${sel.length})` : ''}</button>
        <span className="ml-auto text-[12px] text-ink-3">{memberOf.length} group{memberOf.length === 1 ? '' : 's'}</span>
        <label className="relative w-full sm:w-56">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input className="input h-9 pl-9" placeholder="Search groups" aria-label="Search this person's groups" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
      </div>
      <div className="card overflow-hidden">
        {isLoading ? <div className="p-4"><Skeleton className="h-32" /></div> : !mine.length ? (
          <EmptyState title={memberOf.length ? 'No groups match' : `${name} isn't in any group`} text={memberOf.length ? undefined : 'Add memberships to give them access.'} />
        ) : (
          <table className="w-full text-[13px]">
            <thead className="border-b border-line bg-muted/40 text-left text-[12px] text-ink-3">
              <tr>
                <th className="w-10 px-4 py-2.5"><button role="checkbox" aria-checked={allOn} aria-label="Select all" onClick={() => setSel(allOn ? [] : mine.map((g) => g.id))}
                  className={`flex h-[18px] w-[18px] items-center justify-center rounded-md border ${allOn ? 'border-primary bg-primary text-on-primary' : 'border-ink-4'}`}>{allOn && <Check className="h-3 w-3" strokeWidth={3} />}</button></th>
                <th className="px-2 py-2.5 font-medium">Group name</th><th className="hidden px-4 py-2.5 font-medium md:table-cell">Type</th><th className="hidden px-4 py-2.5 font-medium sm:table-cell">Membership</th><th className="hidden px-4 py-2.5 font-medium lg:table-cell">Gives</th><th className="px-4 py-2.5 font-medium">Members</th>
              </tr>
            </thead>
            <tbody>
              {byArea(mine).map(([area, list]) => [<AreaRow key={`a-${area}`} area={area} count={list.length} cols={6} />, ...list.map((g) => {
                const on = sel.includes(g.id)
                return (
                  <tr key={g.id} className={`border-b border-line last:border-0 ${on ? 'bg-muted/60' : 'hover:bg-muted/40'}`}>
                    <td className="px-4 py-3"><button role="checkbox" aria-checked={on} aria-label={`Select ${g.name}`} onClick={() => setSel(on ? sel.filter((x) => x !== g.id) : [...sel, g.id])}
                      className={`flex h-[18px] w-[18px] items-center justify-center rounded-md border ${on ? 'border-primary bg-primary text-on-primary' : 'border-ink-4'}`}>{on && <Check className="h-3 w-3" strokeWidth={3} />}</button></td>
                    <td className="px-2 py-3"><button className="flex items-center gap-3 text-left" onClick={() => nav(`/admin/groups/${g.id}`)}>
                      <GroupTile name={g.name} guest={g.is_guest} size={32} />
                      <span className="min-w-0"><span className="block font-medium text-ink-strong hover:underline">{g.name}</span><span className="block max-w-xs truncate text-[12px] text-ink-3">{g.description}</span></span>
                    </button></td>
                    <td className="hidden px-4 py-3 md:table-cell">{g.is_guest ? <Badge tone="warning">Guest</Badge> : 'Standard'}</td>
                    <td className="hidden px-4 py-3 text-ink-body sm:table-cell">Assigned</td>
                    <td className="hidden px-4 py-3 text-ink-body lg:table-cell">{g.features} feature{g.features === 1 ? '' : 's'}{g.portals.length ? <span className="text-ink-3"> · {g.portals.map((p: string) => PORTAL_LABEL[p] ?? p).join(', ')}</span> : null}</td>
                    <td className="px-4 py-3"><AvatarStack people={g.preview ?? []} total={g.members} /></td>
                  </tr>
                )
              })])}
            </tbody>
          </table>
        )}
      </div>
      <Flyout open={adding} onClose={() => setAdding(false)} label="Add memberships">
        <AddMemberships groups={all.filter((g) => !memberOf.includes(g.id))} name={name} busy={busy} onClose={() => setAdding(false)}
          onAdd={async (ids) => { await save([...memberOf, ...ids], `${name} added to ${ids.length} group${ids.length === 1 ? '' : 's'}. The change applies within seconds.`); setAdding(false) }} />
      </Flyout>
      <Modal open={confirm} onClose={() => setConfirm(false)} title="Remove memberships?"
        footer={<><button className="btn-secondary" onClick={() => setConfirm(false)}>Cancel</button><button className="btn-danger" disabled={busy} onClick={async () => { await save(memberOf.filter((x) => !sel.includes(x)), `${name} removed from ${sel.length} group${sel.length === 1 ? '' : 's'}.`); setConfirm(false) }}>Remove</button></>}>
        <p className="text-[14px]">{name} will be removed from {all.filter((g) => sel.includes(g.id)).map((g) => g.name).join(', ')} and lose what those groups give (unless another group gives it too).</p>
      </Modal>
    </>
  )
}

function AddMemberships({ groups, name, busy, onClose, onAdd }: { groups: any[]; name: string; busy: boolean; onClose: () => void; onAdd: (ids: string[]) => void }) {
  const [q, setQ] = useState('')
  const [pick, setPick] = useState<string[]>([])
  const list = groups.filter((g) => !q || `${g.name} ${g.description}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <>
      <div className="flex items-start justify-between border-b border-line px-6 py-4">
        <div><h2 className="text-[18px] font-semibold text-ink-strong">Add memberships</h2><p className="text-[13px] text-ink-3">Choose groups for {name}.</p></div>
        <button className="co-icon-btn" aria-label="Close" onClick={onClose}><X aria-hidden className="h-5 w-5" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <label className="relative mb-3 block"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input autoFocus className="input h-10 pl-9" placeholder="Search groups" aria-label="Search groups" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        {!list.length ? <EmptyState title={groups.length ? 'No groups match' : 'Already in every group'} /> : (
          <ul className="space-y-1">
            {list.map((g) => {
              const on = pick.includes(g.id)
              return (
                <li key={g.id}><button type="button" role="checkbox" aria-checked={on} onClick={() => setPick(on ? pick.filter((x) => x !== g.id) : [...pick, g.id])}
                  className={`flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition ${on ? 'bg-muted' : 'hover:bg-muted/60'}`}>
                  <span aria-hidden className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border ${on ? 'border-primary bg-primary text-on-primary' : 'border-ink-4'}`}>{on && <Check className="h-3 w-3" strokeWidth={3} />}</span>
                  <GroupTile name={g.name} guest={g.is_guest} size={32} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium text-ink-strong">{g.name}{g.is_guest && <span className="ml-2 text-[11px] font-normal text-warning-ink">Guest</span>}</span><span className="block truncate text-[12px] text-ink-3">{g.description || `${g.features} features`}</span></span>
                  <span className="shrink-0 text-[12px] text-ink-3">{g.members} member{g.members === 1 ? '' : 's'}</span>
                </button></li>
              )
            })}
          </ul>
        )}
      </div>
      <div className="flex items-center gap-2 border-t border-line px-6 py-3">
        <span className="flex-1 text-[13px] text-ink-3">{pick.length} selected</span>
        <button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={!pick.length || busy} onClick={() => onAdd(pick)}><Plus aria-hidden className="h-4 w-4" />Add</button>
      </div>
    </>
  )
}
