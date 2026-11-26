/**
 * Descent from apogee to the ground: how far the rocket drifts and where it lands.
 *
 * Recovery phases
 * ---------------
 * A phase is the set of devices that are out, with ballistic parameter
 *
 *     β = Σ(Cd·A) / m      [m²/kg]
 *
 * measured from the OpenRocket sim (see ork/flightdata.ts), or estimated from chute
 * size, Cd and mass. Phase 0 opens at apogee (or on motor ejection). A later phase opens
 * when the rocket descends through its deploy altitude. Devices stay out once deployed,
 * so after the main opens the drogue's drag still counts, as in OpenRocket. A deploy
 * altitude above apogee never fires (OpenRocket deploys on the way DOWN through it).
 *
 * Setting drag equal to weight gives the steady descent rate at height h:
 *
 *     m·g = ½ · ρ(h) · v² · Σ(Cd·A)   ⇒   v_t(h) = √(2g / (ρ(h)·β))
 *
 * 1) Layer model
 * --------------
 * Step down from apogee in layers of thickness Δh. In layer i, with mid-height h_i:
 *
 *     t_i     = Δh / v_t(h_i)            time to fall through the layer
 *     drift_i = W(h_i) · t_i             wind vector at that height × time
 *     landing = apogee position + Σ drift_i
 *
 * Layer edges are placed exactly at every deploy altitude, so a phase change never falls
 * inside a layer and the result doesn't depend on the layer thickness when the wind and
 * density are uniform.
 *
 * 2) Full model (point mass, drag relative to the moving air) — the default
 * --------------------------------------------------------------------------
 * Newton's second law with gravity and quadratic drag on the AIR-RELATIVE velocity, the
 * same equations OpenRocket uses once a recovery device is out:
 *
 *     dv/dt = −g ẑ − (ρ(h)·β/2) · |v − W(h)| · (v − W(h))
 *     dx/dt = v
 *
 * Integrated with 4th-order Runge-Kutta from the apogee state: position, plus the
 * horizontal velocity the rocket still has there. In steady descent v → W − v_t ẑ, which
 * is exactly the layer model. The full model also captures:
 *
 *   (a) speed changes take time. Integrating dv/dt = g(1 − v²/v_t²) from a speed v0 to the
 *       new steady speed v_t changes the descent time by
 *
 *           Δt = (v_t/g) · ln(2 / (1 + v0/v_t))
 *
 *       After apogee (v0 = 0) that's a lag of (v_t/g)·ln 2. When the main opens (v0 > v_t)
 *       it's a small saving, e.g. −0.54 s for 75 → 20 ft/s.
 *   (b) the carry: a weathercocked rocket is still moving upwind at apogee (relative air
 *       speed u0) and keeps going until drag bleeds that off. The time constant is about
 *       v_t/g. Integrating gives an extra upwind travel of 1 to 1.6 times u0·v_t/g, the
 *       larger factor at small u0 because drag is weak while the rocket is still slow. For
 *       a fast drogue (v_t ≈ 28 m/s, u0 ≈ 7 m/s) that's about 30 m (100 ft), the main
 *       reason the layer model alone can miss OpenRocket's landing point by more than 50 ft.
 */

import { G0, type DensityModel } from '../lib/atmosphere'
import { deg2rad, interp } from '../lib/num'
import type { WindProfile } from '../lib/wind'

export const DEFAULT_LAYER_M = 7.62 // 25 ft

export interface RecoveryPhase {
  name: string
  /** Σ(Cd·A)/m with this phase's devices out. */
  betaM2Kg: number
  /** null: opens at the start of the descent. */
  deployAltitudeM: number | null
  /** 'sim' (measured), 'estimate', 'manual' or 'derived'. */
  source: string
}

/** v_t = √(2g / (ρβ)). */
export const terminalVelocityMs = (p: RecoveryPhase, density: number, gravity = G0): number =>
  Math.sqrt((2 * gravity) / (density * p.betaM2Kg))

export interface DescentLayer {
  topM: number
  bottomM: number
  /** −1 = free fall before the first device opens. */
  phaseIndex: number
  timeS: number
  driftEastM: number
  driftNorthM: number
}

export const layerRateMs = (l: DescentLayer): number => (l.timeS > 0 ? (l.topM - l.bottomM) / l.timeS : NaN)

export interface Track {
  t: number[]
  east: number[]
  north: number[]
  alt: number[]
}

export interface DescentResult {
  method: 'layer' | 'full'
  startEastM: number
  startNorthM: number
  startAltitudeM: number
  landingEastM: number
  landingNorthM: number
  descentTimeS: number
  /** Vertical speed at touchdown. */
  groundSpeedMs: number
  layers: DescentLayer[]
  track: Track
  phaseOpenAltitudesM: number[]
}

export const driftEastM = (r: DescentResult): number => r.landingEastM - r.startEastM
export const driftNorthM = (r: DescentResult): number => r.landingNorthM - r.startNorthM

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * Phases that actually open on this descent, with the altitude they open at. Phase 0 opens
 * at the start. A later phase opens only if its deploy altitude is below the start and
 * below the previous phase's opening altitude.
 */
export function activePhases(phases: RecoveryPhase[], startAltitudeM: number): [RecoveryPhase, number][] {
  if (!phases.length) throw new Error('At least one recovery phase is needed.')
  const out: [RecoveryPhase, number][] = [[phases[0], startAltitudeM]]
  for (const p of phases.slice(1)) {
    const alt = p.deployAltitudeM
    if (alt !== null && alt > 0 && alt < out[out.length - 1][1]) out.push([p, alt])
  }
  return out
}

/** Descending layer boundaries from the start altitude to 0, with an edge at every deploy altitude. */
export function layerEdges(startAltitudeM: number, deployAltitudes: number[], layerM: number): number[] {
  // numpy.arange(start, 0, -layer): count = ceil((stop − start)/step), values start + i·δ
  // where δ is the rounded first difference (numpy's own fill rule).
  const count = Math.max(0, Math.ceil((0 - startAltitudeM) / -layerM))
  const regular: number[] = []
  if (count > 0) regular.push(startAltitudeM)
  if (count > 1) {
    const second = startAltitudeM + -layerM
    const delta = second - startAltitudeM
    regular.push(second)
    for (let i = 2; i < count; i++) regular.push(startAltitudeM + i * delta)
  }
  const extra = deployAltitudes.filter((a) => a > 0 && a < startAltitudeM)
  const edges = [...new Set([...regular, ...extra, 0, startAltitudeM])].sort((a, b) => a - b)
  return edges.reverse()
}

/** Index of the phase in force for a layer whose top is `top` (openAlts descending). */
function phaseAt(top: number, openAlts: number[]): number {
  let idx = 0
  openAlts.forEach((a, i) => {
    if (a >= top - 1e-9) idx = i
  })
  return idx
}

// ---------------------------------------------------------------------------
// 1) Layer model
// ---------------------------------------------------------------------------

export interface LayerOptions {
  startEastM?: number
  startNorthM?: number
  layerM?: number
  gravity?: number
}

/** Layer integration: t_i = Δh / v_t(h_i), drift_i = W(h_i)·t_i. */
export function layerDescent(
  startAltitudeM: number,
  phases: RecoveryPhase[],
  wind: WindProfile,
  atmosphere: DensityModel,
  opts: LayerOptions = {},
): DescentResult {
  const gravity = opts.gravity ?? G0
  const startE = opts.startEastM ?? 0
  const startN = opts.startNorthM ?? 0
  const active = activePhases(phases, startAltitudeM)
  const openAlts = active.map(([, a]) => a)
  const edges = layerEdges(startAltitudeM, openAlts.slice(1), opts.layerM ?? DEFAULT_LAYER_M)
  let east = startE
  let north = startN
  let t = 0
  const track: Track = { t: [0], east: [east], north: [north], alt: [startAltitudeM] }
  const layers: DescentLayer[] = []
  let v = 0
  for (let i = 0; i + 1 < edges.length; i++) {
    const top = edges[i]
    const bottom = edges[i + 1]
    const mid = 0.5 * (top + bottom)
    const idx = phaseAt(top, openAlts)
    const beta = active[idx][0].betaM2Kg
    v = Math.sqrt((2 * gravity) / (atmosphere.density(mid) * beta)) // v_t(h_i)
    const dt = (top - bottom) / v // t_i
    const [wE, wN] = wind.at(mid)
    const de = wE * dt // drift_i = W(h_i)·t_i
    const dn = wN * dt
    east += de
    north += dn
    t += dt
    layers.push({ topM: top, bottomM: bottom, phaseIndex: idx, timeS: dt, driftEastM: de, driftNorthM: dn })
    track.t.push(t)
    track.east.push(east)
    track.north.push(north)
    track.alt.push(bottom)
  }
  return {
    method: 'layer',
    startEastM: startE,
    startNorthM: startN,
    startAltitudeM,
    landingEastM: east,
    landingNorthM: north,
    descentTimeS: t,
    groundSpeedMs: v,
    layers,
    track,
    phaseOpenAltitudesM: openAlts,
  }
}

// ---------------------------------------------------------------------------
// 2) Full model
// ---------------------------------------------------------------------------

export interface DescentStart {
  altM: number
  eastM: number
  northM: number
  vEastMs: number
  vNorthMs: number
  vUpMs: number
}

export interface IntegrateOptions {
  /** Seconds before phase 0 opens (a deployment delay after apogee). */
  freeFallS?: number
  /** The bare rocket's β during that delay (0 = no drag). */
  freeFallBeta?: number
  dtMax?: number
  gravity?: number
  /** Keep the trajectory (for maps and the per-layer breakdown). */
  record?: boolean
  maxTimeS?: number
  /** Per-run wind adjustment for the Monte Carlo: W' = k · R(δ) · W. */
  windScale?: number
  windRotationDeg?: number
}

export interface IntegrateResult {
  eastM: number
  northM: number
  timeS: number
  vUpMs: number
  steps: number
  track?: Track
  openedAt?: number[]
}

/**
 * RK4 integration of one descent.
 *
 *   betas    β of each phase
 *   openAlts opening altitude of each phase (phase 0 opens at the start)
 *
 * Step size: small enough to resolve the drag time constant 1/(ρβ|v_rel|), capped at dtMax.
 */
export function integrateDescent(
  start: DescentStart,
  betas: number[],
  openAlts: number[],
  wind: WindProfile,
  atmosphere: DensityModel,
  opts: IntegrateOptions = {},
): IntegrateResult {
  const freeFallS = opts.freeFallS ?? 0
  const freeFallBeta = opts.freeFallBeta ?? 0
  const dtMax = opts.dtMax ?? 0.05
  const gravity = opts.gravity ?? G0
  const record = opts.record ?? false
  const maxTimeS = opts.maxTimeS ?? 7200
  const nPhases = openAlts.length
  const hs = wind.heightAglM
  const es = wind.eastMs
  const ns = wind.northMs
  const scale = opts.windScale ?? 1
  const rot = deg2rad(opts.windRotationDeg ?? 0)
  const adjust = scale !== 1 || rot !== 0
  const cosR = Math.cos(rot)
  const sinR = Math.sin(rot)

  let e = start.eastM
  let n = start.northM
  let h = start.altM
  let ve = start.vEastMs
  let vn = start.vNorthMs
  let vz = start.vUpMs
  let t = 0
  let phase = freeFallS > 0 ? -1 : 0
  const openedAt: number[] = freeFallS <= 0 ? [h] : []
  const track: Track | undefined = record ? { t: [0], east: [e], north: [n], alt: [h] } : undefined

  // Derivative outputs (module-free scratch values: no allocation in the hot loop).
  let ae = 0
  let an = 0
  let az = 0
  let rate = 0
  let beta = 0
  const deriv = (hh: number, vve: number, vvn: number, vvz: number): void => {
    hh = Math.max(hh, 0)
    let wE = interp(hh, hs, es)
    let wN = interp(hh, hs, ns)
    if (adjust) {
      // Rotate by δ (compass sense) and scale.
      const re = scale * (wE * cosR + wN * sinR)
      const rn = scale * (-wE * sinR + wN * cosR)
      wE = re
      wN = rn
    }
    const uE = vve - wE // velocity relative to the air
    const uN = vvn - wN
    const vrel = Math.sqrt(uE * uE + uN * uN + vvz * vvz)
    const drag = 0.5 * atmosphere.density(hh) * beta * vrel // (ρβ/2)|v_rel|
    ae = -drag * uE
    an = -drag * uN
    az = -gravity - drag * vvz
    rate = 2 * drag
  }

  let steps = 0
  for (;;) {
    beta = phase >= 0 ? betas[Math.min(phase, nPhases - 1)] : freeFallBeta
    deriv(h, ve, vn, vz)
    let dt = Math.min(dtMax, 0.5 / Math.max(rate, 1e-9))
    if (freeFallS > 0 && phase < 0) {
      const left = freeFallS - t
      if (left > 1e-9) dt = Math.min(dt, left)
    }
    // k1 (rate already evaluated at s0)
    const k1e = ve, k1n = vn, k1h = vz, k1ve = ae, k1vn = an, k1vz = az
    const hdt = 0.5 * dt
    // k2
    const s2ve = ve + hdt * k1ve, s2vn = vn + hdt * k1vn, s2vz = vz + hdt * k1vz
    deriv(h + hdt * k1h, s2ve, s2vn, s2vz)
    const k2e = s2ve, k2n = s2vn, k2h = s2vz, k2ve = ae, k2vn = an, k2vz = az
    // k3
    const s3ve = ve + hdt * k2ve, s3vn = vn + hdt * k2vn, s3vz = vz + hdt * k2vz
    deriv(h + hdt * k2h, s3ve, s3vn, s3vz)
    const k3e = s3ve, k3n = s3vn, k3h = s3vz, k3ve = ae, k3vn = an, k3vz = az
    // k4
    const s4ve = ve + dt * k3ve, s4vn = vn + dt * k3vn, s4vz = vz + dt * k3vz
    deriv(h + dt * k3h, s4ve, s4vn, s4vz)
    const k4e = s4ve, k4n = s4vn, k4h = s4vz, k4ve = ae, k4vn = an, k4vz = az
    const dt6 = dt / 6
    const e1 = e + dt6 * (k1e + 2 * k2e + 2 * k3e + k4e)
    const n1 = n + dt6 * (k1n + 2 * k2n + 2 * k3n + k4n)
    const h1 = h + dt6 * (k1h + 2 * k2h + 2 * k3h + k4h)
    const ve1 = ve + dt6 * (k1ve + 2 * k2ve + 2 * k3ve + k4ve)
    const vn1 = vn + dt6 * (k1vn + 2 * k2vn + 2 * k3vn + k4vn)
    const vz1 = vz + dt6 * (k1vz + 2 * k2vz + 2 * k3vz + k4vz)
    steps++

    // Touchdown: interpolate within the step to h = 0.
    if (h1 <= 0) {
      const frac = h / (h - h1)
      const res: IntegrateResult = {
        eastM: e + frac * (e1 - e),
        northM: n + frac * (n1 - n),
        timeS: t + frac * dt,
        vUpMs: vz + frac * (vz1 - vz),
        steps,
      }
      if (track) {
        track.t.push(res.timeS)
        track.east.push(res.eastM)
        track.north.push(res.northM)
        track.alt.push(0)
        res.track = track
        res.openedAt = openedAt
      }
      return res
    }

    e = e1
    n = n1
    h = h1
    ve = ve1
    vn = vn1
    vz = vz1
    t += dt

    // Phase changes: the first device after the free-fall delay, later ones by altitude.
    if (freeFallS > 0 && phase < 0 && t >= freeFallS - 1e-9) {
      phase = 0
      if (record) openedAt.push(h)
    }
    while (phase >= 0 && phase + 1 < nPhases && h < openAlts[phase + 1]) {
      if (record) openedAt.push(h)
      phase++
    }
    if (track) {
      track.t.push(t)
      track.east.push(e)
      track.north.push(n)
      track.alt.push(h)
    }
    if (t > maxTimeS) throw new Error('Descent integration did not reach the ground.')
  }
}

export interface FullOptions extends LayerOptions {
  startVEastMs?: number
  startVNorthMs?: number
  startVUpMs?: number
  freeFallS?: number
  freeFallBeta?: number
  dtMax?: number
}

/** One descent with the full model, plus a per-layer breakdown of time and drift. */
export function fullDescent(
  startAltitudeM: number,
  phases: RecoveryPhase[],
  wind: WindProfile,
  atmosphere: DensityModel,
  opts: FullOptions = {},
): DescentResult {
  const startE = opts.startEastM ?? 0
  const startN = opts.startNorthM ?? 0
  const active = activePhases(phases, startAltitudeM)
  const openAlts = [Infinity, ...active.slice(1).map(([, a]) => a)]
  const betas = active.map(([p]) => p.betaM2Kg)
  const res = integrateDescent(
    { altM: startAltitudeM, eastM: startE, northM: startN, vEastMs: opts.startVEastMs ?? 0, vNorthMs: opts.startVNorthMs ?? 0, vUpMs: opts.startVUpMs ?? 0 },
    betas,
    openAlts,
    wind,
    atmosphere,
    { freeFallS: opts.freeFallS, freeFallBeta: opts.freeFallBeta, dtMax: opts.dtMax, gravity: opts.gravity, record: true },
  )
  const track = res.track!
  const opened = res.openedAt!

  // Per-layer breakdown: interpolate the time and position where the track crosses each edge.
  const hMono: number[] = []
  let lo = Infinity
  for (const a of track.alt) {
    lo = Math.min(lo, a) // altitude only decreases after apogee
    hMono.push(lo)
  }
  const negH = hMono.map((x) => -x)
  const edges = layerEdges(startAltitudeM, opened.slice(1), opts.layerM ?? DEFAULT_LAYER_M)
  const tAt = edges.map((x) => interp(-x, negH, track.t))
  const eAt = edges.map((x) => interp(-x, negH, track.east))
  const nAt = edges.map((x) => interp(-x, negH, track.north))
  const firstOpen = opened.length ? opened[0] : startAltitudeM
  const layers: DescentLayer[] = []
  for (let i = 0; i + 1 < edges.length; i++) {
    const top = edges[i]
    layers.push({
      topM: top,
      bottomM: edges[i + 1],
      phaseIndex: top > firstOpen + 1e-6 ? -1 : phaseAt(top, opened),
      timeS: tAt[i + 1] - tAt[i],
      driftEastM: eAt[i + 1] - eAt[i],
      driftNorthM: nAt[i + 1] - nAt[i],
    })
  }
  return {
    method: 'full',
    startEastM: startE,
    startNorthM: startN,
    startAltitudeM,
    landingEastM: res.eastM,
    landingNorthM: res.northM,
    descentTimeS: res.timeS,
    groundSpeedMs: Math.abs(res.vUpMs),
    layers,
    track,
    phaseOpenAltitudesM: opened,
  }
}
