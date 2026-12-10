// The Booths & Branches design, shared by every compliance page: a panel on the left and the
// Vantora map on the right (MapLibre + OpenStreetMap data from OpenFreeMap, locked to Zimbabwe).
//   MapSplit       — the two-column card (panel scrolls on its own)
//   PanelHeader    — back · mark + title · optional action
//   LocationsMap   — round markers with score chips, the selected location's card, the road route
//                    from you, an optional draggable pin for picking a position, satellite toggle
import { ReactNode, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Building2, CalendarCheck, ChevronLeft, ChevronRight, House, Layers, LocateFixed, Minus, Navigation, Plus, Route as RouteIcon, ShieldCheck, Store, Users, X } from 'lucide-react'
import { CoreOpsMark } from '@/shared/components/logo'
import { date } from '@/shared/lib/format'
import { MAP_BOX_STYLE, OfflineNote, maplibregl, useCoreOpsMap, type MLMap } from '@/shared/lib/maplibre'
import { PinStatusToggle, pinElement, usePinStatus } from '@/features/operations/map'
import { useTheme } from '@/shared/lib/theme'
import { cacheJourney, fmtBytes, markOffline, markOnline, registerMapWorker, savedRouteFor, useOfflineStatus } from '@/features/operations/offline'
import { bearing, buildRoute, dist, locate, nextStep, splitAt, type Progress, type Route, type RouteStep } from '@/features/operations/navigation'

export type Loc = any
/** Route on the dark navigation map: white (black and white theme). */
export const ROUTE = '#FFFFFF'
/** Darker edge under the green route so it reads on light and dark maps. */
const ROUTE_EDGE = '#14794f'

/** Compliance band: label and status colour (status stays coloured in the black-and-white UI). */
export function band(score?: number | null) {
  if (score === null || score === undefined) return { label: 'No inspection', color: 'rgb(var(--c-ink-3))' }
  if (score >= 80) return { label: 'Compliant', color: 'rgb(var(--c-success))' }
  if (score >= 50) return { label: 'At risk', color: 'rgb(var(--c-warning))' }
  return { label: 'Non-compliant', color: 'rgb(var(--c-error))' }
}

export const TypeIcon = ({ type, className }: { type: string; className?: string }) => {
  const I = type === 'Booth' ? Store : type === 'Lite Branch' ? House : Building2
  return <I aria-hidden className={className} strokeWidth={1.8} />
}

/** White round avatar used in lists and cards (white in both themes). */
export const TypeAvatar = ({ type, size = 40 }: { type: string; size?: number }) => (
  <span className="flex shrink-0 items-center justify-center rounded-full text-[#111114] ring-1 ring-black/5" style={{ background: '#fff', width: size, height: size }}>
    <TypeIcon type={type} className="h-[18px] w-[18px]" />
  </span>
)

export function km(a: [number, number] | null, l: { lat: number; lng: number }) {
  if (!a) return null
  const R = 6371, toR = (d: number) => (d * Math.PI) / 180
  const dLat = toR(l.lat - a[0]), dLng = toR(l.lng - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a[0])) * Math.cos(toR(l.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
export const fmtKm = (k: number | null | undefined) => (k == null ? null : k < 10 ? `${k.toFixed(1)} km` : `${Math.round(k)} km`)

/** Your position (for distances, nearest-first and the route). Asked once, used only in the browser. */
export type Mode = 'driving' | 'cycling' | 'walking'
export const MODES: { value: Mode; label: string }[] = [{ value: 'driving', label: 'Car' }, { value: 'cycling', label: 'Bike' }, { value: 'walking', label: 'Walk' }]

/** Travel mode from speed (km/h): walking up to 7, cycling up to 25, faster is a vehicle. */
export function modeFromSpeed(kmh: number | null): Mode | null {
  if (kmh == null) return null
  return kmh < 7 ? 'walking' : kmh < 25 ? 'cycling' : 'driving'
}

export function useHere(watch = false) {
  const [here, setHere] = useState<[number, number] | null>(null)
  const [speed, setSpeed] = useState<number | null>(null) // km/h, smoothed
  const samples = useRef<{ t: number; lat: number; lng: number; v: number | null }[]>([])
  const take = (p: GeolocationPosition) => {
    const s = { t: p.timestamp, lat: p.coords.latitude, lng: p.coords.longitude, v: p.coords.speed != null && p.coords.speed >= 0 ? p.coords.speed * 3.6 : null }
    // Keep the last 45 s; speed from the device when it gives one, else from distance over time.
    samples.current = [...samples.current.filter((x) => s.t - x.t < 45000), s]
    const xs = samples.current
    const vs = xs.map((x) => x.v).filter((v): v is number => v != null)
    let kmh: number | null = null
    if (vs.length >= 2) kmh = [...vs].sort((a, b) => a - b)[Math.floor(vs.length / 2)]
    else if (xs.length >= 2 && xs[xs.length - 1].t - xs[0].t >= 8000) {
      let d = 0
      for (let i = 1; i < xs.length; i++) d += km([xs[i - 1].lat, xs[i - 1].lng], xs[i]) ?? 0
      kmh = d / ((xs[xs.length - 1].t - xs[0].t) / 3600000)
    }
    if (kmh != null) setSpeed(kmh)
    setHere([s.lat, s.lng])
  }
  const locate = () => navigator.geolocation?.getCurrentPosition(take, () => {}, { enableHighAccuracy: true, timeout: 15000 })
  useEffect(() => { locate() }, [])
  // While navigating, follow the position as it changes.
  useEffect(() => {
    if (!watch || !navigator.geolocation) return
    const w = navigator.geolocation.watchPosition(take, () => {}, { enableHighAccuracy: true, maximumAge: 3000 })
    return () => navigator.geolocation.clearWatch(w)
  }, [watch])
  // A new travel mode must hold for about 10 s before it is used, so a burst of speed or a stop
  // at a robot doesn't flip the route back and forth.
  const raw = modeFromSpeed(speed)
  const [stable, setStable] = useState<Mode | null>(null)
  const since = useRef<{ mode: Mode | null; t: number }>({ mode: null, t: 0 })
  useEffect(() => {
    if (raw === stable) { since.current = { mode: raw, t: Date.now() }; return }
    if (since.current.mode !== raw) since.current = { mode: raw, t: Date.now() }
    if (stable === null || Date.now() - since.current.t >= 10000) setStable(raw)
  }, [raw, here?.[0], here?.[1]])
  return { here, locate, speed, detected: stable }
}

/** Road routes from OpenStreetMap data (FOSSGIS OSRM: separate car, bike and foot profiles). */
const ROUTERS: Record<Mode, string[]> = {
  driving: ['https://routing.openstreetmap.de/routed-car/route/v1/driving', 'https://router.project-osrm.org/route/v1/driving'],
  cycling: ['https://routing.openstreetmap.de/routed-bike/route/v1/driving'],
  walking: ['https://routing.openstreetmap.de/routed-foot/route/v1/driving'],
}
const KMH: Record<Mode, number> = { driving: 45, cycling: 15, walking: 4.8 }
/** Further than this in a straight line, no road trip is plausible (wrong location, another
 *  continent): the route servers are not asked, so they aren't kept busy for nothing. */
const MAX_ROUTE_KM = 2500

/** A route, 'none' when every server answered that no road joins the two places, or null when
 *  none could be reached (try again later). */
async function fetchRoute(mode: Mode, from: [number, number], to: { lat: number; lng: number }, signal: AbortSignal): Promise<{ rt: any; viaCar: boolean } | 'none' | null> {
  let answered = 0, noRoute = 0
  const bases = [...ROUTERS[mode].map((b) => ({ b, viaCar: false })), ...(mode === 'driving' ? [] : ROUTERS.driving.map((b) => ({ b, viaCar: true })))]
  for (const { b, viaCar } of bases) {
    try {
      const t = new AbortController()
      const stop = () => t.abort()
      signal.addEventListener('abort', stop)
      const timer = setTimeout(stop, 20000)
      const r = await fetch(`${b}/${from[1]},${from[0]};${to.lng},${to.lat}?overview=full&geometries=geojson&steps=true`, { signal: t.signal }).finally(() => { clearTimeout(timer); signal.removeEventListener('abort', stop) })
      const j = await r.json()
      if (j.routes?.[0]) return { rt: j.routes[0], viaCar }
      answered++
      if (j.code === 'NoRoute' || j.code === 'NoSegment') noRoute++
    } catch { if (signal.aborted) throw new Error('aborted') }
  }
  return answered > 0 && noRoute === answered ? 'none' : null
}

export type Step = RouteStep
export type Trip = { km: number; min: number; steps: Step[] }
export const fmtMin = (m: number) => (m < 60 ? `${Math.max(1, Math.round(m))} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`)

/** Turn-by-turn wording for an OSRM step (OpenStreetMap road data). */
function stepText(st: any): string {
  const t = st.maneuver?.type, mod = st.maneuver?.modifier, road = st.name ? ` onto ${st.name}` : ''
  const dir = mod ? mod.replace('sharp ', 'sharp ').replace('slight ', 'slight ') : ''
  if (t === 'depart') return `Head off${st.name ? ` on ${st.name}` : ''}`
  if (t === 'arrive') return 'Arrive at the location'
  if (t === 'roundabout' || t === 'rotary') return `At the roundabout take exit ${st.maneuver.exit ?? ''}${road}`.replace('exit  ', 'the exit ')
  if (t === 'continue' || t === 'new name') return `Continue${st.name ? ` on ${st.name}` : ' straight'}`
  if (t === 'merge') return `Merge${road}`
  if (t === 'fork') return `Keep ${dir || 'ahead'}${road}`
  if (t === 'end of road') return `At the end of the road turn ${dir}${road}`
  if (dir === 'uturn') return `Make a U-turn${road}`
  if (dir === 'straight') return `Go straight${road}`
  return `Turn ${dir || 'ahead'}${road}`
}

const bearingTo = (from: [number, number], to: { lat: number; lng: number }) => bearing([from[1], from[0]], [to.lng, to.lat])

/** Navigation arrow (points up = direction of travel), lying flat on the map. */
const NAV_ARROW = `<svg viewBox="0 0 48 48" width="64" height="64" aria-hidden="true">
<circle cx="24" cy="24" r="21" fill="#FFFFFF" opacity=".22"/>
<path d="M24 6 L38 38 L24 30.5 L10 38 Z" fill="#000000" transform="translate(0 1.6)" opacity=".35"/>
<path d="M24 6 L38 38 L24 30.5 L10 38 Z" fill="#FFFFFF" stroke="#ffffff" stroke-width="2.6" stroke-linejoin="round"/>
<path d="M24 6 L24 30.5 L10 38 Z" fill="#ffffff" opacity=".22"/>
</svg>`

const VEHICLE: Record<Mode, string> = {
  driving: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/></svg>',
  cycling: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>',
  walking: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13" cy="4" r="2"/><path d="m9 20 3-6 3 3v5"/><path d="m6 12 3-4 4 1 3 3 3 1"/><path d="M9 8 8 14"/></svg>',
}

// ------------------------------------------------------------------ layout

const PANEL_KEY = 'co.mapPanel'
/** Side panel open / closed: one setting for every map page, remembered in this browser. */
export function usePanelOpen(): [boolean, (v: boolean) => void] {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(PANEL_KEY) !== 'closed' } catch { return true } })
  const set = (v: boolean) => { setOpen(v); try { localStorage.setItem(PANEL_KEY, v ? 'open' : 'closed') } catch { /* private mode */ } }
  return [open, set]
}

/** The small arrow on the panel's edge that slides it in and out. */
export function PanelToggle({ open, onChange }: { open: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" className="co-panel-toggle absolute left-0 top-1/2 z-20 hidden -translate-y-1/2 md:flex" onClick={() => onChange(!open)}
      aria-expanded={open} aria-label={open ? 'Hide the side panel' : 'Show the side panel'} title={open ? 'Hide panel' : 'Show panel'}>
      {open ? <ChevronLeft aria-hidden className="h-4 w-4" /> : <ChevronRight aria-hidden className="h-4 w-4" />}
    </button>
  )
}

/** Panel + map. The map clips its own pins, and the panel sits above it, so nothing on the map
 *  ever shows over the panel. On wide screens the panel slides away with the arrow. */
export function MapSplit({ panel, map, panelWidth = 340 }: { panel: ReactNode; map: ReactNode; panelWidth?: number }) {
  const [open, setOpen] = usePanelOpen()
  return (
    <div className="co-locmap overflow-hidden rounded-[28px] border border-line bg-surface shadow-lift md:h-full">
      <div className={`co-split grid h-[calc(100dvh-150px)] min-h-[420px] grid-cols-1 grid-rows-[minmax(0,1fr)] md:h-full md:[grid-template-columns:var(--panel)_minmax(0,1fr)] ${open ? '' : 'is-closed'}`} style={{ ['--panel' as any]: open ? `${panelWidth}px` : '0px' }}>
        <aside className="co-split-panel relative z-10 flex min-h-0 flex-col overflow-hidden border-b border-line bg-surface md:border-b-0 md:border-r" aria-hidden={!open || undefined} {...({ inert: !open ? '' : undefined } as any)}>
          <div className="co-panel-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain md:w-[var(--panel-w)]" style={{ ['--panel-w' as any]: `${panelWidth}px` }}>{panel}</div>
        </aside>
        <div className="relative isolate min-h-[420px] overflow-hidden">
          {map}
          <PanelToggle open={open} onChange={setOpen} />
        </div>
      </div>
    </div>
  )
}

export function PanelHeader({ title, back, action }: { title: string; back?: string | (() => void); action?: ReactNode }) {
  const nav = useNavigate()
  return (
    <div className="sticky top-0 z-10 flex items-center gap-3 bg-surface px-4 pb-3 pt-4">
      <button className="co-icon-btn" aria-label="Back" title="Back" onClick={() => (typeof back === 'string' ? nav(back) : back ? back() : nav(-1))}><ArrowLeft aria-hidden className="h-4 w-4" /></button>
      <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
        <CoreOpsMark className="h-7 w-7" round={9} />
        <h1 className="truncate text-[15px] font-semibold text-ink-strong">{title}</h1>
      </div>
      <div className="flex min-w-8 justify-end">{action}</div>
    </div>
  )
}

/** A titled block inside a panel. */
export function PanelSection({ title, description, actions, children }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-line px-4 py-4 first:border-t-0">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div><h2 className="text-[14px] font-semibold text-ink-strong">{title}</h2>{description && <p className="mt-0.5 text-[12px] text-ink-3">{description}</p>}</div>
        {actions}
      </div>
      {children}
    </section>
  )
}

// ------------------------------------------------------------------ map

type MapProps = {
  locations: Loc[]
  selected?: string | null
  onSelect?: (id: string | null) => void
  here?: [number, number] | null
  onLocate?: () => void
  /** Card for the selected location; default is the location card with "More Details". */
  card?: (l: Loc, info: { distance: string | null; eta: string | null; close: () => void }) => ReactNode
  /** Picking a position: a draggable pin; clicks on the map move it. */
  pick?: { lat: number | null; lng: number | null; onPick: (lat: number, lng: number) => void }
  /** Fly to the selected location (off for the picker). */
  follow?: boolean
  /** In-app navigation: frame the whole route and keep it updated as you move. */
  navigating?: boolean
  onTrip?: (t: Trip | null) => void
  /** How you travel: decides the road route and the arrival time. */
  mode?: Mode
  /** Live navigation: where you are along the route, which turn is next, what you've passed. */
  onProgress?: (p: Progress) => void
  /** Street view: coverage on the map, where the viewer stands, and clicks move it. */
  street?: { token: string; at: { lat: number; lng: number; bearing: number } | null; onPick: (lat: number, lng: number) => void } | null
}

export function LocationsMap({ locations, selected, onSelect, here = null, onLocate, card, pick, follow = true, navigating = false, onTrip, mode = 'driving', street = null, onProgress }: MapProps) {
  const box = useRef<HTMLDivElement>(null)
  const [satellite, setSatellite] = useState(false)
  const [status, setStatus] = usePinStatus()
  const route = useRef<any>(null)
  const driven = useRef<any>(null)
  const drawRoute = (m: MLMap, geom?: any, done?: any) => {
    if (geom !== undefined) route.current = geom
    if (done !== undefined || geom === null) driven.current = done ?? null
    if (!m.isStyleLoaded()) { m.once('idle', () => drawRoute(m)); return }
    const line = (g: any): any => ({ type: 'Feature', properties: {}, geometry: g ?? { type: 'LineString', coordinates: [] } })
    const src = m.getSource('route') as maplibregl.GeoJSONSource | undefined
    if (src) { src.setData(line(route.current)); (m.getSource('route-done') as maplibregl.GeoJSONSource).setData(line(driven.current)); return }
    m.addSource('route-done', { type: 'geojson', data: line(driven.current) })
    m.addSource('route', { type: 'geojson', data: line(route.current) })
    m.addLayer({ id: 'route-done', type: 'line', source: 'route-done', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#8a8a94', 'line-width': 3, 'line-opacity': 0.75, 'line-dasharray': [1.5, 1.5] } })
    m.addLayer({ id: 'route-glow', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ROUTE, 'line-width': 14, 'line-opacity': 0.22, 'line-blur': 2 } })
    m.addLayer({ id: 'route-edge', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ROUTE_EDGE, 'line-width': 7.5 } })
    m.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ROUTE, 'line-width': 5 } })
  }
  const [theme] = useTheme()
  const startAt = pick && pick.lat != null && pick.lng != null ? { center: [pick.lng, pick.lat] as [number, number], zoom: 15 } : {}
  const { map, ready, offline } = useCoreOpsMap(box, { satellite, onStyle: (m) => drawRoute(m), look: navigating && theme === 'dark' ? 'nav' : null, controls: false, ...startAt })
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const [trip, setTripState] = useState<Trip | null>(null)
  const tripCb = useRef(onTrip)
  tripCb.current = onTrip
  const setTrip = (t: Trip | null) => { setTripState(t); tripCb.current?.(t) }
  const sel = locations.find((l) => l.id === selected) ?? null
  const cb = useRef(onSelect)
  cb.current = onSelect

  // Markers.
  const markers = useRef<maplibregl.Marker[]>([])
  const fitted = useRef(false)
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    markers.current.forEach((mk) => mk.remove())
    // While navigating only the destination's pin stays (same design), so nothing hides the road.
    markers.current = locations.filter((l) => !navigating || l.id === selected).map((l) => {
      const el = pinElement(l.loc_type, l.score != null ? String(l.score) : '—', `${l.name}, ${band(l.score).label}`, l.id === selected, l.score)
      el.addEventListener('click', (e) => { e.stopPropagation(); cb.current?.(l.id) })
      if (pick) el.style.opacity = '0.55'
      return new maplibregl.Marker({ element: el, anchor: 'top' }).setLngLat([l.lng, l.lat]).addTo(m)
    })
    if (!fitted.current && !selected && !pick && locations.length > 1) {
      const b = new maplibregl.LngLatBounds()
      locations.forEach((l) => b.extend([l.lng, l.lat]))
      m.fitBounds(b, { padding: 70, maxZoom: 12, duration: 0 })
      fitted.current = true
    }
  }, [ready, locations, selected, navigating])

  // Click empty map: clear the selection, or move the pin when picking.
  const pickCb = useRef(pick?.onPick)
  pickCb.current = pick?.onPick
  const streetCb = useRef(street?.onPick)
  streetCb.current = street?.onPick
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    if (pick) m.getCanvas().style.cursor = 'crosshair'
    const click = (e: maplibregl.MapMouseEvent) => {
      if ((e.originalEvent.target as HTMLElement).closest('.co-pin')) return
      if (pickCb.current) pickCb.current(+e.lngLat.lat.toFixed(6), +e.lngLat.lng.toFixed(6))
      else if (streetCb.current) streetCb.current(e.lngLat.lat, e.lngLat.lng)
      else cb.current?.(null)
    }
    m.on('click', click)
    return () => { m.off('click', click) }
  }, [ready])

  // Picker pin.
  const pin = useRef<maplibregl.Marker | null>(null)
  useEffect(() => {
    const m = map.current
    if (!m || !ready || !pick) return
    if (pick.lat == null || pick.lng == null || Number.isNaN(pick.lat) || Number.isNaN(pick.lng)) { pin.current?.remove(); pin.current = null; return }
    const first = !pin.current
    if (!pin.current) {
      const el = pinElement('pin', null, 'Location pin — drag to adjust', true)
      el.classList.add('co-pin-pick')
      pin.current = new maplibregl.Marker({ element: el, anchor: 'top', draggable: true }).setLngLat([pick.lng, pick.lat]).addTo(m)
      pin.current.on('dragend', () => { const p = pin.current!.getLngLat(); pickCb.current?.(+p.lat.toFixed(6), +p.lng.toFixed(6)) })
    } else pin.current.setLngLat([pick.lng, pick.lat])
    if (first || !m.getBounds().contains([pick.lng, pick.lat])) m.flyTo({ center: [pick.lng, pick.lat], zoom: Math.max(m.getZoom(), 15), duration: 0 })
  }, [ready, pick?.lat, pick?.lng])

  // You are here: a dot, or while navigating a navigation arrow lying flat on the road, pointing the
  // way you travel (car, bike or walking). It glides between GPS updates and turns with the road.
  const meMk = useRef<maplibregl.Marker | null>(null)
  const meKind = useRef('')
  const glide = useRef<{ from: [number, number]; to: [number, number]; h0: number; h1: number; t0: number; raf: number }>({ from: [0, 0], to: [0, 0], h0: 0, h1: 0, t0: 0, raf: 0 })
  const [vehicleAt, setVehicleAt] = useState<{ p: [number, number]; heading: number | null } | null>(null)
  useEffect(() => {
    const m = map.current
    if (!m || !ready || !here) { meMk.current?.remove(); meMk.current = null; return }
    const kind = navigating ? 'arrow' : 'dot'
    // On the road from the start: before the first move, snap your position onto the route.
    const wait = navigating && plan.current && !vehicleAt ? waitAtStart(plan.current.route, here) : null
    const snap = wait ? { point: wait.point, heading: wait.heading, offKm: 0 } : navigating && plan.current && !vehicleAt ? locate(plan.current.route, [here[1], here[0]]) : null
    const at: [number, number] = navigating && vehicleAt ? vehicleAt.p : snap && snap.offKm < 0.3 ? snap.point : [here[1], here[0]]
    const heading = vehicleAt?.heading ?? snap?.heading ?? (sel ? bearingTo(here, sel) : 0)
    if (!meMk.current || meKind.current !== kind) {
      meMk.current?.remove()
      cancelAnimationFrame(glide.current.raf)
      const el = document.createElement('span')
      if (navigating) {
        el.className = 'co-navarrow'
        el.title = 'You'
        el.innerHTML = NAV_ARROW
        meMk.current = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'viewport' }).setLngLat(at).setRotation(heading).addTo(m)
      } else {
        el.className = 'co-me'
        el.title = 'You are here'
        meMk.current = new maplibregl.Marker({ element: el }).setLngLat(at).addTo(m)
      }
      meKind.current = kind
      glide.current = { ...glide.current, from: at, to: at, h0: heading, h1: heading, t0: 0 }
      return
    }
    if (kind === 'dot') { meMk.current.setLngLat(at); return }
    // Glide from where the arrow is now to the new fix over ~1 s (shortest turn).
    const g = glide.current
    const mk = meMk.current
    const cur = mk.getLngLat()
    const h0 = mk.getRotation()
    cancelAnimationFrame(g.raf)
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const dh = ((heading - h0 + 540) % 360) - 180
    const t0 = performance.now()
    const step = (t: number) => {
      const k = reduce ? 1 : Math.min(1, (t - t0) / 1000)
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2
      mk.setLngLat([cur.lng + (at[0] - cur.lng) * e, cur.lat + (at[1] - cur.lat) * e]).setRotation(h0 + dh * e)
      if (k < 1) g.raf = requestAnimationFrame(step)
    }
    g.raf = requestAnimationFrame(step)
  }, [ready, here, navigating, mode, vehicleAt, trip])
  useEffect(() => () => cancelAnimationFrame(glide.current.raf), [])

  // Selected: fly there, keep the card next to it, fetch the road route from you.
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    if (!sel || pick) { setPos(null); plan.current = null; drawRoute(m, null); setTrip(null); return }
    if (follow && !navigating) m.flyTo({ center: [sel.lng, sel.lat], zoom: Math.max(m.getZoom(), 12.5), offset: [-120, 40], duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900 })
    const place = () => { const p = m.project([sel.lng, sel.lat]); setPos({ x: p.x, y: p.y }) }
    place()
    m.on('move', place)
    return () => { m.off('move', place) }
  }, [ready, selected, navigating])

  // Road route for the travel mode. Never a straight line: until a road route arrives it keeps
  // trying (every 6 s). While navigating, your position is snapped to the route to track progress;
  // leaving the road by more than 70 m fetches a new route from where you are.
  const plan = useRef<{ key: string; route: Route; viaCar: boolean } | null>(null)
  const prog = useRef<Progress | null>(null)
  const progCb = useRef(onProgress)
  progCb.current = onProgress
  const [follow2, setFollow2] = useState(true)
  const lastReroute = useRef(0)
  const hereRef = useRef(here)
  hereRef.current = here
  const [attempt, setAttempt] = useState(0)
  const key = sel && !pick ? `${sel.id}|${mode}|${navigating}` : ''

  const emit = (p: Progress) => { prog.current = p; progCb.current?.(p) }
  const startProgress = (route: Route | null, status: Progress['status']): Progress =>
    ({ status, route, alongKm: 0, remainingKm: route?.km ?? 0, remainingMin: route?.min ?? 0, current: route ? Math.min(1, route.steps.length - 1) : 0, reachedAt: { 0: Date.now() }, startedAt: prog.current?.startedAt ?? Date.now(), heading: null })

  // Fetch (and re-fetch on failure) when the destination, the mode or navigation changes.
  useEffect(() => {
    const m = map.current
    if (!m || !ready || !key || !sel) return
    const from = hereRef.current
    if (!from) { emit(startProgress(null, 'finding')); return }
    if (plan.current?.key === key && attempt === 0) return
    const ctl = new AbortController()
    if (!plan.current || plan.current.key !== key) { drawRoute(m, null); setTrip(null); emit(startProgress(null, attempt ? 'retrying' : 'finding')) }
    let retry: ReturnType<typeof setTimeout> | undefined
    const savedKey = `${sel.id}|${mode}`
    // No connection: use the copy saved when this journey was last planned (route + every turn).
    const fromSaved = async () => {
      const saved = await savedRouteFor(savedKey)
      if (!saved || ctl.signal.aborted) return false
      apply(saved.route, false)
      return true
    }
    const apply = (route: Route, viaCar: boolean) => {
      const fresh = plan.current?.key !== key
      plan.current = { key, route, viaCar }
      setTrip({ km: route.km, min: route.min, steps: route.steps })
      drawRoute(m, { type: 'LineString', coordinates: route.coords }, { type: 'LineString', coordinates: [] })
      emit({ ...startProgress(route, 'on-route'), reachedAt: fresh ? { 0: Date.now() } : prog.current?.reachedAt ?? { 0: Date.now() } })
      if (fresh || !navigating) {
        fitJourney(m, route.coords, true)
        setFollow2(false)
        // Then drop in behind the vehicle at street level, facing the road ahead.
        if (navigating) { clearTimeout(dropIn.current); dropIn.current = setTimeout(() => { const h = hereRef.current; if (!h) return; const at = waitAtStart(route, h) ?? locate(route, [h[1], h[0]]); setFollow2(true); chase(m, at.point, at.heading, 1600) }, 2200) }
      }
      // Save the map along this journey, its turns and the destination for offline use.
      if (navigating) cacheJourney(savedKey, sel.name, mode, { id: sel.id, name: sel.name, lat: sel.lat, lng: sel.lng }, route).catch(() => {})
    }
    const noRoute = () => { plan.current = null; drawRoute(m, null); setTrip(null); emit({ ...startProgress(null, 'no-route'), remainingKm: dist([from[1], from[0]], [sel.lng, sel.lat]) }) }
    ;(async () => {
      if (!navigator.onLine && await fromSaved()) return
      if (dist([from[1], from[0]], [sel.lng, sel.lat]) > MAX_ROUTE_KM) { noRoute(); return }
      const res = await fetchRoute(mode, from, sel, ctl.signal).catch(() => null)
      if (ctl.signal.aborted) return
      // No road joins the two places: say so once instead of asking again every few seconds.
      if (res === 'none') { noRoute(); return }
      if (!res) {
        if (!navigator.onLine) markOffline()
        if (plan.current?.key !== key && await fromSaved()) return
        if (ctl.signal.aborted) return
        emit({ ...(prog.current ?? startProgress(null, 'retrying')), status: plan.current?.key === key ? (navigator.onLine ? 'on-route' : 'off-route-offline') : 'retrying' })
        retry = setTimeout(() => setAttempt((a) => a + 1), navigator.onLine ? 6000 : 15000)
        return
      }
      markOnline()
      apply(buildRoute(res.rt, stepText, res.viaCar ? (k) => (k / KMH[mode]) * 60 : undefined), res.viaCar)
    })()
    return () => { ctl.abort(); if (retry) clearTimeout(retry) }
  }, [ready, key, attempt, !!here])
  useEffect(() => { setAttempt(0) }, [key])

  // Track progress as you move.
  useEffect(() => {
    const m = map.current
    const pl = plan.current
    if (!m || !ready || !navigating || !here || !pl || pl.key !== key) return
    const r = pl.route
    // Arrived: the journey is over; walking on from the car is not "leaving the route".
    if (prog.current?.status === 'arrived' && prog.current.route === r) { setVehicleAt({ p: [here[1], here[0]], heading: null }); return }
    const at = locate(r, [here[1], here[0]])
    // Not started yet (you haven't moved along the route) and within 500 m of where it begins:
    // the route starts at the nearest road, so wait there instead of calling it "off the route".
    const waiting = waitAtStart(r, here)
    if (waiting) {
      setVehicleAt({ p: waiting.point, heading: waiting.heading })
      emit({ ...(prog.current?.route === r ? prog.current : startProgress(r, 'on-route')), status: 'on-route', heading: waiting.heading })
      return
    }
    if (at.offKm > 0.07) {
      setVehicleAt({ p: [here[1], here[0]], heading: null })
      // Offline: no new route can be calculated. Say so honestly; recalculate when back online.
      if (!navigator.onLine) { if (prog.current?.status !== 'off-route-offline') emit({ ...(prog.current ?? startProgress(r, 'off-route-offline')), status: 'off-route-offline' }); return }
      if (Date.now() - lastReroute.current > 10000) { lastReroute.current = Date.now(); emit({ ...(prog.current ?? startProgress(r, 'rerouting')), status: 'rerouting' }); setAttempt((a) => a + 1) }
      return
    }
    const { done, ahead } = splitAt(r, at.seg, at.point)
    drawRoute(m, { type: 'LineString', coordinates: ahead }, { type: 'LineString', coordinates: done })
    setVehicleAt({ p: at.point, heading: at.heading })
    const current = nextStep(r, at.alongKm)
    const before = prog.current
    const reachedAt = { ...(before?.reachedAt ?? {}) }
    for (let k = 0; k < current; k++) if (!reachedAt[k]) reachedAt[k] = Date.now()
    const remainingKm = Math.max(0, r.km - at.alongKm)
    const arrived = remainingKm < 0.03
    if (arrived && !reachedAt[r.steps.length - 1]) reachedAt[r.steps.length - 1] = Date.now()
    emit({ status: arrived ? 'arrived' : 'on-route', route: r, alongKm: at.alongKm, remainingKm, remainingMin: r.min * (remainingKm / Math.max(r.km, 0.001)), current, reachedAt, startedAt: before?.startedAt ?? Date.now(), heading: at.heading })
    if (follow2) chase(m, at.point, at.heading, 1000)
  }, [ready, navigating, here?.[0], here?.[1], key, plan.current])

  /** Before you've moved along the route: its start point and first direction, if you're near it. */
  function waitAtStart(r: Route, h: [number, number]) {
    if ((prog.current?.alongKm ?? 0) > 0.02) return null
    const at = locate(r, [h[1], h[0]])
    if (at.offKm <= 0.03 && at.alongKm > 0.02) return null // already on the road, further along
    if (dist([h[1], h[0]], r.coords[0]) > 0.5) return null
    let k = 0
    while (k < r.coords.length - 2 && dist(r.coords[k], r.coords[k + 1]) < 0.001) k++
    return { point: r.coords[0], heading: bearing(r.coords[k], r.coords[k + 1] ?? r.coords[k]) }
  }

  /** Navigation camera: tilted, behind the vehicle, turned to the direction of travel, with the
   *  vehicle in the lower part of the view so the road ahead shows. Faster = a little further out. */
  const dropIn = useRef<any>(undefined)
  function chase(m: MLMap, p: [number, number], heading: number, ms: number) {
    const H = box.current?.clientHeight ?? 600
    const zoom = mode === 'walking' ? 17.8 : mode === 'cycling' ? 17.4 : 17
    m.easeTo({ center: p, bearing: heading, pitch: 58, zoom, padding: { top: Math.round(H * 0.42), bottom: 24, left: 0, right: 0 }, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms, easing: (t) => t, essential: true })
  }
  // Leaving navigation: back to the flat map.
  useEffect(() => {
    const m = map.current
    if (!m || !ready || navigating) return
    clearTimeout(dropIn.current)
    if (m.getPitch() || m.getBearing()) m.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 600 })
  }, [ready, navigating])

  /** Camera on the journey: start, route and destination in view, clear of the controls on the
   *  right. Short trips zoom in close; long ones further out. */
  function fitJourney(m: MLMap, coords: [number, number][], animate: boolean) {
    if (!coords.length) return
    m.setPadding({ top: 0, bottom: 0, left: 0, right: 0 })
    const b = new maplibregl.LngLatBounds()
    coords.forEach((c) => b.extend(c))
    if (sel) b.extend([sel.lng, sel.lat])
    const w = box.current?.clientWidth ?? 800
    const pad = Math.max(40, Math.min(90, w * 0.08))
    m.fitBounds(b, { padding: { top: pad + 20, bottom: pad + 30, left: pad, right: pad + 56 }, maxZoom: 17, pitch: 0, bearing: 0, duration: animate && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 1200 : 700, essential: true } as any)
  }

  // Back online: recalculate only if the journey needs it (left the route, or no route yet).
  // The session carries on: progress and passed turns are kept.
  useEffect(() => {
    const back = () => { markOnline(); const st = prog.current?.status; if (st === 'off-route-offline' || st === 'retrying' || st === 'finding') { lastReroute.current = Date.now(); setAttempt((a) => a + 1) } }
    window.addEventListener('online', back)
    return () => window.removeEventListener('online', back)
  }, [])
  useEffect(() => { registerMapWorker() }, [])

  // Dragging the map stops following you; the recenter button resumes it.
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    const stop = (e: any) => { if (e.originalEvent) setFollow2(false) }
    m.on('dragstart', stop)
    return () => { m.off('dragstart', stop) }
  }, [ready])

  // Street view: Mapillary coverage lines and the viewer's position and direction.
  const svMk = useRef<maplibregl.Marker | null>(null)
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    const add = () => {
      if (!street) { if (m.getLayer('sv-cover')) m.removeLayer('sv-cover'); if (m.getSource('sv')) m.removeSource('sv'); return }
      if (m.getSource('sv')) return
      m.addSource('sv', { type: 'vector', tiles: [`https://tiles.mapillary.com/maps/vtp/mly1_public/2/{z}/{x}/{y}?access_token=${encodeURIComponent(street.token)}`], minzoom: 6, maxzoom: 14 })
      m.addLayer({ id: 'sv-cover', type: 'line', source: 'sv', 'source-layer': 'sequence', layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#7DB7FF', 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.6, 14, 2.2, 18, 4], 'line-opacity': 0.55 } }, m.getLayer('route-glow') ? 'route-glow' : undefined)
      m.getCanvas().style.cursor = street ? 'pointer' : ''
    }
    if (m.isStyleLoaded()) add(); else m.once('idle', add)
    m.on('style.load', add)
    return () => { m.off('style.load', add) }
  }, [ready, !!street, street?.token, satellite])
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    const at = street?.at
    if (!at) { svMk.current?.remove(); svMk.current = null; return }
    if (!svMk.current) {
      const el = document.createElement('span')
      el.className = 'co-sv'
      el.title = 'Street view is looking from here'
      el.innerHTML = '<span class="co-sv-cone"></span><span class="co-sv-dot"></span>'
      svMk.current = new maplibregl.Marker({ element: el, rotationAlignment: 'map' }).setLngLat([at.lng, at.lat]).addTo(m)
    }
    svMk.current.setLngLat([at.lng, at.lat]).setRotation(at.bearing)
    if (!m.getBounds().contains([at.lng, at.lat])) m.easeTo({ center: [at.lng, at.lat], duration: 400 })
  }, [ready, street?.at?.lat, street?.at?.lng, street?.at?.bearing])

  const eta = trip ? fmtMin(trip.min) : null
  const distance = fmtKm(trip?.km ?? (sel ? km(here, sel) : null))
  const W = box.current?.clientWidth ?? 800, H = box.current?.clientHeight ?? 600
  return (
    <>
      <div ref={box} style={MAP_BOX_STYLE} className={status ? 'co-status-on' : ''} role="region" aria-label={pick ? 'Map: click or drag the pin to set the position' : 'Map of locations in Zimbabwe'} />
      {navigating ? <ConnectionPill routeId={plan.current?.route.id ?? null} /> : <OfflineNote show={offline} />}
      <div className="absolute right-3 top-3 z-10 flex flex-col gap-2">
        {onLocate && <button className="co-icon-btn bg-surface shadow-pop" aria-label="Show my location" title="My location" onClick={() => { onLocate(); if (here) map.current?.flyTo({ center: [here[1], here[0]], zoom: 12 }) }}><LocateFixed aria-hidden className="h-4 w-4" /></button>}
        {locations.length > 0 && <PinStatusToggle on={status} onChange={setStatus} />}

        <button className="co-icon-btn bg-surface shadow-pop" aria-pressed={satellite} aria-label={satellite ? 'Map view' : 'Satellite view'} title={satellite ? 'Map' : 'Satellite'} onClick={() => setSatellite(!satellite)}><Layers aria-hidden className="h-4 w-4" /></button>
      </div>
      <div className="co-mapctl absolute bottom-12 right-3 z-10 flex flex-col items-end gap-2">
        {navigating && plan.current && (
          <button className="co-icon-btn bg-surface shadow-pop" aria-label="Show the whole route" title="Whole route" onClick={() => { const m = map.current; if (m && plan.current) { setFollow2(false); fitJourney(m, plan.current.route.coords, true) } }}><RouteIcon aria-hidden className="h-4 w-4" /></button>
        )}
        {(navigating || here) && (
          <button className="co-icon-btn bg-surface shadow-pop" aria-pressed={navigating ? follow2 : undefined} aria-label={navigating ? 'Follow my vehicle' : 'Show my location'} title={navigating ? (follow2 ? 'Following you' : 'Follow me') : 'My location'}
            onClick={() => {
              const m = map.current
              if (!m) return
              if (navigating && vehicleAt) { setFollow2(true); chase(m, vehicleAt.p, vehicleAt.heading ?? m.getBearing(), 900) }
              else if (navigating && here && plan.current) { setFollow2(true); const at = locate(plan.current.route, [here[1], here[0]]); chase(m, at.point, at.heading, 900) }
              else if (here) m.flyTo({ center: [here[1], here[0]], zoom: 14 })
            }}>
            <Navigation aria-hidden className="h-4 w-4" />
          </button>
        )}
        <div className="co-zoom flex flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-pop" role="group" aria-label="Zoom">
          <button aria-label="Zoom in" title="Zoom in" onClick={() => map.current?.zoomIn()}><Plus aria-hidden className="h-4 w-4" /></button>
          <span aria-hidden className="co-zoom-sep" />
          <button aria-label="Zoom out" title="Zoom out" onClick={() => map.current?.zoomOut()}><Minus aria-hidden className="h-4 w-4" /></button>
        </div>
      </div>
      {sel && pos && !pick && !navigating && (
        <FloatingCard x={pos.x} y={pos.y} w={W} h={H}>
          {(card ?? defaultCard)(sel, { distance, eta, close: () => cb.current?.(null) })}
        </FloatingCard>
      )}
    </>
  )
}

/** Connection / offline map state during navigation (Online, Offline – using saved map, Downloading, Partially saved). */
function ConnectionPill({ routeId }: { routeId: string | null }) {
  const st = useOfflineStatus()
  const dl = st.download && st.download.routeId === routeId ? st.download : null
  const saved = routeId ? st.saved[routeId] : undefined
  const [tone, label, detail] = dl
    ? ['busy', `Downloading offline map ${Math.round((dl.done / Math.max(1, dl.total)) * 100)}%`, `${fmtBytes(dl.bytes)} saved so far`]
    : !st.online
      ? saved?.complete ? ['off', 'Offline – using saved map', 'Directions continue from the saved route.'] : ['warn', 'Offline – map partly saved', 'Some map areas may be blank; directions continue.']
      : saved && !saved.complete ? ['warn', 'Online – map partly saved', `${saved.failed} map pieces couldn’t be saved.`]
      : saved?.complete ? ['ok', 'Online – offline map ready', fmtBytes(saved.bytes)] : ['ok', 'Online', 'Connected']
  const dot = { ok: 'rgb(var(--c-success))', busy: 'rgb(var(--c-ink-strong))', off: 'rgb(var(--c-ink-3))', warn: 'rgb(var(--c-warning))' }[tone]
  return (
    <div role="status" aria-live="polite" title={detail} className="absolute left-3 top-3 z-10 flex items-center gap-2 rounded-xl border border-line bg-surface/95 px-3 py-1.5 text-[12px] font-medium text-ink-strong shadow-pop backdrop-blur">
      <span aria-hidden className={`h-2 w-2 rounded-full ${tone === 'busy' ? 'animate-pulse' : ''}`} style={{ background: dot }} />{label}
    </div>
  )
}

function FloatingCard({ x, y, w, h, children }: { x: number; y: number; w: number; h: number; children: ReactNode }) {
  const CW = 300, CH = 260
  const left = Math.min(Math.max(12, x + 28), w - CW - 12)
  const top = Math.min(Math.max(12, y - 40), h - CH - 12)
  return <div className="co-loccard absolute z-10 rounded-2xl border border-white/10 p-4 text-white shadow-pop" style={{ left, top, width: CW }} role="dialog">{children}</div>
}

/** The selected-location card (dark in both themes, like the reference). */
export function LocationCardBody({ l, distance, eta, close, more, moreLabel = 'More Details', navigate, headline, bullets }: {
  l: Loc; distance: string | null; eta: string | null; close: () => void; more?: () => void; moreLabel?: string; navigate?: () => void; headline?: string; bullets?: string[]
}) {
  const b = band(l.score)
  return (
    <>
      <div className="flex items-start gap-3">
        <TypeAvatar type={l.loc_type} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold">{l.name}</span>
          <span className="block text-[11px] text-white/55">{distance ?? l.province}{eta ? ` · ${eta} drive` : ''} <span aria-hidden>•</span> <span style={{ color: b.color }}>{b.label}</span></span>
        </span>
        <button className="rounded-lg p-1 text-white/50 hover:bg-white/10 hover:text-white" aria-label="Close" onClick={close}><X aria-hidden className="h-4 w-4" /></button>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-1.5 text-[11px]">
        <span className="co-chip" title="Latest inspection score"><ShieldCheck aria-hidden className="h-3.5 w-3.5" />{l.score ?? '—'}{l.score != null ? '%' : ''}</span>
        <span className="co-chip" title="Tellers"><Users aria-hidden className="h-3.5 w-3.5" />{l.tellers ?? '—'}</span>
        <span className="co-chip" title="Last inspection"><CalendarCheck aria-hidden className="h-3.5 w-3.5" />{l.last_inspection ? date(l.last_inspection).replace(/ \d{4}$/, '') : '—'}</span>
      </div>
      <p className="mt-3 text-[14px] font-semibold leading-snug">{headline ?? `${l.loc_type} in ${l.province}`}</p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11.5px] leading-relaxed text-white/60">
        {(bullets ?? [
          `${l.partner_status === 'Stand-alone' ? 'Stand-alone location' : `Third-party partner: ${l.partner_name}`}${l.head_teller ? ` · head teller ${l.head_teller}` : ''}.`,
          ...(l.managers ? [`Provincial manager${String(l.managers).includes(',') ? 's' : ''}: ${l.managers}.`] : []),
        ]).map((t) => <li key={t}>{t}</li>)}
      </ul>
      {navigate && !more && <button className="mt-3.5 flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium text-[#111114] transition hover:opacity-90" style={{ background: "#fff", color: "#111114" }} onClick={navigate}><Navigation aria-hidden className="h-3.5 w-3.5" />Navigate</button>}
      {navigate && more && <div className="mt-3.5 grid grid-cols-2 gap-2">
        <button className="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium text-[#111114] transition hover:opacity-90" style={{ background: "#fff", color: "#111114" }} onClick={navigate}><Navigation aria-hidden className="h-3.5 w-3.5" />Navigate</button>
        <button className="h-10 cursor-pointer rounded-xl border border-white/15 bg-white/5 text-[13px] font-medium text-white transition hover:bg-white/10" onClick={more}>{moreLabel}</button>
      </div>}
      {more && !navigate && <button className="mt-3.5 h-10 w-full cursor-pointer rounded-xl border border-white/15 bg-white/5 text-[13px] font-medium text-white transition hover:bg-white/10" onClick={more}>{moreLabel}</button>}
    </>
  )
}

function defaultCard(l: Loc, info: { distance: string | null; eta: string | null; close: () => void }) {
  return <DefaultCard l={l} {...info} />
}
function DefaultCard({ l, distance, eta, close }: { l: Loc; distance: string | null; eta: string | null; close: () => void }) {
  const nav = useNavigate()
  return <LocationCardBody l={l} distance={distance} eta={eta} close={close} more={() => nav(`/compliance/${l.id}`)} navigate={() => nav(`/compliance/${l.id}?navigate=1`)} />
}
