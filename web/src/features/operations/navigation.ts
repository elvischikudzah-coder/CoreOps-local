// Live navigation maths on a road route from OSRM (OpenStreetMap data):
//   buildRoute  — the route with cumulative distances and each turn's position along it
//   locate      — snap a GPS fix onto the route: how far along, how far off, which way
//   splitAt     — the driven part and the part still ahead, for drawing
// Positions are [lng, lat]; distances in km; times in minutes.

export type LngLat = [number, number]
/** A manoeuvre as OSRM gives it (type: turn / depart / arrive / roundabout…; modifier: left / right…). */
export type Maneuver = { type: string; modifier?: string; exit?: number }
export type RouteStep = { text: string; name: string; km: number; min: number; startKm: number; at: LngLat; man: Maneuver }
export type Route = { id: string; coords: LngLat[]; cum: number[]; km: number; min: number; steps: RouteStep[] }
export type Progress = {
  status: 'finding' | 'retrying' | 'rerouting' | 'on-route' | 'arrived' | 'off-route-offline' | 'no-route'
  route: Route | null
  alongKm: number
  remainingKm: number
  remainingMin: number
  current: number // index of the next turn
  reachedAt: Record<number, number> // step index → time it was passed (ms)
  startedAt: number
  heading: number | null
}

const R = 6371
const rad = (d: number) => (d * Math.PI) / 180
export function dist(a: LngLat, b: LngLat) {
  const dLat = rad(b[1] - a[1]), dLng = rad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
export function bearing(a: LngLat, b: LngLat) {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]))
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]))
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

export function buildRoute(rt: any, stepText: (st: any) => string, minutesFor?: (km: number) => number): Route {
  const coords: LngLat[] = rt.geometry.coordinates
  const cum = [0]
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + dist(coords[i - 1], coords[i]))
  const total = rt.distance / 1000
  const min = minutesFor ? minutesFor(total) : rt.duration / 60
  let start = 0
  const steps: RouteStep[] = (rt.legs?.[0]?.steps ?? []).map((st: any) => {
    const s: RouteStep = { text: stepText(st), name: st.name ?? '', km: st.distance / 1000, min: minutesFor ? minutesFor(st.distance / 1000) : st.duration / 60, startKm: start, at: st.maneuver?.location ?? coords[0], man: { type: st.maneuver?.type ?? 'turn', modifier: st.maneuver?.modifier, exit: st.maneuver?.exit } }
    start += st.distance / 1000
    return s
  })
  // A stable id for this exact route (used for the offline copy and for voice bookkeeping).
  const id = `r${Math.round(total * 1000)}-${coords.length}-${coords[0]?.map((v) => v.toFixed(4)).join(',')}-${coords[coords.length - 1]?.map((v) => v.toFixed(4)).join(',')}`
  return { id, coords, cum, km: total, min, steps }
}

/** Nearest point on the route to p (flat-earth maths per segment: fine at street scale). */
export function locate(r: Route, p: LngLat) {
  const kx = 111.32 * Math.cos(rad(p[1])), ky = 110.57
  let best = { off: Infinity, along: 0, seg: 0, point: r.coords[0] as LngLat }
  for (let i = 0; i < r.coords.length - 1; i++) {
    const a = r.coords[i], b = r.coords[i + 1]
    const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky, bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0
    const x = ax + t * dx, y = ay + t * dy
    const off = Math.hypot(x, y)
    if (off < best.off) best = { off, along: r.cum[i] + t * (r.cum[i + 1] - r.cum[i]), seg: i, point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] }
  }
  // Direction of travel: the road segment you are on (skipping zero-length ones).
  let k = best.seg
  while (k < r.coords.length - 2 && dist(r.coords[k], r.coords[k + 1]) < 0.001) k++
  const heading = bearing(r.coords[k], r.coords[Math.min(k + 1, r.coords.length - 1)])
  return { offKm: best.off, alongKm: best.along, seg: best.seg, point: best.point, heading }
}

export function splitAt(r: Route, seg: number, point: LngLat): { done: LngLat[]; ahead: LngLat[] } {
  return { done: [...r.coords.slice(0, seg + 1), point], ahead: [point, ...r.coords.slice(seg + 1)] }
}

/** Index of the next turn: the first step whose start is still ahead of you. */
export function nextStep(r: Route, alongKm: number) {
  const i = r.steps.findIndex((s, k) => k > 0 && s.startKm > alongKm + 0.015)
  return i === -1 ? r.steps.length - 1 : i
}
