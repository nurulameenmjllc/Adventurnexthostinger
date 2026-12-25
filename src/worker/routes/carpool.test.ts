import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import { Hono } from 'hono'
import { carpool } from './carpool'

vi.mock('../auth', () => ({
  currentUser: vi.fn(),
}))

import { currentUser } from '../auth'

const ENV_BASE = {
  APP_ORIGIN: 'http://localhost',
  DEV_SIGN_IN: 'off',
  ADMIN_EMAILS: 'admin@test.com',
  MASTER_ADMIN_EMAIL: 'master@test.com',
} as Record<string, unknown>

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  db.exec(`
    INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES
      ('member', 'Mia', 10, 'member@example.com', 1, ${now}, ${now}),
      ('admin', 'Ada', 20, 'admin@test.com', 1, ${now}, ${now}),
      ('master', 'Max', 30, 'master@test.com', 1, ${now}, ${now}),
      ('other', 'Omar', 40, 'other@example.com', 1, ${now}, ${now});
    INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
      VALUES ('trail-1', 'member', 'Test Trail', 'RAK', 5, 200, 120, 'moderate', ${now}, ${now});
    INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, capacity, pace, status, timezone, created_at, updated_at)
      VALUES ('trip-1', 'trail-1', 'member', 'Test Hike', 'hike', ${now + 86400000}, 6, 'steady', 'open', 'Asia/Dubai', ${now}, ${now});
  `)
  db.prepare(`INSERT INTO site_settings (key, value, updated_at) VALUES ('showCarpool', '1', ?)`).run(Date.now())
  vi.mocked(currentUser).mockReset()
})

function appFor(user: { sub: string; email: string } | null) {
  const d1 = sqliteD1(db)
  const hono = new Hono()
  // replicate carpool middleware chain but inject db+user
  hono.use('*', async (c: any, next: any) => {
    c.set('db', d1)
    if (user) c.set('user', user as never)
    await next()
  })
  // carpool router applies its own guards; but requireRegisteredMember calls currentUser.
  // We mock currentUser to return the user (or null).
  hono.route('/api/carpool', carpool)
  return hono
}

function env() {
  return { ...ENV_BASE, DB: sqliteD1(db) } as never
}

async function req(
  user: { sub: string; email: string } | null,
  method: string,
  path: string,
  body?: unknown,
) {
  vi.mocked(currentUser).mockResolvedValue(user as never)
  const app = appFor(user)
  const init: RequestInit =
    body === undefined
      ? { method }
      : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
  return app.request(`/api/carpool${path}`, init, env())
}

describe('carpool route-level', () => {
  it('creates a ride offer with hike association and fuel contribution', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'POST', '/offers', {
      tripId: 'trip-1',
      startLocation: 'Downtown Dubai',
      pickupLocation: 'Metro',
      meetingPoint: 'Trailhead',
      seats: 3,
      direction: 'both',
      fuelContribution: true,
      suggestedFuelAmount: 25.5,
      note: 'hello',
    })
    expect(res.status).toBe(200)
    const json = (await res.json()) as { ok: boolean; id: string }
    expect(json.ok).toBe(true)

    const row = db
      .prepare(`SELECT trip_id, driver_sub, start_location, pickup_location, meeting_point, seats, direction, fuel_contribution, suggested_fuel_amount, note, status FROM trip_ride_offers WHERE id = ?`)
      .get(json.id) as Record<string, unknown>
    expect(row.trip_id).toBe('trip-1')
    expect(row.driver_sub).toBe('member')
    expect(row.start_location).toBe('Downtown Dubai')
    expect(row.pickup_location).toBe('Metro')
    expect(row.meeting_point).toBe('Trailhead')
    expect(row.seats).toBe(3)
    expect(row.direction).toBe('both')
    expect(row.fuel_contribution).toBe(1)
    expect(row.suggested_fuel_amount).toBe(25.5)
    expect(row.note).toBe('hello')
    expect(row.status).toBe('active')
  })

  it('rejects offer with missing tripId', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'POST', '/offers', {
      startLocation: 'X',
      seats: 1,
    })
    expect(res.status).toBe(400)
  })

  it('rejects offer with missing startLocation', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'POST', '/offers', {
      tripId: 'trip-1',
      seats: 1,
    })
    expect(res.status).toBe(400)
  })

  it('rejects offer with invalid seats', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'POST', '/offers', {
      tripId: 'trip-1',
      startLocation: 'X',
      seats: 0,
    })
    expect(res.status).toBe(400)
  })

  it('rejects offer for unknown hike', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'POST', '/offers', {
      tripId: 'nope',
      startLocation: 'X',
      seats: 1,
    })
    expect(res.status).toBe(404)
  })

  it('stores fuel contribution NO (default 0, null amount)', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'POST', '/offers', {
      tripId: 'trip-1',
      startLocation: 'X',
      seats: 1,
      fuelContribution: false,
      suggestedFuelAmount: 10,
    })
    expect(res.status).toBe(200)
    const json = (await res.json()) as { id: string }
    const row = db
      .prepare(`SELECT fuel_contribution, suggested_fuel_amount FROM trip_ride_offers WHERE id = ?`)
      .get(json.id) as Record<string, unknown>
    expect(row.fuel_contribution).toBe(0)
    expect(row.suggested_fuel_amount).toBeNull()
  })

  it('creates a ride request with fuel contribution', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'POST', '/requests', {
      tripId: 'trip-1',
      seats: 2,
      direction: 'going',
      startLocation: 'Deira',
      meetingPoint: 'Trailhead',
      fuelContribution: true,
      proposedFuelAmount: 15,
      note: 'need ride',
    })
    expect(res.status).toBe(200)
    const json = (await res.json()) as { id: string }
    const row = db
      .prepare(`SELECT trip_id, passenger_sub, seats, direction, start_location, meeting_point, fuel_contribution, proposed_fuel_amount, note, status FROM trip_ride_requests WHERE id = ?`)
      .get(json.id) as Record<string, unknown>
    expect(row.trip_id).toBe('trip-1')
    expect(row.passenger_sub).toBe('member')
    expect(row.seats).toBe(2)
    expect(row.direction).toBe('going')
    expect(row.start_location).toBe('Deira')
    expect(row.meeting_point).toBe('Trailhead')
    expect(row.fuel_contribution).toBe(1)
    expect(row.proposed_fuel_amount).toBe(15)
    expect(row.note).toBe('need ride')
    expect(row.status).toBe('pending')
  })

  it('rejects request with invalid seats', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'POST', '/requests', {
      tripId: 'trip-1',
      seats: 0,
    })
    expect(res.status).toBe(400)
  })

  it('rejects request with missing tripId', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'POST', '/requests', {
      seats: 1,
    })
    expect(res.status).toBe(400)
  })

  it('lists only my ride offers', async () => {
    // seed two offers by different users
    const now = Date.now()
    db.prepare(
      `INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).run('o1', 'trip-1', 'member', 'Loc A', 2, now, now)
    db.prepare(
      `INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).run('o2', 'trip-1', 'other', 'Loc B', 1, now, now)

    const res = await req({ sub: 'member', email: 'member@example.com' }, 'GET', '/offers/mine')
    expect(res.status).toBe(200)
    const json = (await res.json()) as { offers: { id: string; tripId: string }[] }
    expect(json.offers.length).toBe(1)
    expect(json.offers[0].id).toBe('o1')
    expect(json.offers[0].tripId).toBe('trip-1')
  })

  it('lists only my ride requests', async () => {
    const now = Date.now()
    db.prepare(
      `INSERT INTO trip_ride_requests (id, trip_id, passenger_sub, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    ).run('r1', 'trip-1', 'member', 1, now, now)
    db.prepare(
      `INSERT INTO trip_ride_requests (id, trip_id, passenger_sub, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    ).run('r2', 'trip-1', 'other', 2, now, now)

    const res = await req({ sub: 'member', email: 'member@example.com' }, 'GET', '/requests/mine')
    expect(res.status).toBe(200)
    const json = (await res.json()) as { requests: { id: string }[] }
    expect(json.requests.length).toBe(1)
    expect(json.requests[0].id).toBe('r1')
  })

  it('cancels my own offer', async () => {
    const now = Date.now()
    db.prepare(
      `INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).run('o1', 'trip-1', 'member', 'Loc', 1, now, now)

    const res = await req({ sub: 'member', email: 'member@example.com' }, 'PATCH', '/offers/o1/cancel', {})
    expect(res.status).toBe(200)
    const row = db.prepare(`SELECT status FROM trip_ride_offers WHERE id = ?`).get('o1') as { status: string }
    expect(row.status).toBe('cancelled')
  })

  it('forbids cancelling another member offer', async () => {
    const now = Date.now()
    db.prepare(
      `INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`,
    ).run('o1', 'trip-1', 'other', 'Loc', 1, now, now)

    const res = await req({ sub: 'member', email: 'member@example.com' }, 'PATCH', '/offers/o1/cancel', {})
    expect(res.status).toBe(403)
  })

  it('cancels my own request', async () => {
    const now = Date.now()
    db.prepare(
      `INSERT INTO trip_ride_requests (id, trip_id, passenger_sub, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    ).run('r1', 'trip-1', 'member', 1, now, now)

    const res = await req({ sub: 'member', email: 'member@example.com' }, 'PATCH', '/requests/r1/cancel', {})
    expect(res.status).toBe(200)
    const row = db.prepare(`SELECT status FROM trip_ride_requests WHERE id = ?`).get('r1') as { status: string }
    expect(row.status).toBe('cancelled')
  })

  it('forbids cancelling another member request', async () => {
    const now = Date.now()
    db.prepare(
      `INSERT INTO trip_ride_requests (id, trip_id, passenger_sub, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
    ).run('r1', 'trip-1', 'other', 1, now, now)

    const res = await req({ sub: 'member', email: 'member@example.com' }, 'PATCH', '/requests/r1/cancel', {})
    expect(res.status).toBe(403)
  })

  it('returns 404 for cancelling unknown offer', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'PATCH', '/offers/nope/cancel', {})
    expect(res.status).toBe(404)
  })

  it('returns 404 for cancelling unknown request', async () => {
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'PATCH', '/requests/nope/cancel', {})
    expect(res.status).toBe(404)
  })

  it('returns 401 for unauthenticated access', async () => {
    const res = await req(null, 'GET', '/offers/mine')
    expect(res.status).toBe(401)
  })

  it('returns 403 for ordinary member when unpublished', async () => {
    db.prepare(`UPDATE site_settings SET value = '0' WHERE key = 'showCarpool'`).run()
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'GET', '/offers/mine')
    expect(res.status).toBe(403)
  })

  it('allows admin when unpublished', async () => {
    db.prepare(`UPDATE site_settings SET value = '0' WHERE key = 'showCarpool'`).run()
    const res = await req({ sub: 'admin', email: 'admin@test.com' }, 'GET', '/offers/mine')
    expect(res.status).toBe(200)
  })

  it('allows master admin when unpublished', async () => {
    db.prepare(`UPDATE site_settings SET value = '0' WHERE key = 'showCarpool'`).run()
    const res = await req({ sub: 'master', email: 'master@test.com' }, 'GET', '/requests/mine')
    expect(res.status).toBe(200)
  })

  it('returns 409 when cancelling already-cancelled offer', async () => {
    const now = Date.now()
    db.prepare(
      `INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'cancelled', ?, ?)`,
    ).run('o1', 'trip-1', 'member', 'Loc', 1, now, now)
    const res = await req({ sub: 'member', email: 'member@example.com' }, 'PATCH', '/offers/o1/cancel', {})
    expect(res.status).toBe(409)
  })

  // Phase 3C cancellation tests
  it('cancels an accepted request and releases reserved seats', async () => {
    const now = Date.now()
    db.prepare(`INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, seats, reserved_seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run('oA', 'trip-1', 'member', 'Loc', 3, 0, now, now)
    db.prepare(`INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`).run('rA', 'trip-1', '', 'other', 2, now, now)
    const acceptRes = await req({ sub: 'member', email: 'admin@test.com' }, 'PATCH', '/requests/rA/accept', { offerId: 'oA' })
    expect(acceptRes.status).toBe(200)
    const before = db.prepare(`SELECT reserved_seats FROM trip_ride_offers WHERE id = ?`).get('oA') as { reserved_seats: number }
    expect(before.reserved_seats).toBe(2)
    const cancelRes = await req({ sub: 'other', email: 'other@example.com' }, 'PATCH', '/requests/rA/cancel', {})
    expect(cancelRes.status).toBe(200)
    const after = db.prepare(`SELECT reserved_seats FROM trip_ride_offers WHERE id = ?`).get('oA') as { reserved_seats: number }
    expect(after.reserved_seats).toBe(0)
    const row = db.prepare(`SELECT status FROM trip_ride_requests WHERE id = ?`).get('rA') as { status: string }
    expect(row.status).toBe('cancelled')
  })

  it('cancels a pending request without changing reserved seats', async () => {
    const now = Date.now()
    db.prepare(`INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, seats, reserved_seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run('oB', 'trip-1', 'member', 'Loc', 3, 2, now, now)
    db.prepare(`INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`).run('rB', 'trip-1', '', 'other', 1, now, now)
    const cancelRes = await req({ sub: 'other', email: 'other@example.com' }, 'PATCH', '/requests/rB/cancel', {})
    expect(cancelRes.status).toBe(200)
    const after = db.prepare(`SELECT reserved_seats FROM trip_ride_offers WHERE id = ?`).get('oB') as { reserved_seats: number }
    expect(after.reserved_seats).toBe(2)
    const row = db.prepare(`SELECT status FROM trip_ride_requests WHERE id = ?`).get('rB') as { status: string }
    expect(row.status).toBe('cancelled')
  })

  it('returns 409 on repeated cancellation without double-decrementing', async () => {
    const now = Date.now()
    db.prepare(`INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, seats, reserved_seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run('oC', 'trip-1', 'member', 'Loc', 3, 2, now, now)
    db.prepare(`INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'accepted', ?, ?)`).run('rC', 'trip-1', 'oC', 'other', 2, now, now)
    const first = await req({ sub: 'other', email: 'other@example.com' }, 'PATCH', '/requests/rC/cancel', {})
    expect(first.status).toBe(200)
    const afterFirst = db.prepare(`SELECT reserved_seats FROM trip_ride_offers WHERE id = ?`).get('oC') as { reserved_seats: number }
    expect(afterFirst.reserved_seats).toBe(0)
    const second = await req({ sub: 'other', email: 'other@example.com' }, 'PATCH', '/requests/rC/cancel', {})
    expect(second.status).toBe(409)
    const afterSecond = db.prepare(`SELECT reserved_seats FROM trip_ride_offers WHERE id = ?`).get('oC') as { reserved_seats: number }
    expect(afterSecond.reserved_seats).toBe(0)
  })

  it('second cancellation after first returns 409 and does not release seats again', async () => {
    const now = Date.now()
    db.prepare(`INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, seats, reserved_seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`).run('oE', 'trip-1', 'member', 'Loc', 3, 2, now, now)
    db.prepare(`INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, seats, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'accepted', ?, ?)`).run('rE', 'trip-1', 'oE', 'other', 2, now, now)
    const first = await req({ sub: 'other', email: 'other@example.com' }, 'PATCH', '/requests/rE/cancel', {})
    expect(first.status).toBe(200)
    const afterFirst = db.prepare(`SELECT reserved_seats FROM trip_ride_offers WHERE id = ?`).get('oE') as { reserved_seats: number }
    expect(afterFirst.reserved_seats).toBe(0)
    const second = await req({ sub: 'other', email: 'other@example.com' }, 'PATCH', '/requests/rE/cancel', {})
    expect(second.status).toBe(409)
    const afterSecond = db.prepare(`SELECT reserved_seats FROM trip_ride_offers WHERE id = ?`).get('oE') as { reserved_seats: number }
    expect(afterSecond.reserved_seats).toBe(0)
  })
})
