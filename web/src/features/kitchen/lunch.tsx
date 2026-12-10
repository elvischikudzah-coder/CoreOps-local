// Lunch (Kitchen module): dietary needs, daily dishes, attendance sheets (tabs like the old Excel
// workbook) with the Microsoft 365 copy, requests per day, and ordering on someone's behalf.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarDays, CloudUpload, Download, ExternalLink, Pencil, Plus, RefreshCw, Salad, Trash2, UserRound, UtensilsCrossed, X } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Badge, Card, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { DateInput, Select } from '@/shared/components/pickers'
import { date, dateTime, num, relative, todayISO } from '@/shared/lib/format'

const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const dietLabel = (raw?: string | null, note?: string | null) => {
  let items: string[] = []
  try { items = raw ? JSON.parse(raw) : [] } catch { /* ignore */ }
  return [...items, note].filter(Boolean).join(' · ')
}

// ------------------------------------------------------------------ dietary needs

export function DietaryDialog({ open, onClose, first }: { open: boolean; onClose: () => void; first?: boolean }) {
  const { data } = useApi<any>(open ? '/api/meals/dietary' : null)
  const { busy, run } = useMutate()
  const qc = useQueryClient()
  const [items, setItems] = useState<string[]>([])
  const [note, setNote] = useState('')
  useEffect(() => { if (data) { setItems(data.items ?? []); setNote(data.note ?? '') } }, [data])
  const save = async (list: string[]) => {
    if (await run(() => api('/api/meals/dietary', { method: 'PUT', body: { items: list, note } }), 'Dietary needs saved.')) { qc.invalidateQueries(); onClose() }
  }
  return (
    <Modal open={open} onClose={onClose} title={first ? 'Before your first order' : 'Dietary needs'}
      footer={<><button className="btn-ghost" onClick={() => save([])} disabled={busy}>{first ? 'No special needs' : 'Clear'}</button><button className="btn-primary" onClick={() => save(items)} disabled={busy}>Save</button></>}>
      <p className="mb-3 text-[13px] text-ink-2">Tell the kitchen about anything they should know. They see it with every lunch you order. You can change it any time.</p>
      <div className="flex flex-wrap gap-2">
        {(data?.options ?? []).map((o: string) => {
          const on = items.includes(o)
          return <button key={o} type="button" aria-pressed={on} onClick={() => setItems(on ? items.filter((x) => x !== o) : [...items, o])}
            className={`rounded-full border px-3 py-1.5 text-[13px] transition ${on ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-body hover:border-ink-3'}`}>{o}</button>
        })}
      </div>
      <div className="mt-4"><Field label="Anything else (allergies, foods to avoid)">{(id) => <input id={id} className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. allergic to peanuts" />}</Field></div>
    </Modal>
  )
}

// ------------------------------------------------------------------ requests per day (replaces two dashboard cards)

export function RequestsPerDayCard({ className = '' }: { className?: string }) {
  const { data } = useApi<any>('/api/kitchen/requests?days=7')
  const days: any[] = data?.days ?? []
  const max = Math.max(1, ...days.map((d) => d.requests))
  const today = days[days.length - 1]
  return (
    <div className={`co-statcard col-span-2 row-span-4 rounded-2xl bg-muted/60 p-4 ${className}`}>
      <div className="flex items-start justify-between">
        <div>
          <p className="text-[14px] font-medium text-ink-strong">Lunch requests per day</p>
          <p className="text-[12px] text-ink-3">The last 7 days · today {num(today?.requests ?? 0)}{today?.guests ? ` (${today.guests} guests)` : ''}</p>
        </div>
        <span className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface"><UtensilsCrossed aria-hidden className="h-4 w-4 text-ink-body" /></span>
      </div>
      <ol className="mt-3 grid grid-cols-7 items-end gap-2" aria-label="Requests per day">
        {days.map((d) => (
          <li key={d.date} className="flex flex-col items-center gap-1" title={`${date(d.date)}: ${d.requests} request(s)${d.guests ? `, ${d.guests} guests` : ''}`}>
            <span className="tabular text-[12px] font-semibold text-ink-strong">{d.requests}</span>
            <span className="flex h-16 w-full items-end overflow-hidden rounded-lg bg-surface">
              <span className="w-full rounded-lg bg-primary transition-all" style={{ height: `${Math.max(4, (d.requests / max) * 100)}%`, opacity: d.date === today?.date ? 1 : 0.55 }} />
            </span>
            <span className="text-[11px] text-ink-3">{new Date(d.date + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short' })}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

// ------------------------------------------------------------------ daily dishes

export function KitchenDishes() {
  // Meals are added for today and tomorrow only.
  const days = [todayISO(), addDays(todayISO(), 1)]
  const { data, isLoading } = useApi<any>(`/api/kitchen/dishes?from=${days[0]}&to=${days[1]}`)
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [draft, setDraft] = useState<Record<string, { name: string; description: string }>>({})
  const [editing, setEditing] = useState<{ id: string; name: string; description: string } | null>(null)
  const items: any[] = data?.items ?? []
  const add = async (d: string) => {
    const f = draft[d]
    if (!f?.name.trim()) return
    if (await run(() => api('/api/kitchen/dishes', { body: { date: d, name: f.name, description: f.description } }), 'Dish added.')) { setDraft({ ...draft, [d]: { name: '', description: '' } }); qc.invalidateQueries() }
  }
  const remove = async (id: string) => { if (await run(() => api(`/api/kitchen/dishes/${id}`, { method: 'DELETE' }), 'Dish removed.')) qc.invalidateQueries() }
  const saveEdit = async () => { if (editing && await run(() => api(`/api/kitchen/dishes/${editing.id}`, { method: 'PUT', body: editing }), 'Dish updated.')) { setEditing(null); qc.invalidateQueries() } }
  return (
    <>
      <PageHeader title="Daily dishes" description="What the kitchen serves for lunch today and tomorrow. Add as many dishes as you like; people pick one when they order or accept a suggestion." />
      {isLoading ? <Skeleton className="h-64" /> : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {days.map((d) => {
            const list = items.filter((i) => i.dish_date === d)
            const isToday = d === todayISO()
            return (
              <Card key={d} title={<span className="flex items-center gap-2">{new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' })}<Badge tone="blue">{isToday ? 'Today' : 'Tomorrow'}</Badge></span>}
                description={`${list.length} dish${list.length === 1 ? '' : 'es'}`}>
                <ul className="space-y-2">
                  {list.map((i) => (
                    <li key={i.id} className="flex items-start gap-2 rounded-xl border border-line px-3 py-2">
                      <Salad aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
                      <span className="min-w-0 flex-1"><span className="block text-[13px] font-medium text-ink-strong">{i.name}</span>{i.description && <span className="block text-[12px] text-ink-3">{i.description}</span>}{(i.orders > 0 || i.suggested > 0) && <span className="block text-[11px] text-ink-3">{[i.orders > 0 && `${i.orders} ordered`, i.suggested > 0 && `${i.suggested} waiting for a reply`].filter(Boolean).join(' · ')}</span>}</span>
                      {data?.can_edit && <>
                        <button className="co-icon-btn" aria-label={`Edit ${i.name}`} title="Edit" onClick={() => setEditing({ id: i.id, name: i.name, description: i.description ?? '' })}><Pencil aria-hidden className="h-3.5 w-3.5" /></button>
                        <button className="co-icon-btn" aria-label={`Remove ${i.name}`} title="Remove" disabled={busy} onClick={() => remove(i.id)}><Trash2 aria-hidden className="h-3.5 w-3.5" /></button>
                      </>}
                    </li>
                  ))}
                  {!list.length && <li className="text-[13px] text-ink-3">No dishes yet.</li>}
                </ul>
                {data?.can_edit && (
                  <form className="mt-3 space-y-2 border-t border-line pt-3" onSubmit={(e) => { e.preventDefault(); add(d) }}>
                    <input className="input h-10" aria-label={`New dish for ${date(d)}`} placeholder="Add a dish, e.g. Sadza and beef stew" value={draft[d]?.name ?? ''} maxLength={80}
                      onChange={(e) => setDraft({ ...draft, [d]: { name: e.target.value, description: draft[d]?.description ?? '' } })} />
                    {draft[d]?.name && <input className="input h-10" aria-label="Description" placeholder="Description (optional)" value={draft[d]?.description ?? ''} maxLength={200}
                      onChange={(e) => setDraft({ ...draft, [d]: { name: draft[d]?.name ?? '', description: e.target.value } })} />}
                    <button className="btn-secondary btn-sm w-full" disabled={busy || !draft[d]?.name?.trim()}><Plus aria-hidden className="h-3.5 w-3.5" />Add dish</button>
                  </form>
                )}
              </Card>
            )
          })}
        </div>
      )}
      <Modal open={!!editing} onClose={() => setEditing(null)} title="Edit dish" footer={<><button className="btn-ghost" onClick={() => setEditing(null)}>Cancel</button><button className="btn-primary" disabled={busy || !editing?.name.trim()} onClick={saveEdit}>Save</button></>}>
        {editing && <div className="space-y-3">
          <Field label="Dish" required>{(id) => <input id={id} className="input" value={editing.name} maxLength={80} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />}</Field>
          <Field label="Description">{(id) => <input id={id} className="input" value={editing.description} maxLength={200} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />}</Field>
        </div>}
      </Modal>
    </>
  )
}

// ------------------------------------------------------------------ sheets (Excel-style tabs)

function SheetDialog({ open, onClose, sheet, suggest }: { open: boolean; onClose: () => void; sheet: any | null; suggest: { start: string; end: string } }) {
  const { busy, run } = useMutate()
  const qc = useQueryClient()
  const [f, setF] = useState({ start: '', end: '', weekdays: [1, 2, 3, 4, 5] as number[] })
  useEffect(() => { if (open) setF(sheet ? { start: sheet.start, end: sheet.end, weekdays: sheet.weekdays } : { ...suggest, weekdays: [1, 2, 3, 4, 5] }) }, [open, sheet])
  const save = async () => {
    const ok = await run(() => api(sheet ? `/api/kitchen/sheets/${sheet.id}` : '/api/kitchen/sheets', { method: sheet ? 'PUT' : 'POST', body: f }), sheet ? 'Sheet updated.' : 'Sheet added.')
    if (ok) { qc.invalidateQueries(); onClose() }
  }
  const remove = async () => { if (sheet && await run(() => api(`/api/kitchen/sheets/${sheet.id}`, { method: 'DELETE' }), 'Sheet removed.')) { qc.invalidateQueries(); onClose() } }
  return (
    <Modal open={open} onClose={onClose} title={sheet ? `Edit ${sheet.title}` : 'New sheet'}
      footer={<>{sheet && <button className="btn-ghost mr-auto text-error" onClick={remove} disabled={busy}><Trash2 aria-hidden className="h-4 w-4" />Delete sheet</button>}<button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy || !f.start || !f.end || !f.weekdays.length}>Save</button></>}>
      <p className="mb-3 text-[13px] text-ink-2">Choose the days this sheet captures for everyone. Lunch orders and meals marked by the kitchen fill it in automatically.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="From" required>{(id) => <DateInput id={id} className="input" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />}</Field>
        <Field label="To" required>{(id) => <DateInput id={id} className="input" value={f.end} min={f.start} onChange={(e) => setF({ ...f, end: e.target.value })} />}</Field>
      </div>
      <p className="label mt-4">Days of the week captured</p>
      <div className="flex flex-wrap gap-2">
        {[1, 2, 3, 4, 5, 6, 0].map((d) => {
          const on = f.weekdays.includes(d)
          return <button key={d} type="button" aria-pressed={on} onClick={() => setF({ ...f, weekdays: on ? f.weekdays.filter((x) => x !== d) : [...f.weekdays, d] })}
            className={`h-9 min-w-[52px] rounded-xl border px-3 text-[13px] ${on ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-body hover:border-ink-3'}`}>{WEEKDAYS[d]}</button>
        })}
      </div>
    </Modal>
  )
}

export function LunchSheets() {
  const { data, isLoading } = useApi<any>('/api/kitchen/sheets')
  const sheets: any[] = data?.items ?? []
  const [active, setActive] = useState<string | null>(null)
  const [dialog, setDialog] = useState<{ open: boolean; sheet: any | null }>({ open: false, sheet: null })
  const [q, setQ] = useState('')
  useEffect(() => { if (sheets.length && !sheets.some((s) => s.id === active)) setActive((sheets.find((s) => s.current) ?? sheets[sheets.length - 1]).id) }, [data])
  const { data: g, isLoading: gl } = useApi<any>(active ? `/api/kitchen/sheets/${active}` : null)
  const last = sheets[sheets.length - 1]
  const suggest = last ? { start: addDays(last.end, 1), end: addDays(addDays(last.end, 1), 31) } : { start: todayISO(), end: addDays(todayISO(), 30) }
  const rows: any[] = useMemo(() => (g?.rows ?? []).filter((r: any) => !q || `${r.name} ${r.number}`.toLowerCase().includes(q.toLowerCase())), [g, q])
  const days: string[] = g?.days ?? []
  const m = data?.m365
  return (
    <>
      <PageHeader title="Lunch sheets" description="One sheet per period, like the tabs of the old Excel workbook. 1 means the person had lunch. Filled in automatically from orders and the kitchen's marks."
        actions={<>
          <a className="btn-secondary" href="/api/kitchen/workbook.xlsx"><Download aria-hidden className="h-4 w-4" />Download workbook</a>
          {m?.enabled && m.web_url && <a className="btn-primary" href={m.web_url} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="h-4 w-4" />Open in Microsoft 365</a>}
        </>} />
      <div className="mb-3 flex flex-wrap items-center gap-3 text-[12px] text-ink-3">
        <CloudUpload aria-hidden className="h-4 w-4" />
        {m?.enabled ? (m.last_error ? <span className="text-warning-ink">Microsoft 365: {m.last_error}</span> : <span>Microsoft 365: kept up to date automatically{m.last_sync ? ` · last saved ${relative(m.last_sync)}` : ' · first save within a minute'}</span>)
          : <span>Not connected to Microsoft 365 yet{data?.can_edit ? <> — <Link className="link" to="/kitchen/settings">connect it in Kitchen settings</Link></> : ''}. The workbook can still be downloaded.</span>}
      </div>
      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <input className="input h-9 max-w-xs" placeholder="Search name or employee number…" aria-label="Search the sheet" value={q} onChange={(e) => setQ(e.target.value)} />
          {g && <span className="text-[12px] text-ink-3">{g.title} · {days.length} days · {rows.length} people</span>}
          {data?.can_edit && active && <button className="btn-ghost btn-sm ml-auto" onClick={() => setDialog({ open: true, sheet: sheets.find((s) => s.id === active) })}><CalendarDays aria-hidden className="h-4 w-4" />Adjust days</button>}
        </div>
        <div className="max-h-[calc(100dvh-360px)] min-h-[260px] overflow-auto">
          {isLoading || gl ? <div className="p-4"><Skeleton className="h-60" /></div> : !rows.length ? <EmptyState title="No one on this sheet yet" /> : (
            <table className="text-[12px]">
              <thead className="sticky top-0 z-10 bg-muted"><tr>
                <th className="sticky left-0 z-20 min-w-[180px] bg-muted px-3 py-2 text-left">Name</th>
                <th className="sticky left-[180px] z-20 min-w-[120px] bg-muted px-3 py-2 text-left">Employee number</th>
                {days.map((d) => <th key={d} className="min-w-[44px] px-1 py-2 text-center font-medium text-ink-2"><span className="block text-[10px] text-ink-3">{new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short' })}</span>{Number(d.slice(8))}</th>)}
                <th className="px-3 py-2 text-right">Total</th>
              </tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.name + i} className="border-t border-line">
                    <td className="sticky left-0 min-w-[180px] whitespace-nowrap bg-surface px-3 py-1.5 font-medium text-ink-strong">{r.name}</td>
                    <td className={`sticky left-[180px] min-w-[120px] whitespace-nowrap bg-surface px-3 py-1.5 ${r.external ? 'italic text-ink-3' : 'tabular text-ink-body'}`}>{r.number}</td>
                    {r.marks.map((x: boolean, j: number) => <td key={j} className={`text-center ${x ? 'bg-muted font-semibold text-ink-strong' : ''}`}>{x ? 1 : ''}</td>)}
                    <td className="tabular px-3 text-right font-semibold">{r.total}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-line bg-muted/60 font-semibold">
                  <td className="sticky left-0 bg-muted px-3 py-1.5">Total per day</td><td className="sticky left-[180px] bg-muted" />
                  {(g?.per_day ?? []).map((n: number, i: number) => <td key={i} className="tabular text-center">{n || ''}</td>)}
                  <td className="tabular px-3 text-right">{(g?.per_day ?? []).reduce((a: number, b: number) => a + b, 0)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
        {/* Sheet tabs, like Excel */}
        <div className="flex items-center gap-1 overflow-x-auto border-t border-line bg-muted/40 px-2 py-1.5" role="tablist" aria-label="Sheets">
          {sheets.map((s) => (
            <button key={s.id} role="tab" aria-selected={s.id === active} onClick={() => setActive(s.id)} onDoubleClick={() => data?.can_edit && setDialog({ open: true, sheet: s })}
              className={`shrink-0 whitespace-nowrap rounded-t-lg px-4 py-1.5 text-[13px] transition ${s.id === active ? 'bg-surface font-semibold text-ink-strong shadow-sm' : 'text-ink-body hover:bg-surface/60'}`} title={`${s.days} days captured${data?.can_edit ? ' · double-click to adjust' : ''}`}>
              {s.title}
            </button>
          ))}
          {data?.can_edit && <button className="co-icon-btn shrink-0" aria-label="Add a sheet" title="Add a sheet" onClick={() => setDialog({ open: true, sheet: null })}><Plus aria-hidden className="h-4 w-4" /></button>}
        </div>
      </div>
      <SheetDialog open={dialog.open} sheet={dialog.sheet} suggest={suggest} onClose={() => setDialog({ open: false, sheet: null })} />
    </>
  )
}

// ------------------------------------------------------------------ Microsoft 365

export function M365Settings() {
  const { data, isLoading } = useApi<any>('/api/kitchen/m365')
  const { busy, run } = useMutate()
  const qc = useQueryClient()
  const [f, setF] = useState<any>(null)
  useEffect(() => { if (data) setF({ ...data, client_secret: '' }) }, [data])
  if (isLoading || !f) return <Skeleton className="h-40" />
  const save = async (enabled: boolean) => { if (await run(() => api('/api/kitchen/m365', { method: 'PUT', body: { ...f, enabled } }), enabled ? 'Connected. The workbook is saved within a minute.' : 'Saved.')) qc.invalidateQueries() }
  const sync = async () => { if (await run(() => api('/api/kitchen/m365/sync', { body: {} }), 'Workbook saved to Microsoft 365.')) qc.invalidateQueries() }
  const set = (k: string, v: any) => setF({ ...f, [k]: v })
  const ro = !data.can_edit
  return (
    <Card title="Lunch workbook in Microsoft 365" description="Vantora keeps an Excel workbook (one sheet per period) in OneDrive or SharePoint and updates it after every change."
      actions={<Badge tone={data.enabled ? (data.last_error ? 'warning' : 'success') : 'neutral'}>{data.enabled ? (data.last_error ? 'Needs attention' : 'Connected') : 'Off'}</Badge>}>
      {data.enabled && (data.last_error ? <div className="mb-4"><Notice tone="warning">{data.last_error}</Notice></div>
        : <p className="mb-4 text-[13px] text-ink-2">{data.last_sync ? <>Last saved {dateTime(data.last_sync)}. </> : 'Waiting for the first save. '}{data.web_url && <a className="link" href={data.web_url} target="_blank" rel="noreferrer">Open the workbook</a>}</p>)}
      <details className="mb-4 rounded-xl border border-line p-3 text-[13px] text-ink-2">
        <summary className="cursor-pointer font-medium text-ink-strong">How to connect (once, by your Microsoft 365 administrator)</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>In the Microsoft Entra admin centre, go to App registrations → New registration (name it “Vantora Kitchen”).</li>
          <li>Under API permissions add Microsoft Graph → Application permissions → <b>Files.ReadWrite.All</b> (or <b>Sites.Selected</b> for one SharePoint site), then Grant admin consent.</li>
          <li>Under Certificates &amp; secrets create a client secret and copy its value.</li>
          <li>Paste the Directory (tenant) ID, Application (client) ID and the secret below, and choose where to save the workbook.</li>
        </ol>
      </details>
      <fieldset disabled={ro || busy} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Directory (tenant) ID" required>{(id) => <input id={id} className="input font-mono text-[13px]" value={f.directory_id ?? ''} onChange={(e) => set('directory_id', e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" />}</Field>
        <Field label="Application (client) ID" required>{(id) => <input id={id} className="input font-mono text-[13px]" value={f.client_id ?? ''} onChange={(e) => set('client_id', e.target.value)} placeholder="00000000-0000-0000-0000-000000000000" />}</Field>
        <Field label={data.has_secret ? 'Client secret (saved — type to replace)' : 'Client secret'} required={!data.has_secret}>{(id) => <input id={id} type="password" autoComplete="off" className="input" value={f.client_secret} onChange={(e) => set('client_secret', e.target.value)} placeholder={data.has_secret ? '••••••••' : ''} />}</Field>
        <Field label="Save to" required>{(id) => <Select id={id} value={f.target_kind} onValue={(v) => set('target_kind', v)} options={[{ value: 'onedrive', label: 'OneDrive (a person’s)' }, { value: 'sharepoint', label: 'SharePoint site' }]} />}</Field>
        <Field label={f.target_kind === 'sharepoint' ? 'SharePoint site address' : 'OneDrive owner’s email'} required className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.target ?? ''} onChange={(e) => set('target', e.target.value)} placeholder={f.target_kind === 'sharepoint' ? 'https://company.sharepoint.com/sites/Kitchen' : 'kitchen@company.co.zw'} />}</Field>
        <Field label="Folder">{(id) => <input id={id} className="input" value={f.folder ?? ''} onChange={(e) => set('folder', e.target.value)} />}</Field>
        <Field label="File name">{(id) => <input id={id} className="input" value={f.file_name ?? ''} onChange={(e) => set('file_name', e.target.value)} />}</Field>
      </fieldset>
      {!ro && (
        <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
          {data.enabled && <button className="btn-ghost" disabled={busy} onClick={() => save(false)}>Turn off</button>}
          {data.enabled && <button className="btn-secondary" disabled={busy} onClick={sync}><RefreshCw aria-hidden className="h-4 w-4" />Save now</button>}
          <button className="btn-primary" disabled={busy} onClick={() => save(true)}><CloudUpload aria-hidden className="h-4 w-4" />{data.enabled ? 'Save changes' : 'Connect'}</button>
        </div>
      )}
    </Card>
  )
}

// ------------------------------------------------------------------ canteen: order for employees

/** The canteen orders lunch for employees (several at once) for today or tomorrow. Each one gets
 *  it as a suggestion to accept or reject; guests are ordered straight away. */
export function OrderOnBehalf({ open, onClose, day }: { open: boolean; onClose: () => void; day: string }) {
  const { data: people } = useApi<any>(open ? '/api/kitchen/people' : null)
  const { data: dishes } = useApi<any>(open ? `/api/kitchen/dishes?from=${day}&to=${day}` : null)
  const { busy, run } = useMutate()
  const snack = useSnack()
  const qc = useQueryClient()
  const [who, setWho] = useState<'employee' | 'guest'>('employee')
  const [users, setUsers] = useState<string[]>([])
  const [guest, setGuest] = useState({ name: '', company: '' })
  const [dish, setDish] = useState('')
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  useEffect(() => { if (open) { setUsers([]); setGuest({ name: '', company: '' }); setDish(''); setNote('') } }, [open])
  const all: any[] = people?.items ?? []
  const nameOf = (id: string) => all.find((p) => p.id === id)?.name ?? 'Employee'
  const when = day === todayISO() ? 'today' : `on ${date(day)}`
  const place = async () => {
    if (who === 'guest') {
      const ok = await run(() => api('/api/meals/orders', { body: { date: day, for: 'guest', guest_name: guest.name, guest_company: guest.company, dish_id: dish || null, note } }), 'Guest lunch ordered.')
      if (ok) { qc.invalidateQueries(); onClose() }
      return
    }
    // One suggestion per employee; any that can't be sent are reported by name.
    setSending(true)
    let ok = 0
    const failed: string[] = []
    for (const id of users) {
      try { await api('/api/meals/orders', { body: { date: day, for: 'employee', user_id: id, dish_id: dish || null, note } }); ok++ }
      catch (e: any) { failed.push(`${nameOf(id)}: ${e.message}`) }
    }
    setSending(false)
    if (ok) snack({ tone: 'success', message: ok === 1 ? `Lunch suggested to ${nameOf(users[0])}. They can accept or reject it.` : `Lunch suggested to ${ok} employees. Each can accept or reject it.` })
    if (failed.length) snack({ tone: 'warning', title: failed.length === 1 ? 'One wasn’t sent' : `${failed.length} weren’t sent`, message: failed.join(' · ') })
    if (ok) { qc.invalidateQueries(); onClose() }
  }
  const options = all.filter((p) => !users.includes(p.id)).map((p) => ({ value: p.id, label: `${p.name}${p.employee_number ? ` · ${p.employee_number}` : ''}${p.department ? ` · ${p.department}` : ''}` }))
  const diets = users.map((id) => all.find((p) => p.id === id)).filter((p) => p && dietLabel(p.dietary, p.dietary_note))
  return (
    <Modal open={open} onClose={onClose} title={`Order lunch ${when}`}
      footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={busy || sending || (who === 'employee' ? !users.length : !guest.name.trim())} onClick={place}>
          {who === 'employee' ? (users.length > 1 ? `Suggest to ${users.length} employees` : 'Suggest lunch') : 'Order lunch'}</button></>}>
      <div role="radiogroup" aria-label="Who is it for" className="seg mb-4 grid w-full grid-cols-2 border border-line">
        <button role="radio" aria-checked={who === 'employee'} className="flex items-center justify-center gap-1.5" onClick={() => setWho('employee')}><UserRound aria-hidden className="h-4 w-4" />Employees</button>
        <button role="radio" aria-checked={who === 'guest'} className="flex items-center justify-center gap-1.5" onClick={() => setWho('guest')}><UtensilsCrossed aria-hidden className="h-4 w-4" />Guest / external</button>
      </div>
      <div className="space-y-3">
        {who === 'employee' ? <>
          <Notice tone="blue">Each employee gets this as a suggestion and accepts or rejects it. It counts as their lunch once accepted.</Notice>
          <Field label="Add employees" required>{(id) => <Select id={id} value="" onValue={(v) => v && setUsers([...users, v])} options={options} placeholder="Search by name or employee number" />}</Field>
          {users.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label="Employees chosen">
              {users.map((id) => (
                <li key={id} className="flex items-center gap-1 rounded-full border border-line bg-muted py-1 pl-3 pr-1 text-[12.5px] text-ink-strong">
                  {nameOf(id)}
                  <button className="co-icon-btn h-6 w-6" aria-label={`Remove ${nameOf(id)}`} onClick={() => setUsers(users.filter((x) => x !== id))}><X aria-hidden className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
          {diets.length > 0 && <Notice tone="blue">Dietary: {diets.map((p: any) => `${p.name}: ${dietLabel(p.dietary, p.dietary_note)}`).join(' · ')}</Notice>}
        </> : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Guest name" required>{(id) => <input id={id} className="input" value={guest.name} onChange={(e) => setGuest({ ...guest, name: e.target.value })} />}</Field>
          <Field label="Company">{(id) => <input id={id} className="input" value={guest.company} onChange={(e) => setGuest({ ...guest, company: e.target.value })} />}</Field>
        </div>}
        {(dishes?.items ?? []).length > 0 && <Field label="Dish">{(id) => <Select id={id} value={dish} onValue={setDish} options={[{ value: '', label: 'No preference' }, ...dishes.items.map((d: any) => ({ value: d.id, label: d.name }))]} />}</Field>}
        <Field label="Note">{(id) => <input id={id} className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />}</Field>
      </div>
    </Modal>
  )
}

