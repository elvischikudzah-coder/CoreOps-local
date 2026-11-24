// The Booths & Branches design, shared by every compliance page: a panel on the left and the
// CoreOps map on the right (MapLibre + OpenStreetMap data from OpenFreeMap, locked to Zimbabwe).
//   MapSplit       — the two-column card (panel scrolls on its own)
//   PanelHeader    — back · mark + title · optional action
//   LocationsMap   — round markers with score chips, the selected location's card, the road route
//                    from you, an optional draggable pin for picking a position, satellite toggle
import { ReactNode, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Building2, CalendarCheck, House, Layers, LocateFixed, Navigation, ShieldCheck, Store, Users, X } from 'lucide-react'
import { CoreOpsMark } from '@/shared/components/logo'
import { date } from '@/shared/lib/format'
import { MAP_BOX_STYLE, OfflineNote, maplibregl, useCoreOpsMap, type MLMap } from '@/shared/lib/maplibre'
import { pinElement } from '@/features/operations/map'

export type Loc = any
export const ROUTE = '#5EE6B0'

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
export function useHere(watch = false) {
  const [here, setHere] = useState<[number, number] | null>(null)
  const locate = () => navigator.geolocation?.getCurrentPosition((p) => setHere([p.coords.latitude, p.coords.longitude]), () => {}, { enableHighAccuracy: true, timeout: 15000 })
  useEffect(() => { locate() }, [])
  // While navigating, follow the position as it changes.
  useEffect(() => {
    if (!watch || !navigator.geolocation) return
    const w = navigator.geolocation.watchPosition((p) => setHere([p.coords.latitude, p.coords.longitude]), () => {}, { enableHighAccuracy: true, maximumAge: 5000 })
    return () => navigator.geolocation.clearWatch(w)
  }, [watch])
  return { here, locate }
}

export type Step = { text: string; km: number; name: string }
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

// ------------------------------------------------------------------ layout

export function MapSplit({ panel, map, panelWidth = 340 }: { panel: ReactNode; map: ReactNode; panelWidth?: number }) {
  return (
    <div className="co-locmap overflow-hidden rounded-[28px] border border-line bg-surface shadow-lift">
      <div className="grid h-[calc(100dvh-170px)] min-h-[560px] grid-cols-1 md:[grid-template-columns:var(--panel)_minmax(0,1fr)]" style={{ ['--panel' as any]: `${panelWidth}px` }}>
        <aside className="flex min-h-0 flex-col border-b border-line md:border-b-0 md:border-r">{panel}</aside>
        <div className="relative min-h-[420px]">{map}</div>
      </div>
    </div>
  )
}

export function PanelHeader({ title, back, action }: { title: string; back?: string | (() => void); action?: ReactNode }) {
  const nav = useNavigate()
  return (
    <div className="flex items-center gap-3 px-4 pt-4">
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
}

export function LocationsMap({ locations, selected, onSelect, here = null, onLocate, card, pick, follow = true, navigating = false, onTrip }: MapProps) {
  const box = useRef<HTMLDivElement>(null)
  const [satellite, setSatellite] = useState(false)
  const route = useRef<any>(null)
  const drawRoute = (m: MLMap, geom?: any) => {
    if (geom !== undefined) route.current = geom
    if (!m.isStyleLoaded()) { m.once('idle', () => drawRoute(m)); return }
    const data: any = { type: 'Feature', properties: {}, geometry: route.current ?? { type: 'LineString', coordinates: [] } }
    const src = m.getSource('route') as maplibregl.GeoJSONSource | undefined
    if (src) { src.setData(data); return }
    m.addSource('route', { type: 'geojson', data })
    m.addLayer({ id: 'route-glow', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ROUTE, 'line-width': 10, 'line-opacity': 0.18, 'line-blur': 2 } })
    m.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ROUTE, 'line-width': 3.5 } })
  }
  const startAt = pick && pick.lat != null && pick.lng != null ? { center: [pick.lng, pick.lat] as [number, number], zoom: 15 } : {}
  const { map, ready, offline } = useCoreOpsMap(box, { satellite, onStyle: (m) => drawRoute(m), ...startAt })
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
    markers.current = locations.map((l) => {
      const el = pinElement(l.loc_type, l.score != null ? String(l.score) : '—', `${l.name}, ${band(l.score).label}`, l.id === selected)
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
  }, [ready, locations, selected])

  // Click empty map: clear the selection, or move the pin when picking.
  const pickCb = useRef(pick?.onPick)
  pickCb.current = pick?.onPick
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    if (pick) m.getCanvas().style.cursor = 'crosshair'
    const click = (e: maplibregl.MapMouseEvent) => {
      if ((e.originalEvent.target as HTMLElement).closest('.co-pin')) return
      if (pickCb.current) pickCb.current(+e.lngLat.lat.toFixed(6), +e.lngLat.lng.toFixed(6))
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

  // You are here.
  const meMk = useRef<maplibregl.Marker | null>(null)
  useEffect(() => {
    const m = map.current
    meMk.current?.remove()
    if (!m || !ready || !here) return
    const el = document.createElement('span')
    el.className = 'co-me'
    el.title = 'You are here'
    meMk.current = new maplibregl.Marker({ element: el }).setLngLat([here[1], here[0]]).addTo(m)
  }, [ready, here])

  // Selected: fly there, keep the card next to it, fetch the road route from you.
  useEffect(() => {
    const m = map.current
    setTrip(null)
    if (!m || !ready) return
    if (!sel || pick) { setPos(null); drawRoute(m, null); return }
    if (follow && !navigating) m.flyTo({ center: [sel.lng, sel.lat], zoom: Math.max(m.getZoom(), 12.5), offset: [-120, 40], duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900 })
    const place = () => { const p = m.project([sel.lng, sel.lat]); setPos({ x: p.x, y: p.y }) }
    place()
    m.on('move', place)
    const ctl = new AbortController()
    drawRoute(m, null)
    if (here) {
      fetch(`https://router.project-osrm.org/route/v1/driving/${here[1]},${here[0]};${sel.lng},${sel.lat}?overview=full&geometries=geojson&steps=true`, { signal: ctl.signal })
        .then((r) => r.json()).then((j) => {
          const rt = j.routes?.[0]
          if (!rt) return
          const steps: Step[] = (rt.legs?.[0]?.steps ?? []).map((st: any) => ({ text: stepText(st), km: st.distance / 1000, name: st.name ?? '' }))
          setTrip({ km: rt.distance / 1000, min: rt.duration / 60, steps })
          drawRoute(m, rt.geometry)
          if (navigating) {
            const b = new maplibregl.LngLatBounds()
            rt.geometry.coordinates.forEach((c: [number, number]) => b.extend(c))
            m.fitBounds(b, { padding: { top: 80, bottom: 80, left: 80, right: 80 }, maxZoom: 16, duration: 600 })
          }
        })
        .catch(() => { if (!ctl.signal.aborted) drawRoute(m, { type: 'LineString', coordinates: [[here[1], here[0]], [sel.lng, sel.lat]] }) })
    }
    return () => { ctl.abort(); m.off('move', place) }
  }, [ready, selected, navigating, here?.[0], here?.[1]])

  const eta = trip ? fmtMin(trip.min) : null
  const distance = fmtKm(trip?.km ?? (sel ? km(here, sel) : null))
  const W = box.current?.clientWidth ?? 800, H = box.current?.clientHeight ?? 600
  return (
    <>
      <div ref={box} style={MAP_BOX_STYLE} role="region" aria-label={pick ? 'Map: click or drag the pin to set the position' : 'Map of locations in Zimbabwe'} />
      <OfflineNote show={offline} />
      <div className="absolute right-3 top-3 z-10 flex flex-col gap-2">
        {onLocate && <button className="co-icon-btn bg-surface shadow-pop" aria-label="Show my location" title="My location" onClick={() => { onLocate(); if (here) map.current?.flyTo({ center: [here[1], here[0]], zoom: 12 }) }}><LocateFixed aria-hidden className="h-4 w-4" /></button>}
        <button className="co-icon-btn bg-surface shadow-pop" aria-pressed={satellite} aria-label={satellite ? 'Map view' : 'Satellite view'} title={satellite ? 'Map' : 'Satellite'} onClick={() => setSatellite(!satellite)}><Layers aria-hidden className="h-4 w-4" /></button>
      </div>
      {sel && pos && !pick && !navigating && (
        <FloatingCard x={pos.x} y={pos.y} w={W} h={H}>
          {(card ?? defaultCard)(sel, { distance, eta, close: () => cb.current?.(null) })}
        </FloatingCard>
      )}
    </>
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
  return <LocationCardBody l={l} distance={distance} eta={eta} close={close} more={() => nav(`/e/compliance/${l.id}`)} navigate={() => nav(`/e/compliance/${l.id}?navigate=1`)} />
}
