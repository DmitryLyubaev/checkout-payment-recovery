import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

// Slow, recorded run of the timeout story. Not part of `npm test`.
export default defineConfig({
  ...base,
  testDir: 'tests/demo',
  reporter: 'list',
  timeout: 120_000,
  use: {
    baseURL: 'http://localhost:5273',
    video: { mode: 'on', size: { width: 1280, height: 720 } },
    viewport: { width: 1280, height: 720 },
    launchOptions: { slowMo: 400 },
  },
});
