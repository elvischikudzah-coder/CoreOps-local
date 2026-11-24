import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarDays, CheckCircle2, Clock, FilePlus2, FileText, FileUp, ImageIcon, Laptop, Plus, Receipt, Receipt as ReceiptIcon, ScanLine, ScanText, ShieldCheck, Upload, Utensils, Wallet, XCircle } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { ChartCard, ChartGrid } from '@/shared/components/charts'
import { Card, Column, DataTable, DetailList, Field, Notice, PageHeader, Spinner, StatCard, StatGrid, StatusBadge, Tabs, useApi, useMutate, useSnack } from '@/shared/components/ui'
import { ChangePasswordForm } from '@/shared/components/auth-pages'
import { date, dateTime, money, num, relative, roleLabel, todayISO } from '@/shared/lib/format'
import { useCan, useMe } from '@/app/session'
import { ExpenseDrawer, ReceiptPreview, RequestDrawer } from '@/features/common/shared'
import { DateInput, Select } from '@/shared/components/pickers'

const usd = (v: number) => money(v)

// ------------------------------------------------------------------ Home

export function Home() {
  const me = useMe()
  const can = useCan()
  const { data, isLoading } = useApi<any>('/api/home')
  const nav = useNavigate()
  const c = data?.cards ?? {}
  // Monthly spend history drives the activity-card sparkline.
  const months: number[] = (data?.by_month ?? []).map((m: any) => Number(m.value) || 0)
  const avg = months.length ? months.reduce((a, b) => a + b, 0) / months.length : 0
  const actions = [
    can('emp.expenses', 'create') && { label: 'New expense', to: '/e/expenses/new', icon: FilePlus2 },
    can('emp.receipts', 'create') && { label: 'Upload receipt', to: '/e/receipts/upload', icon: ScanLine },
    can('emp.requests', 'create') && { label: 'New request', to: '/e/requests/new', icon: Plus },
    can('emp.petty_cash', 'create') && { label: 'Request petty cash', to: '/e/petty-cash/new', icon: Wallet },
  ].filter(Boolean) as { label: string; to: string; icon: any }[]
  return (
    <>
      <PageHeader hero title={`Welcome back, ${me.user.name.split(' ')[0]}`} description="Stay on top of your claims, requests and what needs your attention." />
      {actions.length > 0 && (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          {actions.map((a) => (
            <Link key={a.to} to={a.to} className="card flex h-16 items-center gap-3 px-4 font-medium transition-colors hover:border-primary hover:bg-primary-tint">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-tint text-primary"><a.icon aria-hidden className="h-[18px] w-[18px]" /></span>{a.label}
            </Link>
          ))}
        </div>
      )}
      {can('emp.expenses') && (
        <StatGrid>
          <StatCard label="Pending claims" value={num(c.pending)} icon={Clock} onClick={() => nav('/e/expenses/pending')} rows={[['Open requests', num(c.open_requests)]]} />
          <StatCard label="Approved this month" to="/e/expenses/approved" value={usd(c.approved_month)} icon={CheckCircle2} featured trend={months} rows={[['Last month', usd(months[months.length - 2] ?? 0)], ['Monthly average', usd(avg)]]} />
          <StatCard label="Awaiting reimbursement" to="/e/expenses/approved" value={usd(c.awaiting)} icon={Wallet} />
          {can('emp.requests') && <StatCard label="Open requests" value={num(c.open_requests)} icon={Plus} onClick={() => nav('/e/requests/mine')} />}
        </StatGrid>
      )}
      {can('emp.expenses') && (
        <ChartGrid>
          <ChartCard title="My spend" description="Track your claims over time" panelLabel="Spend by month" data={data?.by_month} loading={isLoading} format={usd} />
          <ChartCard title="Where it goes" description="Your spend by category" panelLabel="Spend by category" data={data?.by_category} kind="hbar" loading={isLoading} format={usd} />
        </ChartGrid>
      )}
      <h2 className="mb-3 font-sans text-lg font-medium text-ink-strong">Recent activities</h2>
      <DataTable
        loading={isLoading}
        rows={data?.recent}
        rowKey="reference"
        emptyTitle="No activity yet"
        emptyText="Your expenses and requests will appear here."
        columns={[
          { key: 'type', header: 'Type' },
          { key: 'reference', header: 'Reference' },
          { key: 'description', header: 'Description' },
          { key: 'amount', header: 'Amount', align: 'right', render: (r) => r.amount !== null ? money(r.amount, r.currency) : '—' },
          { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'date', header: 'Updated', render: (r) => <span title={dateTime(r.date)}>{relative(r.date)}</span> },
        ]}
      />
    </>
  )
}

// ------------------------------------------------------------------ Expenses

const expenseCols: Column<any>[] = [
  { key: 'reference', header: 'Reference', className: 'font-medium' },
  { key: 'expense_date', header: 'Date', render: (r) => date(r.expense_date) },
  { key: 'merchant', header: 'Merchant' },
  { key: 'category', header: 'Category' },
  { key: 'amount', header: 'Amount', align: 'right', render: (r) => money(r.amount, r.currency) },
  { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
  { key: 'updated_at', header: 'Last updated', render: (r) => <span title={dateTime(r.updated_at)}>{relative(r.updated_at)}</span> },
]

export function ExpensesOverview() {
  const { data, isLoading } = useApi<any>('/api/expenses/summary')
  const { data: list, isLoading: l2 } = useApi<any>('/api/expenses')
  const can = useCan()
  const nav = useNavigate()
  const [open, setOpen] = useState<string | null>(null)
  const card = (n: string) => data?.cards?.find((c: any) => c.name === n) ?? { count: 0, amount: 0 }
  const month = todayISO().slice(0, 7)
  const thisMonth = (list?.items ?? []).filter((e: any) => e.expense_date.startsWith(month) && !['Draft', 'Cancelled', 'Rejected'].includes(e.status)).reduce((s: number, e: any) => s + e.amount, 0)
  return (
    <>
      <PageHeader title="Expenses" description="Claims you have submitted and their approval status." actions={can('emp.expenses', 'create') && <Link to="/e/expenses/new" className="btn-primary"><Plus aria-hidden className="h-4 w-4" />New expense</Link>} />
      <StatGrid source={list?.items} dateOf={(r) => r.expense_date}>
        <StatCard label="Total this month" to="/e/expenses/all" of={(r) => !['Draft', 'Cancelled', 'Rejected'].includes(r.status)} measure={(r) => r.amount} money value={usd(thisMonth)} icon={Receipt} />
        <StatCard label="Pending" of={(r) => r.status === 'Pending approval' || r.status === 'Submitted'} value={num(card('Pending').count)} hint={usd(card('Pending').amount)} icon={Clock} onClick={() => nav('/e/expenses/pending')} />
        <StatCard label="Approved" of={(r) => ['Approved', 'Auto-approved', 'Paid'].includes(r.status)} value={num(card('Approved').count)} hint={usd(card('Approved').amount)} icon={CheckCircle2} tone="success" onClick={() => nav('/e/expenses/approved')} />
        <StatCard label="Rejected" of={(r) => r.status === 'Rejected'} value={num(card('Rejected').count)} hint={usd(card('Rejected').amount)} icon={XCircle} tone="error" onClick={() => nav('/e/expenses/rejected')} />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Spend by month" data={data?.by_month} loading={isLoading} format={usd} />
        <ChartCard title="Spend by category" data={data?.by_category} kind="hbar" loading={isLoading} format={usd} />
      </ChartGrid>
      <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold">Latest expenses</h2><Link to="/e/expenses/all" className="link text-[13px]">View all expenses</Link></div>
      <DataTable loading={l2} rows={(list?.items ?? []).slice(0, 10)} columns={expenseCols} onRowClick={(r) => setOpen(r.id)} emptyTitle="No expenses yet" />
      <ExpenseDrawer id={open} onClose={() => setOpen(null)} />
    </>
  )
}

const LIST_META: Record<string, { title: string; description: string }> = {
  all: { title: 'All expenses', description: 'Every expense you have created.' },
  pending: { title: 'Pending expenses', description: 'Submitted and waiting for Finance approval.' },
  approved: { title: 'Approved expenses', description: 'Approved and paid claims.' },
  rejected: { title: 'Rejected expenses', description: 'Claims Finance did not approve, with their reasons.' },
}

export function ExpenseList({ status }: { status: string }) {
  const { data, isLoading, error, refetch } = useApi<any>(`/api/expenses?status=${status}`)
  const [open, setOpen] = useState<string | null>(null)
  const extra: Column<any>[] = status === 'rejected'
    ? [{ key: 'decided_by', header: 'Rejected by' }, { key: 'decision_note', header: 'Reason' }]
    : status === 'pending' ? [{ key: 'exception_reason', header: 'Waiting on', render: (r) => r.exception_reason ? `Finance review — ${r.exception_reason}` : 'Finance approval' }]
    : status === 'approved' ? [{ key: 'processing', header: 'Approved by', render: (r) => r.processing === 'Auto' ? 'Auto (within policy)' : r.decided_by ?? 'Finance' }] : []
  return (
    <>
      <PageHeader title={LIST_META[status].title} description={LIST_META[status].description} />
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={data?.items} columns={[...expenseCols.slice(0, 6), ...extra, expenseCols[6]]} onRowClick={(r) => setOpen(r.id)} searchKeys={['reference', 'merchant', 'category']} exportName={`expenses-${status}`} emptyTitle="No expenses in this list" />
      <ExpenseDrawer id={open} onClose={() => setOpen(null)} />
    </>
  )
}

export function NewExpense() {
  const { data: opts } = useApi<any>('/api/options')
  const can = useCan()
  const nav = useNavigate()
  const qc = useQueryClient()
  const snack = useSnack()
  const [f, setF] = useState({ merchant: '', expense_date: todayISO(), category: '', amount: '', currency: 'USD', tax: '', description: '' })
  const [receipt, setReceipt] = useState<{ id: string; name: string; mime: string } | null>(null)
  const [policy, setPolicy] = useState<{ auto: boolean; reason?: string; message: string } | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  // Local OCR (Tesseract) result for the attached receipt.
  const [reading, setReading] = useState(false)
  const [ocr, setOcr] = useState<{ configured: boolean; receipts: any[]; error?: string } | null>(null)
  const [applied, setApplied] = useState<number | null>(null)
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }))
  // Opened from Upload receipt ("Create expense from this receipt"): attach it and read it.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const id = q.get('receipt')
    if (!id || !opts) return
    setReceipt({ id, name: q.get('name') ?? 'Receipt', mime: q.get('mime') ?? 'image/jpeg' })
    readReceipt(id, Number(q.get('pick') ?? 0))
  }, [!!opts])

  /** Copies one read receipt into the form. Fields the person already typed are left alone. */
  const apply = (r: any, i: number, force = false) => {
    setF((x) => ({
      ...x,
      merchant: force || !x.merchant ? r.shop_name ?? x.merchant : x.merchant,
      expense_date: r.date && r.date <= todayISO() && (force || x.expense_date === todayISO()) ? r.date : x.expense_date,
      amount: r.total != null && (force || !x.amount) ? Number(r.total).toFixed(2) : x.amount,
      currency: r.currency && opts?.currencies?.includes(r.currency) ? r.currency : x.currency,
      tax: r.tax != null && (force || !x.tax) ? Number(r.tax).toFixed(2) : x.tax,
      category: force || !x.category ? guessCategory(r.shop_name, opts?.categories) ?? x.category : x.category,
    }))
    setApplied(i)
  }

  const readReceipt = async (id: string, pick = 0) => {
    setReading(true); setOcr(null); setApplied(null)
    try {
      const r = await api<any>(`/api/receipts/${id}/read`, { method: 'POST' })
      setOcr(r)
      if (r.receipts.length >= 1) { const i = Math.min(pick, r.receipts.length - 1); apply(r.receipts[i], i) }
    } catch (e) {
      setOcr({ configured: true, receipts: [], error: (e as Error).message })
    } finally {
      setReading(false)
    }
  }

  useEffect(() => {
    const amount = parseFloat(f.amount)
    if (!amount || !f.merchant || !f.expense_date) { setPolicy(null); return }
    const t = setTimeout(() => {
      api<any>('/api/expenses/policy-check', { body: { ...f, amount, tax: undefined, receipt_id: receipt?.id } }).then(setPolicy).catch(() => {})
    }, 400)
    return () => clearTimeout(t)
  }, [f.amount, f.merchant, f.expense_date, receipt?.id])

  const upload = async (file: File) => {
    setUploading(true)
    const fd = new FormData()
    fd.append('file', file)
    try {
      const r = await api<any>('/api/receipts', { form: fd })
      const it = r.items[0]
      setReceipt({ id: it.id, name: it.name, mime: file.type || 'image/jpeg' })
      if (it.possible_duplicate) snack({ tone: 'warning', message: 'This file looks like a receipt that was already uploaded. Finance will be able to see this.' })
      readReceipt(it.id)
    } catch (e) {
      snack({ tone: 'error', message: (e as Error).message })
    } finally {
      setUploading(false)
    }
  }

  const validate = () => {
    const e: Record<string, string> = {}
    if (!f.merchant.trim()) e.merchant = 'Enter the merchant name.'
    if (!f.expense_date) e.expense_date = 'Choose the date on the receipt.'
    if (!f.category) e.category = 'Choose a category.'
    if (!(parseFloat(f.amount) > 0)) e.amount = 'Enter an amount above zero.'
    setErrors(e)
    return !Object.keys(e).length
  }

  const save = async (submit: boolean) => {
    if (!validate()) return
    setBusy(true)
    try {
      const r = await api<any>('/api/expenses', { body: { ...f, amount: parseFloat(f.amount), tax: f.tax ? parseFloat(f.tax) : null, receipt_id: receipt?.id, submit } })
      snack({ tone: 'success', message: `${r.reference}: ${r.message}`, action: { label: 'View', onClick: () => nav('/e/expenses/all') } })
      qc.invalidateQueries()
      nav(submit ? '/e/expenses/pending' : '/e/expenses/all')
    } catch (e) {
      snack({ tone: 'error', message: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title="New expense" description="Attach the receipt and enter the details as printed on it." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card title="Receipt evidence" description="JPEG, PNG or PDF, up to 10 MB. The original file is kept unchanged.">
          {receipt ? (
            <div className="space-y-3">
              <ReceiptPreview id={receipt.id} mime={receipt.mime} />
              <div className="flex items-center justify-between text-[13px]"><span className="truncate text-ink-2">{receipt.name}</span><button className="link" onClick={() => { setReceipt(null); setOcr(null); setApplied(null) }}>Replace</button></div>
              <ReceiptReading reading={reading} ocr={ocr} applied={applied} onUse={(r, i) => apply(r, i, true)} onRetry={() => readReceipt(receipt.id)} />
            </div>
          ) : (
            <label className={`flex h-56 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-line text-center transition-colors hover:border-primary hover:bg-primary-tint ${uploading ? 'opacity-60' : ''}`}
              onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const file = e.dataTransfer.files[0]; if (file) upload(file) }}>
              <Upload aria-hidden className="h-6 w-6 text-primary" />
              <span className="font-medium">{uploading ? 'Uploading…' : 'Drop a receipt or choose a file'}</span>
              <span className="text-xs text-ink-2">On a phone this opens the camera</span>
              <input type="file" accept="image/jpeg,image/png,application/pdf" capture="environment" className="sr-only" disabled={!can('emp.receipts', 'create') || uploading} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            </label>
          )}
        </Card>
        <form onSubmit={(e: FormEvent) => { e.preventDefault(); save(true) }} noValidate>
          <Card title="Expense details">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Merchant" required error={errors.merchant} className="sm:col-span-2">{(id) => <input id={id} className="input" value={f.merchant} onChange={(e) => set('merchant', e.target.value)} aria-invalid={!!errors.merchant} />}</Field>
              <Field label="Date on receipt" required error={errors.expense_date}>{(id) => <DateInput id={id} max={todayISO()} className="input" value={f.expense_date} onChange={(e) => set('expense_date', e.target.value)} />}</Field>
              <Field label="Category" required error={errors.category}>{(id) => (
                <Select id={id} className="input" value={f.category} onChange={(e) => set('category', e.target.value)} aria-invalid={!!errors.category}>
                  <option value="">Choose…</option>{opts?.categories.map((c: string) => <option key={c}>{c}</option>)}
                </Select>)}</Field>
              <Field label="Amount" required error={errors.amount}>{(id) => <input id={id} inputMode="decimal" className="input tabular" value={f.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} aria-invalid={!!errors.amount} placeholder="0.00" />}</Field>
              <Field label="Currency" required hint="As printed on the receipt.">{(id) => (
                <Select id={id} className="input" value={f.currency} onChange={(e) => set('currency', e.target.value)}>{opts?.currencies.map((c: string) => <option key={c}>{c}</option>)}</Select>)}</Field>
              <Field label="Tax / VAT">{(id) => <input id={id} inputMode="decimal" className="input tabular" value={f.tax} onChange={(e) => set('tax', e.target.value.replace(/[^\d.]/g, ''))} />}</Field>
              <Field label="Purpose" className="sm:col-span-2">{(id) => <textarea id={id} className="input h-20 py-2" value={f.description} onChange={(e) => set('description', e.target.value)} />}</Field>
            </div>
            {policy && (
              <div className="mt-5" aria-live="polite">
                <Notice tone={policy.auto ? 'success' : policy.reason ? 'warning' : 'blue'}><span className="inline-flex items-center gap-1 font-medium"><ShieldCheck aria-hidden className="h-4 w-4" />Policy check:</span> {policy.message}</Notice>
              </div>
            )}
            <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
              <button type="button" className="btn-ghost" onClick={() => nav(-1)}>Cancel</button>
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => save(false)}>Save draft</button>
              <button type="submit" className="btn-primary" disabled={busy || !can('emp.expenses', 'submit')}>Submit expense</button>
            </div>
          </Card>
        </form>
      </div>
    </>
  )
}

/** Picks an expense category from the shop name when it's obvious (fuel, restaurants, hotels). */
function guessCategory(shop?: string | null, categories?: string[]): string | null {
  if (!shop || !categories?.length) return null
  const s = shop.toLowerCase()
  const rules: [RegExp, string][] = [
    [/petroleum|fuel|energ|puma|engen|redan|sakunda|trek|zuva|service station/, 'Fuel'],
    [/chicken|pizza|nando|kfc|steers|debonairs|restaurant|cafe|café|bakers inn|creamy inn|spur/, 'Meals'],
    [/hotel|lodge|towers|guest ?house|inn$/, 'Accommodation'],
    [/econet|netone|telecel/, 'Communication'],
    [/vaya|taxi|uber|bus/, 'Transport'],
    [/stationer|office/, 'Office supplies'],
  ]
  const hit = rules.find(([re]) => re.test(s))
  return hit && categories.includes(hit[1]) ? hit[1] : null
}

const CONF_LABEL: Record<string, { tone: 'success' | 'warning' | 'error'; text: string }> = {
  high: { tone: 'success', text: 'clearly readable' },
  medium: { tone: 'warning', text: 'partly readable — check the values' },
  low: { tone: 'error', text: 'hard to read — check every value' },
}

/** Shows what the local OCR read from the receipt, and lets the person pick a receipt when
 *  the file holds several (e.g. a PDF of many slips). */
function ReceiptReading({ reading, ocr, applied, onUse, onRetry }: { reading: boolean; ocr: { configured: boolean; receipts: any[]; error?: string } | null; applied: number | null; onUse: (r: any, i: number) => void; onRetry: () => void }) {
  if (reading) return <Notice><span className="inline-flex items-center gap-2"><Spinner label="Reading" />Reading the receipt on this PC… this takes a few seconds.</span></Notice>
  if (!ocr) return null
  if (!ocr.configured) return <Notice tone="warning">Automatic reading needs Tesseract OCR on this PC, which isn't installed. Type the values from the receipt, or ask your administrator to install it (see the README).</Notice>
  if (ocr.error) return <Notice tone="warning">The receipt couldn't be read automatically: {ocr.error} <button type="button" className="link" onClick={onRetry}>Try again</button> or type the values.</Notice>
  if (!ocr.receipts.length) return <Notice tone="warning">No receipt details were found in this file. Type the values from the receipt, or try a sharper photo taken straight on.</Notice>
  const r = ocr.receipts[applied ?? 0]
  const conf = CONF_LABEL[r.confidence] ?? CONF_LABEL.low
  const money2 = (v: any) => (v == null ? '—' : `${r.currency ? r.currency + ' ' : ''}${Number(v).toFixed(2)}`)
  return (
    <div className="space-y-3">
      <Notice tone={conf.tone}>
        <span className="font-medium">Filled in from the receipt</span> — {conf.text}. Check each value before you submit.
      </Notice>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-bg p-4 text-[13px]">
        <dt className="text-ink-2">Shop</dt><dd className="text-right text-ink">{r.shop_name ?? '—'}</dd>
        <dt className="text-ink-2">Date · time</dt><dd className="text-right text-ink">{r.date ?? '—'}{r.time ? ` · ${r.time}` : ''}</dd>
        <dt className="text-ink-2">Total</dt><dd className="tabular text-right font-medium text-ink">{money2(r.total)}</dd>
        {r.tax != null && <><dt className="text-ink-2">VAT</dt><dd className="tabular text-right text-ink">{money2(r.tax)}</dd></>}
        {r.amount_tendered != null && <><dt className="text-ink-2">Tendered</dt><dd className="tabular text-right text-ink">{money2(r.amount_tendered)}</dd></>}
        {r.change_given != null && <><dt className="text-ink-2">Change given</dt><dd className="tabular text-right text-success">{money2(r.change_given)}{r.change_calculated ? ' (calculated)' : ''}</dd></>}
        {r.payment_method && <><dt className="text-ink-2">Payment</dt><dd className="text-right text-ink">{r.payment_method}</dd></>}
      </dl>
      {r.notes && <p className="text-xs text-warning-ink">{r.notes}</p>}
      {ocr.receipts.length > 1 && (
        <div>
          <p className="mb-2 text-xs text-ink-2">This file has {ocr.receipts.length} receipts. One expense is one receipt — choose which to use:</p>
          <div className="flex flex-wrap gap-2">
            {ocr.receipts.map((x, i) => (
              <button key={i} type="button" onClick={() => onUse(x, i)} aria-pressed={applied === i}
                className={`rounded-lg px-3 py-1.5 text-xs ${applied === i ? 'bg-primary text-white' : 'bg-bg text-ink-body hover:bg-primary-tint'}`}>
                {i + 1}. {x.shop_name ?? 'Unknown shop'}{x.total != null ? ` · ${Number(x.total).toFixed(2)}` : ''}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ------------------------------------------------------------------ Receipts

const receiptCols: Column<any>[] = [
  { key: 'original_name', header: 'File', className: 'font-medium' },
  { key: 'created_at', header: 'Uploaded', render: (r) => dateTime(r.created_at) },
  { key: 'merchant', header: 'Merchant' },
  { key: 'amount', header: 'Total', align: 'right', render: (r) => r.amount !== null ? money(r.amount, r.currency) : '—' },
  { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
  { key: 'expense', header: 'Linked expense', render: (r) => r.expense ?? <span className="text-ink-2">Not linked</span> },
]

export function ReceiptsOverview() {
  const { data, isLoading } = useApi<any>('/api/receipts')
  const items = data?.items ?? []
  const count = (s: string) => items.filter((r: any) => r.status === s).length
  const byMonth = useMemo(() => {
    const m: Record<string, number> = {}
    items.forEach((r: any) => { const k = r.created_at.slice(0, 7); m[k] = (m[k] ?? 0) + 1 })
    return Object.entries(m).sort().slice(-6).map(([name, value]) => ({ name, value }))
  }, [items])
  const byStatus = ['Needs your review', 'Linked', 'Flagged'].map((s) => ({ name: s, value: count(s) }))
  return (
    <>
      <PageHeader title="Receipts" description="Receipts you've captured, and whether they are linked to an expense." actions={<Link to="/e/receipts/upload" className="btn-primary"><FileUp aria-hidden className="h-4 w-4" />Upload receipt</Link>} />
      <StatGrid source={items}>
        <StatCard label="Uploaded" to="/e/receipts/all" of={() => true} value={num(items.length)} icon={ScanLine} />
        <StatCard label="Needs your review" to="/e/receipts/all" of={(r) => r.status === 'Needs your review'} value={num(count('Needs your review'))} icon={Clock} tone="warning" />
        <StatCard label="Linked to expenses" to="/e/receipts/all" of={(r) => r.status === 'Linked'} value={num(count('Linked'))} icon={CheckCircle2} tone="success" />
        <StatCard label="Flagged" to="/e/receipts/all" of={(r) => r.status === 'Flagged'} value={num(count('Flagged'))} icon={XCircle} tone="error" hint="Possible duplicates" />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Uploads over time" data={byMonth} loading={isLoading} />
        <ChartCard title="Status breakdown" data={byStatus} kind="hbar" loading={isLoading} />
      </ChartGrid>
      <DataTable loading={isLoading} rows={items.slice(0, 10)} columns={receiptCols} emptyTitle="No receipts yet" />
    </>
  )
}

export function UploadReceipt() {
  const [items, setItems] = useState<{ id: string; name: string; status: string; mime: string; possible_duplicate?: boolean }[]>([])
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  const [ocr, setOcr] = useState<any>(null)
  const snack = useSnack()
  const qc = useQueryClient()
  const nav = useNavigate()
  const can = useCan()
  const current = items.find((x) => x.id === sel) ?? null

  const read = async (id: string) => {
    setReading(true); setOcr(null)
    try { setOcr(await api<any>(`/api/receipts/${id}/read`, { method: 'POST' })) }
    catch (e) { setOcr({ configured: true, receipts: [], error: (e as Error).message }) }
    finally { setReading(false) }
  }
  const pick = (id: string) => { setSel(id); read(id) }
  const upload = async (files: FileList | File[]) => {
    const list = Array.from(files)
    if (!list.length) return
    const fd = new FormData()
    list.forEach((f) => fd.append('file', f))
    setBusy(true)
    try {
      const r = await api<any>('/api/receipts', { form: fd })
      const added = r.items.map((it: any, i: number) => ({ ...it, mime: list[i]?.type || 'image/jpeg' }))
      setItems((x) => [...added, ...x])
      qc.invalidateQueries()
      snack({ tone: 'success', message: `${added.length} receipt${added.length > 1 ? 's' : ''} uploaded.` })
      if (added.some((a: any) => a.possible_duplicate)) snack({ tone: 'warning', message: 'One of these looks like a receipt that was already uploaded. Finance will be able to see this.' })
      pick(added[0].id)
    } catch (e) {
      snack({ tone: 'error', message: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  const toExpense = (r?: any) => {
    if (!current) return
    const q = new URLSearchParams({ receipt: current.id, name: current.name, mime: current.mime })
    if (r?.index != null) q.set('pick', String(r.index))
    nav(`/e/expenses/new?${q}`)
  }

  return (
    <>
      <PageHeader title="Upload receipt" description="Add receipts now — the details are read for you — and turn them into expense claims when you’re ready." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card title="Receipt evidence" description="JPEG, PNG or PDF, up to 10 MB each. The original file is kept unchanged.">
          <label className={`flex h-56 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed text-center transition-colors ${drag ? 'border-primary bg-primary-tint' : 'border-line hover:border-primary hover:bg-primary-tint'} ${busy ? 'opacity-60' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files) }}>
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-tint text-primary-medium"><Upload aria-hidden className="h-5 w-5" /></span>
            <span className="font-medium text-ink-strong">{busy ? 'Uploading…' : 'Drop receipts or choose files'}</span>
            <span className="text-xs text-ink-2">Several at once is fine · on a phone this opens the camera</span>
            <input type="file" multiple accept="image/jpeg,image/png,application/pdf" capture="environment" className="sr-only" disabled={!can('emp.receipts', 'create') || busy} onChange={(e) => { if (e.target.files) upload(e.target.files); e.target.value = '' }} />
          </label>
          {items.length > 0 && (
            <ul className="mt-4 space-y-2">
              {items.map((it) => (
                <li key={it.id}>
                  <button type="button" onClick={() => pick(it.id)} aria-pressed={sel === it.id}
                    className={`flex w-full cursor-pointer items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${sel === it.id ? 'bg-primary-tint ring-1 ring-primary/40' : 'bg-bg hover:bg-muted'}`}>
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-ink-2">{it.mime === 'application/pdf' ? <FileText aria-hidden className="h-4 w-4" /> : <ImageIcon aria-hidden className="h-4 w-4" />}</span>
                    <span className="min-w-0 flex-1"><span className="block truncate text-[13px] font-medium text-ink-strong">{it.name}</span><span className="block text-[11px] text-ink-3">{it.possible_duplicate ? 'Possible duplicate' : 'Uploaded just now'}</span></span>
                    <StatusBadge status={it.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="What the receipt says" description={current ? current.name : 'Read automatically on this PC as soon as a receipt is uploaded.'}>
          {!current ? (
            <ol className="grid gap-3 sm:grid-cols-3">
              {[[Upload, 'Upload', 'Drop photos or PDFs on the left — many at once if you like.'], [ScanText, 'We read it', 'Shop, date, total, tax and change are found for you.'], [ReceiptIcon, 'Claim it', 'Turn a receipt into an expense with the values filled in.']].map(([I, t, d]: any, k) => (
                <li key={t} className="rounded-2xl bg-bg p-4">
                  <span className="mb-3 flex h-9 w-9 items-center justify-center rounded-full bg-primary-tint text-primary-medium"><I aria-hidden className="h-4 w-4" /></span>
                  <p className="text-[13px] font-medium text-ink-strong">{k + 1}. {t}</p>
                  <p className="mt-1 text-xs text-ink-2">{d}</p>
                </li>
              ))}
            </ol>
          ) : (
            <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
              <ReceiptPreview id={current.id} mime={current.mime} />
              <div>
                <ReceiptReading reading={reading} ocr={ocr} applied={null} onUse={(r, i) => toExpense({ ...r, index: i })} onRetry={() => read(current.id)} />
                <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
                  <Link to="/e/receipts/all" className="btn-ghost">All receipts</Link>
                  {can('emp.expenses', 'create') && <button type="button" className="btn-primary" onClick={() => toExpense()}><Plus aria-hidden className="h-4 w-4" />Create expense from this receipt</button>}
                </div>
              </div>
            </div>
          )}
        </Card>
      </div>
    </>
  )
}

export function ReceiptList() {
  const { data, isLoading, error, refetch } = useApi<any>('/api/receipts')
  return (
    <>
      <PageHeader title="All receipts" description="Every receipt you have uploaded." />
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={data?.items} columns={receiptCols} searchKeys={['original_name', 'merchant', 'expense']} exportName="receipts" />
    </>
  )
}

// ------------------------------------------------------------------ Requests & petty cash

const KIND = {
  general: { title: 'Requests', single: 'request', base: '/e/requests', feature: 'emp.requests' },
  petty_cash: { title: 'Petty cash', single: 'petty cash request', base: '/e/petty-cash', feature: 'emp.petty_cash' },
} as const

function requestCols(kind: string): Column<any>[] {
  return [
    { key: 'reference', header: 'Reference', className: 'font-medium' },
    ...(kind === 'general' ? [{ key: 'req_type', header: 'Type' }] : []),
    { key: 'title', header: kind === 'general' ? 'Title' : 'Purpose' },
    { key: 'amount', header: 'Amount', align: 'right' as const, render: (r: any) => r.amount !== null ? money(r.amount, r.currency) : '—' },
    { key: 'needed_by', header: 'Needed by', render: (r: any) => date(r.needed_by) },
    { key: 'status', header: 'Status', render: (r: any) => <StatusBadge status={r.status} /> },
    { key: 'latest', header: 'Latest action' },
    { key: 'updated_at', header: 'Last updated', render: (r: any) => relative(r.updated_at) },
  ]
}

export function RequestsOverview({ kind }: { kind: 'general' | 'petty_cash' }) {
  const k = KIND[kind]
  const can = useCan()
  const { data, isLoading } = useApi<any>(`/api/requests?kind=${kind}`)
  const [open, setOpen] = useState<string | null>(null)
  const items = data?.items ?? []
  const cnt = (f: (r: any) => boolean) => items.filter(f).length
  const sum = (f: (r: any) => boolean) => items.filter(f).reduce((s: number, r: any) => s + (r.amount ?? 0), 0)
  const byType = useMemo(() => {
    const m: Record<string, number> = {}
    items.forEach((r: any) => (m[r.req_type] = (m[r.req_type] ?? 0) + 1))
    return Object.entries(m).map(([name, value]) => ({ name, value }))
  }, [items])
  return (
    <>
      <PageHeader title={k.title} description={kind === 'general' ? 'Purchase, travel and other requests, with approval tracking.' : 'Cash floats for small business expenses.'}
        actions={can(k.feature, 'create') && <Link to={`${k.base}/new`} className="btn-primary"><Plus aria-hidden className="h-4 w-4" />New {k.single}</Link>} />
      <StatGrid source={items}>
        <StatCard label="Total requests" to={kind === 'petty_cash' ? '/e/petty-cash/mine' : '/e/requests/mine'} of={() => true} value={num(items.length)} icon={FilePlus2} />
        <StatCard label="Awaiting action" to={kind === 'petty_cash' ? '/e/petty-cash/mine' : '/e/requests/mine'} of={(r) => r.status === 'Pending approval'} value={num(cnt((r) => r.status === 'Pending approval'))} icon={Clock} tone="warning" />
        <StatCard label="Approved" to={kind === 'petty_cash' ? '/e/petty-cash/mine' : '/e/requests/mine'} of={(r) => ['Approved', 'Fulfilled'].includes(r.status)} value={num(cnt((r) => ['Approved', 'Fulfilled'].includes(r.status)))} icon={CheckCircle2} tone="success" />
        <StatCard label={kind === 'petty_cash' ? 'Issued to you' : 'Approved value'} to={kind === 'petty_cash' ? '/e/petty-cash/mine' : '/e/requests/mine'} of={(r) => ['Approved', 'Fulfilled'].includes(r.status)} measure={(r) => r.amount ?? 0} money value={usd(sum((r) => ['Approved', 'Fulfilled'].includes(r.status)))} icon={Wallet} />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Requests over time" data={data?.by_month} kind="line" loading={isLoading} />
        {kind === 'general' ? <ChartCard title="Requests by type" data={byType} kind="hbar" loading={isLoading} />
          : <ChartCard title="Requests by status" data={['Pending approval', 'Approved', 'Fulfilled', 'Rejected'].map((s) => ({ name: s, value: cnt((r) => r.status === s) }))} kind="hbar" loading={isLoading} />}
      </ChartGrid>
      <DataTable loading={isLoading} rows={items.slice(0, 10)} columns={requestCols(kind)} onRowClick={(r) => setOpen(r.id)} emptyTitle={`No ${k.single}s yet`} />
      <RequestDrawer id={open} onClose={() => setOpen(null)} />
    </>
  )
}

export function RequestList({ kind }: { kind: 'general' | 'petty_cash' }) {
  const k = KIND[kind]
  const can = useCan()
  const { data, isLoading, error, refetch } = useApi<any>(`/api/requests?kind=${kind}`)
  const [tab, setTab] = useState('All')
  const [open, setOpen] = useState<string | null>(null)
  const items = data?.items ?? []
  const tabs = ['All', 'Pending approval', 'Approved', 'Rejected', 'Draft']
  const shown = tab === 'All' ? items : items.filter((r: any) => (tab === 'Approved' ? ['Approved', 'Fulfilled'].includes(r.status) : r.status === tab))
  return (
    <>
      <PageHeader title={`My ${k.title.toLowerCase()}`} description="Select a row to see its approval timeline." actions={can(k.feature, 'create') && <Link to={`${k.base}/new`} className="btn-primary"><Plus aria-hidden className="h-4 w-4" />New {k.single}</Link>} />
      <Tabs label="Filter by status" value={tab} onChange={setTab} tabs={tabs.map((t) => ({ value: t, label: t, count: t === 'All' ? items.length : items.filter((r: any) => (t === 'Approved' ? ['Approved', 'Fulfilled'].includes(r.status) : r.status === t)).length }))} />
      <DataTable loading={isLoading} error={error} onRetry={refetch} rows={shown} columns={requestCols(kind)} onRowClick={(r) => setOpen(r.id)} searchKeys={['reference', 'title', 'req_type']} exportName={kind} />
      <RequestDrawer id={open} onClose={() => setOpen(null)} />
    </>
  )
}

export function NewRequest({ kind }: { kind: 'general' | 'petty_cash' }) {
  const k = KIND[kind]
  const { data: opts } = useApi<any>('/api/options')
  const nav = useNavigate()
  const qc = useQueryClient()
  const snack = useSnack()
  const [f, setF] = useState({ req_type: '', title: '', description: '', needed_by: '', amount: '', currency: 'USD' })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = (key: string, v: string) => setF((x) => ({ ...x, [key]: v }))
  const save = async (submit: boolean) => {
    const e: Record<string, string> = {}
    if (kind === 'general' && !f.req_type) e.req_type = 'Choose a request type.'
    if (!f.title.trim()) e.title = kind === 'general' ? 'Enter a title.' : 'Describe what the cash is for.'
    if (kind === 'petty_cash' && !(parseFloat(f.amount) > 0)) e.amount = 'Enter the amount you need.'
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true)
    try {
      const r = await api<any>('/api/requests', { body: { ...f, kind, amount: f.amount ? parseFloat(f.amount) : null, submit } })
      snack({ tone: 'success', message: `${r.reference} ${submit ? 'submitted for approval' : 'saved as draft'}.` })
      qc.invalidateQueries()
      nav(`${k.base}/mine`)
    } catch (err) {
      snack({ tone: 'error', message: (err as Error).message })
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <PageHeader title={`New ${k.single}`} description={kind === 'general' ? 'Your request goes to Finance for approval. You can follow each step under My requests.' : 'Finance approves and issues the float. Keep the receipts for everything you spend.'} />
      <form className="max-w-3xl" onSubmit={(e) => { e.preventDefault(); save(true) }} noValidate>
        <Card title="Request details">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {kind === 'general' && <Field label="Type" required error={errors.req_type}>{(id) => <Select id={id} className="input" value={f.req_type} onChange={(e) => set('req_type', e.target.value)}><option value="">Choose…</option>{opts?.request_types.map((t: string) => <option key={t}>{t}</option>)}</Select>}</Field>}
            <Field label={kind === 'general' ? 'Title' : 'Purpose'} required error={errors.title} className={kind === 'general' ? '' : 'sm:col-span-2'}>{(id) => <input id={id} className="input" value={f.title} onChange={(e) => set('title', e.target.value)} aria-invalid={!!errors.title} />}</Field>
            <Field label={kind === 'general' ? 'Estimated amount' : 'Amount'} required={kind === 'petty_cash'} error={errors.amount}>{(id) => <input id={id} inputMode="decimal" className="input tabular" value={f.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} />}</Field>
            <Field label="Currency" required>{(id) => <Select id={id} className="input" value={f.currency} onChange={(e) => set('currency', e.target.value)}>{opts?.currencies.map((c: string) => <option key={c}>{c}</option>)}</Select>}</Field>
            <Field label="Needed by">{(id) => <DateInput id={id} min={todayISO()} className="input" value={f.needed_by} onChange={(e) => set('needed_by', e.target.value)} />}</Field>
            <Field label="Business justification" className="sm:col-span-2">{(id) => <textarea id={id} className="input h-24 py-2" value={f.description} onChange={(e) => set('description', e.target.value)} />}</Field>
          </div>
          <div className="mt-5"><Notice>Approver: <b>Finance</b> (set by company policy).</Notice></div>
          <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-line pt-4">
            <button type="button" className="btn-ghost" onClick={() => nav(-1)}>Cancel</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => save(false)}>Save draft</button>
            <button className="btn-primary" disabled={busy}>Submit for approval</button>
          </div>
        </Card>
      </form>
    </>
  )
}

// ------------------------------------------------------------------ Meals

function useMonth() {
  const [month, setMonth] = useState(todayISO().slice(0, 7))
  return { month, setMonth, input: <DateInput type="month" aria-label="Month" className="input w-auto" value={month} max={todayISO().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} /> }
}

export function MealsOverview() {
  const { month, input } = useMonth()
  const { data, isLoading } = useApi<any>(`/api/meals/mine?month=${month}`)
  const days: string[] = data?.days ?? []
  const week = days.filter((d) => (Date.now() - new Date(d).getTime()) / 86400000 < 7).length
  return (
    <>
      <PageHeader title="Meals" description="Canteen meals recorded for you by the kitchen." actions={input} />
      <StatGrid source={days} dateOf={(d) => d}>
        <StatCard label="Meals this month" to="/e/meals/summary" of={() => true} value={num(days.length)} icon={Utensils} />
        <StatCard label="Meals in the last 7 days" to="/e/meals/summary" of={() => true} value={num(week)} icon={CalendarDays} />
        <StatCard label="Last meal" to="/e/meals/summary" value={days.length ? date(days[days.length - 1]) : '—'} icon={Clock} />
      </StatGrid>
      <ChartGrid>
        <ChartCard title="Meals per month" data={(data?.by_month ?? []).slice().reverse()} loading={isLoading} />
        <MealCalendar month={month} days={days} />
      </ChartGrid>
    </>
  )
}

function MealCalendar({ month, days }: { month: string; days: string[] }) {
  const [y, m] = month.split('-').map(Number)
  const first = new Date(y, m - 1, 1)
  const count = new Date(y, m, 0).getDate()
  const offset = (first.getDay() + 6) % 7
  const set = new Set(days)
  return (
    <Card title="Calendar" description="Days marked by the kitchen">
      <div className="grid grid-cols-7 gap-1 text-center text-xs">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => <div key={d} className="py-1 font-medium text-ink-2">{d}</div>)}
        {Array.from({ length: offset }).map((_, i) => <div key={'o' + i} />)}
        {Array.from({ length: count }).map((_, i) => {
          const d = `${month}-${String(i + 1).padStart(2, '0')}`
          const ate = set.has(d)
          return (
            <div key={d} className={`flex h-10 flex-col items-center justify-center rounded-md border ${ate ? 'border-primary-pale bg-primary-tint font-semibold text-ink-strong' : 'border-transparent text-ink-2'}`}>
              {i + 1}{ate && <span className="sr-only"> — meal recorded</span>}{ate && <Utensils aria-hidden className="h-3 w-3" />}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

export function MealsSummary() {
  const { month, input } = useMonth()
  const { data, isLoading } = useApi<any>(`/api/meals/mine?month=${month}`)
  const days: string[] = data?.days ?? []
  return (
    <>
      <PageHeader title="Monthly meal summary" description="View only. Contact the kitchen if an entry is wrong." actions={input} />
      <StatGrid><StatCard label="Total meals" to="/e/meals" value={num(days.length)} icon={Utensils} /></StatGrid>
      <DataTable loading={isLoading} rows={days.map((d) => ({ id: d, date: d }))} columns={[{ key: 'date', header: 'Date', render: (r) => new Date(r.date).toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long' }) }]} emptyTitle="No meals recorded this month" />
    </>
  )
}

// ------------------------------------------------------------------ My assets & profile

export function MyAssets() {
  const { data, isLoading } = useApi<any>('/api/my-assets')
  return (
    <>
      <PageHeader title="My assets" description="Company devices assigned to you." />
      <StatGrid><StatCard label="Devices assigned" value={num(data?.items?.length)} icon={Laptop} /></StatGrid>
      <DataTable loading={isLoading} rows={data?.items} rowKey="asset_tag" emptyTitle="No devices assigned to you" columns={[
        { key: 'asset_tag', header: 'Asset tag', className: 'font-medium' }, { key: 'device_type', header: 'Type' },
        { key: 'device', header: 'Device', render: (r) => `${r.make} ${r.model}` }, { key: 'serial', header: 'Serial number' },
        { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> }, { key: 'warranty_end', header: 'Warranty end', render: (r) => date(r.warranty_end) },
      ]} />
    </>
  )
}

export function Profile() {
  const me = useMe()
  const snack = useSnack()
  const { data } = useApi<any>('/api/profile')
  const p = data?.profile
  return (
    <>
      <PageHeader title="Profile" description="Your details are maintained by your Company Admin." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Details">
          {p && <DetailList items={[['Name', p.name], ['Company email', p.email], ['Employee number', p.employee_number], ['Department', p.department], ['Job title', p.job_title], ['Role', roleLabel(p.role)], ['Company', me.user.tenant_name], ['Last sign-in', dateTime(p.last_login)]]} />}
        </Card>
        <Card title="Security" description={`Active sessions: ${data?.active_sessions ?? '—'}. Changing your password signs out your other sessions.`}>
          <ChangePasswordForm base="/api/auth" onDone={() => snack({ tone: 'success', message: 'Password changed.' })} />
        </Card>
      </div>
    </>
  )
}
