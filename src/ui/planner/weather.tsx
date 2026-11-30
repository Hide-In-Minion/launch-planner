/**
 * The Weather card: pick the date and time, see the online forecast for that hour, and
 * change any value you measure at the pad. The form starts out filled with the forecast
 * and follows the date and time you pick; a value you type replaces just that one.
 */

import { cToF, mToFt, mToMiles, msToMph } from '../../lib/units'
import type { HourlyConditions } from '../../weather/conditions'
import { observationCeilingM } from '../../weather/nws'
import { Check, NumberField, SelectField } from '../components'
import { ago, dayLabel, fmtFt, fmtMph, fmtPct, fmtTime, fmtWind } from '../format'
import type { FieldWind, Planner } from './usePlanner'

type Key = 'windMph' | 'fromDeg' | 'gustMph' | 'temperatureF' | 'ceilingFt' | 'skyPct'

/** The forecast's values in the form's units, rounded the way you'd read them. */
export function forecastValues(c: HourlyConditions | null): Record<Key, number | null> {
  const r = (x: number | null, f: (v: number) => number = (v) => v) => (x === null ? null : Math.round(f(x)))
  return {
    windMph: r(c?.surfaceWindMs ?? null, msToMph),
    fromDeg: r(c?.surfaceWindFromDeg ?? null),
    gustMph: r(c?.gustMs ?? null, msToMph),
    temperatureF: r(c?.temperatureC ?? null, cToF),
    ceilingFt: c?.ceilingM != null ? Math.round(mToFt(c.ceilingM) / 100) * 100 : null,
    skyPct: r(c?.skyCoverPct ?? null),
  }
}

/** The forecast for one hour, at a glance. */
export function ForecastSummary({ c }: { c: HourlyConditions }) {
  const clouds = c.ceilingM !== null ? `ceiling ${fmtFt(c.ceilingM)}` : c.cloudBaseM !== null ? `scattered from ~${fmtFt(c.cloudBaseM)}` : 'no low clouds'
  const miles = c.visibilityM !== null ? mToMiles(c.visibilityM) : null
  return (
    <div>
      <dl className="kv">
        <dt>Wind</dt>
        <dd>
          {fmtWind(c.surfaceWindMs, c.surfaceWindFromDeg)}
          {c.surfaceWindFromDeg !== null ? ` (from ${c.surfaceWindFromDeg.toFixed(0)}°)` : ''}
        </dd>
        <dt>Gusts</dt>
        <dd>{fmtMph(c.gustMs)}</dd>
        <dt>Temperature</dt>
        <dd>{c.temperatureC !== null ? `${cToF(c.temperatureC).toFixed(0)} °F` : '–'}</dd>
        <dt>Sky</dt>
        <dd>
          {fmtPct(c.skyCoverPct)} covered{c.weatherText ? `, ${c.weatherText.toLowerCase()}` : ''}
        </dd>
        <dt>Clouds</dt>
        <dd>{clouds}</dd>
        <dt>Rain</dt>
        <dd>
          {fmtPct(c.precipPct)} chance{c.thunder ? ', thunder possible' : ''}
        </dd>
        <dt>Visibility</dt>
        <dd>{miles !== null ? `${miles.toFixed(miles < 3 ? 1 : 0)} mi` : '–'}</dd>
      </dl>
      {!c.sources.includes('NWS') && <small className="muted">Beyond the NWS's 7 days: Open-Meteo's long-range forecast, less reliable.</small>}
    </div>
  )
}

export function WeatherPanel({ pl }: { pl: Planner }) {
  const { forecast, prefs, update, days, day, dayHours, selectedMs, selectedForecast, tz, site } = pl
  const b = forecast.bundle
  const obs = b?.observation ?? null
  const field = prefs.field
  const setField = (patch: Partial<FieldWind>) => update({ field: { ...field, ...patch } })
  const fc = forecastValues(selectedForecast)
  const own = (k: Key): boolean => field.active && field[k] !== null
  const shown = (k: Key): number | null => (own(k) ? field[k] : fc[k])
  // Leaving a field without changing it must not turn the forecast value into a "measured" one.
  const edit = (k: Key, v: number | null) => {
    if (v === shown(k)) return
    const next: FieldWind = field.active ? { ...field } : { ...field, windMph: null, fromDeg: null, gustMph: null, temperatureF: null, ceilingFt: null, skyPct: null }
    next[k] = v
    next.active = true
    update({ field: next })
  }
  const label = (text: string, k: Key) => (
    <>
      {text}
      {own(k) ? <span className="tag" style={{ marginLeft: 4 }}>measured</span> : null}
    </>
  )
  const fetchedAt = b ? Math.min(...[b.nwsFetchedAt, b.openMeteoFetchedAt].filter((x): x is number => x !== null)) : null
  return (
    <div className="stack">
      {days.length > 0 && (
        <div className="row">
          <SelectField label="Date" value={day ?? ''} options={days.map((d) => ({ value: d, label: dayLabel(d, tz) }))} onChange={(v) => update({ day: v, hourMs: null })} />
          <SelectField
            label="Time"
            value={String(selectedMs ?? '')}
            options={dayHours.map((h) => ({ value: String(h.timeMs), label: fmtTime(h.timeMs, tz) }))}
            onChange={(v) => update({ hourMs: Number(v) })}
          />
        </div>
      )}
      {days.length > 0 && <Check label="Daylight hours only (6 AM to 8 PM)" checked={prefs.daylightOnly} onChange={(v) => update({ daylightOnly: v, hourMs: null })} />}
      {selectedForecast && <ForecastSummary c={selectedForecast} />}
      <div className="row" style={{ alignItems: 'center' }}>
        <div style={{ flex: '2 1 200px' }}>
          <small className="muted">
            {forecast.loading
              ? 'Getting the forecast…'
              : b
                ? `NWS ${b.nwsFetchedAt ? 'forecast' : 'unavailable'} + Open-Meteo${fetchedAt ? `, updated ${ago(fetchedAt)}` : ''}. Updates by itself every 15 min.`
                : 'No forecast loaded.'}
          </small>
        </div>
        <button type="button" className="small" onClick={() => void pl.refresh(true)} disabled={forecast.loading} style={{ flex: '0 0 auto' }}>
          Refresh
        </button>
      </div>
      {b?.stale && <div className="notice">Offline: showing the forecast saved earlier. Check the wind at the field.</div>}
      {b?.messages
        .filter((m) => !m.includes('no connection'))
        .map((m) => (
          <div key={m} className="notice info">
            {m}
          </div>
        ))}
      {forecast.error && <div className="notice error">{forecast.error}</div>}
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
              Use for this hour
            </button>
          )}
        </div>
      )}
      <details open={pl.fieldEntered}>
        <summary>Change what you measure at the pad</summary>
        <div className="stack" style={{ marginTop: '0.5rem' }}>
          <p className="muted" style={{ margin: 0 }}>
            Filled in from the forecast for the hour above. Type over any value you measure; clear a box to go back to the forecast.
          </p>
          <div className="row">
            <NumberField label={label('Wind', 'windMph')} unit="mph" value={shown('windMph')} min={0} onChange={(v) => edit('windMph', v)} />
            <NumberField label={label('From', 'fromDeg')} unit="°" value={shown('fromDeg')} min={0} max={360} onChange={(v) => edit('fromDeg', v)} />
          </div>
          <Check label={`The direction I typed is from a compass (magnetic; declination ${site?.magneticDeclinationDeg ?? 0}°)`} checked={field.magnetic} onChange={(v) => setField({ magnetic: v })} />
          <div className="row">
            <NumberField label={label('Gusts', 'gustMph')} unit="mph" value={shown('gustMph')} min={0} onChange={(v) => edit('gustMph', v)} />
            <NumberField label={label('Temperature', 'temperatureF')} unit="°F" value={shown('temperatureF')} onChange={(v) => edit('temperatureF', v)} />
          </div>
          <div className="row">
            <NumberField label={label('Cloud ceiling', 'ceilingFt')} unit="ft" value={shown('ceilingFt')} min={0} onChange={(v) => edit('ceilingFt', v)} />
            <NumberField label={label('Sky cover', 'skyPct')} unit="%" value={shown('skyPct')} min={0} max={100} onChange={(v) => edit('skyPct', v)} />
          </div>
          <Check label="Blend a measured wind into the forecast winds aloft (otherwise constant with height)" checked={field.blend} onChange={(v) => setField({ blend: v })} />
          {pl.fieldEntered && (
            <div className="button-row">
              <button type="button" className="small" onClick={() => setField({ active: false, windMph: null, fromDeg: null, gustMph: null, temperatureF: null, ceilingFt: null, skyPct: null, magnetic: false })}>
                Back to the forecast
              </button>
            </div>
          )}
        </div>
      </details>
    </div>
  )
}
