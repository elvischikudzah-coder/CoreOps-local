// Vehicle monitoring: the service schedule (one row per vehicle: plate, car owner, km left to the
// next service), each vehicle's insights (fuel per month for a chosen period, value estimate,
// parts due and likely problems learned from its service history) and the people who may see it.
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Car, CheckCircle2, Fuel, Gauge as GaugeIcon, PackageCheck, TrendingDown, UserMinus, UserPlus, Wrench } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { ChartCard } from '@/shared/components/charts'
import { Badge, Card, DataTable, EmptyState, Notice, PageHeader, Skeleton, StatCard, StatGrid, StatusBadge, useApi, useMutate } from '@/shared/components/ui'
import { DateFilter, DateRange, dateBounds, dateLabel } from '@/shared/components/filters'
import { UserAvatar } from '@/shared/components/avatar'
import { date, money, num } from '@/shared/lib/format'
import { useCan } from '@/app/session'
import { PeoplePicker } from '@/features/admin/groups'

const km = (v?: number | null) => (v === null || v === undefined ? '—' : `${num(v)} km`)

/** "3,200 km left" in the colour of how close it is. */
function KmLeft({ v }: { v?: number | null }) {
  if (v === null || v === undefined) return <span className="text-ink-3">Not known</span>
  const tone = v < 0 ? 'text-error' : v <= 1000 ? 'text-warning' : 'text-ink-strong'
  return <span className={`tabular font-medium ${tone}`}>{v < 0 ? `${num(-v)} km over` : `${num(v)} km`}</span>
}

// ================================================================== service schedule

export function ServiceSchedule() {
  const { data, isLoading } = useApi<any>('/api/fleet/schedule')
  const nav = useNavigate()
  const items: any[] = data?.items ?? []
  const over = items.filter((v) => (v.km_left ?? 1) < 0 || v.service_status === 'Overdue').length
  const soon = items.filter((v) => ['Due soon', 'Due'].includes(v.service_status)).length
  const ready = items.filter((v) => v.ready > 0).length
  return (
    <>
      <PageHeader title="Service schedule" description="Every vehicle, its driver and how far it can go before the next service. Most urgent first. Open a vehicle for its fuel use and predictions." />
      <StatGrid>
        <StatCard label="Vehicles" value={num(items.length)} icon={Car} />
        <StatCard label="Service overdue" value={num(over)} icon={AlertTriangle} tone="warning" />
        <StatCard label="Due soon" value={num(soon)} icon={Wrench} />
        <StatCard label="Ready for collection" value={num(ready)} icon={PackageCheck} tone="success" />
      </StatGrid>
      <DataTable loading={isLoading} rows={items} onRowClick={(r) => nav(`/monitor/${r.id}`)} searchKeys={['registration', 'owner', 'make', 'model']} exportName="service-schedule"
        emptyTitle="No vehicles yet" columns={[
          { key: 'registration', header: 'Reg number', className: 'font-medium', render: (r) => <span className="flex items-center gap-2">{r.registration}{r.ready > 0 && <Badge tone="success">Ready</Badge>}</span> },
          { key: 'vehicle', header: 'Vehicle', value: (r) => `${r.make} ${r.model}`, render: (r) => <span>{r.make} {r.model}<span className="block text-[12px] text-ink-3">{[r.year, r.vtype].filter(Boolean).join(' · ')}</span></span> },
          { key: 'owner', header: 'Car owner', render: (r) => r.owner || <span className="text-ink-3">Unassigned</span> },
          { key: 'mileage', header: 'Odometer', align: 'right', render: (r) => km(r.mileage) },
          { key: 'due_km', header: 'Next service at', align: 'right', render: (r) => km(r.due_km) },
          { key: 'km_left', header: 'Km left', align: 'right', render: (r) => <KmLeft v={r.km_left} /> },
          { key: 'service_status', header: 'Service', render: (r) => <span className="inline-flex flex-col"><StatusBadge status={r.service_status} />{r.due_date && <span className="text-[11px] text-ink-3">by {date(r.due_date)}</span>}</span> },
          { key: 'last_garage', header: 'Last garage', hidden: true },
          { key: 'department', header: 'Department', hidden: true },
        ]} />
    </>
  )
}

// ================================================================== one vehicle

const levelTone = (l: string) => (l === 'High' ? 'error' : l === 'Medium' ? 'warning' : 'neutral') as any

export function VehicleInsights({ id }: { id: string }) {
  const [range, setRange] = useState<DateRange>(null)
  const b = dateBounds(range)
  const q = b ? `?from=${b[0]}&to=${b[1]}` : ''
  const { data, isLoading, error } = useApi<any>(`/api/fleet/vehicles/${id}/insights${q}`)
  const can = useCan()
  const nav = useNavigate()
  if (isLoading && !data) return <div className="space-y-4"><Skeleton className="h-10 w-72" /><Skeleton className="h-64" /></div>
  if (error || !data) return <EmptyState title="Vehicle not found" action={<Link className="btn-secondary" to="/monitor">Back to the schedule</Link>} />
  const v = data.vehicle
  const s = data.service
  const fuel = data.fuel
  const val = data.value
  const m = data.maintenance
  const months = (fuel.months ?? []).map((r: any) => ({ ...r, name: r.month }))
  const period = range ? dateLabel(range) : 'Last 12 months'
  return (
    <>
      <button className="btn-ghost btn-sm mb-2" onClick={() => nav('/monitor')}><ArrowLeft aria-hidden className="h-4 w-4" />Service schedule</button>
      <PageHeader title={`${v.registration} · ${v.make} ${v.model}`} description={[v.year, v.vtype, v.fuel_type, km(v.mileage)].filter(Boolean).join(' · ')}
        actions={<>
          {can('ops.fleet', 'view') && <Link className="btn-secondary" to={`/fleet/vehicles/${id}`}><Car aria-hidden className="h-4 w-4" />Vehicle record</Link>}
          <DateFilter label="Fuel period" value={range} onChange={setRange} />
        </>}>
        {data.owner?.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[13px] text-ink-body">
            <span className="text-ink-3">Car owner</span>
            {data.owner.map((o: any) => <span key={o.id} className="flex items-center gap-2"><UserAvatar id={o.id} name={o.name} avatar={o.avatar} size={24} />{o.name}</span>)}
          </div>
        )}
      </PageHeader>

      <StatGrid>
        <StatCard label="Next service" value={s.km_left == null ? '—' : s.km_left < 0 ? `${num(-s.km_left)} km over` : `${num(s.km_left)} km left`} icon={Wrench}
          tone={s.km_left != null && s.km_left < 0 ? 'warning' : undefined} hint={s.next_due ? `${s.next_due_estimated ? 'About ' : 'By '}${date(s.next_due)}` : undefined} />
        <StatCard label={`Fuel · ${period}`} value={`${num(fuel.totals.litres)} L`} icon={Fuel} hint={`${money(fuel.totals.amount)} · ${num(fuel.totals.litres_per_month)} L a month`} />
        <StatCard label="Fuel economy" value={fuel.totals.km_per_litre ? `${fuel.totals.km_per_litre} km/L` : '—'} icon={GaugeIcon} hint={fuel.totals.cost_per_km ? `${money(fuel.totals.cost_per_km)} a km` : undefined} />
        <StatCard label="Value now (estimate)" value={val.now != null ? money(val.now) : '—'} icon={TrendingDown} hint={val.now != null ? `${val.rate}% a year` : 'Add the purchase price'} />
      </StatGrid>

      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Fuel used per month" description={`${period}. Litres from every fill-up drivers recorded.`} data={months} kind="bar"
          series={[{ key: 'litres', label: 'Litres' }]} format={(x) => `${num(x)} L`} />
        <ChartCard title="Fuel cost per month" description={`${period}. ${fuel.totals.fills} fill-ups, ${num(fuel.totals.km)} km.`} data={months} kind="bar"
          series={[{ key: 'amount', label: 'Cost' }]} format={(x) => money(x)} />
      </div>

      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="Parts due" description="When each part is next due, from when it was last replaced and how long it lasts on this fleet.">
          {!data.parts?.length ? <p className="text-[13px] text-ink-3">No parts recorded yet. Garages add parts when they record a service.</p> : (
            <ul className="divide-y divide-line">
              {data.parts.map((p: any) => (
                <li key={p.part} className="flex items-start justify-between gap-3 py-2.5 text-[13px]">
                  <span>
                    <span className="font-medium text-ink-strong">{p.part}</span>
                    <span className="block text-[12px] text-ink-3">
                      {p.note ?? <>Lasts about {p.life_km ? km(p.life_km) : `${p.life_months} months`}{p.learned_from > 0 ? ` (learned from ${p.learned_from} replacement${p.learned_from === 1 ? '' : 's'})` : ' (typical)'}</>}
                    </span>
                    {p.due_on && <span className="block text-[12px] text-ink-3">Due {p.km_left != null ? <><KmLeft v={p.km_left} /> · </> : null}about {date(p.due_on)}</span>}
                  </span>
                  <StatusBadge status={p.status === 'OK' ? 'Up to date' : p.status} />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Likely problems" description={`Chance of at least one in the next 10,000 km, compared with ${data.model.peers}.`}>
          {!data.risks?.length ? <p className="text-[13px] text-ink-3">Not enough history yet. Predictions start once repairs and driver reports are recorded.</p> : (
            <ul className="space-y-3">
              {data.risks.slice(0, 7).map((r: any) => (
                <li key={r.area} className="text-[13px]">
                  <div className="mb-1 flex items-center justify-between gap-2"><span className="font-medium text-ink-strong">{r.area}</span><Badge tone={levelTone(r.level)}>{r.chance}%</Badge></div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full ${r.level === 'High' ? 'bg-error' : r.level === 'Medium' ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${Math.max(3, r.chance)}%` }} /></div>
                  <p className="mt-1 text-[11px] text-ink-3">{r.events} on this vehicle · {r.per_100k_km} per 100,000 km (fleet {r.fleet_per_100k_km})</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Value and running cost">
          {val.missing ? (
            <Notice tone="blue" title="Purchase price needed">Add the purchase price and date to the vehicle record to see its value over time.{can('ops.fleet', 'edit') && <> <Link className="link" to={`/fleet/vehicles/${id}`}>Open the vehicle record</Link></>}</Notice>
          ) : (
            <ul className="space-y-2 text-[13px]">
              <li className="flex justify-between"><span className="text-ink-3">Bought</span><span>{money(val.price)} · {date(val.since)}</span></li>
              <li className="flex justify-between"><span className="text-ink-3">Value now</span><b className="tabular">{money(val.now)}</b></li>
              <li className="flex justify-between"><span className="text-ink-3">In 1 year</span><span className="tabular">{money(val.in_one_year)}</span></li>
              <li className="flex justify-between"><span className="text-ink-3">In 3 years</span><span className="tabular">{money(val.in_three_years)}</span></li>
              <li className="flex justify-between"><span className="text-ink-3">Loses</span><span>{val.rate}% a year</span></li>
            </ul>
          )}
          <div className="mt-4 space-y-2 border-t border-line pt-3 text-[13px]">
            <div className="flex justify-between"><span className="text-ink-3">Maintenance so far</span><span className="tabular">{money(m.total)}</span></div>
            <div className="flex justify-between"><span className="text-ink-3">Per km</span><span className="tabular">{money(m.cost_per_km)}</span></div>
            <div className="flex justify-between"><span className="text-ink-3">Next 12 months (forecast)</span><b className="tabular">{money(m.next_12_months)}</b></div>
            <div className="flex justify-between"><span className="text-ink-3">Repairs vs fleet</span><span>{m.repair_ratio > 1.15 ? `${Math.round((m.repair_ratio - 1) * 100)}% more` : m.repair_ratio < 0.85 ? `${Math.round((1 - m.repair_ratio) * 100)}% fewer` : 'About the same'}</span></div>
          </div>
        </Card>
      </div>

      {!val.missing && <div className="mb-6"><ChartCard title="Estimated value by year" description="Declining value from the purchase price. The yearly rate depends on the vehicle type, how far it is driven and how often it needs repairs." data={val.curve} kind="line" series={[{ key: 'value', label: 'Value' }]} format={(x) => money(x)} /></div>}

      <h2 className="mb-3 text-lg font-semibold">Service history</h2>
      <DataTable rows={data.history} exportName={`service-history-${v.registration}`} searchKeys={['work_summary', 'description', 'parts', 'garage']} emptyTitle="No service history yet" columns={[
        { key: 'at', header: 'Date', render: (r) => date(r.at) }, { key: 'job_type', header: 'Type' },
        { key: 'mileage_at_service', header: 'Odometer', align: 'right', render: (r) => km(r.mileage_at_service) },
        { key: 'work', header: 'Work done', value: (r) => r.work_summary ?? r.description, render: (r) => <span className="line-clamp-2 max-w-[340px]">{r.work_summary ?? r.description}</span> },
        { key: 'parts', header: 'Parts', render: (r) => <span className="line-clamp-2 max-w-[260px] text-ink-body">{r.parts ?? '—'}</span> },
        { key: 'garage', header: 'Garage' }, { key: 'cost', header: 'Cost', align: 'right', render: (r) => money(r.cost) },
      ]} />
      <p className="mt-4 text-[12px] text-ink-3">Predictions learn from {num(data.model.service_records)} completed garage jobs and {num(data.model.part_records)} part replacements across the company. They are estimates and improve as garages record more services.</p>
    </>
  )
}

// ================================================================== monitors

export function Monitors() {
  const { data, isLoading } = useApi<any>('/api/fleet/monitors')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [adding, setAdding] = useState(false)
  const items: any[] = data?.items ?? []
  const add = async (ids: string[]) => { if (await run(() => api('/api/fleet/monitors', { body: { user_ids: ids } }), 'Added. They can now see Vehicle monitoring.')) { setAdding(false); qc.invalidateQueries() } }
  const remove = async (p: any) => { if (!confirm(`Stop ${p.name} from seeing Vehicle monitoring?`)) return; if (await run(() => api(`/api/fleet/monitors/${p.id}`, { method: 'DELETE' }), 'Removed.')) qc.invalidateQueries() }
  return (
    <>
      <PageHeader title="Monitors" description="People who can see the service schedule, fuel use and predictions for every vehicle (read only). Fleet Managers always can."
        actions={<button className="btn-primary" onClick={() => setAdding(true)}><UserPlus aria-hidden className="h-4 w-4" />Add people</button>} />
      {adding && data && <PeoplePicker people={data.people} exclude={items.map((p) => p.id)} onAdd={add} onCancel={() => setAdding(false)} />}
      <DataTable loading={isLoading || busy} rows={items} emptyTitle="No monitors yet" emptyText="Add managers or finance people who should follow the fleet." columns={[
        { key: 'name', header: 'Person', render: (r) => <span className="flex items-center gap-3"><UserAvatar id={r.id} name={r.name} avatar={r.avatar} size={30} /><span><span className="block font-medium text-ink-strong">{r.name}</span><span className="text-[12px] text-ink-3">{r.email}</span></span></span> },
        { key: 'job_title', header: 'Job title' }, { key: 'department', header: 'Department' },
        { key: 'act', header: '', sortable: false, render: (r) => <button className="btn-ghost btn-sm" onClick={() => remove(r)}><UserMinus aria-hidden className="h-4 w-4" />Remove</button> },
      ]} />
      {!isLoading && <p className="mt-3 flex items-center gap-2 text-[12px] text-ink-3"><CheckCircle2 aria-hidden className="h-4 w-4" />They are notified when added, and see Vehicle monitoring in their menu.</p>}
    </>
  )
}
