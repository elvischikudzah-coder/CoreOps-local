// Booths & Branches sub-pages in the same panel + map design as the compliance map:
//   LocationDetail  — the location's details in the panel, the map with its card and in-app navigation
//   LocationCapture — the add / edit form in the panel, the map as the position picker
//   Checklists      — inspections in the panel, their locations on the map
// Navigation never leaves Vantora: the road route, ETA and turn-by-turn steps come from OSRM
// (OpenStreetMap road data) and are drawn on the Vantora map (MapLibre + OpenFreeMap).
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Gauge, Footprints, Car, Camera, Bike, Download as ArrowUpRight, Check, Crosshair, LocateFixed, MapPin, Minus, Navigation, Pencil, Plus, Search, Star, Trash2, Undo2, X } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { ChartCard } from '@/shared/components/charts'
import { Badge, Field, Modal, Notice, ScoreBadge, Skeleton, Tabs, complianceBand, useApi, useSnack } from '@/shared/components/ui'
import { Select } from '@/shared/components/pickers'
import { date, dateTime } from '@/shared/lib/format'
import { useMe } from '@/app/session'
import { LocationCardBody, LocationsMap, MODES, MapSplit, PanelHeader, PanelSection, TypeAvatar, band, fmtKm, fmtMin, km, useHere, type Mode, type Trip } from '@/features/operations/map-split'
import { TripCard } from '@/features/operations/trip-card'
import { VoiceControls, useVoiceGuidance, useVoiceSettings } from '@/features/operations/voice'
import type { Progress } from '@/features/operations/navigation'
import { loadProvinces, provinceAt } from '@/features/operations/provinces'
import { StreetView, useStreetViewToken, type SvAt } from '@/features/operations/streetview'

// ================================================================== detail

export function LocationDetail({ id }: { id: string }) {
  const nav = useNavigate()
  const { data, isLoading, error } = useApi<any>(`/api/compliance/locations/${id}`)
  const { data: tpl } = useApi<any>('/api/compliance/template')
  const [tab, setTab] = useState('overview')
  // Remove this location from the map (its assigned Provincial Managers, or full managers).
  const [removeOpen, setRemoveOpen] = useState(false)
  const [removeReason, setRemoveReason] = useState('')
  const [removing, setRemoving] = useState(false)
  const snackRm = useSnack()
  const qcRm = useQueryClient()
  const removeIt = async () => {
    setRemoving(true)
    try {
      await api('/api/compliance/locations/remove', { body: { ids: [id], reason: removeReason } })
      snackRm({ tone: 'success', message: 'Location removed from the map.' })
      qcRm.invalidateQueries(); nav('/compliance')
    } catch (e) { snackRm({ tone: 'error', message: (e as Error).message }) } finally { setRemoving(false) }
  }
  const [params, setParams] = useSearchParams()
  const [navigating, setNavigatingState] = useState(params.get('navigate') === '1')
  const setNavigating = (on: boolean) => { setNavigatingState(on); if (!on && params.has('navigate')) setParams({}, { replace: true }) }
  const [, setTrip] = useState<Trip | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const me = useMe()
  const [selected, setSelected] = useState<string | null>(id)
  const { here, locate, speed, detected } = useHere(navigating)
  // How you travel: detected from your speed, or chosen.
  const [modeChoice, setModeChoice] = useState<'auto' | Mode>('auto')
  const mode: Mode = modeChoice === 'auto' ? detected ?? 'driving' : modeChoice
  // Street view (Mapillary): open / where to look / where the viewer stands.
  const { token: svToken } = useStreetViewToken()
  const [svOpen, setSvOpen] = useState(false)
  const [svTarget, setSvTarget] = useState<{ lat: number; lng: number; key: number } | null>(null)
  const [svAt, setSvAt] = useState<SvAt | null>(null)
  // Spoken directions, driven by real progress along the route.
  const [voice, setVoice] = useVoiceSettings()
  const { repeat, supported: voiceOk } = useVoiceGuidance(progress, navigating, data?.location?.name ?? 'your destination', voice)
  if (error) return <Notice tone="error">{error.message}</Notice>
  if (isLoading || !data) return <Skeleton className="h-full min-h-[420px] rounded-[28px]" />
  const l = data.location
  const latest = data.inspections[0]
  const answers = latest ? JSON.parse(latest.answers) : {}
  const loc = { ...l, tellers: data.tellers.length, last_inspection: latest?.created_at, managers: data.managers.map((m: any) => m.name).join(', '), head_teller: data.tellers.find((t: any) => t.is_head === 1)?.name }
  const startNav = () => { if (!here) locate(); setSelected(id); setNavigating(true) }
  const lookAt = (lat: number, lng: number) => setSvTarget({ lat, lng, key: Date.now() })
  const openStreet = () => { if (!svOpen) lookAt(l.lat, l.lng); setSvOpen(!svOpen) }
  const modeLabel = MODES.find((m) => m.value === mode)!.label
  const streetButton = (
    <div className="mx-4 mt-3">
      <button className={`w-full ${svOpen ? 'btn-primary' : 'btn-secondary'}`} disabled={!svToken} aria-pressed={svOpen} onClick={openStreet}><Camera aria-hidden className="h-4 w-4" />{svOpen ? 'Hide street view' : 'Street view'}</button>
      {!svToken && <p className="mt-1.5 text-[11px] text-ink-3">Street view isn’t set up. A Company Admin can add a free Mapillary key in Company settings → Maps.</p>}
    </div>
  )

  const panel = navigating ? (
    <>
      <PanelHeader title="Navigation" back={() => setNavigating(false)} />
      <div className="pb-4">
      <div className="mx-4 mt-4">
        <p className="mb-1.5 text-[12px] text-ink-3">How you’re travelling</p>
        <div role="radiogroup" aria-label="Travel mode" className="seg grid w-full grid-cols-4 border border-line">
          {([['auto', 'Auto', Gauge], ['driving', 'Car', Car], ['cycling', 'Bike', Bike], ['walking', 'Walk', Footprints]] as const).map(([v, label, Icon]) => (
            <button key={v} role="radio" aria-checked={modeChoice === v} className="flex items-center justify-center gap-1 px-1" onClick={() => setModeChoice(v)} title={v === 'auto' ? 'Detect from your speed' : label}><Icon aria-hidden className="h-3.5 w-3.5" />{label}</button>
          ))}
        </div>
        <p className="mt-1.5 text-[11px] text-ink-3" aria-live="polite">
          {modeChoice === 'auto'
            ? detected ? <>Detected: <b className="text-ink-strong">{modeLabel}</b> · {Math.round(speed ?? 0)} km/h</> : 'Detecting from your speed. Using car until you start moving.'
            : <>Set to <b className="text-ink-strong">{modeLabel}</b>{speed != null ? ` · moving at ${Math.round(speed)} km/h` : ''}{detected && detected !== mode ? ` · looks like ${MODES.find((m) => m.value === detected)!.label.toLowerCase()}` : ''}</>}
        </p>
      </div>
      <VoiceControls settings={voice} onChange={setVoice} onRepeat={repeat} available={voiceOk} />
      {streetButton}
        <div className="mx-4 mt-4">
          <TripCard me={me.user} mode={mode} progress={progress} here={here} destination={{ name: l.name, lat: l.lat, lng: l.lng, place: `${l.loc_type} · ${l.province}` }} />
        </div>
        {/* The route's offline map is still saved in the background; the download card is hidden from users. */}
      </div>
      <div className="sticky bottom-0 z-10 border-t border-line bg-surface p-4"><button className="btn-secondary w-full" onClick={() => setNavigating(false)}><X aria-hidden className="h-4 w-4" />End navigation</button></div>
    </>
  ) : (
    <>
      <PanelHeader title={l.name} back="/compliance" action={data.can_edit && <Link to={`/compliance/${id}/edit`} className="co-icon-btn" aria-label="Edit / new inspection" title="Edit / new inspection"><Pencil aria-hidden className="h-4 w-4" /></Link>} />
      <div className="px-4 pt-3">
        <p className="text-center text-[12px] text-ink-3">{l.loc_type} · {l.province}</p>
        <div className="mt-3 flex flex-wrap justify-center gap-1.5">
          <ScoreBadge score={l.score} />
          <Badge tone={l.partner_status === 'Stand-alone' ? 'neutral' : 'blue'}>{l.partner_status === 'Stand-alone' ? 'Stand-alone' : `Partner · ${l.partner_name}`}</Badge>
          {l.gps_verified ? <Badge tone="success" icon={Check}>GPS-verified</Badge> : <Badge>{l.position_method}</Badge>}
        </div>
        <div className={`mt-4 grid gap-2 ${data.can_edit ? 'grid-cols-2' : 'grid-cols-1'}`}>
          <button className="btn-primary" onClick={startNav}><Navigation aria-hidden className="h-4 w-4" />Navigate</button>
          {data.can_edit && <Link to={`/compliance/${id}/edit`} className="btn-secondary"><Pencil aria-hidden className="h-4 w-4" />Inspect</Link>}
        </div>
        <div className="-mx-4">{streetButton}</div>
        <div className="mt-4"><Tabs label="Sections" value={tab} onChange={setTab} tabs={[{ value: 'overview', label: 'Overview' }, { value: 'checklist', label: 'Checklist' }, { value: 'history', label: 'History', count: data.inspections.length }, { value: 'managers', label: 'Managers', count: data.managers.length }]} /></div>
      </div>
      <div className="pb-4">
        {tab === 'overview' && (
          <>
            <PanelSection title="Details">
              <dl className="space-y-2 text-[13px]">
                {[['Type', l.loc_type], ...(l.address ? [['Address', l.address]] : []), ['Province', l.province], ['Coordinates', `${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}`], ['Position method', l.position_method], ['Added by', l.created_by_name], ['Last updated', dateTime(l.updated_at)]].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-3"><dt className="text-ink-3">{k}</dt><dd className="text-right text-ink-body">{v ?? '—'}</dd></div>
                ))}
              </dl>
            </PanelSection>
            <PanelSection title={`Tellers (${data.tellers.length})`}>
              {data.tellers.length === 0 ? <p className="text-[13px] text-ink-3">No tellers recorded.</p> : <ul className="divide-y divide-line text-[13px]">{data.tellers.map((t: any) => <li key={t.id} className="flex items-center justify-between py-2">{t.name}{t.is_head === 1 && <Badge tone="blue" icon={Star}>Head</Badge>}</li>)}</ul>}
            </PanelSection>
          </>
        )}
        {tab === 'checklist' && tpl && (latest ? tpl.categories.map((c: any) => {
          const no = c.items.filter((i: any) => answers[i.key]?.answer === 'No').length
          return (
            <PanelSection key={c.name} title={c.name} actions={<Badge tone={no ? 'warning' : 'success'}>{no ? `${no} not met` : 'All met'}</Badge>}>
              <ul className="space-y-2 text-[13px]">{c.items.map((i: any) => { const a = answers[i.key]?.answer; return (
                <li key={i.key} className="flex items-start justify-between gap-3"><span>{i.label}{answers[i.key]?.note && <span className="block text-xs text-ink-3">Note: {answers[i.key].note}</span>}</span>
                  <Badge tone={a === 'Yes' ? 'success' : a === 'No' ? 'error' : 'neutral'} icon={a === 'Yes' ? Check : a === 'No' ? X : Minus}>{a ?? '—'}</Badge></li>) })}</ul>
            </PanelSection>
          )
        }) : <p className="px-4 text-[13px] text-ink-3">No inspection yet.</p>)}
        {tab === 'history' && (
          <div className="space-y-3 px-4">
            {data.inspections.length > 1 && <ChartCard title="Score over time" data={[...data.inspections].reverse().map((i: any) => ({ name: date(i.created_at), value: i.score }))} kind="line" format={(v) => `${v}%`} />}
            <ul className="divide-y divide-line text-[13px]">
              {data.inspections.map((i: any) => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span><span className="block text-ink-body">{dateTime(i.created_at)}</span><span className="text-[12px] text-ink-3">{i.submitted_by} · {i.yes_count} met · {i.no_count} not met · {i.na_count} N/A</span></span>
                  <ScoreBadge score={i.score} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {tab === 'overview' && data.can_remove && (
          <PanelSection title="Remove from the map">
            <p className="mb-3 text-[12px] text-ink-3">Closed, a duplicate or in the wrong place? Removing hides it everywhere; its inspection history is kept.</p>
            <button className="btn-secondary w-full text-error" onClick={() => setRemoveOpen(true)}><Trash2 aria-hidden className="h-4 w-4" />Remove location</button>
          </PanelSection>
        )}
        {tab === 'managers' && (
          <PanelSection title="Provincial Managers" description="All assigned managers have full edit rights.">
            <ul className="space-y-2 text-[13px]">{data.managers.map((m: any) => <li key={m.id} className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-semibold text-ink-strong">{m.name.split(' ').map((s: string) => s[0]).join('').slice(0, 2)}</span>{m.name}{m.is_primary === 1 && <Badge tone="blue">Primary</Badge>}</li>)}</ul>
          </PanelSection>
        )}
      </div>
    </>
  )

  return (
    <>
    <Modal open={removeOpen} onClose={() => setRemoveOpen(false)} title={`Remove ${l.name}?`}
      footer={<><button className="btn-secondary" onClick={() => setRemoveOpen(false)}>Cancel</button><button className="btn-danger" disabled={removing} onClick={removeIt}><Trash2 aria-hidden className="h-4 w-4" />Remove</button></>}>
      <p className="mb-3 text-[14px]">It will no longer appear on the map, in lists or checklists. Its inspection history is kept for the audit.</p>
      <Field label="Reason">{(fid) => <input id={fid} className="input" value={removeReason} onChange={(e) => setRemoveReason(e.target.value)} placeholder="e.g. Closed, duplicate, wrong position" />}</Field>
    </Modal>
    <MapSplit panelWidth={380} panel={panel} map={
      <div className="absolute inset-0 flex flex-col">
        <div className={`relative ${svOpen ? 'basis-[52%]' : 'flex-1'}`}>
          <LocationsMap locations={[loc]} selected={selected} onSelect={setSelected} here={here} onLocate={locate} navigating={navigating} onTrip={setTrip} onProgress={setProgress} mode={mode}
            street={svOpen && svToken ? { token: svToken, at: svAt, onPick: lookAt } : null}
            card={(x, info) => <LocationCardBody l={x} {...info} navigate={startNav} />} />
        </div>
        {svOpen && svToken && (
          <div className="relative min-h-0 flex-1 border-t border-line">
            <StreetView token={svToken} target={svTarget} here={here} destination={{ lat: l.lat, lng: l.lng, name: l.name }} onTarget={lookAt} onAt={setSvAt} onClose={() => setSvOpen(false)} />
          </div>
        )}
      </div>
    } />
    </>
  )
}

// ================================================================== add / edit

type Answer = { answer?: 'Yes' | 'No' | 'N/A'; note?: string }

export function LocationCapture({ id }: { id?: string }) {
  const me = useMe()
  const nav = useNavigate()
  const qc = useQueryClient()
  const snack = useSnack()
  const { data: tpl } = useApi<any>('/api/compliance/template')
  const { data: mgrs } = useApi<any>('/api/compliance/managers')
  const { data: all } = useApi<any>('/api/compliance/locations')
  const { data: existing } = useApi<any>(id ? `/api/compliance/locations/${id}` : null)
  const [f, setF] = useState({ name: '', loc_type: 'Lite Branch', province: '', partner_status: 'Stand-alone', partner_name: '' })
  const [pos, setPos] = useState<{ lat: number | null; lng: number | null; method: string; accuracy?: number }>({ lat: null, lng: null, method: 'Map pin' })
  const [tellers, setTellers] = useState<{ name: string; is_head: boolean }[]>([{ name: '', is_head: true }])
  const [managers, setManagers] = useState<string[]>([me.user.id])
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [busy, setBusy] = useState(false)
  const [showErrors, setShowErrors] = useState(false)
  const [removed, setRemoved] = useState<{ t: { name: string; is_head: boolean }; i: number } | null>(null)

  useEffect(() => {
    if (!existing) return
    const l = existing.location
    setF({ name: l.name, loc_type: l.loc_type, province: l.province, partner_status: l.partner_status, partner_name: l.partner_name ?? '' })
    setPos({ lat: l.lat, lng: l.lng, method: l.position_method })
    setTellers(existing.tellers.length ? existing.tellers.map((t: any) => ({ name: t.name, is_head: t.is_head === 1 })) : [{ name: '', is_head: true }])
    setManagers(existing.managers.map((m: any) => m.id))
    if (existing.inspections[0]) setAnswers(JSON.parse(existing.inspections[0].answers))
  }, [existing])

  // The province comes from the position (GPS, map or typed); it can still be changed by hand.
  // Opening a saved location keeps the province it was saved with until the position changes.
  const [outside, setOutside] = useState(false)
  const placed = useRef('')
  useEffect(() => {
    const { lat, lng } = pos
    if (lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) { placed.current = ''; setOutside(false); return }
    const at = `${lat},${lng}`
    if (placed.current === at) return
    const saved = !placed.current && existing && existing.location.lat === lat && existing.location.lng === lng
    let on = true
    // A short wait, so half-typed coordinates don't set off the warning.
    const t = setTimeout(async () => {
      const fc = await loadProvinces().catch(() => null)
      if (!on || !fc) return // no borders to check against: the server checks when saving
      placed.current = at
      const p = provinceAt(fc, lat, lng)
      setOutside(!p)
      if (!p) snack({ tone: 'error', message: 'This position is outside Zimbabwe.' })
      if (!saved) setF((x) => ({ ...x, province: p ?? '' }))
    }, pos.method === 'Typed coordinates' ? 700 : 0)
    return () => { on = false; clearTimeout(t) }
  }, [pos, existing])

  const allItems = useMemo(() => (tpl?.categories ?? []).flatMap((c: any) => c.items), [tpl])
  const answered = allItems.filter((i: any) => answers[i.key]?.answer).length
  const yes = allItems.filter((i: any) => answers[i.key]?.answer === 'Yes').length
  const no = allItems.filter((i: any) => answers[i.key]?.answer === 'No').length
  const score = yes + no ? Math.round((yes / (yes + no)) * 100) : null
  const namedTellers = tellers.filter((t) => t.name.trim())
  const dupNames = new Set(namedTellers.map((t) => t.name.trim().toLowerCase()).filter((n, i, a) => a.indexOf(n) !== i))
  const setAns = (k: string, a: Partial<Answer>) => setAnswers((x) => ({ ...x, [k]: { ...x[k], ...a } }))

  const errors: Record<string, string> = {}
  if (!f.name.trim()) errors.name = 'Enter the location name.'
  if (!f.province) errors.province = 'Choose the province.'
  if (f.partner_status === 'Third-Party Partner' && !f.partner_name.trim()) errors.partner_name = 'Enter the partner name.'
  if (pos.lat === null || pos.lng === null || Number.isNaN(pos.lat) || Number.isNaN(pos.lng)) errors.position = 'Set the position: click the map, type coordinates or use your current location.'
  else if (pos.lat < -90 || pos.lat > 90 || pos.lng < -180 || pos.lng > 180) errors.position = 'Latitude must be −90 to 90 and longitude −180 to 180.'
  else if (outside) errors.position = 'This position is outside Zimbabwe. Check the coordinates.'
  if (namedTellers.length && !namedTellers.some((t) => t.is_head)) errors.tellers = 'Choose a head teller.'
  if (answered < allItems.length) errors.checklist = `Answer every item (use N/A where it doesn't apply). ${allItems.length - answered} left.`

  const useGps = () => {
    if (!navigator.geolocation) { snack({ tone: 'error', message: 'This browser cannot read your position.' }); return }
    navigator.geolocation.getCurrentPosition(
      (p) => setPos({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), method: 'Device GPS', accuracy: Math.round(p.coords.accuracy) }),
      () => snack({ tone: 'error', message: 'Position not available. Allow location access or click the map.' }),
      { enableHighAccuracy: true, timeout: 15000 },
    )
  }

  const submit = async () => {
    setShowErrors(true)
    if (Object.keys(errors).length) { snack({ tone: 'error', message: 'Fix the highlighted fields before submitting.' }); return }
    setBusy(true)
    try {
      const body = { ...f, lat: pos.lat, lng: pos.lng, position_method: pos.method, manager_ids: managers, tellers: namedTellers.map((t) => ({ name: t.name.trim(), is_head: t.is_head })), answers }
      const r = id ? await api<any>(`/api/compliance/locations/${id}`, { method: 'PUT', body }) : await api<any>('/api/compliance/locations', { body })
      const target = id ?? r.id
      snack({ tone: 'success', message: `${f.name} saved. Compliance score ${r.score ?? '—'}%`, action: { label: 'View', onClick: () => nav(`/compliance/${target}`) } })
      qc.invalidateQueries()
      nav(`/compliance/${target}`)
    } catch (e) {
      snack({ tone: 'error', message: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  if (!tpl || (id && !existing)) return <Skeleton className="h-full min-h-[420px] rounded-[28px]" />
  const err = (k: string) => (showErrors ? errors[k] : undefined)
  const bandNow = complianceBand(score)
  const needs = (tpl.categories as any[]).flatMap((c) => c.items.filter((i: any) => answers[i.key]?.answer === 'No').map((i: any) => ({ cat: c.name, ...i })))
  const others = (all?.items ?? []).filter((x: any) => x.id !== id)

  const panel = (
    <>
      <PanelHeader title={id ? `Edit ${f.name}` : 'Add location'} back={id ? `/compliance/${id}` : '/compliance'} />
      <div className="px-4 pt-3">
        <div className="flex items-center gap-3 text-[12px]">
          <span className="tabular text-ink-3"><b className="text-ink-strong">{answered}</b> of {allItems.length} answered</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={answered} aria-valuemax={allItems.length} aria-label="Checklist progress"><div className="h-full bg-primary" style={{ width: `${(answered / Math.max(1, allItems.length)) * 100}%` }} /></div>
          <ScoreBadge score={score} />
        </div>
      </div>
      <div className="mt-2">
        <PanelSection title="Location details">
          <div className="space-y-3">
            <Field label="Name" required error={err('name')}>{(fid) => <input id={fid} className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. HUKUNCHIPS 1ST" aria-invalid={!!err('name')} />}</Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Type" required hint="Decides the checklist.">{(fid) => <Select id={fid} value={f.loc_type} onValue={(v) => setF({ ...f, loc_type: v })} options={tpl.types} />}</Field>
              <Field label="Province" required hint="Filled in from the position." error={err('province')}>{(fid) => <Select id={fid} value={f.province} onValue={(v) => setF({ ...f, province: v })} options={tpl.provinces} placeholder="Choose…" invalid={!!err('province')} />}</Field>
            </div>
            <Field label="Partner status" required>{(fid) => <Select id={fid} value={f.partner_status} onValue={(v) => setF({ ...f, partner_status: v })} options={['Stand-alone', 'Third-Party Partner']} />}</Field>
            {f.partner_status === 'Third-Party Partner' && <Field label="Partner name" required error={err('partner_name')}>{(fid) => <input id={fid} className="input" value={f.partner_name} onChange={(e) => setF({ ...f, partner_name: e.target.value })} />}</Field>}
          </div>
        </PanelSection>

        <PanelSection title="Position" description="Click the map or drag the pin. Only device GPS is marked GPS-verified.">
          <div role="radiogroup" aria-label="Position method" className="seg mb-3 grid w-full grid-cols-3 border border-line">
            {[['Map pin', MapPin, 'Map'], ['Typed coordinates', Crosshair, 'Typed'], ['Device GPS', LocateFixed, 'GPS']].map(([m, Icon, label]: any) => (
              <button key={m} role="radio" aria-checked={pos.method === m} className="flex items-center justify-center gap-1" onClick={() => { setPos({ ...pos, method: m }); if (m === 'Device GPS') useGps() }}><Icon aria-hidden className="h-3.5 w-3.5" />{label}</button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Latitude" required>{(fid) => <input id={fid} inputMode="decimal" className="input tabular" value={pos.lat ?? ''} onChange={(e) => setPos({ ...pos, lat: e.target.value === '' ? null : parseFloat(e.target.value), method: 'Typed coordinates' })}
              onPaste={(e) => { const t = e.clipboardData.getData('text'); const m = t.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/); if (m) { e.preventDefault(); setPos({ lat: parseFloat(m[1]), lng: parseFloat(m[2]), method: 'Typed coordinates' }) } }} />}</Field>
            <Field label="Longitude" required>{(fid) => <input id={fid} inputMode="decimal" className="input tabular" value={pos.lng ?? ''} onChange={(e) => setPos({ ...pos, lng: e.target.value === '' ? null : parseFloat(e.target.value), method: 'Typed coordinates' })} />}</Field>
          </div>
          <p className="mt-2 text-[11px] text-ink-3">Tip: paste “lat, long” into Latitude to fill both.</p>
          {outside ? <div className="mt-3"><Notice tone="error"><b>Outside Zimbabwe.</b> This position isn't in any of the 10 provinces, so the location can't be saved. Check that latitude comes first and has a minus sign, for example −17.8292, 31.0522.</Notice></div>
            : err('position') && <p className="mt-2 text-xs font-medium text-error">{err('position')}</p>}
          <div className="mt-2">{pos.method === 'Device GPS' && pos.lat !== null ? <Badge tone="success" icon={Check}>GPS-verified{pos.accuracy ? ` · ±${pos.accuracy} m` : ''}</Badge> : <Badge>Not verified · {pos.method}</Badge>}</div>
        </PanelSection>

        <PanelSection title="Provincial Manager(s)" description="All assigned managers have full edit rights.">
          <div className="flex flex-wrap gap-1.5">
            {(mgrs?.items ?? []).map((m: any) => (
              <label key={m.id} className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[12px] ${managers.includes(m.id) ? 'border-ink-strong bg-muted' : 'border-line'}`}>
                <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={managers.includes(m.id)} onChange={(e) => setManagers(e.target.checked ? [...managers, m.id] : managers.filter((x) => x !== m.id))} />{m.name}{managers[0] === m.id && <Badge tone="blue">Primary</Badge>}
              </label>
            ))}
          </div>
        </PanelSection>

        <PanelSection title={<span>Tellers <span className="tabular font-normal text-ink-3">· {namedTellers.length}</span></span>} description="Press Enter to add the next row."
          actions={<button className="btn-secondary btn-sm" onClick={() => setTellers([...tellers, { name: '', is_head: false }])}><Plus aria-hidden className="h-3.5 w-3.5" />Add</button>}>
          {err('tellers') && <p className="mb-3 text-xs font-medium text-error">{err('tellers')}</p>}
          <ul className="space-y-2">
            {tellers.map((t, i) => (
              <li key={i} className="flex items-center gap-1.5">
                <input aria-label={`Teller ${i + 1} name`} className="input" value={t.name} placeholder={`Teller ${i + 1}`} onChange={(e) => setTellers(tellers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setTellers([...tellers, { name: '', is_head: false }]); setTimeout(() => (document.querySelector(`[aria-label="Teller ${tellers.length + 1} name"]`) as HTMLInputElement)?.focus()) } }} />
                <button className={`btn-sm shrink-0 px-2 ${t.is_head ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={t.is_head} title={t.is_head ? 'Head teller' : 'Make head teller'} aria-label={t.is_head ? 'Head teller' : `Make teller ${i + 1} head teller`} onClick={() => setTellers(tellers.map((x, j) => ({ ...x, is_head: j === i })))}><Star aria-hidden className="h-3.5 w-3.5" /></button>
                <button className="btn-ghost btn-sm shrink-0 px-2" aria-label={`Remove teller ${i + 1}`} title="Remove" onClick={() => { setRemoved({ t, i }); setTellers(tellers.filter((_, j) => j !== i)) }}><Trash2 aria-hidden className="h-4 w-4" /></button>
                {dupNames.has(t.name.trim().toLowerCase()) && <span className="text-xs text-warning-ink">Duplicate</span>}
              </li>
            ))}
          </ul>
          {removed && <button className="link mt-3 inline-flex items-center gap-1 text-[13px]" onClick={() => { const x = [...tellers]; x.splice(removed.i, 0, removed.t); setTellers(x); setRemoved(null) }}><Undo2 aria-hidden className="h-3.5 w-3.5" />Undo remove “{removed.t.name || 'teller'}”</button>}
        </PanelSection>

        <PanelSection title="Compliance checklist" description="Answer every item. Use N/A where it doesn't apply.">
          {err('checklist') && <div className="mb-3"><Notice tone="error">{err('checklist')}</Notice></div>}
          <div className="space-y-5">
            {tpl.categories.map((c: any) => {
              const done = c.items.filter((i: any) => answers[i.key]?.answer).length
              const nos = c.items.filter((i: any) => answers[i.key]?.answer === 'No').length
              return (
                <section key={c.name} aria-labelledby={`cat-${c.name}`}>
                  <div className="mb-2 flex items-center justify-between border-b border-line pb-2">
                    <h3 id={`cat-${c.name}`} className="text-[13px] font-semibold text-ink-strong">{c.name}</h3>
                    <span className="text-[11px] text-ink-3">{done}/{c.items.length}{done === c.items.length && <> · <span className={nos ? 'text-warning-ink' : 'text-success-ink'}>{nos ? `${nos} not met` : 'all met'}</span></>}</span>
                  </div>
                  <ul className="space-y-2">
                    {c.items.map((i: any) => {
                      const a = answers[i.key]
                      const missing = showErrors && !a?.answer
                      return (
                        <li key={i.key} className={`rounded-xl p-2 ${missing ? 'bg-error-bg' : ''}`}>
                          <span id={`q-${i.key}`} className="block text-[13px] text-ink-body">{i.label}{missing && <span className="ml-2 text-xs font-medium text-error">Required</span>}</span>
                          <div role="radiogroup" aria-labelledby={`q-${i.key}`} className="mt-1.5 grid grid-cols-3 overflow-hidden rounded-lg border border-line">
                            {(['Yes', 'No', 'N/A'] as const).map((opt) => {
                              const on = a?.answer === opt
                              const cls = on ? (opt === 'Yes' ? 'bg-success text-white' : opt === 'No' ? 'bg-error text-white' : 'bg-ink-2 text-white') : 'bg-surface text-ink hover:bg-muted'
                              const Icon = opt === 'Yes' ? Check : opt === 'No' ? X : Minus
                              return <button key={opt} role="radio" aria-checked={on} className={`flex h-9 cursor-pointer items-center justify-center gap-1 border-l border-line text-[12px] font-medium first:border-l-0 ${cls}`} onClick={() => setAns(i.key, { answer: opt })}><Icon aria-hidden className="h-3.5 w-3.5" />{opt}</button>
                            })}
                          </div>
                          {(a?.answer === 'No' || a?.note !== undefined || c.name === 'Training') && (
                            <input aria-label={`Note for ${i.label}`} className="input mt-2 h-9" placeholder="Note (optional)" value={a?.note ?? ''} onChange={(e) => setAns(i.key, { note: e.target.value })} />
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )
            })}
          </div>
        </PanelSection>

        <PanelSection title="Needs attention" description="Items answered No.">
          {needs.length === 0 ? <p className="text-[13px] text-ink-3">Nothing marked No.</p> : <ul className="space-y-1.5">{needs.map((n: any) => <li key={n.key} className="flex items-start gap-2 text-[13px]"><X aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-error" /><span><span className="text-ink-3">{n.cat}:</span> {n.label}</span></li>)}</ul>}
          <p className="mt-3 text-[12px] text-ink-3">Score {score ?? '—'}% · <b className="text-ink-strong">{bandNow.label}</b> (Yes ÷ (Yes + No), N/A excluded)</p>
        </PanelSection>
      </div>
      <div className="sticky bottom-0 z-10 flex gap-2 border-t border-line bg-surface p-4">
        <button className="btn-ghost flex-1" onClick={() => nav(-1)}>Cancel</button>
        <button className="btn-primary flex-[2]" disabled={busy} onClick={submit}>{id ? 'Save inspection' : 'Submit'}</button>
      </div>
    </>
  )

  return (
    <MapSplit panelWidth={420} panel={panel} map={
      <LocationsMap locations={others} pick={{ lat: pos.lat, lng: pos.lng, onPick: (lat, lng) => setPos({ lat, lng, method: 'Map pin' }) }} onLocate={useGps} follow={false} />
    } />
  )
}

// ================================================================== checklists

export function Checklists() {
  const nav = useNavigate()
  const { data, isLoading, error } = useApi<any>('/api/compliance/inspections')
  const { data: locs } = useApi<any>('/api/compliance/locations')
  const { here, locate } = useHere()
  const [q, setQ] = useState('')
  const [sort, setSort] = useState('Newest')
  const [selected, setSelected] = useState<string | null>(null)
  const items: any[] = data?.items ?? []
  const locations: any[] = locs?.items ?? []
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    const r = items.filter((i) => !t || `${i.location} ${i.submitted_by} ${i.loc_type}`.toLowerCase().includes(t))
    if (sort === 'Lowest score') r.sort((a, b) => (a.score ?? 101) - (b.score ?? 101))
    if (sort === 'Location') r.sort((a, b) => a.location.localeCompare(b.location))
    return r
  }, [items, q, sort])
  useEffect(() => { if (selected) document.querySelector(`[data-loc="${selected}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [selected])

  const panel = (
    <>
      <PanelHeader title="Checklists" back="/compliance" />
      <div className="space-y-3 px-4 pt-4">
        <label className="relative block">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input className="input h-10 rounded-xl pl-9" placeholder="Search location or person" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search inspections" />
        </label>
        <div className="flex items-center justify-between text-[12px]">
          <span className="text-ink-3">{shown.length} inspection{shown.length === 1 ? '' : 's'}</span>
          <div className="w-40"><Select value={sort} onValue={setSort} options={['Newest', 'Lowest score', 'Location']} aria-label="Sort by" className="input h-8 rounded-lg px-3 text-[12px]" /></div>
        </div>
      </div>
      <div className="mt-3 px-2 pb-3">
        {error ? <div className="px-2"><Notice tone="error">{error.message}</Notice></div>
          : isLoading ? <div className="space-y-2 px-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-16" />)}</div>
          : shown.length === 0 ? <p className="px-2 text-[13px] text-ink-3">No inspections match.</p>
          : <ul>{shown.map((i) => {
              const b = band(i.score)
              const on = selected === i.location_id
              const l = locations.find((x) => x.id === i.location_id)
              return (
                <li key={i.id} data-loc={i.location_id}>
                  <button className={`flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left transition ${on ? 'bg-muted' : 'hover:bg-muted/60'}`} onClick={() => setSelected(i.location_id)} onDoubleClick={() => nav(`/compliance/${i.location_id}`)}>
                    <TypeAvatar type={i.loc_type} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-ink-strong">{i.location}</span>
                      <span className="block truncate text-[11.5px] text-ink-3">{date(i.created_at)} · {i.submitted_by}{l && here ? ` · ${fmtKm(km(here, l))}` : ''}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="tabular block text-[13px] font-semibold" style={{ color: b.color }}>{i.score ?? '—'}{i.score != null ? '%' : ''}</span>
                      <span className="block text-[11px] text-ink-3">{i.no_count} not met</span>
                    </span>
                  </button>
                </li>
              )
            })}</ul>}
      </div>
      <div className="border-t border-line p-3">{q && <button className="btn-secondary w-full" onClick={() => setQ('')}>Clear search</button>}
        <DataTableExport rows={items} /></div>
    </>
  )

  return (
    <MapSplit panelWidth={360} panel={panel} map={
      <LocationsMap locations={locations} selected={selected} onSelect={setSelected} here={here} onLocate={locate}
        card={(l, info) => {
          const last = items.find((i) => i.location_id === l.id)
          return <LocationCardBody l={l} {...info} more={() => nav(`/compliance/${l.id}`)} navigate={() => nav(`/compliance/${l.id}?navigate=1`)} headline={last ? `Inspected ${date(last.created_at)}` : 'No inspection yet'}
            bullets={last ? [`Submitted by ${last.submitted_by}.`, `${last.yes_count ?? '—'} met, ${last.no_count} not met, ${last.na_count ?? '—'} N/A.`] : undefined} />
        }} />
    } />
  )
}

/** CSV download of every inspection (kept from the old table view). */
function DataTableExport({ rows }: { rows: any[] }) {
  const download = () => {
    const cols = ['location', 'loc_type', 'created_at', 'submitted_by', 'score', 'no_count']
    const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.download = 'checklists.csv'
    a.click()
  }
  return <button className="btn-ghost btn-sm mt-1 w-full" onClick={download} disabled={!rows.length}><ArrowUpRight aria-hidden className="h-3.5 w-3.5" />Export CSV</button>
}

