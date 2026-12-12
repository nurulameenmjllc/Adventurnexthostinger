import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import { background, tripsApp } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = { APP_ORIGIN: 'http://localhost' } as never
const DAY = 86_400_000

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  db.exec(`
    INSERT INTO hikers (sub, name, hue, email, created_at, updated_at) VALUES
      ('organizer', 'Layla', 200, 'layla@example.com', ${now}, ${now}),
      ('driver', 'Omar', 30, 'omar@example.com', ${now}, ${now}),
      ('rider-one', 'Ravi', 10, 'ravi@example.com', ${now}, ${now}),
      ('rider-two', 'Sam', 20, 'sam@example.com', ${now}, ${now});
    INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
      VALUES ('trail-ride', 'organizer', 'Carpool Trail', 'RAK', 8, 320, 180, 'moderate', ${now}, ${now});
    INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, created_at, updated_at)
      VALUES ('ride-trip', 'trail-ride', 'organizer', 'Carpool Hike', 'hike', ${now + DAY}, ${now + DAY + 3_600_000}, 6, 'steady', 'open', 'Asia/Dubai', ${now}, ${now});
    INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES
      ('ride-trip:driver', 'ride-trip', 'driver', 'accepted', 1),
      ('ride-trip:rider-one', 'ride-trip', 'rider-one', 'accepted', 2),
      ('ride-trip:rider-two', 'ride-trip', 'rider-two', 'accepted', 3);
  `)
})

function request(sub: string, path: string, method: string, body?: unknown) {
  const bg = background()
  return tripsApp(db, { sub, email: `${sub}@example.com` }).request(
    `/api/trips/ride-trip${path}`,
    body === undefined
      ? { method }
      : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    ENV,
    bg.executionCtx,
  )
}

const notificationsFor = (sub: string) =>
  db.prepare(`SELECT type, title, link FROM notifications WHERE recipient_sub = ? ORDER BY created_at ASC, rowid ASC`).all(sub) as {
    type: string
    title: string
    link: string | null
  }[]

async function offers() {
  const response = await request('organizer', '/ride-offers', 'GET')
  expect(response.status).toBe(200)
  return (await response.json()) as { offers: { sub: string; offerRide: string | null; seats: number; needRide: number; pickup: string | null; driverSub: string | null }[] }
}

const assign = (riderSub: string, driverSub: string | null, as = 'organizer') =>
  request(as, '/ride-assignment', 'PATCH', { riderSub, driverSub })

describe('carpool seats and driver assignments', () => {
  it('stores the driver seats and both pickup points', async () => {
    expect((await request('driver', '/ride-offer', 'POST', { offer_ride: 'Downtown Dubai', seats: 3 })).status).toBe(200)
    expect((await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })).status).toBe(200)

    const rows = (await offers()).offers
    expect(rows.find((row) => row.sub === 'driver')).toMatchObject({
      offerRide: 'Downtown Dubai',
      seats: 3,
      needRide: 0,
    })
    expect(rows.find((row) => row.sub === 'rider-one')).toMatchObject({
      seats: 0,
      needRide: 1,
      pickup: 'Al Mamzar',
      driverSub: null,
    })
  })

  it('lets the organiser pair riders and enforces the offered seats', async () => {
    await request('driver', '/ride-offer', 'POST', { offer_ride: 'Downtown Dubai', seats: 2 })
    await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })
    await request('rider-two', '/ride-offer', 'POST', { need_ride: 2, pickup: 'Deira' })

    expect((await assign('rider-one', 'driver')).status).toBe(200)
    // One seat is left, so the two-seat rider does not fit.
    const refused = await assign('rider-two', 'driver')
    expect(refused.status).toBe(409)
    expect((await refused.json()) as { error: string }).toMatchObject({ error: 'seats_full' })

    expect((await assign('rider-one', null)).status).toBe(200)
    expect((await assign('rider-two', 'driver')).status).toBe(200)

    const rows = (await offers()).offers
    expect(rows.find((row) => row.sub === 'rider-one')?.driverSub).toBeNull()
    expect(rows.find((row) => row.sub === 'rider-two')?.driverSub).toBe('driver')
  })

  it('keeps assignment to the organiser and protects an occupied car', async () => {
    await request('driver', '/ride-offer', 'POST', { offer_ride: 'Downtown Dubai', seats: 2 })
    await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })
    expect((await assign('rider-one', 'driver')).status).toBe(200)

    expect((await assign('rider-one', 'driver', 'rider-two')).status).toBe(403)

    const shrink = await request('driver', '/ride-offer', 'POST', { offer_ride: 'Downtown Dubai', seats: 0 })
    expect(shrink.status).toBe(409)
    expect((await shrink.json()) as { error: string }).toMatchObject({ error: 'seats_in_use' })
  })

  it('frees a rider seat when the organiser cancels their place', async () => {
    await request('driver', '/ride-offer', 'POST', { offer_ride: 'Downtown Dubai', seats: 2 })
    await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })
    expect((await assign('rider-one', 'driver')).status).toBe(200)

    const cancel = await request('organizer', '/attendees/rider-one', 'PATCH', { status: 'cancelled' })
    expect(cancel.status).toBe(200)

    const rows = (await offers()).offers
    expect(rows.find((row) => row.sub === 'rider-one')).toBeUndefined()
  })

  it('frees riders when their driver loses the place', async () => {
    await request('driver', '/ride-offer', 'POST', { offer_ride: 'Downtown Dubai', seats: 2 })
    await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })
    expect((await assign('rider-one', 'driver')).status).toBe(200)

    const cancel = await request('organizer', '/attendees/driver', 'PATCH', { status: 'cancelled' })
    expect(cancel.status).toBe(200)

    const rows = (await offers()).offers
    expect(rows.find((row) => row.sub === 'driver')).toBeUndefined()
    expect(rows.find((row) => row.sub === 'rider-one')?.driverSub).toBeNull()
  })

  it('leaves a rider unassigned when the driver withdraws all seats', async () => {
    await request('driver', '/ride-offer', 'POST', { offer_ride: 'Downtown Dubai', seats: 0 })
    await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })
    // A stale assignment left in the data must not block the rider's save.
    db.exec(`UPDATE rsvps SET ride_driver_sub = 'driver' WHERE hiker_sub = 'rider-one'`)

    const save = await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })
    expect(save.status).toBe(200)

    const rows = (await offers()).offers
    expect(rows.find((row) => row.sub === 'rider-one')?.driverSub).toBeNull()
  })

  it('keeps a rider with their driver when they save again', async () => {
    await request('driver', '/ride-offer', 'POST', { offer_ride: 'Downtown Dubai', seats: 3 })
    await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })
    expect((await assign('rider-one', 'driver')).status).toBe(200)

    // Saving the same need again must not drop the assignment.
    expect((await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })).status).toBe(200)

    const rows = (await offers()).offers
    expect(rows.find((row) => row.sub === 'rider-one')?.driverSub).toBe('driver')
  })

  it('tells the rider in the app when the organiser assigns or removes a seat', async () => {
    await request('driver', '/ride-offer', 'POST', { offer_ride: 'Downtown Dubai', seats: 2 })
    await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })

    expect((await assign('rider-one', 'driver')).status).toBe(200)
    expect(notificationsFor('rider-one')).toMatchObject([
      { type: 'ride_assigned', title: 'You have a ride', link: '/schedule/ride-trip' },
    ])

    expect((await assign('rider-one', null)).status).toBe(200)
    expect(notificationsFor('rider-one').map((notice) => notice.type)).toContain('ride_unassigned')
  })

  it('refuses carpool details from someone not going on the hike', async () => {
    await request('organizer', '/attendees/rider-one', 'PATCH', { status: 'cancelled' })
    expect((await offers()).offers.find((row) => row.sub === 'rider-one')).toBeUndefined()
    const save = await request('rider-one', '/ride-offer', 'POST', { need_ride: 1, pickup: 'Al Mamzar' })
    expect(save.status).toBe(403)
    expect((await save.json()) as { error: string }).toMatchObject({ error: 'not_going' })
  })
})
