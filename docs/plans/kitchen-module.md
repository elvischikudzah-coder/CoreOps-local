# Plan — Kitchen Management Module

Status: **Phase 1 implemented.** Kitchen portal `/k/dashboard`, `/k/staff`, `/k/settings`; Company Admin switch on Modules and Features. Phases 2–6 to follow, in order.

## 1. Reuse (no duplicates)

| Need | Existing CoreOps piece reused |
|---|---|
| Module on/off per company | `tenant_modules` (`kitchen`) — the platform makes it available; **new:** the Company Admin switches it on/off (`tenant_module_settings`). Turning it off hides navigation, blocks pages and APIs (permission engine), keeps all data. |
| Roles and permissions | Permission engine: features + groups + per-person overrides. Kitchen roles are **groups** (Kitchen Manager, Supervisor, Staff, Inventory Officer, Procurement Officer) holding `kit.*` features. |
| Portal and navigation | Portal system + server-built menus (`perms::build_nav`): new **Kitchen portal**, menu items appear only with permission (no disabled placeholders). |
| Employees, departments | `users`, `departments` — never copied. |
| Meals already recorded | `meal_entries` (daily meal marking) → "meals served" until Phase 2 adds menus and registration. |
| Approvals | Request/approval flow (`requests`: Pending approval → Approved/Rejected by Finance, with timeline in `entity_events`) — kitchen purchase requests become a request kind; no new approval engine. |
| Expenses and payments | `expenses` + `payments` + Finance portal — kitchen expenses are expenses with a kitchen tag; no separate ledger. |
| Budgets | `budget_allocations` (department / user monthly budgets) — extended with kitchen scopes. |
| Files | Receipt/file storage + scanner (OCR) for invoices and delivery notes. |
| Notifications | In-app notification centre (new, shared with Fleet and Devices) + email + live updates. |
| Audit | `audit_log` (user, action, entity, detail, time, tenant). |
| Reports and export | Charts, tables (search, filters, CSV), Excel export used elsewhere. |

## 2. New database objects (additive migrations, tenant-scoped)

Phase 1: `tenant_module_settings(tenant_id, module, enabled)`, `kitchen_settings(tenant_id, …)`, `kitchen_locations`, `kitchen_meal_types`.
Phase 2: `kitchen_menus`, `kitchen_menu_items`, `kitchen_menu_days`, `meal_registrations`, `meal_preparations` (meals served stay in `meal_entries`, extended with meal type and location).
Phase 3: `kitchen_items` (+ categories, units), `kitchen_batches` (expiry), `kitchen_stock_movements` (every change is a movement; quantities are never overwritten).
Phase 4: `kitchen_suppliers`, purchase requests as `requests(kind='kitchen_purchase')` + `kitchen_request_lines`, `kitchen_purchase_orders`, `kitchen_grns` (goods received, partial deliveries).
Phase 5: kitchen expenses = `expenses` with `kitchen_location_id` / purchase references; kitchen budgets in `budget_allocations`.
Phase 6: `kitchen_waste`, `kitchen_tasks`.

## 3. Permissions (features, module `kitchen`, portal `kitchen`)

Phase 1: `kit.dashboard` (view), `kit.staff` (view, manage), `kit.settings` (view, manage).
Later: `kit.menus`, `kit.meals`, `kit.prep`, `kit.inventory`, `kit.stock_adjust`, `kit.suppliers`, `kit.purchasing`, `kit.receiving`, `kit.waste`, `kit.tasks`, `kit.reports`, `kit.finance` (Finance portal). Server-side checks on every endpoint; Company Admin keeps full control in Roles & Groups / Module access.

## 4. Portal and navigation

Kitchen portal: **Overview** (Kitchen dashboard) · Meals · Inventory · Procurement · Operations · Finance · Reports · **Administration** (Kitchen staff, Kitchen settings). Each group appears only when its phase is delivered *and* the person has the feature.

## 5. API (Phase 1)

- `GET /api/kitchen/dashboard?from&to&department` — figures from `meal_entries` and settings.
- `GET/PUT /api/kitchen/settings` — kitchen name, locations, meal types (times, expected quantities), meal policies (cutoff, walk-ins, eligible departments, max meals per day).
- `GET /api/kitchen/staff` · `POST /api/kitchen/staff` (add person to a kitchen role) · `DELETE /api/kitchen/staff/{user}/{role}`.
- `GET/PUT /api/admin/modules/{key}` — Company Admin switches an available module on/off.

## 6. Integration points

Finance (expenses, approvals, payments, budgets) · Employee portal (published menus, meal registration, meal history) · Company Admin (module switch, roles, budgets, policies) · Notifications (menu published, low stock, approvals) · Audit.

## 7. Phases

1. **Foundation (done)** — module switch, permissions, Kitchen portal, dashboard, settings (locations, meal types, policies), kitchen staff and roles.
2. Meals — menus + calendar planner, publish to employees, registration with cutoff, attendance (staff mark / employee code), preparation and served counts.
3. Inventory — items, categories, units, receiving, auditable movements, low-stock and expiry alerts.
4. Procurement — suppliers, purchase requests through the existing approval flow, purchase orders, deliveries (partial), goods received.
5. Finance — kitchen expenses in Finance, invoices/receipts, budgets and utilisation, payment tracking.
6. Operations and analytics — wastage, tasks, full reports and exports, advanced notifications.
