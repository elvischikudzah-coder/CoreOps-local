// "Offline map" section of the navigation panel: this journey's download, and every saved route
// with its size, removable one by one. Routes expire on their own after EXPIRE_DAYS unused.
import { useEffect, useState } from 'react'
import { ChevronDown, CloudOff, Trash2 } from 'lucide-react'
import { EXPIRE_DAYS, deleteRoute, fmtBytes, storageUsed, useOfflineStatus, type SavedRoute } from '@/features/operations/offline'

export function OfflinePanel({ routeId }: { routeId: string | null }) {
  const st = useOfflineStatus()
  const [open, setOpen] = useState(false)
  const [info, setInfo] = useState<{ routes: SavedRoute[]; bytes: number; quota: number | null } | null>(null)
  const refresh = () => storageUsed().then(setInfo).catch(() => {})
  useEffect(() => { refresh() }, [routeId, st.download === null, JSON.stringify(st.saved)])
  const dl = st.download && st.download.routeId === routeId ? st.download : null
  const mine = info?.routes.find((r) => r.id === routeId)
  const saved = routeId ? st.saved[routeId] : undefined
  const pct = dl ? Math.round((dl.done / Math.max(1, dl.total)) * 100) : 0
  const supported = typeof caches !== 'undefined' && typeof indexedDB !== 'undefined'

  return (
    <div className="mx-4 mt-3 rounded-2xl border border-line p-3">
      <div className="flex items-center gap-2">
        <CloudOff aria-hidden className="h-4 w-4 shrink-0 text-ink-3" />
        <p className="min-w-0 flex-1 text-[13px] font-medium text-ink-strong">Offline map</p>
        <span className="text-[12px] text-ink-3">
          {!supported ? 'Not supported here' : dl ? `${pct}%` : mine ? (mine.complete || saved?.complete ? `Ready · ${fmtBytes(mine.bytes)}` : `Partly saved · ${fmtBytes(mine.bytes)}`) : routeId ? 'Preparing…' : '—'}
        </span>
      </div>
      {dl && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Offline map download" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-[#5EE6B0] transition-[width]" style={{ width: `${pct}%` }} />
        </div>
      )}
      <p className="mt-1.5 text-[11px] text-ink-3">
        {dl ? `Saving the map along this route (${dl.done} of ${dl.total}, ${fmtBytes(dl.bytes)}).` : 'The map along this route, its turns and spoken directions keep working without internet.'}
      </p>
      <button className="mt-2 flex w-full cursor-pointer items-center justify-between rounded-lg px-1 py-1 text-[12px] text-ink-body hover:bg-muted" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>Saved routes ({info?.routes.length ?? 0}) · {fmtBytes(info?.bytes ?? 0)}{info?.quota ? ` of ${fmtBytes(info.quota)} available` : ''}</span>
        <ChevronDown aria-hidden className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul className="mt-1 space-y-1">
          {(info?.routes ?? []).length === 0 && <li className="px-1 text-[12px] text-ink-3">No saved routes.</li>}
          {(info?.routes ?? []).map((r) => (
            <li key={r.id} className="flex items-center gap-2 rounded-lg px-1 py-1 text-[12px]">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink-strong">{r.name}{r.id === routeId ? ' · this trip' : ''}</span>
                <span className="text-ink-3">{r.mode} · {r.route.km.toFixed(1)} km · {fmtBytes(r.bytes)}{r.complete ? '' : ' · partly saved'} · {new Date(r.lastUsed).toLocaleDateString()}</span>
              </span>
              <button className="co-icon-btn shrink-0" aria-label={`Delete saved route to ${r.name}`} title="Delete" onClick={() => deleteRoute(r.id).then(refresh)}><Trash2 aria-hidden className="h-3.5 w-3.5" /></button>
            </li>
          ))}
          <li className="px-1 pt-1 text-[11px] text-ink-3">Routes not used for {EXPIRE_DAYS} days are removed automatically.</li>
        </ul>
      )}
    </div>
  )
}
