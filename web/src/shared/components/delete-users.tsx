// Deleting users (one or many): Vantora shows a short code, the admin types it back to confirm.
// Used by Company Admin → Users and by the Super Admin console (company admins). The server makes
// the code and checks it, so a delete can't happen by a stray click.
import { useEffect, useState } from 'react'
import { AlertTriangle, Trash2 } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Modal, Notice, Spinner } from '@/shared/components/ui'

type Start = { token: string; code: string; count: number; with_history: number; users: { name: string; email: string }[] }

export function DeleteUsersDialog({ ids, base, onClose, onDone }: {
  /** Users to delete; null = closed. */
  ids: string[] | null
  /** '/api/admin/users' or '/api/console/company/admins' */
  base: string
  onClose: () => void
  onDone: (deleted: number) => void
}) {
  const [start, setStart] = useState<Start | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const open = !!ids?.length

  useEffect(() => {
    setStart(null); setError(null); setTyped('')
    if (!ids?.length) return
    api<Start>(`${base}/delete/start`, { body: { ids } }).then(setStart).catch((e) => setError(e.message))
  }, [ids?.join(','), base])

  const confirm = async () => {
    if (!start) return
    setBusy(true); setError(null)
    try {
      const r = await api<any>(`${base}/delete`, { body: { token: start.token, code: typed } })
      onDone(r.deleted)
    } catch (e: any) { setError(e.message); setTyped('') } finally { setBusy(false) }
  }
  const n = start?.count ?? ids?.length ?? 0
  const matches = !!start && typed.trim().toUpperCase().replace(/\s/g, '') === start.code
  return (
    <Modal open={open} onClose={onClose} title={n === 1 ? 'Delete user' : `Delete ${n} users`}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn btn-danger" disabled={!matches || busy} onClick={confirm}><Trash2 aria-hidden className="h-4 w-4" />{busy ? 'Deleting…' : n === 1 ? 'Delete user' : `Delete ${n} users`}</button></>}>
      {!start && !error && <div className="flex justify-center py-8"><Spinner /></div>}
      {!start && error && <Notice tone="error" title="Can’t delete">{error}</Notice>}
      {start && (
        <div className="space-y-4">
          <ul className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-line bg-bg px-3 py-2 text-[13px]">
            {start.users.map((u) => <li key={u.email} className="flex justify-between gap-3"><span className="font-medium text-ink-strong">{u.name}</span><span className="truncate text-ink-2">{u.email}</span></li>)}
            {start.count > start.users.length && <li className="text-ink-3">and {start.count - start.users.length} more</li>}
          </ul>
          <Notice tone="warning" title="This can’t be undone">
            {n === 1 ? 'This person' : 'These people'} can no longer sign in and disappear from every list.
            {start.with_history > 0 && ` ${start.with_history === n ? (n === 1 ? 'Their' : 'All of their') : `${start.with_history} of them have`} claims, receipts or other records${start.with_history === n ? ' stay' : ' that stay'} for the company’s history, shown as “(deleted)”.`}
          </Notice>
          <div>
            <p className="text-[13px] text-ink-2">To confirm, type this code:</p>
            <p aria-label={`Code ${start.code.split('').join(' ')}`} className="my-2 select-none text-center font-mono text-[28px] font-semibold tracking-[.35em] text-ink-strong">{start.code}</p>
            <input autoFocus className="input text-center font-mono text-lg uppercase tracking-[.3em]" maxLength={8} value={typed} placeholder="Type the code"
              aria-label="Confirmation code" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && matches) confirm() }} />
            <p className="mt-1.5 text-[11.5px] text-ink-3">The code works for 5 minutes, for exactly {n === 1 ? 'this user' : 'these users'}.</p>
          </div>
          {error && <p className="flex items-center gap-1.5 text-[13px] text-error"><AlertTriangle aria-hidden className="h-4 w-4" />{error}</p>}
        </div>
      )}
    </Modal>
  )
}
