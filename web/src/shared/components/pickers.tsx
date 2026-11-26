// The app's own dropdown, calendar and time pickers — used everywhere instead of the browser's
// native <select>, <input type="date|month|time"> so every list looks the same in both themes.
//   Select     — drop-in for <select> (same value / onChange(e.target.value) / <option> children,
//                or an `options` list), with a search box on every list
//   DateInput  — drop-in for <input type="date"> or type="month" (min / max respected)
//   TimeInput  — drop-in for <input type="time">: type it, or pick from a searchable list
// Menus are portalled to <body> so panels, tables and dialogs never clip them.
import { parseDmy } from '@/shared/lib/format'
import React, { ReactNode, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, Search } from 'lucide-react'

type ChangeEv = { target: { value: string; name?: string }; currentTarget: { value: string } }
const ev = (value: string, name?: string): ChangeEv => ({ target: { value, name }, currentTarget: { value } })

// ------------------------------------------------------------------ popover

function useFloating(open: boolean, anchor: React.RefObject<HTMLElement>, width?: number) {
  const [pos, setPos] = useState<React.CSSProperties>({})
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const r = anchor.current?.getBoundingClientRect()
      if (!r) return
      const w = Math.max(width ?? 0, r.width)
      const below = window.innerHeight - r.bottom
      const up = below < 300 && r.top > below
      const left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8)
      setPos(up ? { left, bottom: window.innerHeight - r.top + 6, width: w } : { left, top: r.bottom + 6, width: w })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true) }
  }, [open])
  return pos
}

function useOutside(open: boolean, close: () => void, ...refs: React.RefObject<HTMLElement>[]) {
  useEffect(() => {
    if (!open) return
    const off = (e: MouseEvent) => { if (!refs.some((r) => r.current?.contains(e.target as Node))) close() }
    document.addEventListener('mousedown', off)
    return () => document.removeEventListener('mousedown', off)
  }, [open])
}

const MENU = 'co-rise fixed z-[70] rounded-2xl border border-line bg-surface p-1.5 text-ink-body shadow-pop [animation-duration:.16s]'

function Trigger({ id, open, invalid, disabled, className, onClick, onKeyDown, children, icon, label, controls, btnRef, role = 'combobox' }: {
  id?: string; open: boolean; invalid?: boolean; disabled?: boolean; className?: string; onClick: () => void; onKeyDown?: (e: React.KeyboardEvent) => void
  children: ReactNode; icon: ReactNode; label?: string; controls: string; btnRef: React.RefObject<HTMLButtonElement>; role?: string
}) {
  // Keeps the size / spacing classes the old native control had (e.g. "input h-9 w-auto").
  const cls = className ?? 'input'
  return (
    <button ref={btnRef} id={id} type="button" role={role} aria-haspopup={role === 'combobox' ? 'listbox' : 'dialog'} aria-expanded={open} aria-controls={controls} aria-label={label}
      aria-invalid={invalid || undefined} disabled={disabled} onClick={onClick} onKeyDown={onKeyDown}
      className={`${cls} co-picker flex cursor-pointer items-center justify-between gap-2 text-left disabled:cursor-not-allowed ${open ? 'co-picker-open' : ''}`}>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {icon}
    </button>
  )
}

function SearchBox({ value, onChange, onKeyDown, placeholder = 'Search' }: { value: string; onChange: (v: string) => void; onKeyDown?: (e: React.KeyboardEvent) => void; placeholder?: string }) {
  return (
    <label className="relative mb-1 block">
      <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3" />
      <input autoFocus value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} aria-label={placeholder}
        className="h-9 w-full rounded-xl border border-line bg-muted/50 pl-8 pr-2 text-[13px] text-ink-strong outline-none placeholder:text-ink-3 focus:border-ink-3" />
    </label>
  )
}

// ------------------------------------------------------------------ select

export type Opt = { value: string; label: string; disabled?: boolean; group?: string }

const textOf = (n: ReactNode): string => {
  if (n == null || typeof n === 'boolean') return ''
  if (typeof n === 'string' || typeof n === 'number') return String(n)
  if (Array.isArray(n)) return n.map(textOf).join('')
  if (React.isValidElement(n)) return textOf((n.props as any).children)
  return ''
}

/** Reads <option> / <optgroup> children (also inside fragments and arrays). */
function readOptions(children: ReactNode, group?: string, out: Opt[] = []): Opt[] {
  React.Children.forEach(children, (c) => {
    if (!React.isValidElement(c)) return
    const p: any = c.props
    if (c.type === 'option') { const label = textOf(p.children); out.push({ value: p.value != null ? String(p.value) : label, label, disabled: p.disabled, group }) }
    else if (c.type === 'optgroup') readOptions(p.children, p.label, out)
    else if (c.type === React.Fragment) readOptions(p.children, group, out)
  })
  return out
}

type SelectProps = {
  value?: string | number; onChange?: (e: ChangeEv) => void; onValue?: (v: string) => void
  options?: (string | Opt)[]; children?: ReactNode; placeholder?: string
  id?: string; name?: string; className?: string; disabled?: boolean; invalid?: boolean; required?: boolean
  'aria-label'?: string; 'aria-invalid'?: boolean | 'true' | 'false'; title?: string; searchable?: boolean
}

export function Select(props: SelectProps) {
  const { value: raw, onChange, onValue, options, children, placeholder, id, name, className, disabled, invalid, searchable = true } = props
  const value = raw == null ? '' : String(raw)
  const opts = useMemo<Opt[]>(() => options ? options.map((o) => (typeof o === 'string' ? { value: o, label: o } : o)) : readOptions(children), [options, children])
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const list = useId()
  const pos = useFloating(open, btn, 200)
  useOutside(open, () => setOpen(false), btn as any, menu)
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return t ? opts.filter((o) => o.label.toLowerCase().includes(t)) : opts }, [opts, q])
  useEffect(() => { if (open) { setQ(''); setHi(Math.max(0, opts.findIndex((o) => o.value === value))) } }, [open])
  useEffect(() => { menu.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }) }, [hi, open])
  const current = opts.find((o) => o.value === value)
  const pick = (o: Opt) => { if (o.disabled) return; onChange?.(ev(o.value, name)); onValue?.(o.value); setOpen(false); btn.current?.focus() }
  const onKey = (e: React.KeyboardEvent) => {
    if (!open) { if (['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); setOpen(true) } return }
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btn.current?.focus() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, shown.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[hi]) pick(shown[hi]) }
    else if (e.key === 'Tab') setOpen(false)
  }
  const placeholderOpt = !current && value === '' ? opts.find((o) => o.value === '') : undefined
  let lastGroup: string | undefined
  return (
    <>
      <Trigger id={id} btnRef={btn} open={open} invalid={invalid || props['aria-invalid'] === true || props['aria-invalid'] === 'true'} disabled={disabled} className={className} controls={list}
        label={props['aria-label']} onClick={() => setOpen(!open)} onKeyDown={onKey}
        icon={<ChevronDown aria-hidden className={`h-4 w-4 shrink-0 text-ink-3 transition-transform ${open ? 'rotate-180' : ''}`} />}>
        {current ? current.label : <span className="text-ink-3">{placeholderOpt?.label ?? placeholder ?? 'Choose…'}</span>}
      </Trigger>
      {open && createPortal(
        <div ref={menu} data-co-popover className={MENU} style={pos}>
          {searchable && <SearchBox value={q} onChange={(v) => { setQ(v); setHi(0) }} onKeyDown={onKey} />}
          <ul id={list} role="listbox" aria-label={props['aria-label']} className="max-h-64 overflow-y-auto">
            {shown.length === 0 && <li className="px-3 py-2 text-[13px] text-ink-3">No matches</li>}
            {shown.map((o, i) => {
              const head = o.group && o.group !== lastGroup ? o.group : null
              lastGroup = o.group
              const sel = o.value === value
              return (
                <React.Fragment key={`${o.group ?? ''}-${o.value}-${i}`}>
                  {head && <li role="presentation" className="px-3 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">{head}</li>}
                  <li data-i={i} role="option" aria-selected={sel} aria-disabled={o.disabled || undefined} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(o) }}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-[13px] ${o.disabled ? 'cursor-not-allowed opacity-45' : ''} ${i === hi ? 'bg-muted text-ink-strong' : ''} ${sel ? 'font-medium text-ink-strong' : ''}`}>
                    <span className="truncate">{o.label || <span className="text-ink-3">—</span>}</span>{sel && <Check aria-hidden className="h-3.5 w-3.5 shrink-0" />}
                  </li>
                </React.Fragment>
              )
            })}
          </ul>
        </div>, document.body)}
    </>
  )
}

// ------------------------------------------------------------------ calendar

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad = (n: number) => String(n).padStart(2, '0')
const isoDay = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`
const todayIso = () => { const t = new Date(); return isoDay(t.getFullYear(), t.getMonth(), t.getDate()) }

type DateProps = {
  value?: string; onChange?: (e: ChangeEv) => void; onValue?: (v: string) => void; type?: 'date' | 'month'
  min?: string; max?: string; id?: string; name?: string; className?: string; disabled?: boolean; required?: boolean; placeholder?: string
  'aria-label'?: string; 'aria-invalid'?: boolean | 'true' | 'false'; title?: string
}

export function DateInput(props: DateProps) {
  const { value = '', onChange, onValue, type = 'date', min, max, id, name, className, disabled, required } = props
  const monthMode = type === 'month'
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const dlg = useId()
  const pos = useFloating(open, btn, 296)
  useOutside(open, () => setOpen(false), btn as any, menu)
  const base = value || (max && max < todayIso() ? max : todayIso())
  const [view, setView] = useState({ y: +base.slice(0, 4), m: +base.slice(5, 7) - 1 })
  const [hi, setHi] = useState(value || todayIso())
  const [q, setQ] = useState('')
  useEffect(() => { if (open) { const b = value || base; setView({ y: +b.slice(0, 4), m: +b.slice(5, 7) - 1 }); setHi(b.length === 7 ? `${b}-01` : b); setQ('') } }, [open])
  const okDay = (d: string) => (!min || d >= min) && (!max || d <= max)
  const okMonth = (mm: string) => (!min || mm >= min.slice(0, 7)) && (!max || mm <= max.slice(0, 7))
  const set = (v: string) => { onChange?.(ev(v, name)); onValue?.(v); setOpen(false); btn.current?.focus() }
  const label = value ? (monthMode ? `${MONTHS[+value.slice(5, 7) - 1]} ${value.slice(0, 4)}` : new Date(`${value}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })) : ''

  // Typing a date in the search box ("12 Mar 2026", "2026-03-12", "march") jumps there.
  const jump = (t: string) => {
    setQ(t)
    const s = t.trim().toLowerCase()
    if (!s) return
    const iso = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/)
    const mi = MONTHS.findIndex((n) => n.toLowerCase().startsWith(s.replace(/[^a-z]/g, '').slice(0, 3)) && /[a-z]{3}/.test(s))
    const yr = s.match(/\b(19|20)\d{2}\b/)?.[0]
    const dy = s.match(/^(\d{1,2})\b/)?.[1]
    if (iso) { setView({ y: +iso[1], m: +iso[2] - 1 }); if (iso[3]) setHi(isoDay(+iso[1], +iso[2] - 1, +iso[3])) }
    else if (mi >= 0) { const y = yr ? +yr : view.y; setView({ y, m: mi }); if (dy && !monthMode) setHi(isoDay(y, mi, +dy)) }
    else if (yr) setView((v) => ({ ...v, y: +yr }))
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (!open) { if (['Enter', ' ', 'ArrowDown'].includes(e.key)) { e.preventDefault(); setOpen(true) } return }
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); btn.current?.focus(); return }
    if (monthMode) { if (e.key === 'Enter') { e.preventDefault(); const mm = `${view.y}-${pad(view.m + 1)}`; if (okMonth(mm)) set(mm) } return }
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
    if (step[e.key] && (e.target as HTMLElement).tagName !== 'INPUT') {
      e.preventDefault()
      const d = new Date(`${hi}T00:00:00`); d.setDate(d.getDate() + step[e.key])
      const n = isoDay(d.getFullYear(), d.getMonth(), d.getDate()); setHi(n); setView({ y: d.getFullYear(), m: d.getMonth() })
    } else if (e.key === 'Enter') { e.preventDefault(); if (okDay(hi)) set(hi) }
  }

  const first = new Date(view.y, view.m, 1)
  const lead = (first.getDay() + 6) % 7 // Monday first
  const days = new Date(view.y, view.m + 1, 0).getDate()
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)]
  const nav = (n: number) => setView((v) => (monthMode ? { ...v, y: v.y + n } : { y: v.m + n < 0 ? v.y - 1 : v.m + n > 11 ? v.y + 1 : v.y, m: (v.m + n + 12) % 12 }))
  const navBtn = 'flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-ink-2 hover:bg-muted hover:text-ink-strong'

  return (
    <>
      <Trigger id={id} btnRef={btn} role="button" open={open} disabled={disabled} className={className} controls={dlg} invalid={props['aria-invalid'] === true || props['aria-invalid'] === 'true'}
        label={props['aria-label'] ? `${props['aria-label']}${label ? `: ${label}` : ''}` : undefined} onClick={() => setOpen(!open)} onKeyDown={onKey}
        icon={<Calendar aria-hidden className="h-4 w-4 shrink-0 text-ink-3" />}>
        {label || <span className="text-ink-3">{props.placeholder ?? (monthMode ? 'Choose month' : 'Choose date')}</span>}
      </Trigger>
      {open && createPortal(
        <div ref={menu} data-co-popover id={dlg} role="dialog" aria-label={monthMode ? 'Choose month' : 'Choose date'} className={`${MENU} p-3`} style={pos} onKeyDown={onKey}>
          <SearchBox value={q} onChange={jump} onKeyDown={onKey} placeholder={monthMode ? 'Search: March 2026' : 'Search: 12 Mar 2026'} />
          <div className="mb-2 mt-1 flex items-center justify-between">
            <button type="button" className={navBtn} aria-label={monthMode ? 'Previous year' : 'Previous month'} onClick={() => nav(-1)}><ChevronLeft aria-hidden className="h-4 w-4" /></button>
            <span className="text-[13px] font-semibold text-ink-strong">{monthMode ? view.y : `${MONTHS[view.m]} ${view.y}`}</span>
            <button type="button" className={navBtn} aria-label={monthMode ? 'Next year' : 'Next month'} onClick={() => nav(1)}><ChevronRight aria-hidden className="h-4 w-4" /></button>
          </div>
          {monthMode ? (
            <div className="grid grid-cols-3 gap-1">
              {MONTHS.map((n, i) => {
                const mm = `${view.y}-${pad(i + 1)}`
                const on = value === mm, ok = okMonth(mm)
                return <button key={n} type="button" disabled={!ok} aria-pressed={on} onClick={() => set(mm)}
                  className={`h-10 cursor-pointer rounded-xl text-[13px] disabled:cursor-not-allowed disabled:opacity-35 ${on ? 'bg-primary font-medium text-on-primary' : view.m === i ? 'bg-muted text-ink-strong' : 'hover:bg-muted'}`}>{n.slice(0, 3)}</button>
              })}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-7 text-center text-[11px] text-ink-3">{['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => <span key={d} className="py-1">{d}</span>)}</div>
              <div className="grid grid-cols-7 gap-0.5" role="grid">
                {cells.map((d, i) => {
                  if (!d) return <span key={`e${i}`} />
                  const iso = isoDay(view.y, view.m, d)
                  const on = value === iso, ok = okDay(iso), today = iso === todayIso()
                  return <button key={iso} type="button" disabled={!ok} aria-pressed={on} aria-label={new Date(`${iso}T00:00:00`).toDateString()} onMouseEnter={() => setHi(iso)} onClick={() => set(iso)}
                    className={`tabular relative h-9 cursor-pointer rounded-xl text-[13px] disabled:cursor-not-allowed disabled:opacity-30 ${on ? 'bg-primary font-semibold text-on-primary' : hi === iso ? 'bg-muted text-ink-strong' : 'hover:bg-muted'} ${today && !on ? 'font-semibold text-ink-strong ring-1 ring-inset ring-ink-4' : ''}`}>{d}</button>
                })}
              </div>
            </>
          )}
          <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
            {!required && value ? <button type="button" className="btn-ghost btn-sm" onClick={() => set('')}>Clear</button> : <span />}
            {(() => { const t = monthMode ? todayIso().slice(0, 7) : todayIso(); const ok = monthMode ? okMonth(t) : okDay(t); return ok && <button type="button" className="btn-secondary btn-sm" onClick={() => set(t)}>{monthMode ? 'This month' : 'Today'}</button> })()}
          </div>
        </div>, document.body)}
    </>
  )
}

// ------------------------------------------------------------------ time

type TimeProps = { value?: string; onChange?: (e: ChangeEv) => void; onValue?: (v: string) => void; id?: string; name?: string; className?: string; disabled?: boolean; required?: boolean; 'aria-label'?: string; step?: number }

export function TimeInput(props: TimeProps) {
  const { value = '', onChange, onValue, id, name, className, disabled } = props
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [hi, setHi] = useState(0)
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const list = useId()
  const pos = useFloating(open, btn, 180)
  useOutside(open, () => setOpen(false), btn as any, menu)
  const slots = useMemo(() => Array.from({ length: 96 }, (_, i) => `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`), [])
  // Anything typed that reads as a time ("7", "730", "7:5", "19:45") is offered first.
  const typed = (() => { const m = q.trim().match(/^(\d{1,2})(?::?(\d{1,2}))?$/); if (!m) return null; const h = +m[1], mi = +(m[2] ?? 0); return h < 24 && mi < 60 ? `${pad(h)}:${pad(mi)}` : null })()
  const shown = useMemo(() => { const r = q ? slots.filter((s) => s.startsWith(typed?.slice(0, q.includes(':') ? 4 : 2) ?? q)) : slots; return typed && !r.includes(typed) ? [typed, ...r] : r }, [q])
  useEffect(() => { if (open) { setQ(''); setHi(Math.max(0, slots.findIndex((s) => s >= (value || '08:00')))) } }, [open])
  useEffect(() => { menu.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }) }, [hi, open])
  const set = (v: string) => { onChange?.(ev(v, name)); onValue?.(v); setOpen(false); btn.current?.focus() }
  const onKey = (e: React.KeyboardEvent) => {
    if (!open) { if (['Enter', ' ', 'ArrowDown'].includes(e.key)) { e.preventDefault(); setOpen(true) } return }
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, shown.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[hi]) set(shown[hi]) }
  }
  return (
    <>
      <Trigger id={id} btnRef={btn} open={open} disabled={disabled} className={className} controls={list} label={props['aria-label']} onClick={() => setOpen(!open)} onKeyDown={onKey}
        icon={<Clock aria-hidden className="h-4 w-4 shrink-0 text-ink-3" />}>
        {value ? <span className="tabular">{value.slice(0, 5)}</span> : <span className="text-ink-3">Choose time</span>}
      </Trigger>
      {open && createPortal(
        <div ref={menu} data-co-popover className={MENU} style={pos}>
          <SearchBox value={q} onChange={(v) => { setQ(v); setHi(0) }} onKeyDown={onKey} placeholder="Type a time, e.g. 14:35" />
          <ul id={list} role="listbox" className="max-h-60 overflow-y-auto">
            {shown.map((s, i) => (
              <li key={s} data-i={i} role="option" aria-selected={s === value} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); set(s) }}
                className={`tabular flex cursor-pointer items-center justify-between rounded-xl px-3 py-1.5 text-[13px] ${i === hi ? 'bg-muted text-ink-strong' : ''} ${s === value ? 'font-medium text-ink-strong' : ''}`}>
                {s}{s === value && <Check aria-hidden className="h-3.5 w-3.5" />}
              </li>
            ))}
          </ul>
          {!props.required && value && <div className="mt-1 border-t border-line pt-1"><button type="button" className="btn-ghost btn-sm w-full" onClick={() => set('')}>Clear</button></div>}
        </div>, document.body)}
    </>
  )
}

/** Date typed and shown as dd/mm/yyyy; the value stays ISO (yyyy-mm-dd). Invalid text is kept
 *  while typing and marked; onValue gets the ISO date (or '' when cleared). */
export function DmyInput({ value, onValue, id, className = 'input', disabled }: { value?: string | null; onValue: (iso: string) => void; id?: string; className?: string; disabled?: boolean }) {
  const toText = (iso?: string | null) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : '' }
  const [text, setText] = useState(toText(value))
  const [bad, setBad] = useState(false)
  useEffect(() => { setText(toText(value)); setBad(false) }, [value])
  const commit = (t: string) => {
    if (!t.trim()) { setBad(false); onValue(''); return }
    const iso = parseDmy(t)
    setBad(!iso)
    if (iso) onValue(iso)
  }
  return <input id={id} className={`${className} tabular ${bad ? 'border-error/60' : ''}`} inputMode="numeric" placeholder="dd/mm/yyyy" disabled={disabled} value={text}
    aria-invalid={bad || undefined} title={bad ? 'Use dd/mm/yyyy' : undefined}
    onChange={(e) => { setText(e.target.value); if (parseDmy(e.target.value)) commit(e.target.value) }} onBlur={(e) => commit(e.target.value)} />
}
