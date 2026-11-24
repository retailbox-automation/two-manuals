import { defineConfig } from 'vitest/config';

// Live calls to Firebase AI Logic (free model only). Run one file at a time:
//   npm run test:live -- test/live/packBuilder.live.test.ts
export default defineConfig({
  test: {
    include: ['test/live/**/*.live.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
    fileParallelism: false,
  },
});
