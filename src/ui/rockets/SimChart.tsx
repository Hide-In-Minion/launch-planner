/** Altitude against time for one saved simulation, with its events marked. */

import { mToFt } from '../../lib/units'
import { branchGet, mainBranch, type Simulation } from '../../ork/models'

export function SimChart({ sim }: { sim: Simulation }) {
  const b = mainBranch(sim)
  const t = b ? branchGet(b, 'time') : undefined
  const h = b ? branchGet(b, 'altitude') : undefined
  if (!b || !t || !h || t.length < 3) return <p className="muted">No time series saved for this simulation.</p>
  const W = 640
  const H = 220
  const pad = { l: 52, r: 12, t: 12, b: 28 }
  const tMax = t[t.length - 1] || 1
  let hMax = 0
  for (let i = 0; i < h.length; i++) if (h[i] > hMax) hMax = h[i]
  hMax = mToFt(hMax) || 1
  const x = (v: number) => pad.l + (v / tMax) * (W - pad.l - pad.r)
  const y = (ft: number) => H - pad.b - (ft / hMax) * (H - pad.t - pad.b)
  const step = Math.max(1, Math.floor(t.length / 600))
  let d = ''
  for (let i = 0; i < t.length; i += step) d += `${i ? 'L' : 'M'}${x(t[i]).toFixed(1)},${y(mToFt(Math.max(h[i], 0))).toFixed(1)}`
  const events = b.events.filter((e) => ['apogee', 'recoverydevicedeployment', 'burnout', 'launchrod'].includes(e.kind))
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * hMax)
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Altitude against time for ${sim.name}`}>
      {ticks.map((ft) => (
        <g key={ft}>
          <line x1={pad.l} x2={W - pad.r} y1={y(ft)} y2={y(ft)} stroke="currentColor" strokeOpacity="0.12" />
          <text x={pad.l - 6} y={y(ft) + 4} textAnchor="end">
            {Math.round(ft).toLocaleString('en-US')}
          </text>
        </g>
      ))}
      <text x={pad.l} y={H - 6}>0 s</text>
      <text x={W - pad.r} y={H - 6} textAnchor="end">
        {tMax.toFixed(0)} s
      </text>
      {events.map((e, i) => (
        <g key={i}>
          <line x1={x(e.timeS)} x2={x(e.timeS)} y1={pad.t} y2={H - pad.b} stroke="#f59e0b" strokeDasharray="3 3" strokeOpacity="0.8" />
          <title>{`${e.kind} at ${e.timeS.toFixed(1)} s`}</title>
        </g>
      ))}
      <path d={d} fill="none" stroke="#38bdf8" strokeWidth="2" />
      <text x={pad.l + 4} y={pad.t + 10}>
        altitude (ft)
      </text>
    </svg>
  )
}
