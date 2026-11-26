/**
 * One deterministic prediction: rail exit → apogee (weathercocking) → descent → landing.
 *
 * The pieces a prediction needs from the rocket are collected once into a FlightModel
 * (plain data, so the Monte Carlo worker can receive it). Each forecast hour, and each
 * Monte Carlo run, then only supplies a wind profile and an atmosphere.
 */

import { G0, type DensityModel } from '../lib/atmosphere'
import { FT_PER_M } from '../lib/units'
import type { WindProfile } from '../lib/wind'
import { estimateDescentPhases, phaseBeta, type SimAnalysis } from '../ork/flightdata'
import type { RocketDesign } from '../ork/models'
import { DEFAULT_LAYER_M, fullDescent, layerDescent, type DescentResult, type RecoveryPhase } from './descent'
import { railExit, type RailExit } from './rail'
import { apogeeState, scaleWeathercock, weathercockFromCalibrations, type ApogeeState, type WeathercockModel } from './weathercock'

/** Standard anemometer height; NWS surface winds are at 10 m. */
export const SURFACE_WIND_HEIGHT_M = 10

/** Per-rocket corrections learned from the flight log (1.0 = as simulated). */
export interface Tuning {
  descentRateFactor: number
  weathercockFactor: number
}

export const NO_TUNING: Tuning = { descentRateFactor: 1, weathercockFactor: 1 }

/** Everything about the rocket that a prediction needs, as plain data. */
export interface FlightModel {
  label: string
  apogeeM: number
  ascentTimeS: number[]
  ascentAltitudeM: number[]
  phases: RecoveryPhase[]
  weathercock: WeathercockModel | null
  /** Seconds of free fall between apogee and the first deployment. */
  freeFallS: number
  /** Bare-rocket β during that free fall (0 = no drag). */
  freeFallBeta: number
  // Rail exit data
  pathLengthM: number[]
  pathVelocityMs: number[]
  railLengthM: number | null
  railExitVelocityMs: number | null
  notes: string[]
}

export interface Prediction {
  model: FlightModel
  apogee: ApogeeState
  full: DescentResult
  layer: DescentResult
  rail: RailExit | null
  notes: string[]
}

export const landingEastM = (p: Prediction): number => p.full.landingEastM
export const landingNorthM = (p: Prediction): number => p.full.landingNorthM

/** Recovery phases for planning: measured from the sim if possible, else estimated. */
export function planPhases(
  analysis: SimAnalysis,
  design: RocketDesign | null = null,
  descentMassKg: number | null = null,
): [RecoveryPhase[], string[]] {
  const notes: string[] = []
  const phases: RecoveryPhase[] = []
  for (const p of analysis.descentPhases) {
    const beta = phaseBeta(p)
    if (beta === null) {
      notes.push(`Descent phase ${p.index + 1} has no drag value and was skipped.`)
      continue
    }
    let deployAlt: number | null
    if (!phases.length) deployAlt = null
    else if (p.trigger && p.trigger.event === 'altitude' && p.trigger.altitudeM !== null) deployAlt = p.trigger.altitudeM
    else {
      deployAlt = p.startAltitudeM
      const event = p.trigger ? p.trigger.event : 'an event'
      notes.push(
        `'${p.opened.join(', ')}' opens on ${event}; using the altitude where it opened in the sim (${Math.round((deployAlt ?? 0) * FT_PER_M)} ft).`,
      )
    }
    phases.push({ name: p.deviceNames.join(' + '), betaM2Kg: beta, deployAltitudeM: deployAlt, source: p.source })
  }
  if (phases.length || design === null) return [phases, notes]
  const [estimated, issues] = estimateDescentPhases(design, analysis.configId, descentMassKg ?? analysis.descentMassKg, analysis.apogeeM)
  notes.push(...issues.map((i) => i.message))
  estimated.forEach((p, i) => {
    phases.push({
      name: p.deviceNames.join(' + '),
      betaM2Kg: phaseBeta(p)!,
      deployAltitudeM: i === 0 ? null : (p.trigger?.altitudeM ?? null),
      source: 'estimate',
    })
  })
  return [phases, notes]
}

/** Seconds between apogee and the first deployment (free fall in the model). */
export function deploymentDelayS(analysis: SimAnalysis): number {
  if (!analysis.descentPhases.length) return 0
  const first = analysis.descentPhases[0]
  if (first.startTimeS !== null && analysis.apogeeTimeS !== null) return Math.max(0, first.startTimeS - analysis.apogeeTimeS)
  const trigger = first.trigger
  if (!trigger) return 0
  if (trigger.event === 'ejection' && analysis.ejectionAfterApogeeS !== null) return Math.max(0, analysis.ejectionAfterApogeeS + trigger.delayS)
  return Math.max(0, trigger.delayS)
}

export interface ModelOptions {
  /** A weathercocking model fitted from several sims (defaults to this sim's calibration). */
  weathercock?: WeathercockModel | null
  descentMassKg?: number | null
  tuning?: Tuning
}

/**
 * Collect the rocket's planning inputs. Tuning from the flight log: descent rates scale
 * as v_t ∝ 1/√β, so a rate factor r divides β by r²; the weathercocking factor scales the
 * whole calibration.
 */
export function buildFlightModel(design: RocketDesign | null, analysis: SimAnalysis, opts: ModelOptions = {}): FlightModel {
  let [phases, notes] = planPhases(analysis, design, opts.descentMassKg ?? null)
  if (!phases.length) {
    throw new Error('No recovery phases: this rocket needs descent rates (a saved sim, or chute sizes plus descent mass).')
  }
  const tuning = opts.tuning ?? NO_TUNING
  if (tuning.descentRateFactor !== 1) {
    const r = tuning.descentRateFactor
    phases = phases.map((p) => ({ ...p, betaM2Kg: p.betaM2Kg / r ** 2 }))
    notes.push(`Descent rates tuned ×${r.toFixed(2)} from the flight log.`)
  }
  let model = opts.weathercock ?? null
  if (!model && analysis.weathercock) model = weathercockFromCalibrations([analysis.weathercock])
  if (model && tuning.weathercockFactor !== 1) {
    model = scaleWeathercock(model, tuning.weathercockFactor)
    notes.push(`Weathercocking tuned ×${tuning.weathercockFactor.toFixed(2)} from the flight log.`)
  }
  return {
    label: analysis.simName,
    apogeeM: analysis.apogeeM ?? 0,
    ascentTimeS: analysis.ascentTimeS,
    ascentAltitudeM: analysis.ascentAltitudeM,
    phases,
    weathercock: model,
    freeFallS: deploymentDelayS(analysis),
    freeFallBeta: analysis.predeployBetaM2Kg ?? 0,
    pathLengthM: analysis.pathLengthM,
    pathVelocityMs: analysis.pathVelocityMs,
    railLengthM: analysis.railLengthM,
    railExitVelocityMs: analysis.railExitVelocityMs,
    notes,
  }
}

export interface PredictOptions {
  railLengthM?: number | null
  surfaceWindMs?: number | null
  gustMs?: number | null
  buttonOffsetM?: number
  layerM?: number
  gravity?: number
  dtMax?: number
}

/** Rail exit, apogee and descent for one wind profile. */
export function predictWithModel(model: FlightModel, wind: WindProfile, atmosphere: DensityModel, opts: PredictOptions = {}): Prediction {
  const gravity = opts.gravity ?? G0
  const layerM = opts.layerM ?? DEFAULT_LAYER_M
  const analysisLike = { ascentTimeS: model.ascentTimeS, ascentAltitudeM: model.ascentAltitudeM, apogeeM: model.apogeeM }
  const apogee = apogeeState(model.weathercock, analysisLike, wind)
  const notes = [...model.notes, ...apogee.notes]
  const full = fullDescent(apogee.altitudeM, model.phases, wind, atmosphere, {
    startEastM: apogee.eastM,
    startNorthM: apogee.northM,
    startVEastMs: apogee.vEastMs,
    startVNorthMs: apogee.vNorthMs,
    freeFallS: model.freeFallS,
    freeFallBeta: model.freeFallBeta,
    dtMax: opts.dtMax,
    gravity,
    layerM,
  })
  const layer = layerDescent(apogee.altitudeM, model.phases, wind, atmosphere, {
    startEastM: apogee.eastM,
    startNorthM: apogee.northM,
    layerM,
    gravity,
  })
  let rail: RailExit | null = null
  if (opts.railLengthM) {
    const surface = opts.surfaceWindMs ?? wind.speedDirectionAt(SURFACE_WIND_HEIGHT_M)[0]
    rail = railExit(model, opts.railLengthM, { windMs: surface, gustMs: opts.gustMs ?? null, buttonOffsetM: opts.buttonOffsetM ?? 0 })
  }
  return { model, apogee, full, layer, rail, notes }
}

export function predict(
  design: RocketDesign | null,
  analysis: SimAnalysis,
  wind: WindProfile,
  atmosphere: DensityModel,
  opts: PredictOptions & ModelOptions = {},
): Prediction {
  return predictWithModel(buildFlightModel(design, analysis, opts), wind, atmosphere, opts)
}

