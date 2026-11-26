import { describe, expect, it } from 'vitest'
import { angleBetweenDeg } from '../../src/lib/geo'
import { WindProfile } from '../../src/lib/wind'
import { near } from '../helpers'

describe('wind profile', () => {
  it('is constant everywhere for a constant wind', () => {
    const wp = WindProfile.constant(5, 270)
    for (const h of [0, 100, 3000]) {
      const [e, n] = wp.at(h)
      near(e, 5) // a west wind blows toward the east
      near(n, 0, { abs: 1e-12 })
    }
  })

  it('interpolates components and holds the ends', () => {
    const wp = new WindProfile([0, 100], [0, 10], [4, 0])
    expect(wp.at(50)).toEqual([5, 2])
    expect(wp.at(-5)).toEqual([0, 4])
    expect(wp.at(500)).toEqual([10, 0])
  })

  it('has no wrap-around problem', () => {
    // 350° at the ground, 10° at 100 m: halfway up it's a north wind, not a south wind.
    const wp = WindProfile.fromSpeedDirection([0, 100], [8, 8], [350, 10])
    const [speed, direction] = wp.speedDirectionAt(50)
    near(angleBetweenDeg(direction, 0), 0, { abs: 1e-9 })
    near(speed, 8 * Math.cos((10 * Math.PI) / 180))
  })

  it('rotates and scales', () => {
    const wp = WindProfile.constant(6, 0)
    const [speed, direction] = wp.rotated(90).speedDirectionAt(0)
    near(speed, 6)
    near(direction, 90)
    near(wp.scaled(1.25).speedDirectionAt(0)[0], 7.5)
    const [s2, d2] = wp.perturbed(0.5, -30).speedDirectionAt(0)
    near(s2, 3)
    near(d2, 330)
  })

  it('takes a time-weighted mean', () => {
    const wp = new WindProfile([0, 100], [0, 10], [0, 0])
    // Climbing steadily from 0 to 100 m: the mean is the midpoint value.
    const [e, n] = wp.meanAlong([0, 50, 100], [0, 1, 2])
    near(e, 5)
    near(n, 0, { abs: 1e-12 })
    // Lingering low (slow at the bottom) weights the low, light wind more.
    expect(wp.meanAlong([0, 10, 100], [0, 9, 10])[0]).toBeLessThan(5)
  })

  it('sorts and validates its points, and survives a JSON round trip', () => {
    const wp = new WindProfile([100, 0], [10, 0], [0, 0])
    expect(wp.heightAglM).toEqual([0, 100])
    expect(() => new WindProfile([], [], [])).toThrow()
    expect(() => new WindProfile([0, 1], [1], [1, 2])).toThrow()
    const back = WindProfile.fromData(JSON.parse(JSON.stringify(wp.toData())))
    expect(back.at(50)).toEqual(wp.at(50))
  })
})
