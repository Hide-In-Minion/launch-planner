/**
 * Cache for weather API responses.
 *
 * Every successful fetch is saved with its timestamp (in IndexedDB in the app). Within
 * the freshness window (default 15 min) the saved copy is reused, so the APIs aren't
 * hammered. If the network is down (no cell signal at the field), the last saved copy is
 * returned and marked stale, and the UI shows how old it is. A forecast fetched at home
 * still works at the pad.
 *
 * Browsers send their own User-Agent (a page can't set one), and nothing personal is sent:
 * only the pad's coordinates go to NWS and Open-Meteo.
 */

/** A weather source couldn't be reached and nothing usable was cached. User-facing message. */
export class WeatherError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WeatherError'
  }
}

export interface CachedResponse {
  url: string
  fetchedAt: number
  data: unknown
}

export interface ResponseStore {
  get(url: string): Promise<CachedResponse | undefined>
  put(entry: CachedResponse): Promise<void>
}

export class MemoryResponseStore implements ResponseStore {
  readonly map = new Map<string, CachedResponse>()
  async get(url: string) {
    return this.map.get(url)
  }
  async put(entry: CachedResponse) {
    this.map.set(entry.url, entry)
  }
}

export interface Fetched<T = unknown> {
  data: T
  /** Unix ms of the original download. */
  fetchedAt: number
  fromCache: boolean
  /** true when the network failed (or we're offline) and an older copy was used. */
  stale: boolean
  url: string
}

export type FetchLike = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
}>

export interface CacheOptions {
  ttlMs?: number
  timeoutMs?: number
  fetchImpl?: FetchLike
  now?: () => number
}

export class WeatherCache {
  ttlMs: number
  readonly timeoutMs: number
  readonly fetchImpl: FetchLike
  readonly now: () => number

  constructor(
    readonly store: ResponseStore,
    opts: CacheOptions = {},
  ) {
    this.ttlMs = opts.ttlMs ?? 15 * 60 * 1000
    this.timeoutMs = opts.timeoutMs ?? 20000
    this.fetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init))
    this.now = opts.now ?? (() => Date.now())
  }

  async getJson<T = unknown>(url: string, opts: { accept?: string; offline?: boolean } = {}): Promise<Fetched<T>> {
    const cached = await this.store.get(url).catch(() => undefined)
    const now = this.now()
    if (cached) {
      const age = now - cached.fetchedAt
      if (opts.offline || age < this.ttlMs) {
        return { data: cached.data as T, fetchedAt: cached.fetchedAt, fromCache: true, stale: age >= this.ttlMs, url }
      }
    }
    if (opts.offline) throw new WeatherError(`Offline and no saved copy of ${url}.`)
    let data: unknown
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined
      const timer = controller ? setTimeout(() => controller.abort(), this.timeoutMs) : undefined
      try {
        const resp = await this.fetchImpl(url, { headers: { Accept: opts.accept ?? 'application/geo+json' }, signal: controller?.signal })
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        data = await resp.json()
      } finally {
        if (timer) clearTimeout(timer)
      }
    } catch (err) {
      if (cached) return { data: cached.data as T, fetchedAt: cached.fetchedAt, fromCache: true, stale: true, url }
      const host = url.split('/')[2] ?? url
      throw new WeatherError(`Couldn't reach ${host}: ${err instanceof Error ? err.message : String(err)}`)
    }
    await this.store.put({ url, fetchedAt: now, data }).catch(() => undefined)
    return { data: data as T, fetchedAt: now, fromCache: false, stale: false, url }
  }
}
