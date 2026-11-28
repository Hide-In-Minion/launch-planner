/**
 * Promise wrapper around the Monte Carlo worker. Each runner owns one worker, so a newer
 * job can cancel an older one (by restarting the worker) without disturbing other runners.
 * Falls back to running on the main thread where workers aren't available (tests).
 */

import { computeDispersion, type Dispersion, type DispersionJob } from '../model/dispersion'
import type { WorkerRequest, WorkerResponse } from './dispersion.worker'

export class CancelledError extends Error {
  constructor() {
    super('cancelled')
    this.name = 'CancelledError'
  }
}

type Pending = { resolve: (d: Dispersion[]) => void; reject: (e: Error) => void; onProgress?: (done: number, total: number) => void }

export class DispersionRunner {
  private worker: Worker | null = null
  private nextId = 1
  private readonly pending = new Map<number, Pending>()

  private getWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null
    if (!this.worker) {
      const w = new Worker(new URL('./dispersion.worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data
        const job = this.pending.get(msg.id)
        if (!job) return
        if (msg.type === 'progress') job.onProgress?.(msg.done, msg.total)
        else {
          this.pending.delete(msg.id)
          if (msg.type === 'result') job.resolve(msg.outcomes)
          else job.reject(new Error(msg.message))
        }
      }
      w.onerror = (ev) => {
        for (const job of this.pending.values()) job.reject(new Error(ev.message || 'Monte Carlo worker failed'))
        this.pending.clear()
        w.terminate()
        if (this.worker === w) this.worker = null
      }
      this.worker = w
    }
    return this.worker
  }

  run(job: DispersionJob, onProgress?: (done: number, total: number) => void): Promise<Dispersion[]> {
    const w = this.getWorker()
    if (!w) {
      return new Promise((resolve, reject) => {
        try {
          resolve(computeDispersion(job, onProgress))
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)))
        }
      })
    }
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress })
      w.postMessage({ id, job } satisfies WorkerRequest)
    })
  }

  /** Stop whatever is running; its promise rejects with CancelledError. */
  cancel(): void {
    if (this.worker && this.pending.size) {
      this.worker.terminate()
      this.worker = null
    }
    for (const job of this.pending.values()) job.reject(new CancelledError())
    this.pending.clear()
  }
}

const shared = new DispersionRunner()

export const runDispersion = (job: DispersionJob, onProgress?: (done: number, total: number) => void): Promise<Dispersion[]> => shared.run(job, onProgress)
