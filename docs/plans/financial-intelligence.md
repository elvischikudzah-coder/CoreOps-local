# Plan: Financial Intelligence

Status: **audit done, plan ready, nothing built yet.** Written 15 December 2026.

Builds on [finance-accounting.md](finance-accounting.md) (ledger, suppliers, procurement) and
[integration-ocr-fx.md](integration-ocr-fx.md) (exchange rates). It adds the analysis, forecasting,
reports and AI parts, and does not repeat those designs.

**The brief received starts at section 7. Sections 1–6 were not in it** and may change stage 1.

## 1. Fix first: totals mix currencies

Several finance totals add amounts without looking at the currency, so ZiG is counted as dollars.

- **Affected:** Finance dashboard (month spend, six-month trend, by department, awaiting payment),
  Finance Stats, All Expenses cards, By department, By employee, and the employee's own summaries
  and policy monthly total.
- **Correct today:** the department dashboard, which counts the company currency only and says how
  many claims are in other currencies.
- **It affects real figures now.** Of the 36 claims in the database, 10 are in ZiG. Submitted and
  approved claims come to USD 808.10 and ZWG 3,045.00; the dashboards combine these into one number.

**Receipts and expense claims are evidence, not debts.** The employee already holds the petty cash;
claims show how it was spent. They are never counted as payable, and cash flow counts the petty cash
when it is issued, not again when the receipts arrive. (Confirmed 16 December 2026.) A useful figure
follows from this: petty cash given, less approved receipts, is what the employee still has to
account for.

A second inconsistency: the Finance dashboard counts pending claims as spend, while the department
dashboard shows them separately. One shared definition must replace both.

## 2. What exists

| Area | Data today | Can be reported |
|---|---|---|
| Expenses | Amount in cents, currency, category, employee, merchant, date, status, link to receipt | By department, employee, category, merchant and month |
| Receipts | Originals kept, fields and line items read by OCR | Price history per item, duplicates |
| Payments | Garage invoices and petty cash; scheduled or paid, reference, date paid | Amounts owed and paid, for those two sources only |
| Budgets | One monthly amount per department or person | Budget against actual; no history when the amount changes |
| Fleet | Fuel (litres, amount, currency, odometer), service parts and labour, mileage | Cost per vehicle and per kilometre |
| IT | Purchase cost and date, warranty end | Asset spend, warranty expiry |
| Requests | Petty cash and general requests with amounts and approvals | Money committed but not yet spent |
| Access and audit | Feature permissions, groups, audit log, entity history | Reused as they are |

**Not recorded anywhere today:** income, bank or cash balances, money owed to the company, supplier
invoices, supplier register, software subscriptions and licences, salaries, exchange rates, cost
centres, accounting ledger.

Dashboards for these must say "Not recorded yet" rather than show zero, because zero would be a claim
about the company's money.

## 3. Rules for every figure

1. **One calculation module** on the server. Dashboards, reports, exports and the AI all call it, so
   the same question always gives the same answer.
2. **Whole cents only.** Rates are stored as exact decimals; rounding is half-up, once, at the end.
3. **Never add two currencies unconverted.** The original amount is always kept. A converted amount
   stores the rate, its date and its source. With no rate for the date, the amount is shown
   separately as "not converted".
4. **Every figure opens its records.** Each total carries the filter that produced it.
5. **Each figure is labelled** Actual, Committed, Estimate or Forecast.
6. **Count once.** Fuel with a receipt, an expense claim and a payment can describe the same money.
   They are linked, and only one counts as the cost.
7. **Permissions are applied in the query**, not only hidden on screen.

## 4. Database changes

All additive; no existing table is replaced.

| Table | Purpose |
|---|---|
| `exchange_rates` | Rate per date with source, who entered and approved it; corrections add a version |
| `cost_centres`, plus a link on expenses, requests, vehicles and assets | Finer split than department |
| `budgets`, `budget_versions` | Period, scope, category, amount; existing allocations are copied in |
| `suppliers`, `supplier_names` | One supplier for "Zuva" and "Zuva Service Station"; links to garages |
| `supplier_invoices` | Bills owed, due dates, part payments |
| `cash_accounts`, `cash_movements` | Bank and cash balances, income, reconciliation |
| `subscriptions` | Software, renewal dates, seats bought and used |
| `finance_alerts` | Anomalies, with the records behind each and how it was resolved |
| `report_schedules` | Reports sent on a schedule |

Indexes on expenses by company and date, and by company, category and date.

## 5. Stages

Each stage is usable on its own and is tested against known results before the next starts.

| Stage | Delivers |
|---|---|
| **1. Correct figures** | Currency fix, exchange rates, shared calculation module, cost centres, budgets with history |
| **2. Dashboard and reports** | Financial Intelligence section, spend and budget pages, filters, drill-down, PDF / Excel / CSV |
| **3. Suppliers and cash** | Supplier register, bills owed, cash accounts, income, real cash flow |
| **4. Fleet and IT** | Cost per vehicle and kilometre, subscriptions, replacement dates |
| **5. Alerts and forecasts** | Unusual spend, duplicates, price rises, budget breaches, forecasts with ranges |
| **6. AI analyst** | Questions in plain language |
| **7. Final checks** | Access, speed and export tests across everything |

The full accounting ledger (chart of accounts, journals, trial balance) stays in the accounting plan
and can follow stage 3. Reports here do not depend on it.

**Forecasts need history.** With fewer than six months of data, the page says there is not enough
yet instead of drawing a line.

## 6. AI analyst

- The AI never writes database queries and never calculates. It picks from a fixed list of
  calculations (section 3), which run **with the asking person's own permissions**.
- It receives the results and explains them. The figures, charts and links on screen come from the
  server, not from the AI's text; an answer containing a number that is not in the results is rejected.
- Read-only: it has no way to approve, pay or change anything.
- Every question, the calculations used and the answer are logged.

## 7. Differences from the brief

- **Colours.** The brief asks for a blue palette and also to follow the existing design, which is now
  black and white. This plan keeps the existing design, with green, red and amber for status.
- **Super Admin.** Vantora's operators cannot see company money today. This plan keeps it that way.

## 8. Decisions needed

1. Sections 1–6 of the brief.
2. **Exchange rates:** Finance enters or imports the Reserve Bank rates (recommended), or a paid service.
3. **What counts as spend:** approved claims only, with pending shown separately (recommended).
4. **AI provider:** an outside service means company figures leave the server and each question costs
   money. Needed only for stage 6.
5. **Financial year:** January to December unless told otherwise.
6. **Company Admin:** sees finance figures only if added to a finance group (recommended).
