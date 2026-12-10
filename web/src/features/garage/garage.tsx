import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { BellRing, CheckCircle2, Clock, FileText, Plus, Wrench } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { ChartCard, ChartGrid } from '@/shared/components/charts'
import { Badge, DataTable, DetailList, Drawer, Field, Modal, Notice, PageHeader, StatCard, StatGrid, StatusBadge, Tabs, useApi, useMutate, useOpenParam } from '@/shared/components/ui'
import { date, money, num, relative } from '@/shared/lib/format'
import { useCan } from '@/app/session'
import { DateInput, Select } from '@/shared/components/pickers'
import { ForYouCard } from '@/shared/components/for-you'

const usd = (v: number) => money(v)
const JOB_TYPES = ['Service', 'Repair', 'Inspection', 'Accident']
const STATUSES = ['Open', 'In progress', 'Waiting for parts', 'Completed']

function NewJob({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useApi<any>(open ? '/api/fleet/vehicles' : null)
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState({ vehicle_id: '', job_type: 'Service', description: '', due_at: '', technician: '' })
  const save = async () => { const r = await run(() => api<any>('/api/garage/jobs', { body: f }), 'Job opened.'); if (r) { qc.invalidateQueries(); onClose() } }
  return (
    <Modal open={open} onClose={onClose} title="New job" footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !f.vehicle_id || !f.description} onClick={save}>Open job</button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Vehicle" required className="sm:col-span-2">{(id) => <Select id={id} className="input" value={f.vehicle_id} onChange={(e) => setF({ ...f, vehicle_id: e.target.value })}><option value="">Choose…</option>{data?.items.map((v: any) => <option key={v.id} value={v.id}>{v.registration} · {v.make} {v.model}</option>)}</Select>}</Field>
        <Field label="Job type" required>{(id) => <Select id={id} className="input" value={f.job_type} onChange={(e) => setF({ ...f, job_type: e.target.value })}>{JOB_TYPES.map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
        <Field label="Due date">{(id) => <DateInput id={id} className="input" value={f.due_at} onChange={(e) => setF({ ...f, due_at: e.target.value })} />}</Field>
        <Field label="Reported issue" required className="sm:col-span-2">{(id) => <textarea id={id} className="input h-20 py-2" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />}</Field>
        <Field label="Technician">{(id) => <input id={id} className="input" value={f.technician} onChange={(e) => setF({ ...f, technician: e.target.value })} />}</Field>
      </div>
    </Modal>
  )
}

function JobDrawer({ job, onClose }: { job: any; onClose: () => void }) {
  const can = useCan()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState<any>(null)
  const j = job
  const editable = j && (!j.invoice_status || j.invoice_status === 'Draft') && can('gar.jobs', 'edit')
  const cur = f ?? (j ? { status: j.status, parts: j.parts, labour: j.labour, technician: j.technician ?? '', mileage_at_service: j.mileage_at_service ?? j.mileage ?? '', work_summary: j.work_summary ?? '', parts_replaced: j.parts_replaced ?? '', recommendations: j.recommendations ?? '' } : null)
  const save = async () => { const ok = await run(() => api(`/api/garage/jobs/${j.id}`, { body: { ...cur, parts: Number(cur.parts) || 0, labour: Number(cur.labour) || 0, mileage_at_service: cur.mileage_at_service === '' ? null : Number(cur.mileage_at_service) } }), 'Job updated.'); if (ok) { setF(null); qc.invalidateQueries(); onClose() } }
  const setReady = async (ready: boolean) => {
    const r = await run(() => api<any>(`/api/garage/jobs/${j.id}/ready`, { body: { ready } }), ready ? 'The driver was told to collect the vehicle.' : 'Marked as not ready.')
    if (r) { qc.invalidateQueries(); onClose() }
  }
  const invoice = async () => { const ok = await run(() => api(`/api/garage/jobs/${j.id}/invoice`, { method: 'POST' }), 'Invoice submitted to Finance.'); if (ok) { qc.invalidateQueries(); onClose() } }
  return (
    <Drawer open={!!j} onClose={() => { setF(null); onClose() }} title={j ? `${j.job_number} · ${j.registration}` : ''} subtitle={j && <span className="flex gap-2"><StatusBadge status={j.status} />{j.invoice_status && <Badge tone="blue">Invoice: {j.invoice_status}</Badge>}</span>}
      footer={j && <>
        {can('gar.jobs', 'edit') && !j.collected_at && (j.ready_for_collection
          ? <button className="btn-ghost" disabled={busy} onClick={() => setReady(false)}>Not ready after all</button>
          : <button className="btn-secondary" disabled={busy} onClick={() => setReady(true)}><BellRing aria-hidden className="h-4 w-4" />Ready for collection</button>)}
        {editable && <button className="btn-secondary" disabled={busy} onClick={save}>Save changes</button>}
        {j.status === 'Completed' && ['Draft', 'Disputed'].includes(j.invoice_status) && can('gar.invoices', 'submit') && <button className="btn-primary" disabled={busy} onClick={invoice}><FileText aria-hidden className="h-4 w-4" />Submit invoice</button>}
      </>}>
      {j && (
        <div className="space-y-6">
          <DetailList items={[['Vehicle', `${j.registration} · ${j.vehicle}`], ['Job type', j.job_type], ['Reported issue', j.description], ['Opened', date(j.opened_at)], ['Due', date(j.due_at)], ['Completed', date(j.completed_at)],
            ...(j.garage ? [['Garage', j.garage] as [string, string]] : []), ...(j.parts_list ? [['Parts fitted', j.parts_list] as [string, string]] : []),
            ...(j.next_service_km ? [['Next service at', `${num(j.next_service_km)} km`] as [string, string]] : []),
            ['Collection', j.collected_at ? `Collected ${date(j.collected_at)}` : j.ready_for_collection ? `Ready since ${date(j.ready_at)}, driver notified` : 'Not ready yet']]} />
          {j.invoice_status === 'Disputed' && <Notice tone="warning">Finance disputed this invoice. Update the amounts if needed, then resubmit.</Notice>}
          {editable ? (
            <div className="grid grid-cols-2 gap-4">
              <Field label="Status" required className="col-span-2">{(id) => <Select id={id} className="input" value={cur.status} onChange={(e) => setF({ ...cur, status: e.target.value })}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>}</Field>
              <Field label="Parts total (USD)">{(id) => <input id={id} inputMode="decimal" className="input tabular" value={cur.parts} onChange={(e) => setF({ ...cur, parts: e.target.value.replace(/[^\d.]/g, '') })} />}</Field>
              <Field label="Labour total (USD)">{(id) => <input id={id} inputMode="decimal" className="input tabular" value={cur.labour} onChange={(e) => setF({ ...cur, labour: e.target.value.replace(/[^\d.]/g, '') })} />}</Field>
              <Field label="Technician" className="col-span-2">{(id) => <input id={id} className="input" value={cur.technician} onChange={(e) => setF({ ...cur, technician: e.target.value })} />}</Field>
              <p className="col-span-2 pt-2 text-[12px] font-medium uppercase tracking-wider text-ink-3">Service record (shown to the driver)</p>
              <Field label="Odometer at service (km)">{(id) => <input id={id} inputMode="numeric" className="input tabular" value={cur.mileage_at_service} onChange={(e) => setF({ ...cur, mileage_at_service: e.target.value.replace(/\D/g, '') })} />}</Field>
              <Field label="Parts replaced">{(id) => <input id={id} className="input" value={cur.parts_replaced} onChange={(e) => setF({ ...cur, parts_replaced: e.target.value })} />}</Field>
              <Field label="Work done" className="col-span-2">{(id) => <textarea id={id} rows={2} className="input" value={cur.work_summary} onChange={(e) => setF({ ...cur, work_summary: e.target.value })} />}</Field>
              <Field label="Recommendations" className="col-span-2">{(id) => <textarea id={id} rows={2} className="input" value={cur.recommendations} onChange={(e) => setF({ ...cur, recommendations: e.target.value })} />}</Field>
            </div>
          ) : <DetailList items={[['Parts', usd(j.parts)], ['Labour', usd(j.labour)], ['Total', usd(j.total)], ['Technician', j.technician], ['Odometer at service', j.mileage_at_service ? `${j.mileage_at_service} km` : '—'], ['Work done', j.work_summary], ['Parts replaced', j.parts_replaced], ['Recommendations', j.recommendations]]} />}
        </div>
      )}
    </Drawer>
  )
}

const jobCols = [
  { key: 'job_number', header: 'Job', className: 'font-medium' }, { key: 'registration', header: 'Vehicle' }, { key: 'vehicle', header: 'Make and model' },
  { key: 'job_type', header: 'Type' }, { key: 'description', header: 'Description' }, { key: 'opened_at', header: 'Opened', render: (r: any) => relative(r.opened_at) },
  { key: 'due_at', header: 'Due', render: (r: any) => date(r.due_at) }, { key: 'technician', header: 'Technician' },
  { key: 'status', header: 'Status', render: (r: any) => <span className="flex flex-wrap items-center gap-1.5"><StatusBadge status={r.status} />{r.ready_for_collection && !r.collected_at ? <Badge tone="success">Ready</Badge> : null}</span> }, { key: 'total', header: 'Total', align: 'right' as const, render: (r: any) => usd(r.total) },
]

export function JobsOverview() {
  const { data, isLoading } = useApi<any>('/api/garage/jobs')
  const can = useCan()
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const [openId, setOpenId] = useOpenParam()
  const items = data?.items ?? []
  const sel = items.find((j: any) => j.id === openId) ?? null
  const n = (s: string) => items.filter((j: any) => j.status === s).length
  const month = new Date().toISOString().slice(0, 7)
  return (
    <>
      <PageHeader title="Jobs" description="Repair and service jobs for the company fleet." actions={can('gar.jobs', 'create') && <button className="btn-primary" onClick={() => setOpen(true)}><Plus aria-hidden className="h-4 w-4" />New job</button>} />
      <StatGrid source={items}>
        <StatCard label="Open" of={(j) => j.status === 'Open'} value={num(n('Open'))} icon={Wrench} onClick={() => nav('/garage/jobs/open')} />
        <StatCard label="In progress" of={(j) => j.status === 'In progress'} value={num(n('In progress'))} icon={Clock} onClick={() => nav('/garage/jobs/in-progress')} />
        <StatCard label="Waiting for parts" to="/garage/jobs/in-progress" of={(j) => j.status === 'Waiting for parts'} value={num(n('Waiting for parts'))} icon={Clock} tone="warning" />
        <StatCard label="Completed this month" of={(j) => j.status === 'Completed'} value={num(items.filter((j: any) => j.completed_at?.startsWith(month)).length)} icon={CheckCircle2} tone="success" onClick={() => nav('/garage/jobs/completed')} />
      </StatGrid>
      <div className="mb-6 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <ForYouCard />
        <ChartCard title="Jobs over time" data={data?.over_time} loading={isLoading} />
      </div>
      <DataTable loading={isLoading} rows={items.filter((j: any) => j.status !== 'Completed')} columns={jobCols} onRowClick={(r: any) => setOpenId(r.id)} emptyTitle="No active jobs" />
      <NewJob open={open} onClose={() => setOpen(false)} />
      <JobDrawer job={sel} onClose={() => setOpenId(null)} />
    </>
  )
}

export function JobList({ status }: { status: string }) {
  const { data, isLoading } = useApi<any>(`/api/garage/jobs?status=${status}`)
  const [openId, setOpenId] = useOpenParam()
  const sel = (data?.items ?? []).find((j: any) => j.id === openId) ?? null
  const title = { open: 'Open jobs', 'in-progress': 'Jobs in progress', completed: 'Completed jobs' }[status]
  const cols = status === 'completed' ? [...jobCols.slice(0, 5), { key: 'completed_at', header: 'Completed', render: (r: any) => date(r.completed_at) }, { key: 'invoice_status', header: 'Invoice', render: (r: any) => <StatusBadge status={r.invoice_status} /> }, jobCols[9]] : jobCols
  return (
    <>
      <PageHeader title={title ?? 'Jobs'} />
      <DataTable loading={isLoading} rows={data?.items} columns={cols} searchKeys={['job_number', 'registration', 'description']} exportName={`jobs-${status}`} onRowClick={(r: any) => setOpenId(r.id)} />
      <JobDrawer job={sel} onClose={() => setOpenId(null)} />
    </>
  )
}

export function Vehicles() {
  const { data, isLoading } = useApi<any>('/api/garage/vehicles')
  const nav = useNavigate()
  return (
    <>
      <PageHeader title="Vehicles and service records" description="Vehicles your garage has worked on. Open one to record a new service." />
      <DataTable loading={isLoading} rows={data?.items} searchKeys={['registration', 'make', 'model']} exportName="vehicles" emptyTitle="No vehicles yet" emptyText="Vehicles appear here once you record a service on them."
        onRowClick={(r) => nav(`/garage/service?plate=${encodeURIComponent(r.registration)}`)} columns={[
          { key: 'registration', header: 'Reg number', className: 'font-medium' },
          { key: 'vehicle', header: 'Vehicle', value: (r) => `${r.make} ${r.model}`, render: (r) => `${r.make} ${r.model}${r.year ? ` (${r.year})` : ''}` },
          { key: 'mileage', header: 'Odometer', align: 'right', render: (r) => (r.mileage ? `${num(r.mileage)} km` : '—') },
          { key: 'next_service_km', header: 'Next service at', align: 'right', render: (r) => (r.next_service_km ? `${num(r.next_service_km)} km` : '—') },
          { key: 'last_visit', header: 'Last visit', render: (r) => date(r.last_visit) }, { key: 'visits', header: 'Visits', align: 'right' },
        ]} />
    </>
  )
}

export function Invoices() {
  const { data, isLoading } = useApi<any>('/api/garage/jobs?status=completed')
  const [tab, setTab] = useState('Draft')
  const [openId, setOpenId] = useOpenParam()
  const items = data?.items ?? []
  const sel = items.find((j: any) => j.id === openId) ?? null
  useEffect(() => { if (sel?.invoice_status) setTab(sel.invoice_status) }, [sel?.id, sel?.invoice_status])
  const sum = (s: string) => items.filter((j: any) => j.invoice_status === s).reduce((a: number, j: any) => a + j.total, 0)
  return (
    <>
      <PageHeader title="Invoices" description="Invoices are generated from each completed job's parts and labour. You see only your own invoice status." />
      <StatGrid source={items} dateOf={(j) => j.completed_at ?? j.opened_at}>
        <StatCard label="Draft" of={(j) => j.invoice_status === 'Draft'} measure={(j) => j.total} money value={usd(sum('Draft'))} icon={FileText} />
        <StatCard label="Submitted" of={(j) => j.invoice_status === 'Submitted'} measure={(j) => j.total} money value={usd(sum('Submitted'))} icon={Clock} />
        <StatCard label="Approved" of={(j) => j.invoice_status === 'Approved'} measure={(j) => j.total} money value={usd(sum('Approved'))} icon={CheckCircle2} />
        <StatCard label="Paid" to="/garage/jobs/completed" of={(j) => j.invoice_status === 'Paid'} measure={(j) => j.total} money value={usd(sum('Paid'))} icon={CheckCircle2} tone="success" />
      </StatGrid>
      <Tabs label="Invoice status" value={tab} onChange={setTab} tabs={['Draft', 'Submitted', 'Approved', 'Paid', 'Disputed'].map((t) => ({ value: t, label: t, count: items.filter((j: any) => j.invoice_status === t).length }))} />
      <DataTable loading={isLoading} rows={items.filter((j: any) => j.invoice_status === tab)} onRowClick={(r: any) => setOpenId(r.id)} columns={[
        { key: 'job_number', header: 'Job', className: 'font-medium' }, { key: 'registration', header: 'Vehicle' }, { key: 'parts', header: 'Parts', align: 'right', render: (r) => usd(r.parts) },
        { key: 'labour', header: 'Labour', align: 'right', render: (r) => usd(r.labour) }, { key: 'total', header: 'Total', align: 'right', render: (r) => <b>{usd(r.total)}</b> },
        { key: 'invoice_status', header: 'Status', render: (r) => <StatusBadge status={r.invoice_status} /> },
      ]} />
      <JobDrawer job={sel} onClose={() => setOpenId(null)} />
    </>
  )
}
