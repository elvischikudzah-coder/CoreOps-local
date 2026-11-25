// "Offline map" section of the navigation panel: this journey's download, and every saved route
// with its size, removable one by one. Routes expire on their own after EXPIRE_DAYS unused.
import { useEffect, useState } from 'react'
import { Check, ChevronDown, CloudOff, Trash2 } from 'lucide-react'
import { EXPIRE_DAYS, deleteRoute, fmtBytes, storageUsed, useOfflineStatus, type SavedRoute } from '@/features/operations/offline'

export function OfflinePanel({ routeId }: { routeId: string | null }) {
  const st = useOfflineStatus()
  const [open, setOpen] = useState(false)
  const [info, setInfo] = useState<{ routes: SavedRoute[]; bytes: number; quota: number | null } | null>(null)
  const refresh = () => storageUsed().then(setInfo).catch(() => {})
  // Deleting many saved routes at once: tick them (or pick a group), then delete.
  const [picked, setPicked] = useState<string[]>([])
  const [deleting, setDeleting] = useState<{ done: number; total: number } | null>(null)
  const routes = info?.routes ?? []
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])
  const pickedBytes = routes.filter((r) => picked.includes(r.id)).reduce((a, r) => a + r.bytes, 0)
  const [confirmIds, setConfirmIds] = useState<string[] | null>(null)
  const deleteMany = async (ids: string[]) => {
    setConfirmIds(null)
    if (!ids.length) return
    setDeleting({ done: 0, total: ids.length })
    for (let i = 0; i < ids.length; i++) { await deleteRoute(ids[i]).catch(() => {}); setDeleting({ done: i + 1, total: ids.length }) }
    setDeleting(null); setPicked([]); refresh()
  }
  const weekAgo = Date.now() - 7 * 864e5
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
        <div className="mt-1">
          {routes.length > 0 && (
            <div className="mb-1 flex flex-wrap items-center gap-1 px-1 text-[11px]">
              <button className="rounded-full border border-line px-2 py-0.5 text-ink-body hover:bg-muted" onClick={() => setPicked(picked.length === routes.length ? [] : routes.map((r) => r.id))}>{picked.length === routes.length ? 'Clear' : 'Select all'}</button>
              <button className="rounded-full border border-line px-2 py-0.5 text-ink-body hover:bg-muted" onClick={() => setPicked(routes.filter((r) => r.lastUsed < weekAgo).map((r) => r.id))}>Not used in 7 days</button>
              <button className="rounded-full border border-line px-2 py-0.5 text-ink-body hover:bg-muted" onClick={() => setPicked(routes.filter((r) => !r.complete).map((r) => r.id))}>Partly saved</button>
            </div>
          )}
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {routes.length === 0 && <li className="px-1 text-[12px] text-ink-3">No saved routes.</li>}
            {routes.map((r) => {
              const on = picked.includes(r.id)
              return (
                <li key={r.id} className={`flex items-center gap-2 rounded-lg px-1 py-1 text-[12px] ${on ? 'bg-muted' : ''}`}>
                  <button role="checkbox" aria-checked={on} aria-label={`Select saved route to ${r.name}`} onClick={() => toggle(r.id)}
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-ink-strong bg-ink-strong text-on-primary' : 'border-ink-4'}`}>{on && <Check className="h-3 w-3" strokeWidth={3} />}</button>
                  <span className="min-w-0 flex-1 cursor-pointer" onClick={() => toggle(r.id)}>
                    <span className="block truncate text-ink-strong">{r.name}{r.id === routeId ? ' · this trip' : ''}</span>
                    <span className="text-ink-3">{r.mode} · {r.route.km.toFixed(1)} km · {fmtBytes(r.bytes)}{r.complete ? '' : ' · partly saved'} · {new Date(r.lastUsed).toLocaleDateString()}</span>
                  </span>
                  <button className="co-icon-btn shrink-0" aria-label={`Delete saved route to ${r.name}`} title="Delete" onClick={() => deleteRoute(r.id).then(refresh)}><Trash2 aria-hidden className="h-3.5 w-3.5" /></button>
                </li>
              )
            })}
          </ul>
          {routes.length > 0 && (
            <div className="mt-2 flex items-center gap-2 border-t border-line px-1 pt-2">
              <span className="flex-1 text-[11px] text-ink-3">{deleting ? `Deleting ${deleting.done} of ${deleting.total}…` : picked.length ? `${picked.length} selected · ${fmtBytes(pickedBytes)}` : 'Tick routes to delete several at once.'}</span>
              <button className="btn-secondary btn-sm" disabled={!!deleting || !picked.length} onClick={() => setConfirmIds(picked)}><Trash2 aria-hidden className="h-3.5 w-3.5" />Delete selected</button>
              <button className="btn-ghost btn-sm text-error" disabled={!!deleting} onClick={() => setConfirmIds(routes.map((r) => r.id))}>Delete all</button>
            </div>
          )}
          {confirmIds && (
            <div className="mt-2 rounded-xl border border-line bg-muted px-3 py-2 text-[12px]" role="alertdialog" aria-label="Confirm delete">
              <p className="text-ink-strong">Delete {confirmIds.length} saved route{confirmIds.length === 1 ? '' : 's'}?</p>
              <p className="text-ink-3">They will need internet to download again.</p>
              <div className="mt-2 flex justify-end gap-2"><button className="btn-ghost btn-sm" onClick={() => setConfirmIds(null)}>Cancel</button><button className="btn-danger btn-sm" onClick={() => deleteMany(confirmIds)}>Delete</button></div>
            </div>
          )}
          <p className="px-1 pt-1 text-[11px] text-ink-3">Routes not used for {EXPIRE_DAYS} days are removed automatically.</p>
        </div>
      )}
    </div>
  )
}
