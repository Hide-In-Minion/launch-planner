import { HashRouter, NavLink, Navigate, Route, Routes } from 'react-router'
import { useOnline } from './ui/components'
import { FlightsPage } from './ui/pages/FlightsPage'
import { PlannerPage } from './ui/pages/PlannerPage'
import { RocketsPage } from './ui/pages/RocketsPage'
import { SitesPage } from './ui/pages/SitesPage'

function Header() {
  const online = useOnline()
  const tab = ({ isActive }: { isActive: boolean }) => (isActive ? 'active' : '')
  return (
    <header className="app-header">
      <NavLink to="/planner" className="brand">
        <svg width="22" height="22" viewBox="0 0 64 64" aria-hidden="true">
          <path d="M32 4c9 8 13 19 12 33l7 9-9 2-4 8h-12l-4-8-9-2 7-9C19 23 23 12 32 4z" fill="currentColor" />
          <circle cx="32" cy="26" r="5" fill="var(--card)" />
        </svg>
        Launch Planner
      </NavLink>
      <nav aria-label="Pages">
        <NavLink to="/planner" className={tab}>
          Planner
        </NavLink>
        <NavLink to="/rockets" className={tab}>
          Rockets
        </NavLink>
        <NavLink to="/sites" className={tab}>
          Sites
        </NavLink>
        <NavLink to="/flights" className={tab}>
          Flights
        </NavLink>
      </nav>
      {!online && <span className="offline-pill">Offline: using saved data</span>}
    </header>
  )
}

export default function App() {
  return (
    <HashRouter>
      <Header />
      <main>
        <Routes>
          <Route path="/planner" element={<PlannerPage />} />
          <Route path="/rockets" element={<RocketsPage />} />
          <Route path="/sites" element={<SitesPage />} />
          <Route path="/flights" element={<FlightsPage />} />
          <Route path="*" element={<Navigate to="/planner" replace />} />
        </Routes>
      </main>
      <footer className="app-footer">
        Planning aid only. It does not replace the Range Safety Officer, the NAR/TRA safety codes, the site's waiver, or your own judgment at the pad. Your rockets, sites and flight log stay in this browser. Weather from the
        National Weather Service and Open-Meteo; imagery from Esri.
        <div className="muted">Version {__APP_VERSION__}</div>
      </footer>
    </HashRouter>
  )
}
