import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, Building2, CheckCircle2, Clock, KeyRound, Mail, Plus, Puzzle, ShieldCheck, Trash2, UserCheck, UserPlus, Users as UsersIcon } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { ChartCard, ChartGrid } from '@/shared/components/charts'
import { DeleteUsersDialog } from '@/shared/components/delete-users'
import { DepartmentSettings, WifiCard } from '@/features/admin/dept-wifi'
import { Badge, Card, DataTable, DetailList, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, StatCard, StatGrid, StatusBadge, Tabs, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { PasswordRules, pwRules } from '@/shared/components/auth-pages'
import { date, dateTime, num, relative, roleLabel } from '@/shared/lib/format'
import { useMe } from '@/app/session'
import { UserTable, UserRowT } from '@/shared/components/user-table'
import { UserAvatar } from '@/shared/components/avatar'
import { UserAppCodeButton } from '@/shared/components/app-code'
import { DateInput, Select } from '@/shared/components/pickers'

const ROLES = [
  { value: 'employee', label: 'Employee', hint: 'Employee portal. Extra features come from groups.' },
  { value: 'finance', label: 'Finance', hint: 'Finance portal as home. Add to Finance Team for access.' },
  { value: 'garage', label: 'Garage', hint: 'Garage portal only. Never sees finance, requests or admin.' },
  { value: 'company_admin', label: 'Company Admin', hint: 'Full access to this Company Admin site.' },
]
const PORTAL_LABEL: Record<string, string> = { employee: 'Employee', finance: 'Finance', garage: 'Garage' }
const ACTION_LABEL: Record<string, string> = { view: 'View', create: 'Create', edit: 'Edit', submit: 'Submit', approve: 'Approve', verify: 'Verify', manage: 'Manage' }

export function Dashboard() {
  const me = useMe()
  const { data, isLoading } = useApi<any>('/api/admin/summary')
  const nav = useNavigate()
  const c = data?.cards ?? {}
  return (
    <>
      <PageHeader hero title={`Welcome back, ${me.user.name.split(' ')[0]}`} description="Users, groups and what each person can access — all in one place." actions={<Link to="/admin/users/invite" className="btn-primary"><UserPlus aria-hidden className="h-4 w-4" />Invite user</Link>} />
      <StatGrid>
        <StatCard label="Total users" value={num(c.total)} icon={UsersIcon} hint="In your company" onClick={() => nav('/admin/users')} />
        <StatCard label="Active" to="/admin/users" value={num(c.active)} icon={UserCheck} tone="success" />
        <StatCard label="Waiting to set a password" to="/admin/users" value={num(c.invited)} icon={Mail} tone="warning" />
        <StatCard label="Enabled modules" value={num(c.modules)} icon={Puzzle} onClick={() => nav('/admin/modules')} />
      </StatGrid>
      <div className="mb-6 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <ForYouCard />
        <ChartCard title="People" description="Where your users work" panelLabel="Users by department" data={data?.by_department} kind="hbar" loading={isLoading} />
      </div>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="Recent admin activity" pad={false}>
          {isLoading ? <div className="p-5"><Skeleton className="h-24" /></div> : (data?.recent ?? []).length === 0 ? <EmptyState title="No activity yet" /> : (
            <ul className="divide-y divide-line">{data.recent.map((r: any, i: number) => (
              <li key={i} className="flex items-center justify-between gap-3 px-5 py-3"><span className="min-w-0"><span className="block font-medium">{r.action}</span><span className="block truncate text-xs text-ink-2">{r.actor ?? 'System'}{r.target ? ` · ${r.target}` : ''}</span></span><span className="shrink-0 text-xs text-ink-2">{relative(r.time)}</span></li>
            ))}</ul>
          )}
        </Card>
        <Card title="Guest access expiring soon" pad={false} actions={<Link className="link text-[13px]" to="/admin/users/guests">All guests</Link>}>
          {(data?.expiring_guests ?? []).length === 0 ? <EmptyState title="No active guests" /> : (
            <ul className="divide-y divide-line">{data.expiring_guests.map((g: any) => (
              <li key={g.email} className="flex items-center justify-between px-5 py-3"><span><span className="block font-medium">{g.name}</span><span className="text-xs text-ink-2">{g.email}</span></span><Badge tone="warning" icon={Clock}>Ends {relative(g.expires)}</Badge></li>
            ))}</ul>
          )}
        </Card>
      </div>
    </>
  )
}

export function Users({ guests }: { guests: boolean }) {
  const { data, isLoading, error, refetch } = useApi<any>(`/api/admin/users?${guests ? 'guests=true' : ''}`)
  const nav = useNavigate()
  const me = useMe()
  const snack = useSnack()
  const qc = useQueryClient()
  const canManage = !!me.permissions['adm.users']?.includes('manage')
  const rows: UserRowT[] = (data?.items ?? []).map((u: any) => ({
    id: u.id, name: u.name, email: u.email, role: roleLabel(u.role), status: u.status, department: u.department,
    sub: [u.job_title, u.department].filter(Boolean).join(' · ') || null, created_at: u.created_at, last_active: u.last_active,
    avatar: u.avatar, is_head: u.is_head, guest_expires_at: u.guest_expires_at,
  }))
  const [deleting, setDeleting] = useState<string[] | null>(null)
  const access = async (r: UserRowT, on: boolean) => {
    try {
      await api(`/api/admin/users/${r.id}/status`, { body: { status: on ? 'active' : 'suspended' } })
      snack({ tone: 'success', message: on ? `${r.name} can sign in again.` : `${r.name} is suspended and signed out.` })
      qc.invalidateQueries({ queryKey: [`/api/admin/users?${guests ? 'guests=true' : ''}`] })
    } catch (e: any) { snack({ tone: 'error', message: e.message }) }
  }
  return (
    <>
      <PageHeader title={guests ? 'Guests' : 'Users'} description={guests ? 'Guests have time-limited access that ends automatically on the expiry date.' : 'Everyone in your company. Open someone to manage their access, groups and password.'} />
      <UserTable title={guests ? 'Guest details' : 'User details'} rows={rows} loading={isLoading} error={error} onRetry={refetch}
        onView={(r) => nav(`/admin/users/${r.id}`)} onEdit={(r) => nav(`/admin/users/${r.id}`)}
        onAccess={canManage ? access : undefined} canAccess={(r) => r.id !== me.user.id}
        onDelete={canManage ? (rs) => setDeleting(rs.map((r) => r.id)) : undefined}
        extra={guests ? { header: 'Access ends', render: (r: any) => <span className={new Date(r.guest_expires_at) < new Date() ? 'text-error' : ''}>{date(r.guest_expires_at)}</span> } : undefined}
        actions={<Link to="/admin/users/invite" className="btn-primary btn-sm"><UserPlus aria-hidden className="h-4 w-4" />{guests ? 'Add guest' : 'Add user'}</Link>}
        emptyText={guests ? 'No guests yet.' : 'Invite your first colleague.'} />
      <DeleteUsersDialog ids={deleting} base="/api/admin/users" onClose={() => setDeleting(null)}
        onDone={(n) => { setDeleting(null); snack({ tone: 'success', message: `${n} user${n === 1 ? '' : 's'} deleted.` }); qc.invalidateQueries() }} />
    </>
  )
}

function GroupPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const { data } = useApi<any>('/api/admin/groups')
  return (
    <fieldset>
      <legend className="label">Groups <span className="font-normal text-ink-3">(features come from groups)</span></legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(data?.items ?? []).map((g: any) => (
          <label key={g.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${value.includes(g.id) ? 'border-primary bg-primary-tint' : 'border-line hover:bg-muted'}`}>
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={value.includes(g.id)} onChange={(e) => onChange(e.target.checked ? [...value, g.id] : value.filter((x) => x !== g.id))} />
            <span><span className="block font-medium">{g.name}{g.is_guest && <Badge tone="warning"> Guest</Badge>}</span><span className="block text-xs text-ink-2">{g.description}</span></span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

export function InviteUser() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const snack = useSnack()
  const { data: settings } = useApi<any>('/api/admin/settings')
  const { data: depts } = useApi<any>('/api/admin/departments')
  const [f, setF] = useState({ name: '', email: '', employee_number: '', department_id: '', job_title: '', role: 'employee', guest_expires_at: '', delivery: 'email', temp_password: '' })
  const [groups, setGroups] = useState<string[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }))
  const domain = settings?.email_domain
  const submit = async () => {
    const e: Record<string, string> = {}
    if (!f.name.trim()) e.name = 'Enter the full name.'
    if (!f.email.trim()) e.email = 'Enter the company email.'
    else if (domain && !f.email.trim().toLowerCase().endsWith('@' + domain)) e.email = `Use a company email ending in @${domain}.`
    if (f.delivery === 'password' && !pwRules.every((r) => r.test(f.temp_password))) e.temp_password = 'The temporary password does not meet the rules.'
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true)
    try {
      const r = await api<any>('/api/admin/users', { body: { ...f, group_ids: groups } })
      snack({ tone: 'success', message: f.delivery === 'email' ? `Invitation sent to ${f.email}. They'll set their own password from the email.` : `${f.name} can now sign in with the temporary password and must change it.` })
      qc.invalidateQueries()
      nav(`/admin/users/${r.id}`)
    } catch (err) {
      snack({ tone: 'error', message: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <PageHeader title="Invite user" description="Users sign in with their company email. Choose how they get their first password." />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <Card title="Person" className="xl:row-span-2">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Full name" required error={errors.name}>{(id) => <input id={id} className="input" value={f.name} onChange={(e) => set('name', e.target.value)} />}</Field>
            <Field label="Company email" required error={errors.email} hint={domain ? `Must end in @${domain}` : undefined}>{(id) => <input id={id} type="email" className="input" value={f.email} onChange={(e) => set('email', e.target.value)} placeholder={domain ? `name@${domain}` : ''} />}</Field>
            <Field label="Employee number">{(id) => <input id={id} className="input" value={f.employee_number} onChange={(e) => set('employee_number', e.target.value)} />}</Field>
            <Field label="Job title">{(id) => <input id={id} className="input" value={f.job_title} onChange={(e) => set('job_title', e.target.value)} />}</Field>
            <Field label="Department">{(id) => <Select id={id} className="input" value={f.department_id} onChange={(e) => set('department_id', e.target.value)}><option value="">None</option>{depts?.items.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>}</Field>
            <Field label="Role" required hint={ROLES.find((r) => r.value === f.role)?.hint}>{(id) => <Select id={id} className="input" value={f.role} onChange={(e) => set('role', e.target.value)}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>}</Field>
            <Field label="Guest access ends" hint="Set for guests. Access stops automatically after this date.">{(id) => <DateInput id={id} className="input" value={f.guest_expires_at} onChange={(e) => set('guest_expires_at', e.target.value)} />}</Field>
          </div>
        </Card>
        <Card title="Access"><GroupPicker value={groups} onChange={setGroups} /></Card>
        <Card title="First password">
          <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <legend className="sr-only">How the user gets a password</legend>
            {[
              { v: 'email', t: 'Email a set-password link', d: 'Recommended. The user receives a single-use link valid for 24 hours and chooses their own password.' },
              { v: 'password', t: 'Set a temporary password', d: 'You give the user a password. They must change it the first time they sign in.' },
            ].map((o) => (
              <label key={o.v} className={`flex cursor-pointer gap-3 rounded-lg border p-4 ${f.delivery === o.v ? 'border-primary bg-primary-tint' : 'border-line hover:bg-muted'}`}>
                <input type="radio" name="delivery" className="mt-0.5 h-4 w-4 accent-primary" checked={f.delivery === o.v} onChange={() => set('delivery', o.v)} />
                <span><span className="block font-medium">{o.t}</span><span className="text-[13px] text-ink-2">{o.d}</span></span>
              </label>
            ))}
          </fieldset>
          {f.delivery === 'password' && (
            <div className="mt-4 max-w-sm space-y-3">
              <Field label="Temporary password" required error={errors.temp_password}>{(id) => <input id={id} type="text" autoComplete="off" className="input" value={f.temp_password} onChange={(e) => set('temp_password', e.target.value)} />}</Field>
              <PasswordRules pw={f.temp_password} />
            </div>
          )}
          <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4">
            <button className="btn-ghost" onClick={() => nav(-1)}>Cancel</button>
            <button className="btn-primary" disabled={busy} onClick={submit}>{f.delivery === 'email' ? 'Send invitation' : 'Create user'}</button>
          </div>
        </Card>
      </div>
    </>
  )
}

export function UserDetail({ id }: { id: string }) {
  const me = useMe()
  const { data, isLoading, error } = useApi<any>(`/api/admin/users/${id}`)
  const { data: depts } = useApi<any>('/api/admin/departments')
  const { data: catalog } = useApi<any>('/api/admin/catalog')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [tab, setTab] = useState('groups')
  const [pwOpen, setPwOpen] = useState(false)
  const [pw, setPw] = useState('')
  const [edit, setEdit] = useState<any>(null)
  const [groups, setGroups] = useState<string[] | null>(null)
  const [overrides, setOverrides] = useState<any[] | null>(null)
  useEffect(() => { if (data) { setGroups(data.groups.map((g: any) => g.id)); setOverrides(data.overrides) } }, [data])
  if (error) return <Notice tone="error">{error.message}</Notice>
  if (isLoading || !data) return <Skeleton className="h-64" />
  const u = data.user
  const self = u.id === me.user.id
  const refresh = () => qc.invalidateQueries()
  const sendLink = () => run(() => api(`/api/admin/users/${id}/send-link`, { method: 'POST' }), `A password link was emailed to ${u.email}.`).then(refresh)
  const setStatus = (status: string) => run(() => api(`/api/admin/users/${id}/status`, { body: { status } }), status === 'suspended' ? 'User suspended and signed out.' : 'User reactivated.').then(refresh)
  const savePw = async () => { const ok = await run(() => api(`/api/admin/users/${id}/set-password`, { body: { password: pw } }), 'Temporary password set. The user must change it at next sign-in.'); if (ok) { setPwOpen(false); setPw(''); refresh() } }
  const saveGroups = () => run(() => api(`/api/admin/users/${id}/groups`, { method: 'PUT', body: { group_ids: groups } }), 'Groups updated. The change applies within seconds.').then(refresh)
  const saveOverrides = () => run(() => api(`/api/admin/users/${id}/overrides`, { method: 'PUT', body: { overrides } }), 'Per-person access updated.').then(refresh)
  const saveEdit = async () => { const ok = await run(() => api(`/api/admin/users/${id}`, { method: 'PUT', body: edit }), 'User updated.'); if (ok) { setEdit(null); refresh() } }
  return (
    <>
      <Link to="/admin/users" className="link mb-4 inline-flex items-center gap-1 text-[13px]"><ArrowLeft aria-hidden className="h-3.5 w-3.5" />All users</Link>
      <PageHeader title={u.name} description={`${u.email} · ${roleLabel(u.role)}${u.department ? ` · ${u.department}` : ''}`}
        actions={<>
          <button className="btn-secondary" onClick={() => setEdit({ name: u.name, employee_number: u.employee_number ?? '', department_id: u.department_id ?? '', job_title: u.job_title ?? '', role: u.role, guest_expires_at: u.guest_expires_at?.slice(0, 10) ?? '' })}>Edit details</button>
          {!self && u.status !== 'suspended' && <button className="btn-secondary" disabled={busy} onClick={sendLink}><Mail aria-hidden className="h-4 w-4" />Email password link</button>}
          {!self && <button className="btn-secondary" onClick={() => setPwOpen(true)}><KeyRound aria-hidden className="h-4 w-4" />Set temporary password</button>}
          {u.status === 'active' && u.role !== 'garage' && <UserAppCodeButton userId={u.id} name={u.name} />}
          {!self && (u.status === 'suspended' ? <button className="btn-primary" disabled={busy} onClick={() => setStatus('active')}>Reactivate</button> : <button className="btn-danger" disabled={busy} onClick={() => setStatus('suspended')}><Ban aria-hidden className="h-4 w-4" />Suspend</button>)}
        </>}>
        <div className="mt-3 flex flex-wrap gap-2"><StatusBadge status={u.status} />{u.must_change_password === 1 && <Badge tone="warning">Must change temporary password</Badge>}{u.guest_expires_at && <Badge tone="warning" icon={Clock}>Guest until {date(u.guest_expires_at)}</Badge>}{data.portals.map((p: string) => <Badge key={p} tone="blue">{({ employee: 'Employee', finance: 'Finance', admin: 'Company Admin', garage: 'Garage' } as any)[p]} portal</Badge>)}</div>
      </PageHeader>
      {u.status === 'invited' && <div className="mb-6"><Notice>This user hasn't set a password yet. They can use the link in their invitation email, or you can email a new link.</Notice></div>}
      <Tabs label="Sections" value={tab} onChange={setTab} tabs={[{ value: 'groups', label: `Groups (${data.groups.length})` }, { value: 'access', label: 'Effective access' }, { value: 'overrides', label: 'Per-person access' }, { value: 'profile', label: 'Profile' }, { value: 'activity', label: 'Activity' }]} />
      {tab === 'groups' && <UserGroups userId={u.id} name={u.name} memberOf={data.groups.map((g: any) => g.id)} />}
      {tab === 'access' && (
        <div className="grid grid-cols-1 gap-6">
          <Card title="Effective access" description="What this person can use right now, and where each permission comes from." pad={false}>
            {data.effective.length === 0 ? <EmptyState title="No features" text="Add this person to a group." /> : (
              <ul className="divide-y divide-line">{Object.entries(data.effective.reduce((m: any, e: any) => { (m[e.label] ??= []).push(e); return m }, {})).map(([label, list]: any) => (
                <li key={label} className="px-5 py-3"><p className="font-medium">{label}</p><p className="mt-1 flex flex-wrap gap-1">{list.map((e: any) => <Badge key={e.action} tone="blue">{ACTION_LABEL[e.action]}</Badge>)}</p><p className="mt-1 text-xs text-ink-2">From: {[...new Set(list.flatMap((e: any) => e.source))].join(', ')}</p></li>
              ))}</ul>
            )}
          </Card>
        </div>
      )}
      {tab === 'overrides' && overrides && catalog && (
        <Card title="Per-person access" description="Allow or deny a single feature for this person only. A deny always wins over groups — use it when two people in the same group need different access." actions={<button className="btn-primary btn-sm" disabled={busy} onClick={saveOverrides}>Save</button>}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[13px]">
              <thead><tr className="border-b border-line text-xs uppercase text-ink-2"><th className="py-2">Feature</th><th className="py-2">Action</th><th className="py-2">Setting</th></tr></thead>
              <tbody>
                {catalog.features.flatMap((f: any) => f.actions.map((a: string) => {
                  const cur = overrides.find((o) => o.feature === f.key && o.action === a)?.effect ?? ''
                  return (
                    <tr key={f.key + a} className="border-b border-line">
                      <td className="py-2">{f.label} <span className="text-ink-3">· {PORTAL_LABEL[f.portal]}</span></td><td className="py-2">{ACTION_LABEL[a]}</td>
                      <td className="py-2"><Select aria-label={`${f.label} ${a}`} className="input h-8 w-36 py-0" value={cur} onChange={(e) => setOverrides([...overrides.filter((o) => !(o.feature === f.key && o.action === a)), ...(e.target.value ? [{ feature: f.key, action: a, effect: e.target.value }] : [])])}>
                        <option value="">From groups</option><option value="allow">Allow</option><option value="deny">Deny</option>
                      </Select></td>
                    </tr>
                  )
                }))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {tab === 'profile' && <Card title="Profile"><DetailList items={[['Name', u.name], ['Company email', u.email], ['Employee number', u.employee_number], ['Department', u.department], ['Job title', u.job_title], ['Role', roleLabel(u.role)], ['Created', dateTime(u.created_at)], ['Last sign-in', dateTime(u.last_login)], ['Active sessions', String(data.active_sessions)]]} /></Card>}
      {tab === 'activity' && <DataTable rows={data.activity} rowKey="time" columns={[{ key: 'time', header: 'Time', render: (r) => dateTime(r.time) }, { key: 'action', header: 'Action' }, { key: 'target', header: 'Target' }]} emptyTitle="No activity" />}
      <Modal open={pwOpen} onClose={() => setPwOpen(false)} title="Set a temporary password" footer={<><button className="btn-secondary" onClick={() => setPwOpen(false)}>Cancel</button><button className="btn-primary" disabled={busy || !pwRules.every((r) => r.test(pw))} onClick={savePw}>Set password</button></>}>
        <div className="space-y-4">
          <p className="text-ink-2">Give this password to {u.name} in person. They will be asked to choose their own the next time they sign in, and their current sessions end now.</p>
          <Field label="Temporary password" required>{(fid) => <input id={fid} className="input" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
          <PasswordRules pw={pw} />
        </div>
      </Modal>
      <Modal open={!!edit} onClose={() => setEdit(null)} title="Edit user" footer={<><button className="btn-secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={saveEdit}>Save</button></>}>
        {edit && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Full name" required className="sm:col-span-2">{(fid) => <input id={fid} className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
            <Field label="Employee number">{(fid) => <input id={fid} className="input" value={edit.employee_number} onChange={(e) => setEdit({ ...edit, employee_number: e.target.value })} />}</Field>
            <Field label="Job title">{(fid) => <input id={fid} className="input" value={edit.job_title} onChange={(e) => setEdit({ ...edit, job_title: e.target.value })} />}</Field>
            <Field label="Department">{(fid) => <Select id={fid} className="input" value={edit.department_id} onChange={(e) => setEdit({ ...edit, department_id: e.target.value })}><option value="">None</option>{depts?.items.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>}</Field>
            <Field label="Role" required>{(fid) => <Select id={fid} className="input" value={edit.role} disabled={self} onChange={(e) => setEdit({ ...edit, role: e.target.value })}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>}</Field>
            <Field label="Guest access ends" className="sm:col-span-2" hint="Clear to make this a regular user.">{(fid) => <DateInput id={fid} className="input" value={edit.guest_expires_at} onChange={(e) => setEdit({ ...edit, guest_expires_at: e.target.value })} />}</Field>
          </div>
        )}
      </Modal>
    </>
  )
}

export function Departments() {
  const { data, isLoading } = useApi<any>('/api/admin/departments')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ name: '', code: '' })
  const [headFor, setHeadFor] = useState<any>(null)
  const [setFor, setSetFor] = useState<any>(null)
  const [head, setHead] = useState('')
  const people = useApi<any>(headFor ? '/api/admin/users' : null)
  const me = useMe()
  const canManage = !!me.permissions['adm.departments']?.includes('manage')
  const items = data?.items ?? []
  const saveHead = async () => { const ok = await run(() => api(`/api/admin/departments/${headFor.id}/head`, { method: 'PUT', body: { user_id: head || null } }), head ? 'Head of department set.' : 'Head of department removed.'); if (ok) { setHeadFor(null); qc.invalidateQueries() } }
  const save = async () => { const ok = await run(() => api('/api/admin/departments', { body: f }), 'Department added.'); if (ok) { setOpen(false); setF({ name: '', code: '' }); qc.invalidateQueries() } }
  return (
    <>
      <PageHeader title="Departments" actions={<button className="btn-primary" onClick={() => setOpen(true)}><Plus aria-hidden className="h-4 w-4" />Add department</button>} />
      <StatGrid>
        <StatCard label="Departments" value={num(items.length)} icon={Building2} />
        <StatCard label="Employees assigned" to="/admin/users" value={num(items.reduce((s: number, d: any) => s + d.employees, 0))} icon={UsersIcon} />
      </StatGrid>
      <DataTable loading={isLoading} rows={items} rowKey="id" emptyTitle="No departments yet" columns={[
        { key: 'name', header: 'Department', render: (d: any) => <span className="font-medium text-ink-strong">{d.name}</span> },
        { key: 'code', header: 'Code' },
        { key: 'employees', header: 'People', render: (d: any) => num(d.employees) },
        { key: 'head_name', header: 'Head', render: (d: any) => d.head_name ?? '—' },
        { key: 'actions', header: '', render: (d: any) => canManage ? (
          <span className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
            <button className="btn-secondary btn-sm" onClick={() => { setHead(d.head_user_id ?? ''); setHeadFor(d) }}>Head</button>
            <button className="btn-secondary btn-sm" onClick={() => setSetFor(d)}>Groups & sign-in</button>
          </span>) : null },
      ]} />
      <DepartmentSettings dept={setFor} onClose={() => setSetFor(null)} />
      <Modal open={!!headFor} onClose={() => setHeadFor(null)} title={`Head of ${headFor?.name ?? ''}`} footer={<><button className="btn-secondary" onClick={() => setHeadFor(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={saveHead}>Save</button></>}>
        <p className="mb-4 text-[13px] text-ink-2">The head of department gets a gold ring around their profile picture everywhere in Vantora.</p>
        <Field label="Head of department" optional={false}>{(id) => (
          <Select id={id} className="input" value={head} onChange={(e) => setHead(e.target.value)}>
            <option value="">Nobody</option>
            {(people.data?.items ?? []).filter((u: any) => u.status !== 'suspended').map((u: any) => <option key={u.id} value={u.id}>{u.name}{u.department ? ` · ${u.department}` : ''}</option>)}
          </Select>
        )}</Field>
      </Modal>
      <Modal open={open} onClose={() => setOpen(false)} title="Add department" footer={<><button className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button><button className="btn-primary" disabled={busy || !f.name || !f.code} onClick={save}>Add</button></>}>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Name" required>{(id) => <input id={id} className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Code" required>{(id) => <input id={id} className="input uppercase" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} />}</Field>
        </div>
      </Modal>
    </>
  )
}

export { Groups, GroupEditor } from '@/features/admin/groups'
import { UserGroups } from '@/features/admin/groups'
import { ForYouCard } from '@/shared/components/for-you'

export function PortalMatrix() {
  const { data, isLoading } = useApi<any>('/api/admin/groups')
  return (
    <>
      <PageHeader title="Cross-portal access" description="Which groups can switch to which portal. Open a group to change it. The Company Admin site is never linked through groups." />
      <DataTable loading={isLoading} rows={data?.items} columns={[
        { key: 'name', header: 'Group', render: (r) => <Link className="link" to={`/admin/groups/${r.id}`}>{r.name}</Link>, value: (r) => r.name },
        ...['employee', 'finance', 'garage'].map((p) => ({ key: p, header: PORTAL_LABEL[p], sortable: false, render: (r: any) => r.portals.includes(p) ? <Badge tone="success" icon={CheckCircle2}>Linked</Badge> : <span className="text-ink-3">Not linked</span> })),
      ]} />
    </>
  )
}

export function Policies() {
  const { data, isLoading } = useApi<any>('/api/admin/groups')
  const [details, setDetails] = useState<Record<string, any>>({})
  useEffect(() => {
    ;(data?.items ?? []).forEach((g: any) => api(`/api/admin/groups/${g.id}`).then((d) => setDetails((x) => ({ ...x, [g.id]: d }))))
  }, [data])
  const usd = (v: any) => (v === null || v === undefined ? <span className="text-ink-3">No limit</span> : `USD ${Number(v).toFixed(2)}`)
  return (
    <>
      <PageHeader title="Group policies" description="Expense limits per group. When a person is in several groups, the most generous limit applies. Open a group to change its policy." />
      <Notice>Claims within policy and at or below the auto-approve amount are approved automatically. Everything else goes to Finance.</Notice>
      <div className="mt-6" />
      <DataTable loading={isLoading} rows={data?.items} columns={[
        { key: 'name', header: 'Group', render: (r) => <Link className="link" to={`/admin/groups/${r.id}`}>{r.name}</Link>, value: (r) => r.name },
        { key: 'l', header: 'Limit per claim', render: (r) => usd(details[r.id]?.policy?.limit_per_claim) },
        { key: 'm', header: 'Monthly limit', render: (r) => usd(details[r.id]?.policy?.monthly_limit) },
        { key: 'a', header: 'Auto-approve up to', render: (r) => usd(details[r.id]?.policy?.auto_approve_up_to) },
        { key: 'rc', header: 'Receipt required above', render: (r) => usd(details[r.id]?.policy?.receipt_required_above) },
      ]} />
    </>
  )
}

export function Modules() {
  const { data, isLoading } = useApi<any>('/api/admin/modules')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const flip = async (m: any) => {
    const on = !m.in_use
    if (!on && !confirm(`Switch off ${m.name}? Its menus and pages disappear for everyone in your company. Its data is kept and comes back when you switch it on again.`)) return
    if (await run(() => api(`/api/admin/modules/${m.key}`, { method: 'PUT', body: { in_use: on } }), on ? `${m.name} switched on.` : `${m.name} switched off.`)) qc.invalidateQueries()
  }
  return (
    <>
      <PageHeader title="Modules and features" description="The Vantora platform team makes optional modules available to your company. You decide whether your company uses each one." />
      <h2 className="mb-3 font-semibold">Core (always on)</h2>
      <div className="mb-6 flex flex-wrap gap-2">{(data?.core ?? []).map((c: string) => <Badge key={c} tone="blue" icon={CheckCircle2}>{c}</Badge>)}</div>
      <h2 className="mb-3 font-semibold">Optional modules</h2>
      {isLoading ? <Skeleton className="h-32" /> : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {data.items.map((m: any) => {
            const live = m.enabled && m.in_use
            return (
              <div key={m.key} className={`card flex flex-col p-5 ${live ? '' : 'bg-muted/40'}`}>
                <div className="mb-3 flex items-start justify-between gap-3">
                  <Puzzle aria-hidden className={`h-5 w-5 ${live ? 'text-primary' : 'text-ink-3'}`} />
                  {m.enabled && (
                    <button type="button" role="switch" aria-checked={m.in_use} aria-label={`Use ${m.name}`} disabled={busy} onClick={() => flip(m)}
                      className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition ${m.in_use ? 'bg-primary' : 'bg-line'}`}>
                      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${m.in_use ? 'left-[22px]' : 'left-0.5'}`} />
                    </button>
                  )}
                </div>
                <p className="font-semibold">{m.name}</p>
                <p className="mt-2">{!m.enabled ? <Badge>Not available — ask the platform team</Badge> : m.in_use ? <Badge tone="success" icon={CheckCircle2}>In use</Badge> : <Badge tone="warning">Switched off{m.switched_at ? ` ${date(m.switched_at)}` : ''}</Badge>}</p>
                {live && <Link to="/admin/groups" className="link mt-3 inline-block text-[13px]">Choose who can use it</Link>}
              </div>
            )
          })}
        </div>
      )}
    </>
  )
}

export function Audit() {
  const { data, isLoading, error, refetch } = useApi<any>('/api/admin/audit')
  return (
    <>
      <PageHeader title="Audit log" description="Append-only record of sign-ins, permission changes, approvals and exports in your company. Entries can't be edited." />
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={data?.items} searchKeys={['action', 'actor', 'target', 'detail']} exportName="audit-log" columns={[
        { key: 'time', header: 'Time', render: (r) => dateTime(r.time) }, { key: 'actor', header: 'Actor', render: (r) => r.actor ?? (r.actor_type === 'platform' ? 'Vantora platform' : 'System') },
        { key: 'action', header: 'Action', render: (r) => <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{r.action}</code> }, { key: 'target', header: 'Target' }, { key: 'detail', header: 'Detail' },
      ]} />
    </>
  )
}

/** Every location on the map; the Company Admin takes wrong or closed ones off. Removal is soft:
 *  the location and its inspections stay in the audit, but it no longer shows anywhere. */
export function Locations() {
  const { data, isLoading, error, refetch } = useApi<any>('/api/admin/locations')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [picked, setPicked] = useState<any>(null)
  const [reason, setReason] = useState('')
  const remove = async () => {
    const ok = await run(() => api('/api/compliance/locations/remove', { body: { ids: [picked.id], reason } }), `${picked.name} removed from the map.`)
    if (ok) { setPicked(null); setReason(''); qc.invalidateQueries() }
  }
  return (
    <>
      <PageHeader title="Locations" description="Every booth and branch on the map. Remove one that is wrong or has closed: it disappears from the map and lists, and its inspections stay in the audit log. Provincial Managers can remove their own locations; heads of department and people you give “Remove locations” (Roles and Groups, or a person’s access) can remove any." />
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={data?.items} searchKeys={['name', 'province', 'managers', 'address']} exportName="locations" columns={[
        { key: 'name', header: 'Location', className: 'font-medium' }, { key: 'loc_type', header: 'Type' }, { key: 'province', header: 'Province' },
        { key: 'managers', header: 'Provincial Managers', render: (r) => r.managers ?? '—' },
        { key: 'score', header: 'Score', align: 'right', render: (r) => r.score == null ? '—' : `${r.score}%` },
        { key: 'last_inspection', header: 'Last inspection', render: (r) => date(r.last_inspection) },
        { key: 'act', header: '', sortable: false, render: (r) => data?.can_remove ? <button className="btn-ghost btn-sm text-error" onClick={() => setPicked(r)}><Trash2 className="h-4 w-4" /> Remove</button> : null },
      ]} />
      <Modal open={!!picked} onClose={() => setPicked(null)} title="Remove location" footer={<><button className="btn-secondary" onClick={() => setPicked(null)}>Cancel</button><button className="btn-danger" disabled={busy} onClick={remove}>Remove</button></>}>
        {picked && <div className="space-y-4"><p>Remove <b>{picked.name}</b> ({picked.province}) from the map?</p>
          <Field label="Reason" hint="Optional. Kept in the audit log.">{(id) => <input id={id} className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Closed, duplicate, wrong place" />}</Field></div>}
      </Modal>
    </>
  )
}

/** Maps: OpenStreetMap via OpenFreeMap (no key). Street view needs the company's free Mapillary client token. */
function MapsSettings({ on, settings }: { on: boolean; settings: any }) {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [token, setToken] = useState('')
  const save = (t: string) => run(() => api('/api/admin/settings', { method: 'PUT', body: { currency: settings.currency, timezone: settings.timezone, street_view_token: t } }), t ? 'Street view is on.' : 'Street view is off.')
    .then(() => { setToken(''); qc.invalidateQueries() })
  return (
    <Card title="Maps and street view" description="Maps use OpenStreetMap data from OpenFreeMap; directions come from OSRM. Nothing here uses Google.">
      <div className="flex items-center gap-2 text-[13px]"><Badge tone={on ? 'success' : 'neutral'}>{on ? 'Street view on' : 'Street view off'}</Badge><span className="text-ink-3">Street photos from Mapillary, shown during navigation.</span></div>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-[13px] text-ink-2">
        <li>Sign in at mapillary.com/dashboard/developers and register an application (free).</li>
        <li>Copy its <b className="text-ink-strong">client token</b> (it starts with MLY|) and paste it below.</li>
      </ol>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
        <Field label={on ? 'Replace client token' : 'Mapillary client token'} className="flex-1">{(id) => <input id={id} className="input font-mono text-[13px]" value={token} onChange={(e) => setToken(e.target.value)} placeholder="MLY|…" autoComplete="off" spellCheck={false} />}</Field>
        <button className="btn-primary" disabled={busy || !token.trim()} onClick={() => save(token.trim())}>Save</button>
        {on && <button className="btn-ghost" disabled={busy} onClick={() => save('')}>Turn off</button>}
      </div>
    </Card>
  )
}

export function Settings() {
  const { data } = useApi<any>('/api/admin/settings')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState<any>(null)
  useEffect(() => { if (data) setF(data) }, [data])
  if (!f) return <Skeleton className="h-40" />
  return (
    <>
      <PageHeader title="Company settings" />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <Card title="Profile" actions={<button className="btn-primary btn-sm" disabled={busy} onClick={() => run(() => api('/api/admin/settings', { method: 'PUT', body: f }), 'Settings saved.').then(() => qc.invalidateQueries())}>Save</button>}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Company name" required hint="Changed by the Vantora platform team.">{(id) => <input id={id} className="input" value={f.name} disabled />}</Field>
            <Field label="Company email domain" required hint="Everyone signs in with an address on this domain.">{(id) => <input id={id} className="input" value={'@' + f.email_domain} disabled />}</Field>
            <Field label="Base currency" required>{(id) => <Select id={id} className="input" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })}>{['USD', 'ZWG', 'ZAR'].map((c) => <option key={c}>{c}</option>)}</Select>}</Field>
            <Field label="Time zone" required>{(id) => <Select id={id} className="input" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })}>{['Africa/Harare', 'Africa/Johannesburg', 'UTC'].map((c) => <option key={c}>{c}</option>)}</Select>}</Field>
          </div>
        </Card>
        <MapsSettings on={!!f.street_view} settings={f} />
        <WifiCard />
        <Card title="Security">
          <ul className="space-y-2 text-ink-2">
            <li className="flex items-center gap-2"><ShieldCheck aria-hidden className="h-4 w-4 text-primary" />Passwords: at least 10 characters with letters and numbers.</li>
            <li className="flex items-center gap-2"><ShieldCheck aria-hidden className="h-4 w-4 text-primary" />5 wrong passwords lock the account for 15 minutes.</li>
            <li className="flex items-center gap-2"><ShieldCheck aria-hidden className="h-4 w-4 text-primary" />Sessions last 12 hours. Password links are single-use and expire after 24 hours.</li>
          </ul>
        </Card>
      </div>
    </>
  )
}
