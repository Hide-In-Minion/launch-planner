/**
 * National Weather Service API (api.weather.gov): hourly surface forecast and latest observation.
 *
 * Flow:
 *   1. /points/{lat},{lon} returns the forecast grid cell (office, x, y) and the nearby
 *      observation stations.
 *   2. /gridpoints/{office}/{x},{y} returns raw numeric time series: wind speed and gusts
 *      (km/h), wind direction (°, FROM), sky cover (%), probability of precipitation (%),
 *      temperature and dewpoint (°C), visibility (m), ceiling height (m AGL), and a weather
 *      list (rain, thunderstorms...). Each value is valid for an ISO-8601 interval such as
 *      '2026-11-19T15:00:00+00:00/PT3H', which is expanded into hourly values.
 *   3. /stations/{id}/observations/latest returns what the nearest station measures now,
 *      including cloud layers with base heights.
 */

import { WeatherError, type WeatherCache } from './cache'

export const NWS_BASE = 'https://api.weather.gov'
const HOUR_MS = 3600 * 1000

/** NWS reports a ceiling of 25,000 ft (7620 m) or more when there's no real ceiling. */
export const NO_CEILING_M = 7000

const UNITS: Record<string, (v: number) => number> = {
  'wmoUnit:km_h-1': (v) => v / 3.6, // → m/s
  'wmoUnit:m_s-1': (v) => v,
  'wmoUnit:degC': (v) => v,
  'wmoUnit:percent': (v) => v,
  'wmoUnit:degree_(angle)': (v) => v,
  'wmoUnit:m': (v) => v,
  'wmoUnit:km': (v) => v * 1000,
  'wmoUnit:Pa': (v) => v,
}
const convert = (uom: string | undefined | null) => UNITS[uom ?? ''] ?? ((v: number) => v)

const DURATION = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/

/** ISO-8601 duration such as 'PT1H', 'PT18H' or 'P3DT12H', in milliseconds. */
export function parseDurationMs(text: string): number {
  const m = DURATION.exec(text.trim())
  if (!m) throw new Error(`Unrecognized duration: ${text}`)
  const [d, h, mi, s] = m.slice(1).map((x) => (x ? Number(x) : 0))
  return (((d * 24 + h) * 60 + mi) * 60 + s) * 1000
}

/** Parse an ISO time; a time without an offset is UTC (Date.parse would read it as local). */
export function parseIsoUtc(text: string): number {
  const t = text.trim()
  const hasZone = /([zZ]|[+-]\d\d:?\d\d)$/.test(t)
  return Date.parse(hasZone ? t : `${t}Z`)
}

export function parseValidTime(text: string): [number, number] {
  const [start, duration] = text.split('/')
  return [parseIsoUtc(start), parseDurationMs(duration || 'PT1H')]
}

function hoursIn(startMs: number, durationMs: number): number[] {
  const out: number[] = []
  const end = startMs + durationMs
  for (let t = Math.floor(startMs / HOUR_MS) * HOUR_MS; t < end; t += HOUR_MS) out.push(t)
  return out
}

interface NwsLayer {
  uom?: string
  values?: { validTime: string; value: unknown }[]
}

/** {hour (UTC ms): value in SI} for one gridpoint layer, skipping missing values. */
export function expandLayer(layer: NwsLayer | null | undefined): Map<number, number> {
  const out = new Map<number, number>()
  if (!layer) return out
  const f = convert(layer.uom)
  for (const item of layer.values ?? []) {
    if (item.value === null || item.value === undefined) continue
    const [start, duration] = parseValidTime(item.validTime)
    for (const hour of hoursIn(start, duration)) out.set(hour, f(Number(item.value)))
  }
  return out
}

export interface NwsPoint {
  gridId: string
  gridX: number
  gridY: number
  forecastGridUrl: string
  stationsUrl: string
  timeZone: string | null
  city: string | null
  state: string | null
}

export interface NwsHour {
  timeMs: number
  windMs: number | null
  windFromDeg: number | null
  gustMs: number | null
  skyCoverPct: number | null
  precipPct: number | null
  temperatureC: number | null
  dewpointC: number | null
  visibilityM: number | null
  /** AGL; null when NWS reports no ceiling. */
  ceilingM: number | null
  thunderPct: number | null
  weatherText: string | null
  thunder: boolean
}

export const emptyNwsHour = (timeMs: number): NwsHour => ({
  timeMs,
  windMs: null,
  windFromDeg: null,
  gustMs: null,
  skyCoverPct: null,
  precipPct: null,
  temperatureC: null,
  dewpointC: null,
  visibilityM: null,
  ceilingM: null,
  thunderPct: null,
  weatherText: null,
  thunder: false,
})

export interface NwsObservation {
  stationId: string | null
  stationName: string | null
  timeMs: number | null
  windMs: number | null
  windFromDeg: number | null
  gustMs: number | null
  visibilityM: number | null
  temperatureC: number | null
  dewpointC: number | null
  text: string | null
  /** (amount, base m AGL) */
  cloudLayers: [string, number | null][]
}

/** Lowest broken (BKN) or overcast (OVC) layer: more than half the sky covered. */
export function observationCeilingM(obs: NwsObservation): number | null {
  const bases = obs.cloudLayers.filter(([a, b]) => ['BKN', 'OVC', 'VV'].includes(a) && b !== null).map(([, b]) => b!)
  return bases.length ? Math.min(...bases) : null
}

export function observationLowestCloudM(obs: NwsObservation): number | null {
  const bases = obs.cloudLayers.filter(([a, b]) => ['FEW', 'SCT', 'BKN', 'OVC', 'VV'].includes(a) && b !== null).map(([, b]) => b!)
  return bases.length ? Math.min(...bases) : null
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parsePoint(data: any): NwsPoint {
  const p = data?.properties
  if (!p?.gridId || !p?.forecastGridData) throw new WeatherError('NWS has no forecast grid for this location (US only).')
  const rel = p.relativeLocation?.properties ?? {}
  return {
    gridId: String(p.gridId),
    gridX: Number(p.gridX),
    gridY: Number(p.gridY),
    forecastGridUrl: String(p.forecastGridData),
    stationsUrl: String(p.observationStations),
    timeZone: p.timeZone ?? null,
    city: rel.city ?? null,
    state: rel.state ?? null,
  }
}

function weatherByHour(layer: any): Map<number, [string | null, boolean]> {
  const out = new Map<number, [string | null, boolean]>()
  for (const item of layer?.values ?? []) {
    const parts: string[] = []
    let thunder = false
    for (const w of item.value ?? []) {
      const kind: string | null = w?.weather ?? null
      if (!kind) continue
      thunder ||= kind.includes('thunder')
      parts.push([w.coverage, w.intensity, kind].filter((x: unknown) => !!x).map((x: string) => x.replace(/_/g, ' ')).join(' '))
    }
    const [start, duration] = parseValidTime(item.validTime)
    for (const hour of hoursIn(start, duration)) out.set(hour, [parts.join('; ') || null, thunder])
  }
  return out
}

export function parseGridpoint(data: any): NwsHour[] {
  const p = data?.properties ?? {}
  const names = ['windSpeed', 'windDirection', 'windGust', 'skyCover', 'probabilityOfPrecipitation', 'temperature', 'dewpoint', 'visibility', 'ceilingHeight', 'probabilityOfThunder']
  const layers = Object.fromEntries(names.map((n) => [n, expandLayer(p[n])])) as Record<string, Map<number, number>>
  const weather = weatherByHour(p.weather)
  const times = [...new Set(Object.values(layers).flatMap((m) => [...m.keys()]))].sort((a, b) => a - b)
  const get = (name: string, t: number) => layers[name].get(t) ?? null
  return times.map((t) => {
    const ceiling = get('ceilingHeight', t)
    const [text, thunder] = weather.get(t) ?? [null, false]
    return {
      timeMs: t,
      windMs: get('windSpeed', t),
      windFromDeg: get('windDirection', t),
      gustMs: get('windGust', t),
      skyCoverPct: get('skyCover', t),
      precipPct: get('probabilityOfPrecipitation', t),
      temperatureC: get('temperature', t),
      dewpointC: get('dewpoint', t),
      visibilityM: get('visibility', t),
      ceilingM: ceiling === null || ceiling >= NO_CEILING_M ? null : ceiling,
      thunderPct: get('probabilityOfThunder', t),
      weatherText: text,
      thunder,
    }
  })
}

const quantity = (prop: any): number | null =>
  prop && prop.value !== null && prop.value !== undefined ? convert(prop.unitCode)(Number(prop.value)) : null

export function parseObservation(data: any): NwsObservation {
  const p = data?.properties ?? {}
  return {
    stationId: p.stationId ?? null,
    stationName: p.stationName ?? null,
    timeMs: p.timestamp ? parseIsoUtc(p.timestamp) : null,
    windMs: quantity(p.windSpeed),
    windFromDeg: quantity(p.windDirection),
    gustMs: quantity(p.windGust),
    visibilityM: quantity(p.visibility),
    temperatureC: quantity(p.temperature),
    dewpointC: quantity(p.dewpoint),
    text: p.textDescription ?? null,
    cloudLayers: (p.cloudLayers ?? []).map((c: any) => [String(c.amount), quantity(c.base)] as [string, number | null]),
  }
}

export async function getPoint(cache: WeatherCache, lat: number, lon: number, offline = false): Promise<NwsPoint> {
  const fetched = await cache.getJson(`${NWS_BASE}/points/${lat.toFixed(4)},${lon.toFixed(4)}`, { offline })
  return parsePoint(fetched.data)
}

export async function getHourly(cache: WeatherCache, point: NwsPoint, offline = false) {
  const fetched = await cache.getJson(point.forecastGridUrl, { offline })
  return { hours: parseGridpoint(fetched.data), fetched }
}

export async function getLatestObservation(cache: WeatherCache, point: NwsPoint, offline = false, maxStations = 3): Promise<NwsObservation | null> {
  const stations: any[] = ((await cache.getJson<any>(point.stationsUrl, { offline })).data?.features ?? []).slice(0, maxStations)
  for (const feature of stations) {
    const sid = feature?.properties?.stationIdentifier
    if (!sid) continue
    let obs: NwsObservation
    try {
      obs = parseObservation((await cache.getJson(`${NWS_BASE}/stations/${sid}/observations/latest`, { offline })).data)
    } catch {
      continue
    }
    if (obs.windMs !== null || obs.cloudLayers.length) {
      obs.stationId ??= sid
      obs.stationName ??= feature.properties.name ?? null
      return obs
    }
  }
  return null
}
