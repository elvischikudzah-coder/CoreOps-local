// Garage portal → Record a service. The garage types the number plate: a vehicle on record shows
// its details and recent work, so only the new service is added; a new plate asks for the make
// and model first. Parts added or replaced are listed one per line. "Ready for collection"
// notifies the driver on their phone.
import { FormEvent, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { BellRing, Car, CheckCircle2, Plus, Search, Trash2 } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Badge, Card, Field, Notice, PageHeader, useApi, useMutate } from '@/shared/components/ui'
import { DateInput, Select } from '@/shared/components/pickers'
import { date, money, num, todayISO } from '@/shared/lib/format'

type Part = { part: string; category: string; action: string; part_number: string; quantity: string; unit_cost: string }
const blankPart = (): Part => ({ part: '', category: '', action: 'Replaced', part_number: '', quantity: '1', unit_cost: '' })
const blank = () => ({
  make: '', model: '', year: '', vtype: 'Car', colour: '', fuel_type: '',
  job_type: 'Service', serviced_on: todayISO(), mileage_at_service: '', work_summary: '', labour: '', recommendations: '', technician: '', next_service_km: '',
  ready_for_collection: false,
})
const digits = (s: string) => s.replace(/\D/g, '')
const decimal = (s: string) => s.replace(/[^\d.]/g, '')

export function RecordService() {
  const { data: cat } = useApi<any>('/api/garage/catalog')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [plate, setPlate] = useState('')
  const [look, setLook] = useState<any>(null)
  const [finding, setFinding] = useState(false)
  const [lookErr, setLookErr] = useState('')
  const [f, setF] = useState(blank)
  const [parts, setParts] = useState<Part[]>([])
  const [done, setDone] = useState<any>(null)
  const [params] = useSearchParams()

  const find = async (e?: FormEvent) => { e?.preventDefault(); await findPlate(plate) }
  const findPlate = async (p: string) => {
    if (!p.trim()) return
    setFinding(true); setLookErr('')
    try {
      const r = await api<any>(`/api/garage/lookup?plate=${encodeURIComponent(p)}`)
      setLook(r); setF(blank()); setParts([])
    } catch (err: any) { setLookErr(err.message ?? 'Could not look up the plate.') } finally { setFinding(false) }
  }
  // Opened from Vehicles: look the plate up straight away.
  useEffect(() => { const p = params.get('plate'); if (p) { setPlate(p); void findPlate(p) } }, [])
  const v = look?.vehicle
  const interval = v?.service_interval_km ?? 10000
  const odo = Number(f.mileage_at_service) || 0
  const partsTotal = parts.reduce((a, p) => a + (Number(p.quantity) || 0) * (Number(p.unit_cost) || 0), 0)
  const total = partsTotal + (Number(f.labour) || 0)
  const setPart = (i: number, k: keyof Part, val: string) => setParts(parts.map((p, j) => (j === i ? { ...p, [k]: val } : p)))
  const lowOdo = v?.last_recorded_km && odo > 0 && odo < v.last_recorded_km
  const canSave = look && f.mileage_at_service && f.work_summary.trim() && (look.found || (f.make.trim() && f.model.trim())) && !busy

  const save = async () => {
    const body = {
      registration: look.found ? v.registration : look.registration,
      ...(look.found ? {} : { make: f.make, model: f.model, year: f.year ? Number(f.year) : null, vtype: f.vtype, colour: f.colour, fuel_type: f.fuel_type }),
      job_type: f.job_type, serviced_on: f.serviced_on, mileage_at_service: Number(f.mileage_at_service), work_summary: f.work_summary,
      labour: Number(f.labour) || 0, recommendations: f.recommendations, technician: f.technician,
      next_service_km: f.job_type === 'Service' ? (Number(f.next_service_km) || (odo ? odo + interval : null)) : null,
      ready_for_collection: f.ready_for_collection,
      parts: parts.filter((p) => p.part.trim()).map((p) => ({ ...p, category: p.category || null, quantity: Number(p.quantity) || 1, unit_cost: Number(p.unit_cost) || 0 })),
    }
    const r = await run(() => api<any>('/api/garage/services', { body }), 'Service recorded.')
    if (r) { setDone({ ...r, registration: body.registration, ready: f.ready_for_collection }); qc.invalidateQueries() }
  }
  const again = () => { setDone(null); setLook(null); setPlate(''); setF(blank()); setParts([]) }

  if (done) return (
    <>
      <PageHeader title="Service recorded" />
      <Card>
        <div className="flex flex-col items-center gap-3 py-8 text-center">
          <CheckCircle2 aria-hidden className="h-12 w-12 text-success" />
          <p className="text-lg font-semibold text-ink-strong">{done.job_number} · {done.registration}</p>
          {done.created_vehicle && <p className="text-[13px] text-ink-body">The vehicle was added to the company's records.</p>}
          {done.ready ? <p className="flex items-center gap-2 text-[13px] text-ink-body"><BellRing aria-hidden className="h-4 w-4 text-primary" />{done.notified ? 'The driver was told on their phone to come and collect the vehicle.' : 'The fleet manager was told the vehicle is ready (it has no driver).'}</p>
            : <p className="text-[13px] text-ink-3">When the vehicle is ready, tick "Ready for collection" on the job in Jobs to tell the driver.</p>}
          <div className="mt-2 flex gap-2"><button className="btn-primary" onClick={again}>Record another service</button><Link className="btn-secondary" to="/garage/jobs/completed">Completed jobs</Link></div>
        </div>
      </Card>
    </>
  )

  return (
    <>
      <PageHeader title="Record a service" description="Enter the number plate. If the car is already on record you only add the work done; a new car is registered with its make and model." />
      <form onSubmit={find} className="mb-6 flex flex-wrap items-end gap-3">
        <Field label="Number plate" required className="w-full max-w-xs">{(id) => (
          <input id={id} className="input h-12 text-lg font-semibold uppercase tracking-wider" autoFocus placeholder="AEZ 4512" value={plate}
            onChange={(e) => { setPlate(e.target.value.toUpperCase()); if (look) setLook(null) }} />
        )}</Field>
        <button className="btn-primary h-12" disabled={finding || !plate.trim()}><Search aria-hidden className="h-4 w-4" />{finding ? 'Looking…' : 'Find vehicle'}</button>
        {lookErr && <p className="w-full text-[13px] text-error">{lookErr}</p>}
      </form>

      {look && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_360px]">
          <div className="space-y-6">
            {look.found ? (
              <Notice tone="success" title={`${v.registration} is on record`}>{v.make} {v.model}{v.year ? ` (${v.year})` : ''}. Add the service below.</Notice>
            ) : (
              <Card title={`New vehicle: ${look.registration}`} description="This plate isn't on record yet. Enter the vehicle's details; it is added to the company's fleet with this service.">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <Field label="Make" required>{(id) => <input id={id} className="input" placeholder="Toyota" value={f.make} onChange={(e) => setF({ ...f, make: e.target.value })} />}</Field>
                  <Field label="Model" required>{(id) => <input id={id} className="input" placeholder="Hilux" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} />}</Field>
                  <Field label="Year">{(id) => <input id={id} inputMode="numeric" className="input" value={f.year} onChange={(e) => setF({ ...f, year: digits(e.target.value).slice(0, 4) })} />}</Field>
                  <Field label="Type">{(id) => <Select id={id} className="input" value={f.vtype} onChange={(e) => setF({ ...f, vtype: e.target.value })}>{(cat?.vehicle_types ?? ['Car']).map((t: string) => <option key={t}>{t}</option>)}</Select>}</Field>
                  <Field label="Colour">{(id) => <input id={id} className="input" value={f.colour} onChange={(e) => setF({ ...f, colour: e.target.value })} />}</Field>
                  <Field label="Fuel">{(id) => <Select id={id} className="input" value={f.fuel_type} onChange={(e) => setF({ ...f, fuel_type: e.target.value })}><option value="">—</option>{['Petrol', 'Diesel', 'Hybrid', 'Electric'].map((t) => <option key={t}>{t}</option>)}</Select>}</Field>
                </div>
              </Card>
            )}

            <Card title="The work">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label="Kind of work" required>{(id) => <Select id={id} className="input" value={f.job_type} onChange={(e) => setF({ ...f, job_type: e.target.value })}>{(cat?.job_types ?? ['Service']).map((t: string) => <option key={t}>{t}</option>)}</Select>}</Field>
                <Field label="Date">{(id) => <DateInput id={id} className="input" value={f.serviced_on} onChange={(e) => setF({ ...f, serviced_on: e.target.value })} />}</Field>
                <Field label="Odometer (km)" required error={lowOdo ? `Lower than the last recorded ${num(v.last_recorded_km)} km` : undefined}>{(id) => (
                  <input id={id} inputMode="numeric" className="input tabular" value={f.mileage_at_service} onChange={(e) => setF({ ...f, mileage_at_service: digits(e.target.value) })} />
                )}</Field>
                <Field label="Work done" required className="sm:col-span-3">{(id) => <textarea id={id} rows={3} className="input" placeholder="e.g. Engine oil and filter changed, brakes checked, front pads replaced" value={f.work_summary} onChange={(e) => setF({ ...f, work_summary: e.target.value })} />}</Field>
              </div>
            </Card>

            <Card title="Parts added or replaced" actions={<button type="button" className="btn-secondary btn-sm" onClick={() => setParts([...parts, blankPart()])}><Plus aria-hidden className="h-4 w-4" />Add part</button>}>
              {!parts.length ? <p className="text-[13px] text-ink-3">No parts. Add each part you fitted, so the company can see when it will need replacing again.</p> : (
                <div className="space-y-3">
                  <datalist id="part-names">{(cat?.parts ?? []).filter((p: string) => p !== 'Other').map((p: string) => <option key={p} value={p} />)}</datalist>
                  {parts.map((p, i) => (
                    <div key={i} className="grid grid-cols-2 items-end gap-2 rounded-2xl border border-line p-3 sm:grid-cols-[2fr_1fr_1fr_70px_100px_36px]">
                      <Field label="Part" className="col-span-2 sm:col-span-1">{(id) => <input id={id} list="part-names" className="input" placeholder="Brake pads" value={p.part} onChange={(e) => setPart(i, 'part', e.target.value)} />}</Field>
                      <Field label="Replaced / added">{(id) => <Select id={id} className="input" value={p.action} onChange={(e) => setPart(i, 'action', e.target.value)}>{(cat?.actions ?? ['Replaced', 'Added', 'Repaired']).map((a: string) => <option key={a}>{a}</option>)}</Select>}</Field>
                      <Field label="Part number">{(id) => <input id={id} className="input" value={p.part_number} onChange={(e) => setPart(i, 'part_number', e.target.value)} />}</Field>
                      <Field label="Qty">{(id) => <input id={id} inputMode="decimal" className="input tabular" value={p.quantity} onChange={(e) => setPart(i, 'quantity', decimal(e.target.value))} />}</Field>
                      <Field label="Price each">{(id) => <input id={id} inputMode="decimal" className="input tabular" placeholder="0.00" value={p.unit_cost} onChange={(e) => setPart(i, 'unit_cost', decimal(e.target.value))} />}</Field>
                      <button type="button" className="btn-ghost h-10 w-9 px-0" aria-label={`Remove ${p.part || 'part'}`} onClick={() => setParts(parts.filter((_, j) => j !== i))}><Trash2 aria-hidden className="h-4 w-4" /></button>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card title="Costs, next service and collection">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label="Labour (USD)">{(id) => <input id={id} inputMode="decimal" className="input tabular" value={f.labour} onChange={(e) => setF({ ...f, labour: decimal(e.target.value) })} />}</Field>
                <Field label="Technician">{(id) => <input id={id} className="input" value={f.technician} onChange={(e) => setF({ ...f, technician: e.target.value })} />}</Field>
                {f.job_type === 'Service' && (
                  <Field label="Next service at (km)" hint={odo ? `Suggested: ${num(odo + interval)} km (every ${num(interval)} km)` : undefined}>{(id) => (
                    <input id={id} inputMode="numeric" className="input tabular" placeholder={odo ? String(odo + interval) : ''} value={f.next_service_km} onChange={(e) => setF({ ...f, next_service_km: digits(e.target.value) })} />
                  )}</Field>
                )}
                <Field label="Recommendations for the driver and fleet manager" className="sm:col-span-3">{(id) => <textarea id={id} rows={2} className="input" placeholder="e.g. Rear tyres at 3 mm — replace within 2,000 km" value={f.recommendations} onChange={(e) => setF({ ...f, recommendations: e.target.value })} />}</Field>
              </div>
              <label className={`mt-4 flex cursor-pointer items-start gap-3 rounded-2xl border p-4 ${f.ready_for_collection ? 'border-primary bg-primary-tint' : 'border-line'}`}>
                <input type="checkbox" className="mt-0.5 h-5 w-5" checked={f.ready_for_collection} onChange={(e) => setF({ ...f, ready_for_collection: e.target.checked })} />
                <span>
                  <span className="flex items-center gap-2 font-medium text-ink-strong"><BellRing aria-hidden className="h-4 w-4" />Ready for collection</span>
                  <span className="block text-[13px] text-ink-3">The driver gets a notification on their phone (and an email) to come and collect the vehicle.</span>
                </span>
              </label>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <span className="text-[13px] text-ink-body">Parts {money(partsTotal)} · Labour {money(Number(f.labour) || 0)} · <b className="text-ink-strong">Total {money(total)}</b>
                  <span className="block text-ink-3">{total > 0 ? 'The total goes to the company’s Finance team for payment.' : 'Enter the parts’ prices or the labour: the total is what Finance pays you.'}</span></span>
                <button className="btn-primary" disabled={!canSave || !!lowOdo} onClick={save}><CheckCircle2 aria-hidden className="h-4 w-4" />Save service</button>
              </div>
            </Card>
          </div>

          <aside className="space-y-4">
            {look.found && (
              <Card title="Vehicle">
                <ul className="space-y-2 text-[13px]">
                  <li className="flex items-center gap-2 font-medium text-ink-strong"><Car aria-hidden className="h-4 w-4" />{v.registration} · {v.make} {v.model}</li>
                  {[['Year', v.year], ['Type', v.vtype], ['Colour', v.colour], ['Fuel', v.fuel_type], ['Last recorded odometer', v.last_recorded_km ? `${num(v.last_recorded_km)} km` : null],
                    ['Last service', v.last_service_date ? `${date(v.last_service_date)}${v.last_service_km ? ` at ${num(v.last_service_km)} km` : ''}` : null],
                    ['Next service due at', v.next_service_km ? `${num(v.next_service_km)} km` : null]].filter(([, x]) => x).map(([k, x]) => (
                    <li key={k as string} className="flex justify-between gap-3"><span className="text-ink-3">{k}</span><span className="text-right">{x}</span></li>
                  ))}
                </ul>
              </Card>
            )}
            {look.found && (
              <Card title="Recent work">
                {!look.history?.length ? <p className="text-[13px] text-ink-3">No work recorded yet.</p> : (
                  <ul className="space-y-3">
                    {look.history.map((h: any) => (
                      <li key={h.job_number} className="text-[13px]">
                        <div className="flex items-center justify-between gap-2"><span className="font-medium text-ink-strong">{date(h.at)} · {h.job_type}</span>{h.mileage_at_service && <Badge>{num(h.mileage_at_service)} km</Badge>}</div>
                        <p className="line-clamp-2 text-ink-body">{h.work}</p>
                        {h.parts && <p className="text-[12px] text-ink-3">Parts: {h.parts}</p>}
                        {h.garage && <p className="text-[12px] text-ink-3">{h.garage}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            )}
          </aside>
        </div>
      )}
    </>
  )
}
