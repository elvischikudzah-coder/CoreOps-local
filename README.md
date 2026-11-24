# CoreOps — local PC build (web)

The CoreOps web platform, built to run **on one computer only**. It is not set up for production or for other people on your network. The mobile app comes later and will use the same API and the same permission engine.

- **Backend:** Rust (Axum) — one program that serves both sites
- **Database:** SQLite file (`backend/data/coreops.db`), created on first start
- **Web:** React + TypeScript + Tailwind, CoreOps blue design tokens, Inter, Lucide icons
- **Email:** captured in a local inbox (optional real SMTP in `.env`)

---

## 1. Run it on Windows

**One-time setup**

1. Install **Rust** from <https://rustup.rs>. When it asks, let it install the *Visual Studio C++ Build Tools* (Rust needs them on Windows).
2. *(Only if you'll change the web app)* Install **Node.js LTS** from <https://nodejs.org>. The web app is already built in `web/dist`, so you don't need Node just to run CoreOps.

**Start**

Double-click **`start.bat`**. The first start compiles CoreOps (a few minutes); later starts take seconds. Two browser tabs open:

| What | Address | Who |
|---|---|---|
| Company app | <http://localhost:8080> | Employees, Finance, Company Admins, Garage |
| Operator console | <http://localhost:8090> | Platform Super Admin only |
| Local email inbox | <http://localhost:8090/mailbox> | You, to open password links |

Stop with **Ctrl + C** in the black window. macOS/Linux: run `./start.sh`.

---

## 2. Sign-in and passwords

- Everyone signs in with their **company email** (it must match the company's domain, e.g. `@demo.co.zw`).
- New users have **no password**. When an admin creates them, CoreOps emails a **single-use link (valid 24 hours)** and the user chooses their own password.
- Anyone can use **“Get a password link”** on the sign-in page if they forgot their password or never set one.
- A **Company Admin** (for their users) or the **Super Admin** (for Company Admins) can instead:
  - **Email a password link**, or
  - **Set a temporary password** — the user must change it the first time they sign in.
- Passwords need 10+ characters with letters and numbers. 5 wrong attempts lock the account for 15 minutes. Setting a new password signs out other sessions.

**Email on your PC:** CoreOps doesn't send real email by default. Every message (invitations, reset links) appears in the **local inbox** at <http://localhost:8090/mailbox>, with an *Open link* button. To send real email, fill in `SMTP_*` in `backend/.env` (for Gmail, use an *app password*); messages still appear in the local inbox too.

---

## 3. First start: Super Admin

The first time it starts, CoreOps creates the Super Admin `superadmin@coreops.local` (change `SUPERADMIN_EMAIL` in `.env` *before* the first start to use your own) and emails them a set-password link. Open the **local inbox**, click the link, choose a password, then sign in at <http://localhost:8090>.

From the operator console you can add companies, switch optional modules on/off per company, manage each company's admins, see platform health and the platform-wide audit log.

## 4. Demo data

With `SEED_DEMO=true` (default), an empty database is filled with two companies. Demo password for every demo user: **`CoreOps2026!`**

| Email | Role / groups | What they see |
|---|---|---|
| `admin@demo.co.zw` | Company Admin | Company Admin site + Employee portal |
| `tariro@demo.co.zw` | General Employees | Employee portal only |
| `finance@demo.co.zw` | Finance Team | Finance portal (+ Employee) |
| `fleet@demo.co.zw` | Fleet Managers | Employee portal + Fleet |
| `compliance@demo.co.zw` | Compliance Officers | Booths and Branches (Provincial Manager, Manicaland) |
| `compliance2@demo.co.zw` | Compliance Officers | Booths and Branches (Harare) |
| `kitchen@demo.co.zw` | Kitchen Staff | Kitchen only |
| `garage@demo.co.zw` | Garage | Garage portal only |
| `it@demo.co.zw` | IT Asset Managers | IT Assets |
| `auditor@demo.co.zw` | Guests | Time-limited access (14 days) |
| `new.starter@demo.co.zw` | — | Has **no password yet**: use the invite in the local inbox |
| `admin@acme.co.zw`, `worker@acme.co.zw` | second company | Used to prove tenant isolation |

To start over, stop CoreOps and delete the `backend/data` folder.

---

## 5. How access is protected

- **Super Admin is a separate site.** It runs on its own port (8090) with its own login, users table and session cookie. The company app (8080) contains **no** Super Admin code or routes — calling them returns *Not found*.
- **Company Admin site.** Only users with the *Company Admin* role get it. It can't be granted through groups or cross-portal links. For everyone else the admin API answers *Not found*, the pages are not in their menu, and the admin code is never downloaded to their browser.
- **One permission engine** on the server computes each person's effective access from: company modules (set by Super Admin) → group features → cross-portal links → per-person allow/deny (deny wins) → role limits (Garage users only ever get Garage). The menu, dashboards, route guards and every API call use the same result.
- **Changes apply live.** The browser re-checks permissions every 20 seconds and on focus; removed features disappear from the menu and their pages stop opening, without signing out. The API refuses them immediately.
- **Tenant isolation.** Every query is scoped to the signed-in user's company. (SQLite has no row-level security, so isolation is enforced in the API layer here; the production design uses Postgres RLS.)
- **Other:** Argon2 password hashing; random session tokens stored only as hashes; HttpOnly + SameSite=Strict cookies; security headers (CSP, no framing); both ports bound to `127.0.0.1`; append-only audit log (edits/deletes blocked in the database).

## 6. What's in this build

| Area | Included |
|---|---|
| Employee | Home, Expenses (new with live policy check, lists by status, detail with timeline), Receipts (upload JPEG/PNG/PDF, duplicate detection by file hash), **Receipt scanner (OCR)**, Requests, Petty Cash, Meals, My Assets, Profile & password |
| Finance | Exception-first dashboard, OCR results from all users, exceptions queue with approve/reject + notes, all expenses, by department/employee, receipts, payments (mark paid), petty cash approvals, garage invoices, Excel expense report, Finance Stats |
| Company Admin | Dashboard, **Module access** (add/remove people per small module), users (invite / email link / temp password / suspend / edit), guests with expiry, departments, groups with feature × action matrix, cross-portal links, members and expense policy, per-person allow/deny, modules, audit log, settings |
| Garage | Jobs (open → in progress → completed), parts/labour totals, invoices submitted to Finance |
| Booths and Branches | Split into small modules (Locations map, Add locations, Edit locations, Inspections), **Demographic heat map** of Zimbabwe, map + synced result list with filters, location capture (details, tellers + head teller, multiple Provincial Managers, pin / coordinates / device GPS, 21-item categorised checklist, live score), location detail, inspection history |
| Kitchen | Daily marking with search, monthly grid like the old Excel sheet, Excel download for any period |
| Fleet, IT Assets | Vehicles, service records; asset registry, add device, assign/return |
| Super Admin | Companies, modules per company, company admins, platform staff, monitoring, audit log |

**Not in this local build (planned):** Google Maps 3D/Street View/traffic ETA (*Navigate* opens Google Maps), bank payment files, real-time WebSocket push, the mobile app.

## 6a. Module access, maps and the receipt scanner

**Module access (Company Admin → Module access).** Every feature is a small module: *Locations map*, *Add locations*, *Edit locations*, *Inspections and checklists*, *Demographic heat map*, *Receipt scanner*, and so on. Open a module and add the people who should use it — no group needed. If someone has the module through a group and you remove them, CoreOps blocks that one module for that one person (their other group access stays). Changes apply within seconds. Under the hood these are per-person allow/deny entries in the same permission engine; the old *Booths and Branches* group grant still works and now means "all four location modules".

**Maps.** Set `GOOGLE_MAPS_API_KEY` in `backend/.env` to use Google Maps (custom *Daylight* and *Midnight* styles) for every map. Without a key, maps fall back to OpenStreetMap, re-coloured to match. If Google rejects the key, the page switches to the fallback by itself. Restrict the key to `http://localhost:8080/*` in Google Cloud.

**Demographic heat map (`/e/heatmap`).** Four heat layers over Zimbabwe: *Population* (ZimStat 2022 census provincial totals plus approximate town populations), *Our locations*, *Compliance risk* and *Coverage gap* (people per location by province). Province ranking, fly-to, town labels, and your locations as compliance-coloured dots. The heat is drawn by CoreOps itself (Google's own HeatmapLayer is deprecated).

**Receipt scanner (`/e/ocr`).** Upload photos (JPEG/PNG/WebP/TIFF) or PDFs up to 20 MB. One file can contain many receipts — a multi-page PDF, or several receipts side by side / stacked on one page — and each is returned separately with **shop name, date, time, total, amount tendered and change given** (marked *Printed*, or *Calculated* when only tendered and total appear), plus payment method, receipt number, line items, a confidence level and the raw OCR text. Correct anything, confirm it, and download everything as Excel. Finance sees all scans under *OCR results*.
It runs **entirely on this PC** with [Tesseract OCR](https://github.com/tesseract-ocr/tesseract); PDFs are turned into page images with Poppler's `pdftoppm`. One-time install on Windows:

```
winget install UB-Mannheim.TesseractOCR
winget install oschwartz10612.Poppler
```

CoreOps finds both on start (the console prints `Receipt scanner: tesseract v5…`). If they are elsewhere, set `TESSERACT_PATH` / `PDFTOPPM_PATH` in `backend/.env`. How it reads: Tesseract gives every word with its position; CoreOps cuts the page into receipts at empty bands and gutters, rebuilds each line, joins receipts that continue onto the next page, and applies rules for Zimbabwean till slips (day-first dates, TOTAL vs SUBTOTAL/VAT, CASH/TENDERED/ECOCASH/SWIPE, CHANGE, USD/ZWG/ZAR). Clear, flat, well-lit photos work best; check low-confidence receipts by hand.

> Existing databases keep their current access. To give people the new modules, use *Module access*. A fresh demo database (delete `backend/data`) gives the heat map to `admin@` and `compliance@`, and the scanner to `admin@`, `tariro@` and the Finance Team.

## 7. For developers

```
coreops/
├─ backend/                         Rust (Axum + SQLx/SQLite)
│  ├─ migrations/                   001_init … 005_profiles (run on every start; idempotent)
│  └─ src/
│     ├─ main.rs                    Two servers (company app :8080, console :8090), routers, CSP
│     ├─ infra/                     state · db · error · util · audit · mail · seed · realtime
│     ├─ security/                  auth (sessions, passwords) · perms (permission engine + menus)
│     ├─ routes/                    HTTP endpoints, one folder per area
│     │  ├─ account/                me · profile (pictures, devices, appearance) · search · stats
│     │  ├─ admin/                  users, departments (+ heads), groups, policies, module access
│     │  ├─ employee/               expenses, receipts, requests, petty cash, meals, assets
│     │  ├─ finance/                dashboard, approvals, payments · department_dashboard (budgets)
│     │  ├─ operations/             booths & branches, compliance, kitchen, fleet, IT, maps
│     │  ├─ platform/               operator console: companies, their admins, staff, audit
│     │  └─ receipts/               ocr (uploads, queue, Tesseract) · reader (layout + field rules,
│     │                             unit-tested) · review (Finance receipt review + locks)
│     └─ tests.rs                   acceptance tests (access, isolation, passwords, …)
├─ web/                             React + TypeScript (two separate builds)
│  └─ src/
│     ├─ app/                       company app: main · routes · session · layout/Shell (top bar + rail)
│     ├─ console/                   operator console (Super Admin)
│     ├─ features/                  pages, one folder per area
│     │  ├─ admin/  employee/  finance/  garage/  operations/  receipts/  settings/
│     │  └─ common/                 shared page pieces (receipt preview, drawers), Not found
│     └─ shared/
│        ├─ components/             ui (cards, tables + filters), charts, avatar, user-table, auth pages
│        ├─ lib/                    api · format · theme (dark/light, appearance) · realtime · maps · icons
│        └─ styles/                 design tokens (CSS variables per theme) and global styles
└─ docs/                            COREOPS.md · ARCHITECTURE.md · DESIGN.md · SCREENS.md
```

### Live updates (no polling)

Pages don't ask the server for data on a timer. Each signed-in tab keeps one WebSocket
(`/api/live`; the console uses `/api/console/live`). When something changes, the server sends a small
notice — `{"type":"changed","areas":["expenses"]}` — to the tabs of that company only, and those tabs
refetch just the data they show (through the normal API, with their own permissions). Notices carry
no data. Changes made through the API announce themselves automatically (`infra/realtime.rs`,
`announce` middleware); background work such as the receipt scanner and the local inbox call
`realtime::publish`. Several changes close together are sent as one notice. If the connection drops,
the browser reconnects with a growing delay (1 s → 30 s) and refreshes once.

- **Tests:** `cd backend && cargo test` — includes the mandatory acceptance tests (General Employees, Finance Team, Fleet Managers, Compliance Officers see only their features; removing a feature from a group removes it from the menu and blocks the API), tenant isolation, hidden admin/console, password links, temporary passwords, guest expiry and lockout.
- **Web dev with hot reload:** run the backend, then `cd web && npm run dev` (company app on <http://localhost:5173>) or `npm run dev:console` (console on 5174). Rebuild with `npm run build`.
