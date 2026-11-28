/** Imperial formatting for the UI (the model works in SI). */

import { compassPoint } from '../lib/geo'
import { mToFt, msToFps, msToMph } from '../lib/units'

const int = (x: number): string => Math.round(x).toLocaleString('en-US')

export const fmtFt = (m: number | null | undefined, digits = 0): string =>
  m === null || m === undefined || !Number.isFinite(m) ? '–' : `${digits ? mToFt(m).toFixed(digits) : int(mToFt(m))} ft`
export const fmtMph = (ms: number | null | undefined): string => (ms === null || ms === undefined ? '–' : `${msToMph(ms).toFixed(0)} mph`)
export const fmtFps = (ms: number | null | undefined, digits = 0): string => (ms === null || ms === undefined ? '–' : `${msToFps(ms).toFixed(digits)} ft/s`)
export const fmtPct = (x: number | null | undefined): string => (x === null || x === undefined ? '–' : `${x.toFixed(0)}%`)
export const fmtDeg = (d: number | null | undefined): string => (d === null || d === undefined ? '–' : `${d.toFixed(0)}°`)

export function fmtWind(speedMs: number | null | undefined, fromDeg: number | null | undefined): string {
  if (speedMs === null || speedMs === undefined) return '–'
  if (fromDeg === null || fromDeg === undefined) return fmtMph(speedMs)
  return `${fmtMph(speedMs)} ${compassPoint(fromDeg)}`
}

export function fmtTime(ms: number, timeZone: string, opts: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }): string {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone, ...opts }).format(ms)
  } catch {
    return new Intl.DateTimeFormat('en-US', opts).format(ms)
  }
}

export const fmtDateTime = (ms: number, timeZone: string): string =>
  fmtTime(ms, timeZone, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

/** 'YYYY-MM-DD' of a moment in the site's time zone. */
export function dayKey(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
  } catch {
    return new Date(ms).toISOString().slice(0, 10)
  }
}

/** Hour of day (0–23) in the site's time zone. */
export function localHour(ms: number, timeZone: string): number {
  try {
    return Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hourCycle: 'h23' }).format(ms))
  } catch {
    return new Date(ms).getHours()
  }
}

export function dayLabel(key: string, timeZone: string): string {
  const [y, m, d] = key.split('-').map(Number)
  const noon = Date.UTC(y, m - 1, d, 17)
  return fmtTime(noon, timeZone, { weekday: 'short', month: 'short', day: 'numeric' })
}

export const ago = (ms: number): string => {
  const min = Math.round((Date.now() - ms) / 60000)
  if (min < 1) return 'just now'
  if (min < 90) return `${min} min ago`
  const h = min / 60
  return h < 36 ? `${h.toFixed(h < 10 ? 1 : 0)} h ago` : `${Math.round(h / 24)} days ago`
}
