/** Sites: pads (set by phone GPS or on the map), elevation, waiver and rails. */

import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { CircleMarker, Tooltip } from 'react-leaflet'
import { ftToM, mToFt } from '../../lib/units'
import { nowIso, type SiteRow } from '../../library/db'
import { siteFromJson, siteToJson, slugify, type Pad, type Site } from '../../sites/site'
import { db } from '../appdb'
import { Card, download, FileDrop, getGps, NumberField, SelectField, TextField } from '../components'
import { BaseMap } from '../map/BaseMap'
import { ClickToPick, FitTo } from '../map/overlays'

const save = (s: Site) => db.sites.put({ ...s, updatedAt: nowIso() } as SiteRow)

function newSite(name: string, near: Pad | null): SiteRow {
  return {
    id: `${slugify(name)}-${Date.now().toString(36)}`,
    name,
    description: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York',
    elevationM: 0,
    waiverCeilingM: 0,
    waiverReference: 'AGL',
    magneticDeclinationDeg: 0,
    pads: [{ name: 'Pad 1', lat: near?.lat ?? 44.83, lon: near?.lon ?? -73.15 }],
    rails: [6, 8, 10, 12].map((ft) => ({ name: `${ft} ft rail`, lengthM: ftToM(ft) })),
    notes: '',
    updatedAt: nowIso(),
  }
}

export function SitesPage() {
  const sites = useLiveQuery(() => db.sites.toArray(), [], undefined)
  const [siteId, setSiteId] = useState<string | null>(null)
  const [pickPad, setPickPad] = useState<number | null>(null)
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const site = sites?.find((s) => s.id === siteId) ?? sites?.[0] ?? null
  if (sites === undefined) return <p className="muted">Loading…</p>
  if (!site) {
    return (
      <Card title="No sites">
        <button type="button" className="primary" onClick={() => void save(newSite('My field', null))}>
          Add a site
        </button>
      </Card>
    )
  }
  const update = (patch: Partial<Site>) => void save({ ...site, ...patch })
  const setPad = (i: number, patch: Partial<Pad>) => update({ pads: site.pads.map((p, j) => (j === i ? { ...p, ...patch } : p)) })

  async function gps(i: number) {
    setMessage({ kind: 'info', text: 'Getting a GPS fix…' })
    try {
      const pos = await getGps()
      setPad(i, { lat: +pos.coords.latitude.toFixed(6), lon: +pos.coords.longitude.toFixed(6) })
      const alt = pos.coords.altitude
      setMessage({
        kind: 'info',
        text: `Pad set from GPS (±${Math.round(mToFt(pos.coords.accuracy))} ft).${alt !== null ? ` GPS altitude ${Math.round(mToFt(alt))} ft: check it against a map before using it as the field elevation.` : ''}`,
      })
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : String(e) })
    }
  }

  async function importSite(f: File) {
    try {
      const s = siteFromJson(JSON.parse(await f.text()))
      if (sites!.some((x) => x.id === s.id) && !confirm(`Replace the existing site "${s.name}"?`)) return
      await save(s)
      setSiteId(s.id)
      setMessage({ kind: 'info', text: `Imported ${s.name}.` })
    } catch (e) {
      setMessage({ kind: 'error', text: `Couldn't import that site file: ${e instanceof Error ? e.message : String(e)}` })
    }
  }

  const fitPoints: [number, number][] = site.pads.map((p) => [p.lat, p.lon])

  return (
    <div className="grid-2">
      <div>
        <Card
          title="Site"
          actions={
            <>
              <button
                type="button"
                className="small"
                onClick={() => {
                  const name = prompt('Name of the new site?')
                  if (name) {
                    const s = newSite(name, site.pads[0] ?? null)
                    void save(s)
                    setSiteId(s.id)
                  }
                }}
              >
                New site
              </button>
              <button type="button" className="small" onClick={() => download(new Blob([JSON.stringify(siteToJson(site), null, 2)], { type: 'application/json' }), `${slugify(site.id)}.json`)}>
                Export
              </button>
            </>
          }
        >
          <div className="stack">
            {sites.length > 1 && <SelectField label="Site" value={site.id} options={sites.map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => setSiteId(v)} />}
            <TextField label="Name" value={site.name} onChange={(v) => update({ name: v })} />
            <div className="row">
              <NumberField label="Field elevation" unit="ft MSL" value={mToFt(site.elevationM)} digits={0} onChange={(v) => update({ elevationM: ftToM(v ?? 0) })} />
              <NumberField label="Magnetic declination (E +, W −)" unit="°" value={site.magneticDeclinationDeg} onChange={(v) => update({ magneticDeclinationDeg: v ?? 0 })} />
            </div>
            <div className="row">
              <NumberField label="Waiver ceiling" unit="ft" value={mToFt(site.waiverCeilingM)} digits={0} onChange={(v) => update({ waiverCeilingM: ftToM(v ?? 0) })} />
              <SelectField label="Measured" value={site.waiverReference} options={[{ value: 'AGL', label: 'above the field (AGL)' }, { value: 'MSL', label: 'above sea level (MSL)' }]} onChange={(v) => update({ waiverReference: v as 'AGL' | 'MSL' })} />
            </div>
            <TextField label="Time zone" value={site.timezone} onChange={(v) => update({ timezone: v || 'America/New_York' })} />
            <TextField label="Notes" value={site.notes} multiline onChange={(v) => update({ notes: v })} />
            {message && <div className={`notice ${message.kind}`}>{message.text}</div>}
            <FileDrop accept=".json,application/json" label="Import a site file" hint="Same format as Export (feet), and the Python planner's config/sites files." onFile={(f) => void importSite(f)} />
            {sites.length > 1 && (
              <button type="button" className="small danger" onClick={() => confirm(`Delete the site "${site.name}"?`) && void db.sites.delete(site.id).then(() => setSiteId(null))}>
                Delete this site
              </button>
            )}
          </div>
        </Card>
        <Card title="Rails">
          <div className="stack">
            {site.rails.map((r, i) => (
              <div className="row" key={i}>
                <TextField label="Rail" value={r.name} onChange={(v) => update({ rails: site.rails.map((x, j) => (j === i ? { ...x, name: v } : x)) })} />
                <NumberField label="Length" unit="ft" value={mToFt(r.lengthM)} digits={2} onChange={(v) => update({ rails: site.rails.map((x, j) => (j === i ? { ...x, lengthM: ftToM(v ?? 0) } : x)) })} />
                <button type="button" className="small danger" style={{ flex: '0 0 auto' }} onClick={() => update({ rails: site.rails.filter((_, j) => j !== i) })}>
                  Remove
                </button>
              </div>
            ))}
            <button type="button" className="small" onClick={() => update({ rails: [...site.rails, { name: 'New rail', lengthM: ftToM(8) }] })}>
              Add a rail
            </button>
          </div>
        </Card>
      </div>
      <div>
        <div className="map-wrap">
          <BaseMap center={[site.pads[0]?.lat ?? 44.83, site.pads[0]?.lon ?? -73.15]} zoom={16} className="map tall">
            {site.pads.map((p, i) => (
              <CircleMarker key={i} center={[p.lat, p.lon]} radius={8} pathOptions={{ color: '#000', weight: 2, fillColor: '#ffffff', fillOpacity: 1 }}>
                <Tooltip permanent direction="top" offset={[0, -8]}>
                  {p.name}
                </Tooltip>
              </CircleMarker>
            ))}
            <ClickToPick
              active={pickPad !== null}
              onPick={(lat, lon) => {
                if (pickPad === null) return
                setPad(pickPad, { lat: +lat.toFixed(6), lon: +lon.toFixed(6) })
                setPickPad(null)
              }}
            />
            <FitTo points={fitPoints} fitKey={site.id} />
          </BaseMap>
          {pickPad !== null && <div className="map-hint">Tap the map where {site.pads[pickPad]?.name ?? 'the pad'} is</div>}
        </div>
        <div style={{ height: '1rem' }} />
        <Card title="Pads">
          <div className="stack">
            {site.pads.map((p, i) => (
              <div key={i} className="card" style={{ padding: '0.75rem' }}>
                <div className="row">
                  <TextField label="Pad name" value={p.name} onChange={(v) => setPad(i, { name: v })} />
                </div>
                <div className="row">
                  <NumberField label="Latitude" value={p.lat} digits={6} onChange={(v) => v !== null && setPad(i, { lat: v })} />
                  <NumberField label="Longitude" value={p.lon} digits={6} onChange={(v) => v !== null && setPad(i, { lon: v })} />
                </div>
                <div className="button-row" style={{ marginTop: '0.5rem' }}>
                  <button type="button" className="small primary" onClick={() => void gps(i)}>
                    Use my GPS
                  </button>
                  <button type="button" className="small" onClick={() => setPickPad(pickPad === i ? null : i)}>
                    {pickPad === i ? 'Cancel' : 'Pick on map'}
                  </button>
                  {site.pads.length > 1 && (
                    <button type="button" className="small danger" onClick={() => update({ pads: site.pads.filter((_, j) => j !== i) })}>
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
            <button type="button" className="small" onClick={() => update({ pads: [...site.pads, { name: `Pad ${site.pads.length + 1}`, lat: site.pads[0]?.lat ?? 44.83, lon: site.pads[0]?.lon ?? -73.15 }] })}>
              Add a pad
            </button>
          </div>
        </Card>
      </div>
    </div>
  )
}
