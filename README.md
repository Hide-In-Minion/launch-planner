# HPR Launch Planner (web)

**Live app: https://hide-in-minion.github.io/launch-planner/**

A launch-day planning tool for high-power rocket flights that runs entirely in your
browser, on a laptop at home or a phone at the field. Import your OpenRocket design,
pick the site and the hour, and it predicts where the rocket will land under the
forecast winds aloft, draws a 95% landing ellipse from a Monte Carlo of 1,000 flights,
and runs the go / no-go checks.

> **Planning aid only.** It does not replace the Range Safety Officer, the NAR/TRA safety
> codes, the site's waiver, or your own judgment at the pad.

This is the static-site version of
[hpr-launch-planner](https://github.com/Hide-In-Minion/hpr-launch-planner) (Python /
Streamlit). The physics is a line-by-line port and gives the same numbers.

## What it does

- **OpenRocket import**: reads `.ork` files in every container OpenRocket has used (zip,
  gzip, plain XML). Extracts motors and per-configuration ignition, parachutes and
  streamers with per-configuration deployment, mass overrides, and every saved simulation
  with its full time series. Missing fields are flagged, and you can fill them in.
- **Measured from your sims**: descent rate under each recovery device (from the sim's
  own drag), rail-exit speed for any rail length, stability over the boost, ejection timing,
  and weathercocking calibrated from the apogee's upwind offset. With no usable sim, rates
  are estimated from chute size, Cd and mass.
- **Rocket library**: keeps the original `.ork` files with version history. A file with a
  matching rocket name offers to become its next version, and versions can be compared side
  by side. Rockets can also be entered by hand.
- **Weather**: NWS hourly forecast for the surface, Open-Meteo pressure levels for the winds
  aloft up past apogee, the nearest station's current observation, and a field-measured wind
  (compass or true) that blends into the forecast near the ground.
- **Prediction**: rail-exit angle of attack, weathercocking, and the descent. The full
  point-mass model is the default, with the layer model alongside for comparison.
- **Monte Carlo**: 1,000 runs that vary wind speed (±25%), direction (±20°) and descent
  rate (±10%), giving a 95% landing ellipse. The spreads are editable. Every hour in the
  table gets its own ellipse too.
- **Checks**: surface wind (no-go above 20 mph) with gusts shown separately, clouds vs.
  apogee (FAR 101.25), visibility, precipitation and thunder, waiver, rail exit (≥ 52 ft/s)
  and angle of attack, stability in calibers and % of length, motor delay vs. apogee, ground
  hit speed, and the distance from the 95% ellipse to every hazard. The result is
  **GO / CAUTION / NO-GO** with reasons. Thresholds are editable, and each one names its
  source.
- **Map**: Esri satellite imagery showing the pad, apogee, descent track, most likely landing,
  the simulated landings, the 95% ellipse, hazards coloured by status, a wind arrow and a
  scale bar.
- **Sites**: editable. The CRMRC field (Maquam Shore Rd, St. Albans, VT) ships as the
  default, with placeholders flagged. Set the pad from your phone's GPS, and draw hazards
  (water, roads, tree lines, buildings) on the map.
- **Flight log**: logs the prediction before you fly, then records the altimeter apogee and
  where the rocket landed (phone GPS or a tap on the map). It reports the miss along and
  across the wind and suggests tuning factors for the model.
- **One-page PDF report**: map, verdict, numbers, checks and the hour-by-hour table.
- **Works offline**: install it to your home screen. The app, the last forecast and the map
  tiles you've viewed stay on the device, so a plan made at home works at the field without
  signal.

All lengths and speeds in the app are imperial (ft, mph, ft/s). Everything inside the model
is SI.

## Using it at the field

1. At home, open the app, import your `.ork` (saved **with simulation data**), and set up
   the site: pad location, field elevation, waiver, rails and hazards.
2. On the Planner, pick the rocket, simulation, site and rail. The forecast loads on its own.
3. On your phone, open the same URL and choose **Add to Home Screen**. Your rockets and
   sites live in each browser separately. To move them, use **Rockets → Backup → Export** on
   one device and **Restore** on the other.
4. At the pad, enter the wind you measure under **Field wind**. Check the verdict, the map
   and the reasons, and press **Log this flight** before you launch.
5. After recovery, open **Flights**, tap **I'm at the landing spot: use my GPS**, and
   enter the altimeter apogee.

## Run it locally

Requires Node.js 22.12 or newer.

```bash
npm ci
npm run dev        # http://localhost:5173/launch-planner/
npm test           # parser, physics, weather, checks, storage and report tests
npm run build      # production build in dist/
npm run preview    # serve the production build (with the service worker)
```

## Deploy your own copy

The workflow in `.github/workflows/deploy.yml` tests, builds and deploys to GitHub Pages on
every push to `main`.

1. Fork or push this repository to GitHub.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**. Or use the CLI:
   `gh api -X POST repos/<you>/<repo>/pages -f build_type=workflow`.
3. If your repository isn't named `launch-planner`, change `base` in `vite.config.ts` and
   `start_url`/`scope` in the PWA manifest there to `/<repo>/`.
4. Push to `main`. The site appears at `https://<you>.github.io/<repo>/`.

## Add a site

On the **Sites** page:

1. **New site**, then give it a name.
2. **Pads**: stand on the pad and press **Use my GPS**, or press **Pick on map** and tap
   the spot. Add more pads if the field has several.
3. Field elevation (ft MSL), magnetic declination (east positive, so Vermont is −14), waiver
   ceiling (AGL or MSL) and time zone.
4. **Rails**: name and length of each rail at the field.
5. **Hazards**: add one per kind (water, road, tree line, building, power line, other), pick
   it, and draw it. Draw water as an **area**, so a landing in it counts as inside. Draw roads
   and tree lines as **lines**, and buildings as areas or points. One hazard can hold several
   shapes. Each hazard has a caution distance and a no-go distance.

Sites can also be exported and imported as JSON files (in feet). This is the same format
as the Python planner's `config/sites/*.json`:

```json
{
  "id": "my-field",
  "name": "My Field",
  "timezone": "America/New_York",
  "elevation_ft": 350,
  "waiver_ceiling_ft": 5000,
  "waiver_reference": "AGL",
  "magnetic_declination_deg": -14,
  "pads": [{ "name": "Pad 1", "lat": 44.83, "lon": -73.15 }],
  "rails": [{ "name": "8 ft 1010 rail", "length_ft": 8 }],
  "hazards": { "type": "FeatureCollection", "features": [
    { "type": "Feature",
      "geometry": { "type": "LineString", "coordinates": [[-73.151, 44.825], [-73.153, 44.835]] },
      "properties": { "id": "road", "name": "Route 36", "kind": "road", "warn_ft": 500, "fail_ft": 150 } }
  ] }
}
```

## How the physics works

Each piece is commented with its equations in the source.

- **Descent drag** (`src/ork/flightdata.ts`). After deployment OpenRocket flies a point mass
  with drag on the velocity relative to the air, so each recovery phase's ballistic
  parameter is measured from the sim's vertical motion:
  β = Σ(Cd·A)/m = 2(a_z + g) / (ρ·|v_rel|·|v_z|), and v_t(h) = √(2g / (ρ(h)·β)).
  Refitting with the stored wind reversed confirms which way OpenRocket's wind blew.
- **Weathercocking** (`src/model/weathercock.ts`). The apogee offset and the apogee velocity
  are calibrated per unit of the ascent-time-weighted mean wind. With two or more sims at
  different winds, the fit is a least-squares curve.
- **Descent** (`src/model/descent.ts`). The full model integrates
  dv/dt = −g ẑ − (ρβ/2)·|v − W(h)|·(v − W(h)) with RK4 from the apogee state. It includes free
  fall before a delayed deployment and the upwind "carry" of a weathercocked rocket. The
  layer model (t_i = Δh / v_t, drift_i = W(h_i)·t_i) is shown alongside.
- **Monte Carlo** (`src/model/montecarlo.ts`, `src/model/ellipse.ts`). Each run scales and
  turns the whole wind profile and varies each phase's descent rate. A ± spread is read as
  2σ. The 95% ellipse comes from the empirical Mahalanobis quantile, so it holds 95% of the
  actual simulated landings. The runs happen in a Web Worker.
- **Atmosphere and geodesy** (`src/lib`): the ISA troposphere anchored at the forecast
  surface temperature and pressure, and a local east/north frame on WGS-84.

## Validation

Each model reruns OpenRocket's own simulations with their own wind, and the predicted landing
is compared with OpenRocket's simulated landing point. The target is within ~50 ft.

| Test set | Sims | Worst miss | Mean miss |
| --- | --- | --- | --- |
| OpenRocket 24.12 bundled examples, full model | 60 | 15.5 ft | 4.8 ft |
| Same, layer model alone | 60 | 140 ft | — |
| A private dual-deploy design (not in the repo), full model | 7 | 5.1 ft | — |

- **Hand calculations**: 767.6 ft of drift in a constant wind and 638.0 ft with shear. The
  free fall matches its exact solution, and the main-opening transient (0.538 s) matches.
- **Against the Python version**: every landing on the 60 example sims matches the
  validated Python reference to within 1e-6 m.

Run `npm test` to repeat all of it (271 tests).

## Privacy

Everything you enter (rockets, `.ork` files, sites, flight log) is stored in your browser's
IndexedDB and never uploaded. The app sends the pad's coordinates to the National Weather
Service and Open-Meteo to get the forecast, and requests map tiles from Esri. There are no
accounts, API keys or analytics.

## Project layout

```
src/lib/        units, atmosphere, geodesy, wind profile, numerics, random numbers
src/ork/        .ork loader, parser, data model, flight-data analysis
src/model/      rail exit, weathercocking, descent, prediction, Monte Carlo, ellipse, validation
src/weather/    NWS, Open-Meteo, merging, field wind, offline cache
src/checks/     go / no-go checks and thresholds
src/sites/      sites, hazards and their geometry, the CRMRC default
src/planner/    the hour-by-hour planner
src/library/    IndexedDB storage, rocket versions, manual entry, flight log, backup
src/report/     one-page PDF and its static map
src/ui/         React pages, map components, hooks
src/workers/    the Monte Carlo Web Worker
tests/          Vitest tests and fixtures (OpenRocket examples, recorded weather)
```

## License

MIT; see [LICENSE](LICENSE). The example rockets in `tests/fixtures/ork/openrocket_24.12/`
come from OpenRocket and are GPL-3.0. They are included unmodified as test data. Map
imagery © Esri and its partners. Weather data comes from the National Weather Service and
Open-Meteo (CC BY 4.0).
