import { beforeAll, describe, expect, it } from 'vitest'
import { LocalFrame } from '../../src/lib/geo'
import { WindProfile } from '../../src/lib/wind'
import { analyzeSimulation } from '../../src/ork/flightdata'
import { designSimulation } from '../../src/ork/models'
import { computeDispersion } from '../../src/model/dispersion'
import { buildFlightModel, type FlightModel } from '../../src/model/predict'
import { crmrcSite } from '../../src/sites/crmrc'
import { sitePad } from '../../src/sites/site'
import { runDispersion } from '../../src/workers/dispersionClient'
import { dual } from '../fixtures'

describe('dispersion job', () => {
  let model: FlightModel
  beforeAll(async () => {
    const d = await dual()
    model = buildFlightModel(d, analyzeSimulation(d, designSimulation(d, 'Simulation 2')!))
  })

  it('runs several hours with progress and rates the hazards', async () => {
    const site = crmrcSite()
    const pad = sitePad(site)
    const frame = new LocalFrame(pad.lat, pad.lon)
    const [lat1, lon1] = frame.toLatLon(800, -2000)
    const [lat2, lon2] = frame.toLatLon(800, 2000)
    site.hazards.find((h) => h.id === 'vt36')!.geometry = { type: 'LineString', coordinates: [[lon1, lat1], [lon2, lat2]] }
    const inputs = [5, 9].map((mph, i) => ({
      model,
      wind: WindProfile.constant(mph * 0.44704, 270).toData(),
      atmosphere: { siteElevationM: site.elevationM },
      runs: 300,
      seed: i + 1,
      dtMax: 0.1,
    }))
    const seen: number[] = []
    const out = computeDispersion({ inputs, site, pad }, (done) => seen.push(done))
    expect(out).toHaveLength(2)
    expect(seen[seen.length - 1]).toBe(600)
    const road = out.map((o) => o.hazards!.find((h) => h.hazard.id === 'vt36')!)
    // Stronger wind: the cloud drifts further east, toward the road at 800 m.
    expect(out[1].result.meanEastM).toBeGreaterThan(out[0].result.meanEastM)
    expect(road[1].ellipseDistanceM!).toBeLessThan(road[0].ellipseDistanceM!)
    expect(out[0].hazards!.find((h) => h.hazard.id === 'lake')!.status).toBe('n/a')
  })

  it('falls back to the main thread without Web Workers', async () => {
    const [d] = await runDispersion({ inputs: [{ model, wind: WindProfile.constant(3, 0).toData(), atmosphere: {}, runs: 50 }] })
    expect(d.result.runs).toBe(50)
    expect(d.hazards).toBeNull()
  })
})
