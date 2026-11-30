/** The chosen simulation's basic numbers, as you'd read them off OpenRocket's sim table. */

import { isaAtElevation, R_AIR } from '../../lib/atmosphere'
import { kgToLb } from '../../lib/units'
import { phaseDescentRateMs, type SimAnalysis } from '../../ork/flightdata'
import { fmtFps, fmtFt } from '../format'

export function RocketBasics({ a, elevationM }: { a: SimAnalysis; elevationM: number }) {
  const or = a.openrocket
  // Steady descent rate near the ground: v = √(2g / (ρ·β)), ρ from the ISA at the field.
  const [tK, pPa] = isaAtElevation(elevationM)
  const rho = pPa / (R_AIR * tK)
  const rates = a.descentPhases.map((p) => [p.opened.join(' + ') || p.deviceNames.join(' + '), phaseDescentRateMs(p, rho, a.gravityMs2)] as const).filter(([, v]) => v !== null)
  const apogee = or?.maxAltitudeM ?? a.apogeeM
  const toApogee = or?.timeToApogeeS ?? a.apogeeTimeS
  const vMax = or?.maxVelocityMs ?? a.maxVelocityMs
  const mach = or?.maxMach ?? a.maxMach
  const vRail = or?.railExitVelocityMs ?? a.railExitVelocityMs
  const ground = or?.groundHitVelocityMs ?? a.groundHitVelocityMs
  const rows: [string, string][] = []
  if (a.launchMassKg) rows.push(['Weight on the pad', `${kgToLb(a.launchMassKg).toFixed(1)} lb${a.descentMassKg ? ` (${kgToLb(a.descentMassKg).toFixed(1)} lb after burnout)` : ''}`])
  else if (a.descentMassKg) rows.push(['Weight after burnout', `${kgToLb(a.descentMassKg).toFixed(1)} lb`])
  if (vRail) {
    // OpenRocket reports the speed one time step after the rocket clears the rail; the rail
    // check uses the speed right at the rail's end, which is a little lower.
    const atEnd = or?.railExitVelocityMs && a.railExitVelocityMs && fmtFps(a.railExitVelocityMs) !== fmtFps(or.railExitVelocityMs) ? a.railExitVelocityMs : null
    rows.push(['Off the rail', `${fmtFps(vRail)}${a.railLengthM ? ` on a ${fmtFt(a.railLengthM, 1)} rail` : ''}${atEnd ? ` (OpenRocket; ${fmtFps(atEnd)} right at the rail's end)` : ''}`])
  }
  if (apogee) rows.push(['Apogee', `${fmtFt(apogee)}${toApogee ? ` at ${toApogee.toFixed(1)} s` : ''}`])
  if (vMax) rows.push(['Top speed', `${fmtFps(vMax)}${mach ? ` (Mach ${mach.toFixed(2)})` : ''}`])
  if (a.stabilityRailExitCal !== null) rows.push(['Stability off the rail', `${a.stabilityRailExitCal.toFixed(2)} cal`])
  const delay = a.motorPlugged ? 'plugged' : a.motorDelayS !== null ? `${a.motorDelayS} s` : null
  if (delay) rows.push(['Motor delay', `${delay}${or?.optimumDelayS ? ` (OpenRocket's optimum ${or.optimumDelayS.toFixed(1)} s)` : ''}`])
  for (const [name, v] of rates) rows.push([`Descent under ${name}`, fmtFps(v!)])
  if (ground) rows.push(['Ground hit', fmtFps(ground)])
  if (!rows.length) return null
  return (
    <dl className="kv">
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}
