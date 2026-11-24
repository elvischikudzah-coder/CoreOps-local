# My Vehicle (Employee portal) — design notes

Status: **implemented.** Employee: `/e/my-vehicle` (overview, report an issue, my reports). Fleet Manager: vehicle page `/e/fleet/vehicles/{id}`, `/e/fleet/issues`, `/e/fleet/mileage`. Garage job form records odometer, work done, parts and recommendations. Reminders (service due, document expiry) run every 6 hours.

## Reuse
- `vehicles` (fleet register) — extended, not duplicated: colour, VIN, fuel, engine, service intervals, last service, insurance / licence / inspection expiry, photo, fleet contact, employee visibility settings.
- `garage_jobs` — the service history. Extended with mileage at service, work summary, parts replaced, recommendations and "visible to the driver".
- Permissions: new employee feature `emp.vehicle` granted **automatically** while a person has a vehicle assigned (no group change needed); revoked when the last vehicle is unassigned. Fleet Managers keep `ops.fleet`.
- Notifications: new shared in-app notification centre (bell) + email + live updates.

## New tables
`vehicle_assignments` (history), `vehicle_mileage_logs`, `vehicle_issues`, `vehicle_issue_updates`, `vehicle_documents`, `notifications`.

## Service status
Due by **whichever comes first** of the mileage and date intervals: Up to date · Due soon (≤ 1,000 km or ≤ 30 days) · Due · Overdue. Estimated dates are labelled *estimate* and are computed from the recorded mileage history only; nothing is invented.

## Privacy
Employees see only their own assigned vehicles (server-checked). Costs, invoices, garage prices and internal comments are hidden unless the Fleet Manager turns them on per vehicle.

## Rules as built
- Mileage: never lower than the last accepted reading; more than 800 km a day or 20,000 km at once → held for the Fleet Manager (odometer unchanged until accepted). Readings older than 31 days or in the future are refused.
- Issue statuses: Submitted · Under review · Scheduled · In repair · Resolved · Closed · Rejected. Fleet can open a garage job from a report. Internal notes never reach the driver.
- Visibility per vehicle: service history (on), documents (on, per document too), costs (off).
