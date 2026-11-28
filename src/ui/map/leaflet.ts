/** Leaflet with Geoman (drawing) and the default marker icons fixed for the bundler. */

import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import '@geoman-io/leaflet-geoman-free'
import '@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css'
import iconUrl from 'leaflet/dist/images/marker-icon.png'
import iconRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png'
import shadowUrl from 'leaflet/dist/images/marker-shadow.png'

delete (L.Icon.Default.prototype as unknown as Record<string, unknown>)._getIconUrl
L.Icon.Default.mergeOptions({ iconUrl, iconRetinaUrl, shadowUrl })

export { L }

/** Colours that read on satellite imagery. */
export const COLORS = {
  pass: '#22c55e',
  warn: '#f59e0b',
  fail: '#ef4444',
  na: '#cbd5e1',
  track: '#38bdf8',
  ellipse: '#facc15',
  cloud: '#fde047',
  landing: '#ef4444',
  layer: '#c084fc',
  apogee: '#fb923c',
  pad: '#ffffff',
  actual: '#22d3ee',
}

export const statusColor = (s: string): string => (s === 'pass' ? COLORS.pass : s === 'warn' ? COLORS.warn : s === 'fail' ? COLORS.fail : COLORS.na)
