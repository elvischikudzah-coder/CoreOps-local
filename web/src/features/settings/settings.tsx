// Settings (reference: "Settings" with Profile / Security / Account / … tabs; no Billing).
// Profile picture (photo or cartoon), security (score, password, devices), account details,
// appearance (theme, text size, motion, sidebar) and integrations status.
import { ReactNode, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  Building2, Camera, Check, Globe, KeyRound, Laptop, LogOut, Map as MapIcon, Monitor, Moon, Palette, Plug, ScanText, ShieldCheck, Smartphone, Sun, Trash2, User as UserIcon, UserCog,
} from 'lucide-react'
import { api } from '@/shared/lib/api'
import { PageHeader, Skeleton, useApi, useSnack } from '@/shared/components/ui'
import { ChangePasswordForm } from '@/shared/components/auth-pages'
import { date, dateTime, relative, roleLabel } from '@/shared/lib/format'
import { CARTOON_COUNT, Cartoon, UserAvatar } from '@/shared/components/avatar'
import { Appearance, ThemeMode, UiStyle, getAppearance, getMode, setAppearance, setTheme, useAppearance, useThemeMode } from '@/shared/lib/theme'
import { Switch } from '@/shared/components/user-table'
import { useMe } from '@/app/session'
import { MyAppCode } from '@/shared/components/app-code'

type Tab = 'profile' | 'security' | 'account' | 'appearance' | 'integrations'
const TABS: { key: Tab; label: string; icon: any }[] = [
  { key: 'profile', label: 'Profile', icon: UserIcon }, { key: 'security', label: 'Security', icon: ShieldCheck }, { key: 'account', label: 'Account', icon: UserCog },
  { key: 'appearance', label: 'Appearance', icon: Palette }, { key: 'integrations', label: 'Integrations', icon: Plug },
]

export function Settings() {
  const [tab, setTab] = useState<Tab>(() => { const t = new URLSearchParams(window.location.search).get('tab') as Tab; return TABS.some((x) => x.key === t) ? t : 'profile' })
  const { data, isLoading, refetch } = useApi<any>('/api/me/profile')
  const go = (t: Tab) => { setTab(t); window.history.replaceState(null, '', `?tab=${t}`) }
  return (
    <>
      <PageHeader title="Settings" description="Your profile, sign-in security and how Vantora looks for you." />
      <div role="tablist" aria-label="Settings" className="mb-5 flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => go(t.key)}
            className={`flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full px-4 text-[13px] transition ${tab === t.key ? 'bg-primary-tint font-medium text-ink-strong' : 'bg-surface text-ink-body hover:text-ink-strong'}`}>
            <t.icon aria-hidden className="h-4 w-4" />{t.label}
          </button>
        ))}
      </div>
      {isLoading || !data ? <Skeleton className="h-64" /> : (
        <div key={tab} className="co-rise">
          {tab === 'profile' && <ProfileTab data={data} onChanged={refetch} />}
          {tab === 'security' && <SecurityTab data={data} />}
          {tab === 'account' && <AccountTab data={data} />}
          {tab === 'appearance' && <AppearanceTab />}
          {tab === 'integrations' && <IntegrationsTab />}
        </div>
      )}
    </>
  )
}

/** A settings block: title + description on the left, controls on the right (stacks on phones). */
function Row({ title, text, children, last }: { title: string; text?: ReactNode; children: ReactNode; last?: boolean }) {
  return (
    <div className={`grid gap-4 py-5 md:grid-cols-[minmax(0,280px)_minmax(0,1fr)] ${last ? '' : 'border-b border-line'}`}>
      <div><p className="text-[14px] font-medium text-ink-strong">{title}</p>{text && <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{text}</p>}</div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}
const Section = ({ children }: { children: ReactNode }) => <section className="card px-5 py-1 sm:px-6">{children}</section>

// ================================================================== profile

function ProfileTab({ data, onChanged }: { data: any; onChanged: () => void }) {
  const p = data.profile
  const snack = useSnack()
  const qc = useQueryClient()
  const file = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const done = (msg: string) => { snack({ tone: 'success', message: msg }); onChanged(); qc.invalidateQueries() }
  const choose = async (n: number) => {
    setBusy(true)
    try { await api('/api/me/avatar', { method: 'PUT', body: { avatar: `cartoon:${n}` } }); done('Profile picture updated.') } catch (e: any) { snack({ tone: 'error', message: e.message }) } finally { setBusy(false) }
  }
  const upload = async (f: File) => {
    const fd = new FormData(); fd.append('file', f)
    setBusy(true)
    try { await api('/api/me/avatar/photo', { form: fd }); done('Photo uploaded.') } catch (e: any) { snack({ tone: 'error', message: e.message }) } finally { setBusy(false); if (file.current) file.current.value = '' }
  }
  const current = p.avatar?.startsWith('cartoon:') ? Number(p.avatar.slice(8)) : null
  return (
    <Section>
      <div className="flex flex-wrap items-center gap-5 border-b border-line py-6">
        <UserAvatar id={p.id} name={p.name} avatar={p.avatar} head={p.is_head} size={88} />
        <div className="min-w-0">
          <p className="text-[20px] font-semibold text-ink-strong">{p.name}</p>
          <p className="mt-0.5 text-[13px] text-ink-2">{[p.job_title, p.department].filter(Boolean).join(' · ') || roleLabel(p.role)}</p>
          {p.is_head && <span className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#F6C177]/60 bg-[#F6C177]/15 px-2.5 py-0.5 text-[11px] font-medium text-warning-ink">Head of {p.heads_department ?? 'department'}</span>}
        </div>
      </div>
      <Row title="Profile picture" text="Upload a photo, or choose a cartoon avatar. Heads of department get a gold ring.">
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary btn-sm" disabled={busy} onClick={() => file.current?.click()}><Camera aria-hidden className="h-4 w-4" />Upload photo</button>
          {p.avatar?.startsWith('photo:') && <button className="btn-secondary btn-sm" disabled={busy} onClick={() => choose(current ?? 0)}><Trash2 aria-hidden className="h-4 w-4" />Remove photo</button>}
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </div>
        <p className="mb-2 mt-5 text-[12px] text-ink-2">Or pick an avatar</p>
        <div role="radiogroup" aria-label="Cartoon avatars" className="grid grid-cols-6 gap-2.5 sm:grid-cols-8 lg:grid-cols-12">
          {Array.from({ length: CARTOON_COUNT }).map((_, n) => {
            const on = current === n
            return (
              <button key={n} role="radio" aria-checked={on} aria-label={`Avatar ${n + 1}`} disabled={busy} onClick={() => choose(n)}
                className={`co-round relative cursor-pointer rounded-full p-0.5 transition hover:scale-105 ${on ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : 'ring-1 ring-line'}`}>
                <Cartoon n={n} size={48} />
                {on && <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-white"><Check aria-hidden className="h-3 w-3" strokeWidth={3} /></span>}
              </button>
            )
          })}
        </div>
      </Row>
      <Row title="Your details" text="Kept up to date by your Company Admin. Ask them if something is wrong." last>
        <dl className="grid gap-3 sm:grid-cols-2">
          {[['Name', p.name], ['Job title', p.job_title], ['Department', p.department], ['Employee number', p.employee_number]].map(([k, v]) => (
            <div key={k} className="rounded-2xl bg-bg px-4 py-3"><dt className="text-[11px] text-ink-3">{k}</dt><dd className="mt-0.5 text-[13px] text-ink-strong">{v || '—'}</dd></div>
          ))}
        </dl>
      </Row>
    </Section>
  )
}

// ================================================================== security

function device(ua?: string | null) {
  const s = ua ?? ''
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\//.test(s) ? 'Opera' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : 'Browser'
  const os = /Windows/.test(s) ? 'Windows' : /iPhone|iPad/.test(s) ? 'iPhone / iPad' : /Android/.test(s) ? 'Android' : /Mac OS X/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : 'Unknown device'
  return { label: `${browser} on ${os}`, phone: /iPhone|Android/.test(s) }
}

function SecurityTab({ data }: { data: any }) {
  const p = data.profile
  const snack = useSnack()
  const sessions = useApi<any>('/api/me/sessions')
  const [pwOpen, setPwOpen] = useState(false)
  const items: any[] = sessions.data?.items ?? []
  const days = (iso?: string | null) => (iso ? (Date.now() - new Date(iso.replace(' ', 'T') + (iso.includes('T') ? '' : 'Z')).getTime()) / 86_400_000 : null)
  // Score from things we actually know: password age, how many devices, and whether they're in use.
  const pwAge = days(p.password_changed_at)
  const pwPts = pwAge == null ? 20 : pwAge <= 90 ? 40 : pwAge <= 365 ? 25 : 10
  const stale = items.filter((s) => !s.current && (days(s.last_seen_at ?? s.created_at) ?? 0) > 14).length
  const devPts = items.length <= 2 ? 30 : items.length <= 4 ? 20 : 10
  const usePts = stale === 0 ? 30 : stale === 1 ? 15 : 5
  const score = pwPts + devPts + usePts
  const tips = [
    pwAge == null ? 'Change your password once so we can track how old it is.' : pwAge > 90 ? `Your password is ${Math.round(pwAge)} days old — change it every 90 days.` : null,
    stale ? `${stale} signed-in device${stale > 1 ? 's haven’t' : ' hasn’t'} been used for 2 weeks — sign ${stale > 1 ? 'them' : 'it'} out.` : null,
    items.length > 4 ? 'You’re signed in on many devices — sign out the ones you don’t use.' : null,
  ].filter(Boolean) as string[]
  const end = async (id?: string) => {
    try {
      const r = await api<any>(id ? `/api/me/sessions/${id}` : '/api/me/sessions/others', { method: 'DELETE' })
      snack({ tone: 'success', message: id ? 'Device signed out.' : `${r.ended} other device${r.ended === 1 ? '' : 's'} signed out.` })
      sessions.refetch()
    } catch (e: any) { snack({ tone: 'error', message: e.message }) }
  }
  const r = 22, c = 2 * Math.PI * r
  return (
    <div className="space-y-4">
      <section className="card flex flex-wrap items-center gap-4 p-5">
        <span className="relative flex h-14 w-14 items-center justify-center">
          <svg viewBox="0 0 52 52" className="absolute inset-0 -rotate-90" aria-hidden><circle cx="26" cy="26" r={r} fill="none" stroke="rgb(var(--c-line))" strokeWidth="5" /><circle cx="26" cy="26" r={r} fill="none" stroke="rgb(var(--c-primary))" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(c * score) / 100} ${c}`} className="co-gauge" /></svg>
          <span className="text-[12px] font-semibold text-ink-strong">{score}%</span>
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-ink-strong">Your account security is {score}%</p>
          <p className="mt-0.5 text-[12px] text-ink-2">{tips[0] ?? 'Looking good. Review your signed-in devices from time to time.'}</p>
          {tips.length > 1 && <ul className="mt-1 list-disc pl-4 text-[12px] text-ink-2">{tips.slice(1).map((t) => <li key={t}>{t}</li>)}</ul>}
        </div>
      </section>
      <Section>
        <Row title="Password" text={p.password_changed_at ? `Last changed ${date(p.password_changed_at)}.` : 'Changing your password signs out your other devices.'}>
          {pwOpen ? <div className="max-w-md"><ChangePasswordForm base="/api/auth" onDone={() => { setPwOpen(false); snack({ tone: 'success', message: 'Password changed. Other devices were signed out.' }); sessions.refetch() }} /></div> : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="tracking-[.3em] text-ink-2">••••••••••••</span>
              {pwAge != null && pwAge <= 90 && <span className="inline-flex items-center gap-1 text-[12px] text-success-ink"><ShieldCheck aria-hidden className="h-3.5 w-3.5" />Recently changed</span>}
              <button className="btn-secondary btn-sm ml-auto" onClick={() => setPwOpen(true)}><KeyRound aria-hidden className="h-4 w-4" />Change</button>
            </div>
          )}
        </Row>
        <Row title="Two-step verification" text="A code from an authenticator app on top of your password.">
          <p className="rounded-2xl bg-bg px-4 py-3 text-[12px] text-ink-2">Not available in this local build yet. Your account is protected by your password and by signing out devices you don’t use.</p>
        </Row>
        <Row title="Vantora mobile app" text="Sign in on your phone: scan this QR code with the app, or type the code. Each code works once and expires after 15 minutes.">
          <MyAppCode />
        </Row>
        <Row title="Browsers and devices" text="Where you’re signed in now. Sign out anything you don’t recognise." last>
          {sessions.isLoading ? <Skeleton className="h-24" /> : (
            <>
              <ul className="divide-y divide-line">
                {items.map((s) => {
                  const d = device(s.user_agent)
                  return (
                    <li key={s.id} className="flex items-center gap-3 py-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-bg text-ink-2">{d.phone ? <Smartphone aria-hidden className="h-4 w-4" /> : <Laptop aria-hidden className="h-4 w-4" />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 text-[13px] font-medium text-ink-strong">{d.label}{s.current ? <span className="rounded-full bg-success-bg px-2 py-0.5 text-[10px] font-medium text-success-ink">This device</span> : null}</span>
                        <span className="block text-[11px] text-ink-3">Signed in {dateTime(s.created_at)} · last active {relative(s.last_seen_at ?? s.created_at)}</span>
                      </span>
                      {!s.current && <button className="btn-ghost btn-sm text-error" onClick={() => end(s.id)}><LogOut aria-hidden className="h-4 w-4" />Sign out</button>}
                    </li>
                  )
                })}
              </ul>
              {items.length > 1 && <button className="btn-secondary btn-sm mt-3" onClick={() => end()}><LogOut aria-hidden className="h-4 w-4" />Sign out all other devices</button>}
            </>
          )}
        </Row>
      </Section>
    </div>
  )
}

// ================================================================== account

function AccountTab({ data }: { data: any }) {
  const p = data.profile
  const me = useMe()
  const rows: [string, ReactNode][] = [
    ['Company email', p.email], ['Employee number', p.employee_number || '—'], ['Role', roleLabel(p.role)], ['Company', data.tenant],
    ['Department', p.department || '—'], ['Member since', date(p.created_at)], ['Last sign-in', p.last_login ? dateTime(p.last_login) : '—'],
  ]
  return (
    <Section>
      <Row title="Account" text="Your sign-in and where you sit in the company. Changes are made by your Company Admin.">
        <dl className="grid gap-3 sm:grid-cols-2">
          {rows.map(([k, v]) => <div key={k} className="rounded-2xl bg-bg px-4 py-3"><dt className="text-[11px] text-ink-3">{k}</dt><dd className="mt-0.5 truncate text-[13px] text-ink-strong">{v}</dd></div>)}
        </dl>
      </Row>
      <Row title="Groups" text="Your features come from these groups.">
        <div className="flex flex-wrap gap-2">{(data.groups ?? []).length ? data.groups.map((g: string) => <span key={g} className="rounded-full border border-line bg-bg px-3 py-1 text-[12px] text-ink-body">{g}</span>) : <span className="text-[13px] text-ink-3">None</span>}</div>
      </Row>
      <Row title="Portals" text="The parts of Vantora you can open." last>
        <div className="flex flex-wrap gap-2">{me.nav.map((n) => <Link key={n.key} to={n.home} className="rounded-full border border-line bg-bg px-3 py-1 text-[12px] text-ink-body hover:border-primary-light hover:text-ink-strong">{n.name}</Link>)}</div>
      </Row>
    </Section>
  )
}

// ================================================================== appearance

/** The styles ("morphism") with a tiny preview of a card on its page. */
const STYLES: { key: UiStyle; label: string; page: string; card: React.CSSProperties }[] = [
  { key: 'glass', label: 'Glass', page: 'linear-gradient(160deg,#FFFFFF,#EDEDED)', card: { background: 'rgba(255,255,255,.45)', border: '1px solid rgba(255,255,255,.8)', borderRadius: 10, backdropFilter: 'blur(4px)', boxShadow: '0 6px 14px -8px rgba(30,45,70,.4)' } },
  { key: 'flat', label: 'Flat', page: '#E7EBF1', card: { background: '#fff', border: '1px solid #D5DBE5', borderRadius: 8 } },
  { key: 'neumorphic', label: 'Neumorphic', page: '#E4E9F1', card: { background: '#E4E9F1', borderRadius: 10, boxShadow: '4px 4px 9px rgba(163,177,198,.7), -4px -4px 9px #fff' } },
  { key: 'material', label: 'Material', page: '#EEF1F5', card: { background: '#fff', borderRadius: 8, boxShadow: '0 1px 3px rgba(20,30,50,.15), 0 6px 12px rgba(20,30,50,.12)' } },
  { key: 'skeuomorphic', label: 'Skeuomorphic', page: '#E9E4DA', card: { background: 'linear-gradient(180deg,#fff,#EFEAE0)', border: '1px solid rgba(120,104,80,.3)', borderRadius: 8, boxShadow: 'inset 0 1px 0 #fff, 0 2px 0 rgba(120,104,80,.2), 0 6px 10px -6px rgba(60,50,30,.5)' } },
]

function AppearanceTab() {
  const mode = useThemeMode()
  const a = useAppearance()
  const snack = useSnack()
  const timer = useRef<number>()
  // Saved on this browser at once, and on the account (so it follows you) a moment later.
  const save = (theme: ThemeMode, appearance: Appearance) => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      api('/api/me/prefs', { method: 'PUT', body: { theme, appearance } }).catch(() => snack({ tone: 'error', message: 'Couldn’t save your appearance settings to your account. They still apply on this browser.' }))
    }, 500)
  }
  const pickTheme = (t: ThemeMode) => { setTheme(t); save(t, getAppearance()) }
  const change = (p: Partial<Appearance>) => { setAppearance(p); save(getMode(), { ...getAppearance(), ...p }) }
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const themes: { key: ThemeMode; label: string; icon: any }[] = [{ key: 'light', label: 'Light', icon: Sun }, { key: 'dark', label: 'Dark', icon: Moon }, { key: 'system', label: 'System', icon: Monitor }]
  const seg = (opts: [string, string][], value: string, onPick: (v: string) => void, label: string) => (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl border border-line bg-bg p-1">
      {opts.map(([v, l]) => <button key={v} role="radio" aria-checked={value === v} onClick={() => onPick(v)} className={`cursor-pointer rounded-full px-4 py-1.5 text-[13px] transition ${value === v ? 'bg-surface font-medium text-ink-strong shadow-sm' : 'text-ink-2 hover:text-ink-strong'}`}>{l}</button>)}
    </div>
  )
  return (
    <Section>
      <Row title="Theme" text="Dark is Vantora’ main look. System follows your device.">
        <div role="radiogroup" aria-label="Theme" className="grid max-w-xl grid-cols-3 gap-3">
          {themes.map((t) => {
            const on = mode === t.key
            const dark = t.key === 'dark'
            return (
              <button key={t.key} role="radio" aria-checked={on} onClick={() => pickTheme(t.key)} className={`cursor-pointer rounded-2xl p-2 text-left transition ${on ? 'ring-2 ring-primary' : 'ring-1 ring-line hover:ring-primary-light'}`}>
                <span className="relative block h-20 overflow-hidden rounded-xl" style={{ background: t.key === 'system' ? 'linear-gradient(90deg,#E4E5EC 50%,#1E1F24 50%)' : dark ? '#1E1F24' : '#E4E5EC' }}>
                  <span className="absolute inset-x-2 bottom-0 top-2 rounded-t-lg" style={{ background: t.key === 'system' ? 'linear-gradient(90deg,#F5F5FA 50%,#0A0A0C 50%)' : dark ? '#0A0A0C' : '#F5F5FA' }}>
                    <span className="absolute left-2 top-2 h-12 w-3 rounded-full" style={{ background: dark ? '#141418' : '#FFFFFF' }} />
                    <span className="absolute left-7 right-2 top-2 h-4 rounded-md" style={{ background: dark ? '#141418' : '#FFFFFF' }} />
                    <span className="absolute left-7 top-8 h-2 w-10 rounded-full" style={{ background: 'rgb(var(--c-primary))' }} />
                  </span>
                </span>
                <span className="mt-2 flex items-center gap-1.5 px-1 text-[13px] text-ink-strong"><t.icon aria-hidden className="h-3.5 w-3.5" />{t.label}{on && <Check aria-hidden className="ml-auto h-4 w-4 text-primary" />}</span>
              </button>
            )
          })}
        </div>
      </Row>
      <Row title="Style" text="How cards, buttons and panels look. Glass is Vantora’ own; the others change the surfaces as you pick them.">
        <div role="radiogroup" aria-label="Style" className="grid max-w-2xl grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {STYLES.map((s) => {
            const on = a.style === s.key
            return (
              <button key={s.key} role="radio" aria-checked={on} onClick={() => change({ style: s.key })}
                className={`cursor-pointer rounded-2xl p-2 text-left transition ${on ? 'ring-2 ring-primary' : 'ring-1 ring-line hover:ring-primary-light'}`}>
                <span className="flex h-16 items-center justify-center rounded-xl" style={{ background: s.page }}>
                  <span className="h-9 w-14 transition-all" style={s.card} />
                </span>
                <span className="mt-2 flex items-center gap-1 px-1 text-[12.5px] text-ink-strong">{s.label}{on && <Check aria-hidden className="ml-auto h-3.5 w-3.5 text-primary" />}</span>
              </button>
            )
          })}
        </div>
      </Row>
      <Row title="Glass and transparency" text="How much of the background shows through. Solid is easiest to read; glassy is the most see-through.">
        <div className={`max-w-md ${a.style === 'glass' ? '' : 'opacity-50'}`}>
          <input type="range" min={0} max={100} step={5} value={a.glass} aria-label="Glass and transparency" disabled={a.style !== 'glass'}
            onChange={(e) => change({ glass: Number(e.target.value) })} className="co-range w-full accent-[rgb(var(--c-primary))]" />
          <div className="mt-1 flex justify-between text-[11px] text-ink-3"><span>Solid</span><span className="tabular text-ink-2">{a.glass}%</span><span>Glassy</span></div>
          {a.style !== 'glass' && <p className="mt-2 text-[11px] text-ink-3">Choose the Glass style to adjust this.</p>}
        </div>
      </Row>
      <Row title="Text size" text="Makes everything a little smaller or bigger.">
        {seg([['small', 'Small'], ['default', 'Default'], ['large', 'Large']], a.text, (v) => change({ text: v as Appearance['text'] }), 'Text size')}
      </Row>
      <Row title="Reduce motion" text="Turns off animations such as cards rising in and slides moving.">
        <div className="flex items-center gap-3"><Switch on={a.motion === 'reduced'} onChange={(v) => change({ motion: v ? 'reduced' : 'full' })} label="Reduce motion" /><span className="text-[13px] text-ink-2">{a.motion === 'reduced' ? 'On' : 'Off'}</span></div>
      </Row>
      <Row title="Sidebar" text="Show the side menu with labels, or as icons only. A section’s pages are tabs in the top bar." last>
        {seg([['labels', 'With labels'], ['icons', 'Icons only']], a.rail, (v) => { change({ rail: v as Appearance['rail'] }); window.dispatchEvent(new Event('co-rail')) }, 'Sidebar')}
        <p className="mt-2 text-[11px] text-ink-3">Takes effect the next time a page loads; the arrow on the sidebar switches it straight away.</p>
      </Row>
    </Section>
  )
}

// ================================================================== integrations

function IntegrationsTab() {
  const ocr = useApi<any>('/api/ocr/status')
  const maps = useApi<any>('/api/config/maps')
  const me = useMe()
  const admin = me.nav.some((n) => n.key === 'admin')
  const card = (icon: any, title: string, ok: boolean | null, status: string, text: ReactNode) => {
    const I = icon
    return (
      <div className="rounded-2xl bg-bg p-4">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface text-ink-body"><I aria-hidden className="h-5 w-5" /></span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 text-[14px] font-medium text-ink-strong">{title}
              {ok != null && <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${ok ? 'bg-success-bg text-success-ink' : 'bg-warning-bg text-warning-ink'}`}>{status}</span>}</p>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{text}</p>
          </div>
        </div>
      </div>
    )
  }
  return (
    <Section>
      <Row title="Connected services" text="What this Vantora install uses. Nothing here sends your data online unless noted.">
        <div className="grid gap-3 lg:grid-cols-2">
          {card(ScanText, 'Receipt scanner', ocr.data ? !!ocr.data.configured : null, ocr.data?.configured ? 'Connected' : 'Not set up',
            ocr.data?.configured ? <>Reads receipts on this PC with {ocr.data.engine ?? 'Tesseract'}. {ocr.data.pdf ? 'PDF files supported.' : 'PDF support needs Poppler.'}</> : 'Tesseract OCR isn’t installed on this PC. An administrator can install it (see the README).')}
          {card(MapIcon, 'Maps', maps.data ? true : null, 'OpenStreetMap',
            'Maps use MapLibre with OpenStreetMap data from OpenFreeMap, in the Vantora style. Directions and arrival times come from OSRM and open inside Vantora.')}
          {card(Globe, 'This PC only', true, 'Local', 'Vantora runs on this computer. Sign-ins, files and data stay here.')}
          {card(Building2, 'Company', null, '', <>{me.user.tenant_name}{admin && <> · <Link className="link" to="/admin/settings">Company settings</Link></>}</>)}
        </div>
      </Row>
      <Row title="More integrations" text="Accounting, payroll and messaging connections." last>
        <p className="rounded-2xl bg-bg px-4 py-3 text-[12px] text-ink-2">None are available in this local build yet.</p>
      </Row>
    </Section>
  )
}
