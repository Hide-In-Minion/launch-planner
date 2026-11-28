/** The satellite base map every page uses: Esri World Imagery plus road and place labels. */

import type { ReactNode } from 'react'
import { LayerGroup, LayersControl, MapContainer, ScaleControl, TileLayer } from 'react-leaflet'
import './leaflet'

export const ESRI_ATTRIBUTION = 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community'
export const ESRI_IMAGERY = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
const ESRI_ROADS = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}'
const ESRI_PLACES = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}'
const ESRI_TOPO = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}'

export function BaseMap({ center, zoom = 15, className = 'map', children }: { center: [number, number]; zoom?: number; className?: string; children?: ReactNode }) {
  return (
    <MapContainer center={center} zoom={zoom} className={className} preferCanvas scrollWheelZoom>
      <LayersControl position="topright">
        <LayersControl.BaseLayer checked name="Satellite (Esri)">
          <TileLayer url={ESRI_IMAGERY} attribution={ESRI_ATTRIBUTION} maxZoom={20} maxNativeZoom={19} crossOrigin="anonymous" />
        </LayersControl.BaseLayer>
        <LayersControl.BaseLayer name="Topographic (Esri)">
          <TileLayer url={ESRI_TOPO} attribution="Tiles &copy; Esri" maxZoom={20} maxNativeZoom={19} crossOrigin="anonymous" />
        </LayersControl.BaseLayer>
        <LayersControl.Overlay checked name="Roads and place names">
          <LayerGroup>
            <TileLayer url={ESRI_ROADS} maxZoom={20} maxNativeZoom={19} crossOrigin="anonymous" />
            <TileLayer url={ESRI_PLACES} maxZoom={20} maxNativeZoom={19} crossOrigin="anonymous" />
          </LayerGroup>
        </LayersControl.Overlay>
      </LayersControl>
      <ScaleControl position="bottomleft" imperial metric={false} />
      {children}
    </MapContainer>
  )
}
