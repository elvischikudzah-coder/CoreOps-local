import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Banknote, ChevronRight, CheckCircle2, Clock, Download, FileCheck, Gauge, Percent, Receipt, Wallet, XCircle } from 'lucide-react'
import { api, qs } from '@/shared/lib/api'
import { ChartCard, ChartGrid } from '@/shared/components/charts'
import { Badge, Card, Column, DataTable, Field, Modal, PageHeader, StatCard, StatGrid, StatusBadge, Tabs, useApi, useMutate } from '@/shared/components/ui'
import { date, dateTime, money, num, relative, todayISO } from '@/shared/lib/format'
import { useCan, useMe } from '@/app/session'
import { ExpenseDrawer, RequestDrawer } from '@/features/common/shared'
import { ReviewPerson } from '@/features/receipts/review'
import { UserAvatar } from '@/shared/components/avatar'
import { DateInput } from '@/shared/components/pickers'

const usd = (v: number) => money(v)

/** Rows counted by a field (for donuts), largest first. */
const countBy = (rows: any[] | undefined, key: (r: any) => string | null | undefined) =>
  Object.entries((rows ?? []).reduce((m: Record<string, number>, r) => { const k = key(r) ?? 'Unknown'; m[k] = (m[k] ?? 0) + 1; return m }, {}))
    .map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
/** Rows counted per month of a date field (oldest first, last 12 months that have data). */
const perMonth = (rows: any[] | undefined, date: (r: any) => string | null | undefined) =>
  Object.entries((rows ?? []).reduce((m: Record<string, number>, r) => { const d = date(r); if (d) { const k = d.slice(0, 7); m[k] = (m[k] ?? 0) + 1 } return m }, {}))
    .sort((a, b) => a[0].localeCompare(b[0])).slice(-12).map(([name, value]) => ({ name, value }))

const finExpenseCols: Column<any>[] = [
  { key: 'reference', header: 'Reference', className: 'font-medium' },
  { key: 'employee', header: 'Employee' },
  { key: 'department', header: 'Department' },
  { key: 'merchant', header: 'Merchant' },
  { key: 'category', header: 'Category' },
  { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) },
  { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
  { key: 'processing', header: 'Processing', render: (r) => <Badge tone={r.processing === 'Auto' ? 'blue' : 'neutral'}>{r.processing}</Badge> },
  { key: 'expense_date', header: 'Date', render: (r) => date(r.expense_date) },
]

export function Dashboard() {
  const me = useMe()
  const { data, isLoading } = useApi<any>('/api/finance/dashboard')
  const nav = useNavigate()
  const [open, setOpen] = useState<string | null>(null)
  const c = data?.cards ?? {}
  const months: number[] = (data?.over_time ?? []).map((m: any) => Number(m.value) || 0)
  const avg = months.length ? months.reduce((a, b) => a + b, 0) / months.length : 0
  return (
    <>
      <PageHeader hero title={`Welcome back, ${me.user.name.split(' ')[0]}`} description="Exceptions first: only what needs a person reaches you. Everything within policy is processed automatically." />
      <StatGrid>
        <StatCard label="Open exceptions" value={num(c.open_exceptions)} hint={`${num(c.pending)} awaiting approval in total`} icon={AlertTriangle} tone="warning" onClick={() => nav('/f/exceptions/review')} />
        <StatCard label="Spend this month" to="/f/expenses" value={usd(c.spend_month)} icon={Receipt} featured trend={months} rows={[['Monthly average', usd(avg)], ['Highest month', usd(months.length ? Math.max(...months) : 0)]]} />
        <StatCard label="Awaiting payment" value={usd(data?.awaiting_payment)} icon={Banknote} onClick={() => nav('/f/payments/pending')} />
        <StatCard label="Auto-processed rate" to="/f/stats" value={`${num(c.auto_rate)}%`} icon={Gauge} tone="success" />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Total spend" description="Track company spend over time" panelLabel="Spend by month" data={data?.over_time} kind="line" loading={isLoading} format={usd} />
        <ChartCard title="Spend by department" data={data?.by_department} kind="hbar" loading={isLoading} format={usd} />
        <ChartCard title="Auto vs manual processing" description="Number of expenses" data={data?.auto_manual} kind="hbar" loading={isLoading} />
        <ChartCard title="Exceptions by type" data={data?.exception_types} kind="hbar" loading={isLoading} />
      </ChartGrid>
      <h2 className="mb-3 font-sans text-lg font-medium text-ink-strong">Needs your action</h2>
      <DataTable loading={isLoading} rows={data?.top_exceptions} onRowClick={(r) => setOpen(r.id)} emptyTitle="Nothing needs your action" emptyText="All submitted expenses are within policy." columns={[
        { key: 'reference', header: 'Reference', className: 'font-medium' }, { key: 'employee', header: 'Employee' }, { key: 'merchant', header: 'Merchant' },
        { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) },
        { key: 'exception_reason', header: 'Reason', render: (r) => r.exception_reason ? <Badge tone="warning" icon={AlertTriangle}>{r.exception_reason}</Badge> : 'Above auto-approve amount' },
        { key: 'created_at', header: 'Age', render: (r) => relative(r.created_at) },
      ]} />
      <div className="mt-6" />
      <h2 className="mb-3 font-sans text-lg font-medium text-ink-strong">Recent payments</h2>
      <DataTable loading={isLoading} rows={data?.recent_payments} rowKey="created_at" columns={[
        { key: 'payee', header: 'Payee' }, { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) },
        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'paid_at', header: 'Paid', render: (r) => date(r.paid_at) },
      ]} />
      <ExpenseDrawer id={open} onClose={() => setOpen(null)} financeMode />
    </>
  )
}

export function ExceptionsOverview() {
  const { data, isLoading } = useApi<any>('/api/finance/exceptions')
  const nav = useNavigate()
  const items = data?.items ?? []
  const n = (f: (r: any) => boolean) => items.filter(f).length
  const [open, setOpen] = useState<string | null>(null)
  return (
    <>
      <PageHeader title="Exceptions" description="Expenses that broke a policy rule or are above the auto-approve amount." />
      <StatGrid source={items}>
        <StatCard label="Open" of={() => true} value={num(items.length)} icon={AlertTriangle} tone="warning" onClick={() => nav('/f/exceptions/review')} />
        <StatCard label="Missing receipt" to="/f/exceptions/review" of={(r) => r.exception_reason === 'Missing receipt'} value={num(n((r) => r.exception_reason === 'Missing receipt'))} icon={Receipt} />
        <StatCard label="Policy limits" to="/f/exceptions/review" of={(r) => r.exception_reason?.startsWith('Over')} value={num(n((r) => r.exception_reason?.startsWith('Over')))} icon={XCircle} tone="error" />
        <StatCard label="Resolved this week" value={num(data?.resolved_week)} icon={CheckCircle2} tone="success" onClick={() => nav('/f/exceptions/resolved')} />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Open items by type" data={data?.by_type} kind="hbar" loading={isLoading} />
        <Card title="Requests waiting for approval" description="Purchase, travel and other employee requests">
          {(data?.requests ?? []).length === 0 ? <p className="text-ink-2">No requests waiting.</p> : (
            <ul className="divide-y divide-line">
              {data.requests.map((r: any) => (
                <li key={r.id}><RequestRow r={r} /></li>
              ))}
            </ul>
          )}
        </Card>
      </ChartGrid>
      <DataTable loading={isLoading} rows={items.slice(0, 10)} columns={queueCols} onRowClick={(r) => setOpen(r.id)} emptyTitle="No open exceptions" />
      <ExpenseDrawer id={open} onClose={() => setOpen(null)} financeMode />
    </>
  )
}

function RequestRow({ r }: { r: any }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="flex w-full cursor-pointer items-center justify-between gap-3 py-3 text-left hover:bg-primary-tint/50" onClick={() => setOpen(true)}>
        <span className="min-w-0"><span className="block truncate font-medium">{r.title}</span><span className="text-xs text-ink-2">{r.reference} · {r.employee} · {r.req_type}</span></span>
        <span className="tabular shrink-0">{r.amount !== null ? money(r.amount, r.currency) : '—'}</span>
      </button>
      <RequestDrawer id={open ? r.id : null} onClose={() => setOpen(false)} financeMode />
    </>
  )
}

const queueCols: Column<any>[] = [
  { key: 'reference', header: 'Reference', className: 'font-medium' },
  { key: 'employee', header: 'Employee' },
  { key: 'department', header: 'Department' },
  { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) },
  { key: 'exception_reason', header: 'Reason', render: (r) => r.exception_reason ? <Badge tone="warning" icon={AlertTriangle}>{r.exception_reason}</Badge> : <span className="text-ink-2">Above auto-approve amount</span> },
  { key: 'age_days', header: 'Age', align: 'right', render: (r) => `${r.age_days ?? 0} d` },
  { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
]

export function ExceptionQueue({ state }: { state: 'open' | 'resolved' }) {
  const { data, isLoading, error, refetch } = useApi<any>(`/api/finance/exceptions?state=${state}`)
  const [open, setOpen] = useState<string | null>(null)
  const [tab, setTab] = useState('All')
  const items = data?.items ?? []
  const reasons = ['All', ...Array.from(new Set(items.map((r: any) => r.exception_reason ?? 'Above auto-approve amount'))) as string[]]
  const shown = tab === 'All' ? items : items.filter((r: any) => (r.exception_reason ?? 'Above auto-approve amount') === tab)
  const cols = state === 'resolved' ? [...queueCols.slice(0, 5), { key: 'decided_by', header: 'Resolved by' }, { key: 'decided_at', header: 'Resolved', render: (r: any) => date(r.decided_at) }, queueCols[6]] : queueCols
  return (
    <>
      <PageHeader title={state === 'open' ? 'Needs review' : 'Resolved exceptions'} description={state === 'open' ? 'Open an item to see the receipt beside the details, then approve or reject with a note.' : 'Exceptions that have been decided. Read only.'} />
      <Tabs label="Filter by reason" value={tab} onChange={setTab} tabs={reasons.map((r) => ({ value: r, label: r, count: r === 'All' ? items.length : items.filter((x: any) => (x.exception_reason ?? 'Above auto-approve amount') === r).length }))} />
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={shown} columns={cols} onRowClick={(r) => setOpen(r.id)} searchKeys={['reference', 'employee', 'merchant']} exportName={`exceptions-${state}`} emptyTitle="Nothing in this queue" />
      <ExpenseDrawer id={open} onClose={() => setOpen(null)} financeMode />
    </>
  )
}

export function ExpensesOverview() {
  const { data, isLoading } = useApi<any>('/api/finance/expenses')
  const [open, setOpen] = useState<string | null>(null)
  const nav = useNavigate()
  const c = (names: string[]) => (data?.cards ?? []).filter((x: any) => names.includes(x.name)).reduce((s: any, x: any) => ({ count: s.count + x.count, amount: s.amount + x.amount }), { count: 0, amount: 0 })
  return (
    <>
      <PageHeader title="Expenses" description="Company-wide expense activity." />
      <StatGrid>
        <StatCard label="Total (approved and paid)" to="/f/expenses/all" value={usd(c(['Approved', 'Auto-approved', 'Paid']).amount)} icon={Receipt} />
        <StatCard label="Pending approval" value={num(c(['Pending approval']).count)} hint={usd(c(['Pending approval']).amount)} icon={Clock} tone="warning" onClick={() => nav('/f/exceptions/review')} />
        <StatCard label="Approved, not paid" to="/f/payments/pending" value={num(c(['Approved', 'Auto-approved']).count)} icon={CheckCircle2} tone="success" />
        <StatCard label="Paid" to="/f/payments/paid" value={num(c(['Paid']).count)} hint={usd(c(['Paid']).amount)} icon={Banknote} />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Spend by month" data={data?.by_month} loading={isLoading} format={usd} />
        <ChartCard title="Spend by category" data={data?.by_category} kind="hbar" loading={isLoading} format={usd} />
      </ChartGrid>
      <DataTable loading={isLoading} rows={(data?.items ?? []).slice(0, 10)} columns={finExpenseCols} onRowClick={(r) => setOpen(r.id)} />
      <ExpenseDrawer id={open} onClose={() => setOpen(null)} financeMode />
    </>
  )
}

export function AllExpenses() {
  const [status, setStatus] = useState('all')
  const { data, isLoading, error, refetch } = useApi<any>(`/api/finance/expenses?status=${status}`)
  const [open, setOpen] = useState<string | null>(null)
  return (
    <>
      <PageHeader title="All expenses" description="Every submitted expense in the company." />
      <Tabs label="Status" value={status} onChange={setStatus} tabs={[{ value: 'all', label: 'All' }, { value: 'pending', label: 'Pending' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }]} />
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={data?.items} columns={finExpenseCols} onRowClick={(r) => setOpen(r.id)} searchKeys={['reference', 'employee', 'merchant', 'department', 'category']} exportName="all-expenses" />
      <ExpenseDrawer id={open} onClose={() => setOpen(null)} financeMode />
    </>
  )
}

export function ByDepartment() {
  const nav = useNavigate()
  const { data, isLoading } = useApi<any>('/api/finance/by-department')
  return (
    <>
      <PageHeader title="Spend by department" description="Open a department to see its people and their receipts." />
      <ChartGrid>
        <ChartCard title="Total by department" data={(data?.items ?? []).map((r: any) => ({ name: r.department, value: r.total }))} kind="hbar" loading={isLoading} format={usd} />
        <ChartCard title="Claims by department" description="Number of claims" data={(data?.items ?? []).map((r: any) => ({ name: r.department, value: r.claims }))} kind="hbar" loading={isLoading} to="/f/expenses/all" />
      </ChartGrid>
      <DataTable loading={isLoading} rows={data?.items} rowKey="department_id" exportName="spend-by-department" onRowClick={(r) => nav(`/f/expenses/by-department/${r.department_id}`)} columns={[
        { key: 'department', header: 'Department', className: 'font-medium', render: (r) => <span className="inline-flex items-center gap-1.5">{r.department}<ChevronRight aria-hidden className="h-3.5 w-3.5 text-ink-3" /></span> },
        { key: 'employees', header: 'Employees', align: 'right' }, { key: 'claims', header: 'Claims', align: 'right' },
        { key: 'total', header: 'Total', align: 'right', render: (r) => usd(r.total) }, { key: 'avg_per_employee', header: 'Avg per employee', align: 'right', render: (r) => usd(r.avg_per_employee) },
        { key: 'top_category', header: 'Top category' },
      ]} />
    </>
  )
}

/** People columns shared by By employee and a department's page; rows open the person's receipts. */
const peopleCols = (withDept: boolean): Column<any>[] => [
  { key: 'employee', header: 'Employee', className: 'font-medium', render: (r) => (
    <span className="inline-flex items-center gap-2.5">
      <UserAvatar id={r.id} name={r.employee} avatar={r.avatar} head={r.is_head} size={32} />
      <span>{r.employee}{r.job_title ? <span className="block text-xs font-normal text-ink-2">{r.job_title}</span> : null}</span>
    </span>
  ) },
  ...(withDept ? [{ key: 'department', header: 'Department' } as Column<any>] : []),
  { key: 'claims', header: 'Claims', align: 'right' },
  { key: 'total', header: 'Claimed', align: 'right', render: (r) => usd(r.total) },
  { key: 'receipts', header: 'Receipts', align: 'right', render: (r) => <span className="tabular">{num(r.receipts)}{r.unread_files ? <span className="text-ink-3"> +{r.unread_files}</span> : null}</span> },
  { key: 'waiting', header: 'To review', align: 'right', render: (r) => r.waiting ? <Badge tone="warning">{num(r.waiting)}</Badge> : <span className="text-ink-3">—</span> },
  { key: 'rejected_pct', header: 'Rejected', align: 'right', render: (r) => `${r.rejected_pct}%` },
  { key: 'last_claim', header: 'Last claim', render: (r) => date(r.last_claim) },
]

export function ByEmployee() {
  const nav = useNavigate()
  const { data, isLoading } = useApi<any>('/api/finance/by-employee')
  const rows: any[] = data?.items ?? []
  return (
    <>
      <PageHeader title="Spend by employee" description="Every employee. Open one to see their receipts month by month and review them." />
      <ChartGrid>
        <ChartCard title="Top spenders" data={rows.filter((r) => r.total > 0).slice(0, 10).map((r: any) => ({ name: r.employee, value: r.total }))} kind="hbar" loading={isLoading} format={usd} />
        <ChartCard title="Spend by department" data={Object.entries(rows.reduce((m: Record<string, number>, r: any) => { m[r.department] = (m[r.department] ?? 0) + (r.total || 0); return m }, {})).map(([name, value]) => ({ name, value }))} kind="hbar" loading={isLoading} format={usd} to="/f/expenses/by-department" />
      </ChartGrid>
      <DataTable loading={isLoading} rows={rows} searchKeys={['employee', 'department', 'email']} exportName="spend-by-employee" onRowClick={(r) => nav(`/f/expenses/by-employee/${r.id}`)} columns={peopleCols(true)} />
    </>
  )
}

export function DepartmentPeople({ id }: { id: string }) {
  const nav = useNavigate()
  const { data, isLoading, error } = useApi<any>(`/api/finance/departments/${id}`)
  const rows: any[] = data?.items ?? []
  const sum = (k: string) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0)
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-4 text-[13px]">
        <Link to={`/f/expenses/by-department/${id}`} className="link inline-flex items-center gap-1"><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Department dashboard</Link>
        <Link to="/f/expenses/by-department" className="link">All departments</Link>
      </div>
      <PageHeader title={data?.department?.name ?? 'Department'} description="People in this department. Open someone to see their receipts month by month." />
      {error && <Card><p className="text-sm text-error">{error.message}</p></Card>}
      <StatGrid>
        <StatCard label="People" value={num(rows.length)} featured hint={`${num(rows.filter((r) => r.claims > 0).length)} with claims`} />
        <StatCard label="Claimed" to="/f/expenses/all" value={usd(sum('total'))} hint={`${num(sum('claims'))} claims`} />
        <StatCard label="Receipts" to="/f/ocr/review" value={num(sum('receipts'))} hint={sum('unread_files') ? `${num(sum('unread_files'))} files not read yet` : undefined} />
        <StatCard label="Waiting for review" to="/f/ocr/review" value={num(sum('waiting'))} tone={sum('waiting') ? 'warning' : undefined} />
      </StatGrid>
      <DataTable loading={isLoading} rows={rows} searchKeys={['employee', 'email']} exportName={`department-${data?.department?.name ?? id}`} emptyTitle="Nobody in this department"
        onRowClick={(r) => nav(`/f/expenses/by-employee/${r.id}`)} columns={peopleCols(false)} />
    </>
  )
}

/** Expenses → By employee → one person: their receipts by month, opening the review viewer. */
export function EmployeeReceipts({ id }: { id: string }) {
  return <ReviewPerson id={id} from="employees" />
}

export function Receipts() {
  const { data, isLoading, error, refetch } = useApi<any>('/api/finance/receipts')
  return (
    <>
      <PageHeader title="All receipts" description="Receipts from all users. Open a file to view the original evidence." />
      <ChartGrid>
        <ChartCard title="Receipts uploaded" description="By month" data={perMonth(data?.items, (r) => r.created_at)} kind="line" loading={isLoading} />
        <ChartCard title="Receipts by status" data={data?.by_status} kind="hbar" loading={isLoading} to="/f/ocr/review" />
      </ChartGrid>
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={data?.items} searchKeys={['employee', 'merchant', 'original_name', 'expense']} exportName="receipts" columns={[
        { key: 'original_name', header: 'File', render: (r) => <a className="link" href={`/api/receipts/${r.id}/file`} target="_blank" rel="noreferrer">{r.original_name}</a> },
        { key: 'employee', header: 'Employee' }, { key: 'merchant', header: 'Merchant' },
        { key: 'amount', header: 'Total', align: 'right', render: (r) => r.amount !== null ? money(r.amount, r.currency) : '—' },
        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'expense', header: 'Linked expense' },
        { key: 'created_at', header: 'Uploaded', render: (r) => dateTime(r.created_at) },
      ]} />
    </>
  )
}

export function Payments({ status }: { status: 'all' | 'pending' | 'paid' }) {
  const { data, isLoading, error, refetch } = useApi<any>(`/api/finance/payments?status=${status}`)
  const can = useCan()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [paying, setPaying] = useState<any>(null)
  const [ref, setRef] = useState('')
  const c = data?.cards ?? {}
  const pay = async () => {
    const ok = await run(() => api(`/api/finance/payments/${paying.id}/pay`, { body: { reference: ref } }), 'Payment recorded as paid.')
    if (ok) { setPaying(null); setRef(''); qc.invalidateQueries() }
  }
  return (
    <>
      <PageHeader title={status === 'pending' ? 'Pending payments' : status === 'paid' ? 'Paid' : 'Payments'} description="Approved items are queued here automatically. Bank payment files are not part of this local build — record the bank reference when you pay." />
      {status === 'all' && (
        <>
          <StatGrid source={data?.items} dateOf={(r) => r.paid_at ?? r.created_at}>
            <StatCard label="Due now" to="/f/payments/pending" of={(r) => r.status === 'Scheduled'} measure={(r) => r.amount} money value={usd(c.due)} hint={`${num(c.scheduled_count)} payments`} icon={Clock} tone="warning" />
            <StatCard label="Paid this month" to="/f/payments/paid" of={(r) => r.status === 'Paid'} measure={(r) => r.amount} money value={usd(c.paid_month)} icon={CheckCircle2} tone="success" />
            <StatCard label="Failed" to="/f/payments" of={(r) => r.status === 'Failed'} value={num(c.failed)} icon={XCircle} tone="error" />
            <StatCard label="Payment queue" to="/f/payments/pending" of={(r) => r.status === 'Scheduled'} value={num(c.scheduled_count)} icon={Wallet} />
          </StatGrid>
          <ChartGrid>
            <ChartCard title="Paid vs pending over time" data={data?.over_time} series={[{ key: 'paid', label: 'Paid' }, { key: 'pending', label: 'Pending' }]} loading={isLoading} format={usd} />
          </ChartGrid>
        </>
      )}
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={data?.items} searchKeys={['payee', 'source_ref', 'reference']} exportName={`payments-${status}`} columns={[
        { key: 'source_ref', header: 'For', className: 'font-medium' }, { key: 'source_type', header: 'Type', render: (r) => ({ expense: 'Expense', petty_cash: 'Petty cash', garage_invoice: 'Garage invoice' } as any)[r.source_type] },
        { key: 'payee', header: 'Payee' }, { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) },
        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        status === 'paid' ? { key: 'reference', header: 'Payment reference' } : { key: 'age_days', header: 'Age', align: 'right', render: (r) => `${r.age_days} d` },
        { key: 'paid_at', header: 'Paid', render: (r) => date(r.paid_at) },
        { key: 'act', header: '', sortable: false, render: (r) => r.status === 'Scheduled' && can('fin.payments', 'manage') ? <button className="btn-secondary btn-sm" onClick={(e) => { e.stopPropagation(); setPaying(r) }}>Mark paid</button> : null },
      ]} />
      <Modal open={!!paying} onClose={() => setPaying(null)} title="Record payment" footer={<><button className="btn-secondary" onClick={() => setPaying(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={pay}>Mark as paid</button></>}>
        {paying && <div className="space-y-4"><p>Pay <b>{paying.payee}</b> <span className="tabular">{money(paying.amount, paying.currency)}</span> for {paying.source_ref}.</p>
          <Field label="Bank or transfer reference" hint="Leave empty to generate one.">{(id) => <input id={id} className="input" value={ref} onChange={(e) => setRef(e.target.value)} />}</Field></div>}
      </Modal>
    </>
  )
}

export function PettyCash() {
  const { data, isLoading } = useApi<any>('/api/finance/petty-cash')
  const [open, setOpen] = useState<string | null>(null)
  const [tab, setTab] = useState('Pending approval')
  const items = data?.items ?? []
  const sum = (s: string[]) => items.filter((r: any) => s.includes(r.status)).reduce((a: number, r: any) => a + r.amount, 0)
  return (
    <>
      <PageHeader title="Petty cash" description="Approve requests to issue a float. Issued floats appear in Payments." />
      <StatGrid source={items}>
        <StatCard label="Open requests" of={(r) => r.status === 'Pending approval'} value={num(items.filter((r: any) => r.status === 'Pending approval').length)} icon={Clock} tone="warning" />
        <StatCard label="Approved, not issued" of={(r) => r.status === 'Approved'} measure={(r) => r.amount} money value={usd(sum(['Approved']))} icon={CheckCircle2} />
        <StatCard label="Issued" to="/f/payments/paid" of={(r) => r.status === 'Fulfilled'} measure={(r) => r.amount} money value={usd(sum(['Fulfilled']))} icon={Wallet} tone="success" />
        <StatCard label="Rejected" of={(r) => r.status === 'Rejected'} value={num(items.filter((r: any) => r.status === 'Rejected').length)} icon={XCircle} tone="error" />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Issued by custodian" data={data?.by_custodian} kind="hbar" loading={isLoading} format={usd} />
        <ChartCard title="Requests by status" data={countBy(items, (r) => r.status)} kind="hbar" loading={isLoading} />
      </ChartGrid>
      <Tabs label="Status" value={tab} onChange={setTab} tabs={['Pending approval', 'Approved', 'Fulfilled', 'Rejected', 'All'].map((t) => ({ value: t, label: t === 'Fulfilled' ? 'Issued' : t }))} />
      <DataTable loading={isLoading} rows={tab === 'All' ? items : items.filter((r: any) => r.status === tab)} onRowClick={(r) => setOpen(r.id)} searchKeys={['reference', 'employee', 'title']} exportName="petty-cash" columns={[
        { key: 'reference', header: 'Reference', className: 'font-medium' }, { key: 'employee', header: 'Employee' }, { key: 'title', header: 'Purpose' },
        { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) }, { key: 'needed_by', header: 'Needed by', render: (r) => date(r.needed_by) },
        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
      ]} />
      <RequestDrawer id={open} onClose={() => setOpen(null)} financeMode />
    </>
  )
}

export function GarageInvoices() {
  const { data, isLoading } = useApi<any>('/api/finance/garage-invoices')
  const can = useCan()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [tab, setTab] = useState('Submitted')
  const items = data?.items ?? []
  const decide = async (id: string, decision: string) => {
    const ok = await run(() => api(`/api/finance/garage-invoices/${id}/decision`, { body: { decision } }), decision === 'approve' ? 'Invoice approved and queued for payment.' : 'Invoice disputed. The garage can respond.')
    if (ok) qc.invalidateQueries()
  }
  const sum = (s: string) => items.filter((r: any) => r.invoice_status === s).reduce((a: number, r: any) => a + r.total, 0)
  return (
    <>
      <PageHeader title="Garage invoices" description="Invoices submitted by the garage for completed jobs." />
      <StatGrid source={items} dateOf={(r) => r.completed_at ?? r.opened_at}>
        <StatCard label="Pending review" of={(r) => r.invoice_status === 'Submitted'} measure={(r) => r.total} money value={usd(sum('Submitted'))} icon={Clock} tone="warning" />
        <StatCard label="Approved" of={(r) => r.invoice_status === 'Approved'} measure={(r) => r.total} money value={usd(sum('Approved'))} icon={CheckCircle2} />
        <StatCard label="Paid" to="/f/payments/paid" of={(r) => r.invoice_status === 'Paid'} measure={(r) => r.total} money value={usd(sum('Paid'))} icon={Banknote} tone="success" />
        <StatCard label="Total value" of={() => true} measure={(r) => r.total} money value={usd(items.reduce((a: number, r: any) => a + r.total, 0))} icon={FileCheck} />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Cost by vehicle" data={data?.by_vehicle} kind="hbar" loading={isLoading} format={usd} />
        <ChartCard title="Invoices by status" data={countBy(items, (r) => r.invoice_status)} kind="hbar" loading={isLoading} to="/f/payments" />
      </ChartGrid>
      <Tabs label="Status" value={tab} onChange={setTab} tabs={['Submitted', 'Approved', 'Paid', 'Disputed'].map((t) => ({ value: t, label: t === 'Submitted' ? 'Pending' : t, count: items.filter((r: any) => r.invoice_status === t).length }))} />
      <DataTable loading={isLoading} rows={items.filter((r: any) => r.invoice_status === tab)} exportName="garage-invoices" columns={[
        { key: 'job_number', header: 'Job', className: 'font-medium' }, { key: 'registration', header: 'Vehicle' }, { key: 'job_type', header: 'Type' },
        { key: 'parts', header: 'Parts', align: 'right', render: (r) => usd(r.parts) }, { key: 'labour', header: 'Labour', align: 'right', render: (r) => usd(r.labour) },
        { key: 'total', header: 'Total', align: 'right', render: (r) => <b>{usd(r.total)}</b> }, { key: 'completed_at', header: 'Completed', render: (r) => date(r.completed_at) },
        { key: 'act', header: '', sortable: false, render: (r) => r.invoice_status === 'Submitted' && can('fin.garage_invoices', 'approve') ? (
          <span className="flex gap-2"><button className="btn-secondary btn-sm" disabled={busy} onClick={() => decide(r.id, 'dispute')}>Dispute</button><button className="btn-primary btn-sm" disabled={busy} onClick={() => decide(r.id, 'approve')}>Approve</button></span>) : null },
      ]} />
    </>
  )
}

export function Reports() {
  const first = todayISO().slice(0, 8) + '01'
  const [from, setFrom] = useState(first)
  const [to, setTo] = useState(todayISO())
  return (
    <>
      <PageHeader title="Reports" description="Download reports as Excel workbooks." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Expense report" description="All submitted expenses in the period with status, department and processing type.">
          <div className="grid grid-cols-2 gap-4">
            <Field label="From" required>{(id) => <DateInput id={id} className="input" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
            <Field label="To" required>{(id) => <DateInput id={id} className="input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
          </div>
          <a className="btn-primary mt-5" href={`/api/finance/reports/expenses.xlsx${qs({ from, to })}`}><Download aria-hidden className="h-4 w-4" />Download Excel</a>
        </Card>
        <Card title="Other reports">
          <ul className="space-y-2 text-ink-2">
            <li>Department and employee spend: see Expenses → By department / By employee (each table exports).</li>
            <li>Garage costs: see Garage invoices.</li>
            <li>Every download is recorded in the audit log.</li>
          </ul>
        </Card>
      </div>
    </>
  )
}

export function Stats() {
  const { data, isLoading } = useApi<any>('/api/finance/stats')
  const c = data?.cards ?? {}
  return (
    <>
      <PageHeader title="Finance stats" description="Trends and category breakdown across all approved spend." />
      <StatGrid>
        <StatCard label="Total spend" to="/f/expenses/all" value={usd(c.total)} icon={Receipt} />
        <StatCard label="Claims" to="/f/expenses/all" value={num(c.claims)} icon={FileCheck} />
        <StatCard label="Average claim" to="/f/expenses/by-employee" value={usd(c.average)} icon={Wallet} />
        <StatCard label="Auto-processed" to="/f/exceptions" value={`${num(c.auto_pct)}%`} icon={Percent} tone="success" />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Spend trend" data={data?.monthly} xKey="month" series={[{ key: 'total', label: 'Total spend' }]} kind="line" loading={isLoading} format={usd} />
        <ChartCard title="Claims by status" data={data?.by_status} kind="hbar" loading={isLoading} />
      </ChartGrid>
      <DataTable loading={isLoading} rows={data?.by_category} rowKey="category" exportName="category-breakdown" columns={[
        { key: 'category', header: 'Category', className: 'font-medium' }, { key: 'count', header: 'Claims', align: 'right' },
        { key: 'total', header: 'Total', align: 'right', render: (r) => usd(r.total) }, { key: 'share', header: 'Share', align: 'right', render: (r) => `${r.share}%` },
      ]} />
    </>
  )
}
