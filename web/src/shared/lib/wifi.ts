// Company Wi-Fi on the desktop app: the app reads the Wi-Fi name (SSID) the PC is on and hands it
// to the page (window.__coWifi). The server checks it against the company's networks and does what
// the admin chose (e.g. request today's lunch, once a day). Browsers can't read the Wi-Fi name, so
// on the plain web nothing happens.
import { api } from '@/shared/lib/api'
import { flush } from '@/shared/lib/outbox'

let last = ''
export function listenForWifi(onDone: (msg: string) => void) {
  const w = window as any
  w.__coWifi = async (ssid: string) => {
    if (!ssid || ssid === last) return
    last = ssid
    try {
      const r = await api<any>('/api/wifi/here', { body: { ssid } })
      if (!r?.company) return
      if (r.sync) flush()
      for (const m of r.done ?? []) onDone(m)
    } catch { last = '' }
  }
  return () => { delete w.__coWifi }
}
