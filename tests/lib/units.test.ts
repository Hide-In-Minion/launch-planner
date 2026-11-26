import { describe, it } from 'vitest'
import * as u from '../../src/lib/units'
import { near } from '../helpers'

describe('units', () => {
  it('uses the exact definitions', () => {
    near(u.ftToM(1), 0.3048)
    near(u.mphToMs(1), 0.44704)
    near(u.inToM(36), 0.9144)
    near(u.lbToKg(1), 0.45359237)
  })

  it('round-trips', () => {
    for (const x of [0, 1, 52, 1664]) {
      near(u.mToFt(u.ftToM(x)), x)
      near(u.msToMph(u.mphToMs(x)), x)
      near(u.msToFps(u.fpsToMs(x)), x)
      near(u.cToF(u.fToC(x)), x)
    }
  })

  it('gives familiar values', () => {
    near(u.mphToMs(20), 8.9408) // NAR HPR wind limit
    near(u.fpsToMs(52), 15.8496) // rail-exit guideline
    near(u.msToFps(u.mphToMs(10)), 14.6667, { abs: 1e-4 })
    near(u.kmhToMs(36), 10)
    near(u.fToC(32), 0, { abs: 1e-12 })
  })

  it('converts the weathercock gain', () => {
    // 1 m of offset per 1 m/s of wind = 3.28084 ft per 2.23694 mph
    near(u.mPerMsToFtPerMph(1), 1.466667, { rel: 1e-6 })
    near(u.ftPerMphToMPerMs(u.mPerMsToFtPerMph(0.7)), 0.7)
  })
})
