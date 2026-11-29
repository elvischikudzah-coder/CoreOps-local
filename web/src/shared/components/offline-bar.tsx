// The offline strip at the top of every page: says when CoreOps can't be reached (pages show the
// copy saved on this device) and lists changes waiting to be sent, with "Send now" and, for a change
// the server refused, its reason and "Discard".
import { useEffect, useState } from 'react'
import { CloudOff, CloudUpload, RefreshCw, Trash2, X } from 'lucide-react'
import { isReachable, onReachability } from '@/shared/lib/api'
import { discard, flush, useOutbox, useSending } from '@/shared/lib/outbox'
import { dateTime } from '@/shared/lib/format'

function useReachable() {
  const [up, setUp] = useState(isReachable() && (typeof navigator === 'undefined' || navigator.onLine))
  useEffect(() => {
    const on = () => setUp(true), off = () => setUp(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    const un = onReachability(setUp)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); un() }
  }, [])
  return up
}

export function OfflineBar() {
  const up = useReachable()
  const items = useOutbox()
  const sending = useSending()
  const [open, setOpen] = useState(false)
  const waiting = items.filter((i) => !i.error).length
  const refused = items.length - waiting
  if (up && !items.length) return null
  return (
    <div className="mb-3 shrink-0" role="status" aria-live="polite">
      <div style={{ ['--n' as any]: up ? 'var(--c-primary)' : 'var(--c-warning)' }} className={`co-alert flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border px-3.5 py-2.5 text-[13px] text-ink-strong`}>
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${up ? 'bg-primary text-white' : 'bg-warning text-white'}`}>
          {up ? <CloudUpload aria-hidden className="h-4 w-4" /> : <CloudOff aria-hidden className="h-4 w-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <b className="font-semibold">{up ? 'Back online' : "You're offline"}</b>
          <span className="text-ink-2">
            {' · '}
            {up ? '' : 'Pages show what was saved on this device. '}
            {waiting ? `${waiting} change${waiting === 1 ? '' : 's'} waiting to be sent` : up ? '' : 'Changes you make are kept and sent when you’re back.'}
            {refused ? `${waiting ? ' · ' : ''}${refused} not accepted` : ''}
          </span>
        </span>
        {items.length > 0 && <button className="btn-ghost h-8 px-3 text-xs" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Show'}</button>}
        {waiting > 0 && up && (
          <button className="btn-primary h-8 px-3 text-xs" onClick={() => flush()} disabled={sending}>
            <RefreshCw aria-hidden className={`h-3.5 w-3.5 ${sending ? 'animate-spin' : ''}`} />{sending ? 'Sending…' : 'Send now'}
          </button>
        )}
      </div>
      {open && items.length > 0 && (
        <ul className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {items.map((i) => (
            <li key={i.key} className="flex items-center gap-3 px-3.5 py-2.5 text-[13px]">
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink-strong">{i.label}{i.form?.some((p) => typeof p.value !== 'string') ? ` · ${i.form.filter((p) => typeof p.value !== 'string').length} file(s)` : ''}</span>
                <span className={`block truncate text-xs ${i.error ? 'text-error' : 'text-ink-2'}`}>{i.error ? `Not accepted: ${i.error}` : `Made ${dateTime(new Date(i.created).toISOString())} · waiting`}</span>
              </span>
              <button className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink-2 hover:bg-muted hover:text-error" aria-label={`Discard ${i.label}`} title="Discard"
                onClick={() => { if (i.error || confirm(`Discard this ${i.label.toLowerCase()}? It hasn't been sent yet.`)) discard(i.key) }}>
                {i.error ? <X aria-hidden className="h-4 w-4" /> : <Trash2 aria-hidden className="h-4 w-4" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
