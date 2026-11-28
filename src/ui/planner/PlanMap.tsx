/** The planning map: pad, apogee, descent track, landing, 95 % ellipse, landing cloud, hazards, wind. */

import { CircleMarker, Polygon, Polyline, Tooltip } from 'react-leaflet'
import { compassPoint, bearingDeg } from '../../lib/geo'
import { mToFt } from '../../lib/units'
import { ellipseBoundary } from '../../model/ellipse'
import type { HourPlan } from '../../planner/planner'
import { siteFrame, type Pad, type Site } from '../../sites/site'
import { BaseMap } from '../map/BaseMap'
import { COLORS } from '../map/leaflet'
import { FitTo, HazardShapes, WindArrow } from '../map/overlays'

export function PlanMap({ site, pad, plan, showCloud }: { site: Site; pad: Pad; plan: HourPlan | null; showCloud: boolean }) {
  const frame = siteFrame(site, pad)
  const ll = (e: number, n: number): [number, number] => frame.toLatLon(e, n)
  const p = plan?.prediction ?? null
  const d = plan?.dispersion ?? null
  const track = p ? p.full.track.east.map((e, i) => ll(e, p.full.track.north[i])) : []
  const ellipse = d ? ellipseBoundary(d.result.ellipse, 96).map(([e, n]) => ll(e, n)) : []
  const cloud: [number, number][] = []
  if (d && showCloud) {
    const step = Math.max(1, Math.floor(d.result.runs / 600))
    for (let i = 0; i < d.result.runs; i += step) cloud.push(ll(d.result.east[i], d.result.north[i]))
  }
  const status: Record<string, string> = {}
  const labels: Record<string, string> = {}
  for (const r of plan?.gonogo.results ?? []) {
    if (r.key.startsWith('hazard:')) {
      status[r.key.slice(7)] = r.status
      labels[r.key.slice(7)] = r.value
    }
  }
  const landing = p ? ll(p.full.landingEastM, p.full.landingNorthM) : null
  const layerLanding = p ? ll(p.layer.landingEastM, p.layer.landingNorthM) : null
  const apogee = p ? ll(p.apogee.eastM, p.apogee.northM) : null
  const fitPoints: [number, number][] = [[pad.lat, pad.lon], ...(landing ? [landing] : []), ...(apogee ? [apogee] : []), ...ellipse]
  const fitKey = `${site.id}:${pad.lat}:${pad.lon}:${plan?.conditions.timeMs ?? ''}:${d ? 'mc' : 'det'}`
  const dist = p ? Math.hypot(p.full.landingEastM, p.full.landingNorthM) : 0
  return (
    <div className="map-wrap">
      <BaseMap center={[pad.lat, pad.lon]} zoom={15}>
        <HazardShapes hazards={site.hazards} status={status} labels={labels} />
        {cloud.map((c, i) => (
          <CircleMarker key={i} center={c} radius={1.6} pathOptions={{ color: COLORS.cloud, weight: 0, fillOpacity: 0.75 }} interactive={false} />
        ))}
        {ellipse.length > 2 && (
          <Polygon positions={ellipse} pathOptions={{ color: COLORS.ellipse, weight: 2.5, fillColor: COLORS.ellipse, fillOpacity: 0.1 }}>
            <Tooltip sticky>
              95% landing ellipse: {Math.round(2 * mToFt(d!.result.ellipse.semiMajorM)).toLocaleString('en-US')} × {Math.round(2 * mToFt(d!.result.ellipse.semiMinorM)).toLocaleString('en-US')} ft
            </Tooltip>
          </Polygon>
        )}
        {apogee && <Polyline positions={[[pad.lat, pad.lon], apogee]} pathOptions={{ color: COLORS.apogee, weight: 2, dashArray: '6 6' }} interactive={false} />}
        {track.length > 1 && <Polyline positions={track} pathOptions={{ color: COLORS.track, weight: 3 }} interactive={false} />}
        <CircleMarker center={[pad.lat, pad.lon]} radius={7} pathOptions={{ color: '#000', weight: 2, fillColor: COLORS.pad, fillOpacity: 1 }}>
          <Tooltip>Pad: {pad.name}</Tooltip>
        </CircleMarker>
        {apogee && (
          <CircleMarker center={apogee} radius={6} pathOptions={{ color: '#000', weight: 1.5, fillColor: COLORS.apogee, fillOpacity: 1 }}>
            <Tooltip>Apogee {Math.round(mToFt(p!.apogee.altitudeM)).toLocaleString('en-US')} ft AGL</Tooltip>
          </CircleMarker>
        )}
        {layerLanding && (
          <CircleMarker center={layerLanding} radius={5} pathOptions={{ color: '#000', weight: 1, fillColor: COLORS.layer, fillOpacity: 1 }}>
            <Tooltip>Layer model landing (for comparison)</Tooltip>
          </CircleMarker>
        )}
        {landing && (
          <CircleMarker center={landing} radius={8} pathOptions={{ color: '#000', weight: 2, fillColor: COLORS.landing, fillOpacity: 1 }}>
            <Tooltip>
              Most likely landing: {Math.round(mToFt(dist)).toLocaleString('en-US')} ft {compassPoint(bearingDeg(p!.full.landingEastM, p!.full.landingNorthM))} of the pad
            </Tooltip>
          </CircleMarker>
        )}
        <FitTo points={fitPoints} fitKey={fitKey} />
      </BaseMap>
      {plan && <WindArrow speedMs={plan.conditions.surfaceWindMs} fromDeg={plan.conditions.surfaceWindFromDeg} label={plan.conditions.manual ? 'field wind' : 'surface'} />}
      <div className="legend" aria-label="Map legend">
        <div><i style={{ background: COLORS.pad }} />Pad</div>
        <div><i style={{ background: COLORS.apogee }} />Apogee</div>
        <div><i style={{ background: COLORS.landing }} />Landing</div>
        <div><i style={{ background: COLORS.layer }} />Layer model</div>
        <div><i style={{ background: COLORS.ellipse, borderRadius: 0 }} />95% ellipse</div>
      </div>
    </div>
  )
}
