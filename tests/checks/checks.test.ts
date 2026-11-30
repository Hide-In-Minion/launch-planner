import { beforeAll, describe, expect, it } from 'vitest'
import * as ck from '../../src/checks/checks'
import { Atmosphere } from '../../src/lib/atmosphere'
import { ftToM, milesToM, mphToMs } from '../../src/lib/units'
import { WindProfile } from '../../src/lib/wind'
import { analyzeSimulation, type SimAnalysis } from '../../src/ork/flightdata'
import { designSimulation, type RocketDesign } from '../../src/ork/models'
import { predict } from '../../src/model/predict'
import { crmrcSite } from '../../src/sites/crmrc'
import { manualConditions, type HourlyConditions } from '../../src/weather/conditions'
import { HAVE_DRAGO, drago, dual } from '../fixtures'

const T = ck.defaultThresholds()

interface CondArgs {
  windMph?: number
  fromDeg?: number
  gustMph?: number | null
  sky?: number | null
  ceilingFt?: number | null
  baseFt?: number | null
  precip?: number
  visMi?: number | null
  thunder?: boolean
}

function cond(a: CondArgs = {}): HourlyConditions {
  const c = manualConditions(Date.UTC(2026, 10, 21, 15), mphToMs(a.windMph ?? 8), a.fromDeg ?? 270, {
    gustMs: a.gustMph !== undefined && a.gustMph !== null ? mphToMs(a.gustMph) : null,
  })
  c.skyCoverPct = a.sky === undefined ? 10 : a.sky
  c.precipPct = a.precip ?? 0
  c.thunder = a.thunder ?? false
  c.visibilityM = a.visMi === undefined ? milesToM(10) : a.visMi === null ? null : milesToM(a.visMi)
  c.ceilingM = a.ceilingFt !== undefined && a.ceilingFt !== null ? ftToM(a.ceilingFt) : null
  c.cloudBaseM = a.baseFt !== undefined && a.baseFt !== null ? ftToM(a.baseFt) : c.ceilingM
  c.ceilingSource = 'test'
  c.cloudSource = 'test'
  return c
}

const byStatus = (results: ck.CheckResult[]) => Object.fromEntries(results.map((r) => [r.key, r.status]))

function predictFor(design: RocketDesign, a: SimAnalysis, windMph = 10, railFt = 8) {
  const c = cond({ windMph })
  return predict(design, a, WindProfile.fromData(c.windProfile!), new Atmosphere({ siteElevationM: 33.5 }), {
    railLengthM: ftToM(railFt),
    surfaceWindMs: c.surfaceWindMs,
  })
}

describe('thresholds and the overall rule', () => {
  it('merges stored thresholds over the defaults', () => {
    const values = ck.sanitizeThresholds({ wind_fail_mph: 18, not_a_threshold: 1, wind_warn_mph: 'x' })
    expect(values.wind_fail_mph).toBe(18)
    expect(values.wind_warn_mph).toBe(15)
    expect('not_a_threshold' in values).toBe(false)
    expect(ck.sanitizeThresholds(undefined)).toEqual(ck.defaultThresholds())
  })

  it('combines results', () => {
    const r = (status: ck.CheckStatus, required = true): ck.CheckResult => ({ key: 'k', name: 'n', status, value: '', detail: '', source: '', required })
    expect(ck.overallStatus([r('pass'), r('n/a', false)])).toBe('GO')
    expect(ck.overallStatus([r('pass'), r('warn')])).toBe('CAUTION')
    expect(ck.overallStatus([r('pass'), r('n/a')])).toBe('CAUTION') // required data missing
    expect(ck.overallStatus([r('warn'), r('fail')])).toBe('NO-GO')
  })
})

describe('weather checks', () => {
  it.each([
    [10, 'pass'],
    [17, 'warn'],
    [22, 'fail'],
  ])('rates a %d mph surface wind as %s', (mph, status) => {
    expect(ck.checkSurfaceWind(cond({ windMph: mph }), T).status).toBe(status)
  })

  it('shows gusts separately', () => {
    expect(ck.checkGusts(cond({ gustMph: 25 }), T).status).toBe('warn')
    const missing = ck.checkGusts(cond(), T)
    expect(missing.status).toBe('n/a')
    expect(missing.required).toBe(false)
  })

  it.each<[CondArgs, ck.CheckStatus]>([
    [{ ceilingFt: 1200 }, 'fail'], // deck below apogee + 500 ft
    [{ baseFt: 1200, sky: 30 }, 'warn'], // scattered below apogee: wait for a gap
    [{ baseFt: 1200, sky: 70 }, 'fail'], // broken below apogee
    [{ sky: 80 }, 'warn'], // overcast, height unknown
    [{ ceilingFt: 3000, sky: 80 }, 'pass'], // deck well above
    [{ sky: 20 }, 'pass'],
    [{ sky: null }, 'n/a'],
  ])('rates clouds %j as %s', (args, status) => {
    const apogee = ftToM(1038) // needs clear air to 1,538 ft
    expect(ck.checkClouds(cond(args), apogee, T).status).toBe(status)
  })

  it('rates visibility and precipitation', () => {
    expect(ck.checkVisibility(cond({ visMi: 3 }), T).status).toBe('fail')
    expect(ck.checkVisibility(cond({ visMi: 10 }), T).status).toBe('pass')
    expect(ck.checkPrecip(cond({ precip: 30 }), T).status).toBe('warn')
    expect(ck.checkPrecip(cond({ precip: 60 }), T).status).toBe('fail')
    expect(ck.checkPrecip(cond({ precip: 0, thunder: true }), T).status).toBe('fail')
  })

  it('rates apogee against the waiver', () => {
    const site = crmrcSite()
    const apogee = ftToM(7060)
    expect(ck.checkWaiver(apogee, site, T).status).toBe('pass')
    site.waiverCeilingM = ftToM(7500)
    expect(ck.checkWaiver(apogee, site, T).status).toBe('warn')
    site.waiverCeilingM = ftToM(7000)
    expect(ck.checkWaiver(apogee, site, T).status).toBe('fail')
  })
})

describe.skipIf(!HAVE_DRAGO)('rocket checks on the Drago 3 XL (private file)', () => {
  let d: RocketDesign
  let analyses: Record<string, SimAnalysis>
  beforeAll(async () => {
    d = await drago()
    analyses = Object.fromEntries(d.simulations.map((s) => [s.name, analyzeSimulation(d, s)]))
  })

  it('rates rail exit and angle of attack', () => {
    const [rail, aoa] = ck.checkRailExit(predictFor(d, analyses['Simulation 3'], 10), '8 ft rail', T)
    expect(rail.status).toBe('warn')
    expect(rail.value).toBe('41 ft/s') // below 52 ft/s
    expect(aoa.status).toBe('warn')
    expect(aoa.value).toBe('19°') // atan(14.7/41.5)
    expect(ck.checkRailExit(predictFor(d, analyses['Simulation 3'], 12), '8 ft rail', T)[1].status).toBe('fail')
    expect(ck.checkRailExit(null, null, T).map((r) => r.status)).toEqual(['n/a', 'n/a'])
  })

  it('rates stability in calibers and % of length', () => {
    const s3 = ck.checkStability(analyses['Simulation 3'], T) // 2.72 cal, but only 9.98 % of length
    expect(s3.status).toBe('warn')
    expect(s3.value).toBe('2.72 cal / 9.98%')
    expect(s3.detail).toContain('9.98% of length is outside 10–20%')
    const relaxed = { ...T, stab_low_pct: 6 }
    expect(ck.checkStability(analyses['Simulation 3'], relaxed).status).toBe('pass')
    expect(ck.checkStability(analyses['Simulation 7'], relaxed).detail).toContain('overstable') // 3.39 cal
  })

  it('rates the motor delay', () => {
    expect(ck.checkMotorDelay(analyses['L1 Flight'], T).status).toBe('pass') // +1.6 s backup
    expect(ck.checkMotorDelay(analyses['Simulation 3'], T).status).toBe('warn') // +7.9 s backup
    const early = ck.checkMotorDelay(analyses['L2 Flight'], T)
    expect(early.status).toBe('fail') // −10 s at ~345 ft/s
    expect(early.detail).toContain('before apogee')
    expect(ck.checkMotorDelay(analyses['Simulation 5'], T).status).toBe('fail') // 0 s delay
    const primary = { ...analyses['L1 Flight'], motorEjectionPrimary: true, ejectionAfterApogeeS: 2 }
    expect(ck.checkMotorDelay(primary, T).status).toBe('warn')
    expect(ck.checkMotorDelay({ ...primary, ejectionAfterApogeeS: 4 }, T).status).toBe('fail')
    expect(ck.checkMotorDelay({ ...primary, motorPlugged: true }, T).status).toBe('fail')
  })

  it('rates the ground hit', () => {
    expect(ck.checkGroundHit(predictFor(d, analyses['L1 Flight']), T).status).toBe('fail') // main never opens
    const s3 = ck.checkGroundHit(predictFor(d, analyses['Simulation 3']), T)
    expect(s3.status).toBe('warn')
    expect(s3.detail).toContain('Main Parachute')
  })

  it('lists the reasons, failures first', () => {
    const a = analyses['L1 Flight']
    const result = ck.evaluate({ conditions: cond({ windMph: 8 }), prediction: predictFor(d, a, 8), analysis: a, site: crmrcSite(), thresholds: T, railName: '8 ft rail' })
    expect(result.overall).toBe('NO-GO')
    const statuses = byStatus(result.results)
    expect(statuses.ground).toBe('fail')
    expect(statuses.wind).toBe('pass')
    expect(statuses.deploy).toBe('warn')
    expect('pad' in statuses).toBe(false) // no placeholder nag
    expect(ck.reasons(result)[0].startsWith('Ground hit speed')).toBe(true)
  })
})

describe('full evaluation', () => {
  it("runs every check on OpenRocket's dual-deploy example", async () => {
    const d = await dual()
    const a = analyzeSimulation(d, designSimulation(d, 'Simulation 2')!)
    const result = ck.evaluate({ conditions: cond({ windMph: 8 }), prediction: predictFor(d, a, 8, 10), analysis: a, site: crmrcSite(), thresholds: T, railName: '10 ft rail' })
    const statuses = byStatus(result.results)
    for (const key of ['wind', 'gust', 'clouds', 'visibility', 'precip', 'waiver', 'rail_exit', 'rail_aoa', 'stability', 'delay', 'ground']) expect(key in statuses, key).toBe(true)
    expect(Object.keys(statuses).some((k) => k.startsWith('hazard') || k === 'pad')).toBe(false)
    expect(statuses.wind).toBe('pass')
    expect(result.overall).toBe(ck.overallStatus(result.results))
  })
})
