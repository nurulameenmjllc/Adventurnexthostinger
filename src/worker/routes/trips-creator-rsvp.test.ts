import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { background, run, tripsApp } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key' } as never
const ORGANIZER = { sub: 'organizer', email: 'organizer@example.com' }
const OTHER_HIKER = { sub: 'hiker1', email: 'hiker1@example.com' }
const TRAIL_ID = 'trail-creator-rsvp'

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  run(
    db,
    `INSERT INTO hikers (sub, name, hue, email, created_at, updated_at) VALUES (?, ?, 140, ?, ?, ?)`,
    ORGANIZER.sub,
    'Organizer',
    ORGANIZER.email,
    now,
    now,
  )
  run(
    db,
    `INSERT INTO hikers (sub, name, hue, email, created_at, updated_at) VALUES (?, ?, 140, ?, ?, ?)`,
    OTHER_HIKER.sub,
    'Hiker One',
    OTHER_HIKER.email,
    now,
    now,
  )
  run(
    db,
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
     VALUES (?, ?, 'RSVP Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
    TRAIL_ID,
    ORGANIZER.sub,
    now,
    now,
  )
})

afterEach(() => {
  db.close()
})

function hike(id: string, meetAt = Date.now() + 7 * DAY_MS) {
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'hike', ?, ?, 'open', ?, ?)`,
    id,
    TRAIL_ID,
    ORGANIZER.sub,
    `Hike ${id}`,
    meetAt,
    meetAt + 4 * 3_600_000,
    meetAt,
    meetAt,
  )
}

const sourceOf = (tripId: string, sub: string) => {
  const row = db
    .prepare(`SELECT source FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .get(tripId, sub) as { source: string } | undefined
  return row?.source
}

const statusOf = (tripId: string, sub: string) => {
  const row = db
    .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .get(tripId, sub) as { status: string } | undefined
  return row?.status
}

const countOf = (tripId: string, sub: string) => {
  const row = db
    .prepare(`SELECT COUNT(*) as c FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .get(tripId, sub) as { c: number }
  return row.c
}

describe('POST /api/trips/:id/creator-rsvp', () => {
  it('creates a creator RSVP with source creator_attendance', async () => {
    hike('h1')
    const bg = background()
    const response = await tripsApp(db, ORGANIZER).request(
      '/api/trips/h1/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) },
      ENV,
      bg.executionCtx,
    )
    expect(response.status).toBe(200)
    expect(statusOf('h1', ORGANIZER.sub)).toBe('accepted')
    expect(sourceOf('h1', ORGANIZER.sub)).toBe('creator_attendance')
  })

  it('repeated Yes does not create duplicates', async () => {
    hike('h2')
    const bg = background()
    await tripsApp(db, ORGANIZER).request(
      '/api/trips/h2/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) },
      ENV,
      bg.executionCtx,
    )
    await tripsApp(db, ORGANIZER).request(
      '/api/trips/h2/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) },
      ENV,
      bg.executionCtx,
    )
    expect(countOf('h2', ORGANIZER.sub)).toBe(1)
  })

  it('preserves existing RSVP with source self', async () => {
    hike('h3')
    // Simulate an existing RSVP with source 'self'
    run(
      db,
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at, source) VALUES (?, ?, ?, 'accepted', ?, 'self')`,
      'h3:self',
      'h3',
      ORGANIZER.sub,
      Date.now(),
    )
    const bg = background()
    const response = await tripsApp(db, ORGANIZER).request(
      '/api/trips/h3/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) },
      ENV,
      bg.executionCtx,
    )
    expect(response.status).toBe(200)
    // Source should remain 'self', not be overwritten
    expect(sourceOf('h3', ORGANIZER.sub)).toBe('self')
    expect(statusOf('h3', ORGANIZER.sub)).toBe('accepted')
  })

  it('Yes-to-No cancels only creator_attendance RSVP', async () => {
    hike('h4')
    // Create a creator RSVP first
    const bg1 = background()
    await tripsApp(db, ORGANIZER).request(
      '/api/trips/h4/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) },
      ENV,
      bg1.executionCtx,
    )
    expect(statusOf('h4', ORGANIZER.sub)).toBe('accepted')

    // Now cancel
    const bg2 = background()
    const response = await tripsApp(db, ORGANIZER).request(
      '/api/trips/h4/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'cancelled' }) },
      ENV,
      bg2.executionCtx,
    )
    expect(response.status).toBe(200)
    expect(statusOf('h4', ORGANIZER.sub)).toBe('cancelled')
  })

  it('does not cancel RSVP with source self', async () => {
    hike('h5')
    // Simulate an existing RSVP with source 'self'
    run(
      db,
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at, source) VALUES (?, ?, ?, 'accepted', ?, 'self')`,
      'h5:self',
      'h5',
      ORGANIZER.sub,
      Date.now(),
    )
    const bg = background()
    const response = await tripsApp(db, ORGANIZER).request(
      '/api/trips/h5/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'cancelled' }) },
      ENV,
      bg.executionCtx,
    )
    // Should return 404 since no creator_attendance RSVP exists
    expect(response.status).toBe(404)
    // Status should remain 'accepted' (not cancelled)
    expect(statusOf('h5', ORGANIZER.sub)).toBe('accepted')
    expect(sourceOf('h5', ORGANIZER.sub)).toBe('self')
  })

  it('rejects non-creator users', async () => {
    hike('h6')
    const bg = background()
    const response = await tripsApp(db, OTHER_HIKER).request(
      '/api/trips/h6/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) },
      ENV,
      bg.executionCtx,
    )
    expect(response.status).toBe(403)
    // No RSVP should be created
    expect(countOf('h6', OTHER_HIKER.sub)).toBe(0)
  })

  it('returns 404 for non-existent trip', async () => {
    const bg = background()
    const response = await tripsApp(db, ORGANIZER).request(
      '/api/trips/nonexistent/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) },
      ENV,
      bg.executionCtx,
    )
    expect(response.status).toBe(404)
  })

  it('rejects cancelled hikes', async () => {
    hike('h7')
    run(db, `UPDATE trips SET status = 'cancelled' WHERE id = ?`, 'h7')
    const bg = background()
    const response = await tripsApp(db, ORGANIZER).request(
      '/api/trips/h7/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) },
      ENV,
      bg.executionCtx,
    )
    expect(response.status).toBe(409)
  })
})
