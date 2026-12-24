import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from './db'
import type { AppContext, Env } from './env'
import { publicRoutes } from './routes/public'
import { trips } from './routes/trips'
import { trails } from './routes/trails'
import { reconcileGeneratedPastHikes } from './seed'
import { sqliteD1 } from './test-d1'

const DAY = 86_400_000

const run = (db: DatabaseSync, sql: string, ...binds: unknown[]) =>
  (db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)

function insertTrip(
  db: DatabaseSync,
  id: string,
  meetAt: number,
  provenance = 'member',
  category = 'hike',
) {
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, provenance, created_at, updated_at)
     VALUES (?, 'trail', 'organizer', ?, ?, ?, ?, ?, ?)`,
    id,
    `Hike ${id}`,
    category,
    meetAt,
    provenance,
    meetAt,
    meetAt,
  )
}

describe('trip provenance', () => {
  it('backfills the rows that predate the column and leaves member plans alone', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const meetAt = Date.UTC(2025, 0, 10)
    insertTrip(db, 'historical-past-2025-01-10', meetAt)
    insertTrip(db, 'ae-trip-123', meetAt + 1)
    insertTrip(db, 'seed-trip-1', meetAt + 2)
    insertTrip(db, 'member-plan', meetAt + 3)

    // The schema claim was written before these rows existed. Removing it makes
    // the next schema pass run the one-time classification again.
    run(db, `DELETE FROM community_meta WHERE key = 'trip_provenance_v1'`)
    await ensureSchema(sqliteD1(db))

    const rows = db
      .prepare(`SELECT id, provenance FROM trips ORDER BY id`)
      .all() as { id: string; provenance: string }[]
    expect(Object.fromEntries(rows.map((row) => [row.id, row.provenance]))).toEqual({
      'ae-trip-123': 'imported',
      'historical-past-2025-01-10': 'generated',
      'member-plan': 'member',
      'seed-trip-1': 'seed',
    })
  })

  it('keeps a placeholder on the same day as a real event, for the master admin to remove', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const meetAt = Date.UTC(2025, 0, 10, 4)
    insertTrip(db, 'historical-past-2025-01-10', meetAt, 'generated')
    insertTrip(db, 'ae-trip-real', meetAt + 60 * 60 * 1000, 'imported')
    run(
      db,
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES ('r1', 'historical-past-2025-01-10', 'hiker', 'accepted', ?)`,
      meetAt,
    )
    run(
      db,
      `INSERT INTO logs (id, hiker_sub, trail_name, hiked_on, trip_id, created_at) VALUES ('l1', 'hiker', 'Wadi', '2025-01-10', 'historical-past-2025-01-10', ?)`,
      meetAt,
    )

    await reconcileGeneratedPastHikes(sqliteD1(db))

    // Historical archive rows never disappear on their own; only a master admin
    // deleting them takes them out.
    expect(db.prepare(`SELECT id FROM trips ORDER BY id`).all()).toEqual([
      { id: 'ae-trip-real' },
      { id: 'historical-past-2025-01-10' },
    ])
    expect(db.prepare(`SELECT trip_id FROM rsvps WHERE id = 'r1'`).get()).toEqual({
      trip_id: 'historical-past-2025-01-10',
    })
    expect(db.prepare(`SELECT trip_id FROM logs WHERE id = 'l1'`).get()).toEqual({
      trip_id: 'historical-past-2025-01-10',
    })
  })

  it('does not put a generated placeholder in the public upcoming list', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const t = Date.now()
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
       VALUES ('trail', 'organizer', 'Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
      t,
      t,
    )
    run(
      db,
      `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES ('organizer', 'Organizer', 140, ?, ?)`,
      t,
      t,
    )
    insertTrip(db, 'historical-past-future', t + DAY, 'generated')
    insertTrip(db, 'member-future', t + DAY + 1)

    const app = new Hono<AppContext>()
    app.route('/api/public', publicRoutes)
    const response = await app.request('/api/public/trips', {}, {
      DB: sqliteD1(db),
      APP_ORIGIN: 'http://localhost',
    } as never)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: { id: string }[] }
    expect(body.items.map((item) => item.id)).toEqual(['member-future'])
  })

  it('keeps an archive row until the master admin deletes it by hand', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const t = Date.UTC(2025, 0, 10, 4)
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
       VALUES ('trail', 'organizer', 'Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
      t,
      t,
    )
    run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES ('organizer', 'Organizer', 140, ?, ?)`, t, t)
    insertTrip(db, 'historical-past-2025-01-10', t, 'generated')

    let viewer = { sub: 'admin-1', email: 'admin@example.com' }
    const app = new Hono<AppContext>()
    app.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      c.set('user', viewer as never)
      await next()
    })
    app.route('/api/trips', trips)
    const env = {
      ADMIN_EMAILS: 'admin@example.com',
      MASTER_ADMIN_EMAIL: 'master@example.com',
      APP_ORIGIN: 'http://localhost',
    } as unknown as Env
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext
    const del = () =>
      app.request('/api/trips/historical-past-2025-01-10', { method: 'DELETE', headers: { Origin: 'http://localhost' } }, env, ctx)

    // A regular admin — even the group account's own admin rights — cannot drop it.
    expect((await del()).status).toBe(403)
    expect(db.prepare(`SELECT id FROM trips`).all()).toHaveLength(1)

    viewer = { sub: 'master-1', email: 'master@example.com' }
    expect((await del()).status).toBe(200)
    expect(db.prepare(`SELECT id FROM trips`).all()).toHaveLength(0)
  })

  it('keeps the trail of an archive row until the master admin removes it', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const t = Date.UTC(2025, 0, 10, 4)
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
       VALUES ('trail', 'organizer', 'Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
      t,
      t,
    )
    run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES ('organizer', 'Organizer', 140, ?, ?)`, t, t)
    insertTrip(db, 'historical-past-2025-01-10', t, 'generated')

    // Deleting the trail no longer cascades the archive rows; the linked hike
    // is preserved with a missing trail reference.
    let viewer = { sub: 'admin-1', email: 'admin@example.com' }
    const app = new Hono<AppContext>()
    app.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      c.set('user', viewer as never)
      await next()
    })
    app.route('/api/trails', trails)
    const env = {
      ADMIN_EMAILS: 'admin@example.com',
      MASTER_ADMIN_EMAIL: 'master@example.com',
      APP_ORIGIN: 'http://localhost',
    } as unknown as Env
    const del = () =>
      app.request('/api/trails/trail', { method: 'DELETE', headers: { Origin: 'http://localhost' } }, env)

    const refused = await del()
    expect(refused.status).toBe(403)
    expect(await refused.json()).toMatchObject({
      error: 'Only the master admin can remove a trail that has historical archive hikes.',
    })
    expect(db.prepare(`SELECT id FROM trails`).all()).toEqual([{ id: 'trail' }])

    viewer = { sub: 'master-1', email: 'master@example.com' }
    expect((await del()).status).toBe(200)
    expect(db.prepare(`SELECT id FROM trails`).all()).toHaveLength(0)
    expect(db.prepare(`SELECT id FROM trips`).all()).toHaveLength(1)
  })

  it('realigns a generated placeholder title to its trail name', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const t = Date.UTC(2026, 10, 22, 1)
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
       VALUES ('trail-wadi', 'organizer', 'Wadi Shawkha Dam Hike - RAK', 'RAK', 8, 320, 240, 'moderate', ?, ?)`,
      t,
      t,
    )
    run(
      db,
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, details, provenance, created_at, updated_at)
       VALUES ('historical-past-2026-11-22', 'trail-wadi', 'organizer', 'Jable Al Abyad Hike - Masfout - Ajman', 'hike', ?, ?, 'generated', ?, ?)`,
      t,
      'Historical past hike generated from Jable Al Abyad Hike - Masfout - Ajman.',
      t,
      t,
    )

    // Simulate a database that has not run the title-repair pass yet.
    run(db, `DELETE FROM community_meta WHERE key = 'generated_title_trail_v1'`)
    await ensureSchema(sqliteD1(db))

    const row = db
      .prepare(`SELECT title, details FROM trips WHERE id = 'historical-past-2026-11-22'`)
      .get() as { title: string; details: string }
    expect(row.title).toBe('Wadi Shawkha Dam Hike - RAK')
    expect(row.details).toBe('Historical past hike generated from Wadi Shawkha Dam Hike - RAK.')
  })

  it('renames the archive placeholders when their trail is renamed', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const t = Date.UTC(2026, 10, 22, 1)
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
       VALUES ('trail-wadi', 'organizer', 'Wadi Shawkha Dam Hike - RAK', 'RAK', 8, 320, 240, 'moderate', ?, ?)`,
      t,
      t,
    )
    run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES ('organizer', 'Organizer', 140, ?, ?)`, t, t)
    run(
      db,
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, details, provenance, created_at, updated_at)
       VALUES ('historical-past-2026-11-22', 'trail-wadi', 'organizer', 'Wadi Shawkha Dam Hike - RAK', 'hike', ?, ?, 'generated', ?, ?)`,
      t,
      'Historical past hike generated from Wadi Shawkha Dam Hike - RAK.',
      t,
      t,
    )
    // A real hike keeps the title it was planned under, whatever its trail is called.
    run(
      db,
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, provenance, created_at, updated_at)
       VALUES ('member-hike', 'trail-wadi', 'organizer', 'Sunrise on Wadi Shawkha', 'hike', ?, 'member', ?, ?)`,
      t + DAY,
      t,
      t,
    )

    const app = new Hono<AppContext>()
    app.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      c.set('user', { sub: 'organizer', email: 'organizer@example.com' } as never)
      await next()
    })
    app.route('/api/trails', trails)
    const env = { APP_ORIGIN: 'http://localhost' } as unknown as Env

    const response = await app.request(
      '/api/trails/trail-wadi',
      {
        method: 'PATCH',
        headers: { Origin: 'http://localhost', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Wadi Shawkha Dam Hike - RAK (renamed)' }),
      },
      env,
    )
    expect(response.status).toBe(200)

    const generated = db
      .prepare(`SELECT title, details FROM trips WHERE id = 'historical-past-2026-11-22'`)
      .get() as { title: string; details: string }
    expect(generated.title).toBe('Wadi Shawkha Dam Hike - RAK (renamed)')
    expect(generated.details).toBe('Historical past hike generated from Wadi Shawkha Dam Hike - RAK (renamed).')
    expect((db.prepare(`SELECT title FROM trips WHERE id = 'member-hike'`).get() as { title: string }).title).toBe(
      'Sunrise on Wadi Shawkha',
    )
  })

  it('names a generated placeholder after its trail, not the source hike', async () => {
    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const t = Date.UTC(2026, 10, 20, 3)
    // The trail was renamed after the source hike was planned, so their titles differ.
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
       VALUES ('trail-wadi', 'organizer', 'Wadi Shawkha Dam Hike - RAK (renamed)', 'RAK', 8, 320, 240, 'moderate', ?, ?)`,
      t,
      t,
    )
    run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES ('organizer', 'Organizer', 140, ?, ?)`, t, t)
    run(
      db,
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, meeting_point, pace, capacity, status, timezone, provenance, created_at, updated_at)
       VALUES ('source-hike', 'trail-wadi', 'organizer', 'Wadi Shawkha Dam Hike - RAK', 'hike', ?, ?, 'Dam car park', 'steady', 20, 'open', 'Asia/Dubai', 'member', ?, ?)`,
      t,
      t + 4 * 3_600_000,
      t,
      t,
    )

    const app = new Hono<AppContext>()
    app.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      c.set('user', { sub: 'admin-1', email: 'admin@example.com' } as never)
      await next()
    })
    app.route('/api/trips', trips)
    const env = { ADMIN_EMAILS: 'admin@example.com', APP_ORIGIN: 'http://localhost' } as unknown as Env

    const response = await app.request(
      '/api/trips/generate-historical-past-hikes',
      { method: 'POST', headers: { Origin: 'http://localhost' } },
      env,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { newRecordsCreated: number; sourceTemplate: string }
    expect(body.newRecordsCreated).toBeGreaterThan(0)
    expect(body.sourceTemplate).toBe('Wadi Shawkha Dam Hike - RAK (renamed)')

    const rows = db.prepare(`SELECT title, details FROM trips WHERE provenance = 'generated'`).all() as {
      title: string
      details: string
    }[]
    expect(rows).toHaveLength(body.newRecordsCreated)
    expect([...new Set(rows.map((row) => row.title))]).toEqual(['Wadi Shawkha Dam Hike - RAK (renamed)'])
    expect(rows.every((row) => row.details === 'Historical past hike generated from Wadi Shawkha Dam Hike - RAK (renamed).')).toBe(
      true,
    )
  })
})
