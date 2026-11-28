// Draws the app icon (a rocket on blue) and writes the PNGs the PWA manifest and iOS need.
// Run with: node scripts/make-icons.mjs   (no dependencies: a tiny PNG encoder below)
import { deflateSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'

const BLUE = [31, 95, 191]
const WHITE = [255, 255, 255]
const ORANGE = [245, 158, 11]

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

// The rocket, in a 64-unit box (same outline as the header icon).
function bezier(p0, p1, p2, p3, n = 32) {
  const pts = []
  for (let i = 1; i <= n; i++) {
    const t = i / n
    const u = 1 - t
    pts.push([0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]))
  }
  return pts
}
const BODY = [[32, 4], ...bezier([32, 4], [41, 12], [45, 23], [44, 37]), [51, 46], [42, 48], [38, 56], [26, 56], [22, 48], [13, 46], [20, 37], ...bezier([20, 37], [19, 23], [23, 12], [32, 4])]
const FLAME = [[27, 57.5], [37, 57.5], [32, 63.5]]
function inPoly(x, y, poly) {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]
    const [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < xi + ((y - yi) * (xj - xi)) / (yj - yi)) inside = !inside
  }
  return inside
}

function render(size, maskable) {
  const out = Buffer.alloc(size * size * 4)
  const art = (maskable ? 0.6 : 0.72) * size
  const unit = art / 64
  const off = (size - art) / 2
  const radius = 0.22 * size
  const SS = 4
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = px + (sx + 0.5) / SS
          const y = py + (sy + 0.5) / SS
          // Rounded-square background (full bleed for maskable icons).
          let bg = true
          if (!maskable) {
            const cx = Math.min(Math.max(x, radius), size - radius)
            const cy = Math.min(Math.max(y, radius), size - radius)
            bg = (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2
          }
          if (!bg) continue
          const dx = (x - off) / unit
          const dy = (y - off) / unit + 1.5
          let c = BLUE
          if (inPoly(dx, dy, BODY) && (dx - 32) ** 2 + (dy - 26) ** 2 > 25) c = WHITE
          else if (inPoly(dx, dy, FLAME)) c = ORANGE
          r += c[0]
          g += c[1]
          b += c[2]
          a += 1
        }
      }
      const i = (py * size + px) * 4
      if (a) {
        out[i] = Math.round(r / a)
        out[i + 1] = Math.round(g / a)
        out[i + 2] = Math.round(b / a)
      }
      out[i + 3] = Math.round((255 * a) / (SS * SS))
    }
  }
  return png(size, size, out)
}

mkdirSync('public', { recursive: true })
const files = { 'pwa-192.png': [192, false], 'pwa-512.png': [512, false], 'pwa-maskable-512.png': [512, true], 'apple-touch-icon.png': [180, true], 'favicon-32.png': [32, false] }
for (const [name, [size, maskable]] of Object.entries(files)) {
  writeFileSync(`public/${name}`, render(size, maskable))
  console.log('wrote', `public/${name}`)
}
