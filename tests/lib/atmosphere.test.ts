import { describe, expect, it } from 'vitest'
import { Atmosphere, ConstantDensity, isaAtElevation } from '../../src/lib/atmosphere'
import { near } from '../helpers'

describe('atmosphere', () => {
  it('matches ISA at sea level', () => {
    const atm = new Atmosphere()
    near(atm.temperature(0), 288.15)
    near(atm.pressure(0), 101325)
    near(atm.density(0), 1.225, { abs: 1e-4 })
  })

  it('matches ISA at 1000 m', () => {
    const atm = new Atmosphere()
    near(atm.temperature(1000), 281.65)
    near(atm.pressure(1000), 89874.6, { rel: 1e-4 })
    near(atm.density(1000), 1.1116, { abs: 2e-4 })
  })

  it('shifts the surface with site elevation', () => {
    const [t, p] = isaAtElevation(100)
    const atm = new Atmosphere({ siteElevationM: 100 })
    near(atm.density(0), p / (287.05287 * t))
    near(atm.density(0), 1.2133, { abs: 2e-4 })
    // 0 m AGL at a 100 m site is the same air as 100 m AGL at a sea-level site
    near(atm.density(0), new Atmosphere().density(100))
  })

  it('makes a hot day thinner', () => {
    const hot = new Atmosphere({ surfaceTemperatureK: 303.15 }) // 30 °C
    near(hot.density(0), 101325 / (287.05287 * 303.15))
    expect(hot.density(0)).toBeLessThan(new Atmosphere().density(0))
  })

  it('decreases with height and supports a constant-density stand-in', () => {
    const atm = new Atmosphere()
    expect(atm.density(500)).toBeLessThan(atm.density(0))
    expect(atm.density(1000)).toBeLessThan(atm.density(500))
    expect(new ConstantDensity(1.1).density()).toBe(1.1)
  })
})
