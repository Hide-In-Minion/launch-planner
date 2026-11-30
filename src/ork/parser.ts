/**
 * Parse OpenRocket design XML into a RocketDesign.
 *
 * Design rules:
 *   - Never fail on a missing or unexpected element. Unknown elements are ignored,
 *     and anything a later step needs is recorded as an Issue so the UI can flag it
 *     and the user can fill it in by hand.
 *   - Keep values in SI exactly as OpenRocket stores them, with one exception: the
 *     wind direction, which OpenRocket stores in radians (while launch-rod angles are
 *     in degrees). It is converted to compass degrees here.
 *
 * Format notes, checked against OpenRocket 24.12 files:
 *   - Numbers can be written `auto` or `auto 0.0381` (the value OpenRocket computed).
 *     The number is used when present.
 *   - A motor delay of `none` means plugged: no ejection charge.
 *   - Per-motor-configuration overrides live in `<deploymentconfiguration configid=…>`
 *     (recovery) and `<ignitionconfiguration configid=…>` (motors).
 *   - 24.12 stores both an average wind (`<wind model="average">`) and a multi-level
 *     wind (`<wind model="multilevel">`). `<windmodeltype>` says which one the
 *     simulation used.
 *   - Time-series columns are named by English display name up to 24.12, and by a
 *     snake_case key from 26.x (file format 1.11). See COLUMN_ALIASES.
 */

import { loadOrkBytes, OrkFormatError } from './loader'
import {
  COLUMN_ALIASES,
  configLabel,
  emptyConditions,
  effectiveCd,
  mainBranch,
  simHasTimeSeries,
  simIsOutdated,
  type DataBranch,
  type DeploySettings,
  type FlightEvent,
  type FlightSummary,
  type Issue,
  type LaunchConditions,
  type MassOverride,
  type Motor,
  type MotorConfig,
  type RecoveryDevice,
  type RocketDesign,
  type Simulation,
  type Stage,
} from './models'
import { mod, rad2deg } from '../lib/num'

const EXTERNAL_BODY_TAGS = new Set(['nosecone', 'bodytube', 'transition'])
const RECOVERY_TAGS = new Set(['parachute', 'streamer'])
const POD_TAGS = new Set(['podset', 'parallelstage', 'boosterset']) // radially attached; don't add length
const PLUGGED_DELAY_WORDS = new Set(['none', 'plugged', 'inf', 'infinity'])

const ALIAS_TO_KEY = new Map<string, string>()
for (const [key, aliases] of Object.entries(COLUMN_ALIASES)) for (const a of aliases) ALIAS_TO_KEY.set(a, key)

/** Turns XML text into a DOM Document. Defaults to the browser's DOMParser. */
export type XmlParser = (xml: string) => Document

const defaultXmlParser: XmlParser = (xml) => new DOMParser().parseFromString(xml, 'application/xml')

// ---------------------------------------------------------------------------
// Public entry points
// ---------------------------------------------------------------------------

export async function parseOrkBytes(
  data: Uint8Array | ArrayBuffer,
  filename?: string | null,
  xmlParser: XmlParser = defaultXmlParser,
): Promise<RocketDesign> {
  const loaded = await loadOrkBytes(data)
  const design = parseOrkXml(loaded.xml, loaded.fileFormat, xmlParser)
  if (!design.name) design.name = filename ? fileStem(filename) : 'Unnamed rocket'
  return design
}

export function fileStem(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

export function parseOrkXml(xml: string, fileFormat: RocketDesign['fileFormat'] = 'xml', xmlParser: XmlParser = defaultXmlParser): RocketDesign {
  let doc: Document
  try {
    doc = xmlParser(xml)
  } catch (exc) {
    throw new OrkFormatError(`The design XML is damaged and can't be read: ${(exc as Error)?.message ?? exc}`)
  }
  const root = doc.documentElement
  if (!root || doc.getElementsByTagNameNS('*', 'parsererror').length > 0 || doc.getElementsByTagName('parsererror').length > 0) {
    const detail = (doc.getElementsByTagName('parsererror')[0]?.textContent ?? '').trim().split('\n')[0]
    throw new OrkFormatError(`The design XML is damaged and can't be read${detail ? `: ${detail}` : '.'}`)
  }
  if (lname(root) !== 'openrocket') {
    throw new OrkFormatError("The XML isn't an OpenRocket design (no <openrocket> root element).")
  }
  const rocketEl = kid(root, 'rocket')
  if (!rocketEl) throw new OrkFormatError('The design file has no <rocket> element.')

  const issues: Issue[] = []
  const name = text(rocketEl, 'name')
  if (!name) issues.push({ severity: 'warning', field: 'rocket.name', message: 'No rocket name in the file; using the file name.' })

  const walker = new ComponentWalker(issues)
  walker.run(rocketEl)

  const configs = mergeMotorConfigs(motorConfigDecls(rocketEl), walker.motors)
  const simulations = kids(kid(root, 'simulations'), 'simulation').map((el) => parseSimulation(el, issues))

  const design: RocketDesign = {
    name: name ?? '',
    fileFormat,
    openrocketVersion: root.getAttribute('creator'),
    fileVersion: root.getAttribute('version'),
    designer: text(rocketEl, 'designer'),
    stages: walker.stages,
    referenceDiameterM: walker.radii.length ? 2 * Math.max(...walker.radii) : null,
    overallLengthM: walker.lengthOk && walker.lengthM > 0 ? walker.lengthM : null,
    motorConfigs: configs,
    recoveryDevices: walker.devices,
    massOverrides: walker.overrides,
    simulations,
    issues,
  }
  designLevelIssues(design, walker)
  return design
}

// ---------------------------------------------------------------------------
// Small XML helpers (direct children only, like ElementTree's find/findall)
// ---------------------------------------------------------------------------

const lname = (el: Element): string => (el.localName || el.nodeName).toLowerCase()

function kids(el: Element | null | undefined, tag?: string): Element[] {
  const out: Element[] = []
  if (!el) return out
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (tag === undefined || lname(n as Element) === tag)) out.push(n as Element)
  }
  return out
}

function kid(el: Element | null | undefined, tag: string): Element | null {
  if (!el) return null
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && lname(n as Element) === tag) return n as Element
  }
  return null
}

/** The element's own leading text (text and CDATA before its first child element). */
function ownText(el: Element): string {
  let s = ''
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 3 || n.nodeType === 4) s += n.nodeValue ?? ''
    else if (n.nodeType === 1) break
  }
  return s
}

function text(el: Element | null | undefined, tag: string): string | null {
  const child = kid(el, tag)
  if (!child) return null
  const t = ownText(child).trim()
  return t || null
}

const attr = (el: Element | null | undefined, name: string): string | null => (el ? el.getAttribute(name) : null)

const DECIMAL = /^[+-]?(\d+(_\d+)*\.?(\d+(_\d+)*)?|\.\d+(_\d+)*)([eE][+-]?\d+)?$/

/**
 * Parse an OpenRocket number. Returns [value, isAuto].
 * Handles '0.5', 'auto', 'auto 0.0381', 'NaN', 'none' and ''. Anything non-numeric gives null.
 */
export function parseNumber(raw: string | null | undefined): [number | null, boolean] {
  if (raw === null || raw === undefined) return [null, false]
  let s = raw.trim()
  let auto = false
  if (s.toLowerCase().startsWith('auto')) {
    auto = true
    s = s.slice(4).trim()
  }
  if (!s || !DECIMAL.test(s)) return [null, auto]
  const value = Number(s.replace(/_/g, ''))
  return Number.isFinite(value) ? [value, auto] : [null, auto]
}

const num = (el: Element | null | undefined, tag: string): number | null => parseNumber(text(el, tag))[0]
const numAuto = (el: Element | null | undefined, tag: string): [number | null, boolean] => parseNumber(text(el, tag))
const attrNum = (el: Element | null | undefined, name: string): number | null => parseNumber(attr(el, name))[0]
const bool = (t: string | null): boolean | null => (t === null ? null : t.trim().toLowerCase() === 'true')

function normEvent(t: string | null): string | null {
  if (!t) return null
  return t.trim().toLowerCase().replace(/[ _-]/g, '')
}

/**
 * OpenRocket stores wind direction in radians (verified on 24.12 files). A value above
 * 2π can only be degrees, so it's taken as degrees. The result is a meteorological FROM
 * direction in compass degrees. The flight-data analysis double-checks this against
 * which way the simulated rocket actually drifted.
 */
export function windDirToDeg(raw: number): number {
  const deg = raw > 2 * Math.PI + 1e-6 ? raw : rad2deg(raw)
  return mod(deg, 360)
}

// ---------------------------------------------------------------------------
// Component tree
// ---------------------------------------------------------------------------

class ComponentWalker {
  stages: Stage[] = []
  motors: Motor[] = []
  devices: RecoveryDevice[] = []
  overrides: MassOverride[] = []
  radii: number[] = []
  lengthM = 0
  lengthOk = true
  nonstacked: string[] = []

  constructor(private readonly issues: Issue[]) {}

  run(rocketEl: Element): void {
    let stageIndex = 0
    for (const child of kids(kid(rocketEl, 'subcomponents'))) {
      if (lname(child) === 'stage') {
        this.stage(child, stageIndex)
        stageIndex++
      } else {
        // very old files could hang components straight off the rocket
        this.component(child, stageIndex, true, false)
      }
    }
  }

  private stage(el: Element, index: number): void {
    this.stages.push({
      index,
      name: text(el, 'name') ?? `Stage ${index + 1}`,
      componentId: text(el, 'id'),
      separationEvent: normEvent(text(el, 'separationevent')),
      separationDelayS: num(el, 'separationdelay'),
    })
    this.massOverride(el, 'stage')
    for (const child of kids(kid(el, 'subcomponents'))) this.component(child, index, true, false)
  }

  private component(el: Element, stage: number, topLevel: boolean, inPod: boolean): void {
    const tag = lname(el)
    const name = text(el, 'name') ?? tag
    this.massOverride(el, tag)

    if (EXTERNAL_BODY_TAGS.has(tag) && !inPod) {
      this.collectRadii(el, tag)
      if (topLevel) {
        const length = num(el, 'length')
        if (length === null) {
          this.lengthOk = false
          this.issues.push({ severity: 'warning', field: `component[${name}].length`, message: 'Missing length.' })
        } else {
          this.lengthM += length
        }
        const method = attr(kid(el, 'axialoffset'), 'method') ?? ''
        if (method && method.toLowerCase() !== 'after') this.nonstacked.push(name)
      }
    }

    if (RECOVERY_TAGS.has(tag)) this.recovery(el, tag as 'parachute' | 'streamer', stage)
    for (const mount of kids(el, 'motormount')) this.motorMount(el, mount, stage)

    for (const child of kids(kid(el, 'subcomponents'))) {
      this.component(child, stage, false, inPod || POD_TAGS.has(tag))
    }
  }

  private collectRadii(el: Element, tag: string): void {
    const names: Record<string, string[]> = {
      nosecone: ['aftradius'],
      bodytube: ['radius', 'outerradius'],
      transition: ['foreradius', 'aftradius'],
    }
    for (const n of names[tag]) {
      const value = num(el, n)
      if (value !== null && value > 0) this.radii.push(value)
    }
  }

  private massOverride(el: Element, tag: string): void {
    const mass = num(el, 'overridemass')
    const cg = num(el, 'overridecg')
    if (mass === null && cg === null) return
    const sub = text(el, 'overridesubcomponentsmass') ?? text(el, 'overridesubcomponents')
    this.overrides.push({
      componentId: text(el, 'id'),
      componentName: text(el, 'name') ?? tag,
      componentType: tag,
      massKg: mass,
      cgM: cg,
      includesSubcomponents: !!bool(sub),
    })
  }

  private recovery(el: Element, tag: 'parachute' | 'streamer', stage: number): void {
    const name = text(el, 'name') ?? tag
    const [cd, cdAuto] = numAuto(el, 'cd')
    let deploy = deploySettings(el)
    if (deploy === null) {
      this.issues.push({ severity: 'warning', field: `recovery[${name}].deployevent`, message: 'No deployment event in the file; assuming apogee.' })
      deploy = { event: 'apogee', altitudeM: null, delayS: 0 }
    }
    const overrides: Record<string, DeploySettings> = {}
    for (const dc of kids(el, 'deploymentconfiguration')) {
      const cfg = attr(dc, 'configid')
      if (cfg) overrides[cfg] = deploySettings(dc, deploy) ?? deploy
    }
    const device: RecoveryDevice = {
      componentId: text(el, 'id') ?? `${tag}-${this.devices.length + 1}`,
      name,
      kind: tag,
      stageIndex: stage,
      cd,
      cdAuto: cdAuto || cd === null,
      diameterM: null,
      stripLengthM: null,
      stripWidthM: null,
      materialDensityKgM2: attrNum(kid(el, 'material'), 'density'),
      deploy,
      deployOverrides: overrides,
    }
    if (tag === 'parachute') {
      device.diameterM = num(el, 'diameter')
      if (!device.diameterM) {
        this.issues.push({ severity: 'warning', field: `recovery[${name}].diameter`, message: 'Parachute diameter missing; enter it by hand.' })
      }
    } else {
      device.stripLengthM = num(el, 'striplength')
      device.stripWidthM = num(el, 'stripwidth')
      if (!(device.stripLengthM && device.stripWidthM)) {
        this.issues.push({ severity: 'warning', field: `recovery[${name}].size`, message: 'Streamer length/width missing; enter them by hand.' })
      }
    }
    if (device.cd === null) {
      const auto = effectiveCd(device)
      const message =
        auto !== null
          ? `Cd is 'auto'; OpenRocket uses ${+auto.toPrecision(3)}.`
          : "Cd is 'auto' and can't be computed (material density missing)."
      this.issues.push({ severity: 'info', field: `recovery[${name}].cd`, message })
    }
    this.devices.push(device)
  }

  private motorMount(compEl: Element, mount: Element, stage: number): void {
    const mountName = text(compEl, 'name') ?? lname(compEl)
    const mountId = text(compEl, 'id')
    const defaultIgnition: [string | null, number | null] = [text(mount, 'ignitionevent'), num(mount, 'ignitiondelay')]
    const ignition = new Map<string, [string | null, number | null]>()
    for (const ic of kids(mount, 'ignitionconfiguration')) {
      const cfg = attr(ic, 'configid')
      if (cfg) ignition.set(cfg, [text(ic, 'ignitionevent'), num(ic, 'ignitiondelay')])
    }
    for (const m of kids(mount, 'motor')) {
      const cfg = attr(m, 'configid')
      if (!cfg) {
        this.issues.push({ severity: 'warning', field: `motor[${mountName}]`, message: 'Motor without a configuration ID was skipped.' })
        continue
      }
      const delayText = (text(m, 'delay') ?? '').toLowerCase()
      const plugged = PLUGGED_DELAY_WORDS.has(delayText)
      const [event, delay] = ignition.get(cfg) ?? defaultIgnition
      this.motors.push({
        configId: cfg,
        mountId,
        mountName,
        stageIndex: stage,
        manufacturer: text(m, 'manufacturer'),
        designation: text(m, 'designation'),
        diameterM: num(m, 'diameter'),
        lengthM: num(m, 'length'),
        delayS: plugged ? null : num(m, 'delay'),
        plugged,
        motorType: text(m, 'type'),
        ignitionEvent: event,
        ignitionDelayS: delay,
      })
    }
  }
}

function deploySettings(el: Element, fallback?: DeploySettings): DeploySettings | null {
  const event = normEvent(text(el, 'deployevent'))
  const altitude = num(el, 'deployaltitude')
  const delay = num(el, 'deploydelay')
  if (!fallback && event === null) return null
  const base = fallback ?? { event: 'apogee', altitudeM: null, delayS: 0 }
  return {
    event: event ?? base.event,
    altitudeM: altitude ?? base.altitudeM,
    delayS: delay ?? base.delayS,
  }
}

function motorConfigDecls(rocketEl: Element): Map<string, MotorConfig> {
  const decls = new Map<string, MotorConfig>()
  for (const mc of kids(rocketEl, 'motorconfiguration')) {
    const cfg = attr(mc, 'configid')
    if (cfg) {
      decls.set(cfg, {
        configId: cfg,
        name: text(mc, 'name') || attr(mc, 'name') || null,
        isDefault: (attr(mc, 'default') ?? '').toLowerCase() === 'true',
        motors: [],
      })
    }
  }
  return decls
}

function mergeMotorConfigs(decls: Map<string, MotorConfig>, motors: Motor[]): MotorConfig[] {
  for (const motor of motors) {
    let cfg = decls.get(motor.configId)
    if (!cfg) {
      cfg = { configId: motor.configId, name: null, isDefault: false, motors: [] }
      decls.set(motor.configId, cfg)
    }
    cfg.motors.push(motor)
  }
  return [...decls.values()]
}

// ---------------------------------------------------------------------------
// Simulations
// ---------------------------------------------------------------------------

function parseSimulation(el: Element, issues: Issue[]): Simulation {
  const name = text(el, 'name') ?? '(unnamed simulation)'
  const sim: Simulation = {
    name,
    status: attr(el, 'status'),
    conditions: parseConditions(kid(el, 'conditions')),
    summary: null,
    branches: [],
    warnings: [],
  }
  const flight = kid(el, 'flightdata')
  if (flight) {
    const summary: FlightSummary = {
      maxAltitudeM: attrNum(flight, 'maxaltitude'),
      maxVelocityMs: attrNum(flight, 'maxvelocity'),
      maxAccelerationMs2: attrNum(flight, 'maxacceleration'),
      maxMach: attrNum(flight, 'maxmach'),
      timeToApogeeS: attrNum(flight, 'timetoapogee'),
      flightTimeS: attrNum(flight, 'flighttime'),
      groundHitVelocityMs: attrNum(flight, 'groundhitvelocity'),
      railExitVelocityMs: attrNum(flight, 'launchrodvelocity'),
      deploymentVelocityMs: attrNum(flight, 'deploymentvelocity'),
      optimumDelayS: attrNum(flight, 'optimumdelay'),
    }
    sim.summary = summary
    sim.warnings = kids(flight, 'warning').map((w) => attr(w, 'type') || ownText(w).trim())
    sim.branches = kids(flight, 'databranch').map(parseBranch)
  }

  const where = `simulation[${name}]`
  if (simIsOutdated(sim)) {
    issues.push({
      severity: 'warning',
      field: where,
      message: `'${sim.name}' is marked out of date in OpenRocket (the design changed after it ran). Re-run it in OpenRocket and save.`,
    })
  }
  if (!flight) {
    issues.push({
      severity: 'warning',
      field: where,
      message: 'No saved flight data. Run the simulation in OpenRocket and save the file with simulation data included.',
    })
  } else if (!simHasTimeSeries(sim)) {
    issues.push({
      severity: 'info',
      field: where,
      message:
        "Only summary values were saved (no time series). The planner works from OpenRocket's numbers (apogee, rail exit, ground-hit speed); saving with all simulation data adds measured descent rates, stability and weathercocking.",
    })
  } else {
    const b = mainBranch(sim)!
    const missing = ['time', 'altitude', 'vz'].filter((k) => !(k in b.columns))
    if (missing.length) issues.push({ severity: 'warning', field: where, message: `Time series is missing columns: ${missing.join(', ')}.` })
  }
  if (sim.conditions.windFromDeg === null && sim.conditions.windSpeedMs) {
    issues.push({
      severity: 'info',
      field: where,
      message: 'No wind direction stored (older OpenRocket); it will be inferred from which way the simulated rocket drifted.',
    })
  }
  return sim
}

function parseConditions(el: Element | null): LaunchConditions {
  const c = emptyConditions()
  if (!el) return c
  c.configId = text(el, 'configid') ?? attr(el, 'configid')
  c.railLengthM = num(el, 'launchrodlength')
  c.railAngleDeg = num(el, 'launchrodangle')
  c.railDirectionDeg = num(el, 'launchroddirection')
  c.launchIntoWind = bool(text(el, 'launchintowind'))
  c.windTurbulence = num(el, 'windturbulence')
  c.launchAltitudeM = num(el, 'launchaltitude')
  c.latitudeDeg = num(el, 'launchlatitude')
  c.longitudeDeg = num(el, 'launchlongitude')
  c.timeStepS = num(el, 'timestep')

  let speed = num(el, 'windaverage')
  let direction = num(el, 'winddirection')
  for (const wind of kids(el, 'wind')) {
    const model = (attr(wind, 'model') ?? '').toLowerCase().replace(/-/g, '')
    if (model === 'average') {
      const s = num(wind, 'speed')
      const d = num(wind, 'direction')
      speed = s ?? speed
      direction = d ?? direction
    } else if (model === 'multilevel') {
      c.windLevelsRef = (attr(wind, 'altituderef') ?? 'msl').toLowerCase()
      for (const lv of kids(wind, 'windlevel')) {
        const alt = attrNum(lv, 'altitude')
        const spd = attrNum(lv, 'speed')
        if (alt === null || spd === null) continue
        const d = attrNum(lv, 'direction')
        c.windLevels.push({ altitudeM: alt, speedMs: spd, fromDeg: d !== null ? windDirToDeg(d) : 0, stddevMs: attrNum(lv, 'standarddeviation') })
      }
    }
  }
  c.windLevels.sort((a, b) => a.altitudeM - b.altitudeM)
  const modelType = (text(el, 'windmodeltype') ?? 'average').toLowerCase().replace(/[- ]/g, '')
  c.windModel = modelType.startsWith('multi') && c.windLevels.length ? 'multilevel' : 'average'
  c.windSpeedMs = speed
  c.windDirectionRaw = direction
  c.windFromDeg = direction !== null ? windDirToDeg(direction) : null

  const atmosphere = kid(el, 'atmosphere')
  if (atmosphere) {
    c.atmosphereModel = (attr(atmosphere, 'model') ?? 'isa').toLowerCase()
    c.baseTemperatureK = num(atmosphere, 'basetemperature')
    c.basePressurePa = num(atmosphere, 'basepressure')
  }
  return c
}

function parseCell(raw: string): number {
  const t = raw.trim()
  if (!t) return NaN
  const v = Number(t)
  if (!Number.isNaN(v)) return v
  return parseNumber(t)[0] ?? NaN
}

function parseBranch(el: Element): DataBranch {
  const typesAttr = attr(el, 'types')
  const rawNames = (typesAttr ?? '').split(',').map((n) => n.trim())
  const ncol = typesAttr ? rawNames.length : 0
  const rows: string[] = []
  for (const dp of kids(el, 'datapoint')) {
    const t = ownText(dp).trim()
    if (t) rows.push(t)
  }
  const columnsData: Float64Array[] = Array.from({ length: ncol }, () => new Float64Array(rows.length))
  for (let r = 0; r < rows.length; r++) {
    const parts = rows[r].split(',')
    for (let i = 0; i < ncol; i++) columnsData[i][r] = i < parts.length ? parseCell(parts[i]) : NaN
  }

  const columns: Record<string, Float64Array> = {}
  const unmapped: string[] = []
  rawNames.slice(0, ncol).forEach((name, i) => {
    const key = ALIAS_TO_KEY.get(name)
    if (key && !(key in columns)) columns[key] = columnsData[i]
    else unmapped.push(name)
  })

  const events: FlightEvent[] = []
  for (const ev of kids(el, 'event')) {
    const t = parseNumber(attr(ev, 'time'))[0]
    if (t !== null) events.push({ timeS: t, kind: (attr(ev, 'type') ?? '').toLowerCase(), sourceId: attr(ev, 'source') })
  }
  events.sort((a, b) => a.timeS - b.timeS) // Array.prototype.sort is stable
  const attrs: Record<string, string> = {}
  for (const a of Array.from(el.attributes)) if (a.name !== 'types' && a.name !== 'name') attrs[a.name] = a.value
  return { name: attr(el, 'name') || 'Sustainer', columns, rawNames: rawNames.slice(0, ncol), events, unmapped, attrs }
}

// ---------------------------------------------------------------------------
// Whole-design checks
// ---------------------------------------------------------------------------

function designLevelIssues(design: RocketDesign, walker: ComponentWalker): void {
  const add = (severity: Issue['severity'], field: string, message: string) => design.issues.push({ severity, field, message })
  if (design.referenceDiameterM === null) add('warning', 'rocket.diameter', "Couldn't determine the body diameter; enter it by hand.")
  if (design.overallLengthM === null) add('warning', 'rocket.length', "Couldn't determine the overall length; enter it by hand.")
  else if (walker.nonstacked.length) {
    add(
      'info',
      'rocket.length',
      `Length assumes body parts are stacked end to end, but these use custom positions: ${walker.nonstacked.join(', ')}.`,
    )
  }
  if (!design.motorConfigs.length) add('warning', 'rocket.motors', 'No motor configurations in the file.')
  for (const cfg of design.motorConfigs) {
    if (!cfg.motors.length) add('info', `motorconfig[${configLabel(cfg)}]`, 'Configuration has no motors loaded.')
    for (const m of cfg.motors) if (!m.plugged && m.delayS === null) add('warning', `motor[${m.designation ?? '?'}]`, 'Motor delay missing.')
  }
  if (!design.recoveryDevices.length) add('warning', 'rocket.recovery', 'No parachutes or streamers in the design.')
  if (!design.simulations.length) {
    add(
      'warning',
      'rocket.simulations',
      'No saved simulations. Run one in OpenRocket and save, or enter apogee and rail-exit speed by hand. Descent rates will be estimated from chute size, Cd and mass.',
    )
  }
  const known = new Set(design.motorConfigs.map((c) => c.configId))
  for (const sim of design.simulations) {
    if (sim.conditions.configId && known.size && !known.has(sim.conditions.configId)) {
      add('warning', `simulation[${sim.name}]`, "Uses a motor configuration that isn't in the design.")
    }
  }
}
