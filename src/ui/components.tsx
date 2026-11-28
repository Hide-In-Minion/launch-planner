/** Small shared form and display components. */

import { useEffect, useRef, useState, type ReactNode } from 'react'

export function Card({ title, actions, children, id }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="card" id={id}>
      {(title || actions) && (
        <div className="card-head">
          {title ? <h2>{title}</h2> : <span />}
          {actions ? <div className="button-row">{actions}</div> : null}
        </div>
      )}
      {children}
    </section>
  )
}

const STATUS_TEXT: Record<string, string> = { pass: 'PASS', warn: 'CAUTION', fail: 'NO-GO', 'n/a': 'N/A', GO: 'GO', CAUTION: 'CAUTION', 'NO-GO': 'NO-GO' }

export function Badge({ status, children }: { status: string; children?: ReactNode }) {
  const cls = status === 'n/a' ? 's-na' : `s-${status}`
  return <span className={`badge ${cls}`}>{children ?? STATUS_TEXT[status] ?? status}</span>
}

const toText = (v: number | null | undefined, digits?: number): string =>
  v === null || v === undefined || !Number.isFinite(v) ? '' : digits !== undefined ? String(+v.toFixed(digits)) : String(v)

/**
 * A number input that keeps what you type until you leave the field (so "1." or "-" aren't
 * fought over), then reports a number, or null when blank.
 */
export function NumberField(props: {
  label: ReactNode
  value: number | null | undefined
  onChange: (v: number | null) => void
  unit?: string
  digits?: number
  placeholder?: string
  min?: number
  max?: number
  disabled?: boolean
  id?: string
}) {
  const { label, value, onChange, unit, digits, placeholder, min, max, disabled } = props
  const [text, setText] = useState(toText(value, digits))
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(toText(value, digits))
  }, [value, digits])
  const commit = () => {
    const t = text.trim()
    if (!t) return onChange(null)
    let n = Number(t)
    if (!Number.isFinite(n)) return setText(toText(value, digits))
    if (min !== undefined) n = Math.max(min, n)
    if (max !== undefined) n = Math.min(max, n)
    onChange(n)
    setText(toText(n, digits))
  }
  return (
    <label className="field">
      {label}
      <span className="control">
        <input
          type="text"
          inputMode="decimal"
          value={text}
          placeholder={placeholder}
          disabled={disabled}
          onFocus={() => (focused.current = true)}
          onBlur={() => {
            focused.current = false
            commit()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          }}
          onChange={(e) => setText(e.target.value)}
        />
        {unit ? <span className="unit">{unit}</span> : null}
      </span>
    </label>
  )
}

export function TextField(props: { label: ReactNode; value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean }) {
  const [text, setText] = useState(props.value)
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(props.value)
  }, [props.value])
  const common = {
    value: text,
    placeholder: props.placeholder,
    onFocus: () => (focused.current = true),
    onBlur: () => {
      focused.current = false
      if (text !== props.value) props.onChange(text)
    },
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
  }
  return (
    <label className="field">
      {props.label}
      {props.multiline ? <textarea {...common} /> : <input type="text" {...common} />}
    </label>
  )
}

export interface Option {
  value: string
  label: string
  group?: string
}

export function SelectField({ label, value, options, onChange, disabled }: { label: ReactNode; value: string; options: Option[]; onChange: (v: string) => void; disabled?: boolean }) {
  const groups = [...new Set(options.map((o) => o.group ?? ''))]
  return (
    <label className="field">
      {label}
      <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {groups.map((g) =>
          g ? (
            <optgroup key={g} label={g}>
              {options
                .filter((o) => o.group === g)
                .map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
            </optgroup>
          ) : (
            options
              .filter((o) => !o.group)
              .map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))
          ),
        )}
      </select>
    </label>
  )
}

export function Check({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  )
}

/** A file button that also accepts a dropped file. */
export function FileDrop({ accept, label, hint, onFile }: { accept: string; label: string; hint?: string; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  return (
    <div
      className={`dropzone${over ? ' over' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const f = e.dataTransfer.files?.[0]
        if (f) onFile(f)
      }}
    >
      <button type="button" className="primary" onClick={() => input.current?.click()}>
        {label}
      </button>
      {hint ? <p className="muted">{hint}</p> : null}
      <input
        ref={input}
        type="file"
        accept={accept}
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onFile(f)
          e.target.value = ''
        }}
      />
    </div>
  )
}

export function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
      <div style={{ width: `${total ? (100 * done) / total : 0}%` }} />
    </div>
  )
}

/** Save a Blob as a file download. */
export function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Current position from the phone's GPS (needs https and the user's permission). */
export function getGps(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('This browser has no GPS access.'))
    navigator.geolocation.getCurrentPosition(resolve, (e) => reject(new Error(e.message || 'Could not get a GPS fix.')), {
      enableHighAccuracy: true,
      timeout: 30000,
      maximumAge: 0,
    })
  })
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}
