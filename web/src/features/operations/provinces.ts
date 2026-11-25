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
