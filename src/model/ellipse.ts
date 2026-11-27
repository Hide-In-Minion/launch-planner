/**
 * The landing ellipse: the smallest ellipse of the landing cloud's own shape that holds a
 * given share (95 %) of the Monte Carlo landings.
 *
 * With sample mean μ and covariance Σ of the landing points x_i, each point's squared
 * Mahalanobis distance is
 *
 *     d_i² = (x_i − μ)ᵀ Σ⁻¹ (x_i − μ)
 *
 * The 95 % ellipse is { x : (x − μ)ᵀ Σ⁻¹ (x − μ) ≤ q } with q the 95th percentile of the
 * d_i², so it contains 95 % of the actual landings even when the cloud isn't Gaussian (for
 * a Gaussian cloud q → χ²₂(0.95) = 5.991). Its axes lie along the eigenvectors of Σ, with
 * semi-axes √(q·λ₁) and √(q·λ₂), where λ₁ ≥ λ₂ are the eigenvalues:
 *
 *     λ = (σ_ee + σ_nn)/2 ± √(((σ_ee − σ_nn)/2)² + σ_en²)
 */

import { bearingDeg, type Vec2 } from '../lib/geo'
import { deg2rad, mod, percentile } from '../lib/num'

export interface Ellipse {
  centerEastM: number
  centerNorthM: number
  semiMajorM: number
  semiMinorM: number
  /** Compass bearing of the major axis, 0–180°. */
  majorBearingDeg: number
  /** Mahalanobis² threshold that encloses `coverage` of the samples. */
  q: number
  coverage: number
  /** Covariance [σ_ee, σ_en, σ_nn] in m². */
  cov: [number, number, number]
  /** Inverse covariance [Σ⁻¹_ee, Σ⁻¹_en, Σ⁻¹_nn]. */
  inv: [number, number, number]
}

/** χ²₂ quantile for a Gaussian cloud: q = −2 ln(1 − p). */
export const chi2Quantile2 = (p: number): number => -2 * Math.log(1 - p)

export function ellipseFromSamples(east: ArrayLike<number>, north: ArrayLike<number>, coverage = 0.95): Ellipse {
  const n = east.length
  if (n === 0) throw new Error('No landings to fit an ellipse to.')
  let me = 0
  let mn = 0
  for (let i = 0; i < n; i++) {
    me += east[i]
    mn += north[i]
  }
  me /= n
  mn /= n
  let see = 0
  let sen = 0
  let snn = 0
  for (let i = 0; i < n; i++) {
    const de = east[i] - me
    const dn = north[i] - mn
    see += de * de
    sen += de * dn
    snn += dn * dn
  }
  const dof = Math.max(n - 1, 1)
  see /= dof
  sen /= dof
  snn /= dof
  // A tiny floor keeps Σ invertible when every run lands in the same spot (no spread).
  const eps = Math.max(1e-6, 1e-9 * (see + snn))
  see += eps
  snn += eps
  const det = see * snn - sen * sen
  const inv: [number, number, number] = [snn / det, -sen / det, see / det]
  const d2 = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const de = east[i] - me
    const dn = north[i] - mn
    d2[i] = inv[0] * de * de + 2 * inv[1] * de * dn + inv[2] * dn * dn
  }
  const q = n >= 20 ? percentile(d2, coverage * 100) : chi2Quantile2(coverage)
  const half = (see + snn) / 2
  const root = Math.sqrt(((see - snn) / 2) ** 2 + sen * sen)
  const l1 = half + root
  const l2 = Math.max(half - root, 0)
  let v: Vec2
  if (Math.abs(sen) > 1e-12 * (see + snn)) v = [l1 - snn, sen]
  else v = see >= snn ? [1, 0] : [0, 1]
  return {
    centerEastM: me,
    centerNorthM: mn,
    semiMajorM: Math.sqrt(q * l1),
    semiMinorM: Math.sqrt(q * l2),
    majorBearingDeg: mod(bearingDeg(v[0], v[1]), 180),
    q,
    coverage,
    cov: [see, sen, snn],
    inv,
  }
}

/** Unit vectors along the major axis (u) and minor axis (w, to the right of u). */
export function ellipseAxes(el: Ellipse): [Vec2, Vec2] {
  const b = deg2rad(el.majorBearingDeg)
  return [
    [Math.sin(b), Math.cos(b)],
    [Math.cos(b), -Math.sin(b)],
  ]
}

/** Points on the ellipse boundary (east, north), counter-clockwise from the major axis. */
export function ellipseBoundary(el: Ellipse, count = 72): Vec2[] {
  const [u, w] = ellipseAxes(el)
  const pts: Vec2[] = []
  for (let i = 0; i < count; i++) {
    const t = (2 * Math.PI * i) / count
    const a = el.semiMajorM * Math.cos(t)
    const b = el.semiMinorM * Math.sin(t)
    pts.push([el.centerEastM + a * u[0] + b * w[0], el.centerNorthM + a * u[1] + b * w[1]])
  }
  return pts
}

/** (x − μ)ᵀ Σ⁻¹ (x − μ) ≤ q */
export function ellipseContains(el: Ellipse, p: Vec2): boolean {
  const de = p[0] - el.centerEastM
  const dn = p[1] - el.centerNorthM
  return el.inv[0] * de * de + 2 * el.inv[1] * de * dn + el.inv[2] * dn * dn <= el.q
}

/** Coordinates in which the ellipse is the unit circle (for intersection tests). */
export function toUnitCircle(el: Ellipse, p: Vec2): Vec2 {
  const [u, w] = ellipseAxes(el)
  const de = p[0] - el.centerEastM
  const dn = p[1] - el.centerNorthM
  return [(de * u[0] + dn * u[1]) / Math.max(el.semiMajorM, 1e-3), (de * w[0] + dn * w[1]) / Math.max(el.semiMinorM, 1e-3)]
}
