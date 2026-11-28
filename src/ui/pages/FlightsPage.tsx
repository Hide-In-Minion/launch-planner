/** Flight log: predicted vs. actual (landing from phone GPS or a map click), and tuning. */

import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { CircleMarker, Polygon, Polyline, Tooltip } from 'react-leaflet'
import { compassPoint, bearingDeg, LocalFrame } from '../../lib/geo'
import { mToFt } from '../../lib/units'
import type { FlightRow } from '../../library/db'
import { actualFromInputs, compareFlight, suggestTuning, type ActualRecord, type TuningCase, type TuningSuggestion } from '../../library/flightlog'
import { deleteFlight, flightFlown, flightsOf, listRockets, recordActual, selection, setTuning } from '../../library/library'
import { ellipseBoundary, type Ellipse } from '../../model/ellipse'
import { db } from '../appdb'
import { Badge, Card, getGps, NumberField, SelectField, TextField } from '../components'
import { fmtFt } from '../format'
import { BaseMap } from '../map/BaseMap'
import { COLORS } from '../map/leaflet'
import { ClickToPick, FitTo } from '../map/overlays'

function FlightMap({ f, pick, onPick }: { f: FlightRow; pick: boolean; onPick: (lat: number, lon: number) => void }) {
  const p = f.prediction
  if (!p?.pad) return null
  const frame = new LocalFrame(p.pad.lat, p.pad.lon)
  const predicted = p.landingEastM !== undefined ? frame.toLatLon(p.landingEastM, p.landingNorthM!) : null
  const actual: [number, number] | null = f.actual.landingLat !== undefined && f.actual.landingLon !== undefined ? [f.actual.landingLat, f.actual.landingLon] : null
  const el = p.ellipse
  const ring = el ? ellipseBoundary({ ...el, q: 1, coverage: 0.95, cov: [0, 0, 0], inv: [0, 0, 0] } as Ellipse, 72).map(([e, n]) => frame.toLatLon(e, n)) : []
  const pts: [number, number][] = [[p.pad.lat, p.pad.lon], ...(predicted ? [predicted] : []), ...(actual ? [actual] : []), ...ring]
  return (
    <div className="map-wrap">
      <BaseMap center={[p.pad.lat, p.pad.lon]} zoom={16}>
        {ring.length > 2 && <Polygon positions={ring} pathOptions={{ color: COLORS.ellipse, weight: 2, fillOpacity: 0.08 }} />}
        {predicted && actual && <Polyline positions={[predicted, actual]} pathOptions={{ color: '#fff', weight: 2, dashArray: '5 5' }} />}
        <CircleMarker center={[p.pad.lat, p.pad.lon]} radius={7} pathOptions={{ color: '#000', weight: 2, fillColor: COLORS.pad, fillOpacity: 1 }}>
          <Tooltip>Pad</Tooltip>
        </CircleMarker>
        {predicted && (
          <CircleMarker center={predicted} radius={8} pathOptions={{ color: '#000', weight: 2, fillColor: COLORS.landing, fillOpacity: 1 }}>
            <Tooltip>Predicted landing</Tooltip>
          </CircleMarker>
        )}
        {actual && (
          <CircleMarker center={actual} radius={8} pathOptions={{ color: '#000', weight: 2, fillColor: COLORS.actual, fillOpacity: 1 }}>
            <Tooltip>Where it landed</Tooltip>
          </CircleMarker>
        )}
        <ClickToPick active={pick} onPick={onPick} />
        <FitTo points={pts} fitKey={`${f.id}:${actual ? actual.join() : ''}`} />
      </BaseMap>
      {pick && <div className="map-hint">Tap where the rocket landed</div>}
    </div>
  )
}

function ActualForm({ f }: { f: FlightRow }) {
  const [a, setA] = useState<ActualRecord>(f.actual)
  const [notes, setNotes] = useState(f.notes)
  const [pick, setPick] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    setA(f.actual)
    setNotes(f.notes)
  }, [f.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Partial<ActualRecord>) => setA((x) => ({ ...x, ...patch }))
  async function gps() {
    setMsg('Getting a GPS fix…')
    try {
      const pos = await getGps()
      set({ landingLat: +pos.coords.latitude.toFixed(6), landingLon: +pos.coords.longitude.toFixed(6) })
      setMsg(`Landing spot from GPS (±${Math.round(mToFt(pos.coords.accuracy))} ft). Save to keep it.`)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    }
  }
  const cmp = compareFlight(f.prediction, f.actual)
  return (
    <div className="stack">
      <FlightMap
        f={{ ...f, actual: a }}
        pick={pick}
        onPick={(lat, lon) => {
          set({ landingLat: +lat.toFixed(6), landingLon: +lon.toFixed(6) })
          setPick(false)
        }}
      />
      <div className="button-row">
        <button type="button" className="primary" onClick={() => void gps()}>
          I'm at the landing spot: use my GPS
        </button>
        <button type="button" onClick={() => setPick(!pick)}>
          {pick ? 'Cancel' : 'Pick the landing spot on the map'}
        </button>
      </div>
      <div className="row">
        <NumberField label="Altimeter apogee" unit="ft" value={a.apogeeFt ?? null} onChange={(v) => set({ apogeeFt: v ?? undefined })} />
        <TextField label="Altimeter" value={a.altimeter ?? ''} onChange={(v) => set({ altimeter: v || undefined })} />
      </div>
      <div className="row">
        <NumberField label="Landing latitude" value={a.landingLat ?? null} digits={6} onChange={(v) => set({ landingLat: v ?? undefined })} />
        <NumberField label="Landing longitude" value={a.landingLon ?? null} digits={6} onChange={(v) => set({ landingLon: v ?? undefined })} />
      </div>
      <div className="row">
        <NumberField label="Wind at launch" unit="mph" value={a.windMph ?? null} min={0} onChange={(v) => set({ windMph: v ?? undefined })} />
        <NumberField label="From (true)" unit="°" value={a.windFromDeg ?? null} min={0} max={360} onChange={(v) => set({ windFromDeg: v ?? undefined })} />
        <NumberField label="Gusts" unit="mph" value={a.gustMph ?? null} min={0} onChange={(v) => set({ gustMph: v ?? undefined })} />
      </div>
      <TextField label="Notes" value={notes} multiline onChange={setNotes} />
      {msg && <div className="notice info">{msg}</div>}
      <div className="button-row">
        <button type="button" className="primary" onClick={() => void recordActual(db, f.id!, actualFromInputs(a), notes).then(() => setMsg('Saved.'))}>
          Save what happened
        </button>
        <button type="button" className="danger" onClick={() => confirm('Delete this flight from the log?') && void deleteFlight(db, f.id!)}>
          Delete flight
        </button>
      </div>
      {flightFlown(f) && (
        <dl className="kv">
          <dt>Apogee</dt>
          <dd>
            {cmp.apogeeActualFt !== null ? `${Math.round(cmp.apogeeActualFt).toLocaleString('en-US')} ft actual vs ${Math.round(cmp.apogeePredictedFt ?? 0).toLocaleString('en-US')} ft predicted` : '–'}
            {cmp.apogeeErrorFt !== null ? ` (${cmp.apogeeErrorFt >= 0 ? '+' : ''}${Math.round(cmp.apogeeErrorFt)} ft, ${cmp.apogeeErrorPct!.toFixed(1)}%)` : ''}
          </dd>
          <dt>Landing miss</dt>
          <dd>{cmp.landingMissFt !== null ? `${Math.round(cmp.landingMissFt).toLocaleString('en-US')} ft` : '–'}</dd>
          <dt>Along the wind</dt>
          <dd>{cmp.downwindFt !== null ? `${Math.abs(Math.round(cmp.downwindFt))} ft ${cmp.downwindFt >= 0 ? 'farther downwind' : 'short (upwind)'} than predicted` : '–'}</dd>
          <dt>Across the wind</dt>
          <dd>{cmp.crosswindFt !== null ? `${Math.abs(Math.round(cmp.crosswindFt))} ft to the ${cmp.crosswindFt >= 0 ? 'right' : 'left'} (facing downwind)` : '–'}</dd>
        </dl>
      )}
    </div>
  )
}

function TuningCard({ rocketId, flights }: { rocketId: number; flights: FlightRow[] }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<TuningSuggestion | null | 'none'>(null)
  const [error, setError] = useState<string | null>(null)
  const usable = flights.filter((f) => f.actual.landingLat !== undefined && f.prediction && f.versionId !== null)
  async function run() {
    setBusy(true)
    setError(null)
    try {
      const cases: TuningCase[] = []
      for (const f of usable) {
        try {
          const sim = f.simName && f.simName !== 'manual' ? f.simName : null
          const sel = await selection(db, f.versionId!, f.prediction!.configId, sim)
          cases.push({ selection: { ...sel, tuning: undefined }, prediction: f.prediction, actual: f.actual })
        } catch {
          // a version that can no longer be planned (e.g. its sim was removed) is skipped
        }
      }
      await new Promise((r) => setTimeout(r, 0))
      setResult(suggestTuning(cases) ?? 'none')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card title="Tune the model from your flights">
      <p className="muted">
        Reruns each flown flight (with the wind you measured at launch, when entered) and finds the descent-rate and weathercocking factors that best match where your rocket actually landed. You decide whether to apply them.
      </p>
      <button type="button" className="primary" disabled={!usable.length || busy} onClick={() => void run()}>
        {busy ? 'Working…' : `Suggest tuning from ${usable.length} flight${usable.length === 1 ? '' : 's'}`}
      </button>
      {error && <div className="notice error">{error}</div>}
      {result === 'none' && <div className="notice info">None of the flights can be rerun (they need a saved forecast and a landing spot).</div>}
      {result && result !== 'none' && (
        <div className="stack" style={{ marginTop: '0.75rem' }}>
          <dl className="kv">
            <dt>Descent rate</dt>
            <dd>×{result.tuning.descentRateFactor.toFixed(3)} {result.tuning.descentRateFactor < 1 ? '(slower than the sim)' : result.tuning.descentRateFactor > 1 ? '(faster than the sim)' : ''}</dd>
            <dt>Weathercocking</dt>
            <dd>×{result.tuning.weathercockFactor.toFixed(3)}</dd>
            <dt>Typical miss</dt>
            <dd>
              {Math.round(result.rmsMissBeforeFt).toLocaleString('en-US')} ft → {Math.round(result.rmsMissAfterFt).toLocaleString('en-US')} ft (RMS over {result.flightsUsed} flight{result.flightsUsed === 1 ? '' : 's'})
            </dd>
          </dl>
          {result.flightsUsed < 3 && <div className="notice">Based on only {result.flightsUsed} flight{result.flightsUsed === 1 ? '' : 's'}; treat it as a hint.</div>}
          <button type="button" onClick={() => void setTuning(db, rocketId, result.tuning).then(() => setResult(null))}>
            Apply to this rocket
          </button>
        </div>
      )}
    </Card>
  )
}

export function FlightsPage() {
  const rockets = useLiveQuery(() => listRockets(db), [], undefined)
  const [rocketId, setRocketId] = useState<number | null>(null)
  const rocket = rockets?.find((r) => r.id === rocketId) ?? rockets?.[0] ?? null
  const flights = useLiveQuery(() => (rocket ? flightsOf(db, rocket.id) : Promise.resolve([] as FlightRow[])), [rocket?.id], [] as FlightRow[])
  const [flightId, setFlightId] = useState<number | null>(null)
  const flight = flights.find((f) => f.id === flightId) ?? flights[0] ?? null
  if (rockets === undefined) return <p className="muted">Loading…</p>
  if (!rockets.length) return <Card title="No rockets yet">Add a rocket on the Rockets page, plan a flight, then press "Log this flight".</Card>
  return (
    <div className="grid-2">
      <div>
        <Card title="Flights">
          <SelectField label="Rocket" value={String(rocket?.id ?? '')} options={rockets.map((r) => ({ value: String(r.id), label: r.name }))} onChange={(v) => (setRocketId(Number(v)), setFlightId(null))} />
          {!flights.length && <p className="muted">No flights logged for this rocket. On the Planner, press "Log this flight" before you fly.</p>}
          <ul className="list" style={{ marginTop: '0.75rem' }}>
            {flights.map((f) => {
              const p = f.prediction
              const cmp = compareFlight(p, f.actual)
              const dist = p?.landingEastM !== undefined ? Math.hypot(p.landingEastM, p.landingNorthM!) : null
              return (
                <li key={f.id} className={f.id === flight?.id ? 'selected' : ''} onClick={() => setFlightId(f.id!)}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong>{f.plannedFor ? new Date(f.plannedFor).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : 'unplanned'}</strong>
                    {flightFlown(f) ? <Badge status="pass">flown</Badge> : <Badge status="n/a">planned</Badge>}
                  </div>
                  <small className="muted">
                    {f.configLabel} · {f.simName}
                    {p?.overall ? ` · was ${p.overall}` : ''}
                    {dist !== null ? ` · predicted ${fmtFt(dist)} ${compassPoint(bearingDeg(p!.landingEastM!, p!.landingNorthM!))}` : ''}
                    {cmp.landingMissFt !== null ? ` · missed by ${Math.round(cmp.landingMissFt)} ft` : ''}
                  </small>
                </li>
              )
            })}
          </ul>
        </Card>
        {rocket && <TuningCard rocketId={rocket.id} flights={flights} />}
      </div>
      <div>
        {flight ? (
          <Card title="What happened">
            {flight.prediction ? (
              <p className="muted">
                Predicted apogee {fmtFt(flight.prediction.apogeeM ?? null)}, landing {fmtFt(flight.prediction.landingEastM !== undefined ? Math.hypot(flight.prediction.landingEastM, flight.prediction.landingNorthM!) : null)} from the pad.
                {flight.prediction.reasons.length ? ` Flagged then: ${flight.prediction.reasons.slice(0, 3).join(' ')}` : ''}
              </p>
            ) : null}
            <ActualForm key={flight.id} f={flight} />
          </Card>
        ) : (
          <Card title="No flight selected">Pick a flight on the left.</Card>
        )}
      </div>
    </div>
  )
}
