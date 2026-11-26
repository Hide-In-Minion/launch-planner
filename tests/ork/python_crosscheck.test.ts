/**
 * The TypeScript analysis must reproduce the validated Python reference implementation
 * (hpr-launch-planner) on every saved simulation in OpenRocket's examples. The reference
 * values were exported from the Python code into tests/fixtures/python_reference.json.
 */
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { analyzeSimulation } from '../../src/ork/flightdata'
import { EXAMPLE_PATHS, FIXTURES, design } from '../fixtures'
import { near } from '../helpers'

interface Ref {
  apogee_m: number
  rail_exit_ms: number | null
  betas: (number | null)[]
  upwind_offset_m: number | null
  or_landing: [number, number]
  stability_rail_exit_cal: number | null
  ejection_after_apogee_s: number | null
}

const REF: Record<string, Ref> = JSON.parse(readFileSync(join(FIXTURES, 'python_reference.json'), 'utf-8'))

describe('analysis matches the Python reference', () => {
  it('covers all 60 example simulations with descent data', () => {
    expect(Object.keys(REF)).toHaveLength(60)
  })

  it.each(EXAMPLE_PATHS.map((p) => [basename(p, '.ork'), p]))('%s', async (stem, path) => {
    const d = await design(path)
    let matched = 0
    for (const sim of d.simulations) {
      const ref = REF[`${stem}::${sim.name}`]
      if (!ref) continue
      const a = analyzeSimulation(d, sim)
      near(a.apogeeM!, ref.apogee_m, { rel: 1e-9, abs: 1e-9 })
      if (ref.rail_exit_ms !== null) near(a.railExitVelocityMs!, ref.rail_exit_ms, { rel: 1e-9, abs: 1e-9 })
      expect(a.descentPhases.map((p) => p.betaM2Kg === null)).toEqual(ref.betas.map((b) => b === null))
      a.descentPhases.forEach((p, i) => {
        if (ref.betas[i] !== null) near(p.betaM2Kg!, ref.betas[i]!, { rel: 1e-9 })
      })
      if (ref.upwind_offset_m === null) expect(a.weathercock).toBeNull()
      else near(a.weathercock!.upwindOffsetM, ref.upwind_offset_m, { abs: 1e-6 })
      near(a.landingEastM!, ref.or_landing[0], { abs: 1e-9 })
      near(a.landingNorthM!, ref.or_landing[1], { abs: 1e-9 })
      if (ref.stability_rail_exit_cal !== null) near(a.stabilityRailExitCal!, ref.stability_rail_exit_cal, { abs: 1e-9 })
      if (ref.ejection_after_apogee_s !== null) near(a.ejectionAfterApogeeS!, ref.ejection_after_apogee_s, { abs: 1e-9 })
      matched++
    }
    expect(matched).toBe(Object.keys(REF).filter((k) => k.startsWith(`${stem}::`)).length)
  })
})
