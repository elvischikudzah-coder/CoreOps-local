// Offline use of the whole app (web and the desktop app): the service worker keeps the app and the
// data last seen; the outbox keeps changes made offline. Saved data belongs to the person signed in
// and is removed when they sign out or someone else signs in on this device.
import { clearOutbox, setOutboxUser, startOutbox } from '@/shared/lib/outbox'
import { sendWaitingReceipts } from '@/features/receipts/device-reading'

const DATA_CACHES = ['co-data-v1', 'co-files-v1']
const USER_KEY = 'co-offline-user'

export function registerAppWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* not a secure context (plain http on a LAN address) */ })
  startOutbox()
}

/** The session ended (signed out elsewhere, expired, or the data was reset): drop saved copies.
 *  Changes still waiting to be sent are kept for when the same person signs in again. */
export async function clearData() {
  try { await Promise.all(DATA_CACHES.map((c) => caches.delete(c))) } catch { /* no Cache Storage */ }
}

/** Main pages fetched once after sign-in, so they open offline even if not visited yet. */
const WARM = ['/api/home', '/api/receipts', '/api/expenses', '/api/requests', '/api/options', '/api/profile', '/api/notifications',
  '/api/meals/orders', '/api/my-vehicle', '/api/compliance/locations', '/api/compliance/template', '/api/requests/approvers', '/api/config/maps']

/** Called once the signed-in person is known. */
export async function offlineFor(userId: string) {
  let last: string | null = null
  try { last = localStorage.getItem(USER_KEY) } catch { /* storage blocked */ }
  if (last && last !== userId) await clearData() // someone else used this browser before
  try { localStorage.setItem(USER_KEY, userId) } catch { /* storage blocked */ }
  setOutboxUser(userId)
  // Receipts added before the app was closed carry on: read (Windows app) and sent.
  void sendWaitingReceipts()
  if (navigator.onLine) setTimeout(() => WARM.forEach((u) => fetch(u, { credentials: 'same-origin' }).catch(() => {})), 4000)
}

/** Signing out: nothing of this person's stays in the browser. */
export async function forgetOffline() {
  await Promise.all([clearData(), clearOutbox()])
  try { localStorage.removeItem(USER_KEY) } catch { /* storage blocked */ }
}
