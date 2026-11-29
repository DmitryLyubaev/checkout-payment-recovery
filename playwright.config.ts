import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.spec.ts',
  // Provider timeout mode is global state, so tests run strictly one at a time.
  workers: 1,
  fullyParallel: false,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  globalSetup: './tests/e2e/global-setup.ts',
  use: {
    baseURL: 'http://localhost:5273',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npm run start:provider',
      url: 'http://localhost:3320/admin/mode',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run start:api',
      port: 3310,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'npm run start:web',
      url: 'http://localhost:5273',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
