// The live trip card in the navigation panel (dark, like the delivery-tracking reference):
// who is travelling and how, the destination, arrival time and time left, and a timeline of
// the turns: passed ones are ticked with the time you reached them, the next one is
// highlighted, and the list scrolls itself to keep the next turn in view.
import { useEffect, useRef, useState } from 'react'
import { Check, Copy, MapPin } from 'lucide-react'
import { UserAvatar } from '@/shared/components/avatar'
import type { Progress } from '@/features/operations/navigation'
import { fmtKm, fmtMin, MODES, type Mode } from '@/features/operations/map-split'

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const dayWord = (t: number) => { const d = new Date(t), n = new Date(); return d.toDateString() === n.toDateString() ? 'today' : 'tomorrow' }
const left = (m: number) => (m < 60 ? `${Math.max(1, Math.round(m))}m` : `${Math.floor(m / 60)}h ${String(Math.round(m % 60)).padStart(2, '0')}m`)

export function TripCard({ me, mode, progress, destination, here }: {
  me: { id: string; name: string; avatar?: string | null; is_head?: any; department?: string | null }
  mode: Mode
  progress: Progress | null
  destination: { name: string; lat: number; lng: number; place: string }
  here: [number, number] | null
}) {
  const r = progress?.route ?? null
  const status = progress?.status ?? 'finding'
  const [copied, setCopied] = useState(false)
  const cur = useRef<HTMLLIElement>(null)
  // Keep the next turn in view as you pass each point.
  useEffect(() => { cur.current?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, [progress?.current, r])

  const remainingMin = progress?.remainingMin ?? r?.min ?? 0
  const eta = Date.now() + remainingMin * 60000
  const statusText = { finding: here ? 'Finding the road route…' : 'Waiting for your location…', retrying: 'Road route not reached yet. Trying again…', rerouting: 'Off the route. Finding a new one…', 'on-route': (progress?.alongKm ?? 0) > 0.02 ? 'On the way' : 'Ready to go', arrived: 'Arrived', 'off-route-offline': 'Off the route – offline', 'no-route': 'No road route from where you are' }[status]
  const copy = () => { navigator.clipboard?.writeText(`${destination.lat.toFixed(6)}, ${destination.lng.toFixed(6)}`).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }
  const steps = r?.steps ?? []
  const last = steps.length - 1

  return (
    <div className="rounded-[26px] border border-line bg-surface p-4 text-ink-strong shadow-pop">
      <div className="flex items-center gap-3">
        <UserAvatar id={me.id} name={me.name} avatar={me.avatar ?? undefined} head={me.is_head} size={48} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-semibold">{me.name}</p>
          <p className="truncate text-[12px] text-ink-3">{here ? `${here[0].toFixed(4)}, ${here[1].toFixed(4)}` : 'Locating you…'}</p>
        </div>
        <span className="rounded-full border border-line bg-muted px-3 py-1.5 text-[12px] lowercase text-ink-strong">{MODES.find((m) => m.value === mode)!.label}</span>
      </div>

      <div className="mt-4 rounded-2xl border border-line p-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[18px] font-semibold tracking-tight">{destination.name}</p>
            <p className="mt-0.5 text-[12px] text-ink-3">Destination · {destination.place}</p>
          </div>
          <button className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-muted text-ink-strong transition hover:bg-line" onClick={copy} aria-label="Copy destination coordinates" title={copied ? 'Copied' : 'Copy coordinates'}>
            {copied ? <Check aria-hidden className="h-4 w-4" /> : <Copy aria-hidden className="h-4 w-4" />}
          </button>
        </div>
        <div className="my-3 h-px bg-line" />
        <div className="flex items-start justify-between gap-3" aria-live="polite">
          <div className="min-w-0">
            <p className="text-[14px] font-medium">{statusText}</p>
            <p className="text-[12px] text-ink-3">{status === 'no-route' ? `The destination is ${fmtKm(progress?.remainingKm ?? 0)} away in a straight line. Check that your location on the map is right.` : status === 'off-route-offline' ? 'Showing your GPS position. A new route will be calculated when you’re back online.' : r ? (status === 'arrived' ? `Arrived ${clock(progress!.reachedAt[last] ?? Date.now())}` : `Arrives ${dayWord(eta)} ${clock(eta)}`) : 'Route: OpenStreetMap data'}</p>
          </div>
          {r && status !== 'arrived' && <div className="shrink-0 text-right"><p className="tabular text-[16px] font-semibold">{left(remainingMin)}</p><p className="text-[12px] text-ink-3">{fmtKm(progress?.remainingKm ?? r.km)} left</p></div>}
        </div>

        {r && (
          <ol className="mt-4" aria-label="Route timeline">
            {steps.map((s, i) => {
              const reached = progress?.reachedAt[i]
              const isCur = i === progress?.current && status !== 'arrived'
              const isLast = i === last
              const title = i === 0 ? 'Started' : isLast ? 'Arrived' : s.text
              const sub = i === 0 ? (s.name ? `From ${s.name}` : 'Your position') : isLast ? destination.name : `${s.name || 'Unnamed road'} · ${fmtKm(s.km) ?? ''}`
              return (
                <li key={i} ref={isCur ? cur : undefined} className="relative flex gap-3 pb-4 last:pb-0" aria-current={isCur ? 'step' : undefined}>
                  {!isLast && <span aria-hidden className="absolute left-[11px] top-6 h-[calc(100%-18px)] border-l border-dashed" style={{ borderColor: reached ? 'rgb(var(--c-success) / .6)' : 'rgb(var(--c-line))' }} />}
                  <span aria-hidden className={`relative z-10 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${isCur ? 'co-trip-now' : ''}`}
                    style={{ background: reached ? 'rgb(var(--c-success) / .18)' : isCur ? 'rgb(var(--c-ink-strong))' : 'rgb(var(--c-muted))' }}>
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: reached ? 'rgb(var(--c-success))' : isCur ? 'rgb(var(--c-surface))' : 'rgb(var(--c-ink-3))' }} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className={`text-[14px] ${isCur ? 'font-semibold text-ink-strong' : reached ? 'text-ink-strong' : 'text-ink-body'}`}>{title}</p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-ink-3">
                      <span className="inline-flex min-w-0 items-center gap-1"><MapPin aria-hidden className="h-3 w-3 shrink-0" /><span className="truncate">{sub}</span></span>
                      <span className="tabular">{reached ? clock(reached) : isLast ? 'Pending' : isCur ? `Next · in ${fmtKm(Math.max(0, s.startKm - (progress?.alongKm ?? 0)))}` : fmtMin(s.min)}</span>
                    </p>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </div>
  )
}
