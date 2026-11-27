/**
 * Flight log: predicted vs. actual, and tuning the model from real flights.
 *
 * Each logged flight stores the prediction made before launch, including the wind profile
 * and atmosphere it used, so the model can be rerun later. After the flight you enter the
 * altimeter apogee and the landing spot (phone GPS where you picked it up, or a map click).
 * You can also enter the wind you measured at launch time.
 *
 * Comparison
 *     apogee error = actual − predicted
 *     landing miss = |actual − predicted landing|, split along the surface wind:
 *         downwind   + = the rocket landed farther downwind than predicted
 *                    (descent slower than modelled, or more wind than forecast)
 *         crosswind  + = to the right when facing downwind
 *     The wind axis is used rather than the pad→landing line because weathercocking can
 *     put the predicted landing upwind of the pad.
 *
 * Tuning (suggested only; you choose whether to apply it)
 *     Rerun each flown flight, with the measured launch wind when you entered one, and
 *     search for the descent-rate factor r and weathercock factor w that minimise the mean
 *     squared landing miss: first r with w = 1, then w with that r (golden-section search).
 *     Measured wind keeps forecast error out of the tuning.
 */

import { Atmosphere } from '../lib/atmosphere'
import { LocalFrame } from '../lib/geo'
import { cToK, mToFt, mphToMs } from '../lib/units'
import { WindProfile, type WindProfileData } from '../lib/wind'
import { landingEastM, landingNorthM, predict, type Tuning } from '../model/predict'
import { reasons } from '../checks/checks'
import type { HourPlan, RocketSelection } from '../planner/planner'
import type { Rail, Site } from '../sites/site'
import { emptyConditions, manualConditions, type HourlyConditions } from '../weather/conditions'

export interface PredictionRecord {
  plannedFor: string
  siteId: string
  siteElevationM: number
  pad: { name: string; lat: number; lon: number }
  rail: { name: string; lengthM: number } | null
  configId: string | null
  rocketLabel: string
  overall: string
  reasons: string[]
  tuning: Tuning
  conditions: {
    surfaceWindMs: number | null
    surfaceWindFromDeg: number | null
    gustMs: number | null
    temperatureC: number | null
    surfacePressurePa: number | null
    skyCoverPct: number | null
    sources: string[]
    profile: WindProfileData | null
  }
  apogeeM?: number
  apogeeEastM?: number
  apogeeNorthM?: number
  landingEastM?: number
  landingNorthM?: number
  landingLat?: number | null
  landingLon?: number | null
  layerLandingEastM?: number
  layerLandingNorthM?: number
  descentTimeS?: number
  groundSpeedMs?: number
  railExitVelocityMs?: number | null
  ellipse?: { centerEastM: number; centerNorthM: number; semiMajorM: number; semiMinorM: number; majorBearingDeg: number } | null
}

export interface ActualRecord {
  apogeeFt?: number
  landingLat?: number
  landingLon?: number
  windMph?: number
  windFromDeg?: number
  gustMph?: number
  temperatureF?: number
  flownAt?: string
  altimeter?: string
}

/** Everything needed to show this prediction later and to rerun it for tuning. */
export function predictionRecord(plan: HourPlan, sel: RocketSelection, site: Site, rail: Rail | null, configId: string | null): PredictionRecord {
  const p = plan.prediction
  const c = plan.conditions
  const rec: PredictionRecord = {
    plannedFor: new Date(c.timeMs).toISOString(),
    siteId: site.id,
    siteElevationM: site.elevationM,
    pad: { name: plan.pad.name, lat: plan.pad.lat, lon: plan.pad.lon },
    rail: rail ? { name: rail.name, lengthM: rail.lengthM } : null,
    configId,
    rocketLabel: sel.label,
    overall: plan.gonogo.overall,
    reasons: reasons(plan.gonogo),
    tuning: sel.tuning ?? { descentRateFactor: 1, weathercockFactor: 1 },
    conditions: {
      surfaceWindMs: c.surfaceWindMs,
      surfaceWindFromDeg: c.surfaceWindFromDeg,
      gustMs: c.gustMs,
      temperatureC: c.temperatureC,
      surfacePressurePa: c.surfacePressurePa,
      skyCoverPct: c.skyCoverPct,
      sources: c.sources,
      profile: c.windProfile,
    },
  }
  if (p) {
    Object.assign(rec, {
      apogeeM: p.apogee.altitudeM,
      apogeeEastM: p.apogee.eastM,
      apogeeNorthM: p.apogee.northM,
      landingEastM: landingEastM(p),
      landingNorthM: landingNorthM(p),
      landingLat: plan.landingLat,
      landingLon: plan.landingLon,
      layerLandingEastM: p.layer.landingEastM,
      layerLandingNorthM: p.layer.landingNorthM,
      descentTimeS: p.full.descentTimeS,
      groundSpeedMs: p.full.groundSpeedMs,
      railExitVelocityMs: p.rail?.velocityMs ?? null,
    })
  }
  const el = plan.dispersion?.result.ellipse
  rec.ellipse = el ? { centerEastM: el.centerEastM, centerNorthM: el.centerNorthM, semiMajorM: el.semiMajorM, semiMinorM: el.semiMinorM, majorBearingDeg: el.majorBearingDeg } : null
  return rec
}

export interface FlightComparison {
  apogeePredictedFt: number | null
  apogeeActualFt: number | null
  apogeeErrorFt: number | null
  apogeeErrorPct: number | null
  landingMissFt: number | null
  downwindFt: number | null
  crosswindFt: number | null
  actualEastM: number | null
  actualNorthM: number | null
}

export function compareFlight(prediction: PredictionRecord | null, actual: ActualRecord): FlightComparison {
  const apoP = prediction?.apogeeM !== undefined ? mToFt(prediction.apogeeM) : null
  const apoA = actual.apogeeFt ?? null
  const err = apoP !== null && apoA !== null ? apoA - apoP : null
  const out: FlightComparison = {
    apogeePredictedFt: apoP,
    apogeeActualFt: apoA,
    apogeeErrorFt: err,
    apogeeErrorPct: err !== null && apoP ? (100 * err) / apoP : null,
    landingMissFt: null,
    downwindFt: null,
    crosswindFt: null,
    actualEastM: null,
    actualNorthM: null,
  }
  if (!prediction?.pad || actual.landingLat === undefined || actual.landingLon === undefined || prediction.landingEastM === undefined) return out
  const frame = new LocalFrame(prediction.pad.lat, prediction.pad.lon)
  const [ae, an] = frame.toLocal(actual.landingLat, actual.landingLon)
  const de = ae - prediction.landingEastM
  const dn = an - prediction.landingNorthM!
  out.actualEastM = ae
  out.actualNorthM = an
  out.landingMissFt = mToFt(Math.hypot(de, dn))
  const windFrom = actual.windFromDeg ?? prediction.conditions?.surfaceWindFromDeg ?? null
  if (windFrom !== null) {
    const th = (windFrom * Math.PI) / 180
    const ue = -Math.sin(th) // unit vector pointing downwind
    const un = -Math.cos(th)
    out.downwindFt = mToFt(de * ue + dn * un)
    out.crosswindFt = mToFt(de * un - dn * ue) // right-hand side when facing downwind
  }
  return out
}

/** The conditions to rerun a flight with: the stored forecast, adjusted to any measured wind. */
export function rerunConditions(prediction: PredictionRecord, actual: ActualRecord): HourlyConditions | null {
  const c = prediction.conditions
  if (!c?.profile) return null
  const base = emptyConditions(Date.parse(prediction.plannedFor))
  base.surfaceWindMs = c.surfaceWindMs
  base.surfaceWindFromDeg = c.surfaceWindFromDeg
  base.temperatureC = c.temperatureC
  base.surfacePressurePa = c.surfacePressurePa
  base.windProfile = c.profile
  if (actual.windMph !== undefined && actual.windFromDeg !== undefined) {
    return manualConditions(base.timeMs, mphToMs(actual.windMph), actual.windFromDeg, { base })
  }
  return base
}

/** Golden-section search for the minimum of f on [lo, hi]. */
export function golden(f: (x: number) => number, lo: number, hi: number, iters = 18): number {
  const gr = (Math.sqrt(5) - 1) / 2
  let a = lo
  let b = hi
  let c = b - gr * (b - a)
  let d = a + gr * (b - a)
  let fc = f(c)
  let fd = f(d)
  for (let i = 0; i < iters; i++) {
    if (fc < fd) {
      b = d
      d = c
      fd = fc
      c = b - gr * (b - a)
      fc = f(c)
    } else {
      a = c
      c = d
      fc = fd
      d = a + gr * (b - a)
      fd = f(d)
    }
  }
  return (a + b) / 2
}

export interface TuningSuggestion {
  tuning: Tuning
  flightsUsed: number
  rmsMissBeforeFt: number
  rmsMissAfterFt: number
}

export interface TuningCase {
  selection: RocketSelection
  prediction: PredictionRecord | null
  actual: ActualRecord
}

/** cases: each flown flight with a landing spot. */
export function suggestTuning(cases: TuningCase[]): TuningSuggestion | null {
  const usable: { sel: RocketSelection; wind: WindProfile; atm: Atmosphere; target: [number, number] }[] = []
  for (const { selection, prediction, actual } of cases) {
    if (!prediction?.pad || actual.landingLat === undefined || actual.landingLon === undefined) continue
    const cond = rerunConditions(prediction, actual)
    if (!cond?.windProfile) continue
    const frame = new LocalFrame(prediction.pad.lat, prediction.pad.lon)
    const atm = new Atmosphere({
      siteElevationM: prediction.siteElevationM ?? 0,
      surfaceTemperatureK: cond.temperatureC !== null ? cToK(cond.temperatureC) : null,
      surfacePressurePa: cond.surfacePressurePa,
    })
    usable.push({ sel: selection, wind: WindProfile.fromData(cond.windProfile), atm, target: frame.toLocal(actual.landingLat, actual.landingLon) })
  }
  if (!usable.length) return null
  const rms = (r: number, w: number): number => {
    let total = 0
    for (const { sel, wind, atm, target } of usable) {
      const p = predict(sel.design, sel.analysis, wind, atm, {
        weathercock: sel.weathercock ?? null,
        descentMassKg: sel.descentMassKg ?? null,
        tuning: { descentRateFactor: r, weathercockFactor: w },
        dtMax: 0.1,
      })
      total += (landingEastM(p) - target[0]) ** 2 + (landingNorthM(p) - target[1]) ** 2
    }
    return Math.sqrt(total / usable.length)
  }
  const before = rms(1, 1)
  const r = golden((x) => rms(x, 1), 0.5, 2)
  const w = golden((x) => rms(r, x), 0, 3)
  const round3 = (x: number) => Math.round(x * 1000) / 1000
  return { tuning: { descentRateFactor: round3(r), weathercockFactor: round3(w) }, flightsUsed: usable.length, rmsMissBeforeFt: mToFt(before), rmsMissAfterFt: mToFt(rms(r, w)) }
}

/** An actual-flight record with the blank fields left out. */
export function actualFromInputs(fields: ActualRecord): ActualRecord {
  const out: ActualRecord = {}
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null && v !== '' && !(typeof v === 'number' && !Number.isFinite(v))) (out as Record<string, unknown>)[k] = v
  return out
}
