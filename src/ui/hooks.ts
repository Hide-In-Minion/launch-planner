/** Hooks shared by the pages: settings that persist in IndexedDB, and parsed designs. */

import { useCallback, useEffect, useRef, useState } from 'react'
import { getSetting, putSetting, type VersionRow } from '../library/db'
import { applyFills, manualDesign } from '../library/manual'
import type { RocketDesign } from '../ork/models'
import { parseOrkBytes } from '../ork/parser'
import { db } from './appdb'

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** useState that survives reloads (stored in the settings table). New fields fall back to their defaults. */
export function usePersistent<T>(key: string, fallback: T): [T, (v: T | ((prev: T) => T)) => void, boolean] {
  const [state, setState] = useState<T>(fallback)
  const [loaded, setLoaded] = useState(false)
  const current = useRef(state)
  useEffect(() => {
    let alive = true
    getSetting<unknown>(db, key, undefined).then((stored) => {
      if (!alive) return
      const value = (stored === undefined ? fallback : isPlainObject(fallback) && isPlainObject(stored) ? { ...fallback, ...stored } : stored) as T
      current.current = value
      setState(value)
      setLoaded(true)
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  const set = useCallback(
    (v: T | ((prev: T) => T)) => {
      const next = typeof v === 'function' ? (v as (p: T) => T)(current.current) : v
      current.current = next
      setState(next)
      void putSetting(db, key, next)
    },
    [key],
  )
  return [state, set, loaded]
}

const designCache = new Map<string, Promise<RocketDesign>>()

export const designKey = (v: VersionRow): string => `${v.id}:${JSON.stringify(v.manual?.fills ?? {})}:${v.source === 'manual' ? JSON.stringify(v.manual?.rocket ?? null) : ''}`

export function designForVersion(v: VersionRow): Promise<RocketDesign> {
  const key = designKey(v)
  let p = designCache.get(key)
  if (!p) {
    p = v.source === 'manual' ? Promise.resolve(manualDesign(v.manual.rocket!)) : parseOrkBytes(new Uint8Array(v.orkData!), v.filename).then((d) => applyFills(d, v.manual.fills))
    designCache.set(key, p)
    p.catch(() => designCache.delete(key))
  }
  return p
}

export interface DesignState {
  design: RocketDesign | null
  error: string | null
  loading: boolean
}

/** The parsed design of a library version (cached per version and fill-ins). */
export function useDesign(v: VersionRow | null | undefined): DesignState {
  const key = v ? designKey(v) : ''
  const [state, setState] = useState<{ key: string; design: RocketDesign | null; error: string | null }>({ key: '', design: null, error: null })
  useEffect(() => {
    if (!v) return
    let alive = true
    designForVersion(v).then(
      (design) => alive && setState({ key, design, error: null }),
      (e) => alive && setState({ key, design: null, error: e instanceof Error ? e.message : String(e) }),
    )
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  if (!v) return { design: null, error: null, loading: false }
  return state.key === key ? { design: state.design, error: state.error, loading: false } : { design: null, error: null, loading: true }
}

/** The current time, updated every `intervalMs` so hour-based choices move on by themselves. */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
