/**
 * Hour-by-hour launch conditions: NWS for the surface, Open-Meteo for the winds aloft.
 *
 * Merging rule, for each UTC hour:
 *   - Surface wind, gusts, sky cover, precipitation chance, temperature, dewpoint,
 *     visibility, ceiling and thunder come from the NWS forecast for the pad when it has
 *     them (it's the official forecast), otherwise from Open-Meteo.
 *   - The wind profile starts with that surface wind at 10 m and continues with
 *     Open-Meteo's 80/120/180 m winds and pressure levels up past apogee.
 *   - Cloud base: the NWS ceiling if given, otherwise Open-Meteo's pressure-level clouds.
 *     If neither shows cloud but low cloud is forecast, we use the dewpoint-spread estimate
 *
 *         h_base ≈ 125 m · (T − Td)      (about 400 ft per °C; for cumulus bases)
 *
 * Every value records where it came from.
 */

import { Atmosphere } from '../lib/atmosphere'
import { windVector } from '../lib/geo'
import { cToK } from '../lib/units'
import { WindProfile, type WindProfileData } from '../lib/wind'
import { emptyNwsHour, observationCeilingM, observationLowestCloudM, type NwsHour, type NwsObservation } from './nws'
import { CLOUD_COVER_PCT, emptyOpenMeteoHour, profileFromLevels, type OpenMeteoHour } from './openmeteo'

export const SURFACE_HEIGHT_M = 10
/** Height over which a surface measurement is blended into the forecast winds aloft (~1,000 ft). */
export const BLEND_TOP_M = 300

export interface HourlyConditions {
  /** UTC, unix ms, on the hour. */
  timeMs: number
  /** 10 m wind. */
  surfaceWindMs: number | null
  surfaceWindFromDeg: number | null
  gustMs: number | null
  skyCoverPct: number | null
  precipPct: number | null
  temperatureC: number | null
  dewpointC: number | null
  visibilityM: number | null
  surfacePressurePa: number | null
  thunder: boolean
  weatherText: string | null
  /** AGL; lowest layer covering more than half the sky. */
  ceilingM: number | null
  ceilingSource: string
  /** AGL; lowest noticeable layer (may be scattered). */
  cloudBaseM: number | null
  cloudSource: string
  windProfile: WindProfileData | null
  sources: string[]
  manual: boolean
}

export const emptyConditions = (timeMs: number): HourlyConditions => ({
  timeMs,
  surfaceWindMs: null,
  surfaceWindFromDeg: null,
  gustMs: null,
  skyCoverPct: null,
  precipPct: null,
  temperatureC: null,
  dewpointC: null,
  visibilityM: null,
  surfacePressurePa: null,
  thunder: false,
  weatherText: null,
  ceilingM: null,
  ceilingSource: '',
  cloudBaseM: null,
  cloudSource: '',
  windProfile: null,
  sources: [],
  manual: false,
})

/** The atmosphere for this hour: ISA anchored at the forecast surface temperature and pressure. */
export function conditionsAtmosphere(c: HourlyConditions, siteElevationM: number): Atmosphere {
  return new Atmosphere({
    siteElevationM,
    surfaceTemperatureK: c.temperatureC !== null ? cToK(c.temperatureC) : null,
    surfacePressurePa: c.surfacePressurePa,
  })
}

/** The wind profile for the hour, or a constant surface wind when there's no profile. */
export function conditionsWind(c: HourlyConditions): WindProfile | null {
  if (c.windProfile) return WindProfile.fromData(c.windProfile)
  if (c.surfaceWindMs !== null && c.surfaceWindFromDeg !== null) return WindProfile.constant(c.surfaceWindMs, c.surfaceWindFromDeg, 'surface wind only')
  return null
}

/** Lifting-condensation-level estimate of a cumulus base: 125 m per °C of dewpoint spread. */
export const lclHeightM = (temperatureC: number, dewpointC: number): number => 125 * Math.max(temperatureC - dewpointC, 0)

export function buildProfile(surfaceMs: number | null, surfaceFromDeg: number | null, om: OpenMeteoHour | null, source: string): WindProfile | null {
  let levels = (om?.levels ?? []).filter((lv) => lv[0] > SURFACE_HEIGHT_M)
  if (surfaceMs !== null && surfaceFromDeg !== null) levels = [[SURFACE_HEIGHT_M, surfaceMs, surfaceFromDeg], ...levels]
  else if (om) levels = [...om.levels]
  return profileFromLevels(levels, source)
}

/** [value, source] of the first pair whose value isn't null. */
function first<T>(...pairs: [T | null, string][]): [T | null, string] {
  for (const [value, src] of pairs) if (value !== null && value !== undefined) return [value, src]
  return [null, '']
}

export function mergeHour(timeMs: number, nws: NwsHour | null, om: OpenMeteoHour | null): HourlyConditions {
  const n = nws ?? emptyNwsHour(timeMs)
  const o = om ?? emptyOpenMeteoHour(timeMs)
  const c = emptyConditions(timeMs)
  const [wind, wsrc] = first<number>([n.windMs, 'NWS'], [o.windMs, 'Open-Meteo'])
  const [direction] = first<number>([n.windMs !== null ? n.windFromDeg : null, 'NWS'], [o.windFromDeg, 'Open-Meteo'])
  c.surfaceWindMs = wind
  c.surfaceWindFromDeg = direction
  c.gustMs = first<number>([n.gustMs, 'NWS'], [o.gustMs, 'Open-Meteo'])[0]
  c.skyCoverPct = first<number>([n.skyCoverPct, 'NWS'], [o.cloudCoverPct, 'Open-Meteo'])[0]
  c.precipPct = first<number>([n.precipPct, 'NWS'], [o.precipPct, 'Open-Meteo'])[0]
  c.temperatureC = first<number>([n.temperatureC, 'NWS'], [o.temperatureC, 'Open-Meteo'])[0]
  c.dewpointC = first<number>([n.dewpointC, 'NWS'], [o.dewpointC, 'Open-Meteo'])[0]
  c.visibilityM = first<number>([n.visibilityM, 'NWS'], [o.visibilityM, 'Open-Meteo'])[0]
  c.surfacePressurePa = o.surfacePressurePa
  c.thunder = n.thunder
  c.weatherText = n.weatherText
  ;[c.ceilingM, c.ceilingSource] = first<number>([n.ceilingM, 'NWS forecast ceiling'], [o.ceilingM, 'Open-Meteo pressure-level cloud (estimate)'])
  ;[c.cloudBaseM, c.cloudSource] = first<number>([o.cloudBaseM, 'Open-Meteo pressure-level cloud (estimate)'], [c.ceilingM, c.ceilingSource])
  if (c.cloudBaseM === null && (o.cloudLowPct ?? 0) >= CLOUD_COVER_PCT && c.temperatureC !== null && c.dewpointC !== null) {
    c.cloudBaseM = lclHeightM(c.temperatureC, c.dewpointC)
    c.cloudSource = 'dewpoint-spread estimate (125 m per °C)'
  }
  c.sources = [
    ['NWS', nws !== null],
    ['Open-Meteo', om !== null],
  ]
    .filter(([, present]) => present)
    .map(([s]) => s as string)
  const label = c.sources.join(' + ') || 'no data'
  c.windProfile = buildProfile(wind, direction, om, om ? `${wsrc || 'forecast'} surface, Open-Meteo aloft` : label)?.toData() ?? null
  return c
}

export function mergeForecasts(nwsHours: NwsHour[], omHours: OpenMeteoHour[]): HourlyConditions[] {
  const byNws = new Map(nwsHours.map((h) => [h.timeMs, h]))
  const byOm = new Map(omHours.map((h) => [h.timeMs, h]))
  const times = [...new Set([...byNws.keys(), ...byOm.keys()])].sort((a, b) => a - b)
  return times.map((t) => mergeHour(t, byNws.get(t) ?? null, byOm.get(t) ?? null))
}

/**
 * Match a forecast profile to a wind measured at the surface.
 *
 * The difference between measured and forecast wind at 10 m is added near the ground and
 * tapered linearly to zero at blendTopM:
 *
 *     W(h) = W_fcst(h) + w(h) · (W_meas − W_fcst(10 m)),   w = 1 below 10 m, 0 above blendTopM
 *
 * Above that the forecast winds aloft are kept unchanged, because one surface reading says
 * little about the wind 1,000 ft up. (Scaling the whole profile by V_meas / V_fcst instead
 * would blow up the winds aloft whenever the forecast surface wind is light.)
 */
export function adjustProfile(profile: WindProfile, windMs: number, fromDeg: number, blendTopM = BLEND_TOP_M): WindProfile {
  const [me, mn] = windVector(windMs, fromDeg)
  const [fe, fn] = profile.at(SURFACE_HEIGHT_M)
  const de = me - fe
  const dn = mn - fn
  const heights = [...new Set([...profile.heightAglM, 0, SURFACE_HEIGHT_M, 0.5 * blendTopM, blendTopM])].sort((a, b) => a - b)
  const e: number[] = []
  const n: number[] = []
  for (const h of heights) {
    const [pe, pn] = profile.at(h)
    const w = Math.min(1, Math.max(0, (blendTopM - h) / (blendTopM - SURFACE_HEIGHT_M)))
    e.push(pe + w * de)
    n.push(pn + w * dn)
  }
  return new WindProfile(heights, e, n, `field measurement blended into ${profile.source || 'forecast'} (to ${Math.round(blendTopM)} m)`)
}

/** Copy of an hour with the station's measured surface wind and cloud heights swapped in. */
export function withObservation(c: HourlyConditions, obs: NwsObservation): HourlyConditions {
  const out: HourlyConditions = { ...c, sources: [...c.sources] }
  const label = `${obs.stationId ?? 'station'} observation`
  if (obs.windMs !== null && obs.windFromDeg !== null) {
    if (c.windProfile && c.surfaceWindMs) out.windProfile = adjustProfile(WindProfile.fromData(c.windProfile), obs.windMs, obs.windFromDeg).toData()
    else out.windProfile = WindProfile.constant(obs.windMs, obs.windFromDeg, label).toData()
    out.surfaceWindMs = obs.windMs
    out.surfaceWindFromDeg = obs.windFromDeg
  }
  if (obs.gustMs !== null) out.gustMs = obs.gustMs
  if (obs.cloudLayers.length) {
    out.ceilingM = observationCeilingM(obs)
    out.ceilingSource = label
    out.cloudBaseM = observationLowestCloudM(obs)
    out.cloudSource = label
  }
  if (obs.visibilityM !== null) out.visibilityM = obs.visibilityM
  out.sources.push(label)
  return out
}

export interface ManualOverrides {
  gustMs?: number | null
  temperatureC?: number | null
  skyCoverPct?: number | null
  ceilingM?: number | null
  precipPct?: number | null
  visibilityM?: number | null
}

/**
 * Conditions from a field measurement (or when the APIs are down).
 *
 * With a forecast `base` and keepForecastShape, the measurement is blended into the
 * forecast profile near the ground (see adjustProfile) and the forecast winds aloft are
 * kept. Otherwise the wind is constant with height.
 */
export function manualConditions(
  timeMs: number,
  windMs: number,
  windFromDeg: number,
  opts: ManualOverrides & { base?: HourlyConditions | null; keepForecastShape?: boolean } = {},
): HourlyConditions {
  const base = opts.base ?? null
  const c: HourlyConditions = base ? { ...base, sources: [...base.sources] } : emptyConditions(timeMs)
  c.timeMs = timeMs
  c.manual = true
  c.surfaceWindMs = windMs
  c.surfaceWindFromDeg = windFromDeg
  if (opts.gustMs !== undefined && opts.gustMs !== null) c.gustMs = opts.gustMs
  if (base && (opts.keepForecastShape ?? true) && base.windProfile) {
    c.windProfile = adjustProfile(WindProfile.fromData(base.windProfile), windMs, windFromDeg).toData()
  } else {
    c.windProfile = WindProfile.constant(windMs, windFromDeg, 'measured at field (constant with height)').toData()
  }
  if (opts.temperatureC !== undefined && opts.temperatureC !== null) c.temperatureC = opts.temperatureC
  if (opts.skyCoverPct !== undefined && opts.skyCoverPct !== null) c.skyCoverPct = opts.skyCoverPct
  if (opts.precipPct !== undefined && opts.precipPct !== null) c.precipPct = opts.precipPct
  if (opts.visibilityM !== undefined && opts.visibilityM !== null) c.visibilityM = opts.visibilityM
  if (opts.ceilingM !== undefined && opts.ceilingM !== null) {
    c.ceilingM = opts.ceilingM
    c.ceilingSource = 'entered by hand'
    c.cloudBaseM = opts.ceilingM
    c.cloudSource = 'entered by hand'
  }
  c.sources = [...(base?.sources ?? []), 'field measurement']
  return c
}
