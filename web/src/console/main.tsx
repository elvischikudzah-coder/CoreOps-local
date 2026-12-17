import { LogoLoader } from '@/shared/components/logo'
import '@/shared/lib/theme'
import '@/shared/styles/styles.css'
import { FormEvent, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, ArrowLeft, Ban, Building2, CheckCircle2, ExternalLink, History, Inbox, KeyRound, LogOut, Mail, Moon, Plus, Puzzle, ShieldCheck, Sun, UserCog, Users } from 'lucide-react'
import { useTheme } from '@/shared/lib/theme'
import { TooltipLayer } from '@/shared/components/tooltip'
import { UserTable } from '@/shared/components/user-table'
import { DeleteUsersDialog } from '@/shared/components/delete-users'
import { api, ApiError, onAuthError } from '@/shared/lib/api'
import { isLive, useLiveUpdates } from '@/shared/lib/realtime'
import { ChangePasswordForm, ForgotPage, LoginPage, Logo, PasswordRules, pwRules, SetPasswordPage } from '@/shared/components/auth-pages'
import { Badge, Card, DataTable, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, SnackbarProvider, Spinner, StatCard, StatGrid, StatusBadge, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { date, dateTime, num, relative } from '@/shared/lib/format'
import { Select } from '@/shared/components/pickers'

const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5 * 60_000, refetchOnWindowFocus: () => !isLive() } } })
const v = { base: '/api/console/auth', product: 'Operator console', tagline: 'Operator console: your company, its modules and system health.', emailHint: 'Platform staff only. This console runs on this computer only.' }
const inboxHint = <Notice>Open the <Link className="link" to="/mailbox">local inbox</Link> to find the link.</Notice>

// ------------------------------------------------------------------ local inbox (signed out: only the first Super Admin link; signed in: everything)

function Mailbox() {
  // New emails arrive through live updates (no polling).
  const { data, isLoading, refetch } = useApi<any>('/api/dev/mailbox')
  useLiveUpdates(qc, '/api/console/live')
  const [open, setOpen] = useState<any>(null)
  return (
    <div className="mx-auto max-w-5xl px-4 py-10">
      <div className="mb-6 flex items-center justify-between"><Logo /><Link to="/login" className="link text-[13px]">Super Admin sign-in</Link></div>
      <PageHeader title="Local email inbox" description={data?.signed_in === false ? 'Signed out, this shows only the first sign-in link for platform staff. Sign in as Super Admin to see every email Vantora has sent.' : 'Every message Vantora sends (invitations and password links) also appears here.'} actions={<button className="btn-secondary" onClick={() => refetch()}>Refresh</button>} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="card max-h-[70vh] overflow-y-auto">
          {isLoading ? <div className="p-4"><Skeleton className="h-40" /></div> : !data?.items.length ? <EmptyState title="No emails yet" /> : (
            <ul className="divide-y divide-line">{data.items.map((m: any) => (
              <li key={m.id}><button onClick={() => setOpen(m)} className={`w-full cursor-pointer px-4 py-3 text-left hover:bg-primary-tint/60 ${open?.id === m.id ? 'bg-primary-tint' : ''}`}>
                <span className="flex justify-between gap-2"><span className="truncate font-medium">{m.to_addr}</span><span className="shrink-0 text-xs text-ink-2">{relative(m.created_at)}</span></span>
                <span className="block truncate text-[13px] text-ink-2">{m.subject}</span>
              </button></li>
            ))}</ul>
          )}
        </div>
        <Card title={open ? open.subject : 'Select an email'} description={open ? `To ${open.to_addr} · ${dateTime(open.created_at)} · ${open.delivered_via === 'resend' ? 'also sent by Resend' : open.delivered_via === 'resend_queued' ? 'sending by Resend…' : open.delivered_via === 'resend_failed' ? 'Resend could not send it' : 'local inbox only'}` : undefined}>
          {open ? (
            <>
              <pre className="whitespace-pre-wrap font-sans text-sm">{open.body_text}</pre>
              {open.link && <a className="btn-primary mt-4" href={open.link} target="_blank" rel="noreferrer"><ExternalLink aria-hidden className="h-4 w-4" />Open link</a>}
            </>
          ) : <p className="text-ink-2">Password links work once and expire after 24 hours. Requesting a new link cancels older ones.</p>}
        </Card>
      </div>
    </div>
  )
}

// ------------------------------------------------------------------ pages

function Overview() {
  const { data, isLoading } = useApi<any>('/api/console/overview')
  const c = data?.cards ?? {}
  if (data?.setup) return <Navigate to="/company" replace />
  return (
    <>
      <PageHeader title="System overview" description={`${data?.company?.name ?? 'Your company'} on this installation. Employee records are not browsable from here.`} />
      <StatGrid>
        <StatCard label="Users" to="/company" value={num(c.users)} hint={`${num(c.active_users)} active`} icon={Users} />
        <StatCard label="Signed-in sessions" value={num(c.sessions)} icon={Activity} />
        <StatCard label="Modules on" to="/company" value={c.modules_total ? `${num(c.modules)} of ${num(c.modules_total)}` : '—'} icon={Puzzle} />
        <StatCard label="Emails sent" value={num(c.emails)} icon={Mail} />
      </StatGrid>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <section className="min-w-0"><h2 className="mb-3 text-lg font-semibold">Service health</h2><DataTable loading={isLoading} rows={data?.health} rowKey="service" columns={[{ key: 'service', header: 'Service', className: 'font-medium' }, { key: 'status', header: 'Status', render: (r) => <Badge tone={r.status === 'Operational' ? 'success' : 'neutral'}>{r.status}</Badge> }]} /></section>
        <section className="min-w-0">
          <h2 className="mb-3 text-lg font-semibold">Reliability</h2>
          <p className="mb-3 text-[13px] text-ink-2">Circuit breakers stop calling a service that keeps failing (and try again after 30 s); the outbox delivers emails and live updates saved with each change, retrying with backoff.</p>
          <DataTable loading={isLoading} rows={[
            ...(data?.reliability?.breakers ?? []).map((b: any) => ({ key: `b-${b.name}`, name: `Circuit · ${b.name}`, state: b.state, detail: `${b.calls} calls · ${b.failures} failed` })),
            { key: 'outbox', name: 'Outbox (emails, live updates)', state: (data?.reliability?.outbox?.parked ?? 0) > 0 ? 'Parked items' : 'OK', detail: `${data?.reliability?.outbox?.pending ?? 0} waiting · ${data?.reliability?.outbox?.done ?? 0} delivered · ${data?.reliability?.outbox?.parked ?? 0} parked` },
          ]} rowKey="key" columns={[
            { key: 'name', header: 'Part', className: 'font-medium' },
            { key: 'state', header: 'State', render: (r: any) => <Badge tone={r.state === 'Closed' || r.state === 'OK' ? 'success' : r.state === 'HalfOpen' ? 'warning' : 'error'}>{r.state === 'Closed' ? 'Healthy' : r.state === 'HalfOpen' ? 'Trying again' : r.state === 'Open' ? 'Resting (failing)' : r.state}</Badge> },
            { key: 'detail', header: 'Detail' },
          ]} />
        </section>
        <Card title="Company" actions={<Link to="/company" className="link text-[13px]">Open</Link>}>
          {isLoading ? <Skeleton className="h-20" /> : (
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-muted text-ink-strong"><Building2 aria-hidden className="h-5 w-5" /></span>
              <span><span className="mb-1 block text-[15px] font-semibold text-ink-strong">{data?.company?.name}</span><StatusBadge status={data?.company?.status === 'active' ? 'Active' : 'suspended'} /></span>
            </div>
          )}
        </Card>
      </div>
    </>
  )
}

/** New installation without demo data: create the company and its first Company Admin. */
function SetUpCompany() {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState({ name: '', email_domain: '', currency: 'USD', admin_name: '', admin_email: '' })
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }))
  const domain = f.email_domain.trim().replace(/^@/, '').toLowerCase()
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const r = await run(() => api('/api/console/company/setup', { body: f }), `Company created. ${f.admin_name || 'The admin'} was emailed a link to set their password.`)
    if (r) qc.invalidateQueries()
  }
  return (
    <>
      <PageHeader title="Set up your company" description="This installation has no company yet. Create it and its first Company Admin; everyone signs in with an email on the company's domain." />
      <Card className="max-w-2xl">
        <form onSubmit={submit} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Company name" required className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Vantora Holdings" autoFocus />}</Field>
          <Field label="Email domain" required hint="Everyone signs in with an email ending in this.">{(id) => <input id={id} className="input" value={f.email_domain} onChange={(e) => set('email_domain', e.target.value)} placeholder="yourcompany.co.zw" autoCapitalize="none" />}</Field>
          <Field label="Currency" required>{(id) => <Select id={id} className="input" value={f.currency} onChange={(e) => set('currency', e.target.value)}>{['USD', 'ZWG', 'ZAR'].map((c) => <option key={c}>{c}</option>)}</Select>}</Field>
          <Field label="Company Admin's name" required>{(id) => <input id={id} className="input" value={f.admin_name} onChange={(e) => set('admin_name', e.target.value)} />}</Field>
          <Field label="Company Admin's email" required hint={domain ? `Must end in @${domain}.` : undefined}>{(id) => <input id={id} type="email" className="input" value={f.admin_email} onChange={(e) => set('admin_email', e.target.value)} placeholder={domain ? `name@${domain}` : ''} />}</Field>
          <div className="sm:col-span-2">
            <Notice>Every module starts switched on; change that afterwards under Modules. The admin's set-password link also appears in the <Link className="link" to="/mailbox" target="_blank">local inbox</Link>.</Notice>
          </div>
          <div className="sm:col-span-2"><button className="btn-primary" disabled={busy}><Building2 aria-hidden className="h-4 w-4" />Create company</button></div>
        </form>
      </Card>
    </>
  )
}

function Company() {
  const base = '/api/console/company'
  const { data, isLoading } = useApi<any>(base)
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [mods, setMods] = useState<string[] | null>(null)
  const [pwFor, setPwFor] = useState<any>(null)
  const [pw, setPw] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [deleting, setDeleting] = useState<string[] | null>(null)
  const snack = useSnack()
  const [na, setNa] = useState({ name: '', email: '' })
  useEffect(() => { if (data && !data.setup) setMods(data.modules) }, [data])
  if (data?.setup) return <SetUpCompany />
  if (isLoading || !data || !mods) return <Skeleton className="h-64" />
  const refresh = () => qc.invalidateQueries()
  return (
    <>
      <PageHeader title={data.name} description={`@${data.email_domain} · ${data.currency} · ${data.users} users (${data.active_users} active)`} actions={
        data.status === 'active'
          ? <button className="btn-danger" disabled={busy} onClick={() => run(() => api(`${base}/status`, { body: { status: 'suspended' } }), 'Sign-in suspended. Everyone was signed out.').then(refresh)}><Ban aria-hidden className="h-4 w-4" />Suspend sign-in</button>
          : <button className="btn-primary" disabled={busy} onClick={() => run(() => api(`${base}/status`, { body: { status: 'active' } }), 'Sign-in turned back on.').then(refresh)}>Reactivate</button>
      }><div className="mt-3"><StatusBadge status={data.status === 'active' ? 'Active' : 'suspended'} /></div></PageHeader>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <Card title="Modules" description="Turning a module off hides it for every user immediately." actions={<button className="btn-primary btn-sm" disabled={busy} onClick={() => run(() => api(`${base}/modules`, { method: 'PUT', body: { modules: mods } }), 'Modules updated.').then(refresh)}>Save modules</button>}>
          <ul className="space-y-2">{data.catalogue.map((m: any) => (
            <li key={m.key}><label className={`flex cursor-pointer items-center justify-between rounded-lg border px-4 py-3 ${mods.includes(m.key) ? 'border-primary bg-primary-tint' : 'border-line'}`}>
              <span className="flex items-center gap-3"><Puzzle aria-hidden className="h-4 w-4 text-primary" />{m.name}</span>
              <input type="checkbox" role="switch" className="h-5 w-5 accent-primary" checked={mods.includes(m.key)} onChange={(e) => setMods(e.target.checked ? [...mods, m.key] : mods.filter((x) => x !== m.key))} />
            </label></li>
          ))}</ul>
        </Card>
        <div className="min-w-0">
          <UserTable title="Company admins" rows={data.admins.map((a: any) => ({ id: a.id, name: a.name, email: a.email, role: 'Company Admin', status: a.status,
              sub: a.job_title, created_at: a.created_at, last_active: a.last_login, avatar: a.avatar, is_head: a.is_head, photoUrl: `${base}/admins/${a.id}/photo` }))}
            onAccess={async (r, on) => { const ok = await run(() => api(`${base}/admins/${r.id}/status`, { body: { status: on ? 'active' : 'suspended' } }), on ? `${r.name} can sign in again.` : `${r.name} is suspended and signed out.`); if (ok) refresh() }}
            menu={(r) => [
              { label: 'Email set-password link', icon: Mail, onClick: () => run(() => api(`${base}/admins/${r.id}/send-link`, { method: 'POST' }), `Password link emailed to ${r.email}.`) },
              { label: 'Set temporary password', icon: KeyRound, onClick: () => { setPwFor(r); setPw('') } },
            ]}
            onDelete={(rs) => setDeleting(rs.map((r) => r.id))}
            actions={<button className="btn-primary btn-sm" onClick={() => setAddOpen(true)}><Plus aria-hidden className="h-4 w-4" />Add admin</button>}
            emptyText="The company has no admins yet." />
          <DeleteUsersDialog ids={deleting} base={`${base}/admins`} onClose={() => setDeleting(null)}
            onDone={(n) => { setDeleting(null); snack({ tone: 'success', message: `${n} admin${n === 1 ? '' : 's'} deleted.` }); refresh() }} />
          <p className="mt-2 text-xs text-ink-3">The console only manages the company’s admins. Employee records stay in the company app.</p>
        </div>
      </div>
      <Modal open={!!pwFor} onClose={() => setPwFor(null)} title={`Temporary password for ${pwFor?.name ?? ''}`} footer={<><button className="btn-secondary" onClick={() => setPwFor(null)}>Cancel</button><button className="btn-primary" disabled={busy || !pwRules.every((r) => r.test(pw))} onClick={async () => { const ok = await run(() => api(`${base}/admins/${pwFor.id}/set-password`, { body: { password: pw } }), 'Temporary password set. They must change it at next sign-in.'); if (ok) setPwFor(null) }}>Set password</button></>}>
        <div className="space-y-4"><Field label="Temporary password" required>{(fid) => <input id={fid} className="input" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field><PasswordRules pw={pw} /></div>
      </Modal>
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add Company Admin" footer={<><button className="btn-secondary" onClick={() => setAddOpen(false)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={async () => { const ok = await run(() => api(`${base}/admins`, { body: na }), 'Admin added and emailed a set-password link.'); if (ok) { setAddOpen(false); setNa({ name: '', email: '' }); refresh() } }}>Add and email link</button></>}>
        <div className="grid grid-cols-1 gap-4"><Field label="Name" required>{(fid) => <input id={fid} className="input" value={na.name} onChange={(e) => setNa({ ...na, name: e.target.value })} />}</Field><Field label="Email" required hint={`Must end in @${data.email_domain}`}>{(fid) => <input id={fid} type="email" className="input" value={na.email} onChange={(e) => setNa({ ...na, email: e.target.value })} />}</Field></div>
      </Modal>
    </>
  )
}

function Staff() {
  const { data, isLoading } = useApi<any>('/api/console/staff')
  const qc = useQueryClient()
  const snack = useSnack()
  const { busy, run } = useMutate()
  const [open, setOpen] = useState(false)
  const [f, setF] = useState({ name: '', email: '' })
  return (
    <>
      <PageHeader title="Console staff" description="People who can sign in to this operator console." actions={<button className="btn-primary" onClick={() => setOpen(true)}><Plus aria-hidden className="h-4 w-4" />Invite staff</button>} />
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0"><DataTable loading={isLoading} rows={data?.items} columns={[{ key: 'name', header: 'Name', className: 'font-medium' }, { key: 'email', header: 'Email' }, { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'last_login', header: 'Last sign-in', render: (r) => (r.last_login ? relative(r.last_login) : 'Never') }]} /></div>
      <Card title="Your password"><ChangePasswordForm base="/api/console/auth" onDone={() => snack({ tone: 'success', message: 'Password changed.' })} /></Card>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="Invite console staff" footer={<><button className="btn-secondary" onClick={() => setOpen(false)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={async () => { const ok = await run(() => api('/api/console/staff', { body: f }), 'Invitation emailed.'); if (ok) { setOpen(false); qc.invalidateQueries() } }}>Send invitation</button></>}>
        <div className="grid gap-4"><Field label="Name" required>{(id) => <input id={id} className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field><Field label="Email" required>{(id) => <input id={id} type="email" className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field></div>
      </Modal>
    </>
  )
}

function Audit() {
  const { data, isLoading } = useApi<any>('/api/console/audit')
  return (
    <>
      <PageHeader title="Audit log" description="Append-only log of console and company admin actions. Entries cannot be edited or deleted." />
      <DataTable loading={isLoading} rows={data?.items} searchKeys={['action', 'actor', 'target']} exportName="platform-audit" columns={[
        { key: 'time', header: 'Time', render: (r) => dateTime(r.time) }, { key: 'actor', header: 'Actor', render: (r) => r.actor ?? r.actor_type },
        { key: 'action', header: 'Action', render: (r) => <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{r.action}</code> }, { key: 'target', header: 'Target' },
      ]} />
    </>
  )
}

// ------------------------------------------------------------------ shell

function Shell() {
  const nav = useNavigate()
  const { data: me, isLoading, error } = useQuery<any, ApiError>({ queryKey: ['console-me'], queryFn: () => api('/api/console/me') })
  useLiveUpdates(qc, '/api/console/live', !!me)
  useEffect(() => onAuthError((e) => { if (e.status === 401) nav('/login', { replace: true }) }), [nav])
  if (isLoading) return <LogoLoader />
  if (error || !me) return <Navigate to="/login" replace />
  const items = [
    { to: '/overview', label: 'System overview', icon: Activity },
    { to: '/company', label: 'Company', icon: Building2 },
    { to: '/staff', label: 'Console staff', icon: UserCog },
    { to: '/audit', label: 'Audit log', icon: History },
  ]
  return (
    <div className="h-[100dvh] overflow-hidden bg-page md:p-3 lg:p-4">
     <div className="flex h-full gap-4 bg-frame p-3 md:rounded-[32px] md:border md:border-line/60 md:p-5">
      <nav aria-label="Main" className="flex w-[248px] shrink-0 flex-col rounded-[28px] bg-surface">
        <div className="p-3">
          <div className="flex items-center gap-3 rounded-xl border border-line p-2">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-tint text-primary-deep"><ShieldCheck aria-hidden className="h-4 w-4" /></span>
            <span className="min-w-0"><span className="block truncate text-[13px] font-semibold">{me.name}</span><span className="block truncate text-xs text-ink-3">{me.email}</span></span>
          </div>
        </div>
        <p className="px-6 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wider text-ink-3">Console</p>
        <ul className="flex-1 space-y-0.5 px-3">
          {items.map((i) => (
            <li key={i.to}><NavLink to={i.to} className={({ isActive }) => `flex min-h-[44px] items-center gap-3 rounded-full px-4 py-2.5 text-sm ${isActive ? 'bg-primary-tint text-ink-strong' : 'text-ink-body hover:bg-muted'}`}><i.icon aria-hidden className="h-[18px] w-[18px]" strokeWidth={1.75} />{i.label}</NavLink></li>
          ))}
          <li className="mt-3 border-t border-dashed border-line pt-3"><a href="/mailbox" target="_blank" className="flex min-h-[48px] items-center gap-3 rounded-xl px-4 py-3 text-sm text-ink-2 hover:bg-muted/70 hover:text-ink"><Inbox aria-hidden className="h-[18px] w-[18px]" strokeWidth={1.75} />Local email inbox<ExternalLink aria-hidden className="ml-auto h-3.5 w-3.5 text-ink-3" /></a></li>
        </ul>
        <div className="mx-3 mb-3 rounded-xl bg-feature p-4 text-white">
          <p className="text-sm font-semibold">Operator console</p>
          <p className="mt-1 text-[11px] leading-snug text-white/75">Super Admin · this PC only</p>
          <button className="mt-3 flex h-8 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-white/15 text-[13px] font-medium hover:bg-white/25" onClick={async () => { await api('/api/console/auth/logout', { method: 'POST' }); qc.clear(); nav('/login') }}><LogOut aria-hidden className="h-4 w-4" />Sign out</button>
        </div>
      </nav>
      <main className="min-w-0 flex-1 overflow-y-auto"><div className="mx-auto max-w-[1440px] px-2 py-2 md:px-4">
        <div className="mb-3 flex items-center justify-between"><Logo /><ConsoleThemeToggle /></div>
        <Routes>
          <Route path="/overview" element={<Overview />} />
          <Route path="/company" element={<Company />} />
          <Route path="/staff" element={<Staff />} />
          <Route path="/audit" element={<Audit />} />
          <Route path="*" element={<Navigate to="/overview" replace />} />
        </Routes>
      </div></main>
     </div>
    </div>
  )
}

function ConsoleThemeToggle() {
  const [t, setT] = useTheme()
  const dark = t === 'dark'
  return (
    <button onClick={() => setT(dark ? 'light' : 'dark')} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-line text-ink-body hover:bg-muted hover:text-ink-strong" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'}>
      {dark ? <Sun aria-hidden className="h-4 w-4" /> : <Moon aria-hidden className="h-4 w-4" />}
    </button>
  )
}

function App() {
  const nav = useNavigate()
  return (
    <Routes>
      <Route path="/login" element={<LoginPage v={v} onSuccess={() => { qc.clear(); nav('/overview') }} />} />
      <Route path="/forgot" element={<ForgotPage v={v} inboxHint={inboxHint} />} />
      <Route path="/set-password" element={<SetPasswordPage v={v} />} />
      <Route path="/mailbox" element={<Mailbox />} />
      <Route path="*" element={<Shell />} />
    </Routes>
  )
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={qc}><SnackbarProvider><TooltipLayer /><BrowserRouter><App /></BrowserRouter></SnackbarProvider></QueryClientProvider>,
)
