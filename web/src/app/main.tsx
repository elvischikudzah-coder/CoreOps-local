import { LogoLoader } from '@/shared/components/logo'
import '@/shared/lib/theme'
import '@/shared/lib/embed'
import '@/shared/styles/styles.css'
import { useEffect, useRef, useState } from 'react'
import { loadLocalMap } from '@/shared/lib/localmap'
import { clearData, offlineFor, registerAppWorker } from '@/shared/lib/offline-app'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, LogOut } from 'lucide-react'
import { api, ApiError, onAuthError } from '@/shared/lib/api'
import { isLive, useLiveUpdates } from '@/shared/lib/realtime'
import { AuthLayout, ChangePasswordForm, ForgotPage, LoginPage, SetPasswordPage } from '@/shared/components/auth-pages'
import { Notice, SnackbarProvider, Spinner, useSnack } from '@/shared/components/ui'
import { TooltipLayer } from '@/shared/components/tooltip'
import { allowedPaths, Me, MeCtx } from '@/app/session'
import { resolvePage } from '@/app/routes'
import Shell from '@/app/layout/Shell'
import { ChooseDepartment } from '@/shared/components/choose-department'
import { ChooseWorkspace, resetWorkspaceChoice, workspaceChosen } from '@/shared/components/choose-workspace'
import { listenForWifi } from '@/shared/lib/wifi'

// Data is refreshed by live updates (WebSocket) when it changes, not on a timer. Only if live updates
// are disconnected do we refresh on returning to the tab.
const qc = new QueryClient({ defaultOptions: { queries: { retry: (n, e) => (e as ApiError).status >= 500 && n < 2, staleTime: 5 * 60_000, refetchOnWindowFocus: () => !isLive() } } })

const variant = {
  base: '/api/auth',
  product: 'Company workspace',
  tagline: 'Expenses, petty cash, fleet, compliance and more — in one place.',
  emailHint: 'Use your company email address and password.',
}

const inboxHint = (
  <Notice>
    Local PC build: emails are not sent over the internet. Open the local inbox at{' '}
    <a className="link" href="http://localhost:8090/mailbox" target="_blank" rel="noreferrer">localhost:8090/mailbox</a> to find your link.
  </Notice>
)

function ForcedPasswordChange({ me }: { me: Me }) {
  const qc = useQueryClient()
  const snack = useSnack()
  return (
    <AuthLayout v={variant}>
      <span className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-primary-tint text-primary"><KeyRound aria-hidden className="h-5 w-5" /></span>
      <h2 className="text-2xl font-bold tracking-tight">Set a new password</h2>
      <p className="mt-1 mb-6 text-ink-2">Hi {me.user.name.split(' ')[0]}, your administrator gave you a temporary password. Choose your own to continue.</p>
      <ChangePasswordForm base="/api/auth" forced onDone={() => { snack({ tone: 'success', message: 'Password updated.' }); qc.invalidateQueries() }} />
      <button className="btn-ghost mt-4" onClick={async () => { await api('/api/auth/logout', { method: 'POST' }); window.location.href = '/login' }}><LogOut aria-hidden className="h-4 w-4" />Sign out</button>
    </AuthLayout>
  )
}

function Authed() {
  const nav = useNavigate()
  const { pathname } = useLocation()
  const snack = useSnack()
  // Permissions are re-read when an admin changes something (live update), so revoked access
  // disappears without signing out.
  const { data: me, error, isLoading } = useQuery<Me, ApiError>({ queryKey: ['me'], queryFn: () => api<Me>('/api/me'), retry: false })
  useLiveUpdates(qc, '/api/live', !!me)
  const lastVersion = useRef<number | null>(null)
  const [picked, setPicked] = useState(false)

  useEffect(() => { if (me?.user.id) offlineFor(me.user.id) }, [me?.user.id])
  // The desktop app reports the Wi-Fi it's on (company networks can request lunch etc.).
  useEffect(() => { if (me?.user.id) return listenForWifi((msg) => snack({ tone: 'success', title: 'Company Wi-Fi', message: msg })) }, [me?.user.id])

  // Changes kept offline: say so when one is kept, and refresh everything once they're sent.
  useEffect(() => {
    // (Receipt uploads say it themselves, with the number of receipts.)
    const queued = (e: Event) => (e as CustomEvent).detail?.path === '/api/receipts' || snack({ tone: 'info', title: 'Saved on this device', message: 'It will be sent when CoreOps can be reached again.' })
    const synced = (e: Event) => { qc.invalidateQueries(); const n = (e as CustomEvent).detail; snack({ tone: 'success', title: 'Back online', message: `${n} change${n === 1 ? '' : 's'} made offline ${n === 1 ? 'was' : 'were'} sent.` }) }
    window.addEventListener('coreops:queued', queued); window.addEventListener('coreops:synced', synced)
    return () => { window.removeEventListener('coreops:queued', queued); window.removeEventListener('coreops:synced', synced) }
  }, [])

  useEffect(() => onAuthError((e) => {
    if (e.status === 401) { qc.clear(); clearData(); nav('/login', { replace: true }) }
    else qc.invalidateQueries({ queryKey: ['me'] })
  }), [nav])

  useEffect(() => {
    if (!me) return
    if (lastVersion.current !== null && lastVersion.current !== me.perm_version) {
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' })
      const allowed = allowedPaths(me)
      if (pathname !== '/' && !resolvePage(pathname, allowed)) {
        snack({ tone: 'info', message: 'Your access was updated by your Company Admin.' })
        nav(me.nav[0]?.home ?? '/', { replace: true })
      }
    }
    lastVersion.current = me.perm_version
  }, [me?.perm_version])

  if (isLoading) return <LogoLoader />
  if (error || !me) return <Navigate to="/login" replace />
  if (me.user.must_change_password) return <ForcedPasswordChange me={me} />
  if (me.needs_department) return <ChooseDepartment name={me.user.name} v={variant} />
  // Several workspaces: choose where to work (once per sign-in; the account menu switches later).
  if (me.nav.length > 1 && !picked && !workspaceChosen()) return <ChooseWorkspace me={me} v={variant} onPick={(home) => { setPicked(true); nav(home, { replace: true }) }} />
  return <MeCtx.Provider value={me}><Shell me={me} /></MeCtx.Provider>
}

function App() {
  const nav = useNavigate()
  return (
    <Routes>
      <Route path="/login" element={<LoginPage v={variant} onSuccess={() => { qc.clear(); resetWorkspaceChoice(); nav('/', { replace: true }) }} />} />
      <Route path="/forgot" element={<ForgotPage v={variant} inboxHint={inboxHint} />} />
      <Route path="/set-password" element={<SetPasswordPage v={variant} />} />
      <Route path="*" element={<Authed />} />
    </Routes>
  )
}

// The app and the data last seen stay usable offline; changes made offline are sent later.
registerAppWorker()

// Use this server's offline map if it has one (decided before any map is drawn).
loadLocalMap().finally(() => createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={qc}>
    <SnackbarProvider>
      <TooltipLayer />
      <BrowserRouter><App /></BrowserRouter>
    </SnackbarProvider>
  </QueryClientProvider>,
))
