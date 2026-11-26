/**
 * Model vs. OpenRocket on a saved simulation.
 *
 * Rerun the planning model under the sim's own conditions (its wind, launch altitude,
 * atmosphere and gravity), then measure how far our predicted landing point is from the
 * point where OpenRocket's simulated rocket hit the ground. The weathercocking calibration
 * comes from the same sim, so apogee matches by construction. This test checks the descent
 * physics, which is where the drift comes from.
 */

import { Atmosphere } from '../lib/atmosphere'
import { WindProfile } from '../lib/wind'
import { analyzeSimulation } from '../ork/flightdata'
import type { RocketDesign, Simulation } from '../ork/models'
import { predict } from './predict'

/** 50 ft, the tolerance from the spec. */
export const TARGET_MISS_M = 15.24

export interface ValidationRow {
  rocket: string
  simulation: string
  apogeeM: number
  openrocketEastM: number
  openrocketNorthM: number
  fullEastM: number
  fullNorthM: number
  layerEastM: number
  layerNorthM: number
  openrocketDescentS: number
  fullDescentS: number
  fullMissM: number
  layerMissM: number
}

export function simulationAtmosphere(sim: Simulation): Atmosphere {
  const c = sim.conditions
  if (c.atmosphereModel === 'extendedisa') {
    return new Atmosphere({ siteElevationM: c.launchAltitudeM ?? 0, surfaceTemperatureK: c.baseTemperatureK, surfacePressurePa: c.basePressurePa })
  }
  return new Atmosphere({ siteElevationM: c.launchAltitudeM ?? 0 })
}

/** null when the sim has no descent data to compare against. */
export function compareWithOpenRocket(design: RocketDesign, sim: Simulation): ValidationRow | null {
  const a = analyzeSimulation(design, sim)
  if (!a.descentPhases.length || a.landingEastM === null || a.landingNorthM === null || !a.windProfile) return null
  const p = predict(design, a, WindProfile.fromData(a.windProfile), simulationAtmosphere(sim), { gravity: a.gravityMs2 })
  const orE = a.landingEastM
  const orN = a.landingNorthM
  return {
    rocket: design.name,
    simulation: sim.name,
    apogeeM: a.apogeeM ?? 0,
    openrocketEastM: orE,
    openrocketNorthM: orN,
    fullEastM: p.full.landingEastM,
    fullNorthM: p.full.landingNorthM,
    layerEastM: p.layer.landingEastM,
    layerNorthM: p.layer.landingNorthM,
    openrocketDescentS: a.descentTimeS ?? NaN,
    fullDescentS: p.full.descentTimeS,
    fullMissM: Math.hypot(p.full.landingEastM - orE, p.full.landingNorthM - orN),
    layerMissM: Math.hypot(p.layer.landingEastM - orE, p.layer.landingNorthM - orN),
  }
}
