# Vantora — Final Consolidated Specification Pack

This document combines the four final Vantora Markdown files. Each section preserves the complete content of its corresponding file.

# FILE: FINAL_VANTORA.md

# Vantora — Master Specification

Multi-tenant SaaS for company operations: expenses, petty cash, fleet and garage jobs, canteen meals, branch/booth compliance, and IT assets.
Items marked **(decision pending)** or **(proposed)** are not yet confirmed.

## Document map

| File | Contents |
|---|---|
| `VANTORA.md` (this file) | Master specification: goals, portals, modules, access, security, stack, build stages |
| `DESIGN.md` | Design system: blue brand colours, Inter font, icons, side navigation, snackbars, map design, location capture screen |
| `SCREENS.md` | Content of every navigation item and submenu: cards, graphs, tables, filters, actions, forms |

## 1. Goals

- One platform serving many companies, each fully isolated from the others.
- Automate almost everything. Finance staff should only handle exceptions.
- Strongly secured, and fast with a very large number of simultaneous users.
- Modules are optional per company and enabled by the Super Admin.

## 2. Portals

1. **Employee:** personal requests, expenses, petty cash, receipts, approval status, meals, assigned assets, profile. Own data only.
2. **Finance:** expense processing and receipt verification (exceptions only), payments, petty cash, garage invoices, reports, department and employee expenditure analysis, finance stats (when granted).
3. **Company Admin:** users, departments, groups, custom roles, policies, module and feature access, company settings.
4. **Garage:** repair jobs, vehicle service records, parts replaced, labour charges, service invoices, job completion. **No access** to company finance, employee requests or general administration.
5. **Platform Super Admin:** tenants, subscriptions, module enablement per company, platform monitoring, global configuration, platform staff and reporting. Kept fully separate from client portals.

Portals can be connected inside the same app, but not for every user. Access to cross-portal links is controlled through group management.

### 2.1 Navigation and screens

- Every portal has a **side navigation bar**. Selecting an item that has submenus changes the sidebar to show those submenus (for example Expenses: All expenses, Pending, Approved, Rejected), with a back arrow to the main menu.
- Selecting any item opens a page showing **all its data**, organised as **cards** (summary numbers), **graphs** (trends and breakdowns) and **tables** (full records), each loading independently.
- **Snackbars** give short, non-blocking feedback after actions.
- Items a user cannot access, and modules a company has not enabled, are not shown.
- The full navigation tree is in `DESIGN.md` 7.1, and the content of every screen is in `SCREENS.md`.

## 3. Modules

### 3.1 Core (always on)
Expenses, petty cash, receipts with OCR, users, groups and roles.

### 3.2 Optional modules (enabled per company by the Super Admin)
- **Fleet and Garage** (vehicles, garage jobs)
- **Kitchen / Canteen**
- **IT Asset Management**
- **Compliance (branches, booths, lite branches)**

## 4. Access control

- Groups and custom roles are available to **all** users across the system: platform staff and every company's users.
- Conditional access **per person or per department**. Two people in the same department can have different feature access.
- Company Admins create their own groups and set their own **policies per group**.
- Company Admins place users in groups to grant access to features, including: Finance Stats, All Receipts from All Users, Booths and Branches, Garage, IT Assets Registry.
- Cross-portal links are granted only through groups.
- **Guest group:** guests get access for a limited period, then access expires automatically.
- Every permission check is enforced on the server and scoped to the tenant (see Security).

## 5. Expenses, petty cash and receipts

- Employees capture a receipt (camera or upload).
- OCR extracts fields (merchant, date, total, tax, currency, line items where possible) with a **confidence score per field and overall**.
- High-confidence receipts are auto-processed. Low-confidence or policy-breaking ones go to the Finance **exceptions queue** with the problem fields highlighted.
- Finance input is minimal: exceptions, approvals above thresholds, and reports.
- OCR engine **(decision pending)**: compare free (Tesseract, PaddleOCR) vs paid (Azure Document Intelligence, vision LLMs) on real receipts from the target companies. Run OCR as a separate Python service called by the Rust backend. A hybrid is likely: a free engine first, with a paid engine or LLM fallback below a confidence threshold.

## 6. Kitchen / Canteen module

- Replaces the cooks' Excel sheet (employee names and numbers, one column per day, 1 if eaten, blank if not, summed at month end).
- Kitchen user marks meals per day for each employee (quick search by name or employee number).
- Monthly totals are calculated automatically.
- The Kitchen user can **download an Excel sheet for any chosen period**.
- Optional per company, enabled by the Super Admin.

## 7. Compliance module (branches, booths, lite branches)

- Checklists per location, with a **compliance score**. The checklist is captured on a **location capture screen** (details, position, checklist) used on web and mobile, and shown on the map section (see `DESIGN.md` 11.4).
- **Lite Branch checklist template**, arranged in categories on the capture screen:
  - **Branch details:** Type; Tellers (a list of names, as many as needed with no fixed limit, count calculated automatically); Head teller (one of the tellers); Provincial Manager name(s) (from the assigned managers)
  - **Signage:** Directional sign, Roof sign available, Rate board
  - **Power:** Electricity, Solar system
  - **Security:** Cameras installed in safe room and teller area, Alarm powered and working, Panic system alarm, Security guard
  - **Safe and cash handling:** Safe available with compartments, Safe bolted, Safe room secure, Cash boxes, Working note detector
  - **Equipment and furniture:** Devices, Teller chairs, Stationery
  - **Compliance:** Compliance pack
  - **Training:** AML, CFT, CPF
  Items are Yes / No / N/A, and each can carry a note and photo evidence. Categories and items are configurable, and Branches and Booths can have their own templates. Category names other than Power and Training are proposed.
- **Score:** Yes divided by (Yes + No), N/A excluded. Bands: 80-100% Compliant, 50-79% At risk, below 50% Non-compliant. Weighting of critical security items is a decision pending.
- **Locations** are added and managed by **Provincial Managers**, who set their own province. (This replaces the earlier rule that only the Super Admin created locations.)
- Platform Super Admin still creates the company and enables the module.
- A location can have **more than one Provincial Manager**. All assigned managers (primary and co-managers) have **full edit rights** on that location. The multi-manager feature belongs in the Booths and Branches section.
- Locations show on a **real-time, interactive 3D map** in the Google Maps style (tilt, rotate, zoom, satellite and street views), colour-coded by compliance and with different markers per location type.
- **Google Maps features (proposed, via Google Maps Platform):** search and autocomplete, place details, satellite/terrain/map layers, Street View, traffic layer, marker clustering, and 3D/tilted views where Google provides coverage.
- **Tap to travel:** tapping a location (or a waypoint on a route) shows distance and a live **ETA** with traffic from the user's current position, plus alternative routes, and starts navigation.
- **Multi-stop routes:** a user (for example a Provincial Manager visiting several branches) can pick several locations, get an optimised order, and see total distance and ETA per leg.
- **Navigation:** one tap opens turn-by-turn directions in the Google Maps app. In-app turn-by-turn navigation needs the separate Google Navigation SDK, which is a later-phase option **(decision pending)**.
- **Offline and low-signal behaviour:** show last known locations and cached map areas where possible, and clearly mark when ETA is unavailable.
- Users can see whether a location is under a **third-party partner** or **stand-alone**.
- **Filters:** Provincial Manager, Province, Third-Party Partner, Type. Filters apply to both the list and the map.
- **Ways to capture a location (web and mobile):**
  1. Location picker: drop or drag a pin on the map
  2. Enter coordinates (latitude and longitude)
  3. Use the device's current position (flagged **GPS-verified**; only this method is verified)
  4. Bulk import
  The method used is saved with the record.

## 8. Fleet and Garage module

- Vehicles, drivers, job cards, parts and costs, service history, service schedule.
- Garage portal for workshop staff.
- The fleet side is for **vehicle service and maintenance information only**. It has **no live GPS vehicle tracking, no employee location tracking, no driver surveillance and no unauthorised monitoring**.
- Optional per company, enabled by the Super Admin.

## 9. IT Asset Management module

- Registry of all devices: serial numbers, device details, purchase receipts, assignment history.
- Modelled on existing ITAM systems, with extra features **(scope to be defined)**.
- Optional per company, enabled by the Super Admin.

## 10. Automation principles

- Default to automatic: auto-categorise expenses, auto-approve within policy, auto-calculate meal totals and compliance scores, auto-expire guest access.
- Surface only exceptions to humans.
- Every automatic action is logged and reversible by an authorised user.

## 11. Security

- Strict tenant isolation. Every query is scoped by company ID, enforced at the database level (for example Postgres row-level security), not only in application code.
- Authentication with short-lived access tokens, refresh rotation, optional MFA; stronger MFA for Finance and admin roles **(proposed)**.
- Role and group checks on every endpoint (deny by default).
- Encryption in transit (TLS) and at rest; encrypted file storage for receipts.
- Full audit log of sensitive actions (permission changes, approvals, exports, deletions).
- Rate limiting, input validation, protection against common web attacks.
- Secrets in environment or a secrets manager, never in the repo.
- Privacy of location data: the ETA feature uses the viewer's own position on their own device to calculate a route, and it is **not stored or shown to other users** **(proposed; confirm)**. A device position is saved only when a user deliberately captures a location (flagged GPS-verified).
- Regular dependency scanning and backups with tested restores.

## 12. Performance and scale

- Stateless Rust API that scales horizontally behind a load balancer.
- Postgres with proper indexing, connection pooling, and read replicas as needed.
- Cache hot reads (permissions, settings) with a short TTL and explicit invalidation.
- Background job queue for OCR, imports, exports, and notifications so requests stay fast.
- Pagination everywhere, virtualised lists on the front end.
- Load tests before each major release with a target for concurrent users **(to be set)**.

## 13. Technical stack

- **Backend:** Rust. Framework choice **(decision pending)**: Axum or Actix Web. Axum is a good default for new projects (Tokio ecosystem, simple middleware model); Actix is also fast and mature.
- **Database:** PostgreSQL **(proposed)**.
- **OCR service:** Python, separate service.
- **Front end:** web app for all five portals plus a mobile app for Employee and Garage use **(framework to be chosen)**.
- **Maps:** Google Maps Platform (Maps JavaScript API for web, Maps SDK for mobile, Routes/Directions API for ETA and routing, Places, Geocoding) **(proposed)**. API keys are restricted by domain/app and kept server-side where possible; usage is cached and monitored because it is billed per request.
- **Design:** Google Stitch screens, `DESIGN.md` tokens.

## 14. Build stages

1. **Stage 1 — Foundation:** repo structure, Rust API skeleton, config, Postgres and migrations, auth, tenant model and isolation, groups/roles/permissions core, audit log, CI, and the front-end shell (design tokens, side navigation with submenus, snackbars, section page template).
2. **Stage 2 — Admin layer:** Super Admin (companies, module toggles), Company Admin (users, groups, policies, guest access).
3. **Stage 3 — Expenses and receipts:** Employee and Finance portals, receipt upload, OCR service, exceptions queue.
4. **Stage 4 — Petty cash and reporting.**
5. **Stage 5 — Compliance module:** locations, map, checklists, scoring, bulk import.
6. **Stage 6 — Kitchen, Fleet/Garage, IT Assets modules.**
7. **Stage 7 — Hardening:** load testing, security review, backups, monitoring.

Each stage is tested and signed off before the next begins.

## 15. Open questions

- Axum vs Actix final choice.
- Weighting of critical security items in the compliance score, and the checklist templates for Branches and Booths.
- Request types, approval chains and the petty cash flow.
- Currencies per company (for example USD and ZWG) and how exchange rates are handled.
- Bank payment file format for payment runs.
- OCR engine and confidence threshold for auto-approval.
- Front-end and mobile frameworks.
- Target concurrent-user number for load tests.
- Scope of extra IT Asset features beyond standard ITAM.
- Whether Guest access has different limits per company.
- Google Maps Platform cost per company and monthly budget, and who pays for map usage.
- Check coverage in Zimbabwe for traffic-based ETA, 3D buildings and Street View. Where coverage is limited, fall back to standard map and distance-based ETA.
- Whether in-app turn-by-turn (Navigation SDK) is needed or opening Google Maps is enough.
---

## 16. Intelligent OCR, receipt and document processing

This section extends the existing expense and receipt requirements. It does not change the five-portal model, approval authority, or existing finance controls.

### 16.1 Supported documents and submission methods
- Support single-image receipts, multiple images, PDF documents, multi-page PDFs and batch submissions.
- Support camera capture, gallery upload, file upload and authorised bulk upload.
- Apply the same processing pipeline to employee receipts, garage service invoices and fuel/odometer evidence where relevant.
- Each uploaded file is linked to its tenant, submitter, business record and upload timestamp. Batch jobs retain a parent batch record and an independently traceable result for every document/page.
- Preserve the original uploaded image or PDF as immutable evidence. Enhancements and converted page images are derived copies, never replacements.

### 16.2 Image quality and enhancement
- Assess focus, blur, glare, shadows, rotation, skew, contrast, resolution, cropping and readability before OCR.
- Give the user immediate capture guidance when quality is inadequate (for example, retake, move closer, reduce glare or include the full receipt).
- Apply safe enhancement operations such as orientation correction, deskewing, denoising, contrast adjustment and perspective correction to a derived processing copy.
- Retain the original and record every transformation applied. Do not silently remove or invent document content.
- If a document remains unreadable, route it to manual entry or Finance review rather than fabricating values.

### 16.3 Extraction requirements
Extract, where present:
- Merchant/shop name, branch/location, address and contact/tax identifiers.
- Receipt or invoice number, transaction date and time, payment date where separately shown, and document type.
- Currency, subtotal, tax/VAT, discounts, service charges, total, amount paid, balance due and payment method.
- Itemised lines: description, quantity, unit price, line discount, tax and line total.
- For fuel evidence: station/merchant, transaction date, fuel type, litres/quantity, unit price, total, vehicle identifier where shown and odometer reading.
- For garage invoices: garage identity, vehicle/registration reference, job or invoice number, service date, labour, parts, quantities, unit costs, tax and invoice total.
- Preserve the raw OCR text and the structured interpretation separately.

Missing values remain null/unknown. The system must never guess, infer or silently fill a missing financial value. Any derived value must be explicitly labelled as calculated and retain its calculation basis.

### 16.4 Field-level confidence, provenance and corrections
- Store a confidence score for each extracted field and line item, as well as a document-level processing status.
- Confidence is a quality signal, not proof that a value is correct and not an approval decision.
- Every extracted or corrected value records its source page/image region where available, OCR engine, engine/model version, processing run, timestamp and whether it was machine-extracted or human-corrected.
- Employees can correct their own receipt fields before submission. Corrections preserve the prior value, the corrected value, actor, timestamp and reason where required.
- Finance can verify, amend or reject fields according to permissions. Human corrections must not overwrite raw OCR output.
- Reprocessing creates a new version/run and preserves previous results and decisions.

### 16.5 Verification, duplicate and integrity controls
- Present the original document beside the extracted fields and enhanced/processed preview, with page navigation for multi-page documents.
- Highlight low-confidence, missing, conflicting or unusual fields.
- Detect likely duplicates using tenant-scoped file hashes, perceptual image similarity and business-field comparisons (merchant, date, amount, receipt number and currency).
- Detect possible integrity issues such as inconsistent totals, altered-looking image regions, repeated invoice identifiers, mismatched page sequences, or discrepancies between line items and totals.
- A duplicate or integrity alert is a review signal, not proof of fraud. Users with the right permissions can mark an alert as valid, duplicate, resolved or false positive, with an audit reason.
- Keep the original file and all review decisions available according to the company's retention policy.

### 16.6 Financial reconciliation
- Reconcile extracted subtotal, tax, discounts, line totals and grand total using explicit arithmetic checks and configurable currency precision.
- Compare receipt/invoice values with the employee's submitted expense, petty-cash transaction, garage job/invoice or fuel record.
- Show the expected amount, extracted amount, difference, currency and reconciliation status.
- Support authorised matching of documents to expenses, payment records, garage job cards and fuel transactions.
- Do not automatically change a submitted expense or payment to make it match. Differences become exceptions for authorised review.
- Reconciliation status is separate from OCR confidence, policy compliance and approval status.

### 16.7 Zimbabwe-specific receipt recognition
- Tune and benchmark recognition against real, permissioned receipt samples from Zimbabwean merchants and common local document layouts.
- Support configured currency codes and symbols used by subscribing companies, including USD and ZWG where enabled; preserve the currency printed on the document.
- Account for local date formats, decimal/thousands separators, abbreviations, tax labels and mixed-quality thermal-paper receipts.
- Maintain a configurable merchant alias/profile catalogue so spelling variants and branch names can be normalised without losing the original printed merchant text.
- Do not assume a currency, tax rate, exchange rate or merchant identity when the document does not provide enough evidence.

### 16.8 Multi-currency financial intelligence
- Store the original transaction amount and currency without alteration.
- Where reporting requires a base currency, store the converted amount separately with the exchange-rate value, rate source, effective date/time and conversion timestamp.
- Company administrators configure permitted currencies and approved exchange-rate sources/policies; Finance controls any manual rate override.
- Reports distinguish original-currency totals from converted reporting totals. Never add unlike currencies into one total without an explicit conversion basis.

### 16.9 Merchant Price Intelligence
- Build merchant-level price comparisons from verified itemised purchase records.
- Normalise comparable item descriptions and units only where confidence is sufficient; retain the original description and merchant wording.
- Show price history, unit-price trends, merchant comparisons and date ranges to authorised Finance users.
- Exclude rejected, unresolved or low-quality records from trusted comparisons, or clearly label them as provisional.
- Restrict insights to the tenant's permitted data. Do not expose one company's receipt or price data to another tenant.

### 16.10 Expense Anomaly Detection
- Identify unusual patterns such as repeated amounts, duplicate submissions, unusual frequency, out-of-policy values, inconsistent totals, unexpected merchant/date combinations or deviations from a user's/department's historical pattern.
- Explain the signal and the data points that triggered it. Allow authorised reviewers to dismiss or resolve it with a reason.
- An anomaly is not an allegation or proof of misconduct. It must not automatically accuse an employee or bypass the normal approval process.
- Keep anomaly flags separate from OCR confidence, duplicate status, policy checks and final approval.

### 16.11 OCR Learning and Benchmarking
- Maintain a controlled evaluation set of representative, permissioned documents with verified ground-truth fields.
- Measure field-level accuracy, line-item accuracy, document success rate, confidence calibration, processing time, retry rate and cost by engine/model and document type.
- Version extraction rules, merchant profiles and models. Roll out engine/model changes only after evaluation and approval.
- Use human corrections for evaluation and improvement only under the company's data governance and privacy rules; do not use tenant documents to train shared models without explicit authorisation.
- Provide a way to compare engine versions and roll back a poor-performing configuration.

### 16.12 Processing, retries and service status
- OCR runs asynchronously. Users can see queued, processing, needs review, completed, failed and retrying states.
- Retry transient failures with bounded back-off. Permanent failures move to a reviewable failed state with a clear reason.
- Authorised users can request reprocessing, including selecting an available engine/profile where permitted.
- Reprocessing is idempotent with respect to the source document and creates a new processing version rather than duplicating the expense.
- Batch processing shows overall progress and per-document outcomes; one failed document must not silently fail the entire batch.

### 16.13 Finance intelligence and administration
- Finance receives an OCR intelligence dashboard showing processing volume, confidence distribution, exception reasons, duplicate/integrity alerts, reconciliation differences, correction rates, engine performance and processing turnaround.
- Company Admins can configure tenant-level permitted document types, currencies, thresholds, merchant aliases, retention settings and available OCR profiles within platform policy.
- Platform Super Admin controls global engine availability, model versions, service health, capacity, tenant quotas and platform-wide monitoring. Platform staff must not browse tenant receipt content by default; any exceptional support access is authorised, time-limited and audited.
- Garage and fuel workflows use the same evidence and verification principles, while respecting the Garage portal's strict access boundary.

## 17. OCR workflow rules
1. Original evidence is immutable and encrypted in storage.
2. Image quality assessment precedes OCR; enhancement produces a derived copy.
3. OCR engines return raw text and structured candidates with field-level confidence and provenance.
4. Validation checks arithmetic, formats, document consistency and business-record matching.
5. Low-confidence, conflicting, duplicate, integrity or reconciliation issues enter the appropriate review queue.
6. Employee corrections are versioned; Finance verification and expense approval remain distinct decisions.
7. No OCR result alone authorises payment or overrides an approval policy.
8. All processing, retries, corrections, overrides and decisions are tenant-scoped and auditable.
## FINAL — Reference Design Integration

The supplied Stitch reference is a visual and interaction reference for the Employee request and petty-cash experience. Adapt its useful patterns to Vantora; do not reproduce its product branding, exact wording, or every screen literally.

### Request experience
- Use a persistent, role-aware left navigation on desktop, with the active destination clearly highlighted and secondary destinations grouped beneath their parent module.
- The Employee request list should begin with a concise page title, a primary action such as **New Request**, and a small row of summary cards (for example total requests, awaiting action, approved and total value).
- Provide compact status tabs, search and practical filters above a readable request table. Include clear status text, request type, reference, amount, submission date and latest action.
- New petty-cash and expense requests should use a guided, structured form. Where space permits, place receipt capture/OCR review beside the requisition details so the employee can compare evidence and entered values without losing context.
- Request detail pages should bring together the request summary, financial breakdown, supporting documents, policy/compliance checks and approval timeline. Keep actions such as edit, withdraw, add comment and submit within the permissions and current workflow state.
- Approval progress must show the current stage, responsible role/person where permitted, timestamps and any action required. Do not imply approval or payment merely because OCR completed.

### Receipt intelligence
- The receipt preview and extracted data are part of the request workflow, not a separate disconnected feature. Keep original evidence accessible, show OCR confidence and source-field status, and allow manual correction where authorised.
- Preserve all approved OCR, audit, reconciliation, anomaly and evidence-integrity requirements in this specification. Visual convenience must not weaken verification, tenant isolation or approval controls.

### Dribbble-inspired location discovery
- For Branches, Booths, compliance visits and other location-based workflows, use the previously selected OutletBuddy reference as an interaction pattern: synchronised map and result list, prominent search/filter controls, selectable markers, selected-result details and a mobile bottom sheet.
- Use Vantora blue tokens and Vantora typography. The map pattern is for location-oriented workflows; it should not be forced into ordinary expense, finance or request pages.


# FILE: FINAL_ARCHITECTURE.md

# Vantora — ARCHITECTURE.md

System architecture for the whole Vantora platform. Companion to `VANTORA.md` (what the system does), `DESIGN.md` (how it looks) and `SCREENS.md` (what each screen shows).
Items marked **(proposed)** are recommendations; items marked **(decision pending)** need your choice before building.

## 1. Architecture at a glance

Vantora is a **multi-tenant SaaS** built as a **modular monolith** in Rust, with a separate Python OCR service, a PostgreSQL database, object storage for files, a cache and job queue, and web and mobile clients.

```
 Users: Employees · Finance · Company Admins · Garage staff · Provincial Managers · Kitchen · Super Admin
              │                                              │
   ┌──────────▼───────────┐                      ┌───────────▼──────────┐
   │ Web app (5 portals)  │                      │ Mobile app           │
   │ one codebase,        │                      │ Employee, Garage,    │
   │ portal routing       │                      │ Managers, Kitchen    │
   └──────────┬───────────┘                      └───────────┬──────────┘
              │                 HTTPS / WebSocket            │
              └───────────────────────┬──────────────────────┘
                                      ▼
                      ┌────────────────────────────────┐
                      │ CDN · WAF · Load balancer (TLS)│
                      └───────────────┬────────────────┘
                                      ▼
   ┌─────────────────────────────────────────────────────────────────────┐
   │ API  (Rust, stateless, many instances)                              │
   │ Auth · Tenancy · Access control · Expenses · Receipts · Petty cash  │
   │ Payments · Requests · Compliance · Kitchen · Fleet/Garage · IT assets│
   │ Reports · Notifications · Audit · Platform admin                    │
   └───┬──────────────┬───────────────┬──────────────┬───────────────────┘
       ▼              ▼               ▼              ▼
  PostgreSQL        Redis        Object storage   Job queue
  (+ PostGIS,    (cache, rate    (receipts,          │
   row-level      limits,         photos, exports)   ▼
   security)      sessions)                     Background workers
                                                 ├─► OCR service (Python)
                                                 ├─► Email · SMS · Push
                                                 ├─► Excel exports · bulk imports
                                                 └─► Scheduled jobs

   Clients also call Google Maps Platform directly (map, routes, ETA) with restricted keys.
```

## 2. Key architecture decisions

| # | Decision | Why |
|---|---|---|
| 1 | **Modular monolith** in Rust (one deployable API, clear internal modules) | Far simpler to build, test and run than many microservices, and still scales horizontally because it is stateless. Modules can be split out later if needed. |
| 2 | **OCR as a separate Python service** | OCR libraries live in Python, and OCR is CPU-heavy and slow, so it scales and fails independently. |
| 3 | **Shared database, shared schema, `tenant_id` on every table, enforced by Postgres row-level security** | Strong isolation with low operating cost. A bug in application code cannot leak another company's data. |
| 4 | **Async jobs for anything slow** (OCR, imports, exports, notifications, scheduled tasks) | Keeps requests fast under heavy concurrent use. |
| 5 | **Central authorisation engine** evaluated on the server for every request | One place to enforce groups, roles, per-person overrides, module gates and portal links. |
| 6 | **Mobile is offline-first for capture** (locations, checklists, meals, receipts) | Connectivity can be weak. Data is saved on the device and synced later. |
| 7 | **Maps are called from the client**, not through our servers | Keeps users' positions off our servers (ETA privacy) and uses Google's own map SDKs. |
| 8 | **Append-only audit log** for sensitive actions | Required for security, finance and compliance trust. |

## 3. Clients

### 3.1 Web app
- One codebase serving all five portals. The portal and the sidebar are chosen from the user's role and groups; unavailable portals, modules and items are not rendered.
- Shell: design tokens, side navigation with drill-in submenus, top bar with breadcrumb, snackbars, section page template (cards, graphs, tables), detail drawers.
- Data fetching with caching and background refresh, server-side pagination, virtualised tables.
- Real-time updates (notification badges, live map markers) over WebSocket or server-sent events.
- Suggested stack **(proposed)**: React with TypeScript, a data-fetching and caching library, a charting library, Tailwind CSS driven by the blue design tokens, Lucide icons, Inter font.

### 3.2 Mobile app
- Used by Employees (receipt capture, expenses, petty cash), Garage staff (jobs), Provincial Managers (location capture and inspections) and Kitchen users (daily meals).
- Features: camera capture, device GPS, location picker, local database with a sync queue, push notifications.
- Framework **(decision pending)**: React Native or Flutter. React Native shares skills and types with the web app.

### 3.3 Generated API client
The API publishes an **OpenAPI** description. Typed clients for web and mobile are generated from it so screens and API cannot drift apart.

## 4. Edge and network
- CDN for static assets, WAF and DDoS protection, TLS everywhere, load balancer across API instances.
- Compressed payloads, pagination and image resizing, because many users will be on limited bandwidth.
- Hosting region **(decision pending)**: choose a region with low latency to Zimbabwe (for example a South Africa region from a major cloud) and check data-protection requirements for your clients, including Zimbabwe's data protection law, before deciding.

## 5. API layer (Rust)

### 5.1 Style and conventions
- REST over JSON, versioned (`/v1`), described by OpenAPI.
- Cursor pagination, filtering and sorting on every list endpoint.
- **Idempotency keys** on submissions and payments so retries never duplicate.
- Consistent error format; request IDs on every call for tracing.
- Framework **(decision pending)**: **Axum** (recommended) or Actix Web. Tokio runtime, Tower middleware, SQLx for compile-time-checked queries **(proposed)**.

### 5.2 Internal modules (crates in a Rust workspace)
| Module | Responsibility |
|---|---|
| `auth` | Sign-in, tokens, MFA, sessions, password reset, guest expiry |
| `tenancy` | Companies, plans, module enablement, tenant context for every request |
| `access` | Groups, custom roles, per-person overrides, policies, cross-portal links |
| `expenses` | Claims, categories, policy checks, auto-approval, approval chains |
| `receipts` | Upload, OCR requests and results, verification queue, flags |
| `petty_cash` | Floats, requests, spends, reconciliation |
| `payments` | Pending payments, payment runs, remittance, failures |
| `requests` | Employee requests and approval tracking |
| `compliance` | Locations, tellers, managers, checklist templates, inspections, scoring, bulk import |
| `kitchen` | Daily meals, monthly summary, Excel download |
| `fleet_garage` | Vehicles, service schedule, jobs, parts, labour, garage invoices |
| `it_assets` | Registry, assignments, purchase receipts |
| `reports` | Summaries for cards and graphs, report builder, exports |
| `notifications` | In-app, email, SMS, push, reminders |
| `audit` | Append-only log of sensitive actions |
| `platform` | Super Admin: tenants, subscriptions, monitoring, global configuration |
| `shared` | Common types, money and currency, errors, pagination, config |

Each module owns its tables and exposes a small internal interface; modules do not read each other's tables directly.

### 5.3 Request pipeline
1. Rate limit and request ID.
2. Authenticate (verify token, load session).
3. Resolve **tenant context** and set it on the database connection (drives row-level security).
4. **Authorise** (see 7.2).
5. Validate input, run the handler in a transaction.
6. Write audit entries for sensitive actions; enqueue background jobs after commit.
7. Return the response with consistent error handling.

## 6. Data layer

### 6.1 PostgreSQL
- Primary database with **read replicas** for reports and heavy lists, connection pooling (for example PgBouncer), and automated backups with tested restores.
- **Row-level security** on every tenant table, based on the tenant set for the connection.
- **PostGIS** **(proposed)** for locations: bounding-box queries for the map, distance to nearest location, duplicate-location detection within about 50 m.
- Large, fast-growing tables (audit log, expenses, meal entries, inspections) are partitioned by time or tenant **(proposed)**.
- Summary tables or materialised views feed the dashboard cards and graphs, so pages do not scan raw records.

### 6.2 Core data model
| Area | Main entities |
|---|---|
| Platform | Tenant, Plan, Subscription, Module, TenantModule, PlatformUser |
| Identity and access | User, Department, Group, GroupMember, Role, Permission, UserOverride, Policy, CrossPortalLink, GuestAccess |
| Expenses | Expense, ExpenseLine, Category, ApprovalStep, Request, RequestStep |
| Receipts | Receipt, OcrResult, OcrField (value and confidence), Flag |
| Money | PettyCashFloat, PettyCashTransaction, Reconciliation, Payment, PaymentRun, Currency, ExchangeRate |
| Compliance | Location (point, type, province, partner status, position method, GPS-verified), LocationManager, Teller (name, is head teller), ChecklistTemplate, Category, Item, Inspection, Answer (Yes, No, N/A, note), Evidence (photo) |
| Kitchen | MealEntry (employee, date, marked by) |
| Fleet and Garage | Vehicle, ServiceSchedule, Job, JobPart, JobLabour, GarageInvoice |
| IT assets | Asset, AssetAssignment, PurchaseReceipt |
| Cross-cutting | Notification, AuditLog, ExportJob, ImportJob, File |

Every tenant-owned table carries `tenant_id`, `created_at`, `created_by`, `updated_at`.

### 6.3 Object storage
- S3-compatible storage for receipts, location and job photos, purchase receipts, invoices, imports and exports.
- Encrypted at rest, private by default, accessed through short-lived signed URLs. File type and size checks on upload, and malware scanning **(proposed)**.
- Images are resized on upload for thumbnails and fast mobile loading.

### 6.4 Redis
Cache for hot reads (effective permissions, settings, module flags) with explicit invalidation, rate-limit counters, token revocation lists, and publish/subscribe for real-time updates **(proposed)**.

### 6.5 Search
Start with PostgreSQL full-text and trigram search for names, references and employee numbers **(proposed)**. Add a dedicated search engine only if volume demands it.

## 7. Security architecture

### 7.1 Authentication
- Short-lived access tokens, rotating refresh tokens, server-side session list so sessions can be revoked.
- MFA (authenticator app); mandatory for Finance, Company Admin and Platform staff **(proposed)**.
- Guest accounts carry a hard expiry date enforced on every request.

### 7.2 Authorisation (evaluated in this order)
1. **Tenant:** is the user in this company? (Also enforced by row-level security.)
2. **Module gate:** is the module enabled for the company by the Super Admin?
3. **Portal:** may the user's role use this portal, and is the cross-portal link granted by a group?
4. **Group and role permissions:** does any group or role grant the feature and action?
5. **Per-person override:** an explicit allow or deny for this person. Deny wins.
6. **Resource scope:** own records (Employee), team (approver), company (Finance), assigned locations (Provincial Managers with full edit rights on their locations).
7. **Policy:** group policy limits (amounts, categories, approval chain).

The result is cached per user and invalidated when groups, roles, overrides or module enablement change. The sidebar uses the same effective permissions, so users never see items they cannot use.

### 7.3 Data protection
- TLS in transit; encryption at rest for database, backups and storage; secrets in a secrets manager.
- Input validation, parameterised queries, output encoding, rate limiting, WAF rules.
- Support access by platform staff is time-limited, requires a reason, and is fully logged.
- **Location privacy:** ETA is calculated on the user's own device from their own position; the position is not sent to or stored on Vantora servers. A device position is saved only when a user deliberately captures a location (flagged GPS-verified). There is no live vehicle tracking, employee tracking or driver monitoring.
- Audit log is append-only and visible to authorised admins.

## 8. Asynchronous processing

### 8.1 Job queue and workers
A durable queue (Redis-based or PostgreSQL-based **(decision pending)**) with worker processes that scale independently of the API. Jobs are retried with back-off and end in a dead-letter list with an alert.

| Job | Trigger |
|---|---|
| OCR a receipt | Receipt uploaded |
| Auto-approve or raise exception | OCR finished |
| Send notification (in-app, email, SMS, push) | Status changes, reminders |
| Build Excel export (kitchen, reports, tables) | User requests a download |
| Bulk location import, bulk user import | User uploads a file |
| Recalculate compliance scores and summaries | Checklist submitted, nightly |
| Expire guest access | Scheduled |
| Approval reminders, payment run preparation | Scheduled |
| Refresh summary tables for graphs | Scheduled and on change |

### 8.2 OCR service (Python)
- Small internal HTTP service, not exposed to the internet, called by workers.
- Pipeline: image clean-up, text extraction, field parsing (merchant, date, total, tax, currency, line items), **confidence per field and overall**.
- **Engine strategy (decision pending):** a free engine first (Tesseract or PaddleOCR); if overall confidence falls below the threshold, retry with a paid engine or vision model. Compare on real receipts from your target companies before choosing.
- Returns structured results; the Rust side applies policy and decides between auto-processing and the Finance exceptions queue.

## 9. Real-time
WebSocket or server-sent events for notification counts, status changes (approvals, exceptions), and live map updates when locations or scores change. Events are scoped by tenant and permission before sending.

## 10. External services

| Service | Use | Notes |
|---|---|---|
| **Google Maps Platform** | Map and 3D views, Street View, Places search, Geocoding, Routes (ETA and multi-stop) | Keys restricted by domain and app. Billed per request, so cache results and track usage. Coverage for traffic-based ETA, 3D and Street View in Zimbabwe must be checked. Navigation opens in the Google Maps app. |
| Email provider | Invites, reminders, reports | Transactional email with delivery tracking |
| SMS and push | Alerts, optional OTP | Push through the platform services for Android and iOS |
| Bank payments | Payment files | Payment runs produce a file in the bank's format **(decision pending)**; no direct bank integration at first |
| Optional later | Single sign-on, accounting software export | Not in v1 |

**Maps usage tracking:** because the client calls Google directly, it reports only anonymous request counts per company to the server (no positions). The Platform Monitoring usage screen uses these counts to track cost.

## 11. Key flows

### 11.1 Receipt to approved expense
1. Employee captures a receipt in the app; the image is uploaded to storage and a Receipt record is created.
2. A job sends it to the OCR service, which returns fields with confidence.
3. The expenses module checks the result against the group policy (limits, categories, duplicates).
4. **Within policy and high confidence:** the expense is auto-approved and queued for payment.
5. **Low confidence or breach:** an exception appears in the Finance queue with the problem fields highlighted.
6. The employee and approvers receive notifications; the audit log records every step.

### 11.2 Location capture and compliance score
1. A Provincial Manager opens the capture screen (web or mobile), enters details, tellers, head teller and checklist.
2. Position comes from the picker, typed coordinates or device GPS; the method is stored and only device GPS sets GPS-verified.
3. On mobile, data is saved locally and synced when online.
4. The API validates, stores the inspection, and a job recalculates the score and summary tables.
5. The map marker updates to its compliance colour and a snackbar confirms the save.

### 11.3 Map and navigation
1. The client loads the map with Google's SDK and requests locations for the visible area (bounding box and filters) from the API.
2. When the user taps a location, the client gets the device position locally and asks Google Routes for distance and ETA. Nothing about the position goes to Vantora.
3. "Navigate" opens turn-by-turn directions in the Google Maps app.

### 11.4 Kitchen daily marking and Excel download
1. The Kitchen user marks meals for a date (searching by name or number); entries are saved immediately and work offline on mobile.
2. Monthly totals come from the stored entries.
3. A download request creates an export job; the workbook is built, stored, and the user is notified with a signed link.

### 11.5 Permission change
1. A Company Admin changes a group, role or per-person override.
2. The change is written and audited; the cached permissions for affected users are invalidated.
3. The next request and sidebar render use the new permissions.

## 12. Deployment and infrastructure

### 12.1 Runtime
- Containers for the API, workers, OCR service and web app. Run on a managed container platform or Kubernetes **(decision pending)**, with auto-scaling on CPU and queue length.
- Managed PostgreSQL and Redis if available; otherwise run them with replication and backups.
- Environments: development, staging (production-like, with anonymised data), production. Infrastructure described as code **(proposed)**.

### 12.2 CI/CD
- On every change: format, lint, unit and integration tests (including tenant-isolation tests), dependency and security scans, build images.
- Database migrations are versioned and run automatically on deploy, designed to be backward compatible.
- Staging deploy on merge; production deploy by approval, with rollback.

### 12.3 Observability
- Structured logs with request ID, tenant and user (no sensitive data in logs).
- Metrics (request rate, latency, errors, queue depth, OCR time, database load) and distributed tracing.
- Alerts for error rate, latency, queue backlog, failed jobs, expiring certificates and backup failures.
- These feed the Super Admin **Platform Monitoring** screens (health, usage, errors, audit log).

## 13. Scalability and performance
- **Stateless API** behind a load balancer; add instances to add capacity.
- **Database:** indexes designed for tenant-scoped queries, read replicas for reporting, connection pooling, partitioning for large tables.
- **Caching:** Redis for permissions, settings and hot lists; CDN for static files and signed image URLs.
- **Asynchronous work** for anything over a second.
- **Summaries:** dashboard cards and graphs read from summary tables, refreshed in the background.
- **Per-tenant rate limits** so one company cannot slow others.
- **Clients:** pagination, virtualised lists, lazy-loaded graphs, image thumbnails, offline queue on mobile.
- **Load tests** before major releases against a target number of concurrent users **(to be set)**.

## 14. Reliability and recovery
- Automated daily backups plus point-in-time recovery; restore drills on a schedule.
- Multiple API and worker instances across availability zones **(proposed)**.
- Health checks and automatic restarts; graceful degradation (for example, if OCR is down, receipts queue and employees can still submit).
- Targets for recovery time and data loss **(to be set)**.

## 15. Repository layout (proposed)

```
vantora/
├─ docs/            VANTORA.md · DESIGN.md · SCREENS.md · ARCHITECTURE.md
├─ backend/         Rust workspace
│  ├─ crates/api/           HTTP server, routing, middleware
│  ├─ crates/worker/        background jobs
│  ├─ crates/auth · tenancy · access · expenses · receipts · petty_cash · payments
│  ├─ crates/requests · compliance · kitchen · fleet_garage · it_assets
│  ├─ crates/reports · notifications · audit · platform · shared
│  └─ migrations/           SQL migrations
├─ ocr-service/     Python OCR service
├─ web/             Web app (all portals)
├─ mobile/          Mobile app
├─ packages/        Generated API client, design tokens
└─ infra/           Container, deployment and environment definitions
```

## 16. Build order and architecture
Follows the stages in `VANTORA.md` section 14:
1. **Foundation:** workspace, database with row-level security, auth, tenancy, access engine, audit log, CI, front-end shell.
2. **Admin layer:** tenants, modules, users, groups, policies, guests.
3. **Expenses and receipts:** storage, job queue, OCR service, exceptions.
4. **Petty cash, payments and reporting:** summary tables and exports.
5. **Compliance:** PostGIS locations, capture screen, scoring, maps, bulk import, offline sync.
6. **Kitchen, Fleet and Garage, IT Assets.**
7. **Hardening:** load tests, security review, backups, monitoring.

## 17. Open architecture decisions
- Axum or Actix Web (Axum recommended).
- Job queue: Redis-based or PostgreSQL-based.
- Mobile framework: React Native or Flutter.
- OCR engine and the confidence threshold for auto-approval.
- Hosting provider and region, and data-protection requirements.
- Container platform: managed containers or Kubernetes.
- Use of PostGIS and table partitioning from day one.
- Target concurrent users, and recovery time and data-loss targets.
- Bank payment file format.
- Google Maps cost per company and whether in-app navigation is ever needed.
---

## 18. Advanced OCR and document intelligence architecture

The OCR capability remains a separate Python service invoked asynchronously by the Rust modular monolith. The design is multi-engine and adapter-based so engines can be evaluated, replaced or combined without changing the expense domain model.

### 18.1 Processing topology
1. Rust API authenticates the caller, resolves tenant context, validates file metadata and creates a receipt/document record.
2. The original file is written to private encrypted object storage. The API records its immutable object key, checksum, MIME type, size, uploader, tenant and upload time.
3. The API enqueues a tenant-scoped document-processing job and returns a job/document status.
4. A worker validates the file, scans it according to the configured security controls, identifies image/PDF pages and creates derived page images where required.
5. Image-quality assessment runs before enhancement. Enhancement produces a derived artefact with a transformation manifest.
6. The OCR orchestrator selects one or more configured engine adapters. Engines may run sequentially or in parallel according to document type, quality, confidence and tenant policy.
7. Extraction and normalisation produce candidate fields, line items, raw text, page/region references, engine identity/version and confidence.
8. Validation and reconciliation services calculate consistency checks and flag exceptions.
9. Results are persisted as immutable processing runs. Rust domain logic decides whether employee correction, Finance review or ordinary policy processing is required.
10. Status events and notifications are sent only to authorised users in the same tenant.

### 18.2 Multi-engine strategy
- Define a common OCR adapter contract for input format, supported languages/document types, output text, coordinates, confidence, engine version, errors and processing metadata.
- Keep at least one locally deployable/open-source engine option and allow additional local or cloud engines as separately configured adapters.
- Do not hard-code a single vendor or engine into the expense workflow.
- Engine selection can consider document type, language/layout, image quality, historical field accuracy, latency, availability and cost.
- A second engine may be used as fallback or corroboration when the first engine fails or key fields fall below configured confidence thresholds.
- When engines disagree, preserve both candidates and route the affected fields for review; do not silently average or choose a financial value.
- Store engine/model versions and configuration with every run. Thresholds are configurable and evaluated against the benchmark set.

### 18.3 Document ingestion and page handling
- Support JPEG, PNG and other explicitly permitted image formats, plus PDF.
- Enforce upload limits for file size, page count, image dimensions and processing time. Limits are configurable by platform policy and tenant plan.
- Detect encrypted/password-protected PDFs and unsupported/corrupt files; request a permitted readable copy or route to manual handling.
- Process each PDF page independently while preserving page order and the source document relationship.
- Support batch parent jobs, per-document child jobs, per-page status and partial completion.
- Use idempotency keys and content checksums to prevent accidental duplicate processing. A duplicate finding does not automatically delete or reject evidence.
- Generate thumbnails and page previews separately from the immutable original.

### 18.4 Image quality and enhancement pipeline
- Assess blur, focus, glare, shadows, skew, rotation, perspective, contrast, resolution, cropping and page completeness.
- Return machine-readable quality measures plus actionable capture guidance.
- Apply documented operations such as rotation correction, deskew, denoise, contrast/brightness adjustment and perspective correction.
- Retain original, derived image and transformation manifest; each derived artefact is linked to the source hash and processing run.
- Avoid destructive transformations that could remove faint marks, decimal points, tax labels or other financially significant content.
- Low-quality or incomplete pages remain reviewable and must not be silently treated as valid.

### 18.5 Extraction and validation model
Extract merchant and branch identity, transaction/invoice identifiers, transaction date/time, currency, subtotal, tax, discounts, charges, total, payment method/status and itemised lines. Add specialised schemas for fuel evidence and garage invoices.

Each field/line item stores:
- Normalised value and original/raw text.
- Data type, currency/unit where applicable.
- Confidence score and confidence band.
- Source document, page number and bounding box/region where available.
- Engine/provider, model/version, extraction rule version and processing run ID.
- Extraction timestamp and origin (`machine`, `employee_corrected`, `finance_verified`, or `system_calculated`).
- Correction history and reviewer metadata.

Validation includes required-field checks, date/currency parsing, arithmetic checks, line-item totals, duplicate indicators, document consistency and comparison with the linked business record. Validation findings are evidence for review, not automatic fraud determinations.

### 18.6 Suggested data model extensions
All tenant-owned entities below include `tenant_id`, timestamps and actor metadata as appropriate, with row-level security and tenant-scoped foreign keys.

| Entity | Purpose |
|---|---|
| `document_batches` | Batch upload parent, uploader, counts and aggregate status |
| `receipt_documents` | Source document metadata, immutable object key, checksum, type and tenant link |
| `receipt_document_pages` | Page order, derived page image, page quality and processing status |
| `receipt_processing_runs` | Versioned run, selected engines, configuration, timestamps and outcome |
| `ocr_engine_runs` | Per-engine attempt, model/version, latency, cost metadata and result |
| `ocr_raw_text` | Raw recognised text by page/engine/run |
| `ocr_extracted_fields` | Normalised field values, confidence, source region and provenance |
| `receipt_line_items` | Item description, quantity, unit, unit price, discount, tax and line total |
| `receipt_image_derivatives` | Derived previews and transformation manifests |
| `receipt_quality_assessments` | Quality metrics, warnings and capture guidance |
| `receipt_validation_results` | Arithmetic, format and cross-record validation findings |
| `receipt_duplicates` | Candidate duplicate relationships and reviewer disposition |
| `receipt_integrity_alerts` | Integrity signals, evidence, status and resolution |
| `receipt_corrections` | Before/after field values, actor, timestamp and reason |
| `merchant_profiles` | Tenant-scoped merchant aliases, identifiers and branch mappings |
| `financial_reconciliations` | Expected/actual values, differences, currency and matching status |
| `expense_anomaly_flags` | Explainable anomaly signals and reviewer outcomes |
| `merchant_price_observations` | Verified item/merchant/unit price observations |
| `ocr_benchmark_cases` | Controlled test documents and verified expected fields |
| `ocr_benchmark_results` | Engine/version metrics against benchmark cases |
| `ocr_audit_events` | Append-only processing, access, correction and configuration events |

Existing `Receipt`, `OcrResult`, `OcrField` and `Flag` concepts remain valid and may be evolved or mapped to these more detailed records during schema design. Do not create duplicate concepts without a migration plan.

### 18.7 Storage, encryption and privacy
- Original documents and derived artefacts are private, encrypted at rest and accessed through short-lived, permission-checked URLs.
- Use tenant-scoped object key namespaces and enforce tenant access in both the API and storage-signing layer.
- Encrypt sensitive fields where appropriate; manage keys through a secrets/key-management service and define rotation procedures.
- Do not include receipt images, raw OCR text, account numbers or full extracted financial data in application logs or telemetry.
- Apply configurable retention and legal-hold rules. Deletion workflows must account for audit, finance and statutory retention requirements.
- Platform support access to tenant evidence is disabled by default, time-limited, reason-bound and audited.

### 18.8 Job orchestration, retries and reprocessing
- Separate ingestion, page rendering, quality assessment, OCR engine execution, extraction, validation and reconciliation jobs where this improves retryability.
- Use bounded retries with exponential back-off and jitter for transient errors. Permanent format/validation failures are not endlessly retried.
- Record attempt count, next retry, error category, engine and processing duration.
- Use dead-letter handling with an authorised retry/requeue action.
- Reprocessing creates a new `receipt_processing_run`; previous runs, corrections and reviewer decisions remain available.
- Ensure exactly-once business effects through idempotent handlers and transactional outbox/event patterns where appropriate.
- Batch jobs report partial completion and per-document failures.

### 18.9 Tenant isolation and authorisation
- Tenant context is mandatory for every OCR API call, queue message, object access, database query and event.
- Queue payloads carry immutable tenant/document identifiers; workers independently resolve and validate tenant ownership before processing.
- Use Postgres row-level security, tenant-scoped foreign keys, tenant-aware object paths and signed URLs.
- Engine configuration, merchant profiles, thresholds, benchmark data and dashboards are tenant-scoped unless explicitly marked as platform-global.
- Shared model training from tenant documents is prohibited unless the tenant explicitly authorises it under a documented data-governance process.
- Garage users can access only garage jobs, vehicles and invoices explicitly assigned to their garage relationship. OCR must not grant access to Finance or employee data.

### 18.10 Financial reconciliation, price intelligence and anomaly services
- Reconciliation compares receipt/invoice values with expense, petty-cash, payment, fuel and garage records; it stores the comparison and variance without changing source values.
- Currency conversion stores original amount/currency and a separate reporting amount, exchange rate, source and effective timestamp.
- Merchant Price Intelligence consumes verified itemised purchase observations. Normalisation must preserve the source description and unit.
- Expense Anomaly Detection emits explainable signals and confidence/severity metadata; it never labels a person fraudulent or replaces approval controls.
- Duplicate and integrity services return reviewable signals with supporting evidence and reviewer dispositions.

### 18.11 Monitoring and service operations
Expose tenant-safe and platform-level metrics:
- Queue depth, age of oldest job, throughput, processing latency and retry/dead-letter counts.
- Per-engine success rate, field accuracy from benchmark runs, confidence distribution, latency and cost.
- Image-quality failure rate, manual correction rate, exception rate and reconciliation variance.
- Batch/PDF page counts and partial-failure rates.
- Storage growth, retention jobs and encryption/key health.
- Tenant dashboards show only their own operational and financial data. Platform monitoring shows aggregate service health and tenant usage without exposing document contents by default.
- Alert on queue backlog, engine outage, unusual retry spikes, failed retention tasks and cost/usage thresholds.

### 18.12 API and event boundaries
Representative API resources (exact endpoint names remain subject to API design):
- `POST /v1/receipts` and `POST /v1/document-batches`
- `GET /v1/receipts/{id}/processing`
- `GET /v1/receipts/{id}/verification`
- `POST /v1/receipts/{id}/corrections`
- `POST /v1/receipts/{id}/reprocess`
- `POST /v1/receipts/{id}/reconciliation`
- `GET /v1/finance/ocr-intelligence`
- `GET/PUT /v1/admin/ocr-configuration`
- `GET /v1/platform/ocr-health`

All endpoints require normal authentication, tenant resolution, permission checks, pagination where relevant and audit logging for sensitive actions. Events include document received, processing started/completed/failed, review required, correction saved, reconciliation changed and alert resolved.

## 19. Extended document-processing flows

### 19.1 Employee receipt flow
Capture/upload → quality assessment → enhancement preview → asynchronous multi-engine OCR → field-level extraction and validation → side-by-side employee review → employee corrections if needed → submit expense → policy and approval workflow. Finance review remains separate.

### 19.2 Finance exception and reconciliation flow
Finance queue groups low-confidence fields, missing data, duplicates, integrity alerts and financial variances. Reviewer opens original and extracted data together, inspects provenance, corrects/accepts/rejects fields, records a reason and resolves the exception. Approval/payment remains governed by existing finance permissions and policies.

### 19.3 Garage invoice and fuel evidence flow
Garage submits a job invoice through the Garage portal; OCR extracts job, vehicle, parts, labour and totals. Fuel evidence is linked to an authorised fuel/expense record and can extract merchant, litres, unit price, total and odometer reading. Neither flow expands Garage access beyond its existing portal scope.

### 19.4 Benchmark and engine rollout flow
A candidate engine/model is run against the controlled benchmark set. Results are compared by field and document type. An authorised administrator approves the configuration change; the version is recorded and can be rolled back. Historical runs remain unchanged.

## 20. Additional build stages for OCR intelligence
These extend, rather than replace, the original build stages:
- **Stage 3A:** immutable document storage, ingestion, single-image OCR, field provenance, employee review and Finance exceptions.
- **Stage 3B:** image quality/enhancement, multi-engine adapters, confidence calibration, retries and reprocessing.
- **Stage 3C:** PDF/multi-page/batch processing, duplicate/integrity checks and reconciliation.
- **Stage 4A:** Finance OCR intelligence dashboard, admin configuration, garage/fuel evidence processing.
- **Stage 4B:** Merchant Price Intelligence, Expense Anomaly Detection, multi-currency reporting and benchmark tooling.
Each increment requires tenant-isolation, security, accuracy, load and recovery tests before release.
## FINAL — Reference Design Implementation Notes

The supplied Stitch reference informs the presentation and interaction layer; it does not change the security boundaries or domain model.

### Request and petty-cash UI composition
- Implement reusable page primitives for role-aware side navigation, page headers, summary metric cards, status tabs, filter/search toolbars, paginated or virtualised tables, detail panels and approval timelines.
- The Employee request list and petty-cash list should consume the same request-list components with module-specific columns, filters and permitted actions.
- Build request creation as a responsive form workspace. The desktop layout may place receipt/OCR evidence in a companion panel beside requisition fields; on narrow screens, stack the panels or provide accessible tabs.
- A request detail view should compose request data, amount/cost allocation, attachments, policy checks, comments and approval events from their respective domain services. Do not duplicate authoritative workflow state in the frontend.
- Keep UI summaries derived from tenant-scoped API data. A card count, table row, timeline event or OCR status must respect the same authorisation checks as its underlying resource.

### OCR evidence presentation
- The client should request original and derived preview assets through authorised, short-lived access paths. It must not receive unrestricted object-storage credentials.
- Field selection may request source-region highlighting using OCR coordinates, but the original image and immutable OCR/provenance records remain authoritative evidence.
- OCR completion, employee correction, Finance verification, approval and payment remain separate state transitions. The interface must not collapse them into one status.
- Continue using the existing asynchronous OCR pipeline, audit events, tenant context, role checks and immutable source-document storage.

### Dribbble-inspired map/list implementation
- Reuse the existing map/location architecture for Branches, Booths and compliance/location workflows. The map and result list should share selected-item and filter state; selecting a marker selects its list item and selecting a list item focuses its marker.
- Keep map-provider calls, geocoding, location permissions and usage quotas behind the existing map/location service boundary. Do not add map dependencies to ordinary petty-cash or expense screens.
- On mobile, expose the result list as a draggable or expandable bottom sheet while preserving map controls and accessible touch targets.


# FILE: FINAL_DESIGN.md

# Vantora — DESIGN.md

Unified design system and master UI prompt for all Vantora portals (web) and the mobile app.
Items marked **(proposed)** are suggested defaults to confirm against the Google Stitch screens. Everything else comes from the project brief. Functional requirements live in `VANTORA.md`.

## 1. Project overview

Vantora is a professional multi-tenant SaaS operations platform covering:
- Employee requests, expenses, petty cash and receipts
- Finance and financial reporting
- Garage repair and maintenance, fleet service records
- Compliance (branches, booths, lite branches), canteen, IT assets (optional modules)
- Company administration and platform super administration

The design must be modern, professional, clean, spacious, trustworthy and consistent across all portals and devices. Vantora is one visual ecosystem: no competing palettes, inconsistent icon styles, unrelated layouts or different branding between modules.

## 2. Design references

- **CarePlus Healthcare SaaS:** clean layouts, spacious interfaces, modern typography, balanced cards, professional dashboard composition, minimal clutter.
- **OutletBuddy Interactive Map:** map interaction patterns, map-to-sidebar composition, search/filter toolbar, marker selection, result cards, and a synchronised map/list experience.

Do not copy their branding or colour schemes. Vantora has its own identity, defined by the blue system below.

## 3. Colour system

Vantora uses a **blue-based design system**. All portals share the same tokens.

### Primary blue palette
| Token | Value |
|---|---|
| Primary Blue | `#2563EB` |
| Deep Blue | `#1D4ED8` |
| Dark Navy | `#1E3A8A` |
| Medium Blue | `#3B82F6` |
| Light Blue | `#60A5FA` |
| Pale Blue | `#DBEAFE` |
| Blue Tint | `#EFF6FF` |

### Neutral palette
| Token | Value |
|---|---|
| Main Background | `#F8FAFC` |
| White Surface | `#FFFFFF` |
| Muted Surface | `#F1F5F9` |
| Primary Text | `#1E293B` |
| Secondary Text | `#64748B` |
| Disabled Text | `#94A3B8` |
| Border | `#E2E8F0` |

### Semantic colours
| Meaning | Colour | Background |
|---|---|---|
| Success | `#16A34A` | `#DCFCE7` |
| Warning | `#D97706` | `#FEF3C7` |
| Error | `#DC2626` | `#FEE2E2` |
| Information | `#2563EB` | `#EFF6FF` |

### Colour application rules
- **Primary Blue:** primary buttons, selected navigation, active tabs, focused controls, links, key interactive elements.
- **Deep Blue:** hover states and stronger emphasis.
- **Light Blue and Blue Tint:** subtle highlights, selected cards, information panels, soft backgrounds.
- **Dark Navy:** important headings or high-emphasis text where appropriate.
- White cards over light neutral backgrounds.
- **No orange anywhere** as a Vantora brand colour.
- Do not use blue for every element. Keep the interface restrained and balanced.
- Success, warning and error stay distinct from the brand blue.
- Text on warning and error backgrounds uses Primary Text or a darker shade of the semantic colour so contrast holds **(proposed)**.

## 4. Typography

Inter throughout.

| Style | Size / weight **(proposed)** |
|---|---|
| Page title | 24 / 700 |
| Section heading | 18 / 600 |
| Card title | 16 / 600 |
| Body | 14 / 400, comfortable line height |
| Labels | 13 / 500, concise and consistent |
| Caption, table meta | 12 / 400 |
| Numbers and financial figures | Inter with tabular figures, right-aligned in tables |

Avoid oversized headings and decorative typography.

## 5. Icon system

Monochromatic **Lucide-style outline icons**, one consistent size and stroke weight.

| State | Colour |
|---|---|
| Default | Primary Text or Secondary Text |
| Active | Primary Blue |
| Hover | Deep Blue |
| Disabled | Disabled Text |

- Never use multicoloured icons.
- Icons change colour only according to interaction state.
- No decorative icons that do not communicate function.

## 6. General UI style

- Clean, spacious, modern SaaS interface on light neutral backgrounds.
- White cards with subtle borders and restrained shadows; consistent border radius (8–12px **(proposed)**).
- Clear spacing between sections (8px grid) and strong visual hierarchy.
- Professional tables, charts, forms, filters and navigation.
- Blue accents used selectively.
- Avoid excessive gradients, glassmorphism, unnecessary animation and decorative illustrations.
- Prioritise functionality, readability and efficiency.

## 7. Layout and navigation

- Every portal has a **left side navigation bar** (spec in 7.1) and a top bar with portal name, company name, search, notifications and user menu.
- Modules a company has not been enabled for (Fleet/Garage, Kitchen, IT Assets, Compliance) are **not shown at all**.
- Cross-portal links appear only for users whose group grants them.
- Content max width 1440px; tables and maps may go full width.
- Responsive across desktop, tablet and mobile. Employee and Garage portals are mobile first; Finance, Company Admin and Platform portals are desktop first.

### 7.1 Side navigation bar

**Structure (top to bottom)**
1. **Header:** Vantora logo and the portal name. For users with access to more than one portal, a switcher below it (cross-portal links, shown only when their group grants them).
2. **Company block:** company name and logo (client portals only; the Super Admin portal shows "Platform").
3. **Navigation groups:** small section labels (Secondary Text, uppercase **(proposed)**) with items under each.
4. **Footer:** Help, Settings, collapse/expand control, and the user card (avatar, name, role) with a menu containing Profile and Sign out.

**Item states** (Lucide outline icon plus label, one line)
| State | Style |
|---|---|
| Default | Primary Text label, Secondary Text icon |
| Hover | Muted Surface background, Deep Blue icon |
| Selected | Blue Tint background, Primary Blue label and icon, 3px Primary Blue indicator on the left edge, `aria-current="page"` |
| Focus | Primary Blue focus ring, fully keyboard navigable |
| Disabled | Disabled Text (used only when an item is visible but unavailable) |

Items a user has no access to, and modules a company has not enabled, are **not rendered at all**.

**Badges:** a small count pill on items that need attention (for example pending approvals or exceptions). Use Primary Blue for neutral counts and the Warning or Error colour with text for urgent ones.

**Behaviour**
- **Desktop:** 260px wide, white surface, Border on the right edge, independent scroll for long lists, sticky header and footer.
- **Collapsed:** 72px, icons only with tooltips showing the label; state is remembered per user.
- **Tablet:** collapsed by default, expands as an overlay.
- **Mobile:** hidden behind a menu button as a slide-in drawer with a scrim. Employee and Garage portals also use a **bottom navigation bar** with their 4–5 most-used items **(proposed)**.
- Items with submenus use the **drill-in pattern** in 7.2: the sidebar changes to show that section's submenus.

**Navigation tree per portal (proposed)**

Level 1 is the main menu. Items with a submenu show a right chevron. The first submenu entry of every section is **Overview**, which is the section's landing page (see 7.3).

| Portal | Level 1 item | Level 2 submenus |
|---|---|---|
| Employee | Home | none |
| | Expenses | Overview, New expense, All expenses, Pending, Approved, Rejected |
| | Receipts | Overview, Upload receipt, All receipts, Needs review |
| | Requests | Overview, New request, My requests, Approval status |
| | Petty Cash | Overview, Request petty cash, My petty cash, Reconciliation |
| | Meals | Overview, My meals, Monthly summary |
| | My Assets | Overview, Assigned devices, Asset history |
| | Profile | Details, Security, Notifications |
| Finance | Dashboard | none |
| | Exceptions | Overview, Needs review, Low OCR confidence, Policy breaches, Resolved |
| | Expenses | Overview, All expenses, Pending approval, By department, By employee |
| | Receipts | Overview, All receipts, Verification queue, Flagged |
| | Payments | Overview, Pending, Paid, Failed, Payment runs |
| | Petty Cash | Overview, Requests, Floats, Reconciliation |
| | Garage Invoices | Overview, Pending, Approved, Paid |
| | Reports | Overview, Expense report, Department spend, Employee spend, Garage costs, Export history |
| | Finance Stats | Overview, Trends, Category breakdown |
| Company Admin | Dashboard | none |
| | Users | Overview, All users, Invite user, Guests |
| | Departments | Overview, All departments, Add department |
| | Roles and Groups | Overview, Groups, Custom roles, Cross-portal access |
| | Policies | Overview, Group policies, Expense policies |
| | Modules and Features | Overview, Enabled modules, Feature access |
| | Company Settings | Profile, Security, Notifications |
| Garage | Jobs | Overview, Open, In progress, Completed |
| | Vehicles and Service Records | Overview, All vehicles, Service history |
| | Parts | Overview, Parts replaced |
| | Labour | Overview, Labour charges |
| | Invoices | Overview, Draft, Submitted, Paid |
| Platform Super Admin | Tenants | Overview, All tenants, Add tenant |
| | Subscriptions | Overview, Plans, Billing |
| | Modules | Overview, Module catalogue, Enablement per company |
| | Platform Monitoring | Overview, Health, Usage, Errors, Audit log |
| | Global Configuration | Settings, Platform roles and groups |
| | Reports | Overview, Platform reports, Export history |

Optional modules add their own Level 1 items when enabled for the company and permitted for the user:

| Module | Level 1 item | Level 2 submenus |
|---|---|---|
| Compliance | Booths and Branches | Overview (map and list), Add location, Bulk import, Checklists, Compliance history |
| Kitchen | Kitchen | Overview, Daily meals, Monthly summary, Downloads |
| Fleet | Fleet | Overview, Vehicles, Service schedule, Service records |
| IT Assets | IT Assets | Overview, Registry, Add device, Assignments, Purchase receipts |

Submenus a user has no access to are not rendered. Garage users never see finance, employee request or general administration items.

### 7.2 Sidebar drill-in submenus

When the user selects a Level 1 item that has submenus, **the sidebar itself changes** to show that section's submenus.

- **Level 1 (main menu):** the structure in 7.1. Items with submenus show a right chevron.
- **Select an item:** the sidebar content slides to **Level 2** (about 200ms; no slide when reduced motion is on). The main content area opens the section's **Overview** page at the same time.
- **Level 2 header:** a back arrow and the section title (for example "< Expenses"). Below it are the submenu items, with Overview first. The company block and footer stay in place.
- **Selected submenu:** the same selected style as in 7.1.
- **Going back:** the back arrow, Alt+Left, or Escape while focus is in the sidebar returns to Level 1. The browser back button also works.
- **Items without submenus** (such as Home or Dashboard) open directly and the sidebar stays on Level 1.
- **Top bar breadcrumb:** Portal / Section / Submenu (for example "Finance / Expenses / Pending approval"), so the user always knows where they are.
- **Deep links:** opening a page by link shows the sidebar already at the right Level 2.
- **Badges:** a parent item shows the total of its submenu badges, and each submenu shows its own.
- **Collapsed rail (72px):** clicking an icon opens a flyout with that section's submenus.
- **Mobile:** the drawer uses the same two levels. Section pages also show their submenus as a horizontal chip bar under the page title **(proposed)**.
- The last opened section is remembered per user **(proposed)**.

### 7.3 Section page layout: cards, graphs and tables

Selecting any navigation item shows **all the data for that section**, organised into three zones from top to bottom: **cards**, **graphs**, **tables**. Selecting a submenu shows the same layout scoped to it (for example "Pending approval" shows the pending records).

**Page header:** title, short description, date range selector, filters, the primary action (for example New expense), and Export.

**1. Cards (summary)**
- A row of 3-4 summary cards: a large number, a label and the change versus the previous period.
- Cards are clickable: selecting one filters the graphs and tables below.
- Example sets: total amount, pending count, approved count, exceptions.

**2. Graphs (trends and breakdowns)**
- Usually two graphs per row on desktop: a trend (line or bar over time) and a breakdown (donut or bar by category, department or status).
- Each graph has a title, legend, period label and a **View as table** toggle for accessibility.
- Series use the blue palette (Primary Blue, Medium Blue, Light Blue). Success, Warning and Error colours are used only where the data is a status, and are always labelled in text.
- Tooltips show exact values; no animation beyond a short fade.

**3. Tables (full data)**
- The complete list of records in the section, below the graphs.
- Tabs or status chips split the table by category (for example All, Pending, Approved, Rejected).
- Search, filters, sortable columns, column chooser, saved views, server-side pagination, and Excel export where the module allows it.
- Clicking a row opens a detail drawer; bulk actions appear when rows are selected.

The complete content of every section and submenu (cards, graphs, table columns, filters, actions, detail views and forms) is in `SCREENS.md`. The table below is a summary.

**Content by section (proposed)**
| Section | Cards | Graphs | Tables |
|---|---|---|---|
| Expenses | Total spend, Pending, Approved, Rejected | Spend over time, Spend by category, Spend by department | All expense records with status, amount, employee, date |
| Receipts | Uploaded, Needs review, Verified, Average OCR confidence | Receipts over time, Confidence distribution | All receipts with merchant, total, confidence, status |
| Exceptions | Open, Low confidence, Policy breaches, Resolved this week | Exceptions by type, Resolution time trend | Exception queue |
| Payments | Due, Paid, Failed, Next payment run | Payments over time, Paid vs pending | Payment records and runs |
| Garage Invoices and Invoices | Pending, Approved, Paid, Total value | Cost over time, Cost by vehicle | All invoices |
| Jobs | Open, In progress, Completed, Average turnaround | Jobs over time, Jobs by status | All jobs with vehicle, status, dates |
| Users | Total, Active, Guests, Pending invites | Users by department, Logins over time | All users with role, groups, status |
| Tenants | Active tenants, New this month, Trials, Churn | Tenants over time, Tenants by plan | All tenants |
| Booths and Branches | Locations, Average compliance, At-risk, Non-compliant | Compliance trend, Locations by province and type | All locations with score, manager, partner status (map view as in section 10) |
| Kitchen | Meals today, Meals this month, Active employees | Meals per day, Meals by department | Daily meal records with Excel download |
| IT Assets | Total devices, Assigned, In stock, In repair | Devices by type, Purchases over time | Asset registry with serial numbers |

**Rules**
- Data is always limited to the user's tenant and group permissions. An Employee sees only their own records.
- Each zone loads independently with its own skeleton, empty and error state; a failed zone shows an inline message with Retry.
- Graph data is summarised on the server, tables are paginated on the server, and charts load after cards so the page feels fast under heavy use.
- Mobile: cards form a 2-column grid, graphs stack, and tables become a list of cards showing the key fields, with a link to the full record.

## 8. Dashboards 

- Clear page title with a contextual description.
- Relevant summary cards, then well-organised charts and tables.
- Consistent card spacing.
- Clear filters and date selectors.
- Blue highlights for active selections; neutral backgrounds and surfaces.
- Finance dashboards are **exception based**: what needs human action comes first.

## 9. Reusable components

All components use the same tokens: buttons, cards, tables, forms, inputs, dropdowns, search fields, date pickers, tabs, modals, sidebars, top navigation, pagination, filters, status badges, charts, map markers, notifications, empty states, loading states, error states.

Key rules:
- **Buttons:** Primary (Primary Blue, white text, Deep Blue on hover), Secondary (white, border), Ghost, Destructive (Error). One primary button per view.
- **Inputs:** 40px height, Primary Blue focus ring, inline validation.
- **Tables:** sticky header, sortable columns, row selection, saved filters, Excel export where the module allows it.
- **Status badges:** semantic colour plus text label, never colour alone.
- **Receipt capture:** camera/upload, then a review screen showing extracted fields with a confidence indicator per field. Low-confidence fields are highlighted.
- **Empty, loading and error states:** one-line explanation and one action; skeleton loaders for lists and cards.
- **Snackbars:** brief, non-blocking feedback after an action (spec in 9.1). Destructive actions use a blocking confirmation dialog instead.

### 9.1 Snackbars

Used for short feedback after an action: saved, submitted, updated, failed, connection lost.

**Variants**
| Variant | Left accent and background | Example |
|---|---|---|
| Success | Success accent, Success Background | "Receipt submitted" |
| Error | Error accent, Error Background | "Import failed. 12 rows need fixing" with a **View** action |
| Warning | Warning accent, Warning Background | "Low OCR confidence. Please review the highlighted fields" |
| Information | Primary Blue accent, Blue Tint background | "Access updated for 3 users" |

Each snackbar has a text message (Primary Text), a monochrome Lucide icon, an optional single text action (for example **Undo**, **Retry**, **View**) in Primary Blue, and a close button. The variant is always carried by the text and accent, never colour alone, and icons stay monochrome per the icon rules.

**Behaviour**
- **Position:** bottom centre on desktop; full width above the bottom navigation on mobile. It never covers the side navigation bar or the map controls.
- **Size:** max 480px wide, one or two lines.
- **Duration:** Success and Information close after about 5 seconds. Warning stays about 8 seconds. Error stays until dismissed or acted on **(proposed)**. Timers pause on hover and focus.
- **Stacking:** at most 3 visible, newest at the bottom, duplicates merged.
- **Undo:** reversible actions (for example marking a meal) offer Undo for the duration of the snackbar.
- **Accessibility:** announced through a live region (polite, assertive for errors), keyboard reachable, Escape closes, respects reduced motion (fade instead of slide).
- **Not for:** blocking decisions, long messages, or anything the user must read. Those use dialogs or inline messages.

## 10. Interactive map design

OutletBuddy is the reference for interaction and layout.

### 10.1 Layout
- Map takes about **70–75%** of the content area; the side panel about **25–30%**.
- A clear toolbar holds search and filters.
- On mobile the panel becomes a draggable bottom sheet over the map.
- Map and sidebar stay **synchronised**: selecting a marker selects its result card and vice versa; panning or filtering updates the list and the results count.
- Include loading, empty, error and selected states.

### 10.2 Sidebar
- Search
- Filters
- Results count
- Scrollable result cards
- Selected item details
- Relevant actions

### 10.3 Markers and clusters
- **Selected marker:** Primary Blue, larger, with a ring.
- **Clusters:** blue styling (Medium Blue fill, white count).
- **Compliance map markers:** fill colour shows compliance score using semantic colours (80–100% Success, 50–79% Warning, below 50% Error, no data Disabled Text). Marker **icon** shows type (Branch, Booth, Lite Branch), drawn in the monochrome Lucide style. A small badge shows Third-Party Partner or Stand-alone. A selected marker keeps its compliance fill and gains the Primary Blue ring **(proposed)**.
- Status is always repeated as text in the result card, never colour alone.

### 10.3a Filters (compliance map)
Provincial Manager, Province, Third-Party Partner, Type. Filters apply to both the list and the map.

### 10.4 Google-style 3D, ETA and navigation
- Interactive 3D map (tilt, rotate, zoom), satellite and Street View, traffic layer, search and autocomplete, using Google Maps Platform where coverage allows.
- Selecting a location shows distance, ETA chip and a primary **Navigate** button in the detail card. One tap opens turn-by-turn directions in the Google Maps app.
- Multi-stop route panel lists legs with ETA per leg and total.
- Where Zimbabwe coverage is limited, fall back to the standard map and distance-based estimates, and label it.

### 10.5 Location capture
On **web and mobile**, a location is added by the **location picker** (drop or drag a pin) or by entering **coordinates**. On mobile (and on web where the browser allows it) the user can also fill the position from the device's current location, which is flagged GPS-verified. Bulk import is also available. The full screen is in section 11.4. Multiple Provincial Managers can be assigned to a location from the detail card.

### 10.6 Privacy restrictions
The fleet map shows **vehicle service and maintenance information only**. It must not introduce:
- Live GPS vehicle tracking
- Employee location tracking
- Driver surveillance
- Unauthorised monitoring

The ETA feature uses the viewer's own position on their own device to calculate a route. It is not stored and not visible to other users **(proposed; confirm)**. GPS capture for a location happens once, at the moment the user adds or verifies it.

## 11. Booths and Branches (Compliance module)

Booths and Branches is a **feature inside the Compliance module**, not a separate portal. It is optional per company (enabled by the Super Admin) and visible only to users whose group grants it (Company Admin assigns the group). It is used mainly by Provincial Managers.

### 11.1 Where it appears
- **Sidebar:** a "Booths and Branches" Level 1 item (see 7.1) whose submenus are Overview (map and list), Add location, Bulk import, Checklists and Compliance history, shown only to users with access and only when the module is enabled.
- **Landing view:** the interactive map with sidebar (section 10), which is the default page of this feature.
- **Mobile:** same item in the bottom navigation or menu; the map opens with the draggable bottom sheet.

### 11.2 Pages
1. **Locations (map and list):** map-to-sidebar layout, search, filters (Provincial Manager, Province, Third-Party Partner, Type), results count, result cards. A List/Map toggle is available on small screens.
2. **Location detail:** header with name, type badge (Branch, Booth, Lite Branch), partner badge (Third-Party Partner or Stand-alone), Provincial Manager name(s), compliance score and GPS-verified indicator. Tabs: Overview (including head teller and teller list), Checklists, Compliance history, Managers, Activity log.
3. **Add / edit location (capture screen):** details, position (location picker or coordinates, on web and mobile), managers and the compliance checklist. Full spec in 11.4.
4. **Managers:** a location can have more than one Provincial Manager; all assigned managers have full edit rights. Shown as avatar chips with a primary marker, added from the Managers tab.
5. **Bulk import:** upload a file, preview rows, fix errors inline, then confirm. Includes a downloadable template.
6. **Checklists:** the checklist captured on the screen in 11.4, shown read-only on the detail page, with history of each submission and an automatically calculated compliance score.

### 11.3 Visual rules
- Marker, cluster and selected-state styling follow section 10.3.
- Compliance score is shown as a number plus a labelled badge (Compliant, At risk, Non-compliant), never colour alone.
- Third-Party Partner vs Stand-alone is always visible on cards and in the detail header.
- The Provincial Manager sets their own province when adding a location. Super Admin only creates the company and enables the module.

### 11.4 Location capture screen

The screen used to **add a location, edit its details and capture its compliance checklist**. It is the capturing screen for the map section. It opens from **Add location** in the map toolbar, or from **Edit** and **New inspection** on a location card or detail page. Web and mobile share the same fields.

**Layout**
- **Web:** two columns. The form sits on the left with a sticky section index; the map picker sits on the right and shows the pin live. A sticky footer holds **Save draft** and **Submit**.
- **Mobile:** single column, with sections as collapsible cards. The map picker opens full screen.
- A sticky summary bar shows progress (for example "14 of 21 answered") and the live compliance score.

**Section A: Location details**
- Name (required), for example "HUKUNCHIPS 1ST"
- Type: Branch, Booth or Lite Branch (decides which checklist items apply)
- Province (set by the Provincial Manager)
- Partner status: Third-Party Partner or Stand-alone (with a partner name when third party)
- **Provincial Manager:** the name is shown on the record, chosen from the company's users who hold that role. The person adding the location is filled in by default as the primary manager. More managers can be added, and all of them have full edit rights. The name appears on result cards and in the detail header.

**Staff (tellers)**
- **Tellers:** a repeatable list of names. **Add teller** adds a row, and there is **no fixed upper limit**. Pressing Enter adds the next row, and each row has a remove button (with Undo in a snackbar). A **Paste a list** option accepts one name per line **(proposed)**.
- **Head teller:** the user picks one teller from the list ("Make head teller"). The head teller shows a text badge "Head teller", not colour alone. Required once at least one teller is added **(proposed)**.
- **Number of tellers:** counted automatically from the list and shown as a read-only count beside the heading.
- **Validation:** names are required and trimmed; a duplicate name shows a non-blocking warning.
- Long lists scroll inside their card; on mobile each row is full width with a large touch target.

**Section B: Position**
A segmented control with three methods, on web and mobile:
1. **Pick on map:** the location picker. Tap or drag a pin, search with autocomplete, recentre on me, satellite toggle for accurate placement.
2. **Enter coordinates:** Latitude and Longitude fields in decimal degrees, with range validation and support for pasting "lat, long". Fields and pin stay in sync both ways.
3. **Use current location:** reads the device position and shows its accuracy. Works on mobile, and on web if the browser permits.

Rules:
- The method used is saved with the record (Map pin, Typed coordinates or Device GPS).
- Only a position taken from device GPS is flagged **GPS-verified**; the others show "Not verified".
- A read-only address is shown from reverse geocoding **(proposed)**.
- Non-blocking warnings **(proposed)**: pin outside the selected province, and another location within about 50 m (possible duplicate).

**Section C: Compliance checklist, arranged in categories**

The checklist is split into **categories**. Each category is its own section (a card on web, a collapsible accordion on mobile) so the user works through one area at a time.

Category header shows: category name, answered count (for example "2 of 3 answered") and a small text status once complete ("All met", "1 not met"). A sticky category index (web) or a horizontal category chip bar (mobile) lets the user jump between categories. Incomplete categories show a clear "Incomplete" label, not colour alone.

Input patterns inside each category:
- **Yes / No / N/A** segmented control, at least a 44px touch target, with text plus icon in each option (never colour alone).
- Optional **note** per item (for example "Training done for staff members") and optional **photo evidence**, offered on "No" answers.
- Every item must be answered (use N/A where it does not apply) before submitting.

Template for a Lite Branch (items from the brief, arranged by category):

| Category | Items | Input |
|---|---|---|
| **Branch details** | Type | Select |
| **Signage** | Directional sign; Roof sign available; Rate board | Yes / No / N/A |
| **Power** | Electricity; Solar system | Yes / No / N/A |
| **Security** | Cameras installed in safe room and teller area; Alarm powered and working; Panic system alarm; Security guard | Yes / No / N/A |
| **Safe and cash handling** | Safe available with compartments; Safe bolted; Safe room secure; Cash boxes; Working note detector | Yes / No / N/A |
| **Equipment and furniture** | Devices; Teller chairs; Stationery | Yes / No / N/A |
| **Compliance** | Compliance pack | Yes / No / N/A |
| **Training** | AML training done; CFT training done; CPF training done | Yes / No / N/A, with note |

Number of tellers is not a checklist item any more: it is counted from the tellers list in Section A. That leaves 21 Yes / No / N/A items. The category names are **(proposed)** except Power and Training, which come from the brief. Branches and Booths can use a different item set; the checklist is a template per location type, and categories and items are configurable.

**Scoring and summary**
- Score = items answered Yes divided by items answered Yes or No. N/A is left out.
- Bands: 80-100% Compliant, 50-79% At risk, below 50% Non-compliant (same colours as the map markers).
- Each category shows its own result once complete (for example "3 of 4 met"). The summary bar lists the "No" answers under **Needs attention**, grouped by category; each links to its item.
- Weighting critical security items (cameras, alarm, panic system, guard, safe bolted) is an open decision.

**States and feedback**
- Draft autosaves; the user can leave and return.
- Inline error text under unanswered or invalid fields, plus a summary at the top on submit.
- Loading state on Submit; success snackbar "HUKUNCHIPS 1ST saved. Compliance score 70%" with a **View** action; error snackbar with **Retry**.
- Mobile works offline: the record is saved on the device and syncs when the connection returns **(proposed)**.
- After submit, the marker appears or updates on the map in its compliance colour, and the card shows the score and the "Not met" list.
- Only the assigned Provincial Managers can edit; every submission is recorded with who and when.

### 11.5 Example record (from the brief)

**HUKUNCHIPS 1ST**, Lite Branch, 2 tellers. The brief did not give the teller names, the head teller or the Provincial Manager, so those fields are blank in this example.

| Category | Met | Not met | Needs clarification |
|---|---|---|---|
| Signage | Roof sign available | Rate board | Directional sign (marked both ✅ and ❌) |
| Power | Electricity, Solar system | | |
| Security | | Cameras in safe room and teller area, Alarm powered and working, Panic system alarm, Security guard | |
| Safe and cash handling | Safe available with compartments, Safe room secure, Cash boxes, Working note detector | Safe bolted | |
| Equipment and furniture | Devices, Teller chairs, Stationery | | |
| Compliance | Compliance pack | | |
| Training | AML, CFT, CPF (note: "Training done for staff members") | | |

- **Totals:** 14 met, 6 not met, 1 to clarify.
- **Score:** 14 of 20 = 70%, At risk (67% if the directional sign counts as No).
- The brief gave one answer for "AML/CFT/CPF"; it is applied to all three training items here. Confirm this is right.

## 12. Portals

One shared design system, separate portal layouts.

| Portal | Scope | Restrictions |
|---|---|---|
| Employee | Personal requests, expenses, receipts, approval status, meals, assigned assets, personal profile | Own data only |
| Finance | Expense processing, receipt verification, payment management, garage invoices, financial reports, department and employee expenditure analysis | Access to features through groups |
| Company Admin | Company users, departments, roles and permissions, groups and policies (including who gets Booths and Branches access), company settings, feature configuration | Company scope only |
| Garage | Repair jobs, vehicle service records, parts replaced, labour charges, service invoices, job completion | **No access** to company finance, employee requests or general administration |
| Platform Super Admin | Tenant management, subscriptions, module enablement, platform monitoring, global configuration, platform reporting | Kept fully separate from client portals |

## 13. Key screens

1. Login and company selection
2. Employee home: quick actions, recent claims
3. Receipt capture and review (OCR with confidence)
4. Finance exceptions queue and reports
5. Company Admin: Users, Groups, Roles, Policies
6. Booths and Branches: interactive map with sidebar (default view), location detail, checklists, compliance score
7. Location capture screen: details, location picker or coordinates, compliance checklist, live score (see section 11.4)
8. Kitchen/canteen: daily meal marking, monthly Excel download
9. Garage: repair jobs, vehicle service records, invoices
10. IT Asset Registry: devices, serial numbers, purchase receipts
11. Platform Super Admin: tenants, modules, subscriptions, monitoring

## 14. Accessibility and usability

- Readable contrast (WCAG AA). White on Primary Blue passes for normal text. Re-check Secondary Text on tinted backgrounds and any new shade.
- Never communicate status by colour alone: pair it with a text label or icon.
- Clear hover, focus, selected, disabled and loading states.
- Full keyboard accessibility with visible focus rings.
- Simple, understandable forms; avoid unnecessary interaction complexity.
- Performance: first meaningful paint under 2s on mid-range phones; virtualised lists for large data.

## 15. Final design requirement

CarePlus defines the clean, spacious aesthetic. OutletBuddy defines the interactive map experience. The Vantora blue system defines the brand. All portals, dashboards, forms, tables, maps and mobile interfaces follow these same rules, so the product looks and feels like one professionally designed enterprise SaaS platform.

## 16. Open items

- Confirm proposed sizes, radius and sidebar style against the Stitch screens.
- Confirm the exact OutletBuddy layout details (I could not view the shot; section 10 follows the written brief).
- Confirm that ETA and navigation use the viewer's position only and are never stored.
- Dark mode is out of scope for v1 **(proposed)**.
---

## 17. OCR and receipt intelligence design

The receipt experience must feel like a guided, trustworthy review process rather than a technical OCR console. It uses the existing Vantora blue design system, Inter typography, shared components and portal permissions. No orange brand colour is introduced.

### 17.1 Capture and upload
- Provide clear actions for camera capture, gallery selection, image upload, PDF upload and batch upload where the user's role permits it.
- Show supported file types, size/page limits and upload progress before processing begins.
- Camera guidance frames the whole receipt and gives concise prompts for blur, glare, distance and cropping.
- For PDFs and batches, show document count, page count where known and per-file progress.
- Do not block the user from saving a draft when network connectivity is interrupted; preserve a safe local draft where the platform supports offline capture.

### 17.2 Image quality and enhancement
- Show a quality summary with plain-language labels such as Good, Needs attention or Unreadable, paired with an icon and text.
- Explain actionable issues (blur, glare, cropped edges, low contrast, skew or missing pages).
- Offer retake/re-upload when appropriate.
- Where enhancement is available, show the enhanced preview as a derived copy and retain a clear way to inspect the original.
- Never imply that enhancement restores information that was not present in the source.

### 17.3 OCR progress and status
Use consistent labelled states: Uploaded, Queued, Processing, Needs your review, Finance review, Completed, Failed and Retry scheduled. Show progress for multi-page documents and batches, including partial failures. Provide a clear Retry or Reprocess action only to authorised users.

### 17.4 Side-by-side verification workspace
- Desktop: original document/page and extracted fields appear side by side. Allow page navigation, zoom and fit-to-width.
- Mobile: use an accessible tab or stacked layout for Original and Extracted data; preserve context when switching.
- Selecting an extracted field highlights its source region on the original page when region coordinates are available.
- Show field label, extracted value, confidence indicator, source page and whether the value was machine-extracted, employee-corrected or Finance-verified.
- Low-confidence, missing, conflicting and validation-failed fields are highlighted with a text explanation; never rely on colour alone.
- Line items appear in an editable table with description, quantity, unit, unit price, discount, tax and line total.
- Totals show subtotal, tax, discounts, charges and grand total, with arithmetic validation and any difference clearly stated.

### 17.5 Employee correction experience
- Employees can correct permitted fields before submitting their expense.
- Clearly distinguish original OCR value from the employee's corrected value.
- Preserve the raw result and show a saved confirmation.
- If a field cannot be read, allow manual entry and mark it as manually entered.
- Do not allow the employee to alter immutable original evidence.
- Explain that correction does not itself approve an expense or guarantee reimbursement.

### 17.6 Duplicate and integrity review
- Present duplicate candidates with the reason for the match (same file, similar image, receipt number, merchant/date/amount).
- Integrity warnings use neutral language such as "Check required" or "Document inconsistency"; avoid accusatory wording.
- Provide actions to review, mark as valid, resolve or escalate, subject to permissions.
- Show prior review status and audit history where the user is authorised.
- An alert must never be presented as proof of fraud.

### 17.7 Financial reconciliation view
- Show submitted/expected values beside document-extracted values, with currency and variance.
- Display line-item sum checks, subtotal/tax/total consistency and linked expense, petty-cash, garage or fuel reference.
- Use clear statuses: Matched, Difference found, Partially matched, Awaiting review.
- Keep reconciliation separate from OCR confidence and expense approval status.
- Never silently overwrite the source expense or payment amount.

### 17.8 Finance OCR intelligence dashboard
Include permission-aware cards, charts and tables for:
- Documents processed, pending review, failed and retried.
- Confidence distribution and low-confidence field frequency.
- Exception categories, duplicate candidates, integrity alerts and reconciliation differences.
- Employee correction rates and manual-entry rates.
- OCR processing time, engine success/accuracy and cost/usage where available.
- Merchant spend and verified item-price trends.
- Expense anomaly signals with explanation and reviewer status.
Filters include date range, department, merchant, document type, currency, engine/version and status, limited by tenant and group permissions.

### 17.9 Merchant Price Intelligence
- Show merchant comparisons, item price history and unit-price trends from verified purchase records.
- Display source date, currency, unit and record count to make comparisons understandable.
- Mark low-sample or provisional comparisons clearly.
- Preserve original item descriptions alongside any normalised label.
- Do not display another tenant's data.

### 17.10 Expense Anomaly Detection
- Present explainable alerts with the trigger reason, comparison period and relevant values.
- Use neutral review language and a clear reviewer outcome.
- Never label an employee as fraudulent or use an anomaly score as a final decision.
- Keep anomaly indicators distinct from approval, duplicate and OCR statuses.

### 17.11 Multi-currency presentation
- Always show the transaction's original currency and amount.
- When a converted reporting amount is shown, label the base currency, exchange rate, source and effective date.
- Never combine different currencies into an unlabeled total.
- Distinguish manually overridden rates from configured rates.

### 17.12 Admin OCR configuration
Company Admin screens expose only tenant-authorised settings, such as permitted document types, currency preferences, merchant aliases, review thresholds, retention settings and available OCR profiles. Explain the effect of a setting before saving. Platform-level engine availability and service health belong to Platform Super Admin, not Company Admin.

### 17.13 Garage and fuel OCR
- Garage invoice screens show original invoice, extracted garage/job/vehicle reference, labour, parts, tax and total.
- Fuel evidence screens show station, date, fuel type, quantity/litres, unit price, total and odometer where present.
- Keep garage users within their existing job/invoice permissions; do not expose Finance dashboards or employee records to Garage users.

### 17.14 Visual status rules
- Use existing semantic success, warning, error and information tokens with text labels and icons.
- Use confidence as a labelled value or compact meter; provide a textual explanation and avoid implying certainty.
- Use neutral surfaces and blue for primary actions, selected states and information.
- Preserve accessible contrast, keyboard operation, focus rings and mobile touch targets.

## 18. OCR design principles
1. Original evidence is always available to authorised reviewers and is never replaced by an enhanced copy.
2. Every displayed extracted field can communicate its confidence and origin.
3. Review states are distinct from expense approval and payment states.
4. A warning is explanatory and actionable, not accusatory.
5. All lists, dashboards and actions obey tenant and role permissions.
6. Desktop supports efficient side-by-side review; mobile supports clear stacked/tabbed review.
## 19. FINAL — Stitch Reference Layout Adaptation

The supplied Stitch screenshot is a collage of request-list, new petty-cash request, request-detail, receipt/OCR and approval views. Treat it as a layout reference for these Vantora workflows. The uploaded images show the same composition twice; they do not establish additional independent screens.

### 19.1 Shared application shell
- Desktop: persistent left navigation, compact organisation/product header and a clear content canvas. The active navigation item uses a strong Vantora-blue highlight; inactive items remain quiet and legible.
- Keep navigation labels and grouping consistent across portals, while showing only destinations the signed-in role is allowed to access.
- Use a restrained page header with breadcrumb/context, title, short supporting description and one visually dominant primary action.
- Maintain a calm blue-and-white surface system with subtle blue-tinted panels, thin neutral borders and restrained shadows. Do not copy the reference's brand, logo, exact labels or colour values.
- Keep Vantora blue as the only primary brand direction. Do not introduce orange. Semantic warning/error colours may still be used where necessary and must always have text labels.

### 19.2 Request list and dashboard
- Place a compact row of summary cards below the page header. Cards should communicate a small set of useful metrics, not become oversized dashboard tiles.
- Place status tabs or segmented filters below the metrics, followed by a search/filter toolbar and then the table.
- Use a dense but readable table with clear column hierarchy, compact status pills, consistent alignment for amounts/dates and row-level actions. Preserve responsive behaviour with horizontal scrolling or a deliberate mobile card/list layout.
- Provide useful empty, loading, error and no-results states. Keep filters visible and show active filter chips where appropriate.

### 19.3 New request / petty-cash form
- Use a two-column desktop workspace: receipt capture and OCR review in one panel; requisition details, cost allocation and supporting information in the other. Adjust the proportions to prioritise the active task.
- Break long forms into visibly grouped sections such as Request details, Business justification, Amount and currency, Expense/cost allocation, Supporting notes and Attachments.
- Use concise labels, helper text, inline validation and clear required/optional indicators. Avoid presenting every field as one uninterrupted form.
- Keep draft, cancel and submit actions in a predictable footer or action area. Make the primary action visually distinct and prevent accidental duplicate submission.
- On mobile, stack the panels in task order. Do not shrink the desktop two-column layout into unreadable narrow columns.

### 19.4 Receipt and OCR workspace
- Show the receipt image in a contained preview panel with zoom/fit, rotate or page controls where supported. Keep the original image one action away at all times.
- Present extracted merchant, date, currency, subtotal, tax, total and line items as structured fields beside or below the preview.
- Use compact confidence indicators and field-level review states. Selecting a field should highlight its source region when coordinates are available.
- Distinguish machine-extracted, employee-corrected and Finance-verified values. Show discrepancies and manual-entry fields explicitly.
- The request summary and OCR result should remain visible together where screen width permits. On mobile, use stacked panels or Original / Extracted tabs.

### 19.5 Request detail and approval
- Start with request title/reference, status and amount, with relevant actions near the heading.
- Use summary cards for key financial values only when they add clarity; keep detailed breakdowns in a structured section.
- Present business justification, cost allocation, attachments, receipt verification and policy checks as separate readable panels.
- Show the approval timeline as a chronological, vertically scannable component with stage, actor/role, timestamp, outcome and pending action. Keep comments and send-back reasons close to the relevant stage.
- Finance-only payment and reconciliation actions must never appear in the Employee or Garage portal unless explicitly granted by policy.

### 19.6 Dribbble OutletBuddy interaction applied to Vantora
- Retain the previously specified OutletBuddy-inspired map-to-list experience for Branches, Booths and compliance/location workflows: map with a synchronised results panel, prominent search and filters, result count, selectable markers, selected-result details and contextual actions.
- On mobile, turn the result panel into a draggable bottom sheet over the map.
- Selecting a map marker and selecting its result card must remain synchronised. Filtering and map movement should update the visible results and count.
- Use the Vantora blue palette, existing semantic status tokens and Lucide icon style. Do not copy OutletBuddy branding or force its map layout onto finance/request pages.

### 19.7 Responsive and accessibility rules
- Desktop is optimised for efficient side-by-side review and multi-column data entry; tablet may reduce columns; mobile uses stacked sections and touch-friendly controls.
- Preserve keyboard navigation, visible focus, WCAG AA contrast, readable table alternatives and text labels for every status or confidence state.
- Keep dense information scannable through section headings, spacing and alignment rather than excessive borders, colours or decorative cards.


# FILE: FINAL_SCREENS.md

# Vantora — SCREENS.md

Content specification for **every navigation item and submenu** in each portal: what data each screen shows (cards, graphs, tables), the table columns, filters, actions, and detail views or forms.

Companion files: `DESIGN.md` (visual rules, sidebar, section page layout in 7.3) and `VANTORA.md` (functional rules). Everything here is **proposed** and should be checked against the Google Stitch screens.

## 0. Shared definitions

### 0.1 Page anatomy (every Overview and list screen)
Header (title, description, date range, filters, primary action, Export) → **Cards** → **Graphs** → **Table** → detail drawer. Submenu screens use the same layout, scoped to the submenu.

### 0.2 Common statuses
| Object | Statuses |
|---|---|
| Expense | Draft, Submitted, Auto-approved, Pending approval, Approved, Rejected, Paid, Cancelled |
| Receipt | Uploaded, Processing, Verified, Needs review, Flagged, Rejected |
| Request | Draft, Submitted, Pending approval, Approved, Rejected, Fulfilled, Cancelled |
| Payment | Scheduled, Processing, Paid, Failed, Reversed |
| Invoice | Draft, Submitted, Under review, Approved, Paid, Disputed |
| Job | Open, In progress, Waiting for parts, Completed, Cancelled |
| Compliance | Compliant (80-100%), At risk (50-79%), Non-compliant (below 50%), No data |

Every status is shown as a badge with a text label, never colour alone.

### 0.3 Common table behaviour
Column chooser, sortable columns, search, filters, saved views, server-side pagination (25/50/100 rows), row selection with bulk actions, Excel export that respects the active filters, row click opens the detail drawer, and designed empty, loading and error states.

### 0.4 Detail drawer tabs
**Details**, **Attachments**, **Comments**, **History** (audit trail: who, what, when).

### 0.5 Money, dates and automation
- Amounts show the currency code (for example USD, ZWG), use tabular figures, and keep the exchange rate and date used when a company works in more than one currency.
- Dates use the company time zone; tables show relative time with the exact time on hover.
- **Automation:** expenses within policy are auto-approved. Only exceptions reach Finance, so Finance screens lead with exceptions.
- **OCR confidence:** each extracted field has a confidence value. Thresholds for auto-processing are still to be set.

### 0.6 Access
Items and submenus a user cannot access are not shown. Employees see their own records, approvers see their team, and Finance sees company-wide data where the group grants it. All data is limited to the user's company.

---

## 1. Employee portal

### Home
- **Cards:** Pending claims, Approved this month, Amount awaiting reimbursement, Open requests.
- **Graphs:** My spend by month (bar); spend by category (donut).
- **Table:** Recent activity (last 10 items, with type, description, amount, status, date).
- **Quick actions:** New expense, Upload receipt, New request.
- Notifications panel (approvals, rejections, payments, reminders).

### Expenses
#### Overview
- **Cards:** Total this month, Pending, Approved, Rejected (each with count and amount).
- **Graphs:** Spend by month (bar); spend by category (donut).
- **Table:** Last 10 expenses with a link to All expenses.

#### New expense
- **Receipt capture:** camera or upload (several files allowed), then the OCR review panel with each extracted field and its confidence. Low-confidence fields are highlighted.
- **Fields:** Merchant, Date, Category, Amount, Currency, Tax, Payment method, Purpose or description, Department or cost centre (default from profile), Project (optional), Attachments.
- **Live policy check:** shows "Within policy, will be auto-approved" or the rule that needs approval. Warns about duplicate receipts.
- **Actions:** Save draft, Submit.

#### All expenses
- **Cards:** one chip per status with count.
- **Table:** Reference, Date, Merchant, Category, Amount, Currency, Status, Approver, Last updated.
- **Filters:** Status, Date range, Category, Amount range, Currency.
- **Actions:** View, Edit (drafts), Withdraw (submitted), Duplicate, Export.
- **Detail drawer:** all fields, receipt viewer with zoom and extracted data, policy check result, approval timeline, comments, history.

#### Pending
- Submitted and Pending approval expenses. **Extra columns:** Waiting on, Days waiting.
- **Actions:** Withdraw, Send reminder, Add comment.

#### Approved
- Approved and Paid expenses. **Extra columns:** Approved by, Approved date, Payment status, Payment date.
- **Cards:** Approved total, Paid, Awaiting payment.

#### Rejected
- **Extra columns:** Rejected by, Reason, Date.
- **Actions:** View reason, Edit and resubmit.

### Receipts
#### Overview
- **Cards:** Uploaded, Needs review, Verified, Average OCR confidence.
- **Graphs:** Uploads over time (bar); status breakdown (donut).
- **Table:** Recent receipts with thumbnails.

#### Upload receipt
- Drag and drop, camera, multiple files, per-file progress and processing state.
- **Result review:** extracted fields with confidence per field.
- **Actions:** Attach to an existing expense, Create expense from receipt.

#### All receipts
- Gallery and table toggle. **Table:** Thumbnail, Merchant, Date, Total, Currency, OCR confidence, Status, Linked expense.
- **Filters:** Status, Date range, Confidence band, Linked or unlinked.

#### Needs review
- Receipts where the employee must confirm or correct low-confidence fields. Highlighted fields beside the receipt image.
- **Actions:** Confirm fields, Correct, Retake or re-upload.

### Requests
Request types are configurable by the Company Admin (suggested: Purchase, Travel, Vehicle service, Other).

#### Overview
- **Cards:** Open, Pending approval, Approved, Rejected.
- **Graphs:** Requests by type (bar); requests over time (line).
- **Table:** Recent requests.

#### New request
- **Fields:** Type, Title, Description, Needed-by date, Estimated amount and currency, Department, Attachments. Approver is shown read-only (set by policy).
- **Actions:** Save draft, Submit.

#### My requests
- **Table:** Reference, Type, Title, Amount, Needed by, Status, Approver, Last updated.
- **Actions:** View, Edit draft, Cancel.

#### Approval status
- Tracker for each request. **Table:** Reference, Title, Current step, Waiting on, Days at this step, Status.
- **Detail:** timeline of steps (for example Line manager, then Finance above a threshold) with person, date, decision and comment.

### Petty Cash
#### Overview
- **Cards:** My float balance, Spent this month, Awaiting reconciliation, Open requests.
- **Graphs:** Spend over time (bar); spend by category (donut).
- **Table:** Recent petty cash transactions.

#### Request petty cash
- **Fields:** Amount, Currency, Purpose, Needed-by date, Attachments. **Actions:** Save draft, Submit.

#### My petty cash
- **Table:** Date, Description, Type (Issued, Spent, Returned), Amount, Balance after, Receipt, Status.
- **Actions:** Add spend (with receipt capture), Return cash.

#### Reconciliation
- **Statement:** opening balance, issued, spent, returned, closing balance.
- **List:** spends missing receipts, with a prompt to attach them.
- **Action:** Submit reconciliation.

### Meals *(Kitchen module)*
#### Overview
- **Cards:** Meals this month, Meals this week, Last meal date.
- **Graph:** Meals per day this month (bar). **Table:** Recent meals.

#### My meals
- Month calendar showing days marked as eaten (by the Kitchen user), plus a list view. **Action:** Report an incorrect entry.

#### Monthly summary
- Month selector, total meals, weekly breakdown, list of days. View only.

### My Assets *(IT Assets module)*
#### Overview
- **Cards:** Devices assigned, Due for return, Reported issues. **Table:** My devices.

#### Assigned devices
- **Table:** Asset tag, Device, Type, Serial number, Assigned date, Condition, Warranty end.
- **Actions:** Acknowledge receipt, Report issue, Request return or replacement.

#### Asset history
- Timeline of assignments, returns, repairs and issues for my devices.

### Profile
- **Details:** Name, Employee number, Department, Job title, Manager, Email, Phone, Location, Photo. HR fields set by the admin are read-only.
- **Security:** Password change, MFA, active sessions with sign-out, recent sign-ins.
- **Notifications:** toggles by channel (in-app, email, push or SMS) for approvals, rejections, payments and reminders.

---

## 2. Finance portal

### Dashboard
- **Cards:** Total spend (period), Open exceptions, Awaiting payment, Auto-processed rate.
- **Graphs:** Spend over time (line); spend by department (bar); auto vs manual processing (donut); exceptions by type (bar).
- **Tables:** Top exceptions needing action; recent payments.

### Exceptions
#### Overview
- **Cards:** Open, Low OCR confidence, Policy breaches, Resolved this week.
- **Graphs:** Exceptions by type (bar); resolution time trend (line).
- **Table:** Exception queue (top rows).

#### Needs review
- **Table:** Reference, Type, Employee, Department, Amount, Reason, Age, Assigned to, Priority.
- **Filters:** Type, Department, Amount range, Age, Assigned to.
- **Review panel:** receipt image on one side, extracted fields with confidence on the other, and the rule that triggered the exception.
- **Actions:** Approve, Reject (reason required), Request information from the employee, Assign, Edit extracted fields.

#### Low OCR confidence
- Fields below the threshold are highlighted. **Actions:** Confirm or correct fields, Send back, Approve.

#### Policy breaches
- **Extra columns:** Policy, Limit, Amount, Breach type (over limit, missing receipt, duplicate, wrong category).
- **Actions:** Approve as exception (note required), Reject.

#### Resolved
- **Columns:** Resolved by, Outcome, Resolved date, Time to resolve. Read only, with Reopen for permitted users.

### Expenses
#### Overview
- **Cards:** Total, Pending approval, Approved, Paid.
- **Graphs:** Spend by month; by category; by department.

#### All expenses
- **Table:** Reference, Employee, Department, Merchant, Category, Amount, Currency, Status, Processing (Auto or Manual), Date.
- **Filters:** Department, Employee, Category, Status, Processing type, Amount range, Date.
- **Bulk actions:** Export, Mark for payment.

#### Pending approval
- **Extra columns:** Approver, Days waiting. **Actions:** Reassign approver, Send reminder, Approve with override (note required).

#### By department
- **Table:** Department, Employees, Claims, Total, Average per employee, Top category, Change vs previous period.
- **Graph:** stacked bar by category per department. Row click drills into that department's expenses.

#### By employee
- **Table:** Employee, Department, Claims, Total, Average claim, Rejected %, Last claim.
- **Graph:** top 10 spenders (bar). Row click drills into the employee's expenses.

### Receipts
#### Overview
- **Cards:** Total receipts, Auto-verified, In verification queue, Flagged.
- **Graphs:** OCR confidence distribution (histogram); verification outcome over time.

#### All receipts
- **Table:** Thumbnail, Employee, Merchant, Date, Total, Tax, OCR confidence, Status, Linked expense. Image viewer in the drawer.

#### Verification queue
- Receipts needing a human check, with the side-by-side viewer. **Actions:** Verify, Correct fields, Reject, Flag.

#### Flagged
- **Flag reasons:** possible duplicate, total mismatch, suspected alteration, missing data.
- **Actions:** Clear flag, Reject, Escalate.

### Payments
#### Overview
- **Cards:** Due now, Paid this month, Failed, Next payment run.
- **Graphs:** Paid vs pending over time; payments by method.

#### Pending
- Approved items awaiting payment. **Table:** Reference, Payee, Amount, Currency, Method, Due date, Age.
- **Actions:** Add to payment run, Pay now, Hold.

#### Paid
- **Table:** Payment reference, Payee, Amount, Method, Paid date, Linked items. **Action:** Download remittance advice.

#### Failed
- **Extra columns:** Failure reason. **Actions:** Retry, Edit payee details, Notify employee.

#### Payment runs
- **Table:** Run reference, Date, Items, Total, Status (Draft, Approved, Processing, Completed), Created by.
- **Actions:** Create run, Approve run, Download payment file (format depends on the bank), Export.

### Petty Cash
#### Overview
- **Cards:** Total float issued, Spent, Unreconciled, Open requests.
- **Graphs:** Spend over time; spend by custodian. **Table:** Recent transactions.

#### Requests
- **Table:** Reference, Employee, Amount, Purpose, Needed by, Status. **Actions:** Approve and issue float, Reject, Request information.

#### Floats
- **Table:** Custodian, Float limit, Current balance, Last reconciled, Status. **Actions:** Top up, Adjust limit, Suspend.

#### Reconciliation
- **Table:** Custodian, Period, Opening, Spent, Closing, Variance, Status.
- **Actions:** Approve, Reject, Request missing receipts.

### Garage Invoices
#### Overview
- **Cards:** Pending, Approved, Paid, Total value.
- **Graphs:** Cost over time; cost by vehicle; cost by garage.

#### Pending
- **Table:** Invoice number, Garage, Vehicle, Job reference, Parts total, Labour total, Total, Submitted date, Age.
- **Viewer:** line items for parts and labour, tax, compared with the job record.
- **Actions:** Approve, Dispute, Request changes.

#### Approved
- Awaiting payment. **Action:** Add to payment run.

#### Paid
- **Extra columns:** Paid date, Payment reference.

### Reports
#### Overview
- Report catalogue grouped by category, recent exports, scheduled reports.

#### Expense report
- **Parameters:** Period, Department, Category, Status, Currency. **Preview:** summary cards, graphs, table.
- **Actions:** Export (Excel, PDF), Save report, Schedule.

#### Department spend
- Spend per department over time with category breakdown and comparison to the previous period.

#### Employee spend
- Spend per employee with claims count, average claim and rejection rate.

#### Garage costs
- Cost by vehicle, garage and job type, with parts vs labour split.

#### Export history
- **Table:** Report, Parameters, Requested by, Date, Format, Status, Download (link expires).

### Finance Stats *(group-controlled)*
#### Overview
- **Cards:** Total spend, Average claim, Auto-processed %, Average approval time.
- **Graphs:** Spend trend; claims by status. **Table:** Monthly summary.

#### Trends
- Line and area charts for spend, claim count and approval time with a comparison period. **Table:** monthly figures.

#### Category breakdown
- **Graphs:** donut and stacked bar by category over time. **Table:** Category, Count, Total, Share %, Change.

---

## 3. Company Admin portal

### Dashboard
- **Cards:** Total users, Active users, Pending invites, Enabled modules.
- **Graphs:** Users by department (bar); logins over time (line).
- **Tables:** Recent admin activity; guest access expiring soon.

### Users
#### Overview
- **Cards:** Total, Active, Guests, Pending invites.
- **Graphs:** Users by department; users by group; logins over time.

#### All users
- **Table:** Name, Employee number, Email, Department, Role, Groups, Status (Active, Suspended, Invited), Last sign-in.
- **Filters:** Department, Role, Group, Status.
- **Actions:** View, Edit, Assign groups, Suspend or reactivate, Reset MFA, Remove. Bulk invite or import from a file.
- **User detail tabs:** Profile; **Access** (groups, roles, per-person overrides that allow or deny a feature, the source of each permission, cross-portal links); Activity; Sessions.

#### Invite user
- **Fields:** Name, Email, Employee number, Department, Role, Groups, optional per-person access. **Actions:** Send invite, Import from file.

#### Guests
- **Table:** Name, Email, Guest group, Access starts, Expires, Days left, Status, Invited by.
- **Actions:** Add guest (expiry date required), Extend, End access now.

### Departments
#### Overview
- **Cards:** Departments, Employees, Average size, Unassigned users. **Graph:** employees per department.

#### All departments
- **Table:** Name, Code, Head or approver, Parent, Employees, Created. **Actions:** Edit, Deactivate.

#### Add department
- **Fields:** Name, Code, Head or approver, Parent department, Cost centre.

### Roles and Groups
#### Overview
- **Cards:** Groups, Custom roles, Users without a group, Cross-portal links granted. **Graph:** users per group.

#### Groups
- **Table:** Name, Description, Members, Features granted, Policies, Updated.
- **Group detail tabs:** Members; Features (for example Finance Stats, All Receipts from All Users, Booths and Branches, Garage, IT Assets Registry); Cross-portal links; Policies; Guest settings (access duration, for the Guest group).
- **Actions:** Create, Edit, Manage members, Duplicate, Delete.

#### Custom roles
- **Table:** Name, Description, Permission count, Users.
- **Editor:** permission matrix by module with View, Create, Edit, Delete, Approve and Export.

#### Cross-portal access
- Matrix of groups against portal links. Only groups with a link ticked show that link in the sidebar.

### Policies
#### Overview
- **Cards:** Active policies, Groups with policies, Recently changed, Breaches this month. **Graph:** breaches by policy.

#### Group policies
- **Table:** Group, Limit per claim, Monthly limit, Receipt required above, Allowed categories, Auto-approve up to, Approval chain, Effective from.
- **Action:** Edit policy for a group.

#### Expense policies
- Company-wide rules: categories, receipt thresholds, duplicate detection, approval chain templates, allowed currencies.

### Modules and Features
#### Overview
- Module list with status and usage (active users per module). **Graph:** module usage.

#### Enabled modules
- A card per module: name, status, enabled date, users with access, link to feature access. Modules are enabled by the Super Admin; the Company Admin can **Request a module**.

#### Feature access
- Matrix of features against groups, for example Finance Stats, All Receipts from All Users, Booths and Branches, Garage, IT Assets Registry.

### Company Settings
- **Profile:** Company name, Logo, Address, Contact, Time zone, Currency, Fiscal year start, Employee number format.
- **Security:** Password policy, MFA requirement, Session timeout, Audit log view.
- **Notifications:** Company defaults, sender name, reminder timing (for example approval reminder after a set number of days).

---

## 4. Garage portal

The Garage portal shows only vehicle service and maintenance information. It has no access to company finance, employee requests or general administration, and it never shows live vehicle tracking.

### Jobs
#### Overview
- **Cards:** Open, In progress, Waiting for parts, Completed this month.
- **Graphs:** Jobs over time; jobs by status; average turnaround.
- **Action:** New job (vehicle, reported issue, job type, due date).

#### Open, In progress, Completed
- **Table:** Job number, Vehicle registration, Make and model, Job type (Service, Repair, Inspection, Accident), Description, Opened, Due, Technician, Status, Total cost. Completed adds Completed date and Invoice status.
- **Job detail page:** vehicle details, reported issue, tasks checklist, parts used (name, part number, quantity, unit price), labour (technician, hours, rate), before and after photos, notes, status timeline, invoice link.
- **Actions:** Start job, Add parts, Add labour, Mark waiting for parts, Complete job, Create invoice.

### Vehicles and Service Records
#### Overview
- **Cards:** Vehicles serviced, Due for service, Average cost per job, Vehicles in garage.
- **Graphs:** Services over time; cost per vehicle.

#### All vehicles
- **Table:** Registration, Make, Model, Year, Type, Mileage, Last service, Next service due, Status.

#### Service history
- **Table:** Date, Vehicle, Job number, Service type, Mileage, Work summary, Parts cost, Labour cost, Total, Technician. Vehicle timeline page.

### Parts
#### Overview
- **Cards:** Parts used this month, Total parts cost, Most-used part. **Graphs:** parts cost over time; top parts (bar).

#### Parts replaced
- **Table:** Date, Job number, Vehicle, Part name, Part number, Quantity, Unit price, Total, Supplier.

### Labour
#### Overview
- **Cards:** Hours this month, Labour cost, Average rate, Jobs. **Graphs:** hours over time; hours by technician.

#### Labour charges
- **Table:** Date, Job number, Vehicle, Technician, Task, Hours, Rate, Total.

### Invoices
#### Overview
- **Cards:** Draft, Submitted, Paid, Total value. **Graphs:** invoiced value over time; invoices by status.

#### Draft
- Generated from the job's parts and labour. Lines are editable. **Action:** Submit.

#### Submitted
- The garage sees its own invoice status (Under review, Approved, Disputed) only. **Actions:** Respond to dispute, Resubmit.

#### Paid
- **Columns:** Paid date, Payment reference. **Action:** Download.

---

## 5. Platform Super Admin portal

Kept fully separate from client portals.

### Tenants
#### Overview
- **Cards:** Active tenants, New this month, Trials, Suspended.
- **Graphs:** Tenants over time; tenants by plan.

#### All tenants
- **Table:** Name, Plan, Status, Users, Modules enabled, Created, Last activity.
- **Actions:** View, Edit plan, Enable modules, Suspend or reactivate, Support access (time-limited and logged).
- **Tenant detail tabs:** Overview, Users, Modules, Usage, Billing, Audit.

#### Add tenant
- **Fields:** Company name, Admin name and email, Plan, Modules, Currency, Time zone, Branding. **Action:** Create and send invite.

### Subscriptions
#### Overview
- **Cards:** Monthly recurring revenue, Active subscriptions, Renewals due in 30 days, Overdue. **Graphs:** revenue over time; plan distribution.

#### Plans
- **Table:** Plan, Price, Billing period, Included users, Included modules, Limits, Active tenants. **Actions:** Create, Edit.

#### Billing
- **Table:** Invoice, Tenant, Period, Amount, Status, Due date, Paid date. **Actions:** Resend, Mark paid, Download.

### Modules
#### Overview
- **Cards:** Modules available, Tenants using each. **Graph:** module adoption.

#### Module catalogue
- **Table:** Module (Compliance, Kitchen, Fleet and Garage, IT Assets), Description, Version, Tenants enabled, Status.

#### Enablement per company
- Matrix of tenants against modules with toggles. The Super Admin enables or disables modules per company.

### Platform Monitoring
#### Overview
- **Cards:** Uptime, API response time (95th percentile), Error rate, Active users now.
- **Graphs:** Requests per minute; response time; errors. **Table:** Open alerts.

#### Health
- **Table:** Service (API, Database, OCR service, Job queue, Storage, Maps), Status, Last check, Response time. Incident history.

#### Usage
- **Graphs:** Active users over time. **Table:** Tenant, Active users, Requests, Storage, OCR pages, Maps requests (these drive cost).

#### Errors
- **Table:** Time, Service, Tenant, Error code, Message, Count, Status. **Actions:** Mark resolved, Filter by service.

#### Audit log
- **Table:** Time, Actor, Tenant, Action, Target, IP address, Result. Filters and export. Entries cannot be edited.

### Global Configuration
#### Settings
- Platform name, default currency and time zone, OCR engine and confidence thresholds, Maps settings and quotas, email and SMS providers, file storage limits, security defaults, maintenance banner.

#### Platform roles and groups
- Roles and groups for platform staff, with the same permission matrix as client portals.

### Reports
#### Overview
- Report catalogue and recent exports.

#### Platform reports
- Tenant growth, revenue, usage and module adoption, each with cards, graphs and a table.

#### Export history
- **Table:** Report, Parameters, Requested by, Date, Format, Status, Download.

---

## 6. Optional modules

### Booths and Branches *(Compliance module)*
#### Overview (map and list)
- **Cards:** Locations, Average compliance score, At risk, Non-compliant.
- **Graphs:** Compliance trend; locations by province and type.
- **Map and sidebar:** as in DESIGN.md section 10, with filters for Provincial Manager, Province, Third-Party Partner and Type.
- **Table:** Name, Type, Province, Partner (name or Stand-alone), Provincial Manager(s), Head teller, Tellers, Score, Status, GPS-verified, Last inspection.

#### Add location
- The capture screen in DESIGN.md 11.4: details, tellers, head teller, Provincial Manager, position (picker or coordinates), categorised checklist, live score.

#### Bulk import
- Steps: download template, upload, preview, fix errors inline, confirm.
- **Columns:** Name, Type, Province, Partner status, Partner name, Provincial Manager email, Latitude, Longitude, Head teller, Tellers.

#### Checklists
- **Submissions tab:** Location, Date, Submitted by, Score, Not met count, Status.
- **Templates tab (permitted users):** Template, Location type, Categories, Items, Version, Last edited. **Editor:** categories, items, input type, required, allow N/A.

#### Compliance history
- **Graphs:** score trend per location; province averages. **Table:** all submissions with filters and export.

### Kitchen
#### Overview
- **Cards:** Meals today, Meals this month, Active employees, Average meals per day.
- **Graphs:** Meals per day; meals by department. **Table:** Today's meals.

#### Daily meals
- Date picker (default today), search by name or employee number.
- **Table:** Employee number, Name, Department, Ate (toggle), Time marked, Marked by. Bulk **Mark selected**. Past dates need permission and are audited.

#### Monthly summary
- Grid like the current Excel sheet: employees down the side, days 1 to 31 across, "1" for a meal and blank otherwise, totals per employee and per day.
- **Action:** Download Excel for a chosen period.

#### Downloads
- Choose a period and department, then download Excel. History of previous downloads.

### Fleet
No live GPS tracking and no driver monitoring.

#### Overview
- **Cards:** Vehicles, Due for service, In garage, Service cost this month. **Graphs:** service cost over time; cost by vehicle.

#### Vehicles
- **Table:** Registration, Make and model, Year, Type, Department, Mileage, Status.
- **Add or edit:** Registration, VIN, Make, Model, Year, Fuel type, Department, Purchase date, Insurance expiry, Licence expiry, Documents.

#### Service schedule
- **Table:** Vehicle, Service type, Due date or mileage, Status (Upcoming, Due, Overdue), Garage. Calendar view. **Action:** Book service.

#### Service records
- History from Garage jobs. **Table:** Date, Vehicle, Service type, Mileage, Cost, Garage, Job reference.

### IT Assets
#### Overview
- **Cards:** Total devices, Assigned, In stock, In repair, Warranty expiring within 30 days.
- **Graphs:** Devices by type; devices by status; purchases over time. **Table:** Recent changes.

#### Registry
- **Table:** Asset tag, Device type, Make, Model, Serial number, Status (In stock, Assigned, In repair, Retired, Lost), Assigned to, Location, Purchase date, Purchase cost, Warranty end.
- **Detail:** all device details, specifications, purchase receipt, assignment history.
- **Actions:** Assign, Return, Send for repair, Retire, Print label.

#### Add device
- **Fields:** Device type, Make, Model, Serial number (must be unique), Asset tag (generated), Specifications, Purchase date, Supplier, Cost and currency, Warranty end, Purchase receipt upload, Location, Notes. Bulk import also available.

#### Assignments
- **Table:** Device, Assigned to, Department, Assigned date, Expected return, Acknowledged, Status. **Actions:** Assign, Return, Transfer.

#### Purchase receipts
- **Table:** Receipt, Supplier, Date, Total, Linked devices, OCR confidence. Viewer in the drawer.

---

## 7. Open questions

- Confirm request types, approval chains and the petty cash flow.
- Confirm OCR confidence thresholds and which currencies each company uses.
- Confirm which reports Finance needs first, and the bank payment file format.
- Decide whether employees can report incorrect meal entries and request device returns.
---

## 8. Receipt and OCR intelligence screens

These screens extend the Employee, Finance, Company Admin, Garage and Platform Super Admin portals. They do not create a sixth portal and do not change existing access boundaries.

### 8.1 Employee — Capture receipt
**Purpose:** capture a clear original receipt and submit it for processing.

**Content**
- Camera capture, gallery upload, image upload, PDF upload and permitted batch upload.
- Capture guidance and quality feedback for blur, glare, shadows, rotation, cropping and readability.
- Document preview, page count, file name and upload progress.
- Actions: Retake, Replace, Add page, Remove draft page, Save draft, Submit for OCR.
- Clear notice that the original evidence is preserved.

**States:** Draft, Uploading, Queued, Processing, Needs attention, Failed, Submitted.

### 8.2 Employee — OCR review and correction
**Purpose:** let the employee check and correct extracted data before submitting the expense.

**Layout**
- Desktop: original/processed document preview on one side, extracted fields on the other.
- Mobile: Original and Extracted tabs or stacked panels.
- Page navigation for multi-page documents.
- Field list: merchant, branch, receipt/invoice number, date/time, currency, subtotal, tax, discounts, charges, total and payment method.
- Itemised table: description, quantity, unit, unit price, discount, tax and line total.
- Confidence and source label for each field; highlight missing, low-confidence or conflicting values.
- Allow permitted manual corrections and show machine value versus corrected value.
- Show arithmetic validation and any mismatch.

**Actions:** Edit field, mark unreadable/manual entry, save corrections, return to capture, submit expense.

**Rules:** no editing the original file; no invented values; corrections are versioned; employee correction is not expense approval.

### 8.3 Employee — Batch and PDF processing
**Purpose:** submit multiple receipts or multi-page documents.

**Content**
- Batch list with document name, page count, upload status and processing status.
- Per-document progress and result; aggregate batch progress.
- Partial failure panel with actionable error and retry where permitted.
- Open each document's review screen independently.
- Duplicate candidates are clearly identified without automatically deleting documents.

### 8.4 Finance — OCR exception queue
**Purpose:** focus Finance work on documents needing human review.

**Filters:** date, department, employee, merchant, document type, currency, exception reason, confidence band, duplicate/integrity status and reconciliation status.

**Table columns:** employee, merchant, date, amount/currency, document type, confidence summary, issue count, processing status, assigned reviewer and age.

**Exception groups:** missing fields, low confidence, engine disagreement, arithmetic mismatch, duplicate candidate, integrity alert, unreadable page and failed processing.

**Actions:** Open review, assign reviewer, request employee correction, retry/reprocess, resolve or escalate, subject to permissions.

### 8.5 Finance — Receipt verification workspace
**Purpose:** verify document content and provenance.

**Content**
- Original image/PDF and enhanced preview, page navigation and zoom.
- Extracted fields and itemised lines with field-level confidence.
- Source page/region, OCR engine and model version, raw OCR text access for authorised reviewers.
- Employee corrections and full field history.
- Validation findings, duplicate candidates and integrity alerts.
- Actions: accept field, correct field, request clarification, mark duplicate, resolve alert, reject evidence or escalate.
- Every decision records actor, timestamp and reason where required.

### 8.6 Finance — Financial reconciliation
**Purpose:** compare document values with the linked financial record.

**Content**
- Expected/submitted amount and currency.
- Extracted subtotal, tax, discounts, charges, line sum and grand total.
- Variance amount and currency; calculation explanation.
- Linked expense, petty-cash, garage job/invoice, fuel record or payment reference.
- Status: Matched, Difference found, Partially matched, Awaiting review.
- Actions: match record, correct permitted mapping, request clarification, resolve variance or escalate.

**Rule:** reconciliation never silently changes the source expense, invoice or payment amount.

### 8.7 Finance — Duplicate and integrity review
**Content**
- Candidate document pairs with similarity reason and matching fields.
- Original and candidate previews.
- Receipt number, merchant, date, amount and currency comparison.
- Integrity signals and supporting evidence.
- Review history and linked expenses.
- Actions: Confirm duplicate, Not a duplicate, Resolve alert, Escalate; require reason where appropriate.

**Rule:** signals are not proof of fraud and must use neutral wording.

### 8.8 Finance — OCR Intelligence dashboard
**Cards**
- Documents processed, awaiting review, failed and retried.
- Low-confidence documents and field distribution.
- Duplicate candidates, integrity alerts and unresolved reconciliations.
- Average processing time and employee correction rate.

**Charts**
- Processing volume over time.
- Confidence distribution by field/document type.
- Exception reasons by department and period.
- Engine performance/accuracy and latency by version.
- Verified merchant/item price trends.
- Anomaly signal volume and resolution status.

**Tables**
- Processing exceptions.
- Engine/model comparison.
- Merchant price observations.
- Expense anomaly alerts.
- Reconciliation variances.

**Filters:** date, department, merchant, document type, currency, engine/version and status. All data is tenant-scoped and permission-filtered.

### 8.9 Finance — Merchant Price Intelligence
**Content**
- Merchant and item search.
- Comparable item/unit price history.
- Merchant comparison table and trend chart.
- Currency, unit, sample count, date range and source-record links.
- Verified/provisional data indicator.

**Rules:** retain original descriptions; show normalised descriptions separately; do not use unresolved or low-quality evidence as trusted data; never expose another tenant's data.

### 8.10 Finance — Expense Anomaly Review
**Content**
- Alert reason and the exact values/pattern that triggered it.
- Comparison period and relevant prior records, within the reviewer's permissions.
- Severity/confidence indicator with explanatory text.
- Reviewer status and audit history.

**Actions:** Review, Mark expected, Resolve, Escalate, Add note.

**Rule:** no accusatory language and no automatic finding of fraud.

### 8.11 Company Admin — OCR configuration
**Content**
- Enabled document types and allowed currencies.
- Tenant merchant aliases and branch mappings.
- Configurable review thresholds and processing preferences where exposed by platform policy.
- Retention settings and permitted OCR profiles.
- Usage summary and configuration change history.

**Actions:** Save, restore defaults where permitted, view audit history.

**Restrictions:** company settings cannot change global engine availability, bypass platform security controls or expose other tenants' information.

### 8.12 Garage — Invoice OCR
**Content**
- Upload/capture garage invoice and supporting pages.
- Original document and extracted invoice fields.
- Garage identity, invoice number/date, vehicle/job reference, labour, parts, quantities, unit costs, tax and total.
- Confidence, source page and validation warnings.
- Correct permitted fields and submit invoice for the existing garage workflow.

**Restrictions:** Garage users see only their own authorised jobs and invoices. No access to company Finance dashboards, employee expenses or general administration.

### 8.13 Garage / authorised fuel workflow — Fuel evidence OCR
**Content**
- Fuel receipt image/PDF and original preview.
- Extracted station, transaction date, fuel type, litres/quantity, unit price, total, currency, vehicle reference and odometer reading where present.
- Link to the relevant authorised fuel/expense record.
- Highlight missing or low-confidence odometer and amount fields.
- Actions: Correct permitted field, request retake, submit evidence.

### 8.14 Platform Super Admin — OCR service monitoring
**Content**
- Engine availability and version inventory.
- Service health, queue depth, latency, failures, retries and dead-letter jobs.
- Aggregate tenant usage, processing volume and capacity.
- Benchmark results by engine/model version and document type.
- Configuration rollout and rollback history.
- Alerts for engine outage, backlog, cost/usage thresholds and failed retention tasks.

**Restrictions:** aggregate monitoring by default. Tenant receipt contents are not browsable by default; exceptional support access is time-limited, reason-bound and audited.

### 8.15 Shared processing states and interaction rules
- Status labels: Uploaded, Queued, Processing, Needs your review, Finance review, Completed, Failed, Retry scheduled.
- Batch status includes partial completion and per-document outcomes.
- All fields show confidence/origin when extracted data is displayed.
- All actions are permission checked and audited.
- Original evidence is immutable; derived previews are clearly labelled.
- OCR confidence, validation, reconciliation, duplicate/integrity status and expense approval are separate concepts.
## 9. FINAL — Reference-Based Screen Layout Additions

These additions adapt the supplied Stitch reference to the existing Vantora screen inventory. They refine layout and interaction; they do not remove any previously specified fields, workflows, permissions or OCR requirements.

### 9.1 Employee — My Requests
**Layout order**
1. Page title, short description, refresh/export controls where authorised, and **New Request** primary action.
2. Summary cards: total requests, pending action, approved and total requested/approved value (use the applicable date range).
3. Status tabs: All, Pending Approval, Approved, Rejected and Returned/Action Required.
4. Search and filters: request type, date range, status, department where permitted and amount range.
5. Request table: reference, request type, title/summary, submitted date, amount/currency, status, current approver/action and last updated.
6. Selecting a row opens a detail page or side drawer without losing list filters.

### 9.2 Employee — New Petty Cash Request
**Desktop layout:** two-column workspace.
- **Evidence panel:** receipt upload/capture, image-quality feedback, OCR processing state, original receipt preview and extracted fields with confidence.
- **Request panel:** request title, business justification, amount, currency, expense category, department/cost centre, required-by date, supporting notes and permitted allocation details.
- Include policy guidance and a concise request summary before submission.
- Footer actions: Cancel, Save Draft and Submit for Approval. Show validation errors beside the relevant fields.
- If OCR fails or a field is unreadable, allow authorised manual entry and label it as manually entered. Do not block a valid draft solely because OCR is unavailable.

### 9.3 Employee — Petty Cash Request Detail
**Layout order**
1. Request title/reference, status, submitted date and primary permitted actions.
2. Compact financial summary: requested amount, approved amount, paid amount and currency where applicable.
3. Request information and business justification.
4. Expense/cost allocation and policy checks.
5. Attached receipts and OCR verification panel, including original image and extracted data.
6. Approval timeline with stages, actors/roles, timestamps, decisions and pending action.
7. Comments, return reasons and audit-relevant activity visible according to role permissions.

### 9.4 Finance — Request and Receipt Review
- Use a filterable exception/request queue with summary counts and clear status tabs.
- Opening a record should provide a review workspace with original evidence, extracted fields, confidence/provenance, submitted values, reconciliation differences and approval history.
- Finance actions must be explicit and permission-aware: verify/correct fields, request clarification, approve/reject according to policy, reconcile and process payment where authorised.
- Keep OCR status, duplicate/integrity status, reconciliation status, approval status and payment status distinct.

### 9.5 Map-based location screens — OutletBuddy pattern
For Branches, Booths, compliance visits and location discovery:
- Search/filter toolbar and result count above or within the results panel.
- Interactive map with selectable markers and clustering.
- Synchronised scrollable result cards; selecting either a marker or card selects the same location.
- Selected-location details and relevant actions in the side panel.
- Mobile: map with expandable/draggable result bottom sheet.
- Show loading, no-results, permission-denied, offline and map-service error states. Do not show a user's precise location unless the user has granted the relevant permission and the workflow requires it.

### 9.6 Cross-screen consistency
Apply the same header, navigation, card, filter, table, detail-panel, attachment and approval-timeline patterns to equivalent screens in each portal, but retain portal-specific content and strict access separation. The Garage portal remains limited to assigned jobs, vehicle service records, parts/labour and invoices; it must not inherit Finance or Employee request navigation.

# VANTORA CHANGE REQUEST: MANDATORY DYNAMIC MENU AND GROUP-BASED PERMISSIONS

Update the existing Vantora architecture to make group-based, permission-driven navigation mandatory across BOTH the Web Application and Flutter Mobile Application.

Do not rewrite the existing architecture or remove any existing functionality. Only introduce and integrate the following changes.

### 1. Centralised Permission Management

Implement one central backend permission engine shared by Web and Mobile.

The Company Admin must be able to:
- Create and manage user groups.
- Assign employees to groups.
- Enable or disable modules for each group.
- Configure individual feature permissions.
- Assign View, Create, Edit, Submit, Approve, Verify and Manage permissions where applicable.

### 2. Dynamic Navigation

Both applications must generate their menus dynamically using the authenticated user's effective permissions.

This applies to:
- Web sidebar navigation.
- Mobile bottom navigation.
- Mobile secondary menus.
- Web dropdown menus.
- Dashboard shortcuts.
- Module navigation.

If a user does not have access to a feature, it must not appear anywhere in that user's menu.

Do not show unavailable features as disabled, locked, greyed-out or upgrade-only items. Hide them completely.

### 3. Dynamic Dashboard

Both Web and Mobile dashboards must display only modules, cards, analytics, reports and quick actions that the authenticated user is authorised to access.

### 4. Shared Permission Rules

Use the same permission configuration for both applications.

Calculate effective permissions using:
- Tenant subscription entitlements.
- Company-enabled modules.
- User group membership.
- Group-level feature permissions.
- Individual user permissions and restrictions.
- Role-based restrictions.

Explicit restrictions and tenant-level limitations must take precedence over group permissions.

### 5. Permission Synchronisation

When a Company Admin changes group permissions:
- Both applications must reflect the changes.
- Newly authorised features must become available.
- Revoked features must disappear.
- Restricted routes must no longer be accessible.
- Existing sessions must refresh permissions without retaining revoked access indefinitely.

### 6. Security

Enforce permissions through:
- Backend API authorisation.
- Web route guards.
- Flutter route guards.
- Tenant-level data isolation.

Hiding a menu item is not sufficient security. Direct URL access, deep links, modified local state and unauthorised API requests must not bypass permissions.

### 7. Mandatory Acceptance Tests

Test at least four groups:
- General Employees.
- Finance Team.
- Fleet Managers.
- Compliance Officers.

Verify that each group sees only its authorised features on both Web and Mobile.

Also verify that removing a feature from a group removes it from both applications and prevents direct access.

### Final Instruction

This is a mandatory platform-wide requirement, not an optional feature.

Web and Mobile must operate as two interfaces to the same permission-controlled Vantora platform, using one central permission engine and one Company Admin group configuration.

Preserve all existing Vantora modules, portal separation, branding and functionality.