/**
 * Monte Carlo for one or more hours, as one job. The Web Worker runs this off the main
 * thread; tests and browsers without workers call it directly.
 */

import { runMonteCarlo, type MonteCarloInput, type MonteCarloResult } from './montecarlo'

export interface DispersionJob {
  inputs: MonteCarloInput[]
}

export interface Dispersion {
  result: MonteCarloResult
}

export function computeDispersion(job: DispersionJob, onProgress?: (done: number, total: number) => void): Dispersion[] {
  const total = job.inputs.reduce((s, i) => s + (i.runs ?? 1000), 0)
  let before = 0
  return job.inputs.map((input) => {
    const result = runMonteCarlo(input, (done) => onProgress?.(before + done, total))
    before += result.runs
    return { result }
  })
}
