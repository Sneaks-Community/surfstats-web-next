import { defineConfig, devices } from '@playwright/test';

// Browser tests against the production build, seeded with the integration fixtures (README "Tests").
// Screenshots compare only inside mcr.microsoft.com/playwright:v1.66.1-noble, whose fonts match CI:
// keep that tag equal to the pinned @playwright/test version.
const PORT = 3100;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
  },
  // The default threshold (0.2) misses background changes; two runs in the same image match exactly.
  expect: { toHaveScreenshot: { animations: 'disabled', maxDiffPixelRatio: 0.01, threshold: 0.02 } },
  webServer: {
    // Seeds, then serves the standalone build. The build copies .env into that output; it is
    // removed so local settings (theme, Steam key, servers) never reach the tests.
    command: 'node tests/integration/fixtures.ts && rm -f .next/standalone/.env* && cp -r .next/static .next/standalone/.next/ && node .next/standalone/server.js',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      MYSQL_HOST: process.env.E2E_DB_HOST ?? '127.0.0.1',
      MYSQL_PORT: process.env.E2E_DB_PORT ?? '3306',
      MYSQL_USER: process.env.E2E_DB_USER ?? 'root',
      MYSQL_PASSWORD: process.env.E2E_DB_PASSWORD ?? 'test',
      MYSQL_DATABASE: 'surfstats_e2e',
      VALKEY_URL: process.env.E2E_VALKEY_URL ?? 'redis://127.0.0.1:6379',
      NEXT_PUBLIC_SITE_URL: `http://127.0.0.1:${PORT}`,
      PORT: String(PORT),
      HOSTNAME: '127.0.0.1',
      LOG_LEVEL: 'warn',
    },
  },
});
