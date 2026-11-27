/** Rocket library, manual entry, flight log and backups, using OpenRocket's dual-deploy example. */
import 'fake-indexeddb/auto'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { defaultThresholds } from '../../src/checks/checks'
import { ftToM, inToM, mToFt, mphToMs } from '../../src/lib/units'
import { WindProfile } from '../../src/lib/wind'
import { PlannerDB } from '../../src/library/db'
import { backupFilename, exportBackup, importBackup, validateBackup } from '../../src/library/backup'
import { actualFromInputs, compareFlight, predictionRecord, suggestTuning } from '../../src/library/flightlog'
import {
  checkImport,
  deleteRocket,
  flightFlown,
  flightsOf,
  listRockets,
  loadDesign,
  logFlight,
  recordActual,
  saveImport,
  saveManual,
  selection,
  setFills,
  setManualFlight,
  setTuning,
  versionsOf,
} from '../../src/library/library'
import { manualDevice, manualFlight, type ManualRocket } from '../../src/library/manual'
import { compareSummaries } from '../../src/library/summary'
import { designDevice, designSimulation } from '../../src/ork/models'
import { predict } from '../../src/model/predict'
import { planHour } from '../../src/planner/planner'
import { crmrcSite } from '../../src/sites/crmrc'
import { siteFrame, sitePad } from '../../src/sites/site'
import { conditionsAtmosphere, manualConditions } from '../../src/weather/conditions'
import { DUAL_PATH, dual, innerXml, makeZip, readBytes, xmlParser } from '../fixtures'
import { near } from '../helpers'

const NAME = 'Dual parachute deployment'
const MAIN = 'Elliptical 12-Gore 42" Parachute'
const MAIN_ID = 'f8ac6967-22c4-433c-9548-c1ee9d28c0eb'
const SIM = 'Simulation 2'
const T = defaultThresholds()
const DUAL = readBytes(DUAL_PATH)

let dualXml: string
let biggerMain: Uint8Array
let withoutSims: Uint8Array
let simConfig: string

beforeAll(async () => {
  dualXml = new TextDecoder().decode(await innerXml(DUAL_PATH))
  // The same rocket with a 48 in main instead of 42 in.
  biggerMain = await makeZip(dualXml.replace('<diameter>1.0668</diameter>', '<diameter>1.2192</diameter>'))
  withoutSims = await makeZip(dualXml.replace(/<simulations>[\s\S]*<\/simulations>/, ''))
  simConfig = designSimulation(await dual(), SIM)!.conditions.configId!
})

let db: PlannerDB
let n = 0
beforeEach(() => {
  db = new PlannerDB(`test-library-${++n}`)
})
afterEach(async () => {
  await db.delete()
})

const calm = (mph = 8, from = 300) => manualConditions(Date.UTC(2026, 10, 21, 15), mphToMs(mph), from)
const opts = { xmlParser }

describe('rocket library', () => {
  it('imports a new rocket and keeps the original file', async () => {
    const check = await checkImport(db, DUAL, 'Dual parachute deployment.ork', xmlParser)
    expect(check.existing).toBeNull()
    expect(check.duplicate).toBeNull()
    const v = await saveImport(db, DUAL, 'Dual parachute deployment.ork', { check })
    expect(v.versionNo).toBe(1)
    expect(v.source).toBe('ork')
    expect(new Uint8Array((await db.versions.get(v.id!))!.orkData!)).toEqual(DUAL)
    const [rocket] = await listRockets(db)
    expect(rocket.name).toBe(NAME)
    expect(rocket.versionCount).toBe(1)
    const sims = v.summary.simulations as Record<string, Record<string, unknown>>
    expect(Object.keys(sims)).toHaveLength(6)
    expect((v.summary.recovery as Record<string, Record<string, unknown>>)[MAIN]['size (in)']).toBe(42)
    expect(sims['Simulation 1']['apogee (ft)']).toBe(Math.round(mToFt(592.721)))
  })

  it('saves a same-name file as the next version and compares versions', async () => {
    const v1 = await saveImport(db, DUAL, 'dual.ork', opts)
    expect((await checkImport(db, DUAL, 'dual.ork', xmlParser)).duplicate!.id).toBe(v1.id) // identical file
    const upgraded = await checkImport(db, biggerMain, 'dual_48in_main.ork', xmlParser)
    expect(upgraded.existing!.id).toBe(v1.rocketId)
    expect(upgraded.duplicate).toBeNull()
    const v2 = await saveImport(db, biggerMain, 'dual_48in_main.ork', { rocketId: upgraded.existing!.id, check: upgraded })
    expect(v2.versionNo).toBe(2)
    expect(await versionsOf(db, v1.rocketId)).toHaveLength(2)
    const changed = Object.fromEntries(compareSummaries(v1.summary, v2.summary).filter((r) => r.changed).map((r) => [r.field, r]))
    const row = changed[`recovery / ${MAIN} / size (in)`]
    expect([row.a, row.b]).toEqual([42, 48])
  })

  it('gives a separate rocket with the same name a suffix', async () => {
    await saveImport(db, DUAL, 'a.ork', opts)
    await saveImport(db, biggerMain, 'b.ork', { rocketId: null, xmlParser })
    expect((await listRockets(db)).map((r) => r.name)).toEqual([NAME, `${NAME} (2)`])
  })

  it('applies hand fill-ins on load', async () => {
    const v = await saveImport(db, DUAL, 'dual.ork', opts)
    await setFills(db, v.id!, { recovery: { [MAIN_ID]: { cd: 1.2 } }, descentMassKg: 2, lengthM: null })
    const design = await loadDesign(db, v.id!, xmlParser)
    expect(designDevice(design, MAIN_ID)!.cd).toBe(1.2)
    expect(designDevice(design, MAIN_ID)!.cdAuto).toBe(false)
    expect(design.issues.some((i) => i.message.includes('Filled in by hand'))).toBe(true)
  })

  it('builds a selection that plans a flight', async () => {
    const site = crmrcSite()
    const v = await saveImport(db, DUAL, 'dual.ork', opts)
    const sel = await selection(db, v.id!, simConfig, SIM, opts)
    expect(sel.weathercock).not.toBeNull()
    expect(sel.analysis.simName).toBe(SIM)
    expect(sel.label).toContain(NAME)
    expect(planHour(sel, site, sitePad(site), site.rails[1], calm(), T).prediction).not.toBeNull()
  })

  it('plans a rocket entered by hand', async () => {
    const site = crmrcSite()
    const spec: ManualRocket = {
      name: 'Scratch 54',
      motorLabel: 'Cesaroni J357',
      diameterM: inToM(4),
      lengthM: inToM(60),
      devices: [manualDevice('Drogue', { diameterM: inToM(24) }), manualDevice('Main', { diameterM: inToM(72), deployEvent: 'altitude', deployAltitudeM: ftToM(700) })],
      flight: manualFlight(ftToM(3200), 3.2, {
        timeToApogeeS: 14,
        burnoutTimeS: 2,
        railLengthM: ftToM(8),
        railExitVelocityMs: 20,
        stabilityCal: 1.6,
        motorDelayS: 13,
        weathercockMPerMs: 20,
      }),
    }
    const v = await saveManual(db, spec)
    expect(v.source).toBe('manual')
    const sel = await selection(db, v.id!, null, null)
    near(sel.analysis.ejectionAfterApogeeS!, 1)
    const plan = planHour(sel, site, sitePad(site), site.rails[1], calm(), T)
    const keys = Object.fromEntries(plan.gonogo.results.map((r) => [r.key, r.status]))
    expect(keys.estimates).toBe('warn') // descent rates estimated, not simulated
    near(plan.prediction!.apogee.upwindOffsetM, 20 * mphToMs(8), { rel: 1e-6 })
  })

  it('needs hand flight values for an .ork without sims', async () => {
    const site = crmrcSite()
    const v = await saveImport(db, withoutSims, 'no_sims.ork', opts)
    await expect(selection(db, v.id!, simConfig, null, opts)).rejects.toThrow('enter flight values')
    await setManualFlight(db, v.id!, manualFlight(600, 2, { railLengthM: 3, railExitVelocityMs: 25 }))
    const sel = await selection(db, v.id!, simConfig, null, opts)
    const plan = planHour(sel, site, sitePad(site), site.rails[1], calm(), T)
    expect(plan.prediction).not.toBeNull()
    expect(plan.prediction!.model.phases[0].source).toBe('estimate')
  })

  it('deletes a rocket with its versions and flights', async () => {
    const v = await saveImport(db, DUAL, 'dual.ork', opts)
    await logFlight(db, v.rocketId, v.id!, { siteId: 'crmrc', plannedFor: '2026-11-21T15:00:00Z', configLabel: 'x', simName: SIM, prediction: null })
    await deleteRocket(db, v.rocketId)
    expect(await db.rockets.count()).toBe(0)
    expect(await db.versions.count()).toBe(0)
    expect(await db.flights.count()).toBe(0)
  })
})

describe('flight log', () => {
  it('compares predicted with actual and suggests tuning', async () => {
    const site = crmrcSite()
    const pad = sitePad(site)
    const v = await saveImport(db, DUAL, 'dual.ork', opts)
    const sel = await selection(db, v.id!, simConfig, SIM, opts)
    const plan = planHour(sel, site, pad, site.rails[1], calm(10, 270), T)
    const record = predictionRecord(plan, sel, site, site.rails[1], simConfig)
    const flight = await logFlight(db, v.rocketId, v.id!, { siteId: site.id, plannedFor: record.plannedFor, configLabel: 'test', simName: SIM, prediction: record })
    expect(flightFlown(flight)).toBe(false)

    // Pretend the real descent was 20 % slower than simulated: generate where it would land.
    const truth = predict(sel.design, sel.analysis, WindProfile.fromData(plan.conditions.windProfile!), conditionsAtmosphere(plan.conditions, site.elevationM), {
      weathercock: sel.weathercock,
      tuning: { descentRateFactor: 0.8, weathercockFactor: 1 },
    })
    const [lat, lon] = siteFrame(site, pad).toLatLon(truth.full.landingEastM, truth.full.landingNorthM)
    await recordActual(db, flight.id!, actualFromInputs({ apogeeFt: 2250, landingLat: lat, landingLon: lon, windMph: 10, windFromDeg: 270 }))
    const [logged] = await flightsOf(db, v.rocketId)
    expect(flightFlown(logged)).toBe(true)

    const cmp = compareFlight(logged.prediction, logged.actual)
    near(cmp.apogeeErrorFt!, 2250 - mToFt(sel.analysis.apogeeM!))
    expect(cmp.landingMissFt!).toBeGreaterThan(20)
    near(cmp.downwindFt!, cmp.landingMissFt!, { rel: 0.01 }) // all of it downwind (east)
    expect(Math.abs(cmp.crosswindFt!)).toBeLessThan(1)

    const suggestion = suggestTuning([{ selection: sel, prediction: logged.prediction, actual: logged.actual }])!
    near(suggestion.tuning.descentRateFactor, 0.8, { abs: 0.03 })
    expect(suggestion.rmsMissAfterFt).toBeLessThan(3)
    expect(suggestion.rmsMissBeforeFt).toBeGreaterThan(3)
    await setTuning(db, v.rocketId, suggestion.tuning)
    near((await db.rockets.get(v.rocketId))!.tuning.descentRateFactor, 0.8, { abs: 0.03 })
  })

  it('drops blank fields from an actual-flight record', () => {
    expect(actualFromInputs({ apogeeFt: 1200, landingLat: undefined, windMph: NaN, altimeter: '' })).toEqual({ apogeeFt: 1200 })
  })
})

describe('backup', () => {
  it('round-trips everything through one JSON file', async () => {
    const v = await saveImport(db, DUAL, 'dual.ork', opts)
    await saveManual(db, { name: 'Hand entered', motorLabel: '', diameterM: null, lengthM: null, devices: [manualDevice('Chute', { diameterM: 0.9 })], flight: manualFlight(300, 1.5) })
    const site = { ...crmrcSite(), updatedAt: '2026-11-27T00:00:00Z' }
    await db.sites.put(site)
    await db.settings.put({ key: 'thresholds', value: { wind_fail_mph: 18 } })
    await logFlight(db, v.rocketId, v.id!, { siteId: 'crmrc', plannedFor: '2026-11-21T15:00:00Z', configLabel: 'x', simName: SIM, prediction: null })
    const backup = JSON.parse(JSON.stringify(await exportBackup(db)))
    expect(backupFilename(new Date('2026-11-27T12:00:00Z'))).toBe('launch-planner-backup-2026-11-27.json')

    const other = new PlannerDB(`test-library-restore-${n}`)
    try {
      await other.rockets.add({ name: 'to be replaced', nameLower: 'to be replaced', createdAt: '', tuning: { descentRateFactor: 1, weathercockFactor: 1 }, notes: '' })
      const counts = await importBackup(other, backup)
      expect(counts).toEqual({ rockets: 2, versions: 2, flights: 1, sites: 1 })
      expect((await listRockets(other)).map((r) => r.name)).toEqual(['Dual parachute deployment', 'Hand entered'])
      const restored = (await other.versions.get(v.id!))!
      expect(new Uint8Array(restored.orkData!)).toEqual(DUAL) // the original file, byte for byte
      expect((await loadDesign(other, v.id!, xmlParser)).name).toBe(NAME)
      expect((await other.settings.get('thresholds'))!.value).toEqual({ wind_fail_mph: 18 })
    } finally {
      await other.delete()
    }
  })

  it('refuses files that are not backups', () => {
    expect(() => validateBackup({ hello: 1 })).toThrow("isn't a Launch Planner backup")
    expect(() => validateBackup({ app: 'launch-planner', format: 99, rockets: [], versions: [], flights: [], sites: [], settings: [] })).toThrow('newer version')
    expect(() => validateBackup({ app: 'launch-planner', format: 1, rockets: [], versions: [{ rocketId: 5 }], flights: [], sites: [], settings: [] })).toThrow('without its rocket')
  })
})
