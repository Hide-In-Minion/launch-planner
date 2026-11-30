/**
 * Files saved with only OpenRocket's summary numbers (no time series): the planner should
 * still work from those, without asking for the rocket's weight by hand.
 */
import { describe, expect, it } from 'vitest'
import { analyzeSimulation, phaseBeta } from '../../src/ork/flightdata'
import { designSimulation, simHasTimeSeries } from '../../src/ork/models'
import { parseOrkBytes } from '../../src/ork/parser'
import { planPhases } from '../../src/model/predict'
import { DUAL_PATH, dual, innerXml, makeZip, xmlParser } from '../fixtures'
import { near } from '../helpers'

/** The dual-deploy example with every time series removed (summary values kept). */
async function summaryOnly() {
  const xml = new TextDecoder().decode(await innerXml(DUAL_PATH)).replace(/<databranch[\s\S]*?<\/databranch>/g, '')
  return parseOrkBytes(await makeZip(xml), 'dual-summary.ork', xmlParser)
}

describe('summary-only simulations', () => {
  it("work out the weight under the chutes from OpenRocket's ground-hit speed", async () => {
    const full = await dual()
    const lean = await summaryOnly()
    const name = 'Simulation 2'
    const sim = designSimulation(lean, name)!
    expect(simHasTimeSeries(sim)).toBe(false)
    const a = analyzeSimulation(lean, sim)
    const ref = analyzeSimulation(full, designSimulation(full, name)!)
    expect(a.hasTimeSeries).toBe(false)
    near(a.openrocket!.railExitVelocityMs!, ref.openrocket!.railExitVelocityMs!)
    // Within 10 %: the ground-hit speed includes drifting with the (turbulent) wind at that moment.
    near(a.descentMassKg!, ref.descentMassKg!, { rel: 0.1 })
    expect(a.issues.some((i) => i.message.includes("OpenRocket's summary numbers"))).toBe(true)
  })

  it('give descent rates close to the measured ones, with no weight typed in', async () => {
    const full = await dual()
    const lean = await summaryOnly()
    const name = 'Simulation 2'
    const [lean_, notes] = planPhases(analyzeSimulation(lean, designSimulation(lean, name)!), lean)
    const ref = analyzeSimulation(full, designSimulation(full, name)!).descentPhases.map((p) => phaseBeta(p)!)
    expect(notes.some((n) => n.includes('needed'))).toBe(false)
    expect(lean_.map((p) => p.betaM2Kg)).toHaveLength(ref.length)
    lean_.forEach((p, i) => near(p.betaM2Kg, ref[i], { rel: 0.1 }))
  })
})
