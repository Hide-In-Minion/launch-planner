import { beforeAll, describe, expect, it } from 'vitest'
import { WindProfile } from '../../src/lib/wind'
import { analyzeSimulation, type SimAnalysis, type WeathercockCalibration } from '../../src/ork/flightdata'
import { designSimulation } from '../../src/ork/models'
import { apogeeState, apogeeVelocityMs, ascentMeanWind, offsetM, weathercockFromCalibrations, type WeathercockModel } from '../../src/model/weathercock'
import { dual } from '../fixtures'
import { near } from '../helpers'

describe('weathercocking', () => {
  // OpenRocket's dual-deploy example, 'Simulation 2': 2 m/s wind from the east.
  let sim: SimAnalysis
  let model: WeathercockModel
  let simWind: WindProfile
  beforeAll(async () => {
    const d = await dual()
    sim = analyzeSimulation(d, designSimulation(d, 'Simulation 2')!)
    model = weathercockFromCalibrations([sim.weathercock])
    simWind = WindProfile.fromData(sim.windProfile!)
  })

  it('reproduces the sim at its own wind', () => {
    const s = apogeeState(model, sim, simWind)
    near(s.eastM, sim.apogeeEastM, { abs: 0.01 })
    near(s.northM, sim.apogeeNorthM, { abs: 0.01 })
    near(s.vEastMs, sim.weathercock!.upwindVelocityMs, { abs: 0.01 })
    near(s.altitudeM, sim.apogeeM!)
    expect(s.notes).toEqual([])
  })

  it('scales the offset with wind speed', () => {
    const s = apogeeState(model, sim, WindProfile.constant(4, 90)) // twice the sim's wind
    near(s.eastM, 2 * sim.weathercock!.upwindOffsetM, { abs: 0.05 })
  })

  it('points the offset into the wind', () => {
    const s = apogeeState(model, sim, WindProfile.constant(2, 0)) // north wind → apogee to the north
    near(s.northM, sim.weathercock!.upwindOffsetM, { abs: 0.05 })
    expect(Math.abs(s.eastM)).toBeLessThan(0.05)
    near(s.vNorthMs, sim.weathercock!.upwindVelocityMs, { abs: 0.02 })
  })

  it('fits a curve through two winds', () => {
    const cal = (w: number, d: number, u: number): WeathercockCalibration => ({
      windSpeedMs: w,
      windFromDeg: 90,
      upwindOffsetM: d,
      crosswindOffsetM: 0,
      upwindVelocityMs: u,
      crosswindVelocityMs: 0,
    })
    const m = weathercockFromCalibrations([cal(2, 40, 5), cal(6, 150, 14)])
    near(offsetM(m, 2), 40)
    near(offsetM(m, 6), 150)
    expect(m.k2).not.toBe(0)
    near(apogeeVelocityMs(m, 6), 14)
  })

  it('warns when extrapolating', () => {
    const s = apogeeState(model, sim, WindProfile.constant(9, 90)) // 4.5× the sim's 2 m/s
    expect(s.notes.some((n) => n.includes('extrapolated'))).toBe(true)
  })

  it('keeps apogee over the pad without a calibration', () => {
    const s = apogeeState(null, sim, WindProfile.constant(5, 0))
    expect([s.eastM, s.northM]).toEqual([0, 0])
    expect(s.notes.length).toBeGreaterThan(0)
  })

  it('takes the mean wind over the ascent', () => {
    const constant = WindProfile.constant(3, 180)
    const [e, n] = ascentMeanWind(constant, sim)
    near(e, constant.at(0)[0], { abs: 1e-12 })
    near(n, constant.at(0)[1])
    const sheared = WindProfile.fromSpeedDirection([0, sim.apogeeM!], [0, 10], [90, 90])
    const [east] = ascentMeanWind(sheared, sim)
    expect(east).toBeGreaterThan(-10) // between the ground and apogee values
    expect(east).toBeLessThan(0)
  })
})
