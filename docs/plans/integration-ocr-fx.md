# Plan — Module Integration, OCR & Document Intelligence, Historical Exchange Rates

Status: **assessment and plan — awaiting go-ahead.** No sales / marketing / booth-collection features.

## 1. What exists today (inspected)

| Brief area | Today | Gap |
|---|---|---|
| OCR engine | Local **Tesseract** (+ Poppler for PDFs) in `routes/receipts` — multi-PSM reading, page segmentation (XY-cut) for many receipts per page, crops, background queue, retry | Provider interface (Tesseract now; PaddleOCR later) and use from Garage, Kitchen, Fleet, IT documents — today it serves Employee and Finance only |
| Six receipt fields | Business name, receipt number, date, time, currency, total **already extracted** (`ocr_receipts`), with confidence, notes, review, confirm, crop view | Per-field confidence and "uncertain" flags; an unmarked currency is already left empty (never assumed USD) — keep that; flag it for review; record original OCR value vs. correction per field |
| Image processing | Grey, threshold and scaling for OCR; crops per receipt; originals kept | Stored **enhanced copy** (deskew / rotation, perspective correction, shadow removal, contrast) separate from the original; side-by-side compare |
| Verification UI | Finance review by person, locks, gallery compare, manual entry | Marks for auto / corrected / manual per field; "unreadable"; employee-side verification after upload |
| Chronological gallery | Receipts listed by upload date mostly | Register ordered by **transaction date + time**, newest/oldest toggle, filters (date, business, number, currency, status), same order on web and app |
| Duplicates | File hash duplicates flagged | Field-based rules (business + number + date; number + total; business + date + currency + amount) as **warnings** with a resolve workflow |
| Exchange rates | None (amounts kept in original currency) | Provider-based rate service, historical rates, conversions stored with the receipt |
| Mobile | New CoreOps app: camera capture, guide frame, blur / light rejection, on-device reading offline, sync | Gallery upload, rotate / crop before submit, field review on the phone, conversion display |
| Integration | Notification centre, live updates, audit log, permission engine shared by all modules; My Vehicle ↔ Fleet ↔ Garage jobs; MDM ↔ IT assets ↔ employees | Shared approval / workflow engine, document store, global search across modules, internal events with retries; Garage ↔ Finance per vehicle; Kitchen ↔ procurement ↔ Finance |

## 2. Historical ZiG exchange rates — sources (checked)

- **Official:** the Reserve Bank of Zimbabwe publishes daily interbank rates on its website. I found no official API or bulk historical download.
- **Third party:** AllRatesToday republishes RBZ rates from 8 April 2024, but its history and exports are paid, and its own pages show inconsistent figures — not reliable enough for accounting without checking against RBZ.
- Market series (e.g. Trading Economics USD/ZiG) are **not** the official rate.

**Proposal:** provider architecture with, in order of trust:
1. **RBZ rates entered or imported by Finance** (CSV / paste of the RBZ daily table) — status *Verified* after a second Finance person approves.
2. Optional automatic provider, switched on only after you choose a source and we've checked its history against RBZ for a sample of dates.
3. Never today's rate for a past date; missing rate → conversion *Pending* and Finance is notified; recalculated when the rate arrives.

Conversion: `USD = ZiG ÷ (ZiG per USD)`, `ZiG = USD × (ZiG per USD)`; integer / decimal arithmetic, rounded half-up to cents; the rate, its date, source and status stored with each receipt. Old rates are never overwritten — corrections create a new version with audit.

## 3. New data (additive)

`documents` (original + enhanced file keys, hash, module and source record, retention), `ocr_jobs`, `ocr_fields` (field, OCR value, confidence, corrected value, corrected by/at, origin auto / corrected / manual), `duplicate_flags` (rule, other receipt, status, resolved by), `exchange_rates` (base, quote, rate, effective date, source, retrieved at, status, entered / approved by, supersedes), `receipt_conversions`, `workflow_events` (outbox for cross-module events with retry and idempotency key).

## 4. Phases

1. ✅ Assessment (this document).
2. Shared services: approval engine, document store, event outbox, global search extension (receipts by number / business, suppliers, jobs, assets).
3. OCR: provider interface, enhanced image, per-field confidence and corrections, verification UI (web + app), chronological register, duplicate rules.
4. Exchange rates: tables, Finance rate entry / import / approval, conversions on receipts, reports in original + reporting currency.
5–9. Employee ↔ Finance, Garage ↔ Fleet ↔ Finance, Kitchen ↔ Procurement ↔ Finance, Company Admin configuration, IT / MDM ↔ Finance (asset cost) — shared with the Finance plan phases.
10. Testing, including **real Android phone** testing.

## 5. Decisions needed from you

1. **Rate source:** RBZ rates entered/imported by Finance with second-person approval (recommended) — or a paid provider you choose?
2. **Real-phone testing on your Wi-Fi:** CoreOps must listen on the PC's network address (not just this computer). That's a change to how the server is exposed on your network, so I need your explicit OK (and Windows Firewall will ask to allow the port on *Private* networks). I'll keep sign-in required for everything, as now.
3. PaddleOCR as a second engine (larger install, often better on faded thermal receipts) — add now or later?
