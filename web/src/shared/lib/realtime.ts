// Live updates: one WebSocket per signed-in tab instead of asking the server for data on a timer.
// The server sends {"type":"changed","areas":[…]} only when something changed for this company
// (or, in the console, for the platform). We then refetch what is on screen — React Query only
// refetches queries that are currently shown — so the server does work only when data changed.
// If the connection drops we retry with a growing delay, and refresh once when it's back.
import { useEffect, useSyncExternalStore } from 'react'
import type { QueryClient } from '@tanstack/react-query'

let live = false
const listeners = new Set<() => void>()
const setLive = (v: boolean) => { if (live !== v) { live = v; listeners.forEach((l) => l()) } }

/** Whether live updates are connected (used to decide if refreshing on tab focus is needed). */
export const isLive = () => live
export function useLiveStatus() {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, isLive, () => false)
}

/** Keys that are not server data shown on screen (never refetched by a notice). */
const SKIP = new Set(['stat-history'])

export function useLiveUpdates(qc: QueryClient, path: string, enabled = true) {
  useEffect(() => {
    if (!enabled || typeof WebSocket === 'undefined') return
    let ws: WebSocket | null = null
    let stopped = false
    let retry = 0
    let retryTimer: number | undefined
    let flushTimer: number | undefined
    let connectedBefore = false

    const refresh = () => {
      window.clearTimeout(flushTimer)
      // Gather notices that arrive close together into one refresh.
      flushTimer = window.setTimeout(() => {
        qc.invalidateQueries({ predicate: (q) => !SKIP.has(String(q.queryKey[0])) })
      }, 150)
    }

    const connect = () => {
      if (stopped) return
      const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`
      ws = new WebSocket(url)
      ws.onopen = () => {
        retry = 0
        setLive(true)
        // Back after a drop: we may have missed changes.
        if (connectedBefore) refresh()
        connectedBefore = true
      }
      ws.onmessage = (ev) => {
        try {
          const m = JSON.parse(String(ev.data))
          if (m.type === 'changed' || m.type === 'resync') refresh()
        } catch { /* not ours */ }
      }
      ws.onclose = () => {
        setLive(false)
        if (stopped) return
        // 1 s, 2 s, 4 s … up to 30 s between attempts.
        const delay = Math.min(30_000, 1000 * 2 ** retry++)
        retryTimer = window.setTimeout(connect, delay)
      }
      ws.onerror = () => ws?.close()
    }

    connect()
    return () => {
      stopped = true
      window.clearTimeout(retryTimer)
      window.clearTimeout(flushTimer)
      ws?.close()
      setLive(false)
    }
  }, [qc, path, enabled])
}
