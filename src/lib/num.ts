/**
 * Small numerical helpers (the parts of numpy the model needs). All of them treat
 * NaN the way the Python reference did, which is noted per function.
 */

/** Linear interpolation with the end values held outside the data (numpy.interp). `xp` must be increasing. */
export function interp(x: number, xp: ArrayLike<number>, fp: ArrayLike<number>): number {
  const n = xp.length
  if (n === 0) return NaN
  if (n === 1 || x <= xp[0]) return fp[0]
  if (x >= xp[n - 1]) return fp[n - 1]
  // Binary search for the bracketing interval xp[lo] <= x < xp[hi].
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (xp[mid] <= x) lo = mid
    else hi = mid
  }
  // Same operation order as numpy, so results agree to the last bit where possible.
  const slope = (fp[hi] - fp[lo]) / (xp[hi] - xp[lo])
  const y = slope * (x - xp[lo]) + fp[lo]
  return Number.isNaN(y) ? slope * (x - xp[hi]) + fp[hi] : y
}

/** Trapezoidal integral of y over x (numpy.trapezoid). */
export function trapz(y: ArrayLike<number>, x: ArrayLike<number>): number {
  let s = 0
  for (let i = 1; i < y.length; i++) s += 0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1])
  return s
}

/**
 * Derivative dy/dx on a possibly uneven grid (numpy.gradient, edge_order=1):
 * second-order central differences inside, one-sided at the ends.
 *
 *   f'(x_i) ≈ a f_{i-1} + b f_i + c f_{i+1},  with h1 = x_i - x_{i-1}, h2 = x_{i+1} - x_i
 *   a = -h2 / (h1 (h1 + h2)),  b = (h2 - h1) / (h1 h2),  c = h1 / (h2 (h1 + h2))
 */
export function gradient(y: ArrayLike<number>, x: ArrayLike<number>): number[] {
  const n = y.length
  const out = new Array<number>(n).fill(NaN)
  if (n < 2) return out
  out[0] = (y[1] - y[0]) / (x[1] - x[0])
  out[n - 1] = (y[n - 1] - y[n - 2]) / (x[n - 1] - x[n - 2])
  for (let i = 1; i < n - 1; i++) {
    const h1 = x[i] - x[i - 1]
    const h2 = x[i + 1] - x[i]
    const a = -h2 / (h1 * (h1 + h2))
    const b = (h2 - h1) / (h1 * h2)
    const c = h1 / (h2 * (h1 + h2))
    out[i] = a * y[i - 1] + b * y[i] + c * y[i + 1]
  }
  return out
}

export function finite(values: ArrayLike<number>): number[] {
  const out: number[] = []
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) out.push(values[i])
  return out
}

/** Mean of the finite values (numpy.nanmean); NaN when there are none. */
export function nanmean(values: ArrayLike<number>): number {
  let s = 0
  let k = 0
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (Number.isFinite(v)) {
      s += v
      k++
    }
  }
  return k ? s / k : NaN
}

export function mean(values: ArrayLike<number>): number {
  let s = 0
  for (let i = 0; i < values.length; i++) s += values[i]
  return values.length ? s / values.length : NaN
}

/** q-th percentile (0-100) of the finite values, linear between ranks (numpy's default method). */
export function percentile(values: ArrayLike<number>, q: number): number {
  const v = finite(values).sort((a, b) => a - b)
  if (v.length === 0) return NaN
  const pos = (q / 100) * (v.length - 1)
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  return v[lo] + (v[hi] - v[lo]) * (pos - lo)
}

export const median = (values: ArrayLike<number>): number => percentile(values, 50)

export function nanmax(values: ArrayLike<number>): number {
  let m = -Infinity
  for (let i = 0; i < values.length; i++) if (values[i] > m) m = values[i]
  return m === -Infinity ? NaN : m
}

export function nanmin(values: ArrayLike<number>): number {
  let m = Infinity
  for (let i = 0; i < values.length; i++) if (values[i] < m) m = values[i]
  return m === Infinity ? NaN : m
}

/** Index of the largest finite value (numpy.nanargmax); -1 when there is none. */
export function nanargmax(values: ArrayLike<number>): number {
  let m = -Infinity
  let idx = -1
  for (let i = 0; i < values.length; i++) {
    if (values[i] > m) {
      m = values[i]
      idx = i
    }
  }
  return idx
}

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x))

export const deg2rad = (d: number): number => (d * Math.PI) / 180
export const rad2deg = (r: number): number => (r * 180) / Math.PI

/** Python-style modulo: the result has the sign of the divisor (so -10 mod 360 = 350). */
export const mod = (a: number, n: number): number => ((a % n) + n) % n

/** Solve the 2x2 or nxn normal equations of a least-squares fit y ≈ X b (columns of X given). */
export function leastSquares(columns: number[][], y: number[]): number[] {
  const k = columns.length
  const ata: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0))
  const aty = new Array<number>(k).fill(0)
  for (let r = 0; r < y.length; r++) {
    for (let i = 0; i < k; i++) {
      aty[i] += columns[i][r] * y[r]
      for (let j = 0; j < k; j++) ata[i][j] += columns[i][r] * columns[j][r]
    }
  }
  // Gaussian elimination with partial pivoting.
  const m = ata.map((row, i) => [...row, aty[i]])
  for (let c = 0; c < k; c++) {
    let p = c
    for (let r = c + 1; r < k; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r
    ;[m[c], m[p]] = [m[p], m[c]]
    if (Math.abs(m[c][c]) < 1e-300) return new Array<number>(k).fill(NaN)
    for (let r = 0; r < k; r++) {
      if (r === c) continue
      const f = m[r][c] / m[c][c]
      for (let j = c; j <= k; j++) m[r][j] -= f * m[c][j]
    }
  }
  return m.map((row, i) => row[k] / m[i][i])
}
