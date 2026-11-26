// Fleet Manager: overview, vehicles and service records.
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Car, Plus, Wrench } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { ChartCard } from '@/shared/components/charts'
import { DataTable, Field, Modal, PageHeader, StatCard, StatGrid, Tabs, useApi, useMutate } from '@/shared/components/ui'
import { date, money, num, todayISO } from '@/shared/lib/format'
import { useCan } from '@/app/session'
import { fleetVehicleCols } from '@/features/common/shared'
import { DateInput, Select } from '@/shared/components/pickers'
import { ForYouCard } from '@/shared/components/for-you'
import { FuelTable } from '@/features/vehicles/my-vehicle'

const usd = (v: number) => money(v)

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
  const { data: fuel, isLoading: loadingFuel } = useApi<any>('/api/fleet/fuel')
  const [tab, setTab] = useState<'service' | 'fuel'>('service')
  return (
    <>
      <PageHeader title="Service and fuel records" description="Completed garage jobs, and every fill-up drivers recorded with the odometer photo and fuel receipt." />
      <Tabs label="Records" value={tab} onChange={setTab} tabs={[{ value: 'service', label: 'Service', count: data?.items?.length }, { value: 'fuel', label: 'Fuel', count: fuel?.items?.length }]} />
      {tab === 'fuel' ? <FuelTable rows={fuel?.items} loading={loadingFuel} driver /> : <DataTable loading={isLoading} rows={data?.items} searchKeys={['registration', 'job_number', 'description']} exportName="service-records" columns={[
        { key: 'completed_at', header: 'Date', render: (r) => date(r.completed_at) }, { key: 'registration', header: 'Vehicle', className: 'font-medium' }, { key: 'job_type', header: 'Service type' },
        { key: 'description', header: 'Work' }, { key: 'total', header: 'Cost', align: 'right', render: (r) => usd(r.total) }, { key: 'job_number', header: 'Job' },
      ]} />}
    </>
  )
}

