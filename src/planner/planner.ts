/** Launch-window planner: the prediction and go/no-go checks for every forecast hour. */

import { bearingDeg } from '../lib/geo'
import { DEFAULT_LAYER_M } from '../model/descent'
import type { Dispersion } from '../model/dispersion'
import type { MonteCarloInput, Spreads } from '../model/montecarlo'
import { buildFlightModel, landingEastM, landingNorthM, predictWithModel, type FlightModel, type Prediction, type Tuning } from '../model/predict'
import type { WeathercockModel } from '../model/weathercock'
import type { SimAnalysis } from '../ork/flightdata'
import type { RocketDesign } from '../ork/models'
import { evaluate, type GoNoGo, type Thresholds } from '../checks/checks'
import { hazardDistances, type EllipseHazard, type HazardDistance } from '../sites/hazards'
import { siteFrame, type Pad, type Rail, type Site } from '../sites/site'
import { conditionsAtmosphere, conditionsWind, type HourlyConditions } from '../weather/conditions'

export interface RocketSelection {
  label: string
  design: RocketDesign | null
  analysis: SimAnalysis
  weathercock?: WeathercockModel | null
  tuning?: Tuning
  descentMassKg?: number | null
}

export interface HourPlan {
  conditions: HourlyConditions
  prediction: Prediction | null
  hazards: HazardDistance[]
  ellipseHazards: EllipseHazard[] | null
  dispersion: Dispersion | null
  gonogo: GoNoGo
  pad: Pad
  railName: string | null
  landingLat: number | null
  landingLon: number | null
  apogeeLat: number | null
  apogeeLon: number | null
  error: string | null
}

export const landingDistanceM = (p: HourPlan): number | null => (p.prediction ? Math.hypot(landingEastM(p.prediction), landingNorthM(p.prediction)) : null)
export const landingBearingDeg = (p: HourPlan): number | null => (p.prediction ? bearingDeg(landingEastM(p.prediction), landingNorthM(p.prediction)) : null)

/** Build the selection's flight model once; a failure is reported on every hour. */
export function selectionModel(sel: RocketSelection): { model: FlightModel | null; error: string | null } {
  try {
    return { model: buildFlightModel(sel.design, sel.analysis, { weathercock: sel.weathercock ?? null, descentMassKg: sel.descentMassKg ?? null, tuning: sel.tuning }), error: null }
  } catch (e) {
    return { model: null, error: e instanceof Error ? e.message : String(e) }
  }
}

export interface PlanOptions {
  layerM?: number
  model?: { model: FlightModel | null; error: string | null }
}

export function planHour(
  sel: RocketSelection,
  site: Site,
  pad: Pad,
  rail: Rail | null,
  conditions: HourlyConditions,
  thresholds: Thresholds,
  opts: PlanOptions = {},
): HourPlan {
  const built = opts.model ?? selectionModel(sel)
  let prediction: Prediction | null = null
  let error: string | null = built.error
  const wind = conditionsWind(conditions)
  if (!error) {
    try {
      if (!wind) throw new Error('no wind data for this hour')
      prediction = predictWithModel(built.model!, wind, conditionsAtmosphere(conditions, site.elevationM), {
        railLengthM: rail?.lengthM ?? null,
        surfaceWindMs: conditions.surfaceWindMs,
        gustMs: conditions.gustMs,
        layerM: opts.layerM ?? DEFAULT_LAYER_M,
      })
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
  }
  const hazards = prediction ? hazardDistances(site, pad, landingEastM(prediction), landingNorthM(prediction)) : []
  const plan: HourPlan = {
    conditions,
    prediction,
    hazards,
    ellipseHazards: null,
    dispersion: null,
    gonogo: { overall: 'NO-GO', results: [] },
    pad,
    railName: rail?.name ?? null,
    landingLat: null,
    landingLon: null,
    apogeeLat: null,
    apogeeLon: null,
    error,
  }
  plan.gonogo = evaluate({ conditions, prediction, analysis: sel.analysis, site, hazards, thresholds, railName: plan.railName, predictionError: error })
  if (prediction) {
    const frame = siteFrame(site, pad)
    ;[plan.landingLat, plan.landingLon] = frame.toLatLon(landingEastM(prediction), landingNorthM(prediction))
    ;[plan.apogeeLat, plan.apogeeLon] = frame.toLatLon(prediction.apogee.eastM, prediction.apogee.northM)
  }
  return plan
}

export function planWindow(
  sel: RocketSelection,
  site: Site,
  pad: Pad,
  rail: Rail | null,
  hours: HourlyConditions[],
  thresholds: Thresholds,
  opts: PlanOptions = {},
): HourPlan[] {
  const model = opts.model ?? selectionModel(sel)
  return hours.map((c) => planHour(sel, site, pad, rail, c, thresholds, { ...opts, model }))
}

/** The Monte Carlo job for one hour, or null when the hour has no prediction. */
export function dispersionInput(plan: HourPlan, site: Site, runs: number, spreads: Spreads, seed = 1, dtMax = 0.05): MonteCarloInput | null {
  const wind = conditionsWind(plan.conditions)
  if (!plan.prediction || !wind) return null
  return {
    model: plan.prediction.model,
    wind: wind.toData(),
    atmosphere: conditionsAtmosphere(plan.conditions, site.elevationM).spec(),
    runs,
    spreads,
    seed,
    dtMax,
  }
}

/** Re-run the checks with the Monte Carlo landing ellipse rated against the hazards. */
export function withDispersion(plan: HourPlan, dispersion: Dispersion, sel: RocketSelection, site: Site, thresholds: Thresholds): HourPlan {
  const out: HourPlan = { ...plan, dispersion, ellipseHazards: dispersion.hazards }
  out.gonogo = evaluate({
    conditions: plan.conditions,
    prediction: plan.prediction,
    analysis: sel.analysis,
    site,
    hazards: plan.hazards,
    ellipseHazards: dispersion.hazards,
    thresholds,
    railName: plan.railName,
    predictionError: plan.error,
  })
  return out
}

/** Best hour to fly: GO before CAUTION before NO-GO, then fewest cautions, then closest landing. */
export function bestHourIndex(plans: HourPlan[]): number | null {
  const rank = { GO: 0, CAUTION: 1, 'NO-GO': 2 }
  let best: [number, number, number, number] | null = null
  plans.forEach((p, i) => {
    const score: [number, number, number, number] = [
      rank[p.gonogo.overall],
      p.gonogo.results.filter((r) => r.status === 'warn').length,
      landingDistanceM(p) ?? Infinity,
      i,
    ]
    if (!best || score[0] < best[0] || (score[0] === best[0] && (score[1] < best[1] || (score[1] === best[1] && score[2] < best[2])))) best = score
  })
  return best ? (best as [number, number, number, number])[3] : null
}
