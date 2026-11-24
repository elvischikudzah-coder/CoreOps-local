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
import { LocationMap, PickerMap, distanceKm } from '@/features/operations/map'
import { fleetVehicleCols } from '@/features/common/shared'

const usd = (v: number) => money(v)

// ================================================================== Booths and Branches

export function ComplianceMap() {
  const can = useCan()
  const nav = useNavigate()
  const [f, setF] = useState({ province: '', type: '', partner: '', manager: '', q: '' })
  const { data, isLoading, error } = useApi<any>(`/api/compliance/locations${qs({ province: f.province, type: f.type, partner: f.partner, manager: f.manager, q: f.q })}`)
  const [selected, setSelected] = useState<string | null>(null)
  const [layer, setLayer] = useState<'map' | 'satellite'>('map')
  const [view, setView] = useState<'map' | 'list'>('map')
  const [here, setHere] = useState<[number, number] | null>(null)
  const items: any[] = data?.items ?? []
  const sel = items.find((l) => l.id === selected)
  const avg = items.filter((l) => l.score !== null).reduce((s, l, _, a) => s + l.score / a.length, 0)
  useEffect(() => { if (selected) document.getElementById(`loc-${selected}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [selected])
  const locate = () => navigator.geolocation?.getCurrentPosition((p) => setHere([p.coords.latitude, p.coords.longitude]), () => setHere(null))
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }))
  return (
    <>
      <PageHeader title="Booths and Branches" description="All locations, colour-coded by compliance score. Select a marker or a card — they stay in sync."
        actions={can('ops.loc_add', 'create') && <Link to="/e/compliance/new" className="btn-primary"><Plus aria-hidden className="h-4 w-4" />Add location</Link>} />
      <StatGrid source={items} dateOf={(l) => l.last_inspection ?? l.updated_at}>
        <StatCard label="Locations" of={() => true} value={num(items.length)} icon={MapPin} />
        <StatCard label="Average compliance" value={`${Math.round(avg)}%`} hint={complianceBand(Math.round(avg)).label} icon={ShieldCheck} />
        <StatCard label="At risk" of={(l) => l.score >= 50 && l.score < 80} value={num(items.filter((l) => l.score >= 50 && l.score < 80).length)} icon={AlertTriangle} tone="warning" />
        <StatCard label="Non-compliant" of={(l) => l.score !== null && l.score < 50} value={num(items.filter((l) => l.score !== null && l.score < 50).length)} icon={CircleSlash} tone="error" />
      </StatGrid>

      <div className="card mb-6 overflow-hidden">
        <div className="flex flex-wrap items-end gap-3 border-b border-line p-4">
          <Field optional={false} label="Search" className="min-w-[180px] flex-1">{(id) => <input id={id} className="input h-9" placeholder="Location name" value={f.q} onChange={(e) => set('q', e.target.value)} />}</Field>
          <Field optional={false} label="Provincial Manager">{(id) => <select id={id} className="input h-9" value={f.manager} onChange={(e) => set('manager', e.target.value)}><option value="">All</option>{data?.managers.map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}</Field>
          <Field optional={false} label="Province">{(id) => <select id={id} className="input h-9" value={f.province} onChange={(e) => set('province', e.target.value)}><option value="">All</option>{data?.provinces.map((p: string) => <option key={p}>{p}</option>)}</select>}</Field>
          <Field optional={false} label="Partner">{(id) => <select id={id} className="input h-9" value={f.partner} onChange={(e) => set('partner', e.target.value)}><option value="">All</option><option>Third-Party Partner</option><option>Stand-alone</option></select>}</Field>
          <Field optional={false} label="Type">{(id) => <select id={id} className="input h-9" value={f.type} onChange={(e) => set('type', e.target.value)}><option value="">All</option>{data?.types.map((t: string) => <option key={t}>{t}</option>)}</select>}</Field>
          <div className="flex gap-2 lg:hidden">
            <button className={view === 'map' ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => setView('map')}>Map</button>
            <button className={view === 'list' ? 'btn-primary btn-sm' : 'btn-secondary btn-sm'} onClick={() => setView('list')}>List</button>
          </div>
        </div>
        <div className="grid h-[620px] grid-cols-1 lg:grid-cols-[minmax(0,7fr)_minmax(320px,3fr)]">
          <div className={`relative ${view === 'list' ? 'hidden lg:block' : ''}`}>
            {error ? <div className="p-4"><Notice tone="error">Map data could not be loaded.</Notice></div> : <LocationMap locations={items} selected={selected} onSelect={setSelected} layer={layer} />}
            <div className="absolute right-3 top-3 z-[500] flex flex-col gap-2">
              <button className="btn-secondary btn-sm shadow" onClick={() => setLayer(layer === 'map' ? 'satellite' : 'map')}><Layers aria-hidden className="h-3.5 w-3.5" />{layer === 'map' ? 'Satellite' : 'Map'}</button>
              <button className="btn-secondary btn-sm shadow" onClick={locate}><LocateFixed aria-hidden className="h-3.5 w-3.5" />My distance</button>
            </div>
            <div className="absolute bottom-3 left-3 z-[500] flex flex-wrap gap-2 rounded-lg bg-white/95 px-3 py-2 text-xs shadow">
              {[['Compliant', '#16A34A', '80–100%'], ['At risk', '#D97706', '50–79%'], ['Non-compliant', '#DC2626', '<50%'], ['No data', '#94A3B8', '']].map(([l, c, r]) => (
                <span key={l} className="flex items-center gap-1.5"><span aria-hidden className="h-3 w-3 rounded-full border-2 border-white shadow" style={{ background: c }} />{l} {r && <span className="text-ink-2">{r}</span>}</span>
              ))}
            </div>
          </div>
          <aside className={`flex min-h-0 flex-col border-l border-line ${view === 'map' ? 'hidden lg:flex' : ''}`} aria-label="Results">
            <p className="border-b border-line px-4 py-2.5 text-[13px] text-ink-2" aria-live="polite"><b className="text-ink">{items.length}</b> location{items.length === 1 ? '' : 's'}</p>
            {sel && (
              <div className="border-b border-line bg-primary-tint/60 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div><p className="font-semibold">{sel.name}</p><p className="text-xs text-ink-2">{sel.loc_type} · {sel.province}</p></div>
                  <button className="rounded p-1 hover:bg-white" aria-label="Clear selection" onClick={() => setSelected(null)}><X aria-hidden className="h-4 w-4" /></button>
                </div>
                <div className="mt-2 flex flex-wrap gap-2"><ScoreBadge score={sel.score} /><Badge tone={sel.partner_status === 'Stand-alone' ? 'neutral' : 'blue'}>{sel.partner_status === 'Stand-alone' ? 'Stand-alone' : `Partner: ${sel.partner_name}`}</Badge></div>
                <p className="mt-2 text-xs text-ink-2">Managers: {sel.managers ?? '—'}</p>
                {here && <p className="mt-1 text-xs"><b className="tabular">{distanceKm(here, [sel.lat, sel.lng]).toFixed(1)} km</b> straight-line from you · <a className="link" href={`https://www.google.com/maps/dir/?api=1&destination=${sel.lat},${sel.lng}`} target="_blank" rel="noreferrer">road route and ETA in Google Maps</a></p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  <a className="btn-primary btn-sm" href={`https://www.google.com/maps/dir/?api=1&destination=${sel.lat},${sel.lng}`} target="_blank" rel="noreferrer"><Navigation aria-hidden className="h-3.5 w-3.5" />Navigate</a>
                  <button className="btn-secondary btn-sm" onClick={() => nav(`/e/compliance/${sel.id}`)}>Details</button>
                </div>
              </div>
            )}
            <ul className="flex-1 space-y-2 overflow-y-auto p-3">
              {isLoading && Array.from({ length: 4 }).map((_, i) => <li key={i}><Skeleton className="h-20" /></li>)}
              {!isLoading && !items.length && <EmptyState title="No locations match" text="Change the filters or add a location." />}
              {items.map((l) => (
                <li key={l.id} id={`loc-${l.id}`}>
                  <button onClick={() => setSelected(l.id)} aria-pressed={l.id === selected} className={`w-full cursor-pointer rounded-lg border p-3 text-left transition-colors ${l.id === selected ? 'border-primary bg-primary-tint' : 'border-line bg-white hover:border-primary-light'}`}>
                    <span className="flex items-start justify-between gap-2"><span className="font-medium">{l.name}</span><span className="tabular text-sm font-semibold">{l.score ?? '—'}%</span></span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-2">{l.loc_type} · {l.province}<Badge tone={complianceBand(l.score).tone}>{complianceBand(l.score).label}</Badge></span>
                    <span className="mt-1 block text-xs text-ink-2">{l.partner_status === 'Stand-alone' ? 'Stand-alone' : `Third-Party Partner · ${l.partner_name}`}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </div>

      <ChartGrid>
        <ChartCard title="Compliance trend" description="Average inspection score by month" data={data?.trend} kind="line" loading={isLoading} format={(v) => `${v}%`} />
        <ChartCard title="Locations by province" data={data?.by_province} kind="hbar" loading={isLoading} />
      </ChartGrid>
      <DataTable loading={isLoading} rows={items} onRowClick={(r) => nav(`/e/compliance/${r.id}`)} searchKeys={['name', 'province', 'managers', 'head_teller']} exportName="locations" columns={[
        { key: 'name', header: 'Name', className: 'font-medium' }, { key: 'loc_type', header: 'Type' }, { key: 'province', header: 'Province' },
        { key: 'partner', header: 'Partner', render: (r) => r.partner_status === 'Stand-alone' ? 'Stand-alone' : r.partner_name, value: (r) => r.partner_name ?? 'Stand-alone' },
        { key: 'managers', header: 'Provincial Manager(s)' }, { key: 'head_teller', header: 'Head teller' }, { key: 'tellers', header: 'Tellers', align: 'right' },
        { key: 'score', header: 'Score', render: (r) => <ScoreBadge score={r.score} /> },
        { key: 'gps_verified', header: 'GPS', render: (r) => r.gps_verified ? <Badge tone="success" icon={Check}>Verified</Badge> : <span className="text-xs text-ink-2">Not verified</span> },
        { key: 'last_inspection', header: 'Last inspection', render: (r) => date(r.last_inspection) },
      ]} />
    </>
  )
}

export function LocationDetail({ id }: { id: string }) {
  const { data, isLoading, error } = useApi<any>(`/api/compliance/locations/${id}`)
  const { data: tpl } = useApi<any>('/api/compliance/template')
  const [tab, setTab] = useState('overview')
  if (error) return <Notice tone="error">{error.message}</Notice>
  if (isLoading || !data) return <Skeleton className="h-64" />
  const l = data.location
  const latest = data.inspections[0]
  const answers = latest ? JSON.parse(latest.answers) : {}
  return (
    <>
      <Link to="/e/compliance" className="link mb-4 inline-flex items-center gap-1 text-[13px]"><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Map and list</Link>
      <PageHeader title={l.name} description={`${l.loc_type} · ${l.province}`} actions={<>
        <a className="btn-secondary" href={`https://www.google.com/maps/dir/?api=1&destination=${l.lat},${l.lng}`} target="_blank" rel="noreferrer"><Navigation aria-hidden className="h-4 w-4" />Navigate</a>
        {data.can_edit && <Link to={`/e/compliance/${id}/edit`} className="btn-primary"><Pencil aria-hidden className="h-4 w-4" />Edit / new inspection</Link>}
      </>}>
        <div className="mt-3 flex flex-wrap gap-2">
          <ScoreBadge score={l.score} />
          <Badge tone={l.partner_status === 'Stand-alone' ? 'neutral' : 'blue'}>{l.partner_status === 'Stand-alone' ? 'Stand-alone' : `Third-Party Partner · ${l.partner_name}`}</Badge>
          {l.gps_verified ? <Badge tone="success" icon={Check}>GPS-verified</Badge> : <Badge>Position: {l.position_method} (not verified)</Badge>}
        </div>
      </PageHeader>
      <Tabs label="Sections" value={tab} onChange={setTab} tabs={[{ value: 'overview', label: 'Overview' }, { value: 'checklist', label: 'Checklist' }, { value: 'history', label: 'Compliance history', count: data.inspections.length }, { value: 'managers', label: 'Managers', count: data.managers.length }]} />
      {tab === 'overview' && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          <Card title="Details"><DetailList items={[['Type', l.loc_type], ['Province', l.province], ['Coordinates', `${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}`], ['Position method', l.position_method], ['Added by', l.created_by_name], ['Last updated', dateTime(l.updated_at)]]} /></Card>
          <Card title={`Tellers (${data.tellers.length})`}>
            {data.tellers.length === 0 ? <p className="text-ink-2">No tellers recorded.</p> : <ul className="divide-y divide-line">{data.tellers.map((t: any) => <li key={t.id} className="flex items-center justify-between py-2">{t.name}{t.is_head === 1 && <Badge tone="blue" icon={Star}>Head teller</Badge>}</li>)}</ul>}
          </Card>
          <div className="h-72 overflow-hidden rounded-card border border-line xl:col-span-2"><LocationMap locations={[l]} selected={l.id} /></div>
        </div>
      )}
      {tab === 'checklist' && tpl && (
        latest ? (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {tpl.categories.map((c: any) => {
              const met = c.items.filter((i: any) => answers[i.key]?.answer === 'Yes').length
              const no = c.items.filter((i: any) => answers[i.key]?.answer === 'No').length
              return (
                <Card key={c.name} title={c.name} actions={<Badge tone={no ? 'warning' : 'success'}>{no ? `${no} not met` : 'All met'}</Badge>}>
                  <ul className="space-y-2">{c.items.map((i: any) => { const a = answers[i.key]?.answer; return (
                    <li key={i.key} className="flex items-start justify-between gap-3"><span>{i.label}{answers[i.key]?.note && <span className="block text-xs text-ink-2">Note: {answers[i.key].note}</span>}</span>
                      <Badge tone={a === 'Yes' ? 'success' : a === 'No' ? 'error' : 'neutral'} icon={a === 'Yes' ? Check : a === 'No' ? X : Minus}>{a ?? '—'}</Badge></li>) })}</ul>
                  <p className="mt-3 text-xs text-ink-2">{met} of {c.items.length} met</p>
                </Card>
              )
            })}
          </div>
        ) : <EmptyState title="No inspection yet" />
      )}
      {tab === 'history' && (
        <>
          <ChartGrid>
            <ChartCard title="Score over time" data={[...data.inspections].reverse().map((i: any) => ({ name: date(i.created_at), value: i.score }))} kind="line" format={(v) => `${v}%`} />
            <ChartCard title="Latest inspection" description={data.inspections[0] ? date(data.inspections[0].created_at) : undefined} kind="hbar"
              data={data.inspections[0] ? [{ name: 'Met', value: data.inspections[0].yes_count }, { name: 'Not met', value: data.inspections[0].no_count }, { name: 'N/A', value: data.inspections[0].na_count }] : []} />
          </ChartGrid>
          <DataTable rows={data.inspections} columns={[{ key: 'created_at', header: 'Date', render: (r) => dateTime(r.created_at) }, { key: 'submitted_by', header: 'Submitted by' }, { key: 'score', header: 'Score', render: (r) => <ScoreBadge score={r.score} /> }, { key: 'yes_count', header: 'Met', align: 'right' }, { key: 'no_count', header: 'Not met', align: 'right' }, { key: 'na_count', header: 'N/A', align: 'right' }]} />
        </>
      )}
      {tab === 'managers' && (
        <Card title="Provincial Managers" description="All assigned managers have full edit rights on this location.">
          <ul className="flex flex-wrap gap-2">{data.managers.map((m: any) => <li key={m.id} className="flex items-center gap-2 rounded-full border border-line py-1 pl-1 pr-3"><span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-pale text-xs font-semibold text-primary-navy">{m.name.split(' ').map((s: string) => s[0]).join('').slice(0, 2)}</span>{m.name}{m.is_primary === 1 && <Badge tone="blue">Primary</Badge>}</li>)}</ul>
        </Card>
      )}
    </>
  )
}

type Answer = { answer?: 'Yes' | 'No' | 'N/A'; note?: string }

export function LocationCapture({ id }: { id?: string }) {
  const me = useMe()
  const nav = useNavigate()
  const qc = useQueryClient()
  const snack = useSnack()
  const { data: tpl } = useApi<any>('/api/compliance/template')
  const { data: mgrs } = useApi<any>('/api/compliance/managers')
  const { data: existing } = useApi<any>(id ? `/api/compliance/locations/${id}` : null)
  const [f, setF] = useState({ name: '', loc_type: 'Lite Branch', province: '', partner_status: 'Stand-alone', partner_name: '' })
  const [pos, setPos] = useState<{ lat: number | null; lng: number | null; method: string; accuracy?: number }>({ lat: null, lng: null, method: 'Map pin' })
  const [tellers, setTellers] = useState<{ name: string; is_head: boolean }[]>([{ name: '', is_head: true }])
  const [managers, setManagers] = useState<string[]>([me.user.id])
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [layer, setLayer] = useState<'map' | 'satellite'>('map')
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
  if (pos.lat === null || pos.lng === null || Number.isNaN(pos.lat) || Number.isNaN(pos.lng)) errors.position = 'Set the position using one of the three methods.'
  else if (pos.lat < -90 || pos.lat > 90 || pos.lng < -180 || pos.lng > 180) errors.position = 'Latitude must be −90 to 90 and longitude −180 to 180.'
  if (namedTellers.length && !namedTellers.some((t) => t.is_head)) errors.tellers = 'Choose a head teller.'
  if (answered < allItems.length) errors.checklist = `Answer every item (use N/A where it doesn't apply). ${allItems.length - answered} left.`

  const useGps = () => {
    if (!navigator.geolocation) { snack({ tone: 'error', message: 'This browser cannot read your position.' }); return }
    navigator.geolocation.getCurrentPosition(
      (p) => setPos({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), method: 'Device GPS', accuracy: Math.round(p.coords.accuracy) }),
      () => snack({ tone: 'error', message: 'Position not available. Allow location access or use the map pin.' }),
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
      snack({ tone: 'success', message: `${f.name} saved. Compliance score ${r.score ?? '—'}%`, action: { label: 'View', onClick: () => nav(`/e/compliance/${target}`) } })
      qc.invalidateQueries()
      nav(`/e/compliance/${target}`)
    } catch (e) {
      snack({ tone: 'error', message: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  if (!tpl || (id && !existing)) return <Skeleton className="h-64" />
  const err = (k: string) => (showErrors ? errors[k] : undefined)
  const band = complianceBand(score)
  const needs = (tpl.categories as any[]).flatMap((c) => c.items.filter((i: any) => answers[i.key]?.answer === 'No').map((i: any) => ({ cat: c.name, ...i })))

  return (
    <>
      <PageHeader title={id ? `Edit ${f.name}` : 'Add location'} description="Details, position and the compliance checklist. Every submission is recorded with who and when." />
      <div className="sticky top-0 z-20 -mx-4 mb-6 border-y border-line bg-white/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
        <div className="flex flex-wrap items-center gap-4">
          <span className="tabular text-[13px]"><b>{answered}</b> of {allItems.length} answered</span>
          <div className="h-2 w-40 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={answered} aria-valuemax={allItems.length} aria-label="Checklist progress"><div className="h-full bg-primary" style={{ width: `${(answered / Math.max(1, allItems.length)) * 100}%` }} /></div>
          <span className="text-[13px]">Live score: <ScoreBadge score={score} /></span>
          <div className="ml-auto flex gap-2"><button className="btn-ghost" onClick={() => nav(-1)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={submit}>{id ? 'Save and submit inspection' : 'Submit'}</button></div>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="space-y-6">
          <Card title="A. Location details">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Name" required error={err('name')} className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. HUKUNCHIPS 1ST" aria-invalid={!!err('name')} />}</Field>
              <Field label="Type" required hint="Decides which checklist applies.">{(fid) => <select id={fid} className="input" value={f.loc_type} onChange={(e) => setF({ ...f, loc_type: e.target.value })}>{tpl.types.map((t: string) => <option key={t}>{t}</option>)}</select>}</Field>
              <Field label="Province" required error={err('province')}>{(fid) => <select id={fid} className="input" value={f.province} onChange={(e) => setF({ ...f, province: e.target.value })} aria-invalid={!!err('province')}><option value="">Choose…</option>{tpl.provinces.map((p: string) => <option key={p}>{p}</option>)}</select>}</Field>
              <Field label="Partner status" required>{(fid) => <select id={fid} className="input" value={f.partner_status} onChange={(e) => setF({ ...f, partner_status: e.target.value })}><option>Stand-alone</option><option>Third-Party Partner</option></select>}</Field>
              {f.partner_status === 'Third-Party Partner' && <Field label="Partner name" required error={err('partner_name')}>{(fid) => <input id={fid} className="input" value={f.partner_name} onChange={(e) => setF({ ...f, partner_name: e.target.value })} />}</Field>}
            </div>
            <fieldset className="mt-6">
              <legend className="label">Provincial Manager(s) <span className="font-normal text-ink-2">— all assigned managers have full edit rights</span></legend>
              <div className="flex flex-wrap gap-2">
                {(mgrs?.items ?? []).map((m: any) => (
                  <label key={m.id} className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[13px] ${managers.includes(m.id) ? 'border-primary bg-primary-tint' : 'border-line'}`}>
                    <input type="checkbox" className="h-4 w-4 accent-primary" checked={managers.includes(m.id)} onChange={(e) => setManagers(e.target.checked ? [...managers, m.id] : managers.filter((x) => x !== m.id))} />{m.name}{managers[0] === m.id && <Badge tone="blue">Primary</Badge>}
                  </label>
                ))}
              </div>
            </fieldset>
          </Card>

          <Card title={<span>Staff (tellers) <span className="tabular font-normal text-ink-2">· {namedTellers.length} teller{namedTellers.length === 1 ? '' : 's'}</span></span>} description="Add as many as needed. Press Enter to add the next row." actions={<button className="btn-secondary btn-sm" onClick={() => setTellers([...tellers, { name: '', is_head: false }])}><Plus aria-hidden className="h-3.5 w-3.5" />Add teller</button>}>
            {err('tellers') && <p className="mb-3 text-xs font-medium text-error">{err('tellers')}</p>}
            <ul className="max-h-80 space-y-2 overflow-y-auto">
              {tellers.map((t, i) => (
                <li key={i} className="flex items-center gap-2">
                  <input aria-label={`Teller ${i + 1} name`} className="input" value={t.name} placeholder={`Teller ${i + 1}`} onChange={(e) => setTellers(tellers.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); setTellers([...tellers, { name: '', is_head: false }]); setTimeout(() => (document.querySelector(`[aria-label="Teller ${tellers.length + 1} name"]`) as HTMLInputElement)?.focus()) } }} />
                  <button className={`btn-sm shrink-0 ${t.is_head ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={t.is_head} onClick={() => setTellers(tellers.map((x, j) => ({ ...x, is_head: j === i })))}><Star aria-hidden className="h-3.5 w-3.5" />{t.is_head ? 'Head teller' : 'Make head'}</button>
                  <button className="btn-ghost btn-sm shrink-0 px-2" aria-label={`Remove teller ${i + 1}`} onClick={() => { setRemoved({ t, i }); setTellers(tellers.filter((_, j) => j !== i)) }}><Trash2 aria-hidden className="h-4 w-4" /></button>
                  {dupNames.has(t.name.trim().toLowerCase()) && <span className="text-xs text-warning-ink">Duplicate</span>}
                </li>
              ))}
            </ul>
            {removed && <button className="link mt-3 inline-flex items-center gap-1 text-[13px]" onClick={() => { const x = [...tellers]; x.splice(removed.i, 0, removed.t); setTellers(x); setRemoved(null) }}><Undo2 aria-hidden className="h-3.5 w-3.5" />Undo remove “{removed.t.name || 'teller'}”</button>}
          </Card>

          <Card title="C. Compliance checklist" description="Every item must be answered. Use N/A where it doesn't apply.">
            {err('checklist') && <div className="mb-4"><Notice tone="error">{err('checklist')}</Notice></div>}
            <div className="space-y-6">
              {tpl.categories.map((c: any) => {
                const done = c.items.filter((i: any) => answers[i.key]?.answer).length
                const nos = c.items.filter((i: any) => answers[i.key]?.answer === 'No').length
                return (
                  <section key={c.name} aria-labelledby={`cat-${c.name}`}>
                    <div className="mb-2 flex items-center justify-between border-b border-line pb-2">
                      <h3 id={`cat-${c.name}`} className="font-semibold">{c.name}</h3>
                      <span className="flex items-center gap-2 text-xs text-ink-2">{done} of {c.items.length} answered{done === c.items.length ? <Badge tone={nos ? 'warning' : 'success'}>{nos ? `${nos} not met` : 'All met'}</Badge> : <Badge>Incomplete</Badge>}</span>
                    </div>
                    <ul className="space-y-3">
                      {c.items.map((i: any) => {
                        const a = answers[i.key]
                        const missing = showErrors && !a?.answer
                        return (
                          <li key={i.key} className={`rounded-lg p-2 ${missing ? 'bg-error-bg' : ''}`}>
                            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                              <span id={`q-${i.key}`}>{i.label}{missing && <span className="ml-2 text-xs font-medium text-error">Answer required</span>}</span>
                              <div role="radiogroup" aria-labelledby={`q-${i.key}`} className="inline-flex shrink-0 overflow-hidden rounded-lg border border-line">
                                {(['Yes', 'No', 'N/A'] as const).map((opt) => {
                                  const on = a?.answer === opt
                                  const cls = on ? (opt === 'Yes' ? 'bg-success text-white' : opt === 'No' ? 'bg-error text-white' : 'bg-ink-2 text-white') : 'bg-white text-ink hover:bg-muted'
                                  const Icon = opt === 'Yes' ? Check : opt === 'No' ? X : Minus
                                  return <button key={opt} role="radio" aria-checked={on} className={`flex h-11 min-w-[64px] cursor-pointer items-center justify-center gap-1 border-l border-line px-3 text-[13px] font-medium first:border-l-0 ${cls}`} onClick={() => setAns(i.key, { answer: opt })}><Icon aria-hidden className="h-3.5 w-3.5" />{opt}</button>
                                })}
                              </div>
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
          </Card>
        </div>

        <div className="space-y-6 xl:sticky xl:top-20 xl:self-start">
          <Card title="B. Position" description="The method is saved with the record. Only device GPS is marked GPS-verified.">
            <div role="radiogroup" aria-label="Position method" className="mb-4 grid grid-cols-3 overflow-hidden rounded-lg border border-line text-[13px]">
              {[['Map pin', MapPin, 'Pick on map'], ['Typed coordinates', Crosshair, 'Coordinates'], ['Device GPS', LocateFixed, 'Current location']].map(([m, Icon, label]: any) => (
                <button key={m} role="radio" aria-checked={pos.method === m} className={`flex h-10 cursor-pointer items-center justify-center gap-1.5 border-l border-line first:border-l-0 ${pos.method === m ? 'bg-primary text-white' : 'bg-white hover:bg-muted'}`} onClick={() => { setPos({ ...pos, method: m }); if (m === 'Device GPS') useGps() }}><Icon aria-hidden className="h-3.5 w-3.5" />{label}</button>
              ))}
            </div>
            <div className="relative h-72 overflow-hidden rounded-lg border border-line">
              <PickerMap lat={pos.lat} lng={pos.lng} layer={layer} onPick={(lat, lng) => setPos({ lat, lng, method: 'Map pin' })} />
              <button className="btn-secondary btn-sm absolute right-2 top-2 z-[500] shadow" onClick={() => setLayer(layer === 'map' ? 'satellite' : 'map')}><Layers aria-hidden className="h-3.5 w-3.5" />{layer === 'map' ? 'Satellite' : 'Map'}</button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <Field label="Latitude" required>{(fid) => <input id={fid} inputMode="decimal" className="input tabular" value={pos.lat ?? ''} onChange={(e) => setPos({ ...pos, lat: e.target.value === '' ? null : parseFloat(e.target.value), method: 'Typed coordinates' })}
                onPaste={(e) => { const t = e.clipboardData.getData('text'); const m = t.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/); if (m) { e.preventDefault(); setPos({ lat: parseFloat(m[1]), lng: parseFloat(m[2]), method: 'Typed coordinates' }) } }} />}</Field>
              <Field label="Longitude" required>{(fid) => <input id={fid} inputMode="decimal" className="input tabular" value={pos.lng ?? ''} onChange={(e) => setPos({ ...pos, lng: e.target.value === '' ? null : parseFloat(e.target.value), method: 'Typed coordinates' })} />}</Field>
            </div>
            <p className="mt-2 text-xs text-ink-2">Tip: paste “lat, long” into Latitude to fill both.</p>
            {err('position') && <p className="mt-2 text-xs font-medium text-error">{err('position')}</p>}
            <div className="mt-3">{pos.method === 'Device GPS' && pos.lat !== null ? <Badge tone="success" icon={Check}>GPS-verified{pos.accuracy ? ` · ±${pos.accuracy} m` : ''}</Badge> : <Badge>Not verified · {pos.method}</Badge>}</div>
          </Card>
          <Card title="Needs attention" description="Items answered No, by category.">
            {needs.length === 0 ? <p className="text-ink-2">Nothing marked No.</p> : <ul className="space-y-1.5">{needs.map((n: any) => <li key={n.key} className="flex items-start gap-2 text-[13px]"><X aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-error" /><span><span className="text-ink-2">{n.cat}:</span> {n.label}</span></li>)}</ul>}
            <p className="mt-4 text-[13px]">Score {score ?? '—'}% · <b>{band.label}</b> <span className="text-ink-2">(Yes ÷ (Yes + No), N/A excluded)</span></p>
          </Card>
        </div>
      </div>
    </>
  )
}

export function Checklists() {
  const { data, isLoading, error, refetch } = useApi<any>('/api/compliance/inspections')
  const nav = useNavigate()
  return (
    <>
      <PageHeader title="Checklist submissions" description="Every inspection submitted, newest first." />
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={data?.items} onRowClick={(r) => nav(`/e/compliance/${r.location_id}`)} searchKeys={['location', 'submitted_by']} exportName="checklists" columns={[
        { key: 'location', header: 'Location', className: 'font-medium' }, { key: 'loc_type', header: 'Type' }, { key: 'created_at', header: 'Date', render: (r) => dateTime(r.created_at) },
        { key: 'submitted_by', header: 'Submitted by' }, { key: 'score', header: 'Score', render: (r) => <ScoreBadge score={r.score} /> }, { key: 'no_count', header: 'Not met', align: 'right' },
      ]} />
    </>
  )
}

// ================================================================== Kitchen

export function KitchenOverview() {
  const month = todayISO().slice(0, 7)
  const { data, isLoading } = useApi<any>(`/api/kitchen/summary?month=${month}`)
  const days: string[] = data?.days ?? []
  const perDay = days.map((d, i) => ({ name: d.slice(8), value: data.per_day[i] })).filter((_, i) => days[i] <= todayISO())
  const total = (data?.per_day ?? []).reduce((a: number, b: number) => a + b, 0)
  const active = (data?.rows ?? []).filter((r: any) => r.total > 0).length
  const working = perDay.filter((d) => d.value > 0).length
  return (
    <>
      <PageHeader title="Kitchen" description="Daily meal marking replaces the monthly Excel sheet. Totals are calculated automatically." actions={<><Link to="/e/kitchen/daily" className="btn-primary"><ChefHat aria-hidden className="h-4 w-4" />Mark today's meals</Link></>} />
      <StatGrid>
        <StatCard label="Meals today" to="/e/kitchen/daily" value={num(data?.today)} icon={ChefHat} trend={data?.per_day} rows={[['Busiest day', num(Math.max(0, ...(data?.per_day ?? [0])))]]} />
        <StatCard label="Meals this month" to="/e/kitchen/summary" value={num(total)} icon={ChefHat} trend={(data?.per_day ?? []).reduce((acc: number[], v: number) => [...acc, (acc[acc.length - 1] ?? 0) + v], [])} rows={[['Serving days', num(working)]]} />
        <StatCard label="Employees eating this month" to="/e/kitchen/summary" value={num(active)} icon={Users} />
        <StatCard label="Average per serving day" to="/e/kitchen/summary" value={working ? (total / working).toFixed(1) : '—'} icon={ChefHat} />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Meals per day" description="This month" data={perDay} loading={isLoading} />
        <ChartCard title="Meals by department" description="This month" data={data?.by_department} kind="hbar" loading={isLoading} />
      </ChartGrid>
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
      <PageHeader title="Daily meals" description="Tap Ate for each person who had a meal. Changes save immediately." actions={<input type="date" aria-label="Date" className="input w-auto" value={day} max={todayISO()} onChange={(e) => e.target.value && setDay(e.target.value)} />} />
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

export function KitchenSummary() {
  const [month, setMonth] = useState(todayISO().slice(0, 7))
  const [from, setFrom] = useState(todayISO().slice(0, 8) + '01')
  const [to, setTo] = useState(todayISO())
  const { data, isLoading } = useApi<any>(`/api/kitchen/summary?month=${month}`)
  const days: string[] = data?.days ?? []
  return (
    <>
      <PageHeader title="Monthly summary" description="The same grid as the old Excel sheet: 1 means the person ate that day." actions={<>
        <input type="month" aria-label="Month" className="input w-auto" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        <a className="btn-primary" href={`/api/kitchen/export.xlsx?month=${month}`}><Download aria-hidden className="h-4 w-4" />Download month</a>
      </>} />
      <Card title="Download any period" className="mb-6">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="From" required>{(id) => <input id={id} type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
          <Field label="To" required>{(id) => <input id={id} type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
          <a className="btn-secondary" href={`/api/kitchen/export.xlsx${qs({ from, to })}`}><Download aria-hidden className="h-4 w-4" />Download Excel</a>
        </div>
      </Card>
      <div className="card overflow-x-auto">
        {isLoading ? <div className="p-4"><Skeleton className="h-60" /></div> : (
          <table className="text-[12px]">
            <thead className="bg-muted/60"><tr><th className="sticky left-0 bg-muted px-3 py-2 text-left">Employee</th>{days.map((d) => <th key={d} className="w-7 px-1 py-2 text-center font-medium text-ink-2">{Number(d.slice(8))}</th>)}<th className="px-3 py-2 text-right">Total</th></tr></thead>
            <tbody>
              {(data?.rows ?? []).map((r: any) => (
                <tr key={r.name + r.employee_number} className="border-t border-line">
                  <td className="sticky left-0 whitespace-nowrap bg-white px-3 py-1.5"><span className="font-medium">{r.name}</span> <span className="text-ink-2">{r.employee_number}</span></td>
                  {r.marks.map((m: boolean, i: number) => <td key={i} className={`text-center ${m ? 'bg-primary-tint font-semibold text-primary-navy' : ''}`}>{m ? 1 : ''}</td>)}
                  <td className="tabular px-3 text-right font-semibold">{r.total}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-line bg-muted/50 font-semibold"><td className="sticky left-0 bg-muted px-3 py-1.5">Total per day</td>{(data?.per_day ?? []).map((n: number, i: number) => <td key={i} className="tabular text-center">{n || ''}</td>)}<td className="tabular px-3 text-right">{(data?.per_day ?? []).reduce((a: number, b: number) => a + b, 0)}</td></tr>
            </tbody>
          </table>
        )}
      </div>
    </>
  )
}

// ================================================================== Fleet

export function FleetOverview() {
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
      <ChartGrid>
        <ChartCard title="Service jobs over time" data={jobs?.over_time} loading={!jobs} />
        <ChartCard title="Service cost by vehicle" data={items.map((v: any) => ({ name: v.registration, value: v.service_cost }))} kind="hbar" loading={isLoading} format={usd} />
      </ChartGrid>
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
          <Field label="Type" required>{(id) => <select id={id} className="input" value={f.vtype} onChange={(e) => setF({ ...f, vtype: e.target.value })}>{['Car', 'Pickup', 'Truck', 'Van', 'Motorbike'].map((t) => <option key={t}>{t}</option>)}</select>}</Field>
          <Field label="Next service">{(id) => <input id={id} type="date" className="input" value={f.next_service} onChange={(e) => setF({ ...f, next_service: e.target.value })} />}</Field>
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
      <ChartGrid>
        <ChartCard title="Devices by type" data={data?.by_type} kind="hbar" loading={isLoading} />
        <ChartCard title="Devices by status" data={data?.by_status} kind="hbar" loading={isLoading} />
      </ChartGrid>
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
        <Field label="Assigned to">{(id) => <select id={id} className="input" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Nobody (return to stock)</option>{data?.people.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</Field>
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
          <Field label="Device type" required>{(id) => <select id={id} className="input" value={f.device_type} onChange={(e) => setF({ ...f, device_type: e.target.value })}>{['Laptop', 'Desktop', 'Phone', 'Tablet', 'Printer', 'Monitor', 'Network', 'Other'].map((t) => <option key={t}>{t}</option>)}</select>}</Field>
          <Field label="Serial number" required>{(id) => <input id={id} className="input" value={f.serial} onChange={(e) => setF({ ...f, serial: e.target.value })} />}</Field>
          <Field label="Make" required>{(id) => <input id={id} className="input" value={f.make} onChange={(e) => setF({ ...f, make: e.target.value })} />}</Field>
          <Field label="Model" required>{(id) => <input id={id} className="input" value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} />}</Field>
          <Field label="Purchase date">{(id) => <input id={id} type="date" className="input" value={f.purchase_date} onChange={(e) => setF({ ...f, purchase_date: e.target.value })} />}</Field>
          <Field label="Cost (USD)">{(id) => <input id={id} inputMode="decimal" className="input" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value.replace(/[^\d.]/g, '') })} />}</Field>
          <Field label="Warranty end">{(id) => <input id={id} type="date" className="input" value={f.warranty_end} onChange={(e) => setF({ ...f, warranty_end: e.target.value })} />}</Field>
        </div>
        <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4"><button className="btn-ghost" onClick={() => nav(-1)}>Cancel</button><button className="btn-primary" disabled={busy || !f.make || !f.model || !f.serial} onClick={save}>Add device</button></div>
      </Card>
    </>
  )
}
