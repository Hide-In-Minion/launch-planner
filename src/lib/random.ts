/**
 * Seeded random numbers, so a Monte Carlo run can be repeated exactly (same seed, same
 * landing cloud), which keeps the report and the tests reproducible.
 */

/** mulberry32: a small, fast 32-bit generator with good statistical quality for simulation. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Standard normal draws by the Box–Muller transform:
 *     z0 = √(−2 ln u1) · cos(2π u2),   z1 = √(−2 ln u1) · sin(2π u2)
 * with u1, u2 uniform on (0, 1]. Both values are used.
 */
export function normalSource(seed: number): () => number {
  const uniform = mulberry32(seed)
  let spare: number | null = null
  return () => {
    if (spare !== null) {
      const z = spare
      spare = null
      return z
    }
    const u1 = 1 - uniform() // (0, 1]
    const u2 = uniform()
    const r = Math.sqrt(-2 * Math.log(u1))
    spare = r * Math.sin(2 * Math.PI * u2)
    return r * Math.cos(2 * Math.PI * u2)
  }
}
