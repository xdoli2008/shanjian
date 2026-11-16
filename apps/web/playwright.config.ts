import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: ['tests/p0-*.browser.spec.ts', 'tests/browser/**/*.browser.spec.ts'],
  testIgnore: '**/offline-storage.browser.spec.ts',
  fullyParallel: false,
  retries: 0,
  use: { baseURL: 'http://127.0.0.1:5173', locale: 'zh-CN', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  outputDir: 'test-results/browser',
  webServer: {
    command: 'npm run build && npm run preview',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: false
  }
});
