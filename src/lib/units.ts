/**
 * Unit conversions.
 *
 * Rule for the whole code base: everything inside the model is SI (m, s, kg, m/s,
 * Pa, K). Imperial units (ft, mph, ft/s, lb, °F) appear only at the edges: the UI
 * and the PDF report. Variable names carry their unit as a suffix (`apogeeM`,
 * `windMs`, `delayS`) so a mix-up is visible in the code.
 */

export const M_PER_FT = 0.3048 // exact (international foot)
export const FT_PER_M = 1 / M_PER_FT
export const MS_PER_MPH = 0.44704 // exact: 1 mi = 1609.344 m, 1 h = 3600 s
export const MPH_PER_MS = 1 / MS_PER_MPH
export const MS_PER_KMH = 1 / 3.6
export const MS_PER_KNOT = 1852 / 3600 // exact: 1 nmi = 1852 m
export const M_PER_IN = 0.0254 // exact
export const M_PER_MILE = 1609.344 // exact
export const KG_PER_LB = 0.45359237 // exact
export const KG_PER_OZ = KG_PER_LB / 16

export const ftToM = (x: number): number => x * M_PER_FT
export const mToFt = (x: number): number => x * FT_PER_M
export const mphToMs = (x: number): number => x * MS_PER_MPH
export const msToMph = (x: number): number => x * MPH_PER_MS
export const fpsToMs = (x: number): number => x * M_PER_FT
export const msToFps = (x: number): number => x * FT_PER_M
export const kmhToMs = (x: number): number => x * MS_PER_KMH
export const knotsToMs = (x: number): number => x * MS_PER_KNOT
export const inToM = (x: number): number => x * M_PER_IN
export const mToIn = (x: number): number => x / M_PER_IN
export const milesToM = (x: number): number => x * M_PER_MILE
export const mToMiles = (x: number): number => x / M_PER_MILE
export const lbToKg = (x: number): number => x * KG_PER_LB
export const kgToLb = (x: number): number => x / KG_PER_LB
export const ozToKg = (x: number): number => x * KG_PER_OZ
export const kgToOz = (x: number): number => x / KG_PER_OZ
export const cToK = (x: number): number => x + 273.15
export const kToC = (x: number): number => x - 273.15
export const fToC = (x: number): number => ((x - 32) * 5) / 9
export const cToF = (x: number): number => (x * 9) / 5 + 32
export const kToF = (x: number): number => cToF(kToC(x))
export const fToK = (x: number): number => cToK(fToC(x))
export const hpaToPa = (x: number): number => x * 100
export const paToInHg = (x: number): number => x / 3386.389

/**
 * Convert a sensitivity in metres per (m/s) of wind into feet per mph of wind.
 * Used for the weathercocking gain: 1 m/(m/s) = 3.2808 ft / 2.2369 mph = 1.4667 ft/mph.
 */
export const mPerMsToFtPerMph = (k: number): number => (k * FT_PER_M) / MPH_PER_MS
export const ftPerMphToMPerMs = (k: number): number => (k * MPH_PER_MS) / FT_PER_M
