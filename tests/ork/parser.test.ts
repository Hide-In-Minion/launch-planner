import { gzipSync } from 'node:zlib'
import { basename } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Atmosphere } from '../../src/lib/atmosphere'
import {
  branchGet,
  branchHas,
  branchLength,
  cdAreaM2,
  configLabel,
  defaultConfig,
  deployFor,
  designConfig,
  designDevice,
  designSimulation,
  deviceAreaM2,
  effectiveCd,
  eventsOf,
  firstEventTime,
  mainBranch,
  motorLabel,
  simHasFlightData,
  simHasTimeSeries,
  simIsOutdated,
} from '../../src/ork/models'
import { analyzeSimulation } from '../../src/ork/flightdata'
import { parseNumber, parseOrkBytes } from '../../src/ork/parser'
import { DRAGO26_PATH, DRAGO_PATH, DUAL_PATH, EXAMPLE_PATHS, HAVE_DRAGO, HAVE_DRAGO26, LEGACY_XML, drago, dual, enc, innerXml, makeZip, minimalXml, parseFile, xmlParser } from '../fixtures'
import { near } from '../helpers'

const parseText = (xml: string, filename?: string) => parseOrkBytes(enc(xml), filename, xmlParser)

// ---------------------------------------------------------------------------
// OpenRocket's dual-deploy example (public reference rocket)
// ---------------------------------------------------------------------------

describe("OpenRocket's dual-deploy example", () => {
  it('parses the rocket, recovery and simulations', async () => {
    const d = await dual()
    expect(d.name).toBe('Dual parachute deployment')
    expect(d.fileFormat).toBe('zip')
    expect(d.openrocketVersion).toBe('OpenRocket 24.12')
    const drogue = d.recoveryDevices.find((x) => x.deploy.event === 'apogee')!
    const main = d.recoveryDevices.find((x) => x.deploy.event === 'altitude')!
    near(drogue.diameterM!, 0.3048) // 12 in
    near(drogue.cd!, 0.61)
    near(main.diameterM!, 1.0668) // 42 in
    near(main.cd!, 1.5)
    near(main.deploy.altitudeM!, 152.4) // 500 ft
    expect(d.simulations).toHaveLength(6)
    const sim = designSimulation(d, 'Simulation 1')!
    const c = sim.conditions
    near(c.railLengthM!, 3.048)
    near(c.windSpeedMs!, 2)
    near(c.windFromDeg!, 90)
    near(sim.summary!.maxAltitudeM!, 592.721)
    expect(eventsOf(mainBranch(sim)!, 'recoverydevicedeployment').map((e) => e.kind)).toEqual([
      'recoverydevicedeployment',
      'recoverydevicedeployment',
    ])
  })

  it("reproduces OpenRocket's air density with our ISA", async () => {
    // A flight to 7,300 ft (the dual-deploy example's 'Simulation 3').
    const branch = mainBranch(designSimulation(await dual(), 'Simulation 3')!)!
    const h = branchGet(branch, 'altitude')!
    const rho = branchGet(branch, 'air_density')!
    const atm = new Atmosphere()
    let checked = 0
    for (let i = 0; i < h.length; i++) {
      if (h[i] > 0) {
        near(atm.density(h[i]), rho[i], { rel: 1e-3 })
        checked++
      }
    }
    expect(checked).toBeGreaterThan(100)
  })
})

// ---------------------------------------------------------------------------
// The author's Drago 3 XL file (OpenRocket 24.12, zip). Not in the public repo:
// these tests skip unless tests/fixtures/ork/private/drago_3_xl.ork is present.
// ---------------------------------------------------------------------------

const L1_CONFIG = '2f8064f7-e396-4a05-ad29-3027df8ce291' // "L1 cert flight" = AeroTech I229T
const DROGUE_ID = '06ad14bd-8321-4ca5-9ce1-082f3ab123ca'
const MAIN_ID = 'c081947e-5837-44b9-a055-ced1d7a41897'

describe.skipIf(!HAVE_DRAGO)('Drago 3 XL (private file)', () => {
  it('has the right identity', async () => {
    const d = await drago()
    expect(d.name).toBe('Drago 3 XL Cert')
    expect(d.fileFormat).toBe('zip')
    expect(d.openrocketVersion).toBe('OpenRocket 24.12')
    expect(d.fileVersion).toBe('1.10')
    expect(d.stages.map((s) => s.name)).toEqual(['Sustainer'])
    expect(basename(DRAGO_PATH)).toBe('drago_3_xl.ork')
  })

  it('has the right geometry', async () => {
    const d = await drago()
    near(d.referenceDiameterM!, 0.0762) // 3.0 in
    near(d.overallLengthM!, 0.381 + 0.55 + 0.0254 + 1.1176)
  })

  it('reads the motor configurations', async () => {
    const d = await drago()
    expect(d.motorConfigs).toHaveLength(10)
    expect(defaultConfig(d)!.motors[0].designation).toBe('I284W')
    const l1 = designConfig(d, L1_CONFIG)!
    const motor = l1.motors[0]
    expect([motor.manufacturer, motor.designation, motor.delayS]).toEqual(['AeroTech', 'I229T', 6])
    near(motor.diameterM!, 0.054)
    expect(motor.mountName).toBe('Motor Tube')
    expect(configLabel(l1)).toBe('L1 cert flight: [I229T-6]')
  })

  it('reads the recovery devices', async () => {
    const d = await drago()
    const drogue = designDevice(d, DROGUE_ID)!
    const main = designDevice(d, MAIN_ID)!
    expect(drogue.name).toBe('Drogue Parachute')
    expect(drogue.kind).toBe('parachute')
    near(drogue.diameterM!, 0.4572) // 18 in
    expect(drogue.cd).toBeNull()
    expect(drogue.cdAuto).toBe(true)
    expect(effectiveCd(drogue)).toBe(0.8)
    expect(drogue.deploy.event).toBe('apogee')
    near(main.diameterM!, 1.524) // 60 in
    expect(main.deploy.event).toBe('altitude')
    near(main.deploy.altitudeM!, 182.88) // 600 ft
    near(cdAreaM2(main)!, (0.8 * Math.PI * 1.524 ** 2) / 4)
  })

  it('reads the mass overrides', async () => {
    const byName = Object.fromEntries((await drago()).massOverrides.map((o) => [o.componentName, o]))
    near(byName['Sustainer'].massKg!, 3.3452437258)
    near(byName['Booster'].massKg!, 1.468)
    near(byName['Fin Set'].cgM!, 0.146)
    expect(byName['Booster'].includesSubcomponents).toBe(false)
  })

  it('reads the simulations', async () => {
    const d = await drago()
    expect(d.simulations.map((s) => s.name)).toEqual([
      'Simulation 3',
      'Simulation 4',
      'L1 Flight',
      'L2 Flight',
      'Simulation 5',
      'Simulation 6',
      'Simulation 7',
    ])
    const sim = designSimulation(d, 'L1 Flight')!
    expect(sim.status).toBe('uptodate')
    expect(simIsOutdated(sim)).toBe(false)
    expect(sim.conditions.configId).toBe(L1_CONFIG)
    const c = sim.conditions
    near(c.railLengthM!, 1.016)
    expect(c.windModel).toBe('average')
    near(c.windSpeedMs!, 2)
    near(c.windFromDeg!, 90) // stored as π/2 radians
    expect(c.launchIntoWind).toBe(true)
    near(sim.summary!.maxAltitudeM!, 137.23)
    near(sim.summary!.railExitVelocityMs!, 7.418)
    near(sim.summary!.optimumDelayS!, 4.437)
  })

  it('reads the time series', async () => {
    const branch = mainBranch(designSimulation(await drago(), 'Simulation 3')!)!
    expect(branchLength(branch)).toBe(330)
    for (const key of ['time', 'altitude', 'vz', 'az', 'east', 'north', 'mass', 'stability_cal', 'wind_speed', 'wind_direction', 'air_density', 'gravity']) {
      expect(branchHas(branch, key), key).toBe(true)
    }
    near(firstEventTime(branch, 'apogee')!, 9.25)
    expect(eventsOf(branch, 'recoverydevicedeployment').map((e) => e.sourceId)).toEqual([DROGUE_ID, MAIN_ID])
  })

  it('has no problems', async () => {
    expect((await drago()).issues.filter((i) => i.severity === 'warning' || i.severity === 'error')).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// OpenRocket's bundled examples: all must parse without failing
// ---------------------------------------------------------------------------

describe("OpenRocket's bundled examples", () => {
  it('are all present', () => {
    expect(EXAMPLE_PATHS).toHaveLength(17)
  })

  it.each(EXAMPLE_PATHS.map((p) => [basename(p, '.ork'), p]))('%s parses', async (_name, path) => {
    const d = await parseFile(path)
    expect(d.name).toBeTruthy()
    expect(d.fileFormat).toBe('zip')
    for (const sim of d.simulations) {
      if (simHasTimeSeries(sim)) {
        expect(branchHas(mainBranch(sim)!, 'time')).toBe(true)
        expect(branchHas(mainBranch(sim)!, 'altitude')).toBe(true)
      }
    }
  })
})

// ---------------------------------------------------------------------------
// OpenRocket 26.x: columns named by snake_case key instead of display name
// ---------------------------------------------------------------------------

/**
 * The column list OpenRocket 26.11 wrote for a sim with the same 58 columns, in the same
 * order, as the 24.12 example below, copied from a real 26.11 file. Columns we don't use
 * (roll rate, Reynolds number...) are here too so the whole list lines up.
 */
const OR26_KEYS =
  'time,altitude,altitude_above_sea,velocity_z,velocity_total,acceleration_z,acceleration_total,position_x,position_y,position_xy,' +
  'position_direction,velocity_xy,acceleration_xy,latitude,longitude,aoa,roll_rate,pitch_rate,yaw_rate,orientation_theta,orientation_phi,' +
  'mass,motor_mass,longitudinal_inertia,rotational_inertia,gravity,cp_location,cg_location,stability,thrust_force,thrust_weight_ratio,' +
  'drag_force,drag_coeff,friction_drag_coeff,pressure_drag_coeff,base_drag_coeff,axial_drag_coeff,normal_force_coeff,pitch_moment_coeff,' +
  'yaw_moment_coeff,side_force_coeff,roll_moment_coeff,roll_forcing_coeff,roll_damping_coeff,pitch_damping_moment_coeff,wind_velocity,' +
  'wind_direction,air_temperature,air_pressure,air_density,speed_of_sound,mach_number,reynolds_number,reference_length,reference_area,' +
  'time_step,computation_time,coriolis_acceleration'

/** The dual-deploy example with every data column renamed the way OpenRocket 26.x names it. */
async function dualAsOr26(): Promise<Uint8Array> {
  let xml = new TextDecoder().decode(await innerXml(DUAL_PATH))
  let renamed = 0
  xml = xml.replace(/(<databranch [^>]*types=")([^"]*)(")/g, (_m, a: string, types: string, b: string) => {
    expect(types.split(',')).toHaveLength(58)
    renamed++
    return a + OR26_KEYS + b
  })
  expect(renamed).toBeGreaterThan(0)
  xml = xml.replace('creator="OpenRocket 24.12"', 'creator="OpenRocket 26.11"').replace(/<openrocket version="[^"]*"/, '<openrocket version="1.11"')
  return makeZip(xml)
}

describe('OpenRocket 26.x column names', () => {
  it('reads the same time series as the display-name columns', async () => {
    const old = await dual()
    const neu = await parseOrkBytes(await dualAsOr26(), 'dual26.ork', xmlParser)
    expect(neu.fileVersion).toBe('1.11')
    expect(neu.simulations).toHaveLength(old.simulations.length)
    for (const [i, sim] of neu.simulations.entries()) {
      const a = mainBranch(old.simulations[i])!
      const b = mainBranch(sim)!
      expect(simHasTimeSeries(sim), sim.name).toBe(true)
      expect(Object.keys(b.columns).sort(), sim.name).toEqual(Object.keys(a.columns).sort())
      for (const key of Object.keys(a.columns)) expect(Array.from(b.columns[key]), `${sim.name} ${key}`).toEqual(Array.from(a.columns[key]))
      expect(b.unmapped).toHaveLength(a.unmapped.length)
    }
    expect(neu.issues.some((i) => i.message.includes('Only summary values'))).toBe(false)
  })

  it('gives the same weight, rail exit, descent and landing', async () => {
    const old = await dual()
    const neu = await parseOrkBytes(await dualAsOr26(), 'dual26.ork', xmlParser)
    for (const [i, sim] of neu.simulations.entries()) {
      const a = analyzeSimulation(old, old.simulations[i])
      const b = analyzeSimulation(neu, sim)
      expect(b.hasTimeSeries).toBe(true)
      expect(b.launchMassKg).toBe(a.launchMassKg)
      expect(b.launchMassKg).toBeGreaterThan(0)
      expect(b.railExitVelocityMs).toBe(a.railExitVelocityMs)
      expect(b.landingEastM).toBe(a.landingEastM)
      expect(b.landingNorthM).toBe(a.landingNorthM)
      expect(b.descentPhases.map((p) => p.betaM2Kg)).toEqual(a.descentPhases.map((p) => p.betaM2Kg))
      expect(b.weathercock).toEqual(a.weathercock)
    }
  })
})

describe.skipIf(!HAVE_DRAGO26)('Drago 3 XL saved by OpenRocket 26.11 (private file)', () => {
  it('reads every simulation with its time series', async () => {
    const d = await parseFile(DRAGO26_PATH)
    expect(d.openrocketVersion).toBe('OpenRocket 26.11.beta.01')
    expect(d.fileVersion).toBe('1.11')
    expect(d.simulations).toHaveLength(9)
    for (const sim of d.simulations) {
      expect(simHasTimeSeries(sim), sim.name).toBe(true)
      for (const key of ['time', 'altitude', 'vz', 'az', 'east', 'north', 'mass', 'stability_cal', 'wind_speed', 'air_density']) {
        expect(branchHas(mainBranch(sim)!, key), `${sim.name} ${key}`).toBe(true)
      }
    }
    expect(d.issues.some((i) => i.message.includes('Only summary values'))).toBe(false)
  })

  it('reads the weight and rail exit of the L2 cert flight', async () => {
    const d = await parseFile(DRAGO26_PATH)
    const a = analyzeSimulation(d, designSimulation(d, 'L2 cert flight')!)
    near(a.launchMassKg!, 8.369, { abs: 0.002 }) // 18.45 lb on the pad
    near(a.openrocket!.railExitVelocityMs!, 9.206573) // OpenRocket's own number: 29.7 ft/s off a 1 m rail
    // Ours is the speed exactly at the rail's end; OpenRocket reads it one time step later.
    expect(a.railExitVelocityMs!).toBeLessThan(a.openrocket!.railExitVelocityMs!)
    near(a.railExitVelocityMs!, 9.2066, { rel: 0.02 })
    near(a.apogeeM!, 2259.76, { abs: 0.5 })
  })
})

// ---------------------------------------------------------------------------
// Old format, missing fields, odd values
// ---------------------------------------------------------------------------

describe('old format, missing fields and odd values', () => {
  it('reads a legacy gzip file', async () => {
    const d = await parseOrkBytes(new Uint8Array(gzipSync(enc(LEGACY_XML))), null, xmlParser)
    expect(d.fileFormat).toBe('gzip')
    expect(d.fileVersion).toBe('1.0')
    expect(d.name).toBe('Legacy Rocket')
    near(d.referenceDiameterM!, 0.025)
    const streamer = d.recoveryDevices[0]
    expect(streamer.kind).toBe('streamer')
    expect(streamer.deploy.event).toBe('ejection')
    // OpenRocket's streamer formula: 0.034 · (0.025 + 0.025)/0.105 · (0.5 + 1)/0.5
    near(effectiveCd(streamer)!, 0.034 * (0.05 / 0.105) * 3)
    near(deviceAreaM2(streamer)!, 0.025)
    const sim = d.simulations[0]
    expect(simIsOutdated(sim)).toBe(true)
    expect(sim.conditions.windFromDeg).toBeNull()
    expect(branchHas(mainBranch(sim)!, 'east')).toBe(true) // mapped from "Position upwind"
    const north = branchGet(mainBranch(sim)!, 'north')!
    expect(Number.isNaN(north[north.length - 1])).toBe(true)
    const messages = d.issues.map((i) => i.message).join(' ')
    expect(messages).toContain('out of date')
    expect(messages).toContain('inferred from which way')
  })

  it('flags a missing name and chute size instead of failing', async () => {
    const d = await parseText(minimalXml({ name: null, chuteDiameter: null }), 'MyRocket.ork')
    expect(d.name).toBe('MyRocket')
    const fields = new Set(d.issues.map((i) => i.field))
    expect(fields.has('rocket.name')).toBe(true)
    expect(fields.has('recovery[Main].diameter')).toBe(true)
    expect(fields.has('rocket.simulations')).toBe(true)
    expect(deviceAreaM2(d.recoveryDevices[0])).toBeNull()
  })

  it('reads a plugged motor', async () => {
    const motor = (await parseText(minimalXml({ delay: 'none' }))).motorConfigs[0].motors[0]
    expect(motor.plugged).toBe(true)
    expect(motor.delayS).toBeNull()
    expect(motorLabel(motor)).toBe('I229T-P')
  })

  it('uses the value in an auto radius', async () => {
    near((await parseText(minimalXml({ radius: 'auto 0.0381' }))).referenceDiameterM!, 0.0762)
  })

  it('applies a per-configuration deployment override', async () => {
    const override =
      "<deploymentconfiguration configid='cfg1'><deployevent>altitude</deployevent><deployaltitude>150</deployaltitude></deploymentconfiguration>"
    const device = (await parseText(minimalXml({ deployOverride: override }))).recoveryDevices[0]
    expect(device.deploy.event).toBe('apogee')
    expect(deployFor(device, 'cfg1')).toEqual({ event: 'altitude', altitudeM: 150, delayS: 0 })
    expect(deployFor(device, 'other-config').event).toBe('apogee')
  })

  it('flags a simulation without flight data', async () => {
    const sims =
      "<simulations><simulation status='notsimulated'><name>Sim A</name><conditions><configid>cfg1</configid></conditions></simulation></simulations>"
    const d = await parseText(minimalXml({ sims }))
    expect(simHasFlightData(d.simulations[0])).toBe(false)
    expect(d.issues.some((i) => i.message.includes('No saved flight data'))).toBe(true)
  })

  it('flags a summary-only simulation', async () => {
    const sims =
      "<simulations><simulation status='uptodate'><name>Sim B</name><conditions><configid>cfg1</configid></conditions><flightdata maxaltitude='500.0' groundhitvelocity='6.0'/></simulation></simulations>"
    const d = await parseText(minimalXml({ sims }))
    const sim = d.simulations[0]
    expect(sim.summary!.maxAltitudeM).toBe(500)
    expect(simHasTimeSeries(sim)).toBe(false)
    expect(d.issues.some((i) => i.message.includes('Only summary values'))).toBe(true)
  })

  it('rejects damaged XML with a format error', async () => {
    await expect(parseText("<?xml version='1.0'?><openrocket><rocket><name>oops</rocket>")).rejects.toThrow('damaged')
  })

  it.each<[string | null, [number | null, boolean]]>([
    ['0.5', [0.5, false]],
    ['auto', [null, true]],
    ['auto 0.0381', [0.0381, true]],
    ['NaN', [null, false]],
    ['none', [null, false]],
    ['', [null, false]],
    [null, [null, false]],
    ['1e-3', [0.001, false]],
    ['0x10', [null, false]],
  ])('parses the number %j', (text, expected) => {
    expect(parseNumber(text)).toEqual(expected)
  })
})
