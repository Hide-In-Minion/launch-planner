import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import './styles.css'
import { ensureDefaults } from './ui/appdb'

void ensureDefaults()

// Offline support: the service worker keeps the app (and map tiles you've viewed) on the device.
// A new version installs in the background, takes over and reloads the page. The browser only
// looks for one when a page loads, so an app left open, or resumed from the home screen, also
// looks whenever it comes back to the screen and once an hour.
if (import.meta.env.PROD) {
  registerSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      if (!reg) return
      const check = () => {
        if (navigator.onLine) reg.update().catch(() => undefined)
      }
      setInterval(check, 60 * 60 * 1000)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check()
      })
    },
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
