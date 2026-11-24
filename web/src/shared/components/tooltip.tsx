// App-wide tooltips in the design (rounded, themed) instead of the browser's square grey ones.
// Any element with a `title` gets it: on hover / keyboard focus the title is shown in this
// tooltip (and lifted off the element meanwhile so the browser doesn't show its own as well).
// Items on the left edge (the side rail) get their tooltip on the right; others above or below.
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

type Tip = { text: string; x: number; y: number; side: 'right' | 'top' | 'bottom' }

export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null)
  useEffect(() => {
    let el: HTMLElement | null = null
    let timer: number | undefined
    const restore = () => {
      if (el?.dataset.coTitle != null) { el.setAttribute('title', el.dataset.coTitle); delete el.dataset.coTitle }
      el = null
      window.clearTimeout(timer)
      setTip(null)
    }
    const show = (target: EventTarget | null) => {
      const t = (target as HTMLElement | null)?.closest?.('[title]') as HTMLElement | null
      if (!t || t === el) return
      restore()
      const text = t.getAttribute('title')
      if (!text) return
      el = t
      t.dataset.coTitle = text
      t.removeAttribute('title')
      timer = window.setTimeout(() => {
        if (el !== t || !t.isConnected) return
        const r = t.getBoundingClientRect()
        const side: Tip['side'] = r.left < 140 && r.width < 80 ? 'right' : r.top > 48 ? 'top' : 'bottom'
        setTip({
          text, side,
          x: side === 'right' ? r.right + 10 : r.left + r.width / 2,
          y: side === 'right' ? r.top + r.height / 2 : side === 'top' ? r.top - 8 : r.bottom + 8,
        })
      }, 350)
    }
    const over = (e: MouseEvent) => show(e.target)
    const out = (e: MouseEvent) => { if (el && !el.contains(e.relatedTarget as Node)) restore() }
    const focus = (e: FocusEvent) => { if ((e.target as HTMLElement)?.matches?.(':focus-visible')) show(e.target) }
    const blur = () => restore()
    document.addEventListener('mouseover', over)
    document.addEventListener('mouseout', out)
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', blur)
    window.addEventListener('scroll', restore, true)
    document.addEventListener('mousedown', restore)
    return () => {
      restore()
      document.removeEventListener('mouseover', over); document.removeEventListener('mouseout', out)
      document.removeEventListener('focusin', focus); document.removeEventListener('focusout', blur)
      window.removeEventListener('scroll', restore, true); document.removeEventListener('mousedown', restore)
    }
  }, [])
  if (!tip) return null
  const pos = tip.side === 'right'
    ? { left: tip.x, top: tip.y, transform: 'translateY(-50%)' }
    : tip.side === 'top' ? { left: tip.x, top: tip.y, transform: 'translate(-50%, -100%)' } : { left: tip.x, top: tip.y, transform: 'translateX(-50%)' }
  return createPortal(
    <div role="tooltip" className="pointer-events-none fixed z-[60] max-w-[260px] rounded-xl border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-strong shadow-pop" style={pos}>
      {tip.text}
    </div>,
    document.body,
  )
}
