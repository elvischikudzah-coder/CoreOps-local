// Spoken turn-by-turn directions with the browser's own speech (Web Speech API, free, works
// offline with the device's installed voices). Announcements follow your real GPS progress along
// the route: each turn is announced as you pass 500 m, 200 m and 50 m before it, once each, with the
// road name. Wording lives in PHRASES so more languages can be added later.
import { useEffect, useRef, useState } from 'react'
import { RotateCcw, Volume2, VolumeX } from 'lucide-react'
import type { Maneuver, Progress, RouteStep } from '@/features/operations/navigation'

// ------------------------------------------------------------------ wording (per language)

type Phrases = {
  lang: string
  distance: (m: number) => string
  inDistance: (d: string, action: string) => string
  now: (action: string) => string
  action: (m: Maneuver, road: string) => string
  start: (action: string, totalKm: number) => string
  arrived: (place: string) => string
  rerouting: string
  offRouteOffline: string
  thenArrive: (place: string) => string
}

const ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth']

export const PHRASES: Record<string, Phrases> = {
  en: {
    lang: 'en',
    distance: (m) => (m >= 1000 ? `${(Math.round(m / 100) / 10).toString().replace(/\.0$/, '')} kilometres` : `${Math.max(50, Math.round(m / 50) * 50)} metres`),
    inDistance: (d, a) => `In ${d}, ${a}.`,
    now: (a) => `${a.charAt(0).toUpperCase()}${a.slice(1)} now.`,
    action: (m, road) => {
      const onto = road ? ` onto ${road}` : ''
      const dir = (m.modifier ?? '').replace('uturn', 'U-turn')
      switch (m.type) {
        case 'depart': return `head off${road ? ` on ${road}` : ''}`
        case 'arrive': return 'you will arrive at your destination'
        case 'roundabout': case 'rotary': case 'exit roundabout': case 'exit rotary':
          return `at the roundabout, take the ${ORD[m.exit ?? 0] || 'next'} exit${onto}`
        case 'continue': case 'new name': return `continue straight${road ? ` on ${road}` : ''}`
        case 'merge': return `merge${onto}`
        case 'fork': return `keep ${dir || 'ahead'} at the fork${onto}`
        case 'end of road': return `at the end of the road, turn ${dir}${onto}`
        case 'on ramp': return `take the ramp${onto}`
        case 'off ramp': return `take the exit${onto}`
        default:
          if (dir === 'U-turn') return `make a U-turn${onto}`
          if (dir === 'straight') return `go straight${onto}`
          return `turn ${dir || 'ahead'}${onto}`
      }
    },
    start: (a, km) => `Starting navigation. ${a.charAt(0).toUpperCase()}${a.slice(1)}. The trip is ${km >= 1 ? `${km.toFixed(1)} kilometres` : `${Math.round(km * 1000)} metres`}.`,
    arrived: (p) => `You have arrived at ${p}.`,
    rerouting: 'You have left the route. Finding a new route.',
    offRouteOffline: 'You have left the route. A new route will be calculated when you are back online.',
    thenArrive: (p) => `Then you will arrive at ${p}.`,
  },
}

// ------------------------------------------------------------------ speaking

const supported = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window

/** The clearest available voice for the language (natural / online voices first). */
function pickVoice(lang: string): SpeechSynthesisVoice | null {
  const all = window.speechSynthesis.getVoices().filter((v) => v.lang.toLowerCase().startsWith(lang))
  if (!all.length) return null
  const score = (v: SpeechSynthesisVoice) =>
    (/natural|neural|online/i.test(v.name) ? 8 : 0) + (/google/i.test(v.name) ? 4 : 0) + (/en-(za|gb)/i.test(v.lang) ? 3 : /en-(au|ie|us)/i.test(v.lang) ? 1 : 0) + (v.localService ? 1 : 0)
  return [...all].sort((a, b) => score(b) - score(a))[0]
}

const VOICE_KEY = 'co.voice'
type VoiceSettings = { on: boolean; volume: number }
const readSettings = (): VoiceSettings => { try { return { on: true, volume: 0.9, ...JSON.parse(localStorage.getItem(VOICE_KEY) ?? '{}') } } catch { return { on: true, volume: 0.9 } } }

export function useVoiceSettings(): [VoiceSettings, (s: Partial<VoiceSettings>) => void] {
  const [s, set] = useState(readSettings)
  return [s, (p) => set((cur) => { const n = { ...cur, ...p }; try { localStorage.setItem(VOICE_KEY, JSON.stringify(n)) } catch { /* private mode */ } if (!n.on && supported()) window.speechSynthesis.cancel(); return n })]
}

function say(text: string, s: VoiceSettings, lang = 'en') {
  if (!s.on || !supported()) return
  const u = new SpeechSynthesisUtterance(text)
  const v = pickVoice(lang)
  if (v) u.voice = v
  u.lang = v?.lang ?? 'en-GB'
  u.volume = s.volume
  u.rate = 0.98
  window.speechSynthesis.cancel() // the newest direction replaces an older one still being read
  window.speechSynthesis.speak(u)
}

// ------------------------------------------------------------------ guidance from route progress

const BANDS = [500, 200, 50] // metres before the turn

/** Speaks directions as the real route progress changes (never on a timer). */
export function useVoiceGuidance(progress: Progress | null, navigating: boolean, destination: string, settings: VoiceSettings, lang = 'en') {
  const P = PHRASES[lang] ?? PHRASES.en
  const spoken = useRef(new Set<string>())
  const routeId = useRef<string | null>(null)
  const lastStatus = useRef<Progress['status'] | null>(null)
  const sRef = useRef(settings)
  sRef.current = settings

  // Voices load asynchronously in some browsers.
  useEffect(() => { if (supported()) window.speechSynthesis.getVoices() }, [])
  useEffect(() => () => { if (supported()) window.speechSynthesis.cancel() }, [])
  useEffect(() => { if (!navigating && supported()) window.speechSynthesis.cancel() }, [navigating])

  useEffect(() => {
    if (!navigating || !progress) return
    const s = sRef.current
    // Status changes worth saying once.
    if (progress.status !== lastStatus.current) {
      if (progress.status === 'rerouting') say(P.rerouting, s, lang)
      if (progress.status === 'off-route-offline') say(P.offRouteOffline, s, lang)
      if (progress.status === 'arrived') say(P.arrived(destination), s, lang)
      lastStatus.current = progress.status
    }
    const r = progress.route
    if (!r || progress.status === 'arrived' || progress.status === 'off-route-offline') return
    // A new route (start or re-route): forget what was said, announce how to begin.
    if (routeId.current !== r.id) {
      routeId.current = r.id
      spoken.current = new Set()
      const first = r.steps[0]
      if (first && (progress.alongKm ?? 0) < 0.03) say(P.start(P.action(first.man, first.name), r.km), s, lang)
      spoken.current.add('start')
    }
    const i = progress.current
    const step: RouteStep | undefined = r.steps[i]
    if (!step || i === 0) return
    const metres = (step.startKm - progress.alongKm) * 1000
    if (metres < -30) return
    // Only the band you are in now: a turn that comes up within 200 m isn't announced as "500 m".
    const band = BANDS.find((b, k) => metres <= b && (k === BANDS.length - 1 || metres > BANDS[k + 1]))
    if (band == null) return
    const key = `${r.id}:${i}:${band}`
    if (spoken.current.has(key)) return
    spoken.current.add(key)
    const action = step.man.type === 'arrive' ? P.arrived(destination).replace(/\.$/, '') : P.action(step.man, step.name)
    const next = r.steps[i + 1]
    const tail = band === 50 && next?.man.type === 'arrive' && step.man.type !== 'arrive' && (next.startKm - step.startKm) < 0.3 ? ` ${P.thenArrive(destination)}` : ''
    if (step.man.type === 'arrive') { if (band === 50) return; say(P.inDistance(P.distance(metres), `you will arrive at ${destination}`), s, lang); return }
    say(band === 50 ? P.now(action) + tail : P.inDistance(P.distance(metres), action), s, lang)
  }, [navigating, progress, destination])

  /** Say the current direction again, with the distance as it is now. */
  const repeat = () => {
    const r = progress?.route
    if (!r || !progress) return
    if (progress.status === 'arrived') { say(P.arrived(destination), { ...settings, on: true }, lang); return }
    const step = r.steps[progress.current]
    if (!step) return
    const metres = Math.max(0, (step.startKm - progress.alongKm) * 1000)
    say(step.man.type === 'arrive' ? P.inDistance(P.distance(metres), `you will arrive at ${destination}`) : metres < 60 ? P.now(P.action(step.man, step.name)) : P.inDistance(P.distance(metres), P.action(step.man, step.name)), { ...settings, on: true }, lang)
  }
  return { repeat, supported: supported() }
}

// ------------------------------------------------------------------ controls

export function VoiceControls({ settings, onChange, onRepeat, available }: { settings: VoiceSettings; onChange: (s: Partial<VoiceSettings>) => void; onRepeat: () => void; available: boolean }) {
  if (!available) return <p className="mx-4 mt-3 text-[11px] text-ink-3">Spoken directions aren’t supported in this browser.</p>
  return (
    <div className="mx-4 mt-3 flex items-center gap-2 rounded-2xl border border-line px-2 py-1.5">
      <button className="co-icon-btn" role="switch" aria-checked={settings.on} aria-label="Spoken directions" title={settings.on ? 'Voice on' : 'Voice off'} onClick={() => onChange({ on: !settings.on })}>
        {settings.on ? <Volume2 aria-hidden className="h-4 w-4" /> : <VolumeX aria-hidden className="h-4 w-4" />}
      </button>
      <input type="range" min={0} max={1} step={0.05} value={settings.volume} disabled={!settings.on} onChange={(e) => onChange({ volume: +e.target.value })}
        className="co-range min-w-0 flex-1" aria-label="Voice volume" />
      <button className="btn-ghost btn-sm shrink-0 px-2" onClick={onRepeat} title="Repeat the current direction" aria-label="Repeat the current direction"><RotateCcw aria-hidden className="h-3.5 w-3.5" />Repeat</button>
    </div>
  )
}
