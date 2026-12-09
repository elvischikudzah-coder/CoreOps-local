// Light / dark theme. Light (the glass design) is the default; "system" follows the device.
// The choice is remembered on this browser (and on the account via Settings → Appearance).
// Importing this module applies the saved theme and appearance before the first render.
import { useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'
export type ThemeMode = Theme | 'system'
const KEY = 'co.theme'
const listeners = new Set<() => void>()
const sysDark = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches

export function getMode(): ThemeMode {
  try { const t = localStorage.getItem(KEY); if (t === 'light' || t === 'dark' || t === 'system') return t } catch { /* private mode */ }
  return 'light'
}

/** The theme in effect (system resolved). */
export function getTheme(): Theme {
  const m = getMode()
  return m === 'system' ? (sysDark() ? 'dark' : 'light') : m
}

function apply(t: Theme) {
  const root = document.documentElement
  root.dataset.theme = t
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) { meta = document.createElement('meta'); meta.name = 'theme-color'; document.head.appendChild(meta) }
  meta.content = t === 'dark' ? '#121826' : '#F2F4F7'
  applyAppearance()
}

export function setTheme(t: ThemeMode) {
  const root = document.documentElement
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || root.classList.contains('co-reduce-motion')
  try { localStorage.setItem(KEY, t) } catch { /* private mode */ }
  const swap = () => { apply(getTheme()); listeners.forEach((l) => l()) }
  if (reduce) { swap(); return }
  // Smooth change: the whole page (backdrop gradient, glass, text) cross-fades to the new theme.
  const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown }
  if (doc.startViewTransition) { doc.startViewTransition(swap); return }
  // Older browsers: colours ease over instead of flashing.
  root.classList.add('co-theme-anim')
  swap()
  window.setTimeout(() => root.classList.remove('co-theme-anim'), 520)
}

/** Current theme (re-renders on change) and a setter. */
export function useTheme(): [Theme, (t: ThemeMode) => void] {
  const t = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, getTheme, () => 'dark' as Theme)
  return [t, setTheme]
}
export function useThemeMode(): ThemeMode {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, getMode, () => 'dark' as ThemeMode)
}

// ------------------------------------------------------------------ appearance (Settings → Appearance)

/** Look of the surfaces ("morphism"): frosted glass (Vantora' own), flat, neumorphic (soft,
 *  moulded), material (layered elevation) or skeuomorphic (paper and bevels). */
export type UiStyle = 'glass' | 'flat' | 'neumorphic' | 'material' | 'skeuomorphic'
export type Appearance = { text: 'small' | 'default' | 'large'; motion: 'full' | 'reduced'; rail: 'icons' | 'labels'; style: UiStyle; glass: number }
export const DEFAULT_APPEARANCE: Appearance = { text: 'default', motion: 'full', rail: 'labels', style: 'glass', glass: 40 }
const APP_KEY = 'co.appearance'

export function getAppearance(): Appearance {
  try { const { accent: _old, ...saved } = JSON.parse(localStorage.getItem(APP_KEY) ?? '{}'); return { ...DEFAULT_APPEARANCE, ...saved } } catch { return DEFAULT_APPEARANCE }
}

/** Text size and motion. Purple is Vantora' one theme colour (no accent choice): any colour
 *  saved by an earlier version is cleared here. */
function applyAppearance() {
  const a = getAppearance()
  const root = document.documentElement
  for (const k of ['primary', 'primary-deep', 'primary-medium', 'primary-light', 'primary-tint', 'primary-pale', 'violet', 'violet-tint']) root.style.removeProperty(`--c-${k}`)
  root.style.fontSize = a.text === 'small' ? '15px' : a.text === 'large' ? '17px' : ''
  root.classList.toggle('co-reduce-motion', a.motion === 'reduced')
  // Style and glass: 0 = solid, 100 = very see-through (more blur, so text stays readable).
  root.dataset.style = a.style
  const g = Math.max(0, Math.min(100, Number(a.glass) || 0))
  root.style.setProperty('--glass-a', (0.97 - g * 0.0065).toFixed(3))
  root.style.setProperty('--frame-a', (0.62 - g * 0.0055).toFixed(3))
  root.style.setProperty('--glass-blur', `${Math.round(4 + g * 0.36)}px`)
}

export function setAppearance(next: Partial<Appearance>) {
  const a = { ...getAppearance(), ...next }
  try { localStorage.setItem(APP_KEY, JSON.stringify(a)) } catch { /* private mode */ }
  if (next.rail) { try { localStorage.setItem('co.rail', next.rail) } catch { /* private mode */ } }
  applyAppearance()
  listeners.forEach((l) => l())
}

export function useAppearance(): Appearance {
  const raw = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, () => { try { return localStorage.getItem(APP_KEY) ?? '' } catch { return '' } }, () => '')
  void raw
  return getAppearance()
}

if (typeof document !== 'undefined') {
  apply(getTheme())
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (getMode() === 'system') { apply(getTheme()); listeners.forEach((l) => l()) } })
  // Every open tab follows the choice: changing the theme (or text size, motion, sidebar) in one
  // tab updates the others straight away. Browsers send this event only to the *other* tabs.
  window.addEventListener('storage', (e) => {
    if (e.key === KEY || e.key === APP_KEY || e.key === 'co.rail' || e.key === null) {
      apply(getTheme())
      listeners.forEach((l) => l())
      if (e.key === 'co.rail') window.dispatchEvent(new CustomEvent('co-rail', { detail: e.newValue }))
    }
  })
}
