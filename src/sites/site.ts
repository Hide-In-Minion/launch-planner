/**
 * Launch sites: pads, field elevation, waiver and rails.
 *
 * Inside the app everything is SI. Site files you import or export are JSON written in
 * feet (the units you think in), the same format as the Python planner's
 * config/sites/<id>.json. Fields this version doesn't use (the Python planner's hazards
 * and placeholder flags) are ignored on import.
 */

import { LocalFrame } from '../lib/geo'
import { ftToM, mToFt } from '../lib/units'

export interface Pad {
  name: string
  lat: number
  lon: number
}

export interface Rail {
  name: string
  lengthM: number
}

export interface Site {
  id: string
  name: string
  description: string
  timezone: string
  elevationM: number
  waiverCeilingM: number
  waiverReference: 'AGL' | 'MSL'
  /** East positive. */
  magneticDeclinationDeg: number
  pads: Pad[]
  rails: Rail[]
  notes: string
}

export function sitePad(site: Site, name?: string | null): Pad {
  if (!site.pads.length) throw new Error(`Site '${site.name}' has no pads.`)
  return site.pads.find((p) => p.name === name) ?? site.pads[0]
}

export const siteFrame = (site: Site, pad?: Pad | null): LocalFrame => {
  const p = pad ?? sitePad(site)
  return new LocalFrame(p.lat, p.lon)
}

export const waiverCeilingAglM = (site: Site): number =>
  site.waiverReference === 'AGL' ? site.waiverCeilingM : site.waiverCeilingM - site.elevationM

// ---------------------------------------------------------------------------
// JSON in feet (import/export, compatible with the Python planner)
// ---------------------------------------------------------------------------

const round = (x: number, digits: number): number => Math.round(x * 10 ** digits) / 10 ** digits

export interface SiteJson {
  id: string
  name: string
  description?: string
  timezone?: string
  elevation_ft?: number
  waiver_ceiling_ft?: number
  waiver_reference?: string
  magnetic_declination_deg?: number
  pads?: { name: string; lat: number; lon: number }[]
  rails?: { name: string; length_ft: number }[]
  notes?: string
}

export function siteToJson(site: Site): SiteJson {
  return {
    id: site.id,
    name: site.name,
    description: site.description,
    timezone: site.timezone,
    elevation_ft: round(mToFt(site.elevationM), 1),
    waiver_ceiling_ft: round(mToFt(site.waiverCeilingM), 1),
    waiver_reference: site.waiverReference,
    magnetic_declination_deg: site.magneticDeclinationDeg,
    pads: site.pads.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon })),
    rails: site.rails.map((r) => ({ name: r.name, length_ft: round(mToFt(r.lengthM), 2) })),
    notes: site.notes,
  }
}

export function siteFromJson(d: SiteJson): Site {
  if (!d || typeof d !== 'object' || !d.id) throw new Error('A site file needs at least an "id".')
  const ref = String(d.waiver_reference || 'AGL').toUpperCase()
  return {
    id: String(d.id),
    name: String(d.name || d.id),
    description: String(d.description || ''),
    timezone: String(d.timezone || 'America/New_York'),
    elevationM: ftToM(Number(d.elevation_ft ?? 0)),
    waiverCeilingM: ftToM(Number(d.waiver_ceiling_ft ?? 0)),
    waiverReference: ref === 'MSL' ? 'MSL' : 'AGL',
    magneticDeclinationDeg: Number(d.magnetic_declination_deg ?? 0),
    pads: (d.pads ?? []).map((p) => ({ name: String(p.name), lat: Number(p.lat), lon: Number(p.lon) })),
    rails: (d.rails ?? []).map((r) => ({ name: String(r.name), lengthM: ftToM(Number(r.length_ft)) })),
    notes: String(d.notes || ''),
  }
}

/**
 * A site as stored by an earlier version of the app (with hazards and placeholder flags),
 * reduced to the fields this version uses. Unknown fields are dropped, not kept around.
 */
export function cleanSite<T extends Site>(row: T): T {
  const { hazards: _h, elevationPlaceholder: _e, railsPlaceholder: _r, ...rest } = row as T & { hazards?: unknown; elevationPlaceholder?: unknown; railsPlaceholder?: unknown }
  return { ...(rest as T), pads: row.pads.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon })) }
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'site'
  )
}
