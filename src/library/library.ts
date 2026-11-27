/**
 * Rocket library: imported designs with their original .ork files, version history, hand
 * fill-ins, per-rocket tuning, and the flight log.
 *
 * The original .ork stays the source of truth. The database keeps a summary of the
 * extracted values (for listing and comparing versions) and anything typed in by hand.
 * Uploading a file whose design name matches an existing rocket offers to save it as that
 * rocket's next version.
 */

import { analyzeSimulation, type WeathercockCalibration } from '../ork/flightdata'
import { configLabel, designConfig, designSimulation, simHasTimeSeries, type RocketDesign } from '../ork/models'
import { parseOrkBytes, type XmlParser } from '../ork/parser'
import { mToFt } from '../lib/units'
import { NO_TUNING, type Tuning } from '../model/predict'
import { weathercockFromCalibrations } from '../model/weathercock'
import type { RocketSelection } from '../planner/planner'
import { nowIso, type FlightRow, type PlannerDB, type RocketRow, type VersionRow } from './db'
import type { ActualRecord, PredictionRecord } from './flightlog'
import { applyFills, manualAnalysis, manualDesign, type Fills, type ManualFlight, type ManualRocket } from './manual'
import { designSummary, type SummaryObject } from './summary'

export interface RocketListing extends RocketRow {
  id: number
  versionCount: number
  latestVersionId: number | null
}

export const versionLabel = (v: VersionRow): string => `v${v.versionNo} (${v.filename ?? 'manual entry'}, ${v.uploadedAt.slice(0, 10)})`

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  const digest = await crypto.subtle.digest('SHA-256', bytes.slice().buffer as ArrayBuffer)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export async function listRockets(db: PlannerDB): Promise<RocketListing[]> {
  const [rockets, versions] = await Promise.all([db.rockets.toArray(), db.versions.toArray()])
  return rockets
    .map((r) => {
      const vs = versions.filter((v) => v.rocketId === r.id)
      return { ...r, id: r.id!, versionCount: vs.length, latestVersionId: vs.length ? Math.max(...vs.map((v) => v.id!)) : null }
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

export const findRocket = (db: PlannerDB, name: string) => db.rockets.where('nameLower').equals(name.trim().toLowerCase()).first()

async function createRocket(db: PlannerDB, name: string): Promise<number> {
  const base = name.trim() || 'Unnamed rocket'
  let candidate = base
  for (let n = 2; await findRocket(db, candidate); n++) candidate = `${base} (${n})`
  return (await db.rockets.add({ name: candidate, nameLower: candidate.toLowerCase(), createdAt: nowIso(), tuning: { ...NO_TUNING }, notes: '' })) as number
}

export async function renameRocket(db: PlannerDB, rocketId: number, name: string): Promise<void> {
  const clash = await findRocket(db, name)
  if (clash && clash.id !== rocketId) throw new Error(`There is already a rocket called "${clash.name}".`)
  await db.rockets.update(rocketId, { name: name.trim(), nameLower: name.trim().toLowerCase() })
}

export const setTuning = (db: PlannerDB, rocketId: number, tuning: Tuning) => db.rockets.update(rocketId, { tuning })
export const setRocketNotes = (db: PlannerDB, rocketId: number, notes: string) => db.rockets.update(rocketId, { notes })

export async function deleteRocket(db: PlannerDB, rocketId: number): Promise<void> {
  await db.transaction('rw', db.rockets, db.versions, db.flights, async () => {
    await db.flights.where('rocketId').equals(rocketId).delete()
    await db.versions.where('rocketId').equals(rocketId).delete()
    await db.rockets.delete(rocketId)
  })
}

export const versionsOf = (db: PlannerDB, rocketId: number) => db.versions.where('rocketId').equals(rocketId).sortBy('versionNo')

export async function getVersion(db: PlannerDB, versionId: number): Promise<VersionRow> {
  const v = await db.versions.get(versionId)
  if (!v) throw new Error(`No version ${versionId}`)
  return v
}

export async function deleteVersion(db: PlannerDB, versionId: number): Promise<void> {
  await db.transaction('rw', db.versions, db.flights, async () => {
    await db.flights.where('versionId').equals(versionId).modify({ versionId: null })
    await db.versions.delete(versionId)
  })
}

export interface ImportCheck {
  design: RocketDesign
  summary: SummaryObject
  sha256: string
  /** A rocket with the same name is already in the library. */
  existing: RocketRow | null
  /** This exact file was already imported. */
  duplicate: VersionRow | null
}

/** Parse an upload and say what saving it would do (new rocket, new version, or duplicate). */
export async function checkImport(db: PlannerDB, data: ArrayBuffer | Uint8Array, filename: string, xmlParser?: XmlParser): Promise<ImportCheck> {
  const design = await parseOrkBytes(data instanceof Uint8Array ? data : new Uint8Array(data), filename, xmlParser)
  const sha = await sha256Hex(data)
  return {
    design,
    summary: designSummary(design),
    sha256: sha,
    existing: (await findRocket(db, design.name)) ?? null,
    duplicate: (await db.versions.where('sha256').equals(sha).first()) ?? null,
  }
}

async function nextVersionNo(db: PlannerDB, rocketId: number): Promise<number> {
  const vs = await db.versions.where('rocketId').equals(rocketId).toArray()
  return vs.reduce((m, v) => Math.max(m, v.versionNo), 0) + 1
}

const toArrayBuffer = (data: ArrayBuffer | Uint8Array): ArrayBuffer =>
  data instanceof Uint8Array ? (data.slice().buffer as ArrayBuffer) : data.slice(0)

/** Save an upload. rocketId null creates a new rocket; otherwise it's that rocket's next version. */
export async function saveImport(
  db: PlannerDB,
  data: ArrayBuffer | Uint8Array,
  filename: string,
  opts: { rocketId?: number | null; notes?: string; check?: ImportCheck; xmlParser?: XmlParser } = {},
): Promise<VersionRow> {
  const check = opts.check ?? (await checkImport(db, data, filename, opts.xmlParser))
  const rocketId = opts.rocketId ?? (await createRocket(db, check.design.name))
  const row: VersionRow = {
    rocketId,
    versionNo: await nextVersionNo(db, rocketId),
    uploadedAt: nowIso(),
    source: 'ork',
    filename,
    sha256: check.sha256,
    orkData: toArrayBuffer(data),
    summary: check.summary,
    manual: {},
    notes: opts.notes ?? '',
  }
  row.id = (await db.versions.add(row)) as number
  return row
}

export async function saveManual(db: PlannerDB, rocket: ManualRocket, opts: { rocketId?: number | null; notes?: string } = {}): Promise<VersionRow> {
  const design = manualDesign(rocket)
  const rocketId = opts.rocketId ?? (await createRocket(db, rocket.name))
  const summary = designSummary(design)
  summary['apogee (ft)'] = Math.round(mToFt(rocket.flight.apogeeM))
  const row: VersionRow = {
    rocketId,
    versionNo: await nextVersionNo(db, rocketId),
    uploadedAt: nowIso(),
    source: 'manual',
    filename: null,
    sha256: null,
    orkData: null,
    summary,
    manual: { rocket: structuredClone(rocket) },
    notes: opts.notes ?? '',
  }
  row.id = (await db.versions.add(row)) as number
  return row
}

/** Store hand fill-ins for an .ork version. */
export async function setFills(db: PlannerDB, versionId: number, fills: Fills): Promise<void> {
  const v = await getVersion(db, versionId)
  await db.versions.update(versionId, { manual: { ...v.manual, fills } })
}

/** Hand-entered flight values for an .ork file that has no usable simulation (null clears them). */
export async function setManualFlight(db: PlannerDB, versionId: number, flight: ManualFlight | null): Promise<void> {
  const v = await getVersion(db, versionId)
  const manual = { ...v.manual }
  if (flight) manual.flight = flight
  else delete manual.flight
  await db.versions.update(versionId, { manual })
}

export async function loadDesign(db: PlannerDB, versionId: number, xmlParser?: XmlParser): Promise<RocketDesign> {
  const v = await getVersion(db, versionId)
  if (v.source === 'manual') return manualDesign(v.manual.rocket!)
  const design = await parseOrkBytes(new Uint8Array(v.orkData!), v.filename, xmlParser)
  return applyFills(design, v.manual.fills)
}

/** Everything the planner needs for one rocket version, motor configuration and simulation. */
export async function selection(
  db: PlannerDB,
  versionId: number,
  configId: string | null,
  simName: string | null,
  opts: { design?: RocketDesign; xmlParser?: XmlParser } = {},
): Promise<RocketSelection> {
  const v = await getVersion(db, versionId)
  const rocket = (await db.rockets.get(v.rocketId))!
  const tuning = rocket.tuning ?? NO_TUNING
  const design = opts.design ?? (await loadDesign(db, versionId, opts.xmlParser))
  if (v.source === 'manual') {
    const spec = v.manual.rocket!
    return { label: `${rocket.name} ${versionLabel(v)}`, design, analysis: manualAnalysis(design, spec.flight), tuning, descentMassKg: spec.flight.descentMassKg }
  }
  const fills = v.manual.fills ?? {}
  const sim = simName ? designSimulation(design, simName) : null
  let analysis
  let mass: number | null
  if (!sim) {
    const flight = v.manual.flight
    if (!flight) throw new Error('This version has no usable simulation; enter flight values by hand first.')
    analysis = manualAnalysis(design, flight, configId ?? '', 'Manual flight values')
    mass = flight.descentMassKg
  } else {
    analysis = analyzeSimulation(design, sim)
    mass = fills.descentMassKg ?? null
  }
  // Fit weathercocking over every sim of the same motor configuration (a curve when the winds differ).
  const calibrations: WeathercockCalibration[] = sim
    ? design.simulations
        .filter((s) => s.conditions.configId === sim.conditions.configId && simHasTimeSeries(s))
        .map((s) => analyzeSimulation(design, s).weathercock)
        .filter((c): c is WeathercockCalibration => c !== null)
    : []
  const model = calibrations.length ? weathercockFromCalibrations(calibrations) : null
  const cfg = designConfig(design, configId ?? sim?.conditions.configId ?? null)
  return {
    label: `${rocket.name} ${versionLabel(v)} - ${cfg ? configLabel(cfg) : 'manual'} - ${analysis.simName}`,
    design,
    analysis,
    weathercock: model,
    tuning,
    descentMassKg: mass,
  }
}

// ---------------------------------------------------------------------------
// Flight log
// ---------------------------------------------------------------------------

export async function logFlight(
  db: PlannerDB,
  rocketId: number,
  versionId: number | null,
  f: { siteId: string; plannedFor: string; configLabel: string; simName: string; prediction: PredictionRecord | null; notes?: string },
): Promise<FlightRow> {
  const row: FlightRow = {
    rocketId,
    versionId,
    siteId: f.siteId,
    plannedFor: f.plannedFor,
    configLabel: f.configLabel,
    simName: f.simName,
    prediction: f.prediction,
    actual: {},
    notes: f.notes ?? '',
    createdAt: nowIso(),
  }
  row.id = (await db.flights.add(row)) as number
  return row
}

export async function recordActual(db: PlannerDB, flightId: number, actual: ActualRecord, notes?: string): Promise<void> {
  await db.flights.update(flightId, notes === undefined ? { actual } : { actual, notes })
}

export const flightFlown = (f: FlightRow): boolean => Object.keys(f.actual ?? {}).length > 0

export async function flightsOf(db: PlannerDB, rocketId: number): Promise<FlightRow[]> {
  const rows = await db.flights.where('rocketId').equals(rocketId).toArray()
  return rows.sort((a, b) => (b.plannedFor ?? '').localeCompare(a.plannedFor ?? '') || (b.id ?? 0) - (a.id ?? 0))
}

export const deleteFlight = (db: PlannerDB, flightId: number) => db.flights.delete(flightId)
