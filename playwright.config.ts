import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests run against the built app (`npm run build` first), served by `vite preview`.
 * CI installs Playwright's own Chromium. PW_CHROMIUM lets a machine with a Chromium already installed reuse it.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:4173',
    viewport: { width: 390, height: 780 },
    serviceWorkers: 'allow',
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM, args: ['--no-sandbox'] } : { args: ['--no-sandbox'] },
  },
  webServer: process.env.E2E_BASE_URL ? undefined : { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: !process.env.CI, timeout: 60_000 },
});
