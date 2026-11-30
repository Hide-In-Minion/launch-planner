/**
 * Model vs. OpenRocket: rerun our model with each sim's own wind and compare landing points.
 *
 * Spec target: within ~50 ft of OpenRocket's landing point, for every .ork with a saved sim.
 * The public suite uses the 17 example rockets bundled with OpenRocket 24.12 (60 sims); the
 * author's own Drago 3 XL design is checked too when its file is present (it isn't published).
 *
 * The same numbers are cross-checked against the validated Python reference implementation.
 */
import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mToFt } from '../../src/lib/units'
import { compareWithOpenRocket, TARGET_MISS_M, type ValidationRow } from '../../src/model/validation'
import { DRAGO26_PATH, DRAGO_PATH, DUAL_PATH, EXAMPLE_PATHS, FIXTURES, HAVE_DRAGO, HAVE_DRAGO26, design } from '../fixtures'
import { near } from '../helpers'

interface Ref {
  full_landing: [number, number]
  layer_landing: [number, number]
  full_descent_s: number
}
const REF: Record<string, Ref> = JSON.parse(readFileSync(join(FIXTURES, 'python_reference.json'), 'utf-8'))

async function rows(path: string): Promise<ValidationRow[]> {
  const d = await design(path)
  return d.simulations.map((s) => {
    const row = compareWithOpenRocket(d, s)
    expect(row, `${s.name} has descent data`).not.toBeNull()
    return row!
  })
}

const PATHS = [...(HAVE_DRAGO ? [DRAGO_PATH] : []), ...(HAVE_DRAGO26 ? [DRAGO26_PATH] : []), ...EXAMPLE_PATHS]

describe('landing within 50 ft of OpenRocket', () => {
  it.each(PATHS.map((p) => [basename(p, '.ork'), p]))('%s', async (_stem, path) => {
    for (const row of await rows(path)) {
      expect(row.fullMissM, `${row.simulation} missed by ${mToFt(row.fullMissM).toFixed(1)} ft`).toBeLessThanOrEqual(TARGET_MISS_M)
    }
  })

  it('covers sixty example sims', async () => {
    let count = 0
    for (const p of EXAMPLE_PATHS) count += (await design(p)).simulations.length
    expect(count).toBe(60)
  })

  it('shows why the full model is the default (dual deploy)', async () => {
    // On dual-deploy flights the layer model ignores the upwind carry after apogee and
    // lands farther from OpenRocket's point.
    const r = await rows(DUAL_PATH)
    expect(r.filter((x) => x.fullMissM < x.layerMissM).length).toBeGreaterThanOrEqual(5)
  })
})

describe.skipIf(!HAVE_DRAGO)('Drago 3 XL (private file)', () => {
  it('lands every sim within 6 ft', async () => {
    for (const row of await rows(DRAGO_PATH)) expect(mToFt(row.fullMissM), row.simulation).toBeLessThan(6)
  })

  it('shows the layer model alone misses the Drago', async () => {
    // Ignoring the upwind carry puts the layer model more than 50 ft off on six of the seven sims.
    const r = await rows(DRAGO_PATH)
    expect(r.filter((x) => x.layerMissM > TARGET_MISS_M)).toHaveLength(6)
    expect(r.every((x) => x.fullMissM < x.layerMissM)).toBe(true)
  })
})

describe.skipIf(!HAVE_DRAGO26)('Drago 3 XL saved by OpenRocket 26.11 (private file)', () => {
  it('lands all nine sims within 10 ft', async () => {
    const r = await rows(DRAGO26_PATH)
    expect(r).toHaveLength(9)
    for (const row of r) expect(mToFt(row.fullMissM), row.simulation).toBeLessThan(10)
  })
})

describe('physics matches the Python reference', () => {
  it.each(EXAMPLE_PATHS.map((p) => [basename(p, '.ork'), p]))('%s', async (stem, path) => {
    for (const row of await rows(path)) {
      const ref = REF[`${stem}::${row.simulation}`]
      expect(ref, row.simulation).toBeDefined()
      near(row.fullEastM, ref.full_landing[0], { abs: 1e-6 })
      near(row.fullNorthM, ref.full_landing[1], { abs: 1e-6 })
      near(row.layerEastM, ref.layer_landing[0], { abs: 1e-6 })
      near(row.layerNorthM, ref.layer_landing[1], { abs: 1e-6 })
      near(row.fullDescentS, ref.full_descent_s, { abs: 1e-6 })
    }
  })
})
