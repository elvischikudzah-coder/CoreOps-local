// Zimbabwe's 10 provinces drawn on the map: dashed borders with names, and the chosen province
// highlighted. Boundaries: geoBoundaries gbOpen (ZIMSTAT / OCHA ROSEA, CC BY 3.0 IGO), bundled
// with the app at /geo/zw-provinces.geojson so nothing is fetched from elsewhere.
import type { LngLatBoundsLike, Map as MLMap } from 'maplibre-gl'

type FC = { type: 'FeatureCollection'; features: { type: 'Feature'; properties: { name: string }; geometry: any }[] }

let data: Promise<FC> | null = null
export function loadProvinces(): Promise<FC> {
  data ??= fetch('/geo/zw-provinces.geojson').then((r) => r.json())
  return data
}

function eachPoint(g: any, f: (x: number, y: number) => void) {
  const walk = (c: any) => (typeof c[0] === 'number' ? f(c[0], c[1]) : c.forEach(walk))
  walk(g.coordinates)
}

/** Bounding box of a province ([[west, south], [east, north]]), or null if unknown. */
export async function provinceBounds(name: string): Promise<LngLatBoundsLike | null> {
  const fc = await loadProvinces()
  const feat = fc.features.find((x) => x.properties.name === name)
  if (!feat) return null
  let w = 180, s = 90, e = -180, n = -90
  eachPoint(feat.geometry, (x, y) => { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y) })
  return [[w, s], [e, n]]
}

/** The outlines are simplified: a place this close to the border still counts as inside (km). */
const BORDER_KM = 2

/** The province a position is in, or null outside Zimbabwe. Same rules as the server (province.rs). */
export function provinceAt(fc: FC, lat: number, lng: number): string | null {
  let near: string | null = null, best = BORDER_KM
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180), ky = 110.57
  for (const f of fc.features) {
    const polys: [number, number][][][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
    for (const [ring] of polys) {
      let on = false
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j]
        if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) on = !on
        const ax = (xj - lng) * kx, ay = (yj - lat) * ky, dx = (xi - xj) * kx, dy = (yi - yj) * ky
        const len = dx * dx + dy * dy
        const t = len ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0
        const d = Math.hypot(ax + t * dx, ay + t * dy)
        if (d <= best) { best = d; near = f.properties.name }
      }
      if (on) return f.properties.name
    }
  }
  return near
}

/** One label point per province: the average of its largest ring's corners. */
function labelPoints(fc: FC) {
  return { type: 'FeatureCollection', features: fc.features.map((f) => {
    const polys: any[] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
    const ring = polys.map((p) => p[0]).sort((a, b) => b.length - a.length)[0]
    const [x, y] = ring.reduce((a: number[], c: number[]) => [a[0] + c[0], a[1] + c[1]], [0, 0]).map((v: number) => v / ring.length)
    return { type: 'Feature', properties: { name: f.properties.name }, geometry: { type: 'Point', coordinates: [x, y] } }
  }) }
}

/** Adds (or refreshes) the province layers. Call after every style load. */
export async function showProvinces(m: MLMap, selected: string | null, dark: boolean) {
  const fc = await loadProvinces().catch(() => null)
  if (!fc || !m.getStyle()) return
  const line = dark ? '#c9c9d4' : '#3a3a46'
  if (!m.getSource('provinces')) {
    m.addSource('provinces', { type: 'geojson', data: fc as any })
    m.addLayer({ id: 'prov-fill', type: 'fill', source: 'provinces', paint: { 'fill-color': line, 'fill-opacity': 0 } })
    m.addLayer({ id: 'prov-line', type: 'line', source: 'provinces', layout: { 'line-join': 'round' }, paint: { 'line-color': line, 'line-width': 1.2, 'line-opacity': 0.55, 'line-dasharray': [3, 2] } })
    m.addLayer({ id: 'prov-focus', type: 'line', source: 'provinces', layout: { 'line-join': 'round' }, paint: { 'line-color': line, 'line-width': 2.6, 'line-opacity': 0.95 }, filter: ['==', ['get', 'name'], ''] })
    if (m.getStyle().glyphs) {
      m.addSource('prov-labels', { type: 'geojson', data: labelPoints(fc) as any })
      m.addLayer({ id: 'prov-label', type: 'symbol', source: 'prov-labels', maxzoom: 9,
        layout: { 'text-field': ['upcase', ['get', 'name']], 'text-size': 11, 'text-letter-spacing': 0.12, 'text-font': ['Noto Sans Regular'], 'symbol-placement': 'point', 'text-allow-overlap': false },
        paint: { 'text-color': line, 'text-opacity': 0.75, 'text-halo-color': dark ? '#0f0f12' : '#ffffff', 'text-halo-width': 1.4 } })
    }
  }
  const sel = selected ?? ''
  m.setFilter('prov-focus', ['==', ['get', 'name'], sel])
  // The chosen province stays clear; the rest of the country is dimmed a little.
  m.setPaintProperty('prov-fill', 'fill-opacity', sel ? ['case', ['==', ['get', 'name'], sel], 0, dark ? 0.35 : 0.12] : 0)
  m.setPaintProperty('prov-fill', 'fill-color', dark ? '#000000' : '#6b6b78')
}
