import { defineConfig } from 'vitest/config';

// Unit suites only. The live contract test is a standalone script (`npm run test:contract`)
// because it hits a running server, creates accounts and nudges the simulator.
export default defineConfig({
  test: {
    include: ['tests/engine.test.ts', 'tests/ask.test.ts', 'tests/moderation.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000
  }
});
