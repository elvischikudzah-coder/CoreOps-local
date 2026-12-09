// All Vantora maps share one design: MapLibre with OpenStreetMap data from OpenFreeMap in the
// Vantora style, locked to Zimbabwe (see shared/lib/maplibre.tsx).
//   LocationMap — locations as round markers with a score chip
//   PickerMap   — click or drag the pin to set a position
import { useEffect, useRef, useState } from 'react'
import { complianceBand } from '@/shared/components/ui'
import { MAP_BOX_STYLE, OfflineNote, maplibregl, useCoreOpsMap, type MLMap } from '@/shared/lib/maplibre'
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
