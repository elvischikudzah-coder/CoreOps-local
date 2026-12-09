// Pages shown inside the Vantora phone app (modules without a native screen): the app opens them
// with ?app=1&theme=light|dark. Then only the page itself is drawn — no sidebar, top bar or
// breadcrumbs (the app has its own header) — in the app's type and colours, light or dark as the
// phone is. Kept for the whole visit, as links inside the page drop the query.
import { setTheme } from '@/shared/lib/theme'

function detect(): boolean {
  try {
    const q = new URLSearchParams(location.search)
    if (q.get('app') === '1') {
      sessionStorage.setItem('co.embed', '1')
      const t = q.get('theme')
      if (t === 'dark' || t === 'light') sessionStorage.setItem('co.embed.theme', t)
    }
    return sessionStorage.getItem('co.embed') === '1'
  } catch { return false }
}

export const EMBED = typeof window !== 'undefined' && detect()

if (EMBED) {
  document.documentElement.dataset.embed = 'app'
  try { const t = sessionStorage.getItem('co.embed.theme'); if (t === 'dark' || t === 'light') setTheme(t) } catch { /* storage blocked */ }
}
