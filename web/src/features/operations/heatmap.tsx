import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Building2, Flame, MapPin, RefreshCw, ShieldAlert, Users, X } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { DataTable, Notice, PageHeader, Skeleton, StatCard, StatGrid, complianceBand, useApi } from '@/shared/components/ui'
import { num, relative } from '@/shared/lib/format'
import { HEAT_RAMP, HeatPoint } from '@/shared/lib/maps'
import { useCan } from '@/app/session'
import { HeatCallout, HeatDot, HeatFocus, HeatLabel, HeatMapView } from '@/features/operations/map'

type Layer = 'population' | 'locations' | 'risk' | 'coverage'
const LAYERS: { key: Layer; label: string; icon: any; text: string; metric: string }[] = [
  { key: 'population', label: 'Population', icon: Users, text: 'Where people live: towns by urban population, plus each province’s rural population.', metric: 'People' },
  { key: 'locations', label: 'Our locations', icon: Building2, text: 'Density of your branches, booths and lite branches, weighted by tellers.', metric: 'Locations' },
  { key: 'risk', label: 'Compliance risk', icon: ShieldAlert, text: 'Denser where locations score lower on their latest inspection.', metric: 'Avg. score' },
  { key: 'coverage', label: 'Coverage gap', icon: Flame, text: 'Denser where more people share each location — the provinces served least.', metric: 'People per location' },
]

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const RING = [[0, 0], [1, 0], [0.5, 0.87], [-0.5, 0.87], [-1, 0], [-0.5, -0.87], [0.5, -0.87]]

/** Spread a province-wide value over 7 points around its centroid, sized by area. */
function ring(p: any, w: number, r: number): HeatPoint[] {
  const spread = Math.sqrt(p.area_km2) / 160
  return RING.map(([dx, dy]) => ({ lat: p.lat + dy * spread * 0.8, lng: p.lng + dx * spread, w: w / RING.length, r }))
}

/** Biggest towns first, skipping any within ~50 km of a bigger one (e.g. Harare suburbs). */
function spacedTowns(towns: any[], min = 30000) {
  const kept: any[] = []
  for (const t of [...towns].sort((a, b) => b.population - a.population)) {
    if (t.population < min) break
    if (kept.every((k) => Math.hypot(k.lat - t.lat, k.lng - t.lng) > 0.45)) kept.push(t)
  }
  return kept
}

export function HeatMap() {
  const can = useCan()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { data, isLoading, error, dataUpdatedAt } = useApi<any>('/api/heatmap')
  const [layer, setLayer] = useState<Layer>('population')
  const [mode, setMode] = useState<'dots' | 'smooth'>('dots')
  const [towns, setTowns] = useState(true)
  const [showLocs, setShowLocs] = useState(true)
  const [intensity, setIntensity] = useState(1.3)
  const [radius, setRadius] = useState(1)
  const [focus, setFocus] = useState<HeatFocus>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [engine, setEngine] = useState<'google' | 'leaflet' | null>(null)

  const provinces: any[] = data?.provinces ?? []
  const locations: any[] = data?.locations ?? []
  const info = LAYERS.find((l) => l.key === layer)!

  const points = useMemo<HeatPoint[]>(() => {
    if (!data) return []
    switch (layer) {
      case 'population':
        return [...data.towns.map((t: any) => ({ lat: t.lat, lng: t.lng, w: t.population, r: 0.9 })), ...provinces.flatMap((p) => ring(p, p.rural_population, 1.8))]
      case 'locations':
        return locations.map((l) => ({ lat: l.lat, lng: l.lng, w: 1 + (l.tellers ?? 0), r: 1 }))
      case 'risk':
        return locations.map((l) => ({ lat: l.lat, lng: l.lng, w: l.score === null ? 15 : 105 - l.score, r: 1.1 }))
      case 'coverage':
        // No locations at all = the whole population is unserved.
        return provinces.flatMap((p) => ring(p, p.locations ? p.population / p.locations : p.population * 1.5, 3))
    }
  }, [data, layer])

  // Dark callouts for the top places on the current layer (Cyclops map tooltips).
  const callouts = useMemo<HeatCallout[]>(() => {
    if (!data) return []
    if (layer === 'population') return spacedTowns(data.towns).slice(0, 4).map((t) => ({ lat: t.lat, lng: t.lng, title: t.name, value: compact.format(t.population) }))
    if (layer === 'locations') return [...provinces].filter((p) => p.locations).sort((a, b) => b.locations - a.locations).slice(0, 4).map((p) => ({ lat: p.lat, lng: p.lng, title: p.name, value: `${p.locations} location${p.locations === 1 ? '' : 's'}` }))
    if (layer === 'risk') return [...locations].filter((l) => l.score !== null).sort((a, b) => a.score - b.score).slice(0, 3).map((l) => ({ lat: l.lat, lng: l.lng, title: l.name, value: `${l.score}% score` }))
    return [...provinces].sort((a, b) => (b.locations ? b.population / b.locations : Infinity) - (a.locations ? a.population / a.locations : Infinity)).slice(0, 4).map((p) => ({ lat: p.lat, lng: p.lng, title: p.name, value: p.locations ? `${compact.format(p.population / p.locations)} / location` : 'No locations' }))
  }, [data, layer])

  // Plain labels for the other larger towns (callout places are skipped).
  const labels = useMemo<HeatLabel[]>(() => {
    if (!towns || !data) return []
    const taken = callouts.map((c) => c.title)
    return spacedTowns(data.towns).filter((t) => !taken.includes(t.name) && callouts.every((c) => Math.hypot(c.lat - t.lat, c.lng - t.lng) > 0.35)).map((t) => ({ lat: t.lat, lng: t.lng, text: t.name }))
  }, [data, towns, callouts])

  const dots = useMemo<HeatDot[]>(() => (showLocs ? locations.map((l) => ({ id: l.id, lat: l.lat, lng: l.lng, color: complianceBand(l.score).color, title: `${l.name} · ${l.loc_type} · ${l.score ?? '—'}%` })) : []), [locations, showLocs])

  const metric = (p: any): number | null => layer === 'population' ? p.population : layer === 'locations' ? p.locations : layer === 'risk' ? p.avg_score : p.locations ? p.people_per_location : null
  const ranked = [...provinces].sort((a, b) => {
    const x = metric(a), y = metric(b)
    if (layer === 'risk') return (x ?? 101) - (y ?? 101)
    if (layer === 'coverage') return (y === null ? Infinity : y) - (x === null ? Infinity : x) || b.population - a.population
    return (y ?? 0) - (x ?? 0)
  })
  const maxMetric = Math.max(1, ...provinces.map((p) => metric(p) ?? 0))
  const fmt = (p: any) => {
    const v = metric(p)
    if (layer === 'risk') return v === null ? 'No data' : `${v}%`
    if (layer === 'coverage') return v === null ? 'No locations' : `${compact.format(v)} / loc.`
    return layer === 'population' ? compact.format(v ?? 0) : num(v ?? 0)
  }
  const sel = provinces.find((p) => p.name === selected)
  const pick = (p: any) => { setSelected(p.name); setFocus({ lat: p.lat, lng: p.lng, zoom: p.area_km2 < 2000 ? 10 : 7.5, n: Date.now() }) }

  const covered = provinces.filter((p) => p.locations > 0).length
  const totalPop = data?.total_population ?? 0
  const urban = provinces.reduce((s, p) => s + (p.population - p.rural_population), 0)
  const leastServed = [...provinces].sort((a, b) => (b.locations ? b.population / b.locations : Infinity) - (a.locations ? a.population / a.locations : Infinity))[0]
  const maxSide = Math.max(1, ...provinces.flatMap((p) => [p.population - p.rural_population, p.rural_population]))

  if (error) return <Notice tone="error">{error.message}</Notice>

  return (
    <>
      <PageHeader title="Demographic map" description="Zimbabwe population, your locations, and where coverage and compliance need attention." />
      <StatGrid>
        <StatCard label="Population (2022 census)" value={isLoading ? '—' : num(totalPop)} hint="10 provinces" icon={Users} />
        <StatCard label="Our locations" to="/e/compliance" value={isLoading ? '—' : num(locations.length)} hint={`In ${covered} of 10 provinces`} icon={MapPin} />
        <StatCard label="People per location" value={isLoading || !locations.length ? '—' : compact.format(totalPop / locations.length)} hint="National average" icon={Building2} />
        <StatCard label="Least served province" value={isLoading ? '—' : leastServed?.name ?? '—'} hint={leastServed ? (leastServed.locations ? `${compact.format(leastServed.population / leastServed.locations)} people per location` : `No locations for ${compact.format(leastServed.population)} people`) : undefined} icon={Flame} tone="warning" />
      </StatGrid>

      {/* Reach card: figures on the left, dot map on the right (Cyclops "Campaign Reach"). */}
      <section className="card mb-6 overflow-hidden" aria-label="Heat map">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div role="radiogroup" aria-label="Heat layer" className="seg max-w-full flex-wrap">
            {LAYERS.map((l) => (
              <button key={l.key} role="radio" aria-checked={layer === l.key} onClick={() => setLayer(l.key)} className="inline-flex items-center gap-1.5">
                <l.icon aria-hidden className="h-3.5 w-3.5" />{l.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div role="radiogroup" aria-label="Heat style" className="seg">
              <button role="radio" aria-checked={mode === 'dots'} onClick={() => setMode('dots')}>Dots</button>
              <button role="radio" aria-checked={mode === 'smooth'} onClick={() => setMode('smooth')}>Smooth</button>
            </div>
            <button className={`btn-secondary btn-sm ${towns ? 'border-primary text-primary' : ''}`} aria-pressed={towns} onClick={() => setTowns(!towns)}>Towns</button>
            <button className={`btn-secondary btn-sm ${showLocs ? 'border-primary text-primary' : ''}`} aria-pressed={showLocs} onClick={() => setShowLocs(!showLocs)}><MapPin aria-hidden className="h-3.5 w-3.5" />Our locations</button>
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)]">
          <div className="space-y-5 border-b border-line p-5 lg:border-b-0 lg:border-r">
            <div><p className="text-[13px] text-ink-2">{info.label}</p><p className="mt-1 text-[13px] leading-snug text-ink-3">{info.text}</p></div>
            <div><p className="text-[13px] text-ink-2">Coverage</p><p className="text-xl font-semibold">{covered} <span className="text-sm font-normal text-ink-2">of 10 provinces</span></p></div>
            <div><p className="text-[13px] text-ink-2">People in covered provinces</p><p className="tabular text-xl font-semibold">{num(provinces.filter((p) => p.locations).reduce((s, p) => s + p.population, 0))}</p></div>
            <div><p className="text-[13px] text-ink-2">Urban share</p><p className="text-xl font-semibold">{totalPop ? Math.round((urban / totalPop) * 100) : 0}%</p></div>
            <div>
              <p className="mb-1.5 text-[13px] text-ink-2">{info.metric}</p>
              <div aria-hidden className="h-2 rounded-full" style={{ background: `linear-gradient(90deg, ${HEAT_RAMP.slice(1).map(([s, c]) => `${c} ${s * 100}%`).join(', ')})` }} />
              <div className="mt-1 flex justify-between text-[11px] text-ink-3"><span>Low</span><span>{layer === 'risk' ? 'Worse' : 'High'}</span></div>
              <label className="mt-3 flex items-center gap-2 text-xs text-ink-2"><span className="w-16">Intensity</span><input type="range" min={0.4} max={2.5} step={0.1} value={intensity} onChange={(e) => setIntensity(+e.target.value)} className="flex-1 accent-primary" /></label>
              <label className="mt-1 flex items-center gap-2 text-xs text-ink-2"><span className="w-16">Spread</span><input type="range" min={0.5} max={2} step={0.1} value={radius} onChange={(e) => setRadius(+e.target.value)} className="flex-1 accent-primary" /></label>
            </div>
            {showLocs && (
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-2">
                {[['≥80%', '#16A34A'], ['50–79%', '#D97706'], ['<50%', '#DC2626'], ['No data', '#94A3B8']].map(([l, c]) => <span key={l} className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />{l}</span>)}
              </div>
            )}
            <div className="text-xs text-ink-3">
              <p>Updated {dataUpdatedAt ? relative(new Date(dataUpdatedAt).toISOString()) : '—'}</p>
              <button className="link mt-1 inline-flex items-center gap-1 text-xs" onClick={() => qc.invalidateQueries({ queryKey: ['/api/heatmap'] })}><RefreshCw aria-hidden className="h-3 w-3" />Click to refresh</button>
              {engine && <p className="mt-2">{engine === 'google' ? 'Base map: Google Maps' : 'Base map: OpenStreetMap (set GOOGLE_MAPS_API_KEY for Google Maps)'}</p>}
            </div>
          </div>
          <div className="relative h-[460px] bg-[#f7f8fa] md:h-[600px]">
            {isLoading ? <Skeleton className="h-full w-full rounded-none" /> : (
              <HeatMapView className="absolute inset-0" points={points} mode={mode} labels={labels} callouts={callouts} dots={dots} focus={focus} intensity={intensity} radius={radius}
                onDot={can('ops.map') ? (id) => nav(`/e/compliance/${id}`) : undefined} onEngine={setEngine} />
            )}
          </div>
        </div>
      </section>

      <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
        <section className="card flex max-h-[520px] min-h-0 flex-col" aria-label="Provinces">
          <header className="px-5 pb-2 pt-4"><h2 className="text-[15px] font-semibold">Provinces by {info.metric.toLowerCase()}</h2><p className="text-[13px] text-ink-2">Select one to zoom the map.</p></header>
          <ol className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-3">
            {ranked.map((p, i) => {
              const v = metric(p)
              const pct = layer === 'risk' ? (v === null ? 0 : 100 - v) : layer === 'coverage' && v === null ? 100 : ((v ?? 0) / maxMetric) * 100
              return (
                <li key={p.name}>
                  <button onClick={() => pick(p)} aria-pressed={selected === p.name} className={`w-full cursor-pointer rounded-lg px-2 py-2 text-left ${selected === p.name ? 'bg-muted' : 'hover:bg-muted/60'}`}>
                    <span className="flex items-center justify-between gap-2 text-[13px]"><span className="truncate"><span className="tabular mr-2 text-ink-3">{i + 1}</span>{p.name}</span><span className="tabular shrink-0 text-ink-2">{fmt(p)}</span></span>
                    <span aria-hidden className="hatch mt-1.5 block h-2 overflow-hidden rounded-full"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(3, pct)}%` }} /></span>
                  </button>
                </li>
              )
            })}
          </ol>
        </section>

        {/* Butterfly bars, like Cyclops "Audience Age & Gender". */}
        <section className="card" aria-label="Urban and rural population">
          <header className="px-5 pb-2 pt-4"><h2 className="text-[15px] font-semibold">Urban and rural population</h2></header>
          <div className="flex justify-center gap-8 pb-3 text-[13px]"><span className="flex items-center gap-1.5 font-medium text-primary-deep"><span className="h-2.5 w-2.5 rounded-sm bg-primary-deep" />Urban</span><span className="flex items-center gap-1.5 font-medium text-success"><span className="h-2.5 w-2.5 rounded-sm bg-success" />Rural</span></div>
          <ul className="space-y-2 px-5 pb-5">
            {[...provinces].sort((a, b) => b.population - a.population).map((p) => {
              const u = p.population - p.rural_population
              return (
                <li key={p.name} className="grid grid-cols-[1fr_92px_1fr] items-center gap-2" title={`${p.name}: ${num(u)} urban, ${num(p.rural_population)} rural`}>
                  <span className="flex justify-end"><span className="h-4 rounded-l-sm bg-primary-deep" style={{ width: `${Math.max(1, (u / maxSide) * 100)}%` }} /></span>
                  <span className="truncate text-center text-[11px] text-ink-2">{p.name.replace('Mashonaland', 'Mash.').replace('Matabeleland', 'Mat.')}</span>
                  <span><span className="block h-4 rounded-r-sm bg-success" style={{ width: `${Math.max(1, (p.rural_population / maxSide) * 100)}%` }} /></span>
                </li>
              )
            })}
          </ul>
        </section>

        <section className="card" aria-label="Province detail">
          {sel ? (
            <>
              <header className="flex items-start justify-between px-5 pb-2 pt-4"><div><h2 className="text-[15px] font-semibold">{sel.name}</h2><p className="text-[13px] text-ink-2">Province detail</p></div><button className="btn-ghost btn-sm px-2" aria-label="Clear selection" onClick={() => setSelected(null)}><X aria-hidden className="h-4 w-4" /></button></header>
              <dl className="grid grid-cols-2 gap-3 px-5 pb-5">
                {[['Population', num(sel.population)], ['Density', `${num(sel.density)} / km²`], ['Rural share', `${Math.round((sel.rural_population / sel.population) * 100)}%`], ['Our locations', String(sel.locations)], ['People / location', sel.people_per_location ? num(sel.people_per_location) : '—'], ['Avg. score', sel.avg_score === null ? '—' : `${sel.avg_score}%`]].map(([k, v]) => (
                  <div key={k} className="rounded-lg bg-muted/70 p-3"><dt className="text-xs text-ink-2">{k}</dt><dd className="tabular mt-0.5 text-lg font-semibold">{v}</dd></div>
                ))}
              </dl>
            </>
          ) : (
            <div className="flex h-full min-h-[240px] flex-col items-center justify-center p-6 text-center">
              <span className="chip mb-3 h-12 w-12 bg-muted text-ink-2"><MapPin aria-hidden className="h-5 w-5" /></span>
              <p className="font-medium">Pick a province</p><p className="mt-1 max-w-[240px] text-[13px] text-ink-2">Select a province in the list to see its population, density and coverage.</p>
            </div>
          )}
        </section>
      </div>

      <DataTable loading={isLoading} rows={provinces} rowKey="name" onRowClick={pick} exportName="provinces" columns={[
        { key: 'name', header: 'Province', className: 'font-medium' },
        { key: 'population', header: 'Population', align: 'right', render: (r) => num(r.population) },
        { key: 'density', header: 'People / km²', align: 'right', render: (r) => num(r.density) },
        { key: 'rural_population', header: 'Rural', align: 'right', render: (r) => `${Math.round((r.rural_population / r.population) * 100)}%`, value: (r) => r.rural_population / r.population },
        { key: 'locations', header: 'Our locations', align: 'right' },
        { key: 'people_per_location', header: 'People / location', align: 'right', render: (r) => r.people_per_location ? num(r.people_per_location) : '—' },
        { key: 'avg_score', header: 'Avg. score', align: 'right', render: (r) => r.avg_score === null ? '—' : `${r.avg_score}%` },
        { key: 'non_compliant', header: 'Non-compliant', align: 'right' },
      ]} />
      <p className="mt-2 text-xs text-ink-3">{data?.sources.population}. {data?.sources.towns}.</p>
    </>
  )
}
