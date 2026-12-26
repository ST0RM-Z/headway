import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';
import { loadCity } from './cities/index.ts';
import { envLabel, resolveAppEnv } from './scripts/app-env.ts';

// Set BASE when deploying under a sub-path (e.g. GitHub Pages: BASE=/headway/).
const base = process.env.BASE ?? '/';

export default defineConfig(({ command }) => {
const appEnv = resolveAppEnv({
  explicit: process.env.VITE_APP_ENV,
  branch: process.env.VERCEL_GIT_COMMIT_REF ?? process.env.GITHUB_REF_NAME,
  isPreview: process.env.VERCEL_ENV === 'preview',
  serving: command === 'serve',
});
const tag = envLabel(appEnv);
const { city } = loadCity(process.env.CITY);
return {
  base,
  resolve: { alias: { '@city': fileURLToPath(new URL(`./cities/${city.id}/city.ts`, import.meta.url)) } },
  define: { __APP_ENV__: JSON.stringify(appEnv) },
  build: { target: 'es2022', sourcemap: true },
  plugins: [
    {
      name: 'headway-city-html',
      transformIndexHtml: { order: 'pre', handler: (html: string) => html.replace('%CITY_TITLE%', city.title).replace('%CITY_DESCRIPTION%', city.description) },
    },
    {
      // Lets a pipeline (and anyone) check which build is live on an environment.
      name: 'headway-version',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ env: appEnv, sha: process.env.GITHUB_SHA ?? process.env.VERCEL_GIT_COMMIT_SHA ?? 'local', builtAt: new Date().toISOString() }) });
      },
    },
    {
      // Lower environments must never be indexed by search engines.
      name: 'headway-env-html',
      transformIndexHtml: (html: string) => (appEnv === 'prod' ? html : html.replace('</head>', '    <meta name="robots" content="noindex,nofollow" />\n  </head>')),
    },
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*.png', 'icons/*.svg', 'favicon.svg'],
      manifest: {
        name: `${city.title}${tag ? ` (${tag})` : ''}`,
        short_name: tag ? `Headway ${tag}` : 'Headway',
        description: city.description,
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
};
});
