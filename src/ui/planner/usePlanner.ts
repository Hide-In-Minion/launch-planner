/** All the state behind the Planner page: choices, weather, predictions, Monte Carlo. */

import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { defaultThresholds, sanitizeThresholds, type Thresholds } from '../../checks/checks'
import { magneticToTrue } from '../../lib/geo'
import { fToC, ftToM, mphToMs } from '../../lib/units'
import { DexieResponseStore, type SiteRow, type VersionRow } from '../../library/db'
import { listRockets, selection as buildSelection, versionsOf } from '../../library/library'
import type { Dispersion } from '../../model/dispersion'
import { DEFAULT_RUNS, DEFAULT_SPREADS, HOURLY_RUNS, type Spreads } from '../../model/montecarlo'
import { configLabel, designConfig, simHasTimeSeries, type RocketDesign } from '../../ork/models'
import { dispersionInput, planWindow, withDispersion, type HourPlan, type RocketSelection } from '../../planner/planner'
import { sitePad, type Pad, type Rail } from '../../sites/site'
import { fetchConditions, WeatherCache, type ForecastBundle } from '../../weather'
import { manualConditions, type HourlyConditions } from '../../weather/conditions'
import { levelsFor } from '../../weather/openmeteo'
import { CancelledError, DispersionRunner } from '../../workers/dispersionClient'
import { db } from '../appdb'
import { dayKey, localHour } from '../format'
import { useDesign, usePersistent } from '../hooks'

export interface FieldWind {
  active: boolean
  windMph: number | null
  fromDeg: number | null
  /** Direction read off a compass (corrected with the site's declination). */
  magnetic: boolean
  gustMph: number | null
  temperatureF: number | null
  ceilingFt: number | null
  skyPct: number | null
  /** Blend the measurement into the forecast winds aloft (instead of constant with height). */
  blend: boolean
}

export interface PlannerPrefs {
  rocketId: number | null
  versionId: number | null
  /** 'sim:<name>' or 'manual'. */
  simKey: string | null
  siteId: string | null
  padName: string | null
  railName: string | null
  day: string | null
  hourMs: number | null
  daylightOnly: boolean
  runs: number
  hourlyRuns: number
  spreads: Spreads
  showCloud: boolean
  field: FieldWind
}

export const DEFAULT_FIELD: FieldWind = { active: false, windMph: null, fromDeg: null, magnetic: false, gustMph: null, temperatureF: null, ceilingFt: null, skyPct: null, blend: true }

export const DEFAULT_PREFS: PlannerPrefs = {
  rocketId: null,
  versionId: null,
  simKey: null,
  siteId: null,
  padName: null,
  railName: null,
  day: null,
  hourMs: null,
  daylightOnly: true,
  runs: DEFAULT_RUNS,
  hourlyRuns: HOURLY_RUNS,
  spreads: DEFAULT_SPREADS,
  showCloud: true,
  field: DEFAULT_FIELD,
}

const SEED = 20261127

export interface SimOption {
  key: string
  label: string
  group: string
  configId: string | null
  simName: string | null
}

export function simOptions(design: RocketDesign | null, version: VersionRow | null): SimOption[] {
  if (!design || !version) return []
  if (version.source === 'manual') return [{ key: 'manual', label: 'Values entered by hand', group: 'Manual', configId: 'manual', simName: null }]
  const out: SimOption[] = design.simulations.map((s) => {
    const cfg = designConfig(design, s.conditions.configId)
    const apo = s.summary?.maxAltitudeM
    const wind = s.conditions.windSpeedMs
    const bits = [apo ? `${Math.round(apo / 0.3048).toLocaleString('en-US')} ft` : null, wind !== null ? `${(wind / 0.44704).toFixed(0)} mph wind` : null, !simHasTimeSeries(s) ? 'no time series' : null]
      .filter(Boolean)
      .join(', ')
    return { key: `sim:${s.name}`, label: `${s.name}${bits ? ` (${bits})` : ''}`, group: cfg ? configLabel(cfg) : 'Unknown motor', configId: s.conditions.configId, simName: s.name }
  })
  if (version.manual.flight || !out.length) {
    const cfg = design.motorConfigs.find((c) => c.isDefault) ?? design.motorConfigs[0]
    out.push({ key: 'manual', label: version.manual.flight ? 'Flight values entered by hand' : 'Enter flight values on the Rockets page', group: 'Manual', configId: cfg?.configId ?? null, simName: null })
  }
  return out
}

function defaultSim(design: RocketDesign, options: SimOption[]): string | null {
  const def = design.motorConfigs.find((c) => c.isDefault)?.configId
  const withData = (o: SimOption) => {
    const s = design.simulations.find((x) => x.name === o.simName)
    return !!s && simHasTimeSeries(s)
  }
  return (options.find((o) => o.configId === def && withData(o)) ?? options.find(withData) ?? options[0])?.key ?? null
}

interface ForecastState {
  bundle: ForecastBundle | null
  loading: boolean
  error: string | null
}

interface McState {
  plan: HourPlan | null
  result: Dispersion | null
  progress: { done: number; total: number } | null
  error: string | null
}

export function usePlanner() {
  const [prefs, setPrefs, prefsLoaded] = usePersistent<PlannerPrefs>('planner', DEFAULT_PREFS)
  const [storedThresholds, setStoredThresholds] = usePersistent<Thresholds>('thresholds', defaultThresholds())
  const thresholds = useMemo(() => sanitizeThresholds(storedThresholds), [storedThresholds])
  const update = useCallback((patch: Partial<PlannerPrefs>) => setPrefs((p) => ({ ...p, ...patch })), [setPrefs])

  // --- rocket -----------------------------------------------------------------
  const rockets = useLiveQuery(() => listRockets(db), [], undefined)
  const rocket = rockets?.find((r) => r.id === prefs.rocketId) ?? rockets?.[0] ?? null
  const versions = useLiveQuery(() => (rocket ? versionsOf(db, rocket.id) : Promise.resolve([] as VersionRow[])), [rocket?.id], undefined)
  const version = versions?.find((v) => v.id === prefs.versionId) ?? versions?.[versions.length - 1] ?? null
  const { design, error: designError, loading: designLoading } = useDesign(version)
  const sims = useMemo(() => simOptions(design, version), [design, version])
  const simKey = sims.find((o) => o.key === prefs.simKey)?.key ?? (design ? defaultSim(design, sims) : null)
  const sim = sims.find((o) => o.key === simKey) ?? null

  const [sel, setSel] = useState<{ value: RocketSelection | null; error: string | null }>({ value: null, error: null })
  useEffect(() => {
    let alive = true
    if (!version || !design || !sim) {
      setSel({ value: null, error: null })
      return
    }
    buildSelection(db, version.id!, sim.configId, sim.simName, { design })
      .then((value) => alive && setSel({ value, error: null }))
      .catch((e) => alive && setSel({ value: null, error: e instanceof Error ? e.message : String(e) }))
    return () => {
      alive = false
    }
  }, [version, design, sim?.key, rocket?.tuning?.descentRateFactor, rocket?.tuning?.weathercockFactor]) // eslint-disable-line react-hooks/exhaustive-deps

  // --- site -------------------------------------------------------------------
  const sites = useLiveQuery(() => db.sites.toArray(), [], undefined)
  const site: SiteRow | null = sites?.find((s) => s.id === prefs.siteId) ?? sites?.[0] ?? null
  const pad: Pad | null = site && site.pads.length ? sitePad(site, prefs.padName) : null
  const rail: Rail | null = useMemo(() => {
    if (!site?.rails.length) return null
    const named = site.rails.find((r) => r.name === prefs.railName)
    if (named) return named
    const simRail = sel.value?.analysis.railLengthM
    if (!simRail) return site.rails[0]
    return [...site.rails].sort((a, b) => Math.abs(a.lengthM - simRail) - Math.abs(b.lengthM - simRail))[0]
  }, [site, prefs.railName, sel.value])

  // --- weather ----------------------------------------------------------------
  const cache = useMemo(() => new WeatherCache(new DexieResponseStore(db)), [])
  const [forecast, setForecast] = useState<ForecastState>({ bundle: null, loading: false, error: null })
  const apogeeM = sel.value?.analysis.apogeeM ?? 3048
  const levelsKey = site ? levelsFor(site.elevationM + apogeeM).join(',') : ''
  const fetchSeq = useRef(0)
  const refresh = useCallback(
    async (force = false) => {
      if (!site || !pad) return
      const seq = ++fetchSeq.current
      setForecast((f) => ({ ...f, loading: true, error: null }))
      try {
        const c = force ? new WeatherCache(new DexieResponseStore(db), { ttlMs: 0 }) : cache
        const bundle = await fetchConditions(c, pad.lat, pad.lon, site.elevationM, apogeeM)
        if (seq === fetchSeq.current) setForecast({ bundle, loading: false, error: null })
      } catch (e) {
        if (seq === fetchSeq.current) setForecast({ bundle: null, loading: false, error: e instanceof Error ? e.message : String(e) })
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [site?.id, site?.elevationM, pad?.lat, pad?.lon, levelsKey, cache],
  )
  useEffect(() => {
    void refresh(false)
  }, [refresh])

  // --- hours ------------------------------------------------------------------
  const tz = site?.timezone ?? 'America/New_York'
  const nowMs = Date.now()
  // Upcoming hours (from the start of the current hour), optionally daylight only (6 am to 8 pm at the site).
  const upcoming = useMemo(
    () =>
      (forecast.bundle?.hours ?? []).filter((h) => {
        if (h.timeMs < Math.floor(nowMs / 3600e3) * 3600e3) return false
        if (!prefs.daylightOnly) return true
        const lh = localHour(h.timeMs, tz)
        return lh >= 6 && lh <= 20
      }),
    [forecast.bundle, prefs.daylightOnly, tz], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const days = useMemo(() => [...new Set(upcoming.map((h) => dayKey(h.timeMs, tz)))], [upcoming, tz])
  const day = prefs.day && days.includes(prefs.day) ? prefs.day : (days[0] ?? null)
  const dayHours = useMemo(() => upcoming.filter((h) => dayKey(h.timeMs, tz) === day), [upcoming, day, tz])
  const field = prefs.field
  const thisHour = Math.floor(nowMs / 3600e3) * 3600e3
  const baseHours: HourlyConditions[] = useMemo(() => {
    if (dayHours.length) return dayHours
    if (field.active && field.windMph !== null && field.fromDeg !== null) return [manualConditions(thisHour, 0, 0)]
    return []
  }, [dayHours, field.active, field.windMph, field.fromDeg, thisHour])
  const selectedMs = useMemo(() => {
    if (!baseHours.length) return null
    if (prefs.hourMs !== null && baseHours.some((h) => h.timeMs === prefs.hourMs)) return prefs.hourMs
    const now = baseHours.find((h) => h.timeMs === thisHour)
    return (now ?? baseHours[0]).timeMs
  }, [baseHours, prefs.hourMs, thisHour])

  const fieldReady = field.active && field.windMph !== null && field.fromDeg !== null
  const hours: HourlyConditions[] = useMemo(() => {
    if (!fieldReady || !site) return baseHours
    return baseHours.map((h) => {
      if (h.timeMs !== selectedMs) return h
      const trueDeg = field.magnetic ? magneticToTrue(field.fromDeg!, site.magneticDeclinationDeg) : field.fromDeg!
      const hasForecast = h.sources.length > 0
      return manualConditions(h.timeMs, mphToMs(field.windMph!), trueDeg, {
        base: hasForecast ? h : null,
        keepForecastShape: field.blend,
        gustMs: field.gustMph !== null ? mphToMs(field.gustMph) : null,
        temperatureC: field.temperatureF !== null ? fToC(field.temperatureF) : null,
        ceilingM: field.ceilingFt !== null ? ftToM(field.ceilingFt) : null,
        skyCoverPct: field.skyPct,
      })
    })
  }, [baseHours, fieldReady, field, selectedMs, site])

  // --- predictions -------------------------------------------------------------
  const plans: HourPlan[] = useMemo(() => {
    if (!sel.value || !site || !pad || !hours.length) return []
    return planWindow(sel.value, site, pad, rail, hours, thresholds)
  }, [sel.value, site, pad, rail, hours, thresholds])
  const selectedIndex = Math.max(0, plans.findIndex((p) => p.conditions.timeMs === selectedMs))
  const basePlan = plans[selectedIndex] ?? null

  // --- Monte Carlo: the selected hour (full runs) and every hour (fewer runs) -----
  const selRunner = useMemo(() => new DispersionRunner(), [])
  const hourRunner = useMemo(() => new DispersionRunner(), [])
  const [mc, setMc] = useState<McState>({ plan: null, result: null, progress: null, error: null })
  const [hourly, setHourly] = useState<{ plans: HourPlan[]; results: Map<HourPlan, Dispersion>; progress: { done: number; total: number } | null }>({
    plans: [],
    results: new Map(),
    progress: null,
  })

  useEffect(() => {
    selRunner.cancel()
    if (!basePlan || !site || !pad) return
    const input = dispersionInput(basePlan, site, prefs.runs, prefs.spreads, SEED)
    if (!input) {
      setMc({ plan: basePlan, result: null, progress: null, error: null })
      return
    }
    const timer = setTimeout(() => {
      setMc({ plan: basePlan, result: null, progress: { done: 0, total: input.runs ?? 0 }, error: null })
      selRunner
        .run({ inputs: [input], site, pad }, (done, total) => setMc((m) => (m.plan === basePlan ? { ...m, progress: { done, total } } : m)))
        .then(([d]) => setMc((m) => (m.plan === basePlan ? { plan: basePlan, result: d, progress: null, error: null } : m)))
        .catch((e) => {
          if (!(e instanceof CancelledError)) setMc((m) => (m.plan === basePlan ? { ...m, progress: null, error: e instanceof Error ? e.message : String(e) } : m))
        })
    }, 250)
    return () => clearTimeout(timer)
  }, [basePlan, site, pad, prefs.runs, prefs.spreads, selRunner])

  useEffect(() => {
    hourRunner.cancel()
    if (!plans.length || !site || !pad) return
    const indexed = plans.map((p) => ({ p, input: dispersionInput(p, site, prefs.hourlyRuns, prefs.spreads, SEED, 0.1) })).filter((x) => x.input)
    if (!indexed.length) return
    const timer = setTimeout(() => {
      setHourly({ plans, results: new Map(), progress: { done: 0, total: 1 } })
      hourRunner
        .run({ inputs: indexed.map((x) => x.input!), site, pad }, (done, total) => setHourly((h) => (h.plans === plans ? { ...h, progress: { done, total } } : h)))
        .then((out) => setHourly((h) => (h.plans === plans ? { plans, results: new Map(indexed.map((x, i) => [x.p, out[i]])), progress: null } : h)))
        .catch((e) => {
          if (!(e instanceof CancelledError)) setHourly((h) => (h.plans === plans ? { ...h, progress: null } : h))
        })
    }, 900)
    return () => clearTimeout(timer)
  }, [plans, site, pad, prefs.hourlyRuns, prefs.spreads, hourRunner])

  useEffect(
    () => () => {
      selRunner.cancel()
      hourRunner.cancel()
    },
    [selRunner, hourRunner],
  )

  const selectedPlan: HourPlan | null = useMemo(() => {
    if (!basePlan || !sel.value || !site) return basePlan
    if (mc.plan === basePlan && mc.result) return withDispersion(basePlan, mc.result, sel.value, site, thresholds)
    const h = hourly.results.get(basePlan)
    return h ? withDispersion(basePlan, h, sel.value, site, thresholds) : basePlan
  }, [basePlan, mc, hourly, sel.value, site, thresholds])

  const tablePlans: HourPlan[] = useMemo(
    () =>
      plans.map((p) => {
        if (p === basePlan && selectedPlan) return selectedPlan
        const d = hourly.results.get(p)
        return d && sel.value && site ? withDispersion(p, d, sel.value, site, thresholds) : p
      }),
    [plans, basePlan, selectedPlan, hourly, sel.value, site, thresholds],
  )

  return {
    prefs,
    prefsLoaded,
    update,
    thresholds,
    setThresholds: setStoredThresholds,
    rockets,
    rocket,
    versions,
    version,
    design,
    designError,
    designLoading,
    sims,
    sim,
    selection: sel.value,
    selectionError: sel.error,
    sites,
    site,
    pad,
    rail,
    forecast,
    refresh,
    days,
    day,
    tz,
    hours,
    selectedMs,
    plans: tablePlans,
    selectedPlan,
    mc,
    hourlyProgress: hourly.progress,
  }
}

export type Planner = ReturnType<typeof usePlanner>
