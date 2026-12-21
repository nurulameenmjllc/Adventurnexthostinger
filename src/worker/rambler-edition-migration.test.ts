import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '../server/sqlite-db'
import { ensureSchema, migrateRamblerEditionYear } from './db'
import { sqliteD1 } from './test-d1'

const LEGACY_DDL = `CREATE TABLE rambler_editions (
  id TEXT PRIMARY KEY,
  year INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  edition_at INTEGER,
  timezone TEXT,
  location TEXT,
  meeting_point TEXT,
  description TEXT,
  route_name TEXT,
  route_url TEXT,
  trail_id TEXT,
  trip_id TEXT,
  distance_km REAL,
  elevation_m INTEGER,
  duration_min INTEGER,
  expected_duration_text TEXT,
  difficulty TEXT,
  required_equipment TEXT,
  eligibility TEXT,
  safety_instructions TEXT,
  registration_status TEXT NOT NULL DEFAULT 'not_announced',
  registration_url TEXT,
  report_text TEXT,
  published INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`

const EDITION_COLUMNS = [
  'id', 'year', 'name', 'edition_at', 'timezone', 'location', 'meeting_point',
  'description', 'route_name', 'route_url', 'trail_id', 'trip_id', 'distance_km',
  'elevation_m', 'duration_min', 'expected_duration_text', 'difficulty',
  'required_equipment', 'eligibility', 'safety_instructions', 'registration_status',
  'registration_url', 'report_text', 'published', 'archived', 'created_at', 'updated_at',
]

type EditionRow = Record<string, unknown>

async function makeLegacyDatabase(db: D1Database): Promise<void> {
  await db.prepare(`DROP TABLE rambler_editions`).run()
  await db.prepare(LEGACY_DDL).run()
  await db.prepare(`CREATE INDEX IF NOT EXISTS rambler_editions_year ON rambler_editions(year DESC)`).run()
}

async function seedLegacyData(db: D1Database): Promise<void> {
  const at = 1_700_000_000_000
  await db
    .prepare(
      `INSERT INTO rambler_editions (id, year, name, edition_at, timezone, location, meeting_point, description, route_name, route_url, trail_id, trip_id, distance_km, elevation_m, duration_min, expected_duration_text, difficulty, required_equipment, eligibility, safety_instructions, registration_status, registration_url, report_text, published, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      'ed-2026-a', 2026, 'RAMBLER 2026 A', 1_800_000_000_000, 'Asia/Dubai', 'Hatta', 'Hatta Fort',
      'Full edition', 'Route A', 'https://example.com/route-a', 'trail-1', 'trip-1', 28.5, 1400, 540,
      '9 hours', 'hard', 'headlamp', 'Adults', 'Stay together', 'closed',
      'https://example.com/reg', 'Report text', 1, 0, at, at + 1000,
    )
    .run()
  await db
    .prepare(
      `INSERT INTO rambler_editions (id, year, name, published, archived, created_at, updated_at)
       VALUES ('ed-2025', 2025, 'RAMBLER 2025', 0, 1, ?, ?)`,
    )
    .bind(at + 2000, at + 3000)
    .run()
  await db
    .prepare(
      `INSERT INTO rambler_finishers (id, edition_id, hiker_sub, completed_on, verified_by, verified_at, verification_note, created_at, updated_at)
       VALUES ('fin-1', 'ed-2026-a', 'hiker-1', '2026-02-01', 'master', ?, 'Verified', ?, ?)`,
    )
    .bind(at, at, at)
    .run()
  await db
    .prepare(
      `INSERT INTO rambler_organisers (id, edition_id, hiker_sub, display_name, role, sort_order, created_at)
       VALUES ('org-1', 'ed-2026-a', 'hiker-2', 'Organiser One', 'lead', 1, ?)`,
    )
    .bind(at)
    .run()
  await db
    .prepare(
      `INSERT INTO rambler_announcements (id, edition_id, title, body, published_at, created_at)
       VALUES ('ann-1', 'ed-2026-a', 'Announcement', 'Body', ?, ?)`,
    )
    .bind(at, at)
    .run()
  await db
    .prepare(
      `INSERT INTO rambler_photos (id, edition_id, object_key, caption, is_banner, sort_order, uploaded_by, created_at)
       VALUES ('pho-1', 'ed-2026-a', 'rambler/photo.jpg', 'Caption', 1, 2, 'master', ?)`,
    )
    .bind(at)
    .run()
}

async function readEditions(db: D1Database): Promise<EditionRow[]> {
  const result = await db.prepare(`SELECT * FROM rambler_editions ORDER BY id`).all<EditionRow>()
  return result.results ?? []
}

async function readChildren(db: D1Database): Promise<Record<string, unknown[]>> {
  const tables = ['rambler_finishers', 'rambler_organisers', 'rambler_announcements', 'rambler_photos']
  const out: Record<string, unknown[]> = {}
  for (const table of tables) {
    const result = await db.prepare(`SELECT * FROM ${table} ORDER BY id`).all<Record<string, unknown>>()
    out[table] = result.results ?? []
  }
  return out
}

async function indexState(db: D1Database): Promise<{ name: string; unique: number; columns: string[] }[]> {
  const list = await db.prepare(`PRAGMA index_list('rambler_editions')`).all<{ name: string; unique: number }>()
  const out: { name: string; unique: number; columns: string[] }[] = []
  for (const index of list.results ?? []) {
    const name = String(index.name).replace(/'/g, "''")
    const info = await db.prepare(`PRAGMA index_info('${name}')`).all<{ name: string }>()
    out.push({
      name: String(index.name),
      unique: Number(index.unique),
      columns: (info.results ?? []).map((column) => column.name),
    })
  }
  return out
}

async function tableSql(db: D1Database, name: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .bind(name)
    .first<{ sql: string }>()
  return row?.sql ?? null
}

async function tableRootPage(db: D1Database, name: string): Promise<number | null> {
  const row = await db
    .prepare(`SELECT rootpage FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .bind(name)
    .first<{ rootpage: number }>()
  const rootpage = row?.rootpage
  return rootpage === undefined ? null : Number(rootpage)
}

function withFailingFinalBatch(db: D1Database): D1Database {
  return {
    prepare: (sql: string) => db.prepare(sql),
    async batch(statements: D1PreparedStatement[]) {
      return db.batch([...statements, db.prepare(`INSERT INTO missing_rollback_check (x) VALUES (1)`)])
    },
  } as unknown as D1Database
}

const adapters = [
  { name: 'D1 test double', create: () => sqliteD1(new DatabaseSync(':memory:')) },
  { name: 'Hostinger SQLite adapter', create: () => openSqliteDatabase(':memory:') },
]

describe.each(adapters)('RAMBLER edition year migration ($name)', ({ create }) => {
  it('migrates a legacy database, preserves all data and children, and allows multiple editions in one year', async () => {
    const db = create()
    await ensureSchema(db)
    await makeLegacyDatabase(db)
    await seedLegacyData(db)

    const beforeEditions = await readEditions(db)
    const beforeChildren = await readChildren(db)
    expect(beforeEditions).toHaveLength(2)
    expect(Object.keys(beforeEditions[0] ?? {})).toHaveLength(EDITION_COLUMNS.length)
    expect((await indexState(db)).some((index) => index.unique === 1 && index.columns.join() === 'year')).toBe(true)

    await migrateRamblerEditionYear(db)

    const afterEditions = await readEditions(db)
    expect(afterEditions).toEqual(beforeEditions)
    expect(Object.keys(afterEditions[0] ?? {})).toEqual(EDITION_COLUMNS)
    expect(afterEditions.find((row) => row.id === 'ed-2026-a')).toMatchObject({
      year: 2026,
      published: 1,
      archived: 0,
      trip_id: 'trip-1',
      trail_id: 'trail-1',
    })
    expect(afterEditions.find((row) => row.id === 'ed-2025')).toMatchObject({
      published: 0,
      archived: 1,
    })
    expect(await readChildren(db)).toEqual(beforeChildren)

    const indexes = await indexState(db)
    expect(indexes.some((index) => index.unique === 1 && index.columns.join() === 'year')).toBe(false)
    const yearIndex = indexes.find((index) => index.name === 'rambler_editions_year')
    expect(yearIndex?.unique).toBe(0)
    expect(yearIndex?.columns).toEqual(['year'])
    expect(await tableSql(db, 'rambler_editions_year')).toBeNull()
    const indexMaster = await db
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'rambler_editions_year'`)
      .first<{ sql: string }>()
    expect(indexMaster?.sql).toContain('year DESC')
    expect(await tableSql(db, 'rambler_editions_new')).toBeNull()

    const integrity = await db.prepare(`PRAGMA integrity_check`).first<Record<string, string>>()
    expect(Object.values(integrity ?? {})).toEqual(['ok'])
    const foreignKeyErrors = await db.prepare(`PRAGMA foreign_key_check`).all<Record<string, unknown>>()
    expect(foreignKeyErrors.results ?? []).toEqual([])

    await db
      .prepare(
        `INSERT INTO rambler_editions (id, year, name, created_at, updated_at)
         VALUES ('ed-2026-b', 2026, 'RAMBLER 2026 B', ?, ?)`,
      )
      .bind(1, 1)
      .run()
    const sameYear = await db
      .prepare(`SELECT COUNT(*) AS n FROM rambler_editions WHERE year = 2026`)
      .first<{ n: number }>()
    expect(Number(sameYear?.n)).toBe(2)
  })

  it('skips the migration when it runs twice or when the table is already migrated', async () => {
    const db = create()
    await ensureSchema(db)
    await makeLegacyDatabase(db)
    await seedLegacyData(db)

    await migrateRamblerEditionYear(db)
    const rowsAfterFirst = await readEditions(db)
    const sqlAfterFirst = await tableSql(db, 'rambler_editions')
    const rootAfterFirst = await tableRootPage(db, 'rambler_editions')
    const childrenAfterFirst = await readChildren(db)

    await migrateRamblerEditionYear(db)
    expect(await readEditions(db)).toEqual(rowsAfterFirst)
    expect(await tableSql(db, 'rambler_editions')).toBe(sqlAfterFirst)
    expect(await tableRootPage(db, 'rambler_editions')).toBe(rootAfterFirst)
    expect(await readChildren(db)).toEqual(childrenAfterFirst)

    const fresh = create()
    await ensureSchema(fresh)
    const freshSql = await tableSql(fresh, 'rambler_editions')
    const freshRoot = await tableRootPage(fresh, 'rambler_editions')
    await migrateRamblerEditionYear(fresh)
    expect(await tableSql(fresh, 'rambler_editions')).toBe(freshSql)
    expect(await tableRootPage(fresh, 'rambler_editions')).toBe(freshRoot)
  })

  it('allows multiple editions in the same year on a fresh database without rebuilding it', async () => {
    const db = create()
    await ensureSchema(db)

    const indexes = await indexState(db)
    expect(indexes.some((index) => index.unique === 1 && index.columns.join() === 'year')).toBe(false)
    expect(indexes.find((index) => index.name === 'rambler_editions_year')?.columns).toEqual(['year'])

    await db
      .prepare(
        `INSERT INTO rambler_editions (id, year, name, created_at, updated_at)
         VALUES ('fresh-1', 2030, 'First', 1, 1), ('fresh-2', 2030, 'Second', 2, 2)`,
      )
      .run()
    const count = await db
      .prepare(`SELECT COUNT(*) AS n FROM rambler_editions WHERE year = 2030`)
      .first<{ n: number }>()
    expect(Number(count?.n)).toBe(2)
    const integrity = await db.prepare(`PRAGMA integrity_check`).first<Record<string, string>>()
    expect(Object.values(integrity ?? {})).toEqual(['ok'])
  })

  it('rolls the rebuild back and keeps the legacy table intact when the migration fails', async () => {
    const db = create()
    await ensureSchema(db)
    await makeLegacyDatabase(db)
    await seedLegacyData(db)

    const beforeEditions = await readEditions(db)
    const beforeChildren = await readChildren(db)
    const beforeSql = await tableSql(db, 'rambler_editions')
    const beforeIndexes = await indexState(db)

    await expect(migrateRamblerEditionYear(withFailingFinalBatch(db))).rejects.toThrow()

    expect(await readEditions(db)).toEqual(beforeEditions)
    expect(await readChildren(db)).toEqual(beforeChildren)
    expect(await tableSql(db, 'rambler_editions')).toBe(beforeSql)
    expect(await indexState(db)).toEqual(beforeIndexes)
    expect(await tableSql(db, 'rambler_editions_new')).toBeNull()
    expect((await indexState(db)).some((index) => index.unique === 1 && index.columns.join() === 'year')).toBe(true)
    expect((await db.prepare(`PRAGMA integrity_check`).first<Record<string, string>>())?.integrity_check).toBe('ok')

    // After the failed attempt the table is still in the old shape, and a later run succeeds.
    await migrateRamblerEditionYear(db)
    expect(await readEditions(db)).toEqual(beforeEditions)
    expect((await indexState(db)).some((index) => index.unique === 1 && index.columns.join() === 'year')).toBe(false)
  })
})

describe('RAMBLER edition year migration through ensureSchema', () => {
  it('runs automatically on a legacy database and does not rebuild an already-migrated one', async () => {
    const raw = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(raw))
    const setup = sqliteD1(raw)
    await makeLegacyDatabase(setup)
    await seedLegacyData(setup)
    const beforeEditions = await readEditions(setup)
    const beforeChildren = await readChildren(setup)

    const first = sqliteD1(raw)
    await ensureSchema(first)
    expect(await readEditions(first)).toEqual(beforeEditions)
    expect(await readChildren(first)).toEqual(beforeChildren)
    expect((await indexState(first)).some((index) => index.unique === 1 && index.columns.join() === 'year')).toBe(false)

    const afterMigrationSql = await tableSql(first, 'rambler_editions')
    const afterMigrationRoot = await tableRootPage(first, 'rambler_editions')
    const second = sqliteD1(raw)
    await ensureSchema(second)
    expect(await tableSql(second, 'rambler_editions')).toBe(afterMigrationSql)
    expect(await tableRootPage(second, 'rambler_editions')).toBe(afterMigrationRoot)
    expect(await readEditions(second)).toEqual(beforeEditions)
  })
})
