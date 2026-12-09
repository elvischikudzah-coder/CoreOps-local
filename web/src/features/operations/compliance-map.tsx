// Booths and Branches — list + map (MapLibre, OpenStreetMap data from OpenFreeMap, Vantora style).
// Left: search, type, sort and filters, the locations list. Right: the map locked to Zimbabwe, round
// markers with a score chip, a detail card for the selected location and the road route from you.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import maplibregl, { type Map as MLMap, type Marker } from 'maplibre-gl'
import { PinStatusToggle, bandKey, usePinStatus } from '@/features/operations/map'
import { PanelToggle, usePanelOpen } from '@/features/operations/map-split'
import 'maplibre-gl/dist/maplibre-gl.css'
import {
  ArrowLeft, Building2, CalendarCheck, Check, ChevronDown, Info, LocateFixed, Plus, Search, ShieldCheck, SlidersHorizontal, Store, Users, House, X,
  Navigation, Upload, Trash2,
} from 'lucide-react'
import { Field, Modal, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { provinceBounds, showProvinces } from '@/features/operations/provinces'
import { api } from '@/shared/lib/api'
import { useQueryClient } from '@tanstack/react-query'
import { CoreOpsMark } from '@/shared/components/logo'
import { qs } from '@/shared/lib/api'
import { date } from '@/shared/lib/format'
import { useTheme } from '@/shared/lib/theme'
import { ZIMBABWE, ZIMBABWE_MAX, coreOpsStyle } from '@/shared/lib/mapstyle'
import { useCan } from '@/app/session'
import { Select } from '@/shared/components/pickers'

type Loc = any
// Black on the light map, white on the dark one (black and white theme).
const ROUTE = () => (document.documentElement.dataset.theme === 'dark' ? '#FFFFFF' : '#111111')

/** Compliance band: label and colour (status, so it stays coloured in the black-and-white UI). */
function band(score?: number | null) {
  if (score === null || score === undefined) return { label: 'No inspection', color: '#9a9aa4' }
  if (score >= 80) return { label: 'Compliant', color: 'rgb(var(--c-success))' }
  if (score >= 50) return { label: 'At risk', color: 'rgb(var(--c-warning))' }
  return { label: 'Non-compliant', color: 'rgb(var(--c-error))' }
}

// Lucide-style outline glyphs (the same shapes as the icons in the list).
const GLYPH: Record<string, string> = {
  Branch: '<path d="M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z"/><path d="M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2"/><path d="M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="M10 6h4M10 10h4M10 14h4M10 18h4"/>',
  Booth: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/>',
  'Lite Branch': '<path d="M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/>',
}
const TypeIcon = ({ type, className }: { type: string; className?: string }) => {
  const I = type === 'Booth' ? Store : type === 'Lite Branch' ? House : Building2
  return <I aria-hidden className={className} strokeWidth={1.8} />
}

function km(a: [number, number] | null, l: Loc) {
  if (!a) return null
  const R = 6371, toR = (d: number) => (d * Math.PI) / 180
  const dLat = toR(l.lat - a[0]), dLng = toR(l.lng - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a[0])) * Math.cos(toR(l.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
const fmtKm = (k: number | null) => (k === null ? null : k < 10 ? `${k.toFixed(1)} km` : `${Math.round(k)} km`)

function markerEl(l: Loc, selected: boolean) {
  const el = document.createElement('button')
  el.type = 'button'
  el.className = `co-pin${selected ? ' is-selected' : ''}`
  el.dataset.band = bandKey(l.score)
  el.setAttribute('aria-label', `${l.name}, ${band(l.score).label}${l.score != null ? ` ${l.score}%` : ''}`)
  el.innerHTML = `<span class="co-pin-logo"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="#111114" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${GLYPH[l.loc_type] ?? GLYPH.Branch}</svg></span>`
    + `<span class="co-pin-chip"><svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/></svg>${l.score ?? '—'}</span>`
  return el
}

export function ComplianceMap() {
  const [panelOpen, setPanelOpen] = usePanelOpen()
  const [pinStatus, setPinStatus] = usePinStatus()
  const can = useCan()
  const nav = useNavigate()
  const snack = useSnack()
  const [theme] = useTheme()
  const [q, setQ] = useState('')
  const [type, setType] = useState('')
  const [sort, setSort] = useState<'nearest' | 'name' | 'score'>('nearest')
  const [filters, setFilters] = useState({ province: '', manager: '', partner: '' })
  const [showFilters, setShowFilters] = useState(false)
  const [showInfo, setShowInfo] = useState(false)
  const { data, isLoading, error } = useApi<any>(`/api/compliance/locations${qs({ province: filters.province, partner: filters.partner, manager: filters.manager })}`)
  const [selected, setSelected] = useState<string | null>(null)
  const [here, setHere] = useState<[number, number] | null>(null)
  const [route, setRoute] = useState<{ km: number; min: number } | null>(null)
  const [card, setCard] = useState<{ x: number; y: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const map = useRef<MLMap | null>(null)
  const markers = useRef<Map<string, Marker>>(new Map())
  const meMarker = useRef<Marker | null>(null)
  const [ready, setReady] = useState(false)
  const [offline, setOffline] = useState(false)
  // Removing locations (Provincial Managers: their own; full managers: any).
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [reason, setReason] = useState('')
  const qcRemove = useQueryClient()
  const { busy: removing, run: runRemove } = useMutate()
  const canRemove = (l: Loc) => !!data?.can_remove_any || (!!data?.can_remove_own && !!l.is_manager)
  const doRemove = async () => {
    const r = await runRemove(() => api<any>('/api/compliance/locations/remove', { body: { ids: picked, reason } }))
    if (r) {
      snack({ tone: 'success', message: `${r.removed} location${r.removed === 1 ? '' : 's'} removed from the map.${r.refused ? ` ${r.refused} you don’t manage were kept.` : ''}` })
      setConfirmRemove(false); setSelecting(false); setPicked([]); setReason(''); setSelected(null); qcRemove.invalidateQueries()
    }
  }

  const all: Loc[] = data?.items ?? []
  const items = useMemo(() => {
    const t = q.trim().toLowerCase()
    const list = all.filter((l) => (!type || l.loc_type === type) && (!t || `${l.name} ${l.province} ${l.partner_name ?? ''} ${l.managers ?? ''}`.toLowerCase().includes(t)))
    const d = (l: Loc) => km(here, l) ?? Infinity
    return [...list].sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name) : sort === 'score' ? (b.score ?? -1) - (a.score ?? -1) : here ? d(a) - d(b) : a.name.localeCompare(b.name))
  }, [all, q, type, sort, here])
  const sel = all.find((l) => l.id === selected) ?? null

  // Your position (for distances, "Nearest" and the route). Only on this page, in the browser.
  const locate = () => navigator.geolocation?.getCurrentPosition((p) => setHere([p.coords.latitude, p.coords.longitude]), () => {}, { enableHighAccuracy: true, timeout: 15000 })
  useEffect(() => { locate() }, [])

  // ---------------------------------------------------------------- map
  useEffect(() => {
    if (!box.current || map.current) return
    const m = new maplibregl.Map({
      container: box.current, style: coreOpsStyle(theme), bounds: ZIMBABWE, fitBoundsOptions: { padding: 24 },
      maxBounds: ZIMBABWE_MAX, attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false,
    })
    // Map credit (OpenStreetMap's licence needs it): just the ⓘ button; tapping it shows the text.
    m.on('load', () => m.getContainer().querySelectorAll('.maplibregl-ctrl-attrib').forEach((e) => e.classList.remove('maplibregl-compact-show')))
    m.touchZoomRotate.disableRotation()
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right')
    m.on('load', () => {
      // Zimbabwe is as far out as it goes.
      m.setMinZoom(Math.max(4.5, m.getZoom() - 0.1))
      setReady(true)
    })
    m.on('error', (e: any) => { if (String(e?.error?.message ?? '').match(/fetch|network|Failed/i)) setOffline(true) })
    m.on('click', (e) => { if ((e.originalEvent.target as HTMLElement).closest('.co-pin') == null) setSelected(null) })
    map.current = m
    return () => { m.remove(); map.current = null; markers.current.clear() }
  }, [])

  // Follow the app theme (dark / light map).
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    // Full reload (not a diff) so the colours always change and the route is redrawn after it.
    m.setStyle(coreOpsStyle(theme), { diff: false })
    m.once('style.load', () => drawRoute())
  }, [theme, ready])

  // Province borders (dashed, named); the filtered province is outlined and the rest dimmed.
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    const run = () => { showProvinces(m, filters.province || null, theme === 'dark') }
    if (m.isStyleLoaded()) run(); else m.once('idle', run)
  }, [ready, filters.province, theme])
  // Filtering by province zooms the map to that province; clearing it shows all of Zimbabwe.
  const firstFit = useRef(true)
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    if (firstFit.current) { firstFit.current = false; if (!filters.province) return }
    const anim = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900
    if (!filters.province) { m.fitBounds(ZIMBABWE as any, { padding: 24, duration: anim }); return }
    provinceBounds(filters.province).then((b) => { if (b) m.fitBounds(b, { padding: 48, duration: anim }) })
    setSelected(null)
  }, [filters.province, ready])

  // Markers.
  useEffect(() => {
    const m = map.current
    if (!m) return
    markers.current.forEach((mk) => mk.remove())
    markers.current.clear()
    for (const l of items) {
      const el = markerEl(l, l.id === selected)
      el.addEventListener('click', (ev) => { ev.stopPropagation(); setSelected(l.id) })
      markers.current.set(l.id, new maplibregl.Marker({ element: el, anchor: 'top' }).setLngLat([l.lng, l.lat]).addTo(m))
    }
  }, [items, selected])

  // You are here.
  useEffect(() => {
    const m = map.current
    meMarker.current?.remove()
    if (!m || !here) return
    const el = document.createElement('span')
    el.className = 'co-me'
    el.title = 'You are here'
    meMarker.current = new maplibregl.Marker({ element: el }).setLngLat([here[1], here[0]]).addTo(m)
  }, [here, ready])

  // Selected: fly there, place the card, fetch the road route from you.
  useEffect(() => {
    const m = map.current
    setRoute(null)
    if (!m || !sel) { setCard(null); drawRoute(null); return }
    m.flyTo({ center: [sel.lng, sel.lat], zoom: Math.max(m.getZoom(), 12.5), offset: [-120, 40], duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900 })
    const place = () => { const p = m.project([sel.lng, sel.lat]); setCard({ x: p.x, y: p.y }) }
    place()
    m.on('move', place)
    if (here) {
      const ctl = new AbortController()
      fetch(`https://router.project-osrm.org/route/v1/driving/${here[1]},${here[0]};${sel.lng},${sel.lat}?overview=full&geometries=geojson`, { signal: ctl.signal })
        .then((r) => r.json()).then((j) => {
          const rt = j.routes?.[0]
          if (!rt) return
          setRoute({ km: rt.distance / 1000, min: rt.duration / 60 })
          drawRoute(rt.geometry)
          // Zoom to the journey (you → location), leaving room for the location card.
          const b = new maplibregl.LngLatBounds()
          rt.geometry.coordinates.forEach((c: [number, number]) => b.extend(c))
          m.fitBounds(b, { padding: { top: 80, bottom: 80, left: 70, right: Math.min(380, (box.current?.clientWidth ?? 800) * 0.4) }, maxZoom: 16, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1200 })
        }).catch(() => {})
      return () => { ctl.abort(); m.off('move', place) }
    }
    return () => { m.off('move', place) }
  }, [selected, here, ready])

  const lastRoute = useRef<any>(null)
  function drawRoute(geom?: any) {
    const m = map.current
    if (!m) return
    if (geom !== undefined) lastRoute.current = geom
    // isStyleLoaded() is also false while tiles are still loading (e.g. during the fly-in):
    // draw as soon as the map settles instead of skipping.
    if (!m.isStyleLoaded()) { m.once('idle', () => drawRoute()); return }
    const g = lastRoute.current
    const data: any = { type: 'Feature', properties: {}, geometry: g ?? { type: 'LineString', coordinates: [] } }
    const src = m.getSource('route') as maplibregl.GeoJSONSource | undefined
    if (src) { src.setData(data); return }
    m.addSource('route', { type: 'geojson', data })
    m.addLayer({ id: 'route-glow', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ROUTE(), 'line-width': 10, 'line-opacity': 0.18, 'line-blur': 2 } })
    m.addLayer({ id: 'route', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ROUTE(), 'line-width': 3.5 } })
  }

  useEffect(() => { if (selected) document.getElementById(`loc-${selected}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [selected])

  const types = ['', ...(data?.types ?? [])]
  const nFilters = Object.values(filters).filter(Boolean).length

  return (
    <div className="co-locmap overflow-hidden rounded-[28px] border border-line bg-surface shadow-lift md:h-full">
      <div className={`co-split grid h-[calc(100dvh-150px)] min-h-[420px] grid-cols-1 grid-rows-[minmax(0,1fr)] md:h-full md:[grid-template-columns:var(--panel)_minmax(0,1fr)] ${panelOpen ? '' : 'is-closed'}`} style={{ ['--panel' as any]: panelOpen ? '320px' : '0px' }}>
        {/* ------------------------------------------------ panel */}
        <aside className="co-split-panel relative z-10 flex min-h-0 flex-col overflow-hidden border-b border-line bg-surface md:border-b-0 md:border-r" aria-label="Locations" aria-hidden={!panelOpen || undefined} {...({ inert: !panelOpen ? '' : undefined } as any)}>
          <div className="co-panel-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain md:w-[320px]">
          <div className="flex items-center gap-3 px-4 pt-4">
            <button className="co-icon-btn" aria-label="Back" title="Back" onClick={() => nav(-1)}><ArrowLeft aria-hidden className="h-4 w-4" /></button>
            <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
              <CoreOpsMark className="h-7 w-7" round={9} />
              <h1 className="truncate text-[15px] font-semibold text-ink-strong">Booths &amp; Branches</h1>
            </div>
            <div className="relative">
              <button className="co-icon-btn" aria-label="Legend" title="Legend" aria-expanded={showInfo} onClick={() => setShowInfo(!showInfo)}><Info aria-hidden className="h-4 w-4" /></button>
              {showInfo && (
                <div className="absolute right-0 top-10 z-20 w-60 rounded-2xl border border-line bg-surface p-3 text-[12px] shadow-pop">
                  <p className="mb-2 font-semibold text-ink-strong">Compliance score</p>
                  {[['Compliant', '80–100%', 80], ['At risk', '50–79%', 60], ['Non-compliant', 'below 50%', 10], ['No inspection', '', null]].map(([l, r, s]) => (
                    <p key={l as string} className="flex items-center gap-2 py-0.5 text-ink-body"><span className="h-2 w-2 rounded-full" style={{ background: band(s as any).color }} />{l} <span className="text-ink-3">{r}</span></p>
                  ))}
                  <p className="mt-2 border-t border-line pt-2 text-ink-3">The number on each marker is the latest inspection score. The green line is the road route from you (OSRM).</p>
                </div>
              )}
            </div>
          </div>

          <div className="px-4 pt-4">
            <label className="relative block">
              <span className="sr-only">Search locations</span>
              <input className="h-10 w-full rounded-xl border border-line bg-muted pl-3.5 pr-9 text-[13px] text-ink-strong placeholder:text-ink-3 focus:border-ink-3 focus:outline-none" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} />
              <Search aria-hidden className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            </label>
            <div className="mt-3 flex items-end gap-2 text-[11px] text-ink-3">
              <label className="flex flex-col gap-1">Show me:
                <span className="relative">
                  <Select className="co-mini-select" value={type} onChange={(e) => setType(e.target.value)}>
                    {types.map((t: string) => <option key={t} value={t}>{t || 'All types'}</option>)}
                  </Select>
                  <ChevronDown aria-hidden className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2" />
                </span>
              </label>
              <label className="flex flex-col gap-1">Sort by:
                <span className="relative">
                  <Select className="co-mini-select" value={sort} onChange={(e) => setSort(e.target.value as any)}>
                    <option value="nearest">Nearest</option><option value="name">Name</option><option value="score">Score</option>
                  </Select>
                  <ChevronDown aria-hidden className="pointer-events-none absolute right-2 top-1/2 h-3 w-3 -translate-y-1/2" />
                </span>
              </label>
              <span className="relative ml-auto">
                <button className="co-mini-btn" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
                  <SlidersHorizontal aria-hidden className="h-3.5 w-3.5" />Filters{nFilters ? ` · ${nFilters}` : ''}
                </button>
                {showFilters && (
                  <div className="absolute right-0 top-10 z-20 w-64 space-y-3 rounded-2xl border border-line bg-surface p-3 shadow-pop">
                    {[['province', 'Province', (data?.provinces ?? []).map((p: string) => [p, p])], ['manager', 'Provincial manager', (data?.managers ?? []).map((m: any) => [m.id, m.name])],
                      ['partner', 'Partner', [['Third-Party Partner', 'Third-Party Partner'], ['Stand-alone', 'Stand-alone']]]].map(([k, label, opts]: any) => (
                      <label key={k} className="block text-[12px] text-ink-2">{label}
                        <Select className="input mt-1 h-9 text-[13px]" value={(filters as any)[k]} onChange={(e) => setFilters({ ...filters, [k]: e.target.value })}>
                          <option value="">All</option>{opts.map(([v, t]: string[]) => <option key={v} value={v}>{t}</option>)}
                        </Select>
                      </label>
                    ))}
                    <div className="flex justify-between">
                      <button className="btn-ghost btn-sm" onClick={() => setFilters({ province: '', manager: '', partner: '' })}>Clear</button>
                      <button className="btn-primary btn-sm" onClick={() => setShowFilters(false)}><Check aria-hidden className="h-3.5 w-3.5" />Done</button>
                    </div>
                  </div>
                )}
              </span>
            </div>
          </div>

          {data?.can_remove_own && (
            <div className="mx-4 mt-3 flex items-center gap-2 text-[12px]">
              {selecting ? <>
                <span className="flex-1 text-ink-body">{picked.length ? `${picked.length} selected` : 'Tick the locations to remove'}</span>
                <button className="btn-ghost btn-sm" onClick={() => setPicked(items.filter(canRemove).map((l) => l.id))}>All shown</button>
                <button className="btn-ghost btn-sm" onClick={() => { setSelecting(false); setPicked([]) }}>Cancel</button>
              </> : <>
                <span className="flex-1 text-ink-3">{items.length} location{items.length === 1 ? '' : 's'}{filters.province ? ` in ${filters.province}` : ''}</span>
                <button className="btn-ghost btn-sm" onClick={() => setSelecting(true)}><Trash2 aria-hidden className="h-3.5 w-3.5" />Remove locations</button>
              </>}
            </div>
          )}
          <ul className="mt-3 px-2 pb-3" aria-live="polite">
            {isLoading && Array.from({ length: 6 }).map((_, i) => <li key={i} className="mx-2 my-2 h-12 animate-pulse rounded-xl bg-muted" />)}
            {error && <li className="px-3 py-6 text-center text-[13px] text-ink-3">Locations could not be loaded.</li>}
            {!isLoading && !items.length && !error && <li className="px-3 py-10 text-center text-[13px] text-ink-3">No locations match.</li>}
            {items.map((l) => {
              const b = band(l.score)
              const d = fmtKm(km(here, l))
              return (
                <li key={l.id} id={`loc-${l.id}`}>
                  <button onClick={() => selecting ? (canRemove(l) && setPicked(picked.includes(l.id) ? picked.filter((x) => x !== l.id) : [...picked, l.id])) : setSelected(l.id)}
                    aria-pressed={selecting ? picked.includes(l.id) : l.id === selected} disabled={selecting && !canRemove(l)} title={selecting && !canRemove(l) ? 'Only its assigned Provincial Managers can remove this location' : undefined}
                    className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${(selecting ? picked.includes(l.id) : l.id === selected) ? 'bg-muted' : 'hover:bg-muted/60'}`}>
                    {selecting && <span aria-hidden className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border ${picked.includes(l.id) ? 'border-primary bg-primary text-on-primary' : 'border-ink-4'}`}>{picked.includes(l.id) && <Check className="h-3 w-3" strokeWidth={3} />}</span>}
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#111114] ring-1 ring-black/5" style={{ background: "#fff" }}><TypeIcon type={l.loc_type} className="h-[18px] w-[18px]" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium text-ink-strong">{l.name}</span>
                      <span className="block truncate text-[11px] text-ink-3">{d ?? l.province} <span aria-hidden>•</span> <span style={{ color: b.color }}>{b.label}{l.score != null ? ` ${l.score}%` : ''}</span></span>
                    </span>
                    <span className="flex shrink-0 flex-col items-center gap-1.5 text-ink-3">
                      <span title={l.gps_verified ? 'GPS verified' : 'GPS not verified'}><ShieldCheck aria-hidden className={`h-3.5 w-3.5 ${l.gps_verified ? 'text-ink-body' : 'opacity-40'}`} /></span>
                      <span title={`${l.tellers} teller${l.tellers === 1 ? '' : 's'}`}><Users aria-hidden className="h-3.5 w-3.5" /></span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {selecting ? (
            <div className="sticky bottom-0 z-10 flex gap-2 border-t border-line bg-surface p-3">
              <button className="btn-danger flex-1" disabled={!picked.length} onClick={() => setConfirmRemove(true)}><Trash2 aria-hidden className="h-4 w-4" />Remove {picked.length || ''} from the map</button>
            </div>
          ) : can('ops.loc_add', 'create') && (
            <div className="sticky bottom-0 z-10 flex gap-2 border-t border-line bg-surface p-3">
              <Link to="/e/compliance/new" className="btn-secondary flex-1"><Plus aria-hidden className="h-4 w-4" />Add location</Link>
              <ImportLocations />
            </div>
          )}
          </div>
        </aside>

        {/* ------------------------------------------------ map */}
        <div className="relative isolate min-h-[420px] overflow-hidden">
          <PanelToggle open={panelOpen} onChange={setPanelOpen} />
          <div ref={box} style={{ position: "absolute", inset: 0 }} className={pinStatus ? 'co-status-on' : ''} role="region" aria-label="Map of locations in Zimbabwe" />
          <PinStatusToggle on={pinStatus} onChange={setPinStatus} className="absolute right-3 top-14 z-10" />
          {offline && <div className="absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded-xl bg-surface/95 px-3 py-2 text-[12px] text-ink-2 shadow-pop">Map tiles need internet (OpenFreeMap). Locations are still listed on the left.</div>}
          <button className="co-icon-btn absolute right-3 top-3 z-10 bg-surface shadow-pop" aria-label="Show my location" title="My location" onClick={() => { locate(); if (here) map.current?.flyTo({ center: [here[1], here[0]], zoom: 12 }) }}>
            <LocateFixed aria-hidden className="h-4 w-4" />
          </button>
          {sel && card && box.current && (
            <LocationCard l={sel} d={fmtKm(route?.km ?? km(here, sel))} route={route} x={card.x} y={card.y} w={box.current.clientWidth} h={box.current.clientHeight}
              onClose={() => setSelected(null)} onMore={() => nav(`/e/compliance/${sel.id}`)} onNavigate={() => nav(`/e/compliance/${sel.id}?navigate=1`)} />
          )}
        </div>
      </div>
      <Modal open={confirmRemove} onClose={() => setConfirmRemove(false)} title={`Remove ${picked.length} location${picked.length === 1 ? '' : 's'}?`}
        footer={<><button className="btn-secondary" onClick={() => setConfirmRemove(false)}>Cancel</button><button className="btn-danger" disabled={removing} onClick={doRemove}><Trash2 aria-hidden className="h-4 w-4" />Remove</button></>}>
        <p className="mb-3 text-[14px]">{all.filter((l) => picked.includes(l.id)).slice(0, 6).map((l) => l.name).join(', ')}{picked.length > 6 ? ` and ${picked.length - 6} more` : ''} will no longer appear on the map, in lists or checklists. Their inspection history is kept for the audit.</p>
        <Field label="Reason">{(id) => <input id={id} className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Closed, duplicate, wrong position" />}</Field>
      </Modal>
    </div>
  )
}

function LocationCard({ l, d, route, x, y, w, h, onClose, onMore, onNavigate }: { l: Loc; d: string | null; route: { km: number; min: number } | null; x: number; y: number; w: number; h: number; onClose: () => void; onMore: () => void; onNavigate: () => void }) {
  const b = band(l.score)
  const CW = 300, CH = 250
  // To the right of the marker, kept inside the map.
  const left = Math.min(Math.max(12, x + 28), w - CW - 12)
  const top = Math.min(Math.max(12, y - 40), h - CH - 12)
  const eta = route ? (route.min < 60 ? `${Math.round(route.min)} min` : `${Math.floor(route.min / 60)} h ${Math.round(route.min % 60)} min`) : null
  return (
    <div className="co-loccard absolute z-10 rounded-2xl border border-white/10 p-4 text-white shadow-pop" style={{ left, top, width: CW }} role="dialog" aria-label={l.name}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#111114]" style={{ background: "#fff" }}><TypeIcon type={l.loc_type} className="h-[18px] w-[18px]" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold">{l.name}</span>
          <span className="block text-[11px] text-white/55">{d ?? l.province}{eta ? ` · ${eta} drive` : ''} <span aria-hidden>•</span> <span style={{ color: b.color }}>{b.label}</span></span>
        </span>
        <button className="rounded-lg p-1 text-white/50 hover:bg-white/10 hover:text-white" aria-label="Close" onClick={onClose}><X aria-hidden className="h-4 w-4" /></button>
      </div>
      <div className="mt-3 grid grid-cols-3 gap-1.5 text-[11px]">
        <span className="co-chip" title="Latest inspection score"><ShieldCheck aria-hidden className="h-3.5 w-3.5" />{l.score ?? '—'}{l.score != null ? '%' : ''}</span>
        <span className="co-chip" title="Tellers"><Users aria-hidden className="h-3.5 w-3.5" />{l.tellers}</span>
        <span className="co-chip" title="Last inspection"><CalendarCheck aria-hidden className="h-3.5 w-3.5" />{l.last_inspection ? date(l.last_inspection).replace(/ \d{4}$/, '') : '—'}</span>
      </div>
      <p className="mt-3 text-[14px] font-semibold leading-snug">{l.loc_type} in {l.province}</p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11.5px] leading-relaxed text-white/60">
        <li>{l.partner_status === 'Stand-alone' ? 'Stand-alone location' : `Third-party partner: ${l.partner_name}`}{l.head_teller ? ` · head teller ${l.head_teller}` : ''}.</li>
        {l.managers && <li>Provincial manager{l.managers.includes(',') ? 's' : ''}: {l.managers}.</li>}
      </ul>
      <div className="mt-3.5 grid grid-cols-2 gap-2">
        <button className="flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium text-[#111114] transition hover:opacity-90" style={{ background: "#fff", color: "#111114" }} onClick={onNavigate}><Navigation aria-hidden className="h-3.5 w-3.5" />Navigate</button>
        <button className="h-10 cursor-pointer rounded-xl border border-white/15 bg-white/5 text-[13px] font-medium text-white transition hover:bg-white/10" onClick={onMore}>More Details</button>
      </div>
    </div>
  )
}

/** Import many locations from a file (JSON {"items": [...]} or a CSV with columns
 *  name, loc_type, province, partner_status, partner_name, lat, lng, address). They are added
 *  without an inspection; ones already on the map (same name, same place) are skipped. */
function ImportLocations() {
  const snack = useSnack()
  const qc = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const parse = (text: string, file: string): any[] => {
    if (file.toLowerCase().endsWith('.json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
      const j = JSON.parse(text)
      return Array.isArray(j) ? j : j.items ?? []
    }
    // CSV with a header row; quoted fields may contain commas.
    const rows = text.split(/\r?\n/).filter((l) => l.trim())
    const cells = (l: string) => { const out: string[] = []; let cur = '', q = false
      for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++ } else if (c === '"') q = false; else cur += c } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = '' } else cur += c }
      out.push(cur); return out.map((x) => x.trim()) }
    const head = cells(rows[0]).map((h) => h.toLowerCase())
    return rows.slice(1).map((l) => { const v = cells(l); const o: any = {}; head.forEach((h, i) => { o[h] = v[i] }); o.lat = parseFloat(o.lat); o.lng = parseFloat(o.lng); if (!o.partner_name) delete o.partner_name; if (!o.partner_status) delete o.partner_status; return o })
  }
  const pick = async (f: File) => {
    setBusy(true)
    try {
      const items = parse(await f.text(), f.name)
      if (!items.length) throw new Error('No locations found in the file.')
      const r = await api<any>('/api/compliance/locations/import', { body: { items } })
      qc.invalidateQueries()
      snack({ tone: r.rejected ? 'warning' : 'success', message: `${r.added} location${r.added === 1 ? '' : 's'} added${r.skipped ? `, ${r.skipped} already on the map` : ''}${r.rejected ? `, ${r.rejected} not added (${(r.problems ?? [])[0] ?? 'check the file'})` : ''}.` })
    } catch (e) {
      snack({ tone: 'error', message: e instanceof SyntaxError ? 'That file could not be read. Use a JSON or CSV file.' : (e as Error).message })
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }
  return (
    <>
      <button className="btn-ghost shrink-0 px-3" disabled={busy} onClick={() => input.current?.click()} title="Import locations from a file (JSON or CSV)" aria-label="Import locations from a file">
        {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Upload aria-hidden className="h-4 w-4" />}Import
      </button>
      <input ref={input} type="file" accept=".json,.csv,application/json,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) pick(f) }} />
    </>
  )
}
