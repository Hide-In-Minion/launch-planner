/** Sites: pads (set by phone GPS or on the map), elevation, waiver, rails and drawn hazards. */

import type { Geometry } from 'geojson'
import { useLiveQuery } from 'dexie-react-hooks'
import { useCallback, useRef, useState } from 'react'
import { CircleMarker, Tooltip } from 'react-leaflet'
import { ftToM, mToFt } from '../../lib/units'
import { nowIso, type SiteRow } from '../../library/db'
import { shapeCount } from '../../sites/geojson'
import { HAZARD_KINDS, newHazard, siteFromJson, siteToJson, slugify, type Hazard, type HazardKind, type Pad, type Site } from '../../sites/site'
import { db } from '../appdb'
import { Card, Check, download, FileDrop, getGps, NumberField, SelectField, TextField } from '../components'
import { BaseMap } from '../map/BaseMap'
import { finishDrawing, HazardEditor, type DrawShape } from '../map/HazardEditor'
import type { L } from '../map/leaflet'
import { MapRef } from '../map/MapRef'
import { ClickToPick, FitTo } from '../map/overlays'

const save = (s: Site) => db.sites.put({ ...s, updatedAt: nowIso() } as SiteRow)

function newSite(name: string, near: Pad | null): SiteRow {
  return {
    id: `${slugify(name)}-${Date.now().toString(36)}`,
    name,
    description: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York',
    elevationM: 0,
    elevationPlaceholder: true,
    waiverCeilingM: 0,
    waiverReference: 'AGL',
    magneticDeclinationDeg: 0,
    pads: [{ name: 'Pad 1', lat: near?.lat ?? 44.83, lon: near?.lon ?? -73.15, placeholder: true }],
    rails: [6, 8, 10, 12].map((ft) => ({ name: `${ft} ft rail`, lengthM: ftToM(ft) })),
    railsPlaceholder: true,
    hazards: [],
    notes: '',
    updatedAt: nowIso(),
  }
}

export function SitesPage() {
  const sites = useLiveQuery(() => db.sites.toArray(), [], undefined)
  const [siteId, setSiteId] = useState<string | null>(null)
  const [hazardId, setHazardId] = useState<string | null>(null)
  const [draw, setDraw] = useState<DrawShape | null>(null)
  const [editing, setEditing] = useState(false)
  const [pickPad, setPickPad] = useState<number | null>(null)
  const [message, setMessage] = useState<{ kind: 'info' | 'error'; text: string } | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const onMap = useCallback((m: L.Map) => {
    mapRef.current = m
  }, [])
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
  const setHazard = (id: string, patch: Partial<Hazard>) => update({ hazards: site.hazards.map((h) => (h.id === id ? { ...h, ...patch } : h)) })
  const onGeometry = (id: string, g: Geometry | null) => setHazard(id, { geometry: g })
  const selectedHazard = site.hazards.find((h) => h.id === hazardId) ?? null

  async function gps(i: number) {
    setMessage({ kind: 'info', text: 'Getting a GPS fix…' })
    try {
      const pos = await getGps()
      setPad(i, { lat: +pos.coords.latitude.toFixed(6), lon: +pos.coords.longitude.toFixed(6), placeholder: false })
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

  const drawing = draw !== null && selectedHazard !== null
  const hint = pickPad !== null ? `Tap the map where ${site.pads[pickPad]?.name ?? 'the pad'} is` : drawing ? (draw === 'Marker' ? 'Tap to place the point' : draw === 'Line' ? 'Tap points along the line; tap the last point again to finish' : 'Tap the corners; tap the first point to close the area') : null
  const fitPoints: [number, number][] = site.pads.map((p) => [p.lat, p.lon])

  return (
    <div className="grid-2">
      <div>
        <Card
          title="Site"
          actions={
            <>
              <button type="button" className="small" onClick={() => { const name = prompt('Name of the new site?'); if (name) { const s = newSite(name, site.pads[0] ?? null); void save(s); setSiteId(s.id) } }}>
                New site
              </button>
              <button type="button" className="small" onClick={() => download(new Blob([JSON.stringify(siteToJson(site), null, 2)], { type: 'application/json' }), `${slugify(site.id)}.json`)}>
                Export
              </button>
            </>
          }
        >
          <div className="stack">
            {sites.length > 1 && <SelectField label="Site" value={site.id} options={sites.map((s) => ({ value: s.id, label: s.name }))} onChange={(v) => (setSiteId(v), setHazardId(null))} />}
            <TextField label="Name" value={site.name} onChange={(v) => update({ name: v })} />
            <div className="row">
              <NumberField label={site.elevationPlaceholder ? 'Field elevation (placeholder)' : 'Field elevation'} unit="ft MSL" value={mToFt(site.elevationM)} digits={0} onChange={(v) => update({ elevationM: ftToM(v ?? 0), elevationPlaceholder: false })} />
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
        <Card title="Pads">
          <div className="stack">
            {site.pads.map((p, i) => (
              <div key={i} className="card" style={{ padding: '0.75rem' }}>
                <div className="row">
                  <TextField label="Pad name" value={p.name} onChange={(v) => setPad(i, { name: v })} />
                </div>
                <div className="row">
                  <NumberField label="Latitude" value={p.lat} digits={6} onChange={(v) => v !== null && setPad(i, { lat: v, placeholder: false })} />
                  <NumberField label="Longitude" value={p.lon} digits={6} onChange={(v) => v !== null && setPad(i, { lon: v, placeholder: false })} />
                </div>
                {p.placeholder && <div className="notice">Placeholder location: set it before trusting the map.</div>}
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
            <button type="button" className="small" onClick={() => update({ pads: [...site.pads, { name: `Pad ${site.pads.length + 1}`, lat: site.pads[0]?.lat ?? 44.83, lon: site.pads[0]?.lon ?? -73.15, placeholder: true }] })}>
              Add a pad
            </button>
          </div>
        </Card>
        <Card title="Rails">
          <div className="stack">
            {site.railsPlaceholder && <div className="notice">Rail lengths are placeholders. Edit them to match the field's rails.</div>}
            {site.rails.map((r, i) => (
              <div className="row" key={i}>
                <TextField label="Rail" value={r.name} onChange={(v) => update({ rails: site.rails.map((x, j) => (j === i ? { ...x, name: v } : x)), railsPlaceholder: false })} />
                <NumberField label="Length" unit="ft" value={mToFt(r.lengthM)} digits={2} onChange={(v) => update({ rails: site.rails.map((x, j) => (j === i ? { ...x, lengthM: ftToM(v ?? 0) } : x)), railsPlaceholder: false })} />
                <button type="button" className="small danger" style={{ flex: '0 0 auto' }} onClick={() => update({ rails: site.rails.filter((_, j) => j !== i) })}>
                  Remove
                </button>
              </div>
            ))}
            <button type="button" className="small" onClick={() => update({ rails: [...site.rails, { name: 'New rail', lengthM: ftToM(8) }], railsPlaceholder: false })}>
              Add a rail
            </button>
          </div>
        </Card>
      </div>
      <div>
        <div className="map-wrap">
          <BaseMap center={[site.pads[0]?.lat ?? 44.83, site.pads[0]?.lon ?? -73.15]} zoom={16} className="map tall">
            <MapRef onMap={onMap} />
            <HazardEditor hazards={site.hazards} selectedId={hazardId} drawShape={drawing ? draw : null} editing={editing && !!selectedHazard} onGeometry={onGeometry} onDrawEnd={() => setDraw(null)} />
            {site.pads.map((p, i) => (
              <CircleMarker key={i} center={[p.lat, p.lon]} radius={8} pathOptions={{ color: '#000', weight: 2, fillColor: p.placeholder ? '#f59e0b' : '#ffffff', fillOpacity: 1 }}>
                <Tooltip permanent direction="top" offset={[0, -8]}>
                  {p.name}
                  {p.placeholder ? ' (placeholder)' : ''}
                </Tooltip>
              </CircleMarker>
            ))}
            <ClickToPick
              active={pickPad !== null}
              onPick={(lat, lon) => {
                if (pickPad === null) return
                setPad(pickPad, { lat: +lat.toFixed(6), lon: +lon.toFixed(6), placeholder: false })
                setPickPad(null)
              }}
            />
            <FitTo points={fitPoints} fitKey={site.id} />
          </BaseMap>
          {hint && <div className="map-hint">{hint}</div>}
        </div>
        {drawing && draw !== 'Marker' && (
          <div className="button-row" style={{ marginTop: '0.5rem' }}>
            <button type="button" className="primary" onClick={() => finishDrawing(mapRef.current, draw)}>
              Finish shape
            </button>
            <button type="button" onClick={() => setDraw(null)}>
              Cancel drawing
            </button>
          </div>
        )}
        <div style={{ height: '1rem' }} />
        <Card
          title="Hazards"
          actions={
            <SelectField
              label={<span className="sr-only">Add a hazard</span>}
              value=""
              options={[{ value: '', label: '+ Add a hazard…' }, ...Object.entries(HAZARD_KINDS).map(([k, v]) => ({ value: k, label: v.label }))]}
              onChange={(k) => {
                if (!k) return
                const h = newHazard(k as HazardKind, `${k}-${Date.now().toString(36)}`)
                update({ hazards: [...site.hazards, h] })
                setHazardId(h.id)
              }}
            />
          }
        >
          <p className="muted">Pick a hazard, then draw it: water as an area (so landing in it counts as inside), roads and tree lines as lines, buildings as areas or points. A hazard can hold several shapes.</p>
          <ul className="list">
            {site.hazards.map((h) => {
              const selected = h.id === hazardId
              const n = shapeCount(h.geometry)
              return (
                <li key={h.id} className={selected ? 'selected' : ''} onClick={() => !selected && (setHazardId(h.id), setEditing(false), setDraw(null))}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong>{h.name}</strong>
                    <span className="tag">{n ? `${n} shape${n === 1 ? '' : 's'}` : 'not drawn'}</span>
                  </div>
                  {selected && (
                    <div className="stack" style={{ marginTop: '0.6rem' }} onClick={(e) => e.stopPropagation()}>
                      <div className="row">
                        <TextField label="Name" value={h.name} onChange={(v) => setHazard(h.id, { name: v })} />
                        <SelectField label="Kind" value={h.kind} options={Object.entries(HAZARD_KINDS).map(([k, v]) => ({ value: k, label: v.label }))} onChange={(v) => setHazard(h.id, { kind: v as HazardKind })} />
                      </div>
                      <div className="row">
                        <NumberField label="Caution closer than" unit="ft" value={mToFt(h.warnM)} digits={0} onChange={(v) => setHazard(h.id, { warnM: ftToM(v ?? 0) })} />
                        <NumberField label="No-go closer than" unit="ft" value={mToFt(h.failM)} digits={0} onChange={(v) => setHazard(h.id, { failM: ftToM(v ?? 0) })} />
                      </div>
                      <TextField label="Notes" value={h.notes} onChange={(v) => setHazard(h.id, { notes: v })} />
                      <div className="button-row">
                        <button type="button" className="small primary" onClick={() => (setEditing(false), setDraw('Polygon'))}>
                          Draw area
                        </button>
                        <button type="button" className="small primary" onClick={() => (setEditing(false), setDraw('Line'))}>
                          Draw line
                        </button>
                        <button type="button" className="small" onClick={() => (setEditing(false), setDraw('Marker'))}>
                          Mark point
                        </button>
                        {n > 0 && <Check label="Edit shapes" checked={editing} onChange={(v) => (setDraw(null), setEditing(v))} />}
                        {n > 0 && (
                          <button type="button" className="small" onClick={() => confirm(`Clear every shape of ${h.name}?`) && setHazard(h.id, { geometry: null })}>
                            Clear shapes
                          </button>
                        )}
                        <button
                          type="button"
                          className="small danger"
                          onClick={() => {
                            if (confirm(`Delete the hazard ${h.name}?`)) {
                              update({ hazards: site.hazards.filter((x) => x.id !== h.id) })
                              setHazardId(null)
                            }
                          }}
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        </Card>
      </div>
    </div>
  )
}
