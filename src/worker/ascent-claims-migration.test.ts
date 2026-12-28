import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from './db'
import { sqliteD1 } from './test-d1'

describe('ascent_claims history migration', () => {
  it('rebuilds an older table, keeps every row and allows history beside one active request', async () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE ascent_claims (
      id TEXT PRIMARY KEY,
      trip_id TEXT NOT NULL,
      hiker_sub TEXT NOT NULL,
      request_type TEXT NOT NULL DEFAULT 'hike_credit',
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT,
      created_at INTEGER NOT NULL,
      reviewed_at INTEGER,
      reviewed_by TEXT,
      UNIQUE(trip_id, hiker_sub, request_type)
    )`)
    db.exec(`INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by) VALUES
      ('credit-1', 'trip-1', 'amina', 'hike_credit', 'pending', NULL, 10, NULL, NULL),
      ('att-rejected', 'trip-1', 'amina', 'attendance_verification', 'rejected', 'Was not on the list', 20, 30, 'admin@example.com'),
      ('att-old', 'trip-2', 'amina', 'attendance_verification', 'accepted', NULL, 40, 50, 'admin@example.com')`)

    await ensureSchema(sqliteD1(db))

    // Every row is preserved.
    const rows = db
      .prepare(`SELECT id, status, note FROM ascent_claims ORDER BY created_at ASC`)
      .all() as { id: string; status: string; note: string | null }[]
    expect(rows).toHaveLength(3)
    expect(rows[1]).toMatchObject({ id: 'att-rejected', status: 'rejected', note: 'Was not on the list' })

    // The table-level unique constraint is gone and the partial unique index exists.
    const tableSql = (
      db.prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ascent_claims'`).get() as { sql: string }
    ).sql
    expect(tableSql).not.toMatch(/UNIQUE\s*\(/i)
    const indexes = db.prepare(`PRAGMA index_list('ascent_claims')`).all() as {
      name: string
      unique: number
      partial: number
    }[]
    expect(
      indexes.some(
        (index) =>
          index.name === 'ascent_claims_active_unique' &&
          Number(index.unique) === 1 &&
          Number(index.partial) === 1,
      ),
    ).toBe(true)

    // A rejected history row is allowed beside an existing accepted row.
    db.prepare(
      `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
       VALUES ('att-history', 'trip-2', 'amina', 'attendance_verification', 'rejected', NULL, 60, 70, 'admin@example.com')`,
    ).run()

    // A second active request for the same member, hike and type is refused.
    expect(() =>
      db
        .prepare(
          `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
           VALUES ('att-duplicate', 'trip-2', 'amina', 'attendance_verification', 'pending', NULL, 80, NULL, NULL)`,
        )
        .run(),
    ).toThrow()

    // Running the schema again is harmless.
    await ensureSchema(sqliteD1(db))
    expect((db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims`).get() as { n: number }).n).toBe(4)
  })
})
