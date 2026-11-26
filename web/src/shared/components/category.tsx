// Expense category picker: the standard categories plus the company's own, with "Add a category"
// for when none fits (it is added for the whole company).
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, X } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { useApi, useSnack } from '@/shared/components/ui'
import { Select } from '@/shared/components/pickers'

const ADD = '__add_category__'

export function CategoryPicker({ value, onChange, id, className = 'input', disabled, invalid }: {
  value?: string | null; onChange: (v: string) => void; id?: string; className?: string; disabled?: boolean; invalid?: boolean
}) {
  const { data } = useApi<any>('/api/options')
  const qc = useQueryClient()
  const snack = useSnack()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const cats: string[] = data?.categories ?? []
  // A guessed category that isn't in the list yet still shows.
  const options = [...(value && !cats.includes(value) ? [value] : []), ...cats].map((c) => ({ value: c, label: c }))

  const add = async () => {
    if (!name.trim()) return
    setBusy(true)
    try {
      const r = await api<any>('/api/categories', { body: { name } })
      await qc.invalidateQueries({ queryKey: ['/api/options'] })
      onChange(r.name)
      snack({ tone: 'success', message: r.added ? `Category “${r.name}” added for everyone.` : `“${r.name}” already exists — selected it.` })
      setAdding(false); setName('')
    } catch (e) {
      snack({ tone: 'error', message: (e as Error).message })
    } finally { setBusy(false) }
  }

  if (adding) {
    return (
      <div className="flex gap-1.5">
        <input id={id} autoFocus className={className} value={name} maxLength={40} placeholder="New category, e.g. Training" disabled={busy}
          onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } if (e.key === 'Escape') setAdding(false) }} />
        <button type="button" className="btn-primary btn-sm shrink-0 px-3" disabled={busy || !name.trim()} onClick={add} aria-label="Add category"><Check aria-hidden className="h-4 w-4" /></button>
        <button type="button" className="btn-ghost btn-sm shrink-0 px-3" onClick={() => setAdding(false)} aria-label="Cancel"><X aria-hidden className="h-4 w-4" /></button>
      </div>
    )
  }
  return (
    <Select id={id} className={className} value={value ?? ''} disabled={disabled} invalid={invalid} placeholder="Choose a category…"
      options={[...options, { value: ADD, label: '+ Add a category…' }]}
      onValue={(v) => (v === ADD ? setAdding(true) : onChange(v))} />
  )
}

