// Shared MapLibre base for every Vantora map: the Vantora style (OpenStreetMap data via
// OpenFreeMap), Zimbabwe-only bounds (can't zoom or pan out beyond the country), zoom buttons,
// follows the light / dark theme, and an optional satellite layer.
import { useEffect, useRef, useState } from 'react'
import maplibregl, { type Map as MLMap } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { ZIMBABWE, ZIMBABWE_MAX, vantoraStyle } from '@/shared/lib/mapstyle'
import { useTheme } from '@/shared/lib/theme'

export { maplibregl }
export type { MLMap }

/** Esri World Imagery for "Satellite" (raster tiles under the Vantora labels). */
const SATELLITE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'

type Opts = {
  /** Start here instead of the whole country. */
  center?: [number, number] | null // [lng, lat]
  zoom?: number
  satellite?: boolean
  /** Re-add your own sources and layers (called after load and after every theme change). */
  onStyle?: (m: MLMap) => void
  interactive?: boolean
  /** 'nav': the dark grey-green navigation look (whatever the app theme). */
  look?: 'nav' | null
  /** false: the caller draws its own zoom buttons. */
  controls?: boolean
}

export function useVantoraMap(box: React.RefObject<HTMLDivElement>, opts: Opts = {}) {
  const [theme] = useTheme()
  const map = useRef<MLMap | null>(null)
  const [ready, setReady] = useState(false)
  const [offline, setOffline] = useState(false)
  const onStyle = useRef(opts.onStyle)
  onStyle.current = opts.onStyle
  const sat = useRef(!!opts.satellite)

  const addSatellite = (m: MLMap) => {
    if (!sat.current || m.getSource('satellite')) return
    m.addSource('satellite', { type: 'raster', tiles: [SATELLITE], tileSize: 256, attribution: 'Imagery © Esri' })
    const firstLabel = m.getStyle().layers.find((l) => l.type === 'symbol')?.id
    m.addLayer({ id: 'satellite', type: 'raster', source: 'satellite' }, firstLabel)
  }

  useEffect(() => {
    if (!box.current || map.current) return
    const m = new maplibregl.Map({
      container: box.current, style: vantoraStyle(opts.look ?? theme),
      ...(opts.center ? { center: opts.center, zoom: opts.zoom ?? 14 } : { bounds: ZIMBABWE, fitBoundsOptions: { padding: 24 } }),
      maxBounds: ZIMBABWE_MAX, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, interactive: opts.interactive ?? true,
    })
    // Map credit (OpenStreetMap's licence needs it): just the ⓘ button; tapping it shows the text.
    m.on('load', () => m.getContainer().querySelectorAll('.maplibregl-ctrl-attrib').forEach((e) => e.classList.remove('maplibregl-compact-show')))
    m.touchZoomRotate.disableRotation()
    if (opts.interactive !== false && opts.controls !== false) m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')
    m.on('load', () => {
      // Never further out than the whole of Zimbabwe.
      const probe = m.cameraForBounds(ZIMBABWE, { padding: 24 })
      m.setMinZoom(Math.max(4.5, (probe?.zoom ?? m.getZoom()) - 0.1))
      addSatellite(m)
      onStyle.current?.(m)
      setReady(true)
    })
    m.on('error', (e: any) => { if (String(e?.error?.message ?? '').match(/fetch|network|Failed/i)) setOffline(true) })
    map.current = m
    // Keep the canvas sized to its box (the box may be laid out after the map is created).
    const ro = new ResizeObserver(() => m.resize())
    ro.observe(box.current)
    return () => { ro.disconnect(); m.remove(); map.current = null; setReady(false) }
  }, [])

  // Follow the app theme; re-add satellite and the caller's layers on the new style.
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    // A full reload (not a diff) so 'style.load' fires and our route / car / layers are redrawn.
    m.setStyle(vantoraStyle(opts.look ?? theme), { diff: false })
    m.once('style.load', () => { addSatellite(m); onStyle.current?.(m) })
  }, [theme, opts.look])

  // Satellite on / off.
  useEffect(() => {
    sat.current = !!opts.satellite
    const m = map.current
    if (!m || !ready) return
    if (opts.satellite) addSatellite(m)
    else if (m.getLayer('satellite')) { m.removeLayer('satellite'); m.removeSource('satellite') }
  }, [opts.satellite, ready])

  return { map, ready, offline }
}

/** Container classes and the "needs internet" note shared by all maps. */
export const MAP_BOX_STYLE: React.CSSProperties = { position: 'absolute', inset: 0 }
export function OfflineNote({ show }: { show: boolean }) {
  if (!show) return null
  return <div className="absolute left-1/2 top-3 z-10 -translate-x-1/2 rounded-xl bg-surface/95 px-3 py-2 text-[12px] text-ink-2 shadow-pop">Map tiles need internet (OpenFreeMap).</div>
}
