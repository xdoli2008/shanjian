import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['./apps/web/tests/setup.ts'],
    include: ['apps/web/src/**/*.test.{ts,tsx}', 'apps/web/tests/**/*.test.ts', 'packages/*/src/**/*.test.ts'],
    exclude: ['**/*.browser.spec.ts', '**/node_modules/**', '**/dist/**']
  }
});
