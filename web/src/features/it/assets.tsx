// IT assets: overview, the asset register and adding equipment.
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Laptop, Plus, Users } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { ChartCard } from '@/shared/components/charts'
import { Card, DataTable, Field, Modal, PageHeader, StatCard, StatGrid, StatusBadge, useApi, useMutate } from '@/shared/components/ui'
import { date, money, num } from '@/shared/lib/format'
import { useCan } from '@/app/session'
import { DateInput, Select } from '@/shared/components/pickers'
import { ForYouCard } from '@/shared/components/for-you'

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
