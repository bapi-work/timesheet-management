import { defineConfig } from '@playwright/test';

// FULL_VIDEO=1 runs every test in one shared tab and records a single continuous video (videos-full/).
// Otherwise each test gets its own video in test-results/.
const FULL_VIDEO = !!process.env.FULL_VIDEO;

export default defineConfig({
  testDir: './tests',
  timeout: 120_000,
  expect: { timeout: 10_000 },
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'report' }], ['json', { outputFile: 'results.json' }]],
  outputDir: 'test-results',
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:3000',
    viewport: { width: 1440, height: 900 },
    video: FULL_VIDEO ? 'off' : { mode: 'on', size: { width: 1440, height: 900 } },
    screenshot: 'on',
    trace: 'retain-on-failure',
    acceptDownloads: true,
    launchOptions: { slowMo: Number(process.env.SLOWMO ?? 200) },
  },
});
