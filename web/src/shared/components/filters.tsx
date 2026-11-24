// List filters (reference: "Status ② ⌄" with a checkbox menu): value filters with a count badge,
// a date filter with presets or a custom range, an order menu, and a banner of active filters.
import { ReactNode, useEffect, useId, useRef, useState } from 'react'
import { ArrowDownUp, Calendar, Check, ChevronDown, Search, X } from 'lucide-react'
import { DateInput } from '@/shared/components/pickers'

export type DateRange = { preset: string; from?: string; to?: string } | null

function usePopover() {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.('[data-co-popover]')) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', off); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', off); document.removeEventListener('keydown', esc) }
  }, [open])
  return { open, setOpen, box }
}

function Trigger({ label, count, open, onClick, icon, controls }: { label: string; count: number; open: boolean; onClick: () => void; icon?: ReactNode; controls: string }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={open} aria-haspopup="dialog" aria-controls={controls}
      className={`flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-[13px] transition ${count ? 'border-primary/50 bg-primary-tint text-ink-strong' : 'border-line bg-surface text-ink-body hover:border-primary-light hover:text-ink-strong'}`}>
      {icon}{label}
      {count > 0 && <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold text-white">{count}</span>}
      <ChevronDown aria-hidden className={`h-3.5 w-3.5 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} />
    </button>
  )
}

function Panel({ id, children, wide }: { id: string; children: ReactNode; wide?: boolean }) {
  return <div id={id} role="dialog" className={`co-rise absolute right-0 top-full z-40 mt-2 rounded-2xl border border-line bg-surface p-2 shadow-pop [animation-duration:.16s] ${wide ? 'w-72' : 'w-60'}`}>{children}</div>
}

/** The search box at the top of every menu. */
export function MenuSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <label className="relative mb-1 block">
      <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
      <input autoFocus value={value} onChange={(e) => onChange(e.target.value)} placeholder="Search" aria-label="Search"
        className="h-9 w-full rounded-xl border border-line bg-muted/50 pl-8 pr-2 text-[13px] text-ink-strong outline-none placeholder:text-ink-3 focus:border-ink-3" />
    </label>
  )
}

/** Checkbox styled like the reference (rounded square, filled when ticked). */
export function Tick({ on }: { on: boolean }) {
  return <span aria-hidden className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border transition ${on ? 'border-primary bg-primary text-white' : 'border-ink-4 bg-transparent'}`}>{on && <Check className="h-3 w-3" strokeWidth={3} />}</span>
}

/** "Status ② ⌄" — tick any number of values. */
export function FilterMenu({ label, options, selected, onChange }: { label: string; options: { value: string; label?: string; count?: number }[]; selected: string[]; onChange: (v: string[]) => void }) {
  const { open, setOpen, box } = usePopover()
  const id = useId()
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v])
  const [q, setQ] = useState('')
  const shown = options.filter((o) => (o.label ?? o.value).toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div ref={box} className="relative">
      <Trigger label={label} count={selected.length} open={open} onClick={() => setOpen(!open)} controls={id} />
      {open && (
        <Panel id={id}>
          <MenuSearch value={q} onChange={setQ} />
          <p className="px-2.5 pb-1.5 pt-1 text-[11px] text-ink-3">Select {label.toLowerCase()}</p>
          <ul className="max-h-64 overflow-y-auto">
            {shown.length === 0 && <li className="px-2.5 py-2 text-[13px] text-ink-3">No matches</li>}
            {shown.map((o) => {
              const on = selected.includes(o.value)
              return (
                <li key={o.value}>
                  <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(o.value)}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-ink-body hover:bg-muted">
                    <Tick on={on} /><span className="flex-1 truncate">{o.label ?? o.value}</span>
                    {o.count != null && <span className="tabular-nums text-[11px] text-ink-3">{o.count}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
          {selected.length > 0 && <div className="mt-1 border-t border-line px-1 pt-1.5"><button type="button" onClick={() => onChange([])} className="w-full cursor-pointer rounded-lg py-1.5 text-[12px] text-ink-2 hover:bg-muted hover:text-ink-strong">Clear {label.toLowerCase()}</button></div>}
        </Panel>
      )}
    </div>
  )
}

export const DATE_PRESETS: { value: string; label: string }[] = [
  { value: 'today', label: 'Today' }, { value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' },
  { value: 'month', label: 'This month' }, { value: 'last_month', label: 'Last month' }, { value: 'year', label: 'This year' },
]

/** Start and end (inclusive, YYYY-MM-DD) of a date filter. */
export function dateBounds(r: DateRange): [string, string] | null {
  if (!r) return null
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const t = new Date()
  const days = (n: number) => { const d = new Date(t); d.setDate(d.getDate() - n); return iso(d) }
  switch (r.preset) {
    case 'today': return [iso(t), iso(t)]
    case '7d': return [days(6), iso(t)]
    case '30d': return [days(29), iso(t)]
    case 'month': return [iso(new Date(t.getFullYear(), t.getMonth(), 1)), iso(t)]
    case 'last_month': return [iso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), iso(new Date(t.getFullYear(), t.getMonth(), 0))]
    case 'year': return [`${t.getFullYear()}-01-01`, iso(t)]
    case 'custom': return [r.from || '0000-01-01', r.to || '9999-12-31']
    default: return null
  }
}

export function dateLabel(r: DateRange) {
  if (!r) return ''
  if (r.preset === 'custom') return `${r.from || '…'} – ${r.to || '…'}`
  return DATE_PRESETS.find((p) => p.value === r.preset)?.label ?? ''
}

/** "Date ① ⌄" — a preset period or a custom range. */
export function DateFilter({ label = 'Date', value, onChange }: { label?: string; value: DateRange; onChange: (v: DateRange) => void }) {
  const { open, setOpen, box } = usePopover()
  const id = useId()
  const [from, setFrom] = useState(value?.from ?? '')
  const [to, setTo] = useState(value?.to ?? '')
  return (
    <div ref={box} className="relative">
      <Trigger label={label} count={value ? 1 : 0} open={open} onClick={() => setOpen(!open)} controls={id} icon={<Calendar aria-hidden className="h-3.5 w-3.5" />} />
      {open && (
        <Panel id={id} wide>
          <p className="px-2.5 pb-1.5 pt-1 text-[11px] text-ink-3">Select period</p>
          <ul>
            {DATE_PRESETS.map((p) => {
              const on = value?.preset === p.value
              return (
                <li key={p.value}>
                  <button type="button" role="radio" aria-checked={on} onClick={() => { onChange(on ? null : { preset: p.value }); setOpen(false) }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-ink-body hover:bg-muted">
                    <Tick on={on} />{p.label}
                  </button>
                </li>
              )
            })}
          </ul>
          <div className="mt-1 border-t border-line px-2.5 pb-1 pt-2">
            <p className="mb-1.5 text-[11px] text-ink-3">Custom range</p>
            <div className="grid grid-cols-2 gap-2">
              <DateInput aria-label="From" className="input h-9 rounded-xl px-2 text-[12px]" value={from} onChange={(e) => setFrom(e.target.value)} />
              <DateInput aria-label="To" className="input h-9 rounded-xl px-2 text-[12px]" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="mt-2 flex gap-2">
              {value && <button type="button" className="btn-ghost btn-sm flex-1" onClick={() => { onChange(null); setFrom(''); setTo(''); setOpen(false) }}>Clear</button>}
              <button type="button" className="btn-primary btn-sm flex-1" disabled={!from && !to} onClick={() => { onChange({ preset: 'custom', from, to }); setOpen(false) }}>Apply</button>
            </div>
          </div>
        </Panel>
      )}
    </div>
  )
}

/** "Order ⌄" — how the list is sorted. */
export function SortMenu({ options, value, onChange }: { options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  const { open, setOpen, box } = usePopover()
  const id = useId()
  const current = options.find((o) => o.value === value)
  const [q, setQ] = useState('')
  const shown = options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div ref={box} className="relative">
      <Trigger label={current ? `Order: ${current.label}` : 'Order'} count={0} open={open} onClick={() => setOpen(!open)} controls={id} icon={<ArrowDownUp aria-hidden className="h-3.5 w-3.5" />} />
      {open && (
        <Panel id={id} wide>
          <MenuSearch value={q} onChange={setQ} />
          <p className="px-2.5 pb-1.5 pt-1 text-[11px] text-ink-3">Order list by</p>
          {shown.length === 0 && <p className="px-2.5 py-2 text-[13px] text-ink-3">No matches</p>}
          {shown.map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => { onChange(o.value === value ? '' : o.value); setOpen(false) }}
              className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-2.5 py-2 text-left text-[13px] hover:bg-muted ${o.value === value ? 'text-ink-strong' : 'text-ink-body'}`}>
              {o.label}{o.value === value && <Check aria-hidden className="h-3.5 w-3.5 text-primary" />}
            </button>
          ))}
        </Panel>
      )}
    </div>
  )
}

/** The banner above the results: how many filters are on, each removable, and "Clear all". */
export function FilterBanner({ chips, shown, total, onClear }: { chips: { key: string; label: string; onRemove: () => void }[]; shown: number; total: number; onClear: () => void }) {
  if (!chips.length) return null
  return (
    <div role="status" className="co-rise mx-5 mb-2 flex flex-wrap items-center gap-2 rounded-2xl border border-primary/30 bg-primary-tint px-3 py-2 text-[12px] [animation-duration:.2s]">
      <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-2 text-[11px] font-semibold text-white">{chips.length}</span>
      <span className="font-medium text-ink-strong">{chips.length === 1 ? 'filter' : 'filters'} applied</span>
      <span className="text-ink-2">· showing {shown} of {total}</span>
      <span className="mx-1 hidden h-4 w-px bg-line sm:block" />
      {chips.map((c) => (
        <span key={c.key} className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface py-0.5 pl-2.5 pr-1 text-ink-body">
          {c.label}
          <button type="button" onClick={c.onRemove} className="flex h-4 w-4 cursor-pointer items-center justify-center rounded-full text-ink-3 hover:bg-muted hover:text-ink-strong" aria-label={`Remove ${c.label}`}><X aria-hidden className="h-3 w-3" /></button>
        </span>
      ))}
      <button type="button" onClick={onClear} className="ml-auto cursor-pointer text-[12px] font-medium text-primary-medium hover:underline">Clear all</button>
    </div>
  )
}
