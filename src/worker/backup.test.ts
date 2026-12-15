import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'

import { ensureSchema } from './db'
import type { AppContext, Env } from './env'
import { sqliteD1 } from './test-d1'
import {
  BACKUP_PREFIX,
  BACKUP_TABLES,
  LAST_BACKUP_KEY,
  backupRoutes,
  IMAGE_COPY_BUDGET,
  MEDIA_PREFIX,
  backupFileName,
  dumpAll,
  insertStatementFor,
  isBackupName,
  keysInBackup,
  backupStatus,
  planImages,
  referencedImageKeys,
  restoreImages,
  maybeRunDueBackup,
  runBackup,
  saveImages,
  scheduledBackup,
  tablesInBackup,
} from './backup'

interface Stored {
  bytes: Uint8Array
  type?: string
  /** Upload time, as R2 reports it; a backup compares it to spot a changed file. */
  uploaded?: Date
}

/**
 * An R2 bucket in memory: enough of put/get/list/delete for the image copies,
 * with list paging so the index code is exercised the way R2 pages it.
 */
function memoryBucket(initial: Record<string, Stored> = {}) {
  const objects = new Map<string, Stored>(Object.entries(initial))
  const bucket = {
    objects,
    async put(key: string, value: ArrayBuffer | string, options?: { httpMetadata?: { contentType?: string } }) {
      const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value.slice(0))
      objects.set(key, { bytes, type: options?.httpMetadata?.contentType, uploaded: new Date() })
      return { key }
    },
    async get(key: string) {
      const stored = objects.get(key)
      if (!stored) return null
      return {
        key,
        size: stored.bytes.byteLength,
        uploaded: stored.uploaded,
        httpMetadata: { contentType: stored.type },
        async arrayBuffer() {
          return stored.bytes.slice().buffer
        },
        async text() {
          return new TextDecoder().decode(stored.bytes)
        },
      }
    },
    async list({ prefix = '', limit = 1000, cursor }: { prefix?: string; limit?: number; cursor?: string } = {}) {
      const keys = [...objects.keys()].filter((key) => key.startsWith(prefix)).sort()
      const start = cursor ? Number(cursor) : 0
      return {
        objects: keys.slice(start, start + limit).map((key) => ({ key, size: objects.get(key)!.bytes.byteLength, uploaded: objects.get(key)!.uploaded })),
        truncated: start + limit < keys.length,
        cursor: String(start + limit),
      }
    },
    async delete(key: string) {
      objects.delete(key)
    },
  }
  return bucket as unknown as R2Bucket & { objects: Map<string, Stored> }
}

/** A dump-and-image-key database: `dumpAll` pages, `referencedImageKeys` unions. */
function backupDb(rows: Record<string, Record<string, unknown>[]>, imageKeys: string[] = []) {
  return {
    prepare(sql: string) {
      if (sql.includes('UNION SELECT photo_key')) {
        return {
          async all() {
            return { results: imageKeys.map((key) => ({ key })) }
          },
        }
      }
      if (sql.includes('FROM site_settings WHERE key IN')) {
        return {
          async all() {
            return { results: [] }
          },
        }
      }
      const table = /FROM (\w+)/.exec(sql)?.[1] ?? ''
      return {
        bind(limit: number, offset: number) {
          return {
            async all() {
              return { results: (rows[table] ?? []).slice(offset, offset + limit) }
            },
            // runBackup records its success time; this stub keeps no records.
            async run() {
              return { meta: { changes: 1 } }
            },
          }
        },
      }
    },
    // dumpAll reads every table through one batch; answers arrive in order.
    async batch(statements: { all(): Promise<{ results: unknown[] }> }[]) {
      return Promise.all(statements.map((statement) => statement.all()))
    },
  } as unknown as D1Database
}

const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x33])
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x7f])

/** Reads the LIMIT/OFFSET the dump uses out of the bound parameters. */
function fakeDb(rows: Record<string, Record<string, unknown>[]>) {
  return {
    prepare(sql: string) {
      const table = /FROM (\w+)/.exec(sql)?.[1] ?? ''
      return {
        bind(limit: number, offset: number) {
          return {
            async all() {
              return { results: (rows[table] ?? []).slice(offset, offset + limit) }
            },
            async run() {
              return { meta: { changes: 1 } }
            },
          }
        },
      }
    },
    async batch(statements: { all(): Promise<{ results: unknown[] }> }[]) {
      return Promise.all(statements.map((statement) => statement.all()))
    },
  } as unknown as D1Database
}

/**
 * A real schema on real SQL, so the recorded timestamp is read back as written.
 * ensureSchema runs once per process, so the tables are created once and shared.
 */
/**
 * A schema of its own for a test that reads back what it wrote: the shared one
 * below keeps another test's rows, and the catch-up throttles per database.
 */
async function freshDb(): Promise<D1Database> {
  const sqlite = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(sqlite))
  return sqliteD1(sqlite)
}

let schema: Promise<{ sqlite: DatabaseSync; d1: D1Database }> | undefined
function schemaDb() {
  schema ??= (async () => {
    const sqlite = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(sqlite))
    return { sqlite, d1: sqliteD1(sqlite) }
  })()
  return schema
}

/** The row runBackup writes, seeded directly so a made-up age can be read back. */
const seedRecord = (d1: D1Database, at: number, source: 'cron' | 'manual') =>
  d1
    .prepare(
      `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .bind(LAST_BACKUP_KEY, source, at)
    .run()

describe('records backup', () => {
  it('pages past the per-query limit, so a full logbook is not cut short', async () => {
    const logs = Array.from({ length: 450 }, (_, index) => ({ id: `l${index}`, hiker_sub: 'amina' }))
    const backup = await dumpAll(fakeDb({ logs }))
    expect(backup.counts.logs).toBe(450)
    expect(backup.tables.logs).toHaveLength(450)
    expect(new Set(backup.tables.logs?.map((row) => row.id)).size).toBe(450)
  })

  it('carries every table the schema creates, not only the core ones', async () => {
    const sqlite = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(sqlite))
    const created = sqlite
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
      .all() as { name: string }[]
    // Local sign-in tables are created by the same schema but stay out of
    // backups on purpose: they hold password hashes, live sessions and reset
    // tokens, none of which may travel in a backup file.
    const localAuthTables = ['local_credentials', 'local_sessions', 'password_reset_tokens']
    expect(created.map((row) => row.name).filter((name) => !localAuthTables.includes(name)).sort()).toEqual([...BACKUP_TABLES].sort())
    expect(BACKUP_TABLES).toHaveLength(56)
  })

  it('restores only the tables its file carries', () => {
    const old = {
      format: 'adventur-next-backup' as const,
      version: 1 as const,
      createdAt: 0,
      counts: {},
      tables: { hikers: [{ sub: 'amina' }] },
    }
    // A file written before a table existed must not be read as "that table is empty".
    expect(tablesInBackup(old)).toEqual(['hikers'])
    const full = { ...old, tables: Object.fromEntries(BACKUP_TABLES.map((table) => [table, []])) }
    expect(tablesInBackup(full)).toEqual([...BACKUP_TABLES])
  })

  it('always carries a marker, a version and a count for every table', async () => {
    const backup = await dumpAll(fakeDb({}))
    expect(backup.format).toBe('adventur-next-backup')
    expect(backup.version).toBe(1)
    expect(Object.keys(backup.tables).sort()).toEqual([...BACKUP_TABLES].sort())
    expect(Object.values(backup.counts).every((count) => count === 0)).toBe(true)
  })

  it('writes rows back unchanged, including empty values', () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE hikers (sub TEXT PRIMARY KEY, name TEXT, phone TEXT, blood_type TEXT)`)
    const row = { sub: 'abc', name: "Nurul O'Brien", phone: null, blood_type: 'A+' }
    const statement = insertStatementFor('hikers', row)
    expect(statement).not.toBeNull()
    db.prepare(statement!.sql).all(...statement!.binds)
    expect(db.prepare(`SELECT sub, name, phone, blood_type FROM hikers`).get()).toEqual({
      sub: 'abc',
      name: "Nurul O'Brien",
      phone: null,
      blood_type: 'A+',
    })
  })

  it('copies the bytes of every referenced image into the backup prefix', async () => {
    const files = memoryBucket({
      'gallery/p1': { bytes: jpeg, type: 'image/jpeg' },
      'amina/avatar/a1': { bytes: png, type: 'image/png' },
      'backups/backup-2026-11-16T16-35-02-123Z.json': { bytes: new TextEncoder().encode('{}') },
    })
    const keys = ['gallery/p1', 'amina/avatar/a1']

    const result = await saveImages(files, keys)
    expect(result).toMatchObject({ referenced: 2, present: 2, missing: 0, copied: 2, pending: 0 })
    expect(files.objects.get(`${MEDIA_PREFIX}gallery/p1`)?.bytes).toEqual(jpeg)
    expect(files.objects.get(`${MEDIA_PREFIX}gallery/p1`)?.type).toBe('image/jpeg')
    expect(files.objects.get(`${MEDIA_PREFIX}amina/avatar/a1`)?.bytes).toEqual(png)

    // A second export copies nothing new; the copies already there are kept.
    expect(await saveImages(files, keys)).toMatchObject({ copied: 0, refreshed: 0, saved: 2 })
  })

  it('refreshes a copy when the live file has changed', async () => {
    const oldLogo = new TextEncoder().encode('old-logo')
    const files = memoryBucket({
      'brand/logo': { bytes: oldLogo, type: 'image/png', uploaded: new Date(1_000) },
    })
    expect(await saveImages(files, ['brand/logo'])).toMatchObject({ copied: 1, refreshed: 0 })

    // Same file: the copy stays as it is.
    expect(await saveImages(files, ['brand/logo'])).toMatchObject({ copied: 0, refreshed: 0 })
    expect(files.objects.get(`${MEDIA_PREFIX}brand/logo`)?.bytes).toEqual(oldLogo)

    // A new logo with the same key and a newer upload time replaces the copy.
    const newLogo = new TextEncoder().encode('new-logo!')
    files.objects.set('brand/logo', { bytes: newLogo, type: 'image/png', uploaded: new Date(2_000) })
    expect(await saveImages(files, ['brand/logo'])).toMatchObject({ copied: 1, refreshed: 1 })
    expect(files.objects.get(`${MEDIA_PREFIX}brand/logo`)?.bytes).toEqual(newLogo)

    // The same size, but uploaded again: the time alone shows the change.
    const sameSize = new TextEncoder().encode('NEW-LOGO!')
    files.objects.set('brand/logo', { bytes: sameSize, type: 'image/png', uploaded: new Date(Date.now() + 60_000) })
    expect(await saveImages(files, ['brand/logo'])).toMatchObject({ copied: 1, refreshed: 1 })
    expect(files.objects.get(`${MEDIA_PREFIX}brand/logo`)?.bytes).toEqual(sameSize)
  })

  it('puts a lost image back from the copy the backup took', async () => {
    const files = memoryBucket({
      'gallery/p1': { bytes: jpeg, type: 'image/jpeg' },
      'gallery/p2': { bytes: png, type: 'image/png' },
    })
    await saveImages(files, ['gallery/p1', 'gallery/p2'])
    // A restore into a bucket without the originals: nothing live, both copies kept.
    for (const key of ['gallery/p1', 'gallery/p2']) await files.delete(key)

    const plan = await planImages(files, ['gallery/p1', 'gallery/p2'])
    expect(plan).toMatchObject({ referenced: 2, present: 0, recoverable: 2, missing: 0, complete: true })

    const recovery = await restoreImages(files, ['gallery/p1', 'gallery/p2'])
    expect(recovery).toMatchObject({ present: 2, restored: 2, recoverable: 0, missing: 0 })
    expect(files.objects.get('gallery/p1')?.bytes).toEqual(jpeg)
    expect(files.objects.get('gallery/p1')?.type).toBe('image/jpeg')
    expect(files.objects.get('gallery/p2')?.bytes).toEqual(png)
  })

  it('does not mistake its own copy for a live image', async () => {
    const files = memoryBucket({ 'gallery/p1': { bytes: jpeg, type: 'image/jpeg' } })
    await saveImages(files, ['gallery/p1'])
    await files.delete('gallery/p1')

    // Present counts objects under their own keys only, so the copy cannot hide
    // the fact that the site itself has lost this photo.
    expect((await planImages(files, ['gallery/p1'])).present).toBe(0)
  })

  it('admits an image it has no bytes for, instead of pretending to restore it', async () => {
    const files = memoryBucket({})
    expect(await saveImages(files, ['gallery/gone'])).toMatchObject({ copied: 0, missing: 1 })

    const recovery = await restoreImages(files, ['gallery/gone'])
    expect(recovery).toMatchObject({ present: 0, restored: 0, recoverable: 0, missing: 1, missingKeys: ['gallery/gone'] })
    expect(files.objects.has('gallery/gone')).toBe(false)
  })

  it('spreads a gallery larger than one request over several exports', async () => {
    const initial: Record<string, Stored> = {}
    const keys = Array.from({ length: IMAGE_COPY_BUDGET + 3 }, (_, index) => `gallery/${index}`)
    for (const key of keys) initial[key] = { bytes: jpeg, type: 'image/jpeg' }
    const files = memoryBucket(initial)

    const first = await saveImages(files, keys)
    expect(first.copied).toBe(IMAGE_COPY_BUDGET)
    expect(first.pending).toBe(3)

    const second = await saveImages(files, keys)
    expect(second.copied).toBe(3)
    expect(second.pending).toBe(0)
  })

  it('reads the image keys out of the backup file itself', () => {
    const backup = {
      format: 'adventur-next-backup' as const,
      version: 1 as const,
      createdAt: 0,
      counts: {},
      tables: {
        hikers: [{ sub: 'a', avatar_key: 'gallery/p1' }, { sub: 'b', avatar_key: null }],
        trails: [{ id: 't1', photo_key: 'trails/t1/photo-1' }, { id: 't2', photo_key: null }],
        gallery_photos: [{ object_key: 'gallery/p1' }, { object_key: 'gallery/p2' }],
        trip_photos: [{ object_key: 'trips/t1/p3' }, { object_key: '' }],
        achievement_media: [{ object_key: 'achievements/a1/m1' }, { object_key: null, src_url: 'https://example.com/x.jpg' }],
        site_settings: [
          { key: 'brand_logo', value: JSON.stringify({ key: 'brand/logo', contentType: 'image/png' }) },
          { key: 'brand_hero', value: JSON.stringify({ key: 'brand/hero' }) },
          { key: 'siteName', value: 'Adventur Next' },
        ],
      },
    }
    expect(keysInBackup(backup)).toEqual([
      'gallery/p1',
      'trails/t1/photo-1',
      'gallery/p2',
      'trips/t1/p3',
      'achievements/a1/m1',
      'brand/logo',
      'brand/hero',
    ])
  })

  it('collects every stored file reference from the database', async () => {
    const d1 = await freshDb()
    const at = Date.now()
    await d1
      .prepare(`INSERT INTO hikers (sub, name, avatar_key, created_at, updated_at) VALUES ('a', 'Amina', 'avatar/a1', ?, ?)`)
      .bind(at, at)
      .run()
    await d1
      .prepare(
        `INSERT INTO trails (id, created_by, name, region, photo_key, created_at, updated_at) VALUES ('t1', 'a', 'Wadi Shawka', 'RAK', 'trails/t1/photo-1', ?, ?)`,
      )
      .bind(at, at)
      .run()
    await d1
      .prepare(
        `INSERT INTO achievement_media (id, achievement_id, object_key, media_type, sort_order, created_at) VALUES ('m1', 'ach1', 'achievements/ach1/m1', 'image', 0, ?)`,
      )
      .bind(at)
      .run()
    for (const [key, objectKey] of [
      ['brand_logo', 'brand/logo'],
      ['brand_hero', 'brand/hero'],
    ]) {
      await d1
        .prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)`)
        .bind(key, JSON.stringify({ key: objectKey, contentType: 'image/png' }), at)
        .run()
    }

    expect((await referencedImageKeys(d1)).sort()).toEqual([
      'achievements/ach1/m1',
      'avatar/a1',
      'brand/hero',
      'brand/logo',
      'trails/t1/photo-1',
    ])
  })

  it('writes one dated file, copies its images, and keeps the newest 30', async () => {
    const initial: Record<string, Stored> = { 'gallery/p1': { bytes: jpeg, type: 'image/jpeg' } }
    for (let day = 1; day <= 30; day += 1) {
      initial[`backups/backup-2020-01-${String(day).padStart(2, '0')}T00-00-00-000Z.json`] = {
        bytes: new TextEncoder().encode('{}'),
      }
    }
    const files = memoryBucket(initial)
    const db = backupDb({ hikers: [{ sub: 'amina', avatar_key: 'gallery/p1' }] }, ['gallery/p1'])

    const run = await runBackup(db, files, 'manual')

    expect(run.counts.hikers).toBe(1)
    expect(run.images).toMatchObject({ referenced: 1, copied: 1, pending: 0 })
    expect(files.objects.has(`${MEDIA_PREFIX}gallery/p1`)).toBe(true)
    expect(JSON.parse(new TextDecoder().decode(files.objects.get(run.key)!.bytes))).toMatchObject({
      format: 'adventur-next-backup',
    })

    const kept = [...files.objects.keys()].filter((key) => key.startsWith(BACKUP_PREFIX)).sort()
    expect(kept).toHaveLength(30)
    expect(kept).toContain(run.key)
    expect(run.pruned).toBe(1)
    // The oldest file went, and the media copies are never pruned.
    expect(kept).not.toContain('backups/backup-2020-01-01T00-00-00-000Z.json')
  })

  it('runs that backup from the scheduled handler', async () => {
    const files = memoryBucket({})
    const waits: Promise<unknown>[] = []

    await scheduledBackup({ DB: backupDb({}), FILES: files } as unknown as Env, (promise) => waits.push(promise))

    expect([...files.objects.keys()].some((key) => key.startsWith(BACKUP_PREFIX))).toBe(true)
    expect(waits).toHaveLength(0)
  })

  it('skips a scheduled run when the database or bucket is not attached', async () => {
    await expect(scheduledBackup({} as unknown as Env, () => {})).resolves.toBeUndefined()
  })

  it('takes the daily backup on the next request when the trigger never fires', async () => {
    const d1 = await freshDb()
    const files = memoryBucket({})
    // The last successful run was three days ago: the trigger has been dead since.
    await d1
      .prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?, 'cron', ?)`)
      .bind(LAST_BACKUP_KEY, Date.now() - 3 * 24 * 60 * 60 * 1000)
      .run()

    const waits: Promise<unknown>[] = []
    await maybeRunDueBackup({ DB: d1, FILES: files } as unknown as Env, (promise) => waits.push(promise))
    await Promise.all(waits)

    expect([...files.objects.keys()].some((key) => key.startsWith(BACKUP_PREFIX))).toBe(true)
    const status = await backupStatus(d1)
    expect(status.source).toBe('catch-up')
    expect(status.stale).toBe(false)
    // The claim is housekeeping, so no row is left for a dump to carry.
    expect(await d1.prepare(`SELECT 1 AS ok FROM site_settings WHERE key LIKE 'backup.catch-up%'`).first()).toBeNull()
  })

  it('leaves a backup from inside the day alone', async () => {
    const d1 = await freshDb()
    const files = memoryBucket({})
    await d1
      .prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES (?, 'cron', ?)`)
      .bind(LAST_BACKUP_KEY, Date.now() - 60 * 60 * 1000)
      .run()

    await maybeRunDueBackup({ DB: d1, FILES: files } as unknown as Env, () => {})

    expect([...files.objects.keys()].some((key) => key.startsWith(BACKUP_PREFIX))).toBe(false)
    expect((await backupStatus(d1)).source).toBe('cron')
  })

  it('does not fail the request that carried it when the bucket is missing', async () => {
    await expect(maybeRunDueBackup({} as unknown as Env, () => {})).resolves.toBeUndefined()
  })

  it('records when a finished run happened, and what started it', async () => {
    const { sqlite, d1 } = await schemaDb()
    const before = Date.now()

    await runBackup(d1, memoryBucket({}), 'cron')

    const row = sqlite.prepare(`SELECT value, updated_at FROM site_settings WHERE key = ?`).get(LAST_BACKUP_KEY) as {
      value: string
      updated_at: number
    }
    expect(row.value).toBe('cron')
    expect(row.updated_at).toBeGreaterThanOrEqual(before)
  })

  it('calls the record stale once two daily runs have been missed', async () => {
    const { d1 } = await schemaDb()
    // Never ran: nothing to see, which is exactly the failure this catches.
    await d1.prepare(`DELETE FROM site_settings WHERE key = ?`).bind(LAST_BACKUP_KEY).run()
    expect(await backupStatus(d1)).toEqual({ at: null, ageHours: null, stale: true, source: null })

    const at = Date.UTC(2026, 10, 24, 3)
    await seedRecord(d1, at, 'cron')
    expect(await backupStatus(d1, at + 60 * 60 * 1000)).toMatchObject({ at, ageHours: 1, stale: false, source: 'cron' })
    // One missed day is late, not broken; two is the trigger.
    expect(await backupStatus(d1, at + 47 * 60 * 60 * 1000)).toMatchObject({ stale: false })
    expect(await backupStatus(d1, at + 49 * 60 * 60 * 1000)).toMatchObject({ stale: true })

    // A manual export moves the timestamp but says so, so it cannot pass for
    // the cron still running.
    await seedRecord(d1, at + 49 * 60 * 60 * 1000, 'manual')
    expect(await backupStatus(d1, at + 49 * 60 * 60 * 1000)).toMatchObject({ ageHours: 0, stale: false, source: 'manual' })
  })

  it('names files by the second they were taken, and accepts only its own names', () => {
    const name = backupFileName(new Date('2026-11-16T16:35:02.123Z'))
    expect(name).toBe('backup-2026-11-16T16-35-02-123Z.json')
    expect(isBackupName(name)).toBe(true)
    expect(isBackupName('backup-2026-11-16T16-35-02-123Z.json/../../hikers')).toBe(false)
    expect(isBackupName('hikers.json')).toBe(false)
  })
})

/** Enough of D1 for a restore: empty tables, zero counts, no drift. */
function emptyDb(onBatch: () => void = () => {}, onSql: (sql: string) => void = () => {}) {
  const statement = {
    bind() {
      return statement
    },
    async all() {
      return { results: [] }
    },
    async first() {
      return { n: 0, logs: 0, unlinked: 0 }
    },
    async run() {
      return { success: true }
    },
  }
  return {
    prepare: (sql: string) => {
      onSql(sql)
      return statement
    },
    async batch() {
      onBatch()
      return []
    },
  } as unknown as D1Database
}

const MASTER = 'master@example.com'
const BACKUP_NAME = 'backup-2026-11-16T16-35-02-123Z.json'

function restoreApp(db: D1Database) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', db)
    c.set('user', { sub: 'master-sub', email: MASTER } as never)
    await next()
  })
  hono.route('/admin', backupRoutes)
  return hono
}

const restoreEnv = (bucket: R2Bucket) => ({ MASTER_ADMIN_EMAIL: MASTER, APP_ORIGIN: 'http://localhost', FILES: bucket }) as never

/** A records file whose gallery row points at one image key. */
function recordsFile(key: string) {
  return JSON.stringify({
    format: 'adventur-next-backup',
    version: 1,
    createdAt: 1763300000000,
    counts: {},
    tables: { gallery_photos: [{ id: 'p1', object_key: key, caption: null }] },
  })
}

describe('restoring images with the records', () => {
  const restore = (app: Hono<AppContext>, bucket: R2Bucket, json: unknown = { confirm: 'REPLACE' }) =>
    app.request(
      `/admin/backups/${BACKUP_NAME}/restore`,
      { method: 'POST', headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' }, body: JSON.stringify(json) },
      restoreEnv(bucket),
    )

  it('puts a photo back into a bucket that has none of the images', async () => {
    // A backup taken while the photo existed: the records in the bucket and the
    // copy of the bytes beside them, but the live object itself gone.
    const files = memoryBucket({
      [`backups/${BACKUP_NAME}`]: { bytes: new TextEncoder().encode(recordsFile('gallery/p1')) },
      'gallery/p1': { bytes: jpeg, type: 'image/jpeg' },
    })
    await saveImages(files, ['gallery/p1'])
    await files.delete('gallery/p1')
    expect(files.objects.has('gallery/p1')).toBe(false)

    const response = await restore(restoreApp(emptyDb()), files)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { verification: { images: Record<string, unknown> } }
    expect(body.verification.images).toMatchObject({ referenced: 1, present: 1, restored: 1, missing: 0 })
    expect(files.objects.get('gallery/p1')?.bytes).toEqual(jpeg)
    expect(files.objects.get('gallery/p1')?.type).toBe('image/jpeg')
  })

  it('refuses to restore records whose images have no bytes anywhere', async () => {
    const files = memoryBucket({
      [`backups/${BACKUP_NAME}`]: { bytes: new TextEncoder().encode(recordsFile('gallery/never-saved')) },
    })
    const onBatch = vi.fn()

    const response = await restore(restoreApp(emptyDb(onBatch)), files)
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'images_missing' })
    // Nothing was replaced, so the live records are still the live ones.
    expect(onBatch).not.toHaveBeenCalled()
  })

  it('writes all 56 tables back into an empty database', async () => {
    const source = await freshDb()
    const at = Date.now()
    await source.prepare(`INSERT INTO hikers (sub, name, created_at, updated_at) VALUES ('amina', 'Amina', ?, ?)`).bind(at, at).run()
    await source
      .prepare(`INSERT INTO trails (id, created_by, name, region, created_at, updated_at) VALUES ('t1', 'amina', 'Wadi Shawka', 'RAK', ?, ?)`)
      .bind(at, at)
      .run()
    await source
      .prepare(`INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, created_at) VALUES ('l1', 'amina', 't1', 'Wadi Shawka', '2026-01-02', ?)`)
      .bind(at)
      .run()

    const backup = await dumpAll(source)
    expect(Object.keys(backup.tables)).toHaveLength(56)
    // The logbook trigger keeps this total; the restore must end with the same one.
    expect(backup.tables.log_totals?.[0]).toMatchObject({ hikes_logged: 1 })

    const target = await freshDb()
    const files = memoryBucket({
      [`backups/${BACKUP_NAME}`]: { bytes: new TextEncoder().encode(JSON.stringify(backup)) },
    })
    const response = await restore(restoreApp(target), files, { confirm: 'REPLACE', allowBrokenImages: true })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { verification: { countsMatch: boolean } }
    expect(body.verification.countsMatch).toBe(true)
    expect(await target.prepare(`SELECT COUNT(*) AS n FROM logs`).first()).toEqual({ n: 1 })
    expect(await target.prepare(`SELECT hikes_logged FROM log_totals`).first()).toEqual({ hikes_logged: 1 })
  })

  it('leaves a table alone when the file predates it', async () => {
    const files = memoryBucket({
      [`backups/${BACKUP_NAME}`]: { bytes: new TextEncoder().encode(recordsFile('gallery/p1')) },
    })
    const statements: string[] = []

    const response = await restore(restoreApp(emptyDb(() => {}, (sql) => statements.push(sql))), files, {
      confirm: 'REPLACE',
      allowBrokenImages: true,
    })
    expect(response.status).toBe(200)
    expect(statements).toContain('DELETE FROM gallery_photos')
    // This file has no notifications rows, so that table must keep its live rows.
    expect(statements).not.toContain('DELETE FROM notifications')
  })

  it('restores the records alone when the admin chooses that', async () => {
    const files = memoryBucket({
      [`backups/${BACKUP_NAME}`]: { bytes: new TextEncoder().encode(recordsFile('gallery/never-saved')) },
    })

    const response = await restore(restoreApp(emptyDb()), files, { confirm: 'REPLACE', allowBrokenImages: true })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { verification: { images: Record<string, unknown> } }
    expect(body.verification.images).toMatchObject({ referenced: 1, present: 0, missing: 1 })
  })
})
