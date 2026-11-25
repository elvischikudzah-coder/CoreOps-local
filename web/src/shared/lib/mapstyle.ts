// CoreOps map style for MapLibre, drawn from OpenStreetMap data served by OpenFreeMap
// (free, no key). Our own colours — dark grey land, lighter roads, quiet labels — instead of the
// stock OpenStreetMap look; a light version for light mode. Layers follow the OpenMapTiles schema.
import type { StyleSpecification, LngLatBoundsLike } from 'maplibre-gl'
import { LOCAL_MAP, localFonts, localTiles } from '@/shared/lib/localmap'

/** Zimbabwe: the map can't be panned or zoomed out beyond the country. */
export const ZIMBABWE: LngLatBoundsLike = [[25.2, -22.45], [33.1, -15.6]]
export const ZIMBABWE_MAX: LngLatBoundsLike = [[24.6, -22.9], [33.7, -15.1]]

type P = { land: string; land2: string; park: string; water: string; build: string; minor: string; major: string; motorway: string; rail: string; border: string; label: string; label2: string; halo: string }

const DARK: P = {
  land: '#2f2f32', land2: '#333336', park: '#2c312e', water: '#1f2023', build: '#3a3a3e',
  minor: '#46464b', major: '#5a5a60', motorway: '#6c6c73', rail: '#3f3f44', border: '#6a6a72',
  label: '#9a9aa4', label2: '#7a7a84', halo: '#232326',
}
const LIGHT: P = {
  land: '#f1f1f3', land2: '#ececef', park: '#e6ebe6', water: '#d5d8de', build: '#e2e2e6',
  minor: '#ffffff', major: '#ffffff', motorway: '#fbfbfd', rail: '#d8d8dd', border: '#a0a0aa',
  label: '#5d5d66', label2: '#8a8a94', halo: '#f7f7f9',
}

/** Turn-by-turn navigation: dark grey-green land, muted green-grey roads, light grey labels. */
const NAV: P = {
  land: '#3f4b45', land2: '#43504a', park: '#3b4842', water: '#323d38', build: '#4a5751',
  minor: '#5a6862', major: '#75847c', motorway: '#8c9a93', rail: '#52605a', border: '#7b8882',
  label: '#d4dcd7', label2: '#a9b5ae', halo: '#36423c',
}

const FONT = ['Noto Sans Regular']
const BOLD = ['Noto Sans Bold']

export function coreOpsStyle(theme: 'dark' | 'light' | 'nav'): StyleSpecification {
  const c = theme === 'nav' ? NAV : theme === 'dark' ? DARK : LIGHT
  const road = (id: string, classes: string[], color: string, w: [number, number, number, number]) => ({
    id, type: 'line' as const, source: 'osm', 'source-layer': 'transportation',
    filter: ['in', ['get', 'class'], ['literal', classes]] as any,
    layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
    paint: { 'line-color': color, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 5, w[0], 10, w[1], 14, w[2], 18, w[3]] as any },
  })
  return {
    version: 8,
    name: `CoreOps ${theme}`,
    // The offline map on this server when it has one; otherwise OpenFreeMap.
    glyphs: LOCAL_MAP?.available && LOCAL_MAP.fonts ? localFonts() : 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { osm: LOCAL_MAP?.available
      ? { type: 'vector', tiles: [localTiles()], minzoom: 0, maxzoom: 14, bounds: [24.6, -22.9, 33.7, -15.1], attribution: '© OpenStreetMap contributors · offline map on this server' }
      : { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenStreetMap contributors · OpenFreeMap' } },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': c.land } },
      { id: 'landuse', type: 'fill', source: 'osm', 'source-layer': 'landuse', paint: { 'fill-color': c.land2 } },
      { id: 'park', type: 'fill', source: 'osm', 'source-layer': 'park', paint: { 'fill-color': c.park } },
      { id: 'landcover-wood', type: 'fill', source: 'osm', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest', 'grass']]], paint: { 'fill-color': c.park, 'fill-opacity': 0.6 } },
      { id: 'water', type: 'fill', source: 'osm', 'source-layer': 'water', paint: { 'fill-color': c.water } },
      { id: 'waterway', type: 'line', source: 'osm', 'source-layer': 'waterway', paint: { 'line-color': c.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.5, 14, 3] } },
      { id: 'building', type: 'fill-extrusion', source: 'osm', 'source-layer': 'building', minzoom: 13,
        paint: { 'fill-extrusion-color': c.build, 'fill-extrusion-opacity': 0.85,
          'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13, 0, 15, ['coalesce', ['get', 'render_height'], 6]],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0] } },
      road('road-path', ['path', 'track'], c.minor, [0, 0.3, 1, 2]),
      road('road-minor', ['minor', 'service'], c.minor, [0, 0.6, 3, 12]),
      road('road-tertiary', ['tertiary', 'secondary'], c.major, [0.3, 1.2, 4, 16]),
      road('road-primary', ['primary', 'trunk'], c.major, [0.6, 1.8, 6, 20]),
      road('road-motorway', ['motorway'], c.motorway, [0.8, 2.2, 7, 22]),
      road('rail', ['rail'], c.rail, [0.3, 0.6, 1.2, 2]),
      { id: 'boundary-country', type: 'line', source: 'osm', 'source-layer': 'boundary', filter: ['==', ['get', 'admin_level'], 2], paint: { 'line-color': c.border, 'line-width': 1.2, 'line-dasharray': [3, 2] } },
      { id: 'boundary-province', type: 'line', source: 'osm', 'source-layer': 'boundary', filter: ['==', ['get', 'admin_level'], 4], paint: { 'line-color': c.border, 'line-width': 0.6, 'line-opacity': 0.5, 'line-dasharray': [2, 2] } },
      { id: 'road-label', type: 'symbol', source: 'osm', 'source-layer': 'transportation_name', minzoom: 13,
        layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 11 },
        paint: { 'text-color': c.label2, 'text-halo-color': c.halo, 'text-halo-width': 1.2 } },
      { id: 'water-label', type: 'symbol', source: 'osm', 'source-layer': 'water_name',
        layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 11 }, paint: { 'text-color': c.label2, 'text-halo-color': c.halo, 'text-halo-width': 1 } },
      { id: 'place-small', type: 'symbol', source: 'osm', 'source-layer': 'place', minzoom: 10, filter: ['in', ['get', 'class'], ['literal', ['village', 'suburb', 'neighbourhood', 'hamlet']]],
        layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 11 }, paint: { 'text-color': c.label2, 'text-halo-color': c.halo, 'text-halo-width': 1.2 } },
      { id: 'place-town', type: 'symbol', source: 'osm', 'source-layer': 'place', minzoom: 7, filter: ['==', ['get', 'class'], 'town'],
        layout: { 'text-field': ['get', 'name'], 'text-font': FONT, 'text-size': 12 }, paint: { 'text-color': c.label, 'text-halo-color': c.halo, 'text-halo-width': 1.4 } },
      { id: 'place-city', type: 'symbol', source: 'osm', 'source-layer': 'place', filter: ['==', ['get', 'class'], 'city'],
        layout: { 'text-field': ['get', 'name'], 'text-font': BOLD, 'text-size': ['interpolate', ['linear'], ['zoom'], 5, 11, 10, 15] }, paint: { 'text-color': c.label, 'text-halo-color': c.halo, 'text-halo-width': 1.6 } },
    ],
  }
}
