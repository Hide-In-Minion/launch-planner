/**
 * Air density vs. height: the International Standard Atmosphere (ISA) troposphere,
 * anchored at the launch site's elevation and, optionally, the forecast surface
 * temperature and pressure.
 *
 * Troposphere equations (valid to 11 km, far above any waiver we care about):
 *
 *     T(h)   = T_s − L·h                       temperature [K]
 *     p(h)   = p_s · (T(h)/T_s)^(g0/(R·L))     pressure [Pa]: hydrostatic balance + ideal gas
 *     ρ(h)   = p(h) / (R·T(h))                 density [kg/m³]: ideal-gas law
 *
 *     h   height above the site (AGL) [m]
 *     L   lapse rate = 0.0065 K/m
 *     R   specific gas constant of dry air = 287.05287 J/(kg·K)
 *     g0  standard gravity = 9.80665 m/s², so g0/(R·L) = 5.2559
 *
 * T_s and p_s are the surface values. When they aren't given we use ISA at the
 * site elevation z (MSL):  T_s = 288.15 − L·z,  p_s = 101325 · (T_s/288.15)^5.2559.
 *
 * Density matters for descent: a parachute's terminal speed v = √(2mg/(ρ·Cd·A))
 * is about 5 % faster at 1 km up than at the ground.
 */

export const G0 = 9.80665 // standard gravity [m/s²]
export const R_AIR = 287.05287 // specific gas constant of dry air [J/(kg·K)]
export const LAPSE = 0.0065 // ISA tropospheric lapse rate [K/m]
export const T0_ISA = 288.15 // ISA sea-level temperature [K]
export const P0_ISA = 101325 // ISA sea-level pressure [Pa]
export const EXPONENT = G0 / (R_AIR * LAPSE) // = 5.2559

/** Anything that can give air density at a height above the pad. */
export interface DensityModel {
  density(hAglM: number): number
}

/** (T [K], p [Pa]) of the standard atmosphere at an elevation above mean sea level. */
export function isaAtElevation(zMslM: number): [number, number] {
  const t = T0_ISA - LAPSE * zMslM
  return [t, P0_ISA * (t / T0_ISA) ** EXPONENT]
}

export interface AtmosphereSpec {
  siteElevationM?: number
  surfaceTemperatureK?: number | null
  surfacePressurePa?: number | null
}

/** ISA troposphere anchored at the site. Heights passed in are AGL. */
export class Atmosphere implements DensityModel {
  readonly siteElevationM: number
  readonly tSurface: number
  readonly pSurface: number

  constructor(spec: AtmosphereSpec = {}) {
    this.siteElevationM = spec.siteElevationM ?? 0
    const [t, p] = isaAtElevation(this.siteElevationM)
    this.tSurface = spec.surfaceTemperatureK ?? t
    this.pSurface = spec.surfacePressurePa ?? p
  }

  temperature(hAglM: number): number {
    return this.tSurface - LAPSE * hAglM
  }

  pressure(hAglM: number): number {
    return this.pSurface * (this.temperature(hAglM) / this.tSurface) ** EXPONENT
  }

  density(hAglM: number): number {
    const t = this.temperature(hAglM)
    return (this.pSurface * (t / this.tSurface) ** EXPONENT) / (R_AIR * t)
  }

  spec(): AtmosphereSpec {
    return { siteElevationM: this.siteElevationM, surfaceTemperatureK: this.tSurface, surfacePressurePa: this.pSurface }
  }
}

/** The same density at every height. Used to check the model against hand calculations. */
export class ConstantDensity implements DensityModel {
  constructor(readonly rho = 1.225) {}
  density(): number {
    return this.rho
  }
}
