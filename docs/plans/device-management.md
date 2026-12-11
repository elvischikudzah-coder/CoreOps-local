# Device Management — Vantora' own MDM (part of IT Asset Management)

Status: **Phase 1 implemented** — server, web screens and the Vantora Device app (Android). Decision (owner): build our own MDM; no Google EMM API or third-party MDM. Location is collected **only after a phone is reported lost and IT starts tracking it**.

## 1. How it works

| Piece | What it is |
|---|---|
| **Vantora Device** (Android app, `mdm-android/`) | Our own device policy app. Installed as the phone's **Device Owner** — Android's built-in, supported mechanism for company-owned phones (the same one commercial MDMs use). It can't be uninstalled while the phone is managed, applies the company policy, checks in with Vantora, and carries out commands. |
| **Vantora server** | Device register (linked to IT assets), enrollment codes, check-ins, commands, lost reports, location (lost devices only), timeline and audit. |
| **Web** | IT Assets → Devices (register, device page, lost devices, enrollment QR). Employees: My Assets → *Report lost*. |

No Google account, Firebase or vendor portal is needed.

## 2. Enrolling a phone (company-owned, factory-new or wiped)

1. IT opens **IT Assets → Enroll a phone** and shows the QR code.
2. On the phone's first welcome screen, tap 6 times → scan the QR. Android downloads Vantora Device from our server, makes it Device Owner and opens it. The employee sees Android's own "This device belongs to your organisation" notice.
3. The app enrolls with the code in the QR, sending the serial number and IMEI. Vantora matches them to the IT asset; unknown phones wait for IT to verify them.
4. Testing / existing phones without accounts: `adb shell dpm set-device-owner co.vantora.device/.AdminReceiver`, then enter the server and code in the app.

## 3. Lost phones — tracking only on report

1. The employee (My Assets) or IT reports the phone lost. **Nothing is tracked yet**; IT is notified.
2. IT opens the report and presses **Start tracking** (needs `ops.devices.track`; reason required; audited).
3. At its next check-in the phone turns on location, locks, shows the company's lost-phone message on the lock screen, and reports its position every minute. A permanent notification says the phone is in lost mode — tracking is never hidden.
4. IT sees the position and trail on a map, battery and last contact, and can **ring**, **lock**, change the **lock-screen message**, or **wipe** (separate permission + typed confirmation).
5. **Found** or **Not recovered** ends tracking: the phone stops sending location. Location history is deleted automatically after the retention period (default 30 days).

Outside lost mode the phone sends only status (battery, Android and app version, last contact) — no location.

## 4. Honest limits

- **Command speed.** Without Google push (Firebase), the phone learns about commands at its check-in: every 15 minutes, longer when Android is saving battery. Lost mode then reports every minute. Firebase push can be added later for near-instant commands.
- **Factory reset.** The policy blocks *Settings → Reset*. A reset from the hardware recovery menu still erases the phone, and our app with it. Bringing the app back automatically after that needs **Android zero-touch** (free; your reseller registers the phones) or **Samsung Knox Mobile Enrollment** (free; Samsung phones) pointing at our app's download link. Without those, IT re-enrolls with the QR; Vantora recognises the serial/IMEI, records *reset detected*, and keeps the asset and assignment.
- **Reaching the server.** Phones must reach Vantora over the network. This PC build listens only on this computer; for real phones Vantora needs hosting (or LAN/VPN) with HTTPS. The Android emulator reaches it at `http://10.0.2.2:8080` for testing.
- Only **company-owned** phones that are properly enrolled as Device Owner are managed. Personal phones are not supported.

## 5. Data (additive, tenant-scoped)

`devices` (1 per enrolled phone, linked to `it_assets`), `device_enrollment_codes` (hashed), `device_enrollments` (history, resets), `device_commands`, `device_locations` (lost mode only), `device_lost_reports`, `device_events` (timeline), `device_settings`. Device tokens and enrollment codes are stored as SHA-256 hashes only. Sensitive actions also go to `audit_log`.

## 6. Permissions (module `it_assets`)

`ops.devices` (view; manage = enroll, verify, commands), `ops.devices_track` (view lost reports and locations; manage = start/stop tracking, ring, lock, message), `ops.devices_wipe` (manage). Employees report their own phones lost through `emp.assets`. All checked on the server.

## 7. Phases

1. **Done:** app (Device Owner, policy, check-in, lost mode, commands), enrollment QR, register, lost workflow, map, commands, timeline, retention.
2. Firebase push (optional), policy editor (password rules, camera, USB), app allow-list.
3. Zero-touch / Knox configuration guide and automated re-enrollment matching report.
4. Reports and exports.
