/**
 * Landing vs. hazards: distances, statuses, and how much of the landing ellipse and the
 * Monte Carlo landing cloud falls inside each hazard's margins.
 */

import type { Vec2 } from '../lib/geo'
import { ellipseBoundary, toUnitCircle, type Ellipse } from '../model/ellipse'
import { distanceToShapes, inPolygon, localShapes, pointSegment, shapeSegments, type LocalShapes } from './geometry'
import { hazardDrawn, siteFrame, type Hazard, type Pad, type Site } from './site'

export type HazardStatus = 'pass' | 'warn' | 'fail' | 'n/a'

export function hazardStatus(h: Hazard, distanceM: number | null, inside = false): HazardStatus {
  if (distanceM === null) return 'n/a'
  if (inside || distanceM < h.failM) return 'fail'
  if (distanceM < h.warnM) return 'warn'
  return 'pass'
}

export interface HazardDistance {
  hazard: Hazard
  /** null when the hazard isn't drawn yet. */
  distanceM: number | null
  inside: boolean
  closestLat: number | null
  closestLon: number | null
  status: HazardStatus
}

/** Distance from a landing point (metres east/north of the pad) to every hazard. */
export function hazardDistances(site: Site, pad: Pad, eastM: number, northM: number): HazardDistance[] {
  const frame = siteFrame(site, pad)
  return site.hazards.map((h) => {
    if (!hazardDrawn(h)) return { hazard: h, distanceM: null, inside: false, closestLat: null, closestLon: null, status: 'n/a' as const }
    const fd = distanceToShapes([eastM, northM], localShapes(h.geometry!, frame))
    const [lat, lon] = frame.toLatLon(fd.closestEN[0], fd.closestEN[1])
    return { hazard: h, distanceM: fd.distanceM, inside: fd.inside, closestLat: lat, closestLon: lon, status: hazardStatus(h, fd.distanceM, fd.inside) }
  })
}

export interface EllipseHazard {
  hazard: Hazard
  /** Shortest distance from the landing ellipse to the hazard; 0 when they overlap. null if undrawn. */
  ellipseDistanceM: number | null
  overlaps: boolean
  closestLat: number | null
  closestLon: number | null
  /** Share of Monte Carlo landings inside the hazard, inside its fail margin, inside its warn margin. */
  fracInside: number | null
  fracFail: number | null
  fracWarn: number | null
  /** Status from the ellipse distance (the conservative edge of the landing area). */
  status: HazardStatus
}

/** True when the hazard touches the ellipse: any of its segments or points reach the ellipse, or the ellipse sits inside an area. */
function overlapsEllipse(el: Ellipse, shapes: LocalShapes): boolean {
  const origin: Vec2 = [0, 0]
  for (const p of shapes.points) {
    const q = toUnitCircle(el, p)
    if (Math.hypot(q[0], q[1]) <= 1) return true
  }
  for (const [a, b] of shapeSegments(shapes)) {
    // The ellipse maps to the unit circle; a segment meets the closed disc iff it passes within 1 of the origin.
    if (pointSegment(origin, toUnitCircle(el, a), toUnitCircle(el, b))[0] <= 1) return true
  }
  const center: Vec2 = [el.centerEastM, el.centerNorthM]
  return shapes.polygons.some((rings) => inPolygon(center, rings))
}

export function ellipseHazards(site: Site, pad: Pad, el: Ellipse, landings?: { east: ArrayLike<number>; north: ArrayLike<number> }): EllipseHazard[] {
  const frame = siteFrame(site, pad)
  const boundary = ellipseBoundary(el, 360)
  return site.hazards.map((h) => {
    if (!hazardDrawn(h)) {
      return { hazard: h, ellipseDistanceM: null, overlaps: false, closestLat: null, closestLon: null, fracInside: null, fracFail: null, fracWarn: null, status: 'n/a' as const }
    }
    const shapes = localShapes(h.geometry!, frame)
    const overlaps = overlapsEllipse(el, shapes)
    let best = { distanceM: Infinity, closestEN: [el.centerEastM, el.centerNorthM] as Vec2 }
    for (const p of boundary) {
      const fd = distanceToShapes(p, shapes)
      if (fd.distanceM < best.distanceM) best = { distanceM: fd.distanceM, closestEN: fd.closestEN }
    }
    const distance = overlaps ? 0 : best.distanceM
    const [lat, lon] = frame.toLatLon(best.closestEN[0], best.closestEN[1])
    let fracInside: number | null = null
    let fracFail: number | null = null
    let fracWarn: number | null = null
    if (landings && landings.east.length) {
      let inside = 0
      let fail = 0
      let warn = 0
      const n = landings.east.length
      for (let i = 0; i < n; i++) {
        const fd = distanceToShapes([landings.east[i], landings.north[i]], shapes)
        if (fd.inside) inside++
        if (fd.inside || fd.distanceM < h.failM) fail++
        if (fd.inside || fd.distanceM < h.warnM) warn++
      }
      fracInside = inside / n
      fracFail = fail / n
      fracWarn = warn / n
    }
    return {
      hazard: h,
      ellipseDistanceM: distance,
      overlaps,
      closestLat: lat,
      closestLon: lon,
      fracInside,
      fracFail,
      fracWarn,
      status: hazardStatus(h, distance, overlaps && h.geometry!.type.includes('Polygon')),
    }
  })
}
