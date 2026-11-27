/**
 * Promise wrapper around the Monte Carlo worker. One worker is shared; a new job replaces
 * nothing (jobs queue in the worker in order). Falls back to running on the main thread
 * where workers aren't available.
 */

import { computeDispersion, type Dispersion, type DispersionJob } from '../model/dispersion'
import type { WorkerRequest, WorkerResponse } from './dispersion.worker'

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, { resolve: (d: Dispersion[]) => void; reject: (e: Error) => void; onProgress?: (done: number, total: number) => void }>()

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null
  if (!worker) {
    worker = new Worker(new URL('./dispersion.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data
      const job = pending.get(msg.id)
      if (!job) return
      if (msg.type === 'progress') job.onProgress?.(msg.done, msg.total)
      else {
        pending.delete(msg.id)
        if (msg.type === 'result') job.resolve(msg.outcomes)
        else job.reject(new Error(msg.message))
      }
    }
    worker.onerror = (ev) => {
      for (const job of pending.values()) job.reject(new Error(ev.message || 'Monte Carlo worker failed'))
      pending.clear()
      worker?.terminate()
      worker = null
    }
  }
  return worker
}

export function runDispersion(job: DispersionJob, onProgress?: (done: number, total: number) => void): Promise<Dispersion[]> {
  const w = getWorker()
  if (!w) {
    return new Promise((resolve, reject) => {
      try {
        resolve(computeDispersion(job, onProgress))
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    })
  }
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress })
    w.postMessage({ id, job } satisfies WorkerRequest)
  })
}
