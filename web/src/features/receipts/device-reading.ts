// Receipt photos picked in the Vantora Windows app are read on the PC (Windows' own text
// reader), like the phone app reads its own; the reading goes with the upload and the server
// keeps it. In a browser, or for PDFs, the server reads the file instead.

type Bridge = { callHandler: (name: string, ...args: unknown[]) => Promise<unknown> }

const bridge = (): Bridge | null => {
  const b = (window as any).flutter_inappwebview as Bridge | undefined
  return b && navigator.userAgent.includes('VantoraDesktop/') ? b : null
}

/** True inside the Vantora Windows app. */
export const readsOnThisDevice = () => !!bridge()

const READABLE = ['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/tiff', 'image/gif']

function base64(file: Blob): Promise<string> {
  return new Promise((ok, fail) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => fail(r.error)
    r.readAsDataURL(file)
  })
}

/** The PC's reading of one receipt photo as JSON for the upload's "reading" field, or null. */
export async function readOnThisDevice(file: File): Promise<string | null> {
  const b = bridge()
  if (!b || !READABLE.includes(file.type) || file.size > 25 * 1024 * 1024) return null
  try {
    const reading = await b.callHandler('readReceipt', await base64(file))
    return reading && typeof reading === 'object' ? JSON.stringify(reading) : null
  } catch {
    return null
  }
}
