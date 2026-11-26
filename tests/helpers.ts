import { expect } from 'vitest'

/** pytest.approx semantics: |actual − expected| ≤ max(rel·|expected|, abs). */
export function near(actual: number, expected: number, tol: { rel?: number; abs?: number } = {}): void {
  const rel = tol.rel ?? 1e-6
  const abs = tol.abs ?? 1e-12
  const allowed = Math.max(rel * Math.abs(expected), abs)
  const diff = Math.abs(actual - expected)
  if (!(diff <= allowed)) {
    expect.fail(`expected ${actual} to be within ${allowed} of ${expected} (off by ${diff})`)
  }
}

export function nearAll(actual: ArrayLike<number>, expected: ArrayLike<number>, tol: { rel?: number; abs?: number } = {}): void {
  expect(actual.length).toBe(expected.length)
  for (let i = 0; i < expected.length; i++) near(actual[i], expected[i], tol)
}
