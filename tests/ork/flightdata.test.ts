import { gzipSync } from 'node:zlib'
import { basename } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import * as u from '../../src/lib/units'
import {
  analyzeSimulation,
  estimateDescentPhases,
  offsetPerMs,
  phaseBeta,
  phaseDescentRateMs,
  type SimAnalysis,
} from '../../src/ork/flightdata'
import { cdAreaM2, designDevice, designSimulation, mainBranch, type RocketDesign } from '../../src/ork/models'
import { parseOrkBytes } from '../../src/ork/parser'
import { EXAMPLE_PATHS, HAVE_DRAGO, LEGACY_XML, drago, dual, enc, parseFile, xmlParser } from '../fixtures'
import { near } from '../helpers'

const A_DROGUE = (Math.PI * 0.4572 ** 2) / 4
const A_MAIN = (Math.PI * 1.524 ** 2) / 4

describe.skipIf(!HAVE_DRAGO)('flight data: Drago 3 XL (private file)', () => {
  let d: RocketDesign
  let sim3: SimAnalysis
  beforeAll(async () => {
    d = await drago()
    sim3 = analyzeSimulation(d, designSimulation(d, 'Simulation 3')!)
  })

  it("interpolates rail exit at the sim's rail length", () => {
    // Interpolated at exactly the rail length, so at or just below OpenRocket's value,
    // which is taken at the first saved sample past the rail end.
    for (const sim of d.simulations) {
      const a = analyzeSimulation(d, sim)
      const reported = sim.summary!.railExitVelocityMs!
      near(a.railExitVelocityMs!, reported, { rel: 0.05 })
      expect(a.railExitVelocityMs!).toBeLessThanOrEqual(reported + 0.05)
    }
  })

  it('measures drag that matches the chute design', () => {
    const [drogue, both] = sim3.descentPhases
    expect(drogue.deviceNames).toEqual(['Drogue Parachute'])
    expect(drogue.trigger!.event).toBe('apogee')
    expect(both.opened).toEqual(['Main Parachute'])
    near(both.trigger!.altitudeM!, 182.88)
    near(drogue.betaM2Kg!, (0.8 * A_DROGUE) / 6.61, { rel: 2e-3 })
    near(both.betaM2Kg!, (0.8 * (A_DROGUE + A_MAIN)) / 6.61, { rel: 2e-3 })
    expect(drogue.source).toBe('sim')
    // Steady rates near the ground (sea-level ISA): about 94 ft/s under the drogue, 27 ft/s under both.
    near(u.msToFps(phaseDescentRateMs(drogue, 1.225)!), 93.4, { abs: 0.5 })
    near(u.msToFps(phaseDescentRateMs(both, 1.225)!), 26.8, { abs: 0.3 })
  })

  it('confirms the wind direction', () => {
    expect(sim3.windCheck!.agrees).toBe(true)
    near(sim3.windCheck!.usedFromDeg!, 90)
  })

  it('calibrates weathercocking', () => {
    const wc = sim3.weathercock!
    near(wc.windSpeedMs, 2)
    near(wc.upwindOffsetM, 42.65, { abs: 0.05 }) // apogee 140 ft upwind (east)
    expect(Math.abs(wc.crosswindOffsetM)).toBeLessThan(0.05)
    near(offsetPerMs(wc), 21.33, { abs: 0.03 })
    near(u.mPerMsToFtPerMph(offsetPerMs(wc)), 31.3, { abs: 0.1 })
    near(wc.upwindVelocityMs, 5.2, { abs: 0.02 }) // still moving upwind at apogee
  })

  it('reads stability and the landing point', () => {
    near(sim3.stabilityRailExitCal!, 2.72, { abs: 0.01 })
    near(sim3.stabilityRailExitPct!, 9.98, { abs: 0.05 })
    expect(sim3.stabilityMaxCal!).toBeGreaterThan(sim3.stabilityMinCal!)
    expect(sim3.stabilityTimeS.length).toBe(sim3.stabilityCal.length)
    expect(sim3.stabilityCal.length).toBeGreaterThan(10)
    near(sim3.landingEastM!, 14.5, { abs: 0.02 })
    near(sim3.landingNorthM!, 0.02, { abs: 0.02 })
    near(sim3.descentMassKg!, 6.61, { abs: 1e-3 })
  })

  it('notices that the main never opens on the L1 flight', () => {
    const a = analyzeSimulation(d, designSimulation(d, 'L1 Flight')!)
    expect(a.descentPhases).toHaveLength(1)
    near(u.msToFps(a.groundHitVelocityMs!), 92.4, { abs: 0.5 })
    expect(a.issues.some((i) => i.message.includes('never deployed') && i.message.includes('below its deploy altitude'))).toBe(true)
    near(a.ejectionAfterApogeeS!, 1.56, { abs: 0.01 }) // 6 s delay: 1.6 s after apogee
  })

  it('fires a zero delay at burnout', () => {
    const a = analyzeSimulation(d, designSimulation(d, 'Simulation 5')!) // Loki K960, delay 0
    expect(a.motorDelayS).toBe(0)
    near(a.ejectionAfterApogeeS!, -17.6, { abs: 0.05 })
    expect(a.ejectionVelocityMs!).toBeGreaterThan(200)
    expect(a.motorEjectionPrimary).toBe(false) // the chutes deploy electronically
  })

  it('estimates descent without sim data', () => {
    const [phases, issues] = estimateDescentPhases(d, designSimulation(d, 'Simulation 3')!.conditions.configId, 6.61)
    expect(phases.map((p) => p.deviceNames)).toEqual([['Drogue Parachute'], ['Drogue Parachute', 'Main Parachute']])
    near(phaseBeta(phases[0])!, (0.8 * A_DROGUE) / 6.61)
    near(phases[1].trigger!.altitudeM!, 182.88)
    expect(phases.every((p) => p.source === 'estimate')).toBe(true)
    expect(issues.some((i) => i.message.includes('ESTIMATES'))).toBe(true)
  })

  it('skips a main above apogee and needs a mass to estimate', () => {
    const cfg = designSimulation(d, 'L1 Flight')!.conditions.configId
    let [phases, issues] = estimateDescentPhases(d, cfg, 6.6, 137)
    expect(phases).toHaveLength(1)
    expect(issues.some((i) => i.message.includes('above apogee'))).toBe(true)
    ;[phases, issues] = estimateDescentPhases(d, cfg, null)
    expect(phases).toEqual([])
    expect(issues[0].severity).toBe('error')
  })

  it('returns summary values for a summary-only sim', () => {
    const sim = structuredClone(designSimulation(d, 'Simulation 3')!)
    sim.branches = []
    const a = analyzeSimulation(d, sim)
    expect(a.hasTimeSeries).toBe(false)
    near(a.apogeeM!, 316.434)
    expect(a.descentPhases).toEqual([])
    near(a.railExitVelocityMs!, 12.688)
  })
})

describe("flight data: OpenRocket's examples", () => {
  it('detects and corrects a reversed wind convention', async () => {
    // A file whose wind direction means 'toward' instead of 'from' gets caught and corrected.
    const d = await dual()
    const good = analyzeSimulation(d, designSimulation(d, 'Simulation 2')!)
    const sim = structuredClone(designSimulation(d, 'Simulation 2')!)
    sim.conditions.windFromDeg = 270
    const b = mainBranch(sim)!
    b.columns.wind_direction = b.columns.wind_direction.map((v) => v + Math.PI)
    const a = analyzeSimulation(d, sim)
    expect(a.windCheck!.agrees).toBe(false)
    near(a.windCheck!.usedFromDeg!, 90)
    near(a.descentPhases[0].betaM2Kg!, good.descentPhases[0].betaM2Kg!, { rel: 1e-9 })
    near(a.weathercock!.upwindOffsetM, good.weathercock!.upwindOffsetM, { abs: 1e-9 })
  })

  it('analyses every sim of the dual-deploy example', async () => {
    // Two descent phases, wind direction confirmed, weathercocking calibrated, rail exit
    // consistent with OpenRocket's summary.
    const d = await dual()
    for (const sim of d.simulations) {
      const a = analyzeSimulation(d, sim)
      const [drogue, both] = a.descentPhases
      expect(drogue.trigger!.event).toBe('apogee')
      expect(both.trigger!.event).toBe('altitude')
      near(both.trigger!.altitudeM!, 152.4)
      expect(a.windCheck!.agrees).toBe(true)
      near(a.windCheck!.usedFromDeg!, 90)
      expect(a.weathercock!.upwindOffsetM).toBeGreaterThan(0)
      near(a.railExitVelocityMs!, sim.summary!.railExitVelocityMs!, { rel: 0.05 })
      expect(phaseDescentRateMs(both, 1.225)!).toBeLessThan(phaseDescentRateMs(drogue, 1.225)!) // the main slows it down
      expect(a.landingEastM).not.toBeNull()
      expect(a.stabilityRailExitCal!).toBeGreaterThan(1)
    }
  })

  it('measures drag that matches the design for every example rocket', async () => {
    // OpenRocket saves the mass column rounded to 0.001 kg, so the design value is only
    // good to about 0.0005/m (1.3 % for the 39 g deployable payload). The tolerance allows
    // for that rounding on top of 0.3 %.
    let checked = 0
    for (const path of EXAMPLE_PATHS) {
      const d = await parseFile(path)
      for (const sim of d.simulations) {
        const a = analyzeSimulation(d, sim)
        for (const phase of a.descentPhases) {
          if (phase.betaM2Kg === null || phase.betaDesignM2Kg === null) continue
          const cda = phase.deviceIds.reduce((s, id) => s + cdAreaM2(designDevice(d, id)!)!, 0)
          const mass = cda / phase.betaDesignM2Kg
          const tolerance = 0.003 + 0.0006 / mass
          const label = `${basename(path, '.ork')} / ${sim.name} / phase ${phase.index}`
          expect(Math.abs(phase.betaM2Kg - phase.betaDesignM2Kg), label).toBeLessThanOrEqual(tolerance * phase.betaDesignM2Kg)
          checked++
        }
      }
    }
    expect(checked).toBeGreaterThan(50)
  })

  it('does not fail on a legacy file', async () => {
    const d = await parseOrkBytes(new Uint8Array(gzipSync(enc(LEGACY_XML))), null, xmlParser)
    const a = analyzeSimulation(d, d.simulations[0])
    near(a.apogeeM!, 150)
    expect(a.issues.some((i) => i.message.includes('Out of date'))).toBe(true)
  })
})
