// The daily backup on a Node host. The Node entry runs the Worker's scheduled()
// handler on a timer (see src/server/index.ts), so this calls that same handler
// with the daily cron entry and Node bindings: a database file and a folder of
// files. It proves three things: the run writes a dated backup file, it records
// that run as the last successful one, and the admin backup list shows the file.
//
// Run it with:
//   bun run build:server   (not needed for this suite; it runs in process)
//   bun run test:smoke
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { BACKUP_TABLES, LAST_BACKUP_KEY, parseBackup } from '../worker/backup'
import { ensureSchema } from '../worker/db'
import type { Env } from '../worker/env'
import worker from '../worker/index'
import { sqliteD1 } from '../worker/test-d1'
import { LocalFileStore } from './file-store'

/** The loopback development user; naming it here makes it the master admin. */
const DEV_EMAIL = 'alex@adventurnext.club'
const DAILY_CRON = '0 3 * * *'

let dir: string
let sqlite: DatabaseSync
let db: D1Database
let files: R2Bucket
let env: Env

/** A context whose background work is awaited by the test, not left running. */
function testContext(): ExecutionContext {
  const pending: Promise<unknown>[] = []
  return {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise)
    },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext
}

async function request(path: string): Promise<Response> {
  return worker.fetch(new Request(`http://localhost${path}`), env, testContext())
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'an-daily-backup-'))
  sqlite = new DatabaseSync(join(dir, 'adventurnext.db'))
  db = sqliteD1(sqlite)
  files = new LocalFileStore(join(dir, 'files')) as unknown as R2Bucket
  await ensureSchema(db)
  env = {
    DB: db,
    FILES: files,
    ASSETS: { fetch: async () => new Response('Not found', { status: 404 }) },
    APP_ORIGIN: 'http://localhost',
    MASTER_ADMIN_EMAIL: DEV_EMAIL,
  } as unknown as Env

  // Exactly what the Node timer does at 03:00 (src/server/index.ts).
  await worker.scheduled({ cron: DAILY_CRON, scheduledTime: Date.now() } as unknown as ScheduledController, env, testContext())
})

afterAll(() => {
  try {
    sqlite?.close()
  } catch {
    // Already closed.
  }
  if (dir) {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // A stray lock file can linger on Windows; the OS temp cleaner gets it.
    }
  }
})

describe('daily backup on a Node host', () => {
  it('writes a dated backup file with every table', async () => {
    const listed = await files.list({ prefix: 'backups/backup-' })
    expect(listed.objects).toHaveLength(1)
    const name = listed.objects[0]!.key.replace('backups/', '')
    expect(name).toMatch(/^backup-[0-9TZ-]+\.json$/)

    const object = await files.get(listed.objects[0]!.key)
    expect(object).not.toBeNull()
    const backup = parseBackup(await object!.text())
    expect(backup.format).toBe('adventur-next-backup')
    expect(Object.keys(backup.tables).sort()).toEqual([...BACKUP_TABLES].sort())
  })

  it('records the run as the last successful backup', async () => {
    const row = await db.prepare(`SELECT value, updated_at FROM site_settings WHERE key = ?`)
      .bind(LAST_BACKUP_KEY)
      .first<{ value: string; updated_at: number }>()
    expect(row?.value).toBe('cron')
    expect(Number(row?.updated_at)).toBeGreaterThan(0)

    const health = await request('/api/health?deep=1')
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({ ok: true, db: 'ok', backup: { source: 'cron', stale: false } })
  })

  it('shows the file in the admin backup list', async () => {
    const response = await request('/api/admin/backups')
    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: { name: string; size: number; uploaded: number }[] }
    const listed = await files.list({ prefix: 'backups/backup-' })
    const name = listed.objects[0]!.key.replace('backups/', '')
    expect(body.items.map((item) => item.name)).toContain(name)
    const item = body.items.find((entry) => entry.name === name)!
    expect(item.size).toBe(readFileSync(join(dir, 'files', 'backups', name)).byteLength)
    expect(item.uploaded).toBeGreaterThan(0)
  })
})
