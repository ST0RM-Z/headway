import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';

// Set BASE when deploying under a sub-path (e.g. GitHub Pages: BASE=/ahmedabad-transit-pwa/).
const base = process.env.BASE ?? '/';

export default defineConfig({
  base,
  build: { target: 'es2022', sourcemap: true },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*.png'],
      manifest: {
        name: 'Ahmedabad Transit',
        short_name: 'AMD Transit',
        description: 'Offline bus trip planner for Ahmedabad (AMTS and BRTS). Scheduled times, not live.',
        lang: 'en-IN',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0b3d2e',
        theme_color: '#0b3d2e',
        categories: ['travel', 'navigation'],
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // The timetable is large; precache it so the app works fully offline after first load.
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest,json}'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
