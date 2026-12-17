import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Banknote, Building2, Users, ExternalLink, FileText, ChevronRight, CheckCircle2, Clock, Download, FileCheck, Gauge, Percent, Receipt, Wallet, XCircle } from 'lucide-react'
import { api, qs } from '@/shared/lib/api'
import { ChartCard, ChartGrid } from '@/shared/components/charts'
import { Badge, Card, Column, DataTable, DetailList, Drawer, Field, Modal, Notice, PageHeader, StatCard, StatGrid, StatusBadge, Tabs, useApi, useMutate, useOpenParam } from '@/shared/components/ui'
import { date, dateTime, money, num, relative, todayISO } from '@/shared/lib/format'
import { useCan, useMe } from '@/app/session'
import { ExpenseDrawer, approvedBy, ReceiptPanel, ReceiptPreview, RequestDrawer } from '@/features/common/shared'
import { ReviewPerson } from '@/features/receipts/review'
import { UserAvatar } from '@/shared/components/avatar'
import { DateInput, Select } from '@/shared/components/pickers'
import { ForYouCard } from '@/shared/components/for-you'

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
  { key: 'decided_by', header: 'Approved by', render: (r) => (['Auto-approved', 'Approved', 'Paid'].includes(r.status) ? approvedBy(r) ?? '—' : '—') },
  { key: 'expense_date', header: 'Date', render: (r) => date(r.expense_date) },
]

export function Dashboard() {
  const me = useMe()
  const { data, isLoading } = useApi<any>('/api/finance/dashboard')
  const nav = useNavigate()
  const [open, setOpen] = useState<string | null>(null)
  const [pay, setPay] = useState<any>(null)
  const c = data?.cards ?? {}
  const months: number[] = (data?.over_time ?? []).map((m: any) => Number(m.value) || 0)
  const avg = months.length ? months.reduce((a, b) => a + b, 0) / months.length : 0
  return (
    <>
      <PageHeader hero title={`Welcome back, ${me.user.name.split(' ')[0]}`} description="Exceptions first: only what needs a person reaches you. Everything else is approved automatically, for you to confirm." />
      <StatGrid>
        <StatCard label="Open exceptions" value={num(c.open_exceptions)} hint={`${num(c.pending)} awaiting approval in total`} icon={AlertTriangle} tone="warning" onClick={() => nav('/finance/exceptions/review')} />
        <StatCard label="Spend this month" to="/finance/expenses" value={usd(c.spend_month)} icon={Receipt} period="month" trend={months} rows={[['Monthly average', usd(avg)], ['Highest month', usd(months.length ? Math.max(...months) : 0)]]} />
        <StatCard label="Awaiting payment" value={usd(data?.awaiting_payment)} icon={Banknote} onClick={() => nav('/finance/payments/pending')} />
        <StatCard label="Auto-processed rate" to="/finance/stats" value={`${num(c.auto_rate)}%`} icon={Gauge} tone="success" />
      </StatGrid>
      <div className="mb-6 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <ForYouCard />
        <ChartCard title="Total spend" description="Track company spend over time" panelLabel="Spend by month" data={data?.over_time} kind="line" loading={isLoading} format={usd} />
        <ChartCard title="Spend by department" data={data?.by_department} kind="hbar" loading={isLoading} format={usd} />
      </div>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
      <section className="min-w-0">
      <h2 className="mb-3 font-sans text-lg font-medium text-ink-strong">Needs your action</h2>
      <DataTable loading={isLoading} rows={data?.top_exceptions} onRowClick={(r) => setOpen(r.id)} emptyTitle="Nothing needs your action" emptyText="Nothing is missing a receipt or looks like a duplicate." columns={[
        { key: 'reference', header: 'Reference', className: 'font-medium' }, { key: 'employee', header: 'Employee' }, { key: 'merchant', header: 'Merchant' },
        { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) },
        { key: 'exception_reason', header: 'Reason', render: (r) => r.exception_reason ? <Badge tone="warning" icon={AlertTriangle}>{r.exception_reason}</Badge> : 'Above auto-approve amount' },
        { key: 'created_at', header: 'Age', render: (r) => relative(r.created_at) },
      ]} />
      </section>
      <section className="min-w-0">
      <h2 className="mb-3 font-sans text-lg font-medium text-ink-strong">Recent payments</h2>
      <DataTable loading={isLoading} rows={data?.recent_payments} onRowClick={(r) => setPay(r)} columns={[
        { key: 'payee', header: 'Payee' }, { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) },
        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'paid_at', header: 'Paid', render: (r) => date(r.paid_at) },
      ]} />
      </section>
      </div>
      <ExpenseDrawer id={open} onClose={() => setOpen(null)} financeMode />
      <PaymentDrawer p={pay} onClose={() => setPay(null)} />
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
      <PageHeader title="Exceptions" description="Claims with no receipt, or that look like a duplicate." />
      <StatGrid source={items}>
        <StatCard label="Open" of={() => true} value={num(items.length)} icon={AlertTriangle} tone="warning" onClick={() => nav('/finance/exceptions/review')} />
        <StatCard label="Missing receipt" to="/finance/exceptions/review" of={(r) => r.exception_reason === 'Missing receipt'} value={num(n((r) => r.exception_reason === 'Missing receipt'))} icon={Receipt} />
        <StatCard label="Possible duplicate" to="/finance/exceptions/review" of={(r) => r.exception_reason === 'Possible duplicate'} value={num(n((r) => r.exception_reason === 'Possible duplicate'))} icon={XCircle} tone="error" />
        <StatCard label="Resolved this week" value={num(data?.resolved_week)} icon={CheckCircle2} tone="success" onClick={() => nav('/finance/exceptions/resolved')} />
      </StatGrid>
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <section className="min-w-0">
          <h2 className="mb-3 font-sans text-lg font-medium text-ink-strong">Open exceptions</h2>
          <DataTable loading={isLoading} rows={items.slice(0, 10)} columns={queueCols} onRowClick={(r) => setOpen(r.id)} emptyTitle="No open exceptions" />
        </section>
        <Card title="Requests waiting for approval" description="Purchase, travel and other employee requests">
          {(data?.requests ?? []).length === 0 ? <p className="text-ink-2">No requests waiting.</p> : (
            <ul className="divide-y divide-line">
              {data.requests.map((r: any) => (
                <li key={r.id}><RequestRow r={r} /></li>
              ))}
            </ul>
          )}
        </Card>
      </div>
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
      <PageHeader title="Receipts" description="What petty cash was spent on, with receipts as evidence. Nothing here is paid out." />
      <StatGrid>
        <StatCard label="Total approved" to="/finance/expenses/all" value={usd(c(['Approved', 'Auto-approved', 'Paid']).amount)} icon={Receipt} />
        <StatCard label="Pending approval" value={num(c(['Pending approval']).count)} hint={usd(c(['Pending approval']).amount)} icon={Clock} tone="warning" onClick={() => nav('/finance/exceptions/review')} />
        <StatCard label="Approved" to="/finance/expenses/all" value={num(c(['Approved', 'Auto-approved', 'Paid']).count)} icon={CheckCircle2} tone="success" />
        <StatCard label="Waiting for your confirmation" to="/finance/expenses/all" value={num(data?.unconfirmed)} hint="Approved automatically" icon={FileCheck} tone="warning" />
      </StatGrid>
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
      <PageHeader title="All receipts" description="Every submitted receipt claim in the company." />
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
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-2">
        <ChartCard title="Total by department" data={(data?.items ?? []).map((r: any) => ({ name: r.department, value: r.total }))} kind="hbar" loading={isLoading} format={usd} />
        <div className="min-w-0"><DataTable loading={isLoading} rows={data?.items} rowKey="department_id" exportName="spend-by-department" onRowClick={(r) => nav(`/finance/expenses/by-department/${r.department_id}`)} columns={[
        { key: 'department', header: 'Department', className: 'font-medium', render: (r) => <span className="inline-flex items-center gap-1.5">{r.department}<ChevronRight aria-hidden className="h-3.5 w-3.5 text-ink-3" /></span> },
        { key: 'employees', header: 'Employees', align: 'right' }, { key: 'claims', header: 'Claims', align: 'right' },
        { key: 'total', header: 'Total', align: 'right', render: (r) => usd(r.total) }, { key: 'avg_per_employee', header: 'Avg per employee', align: 'right', render: (r) => usd(r.avg_per_employee) },
        { key: 'top_category', header: 'Top category' },
      ]} /></div>
      </div>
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
      <DataTable loading={isLoading} rows={rows} searchKeys={['employee', 'department', 'email']} exportName="spend-by-employee" onRowClick={(r) => nav(`/finance/expenses/by-employee/${r.id}`)} columns={peopleCols(true)} />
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
        <Link to={`/finance/expenses/by-department/${id}`} className="link inline-flex items-center gap-1"><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Department dashboard</Link>
        <Link to="/finance/expenses/by-department" className="link">All departments</Link>
      </div>
      <PageHeader title={data?.department?.name ?? 'Department'} description="People in this department. Open someone to see their receipts month by month." />
      {error && <Card><p className="text-sm text-error">{error.message}</p></Card>}
      <StatGrid>
        <StatCard label="People" value={num(rows.length)} hint={`${num(rows.filter((r) => r.claims > 0).length)} with claims`} />
        <StatCard label="Claimed" to="/finance/expenses/all" value={usd(sum('total'))} hint={`${num(sum('claims'))} claims`} />
        <StatCard label="Receipts" to="/finance/ocr/review" value={num(sum('receipts'))} hint={sum('unread_files') ? `${num(sum('unread_files'))} files not read yet` : undefined} />
        <StatCard label="Waiting for review" to="/finance/ocr/review" value={num(sum('waiting'))} tone={sum('waiting') ? 'warning' : undefined} />
      </StatGrid>
      <DataTable loading={isLoading} rows={rows} searchKeys={['employee', 'email']} exportName={`department-${data?.department?.name ?? id}`} emptyTitle="Nobody in this department"
        onRowClick={(r) => nav(`/finance/expenses/by-employee/${r.id}`)} columns={peopleCols(false)} />
    </>
  )
}

/** Receipts → By employee → one person: their receipts by month, opening the review viewer. */
export function EmployeeReceipts({ id }: { id: string }) {
  return <ReviewPerson id={id} from="employees" />
}

export function Receipts() {
  const { data, isLoading, error, refetch } = useApi<any>('/api/finance/receipts')
  const [open, setOpen] = useState<any>(null)
  const [expense, setExpense] = useState<string | null>(null)
  return (
    <>
      <PageHeader title="All receipts" description="Receipts from all users. Open one to see the original evidence beside its details." />
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={data?.items} onRowClick={(r) => setOpen(r)} searchKeys={['employee', 'merchant', 'original_name', 'expense']} exportName="receipts" columns={[
        { key: 'original_name', header: 'File', className: 'font-medium', render: (r) => <span className="inline-flex items-center gap-2"><FileText aria-hidden className="h-4 w-4 shrink-0 text-ink-3" /><span className="max-w-[220px] truncate">{r.original_name}</span></span> },
        { key: 'employee', header: 'Employee' }, { key: 'merchant', header: 'Merchant' },
        { key: 'amount', header: 'Total', align: 'right', render: (r) => r.amount !== null ? money(r.amount, r.currency) : '—' },
        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'expense', header: 'Linked expense' },
        { key: 'created_at', header: 'Uploaded', render: (r) => dateTime(r.created_at) },
      ]} />
      <ReceiptDrawer r={expense ? null : open} onClose={() => setOpen(null)} onExpense={setExpense} />
      <ExpenseDrawer id={expense} onClose={() => setExpense(null)} financeMode />
    </>
  )
}

/** One receipt: the image on the left panel, its details on the right (same layout as an expense). */
function ReceiptDrawer({ r, onClose, onExpense }: { r: any | null; onClose: () => void; onExpense: (id: string) => void }) {
  if (!r) return null
  const kb = r.size ? (r.size >= 1048576 ? `${(r.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(r.size / 1024))} KB`) : '—'
  return (
    <Drawer open onClose={onClose} title={r.original_name} subtitle={<div className="flex flex-wrap items-center gap-2"><StatusBadge status={r.status} />{r.expense && <Badge>{r.expense}</Badge>}</div>}
      aside={<ReceiptPanel receipt={r} />}
      footer={<>
        <a href={`/api/receipts/${r.id}/file`} target="_blank" rel="noreferrer" className="btn-secondary"><ExternalLink aria-hidden className="h-4 w-4" />Open original</a>
        {r.expense_id ? <button className="btn-primary" onClick={() => onExpense(r.expense_id)}><Receipt aria-hidden className="h-4 w-4" />Open claim {r.expense}</button> : <button className="btn-primary" onClick={onClose}>Done</button>}
      </>}>
      <div className="space-y-6">
        <div className="rounded-lg bg-muted px-4 py-3">
          <p className="text-xs font-medium text-ink-2">Total</p>
          <p className="tabular text-2xl font-semibold">{r.amount !== null && r.amount !== undefined ? money(r.amount, r.currency) : '—'}</p>
          {!r.expense && <p className="text-xs text-ink-2">Not linked to a claim yet.</p>}
        </div>
        {r.status === 'Flagged' && <Notice tone="warning"><b>Flagged:</b> check this receipt against its claim before approving.</Notice>}
        <DetailList items={[
          ['Employee', r.employee], ['Employee number', r.employee_number ?? '—'], ['Department', r.department ?? '—'], ['Uploaded', dateTime(r.created_at)],
          ['Merchant', r.merchant ?? '—'], ['Category', r.category ?? '—'], ['Expense date', r.expense_date ? date(r.expense_date) : '—'], ['Expense status', r.expense_status ? <StatusBadge status={r.expense_status} /> : '—'],
          ['File', r.original_name], ['Type and size', `${r.mime === 'application/pdf' ? 'PDF' : (r.mime ?? '').replace('image/', '').toUpperCase()} · ${kb}`],
        ]} />
        <section className="lg:hidden">
          <h3 className="mb-2 font-semibold">Receipt</h3>
          <ReceiptPreview id={r.id} mime={r.mime} />
        </section>
      </div>
    </Drawer>
  )
}

export function Payments({ status }: { status: 'all' | 'pending' | 'paid' }) {
  const { data, isLoading, error, refetch } = useApi<any>(`/api/finance/payments?status=${status}`)
  const can = useCan()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [paying, setPaying] = useState<any>(null)
  const [view, setView] = useState<any>(null)
  const [ref, setRef] = useState('')
  const [disputing, setDisputing] = useState<any>(null)
  const [why, setWhy] = useState('')
  const c = data?.cards ?? {}
  const dispute = async () => {
    const ok = await run(() => api(`/api/finance/payments/${disputing.id}/dispute`, { body: { note: why } }), 'Sent back to the garage.')
    if (ok) { setDisputing(null); setWhy(''); qc.invalidateQueries() }
  }
  const pay = async () => {
    const ok = await run(() => api(`/api/finance/payments/${paying.id}/pay`, { body: { reference: ref } }), 'Payment recorded as paid.')
    if (ok) { setPaying(null); setRef(''); qc.invalidateQueries() }
  }
  return (
    <>
      <PageHeader title={status === 'pending' ? 'Pending payments' : status === 'paid' ? 'Paid' : 'Payments'} description="What the company pays out: garages' invoices for vehicle services and petty cash floats. Mark each one paid with the bank reference, or dispute a garage's invoice to send it back. Expense claims are not paid here: the employee has already paid, and their receipts are in Finance → Receipts." />
      {status === 'all' && (
        <>
          <StatGrid source={data?.items} dateOf={(r) => r.paid_at ?? r.created_at}>
            <StatCard label="Due now" to="/finance/payments/pending" of={(r) => r.status === 'Scheduled'} measure={(r) => r.amount} money value={usd(c.due)} hint={`${num(c.scheduled_count)} payments`} icon={Clock} tone="warning" />
            <StatCard label="Paid this month" to="/finance/payments/paid" of={(r) => r.status === 'Paid'} measure={(r) => r.amount} money value={usd(c.paid_month)} icon={CheckCircle2} tone="success" />
            <StatCard label="Failed" to="/finance/payments" of={(r) => r.status === 'Failed'} value={num(c.failed)} icon={XCircle} tone="error" />
            <StatCard label="Payment queue" to="/finance/payments/pending" of={(r) => r.status === 'Scheduled'} value={num(c.scheduled_count)} icon={Wallet} />
          </StatGrid>
        </>
      )}
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={data?.items} onRowClick={(r) => setView(r)} searchKeys={['payee', 'source_ref', 'reference']} exportName={`payments-${status}`} columns={[
        { key: 'source_ref', header: 'For', className: 'font-medium' }, { key: 'source_type', header: 'Type', render: (r) => ({ expense: 'Receipt claim', petty_cash: 'Petty cash', garage_invoice: 'Garage service' } as any)[r.source_type] },
        { key: 'payee', header: 'Payee' }, { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) },
        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        status === 'paid' ? { key: 'reference', header: 'Payment reference' } : { key: 'age_days', header: 'Age', align: 'right', render: (r) => `${r.age_days} d` },
        { key: 'paid_at', header: 'Paid', render: (r) => date(r.paid_at) },
        { key: 'act', header: '', sortable: false, render: (r) => r.status === 'Scheduled' && can('fin.payments', 'manage') ? <div className="flex justify-end gap-2">
          {r.source_type === 'garage_invoice' && <button className="btn-ghost btn-sm" onClick={(e) => { e.stopPropagation(); setDisputing(r) }}>Dispute</button>}
          <button className="btn-secondary btn-sm" onClick={(e) => { e.stopPropagation(); setPaying(r) }}>Mark paid</button></div> : null },
      ]} />
      <PaymentDrawer p={view} onClose={() => setView(null)} />
      <Modal open={!!paying} onClose={() => setPaying(null)} title="Record payment" footer={<><button className="btn-secondary" onClick={() => setPaying(null)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={pay}>Mark as paid</button></>}>
        {paying && <div className="space-y-4"><p>Pay <b>{paying.payee}</b> <span className="tabular">{money(paying.amount, paying.currency)}</span> for {paying.source_ref}.</p>
          <Field label="Bank or transfer reference" hint="Leave empty to generate one.">{(id) => <input id={id} className="input" value={ref} onChange={(e) => setRef(e.target.value)} />}</Field></div>}
      </Modal>
      <Modal open={!!disputing} onClose={() => setDisputing(null)} title="Dispute invoice" footer={<><button className="btn-secondary" onClick={() => setDisputing(null)}>Cancel</button><button className="btn-danger" disabled={busy || !why.trim()} onClick={dispute}>Send back to the garage</button></>}>
        {disputing && <div className="space-y-4"><p><b>{disputing.payee}</b> asked for <span className="tabular">{money(disputing.amount, disputing.currency)}</span>. It comes off Payments until the garage corrects it and sends it again.</p>
          <Field label="What is wrong" hint="The garage sees this.">{(id) => <textarea id={id} className="input min-h-24" value={why} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. Labour should be USD 30, as quoted" />}</Field></div>}
      </Modal>
    </>
  )
}

export function PettyCash() {
  const { data, isLoading } = useApi<any>('/api/finance/petty-cash')
  const can = useCan()
  const [params, setParams] = useSearchParams()
  const open = params.get('open')
  const [tab, setTab] = useState('Pending approval')
  const [issuing, setIssuing] = useState(false)
  const items = data?.items ?? []
  const sum = (s: string[]) => items.filter((r: any) => s.includes(r.status)).reduce((a: number, r: any) => a + r.amount, 0)
  const tabs = ['Pending approval', 'Awaiting approver', 'Approved', 'Fulfilled', 'Rejected', 'All']
  return (
    <>
      <PageHeader title="Petty cash" description="Requests come here after the requester's approver signs off; your approval is final and issues the float. You can also give petty cash to a department."
        actions={can('fin.petty_cash', 'approve') && <button className="btn-primary" onClick={() => setIssuing(true)}><Users aria-hidden className="h-4 w-4" />Give to a department</button>} />
      <StatGrid source={items}>
        <StatCard label="Waiting for final approval" of={(r) => r.status === 'Pending approval'} value={num(items.filter((r: any) => r.status === 'Pending approval').length)} icon={Clock} tone="warning" />
        <StatCard label="With approvers" of={(r) => r.status === 'Awaiting approver'} value={num(items.filter((r: any) => r.status === 'Awaiting approver').length)} icon={Users} />
        <StatCard label="Approved, not issued" of={(r) => r.status === 'Approved'} measure={(r) => r.amount} money value={usd(sum(['Approved']))} icon={CheckCircle2} />
        <StatCard label="Issued" to="/finance/payments/paid" of={(r) => r.status === 'Fulfilled'} measure={(r) => r.amount} money value={usd(sum(['Fulfilled']))} icon={Wallet} tone="success" />
      </StatGrid>
      <Tabs label="Status" value={tab} onChange={setTab} tabs={tabs.map((t) => ({ value: t, label: t === 'Fulfilled' ? 'Issued' : t === 'Pending approval' ? 'Final approval' : t === 'Awaiting approver' ? 'With approver' : t, count: t === 'All' ? undefined : items.filter((r: any) => r.status === t).length }))} />
      <DataTable loading={isLoading} rows={tab === 'All' ? items : items.filter((r: any) => r.status === tab)} onRowClick={(r) => setParams({ open: r.id })} searchKeys={['reference', 'employee', 'title', 'approver', 'department']} exportName="petty-cash" columns={[
        { key: 'reference', header: 'Reference', className: 'font-medium' }, { key: 'employee', header: 'Employee' }, { key: 'title', header: 'Purpose' },
        { key: 'approver', header: 'Approved by', render: (r) => r.batch_ref ? <span className="text-ink-3">Issued by Finance</span> : r.approver ?? '—' },
        { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) }, { key: 'needed_by', header: 'Needed by', render: (r) => date(r.needed_by) },
        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
      ]} />
      <RequestDrawer id={open} onClose={() => setParams({})} financeMode />
      {issuing && <IssueToDepartment onClose={() => setIssuing(false)} />}
    </>
  )
}

const cents = (v: string | number) => Math.round((typeof v === 'number' ? v : parseFloat(v || '0') || 0) * 100)

/** Give petty cash to a department: one float held by a custodian, or split between people
 *  (evenly with one click, or by hand). The amounts must add up to the total. */
function IssueToDepartment({ onClose }: { onClose: () => void }) {
  const { data } = useApi<any>('/api/finance/petty-cash/departments')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [dep, setDep] = useState('')
  const [purpose, setPurpose] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [total, setTotal] = useState('')
  const [mode, setMode] = useState<'department' | 'split'>('split')
  const [custodian, setCustodian] = useState('')
  const [alloc, setAlloc] = useState<Record<string, string>>({})
  const [included, setIncluded] = useState<string[]>([])
  const d = data?.items?.find((x: any) => x.id === dep)
  const people: any[] = d?.people ?? []
  const pickDep = (id: string) => {
    const x = data?.items?.find((y: any) => y.id === id)
    setDep(id); setAlloc({}); setIncluded((x?.people ?? []).map((p: any) => p.id))
    setCustodian(x?.head_user_id && x.people.some((p: any) => p.id === x.head_user_id) ? x.head_user_id : x?.people?.[0]?.id ?? '')
  }
  const totalC = cents(total)
  const allocatedC = included.reduce((a, id) => a + cents(alloc[id] ?? ''), 0)
  const left = totalC - allocatedC
  const splitEvenly = () => {
    if (!included.length || totalC <= 0) return
    const base = Math.floor(totalC / included.length), extra = totalC - base * included.length
    setAlloc(Object.fromEntries(included.map((id, i) => [id, ((base + (i < extra ? 1 : 0)) / 100).toFixed(2)])))
  }
  const ok = dep && purpose.trim() && totalC > 0 && (mode === 'department' ? !!custodian : included.length > 0 && left === 0 && included.every((id) => cents(alloc[id] ?? '') > 0))
  const fmt = (c: number) => money(c / 100, currency)
  const submit = async () => {
    const body = { department_id: dep, purpose, currency, amount: totalC / 100, mode, custodian_id: custodian,
      allocations: included.map((id) => ({ user_id: id, amount: cents(alloc[id] ?? '') / 100 })) }
    const r = await run(() => api<any>('/api/finance/petty-cash/issue', { body }), mode === 'department' ? `${fmt(totalC)} issued to ${d?.name}. It is queued in Payments.` : `${fmt(totalC)} split between ${included.length} people in ${d?.name}. Queued in Payments.`)
    if (r) { qc.invalidateQueries(); onClose() }
  }
  const choice = (on: boolean) => `flex flex-1 cursor-pointer items-start gap-3 rounded-xl border p-4 text-left transition ${on ? 'border-ink-strong bg-muted' : 'border-line hover:border-ink-3'}`
  return (
    <Modal open onClose={onClose} title="Give petty cash to a department" wide
      footer={<><span className="mr-auto text-[13px] text-ink-3">{mode === 'split' && totalC > 0 ? (left === 0 ? 'Fully allocated' : left > 0 ? `${fmt(left)} left to allocate` : `${fmt(-left)} over the total`) : ''}</span>
        <button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !ok} onClick={submit}>Issue petty cash</button></>}>
      <div className="space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Department" required>{(id) => <Select id={id} className="input" value={dep} onValue={pickDep} placeholder="Choose a department…" options={(data?.items ?? []).map((x: any) => ({ value: x.id, label: `${x.name} · ${x.people.length} ${x.people.length === 1 ? 'person' : 'people'}` }))} />}</Field>
          <Field label="Purpose" required>{(id) => <input id={id} className="input" value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="e.g. Field visits, November" />}</Field>
          <Field label="Total amount" required>{(id) => <input id={id} inputMode="decimal" className="input tabular" value={total} onChange={(e) => setTotal(e.target.value.replace(/[^\d.]/g, ''))} placeholder="600.00" />}</Field>
          <Field label="Currency" required>{(id) => <Select id={id} className="input" value={currency} onValue={setCurrency} options={['USD', 'ZWG', 'ZAR']} searchable={false} />}</Field>
        </div>
        <fieldset>
          <legend className="label mb-2">Give it to</legend>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" aria-pressed={mode === 'department'} className={choice(mode === 'department')} onClick={() => setMode('department')}>
              <Building2 aria-hidden className="mt-0.5 h-5 w-5 shrink-0" /><span><span className="block font-medium text-ink-strong">The whole department</span><span className="block text-[12px] text-ink-3">One float, held by a custodian for everyone.</span></span>
            </button>
            <button type="button" aria-pressed={mode === 'split'} className={choice(mode === 'split')} onClick={() => setMode('split')}>
              <Users aria-hidden className="mt-0.5 h-5 w-5 shrink-0" /><span><span className="block font-medium text-ink-strong">Split between people</span><span className="block text-[12px] text-ink-3">Each person gets their own amount.</span></span>
            </button>
          </div>
        </fieldset>
        {!dep ? <p className="text-[13px] text-ink-3">Choose a department to see its people.</p> : !people.length ? <Notice tone="warning">{d?.name} has no active people.</Notice> : mode === 'department' ? (
          <Field label="Custodian (holds the float)" required hint="The head of department is suggested.">{(id) => <Select id={id} className="input" value={custodian} onValue={setCustodian} options={people.map((p) => ({ value: p.id, label: `${p.name}${p.id === d.head_user_id ? ' · Head of department' : ''}${p.job_title ? ` · ${p.job_title}` : ''}` }))} />}</Field>
        ) : (
          <div className="rounded-2xl border border-line">
            <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
              <span className="flex-1 text-[13px] text-ink-body">{included.length} of {people.length} people · {fmt(allocatedC)} of {fmt(totalC)}</span>
              <button type="button" className="btn-secondary btn-sm" disabled={!included.length || totalC <= 0} onClick={splitEvenly}><Percent aria-hidden className="h-4 w-4" />Split evenly</button>
              <button type="button" className="btn-ghost btn-sm" onClick={() => setAlloc({})}>Clear</button>
            </div>
            <ul className="max-h-72 divide-y divide-line overflow-y-auto">
              {people.map((p) => {
                const on = included.includes(p.id)
                return (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                    <input type="checkbox" className="h-4 w-4 accent-primary" aria-label={`Include ${p.name}`} checked={on} onChange={() => { setIncluded(on ? included.filter((x) => x !== p.id) : [...included, p.id]); if (on) setAlloc(({ [p.id]: _, ...rest }) => rest) }} />
                    <UserAvatar id={p.id} name={p.name} avatar={p.avatar} size={28} />
                    <span className="min-w-0 flex-1"><span className={`block truncate text-[13px] font-medium ${on ? 'text-ink-strong' : 'text-ink-3'}`}>{p.name}</span><span className="block truncate text-[11px] text-ink-3">{p.job_title ?? ''}</span></span>
                    <input inputMode="decimal" aria-label={`Amount for ${p.name}`} disabled={!on} className="input h-9 w-28 text-right tabular" placeholder="0.00" value={alloc[p.id] ?? ''} onChange={(e) => setAlloc({ ...alloc, [p.id]: e.target.value.replace(/[^\d.]/g, '') })} />
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  )
}

export function GarageInvoices() {
  const { data, isLoading } = useApi<any>('/api/finance/garage-invoices')
  const can = useCan()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [tab, setTab] = useState('Submitted')
  const [openId, setOpenId] = useOpenParam()
  const items = data?.items ?? []
  // Opened from a notification: only that invoice, in its own tab.
  const one = items.find((r: any) => r.id === openId)
  useEffect(() => { if (one?.invoice_status) setTab(one.invoice_status) }, [one?.id, one?.invoice_status])
  const decide = async (id: string, decision: string) => {
    const ok = await run(() => api(`/api/finance/garage-invoices/${id}/decision`, { body: { decision } }), decision === 'approve' ? 'Invoice approved. It waits on Payments until you pay it.' : 'Invoice disputed. The garage can respond.')
    if (ok) qc.invalidateQueries()
  }
  const sum = (s: string) => items.filter((r: any) => r.invoice_status === s).reduce((a: number, r: any) => a + r.total, 0)
  return (
    <>
      <PageHeader title="Garage invoices" description="Invoices submitted by the garage for completed jobs." />
      <StatGrid source={items} dateOf={(r) => r.completed_at ?? r.opened_at}>
        <StatCard label="Pending review" of={(r) => r.invoice_status === 'Submitted'} measure={(r) => r.total} money value={usd(sum('Submitted'))} icon={Clock} tone="warning" />
        <StatCard label="Approved" of={(r) => r.invoice_status === 'Approved'} measure={(r) => r.total} money value={usd(sum('Approved'))} icon={CheckCircle2} />
        <StatCard label="Paid" to="/finance/payments/paid" of={(r) => r.invoice_status === 'Paid'} measure={(r) => r.total} money value={usd(sum('Paid'))} icon={Banknote} tone="success" />
        <StatCard label="Total value" of={() => true} measure={(r) => r.total} money value={usd(items.reduce((a: number, r: any) => a + r.total, 0))} icon={FileCheck} />
      </StatGrid>
      <Tabs label="Status" value={tab} onChange={setTab} tabs={['Submitted', 'Approved', 'Paid', 'Disputed'].map((t) => ({ value: t, label: t === 'Submitted' ? 'Pending' : t, count: items.filter((r: any) => r.invoice_status === t).length }))} />
      {one && <div className="mb-3"><Notice>Showing invoice {one.job_number} ({one.registration}). <button className="link" onClick={() => setOpenId(null)}>Show all invoices</button></Notice></div>}
      <DataTable loading={isLoading} rows={one ? [one] : items.filter((r: any) => r.invoice_status === tab)} exportName="garage-invoices" columns={[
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
        <Card title="Receipt report" description="All submitted receipt claims in the period with status, department and processing type.">
          <div className="grid grid-cols-2 gap-4">
            <Field label="From" required>{(id) => <DateInput id={id} className="input" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field>
            <Field label="To" required>{(id) => <DateInput id={id} className="input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
          </div>
          <a className="btn-primary mt-5" href={`/api/finance/reports/expenses.xlsx${qs({ from, to })}`}><Download aria-hidden className="h-4 w-4" />Download Excel</a>
        </Card>
        <Card title="Other reports">
          <ul className="space-y-2 text-ink-2">
            <li>Department and employee spend: see Receipts → By department / By employee (each table exports).</li>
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
        <StatCard label="Total spend" to="/finance/expenses/all" value={usd(c.total)} icon={Receipt} />
        <StatCard label="Claims" to="/finance/expenses/all" value={num(c.claims)} icon={FileCheck} />
        <StatCard label="Average claim" to="/finance/expenses/by-employee" value={usd(c.average)} icon={Wallet} />
        <StatCard label="Auto-processed" to="/finance/exceptions" value={`${num(c.auto_pct)}%`} icon={Percent} tone="success" />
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

// ------------------------------------------------------------------ one payment (opened from any payments list)

const PAY_TYPE: Record<string, string> = { expense: 'Expense claim', petty_cash: 'Petty cash', garage_invoice: 'Garage invoice' }

/** A payment's details: amount, payee, what it pays for, its history; record it as paid; open the item it pays. */
export function PaymentDrawer({ p, onClose }: { p: any | null; onClose: () => void }) {
  const can = useCan()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [ref, setRef] = useState('')
  const [source, setSource] = useState<'expense' | 'request' | null>(null)
  if (!p) return null
  const canPay = p.status === 'Scheduled' && can('fin.payments', 'manage')
  const pay = async () => {
    const ok = await run(() => api(`/api/finance/payments/${p.id}/pay`, { body: { reference: ref } }), 'Payment recorded as paid.')
    if (ok) { setRef(''); qc.invalidateQueries(); onClose() }
  }
  const openSource = () => {
    if (p.source_type === 'expense') setSource('expense')
    else if (p.source_type === 'petty_cash') setSource('request')
    else nav('/finance/garage-invoices')
  }
  return (
    <>
      <Drawer open={!source} onClose={onClose} title={`Payment to ${p.payee}`} subtitle={<span className="inline-flex items-center gap-2">{PAY_TYPE[p.source_type] ?? 'Payment'}{p.source_ref ? ` · ${p.source_ref}` : ''}</span>}
        footer={<>
          {p.source_id && <button className="btn-secondary" onClick={openSource}><ExternalLink aria-hidden className="h-4 w-4" />Open {PAY_TYPE[p.source_type]?.toLowerCase() ?? 'item'}</button>}
          {canPay ? <button className="btn-primary" disabled={busy} onClick={pay}><Banknote aria-hidden className="h-4 w-4" />Mark as paid</button> : <button className="btn-primary" onClick={onClose}>Done</button>}
        </>}>
        <div className="rounded-2xl border border-line bg-bg p-5">
          <p className="text-[12px] text-ink-3">Amount</p>
          <p className="font-display text-[30px] font-semibold leading-tight tracking-tight text-ink-strong">{money(p.amount, p.currency)}</p>
          <div className="mt-2"><StatusBadge status={p.status} /></div>
        </div>
        <div className="mt-5">
          <DetailList items={[
            ['Payee', p.payee], ['Type', PAY_TYPE[p.source_type] ?? p.source_type], ['Pays for', p.source_ref ?? '—'],
            ['Payment reference', p.reference ?? (p.status === 'Paid' ? '—' : 'Added when paid')],
            ['Queued', dateTime(p.created_at)], ['Paid', p.paid_at ? dateTime(p.paid_at) : 'Not yet'],
          ]} />
        </div>
        <ol className="mt-6 space-y-3 border-t border-line pt-5 text-[13px]">
          {[
            [p.source_type === 'garage_invoice' ? 'Sent by the garage' : 'Approved', p.created_at],
            [p.status === 'Failed' ? 'Payment failed' : 'Paid', p.paid_at],
          ].map(([label, when]) => (
            <li key={label} className="flex items-start gap-3">
              <span aria-hidden className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${when ? 'bg-ink-strong' : 'border border-ink-4'}`} />
              <span><span className={`block ${when ? 'font-medium text-ink-strong' : 'text-ink-3'}`}>{label}</span><span className="block text-[12px] text-ink-3">{when ? `${dateTime(when)}${label === 'Paid' && p.reference ? ` · ${p.reference}` : ''}` : `Waiting · ${p.age_days ?? 0} days in the queue`}</span></span>
            </li>
          ))}
        </ol>
        {canPay && (
          <div className="mt-6 border-t border-line pt-5">
            <Field label="Bank or payment reference" hint="Leave empty to use an automatic reference.">{(id) => <input id={id} className="input" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. FT2611250012" />}</Field>
          </div>
        )}
      </Drawer>
      <ExpenseDrawer id={source === 'expense' ? p.source_id : null} onClose={() => setSource(null)} financeMode />
      <RequestDrawer id={source === 'request' ? p.source_id : null} onClose={() => setSource(null)} financeMode />
    </>
  )
}
