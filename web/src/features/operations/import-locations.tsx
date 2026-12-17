// Import many locations from a file: Excel (.xlsx, .xlsm, .xls), OpenDocument (.ods), CSV or JSON.
// The window shows the format first, then a preview of what was found (with the rows that can't be
// added and why) before anything is saved. The server converts spreadsheets into rows; columns are
// matched by name, whatever the order, case or spacing ("Location name", "Latitude", "GPS"…).
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import { Modal, Notice, useSnack } from '@/shared/components/ui'
import { api } from '@/shared/lib/api'
import { loadProvinces, provinceAt } from '@/features/operations/provinces'

type Item = { name: string; loc_type: string; province: string; lat?: number; lng?: number; partner_status?: string; partner_name?: string; address?: string }
type Raw = Record<string, unknown>
type Checked = { row: number; item: Item; problem: string | null }

const TYPES = ['Branch', 'Booth', 'Lite Branch']
const PROVINCES = ['Harare', 'Bulawayo', 'Manicaland', 'Mashonaland Central', 'Mashonaland East', 'Mashonaland West', 'Masvingo', 'Matabeleland North', 'Matabeleland South', 'Midlands']
const BATCH = 1000 // the server takes up to 2,000 at a time

const COLUMNS: { key: string; required: string; put: string; example: string }[] = [
  { key: 'name', required: 'Yes', put: 'The location’s name', example: 'Avondale Booth' },
  { key: 'loc_type', required: 'Yes', put: TYPES.join(', '), example: 'Lite Branch' },
  { key: 'province', required: 'No', put: `Filled in from the position when left empty. ${PROVINCES.join(', ')}`, example: 'Harare' },
  { key: 'lat', required: 'Yes', put: 'Latitude in decimal degrees', example: '-17.8001' },
  { key: 'lng', required: 'Yes', put: 'Longitude in decimal degrees', example: '31.0402' },
  { key: 'partner_status', required: 'No', put: 'Stand-alone or Third-Party Partner', example: 'Third-Party Partner' },
  { key: 'partner_name', required: 'For partners', put: 'The partner’s name', example: 'Example Stores' },
  { key: 'address', required: 'No', put: 'Street address', example: '12 King George Rd' },
]

const squash = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const NAMES: Record<string, string[]> = {
  name: ['name', 'locationname', 'location', 'branchname', 'boothname', 'sitename', 'site'],
  loc_type: ['loctype', 'type', 'locationtype', 'kind', 'category'],
  province: ['province', 'region'],
  lat: ['lat', 'latitude', 'gpslat', 'gpslatitude'],
  lng: ['lng', 'lon', 'long', 'longitude', 'gpslng', 'gpslong', 'gpslongitude'],
  coords: ['coordinates', 'gps', 'gpscoordinates', 'latlng', 'latlong', 'position'],
  partner_status: ['partnerstatus', 'ownership'],
  partner_name: ['partnername', 'partner'],
  address: ['address', 'streetaddress', 'physicaladdress', 'street'],
}

const text = (v: unknown) => String(v ?? '').trim()
/** A coordinate typed as a number or text; a decimal comma is understood. */
const number = (v: unknown): number | undefined => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  const s = text(v).replace(/°/g, '').replace(',', '.')
  return /^[-+]?\d+(\.\d+)?$/.test(s) ? Number(s) : undefined
}
const oneOf = (list: string[], v: string) => list.find((x) => squash(x) === squash(v)) ?? v

function toItem(raw: Raw): Item {
  const by = new Map(Object.entries(raw).map(([k, v]) => [squash(k), v]))
  const get = (f: string) => NAMES[f].map((n) => by.get(n)).find((v) => text(v) !== '')
  let lat = number(get('lat')), lng = number(get('lng'))
  if (lat === undefined && lng === undefined) {
    const m = text(get('coords')).match(/^\(?\s*([-+]?\d+(?:\.\d+)?)\s*[,;\s]\s*([-+]?\d+(?:\.\d+)?)\s*\)?$/)
    if (m) { lat = Number(m[1]); lng = Number(m[2]) }
  }
  const status = text(get('partner_status'))
  return {
    name: text(get('name')), loc_type: oneOf(TYPES, text(get('loc_type'))),
    province: oneOf(PROVINCES, text(get('province')).replace(/\s+province$/i, '')), lat, lng,
    partner_status: status ? oneOf(['Stand-alone', 'Third-Party Partner'], status) : undefined,
    partner_name: text(get('partner_name')) || undefined, address: text(get('address')) || undefined,
  }
}

/** The same rules as the server, so problems show before anything is sent. */
function problemOf(i: Item, outside: boolean): string | null {
  if (!i.name) return 'The name is missing'
  if (new TextEncoder().encode(i.name).length > 120) return 'The name is too long'
  if (!TYPES.includes(i.loc_type)) return `Type “${i.loc_type || 'empty'}” is not ${TYPES.join(', ')}`
  if (i.lat === undefined || i.lng === undefined) return 'The position (lat, lng) is missing or not a number'
  if (outside) return 'The position is outside Zimbabwe'
  if (!PROVINCES.includes(i.province)) return `Unknown province “${i.province || 'empty'}”`
  if (i.partner_status && !['Stand-alone', 'Third-Party Partner'].includes(i.partner_status)) return `Unknown partner status “${i.partner_status}”`
  if (i.partner_status === 'Third-Party Partner' && !i.partner_name) return 'The partner’s name is missing'
  return null
}

/** CSV with a header row: quoted cells may hold commas and line breaks; Excel's ";" also works. */
function readCsv(src: string): Raw[] {
  const s = src.replace(/^﻿/, '')
  const first = s.split(/\r?\n/, 1)[0]
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0]
  const rows: string[][] = []
  let row: string[] = [], cur = '', quoted = false
  const endRow = () => { row.push(cur); cur = ''; if (row.some((c) => c.trim())) rows.push(row); row = [] }
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (quoted) { if (c !== '"') cur += c; else if (s[i + 1] === '"') { cur += '"'; i++ } else quoted = false }
    else if (c === '"') quoted = true
    else if (c === sep) { row.push(cur); cur = '' }
    else if (c === '\n') endRow()
    else if (c !== '\r') cur += c
  }
  endRow()
  const [head, ...rest] = rows
  return rest.map((r) => Object.fromEntries((head ?? []).map((h, i) => [h, r[i]])))
}

async function readFile(f: File): Promise<Raw[]> {
  const ext = f.name.toLowerCase().split('.').pop()
  if (ext === 'json') {
    let j: any
    try { j = JSON.parse(await f.text()) } catch { throw new Error('That JSON file could not be read.') }
    const list = Array.isArray(j) ? j : j?.items
    return Array.isArray(list) ? list.filter((x) => x && typeof x === 'object') : []
  }
  if (ext === 'csv') return readCsv(await f.text())
  if (!['xlsx', 'xlsm', 'xls', 'ods'].includes(ext ?? '')) throw new Error('Use an Excel (.xlsx, .xls), .ods, CSV or JSON file.')
  const form = new FormData()
  form.append('file', f)
  const r = await api<any>('/api/compliance/locations/read-file', { form })
  if (!r?.rows) throw new Error('Excel files are converted by the server: connect to Vantora and try again.')
  return r.rows
}

export function ImportLocations() {
  const snack = useSnack()
  const qc = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState('')
  const [rows, setRows] = useState<Checked[] | null>(null)
  const [error, setError] = useState('')
  const good = rows?.filter((r) => !r.problem) ?? []
  const wrong = rows?.filter((r) => r.problem) ?? []
  const reset = () => { setRows(null); setFile(''); setError('') }
  const close = () => { if (!busy) { setOpen(false); reset() } }

  const pick = async (f: File) => {
    setBusy(true); reset()
    try {
      const raw = await readFile(f)
      if (!raw.length) throw new Error('No locations found in the file. The first row should name the columns.')
      const fc = await loadProvinces().catch(() => null)
      setRows(raw.map((x, i) => {
        const item = toItem(x)
        const found = fc && item.lat !== undefined && item.lng !== undefined ? provinceAt(fc, item.lat, item.lng) : null
        if (!item.province && found) item.province = found
        return { row: i + 1, item, problem: problemOf(item, !!fc && !found) }
      }))
      setFile(f.name)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const save = async () => {
    setBusy(true); setError('')
    let added = 0, skipped = 0, rejected = 0
    try {
      for (let i = 0; i < good.length; i += BATCH) {
        const r = await api<any>('/api/compliance/locations/import', { body: { items: good.slice(i, i + BATCH).map((g) => g.item) } })
        if (r.queued) { snack({ tone: 'success', message: r.message }); continue }
        added += r.added; skipped += r.skipped; rejected += r.rejected
      }
      const left = rejected + wrong.length
      snack({ tone: left ? 'warning' : 'success', message: `${added} location${added === 1 ? '' : 's'} added${skipped ? `, ${skipped} already on the map` : ''}${left ? `, ${left} not added` : ''}.` })
      setOpen(false); reset()
    } catch (e) {
      setError(`${(e as Error).message}${added ? ` ${added} were added before this; importing the file again skips them.` : ''}`)
    } finally { setBusy(false); qc.invalidateQueries() }
  }

  return (
    <>
      <button className="btn-ghost shrink-0 px-3" onClick={() => setOpen(true)} title="Import locations from Excel, CSV or JSON"><Upload aria-hidden className="h-4 w-4" />Import</button>
      <Modal open={open} onClose={close} wide title="Import locations" footer={rows
        ? <><button className="btn-secondary" disabled={busy} onClick={reset}>Choose another file</button>
            <button className="btn-primary" disabled={busy || !good.length} onClick={save}>{busy ? 'Importing…' : `Import ${good.length} location${good.length === 1 ? '' : 's'}`}</button></>
        : <><a className="btn-secondary" href="/api/compliance/locations/template.xlsx"><Download aria-hidden className="h-4 w-4" />Download Excel template</a>
            <button className="btn-primary" disabled={busy} onClick={() => input.current?.click()}><FileSpreadsheet aria-hidden className="h-4 w-4" />{busy ? 'Reading…' : 'Choose file'}</button></>}>
        <div className="space-y-4">
          {error && <Notice tone="error">{error}</Notice>}
          {!rows && (
            <>
              <p className="text-[14px] text-ink-body">Use an Excel file (.xlsx, .xls), .ods, CSV or JSON. The first row names the columns, then one location per row. Excel files are converted for you, and the columns can be in any order.</p>
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full min-w-[560px] text-left text-[13px]">
                  <thead className="bg-muted text-ink-2"><tr>{['Column', 'Required', 'What to put', 'Example'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                  <tbody>{COLUMNS.map((c) => (
                    <tr key={c.key} className="border-t border-line align-top">
                      <td className="px-3 py-2 font-medium text-ink-strong">{c.key}</td><td className="px-3 py-2 text-ink-body">{c.required}</td>
                      <td className="px-3 py-2 text-ink-body">{c.put}</td><td className="whitespace-nowrap px-3 py-2 text-ink-body">{c.example}</td>
                    </tr>))}</tbody>
                </table>
              </div>
            </>
          )}
          {rows && (
            <>
              <p className="text-[14px] text-ink-body"><b className="text-ink-strong">{file}</b>: {rows.length} row{rows.length === 1 ? '' : 's'} found, {good.length} ready to import{wrong.length ? `, ${wrong.length} with a problem` : ''}. Locations already on the map are skipped.</p>
              {wrong.length > 0 && (
                <Notice tone="warning">
                  <b>These rows will not be added:</b>
                  <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5">
                    {wrong.slice(0, 50).map((r) => <li key={r.row}>Location {r.row}{r.item.name ? ` (${r.item.name})` : ''}: {r.problem}</li>)}
                    {wrong.length > 50 && <li>and {wrong.length - 50} more</li>}
                  </ul>
                </Notice>
              )}
              {good.length > 0 && (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full min-w-[560px] text-left text-[13px]">
                    <thead className="bg-muted text-ink-2"><tr>{['Name', 'Type', 'Province', 'Position', 'Partner'].map((h) => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
                    <tbody>{good.slice(0, 8).map((r) => (
                      <tr key={r.row} className="border-t border-line text-ink-body">
                        <td className="px-3 py-2 font-medium text-ink-strong">{r.item.name}</td><td className="px-3 py-2">{r.item.loc_type}</td><td className="px-3 py-2">{r.item.province}</td>
                        <td className="tabular whitespace-nowrap px-3 py-2">{r.item.lat}, {r.item.lng}</td><td className="px-3 py-2">{r.item.partner_name ?? 'Stand-alone'}</td>
                      </tr>))}</tbody>
                  </table>
                  {good.length > 8 && <p className="border-t border-line px-3 py-2 text-[13px] text-ink-3">and {good.length - 8} more</p>}
                </div>
              )}
            </>
          )}
        </div>
      </Modal>
      <input ref={input} type="file" hidden accept=".xlsx,.xlsm,.xls,.ods,.csv,.json" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pick(f) }} />
    </>
  )
}
