/**
 * Map engine for CoreOps.
 *
 * Google Maps (JavaScript API) is used when the server has GOOGLE_MAPS_API_KEY set; otherwise
 * the same screens fall back to Leaflet with CARTO / OpenStreetMap tiles. Heat is drawn by our
 * own canvas renderer (below) for both engines — Google's HeatmapLayer is deprecated, and our
 * renderer lets us use the CoreOps colour ramp (no orange).
 */
import { useQuery } from '@tanstack/react-query'
import { api } from '@/shared/lib/api'

declare global {
  interface Window { google?: any; __coMapsReady?: () => void; gm_authFailure?: () => void }
}

/** Google calls window.gm_authFailure when the key is invalid or not allowed for this site.
 *  Maps listen for this and switch to the fallback engine. */
export let googleAuthFailed = false
window.gm_authFailure = () => { googleAuthFailed = true; window.dispatchEvent(new Event('co-gmaps-failed')) }

export type MapsConfig = { provider: 'google' | 'fallback'; google_maps_key: string | null }

export function useMapsConfig() {
  return useQuery<MapsConfig>({ queryKey: ['/api/config/maps'], queryFn: () => api('/api/config/maps'), staleTime: Infinity })
}

let loading: Promise<any> | null = null

/** Loads the Maps JavaScript API once and resolves with { Map, OverlayView, ... }. */
export function loadGoogleMaps(key: string): Promise<any> {
  if (window.google?.maps?.importLibrary) return window.google.maps.importLibrary('maps')
  if (loading) return loading
  loading = new Promise((resolve, reject) => {
    window.__coMapsReady = () => { window.google.maps.importLibrary('maps').then(resolve, reject) }
    const s = document.createElement('script')
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__coMapsReady`
    s.async = true
    s.onerror = () => { loading = null; reject(new Error('Google Maps could not be loaded. Check the internet connection and the API key.')) }
    document.head.appendChild(s)
  })
  return loading
}

// ------------------------------------------------------------------ styles

/** "Midnight": dark navy land, deep blue water, muted labels — for the heat map. */
export const STYLE_MIDNIGHT = [
  { elementType: 'geometry', stylers: [{ color: '#0d1628' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#8a9bb8' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0b1220' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#2a3a5c' }] },
  { featureType: 'administrative.country', elementType: 'geometry.stroke', stylers: [{ color: '#60A5FA' }, { weight: 1.4 }] },
  { featureType: 'administrative.province', elementType: 'geometry.stroke', stylers: [{ color: '#3b4f78' }, { weight: 1 }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#c7d2e5' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#1a2540' }] },
  { featureType: 'road', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#24345a' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#0f1a30' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#08263f' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#3f6ea3' }] },
]

/** "Daylight": soft grey-blue land, pale blue water, quiet roads — for everyday maps. */
export const STYLE_DAYLIGHT = [
  { elementType: 'geometry', stylers: [{ color: '#f3f5fa' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#5b6b86' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#ffffff' }] },
  { featureType: 'administrative.country', elementType: 'geometry.stroke', stylers: [{ color: '#7B61FF' }, { weight: 1.3 }] },
  { featureType: 'administrative.province', elementType: 'geometry.stroke', stylers: [{ color: '#b6c3dc' }] },
  { featureType: 'poi', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#e3efe6' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#ffffff' }] },
  { featureType: 'road.arterial', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#dfe6f3' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#cbd6ea' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#cfe0fb' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#6b8fc7' }] },
]

/** Fallback base map: OpenStreetMap tiles, re-coloured with CSS filters (see .co-tiles-*). */
/** "Paper": near-white land, pale blue water, grey borders, no roads — the Cyclops-style
 *  quiet base that lets the dot heat carry the information. */
export const STYLE_PAPER = [
  { elementType: 'geometry', stylers: [{ color: '#f7f8fa' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9ca3af' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#ffffff' }] },
  { featureType: 'administrative.country', elementType: 'geometry.stroke', stylers: [{ color: '#9ca3af' }, { weight: 1.2 }] },
  { featureType: 'administrative.province', elementType: 'geometry.stroke', stylers: [{ color: '#d1d5db' }, { weight: 0.8 }] },
  { featureType: 'administrative.locality', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'landscape.natural.terrain', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#e6edf7' }] },
  { featureType: 'water', elementType: 'labels', stylers: [{ visibility: 'off' }] },
]

export const FALLBACK_TILES = {
  light: { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', attr: '&copy; OpenStreetMap contributors', className: 'co-tiles-light' },
}

export const ZIM_CENTER = { lat: -19.0, lng: 29.85 }
export const ZIM_BOUNDS = { south: -22.45, west: 25.2, north: -15.6, east: 33.1 }

// ------------------------------------------------------------------ HTML markers (Google)

/** A DOM element pinned to a lat/lng. Avoids the deprecated google.maps.Marker and
 *  needs no cloud Map ID (unlike AdvancedMarkerElement), so custom styles keep working. */
export function createHtmlMarker(g: any, map: any, pos: { lat: number; lng: number }, el: HTMLElement, opts: { onClick?: () => void; z?: number } = {}) {
  class HtmlMarker extends g.maps.OverlayView {
    pos = pos
    onAdd() {
      el.classList.add('co-html-marker')
      el.style.zIndex = String(opts.z ?? 1)
      if (opts.onClick) { el.style.cursor = 'pointer'; el.addEventListener('click', (e) => { e.stopPropagation(); opts.onClick!() }) }
      this.getPanes()[opts.onClick ? 'overlayMouseTarget' : 'overlayLayer'].appendChild(el)
    }
    draw() {
      const p = this.getProjection()?.fromLatLngToDivPixel(new g.maps.LatLng(this.pos.lat, this.pos.lng))
      if (p) { el.style.left = `${p.x}px`; el.style.top = `${p.y}px` }
    }
    onRemove() { el.remove() }
    setPos(p: { lat: number; lng: number }) { this.pos = p; this.draw() }
  }
  const m = new HtmlMarker()
  m.setMap(map)
  return m
}

// ------------------------------------------------------------------ heat renderer

export type HeatPoint = { lat: number; lng: number; w: number; r?: number }

/** Teal ramp: pale teal → teal → deep teal. */
export const HEAT_RAMP: [number, string][] = [
  [0.0, 'rgba(222,214,255,0)'], [0.06, '#DED6FF'], [0.25, '#A78BFA'], [0.5, '#7B61FF'], [0.75, '#2A2347'], [1.0, '#141024'],
]

let palette: Uint8ClampedArray | null = null
function getPalette() {
  if (palette) return palette
  const c = document.createElement('canvas'); c.width = 256; c.height = 1
  const ctx = c.getContext('2d')!
  const grad = ctx.createLinearGradient(0, 0, 256, 0)
  HEAT_RAMP.forEach(([s, col]) => grad.addColorStop(s, col))
  ctx.fillStyle = grad; ctx.fillRect(0, 0, 256, 1)
  palette = ctx.getImageData(0, 0, 256, 1).data
  return palette
}

/** Draws weighted points as a density field. `pts` are canvas pixel coords.
 *  mode 'dots' (default) samples the field on a hex grid and draws dots, like the Cyclops
 *  dot-matrix map; 'smooth' colours every pixel. Square-root weights keep big cities hottest
 *  without hiding towns of 20k. */
export function drawHeat(canvas: HTMLCanvasElement, pts: { x: number; y: number; w: number; r: number }[], opts: { opacity?: number; intensity?: number; mode?: 'dots' | 'smooth'; spacing?: number } = {}) {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const { width: W, height: H } = canvas
  ctx.clearRect(0, 0, W, H)
  if (!pts.length || !W || !H) return
  const max = Math.max(...pts.map((p) => Math.sqrt(p.w)))
  const k = opts.intensity ?? 1
  for (const p of pts) {
    if (p.x < -p.r || p.y < -p.r || p.x > W + p.r || p.y > H + p.r) continue
    const a = Math.min(1, (Math.sqrt(p.w) / (max || 1)) * 0.6 * k)
    const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r)
    g.addColorStop(0, `rgba(0,0,0,${a})`)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill()
  }
  const img = ctx.getImageData(0, 0, W, H)
  const d = img.data, pal = getPalette(), op = opts.opacity ?? 0.9
  if (opts.mode === 'smooth') {
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3]
      if (!a) continue
      const j = a * 4
      d[i] = pal[j]; d[i + 1] = pal[j + 1]; d[i + 2] = pal[j + 2]
      d[i + 3] = Math.min(255, pal[j + 3] * op * (0.35 + (a / 255) * 0.9))
    }
    ctx.putImageData(img, 0, 0)
    return
  }
  // Dot matrix: sample the field on a hex grid and draw one dot per cell.
  ctx.clearRect(0, 0, W, H)
  const s = opts.spacing ?? 9, rowH = s * 0.866
  for (let row = 0, y = s / 2; y < H; row++, y += rowH) {
    for (let x = (row % 2 ? s / 2 : 0) + s / 2; x < W; x += s) {
      const a = d[((Math.round(y) * W + Math.round(x)) << 2) + 3]
      if (a < 10) continue
      const j = a * 4
      ctx.fillStyle = `rgb(${pal[j]},${pal[j + 1]},${pal[j + 2]})`
      ctx.globalAlpha = Math.min(1, 0.45 + a / 255)
      ctx.beginPath(); ctx.arc(x, y, s * (0.26 + (a / 255) * 0.16), 0, Math.PI * 2); ctx.fill()
    }
  }
  ctx.globalAlpha = 1
}

/** Point radius in pixels for a zoom level: grows with zoom so blobs keep their ground size. */
export function heatRadius(zoom: number, base = 26, scale = 1) {
  return Math.max(10, Math.min(220, base * scale * Math.pow(1.55, zoom - 6)))
}
