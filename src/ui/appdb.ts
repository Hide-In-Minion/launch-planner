/** The app's one database, plus first-run defaults. */

import { PlannerDB, nowIso } from '../library/db'
import { crmrcSite } from '../sites/crmrc'

export const db = new PlannerDB()

/** On first run, add the CRMRC site (with its placeholders) so there's somewhere to plan. */
export async function ensureDefaults(): Promise<void> {
  if ((await db.sites.count()) === 0) await db.sites.put({ ...crmrcSite(), updatedAt: nowIso() })
}
