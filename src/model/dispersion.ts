/**
 * Monte Carlo plus the hazard check of its landing area, as one job. The Web Worker runs
 * this off the main thread; tests and browsers without workers call it directly.
 */

import { ellipseHazards, type EllipseHazard } from '../sites/hazards'
import type { Pad, Site } from '../sites/site'
import { runMonteCarlo, type MonteCarloInput, type MonteCarloResult } from './montecarlo'

export interface DispersionJob {
  inputs: MonteCarloInput[]
  site?: Site | null
  pad?: Pad | null
}

export interface Dispersion {
  result: MonteCarloResult
  /** null when no site was given. */
  hazards: EllipseHazard[] | null
}

export function computeDispersion(job: DispersionJob, onProgress?: (done: number, total: number) => void): Dispersion[] {
  const total = job.inputs.reduce((s, i) => s + (i.runs ?? 1000), 0)
  let before = 0
  return job.inputs.map((input) => {
    const result = runMonteCarlo(input, (done) => onProgress?.(before + done, total))
    before += result.runs
    const hazards =
      job.site && job.pad ? ellipseHazards(job.site, job.pad, result.ellipse, { east: result.east, north: result.north }) : null
    return { result, hazards }
  })
}
