import { ComponentType, lazy } from 'react'

// Each portal is its own lazily loaded chunk: code for a portal is only downloaded
// when the signed-in user's menu contains one of its pages.
const E = () => import('./pages/employee')
const F = () => import('./pages/finance')
const A = () => import('./pages/admin')
const O = () => import('./pages/ops')
const G = () => import('./pages/garage')
const H = () => import('./pages/heatmap')
const OC = () => import('./pages/ocr')
const AC = () => import('./pages/access')
const RV = () => import('./pages/review')

const cache = new Map<string, ComponentType<any>>()
function L(loader: () => Promise<any>, name: string): ComponentType<any> {
  const k = loader.toString() + name
  if (!cache.has(k)) cache.set(k, lazy(() => loader().then((m) => ({ default: m[name] }))))
  return cache.get(k)!
}

type R = [string, () => ComponentType<any>, Record<string, any>?]

const ROUTES: R[] = [
  ['/e/home', () => L(E, 'Home')],
  ['/e/expenses', () => L(E, 'ExpensesOverview')],
  ['/e/expenses/new', () => L(E, 'NewExpense')],
  ['/e/expenses/all', () => L(E, 'ExpenseList'), { status: 'all' }],
  ['/e/expenses/pending', () => L(E, 'ExpenseList'), { status: 'pending' }],
  ['/e/expenses/approved', () => L(E, 'ExpenseList'), { status: 'approved' }],
  ['/e/expenses/rejected', () => L(E, 'ExpenseList'), { status: 'rejected' }],
  ['/e/receipts', () => L(E, 'ReceiptsOverview')],
  ['/e/receipts/upload', () => L(E, 'UploadReceipt')],
  ['/e/receipts/all', () => L(E, 'ReceiptList')],
  ['/e/requests', () => L(E, 'RequestsOverview'), { kind: 'general' }],
  ['/e/requests/new', () => L(E, 'NewRequest'), { kind: 'general' }],
  ['/e/requests/mine', () => L(E, 'RequestList'), { kind: 'general' }],
  ['/e/petty-cash', () => L(E, 'RequestsOverview'), { kind: 'petty_cash' }],
  ['/e/petty-cash/new', () => L(E, 'NewRequest'), { kind: 'petty_cash' }],
  ['/e/petty-cash/mine', () => L(E, 'RequestList'), { kind: 'petty_cash' }],
  ['/e/meals', () => L(E, 'MealsOverview')],
  ['/e/meals/summary', () => L(E, 'MealsSummary')],
  ['/e/my-assets', () => L(E, 'MyAssets')],
  ['/e/profile', () => L(E, 'Profile')],
  ['/e/compliance', () => L(O, 'ComplianceMap')],
  ['/e/compliance/new', () => L(O, 'LocationCapture')],
  ['/e/compliance/checklists', () => L(O, 'Checklists')],
  ['/e/compliance/:id', () => L(O, 'LocationDetail')],
  ['/e/compliance/:id/edit', () => L(O, 'LocationCapture')],
  ['/e/heatmap', () => L(H, 'HeatMap')],
  ['/e/ocr', () => L(OC, 'OcrScan')],
  ['/e/ocr/receipts', () => L(OC, 'OcrReceipts'), { scope: 'mine' }],
  ['/e/ocr/:id', () => L(OC, 'OcrDocument')],
  ['/f/ocr', () => L(OC, 'OcrReceipts'), { scope: 'all' }],
  ['/f/ocr/review', () => L(RV, 'ReviewPeople')],
  ['/f/ocr/review/:id', () => L(RV, 'ReviewPerson')],
  ['/f/ocr/:id', () => L(OC, 'OcrDocument')],
  ['/a/access', () => L(AC, 'ModuleAccess')],
  ['/e/kitchen', () => L(O, 'KitchenOverview')],
  ['/e/kitchen/daily', () => L(O, 'KitchenDaily')],
  ['/e/kitchen/summary', () => L(O, 'KitchenSummary')],
  ['/e/fleet', () => L(O, 'FleetOverview')],
  ['/e/fleet/vehicles', () => L(O, 'FleetVehicles')],
  ['/e/fleet/records', () => L(O, 'FleetRecords')],
  ['/e/it-assets', () => L(O, 'AssetsOverview')],
  ['/e/it-assets/registry', () => L(O, 'AssetRegistry')],
  ['/e/it-assets/new', () => L(O, 'AddAsset')],
  ['/f/dashboard', () => L(F, 'Dashboard')],
  ['/f/exceptions', () => L(F, 'ExceptionsOverview')],
  ['/f/exceptions/review', () => L(F, 'ExceptionQueue'), { state: 'open' }],
  ['/f/exceptions/resolved', () => L(F, 'ExceptionQueue'), { state: 'resolved' }],
  ['/f/expenses', () => L(F, 'ExpensesOverview')],
  ['/f/expenses/all', () => L(F, 'AllExpenses')],
  ['/f/expenses/by-department', () => L(F, 'ByDepartment')],
  ['/f/expenses/by-employee', () => L(F, 'ByEmployee')],
  ['/f/receipts', () => L(F, 'Receipts')],
  ['/f/payments', () => L(F, 'Payments'), { status: 'all' }],
  ['/f/payments/pending', () => L(F, 'Payments'), { status: 'pending' }],
  ['/f/payments/paid', () => L(F, 'Payments'), { status: 'paid' }],
  ['/f/petty-cash', () => L(F, 'PettyCash')],
  ['/f/garage-invoices', () => L(F, 'GarageInvoices')],
  ['/f/reports', () => L(F, 'Reports')],
  ['/f/stats', () => L(F, 'Stats')],
  ['/a/dashboard', () => L(A, 'Dashboard')],
  ['/a/users', () => L(A, 'Users'), { guests: false }],
  ['/a/users/invite', () => L(A, 'InviteUser')],
  ['/a/users/guests', () => L(A, 'Users'), { guests: true }],
  ['/a/users/:id', () => L(A, 'UserDetail')],
  ['/a/departments', () => L(A, 'Departments')],
  ['/a/groups', () => L(A, 'Groups')],
  ['/a/groups/portals', () => L(A, 'PortalMatrix')],
  ['/a/groups/:id', () => L(A, 'GroupEditor')],
  ['/a/policies', () => L(A, 'Policies')],
  ['/a/modules', () => L(A, 'Modules')],
  ['/a/audit', () => L(A, 'Audit')],
  ['/a/settings', () => L(A, 'Settings')],
  ['/g/jobs', () => L(G, 'JobsOverview')],
  ['/g/jobs/open', () => L(G, 'JobList'), { status: 'open' }],
  ['/g/jobs/in-progress', () => L(G, 'JobList'), { status: 'in-progress' }],
  ['/g/jobs/completed', () => L(G, 'JobList'), { status: 'completed' }],
  ['/g/vehicles', () => L(G, 'Vehicles')],
  ['/g/invoices', () => L(G, 'Invoices')],
]

function match(pattern: string, path: string): Record<string, string> | null {
  const a = pattern.split('/'), b = path.replace(/\/+$/, '').split('/')
  if (a.length !== b.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith(':')) params[a[i].slice(1)] = decodeURIComponent(b[i])
    else if (a[i] !== b[i]) return null
  }
  return params
}

/** Route guard: a page renders only if it is in the user's server-computed menu. */
export function resolvePage(path: string, allowed: Set<string>) {
  // Exact routes win over parameter routes (/a/users/invite vs /a/users/:id).
  const sorted = [...ROUTES].sort((x, y) => Number(x[0].includes(':')) - Number(y[0].includes(':')))
  for (const [pattern, comp, props] of sorted) {
    const p = match(pattern, path)
    if (!p) continue
    const dynamic = pattern.includes(':')
    const parent = dynamic ? pattern.slice(0, pattern.indexOf('/:')) : pattern
    if (!allowed.has(parent)) return null
    if (dynamic && p.id && ['new', 'invite', 'guests', 'portals', 'checklists', 'receipts'].includes(p.id)) return null
    return { Component: comp(), params: { ...(props ?? {}), ...p } }
  }
  return null
}
