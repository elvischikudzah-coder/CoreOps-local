// My Vehicle (Employee portal). Shown only while a vehicle is assigned to the signed-in person —
// the server grants the menu item and checks every request. Read-only, except reporting issues
// and submitting mileage or fuel fill-ups (odometer photo + fuel receipt). No costs unless the Fleet
// Manager turns them on for the vehicle.
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock, Camera, CarFront, ChevronDown, FileText, Fuel, Gauge, MessageSquare, Phone, Plus, Receipt, Send, ShieldAlert, Wrench, X } from 'lucide-react'
import { api, isQueued } from '@/shared/lib/api'
import {
  Badge, Card, DataTable, DetailList, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, Spinner, StatCard, StatGrid, StatusBadge, Tabs, useApi, useMutate, useSnack,
} from '@/shared/components/ui'
import { date, dateTime, money, num, relative, todayISO } from '@/shared/lib/format'
import { useCan } from '@/app/session'
import { DateInput, Select } from '@/shared/components/pickers'

const km = (v?: number | null) => (v === null || v === undefined ? '—' : `${num(v)} km`)

/** One line on what "next service" means for this vehicle. */
export function serviceLine(s: any): string {
  if (!s || s.status === 'Unknown') return 'No service schedule recorded yet. Your fleet manager sets the intervals.'
  const parts: string[] = []
  if (s.km_left !== null && s.km_left !== undefined) parts.push(s.km_left < 0 ? `${num(-s.km_left)} km past the service mileage` : `${num(s.km_left)} km to go`)
  if (s.days_left !== null && s.days_left !== undefined) parts.push(s.days_left < 0 ? `${-s.days_left} days past the service date` : `${s.days_left} days to go`)
  return parts.join(' or ') + (parts.length > 1 ? ', whichever comes first.' : '.')
}

export function ServicePanel({ s }: { s: any }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={s?.status} />
        {s?.next_due && <span className="text-[13px] text-ink-2">Next service {s.next_due_estimated ? 'around' : 'by'} <b className="text-ink-strong">{date(s.next_due)}</b>{s.next_due_estimated && <> <Badge tone="neutral">estimate</Badge></>}</span>}
      </div>
      <p className="text-[13px] text-ink-body">{serviceLine(s)}</p>
      {/* How the km left is worked out: the garage's last service and the latest odometer (fuel stop). */}
      {(s?.last_service?.km != null || s?.odometer?.km != null) && (
        <ul className="space-y-1 rounded-xl border border-line bg-bg px-3 py-2 text-[12.5px] text-ink-2">
          {s?.last_service?.km != null && <li>Last service: <b className="text-ink-strong">{km(s.last_service.km)}</b>{s.last_service.date ? ` on ${date(s.last_service.date)}` : ''}{s.last_service.job ? ` (garage job ${s.last_service.job})` : ''}</li>}
          {s?.due_km != null && <li>Next service at: <b className="text-ink-strong">{km(s.due_km)}</b>{s.interval_km ? ` (every ${num(s.interval_km)} km)` : ''}</li>}
          {s?.odometer?.km != null && <li>Odometer now: <b className="text-ink-strong">{km(s.odometer.km)}</b>{s.odometer.date ? ` on ${date(s.odometer.date)}` : ''}{s.odometer.source === 'fuel' ? ` · fuel stop${s.odometer.station ? ` at ${s.odometer.station}` : ''} (odometer photo)` : s.odometer.source === 'reading' ? ' · mileage reading' : ''}</li>}
          {s?.km_left != null && <li>Left before the service: <b className={s.km_left < 0 ? 'text-error' : 'text-ink-strong'}>{s.km_left < 0 ? `${num(-s.km_left)} km overdue` : km(s.km_left)}</b></li>}
        </ul>
      )}
      <DetailList items={[
        ['Service due at', s?.due_km ? km(s.due_km) : '—'],
        ['Service due by date', s?.due_date ? date(s.due_date) : '—'],
        ['Mileage reached around', s?.mileage_estimate_date ? <>{date(s.mileage_estimate_date)} <Badge tone="neutral">estimate</Badge></> : '—'],
        ['Average use', s?.km_per_day ? `${num(s.km_per_day)} km a day (recent readings)` : 'Not enough readings yet'],
      ]} />
      {s?.mileage_estimate_date && <p className="text-[12px] text-ink-3">Estimates use your recent mileage readings only and change as you drive more or less.</p>}
    </div>
  )
}

function useVehicles() {
  const { data, isLoading } = useApi<any>('/api/my-vehicle')
  const [params, setParams] = useSearchParams()
  const items: any[] = data?.items ?? []
  const picked = params.get('v')
  const current = items.find((v) => v.id === picked) ?? items[0]
  return { items, isLoading, current, pick: (id: string) => setParams({ v: id }, { replace: true }) }
}

function VehiclePicker({ items, current, pick }: { items: any[]; current: any; pick: (id: string) => void }) {
  if (items.length < 2) return null
  return (
    <div role="tablist" aria-label="Your vehicles" className="mb-5 flex flex-wrap gap-2">
      {items.map((v) => (
        <button key={v.id} role="tab" aria-selected={v.id === current?.id} onClick={() => pick(v.id)}
          className={`flex cursor-pointer items-center gap-2 rounded-xl border px-4 py-2.5 text-left text-[13px] transition ${v.id === current?.id ? 'border-primary bg-primary-tint text-ink-strong' : 'border-line bg-surface text-ink-body hover:border-primary/60'}`}>
          <CarFront aria-hidden className="h-4 w-4" /><span><b>{v.registration}</b> · {v.make} {v.model}</span>
          {['Due', 'Overdue'].includes(v.service?.status) && <span aria-label="Service due" className="h-2 w-2 rounded-full bg-error" />}
        </button>
      ))}
    </div>
  )
}

/** The garage finished: come and collect the vehicle. */
function ReadyBanner({ vehicleId, r }: { vehicleId: string; r: any }) {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const collected = async () => { if (await run(() => api(`/api/my-vehicle/${vehicleId}/collected`, { method: 'POST' }), 'Thanks. The garage and fleet manager can see you collected it.')) qc.invalidateQueries() }
  return (
    <div className="mb-4">
      <Notice tone="success" title="Your vehicle is ready for collection"
        action={<button className="btn-primary btn-sm" disabled={busy} onClick={collected}>I've collected it</button>}>
        {r.garage ?? 'The garage'} finished the {String(r.job_type ?? 'work').toLowerCase()}{r.ready_at ? ` (${relative(r.ready_at)})` : ''}.
        {r.address && <> Collect it at {r.address}.</>}
        {r.phone && <> <a className="link inline-flex items-center gap-1" href={`tel:${r.phone.replace(/\s/g, '')}`}><Phone aria-hidden className="h-3.5 w-3.5" />{r.phone}</a></>}
      </Notice>
    </div>
  )
}

export function MyVehicle() {
  const { items, isLoading, current, pick } = useVehicles()
  const { data, isLoading: loadingOne } = useApi<any>(current ? `/api/my-vehicle/${current.id}` : null)
  const can = useCan()
  const [tab, setTab] = useState<'history' | 'documents' | 'readings' | 'fuel' | 'reports'>('history')
  const [mileage, setMileage] = useState(false)
  const [fuel, setFuel] = useState(false)
  const { data: fills, isLoading: loadingFuel } = useApi<any>(current ? `/api/my-vehicle/${current.id}/fuel` : null)
  if (isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-64" /><Skeleton className="h-40" /><Skeleton className="h-64" /></div>
  if (!current) return <><PageHeader title="My Vehicle" /><EmptyState title="No vehicle is assigned to you" text="When your fleet manager assigns you a vehicle it appears here." /></>
  const v = data?.vehicle ?? current
  const s = v.service
  const expiring = (v.expiries ?? []).filter((e: any) => e.status && e.status !== 'Valid')
  return (
    <>
      <PageHeader title="My Vehicle" description="Service status, documents and history for the vehicle assigned to you. Report problems and keep the mileage up to date."
        actions={can('emp.vehicle', 'create') && <>
          <button className="btn-secondary" onClick={() => setMileage(true)}><Gauge aria-hidden className="h-4 w-4" />Submit mileage</button>
          <button className="btn-secondary" onClick={() => setFuel(true)}><Fuel aria-hidden className="h-4 w-4" />Add fuel</button>
          <Link className="btn-primary" to={`/my-vehicle/report?v=${current.id}`}><AlertTriangle aria-hidden className="h-4 w-4" />Report an issue</Link>
        </>} />
      <VehiclePicker items={items} current={current} pick={pick} />
      {data?.ready && <ReadyBanner vehicleId={current.id} r={data.ready} />}
      {data?.in_garage && <div className="mb-4"><Notice tone="warning">This vehicle is with the garage: {data.in_garage.job_type.toLowerCase()} — {data.in_garage.status.toLowerCase()}.</Notice></div>}
      {expiring.length > 0 && <div className="mb-4"><Notice tone={expiring.some((e: any) => e.status === 'Expired') ? 'error' : 'warning'}>{expiring.map((e: any) => `${e.label} ${e.status === 'Expired' ? 'expired' : 'expires'} ${date(e.date)}`).join(' · ')}. Your fleet manager has been told.</Notice></div>}

      <StatGrid>
        <StatCard label="Odometer" value={km(v.mileage)} icon={Gauge} rows={[['Last reading', data?.readings?.[0] ? date(data.readings[0].recorded_on) : '—']]} />
        <StatCard label="Next service" value={s?.next_due ? date(s.next_due) : '—'} icon={Wrench} tone={['Due', 'Overdue'].includes(s?.status) ? 'warning' : undefined} rows={[['Status', s?.status ?? '—']]} />
        <StatCard label="Unresolved reports" value={num(v.open_issues ?? (data?.issues ?? []).filter((i: any) => !['Resolved', 'Closed', 'Rejected'].includes(i.status)).length)} icon={AlertTriangle} to="/my-vehicle/issues" />
        <StatCard label="Assigned to you since" value={date(v.assigned_at)} icon={CalendarClock} />
      </StatGrid>

      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title={`${v.registration} · ${v.make} ${v.model}`} className="lg:col-span-1">
          <DetailList items={[
            ['Type', v.vtype], ['Year', v.year ?? '—'], ['Colour', v.colour ?? '—'], ['Fuel', v.fuel_type ?? '—'], ['Engine', v.engine ?? '—'],
            ['VIN', v.vin ?? '—'], ['Department', v.department ?? '—'],
          ]} />
          {v.fleet_contact && <p className="mt-4 flex items-start gap-2 rounded-xl bg-muted/60 p-3 text-[13px]"><Phone aria-hidden className="mt-0.5 h-4 w-4 text-primary" /><span><span className="block text-[11px] uppercase tracking-wider text-ink-3">Fleet contact</span>{v.fleet_contact}</span></p>}
        </Card>
        <Card title="Service" description="Due by mileage or date, whichever comes first.">
          {loadingOne ? <Skeleton className="h-32" /> : <ServicePanel s={s} />}
        </Card>
        <Card title="Documents and expiry">
          <ul className="space-y-2.5">
            {(v.expiries ?? []).map((e: any) => (
              <li key={e.label} className="flex items-center justify-between gap-3 text-[13px]">
                <span>{e.label}<span className="block text-[12px] text-ink-3">{e.date ? `Expires ${date(e.date)}` : 'Not recorded'}</span></span>
                <StatusBadge status={e.status} />
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Tabs label="Vehicle records" value={tab} onChange={setTab} tabs={[
        { value: 'history', label: 'Service history', count: data?.history?.length },
        { value: 'documents', label: 'Documents', count: data?.documents?.length },
        { value: 'readings', label: 'My mileage readings', count: data?.readings?.length },
        { value: 'fuel', label: 'Fuel', count: fills?.items?.length },
        { value: 'reports', label: 'My reports', count: data?.issues?.length },
      ]} />
      <div className="mt-4">
        {tab === 'history' && (v.show_history === 0 ? <EmptyState title="Service history is not shared for this vehicle" text="Ask your fleet manager if you need it." /> : (
          <div className="space-y-3">
            {(data?.history ?? []).map((j: any) => (
              <div key={j.id} className="card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-ink-strong">{j.job_type} · {j.job_number}</p>
                  <span className="flex items-center gap-3 text-[13px] text-ink-2"><StatusBadge status={j.status} />{date(j.completed_at ?? j.opened_at)}</span>
                </div>
                <p className="mt-1 text-[13px] text-ink-body">{j.work_summary || j.description}</p>
                <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 text-[13px] sm:grid-cols-3">
                  <div><dt className="text-ink-3">Odometer</dt><dd>{km(j.mileage_at_service)}</dd></div>
                  <div><dt className="text-ink-3">Parts replaced</dt><dd>{j.parts_replaced || '—'}</dd></div>
                  {j.cost !== undefined && <div><dt className="text-ink-3">Cost</dt><dd>{money(j.cost)}</dd></div>}
                </dl>
                {j.recommendations && <p className="mt-3 rounded-lg bg-secondary/10 px-3 py-2 text-[13px]"><b>Recommendation:</b> {j.recommendations}</p>}
              </div>
            ))}
            {!data?.history?.length && <EmptyState title="No service records yet" />}
          </div>
        ))}
        {tab === 'documents' && (v.show_documents === 0 ? <EmptyState title="Documents are not shared for this vehicle" /> : (
          <ul className="card divide-y divide-line">
            {(data?.documents ?? []).map((d: any) => (
              <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]">
                <span className="flex items-center gap-3"><FileText aria-hidden className="h-4 w-4 text-primary" /><span><b className="font-medium text-ink-strong">{d.title}</b><span className="block text-ink-3">{d.doc_type}{d.expires_on ? ` · expires ${date(d.expires_on)}` : ''}</span></span></span>
                <a className="btn-secondary btn-sm" href={`/api/vehicle-files/${d.id}`} target="_blank" rel="noreferrer">Open</a>
              </li>
            ))}
            {!data?.documents?.length && <li><EmptyState title="No documents shared yet" /></li>}
          </ul>
        ))}
        {tab === 'readings' && <DataTable rows={data?.readings} loading={loadingOne} emptyTitle="No readings yet" emptyText="Use Submit mileage to record the odometer." columns={[
          { key: 'recorded_on', header: 'Date', render: (r) => date(r.recorded_on) },
          { key: 'reading', header: 'Reading', align: 'right', render: (r) => km(r.reading) },
          { key: 'inc', header: 'Since previous', align: 'right', value: (r) => (r.previous != null ? r.reading - r.previous : null), render: (r) => (r.previous != null ? `+${num(r.reading - r.previous)} km` : '—') },
          { key: 'status', header: 'Status', render: (r) => <span title={r.flag_reason ?? undefined}><StatusBadge status={r.status === 'Flagged' ? 'Under review' : r.status} /></span> },
          { key: 'note', header: 'Note' },
        ]} />}
        {tab === 'fuel' && <FuelTable rows={fills?.items} loading={loadingFuel} />}
        {tab === 'reports' && <IssueList rows={data?.issues} loading={loadingOne} />}
      </div>
      <MileageModal open={mileage} onClose={() => setMileage(false)} vehicle={v} />
      <FuelModal open={fuel} onClose={() => setFuel(false)} vehicle={v} />
    </>
  )
}

/** Everything else a fuel receipt says, kept with the fill-up (keys as the server's FUEL_DETAILS). */
const FUEL_DETAILS: { key: string; label: string; hint?: string }[] = [
  { key: 'receipt_number', label: 'Receipt no.' }, { key: 'filled_time', label: 'Time' }, { key: 'pump', label: 'Pump' },
  { key: 'attendant', label: 'Attendant' }, { key: 'product', label: 'Product' }, { key: 'unit_price', label: 'Unit price', hint: 'Per litre' },
  { key: 'payment_method', label: 'Payment method' }, { key: 'card_last4', label: 'Card (last 4)', hint: 'Only the last 4 digits are kept' },
  { key: 'card_transaction', label: 'Card transaction' }, { key: 'card_balance_before', label: 'Card balance before' },
  { key: 'fuel_redeemed', label: 'Fuel redeemed' }, { key: 'card_balance_after', label: 'Card balance after' }, { key: 'payment_status', label: 'Status' },
]
const emptyDetails = () => Object.fromEntries(FUEL_DETAILS.map((d) => [d.key, ''])) as Record<string, string>

/** Fill-ups: odometer, distance since the last fill-up, litres, km per litre, cost and the receipt. */
export function FuelTable({ rows, loading, driver }: { rows?: any[]; loading?: boolean; driver?: boolean }) {
  return <DataTable rows={rows} loading={loading} emptyTitle="No fill-ups yet" emptyText="Use Add fuel after filling up: a photo of the odometer and the fuel receipt." exportName="fuel" columns={[
    { key: 'filled_on', header: 'Date', render: (r) => date(r.filled_on) },
    ...(driver ? [{ key: 'registration', header: 'Vehicle' }, { key: 'driver', header: 'Driver' }] : []),
    { key: 'reading', header: 'Odometer', align: 'right', render: (r) => km(r.reading) },
    { key: 'distance', header: 'Distance', align: 'right', render: (r) => (r.distance ? `${num(r.distance)} km` : '—') },
    { key: 'litres', header: 'Litres', align: 'right', render: (r) => (r.litres ? `${r.litres} L` : '—') },
    { key: 'km_per_litre', header: 'km / L', align: 'right', render: (r) => r.km_per_litre ?? '—' },
    { key: 'amount', header: 'Amount', align: 'right', render: (r) => (r.amount != null ? money(r.amount, r.currency ?? 'USD') : '—') },
    { key: 'station', header: 'Station', render: (r) => r.station ?? '—' },
    { key: 'product', header: 'Product', render: (r) => r.product ?? '—' },
    ...FUEL_DETAILS.filter((d) => d.key !== 'product').map((d) => ({ key: d.key, header: d.label, hidden: true,
      render: (r: any) => (r[d.key] == null || r[d.key] === '' ? '—' : d.key === 'card_last4' ? `•••• ${r[d.key]}` : d.key === 'unit_price' ? money(r[d.key], r.currency ?? 'USD') : String(r[d.key])) })),
    { key: 'reading_status', header: 'Reading', render: (r) => <span title={r.flag_reason ?? undefined}><StatusBadge status={r.reading_status === 'Flagged' ? 'Under review' : r.reading_status ?? 'Accepted'} /></span> },
    { key: 'files', header: 'Photos', sortable: false, filter: false, render: (r) => (
      <span className="flex gap-2">
        {r.odometer_doc_id && <a className="link inline-flex items-center gap-1" href={`/api/vehicle-files/${r.odometer_doc_id}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}><Gauge aria-hidden className="h-3.5 w-3.5" />Odometer</a>}
        {r.receipt_id && <a className="link inline-flex items-center gap-1" href={`/api/receipts/${r.receipt_id}/file`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}><Receipt aria-hidden className="h-3.5 w-3.5" />Receipt</a>}
      </span>
    ) },
  ]} />
}

/** One photo for the fuel form: take or choose it, with a preview. */
function PhotoPick({ label, hint, file, onPick, accept = 'image/*' }: { label: string; hint: string; file: File | null; onPick: (f: File | null) => void; accept?: string }) {
  const url = useMemo(() => (file && file.type.startsWith('image/') ? URL.createObjectURL(file) : null), [file])
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  return (
    <label className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 overflow-hidden rounded-2xl border-2 border-dashed text-center transition-colors ${file ? 'border-primary/40' : 'border-line hover:border-primary hover:bg-primary-tint'} h-36`}>
      {url ? <img src={url} alt="" className="h-full w-full object-cover" />
        : file ? <span className="px-3 text-[13px] font-medium text-ink-strong"><FileText aria-hidden className="mx-auto mb-1 h-5 w-5 text-primary" />{file.name}</span>
          : <><Camera aria-hidden className="h-5 w-5 text-primary" /><span className="text-[13px] font-medium text-ink-strong">{label}</span><span className="px-3 text-[11px] text-ink-3">{hint}</span></>}
      <input type="file" accept={accept} className="sr-only" onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
    </label>
  )
}

/** Add fuel: odometer reading and photo, the fuel receipt (goes to your Receipts too), and optionally litres, amount and station. */
function FuelModal({ open, onClose, vehicle }: { open: boolean; onClose: () => void; vehicle: any }) {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const snack = useSnack()
  const [f, setF] = useState({ reading: '', recorded_on: todayISO(), litres: '', amount: '', currency: 'USD', station: '' })
  const [odo, setOdo] = useState<File | null>(null)
  const [rec, setRec] = useState<File | null>(null)
  const [details, setDetails] = useState<Record<string, string>>(emptyDetails)
  const [moreOpen, setMoreOpen] = useState(false)
  const [warning, setWarning] = useState<string | null>(null)
  useEffect(() => { if (open) { setF({ reading: '', recorded_on: todayISO(), litres: '', amount: '', currency: 'USD', station: '' }); setOdo(null); setRec(null); setFound([]); setDetails(emptyDetails()); setMoreOpen(false); setWarning(null) } }, [open])
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }))
  // Reading the photos: the odometer number, and litres / amount / currency / station / date from the
  // receipt. Only empty fields are filled; the driver checks everything before saving.
  const [reading, setReading] = useState<{ odometer?: boolean; receipt?: boolean }>({})
  const [found, setFound] = useState<string[]>([])
  const readPhoto = async (kind: 'odometer' | 'receipt', file: File | null) => {
    if (kind === 'odometer') setOdo(file); else setRec(file)
    if (!file) return
    setReading((r) => ({ ...r, [kind]: true }))
    try {
      const fd = new FormData(); fd.append(kind, file)
      const r = await api<any>(`/api/my-vehicle/${vehicle.id}/fuel/read`, { form: fd })
      const got: string[] = []
      setF((x) => {
        const n = { ...x }
        const fill = (k: keyof typeof x, v: any, label: string) => { if (v != null && v !== '' && !x[k]) { (n as any)[k] = String(v); got.push(label) } }
        if (kind === 'odometer') fill('reading', r.reading, 'odometer')
        else {
          fill('litres', r.litres, 'litres'); fill('amount', r.amount != null ? Number(r.amount).toFixed(2) : null, 'amount'); fill('station', r.station, 'station')
          if (r.currency && ['USD', 'ZWG', 'ZAR', 'ZWL'].includes(r.currency)) { n.currency = r.currency; got.push('currency') }
          if (r.date && r.date <= todayISO()) { n.recorded_on = r.date; got.push('date') }
        }
        return n
      })
      if (kind === 'receipt') {
        // Every other labelled line on the receipt (pump, attendant, card…); empty fields only.
        const seen = FUEL_DETAILS.filter((d) => r[d.key] != null && r[d.key] !== '')
        setDetails((x) => { const n = { ...x }; seen.forEach((d) => { if (!x[d.key]) n[d.key] = String(r[d.key]) }); return n })
        if (seen.length) { got.push(`${seen.length} receipt detail${seen.length === 1 ? '' : 's'}`); setMoreOpen(true) }
        setWarning(r.warning ?? null)
      }
      setFound((g) => [...new Set([...g, ...got])])
      if (kind === 'odometer' && r.reading == null) snack({ tone: 'warning', message: 'Couldn’t read the odometer from the photo — type the reading.' })
    } catch { /* reading is a help only; the form still works */ }
    finally { setReading((r) => ({ ...r, [kind]: false })) }
  }
  const lower = f.reading !== '' && vehicle?.mileage != null && Number(f.reading) < vehicle.mileage
  const save = async () => {
    const fd = new FormData()
    Object.entries(f).forEach(([k, v]) => v && fd.append(k, v))
    Object.entries(details).forEach(([k, v]) => v.trim() && fd.append(k, v.trim()))
    if (odo) fd.append('odometer', odo)
    if (rec) fd.append('receipt', rec)
    const r = await run(() => api<any>(`/api/my-vehicle/${vehicle.id}/fuel`, { form: fd }))
    if (!r) return
    qc.invalidateQueries()
    onClose()
    if (isQueued(r)) return // kept offline: sent (and checked) when Vantora can be reached
    snack(r.status === 'Flagged'
      ? { tone: 'error', message: `Saved. The reading was sent to your fleet manager to check: ${r.flag_reason}` }
      : { tone: 'success', message: 'Fill-up saved. The receipt is in your Receipts, where it’s read for you.' })
  }
  return (
    <Modal open={open} onClose={onClose} title={`Add fuel · ${vehicle?.registration ?? ''}`}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !f.reading || lower || !odo || !rec || reading.odometer || reading.receipt} onClick={save}><Fuel aria-hidden className="h-4 w-4" />Save fill-up</button></>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <PhotoPick label="Odometer photo" hint="The dashboard reading, clearly visible" file={odo} onPick={(x) => readPhoto('odometer', x)} />
          <PhotoPick label="Fuel receipt" hint="Photo or PDF of the receipt" file={rec} onPick={(x) => readPhoto('receipt', x)} accept="image/*,application/pdf" />
        </div>
        {(reading.odometer || reading.receipt) && <Notice tone="blue"><span className="inline-flex items-center gap-2"><Spinner label="Reading" />Reading {reading.odometer && reading.receipt ? 'the photos' : reading.odometer ? 'the odometer' : 'the receipt'}…</span></Notice>}
        {!reading.odometer && !reading.receipt && found.length > 0 && <Notice tone="success">Filled in from the photos: {found.join(', ')}. Check them before saving.</Notice>}
        {warning && <Notice tone="warning">{warning}</Notice>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Odometer reading (km)" required error={lower ? `Must be at least ${num(vehicle.mileage)} km.` : undefined}>{(id) => <input id={id} inputMode="numeric" className="input tabular" value={f.reading} onChange={(e) => set('reading', e.target.value.replace(/\D/g, ''))} placeholder={vehicle?.mileage ? `Last: ${num(vehicle.mileage)}` : ''} />}</Field>
          <Field label="Date" required>{(id) => <DateInput id={id} className="input" value={f.recorded_on} max={todayISO()} onChange={(e) => set('recorded_on', e.target.value)} />}</Field>
          <Field label="Litres" hint="For km per litre.">{(id) => <input id={id} inputMode="decimal" className="input tabular" value={f.litres} onChange={(e) => set('litres', e.target.value.replace(/[^\d.]/g, ''))} />}</Field>
          <Field label="Amount" hint="Read from the receipt if left empty.">{(id) => (
            <div className="flex gap-2">
              <Select id={`${id}-c`} aria-label="Currency" className="input w-24" value={f.currency} onChange={(e) => set('currency', e.target.value)}>{['USD', 'ZWG', 'ZAR', 'ZWL'].map((c) => <option key={c}>{c}</option>)}</Select>
              <input id={id} inputMode="decimal" className="input tabular flex-1" value={f.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} />
            </div>
          )}</Field>
          <Field label="Station" className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.station} onChange={(e) => set('station', e.target.value)} placeholder="Read from the receipt if left empty" />}</Field>
        </div>
        <div className="rounded-2xl border border-line">
          <button type="button" className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
            <span>
              <span className="block text-[13px] font-medium text-ink-strong">Receipt details</span>
              <span className="block text-[11.5px] text-ink-3">{Object.values(details).filter(Boolean).length ? `${Object.values(details).filter(Boolean).length} of ${FUEL_DETAILS.length} filled in` : 'Receipt no., pump, attendant, product, payment and card'}</span>
            </span>
            <ChevronDown aria-hidden className={`h-4 w-4 text-ink-3 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
          </button>
          {moreOpen && (
            <div className="grid grid-cols-1 gap-3 border-t border-line px-4 py-4 sm:grid-cols-2">
              {FUEL_DETAILS.map((d) => (
                <Field key={d.key} label={d.label} hint={d.hint}>{(id) => (
                  <input id={id} className="input" value={details[d.key]} inputMode={d.key === 'unit_price' || d.key === 'card_last4' || d.key === 'pump' ? 'decimal' : undefined}
                    onChange={(e) => { const v = d.key === 'card_last4' ? e.target.value.replace(/\D/g, '').slice(-4) : e.target.value; setDetails((x) => ({ ...x, [d.key]: v })) }} />
                )}</Field>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

function MileageModal({ open, onClose, vehicle }: { open: boolean; onClose: () => void; vehicle: any }) {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const snack = useSnack()
  const [reading, setReading] = useState('')
  const [on, setOn] = useState(todayISO())
  const [note, setNote] = useState('')
  useEffect(() => { if (open) { setReading(''); setOn(todayISO()); setNote('') } }, [open])
  const n = Number(reading)
  const lower = reading !== '' && vehicle?.mileage != null && n < vehicle.mileage
  const save = async () => {
    const r = await run(() => api<any>(`/api/my-vehicle/${vehicle.id}/mileage`, { body: { reading: n, recorded_on: on, note } }))
    if (!r) return
    qc.invalidateQueries()
    onClose()
    if (isQueued(r)) return // kept offline: sent (and checked) when Vantora can be reached
    snack(r.status === 'Flagged' ? { tone: 'error', message: `Saved and sent to your fleet manager to check: ${r.flag_reason}` } : { tone: 'success', message: 'Mileage saved.' })
  }
  return (
    <Modal open={open} onClose={onClose} title={`Submit mileage · ${vehicle?.registration ?? ''}`} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !reading || lower} onClick={save}>Save reading</button></>}>
      <div className="space-y-4">
        <p className="text-[13px] text-ink-2">Last recorded: <b className="text-ink-strong">{km(vehicle?.mileage)}</b>. Readings can't go down; unusually large jumps are checked by your fleet manager.</p>
        <Field label="Odometer reading (km)" required error={lower ? `Must be at least ${num(vehicle.mileage)} km.` : undefined}>{(id) => <input id={id} autoFocus inputMode="numeric" className="input tabular" value={reading} onChange={(e) => setReading(e.target.value.replace(/\D/g, ''))} />}</Field>
        <Field label="Date of reading" required>{(id) => <DateInput id={id} className="input" value={on} max={todayISO()} onChange={(e) => setOn(e.target.value)} />}</Field>
        <Field label="Note">{(id) => <input id={id} className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. after the Bulawayo trip" />}</Field>
      </div>
    </Modal>
  )
}

function IssueList({ rows, loading }: { rows?: any[]; loading?: boolean }) {
  const nav = useNavigate()
  return <DataTable rows={rows} loading={loading} onRowClick={(r) => nav(`/my-vehicle/issues/${r.id}`)} emptyTitle="No reports" emptyText="Problems you report appear here with their progress." searchKeys={['reference', 'title', 'category']} columns={[
    { key: 'reference', header: 'Reference', className: 'font-medium' },
    ...(rows?.some((r) => r.registration) ? [{ key: 'registration', header: 'Vehicle' }] : []),
    { key: 'title', header: 'Problem', render: (r: any) => <span className="flex items-center gap-2">{r.safety_risk ? <ShieldAlert aria-label="Safety risk" className="h-4 w-4 text-error" /> : null}{r.title}</span> },
    { key: 'category', header: 'Category' }, { key: 'severity', header: 'Severity', render: (r: any) => <StatusBadge status={r.severity} /> },
    { key: 'status', header: 'Status', render: (r: any) => <StatusBadge status={r.status} /> },
    { key: 'updated_at', header: 'Last update', render: (r: any) => relative(r.updated_at) },
  ]} />
}

export function MyIssues() {
  const { data, isLoading } = useApi<any>('/api/my-vehicle/issues')
  return (
    <>
      <PageHeader title="My reports" description="Problems you reported and what the fleet team is doing about them." actions={<Link className="btn-primary" to="/my-vehicle/report"><Plus aria-hidden className="h-4 w-4" />Report an issue</Link>} />
      <IssueList rows={data?.items} loading={isLoading} />
    </>
  )
}

export function ReportIssue() {
  const { items, current, isLoading } = useVehicles()
  const { data } = useApi<any>(current ? `/api/my-vehicle/${current.id}` : null)
  const nav = useNavigate()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [vid, setVid] = useState('')
  const [f, setF] = useState<any>({ category: '', severity: 'Medium', title: '', description: '', safety_risk: false, drivable: true, mileage: '', location: '' })
  const [photos, setPhotos] = useState<File[]>([])
  const previews = useMemo(() => photos.map((p) => URL.createObjectURL(p)), [photos])
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews])
  useEffect(() => { if (current && !vid) setVid(current.id) }, [current, vid])
  const opts = data?.options ?? { categories: [], severities: ['Low', 'Medium', 'High', 'Critical'] }
  if (isLoading) return <Skeleton className="h-64" />
  if (!items.length) return <EmptyState title="No vehicle is assigned to you" />
  const submit = async () => {
    const r = await run(() => api<any>(`/api/my-vehicle/${vid}/issues`, { body: { ...f, mileage: f.mileage ? Number(f.mileage) : null } }))
    if (!r) return
    if (photos.length) {
      const form = new FormData()
      photos.forEach((p) => form.append('file', p))
      await run(() => api(`/api/my-vehicle/issues/${r.id}/photos`, { form }))
    }
    qc.invalidateQueries()
    nav(`/my-vehicle/issues/${r.id}`)
  }
  const set = (k: string, v: any) => setF({ ...f, [k]: v })
  return (
    <>
      <PageHeader title="Report a vehicle issue" description="Tell the fleet team what's wrong. You'll be notified when they respond." />
      <Card className="max-w-3xl">
        {f.safety_risk && <div className="mb-4"><Notice tone="error">If the vehicle is unsafe, stop driving it and call your fleet contact now{data?.vehicle?.fleet_contact ? `: ${data.vehicle.fleet_contact}` : ''}.</Notice></div>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Vehicle" required>{(id) => <Select id={id} className="input" value={vid} onChange={(e) => setVid(e.target.value)}>{items.map((v) => <option key={v.id} value={v.id}>{v.registration} · {v.make} {v.model}</option>)}</Select>}</Field>
          <Field label="Category" required>{(id) => <Select id={id} className="input" value={f.category} onChange={(e) => set('category', e.target.value)}><option value="">Choose…</option>{opts.categories.map((c: string) => <option key={c}>{c}</option>)}</Select>}</Field>
          <Field label="Short summary" required className="sm:col-span-2">{(id) => <input id={id} maxLength={120} className="input" value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Grinding noise when braking" />}</Field>
          <Field label="What happened" required className="sm:col-span-2" hint="When it started, what you see, hear or feel.">{(id) => <textarea id={id} rows={4} className="input" value={f.description} onChange={(e) => set('description', e.target.value)} />}</Field>
          <fieldset className="sm:col-span-2">
            <legend className="mb-2 text-[13px] font-medium text-ink-strong">How serious is it?</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {opts.severities.map((s: string) => (
                <button key={s} type="button" aria-pressed={f.severity === s} onClick={() => set('severity', s)}
                  className={`cursor-pointer rounded-xl border px-3 py-2.5 text-[13px] transition ${f.severity === s ? 'border-primary bg-primary-tint font-medium text-ink-strong' : 'border-line bg-surface hover:border-primary/60'}`}>{s}</button>
              ))}
            </div>
          </fieldset>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3 text-[13px]"><input type="checkbox" className="mt-0.5" checked={f.safety_risk} onChange={(e) => set('safety_risk', e.target.checked)} /><span><b className="font-medium">Safety risk</b><span className="block text-ink-3">Brakes, steering, tyres, lights or anything that could cause an accident.</span></span></label>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3 text-[13px]"><input type="checkbox" className="mt-0.5" checked={!f.drivable} onChange={(e) => set('drivable', !e.target.checked)} /><span><b className="font-medium">Can't be driven</b><span className="block text-ink-3">The vehicle is off the road until fixed.</span></span></label>
          <Field label="Odometer now (km)">{(id) => <input id={id} inputMode="numeric" className="input tabular" value={f.mileage} onChange={(e) => set('mileage', e.target.value.replace(/\D/g, ''))} />}</Field>
          <Field label="Where is the vehicle?">{(id) => <input id={id} className="input" value={f.location} onChange={(e) => set('location', e.target.value)} />}</Field>
          <div className="sm:col-span-2">
            <p className="mb-2 text-[13px] font-medium text-ink-strong">Photos <span className="font-normal text-ink-3">(up to 6, JPEG or PNG)</span></p>
            <div className="flex flex-wrap gap-3">
              {previews.map((u, i) => (
                <div key={u} className="relative h-24 w-24 overflow-hidden rounded-xl border border-line">
                  <img src={u} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
                  <button type="button" aria-label="Remove photo" className="absolute right-1 top-1 cursor-pointer rounded-full bg-black/60 p-1 text-white" onClick={() => setPhotos(photos.filter((_, j) => j !== i))}><X aria-hidden className="h-3 w-3" /></button>
                </div>
              ))}
              {photos.length < 6 && (
                <label className="flex h-24 w-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line text-[12px] text-ink-3 hover:border-primary hover:text-primary">
                  <Camera aria-hidden className="h-5 w-5" />Add photo
                  <input type="file" accept="image/jpeg,image/png" multiple className="sr-only" onChange={(e) => { setPhotos([...photos, ...Array.from(e.target.files ?? [])].slice(0, 6)); e.target.value = '' }} />
                </label>
              )}
            </div>
          </div>
        </div>
        <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4">
          <button className="btn-ghost" onClick={() => nav(-1)}>Cancel</button>
          <button className="btn-primary" disabled={busy || !vid || !f.category || !f.title.trim() || !f.description.trim()} onClick={submit}><Send aria-hidden className="h-4 w-4" />Send report</button>
        </div>
      </Card>
    </>
  )
}

/** The conversation on a report: status changes and messages, oldest first. */
export function IssueThread({ updates }: { updates: any[] }) {
  return (
    <ol className="space-y-3">
      {updates.map((u) => (
        <li key={u.id} className={`rounded-xl border p-3 text-[13px] ${u.internal ? 'border-secondary/50 bg-secondary/10' : 'border-line bg-surface'}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-ink-strong">{u.author_name}{u.internal ? <> <Badge tone="warning">internal note</Badge></> : null}</span>
            <span className="text-[12px] text-ink-3" title={dateTime(u.created_at)}>{relative(u.created_at)}</span>
          </div>
          {u.status && <p className="mt-1 text-ink-2">Status → <StatusBadge status={u.status} /></p>}
          {u.message && <p className="mt-1 whitespace-pre-line text-ink-body">{u.message}</p>}
        </li>
      ))}
    </ol>
  )
}

export function MyIssue({ id }: { id: string }) {
  const { data, isLoading, error } = useApi<any>(`/api/my-vehicle/issues/${id}`)
  const qc = useQueryClient()
  const can = useCan()
  const { busy, run } = useMutate()
  const [msg, setMsg] = useState('')
  if (isLoading) return <Skeleton className="h-64" />
  if (error || !data) return <EmptyState title="Report not found" action={<Link className="btn-secondary" to="/my-vehicle/issues">Back to my reports</Link>} />
  const closed = ['Closed', 'Rejected'].includes(data.status)
  const send = async () => { const ok = await run(() => api(`/api/my-vehicle/issues/${id}/comments`, { body: { message: msg } }), 'Message sent.'); if (ok) { setMsg(''); qc.invalidateQueries() } }
  return (
    <>
      <PageHeader title={`${data.reference} · ${data.title}`} description={`${data.registration} · ${data.vehicle} · reported ${dateTime(data.created_at)}`} actions={<StatusBadge status={data.status} />} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="Details">
          <DetailList items={[
            ['Category', data.category], ['Severity', <StatusBadge key="s" status={data.severity} />], ['Safety risk', data.safety_risk ? 'Yes' : 'No'],
            ['Can be driven', data.drivable ? 'Yes' : 'No'], ['Odometer', km(data.mileage)], ['Location', data.location ?? '—'],
            ['Garage job', data.job_number ? `${data.job_number} · ${data.job_status}` : '—'],
          ]} />
          <p className="mt-4 whitespace-pre-line text-[13px] text-ink-body">{data.description}</p>
          {data.photos?.length > 0 && (
            <div className="mt-4 grid grid-cols-3 gap-2">
              {data.photos.map((p: any) => <a key={p.id} href={`/api/vehicle-files/${p.id}`} target="_blank" rel="noreferrer" className="block aspect-square overflow-hidden rounded-xl border border-line"><img src={`/api/vehicle-files/${p.id}`} alt={p.title} className="h-full w-full object-cover" /></a>)}
            </div>
          )}
        </Card>
        <Card title="Progress" className="lg:col-span-2">
          <IssueThread updates={data.updates ?? []} />
          {can('emp.vehicle', 'create') && !closed && (
            <div className="mt-4 flex gap-2">
              <label htmlFor="reply" className="sr-only">Message to the fleet team</label>
              <input id="reply" className="input flex-1" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Add a message for the fleet team…" onKeyDown={(e) => { if (e.key === 'Enter' && msg.trim()) send() }} />
              <button className="btn-primary" disabled={busy || !msg.trim()} onClick={send}><MessageSquare aria-hidden className="h-4 w-4" />Send</button>
            </div>
          )}
          {closed && <p className="mt-4 text-[13px] text-ink-3">This report is closed. If the problem comes back, report a new issue.</p>}
        </Card>
      </div>
    </>
  )
}
