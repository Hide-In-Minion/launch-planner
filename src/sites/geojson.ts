/**
 * A hazard can have several shapes (all the tree lines, every building). Drawn shapes are
 * merged into one GeoJSON geometry: Multi* when they're the same kind, a
 * GeometryCollection when they're mixed.
 */

import type { Geometry, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon, Position } from 'geojson'

interface Parts {
  polygons: Position[][][]
  lines: Position[][]
  points: Position[]
}

function collect(g: Geometry | null | undefined, out: Parts): Parts {
  if (!g) return out
  switch (g.type) {
    case 'Polygon':
      out.polygons.push(g.coordinates)
      break
    case 'MultiPolygon':
      out.polygons.push(...g.coordinates)
      break
    case 'LineString':
      out.lines.push(g.coordinates)
      break
    case 'MultiLineString':
      out.lines.push(...g.coordinates)
      break
    case 'Point':
      out.points.push(g.coordinates)
      break
    case 'MultiPoint':
      out.points.push(...g.coordinates)
      break
    case 'GeometryCollection':
      for (const sub of g.geometries) collect(sub, out)
      break
  }
  return out
}

/** Merge geometries into the simplest single geometry that holds all their shapes. */
export function combineGeometries(geoms: (Geometry | null | undefined)[]): Geometry | null {
  const parts: Parts = { polygons: [], lines: [], points: [] }
  for (const g of geoms) collect(g, parts)
  const pieces: Geometry[] = []
  if (parts.polygons.length) pieces.push(parts.polygons.length === 1 ? ({ type: 'Polygon', coordinates: parts.polygons[0] } as Polygon) : ({ type: 'MultiPolygon', coordinates: parts.polygons } as MultiPolygon))
  if (parts.lines.length) pieces.push(parts.lines.length === 1 ? ({ type: 'LineString', coordinates: parts.lines[0] } as LineString) : ({ type: 'MultiLineString', coordinates: parts.lines } as MultiLineString))
  if (parts.points.length) pieces.push(parts.points.length === 1 ? ({ type: 'Point', coordinates: parts.points[0] } as Point) : ({ type: 'MultiPoint', coordinates: parts.points } as MultiPoint))
  if (!pieces.length) return null
  return pieces.length === 1 ? pieces[0] : { type: 'GeometryCollection', geometries: pieces }
}

export const addShape = (existing: Geometry | null, shape: Geometry): Geometry => combineGeometries([existing, shape])!

/** How many separate shapes a geometry holds. */
export function shapeCount(g: Geometry | null): number {
  const p = collect(g, { polygons: [], lines: [], points: [] })
  return p.polygons.length + p.lines.length + p.points.length
}
