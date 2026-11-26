import { describe, expect, it } from 'vitest'
import { gradient, interp, leastSquares, median, mod, percentile, trapz } from '../../src/lib/num'
import { near, nearAll } from '../helpers'

describe('numerical helpers', () => {
  it('interpolates like numpy.interp', () => {
    const xp = [0, 1, 3]
    const fp = [0, 10, 30]
    expect(interp(-1, xp, fp)).toBe(0)
    expect(interp(0.5, xp, fp)).toBe(5)
    expect(interp(2, xp, fp)).toBe(20)
    expect(interp(9, xp, fp)).toBe(30)
    expect(interp(4, [2], [7])).toBe(7)
  })

  it('differentiates exactly for a quadratic on an uneven grid', () => {
    const x = [0, 0.1, 0.35, 0.4, 1]
    const y = x.map((v) => 3 * v * v + 2 * v)
    const d = gradient(y, x)
    nearAll(d.slice(1, -1), x.slice(1, -1).map((v) => 6 * v + 2), { abs: 1e-9 })
  })

  it('integrates, ranks and fits', () => {
    near(trapz([0, 1, 2], [0, 1, 2]), 2)
    expect(median([3, 1, 2, 100])).toBe(2.5)
    expect(percentile([1, 2, 3, 4, 5], 25)).toBe(2)
    expect(mod(-10, 360)).toBe(350)
    const x = [1, 2, 3, 4]
    const [a, b] = leastSquares([x, x.map((v) => v * v)], x.map((v) => 2 * v + 0.5 * v * v))
    near(a, 2, { abs: 1e-9 })
    near(b, 0.5, { abs: 1e-9 })
  })
})
