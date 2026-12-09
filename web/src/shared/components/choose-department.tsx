// First sign-in (web and the desktop app): choose your department before using Vantora. The
// department's groups are given straight away, so the menu that follows matches your work.
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Building2, Check } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { AuthLayout } from '@/shared/components/auth-pages'
import { Spinner, useApi, useSnack } from '@/shared/components/ui'

export function ChooseDepartment({ name, v }: { name: string; v: any }) {
  const { data, isLoading } = useApi<any>('/api/me/department')
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const qc = useQueryClient()
  const snack = useSnack()
  const save = async () => {
    setBusy(true)
    try {
      const r = await api<any>('/api/me/department', { body: { department_id: pick } })
      snack({ tone: 'success', message: `Welcome to ${r.department}.` })
      await qc.invalidateQueries()
    } catch (e: any) { snack({ tone: 'error', message: e.message }) } finally { setBusy(false) }
  }
  return (
    <AuthLayout v={v}>
      <span className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-primary-tint text-primary"><Building2 aria-hidden className="h-5 w-5" /></span>
      <h2 className="text-2xl font-bold tracking-tight">Which department are you in?</h2>
      <p className="mt-1 mb-5 text-ink-2">Hi {name.split(' ')[0]}, choose your department. Vantora then shows what your department works with. Only your Company Admin can change it later.</p>
      {isLoading ? <div className="flex justify-center py-6"><Spinner /></div> : (
        <ul role="radiogroup" aria-label="Departments" className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
          {(data?.items ?? []).map((d: any) => {
            const on = pick === d.id
            return (
              <li key={d.id}>
                <button type="button" role="radio" aria-checked={on} onClick={() => setPick(d.id)}
                  className={`flex w-full cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3 text-left transition ${on ? 'border-primary bg-primary-tint' : 'border-line bg-surface hover:border-primary/40'}`}>
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${on ? 'border-primary bg-primary text-on-primary' : 'border-ink-4'}`}>{on && <Check aria-hidden className="h-3 w-3" strokeWidth={3} />}</span>
                  <span className="min-w-0 flex-1"><span className="block font-medium text-ink-strong">{d.name}</span>{d.code && <span className="block text-xs text-ink-3">{d.code}</span>}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <button className="btn-primary mt-5 w-full" disabled={!pick || busy} onClick={save}>{busy ? 'Saving…' : 'Continue'}</button>
    </AuthLayout>
  )
}
