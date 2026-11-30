/**
 * One JSON file with everything: rockets (with each version's original .ork file, base64),
 * sites, the flight log and settings. Export it to keep a copy or to move your library
 * between your laptop and your phone; import replaces what this browser has. The saved
 * weather responses are left out (they're only a cache).
 */

import { upgradeSite, type FlightRow, type PlannerDB, type RocketRow, type SettingRow, type SiteRow, type VersionRow } from './db'

export const BACKUP_APP = 'launch-planner'
export const BACKUP_FORMAT = 1

export type VersionBackup = Omit<VersionRow, 'orkData'> & { orkBase64: string | null }

export interface Backup {
  app: typeof BACKUP_APP
  format: number
  exportedAt: string
  rockets: RocketRow[]
  versions: VersionBackup[]
  flights: FlightRow[]
  sites: SiteRow[]
  settings: SettingRow[]
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

export async function exportBackup(db: PlannerDB): Promise<Backup> {
  const [rockets, versions, flights, sites, settings] = await Promise.all([
    db.rockets.toArray(),
    db.versions.toArray(),
    db.flights.toArray(),
    db.sites.toArray(),
    db.settings.toArray(),
  ])
  return {
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    rockets,
    versions: versions.map(({ orkData, ...rest }) => ({ ...rest, orkBase64: orkData ? bytesToBase64(new Uint8Array(orkData)) : null })),
    flights,
    sites,
    settings,
  }
}

export const backupFilename = (d = new Date()): string => `launch-planner-backup-${d.toISOString().slice(0, 10)}.json`

export interface ImportCounts {
  rockets: number
  versions: number
  flights: number
  sites: number
}

/** Check a parsed file really is one of our backups before anything is replaced. */
export function validateBackup(data: unknown): Backup {
  const d = data as Partial<Backup>
  if (!d || typeof d !== 'object' || d.app !== BACKUP_APP) throw new Error("This file isn't a Launch Planner backup.")
  if (typeof d.format !== 'number' || d.format > BACKUP_FORMAT) throw new Error('This backup was made by a newer version of the app.')
  for (const key of ['rockets', 'versions', 'flights', 'sites', 'settings'] as const) {
    if (!Array.isArray(d[key])) throw new Error(`The backup is missing its ${key}.`)
  }
  const rocketIds = new Set(d.rockets!.map((r) => r.id))
  for (const v of d.versions!) if (!rocketIds.has(v.rocketId)) throw new Error('The backup has a rocket version without its rocket.')
  return d as Backup
}

/** Replace everything in this browser (except the weather cache) with the backup's contents. */
export async function importBackup(db: PlannerDB, data: unknown): Promise<ImportCounts> {
  const b = validateBackup(data)
  const versions: VersionRow[] = b.versions.map(({ orkBase64, ...rest }) => {
    const bytes = orkBase64 ? base64ToBytes(orkBase64) : null
    return { ...rest, orkData: bytes ? (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer) : null }
  })
  await db.transaction('rw', [db.rockets, db.versions, db.flights, db.sites, db.settings], async () => {
    await Promise.all([db.rockets.clear(), db.versions.clear(), db.flights.clear(), db.sites.clear(), db.settings.clear()])
    await db.rockets.bulkAdd(b.rockets)
    await db.versions.bulkAdd(versions)
    await db.flights.bulkAdd(b.flights)
    await db.sites.bulkAdd(b.sites.map(upgradeSite))
    await db.settings.bulkAdd(b.settings)
  })
  return { rockets: b.rockets.length, versions: versions.length, flights: b.flights.length, sites: b.sites.length }
}
