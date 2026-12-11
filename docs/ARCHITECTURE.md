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
