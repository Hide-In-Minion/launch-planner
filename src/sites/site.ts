/**
 * Launch sites: pads, field elevation, waiver, rails, and hazards.
 *
 * Inside the app everything is SI. Site files you import or export are JSON written in
 * feet (the units you think in), the same format as the Python planner's
 * config/sites/<id>.json. Hazards are a GeoJSON FeatureCollection (lon/lat), so they can
 * be drawn on the map, typed in as coordinates, or brought in from other mapping tools.
 *
 * Every hazard has two distances, measured from the landing area:
 *     warn   closer than this → CAUTION
 *     fail   closer than this (or landing inside an area) → NO-GO
 * The defaults per kind below are planning placeholders; set them to what your club and
 * RSO expect.
 */

import type { Feature, FeatureCollection, Geometry } from 'geojson'
import { LocalFrame } from '../lib/geo'
import { ftToM, mToFt } from '../lib/units'

export type HazardKind = 'water' | 'road' | 'trees' | 'building' | 'powerline' | 'other'

export const HAZARD_KINDS: Record<HazardKind, { label: string; warnFt: number; failFt: number }> = {
  water: { label: 'Water / shoreline', warnFt: 300, failFt: 50 },
  road: { label: 'Road', warnFt: 500, failFt: 150 },
  trees: { label: 'Tree line', warnFt: 150, failFt: 0 },
  building: { label: 'Building', warnFt: 500, failFt: 200 },
  powerline: { label: 'Power line', warnFt: 500, failFt: 200 },
  other: { label: 'Other', warnFt: 300, failFt: 0 },
}

export const isHazardKind = (k: unknown): k is HazardKind => typeof k === 'string' && k in HAZARD_KINDS

export interface Pad {
  name: string
  lat: number
  lon: number
  placeholder: boolean
}

export interface Rail {
  name: string
  lengthM: number
}

export interface Hazard {
  id: string
  name: string
  kind: HazardKind
  /** null until it has been drawn. */
  geometry: Geometry | null
  warnM: number
  failM: number
  notes: string
}

export interface Site {
  id: string
  name: string
  description: string
  timezone: string
  elevationM: number
  elevationPlaceholder: boolean
  waiverCeilingM: number
  waiverReference: 'AGL' | 'MSL'
  /** East positive. */
  magneticDeclinationDeg: number
  pads: Pad[]
  rails: Rail[]
  railsPlaceholder: boolean
  hazards: Hazard[]
  notes: string
}

export const hazardDrawn = (h: Hazard): boolean => !!h.geometry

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

export function placeholderWarnings(site: Site): string[] {
  const out = site.pads.filter((p) => p.placeholder).map((p) => `Pad '${p.name}' coordinates are placeholders`)
  if (site.elevationPlaceholder) out.push('Field elevation is a placeholder')
  if (site.railsPlaceholder) out.push('Rail lengths are placeholders')
  const missing = site.hazards.filter((h) => !hazardDrawn(h)).map((h) => h.name)
  if (missing.length) out.push(`Hazards not drawn yet: ${missing.join(', ')}`)
  return out
}

export function newHazard(kind: HazardKind, id: string, name?: string): Hazard {
  const d = HAZARD_KINDS[kind]
  return { id, name: name ?? d.label, kind, geometry: null, warnM: ftToM(d.warnFt), failM: ftToM(d.failFt), notes: '' }
}

// ---------------------------------------------------------------------------
// JSON in feet (import/export, compatible with the Python planner)
// ---------------------------------------------------------------------------

const round = (x: number, digits: number): number => Math.round(x * 10 ** digits) / 10 ** digits

export function hazardToFeature(h: Hazard): Feature<Geometry | null> {
  return {
    type: 'Feature',
    geometry: h.geometry,
    properties: { id: h.id, name: h.name, kind: h.kind, warn_ft: round(mToFt(h.warnM), 1), fail_ft: round(mToFt(h.failM), 1), notes: h.notes },
  }
}

export function hazardFromFeature(feature: Partial<Feature<Geometry | null>>, fallbackId = 'hazard'): Hazard {
  const props = (feature.properties ?? {}) as Record<string, unknown>
  const kind: HazardKind = isHazardKind(props.kind) ? props.kind : 'other'
  const d = HAZARD_KINDS[kind]
  const num = (v: unknown, fallback: number) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? fallback : Number(v))
  return {
    id: String(props.id || fallbackId),
    name: String(props.name || d.label),
    kind,
    geometry: feature.geometry ?? null,
    warnM: ftToM(num(props.warn_ft, d.warnFt)),
    failM: ftToM(num(props.fail_ft, d.failFt)),
    notes: String(props.notes || ''),
  }
}

export interface SiteJson {
  id: string
  name: string
  description?: string
  timezone?: string
  elevation_ft?: number
  elevation_placeholder?: boolean
  waiver_ceiling_ft?: number
  waiver_reference?: string
  magnetic_declination_deg?: number
  pads?: { name: string; lat: number; lon: number; placeholder?: boolean }[]
  rails?: { name: string; length_ft: number }[]
  rails_placeholder?: boolean
  hazards?: FeatureCollection<Geometry | null>
  notes?: string
}

export function siteToJson(site: Site): SiteJson {
  return {
    id: site.id,
    name: site.name,
    description: site.description,
    timezone: site.timezone,
    elevation_ft: round(mToFt(site.elevationM), 1),
    elevation_placeholder: site.elevationPlaceholder,
    waiver_ceiling_ft: round(mToFt(site.waiverCeilingM), 1),
    waiver_reference: site.waiverReference,
    magnetic_declination_deg: site.magneticDeclinationDeg,
    pads: site.pads.map((p) => ({ name: p.name, lat: p.lat, lon: p.lon, placeholder: p.placeholder })),
    rails: site.rails.map((r) => ({ name: r.name, length_ft: round(mToFt(r.lengthM), 2) })),
    rails_placeholder: site.railsPlaceholder,
    hazards: { type: 'FeatureCollection', features: site.hazards.map(hazardToFeature) },
    notes: site.notes,
  }
}

export function siteFromJson(d: SiteJson): Site {
  if (!d || typeof d !== 'object' || !d.id) throw new Error('A site file needs at least an "id".')
  const features = d.hazards?.features ?? []
  const ref = String(d.waiver_reference || 'AGL').toUpperCase()
  return {
    id: String(d.id),
    name: String(d.name || d.id),
    description: String(d.description || ''),
    timezone: String(d.timezone || 'America/New_York'),
    elevationM: ftToM(Number(d.elevation_ft ?? 0)),
    elevationPlaceholder: !!d.elevation_placeholder,
    waiverCeilingM: ftToM(Number(d.waiver_ceiling_ft ?? 0)),
    waiverReference: ref === 'MSL' ? 'MSL' : 'AGL',
    magneticDeclinationDeg: Number(d.magnetic_declination_deg ?? 0),
    pads: (d.pads ?? []).map((p) => ({ name: String(p.name), lat: Number(p.lat), lon: Number(p.lon), placeholder: !!p.placeholder })),
    rails: (d.rails ?? []).map((r) => ({ name: String(r.name), lengthM: ftToM(Number(r.length_ft)) })),
    railsPlaceholder: !!d.rails_placeholder,
    hazards: features.map((f, i) => hazardFromFeature(f, `hazard-${i + 1}`)),
    notes: String(d.notes || ''),
  }
}

export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'site'
  )
}
