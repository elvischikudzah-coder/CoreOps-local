// Notifications card on each portal's main page (the signed-in person's own), beside a chart.
import { useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Bell, CheckCheck } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Skeleton, useApi } from '@/shared/components/ui'
import { relative } from '@/shared/lib/format'
import { locate, portalOfLink, useMe } from '@/app/session'

export function ForYouCard({ className = '' }: { className?: string }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const me = useMe()
  const { pathname } = useLocation()
  const { data: n, isLoading } = useApi<any>('/api/notifications')
  // Only this portal's notifications: each one shows on the portal its page is in (garage jobs on
  // the garage portal, invoices to review on Finance…). Ones without a page show on the first portal.
  const here = (locate(me, pathname)?.portal ?? me.nav[0])?.key
  const mine: any[] = (n?.items ?? []).filter((x: any) => (portalOfLink(me, x.link) ?? me.nav[0])?.key === here)
  const unread = mine.filter((x) => !x.read_at).length
  const notes = mine.slice(0, 7)
  const open = async (x: any) => {
    if (!x.read_at) { await api(`/api/notifications/${x.id}/read`, { method: 'POST' }).catch(() => null); qc.invalidateQueries({ queryKey: ['/api/notifications'] }) }
    if (x.link) nav(x.link)
  }
  // Just this portal's: the others stay new on their own portals.
  const readAll = async () => {
    await Promise.all(mine.filter((x) => !x.read_at).map((x) => api(`/api/notifications/${x.id}/read`, { method: 'POST' }).catch(() => null)))
    qc.invalidateQueries({ queryKey: ['/api/notifications'] })
  }
  return (
    <section className={`card flex min-w-0 flex-col ${className}`} aria-label="Notifications">
      <div className="flex min-h-[64px] items-center gap-2 px-5 pb-1 pt-4">
        <Bell aria-hidden className="h-4 w-4 text-ink-3" />
        <h2 className="flex-1 text-[15px] font-semibold text-ink-strong">{unread ? `Notifications · ${unread} new` : 'Notifications'}</h2>
        {unread ? <button className="btn-ghost btn-sm" onClick={readAll}><CheckCheck aria-hidden className="h-4 w-4" />Mark all read</button> : null}
      </div>
      {isLoading ? <div className="px-5 pb-5"><Skeleton className="h-40" /></div> : !notes.length ? (
        <div className="flex flex-1 flex-col items-center justify-center px-5 pb-8 pt-4 text-center">
          <Bell aria-hidden className="mb-2 h-8 w-8 text-ink-4" />
          <p className="text-[13px] text-ink-3">Nothing new. Approvals, payments and reminders appear here.</p>
        </div>
      ) : (
        <ul className="flex-1 pb-2">
          {notes.map((x) => (
            <li key={x.id}><button type="button" onClick={() => open(x)} className="flex w-full items-start gap-3 px-5 py-2.5 text-left transition hover:bg-muted/60">
              <span aria-hidden className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${x.read_at ? 'bg-transparent' : 'bg-ink-strong'}`} />
              <span className="min-w-0 flex-1">
                <span className={`block truncate text-[13px] ${x.read_at ? 'text-ink-body' : 'font-medium text-ink-strong'}`}>{x.title}</span>
                {x.body && <span className="block truncate text-[12px] text-ink-3">{x.body}</span>}
              </span>
              <span className="shrink-0 text-[11px] text-ink-3">{relative(x.created_at)}</span>
            </button></li>
          ))}
        </ul>
      )}
    </section>
  )
}
