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
