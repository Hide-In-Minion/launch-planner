/**
 * Data model for an imported OpenRocket design.
 *
 * Everything is SI. A field is `null` when the file doesn't contain it, and the
 * parser records an Issue for anything a later step needs, so the UI can flag that
 * field and let the user fill it in by hand instead of failing.
 *
 * These are plain data objects (no classes) so they can be stored in IndexedDB,
 * posted to a Web Worker, and exported as JSON. Behaviour lives in the helper
 * functions below.
 */

import { M_PER_FT } from '../lib/units'

/** Where a number came from. The UI shows this tag next to every value. */
export type Source = 'ork' | 'sim' | 'derived' | 'estimate' | 'manual'

export interface Issue {
  severity: 'info' | 'warning' | 'error'
  /** What it's about, e.g. "recovery[Main Parachute].diameter". */
  field: string
  message: string
}

// ---------------------------------------------------------------------------
// Recovery devices
// ---------------------------------------------------------------------------

/**
 * Cd that OpenRocket uses for a parachute whose Cd is "auto" (Parachute.DEFAULT_CD in
 * OpenRocket 24.12). Fitting the Drago 3 XL sims recovers CdA/m with this value to
 * within 0.05 %.
 */
export const PARACHUTE_AUTO_CD = 0.8

/** OpenRocket caps its computed streamer Cd at this value (Streamer.MAX_COMPUTED_CD). */
export const STREAMER_MAX_AUTO_CD = 0.4

/**
 * OpenRocket's empirical streamer drag coefficient (Streamer.getComponentCD):
 *
 *     Cd = 0.034 · (ρ_s + 0.025) / 0.105 · (L + 1) / L,   capped at 0.4
 *
 * ρ_s is the streamer material's surface density in kg/m² and L the strip length in m.
 * The matching reference area is the strip area L·W.
 */
export function streamerAutoCd(stripLengthM: number, materialDensityKgM2: number): number {
  const cd = ((0.034 * (materialDensityKgM2 + 0.025)) / 0.105) * ((stripLengthM + 1) / stripLengthM)
  return Math.min(cd, STREAMER_MAX_AUTO_CD)
}

export interface DeploySettings {
  /** apogee | altitude | ejection | launch | never | lowerstageseparation | currentstageseparation */
  event: string
  altitudeM: number | null
  delayS: number
}

/** Plain-language deploy setting, in feet (the UI is imperial). */
export function describeDeploy(d: DeploySettings): string {
  let text: string
  if (d.event === 'altitude' && d.altitudeM !== null) text = `at ${Math.round(d.altitudeM / M_PER_FT)} ft AGL`
  else if (d.event === 'ejection') text = 'on motor ejection'
  else text = `at ${d.event}`
  if (d.delayS) text += ` + ${+d.delayS.toPrecision(6)} s`
  return text
}

export interface RecoveryDevice {
  componentId: string
  name: string
  kind: 'parachute' | 'streamer'
  stageIndex: number
  /** null when the file says plain "auto". */
  cd: number | null
  cdAuto: boolean
  diameterM: number | null
  stripLengthM: number | null
  stripWidthM: number | null
  materialDensityKgM2: number | null
  deploy: DeploySettings
  /** Per-motor-configuration overrides (OpenRocket 15.03+ "deployment configuration"). */
  deployOverrides: Record<string, DeploySettings>
}

export function deployFor(device: RecoveryDevice, configId: string | null | undefined): DeploySettings {
  if (configId && Object.prototype.hasOwnProperty.call(device.deployOverrides, configId)) {
    return device.deployOverrides[configId]
  }
  return device.deploy
}

/** Drag reference area: canopy disc πD²/4 for a parachute, L·W for a streamer. */
export function deviceAreaM2(device: RecoveryDevice): number | null {
  if (device.kind === 'parachute') return device.diameterM ? (Math.PI * device.diameterM ** 2) / 4 : null
  if (device.stripLengthM && device.stripWidthM) return device.stripLengthM * device.stripWidthM
  return null
}

export function effectiveCd(device: RecoveryDevice): number | null {
  if (device.cd !== null) return device.cd
  if (device.kind === 'parachute') return PARACHUTE_AUTO_CD
  if (device.stripLengthM && device.materialDensityKgM2 !== null) {
    return streamerAutoCd(device.stripLengthM, device.materialDensityKgM2)
  }
  return null
}

export function cdAreaM2(device: RecoveryDevice): number | null {
  const area = deviceAreaM2(device)
  const cd = effectiveCd(device)
  return area !== null && cd !== null ? area * cd : null
}

// ---------------------------------------------------------------------------
// Motors and structure
// ---------------------------------------------------------------------------

export interface Motor {
  configId: string
  mountId: string | null
  mountName: string
  stageIndex: number
  manufacturer: string | null
  designation: string | null
  diameterM: number | null
  lengthM: number | null
  /** null when plugged or missing. */
  delayS: number | null
  /** true means no ejection charge. */
  plugged: boolean
  motorType: string | null
  ignitionEvent: string | null
  ignitionDelayS: number | null
}

const fmtG = (x: number): string => String(+x.toPrecision(6))

export function motorDelayLabel(m: Motor): string {
  if (m.plugged) return 'P'
  return m.delayS === null ? '?' : fmtG(m.delayS)
}

export const motorLabel = (m: Motor): string => `${m.designation ?? '?'}-${motorDelayLabel(m)}`
export const motorFullLabel = (m: Motor): string => (m.manufacturer ? `${m.manufacturer} ${motorLabel(m)}` : motorLabel(m))

export interface MotorConfig {
  configId: string
  /** OpenRocket name template, e.g. "L1 cert flight: [{motors}]". */
  name: string | null
  isDefault: boolean
  motors: Motor[]
}

export const configMotorsText = (c: MotorConfig): string => c.motors.map(motorLabel).join(', ') || 'no motor'

export function configLabel(c: MotorConfig): string {
  if (!c.name) return configMotorsText(c)
  const manufacturers = [...new Set(c.motors.map((m) => m.manufacturer).filter((x): x is string => !!x))].sort().join(', ')
  return c.name.split('{motors}').join(configMotorsText(c)).split('{manufacturers}').join(manufacturers)
}

export interface Stage {
  index: number
  name: string
  componentId: string | null
  separationEvent: string | null
  separationDelayS: number | null
}

export interface MassOverride {
  componentId: string | null
  componentName: string
  componentType: string
  massKg: number | null
  cgM: number | null
  includesSubcomponents: boolean
}

// ---------------------------------------------------------------------------
// Simulations
// ---------------------------------------------------------------------------

export interface WindLevel {
  altitudeM: number
  speedMs: number
  fromDeg: number
  stddevMs: number | null
}

export interface LaunchConditions {
  configId: string | null
  railLengthM: number | null
  /** From vertical. */
  railAngleDeg: number | null
  railDirectionDeg: number | null
  launchIntoWind: boolean | null
  windModel: 'average' | 'multilevel'
  windSpeedMs: number | null
  /** Meteorological convention: the direction the wind blows FROM, degrees from true north. */
  windFromDeg: number | null
  /** Value as stored in the file (radians in 24.12). */
  windDirectionRaw: number | null
  windTurbulence: number | null
  windLevels: WindLevel[]
  windLevelsRef: string
  launchAltitudeM: number | null
  latitudeDeg: number | null
  longitudeDeg: number | null
  atmosphereModel: string
  baseTemperatureK: number | null
  basePressurePa: number | null
  timeStepS: number | null
}

export function emptyConditions(): LaunchConditions {
  return {
    configId: null,
    railLengthM: null,
    railAngleDeg: null,
    railDirectionDeg: null,
    launchIntoWind: null,
    windModel: 'average',
    windSpeedMs: null,
    windFromDeg: null,
    windDirectionRaw: null,
    windTurbulence: null,
    windLevels: [],
    windLevelsRef: 'msl',
    launchAltitudeM: null,
    latitudeDeg: null,
    longitudeDeg: null,
    atmosphereModel: 'isa',
    baseTemperatureK: null,
    basePressurePa: null,
    timeStepS: null,
  }
}

export interface FlightEvent {
  timeS: number
  /** launch, liftoff, launchrod, burnout, apogee, recoverydevicedeployment, groundhit, ... */
  kind: string
  /** Component that caused it (24.12 writes component IDs). */
  sourceId: string | null
}

export interface FlightSummary {
  maxAltitudeM: number | null
  maxVelocityMs: number | null
  maxAccelerationMs2: number | null
  maxMach: number | null
  timeToApogeeS: number | null
  flightTimeS: number | null
  groundHitVelocityMs: number | null
  railExitVelocityMs: number | null
  deploymentVelocityMs: number | null
  optimumDelayS: number | null
}

/**
 * Canonical column keys → the names OpenRocket gives its time-series columns.
 * Up to 24.12 (file format 1.10) a column is named by its English display name
 * ("Vertical velocity"); from 26.x (format 1.11) by a snake_case key ("velocity_z").
 * Both name the same quantity in the same SI unit, so each key lists every spelling.
 */
export const COLUMN_ALIASES: Record<string, string[]> = {
  time: ['Time', 'time'],
  altitude: ['Altitude', 'altitude'],
  altitude_asl: ['Altitude above sea level', 'altitude_above_sea'],
  vz: ['Vertical velocity', 'velocity_z'],
  v_total: ['Total velocity', 'velocity_total'],
  az: ['Vertical acceleration', 'acceleration_z'],
  a_total: ['Total acceleration', 'acceleration_total'],
  // Before OpenRocket 15.03 the horizontal axes were wind-relative ("upwind").
  east: ['Position East of launch', 'Position upwind', 'position_x'],
  north: ['Position North of launch', 'Position parallel to wind', 'position_y'],
  lateral_distance: ['Lateral distance', 'position_xy'],
  lateral_direction: ['Lateral direction', 'position_direction'],
  lateral_velocity: ['Lateral velocity', 'velocity_xy'],
  latitude: ['Latitude', 'latitude'],
  longitude: ['Longitude', 'longitude'],
  aoa: ['Angle of attack', 'aoa'],
  zenith: ['Vertical orientation (zenith)', 'orientation_theta'],
  azimuth: ['Lateral orientation (azimuth)', 'orientation_phi'],
  mass: ['Mass', 'mass'],
  motor_mass: ['Motor mass', 'Propellant mass', 'motor_mass'],
  gravity: ['Gravitational acceleration', 'gravity'],
  cp: ['CP location', 'cp_location'],
  cg: ['CG location', 'cg_location'],
  stability_cal: ['Stability margin calibers', 'Stability margin', 'stability'],
  thrust: ['Thrust', 'thrust_force'],
  drag_force: ['Drag force', 'drag_force'],
  drag_coefficient: ['Drag coefficient', 'drag_coeff'],
  wind_speed: ['Wind velocity', 'Wind speed', 'wind_velocity'],
  wind_direction: ['Wind direction', 'wind_direction'],
  air_temperature: ['Air temperature', 'air_temperature'],
  air_pressure: ['Air pressure', 'air_pressure'],
  air_density: ['Air density', 'air_density'],
  speed_of_sound: ['Speed of sound', 'speed_of_sound'],
  mach: ['Mach number', 'mach_number'],
  ref_length: ['Reference length', 'reference_length'],
  ref_area: ['Reference area', 'reference_area'],
}

/** One stage's time series from a saved simulation. */
export interface DataBranch {
  name: string
  columns: Record<string, Float64Array>
  rawNames: string[]
  events: FlightEvent[]
  unmapped: string[]
  attrs: Record<string, string>
}

export const branchLength = (b: DataBranch): number => b.columns.time?.length ?? 0
export const branchHas = (b: DataBranch, key: string): boolean => key in b.columns
export const branchGet = (b: DataBranch, key: string): Float64Array | undefined => b.columns[key]
export const eventsOf = (b: DataBranch, kind: string): FlightEvent[] => b.events.filter((e) => e.kind === kind)
export function firstEventTime(b: DataBranch, kind: string): number | null {
  const e = b.events.find((ev) => ev.kind === kind)
  return e ? e.timeS : null
}

export interface Simulation {
  name: string
  status: string | null
  conditions: LaunchConditions
  summary: FlightSummary | null
  branches: DataBranch[]
  warnings: string[]
}

export const simConfigId = (s: Simulation): string | null => s.conditions.configId
export const simHasFlightData = (s: Simulation): boolean => s.summary !== null || s.branches.length > 0
export const simHasTimeSeries = (s: Simulation): boolean => s.branches.length > 0 && branchLength(s.branches[0]) > 1
export const simIsOutdated = (s: Simulation): boolean => (s.status ?? '').toLowerCase() === 'outdated'
export const mainBranch = (s: Simulation): DataBranch | null => s.branches[0] ?? null

export interface RocketDesign {
  name: string
  fileFormat: 'zip' | 'gzip' | 'xml' | 'manual'
  /** "creator" attribute, e.g. "OpenRocket 24.12". */
  openrocketVersion: string | null
  /** .ork schema version, e.g. "1.10". */
  fileVersion: string | null
  designer: string | null
  stages: Stage[]
  referenceDiameterM: number | null
  overallLengthM: number | null
  motorConfigs: MotorConfig[]
  recoveryDevices: RecoveryDevice[]
  massOverrides: MassOverride[]
  simulations: Simulation[]
  issues: Issue[]
}

export const designConfig = (d: RocketDesign, configId: string | null | undefined): MotorConfig | null =>
  d.motorConfigs.find((c) => c.configId === configId) ?? null

export const defaultConfig = (d: RocketDesign): MotorConfig | null =>
  d.motorConfigs.find((c) => c.isDefault) ?? d.motorConfigs[0] ?? null

export const designDevice = (d: RocketDesign, componentId: string | null | undefined): RecoveryDevice | null =>
  d.recoveryDevices.find((x) => x.componentId === componentId) ?? null

export const designSimulation = (d: RocketDesign, name: string): Simulation | null =>
  d.simulations.find((s) => s.name === name) ?? null

export const simulationsFor = (d: RocketDesign, configId: string): Simulation[] =>
  d.simulations.filter((s) => s.conditions.configId === configId)
