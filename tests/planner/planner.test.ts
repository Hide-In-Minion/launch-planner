import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { defaultThresholds } from '../../src/checks/checks'
import { LocalFrame } from '../../src/lib/geo'
import { mphToMs } from '../../src/lib/units'
import { analyzeSimulation } from '../../src/ork/flightdata'
import { designSimulation } from '../../src/ork/models'
import { computeDispersion } from '../../src/model/dispersion'
import { DEFAULT_SPREADS } from '../../src/model/montecarlo'
import { bestHourIndex, dispersionInput, landingDistanceM, planHour, planWindow, withDispersion, type RocketSelection } from '../../src/planner/planner'
import { crmrcSite } from '../../src/sites/crmrc'
import { sitePad } from '../../src/sites/site'
import { manualConditions, mergeForecasts, type HourlyConditions } from '../../src/weather/conditions'
import { parseGridpoint } from '../../src/weather/nws'
import { parseForecast } from '../../src/weather/openmeteo'
import { FIXTURES, dual } from '../fixtures'

const T = defaultThresholds()
const load = (name: string) => JSON.parse(readFileSync(join(FIXTURES, 'weather', name), 'utf-8'))
const hourOf = (mph: number, from: number) => manualConditions(Date.UTC(2026, 10, 21, 15), mphToMs(mph), from)

describe('planner', () => {
  let selection: RocketSelection
  let forecastHours: HourlyConditions[]
  beforeAll(async () => {
    const d = await dual()
    selection = { label: 'Dual deploy example - Simulation 2', design: d, analysis: analyzeSimulation(d, designSimulation(d, 'Simulation 2')!) }
    const hours = mergeForecasts(parseGridpoint(load('nws_gridpoint_BTV_88_73.json')), parseForecast(load('openmeteo_44.83_-73.15.json'), 33.5))
    forecastHours = hours.filter((h) => h.timeMs >= Date.UTC(2026, 10, 19, 14) && h.timeMs <= Date.UTC(2026, 10, 19, 21))
  })

  it('plans one hour', () => {
    const site = crmrcSite()
    const plan = planHour(selection, site, sitePad(site), site.rails[1], hourOf(8, 300), T)
    expect(plan.error).toBeNull()
    expect(plan.prediction).not.toBeNull()
    expect(plan.landingLat).not.toBeNull()
    expect(plan.apogeeLat).not.toBeNull()
    // 8 mph from the WNW: apogee upwind (toward 300°), landing beyond it downwind.
    expect(plan.prediction!.apogee.upwindOffsetM).toBeGreaterThan(0)
    expect(['CAUTION', 'NO-GO']).toContain(plan.gonogo.overall)
    const keys = new Set(plan.gonogo.results.map((r) => r.key))
    for (const k of ['wind', 'clouds', 'waiver', 'rail_exit', 'rail_aoa', 'ground', 'hazard:vt36']) expect(keys.has(k), k).toBe(true)
  })

  it('plans a window from the recorded forecast', () => {
    const site = crmrcSite()
    const plans = planWindow(selection, site, sitePad(site), site.rails[3], forecastHours, T)
    expect(plans).toHaveLength(8)
    expect(plans.every((p) => p.prediction !== null)).toBe(true)
    const best = bestHourIndex(plans)
    expect(best).not.toBeNull()
    expect(best!).toBeGreaterThanOrEqual(0)
    expect(plans.every((p) => landingDistanceM(p)! < 1000)).toBe(true)
  })

  it('applies flight-log tuning', () => {
    const site = crmrcSite()
    const c = hourOf(10, 270)
    const base = planHour(selection, site, sitePad(site), null, c, T)
    const tuned = planHour({ ...selection, tuning: { descentRateFactor: 0.8, weathercockFactor: 1 } }, site, sitePad(site), null, c, T)
    // Slower descent = more time aloft = farther downwind (east, for a west wind).
    expect(tuned.prediction!.full.landingEastM).toBeGreaterThan(base.prediction!.full.landingEastM)
    expect(tuned.prediction!.notes.some((n) => n.includes('tuned'))).toBe(true)
  })

  it('calls an unpredictable rocket NO-GO', () => {
    const site = crmrcSite()
    const broken: RocketSelection = { ...selection, design: null, analysis: { ...selection.analysis, descentPhases: [] } }
    const plan = planHour(broken, site, sitePad(site), null, hourOf(5, 0), T)
    expect(plan.error).toBeTruthy()
    expect(plan.gonogo.overall).toBe('NO-GO')
    expect(plan.gonogo.results[0].key).toBe('prediction')
  })

  it('rates hazards on the Monte Carlo ellipse once it has run', () => {
    const site = crmrcSite()
    const pad = sitePad(site)
    const frame = new LocalFrame(pad.lat, pad.lon)
    const c = hourOf(10, 270)
    const plan = planHour(selection, site, pad, site.rails[2], c, T)
    // A road running north-south just beyond the predicted landing (east of the pad).
    const x = plan.prediction!.full.landingEastM + 60
    const [la, lo] = frame.toLatLon(x, -3000)
    const [lb, lob] = frame.toLatLon(x, 3000)
    site.hazards.find((h) => h.id === 'vt36')!.geometry = { type: 'LineString', coordinates: [[lo, la], [lob, lb]] }
    const withRoad = planHour(selection, site, pad, site.rails[2], c, T)
    const pointCheck = withRoad.gonogo.results.find((r) => r.key === 'hazard:vt36')!
    expect(pointCheck.detail).toContain('Predicted landing is')
    const input = dispersionInput(withRoad, site, 400, DEFAULT_SPREADS, 5)!
    const [disp] = computeDispersion({ inputs: [input], site, pad })
    const rated = withDispersion(withRoad, disp, selection, site, T)
    const ellipseCheck = rated.gonogo.results.find((r) => r.key === 'hazard:vt36')!
    expect(ellipseCheck.detail).toContain('95% landing ellipse')
    expect(ellipseCheck.status).toBe('fail') // the ellipse reaches well inside 150 ft of the road
    expect(rated.dispersion!.result.runs).toBe(400)
  })
})
