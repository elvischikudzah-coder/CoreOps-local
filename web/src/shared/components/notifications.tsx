// Notification centre: the bell in the top bar, and the only place notifications show (nothing
// pops up on screen). The list comes from /api/notifications and is
// refreshed by live updates (WebSocket) — no polling.
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Bell, CarFront, CheckCheck, FileWarning, Gauge, MessageSquare, TriangleAlert, Wrench } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { useApi } from '@/shared/components/ui'
import { relative } from '@/shared/lib/format'
import { portalOfLink, useMe } from '@/app/session'

const ICON: Record<string, any> = {
  'vehicle.assigned': CarFront, 'vehicle.unassigned': CarFront, 'vehicle.issue_reported': TriangleAlert, 'vehicle.issue_update': MessageSquare,
  'vehicle.issue_comment': MessageSquare, 'vehicle.mileage_flagged': Gauge, 'vehicle.mileage_reviewed': Gauge, 'vehicle.service_due': Wrench,
  'vehicle.document_expiry': FileWarning, 'vehicle.ready': CarFront, 'garage.service': Wrench, 'garage.job': Wrench, 'garage.collected': CarFront,
  'garage.invoice': FileWarning, 'garage.invoice_submitted': FileWarning,
}

export function NotificationBell({ className }: { className: string }) {
  const { data } = useApi<any>('/api/notifications')
  const me = useMe()
  const [open, setOpen] = useState(false)
  const qc = useQueryClient()
  const nav = useNavigate()
  const ref = useRef<HTMLDivElement>(null)
  const unread: number = data?.unread ?? 0
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc) }
  }, [open])
  const refresh = () => qc.invalidateQueries({ queryKey: ['/api/notifications'] })
  const openOne = async (n: any) => {
    setOpen(false)
    if (!n.read_at) { await api(`/api/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {}); refresh() }
    if (n.link) nav(n.link)
  }
  const readAll = async () => { await api('/api/notifications/read-all', { method: 'POST' }).catch(() => {}); refresh() }
  return (
    <div ref={ref} className="relative">
      <button className={`${className} relative`} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} title="Notifications" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(!open)}>
        <Bell aria-hidden className="h-3.5 w-3.5" />
        {unread > 0 && <span aria-hidden className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-white">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="Notifications" className="absolute right-0 top-11 z-50 w-[min(380px,calc(100vw-24px))] overflow-hidden rounded-2xl border border-line bg-surface shadow-pop">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <p className="font-semibold text-ink-strong">Notifications</p>
            {unread > 0 && <button className="flex cursor-pointer items-center gap-1 text-[12px] text-primary hover:underline" onClick={readAll}><CheckCheck aria-hidden className="h-3.5 w-3.5" />Mark all read</button>}
          </div>
          <ul className="max-h-[420px] overflow-y-auto">
            {(data?.items ?? []).map((n: any) => {
              const I = ICON[n.kind] ?? Bell
              return (
                <li key={n.id}>
                  <button className={`flex w-full cursor-pointer gap-3 px-4 py-3 text-left transition hover:bg-muted ${n.read_at ? '' : 'bg-primary-tint/40'}`} onClick={() => openOne(n)}>
                    <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-muted text-primary"><I aria-hidden className="h-4 w-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[13px] ${n.read_at ? 'text-ink-body' : 'font-semibold text-ink-strong'}`}>{n.title}</span>
                      {n.body && <span className="line-clamp-2 block text-[12px] text-ink-2">{n.body}</span>}
                      <span className="mt-0.5 block text-[11px] text-ink-3">{relative(n.created_at)}{me.nav.length > 1 && portalOfLink(me, n.link) ? ` · ${portalOfLink(me, n.link)!.name}` : ''}</span>
                    </span>
                    {!n.read_at && <span aria-label="Unread" className="mt-2 h-2 w-2 shrink-0 rounded-full bg-primary" />}
                  </button>
                </li>
              )
            })}
            {!data?.items?.length && <li className="px-4 py-10 text-center text-[13px] text-ink-3">You're all caught up.</li>}
          </ul>
        </div>
      )}
    </div>
  )
}
