import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { FileText, ExternalLink } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Badge, DetailList, Drawer, Field, Notice, Skeleton, StatusBadge, Timeline, useApi, useMutate } from '@/shared/components/ui'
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
          <section>
            <h3 className="mb-2 font-semibold">Receipt</h3>
            {data.receipt ? (
              <div className="space-y-2">
                <ReceiptPreview id={data.receipt.id} mime={data.receipt.mime} />
                <p className="text-xs text-ink-2">Original evidence · {data.receipt.original_name}. Values were read from the receipt on this PC (Tesseract OCR) and checked by the employee.</p>
              </div>
            ) : <p className="text-ink-2">No receipt attached.</p>}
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
  const decide = async (decision: string) => {
    const ok = await run(() => api(`/api/finance/requests/${id}/decision`, { body: { decision, note } }), decision === 'approve' ? 'Request approved.' : 'Request rejected.')
    if (ok) { qc.invalidateQueries(); onClose() }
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
      footer={r && (canDecide ? (
        <>
          <button className="btn-secondary" disabled={busy || !note.trim()} onClick={() => decide('reject')}>Reject</button>
          <button className="btn-primary" disabled={busy} onClick={() => decide('approve')}>{r.kind === 'petty_cash' ? 'Approve and issue float' : 'Approve'}</button>
        </>
      ) : !financeMode && r.user_id === me.user.id && ['Draft', 'Pending approval'].includes(r.status) ? <button className="btn-secondary" disabled={busy} onClick={cancel}>Cancel request</button> : null)}
    >
      {isLoading || !r ? <Skeleton className="h-40" /> : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-muted px-4 py-3"><p className="text-xs text-ink-2">Requested</p><p className="tabular text-xl font-semibold">{r.amount !== null ? money(r.amount, r.currency) : '—'}</p></div>
            <div className="rounded-lg bg-muted px-4 py-3"><p className="text-xs text-ink-2">Needed by</p><p className="text-xl font-semibold">{date(r.needed_by)}</p></div>
          </div>
          <DetailList items={[['Employee', r.employee], ['Type', r.req_type], ['Submitted', dateTime(r.created_at)], ['Last updated', dateTime(r.updated_at)], ['Description', r.description || '—']]} />
          {canDecide && <Field label="Note" hint="Required to reject.">{(fid) => <textarea id={fid} className="input h-20 py-2" value={note} onChange={(x) => setNote(x.target.value)} />}</Field>}
          <section><h3 className="mb-3 font-semibold">Approval timeline</h3><Timeline events={data.events} /></section>
        </div>
      )}
    </Drawer>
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
  { key: 'open_issues', header: 'Open reports', align: 'right' as const, render: (r: any) => r.open_issues ? <Badge tone="warning">{r.open_issues}</Badge> : '—' },
  vehicleCols[7],
]
