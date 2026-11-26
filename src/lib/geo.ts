/**
 * Geodesy and direction conventions.
 *
 * Local frame: a flat east/north plane tangent to the WGS-84 ellipsoid at the pad.
 *
 *     north = M(φ0) · (φ − φ0)
 *     east  = N(φ0) · cos(φ0) · (λ − λ0)          (angles in radians)
 *
 *     M = a(1 − e²) / (1 − e² sin²φ0)^(3/2)       meridional radius of curvature
 *     N = a / √(1 − e² sin²φ0)                    prime-vertical radius of curvature
 *
 * Over the few miles a rocket can drift this is accurate to centimetres.
 *
 * Wind convention: meteorological, the same as NWS, Open-Meteo and OpenRocket 24.12.
 * The direction θ is where the wind blows FROM, in degrees clockwise from true north.
 * The air's velocity vector (where it blows TO) is
 *
 *     W_east  = −V · sin θ
 *     W_north = −V · cos θ
 *
 * So a north wind (θ = 0) blows toward the south: W = (0, −V).
 */

import { deg2rad, mod, rad2deg } from './num'

export const WGS84_A = 6378137 // semi-major axis [m]
export const WGS84_F = 1 / 298.257223563 // flattening
export const WGS84_E2 = WGS84_F * (2 - WGS84_F) // first eccentricity squared

export type Vec2 = [number, number]

export interface LatLon {
  lat: number
  lon: number
}

/** (M, N) in metres at the given latitude. */
export function radiiOfCurvature(latDeg: number): [number, number] {
  const s2 = Math.sin(deg2rad(latDeg)) ** 2
  const w = 1 - WGS84_E2 * s2
  return [(WGS84_A * (1 - WGS84_E2)) / w ** 1.5, WGS84_A / Math.sqrt(w)]
}

/** Converts between lat/lon and metres east/north of an origin (the pad). */
export class LocalFrame {
  private readonly m: number
  private readonly nCos: number

  constructor(
    readonly lat0Deg: number,
    readonly lon0Deg: number,
  ) {
    const [m, n] = radiiOfCurvature(lat0Deg)
    this.m = m
    this.nCos = n * Math.cos(deg2rad(lat0Deg))
  }

  /** (east, north) in metres. */
  toLocal(latDeg: number, lonDeg: number): Vec2 {
    return [this.nCos * deg2rad(lonDeg - this.lon0Deg), this.m * deg2rad(latDeg - this.lat0Deg)]
  }

  /** [lat, lon] in degrees. */
  toLatLon(eastM: number, northM: number): Vec2 {
    return [this.lat0Deg + rad2deg(northM / this.m), this.lon0Deg + rad2deg(eastM / this.nCos)]
  }
}

/** Air velocity (east, north) for a wind of `speedMs` blowing FROM `fromDeg`. */
export function windVector(speedMs: number, fromDeg: number): Vec2 {
  const t = deg2rad(fromDeg)
  return [-speedMs * Math.sin(t), -speedMs * Math.cos(t)]
}

/** Inverse of windVector: (speed, FROM-direction in degrees). */
export function windFromVector(eastMs: number, northMs: number): Vec2 {
  return [Math.hypot(eastMs, northMs), mod(rad2deg(Math.atan2(-eastMs, -northMs)), 360)]
}

/** Compass bearing of a displacement (0 = north, 90 = east). */
export function bearingDeg(eastM: number, northM: number): number {
  return mod(rad2deg(Math.atan2(eastM, northM)), 360)
}

/** Unit vector (east, north) pointing along a compass bearing. */
export function bearingUnit(bearing: number): Vec2 {
  const t = deg2rad(bearing)
  return [Math.sin(t), Math.cos(t)]
}

/** Smallest absolute difference between two compass directions, 0-180 degrees. */
export function angleBetweenDeg(aDeg: number, bDeg: number): number {
  const d = mod(aDeg - bDeg, 360)
  return Math.min(d, 360 - d)
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW']

/** 16-point compass name, e.g. 337.5 → 'NNW'. */
export function compassPoint(deg: number): string {
  return POINTS[Math.floor(mod(deg, 360) / 22.5 + 0.5) % 16]
}

/**
 * Convert a compass (magnetic) bearing to true north. Declination is positive east
 * and negative west. Northern Vermont is about −14° (14° W), so a compass reading of
 * 300° is about 286° true.
 */
export function magneticToTrue(magneticDeg: number, declinationDeg: number): number {
  return mod(magneticDeg + declinationDeg, 360)
}

/** Great-circle distance in metres (haversine on a sphere of the mean Earth radius). */
export function haversineM(a: LatLon, b: LatLon): number {
  const r = 6371008.8
  const dLat = deg2rad(b.lat - a.lat)
  const dLon = deg2rad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(deg2rad(a.lat)) * Math.cos(deg2rad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * r * Math.asin(Math.min(1, Math.sqrt(h)))
}
