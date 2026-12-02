// After signing in (web and the desktop app), someone with more than one workspace — Employee,
// Finance, Company Admin, Kitchen, Garage — chooses where to work. Asked once per sign-in; the
// account menu still switches between them at any time.
import { BadgeCheck, Building2, ChefHat, Landmark, ShieldCheck, Wrench } from 'lucide-react'
import type { Me } from '@/app/session'
import { AuthLayout } from '@/shared/components/auth-pages'

const INFO: Record<string, { text: string; icon: any }> = {
  employee: { text: 'Your claims, receipts, requests, lunch and the operations you look after', icon: BadgeCheck },
  finance: { text: 'Approvals, exceptions, payments, petty cash and garage invoices', icon: Landmark },
  admin: { text: 'People, departments, groups, access and company settings', icon: ShieldCheck },
  kitchen: { text: 'Food orders, daily dishes, kitchen staff and the kitchen dashboard', icon: ChefHat },
  garage: { text: 'Jobs, vehicles and invoices', icon: Wrench },
}

const KEY = 'co.workspace.chosen'
export const workspaceChosen = () => { try { return sessionStorage.getItem(KEY) === '1' } catch { return true } }
export const markWorkspaceChosen = () => { try { sessionStorage.setItem(KEY, '1') } catch { /* storage blocked */ } }
export const resetWorkspaceChoice = () => { try { sessionStorage.removeItem(KEY) } catch { /* storage blocked */ } }

export function ChooseWorkspace({ me, v, onPick }: { me: Me; v: any; onPick: (home: string) => void }) {
  return (
    <AuthLayout v={v}>
      <span className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-primary-tint text-primary"><Building2 aria-hidden className="h-5 w-5" /></span>
      <h2 className="text-2xl font-bold tracking-tight">Where are you working today?</h2>
      <p className="mt-1 mb-5 text-ink-2">Hi {me.user.name.split(' ')[0]}, choose a workspace. You can switch any time from your account menu.</p>
      <ul className="space-y-2">
        {me.nav.map((p) => {
          const info = INFO[p.key] ?? { text: '', icon: Building2 }
          const Icon = info.icon
          return (
            <li key={p.key}>
              <button type="button" onClick={() => { markWorkspaceChosen(); onPick(p.home || p.items[0]?.path || '/') }}
                className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-left transition hover:border-primary/50 hover:shadow-pop">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-on-primary"><Icon aria-hidden className="h-5 w-5" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-ink-strong">{p.name}</span>
                  <span className="block text-xs text-ink-2">{info.text}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </AuthLayout>
  )
}
