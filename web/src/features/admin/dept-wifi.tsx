// Company Admin: what a department gives its people (groups, and whether people may choose it at
// first sign-in), and the company Wi-Fi networks (SSIDs) that trigger things on phones and PCs.
import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2, Wifi } from 'lucide-react'
import { api } from '@/shared/lib/api'
import { Card, Field, Modal, Notice, Skeleton, useApi, useMutate } from '@/shared/components/ui'

export function DepartmentSettings({ dept, onClose }: { dept: { id: string; name: string } | null; onClose: () => void }) {
  const { data } = useApi<any>(dept ? `/api/admin/departments/${dept.id}/settings` : null)
  const groups = useApi<any>(dept ? '/api/admin/groups' : null)
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState<{ self_select: boolean; group_ids: string[]; apply: boolean } | null>(null)
  useEffect(() => { if (data) setF({ self_select: data.self_select, group_ids: data.group_ids, apply: true }) }, [data])
  const save = async () => {
    if (!dept || !f) return
    const ok = await run(() => api(`/api/admin/departments/${dept.id}/settings`, { method: 'PUT', body: { self_select: f.self_select, group_ids: f.group_ids, apply_to_members: f.apply } }), 'Department saved.')
    if (ok) { qc.invalidateQueries(); onClose() }
  }
  const list = (groups.data?.items ?? []).filter((g: any) => !g.is_guest)
  return (
    <Modal open={!!dept} onClose={onClose} title={`${dept?.name ?? ''} · what people get`} wide
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !f} onClick={save}>Save</button></>}>
      {!f ? <Skeleton className="h-40" /> : (
        <div className="space-y-5">
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={f.self_select} onChange={(e) => setF({ ...f, self_select: e.target.checked })} />
            <span><span className="block font-medium text-ink-strong">People can choose this department when they first sign in</span>
              <span className="block text-[12px] text-ink-2">Everyone without a department picks theirs before using CoreOps (phone, web and desktop). Turn this off for departments only you should assign, such as Finance.</span></span>
          </label>
          <fieldset>
            <legend className="label">Groups people in this department get</legend>
            <p className="mb-2 text-[12px] text-ink-3">Given when someone chooses or is put in this department, so what they see matches their work.</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {list.map((g: any) => {
                const on = f.group_ids.includes(g.id)
                return (
                  <label key={g.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${on ? 'border-primary bg-primary-tint' : 'border-line hover:bg-muted'}`}>
                    <input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={on} onChange={(e) => setF({ ...f, group_ids: e.target.checked ? [...f.group_ids, g.id] : f.group_ids.filter((x) => x !== g.id) })} />
                    <span><span className="block font-medium">{g.name}</span><span className="block text-xs text-ink-2">{g.description}</span></span>
                  </label>
                )
              })}
              {!list.length && <p className="text-[13px] text-ink-2">No groups yet. Create groups in Groups first.</p>}
            </div>
          </fieldset>
          <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink-body">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={f.apply} onChange={(e) => setF({ ...f, apply: e.target.checked })} />
            Also give these groups to people already in this department
          </label>
        </div>
      )}
    </Modal>
  )
}

export function WifiCard() {
  const { data, isLoading } = useApi<any>('/api/admin/wifi')
  const qc = useQueryClient()
  const { busy, run } = useMutate()
  const [f, setF] = useState({ ssid: '', label: '', auto_lunch: true, auto_sync: true })
  const refresh = () => qc.invalidateQueries({ queryKey: ['/api/admin/wifi'] })
  const add = async () => {
    const ok = await run(() => api('/api/admin/wifi', { body: f }), 'Wi-Fi network saved.')
    if (ok) { setF({ ssid: '', label: '', auto_lunch: true, auto_sync: true }); refresh() }
  }
  const remove = async (w: any) => {
    if (!confirm(`Remove ${w.ssid}?`)) return
    await run(() => api(`/api/admin/wifi/${w.id}`, { method: 'DELETE' }), 'Removed.')
    refresh()
  }
  const items = data?.items ?? []
  return (
    <Card title="Company Wi-Fi" description="When someone's phone or the desktop app is on one of these networks, CoreOps does the things ticked below for them, once a day.">
      {isLoading ? <Skeleton className="h-20" /> : (
        <ul className="mb-4 divide-y divide-line rounded-xl border border-line">
          {items.map((w: any) => (
            <li key={w.id} className="flex items-center gap-3 px-3 py-2.5 text-[13px]">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-tint text-primary"><Wifi aria-hidden className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink-strong">{w.ssid}{w.label ? <span className="font-normal text-ink-2"> · {w.label}</span> : null}</span>
                <span className="block text-xs text-ink-2">{[w.auto_lunch ? 'Requests lunch' : null, w.auto_sync ? 'Sends waiting changes' : null].filter(Boolean).join(' · ') || 'Recognised only'}</span>
              </span>
              <button className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink-2 hover:bg-muted hover:text-error" aria-label={`Remove ${w.ssid}`} onClick={() => remove(w)}>
                <Trash2 aria-hidden className="h-4 w-4" />
              </button>
            </li>
          ))}
          {!items.length && <li className="px-3 py-3 text-[13px] text-ink-2">No networks yet.</li>}
        </ul>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Wi-Fi name (SSID)" required hint="Exactly as phones show it.">{(id) => <input id={id} className="input" maxLength={32} value={f.ssid} onChange={(e) => setF({ ...f, ssid: e.target.value })} />}</Field>
        <Field label="Label" hint="e.g. Head office">{(id) => <input id={id} className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />}</Field>
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-[13px]">
        <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={f.auto_lunch} onChange={(e) => setF({ ...f, auto_lunch: e.target.checked })} />Request today’s lunch (before the cut-off)</label>
        <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={f.auto_sync} onChange={(e) => setF({ ...f, auto_sync: e.target.checked })} />Send waiting changes and receipts</label>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <Notice tone="blue">Phones read the network name with location permission; nothing else about the network is sent.</Notice>
        <button className="btn-primary shrink-0" disabled={busy || !f.ssid.trim()} onClick={add}><Plus aria-hidden className="h-4 w-4" />Add network</button>
      </div>
    </Card>
  )
}
