// Street view for navigation: street-level photos (many are 360°) from Mapillary, the open,
// crowd-sourced street imagery service. No Google. Needs the company's free Mapillary client
// token (Company settings → Maps). The viewer reports where it stands and which way it looks,
// so the map can show it; clicking the map moves the viewer to the nearest photo there.
import { useEffect, useRef, useState } from 'react'
import { Camera, Flag, LocateFixed, X } from 'lucide-react'
import { useApi } from '@/shared/components/ui'
import { date } from '@/shared/lib/format'

export type SvAt = { lat: number; lng: number; bearing: number }

export function useStreetViewToken(): { token: string | null; loading: boolean } {
  const { data, isLoading } = useApi<any>('/api/config/maps')
  return { token: data?.street_view_token ?? null, loading: isLoading }
}

/** Nearest photo to a point: searches 40 m, then 150 m, then 500 m; 360° photos preferred. */
async function nearestImage(token: string, lat: number, lng: number, signal: AbortSignal) {
  for (const m of [40, 150, 500]) {
    const dLat = m / 111_000, dLng = m / (111_000 * Math.cos((lat * Math.PI) / 180))
    const bbox = [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map((v) => v.toFixed(6)).join(',')
    const r = await fetch(`https://graph.mapillary.com/images?access_token=${encodeURIComponent(token)}&fields=id,computed_geometry,geometry,captured_at,is_pano&bbox=${bbox}&limit=100`, { signal })
    if (r.status === 401 || r.status === 403) throw new Error('token')
    const j = await r.json()
    const items: any[] = j.data ?? []
    if (!items.length) continue
    const dist = (it: any) => { const [x, y] = (it.computed_geometry ?? it.geometry).coordinates; return Math.hypot((x - lng) / dLng, (y - lat) / dLat) }
    items.sort((a, b) => dist(a) - (a.is_pano ? 0.25 : 0) - (dist(b) - (b.is_pano ? 0.25 : 0)))
    return items[0].id as string
  }
  return null
}

type Props = {
  token: string
  /** Where to look: changes when you click the map or press a button. */
  target: { lat: number; lng: number; key: number } | null
  here: [number, number] | null
  destination: { lat: number; lng: number; name: string }
  onTarget: (lat: number, lng: number) => void
  onAt: (at: SvAt | null) => void
  onClose: () => void
}

export function StreetView({ token, target, here, destination, onTarget, onAt, onClose }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const viewer = useRef<any>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'none' | 'token' | 'offline'>('loading')
  const [captured, setCaptured] = useState<number | null>(null)
  const [pano, setPano] = useState(false)
  const at = useRef<SvAt | null>(null)
  const onAtRef = useRef(onAt)
  onAtRef.current = onAt

  // Find the nearest photo for the target and show it.
  useEffect(() => {
    if (!target) return
    const ctl = new AbortController()
    setState('loading')
    ;(async () => {
      try {
        const id = await nearestImage(token, target.lat, target.lng, ctl.signal)
        if (!id) { setState('none'); onAtRef.current(null); return }
        if (!viewer.current) {
          const [{ Viewer }] = await Promise.all([import('mapillary-js'), import('mapillary-js/dist/mapillary.css')])
          if (ctl.signal.aborted || !box.current) return
          const v = new Viewer({ accessToken: token, container: box.current, imageId: id, component: { cover: false, attribution: true, sequence: true, direction: true, zoom: true } })
          viewer.current = v
          v.on('image', (e: any) => {
            const img = e.image
            setCaptured(img.capturedAt ?? null)
            setPano(!!img.cameraType && img.cameraType !== 'perspective')
            const ll = img.lngLat
            at.current = { lat: ll.lat, lng: ll.lng, bearing: at.current?.bearing ?? img.compassAngle ?? 0 }
            onAtRef.current({ ...at.current })
            setState('ready')
          })
          v.on('bearing', (e: any) => {
            if (!at.current) return
            at.current = { ...at.current, bearing: e.bearing }
            onAtRef.current({ ...at.current })
          })
        } else await viewer.current.moveTo(id)
        setState('ready')
      } catch (e: any) {
        if (ctl.signal.aborted) return
        setState(e?.message === 'token' ? 'token' : 'offline')
      }
    })()
    return () => ctl.abort()
  }, [target?.key])

  useEffect(() => {
    const r = new ResizeObserver(() => viewer.current?.resize())
    if (box.current) r.observe(box.current)
    return () => { r.disconnect(); viewer.current?.remove(); viewer.current = null; onAtRef.current(null) }
  }, [])

  const msg = {
    loading: 'Finding the nearest street photo…',
    none: 'No street photos within 500 m of this point. The blue lines on the map show streets that have photos: click one.',
    token: 'The street view key was not accepted. A Company Admin can update it in Company settings → Maps.',
    offline: 'Street view needs internet. Check the connection and try again.',
    ready: '',
  }[state]

  const btn = 'flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 text-[12px] text-white transition hover:bg-white/10'
  return (
    <div className="relative h-full w-full overflow-hidden bg-[#111114] text-white">
      <div ref={box} className="absolute inset-0" />
      {state !== 'ready' && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[13px] text-white/70">{msg}</div>}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-start justify-between gap-2 bg-gradient-to-b from-black/60 to-transparent p-3">
        <div className="pointer-events-auto flex items-center gap-2 text-[12px]">
          <span className="flex items-center gap-1.5 rounded-lg bg-black/50 px-2.5 py-1.5 font-medium"><Camera aria-hidden className="h-3.5 w-3.5" />Street view</span>
          {state === 'ready' && captured && <span className="rounded-lg bg-black/50 px-2.5 py-1.5 text-white/75">{pano ? '360° · ' : ''}Photo {date(new Date(captured).toISOString())}</span>}
        </div>
        <div className="pointer-events-auto flex gap-1.5">
          {here && <button className={btn} onClick={() => onTarget(here[0], here[1])} title="Street view where you are"><LocateFixed aria-hidden className="h-3.5 w-3.5" />Me</button>}
          <button className={btn} onClick={() => onTarget(destination.lat, destination.lng)} title={`Street view at ${destination.name}`}><Flag aria-hidden className="h-3.5 w-3.5" />Destination</button>
          <button className={`${btn} px-2`} onClick={onClose} aria-label="Close street view" title="Close street view"><X aria-hidden className="h-4 w-4" /></button>
        </div>
      </div>
    </div>
  )
}
