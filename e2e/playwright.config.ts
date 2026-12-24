import { defineConfig, devices } from '@playwright/test'

/**
 * Runs the built app (npm run build in backend and frontend first) on port 4100.
 * PW_CHANNEL=msedge or chrome uses the installed browser instead of Playwright's own.
 */
export default defineConfig({
  testDir: './tests',
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: 'list',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    ...devices['Desktop Chrome'],
    channel: process.env.PW_CHANNEL,
    baseURL: 'http://localhost:4100',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: { command: 'node server.mjs', url: 'http://localhost:4100/health', timeout: 90_000, reuseExistingServer: false },
})
