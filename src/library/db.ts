/**
 * Everything the app saves lives in IndexedDB in this browser (via Dexie): rockets with
 * their original .ork files and version history, sites, the flight log, settings, and the
 * saved weather responses. Nothing is sent anywhere. Use Backup → Export to move it to
 * another device or keep a copy.
 */

import Dexie, { type EntityTable } from 'dexie'
import type { Tuning } from '../model/predict'
import { CRMRC_NOTES, OLD_CRMRC_NOTES } from '../sites/crmrc'
import { cleanSite, type Site } from '../sites/site'
import type { CachedResponse, ResponseStore } from '../weather/cache'
import type { ActualRecord, PredictionRecord } from './flightlog'
import type { Fills, ManualFlight, ManualRocket } from './manual'
import type { SummaryObject } from './summary'

export interface RocketRow {
  id?: number
  name: string
  /** Lower-case name, unique (case-insensitive like the Python library). */
  nameLower: string
  createdAt: string
  tuning: Tuning
  notes: string
}

export interface VersionManual {
  /** A rocket entered entirely by hand. */
  rocket?: ManualRocket
  /** Hand fill-ins for fields an .ork file was missing. */
  fills?: Fills
  /** Hand-entered flight values for an .ork file without a usable simulation. */
  flight?: ManualFlight
}

export interface VersionRow {
  id?: number
  rocketId: number
  versionNo: number
  uploadedAt: string
  source: 'ork' | 'manual'
  filename: string | null
  sha256: string | null
  /** The original .ork file, byte for byte (the source of truth). */
  orkData: ArrayBuffer | null
  summary: SummaryObject
  manual: VersionManual
  notes: string
}

export interface FlightRow {
  id?: number
  rocketId: number
  versionId: number | null
  siteId: string | null
  /** ISO time of the planned launch. */
  plannedFor: string | null
  configLabel: string | null
  simName: string | null
  prediction: PredictionRecord | null
  actual: ActualRecord
  notes: string
  createdAt: string
}

export interface SiteRow extends Site {
  updatedAt: string
}

export interface SettingRow {
  key: string
  value: unknown
}

export class PlannerDB extends Dexie {
  rockets!: EntityTable<RocketRow, 'id'>
  versions!: EntityTable<VersionRow, 'id'>
  flights!: EntityTable<FlightRow, 'id'>
  sites!: EntityTable<SiteRow, 'id'>
  settings!: EntityTable<SettingRow, 'key'>
  weather!: EntityTable<CachedResponse, 'url'>

  constructor(name = 'launch-planner') {
    super(name)
    const stores = {
      rockets: '++id, &nameLower',
      versions: '++id, rocketId, sha256, [rocketId+versionNo]',
      flights: '++id, rocketId, versionId, plannedFor',
      sites: 'id',
      settings: 'key',
      weather: 'url',
    }
    this.version(1).stores(stores)
    // Version 2 dropped landing-zone hazards and the "placeholder" flags from sites.
    this.version(2)
      .stores(stores)
      .upgrade((tx) =>
        tx
          .table('sites')
          .toCollection()
          .modify((row: SiteRow, ref: { value: SiteRow }) => {
            ref.value = upgradeSite(row)
          }),
      )
  }
}

/** A site row from an older version of the app, brought up to date. */
export function upgradeSite(row: SiteRow): SiteRow {
  const s = cleanSite(row)
  return s.notes === OLD_CRMRC_NOTES ? { ...s, notes: CRMRC_NOTES } : s
}

export const nowIso = (): string => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')

export async function getSetting<T>(db: PlannerDB, key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key)
  return row === undefined ? fallback : (row.value as T)
}

export const putSetting = (db: PlannerDB, key: string, value: unknown) => db.settings.put({ key, value })

/** The weather cache, saved in IndexedDB so the last forecast works offline. */
export class DexieResponseStore implements ResponseStore {
  constructor(private readonly db: PlannerDB) {}
  get(url: string) {
    return this.db.weather.get(url)
  }
  async put(entry: CachedResponse) {
    await this.db.weather.put(entry)
  }
}
