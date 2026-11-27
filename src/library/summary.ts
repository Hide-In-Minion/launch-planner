/** Key values of a design for listing and comparing versions (imperial, as shown in the app). */

import { analyzeSimulation, offsetPerMs, phaseDescentRateMs } from '../ork/flightdata'
import { configLabel, describeDeploy, designConfig, motorFullLabel, type RocketDesign } from '../ork/models'
import { kgToLb, mPerMsToFtPerMph, mToFt, mToIn, msToFps } from '../lib/units'

export type SummaryValue = string | number | null | (string | number)[] | SummaryObject
export interface SummaryObject {
  [key: string]: SummaryValue
}

const r = (x: number, digits: number): number => Math.round(x * 10 ** digits) / 10 ** digits

export function designSummary(design: RocketDesign): SummaryObject {
  const sims: SummaryObject = {}
  for (const sim of design.simulations) {
    const a = analyzeSimulation(design, sim)
    const cfg = designConfig(design, sim.conditions.configId)
    sims[sim.name] = {
      'motor config': cfg ? configLabel(cfg) : '?',
      status: sim.status ?? '',
      'apogee (ft)': a.apogeeM ? Math.round(mToFt(a.apogeeM)) : null,
      'rail exit (ft/s)': a.railExitVelocityMs ? r(msToFps(a.railExitVelocityMs), 1) : null,
      // steady rate near the ground (sea-level ISA density)
      'descent rates (ft/s)': a.descentPhases.map((p) => phaseDescentRateMs(p, 1.225)).filter((v): v is number => v !== null).map((v) => r(msToFps(v), 1)),
      'ground hit (ft/s)': a.groundHitVelocityMs ? r(msToFps(a.groundHitVelocityMs), 1) : null,
      'weathercock (ft/mph)': a.weathercock ? r(mPerMsToFtPerMph(offsetPerMs(a.weathercock)), 1) : null,
      'stability (cal)': a.stabilityRailExitCal ? r(a.stabilityRailExitCal, 2) : null,
    }
  }
  const recovery: SummaryObject = {}
  for (const d of design.recoveryDevices) {
    recovery[d.name] = {
      type: d.kind,
      'size (in)': d.diameterM
        ? r(mToIn(d.diameterM), 1)
        : d.kind === 'streamer'
          ? `${mToIn(d.stripLengthM ?? 0).toFixed(0)} × ${mToIn(d.stripWidthM ?? 0).toFixed(1)}`
          : null,
      Cd: d.cd !== null ? d.cd : 'auto',
      deploy: describeDeploy(d.deploy),
    }
  }
  const motors: SummaryObject = {}
  for (const c of design.motorConfigs) motors[configLabel(c)] = c.motors.map(motorFullLabel).join(', ')
  const overrides: SummaryObject = {}
  for (const o of design.massOverrides) if (o.massKg !== null) overrides[o.componentName] = r(kgToLb(o.massKg), 3)
  return {
    name: design.name,
    OpenRocket: design.openrocketVersion ?? design.fileFormat,
    'diameter (in)': design.referenceDiameterM ? r(mToIn(design.referenceDiameterM), 2) : null,
    'length (in)': design.overallLengthM ? r(mToIn(design.overallLengthM), 1) : null,
    'motor configs': motors,
    recovery,
    'mass overrides (lb)': overrides,
    simulations: sims,
    issues: design.issues.filter((i) => i.severity !== 'info').map((i) => `[${i.severity}] ${i.field}: ${i.message}`),
  }
}

function flatten(d: SummaryObject, prefix = ''): Record<string, SummaryValue> {
  const out: Record<string, SummaryValue> = {}
  for (const [key, value] of Object.entries(d)) {
    const path = `${prefix}${key}`
    if (value && typeof value === 'object' && !Array.isArray(value)) Object.assign(out, flatten(value, `${path} / `))
    else out[path] = value
  }
  return out
}

export interface SummaryRow {
  field: string
  a: SummaryValue | undefined
  b: SummaryValue | undefined
  changed: boolean
}

/** Rows of (field, value in A, value in B, changed) for two version summaries. */
export function compareSummaries(a: SummaryObject, b: SummaryObject): SummaryRow[] {
  const fa = flatten(a)
  const fb = flatten(b)
  const keys = [...Object.keys(fa), ...Object.keys(fb).filter((k) => !(k in fa))]
  return keys.map((k) => ({ field: k, a: fa[k], b: fb[k], changed: JSON.stringify(fa[k]) !== JSON.stringify(fb[k]) }))
}
