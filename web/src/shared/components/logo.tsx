// The CoreOps mark: a "C" and an angular "O" (CO), in black and white (follows the theme). Used in the top bar, on sign-in pages and as
// the loading screen. The mobile app uses the same drawing (mobile/assets/logo.svg).
import { useId } from 'react'

export const MARK_C = 'M21 9a15 15 0 1 0 10.6 25.6l-4-4A9.4 9.4 0 1 1 27.6 17.4l4-4A14.9 14.9 0 0 0 21 9z'
export const MARK_O = 'M32 15.5l8.5 8.5L32 32.5 23.5 24zM32 20.6L28.6 24l3.4 3.4 3.4-3.4z'

/** The mark on its tile (black in light mode, white in dark mode). */
export function CoreOpsMark({ className = 'h-9 w-9', round = 14 }: { className?: string; round?: number }) {
  const id = `co-mark-${useId().replace(/:/g, '')}`
  return (
    <svg aria-hidden viewBox="0 0 48 48" className={className}>
      <rect width="48" height="48" rx={round} fill="rgb(var(--c-primary))" data-id={id} />
      <path fill="rgb(var(--c-on-primary))" fillRule="evenodd" d={MARK_C} />
      <path fill="rgb(var(--c-on-primary))" fillRule="evenodd" d={MARK_O} />
    </svg>
  )
}

/** Small loading mark for buttons, badges and panels: the "C" stays still, the diamond spins. */
export function LogoSpin({ className = 'h-4 w-4', label = 'Loading' }: { className?: string; label?: string }) {
  return (
    <svg role="img" aria-label={label} viewBox="0 0 48 48" className={`inline-block shrink-0 ${className}`}>
      <path fill="currentColor" fillRule="evenodd" d={MARK_C} />
      <g className="co-logo-o"><path fill="currentColor" fillRule="evenodd" d={MARK_O} /></g>
    </svg>
  )
}

/** In a page: the navy mark with the diamond spinning, while the next page (or its data) loads. */
export function PageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="co-page-loader flex min-h-[50vh] flex-col items-center justify-center gap-3">
      <div className="co-logo-loader relative">
        <span aria-hidden className="co-logo-pulse absolute inset-0 rounded-[16px]" />
        <svg aria-hidden viewBox="0 0 48 48" className="relative h-12 w-12">
          <rect width="48" height="48" rx="14" fill="rgb(var(--c-primary))" />
          <path fill="rgb(var(--c-on-primary))" fillRule="evenodd" d={MARK_C} />
          <g className="co-logo-o"><path fill="rgb(var(--c-on-primary))" fillRule="evenodd" d={MARK_O} /></g>
        </svg>
      </div>
      <span className="text-[12.5px] font-medium text-ink-3">{label}…</span>
    </div>
  )
}

/** Loading screen: the mark with the "C" still and the diamond spinning, and a soft pulse. */
export function LogoLoader({ label = 'Loading CoreOps' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex h-screen flex-col items-center justify-center gap-4 bg-page">
      <div className="co-logo-loader relative">
        <span aria-hidden className="co-logo-pulse absolute inset-0 rounded-[22px]" />
        <svg aria-hidden viewBox="0 0 48 48" className="relative h-16 w-16">
          <rect width="48" height="48" rx="14" fill="rgb(var(--c-primary))" />
          <path fill="rgb(var(--c-on-primary))" fillRule="evenodd" d={MARK_C} />
          <g className="co-logo-o"><path fill="rgb(var(--c-on-primary))" fillRule="evenodd" d={MARK_O} /></g>
        </svg>
      </div>
      <span className="text-[13px] font-medium tracking-wide text-ink-3">CoreOps</span>
    </div>
  )
}
