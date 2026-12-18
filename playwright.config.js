// Browser tests (M4.4.3). Isolated stack: scratch database + API :3101 + Next :3100 (see e2e/harness). Run with:
// PW_CHANNEL=chrome runs the suite with an installed Chrome instead of Playwright's downloaded Chromium.
//   TEST_ADMIN_URL=<scratch superuser url> npx playwright test
const { defineConfig } = require('@playwright/test');
const E = require('./e2e/harness/env');

module.exports = defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.js/,
  globalSetup: require.resolve('./e2e/harness/global-setup.js'),
  globalTeardown: require.resolve('./e2e/harness/global-teardown.js'),
  workers: 1,
  fullyParallel: false,
  retries: 0, // no hidden retries: a failure is a failure
  timeout: 120000,
  expect: { timeout: 20000 },
  reporter: [['list'], ['json', { outputFile: 'e2e-results/results.json' }]],
  outputDir: 'e2e-results/artifacts',
  use: { baseURL: E.WEB_URL, headless: true, ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}), screenshot: 'on', trace: 'retain-on-failure', viewport: { width: 1280, height: 900 } }
});
