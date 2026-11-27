import { beforeAll, describe, expect, it } from 'vitest'
import { Atmosphere, G0 } from '../../src/lib/atmosphere'
import { bearingDeg, angleBetweenDeg } from '../../src/lib/geo'
import { normalSource } from '../../src/lib/random'
import { fpsToMs, ftToM, mphToMs } from '../../src/lib/units'
import { WindProfile } from '../../src/lib/wind'
import { analyzeSimulation } from '../../src/ork/flightdata'
import { designSimulation } from '../../src/ork/models'
import { chi2Quantile2, ellipseContains, ellipseFromSamples } from '../../src/model/ellipse'
import { DEFAULT_SPREADS, runMonteCarlo } from '../../src/model/montecarlo'
import { buildFlightModel, predictWithModel, type FlightModel } from '../../src/model/predict'
import { dual } from '../fixtures'
import { near } from '../helpers'

describe('ellipse fit', () => {
  it('recovers a Gaussian cloud: axes √(q·λ) along the eigenvectors', () => {
    // σ = 40 m along a bearing of 30°, 10 m across it.
    const z = normalSource(7)
    const n = 20000
    const east = new Float64Array(n)
    const north = new Float64Array(n)
    const b = (30 * Math.PI) / 180
    for (let i = 0; i < n; i++) {
      const a = 40 * z()
      const c = 10 * z()
      east[i] = 500 + a * Math.sin(b) + c * Math.cos(b)
      north[i] = -200 + a * Math.cos(b) - c * Math.sin(b)
    }
    const el = ellipseFromSamples(east, north)
    near(el.centerEastM, 500, { abs: 1 })
    near(el.centerNorthM, -200, { abs: 1 })
    near(el.q, chi2Quantile2(0.95), { rel: 0.04 }) // 5.991 for a Gaussian
    near(el.semiMajorM, 40 * Math.sqrt(chi2Quantile2(0.95)), { rel: 0.03 })
    near(el.semiMinorM, 10 * Math.sqrt(chi2Quantile2(0.95)), { rel: 0.03 })
    near(el.majorBearingDeg, 30, { abs: 1 })
    let inside = 0
    for (let i = 0; i < n; i++) if (ellipseContains(el, [east[i], north[i]])) inside++
    near(inside / n, 0.95, { abs: 0.002 }) // by construction
  })

  it('survives a cloud with no spread', () => {
    const el = ellipseFromSamples(new Float64Array(50).fill(3), new Float64Array(50).fill(4))
    expect(el.semiMajorM).toBeLessThan(0.01)
    expect(Number.isFinite(el.semiMinorM)).toBe(true)
  })
})

describe('Monte Carlo', () => {
  // A hand-built rocket: apogee 2,000 ft, drogue 75 ft/s, main 20 ft/s at 700 ft, no weathercocking.
  const RHO = 1.225
  const betaFor = (fps: number) => (2 * G0) / (RHO * fpsToMs(fps) ** 2)
  const simple: FlightModel = {
    label: 'hand calc',
    apogeeM: ftToM(2000),
    ascentTimeS: [],
    ascentAltitudeM: [],
    phases: [
      { name: 'drogue', betaM2Kg: betaFor(75), deployAltitudeM: null, source: 'manual' },
      { name: 'drogue + main', betaM2Kg: betaFor(20), deployAltitudeM: ftToM(700), source: 'manual' },
    ],
    weathercock: null,
    freeFallS: 0,
    freeFallBeta: 0,
    pathLengthM: [],
    pathVelocityMs: [],
    railLengthM: null,
    railExitVelocityMs: null,
    notes: [],
  }
  const west10 = WindProfile.constant(mphToMs(10), 270).toData()
  const atm = { siteElevationM: 0, surfaceTemperatureK: 288.15, surfacePressurePa: 101325 }

  it('collapses onto the deterministic landing with no spread', () => {
    const r = runMonteCarlo({ model: simple, wind: west10, atmosphere: atm, runs: 50, spreads: { windSpeedPct: 0, windDirDeg: 0, descentPct: 0 } })
    for (let i = 0; i < r.runs; i++) {
      near(r.east[i], r.nominalEastM, { abs: 1e-9 })
      near(r.north[i], r.nominalNorthM, { abs: 1e-9 })
    }
    // The nominal run is the full model's prediction for that wind and atmosphere.
    const p = predictWithModel(simple, WindProfile.fromData(west10), new Atmosphere(atm))
    near(r.nominalEastM, p.full.landingEastM, { abs: 1e-9 })
    near(r.nominalDescentS, p.full.descentTimeS, { abs: 1e-9 })
  })

  it('is reproducible for a seed and different across seeds', () => {
    const a = runMonteCarlo({ model: simple, wind: west10, atmosphere: atm, runs: 200, seed: 42 })
    const b = runMonteCarlo({ model: simple, wind: west10, atmosphere: atm, runs: 200, seed: 42 })
    const c = runMonteCarlo({ model: simple, wind: west10, atmosphere: atm, runs: 200, seed: 43 })
    expect(Array.from(a.east)).toEqual(Array.from(b.east))
    expect(Array.from(a.east)).not.toEqual(Array.from(c.east))
  })

  it('spreads along the wind for speed and across it for direction', () => {
    // Speed only: landings move along the wind line (east), so the ellipse lies east-west.
    const speed = runMonteCarlo({ model: simple, wind: west10, atmosphere: atm, runs: 400, spreads: { windSpeedPct: 25, windDirDeg: 0, descentPct: 0 } })
    expect(angleBetweenDeg(speed.ellipse.majorBearingDeg, 90)).toBeLessThan(1)
    // Drift scales with k, so σ_east/drift = 12.5 % (±25 % read as 2σ).
    const drift = speed.nominalEastM
    near(speed.ellipse.semiMajorM / Math.sqrt(speed.ellipse.q), 0.125 * drift, { rel: 0.12 })
    // Direction only: landings swing on an arc around the pad, so the ellipse lies north-south.
    const dir = runMonteCarlo({ model: simple, wind: west10, atmosphere: atm, runs: 400, spreads: { windSpeedPct: 0, windDirDeg: 20, descentPct: 0 } })
    expect(angleBetweenDeg(dir.ellipse.majorBearingDeg, 0)).toBeLessThan(2)
    // σ_δ = 10° ⇒ σ_cross ≈ drift · sin(10°)
    near(dir.ellipse.semiMajorM / Math.sqrt(dir.ellipse.q), drift * Math.sin((10 * Math.PI) / 180), { rel: 0.12 })
  })

  it('keeps 95 % of landings inside the 95 % ellipse with the default spreads', () => {
    const r = runMonteCarlo({ model: simple, wind: west10, atmosphere: atm, runs: 1000, spreads: DEFAULT_SPREADS, seed: 3 })
    let inside = 0
    for (let i = 0; i < r.runs; i++) if (ellipseContains(r.ellipse, [r.east[i], r.north[i]])) inside++
    near(inside / r.runs, 0.95, { abs: 0.002 })
    expect(angleBetweenDeg(bearingDeg(r.meanEastM, r.meanNorthM), 90)).toBeLessThan(5) // downwind of the pad
    expect(r.p95DistanceM).toBeGreaterThan(Math.hypot(r.nominalEastM, r.nominalNorthM))
  })

  describe('on a real OpenRocket rocket', () => {
    let model: FlightModel
    beforeAll(async () => {
      const d = await dual()
      const a = analyzeSimulation(d, designSimulation(d, 'Simulation 2')!)
      model = buildFlightModel(d, a)
    })

    it('runs 1,000 descents quickly and moves the weathercocked apogee with the wind', () => {
      const wind = WindProfile.fromSpeedDirection([0, 100, 300, 1000], [4, 6, 8, 11], [250, 260, 270, 280]).toData()
      const r = runMonteCarlo({ model, wind, atmosphere: { siteElevationM: 30 }, runs: 1000, seed: 11 })
      expect(r.runs).toBe(1000)
      expect(r.elapsedMs).toBeLessThan(15000)
      expect(r.ellipse.semiMajorM).toBeGreaterThan(r.ellipse.semiMinorM)
      // The ellipse centre sits near the nominal landing (the perturbations are centred).
      expect(Math.hypot(r.meanEastM - r.nominalEastM, r.meanNorthM - r.nominalNorthM)).toBeLessThan(0.25 * Math.hypot(r.nominalEastM, r.nominalNorthM) + 20)
    })
  })
})
