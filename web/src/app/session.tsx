import { createContext, useContext } from 'react'

export type NavChild = { label: string; path: string }
export type NavItem = { key: string; label: string; icon: string; path: string; group: string; children: NavChild[] }
export type PortalNav = { key: string; name: string; home: string; items: NavItem[] }
export type Me = {
  user: { id: string; name: string; email: string; role: string; tenant_id: string; tenant_name: string; must_change_password: boolean; guest_expires_at?: string | null; avatar?: string | null; is_head?: boolean }
  perm_version: number
  permissions: Record<string, string[]>
  portals: string[]
  modules: string[]
  nav: PortalNav[]
  /** Appearance settings saved on the account (Settings → Appearance). */
  prefs?: Record<string, any> | null
  /** First sign-in: choose a department before anything else. */
  needs_department?: boolean
  /** Details still missing: employee_number, job_title, department_id. */
  needs_details?: string[]
}

export const MeCtx = createContext<Me | null>(null)
export function useMe() {
  const me = useContext(MeCtx)
  if (!me) throw new Error('no session')
  return me
}
export function useCan() {
  const me = useMe()
  return (feature: string, action = 'view') => !!me.permissions[feature]?.includes(action)
}

/** Every path the user's menu contains. Anything else is not routable. */
export function allowedPaths(me: Me) {
  const s = new Set<string>()
  for (const p of me.nav) for (const i of p.items) {
    s.add(i.path)
    for (const c of i.children) s.add(c.path)
  }
  return s
}

/** The portal a notification's page is in (its link's path, without ?…); null if none of the
 *  person's portals has that page (no link, or a page they can no longer open). */
export function portalOfLink(me: Me, link?: string | null): PortalNav | null {
  if (!link) return null
  return locate(me, link.split(/[?#]/)[0])?.portal ?? null
}

/** Find the portal, section and submenu for a path (for breadcrumb and sidebar state). */
export function locate(me: Me, path: string) {
  let best: { portal: PortalNav; item: NavItem; child?: NavChild; score: number } | null = null
  for (const p of me.nav) for (const i of p.items) {
    const cands: [string, NavChild | undefined][] = [[i.path, undefined], ...i.children.map((c) => [c.path, c] as [string, NavChild])]
    for (const [cp, c] of cands) {
      if (path === cp || path.startsWith(cp + '/')) {
        const score = cp.length + (path === cp ? 1000 : 0) + (c ? 1 : 0)
        if (!best || score > best.score) best = { portal: p, item: i, child: c, score }
      }
    }
  }
  return best
}
