/**
 * Go / no-go checks. Each check is PASS, WARN, FAIL or N/A, with a plain-language reason.
 *
 * Thresholds are editable in the app (Settings on the Planner page). Each default names
 * where it comes from. Those marked "planning default" or "rule of thumb" are judgment
 * calls: set them to your own and your club's standards.
 *
 * Overall result:
 *     any FAIL                                       → NO-GO
 *     any WARN, or a required check with no data     → CAUTION
 *     otherwise                                      → GO
 *
 * This is a planning aid. The RSO makes the call at the field.
 */

import { compassPoint } from '../lib/geo'
import { mToFt, mToMiles, msToFps, msToMph } from '../lib/units'
import { activePhases } from '../model/descent'
import type { Prediction } from '../model/predict'
import type { SimAnalysis } from '../ork/flightdata'
import type { EllipseHazard, HazardDistance } from '../sites/hazards'
import { waiverCeilingAglM, type Site } from '../sites/site'
import type { HourlyConditions } from '../weather/conditions'

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'n/a'
export type Overall = 'GO' | 'CAUTION' | 'NO-GO'

export interface Threshold {
  key: string
  label: string
  default: number
  unit: string
  source: string
}

export const THRESHOLDS: Threshold[] = [
  { key: 'wind_warn_mph', label: 'Surface wind: caution above', default: 15, unit: 'mph', source: 'Planning default' },
  { key: 'wind_fail_mph', label: 'Surface wind: no-go above', default: 20, unit: 'mph', source: 'NAR High Power Rocketry Safety Code' },
  { key: 'gust_warn_mph', label: 'Gusts: caution above', default: 20, unit: 'mph', source: "Shown separately; the RSO's call" },
  { key: 'cloud_margin_ft', label: 'Required gap between apogee and cloud base', default: 500, unit: 'ft', source: 'Planning default' },
  {
    key: 'ceiling_cover_pct',
    label: 'Sky cover above which a cloud layer is a ceiling',
    default: 50,
    unit: '%',
    source: 'FAR 101.25(a): no launch where clouds cover more than 5/10 of the sky',
  },
  { key: 'visibility_fail_mi', label: 'Visibility: no-go below', default: 5, unit: 'mi', source: 'FAR 101.25(b)' },
  { key: 'precip_warn_pct', label: 'Precipitation chance: caution above', default: 20, unit: '%', source: 'Planning default' },
  { key: 'precip_fail_pct', label: 'Precipitation chance: no-go above', default: 50, unit: '%', source: 'Planning default' },
  { key: 'waiver_warn_pct', label: 'Apogee: caution above this % of the waiver', default: 90, unit: '%', source: 'Planning default' },
  { key: 'rail_exit_warn_fps', label: 'Rail exit speed: caution below', default: 52, unit: 'ft/s', source: 'Common HPR guideline' },
  { key: 'aoa_warn_deg', label: 'Rail-exit angle of attack: caution above', default: 15, unit: '°', source: 'Rule of thumb (exit speed at least ~4× the wind)' },
  { key: 'aoa_fail_deg', label: 'Rail-exit angle of attack: no-go above', default: 20, unit: '°', source: 'Rule of thumb' },
  { key: 'stab_fail_cal', label: 'Stability: no-go below', default: 0.5, unit: 'cal', source: 'Rule of thumb' },
  { key: 'stab_low_cal', label: 'Stability: caution below', default: 1, unit: 'cal', source: 'Classic 1-caliber minimum' },
  { key: 'stab_high_cal', label: 'Stability: caution above (overstable, weathercocks hard)', default: 3, unit: 'cal', source: 'Rule of thumb' },
  { key: 'stab_low_pct', label: 'Stability: caution below this % of length', default: 10, unit: '%', source: 'Rule of thumb' },
  { key: 'stab_high_pct', label: 'Stability: caution above this % of length', default: 20, unit: '%', source: 'Rule of thumb' },
  { key: 'delay_primary_warn_s', label: 'Motor ejection deploying a chute: caution if this far from apogee', default: 1, unit: 's', source: 'Planning default' },
  { key: 'delay_primary_fail_s', label: 'Motor ejection deploying a chute: no-go if this far from apogee', default: 3, unit: 's', source: 'Planning default' },
  { key: 'delay_backup_late_s', label: 'Backup motor ejection: caution if later than apogee +', default: 3, unit: 's', source: 'Planning default' },
  { key: 'delay_backup_early_s', label: 'Backup motor ejection: no-go if earlier than apogee −', default: 1, unit: 's', source: 'Firing on the way up deploys at speed' },
  { key: 'ground_warn_fps', label: 'Ground hit speed: caution above', default: 20, unit: 'ft/s', source: 'Planning default' },
  { key: 'ground_fail_fps', label: 'Ground hit speed: no-go above', default: 30, unit: 'ft/s', source: 'Planning default (well past the 20–25 ft/s caution band)' },
]

export type Thresholds = Record<string, number>

export const defaultThresholds = (): Thresholds => Object.fromEntries(THRESHOLDS.map((t) => [t.key, t.default]))

/** Stored values merged over the defaults; unknown keys and non-numbers are dropped. */
export function sanitizeThresholds(stored: unknown): Thresholds {
  const values = defaultThresholds()
  if (stored && typeof stored === 'object') {
    for (const [k, v] of Object.entries(stored as Record<string, unknown>)) {
      if (k in values && typeof v === 'number' && Number.isFinite(v)) values[k] = v
    }
  }
  return values
}

export interface CheckResult {
  key: string
  name: string
  status: CheckStatus
  value: string
  detail: string
  source: string
  required: boolean
}

export interface GoNoGo {
  overall: Overall
  results: CheckResult[]
}

const result = (key: string, name: string, status: CheckStatus, value: string, detail: string, source = '', required = true): CheckResult => ({
  key,
  name,
  status,
  value,
  detail,
  source,
  required,
})

/** Failures first, then cautions, then missing required data. */
export function reasons(g: GoNoGo): string[] {
  const order: Record<string, number> = { fail: 0, warn: 1, 'n/a': 2 }
  return g.results
    .filter((r) => r.status === 'fail' || r.status === 'warn' || (r.status === 'n/a' && r.required))
    .sort((a, b) => order[a.status] - order[b.status])
    .map((r) => `${r.name}: ${r.detail}`)
}

export function overallStatus(results: CheckResult[]): Overall {
  if (results.some((r) => r.status === 'fail')) return 'NO-GO'
  if (results.some((r) => r.status === 'warn' || (r.status === 'n/a' && r.required))) return 'CAUTION'
  return 'GO'
}

function higherIsWorse(value: number, warn: number | null, fail: number | null): CheckStatus {
  if (fail !== null && value > fail) return 'fail'
  if (warn !== null && value > warn) return 'warn'
  return 'pass'
}

export const fmtFt = (m: number): string => `${Math.round(mToFt(m)).toLocaleString('en-US')} ft`
const g = (x: number): string => String(+x.toPrecision(6))
const signed = (x: number, digits: number): string => `${x >= 0 ? '+' : ''}${x.toFixed(digits)}`

// ---------------------------------------------------------------------------
// Individual checks
// ---------------------------------------------------------------------------

export function checkSurfaceWind(c: HourlyConditions | null, t: Thresholds): CheckResult {
  const src = 'NAR HPR Safety Code: no launch above 20 mph'
  if (!c || c.surfaceWindMs === null) return result('wind', 'Surface wind', 'n/a', '–', 'No surface wind data.', src)
  const mph = msToMph(c.surfaceWindMs)
  const direction = c.surfaceWindFromDeg !== null ? ` from ${compassPoint(c.surfaceWindFromDeg)} (${c.surfaceWindFromDeg.toFixed(0)}°)` : ''
  const status = higherIsWorse(mph, t.wind_warn_mph, t.wind_fail_mph)
  return result('wind', 'Surface wind', status, `${mph.toFixed(0)} mph${direction}`, `${mph.toFixed(0)} mph sustained${direction}; limit ${t.wind_fail_mph.toFixed(0)} mph.`, src)
}

export function checkGusts(c: HourlyConditions | null, t: Thresholds): CheckResult {
  if (!c || c.gustMs === null) return result('gust', 'Gusts', 'n/a', '–', 'No gust forecast.', '', false)
  const mph = msToMph(c.gustMs)
  return result(
    'gust',
    'Gusts',
    mph > t.gust_warn_mph ? 'warn' : 'pass',
    `${mph.toFixed(0)} mph`,
    `Gusts to ${mph.toFixed(0)} mph (caution above ${t.gust_warn_mph.toFixed(0)} mph).`,
    'Shown separately from sustained wind',
  )
}

export function checkClouds(c: HourlyConditions | null, apogeeM: number | null, t: Thresholds): CheckResult {
  const src = 'FAR 101.25: not into clouds, nor where clouds cover more than 5/10 of the sky'
  const name = 'Clouds vs. apogee'
  if (!c || apogeeM === null) return result('clouds', name, 'n/a', '–', 'No cloud data or no apogee.', src)
  const need = apogeeM + t.cloud_margin_ft * 0.3048
  const sky = c.skyCoverPct
  const skyTxt = sky !== null ? `${sky.toFixed(0)}% sky cover` : 'sky cover unknown'
  if (c.ceilingM !== null && c.ceilingM < need) {
    return result('clouds', name, 'fail', `ceiling ${fmtFt(c.ceilingM)}`, `Ceiling ${fmtFt(c.ceilingM)} AGL (${c.ceilingSource}) is below apogee + margin (${fmtFt(need)}).`, src)
  }
  if (c.cloudBaseM !== null && c.cloudBaseM < need) {
    if (sky !== null && sky > t.ceiling_cover_pct) {
      return result(
        'clouds',
        name,
        'fail',
        `clouds ${fmtFt(c.cloudBaseM)}`,
        `Clouds at ~${fmtFt(c.cloudBaseM)} AGL (${c.cloudSource}) with ${skyTxt}, below apogee + margin (${fmtFt(need)}).`,
        src,
      )
    }
    return result(
      'clouds',
      name,
      'warn',
      `clouds ${fmtFt(c.cloudBaseM)}`,
      `Scattered cloud at ~${fmtFt(c.cloudBaseM)} AGL (${c.cloudSource}) is below apogee + margin (${fmtFt(need)}). Launch only through a clear gap.`,
      src,
    )
  }
  if (sky !== null && sky > t.ceiling_cover_pct && c.ceilingM === null && c.cloudBaseM === null) {
    return result('clouds', name, 'warn', skyTxt, `${skyTxt} but no cloud height; confirm the base is above ${fmtFt(need)}.`, src)
  }
  if (sky === null && c.ceilingM === null && c.cloudBaseM === null) return result('clouds', name, 'n/a', '–', 'No cloud information.', src)
  return result('clouds', name, 'pass', skyTxt, `No cloud forecast below apogee + margin (${fmtFt(need)}); ${skyTxt}.`, src)
}

export function checkVisibility(c: HourlyConditions | null, t: Thresholds): CheckResult {
  const src = 'FAR 101.25(b): at least 5 statute miles'
  if (!c || c.visibilityM === null) return result('visibility', 'Visibility', 'n/a', '–', 'No visibility forecast.', src, false)
  const mi = mToMiles(c.visibilityM)
  return result('visibility', 'Visibility', mi < t.visibility_fail_mi ? 'fail' : 'pass', `${mi.toFixed(0)} mi`, `${mi.toFixed(1)} mi (minimum ${t.visibility_fail_mi.toFixed(0)} mi).`, src)
}

export function checkPrecip(c: HourlyConditions | null, t: Thresholds): CheckResult {
  const name = 'Precipitation / thunder'
  if (c && c.thunder) return result('precip', name, 'fail', 'thunder', `Thunder in the forecast (${c.weatherText}).`, 'No launching near thunderstorms')
  if (!c || c.precipPct === null) return result('precip', name, 'n/a', '–', 'No precipitation forecast.', '', false)
  const extra = c.weatherText ? ` (${c.weatherText})` : ''
  return result(
    'precip',
    name,
    higherIsWorse(c.precipPct, t.precip_warn_pct, t.precip_fail_pct),
    `${c.precipPct.toFixed(0)}%`,
    `${c.precipPct.toFixed(0)}% chance of precipitation${extra}.`,
    'Planning default',
  )
}

export function checkWaiver(apogeeM: number | null, site: Site, t: Thresholds): CheckResult {
  const ceiling = waiverCeilingAglM(site)
  const src = `Site waiver: ${fmtFt(site.waiverCeilingM)} ${site.waiverReference}`
  const name = 'Apogee vs. waiver'
  if (apogeeM === null || ceiling <= 0) return result('waiver', name, 'n/a', '–', 'No apogee or no waiver set.', src)
  const pct = (100 * apogeeM) / ceiling
  const status: CheckStatus = pct >= 100 ? 'fail' : pct > t.waiver_warn_pct ? 'warn' : 'pass'
  return result('waiver', name, status, `${fmtFt(apogeeM)} (${pct.toFixed(0)}%)`, `Apogee ${fmtFt(apogeeM)} AGL is ${pct.toFixed(0)}% of the ${fmtFt(ceiling)} AGL waiver.`, src)
}

export function checkRailExit(p: Prediction | null, railName: string | null, t: Thresholds): CheckResult[] {
  const src = 'Common HPR guideline'
  if (!p || !p.rail || p.rail.velocityMs === null) {
    const why = !p || !p.rail ? 'No rail selected.' : `Rail-exit speed unknown (${p.rail.method}).`
    return [result('rail_exit', 'Rail exit speed', 'n/a', '–', why, src), result('rail_aoa', 'Rail-exit angle of attack', 'n/a', '–', why)]
  }
  const r = p.rail
  const fps = msToFps(r.velocityMs!)
  const rail = railName && railName.includes('ft') ? railName : `${mToFt(r.railLengthM).toFixed(0)} ft rail`
  const how =
    r.method === 'sim time series'
      ? ''
      : r.method === "sim time series (past the sim's rail end, free-flight speed)"
        ? ' Read from the sim past the end of its shorter rail.'
        : ` (${r.method}).`
  const out = [
    result(
      'rail_exit',
      'Rail exit speed',
      fps < t.rail_exit_warn_fps ? 'warn' : 'pass',
      `${fps.toFixed(0)} ft/s`,
      `${fps.toFixed(0)} ft/s off the ${rail} (guideline ${t.rail_exit_warn_fps.toFixed(0)} ft/s).${how}`,
      src,
    ),
  ]
  if (r.aoaDeg === null) out.push(result('rail_aoa', 'Rail-exit angle of attack', 'n/a', '–', 'No surface wind.'))
  else {
    const gust = r.aoaGustDeg !== null ? `; ${r.aoaGustDeg.toFixed(0)}° in gusts` : ''
    out.push(
      result(
        'rail_aoa',
        'Rail-exit angle of attack',
        higherIsWorse(r.aoaDeg, t.aoa_warn_deg, t.aoa_fail_deg),
        `${r.aoaDeg.toFixed(0)}°`,
        `atan(wind / exit speed) = ${r.aoaDeg.toFixed(0)}° sustained${gust}.`,
        'Rule of thumb (exit speed at least ~4× the wind)',
      ),
    )
  }
  return out
}

export function checkStability(a: SimAnalysis | null, t: Thresholds): CheckResult {
  const src = 'Rule of thumb'
  const name = 'Stability margin'
  if (!a || a.stabilityRailExitCal === null) return result('stability', name, 'n/a', '–', 'No stability data in the sim.', src)
  const low = a.stabilityMinCal ?? a.stabilityRailExitCal
  let status: CheckStatus = 'pass'
  const why: string[] = []
  if (low < t.stab_fail_cal) {
    status = 'fail'
    why.push(`minimum ${low.toFixed(2)} cal is below ${t.stab_fail_cal.toFixed(1)} cal`)
  } else if (low < t.stab_low_cal) {
    status = 'warn'
    why.push(`minimum ${low.toFixed(2)} cal is below ${t.stab_low_cal.toFixed(1)} cal`)
  }
  if (a.stabilityRailExitCal > t.stab_high_cal) {
    if (status === 'pass') status = 'warn'
    why.push(`${a.stabilityRailExitCal.toFixed(2)} cal at rail exit is overstable (above ${t.stab_high_cal.toFixed(1)} cal; it will weathercock hard)`)
  }
  const pct = a.stabilityMinPct ?? a.stabilityRailExitPct
  if (pct !== null && !(t.stab_low_pct <= pct && pct <= t.stab_high_pct)) {
    if (status === 'pass') status = 'warn'
    why.push(`${pct.toFixed(2)}% of length is outside ${t.stab_low_pct.toFixed(0)}–${t.stab_high_pct.toFixed(0)}%`)
  }
  const value = `${a.stabilityRailExitCal.toFixed(2)} cal${a.stabilityRailExitPct !== null ? ` / ${a.stabilityRailExitPct.toFixed(2)}%` : ''}`
  let detail = `At rail exit ${value}; minimum in powered flight ${low.toFixed(2)} cal.`
  if (why.length) {
    const text = why.join('; ')
    detail += ` ${text.charAt(0).toUpperCase()}${text.slice(1)}.`
  }
  return result('stability', name, status, value, detail, src)
}

export function checkMotorDelay(a: SimAnalysis | null, t: Thresholds): CheckResult {
  const name = 'Motor delay vs. apogee'
  if (!a) return result('delay', name, 'n/a', '–', 'No simulation.')
  if (a.motorPlugged) {
    if (a.motorEjectionPrimary) return result('delay', name, 'fail', 'plugged', 'Motor is plugged but a chute is set to deploy on motor ejection.')
    return result('delay', name, 'pass', 'plugged', 'Plugged motor; deployment is electronic.')
  }
  const dt = a.ejectionAfterApogeeS
  if (dt === null) return result('delay', name, 'n/a', '–', 'Ejection timing unknown (no burnout time or delay).')
  const v = a.ejectionVelocityMs !== null ? `, at ${msToFps(a.ejectionVelocityMs).toFixed(0)} ft/s` : ''
  const when = `${Math.abs(dt).toFixed(1)} s ${dt >= 0 ? 'after' : 'before'} apogee`
  const base =
    a.optimumDelayS !== null
      ? `Ejection fires ${when}${v} (delay ${g(a.motorDelayS ?? 0)} s, optimum ${a.optimumDelayS.toFixed(1)} s)`
      : `Ejection fires ${when}${v}`
  if (a.motorEjectionPrimary) {
    return result('delay', name, higherIsWorse(Math.abs(dt), t.delay_primary_warn_s, t.delay_primary_fail_s), `${signed(dt, 1)} s`, `${base}; it deploys the recovery.`)
  }
  let status: CheckStatus = 'pass'
  if (dt < -t.delay_backup_early_s) status = 'fail'
  else if (dt < 0 || dt > t.delay_backup_late_s) status = 'warn'
  return result('delay', name, status, `${signed(dt, 1)} s`, `${base}; it's the backup to electronic deployment.`)
}

export function checkGroundHit(p: Prediction | null, t: Thresholds): CheckResult {
  if (!p) return result('ground', 'Ground hit speed', 'n/a', '–', 'No prediction.')
  const fps = msToFps(p.full.groundSpeedMs)
  // Every phase that opens during the descent is still open at touchdown; the last one lands.
  const active = activePhases(p.model.phases, p.apogee.altitudeM)
  const under = active[active.length - 1][0].name
  return result('ground', 'Ground hit speed', higherIsWorse(fps, t.ground_warn_fps, t.ground_fail_fps), `${fps.toFixed(0)} ft/s`, `${fps.toFixed(0)} ft/s under ${under}.`, 'Planning default')
}

const pct = (f: number): string => (f > 0 && f < 0.005 ? '<1%' : `${Math.round(100 * f)}%`)

/**
 * Hazards are rated on the 95 % landing ellipse when the Monte Carlo has run (its edge is
 * the conservative boundary of the landing area), otherwise on the predicted landing point.
 */
export function checkHazards(points: HazardDistance[], ellipses: EllipseHazard[] | null = null): CheckResult[] {
  return points.map((h) => {
    const name = `Hazard: ${h.hazard.name}`
    const key = `hazard:${h.hazard.id}`
    const limits = `caution < ${fmtFt(h.hazard.warnM)}, no-go < ${fmtFt(h.hazard.failM)}`
    if (h.distanceM === null) return result(key, name, 'n/a', 'not drawn', 'Not drawn yet; add it on the Sites page.', limits)
    const point = h.inside ? 'inside it' : `${fmtFt(h.distanceM)} away`
    const e = ellipses?.find((x) => x.hazard.id === h.hazard.id)
    if (e && e.ellipseDistanceM !== null) {
      const edge = e.overlaps ? 'overlaps it' : `comes within ${fmtFt(e.ellipseDistanceM)}`
      let share = ''
      if (e.fracFail !== null && e.fracWarn !== null) {
        share = ` ${pct(e.fracFail)} of simulated landings fall inside the no-go margin, ${pct(e.fracWarn)} inside the caution margin.`
      }
      // The worse of the point and ellipse ratings counts.
      const rank: Record<CheckStatus, number> = { 'n/a': 0, pass: 1, warn: 2, fail: 3 }
      const status = rank[h.status] > rank[e.status] ? h.status : e.status
      return result(
        key,
        name,
        status,
        e.overlaps ? 'overlaps' : fmtFt(e.ellipseDistanceM),
        `The 95% landing ellipse ${edge}; the predicted landing is ${point} (${limits}).${share}`,
        limits,
      )
    }
    return result(key, name, h.status, h.inside ? 'inside' : fmtFt(h.distanceM), `Predicted landing is ${point} (${limits}).`, limits)
  })
}

export function checkInputs(a: SimAnalysis | null, p: Prediction | null, site: Site): CheckResult[] {
  const out: CheckResult[] = []
  if (a && a.issues.some((i) => i.message.startsWith('Out of date'))) {
    out.push(result('sim_outdated', 'Simulation data', 'warn', 'out of date', 'OpenRocket marked this sim out of date; re-run and save it.'))
  }
  if (p && p.model.phases.some((ph) => ph.source === 'estimate')) {
    out.push(result('estimates', 'Descent rates', 'warn', 'estimated', 'Estimated from chute size, Cd and mass (no usable sim).'))
  }
  if (p) for (const note of p.apogee.notes) out.push(result('weathercock', 'Weathercocking', 'warn', 'check', note))
  if (a) for (const issue of a.issues) if (issue.message.includes('never deployed')) out.push(result('deploy', 'Recovery deployment', 'warn', 'check', issue.message))
  for (const pad of site.pads) {
    if (pad.placeholder) {
      out.push(result('pad', 'Pad location', 'warn', 'placeholder', `'${pad.name}' coordinates are placeholders; landing positions on the map aren't real until you set them.`))
    }
  }
  return out
}

export interface EvaluateArgs {
  conditions: HourlyConditions | null
  prediction: Prediction | null
  analysis: SimAnalysis | null
  site: Site
  hazards: HazardDistance[]
  ellipseHazards?: EllipseHazard[] | null
  thresholds?: Thresholds
  railName?: string | null
  predictionError?: string | null
}

export function evaluate(args: EvaluateArgs): GoNoGo {
  const t = { ...defaultThresholds(), ...(args.thresholds ?? {}) }
  const { conditions, prediction, analysis, site } = args
  const apogee = prediction ? prediction.apogee.altitudeM : (analysis?.apogeeM ?? null)
  const results: CheckResult[] = []
  if (args.predictionError) results.push(result('prediction', 'Flight prediction', 'fail', 'failed', `Can't predict the flight: ${args.predictionError}`))
  results.push(
    checkSurfaceWind(conditions, t),
    checkGusts(conditions, t),
    checkClouds(conditions, apogee, t),
    checkVisibility(conditions, t),
    checkPrecip(conditions, t),
    checkWaiver(apogee, site, t),
    ...checkRailExit(prediction, args.railName ?? null, t),
    checkStability(analysis, t),
    checkMotorDelay(analysis, t),
    checkGroundHit(prediction, t),
    ...checkHazards(args.hazards, args.ellipseHazards ?? null),
    ...checkInputs(analysis, prediction, site),
  )
  return { overall: overallStatus(results), results }
}
