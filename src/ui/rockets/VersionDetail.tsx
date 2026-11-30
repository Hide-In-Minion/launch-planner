/** Everything read from one version: motors, recovery, mass overrides, sims, issues and fill-ins. */

import { useMemo, useState } from 'react'
import { inToM, kgToLb, lbToKg, mPerMsToFtPerMph, mToIn, msToFps, msToMph } from '../../lib/units'
import type { VersionRow } from '../../library/db'
import { setFills, setManualFlight } from '../../library/library'
import type { Fills } from '../../library/manual'
import { analyzeSimulation, offsetPerMs, phaseDescentRateMs } from '../../ork/flightdata'
import { configLabel, describeDeploy, designConfig, effectiveCd, motorFullLabel, simHasTimeSeries, type RocketDesign } from '../../ork/models'
import { db } from '../appdb'
import { Badge, NumberField } from '../components'
import { fmtFt } from '../format'
import { useDesign } from '../hooks'
import { FlightFields, flightDraftFrom, flightFromDraft } from './forms'
import { SimChart } from './SimChart'

function SimsTable({ design, onPick, picked }: { design: RocketDesign; onPick: (name: string) => void; picked: string | null }) {
  const rows = useMemo(() => design.simulations.map((s) => ({ s, a: analyzeSimulation(design, s) })), [design])
  if (!rows.length) return <p className="muted">No saved simulations in this file.</p>
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Simulation</th>
            <th>Motor config</th>
            <th className="num">Weight</th>
            <th className="num">Apogee</th>
            <th className="num">Rail exit</th>
            <th className="num">Descent rates</th>
            <th className="num">Ground hit</th>
            <th className="num">Weathercock</th>
            <th className="num">Stability</th>
            <th className="num">Sim wind</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ s, a }) => {
            const cfg = designConfig(design, s.conditions.configId)
            const rates = a.descentPhases
              .map((p) => phaseDescentRateMs(p, 1.225))
              .filter((v): v is number => v !== null)
              .map((v) => msToFps(v).toFixed(0))
            return (
              <tr key={s.name} className={`clickable${picked === s.name ? ' selected' : ''}`} onClick={() => onPick(s.name)}>
                <td>
                  {s.name} {!simHasTimeSeries(s) ? <span className="tag">summary only</span> : null}
                  {s.status === 'outdated' ? <span className="tag">out of date</span> : null}
                </td>
                <td>{cfg ? configLabel(cfg) : '?'}</td>
                <td className="num">{a.launchMassKg ? `${kgToLb(a.launchMassKg).toFixed(1)} lb` : '–'}</td>
                <td className="num">{fmtFt(a.apogeeM)}</td>
                <td className="num">{(a.openrocket?.railExitVelocityMs ?? a.railExitVelocityMs) ? `${msToFps((a.openrocket?.railExitVelocityMs ?? a.railExitVelocityMs)!).toFixed(0)} ft/s` : '–'}</td>
                <td className="num">{rates.length ? `${rates.join(' → ')} ft/s` : '–'}</td>
                <td className="num">{a.groundHitVelocityMs ? `${msToFps(a.groundHitVelocityMs).toFixed(0)} ft/s` : '–'}</td>
                <td className="num">{a.weathercock ? `${mPerMsToFtPerMph(offsetPerMs(a.weathercock)).toFixed(1)} ft/mph` : '–'}</td>
                <td className="num">{a.stabilityRailExitCal !== null ? `${a.stabilityRailExitCal.toFixed(2)} cal` : '–'}</td>
                <td className="num">{s.conditions.windSpeedMs !== null ? `${msToMph(s.conditions.windSpeedMs).toFixed(0)} mph` : '–'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function FillIns({ version, design }: { version: VersionRow; design: RocketDesign }) {
  const fills: Fills = version.manual.fills ?? {}
  const save = (next: Fills) => void setFills(db, version.id!, next)
  const dev = (id: string) => fills.recovery?.[id] ?? {}
  const setDev = (id: string, patch: Record<string, number | null>) => save({ ...fills, recovery: { ...(fills.recovery ?? {}), [id]: { ...dev(id), ...patch } } })
  return (
    <div className="stack">
      <p className="muted">Fill in anything the file is missing or that you know better (it's applied whenever this version is used; the original file isn't changed).</p>
      <div className="row">
        <NumberField label="Body diameter" unit="in" value={fills.diameterM ? mToIn(fills.diameterM) : null} digits={2} placeholder={design.referenceDiameterM ? mToIn(design.referenceDiameterM).toFixed(2) : 'missing'} onChange={(v) => save({ ...fills, diameterM: v ? inToM(v) : null })} />
        <NumberField label="Length" unit="in" value={fills.lengthM ? mToIn(fills.lengthM) : null} digits={1} placeholder={design.overallLengthM ? mToIn(design.overallLengthM).toFixed(1) : 'missing'} onChange={(v) => save({ ...fills, lengthM: v ? inToM(v) : null })} />
        <NumberField label="Descent mass (no-sim estimates)" unit="lb" value={fills.descentMassKg ? kgToLb(fills.descentMassKg) : null} digits={2} onChange={(v) => save({ ...fills, descentMassKg: v ? lbToKg(v) : null })} />
      </div>
      {design.recoveryDevices.map((d) => (
        <div className="row" key={d.componentId}>
          <NumberField
            label={`${d.name}: ${d.kind === 'parachute' ? 'diameter' : 'length'}`}
            unit="in"
            digits={1}
            value={d.kind === 'parachute' ? (dev(d.componentId).diameterM ? mToIn(dev(d.componentId).diameterM!) : null) : dev(d.componentId).stripLengthM ? mToIn(dev(d.componentId).stripLengthM!) : null}
            placeholder={d.kind === 'parachute' ? (d.diameterM ? mToIn(d.diameterM).toFixed(1) : 'missing') : d.stripLengthM ? mToIn(d.stripLengthM).toFixed(1) : 'missing'}
            onChange={(v) => setDev(d.componentId, d.kind === 'parachute' ? { diameterM: v ? inToM(v) : null } : { stripLengthM: v ? inToM(v) : null })}
          />
          <NumberField label={`${d.name}: Cd`} value={dev(d.componentId).cd ?? null} digits={3} placeholder={`${effectiveCd(d)?.toFixed(2) ?? '?'}${d.cd === null ? ' (auto)' : ''}`} onChange={(v) => setDev(d.componentId, { cd: v })} />
        </div>
      ))}
    </div>
  )
}

function ManualFlightCard({ version }: { version: VersionRow }) {
  const [draft, setDraft] = useState(flightDraftFrom(version.manual.flight))
  const [msg, setMsg] = useState<string | null>(null)
  async function save() {
    const f = flightFromDraft(draft)
    if (Array.isArray(f)) return setMsg(`Still needed: ${f.join(', ')}.`)
    await setManualFlight(db, version.id!, f)
    setMsg('Saved. Pick "Flight values entered by hand" on the Planner.')
  }
  return (
    <div className="stack">
      <p className="muted">This file has no usable simulation. Enter what OpenRocket's summary (or your experience) says; descent rates are then estimated from the chute sizes and the mass.</p>
      <FlightFields d={draft} set={(p) => setDraft((d) => ({ ...d, ...p }))} />
      {msg && <div className="notice info">{msg}</div>}
      <div className="button-row">
        <button type="button" className="primary" onClick={() => void save()}>
          Save flight values
        </button>
        {version.manual.flight && (
          <button type="button" onClick={() => void setManualFlight(db, version.id!, null).then(() => setMsg('Cleared.'))}>
            Clear
          </button>
        )}
      </div>
    </div>
  )
}

export function VersionDetail({ version }: { version: VersionRow }) {
  const { design, error, loading } = useDesign(version)
  const [picked, setPicked] = useState<string | null>(null)
  if (loading) return <p className="muted">Reading the design…</p>
  if (error || !design) return <div className="notice error">{error ?? 'Could not read this version.'}</div>
  const sim = design.simulations.find((s) => s.name === picked) ?? design.simulations.find(simHasTimeSeries) ?? null
  const flagged = design.issues.filter((i) => i.severity !== 'info')
  const usable = design.simulations.some(simHasTimeSeries)
  return (
    <div className="stack">
      <dl className="kv">
        <dt>File</dt>
        <dd>
          {version.filename ?? 'entered by hand'} {design.openrocketVersion ? `(${design.openrocketVersion}, ${design.fileFormat})` : ''}
        </dd>
        <dt>Body</dt>
        <dd>
          {design.referenceDiameterM ? `${mToIn(design.referenceDiameterM).toFixed(2)} in diameter` : 'diameter unknown'}, {design.overallLengthM ? `${mToIn(design.overallLengthM).toFixed(1)} in long` : 'length unknown'}
        </dd>
        <dt>Stages</dt>
        <dd>{design.stages.map((s) => s.name).join(', ') || '–'}</dd>
      </dl>

      {flagged.length > 0 && (
        <div>
          <h3>Flagged</h3>
          <ul className="reasons">
            {flagged.map((i, k) => (
              <li key={k}>
                <Badge status={i.severity === 'error' ? 'fail' : 'warn'}>{i.severity}</Badge> {i.message} <span className="muted">({i.field})</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <h3>Motor configurations</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Configuration</th>
              <th>Motors</th>
            </tr>
          </thead>
          <tbody>
            {design.motorConfigs.map((c) => (
              <tr key={c.configId}>
                <td>
                  {configLabel(c)} {c.isDefault ? <span className="tag">default</span> : null}
                </td>
                <td>{c.motors.map(motorFullLabel).join(', ') || 'no motor'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h3>Recovery</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Device</th>
              <th className="num">Size</th>
              <th className="num">Cd</th>
              <th>Deploys</th>
            </tr>
          </thead>
          <tbody>
            {design.recoveryDevices.map((d) => (
              <tr key={d.componentId}>
                <td>
                  {d.name} <span className="tag">{d.kind}</span>
                </td>
                <td className="num">{d.kind === 'parachute' ? (d.diameterM ? `${mToIn(d.diameterM).toFixed(0)} in` : 'missing') : d.stripLengthM && d.stripWidthM ? `${mToIn(d.stripLengthM).toFixed(0)} × ${mToIn(d.stripWidthM).toFixed(1)} in` : 'missing'}</td>
                <td className="num">
                  {effectiveCd(d)?.toFixed(2) ?? '?'}
                  {d.cd === null ? ' auto' : ''}
                </td>
                <td>
                  {describeDeploy(d.deploy)}
                  {Object.keys(d.deployOverrides).length ? <span className="muted"> (+{Object.keys(d.deployOverrides).length} per-config)</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {design.massOverrides.length > 0 && (
        <>
          <h3>Mass overrides</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Component</th>
                  <th className="num">Mass</th>
                  <th className="num">CG</th>
                </tr>
              </thead>
              <tbody>
                {design.massOverrides.map((o, k) => (
                  <tr key={k}>
                    <td>
                      {o.componentName} <span className="tag">{o.componentType}</span>
                    </td>
                    <td className="num">{o.massKg !== null ? `${kgToLb(o.massKg).toFixed(3)} lb` : '–'}</td>
                    <td className="num">{o.cgM !== null ? `${mToIn(o.cgM).toFixed(2)} in` : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h3>Simulations</h3>
      <SimsTable design={design} picked={sim?.name ?? null} onPick={setPicked} />
      {sim && (
        <div>
          <small className="muted">
            {sim.name}: altitude over time (dashed lines: rail exit, burnout, apogee, deployments). {sim.branches[0] ? `${sim.branches[0].rawNames.length} columns saved.` : ''} Max {fmtFt(sim.summary?.maxAltitudeM ?? null)} at {sim.summary?.timeToApogeeS?.toFixed(1) ?? '?'} s.
          </small>
          <SimChart sim={sim} />
          <small className="muted">Descent rates are steady rates near the ground, measured from the sim's own drag (sea-level density). Weathercocking is the apogee's upwind offset per mph of wind. Total flight time {sim.summary?.flightTimeS ? `${sim.summary.flightTimeS.toFixed(0)} s` : '–'}.</small>
        </div>
      )}

      {version.source === 'ork' && (
        <details>
          <summary>Fill in missing values</summary>
          <FillIns version={version} design={design} />
        </details>
      )}
      {version.source === 'ork' && (!usable || version.manual.flight) && (
        <details open={!usable}>
          <summary>Flight values by hand</summary>
          <ManualFlightCard version={version} />
        </details>
      )}
    </div>
  )
}
