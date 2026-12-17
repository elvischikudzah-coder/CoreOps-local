// Receipt hub (employee) and receipt gallery (Finance).
//
// Every receipt uploaded is kept on the server and read in the background (OpenCV enhancement,
// then Tesseract). Clear receipts get their draft claim filled in; unclear
// ones say why. Only a person's confirmation gives the green tick. Reviewed receipts are listed
// side by side (or by date) and can be opened and edited. Uploads continue while you browse.
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, CloudOff, ExternalLink, FileText, ImageIcon, LayoutGrid, List, Lock, Monitor, ScanText, Search, ShieldCheck, Smartphone, Sparkles, Upload, UserCheck } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { useOutbox, useSending } from '@/shared/lib/outbox'
import { Badge, Card, DataTable, Drawer, EmptyState, Field, Notice, PageHeader, Spinner, StatusBadge, useApi, useSnack } from '@/shared/components/ui'
import { DateInput, Select } from '@/shared/components/pickers'
import { CategoryPicker } from '@/shared/components/category'
import { UserAvatar } from '@/shared/components/avatar'
import { ChangedValues, DuplicateCompare, ReceiptPanel, ReceiptPreview, ExpenseDrawer } from '@/features/common/shared'
import { dateTime, money, todayISO } from '@/shared/lib/format'
import { useCan } from '@/app/session'
import { addReceipts, readsOnThisDevice } from './device-reading'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// ------------------------------------------------------------------ pieces

/** Flagged as a possible duplicate of another receipt. */
const isDuplicate = (r: any) => !!r.duplicate_of || r.status === 'Flagged'
/** Added by someone other than the person whose receipt it is. */
const onBehalf = (r: any) => !!r.uploaded_by && r.uploaded_by !== r.user_id
const onBehalfText = (r: any) => `Uploaded by ${r.uploaded_by_name ?? 'a colleague'} on behalf of ${r.owner_name ?? r.employee ?? 'the employee'}`

const thumb = (r: any) => r.has_crop && r.ocr_id ? `/api/ocr/receipts/${r.ocr_id}/crop` : `/api/receipts/${r.id}/file${r.has_enhanced ? '?version=enhanced' : ''}`

/** "Approved by Herbert", or that only the automatic approval stands so far. */
const approvedText = (r: any) => (r.approved_by ? `Approved by ${r.approved_by}` : 'Approved automatically')

function CheckedBadge({ r }: { r: any }) {
  if (r.approved) return <Badge tone="success" icon={CheckCircle2}>{approvedText(r)}</Badge>
  if (r.stage === 'reading') return <Badge tone="blue"><span className="inline-flex items-center gap-1"><Spinner label="Reading" />Reading…</span></Badge>
  if (r.stage === 'review') return r.reasons?.length ? <Badge tone="warning" icon={AlertTriangle}>Needs review</Badge> : <Badge tone="blue" icon={Sparkles}>Filled in — confirm</Badge>
  if (r.expense_status && r.expense_status !== 'Draft') return <StatusBadge status={r.expense_status} />
  return <Badge tone="success" icon={UserCheck}>Reviewed</Badge>
}

/** Reading progress of one receipt: a bar with the percentage and the current step. */
function ReadProgress({ r, compact }: { r: any; compact?: boolean }) {
  const pct = r.progress?.percent ?? 0
  return (
    <div className={compact ? '' : 'w-full max-w-sm'} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Reading the receipt">
      <div className={`overflow-hidden rounded-full bg-muted ${compact ? 'h-1.5' : 'h-2'}`}>
        <div className="h-full rounded-full bg-primary transition-[width] duration-700" style={{ width: `${Math.max(pct, 3)}%` }} />
      </div>
      <div className={`mt-1 flex justify-between gap-2 text-ink-2 ${compact ? 'text-[10.5px]' : 'text-xs'}`}>
        <span className="truncate">{r.progress?.step ?? 'Reading'}</span><span className="tabular">{pct}%</span>
      </div>
    </div>
  )
}

/**
 * One receipt in its frame: the same bordered card for every receipt. The whole receipt is shown
 * inside a fixed photo area (scaled to fit, never cropped or spilling out), whatever its size or
 * shape; name and amount sit on one line each underneath.
 */
function Thumb({ r, onOpen, who, selected }: { r: any; onOpen: () => void; who?: boolean; selected?: boolean }) {
  const pdf = r.mime === 'application/pdf'
  const amount = r.amount ?? r.read_total
  const cur = r.currency ?? r.read_currency
  return (
    <button type="button" onClick={onOpen} aria-current={selected || undefined}
      className={`co-receipt-frame group flex w-full min-w-0 flex-col overflow-hidden rounded-2xl border bg-surface p-2 text-left transition ${selected ? 'border-primary ring-2 ring-primary/25' : 'border-line hover:border-primary/40 hover:shadow-pop'}`}>
      <span className="relative block h-60 w-full shrink-0 overflow-hidden rounded-xl bg-[linear-gradient(160deg,rgb(var(--c-bg)),rgb(var(--c-muted)))]">
        {pdf ? <span className="flex h-full items-center justify-center text-ink-3"><FileText aria-hidden className="h-8 w-8" /></span>
          : <img src={thumb(r)} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-contain p-1.5 drop-shadow-sm transition duration-300 group-hover:scale-[1.03]" />}
        {(r.check_values || isDuplicate(r) || onBehalf(r)) && (
          <span className="absolute bottom-1.5 left-1.5 right-1.5 flex flex-wrap gap-1">
            {isDuplicate(r) && <span title={r.duplicate_reason ?? 'It matches another receipt'} className="inline-flex items-center gap-1 rounded-full bg-warning px-2 py-0.5 text-[11px] font-medium text-white shadow"><AlertTriangle aria-hidden className="h-3 w-3" />Possible duplicate</span>}
            {r.check_values && <span title="The saved values don’t match the receipt" className="inline-flex items-center gap-1 rounded-full bg-error px-2 py-0.5 text-[11px] font-medium text-white shadow"><AlertTriangle aria-hidden className="h-3 w-3" />Check values</span>}
            {onBehalf(r) && <span title={onBehalfText(r)} className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-ink-strong/80 px-2 py-0.5 text-[11px] font-medium text-white shadow"><UserCheck aria-hidden className="h-3 w-3 shrink-0" /><span className="truncate">By {r.uploaded_by_name ?? 'a colleague'}</span></span>}
          </span>
        )}
        {r.source === 'desktop' && (
          <span title="Uploaded and read in the Vantora Windows app" className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full border border-white/70 bg-surface/90 px-1.5 py-0.5 text-[10.5px] font-medium text-primary shadow backdrop-blur">
            <Monitor aria-hidden className="h-3 w-3" />Windows
          </span>
        )}
        {r.source === 'mobile' && (
          <span title="Uploaded from the Vantora mobile app" className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full border border-white/70 bg-surface/90 px-1.5 py-0.5 text-[10.5px] font-medium text-primary shadow backdrop-blur">
            <Smartphone aria-hidden className="h-3 w-3" />Mobile
          </span>
        )}
        <span className="absolute right-1.5 top-1.5">
          {r.stage === 'done' ? r.approved
            ? <span title={`${approvedText(r)}. It can't be changed.`} className="flex h-6 items-center gap-1 rounded-full bg-success px-2 text-[11px] font-medium text-white shadow"><Lock aria-hidden className="h-3 w-3" />Approved</span>
            : <span title="Reviewed" className="flex h-6 w-6 items-center justify-center rounded-full bg-success text-white shadow"><CheckCircle2 aria-hidden className="h-4 w-4" /></span>
            : r.stage === 'reading' ? <span className="flex h-6 w-6 items-center justify-center rounded-full bg-surface shadow"><Spinner label="Reading" /></span>
              : r.reasons?.length ? <span title="Needs review" className="flex h-6 w-6 items-center justify-center rounded-full bg-warning text-white shadow"><AlertTriangle aria-hidden className="h-3.5 w-3.5" /></span>
                : <span title="Filled in — confirm" className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-white shadow"><Sparkles aria-hidden className="h-3.5 w-3.5" /></span>}
        </span>
      </span>
      <span className="mt-2 block h-[38px] min-w-0 px-0.5">
        {r.stage === 'reading' ? <ReadProgress r={r} compact /> : <>
          <span className="block truncate text-[13px] font-medium leading-5 text-ink-strong">{r.merchant ?? r.read_shop ?? r.original_name}</span>
          <span className="block truncate text-xs leading-[18px] text-ink-2">{amount != null ? money(amount, cur ?? 'USD') : '—'}{who && r.employee ? ` · ${r.employee}` : !who && r.mine === false ? ` · for ${r.owner_name}` : !who && r.uploaded_by_name ? ` · added by ${r.uploaded_by_name}` : ''}</span></>}
      </span>
    </button>
  )
}

/** Receipts kept on this device until they're read (Windows app) and sent; they survive closing the app. */
function useWaitingReceipts() {
  const out = useOutbox()
  return useMemo(() => out.filter((i) => i.method === 'POST' && i.path === '/api/receipts' && i.form).flatMap((i) =>
    i.form!.filter((p) => typeof p.value !== 'string').map((p, n) => ({ id: `${i.key}-${n}`, file: p.value as Blob, name: p.filename ?? 'Receipt', error: i.error, hold: !!i.hold }))), [out])
}

function WaitingThumb({ file, name, refused, hold }: { file: Blob; name: string; refused?: string; hold?: boolean }) {
  const sending = useSending()
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => { const u = URL.createObjectURL(file); setUrl(u); return () => URL.revokeObjectURL(u) }, [file])
  const pdf = file.type === 'application/pdf'
  return (
    <div className={`co-receipt-frame flex w-full min-w-0 flex-col overflow-hidden rounded-2xl border border-dashed bg-surface p-2 ${refused ? 'border-error/60' : hold || sending ? 'border-primary/50' : 'border-warning/60'}`}
      title={refused ? `Not accepted: ${refused}` : 'Kept on this device until it’s sent — closing Vantora doesn’t lose it'}>
      <span className="relative block h-60 w-full shrink-0 overflow-hidden rounded-xl bg-[linear-gradient(160deg,rgb(var(--c-bg)),rgb(var(--c-muted)))]">
        {pdf || !url ? <span className="flex h-full items-center justify-center text-ink-3"><FileText aria-hidden className="h-8 w-8" /></span>
          : <img src={url} alt="" className="absolute inset-0 h-full w-full object-contain p-1.5 opacity-80" />}
        <span className={`absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full border border-white/70 bg-surface/90 px-1.5 py-0.5 text-[10.5px] font-medium shadow backdrop-blur ${refused ? 'text-error' : hold || sending ? 'text-primary' : 'text-warning'}`}>
          {refused ? <><CloudOff aria-hidden className="h-3 w-3" />Not accepted</>
            : hold ? <><Spinner label="Reading" />Reading on this PC</>
              : sending ? <><Spinner label="Sending" />Sending</>
                : <><CloudOff aria-hidden className="h-3 w-3" />Waiting to send</>}
        </span>
      </span>
      <span className="mt-2 block h-[38px] min-w-0 px-0.5">
        <span className="block truncate text-[13px] font-medium leading-5 text-ink-strong">{name}</span>
        <span className="block truncate text-xs leading-[18px] text-ink-2">{refused ?? (hold ? 'Then it’s sent' : sending ? 'Read once it’s sent' : 'Sent when Vantora can be reached')}</span>
      </span>
    </div>
  )
}

/** Year → month → day, newest first (by the date on the receipt when known, else the upload date). */
function Gallery({ items, onOpen, who }: { items: any[]; onOpen: (r: any) => void; who?: boolean }) {
  const groups = useMemo(() => {
    const y: Record<string, Record<string, Record<string, any[]>>> = {}
    for (const r of items) {
      const d = (r.expense_date ?? r.read_date ?? r.created_at).slice(0, 10)
      const [yy, mm] = d.split('-')
      ;((y[yy] ??= {})[mm] ??= {})[d] ??= []
      y[yy][mm][d].push(r)
    }
    return y
  }, [items])
  const desc = (o: object) => Object.keys(o).sort().reverse()
  return (
    <div className="space-y-6">
      {desc(groups).map((yy) => (
        <section key={yy}>
          <h3 className="mb-3 text-lg font-semibold text-ink-strong">{yy}</h3>
          <div className="space-y-4">
            {desc(groups[yy]).map((mm) => (
              <div key={mm} className="card p-5">
                <h4 className="mb-1 font-medium text-ink-strong">{MONTHS[Number(mm) - 1]}</h4>
                {desc(groups[yy][mm]).map((d) => {
                  const day = new Date(d + 'T00:00:00')
                  const list = groups[yy][mm][d]
                  return (
                    <div key={d} className="mt-3">
                      <p className="mb-2 text-xs font-medium text-ink-2">{DAYS[day.getDay()]} {day.getDate()} {MONTHS[day.getMonth()].slice(0, 3)} · {list.length}</p>
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-4">
                        {list.map((r) => <Thumb key={r.id} r={r} onOpen={() => onOpen(r)} who={who} />)}
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

/** Open one reviewed receipt: see it beside its details and change them until the claim is submitted. */
function ReviewDrawer({ r, onClose, list = [], go }: { r: any | null; onClose: () => void; list?: any[]; go?: (r: any) => void }) {
  const can = useCan()
  const form = useReceiptForm(r, onClose)
  const step = useStep(go ? list : [], r, go ?? (() => {}))
  if (!r) return null
  // A withdrawn or rejected claim opens again for correcting; one with Finance stays locked.
  const locked = r.approved || (!!r.expense_status && !['Draft', 'Cancelled', 'Rejected'].includes(r.expense_status))
  return (
    <Drawer open onClose={onClose} title={r.merchant ?? r.read_shop ?? r.original_name} subtitle={<div className="flex flex-wrap items-center gap-2"><CheckedBadge r={r} />{r.expense && <Badge>{r.expense}</Badge>}<span className="ml-auto"><StepNav step={step} go={go ?? (() => {})} /></span></div>}
      aside={<div key={r.id} className="co-flyout flex h-full flex-col" {...step.swipe}><ReceiptImage r={r} /></div>}
      footer={locked ? <button className="btn-primary" onClick={onClose}>Done</button> : <>
        <button className="btn-secondary" disabled={form.busy} onClick={() => form.save(false)}>Save changes</button>
        <button className="btn-primary" disabled={form.busy || !can('emp.expenses', 'submit')} onClick={() => form.save(true)}>Save and submit claim</button>
      </>}>
      <div className="space-y-5">
        {r.approved ? <Notice tone="success"><b>{approvedText(r)}.</b> This receipt is final and can’t be edited.</Notice>
          : locked ? <Notice>This claim was submitted ({r.expense_status}), so it can’t be edited here. Withdraw it from Receipts to change it.</Notice>
          : r.expense_status === 'Rejected' ? <Notice tone="warning"><b>Finance rejected this claim.</b> Correct the details and submit it again.</Notice>
          : r.expense_status === 'Cancelled' && <Notice>You withdrew this claim. Correct the details and submit it again.</Notice>}
        <ChangedValues r={r} />
        {onBehalf(r) && <Notice tone="blue"><b>{onBehalfText(r)}.</b> It counts as {r.owner_name}’s petty cash.</Notice>}
        {isDuplicate(r) && <Notice tone="warning"><b>Possible duplicate.</b> It looks like a receipt that was already uploaded. Finance will check it.</Notice>}
        <DetailsFields form={form} locked={locked} />
        <p className="text-xs text-ink-3">{r.original_name} · uploaded {dateTime(r.created_at)}</p>
      </div>
    </Drawer>
  )
}

// ------------------------------------------------------------------ employee: review receipts

/** The details form for one receipt (shared by the review page and the edit drawer). */
function useReceiptForm(r: any | null, onSaved: () => void) {
  const qc = useQueryClient()
  const snack = useSnack()
  const [f, setF] = useState<any>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!r) return
    setErrors({})
    setF({
      merchant: r.merchant ?? r.read_shop ?? '',
      expense_date: r.expense_date ?? (r.read_date && r.read_date <= todayISO() ? r.read_date : todayISO()),
      category: r.category ?? r.read_category ?? '',
      amount: r.amount ?? r.read_total ?? '',
      currency: r.currency ?? r.read_currency ?? 'USD',
      tax: r.tax ?? '',
      description: r.description ?? '',
    })
  }, [r?.id, r?.stage])
  const set = (k: string, v: string) => setF((x: any) => ({ ...x, [k]: v }))
  const save = async (submit: boolean) => {
    if (!r) return
    const e: Record<string, string> = {}
    if (!String(f.merchant ?? '').trim()) e.merchant = 'Enter the shop name.'
    if (!f.expense_date) e.expense_date = 'Choose the date on the receipt.'
    if (!f.category) e.category = 'Choose a category.'
    if (!(parseFloat(f.amount) > 0)) e.amount = 'Enter an amount above zero.'
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true)
    try {
      const res = await api<any>(`/api/receipts/${r.id}/review`, { body: { ...f, amount: parseFloat(f.amount), tax: f.tax ? parseFloat(f.tax) : null, submit } })
      snack({ tone: 'success', message: res.message })
      await qc.invalidateQueries()
      onSaved()
    } catch (err) {
      snack({ tone: 'error', message: (err as Error).message })
    } finally { setBusy(false) }
  }
  return { f, set, errors, busy, save }
}

function DetailsFields({ form, locked }: { form: ReturnType<typeof useReceiptForm>; locked?: boolean }) {
  const { data: opts } = useApi<any>('/api/options')
  const { f, set, errors } = form
  return (
    <fieldset disabled={locked} className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Shop" required error={errors.merchant} className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.merchant ?? ''} onChange={(e) => set('merchant', e.target.value)} />}</Field>
      <Field label="Date on receipt" required error={errors.expense_date}>{(id) => <DateInput id={id} max={todayISO()} className="input" value={f.expense_date ?? ''} onChange={(e) => set('expense_date', e.target.value)} />}</Field>
      <Field label="Category" required error={errors.category}>{(id) => <CategoryPicker id={id} value={f.category ?? ''} onChange={(c) => set('category', c)} invalid={!!errors.category} />}</Field>
      <Field label="Total" required error={errors.amount}>{(id) => <input id={id} inputMode="decimal" className="input tabular" value={f.amount ?? ''} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} placeholder="0.00" />}</Field>
      <Field label="Currency" required hint="As printed on the receipt (ZiG = ZWG).">{(id) => <Select id={id} className="input" value={f.currency ?? 'USD'} onChange={(e) => set('currency', e.target.value)}>{(opts?.currencies ?? ['USD', 'ZWG', 'ZAR']).map((c: string) => <option key={c}>{c}</option>)}</Select>}</Field>
      <Field label="Tax / VAT">{(id) => <input id={id} inputMode="decimal" className="input tabular" value={f.tax ?? ''} onChange={(e) => set('tax', e.target.value.replace(/[^\d.]/g, ''))} />}</Field>
      <Field label="Purpose" className="sm:col-span-2">{(id) => <textarea id={id} className="input h-20 py-2" value={f.description ?? ''} onChange={(e) => set('description', e.target.value)} />}</Field>
    </fieldset>
  )
}

/** The receipt image: the clean (enhanced) copy Vantora made, or the photo as uploaded. */
function ReceiptImage({ r }: { r: any }) {
  const [orig, setOrig] = useState(false)
  useEffect(() => setOrig(false), [r.id])
  if (r.mime === 'application/pdf' && !r.has_crop) return <ReceiptPreview id={r.id} mime={r.mime} />
  const enhanced = !!(r.has_crop || r.has_enhanced)
  const src = orig || !enhanced ? `/api/receipts/${r.id}/file` : thumb(r)
  return (
    <div className="space-y-3">
      {enhanced && (
        <div role="tablist" aria-label="Copy" className="seg">
          <button role="tab" aria-selected={!orig} onClick={() => setOrig(false)}>Enhanced</button>
          <button role="tab" aria-selected={orig} onClick={() => setOrig(true)}>Original</button>
        </div>
      )}
      <a href={src} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-2xl border border-line bg-white">
        <img src={src} alt="Receipt" className="mx-auto max-h-[560px] w-auto object-contain" />
      </a>
    </div>
  )
}

/** Review receipts (/ocr): add receipts, then check each one — receipt on the left, details on the
 *  right, like New receipt. Receipts to check sit side by side above; confirming one moves to the next. */
export function ReceiptHub() {
  const qc = useQueryClient()
  const snack = useSnack()
  const can = useCan()
  const [drag, setDrag] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const { data, isLoading } = useApi<any>('/api/receipts', { refetchInterval: 2000 })
  const items: any[] = data?.items ?? []
  const queue = items.filter((r) => r.stage !== 'done')
  const waiting = useWaitingReceipts()
  const current = queue.find((r) => r.id === sel) ?? queue.find((r) => r.stage === 'review') ?? queue[0] ?? null
  const next = () => {
    const rest = queue.filter((r) => r.id !== current?.id && r.stage === 'review')
    setSel(rest[0]?.id ?? null)
  }
  const form = useReceiptForm(current?.stage === 'review' ? current : null, next)
  const { data: people } = useApi<any>(can('emp.receipts', 'create') ? '/api/receipts/colleagues' : null)
  const [forWho, setForWho] = useState('')
  const colleague = (people?.items ?? []).find((p: any) => p.id === forWho)
  const pick = (list: FileList | File[]) => {
    const files = Array.from(list)
    if (!files.length) return
    const n = files.length
    snack({ tone: 'success', message: `${n} receipt${n > 1 ? 's' : ''} added${colleague ? ` for ${colleague.name}` : ''} — ${readsOnThisDevice() ? 'reading and sending' : 'sending'} ${n > 1 ? 'them' : 'it'} now. Closing Vantora won’t lose ${n > 1 ? 'them' : 'it'}.` })
    void addReceipts(files, forWho || undefined).then(() => qc.invalidateQueries({ queryKey: ['/api/receipts'] }))
  }
  const drop = {
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setDrag(true) },
    onDragLeave: () => setDrag(false),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files) },
  }
  const input = <input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" className="sr-only" disabled={!can('emp.receipts', 'create')} onChange={(e) => { if (e.target.files) pick(e.target.files); e.target.value = '' }} />

  return (
    <>
      <PageHeader title="Review receipts" description="Add receipts — they’re read for you in the background. Check each one against the photo, then confirm it." />

      {(people?.items ?? []).length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <label htmlFor="receipts-for" className="text-[13px] font-medium text-ink-strong">Whose receipts are you adding?</label>
          <Select id="receipts-for" className="input h-9 w-64" value={forWho} onChange={(e) => setForWho(e.target.value)}>
            <option value="">Mine</option>
            {people.items.map((p: any) => <option key={p.id} value={p.id}>{p.name}{p.department ? ` · ${p.department}` : ''}</option>)}
          </Select>
          {colleague && <span className="text-[13px] text-ink-2">They count as {colleague.name}’s petty cash. {colleague.name.split(' ')[0]} is told you added them.</span>}
        </div>
      )}
      {/* Receipts to check, side by side; the first tile adds more. */}
      <div className="-mx-1 mb-6 flex gap-3 overflow-x-auto px-1 pb-2 pt-1">
        <label {...drop} className={`flex h-auto w-40 shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed text-center text-xs transition-colors ${drag ? 'border-primary bg-primary-tint' : 'border-line hover:border-primary hover:bg-primary-tint'}`}>
          <Upload aria-hidden className="h-5 w-5 text-primary" />
          <span className="font-medium text-ink-strong">Add receipts</span>
          {input}
        </label>
        {waiting.map((w) => (
          <div key={w.id} className="w-40 shrink-0"><WaitingThumb file={w.file} name={w.name} refused={w.error} hold={w.hold} /></div>
        ))}
        {queue.map((r) => (
          <div key={r.id} className="w-40 shrink-0">
            <Thumb r={r} selected={current?.id === r.id} onOpen={() => setSel(r.id)} />
          </div>
        ))}
      </div>

      {isLoading ? <div className="card flex justify-center py-12"><Spinner /></div> : !current ? (
        <label {...drop} className={`card flex cursor-pointer flex-col items-center justify-center gap-2 px-6 py-14 text-center transition-colors ${drag ? 'border-primary bg-primary-tint' : 'hover:border-primary hover:bg-primary-tint'}`}>
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-tint text-primary-medium"><CheckCircle2 aria-hidden className="h-5 w-5" /></span>
          <span className="font-medium text-ink-strong">{items.length ? 'All receipts are reviewed' : 'Drop receipts here or choose files'}</span>
          <span className="text-xs text-ink-2">{items.length ? 'Add more, or see them in Extracted receipts.' : 'As many as you like · JPEG, PNG or PDF up to 10 MB each'}</span>
          {input}
        </label>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Card title="Receipt evidence" description={current.original_name}>
            <ReceiptImage r={current} />
          </Card>
          <form onSubmit={(e: FormEvent) => { e.preventDefault(); form.save(false) }} noValidate>
            <Card title="Receipt details">
              {current.stage === 'reading' ? (
                <div className="flex flex-col items-center gap-4 py-16 text-center text-ink-2"><ReadProgress r={current} /><p>Reading this receipt… the details appear here as soon as it’s done.</p></div>
              ) : (
                <>
                  {current.reasons?.length > 0
                    ? <div className="mb-5"><Notice tone="warning"><b>Please check:</b> {current.reasons.join(' · ')}</Notice></div>
                    : <div className="mb-5"><Notice tone="blue">Vantora read this receipt and filled in the details. Check them against the photo, then confirm.</Notice></div>}
                  <DetailsFields form={form} />
                  <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
                    <button type="button" className="btn-ghost" onClick={next}>Skip</button>
                    <button type="submit" className="btn-secondary" disabled={form.busy}><CheckCircle2 aria-hidden className="h-4 w-4" />Confirm</button>
                    <button type="button" className="btn-primary" disabled={form.busy || !can('emp.expenses', 'submit')} onClick={() => form.save(true)}>Confirm and submit claim</button>
                  </div>
                </>
              )}
            </Card>
          </form>
        </div>
      )}
    </>
  )
}

/** Extracted receipts (/ocr/receipts): every reviewed receipt side by side; open one to see or edit it. */
export function ExtractedReceipts() {
  const [open, setOpen] = useState<any>(null)
  const [q, setQ] = useState('')
  const [byDate, setByDate] = useState(false)
  const { data, isLoading } = useApi<any>('/api/receipts')
  // My own receipts, including ones a colleague added for me; those I added for colleagues are
  // under Colleagues' receipts.
  const items: any[] = (data?.items ?? []).filter((r: any) => r.stage === 'done' && r.mine !== false && (!q ||`${r.merchant ?? ''} ${r.original_name} ${r.expense ?? ''} ${r.category ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  const current = open ? (data?.items ?? []).find((r: any) => r.id === open.id) ?? open : null
  return (
    <>
      <PageHeader title="Extracted receipts" description="Receipts you’ve reviewed. Open one to see it or change its details."
        actions={<>
          <label className="relative"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" /><input className="input h-9 w-52 pl-9" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <div role="tablist" aria-label="Arrange" className="seg">
            <button role="tab" aria-selected={!byDate} className="inline-flex items-center gap-2" onClick={() => setByDate(false)}><LayoutGrid aria-hidden className="h-4 w-4" />Side by side</button>
            <button role="tab" aria-selected={byDate} className="inline-flex items-center gap-2" onClick={() => setByDate(true)}><CalendarDays aria-hidden className="h-4 w-4" />By date</button>
          </div>
        </>} />
      {isLoading ? <div className="card flex justify-center py-12"><Spinner /></div>
        : !items.length ? <div className="card"><EmptyState title={q ? 'Nothing matches' : 'No reviewed receipts yet'} text="Receipts appear here once you confirm them in Review receipts." /></div>
          : byDate ? <Gallery items={items} onOpen={setOpen} />
            : <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-4">{items.map((r) => <Thumb key={r.id} r={r} onOpen={() => setOpen(r)} />)}</div>}
      <ReviewDrawer r={current} onClose={() => setOpen(null)} list={items} go={setOpen} />
    </>
  )
}

/**
 * Colleagues' receipts (/ocr/colleagues): receipts I added for colleagues, by colleague. They are
 * the colleague's own receipts (in their portal too); here I follow which ones were approved.
 */
export function ColleagueReceipts() {
  const [open, setOpen] = useState<any>(null)
  const [show, setShow] = useState<'approved' | 'waiting' | 'all'>('approved')
  const [q, setQ] = useState('')
  const { data, isLoading } = useApi<any>('/api/receipts')
  const mine: any[] = (data?.items ?? []).filter((r: any) => r.mine === false)
  const items = mine.filter((r) => (show === 'all' || (show === 'approved') === !!r.approved)
    && (!q || `${r.owner_name ?? ''} ${r.merchant ?? r.read_shop ?? ''} ${r.original_name} ${r.expense ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  const people = useMemo(() => {
    const m = new Map<string, { name: string; items: any[] }>()
    for (const r of items) {
      const k = r.user_id ?? r.owner_name
      if (!m.has(k)) m.set(k, { name: r.owner_name ?? 'Colleague', items: [] })
      m.get(k)!.items.push(r)
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [items])
  const count = (f: (r: any) => boolean) => mine.filter(f).length
  const current = open ? mine.find((r) => r.id === open.id) ?? open : null
  return (
    <>
      <PageHeader title="Colleagues’ receipts" description="Receipts you added for colleagues. They are in each colleague’s own receipts too; here you can see which were approved and by whom."
        actions={<>
          <label className="relative"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" /><input className="input h-9 w-52 pl-9" placeholder="Search colleague or shop" value={q} onChange={(e) => setQ(e.target.value)} /></label>
          <div role="tablist" aria-label="Show" className="seg">
            <button role="tab" aria-selected={show === 'approved'} onClick={() => setShow('approved')}>Approved ({count((r) => !!r.approved)})</button>
            <button role="tab" aria-selected={show === 'waiting'} onClick={() => setShow('waiting')}>Not approved yet ({count((r) => !r.approved)})</button>
            <button role="tab" aria-selected={show === 'all'} onClick={() => setShow('all')}>All ({mine.length})</button>
          </div>
        </>} />
      {isLoading ? <div className="card flex justify-center py-12"><Spinner /></div>
        : !people.length ? <div className="card"><EmptyState title={q ? 'Nothing matches' : show === 'approved' ? 'No approved receipts yet' : 'No receipts here'}
            text={mine.length ? 'Try another tab above.' : 'In Add and check receipts, choose a colleague under “Whose receipts are you adding?”, then add their receipts.'} /></div>
          : <div className="space-y-6">{people.map((p) => (
              <section key={p.name} aria-label={p.name}>
                <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold text-ink-strong"><UserAvatar name={p.name} size={28} />{p.name}<span className="text-[13px] font-normal text-ink-2">· {p.items.length} receipt{p.items.length === 1 ? '' : 's'}</span></h2>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-4">{p.items.map((r) => <Thumb key={r.id} r={r} onOpen={() => setOpen(r)} />)}</div>
              </section>
            ))}</div>}
      <ReviewDrawer r={current} onClose={() => setOpen(null)} list={items} go={setOpen} />
    </>
  )
}


// ------------------------------------------------------------------ previous / next receipt

/** Step through the receipts in view from an open receipt: buttons, ← → keys, or a sideways swipe. */
function useStep(list: any[], current: any | null, go: (r: any) => void) {
  const i = current ? list.findIndex((r) => r.id === current.id) : -1
  const prev = i > 0 ? list[i - 1] : null
  const next = i >= 0 && i < list.length - 1 ? list[i + 1] : null
  useEffect(() => {
    if (!current) return
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable)) return
      if (e.key === 'ArrowLeft' && prev) { e.preventDefault(); go(prev) }
      if (e.key === 'ArrowRight' && next) { e.preventDefault(); go(next) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [current?.id, prev?.id, next?.id])
  // Swipe (touch or touchpad drag) anywhere in the drawer.
  const start = useRef<{ x: number; y: number } | null>(null)
  const swipe = {
    onPointerDown: (e: React.PointerEvent) => { if (e.pointerType !== 'mouse') start.current = { x: e.clientX, y: e.clientY } },
    onPointerUp: (e: React.PointerEvent) => {
      const s0 = start.current; start.current = null
      if (!s0) return
      const dx = e.clientX - s0.x, dy = e.clientY - s0.y
      if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) { if (dx < 0 && next) go(next); if (dx > 0 && prev) go(prev) }
    },
  }
  return { i, total: list.length, prev, next, swipe }
}

function StepNav({ step, go }: { step: ReturnType<typeof useStep>; go: (r: any) => void }) {
  if (step.total < 2 || step.i < 0) return null
  const btn = 'flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-line bg-surface text-ink-body transition hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-40'
  return (
    <span className="inline-flex items-center gap-1.5">
      <button type="button" className={btn} disabled={!step.prev} onClick={() => step.prev && go(step.prev)} aria-label="Previous receipt" title="Previous receipt (←)"><ChevronLeft aria-hidden className="h-4 w-4" /></button>
      <span className="tabular min-w-[54px] text-center text-xs text-ink-2">{step.i + 1} of {step.total}</span>
      <button type="button" className={btn} disabled={!step.next} onClick={() => step.next && go(step.next)} aria-label="Next receipt" title="Next receipt (→)"><ChevronRight aria-hidden className="h-4 w-4" /></button>
    </span>
  )
}

// ------------------------------------------------------------------ Finance: gallery by employee

export function FinanceReceiptGallery() {
  const { data, isLoading, error, refetch } = useApi<any>('/api/finance/receipts', { refetchInterval: 10000 })
  const [person, setPerson] = useState<string | null>(null)
  const [view, setView] = useState<'gallery' | 'table'>('gallery')
  const [open, setOpen] = useState<any>(null)
  const [expense, setExpense] = useState<string | null>(null)
  const [compare, setCompare] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const items: any[] = data?.items ?? []
  const people = useMemo(() => {
    const m = new Map<string, { id: string; name: string; dept?: string; avatar?: string; items: any[] }>()
    for (const r of items) {
      if (!m.has(r.user_id)) m.set(r.user_id, { id: r.user_id, name: r.employee, dept: r.department, avatar: r.avatar, items: [] })
      m.get(r.user_id)!.items.push(r)
    }
    return [...m.values()].filter((p) => !q || `${p.name} ${p.dept ?? ''}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name))
  }, [items, q])
  const sel = people.find((p) => p.id === person) ?? null
  const shown = sel ? sel.items : items
  const current = open ? items.find((r) => r.id === open.id) ?? open : null
  const step = useStep(view === 'table' ? items : shown, current, setOpen)

  return (
    <>
      <PageHeader title="Receipts" description="Every employee’s receipts as a gallery. Open a person to review their receipts beside the claims."
        actions={<div role="tablist" aria-label="View" className="seg"><button role="tab" aria-selected={view === 'gallery'} className="inline-flex items-center gap-2" onClick={() => setView('gallery')}><LayoutGrid aria-hidden className="h-4 w-4" />Gallery</button><button role="tab" aria-selected={view === 'table'} className="inline-flex items-center gap-2" onClick={() => setView('table')}><List aria-hidden className="h-4 w-4" />Table</button></div>} />
      {view === 'table' ? (
        <DataTable loading={isLoading} error={error} onRetry={refetch} rows={items} onRowClick={(r) => setOpen(r)} searchKeys={['employee', 'merchant', 'original_name', 'expense']} exportName="receipts" columns={[
          { key: 'original_name', header: 'File', className: 'font-medium', render: (r) => <span className="inline-flex items-center gap-2"><ImageIcon aria-hidden className="h-4 w-4 shrink-0 text-ink-3" /><span className="max-w-[220px] truncate">{r.original_name}</span></span> },
          { key: 'employee', header: 'Employee' }, { key: 'merchant', header: 'Merchant', render: (r) => r.merchant ?? r.read_shop ?? '—' },
          { key: 'amount', header: 'Total', align: 'right', render: (r) => (r.amount ?? r.read_total) != null ? money(r.amount ?? r.read_total, r.currency ?? r.read_currency ?? 'USD') : '—' },
          { key: 'stage', header: 'Check', render: (r) => <CheckedBadge r={r} /> }, { key: 'expense', header: 'Claim' },
          { key: 'created_at', header: 'Uploaded', render: (r) => dateTime(r.created_at) },
        ]} />
      ) : isLoading ? <div className="card flex justify-center py-12"><Spinner /></div> : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[280px_minmax(0,1fr)]">
          <aside className="card h-fit p-3">
            <label className="relative mb-2 block"><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" /><input className="input h-9 w-full pl-9" placeholder="Find a person" value={q} onChange={(e) => setQ(e.target.value)} /></label>
            <button type="button" onClick={() => setPerson(null)} className={`mb-1 flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] ${!person ? 'bg-primary-tint font-medium' : 'hover:bg-muted'}`}><span>Everyone</span><span className="text-ink-2">{items.length}</span></button>
            {people.map((p) => {
              const pending = p.items.filter((r) => r.stage !== 'done').length
              return (
                <button key={p.id} type="button" onClick={() => setPerson(p.id)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${person === p.id ? 'bg-primary-tint' : 'hover:bg-muted'}`}>
                  <UserAvatar id={p.id} name={p.name} avatar={p.avatar} size={32} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium text-ink-strong">{p.name}</span><span className="block truncate text-xs text-ink-2">{p.dept ?? '—'}</span></span>
                  <span className="text-right text-xs text-ink-2">{p.items.length}{pending > 0 && <span className="block text-warning">{pending} open</span>}</span>
                </button>
              )
            })}
          </aside>
          <div className="min-w-0">
            {sel && <button type="button" onClick={() => setPerson(null)} className="mb-3 inline-flex items-center gap-1 text-[13px] font-medium text-ink-2 hover:text-primary"><ChevronLeft aria-hidden className="h-4 w-4" />Everyone</button>}
            {sel && <h2 className="mb-4 text-lg font-semibold text-ink-strong">{sel.name}’s receipts</h2>}
            {shown.length ? <Gallery items={shown} onOpen={setOpen} who={!sel} /> : <div className="card"><EmptyState title="No receipts" text="Receipts employees upload appear here." /></div>}
          </div>
        </div>
      )}
      {current && !expense && (
        <Drawer open onClose={() => setOpen(null)} title={current.merchant ?? current.read_shop ?? current.original_name}
          subtitle={<div className="flex flex-wrap items-center gap-2"><CheckedBadge r={current} />{current.expense && <Badge>{current.expense}</Badge>}<span className="text-xs text-ink-2">{current.employee}</span><span className="ml-auto"><StepNav step={step} go={setOpen} /></span></div>}
          aside={<div key={current.id} className="co-flyout flex h-full flex-col" {...step.swipe}><ReceiptPanel receipt={current} /></div>}
          footer={<>
            <a href={`/api/receipts/${current.id}/file`} target="_blank" rel="noreferrer" className="btn-secondary"><ExternalLink aria-hidden className="h-4 w-4" />Open original</a>
            {current.expense_id ? <button className="btn-primary" onClick={() => setExpense(current.expense_id)}>Open claim {current.expense}</button> : <button className="btn-primary" onClick={() => setOpen(null)}>Done</button>}
          </>}>
          <div className="space-y-4">
            {onBehalf(current) && <Notice tone="blue"><b>{onBehalfText(current)}.</b> It counts as {current.owner_name ?? current.employee}’s petty cash.</Notice>}
            {isDuplicate(current) && (
              <Notice tone="warning">
                <b>Possible duplicate.</b> {current.duplicate_reason ?? 'It matches another receipt.'}
                {!current.expense_id && ' It isn’t claimed yet, so there is nothing to reject.'}
                <span className="mt-2 flex flex-wrap gap-2">
                  <button className="btn-secondary btn-sm" onClick={() => setCompare(current.id)}>Compare side by side</button>
                  {current.expense_id && !['Rejected', 'Cancelled', 'Draft'].includes(current.expense_status) && <button className="btn-primary btn-sm" onClick={() => setExpense(current.expense_id)}>Open claim to reject</button>}
                </span>
              </Notice>
            )}
            {current.approved && <Notice tone="success"><b>{approvedText(current)}.</b> {current.approved_by ? 'This receipt is final and can’t be edited.' : 'No Finance person has confirmed it yet. Open the claim to confirm it in your name.'}</Notice>}
            <ChangedValues r={current} />
            {current.stage === 'review' && current.reasons?.length > 0 && <Notice tone="warning"><b>Not checked yet.</b> {current.reasons.join(' · ')}</Notice>}
            {current.stage === 'review' && !current.reasons?.length && <Notice tone="blue">Read cleanly and filled in by Vantora; the employee hasn’t confirmed it yet.</Notice>}
            <dl className="grid grid-cols-2 gap-3 text-[13px]">
              {[['Shop', current.merchant ?? current.read_shop], ['Date', current.expense_date ?? current.read_date], ['Total', (current.amount ?? current.read_total) != null ? money(current.amount ?? current.read_total, current.currency ?? current.read_currency ?? 'USD') : null],
                ['Category', current.category ?? current.read_category], ['Claim', current.expense ? `${current.expense} · ${current.expense_status}` : 'Not claimed yet'], ['Uploaded', dateTime(current.created_at)], ['Added by', current.uploaded_by_name ?? current.employee]].map(([k, v]) => (
                <div key={k as string}><dt className="text-xs text-ink-3">{k}</dt><dd className="font-medium text-ink-strong">{v ?? '—'}</dd></div>
              ))}
            </dl>
          </div>
        </Drawer>
      )}
      <ExpenseDrawer id={expense} onClose={() => setExpense(null)} financeMode />
      {compare && <DuplicateCompare url={`/api/finance/receipts/${compare}`} onClose={() => setCompare(null)} />}
    </>
  )
}
