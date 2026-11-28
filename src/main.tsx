import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import './styles.css'
import { ensureDefaults } from './ui/appdb'

void ensureDefaults()

// Offline support: the service worker keeps the app (and map tiles you've viewed) on the device.
// New versions install in the background and take over on the next load.
if (import.meta.env.PROD) registerSW({ immediate: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
