// Receipts added in the web app or the Vantora Windows app.
//
// Picked files are first kept in this device's outbox (IndexedDB), then sent from there, so closing
// the app never loses them: whatever wasn't sent yet carries on the next time Vantora opens. In the
// Windows app, photos are also read on the PC (Windows' own text reader) before they're sent, like
// the phone app reads its own; the server keeps that reading. In a browser, or for PDFs, the server
// reads the file.
import { enqueue, flush, newKey, outboxItems, update, type OutboxItem } from '@/shared/lib/outbox'

type Bridge = { callHandler: (name: string, ...args: unknown[]) => Promise<unknown> }

const bridge = (): Bridge | null => {
  const b = (window as any).flutter_inappwebview as Bridge | undefined
  return b && navigator.userAgent.includes('VantoraDesktop/') ? b : null
}

/** True inside the Vantora Windows app. */
export const readsOnThisDevice = () => !!bridge()

const READABLE = ['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/tiff', 'image/gif']
const readable = (f: Blob) => READABLE.includes(f.type) && f.size <= 25 * 1024 * 1024

function base64(file: Blob): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => fail(r.error)
    r.readAsDataURL(file)
  })
}

/** The PC's reading of one receipt photo as JSON for the upload's "reading" field, or null. */
export async function readOnThisDevice(file: Blob): Promise<string | null> {
  const b = bridge()
  if (!b || !readable(file)) return null
  try {
    const reading = await b.callHandler('readReceipt', await base64(file))
    return reading && typeof reading === 'object' ? JSON.stringify(reading) : null
  } catch {
    return null
  }
}

const isReceipt = (i: OutboxItem) => i.method === 'POST' && i.path === '/api/receipts' && !!i.form

/** Keeps the picked files (mine, or a colleague's whose receipts I'm adding) on this device, then reads (Windows app) and sends them. */
export async function addReceipts(files: File[], forColleague?: string) {
  const pc = readsOnThisDevice()
  for (const f of files) {
    await enqueue({ key: newKey(), method: 'POST', path: '/api/receipts', form: [...(forColleague ? [{ name: 'for', value: forColleague }] : []), { name: 'file', value: f, filename: f.name }], hold: pc && readable(f), quiet: true })
  }
  await sendWaitingReceipts()
}

let reading = false
/**
 * Reads the photos still held for reading on this PC (also those left when the app was closed
 * mid-way), then sends everything waiting. Outside the Windows app, held photos are released and
 * the server reads them.
 */
export async function sendWaitingReceipts() {
  if (!reading) {
    reading = true
    try {
      for (const it of outboxItems().filter((i) => isReceipt(i) && i.hold)) {
        const file = it.form!.find((p) => p.name === 'file')?.value
        const r = file instanceof Blob ? await readOnThisDevice(file) : null
        const form = (it.form ?? []).filter((p) => p.name !== 'reading')
        if (r) form.push({ name: 'reading', value: r })
        await update({ ...it, form, hold: false })
        void flush() // send each receipt as soon as it's read
      }
    } finally {
      reading = false
    }
  }
  await flush()
}
