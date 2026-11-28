/**
 * A static satellite map for the PDF: Esri World Imagery tiles drawn on a canvas, with the
 * plan's overlays on top. Web Mercator, as the tiles use:
 *
 *     x = (λ + 180)/360 · 256·2^z
 *     y = (1 − ln(tan φ + sec φ)/π)/2 · 256·2^z            (pixels at zoom z)
 *     ground resolution = 156543.03392 · cos φ / 2^z      [m per pixel]
 *
 * Tiles the browser can't fetch (offline, and not in the service worker's cache) are left
 * grey; the report still gets made.
 */

import { compassPoint } from '../lib/geo'
import { mToFt, msToMph } from '../lib/units'
import { ellipseBoundary } from '../model/ellipse'
import type { HourPlan } from '../planner/planner'
import { localShapes } from '../sites/geometry'
import { siteFrame, type Pad, type Site } from '../sites/site'

const TILE = 256
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile'

export const lonToX = (lon: number, z: number): number => ((lon + 180) / 360) * TILE * 2 ** z
export function latToY(lat: number, z: number): number {
  const phi = (lat * Math.PI) / 180
  return ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * TILE * 2 ** z
}
export const metersPerPixel = (lat: number, z: number): number => (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z

/** Largest zoom (≤ 18) at which all the points fit in w × h pixels with a margin. */
export function fitZoom(points: [number, number][], w: number, h: number, margin = 0.12): number {
  for (let z = 18; z >= 3; z--) {
    const xs = points.map((p) => lonToX(p[1], z))
    const ys = points.map((p) => latToY(p[0], z))
    if (Math.max(...xs) - Math.min(...xs) <= w * (1 - 2 * margin) && Math.max(...ys) - Math.min(...ys) <= h * (1 - 2 * margin)) return z
  }
  return 3
}

function loadTile(url: string, timeoutMs: number): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    const timer = setTimeout(() => resolve(null), timeoutMs)
    img.onload = () => {
      clearTimeout(timer)
      resolve(img)
    }
    img.onerror = () => {
      clearTimeout(timer)
      resolve(null)
    }
    img.src = url
  })
}

const STATUS_COLOR: Record<string, string> = { pass: '#22c55e', warn: '#f59e0b', fail: '#ef4444', 'n/a': '#cbd5e1' }

export async function renderStaticMap(site: Site, pad: Pad, plan: HourPlan, width = 900, height = 700): Promise<string> {
  const frame = siteFrame(site, pad)
  const ll = (e: number, n: number): [number, number] => frame.toLatLon(e, n)
  const p = plan.prediction
  const d = plan.dispersion?.result ?? null
  const pts: [number, number][] = [[pad.lat, pad.lon]]
  if (p) pts.push(ll(p.full.landingEastM, p.full.landingNorthM), ll(p.apogee.eastM, p.apogee.northM))
  const ring = d ? ellipseBoundary(d.ellipse, 96).map(([e, n]) => ll(e, n)) : []
  pts.push(...ring)
  const z = Math.min(fitZoom(pts, width, height), 18)
  const cLat = (Math.min(...pts.map((q) => q[0])) + Math.max(...pts.map((q) => q[0]))) / 2
  const cLon = (Math.min(...pts.map((q) => q[1])) + Math.max(...pts.map((q) => q[1]))) / 2
  const x0 = lonToX(cLon, z) - width / 2
  const y0 = latToY(cLat, z) - height / 2
  const px = (lat: number, lon: number): [number, number] => [lonToX(lon, z) - x0, latToY(lat, z) - y0]

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#9ca3af'
  ctx.fillRect(0, 0, width, height)

  // Tiles
  const jobs: Promise<void>[] = []
  for (let tx = Math.floor(x0 / TILE); tx <= Math.floor((x0 + width) / TILE); tx++) {
    for (let ty = Math.floor(y0 / TILE); ty <= Math.floor((y0 + height) / TILE); ty++) {
      const n = 2 ** z
      if (ty < 0 || ty >= n) continue
      const wrapped = ((tx % n) + n) % n
      jobs.push(
        loadTile(`${ESRI}/${z}/${ty}/${wrapped}`, 8000).then((img) => {
          if (img) ctx.drawImage(img, tx * TILE - x0, ty * TILE - y0, TILE, TILE)
        }),
      )
    }
  }
  await Promise.all(jobs)

  // Hazards, coloured by status
  const status: Record<string, string> = {}
  for (const r of plan.gonogo.results) if (r.key.startsWith('hazard:')) status[r.key.slice(7)] = r.status
  for (const h of site.hazards) {
    if (!h.geometry) continue
    const color = STATUS_COLOR[status[h.id] ?? 'n/a']
    const shapes = localShapes(h.geometry, frame)
    ctx.strokeStyle = color
    ctx.fillStyle = `${color}33`
    ctx.lineWidth = 4
    const path = (line: [number, number][], close: boolean) => {
      ctx.beginPath()
      line.forEach(([e, n], i) => {
        const [x, y] = px(...ll(e, n))
        if (i) ctx.lineTo(x, y)
        else ctx.moveTo(x, y)
      })
      if (close) ctx.closePath()
    }
    for (const line of shapes.lines) {
      path(line, false)
      ctx.stroke()
    }
    for (const rings of shapes.polygons) {
      for (const r of rings) {
        path(r, true)
        ctx.fill()
        ctx.stroke()
      }
    }
    for (const [e, n] of shapes.points) {
      const [x, y] = px(...ll(e, n))
      ctx.beginPath()
      ctx.arc(x, y, 7, 0, 2 * Math.PI)
      ctx.fill()
      ctx.stroke()
    }
  }

  // Monte Carlo cloud and the 95 % ellipse
  if (d) {
    ctx.fillStyle = 'rgba(253, 224, 71, 0.75)'
    const step = Math.max(1, Math.floor(d.runs / 700))
    for (let i = 0; i < d.runs; i += step) {
      const [x, y] = px(...ll(d.east[i], d.north[i]))
      ctx.fillRect(x - 1.5, y - 1.5, 3, 3)
    }
    ctx.beginPath()
    ring.forEach(([lat, lon], i) => {
      const [x, y] = px(lat, lon)
      if (i) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    })
    ctx.closePath()
    ctx.strokeStyle = '#facc15'
    ctx.lineWidth = 3
    ctx.stroke()
  }

  const dot = (lat: number, lon: number, r: number, fill: string) => {
    const [x, y] = px(lat, lon)
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fillStyle = fill
    ctx.fill()
    ctx.lineWidth = 2
    ctx.strokeStyle = '#000'
    ctx.stroke()
  }

  if (p) {
    const apo = ll(p.apogee.eastM, p.apogee.northM)
    ctx.setLineDash([8, 8])
    ctx.strokeStyle = '#fb923c'
    ctx.lineWidth = 2.5
    ctx.beginPath()
    ctx.moveTo(...px(pad.lat, pad.lon))
    ctx.lineTo(...px(...apo))
    ctx.stroke()
    ctx.setLineDash([])
    ctx.strokeStyle = '#38bdf8'
    ctx.lineWidth = 3.5
    ctx.beginPath()
    p.full.track.east.forEach((e, i) => {
      const [x, y] = px(...ll(e, p.full.track.north[i]))
      if (i) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
    })
    ctx.stroke()
    dot(...apo, 7, '#fb923c')
    dot(...ll(p.layer.landingEastM, p.layer.landingNorthM), 6, '#c084fc')
    dot(...ll(p.full.landingEastM, p.full.landingNorthM), 9, '#ef4444')
  }
  dot(pad.lat, pad.lon, 8, '#ffffff')

  // Scale bar (feet), north arrow and wind arrow
  const mpp = metersPerPixel(cLat, z)
  const target = mToFt(mpp * width * 0.22)
  const nice = [50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000].reduce((best, v) => (Math.abs(v - target) < Math.abs(best - target) ? v : best))
  const barPx = (nice * 0.3048) / mpp
  const panel = (x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = 'rgba(255,255,255,0.88)'
    ctx.fillRect(x, y, w, h)
  }
  panel(14, height - 52, barPx + 24, 38)
  ctx.fillStyle = '#111'
  ctx.fillRect(26, height - 26, barPx, 6)
  ctx.font = 'bold 16px Helvetica, Arial, sans-serif'
  ctx.fillText(`${nice.toLocaleString('en-US')} ft`, 26, height - 32)

  panel(width - 58, 14, 44, 58)
  ctx.beginPath()
  ctx.moveTo(width - 36, 22)
  ctx.lineTo(width - 46, 50)
  ctx.lineTo(width - 26, 50)
  ctx.closePath()
  ctx.fillStyle = '#111'
  ctx.fill()
  ctx.font = 'bold 15px Helvetica, Arial, sans-serif'
  ctx.fillText('N', width - 41, 67)

  const c = plan.conditions
  if (c.surfaceWindMs !== null && c.surfaceWindFromDeg !== null) {
    panel(14, 14, 240, 50)
    ctx.save()
    ctx.translate(40, 39)
    ctx.rotate(((c.surfaceWindFromDeg + 180) * Math.PI) / 180)
    ctx.fillStyle = '#111'
    ctx.fillRect(-2, -10, 4, 22)
    ctx.beginPath()
    ctx.moveTo(0, -18)
    ctx.lineTo(8, -6)
    ctx.lineTo(-8, -6)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
    ctx.fillStyle = '#111'
    ctx.font = 'bold 16px Helvetica, Arial, sans-serif'
    ctx.fillText(`${msToMph(c.surfaceWindMs).toFixed(0)} mph from ${compassPoint(c.surfaceWindFromDeg)}`, 66, 37)
    ctx.font = '13px Helvetica, Arial, sans-serif'
    ctx.fillText(c.manual ? 'field-measured surface wind' : 'surface wind (arrow points downwind)', 66, 55)
  }
  ctx.font = '11px Helvetica, Arial, sans-serif'
  ctx.fillStyle = 'rgba(255,255,255,0.9)'
  ctx.fillText('Imagery: Esri, Maxar, Earthstar Geographics, GIS User Community', width - 372, height - 8)

  try {
    return canvas.toDataURL('image/jpeg', 0.86)
  } catch {
    // A tile without CORS headers would taint the canvas; redraw without the imagery.
    return ''
  }
}
