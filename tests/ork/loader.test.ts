import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { loadOrkBytes } from '../../src/ork/loader'
import { DUAL_PATH, enc, innerXml, makeZip, readBytes } from '../fixtures'

const decode = (b: Uint8Array) => new TextDecoder().decode(b)

describe('.ork container loader', () => {
  it('detects the zip format', async () => {
    const loaded = await loadOrkBytes(readBytes(DUAL_PATH))
    expect(loaded.fileFormat).toBe('zip')
    expect(loaded.innerName).toBe('rocket.ork')
    expect(loaded.xml.trimStart().startsWith('<?xml')).toBe(true)
  })

  it('detects the gzip format', async () => {
    const xml = await innerXml(DUAL_PATH)
    const loaded = await loadOrkBytes(new Uint8Array(gzipSync(xml)))
    expect(loaded.fileFormat).toBe('gzip')
    expect(loaded.xml).toBe(decode(xml))
  })

  it('detects plain XML', async () => {
    const xml = await innerXml(DUAL_PATH)
    const loaded = await loadOrkBytes(xml)
    expect(loaded.fileFormat).toBe('xml')
    expect(loaded.xml).toBe(decode(xml))
  })

  it('accepts plain XML with a BOM and leading whitespace', async () => {
    const xml = await innerXml(DUAL_PATH)
    const data = new Uint8Array([0xef, 0xbb, 0xbf, 0x0a, 0x20, 0x20, ...xml])
    expect((await loadOrkBytes(data)).fileFormat).toBe('xml')
  })

  it('handles a non-standard entry name and decal images', async () => {
    const data = await makeZip(await innerXml(DUAL_PATH), 'Dual.ork', { 'decals/fin.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]) })
    const loaded = await loadOrkBytes(data)
    expect(loaded.innerName).toBe('Dual.ork')
    expect(loaded.otherEntries).toEqual(['decals/fin.png'])
  })

  it.each([
    [new Uint8Array(), 'empty'],
    [enc('hello world'), "doesn't look like an OpenRocket file"],
    [enc("<?xml version='1.0'?><RockSimDocument></RockSimDocument>"), 'RockSim'],
    [enc("<svg xmlns='http://www.w3.org/2000/svg'></svg>"), "isn't an OpenRocket design"],
    [new Uint8Array([0x1f, 0x8b, 0x08, 0x00, ...enc('garbage')]), 'damaged'],
    [new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...enc('garbage')]), 'damaged'],
  ])('rejects bad file %# with a clear message', async (data, fragment) => {
    await expect(loadOrkBytes(data)).rejects.toThrow(fragment)
  })

  it('rejects a zip without a design', async () => {
    await expect(loadOrkBytes(await makeZip('just notes', 'readme.txt'))).rejects.toThrow('no rocket.ork')
  })
})
