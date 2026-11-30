/**
 * Values measured from a saved OpenRocket simulation (all tagged Source 'sim').
 *
 * From the time series this module extracts: rail-exit speed (and speed vs. distance
 * travelled, so it can be re-estimated for a different rail), stability over time,
 * motor-ejection timing, the weathercocking calibration, the landing point, and the
 * descent phases with each phase's measured drag.
 *
 * Descent drag, the key quantity for drift
 * ----------------------------------------
 * After the first recovery device deploys, OpenRocket treats the rocket as a point
 * mass under gravity plus the deployed devices' drag, which acts on the velocity
 * RELATIVE TO THE AIR:
 *
 *     dv/dt = −g ẑ − (ρβ/2) · |v_rel| · v_rel,   v_rel = v − W,   β = Σ(Cd·A)/m
 *
 * β [m²/kg] is the ballistic parameter of whatever is deployed (drogue alone, or
 * drogue + main after the main opens). The vertical component gives, at every saved
 * sample (v_z < 0 while descending):
 *
 *     a_z = −g + (ρβ/2) · |v_rel| · |v_z|   ⇒   β = 2(a_z + g) / (ρ · |v_rel| · |v_z|)
 *
 * So each phase's β is measured straight from the sim's vertical velocity and
 * acceleration (median over the phase). Samples still accelerating toward terminal
 * speed count too. The steady descent rate at any height follows from a_z = 0:
 *
 *     v_t(h) = √(2g / (ρ(h)·β))
 *
 * On the Drago 3 XL sims this recovers Σ(Cd·A)/m from the chute sizes (Cd 0.8) to
 * 0.05 %, so it is OpenRocket's own drag model, measured.
 */

import { Atmosphere, G0, isaAtElevation, R_AIR } from '../lib/atmosphere'
import { windFromVector, windVector } from '../lib/geo'
import { deg2rad, gradient, interp, mean, median, mod, nanargmax, nanmax, nanmean, nanmin, percentile, rad2deg } from '../lib/num'
import { FT_PER_M, msToFps } from '../lib/units'
import { WindProfile, type WindProfileData } from '../lib/wind'
import {
  cdAreaM2,
  deployFor,
  designConfig,
  designDevice,
  eventsOf,
  firstEventTime,
  mainBranch,
  simIsOutdated,
  type DeploySettings,
  type FlightEvent,
  type FlightSummary,
  type Issue,
  type RecoveryDevice,
  type RocketDesign,
  type Simulation,
  type Source,
} from './models'

/** Deployments closer together than this count as one event. */
export const DEPLOY_GROUP_WINDOW_S = 0.01
/** Below this wind speed, direction and weathercocking can't be measured. */
export const MIN_WIND_MS = 0.1

export interface DescentPhase {
  index: number
  /** Everything deployed during this phase (cumulative). */
  deviceIds: string[]
  deviceNames: string[]
  /** Devices that opened at the start of this phase. */
  opened: string[]
  /** Deploy setting that opened it (for the sim's motor config). */
  trigger: DeploySettings | null
  /** Σ(Cd·A)/m measured from the sim. */
  betaM2Kg: number | null
  /** Σ(Cd·A)/m from chute sizes, Cd and the sim's mass. */
  betaDesignM2Kg: number | null
  startTimeS: number | null
  endTimeS: number | null
  startAltitudeM: number | null
  endAltitudeM: number | null
  /** Median altitude of the samples used. */
  referenceAltitudeM: number | null
  referenceDensity: number | null
  samples: number
  source: Source
}

/** Best available ballistic parameter: measured if possible, else from the design. */
export const phaseBeta = (p: DescentPhase): number | null => p.betaM2Kg ?? p.betaDesignM2Kg

/** Steady descent rate v_t = √(2g / (ρβ)) at air density ρ. */
export function phaseDescentRateMs(p: DescentPhase, density: number, gravity = G0): number | null {
  const b = phaseBeta(p)
  return b ? Math.sqrt((2 * gravity) / (density * b)) : null
}

export interface WindCheck {
  storedFromDeg: number | null
  usedFromDeg: number | null
  /** null = couldn't tell (no wind, or no descent data). */
  agrees: boolean | null
  note: string
}

/** How far upwind apogee lands, and how fast the rocket is still moving, per unit of wind. */
export interface WeathercockCalibration {
  windSpeedMs: number
  windFromDeg: number
  /** Apogee displacement toward the wind (+ = upwind). */
  upwindOffsetM: number
  /** + = to the right when facing into the wind. */
  crosswindOffsetM: number
  /** Horizontal ground velocity at apogee, upwind component. */
  upwindVelocityMs: number
  crosswindVelocityMs: number
}

/** k = upwind apogee offset / wind speed [m per (m/s)]. */
export const offsetPerMs = (c: WeathercockCalibration): number => c.upwindOffsetM / c.windSpeedMs
export const crosswindPerMs = (c: WeathercockCalibration): number => c.crosswindOffsetM / c.windSpeedMs
export const velocityPerMs = (c: WeathercockCalibration): number => c.upwindVelocityMs / c.windSpeedMs
export const crossvelocityPerMs = (c: WeathercockCalibration): number => c.crosswindVelocityMs / c.windSpeedMs

export interface SimAnalysis {
  simName: string
  configId: string | null
  hasTimeSeries: boolean
  /** OpenRocket's own summary numbers for this sim, as it reports them (null if not saved). */
  openrocket: FlightSummary | null
  apogeeM: number | null
  apogeeTimeS: number | null
  maxVelocityMs: number | null
  maxAccelerationMs2: number | null
  maxMach: number | null
  railLengthM: number | null
  railExitVelocityMs: number | null
  railExitTimeS: number | null
  burnoutTimeS: number | null
  optimumDelayS: number | null
  motorDelayS: number | null
  motorPlugged: boolean
  /** true if a chute deploys "on motor ejection". */
  motorEjectionPrimary: boolean
  ejectionTimeS: number | null
  /** + = after apogee. */
  ejectionAfterApogeeS: number | null
  ejectionVelocityMs: number | null
  groundHitVelocityMs: number | null
  stabilityRailExitCal: number | null
  stabilityMinCal: number | null
  stabilityMaxCal: number | null
  stabilityRailExitPct: number | null
  stabilityMinPct: number | null
  apogeeEastM: number
  apogeeNorthM: number
  landingEastM: number | null
  landingNorthM: number | null
  /** OpenRocket's time from apogee to touchdown. */
  descentTimeS: number | null
  /** Weight on the pad, motor included (the sim's first mass sample). */
  launchMassKg: number | null
  /** Mass when the first recovery device opens (motor burnt out). */
  descentMassKg: number | null
  launchAltitudeM: number
  /** Mean gravitational acceleration the sim used (OpenRocket varies it with latitude). */
  gravityMs2: number
  /**
   * Drag of the bare rocket between apogee and the first deployment (e.g. waiting for a
   * motor-ejection delay), measured the same way as the chutes. null if deployment is at apogee.
   */
  predeployBetaM2Kg: number | null
  descentPhases: DescentPhase[]
  windCheck: WindCheck | null
  windProfile: WindProfileData | null
  weathercock: WeathercockCalibration | null
  // Arrays kept for the planning model:
  ascentTimeS: number[]
  ascentAltitudeM: number[]
  pathLengthM: number[]
  pathVelocityMs: number[]
  stabilityTimeS: number[]
  stabilityCal: number[]
  issues: Issue[]
}

/** An analysis with nothing measured yet (manual entry fills it in by hand). */
export function blankAnalysis(simName: string, configId: string | null): SimAnalysis {
  return {
    simName,
    configId,
    hasTimeSeries: false,
    openrocket: null,
    apogeeM: null,
    apogeeTimeS: null,
    maxVelocityMs: null,
    maxAccelerationMs2: null,
    maxMach: null,
    railLengthM: null,
    railExitVelocityMs: null,
    railExitTimeS: null,
    burnoutTimeS: null,
    optimumDelayS: null,
    motorDelayS: null,
    motorPlugged: false,
    motorEjectionPrimary: false,
    ejectionTimeS: null,
    ejectionAfterApogeeS: null,
    ejectionVelocityMs: null,
    groundHitVelocityMs: null,
    stabilityRailExitCal: null,
    stabilityMinCal: null,
    stabilityMaxCal: null,
    stabilityRailExitPct: null,
    stabilityMinPct: null,
    apogeeEastM: 0,
    apogeeNorthM: 0,
    landingEastM: null,
    landingNorthM: null,
    descentTimeS: null,
    launchMassKg: null,
    descentMassKg: null,
    launchAltitudeM: 0,
    gravityMs2: G0,
    predeployBetaM2Kg: null,
    descentPhases: [],
    windCheck: null,
    windProfile: null,
    weathercock: null,
    ascentTimeS: [],
    ascentAltitudeM: [],
    pathLengthM: [],
    pathVelocityMs: [],
    stabilityTimeS: [],
    stabilityCal: [],
    issues: [],
  }
}

// ---------------------------------------------------------------------------

/** The wind the simulation itself used, as a WindProfile (mean wind, no turbulence). */
export function simulationWindProfile(sim: Simulation, fromDegOverride: number | null = null): WindProfile | null {
  const c = sim.conditions
  if (c.windModel === 'multilevel' && c.windLevels.length) {
    const base = c.windLevelsRef === 'msl' ? (c.launchAltitudeM ?? 0) : 0
    const heights = c.windLevels.map((lv) => lv.altitudeM - base)
    let dirs = c.windLevels.map((lv) => lv.fromDeg)
    if (fromDegOverride !== null && c.windFromDeg !== null) {
      const shift = fromDegOverride - c.windFromDeg
      dirs = dirs.map((d) => d + shift)
    }
    return WindProfile.fromSpeedDirection(
      heights,
      c.windLevels.map((lv) => lv.speedMs),
      dirs,
      `OpenRocket sim '${sim.name}' (multi-level)`,
    )
  }
  if (c.windSpeedMs === null) return null
  const direction = fromDegOverride ?? c.windFromDeg
  if (direction === null) return null
  return WindProfile.constant(c.windSpeedMs, direction, `OpenRocket sim '${sim.name}'`)
}

/** Columns of the main branch with repeated time stamps dropped, plus derived series. */
interface Series {
  t: Float64Array
  h: Float64Array
  vz: Float64Array
  n: number
  col: Record<string, Float64Array>
}

const finiteOr0 = (v: number): number => (Number.isNaN(v) ? 0 : v === Infinity ? Number.MAX_VALUE : v === -Infinity ? -Number.MAX_VALUE : v)

export function analyzeSimulation(design: RocketDesign, sim: Simulation): SimAnalysis {
  const where = `simulation[${sim.name}]`
  const s = sim.summary
  const a = blankAnalysis(sim.name, sim.conditions.configId)
  a.railLengthM = sim.conditions.railLengthM
  a.launchAltitudeM = sim.conditions.launchAltitudeM ?? 0
  if (s) {
    a.openrocket = { ...s }
    a.apogeeM = s.maxAltitudeM
    a.apogeeTimeS = s.timeToApogeeS
    a.maxVelocityMs = s.maxVelocityMs
    a.maxAccelerationMs2 = s.maxAccelerationMs2
    a.maxMach = s.maxMach
    a.railExitVelocityMs = s.railExitVelocityMs
    a.groundHitVelocityMs = s.groundHitVelocityMs
    a.optimumDelayS = s.optimumDelayS
  }
  if (simIsOutdated(sim)) a.issues.push({ severity: 'warning', field: where, message: 'Out of date in OpenRocket. Re-run and save before trusting it.' })
  motorInfo(design, sim, a)

  const b = mainBranch(sim)
  if (!b || (b.columns.time?.length ?? 0) < 3 || !['time', 'altitude', 'vz'].every((k) => k in b.columns)) {
    const profile = simulationWindProfile(sim)
    a.windProfile = profile?.toData() ?? null
    a.descentMassKg = massFromGroundHit(design, sim, a, profile)
    a.issues.push({
      severity: 'info',
      field: where,
      message: a.descentMassKg
        ? `No time series saved, so this uses OpenRocket's summary numbers: descent rates follow from its ${Math.round(msToFps(a.groundHitVelocityMs!))} ft/s ground hit and the chute sizes.`
        : 'No time series saved and no ground-hit speed to work from; descent rates need the weight under the chutes (Rockets page).',
    })
    return a
  }
  a.hasTimeSeries = true

  // Drop repeated time stamps so gradients are well defined.
  const tRaw = b.columns.time
  const keep: number[] = [0]
  for (let i = 1; i < tRaw.length; i++) if (tRaw[i] - tRaw[i - 1] > 0) keep.push(i)
  const col: Record<string, Float64Array> = {}
  for (const [k, v] of Object.entries(b.columns)) col[k] = Float64Array.from(keep, (i) => v[i])
  const S: Series = { t: col.time, h: col.altitude, vz: col.vz, n: keep.length, col }
  const { t, h, vz, n } = S
  const east = col.east ? col.east.map(finiteOr0) : new Float64Array(n)
  const north = col.north ? col.north.map(finiteOr0) : new Float64Array(n)
  const vE = gradient(east, t)
  const vN = gradient(north, t)

  const at = (tq: number, y: ArrayLike<number>): number => {
    const xs: number[] = []
    const ys: number[] = []
    for (let i = 0; i < n; i++) {
      if (Number.isFinite(y[i])) {
        xs.push(t[i])
        ys.push(y[i])
      }
    }
    return xs.length ? interp(tq, xs, ys) : NaN
  }

  // --- key times -----------------------------------------------------------
  let tApogee = firstEventTime(b, 'apogee')
  if (tApogee === null) tApogee = t[nanargmax(h)]
  const tGround = firstEventTime(b, 'groundhit') || t[n - 1]
  a.apogeeTimeS = tApogee
  a.apogeeM = at(tApogee, h)
  a.railExitTimeS = firstEventTime(b, 'launchrod')
  a.burnoutTimeS = firstEventTime(b, 'burnout')
  a.apogeeEastM = at(tApogee, east)
  a.apogeeNorthM = at(tApogee, north)
  a.landingEastM = at(tGround, east)
  a.landingNorthM = at(tGround, north)
  a.descentTimeS = tGround - tApogee
  if (b.columns.gravity) {
    const g = nanmean(b.columns.gravity)
    if (Number.isFinite(g)) a.gravityMs2 = g
  }

  // --- ascent arrays: distance travelled and speed (rail exit), time/altitude (wind weighting)
  const vTot = col.v_total ?? vz.map(Math.abs)
  const path = new Float64Array(n)
  for (let i = 1; i < n; i++) path[i] = path[i - 1] + 0.5 * (vTot[i] + vTot[i - 1]) * (t[i] - t[i - 1])
  const up: number[] = []
  for (let i = 0; i < n; i++) if (t[i] <= tApogee) up.push(i)
  a.ascentTimeS = up.map((i) => t[i])
  a.ascentAltitudeM = up.map((i) => Math.max(h[i], 0))
  a.pathLengthM = up.map((i) => path[i])
  a.pathVelocityMs = up.map((i) => vTot[i])
  if (a.railLengthM) a.railExitVelocityMs = interp(a.railLengthM, a.pathLengthM, a.pathVelocityMs)

  stability(design, S, tApogee, a)
  ejection(S, vTot, a)

  // --- descent: phases, measured drag, wind-direction check ----------------
  let rho = col.air_density
  if (!rho) {
    const atm = new Atmosphere({ siteElevationM: a.launchAltitudeM })
    rho = h.map((x) => atm.density(Math.max(x, 0)))
  }
  const g = col.gravity ?? new Float64Array(n).fill(G0)
  const az = col.az ?? Float64Array.from(gradient(vz, t))
  const [windE0, windN0, stored] = simWindSeries(sim, col, n)

  const groups = deploymentGroups(eventsOf(b, 'recoverydevicedeployment'), tGround)
  const ctx: DragContext = { t, vz, az, rho, g, vE, vN }
  const [check, usedSign] = checkWindDirection(stored, groups, ctx, windE0, windN0)
  a.windCheck = check
  if (check.agrees === false) a.issues.push({ severity: 'warning', field: where, message: check.note })
  const profile = simulationWindProfile(sim, check.usedFromDeg)
  a.windProfile = profile?.toData() ?? null
  const windE = windE0.map((v) => usedSign * v)
  const windN = windN0.map((v) => usedSign * v)

  const mass = col.mass
  a.descentPhases = descentPhases(design, sim, groups, S, ctx, windE, windN, mass, a, where)
  if (groups.length && groups[0].t0 > tApogee + 0.1) {
    const body = betaSamples(ctx, tApogee, groups[0].t0, windE, windN)
    if (body.beta.length >= 3) a.predeployBetaM2Kg = median(body.beta)
  }
  if (mass) {
    const m0 = Array.prototype.find.call(mass, (m: number) => Number.isFinite(m) && m > 0) as number | undefined
    a.launchMassKg = m0 ?? null
  }
  if (groups.length && mass) a.descentMassKg = at(groups[0].t0, mass)
  if (a.groundHitVelocityMs === null) a.groundHitVelocityMs = Math.abs(at(tGround, vTot))

  // --- weathercocking calibration (needs wind) ------------------------------
  a.weathercock = calibrate(a, profile, t, vE, vN, tApogee, where)
  return a
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function motorInfo(design: RocketDesign, sim: Simulation, a: SimAnalysis): void {
  const cfg = designConfig(design, sim.conditions.configId)
  if (!cfg || !cfg.motors.length) return
  const motor = cfg.motors.find((m) => m.stageIndex === 0) ?? cfg.motors[0]
  a.motorDelayS = motor.delayS
  a.motorPlugged = motor.plugged
  for (const dev of design.recoveryDevices) {
    if (deployFor(dev, sim.conditions.configId).event === 'ejection') a.motorEjectionPrimary = true
  }
}

function stability(design: RocketDesign, S: Series, tApogee: number, a: SimAnalysis): void {
  const { t, n, col } = S
  const st = col.stability_cal
  if (!st) return
  const windowEnd = a.burnoutTimeS ?? tApogee
  const up: number[] = []
  for (let i = 0; i < n; i++) if (t[i] <= tApogee && Number.isFinite(st[i])) up.push(i)
  a.stabilityTimeS = up.map((i) => t[i])
  a.stabilityCal = up.map((i) => st[i])
  const tRail = a.railExitTimeS
  if (tRail === null) return
  const powered: number[] = []
  for (let i = 0; i < n; i++) if (t[i] >= tRail && t[i] <= windowEnd && Number.isFinite(st[i])) powered.push(i)
  if (!powered.length) return
  a.stabilityRailExitCal = interp(tRail, a.stabilityTimeS, a.stabilityCal)
  a.stabilityMinCal = nanmin(powered.map((i) => st[i]))
  a.stabilityMaxCal = nanmax(powered.map((i) => st[i]))
  const { cp, cg } = col
  const length = design.overallLengthM
  if (cp && cg && length) {
    // Stability as a percentage of overall length: (x_CP − x_CG) / L · 100
    const pct = (i: number) => ((cp[i] - cg[i]) / length) * 100
    const ok = up.filter((i) => Number.isFinite(pct(i)))
    if (ok.length) {
      a.stabilityRailExitPct = interp(tRail, ok.map((i) => t[i]), ok.map(pct))
      const p = nanmin(powered.map(pct).filter(Number.isFinite))
      a.stabilityMinPct = Number.isFinite(p) ? p : null
    }
  }
}

/** Motor ejection time = burnout + delay. Compared with apogee for the delay check. */
function ejection(S: Series, vTot: ArrayLike<number>, a: SimAnalysis): void {
  if (a.motorPlugged || a.motorDelayS === null || a.burnoutTimeS === null) return
  const { t, n } = S
  a.ejectionTimeS = a.burnoutTimeS + a.motorDelayS
  if (a.apogeeTimeS !== null) a.ejectionAfterApogeeS = a.ejectionTimeS - a.apogeeTimeS
  if (t[0] <= a.ejectionTimeS && a.ejectionTimeS <= t[n - 1]) a.ejectionVelocityMs = interp(a.ejectionTimeS, t, vTot)
}

/** Air velocity at each sample, as the sim stored it (FROM convention), plus the stored direction. */
function simWindSeries(sim: Simulation, col: Record<string, Float64Array>, n: number): [Float64Array, Float64Array, number | null] {
  const c = sim.conditions
  const stored = c.windFromDeg
  const speed = col.wind_speed ?? new Float64Array(n).fill(c.windSpeedMs || 0)
  const dirRad = col.wind_direction
  let fromDeg: Float64Array
  if (dirRad && dirRad.some(Number.isFinite)) {
    fromDeg = dirRad.map((v) => rad2deg(finiteOr0(v)))
  } else {
    // Old files store no direction; their position axes are wind-relative, with
    // "Position upwind" (mapped to east) pointing into the wind, i.e. wind FROM 90°.
    fromDeg = new Float64Array(n).fill(stored ?? 90)
  }
  const we = new Float64Array(n)
  const wn = new Float64Array(n)
  for (let i = 0; i < n; i++) [we[i], wn[i]] = windVector(finiteOr0(speed[i]), fromDeg[i])
  return [we, wn, stored]
}

interface DeployGroup {
  t0: number
  t1: number
  events: FlightEvent[]
}

/** Deployment events with simultaneous deployments merged; each group lasts until the next. */
function deploymentGroups(events: FlightEvent[], tGround: number): DeployGroup[] {
  const groups: FlightEvent[][] = []
  for (const ev of events) {
    if (ev.timeS >= tGround) continue
    const last = groups[groups.length - 1]
    if (last && ev.timeS - last[0].timeS <= DEPLOY_GROUP_WINDOW_S) last.push(ev)
    else groups.push([ev])
  }
  return groups.map((grp, i) => ({ t0: grp[0].timeS, t1: i + 1 < groups.length ? groups[i + 1][0].timeS : tGround, events: grp }))
}

interface DragContext {
  t: Float64Array
  vz: Float64Array
  az: ArrayLike<number>
  rho: ArrayLike<number>
  g: ArrayLike<number>
  vE: number[]
  vN: number[]
}

/**
 * Per-sample β = 2(a_z + g) / (ρ·|v_rel|·|v_z|) inside the open window (t0, t1), plus
 * the indices of the usable samples (descending faster than 1 m/s, drag pushing up).
 */
function betaSamples(c: DragContext, t0: number, t1: number, windE: ArrayLike<number>, windN: ArrayLike<number>): { beta: number[]; idx: number[] } {
  const beta: number[] = []
  const idx: number[] = []
  for (let i = 0; i < c.t.length; i++) {
    if (!(c.t[i] > t0 + 1e-6 && c.t[i] < t1 - 1e-6)) continue
    const w = -c.vz[i]
    const uE = c.vE[i] - windE[i]
    const uN = c.vN[i] - windN[i]
    const vrel = Math.sqrt(w * w + uE * uE + uN * uN)
    const aUp = c.az[i] + c.g[i]
    const r = c.rho[i]
    if (w > 1 && aUp > 0 && Number.isFinite(vrel) && Number.isFinite(aUp) && r > 0) {
      beta.push((2 * aUp) / (r * vrel * w))
      idx.push(i)
    }
  }
  return { beta, idx }
}

/**
 * Confirm which way the sim's wind blew.
 *
 * The drag law is fitted twice, once with the wind as stored (FROM convention) and
 * once reversed. With the right direction the fitted β is the same at every sample,
 * because a chute's Cd·A/m doesn't change. With the wrong one it scatters. Returns
 * the check and the sign (+1 or −1) to apply to the stored wind vector.
 */
function checkWindDirection(stored: number | null, groups: DeployGroup[], c: DragContext, windE: Float64Array, windN: Float64Array): [WindCheck, number] {
  let maxWind = -Infinity
  for (let i = 0; i < windE.length; i++) maxWind = Math.max(maxWind, Math.hypot(windE[i], windN[i]))
  if (!groups.length || maxWind < MIN_WIND_MS) {
    return [{ storedFromDeg: stored, usedFromDeg: stored, agrees: null, note: 'Not checked: no wind or no descent data.' }, 1]
  }
  const spread = (sign: number): number => {
    const rel: number[] = []
    const we = windE.map((v) => sign * v)
    const wn = windN.map((v) => sign * v)
    for (const grp of groups) {
      const { beta } = betaSamples(c, grp.t0, grp.t1, we, wn)
      if (beta.length >= 5) rel.push((percentile(beta, 75) - percentile(beta, 25)) / median(beta))
    }
    return rel.length ? mean(rel) : NaN
  }
  const sFwd = spread(1)
  const sRev = spread(-1)
  if (!(Number.isFinite(sFwd) && Number.isFinite(sRev))) {
    return [{ storedFromDeg: stored, usedFromDeg: stored, agrees: null, note: 'Not checked: too few descent samples.' }, 1]
  }
  const base = stored ?? 90
  if (sFwd <= sRev) {
    const note =
      stored !== null
        ? 'Wind direction confirmed from the descent drag fit.'
        : "No wind direction stored; the drag fit says the wind blew FROM 90° in the file's axes."
    return [{ storedFromDeg: stored, usedFromDeg: base, agrees: true, note }, 1]
  }
  if (sRev < sFwd / 3) {
    const flipped = mod(base + 180, 360)
    const note = `The descent only fits OpenRocket's drag law with the wind reversed; using FROM ${flipped.toFixed(0)}° instead of the stored ${base.toFixed(0)}°.`
    return [{ storedFromDeg: stored, usedFromDeg: flipped, agrees: false, note }, -1]
  }
  return [{ storedFromDeg: stored, usedFromDeg: base, agrees: null, note: 'Wind direction check inconclusive; using the stored value.' }, 1]
}

/** Map each deployment group to devices: by component ID (24.12 files), else by expected order. */
function resolveDevices(design: RocketDesign, sim: Simulation, groups: DeployGroup[]): RecoveryDevice[][] {
  const cfg = sim.conditions.configId
  const orderKey = (d: RecoveryDevice): [number, number] => {
    const ds = deployFor(d, cfg)
    return ds.event === 'altitude' ? [1, -(ds.altitudeM ?? 0)] : [0, 0]
  }
  const expected = design.recoveryDevices
    .filter((d) => d.stageIndex === 0 && deployFor(d, cfg).event !== 'never')
    .sort((x, y) => {
      const [a0, a1] = orderKey(x)
      const [b0, b1] = orderKey(y)
      return a0 - b0 || a1 - b1
    })
  const used = new Set<string>()
  return groups.map((grp) => {
    const devs: RecoveryDevice[] = []
    for (const ev of grp.events) {
      let dev = designDevice(design, ev.sourceId)
      dev ??= expected.find((d) => !used.has(d.componentId)) ?? null
      if (dev && !used.has(dev.componentId)) {
        used.add(dev.componentId)
        devs.push(dev)
      }
    }
    return devs
  })
}

function descentPhases(
  design: RocketDesign,
  sim: Simulation,
  groups: DeployGroup[],
  S: Series,
  ctx: DragContext,
  windE: ArrayLike<number>,
  windN: ArrayLike<number>,
  mass: Float64Array | undefined,
  a: SimAnalysis,
  where: string,
): DescentPhase[] {
  const { t, h } = S
  const cfg = sim.conditions.configId
  const phases: DescentPhase[] = []
  let deployed: RecoveryDevice[] = []
  const resolved = resolveDevices(design, sim, groups)
  groups.forEach((grp, i) => {
    const added = resolved[i]
    deployed = [...deployed, ...added]
    const { beta, idx } = betaSamples(ctx, grp.t0, grp.t1, windE, windN)
    const m0 = mass ? interp(grp.t0, t, mass) : null
    const cda = deployed.map(cdAreaM2)
    const phase: DescentPhase = {
      index: i,
      deviceIds: deployed.map((d) => d.componentId),
      deviceNames: deployed.map((d) => d.name),
      opened: added.map((d) => d.name),
      trigger: added.length ? deployFor(added[0], cfg) : null,
      betaM2Kg: beta.length >= 3 ? median(beta) : null,
      betaDesignM2Kg: m0 && cda.every((x) => x !== null) ? (cda as number[]).reduce((p, q) => p + q, 0) / m0 : null,
      startTimeS: grp.t0,
      endTimeS: grp.t1,
      startAltitudeM: interp(grp.t0, t, h),
      endAltitudeM: interp(grp.t1, t, h),
      referenceAltitudeM: idx.length ? median(idx.map((j) => h[j])) : null,
      referenceDensity: idx.length ? median(idx.map((j) => ctx.rho[j])) : null,
      samples: beta.length,
      source: 'sim',
    }
    if (phase.betaM2Kg === null) {
      a.issues.push({
        severity: 'info',
        field: where,
        message: `Too few samples to measure drag in descent phase ${i + 1}; using the chute size and Cd instead.`,
      })
    }
    phases.push(phase)
  })

  // Devices that should have opened on this flight but never did.
  const outIds = new Set(deployed.map((d) => d.componentId))
  for (const dev of design.recoveryDevices) {
    const ds = deployFor(dev, cfg)
    if (dev.stageIndex !== 0 || ds.event === 'never' || outIds.has(dev.componentId)) continue
    let msg = `'${dev.name}' never deployed in this simulation.`
    if (ds.event === 'altitude' && ds.altitudeM && a.apogeeM !== null && ds.altitudeM >= a.apogeeM) {
      msg +=
        ` Apogee (${Math.round(a.apogeeM * FT_PER_M)} ft) is below its deploy altitude (${Math.round(ds.altitudeM * FT_PER_M)} ft), ` +
        'and OpenRocket only deploys on the way down through that altitude. Check what your altimeter does when apogee is below the main altitude.'
    }
    a.issues.push({ severity: 'warning', field: where, message: msg })
  }
  return phases
}

/**
 * Weathercocking calibration: apogee offset and apogee velocity, measured along the wind axis.
 *
 * With the sim's mean wind blowing FROM θ, the upwind unit vector is u = (sin θ, cos θ),
 * and c = (cos θ, −sin θ) points to the right when facing into the wind. Then
 *
 *     upwind offset    d = P_apogee · u      k = d / V_wind   [m per m/s]
 *     crosswind offset   = P_apogee · c
 *
 * and the same projections give the horizontal velocity at apogee, which carries the
 * rocket further upwind for a few seconds after deployment.
 */
function calibrate(
  a: SimAnalysis,
  profile: WindProfile | null,
  t: Float64Array,
  vE: number[],
  vN: number[],
  tApogee: number,
  where: string,
): WeathercockCalibration | null {
  if (!profile) {
    a.issues.push({ severity: 'warning', field: where, message: "No wind information in the simulation; can't calibrate weathercocking." })
    return null
  }
  const [wE, wN] = profile.meanAlong(a.ascentAltitudeM, a.ascentTimeS)
  const [speed, fromDeg] = windFromVector(wE, wN)
  if (speed < MIN_WIND_MS) {
    a.issues.push({
      severity: 'warning',
      field: where,
      message: "This simulation has no wind, so weathercocking can't be calibrated from it. Save a sim with wind (e.g. 10 mph).",
    })
    return null
  }
  const th = deg2rad(fromDeg)
  const up = [Math.sin(th), Math.cos(th)]
  const right = [Math.cos(th), -Math.sin(th)]
  const ve = interp(tApogee, t, vE)
  const vn = interp(tApogee, t, vN)
  const pe = a.apogeeEastM
  const pn = a.apogeeNorthM
  return {
    windSpeedMs: speed,
    windFromDeg: fromDeg,
    upwindOffsetM: pe * up[0] + pn * up[1],
    crosswindOffsetM: pe * right[0] + pn * right[1],
    upwindVelocityMs: ve * up[0] + vn * up[1],
    crosswindVelocityMs: ve * right[0] + vn * right[1],
  }
}

// ---------------------------------------------------------------------------
// Fallback when there's no usable simulation
// ---------------------------------------------------------------------------

/**
 * Weight under the chutes from OpenRocket's summary alone (no time series saved).
 *
 * Under canopy OpenRocket's drag is Σ(Cd·A) of what's open, so at a steady touchdown
 *
 *     m·g = ½·ρ·v_z²·Σ(Cd·A)   ⇒   m = ρ·v_z²·Σ(Cd·A) / (2g)
 *
 * where v_z = √(v_hit² − W²): the reported ground-hit speed includes drifting with the
 * surface wind W. Every device that opened on the way down counts (an altitude deploy at
 * or above apogee never opens). null when a size or Cd is missing.
 */
export function massFromGroundHit(design: RocketDesign, sim: Simulation, a: SimAnalysis, profile: WindProfile | null): number | null {
  const vHit = a.groundHitVelocityMs
  if (!vHit || vHit <= 0) return null
  const cfg = sim.conditions.configId
  const open = design.recoveryDevices.filter((d) => {
    const ds = deployFor(d, cfg)
    if (d.stageIndex !== 0 || ds.event === 'never') return false
    return !(ds.event === 'altitude' && a.apogeeM !== null && (ds.altitudeM ?? 0) >= a.apogeeM)
  })
  const cda = open.map(cdAreaM2)
  if (!open.length || cda.some((x) => x === null)) return null
  const w = profile ? profile.speedDirectionAt(0)[0] : 0
  const vz = vHit > w ? Math.sqrt(vHit * vHit - w * w) : vHit
  const [tK, pPa] = isaAtElevation(a.launchAltitudeM)
  const rho = pPa / (R_AIR * tK)
  return (rho * vz * vz * (cda as number[]).reduce((x, y) => x + y, 0)) / (2 * G0)
}

/**
 * Descent phases from chute size, Cd and mass alone (Source 'estimate').
 *
 * β = Σ(Cd·A)/m for the devices out in each phase. Devices deploying at apogee or on
 * motor ejection open first, then altitude-triggered ones from highest to lowest.
 */
export function estimateDescentPhases(
  design: RocketDesign,
  configId: string | null,
  descentMassKg: number | null,
  apogeeM: number | null = null,
): [DescentPhase[], Issue[]] {
  const issues: Issue[] = []
  if (!descentMassKg || descentMassKg <= 0) {
    issues.push({ severity: 'error', field: 'rocket.descent_mass', message: 'Descent mass is needed to estimate descent rates; enter it by hand.' })
    return [[], issues]
  }
  const ds = (d: RecoveryDevice) => deployFor(d, configId)
  const devices = design.recoveryDevices.filter((d) => d.stageIndex === 0 && ds(d).event !== 'never')
  const first = devices.filter((d) => ds(d).event !== 'altitude')
  let later = devices.filter((d) => ds(d).event === 'altitude').sort((x, y) => -(ds(x).altitudeM ?? 0) - -(ds(y).altitudeM ?? 0))
  if (apogeeM !== null) {
    const skipped = later.filter((d) => (ds(d).altitudeM ?? 0) >= apogeeM)
    for (const d of skipped) {
      issues.push({ severity: 'warning', field: `recovery[${d.name}]`, message: 'Deploy altitude is above apogee, so OpenRocket would never open it.' })
    }
    later = later.filter((d) => !skipped.includes(d))
  }
  const groups: RecoveryDevice[][] = [...(first.length ? [first] : []), ...later.map((d) => [d])]
  if (!groups.length) {
    issues.push({ severity: 'error', field: 'rocket.recovery', message: 'No recovery device deploys on this flight.' })
    return [[], issues]
  }
  const phases: DescentPhase[] = []
  let deployed: RecoveryDevice[] = []
  for (const [i, added] of groups.entries()) {
    deployed = [...deployed, ...added]
    const cda = deployed.map(cdAreaM2)
    if (cda.some((x) => x === null)) {
      const missing = deployed.filter((_, j) => cda[j] === null).map((d) => d.name)
      issues.push({ severity: 'error', field: 'rocket.recovery', message: `Can't estimate drag for ${missing.join(', ')}: size or Cd missing.` })
      return [[], issues]
    }
    phases.push({
      index: i,
      deviceIds: deployed.map((d) => d.componentId),
      deviceNames: deployed.map((d) => d.name),
      opened: added.map((d) => d.name),
      trigger: ds(added[0]),
      betaM2Kg: null,
      betaDesignM2Kg: (cda as number[]).reduce((p, q) => p + q, 0) / descentMassKg,
      startTimeS: null,
      endTimeS: null,
      startAltitudeM: null,
      endAltitudeM: null,
      referenceAltitudeM: null,
      referenceDensity: null,
      samples: 0,
      source: 'estimate',
    })
  }
  issues.push({
    severity: 'info',
    field: 'descent',
    message: 'Descent rates are ESTIMATES from chute size, Cd and mass. Re-run and save the sim in OpenRocket for measured rates.',
  })
  return [phases, issues]
}
