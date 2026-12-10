// Kitchen portal — Phase 1: dashboard, kitchen staff and roles, kitchen settings.
// Everything shown here is read from and saved to the server; the server checks kit.* permissions.
import { M365Settings } from '@/features/kitchen/lunch'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarDays, ChefHat, Clock, MapPin, Percent, Plus, Settings2, UserRoundPlus, Users, Utensils, X } from 'lucide-react'
import { api, qs } from '@/shared/lib/api'
import { ChartCard, ChartGrid } from '@/shared/components/charts'
import {
  Badge, Card, EmptyState, Field, Modal, Notice, PageHeader, PillSelect, Skeleton, StatCard, StatGrid, Tabs, useApi, useMutate,
} from '@/shared/components/ui'
import { UserAvatar } from '@/shared/components/avatar'
import { date, dateTime, num, relative, todayISO } from '@/shared/lib/format'
import { DateInput, TimeInput } from '@/shared/components/pickers'
import { ForYouCard } from '@/shared/components/for-you'

// ------------------------------------------------------------------ dashboard

export function KitchenDashboard() {
  const [from, setFrom] = useState(todayISO().slice(0, 8) + '01')
  const [to, setTo] = useState(todayISO())
  const [dept, setDept] = useState('')
  const { data, isLoading } = useApi<any>(`/api/kitchen/dashboard${qs({ from, to, department: dept })}`)
  const c = data?.cards ?? {}
  const depts = [{ value: '', label: 'All departments' }, ...(data?.departments ?? []).map((d: any) => ({ value: d.id, label: d.name }))]
  return (
    <>
      <PageHeader title={data?.kitchen_name ?? 'Kitchen'} description="Meals served come from daily meal marking. Menus, registration, inventory and purchasing arrive in later phases."
        actions={<>
          {data?.can?.mark && <Link className="btn-primary" to="/meal-marking/daily"><ChefHat aria-hidden className="h-4 w-4" />Mark today's meals</Link>}
        </>} />
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <Field label="From" optional={false}>{(id) => <DateInput id={id} className="input w-auto" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} />}</Field>
        <Field label="To" optional={false}>{(id) => <DateInput id={id} className="input w-auto" value={to} max={todayISO()} onChange={(e) => e.target.value && setTo(e.target.value)} />}</Field>
        <PillSelect label="Department" value={dept} options={depts} onChange={setDept} align="left" />
      </div>
      <StatGrid>
        <StatCard label="Meals today" value={num(c.today)} icon={Utensils} rows={[['Yesterday', num(c.yesterday)], ['Expected today', c.expected_today ? num(c.expected_today) : 'Not set']]} />
        <StatCard label="Meals in period" value={num(c.period)} icon={CalendarDays} period="day" trend={(data?.per_day ?? []).map((d: any) => d.value)} rows={[['This week', num(c.week)], ['This month', num(c.month)]]} />
        <StatCard label="Average per serving day" value={c.average_per_day ? num(c.average_per_day) : '—'} icon={ChefHat} rows={[['Serving days', num(c.serving_days)]]} />
        <StatCard label="Participation" value={c.eligible ? `${c.participation}%` : '—'} icon={Percent} rows={[['People who ate', num(c.eaters)], ['Eligible', num(c.eligible)]]} />
      </StatGrid>
      <div className="mb-6 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <ForYouCard />
        <ChartCard title="Meals per day" description={`${date(data?.period?.from)} – ${date(data?.period?.to)}`} data={(data?.per_day ?? []).map((d: any) => ({ name: d.name.slice(5), value: d.value }))} kind="line" loading={isLoading} />
        <ChartCard title="Meals by department" description="In the period" data={data?.by_department} kind="hbar" loading={isLoading} />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Meal service" description="From kitchen settings" actions={data?.can?.settings && <Link className="link text-[13px]" to="/kitchen/settings">Settings</Link>}>
          {isLoading ? <Skeleton className="h-24" /> : (data?.meal_types?.length ? (
            <ul className="space-y-2">{data.meal_types.map((m: any) => <li key={m.id} className="flex items-center justify-between text-[13px]"><span className="font-medium text-ink-strong">{m.name}</span><span className="text-ink-2">{m.starts_at}–{m.ends_at}{m.expected_qty ? ` · ${num(m.expected_qty)} expected` : ''}</span></li>)}</ul>
          ) : <p className="text-[13px] text-ink-3">No meal types yet. {data?.can?.settings ? 'Add breakfast, lunch and others in Kitchen settings.' : ''}</p>)}
          <div className="mt-4 flex gap-4 border-t border-line pt-3 text-[13px] text-ink-2">
            <span className="flex items-center gap-1.5"><MapPin aria-hidden className="h-4 w-4" />{num(c.locations)} location(s)</span>
            <span className="flex items-center gap-1.5"><Users aria-hidden className="h-4 w-4" />{num(c.staff)} kitchen staff</span>
          </div>
        </Card>
        <Card title="Latest meals marked">
          {isLoading ? <Skeleton className="h-24" /> : (data?.recent?.length ? (
            <ul className="space-y-2.5">{data.recent.map((r: any, i: number) => (
              <li key={i} className="flex items-center gap-3 text-[13px]"><UserAvatar name={r.name} avatar={r.avatar} size={28} />
                <span className="min-w-0 flex-1"><span className="block truncate font-medium text-ink-strong">{r.name}</span><span className="text-[12px] text-ink-3">{r.department ?? 'No department'} · {date(r.meal_date)}</span></span>
                <span className="text-[12px] text-ink-3" title={dateTime(r.created_at)}>{relative(r.created_at)}</span></li>
            ))}</ul>
          ) : <p className="text-[13px] text-ink-3">No meals marked yet.</p>)}
        </Card>
      </div>
    </>
  )
}

// ------------------------------------------------------------------ staff

export function KitchenStaff() {
  const { data, isLoading } = useApi<any>('/api/kitchen/staff')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [adding, setAdding] = useState<string | null>(null)
  const remove = async (role: any, m: any) => {
    if (!confirm(`Remove ${m.name} from ${role.name}?`)) return
    if (await run(() => api(`/api/kitchen/staff/${m.id}/${role.key}`, { method: 'DELETE' }), `${m.name} removed from ${role.name}.`)) qc.invalidateQueries()
  }
  return (
    <>
      <PageHeader title="Kitchen staff" description="Kitchen roles are permission groups. Adding someone to a role gives them that role's access straight away; it's recorded in the audit log." />
      {isLoading ? <Skeleton className="h-64" /> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {(data?.roles ?? []).map((r: any) => (
            <Card key={r.key} title={r.name} description={r.description} actions={data.can_manage && <button className="btn-secondary btn-sm" onClick={() => setAdding(r.key)}><UserRoundPlus aria-hidden className="h-4 w-4" />Add</button>}>
              <div className="mb-3 flex flex-wrap gap-1.5">{r.permissions.map((p: string) => <Badge key={p}>{p}</Badge>)}</div>
              {r.members.length ? (
                <ul className="divide-y divide-line">
                  {r.members.map((m: any) => (
                    <li key={m.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                      <UserAvatar id={m.id} name={m.name} avatar={m.avatar} size={30} />
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium text-ink-strong">{m.name}</span><span className="text-[12px] text-ink-3">{[m.job_title, m.department].filter(Boolean).join(' · ') || m.email}</span></span>
                      {m.status !== 'active' && <Badge tone="warning">{m.status}</Badge>}
                      {data.can_manage && <button className="btn-ghost btn-sm" aria-label={`Remove ${m.name}`} title="Remove from role" disabled={busy} onClick={() => remove(r, m)}><X aria-hidden className="h-4 w-4" /></button>}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-[13px] text-ink-3">Nobody in this role yet.</p>}
            </Card>
          ))}
        </div>
      )}
      {adding && <AddStaff role={data.roles.find((r: any) => r.key === adding)} people={data.people} onClose={() => setAdding(null)} />}
    </>
  )
}

function AddStaff({ role, people, onClose }: { role: any; people: any[]; onClose: () => void }) {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [q, setQ] = useState('')
  const inRole = new Set(role.members.map((m: any) => m.id))
  const list = people.filter((p) => !inRole.has(p.id) && (!q || `${p.name} ${p.email} ${p.department ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  const add = async (p: any) => { if (await run(() => api('/api/kitchen/staff', { body: { user_id: p.id, role: role.key } }), `${p.name} is now ${role.name}.`)) { qc.invalidateQueries(); onClose() } }
  return (
    <Modal open onClose={onClose} title={`Add to ${role.name}`}>
      <input aria-label="Search people" autoFocus className="input mb-3" placeholder="Search name, email or department…" value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="max-h-80 space-y-1 overflow-y-auto">
        {list.map((p) => (
          <li key={p.id}><button disabled={busy} onClick={() => add(p)} className="flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left text-[13px] hover:bg-muted">
            <UserAvatar id={p.id} name={p.name} avatar={p.avatar} size={28} /><span className="flex-1"><b className="font-medium text-ink-strong">{p.name}</b><span className="block text-ink-3">{p.department ?? p.email}</span></span><Plus aria-hidden className="h-4 w-4 text-primary" />
          </button></li>
        ))}
        {!list.length && <li className="px-3 py-6 text-center text-[13px] text-ink-3">No one matches.</li>}
      </ul>
    </Modal>
  )
}

// ------------------------------------------------------------------ settings

export function KitchenSettings() {
  const { data, isLoading } = useApi<any>('/api/kitchen/settings')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [tab, setTab] = useState<'general' | 'meals' | 'locations' | 'm365'>('general')
  const [f, setF] = useState<any>(null)
  const [mt, setMt] = useState<any>(null)
  const [loc, setLoc] = useState<any>(null)
  useEffect(() => { if (data?.settings && !f) setF({ ...data.settings, allow_walk_ins: !!data.settings.allow_walk_ins }) }, [data])
  if (isLoading || !f) return <Skeleton className="h-64" />
  const can = data.can_manage
  const saveGeneral = async () => { if (await run(() => api('/api/kitchen/settings', { method: 'PUT', body: { ...f, max_meals_per_day: Number(f.max_meals_per_day) } }), 'Kitchen settings saved.')) qc.invalidateQueries() }
  const toggleDept = (id: string) => setF({ ...f, eligible_departments: f.eligible_departments.includes(id) ? f.eligible_departments.filter((x: string) => x !== id) : [...f.eligible_departments, id] })
  const saveType = async () => {
    const body = { ...mt, expected_qty: Number(mt.expected_qty) || 0 }
    if (await run(() => (mt.id ? api(`/api/kitchen/meal-types/${mt.id}`, { method: 'PUT', body }) : api('/api/kitchen/meal-types', { body })), 'Meal type saved.')) { qc.invalidateQueries(); setMt(null) }
  }
  const saveLoc = async () => {
    if (await run(() => (loc.id ? api(`/api/kitchen/locations/${loc.id}`, { method: 'PUT', body: loc }) : api('/api/kitchen/locations', { body: loc })), 'Location saved.')) { qc.invalidateQueries(); setLoc(null) }
  }
  return (
    <>
      <PageHeader title="Kitchen settings" description={data.settings.updated_at ? `Last changed ${dateTime(data.settings.updated_at)}${data.settings.updated_by ? ` by ${data.settings.updated_by}` : ''}.` : 'Not saved yet — these are the defaults.'} />
      {!can && <div className="mb-4"><Notice tone="blue">You can view these settings. Kitchen Managers can change them.</Notice></div>}
      <div className="mb-4"><Tabs label="Settings sections" value={tab} onChange={setTab} tabs={[
        { value: 'general', label: 'Meal policies' }, { value: 'meals', label: 'Meal types', count: data.meal_types.length }, { value: 'locations', label: 'Locations', count: data.locations.length }, { value: 'm365', label: 'Microsoft 365' },
      ]} /></div>
      {tab === 'general' && (
        <Card className="max-w-3xl">
          <fieldset disabled={!can} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Kitchen name" required className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.kitchen_name} onChange={(e) => setF({ ...f, kitchen_name: e.target.value })} />}</Field>
            <Field label="Registration cut-off" required hint="Lunch orders for today close at this time (the kitchen can still order on someone’s behalf).">{(id) => <TimeInput id={id} className="input" value={f.registration_cutoff} onChange={(e) => setF({ ...f, registration_cutoff: e.target.value })} />}</Field>
            <Field label="Meals per person per day" required>{(id) => <input id={id} type="number" min={1} max={5} className="input" value={f.max_meals_per_day} onChange={(e) => setF({ ...f, max_meals_per_day: e.target.value })} />}</Field>
            <label className="flex items-center gap-2 text-[13px] sm:col-span-2"><input type="checkbox" checked={f.allow_walk_ins} onChange={(e) => setF({ ...f, allow_walk_ins: e.target.checked })} />Allow walk-ins (people who didn't register can still be served)</label>
            <div className="sm:col-span-2">
              <p className="mb-1 text-[13px] font-medium text-ink-strong">Eligible departments</p>
              <p className="mb-2 text-[12px] text-ink-3">None selected = everyone. Used for participation on the dashboard.</p>
              <div className="flex flex-wrap gap-2">
                {data.departments.map((d: any) => {
                  const on = f.eligible_departments.includes(d.id)
                  return <button key={d.id} type="button" aria-pressed={on} onClick={() => toggleDept(d.id)} className={`cursor-pointer rounded-xl border px-3 py-1.5 text-[13px] transition disabled:cursor-not-allowed ${on ? 'border-primary bg-primary-tint text-ink-strong' : 'border-line bg-surface hover:border-primary/60'}`}>{d.name}</button>
                })}
              </div>
            </div>
          </fieldset>
          {can && <div className="mt-6 flex justify-end border-t border-line pt-4"><button className="btn-primary" disabled={busy || !f.kitchen_name.trim()} onClick={saveGeneral}><Settings2 aria-hidden className="h-4 w-4" />Save settings</button></div>}
        </Card>
      )}
      {tab === 'm365' && <div className="max-w-3xl"><M365Settings /></div>}
      {tab === 'meals' && (
        <Card title="Meal types" description="Service times and how many meals you normally prepare." actions={can && <button className="btn-primary btn-sm" onClick={() => setMt({ name: '', starts_at: '12:00', ends_at: '14:00', expected_qty: '', sort: data.meal_types.length })}><Plus aria-hidden className="h-4 w-4" />Add meal type</button>}>
          {data.meal_types.length ? (
            <ul className="divide-y divide-line">{data.meal_types.map((m: any) => (
              <li key={m.id} className="flex items-center gap-3 py-3 text-[13px]">
                <Clock aria-hidden className="h-4 w-4 text-primary" />
                <span className="flex-1"><b className="font-medium text-ink-strong">{m.name}</b><span className="block text-ink-3">{m.starts_at}–{m.ends_at}{m.expected_qty ? ` · ${num(m.expected_qty)} expected` : ''}</span></span>
                {!m.active && <Badge>Inactive</Badge>}
                {can && <button className="btn-ghost btn-sm" onClick={() => setMt({ ...m, active: !!m.active })}>Edit</button>}
              </li>
            ))}</ul>
          ) : <EmptyState title="No meal types yet" text="Add breakfast, lunch, supper or others." />}
        </Card>
      )}
      {tab === 'locations' && (
        <Card title="Kitchen locations" description="Canteens or serving points." actions={can && <button className="btn-primary btn-sm" onClick={() => setLoc({ name: '', description: '' })}><Plus aria-hidden className="h-4 w-4" />Add location</button>}>
          {data.locations.length ? (
            <ul className="divide-y divide-line">{data.locations.map((l: any) => (
              <li key={l.id} className="flex items-center gap-3 py-3 text-[13px]">
                <MapPin aria-hidden className="h-4 w-4 text-primary" />
                <span className="flex-1"><b className="font-medium text-ink-strong">{l.name}</b>{l.description && <span className="block text-ink-3">{l.description}</span>}</span>
                {!l.active && <Badge>Inactive</Badge>}
                {can && <button className="btn-ghost btn-sm" onClick={() => setLoc({ ...l, active: !!l.active })}>Edit</button>}
              </li>
            ))}</ul>
          ) : <EmptyState title="No locations yet" />}
        </Card>
      )}
      <Modal open={!!mt} onClose={() => setMt(null)} title={mt?.id ? `Edit ${mt.name}` : 'Add meal type'} footer={<><button className="btn-secondary" onClick={() => setMt(null)}>Cancel</button><button className="btn-primary" disabled={busy || !mt?.name?.trim()} onClick={saveType}>Save</button></>}>
        {mt && <div className="grid grid-cols-2 gap-4">
          <Field label="Name" required className="col-span-2">{(id) => <input id={id} className="input" value={mt.name} onChange={(e) => setMt({ ...mt, name: e.target.value })} placeholder="e.g. Lunch" />}</Field>
          <Field label="Starts" required>{(id) => <TimeInput id={id} className="input" value={mt.starts_at} onChange={(e) => setMt({ ...mt, starts_at: e.target.value })} />}</Field>
          <Field label="Ends" required>{(id) => <TimeInput id={id} className="input" value={mt.ends_at} onChange={(e) => setMt({ ...mt, ends_at: e.target.value })} />}</Field>
          <Field label="Expected meals" className="col-span-2">{(id) => <input id={id} inputMode="numeric" className="input" value={mt.expected_qty} onChange={(e) => setMt({ ...mt, expected_qty: e.target.value.replace(/\D/g, '') })} />}</Field>
          {mt.id && <label className="col-span-2 flex items-center gap-2 text-[13px]"><input type="checkbox" checked={mt.active} onChange={(e) => setMt({ ...mt, active: e.target.checked })} />Active</label>}
        </div>}
      </Modal>
      <Modal open={!!loc} onClose={() => setLoc(null)} title={loc?.id ? `Edit ${loc.name}` : 'Add location'} footer={<><button className="btn-secondary" onClick={() => setLoc(null)}>Cancel</button><button className="btn-primary" disabled={busy || !loc?.name?.trim()} onClick={saveLoc}>Save</button></>}>
        {loc && <div className="space-y-4">
          <Field label="Name" required>{(id) => <input id={id} className="input" value={loc.name} onChange={(e) => setLoc({ ...loc, name: e.target.value })} placeholder="e.g. Head office canteen" />}</Field>
          <Field label="Description">{(id) => <input id={id} className="input" value={loc.description} onChange={(e) => setLoc({ ...loc, description: e.target.value })} />}</Field>
          {loc.id && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={loc.active} onChange={(e) => setLoc({ ...loc, active: e.target.checked })} />Active</label>}
        </div>}
      </Modal>
    </>
  )
}
