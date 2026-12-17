// Fleet → Garages: the outside workshops that service company vehicles, and their people. The
// Fleet Manager adds a person with their email and a temporary password, gives them the password,
// and they choose their own the first time they sign in.
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Building2, Copy, KeyRound, Pencil, Plus, UserPlus, Wrench } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Badge, Card, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, StatusBadge, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { date, money, num, relative } from '@/shared/lib/format'
import { useCan } from '@/app/session'

/** A temporary password that meets the password policy (letters, digits and a symbol). */
function suggestPassword() {
  const words = ['Spanner', 'Piston', 'Gear', 'Clutch', 'Torque', 'Axle', 'Brake', 'Valve']
  const w = words[Math.floor(Math.random() * words.length)]
  return `${w}-${Math.floor(1000 + Math.random() * 9000)}-${String.fromCharCode(65 + Math.floor(Math.random() * 26))}${Math.floor(Math.random() * 10)}!`
}

function GarageForm({ g, onClose }: { g: any | null; onClose: () => void }) {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState({ name: g?.name ?? '', phone: g?.phone ?? '', email: g?.email ?? '', address: g?.address ?? '' })
  const save = async () => {
    const ok = await run(() => api(g ? `/api/fleet/garages/${g.id}` : '/api/fleet/garages', { method: g ? 'PUT' : 'POST', body: f }), g ? 'Garage updated.' : 'Garage added.')
    if (ok) { qc.invalidateQueries(); onClose() }
  }
  return (
    <Modal open onClose={onClose} title={g ? `Edit ${g.name}` : 'Add a garage'} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !f.name.trim()} onClick={save}>{g ? 'Save' : 'Add garage'}</button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Garage name" required className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Mutare Auto Centre" />}</Field>
        <Field label="Phone" hint="Shown to drivers when their vehicle is ready.">{(id) => <input id={id} className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />}</Field>
        <Field label="Email">{(id) => <input id={id} type="email" className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
        <Field label="Address" hint="Where drivers collect their vehicle." className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />}</Field>
      </div>
    </Modal>
  )
}

function PersonForm({ g, onClose }: { g: any; onClose: () => void }) {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState({ name: '', email: '', temp_password: suggestPassword() })
  const [made, setMade] = useState<any>(null)
  const save = async () => {
    const ok = await run(() => api(`/api/fleet/garages/${g.id}/people`, { body: f }), 'Account created.')
    if (ok) { qc.invalidateQueries(); setMade(f) }
  }
  if (made) return (
    <Modal open onClose={onClose} title="Give them these details" footer={<button className="btn-primary" onClick={onClose}>Done</button>}>
      <div className="space-y-3 text-[13px]">
        <Notice tone="success">{made.name} can now sign in to the Garage portal for {g.name}.</Notice>
        <div className="rounded-2xl border border-line p-4">
          <p className="text-ink-3">Sign in at</p><p className="mb-2 font-medium text-ink-strong">{window.location.origin}</p>
          <p className="text-ink-3">Email</p><p className="mb-2 font-medium text-ink-strong">{made.email}</p>
          <p className="text-ink-3">Temporary password</p><p className="font-mono text-base font-semibold text-ink-strong">{made.temp_password}</p>
        </div>
        <p className="text-ink-3">The password is not emailed. Give it to them yourself; they must choose their own password the first time they sign in. They were emailed the sign-in address.</p>
      </div>
    </Modal>
  )
  return (
    <Modal open onClose={onClose} title={`Add a person at ${g.name}`} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !f.name.trim() || !f.email.trim() || f.temp_password.length < 10} onClick={save}>Create account</button></>}>
      <div className="grid grid-cols-1 gap-4">
        <Field label="Name" required>{(id) => <input id={id} className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus />}</Field>
        <Field label="Email" required hint="Their own work email; it doesn't need to be a company address.">{(id) => <input id={id} type="email" className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
        <Field label="Temporary password" required hint="They change it the first time they sign in.">{(id) => (
          <div className="flex gap-2"><input id={id} className="input font-mono" value={f.temp_password} onChange={(e) => setF({ ...f, temp_password: e.target.value })} /><button type="button" className="btn-secondary" onClick={() => setF({ ...f, temp_password: suggestPassword() })}>New</button></div>
        )}</Field>
      </div>
    </Modal>
  )
}

function ResetPassword({ p, onClose }: { p: any; onClose: () => void }) {
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [pw, setPw] = useState(suggestPassword())
  const [done, setDone] = useState(false)
  const save = async () => { if (await run(() => api(`/api/fleet/garage-people/${p.id}`, { body: { action: 'reset', temp_password: pw } }), 'New temporary password set.')) { qc.invalidateQueries(); setDone(true) } }
  return (
    <Modal open onClose={onClose} title={`New temporary password for ${p.name}`} footer={done ? <button className="btn-primary" onClick={onClose}>Done</button> : <><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || pw.length < 10} onClick={save}>Set password</button></>}>
      {done ? <p className="text-[13px]">Give {p.name} this password: <b className="font-mono text-base">{pw}</b>. They choose their own when they next sign in, and are signed out everywhere now.</p> : (
        <Field label="Temporary password" hint="They must change it when they sign in.">{(id) => <input id={id} className="input font-mono" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
      )}
    </Modal>
  )
}

export function Garages() {
  const { data, isLoading } = useApi<any>('/api/fleet/garages')
  const can = useCan()
  const edit = can('ops.fleet', 'edit')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [form, setForm] = useState<any>(undefined)
  const [adding, setAdding] = useState<any>(null)
  const [reset, setReset] = useState<any>(null)
  const items: any[] = data?.items ?? []
  const person = async (p: any, action: 'suspend' | 'activate') => {
    if (action === 'suspend' && !confirm(`Stop ${p.name} from signing in?`)) return
    if (await run(() => api(`/api/fleet/garage-people/${p.id}`, { body: { action } }), action === 'suspend' ? 'Account suspended.' : 'Account active again.')) qc.invalidateQueries()
  }
  const toggle = async (g: any) => {
    if (g.active && !confirm(`Stop working with ${g.name}? Its people can no longer sign in.`)) return
    if (await run(() => api(`/api/fleet/garages/${g.id}`, { method: 'PUT', body: { ...g, active: !g.active } }), g.active ? 'Garage stopped.' : 'Garage active again.')) qc.invalidateQueries()
  }
  return (
    <>
      <PageHeader title="Garages" description="Outside garages that service company vehicles. Add the people at each garage: they sign in to the Garage portal to record services and tell drivers when a vehicle is ready."
        actions={edit && <button className="btn-primary" onClick={() => setForm(null)}><Plus aria-hidden className="h-4 w-4" />Add a garage</button>} />
      <GarageSignInAddress />
      {isLoading ? <Skeleton className="h-48" /> : !items.length ? (
        <EmptyState title="No garages yet" text="Add the garages you use, then give their staff an account." action={edit && <button className="btn-primary" onClick={() => setForm(null)}><Plus aria-hidden className="h-4 w-4" />Add a garage</button>} />
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {items.map((g) => (
            <Card key={g.id} title={<span className="flex items-center gap-2"><Building2 aria-hidden className="h-4 w-4" />{g.name}{!g.active && <Badge tone="error">Stopped</Badge>}</span>}
              description={[g.address, g.phone, g.email].filter(Boolean).join(' · ') || undefined}
              actions={edit && <span className="flex gap-1">
                <button className="btn-ghost btn-sm" onClick={() => setForm(g)} aria-label={`Edit ${g.name}`}><Pencil aria-hidden className="h-4 w-4" /></button>
                <button className="btn-ghost btn-sm" disabled={busy} onClick={() => toggle(g)}>{g.active ? 'Stop' : 'Turn on'}</button>
              </span>}>
              <div className="mb-3 flex flex-wrap gap-4 text-[13px] text-ink-body">
                <span className="flex items-center gap-1.5"><Wrench aria-hidden className="h-4 w-4 text-ink-3" />{num(g.jobs)} jobs</span>
                <span>Spend {money(g.spend)}</span>
                {g.last_job && <span className="text-ink-3">Last job {relative(g.last_job)}</span>}
              </div>
              <ul className="divide-y divide-line border-t border-line">
                {(g.people ?? []).map((p: any) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[13px]">
                    <span>
                      <span className="font-medium text-ink-strong">{p.name}</span> <span className="text-ink-3">{p.email}</span>
                      <span className="block text-[12px] text-ink-3">{p.must_change_password ? 'Has not chosen a password yet' : p.last_login ? `Last signed in ${relative(p.last_login)}` : `Added ${date(p.created_at)}`}</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      {p.status !== 'active' && <StatusBadge status={p.status} />}
                      {edit && <>
                        <button className="btn-ghost btn-sm" onClick={() => setReset(p)}><KeyRound aria-hidden className="h-4 w-4" />Password</button>
                        {p.status === 'active' ? <button className="btn-ghost btn-sm" disabled={busy} onClick={() => person(p, 'suspend')}>Suspend</button>
                          : <button className="btn-ghost btn-sm" disabled={busy} onClick={() => person(p, 'activate')}>Reactivate</button>}
                      </>}
                    </span>
                  </li>
                ))}
                {!g.people?.length && <li className="py-3 text-[13px] text-ink-3">Nobody at this garage can sign in yet.</li>}
              </ul>
              {edit && g.active ? <button className="btn-secondary btn-sm mt-3" onClick={() => setAdding(g)}><UserPlus aria-hidden className="h-4 w-4" />Add a person</button> : null}
            </Card>
          ))}
        </div>
      )}
      {form !== undefined && <GarageForm g={form} onClose={() => setForm(undefined)} />}
      {adding && <PersonForm g={adding} onClose={() => setAdding(null)} />}
      {reset && <ResetPassword p={reset} onClose={() => setReset(null)} />}
    </>
  )
}

/** Where garage people sign in: their own page, not the staff one. */
function GarageSignInAddress() {
  const snack = useSnack()
  const url = `${window.location.origin}/garage-sign-in`
  return (
    <div className="mb-4"><Notice tone="blue">
      <b>Garage sign-in page:</b> <span className="font-mono">{url}</span>
      <button type="button" className="ml-2 inline-flex items-center gap-1 font-medium text-primary hover:underline" onClick={() => { navigator.clipboard?.writeText(url); snack({ tone: 'success', message: 'Address copied.' }) }}><Copy aria-hidden className="h-3.5 w-3.5" />Copy</button>
      <span className="block text-[12px] text-ink-2">Garage people sign in only there; company staff can’t use it. New garage accounts get this address by email.</span>
    </Notice></div>
  )
}
