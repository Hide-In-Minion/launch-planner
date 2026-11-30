import { describe, expect, it } from 'vitest'
import { ftToM, mToFt } from '../../src/lib/units'
import { upgradeSite, type SiteRow } from '../../src/library/db'
import { CRMRC_NOTES, OLD_CRMRC_NOTES, crmrcSite } from '../../src/sites/crmrc'
import { sitePad, siteFromJson, siteToJson, waiverCeilingAglM } from '../../src/sites/site'
import { near } from '../helpers'

describe('sites', () => {
  it('ships the CRMRC default ready to use', () => {
    const site = crmrcSite()
    expect(site.name.startsWith('CRMRC')).toBe(true)
    near(mToFt(waiverCeilingAglM(site)), 10000)
    near(mToFt(site.elevationM), 110)
    expect(sitePad(site).name).toBe('HPR pad')
    expect(site.timezone).toBe('America/New_York')
    expect(site.rails.map((r) => Math.round(mToFt(r.lengthM)))).toEqual([6, 8, 10, 12])
    expect(Object.keys(site).sort()).toEqual(['description', 'elevationM', 'id', 'magneticDeclinationDeg', 'name', 'notes', 'pads', 'rails', 'timezone', 'waiverCeilingM', 'waiverReference'])
    expect(site.notes).not.toMatch(/placeholder|hazard/i)
  })

  it('round-trips through the feet JSON and handles an MSL waiver', () => {
    const site = crmrcSite()
    site.id = 'test-field'
    site.name = 'Test Field'
    site.waiverReference = 'MSL'
    site.waiverCeilingM = ftToM(5000)
    const back = siteFromJson(JSON.parse(JSON.stringify(siteToJson(site))))
    expect(siteToJson(back)).toEqual(siteToJson(site))
    near(mToFt(waiverCeilingAglM(back)), 5000 - 110)
  })

  it("reads a Python planner site file and ignores its hazards and placeholder flags", () => {
    const site = siteFromJson({
      id: 'old',
      name: 'Old Field',
      elevation_ft: 350,
      elevation_placeholder: true,
      pads: [{ name: 'Pad 1', lat: 44.8, lon: -73.1, placeholder: true }],
      rails: [{ name: '8 ft rail', length_ft: 8 }],
      rails_placeholder: true,
      hazards: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: null, properties: { id: 'road', kind: 'road' } }] },
    } as unknown as Parameters<typeof siteFromJson>[0])
    expect(site.pads).toEqual([{ name: 'Pad 1', lat: 44.8, lon: -73.1 }])
    expect('hazards' in site).toBe(false)
    expect('railsPlaceholder' in site).toBe(false)
    expect(siteToJson(site)).not.toHaveProperty('hazards')
  })

  it('upgrades a site saved by the first version of the app', () => {
    const old = {
      ...crmrcSite(),
      notes: OLD_CRMRC_NOTES,
      elevationPlaceholder: true,
      railsPlaceholder: true,
      pads: [{ name: 'HPR pad', lat: 44.83, lon: -73.15, placeholder: true }],
      hazards: [{ id: 'lake', name: 'Lake', kind: 'water', geometry: null, warnM: 91, failM: 15, notes: '' }],
      updatedAt: '2026-11-26T00:00:00Z',
    } as unknown as SiteRow
    const s = upgradeSite(old)
    expect(s).not.toHaveProperty('hazards')
    expect(s).not.toHaveProperty('elevationPlaceholder')
    expect(s).not.toHaveProperty('railsPlaceholder')
    expect(s.pads).toEqual([{ name: 'HPR pad', lat: 44.83, lon: -73.15 }])
    expect(s.notes).toBe(CRMRC_NOTES)
    expect(s.updatedAt).toBe('2026-11-26T00:00:00Z')
    // Notes someone wrote themselves are kept.
    expect(upgradeSite({ ...old, notes: 'Park by the barn.' }).notes).toBe('Park by the barn.')
  })
})
