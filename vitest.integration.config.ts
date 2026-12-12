import { defineConfig } from 'vitest/config'

// The wrangler-based suite: src/worker/db.integration.test.ts runs real SQL
// against a local D1 database through `wrangler d1 execute --local`. It is
// kept out of the default run in vitest.config.ts. Run it explicitly with
// `npm run test:integration`.
export default defineConfig({
  test: {
    include: ['src/worker/db.integration.test.ts'],
    environment: 'node',
    // Each test starts wrangler several times. One start takes about a
    // second, so the default 5 second limit is too small.
    testTimeout: 120000,
  },
})
