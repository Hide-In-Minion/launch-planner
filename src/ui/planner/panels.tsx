/** Planner page panels: verdict, hourly table, checks, descent breakdown, weather, settings. */

import { reasons, THRESHOLDS, type Thresholds } from '../../checks/checks'
import { bearingDeg, compassPoint } from '../../lib/geo'
import { mToFt, msToFps, msToMph } from '../../lib/units'
import { WindProfile } from '../../lib/wind'
import { activePhases, terminalVelocityMs } from '../../model/descent'
import { DEFAULT_SPREADS } from '../../model/montecarlo'
import { landingDistanceM, type HourPlan } from '../../planner/planner'
import { conditionsAtmosphere } from '../../weather/conditions'
import { observationCeilingM } from '../../weather/nws'
import { Badge, Card, Check, NumberField, Progress, SelectField } from '../components'
import { ago, dayLabel, fmtFt, fmtMph, fmtPct, fmtTime, fmtWind } from '../format'
import type { FieldWind, Planner } from './usePlanner'

export function Verdict({ plan, tz, mcProgress }: { plan: HourPlan | null; tz: string; mcProgress: { done: number; total: number } | null }) {
  if (!plan) return null
  const g = plan.gonogo
  const p = plan.prediction
  const d = plan.dispersion?.result
  const dist = landingDistanceM(plan)
  const list = reasons(g)
  return (
    <div>
      <div className={`verdict s-${g.overall}`}>
        <span>{g.overall}</span>
        <small>
          {fmtTime(plan.conditions.timeMs, tz, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
          {plan.conditions.manual ? ' · field wind' : ''}
        </small>
      </div>
      {p && (
        <dl className="kv" style={{ marginTop: '0.75rem' }}>
          <dt>Apogee</dt>
          <dd>{fmtFt(p.apogee.altitudeM)} AGL, {fmtFt(p.apogee.upwindOffsetM)} upwind</dd>
          <dt>Most likely landing</dt>
          <dd>
            {fmtFt(dist)} {compassPoint(bearingDeg(p.full.landingEastM, p.full.landingNorthM))} of the pad
          </dd>
          <dt>Layer model</dt>
          <dd>
            {fmtFt(Math.hypot(p.layer.landingEastM, p.layer.landingNorthM))} {compassPoint(bearingDeg(p.layer.landingEastM, p.layer.landingNorthM))}
            <span className="muted"> (simpler model, for comparison)</span>
          </dd>
          <dt>Descent</dt>
          <dd>
            {p.full.descentTimeS.toFixed(0)} s, hits the ground at {msToFps(p.full.groundSpeedMs).toFixed(0)} ft/s
          </dd>
          <dt>95% landing ellipse</dt>
          <dd>
            {d ? `${Math.round(2 * mToFt(d.ellipse.semiMajorM)).toLocaleString('en-US')} × ${Math.round(2 * mToFt(d.ellipse.semiMinorM)).toLocaleString('en-US')} ft (${d.runs.toLocaleString('en-US')} runs)` : mcProgress ? 'running…' : '–'}
          </dd>
        </dl>
      )}
      {mcProgress && (
        <div style={{ marginTop: '0.5rem' }}>
          <small className="muted">
            Monte Carlo {mcProgress.done.toLocaleString('en-US')} / {mcProgress.total.toLocaleString('en-US')}
          </small>
          <Progress done={mcProgress.done} total={mcProgress.total} />
        </div>
      )}
      {list.length > 0 && (
        <ul className="reasons">
          {list.slice(0, 8).map((r) => (
            <li key={r}>{r}</li>
          ))}
          {list.length > 8 && <li className="muted">…and {list.length - 8} more below</li>}
        </ul>
      )}
    </div>
  )
}

export function HourlyTable({ plans, selectedMs, tz, onSelect, progress }: { plans: HourPlan[]; selectedMs: number | null; tz: string; onSelect: (ms: number) => void; progress: { done: number; total: number } | null }) {
  return (
    <>
      {progress && (
        <div style={{ marginBottom: '0.5rem' }}>
          <small className="muted">Landing ellipses for every hour…</small>
          <Progress done={progress.done} total={progress.total} />
        </div>
      )}
      <div className="table-wrap">
        <table className="compact">
          <thead>
            <tr>
              <th>Time</th>
              <th>Wind</th>
              <th className="num">Gust</th>
              <th className="num">Sky</th>
              <th className="num">Precip</th>
              <th className="num">Ceiling</th>
              <th className="num">Landing</th>
              <th className="num">95% ellipse</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => {
              const c = p.conditions
              const d = p.dispersion?.result
              const dist = landingDistanceM(p)
              return (
                <tr key={c.timeMs} className={`clickable${c.timeMs === selectedMs ? ' selected' : ''}`} onClick={() => onSelect(c.timeMs)}>
                  <td>
                    {fmtTime(c.timeMs, tz)}
                    {c.manual ? <span className="tag" style={{ marginLeft: 4 }}>field</span> : null}
                  </td>
                  <td>{fmtWind(c.surfaceWindMs, c.surfaceWindFromDeg)}</td>
                  <td className="num">{c.gustMs !== null ? msToMph(c.gustMs).toFixed(0) : '–'}</td>
                  <td className="num">{fmtPct(c.skyCoverPct)}</td>
                  <td className="num">{fmtPct(c.precipPct)}</td>
                  <td className="num">{c.ceilingM !== null ? fmtFt(c.ceilingM) : c.cloudBaseM !== null ? `~${fmtFt(c.cloudBaseM)}` : '–'}</td>
                  <td className="num">
                    {dist !== null && p.prediction ? `${Math.round(mToFt(dist)).toLocaleString('en-US')} ft ${compassPoint(bearingDeg(p.prediction.full.landingEastM, p.prediction.full.landingNorthM))}` : '–'}
                  </td>
                  <td className="num">{d ? `${Math.round(2 * mToFt(d.ellipse.semiMajorM)).toLocaleString('en-US')} × ${Math.round(2 * mToFt(d.ellipse.semiMinorM)).toLocaleString('en-US')}` : '…'}</td>
                  <td>
                    <Badge status={p.gonogo.overall} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}

export function ChecksTable({ plan }: { plan: HourPlan }) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Check</th>
            <th>Status</th>
            <th>Value</th>
            <th>Why</th>
          </tr>
        </thead>
        <tbody>
          {plan.gonogo.results.map((r) => (
            <tr key={r.key}>
              <td>{r.name}</td>
              <td>
                <Badge status={r.status} />
              </td>
              <td style={{ whiteSpace: 'nowrap' }}>{r.value}</td>
              <td>
                {r.detail}
                {r.source ? <div className="muted" style={{ fontSize: '0.8rem' }}>{r.source}</div> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Each recovery phase: when it opens, its steady rate near the ground, and the descent split by phase. */
export function DescentTable({ plan, elevationM }: { plan: HourPlan; elevationM: number }) {
  const p = plan.prediction
  if (!p) return null
  const atm = conditionsAtmosphere(plan.conditions, elevationM)
  const active = activePhases(p.model.phases, p.apogee.altitudeM)
  const byPhase = (method: 'full' | 'layer', i: number) => {
    const layers = p[method].layers.filter((l) => l.phaseIndex === i)
    return { t: layers.reduce((s, l) => s + l.timeS, 0), drift: Math.hypot(layers.reduce((s, l) => s + l.driftEastM, 0), layers.reduce((s, l) => s + l.driftNorthM, 0)) }
  }
  const free = byPhase('full', -1)
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Phase</th>
            <th className="num">Opens at</th>
            <th className="num">Rate near ground</th>
            <th className="num">Time</th>
            <th className="num">Drift</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
          {free.t > 0.05 && (
            <tr>
              <td>Free fall before deployment</td>
              <td className="num">apogee</td>
              <td className="num">–</td>
              <td className="num">{free.t.toFixed(1)} s</td>
              <td className="num">{fmtFt(free.drift)}</td>
              <td>sim</td>
            </tr>
          )}
          {active.map(([ph, alt], i) => {
            const f = byPhase('full', i)
            return (
              <tr key={ph.name + i}>
                <td>{ph.name}</td>
                <td className="num">{i === 0 ? 'apogee' : fmtFt(alt)}</td>
                <td className="num">{msToFps(terminalVelocityMs(ph, atm.density(0))).toFixed(1)} ft/s</td>
                <td className="num">{f.t.toFixed(1)} s</td>
                <td className="num">{fmtFt(f.drift)}</td>
                <td>
                  <span className="tag">{ph.source}</span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {p.notes.length > 0 && (
        <ul className="reasons" style={{ padding: '0.5rem 1.6rem' }}>
          {p.notes.map((n) => (
            <li key={n} className="muted">
              {n}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function WeatherPanel({ pl }: { pl: Planner }) {
  const { forecast, prefs, update, days, day, tz, site } = pl
  const b = forecast.bundle
  const obs = b?.observation ?? null
  const field = prefs.field
  const setField = (patch: Partial<FieldWind>) => update({ field: { ...field, ...patch } })
  const fetchedAt = b ? Math.min(...[b.nwsFetchedAt, b.openMeteoFetchedAt].filter((x): x is number => x !== null)) : null
  return (
    <div className="stack">
      <div className="row" style={{ alignItems: 'center' }}>
        <div style={{ flex: '2 1 200px' }}>
          {forecast.loading ? (
            <small className="muted">Getting the forecast…</small>
          ) : b ? (
            <small className="muted">
              NWS {b.nwsFetchedAt ? 'forecast' : 'unavailable'} + Open-Meteo winds aloft{fetchedAt ? `, fetched ${ago(fetchedAt)}` : ''}
            </small>
          ) : (
            <small className="muted">No forecast loaded.</small>
          )}
        </div>
        <button type="button" className="small" onClick={() => void pl.refresh(true)} disabled={forecast.loading} style={{ flex: '0 0 auto' }}>
          Refresh
        </button>
      </div>
      {b?.stale && <div className="notice">Offline: showing the forecast saved earlier. Check the wind at the field.</div>}
      {b?.messages.filter((m) => !m.includes('no connection')).map((m) => (
        <div key={m} className="notice info">
          {m}
        </div>
      ))}
      {forecast.error && <div className="notice error">{forecast.error}</div>}
      {days.length > 0 && (
        <div className="row">
          <SelectField label="Day" value={day ?? ''} options={days.map((d) => ({ value: d, label: dayLabel(d, tz) }))} onChange={(v) => update({ day: v, hourMs: null })} />
          <Check label="Daylight hours only" checked={prefs.daylightOnly} onChange={(v) => update({ daylightOnly: v })} />
        </div>
      )}
      {obs && (
        <div className="notice info">
          <strong>Now at {obs.stationId}:</strong> {fmtWind(obs.windMs, obs.windFromDeg)}
          {obs.gustMs !== null ? `, gusts ${fmtMph(obs.gustMs)}` : ''}
          {observationCeilingM(obs) !== null ? `, ceiling ${fmtFt(observationCeilingM(obs))}` : ''}
          {obs.timeMs ? ` (${ago(obs.timeMs)})` : ''}{' '}
          {obs.windMs !== null && obs.windFromDeg !== null && (
            <button
              type="button"
              className="small"
              onClick={() =>
                setField({ active: true, windMph: Math.round(msToMph(obs.windMs!)), fromDeg: Math.round(obs.windFromDeg!), magnetic: false, gustMph: obs.gustMs !== null ? Math.round(msToMph(obs.gustMs)) : null })
              }
            >
              Use as field wind
            </button>
          )}
        </div>
      )}
      <details open={field.active}>
        <summary>Field wind (measured at the pad)</summary>
        <div className="stack" style={{ marginTop: '0.5rem' }}>
          <Check label="Use the wind I measured for the selected hour" checked={field.active} onChange={(v) => setField({ active: v })} />
          <div className="row">
            <NumberField label="Wind" unit="mph" value={field.windMph} min={0} onChange={(v) => setField({ windMph: v })} />
            <NumberField label="From" unit="°" value={field.fromDeg} min={0} max={360} onChange={(v) => setField({ fromDeg: v })} />
          </div>
          <Check label={`Direction is from a compass (magnetic; declination ${site?.magneticDeclinationDeg ?? 0}°)`} checked={field.magnetic} onChange={(v) => setField({ magnetic: v })} />
          <div className="row">
            <NumberField label="Gusts" unit="mph" value={field.gustMph} min={0} onChange={(v) => setField({ gustMph: v })} />
            <NumberField label="Temperature" unit="°F" value={field.temperatureF} onChange={(v) => setField({ temperatureF: v })} />
          </div>
          <div className="row">
            <NumberField label="Cloud ceiling" unit="ft" value={field.ceilingFt} min={0} onChange={(v) => setField({ ceilingFt: v })} />
            <NumberField label="Sky cover" unit="%" value={field.skyPct} min={0} max={100} onChange={(v) => setField({ skyPct: v })} />
          </div>
          <Check label="Blend into the forecast winds aloft (otherwise constant with height)" checked={field.blend} onChange={(v) => setField({ blend: v })} />
        </div>
      </details>
    </div>
  )
}

export function SettingsPanel({ pl }: { pl: Planner }) {
  const { prefs, update, thresholds, setThresholds } = pl
  const s = prefs.spreads
  const setT = (key: string, v: number | null) => setThresholds({ ...thresholds, [key]: v ?? THRESHOLDS.find((t) => t.key === key)!.default })
  return (
    <div className="stack">
      <h3>Monte Carlo</h3>
      <p className="muted">Each run varies the wind speed, wind direction and descent rates. A ± spread is read as two standard deviations (95% of runs fall inside it).</p>
      <div className="row">
        <NumberField label="Runs (selected hour)" value={prefs.runs} min={50} max={20000} digits={0} onChange={(v) => update({ runs: Math.round(v ?? 1000) })} />
        <NumberField label="Runs per hour (table)" value={prefs.hourlyRuns} min={0} max={5000} digits={0} onChange={(v) => update({ hourlyRuns: Math.round(v ?? 300) })} />
      </div>
      <div className="row">
        <NumberField label="Wind speed ±" unit="%" value={s.windSpeedPct} min={0} max={100} onChange={(v) => update({ spreads: { ...s, windSpeedPct: v ?? DEFAULT_SPREADS.windSpeedPct } })} />
        <NumberField label="Wind direction ±" unit="°" value={s.windDirDeg} min={0} max={180} onChange={(v) => update({ spreads: { ...s, windDirDeg: v ?? DEFAULT_SPREADS.windDirDeg } })} />
        <NumberField label="Descent rate ±" unit="%" value={s.descentPct} min={0} max={50} onChange={(v) => update({ spreads: { ...s, descentPct: v ?? DEFAULT_SPREADS.descentPct } })} />
      </div>
      <Check label="Show every simulated landing on the map" checked={prefs.showCloud} onChange={(v) => update({ showCloud: v })} />
      <div className="button-row">
        <button type="button" className="small" onClick={() => update({ spreads: DEFAULT_SPREADS, runs: 1000, hourlyRuns: 300 })}>
          Reset Monte Carlo defaults
        </button>
      </div>
      <h3>Go / no-go thresholds</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Threshold</th>
              <th style={{ width: 150 }}>Value</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody>
            {THRESHOLDS.map((t) => (
              <tr key={t.key}>
                <td>{t.label}</td>
                <td>
                  <NumberField label={<span className="sr-only">{t.label}</span>} unit={t.unit} value={thresholds[t.key]} onChange={(v) => setT(t.key, v)} />
                </td>
                <td className="muted">{t.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="button-row">
        <button type="button" className="small" onClick={() => setThresholds(Object.fromEntries(THRESHOLDS.map((t) => [t.key, t.default])) as Thresholds)}>
          Reset thresholds
        </button>
      </div>
    </div>
  )
}

/** Wind speed and direction with height for the selected hour, as a small table. */
export function WindTable({ plan }: { plan: HourPlan }) {
  const wp = plan.conditions.windProfile ? WindProfile.fromData(plan.conditions.windProfile) : null
  if (!wp) return null
  const top = Math.max(plan.prediction?.apogee.altitudeM ?? 1000, 300)
  const heights = [10, 50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 4000].filter((h) => h <= top * 1.15 || h === 10)
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th className="num">Height AGL</th>
            <th>Wind</th>
            <th className="num">From</th>
          </tr>
        </thead>
        <tbody>
          {heights.map((h) => {
            const [s, dir] = wp.speedDirectionAt(h)
            return (
              <tr key={h}>
                <td className="num">{Math.round(mToFt(h)).toLocaleString('en-US')} ft</td>
                <td>{fmtMph(s)}</td>
                <td className="num">
                  {dir.toFixed(0)}° {compassPoint(dir)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="muted" style={{ padding: '0 0.6rem' }}>
        {wp.source}
      </p>
    </div>
  )
}

export { Card }
