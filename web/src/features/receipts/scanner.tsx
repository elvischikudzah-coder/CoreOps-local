import { LogoSpin } from '@/shared/components/logo'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle, ArrowLeft, Banknote, Calendar, Check, CheckCircle2, ChevronDown, Clock, CloudUpload, Coins, Download, ExternalLink, FileText, Hash, ImageIcon,
  Loader2, Pencil, RefreshCw, Receipt, ScanText, Sparkles, Store, Trash2, Wallet,
} from 'lucide-react'
import { api, qs } from '@/shared/lib/api'
import { Badge, DataTable, EmptyState, Field, Modal, Notice, PageHeader, Skeleton, StatCard, StatGrid, StatusBadge, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { date, dateTime, dmy, num } from '@/shared/lib/format'
import { Gauge, Progress } from '@/shared/components/charts'
import { useCan, useMe } from '@/app/session'
import { ReviewViewer } from '@/features/receipts/review'
import { DateInput, DmyInput, TimeInput } from '@/shared/components/pickers'
import { CategoryPicker } from '@/shared/components/category'

const amount = (v: number | null | undefined, cur?: string | null) => (v === null || v === undefined ? '—' : `${cur ? cur + ' ' : ''}${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
const CONF_TONE: Record<string, 'success' | 'warning' | 'error'> = { high: 'success', medium: 'warning', low: 'error' }
const ACCEPT = 'image/jpeg,image/png,image/webp,image/tiff,application/pdf'

function busy(status: string) { return status === 'Queued' || status === 'Processing' }

// ================================================================== scan + documents

export function OcrScan() {
  const can = useCan()
  const nav = useNavigate()
  const qc = useQueryClient()
  const snack = useSnack()
  const { data: st } = useApi<any>('/api/ocr/status')
  const docs = useApi<any>('/api/ocr/documents')
  const recs = useApi<any>('/api/ocr/receipts')
  const dropRef = useRef<HTMLDivElement>(null)
  const items: any[] = docs.data?.items ?? []
  const anyBusy = items.some((d) => busy(d.status))
  // Reading progress arrives through live updates (the scanner announces start and finish).
  const [drag, setDrag] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number; failed: string[] } | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  // Bulk upload: any number of files, sent a few at a time (each request stays well under the
  // server's size limit), with progress. A file that fails doesn't stop the rest.
  const upload = async (files: FileList | File[] | null) => {
    if (!files || !files.length) return
    const all = Array.from(files)
    const batches: File[][] = []
    let cur: File[] = [], size = 0
    for (const x of all) {
      if (cur.length && (cur.length >= 5 || size + x.size > 35 * 1024 * 1024)) { batches.push(cur); cur = []; size = 0 }
      cur.push(x); size += x.size
    }
    if (cur.length) batches.push(cur)
    setUploading(true)
    let sent = 0, dup = 0
    const failed: string[] = []
    setProgress({ done: 0, total: all.length, failed })
    for (const b of batches) {
      const f = new FormData()
      b.forEach((x) => f.append('files', x, x.name))
      try {
        const r = await api<any>('/api/ocr/documents', { form: f })
        sent += r.items.length
        dup += r.items.filter((i: any) => i.duplicate).length
      } catch (e) {
        // Retry this batch one file at a time, so one bad file doesn't sink the others.
        for (const x of b) {
          const one = new FormData(); one.append('files', x, x.name)
          try { const r = await api<any>('/api/ocr/documents', { form: one }); sent += r.items.length; dup += r.items.filter((i: any) => i.duplicate).length }
          catch (err) { failed.push(`${x.name}: ${(err as Error).message}`) }
        }
      }
      setProgress({ done: Math.min(all.length, sent + failed.length), total: all.length, failed: [...failed] })
      qc.invalidateQueries({ queryKey: ['/api/ocr/documents'] })
    }
    setUploading(false)
    if (input.current) input.current.value = ''
    const fresh = sent - dup
    snack({ tone: failed.length ? 'error' : 'success', message: `${fresh} file${fresh === 1 ? '' : 's'} sent for reading.${dup ? ` ${dup} already scanned before.` : ''}${failed.length ? ` ${failed.length} couldn’t be uploaded.` : ''} Review them when reading finishes.` })
  }
  const toCheck = (recs.data?.items ?? []).filter((r: any) => r.status === 'Extracted').length

  const totals = items.reduce((a, d) => ({ files: a.files + 1, receipts: a.receipts + (d.receipt_count ?? 0), confirmed: a.confirmed + (d.confirmed ?? 0) }), { files: 0, receipts: 0, confirmed: 0 })

  return (
    <>
      <PageHeader title="Receipt scanner" description="Upload photos or PDFs of till receipts. One PDF can hold many receipts — each one is found and read separately: shop, date, time, total and change."
        actions={<>
          <Link to="/e/ocr/receipts" className="btn-secondary"><Receipt aria-hidden className="h-4 w-4" />Extracted receipts</Link>
          <button className="btn-primary" disabled={!(recs.data?.items ?? []).length} onClick={() => setReviewing(true)}><Check aria-hidden className="h-4 w-4" />Review my receipts{toCheck ? ` (${toCheck})` : ''}</button>
        </>} />

      {st?.configured && !st.pdf && <div className="mb-6"><Notice>PDF scanning is off because Poppler isn’t installed. Photos and images still work.</Notice></div>}
      {st && !st.configured && <div className="mb-6"><Notice tone="warning">The scanner isn’t set up yet: Tesseract OCR was not found on this PC. An administrator needs to install it (see the README) and restart CoreOps.</Notice></div>}

      <ScannerDashboard rows={recs.data?.items ?? []} loading={recs.isLoading}
        feature={{ engine: st?.engine, onScan: () => { dropRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => input.current?.click(), 400) } }} />
      {totals.files > 0 && <p className="mb-4 text-xs text-ink-3">{num(totals.files)} file{totals.files === 1 ? '' : 's'} scanned · {num(totals.receipts)} receipts found · {num(items.filter((d) => busy(d.status)).length)} reading now</p>}

      {can('emp.ocr', 'create') && (
        <div
          ref={dropRef}
          onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files) }}
          className={`relative mb-6 overflow-hidden rounded-card border-2 border-dashed p-8 text-center transition-colors ${drag ? 'border-primary bg-primary-tint' : 'border-line bg-white'}`}
        >
                    <div className="relative">
            <span className="chip mx-auto mb-3 h-14 w-14 bg-primary-tint text-primary">{uploading ? <LogoSpin className="h-6 w-6" /> : <CloudUpload aria-hidden className="h-6 w-6" />}</span>
            <p className="text-base font-semibold">{uploading ? 'Uploading…' : 'Drop receipts here'}</p>
            <p className="mx-auto mt-1 max-w-md text-[13px] text-ink-2">JPEG, PNG, WebP, TIFF{st?.pdf === false ? '' : ' or PDF'}, up to {st?.max_mb ?? 20} MB each. A scanned PDF with dozens of receipts is fine — they are separated automatically.</p>
            <button className="btn-primary mt-4" disabled={uploading || (st && !st.configured)} onClick={() => input.current?.click()}><ScanText aria-hidden className="h-4 w-4" />Choose files</button>
            <input ref={input} type="file" accept={ACCEPT} multiple className="sr-only" aria-label="Choose receipt files" onChange={(e) => upload(e.target.files)} />
            {progress && (
              <div className="mx-auto mt-5 max-w-md text-left">
                <div className="mb-1.5 flex justify-between text-[12px] text-ink-2"><span>{uploading ? 'Uploading' : 'Uploaded'} {progress.done} of {progress.total}</span><span>{Math.round((progress.done / Math.max(1, progress.total)) * 100)}%</span></div>
                <Progress value={(progress.done / Math.max(1, progress.total)) * 100} />
                {progress.failed.length > 0 && <details className="mt-2 text-[12px] text-error-ink"><summary className="cursor-pointer">{progress.failed.length} couldn’t be uploaded</summary><ul className="mt-1 list-disc pl-5">{progress.failed.map((f) => <li key={f}>{f}</li>)}</ul></details>}
                {!uploading && toCheck > 0 && <button className="btn-primary mt-4 w-full" onClick={() => setReviewing(true)}><Check aria-hidden className="h-4 w-4" />Review {toCheck} receipt{toCheck === 1 ? '' : 's'} now</button>}
              </div>
            )}
            <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-ink-3"><Sparkles aria-hidden className="h-3 w-3" />Read on this PC with {st?.engine ?? 'Tesseract OCR'} — nothing is sent online. Check every result before using it.</p>
          </div>
        </div>
      )}

      {reviewing && <SelfReview onClose={() => { setReviewing(false); qc.invalidateQueries() }} />}
      <h2 className="mb-3 font-semibold">Your scans</h2>
      {docs.isLoading ? <Skeleton className="h-40" /> : !items.length ? <div className="card"><EmptyState title="No scans yet" text="Upload a receipt photo or a PDF to start." /></div> : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {items.map((d) => (
            <li key={d.id}>
              <button onClick={() => nav(`/e/ocr/${d.id}`)} className="card group flex w-full cursor-pointer items-start gap-3 p-4 text-left transition-colors hover:border-ink-3/40">
                <span className={`chip ${d.mime === 'application/pdf' ? 'bg-violet-tint text-violet' : 'bg-cyan-tint text-cyan'}`}>{d.mime === 'application/pdf' ? <FileText aria-hidden className="h-4 w-4" /> : <ImageIcon aria-hidden className="h-4 w-4" />}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{d.original_name}</span>
                  <span className="mt-0.5 block text-xs text-ink-2">{dateTime(d.created_at)}{d.pages ? ` · ${d.pages} page${d.pages === 1 ? '' : 's'}` : ''}</span>
                  <span className="mt-2 flex flex-wrap items-center gap-2">
                    {busy(d.status) ? <Badge tone="blue" icon={LogoSpin}>{d.status === 'Queued' ? 'Waiting' : 'Reading…'}</Badge> : <StatusBadge status={d.status} />}
                    {d.status === 'Done' && <Badge tone="blue">{d.receipt_count} receipt{d.receipt_count === 1 ? '' : 's'}</Badge>}
                    {d.status === 'Done' && d.confirmed > 0 && <Badge tone="success">{d.confirmed} confirmed</Badge>}
                  </span>
                  {d.status === 'Failed' && <span className="mt-2 block text-xs text-error-ink">{d.error}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

// ================================================================== one document

export function OcrDocument({ id }: { id: string }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const { busy: working, run } = useMutate()
  const base = useApi<any>(`/api/ocr/documents/${id}`)
  const reading = base.data && busy(base.data.document.status)
  const [edit, setEdit] = useState<any>(null)
  if (base.error) return <Notice tone="error">{base.error.message}</Notice>
  if (!base.data) return <Skeleton className="h-64" />
  const { document: d, receipts, can_edit } = base.data
  const back = location.pathname.startsWith('/f/') ? '/f/ocr' : '/e/ocr'
  const refresh = () => qc.invalidateQueries()
  const retry = () => run(() => api(`/api/ocr/documents/${id}/retry`, { method: 'POST' }), 'Reading the file again.').then(refresh)
  const remove = async () => { if (!confirm('Delete this scan and its extracted receipts?')) return; const ok = await run(() => api(`/api/ocr/documents/${id}`, { method: 'DELETE' }), 'Scan deleted.'); if (ok) { refresh(); nav(back) } }
  const confirmOne = (r: any) => run(() => api(`/api/ocr/receipts/${r.id}`, { method: 'PUT', body: { ...r, confirm: true } }), 'Receipt confirmed.').then(refresh)
  const file = `/api/ocr/documents/${id}/file`
  const sumBy = receipts.reduce((m: Record<string, number>, r: any) => { if (r.total !== null) m[r.currency ?? '—'] = (m[r.currency ?? '—'] ?? 0) + r.total; return m }, {})

  return (
    <>
      <Link to={back} className="link mb-4 inline-flex items-center gap-1 text-[13px]"><ArrowLeft aria-hidden className="h-3.5 w-3.5" />All scans</Link>
      <PageHeader title={d.original_name} description={`Uploaded ${dateTime(d.created_at)} by ${d.uploaded_by}${d.pages ? ` · ${d.pages} page${d.pages === 1 ? '' : 's'}` : ''}`}
        actions={<>
          <a href={file} target="_blank" rel="noreferrer" className="btn-secondary"><ExternalLink aria-hidden className="h-4 w-4" />Open original</a>
          {can_edit && !reading && <button className="btn-secondary" disabled={working} onClick={retry}><RefreshCw aria-hidden className="h-4 w-4" />Read again</button>}
          {can_edit && <button className="btn-ghost text-error" disabled={working} onClick={remove}><Trash2 aria-hidden className="h-4 w-4" />Delete</button>}
        </>}>
        <div className="mt-3 flex flex-wrap gap-2">
          {reading ? <Badge tone="blue" icon={LogoSpin}>{d.status === 'Queued' ? 'Waiting to be read' : 'Reading receipts…'}</Badge> : <StatusBadge status={d.status} />}
          {d.status === 'Done' && <Badge tone="blue">{receipts.length} receipt{receipts.length === 1 ? '' : 's'} found</Badge>}
          {Object.entries(sumBy).map(([c, v]) => <Badge key={c}>Total {amount(v as number, c === '—' ? null : c)}</Badge>)}
        </div>
      </PageHeader>
      {d.status === 'Failed' && <div className="mb-6"><Notice tone="error">{d.error}</Notice></div>}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[360px_minmax(0,1fr)]">
        <div className="xl:sticky xl:top-0 xl:self-start">
          {d.mime === 'application/pdf' ? (
            <a href={file} target="_blank" rel="noreferrer" className="card flex flex-col items-center gap-3 p-8 text-center hover:border-ink-3/40">
              <span className="chip h-14 w-14 bg-violet-tint text-violet"><FileText aria-hidden className="h-6 w-6" /></span>
              <span className="font-medium">Open the PDF</span><span className="text-xs text-ink-2">Each receipt card shows the page it was found on.</span>
            </a>
          ) : (
            <a href={file} target="_blank" rel="noreferrer" className="card block overflow-hidden" title="Open original"><img src={file} alt="Uploaded receipt" className="max-h-[70vh] w-full bg-muted object-contain" /></a>
          )}
        </div>

        <div className="space-y-4">
          {reading && Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-44" />)}
          {!reading && d.status === 'Done' && !receipts.length && <div className="card"><EmptyState title="No receipts found" text="Try a clearer photo, or read the file again." /></div>}
          {receipts.map((r: any) => <ReceiptCard key={r.id} r={r} canEdit={can_edit} onEdit={() => setEdit({ ...r })} onConfirm={() => confirmOne(r)} busy={working} />)}
        </div>
      </div>
      <EditReceipt value={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />
    </>
  )
}

function ReceiptCard({ r, canEdit, onEdit, onConfirm, busy: b }: { r: any; canEdit: boolean; onEdit: () => void; onConfirm: () => void; busy: boolean }) {
  const [open, setOpen] = useState(false)
  const [raw, setRaw] = useState(false)
  const items: any[] = (() => { try { return JSON.parse(r.items ?? '[]') ?? [] } catch { return [] } })()
  return (
    <article className="card overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="chip bg-primary-tint text-sm font-semibold text-primary-deep">{r.seq}</span>
          <div className="min-w-0">
            <h3 className="flex items-center gap-1.5 truncate text-base font-semibold"><Store aria-hidden className="h-4 w-4 shrink-0 text-ink-2" />{r.shop_name ?? <span className="text-ink-3">Shop name not found</span>}</h3>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
              <span className="inline-flex items-center gap-1"><Calendar aria-hidden className="h-3.5 w-3.5" />{r.receipt_date ? dmy(r.receipt_date) : '—'}</span>{r.category && <span className="inline-flex items-center gap-1">· {r.category}</span>}
              <span className="inline-flex items-center gap-1"><Clock aria-hidden className="h-3.5 w-3.5" />{r.receipt_time ?? '—'}</span>
              {r.page && <span>Page {r.page}</span>}
              {r.receipt_number && <span className="inline-flex items-center gap-1"><Hash aria-hidden className="h-3.5 w-3.5" />{r.receipt_number}</span>}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {r.confidence && <Badge tone={CONF_TONE[r.confidence]}>{r.confidence[0].toUpperCase() + r.confidence.slice(1)} confidence</Badge>}
          <StatusBadge status={r.status} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
        {[
          ['Total', amount(r.total, r.currency), Banknote, 'text-ink text-xl font-semibold'],
          ['Tendered', amount(r.amount_tendered, r.currency), Wallet, 'text-ink font-semibold'],
          ['Change given', amount(r.change_given, r.currency), Coins, r.change_given ? 'text-success-ink font-semibold' : 'text-ink-3'],
          ['Payment', r.payment_method ?? '—', Receipt, 'text-ink font-medium'],
        ].map(([label, v, I, cls]: any) => (
          <div key={label} className="bg-white px-5 py-3">
            <p className="flex items-center gap-1 text-xs text-ink-2"><I aria-hidden className="h-3.5 w-3.5" />{label}</p>
            <p className={`tabular mt-1 ${cls}`}>{v}</p>
            {label === 'Change given' && r.change_given !== null && <p className="mt-0.5 text-[11px] text-ink-3">{r.change_calculated ? 'Calculated: tendered − total' : 'Printed on receipt'}</p>}
          </div>
        ))}
      </div>
      {r.notes && <p className="flex items-start gap-2 border-t border-line bg-warning-bg/50 px-5 py-2.5 text-[13px] text-warning-ink"><AlertTriangle aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />{r.notes}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-3">
        <button className="btn-ghost btn-sm" onClick={() => setOpen(!open)} aria-expanded={open} disabled={!items.length}><ChevronDown aria-hidden className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />{items.length} line item{items.length === 1 ? '' : 's'}</button>
        {r.raw_text && <button className="btn-ghost btn-sm" onClick={() => setRaw(!raw)} aria-expanded={raw}><FileText aria-hidden className="h-3.5 w-3.5" />{raw ? 'Hide' : 'Show'} OCR text</button>}
        <span className="flex-1" />
        {(r.status === 'Approved' || r.status === 'Rejected') && <span className="text-xs text-ink-2">{r.status} by Finance{r.review_note ? ` — “${r.review_note}”` : ''}</span>}
        {canEdit && r.status !== 'Approved' && r.status !== 'Rejected' && <div className="flex gap-2">
          <button className="btn-secondary btn-sm" onClick={onEdit}><Pencil aria-hidden className="h-3.5 w-3.5" />Correct</button>
          {r.status !== 'Confirmed' && <button className="btn-primary btn-sm" disabled={b} onClick={onConfirm}><CheckCircle2 aria-hidden className="h-3.5 w-3.5" />Looks right</button>}
        </div>}
      </div>
      {open && (
        <table className="w-full border-t border-line text-[13px]">
          <tbody>{items.map((it, i) => <tr key={i} className="border-b border-line last:border-0"><td className="px-5 py-1.5">{it.description}</td><td className="tabular px-5 py-1.5 text-right">{amount(it.amount)}</td></tr>)}</tbody>
        </table>
      )}
      {raw && <pre className="max-h-72 overflow-auto whitespace-pre-wrap border-t border-line bg-muted/60 px-5 py-3 font-mono text-xs leading-relaxed text-ink-2">{r.raw_text}</pre>}
    </article>
  )
}

function EditReceipt({ value, onClose, onSaved }: { value: any; onClose: () => void; onSaved: () => void }) {
  const { busy: b, run } = useMutate()
  const [v, setV] = useState<any>(null)
  useEffect(() => setV(value), [value])
  if (!value || !v) return null
  const set = (k: string, x: any) => setV({ ...v, [k]: x })
  const numIn = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value === '' ? null : Number(e.target.value))
  const save = async (confirm: boolean) => {
    const ok = await run(() => api(`/api/ocr/receipts/${v.id}`, { method: 'PUT', body: { ...v, confirm } }), confirm ? 'Receipt corrected and confirmed.' : 'Receipt saved.')
    if (ok) onSaved()
  }
  return (
    <Modal open onClose={onClose} title={`Correct receipt ${v.seq}`} wide footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-secondary" disabled={b} onClick={() => save(false)}>Save</button><button className="btn-primary" disabled={b} onClick={() => save(true)}>Save and confirm</button></>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Shop name" className="sm:col-span-2">{(id) => <input id={id} className="input" value={v.shop_name ?? ''} onChange={(e) => set('shop_name', e.target.value)} />}</Field>
        <Field label="Date">{(id) => <DmyInput id={id} value={v.receipt_date} onValue={(iso) => set('receipt_date', iso)} />}</Field>
        <Field label="Category">{(id) => <CategoryPicker id={id} value={v.category} onChange={(c) => set('category', c)} />}</Field>
        <Field label="Time">{(id) => <TimeInput id={id} className="input" value={v.receipt_time ?? ''} onChange={(e) => set('receipt_time', e.target.value)} />}</Field>
        <Field label="Currency" hint="USD, ZWG, ZAR…">{(id) => <input id={id} className="input uppercase" maxLength={3} value={v.currency ?? ''} onChange={(e) => set('currency', e.target.value)} />}</Field>
        <Field label="Total">{(id) => <input id={id} type="number" step="0.01" min="0" className="input" value={v.total ?? ''} onChange={numIn('total')} />}</Field>
        <Field label="Amount tendered">{(id) => <input id={id} type="number" step="0.01" min="0" className="input" value={v.amount_tendered ?? ''} onChange={numIn('amount_tendered')} />}</Field>
        <Field label="Change given">{(id) => <input id={id} type="number" step="0.01" min="0" className="input" value={v.change_given ?? ''} onChange={numIn('change_given')} />}</Field>
        <Field label="Payment method">{(id) => <input id={id} className="input" value={v.payment_method ?? ''} onChange={(e) => set('payment_method', e.target.value)} />}</Field>
        <Field label="Receipt number">{(id) => <input id={id} className="input" value={v.receipt_number ?? ''} onChange={(e) => set('receipt_number', e.target.value)} />}</Field>
      </div>
    </Modal>
  )
}

// ================================================================== flat list

export function OcrReceipts({ scope = 'mine' }: { scope?: 'mine' | 'all' }) {
  const nav = useNavigate()
  const can = useCan()
  const { data, isLoading, error, refetch } = useApi<any>(`/api/ocr/receipts${qs({ scope })}`)
  const rows: any[] = data?.items ?? []
  const byCur = rows.reduce((m: Record<string, number>, r) => { if (r.total !== null) m[r.currency ?? '—'] = (m[r.currency ?? '—'] ?? 0) + r.total; return m }, {})
  const top = Object.entries(byCur).sort((a, b) => b[1] - a[1])[0]
  const prefix = scope === 'all' ? '/f/ocr' : '/e/ocr'
  return (
    <>
      <PageHeader title={scope === 'all' ? 'OCR results' : 'Extracted receipts'} description={scope === 'all' ? 'Every receipt read by the scanner across the company.' : 'Every receipt the scanner has read from your files.'}
        actions={<>
          <a className="btn-secondary" href={`/api/ocr/export.xlsx${qs({ scope })}`}><Download aria-hidden className="h-4 w-4" />Download Excel</a>
          {scope === 'all' && can('fin.ocr', 'approve') && <Link to="/f/ocr/review" className="btn-primary"><ScanText aria-hidden className="h-4 w-4" />Review by person</Link>}
        </>} />
      <ScannerDashboard rows={rows} loading={isLoading} />
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={rows} onRowClick={(r) => nav(`${prefix}/${r.document_id}`)} searchKeys={['shop_name', 'receipt_number', 'document', 'uploaded_by']} exportName="ocr-receipts"
        emptyTitle="No receipts yet" emptyText="Scanned receipts appear here." columns={[
          { key: 'shop_name', header: 'Shop', className: 'font-medium', render: (r) => r.shop_name ?? <span className="text-ink-3">Unknown</span> },
          { key: 'receipt_date', header: 'Date', render: (r) => dmy(r.receipt_date) }, { key: 'category', header: 'Category', render: (r) => r.category ?? '—' },
          { key: 'receipt_time', header: 'Time', render: (r) => r.receipt_time ?? '—' },
          { key: 'total', header: 'Total', align: 'right', render: (r) => amount(r.total, r.currency) },
          { key: 'change_given', header: 'Change', align: 'right', render: (r) => r.change_given === null ? '—' : <span title={r.change_calculated ? 'Calculated' : 'Printed'}>{amount(r.change_given, r.currency)}{r.change_calculated ? '*' : ''}</span> },
          { key: 'payment_method', header: 'Payment' },
          { key: 'confidence', header: 'Confidence', render: (r) => r.confidence ? <Badge tone={CONF_TONE[r.confidence]}>{r.confidence}</Badge> : '—' },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ...(scope === 'all' ? [{ key: 'uploaded_by', header: 'Uploaded by' }] : []),
          { key: 'document', header: 'File', render: (r) => <span className="text-ink-2">{r.document}</span> },
        ]} />
      <p className="mt-2 text-xs text-ink-3">* Change not printed on the receipt; calculated as amount tendered minus total.</p>
    </>
  )
}

// ================================================================== scanner dashboard
// Layout from the "Delivery Activity" reference: feature card, activity cards with sparklines,
// progress strip, top-shops table with trend arrows, confidence gauge and review progress.

const DAY = 86_400_000
const CONF_SCORE: Record<string, number> = { high: 9.5, medium: 6.5, low: 3.5 }
const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10)

/** Per-day series for the last `days` days (oldest first), plus the period before it. */
function daily(rows: any[], days: number, pick: (r: any) => number) {
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const end = today.getTime() + DAY
  const cur = Array(days).fill(0), prev = Array(days).fill(0)
  for (const r of rows) {
    const t = Date.parse(r.updated_at ?? r.created_at ?? '')
    if (isNaN(t)) continue
    const back = Math.floor((end - t) / DAY)
    if (back >= 0 && back < days) cur[days - 1 - back] += pick(r)
    else if (back >= days && back < days * 2) prev[days * 2 - 1 - back] += pick(r)
  }
  return { cur, prev }
}

/** Abstract teal form for the feature card (stands in for the reference's 3D render). */
function Blob() {
  return (
    <svg viewBox="0 0 200 200" className="co-float mx-auto h-40 w-40 drop-shadow-[0_18px_30px_rgba(15,65,72,0.35)]" aria-hidden>
      <defs>
        <radialGradient id="blob-a" cx="35%" cy="30%" r="75%"><stop offset="0" stopColor="rgb(var(--c-primary-tint))" /><stop offset=".35" stopColor="rgb(var(--c-primary-light))" /><stop offset=".75" stopColor="rgb(var(--c-primary))" /><stop offset="1" stopColor="rgb(var(--c-primary-navy))" /></radialGradient>
        <radialGradient id="blob-b" cx="65%" cy="70%" r="60%"><stop offset="0" stopColor="rgb(var(--c-secondary))" stopOpacity=".9" /><stop offset="1" stopColor="rgb(var(--c-secondary))" stopOpacity="0" /></radialGradient>
      </defs>
      <path fill="url(#blob-a)" d="M152 46c22 22 26 61 8 88s-56 44-89 35-56-40-50-75 29-62 61-65 48-5 70 17z" />
      <path fill="url(#blob-b)" d="M120 120c18 4 32 20 26 34s-28 18-44 10-20-26-10-36 16-10 28-8z" />
      <path fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="3" strokeLinecap="round" d="M70 62c14-14 40-18 58-8" />
    </svg>
  )
}

export function ScannerDashboard({ rows, loading, feature }: { rows: any[]; loading?: boolean; feature?: { onScan: () => void; engine?: string } }) {
  if (loading) return <div className="mb-6 grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,9fr)]"><Skeleton className="h-80" /><Skeleton className="h-80" /></div>
  const days = 14
  const reads = daily(rows, days, () => 1)
  const value = daily(rows, days, (r) => Number(r.total) || 0)
  const change = daily(rows, days, (r) => (r.change_given ? 1 : 0))
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
  const cur = Object.entries(rows.reduce((m: Record<string, number>, r) => { if (r.total != null) m[r.currency ?? ''] = (m[r.currency ?? ''] ?? 0) + 1; return m }, {})).sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  const money = (v: number) => `${cur ? cur + ' ' : ''}${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

  const scored = rows.filter((r) => r.confidence && CONF_SCORE[r.confidence] != null)
  const score = scored.length ? scored.reduce((s, r) => s + CONF_SCORE[r.confidence], 0) / scored.length : null
  const confirmed = rows.filter((r) => r.status === 'Confirmed').length
  const reviewPct = rows.length ? (confirmed / rows.length) * 100 : 0
  const week = sum(reads.cur.slice(-7))
  const weekAvg = sum(reads.cur) / 2 || 1

  // Top shops: last 30 days vs the 30 before, by receipt date.
  const now = Date.now()
  const shops = Object.values(rows.reduce((m: Record<string, any>, r) => {
    const k = r.shop_name ?? 'Unknown shop'
    const t = Date.parse(r.receipt_date ?? r.updated_at ?? '')
    const e = (m[k] ??= { shop: k, count: 0, total: 0, recent: 0, before: 0, conf: [] as number[] })
    e.count++; e.total += Number(r.total) || 0
    if (!isNaN(t)) { if (now - t < 30 * DAY) e.recent++; else if (now - t < 60 * DAY) e.before++ }
    if (r.confidence && CONF_SCORE[r.confidence] != null) e.conf.push(CONF_SCORE[r.confidence])
    return m
  }, {})).sort((a: any, b: any) => b.total - a.total).slice(0, 5) as any[]

  return (
    <div className="mb-6 space-y-4">
      <div className={`grid gap-4 ${feature ? 'lg:grid-cols-[minmax(0,5fr)_minmax(0,9fr)]' : ''}`}>
        {feature && (
          <section className="co-rise relative flex flex-col justify-end overflow-hidden rounded-2xl bg-gradient-to-b from-surface via-primary-tint to-primary-pale p-6 text-center">
            <div className="flex flex-1 items-center justify-center py-2"><Blob /></div>
            <h2 className="font-display text-xl font-medium text-ink-strong">Read receipts right on this PC</h2>
            <p className="mx-auto mt-2 max-w-xs text-[13px] leading-relaxed text-ink-body">Photos or PDFs of many slips — shop, date, time, total and change are found for you{feature.engine ? ` by ${feature.engine}` : ''}. Nothing is sent online.</p>
            <button onClick={feature.onScan} className="mx-auto mt-5 flex h-10 cursor-pointer items-center gap-1.5 rounded-full bg-white/90 px-5 text-sm text-ink-strong shadow-sm transition hover:bg-white active:scale-[.98]">Scan receipts<ChevronDown aria-hidden className="h-4 w-4 -rotate-90" /></button>
          </section>
        )}
        <div className="space-y-4">
          <section className="co-rise rounded-2xl bg-white p-4">
            <header className="mb-3 flex items-center justify-between px-1"><h2 className="font-sans text-base font-medium text-ink-strong">Scanner activity</h2><span className="rounded-full bg-bg px-3 py-1 text-xs text-ink-2">Last {days} days</span></header>
            <div className="co-stagger grid gap-2.5 sm:grid-cols-3">
              <StatCard label="Receipts read" to={location.pathname.startsWith('/f/') ? '/f/ocr' : '/e/ocr/receipts'} value={num(rows.length)} period="day" trend={reads.cur} compare={reads.prev} rows={[['Last 14 days', num(sum(reads.cur))], ['Daily average', (sum(reads.cur) / days).toFixed(1)]]} />
              <StatCard label="Value read" to={location.pathname.startsWith('/f/') ? '/f/ocr' : '/e/ocr/receipts'} value={money(rows.reduce((s, r) => s + (Number(r.total) || 0), 0))} period="day" trend={value.cur} compare={value.prev} rows={[['Last 14 days', money(sum(value.cur))], ['Previous 14', money(sum(value.prev))]]} />
              <StatCard label="Change found" to={location.pathname.startsWith('/f/') ? '/f/ocr' : '/e/ocr/receipts'} value={num(rows.filter((r) => r.change_given).length)} period="day" trend={change.cur} compare={change.prev} rows={[['Printed', num(rows.filter((r) => r.change_given && !r.change_calculated).length)], ['Calculated', num(rows.filter((r) => r.change_given && r.change_calculated).length)]]} />
            </div>
          </section>
          <section className="co-rise grid gap-4 rounded-2xl bg-white p-4 sm:grid-cols-2 sm:divide-x sm:divide-line">
            <div className="flex items-center gap-3 sm:pr-4">
              <span className="chip h-9 w-9 bg-bg text-ink-body"><Calendar aria-hidden className="h-4 w-4" /></span>
              <div className="min-w-0"><p className="text-[11px] text-ink-3">This week</p><p className="text-sm text-ink-strong">{num(week)} receipts read</p></div>
              <Progress value={(week / Math.max(weekAvg, week, 1)) * 100} className="ml-auto w-28" />
            </div>
            <div className="flex items-center gap-3 sm:pl-4">
              <span className="chip h-9 w-9 bg-bg text-ink-body"><CheckCircle2 aria-hidden className="h-4 w-4" /></span>
              <div className="min-w-0"><p className="text-[11px] text-ink-3">Confirmed by people</p><p className="text-sm text-ink-strong">{num(confirmed)} of {num(rows.length)}</p></div>
              <Progress value={reviewPct} className="ml-auto w-28" />
            </div>
          </section>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <section className="co-rise rounded-2xl bg-white p-4">
          <header className="mb-3 flex items-center justify-between px-1"><h2 className="font-sans text-base font-medium text-ink-strong">Top shops</h2><span className="text-xs text-ink-3">By value read</span></header>
          {!shops.length ? <EmptyState title="No receipts yet" text="Shops appear here once receipts are read." /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[460px] border-separate border-spacing-0 text-left text-[13px]">
                <thead><tr>{['Shop', 'Receipts', 'Value', 'Trend', 'Clarity'].map((h, i) => <th key={h} className={`bg-bg px-3 py-2.5 text-xs font-normal text-ink-2 first:rounded-l-xl last:rounded-r-xl ${i > 0 ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                <tbody>{shops.map((s) => {
                  const diff = s.before ? Math.round(((s.recent - s.before) / s.before) * 100) : s.recent ? 100 : 0
                  const clarity = s.conf.length ? s.conf.reduce((a: number, b: number) => a + b, 0) / s.conf.length : null
                  return (
                    <tr key={s.shop} className="text-ink-body">
                      <td className="border-b border-line px-3 py-3 text-ink">{s.shop}</td>
                      <td className="tabular border-b border-line px-3 py-3 text-right">{num(s.count)}</td>
                      <td className="tabular border-b border-line px-3 py-3 text-right">{money(s.total)}</td>
                      <td className={`tabular border-b border-line px-3 py-3 text-right ${!s.recent && !s.before ? 'text-ink-3' : diff >= 0 ? 'text-success' : 'text-error'}`} title="Last 30 days vs the 30 before">{!s.recent && !s.before ? '—' : `${diff >= 0 ? '↗' : '↙'} ${Math.abs(diff)}%`}</td>
                      <td className="tabular border-b border-line px-3 py-3 text-right">{clarity === null ? '—' : `${clarity.toFixed(1)}/10`}</td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
          )}
        </section>
        <div className="space-y-4">
          <section className="co-rise flex items-center justify-between gap-4 rounded-2xl bg-white p-5">
            <div className="min-w-0">
              <h2 className="font-sans text-base font-medium text-ink-strong">Scan confidence score</h2>
              <p className="mt-1 text-[13px] text-ink-2">{score === null ? 'No receipts read yet' : score >= 8 ? 'Receipts are reading clearly' : score >= 6 ? 'Mostly clear — check flagged receipts' : 'Hard to read — retake photos flat and well lit'}</p>
              <p className="mt-6 text-[13px] text-ink-2">Target: <span className="text-ink-strong">8.0 clarity</span></p>
              <p className="mt-1 text-[11px] text-ink-3">From {num(scored.length)} receipt{scored.length === 1 ? '' : 's'} · high 9.5 · medium 6.5 · low 3.5</p>
            </div>
            <Gauge value={score} max={10} label="out of 10" size={132} />
          </section>
          <section className="co-rise rounded-2xl bg-white p-5">
            <div className="flex items-center justify-between"><h2 className="font-sans text-base font-medium text-ink-strong">Review progress</h2><span className="text-[13px] text-ink-2"><span className="text-ink-strong">{Math.round(reviewPct)}%</span> confirmed</span></div>
            <Progress value={reviewPct} className="mt-6" />
            <div className="mt-2 flex justify-between text-xs text-ink-body"><span>Extracted</span><span>Confirmed</span></div>
          </section>
        </div>
      </div>
    </div>
  )
}

/** The uploader checks their own receipts one by one in the review viewer (same as Finance's),
 *  correcting what the scanner read and confirming each. Ones still to check come first. */
function SelfReview({ onClose }: { onClose: () => void }) {
  const me = useMe()
  const qc = useQueryClient()
  const { data } = useApi<any>('/api/ocr/receipts?scope=mine')
  const [items, setItems] = useState<any[] | null>(null)
  useEffect(() => {
    if (!data || items) return
    const list = [...data.items]
    const rank = (r: any) => (r.status === 'Extracted' ? 0 : r.status === 'Confirmed' ? 1 : 2)
    list.sort((a, b) => rank(a) - rank(b) || String(b.updated_at).localeCompare(String(a.updated_at)))
    setItems(list)
  }, [data, items])
  if (!items) return null
  if (!items.length) { onClose(); return null }
  return <ReviewViewer mode="self" items={items} start={0} person={{ name: me.user.name }} canReview onDecided={() => qc.invalidateQueries({ queryKey: ['/api/ocr/receipts'] })} onClose={onClose} />
}
