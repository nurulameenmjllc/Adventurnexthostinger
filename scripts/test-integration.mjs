// Runs the wrangler integration suite (src/worker/db.integration.test.ts)
// against a fresh temp copy of the restored database for each test. The
// restored file is never opened for writing: the tests delete all logs and
// trips, so they must never run on the real restored data.
//
// Why a copy: the suite drives `wrangler d1 execute --local`, which needs a
// D1 database named in wrangler.jsonc. wrangler.jsonc has none on purpose
// (a stray command must never reach the live database), so this script makes
// a temp folder with a small wrangler.jsonc that defines the `trailhead`
// database, plus an empty temp state folder, and runs vitest with
// AN_TEST_WRANGLER_CONFIG, AN_TEST_WRANGLER_PERSIST, and AN_TEST_SOURCE_DB
// set. Before each test, the suite copies the restored file into its own
// temp folder and runs only against that copy; after each test it deletes
// the copy. The source database is only read. This script deletes the
// temp folder after the run, pass or fail.
//
// Usage: npm run test:integration
// Override the source with RESTORED_DB=/path/to/adventurnext.db.

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = resolve(
  process.env.RESTORED_DB ??
    'C:/Users/NURUL/Documents/AdventurNext-Backups/live-restored-data/adventurnext.db',
)

if (!existsSync(SOURCE)) {
  console.error(`Restored database not found: ${SOURCE}`)
  console.error('Set RESTORED_DB to a copy, or restore the backup first.')
  process.exit(2)
}

const work = join(tmpdir(), `an-integration-${process.pid}-${Date.now()}`)
const persist = join(work, 'state')
mkdirSync(persist, { recursive: true })

// A temp wrangler config that defines the database the suite asks for.
// It points at no remote database and has no account or database ID, so
// `--local` can only ever touch the copy below.
const configPath = join(work, 'wrangler.jsonc')
writeFileSync(
  configPath,
  JSON.stringify(
    {
      name: 'adventurnext-integration-test',
      compatibility_date: '2024-09-23',
      d1_databases: [
        {
          binding: 'DB',
          database_name: 'trailhead',
          database_id: '00000000-0000-0000-0000-000000000000',
        },
      ],
    },
    null,
        2,
  ),
)

// Each test makes its own copy of the source in its own temp folder (see
// db.integration.test.ts). This runner only sets up the temp config and
// state folder, then runs the suite.
console.log(`Source (read-only): ${SOURCE}`)
console.log(`Temp folders: ${persist} (one copy per test, deleted after each test)`)
console.log('')

const vitestEntry = join(ROOT, 'node_modules', 'vitest', 'vitest.mjs')
const run = spawnSync(process.execPath, [vitestEntry, 'run', '--config', join(ROOT, 'vitest.integration.config.ts')], {
  cwd: ROOT,
  stdio: 'inherit',
  env: {
    ...process.env,
    AN_TEST_WRANGLER_CONFIG: configPath,
    AN_TEST_WRANGLER_PERSIST: persist,
    AN_TEST_SOURCE_DB: SOURCE,
  },
})

const code = run.status ?? 1
rmSync(work, { recursive: true, force: true })
console.log('')
console.log(`Temp folders deleted. Exit code: ${code}`)
process.exit(code)


