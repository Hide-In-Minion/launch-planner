import { execSync } from 'node:child_process'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages serves the site from https://<user>.github.io/launch-planner/
/** Short commit of this build (GitHub Actions sets GITHUB_SHA; locally ask git). */
function commit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7)
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return 'dev'
  }
}

export default defineConfig({
  base: '/launch-planner/',
  define: { __APP_VERSION__: JSON.stringify(`${commit()}, ${new Date().toISOString().slice(0, 10)}`) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'favicon-32.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'HPR Launch Planner',
        short_name: 'Launch Planner',
        description: 'Launch-day planning for high-power rockets: drift, landing ellipse and go/no-go checks. A planning aid, not a replacement for the RSO.',
        theme_color: '#1f5fbf',
        background_color: '#0f1318',
        display: 'standalone',
        start_url: '/launch-planner/#/planner',
        scope: '/launch-planner/',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // A new version takes over as soon as it has installed, and the page reloads into it
        // (registerSW's autoUpdate). The plugin only sets these itself when it injects the
        // registration script; this app registers in main.tsx, so they're set here.
        skipWaiting: true,
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Satellite imagery and labels: keep what you've looked at, so the map works at the field.
            urlPattern: /^https:\/\/server\.arcgisonline\.com\/ArcGIS\/rest\/services\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'esri-tiles',
              expiration: { maxEntries: 4000, maxAgeSeconds: 60 * 60 * 24 * 90 },
              cacheableResponse: { statuses: [200] },
            },
          },
        ],
      },
    }),
  ],
  build: { chunkSizeWarningLimit: 1800 },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
  },
})
