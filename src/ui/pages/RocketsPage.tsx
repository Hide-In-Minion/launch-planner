/** The rocket library: import .ork files, versions, manual entry, backup. */

import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { backupFilename, exportBackup, importBackup } from '../../library/backup'
import type { VersionRow } from '../../library/db'
import {
  checkImport,
  deleteRocket,
  deleteVersion,
  listRockets,
  renameRocket,
  saveImport,
  saveManual,
  setRocketNotes,
  setTuning,
  versionLabel,
  versionsOf,
  type ImportCheck,
} from '../../library/library'
import { compareSummaries } from '../../library/summary'
import { OrkFormatError } from '../../ork/loader'
import { db, ensureDefaults } from '../appdb'
import { Card, download, FileDrop, SelectField, TextField } from '../components'
import { ManualRocketForm } from '../rockets/forms'
import { VersionDetail } from '../rockets/VersionDetail'

interface Pending {
  data: ArrayBuffer
  filename: string
  check: ImportCheck
}

function ImportReview({ p, onDone, onCancel }: { p: Pending; onDone: (rocketId: number) => void; onCancel: () => void }) {
  const { design, existing, duplicate } = p.check
  const flagged = design.issues.filter((i) => i.severity !== 'info')
  const save = async (rocketId: number | null) => {
    const v = await saveImport(db, p.data, p.filename, { rocketId, check: p.check })
    onDone(v.rocketId)
  }
  return (
    <div className="stack">
      <p>
        <strong>{design.name}</strong> — {design.openrocketVersion ?? 'OpenRocket'} ({design.fileFormat}), {design.motorConfigs.length} motor configuration{design.motorConfigs.length === 1 ? '' : 's'},{' '}
        {design.recoveryDevices.length} recovery device{design.recoveryDevices.length === 1 ? '' : 's'}, {design.simulations.length} simulation{design.simulations.length === 1 ? '' : 's'}.
      </p>
      {flagged.length > 0 && (
        <div className="notice">
          <strong>Missing or questionable ({flagged.length}):</strong>
          <ul className="reasons">
            {flagged.map((i, k) => (
              <li key={k}>{i.message}</li>
            ))}
          </ul>
          You can fill these in after saving.
        </div>
      )}
      {duplicate && <div className="notice info">This exact file is already in your library ({versionLabel(duplicate)}).</div>}
      {existing ? (
        <>
          <div className="notice info">
            A rocket called <strong>{existing.name}</strong> is already in your library. Save this file as its next version?
          </div>
          <div className="button-row">
            <button type="button" className="primary" onClick={() => void save(existing.id!)}>
              Save as a new version of {existing.name}
            </button>
            <button type="button" onClick={() => void save(null)}>
              Save as a separate rocket
            </button>
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="button-row">
          <button type="button" className="primary" onClick={() => void save(null)}>
            Save to library
          </button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
    </div>
  )
}

function CompareVersions({ versions }: { versions: VersionRow[] }) {
  const [a, setA] = useState(String(versions[versions.length - 2]?.id ?? ''))
  const [b, setB] = useState(String(versions[versions.length - 1]?.id ?? ''))
  const [onlyChanged, setOnlyChanged] = useState(true)
  const va = versions.find((v) => String(v.id) === a)
  const vb = versions.find((v) => String(v.id) === b)
  const rows = va && vb ? compareSummaries(va.summary, vb.summary).filter((r) => !onlyChanged || r.changed) : []
  const fmt = (v: unknown) => (v === undefined || v === null ? '–' : Array.isArray(v) ? v.join(', ') : String(v))
  const options = versions.map((v) => ({ value: String(v.id), label: versionLabel(v) }))
  return (
    <div className="stack">
      <div className="row">
        <SelectField label="Compare" value={a} options={options} onChange={setA} />
        <SelectField label="with" value={b} options={options} onChange={setB} />
      </div>
      <label className="check">
        <input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} /> Only what changed
      </label>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Value</th>
              <th>{va ? `v${va.versionNo}` : ''}</th>
              <th>{vb ? `v${vb.versionNo}` : ''}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.field} className={r.changed ? 'changed' : ''}>
                <td>{r.field}</td>
                <td>{fmt(r.a)}</td>
                <td>{fmt(r.b)}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={3} className="muted">
                  No differences.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function RocketDetail({ rocketId, onDeleted }: { rocketId: number; onDeleted: () => void }) {
  const rocket = useLiveQuery(() => db.rockets.get(rocketId), [rocketId])
  const versions = useLiveQuery(() => versionsOf(db, rocketId), [rocketId], [] as VersionRow[])
  const [versionId, setVersionId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setVersionId(null)
  }, [rocketId])
  if (!rocket) return null
  const version = versions.find((v) => v.id === versionId) ?? versions[versions.length - 1]
  const tuned = rocket.tuning.descentRateFactor !== 1 || rocket.tuning.weathercockFactor !== 1
  return (
    <>
      <Card
        title={rocket.name}
        actions={
          <button
            type="button"
            className="small danger"
            onClick={() => {
              if (confirm(`Delete ${rocket.name}, all ${versions.length} version(s) and its flight log? This can't be undone.`)) void deleteRocket(db, rocketId).then(onDeleted)
            }}
          >
            Delete rocket
          </button>
        }
      >
        <div className="stack">
          <div className="row">
            <TextField
              label="Name"
              value={rocket.name}
              onChange={(v) => {
                setError(null)
                renameRocket(db, rocketId, v).catch((e) => setError(e.message))
              }}
            />
          </div>
          {error && <div className="notice error">{error}</div>}
          <TextField label="Notes" value={rocket.notes} multiline onChange={(v) => void setRocketNotes(db, rocketId, v)} />
          {tuned && (
            <div className="notice info">
              Tuned from the flight log: descent rate ×{rocket.tuning.descentRateFactor.toFixed(3)}, weathercocking ×{rocket.tuning.weathercockFactor.toFixed(3)}.{' '}
              <button type="button" className="small" onClick={() => void setTuning(db, rocketId, { descentRateFactor: 1, weathercockFactor: 1 })}>
                Reset to the simulation
              </button>
            </div>
          )}
          <h3>Versions</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Version</th>
                  <th>Source</th>
                  <th>Saved</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {[...versions].reverse().map((v) => (
                  <tr key={v.id} className={`clickable${v.id === version?.id ? ' selected' : ''}`} onClick={() => setVersionId(v.id!)}>
                    <td>v{v.versionNo}</td>
                    <td>{v.filename ?? 'entered by hand'}</td>
                    <td>{v.uploadedAt.slice(0, 10)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {v.orkData && (
                        <button
                          type="button"
                          className="small"
                          onClick={(e) => {
                            e.stopPropagation()
                            download(new Blob([v.orkData!], { type: 'application/octet-stream' }), v.filename ?? `${rocket.name}.ork`)
                          }}
                        >
                          Download .ork
                        </button>
                      )}{' '}
                      {versions.length > 1 && (
                        <button
                          type="button"
                          className="small danger"
                          onClick={(e) => {
                            e.stopPropagation()
                            if (confirm(`Delete ${versionLabel(v)}?`)) void deleteVersion(db, v.id!)
                          }}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {versions.length > 1 && (
            <details>
              <summary>Compare versions</summary>
              <CompareVersions versions={versions} />
            </details>
          )}
        </div>
      </Card>
      {version && (
        <Card title={`v${version.versionNo}: what's in it`}>
          <VersionDetail key={version.id} version={version} />
        </Card>
      )}
    </>
  )
}

export function RocketsPage() {
  const rockets = useLiveQuery(() => listRockets(db), [], undefined)
  const [selected, setSelected] = useState<number | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [manual, setManual] = useState(false)
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const current = rockets?.find((r) => r.id === selected) ?? rockets?.[0] ?? null

  async function onFile(f: File) {
    setMessage(null)
    try {
      const data = await f.arrayBuffer()
      setPending({ data, filename: f.name, check: await checkImport(db, data, f.name) })
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof OrkFormatError ? e.message : `Couldn't read ${f.name}: ${e instanceof Error ? e.message : String(e)}` })
    }
  }

  async function onBackup(f: File) {
    setMessage(null)
    try {
      const data = JSON.parse(await f.text())
      if (!confirm('Replace everything in this browser (rockets, sites, flight log, settings) with this backup?')) return
      const n = await importBackup(db, data)
      await ensureDefaults()
      setMessage({ kind: 'info', text: `Restored ${n.rockets} rockets (${n.versions} versions), ${n.sites} sites and ${n.flights} flights.` })
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
    }
  }

  return (
    <div className="grid-2">
      <div>
        <Card title="Add a rocket">
          <div className="stack">
            <FileDrop accept=".ork,application/octet-stream,application/zip,application/gzip,application/xml" label="Import an OpenRocket .ork file" hint="Save it in OpenRocket with simulation data, so descent rates and weathercocking come from your sims." onFile={(f) => void onFile(f)} />
            {pending && <ImportReview p={pending} onCancel={() => setPending(null)} onDone={(id) => (setPending(null), setSelected(id), setMessage({ kind: 'info', text: 'Saved.' }))} />}
            {message && <div className={`notice ${message.kind}`}>{message.text}</div>}
            {!manual ? (
              <button type="button" onClick={() => setManual(true)}>
                Enter a rocket by hand
              </button>
            ) : (
              <ManualRocketForm
                onCancel={() => setManual(false)}
                onSave={async (r) => {
                  const v = await saveManual(db, r)
                  setManual(false)
                  setSelected(v.rocketId)
                }}
              />
            )}
          </div>
        </Card>
        <Card title="Your rockets">
          {rockets === undefined ? (
            <p className="muted">Loading…</p>
          ) : rockets.length ? (
            <ul className="list">
              {rockets.map((r) => (
                <li key={r.id} className={current?.id === r.id ? 'selected' : ''} onClick={() => setSelected(r.id)}>
                  <strong>{r.name}</strong>
                  <br />
                  <small className="muted">
                    {r.versionCount} version{r.versionCount === 1 ? '' : 's'}
                  </small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">None yet.</p>
          )}
        </Card>
        <Card title="Backup">
          <div className="stack">
            <p className="muted">Everything is saved in this browser only. Export a backup to keep a copy or to move it to your phone or another computer.</p>
            <button type="button" onClick={() => void exportBackup(db).then((b) => download(new Blob([JSON.stringify(b)], { type: 'application/json' }), backupFilename()))}>
              Export backup (.json)
            </button>
            <FileDrop accept=".json,application/json" label="Restore a backup" onFile={(f) => void onBackup(f)} />
          </div>
        </Card>
      </div>
      <div>{current ? <RocketDetail rocketId={current.id} onDeleted={() => setSelected(null)} /> : <Card title="No rocket selected">Import an .ork file or enter a rocket by hand.</Card>}</div>
    </div>
  )
}
