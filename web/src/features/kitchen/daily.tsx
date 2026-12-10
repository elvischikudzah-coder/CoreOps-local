// Kitchen: overview and the daily meal sheet.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChefHat, Users } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { ChartCard } from '@/shared/components/charts'
import { EmptyState, Notice, PageHeader, Skeleton, StatCard, StatGrid, useApi, useSnack } from '@/shared/components/ui'
import { date, num, relative, todayISO } from '@/shared/lib/format'
import { useCan } from '@/app/session'
import { RequestsPerDayCard } from '@/features/kitchen/lunch'
import { DateInput } from '@/shared/components/pickers'
import { ForYouCard } from '@/shared/components/for-you'

// ================================================================== Kitchen

export function KitchenOverview() {
  const month = todayISO().slice(0, 7)
  const { data, isLoading } = useApi<any>(`/api/kitchen/summary?month=${month}`)
  const days: string[] = data?.days ?? []
  const perDay = days.map((d, i) => ({ name: d.slice(8), value: data.per_day[i] })).filter((_, i) => days[i] <= todayISO())
  const total = (data?.per_day ?? []).reduce((a: number, b: number) => a + b, 0)
  const working = perDay.filter((d) => d.value > 0).length
  return (
    <>
      <PageHeader title="Kitchen" description="Lunch orders and daily marking fill the lunch sheets automatically." actions={<><Link to="/meal-marking/daily" className="btn-primary"><ChefHat aria-hidden className="h-4 w-4" />Mark today's meals</Link></>} />
      <StatGrid>
        <StatCard label="Meals today" to="/meal-marking/daily" value={num(data?.today)} icon={ChefHat} period="day" trend={data?.per_day} rows={[['Busiest day', num(Math.max(0, ...(data?.per_day ?? [0])))]]} />
        <StatCard label="Meals this month" to="/meal-marking/summary" value={num(total)} icon={ChefHat} period="day" trend={(data?.per_day ?? []).reduce((acc: number[], v: number) => [...acc, (acc[acc.length - 1] ?? 0) + v], [])} rows={[['Serving days', num(working)]]} />
        <RequestsPerDayCard />
      </StatGrid>
      <div className="mb-6 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2">
        <ForYouCard />
        <ChartCard title="Meals per day" description="This month" data={perDay} loading={isLoading} />
      </div>
    </>
  )
}

export function KitchenDaily() {
  const can = useCan()
  const snack = useSnack()
  const qc = useQueryClient()
  const [day, setDay] = useState(todayISO())
  const [q, setQ] = useState('')
  const { data, isLoading, refetch } = useApi<any>(`/api/kitchen/daily?date=${day}`)
  const past = day < todayISO()
  const canEdit = can('ops.kitchen', 'create') && (!past || can('ops.kitchen', 'manage'))
  const items = (data?.items ?? []).filter((r: any) => !q || r.name.toLowerCase().includes(q.toLowerCase()) || (r.employee_number ?? '').toLowerCase().includes(q.toLowerCase()))
  const mark = async (r: any, ate: boolean, silent = false) => {
    try {
      await api('/api/kitchen/mark', { body: { user_id: r.id, date: day, ate } })
      if (!silent) snack({ tone: 'success', message: `${r.name}: ${ate ? 'meal recorded' : 'meal removed'}.`, action: { label: 'Undo', onClick: () => mark(r, !ate, true).then(() => refetch()) } })
      refetch(); qc.invalidateQueries({ queryKey: [`/api/kitchen/summary?month=${day.slice(0, 7)}`] })
    } catch (e) { snack({ tone: 'error', message: (e as Error).message }) }
  }
  const count = (data?.items ?? []).filter((r: any) => r.ate).length
  return (
    <>
      <PageHeader title="Daily meals" description="Tap Ate for each person who had a meal. Changes save immediately." actions={<DateInput aria-label="Date" className="input w-auto" value={day} max={todayISO()} onChange={(e) => e.target.value && setDay(e.target.value)} />} />
      {past && <div className="mb-4"><Notice tone={canEdit ? 'warning' : 'blue'}>{canEdit ? 'You are changing a past date. Changes are recorded in the audit log.' : 'Past dates are view only for your account.'}</Notice></div>}
      <StatGrid><StatCard label={`Meals on ${date(day)}`} value={num(count)} icon={ChefHat} /><StatCard label="People listed" value={num(data?.items?.length)} icon={Users} /></StatGrid>
      <div className="card overflow-hidden">
        <div className="border-b border-line p-3"><input aria-label="Search by name or employee number" className="input max-w-sm" placeholder="Search name or employee number…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus /></div>
        {isLoading ? <div className="p-4"><Skeleton className="h-40" /></div> : (
          <ul className="divide-y divide-line">
            {items.map((r: any) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <span className="min-w-0"><span className="block font-medium">{r.name}</span><span className="text-xs text-ink-2">{r.employee_number ?? '—'} · {r.department || 'No department'}{r.ate ? ` · marked ${relative(r.marked_at)} by ${r.marked_by}` : ''}</span></span>
                <button disabled={!canEdit} onClick={() => mark(r, !r.ate)} aria-pressed={!!r.ate} className={`flex h-11 min-w-[96px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${r.ate ? 'border-primary bg-primary text-white' : 'border-line bg-white hover:border-primary'}`}>
                  {r.ate ? <><Check aria-hidden className="h-4 w-4" />Ate</> : 'Not marked'}
                </button>
              </li>
            ))}
            {!items.length && <EmptyState title="No one matches" />}
          </ul>
        )}
      </div>
    </>
  )
}

