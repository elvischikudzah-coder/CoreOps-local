import { ReactNode, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Building2, Check, ChevronDown, ChevronsLeft, ChevronsRight, House, LayoutGrid, LogOut, Menu, Moon, Receipt as ReceiptIcon, ScanText, Search, Sun, User as UserIcon, X } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { NavIcon, childIcon } from '@/shared/lib/icons'
import { ActivityIndicator, Badge, Skeleton, useApi } from '@/shared/components/ui'
import { roleLabel } from '@/shared/lib/format'
import { setAppearance, setTheme, useTheme } from '@/shared/lib/theme'
import { UserAvatar } from '@/shared/components/avatar'
import { allowedPaths, locate, Me, NavItem, PortalNav } from '@/app/session'
import { resolvePage } from '@/app/routes'
import NotFound from '@/features/common/NotFound'

// Layout follows the "Finity" dashboard reference: a rounded frame on a darker page; a top bar of
// pills (Vantora, the current section's pages as tabs, search / theme / user); an icon rail on the
// left with the portal's sections; content scrolls inside the frame. Light mode = same layout.

const initials = (n: string) => n.split(' ').map((s) => s[0]).slice(0, 2).join('').toUpperCase()

/** Vantora mark: violet tile with the white Vantora arcs. */
export { VantoraMark as Mark } from '@/shared/components/logo'
import { VantoraMark as Mark, PageLoader } from '@/shared/components/logo'
import { OfflineBar } from '@/shared/components/offline-bar'
import { EMBED } from '@/shared/lib/embed'
import { outboxItems } from '@/shared/lib/outbox'
import { forgetOffline } from '@/shared/lib/offline-app'
import { signInPath } from '@/shared/components/auth-pages'
import { NotificationBell } from '@/shared/components/notifications'

function useSignOut() {
  const qc = useQueryClient()
  return async () => {
    const waiting = outboxItems().filter((i) => !i.error).length
    if (waiting && !confirm(`${waiting} change${waiting === 1 ? ' hasn’t' : 's haven’t'} been sent yet (no connection). Signing out removes ${waiting === 1 ? 'it' : 'them'} from this device. Sign out anyway?`)) return
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {})
    await forgetOffline()
    qc.clear()
    window.location.href = signInPath()
  }
}

/** Every page in the user's menu, flattened, for the page search. */
function usePages(me: Me) {
  return useMemo(() => me.nav.flatMap((p) => p.items.flatMap((i) => [
    { label: i.label, path: i.path, where: p.name, icon: i.icon },
    ...i.children.filter((c) => c.path !== i.path).map((c) => ({ label: c.label, path: c.path, where: `${p.name} · ${i.label}`, icon: i.icon })),
  ])), [me])
}

const pill = 'flex h-11 items-center rounded-2xl bg-surface'
const iconBtn = 'flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-line text-ink-body transition hover:bg-muted hover:text-ink-strong'

// ================================================================== icon rail

/** The address a page had before the readable URLs (/f/dashboard → /finance/dashboard). */
export function legacyPath(p: string): string | null {
  const m = /^\/([efagk])(\/.*)?$/.exec(p)
  if (!m) return null
  const rest = m[2] ?? ''
  if (m[1] === 'e') return rest.startsWith('/kitchen') ? '/meal-marking' + rest.slice(8) : rest || '/'
  return { f: '/finance', a: '/admin', g: '/garage', k: '/kitchen' }[m[1]]! + rest
}

function Rail({ me, path, expanded, onToggle }: { me: Me; path: string; expanded: boolean; onToggle: () => void }) {
  const signOut = useSignOut()
  const loc = locate(me, path)
  const portal: PortalNav = loc?.portal ?? me.nav[0]
  const groups = useMemo(() => [...new Set(portal.items.map((i) => i.group))], [portal])
  // Sliding highlighter: one pill that moves to the current section.
  const listRef = useRef<HTMLDivElement>(null)
  const [hl, setHl] = useState({ top: 0, height: 0, show: false })
  useLayoutEffect(() => {
    const measure = () => {
      const el = listRef.current?.querySelector<HTMLElement>('[aria-current="page"]')
      if (!el) { setHl((h) => ({ ...h, show: false })); return }
      setHl({ top: el.offsetTop, height: el.offsetHeight, show: true })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [loc?.item.key, expanded, portal])
  return (
    <nav aria-label="Main" className={`flex shrink-0 flex-col bg-surface py-4 ${expanded ? 'w-[220px] rounded-[28px] px-3' : 'w-[64px] items-center rounded-full px-2'}`}>
      <div ref={listRef} className="relative w-full flex-1 overflow-y-auto overflow-x-hidden [scrollbar-width:none]">
        <span aria-hidden className={`co-nav-highlight pointer-events-none absolute left-0 right-0 z-0 rounded-full bg-primary-tint ${expanded ? '' : 'mx-auto w-11'}`}
          style={{ transform: `translateY(${hl.top}px)`, top: 0, height: hl.height, opacity: hl.show ? 1 : 0 }} />
        {groups.map((g, gi) => (
          <div key={g} className={gi > 0 ? (expanded ? 'mt-4' : 'mt-3 border-t border-line pt-3') : ''}>
            {expanded && <p className="px-3 pb-1.5 text-[10px] uppercase tracking-wider text-ink-4">{g}</p>}
            <ul className={`space-y-1 ${expanded ? '' : 'flex flex-col items-center'}`}>
              {portal.items.filter((i) => i.group === g).map((i) => {
                const active = loc?.item.key === i.key
                return (
                  <li key={i.key} className={expanded ? '' : 'w-11'}>
                    <Link to={i.path} title={expanded ? undefined : i.label} aria-label={expanded ? undefined : i.label} aria-current={active ? 'page' : undefined}
                      className={`relative z-10 flex items-center gap-3 rounded-full transition-colors ${expanded ? 'h-10 px-3 text-[13px]' : 'h-11 w-11 justify-center'} ${active ? 'text-primary-medium' : 'text-ink-2 hover:text-ink-strong'}`}>
                      <NavIcon name={i.icon} className="h-[18px] w-[18px] shrink-0" />
                      {expanded && <span className={`truncate ${active ? 'text-ink-strong' : ''}`}>{i.label}</span>}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className={`mt-3 flex w-full gap-1 ${expanded ? 'items-center justify-between px-1' : 'flex-col items-center'}`}>
        <button onClick={onToggle} className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-ink-3 hover:bg-muted hover:text-ink-strong" aria-label={expanded ? 'Show icons only' : 'Show labels'} title={expanded ? 'Show icons only' : 'Show labels'}>
          {expanded ? <ChevronsLeft aria-hidden className="h-4 w-4" /> : <ChevronsRight aria-hidden className="h-4 w-4" />}
        </button>
        <button onClick={signOut} className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-ink-2 hover:bg-error-bg hover:text-error" aria-label="Log out" title="Log out">
          <LogOut aria-hidden className="h-[18px] w-[18px] rotate-180" />
        </button>
      </div>
    </nav>
  )
}

// ================================================================== mobile drawer (everything, with sub-pages)

function Drawer({ me, path, onClose }: { me: Me; path: string; onClose: () => void }) {
  const loc = locate(me, path)
  const portal: PortalNav = loc?.portal ?? me.nav[0]
  const sections = useMemo(() => {
    const out: { title: string; links: { key: string; label: string; path: string; icon: string; item: NavItem }[] }[] = []
    for (const g of [...new Set(portal.items.map((i) => i.group))]) {
      const items = portal.items.filter((i) => i.group === g)
      const leaves = items.filter((i) => !i.children.length)
      if (leaves.length) out.push({ title: g, links: leaves.map((i) => ({ key: i.key, label: i.label, path: i.path, icon: i.icon, item: i })) })
      for (const i of items.filter((x) => x.children.length)) out.push({ title: i.label, links: i.children.map((c) => ({ key: `${i.key}:${c.path}`, label: c.label, path: c.path, icon: childIcon(c.label, i.icon), item: i })) })
    }
    return out
  }, [portal])
  const activePath = loc?.child?.path ?? loc?.item.path
  return (
    <div className="fixed inset-0 z-50 flex co-scrim md:hidden" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <nav aria-label="All pages" className="relative flex h-full w-[280px] flex-col overflow-y-auto bg-frame p-4 shadow-pop">
        <div className="mb-4 flex items-center justify-between">
          <span className="flex items-center gap-2"><Mark className="h-8 w-8" /><span className="font-semibold text-ink-strong">Vantora</span></span>
          <button className={iconBtn} aria-label="Close menu" onClick={onClose}><X aria-hidden className="h-4 w-4" /></button>
        </div>
        {sections.map((sec, si) => (
          <div key={`${sec.title}-${si}`} className={si > 0 ? 'mt-4' : ''}>
            <p className="px-3 pb-1.5 text-[10px] uppercase tracking-wider text-ink-4">{sec.title}</p>
            <ul className="space-y-0.5">
              {sec.links.map((l) => {
                const active = activePath === l.path
                return (
                  <li key={l.key}>
                    <Link to={l.path} onClick={onClose} aria-current={active ? 'page' : undefined} className={`flex h-10 items-center gap-3 rounded-full px-3 text-[13px] ${active ? 'bg-primary-tint text-ink-strong' : 'text-ink-body hover:bg-surface'}`}>
                      <NavIcon name={l.icon} className="h-[18px] w-[18px]" />{l.label}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  )
}

// ================================================================== top bar pieces


type Hit = { key: string; group: string; label: string; sub: string; path: string; icon: ReactNode }
const KIND: Record<string, { group: string; icon: any }> = {
  person: { group: 'People', icon: UserIcon }, department: { group: 'Departments', icon: Building2 },
  expense: { group: 'Receipts', icon: ReceiptIcon }, receipt: { group: 'Receipts', icon: ScanText },
}

/** Pages matched here; records come from /api/search (only what this person may open). */
function useSearch(me: Me, q: string) {
  const pages = usePages(me)
  const [dq, setDq] = useState(q)
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 200); return () => clearTimeout(t) }, [q])
  const remote = useApi<any>(dq.length >= 2 ? `/api/search?q=${encodeURIComponent(dq)}` : null)
  const needle = q.trim().toLowerCase()
  const hits: Hit[] = useMemo(() => {
    if (!needle) return []
    const pageHits = pages.filter((p) => `${p.label} ${p.where}`.toLowerCase().includes(needle)).slice(0, 5)
      .map((p) => ({ key: `p:${p.path}`, group: 'Pages', label: p.label, sub: p.where, path: p.path, icon: <NavIcon name={p.icon} className="h-4 w-4" /> }))
    const rec = (dq.length >= 2 && dq.toLowerCase() === needle ? remote.data?.items ?? [] : []).map((r: any, i: number) => {
      const k = KIND[r.kind] ?? { group: 'Results', icon: Search }
      const icon = r.kind === 'person' ? <UserAvatar id={r.id} name={r.label} avatar={r.avatar} head={r.is_head} size={32} /> : <k.icon aria-hidden className="h-4 w-4" />
      return { key: `r:${i}:${r.path}`, group: k.group, label: r.label, sub: r.sub, path: r.path, icon }
    })
    return [...pageHits, ...rec]
  }, [needle, pages, remote.data, dq])
  const loading = needle.length >= 2 && (dq.toLowerCase() !== needle || remote.isFetching)
  return { hits, loading }
}

function SearchResults({ hits, hi, setHi, onPick, loading, q, id }: { hits: Hit[]; hi: number; setHi: (i: number) => void; onPick: (h: Hit) => void; loading: boolean; q: string; id: string }) {
  if (!q.trim()) return <p className="px-3 py-4 text-center text-xs text-ink-3">Search pages, people, departments and receipts.</p>
  if (!hits.length) return <p className="px-3 py-4 text-center text-xs text-ink-3">{loading ? 'Searching…' : q.trim().length < 2 ? 'Keep typing…' : `Nothing found for “${q.trim()}”.`}</p>
  let last = ''
  return (
    <ul id={id} role="listbox" aria-label="Search results" className="max-h-[60vh] overflow-y-auto">
      {hits.map((h, i) => {
        const head = h.group !== last ? h.group : null
        last = h.group
        return (
          <li key={h.key} role="presentation">
            {head && <p className="px-3 pb-1 pt-2.5 text-[10px] uppercase tracking-wider text-ink-4">{head}</p>}
            <button role="option" id={`${id}-${i}`} aria-selected={i === hi} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); onPick(h) }}
              className={`flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left ${i === hi ? 'bg-primary-tint' : ''}`}>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-ink-2">{h.icon}</span>
              <span className="min-w-0"><span className="block truncate text-[13px] text-ink-strong">{h.label}</span><span className="block truncate text-xs text-ink-3">{h.sub}</span></span>
            </button>
          </li>
        )
      })}
      {loading && <li className="px-3 py-2 text-xs text-ink-3">Searching…</li>}
    </ul>
  )
}

/** Keyboard handling shared by the inline box and the search window. */
function useSearchKeys(hits: Hit[], go: (h: Hit) => void, close: () => void) {
  const [hi, setHi] = useState(0)
  useEffect(() => setHi(0), [hits.length])
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(Math.min(hi + 1, hits.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(Math.max(hi - 1, 0)) }
    else if (e.key === 'Enter' && hits[hi]) { e.preventDefault(); go(hits[hi]) }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
  }
  return { hi, setHi, onKeyDown }
}

/** Inline search box (wide screens). */
function PageSearch({ me }: { me: Me }) {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const { hits, loading } = useSearch(me, q)
  const close = () => { setQ(''); setOpen(false); input.current?.blur() }
  const go = (h: Hit) => { nav(h.path); close() }
  const keys = useSearchKeys(hits, go, close)
  return (
    <div className="relative w-56">
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
      <input ref={input} role="combobox" aria-expanded={open && !!q} aria-controls="top-search" aria-label="Search" aria-autocomplete="list"
        aria-activedescendant={open && hits[keys.hi] ? `top-search-${keys.hi}` : undefined}
        className="h-8 w-full rounded-full border border-line bg-transparent pl-8 pr-10 text-[13px] text-ink placeholder:text-ink-3 focus:border-primary-light focus:outline-none"
        placeholder="Search" value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)} onKeyDown={keys.onKeyDown} />
      <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-line px-1 text-[10px] text-ink-3">Ctrl K</kbd>
      {open && q && (
        <div className="absolute right-0 top-full z-40 mt-2 w-[360px] rounded-2xl border border-line bg-surface p-1.5 shadow-pop">
          <SearchResults id="top-search" hits={hits} hi={keys.hi} setHi={keys.setHi} onPick={go} loading={loading} q={q} />
        </div>
      )}
    </div>
  )
}

/** Search window (icon button on smaller screens, and Ctrl+K / "/" anywhere). */
function SearchDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const { hits, loading } = useSearch(me, q)
  const go = (h: Hit) => { nav(h.path); onClose() }
  const keys = useSearchKeys(hits, go, onClose)
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center co-scrim px-3 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true" aria-label="Search">
      <div className="co-rise w-full max-w-lg rounded-[22px] border border-line bg-surface p-2 shadow-pop [animation-duration:.2s]">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
          <input autoFocus role="combobox" aria-expanded={!!q} aria-controls="dlg-search" aria-label="Search" aria-autocomplete="list"
            aria-activedescendant={hits[keys.hi] ? `dlg-search-${keys.hi}` : undefined}
            className="h-12 w-full rounded-2xl bg-muted pl-11 pr-12 text-sm text-ink-strong placeholder:text-ink-3 focus:outline-none"
            placeholder="Search pages, people, departments, receipts" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={keys.onKeyDown} />
          <button onClick={onClose} className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-ink-2 hover:bg-surface" aria-label="Close search"><X aria-hidden className="h-4 w-4" /></button>
        </div>
        <div className="mt-1.5"><SearchResults id="dlg-search" hits={hits} hi={keys.hi} setHi={keys.setHi} onPick={go} loading={loading} q={q} /></div>
        <p className="border-t border-line px-3 pt-2 text-[10px] text-ink-3">↑ ↓ to move · Enter to open · Esc to close</p>
      </div>
    </div>
  )
}

function ThemeToggle() {
  const [t, setT] = useTheme()
  const dark = t === 'dark'
  return (
    <button className={iconBtn} onClick={() => setT(dark ? 'light' : 'dark')} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'}>
      {dark ? <Sun aria-hidden className="h-3.5 w-3.5" /> : <Moon aria-hidden className="h-3.5 w-3.5" />}
    </button>
  )
}

/** The reference's account pill: avatar, name, email; menu with portals, profile, theme and logout. */
function UserPill({ me, portal }: { me: Me; portal?: PortalNav }) {
  const nav = useNavigate()
  const signOut = useSignOut()
  const [t, setT] = useTheme()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.('[data-co-popover]')) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc) }
  }, [open])
  return (
    <div ref={box} className="relative">
      <button className={`${pill} cursor-pointer gap-2 pl-1.5 pr-3 transition hover:bg-muted`} onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label={`${me.user.name} — account menu`}>
        <UserAvatar id={me.user.id} name={me.user.name} avatar={me.user.avatar} head={me.user.is_head} size={32} />
        <span className="hidden min-w-0 max-w-[170px] text-left leading-tight sm:block">
          <span className="block truncate text-xs font-medium text-ink-strong">{me.user.name}</span>
          <span className="block truncate text-[10px] text-ink-3">{me.user.email}</span>
        </span>
        <ChevronDown aria-hidden className="h-3.5 w-3.5 text-ink-3" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-2 w-64 rounded-2xl border border-line bg-surface p-1.5 shadow-pop">
          <div className="px-3 py-2"><p className="truncate text-[13px] text-ink-strong">{me.user.tenant_name}</p><p className="truncate text-xs text-ink-3">{roleLabel(me.user.role)}</p></div>
          {me.nav.length > 1 && (
            <>
              <p className="px-3 pb-1 pt-2 text-[10px] uppercase tracking-wider text-ink-4">Portal</p>
              {me.nav.map((p) => (
                <button key={p.key} role="menuitemradio" aria-checked={p.key === portal?.key} className="flex h-9 w-full cursor-pointer items-center justify-between rounded-xl px-3 text-[13px] text-ink-body hover:bg-muted" onClick={() => { setOpen(false); nav(p.home) }}>
                  {p.name}{p.key === portal?.key && <Check aria-hidden className="h-4 w-4 text-primary" />}
                </button>
              ))}
              <div className="my-1 h-px bg-line" />
            </>
          )}
          <button role="menuitem" className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-xl px-3 text-[13px] text-ink-body hover:bg-muted" onClick={() => setT(t === 'dark' ? 'light' : 'dark')}>
            {t === 'dark' ? <Sun aria-hidden className="h-4 w-4" /> : <Moon aria-hidden className="h-4 w-4" />}{t === 'dark' ? 'Light mode' : 'Dark mode'}
          </button>
          {allowedPaths(me).has('/profile') && <button role="menuitem" className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-xl px-3 text-[13px] text-ink-body hover:bg-muted" onClick={() => { setOpen(false); nav('/profile') }}><UserIcon aria-hidden className="h-4 w-4" />Settings</button>}
          <button role="menuitem" className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-xl px-3 text-[13px] text-error hover:bg-error-bg" onClick={signOut}><LogOut aria-hidden className="h-4 w-4" />Log out</button>
        </div>
      )}
    </div>
  )
}

// ================================================================== phone bottom bar

function BottomBar({ me, path, onMenu }: { me: Me; path: string; onMenu: () => void }) {
  const loc = locate(me, path)
  const portal = loc?.portal ?? me.nav[0]
  if (!portal) return null
  const items = portal.items.slice(0, 4)
  return (
    <nav aria-label="Quick" className="fixed inset-x-0 bottom-3 z-30 flex justify-center px-4 md:hidden">
      <ul className="flex items-center gap-1 rounded-full border border-line bg-surface p-1.5 shadow-pop">
        {items.map((i) => {
          const active = loc?.item.key === i.key
          return (
            <li key={i.key}>
              <Link to={i.path} aria-label={i.label} aria-current={active ? 'page' : undefined}
                className={`flex h-11 w-12 items-center justify-center rounded-full transition-colors ${active ? 'bg-primary text-white' : 'text-ink-body hover:bg-muted'}`}>
                <NavIcon name={i.icon} className="h-5 w-5" />
              </Link>
            </li>
          )
        })}
        <li><button onClick={onMenu} aria-label="All pages" className="flex h-11 w-12 cursor-pointer items-center justify-center rounded-full text-ink-body hover:bg-muted"><LayoutGrid aria-hidden className="h-5 w-5" /></button></li>
      </ul>
    </nav>
  )
}

// ================================================================== shell

export default function Shell({ me }: { me: Me }) {
  const { pathname } = useLocation()
  const navTo = useNavigate()
  const [expanded, setExpanded] = useState(() => { try { return localStorage.getItem('co.rail') === 'labels' } catch { return false } })
  const [mobileOpen, setMobileOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  // Ctrl+K (or "/" outside a text field) opens search from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      const typing = el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)
      if ((e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) { e.preventDefault(); setSearchOpen(true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  const allowed = useMemo(() => allowedPaths(me), [me])
  const home = me.nav[0]?.home
  const page = resolvePage(pathname, allowed)
  const loc = locate(me, pathname)
  const mainRef = useRef<HTMLElement>(null)
  useEffect(() => { try { localStorage.setItem('co.rail', expanded ? 'labels' : 'icons') } catch {} }, [expanded])
  // Another tab opened or closed the sidebar: follow it (same value written back = no loop).
  useEffect(() => {
    const on = (e: Event) => setExpanded((e as CustomEvent).detail === 'labels')
    window.addEventListener('co-rail', on)
    return () => window.removeEventListener('co-rail', on)
  }, [])
  // Settings → Appearance is stored on the account: apply it here when it differs from this browser.
  useEffect(() => {
    const p = me.prefs
    if (!p) return
    if (p.theme && !EMBED) setTheme(p.theme) // inside the phone app, the phone decides
    if (p.appearance) setAppearance(p.appearance)
  }, [me.prefs ? JSON.stringify(me.prefs) : ''])
  useEffect(() => { mainRef.current?.scrollTo(0, 0) }, [pathname])
  useEffect(() => { setMobileOpen(false); setSearchOpen(false) }, [pathname])

  useEffect(() => {
    if ((pathname === '/' || pathname === '') && home) navTo(home, { replace: true })
    // Old addresses (/e/…, /f/…, /a/…, /g/…, /k/…) from bookmarks and older links.
    const moved = legacyPath(pathname)
    if (moved) navTo(moved + window.location.search, { replace: true })
  }, [pathname, home])

  // Top-bar tabs: the current section's pages (e.g. Expenses → Overview · All · By department · By employee).
  const item = loc?.item
  const tabs = item && item.children.length > 1 ? item.children : []
  const activeTab = loc?.child?.path ?? item?.path
  const crumbs: string[] = [loc?.item.label ?? '', loc?.child && loc.child.path !== loc.item.path ? loc.child.label : ''].filter(Boolean)

  let content: ReactNode
  if (!me.nav.length) content = <NotFound text="Your account has no features yet. Ask your Company Admin to add you to a module." />
  else if (!page) content = <NotFound />
  else content = <page.Component {...page.params} />

  // Inside the Vantora phone app: the page only, in the app's look (the app draws its own header).
  if (EMBED) return (
    <div className="co-embed min-h-[100dvh] px-3 pb-10 pt-2">
      {tabs.length > 0 && (
        <nav aria-label="Section pages" className="-mx-3 mb-3 flex gap-1.5 overflow-x-auto px-3 [scrollbar-width:none]">
          {tabs.map((c) => <Link key={c.path} to={c.path} aria-current={c.path === activeTab ? 'page' : undefined} className={`flex h-9 shrink-0 items-center rounded-full px-4 text-[13px] ${c.path === activeTab ? 'bg-primary text-on-primary' : 'bg-surface text-ink-body'}`}>{c.label}</Link>)}
        </nav>
      )}
      <OfflineBar />
      <div key={pathname} className="co-page"><Suspense fallback={<PageLoader />}>{content}</Suspense></div>
      <ActivityIndicator />
    </div>
  )

  return (
    <div className="h-[100dvh] overflow-hidden bg-page md:p-3 lg:p-4">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">Skip to content</a>
      <div className="flex h-full flex-col bg-frame md:rounded-[32px] md:border md:border-line/60">
        {/* top bar */}
        <header className="flex shrink-0 items-center gap-2 px-3 pb-3 pt-3 md:gap-3 md:px-5 md:pt-5">
          <button className={`${iconBtn} md:hidden`} aria-label="Open menu" onClick={() => setMobileOpen(true)}><Menu aria-hidden className="h-4 w-4" /></button>
          <Link to={home ?? '/'} className={`${pill} shrink-0 gap-2 pl-1.5 pr-4`} aria-label="Vantora home">
            <Mark className="h-8 w-8" /><span className="hidden text-sm font-semibold text-ink-strong sm:inline">Vantora</span>
          </Link>
          <nav aria-label="Section pages" className="hidden min-w-0 flex-1 gap-1.5 overflow-x-auto [scrollbar-width:none] md:ml-4 md:flex">
            {tabs.length ? tabs.map((c) => {
              const active = c.path === activeTab
              return <Link key={c.path} to={c.path} aria-current={active ? 'page' : undefined} className={`flex h-11 shrink-0 items-center rounded-full px-5 text-[13px] transition ${active ? 'bg-primary-tint text-ink-strong' : 'bg-surface text-ink-body hover:text-ink-strong'}`}>{c.label}</Link>
            }) : item && <span className="flex h-11 shrink-0 items-center rounded-full bg-primary-tint px-5 text-[13px] text-ink-strong">{item.label}</span>}
          </nav>
          <span className="flex-1 md:hidden" />
          {me.user.guest_expires_at && <span className="hidden lg:block"><Badge tone="warning">Guest access ends {new Date(me.user.guest_expires_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</Badge></span>}
          <div className={`${pill} shrink-0 gap-1 px-1.5`}>
            <span className="hidden xl:block"><PageSearch me={me} /></span>
            <button className={`${iconBtn} xl:hidden`} aria-label="Search" title="Search (Ctrl+K)" onClick={() => setSearchOpen(true)}><Search aria-hidden className="h-3.5 w-3.5" /></button>
            <NotificationBell className={iconBtn} />
            <ThemeToggle />
          </div>
          <UserPill me={me} portal={loc?.portal ?? me.nav[0]} />
        </header>

        {/* phone: section tabs under the bar */}
        {tabs.length > 0 && (
          <nav aria-label="Section pages" className="flex shrink-0 gap-1.5 overflow-x-auto px-3 pb-3 [scrollbar-width:none] md:hidden">
            {tabs.map((c) => <Link key={c.path} to={c.path} aria-current={c.path === activeTab ? 'page' : undefined} className={`flex h-9 shrink-0 items-center rounded-full px-4 text-[13px] ${c.path === activeTab ? 'bg-primary-tint text-ink-strong' : 'bg-surface text-ink-body'}`}>{c.label}</Link>)}
          </nav>
        )}

        <div className="flex min-h-0 flex-1 gap-4 px-3 pb-3 md:px-5 md:pb-5">
          <div className="hidden md:flex"><Rail me={me} path={pathname} expanded={expanded} onToggle={() => setExpanded(!expanded)} /></div>
          <main id="main" ref={mainRef} className="flex min-w-0 flex-1 flex-col overflow-y-auto pb-24 md:pb-2">
            <OfflineBar />
            <nav aria-label="Breadcrumb" className="mb-3 shrink-0 px-1">
              <ol className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                <li><Link to={home ?? '/'} aria-label="Home" className="text-ink-3 hover:text-primary"><House aria-hidden className="h-3.5 w-3.5" /></Link></li>
                {crumbs.map((c, i) => (
                  <li key={i} className="flex items-center gap-2"><span aria-hidden>/</span><span className={i === crumbs.length - 1 ? 'text-ink-2' : ''}>{c}</span></li>
                ))}
              </ol>
            </nav>
            <div key={pathname} className="co-page flex-1"><Suspense fallback={<PageLoader />}>{content}</Suspense></div>
          </main>
        </div>
      </div>
      {mobileOpen && <Drawer me={me} path={pathname} onClose={() => setMobileOpen(false)} />}
      {searchOpen && <SearchDialog me={me} onClose={() => setSearchOpen(false)} />}
      <BottomBar me={me} path={pathname} onMenu={() => setMobileOpen(true)} />
      <ActivityIndicator />
    </div>
  )
}
