import { useEffect } from 'react'
import { useMap } from 'react-leaflet'
import type { L } from './leaflet'

/** Hands the Leaflet map to a parent (for buttons that act on it from outside). */
export function MapRef({ onMap }: { onMap: (m: L.Map) => void }) {
  const map = useMap()
  useEffect(() => {
    onMap(map)
  }, [map, onMap])
  return null
}
