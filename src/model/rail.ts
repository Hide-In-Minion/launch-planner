/**
 * Rail exit: how fast the rocket leaves the rail, and the angle of attack the crosswind imposes.
 *
 * Speed
 * -----
 * The rocket is guided until it has travelled the rail's effective length:
 *
 *     L_eff = L_rail − (aft rail button's height above the rail's base)
 *
 * The default offset is 0, which matches OpenRocket. From the sim's time series we know
 * speed against distance travelled, s(t) = ∫|v| dt, so
 *
 *     v_exit = v(s = L_eff)          interpolated, for whichever rail you pick
 *
 * For a rail longer than the sim's, this reads the speed the sim reached after that much
 * travel in free flight. That is nearly identical, because the rocket barely turns in
 * the first metres. Without a time series we fall back to constant acceleration along
 * the rail:
 *
 *     v² = 2·a·s  ⇒  v_exit = v_sim · √(L_eff / L_sim)
 *
 * Angle of attack
 * ---------------
 * On the rail the rocket points straight up the rail. The air it meets is its own motion
 * plus the crosswind W, so the relative wind arrives at
 *
 *     α = atan(W / v_exit)
 *
 * A common rule of thumb is v_exit of at least about 4 to 5 times W (α under about 11 to
 * 14°). Gusts are shown separately as the worst case.
 */

import { interp, rad2deg } from '../lib/num'
import type { SimAnalysis } from '../ork/flightdata'

export interface RailExit {
  railLengthM: number
  effectiveLengthM: number
  velocityMs: number | null
  method: string
  windMs: number | null
  gustMs: number | null
  aoaDeg: number | null
  aoaGustDeg: number | null
}

/** α = atan(W / v). */
export const angleOfAttackDeg = (windMs: number, velocityMs: number): number => rad2deg(Math.atan2(windMs, velocityMs))

type RailData = Pick<SimAnalysis, 'pathLengthM' | 'pathVelocityMs' | 'railLengthM' | 'railExitVelocityMs'>

export function velocityAtTravel(analysis: RailData, travelM: number): [number | null, string] {
  const s = analysis.pathLengthM
  const v = analysis.pathVelocityMs
  if (s.length >= 2 && s[s.length - 1] >= travelM) {
    let method = 'sim time series'
    if (analysis.railLengthM && travelM > analysis.railLengthM + 1e-6) method += " (past the sim's rail end, free-flight speed)"
    return [interp(travelM, s, v), method]
  }
  if (analysis.railExitVelocityMs && analysis.railLengthM) {
    const vExit = analysis.railExitVelocityMs * Math.sqrt(travelM / analysis.railLengthM)
    return [vExit, "scaled from the sim's rail exit with v ~ √L (estimate)"]
  }
  return [null, 'unknown: no simulation data']
}

export interface RailOptions {
  windMs?: number | null
  gustMs?: number | null
  buttonOffsetM?: number
  manualVelocityMs?: number | null
}

export function railExit(analysis: RailData | null, railLengthM: number, opts: RailOptions = {}): RailExit {
  const effective = Math.max(railLengthM - (opts.buttonOffsetM ?? 0), 0)
  let velocity: number | null
  let method: string
  if (opts.manualVelocityMs !== undefined && opts.manualVelocityMs !== null) {
    velocity = opts.manualVelocityMs
    method = 'entered by hand'
  } else if (analysis) {
    ;[velocity, method] = velocityAtTravel(analysis, effective)
  } else {
    velocity = null
    method = 'unknown: no simulation data'
  }
  const out: RailExit = {
    railLengthM,
    effectiveLengthM: effective,
    velocityMs: velocity,
    method,
    windMs: opts.windMs ?? null,
    gustMs: opts.gustMs ?? null,
    aoaDeg: null,
    aoaGustDeg: null,
  }
  if (velocity) {
    if (out.windMs !== null) out.aoaDeg = angleOfAttackDeg(out.windMs, velocity)
    if (out.gustMs !== null) out.aoaGustDeg = angleOfAttackDeg(out.gustMs, velocity)
  }
  return out
}
