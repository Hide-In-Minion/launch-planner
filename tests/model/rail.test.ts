import { beforeAll, describe, expect, it } from 'vitest'
import { fpsToMs, ftToM, mphToMs } from '../../src/lib/units'
import { analyzeSimulation, type SimAnalysis } from '../../src/ork/flightdata'
import { designSimulation } from '../../src/ork/models'
import { angleOfAttackDeg, railExit } from '../../src/model/rail'
import { dual } from '../fixtures'
import { near } from '../helpers'

describe('rail exit', () => {
  // OpenRocket's dual-deploy example, 'Simulation 2' (10 ft rail in the sim).
  let sim: SimAnalysis
  let reported: number
  beforeAll(async () => {
    const d = await dual()
    const s = designSimulation(d, 'Simulation 2')!
    sim = analyzeSimulation(d, s)
    reported = s.summary!.railExitVelocityMs!
  })

  it('computes the angle of attack', () => {
    // 10 mph crosswind (14.67 ft/s) at 60 ft/s off the rail: atan(14.67/60) = 13.7°
    near(angleOfAttackDeg(mphToMs(10), fpsToMs(60)), 13.74, { abs: 0.01 })
    expect(angleOfAttackDeg(0, 15)).toBe(0)
  })

  it("reproduces OpenRocket at the sim's rail", () => {
    // At the sim's own rail length we read the speed at exactly that travel, which is at or
    // just below OpenRocket's value (taken at the first saved sample past the rail end).
    const r = railExit(sim, sim.railLengthM!)
    near(r.velocityMs!, reported, { rel: 0.05 })
    expect(r.velocityMs!).toBeLessThanOrEqual(reported)
    expect(r.method).toBe('sim time series')
  })

  it('is faster off a longer rail', () => {
    const v10 = railExit(sim, ftToM(10)).velocityMs!
    const v12 = railExit(sim, ftToM(12))
    expect(v12.velocityMs!).toBeGreaterThan(v10)
    expect(v12.method).toContain("past the sim's rail end")
  })

  it('gives wind and gust angles', () => {
    const r = railExit(sim, ftToM(8), { windMs: mphToMs(10), gustMs: mphToMs(20) })
    near(r.aoaDeg!, (Math.atan(mphToMs(10) / r.velocityMs!) * 180) / Math.PI)
    expect(r.aoaGustDeg!).toBeGreaterThan(r.aoaDeg!)
  })

  it('shortens travel by the rail-button offset', () => {
    const full = railExit(sim, ftToM(8))
    const offset = railExit(sim, ftToM(8), { buttonOffsetM: 0.3 })
    near(offset.effectiveLengthM, ftToM(8) - 0.3)
    expect(offset.velocityMs!).toBeLessThan(full.velocityMs!)
  })

  it('scales with √L without a time series', () => {
    // No time series: v² = 2as with constant acceleration, so v scales as √L.
    const bare = { ...sim, pathLengthM: [], pathVelocityMs: [] }
    const r = railExit(bare, 2 * sim.railLengthM!)
    near(r.velocityMs!, sim.railExitVelocityMs! * Math.sqrt(2))
    expect(r.method).toContain('estimate')
  })

  it('handles manual and missing values', () => {
    expect(railExit(null, 2.4, { manualVelocityMs: 17 }).velocityMs).toBe(17)
    expect(railExit(null, 2.4).velocityMs).toBeNull()
  })
})
