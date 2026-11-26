import { describe, expect, it } from 'vitest'
import {
  LocalFrame,
  angleBetweenDeg,
  bearingDeg,
  compassPoint,
  haversineM,
  magneticToTrue,
  radiiOfCurvature,
  windFromVector,
  windVector,
} from '../../src/lib/geo'
import { near } from '../helpers'

describe('geo', () => {
  it('computes the radii of curvature at 45°', () => {
    const [m, n] = radiiOfCurvature(45)
    near(m, 6_367_381.8, { abs: 1 })
    near(n, 6_388_838.3, { abs: 1 })
  })

  it('round-trips the local frame with the right scale', () => {
    const frame = new LocalFrame(44.85, -73.15)
    const [east, north] = frame.toLocal(44.85 + 1 / 60, -73.15)
    near(east, 0, { abs: 1e-9 })
    near(north, 1852, { abs: 5 }) // one arc-minute of latitude ≈ 1 nautical mile
    const [lat, lon] = frame.toLatLon(250, -400)
    const [e2, n2] = frame.toLocal(lat, lon)
    near(e2, 250, { abs: 1e-6 })
    near(n2, -400, { abs: 1e-6 })
    // Agrees with a great-circle distance over a short hop.
    near(Math.hypot(250, -400), haversineM({ lat: 44.85, lon: -73.15 }, { lat, lon }), { rel: 3e-3 })
  })

  it.each([
    [0, [0, -10]],
    [90, [-10, 0]],
    [180, [0, 10]],
    [270, [10, 0]],
  ])('points the wind vector downwind (from %d°)', (fromDeg, expected) => {
    const [e, n] = windVector(10, fromDeg)
    near(e, expected[0], { abs: 1e-12 })
    near(n, expected[1], { abs: 1e-12 })
  })

  it('inverts the wind vector', () => {
    for (const fromDeg of [0, 45, 135, 225, 337.5]) {
      const [speed, back] = windFromVector(...windVector(7, fromDeg))
      near(speed, 7)
      near(angleBetweenDeg(back, fromDeg), 0, { abs: 1e-9 })
    }
  })

  it('names bearings', () => {
    near(bearingDeg(1, 0), 90)
    near(bearingDeg(0, -1), 180)
    near(bearingDeg(-1, 1), 315)
    expect(compassPoint(0)).toBe('N')
    expect(compassPoint(337.5)).toBe('NNW')
    expect(compassPoint(11)).toBe('N')
    expect(compassPoint(12)).toBe('NNE')
    near(angleBetweenDeg(350, 10), 20)
  })

  it('applies the Vermont magnetic declination', () => {
    // About 14° W declination: a compass reading of 300° is 286° true.
    near(magneticToTrue(300, -14), 286)
    near(magneticToTrue(5, -14), 351)
  })
})
