// Fleet Manager side of My Vehicle: one page per vehicle (details, drivers, service schedule,
// documents, what drivers may see), driver-reported issues, and mileage readings to check.
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowLeft, Check, Eye, EyeOff, FileText, Pencil, ShieldAlert, Trash2, Upload, UserRoundPlus, X } from 'lucide-react'
import { api } from '@/shared/lib/api'
import {
  Badge, Card, DataTable, DetailList, Drawer, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, StatusBadge, Tabs, useApi, useMutate,
} from '@/shared/components/ui'
import { UserAvatar } from '@/shared/components/avatar'
import { date, dateTime, money, num, relative } from '@/shared/lib/format'
import { useCan } from '@/app/session'
import { IssueThread, ServicePanel } from '@/features/vehicles/my-vehicle'
import { DateInput, Select } from '@/shared/components/pickers'

const km = (v?: number | null) => (v === null || v === undefined ? '—' : `${num(v)} km`)

const EDIT_KEYS = ['make', 'model', 'year', 'vtype', 'department', 'colour', 'vin', 'fuel_type', 'engine', 'status', 'mileage', 'next_service', 'service_interval_km', 'service_interval_months',
  'last_service_date', 'last_service_km', 'insurance_expiry', 'licence_expiry', 'inspection_expiry', 'fleet_contact', 'purchase_date']
/** The vehicle's details as the update expects them (the server replaces every optional field). */
const vehicleBody = (v: any) => ({ ...Object.fromEntries(EDIT_KEYS.map((k) => [k, v[k] ?? null])), purchase_price: v.purchase_price ? v.purchase_price / 100 : null })

function Toggle({ label, hint, value, onChange, disabled }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`flex items-start justify-between gap-4 py-2.5 text-[13px] ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
      <span><span className="font-medium text-ink-strong">{label}</span>{hint && <span className="block text-ink-3">{hint}</span>}</span>
      <button type="button" role="switch" aria-checked={value} aria-label={label} disabled={disabled} onClick={() => onChange(!value)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition ${value ? 'bg-primary' : 'bg-line'} disabled:cursor-not-allowed`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${value ? 'left-[22px]' : 'left-0.5'}`} />
      </button>
    </label>
  )
}

export function FleetVehicle({ id }: { id: string }) {
  const { data, isLoading, error } = useApi<any>(`/api/fleet/vehicles/${id}`)
  const can = useCan()
  const edit = can('ops.fleet', 'edit')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const nav = useNavigate()
  const [tab, setTab] = useState<'drivers' | 'service' | 'documents' | 'mileage' | 'reports'>('drivers')
  const [editing, setEditing] = useState(false)
  const [assign, setAssign] = useState(false)
  const [upload, setUpload] = useState(false)
  if (isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-72" /><Skeleton className="h-48" /></div>
  if (error || !data) return <EmptyState title="Vehicle not found" action={<Link className="btn-secondary" to="/fleet/vehicles">Back to vehicles</Link>} />
  const v = data.vehicle
  const refresh = () => qc.invalidateQueries()
  const setVis = (k: string, val: boolean) => run(() => api(`/api/fleet/vehicles/${id}`, { method: 'PUT', body: { ...vehicleBody(v), [k]: val } }), 'Saved.').then(refresh)
  const current = (data.drivers ?? []).filter((d: any) => !d.ended_at)
  const unassign = async (d: any) => { if (!confirm(`Return ${v.registration} from ${d.name}? They lose My Vehicle access to it.`)) return; await run(() => api(`/api/fleet/vehicles/${id}/drivers/${d.user_id}`, { method: 'DELETE' }), 'Driver removed.'); refresh() }
  return (
    <>
      <button className="btn-ghost btn-sm mb-2" onClick={() => nav('/fleet/vehicles')}><ArrowLeft aria-hidden className="h-4 w-4" />Vehicles</button>
      <PageHeader title={`${v.registration} · ${v.make} ${v.model}`} description={[v.year, v.vtype, v.colour, v.department].filter(Boolean).join(' · ')}
        actions={edit && <>
          <Link className="btn-secondary" to={`/monitor/${id}`}><Activity aria-hidden className="h-4 w-4" />Insights</Link>
          <button className="btn-secondary" onClick={() => setEditing(true)}><Pencil aria-hidden className="h-4 w-4" />Edit details</button>
          <button className="btn-primary" onClick={() => setAssign(true)}><UserRoundPlus aria-hidden className="h-4 w-4" />Assign driver</button>
        </>} />
      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="Vehicle">
          <DetailList items={[
            ['Status', <StatusBadge key="s" status={v.status} />], ['Odometer', km(v.mileage)], ['Fuel', v.fuel_type ?? '—'], ['Engine', v.engine ?? '—'], ['VIN', v.vin ?? '—'],
            ['Service interval', [v.service_interval_km && `${num(v.service_interval_km)} km`, v.service_interval_months && `${v.service_interval_months} months`].filter(Boolean).join(' or ') || '—'],
            ['Last service', v.last_service_date ? `${date(v.last_service_date)}${v.last_service_km ? ` at ${km(v.last_service_km)}` : ''}` : '—'],
            ['Fleet contact (shown to drivers)', v.fleet_contact ?? '—'],
          ]} />
        </Card>
        <Card title="Service"><ServicePanel s={v.service} /></Card>
        <Card title="Expiry dates and driver view">
          <ul className="mb-3 space-y-2">
            {(v.expiries ?? []).map((e: any) => <li key={e.label} className="flex items-center justify-between text-[13px]"><span>{e.label}<span className="block text-[12px] text-ink-3">{e.date ? date(e.date) : 'Not recorded'}</span></span><StatusBadge status={e.status} /></li>)}
          </ul>
          <div className="divide-y divide-line border-t border-line">
            <Toggle label="Service history" hint="Drivers see completed work and recommendations." value={v.show_history === 1} disabled={!edit || busy} onChange={(x) => setVis('show_history', x)} />
            <Toggle label="Documents" hint="Only documents marked visible." value={v.show_documents === 1} disabled={!edit || busy} onChange={(x) => setVis('show_documents', x)} />
            <Toggle label="Service costs" hint="Off by default — costs are company finance data." value={v.show_costs === 1} disabled={!edit || busy} onChange={(x) => setVis('show_costs', x)} />
          </div>
        </Card>
      </div>

      <Tabs label="Vehicle records" value={tab} onChange={setTab} tabs={[
        { value: 'drivers', label: 'Drivers', count: current.length },
        { value: 'service', label: 'Service history', count: data.jobs?.length },
        { value: 'documents', label: 'Documents', count: data.documents?.length },
        { value: 'mileage', label: 'Mileage', count: data.readings?.length },
        { value: 'reports', label: 'Driver reports', count: data.issues?.length },
      ]} />
      <div className="mt-4">
        {tab === 'drivers' && (
          <DataTable rows={data.drivers} emptyTitle="No drivers yet" emptyText="Assign a driver to give them My Vehicle." columns={[
            { key: 'name', header: 'Driver', render: (r) => <span className="flex items-center gap-3"><UserAvatar id={r.user_id} name={r.name} avatar={r.avatar} size={30} /><span><span className="block font-medium text-ink-strong">{r.name}</span><span className="text-[12px] text-ink-3">{r.email}</span></span></span> },
            { key: 'assigned_at', header: 'From', render: (r) => date(r.assigned_at) },
            { key: 'ended_at', header: 'To', render: (r) => r.ended_at ? date(r.ended_at) : <Badge tone="success">Current</Badge> },
            { key: 'assigned_by_name', header: 'Assigned by' }, { key: 'note', header: 'Note' },
            { key: 'act', header: '', sortable: false, render: (r) => edit && !r.ended_at ? <button className="btn-secondary btn-sm" disabled={busy} onClick={() => unassign(r)}>Return vehicle</button> : null },
          ]} />
        )}
        {tab === 'service' && (
          <DataTable rows={data.jobs} emptyTitle="No garage jobs yet" columns={[
            { key: 'job_number', header: 'Job', className: 'font-medium' }, { key: 'job_type', header: 'Type' },
            { key: 'completed_at', header: 'Date', render: (r) => date(r.completed_at ?? r.opened_at) }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'work', header: 'Work', value: (r) => r.work_summary ?? r.description, render: (r) => <span className="line-clamp-2 max-w-[360px]">{r.work_summary ?? r.description}</span> },
            { key: 'mileage_at_service', header: 'Odometer', align: 'right', render: (r) => km(r.mileage_at_service) },
            { key: 'cost', header: 'Cost', align: 'right', render: (r) => money(r.cost) },
            { key: 'employee_visible', header: 'Driver sees', sortable: false, render: (r) => edit ? (
              <button className="btn-ghost btn-sm" title={r.employee_visible ? 'Hide from drivers' : 'Show to drivers'} disabled={busy}
                onClick={() => run(() => api(`/api/fleet/jobs/${r.id}/visibility`, { method: 'PUT', body: { employee_visible: !r.employee_visible } })).then(refresh)}>
                {r.employee_visible ? <><Eye aria-hidden className="h-4 w-4" />Visible</> : <><EyeOff aria-hidden className="h-4 w-4" />Hidden</>}
              </button>) : (r.employee_visible ? 'Yes' : 'No') },
          ]} />
        )}
        {tab === 'documents' && (
          <>
            {edit && <div className="mb-3 flex justify-end"><button className="btn-primary" onClick={() => setUpload(true)}><Upload aria-hidden className="h-4 w-4" />Add document</button></div>}
            <DataTable rows={data.documents} emptyTitle="No documents" emptyText="Insurance, licence and inspection certificates update the expiry dates." columns={[
              { key: 'title', header: 'Document', render: (r) => <a className="link flex items-center gap-2" href={`/api/vehicle-files/${r.id}`} target="_blank" rel="noreferrer"><FileText aria-hidden className="h-4 w-4" />{r.title}</a> },
              { key: 'doc_type', header: 'Type' }, { key: 'expires_on', header: 'Expires', render: (r) => date(r.expires_on) },
              { key: 'created_at', header: 'Added', render: (r) => `${date(r.created_at)}${r.uploaded_by_name ? ` · ${r.uploaded_by_name}` : ''}` },
              { key: 'employee_visible', header: 'Driver sees', sortable: false, render: (r) => edit ? (
                <button className="btn-ghost btn-sm" disabled={busy} onClick={() => run(() => api(`/api/fleet/documents/${r.id}`, { method: 'PUT', body: { employee_visible: !r.employee_visible } })).then(refresh)}>
                  {r.employee_visible ? <><Eye aria-hidden className="h-4 w-4" />Visible</> : <><EyeOff aria-hidden className="h-4 w-4" />Hidden</>}
                </button>) : (r.employee_visible ? 'Yes' : 'No') },
              { key: 'del', header: '', sortable: false, render: (r) => edit ? <button className="btn-ghost btn-sm" aria-label={`Remove ${r.title}`} title="Remove" disabled={busy}
                onClick={async () => { if (confirm(`Remove ${r.title}?`)) { await run(() => api(`/api/fleet/documents/${r.id}`, { method: 'DELETE' }), 'Document removed.'); refresh() } }}><Trash2 aria-hidden className="h-4 w-4" /></button> : null },
            ]} />
          </>
        )}
        {tab === 'mileage' && <MileageTable rows={data.readings} vehicleColumn={false} />}
        {tab === 'reports' && <IssueTable rows={data.issues} />}
      </div>
      {editing && <EditVehicle v={v} onClose={() => setEditing(false)} />}
      <AssignDriver open={assign} onClose={() => setAssign(false)} vehicleId={id} current={current} />
      <UploadDocument open={upload} onClose={() => setUpload(false)} vehicleId={id} types={data.options?.doc_types ?? []} />
    </>
  )
}

function EditVehicle({ v, onClose }: { v: any; onClose: () => void }) {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const keys = [...EDIT_KEYS, 'purchase_price']
  const [f, setF] = useState<any>(() => ({ ...Object.fromEntries(EDIT_KEYS.map((k) => [k, v[k] ?? ''])), purchase_price: v.purchase_price ? String(v.purchase_price / 100) : '' }))
  const nums = ['year', 'mileage', 'service_interval_km', 'service_interval_months', 'last_service_km', 'purchase_price']
  const save = async () => {
    const body = { ...Object.fromEntries(keys.map((k) => [k, nums.includes(k) ? (f[k] === '' ? null : Number(f[k])) : f[k]])),
      show_history: v.show_history === 1, show_documents: v.show_documents === 1, show_costs: v.show_costs === 1 }
    if (await run(() => api(`/api/fleet/vehicles/${v.id}`, { method: 'PUT', body }), 'Vehicle updated.')) { qc.invalidateQueries(); onClose() }
  }
  const input = (k: string, label: string, type = 'text') => (
    <Field key={k} label={label}>{(id) => <input id={id} type={type} inputMode={nums.includes(k) ? 'numeric' : undefined} className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: nums.includes(k) ? e.target.value.replace(/\D/g, '') : e.target.value })} />}</Field>
  )
  return (
    <Modal open onClose={onClose} wide title={`Edit ${v.registration}`} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>Save</button></>}>
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {input('make', 'Make')}{input('model', 'Model')}{input('year', 'Year')}
          <Field label="Type">{(id) => <Select id={id} className="input" value={f.vtype} onChange={(e) => setF({ ...f, vtype: e.target.value })}>{['Car', 'Pickup', 'Truck', 'Van', 'Motorbike'].map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
          {input('colour', 'Colour')}{input('fuel_type', 'Fuel')}{input('engine', 'Engine')}{input('vin', 'VIN')}{input('department', 'Department')}
          <Field label="Status">{(id) => <Select id={id} className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{['Active', 'In garage', 'Off road', 'Retired'].map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
          {input('mileage', 'Odometer (km)')}
        </div>
        <p className="text-[12px] font-medium uppercase tracking-wider text-ink-3">Service schedule — due by whichever comes first</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {input('service_interval_km', 'Every (km)')}{input('service_interval_months', 'Every (months)')}{input('next_service', 'Fixed next service date (optional)', 'date')}
          {input('last_service_date', 'Last service date', 'date')}{input('last_service_km', 'Last service odometer (km)')}
        </div>
        <p className="text-[12px] font-medium uppercase tracking-wider text-ink-3">Expiry dates and contact</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {input('insurance_expiry', 'Insurance', 'date')}{input('licence_expiry', 'Vehicle licence', 'date')}{input('inspection_expiry', 'Inspection / roadworthy', 'date')}
        </div>
        {input('fleet_contact', 'Fleet contact shown to drivers')}
        <p className="text-[12px] font-medium uppercase tracking-wider text-ink-3">Purchase (for the value estimate in Vehicle monitoring)</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {input('purchase_price', 'Purchase price (USD)')}{input('purchase_date', 'Purchase date', 'date')}
        </div>
      </div>
    </Modal>
  )
}

function AssignDriver({ open, onClose, vehicleId, current }: { open: boolean; onClose: () => void; vehicleId: string; current: any[] }) {
  const { data } = useApi<any>(open ? '/api/fleet/drivers' : null)
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [who, setWho] = useState('')
  const [note, setNote] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => { if (open) { setWho(''); setNote(''); setQ('') } }, [open])
  const taken = new Set(current.map((d) => d.user_id))
  const people = (data?.items ?? []).filter((p: any) => !taken.has(p.id) && (!q || `${p.name} ${p.email} ${p.department ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  const save = async () => { if (await run(() => api(`/api/fleet/vehicles/${vehicleId}/drivers`, { body: { user_id: who, note } }), 'Driver assigned. They now see My Vehicle.')) { qc.invalidateQueries(); onClose() } }
  return (
    <Modal open={open} onClose={onClose} title="Assign driver" footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !who} onClick={save}>Assign</button></>}>
      <div className="space-y-3">
        <input aria-label="Search people" className="input" placeholder="Search name, email or department…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <ul role="listbox" aria-label="People" className="max-h-72 space-y-1 overflow-y-auto">
          {people.map((p: any) => (
            <li key={p.id} role="option" aria-selected={who === p.id}>
              <button type="button" onClick={() => setWho(p.id)} className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-[13px] ${who === p.id ? 'bg-primary-tint' : 'hover:bg-muted'}`}>
                <UserAvatar id={p.id} name={p.name} avatar={p.avatar} size={28} /><span className="flex-1"><b className="font-medium text-ink-strong">{p.name}</b><span className="block text-ink-3">{p.department ?? p.email}</span></span>
                {who === p.id && <Check aria-hidden className="h-4 w-4 text-primary" />}
              </button>
            </li>
          ))}
          {!people.length && <li className="px-3 py-6 text-center text-[13px] text-ink-3">No one matches.</li>}
        </ul>
        <Field label="Note">{(id) => <input id={id} className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. pool vehicle for the Manicaland team" />}</Field>
        <p className="text-[12px] text-ink-3">The driver is notified and gets My Vehicle in their menu. A person can drive several vehicles, and a vehicle can have several drivers.</p>
      </div>
    </Modal>
  )
}

function UploadDocument({ open, onClose, vehicleId, types }: { open: boolean; onClose: () => void; vehicleId: string; types: string[] }) {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState<any>({ doc_type: 'Insurance', title: '', expires_on: '', employee_visible: true })
  const [file, setFile] = useState<File | null>(null)
  useEffect(() => { if (open) { setF({ doc_type: 'Insurance', title: '', expires_on: '', employee_visible: true }); setFile(null) } }, [open])
  const save = async () => {
    const form = new FormData()
    Object.entries(f).forEach(([k, v]) => form.append(k, String(v)))
    form.append('file', file!)
    if (await run(() => api(`/api/fleet/vehicles/${vehicleId}/documents`, { form }), 'Document added.')) { qc.invalidateQueries(); onClose() }
  }
  return (
    <Modal open={open} onClose={onClose} title="Add document" footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !file} onClick={save}>Upload</button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Type" required>{(id) => <Select id={id} className="input" value={f.doc_type} onChange={(e) => setF({ ...f, doc_type: e.target.value })}>{types.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
        <Field label="Expires on" hint={['Insurance', 'Licence', 'Inspection'].includes(f.doc_type) ? "Updates the vehicle's expiry date." : undefined}>{(id) => <DateInput id={id} className="input" value={f.expires_on} onChange={(e) => setF({ ...f, expires_on: e.target.value })} />}</Field>
        <Field label="Title" className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.title} placeholder={file?.name ?? 'e.g. Insurance certificate 2026'} onChange={(e) => setF({ ...f, title: e.target.value })} />}</Field>
        <Field label="File (PDF, JPEG or PNG, max 10 MB)" required className="sm:col-span-2">{(id) => <input id={id} type="file" accept="application/pdf,image/jpeg,image/png" className="input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Field>
        <label className="flex items-center gap-2 text-[13px] sm:col-span-2"><input type="checkbox" checked={f.employee_visible} onChange={(e) => setF({ ...f, employee_visible: e.target.checked })} />Drivers of this vehicle can see it</label>
      </div>
    </Modal>
  )
}

function IssueTable({ rows, loading, onOpen }: { rows?: any[]; loading?: boolean; onOpen?: (r: any) => void }) {
  const nav = useNavigate()
  return <DataTable rows={rows} loading={loading} onRowClick={(r) => (onOpen ? onOpen(r) : nav(`/fleet/issues?open=${r.id}`))} searchKeys={['reference', 'title', 'registration', 'reporter']} emptyTitle="No driver reports" exportName="vehicle-issues" columns={[
    { key: 'reference', header: 'Reference', className: 'font-medium' },
    ...(rows?.some((r) => r.registration) ? [{ key: 'registration', header: 'Vehicle' }] : []),
    { key: 'title', header: 'Problem', render: (r: any) => <span className="flex items-center gap-2">{r.safety_risk ? <ShieldAlert aria-label="Safety risk" className="h-4 w-4 shrink-0 text-error" /> : null}{r.title}</span> },
    { key: 'category', header: 'Category' }, { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge status={r.severity} /> },
    { key: 'reporter', header: 'Reported by' }, { key: 'status', header: 'Status', render: (r: any) => <StatusBadge status={r.status} /> },
    { key: 'created_at', header: 'Reported', render: (r: any) => relative(r.created_at) },
  ]} />
}

export function FleetIssues() {
  const [params, setParams] = useSearchParams()
  const [scope, setScope] = useState<'open' | 'all'>('open')
  const { data, isLoading } = useApi<any>(`/api/fleet/issues${scope === 'open' ? '?status=open' : ''}`)
  const open = params.get('open')
  return (
    <>
      <PageHeader title="Driver issues" description="Problems reported by drivers. Safety risks are listed first. Status changes and replies are sent to the driver; internal notes are not." />
      <div className="mb-4"><Tabs label="Which reports" value={scope} onChange={setScope} tabs={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} /></div>
      <IssueTable rows={data?.items} loading={isLoading} onOpen={(r) => setParams({ open: r.id })} />
      <IssueDrawer id={open} statuses={data?.statuses ?? []} onClose={() => setParams({})} />
    </>
  )
}

function IssueDrawer({ id, statuses, onClose }: { id: string | null; statuses: string[]; onClose: () => void }) {
  const { data } = useApi<any>(id ? `/api/fleet/issues/${id}` : null)
  const can = useCan()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState<any>({ status: '', message: '', internal: false, create_job: false, job_type: 'Repair' })
  useEffect(() => { setF({ status: '', message: '', internal: false, create_job: false, job_type: 'Repair' }) }, [id])
  const d = data
  const save = async () => {
    const r = await run(() => api<any>(`/api/fleet/issues/${id}`, { body: { ...f, status: f.status || null } }), f.internal ? 'Internal note saved.' : 'Update sent to the driver.')
    if (r) { setF({ status: '', message: '', internal: false, create_job: false, job_type: 'Repair' }); qc.invalidateQueries() }
  }
  const nothing = !f.status && !f.message.trim() && !f.create_job
  return (
    <Drawer open={!!id} onClose={onClose} title={d ? `${d.reference} · ${d.title}` : 'Report'} subtitle={d && <span className="flex flex-wrap items-center gap-2"><StatusBadge status={d.status} /><StatusBadge status={d.severity} />{d.safety_risk ? <Badge tone="error" icon={ShieldAlert}>Safety risk</Badge> : null}</span>}
      footer={d && can('ops.fleet', 'edit') && <button className="btn-primary" disabled={busy || nothing} onClick={save}>{f.internal ? 'Save internal note' : 'Send update'}</button>}>
      {!d ? <Skeleton className="h-64" /> : (
        <div className="space-y-6">
          <DetailList items={[
            ['Vehicle', <Link key="v" className="link" to={`/fleet/vehicles/${d.vehicle_id}`}>{d.registration} · {d.vehicle}</Link>], ['Reported by', `${d.reporter} · ${dateTime(d.created_at)}`],
            ['Category', d.category], ['Can be driven', d.drivable ? 'Yes' : 'No'], ['Odometer', km(d.mileage)], ['Location', d.location ?? '—'],
            ['Garage job', d.job_number ? `${d.job_number} · ${d.job_status}` : '—'],
          ]} />
          <p className="whitespace-pre-line text-[13px] text-ink-body">{d.description}</p>
          {d.photos?.length > 0 && <div className="grid grid-cols-3 gap-2">{d.photos.map((p: any) => <a key={p.id} href={`/api/vehicle-files/${p.id}`} target="_blank" rel="noreferrer" className="block aspect-square overflow-hidden rounded-xl border border-line"><img src={`/api/vehicle-files/${p.id}`} alt={p.title} className="h-full w-full object-cover" /></a>)}</div>}
          <div><p className="mb-2 text-[12px] font-medium uppercase tracking-wider text-ink-3">Progress</p><IssueThread updates={d.updates ?? []} /></div>
          {can('ops.fleet', 'edit') && (
            <div className="space-y-3 rounded-2xl border border-line p-4">
              <p className="font-medium text-ink-strong">Respond</p>
              <Field label="Change status to">{(id) => <Select id={id} className="input" disabled={f.internal} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Keep “{d.status}”</option>{statuses.filter((s) => s !== d.status).map((s) => <option key={s}>{s}</option>)}</Select>}</Field>
              <Field label="Message">{(id) => <textarea id={id} rows={3} className="input" value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} />}</Field>
              <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={f.internal} onChange={(e) => setF({ ...f, internal: e.target.checked, status: e.target.checked ? '' : f.status })} />Internal note (not shown to the driver)</label>
              {!d.job_number && !f.internal && (
                <div className="flex flex-wrap items-center gap-3 text-[13px]">
                  <label className="flex items-center gap-2"><input type="checkbox" checked={f.create_job} onChange={(e) => setF({ ...f, create_job: e.target.checked })} />Open a garage job</label>
                  {f.create_job && <Select aria-label="Job type" className="input w-auto" value={f.job_type} onChange={(e) => setF({ ...f, job_type: e.target.value })}>{['Repair', 'Service', 'Inspection', 'Accident'].map((t) => <option key={t}>{t}</option>)}</Select>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Drawer>
  )
}

function MileageTable({ rows, loading, vehicleColumn = true }: { rows?: any[]; loading?: boolean; vehicleColumn?: boolean }) {
  const can = useCan()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [rejecting, setRejecting] = useState<any>(null)
  const [note, setNote] = useState('')
  const review = async (r: any, accept: boolean, why = '') => {
    if (await run(() => api(`/api/fleet/mileage/${r.id}`, { body: { accept, note: why } }), accept ? 'Reading accepted; odometer updated.' : 'Reading rejected.')) { qc.invalidateQueries(); setRejecting(null) }
  }
  return <>
  <Modal open={!!rejecting} onClose={() => setRejecting(null)} title={`Reject ${rejecting ? km(rejecting.reading) : ''}`} footer={<><button className="btn-secondary" onClick={() => setRejecting(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={() => review(rejecting, false, note)}>Reject reading</button></>}>
    <Field label="Reason (sent to the driver)">{(id) => <textarea id={id} rows={3} className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Looks like a typing error — please re-enter today's reading." />}</Field>
  </Modal>
  <DataTable rows={rows} loading={loading} searchKeys={['registration', 'driver', 'note']} exportName="mileage" emptyTitle="No readings" columns={[
    { key: 'recorded_on', header: 'Date', render: (r: any) => date(r.recorded_on) },
    ...(vehicleColumn ? [{ key: 'registration', header: 'Vehicle', className: 'font-medium' }] : []),
    { key: 'driver', header: 'Driver' },
    { key: 'reading', header: 'Reading', align: 'right' as const, render: (r: any) => km(r.reading) },
    { key: 'increase', header: 'Increase', align: 'right' as const, value: (r: any) => (r.previous != null ? r.reading - r.previous : null), render: (r: any) => (r.previous != null ? `+${num(r.reading - r.previous)} km` : '—') },
    { key: 'status', header: 'Status', render: (r: any) => <span className="inline-flex flex-col"><StatusBadge status={r.status} />{r.flag_reason && <span className="max-w-[260px] text-[11px] text-ink-3">{r.flag_reason}</span>}</span> },
    { key: 'note', header: 'Driver note' },
    { key: 'act', header: '', sortable: false, render: (r: any) => r.status === 'Flagged' && can('ops.fleet', 'edit') ? (
      <span className="flex gap-1.5">
        <button className="btn-secondary btn-sm" disabled={busy} onClick={() => review(r, true)}><Check aria-hidden className="h-3.5 w-3.5" />Accept</button>
        <button className="btn-ghost btn-sm" disabled={busy} onClick={() => { setNote(''); setRejecting(r) }}><X aria-hidden className="h-3.5 w-3.5" />Reject</button>
      </span>) : null },
  ]} />
  </>
}

export function FleetMileage() {
  const [scope, setScope] = useState<'flagged' | 'all'>('flagged')
  const { data, isLoading } = useApi<any>(`/api/fleet/mileage${scope === 'flagged' ? '?status=flagged' : ''}`)
  return (
    <>
      <PageHeader title="Mileage review" description="Drivers' odometer readings. Readings that jump more than 800 km a day (or 20,000 km at once) wait here and don't change the vehicle's odometer until you accept them." />
      {scope === 'flagged' && !isLoading && !data?.items?.length && <div className="mb-4"><Notice tone="success">Nothing to check. All readings were within normal use.</Notice></div>}
      <div className="mb-4"><Tabs label="Which readings" value={scope} onChange={setScope} tabs={[{ value: 'flagged', label: 'To check' }, { value: 'all', label: 'All readings' }]} /></div>
      <MileageTable rows={data?.items} loading={isLoading} />
    </>
  )
}
