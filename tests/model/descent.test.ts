/** Descent models checked against hand calculations and exact solutions. */
import { describe, expect, it } from 'vitest'
import { Atmosphere, ConstantDensity, G0 } from '../../src/lib/atmosphere'
import { fpsToMs, ftToM, mToFt, mphToMs } from '../../src/lib/units'
import { WindProfile } from '../../src/lib/wind'
import {
  activePhases,
  driftEastM,
  fullDescent,
  integrateDescent,
  layerDescent,
  terminalVelocityMs,
  type RecoveryPhase,
} from '../../src/model/descent'
import { near } from '../helpers'

const RHO = 1.225
const ATM = new ConstantDensity(RHO)

/** β that gives this steady descent rate: v = √(2g/(ρβ)) ⇒ β = 2g/(ρv²). */
const betaFor = (rateFps: number, rho = RHO): number => (2 * G0) / (rho * fpsToMs(rateFps) ** 2)
const phase = (name: string, beta: number, deployAltitudeM: number | null = null): RecoveryPhase => ({ name, betaM2Kg: beta, deployAltitudeM, source: 'sim' })

// Hand-calculated case: apogee 2,000 ft; drogue at 75 ft/s down to 700 ft, then main at
// 20 ft/s; a 10 mph wind from the west everywhere; density held constant.
//   t_drogue = (2000 − 700) / 75 = 17.333 s
//   t_main   =  700 / 20         = 35.000 s
//   total    = 52.333 s
//   drift    = 14.667 ft/s × 52.333 s = 767.6 ft toward the east
const PHASES = [phase('drogue', betaFor(75)), phase('drogue + main', betaFor(20), ftToM(700))]
const WEST_10MPH = WindProfile.constant(mphToMs(10), 270)
const CALM = WindProfile.constant(0, 0)

describe('layer model', () => {
  it('matches the hand calculation in a constant wind', () => {
    const r = layerDescent(ftToM(2000), PHASES, WEST_10MPH, ATM)
    near(r.descentTimeS, 52.3333, { abs: 1e-3 })
    near(mToFt(r.landingEastM), 767.56, { abs: 0.05 })
    near(r.landingNorthM, 0, { abs: 1e-9 })
    const tDrogue = r.layers.filter((l) => l.phaseIndex === 0).reduce((s, l) => s + l.timeS, 0)
    const tMain = r.layers.filter((l) => l.phaseIndex === 1).reduce((s, l) => s + l.timeS, 0)
    near(tDrogue, 17.3333, { abs: 1e-3 })
    near(tMain, 35, { abs: 1e-3 })
    near(mToFt(r.groundSpeedMs), 20, { rel: 1e-9 })
  })

  it.each([5, 25, 33.3, 100, 1300])('does not depend on the layer thickness (%s ft) in uniform conditions', (layerFt) => {
    const r = layerDescent(ftToM(2000), PHASES, WEST_10MPH, ATM, { layerM: ftToM(layerFt) })
    near(mToFt(r.landingEastM), 767.56, { abs: 0.05 })
  })

  it('matches the hand calculation with wind shear', () => {
    // 5 mph below the main deploy altitude, 15 mph above it:
    //   15 mph = 22 ft/s for 17.333 s → 381.3 ft;  5 mph = 7.333 ft/s for 35 s → 256.7 ft;  638.0 ft
    const step = ftToM(700)
    const wind = WindProfile.fromSpeedDirection([0, step - 0.01, step + 0.01, 5000], [5, 5, 15, 15].map(mphToMs), [270, 270, 270, 270])
    near(mToFt(layerDescent(ftToM(2000), PHASES, wind, ATM).landingEastM), 638, { abs: 0.1 })
  })
})

describe('full model', () => {
  it('matches the hand calculation plus the exact main-opening transient', () => {
    // Started at terminal speed and already drifting with the wind, the full model differs
    // from the hand calculation only by the main-opening transient. Integrating
    // dv/dt = g(1 − v²/v_t²) from v0 down to v_t, the time saved versus steady descent is
    //     Δt_saved = (v_t/g) · ln((1 + v0/v_t) / 2)
    // 0.538 s here (75 → 20 ft/s), i.e. 7.9 ft less drift.
    const r = fullDescent(ftToM(2000), PHASES, WEST_10MPH, ATM, { startVEastMs: mphToMs(10), startVUpMs: -fpsToMs(75) })
    const vt = fpsToMs(20)
    const v0 = fpsToMs(75)
    const dtSaved = (vt / G0) * Math.log((1 + v0 / vt) / 2)
    near(dtSaved, 0.538, { abs: 1e-3 })
    near(mToFt(r.landingEastM), mToFt(mphToMs(10) * (52.3333 - dtSaved)), { rel: 1e-3 })
    near(r.descentTimeS, 52.3333 - dtSaved, { rel: 1e-3 })
    near(mToFt(r.groundSpeedMs), 20, { rel: 1e-3 })
  })

  it('matches the exact fall from rest', () => {
    // Falling from rest under quadratic drag has an exact solution:
    //   h0 − h(t) = (v_t²/g) · ln(cosh(g·t/v_t))  ⇒  t_ground = (v_t/g) · arccosh(exp(g·h0/v_t²))
    const vt = 20
    const h0 = 1000
    const r = fullDescent(h0, [phase('chute', (2 * G0) / (RHO * vt ** 2))], CALM, ATM)
    near(r.descentTimeS, (vt / G0) * Math.acosh(Math.exp((G0 * h0) / vt ** 2)), { rel: 1e-6 })
    near(r.groundSpeedMs, vt, { rel: 1e-6 })
  })

  it('carries the apogee velocity', () => {
    // With no wind, a rocket moving sideways at apogee keeps going for a while: about
    // 1 to 1.6 × u0·v_t/g. The layer model ignores this.
    const vt = 28
    const u0 = 7
    const p = phase('drogue', (2 * G0) / (RHO * vt ** 2))
    const full = fullDescent(500, [p], CALM, ATM, { startVEastMs: u0 })
    const layer = layerDescent(500, [p], CALM, ATM)
    expect(layer.landingEastM).toBe(0)
    expect(full.landingEastM).toBeGreaterThan((1.0 * u0 * vt) / G0)
    expect(full.landingEastM).toBeLessThan((1.6 * u0 * vt) / G0)
    expect(Math.abs(full.landingNorthM)).toBeLessThan(1e-9)
  })

  it('never opens a main set above apogee', () => {
    const phases = [phase('drogue', betaFor(75)), phase('drogue + main', betaFor(20), 300)]
    expect(activePhases(phases, 200)).toHaveLength(1)
    near(layerDescent(200, phases, WEST_10MPH, ATM).descentTimeS, 200 / fpsToMs(75))
    near(fullDescent(200, phases, WEST_10MPH, ATM).groundSpeedMs, fpsToMs(75), { rel: 0.01 })
  })

  it('adds up its per-layer breakdown', () => {
    for (const r of [layerDescent(ftToM(2000), PHASES, WEST_10MPH, ATM), fullDescent(ftToM(2000), PHASES, WEST_10MPH, ATM)]) {
      near(r.layers.reduce((s, l) => s + l.timeS, 0), r.descentTimeS, { rel: 1e-3 })
      near(r.layers.reduce((s, l) => s + l.driftEastM, 0), driftEastM(r), { rel: 1e-3 })
      near(r.layers[0].topM, ftToM(2000))
      expect(r.layers[r.layers.length - 1].bottomM).toBe(0)
    }
  })

  it('opens the chute lower after a free-fall delay', () => {
    const p = phase('chute', betaFor(20))
    const delayed = fullDescent(500, [p], CALM, ATM, { freeFallS: 2 })
    const onTime = fullDescent(500, [p], CALM, ATM)
    // Falling 2 s without drag drops ~19.6 m, so the chute opens lower and the descent is shorter.
    near(delayed.phaseOpenAltitudesM[0], 500 - 0.5 * G0 * 4, { abs: 0.5 })
    expect(delayed.descentTimeS).toBeLessThan(onTime.descentTimeS)
  })

  it('rotates and scales the wind per run', () => {
    // A Monte Carlo run with the wind 20 % stronger and turned 90° clockwise (from the west
    // to from the north) is the same as a run in that wind.
    const beta = betaFor(20)
    const start = { altM: 300, eastM: 0, northM: 0, vEastMs: 0, vNorthMs: 0, vUpMs: 0 }
    const adjusted = integrateDescent(start, [beta], [Infinity], WEST_10MPH, ATM, { windScale: 1.2, windRotationDeg: 90 })
    const direct = integrateDescent(start, [beta], [Infinity], WindProfile.constant(1.2 * mphToMs(10), 0), ATM)
    near(adjusted.northM, direct.northM, { rel: 1e-9 })
    expect(adjusted.northM).toBeLessThan(-50) // blown toward the south
    near(adjusted.eastM, 0, { abs: 1e-9 })
    near(adjusted.timeS, direct.timeS, { rel: 1e-12 })
  })
})

describe('density', () => {
  it('makes descent faster aloft', () => {
    // v_t ∝ 1/√ρ: 4.98 % faster at 1 km than at sea level (ISA).
    const p = phase('chute', betaFor(20))
    const atm = new Atmosphere()
    near(terminalVelocityMs(p, atm.density(1000)) / terminalVelocityMs(p, atm.density(0)), Math.sqrt(1.225 / 1.1116), { rel: 2e-4 })
    // So with real air the descent takes a little less time than the constant-density hand calc.
    expect(layerDescent(ftToM(2000), PHASES, WEST_10MPH, atm).descentTimeS).toBeLessThan(52.3333)
  })
})
