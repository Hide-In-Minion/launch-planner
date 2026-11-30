/**
 * Weather: NWS surface forecast + observation, Open-Meteo winds aloft, merged per hour.
 *
 * fetchConditions() is the one call the app needs. If one service is down, the other still
 * fills in what it can; if both are down, the last saved forecast is used; and a manual
 * field measurement can always replace or adjust the forecast.
 */

import { WeatherError, type Fetched, type WeatherCache } from './cache'
import { mergeForecasts, type HourlyConditions } from './conditions'
import { getHourly, getLatestObservation, getPoint, type NwsHour, type NwsObservation } from './nws'
import { getForecast, type OpenMeteoHour } from './openmeteo'

export interface ForecastBundle {
  hours: HourlyConditions[]
  observation: NwsObservation | null
  timeZone: string | null
  messages: string[]
  nwsFetchedAt: number | null
  openMeteoFetchedAt: number | null
  /** true when any source fell back to a saved copy because the network failed. */
  stale: boolean
}

/**
 * How far ahead to ask Open-Meteo for: 16 days, its maximum. The NWS hourly forecast covers
 * about 7 days; past that the hours come from Open-Meteo alone (surface and aloft).
 */
export const FORECAST_DAYS = 16

/** How old a saved forecast may get before the planner fetches a new one (the cache's TTL). */
export const REFRESH_MS = 15 * 60 * 1000

export const hoursBetween = (b: ForecastBundle, startMs: number, endMs: number): HourlyConditions[] =>
  b.hours.filter((h) => h.timeMs >= startMs && h.timeMs <= endMs)

export async function fetchConditions(
  cache: WeatherCache,
  lat: number,
  lon: number,
  elevationM: number,
  apogeeAglM: number,
  opts: { days?: number; offline?: boolean } = {},
): Promise<ForecastBundle> {
  const offline = opts.offline ?? false
  const messages: string[] = []
  let nwsHours: NwsHour[] = []
  let omHours: OpenMeteoHour[] = []
  let nwsFetched: Fetched | null = null
  let omFetched: Fetched | null = null
  let observation: NwsObservation | null = null
  let timeZone: string | null = null
  const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

  const nwsPart = (async () => {
    try {
      const point = await getPoint(cache, lat, lon, offline)
      timeZone = point.timeZone
      const r = await getHourly(cache, point, offline)
      nwsHours = r.hours
      nwsFetched = r.fetched
      try {
        observation = await getLatestObservation(cache, point, offline)
      } catch (e) {
        messages.push(`No current observation: ${errText(e)}`)
      }
    } catch (e) {
      messages.push(`NWS forecast unavailable: ${errText(e)}`)
    }
  })()
  const omPart = (async () => {
    try {
      const r = await getForecast(cache, lat, lon, elevationM, apogeeAglM, opts.days ?? FORECAST_DAYS, offline)
      omHours = r.hours
      omFetched = r.fetched
    } catch (e) {
      messages.push(`Open-Meteo winds aloft unavailable: ${errText(e)}`)
    }
  })()
  await Promise.all([nwsPart, omPart])

  const fetchedList: [string, Fetched | null][] = [
    ['NWS', nwsFetched],
    ['Open-Meteo', omFetched],
  ]
  let stale = false
  for (const [label, f] of fetchedList) {
    // Only worth a message when we tried the network and fell back; offline is deliberate.
    if (f && f.stale) {
      stale = true
      if (!offline) messages.push(`${label}: no connection, using the copy saved ${((cache.now() - f.fetchedAt) / 3.6e6).toFixed(1)} h ago.`)
    }
  }
  if (!nwsHours.length && !omHours.length) {
    throw new WeatherError('No forecast available (both services unreachable and nothing saved). Enter the wind you measure at the field instead.')
  }
  return {
    hours: mergeForecasts(nwsHours, omHours),
    observation,
    timeZone,
    messages,
    nwsFetchedAt: (nwsFetched as Fetched | null)?.fetchedAt ?? null,
    openMeteoFetchedAt: (omFetched as Fetched | null)?.fetchedAt ?? null,
    stale,
  }
}

export * from './cache'
export * from './conditions'
