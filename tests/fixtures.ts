/** Shared fixtures: real .ork files plus small synthetic ones for the edge cases. */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import JSZip from 'jszip'
import { JSDOM } from 'jsdom'
import { parseOrkBytes } from '../src/ork/parser'
import type { RocketDesign } from '../src/ork/models'

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures')
export const ORK_DIR = join(FIXTURES, 'ork')
export const EXAMPLE_DIR = join(ORK_DIR, 'openrocket_24.12')
export const EXAMPLE_PATHS = readdirSync(EXAMPLE_DIR)
  .filter((f) => f.endsWith('.ork'))
  .sort()
  .map((f) => join(EXAMPLE_DIR, f))
/** Public reference rocket: OpenRocket's bundled dual-deploy example (drogue at apogee, main at 500 ft). */
export const DUAL_PATH = join(EXAMPLE_DIR, 'Dual parachute deployment.ork')
/**
 * The author's own Drago 3 XL design. It is NOT in the public repository (the private/
 * folder is git-ignored); tests that need it are skipped when the file isn't present.
 */
export const DRAGO_PATH = join(ORK_DIR, 'private', 'drago_3_xl.ork')
export const HAVE_DRAGO = existsSync(DRAGO_PATH)
/** A later revision of the same design, saved by OpenRocket 26.11 (file format 1.11). Also private. */
export const DRAGO26_PATH = join(ORK_DIR, 'private', 'drago_3_xl_or26.ork')
export const HAVE_DRAGO26 = existsSync(DRAGO26_PATH)

const { window } = new JSDOM('')
/** The browser's DOMParser, supplied by jsdom so the parser tests can run in Node. */
export const xmlParser = (xml: string): Document => new window.DOMParser().parseFromString(xml, 'application/xml')

export const readBytes = (path: string): Uint8Array => new Uint8Array(readFileSync(path))

export function parseFile(path: string): Promise<RocketDesign> {
  return parseOrkBytes(readBytes(path), basename(path), xmlParser)
}

const cache = new Map<string, Promise<RocketDesign>>()
/** Parse once per test file run (the designs are treated as read-only). */
export function design(path: string): Promise<RocketDesign> {
  let p = cache.get(path)
  if (!p) {
    p = parseFile(path)
    cache.set(path, p)
  }
  return p
}

export const dual = (): Promise<RocketDesign> => design(DUAL_PATH)
export const drago = (): Promise<RocketDesign> => design(DRAGO_PATH)

/** The rocket.ork XML inside a zip-format .ork file. */
export async function innerXml(path: string): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(readBytes(path))
  return zip.file('rocket.ork')!.async('uint8array')
}

export async function makeZip(
  xml: Uint8Array | string,
  name = 'rocket.ork',
  extra: Record<string, Uint8Array | string> = {},
): Promise<Uint8Array> {
  const zip = new JSZip()
  zip.file(name, xml)
  for (const [entry, data] of Object.entries(extra)) zip.file(entry, data)
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}

export const enc = (s: string): Uint8Array => new TextEncoder().encode(s)

/**
 * An old-style document, modelled on early OpenRocket files: schema 1.0, no wind
 * direction, wind-relative position columns, events without a source, a streamer with
 * auto Cd, and a simulation marked outdated. Tests gzip it, as old versions did.
 */
export const LEGACY_XML = `<?xml version='1.0' encoding='utf-8'?>
<openrocket version="1.0" creator="OpenRocket 1.0.0">
  <rocket>
    <name>Legacy Rocket</name>
    <motorconfiguration configid="cfg1" default="true"/>
    <referencetype>maximum</referencetype>
    <subcomponents>
      <stage>
        <name>Sustainer</name>
        <subcomponents>
          <nosecone><name>Nose cone</name><length>0.1</length><aftradius>auto</aftradius></nosecone>
          <bodytube>
            <name>Body tube</name><length>0.5</length><radius>0.0125</radius>
            <motormount>
              <ignitionevent>automatic</ignitionevent><ignitiondelay>0.0</ignitiondelay>
              <motor configid="cfg1">
                <type>single</type><manufacturer>Estes</manufacturer><designation>C6</designation>
                <diameter>0.018</diameter><length>0.07</length><delay>5.0</delay>
              </motor>
            </motormount>
            <subcomponents>
              <streamer>
                <name>Streamer</name><cd>auto</cd>
                <deployevent>ejection</deployevent><deployaltitude>200.0</deployaltitude><deploydelay>0.0</deploydelay>
                <material type="surface" density="0.025">Polyethylene (thin)</material>
                <striplength>0.5</striplength><stripwidth>0.05</stripwidth>
              </streamer>
            </subcomponents>
          </bodytube>
        </subcomponents>
      </stage>
    </subcomponents>
  </rocket>
  <simulations>
    <simulation status="outdated">
      <name>Simulation 1</name>
      <conditions>
        <configid>cfg1</configid>
        <launchrodlength>1.0</launchrodlength><launchrodangle>0.0</launchrodangle>
        <launchroddirection>0.0</launchroddirection>
        <windaverage>2.0</windaverage><windturbulence>0.1</windturbulence>
        <launchaltitude>0.0</launchaltitude><launchlatitude>45.0</launchlatitude>
        <atmosphere model="isa"/><timestep>0.01</timestep>
      </conditions>
      <flightdata maxaltitude="150.0" maxvelocity="60.0" timetoapogee="5.0" flighttime="20.0"
                  groundhitvelocity="4.0" launchrodvelocity="15.0">
        <databranch name="Sustainer" types="Time,Altitude,Vertical velocity,Position upwind,Position parallel to wind">
          <event time="0.0" type="launch"/>
          <event time="5.0" type="apogee"/>
          <event time="5.1" type="recoverydevicedeployment"/>
          <event time="20.0" type="groundhit"/>
          <datapoint>0.0,0.0,0.0,0.0,0.0</datapoint>
          <datapoint>5.0,150.0,0.0,1.0,0.0</datapoint>
          <datapoint>20.0,0.0,-10.0,-20.0,NaN</datapoint>
        </databranch>
      </flightdata>
    </simulation>
  </simulations>
</openrocket>
`

export interface MinimalXmlOptions {
  name?: string | null
  chuteDiameter?: string | null
  delay?: string
  radius?: string
  deployOverride?: string
  sims?: string
}

/** A small modern-format design with optional pieces left out. */
export function minimalXml(opts: MinimalXmlOptions = {}): string {
  const name = opts.name === undefined ? 'Test Rocket' : opts.name
  const chute = opts.chuteDiameter === undefined ? '0.9144' : opts.chuteDiameter
  const nameEl = name !== null ? `<name>${name}</name>` : ''
  const diameterEl = chute !== null ? `<diameter>${chute}</diameter>` : ''
  return `<?xml version='1.0' encoding='utf-8'?>
<openrocket version="1.10" creator="OpenRocket test">
  <rocket>
    ${nameEl}
    <motorconfiguration configid="cfg1" default="true"><stage number="0" active="true"/></motorconfiguration>
    <subcomponents>
      <stage>
        <name>Sustainer</name>
        <subcomponents>
          <nosecone><name>Nose</name><length>0.3</length><aftradius>0.0381</aftradius></nosecone>
          <bodytube>
            <name>Body</name><length>1.2</length><radius>${opts.radius ?? 'auto 0.0381'}</radius>
            <motormount>
              <motor configid="cfg1">
                <manufacturer>AeroTech</manufacturer><designation>I229T</designation>
                <diameter>0.054</diameter><length>0.156</length><delay>${opts.delay ?? '6.0'}</delay>
              </motor>
            </motormount>
            <subcomponents>
              <parachute>
                <name>Main</name><id>chute-1</id><cd>auto</cd>${diameterEl}
                <deployevent>apogee</deployevent><deployaltitude>200</deployaltitude><deploydelay>0</deploydelay>
                ${opts.deployOverride ?? ''}
              </parachute>
            </subcomponents>
          </bodytube>
        </subcomponents>
      </stage>
    </subcomponents>
  </rocket>
  ${opts.sims ?? ''}
</openrocket>
`
}
