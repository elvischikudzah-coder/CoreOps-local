// Lunch orders: employees order lunch for TODAY (until the cut-off) for themselves, a colleague in
// their department, or a guest; the order marks them as having lunch straight away. The kitchen sees
// the day's orders (with dietary needs and dishes) and marks them served. The canteen can also order
// for any employee for today or tomorrow: that arrives as a suggestion the employee accepts or rejects.
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChefHat, Clock, HelpCircle, Plus, Salad, UserRound, Users, UtensilsCrossed, X } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Badge, Card, EmptyState, Field, Notice, PageHeader, Skeleton, StatCard, StatGrid, StatusBadge, useApi, useMutate, useOpenParam, useSnack } from '@/shared/components/ui'
import { UserAvatar } from '@/shared/components/avatar'
import { date, num, relative, todayISO } from '@/shared/lib/format'
import { useMe } from '@/app/session'
import { DateInput } from '@/shared/components/pickers'
import { DietaryDialog, OrderOnBehalf, dietLabel } from '@/features/kitchen/lunch'

export function OrderFood() {
  const me = useMe()
  const { data, isLoading } = useApi<any>('/api/meals/orders')
  const { data: diet } = useApi<any>('/api/meals/dietary')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const snack = useSnack()
  const [who, setWho] = useState<'self' | 'colleague' | 'guest'>('self')
  const [picked, setPicked] = useState<string[]>([])
  const [guest, setGuest] = useState({ name: '', company: '' })
  const [dish, setDish] = useState('')
  const [note, setNote] = useState('')
  const [dietOpen, setDietOpen] = useState(false)
  const [openId] = useOpenParam()
  // First visit to the food portal: ask about dietary needs once.
  useEffect(() => { if (data && data.dietary_set === false) setDietOpen(true) }, [data?.dietary_set])
  if (isLoading || !data) return <Skeleton className="h-64" />
  const today = data.today
  const nameOf = (id: string) => data.colleagues.find((c: any) => c.id === id)?.name ?? 'Colleague'
  const place = async () => {
    if (who === 'colleague') {
      // One order per colleague chosen; any that can't be ordered are reported by name.
      let ok = 0
      const failed: string[] = []
      for (const id of picked) {
        try { await api('/api/meals/orders', { body: { date: today, for: 'colleague', user_id: id, dish_id: dish || null, note } }); ok++ }
        catch (e: any) { failed.push(`${nameOf(id)}: ${e.message}`) }
      }
      if (ok) snack({ tone: 'success', message: ok === 1 ? `Lunch ordered for ${nameOf(picked[0])}. They’ve been told.` : `Lunch ordered for ${ok} colleagues. They’ve been told.` })
      if (failed.length) snack({ tone: 'warning', title: failed.length === 1 ? 'One wasn’t ordered' : `${failed.length} weren’t ordered`, message: failed.join(' · ') })
      if (ok) { setPicked([]); setNote(''); setDish(''); qc.invalidateQueries() }
      return
    }
    const ok = await run(() => api('/api/meals/orders', { body: { date: today, for: who, guest_name: guest.name, guest_company: guest.company, dish_id: dish || null, note } }),
      who === 'self' ? 'Lunch ordered. You’re marked for today.' : 'Guest lunch ordered.')
    if (ok) { setNote(''); setGuest({ name: '', company: '' }); setDish(''); qc.invalidateQueries() }
  }
  const cancel = async (id: string) => { if (await run(() => api(`/api/meals/orders/${id}`, { method: 'DELETE' }), 'Order cancelled.')) qc.invalidateQueries() }
  const reply = async (id: string, accept: boolean) => {
    if (await run(() => api(`/api/meals/orders/${id}/reply`, { body: { accept } }), accept ? 'Accepted. It’s your lunch order now.' : 'Rejected. The canteen has been told.')) qc.invalidateQueries()
  }
  // Lunches the canteen suggested for you (today or tomorrow), waiting for your answer.
  const suggestions = data.orders.filter((o: any) => o.status === 'Suggested' && o.for_user_id === me.user.id)
  const ready = data.can_order && !data.open && (who !== 'colleague' || picked.length > 0) && (who !== 'guest' || guest.name.trim())
  const choice = (on: boolean) => `flex cursor-pointer items-center gap-2 rounded-xl border px-4 py-3 text-[13px] transition ${on ? 'border-ink-strong bg-muted font-medium text-ink-strong' : 'border-line bg-surface hover:border-ink-3'}`
  const todays = data.orders.filter((o: any) => o.order_date === today && o.status !== 'Suggested')
  const myDiet = dietLabel(diet ? JSON.stringify(diet.items ?? []) : null, diet?.note)
  return (
    <>
      <PageHeader title="Order lunch" description={`Lunch for today, ${date(today)}. Orders close at ${data.cutoff}. You can order for yourself, colleagues in your department (several at once), or a guest.`} />
      {suggestions.length > 0 && (
        <Card title="Suggested by the canteen" description="The canteen has put you down for lunch. Accept it to make it your order, or reject it." className="mb-4">
          <ul className="divide-y divide-line">
            {suggestions.map((o: any) => (
              <li key={o.id} className={`flex flex-wrap items-center gap-3 py-3 text-[13px] ${o.id === openId ? 'rounded-xl bg-primary-tint/40 px-2' : ''}`}>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-ink-strong"><HelpCircle aria-hidden className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-ink-strong">Lunch {o.order_date === today ? 'today' : 'tomorrow'}{o.dish ? ` · ${o.dish}` : ''}</span>
                  <span className="block text-[12px] text-ink-3">Suggested by {o.ordered_by_name}{o.note ? ` · ${o.note}` : ''}</span>
                </span>
                <button className="btn-secondary btn-sm" disabled={busy} onClick={() => reply(o.id, false)}><X aria-hidden className="h-4 w-4" />Reject</button>
                <button className="btn-primary btn-sm" disabled={busy} onClick={() => reply(o.id, true)}><Check aria-hidden className="h-4 w-4" />Accept</button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]">
        <Card title="Today’s lunch" className="min-w-0" actions={<button className="link text-[13px]" onClick={() => setDietOpen(true)}>Dietary needs{myDiet ? `: ${myDiet}` : ''}</button>}>
          {data.open && <div className="mb-4"><Notice tone="warning">{data.open}</Notice></div>}
          <p className="mb-2 text-[13px] font-medium text-ink-strong">Who is it for?</p>
          <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button type="button" aria-pressed={who === 'self'} className={choice(who === 'self')} onClick={() => setWho('self')}><UserRound aria-hidden className="h-4 w-4" />Me</button>
            <button type="button" aria-pressed={who === 'colleague'} className={choice(who === 'colleague')} onClick={() => setWho('colleague')}><Users aria-hidden className="h-4 w-4" />Colleagues</button>
            <button type="button" aria-pressed={who === 'guest'} className={choice(who === 'guest')} onClick={() => setWho('guest')}><UtensilsCrossed aria-hidden className="h-4 w-4" />A guest</button>
          </div>
          {who === 'colleague' && !data.colleagues.length && (
            <div className="mb-4"><Notice tone="blue">{data.department ? `Nobody else in ${data.department} can be ordered for right now.` : 'You’re not in a department yet, so there are no colleagues to order for. Ask your Company Admin to add you to your department.'}</Notice></div>
          )}
          {who === 'colleague' && data.colleagues.length > 0 && (
            <div className="mb-2 flex items-center justify-between text-[12.5px] text-ink-2">
              <span>{data.department ? `${data.department} · ` : ''}{picked.length} selected</span>
              <button type="button" className="link" onClick={() => setPicked(picked.length === data.colleagues.length ? [] : data.colleagues.map((c: any) => c.id))}>{picked.length === data.colleagues.length ? 'Clear' : 'Select all'}</button>
            </div>
          )}
          {who === 'colleague' && data.colleagues.length > 0 && (
            <div className="mb-4 grid max-h-64 grid-cols-1 gap-2 overflow-y-auto sm:grid-cols-2">
              {data.colleagues.map((c: any) => (
                <button key={c.id} type="button" aria-pressed={picked.includes(c.id)} className={choice(picked.includes(c.id))} onClick={() => setPicked(picked.includes(c.id) ? picked.filter((x) => x !== c.id) : [...picked, c.id])}>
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
          {data.dishes.length > 0 && <>
            <p className="mb-2 text-[13px] font-medium text-ink-strong">Today’s dishes</p>
            <div className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button type="button" aria-pressed={dish === ''} className={choice(dish === '')} onClick={() => setDish('')}>No preference</button>
              {data.dishes.map((d: any) => (
                <button key={d.id} type="button" aria-pressed={dish === d.id} className={`${choice(dish === d.id)} items-start`} onClick={() => setDish(d.id)}>
                  <Salad aria-hidden className="mt-0.5 h-4 w-4 shrink-0" /><span className="text-left">{d.name}{d.description && <span className="block text-[11px] font-normal text-ink-3">{d.description}</span>}</span>
                </button>
              ))}
            </div>
          </>}
          <Field label="Note for the kitchen">{(id) => <input id={id} className="input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. small portion" />}</Field>
          <div className="mt-4 flex justify-end border-t border-line pt-4"><button className="btn-primary" disabled={busy || !ready} onClick={place}><ChefHat aria-hidden className="h-4 w-4" />Order lunch</button></div>
        </Card>
        <Card title="Today’s orders" className="lg:sticky lg:top-4" description="Your lunch, and lunches you ordered for others.">
          {todays.length ? (
            <ul className="divide-y divide-line">
              {todays.map((o: any) => (
                <li key={o.id} className="flex items-center gap-3 py-3 text-[13px]">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-ink-strong"><ChefHat aria-hidden className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink-strong">Lunch{o.dish ? ` · ${o.dish}` : ''}</span>
                    <span className="block text-[12px] text-ink-3">{o.guest_name ? `Guest: ${o.guest_name}${o.guest_company ? ` (${o.guest_company})` : ''}` : !o.mine ? `Ordered for you by ${o.ordered_by_name}` : o.for_user_id === me.user.id ? 'For you' : `For ${o.for_name}`}</span>
                  </span>
                  <StatusBadge status={o.status === 'Ordered' ? 'Scheduled' : o.status} />
                  {o.status === 'Ordered' && !data.open && <button className="btn-ghost btn-sm" aria-label="Cancel order" title="Cancel order" disabled={busy} onClick={() => cancel(o.id)}><X aria-hidden className="h-4 w-4" /></button>}
                </li>
              ))}
            </ul>
          ) : <EmptyState title="No lunch ordered yet today" />}
        </Card>
      </div>
      <DietaryDialog open={dietOpen} first={data.dietary_set === false} onClose={() => setDietOpen(false)} />
    </>
  )
}

const addDay = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }

export function KitchenOrders() {
  const [day, setDay] = useState<string>(todayISO())
  const { data, isLoading } = useApi<any>(`/api/kitchen/orders?date=${day}`)
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [onBehalf, setOnBehalf] = useState(false)
  const serve = async (id: string) => { if (await run(() => api(`/api/kitchen/orders/${id}/served`, { method: 'POST' }))) qc.invalidateQueries() }
  const cancel = async (id: string) => { if (await run(() => api(`/api/meals/orders/${id}`, { method: 'DELETE' }), 'Order cancelled.')) qc.invalidateQueries() }
  const all: any[] = data?.items ?? []
  const items = all.filter((i) => i.status !== 'Suggested')
  const waiting = all.filter((i) => i.status === 'Suggested')
  const today = data?.today ?? todayISO()
  const isToday = day === today
  // The canteen orders for today and tomorrow.
  const canPlace = day === today || day === addDay(today, 1)
  return (
    <>
      <PageHeader title="Lunch orders" description="Every order marks the person as having lunch. Lunch you order for employees is sent to them as a suggestion to accept or reject."
        actions={<>
          <div role="radiogroup" aria-label="Day" className="seg border border-line">
            <button role="radio" aria-checked={day === today} onClick={() => setDay(today)}>Today</button>
            <button role="radio" aria-checked={day === addDay(today, 1)} onClick={() => setDay(addDay(today, 1))}>Tomorrow</button>
          </div>
          <DateInput aria-label="Other day" className="input w-auto" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          {data?.can_order && canPlace && <button className="btn-primary" onClick={() => setOnBehalf(true)}><Plus aria-hidden className="h-4 w-4" />Order for employees</button>}
        </>} />
      <StatGrid>
        <StatCard label={`Orders · ${date(day)}`} value={num(items.length)} icon={ChefHat} />
        <StatCard label="Served" value={num(items.filter((i) => i.status === 'Served').length)} icon={Check} />
        <StatCard label="Still to serve" value={num(items.filter((i) => i.status === 'Ordered').length)} icon={Clock} />
        <StatCard label="Waiting for a reply" value={num(waiting.length)} icon={Users} hint={`${num(items.filter((i) => i.guest).length)} guests / external`} />
      </StatGrid>
      {waiting.length > 0 && (
        <Card title={`Suggested · waiting for a reply · ${waiting.length}`} description="Not counted until the person accepts. You can withdraw a suggestion." className="mb-4">
          <ul className="divide-y divide-line">
            {waiting.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                <UserAvatar id={o.user_id} name={o.name} avatar={o.avatar} size={30} />
                <span className="min-w-0 flex-1"><span className="block font-medium text-ink-strong">{o.name}</span><span className="block text-[12px] text-ink-3">{[o.dish ? `Dish: ${o.dish}` : null, o.department, `suggested by ${o.ordered_by_name}`].filter(Boolean).join(' · ')}</span></span>
                <Badge tone="warning">Waiting</Badge>
                {data.can_order && canPlace && <button className="btn-ghost btn-sm px-2" aria-label={`Withdraw ${o.name}'s suggestion`} title="Withdraw" disabled={busy} onClick={() => cancel(o.id)}><X aria-hidden className="h-4 w-4" /></button>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {(data?.by_dish ?? []).length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {data.by_dish.map((d: any) => <span key={d.name} className="rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] text-ink-body"><b className="text-ink-strong">{d.value}</b> × {d.name}</span>)}
        </div>
      )}
      {isLoading ? <Skeleton className="h-48" /> : !items.length ? <EmptyState title="No orders for this day" /> : (
        <Card title={`Lunch · ${items.length}`} description={`${items.filter((r) => r.status === 'Served').length} served`}>
          <ul className="divide-y divide-line">
            {items.map((o) => {
              const diet = dietLabel(o.dietary, o.dietary_note)
              return (
                <li key={o.id} className="flex items-center gap-3 py-2.5 text-[13px]">
                  <UserAvatar id={o.user_id} name={o.name} avatar={o.avatar} size={30} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink-strong">{o.name} <span className={`font-normal ${o.guest ? 'italic text-ink-3' : 'text-ink-3'}`}>· {o.guest ? 'External' : o.employee_number ?? '—'}</span></span>
                    <span className="block text-[12px] text-ink-3">{[o.dish ? `Dish: ${o.dish}` : null, o.department, o.guest_company, o.guest || o.ordered_by_name !== o.name ? `ordered by ${o.ordered_by_name}` : null, o.note].filter(Boolean).join(' · ')}</span>
                    {diet && <span className="mt-0.5 inline-block rounded-md bg-warning-bg px-1.5 py-0.5 text-[11px] text-warning-ink">Dietary: {diet}</span>}
                  </span>
                  {o.status === 'Served' ? <span className="text-[12px] text-success">Served {relative(o.served_at)}</span>
                    : <>
                      {data.can_serve && isToday && <button className="btn-secondary btn-sm" disabled={busy} onClick={() => serve(o.id)}><Check aria-hidden className="h-4 w-4" />Served</button>}
                      {data.can_order && canPlace && <button className="btn-ghost btn-sm px-2" aria-label={`Cancel ${o.name}'s order`} title="Cancel order" disabled={busy} onClick={() => cancel(o.id)}><X aria-hidden className="h-4 w-4" /></button>}
                      {!data.can_serve && <Badge>Ordered</Badge>}
                    </>}
                </li>
              )
            })}
          </ul>
        </Card>
      )}
      <OrderOnBehalf open={onBehalf} day={day} onClose={() => setOnBehalf(false)} />
    </>
  )
}
