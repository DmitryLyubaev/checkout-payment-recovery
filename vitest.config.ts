import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['tests/support/vitest-global-setup.ts'],
    include: ['tests/integration/**/*.test.ts'],
    fileParallelism: true,
    testTimeout: 20000,
    // CI lists every test title so the README results can be checked against the log.
    reporters: process.env.CI ? ['verbose'] : ['default'],
  },
});
