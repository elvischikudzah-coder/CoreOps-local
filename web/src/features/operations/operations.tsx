import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowLeft, Car, Check, ChefHat, CircleSlash, Crosshair, Download, Laptop, Layers, LocateFixed, MapPin, Minus, Navigation, Pencil, Plus,
  ShieldCheck, Star, Trash2, Undo2, Users, Wrench, X,
} from 'lucide-react'
import { api, qs } from '@/shared/lib/api'
import { ChartCard, ChartGrid } from '@/shared/components/charts'
import {
  Badge, Card, DataTable, DetailList, EmptyState, Field, Modal, Notice, PageHeader, ScoreBadge, Skeleton, StatCard, StatGrid, StatusBadge, Tabs, complianceBand, useApi, useMutate, useSnack,
} from '@/shared/components/ui'
import { date, dateTime, money, num, relative, todayISO } from '@/shared/lib/format'
import { useCan, useMe } from '@/app/session'
import { fleetVehicleCols } from '@/features/common/shared'
import { RequestsPerDayCard } from '@/features/kitchen/lunch'
import { DateInput, Select } from '@/shared/components/pickers'
import { ForYouCard } from '@/shared/components/for-you'

const usd = (v: number) => money(v)

// ================================================================== Booths and Branches

export { Checklists, LocationCapture, LocationDetail } from '@/features/operations/compliance-pages'

// ================================================================== Kitchen

export function KitchenOverview() {
  const month = todayISO().slice(0, 7)
  const { data, isLoading } = useApi<any>(`/api/kitchen/summary?month=${month}`)
  const days: string[] = data?.days ?? []
  const perDay = days.map((d, i) => ({ name: d.slice(8), value: data.per_day[i] })).filter((_, i) => days[i] <= todayISO())
  const total = (data?.per_day ?? []).reduce((a: number, b: number) => a + b, 0)
  const working = perDay.filter((d) => d.value > 0).length
  return (
    <>
      <PageHeader title="Kitchen" description="Lunch orders and daily marking fill the lunch sheets automatically." actions={<><Link to="/e/kitchen/daily" className="btn-primary"><ChefHat aria-hidden className="h-4 w-4" />Mark today's meals</Link></>} />
      <StatGrid>
        <StatCard label="Meals today" to="/e/kitchen/daily" value={num(data?.today)} icon={ChefHat} period="day" trend={data?.per_day} rows={[['Busiest day', num(Math.max(0, ...(data?.per_day ?? [0])))]]} />
        <StatCard label="Meals this month" to="/e/kitchen/summary" value={num(total)} icon={ChefHat} period="day" trend={(data?.per_day ?? []).reduce((acc: number[], v: number) => [...acc, (acc[acc.length - 1] ?? 0) + v], [])} rows={[['Serving days', num(working)]]} />
        <RequestsPerDayCard />
      </StatGrid>
      <div className="mb-6 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <ForYouCard />
        <ChartCard title="Meals per day" description="This month" data={perDay} loading={isLoading} />
      </div>
    </>
  )
}

export function KitchenDaily() {
  const can = useCan()
  const snack = useSnack()
  const qc = useQueryClient()
  const [day, setDay] = useState(todayISO())
  const [q, setQ] = useState('')
  const { data, isLoading, refetch } = useApi<any>(`/api/kitchen/daily?date=${day}`)
  const past = day < todayISO()
  const canEdit = can('ops.kitchen', 'create') && (!past || can('ops.kitchen', 'manage'))
  const items = (data?.items ?? []).filter((r: any) => !q || r.name.toLowerCase().includes(q.toLowerCase()) || (r.employee_number ?? '').toLowerCase().includes(q.toLowerCase()))
  const mark = async (r: any, ate: boolean, silent = false) => {
    try {
      await api('/api/kitchen/mark', { body: { user_id: r.id, date: day, ate } })
      if (!silent) snack({ tone: 'success', message: `${r.name}: ${ate ? 'meal recorded' : 'meal removed'}.`, action: { label: 'Undo', onClick: () => mark(r, !ate, true).then(() => refetch()) } })
      refetch(); qc.invalidateQueries({ queryKey: [`/api/kitchen/summary?month=${day.slice(0, 7)}`] })
    } catch (e) { snack({ tone: 'error', message: (e as Error).message }) }
  }
  const count = (data?.items ?? []).filter((r: any) => r.ate).length
  return (
    <>
      <PageHeader title="Daily meals" description="Tap Ate for each person who had a meal. Changes save immediately." actions={<DateInput aria-label="Date" className="input w-auto" value={day} max={todayISO()} onChange={(e) => e.target.value && setDay(e.target.value)} />} />
      {past && <div className="mb-4"><Notice tone={canEdit ? 'warning' : 'blue'}>{canEdit ? 'You are changing a past date. Changes are recorded in the audit log.' : 'Past dates are view only for your account.'}</Notice></div>}
      <StatGrid><StatCard label={`Meals on ${date(day)}`} value={num(count)} icon={ChefHat} /><StatCard label="People listed" value={num(data?.items?.length)} icon={Users} /></StatGrid>
      <div className="card overflow-hidden">
        <div className="border-b border-line p-3"><input aria-label="Search by name or employee number" className="input max-w-sm" placeholder="Search name or employee number…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></div>
        {isLoading ? <div className="p-4"><Skeleton className="h-40" /></div> : (
          <ul className="divide-y divide-line">
            {items.map((r: any) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0"><span className="block font-medium">{r.name}</span><span className="text-xs text-ink-2">{r.employee_number ?? '—'} · {r.department || 'No department'}{r.ate ? ` · marked ${relative(r.marked_at)} by ${r.marked_by}` : ''}</span></span>
                <button disabled={!canEdit} onClick={() => mark(r, !r.ate)} aria-pressed={!!r.ate} className={`flex h-11 min-w-[96px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${r.ate ? 'border-primary bg-primary text-white' : 'border-line bg-white hover:border-primary'}`}>
                  {r.ate ? <><Check aria-hidden className="h-4 w-4" />Ate</> : 'Not marked'}
                </button>
              </li>
            ))}
            {!items.length && <EmptyState title="No one matches" />}
          </ul>
        )}
      </div>
    </>
  )
}

// ================================================================== Fleet

export function FleetOverview() {
  const nav = useNavigate()
  const { data, isLoading } = useApi<any>('/api/fleet/vehicles')
  const { data: jobs } = useApi<any>('/api/garage/jobs')
  const items = data?.items ?? []
  const due = items.filter((v: any) => ['Due soon', 'Due', 'Overdue'].includes(v.service_status)).length
  const reports = items.reduce((a: number, v: any) => a + (v.open_issues ?? 0), 0)
  const month = todayISO().slice(0, 7)
  const costMonth = (jobs?.items ?? []).filter((j: any) => j.completed_at?.startsWith(month)).reduce((a: number, j: any) => a + j.total, 0)
  return (
    <>
      <PageHeader title="Fleet" description="Vehicle service and maintenance information only. No live GPS tracking or driver monitoring." />
      <StatGrid>
        <StatCard label="Vehicles" to="/e/fleet/vehicles" value={num(items.length)} icon={Car} />
        <StatCard label="Service due or overdue" to="/e/fleet/vehicles" value={num(due)} icon={Wrench} tone="warning" />
        <StatCard label="Driver reports to answer" to="/e/fleet/issues" value={num(reports)} icon={AlertTriangle} />
        <StatCard label="Service cost this month" to="/e/fleet/records" value={usd(costMonth)} icon={Car} />
      </StatGrid>
      <div className="mb-6 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <ForYouCard />
        <ChartCard title="Service jobs over time" data={jobs?.over_time} loading={!jobs} />
      </div>
      <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Needs attention</h2><Link to="/e/fleet/vehicles" className="link text-[13px]">All vehicles</Link></div>
      <DataTable loading={isLoading} rows={items.filter((v: any) => ['Due soon', 'Due', 'Overdue'].includes(v.service_status) || (v.open_issues ?? 0) > 0)}
        columns={fleetVehicleCols as any} onRowClick={(r: any) => nav(`/e/fleet/vehicles/${r.id}`)} emptyTitle="Nothing needs attention" emptyText="No service is due and no driver reports are open." />
    </>
  )
}

export function FleetVehicles() {
  const { data, isLoading } = useApi<any>('/api/fleet/vehicles')
  const can = useCan()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [open, setOpen] = useState(false)
  const [f, setF] = useState<any>({ registration: '', make: '', model: '', year: '', vtype: 'Pickup', department: '', mileage: '', next_service: '' })
  const save = async () => { const ok = await run(() => api('/api/fleet/vehicles', { body: { ...f, year: f.year ? +f.year : null, mileage: f.mileage ? +f.mileage : null } }), 'Vehicle added.'); if (ok) { setOpen(false); qc.invalidateQueries() } }
  return (
    <>
      <PageHeader title="Vehicles" actions={can('ops.fleet', 'create') && <button className="btn-primary" onClick={() => setOpen(true)}><Plus aria-hidden className="h-4 w-4" />Add vehicle</button>} />
      <DataTable loading={isLoading} rows={data?.items} searchKeys={['registration', 'make', 'model', 'drivers']} exportName="vehicles" columns={fleetVehicleCols} onRowClick={(r) => nav(`/e/fleet/vehicles/${r.id}`)} />
      <Modal open={open} onClose={() => setOpen(false)} title="Add vehicle" footer={<><button className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button><button className="btn-primary" disabled={busy || !f.registration || !f.make || !f.model} onClick={save}>Add</button></>}>
        <div className="grid grid-cols-2 gap-4">
          {[['registration', 'Registration', true], ['make', 'Make', true], ['model', 'Model', true], ['year', 'Year'], ['department', 'Department'], ['mileage', 'Mileage (km)']].map(([k, l, r]: any) => (
            <Field key={k} label={l} required={!!r}>{(id) => <input id={id} className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>
          ))}
          <Field label="Type" required>{(id) => <Select id={id} className="input" value={f.vtype} onChange={(e) => setF({ ...f, vtype: e.target.value })}>{['Car', 'Pickup', 'Truck', 'Van', 'Motorbike'].map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
          <Field label="Next service">{(id) => <DateInput id={id} className="input" value={f.next_service} onChange={(e) => setF({ ...f, next_service: e.target.value })} />}</Field>
        </div>
      </Modal>
    </>
  )
}


export function FleetRecords() {
  const { data, isLoading } = useApi<any>('/api/garage/jobs?status=completed')
  return (
    <>
      <PageHeader title="Service records" description="History from completed garage jobs." />
      <DataTable loading={isLoading} rows={data?.items} searchKeys={['registration', 'job_number', 'description']} exportName="service-records" columns={[
        { key: 'completed_at', header: 'Date', render: (r) => date(r.completed_at) }, { key: 'registration', header: 'Vehicle', className: 'font-medium' }, { key: 'job_type', header: 'Service type' },
        { key: 'description', header: 'Work' }, { key: 'total', header: 'Cost', align: 'right', render: (r) => usd(r.total) }, { key: 'job_number', header: 'Job' },
      ]} />
    </>
  )
}

// ================================================================== IT assets

export function AssetsOverview() {
  const { data, isLoading } = useApi<any>('/api/it-assets')
  const items = data?.items ?? []
  const soon = items.filter((a: any) => a.warranty_end && a.warranty_end <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)).length
  return (
    <>
      <PageHeader title="IT assets" actions={<Link to="/e/it-assets/new" className="btn-primary"><Plus aria-hidden className="h-4 w-4" />Add device</Link>} />
      <StatGrid source={items}>
        <StatCard label="Total devices" to="/e/it-assets/registry" of={() => true} value={num(items.length)} icon={Laptop} />
        <StatCard label="Assigned" to="/e/it-assets/registry" of={(a) => a.status === 'Assigned'} value={num(items.filter((a: any) => a.status === 'Assigned').length)} icon={Users} />
        <StatCard label="In stock" to="/e/it-assets/registry" of={(a) => a.status === 'In stock'} value={num(items.filter((a: any) => a.status === 'In stock').length)} icon={Laptop} />
        <StatCard label="Warranty ending in 30 days" to="/e/it-assets/registry" value={num(soon)} icon={AlertTriangle} tone="warning" />
      </StatGrid>
      <div className="mb-6 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <ForYouCard />
        <ChartCard title="Devices by type" data={data?.by_type} kind="hbar" loading={isLoading} />
      </div>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
      <section className="min-w-0">
      <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Warranty ending soon</h2><Link to="/e/it-assets/registry" className="link text-[13px]">Asset registry</Link></div>
      <div className="mb-6"><DataTable loading={isLoading} rows={items.filter((a: any) => a.warranty_end && a.warranty_end <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)).sort((a: any, b: any) => a.warranty_end.localeCompare(b.warranty_end))}
        emptyTitle="No warranties ending in the next 30 days" columns={[
          { key: 'asset_tag', header: 'Asset tag', className: 'font-medium' }, { key: 'device', header: 'Device', render: (r: any) => `${r.make} ${r.model}` },
          { key: 'assigned_name', header: 'Assigned to', render: (r: any) => r.assigned_name ?? 'In stock' }, { key: 'warranty_end', header: 'Warranty ends', render: (r: any) => date(r.warranty_end) },
        ]} /></div>
      </section>
      <section className="min-w-0">
      <h2 className="mb-3 text-lg font-semibold">In stock, ready to assign</h2>
      <DataTable loading={isLoading} rows={items.filter((a: any) => a.status === 'In stock')} emptyTitle="Nothing in stock" columns={[
        { key: 'asset_tag', header: 'Asset tag', className: 'font-medium' }, { key: 'device_type', header: 'Type' }, { key: 'device', header: 'Device', render: (r: any) => `${r.make} ${r.model}` },
        { key: 'serial', header: 'Serial number' },
      ]} />
      </section>
      </div>
    </>
  )
}

export function AssetRegistry() {
  const { data, isLoading } = useApi<any>('/api/it-assets')
  const can = useCan()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [assign, setAssign] = useState<any>(null)
  const [who, setWho] = useState('')
  const save = async () => { const ok = await run(() => api(`/api/it-assets/${assign.id}/assign`, { body: { user_id: who || null } }), who ? 'Device assigned.' : 'Device returned to stock.'); if (ok) { setAssign(null); qc.invalidateQueries() } }
  return (
    <>
      <PageHeader title="Asset registry" />
      <DataTable loading={isLoading} rows={data?.items} searchKeys={['asset_tag', 'serial', 'make', 'model', 'assigned_name']} exportName="it-assets" columns={[
        { key: 'asset_tag', header: 'Asset tag', className: 'font-medium' }, { key: 'device_type', header: 'Type' }, { key: 'device', header: 'Device', render: (r) => `${r.make} ${r.model}` },
        { key: 'serial', header: 'Serial number' }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'assigned_name', header: 'Assigned to' },
        { key: 'cost', header: 'Cost', align: 'right', render: (r) => r.cost !== null ? money(r.cost, r.currency) : '—' }, { key: 'warranty_end', header: 'Warranty end', render: (r) => date(r.warranty_end) },
        { key: 'act', header: '', sortable: false, render: (r) => can('ops.it_assets', 'edit') ? <button className="btn-secondary btn-sm" onClick={() => { setAssign(r); setWho(r.assigned_to ?? '') }}>{r.assigned_to ? 'Reassign' : 'Assign'}</button> : null },
      ]} />
      <Modal open={!!assign} onClose={() => setAssign(null)} title={`Assign ${assign?.asset_tag ?? ''}`} footer={<><button className="btn-secondary" onClick={() => setAssign(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>Save</button></>}>
        <Field label="Assigned to">{(id) => <Select id={id} className="input" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Nobody (return to stock)</option>{data?.people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</Field>
      </Modal>
    </>
  )
}

export function AddAsset() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState<any>({ device_type: 'Laptop', make: '', model: '', serial: '', purchase_date: '', cost: '', currency: 'USD', warranty_end: '' })
  const save = async () => { const r = await run(() => api<any>('/api/it-assets', { body: { ...f, cost: f.cost ? +f.cost : null } })); if (r) { qc.invalidateQueries(); nav('/e/it-assets/registry') } }
  return (
    <>
      <PageHeader title="Add device" description="An asset tag is generated automatically. Serial numbers must be unique." />
      <Card className="max-w-3xl">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Device type" required>{(id) => <Select id={id} className="input" value={f.device_type} onChange={(e) => setF({ ...f, device_type: e.target.value })}>{['Laptop', 'Desktop', 'Phone', 'Tablet', 'Printer', 'Monitor', 'Network', 'Other'].map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
          <Field label="Serial number" required>{(id) => <input id={id} className="input" value={f.serial} onChange={(e) => setF({ ...f, serial: e.target.value })} />}</Field>
          <Field label="Make" required>{(id) => <input id={id} className="input" value={f.make} onChange={(e) => setF({ ...f, make: e.target.value })} />}</Field>
          <Field label="Model" required>{(id) => <input id={id} className="input" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} />}</Field>
          <Field label="Purchase date">{(id) => <DateInput id={id} className="input" value={f.purchase_date} onChange={(e) => setF({ ...f, purchase_date: e.target.value })} />}</Field>
          <Field label="Cost (USD)">{(id) => <input id={id} inputMode="decimal" className="input" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value.replace(/[^\d.]/g, '') })} />}</Field>
          <Field label="Warranty end">{(id) => <DateInput id={id} className="input" value={f.warranty_end} onChange={(e) => setF({ ...f, warranty_end: e.target.value })} />}</Field>
        </div>
        <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4"><button className="btn-ghost" onClick={() => nav(-1)}>Cancel</button><button className="btn-primary" disabled={busy || !f.make || !f.model || !f.serial} onClick={save}>Add device</button></div>
      </Card>
    </>
  )
}
