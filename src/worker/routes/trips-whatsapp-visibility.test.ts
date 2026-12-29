import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext, Env } from '../env'
import { sqliteD1 } from '../test-d1'
import { background, run, tripsApp } from './trips-test-helpers'
import { publicRoutes } from './public'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = {
  APP_ORIGIN: 'http://localhost',
  RESEND_API_KEY: 'test-key',
  ADMIN_EMAILS: 'admin@example.com',
  MASTER_ADMIN_EMAIL: 'master@example.com',
} as never

const TRIP_ID = 'trip-whatsapp-visibility'
const LINK = 'https://chat.whatsapp.com/PrivateInviteOnly'
const TRAIL_ID = 'trail-whatsapp'

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  for (const [sub, name, email] of [
    ['organizer', 'Organizer', 'organizer@example.com'],
    ['accepted-user', 'Accepted User', 'accepted@example.com'],
    ['checkedin-user', 'Checked In User', 'checkedin@example.com'],
    ['pending-user', 'Pending User', 'pending@example.com'],
    ['waiting-user', 'Waiting User', 'waiting@example.com'],
    ['cancelled-user', 'Cancelled User', 'cancelled@example.com'],
    ['rejected-user', 'Rejected User', 'rejected@example.com'],
    ['admin', 'Admin User', 'admin@example.com'],
    ['master', 'Master User', 'master@example.com'],
  ] as const) {
    run(
      db,
      `INSERT INTO hikers (sub, name, hue, email, registration_complete, emergency_name, emergency_phone, created_at, updated_at)
       VALUES (?, ?, 140, ?, 1, 'Contact Person', '+971500000000', ?, ?)`,
      sub,
      name,
      email,
      now,
      now,
    )
  }
  run(
    db,
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
     VALUES (?, 'organizer', 'Visibility Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
    TRAIL_ID,
    now,
    now,
  )
  const meetAt = now + 2 * 86_400_000
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, whatsapp_url, capacity, status, created_at, updated_at)
     VALUES (?, ?, 'organizer', 'Visibility Hike', 'hike', ?, ?, ?, 2, 'open', ?, ?)`,
    TRIP_ID,
    TRAIL_ID,
    meetAt,
    meetAt + 3 * 3_600_000,
    LINK,
    now,
    now,
  )
  for (const [sub, status] of [
    ['accepted-user', 'accepted'],
    ['checkedin-user', 'checked_in'],
    ['pending-user', 'pending'],
    ['waiting-user', 'waiting'],
    ['cancelled-user', 'cancelled'],
    ['rejected-user', 'rejected'],
  ] as const) {
    run(
      db,
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, ?, ?, ?, ?)`,
      `${TRIP_ID}-${sub}`,
      TRIP_ID,
      sub,
      status,
      now,
    )
  }
})

const asUser = (sub: string, email = `${sub}@example.com`) => ({ sub, email })

async function detail(sub: string, email: string) {
  const response = await tripsApp(db, asUser(sub, email)).request(
    `/api/trips/${TRIP_ID}`,
    {},
    ENV,
    background().executionCtx,
  )
  expect(response.status).toBe(200)
  const body = (await response.json()) as { trip: { whatsappUrl: string | null }; myRsvpStatus: string | null }
  return body
}

describe('WhatsApp group link visibility on the authenticated hike API', () => {
  it('returns the link to an accepted participant', async () => {
    const body = await detail('accepted-user', 'accepted@example.com')
    expect(body.myRsvpStatus).toBe('accepted')
    expect(body.trip.whatsappUrl).toBe(LINK)
  })

  it('returns the link to a checked-in participant', async () => {
    const body = await detail('checkedin-user', 'checkedin@example.com')
    expect(body.trip.whatsappUrl).toBe(LINK)
  })

  it.each([
    ['pending-user', 'pending@example.com', 'pending'],
    ['waiting-user', 'waiting@example.com', 'waiting'],
    ['cancelled-user', 'cancelled@example.com', 'cancelled'],
    ['rejected-user', 'rejected@example.com', 'rejected'],
  ])('hides the link from %s', async (sub, email, expected) => {
    const body = await detail(sub, email)
    expect(body.myRsvpStatus).toBe(expected)
    expect(body.trip.whatsappUrl).toBeNull()
  })

  it('shows the link after a waiting-list member is promoted to confirmed', async () => {
    expect((await detail('waiting-user', 'waiting@example.com')).trip.whatsappUrl).toBeNull()
    run(db, `UPDATE rsvps SET status = 'accepted' WHERE trip_id = ? AND hiker_sub = ?`, TRIP_ID, 'waiting-user')
    const body = await detail('waiting-user', 'waiting@example.com')
    expect(body.myRsvpStatus).toBe('accepted')
    expect(body.trip.whatsappUrl).toBe(LINK)
  })

  it('hides the link immediately when a confirmed participant cancels', async () => {
    expect((await detail('accepted-user', 'accepted@example.com')).trip.whatsappUrl).toBe(LINK)
    run(db, `UPDATE rsvps SET status = 'cancelled' WHERE trip_id = ? AND hiker_sub = ?`, TRIP_ID, 'accepted-user')
    const body = await detail('accepted-user', 'accepted@example.com')
    expect(body.myRsvpStatus).toBe('cancelled')
    expect(body.trip.whatsappUrl).toBeNull()
  })

  it('hides the link from a member who never joined', async () => {
    const body = await detail('organizer', 'organizer@example.com')
    expect(body.myRsvpStatus).toBeNull()
    expect(body.trip.whatsappUrl).toBeNull()
  })

  it('hides the link from an Admin without a confirmed place', async () => {
    const body = await detail('admin', 'admin@example.com')
    expect(body.trip.whatsappUrl).toBeNull()
  })

  it('hides the link from a Master Admin without a confirmed place', async () => {
    const body = await detail('master', 'master@example.com')
    expect(body.trip.whatsappUrl).toBeNull()
  })

  it('returns no link when the hike has none saved, even for a confirmed participant', async () => {
    run(db, `UPDATE trips SET whatsapp_url = NULL WHERE id = ?`, TRIP_ID)
    const body = await detail('accepted-user', 'accepted@example.com')
    expect(body.trip.whatsappUrl).toBeNull()
  })

  it('hides the link in the trip list for anyone without a confirmed place', async () => {
    const response = await tripsApp(db, asUser('pending-user', 'pending@example.com')).request(
      `/api/trips?scope=upcoming`,
      {},
      ENV,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: { id: string; whatsappUrl: string | null }[] }
    const trip = body.items.find((item) => item.id === TRIP_ID)
    expect(trip?.whatsappUrl).toBeNull()
  })

  it('does not expose the link to a non-logged-in visitor', async () => {
    const app = new Hono<AppContext>()
    app.route('/api/public', publicRoutes)
    const response = await app.request(
      `/api/public/trips/${TRIP_ID}`,
      {},
      { DB: sqliteD1(db) } as unknown as Env,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { trip: { whatsappUrl: string | null } }
    expect(body.trip.whatsappUrl).toBeNull()
    expect(JSON.stringify(body)).not.toContain('chat.whatsapp.com')
  })
})
