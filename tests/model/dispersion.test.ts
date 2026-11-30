import { beforeAll, describe, expect, it } from 'vitest'
import { WindProfile } from '../../src/lib/wind'
import { analyzeSimulation } from '../../src/ork/flightdata'
import { designSimulation } from '../../src/ork/models'
import { computeDispersion } from '../../src/model/dispersion'
import { buildFlightModel, type FlightModel } from '../../src/model/predict'
import { runDispersion } from '../../src/workers/dispersionClient'
import { dual } from '../fixtures'

describe('dispersion job', () => {
  let model: FlightModel
  beforeAll(async () => {
    const d = await dual()
    model = buildFlightModel(d, analyzeSimulation(d, designSimulation(d, 'Simulation 2')!))
  })

  it('runs several hours with progress', async () => {
    const inputs = [5, 9].map((mph, i) => ({
      model,
      wind: WindProfile.constant(mph * 0.44704, 270).toData(),
      atmosphere: { siteElevationM: 33.5 },
      runs: 300,
      seed: i + 1,
      dtMax: 0.1,
    }))
    const seen: number[] = []
    const out = computeDispersion({ inputs }, (done) => seen.push(done))
    expect(out).toHaveLength(2)
    expect(seen[seen.length - 1]).toBe(600)
    expect(out.map((o) => o.result.runs)).toEqual([300, 300])
    // A west wind blows the landings east; the stronger wind blows them further and wider.
    expect(out[0].result.meanEastM).toBeGreaterThan(0)
    expect(out[1].result.meanEastM).toBeGreaterThan(out[0].result.meanEastM)
    expect(out[1].result.ellipse.semiMajorM).toBeGreaterThan(out[0].result.ellipse.semiMajorM)
  })

  it('falls back to the main thread without Web Workers', async () => {
    const [d] = await runDispersion({ inputs: [{ model, wind: WindProfile.constant(3, 0).toData(), atmosphere: {}, runs: 50 }] })
    expect(d.result.runs).toBe(50)
    expect(Object.keys(d)).toEqual(['result'])
  })
})
