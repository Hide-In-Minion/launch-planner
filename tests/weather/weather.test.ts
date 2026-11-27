/**
 * Weather clients, parsed from real NWS and Open-Meteo responses recorded on 2026-11-19 for
 * the CRMRC area (no network needed).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { windVector } from '../../src/lib/geo'
import { WindProfile } from '../../src/lib/wind'
import { fetchConditions, hoursBetween, MemoryResponseStore, WeatherCache, WeatherError, type FetchLike } from '../../src/weather'
import {
  adjustProfile,
  conditionsAtmosphere,
  lclHeightM,
  manualConditions,
  mergeForecasts,
  withObservation,
  type HourlyConditions,
} from '../../src/weather/conditions'
import {
  observationCeilingM,
  observationLowestCloudM,
  parseDurationMs,
  parseGridpoint,
  parseIsoUtc,
  parseObservation,
  type NwsHour,
} from '../../src/weather/nws'
import { BASE_LEVELS_HPA, isaPressureHeightM, levelsFor, parseForecast, requestParams, type OpenMeteoHour } from '../../src/weather/openmeteo'
import { FIXTURES } from '../fixtures'
import { near } from '../helpers'

const FIELD_ELEV = 33.5
const load = (name: string) => JSON.parse(readFileSync(join(FIXTURES, 'weather', name), 'utf-8'))
const utc = (y: number, mo: number, d: number, h: number) => Date.UTC(y, mo - 1, d, h)

const ROUTES: Record<string, unknown> = {
  'https://api.weather.gov/points/44.8300,-73.1500': load('nws_points_44.83_-73.15.json'),
  'https://api.weather.gov/gridpoints/BTV/88,73': load('nws_gridpoint_BTV_88_73.json'),
  'https://api.weather.gov/gridpoints/BTV/88,73/stations': load('nws_stations_BTV_88_73.json'),
  'https://api.weather.gov/stations/KFSO/observations/latest': load('nws_observation_latest.json'),
  'https://api.open-meteo.com/v1/forecast': load('openmeteo_44.83_-73.15.json'),
}

/** Answers from recorded fixtures by URL (query ignored); anything else is a network error. */
function fakeFetch(routes: Record<string, unknown>) {
  const calls: { url: string; headers?: Record<string, string> }[] = []
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, headers: init?.headers })
    const key = url.split('?')[0]
    if (key in routes) return { ok: true, status: 200, json: async () => structuredClone(routes[key]) }
    throw new TypeError(`Failed to fetch ${url}`)
  }
  return { impl, calls }
}

describe('NWS', () => {
  it.each([
    ['PT1H', 1],
    ['PT18H', 18],
    ['P1D', 24],
    ['P3DT12H', 84],
  ])('parses the ISO duration %s', (text, hours) => {
    expect(parseDurationMs(text)).toBe(hours * 3.6e6)
  })

  it('reads times without an offset as UTC', () => {
    expect(parseIsoUtc('2026-11-19T12:00')).toBe(utc(2026, 11, 19, 12))
    expect(parseIsoUtc('2026-11-19T12:00:00+00:00')).toBe(utc(2026, 11, 19, 12))
    expect(parseIsoUtc('2026-11-19T07:00:00-05:00')).toBe(utc(2026, 11, 19, 12))
  })

  it('parses the first gridpoint hour', () => {
    const first = parseGridpoint(load('nws_gridpoint_BTV_88_73.json'))[0]
    expect(first.timeMs).toBe(utc(2026, 11, 19, 12))
    near(first.windMs!, 9.26 / 3.6) // km/h → m/s
    near(first.gustMs!, 16.668 / 3.6)
    expect(first.windFromDeg).toBe(180)
    expect(first.skyCoverPct).toBe(54)
    near(first.temperatureC!, 5)
    expect(first.precipPct).toBe(0)
    expect(first.ceilingM).toBeNull() // 7620 m means "no ceiling"
    expect(first.thunder).toBe(false)
  })

  it('expands gridpoint intervals into hours', () => {
    const byTime = new Map(parseGridpoint(load('nws_gridpoint_BTV_88_73.json')).map((h) => [h.timeMs, h]))
    // windDirection: 180° valid 12Z for 3 h, then 190° from 15Z for 6 h
    expect([12, 13, 14, 15, 20].map((h) => byTime.get(utc(2026, 11, 19, h))!.windFromDeg)).toEqual([180, 180, 180, 190, 190])
    expect(byTime.get(utc(2026, 11, 23, 0))!.weatherText).toBe('slight chance light rain')
  })

  it('parses the latest observation', () => {
    const obs = parseObservation(load('nws_observation_latest.json'))
    near(obs.windMs!, 9.36 / 3.6)
    expect(obs.windFromDeg).toBe(180)
    expect(obs.cloudLayers).toEqual([['CLR', null]])
    expect(observationCeilingM(obs)).toBeNull()
    expect(observationLowestCloudM(obs)).toBeNull()
    expect(obs.visibilityM).toBe(16090)
  })

  it('takes the lowest broken layer as the observed ceiling', () => {
    const obs = { ...parseObservation(load('nws_observation_latest.json')), cloudLayers: [['FEW', 600], ['BKN', 1500], ['OVC', 2400]] as [string, number][] }
    expect(observationCeilingM(obs)).toBe(1500)
    expect(observationLowestCloudM(obs)).toBe(600)
  })
})

describe('Open-Meteo', () => {
  it('builds the profile from pressure levels', () => {
    const hours = parseForecast(load('openmeteo_44.83_-73.15.json'), FIELD_ELEV)
    expect(hours).toHaveLength(48)
    const h = hours.find((x) => x.timeMs === utc(2026, 11, 19, 18))!
    expect([h.windMs, h.windFromDeg, h.gustMs]).toEqual([5.43, 189, 8.5])
    const heights = h.levels.map((lv) => lv[0])
    expect(heights.slice(0, 4)).toEqual([10, 80, 120, 180])
    near(heights[4], 420 - FIELD_ELEV) // 975 hPa; 1000 hPa (175 m AGL) is skipped
    expect([...heights].sort((a, b) => a - b)).toEqual(heights)
    expect(heights[heights.length - 1]).toBeGreaterThan(5000)
    expect(h.ceilingM).toBeNull() // a clear afternoon
    expect(h.cloudBaseM).toBeNull()
    near(h.surfacePressurePa!, 102070)
  })

  it('requests pressure levels up to apogee', () => {
    near(isaPressureHeightM(700), 3012.3, { abs: 1 })
    expect(levelsFor(400)).toEqual(BASE_LEVELS_HPA)
    // A 10,000 ft AGL flight at CRMRC (~3.1 km MSL) needs the 600 hPa level too.
    expect(levelsFor(3048 + FIELD_ELEV).at(-1)).toBe(600)
    const params = requestParams(44.83, -73.15, FIELD_ELEV, [850, 700], 3)
    expect(params.hourly).toContain('geopotential_height_700hPa')
    expect(params.wind_speed_unit).toBe('ms')
  })
})

describe('merging and manual input', () => {
  let n: NwsHour[]
  let o: OpenMeteoHour[]
  let hours: HourlyConditions[]
  beforeAll(() => {
    n = parseGridpoint(load('nws_gridpoint_BTV_88_73.json'))
    o = parseForecast(load('openmeteo_44.83_-73.15.json'), FIELD_ELEV)
    hours = mergeForecasts(n, o)
  })

  it('uses the NWS surface and Open-Meteo aloft', () => {
    const t = utc(2026, 11, 19, 18)
    const c = hours.find((h) => h.timeMs === t)!
    const nh = n.find((h) => h.timeMs === t)!
    const oh = o.find((h) => h.timeMs === t)!
    near(c.surfaceWindMs!, nh.windMs!)
    const wp = WindProfile.fromData(c.windProfile!)
    near(wp.speedDirectionAt(10)[0], nh.windMs!)
    near(wp.speedDirectionAt(180)[0], 8.49) // Open-Meteo 180 m
    expect(c.sources).toEqual(['NWS', 'Open-Meteo'])
    near(c.surfacePressurePa!, oh.surfacePressurePa!)
    expect(conditionsAtmosphere(c, FIELD_ELEV).density(0)).toBeLessThan(1.3)
  })

  it('falls back to Open-Meteo for hours without NWS data', () => {
    const early = hours[0] // 00Z: before the NWS grid starts
    expect(early.sources).toEqual(['Open-Meteo'])
    expect(early.surfaceWindMs).not.toBeNull()
    expect(early.windProfile).not.toBeNull()
  })

  it('swaps in the observed surface values', () => {
    const obs = parseObservation(load('nws_observation_latest.json'))
    const c = withObservation(hours[20], obs)
    near(c.surfaceWindMs!, 2.6)
    near(WindProfile.fromData(c.windProfile!).speedDirectionAt(10)[0], 2.6)
    expect(c.sources.at(-1)).toContain('KFSO observation')
  })

  it('blends a measured wind into the forecast aloft', () => {
    const base = hours[18]
    const c = manualConditions(base.timeMs, 6, 300, { gustMs: 9, base })
    expect(c.manual).toBe(true)
    const wp = WindProfile.fromData(c.windProfile!)
    const bp = WindProfile.fromData(base.windProfile!)
    const [speed, direction] = wp.speedDirectionAt(10)
    near(speed, 6)
    near(direction, 300)
    // Above ~1,000 ft the forecast winds aloft are kept as they were.
    for (const h of [300, 1000, 3000]) {
      near(wp.at(h)[0], bp.at(h)[0], { abs: 1e-9 })
      near(wp.at(h)[1], bp.at(h)[1], { abs: 1e-9 })
    }
    // Halfway up the blend, half of the surface correction remains.
    const de = windVector(6, 300)[0] - bp.at(10)[0]
    near(wp.at(155)[0] - bp.at(155)[0], 0.5 * de, { rel: 1e-6 })
  })

  it('does not inflate the winds aloft for a light forecast surface wind', () => {
    // A 3× stronger measured surface wind must not triple the wind 2,000 ft up.
    const out = adjustProfile(WindProfile.fromSpeedDirection([10, 600], [1, 8], [270, 270]), 3, 270)
    near(out.speedDirectionAt(10)[0], 3)
    near(out.speedDirectionAt(600)[0], 8)
  })

  it('keeps a manual wind constant without a forecast', () => {
    const c = manualConditions(utc(2026, 11, 21, 15), 4, 270, { ceilingM: 1200, temperatureC: 8 })
    const [s, d] = WindProfile.fromData(c.windProfile!).speedDirectionAt(2000)
    near(s, 4)
    near(d, 270)
    expect(c.ceilingM).toBe(1200)
    expect(c.ceilingSource).toBe('entered by hand')
    expect(c.temperatureC).toBe(8)
  })

  it('gives a calm forecast the measured wind near the ground', () => {
    const out = adjustProfile(WindProfile.constant(0.1, 0), 5, 90)
    const [s, d] = out.speedDirectionAt(5)
    near(s, 5)
    near(d, 90)
    near(out.speedDirectionAt(500)[0], 0.1)
  })

  it('estimates a cloud base from the dewpoint spread', () => {
    near(lclHeightM(10, 6), 500)
    expect(lclHeightM(5, 7)).toBe(0)
  })
})

describe('cache and the one-call fetch', () => {
  it('reuses fresh copies and falls back to stale ones', async () => {
    const f = fakeFetch({ ...ROUTES })
    let clock = 1_000_000
    const cache = new WeatherCache(new MemoryResponseStore(), { ttlMs: 900_000, fetchImpl: f.impl, now: () => clock })
    const url = 'https://api.weather.gov/gridpoints/BTV/88,73'
    const first = await cache.getJson(url)
    expect(first.fromCache).toBe(false)
    expect(f.calls).toHaveLength(1)
    const again = await cache.getJson(url)
    expect(again.fromCache).toBe(true)
    expect(again.stale).toBe(false)
    expect(f.calls).toHaveLength(1)
    // Expired and the network is down: use the saved copy, marked stale.
    clock += 2 * 3.6e6
    const down = fakeFetch({})
    const offlineCache = new WeatherCache(cache.store, { ttlMs: 900_000, fetchImpl: down.impl, now: () => clock })
    const stale = await offlineCache.getJson(url)
    expect(stale.fromCache).toBe(true)
    expect(stale.stale).toBe(true)
    expect((await offlineCache.getJson(url, { offline: true })).data).toEqual(first.data)
    await expect(offlineCache.getJson('https://api.weather.gov/never-fetched')).rejects.toBeInstanceOf(WeatherError)
  })

  it('sends no personal information', async () => {
    const f = fakeFetch(ROUTES)
    await new WeatherCache(new MemoryResponseStore(), { fetchImpl: f.impl }).getJson('https://api.weather.gov/gridpoints/BTV/88,73')
    expect(Object.keys(f.calls[0].headers ?? {})).toEqual(['Accept'])
  })

  it('fetches and merges end to end', async () => {
    const cache = new WeatherCache(new MemoryResponseStore(), { fetchImpl: fakeFetch(ROUTES).impl })
    const bundle = await fetchConditions(cache, 44.83, -73.15, FIELD_ELEV, 500)
    expect(bundle.timeZone).toBe('America/New_York')
    expect(bundle.observation!.stationId).toBe('KFSO')
    expect(bundle.messages).toEqual([])
    expect(bundle.hours.length).toBeGreaterThanOrEqual(48)
    const window = hoursBetween(bundle, utc(2026, 11, 19, 14), utc(2026, 11, 19, 21))
    expect(window).toHaveLength(8)
    expect(window.every((h) => h.windProfile !== null)).toBe(true)
  })

  it('survives an NWS outage', async () => {
    const routes = Object.fromEntries(Object.entries(ROUTES).filter(([k]) => k.includes('open-meteo')))
    const bundle = await fetchConditions(new WeatherCache(new MemoryResponseStore(), { fetchImpl: fakeFetch(routes).impl }), 44.83, -73.15, FIELD_ELEV, 500)
    expect(bundle.hours[0].sources).toEqual(['Open-Meteo'])
    expect(bundle.messages.some((m) => m.includes('NWS forecast unavailable'))).toBe(true)
  })

  it('asks for a field measurement when everything is down', async () => {
    await expect(fetchConditions(new WeatherCache(new MemoryResponseStore(), { fetchImpl: fakeFetch({}).impl }), 44.83, -73.15, FIELD_ELEV, 500)).rejects.toThrow(
      'Enter the wind you measure',
    )
  })

  it('works offline from the saved copies', async () => {
    const store = new MemoryResponseStore()
    let clock = 5_000_000
    await fetchConditions(new WeatherCache(store, { fetchImpl: fakeFetch(ROUTES).impl, now: () => clock }), 44.83, -73.15, FIELD_ELEV, 500)
    clock += 6 * 3.6e6
    const down = new WeatherCache(store, { fetchImpl: fakeFetch({}).impl, now: () => clock })
    const bundle = await fetchConditions(down, 44.83, -73.15, FIELD_ELEV, 500)
    expect(bundle.stale).toBe(true)
    expect(bundle.messages.some((m) => m.includes('no connection, using the copy saved 6.0 h ago'))).toBe(true)
    expect(bundle.hours.length).toBeGreaterThanOrEqual(48)
  })
})
