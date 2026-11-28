/** One-page PDF report (filled in by the report step). */
import type { HourPlan, RocketSelection } from '../planner/planner'
import type { Spreads } from '../model/montecarlo'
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

export async function makeReport(input: ReportInput): Promise<void> {
  void input
  throw new Error('The PDF report is not built yet.')
}
