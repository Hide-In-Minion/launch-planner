/**
 * Open-Meteo (open-meteo.com, free, no API key): winds aloft from pressure levels.
 *
 * Each pressure level comes with its geopotential height in metres above sea level, so
 *
 *     height above the pad = geopotential height − field elevation
 *
 * Levels below the ground are dropped. Combined with the 10/80/120/180 m height-level
 * winds, this gives the wind profile from the ground to apogee. Levels are requested up to
 * just above the rocket's apogee; ISA heights are used only to choose which levels to ask for:
 *
 *     z(p) = 44330.8 · (1 − (p/1013.25)^0.190263)   [m]   (700 hPa ≈ 3.0 km, 500 hPa ≈ 5.6 km)
 *
 * Cloud cover at each pressure level also gives a rough cloud-base estimate: the lowest
 * level with at least half the sky covered is a "ceiling".
 */

import { WindProfile } from '../lib/wind'
import type { WeatherCache } from './cache'
import { parseIsoUtc } from './nws'

export const OPENMETEO_BASE = 'https://api.open-meteo.com/v1/forecast'
export const BASE_LEVELS_HPA = [1000, 975, 950, 925, 900, 850, 800, 700]
export const EXTRA_LEVELS_HPA = [600, 500, 400, 300]
export const HEIGHT_LEVELS_M = [10, 80, 120, 180]
/** Pressure levels closer than this to the ground are skipped (they'd sit among the height levels). */
export const MIN_LEVEL_AGL_M = 200
export const CEILING_COVER_PCT = 50 // "broken" or worse: more than half the sky
export const CLOUD_COVER_PCT = 20 // a noticeable layer

export const isaPressureHeightM = (pHpa: number): number => 44330.8 * (1 - (pHpa / 1013.25) ** 0.190263)

/** Base levels (to ~3 km) plus higher ones until one is above apogee + margin. */
export function levelsFor(apogeeMslM: number, marginM = 500): number[] {
  const levels = [...BASE_LEVELS_HPA]
  for (const p of EXTRA_LEVELS_HPA) {
    if (isaPressureHeightM(levels[levels.length - 1]) >= apogeeMslM + marginM) break
    levels.push(p)
  }
  return levels
}

export function requestParams(lat: number, lon: number, elevationM: number, levels: number[], days: number): Record<string, string> {
  const hourly = ['temperature_2m', 'dew_point_2m', 'cloud_cover', 'cloud_cover_low', 'precipitation_probability', 'visibility', 'surface_pressure', 'wind_gusts_10m']
  for (const h of HEIGHT_LEVELS_M) hourly.push(`wind_speed_${h}m`, `wind_direction_${h}m`)
  for (const p of levels) hourly.push(`wind_speed_${p}hPa`, `wind_direction_${p}hPa`, `geopotential_height_${p}hPa`, `cloud_cover_${p}hPa`)
  return {
    latitude: String(Number(lat.toFixed(4))),
    longitude: String(Number(lon.toFixed(4))),
    elevation: String(Number(elevationM.toFixed(1))),
    hourly: hourly.join(','),
    wind_speed_unit: 'ms',
    timezone: 'GMT',
    forecast_days: String(Math.round(days)),
  }
}

export const requestUrl = (params: Record<string, string>): string => `${OPENMETEO_BASE}?${new URLSearchParams(params).toString()}`

export interface OpenMeteoHour {
  timeMs: number
  windMs: number | null
  windFromDeg: number | null
  gustMs: number | null
  temperatureC: number | null
  dewpointC: number | null
  cloudCoverPct: number | null
  cloudLowPct: number | null
  precipPct: number | null
  visibilityM: number | null
  surfacePressurePa: number | null
  /** (height AGL m, speed m/s, FROM °) for every height/pressure level above the ground. */
  levels: [number, number, number][]
  /** Lowest level with ≥ 50 % cloud, AGL. */
  ceilingM: number | null
  /** Lowest level with ≥ 20 % cloud, AGL. */
  cloudBaseM: number | null
}

export const emptyOpenMeteoHour = (timeMs: number): OpenMeteoHour => ({
  timeMs,
  windMs: null,
  windFromDeg: null,
  gustMs: null,
  temperatureC: null,
  dewpointC: null,
  cloudCoverPct: null,
  cloudLowPct: null,
  precipPct: null,
  visibilityM: null,
  surfacePressurePa: null,
  levels: [],
  ceilingM: null,
  cloudBaseM: null,
})

/* eslint-disable @typescript-eslint/no-explicit-any */
export function parseForecast(data: any, fieldElevationM: number): OpenMeteoHour[] {
  const hourly: Record<string, (number | null)[]> = data?.hourly ?? {}
  const val = (key: string, i: number): number | null => {
    const seq = hourly[key]
    if (!seq || i >= seq.length || seq[i] === null || seq[i] === undefined) return null
    return Number(seq[i])
  }
  const levels = [...new Set(Object.keys(hourly).filter((k) => k.startsWith('geopotential_height_')).map((k) => parseInt(k.split('_')[2], 10)))].sort((a, b) => b - a)
  const times = (hourly.time ?? []) as unknown as string[]
  return times.map((stamp, i) => {
    const hour = emptyOpenMeteoHour(parseIsoUtc(stamp))
    hour.windMs = val('wind_speed_10m', i)
    hour.windFromDeg = val('wind_direction_10m', i)
    hour.gustMs = val('wind_gusts_10m', i)
    hour.temperatureC = val('temperature_2m', i)
    hour.dewpointC = val('dew_point_2m', i)
    hour.cloudCoverPct = val('cloud_cover', i)
    hour.cloudLowPct = val('cloud_cover_low', i)
    hour.precipPct = val('precipitation_probability', i)
    hour.visibilityM = val('visibility', i)
    const sp = val('surface_pressure', i)
    hour.surfacePressurePa = sp !== null ? sp * 100 : null
    for (const h of HEIGHT_LEVELS_M) {
      const s = val(`wind_speed_${h}m`, i)
      const d = val(`wind_direction_${h}m`, i)
      if (s !== null && d !== null) hour.levels.push([h, s, d])
    }
    for (const p of levels) {
      const gph = val(`geopotential_height_${p}hPa`, i)
      if (gph === null) continue
      const agl = gph - fieldElevationM
      const cover = val(`cloud_cover_${p}hPa`, i)
      if (agl > 0 && cover !== null) {
        if (cover >= CEILING_COVER_PCT && hour.ceilingM === null) hour.ceilingM = agl
        if (cover >= CLOUD_COVER_PCT && hour.cloudBaseM === null) hour.cloudBaseM = agl
      }
      const s = val(`wind_speed_${p}hPa`, i)
      const d = val(`wind_direction_${p}hPa`, i)
      if (agl >= MIN_LEVEL_AGL_M && s !== null && d !== null) hour.levels.push([agl, s, d])
    }
    hour.levels.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
    return hour
  })
}

export function profileFromLevels(levels: [number, number, number][], source: string): WindProfile | null {
  if (!levels.length) return null
  return WindProfile.fromSpeedDirection(
    levels.map((l) => l[0]),
    levels.map((l) => l[1]),
    levels.map((l) => l[2]),
    source,
  )
}

export async function getForecast(cache: WeatherCache, lat: number, lon: number, elevationM: number, apogeeAglM: number, days = 3, offline = false) {
  const url = requestUrl(requestParams(lat, lon, elevationM, levelsFor(elevationM + apogeeAglM), days))
  const fetched = await cache.getJson(url, { accept: 'application/json', offline })
  return { hours: parseForecast(fetched.data, elevationM), fetched }
}
