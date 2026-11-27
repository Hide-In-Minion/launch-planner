import type { Geometry, Position } from 'geojson'
import { describe, expect, it } from 'vitest'
import { LocalFrame } from '../../src/lib/geo'
import { ftToM, mToFt } from '../../src/lib/units'
import { ellipseFromSamples } from '../../src/model/ellipse'
import { crmrcSite } from '../../src/sites/crmrc'
import { distanceToGeometry, pointInRing, pointSegment } from '../../src/sites/geometry'
import { ellipseHazards, hazardDistances } from '../../src/sites/hazards'
import {
  HAZARD_KINDS,
  hazardFromFeature,
  hazardToFeature,
  placeholderWarnings,
  sitePad,
  siteFromJson,
  siteToJson,
  waiverCeilingAglM,
} from '../../src/sites/site'
import { near } from '../helpers'

const frame = new LocalFrame(44.83, -73.15)
const ll = (east: number, north: number): Position => {
  const [lat, lon] = frame.toLatLon(east, north)
  return [lon, lat]
}

describe('geometry', () => {
  it('projects onto a segment and clamps to its ends', () => {
    expect(pointSegment([0, 1], [-1, 0], [1, 0])).toEqual([1, [0, 0]])
    expect(pointSegment([3, 4], [0, 0], [0, 0])).toEqual([5, [0, 0]]) // degenerate segment
    expect(pointSegment([5, 0], [0, 0], [2, 0])).toEqual([3, [2, 0]]) // beyond the end: clamp to B
  })

  it('casts rays', () => {
    const square: [number, number][] = [[0, 0], [10, 0], [10, 10], [0, 10]]
    expect(pointInRing([5, 5], square)).toBe(true)
    expect(pointInRing([15, 5], square)).toBe(false)
  })

  it('measures distances to GeoJSON geometries', () => {
    const road: Geometry = { type: 'LineString', coordinates: [ll(300, -500), ll(300, 500)] }
    near(distanceToGeometry([0, 0], road, frame).distanceM, 300, { abs: 0.01 })
    const lake: Geometry = { type: 'Polygon', coordinates: [[ll(-800, -800), ll(-200, -800), ll(-200, 800), ll(-800, 800), ll(-800, -800)]] }
    const outside = distanceToGeometry([0, 0], lake, frame)
    near(outside.distanceM, 200, { abs: 0.01 })
    expect(outside.inside).toBe(false)
    const inside = distanceToGeometry([-500, 0], lake, frame)
    expect(inside.inside).toBe(true)
    expect(inside.distanceM).toBe(0)
    near(distanceToGeometry([0, 0], { type: 'Point', coordinates: ll(30, 40) }, frame).distanceM, 50, { abs: 0.01 })
    const multi: Geometry = { type: 'MultiLineString', coordinates: [road.coordinates, [ll(0, 100), ll(50, 100)]] }
    near(distanceToGeometry([0, 0], multi, frame).distanceM, 100, { abs: 0.01 })
  })

  it('treats a polygon hole as outside', () => {
    const outer = [ll(-100, -100), ll(100, -100), ll(100, 100), ll(-100, 100)]
    const hole = [ll(-10, -10), ll(10, -10), ll(10, 10), ll(-10, 10)]
    const fd = distanceToGeometry([0, 0], { type: 'Polygon', coordinates: [outer, hole] }, frame)
    expect(fd.inside).toBe(false)
    near(fd.distanceM, 10, { abs: 0.01 })
  })
})

describe('sites', () => {
  it('ships the CRMRC default with its placeholders flagged', () => {
    const site = crmrcSite()
    expect(site.name.startsWith('CRMRC')).toBe(true)
    near(mToFt(waiverCeilingAglM(site)), 10000)
    near(mToFt(site.elevationM), 110)
    expect(sitePad(site).placeholder).toBe(true)
    expect(site.timezone).toBe('America/New_York')
    expect(site.rails.map((r) => Math.round(mToFt(r.lengthM)))).toEqual([6, 8, 10, 12])
    expect(new Set(site.hazards.map((h) => h.kind))).toEqual(new Set(['water', 'road', 'trees', 'building']))
    const warnings = placeholderWarnings(site).join(' | ')
    expect(warnings).toContain('placeholders')
    expect(warnings).toContain('Hazards not drawn yet')
  })

  it('round-trips through the feet JSON and handles an MSL waiver', () => {
    const site = crmrcSite()
    site.id = 'test-field'
    site.name = 'Test Field'
    site.waiverReference = 'MSL'
    site.waiverCeilingM = ftToM(5000)
    const back = siteFromJson(JSON.parse(JSON.stringify(siteToJson(site))))
    expect(siteToJson(back)).toEqual(siteToJson(site))
    near(mToFt(waiverCeilingAglM(back)), 5000 - 110)
  })

  it('rates hazards from a landing point', () => {
    const site = crmrcSite()
    const pad = sitePad(site)
    site.hazards.find((h) => h.kind === 'road')!.geometry = { type: 'LineString', coordinates: [ll(400, -1000), ll(400, 1000)] }
    const at = (e: number) => Object.fromEntries(hazardDistances(site, pad, e, 0).map((r) => [r.hazard.id, r]))
    near(at(0).vt36.distanceM!, 400, { abs: 0.01 })
    expect(at(0).vt36.status).toBe('pass') // 1312 ft > 500 ft warn
    expect(at(0).lake.status).toBe('n/a') // not drawn yet
    expect(at(300).vt36.status).toBe('warn') // 328 ft: inside 500 ft, outside 150 ft
    expect(at(370).vt36.status).toBe('fail') // 98 ft
    expect(at(370).vt36.closestLat).not.toBeNull()
  })

  it('fills hazard defaults from the kind', () => {
    const h = hazardFromFeature({ type: 'Feature', geometry: null, properties: { kind: 'powerline' } })
    expect(h.name).toBe('Power line')
    near(mToFt(h.warnM), HAZARD_KINDS.powerline.warnFt)
    expect(hazardFromFeature({ geometry: null, properties: { kind: 'volcano', name: '?' } }).kind).toBe('other')
    near(mToFt(hazardFromFeature(hazardToFeature(h)).failM), HAZARD_KINDS.powerline.failFt, { abs: 0.05 })
  })
})

describe('landing ellipse vs. hazards', () => {
  // A round cloud of radius ~100 m around (0, 0): points on circles, evenly spread.
  const east: number[] = []
  const north: number[] = []
  for (let r = 10; r <= 100; r += 10) {
    for (let k = 0; k < 36; k++) {
      east.push(r * Math.cos((k * Math.PI) / 18))
      north.push(r * Math.sin((k * Math.PI) / 18))
    }
  }
  const el = ellipseFromSamples(east, north)

  it('measures the gap from the ellipse edge and the share of landings near the hazard', () => {
    const site = crmrcSite()
    const pad = sitePad(site)
    site.hazards.find((h) => h.id === 'vt36')!.geometry = { type: 'LineString', coordinates: [ll(150, -1000), ll(150, 1000)] }
    const road = ellipseHazards(site, pad, el, { east, north }).find((r) => r.hazard.id === 'vt36')!
    expect(road.overlaps).toBe(false)
    near(road.ellipseDistanceM!, 150 - el.semiMajorM, { abs: 0.5 })
    // The 95 % ellipse of this cloud is the outer 100 m ring, so the gap is 50 m (164 ft):
    // outside the road's 150 ft fail margin, inside its 500 ft warn margin.
    near(el.semiMajorM, 100, { abs: 0.5 })
    expect(road.status).toBe('warn')
    // Landings within 150 ft (45.7 m) of the road would be east of x = 104.3 m: none.
    expect(road.fracFail).toBe(0)
    // Within 500 ft (152.4 m): those east of x = −2.4 m, a little over half the cloud.
    expect(road.fracWarn!).toBeGreaterThan(0.5)
    expect(road.fracWarn!).toBeLessThan(0.6)
  })

  it('detects overlap with a line or an area', () => {
    const site = crmrcSite()
    const pad = sitePad(site)
    site.hazards.find((h) => h.id === 'trees')!.geometry = { type: 'LineString', coordinates: [ll(50, -1000), ll(50, 1000)] }
    site.hazards.find((h) => h.id === 'lake')!.geometry = {
      type: 'Polygon',
      coordinates: [[ll(-2000, -2000), ll(2000, -2000), ll(2000, 2000), ll(-2000, 2000), ll(-2000, -2000)]],
    }
    const rows = Object.fromEntries(ellipseHazards(site, pad, el, { east, north }).map((r) => [r.hazard.id, r]))
    expect(rows.trees.overlaps).toBe(true)
    expect(rows.trees.ellipseDistanceM).toBe(0)
    expect(rows.trees.status).toBe('warn') // tree lines are a caution (fail margin 0)
    expect(rows.lake.overlaps).toBe(true) // the whole ellipse sits inside the area
    expect(rows.lake.status).toBe('fail')
    near(rows.lake.fracInside!, 1)
    expect(rows.buildings.status).toBe('n/a')
  })
})
