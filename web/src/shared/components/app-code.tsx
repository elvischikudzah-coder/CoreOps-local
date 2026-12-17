// One-time sign-in for the Vantora mobile app: a QR code to scan with the app, or a short code to type.
import { useEffect, useState } from 'react'
import { Copy, ExternalLink, Link2, QrCode, RefreshCw, Share2, Smartphone } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Modal, useMutate, useSnack } from '@/shared/components/ui'
import { dateTime } from '@/shared/lib/format'

function useCountdown(until?: string) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { if (!until) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [until])
  if (!until) return null
  const s = Math.max(0, Math.round((new Date(until).getTime() - now) / 1000))
  return s
}

export function AppCodeView({ data, onNew, busy, forName }: { data: any; onNew: () => void; busy?: boolean; forName?: string }) {
  const snack = useSnack()
  const left = useCountdown(data?.expires_at)
  const expired = left === 0
  const long = (left ?? 0) > 3600
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <div className={`rounded-2xl bg-white p-3 transition ${expired ? 'opacity-20 blur-[2px]' : ''}`} dangerouslySetInnerHTML={{ __html: data.qr_svg }} />
      <p className="text-[13px] text-ink-2">Open the Vantora app{forName ? ` on ${forName}'s phone` : ''} → <b>Sign in</b> → <b>Scan QR code</b>, or type:</p>
      <button type="button" className="flex cursor-pointer items-center gap-2 rounded-xl bg-muted px-4 py-2 font-mono text-xl tracking-[0.2em] text-ink-strong hover:bg-muted/70"
        title="Copy code" onClick={() => { navigator.clipboard?.writeText(data.code); snack({ tone: 'success', message: 'Code copied.' }) }}>
        {data.code}<Copy aria-hidden className="h-4 w-4 text-ink-3" />
      </button>
      {data.link && !expired && (
        <div className="flex w-full flex-col items-center gap-2 rounded-xl border border-line px-3 py-2.5">
          <p className="text-[12px] text-ink-2">Or send this link to {forName ? `${forName}'s` : 'your'} phone. Opening it there signs in by itself, no typing:</p>
          <div className="flex flex-wrap justify-center gap-2">
            <a className="btn-primary btn-sm" href={data.link}><ExternalLink aria-hidden className="h-4 w-4" />Open in the Vantora app</a>
            <button type="button" className="btn-secondary btn-sm" onClick={() => { navigator.clipboard?.writeText(data.link); snack({ tone: 'success', message: 'Link copied.' }) }}><Link2 aria-hidden className="h-4 w-4" />Copy link</button>
            {typeof navigator !== 'undefined' && 'share' in navigator && (
              <button type="button" className="btn-secondary btn-sm" onClick={() => navigator.share({ title: 'Vantora sign-in', text: 'Open this on your phone to sign in to the Vantora app:', url: data.link }).catch(() => {})}><Share2 aria-hidden className="h-4 w-4" />Share</button>
            )}
          </div>
          <p className="text-[11px] text-ink-3">If you copy the code instead, the app fills it in when it opens.</p>
        </div>
      )}
      {/\/\/(localhost|127\.)/.test(data.server) && (
        <p className="rounded-xl border border-warning/40 px-3 py-2 text-[12px] text-ink-body">
          Phones can't use this code yet: the server address is this computer's own "localhost". Open Vantora at this computer's network address and make a new code, or run tools\set-phone-address.ps1.
        </p>
      )}
      <p className={`text-[12px] ${expired ? 'text-error' : 'text-ink-3'}`}>
        {expired ? 'This code has expired.' : long ? `Works once, until ${dateTime(data.expires_at)}.` : `Works once, for ${Math.floor((left ?? 0) / 60)}:${String((left ?? 0) % 60).padStart(2, '0')} more.`}
        {' '}Server: {data.server}
      </p>
      <button className="btn-secondary btn-sm" disabled={busy} onClick={onNew}><RefreshCw aria-hidden className="h-4 w-4" />New code</button>
    </div>
  )
}

/** Settings → Security: sign yourself in on your phone. */
export function MyAppCode() {
  const { busy, run } = useMutate()
  const [data, setData] = useState<any>(null)
  const make = async () => { const r = await run(() => api<any>('/api/me/app-code', { method: 'POST' })); if (r) setData(r) }
  return data ? <AppCodeView data={data} onNew={make} busy={busy} /> : (
    <button className="btn-primary" disabled={busy} onClick={make}><QrCode aria-hidden className="h-4 w-4" />Show sign-in code</button>
  )
}

/** Company Admin → person: a 24-hour code to set up their phone. */
export function UserAppCodeButton({ userId, name }: { userId: string; name: string }) {
  const { busy, run } = useMutate()
  const [data, setData] = useState<any>(null)
  const make = async () => { const r = await run(() => api<any>(`/api/admin/users/${userId}/app-code`, { method: 'POST' })); if (r) setData(r) }
  return (
    <>
      <button className="btn-secondary" disabled={busy} onClick={make}><Smartphone aria-hidden className="h-4 w-4" />App sign-in code</button>
      <Modal open={!!data} onClose={() => setData(null)} title={`App sign-in code for ${name}`}>
        {data && <AppCodeView data={data} onNew={make} busy={busy} forName={name} />}
      </Modal>
    </>
  )
}
