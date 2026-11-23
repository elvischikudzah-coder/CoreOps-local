import { ReactNode, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ChevronDown, ChevronRight, ChevronsLeft, ChevronsRight, Headphones, House, LayoutGrid, LogOut, Menu, Search, User as UserIcon, X } from 'lucide-react'
import { api } from '@/shared/api'
import { NavIcon, childIcon } from '@/shared/icons'
import { Badge, Skeleton } from '@/shared/ui'
import { roleLabel } from '@/shared/format'
import { allowedPaths, locate, Me, NavItem, PortalNav } from './session'
import { resolvePage } from './routes'
import NotFound from './pages/NotFound'

// Layout follows the "SaaS Dashboard (Community)" Figma file: white sidebar with a solid
// teal active item, white top bar (page title, company switcher, avatar) with a
// breadcrumb strip below, content on #F4F5FA.

const initials = (n: string) => n.split(' ').map((s) => s[0]).slice(0, 2).join('')

/** CoreOps mark: teal tile with the white CoreOps arcs (Kezak-style app icon). */
export function Mark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 40 40" className={className}>
      <defs><linearGradient id="co-mark" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#2E9AA4" /><stop offset="1" stopColor="#0F4148" /></linearGradient></defs>
      <rect width="40" height="40" rx="11" fill="url(#co-mark)" />
      <path d="M11 20a9 9 0 0 1 15.5-6.2" stroke="#fff" strokeWidth="3.4" fill="none" strokeLinecap="round" />
      <path d="M29 20a9 9 0 0 1-15.5 6.2" stroke="#F4C152" strokeWidth="3.4" fill="none" strokeLinecap="round" />
    </svg>
  )
}

function useSignOut() {
  const qc = useQueryClient()
  return async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => {})
    qc.clear()
    window.location.href = '/login'
  }
}

/** Every page in the user's menu, flattened, for the page search. */
function usePages(me: Me) {
  return useMemo(() => me.nav.flatMap((p) => p.items.flatMap((i) => [
    { label: i.label, path: i.path, where: p.name, icon: i.icon },
    ...i.children.filter((c) => c.path !== i.path).map((c) => ({ label: c.label, path: c.path, where: `${p.name} · ${i.label}`, icon: i.icon })),
  ])), [me])
}

// ================================================================== sidebar

function SideNav({ me, path, collapsed, onToggle, onNavigate }: { me: Me; path: string; collapsed: boolean; onToggle?: () => void; onNavigate?: () => void }) {
  const nav = useNavigate()
  const signOut = useSignOut()
  const loc = locate(me, path)
  const portal: PortalNav = loc?.portal ?? me.nav[0]
  const go = (p: string) => { nav(p); onNavigate?.() }
  // Flat menu, no drill-in submenus: a menu group lists its single pages first; every section
  // that has pages of its own becomes a subheading (like "INSIGHTS") with those pages under it.
  const sections = useMemo(() => {
    const out: { title: string; links: { key: string; label: string; path: string; icon: string; item: NavItem }[] }[] = []
    const groupNames = [...new Set(portal.items.map((i) => i.group))]
    for (const g of groupNames) {
      const items = portal.items.filter((i) => i.group === g)
      const leaves = items.filter((i) => !i.children.length)
      if (leaves.length) out.push({ title: g, links: leaves.map((i) => ({ key: i.key, label: i.label, path: i.path, icon: i.icon, item: i })) })
      for (const i of items.filter((x) => x.children.length)) {
        out.push({ title: i.label, links: i.children.map((c) => ({ key: `${i.key}:${c.path}`, label: c.label, path: c.path, icon: childIcon(c.label, i.icon), item: i })) })
      }
    }
    return out
  }, [portal])
  // The current page: exact child match first, else the section's own path (detail pages).
  const activePath = loc?.child?.path ?? loc?.item.path
  // Sliding highlighter: one teal pill that moves to the current page's row.
  const listRef = useRef<HTMLDivElement>(null)
  const [hl, setHl] = useState<{ top: number; height: number; show: boolean }>({ top: 0, height: 0, show: false })
  useLayoutEffect(() => {
    const measure = () => {
      const box = listRef.current
      const el = box?.querySelector<HTMLElement>('[aria-current="page"]')
      if (!box || !el) { setHl((h) => ({ ...h, show: false })); return }
      setHl({ top: el.offsetTop, height: el.offsetHeight, show: true })
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [activePath, collapsed, sections])
  // Figma menu item: 14px Inter, Black/50 text; active = solid primary, 12px radius, white text.
  const itemCls = (active: boolean) =>
    `flex w-full cursor-pointer items-center gap-3 rounded-xl text-left text-[13.5px] transition-colors ${collapsed ? 'h-11 justify-center' : 'min-h-[38px] px-4 py-2'} ${active ? 'relative z-10 text-white' : 'relative z-10 text-ink-body hover:bg-bg [&_svg]:text-ink-body'}`

  return (
    <nav aria-label="Main" className={`flex h-full flex-col bg-white ${collapsed ? 'w-[76px]' : 'w-[232px]'}`}>
      <div className={`flex items-center gap-2.5 pb-5 pt-5 ${collapsed ? 'justify-center' : 'px-6'}`}>
        <Mark className="h-8 w-8" />
        {!collapsed && <span className="font-display text-lg font-bold text-ink">CoreOps</span>}
      </div>

      <div ref={listRef} className={`relative flex-1 overflow-y-auto ${collapsed ? 'px-3' : 'px-4'}`}>
        <span aria-hidden className={`co-nav-highlight pointer-events-none absolute z-0 rounded-xl bg-primary shadow-[0_6px_16px_-8px_rgba(30,127,137,0.7)] ${collapsed ? 'left-3 right-3' : 'left-4 right-4'}`}
          style={{ transform: `translateY(${hl.top}px)`, top: 0, height: hl.height, opacity: hl.show ? 1 : 0 }}>
          <span className="absolute -left-4 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-primary" />
        </span>
        {collapsed ? (
          // Collapsed rail: one icon per top-level menu entry.
          <ul className="space-y-1">
            {portal.items.map((i) => {
              const active = loc?.item.key === i.key
              return (
                <li key={i.key}>
                  <button title={i.label} aria-current={active ? 'page' : undefined} className={itemCls(active)} onClick={() => go(i.path)}>
                    <NavIcon name={i.icon} className="h-5 w-5" /><span className="sr-only">{i.label}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          sections.map((sec, si) => (
            <div key={`${sec.title}-${si}`} className={si > 0 ? 'mt-4' : ''}>
              <p className="px-4 pb-1.5 text-[11px] uppercase tracking-wider text-ink-4">{sec.title}</p>
              <ul className="space-y-0.5">
                {sec.links.map((l) => {
                  const active = activePath === l.path
                  return (
                    <li key={l.key}>
                      <Link to={l.path} onClick={onNavigate} aria-current={active ? 'page' : undefined} className={itemCls(active)}>
                        <NavIcon name={l.icon} className="h-5 w-5" />
                        <span className="flex-1 leading-tight">{l.label}</span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))
        )}
      </div>

      <div className={`space-y-2 pb-4 pt-3 ${collapsed ? 'px-3' : 'px-4'}`}>
        {/* Figma "Contact Support" grey pill → profile & security. */}
        {allowedPaths(me).has('/e/profile') && (
          <button onClick={() => go('/e/profile')} title={collapsed ? 'Profile and security' : undefined} className={`flex w-full cursor-pointer items-center gap-3 rounded-xl bg-[rgba(94,99,102,0.1)] text-[13px] text-ink-strong hover:bg-[rgba(94,99,102,0.16)] ${collapsed ? 'h-11 justify-center' : 'px-3.5 py-2.5'}`}>
            <Headphones aria-hidden className="h-5 w-5" />{!collapsed && 'Profile and security'}
          </button>
        )}
        {/* Figma peach "Free Gift" banner → access help. */}
        {!collapsed && (
          <div className="rounded-xl bg-primary-tint px-4 py-2.5">
            <p className="text-[13px] text-ink-strong">{me.user.role === 'company_admin' ? 'Give people access' : 'Need another module?'}</p>
            {me.user.role === 'company_admin' && allowedPaths(me).has('/a/access')
              ? <button onClick={() => go('/a/access')} className="mt-1.5 flex cursor-pointer items-center gap-1 text-xs text-ink-2 hover:text-ink">Open Module access<ChevronRight aria-hidden className="h-3.5 w-3.5" /></button>
              : <p className="mt-1.5 text-xs text-ink-2">Ask your Company Admin.</p>}
          </div>
        )}
        <div className={`flex items-center ${collapsed ? 'flex-col gap-2' : 'justify-between'}`}>
          <button onClick={signOut} className={`flex cursor-pointer items-center gap-2 rounded-2xl p-2.5 text-sm text-error hover:bg-error-bg ${collapsed ? 'justify-center' : ''}`} title={collapsed ? 'Logout' : undefined}>
            <LogOut aria-hidden className="h-5 w-5" />{!collapsed && 'Logout'}
          </button>
          {onToggle && (
            <button className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-ink-3 hover:bg-bg hover:text-ink" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
              {collapsed ? <ChevronsRight aria-hidden className="h-4 w-4" /> : <ChevronsLeft aria-hidden className="h-4 w-4" />}
            </button>
          )}
        </div>
      </div>
    </nav>
  )
}

// ================================================================== top bar

function PageSearch({ me }: { me: Me }) {
  const pages = usePages(me)
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(0)
  const hits = q ? pages.filter((p) => `${p.label} ${p.where}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8) : []
  const go = (p: string) => { nav(p); setQ(''); setOpen(false) }
  return (
    <div className="relative w-full max-w-xs">
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
      <input role="combobox" aria-expanded={open && hits.length > 0} aria-controls="page-search" aria-label="Search pages"
        className="h-9 w-full rounded-full bg-bg/80 pl-9 pr-3 text-sm placeholder:text-ink-4 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary/15"
        placeholder="Search" value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setHi(0) }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, hits.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
          else if (e.key === 'Enter' && hits[hi]) go(hits[hi].path)
          else if (e.key === 'Escape') { setQ(''); setOpen(false) }
        }} />
      {open && hits.length > 0 && (
        <ul id="page-search" role="listbox" className="absolute left-0 right-0 top-full z-40 mt-1 rounded-xl bg-white p-1 shadow-pop">
          {hits.map((h, i) => (
            <li key={h.path} role="option" aria-selected={i === hi}>
              <button onMouseDown={() => go(h.path)} className={`flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-left ${i === hi ? 'bg-bg' : ''}`}>
                <span className="text-ink-3"><NavIcon name={h.icon} className="h-4 w-4" /></span>
                <span className="min-w-0"><span className="block truncate text-[13px] text-ink">{h.label}</span><span className="block truncate text-xs text-ink-3">{h.where}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Figma "Nanny's Shop ⌄" peach switcher → company + portal. */
function PortalSwitch({ me, portal }: { me: Me; portal?: PortalNav }) {
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const many = me.nav.length > 1
  return (
    <div className="relative">
      <button className={`flex h-9 items-center gap-3 rounded-full bg-secondary-tint px-4 text-[13px] text-ink-strong ${many ? 'cursor-pointer hover:bg-secondary/40' : 'cursor-default'}`} onClick={() => many && setOpen(!open)} aria-haspopup={many ? 'listbox' : undefined} aria-expanded={many ? open : undefined}>
        <span className="max-w-[180px] truncate">{me.user.tenant_name}<span className="hidden text-ink-2 sm:inline"> · {portal?.name}</span></span>
        {many && <ChevronDown aria-hidden className="h-4 w-4" />}
      </button>
      {open && (
        <ul role="listbox" aria-label="Portal" className="absolute right-0 top-full z-40 mt-1 w-56 rounded-xl bg-white p-1 shadow-pop">
          {me.nav.map((p) => (
            <li key={p.key} role="option" aria-selected={p.key === portal?.key}>
              <button className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-[13px] hover:bg-bg ${p.key === portal?.key ? 'text-primary' : 'text-ink'}`} onClick={() => { setOpen(false); nav(p.home) }}>
                {p.name} portal{p.key === portal?.key && <span className="h-2 w-2 rounded-full bg-primary" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function UserMenu({ me }: { me: Me }) {
  const nav = useNavigate()
  const signOut = useSignOut()
  const [open, setOpen] = useState(false)
  return (
    <div className="relative">
      <button className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-primary-light text-xs font-medium text-white" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open} aria-label={`${me.user.name} — account menu`}>
        {initials(me.user.name)}
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-2 w-60 rounded-xl bg-white p-1 shadow-pop">
          <div className="px-3 py-2"><p className="truncate text-sm text-ink">{me.user.name}</p><p className="truncate text-xs text-ink-3">{me.user.email} · {roleLabel(me.user.role)}</p></div>
          {allowedPaths(me).has('/e/profile') && <button role="menuitem" className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-sm text-ink-body hover:bg-bg" onClick={() => { setOpen(false); nav('/e/profile') }}><UserIcon aria-hidden className="h-4 w-4" />Profile and security</button>}
          <button role="menuitem" className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-sm text-error hover:bg-error-bg" onClick={signOut}><LogOut aria-hidden className="h-4 w-4" />Logout</button>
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
      <ul className="flex items-center gap-1 rounded-2xl bg-white p-1.5 shadow-pop">
        {items.map((i) => {
          const active = loc?.item.key === i.key
          return (
            <li key={i.key}>
              <Link to={i.path} aria-label={i.label} aria-current={active ? 'page' : undefined}
                className={`flex h-11 w-12 items-center justify-center rounded-xl transition-colors ${active ? 'bg-primary text-white' : 'text-ink-body hover:bg-bg'}`}>
                <NavIcon name={i.icon} className="h-5 w-5" />
              </Link>
            </li>
          )
        })}
        <li><button onClick={onMenu} aria-label="All pages" className="flex h-11 w-12 cursor-pointer items-center justify-center rounded-xl text-ink-body hover:bg-bg"><LayoutGrid aria-hidden className="h-5 w-5" /></button></li>
      </ul>
    </nav>
  )
}

// ================================================================== shell

export default function Shell({ me }: { me: Me }) {
  const { pathname } = useLocation()
  const navTo = useNavigate()
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem('co.collapsed') === '1' } catch { return false } })
  const [mobileOpen, setMobileOpen] = useState(false)
  const allowed = useMemo(() => allowedPaths(me), [me])
  const home = me.nav[0]?.home
  const page = resolvePage(pathname, allowed)
  const loc = locate(me, pathname)
  const mainRef = useRef<HTMLElement>(null)
  useEffect(() => { try { localStorage.setItem('co.collapsed', collapsed ? '1' : '0') } catch {} }, [collapsed])
  useEffect(() => { mainRef.current?.scrollTo(0, 0) }, [pathname])

  useEffect(() => {
    if ((pathname === '/' || pathname === '') && home) navTo(home, { replace: true })
  }, [pathname, home])

  const crumbs: string[] = [loc?.item.label ?? '', loc?.child && loc.child.path !== loc.item.path ? loc.child.label : ''].filter(Boolean)
  const title = loc?.item.label ?? 'CoreOps'

  let content: ReactNode
  if (!me.nav.length) content = <NotFound text="Your account has no features yet. Ask your Company Admin to add you to a module." />
  else if (!page) content = <NotFound />
  else content = <page.Component {...page.params} />

  return (
    <div className="flex h-screen overflow-hidden">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">Skip to content</a>
      <div className="hidden md:block"><SideNav me={me} path={pathname} collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} /></div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex bg-[rgba(28,29,34,0.35)] md:hidden" onMouseDown={(e) => e.target === e.currentTarget && setMobileOpen(false)}>
          <div className="relative h-full shadow-pop"><SideNav me={me} path={pathname} collapsed={false} onNavigate={() => setMobileOpen(false)} />
            <button className="absolute -right-11 top-4 rounded-lg bg-white p-2 shadow-pop" aria-label="Close menu" onClick={() => setMobileOpen(false)}><X aria-hidden className="h-4 w-4" /></button>
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <main id="main" ref={mainRef} className="flex-1 overflow-y-auto">
          {/* Floating pill top bar: translucent, blurred backdrop, soft blurred edge; sticks while scrolling. */}
          <header className="sticky top-0 z-30 px-3 pt-3 md:px-5">
            <div className="mx-auto flex h-[52px] max-w-[1440px] items-center gap-3 rounded-full bg-white/70 pl-5 pr-2 shadow-[0_4px_24px_-6px_rgba(15,65,72,0.18),0_0_0_1px_rgba(255,255,255,0.7)] ring-1 ring-line/70 backdrop-blur-xl backdrop-saturate-150">
              <button className="-ml-2 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-ink-body hover:bg-bg md:hidden" aria-label="Open menu" onClick={() => setMobileOpen(true)}><Menu aria-hidden className="h-5 w-5" /></button>
              <p className="min-w-0 flex-1 truncate font-display text-lg font-medium text-ink">{title}</p>
              <div className="hidden lg:block lg:w-64"><PageSearch me={me} /></div>
              {me.user.guest_expires_at && <Badge tone="warning">Guest access ends {new Date(me.user.guest_expires_at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}</Badge>}
              <PortalSwitch me={me} portal={loc?.portal ?? me.nav[0]} />
              <UserMenu me={me} />
            </div>
          </header>
          <div className="mx-auto max-w-[1440px] px-4 pb-28 pt-4 md:px-5 md:pb-10">
            <nav aria-label="Breadcrumb" className="mb-4 px-1">
              <ol className="flex flex-wrap items-center gap-2 text-xs text-ink-3">
                <li><Link to={home ?? '/'} aria-label="Home" className="text-primary"><House aria-hidden className="h-3.5 w-3.5" fill="currentColor" /></Link></li>
                {crumbs.map((c, i) => (
                  <li key={i} className="flex items-center gap-2"><span aria-hidden>/</span><span className={i === crumbs.length - 1 ? 'text-ink-2' : ''}>{c}</span></li>
                ))}
              </ol>
            </nav>
            <div key={pathname} className="co-page"><Suspense fallback={<div className="space-y-4"><Skeleton className="h-8 w-64" /><Skeleton className="h-28 w-full" /><Skeleton className="h-64 w-full" /></div>}>{content}</Suspense></div>
          </div>
        </main>
      </div>
      <BottomBar me={me} path={pathname} onMenu={() => setMobileOpen(true)} />
    </div>
  )
}
