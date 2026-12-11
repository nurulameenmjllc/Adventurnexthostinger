import { defineConfig } from 'vitest/config'

// The Node suite: integration tests that boot, back up and restore with the
// portable server. The smoke and move tests need dist-server/server.mjs and
// dist-server/restore.mjs (bun run build:server); the daily backup test runs in
// process. All are kept out of the default run in vitest.config.ts. Run them
// with `bun run test:smoke`.
export default defineConfig({
  test: {
    include: [
      'src/server/node-smoke.integration.test.ts',
      'src/server/daily-backup.integration.test.ts',
      'src/server/move.integration.test.ts',
    ],
    environment: 'node',
  },
})
