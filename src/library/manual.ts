/**
 * Rockets without an .ork file, and .ork files without saved simulations.
 *
 * You type in what OpenRocket (or your own testing) would have told you: apogee, rail-exit
 * speed, stability, motor delay, chute sizes and descent mass. That becomes the same
 * RocketDesign + SimAnalysis pair a simulated rocket produces, so the planner, checks and
 * report work the same way. Everything typed in is tagged manual or estimate, never sim.
 */

import { blankAnalysis, estimateDescentPhases, type SimAnalysis } from '../ork/flightdata'
import { deployFor, designDevice, type RecoveryDevice, type RocketDesign } from '../ork/models'
import { mPerMsToFtPerMph } from '../lib/units'

export const MANUAL_CONFIG_ID = 'manual'

export interface ManualDevice {
  name: string
  kind: 'parachute' | 'streamer'
  diameterM: number | null
  stripLengthM: number | null
  stripWidthM: number | null
  /** null = OpenRocket's auto value (0.8 for parachutes). */
  cd: number | null
  deployEvent: 'apogee' | 'altitude' | 'ejection'
  deployAltitudeM: number | null
}

/** Flight values typed in by hand (from OpenRocket's summary, RockSim, or experience). */
export interface ManualFlight {
  apogeeM: number
  descentMassKg: number
  timeToApogeeS: number | null
  burnoutTimeS: number | null
  /** The rail the exit speed below was for. */
  railLengthM: number | null
  railExitVelocityMs: number | null
  stabilityCal: number | null
  /** null = plugged. */
  motorDelayS: number | null
  /** Weathercocking gain: apogee offset upwind per unit of wind [m per m/s]. 0 = apogee over the pad. */
  weathercockMPerMs: number
}

export interface ManualRocket {
  name: string
  flight: ManualFlight
  devices: ManualDevice[]
  diameterM: number | null
  lengthM: number | null
  motorLabel: string
}

export const manualDevice = (name: string, extra: Partial<ManualDevice> = {}): ManualDevice => ({
  name,
  kind: 'parachute',
  diameterM: null,
  stripLengthM: null,
  stripWidthM: null,
  cd: null,
  deployEvent: 'apogee',
  deployAltitudeM: null,
  ...extra,
})

export const manualFlight = (apogeeM: number, descentMassKg: number, extra: Partial<ManualFlight> = {}): ManualFlight => ({
  apogeeM,
  descentMassKg,
  timeToApogeeS: null,
  burnoutTimeS: null,
  railLengthM: null,
  railExitVelocityMs: null,
  stabilityCal: null,
  motorDelayS: null,
  weathercockMPerMs: 0,
  ...extra,
})

function toDevice(i: number, d: ManualDevice): RecoveryDevice {
  return {
    componentId: `manual-${i + 1}`,
    name: d.name,
    kind: d.kind,
    stageIndex: 0,
    cd: d.cd,
    cdAuto: d.cd === null,
    diameterM: d.diameterM,
    stripLengthM: d.stripLengthM,
    stripWidthM: d.stripWidthM,
    materialDensityKgM2: d.kind === 'streamer' ? 0.067 : null,
    deploy: { event: d.deployEvent, altitudeM: d.deployAltitudeM, delayS: 0 },
    deployOverrides: {},
  }
}

export function manualDesign(rocket: ManualRocket): RocketDesign {
  const label = rocket.motorLabel.trim()
  const space = label.indexOf(' ')
  const manufacturer = space > 0 ? label.slice(0, space) : null
  const designation = space > 0 ? label.slice(space + 1) : label || null
  return {
    name: rocket.name,
    fileFormat: 'manual',
    openrocketVersion: null,
    fileVersion: null,
    designer: null,
    stages: [{ index: 0, name: 'Sustainer', componentId: null, separationEvent: null, separationDelayS: null }],
    referenceDiameterM: rocket.diameterM,
    overallLengthM: rocket.lengthM,
    motorConfigs: [
      {
        configId: MANUAL_CONFIG_ID,
        name: label || 'Manual entry',
        isDefault: true,
        motors: [
          {
            configId: MANUAL_CONFIG_ID,
            mountId: null,
            mountName: 'motor mount',
            stageIndex: 0,
            manufacturer,
            designation,
            diameterM: null,
            lengthM: null,
            delayS: rocket.flight.motorDelayS,
            plugged: rocket.flight.motorDelayS === null,
            motorType: null,
            ignitionEvent: null,
            ignitionDelayS: null,
          },
        ],
      },
    ],
    recoveryDevices: rocket.devices.map((d, i) => toDevice(i, d)),
    massOverrides: [],
    simulations: [],
    issues: [{ severity: 'info', field: 'rocket', message: 'Entered by hand (no .ork file).' }],
  }
}

export function manualAnalysis(design: RocketDesign, flight: ManualFlight, configId: string = MANUAL_CONFIG_ID, label = 'Manual flight values'): SimAnalysis {
  const a = blankAnalysis(label, configId)
  a.apogeeM = flight.apogeeM
  a.apogeeTimeS = flight.timeToApogeeS
  a.railLengthM = flight.railLengthM
  a.railExitVelocityMs = flight.railExitVelocityMs
  a.stabilityRailExitCal = flight.stabilityCal
  a.stabilityMinCal = flight.stabilityCal
  a.descentMassKg = flight.descentMassKg
  a.burnoutTimeS = flight.burnoutTimeS
  a.motorDelayS = flight.motorDelayS
  a.motorPlugged = flight.motorDelayS === null
  a.motorEjectionPrimary = design.recoveryDevices.some((d) => deployFor(d, configId).event === 'ejection')
  if (flight.timeToApogeeS !== null && flight.burnoutTimeS !== null) {
    a.optimumDelayS = flight.timeToApogeeS - flight.burnoutTimeS
    if (flight.motorDelayS !== null) {
      a.ejectionTimeS = flight.burnoutTimeS + flight.motorDelayS
      a.ejectionAfterApogeeS = a.ejectionTimeS - flight.timeToApogeeS
    }
  }
  const [phases, issues] = estimateDescentPhases(design, configId, flight.descentMassKg, flight.apogeeM)
  a.descentPhases = phases
  a.issues = [...issues]
  if (flight.weathercockMPerMs) {
    // A calibration "measured" at 1 m/s reproduces the typed-in gain exactly.
    a.weathercock = { windSpeedMs: 1, windFromDeg: 0, upwindOffsetM: flight.weathercockMPerMs, crosswindOffsetM: 0, upwindVelocityMs: 0, crosswindVelocityMs: 0 }
    a.issues.push({ severity: 'info', field: 'weathercock', message: `Weathercocking gain entered by hand: ${mPerMsToFtPerMph(flight.weathercockMPerMs).toFixed(1)} ft/mph.` })
  } else {
    a.issues.push({ severity: 'warning', field: 'weathercock', message: 'No weathercocking gain: apogee is assumed to be straight above the pad.' })
  }
  return a
}

// ---------------------------------------------------------------------------
// Hand fill-ins for fields an .ork file was missing
// ---------------------------------------------------------------------------

export interface DeviceFill {
  diameterM?: number | null
  cd?: number | null
  stripLengthM?: number | null
  stripWidthM?: number | null
}

export interface Fills {
  diameterM?: number | null
  lengthM?: number | null
  descentMassKg?: number | null
  recovery?: Record<string, DeviceFill>
}

const given = (v: number | null | undefined): v is number => v !== null && v !== undefined && Number.isFinite(v)

export function applyFills(design: RocketDesign, fills: Fills | null | undefined): RocketDesign {
  if (!fills) return design
  const d: RocketDesign = structuredClone(design)
  const filled: string[] = []
  if (given(fills.diameterM)) {
    d.referenceDiameterM = fills.diameterM
    filled.push('body diameter')
  }
  if (given(fills.lengthM)) {
    d.overallLengthM = fills.lengthM
    filled.push('length')
  }
  if (given(fills.descentMassKg)) filled.push('descent mass')
  for (const [cid, f] of Object.entries(fills.recovery ?? {})) {
    const dev = designDevice(d, cid)
    if (!dev) continue
    for (const key of ['diameterM', 'cd', 'stripLengthM', 'stripWidthM'] as const) {
      const v = f[key]
      if (given(v)) {
        dev[key] = v
        if (key === 'cd') dev.cdAuto = false
        filled.push(`${dev.name} ${key === 'diameterM' ? 'diameter' : key === 'cd' ? 'Cd' : key === 'stripLengthM' ? 'length' : 'width'}`)
      }
    }
  }
  if (filled.length) {
    d.issues.push({ severity: 'info', field: 'manual', message: `Filled in by hand: ${filled.join(', ')}` })
    d.issues = d.issues.filter((i) => !resolved(i.field, d))
  }
  return d
}

function resolved(field: string, d: RocketDesign): boolean {
  if (field === 'rocket.diameter' && d.referenceDiameterM) return true
  if (field === 'rocket.length' && d.overallLengthM) return true
  const m = /^recovery\[(.*)\]\.diameter$/.exec(field)
  if (m) return !!d.recoveryDevices.find((x) => x.name === m[1])?.diameterM
  return false
}
