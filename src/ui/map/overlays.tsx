/** Map overlays: fitting the view, picking a point, the wind arrow. */

import { useEffect } from 'react'
import { useMap, useMapEvents } from 'react-leaflet'
import { compassPoint } from '../../lib/geo'
import { msToMph } from '../../lib/units'
import { L } from './leaflet'

/** Fit the map to some points whenever `fitKey` changes. */
export function FitTo({ points, fitKey, maxZoom = 17 }: { points: [number, number][]; fitKey: string; maxZoom?: number }) {
  const map = useMap()
  useEffect(() => {
    const pts = points.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))
    if (pts.length === 1) map.setView(pts[0], Math.max(map.getZoom(), 16))
    else if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey])
  return null
}

/** Report map clicks (for setting the pad or a landing spot). */
export function ClickToPick({ active, onPick }: { active: boolean; onPick: (lat: number, lon: number) => void }) {
  useMapEvents({
    click(e) {
      if (active) onPick(e.latlng.lat, e.latlng.lng)
    },
  })
  return null
}

/** Surface wind: an arrow pointing the way the wind blows, with speed and direction. */
export function WindArrow({ speedMs, fromDeg, label }: { speedMs: number | null; fromDeg: number | null; label?: string }) {
  if (speedMs === null || fromDeg === null) return null
  const toward = (fromDeg + 180) % 360
  return (
    <div className="wind-arrow" title="Surface wind (arrow points downwind)">
      <svg width="28" height="28" viewBox="-14 -14 28 28" aria-hidden="true">
        <g transform={`rotate(${toward})`}>
          <line x1="0" y1="10" x2="0" y2="-8" stroke="#14181f" strokeWidth="3" strokeLinecap="round" />
          <path d="M 0 -12 L 6 -3 L -6 -3 Z" fill="#14181f" />
        </g>
      </svg>
      <span>
        {msToMph(speedMs).toFixed(0)} mph from {compassPoint(fromDeg)}
        {label ? <small style={{ display: 'block', fontWeight: 600 }}>{label}</small> : null}
      </span>
    </div>
  )
}
