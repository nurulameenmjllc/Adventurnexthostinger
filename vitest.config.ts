import { defineConfig } from 'vitest/config'

// The app's vite.config.ts boots the Cloudflare plugin, which needs a Worker
// runtime. The unit tests are plain TypeScript, so they get their own config.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    exclude: [
      'src/worker/db.integration.test.ts',
      'src/server/node-smoke.integration.test.ts',
      'src/server/daily-backup.integration.test.ts',
      'src/server/move.integration.test.ts',
    ],
    environment: 'node',
  },
})

/**
 * The integration suite needs a seeded local D1 database and a working wrangler
 * CLI, so it is kept out of the default run. Invoke it explicitly with
 * `npm run test:integration` when that environment is available.
 *
 * The Node smoke and move suites likewise need the bundled server and restore
 * tool (dist-server/*.mjs). Build them first, then run `bun run test:smoke`.
 */
