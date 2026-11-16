import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: '.', testMatch: ['tests/browser/**/*.browser.spec.ts', 'tests/p0-core-flow.browser.spec.ts', 'tests/p0-offline-i18n.browser.spec.ts'], retries: 0, workers: 1,
  outputDir: 'test-results/offline-runs', use: { baseURL: 'http://127.0.0.1:5173', locale: 'zh-CN', trace: 'retain-on-failure' },
  webServer: { command: 'npm run build && npm run preview', url: 'http://127.0.0.1:5173', reuseExistingServer: false }
});
