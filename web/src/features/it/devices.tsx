// Vantora' own MDM (IT Assets): managed phones, enrollment QR, lost phones with tracking.
// Location exists only for phones reported lost after IT starts tracking; the server enforces it.
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { MAP_BOX_STYLE, OfflineNote, maplibregl, useVantoraMap, type MLMap } from '@/shared/lib/maplibre'
import {
  ArrowLeft, BatteryMedium, Plus, Hourglass, BellRing, CircleCheck, Crosshair, Lock, MapPin, MessageSquare, QrCode, Radar, ShieldAlert, Smartphone, Trash2, TriangleAlert, WifiOff, X,
} from 'lucide-react'
import { api } from '@/shared/lib/api'
import {
  Badge, Card, DataTable, DetailList, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, StatCard, StatGrid, StatusBadge, Tabs, useApi, useMutate,
} from '@/shared/components/ui'
import { UserAvatar } from '@/shared/components/avatar'
import { date, dateTime, num, relative } from '@/shared/lib/format'
import { useCan } from '@/app/session'
import { DateInput, Select } from '@/shared/components/pickers'

const ago = (t?: string | null) => (t ? relative(t) : 'never')
/** What Android allowed on the phone (reported at each check-in). */
const allowed = (v: any) => v == null ? <span className="text-ink-3">Not reported yet</span> : v ? <Badge tone="success">Allowed</Badge> : <Badge tone="warning">Not allowed</Badge>

// ------------------------------------------------------------------ map (lost phones only)

function TrackMap({ trail, className = 'h-[420px] w-full' }: { trail: any[]; className?: string }) {
  // Same map design as the rest of Vantora; the trail is drawn in the route green.
  const box = useRef<HTMLDivElement>(null)
  const last = trail[0]
  const data = useRef(trail)
  data.current = trail
  const draw = (m: MLMap) => {
    const pts = [...data.current].reverse().map((p) => [p.lng, p.lat])
    const line: any = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: pts } }
    const dots: any = { type: 'FeatureCollection', features: pts.slice(0, -1).map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } })) }
    const set = (id: string, d: any) => { const src = m.getSource(id) as any; if (src) src.setData(d); else m.addSource(id, { type: 'geojson', data: d }) }
    set('trail', line); set('trail-dots', dots)
    if (!m.getLayer('trail')) {
      m.addLayer({ id: 'trail-glow', type: 'line', source: 'trail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#FFFFFF', 'line-width': 10, 'line-opacity': 0.18 } })
      m.addLayer({ id: 'trail', type: 'line', source: 'trail', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#FFFFFF', 'line-width': 3.5 } })
      m.addLayer({ id: 'trail-dots', type: 'circle', source: 'trail-dots', paint: { 'circle-radius': 3, 'circle-color': '#FFFFFF', 'circle-stroke-color': '#111114', 'circle-stroke-width': 1 } })
    }
  }
  const { map, ready, offline } = useVantoraMap(box, { onStyle: draw, ...(last ? { center: [last.lng, last.lat], zoom: 16 } : {}) })
  const me = useRef<maplibregl.Marker | null>(null)
  const fitted = useRef(0)
  useEffect(() => {
    const m = map.current
    if (!m || !ready || !last) return
    draw(m)
    me.current?.remove()
    const el = document.createElement('span')
    el.className = 'co-me'
    el.title = `Last position ${dateTime(last.recorded_at)}`
    me.current = new maplibregl.Marker({ element: el }).setLngLat([last.lng, last.lat]).addTo(m)
    // Accuracy circle.
    const acc: any = { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [last.lng, last.lat] } }
    const src = m.getSource('acc') as any
    if (src) src.setData(acc)
    else {
      m.addSource('acc', { type: 'geojson', data: acc })
      m.addLayer({ id: 'acc', type: 'circle', source: 'acc', paint: { 'circle-color': '#FFFFFF', 'circle-opacity': 0.12, 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': 1,
        'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 10, Math.max(4, (last.accuracy ?? 20) / 150), 18, Math.max(8, (last.accuracy ?? 20) * 2)] as any } }, 'trail-glow')
    }
    if (fitted.current !== trail.length) {
      fitted.current = trail.length
      if (trail.length > 1) {
        const b = new maplibregl.LngLatBounds()
        trail.forEach((p) => b.extend([p.lng, p.lat]))
        m.fitBounds(b, { padding: 60, maxZoom: 17, duration: 0 })
      } else m.jumpTo({ center: [last.lng, last.lat], zoom: 16 })
    }
  }, [ready, trail])
  return (
    <div className={`co-locmap relative overflow-hidden rounded-2xl ${className}`}>
      <div ref={box} style={MAP_BOX_STYLE} role="region" aria-label="Map of the lost phone's reported positions" />
      <OfflineNote show={offline} />
    </div>
  )
}

// ------------------------------------------------------------------ managed phones

export function ManagedPhones() {
  const { data, isLoading } = useApi<any>('/api/devices')
  const nav = useNavigate()
  const can = useCan()
  const [adding, setAdding] = useState(false)
  const c = data?.cards ?? {}
  const stale = data?.stale_before ?? ''
  const manage = can('ops.devices', 'manage')
  return (
    <>
      <PageHeader title="Managed phones" description="Company phones running the Vantora app as device manager (our own MDM). Phones send status only — location is collected only for a phone reported lost, after IT starts tracking it."
        actions={manage && <>
          <Link className="btn-secondary" to="/it-assets/enroll"><QrCode aria-hidden className="h-4 w-4" />Set up a new phone</Link>
          <button className="btn-primary" onClick={() => setAdding(true)}><Plus aria-hidden className="h-4 w-4" />Add phone</button>
        </>} />
      {manage && <WaitingPhones />}
      <AddPhone open={adding} onClose={() => setAdding(false)} />
      <StatGrid>
        <StatCard label="Managed" value={num(c.managed)} icon={Smartphone} rows={[['Phones and tablets registered', num(c.phones)]]} />
        <StatCard label="Not checking in" value={num(c.offline)} icon={WifiOff} tone={c.offline ? 'warning' : undefined} />
        <StatCard label="To verify" value={num(c.verify)} icon={TriangleAlert} tone={c.verify ? 'warning' : undefined} />
        <StatCard label="Reported lost" value={num(c.lost)} icon={ShieldAlert} tone={c.lost ? 'error' : undefined} to={can('ops.devices_track', 'view') ? '/it-assets/lost' : undefined} />
      </StatGrid>
      <DataTable loading={isLoading} rows={data?.items} onRowClick={(r) => nav(`/it-assets/phones/${r.id}`)} searchKeys={['asset_tag', 'serial', 'imei', 'model', 'assigned_name']} exportName="managed-phones"
        emptyTitle="No phones managed yet" emptyText="Use Add phone for a phone that already has the Vantora app, or Set up a new phone for a new or wiped one." columns={[
          { key: 'asset_tag', header: 'Asset', render: (r) => r.asset_tag ? <span className="font-medium text-ink-strong">{r.asset_tag}</span> : <Badge tone="warning">Not linked</Badge> },
          { key: 'model', header: 'Phone', value: (r) => `${r.manufacturer ?? ''} ${r.model ?? ''}`.trim(), render: (r) => <span>{`${r.manufacturer ?? ''} ${r.model ?? ''}`.trim() || '—'}<span className="block text-[12px] text-ink-3">{r.serial ?? 'no serial'}</span></span> },
          { key: 'assigned_name', header: 'Assigned to', render: (r) => r.assigned_name ? <span className="flex items-center gap-2"><UserAvatar id={r.assigned_to} name={r.assigned_name} avatar={r.assigned_avatar} size={26} />{r.assigned_name}</span> : <span className="text-ink-3">—</span> },
          { key: 'state', header: 'Status', value: (r) => (r.lost ? (r.tracking ? 'Tracking' : 'Lost') : r.state), render: (r) => r.lost ? <Badge tone="error" icon={r.tracking ? Radar : ShieldAlert}>{r.tracking ? 'Lost · tracking' : 'Lost'}</Badge> : <StatusBadge status={r.state} /> },
          { key: 'last_seen_at', header: 'Last check-in', render: (r) => <span className={r.state === 'Enrolled' && (!r.last_seen_at || r.last_seen_at < stale) ? 'text-error' : ''} title={r.last_seen_at ? dateTime(r.last_seen_at) : undefined}>{ago(r.last_seen_at)}</span> },
          { key: 'battery', header: 'Battery', align: 'right', render: (r) => r.battery != null ? `${r.battery}%${r.charging ? ' ⚡' : ''}` : '—' },
          { key: 'android_version', header: 'Android', render: (r) => r.android_version ?? '—' },
        ]} />
    </>
  )
}

// ------------------------------------------------------------------ add a phone (no screen on the phone)

/** Phones IT added that haven't linked yet: they link when the person next opens Vantora. */
function WaitingPhones() {
  const { data } = useApi<any>('/api/devices/invites')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const waiting = (data?.items ?? []).filter((i: any) => !i.used_at && !i.cancelled_at)
  if (!waiting.length) return null
  const cancel = async (id: string) => { if (await run(() => api(`/api/devices/invites/${id}`, { method: 'DELETE' }), 'Cancelled.')) qc.invalidateQueries() }
  return (
    <div className="mb-4"><Card title="Waiting for the phone" description="These phones link by themselves the next time the person opens the Vantora app (signed in). Nothing to do on the phone.">
      <DataTable rows={waiting} columns={[
        { key: 'user_name', header: 'Employee', render: (r) => <span className="flex items-center gap-2"><UserAvatar id={r.user_id} name={r.user_name} size={26} /><span>{r.user_name}<span className="block text-[12px] text-ink-3">{r.user_email}</span></span></span> },
        { key: 'asset_tag', header: 'Phone', render: (r) => r.asset_tag ?? <span className="text-ink-3">Registered when it links</span> },
        { key: 'created_at', header: 'Added', render: (r) => `${relative(r.created_at)} · ${r.created_by_name ?? ''}` },
        { key: 'state', header: 'Status', sortable: false, render: () => <Badge tone="warning" icon={Hourglass}>Waiting</Badge> },
        { key: 'x', header: '', sortable: false, render: (r) => <button className="btn-ghost btn-sm" disabled={busy} onClick={() => cancel(r.id)}><X aria-hidden className="h-4 w-4" />Cancel</button> },
      ]} />
    </Card></div>
  )
}

function AddPhone({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data } = useApi<any>(open ? '/api/devices/invites' : null)
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [user, setUser] = useState('')
  const [asset, setAsset] = useState('')
  useEffect(() => { if (open) { setUser(''); setAsset('') } }, [open])
  const save = async () => {
    if (await run(() => api('/api/devices/invites', { body: { user_id: user, asset_id: asset || null } }), 'Phone added. It links the next time the person opens Vantora.')) { qc.invalidateQueries(); onClose() }
  }
  const phones = (data?.phones ?? []).filter((a: any) => !a.assigned_to || a.assigned_to === user)
  return (
    <Modal open={open} onClose={onClose} title="Add phone" footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !user} onClick={save}><Plus aria-hidden className="h-4 w-4" />Add phone</button></>}>
      <div className="space-y-4 text-[13px]">
        <p className="text-ink-body">For a phone that already has the Vantora app. The next time the person opens Vantora (signed in), the phone links itself in the background and appears here. There is no screen to use on the phone.</p>
        <Field label="Employee" required>{(fid) => <Select id={fid} className="input" value={user} onChange={(e) => setUser(e.target.value)}><option value="">Choose…</option>{(data?.people ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name} · {p.email}</option>)}</Select>}</Field>
        <Field label="Registered phone" hint="Optional. Leave empty and Vantora registers the phone in IT assets when it links.">{(fid) => <Select id={fid} className="input" value={asset} onChange={(e) => setAsset(e.target.value)}><option value="">Register it when it links</option>{phones.map((a: any) => <option key={a.id} value={a.id}>{a.asset_tag} · {a.make} {a.model} · {a.serial}</option>)}</Select>}</Field>
        <Notice tone="blue">Android asks the person once to allow location (only used if the phone is reported lost) and screen lock. A phone added this way is never wiped — it may hold the person's own data. Fully managed company phones are set up with <Link className="link" to="/it-assets/enroll">Set up a new phone</Link>.</Notice>
      </div>
    </Modal>
  )
}

function CommandButtons({ id, can, name, owner, onDone }: { id: string; can: any; name: string; owner: boolean; onDone: () => void }) {
  const { busy, run } = useMutate()
  const [msg, setMsg] = useState<string | null>(null)
  const [wipe, setWipe] = useState<string | null>(null)
  const send = async (kind: string, extra: any = {}, ok = 'Sent. The phone acts on it at its next check-in.') => {
    if (await run(() => api(`/api/devices/${id}/commands`, { body: { kind, ...extra } }), ok)) { setMsg(null); setWipe(null); onDone() }
  }
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {(can.manage || can.track) && <button className="btn-secondary" disabled={busy} onClick={() => send('lock')}><Lock aria-hidden className="h-4 w-4" />Lock now</button>}
        {can.track && <button className="btn-secondary" disabled={busy} onClick={() => send('ring')}><BellRing aria-hidden className="h-4 w-4" />Ring</button>}
        {can.track && owner && <button className="btn-secondary" disabled={busy} onClick={() => setMsg('')}><MessageSquare aria-hidden className="h-4 w-4" />Lock-screen message</button>}
        {can.wipe && owner && <button className="btn-ghost text-error" disabled={busy} onClick={() => setWipe('')}><Trash2 aria-hidden className="h-4 w-4" />Wipe phone</button>}
      </div>
      <Modal open={msg !== null} onClose={() => setMsg(null)} title="Lock-screen message" footer={<><button className="btn-secondary" onClick={() => setMsg(null)}>Cancel</button><button className="btn-primary" disabled={busy || !msg?.trim()} onClick={() => send('message', { message: msg })}>Send</button></>}>
        <Field label="Message shown on the lock screen" hint="e.g. a phone number to call if found. Up to 200 characters." required>{(fid) => <textarea id={fid} rows={3} maxLength={200} className="input" value={msg ?? ''} onChange={(e) => setMsg(e.target.value)} />}</Field>
      </Modal>
      <Modal open={wipe !== null} onClose={() => setWipe(null)} title="Wipe this phone?" footer={<><button className="btn-secondary" onClick={() => setWipe(null)}>Cancel</button><button className="btn-primary bg-error hover:bg-error" disabled={busy || wipe?.trim() !== name} onClick={() => send('wipe', { confirm: wipe }, 'Wipe sent. The phone erases itself at its next check-in.')}>Wipe phone</button></>}>
        <div className="space-y-3 text-[13px]">
          <Notice tone="error">This erases everything on the phone and can't be undone. Tracking stops for good: the erased phone can't report its location. Use it when the phone won't be recovered.</Notice>
          <Field label={`Type ${name} to confirm`} required>{(fid) => <input id={fid} className="input" value={wipe ?? ''} onChange={(e) => setWipe(e.target.value)} autoComplete="off" />}</Field>
        </div>
      </Modal>
    </>
  )
}

export function PhoneDetail({ id }: { id: string }) {
  const { data, isLoading, error } = useApi<any>(`/api/devices/${id}`)
  const qc = useQueryClient()
  const nav = useNavigate()
  const { busy, run } = useMutate()
  const [tab, setTab] = useState<'activity' | 'commands' | 'enrollments'>('activity')
  const [link, setLink] = useState('')
  if (isLoading) return <Skeleton className="h-64" />
  if (error || !data) return <EmptyState title="Phone not found" action={<Link className="btn-secondary" to="/it-assets/phones">Back</Link>} />
  const d = data.device
  const refresh = () => qc.invalidateQueries()
  const name = d.asset_tag ?? d.serial ?? 'this phone'
  const verify = async () => { if (await run(() => api(`/api/devices/${id}/verify`, { body: { asset_id: link } }), 'Phone linked to the asset.')) refresh() }
  const retire = async () => { if (confirm('Retire this phone? It stops being managed and its secret is revoked. Wipe or reset it before giving it away.') && await run(() => api(`/api/devices/${id}/retire`, { method: 'POST' }), 'Phone retired.')) nav('/it-assets/phones') }
  const cancel = async (cid: string) => { if (await run(() => api(`/api/devices/commands/${cid}`, { method: 'DELETE' }), 'Command cancelled.')) refresh() }
  return (
    <>
      <button className="btn-ghost btn-sm mb-2" onClick={() => nav('/it-assets/phones')}><ArrowLeft aria-hidden className="h-4 w-4" />Managed phones</button>
      <PageHeader title={`${d.asset_tag ?? 'Unlinked phone'} · ${`${d.manufacturer ?? ''} ${d.model ?? ''}`.trim() || 'Phone'}`} description={`Serial ${d.serial ?? 'unknown'}${d.imei ? ` · IMEI ${d.imei}` : ''}`}
        actions={d.lost ? <Link className="btn-primary" to={`/it-assets/lost/${data.lost_report?.id}`}><Radar aria-hidden className="h-4 w-4" />Open lost report</Link> : undefined} />
      {d.state === 'Needs verification' && data.can.manage && (
        <div className="mb-4"><Card title="Verify this phone" description="Its serial number didn't match a registered phone. Link it to the right IT asset.">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Registered phone" className="min-w-[280px] flex-1">{(fid) => <Select id={fid} className="input" value={link} onChange={(e) => setLink(e.target.value)}><option value="">Choose…</option>{data.candidates.map((a: any) => <option key={a.id} value={a.id}>{a.asset_tag} · {a.make} {a.model} · {a.serial}{a.assigned_name ? ` · ${a.assigned_name}` : ''}</option>)}</Select>}</Field>
            <button className="btn-primary" disabled={busy || !link} onClick={verify}><CircleCheck aria-hidden className="h-4 w-4" />Link</button>
          </div>
          {!data.candidates.length && <p className="mt-2 text-[13px] text-ink-3">No unlinked phones in IT assets. <Link className="link" to="/it-assets/new">Add the phone</Link> first.</p>}
        </Card></div>
      )}
      {!d.device_owner && d.state === 'Enrolled' && <div className="mb-4"><Notice tone="blue">Added from the app, not fully managed: check-ins, Ring, Lock now (once the person allowed screen lock) and lost-phone location work. It is never wiped and can't show a lock-screen message — it may hold the person's own data.</Notice></div>}
      <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card title="Status">
          <DetailList items={[
            ['Management', d.lost ? <Badge key="l" tone="error">{d.tracking ? 'Lost · tracking' : 'Reported lost'}</Badge> : <StatusBadge key="s" status={d.state} />],
            ['Last check-in', d.last_seen_at ? `${ago(d.last_seen_at)} · ${dateTime(d.last_seen_at)}` : 'never'],
            ['Checks in every', `${data.checkin_minutes} minutes`], ['Battery', d.battery != null ? `${d.battery}%${d.charging ? ' (charging)' : ''}` : '—'],
            ['Network', d.network ?? '—'], ['Enrolled', date(d.enrolled_at)],
          ]} />
        </Card>
        <Card title="Phone">
          <DetailList items={[['Android', d.android_version ?? '—'], ['Vantora app', d.app_version ?? '—'], ['Management', d.device_owner ? 'Fully managed' : 'Added from the app'],
            ['Screen lock by IT', allowed(d.device_owner || d.can_lock)], ['Location if lost', allowed(d.can_locate)], ['Assigned to', d.assigned_name ?? '—'], ['Department', d.department ?? '—']]} />
        </Card>
        <Card title="Actions" description="The phone carries these out at its next check-in.">
          <CommandButtons id={id} can={data.can} name={name} owner={!!d.device_owner} onDone={refresh} />
          {data.can.manage && !d.lost && <button className="btn-ghost btn-sm mt-4 text-ink-3" disabled={busy} onClick={retire}>Retire phone</button>}
          <p className="mt-4 text-[12px] text-ink-3"><MapPin aria-hidden className="mr-1 inline h-3.5 w-3.5" />No location is collected for this phone unless it is reported lost and IT starts tracking.</p>
        </Card>
      </div>
      <Tabs label="Phone records" value={tab} onChange={setTab} tabs={[{ value: 'activity', label: 'Activity', count: data.events.length }, { value: 'commands', label: 'Commands', count: data.commands.length }, { value: 'enrollments', label: 'Enrollments', count: data.enrollments.length }]} />
      <div className="mt-4">
        {tab === 'activity' && <DataTable rows={data.events} rowKey="created_at" emptyTitle="No activity yet" columns={[
          { key: 'created_at', header: 'When', render: (r) => dateTime(r.created_at) }, { key: 'event', header: 'Event', className: 'font-medium' }, { key: 'actor', header: 'By', render: (r) => r.actor ?? 'Phone' }, { key: 'detail', header: 'Detail' },
        ]} />}
        {tab === 'commands' && <DataTable rows={data.commands} emptyTitle="No commands sent" columns={[
          { key: 'created_at', header: 'Sent', render: (r) => dateTime(r.created_at) }, { key: 'kind', header: 'Command', className: 'font-medium capitalize' }, { key: 'by_name', header: 'By' },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status === 'Done' ? 'Completed' : r.status === 'Delivered' ? 'In progress' : r.status} /> },
          { key: 'result', header: 'Result' },
          { key: 'x', header: '', sortable: false, render: (r) => r.status === 'Pending' && (data.can.manage || data.can.track) ? <button className="btn-ghost btn-sm" disabled={busy} onClick={() => cancel(r.id)}><X aria-hidden className="h-4 w-4" />Cancel</button> : null },
        ]} />}
        {tab === 'enrollments' && <DataTable rows={data.enrollments} rowKey="enrolled_at" columns={[
          { key: 'enrolled_at', header: 'Enrolled', render: (r) => dateTime(r.enrolled_at) }, { key: 'method', header: 'Method' }, { key: 'matched_by', header: 'Matched by' },
          { key: 'reset_detected', header: 'Reset detected', render: (r) => r.reset_detected ? <Badge tone="warning">Yes</Badge> : 'No' }, { key: 'ended_at', header: 'Ended', render: (r) => r.ended_at ? dateTime(r.ended_at) : <Badge tone="success">Current</Badge> },
        ]} />}
      </div>
    </>
  )
}

// ------------------------------------------------------------------ enrollment

export function EnrollPhone() {
  const { data, isLoading } = useApi<any>('/api/devices/enrollment')
  const { data: s } = useApi<any>('/api/devices/settings')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState<any>(null)
  const [made, setMade] = useState<any>(null)
  const [set, setSet] = useState<any>(null)
  useEffect(() => { if (data && !f) setF({ label: '', days: 7, server_url: data.server_url ?? `${location.protocol}//${location.host}` }) }, [data])
  useEffect(() => { if (s && !set) setSet({ ...s, block_factory_reset: !!s.block_factory_reset }) }, [s])
  if (isLoading || !f) return <Skeleton className="h-64" />
  const create = async () => { const r = await run(() => api<any>('/api/devices/enrollment', { body: { ...f, days: Number(f.days) } })); if (r) { setMade(r); qc.invalidateQueries({ queryKey: ['/api/devices/enrollment'] }) } }
  const revoke = async (id: string) => { if (await run(() => api(`/api/devices/enrollment/${id}`, { method: 'DELETE' }), 'Code revoked.')) qc.invalidateQueries() }
  const saveSettings = async () => { if (await run(() => api('/api/devices/settings', { method: 'PUT', body: { ...set, checkin_minutes: Number(set.checkin_minutes), lost_interval_seconds: Number(set.lost_interval_seconds), retention_days: Number(set.retention_days) } }), 'Phone settings saved.')) qc.invalidateQueries() }
  const local = /localhost|127\.0\.0\.1/.test(f.server_url)
  return (
    <>
      <PageHeader title="Enroll a phone" description="Company-owned phones only. The phone must be new or wiped (on the first welcome screen)." />
      {!data.app_available && <div className="mb-4"><Notice tone="warning">The Vantora app file isn't on this server, so set-up QR codes can't be made. For a phone that already has the Vantora app, use <Link className="link" to="/it-assets/phones">Add phone</Link> instead. To set up new or wiped phones as fully managed, build the app (mobile → build.bat).</Notice></div>}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="1. Create a QR code" description="Each code can enroll many phones until it expires.">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Server address phones use" required className="sm:col-span-2" hint="Phones must reach this address over the network. The Android emulator uses http://10.0.2.2:8080.">{(id) => <input id={id} className="input" value={f.server_url} onChange={(e) => setF({ ...f, server_url: e.target.value.trim() })} />}</Field>
            <Field label="Label">{(id) => <input id={id} className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. Sales phones, March batch" />}</Field>
            <Field label="Valid for (days)" required>{(id) => <input id={id} type="number" min={1} max={90} className="input" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} />}</Field>
          </div>
          {local && <div className="mt-3"><Notice tone="warning">“localhost” only works on this computer. Real phones need the address of the hosted or network Vantora.</Notice></div>}
          <div className="mt-4 flex justify-end"><button className="btn-primary" disabled={busy || !data.app_available || !f.server_url} onClick={create}><QrCode aria-hidden className="h-4 w-4" />Create QR code</button></div>
        </Card>
        <Card title="2. On the phone">
          <ol className="list-decimal space-y-2 pl-5 text-[13px] text-ink-body">
            <li>Start the new or wiped phone. On the first welcome screen, <b>tap the screen 6 times</b>.</li>
            <li>Connect to Wi-Fi when asked, then <b>scan the QR code</b>.</li>
            <li>Android downloads the Vantora app and shows that the phone belongs to your organisation. Accept.</li>
            <li>The phone enrolls by itself and appears in <Link className="link" to="/it-assets/phones">Managed phones</Link>. Phones whose serial matches a registered IT asset are linked automatically.</li>
          </ol>
          <p className="mt-3 text-[13px] text-ink-body"><b>A phone already in use with the Vantora app:</b> use <Link className="link" to="/it-assets/phones">Add phone</Link> on Managed phones. It links itself in the background the next time the person opens Vantora.</p>
          <p className="mt-3 text-[12px] text-ink-3">For testing on a phone without accounts: <code className="rounded bg-muted px-1">adb shell dpm set-device-owner co.vantora.app/.mdm.AdminReceiver</code>, then open the app and enter the server address and code.</p>
        </Card>
      </div>
      <div className="mt-4 grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
      <Card title="Enrollment codes" className="min-w-0">
        <DataTable rows={data.codes} emptyTitle="No codes yet" columns={[
          { key: 'label', header: 'Label', render: (r) => r.label ?? '—' }, { key: 'created_at', header: 'Created', render: (r) => `${date(r.created_at)} · ${r.created_by_name ?? ''}` },
          { key: 'expires_at', header: 'Expires', render: (r) => date(r.expires_at) }, { key: 'uses', header: 'Phones enrolled', align: 'right' },
          { key: 'state', header: 'Status', value: (r) => (r.revoked_at ? 'Revoked' : r.expires_at < data.now ? 'Expired' : 'Active'), render: (r) => <StatusBadge status={r.revoked_at ? 'Cancelled' : r.expires_at < data.now ? 'Closed' : 'Active'} /> },
          { key: 'x', header: '', sortable: false, render: (r) => !r.revoked_at && r.expires_at >= data.now ? <button className="btn-ghost btn-sm" disabled={busy} onClick={() => revoke(r.id)}>Revoke</button> : null },
        ]} />
      </Card>
      {set && (
        <Card title="Phone settings" className="min-w-0">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Check-in every (minutes)" required hint="15 is Android's minimum.">{(id) => <input id={id} type="number" min={15} max={240} className="input" value={set.checkin_minutes} onChange={(e) => setSet({ ...set, checkin_minutes: e.target.value })} />}</Field>
            <Field label="Lost mode: location every (seconds)" required>{(id) => <input id={id} type="number" min={30} max={900} className="input" value={set.lost_interval_seconds} onChange={(e) => setSet({ ...set, lost_interval_seconds: e.target.value })} />}</Field>
            <Field label="Keep location history (days)" required>{(id) => <input id={id} type="number" min={1} max={365} className="input" value={set.retention_days} onChange={(e) => setSet({ ...set, retention_days: e.target.value })} />}</Field>
            <Field label="Lost-phone lock-screen message" required className="sm:col-span-2" hint="{company} is replaced by your company name.">{(id) => <input id={id} maxLength={200} className="input" value={set.lost_message} onChange={(e) => setSet({ ...set, lost_message: e.target.value })} />}</Field>
            <Field label="IT support phone">{(id) => <input id={id} className="input" value={set.support_phone ?? ''} onChange={(e) => setSet({ ...set, support_phone: e.target.value })} />}</Field>
            <label className="flex items-center gap-2 text-[13px] sm:col-span-2"><input type="checkbox" checked={set.block_factory_reset} onChange={(e) => setSet({ ...set, block_factory_reset: e.target.checked })} />Block “Factory reset” in the phone's Settings (IT can still wipe remotely)</label>
          </div>
          <div className="mt-4 flex justify-end"><button className="btn-primary" disabled={busy} onClick={saveSettings}>Save settings</button></div>
        </Card>
      )}
      </div>
      <Modal open={!!made} onClose={() => setMade(null)} title="Scan this on the phone" wide>
        {made && <div className="flex flex-col items-center gap-3 text-center">
          <div className="rounded-2xl bg-white p-3" dangerouslySetInnerHTML={{ __html: made.qr_svg }} />
          <p className="text-[13px] text-ink-2">Valid until {dateTime(made.expires_at)}. This QR code is shown only now — print it or keep this window open while enrolling.</p>
          <details className="w-full text-left text-[12px]"><summary className="cursor-pointer text-ink-3">Code for manual entry</summary><code className="mt-2 block break-all rounded bg-muted p-2">{made.code}</code></details>
          <button className="btn-secondary" onClick={() => window.print()}>Print</button>
        </div>}
      </Modal>
    </>
  )
}

// ------------------------------------------------------------------ lost phones

export function LostPhones() {
  const [scope, setScope] = useState<'open' | 'all'>('open')
  const { data, isLoading } = useApi<any>(`/api/devices/lost${scope === 'all' ? '?status=all' : ''}`)
  const nav = useNavigate()
  const [report, setReport] = useState(false)
  const can = useCan()
  return (
    <>
      <PageHeader title="Lost phones" description="A phone is located only after it is reported lost and you start tracking it. Tracking stops when the report is closed."
        actions={(can('ops.devices', 'manage') || can('ops.devices_track', 'manage')) && <button className="btn-primary" onClick={() => setReport(true)}><ShieldAlert aria-hidden className="h-4 w-4" />Report a phone lost</button>} />
      <div className="mb-4"><Tabs label="Which reports" value={scope} onChange={setScope} tabs={[{ value: 'open', label: 'Open' }, { value: 'all', label: 'All' }]} /></div>
      <DataTable loading={isLoading} rows={data?.items} onRowClick={(r) => nav(`/it-assets/lost/${r.id}`)} searchKeys={['reference', 'asset_tag', 'assigned_name', 'last_place']} exportName="lost-phones"
        emptyTitle={scope === 'open' ? 'No phones reported lost' : 'No lost reports'} columns={[
          { key: 'reference', header: 'Report', className: 'font-medium' }, { key: 'asset_tag', header: 'Phone', render: (r) => <span>{r.asset_tag}<span className="block text-[12px] text-ink-3">{r.phone}</span></span> },
          { key: 'assigned_name', header: 'Assigned to' }, { key: 'reported_at', header: 'Reported', render: (r) => <span>{relative(r.reported_at)}<span className="block text-[12px] text-ink-3">by {r.reported_by_name}</span></span> },
          { key: 'last_place', header: 'Last known place' },
          { key: 'status', header: 'Status', render: (r) => r.status === 'Tracking' ? <Badge tone="error" icon={Radar}>Tracking</Badge> : <StatusBadge status={r.status === 'Reported' ? 'Waiting' : r.status === 'Found' ? 'Resolved' : r.status} /> },
          { key: 'last_location_at', header: 'Last position', render: (r) => r.status === 'Tracking' ? ago(r.last_location_at) : '—' },
          { key: 'device_id', header: 'Managed', render: (r) => r.device_id ? 'Yes' : <span className="text-ink-3">No</span> },
        ]} />
      <ReportLostModal open={report} onClose={() => setReport(false)} />
    </>
  )
}

function ReportLostModal({ open, onClose, assets }: { open: boolean; onClose: () => void; assets?: any[] }) {
  const { data } = useApi<any>(open && !assets ? '/api/it-assets' : null)
  const nav = useNavigate()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState<any>({ asset_id: '', lost_on: '', last_place: '', circumstances: '' })
  useEffect(() => { if (open) setF({ asset_id: assets?.length === 1 ? assets[0].id : '', lost_on: new Date().toISOString().slice(0, 10), last_place: '', circumstances: '' }) }, [open])
  const list = (assets ?? data?.items ?? []).filter((a: any) => ['Phone', 'Tablet'].includes(a.device_type) && a.status !== 'Lost')
  const save = async () => {
    const r = await run(() => api<any>('/api/devices/lost', { body: f }), 'Reported. IT will see it in Lost phones.')
    if (r) { qc.invalidateQueries(); onClose(); if (!assets) nav(`/it-assets/lost/${r.id}`) }
  }
  return (
    <Modal open={open} onClose={onClose} title="Report a lost phone" footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !f.asset_id} onClick={save}>Report lost</button></>}>
      <div className="space-y-4">
        <Field label="Phone" required>{(id) => <Select id={id} className="input" value={f.asset_id} onChange={(e) => setF({ ...f, asset_id: e.target.value })}><option value="">Choose…</option>{list.map((a: any) => <option key={a.id} value={a.id}>{a.asset_tag} · {a.make} {a.model}{a.assigned_name ? ` · ${a.assigned_name}` : ''}</option>)}</Select>}</Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Lost on">{(id) => <DateInput id={id} className="input" value={f.lost_on} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setF({ ...f, lost_on: e.target.value })} />}</Field>
          <Field label="Last known place">{(id) => <input id={id} className="input" value={f.last_place} onChange={(e) => setF({ ...f, last_place: e.target.value })} />}</Field>
        </div>
        <Field label="What happened">{(id) => <textarea id={id} rows={3} className="input" value={f.circumstances} onChange={(e) => setF({ ...f, circumstances: e.target.value })} />}</Field>
        <p className="text-[12px] text-ink-3">IT sees it in Lost phones. If the phone is managed by Vantora, IT can lock it and start locating it. Location is collected only until it's found or the report is closed.</p>
      </div>
    </Modal>
  )
}

export function LostPhone({ id }: { id: string }) {
  const { data, isLoading, error } = useApi<any>(`/api/devices/lost/${id}`)
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [track, setTrack] = useState<string | null>(null)
  const [close, setClose] = useState<any>(null)
  if (isLoading) return <Skeleton className="h-64" />
  if (error || !data) return <EmptyState title="Report not found" action={<Link className="btn-secondary" to="/it-assets/lost">Back</Link>} />
  const r = data.report
  const open = ['Reported', 'Tracking'].includes(r.status)
  const refresh = () => qc.invalidateQueries()
  const start = async () => { if (await run(() => api(`/api/devices/lost/${id}/track`, { body: { reason: track, lock: true } }), 'Tracking started. The phone locks and starts reporting at its next check-in.')) { setTrack(null); refresh() } }
  const finish = async () => { if (await run(() => api(`/api/devices/lost/${id}/close`, { body: close }), 'Report closed. Tracking has stopped.')) { setClose(null); refresh() } }
  const last = data.trail[0]
  return (
    <>
      <Link className="btn-ghost btn-sm mb-2" to="/it-assets/lost"><ArrowLeft aria-hidden className="h-4 w-4" />Lost phones</Link>
      <PageHeader title={`${r.reference} · ${r.asset_tag} ${r.phone}`} description={`Assigned to ${r.assigned_name ?? 'nobody'} · reported ${dateTime(r.reported_at)} by ${r.reported_by_name}`}
        actions={<>
          {r.status === 'Tracking' ? <Badge tone="error" icon={Radar}>Tracking</Badge> : <StatusBadge status={r.status === 'Reported' ? 'Waiting' : r.status} />}
          {open && data.can.track && r.status === 'Reported' && r.device_id && <button className="btn-primary" onClick={() => setTrack('')}><Crosshair aria-hidden className="h-4 w-4" />Start tracking</button>}
          {open && data.can.track && <button className="btn-secondary" onClick={() => setClose({ outcome: 'Found', note: '' })}>Close report</button>}
        </>} />
      {!r.device_id && <div className="mb-4"><Notice tone="warning">This phone isn't enrolled in Vantora, so it can't be located, locked or wiped from here.</Notice></div>}
      {r.status === 'Reported' && r.device_id && <div className="mb-4"><Notice tone="blue">Not being tracked. No location is collected until you start tracking.</Notice></div>}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          {r.status === 'Tracking' || data.trail.length ? (
            data.trail.length ? <TrackMap trail={data.trail} /> : (
              <div className="card flex h-[420px] flex-col items-center justify-center gap-2 p-6 text-center text-[13px] text-ink-2">
                <Radar aria-hidden className="h-8 w-8 animate-pulse text-primary" />
                <p className="font-medium text-ink-strong">Waiting for the phone</p>
                <p>It switches to lost mode at its next check-in (every {data.checkin_minutes} minutes, longer if the phone is off or out of signal), then reports every {data.lost_interval_seconds} seconds.</p>
              </div>
            )
          ) : <div className="card flex h-[420px] items-center justify-center p-6 text-[13px] text-ink-3"><MapPin aria-hidden className="mr-2 h-4 w-4" />No location — the phone isn't being tracked.</div>}
        </div>
        <div className="space-y-4">
          <Card title="Phone now">
            <DetailList items={[
              ['Last position', last ? `${relative(last.recorded_at)} · ±${Math.round(last.accuracy ?? 0)} m` : '—'],
              ['Coordinates', last ? <a key="c" className="link" href={`https://www.openstreetmap.org/?mlat=${last.lat}&mlon=${last.lng}#map=17/${last.lat}/${last.lng}`} target="_blank" rel="noreferrer">{last.lat.toFixed(5)}, {last.lng.toFixed(5)}</a> : '—'],
              ['Last check-in', ago(r.last_seen_at)], ['Battery', r.battery != null ? <span key="b" className="inline-flex items-center gap-1"><BatteryMedium aria-hidden className="h-4 w-4" />{r.battery}%{r.charging ? ' (charging)' : ''}</span> : '—'],
              ['Network', r.network ?? '—'], ['Positions recorded', num(data.trail.length)],
            ]} />
          </Card>
          {r.device_id && open && <Card title="Actions"><CommandButtons id={r.device_id} can={{ track: data.can.track, wipe: data.can.wipe, manage: false }} name={r.asset_tag} owner={!!r.device_owner} onDone={refresh} /></Card>}
          <Card title="Report">
            <DetailList items={[['Lost on', date(r.lost_on)], ['Last known place', r.last_place ?? '—'], ['What happened', r.circumstances ?? '—'],
              ['Tracking started', r.tracking_started_at ? `${dateTime(r.tracking_started_at)} by ${r.tracking_started_by_name}` : '—'], ['Reason', r.tracking_reason ?? '—'],
              ['Closed', r.closed_at ? `${dateTime(r.closed_at)} by ${r.closed_by_name} · ${r.status}${r.outcome ? ` — ${r.outcome}` : ''}` : '—']]} />
            <p className="mt-3 text-[12px] text-ink-3">Positions are deleted {data.retention_days} days after tracking stops.</p>
          </Card>
        </div>
      </div>
      {data.commands.length > 0 && <Card title="Commands" className="mt-4"><DataTable rows={data.commands} columns={[
        { key: 'created_at', header: 'Sent', render: (x) => dateTime(x.created_at) }, { key: 'kind', header: 'Command', className: 'capitalize font-medium' }, { key: 'by_name', header: 'By' },
        { key: 'status', header: 'Status', render: (x) => <StatusBadge status={x.status === 'Done' ? 'Completed' : x.status === 'Delivered' ? 'In progress' : x.status} /> }, { key: 'result', header: 'Result' },
      ]} /></Card>}
      <Modal open={track !== null} onClose={() => setTrack(null)} title="Start tracking this phone" footer={<><button className="btn-secondary" onClick={() => setTrack(null)}>Cancel</button><button className="btn-primary" disabled={busy || !track?.trim()} onClick={start}>Start tracking</button></>}>
        <div className="space-y-3 text-[13px]">
          <p>The phone will lock, show “{data.lost_message}” on its lock screen and a lost-mode notice, and report its location every {data.lost_interval_seconds} seconds until you close this report. {r.assigned_name ? `${r.assigned_name} is notified.` : ''}</p>
          <Field label="Reason (recorded in the audit log)" required>{(fid) => <textarea id={fid} rows={2} className="input" value={track ?? ''} onChange={(e) => setTrack(e.target.value)} placeholder="e.g. Employee reported it lost on a bus" />}</Field>
        </div>
      </Modal>
      <Modal open={!!close} onClose={() => setClose(null)} title="Close lost report" footer={<><button className="btn-secondary" onClick={() => setClose(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={finish}>Close report</button></>}>
        {close && <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2">{['Found', 'Not recovered'].map((o) => <button key={o} type="button" aria-pressed={close.outcome === o} onClick={() => setClose({ ...close, outcome: o })} className={`cursor-pointer rounded-xl border px-3 py-2.5 text-[13px] ${close.outcome === o ? 'border-primary bg-primary-tint font-medium' : 'border-line'}`}>{o}</button>)}</div>
          <Field label="Note">{(fid) => <input id={fid} className="input" value={close.note} onChange={(e) => setClose({ ...close, note: e.target.value })} />}</Field>
          <p className="text-[12px] text-ink-3">Tracking stops; the phone leaves lost mode at its next check-in.{close.outcome === 'Not recovered' ? ' Consider wiping it first if it still checks in.' : ''}</p>
        </div>}
      </Modal>
    </>
  )
}

/** Employee: My Assets with "Report lost" on phones. */
export function MyAssetsWithLost() {
  const { data, isLoading } = useApi<any>('/api/my-assets')
  const [rep, setRep] = useState<any>(null)
  return (
    <>
      <PageHeader title="My assets" description="Company devices assigned to you. Lost a company phone? Report it here straight away." />
      <DataTable loading={isLoading} rows={data?.items} emptyTitle="No devices assigned to you" columns={[
        { key: 'asset_tag', header: 'Asset tag', className: 'font-medium' }, { key: 'device_type', header: 'Type' },
        { key: 'device', header: 'Device', render: (r) => `${r.make} ${r.model}` }, { key: 'serial', header: 'Serial number' },
        { key: 'status', header: 'Status', render: (r) => r.lost_report ? <Badge tone="error">{r.lost_report.split('|')[1] === 'Tracking' ? 'Lost · IT is locating it' : 'Reported lost'}</Badge> : <StatusBadge status={r.status} /> },
        { key: 'managed', header: 'Managed', render: (r) => (['Phone', 'Tablet'].includes(r.device_type) ? (r.managed ? 'Yes' : 'No') : '—') },
        { key: 'warranty_end', header: 'Warranty end', render: (r) => date(r.warranty_end) },
        { key: 'x', header: '', sortable: false, render: (r) => ['Phone', 'Tablet'].includes(r.device_type) && !r.lost_report ? <button className="btn-secondary btn-sm" onClick={() => setRep(r)}><ShieldAlert aria-hidden className="h-4 w-4" />Report lost</button> : null },
      ]} />
      <p className="mt-3 text-[12px] text-ink-3">Vantora doesn't track your phone's location. If you report it lost, IT may locate it until it is found; you'll be told when that starts and stops.</p>
      <ReportLostModal open={!!rep} onClose={() => setRep(null)} assets={rep ? [rep] : []} />
    </>
  )
}
