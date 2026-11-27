/**
 * Distance from a landing point (or the landing ellipse) to a hazard, in the pad's local
 * east/north frame (metres).
 *
 * Hazards are GeoJSON geometries in lon/lat. They're converted with LocalFrame, then:
 *
 *     Point       distance = |P − Q|
 *     LineString  shortest point-to-segment distance over all segments
 *     Polygon     0 if P is inside (ray casting, holes respected), else distance to the edge
 *
 * Point-to-segment distance: project P onto segment AB and clamp to the segment,
 *
 *     t = ((P − A)·(B − A)) / |B − A|²,   t clamped to [0, 1],   C = A + t(B − A),   d = |P − C|
 */

import type { Geometry, Position } from 'geojson'
import type { LocalFrame, Vec2 } from '../lib/geo'

/** (distance, closest point) from p to segment ab. */
export function pointSegment(p: Vec2, a: Vec2, b: Vec2): [number, Vec2] {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length2 = dx * dx + dy * dy
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2))
  const c: Vec2 = [a[0] + t * dx, a[1] + t * dy]
  return [Math.hypot(p[0] - c[0], p[1] - c[1]), c]
}

export function pointPolyline(p: Vec2, pts: Vec2[]): [number, Vec2] {
  if (pts.length === 1) return [Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]), pts[0]]
  let best: [number, Vec2] = [Infinity, pts[0]]
  for (let i = 0; i + 1 < pts.length; i++) {
    const r = pointSegment(p, pts[i], pts[i + 1])
    if (r[0] < best[0]) best = r
  }
  return best
}

/** Ray casting: count edge crossings of a ray going +x from p. */
export function pointInRing(p: Vec2, ring: Vec2[]): boolean {
  const [x, y] = p
  let inside = false
  const n = ring.length
  for (let i = 0; i < n; i++) {
    const [x1, y1] = ring[i]
    const [x2, y2] = ring[(i + 1) % n]
    if (y1 > y !== y2 > y) {
      const xCross = x1 + ((y - y1) * (x2 - x1)) / (y2 - y1)
      if (x < xCross) inside = !inside
    }
  }
  return inside
}

export interface FeatureDistance {
  distanceM: number
  inside: boolean
  closestEN: Vec2
}

/** A hazard geometry converted to local metres: points, polylines and polygons (rings). */
export interface LocalShapes {
  points: Vec2[]
  lines: Vec2[][]
  polygons: Vec2[][][]
}

const toLocal = (frame: LocalFrame, coords: Position[]): Vec2[] => coords.map((c) => frame.toLocal(c[1], c[0]))

export function localShapes(geometry: Geometry, frame: LocalFrame): LocalShapes {
  const out: LocalShapes = { points: [], lines: [], polygons: [] }
  const add = (g: Geometry): void => {
    switch (g.type) {
      case 'Point':
        out.points.push(frame.toLocal(g.coordinates[1], g.coordinates[0]))
        break
      case 'MultiPoint':
        out.points.push(...toLocal(frame, g.coordinates))
        break
      case 'LineString':
        if (g.coordinates.length) out.lines.push(toLocal(frame, g.coordinates))
        break
      case 'MultiLineString':
        for (const l of g.coordinates) if (l.length) out.lines.push(toLocal(frame, l))
        break
      case 'Polygon':
        if (g.coordinates.length) out.polygons.push(g.coordinates.map((r) => toLocal(frame, r)))
        break
      case 'MultiPolygon':
        for (const poly of g.coordinates) if (poly.length) out.polygons.push(poly.map((r) => toLocal(frame, r)))
        break
      case 'GeometryCollection':
        for (const sub of g.geometries) add(sub)
        break
      default:
        throw new Error(`Unsupported geometry type: ${(g as Geometry).type}`)
    }
  }
  add(geometry)
  return out
}

const closeRing = (ring: Vec2[]): Vec2[] => {
  if (ring.length < 2) return ring
  const [f, l] = [ring[0], ring[ring.length - 1]]
  return f[0] === l[0] && f[1] === l[1] ? ring : [...ring, f]
}

export const inPolygon = (p: Vec2, rings: Vec2[][]): boolean =>
  rings.length > 0 && pointInRing(p, rings[0]) && !rings.slice(1).some((hole) => pointInRing(p, hole))

/** Distance from local point p to already-converted shapes (inside an area counts as 0). */
export function distanceToShapes(p: Vec2, s: LocalShapes): FeatureDistance {
  let best: FeatureDistance = { distanceM: Infinity, inside: false, closestEN: p }
  const consider = (d: number, c: Vec2, inside = false) => {
    if (inside && !best.inside) best = { distanceM: 0, inside: true, closestEN: c }
    else if (!best.inside && d < best.distanceM) best = { distanceM: d, inside: false, closestEN: c }
  }
  for (const q of s.points) consider(Math.hypot(p[0] - q[0], p[1] - q[1]), q)
  for (const line of s.lines) {
    const [d, c] = pointPolyline(p, line)
    consider(d, c)
  }
  for (const rings of s.polygons) {
    let edge: [number, Vec2] = [Infinity, p]
    for (const ring of rings) {
      const r = pointPolyline(p, closeRing(ring))
      if (r[0] < edge[0]) edge = r
    }
    consider(edge[0], edge[1], inPolygon(p, rings))
  }
  return best
}

/** Distance from local point p to a GeoJSON geometry (lon/lat). */
export const distanceToGeometry = (p: Vec2, geometry: Geometry, frame: LocalFrame): FeatureDistance =>
  distanceToShapes(p, localShapes(geometry, frame))

/** All segments of the shapes (polygon rings closed), for intersection tests. */
export function shapeSegments(s: LocalShapes): [Vec2, Vec2][] {
  const segs: [Vec2, Vec2][] = []
  for (const line of s.lines) for (let i = 0; i + 1 < line.length; i++) segs.push([line[i], line[i + 1]])
  for (const rings of s.polygons) {
    for (const ring of rings) {
      const r = closeRing(ring)
      for (let i = 0; i + 1 < r.length; i++) segs.push([r[i], r[i + 1]])
    }
  }
  return segs
}
