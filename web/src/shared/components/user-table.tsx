// User list (reference: "User Details" table): picture + name + description, email, role, outlined
// status, added, last active, an Access switch and a ⋮ menu; checkboxes with bulk actions; filters;
// "Showing 1-10 from 56" with Previous / Next. Used by Company Admin → Users and the console.
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Eye, MoreVertical, Pencil, Search, ShieldOff, ShieldCheck, Trash2 } from 'lucide-react'
import { UserAvatar } from '@/shared/components/avatar'
import { DateFilter, DateRange, FilterBanner, FilterMenu, Tick, dateBounds, dateLabel } from '@/shared/components/filters'
import { EmptyState, ErrorState, Skeleton } from '@/shared/components/ui'
import { date, relative } from '@/shared/lib/format'

export type UserRowT = {
  id: string; name: string; sub?: string | null; email: string; role: string; status: string; department?: string | null
  created_at?: string | null; last_active?: string | null; avatar?: string | null; is_head?: boolean | number; photoUrl?: string
}
export type MenuItem = { label: string; icon?: any; onClick: () => void; danger?: boolean }

const STATUS: Record<string, string> = {
  active: 'border-success/50 text-success-ink', invited: 'border-primary/50 text-primary-medium', suspended: 'border-error/50 text-error-ink',
}
const statusLabel = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** On / off switch (the reference's Access toggle). */
export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={(e) => { e.stopPropagation(); onChange(!on) }}
      className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'bg-success' : 'bg-line'}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  )
}

function RowMenu({ items }: { items: MenuItem[] }) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!pos) return
    const close = () => setPos(null)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('mousedown', close); window.addEventListener('scroll', close, true); window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('scroll', close, true); window.removeEventListener('keydown', esc) }
  }, [pos])
  const open = () => { const r = btn.current!.getBoundingClientRect(); setPos({ top: r.bottom + 6, left: Math.max(8, r.right - 190) }) }
  return (
    <>
      <button ref={btn} type="button" onClick={(e) => { e.stopPropagation(); pos ? setPos(null) : open() }} aria-haspopup="menu" aria-expanded={!!pos} aria-label="Actions"
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-line text-ink-2 hover:bg-muted hover:text-ink-strong"><MoreVertical aria-hidden className="h-4 w-4" /></button>
      {pos && createPortal(
        <div role="menu" className="co-rise fixed z-50 w-[190px] rounded-2xl border border-line bg-surface p-1.5 shadow-pop [animation-duration:.15s]" style={pos} onMouseDown={(e) => e.stopPropagation()}>
          {items.map((m) => (
            <button key={m.label} role="menuitem" type="button" onClick={() => { setPos(null); m.onClick() }}
              className={`flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-[13px] ${m.danger ? 'text-error hover:bg-error-bg' : 'text-ink-body hover:bg-muted hover:text-ink-strong'}`}>
              {m.icon && <m.icon aria-hidden className="h-4 w-4" />}{m.label}
            </button>
          ))}
        </div>, document.body)}
    </>
  )
}

export function UserTable({ title = 'User details', rows, loading, error, onRetry, onView, onEdit, onAccess, canAccess, onDelete, menu, actions, extra, emptyText, pageSize = 10, groupBy }: {
  title?: string; rows?: UserRowT[]; loading?: boolean; error?: Error | null; onRetry?: () => void
  onView?: (r: UserRowT) => void; onEdit?: (r: UserRowT) => void
  /** Turn a person's access on (true) or off (false). */
  onAccess?: (r: UserRowT, on: boolean) => Promise<unknown>
  /** Delete one or many (opens the confirmation with a code). */
  onDelete?: (rows: UserRowT[]) => void
  canAccess?: (r: UserRowT) => boolean
  /** Replace the ⋮ menu. */
  menu?: (r: UserRowT) => MenuItem[]
  actions?: ReactNode
  /** One extra column (e.g. guests' access end date). */
  extra?: { header: string; render: (r: UserRowT) => ReactNode }
  emptyText?: string; pageSize?: number
  /** People under a heading per group (e.g. department), groups A–Z, those without one last. */
  groupBy?: (r: UserRowT) => string | null | undefined
}) {
  const all = rows ?? []
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [range, setRange] = useState<DateRange>(null)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)
  const facet = (key: 'role' | 'status' | 'department', label: string) => {
    const counts = new Map<string, number>()
    for (const r of all) { const v = r[key]; if (v) counts.set(v, (counts.get(v) ?? 0) + 1) }
    return counts.size > 1 ? { key, label, options: [...counts.entries()].map(([value, count]) => ({ value, label: key === 'status' ? statusLabel(value) : value, count })) } : null
  }
  const facets = [facet('status', 'Status'), facet('role', 'Role'), facet('department', 'Department')].filter(Boolean) as { key: 'role' | 'status' | 'department'; label: string; options: any[] }[]
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase()
    const b = dateBounds(range)
    return all.filter((r) => (!s || `${r.name} ${r.email} ${r.sub ?? ''} ${r.department ?? ''}`.toLowerCase().includes(s))
      && Object.entries(picked).every(([k, v]) => !v.length || v.includes(String((r as any)[k] ?? '')))
      && (!b || ((r.created_at ?? '').slice(0, 10) >= b[0] && (r.created_at ?? '').slice(0, 10) <= b[1])))
      .map((r, i) => [r, i] as const)
      .sort((a, b) => { if (!groupBy) return a[1] - b[1]; const x = groupBy(a[0]) || '', y = groupBy(b[0]) || ''; return x === y ? a[1] - b[1] : !x ? 1 : !y ? -1 : x.localeCompare(y) })
      .map(([r]) => r)
  }, [all, q, picked, range, groupBy])
  const groupCount = useMemo(() => {
    const m = new Map<string, number>()
    if (groupBy) for (const r of filtered) { const k = groupBy(r) || ''; m.set(k, (m.get(k) ?? 0) + 1) }
    return m
  }, [filtered, groupBy])
  useEffect(() => setPage(0), [q, picked, range, all.length])
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const shown = filtered.slice(page * pageSize, page * pageSize + pageSize)
  const chips = [
    ...(q ? [{ key: 'q', label: `Search: “${q}”`, onRemove: () => setQ('') }] : []),
    ...Object.entries(picked).flatMap(([k, vals]) => vals.map((v) => ({ key: `${k}:${v}`, label: `${facets.find((f) => f.key === k)?.label ?? k}: ${k === 'status' ? statusLabel(v) : v}`, onRemove: () => setPicked((p) => ({ ...p, [k]: p[k].filter((x) => x !== v) })) }))),
    ...(range ? [{ key: 'date', label: `Added: ${dateLabel(range)}`, onRemove: () => setRange(null) }] : []),
  ]
  const clearAll = () => { setQ(''); setPicked({}); setRange(null) }
  const allOnPage = shown.length > 0 && shown.every((r) => sel.has(r.id))
  const toggleAll = () => setSel((s) => { const n = new Set(s); shown.forEach((r) => (allOnPage ? n.delete(r.id) : n.add(r.id))); return n })
  const bulk = async (on: boolean) => {
    if (!onAccess) return
    const targets = all.filter((r) => sel.has(r.id) && (canAccess?.(r) ?? true) && (on ? r.status === 'suspended' : r.status !== 'suspended'))
    if (!targets.length) return
    if (!on && !confirm(`Suspend access for ${targets.length} ${targets.length === 1 ? 'person' : 'people'}? They are signed out at once.`)) return
    setBusy(true)
    try { for (const r of targets) await onAccess(r, on) } finally { setBusy(false); setSel(new Set()) }
  }
  const defaultMenu = (r: UserRowT): MenuItem[] => [
    ...(onView ? [{ label: 'View profile', icon: Eye, onClick: () => onView(r) }] : []),
    ...(onEdit ? [{ label: 'Edit details', icon: Pencil, onClick: () => onEdit(r) }] : []),
    ...(onAccess && (canAccess?.(r) ?? true) ? [r.status === 'suspended'
      ? { label: 'Restore access', icon: ShieldCheck, onClick: () => onAccess(r, true) }
      : { label: 'Suspend user', icon: ShieldOff, danger: true, onClick: () => { if (confirm(`Suspend ${r.name}? They are signed out at once.`)) onAccess(r, false) } }] : []),
    ...(onDelete && (canAccess?.(r) ?? true) ? [{ label: 'Delete user', icon: Trash2, danger: true, onClick: () => onDelete([r]) }] : []),
  ]
  const head = 'whitespace-nowrap bg-bg px-3 py-3 text-left text-[12px] font-normal text-ink-2 first:rounded-l-xl last:rounded-r-xl'

  return (
    <section className="card">
      <div className="flex flex-wrap items-center gap-2 px-5 pt-5">
        <h2 className="mr-1 flex items-center gap-2 text-[17px] font-semibold text-ink-strong">{title}<span className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium text-ink-2">{all.length}</span></h2>
        <span className="flex-1" />
        {actions}
      </div>
      {/* Search on the left; filters (and bulk actions) on the right. */}
      <div className="flex flex-wrap items-center gap-2 px-5 pb-3 pt-3">
        <div className="relative w-full sm:w-72">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input aria-label="Search people" type="search" className="input h-9 rounded-xl border-line bg-surface pl-9" placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
          {sel.size > 0 && (onAccess || onDelete) && (
            <div className="mr-2 flex items-center gap-2 text-[12px] text-ink-2">
              <span>{sel.size} selected</span>
              {onAccess && <button className="btn-secondary btn-sm" disabled={busy} onClick={() => bulk(true)}><ShieldCheck aria-hidden className="h-3.5 w-3.5" />Restore access</button>}
              {onAccess && <button className="btn btn-sm border border-error/40 text-error hover:bg-error-bg" disabled={busy} onClick={() => bulk(false)}><ShieldOff aria-hidden className="h-3.5 w-3.5" />Suspend</button>}
              {onDelete && <button className="btn-danger btn-sm" disabled={busy} onClick={() => { const rows = all.filter((r) => sel.has(r.id) && (canAccess?.(r) ?? true)); if (rows.length) onDelete(rows) }}><Trash2 aria-hidden className="h-3.5 w-3.5" />Delete</button>}
            </div>
          )}
          {facets.map((f) => <FilterMenu key={f.key} label={f.label} options={f.options} selected={picked[f.key] ?? []} onChange={(v) => setPicked((p) => ({ ...p, [f.key]: v }))} />)}
          {all.some((r) => r.created_at) && <DateFilter label="Added" value={range} onChange={setRange} />}
        </div>
      </div>
      <FilterBanner chips={chips} shown={filtered.length} total={all.length} onClear={clearAll} />
      {error ? <div className="p-4"><ErrorState error={error} onRetry={onRetry} /></div> : (
        <div className="overflow-x-auto px-4">
          <table className="w-full min-w-[900px] border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={`${head} w-10`}><button type="button" role="checkbox" aria-checked={allOnPage} aria-label="Select all on this page" onClick={toggleAll} className="cursor-pointer"><Tick on={allOnPage} /></button></th>
                <th className={head}>User name</th><th className={head}>Email address</th><th className={head}>User role</th><th className={head}>Status</th>
                <th className={head}>Added</th><th className={head}>Last active</th>{extra && <th className={head}>{extra.header}</th>}
                {onAccess && <th className={head}>Access</th>}<th className={`${head} text-right`}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading && Array.from({ length: 5 }).map((_, i) => <tr key={i}><td colSpan={10} className="border-b border-line px-3 py-4"><Skeleton /></td></tr>)}
              {!loading && shown.map((r, i) => {
                const on = r.status !== 'suspended'
                const can = !!onAccess && (canAccess?.(r) ?? true)
                const grp = groupBy ? groupBy(r) || '' : null
                const heading = grp !== null && (i === 0 || (groupBy!(shown[i - 1]) || '') !== grp)
                return [heading && (
                  <tr key={`group-${grp}`}><td colSpan={10} className="border-b border-line px-3 pb-2 pt-4 text-[12px] font-semibold uppercase tracking-wide text-ink-2">
                    {grp || 'No department'} <span className="font-normal normal-case tracking-normal text-ink-3">· {groupCount.get(grp!) ?? 0}</span>
                  </td></tr>
                ), (
                  <tr key={r.id} onClick={onView ? () => onView(r) : undefined} className={`text-[13px] text-ink-body ${onView ? 'cursor-pointer hover:bg-bg/60' : ''} ${sel.has(r.id) ? 'bg-primary-tint/50' : ''}`}>
                    <td className="border-b border-line px-3 py-3" onClick={(e) => e.stopPropagation()}>
                      <button type="button" role="checkbox" aria-checked={sel.has(r.id)} aria-label={`Select ${r.name}`} className="cursor-pointer"
                        onClick={() => setSel((s) => { const n = new Set(s); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n })}><Tick on={sel.has(r.id)} /></button>
                    </td>
                    <td className="border-b border-line px-3 py-3">
                      <span className="flex items-center gap-3">
                        <UserAvatar id={r.id} name={r.name} avatar={r.avatar} head={r.is_head} size={36} photoUrl={r.photoUrl} />
                        <span className="min-w-0"><span className="block truncate font-medium text-ink-strong">{r.name}</span><span className="block truncate text-[11px] text-ink-3">{r.sub || (r.is_head ? 'Head of department' : '—')}</span></span>
                      </span>
                    </td>
                    <td className="border-b border-line px-3 py-3 text-ink-2">{r.email}</td>
                    <td className="border-b border-line px-3 py-3 font-medium text-ink-strong">{r.role}</td>
                    <td className="border-b border-line px-3 py-3"><span className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-medium ${STATUS[r.status] ?? 'border-line text-ink-2'}`}>{statusLabel(r.status)}</span></td>
                    <td className="border-b border-line px-3 py-3 text-ink-2">{date(r.created_at)}</td>
                    <td className="border-b border-line px-3 py-3 font-medium text-ink-strong">{r.last_active ? relative(r.last_active) : <span className="font-normal text-ink-3">Never</span>}</td>
                    {extra && <td className="border-b border-line px-3 py-3">{extra.render(r)}</td>}
                    {onAccess && <td className="border-b border-line px-3 py-3" onClick={(e) => e.stopPropagation()}>
                      <Switch on={on} disabled={!can} label={`Access for ${r.name}`} onChange={(v) => { if (!v && !confirm(`Suspend ${r.name}? They are signed out at once.`)) return; onAccess(r, v) }} />
                    </td>}
                    <td className="border-b border-line px-3 py-3 text-right" onClick={(e) => e.stopPropagation()}><span className="inline-flex"><RowMenu items={(menu ?? defaultMenu)(r)} /></span></td>
                  </tr>
                )]
              })}
            </tbody>
          </table>
          {!loading && !filtered.length && <EmptyState title={chips.length ? 'No one matches' : 'No users yet'} text={chips.length ? 'Try a different search or clear the filters.' : emptyText} action={chips.length ? <button className="btn-secondary btn-sm" onClick={clearAll}>Clear all filters</button> : undefined} />}
        </div>
      )}
      {!loading && !error && filtered.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4 text-[13px] text-ink-2">
          <span>Showing <b className="font-semibold text-ink-strong">{page * pageSize + 1}–{Math.min(filtered.length, (page + 1) * pageSize)}</b> from <b className="font-semibold text-ink-strong">{filtered.length}</b></span>
          <div className="flex gap-2">
            <button className="btn-ghost btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
            <button className="btn-primary btn-sm px-5" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </div>
      )}
    </section>
  )
}
