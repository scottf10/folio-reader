import { defineConfig } from '@playwright/test';

// End-to-end tests run against the production build (`npm run build` first), as people get it.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: 'http://localhost:4173/',
    trace: 'off',
    // A tablet held upright, like the one Folio is mostly read on.
    viewport: { width: 800, height: 1280 },
    hasTouch: true,
    isMobile: true,
    acceptDownloads: true,
  },
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173/',
    reuseExistingServer: !process.env.CI,
  },
});
