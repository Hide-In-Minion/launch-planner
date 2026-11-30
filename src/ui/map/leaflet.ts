/** Leaflet with the default marker icons fixed for the bundler. */

import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import iconUrl from 'leaflet/dist/images/marker-icon.png'
import iconRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png'
import shadowUrl from 'leaflet/dist/images/marker-shadow.png'

delete (L.Icon.Default.prototype as unknown as Record<string, unknown>)._getIconUrl
L.Icon.Default.mergeOptions({ iconUrl, iconRetinaUrl, shadowUrl })

export { L }

/** Colours that read on satellite imagery. */
export const COLORS = {
  track: '#38bdf8',
  ellipse: '#facc15',
  cloud: '#fde047',
  landing: '#ef4444',
  layer: '#c084fc',
  apogee: '#fb923c',
  pad: '#ffffff',
  actual: '#22d3ee',
}
