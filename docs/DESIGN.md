# CoreOps — DESIGN.md

Unified design system and master UI prompt for all CoreOps portals (web) and the mobile app.
Items marked **(proposed)** are suggested defaults to confirm against the Google Stitch screens. Everything else comes from the project brief. Functional requirements live in `COREOPS.md`.

## 1. Project overview

CoreOps is a professional multi-tenant SaaS operations platform covering:
- Employee requests, expenses, petty cash and receipts
- Finance and financial reporting
- Garage repair and maintenance, fleet service records
- Compliance (branches, booths, lite branches), canteen, IT assets (optional modules)
- Company administration and platform super administration

The design must be modern, professional, clean, spacious, trustworthy and consistent across all portals and devices. CoreOps is one visual ecosystem: no competing palettes, inconsistent icon styles, unrelated layouts or different branding between modules.

## 2. Design references

- **CarePlus Healthcare SaaS:** clean layouts, spacious interfaces, modern typography, balanced cards, professional dashboard composition, minimal clutter.
- **OutletBuddy Interactive Map:** map interaction patterns, map-to-sidebar composition, search/filter toolbar, marker selection, result cards, and a synchronised map/list experience.

Do not copy their branding or colour schemes. CoreOps has its own identity, defined by the blue system below.

## 3. Colour system

CoreOps uses a **blue-based design system**. All portals share the same tokens.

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
- **No orange anywhere** as a CoreOps brand colour.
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
1. **Header:** CoreOps logo and the portal name. For users with access to more than one portal, a switcher below it (cross-portal links, shown only when their group grants them).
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

CarePlus defines the clean, spacious aesthetic. OutletBuddy defines the interactive map experience. The CoreOps blue system defines the brand. All portals, dashboards, forms, tables, maps and mobile interfaces follow these same rules, so the product looks and feels like one professionally designed enterprise SaaS platform.

## 16. Open items

- Confirm proposed sizes, radius and sidebar style against the Stitch screens.
- Confirm the exact OutletBuddy layout details (I could not view the shot; section 10 follows the written brief).
- Confirm that ETA and navigation use the viewer's position only and are never stored.
- Dark mode is out of scope for v1 **(proposed)**.
---

## 17. OCR and receipt intelligence design

The receipt experience must feel like a guided, trustworthy review process rather than a technical OCR console. It uses the existing CoreOps blue design system, Inter typography, shared components and portal permissions. No orange brand colour is introduced.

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

The supplied Stitch screenshot is a collage of request-list, new petty-cash request, request-detail, receipt/OCR and approval views. Treat it as a layout reference for these CoreOps workflows. The uploaded images show the same composition twice; they do not establish additional independent screens.

### 19.1 Shared application shell
- Desktop: persistent left navigation, compact organisation/product header and a clear content canvas. The active navigation item uses a strong CoreOps-blue highlight; inactive items remain quiet and legible.
- Keep navigation labels and grouping consistent across portals, while showing only destinations the signed-in role is allowed to access.
- Use a restrained page header with breadcrumb/context, title, short supporting description and one visually dominant primary action.
- Maintain a calm blue-and-white surface system with subtle blue-tinted panels, thin neutral borders and restrained shadows. Do not copy the reference's brand, logo, exact labels or colour values.
- Keep CoreOps blue as the only primary brand direction. Do not introduce orange. Semantic warning/error colours may still be used where necessary and must always have text labels.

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

### 19.6 Dribbble OutletBuddy interaction applied to CoreOps
- Retain the previously specified OutletBuddy-inspired map-to-list experience for Branches, Booths and compliance/location workflows: map with a synchronised results panel, prominent search and filters, result count, selectable markers, selected-result details and contextual actions.
- On mobile, turn the result panel into a draggable bottom sheet over the map.
- Selecting a map marker and selecting its result card must remain synchronised. Filtering and map movement should update the visible results and count.
- Use the CoreOps blue palette, existing semantic status tokens and Lucide icon style. Do not copy OutletBuddy branding or force its map layout onto finance/request pages.

### 19.7 Responsive and accessibility rules
- Desktop is optimised for efficient side-by-side review and multi-column data entry; tablet may reduce columns; mobile uses stacked sections and touch-friendly controls.
- Preserve keyboard navigation, visible focus, WCAG AA contrast, readable table alternatives and text labels for every status or confidence state.
- Keep dense information scannable through section headings, spacing and alignment rather than excessive borders, colours or decorative cards.
