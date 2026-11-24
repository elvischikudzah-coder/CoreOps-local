// All CoreOps maps share one design: MapLibre with OpenStreetMap data from OpenFreeMap in the
// CoreOps style, locked to Zimbabwe (see shared/lib/maplibre.tsx).
//   LocationMap — locations as round markers with a score chip
//   PickerMap   — click or drag the pin to set a position
//   HeatMapView — population heat (MapLibre heatmap / circles) with labels, callouts and locations
import { useEffect, useRef, useState } from 'react'
import { complianceBand } from '@/shared/components/ui'
import { MAP_BOX_STYLE, OfflineNote, maplibregl, useCoreOpsMap, type MLMap } from '@/shared/lib/maplibre'
import type { HeatPoint } from '@/shared/lib/maps'
import { useTheme } from '@/shared/lib/theme'

const GLYPH: Record<string, string> = {
  Branch: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4M10 10h4M10 14h4M10 18h4"/>',
  Booth: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/>',
  'Lite Branch': '<path d="M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/>',
  pin: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
}
const SHIELD = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>'

/** Compliance band of a score, used to colour pins when status colours are on. */
export function bandKey(score?: number | null): 'good' | 'risk' | 'bad' | 'none' {
  return score == null ? 'none' : score >= 80 ? 'good' : score >= 50 ? 'risk' : 'bad'
}

// Status colours on pins: one setting for every map, remembered in this browser and kept in
// step across open tabs (like the theme). Off = the plain white pins.
const PIN_KEY = 'co.pinStatus'
const readPinStatus = () => { try { return localStorage.getItem(PIN_KEY) === 'on' } catch { return false } }
export function usePinStatus(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(readPinStatus)
  useEffect(() => {
    const sync = () => setOn(readPinStatus())
    const storage = (e: StorageEvent) => { if (e.key === PIN_KEY) sync() }
    window.addEventListener('co-pin-status', sync)
    window.addEventListener('storage', storage)
    return () => { window.removeEventListener('co-pin-status', sync); window.removeEventListener('storage', storage) }
  }, [])
  const set = (v: boolean) => { try { localStorage.setItem(PIN_KEY, v ? 'on' : 'off') } catch { /* private mode */ } setOn(v); window.dispatchEvent(new Event('co-pin-status')) }
  return [on, set]
}

/** Map button: compliance colours on the pins on / off. */
export function PinStatusToggle({ on, onChange, className = '' }: { on: boolean; onChange: (v: boolean) => void; className?: string }) {
  return (
    <button className={`co-icon-btn co-status-btn bg-surface shadow-pop ${on ? 'is-on' : ''} ${className}`} role="switch" aria-checked={on}
      aria-label="Compliance colours on pins" title={on ? 'Compliance colours: on' : 'Compliance colours: off'} onClick={() => onChange(!on)}>
      <span aria-hidden className="co-status-dots"><i style={{ background: 'rgb(var(--c-success))' }} /><i style={{ background: 'rgb(var(--c-warning))' }} /><i style={{ background: 'rgb(var(--c-error))' }} /></span>
    </button>
  )
}

/** Round logo marker with a score chip (same look as Booths & Branches). */
export function pinElement(glyph: string, chip: string | null, label: string, selected = false, score?: number | null) {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = `co-pin${selected ? ' is-selected' : ''}`
  if (arguments.length >= 5) el.dataset.band = bandKey(score)
  el.setAttribute('aria-label', label)
  el.title = label
  el.innerHTML = `<span class="co-pin-logo"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#111114" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${GLYPH[glyph] ?? GLYPH.pin}</svg></span>`
    + (chip !== null ? `<span class="co-pin-chip">${SHIELD}${chip}</span>` : '')
  return el
}

// ================================================================== location map

type LocMapProps = { locations: any[]; selected?: string | null; onSelect?: (id: string) => void; layer?: 'map' | 'satellite'; className?: string }

export function LocationMap({ locations, selected, onSelect, layer = 'map', className = 'h-full w-full' }: LocMapProps) {
  const [status, setStatus] = usePinStatus()
  const box = useRef<HTMLDivElement>(null)
  const single = locations.length === 1 ? locations[0] : null
  const { map, ready, offline } = useCoreOpsMap(box, { satellite: layer === 'satellite', ...(single ? { center: [single.lng, single.lat], zoom: 15 } : {}) })
  const markers = useRef<maplibregl.Marker[]>([])
  const fitted = useRef(false)
  const cb = useRef(onSelect)
  cb.current = onSelect
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    markers.current.forEach((mk) => mk.remove())
    markers.current = locations.map((l) => {
      const el = pinElement(l.loc_type, l.score != null ? String(l.score) : '—', `${l.name} — ${complianceBand(l.score).label}`, l.id === selected, l.score)
      el.addEventListener('click', (e) => { e.stopPropagation(); cb.current?.(l.id) })
      return new maplibregl.Marker({ element: el, anchor: 'top' }).setLngLat([l.lng, l.lat]).addTo(m)
    })
    if (!fitted.current && locations.length > 1) {
      const b = new maplibregl.LngLatBounds()
      locations.forEach((l) => b.extend([l.lng, l.lat]))
      m.fitBounds(b, { padding: 60, maxZoom: 13, duration: 0 })
      fitted.current = true
    }
  }, [ready, locations, selected])
  useEffect(() => {
    const l = locations.find((x) => x.id === selected)
    if (ready && l && locations.length > 1) map.current?.flyTo({ center: [l.lng, l.lat], zoom: Math.max(map.current.getZoom(), 12), duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700 })
  }, [ready, selected])
  return (
    <div className={`co-locmap relative ${className}`}>
      <div ref={box} style={MAP_BOX_STYLE} className={status ? 'co-status-on' : ''} role="region" aria-label="Map of locations" />
      <PinStatusToggle on={status} onChange={setStatus} className="absolute right-3 top-3 z-10" />
      <OfflineNote show={offline} />
    </div>
  )
}

// ================================================================== picker

type PickerProps = { lat?: number | null; lng?: number | null; onPick: (lat: number, lng: number) => void; layer?: 'map' | 'satellite' }
const valid = (lat?: number | null, lng?: number | null) => lat != null && lng != null && !Number.isNaN(lat) && !Number.isNaN(lng)

export function PickerMap({ lat, lng, onPick, layer = 'map' }: PickerProps) {
  const box = useRef<HTMLDivElement>(null)
  const { map, ready, offline } = useCoreOpsMap(box, { satellite: layer === 'satellite', ...(valid(lat, lng) ? { center: [lng!, lat!], zoom: 15 } : {}) })
  const pin = useRef<maplibregl.Marker | null>(null)
  const cb = useRef(onPick)
  cb.current = onPick
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    m.getCanvas().style.cursor = 'crosshair'
    const click = (e: maplibregl.MapMouseEvent) => cb.current(+e.lngLat.lat.toFixed(6), +e.lngLat.lng.toFixed(6))
    m.on('click', click)
    return () => { m.off('click', click) }
  }, [ready])
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    if (!valid(lat, lng)) { pin.current?.remove(); pin.current = null; return }
    const first = !pin.current
    if (!pin.current) {
      const el = pinElement('pin', null, 'Location pin — drag to adjust', true)
      pin.current = new maplibregl.Marker({ element: el, anchor: 'top', draggable: true }).setLngLat([lng!, lat!]).addTo(m)
      pin.current.on('dragend', () => { const p = pin.current!.getLngLat(); cb.current(+p.lat.toFixed(6), +p.lng.toFixed(6)) })
    } else pin.current.setLngLat([lng!, lat!])
    if (first || !m.getBounds().contains([lng!, lat!])) m.flyTo({ center: [lng!, lat!], zoom: Math.max(m.getZoom(), 15), duration: 0 })
  }, [ready, lat, lng])
  return (
    <div className="co-locmap relative h-full w-full">
      <div ref={box} style={MAP_BOX_STYLE} role="region" aria-label="Location picker map. Click to place the pin, or drag it." />
      <OfflineNote show={offline} />
    </div>
  )
}

// ================================================================== heat map

export type HeatLabel = { lat: number; lng: number; text: string }
export type HeatCallout = { lat: number; lng: number; title: string; value: string }
export type HeatDot = { id: string; lat: number; lng: number; color: string; title: string }
export type HeatFocus = { lat: number; lng: number; zoom: number; n: number } | null
type HeatProps = {
  points: HeatPoint[]; mode: 'dots' | 'smooth'; labels?: HeatLabel[]; callouts?: HeatCallout[]; dots?: HeatDot[]; onDot?: (id: string) => void
  focus?: HeatFocus; intensity?: number; radius?: number; className?: string; onEngine?: (e: 'google' | 'leaflet') => void
}

/** Monochrome ramp (black-and-white UI): light on the dark map, dark on the light map. */
function ramp(dark: boolean): any[] {
  return dark
    ? ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(255,255,255,0)', 0.15, 'rgba(160,160,172,.35)', 0.45, 'rgba(200,200,210,.6)', 0.75, 'rgba(232,232,238,.8)', 1, 'rgba(255,255,255,.95)']
    : ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(17,17,20,0)', 0.15, 'rgba(120,120,132,.3)', 0.45, 'rgba(80,80,92,.55)', 0.75, 'rgba(40,40,48,.75)', 1, 'rgba(17,17,20,.9)']
}

export function HeatMapView({ points, mode, labels = [], callouts = [], dots = [], onDot, focus, intensity = 1.3, radius = 1, className }: HeatProps) {
  const [theme] = useTheme()
  const box = useRef<HTMLDivElement>(null)
  const state = useRef({ points, mode, intensity, radius, theme })
  state.current = { points, mode, intensity, radius, theme }
  const draw = (m: MLMap) => {
    const s = state.current
    const max = Math.max(1, ...s.points.map((p) => p.w))
    const data: any = { type: 'FeatureCollection', features: s.points.map((p) => ({ type: 'Feature', properties: { w: p.w / max, r: p.r ?? 1 }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } })) }
    const src = m.getSource('heat') as maplibregl.GeoJSONSource | undefined
    if (src) src.setData(data)
    else m.addSource('heat', { type: 'geojson', data })
    for (const id of ['heat-smooth', 'heat-dots']) if (m.getLayer(id)) m.removeLayer(id)
    const before = m.getStyle().layers.find((l) => l.type === 'symbol')?.id
    const dark = s.theme === 'dark'
    if (s.mode === 'smooth') {
      m.addLayer({ id: 'heat-smooth', type: 'heatmap', source: 'heat', paint: {
        'heatmap-weight': ['get', 'w'],
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 5, 1.6 * s.intensity, 12, 3 * s.intensity],
        'heatmap-radius': ['interpolate', ['exponential', 1.6], ['zoom'], 5, 30 * s.radius, 8, 75 * s.radius, 12, 200 * s.radius],
        'heatmap-color': ramp(dark) as any, 'heatmap-opacity': 0.9,
      } }, before)
    } else {
      m.addLayer({ id: 'heat-dots', type: 'circle', source: 'heat', paint: {
        // Zoom must be the outermost expression in MapLibre: scale each stop by the point's weight.
        'circle-radius': ['interpolate', ['exponential', 1.6], ['zoom'],
          5, ['*', 6, ['^', ['get', 'w'], 0.5], s.radius, ['get', 'r']],
          8, ['*', 12, ['^', ['get', 'w'], 0.5], s.radius, ['get', 'r']],
          12, ['*', 26, ['^', ['get', 'w'], 0.5], s.radius, ['get', 'r']]] as any,
        'circle-color': dark ? '#f2f2f6' : '#111114',
        'circle-opacity': ['*', ['interpolate', ['linear'], ['get', 'w'], 0, 0.3, 1, 0.9], Math.min(1, s.intensity / 1.3)] as any,
        'circle-blur': 0.25,
      } }, before)
    }
  }
  const { map, ready, offline } = useCoreOpsMap(box, { onStyle: draw })
  useEffect(() => { if (map.current && ready) draw(map.current) }, [ready, points, mode, intensity, radius, theme])

  // Labels, callouts and location dots are HTML markers on top of the heat.
  const extras = useRef<maplibregl.Marker[]>([])
  const cb = useRef(onDot)
  cb.current = onDot
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    extras.current.forEach((mk) => mk.remove())
    const out: maplibregl.Marker[] = []
    for (const l of labels) {
      const el = document.createElement('div')
      el.className = 'co-heat-label'
      el.textContent = l.text
      out.push(new maplibregl.Marker({ element: el }).setLngLat([l.lng, l.lat]).addTo(m))
    }
    for (const c of callouts) {
      const el = document.createElement('div')
      el.className = 'co-heat-callout'
      el.innerHTML = `<b></b><span></span>`
      el.querySelector('b')!.textContent = c.title
      el.querySelector('span')!.textContent = c.value
      out.push(new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -8] }).setLngLat([c.lng, c.lat]).addTo(m))
    }
    for (const d of dots) {
      const el = document.createElement('button')
      el.type = 'button'
      el.className = 'co-heat-dot'
      el.style.background = d.color
      el.title = d.title
      el.setAttribute('aria-label', d.title)
      if (cb.current) el.addEventListener('click', (e) => { e.stopPropagation(); cb.current?.(d.id) })
      else el.style.cursor = 'default'
      out.push(new maplibregl.Marker({ element: el }).setLngLat([d.lng, d.lat]).addTo(m))
    }
    extras.current = out
  }, [ready, labels, callouts, dots])

  useEffect(() => {
    if (ready && focus) map.current?.flyTo({ center: [focus.lng, focus.lat], zoom: focus.zoom, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900 })
  }, [ready, focus?.n])

  return (
    <div className={`co-locmap ${className ?? ''}`}>
      <div ref={box} style={MAP_BOX_STYLE} role="region" aria-label="Population heat map of Zimbabwe" />
      <OfflineNote show={offline} />
    </div>
  )
}

export function distanceKm(a: [number, number], b: [number, number]) {
  const R = 6371, toR = (d: number) => (d * Math.PI) / 180
  const dLat = toR(b[0] - a[0]), dLng = toR(b[1] - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a[0])) * Math.cos(toR(b[0])) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
