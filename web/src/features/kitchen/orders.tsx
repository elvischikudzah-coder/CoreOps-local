// Food orders: employees order for themselves, a colleague in their department, or a guest;
// the kitchen sees the day's orders and marks them served.
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChefHat, Clock, UserRound, Users, UtensilsCrossed, X } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Badge, Card, EmptyState, Field, Notice, PageHeader, Skeleton, StatCard, StatGrid, StatusBadge, useApi, useMutate } from '@/shared/components/ui'
import { UserAvatar } from '@/shared/components/avatar'
import { date, num, relative } from '@/shared/lib/format'
import { useMe } from '@/app/session'
import { DateInput } from '@/shared/components/pickers'

const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }
const dayName = (iso: string, today: string) => iso === today ? 'Today' : iso === addDays(today, 1) ? 'Tomorrow' : new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })

export function OrderFood() {
  const me = useMe()
  const [day, setDay] = useState<string | null>(null)
  const { data, isLoading } = useApi<any>(`/api/meals/orders${day ? `?date=${day}` : ''}`)
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [who, setWho] = useState<'self' | 'colleague' | 'guest'>('self')
  const [meal, setMeal] = useState('')
  const [colleague, setColleague] = useState('')
  const [guest, setGuest] = useState({ name: '', company: '' })
  const [note, setNote] = useState('')
  useEffect(() => { if (data && !day) setDay(data.today) }, [data])
  useEffect(() => { if (data?.meal_types?.length && !data.meal_types.some((m: any) => m.id === meal)) setMeal(data.meal_types[0].id) }, [data])
  if (isLoading || !data) return <Skeleton className="h-64" />
  const days = Array.from({ length: data.max_days_ahead + 1 }, (_, i) => addDays(data.today, i))
  const place = async () => {
    const ok = await run(() => api('/api/meals/orders', { body: { date: day, meal_type_id: meal || null, for: who, user_id: colleague, guest_name: guest.name, guest_company: guest.company, note } }),
      who === 'self' ? 'Ordered.' : who === 'colleague' ? 'Ordered. They have been told.' : 'Guest meal ordered.')
    if (ok) { setNote(''); setGuest({ name: '', company: '' }); qc.invalidateQueries() }
  }
  const cancel = async (id: string) => { if (await run(() => api(`/api/meals/orders/${id}`, { method: 'DELETE' }), 'Order cancelled.')) qc.invalidateQueries() }
  const ready = data.can_order && !data.open && (who !== 'colleague' || colleague) && (who !== 'guest' || guest.name.trim()) && (meal || !data.meal_types.length)
  const choice = (on: boolean) => `flex cursor-pointer items-center gap-2 rounded-xl border px-4 py-3 text-[13px] transition ${on ? 'border-primary bg-primary-tint font-medium text-ink-strong' : 'border-line bg-surface hover:border-primary/60'}`
  return (
    <>
      <PageHeader title="Order food" description={`Order for today (until ${data.cutoff}) or up to ${data.max_days_ahead} days ahead — for yourself, a colleague in your department, or a guest.`} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card title="New order" className="xl:col-span-2">
          <div role="tablist" aria-label="Day" className="mb-4 flex gap-2 overflow-x-auto pb-1">
            {days.map((d) => <button key={d} role="tab" aria-selected={d === day} className={`${choice(d === day)} shrink-0`} onClick={() => setDay(d)}>{dayName(d, data.today)}</button>)}
          </div>
          {data.open && <div className="mb-4"><Notice tone="warning">{data.open}</Notice></div>}
          <p className="mb-2 text-[13px] font-medium text-ink-strong">Who is it for?</p>
          <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button type="button" aria-pressed={who === 'self'} className={choice(who === 'self')} onClick={() => setWho('self')}><UserRound aria-hidden className="h-4 w-4" />Me</button>
            <button type="button" aria-pressed={who === 'colleague'} className={choice(who === 'colleague')} disabled={!data.colleagues.length} onClick={() => setWho('colleague')}><Users aria-hidden className="h-4 w-4" />A colleague</button>
            <button type="button" aria-pressed={who === 'guest'} className={choice(who === 'guest')} onClick={() => setWho('guest')}><UtensilsCrossed aria-hidden className="h-4 w-4" />A guest</button>
          </div>
          {who === 'colleague' && (
            <div className="mb-4 grid max-h-64 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
              {data.colleagues.map((c: any) => (
                <button key={c.id} type="button" aria-pressed={colleague === c.id} className={choice(colleague === c.id)} onClick={() => setColleague(c.id)}>
                  <UserAvatar id={c.id} name={c.name} avatar={c.avatar} size={28} /><span className="text-left">{c.name}<span className="block text-[11px] font-normal text-ink-3">{c.job_title ?? ''}</span></span>
                </button>
              ))}
            </div>
          )}
          {who === 'guest' && (
            <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Field label="Guest name" required>{(id) => <input id={id} className="input" value={guest.name} onChange={(e) => setGuest({ ...guest, name: e.target.value })} />}</Field>
              <Field label="Company / visiting from">{(id) => <input id={id} className="input" value={guest.company} onChange={(e) => setGuest({ ...guest, company: e.target.value })} />}</Field>
            </div>
          )}
          {data.meal_types.length > 0 && <>
            <p className="mb-2 text-[13px] font-medium text-ink-strong">Meal</p>
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {data.meal_types.map((m: any) => <button key={m.id} type="button" aria-pressed={meal === m.id} className={`${choice(meal === m.id)} flex-col items-start gap-0.5`} onClick={() => setMeal(m.id)}><span>{m.name}</span><span className="text-[11px] font-normal text-ink-3">{m.starts_at}–{m.ends_at}</span></button>)}
            </div>
          </>}
          <Field label="Note for the kitchen">{(id) => <input id={id} className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. vegetarian, no onions" />}</Field>
          <div className="mt-4 flex justify-end border-t border-line pt-4"><button className="btn-primary" disabled={busy || !ready} onClick={place}><ChefHat aria-hidden className="h-4 w-4" />Place order</button></div>
        </Card>
        <Card title="Your upcoming orders" description="Orders you placed, and meals colleagues ordered for you.">
          {data.orders.length ? (
            <ul className="divide-y divide-line">
              {data.orders.map((o: any) => (
                <li key={o.id} className="flex items-center gap-3 py-3 text-[13px]">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-tint text-primary"><ChefHat aria-hidden className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink-strong">{dayName(o.order_date, data.today)} · {o.meal ?? 'Meal'}</span>
                    <span className="block text-[12px] text-ink-3">{o.guest_name ? `Guest: ${o.guest_name}${o.guest_company ? ` (${o.guest_company})` : ''}` : !o.mine ? `Ordered for you by ${o.ordered_by_name}` : o.for_user_id === me.user.id ? 'For you' : `For ${o.for_name}`}</span>
                  </span>
                  <StatusBadge status={o.status === 'Ordered' ? 'Scheduled' : o.status} />
                  {o.status === 'Ordered' && <button className="btn-ghost btn-sm" aria-label="Cancel order" title="Cancel order" disabled={busy} onClick={() => cancel(o.id)}><X aria-hidden className="h-4 w-4" /></button>}
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No orders yet" />}
        </Card>
      </div>
    </>
  )
}

export function KitchenOrders() {
  const [day, setDay] = useState<string>(new Date().toISOString().slice(0, 10))
  const { data, isLoading } = useApi<any>(`/api/kitchen/orders?date=${day}`)
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const serve = async (id: string) => { if (await run(() => api(`/api/kitchen/orders/${id}/served`, { method: 'POST' }))) qc.invalidateQueries() }
  const items: any[] = data?.items ?? []
  const groups = [...new Set(items.map((i) => i.meal ?? 'Meal'))]
  return (
    <>
      <PageHeader title="Food orders" description="What people ordered. Marking an order served also records the meal in daily meal marking."
        actions={<DateInput aria-label="Day" className="input w-auto" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />} />
      <StatGrid>
        <StatCard label={`Orders · ${date(day)}`} value={num(items.length)} icon={ChefHat} />
        <StatCard label="Served" value={num(items.filter((i) => i.status === 'Served').length)} icon={Check} />
        <StatCard label="Still to serve" value={num(items.filter((i) => i.status === 'Ordered').length)} icon={Clock} />
        <StatCard label="Guests" value={num(items.filter((i) => i.guest).length)} icon={Users} />
      </StatGrid>
      {isLoading ? <Skeleton className="h-48" /> : !items.length ? <EmptyState title="No orders for this day" /> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {groups.map((g) => {
            const rows = items.filter((i) => (i.meal ?? 'Meal') === g)
            return (
              <Card key={g} title={`${g} · ${rows.length}`} description={`${rows.filter((r) => r.status === 'Served').length} served`}>
                <ul className="divide-y divide-line">
                  {rows.map((o) => (
                    <li key={o.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                      <UserAvatar id={o.user_id} name={o.name} avatar={o.avatar} size={30} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-ink-strong">{o.name}{o.guest ? <> <Badge tone="blue">Guest</Badge></> : null}</span>
                        <span className="block text-[12px] text-ink-3">{[o.department, o.guest_company, o.guest || o.ordered_by_name !== o.name ? `ordered by ${o.ordered_by_name}` : null, o.note].filter(Boolean).join(' · ')}</span>
                      </span>
                      {o.status === 'Served' ? <span className="text-[12px] text-success">Served {relative(o.served_at)}</span>
                        : data.can_serve ? <button className="btn-secondary btn-sm" disabled={busy} onClick={() => serve(o.id)}><Check aria-hidden className="h-4 w-4" />Served</button> : <StatusBadge status="Scheduled" />}
                    </li>
                  ))}
                </ul>
              </Card>
            )
          })}
        </div>
      )}
    </>
  )
}
