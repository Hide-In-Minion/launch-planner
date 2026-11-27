/**
 * Monte Carlo landing dispersion.
 *
 * The deterministic prediction uses one wind profile and the measured descent rates. Real
 * winds differ from the forecast, and chutes don't open to exactly their book drag, so each
 * run perturbs those inputs and flies the full descent model again:
 *
 *     wind      W'(h) = k · R(δ) · W(h)      k ~ N(1, σ_k²),  δ ~ N(0, σ_δ²)
 *     descent   v_t' = r_p · v_t  ⇒  β_p' = β_p / r_p²      r_p ~ N(1, σ_r²), one per phase
 *
 * R(δ) turns the whole profile by δ degrees (compass sense). A spread entered as ±X is read
 * as 2σ, so 95 % of the draws fall inside ±X (σ = X/2). The perturbed wind also moves the
 * weathercocked apogee (it scales with the ascent's mean wind and turns with it).
 *
 * The result is a cloud of landing points; ellipse.ts fits the 95 % ellipse to it.
 */

import { Atmosphere, G0, type AtmosphereSpec } from '../lib/atmosphere'
import { normalSource } from '../lib/random'
import { WindProfile, type WindProfileData } from '../lib/wind'
import { activePhases, integrateDescent } from './descent'
import { ellipseFromSamples, type Ellipse } from './ellipse'
import type { FlightModel } from './predict'
import { apogeeState } from './weathercock'

export interface Spreads {
  /** ± wind speed, percent (2σ). */
  windSpeedPct: number
  /** ± wind direction, degrees (2σ). */
  windDirDeg: number
  /** ± descent rate, percent (2σ), drawn independently for each recovery phase. */
  descentPct: number
}

export const DEFAULT_SPREADS: Spreads = { windSpeedPct: 25, windDirDeg: 20, descentPct: 10 }
export const DEFAULT_RUNS = 1000
/** Runs per forecast hour in the hourly table (fewer, so a whole day stays quick). */
export const HOURLY_RUNS = 300
/** A ± spread is 2σ. */
export const SIGMAS_PER_SPREAD = 2

export interface MonteCarloInput {
  model: FlightModel
  wind: WindProfileData
  atmosphere: AtmosphereSpec
  gravity?: number
  runs?: number
  spreads?: Spreads
  seed?: number
  dtMax?: number
  coverage?: number
}

export interface MonteCarloResult {
  runs: number
  east: Float64Array
  north: Float64Array
  descentTimeS: Float64Array
  nominalEastM: number
  nominalNorthM: number
  nominalDescentS: number
  meanEastM: number
  meanNorthM: number
  ellipse: Ellipse
  /** Distance from the pad that 95 % of landings fall within. */
  p95DistanceM: number
  maxDistanceM: number
  spreads: Spreads
  seed: number
  elapsedMs: number
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now())

export function runMonteCarlo(input: MonteCarloInput, onProgress?: (done: number, total: number) => void): MonteCarloResult {
  const t0 = now()
  const runs = Math.max(1, Math.round(input.runs ?? DEFAULT_RUNS))
  const spreads = input.spreads ?? DEFAULT_SPREADS
  const seed = input.seed ?? 1
  const gravity = input.gravity ?? G0
  const dtMax = input.dtMax ?? 0.05
  const model = input.model
  const baseWind = WindProfile.fromData(input.wind)
  const atmosphere = new Atmosphere(input.atmosphere)
  const ascent = { ascentTimeS: model.ascentTimeS, ascentAltitudeM: model.ascentAltitudeM, apogeeM: model.apogeeM }
  const active = activePhases(model.phases, model.apogeeM)
  const openAlts = [Infinity, ...active.slice(1).map(([, a]) => a)]
  const baseBetas = active.map(([p]) => p.betaM2Kg)

  const sigmaK = spreads.windSpeedPct / 100 / SIGMAS_PER_SPREAD
  const sigmaD = spreads.windDirDeg / SIGMAS_PER_SPREAD
  const sigmaR = spreads.descentPct / 100 / SIGMAS_PER_SPREAD
  const z = normalSource(seed)

  const fly = (wind: WindProfile, betas: number[]) => {
    const apo = apogeeState(model.weathercock, ascent, wind)
    return integrateDescent(
      { altM: apo.altitudeM, eastM: apo.eastM, northM: apo.northM, vEastMs: apo.vEastMs, vNorthMs: apo.vNorthMs, vUpMs: 0 },
      betas,
      openAlts,
      wind,
      atmosphere,
      { freeFallS: model.freeFallS, freeFallBeta: model.freeFallBeta, dtMax, gravity },
    )
  }

  const nominal = fly(baseWind, baseBetas)
  const east = new Float64Array(runs)
  const north = new Float64Array(runs)
  const time = new Float64Array(runs)
  const step = Math.max(1, Math.floor(runs / 40))
  for (let i = 0; i < runs; i++) {
    const k = Math.max(0, 1 + sigmaK * z())
    const delta = sigmaD * z()
    const betas = baseBetas.map((b) => {
      const r = Math.max(0.2, 1 + sigmaR * z())
      return b / (r * r)
    })
    const res = fly(baseWind.perturbed(k, delta), betas)
    east[i] = res.eastM
    north[i] = res.northM
    time[i] = res.timeS
    if (onProgress && (i + 1) % step === 0) onProgress(i + 1, runs)
  }
  onProgress?.(runs, runs)

  let me = 0
  let mn = 0
  const dist = new Float64Array(runs)
  for (let i = 0; i < runs; i++) {
    me += east[i]
    mn += north[i]
    dist[i] = Math.hypot(east[i], north[i])
  }
  const sorted = Float64Array.from(dist).sort()
  const pos = 0.95 * (runs - 1)
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return {
    runs,
    east,
    north,
    descentTimeS: time,
    nominalEastM: nominal.eastM,
    nominalNorthM: nominal.northM,
    nominalDescentS: nominal.timeS,
    meanEastM: me / runs,
    meanNorthM: mn / runs,
    ellipse: ellipseFromSamples(east, north, input.coverage ?? 0.95),
    p95DistanceM: sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo),
    maxDistanceM: sorted[runs - 1],
    spreads,
    seed,
    elapsedMs: now() - t0,
  }
}
