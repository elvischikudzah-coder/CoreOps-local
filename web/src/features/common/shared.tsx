import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { FileText, ExternalLink, Upload } from 'lucide-react'
import { api, isQueued } from '@/shared/lib/api'
import { Badge, DetailList, Drawer, Field, Notice, Skeleton, StatusBadge, Timeline, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { date, dateTime, money, num, todayISO } from '@/shared/lib/format'
import { Wrench } from 'lucide-react'
import { useCan, useMe } from '@/app/session'

export function ReceiptPreview({ id, mime }: { id: string; mime: string }) {
  const url = `/api/receipts/${id}/file`
  if (mime === 'application/pdf')
    return <a href={url} target="_blank" rel="noreferrer" className="btn-secondary"><FileText aria-hidden className="h-4 w-4" />Open PDF receipt<ExternalLink aria-hidden className="h-3.5 w-3.5" /></a>
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-line bg-muted" title="Open original receipt">
      <img src={url} alt="Original receipt" className="max-h-80 w-full object-contain" />
    </a>
  )
}

/** The receipt beside an expense: the image fills the panel; PDFs open in a new tab.
 *  With `attachTo` (the owner's expense, not yet approved), the person can attach or replace it:
 *  drop or choose a photo / PDF, or pick a receipt they uploaded earlier. */
export function ReceiptPanel({ receipt, loading, attachTo }: { receipt?: any; loading?: boolean; attachTo?: string }) {
  const url = receipt ? `/api/receipts/${receipt.id}/file` : ''
  const [replacing, setReplacing] = useState(false)
  const showAttach = !!attachTo && (!receipt || replacing)
  return (
    <>
      <div className="flex items-center justify-between gap-3 border-b border-line px-6 py-4">
        <div className="min-w-0"><h3 className="text-lg font-semibold">Receipt</h3><p className="truncate text-[12px] text-ink-3">{receipt ? receipt.original_name : loading ? 'Loading…' : 'No receipt attached'}</p></div>
        <div className="flex shrink-0 gap-2">
          {receipt && attachTo && <button className="btn-ghost btn-sm" onClick={() => setReplacing(!replacing)}>{replacing ? 'Cancel' : 'Replace'}</button>}
          {receipt && <a href={url} target="_blank" rel="noreferrer" className="btn-secondary btn-sm"><ExternalLink aria-hidden className="h-3.5 w-3.5" />Open original</a>}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
        {loading ? <Skeleton className="h-full w-full" />
          : showAttach ? <AttachReceipt expenseId={attachTo!} onDone={() => setReplacing(false)} />
          : !receipt ? (
            <div className="text-center"><FileText aria-hidden className="mx-auto mb-3 h-10 w-10 text-ink-4" /><p className="font-medium text-ink-strong">No receipt attached</p><p className="mt-1 text-[13px] text-ink-3">The employee didn’t upload evidence for this expense.</p></div>
          ) : receipt.mime === 'application/pdf' ? (
            <div className="text-center"><FileText aria-hidden className="mx-auto mb-3 h-10 w-10 text-ink-3" /><p className="mb-4 font-medium text-ink-strong">PDF receipt</p><a href={url} target="_blank" rel="noreferrer" className="btn-primary"><ExternalLink aria-hidden className="h-4 w-4" />Open PDF</a></div>
          ) : (
            <a href={url} target="_blank" rel="noreferrer" title="Open original receipt" className="block max-h-full"><img src={url} alt={`Receipt: ${receipt.original_name}`} className="max-h-[calc(100dvh-140px)] w-auto max-w-full rounded-xl border border-line bg-surface object-contain shadow-sm" /></a>
          )}
      </div>
      {receipt && !showAttach && <p className="border-t border-line px-6 py-3 text-[12px] text-ink-3">Original evidence, kept unchanged. Values were read on this PC and checked by the employee.</p>}
    </>
  )
}

/** Drop / choose a photo or PDF (uploaded, then attached), or pick an earlier upload. */
function AttachReceipt({ expenseId, onDone }: { expenseId: string; onDone: () => void }) {
  const qc = useQueryClient()
  const { data } = useApi<any>('/api/receipts')
  const { busy, run } = useMutate()
  const snack = useSnack()
  const [over, setOver] = useState(false)
  const [uploading, setUploading] = useState(false)
  const unlinked = (data?.items ?? []).filter((r: any) => !r.expense).slice(0, 8)
  const attach = async (receiptId: string) => {
    const ok = await run(() => api(`/api/expenses/${expenseId}/receipt`, { body: { receipt_id: receiptId } }), 'Receipt attached.')
    if (ok) { qc.invalidateQueries(); onDone() }
  }
  const upload = async (file?: File | null) => {
    if (!file) return
    if (!/^(image\/(jpeg|png)|application\/pdf)$/.test(file.type)) { snack({ tone: 'error', message: 'Use a JPEG, PNG or PDF file.' }); return }
    if (file.size > 10 * 1024 * 1024) { snack({ tone: 'error', message: 'The file is larger than 10 MB.' }); return }
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await api<any>('/api/receipts', { form: fd })
      if (isQueued(r)) { snack({ tone: 'info', title: 'Receipt saved on this device', message: 'It will be sent to Receipts when Vantora can be reached; attach it then.' }); return }
      await attach(r.items[0].id)
    } catch (e) {
      snack({ tone: 'error', message: (e as Error).message })
    } finally {
      setUploading(false)
    }
  }
  return (
    <div className="w-full max-w-md">
      <label
        onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files?.[0]) }}
        className={`flex cursor-pointer flex-col items-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${over ? 'border-primary bg-primary-tint' : 'border-line bg-surface hover:border-ink-3'}`}>
        <input type="file" accept="image/jpeg,image/png,application/pdf" className="sr-only" disabled={uploading || busy} onChange={(e) => upload(e.target.files?.[0])} />
        <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary-tint text-primary"><Upload aria-hidden className="h-5 w-5" /></span>
        <span className="font-medium text-ink-strong">{uploading ? 'Uploading…' : 'Attach a receipt'}</span>
        <span className="mt-1 text-[13px] text-ink-3">Drop a photo or PDF here, or click to choose. JPEG, PNG or PDF, up to 10 MB.</span>
      </label>
      {unlinked.length > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-[12px] font-medium text-ink-2">Or use one you uploaded</p>
          <ul className="space-y-1.5">
            {unlinked.map((r: any) => (
              <li key={r.id}>
                <button type="button" disabled={busy || uploading} onClick={() => attach(r.id)} className="flex w-full items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 text-left text-[13px] transition hover:border-ink-3 disabled:opacity-50">
                  <FileText aria-hidden className="h-4 w-4 shrink-0 text-ink-3" />
                  <span className="min-w-0 flex-1 truncate text-ink-strong">{r.original_name}</span>
                  <span className="shrink-0 text-[12px] text-ink-3">{date(r.created_at)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** Expense detail drawer. Finance users with approve rights get the decision panel. */
export function ExpenseDrawer({ id, onClose, financeMode }: { id: string | null; onClose: () => void; financeMode?: boolean }) {
  const { data, isLoading } = useApi<any>(id ? `/api/expenses/${id}` : null)
  const me = useMe()
  const can = useCan()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [note, setNote] = useState('')
  const e = data?.expense
  const canDecide = financeMode && e?.status === 'Pending approval' && (can('fin.exceptions', 'approve') || can('fin.expenses', 'approve')) && e?.user_id !== me.user.id
  const decide = async (decision: 'approve' | 'reject') => {
    const ok = await run(() => api(`/api/finance/expenses/${id}/decision`, { body: { decision, note } }), decision === 'approve' ? 'Expense approved and queued for payment.' : 'Expense rejected.')
    if (ok) { setNote(''); qc.invalidateQueries(); onClose() }
  }
  const withdraw = async () => {
    const ok = await run(() => api(`/api/expenses/${id}/withdraw`, { method: 'POST' }), 'Expense withdrawn.')
    if (ok) { qc.invalidateQueries(); onClose() }
  }
  const submit = async () => {
    const r = await run(() => api<any>(`/api/expenses/${id}/submit`, { method: 'POST' }))
    if (r) { qc.invalidateQueries(); onClose() }
  }
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={e ? `${e.reference} · ${e.merchant}` : 'Expense'}
      subtitle={e && <div className="flex flex-wrap items-center gap-2"><StatusBadge status={e.status} />{e.processing === 'Auto' && <Badge tone="blue">Auto-processed</Badge>}</div>}
      footer={e && (canDecide ? (
        <>
          <button className="btn-secondary" disabled={busy || !note.trim()} onClick={() => decide('reject')}>Reject</button>
          <button className="btn-primary" disabled={busy || (!!e.exception_reason && !note.trim())} onClick={() => decide('approve')}>{e.exception_reason ? 'Approve as exception' : 'Approve'}</button>
        </>
      ) : !financeMode && e.user_id === me.user.id && ['Draft', 'Pending approval', 'Submitted'].includes(e.status) ? (
        <>
          <button className="btn-secondary" disabled={busy} onClick={withdraw}>Withdraw</button>
          {e.status === 'Draft' && <button className="btn-primary" disabled={busy} onClick={submit}>Submit</button>}
        </>
      ) : null)}
      aside={<ReceiptPanel receipt={data?.receipt} loading={isLoading || !e} attachTo={!financeMode && e && e.user_id === me.user.id && ['Draft', 'Pending approval', 'Submitted', 'Rejected'].includes(e.status) ? e.id : undefined} />}
    >
      {isLoading || !e ? <div className="space-y-3"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-40" /></div> : (
        <div className="space-y-6">
          <div className="rounded-lg bg-muted px-4 py-3">
            <p className="text-xs font-medium text-ink-2">Amount</p>
            <p className="tabular text-2xl font-semibold">{money(e.amount, e.currency)}</p>
            {e.tax !== null && <p className="text-xs text-ink-2">Includes tax {money(e.tax, e.currency)}</p>}
          </div>
          {e.exception_reason && e.status === 'Pending approval' && <Notice tone="warning"><b>Check required:</b> {e.exception_reason}. Review the receipt and details before deciding.</Notice>}
          <DetailList items={[
            ['Employee', e.employee], ['Department', e.department], ['Date', date(e.expense_date)], ['Category', e.category],
            ['Description', e.description || '—'], ['Submitted', dateTime(e.created_at)], ['Decided by', e.decided_by], ['Decision note', e.decision_note],
          ]} />
          <section className="lg:hidden">
            <h3 className="mb-2 font-semibold">Receipt</h3>
            {data.receipt ? (
              <div className="space-y-2">
                <ReceiptPreview id={data.receipt.id} mime={data.receipt.mime} />
                <p className="text-xs text-ink-2">Original evidence · {data.receipt.original_name}. Values were read from the receipt on this PC (Tesseract OCR) and checked by the employee.</p>
              </div>
            ) : !financeMode && e.user_id === me.user.id && ['Draft', 'Pending approval', 'Submitted', 'Rejected'].includes(e.status)
              ? <AttachReceipt expenseId={e.id} onDone={() => {}} />
              : <p className="text-ink-2">No receipt attached.</p>}
          </section>
          {canDecide && (
            <Field label={e.exception_reason ? 'Decision note' : 'Note'} required={!!e.exception_reason} hint="Required to reject, and to approve an exception.">
              {(fid) => <textarea id={fid} className="input h-20 py-2" value={note} onChange={(x) => setNote(x.target.value)} />}
            </Field>
          )}
          <section><h3 className="mb-3 font-semibold">Approval timeline</h3><Timeline events={data.events} /></section>
        </div>
      )}
    </Drawer>
  )
}

export function RequestDrawer({ id, onClose, financeMode }: { id: string | null; onClose: () => void; financeMode?: boolean }) {
  const { data, isLoading } = useApi<any>(id ? `/api/requests/${id}` : null)
  const me = useMe()
  const can = useCan()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [note, setNote] = useState('')
  const r = data?.request
  const canDecide = financeMode && r?.status === 'Pending approval' && r?.user_id !== me.user.id && (r?.kind === 'petty_cash' ? can('fin.petty_cash', 'approve') : can('fin.exceptions', 'approve'))
  // The approver the requester chose (petty cash) decides first; Finance gives the final approval.
  const asApprover = !financeMode && r?.status === 'Awaiting approver' && r?.approver_id === me.user.id
  const decide = async (decision: string) => {
    const ok = await run(() => api(asApprover ? `/api/requests/${id}/approver-decision` : `/api/finance/requests/${id}/decision`, { body: { decision, note } }),
      asApprover ? (decision === 'approve' ? 'Approved. It has gone to Finance for final approval.' : 'Request rejected.') : decision === 'approve' ? 'Request approved.' : 'Request rejected.')
    if (ok) { setNote(''); qc.invalidateQueries(); onClose() }
  }
  const cancel = async () => {
    const ok = await run(() => api(`/api/requests/${id}/cancel`, { method: 'POST' }), 'Request cancelled.')
    if (ok) { qc.invalidateQueries(); onClose() }
  }
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      title={r ? `${r.reference} · ${r.title}` : 'Request'}
      subtitle={r && <StatusBadge status={r.status} />}
      footer={r && (canDecide || asApprover ? (
        <>
          <button className="btn-secondary" disabled={busy || !note.trim()} onClick={() => decide('reject')}>Reject</button>
          <button className="btn-primary" disabled={busy} onClick={() => decide('approve')}>{asApprover ? 'Approve and send to Finance' : r.kind === 'petty_cash' ? 'Final approval and issue float' : 'Approve'}</button>
        </>
      ) : !financeMode && r.user_id === me.user.id && ['Draft', 'Awaiting approver', 'Pending approval'].includes(r.status) ? <button className="btn-secondary" disabled={busy} onClick={cancel}>Cancel request</button> : null)}
    >
      {isLoading || !r ? <Skeleton className="h-40" /> : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-muted px-4 py-3"><p className="text-xs text-ink-2">Requested</p><p className="tabular text-xl font-semibold">{r.amount !== null ? money(r.amount, r.currency) : '—'}</p></div>
            <div className="rounded-lg bg-muted px-4 py-3"><p className="text-xs text-ink-2">Needed by</p><p className="text-xl font-semibold">{date(r.needed_by)}</p></div>
          </div>
          <DetailList items={[['Employee', r.employee], ['Type', r.req_type], ['Submitted', dateTime(r.created_at)], ['Last updated', dateTime(r.updated_at)],
            ...(r.kind === 'petty_cash' ? [['Approver', r.approver ? `${r.approver}${r.approver_decided_at ? ` · decided ${dateTime(r.approver_decided_at)}` : ''}` : r.batch_ref ? 'Issued directly by Finance' : 'Finance'] as [string, string]] : []),
            ...(r.department ? [['Department float', `${r.department}${r.batch_ref ? ` · ${r.batch_ref}` : ''}`] as [string, string]] : []),
            ['Description', r.description || '—']]} />
          {r.kind === 'petty_cash' && !r.batch_ref && <PettySteps status={r.status} approver={r.approver} />}
          {(canDecide || asApprover) && <Field label="Note" hint="Required to reject.">{(fid) => <textarea id={fid} className="input h-20 py-2" value={note} onChange={(x) => setNote(x.target.value)} />}</Field>}
          <section><h3 className="mb-3 font-semibold">Approval timeline</h3><Timeline events={data.events} /></section>
        </div>
      )}
    </Drawer>
  )
}

/** Where a petty-cash request is: requester → approver → Finance. */
function PettySteps({ status, approver }: { status: string; approver?: string }) {
  const rejected = status === 'Rejected'
  const step = ['Approved', 'Fulfilled'].includes(status) ? 3 : status === 'Pending approval' ? 2 : status === 'Awaiting approver' ? 1 : 0
  const steps = ['Submitted', `${approver ?? 'Approver'} approves`, 'Finance final approval']
  return (
    <ol className="grid grid-cols-3 gap-2 text-[12px]">
      {steps.map((t, i) => {
        const done = i < step || (i === 0 && step > 0)
        const now = i === step && !rejected
        return (
          <li key={t} className={`rounded-xl border px-3 py-2 ${done ? 'border-ink-strong bg-muted font-medium text-ink-strong' : now ? 'border-ink-3 text-ink-strong' : 'border-line text-ink-3'}`}>
            <span className="block text-[11px] text-ink-3">Step {i + 1}{done ? ' · done' : now ? ' · now' : ''}</span>{t}
          </li>
        )
      })}
    </ol>
  )
}

export const vehicleCols = [
  { key: 'registration', header: 'Registration', className: 'font-medium' }, { key: 'make', header: 'Make and model', render: (r: any) => `${r.make} ${r.model}` },
  { key: 'year', header: 'Year' }, { key: 'vtype', header: 'Type' }, { key: 'mileage', header: 'Mileage', align: 'right' as const, render: (r: any) => r.mileage ? `${num(r.mileage)} km` : '—' },
  { key: 'last_service', header: 'Last service', render: (r: any) => date(r.last_service) },
  { key: 'next_service', header: 'Next service due', render: (r: any) => <span className={r.next_service && r.next_service < todayISO() ? 'font-medium text-error' : ''}>{date(r.next_service)}{r.next_service && r.next_service < todayISO() ? ' · Overdue' : ''}</span> },
  { key: 'open_jobs', header: 'Status', render: (r: any) => r.open_jobs > 0 ? <Badge tone="warning" icon={Wrench}>In garage</Badge> : <StatusBadge status={r.status} /> },
]

/** Fleet register (Fleet Managers): drivers, service status and open driver reports as well. */
export const fleetVehicleCols = [
  vehicleCols[0], vehicleCols[1], vehicleCols[4],
  { key: 'drivers', header: 'Driver', render: (r: any) => r.drivers || <span className="text-ink-3">Unassigned</span> },
  { key: 'service_status', header: 'Service', render: (r: any) => <span className="inline-flex flex-col"><StatusBadge status={r.service_status} />{r.service_due && <span className="text-[11px] text-ink-3">{date(r.service_due)}</span>}</span> },
  { key: 'km_left', header: 'Km to service', align: 'right' as const, render: (r: any) => r.km_left == null ? '—' : <span className={`tabular ${r.km_left < 0 ? 'font-medium text-error' : r.km_left <= 1000 ? 'text-warning' : ''}`}>{`${r.km_left.toLocaleString()} km`}</span> },
  { key: 'open_issues', header: 'Open reports', align: 'right' as const, render: (r: any) => r.open_issues ? <Badge tone="warning">{r.open_issues}</Badge> : '—' },
  vehicleCols[7],
]
