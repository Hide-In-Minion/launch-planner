import { describe, expect, it } from 'vitest'
import { addShape, combineGeometries, shapeCount } from '../../src/sites/geojson'

const poly = (x: number) => ({ type: 'Polygon' as const, coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 0]]] })
const line = (x: number) => ({ type: 'LineString' as const, coordinates: [[x, 0], [x, 1]] })

describe('hazard shapes', () => {
  it('merges shapes of one kind into a Multi geometry', () => {
    const g = addShape(poly(0), poly(5))
    expect(g.type).toBe('MultiPolygon')
    expect(shapeCount(g)).toBe(2)
    expect(addShape(line(0), line(3)).type).toBe('MultiLineString')
  })

  it('keeps mixed kinds in a collection and flattens nested ones', () => {
    const mixed = addShape(addShape(poly(0), line(2)), { type: 'Point', coordinates: [9, 9] })
    expect(mixed.type).toBe('GeometryCollection')
    expect(shapeCount(mixed)).toBe(3)
    const again = combineGeometries([mixed, poly(7)])!
    expect(shapeCount(again)).toBe(4)
    expect(combineGeometries([null, undefined])).toBeNull()
    expect(combineGeometries([poly(0)])).toEqual(poly(0))
  })
})
