/**
 * Drawing and editing hazard shapes on the map with Geoman. Each hazard can hold several
 * shapes; a new shape is added to the selected hazard, and editing reshapes its vertices.
 */

import type { Geometry } from 'geojson'
import { useEffect, useRef } from 'react'
import { useMap } from 'react-leaflet'
import { addShape, combineGeometries } from '../../sites/geojson'
import type { Hazard } from '../../sites/site'
import { L, statusColor } from './leaflet'

export type DrawShape = 'Polygon' | 'Line' | 'Marker'

interface Props {
  hazards: Hazard[]
  selectedId: string | null
  drawShape: DrawShape | null
  editing: boolean
  onGeometry: (hazardId: string, geometry: Geometry | null) => void
  onDrawEnd: () => void
}

type PmLayer = L.Layer & { pm?: { enable: (o?: object) => void; disable: () => void } }

/** Leaf layers (polygons, lines, markers) under a GeoJSON layer, for reading shapes back. */
function leafLayers(layer: L.Layer, out: L.Layer[] = []): L.Layer[] {
  if (layer instanceof L.LayerGroup) layer.eachLayer((l) => leafLayers(l, out))
  else out.push(layer)
  return out
}

function geometryOf(layer: L.Layer): Geometry | null {
  const gj = (layer as unknown as { toGeoJSON?: () => { geometry?: Geometry } }).toGeoJSON?.()
  return gj?.geometry ?? null
}

export function HazardEditor({ hazards, selectedId, drawShape, editing, onGeometry, onDrawEnd }: Props) {
  const map = useMap()
  const group = useRef<L.FeatureGroup | null>(null)
  const latest = useRef({ hazards, selectedId, onGeometry, onDrawEnd })
  latest.current = { hazards, selectedId, onGeometry, onDrawEnd }

  useEffect(() => {
    const g = L.featureGroup().addTo(map)
    group.current = g
    return () => {
      g.remove()
      group.current = null
    }
  }, [map])

  // Show every hazard; make the selected one editable when asked.
  useEffect(() => {
    const g = group.current
    if (!g) return
    g.clearLayers()
    for (const h of hazards) {
      if (!h.geometry) continue
      const selected = h.id === selectedId
      const color = selected ? '#38bdf8' : statusColor('n/a')
      const layer = L.geoJSON(h.geometry, {
        style: () => ({ color, weight: selected ? 4 : 3, fillColor: color, fillOpacity: 0.2 }),
        pointToLayer: (_f, latlng) => L.marker(latlng),
        pmIgnore: !(selected && editing),
      } as L.GeoJSONOptions)
      layer.bindTooltip(h.name, { sticky: true })
      g.addLayer(layer)
      if (selected && editing) {
        const leaves = leafLayers(layer)
        for (const leaf of leaves) (leaf as PmLayer).pm?.enable({ allowSelfIntersection: true, snappable: true })
        const save = () => latest.current.onGeometry(h.id, combineGeometries(leaves.map(geometryOf)))
        for (const leaf of leaves) {
          leaf.on('pm:edit', save)
          leaf.on('pm:dragend', save)
        }
      }
    }
    return () => {
      g.eachLayer((l) => leafLayers(l).forEach((leaf) => (leaf as PmLayer).pm?.disable()))
    }
  }, [hazards, selectedId, editing])

  // Draw a new shape for the selected hazard.
  useEffect(() => {
    if (!drawShape || !selectedId) return
    const pm = (map as unknown as { pm: { enableDraw: (s: string, o?: object) => void; disableDraw: () => void } }).pm
    pm.enableDraw(drawShape, { snappable: true, continueDrawing: false, templineStyle: { color: '#38bdf8' }, hintlineStyle: { color: '#38bdf8', dashArray: [5, 5] } })
    const onCreate = (e: { layer: L.Layer }) => {
      const shape = geometryOf(e.layer)
      e.layer.remove()
      const { hazards: hs, selectedId: id, onGeometry: save, onDrawEnd: end } = latest.current
      const h = hs.find((x) => x.id === id)
      if (h && shape) save(h.id, addShape(h.geometry, shape))
      end()
    }
    map.on('pm:create', onCreate as unknown as L.LeafletEventHandlerFn)
    return () => {
      map.off('pm:create', onCreate as unknown as L.LeafletEventHandlerFn)
      pm.disableDraw()
    }
  }, [map, drawShape, selectedId])

  return null
}

/** Finish the line or polygon being drawn (same as tapping its last point again). */
export function finishDrawing(map: L.Map | null, shape: DrawShape | null): void {
  if (!map || !shape) return
  const draw = (map as unknown as { pm?: { Draw?: Record<string, { _finishShape?: () => void }> } }).pm?.Draw
  draw?.[shape]?._finishShape?.()
}
