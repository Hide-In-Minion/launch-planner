/**
 * Weathercocking: where apogee ends up, and how fast the rocket is still moving there.
 *
 * A stable rocket turns into the relative wind as soon as it leaves the rail, so in a
 * crosswind it arcs upwind. We don't simulate that arc. We calibrate it from the
 * OpenRocket sim (see WeathercockCalibration) and scale it with the wind:
 *
 *     apogee offset   d(V) = k1·V + k2·V²   upwind      (k2 = 0 with a single sim)
 *     apogee velocity u(V) = c1·V + c2·V²   upwind
 *
 * With one sim, k1 = d_sim / V_sim, a straight line through zero wind. If the file has
 * two or more sims of the same motor configuration at different wind speeds, (k1, k2)
 * are fitted by least squares, which captures the curvature at higher wind.
 *
 * V is the ascent-time-weighted mean wind: each altitude is weighted by how long the
 * rocket spends there (dt = dh/v). That's the same 1/v that makes the crosswind angle of
 * attack about W/v, and for a constant wind it equals the sim's wind. So at the sim's own
 * conditions the calibration reproduces the sim's apogee exactly.
 *
 * The apogee velocity matters because a weathercocked rocket is still flying upwind when
 * the drogue opens, and keeps going for a few seconds (see descent.ts).
 */

import { windFromVector, type Vec2 } from '../lib/geo'
import { deg2rad, leastSquares, mean } from '../lib/num'
import { MPH_PER_MS } from '../lib/units'
import type { WindProfile } from '../lib/wind'
import { crossvelocityPerMs, crosswindPerMs, type SimAnalysis, type WeathercockCalibration } from '../ork/flightdata'

/** Warn when the planning wind exceeds the calibration wind by this factor. */
export const EXTRAPOLATION_WARN_RATIO = 2

export interface WeathercockModel {
  /** Upwind offset per unit wind [m per m/s]. */
  k1: number
  /** [m per (m/s)²]. */
  k2: number
  /** Apogee upwind velocity per unit wind [(m/s) per (m/s)]. */
  c1: number
  c2: number
  /** Crosswind offset per unit wind (usually ~0). */
  crossPerMs: number
  crossvelPerMs: number
  calibrationWindsMs: number[]
}

export function weathercockFromCalibrations(calibs: (WeathercockCalibration | null)[]): WeathercockModel {
  const cs = calibs.filter((c): c is WeathercockCalibration => c !== null)
  if (!cs.length) throw new Error('No weathercocking calibration available.')
  const winds = cs.map((c) => c.windSpeedMs)
  const d = cs.map((c) => c.upwindOffsetM)
  const u = cs.map((c) => c.upwindVelocityMs)
  const cross = mean(cs.map(crosswindPerMs))
  const crossvel = mean(cs.map(crossvelocityPerMs))
  let k1: number, k2: number, c1: number, c2: number
  if (new Set(winds.map((w) => w.toFixed(3))).size >= 2) {
    // Least squares through the origin: d = k1·V + k2·V²
    const cols = [winds, winds.map((w) => w * w)]
    ;[k1, k2] = leastSquares(cols, d)
    ;[c1, c2] = leastSquares(cols, u)
  } else {
    k1 = mean(d.map((x, i) => x / winds[i]))
    k2 = 0
    c1 = mean(u.map((x, i) => x / winds[i]))
    c2 = 0
  }
  return { k1, k2, c1, c2, crossPerMs: cross, crossvelPerMs: crossvel, calibrationWindsMs: winds }
}

export const offsetM = (m: WeathercockModel, windMs: number): number => m.k1 * windMs + m.k2 * windMs ** 2
export const apogeeVelocityMs = (m: WeathercockModel, windMs: number): number => m.c1 * windMs + m.c2 * windMs ** 2

/** Multiply the whole model by a tuning factor (from the flight log). */
export function scaleWeathercock(m: WeathercockModel, f: number): WeathercockModel {
  return {
    k1: m.k1 * f,
    k2: m.k2 * f,
    c1: m.c1 * f,
    c2: m.c2 * f,
    crossPerMs: m.crossPerMs * f,
    crossvelPerMs: m.crossvelPerMs * f,
    calibrationWindsMs: m.calibrationWindsMs,
  }
}

export interface ApogeeState {
  altitudeM: number
  eastM: number
  northM: number
  vEastMs: number
  vNorthMs: number
  meanWindMs: number
  meanWindFromDeg: number
  upwindOffsetM: number
  notes: string[]
}

type AscentData = Pick<SimAnalysis, 'ascentTimeS' | 'ascentAltitudeM' | 'apogeeM'>

/** Time-weighted mean air velocity (east, north) over the sim's ascent. */
export function ascentMeanWind(profile: WindProfile, analysis: AscentData): Vec2 {
  if (analysis.ascentTimeS.length >= 2) return profile.meanAlong(analysis.ascentAltitudeM, analysis.ascentTimeS)
  const top = analysis.apogeeM ?? 0
  let e = 0
  let n = 0
  for (let i = 0; i < 50; i++) {
    const [we, wn] = profile.at((top * i) / 49)
    e += we
    n += wn
  }
  return [e / 50, n / 50]
}

/**
 * Apogee position and horizontal velocity relative to the pad for the planning wind.
 *
 * With the mean wind blowing FROM θ, the upwind unit vector is up = (sin θ, cos θ), and
 * right = (cos θ, −sin θ) points to the right when facing into the wind. Then
 *
 *     P_apogee = d(V)·up + cross·V·right
 *     v_apogee = u(V)·up + crossvel·V·right
 */
export function apogeeState(
  model: WeathercockModel | null,
  analysis: AscentData,
  profile: WindProfile,
  apogeeOverrideM: number | null = null,
): ApogeeState {
  const altitude = apogeeOverrideM ?? analysis.apogeeM ?? 0
  const [wE, wN] = ascentMeanWind(profile, analysis)
  const [speed, fromDeg] = windFromVector(wE, wN)
  const state: ApogeeState = {
    altitudeM: altitude,
    eastM: 0,
    northM: 0,
    vEastMs: 0,
    vNorthMs: 0,
    meanWindMs: speed,
    meanWindFromDeg: fromDeg,
    upwindOffsetM: 0,
    notes: [],
  }
  if (!model) {
    state.notes.push('No weathercocking calibration (the sim had no wind); apogee assumed over the pad.')
    return state
  }
  if (speed < 1e-6) return state
  const th = deg2rad(fromDeg)
  const up = [Math.sin(th), Math.cos(th)]
  const right = [Math.cos(th), -Math.sin(th)]
  const d = offsetM(model, speed)
  const cross = model.crossPerMs * speed
  const u = apogeeVelocityMs(model, speed)
  const crossvel = model.crossvelPerMs * speed
  state.eastM = d * up[0] + cross * right[0]
  state.northM = d * up[1] + cross * right[1]
  state.vEastMs = u * up[0] + crossvel * right[0]
  state.vNorthMs = u * up[1] + crossvel * right[1]
  state.upwindOffsetM = d
  const top = model.calibrationWindsMs.length ? Math.max(...model.calibrationWindsMs) : 0
  if (top && speed > EXTRAPOLATION_WARN_RATIO * top) {
    state.notes.push(
      `Mean ascent wind (${(speed * MPH_PER_MS).toFixed(0)} mph) is more than ${EXTRAPOLATION_WARN_RATIO}× the sim's wind ` +
        `(${(top * MPH_PER_MS).toFixed(1)} mph), so weathercocking is extrapolated. Save an OpenRocket sim near this wind for a better estimate.`,
    )
  }
  return state
}
