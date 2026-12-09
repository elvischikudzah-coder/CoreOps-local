// The offline map on this Vantora server (Zimbabwe tiles + fonts in <DATA_DIR>/maps). Checked once
// at start-up; when present, every map uses it instead of OpenFreeMap, so maps work without internet.
export type LocalMap = { available: boolean; fonts: boolean; bytes?: number; built?: string | null }

export let LOCAL_MAP: LocalMap | null = null

export async function loadLocalMap(timeoutMs = 1500): Promise<void> {
  try {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), timeoutMs)
    const r = await fetch('/map/local.json', { signal: ctl.signal, credentials: 'same-origin' })
    clearTimeout(t)
    if (r.ok) LOCAL_MAP = await r.json()
  } catch { /* no offline map: OpenFreeMap is used */ }
}

export const localTiles = () => `${location.origin}/map/tiles/{z}/{x}/{y}.pbf`
export const localFonts = () => `${location.origin}/map/fonts/{fontstack}/{range}.pbf`
