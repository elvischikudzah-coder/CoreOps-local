// The Vantora mark: a "V" on a tile, its right arm split into two thin parallel lines. Black and
// white, following the theme: a black tile with a white V in light mode, the reverse in dark mode. Used in the top bar, on sign-in pages and (animated) as the loading
// screen. The phone and desktop apps draw the same mark (lib/core/ui/logo.dart).
import { useId } from 'react'

/** The V (48-unit drawing). */
export const MARK_V = 'M8.5 11.5H16.3L24 30.6 31.7 11.5H39.5L27 38.5H21Z'
/** The thin cut that splits the V's right arm into two parallel lines (drawn in the tile's white). */
export const MARK_ACCENT = 'M34.7 11.5H36.5L25.6 35.2 24.7 33.2Z'
// Older names, kept so existing imports still work.
export const MARK_C = MARK_V
export const MARK_O = MARK_ACCENT


/** The mark on its tile (black in light mode, white in dark mode). */
export function CoreOpsMark({ className = 'h-9 w-9', round = 12 }: { className?: string; round?: number }) {
  const id = `vt-g-${useId().replace(/:/g, '')}`
  return (
    <svg aria-hidden viewBox="0 0 48 48" className={className}>
      <rect width="48" height="48" rx={round} fill="rgb(var(--c-primary))" data-id={id} />
      <path fill="rgb(var(--c-on-primary))" d={MARK_V} />
      <path fill="rgb(var(--c-primary))" d={MARK_ACCENT} />
    </svg>
  )
}
export const VantoraMark = CoreOpsMark

/** Small loading mark for buttons, badges and panels: the V draws itself, over and over. */
export function LogoSpin({ className = 'h-4 w-4', label = 'Loading' }: { className?: string; label?: string }) {
  return (
    <svg role="img" aria-label={label} viewBox="0 0 48 48" className={`inline-block shrink-0 ${className}`}>
      <path className="vt-draw" fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" d={MARK_V} />
    </svg>
  )
}

/** The animated mark: the V's outline is drawn, it fills with the gradient, the accent slides in. */
function AnimatedMark({ className }: { className: string }) {
  const id = `vt-g-${useId().replace(/:/g, '')}`
  return (
    <svg aria-hidden viewBox="0 0 48 48" className={className}>
      <rect width="48" height="48" rx="12" fill="rgb(var(--c-primary))" data-id={id} />
      <path className="vt-draw" fill="rgb(var(--c-on-primary))" stroke="rgb(var(--c-on-primary))" strokeWidth="1.6" strokeLinejoin="round" d={MARK_V} />
      <path className="vt-accent" fill="rgb(var(--c-primary))" d={MARK_ACCENT} />
    </svg>
  )
}

/** In a page: the animated mark while the next page (or its data) loads. */
export function PageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="co-page-loader flex min-h-[50vh] flex-col items-center justify-center gap-3">
      <div className="relative">
        <span aria-hidden className="vt-pulse absolute inset-0 rounded-[14px]" />
        <AnimatedMark className="relative h-12 w-12 drop-shadow-sm" />
      </div>
      <span className="text-[12.5px] font-medium text-ink-3">{label}…</span>
    </div>
  )
}

/** Loading screen: the animated mark and the name. */
export function LogoLoader({ label = 'Loading Vantora' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex h-screen flex-col items-center justify-center gap-4 bg-page">
      <div className="relative">
        <span aria-hidden className="vt-pulse absolute inset-0 rounded-[18px]" />
        <AnimatedMark className="relative h-16 w-16 drop-shadow" />
      </div>
      <span className="text-[13px] font-semibold tracking-[.2em] text-ink-3">VANTORA</span>
    </div>
  )
}
