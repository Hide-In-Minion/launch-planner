/**
 * Open an OpenRocket .ork file in whichever container format it uses.
 *
 * OpenRocket has written .ork files three ways over the years, all with the same
 * extension, so the format is detected from the first bytes ("magic numbers"):
 *
 *   - ZIP archive holding `rocket.ork` (the XML) plus any decal images. Current
 *     versions, e.g. OpenRocket 24.12, write this.
 *   - gzip-compressed XML. Older versions (roughly 1.x to 15.03).
 *   - Plain uncompressed XML. Rare, but OpenRocket reads it, so we do too.
 */

import JSZip from 'jszip'
import { ungzip } from 'pako'

/** Refuse absurd decompressed sizes instead of exhausting memory (zip/gzip bombs). */
export const MAX_XML_BYTES = 256 * 1024 * 1024

/** The file cannot be read as an OpenRocket design. The message is user-facing. */
export class OrkFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OrkFormatError'
  }
}

export interface LoadedOrk {
  xml: string
  fileFormat: 'zip' | 'gzip' | 'xml'
  /** Entry name inside a zip. */
  innerName: string | null
  /** e.g. decal images. */
  otherEntries: string[]
}

const startsWith = (data: Uint8Array, magic: number[]): boolean =>
  data.length >= magic.length && magic.every((b, i) => data[i] === b)

const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]
const EMPTY_ZIP_MAGIC = [0x50, 0x4b, 0x05, 0x06]
const GZIP_MAGIC = [0x1f, 0x8b]
const UTF8_BOM = [0xef, 0xbb, 0xbf]

const decoder = new TextDecoder('utf-8') // strips a leading BOM

function looksLikeXml(data: Uint8Array): boolean {
  let i = startsWith(data, UTF8_BOM) ? 3 : 0
  while (i < data.length && (data[i] === 0x20 || data[i] === 0x09 || data[i] === 0x0a || data[i] === 0x0d)) i++
  return data[i] === 0x3c // '<'
}

function checkOpenRocketXml(xml: string): void {
  const head = xml.slice(0, 8192)
  if (head.includes('<openrocket')) return
  if (head.includes('<RockSimDocument')) {
    throw new OrkFormatError('This is a RockSim (.rkt) design. Open it in OpenRocket and save it as .ork.')
  }
  throw new OrkFormatError("The file contains XML, but it isn't an OpenRocket design.")
}

function gunzip(data: Uint8Array): Uint8Array {
  let out: Uint8Array
  try {
    out = ungzip(data)
  } catch (exc) {
    throw new OrkFormatError(`The gzip-compressed .ork file is damaged: ${(exc as Error)?.message ?? exc}`)
  }
  if (!out || out.length === 0) throw new OrkFormatError('The gzip-compressed .ork file is damaged: no data inside.')
  if (out.length > MAX_XML_BYTES) throw new OrkFormatError('The design inside the gzip file is unreasonably large.')
  return out
}

export async function loadOrkBytes(input: Uint8Array | ArrayBuffer): Promise<LoadedOrk> {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (data.length === 0) throw new OrkFormatError('The file is empty.')
  if (startsWith(data, ZIP_MAGIC) || startsWith(data, EMPTY_ZIP_MAGIC)) return fromZip(data)
  if (startsWith(data, GZIP_MAGIC)) {
    const xml = decoder.decode(gunzip(data))
    checkOpenRocketXml(xml)
    return { xml, fileFormat: 'gzip', innerName: null, otherEntries: [] }
  }
  if (looksLikeXml(data)) {
    const xml = decoder.decode(data)
    checkOpenRocketXml(xml)
    return { xml, fileFormat: 'xml', innerName: null, otherEntries: [] }
  }
  throw new OrkFormatError("This doesn't look like an OpenRocket file (expected a zip archive, gzip data, or XML).")
}

async function fromZip(data: Uint8Array): Promise<LoadedOrk> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(data)
  } catch (exc) {
    throw new OrkFormatError(`The .ork zip archive is damaged: ${(exc as Error)?.message ?? exc}`)
  }
  const entries = Object.values(zip.files).filter((f) => !f.dir)
  const names = entries.map((f) => f.name)
  // Preference order: the standard entry name, any *.ork entry, then any XML entry.
  let chosen = entries.find((f) => f.name.toLowerCase() === 'rocket.ork')
  chosen ??= entries.find((f) => f.name.toLowerCase().endsWith('.ork'))
  let bytes: Uint8Array | null = null
  if (!chosen) {
    for (const f of entries) {
      const b = await readEntry(f)
      if (looksLikeXml(b) && decoder.decode(b.subarray(0, 4096)).includes('<openrocket')) {
        chosen = f
        bytes = b
        break
      }
    }
  }
  if (!chosen) {
    if (names.some((n) => n.toLowerCase().endsWith('.rkt'))) {
      throw new OrkFormatError('This archive holds a RockSim .rkt design. Open it in OpenRocket and save it as .ork.')
    }
    throw new OrkFormatError('The zip archive has no rocket.ork entry inside it.')
  }
  bytes ??= await readEntry(chosen)
  if (startsWith(bytes, GZIP_MAGIC)) bytes = gunzip(bytes) // never seen in the wild, but cheap to support
  const xml = decoder.decode(bytes)
  checkOpenRocketXml(xml)
  const innerName = chosen.name
  return { xml, fileFormat: 'zip', innerName, otherEntries: names.filter((n) => n !== innerName) }
}

async function readEntry(f: JSZip.JSZipObject): Promise<Uint8Array> {
  // JSZip keeps the declared size on a private field; use it to refuse zip bombs early.
  const declared = (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize
  if (declared !== undefined && declared > MAX_XML_BYTES) {
    throw new OrkFormatError('The design inside the archive is unreasonably large.')
  }
  try {
    return await f.async('uint8array')
  } catch (exc) {
    throw new OrkFormatError(`The .ork zip archive is damaged: ${(exc as Error)?.message ?? exc}`)
  }
}
