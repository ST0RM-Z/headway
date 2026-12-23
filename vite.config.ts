import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

// Set BASE when deploying under a sub-path (e.g. GitHub Pages: BASE=/headway/).
const base = process.env.BASE ?? '/';

export default defineConfig({
  base,
  build: { target: 'es2022', sourcemap: true },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*.png', 'icons/*.svg', 'favicon.svg'],
      manifest: {
        name: 'Headway: Ahmedabad bus planner',
        short_name: 'Headway',
        description: 'Offline bus trip planner for Ahmedabad (AMTS and BRTS). Scheduled times, not live.',
        lang: 'en-IN',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0d3b2e',
        theme_color: '#0d3b2e',
        categories: ['travel', 'navigation'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon.svg', sizes: 'any', type: 'image/svg+xml' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // The timetable is large; precache it so the app works fully offline after first load.
        globPatterns: ['**/*.{js,mjs,css,html,png,svg,webmanifest,json}'],
        globIgnores: ['places.json'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
        // Map tiles and styles: remember what has been viewed so visited areas still draw offline.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.endsWith('/places.json'),
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'places', expiration: { maxEntries: 1 }, cacheableResponse: { statuses: [200] } },
          },
          {
            urlPattern: ({ url }) => url.hostname === 'tiles.openfreemap.org',
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'map-tiles', expiration: { maxEntries: 600, maxAgeSeconds: 14 * 24 * 3600 }, cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
    }),
  ],
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
