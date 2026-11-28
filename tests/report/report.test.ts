import { beforeAll, describe, expect, it } from 'vitest'
import { defaultThresholds } from '../../src/checks/checks'
import { mphToMs } from '../../src/lib/units'
import { analyzeSimulation } from '../../src/ork/flightdata'
import { designSimulation } from '../../src/ork/models'
import { computeDispersion } from '../../src/model/dispersion'
import { DEFAULT_SPREADS } from '../../src/model/montecarlo'
import { dispersionInput, planWindow, withDispersion, type HourPlan, type RocketSelection } from '../../src/planner/planner'
import { buildReport, pdfText, reportFilename } from '../../src/report/report'
import { fitZoom, latToY, lonToX, metersPerPixel } from '../../src/report/staticmap'
import { crmrcSite } from '../../src/sites/crmrc'
import { sitePad } from '../../src/sites/site'
import { manualConditions } from '../../src/weather/conditions'
import { dual } from '../fixtures'
import { near } from '../helpers'

describe('PDF report', () => {
  let sel: RocketSelection
  let plans: HourPlan[]
  beforeAll(async () => {
    const d = await dual()
    sel = { label: 'Dual deploy example v1 (dual.ork, 2026-11-27) - H242T-P - Simulation 2', design: d, analysis: analyzeSimulation(d, designSimulation(d, 'Simulation 2')!) }
    const site = crmrcSite()
    const hours = [9, 10, 11].map((h, i) => manualConditions(Date.UTC(2026, 10, 28, h + 5), mphToMs(6 + 3 * i), 280))
    plans = planWindow(sel, site, sitePad(site), site.rails[2], hours, defaultThresholds())
    const [disp] = computeDispersion({ inputs: [dispersionInput(plans[1], site, 300, DEFAULT_SPREADS)!], site, pad: sitePad(site) })
    plans[1] = withDispersion(plans[1], disp, sel, site, defaultThresholds())
  })

  it('lays out one page with the verdict, numbers, checks and hours', () => {
    const site = crmrcSite()
    const doc = buildReport({ plan: plans[1], plans, selection: sel, site, pad: sitePad(site), rail: site.rails[2], spreads: DEFAULT_SPREADS, tz: 'America/New_York' }, '')
    expect(doc.getNumberOfPages()).toBe(1)
    const bytes = doc.output('arraybuffer')
    expect(bytes.byteLength).toBeGreaterThan(5000)
    const pdf = new TextDecoder('latin1').decode(bytes)
    expect(pdf.startsWith('%PDF-')).toBe(true)
    expect(pdf).toContain('Launch plan')
    expect(pdf).toContain('95% landing ellipse')
    expect(pdf).toContain('Hour by hour')
    expect(reportFilename({ plan: plans[1], plans, selection: sel, site, pad: sitePad(site), rail: null, spreads: DEFAULT_SPREADS, tz: 'UTC' })).toBe('launch-plan-Dual-deploy-example-2026-11-28-15h.pdf')
  })

  it("keeps text inside Helvetica's character set", () => {
    expect(pdfText('77 → 14 ft/s, −3°, ±25%, 1,000 × 800 ft – ok…')).toBe('77 -> 14 ft/s, -3°, ±25%, 1,000 × 800 ft – ok…')
  })

  it('does Web Mercator maths for the static map', () => {
    // At zoom 0 the world is one 256-px tile; the equator and the prime meridian cross at its centre.
    near(lonToX(0, 0), 128)
    near(latToY(0, 0), 128, { abs: 1e-9 })
    near(metersPerPixel(0, 0), 156543.03392)
    // Points ~1 km apart fit at a street-level zoom.
    const z = fitZoom([[44.83, -73.15], [44.839, -73.15]], 900, 700)
    expect(z).toBeGreaterThanOrEqual(14)
    expect(z).toBeLessThanOrEqual(17)
  })
})
