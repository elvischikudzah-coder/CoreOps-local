import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { complianceBand } from '@/shared/components/ui'
import {
  FALLBACK_TILES, HeatPoint, STYLE_DAYLIGHT, STYLE_MIDNIGHT, STYLE_PAPER, ZIM_BOUNDS, ZIM_CENTER, createHtmlMarker, drawHeat, googleAuthFailed, heatRadius,
  loadGoogleMaps, useMapsConfig,
} from '@/shared/lib/maps'
import { getTheme, useTheme } from '@/shared/lib/theme'

/** Google map styles follow the app theme (dark → midnight); switching the theme restyles open maps. */
const roadStyle = () => (getTheme() === 'dark' ? STYLE_MIDNIGHT : STYLE_DAYLIGHT)
const paperStyle = () => (getTheme() === 'dark' ? STYLE_MIDNIGHT : STYLE_PAPER)
function useThemedStyles(map: { current: any }, ready: boolean, styles: () => any[], bg?: boolean) {
  const [theme] = useTheme()
  useEffect(() => { if (ready && map.current) map.current.setOptions({ styles: styles(), ...(bg ? { backgroundColor: theme === 'dark' ? '#141418' : '#f7f8fa' } : {}) }) }, [ready, theme])
}

const TYPE_SVG: Record<string, string> = {
  // Lucide-style outline glyphs (building, store, house) drawn in white.
  Branch: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4M10 10h4M10 14h4M10 18h4"/>',
  Booth: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/>',
  'Lite Branch': '<path d="M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/>',
}

function markerHtml(loc: any, selected: boolean) {
  const color = complianceBand(loc.score).color
  const size = selected ? 40 : 32
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size / 2}" height="${size / 2}" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${TYPE_SVG[loc.loc_type] ?? TYPE_SVG.Branch}</svg>`
  return { size, html: `<div class="co-marker ${selected ? 'selected' : ''}" style="width:${size}px;height:${size}px;background:${color}">${svg}</div>` }
}

function icon(loc: any, selected: boolean) {
  const { size, html } = markerHtml(loc, selected)
  return L.divIcon({ className: '', html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] })
}

function htmlEl(html: string, centered = true) {
  const d = document.createElement('div')
  d.innerHTML = html
  if (centered) d.style.transform = 'translate(-50%, -50%)'
  return d
}

const TILES = {
  map: { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '&copy; OpenStreetMap contributors' },
  satellite: { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', attr: 'Imagery &copy; Esri' },
}

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Resolves which engine to use: Google when a key is configured and it loads; otherwise Leaflet. */
function useEngine() {
  const { data } = useMapsConfig()
  const [failed, setFailed] = useState(googleAuthFailed)
  useEffect(() => {
    const f = () => setFailed(true)
    window.addEventListener('co-gmaps-failed', f)
    return () => window.removeEventListener('co-gmaps-failed', f)
  }, [])
  if (!data) return { engine: null as null, key: null, fail: () => setFailed(true) }
  const google = data.provider === 'google' && !!data.google_maps_key && !failed
  return { engine: google ? ('google' as const) : ('leaflet' as const), key: data.google_maps_key, fail: () => setFailed(true) }
}

/** Creates a styled Google map in `el` once the API has loaded. */
function useGoogleMap(el: React.RefObject<HTMLDivElement>, key: string | null, enabled: boolean, opts: Record<string, any>, onFail: () => void) {
  const map = useRef<any>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    if (!enabled || !key) return
    let dead = false
    loadGoogleMaps(key).then(() => {
      if (dead || !el.current || map.current) return
      const g = window.google
      map.current = new g.maps.Map(el.current, {
        center: ZIM_CENTER, zoom: 6, disableDefaultUI: true, zoomControl: true, fullscreenControl: true,
        clickableIcons: false, gestureHandling: 'greedy', backgroundColor: '#f5f6f8', ...opts,
      })
      setReady(true)
    }).catch(onFail)
    return () => { dead = true }
  }, [enabled, key])
  return { map, ready }
}

// ================================================================== location map

type LocMapProps = { locations: any[]; selected?: string | null; onSelect?: (id: string) => void; layer?: 'map' | 'satellite'; className?: string }

export function LocationMap(props: LocMapProps) {
  const { engine, key, fail } = useEngine()
  if (!engine) return <div className={props.className ?? 'h-full w-full'} />
  return engine === 'google' ? <GoogleLocationMap {...props} apiKey={key!} onFail={fail} /> : <LeafletLocationMap {...props} />
}

function GoogleLocationMap({ locations, selected, onSelect, layer = 'map', className = 'h-full w-full', apiKey, onFail }: LocMapProps & { apiKey: string; onFail: () => void }) {
  const el = useRef<HTMLDivElement>(null)
  const { map, ready } = useGoogleMap(el, apiKey, true, { styles: roadStyle() }, onFail)
  useThemedStyles(map, ready, roadStyle)
  const markers = useRef<any[]>([])
  const fitted = useRef(false)
  const cb = useRef(onSelect)
  cb.current = onSelect
  useEffect(() => { if (ready) map.current.setMapTypeId(layer === 'satellite' ? 'hybrid' : 'roadmap') }, [ready, layer])
  useEffect(() => {
    if (!ready) return
    const g = window.google
    markers.current.forEach((m) => m.setMap(null))
    markers.current = locations.map((loc) => {
      const { html } = markerHtml(loc, loc.id === selected)
      const node = htmlEl(html)
      node.title = `${loc.name} — ${complianceBand(loc.score).label}`
      return createHtmlMarker(g, map.current, { lat: loc.lat, lng: loc.lng }, node, { onClick: () => cb.current?.(loc.id), z: loc.id === selected ? 10 : 1 })
    })
    if (!fitted.current && locations.length) {
      const b = new g.maps.LatLngBounds()
      locations.forEach((l) => b.extend({ lat: l.lat, lng: l.lng }))
      map.current.fitBounds(b, 60)
      fitted.current = true
    }
  }, [ready, locations, selected])
  useEffect(() => {
    const loc = locations.find((l) => l.id === selected)
    if (!ready || !loc) return
    map.current.panTo({ lat: loc.lat, lng: loc.lng })
    if (map.current.getZoom() < 12) map.current.setZoom(12)
  }, [ready, selected])
  return <div ref={el} className={className} role="region" aria-label="Map of locations" />
}

function LeafletLocationMap({ locations, selected, onSelect, layer = 'map', className = 'h-full w-full' }: LocMapProps) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const tiles = useRef<L.TileLayer | null>(null)
  const markers = useRef<Map<string, L.Marker>>(new Map())
  const fitted = useRef(false)

  useEffect(() => {
    if (!el.current || map.current) return
    map.current = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([-19.0, 30.0], 6)
    return () => { map.current?.remove(); map.current = null }
  }, [])

  useEffect(() => {
    if (!map.current) return
    tiles.current?.remove()
    tiles.current = L.tileLayer(TILES[layer].url, { attribution: TILES[layer].attr, maxZoom: 19 }).addTo(map.current)
  }, [layer])

  useEffect(() => {
    const m = map.current
    if (!m) return
    markers.current.forEach((mk) => mk.remove())
    markers.current.clear()
    locations.forEach((loc) => {
      const mk = L.marker([loc.lat, loc.lng], { icon: icon(loc, loc.id === selected), title: `${loc.name} — ${complianceBand(loc.score).label}`, keyboard: true, zIndexOffset: loc.id === selected ? 1000 : 0 })
        .addTo(m)
        .on('click', () => onSelect?.(loc.id))
      markers.current.set(loc.id, mk)
    })
    if (!fitted.current && locations.length) {
      m.fitBounds(L.latLngBounds(locations.map((l) => [l.lat, l.lng] as [number, number])).pad(0.2))
      fitted.current = true
    }
  }, [locations, selected])

  useEffect(() => {
    const loc = locations.find((l) => l.id === selected)
    if (loc && map.current) map.current.flyTo([loc.lat, loc.lng], Math.max(map.current.getZoom(), 12), { duration: reduced() ? 0 : 0.6 })
  }, [selected])

  return <div ref={el} className={className} role="region" aria-label="Map of locations" />
}

// ================================================================== picker

type PickerProps = { lat?: number | null; lng?: number | null; onPick: (lat: number, lng: number) => void; layer?: 'map' | 'satellite' }
const valid = (lat?: number | null, lng?: number | null) => lat !== null && lat !== undefined && lng !== null && lng !== undefined && !Number.isNaN(lat) && !Number.isNaN(lng)
const PIN_HTML = '<div class="co-marker selected" style="width:28px;height:28px;background:rgb(var(--c-primary))"></div>'

export function PickerMap(props: PickerProps) {
  const { engine, key, fail } = useEngine()
  if (!engine) return <div className="h-full w-full" />
  return engine === 'google' ? <GooglePickerMap {...props} apiKey={key!} onFail={fail} /> : <LeafletPickerMap {...props} />
}

function GooglePickerMap({ lat, lng, onPick, layer = 'map', apiKey, onFail }: PickerProps & { apiKey: string; onFail: () => void }) {
  const el = useRef<HTMLDivElement>(null)
  const start = valid(lat, lng) ? { center: { lat: lat!, lng: lng! }, zoom: 15 } : {}
  const { map, ready } = useGoogleMap(el, apiKey, true, { styles: roadStyle(), draggableCursor: 'crosshair', ...start }, onFail)
  useThemedStyles(map, ready, roadStyle)
  const pin = useRef<any>(null)
  const cb = useRef(onPick)
  cb.current = onPick
  useEffect(() => {
    if (!ready) return
    const l = map.current.addListener('click', (e: any) => cb.current(+e.latLng.lat().toFixed(6), +e.latLng.lng().toFixed(6)))
    return () => l.remove()
  }, [ready])
  useEffect(() => { if (ready) map.current.setMapTypeId(layer === 'satellite' ? 'hybrid' : 'roadmap') }, [ready, layer])
  useEffect(() => {
    if (!ready) return
    if (!valid(lat, lng)) { pin.current?.setMap(null); pin.current = null; return }
    const p = { lat: lat!, lng: lng! }
    if (!pin.current) pin.current = createHtmlMarker(window.google, map.current, p, htmlEl(PIN_HTML), { z: 10 })
    else pin.current.setPos(p)
    if (!map.current.getBounds()?.contains(p)) { map.current.setCenter(p); if (map.current.getZoom() < 14) map.current.setZoom(14) }
  }, [ready, lat, lng])
  return <div ref={el} className="h-full w-full" role="region" aria-label="Location picker map. Click to place the pin." />
}

function LeafletPickerMap({ lat, lng, onPick, layer = 'map' }: PickerProps) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const pin = useRef<L.Marker | null>(null)
  const tiles = useRef<L.TileLayer | null>(null)
  const cb = useRef(onPick)
  cb.current = onPick
  useEffect(() => {
    if (!el.current || map.current) return
    map.current = L.map(el.current).setView(lat && lng ? [lat, lng] : [-19.0, 30.0], lat && lng ? 15 : 6)
    map.current.on('click', (e: L.LeafletMouseEvent) => cb.current(+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)))
    return () => { map.current?.remove(); map.current = null }
  }, [])
  useEffect(() => {
    if (!map.current) return
    tiles.current?.remove()
    tiles.current = L.tileLayer(TILES[layer].url, { attribution: TILES[layer].attr, maxZoom: 19 }).addTo(map.current)
  }, [layer])
  useEffect(() => {
    const m = map.current
    if (!m) return
    if (!valid(lat, lng)) { pin.current?.remove(); pin.current = null; return }
    const ic = L.divIcon({ className: '', html: PIN_HTML, iconSize: [28, 28], iconAnchor: [14, 14] })
    if (!pin.current) {
      pin.current = L.marker([lat!, lng!], { draggable: true, icon: ic, title: 'Location pin — drag to adjust' }).addTo(m)
      pin.current.on('dragend', () => { const p = pin.current!.getLatLng(); cb.current(+p.lat.toFixed(6), +p.lng.toFixed(6)) })
    } else pin.current.setLatLng([lat!, lng!])
    if (!m.getBounds().contains([lat!, lng!])) m.setView([lat!, lng!], Math.max(m.getZoom(), 14))
  }, [lat, lng])
  return <div ref={el} className="h-full w-full" role="region" aria-label="Location picker map. Click to place the pin." />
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

export function HeatMapView(props: HeatProps) {
  const { engine, key, fail } = useEngine()
  useEffect(() => { if (engine) props.onEngine?.(engine) }, [engine])
  if (!engine) return <div className={props.className} />
  return engine === 'google' ? <GoogleHeatMap {...props} apiKey={key!} onFail={fail} /> : <LeafletHeatMap {...props} />
}

const PAD = 160 // draw beyond the viewport so heat at the edge doesn't clip while panning
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ESC[c])
const calloutHtml = (c: HeatCallout) => `<div class="co-callout"><span>${esc(c.title)}</span><b>${esc(c.value)}</b></div>`

function toPixels(points: HeatPoint[], project: (p: HeatPoint) => { x: number; y: number } | null, zoom: number, radius: number) {
  const out: { x: number; y: number; w: number; r: number }[] = []
  for (const p of points) {
    const px = project(p)
    if (px) out.push({ x: px.x, y: px.y, w: p.w, r: heatRadius(zoom, 26, (p.r ?? 1) * radius) })
  }
  return out
}

function GoogleHeatMap({ points, mode, labels = [], callouts = [], dots = [], onDot, focus, intensity = 1, radius = 1, className, apiKey, onFail }: HeatProps & { apiKey: string; onFail: () => void }) {
  const el = useRef<HTMLDivElement>(null)
  const { map, ready } = useGoogleMap(el, apiKey, true, {
    styles: paperStyle(), backgroundColor: getTheme() === 'dark' ? '#141418' : '#f7f8fa', restriction: { latLngBounds: { south: -26, west: 21, north: -12, east: 37 }, strictBounds: false }, minZoom: 5, fullscreenControl: false,
  }, onFail)
  useThemedStyles(map, ready, paperStyle, true)
  const overlay = useRef<any>(null)
  const state = useRef({ points, intensity, radius, mode })
  state.current = { points, intensity, radius, mode }
  const extra = useRef<any[]>([])
  const cb = useRef(onDot)
  cb.current = onDot

  useEffect(() => {
    if (!ready) return
    const g = window.google
    map.current.fitBounds(ZIM_BOUNDS, 16)
    class HeatOverlay extends g.maps.OverlayView {
      canvas = document.createElement('canvas')
      onAdd() { this.canvas.className = 'co-heat-canvas'; this.getPanes().overlayLayer.appendChild(this.canvas) }
      onRemove() { this.canvas.remove() }
      draw() {
        const proj = this.getProjection(), b = map.current.getBounds()
        if (!proj || !b) return
        const ne = proj.fromLatLngToDivPixel(b.getNorthEast()), sw = proj.fromLatLngToDivPixel(b.getSouthWest())
        const left = Math.round(sw.x - PAD), top = Math.round(ne.y - PAD)
        const w = Math.round(ne.x - sw.x + PAD * 2), h = Math.round(sw.y - ne.y + PAD * 2)
        Object.assign(this.canvas.style, { left: `${left}px`, top: `${top}px`, width: `${w}px`, height: `${h}px` })
        if (this.canvas.width !== w) this.canvas.width = w
        if (this.canvas.height !== h) this.canvas.height = h
        const s = state.current
        const pts = toPixels(s.points, (p) => { const d = proj.fromLatLngToDivPixel(new g.maps.LatLng(p.lat, p.lng)); return d ? { x: d.x - left, y: d.y - top } : null }, map.current.getZoom(), s.radius)
        drawHeat(this.canvas, pts, { intensity: s.intensity, mode: s.mode })
      }
    }
    overlay.current = new HeatOverlay()
    overlay.current.setMap(map.current)
    const idle = map.current.addListener('idle', () => overlay.current?.draw())
    return () => { idle.remove(); overlay.current?.setMap(null) }
  }, [ready])

  useEffect(() => { overlay.current?.draw() }, [points, intensity, radius, mode])

  useEffect(() => {
    if (!ready) return
    const g = window.google
    extra.current.forEach((m) => m.setMap(null))
    extra.current = [
      ...labels.map((l) => { const d = document.createElement('div'); d.className = 'co-town'; d.textContent = l.text; return createHtmlMarker(g, map.current, l, d, { z: 2 }) }),
      ...dots.map((p) => { const d = document.createElement('div'); d.className = 'co-dot'; d.style.background = p.color; d.title = p.title; return createHtmlMarker(g, map.current, p, d, { onClick: () => cb.current?.(p.id), z: 3 }) }),
      ...callouts.map((c) => createHtmlMarker(g, map.current, c, htmlEl(calloutHtml(c), false).firstElementChild as HTMLElement, { z: 4 })),
    ]
  }, [ready, labels, dots, callouts])

  useEffect(() => {
    if (!ready || !focus) return
    map.current.panTo({ lat: focus.lat, lng: focus.lng })
    map.current.setZoom(focus.zoom)
  }, [ready, focus?.n])

  return <div ref={el} className={className} role="region" aria-label="Heat map of Zimbabwe" />
}

function LeafletHeatMap({ points, mode, labels = [], callouts = [], dots = [], onDot, focus, intensity = 1, radius = 1, className }: HeatProps) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const layer = useRef<L.LayerGroup | null>(null)
  const state = useRef({ points, intensity, radius, mode })
  state.current = { points, intensity, radius, mode }
  const cb = useRef(onDot)
  cb.current = onDot

  const redraw = () => {
    const m = map.current, c = canvas.current
    if (!m || !c) return
    const size = m.getSize()
    const w = size.x + PAD * 2, h = size.y + PAD * 2
    if (c.width !== w) c.width = w
    if (c.height !== h) c.height = h
    // Keep the canvas fixed to the viewport while the map pane moves underneath.
    L.DomUtil.setPosition(c, m.containerPointToLayerPoint([-PAD, -PAD]))
    const s = state.current
    drawHeat(c, toPixels(s.points, (p) => { const pt = m.latLngToContainerPoint([p.lat, p.lng]); return { x: pt.x + PAD, y: pt.y + PAD } }, m.getZoom(), s.radius), { intensity: s.intensity, mode: s.mode })
  }

  useEffect(() => {
    if (!el.current || map.current) return
    const m = L.map(el.current, { zoomControl: false, minZoom: 5, maxBounds: [[-27, 20], [-11, 38]], zoomSnap: 0.5 })
    L.control.zoom({ position: 'bottomright' }).addTo(m)
    m.fitBounds([[ZIM_BOUNDS.south, ZIM_BOUNDS.west], [ZIM_BOUNDS.north, ZIM_BOUNDS.east]])
    const t = FALLBACK_TILES.light
    L.tileLayer(t.url, { attribution: t.attr, maxZoom: 19, className: t.className }).addTo(m)
    el.current.style.background = '#f7f8fa'
    const c = L.DomUtil.create('canvas', 'co-heat-canvas') as HTMLCanvasElement
    m.getPanes().overlayPane.appendChild(c)
    canvas.current = c
    layer.current = L.layerGroup().addTo(m)
    m.on('moveend zoomend resize viewreset', redraw)
    map.current = m
    redraw()
    return () => { m.remove(); map.current = null }
  }, [])

  useEffect(redraw, [points, intensity, radius, mode])

  useEffect(() => {
    const g = layer.current
    if (!g) return
    g.clearLayers()
    labels.forEach((l) => L.marker([l.lat, l.lng], { interactive: false, icon: L.divIcon({ className: '', html: `<div class="co-town">${esc(l.text)}</div>`, iconSize: [0, 0] }) }).addTo(g))
    dots.forEach((p) => L.marker([p.lat, p.lng], { title: p.title, icon: L.divIcon({ className: '', html: `<div class="co-dot" style="background:${p.color}"></div>`, iconSize: [0, 0] }) }).on('click', () => cb.current?.(p.id)).addTo(g))
    callouts.forEach((c) => L.marker([c.lat, c.lng], { interactive: false, zIndexOffset: 1000, icon: L.divIcon({ className: '', html: calloutHtml(c), iconSize: [0, 0] }) }).addTo(g))
  }, [labels, dots, callouts])

  useEffect(() => { if (focus && map.current) map.current.flyTo([focus.lat, focus.lng], focus.zoom, { duration: reduced() ? 0 : 0.7 }) }, [focus?.n])

  return <div ref={el} className={className} role="region" aria-label="Heat map of Zimbabwe" />
}

export function distanceKm(a: [number, number], b: [number, number]) {
  const R = 6371, toR = (d: number) => (d * Math.PI) / 180
  const dLat = toR(b[0] - a[0]), dLng = toR(b[1] - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a[0])) * Math.cos(toR(b[0])) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
