/** Forms for rockets entered by hand and for flight values an .ork file is missing. */

import { useState } from 'react'
import { fpsToMs, ftPerMphToMPerMs, ftToM, inToM, kgToLb, lbToKg, mPerMsToFtPerMph, mToFt, mToIn, msToFps } from '../../lib/units'
import { manualDevice, manualFlight, type ManualDevice, type ManualFlight, type ManualRocket } from '../../library/manual'
import { Check, NumberField, SelectField, TextField } from '../components'

export interface FlightDraft {
  apogeeFt: number | null
  massLb: number | null
  timeToApogeeS: number | null
  burnoutS: number | null
  railFt: number | null
  railExitFps: number | null
  stabilityCal: number | null
  plugged: boolean
  delayS: number | null
  weathercockFtPerMph: number | null
}

export const flightDraftFrom = (f: ManualFlight | null | undefined): FlightDraft => ({
  apogeeFt: f ? Math.round(mToFt(f.apogeeM)) : null,
  massLb: f ? +kgToLb(f.descentMassKg).toFixed(2) : null,
  timeToApogeeS: f?.timeToApogeeS ?? null,
  burnoutS: f?.burnoutTimeS ?? null,
  railFt: f?.railLengthM ? +mToFt(f.railLengthM).toFixed(1) : null,
  railExitFps: f?.railExitVelocityMs ? +msToFps(f.railExitVelocityMs).toFixed(1) : null,
  stabilityCal: f?.stabilityCal ?? null,
  plugged: f ? f.motorDelayS === null : false,
  delayS: f?.motorDelayS ?? null,
  weathercockFtPerMph: f ? +mPerMsToFtPerMph(f.weathercockMPerMs).toFixed(1) : null,
})

/** SI flight values, or a list of what's missing. */
export function flightFromDraft(d: FlightDraft): ManualFlight | string[] {
  const missing: string[] = []
  if (!d.apogeeFt) missing.push('apogee')
  if (!d.massLb) missing.push('descent mass')
  if (missing.length) return missing
  return manualFlight(ftToM(d.apogeeFt!), lbToKg(d.massLb!), {
    timeToApogeeS: d.timeToApogeeS,
    burnoutTimeS: d.burnoutS,
    railLengthM: d.railFt ? ftToM(d.railFt) : null,
    railExitVelocityMs: d.railExitFps ? fpsToMs(d.railExitFps) : null,
    stabilityCal: d.stabilityCal,
    motorDelayS: d.plugged ? null : d.delayS,
    weathercockMPerMs: d.weathercockFtPerMph ? ftPerMphToMPerMs(d.weathercockFtPerMph) : 0,
  })
}

export function FlightFields({ d, set }: { d: FlightDraft; set: (patch: Partial<FlightDraft>) => void }) {
  return (
    <div className="stack">
      <div className="row">
        <NumberField label="Apogee (AGL)" unit="ft" value={d.apogeeFt} min={1} onChange={(v) => set({ apogeeFt: v })} />
        <NumberField label="Mass under the chutes" unit="lb" value={d.massLb} min={0} onChange={(v) => set({ massLb: v })} />
      </div>
      <div className="row">
        <NumberField label="Time to apogee" unit="s" value={d.timeToApogeeS} min={0} onChange={(v) => set({ timeToApogeeS: v })} />
        <NumberField label="Burnout" unit="s" value={d.burnoutS} min={0} onChange={(v) => set({ burnoutS: v })} />
      </div>
      <div className="row">
        <NumberField label="Rail length (for the exit speed)" unit="ft" value={d.railFt} min={0} onChange={(v) => set({ railFt: v })} />
        <NumberField label="Rail exit speed" unit="ft/s" value={d.railExitFps} min={0} onChange={(v) => set({ railExitFps: v })} />
      </div>
      <div className="row">
        <NumberField label="Stability at rail exit" unit="cal" value={d.stabilityCal} onChange={(v) => set({ stabilityCal: v })} />
        <NumberField label="Weathercocking" unit="ft/mph" value={d.weathercockFtPerMph} min={0} onChange={(v) => set({ weathercockFtPerMph: v })} />
      </div>
      <div className="row">
        <Check label="Plugged motor (no ejection charge)" checked={d.plugged} onChange={(v) => set({ plugged: v })} />
        {!d.plugged && <NumberField label="Motor delay" unit="s" value={d.delayS} min={0} onChange={(v) => set({ delayS: v })} />}
      </div>
      <small className="muted">Weathercocking is how far upwind apogee moves per mph of wind (OpenRocket shows it as the apogee's lateral offset). Leave it blank for apogee straight over the pad.</small>
    </div>
  )
}

interface DeviceDraft {
  name: string
  kind: 'parachute' | 'streamer'
  diameterIn: number | null
  stripLengthIn: number | null
  stripWidthIn: number | null
  cd: number | null
  deployEvent: 'apogee' | 'altitude' | 'ejection'
  deployAltFt: number | null
}

const deviceDraft = (d?: ManualDevice): DeviceDraft => ({
  name: d?.name ?? 'Parachute',
  kind: d?.kind ?? 'parachute',
  diameterIn: d?.diameterM ? +mToIn(d.diameterM).toFixed(1) : null,
  stripLengthIn: d?.stripLengthM ? +mToIn(d.stripLengthM).toFixed(1) : null,
  stripWidthIn: d?.stripWidthM ? +mToIn(d.stripWidthM).toFixed(1) : null,
  cd: d?.cd ?? null,
  deployEvent: d?.deployEvent ?? 'apogee',
  deployAltFt: d?.deployAltitudeM ? Math.round(mToFt(d.deployAltitudeM)) : null,
})

const toDevice = (d: DeviceDraft): ManualDevice =>
  manualDevice(d.name || 'Chute', {
    kind: d.kind,
    diameterM: d.diameterIn ? inToM(d.diameterIn) : null,
    stripLengthM: d.stripLengthIn ? inToM(d.stripLengthIn) : null,
    stripWidthM: d.stripWidthIn ? inToM(d.stripWidthIn) : null,
    cd: d.cd,
    deployEvent: d.deployEvent,
    deployAltitudeM: d.deployEvent === 'altitude' && d.deployAltFt ? ftToM(d.deployAltFt) : null,
  })

/** A rocket entered entirely by hand. */
export function ManualRocketForm({ onSave, onCancel }: { onSave: (r: ManualRocket) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState('')
  const [motor, setMotor] = useState('')
  const [diameterIn, setDiameterIn] = useState<number | null>(null)
  const [lengthIn, setLengthIn] = useState<number | null>(null)
  const [flight, setFlight] = useState<FlightDraft>(flightDraftFrom(null))
  const [devices, setDevices] = useState<DeviceDraft[]>([deviceDraft({ ...manualDevice('Drogue') }), deviceDraft({ ...manualDevice('Main'), deployEvent: 'altitude', deployAltitudeM: ftToM(600) })])
  const [error, setError] = useState<string | null>(null)
  const setDev = (i: number, patch: Partial<DeviceDraft>) => setDevices((ds) => ds.map((d, j) => (j === i ? { ...d, ...patch } : d)))
  async function save() {
    const f = flightFromDraft(flight)
    const problems = Array.isArray(f) ? [...f] : []
    if (!name.trim()) problems.unshift('a name')
    if (!devices.length) problems.push('at least one parachute or streamer')
    devices.forEach((d) => {
      if (d.kind === 'parachute' && !d.diameterIn) problems.push(`${d.name || 'chute'} diameter`)
      if (d.kind === 'streamer' && !(d.stripLengthIn && d.stripWidthIn)) problems.push(`${d.name || 'streamer'} size`)
      if (d.deployEvent === 'altitude' && !d.deployAltFt) problems.push(`${d.name || 'chute'} deploy altitude`)
    })
    if (problems.length) return setError(`Still needed: ${problems.join(', ')}.`)
    await onSave({ name: name.trim(), motorLabel: motor.trim(), diameterM: diameterIn ? inToM(diameterIn) : null, lengthM: lengthIn ? inToM(lengthIn) : null, flight: f as ManualFlight, devices: devices.map(toDevice) })
  }
  return (
    <div className="stack">
      <div className="row">
        <TextField label="Rocket name" value={name} onChange={setName} />
        <TextField label="Motor (e.g. AeroTech I229T)" value={motor} onChange={setMotor} />
      </div>
      <div className="row">
        <NumberField label="Body diameter" unit="in" value={diameterIn} min={0} onChange={setDiameterIn} />
        <NumberField label="Length" unit="in" value={lengthIn} min={0} onChange={setLengthIn} />
      </div>
      <h3>Flight</h3>
      <FlightFields d={flight} set={(p) => setFlight((f) => ({ ...f, ...p }))} />
      <h3>Recovery</h3>
      {devices.map((d, i) => (
        <div key={i} className="card" style={{ padding: '0.75rem' }}>
          <div className="row">
            <TextField label="Name" value={d.name} onChange={(v) => setDev(i, { name: v })} />
            <SelectField label="Type" value={d.kind} options={[{ value: 'parachute', label: 'Parachute' }, { value: 'streamer', label: 'Streamer' }]} onChange={(v) => setDev(i, { kind: v as DeviceDraft['kind'] })} />
          </div>
          <div className="row">
            {d.kind === 'parachute' ? (
              <NumberField label="Diameter" unit="in" value={d.diameterIn} min={0} onChange={(v) => setDev(i, { diameterIn: v })} />
            ) : (
              <>
                <NumberField label="Length" unit="in" value={d.stripLengthIn} min={0} onChange={(v) => setDev(i, { stripLengthIn: v })} />
                <NumberField label="Width" unit="in" value={d.stripWidthIn} min={0} onChange={(v) => setDev(i, { stripWidthIn: v })} />
              </>
            )}
            <NumberField label="Cd (blank = OpenRocket auto)" value={d.cd} min={0} onChange={(v) => setDev(i, { cd: v })} />
          </div>
          <div className="row">
            <SelectField
              label="Deploys"
              value={d.deployEvent}
              options={[
                { value: 'apogee', label: 'At apogee' },
                { value: 'ejection', label: 'On motor ejection' },
                { value: 'altitude', label: 'At an altitude on the way down' },
              ]}
              onChange={(v) => setDev(i, { deployEvent: v as DeviceDraft['deployEvent'] })}
            />
            {d.deployEvent === 'altitude' && <NumberField label="Deploy altitude" unit="ft" value={d.deployAltFt} min={0} onChange={(v) => setDev(i, { deployAltFt: v })} />}
          </div>
          <button type="button" className="small danger" onClick={() => setDevices((ds) => ds.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <button type="button" className="small" onClick={() => setDevices((ds) => [...ds, deviceDraft()])}>
        Add a parachute or streamer
      </button>
      {error && <div className="notice error">{error}</div>}
      <div className="button-row">
        <button type="button" className="primary" onClick={() => void save()}>
          Save rocket
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}
