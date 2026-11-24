// The CoreOps mark: a "C" and an angular "O" (CO). Used in the top bar, on sign-in pages and as
// the loading screen. The mobile app uses the same drawing (mobile/assets/logo.svg).
import { useId } from 'react'

export const MARK_C = 'M21 9a15 15 0 1 0 10.6 25.6l-4-4A9.4 9.4 0 1 1 27.6 17.4l4-4A14.9 14.9 0 0 0 21 9z'
export const MARK_O = 'M32 15.5l8.5 8.5L32 32.5 23.5 24zM32 20.6L28.6 24l3.4 3.4 3.4-3.4z'

/** The mark on its purple tile. */
export function CoreOpsMark({ className = 'h-9 w-9', round = 14 }: { className?: string; round?: number }) {
  const id = `co-mark-${useId().replace(/:/g, '')}`
  return (
    <svg aria-hidden viewBox="0 0 48 48" className={className}>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#9B85FF" /><stop offset="1" stopColor="#5B3FD9" /></linearGradient></defs>
      <rect width="48" height="48" rx={round} fill={`url(#${id})`} />
      <path fill="#fff" fillRule="evenodd" d={MARK_C} />
      <path fill="#fff" fillRule="evenodd" d={MARK_O} />
    </svg>
  )
}

/** Loading screen: the mark with the "O" turning, and a soft pulse. Respects reduced motion. */
export function LogoLoader({ label = 'Loading CoreOps' }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex h-screen flex-col items-center justify-center gap-4 bg-page">
      <div className="co-logo-loader relative">
        <span aria-hidden className="co-logo-pulse absolute inset-0 rounded-[22px]" />
        <svg aria-hidden viewBox="0 0 48 48" className="relative h-16 w-16">
          <defs><linearGradient id="co-loader" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#9B85FF" /><stop offset="1" stopColor="#5B3FD9" /></linearGradient></defs>
          <rect width="48" height="48" rx="14" fill="url(#co-loader)" />
          <path fill="#fff" fillRule="evenodd" d={MARK_C} />
          <g className="co-logo-o"><path fill="#fff" fillRule="evenodd" d={MARK_O} /></g>
        </svg>
      </div>
      <span className="text-[13px] font-medium tracking-wide text-ink-3">CoreOps</span>
    </div>
  )
}
