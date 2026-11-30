/**
 * The default site: the Champlain Region Model Rocket Club field on Maquam Shore Rd
 * (VT-36), St. Albans, VT, with the club's usual rails. Any of it can be changed on the
 * Sites page (the pad can be set from your phone's GPS).
 */

import { siteFromJson, type Site, type SiteJson } from './site'

export const CRMRC_NOTES = ''

/** What the first version of the app wrote into the CRMRC notes; replaced on upgrade. */
export const OLD_CRMRC_NOTES =
  'Pad coordinates, field elevation and rail lengths are placeholders. Set them on the Sites page (use your phone GPS at the pad, or Google Maps), and draw the hazards on the map.'

export const CRMRC_JSON: SiteJson = {
  id: 'crmrc',
  name: 'CRMRC - Maquam Shore Rd, St. Albans, VT',
  description: 'Champlain Region Model Rocket Club field on Maquam Shore Rd (VT-36), St. Albans, VT.',
  timezone: 'America/New_York',
  elevation_ft: 110,
  waiver_ceiling_ft: 10000,
  waiver_reference: 'AGL',
  magnetic_declination_deg: -14,
  pads: [{ name: 'HPR pad', lat: 44.83, lon: -73.15 }],
  rails: [
    { name: '6 ft rod', length_ft: 6 },
    { name: '8 ft 1010 rail', length_ft: 8 },
    { name: '10 ft 1010 rail', length_ft: 10 },
    { name: '12 ft 1515 rail', length_ft: 12 },
  ],
  notes: CRMRC_NOTES,
}

export const crmrcSite = (): Site => siteFromJson(structuredClone(CRMRC_JSON))
