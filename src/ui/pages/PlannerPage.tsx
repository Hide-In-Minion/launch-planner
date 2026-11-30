/** The launch-day planner: pick rocket, site and hour; see the verdict, map and checks. */

import { useState } from 'react'
import { Link } from 'react-router'
import { mToFt } from '../../lib/units'
import { predictionRecord } from '../../library/flightlog'
import { logFlight, versionLabel } from '../../library/library'
import { configLabel, designConfig } from '../../ork/models'
import { db } from '../appdb'
import { Card, SelectField } from '../components'
import { PlanMap } from '../planner/PlanMap'
import { ChecksTable, DescentTable, HourlyTable, SettingsPanel, Verdict, WindTable } from '../planner/panels'
import { WeatherPanel } from '../planner/weather'
import { RocketBasics } from '../planner/basics'
import { usePlanner } from '../planner/usePlanner'

export function PlannerPage() {
  const pl = usePlanner()
  const [toast, setToast] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!pl.prefsLoaded || pl.rockets === undefined || pl.sites === undefined) return <p className="muted">Loading…</p>

  const { rockets, rocket, versions, version, sims, sim, site, pad, rail, selectedPlan, design } = pl
  const selectedHour = pl.hours.find((h) => h.timeMs === pl.selectedMs) ?? null
  const flash = (msg: string) => {
    setToast(msg)
    setTimeout(() => setToast(null), 4000)
  }

  async function logIt() {
    if (!selectedPlan || !pl.selection || !rocket || !version?.id || !site) return
    const rec = predictionRecord(selectedPlan, pl.selection, site, rail, sim?.configId ?? null)
    const cfg = design ? designConfig(design, sim?.configId ?? null) : null
    await logFlight(db, rocket.id, version.id, {
      siteId: site.id,
      plannedFor: rec.plannedFor,
      configLabel: cfg ? configLabel(cfg) : 'manual',
      simName: sim?.simName ?? 'manual',
      prediction: rec,
    })
    flash('Saved to the flight log. Record what actually happened on the Flights page.')
  }

  async function report() {
    if (!selectedPlan || !pl.selection || !site || !pad) return
    setBusy(true)
    try {
      const { makeReport } = await import('../../report/report')
      await makeReport({ plan: selectedPlan, plans: pl.plans, selection: pl.selection, site, pad, rail, spreads: pl.prefs.spreads, tz: pl.tz })
    } catch (e) {
      flash(`Couldn't make the PDF: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {!rockets.length && (
        <Card title="Start here">
          <p>
            Add a rocket first: <Link to="/rockets">import an OpenRocket .ork file or enter one by hand</Link>. Then pick your site and the hour you want to fly.
          </p>
        </Card>
      )}
      {toast && <div className="notice info" style={{ marginBottom: '1rem' }}>{toast}</div>}
      <div className="grid-2">
        <div>
          <Card title="Rocket">
            <div className="stack">
              <SelectField
                label="Rocket"
                value={String(rocket?.id ?? '')}
                options={rockets.length ? rockets.map((r) => ({ value: String(r.id), label: r.name })) : [{ value: '', label: 'No rockets yet' }]}
                onChange={(v) => pl.update({ rocketId: Number(v), versionId: null, simKey: null })}
                disabled={!rockets.length}
              />
              {versions && versions.length > 1 && (
                <SelectField
                  label="Version"
                  value={String(version?.id ?? '')}
                  options={[...versions].reverse().map((v) => ({ value: String(v.id), label: versionLabel(v) }))}
                  onChange={(v) => pl.update({ versionId: Number(v), simKey: null })}
                />
              )}
              {sims.length > 0 && <SelectField label="Simulation (motor and conditions)" value={sim?.key ?? ''} options={sims.map((o) => ({ value: o.key, label: o.label, group: o.group }))} onChange={(v) => pl.update({ simKey: v })} />}
              {pl.selection && <RocketBasics a={pl.selection.analysis} elevationM={site?.elevationM ?? 0} />}
              {pl.designLoading && <small className="muted">Reading the design…</small>}
              {pl.designError && <div className="notice error">{pl.designError}</div>}
              {pl.selectionError && (
                <div className="notice">
                  {pl.selectionError} <Link to="/rockets">Open the rocket</Link>
                </div>
              )}
              {rocket && (rocket.tuning.descentRateFactor !== 1 || rocket.tuning.weathercockFactor !== 1) && (
                <small className="muted">
                  Tuned from the flight log: descent ×{rocket.tuning.descentRateFactor.toFixed(2)}, weathercocking ×{rocket.tuning.weathercockFactor.toFixed(2)}
                </small>
              )}
            </div>
          </Card>
          <Card title="Site">
            {site ? (
              <div className="stack">
                <SelectField label="Site" value={site.id} options={pl.sites.map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => pl.update({ siteId: v, padName: null, railName: null })} />
                <div className="row">
                  {site.pads.length > 1 && <SelectField label="Pad" value={pad?.name ?? ''} options={site.pads.map((p) => ({ value: p.name, label: p.name }))} onChange={(v) => pl.update({ padName: v })} />}
                  {site.rails.length > 0 && (
                    <SelectField
                      label="Rail"
                      value={rail?.name ?? ''}
                      options={site.rails.map((r) => ({ value: r.name, label: `${r.name} (${mToFt(r.lengthM).toFixed(0)} ft)` }))}
                      onChange={(v) => pl.update({ railName: v })}
                    />
                  )}
                </div>
              </div>
            ) : (
              <p>
                No sites. <Link to="/sites">Add one</Link>.
              </p>
            )}
          </Card>
          <Card title="Weather">
            <WeatherPanel pl={pl} />
          </Card>
        </div>
        <div>
          <Card
            title="Go / no-go"
            actions={
              selectedPlan?.prediction ? (
                <>
                  <button type="button" className="small" onClick={() => void logIt()}>
                    Log this flight
                  </button>
                  <button type="button" className="small primary" onClick={() => void report()} disabled={busy}>
                    {busy ? 'Making PDF…' : 'PDF report'}
                  </button>
                </>
              ) : null
            }
          >
            {selectedPlan ? (
              <Verdict plan={selectedPlan} tz={pl.tz} mcProgress={pl.mc.plan === selectedPlan || pl.mc.progress ? pl.mc.progress : null} />
            ) : (
              <p className="muted">
                {!rockets.length ? 'Add a rocket to see a prediction.' : pl.forecast.loading ? 'Getting the forecast…' : 'No forecast hours yet. Type the wind you measure under Weather.'}
              </p>
            )}
            {pl.mc.error && <div className="notice error">Monte Carlo failed: {pl.mc.error}</div>}
          </Card>
          {site && pad && <PlanMap site={site} pad={pad} plan={selectedPlan} showCloud={pl.prefs.showCloud} />}
          <div style={{ height: '1rem' }} />
          {pl.hours.length > 0 && (
            <Card title="Hour by hour">
              <HourlyTable hours={pl.hours} plans={pl.plans} selectedMs={pl.selectedMs} tz={pl.tz} onSelect={(ms) => pl.update({ hourMs: ms })} progress={pl.hourlyProgress} />
            </Card>
          )}
          {selectedPlan && (
            <Card title="Checks">
              <ChecksTable plan={selectedPlan} />
            </Card>
          )}
          {selectedPlan?.prediction && site && (
            <Card title="Descent">
              <DescentTable plan={selectedPlan} elevationM={site.elevationM} />
            </Card>
          )}
          {selectedHour && (
            <Card title="Winds aloft">
              <WindTable conditions={selectedHour} topM={selectedPlan?.prediction?.apogee.altitudeM ?? 3048} />
            </Card>
          )}
          <Card>
            <details>
              <summary>Settings: Monte Carlo spreads and go/no-go thresholds</summary>
              <div style={{ marginTop: '0.75rem' }}>
                <SettingsPanel pl={pl} />
              </div>
            </details>
          </Card>
        </div>
      </div>
    </>
  )
}
