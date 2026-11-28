/**
 * One-page PDF launch plan: verdict and reasons, the map, the key numbers, every check, and
 * the hour-by-hour summary. Built with jsPDF in the browser; nothing is uploaded.
 */

import { jsPDF } from 'jspdf'
import { reasons, type CheckResult } from '../checks/checks'
import { bearingDeg, compassPoint } from '../lib/geo'
import { mToFt, msToFps, msToMph } from '../lib/units'
import type { Spreads } from '../model/montecarlo'
import { landingDistanceM, type HourPlan, type RocketSelection } from '../planner/planner'
import type { Pad, Rail, Site } from '../sites/site'

export interface ReportInput {
  plan: HourPlan
  plans: HourPlan[]
  selection: RocketSelection
  site: Site
  pad: Pad
  rail: Rail | null
  spreads: Spreads
  tz: string
}

const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'
const REPLACE: Record<string, string> = { '→': '->', '−': '-', '≈': '~', '≤': '<=', '≥': '>=', 'σ': 's', 'β': 'beta', 'ρ': 'rho', '√': 'sqrt', '…': '...' }

/** jsPDF's built-in Helvetica only has the Windows-1252 characters. */
export function pdfText(s: string): string {
  let out = ''
  for (const ch of s) {
    const code = ch.codePointAt(0)!
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.includes(ch)) out += ch
    else out += REPLACE[ch] ?? (ch === '\n' ? ' ' : '?')
  }
  return out
}

const fmtTime = (ms: number, tz: string, opts: Intl.DateTimeFormatOptions): string => {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }).format(ms)
  } catch {
    return new Intl.DateTimeFormat('en-US', opts).format(ms)
  }
}
const ft = (m: number | null | undefined): string => (m === null || m === undefined ? '-' : `${Math.round(mToFt(m)).toLocaleString('en-US')} ft`)
const RGB: Record<string, [number, number, number]> = {
  GO: [26, 127, 55],
  CAUTION: [178, 107, 0],
  'NO-GO': [180, 35, 24],
  pass: [26, 127, 55],
  warn: [178, 107, 0],
  fail: [180, 35, 24],
  'n/a': [91, 101, 115],
}
const LABEL: Record<string, string> = { pass: 'PASS', warn: 'CAUTION', fail: 'NO-GO', 'n/a': 'N/A' }

/** Lay out the page. `mapImage` is a JPEG data URL, or empty to leave the map out. */
export function buildReport(input: ReportInput, mapImage: string): jsPDF {
  const { plan, plans, selection, site, pad, rail, spreads, tz } = input
  const doc = new jsPDF({ unit: 'pt', format: 'letter' })
  const W = 612
  const M = 30
  const text = (s: string, x: number, y: number, opts?: { maxWidth?: number; align?: 'left' | 'right' | 'center' }) => doc.text(pdfText(s), x, y, opts)

  // Header
  const g = plan.gonogo
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(14)
  const title = (doc.splitTextToSize(pdfText(`Launch plan: ${selection.label}`), W - 2 * M - 112) as string[]).slice(0, 2)
  doc.text(title, M, 36)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.setTextColor(70)
  const sub = (
    doc.splitTextToSize(
      pdfText(
        `${site.name}, ${pad.name} (${pad.lat.toFixed(5)}, ${pad.lon.toFixed(5)})${pad.placeholder ? ' [placeholder location]' : ''}  ·  ${fmtTime(plan.conditions.timeMs, tz, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}${rail ? `  ·  ${rail.name}` : ''}`,
      ),
      W - 2 * M - 112,
    ) as string[]
  ).slice(0, 2)
  const subY = 36 + 16 * title.length
  doc.text(sub, M, subY)
  doc.setTextColor(0)
  const [r, gg, b] = RGB[g.overall]
  doc.setFillColor(r, gg, b)
  doc.roundedRect(W - M - 100, 22, 100, 36, 5, 5, 'F')
  doc.setTextColor(255)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(17)
  text(g.overall, W - M - 50, 46, { align: 'center' })
  doc.setTextColor(0)

  // Map (left) and key numbers (right)
  let y = Math.max(70, subY + 11 * sub.length + 4)
  const mapW = 330
  const mapH = Math.round((mapW * 700) / 900)
  if (mapImage) doc.addImage(mapImage, 'JPEG', M, y, mapW, mapH)
  else {
    doc.setDrawColor(180)
    doc.rect(M, y, mapW, mapH)
    doc.setFontSize(9)
    text('Map imagery unavailable (offline and not cached).', M + 10, y + 20)
  }
  doc.setFontSize(7)
  doc.setTextColor(90)
  text('White: pad  Orange: apogee  Blue: descent track  Red: most likely landing  Purple: layer model  Yellow: 95% ellipse and simulated landings', M, y + mapH + 9, { maxWidth: mapW })
  doc.setTextColor(0)

  const p = plan.prediction
  const d = plan.dispersion?.result ?? null
  const c = plan.conditions
  const kx = M + mapW + 14
  const rows: [string, string][] = []
  if (p) {
    const dist = landingDistanceM(plan)
    rows.push(
      ['Apogee', `${ft(p.apogee.altitudeM)} AGL, ${ft(p.apogee.upwindOffsetM)} upwind`],
      ['Most likely landing', `${ft(dist)} ${compassPoint(bearingDeg(p.full.landingEastM, p.full.landingNorthM))} of the pad`],
      ['Layer model', `${ft(Math.hypot(p.layer.landingEastM, p.layer.landingNorthM))} ${compassPoint(bearingDeg(p.layer.landingEastM, p.layer.landingNorthM))}`],
      ['Descent', `${p.full.descentTimeS.toFixed(0)} s; ground hit ${msToFps(p.full.groundSpeedMs).toFixed(0)} ft/s`],
      ['95% landing ellipse', d ? `${Math.round(2 * mToFt(d.ellipse.semiMajorM)).toLocaleString('en-US')} x ${Math.round(2 * mToFt(d.ellipse.semiMinorM)).toLocaleString('en-US')} ft (${d.runs.toLocaleString('en-US')} runs)` : 'not run'],
      ['Monte Carlo spreads', `wind ±${spreads.windSpeedPct}%, ±${spreads.windDirDeg}°; descent ±${spreads.descentPct}% (2 sigma)`],
    )
    if (p.rail?.velocityMs) rows.push(['Rail exit', `${msToFps(p.rail.velocityMs).toFixed(0)} ft/s, ${p.rail.aoaDeg !== null ? `${p.rail.aoaDeg.toFixed(0)}° angle of attack` : ''}`])
  }
  rows.push(
    ['Surface wind', c.surfaceWindMs !== null ? `${msToMph(c.surfaceWindMs).toFixed(0)} mph from ${c.surfaceWindFromDeg !== null ? `${c.surfaceWindFromDeg.toFixed(0)}° (${compassPoint(c.surfaceWindFromDeg)})` : '?'}${c.gustMs !== null ? `, gusts ${msToMph(c.gustMs).toFixed(0)} mph` : ''}` : '-'],
    ['Sky / precipitation', `${c.skyCoverPct !== null ? `${c.skyCoverPct.toFixed(0)}% cover` : '-'}${c.ceilingM !== null ? `, ceiling ${ft(c.ceilingM)}` : ''}; ${c.precipPct !== null ? `${c.precipPct.toFixed(0)}%` : '-'} precip`],
    ['Weather source', c.sources.join(' + ') || '-'],
    ['Rocket inputs', `${selection.analysis.simName}${selection.tuning && (selection.tuning.descentRateFactor !== 1 || selection.tuning.weathercockFactor !== 1) ? `; tuned descent x${selection.tuning.descentRateFactor.toFixed(2)}, weathercock x${selection.tuning.weathercockFactor.toFixed(2)}` : ''}`],
  )
  let ky = y + 8
  for (const [k, v] of rows) {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(8)
    text(k, kx, ky)
    doc.setFont('helvetica', 'normal')
    const lines = doc.splitTextToSize(pdfText(v), W - M - kx) as string[]
    doc.text(lines, kx, ky + 10)
    ky += 12 + 10 * lines.length
  }

  // Reasons
  y = Math.max(y + mapH + 32, ky + 4)
  const why = reasons(g)
  if (why.length) {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10)
    text(g.overall === 'GO' ? 'Notes' : 'Why', M, y)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    y += 12
    for (const reason of why.slice(0, 6)) {
      const lines = doc.splitTextToSize(pdfText(`• ${reason}`), W - 2 * M) as string[]
      doc.text(lines.slice(0, 2), M, y)
      y += 10 * Math.min(lines.length, 2)
    }
    if (why.length > 6) {
      text(`...and ${why.length - 6} more in the checks table.`, M, y)
      y += 10
    }
  }

  // Checks table
  y += 8
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(10)
  text('Checks', M, y)
  y += 4
  const results: CheckResult[] = g.results
  doc.setFontSize(7.5)
  for (const res of results) {
    if (y > 640) break
    y += 10.5
    doc.setFont('helvetica', 'bold')
    const [cr, cg, cb] = RGB[res.status]
    doc.setTextColor(cr, cg, cb)
    text(LABEL[res.status], M, y)
    doc.setTextColor(0)
    text(res.name.length > 34 ? `${res.name.slice(0, 33)}…` : res.name, M + 46, y)
    doc.setFont('helvetica', 'normal')
    text(res.value.length > 22 ? `${res.value.slice(0, 21)}…` : res.value, M + 205, y)
    const detail = doc.splitTextToSize(pdfText(res.detail), W - M - (M + 300)) as string[]
    doc.text(detail[0] + (detail.length > 1 ? '…' : ''), M + 300, y)
  }

  // Hourly summary
  y += 18
  if (plans.length > 1 && y < 690) {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(10)
    text('Hour by hour', M, y)
    y += 12
    doc.setFontSize(7.5)
    const cols = [M, M + 52, M + 140, M + 182, M + 220, M + 262, M + 330, M + 430, M + 510]
    const head = ['Time', 'Wind', 'Gust', 'Sky', 'Precip', 'Ceiling', 'Landing', '95% ellipse', 'Status']
    head.forEach((h, i) => text(h, cols[i], y))
    doc.setFont('helvetica', 'normal')
    for (const h of plans) {
      if (y > 748) break
      y += 9.2
      const hc = h.conditions
      const hd = h.dispersion?.result
      const dist = landingDistanceM(h)
      const cells = [
        fmtTime(hc.timeMs, tz, { hour: 'numeric', minute: '2-digit' }),
        hc.surfaceWindMs !== null ? `${msToMph(hc.surfaceWindMs).toFixed(0)} mph ${hc.surfaceWindFromDeg !== null ? compassPoint(hc.surfaceWindFromDeg) : ''}` : '-',
        hc.gustMs !== null ? msToMph(hc.gustMs).toFixed(0) : '-',
        hc.skyCoverPct !== null ? `${hc.skyCoverPct.toFixed(0)}%` : '-',
        hc.precipPct !== null ? `${hc.precipPct.toFixed(0)}%` : '-',
        hc.ceilingM !== null ? ft(hc.ceilingM) : '-',
        dist !== null && h.prediction ? `${ft(dist)} ${compassPoint(bearingDeg(h.prediction.full.landingEastM, h.prediction.full.landingNorthM))}` : '-',
        hd ? `${Math.round(2 * mToFt(hd.ellipse.semiMajorM))} x ${Math.round(2 * mToFt(hd.ellipse.semiMinorM))} ft` : '-',
        h.gonogo.overall,
      ]
      if (h.conditions.timeMs === plan.conditions.timeMs) doc.setFont('helvetica', 'bold')
      cells.forEach((cell, i) => {
        if (i === 8) {
          const [sr, sg, sb] = RGB[h.gonogo.overall]
          doc.setTextColor(sr, sg, sb)
        }
        text(cell, cols[i], y)
        doc.setTextColor(0)
      })
      doc.setFont('helvetica', 'normal')
    }
  }

  // Footer
  doc.setFontSize(6.8)
  doc.setTextColor(90)
  text(
    `Planning aid only: not a replacement for the Range Safety Officer, the NAR/TRA safety codes, the site waiver, or your judgment at the pad. Weather: National Weather Service and Open-Meteo. Imagery: Esri. Made ${new Date().toLocaleString('en-US')} with Launch Planner.`,
    M,
    770,
    { maxWidth: W - 2 * M },
  )
  doc.setTextColor(0)
  return doc
}

export const reportFilename = (input: ReportInput): string => {
  const day = new Date(input.plan.conditions.timeMs).toISOString().slice(0, 13).replace('T', '-')
  const name = input.selection.label.split(' v')[0].replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'rocket'
  return `launch-plan-${name}-${day}h.pdf`
}

export async function makeReport(input: ReportInput): Promise<void> {
  const { renderStaticMap } = await import('./staticmap')
  let image = ''
  try {
    image = await renderStaticMap(input.site, input.pad, input.plan)
  } catch {
    image = ''
  }
  buildReport(input, image).save(reportFilename(input))
}
