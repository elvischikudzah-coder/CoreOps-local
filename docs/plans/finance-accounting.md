# Plan — Finance & Accounting Module

Status: **assessment and plan — awaiting go-ahead.** Scope excludes sales, marketing, booth collections, agent commissions and market analysis.

## 1. What exists today (inspected)

| Brief area | Today in Vantora | Gap |
|---|---|---|
| Finance portal, permissions | Finance portal; features `fin.dashboard, exceptions, expenses, receipts, payments, petty_cash, garage_invoices, reports, stats, ocr, budgets`; groups + per-person overrides; server checks on every endpoint; module switch | Finer roles (Administrator / Officer / Manager / Department Manager) as groups; new `fin.*` features per area; banking-detail permission |
| Finance Overview | Dashboard (`/api/finance/dashboard`), Finance Stats, department dashboards | Brief's 12 cards + 10 charts + filters (supplier, source, cost centre) |
| Transactions | Expenses, requests, payments, garage invoices are separate tables | One **transactions register** view across sources (no new copy of the data) |
| Employee expenses | Claims, receipts upload, OCR, policy checks, exceptions, approve/reject, payments scheduled, duplicate receipts by file hash | "Return for correction", cost centre, multiple receipts per claim, reimbursement status page, duplicate report |
| Petty cash | Petty-cash **requests** with approval | Accounts, custodians, float, spend, replenish, advances, returns, reconciliation |
| Budgets | `budget_allocations` (department / person, monthly) | Annual / quarterly, categories, cost centres, thresholds 75/90/100 % alerts, carry-forward, variance reports |
| Procurement | — (Kitchen Phase 4 planned the same flow) | Purchase request → approval → PO → delivery / GRN → supplier invoice → payment; one shared flow for Kitchen and others |
| Suppliers | — | Supplier register, terms, balances, statements; banking details behind a separate permission, stored encrypted |
| Accounts payable | Payments table (scheduled / paid) for expenses, petty cash, garage invoices | Supplier invoices, due dates, partial payments, ageing, overdue alerts |
| Accounts receivable | — | Employee advances and staff balances only (no customer sales) |
| Garage & fleet | Garage jobs with parts / labour, invoice submit → Finance approve → payment; vehicles; service records | Garage (supplier) per job, reports per vehicle / garage / parts vs labour / lifetime |
| Kitchen | Kitchen Phase 1 (no purchasing yet) | Comes with procurement + kitchen stock (Kitchen Phases 3–5) |
| Cash flow | — | Bank / cash accounts, opening balances, actual movements vs obligations, projections from scheduled payments |
| Accounting | — | Chart of accounts, double-entry ledger, journals (immutable once posted; reversals only), periods and closing, trial balance, P&L, balance sheet, cash-flow statement |
| Reports centre | Expenses Excel export; tables with CSV export everywhere | Report centre A–H with filters, CSV / Excel / PDF, print, drill-down |
| Approvals | Single-step decisions per area; self-approval blocked except sole reviewer | Shared **approval engine**: rules by amount / department / category / type, multi-level, escalation, delegation, history |
| Audit | `audit_log` + per-entity timelines | Before/after values on financial edits; finance audit search; suspicious / duplicate / unusual alerts |
| Notifications | Shared notification centre (bell) + email + live updates | Finance events listed in the brief |
| Multi-tenant, currency | Every table tenant-scoped; amounts in cents + currency code; tenant currency setting | Exchange-rate records (see integration plan), reporting currency, never adding different currencies unconverted |

## 2. Key design decisions

1. **One ledger, fed by the source records.** Expenses, petty cash, garage invoices, supplier invoices and payments stay where they are; when approved / paid they **post** balanced journal entries that reference the source (`source_type`, `source_id`). Posted entries are never edited — corrections are reversals. This is what makes every figure traceable and prevents double counting.
2. **Money as integers** (cents) with the original currency kept on every record; converted amounts stored with the rate used (rate id, date, source).
3. **One approval engine** (new `approval_rules`, `approval_steps`) used by expenses, petty cash, purchases, supplier payments, budget changes and journals — replacing the single-step decisions without changing the screens people already use.
4. **One procurement flow** shared by Kitchen and every other department (no kitchen-only copy).
5. Supplier bank details: separate permission `fin.supplier_banking`, encrypted at rest (AES-GCM, key from the environment).

## 3. New data (additive, tenant-scoped)

`fin_settings` (financial year, base and reporting currency, numbering), `expense_categories`, `cost_centres`, `fin_accounts` (chart of accounts), `bank_accounts`, `journal_entries` + `journal_lines` (posted = immutable), `accounting_periods`, `suppliers` (+ `supplier_bank` encrypted), `purchase_requests` + lines, `purchase_orders` + lines, `goods_received` + lines, `supplier_invoices` + lines, `payment_allocations` (partial payments), `petty_cash_accounts`, `petty_cash_movements`, `staff_advances`, `budgets` (period, scope, category, amount, thresholds), `approval_rules`, `approval_steps`, `exchange_rates` (shared with OCR).

## 4. Phases (each tested before the next)

1. **Foundation** — finance roles as groups, new features + navigation, finance settings, categories, cost centres, chart of accounts (default template, editable), transactions register over existing data, overview dashboard with filters.
2. **Expenses and petty cash** — return-for-correction, multiple receipts, reimbursements page; petty-cash accounts / custodians / replenish / reconcile.
3. **Budgets and procurement** — budget periods, thresholds and alerts; suppliers; purchase request → PO → GRN → invoice; accounts payable with ageing and partial payments.
4. **Operational integration** — garage expenses per vehicle / garage, kitchen purchasing and stock costs.
5. **Payments and cash flow** — bank / cash accounts, payment runs, staff advances (receivables), cash-flow views, reconciliation.
6. **Accounting and reports** — posting rules, journals with approval, periods and close, trial balance, P&L, balance sheet, cash-flow statement, reports centre with CSV / Excel / PDF and drill-down.
7. **Security and audit** — before/after audit on edits, alerts (duplicates, unusual spend), tenant-isolation and permission tests, report reconciliation tests.

## 5. Decisions needed from you

1. **Chart of accounts:** start from a standard template (assets / liabilities / equity / income / expenses, suitable for Zimbabwean companies) that each company can edit — or do you have your accountant's chart to load?
2. **Financial year** default (January–December?).
3. **Approval levels:** default rule, e.g. Department head up to USD 500, Finance Manager up to 5,000, above that Finance Administrator — or your own thresholds.
4. Is **Company Admin** allowed to see finance figures by default? (Brief says not automatically — proposal: no, only if added to a finance group.)
