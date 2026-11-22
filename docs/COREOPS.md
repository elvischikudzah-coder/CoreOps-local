# CoreOps — Master Specification

Multi-tenant SaaS for company operations: expenses, petty cash, fleet and garage jobs, canteen meals, branch/booth compliance, and IT assets.
Items marked **(decision pending)** or **(proposed)** are not yet confirmed.

## Document map

| File | Contents |
|---|---|
| `COREOPS.md` (this file) | Master specification: goals, portals, modules, access, security, stack, build stages |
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

The supplied Stitch reference is a visual and interaction reference for the Employee request and petty-cash experience. Adapt its useful patterns to CoreOps; do not reproduce its product branding, exact wording, or every screen literally.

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
- Use CoreOps blue tokens and CoreOps typography. The map pattern is for location-oriented workflows; it should not be forced into ordinary expense, finance or request pages.
