import { ComponentType, lazy } from 'react'

// Each portal is its own lazily loaded chunk: code for a portal is only downloaded
// when the signed-in user's menu contains one of its pages.
const E = () => import('@/features/employee/employee')
const F = () => import('@/features/finance/finance')
const RH = () => import('@/features/receipts/hub')
const A = () => import('@/features/admin/admin')
const O = () => import('@/features/operations/compliance-pages')
const KD = () => import('@/features/kitchen/daily')
const FP = () => import('@/features/vehicles/fleet-pages')
const IT = () => import('@/features/it/assets')
const G = () => import('@/features/garage/garage')
const OC = () => import('@/features/receipts/scanner')
const AC = () => import('@/features/admin/access')
const RV = () => import('@/features/receipts/review')
const DD = () => import('@/features/finance/department-dashboard')
const ST = () => import('@/features/settings/settings')
const MV = () => import('@/features/vehicles/my-vehicle')
const FV = () => import('@/features/vehicles/fleet')
const K = () => import('@/features/kitchen/kitchen')
const DV = () => import('@/features/it/devices')
const KO = () => import('@/features/kitchen/orders')
const KL = () => import('@/features/kitchen/lunch')
const CM = () => import('@/features/operations/compliance-map')
const VM = () => import('@/features/vehicles/monitor')
const GR = () => import('@/features/vehicles/garages')
const RS = () => import('@/features/garage/record-service')

const cache = new Map<string, ComponentType<any>>()
function L(loader: () => Promise<any>, name: string): ComponentType<any> {
  const k = loader.toString() + name
  if (!cache.has(k)) cache.set(k, lazy(() => loader().then((m) => ({ default: m[name] }))))
  return cache.get(k)!
}

type R = [string, () => ComponentType<any>, Record<string, any>?]

const ROUTES: R[] = [
  ['/home', () => L(E, 'Home')],
  ['/expenses', () => L(E, 'ExpensesOverview')],
  ['/expenses/new', () => L(E, 'NewExpense')],
  ['/expenses/all', () => L(E, 'ExpenseList'), { status: 'all' }],
  ['/expenses/pending', () => L(E, 'ExpenseList'), { status: 'pending' }],
  ['/expenses/approved', () => L(E, 'ExpenseList'), { status: 'approved' }],
  ['/expenses/rejected', () => L(E, 'ExpenseList'), { status: 'rejected' }],
  ['/requests', () => L(E, 'RequestsOverview'), { kind: 'general' }],
  ['/requests/new', () => L(E, 'NewRequest'), { kind: 'general' }],
  ['/requests/mine', () => L(E, 'RequestList'), { kind: 'general' }],
  ['/petty-cash', () => L(E, 'RequestsOverview'), { kind: 'petty_cash' }],
  ['/petty-cash/new', () => L(E, 'NewRequest'), { kind: 'petty_cash' }],
  ['/petty-cash/mine', () => L(E, 'RequestList'), { kind: 'petty_cash' }],
  ['/petty-cash/approvals', () => L(E, 'PettyApprovals')],
  ['/meals', () => L(E, 'MealsOverview')],
  ['/meals/summary', () => L(E, 'MealsSummary')],
  ['/my-assets', () => L(DV, 'MyAssetsWithLost')],
  ['/profile', () => L(ST, 'Settings')],
  ['/compliance', () => L(CM, 'ComplianceMap')],
  ['/compliance/new', () => L(O, 'LocationCapture')],
  ['/compliance/checklists', () => L(O, 'Checklists')],
  ['/compliance/:id', () => L(O, 'LocationDetail')],
  ['/compliance/:id/edit', () => L(O, 'LocationCapture')],
  ['/ocr', () => L(RH, 'ReceiptHub')],
  ['/ocr/receipts', () => L(RH, 'ExtractedReceipts')],
  ['/ocr/colleagues', () => L(RH, 'ColleagueReceipts')],
  ['/ocr/:id', () => L(OC, 'OcrDocument')],
  ['/finance/ocr', () => L(OC, 'OcrReceipts'), { scope: 'all' }],
  ['/finance/ocr/review', () => L(RV, 'ReviewPeople')],
  ['/finance/ocr/review/:id', () => L(RV, 'ReviewPerson')],
  ['/finance/ocr/:id', () => L(OC, 'OcrDocument')],
  ['/admin/access', () => L(AC, 'ModuleAccess')],
  ['/meal-marking', () => L(KD, 'KitchenOverview')],
  ['/meal-marking/daily', () => L(KD, 'KitchenDaily')],
  ['/meal-marking/summary', () => L(KL, 'LunchSheets')],
  ['/fleet', () => L(FP, 'FleetOverview')],
  ['/fleet/vehicles', () => L(FP, 'FleetVehicles')],
  ['/fleet/records', () => L(FP, 'FleetRecords')],
  ['/fleet/vehicles/:id', () => L(FV, 'FleetVehicle')],
  ['/fleet/issues', () => L(FV, 'FleetIssues')],
  ['/fleet/mileage', () => L(FV, 'FleetMileage')],
  ['/fleet/garages', () => L(GR, 'Garages')],
  ['/monitor', () => L(VM, 'ServiceSchedule')],
  ['/monitor/people', () => L(VM, 'Monitors')],
  ['/monitor/:id', () => L(VM, 'VehicleInsights')],
  ['/my-vehicle', () => L(MV, 'MyVehicle')],
  ['/my-vehicle/report', () => L(MV, 'ReportIssue')],
  ['/my-vehicle/issues', () => L(MV, 'MyIssues')],
  ['/my-vehicle/issues/:id', () => L(MV, 'MyIssue')],
  ['/kitchen/dashboard', () => L(K, 'KitchenDashboard')],
  ['/kitchen/orders', () => L(KO, 'KitchenOrders')],
  ['/kitchen/dishes', () => L(KL, 'KitchenDishes')],
  ['/kitchen/sheets', () => L(KL, 'LunchSheets')],
  ['/meals/order', () => L(KO, 'OrderFood')],
  ['/kitchen/staff', () => L(K, 'KitchenStaff')],
  ['/kitchen/settings', () => L(K, 'KitchenSettings')],
  ['/it-assets', () => L(IT, 'AssetsOverview')],
  ['/it-assets/registry', () => L(IT, 'AssetRegistry')],
  ['/it-assets/new', () => L(IT, 'AddAsset')],
  ['/it-assets/phones', () => L(DV, 'ManagedPhones')],
  ['/it-assets/phones/:id', () => L(DV, 'PhoneDetail')],
  ['/it-assets/lost', () => L(DV, 'LostPhones')],
  ['/it-assets/lost/:id', () => L(DV, 'LostPhone')],
  ['/it-assets/enroll', () => L(DV, 'EnrollPhone')],
  ['/finance/dashboard', () => L(F, 'Dashboard')],
  ['/finance/exceptions', () => L(F, 'ExceptionsOverview')],
  ['/finance/exceptions/review', () => L(F, 'ExceptionQueue'), { state: 'open' }],
  ['/finance/exceptions/resolved', () => L(F, 'ExceptionQueue'), { state: 'resolved' }],
  ['/finance/expenses', () => L(F, 'ExpensesOverview')],
  ['/finance/expenses/all', () => L(F, 'AllExpenses')],
  ['/finance/expenses/by-department', () => L(F, 'ByDepartment')],
  ['/finance/expenses/by-employee', () => L(F, 'ByEmployee')],
  ['/finance/expenses/by-department/:id', () => L(DD, 'DepartmentDashboard')],
  ['/finance/expenses/by-department/:id/people', () => L(F, 'DepartmentPeople')],
  ['/finance/expenses/by-employee/:id', () => L(F, 'EmployeeReceipts')],
  ['/finance/receipts', () => L(RH, 'FinanceReceiptGallery')],
  ['/finance/payments', () => L(F, 'Payments'), { status: 'all' }],
  ['/finance/payments/pending', () => L(F, 'Payments'), { status: 'pending' }],
  ['/finance/payments/paid', () => L(F, 'Payments'), { status: 'paid' }],
  ['/finance/petty-cash', () => L(F, 'PettyCash')],
  ['/finance/garage-invoices', () => L(F, 'GarageInvoices')],
  ['/finance/reports', () => L(F, 'Reports')],
  ['/finance/stats', () => L(F, 'Stats')],
  ['/admin/dashboard', () => L(A, 'Dashboard')],
  ['/admin/users', () => L(A, 'Users'), { guests: false }],
  ['/admin/users/invite', () => L(A, 'InviteUser')],
  ['/admin/users/guests', () => L(A, 'Users'), { guests: true }],
  ['/admin/users/:id', () => L(A, 'UserDetail')],
  ['/admin/departments', () => L(A, 'Departments')],
  ['/admin/groups', () => L(A, 'Groups')],
  ['/admin/groups/portals', () => L(A, 'PortalMatrix')],
  ['/admin/groups/:id', () => L(A, 'GroupEditor')],
  ['/admin/modules', () => L(A, 'Modules')],
  ['/admin/locations', () => L(A, 'Locations')],
  ['/admin/audit', () => L(A, 'Audit')],
  ['/admin/settings', () => L(A, 'Settings')],
  ['/garage/service', () => L(RS, 'RecordService')],
  ['/garage/jobs', () => L(G, 'JobsOverview')],
  ['/garage/jobs/open', () => L(G, 'JobList'), { status: 'open' }],
  ['/garage/jobs/in-progress', () => L(G, 'JobList'), { status: 'in-progress' }],
  ['/garage/jobs/completed', () => L(G, 'JobList'), { status: 'completed' }],
  ['/garage/vehicles', () => L(G, 'Vehicles')],
  ['/garage/invoices', () => L(G, 'Invoices')],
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
  // Exact routes win over parameter routes (/admin/users/invite vs /a/users/:id).
  const sorted = [...ROUTES].sort((x, y) => Number(x[0].includes(':')) - Number(y[0].includes(':')))
  for (const [pattern, comp, props] of sorted) {
    const p = match(pattern, path)
    if (!p) continue
    const dynamic = pattern.includes(':')
    const parent = dynamic ? pattern.slice(0, pattern.indexOf('/:')) : pattern
    if (!allowed.has(parent)) return null
    if (dynamic && p.id && ['new', 'invite', 'guests', 'portals', 'checklists', 'receipts', 'people'].includes(p.id)) return null
    return { Component: comp(), params: { ...(props ?? {}), ...p } }
  }
  return null
}
