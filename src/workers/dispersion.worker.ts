/// <reference lib="webworker" />
/** Runs Monte Carlo jobs off the main thread so the page stays responsive. */

import { computeDispersion, type DispersionJob } from '../model/dispersion'

export interface WorkerRequest {
  id: number
  job: DispersionJob
}

export type WorkerResponse =
  | { id: number; type: 'progress'; done: number; total: number }
  | { id: number; type: 'result'; outcomes: ReturnType<typeof computeDispersion> }
  | { id: number; type: 'error'; message: string }

const ctx = self as unknown as DedicatedWorkerGlobalScope

ctx.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const { id, job } = ev.data
  try {
    let last = 0
    const outcomes = computeDispersion(job, (done, total) => {
      const t = Date.now()
      if (t - last > 100 || done === total) {
        last = t
        ctx.postMessage({ id, type: 'progress', done, total } satisfies WorkerResponse)
      }
    })
    const transfer = outcomes.flatMap((o) => [o.result.east.buffer, o.result.north.buffer, o.result.descentTimeS.buffer])
    ctx.postMessage({ id, type: 'result', outcomes } satisfies WorkerResponse, transfer)
  } catch (err) {
    ctx.postMessage({ id, type: 'error', message: err instanceof Error ? err.message : String(err) } satisfies WorkerResponse)
  }
}
