import { VantoraMark } from '@/shared/components/logo'
import { FormEvent, ReactNode, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Check, Eye, EyeOff, KeyRound, Lock, Mail, Moon, Sun, X } from 'lucide-react'
import { useTheme } from '@/shared/lib/theme'
import { api, ApiError, qs } from '@/shared/lib/api'
import { Field, Notice, Spinner, useSnack } from '@/shared/components/ui'

export type AuthVariant = { base: string; product: string; tagline: string; emailHint: string }

/** Garage people sign in on their own page. This device remembers that, so signing out and
 *  "sign in again" go back to the garage page. */
const GARAGE_KEY = 'vantora.garage'
export const GARAGE_SIGNIN = '/garage-sign-in'
export const signInPath = () => (localStorage.getItem(GARAGE_KEY) ? GARAGE_SIGNIN : '/login')
const GARAGE_ACCOUNT = 'This is a garage account.'

/** Vantora mark: teal tile with the white Vantora arcs. */
function MarkTile({ className = 'h-8 w-8' }: { className?: string }) {
  return <VantoraMark className={className} round={12} />
}

export function Logo({ light }: { light?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <MarkTile className="h-7 w-7" />
      <span className={`font-display text-base font-semibold ${light ? 'text-white' : 'text-ink'}`}>Vantora</span>
    </span>
  )
}

/** One illustration per onboarding slide (decorative: aria-hidden, sample figures). */
const SLIDES: { title: string; accent: string; text: string; Art: () => JSX.Element }[] = [
  { title: 'One hub for smarter', accent: 'day-to-day operations', text: 'Receipts, petty cash, fleet, compliance and more — with the right access for every person.', Art: OpsArt },
  { title: 'Receipts read for you,', accent: 'right on this PC', text: 'Snap a till slip or drop a PDF of many receipts. Shop, date, time, total and change are filled in for you.', Art: ScanArt },
  { title: 'See your whole network', accent: 'across Zimbabwe', text: 'Population, your locations and coverage gaps on one demographic map.', Art: MapArt },
  { title: 'Give each person', accent: 'exactly the modules they need', text: 'Company Admins add people to single modules — maps, the scanner, inspections — without new groups.', Art: AccessArt },
]

const card = 'absolute rounded-xl bg-white p-3 shadow-float'
const btn = 'mt-2 rounded-md bg-primary py-1 text-center text-[8px] text-white'

/** Slide 1 — operations overview. */
function OpsArt() {
  return (
    <div className="relative mx-auto h-[390px] w-full max-w-[420px]">
      <div className={`${card} left-[16%] top-0 w-[190px]`}>
        <div className="flex items-center justify-between text-[9px] text-ink-2"><span className="font-medium text-ink">Spending this month</span><span>March</span></div>
        <div className="mt-2 flex items-center gap-3">
          <svg viewBox="0 0 36 36" className="h-14 w-14 -rotate-90"><circle cx="18" cy="18" r="14" fill="none" stroke="rgb(var(--c-line))" strokeWidth="5" /><circle cx="18" cy="18" r="14" fill="none" stroke="rgb(var(--c-primary))" strokeWidth="5" strokeDasharray="55 88" /><circle cx="18" cy="18" r="14" fill="none" stroke="rgb(var(--c-secondary))" strokeWidth="5" strokeDasharray="18 88" strokeDashoffset="-55" /><circle cx="18" cy="18" r="14" fill="none" stroke="rgb(var(--c-coral))" strokeWidth="5" strokeDasharray="10 88" strokeDashoffset="-73" /></svg>
          <div><p className="font-display text-sm font-semibold text-ink">$2,005.45</p><p className="text-[8px] text-ink-3">Within policy</p>
            <p className="mt-1 flex items-center gap-1 text-[8px] text-ink-2"><span className="h-1.5 w-1.5 rounded-full bg-secondary" />Fuel <span className="ml-1 h-1.5 w-1.5 rounded-full bg-coral" />Meals</p></div>
        </div>
        <div className={btn}>View receipts</div>
      </div>
      <div className={`${card} right-0 top-[88px] w-[170px]`}>
        <p className="text-[9px] font-medium text-ink">Petty cash</p>
        {[['Mutare signage repair', '$120.00', 'Fulfilled', 'text-success bg-success-bg'], ['Office water', '$18.00', 'Pending', 'text-secondary-ink bg-secondary-tint'], ['Fuel top-up', '$40.00', 'Approved', 'text-success bg-success-bg']].map(([n, a, st, c]) => (
          <div key={n} className="mt-2 border-t border-line pt-1.5"><p className="flex justify-between text-[8px] text-ink-2"><span>{n}</span><span className="text-ink">{a}</span></p><span className={`mt-0.5 inline-block rounded px-1.5 text-[7px] ${c}`}>{st}</span></div>
        ))}
      </div>
      <div className={`${card} bottom-0 left-[2%] w-[180px]`}>
        <div className="flex items-center justify-between text-[9px]"><span className="font-medium text-ink">Booths and branches</span><span className="text-ink-3">9 sites</span></div>
        <p className="mt-1 text-[8px] text-ink-3">Average compliance</p>
        <p className="font-display text-sm font-semibold text-ink">86% <span className="text-[8px] font-normal text-success">+4%</span></p>
        {[['Harare CBD Branch', '100%'], ['Mutare Booth', '92%'], ['Hukunchips 1st', '70%']].map(([n, v]) => (
          <p key={n} className="mt-1.5 flex justify-between border-t border-line pt-1.5 text-[8px] text-ink-2"><span>{n}</span><span className="text-ink">{v}</span></p>
        ))}
        <div className={btn}>Open map</div>
      </div>
    </div>
  )
}

/** Slide 2 — a till slip being read, with the fields that were picked out. */
function ScanArt() {
  const mark = 'rounded-sm bg-primary/15 ring-1 ring-primary/60'
  return (
    <div className="relative mx-auto h-[390px] w-full max-w-[420px]">
      <div className="absolute left-[4%] top-[6px] w-[176px] -rotate-3 bg-white px-4 pb-5 pt-4 font-mono text-[8px] leading-[1.7] text-[#2a2a2a] shadow-float [clip-path:polygon(0_0,100%_0,100%_96%,92%_100%,84%_96%,76%_100%,68%_96%,60%_100%,52%_96%,44%_100%,36%_96%,28%_100%,20%_96%,12%_100%,4%_96%,0_100%)]">
        <p className={`text-center font-bold ${mark}`}>OK ZIMBABWE LIMITED</p>
        <p className="text-center">Borrowdale Branch</p>
        <p className="mt-1 border-t border-dashed border-[#999] pt-1"><span className={mark}>04/03/2026</span>  <span className={mark}>13:42</span></p>
        <p>Receipt No: R-004512</p>
        <p className="mt-1 flex justify-between border-t border-dashed border-[#999] pt-1"><span>Bread 700g</span><span>1.25</span></p>
        <p className="flex justify-between"><span>Mazoe Orange 2L</span><span>4.50</span></p>
        <p className="flex justify-between"><span>Chicken 2kg</span><span>13.00</span></p>
        <p className={`mt-1 flex justify-between font-bold ${mark}`}><span>TOTAL USD</span><span>18.75</span></p>
        <p className="flex justify-between"><span>CASH</span><span>20.00</span></p>
        <p className={`flex justify-between ${mark}`}><span>CHANGE</span><span>1.25</span></p>
      </div>
      <div className="absolute left-[34%] top-[150px] h-px w-[88px] border-t border-dashed border-white/70" />
      <div className={`${card} right-0 top-[60px] w-[190px]`}>
        <div className="flex items-center justify-between text-[9px]"><span className="font-medium text-ink">Read on this PC</span><span className="rounded bg-success-bg px-1.5 text-[7px] text-success">High confidence</span></div>
        {[['Shop', 'OK Zimbabwe'], ['Date · time', '4 Mar 2026 · 13:42'], ['Total', 'USD 18.75']].map(([k, v]) => (
          <p key={k} className="mt-1.5 flex justify-between border-t border-line pt-1.5 text-[8px]"><span className="text-ink-3">{k}</span><span className={k === 'Change given' ? 'text-success' : 'text-ink'}>{v}</span></p>
        ))}
        <div className={btn}>Use for new receipt</div>
      </div>
      <div className={`${card} bottom-[6px] left-[18%] flex w-[220px] items-center gap-2.5`}>
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-secondary-tint font-mono text-[8px] font-bold text-secondary-ink">PDF</span>
        <div className="flex-1"><p className="text-[9px] font-medium text-ink">march-receipts.pdf</p><p className="text-[8px] text-ink-3">2 pages · 4 receipts found</p>
          <div className="mt-1 h-1 rounded-full bg-primary-pale"><div className="h-1 w-full rounded-full bg-primary" /></div></div>
      </div>
    </div>
  )
}

/** Zimbabwe outline (approx.) as lng/lat, and a few towns for the dot-heat illustration. */
const ZIM: [number, number][] = [[25.25, -17.8], [26.5, -17.6], [27.1, -17.0], [28.0, -16.5], [28.9, -15.9], [30.4, -15.6], [31.3, -16.0], [32.2, -16.4], [33.0, -16.6], [32.9, -17.6], [32.7, -18.6], [33.0, -19.3], [32.8, -20.3], [32.4, -21.1], [31.6, -22.2], [30.3, -22.3], [29.4, -22.2], [28.9, -21.8], [28.0, -21.5], [27.6, -20.6], [26.8, -19.9], [26.0, -19.2], [25.4, -18.6]]
const TOWNS_ART: [number, number, number][] = [[31.05, -17.83, 1], [28.58, -20.15, 0.6], [32.67, -18.97, 0.45], [29.82, -19.45, 0.4], [30.83, -20.06, 0.3], [30.2, -17.37, 0.25], [25.83, -17.93, 0.2]]
const RAMP = ['rgb(var(--c-primary-pale))', 'rgb(var(--c-primary-light))', 'rgb(var(--c-primary-medium))', 'rgb(var(--c-primary))', 'rgb(var(--c-primary-navy))']

function inside(x: number, y: number, poly: [number, number][]) {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}

const MAP_DOTS = (() => {
  const W = 240, H = 205, x0 = 25.1, x1 = 33.15, y0 = -15.5, y1 = -22.45
  const px = (lng: number) => ((lng - x0) / (x1 - x0)) * W
  const py = (lat: number) => ((lat - y0) / (y1 - y0)) * H
  const poly = ZIM.map(([a, b]) => [px(a), py(b)] as [number, number])
  const dots: { x: number; y: number; c: string }[] = []
  for (let row = 0, y = 3; y < H; row++, y += 6.5) {
    for (let x = row % 2 ? 6.5 : 3; x < W; x += 7.5) {
      if (!inside(x, y, poly)) continue
      const heat = TOWNS_ART.reduce((s, [lng, lat, w]) => s + w * Math.exp(-(((px(lng) - x) ** 2 + (py(lat) - y) ** 2) / 900)), 0)
      dots.push({ x, y, c: RAMP[Math.min(RAMP.length - 1, Math.floor(heat * 4.2))] })
    }
  }
  return { dots, W, H, harare: [px(31.05), py(-17.83)], bulawayo: [px(28.58), py(-20.15)], mutare: [px(32.67), py(-18.97)] }
})()

/** Slide 3 — dotted Zimbabwe map with Cyclops-style callouts and coverage figures. */
function MapArt() {
  const { dots, W, H, harare, bulawayo, mutare } = MAP_DOTS
  const callout = (p: number[], name: string, val: string) => (
    <g key={name} transform={`translate(${p[0]} ${p[1]})`}>
      <circle r="3" fill="rgb(var(--c-secondary))" stroke="#fff" strokeWidth="1.2" />
      <g transform="translate(0 -9)"><rect x="-20" y="-17" width="40" height="17" rx="3" fill="rgb(var(--c-primary-navy))" /><path d="M-3 0 L0 3 L3 0Z" fill="rgb(var(--c-primary-navy))" />
        <text y="-10" textAnchor="middle" fontSize="5" fill="#C9C9D3">{name}</text><text y="-3" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#fff">{val}</text></g>
    </g>
  )
  return (
    <div className="relative mx-auto h-[390px] w-full max-w-[420px]">
      <div className={`${card} left-0 top-0 w-[300px]`}>
        <div className="flex items-center justify-between text-[9px]"><span className="font-medium text-ink">Demographic map</span><span className="rounded bg-muted px-1.5 text-[7px] text-ink-2">Population</span></div>
        <svg viewBox={`0 0 ${W} ${H}`} className="mt-1 w-full">
          {dots.map((d, i) => <circle key={i} cx={d.x} cy={d.y} r="2.2" fill={d.c} />)}
          {callout(harare, 'Harare', '1.5M')}{callout(bulawayo, 'Bulawayo', '666K')}{callout(mutare, 'Mutare', '225K')}
        </svg>
      </div>
      <div className={`${card} bottom-[10px] right-0 w-[170px]`}>
        <p className="text-[9px] font-medium text-ink">Coverage gap</p>
        {[['Mash. Central', 'No locations', 100], ['Mash. East', 'No locations', 100], ['Midlands', '1.8M / loc.', 72], ['Harare', '809K / loc.', 34]].map(([n, v, pct]) => (
          <div key={n as string} className="mt-1.5"><p className="flex justify-between text-[8px] text-ink-2"><span>{n}</span><span className="text-ink">{v}</span></p>
            <div className="mt-0.5 h-1 rounded-full bg-primary-pale"><div className="h-1 rounded-full bg-primary" style={{ width: `${pct}%` }} /></div></div>
        ))}
      </div>
      <div className={`${card} right-0 top-[28px] w-[112px] py-2`}>
        <p className="text-[8px] text-ink-3">Population (2022)</p><p className="font-display text-sm font-semibold text-ink">15.2M</p>
      </div>
    </div>
  )
}

/** Slide 4 — Module access: people added to one module. */
function AccessArt() {
  const people: [string, string, string, string][] = [['NM', 'Nyasha Mutasa', 'Added directly', 'bg-primary-tint text-primary'], ['BD', 'Blessing Dube', 'Group: Compliance', 'bg-muted text-ink-2'], ['RM', 'Rudo Moyo', 'Added directly', 'bg-primary-tint text-primary']]
  return (
    <div className="relative mx-auto h-[390px] w-full max-w-[420px]">
      <div className={`${card} left-[6%] top-[10px] w-[230px]`}>
        <div className="flex items-center gap-2"><span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary-tint text-[10px] text-primary">◎</span>
          <div><p className="text-[9px] font-medium text-ink">Locations map</p><p className="text-[7px] text-ink-3">Maps and locations</p></div><span className="ml-auto rounded bg-primary-tint px-1.5 text-[7px] text-primary">3 people</span></div>
        {people.map(([i, n, src, c]) => (
          <div key={n} className="mt-2 flex items-center gap-2 border-t border-line pt-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-light text-[7px] font-medium text-white">{i}</span>
            <span className="flex-1 text-[8px] text-ink">{n}</span><span className={`rounded px-1.5 text-[7px] ${c}`}>{src}</span>
          </div>
        ))}
        <div className="mt-2 flex items-center gap-1.5 rounded-md border border-dashed border-primary-light px-2 py-1.5 text-[8px] text-primary">+ Add a person</div>
      </div>
      <div className={`${card} right-0 top-[150px] w-[160px]`}>
        <p className="text-[9px] font-medium text-ink">Receipt scanner</p>
        <div className="mt-2 flex -space-x-1.5">{['TN', 'FC', 'RM', 'SZ'].map((x) => <span key={x} className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-primary text-[7px] text-white">{x}</span>)}</div>
        <p className="mt-2 text-[8px] text-ink-3">View · Create</p>
        <div className="mt-1.5 flex items-center justify-between text-[8px] text-ink-2"><span>Finance portal</span><span className="flex h-3 w-6 items-center rounded-full bg-primary px-0.5"><span className="ml-auto h-2 w-2 rounded-full bg-white" /></span></div>
      </div>
      <div className={`${card} bottom-[16px] left-[14%] flex w-[240px] items-center gap-2 py-2.5`}>
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-success-bg text-[10px] text-success">✓</span>
        <p className="text-[8px] text-ink">Tariro added to <b>Locations map</b>. The change applies within seconds.</p>
      </div>
    </div>
  )
}

/** Sign-in screens (Kezak reference): white frame on a cool grey page; left = form panel,
 *  right = deep-teal showcase with floating preview cards and rotating messages. */
export function AuthLayout({ v, children, tab, signInTo = '/login' }: { v: AuthVariant; children: ReactNode; tab?: 'signin' | 'link'; signInTo?: string }) {
  const [slide, setSlide] = useState(0)
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const t = setInterval(() => setSlide((x) => (x + 1) % SLIDES.length), 6000)
    return () => clearInterval(t)
  }, [])
  const sl = SLIDES[slide]
  return (
    <div className="min-h-screen bg-page p-3 sm:p-5">
      <div className="mx-auto grid min-h-[calc(100vh-24px)] max-w-[1280px] gap-3 rounded-[32px] border border-line/60 bg-frame p-3 sm:min-h-[calc(100vh-40px)] lg:grid-cols-2">
        <section className="flex flex-col rounded-[24px] bg-surface px-6 py-6 sm:px-10">
          <div className="flex items-center justify-between"><Logo /><AuthThemeToggle /></div>
          <div className="mx-auto flex w-full max-w-[350px] flex-1 flex-col justify-center py-10">
            {tab && (
              <div role="tablist" aria-label="Sign in options" className="mb-6 grid grid-cols-2 rounded-xl border border-line bg-surface p-1">
                <Link to={signInTo} role="tab" aria-selected={tab === 'signin'} className={`rounded-full py-2 text-center text-[13px] ${tab === 'signin' ? 'bg-primary-tint font-medium text-ink-strong' : 'text-ink-2 hover:text-ink'}`}>Sign In</Link>
                <Link to="/forgot" role="tab" aria-selected={tab === 'link'} className={`rounded-full py-2 text-center text-[13px] ${tab === 'link' ? 'bg-primary-tint font-medium text-ink-strong' : 'text-ink-2 hover:text-ink'}`}>First time? Get a link</Link>
              </div>
            )}
            {children}
          </div>
          <p className="text-center text-[11px] text-ink-3">{v.product} · Local PC build · not for production use</p>
        </section>

        <aside className="relative hidden overflow-hidden rounded-[24px] bg-gradient-to-br from-[#26262C] via-[#151518] to-[#0A0A0C] p-10 text-white lg:flex lg:flex-col">
          <div aria-hidden className="pointer-events-none absolute inset-0 opacity-[0.12]" style={{ backgroundImage: 'linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)', backgroundSize: '64px 64px' }} />
          <div aria-hidden className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 rounded-full bg-white/10 blur-3xl" />
          <div aria-hidden key={slide} className="co-fade relative flex flex-1 select-none items-center"><sl.Art /></div>
          <div className="relative mt-8 text-center">
            <span className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 ring-1 ring-white/20 backdrop-blur"><MarkTile className="h-10 w-10" /></span>
            <h2 aria-live="polite" className="font-display text-2xl font-medium leading-snug text-white">{sl.title}<br /><span className="text-white/75">{sl.accent}</span></h2>
            <p className="mx-auto mt-4 max-w-md text-[13px] leading-relaxed text-white/60">{sl.text}</p>
          </div>
          <div className="relative mt-8 grid grid-cols-4 gap-2" role="tablist" aria-label="Highlights">
            {SLIDES.map((x, i) => (
              <button key={i} role="tab" aria-selected={i === slide} aria-label={`${x.title} ${x.accent}`} onClick={() => setSlide(i)} className="h-1.5 cursor-pointer rounded-full bg-white/20">
                <span className={`block h-full rounded-full bg-white transition-all duration-500 ${i === slide ? 'w-full' : i < slide ? 'w-full opacity-60' : 'w-0'}`} />
              </button>
            ))}
          </div>
        </aside>
      </div>
    </div>
  )
}

/** Heading block: "Welcome to Vantora" (Poppins), grey subline — centred, like the reference. */
export function AuthHeading({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="mb-7 text-center">
      <h1 className="font-display text-2xl font-medium text-ink">{title}</h1>
      {sub && <p className="mx-auto mt-2 max-w-[300px] text-[13px] leading-relaxed text-ink-3">{sub}</p>}
    </div>
  )
}

/** White bordered input with a leading icon (reference: envelope / lock inside the field). */
const AUTH_INPUT = 'h-11 w-full rounded-full border border-line bg-muted pl-10 pr-3 text-[13px] text-ink placeholder:text-ink-4 focus:border-primary-light focus:outline-none focus:ring-2 focus:ring-primary/15 aria-[invalid=true]:border-error'

function IconInput({ icon: Icon, ...props }: { icon: any } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div className="relative">
      <Icon aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" strokeWidth={1.6} />
      <input {...props} className={AUTH_INPUT} />
    </div>
  )
}

function AuthLabel({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-ink">{children} <span className="text-primary">*</span></label>
}

/** Teal gradient primary button (reference "Sign In"). */
const AUTH_BTN = 'flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary text-sm font-medium text-white transition hover:bg-primary-deep disabled:cursor-not-allowed disabled:opacity-60'

function PasswordInput({ id, value, onChange, autoComplete, invalid, placeholder = 'Enter your password' }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string; invalid?: boolean; placeholder?: string }) {
  const [show, setShow] = useState(false)
  return (
    <div className="relative">
      <Lock aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" strokeWidth={1.6} />
      <input id={id} type={show ? 'text' : 'password'} className={`${AUTH_INPUT} pr-11`} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} aria-invalid={invalid} required />
      <button type="button" className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-ink-3 hover:bg-muted hover:text-ink" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>
        {show ? <EyeOff aria-hidden className="h-4 w-4" /> : <Eye aria-hidden className="h-4 w-4" />}
      </button>
    </div>
  )
}

export function LoginPage({ v, onSuccess, garage }: { v: AuthVariant; onSuccess: () => void; garage?: boolean }) {
  const nav = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)
  // Two-step sign-in (Company Admins, Finance, operators): a code from an authenticator app.
  const [step, setStep] = useState<{ two_step: 'code' | 'setup'; secret?: string; qr_svg?: string } | null>(null)
  const [otp, setOtp] = useState('')
  const [recovery, setRecovery] = useState<string[] | null>(null)
  // Wrong details: the fields turn red and a warning shows at the top; right ones: green, then in.
  const state = error ? 'error' : ok ? 'success' : undefined
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      const r = await api<any>(`${v.base}/login`, { body: { email, password, ...(garage ? { garage: true } : {}), ...(step ? { otp } : {}) } })
      if (r.two_step) { setStep(r); setOtp(''); return }
      if (v.base === '/api/auth') { if (garage) localStorage.setItem(GARAGE_KEY, '1'); else localStorage.removeItem(GARAGE_KEY) }
      if (r.recovery_codes) { setRecovery(r.recovery_codes); return }
      setOk(true)
      setTimeout(onSuccess, 650)
    } catch (err) {
      setError((err as ApiError).message)
    } finally {
      setBusy(false)
    }
  }
  const edit = (f: (x: string) => void) => (x: string) => { f(x); if (error) setError('') }
  if (recovery) return (
    <AuthLayout v={v}>
      <AuthHeading title="Save your recovery codes" sub="If you lose your phone, each code signs you in once. They are shown only now." />
      <ul className="grid grid-cols-2 gap-2 rounded-2xl border border-line bg-muted p-4 text-center font-mono text-[13px] text-ink">{recovery.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="mt-4 space-y-3">
        <button type="button" className="btn-secondary w-full justify-center" onClick={() => {
          const a = document.createElement('a')
          a.href = URL.createObjectURL(new Blob([`Vantora recovery codes for ${email}\nEach code works once. Keep them somewhere safe.\n\n${recovery.join('\n')}\n`], { type: 'text/plain' }))
          a.download = 'vantora-recovery-codes.txt'
          a.click()
        }}>Download the codes</button>
        <button type="button" className={AUTH_BTN} onClick={onSuccess}>I’ve saved them, open Vantora</button>
      </div>
    </AuthLayout>
  )
  if (step) return (
    <AuthLayout v={v}>
      <AuthHeading title={step.two_step === 'setup' ? 'Set up two-step sign-in' : 'Enter your code'} sub={step.two_step === 'setup'
        ? 'Your account can see sensitive company data, so it needs a code from your phone as well as your password.' : 'Open the authenticator app on your phone and type the 6-digit code for Vantora.'} />
      {error && <div role="alert" className="mb-4"><Notice tone="error">{error}</Notice></div>}
      {ok && <div role="status" className="mb-4"><Notice tone="success" title="Signed in">Opening Vantora…</Notice></div>}
      {step.two_step === 'setup' && (
        <div className="mb-5 space-y-3 text-[13px] text-ink-2">
          <p>1. Install an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator.</p>
          <p>2. In that app, scan this QR code:</p>
          <div className="mx-auto w-fit rounded-2xl bg-white p-2" role="img" aria-label="QR code for your authenticator app" dangerouslySetInnerHTML={{ __html: step.qr_svg ?? '' }} />
          <details><summary className="cursor-pointer text-ink-3">Can’t scan it?</summary><p className="mt-2">Type this key in the app instead:</p><code className="mt-1 block break-all rounded bg-muted p-2 text-ink">{step.secret}</code></details>
          <p>3. Type the 6-digit code the app shows:</p>
        </div>
      )}
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <AuthLabel htmlFor="login-otp">{step.two_step === 'setup' ? '6-digit code' : 'Code'}</AuthLabel>
          <IconInput icon={Lock} id="login-otp" value={otp} onChange={(e) => edit(setOtp)(e.target.value)} aria-invalid={!!error} autoComplete="one-time-code" maxLength={14} placeholder="123456" required autoFocus />
          {step.two_step === 'code' && <p className="mt-2 text-xs text-ink-3">Lost your phone? Type one of your recovery codes, or ask another Company Admin to reset two-step sign-in.</p>}
        </div>
        <button className={AUTH_BTN} disabled={busy || ok || otp.trim().length < 6}>{busy && <Spinner />}Continue</button>
        <button type="button" className="flex w-full items-center justify-center gap-1 text-[13px] text-primary hover:underline" onClick={() => { setStep(null); setOtp(''); setPassword(''); setError('') }}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Back to sign in</button>
      </form>
    </AuthLayout>
  )
  return (
    <AuthLayout v={v} tab="signin" signInTo={garage ? GARAGE_SIGNIN : '/login'}>
      <AuthHeading title={garage ? 'Garage sign-in' : 'Welcome to Vantora'} sub={garage ? 'For workshops that service company vehicles. Use the email the Fleet Manager added for you.' : v.emailHint} />
      {error && <div role="alert" className="mb-4"><Notice tone="error" title="Couldn’t sign you in">{error}
        {error.startsWith(GARAGE_ACCOUNT) && <button type="button" className="mt-2 block font-medium text-primary hover:underline" onClick={() => { setError(''); nav(GARAGE_SIGNIN) }}>Go to the garage sign-in page</button>}
        {garage && error.startsWith('This page is for garages') && <Link to="/login" className="mt-2 block font-medium text-primary hover:underline">Go to the main sign-in page</Link>}
      </Notice></div>}
      {ok && <div role="status" className="mb-4"><Notice tone="success" title="Signed in">Opening Vantora…</Notice></div>}
      <form key={error ? `e-${error}` : 'f'} onSubmit={submit} className="space-y-4" noValidate data-state={state}>
        <div>
          <AuthLabel htmlFor="login-email">Email Address</AuthLabel>
          <IconInput icon={Mail} id="login-email" type="email" value={email} onChange={(e) => edit(setEmail)(e.target.value)} aria-invalid={!!error} autoComplete="username" placeholder={garage ? 'Enter your garage email address' : 'Enter your company email address'} required autoFocus />
        </div>
        <div>
          <AuthLabel htmlFor="login-password">Password</AuthLabel>
          <PasswordInput id="login-password" value={password} onChange={edit(setPassword)} autoComplete="current-password" />
          <div className="mt-2 text-right"><Link to="/forgot" className="text-xs text-primary hover:underline">Forgot password?</Link></div>
        </div>
        <button className={AUTH_BTN} disabled={busy || ok || !email || !password}>{busy && <Spinner />}{ok ? 'Signed in' : 'Sign In'}</button>
      </form>
      <div className="my-6 flex items-center gap-3 text-xs text-ink-3"><span className="h-px flex-1 bg-line" />New here?<span className="h-px flex-1 bg-line" /></div>
      <p className="text-center text-xs leading-relaxed text-ink-2">{garage ? 'Garage accounts are created by the company’s Fleet Manager.' : 'Accounts are created by your Company Admin.'} Use <Link to="/forgot" className="text-primary hover:underline">First time? Get a link</Link> to set your password.</p>
      {v.base === '/api/auth' && (garage
        ? <p className="mt-3 text-center text-xs text-ink-2">Company staff? <Link to="/login" className="text-primary hover:underline">Sign in here</Link></p>
        : <p className="mt-3 text-center text-xs text-ink-2">Outside garage? <Link to={GARAGE_SIGNIN} className="text-primary hover:underline">Garage sign-in</Link></p>)}
    </AuthLayout>
  )
}

export function ForgotPage({ v, inboxHint }: { v: AuthVariant; inboxHint?: ReactNode }) {
  const [email, setEmail] = useState('')
  const [done, setDone] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = await api<{ message: string }>(`${v.base}/request-link`, { body: { email } })
      setDone(r.message)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <AuthLayout v={v} tab="link">
      <AuthHeading title="Get a password link" sub="First time signing in, or forgot your password? We'll email a link to set a new one. It works once and expires in 24 hours." />
      {done ? (
        <div className="space-y-4">
          <Notice tone="success">{done}</Notice>
          {inboxHint}
          <Link to={v.base === '/api/auth' ? signInPath() : '/login'} className="flex items-center justify-center gap-1 text-[13px] text-primary hover:underline"><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Back to sign in</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          {error && <Notice tone="error">{error}</Notice>}
          <div>
            <AuthLabel htmlFor="forgot-email">Email Address</AuthLabel>
            <IconInput icon={Mail} id="forgot-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" placeholder="Enter your company email address" required autoFocus />
          </div>
          <button className={AUTH_BTN} disabled={busy || !email}>{busy && <Spinner />}Email me a link</button>
        </form>
      )}
    </AuthLayout>
  )
}

export const pwRules = [
  { label: 'At least 10 characters', test: (p: string) => p.length >= 10 },
  { label: 'Contains a letter', test: (p: string) => /\p{L}/u.test(p) },
  { label: 'Contains a number', test: (p: string) => /\d/.test(p) },
]

export function PasswordRules({ pw, confirm }: { pw: string; confirm?: string }) {
  const rules = [...pwRules.map((r) => ({ label: r.label, ok: r.test(pw) })), ...(confirm !== undefined ? [{ label: 'Both passwords match', ok: !!pw && pw === confirm }] : [])]
  return (
    <ul className="space-y-1 text-[13px]" aria-label="Password requirements">
      {rules.map((r) => (
        <li key={r.label} className={`flex items-center gap-2 ${r.ok ? 'text-success-ink' : 'text-ink-2'}`}>
          {r.ok ? <Check aria-hidden className="h-3.5 w-3.5" /> : <X aria-hidden className="h-3.5 w-3.5" />}{r.label}<span className="sr-only">{r.ok ? ' (met)' : ' (not met)'}</span>
        </li>
      ))}
    </ul>
  )
}

export function SetPasswordPage({ v }: { v: AuthVariant }) {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const nav = useNavigate()
  const snack = useSnack()
  const [info, setInfo] = useState<{ valid: boolean; email?: string; name?: string; kind?: string } | null>(null)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api(`${v.base}/check-token${qs({ token })}`).then(setInfo).catch(() => setInfo({ valid: false }))
  }, [token, v.base])
  const ok = pwRules.every((r) => r.test(pw)) && pw === pw2
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!ok) return
    setBusy(true)
    setError('')
    try {
      await api(`${v.base}/set-password`, { body: { token, password: pw } })
      snack({ tone: 'success', message: 'Password set. You can now sign in.' })
      nav(v.base === '/api/auth' ? signInPath() : '/login')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <AuthLayout v={v}>
      {!info ? <Spinner /> : !info.valid ? (
        <>
          <AuthHeading title="This link can't be used" sub="It has expired or has already been used. Request a new link and use the newest email." />
          <Link to="/forgot" className={AUTH_BTN}>Request a new link</Link>
        </>
      ) : (
        <>
          <span className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-primary-tint text-primary"><KeyRound aria-hidden className="h-5 w-5" /></span>
          <AuthHeading title={info.kind === 'set_password' ? 'Set your password' : 'Choose a new password'} sub={`For ${info.name} · ${info.email}`} />
          <form onSubmit={submit} className="space-y-4">
            {error && <Notice tone="error">{error}</Notice>}
            <div><AuthLabel htmlFor="new-pw">New password</AuthLabel><PasswordInput id="new-pw" value={pw} onChange={setPw} autoComplete="new-password" placeholder="Choose a password" /></div>
            <div><AuthLabel htmlFor="new-pw2">Confirm new password</AuthLabel><PasswordInput id="new-pw2" value={pw2} onChange={setPw2} autoComplete="new-password" placeholder="Type it again" /></div>
            <PasswordRules pw={pw} confirm={pw2} />
            <button className={AUTH_BTN} disabled={!ok || busy}>{busy && <Spinner />}Save password</button>
            <p className="text-center text-xs text-ink-3">Saving signs you out of any other devices.</p>
          </form>
        </>
      )}
    </AuthLayout>
  )
}

export function ChangePasswordForm({ base, onDone, forced }: { base: string; onDone: () => void; forced?: boolean }) {
  const [cur, setCur] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const ok = pwRules.every((r) => r.test(pw)) && pw === pw2 && !!cur
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api(`${base}/change-password`, { body: { current_password: cur, new_password: pw } })
      setCur(''); setPw(''); setPw2('')
      onDone()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      {error && <Notice tone="error">{error}</Notice>}
      <Field label={forced ? 'Temporary password' : 'Current password'} required>{(id) => <PasswordInput id={id} value={cur} onChange={setCur} autoComplete="current-password" />}</Field>
      <Field label="New password" required>{(id) => <PasswordInput id={id} value={pw} onChange={setPw} autoComplete="new-password" />}</Field>
      <Field label="Confirm new password" required>{(id) => <PasswordInput id={id} value={pw2} onChange={setPw2} autoComplete="new-password" />}</Field>
      <PasswordRules pw={pw} confirm={pw2} />
      <button className="btn-primary" disabled={!ok || busy}>{busy && <Spinner />}Save new password</button>
    </form>
  )
}

/** Light / dark switch for the sign-in pages (the app frame has its own). */
function AuthThemeToggle() {
  const [t, setT] = useTheme()
  const dark = t === 'dark'
  return (
    <button onClick={() => setT(dark ? 'light' : 'dark')} className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-line text-ink-body hover:bg-muted hover:text-ink-strong" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'}>
      {dark ? <Sun aria-hidden className="h-4 w-4" /> : <Moon aria-hidden className="h-4 w-4" />}
    </button>
  )
}
