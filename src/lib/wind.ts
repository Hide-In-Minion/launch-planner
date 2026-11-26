/**
 * Wind profile: wind velocity as a function of height above the pad.
 *
 * Stored as the east and north components of the air velocity (where the air moves
 * TO) at increasing heights AGL. Between points each component is interpolated
 * linearly in height. Interpolating components rather than speed and direction
 * avoids the 350° → 10° wrap-around problem. Outside the data the end values are
 * held. That is conservative near the ground, because the 10 m wind is used all
 * the way down to the grass.
 *
 * Weather sources (NWS surface wind, Open-Meteo pressure levels), the OpenRocket
 * constant or multi-level wind, and manual field measurements all become a
 * WindProfile. The model only ever sees this class.
 */

import { windFromVector, windVector, type Vec2 } from './geo'
import { deg2rad, interp, trapz } from './num'

/** Plain-data form, safe to store, export as JSON, or post to a Web Worker. */
export interface WindProfileData {
  heightAglM: number[]
  eastMs: number[]
  northMs: number[]
  source: string
}

export class WindProfile {
  readonly heightAglM: number[]
  readonly eastMs: number[]
  readonly northMs: number[]
  readonly source: string

  constructor(heightAglM: ArrayLike<number>, eastMs: ArrayLike<number>, northMs: ArrayLike<number>, source = '') {
    const n = heightAglM.length
    if (n === 0 || eastMs.length !== n || northMs.length !== n) {
      throw new Error('WindProfile needs matching, non-empty height/east/north arrays.')
    }
    // Stable sort by height.
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => heightAglM[a] - heightAglM[b] || a - b)
    this.heightAglM = order.map((i) => Number(heightAglM[i]))
    this.eastMs = order.map((i) => Number(eastMs[i]))
    this.northMs = order.map((i) => Number(northMs[i]))
    this.source = source
  }

  static constant(speedMs: number, fromDeg: number, source = 'constant'): WindProfile {
    const [e, n] = windVector(speedMs, fromDeg)
    return new WindProfile([0], [e], [n], source)
  }

  static fromSpeedDirection(
    heightsAglM: ArrayLike<number>,
    speedsMs: ArrayLike<number>,
    fromDegs: ArrayLike<number>,
    source = '',
  ): WindProfile {
    const e: number[] = []
    const n: number[] = []
    for (let i = 0; i < heightsAglM.length; i++) {
      const [we, wn] = windVector(speedsMs[i], fromDegs[i])
      e.push(we)
      n.push(wn)
    }
    return new WindProfile(heightsAglM, e, n, source)
  }

  static fromData(d: WindProfileData): WindProfile {
    return new WindProfile(d.heightAglM, d.eastMs, d.northMs, d.source)
  }

  toData(): WindProfileData {
    return { heightAglM: [...this.heightAglM], eastMs: [...this.eastMs], northMs: [...this.northMs], source: this.source }
  }

  /** Air velocity (east, north) at height h. */
  at(hAglM: number): Vec2 {
    return [interp(hAglM, this.heightAglM, this.eastMs), interp(hAglM, this.heightAglM, this.northMs)]
  }

  /** (speed, FROM-direction in degrees) at height h. */
  speedDirectionAt(hAglM: number): Vec2 {
    const [e, n] = this.at(hAglM)
    return windFromVector(e, n)
  }

  /**
   * Time-weighted mean air velocity along a trajectory sampled at (t_i, h_i):
   *
   *     W_mean = (1/T) ∫ W(h(t)) dt     (trapezoidal rule)
   */
  meanAlong(heightsAglM: ArrayLike<number>, timesS: ArrayLike<number>): Vec2 {
    const n = timesS.length
    if (n < 2 || timesS[n - 1] <= timesS[0]) return this.at(heightsAglM[0])
    const e: number[] = []
    const no: number[] = []
    for (let i = 0; i < n; i++) {
      const [we, wn] = this.at(heightsAglM[i])
      e.push(we)
      no.push(wn)
    }
    const span = timesS[n - 1] - timesS[0]
    return [trapz(e, timesS) / span, trapz(no, timesS) / span]
  }

  scaled(factor: number): WindProfile {
    return new WindProfile(
      this.heightAglM,
      this.eastMs.map((v) => v * factor),
      this.northMs.map((v) => v * factor),
      `${this.source} ×${+factor.toPrecision(3)}`,
    )
  }

  /**
   * Rotate the whole profile clockwise (as seen on a compass) by δ degrees.
   * A compass bearing b becomes b + δ. For a vector (e, n):
   *
   *     e' =  e cos δ + n sin δ
   *     n' = −e sin δ + n cos δ
   */
  rotated(deltaDeg: number): WindProfile {
    const d = deg2rad(deltaDeg)
    const c = Math.cos(d)
    const s = Math.sin(d)
    const e = this.eastMs.map((v, i) => v * c + this.northMs[i] * s)
    const n = this.eastMs.map((v, i) => -v * s + this.northMs[i] * c)
    const sign = deltaDeg >= 0 ? '+' : ''
    return new WindProfile(this.heightAglM, e, n, `${this.source} rot${sign}${+deltaDeg.toPrecision(3)}`)
  }

  /** Scale and rotate in one step (used by the Monte Carlo sampler). */
  perturbed(factor: number, deltaDeg: number): WindProfile {
    return this.rotated(deltaDeg).scaled(factor)
  }

  /** Highest data point, used to warn when a flight goes above the profile. */
  get topM(): number {
    return this.heightAglM[this.heightAglM.length - 1]
  }
}
