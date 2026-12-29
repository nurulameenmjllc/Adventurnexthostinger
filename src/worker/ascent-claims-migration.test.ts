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

  it('recovers old self-confirmations for review, keeps leader marks and removes orphan notifications', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const now = Date.now()
    const past = now - 86_400_000
    db.exec(`INSERT INTO hikers (sub, name, hue, email, created_at, updated_at) VALUES
      ('amina', 'Amina Hiker', 140, 'amina@example.com', ${now}, ${now}),
      ('leader', 'Leader Hiker', 140, 'leader@example.com', ${now}, ${now})`)
    db.exec(`INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, approval_required, created_at, updated_at) VALUES
      ('old-self', '', 'organizer', 'Old Self Hike', 'hike', ${past}, ${past + 3_600_000}, 10, 'open', 0, ${past}, ${past}),
      ('leader-mark', '', 'organizer', 'Leader Mark Hike', 'hike', ${past}, ${past + 3_600_000}, 10, 'open', 0, ${past}, ${past})`)
    db.exec(`INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES
      ('old-self-mark', 'old-self', 'amina', 12345),
      ('leader-mark-row', 'leader-mark', 'amina', 23456)`)
    db.exec(`INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at, source)
      VALUES ('leader-mark', 'amina', 'present', 'Leader verified', 'leader', ${now}, ${now}, 'leader')`)
    db.exec(`INSERT INTO notifications (id, recipient_sub, recipient_role, type, title, body, link, created_at, request_type, request_id, request_status)
      VALUES ('req:attendance_verification:gone', 'admins', 'admin', 'attendance_verification_request', 'Old request', '', '', ${now}, 'attendance_verification', 'gone', 'pending')`)

    await ensureSchema(sqliteD1(db))

    const recovered = db
      .prepare(`SELECT id, status, created_at FROM ascent_claims WHERE request_type = 'attendance_verification'`)
      .all() as { id: string; status: string; created_at: number }[]
    expect(recovered).toEqual([{ id: 'recovered-attendance:old-self-mark', status: 'pending', created_at: 12345 }])
    // The old unverified mark is gone, so approval is required before it counts.
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE id = 'old-self-mark'`).get() as { n: number }).n,
    ).toBe(0)
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE id = 'leader-mark-row'`).get() as { n: number }).n,
    ).toBe(1)
    expect(
      (db.prepare(`SELECT status FROM trip_attendance_status WHERE trip_id = 'leader-mark' AND hiker_sub = 'amina'`).get() as { status: string }).status,
    ).toBe('present')
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE id = 'req:attendance_verification:recovered-attendance:old-self-mark'`).get() as { n: number }).n,
    ).toBe(1)
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE id = 'req:attendance_verification:gone'`).get() as { n: number }).n,
    ).toBe(0)

    // A second pass does not create another request.
    await ensureSchema(sqliteD1(db))
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE request_type = 'attendance_verification'`).get() as { n: number }).n,
    ).toBe(1)
  })

  it('repairs a stale pending notification when its request was already approved', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const now = Date.now()
    db.exec(`INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
      VALUES ('old-approved', 'trip-1', 'amina', 'attendance_verification', 'pending', NULL, 10, NULL, NULL)`)
    db.exec(`INSERT INTO notifications
      (id, recipient_sub, recipient_role, type, title, body, link, created_at, request_type, request_id, request_status)
      VALUES ('req:attendance_verification:old-approved', 'admins', 'admin', 'attendance_verification_request',
        'New attendance verification request', 'Waiting', '', 10, 'attendance_verification', 'old-approved', 'pending')`)
    db.exec(`UPDATE ascent_claims SET status = 'accepted', reviewed_at = ${now}, reviewed_by = 'master@example.com' WHERE id = 'old-approved'`)

    await ensureSchema(sqliteD1(db))

    const notice = db
      .prepare(`SELECT request_status, title, resolved_at, read_at FROM notifications WHERE id = 'req:attendance_verification:old-approved'`)
      .get() as { request_status: string; title: string; resolved_at: number | null; read_at: number | null }
    expect(notice).toMatchObject({
      request_status: 'approved',
      title: 'Attendance verification approved',
      resolved_at: now,
      read_at: now,
    })
  })
})
