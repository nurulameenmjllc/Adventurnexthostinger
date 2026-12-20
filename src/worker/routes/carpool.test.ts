import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { background, run } from './trips-test-helpers'
import { carpoolRoutes } from './carpool'
import type { AppContext } from '../env'
import type { CarpoolBoard } from '../../shared/carpool'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = { APP_ORIGIN: 'http://localhost' } as never

let db: DatabaseSync

function appFor(user: { sub: string; email: string }) {
  const d1 = sqliteD1(db)
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', d1)
    c.set('user', user as never)
    await next()
  })
  hono.route('/api/carpool', carpoolRoutes)
  return hono
}

function request(sub: string, path: string, method: string, body?: unknown) {
  const bg = background()
  return appFor({ sub, email: `${sub}@example.com` }).request(
    `/api/carpool/hikes/hike-1${path}`,
    body === undefined
      ? { method }
      : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    ENV,
    bg.executionCtx,
  )
}

async function board(sub = 'organiser') {
  const response = await request(sub, '', 'GET')
  expect(response.status).toBe(200)
  return (await response.json()) as CarpoolBoard
}

const offerBody = (over: Record<string, unknown> = {}) => ({
  startLocation: 'Sharjah',
  meetingPoint: 'Al Majaz Park',
  seats: 3,
  departureAt: 3,
  vehicleMake: 'Toyota',
  vehicleModel: 'Land Cruiser',
  vehicleColour: 'White',
  stops: [{ name: 'Al Mamzar', pickupAt: 3 }],
  ...over,
})

const notificationsFor = (sub: string) =>
  db.prepare(`SELECT type, title FROM notifications WHERE recipient_sub = ? ORDER BY rowid ASC`).all(sub) as { type: string; title: string }[]

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  db.exec(`
    INSERT INTO hikers (sub, name, hue, email, created_at, updated_at) VALUES
      ('organiser', 'Layla', 200, 'layla@example.com', ${now}, ${now}),
      ('driver', 'Ahmed', 30, 'ahmed@example.com', ${now}, ${now}),
      ('rider-one', 'Ravi', 10, 'ravi@example.com', ${now}, ${now}),
      ('rider-two', 'Sam', 20, 'sam@example.com', ${now}, ${now}),
      ('parent', 'Nadia', 60, 'nadia@example.com', ${now}, ${now}),
      ('junior', 'Yusuf', 80, 'yusuf@example.com', ${now}, ${now}),
      ('stranger', 'Zed', 90, 'zed@example.com', ${now}, ${now});
    INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
      VALUES ('trail-1', 'organiser', 'Carpool Trail', 'SHJ', 8, 320, 180, 'moderate', ${now}, ${now});
    INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, meeting_point, created_at, updated_at)
      VALUES ('hike-1', 'trail-1', 'organiser', 'Friday Hike', 'hike', ${now + DAY_MS}, ${now + DAY_MS + 3_600_000}, 20, 'steady', 'open', 'Asia/Dubai', 'Al Majaz Park', ${now}, ${now});
    INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES
      ('hike-1:driver', 'hike-1', 'driver', 'accepted', 1),
      ('hike-1:rider-one', 'hike-1', 'rider-one', 'accepted', 2),
      ('hike-1:rider-two', 'hike-1', 'rider-two', 'accepted', 3),
      ('hike-1:parent', 'hike-1', 'parent', 'accepted', 4),
      ('hike-1:junior', 'hike-1', 'junior', 'accepted', 5),
      ('hike-1:stranger', 'hike-1', 'stranger', 'accepted', 6);
    UPDATE hikers SET date_of_birth = '2014-05-01', parent_sub = 'parent' WHERE sub = 'junior';
  `)
})

describe('smart carpooling', () => {
  it('lets a driver offer a ride with stops and shows it on the board', async () => {
    const response = await request('driver', '/offers', 'POST', offerBody())
    expect(response.status).toBe(200)
    const data = await board()
    const offer = data.offers.find((entry) => entry.driverSub === 'driver')
    expect(offer).toMatchObject({
      startLocation: 'Sharjah',
      meetingPoint: 'Al Majaz Park',
      seatsOffered: 3,
      seatsConfirmed: 0,
      seatsAvailable: 3,
      vehicle: 'Toyota Land Cruiser White',
      status: 'active',
    })
    expect(offer?.stops).toMatchObject([{ name: 'Al Mamzar' }])
    // The old carpool fields stay in step for every other screen.
    const rsvp = db.prepare(`SELECT offer_ride, ride_seats FROM rsvps WHERE hiker_sub = 'driver'`).get() as { offer_ride: string; ride_seats: number }
    expect(rsvp).toMatchObject({ offer_ride: 'Sharjah', ride_seats: 3 })
    expect(notificationsFor('organiser').map((notice) => notice.type)).toContain('carpool_offer')
  })

  it('keeps a request pending until the driver accepts, then counts the seat', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 3 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    expect((await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1, pickup: 'Al Mamzar' })).status).toBe(201)

    let data = await board()
    let entry = data.offers.find((row) => row.driverSub === 'driver')!
    expect(entry).toMatchObject({ seatsConfirmed: 0, seatsPending: 1, seatsAvailable: 3 })
    expect(data.myRequest).toBeNull()
    expect(data.offers.find((row) => row.driverSub === 'driver')!.pending[0].name).toBe('Ravi')

    const requestId = entry.pending[0].requestId!
    expect((await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })).status).toBe(200)
    data = await board()
    entry = data.offers.find((row) => row.driverSub === 'driver')!
    expect(entry).toMatchObject({ seatsConfirmed: 1, seatsPending: 0, seatsAvailable: 2 })
    expect(entry.passengers[0]).toMatchObject({ name: 'Ravi', pickup: 'Al Mamzar', status: 'confirmed' })
  })

  it('prevents two people taking the last seat', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 1 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    const first = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    expect((await request('driver', `/requests/${first}/decide`, 'POST', { decision: 'accept' })).status).toBe(200)

    // The second member sees a full car and joins the waitlist instead.
    const second = await request('rider-two', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    expect(second.status).toBe(201)
    expect(((await second.json()) as { status: string }).status).toBe('waitlisted')
    const data = await board()
    expect(data.offers.find((row) => row.driverSub === 'driver')!.seatsConfirmed).toBe(1)
    expect(data.waitlist.map((row) => row.sub)).toEqual(['rider-two'])

    // A direct organiser move onto the full car is refused.
    const moved = await request('organiser', '/assign', 'PATCH', { passengerSub: 'rider-two', offerId: offer.id })
    expect(moved.status).toBe(409)
    expect(((await moved.json()) as { error: string }).error).toBe('seats_full')
  })

  it('refuses a request past the offered seats when the waitlist is closed', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 1 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    await request('driver', `/requests/${(await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId}/decide`, 'POST', { decision: 'accept' })
    await request('organiser', '/settings', 'PATCH', { allowWaitlist: false })
    const full = await request('rider-two', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    expect(full.status).toBe(409)
    expect(((await full.json()) as { error: string }).error).toBe('seats_full')
  })

  it('never lets the driver reduce the car below confirmed passengers', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 2 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 2 })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    const shrink = await request('driver', '/offers', 'POST', offerBody({ seats: 1 }))
    expect(shrink.status).toBe(409)
    expect(((await shrink.json()) as { error: string }).error).toBe('seats_in_use')
  })

  it('tells confirmed passengers when the driver changes the plan', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 2 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    await request('driver', '/offers', 'POST', offerBody({ seats: 2, departureAt: 4, meetingPoint: 'Sharjah City Centre' }))
    expect(notificationsFor('rider-one').map((notice) => notice.type)).toContain('carpool_changed')
    // Saving the same details again sends nothing new.
    const before = notificationsFor('rider-one').length
    await request('driver', '/offers', 'POST', offerBody({ seats: 2, departureAt: 4, meetingPoint: 'Sharjah City Centre' }))
    expect(notificationsFor('rider-one').length).toBe(before)
  })

  it('releases the seat and warns the waitlist when a passenger cancels', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 1 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    const firstRequest = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${firstRequest}/decide`, 'POST', { decision: 'accept' })
    await request('rider-two', '/requests', 'POST', { offerId: offer.id, seats: 1 })

    expect((await request('rider-one', `/requests/${firstRequest}`, 'DELETE')).status).toBe(200)
    const data = await board()
    expect(data.offers.find((row) => row.driverSub === 'driver')!.seatsAvailable).toBe(1)
    expect(notificationsFor('driver').map((notice) => notice.type)).toContain('carpool_passenger_cancelled')
    expect(notificationsFor('rider-two').map((notice) => notice.type)).toContain('carpool_confirmed')
  })

  it('cancels a ride with a reason, frees the seats and keeps the hike place', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 2 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    expect((await request('driver', '/offers', 'DELETE', { reason: 'Car broke down' })).status).toBe(200)
    expect((await board()).offers.find((entry) => entry.driverSub === 'driver')).toBeUndefined()
    expect(notificationsFor('rider-one').map((notice) => notice.type)).toContain('carpool_cancelled')
    expect(notificationsFor('organiser').map((notice) => notice.type)).toContain('carpool_driver_cancelled')

    const rsvp = db.prepare(`SELECT status FROM rsvps WHERE trip_id = 'hike-1' AND hiker_sub = 'rider-one'`).get() as { status: string }
    expect(rsvp.status).toBe('accepted')
    const offerRow = db.prepare(`SELECT status, cancel_reason FROM trip_ride_offers WHERE id = ?`).get(offer.id) as { status: string; cancel_reason: string }
    expect(offerRow).toMatchObject({ status: 'cancelled', cancel_reason: 'Car broke down' })
  })

  it('keeps a Junior Hiker out of a car without their parent', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 3 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('junior', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    const juniorRequest = (await board()).offers
      .find((row) => row.driverSub === 'driver')!
      .pending.find((row) => row.sub === 'junior')!.requestId!
    const refused = await request('driver', `/requests/${juniorRequest}/decide`, 'POST', { decision: 'accept' })
    expect(refused.status).toBe(409)
    expect(((await refused.json()) as { error: string }).error).toBe('junior_blocked')

    // With the parent confirmed in the same car the junior may ride.
    await request('parent', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    const parentRequest = (await board()).offers
      .find((row) => row.driverSub === 'driver')!
      .pending.find((row) => row.sub === 'parent')!.requestId!
    await request('driver', `/requests/${parentRequest}/decide`, 'POST', { decision: 'accept' })
    expect((await request('driver', `/requests/${juniorRequest}/decide`, 'POST', { decision: 'accept' })).status).toBe(200)
  })

  it('lets only the driver or organiser answer a request', async () => {
    await request('driver', '/offers', 'POST', offerBody())
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    expect((await request('rider-two', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })).status).toBe(403)
    expect((await request('organiser', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })).status).toBe(200)
  })

  it('moves a passenger between cars with a reason and checks capacity', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 1 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    expect((await request('organiser', '/assign', 'PATCH', { passengerSub: 'rider-one', offerId: offer.id, reason: 'Phone request' })).status).toBe(200)
    expect((await board()).offers.find((row) => row.driverSub === 'driver')!.seatsAvailable).toBe(0)

    const move = await request('organiser', '/assign', 'PATCH', { passengerSub: 'rider-two', offerId: offer.id })
    expect(move.status).toBe(409)
    expect((await request('organiser', '/assign', 'PATCH', { passengerSub: 'rider-one', offerId: '', reason: 'Ride arranged privately' })).status).toBe(200)
    const after = await board()
    expect(after.offers.find((row) => row.driverSub === 'driver')!.passengers).toHaveLength(0)
    expect(after.needsRide.map((row) => row.sub)).toContain('rider-one')
  })

  it('closes carpooling on a cancelled hike but keeps its history', async () => {
    await request('driver', '/offers', 'POST', offerBody())
    run(db, `UPDATE trips SET status = 'cancelled' WHERE id = 'hike-1'`)
    const closed = await request('rider-one', '/requests', 'POST', { offerId: (await board()).offers[0].id, seats: 1 })
    expect(closed.status).toBe(409)
    expect(((await closed.json()) as { error: string }).error).toBe('closed')
    expect((await request('driver', '/offers', 'POST', offerBody())).status).toBe(409)
    // The existing offer is still there.
    expect((await board()).offers).toHaveLength(1)
  })

  it('shows an old rsvps-only offer without a new offer row', async () => {
    run(db, `UPDATE rsvps SET offer_ride = 'Dubai Marina', ride_seats = 2 WHERE hiker_sub = 'driver'`)
    const data = await board()
    const legacy = data.offers.find((entry) => entry.driverSub === 'driver')
    expect(legacy).toMatchObject({ startLocation: 'Dubai Marina', seatsOffered: 2, seatsAvailable: 2 })
    expect(legacy?.id.startsWith('legacy:')).toBe(true)
  })

  it('tells passengers when a pickup stop changes', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 2 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1, pickup: 'Al Mamzar' })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    await request('driver', '/offers', 'POST', offerBody({ seats: 2, stops: [{ name: 'Al Mamzar', pickupAt: 3 }, { name: 'Deira City Centre', pickupAt: 4 }] }))
    expect(notificationsFor('rider-one').map((notice) => notice.type)).toContain('carpool_changed')
  })

  it('puts a passenger on the waitlist when instant booking loses the last seat', async () => {
    await request('organiser', '/settings', 'PATCH', { bookingMode: 'auto' })
    await request('driver', '/offers', 'POST', offerBody({ seats: 1 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    const first = await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    expect(((await first.json()) as { status: string }).status).toBe('confirmed')
    const second = await request('rider-two', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    expect(second.status).toBe(201)
    expect(((await second.json()) as { status: string }).status).toBe('waitlisted')
    const data = await board()
    expect(data.offers.find((row) => row.driverSub === 'driver')!.seatsConfirmed).toBe(1)
    expect(data.offers.find((row) => row.driverSub === 'driver')!.seatsAvailable).toBe(0)
  })

  it('refuses a home address as a meeting point or pickup stop', async () => {
    const home = await request('driver', '/offers', 'POST', offerBody({ meetingPoint: 'Villa 12, Al Barsha' }))
    expect(home.status).toBe(400)
    expect(((await home.json()) as { error: string }).error).toBe('public_place')
    const stop = await request('driver', '/offers', 'POST', offerBody({ stops: [{ name: 'My house' }] }))
    expect(stop.status).toBe(400)
    // A public place still saves.
    expect((await request('driver', '/offers', 'POST', offerBody({ meetingPoint: 'ENOC petrol station, Al Mamzar' }))).status).toBe(200)
  })

  it('shows the organiser who has transport and who does not', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 2 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1, pickup: 'Al Mamzar' })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })
    run(db, `UPDATE rsvps SET need_ride = 1, ride_pickup = 'Deira' WHERE hiker_sub = 'rider-two'`)

    const data = await board()
    expect(data.withTransport).toMatchObject([{ sub: 'rider-one', name: 'Ravi', driverName: 'Ahmed' }])
    expect(data.needsRide).toMatchObject([{ sub: 'rider-two', name: 'Sam' }])
    expect(data.totals).toMatchObject({ seatsConfirmed: 1, seatsAvailable: 1, withoutTransport: 1 })
  })

  it('lets the driver run the ride alone, without the organiser', async () => {
    expect((await request('driver', '/offers', 'POST', offerBody({ seats: 2 }))).status).toBe(200)
    expect((await request('driver', '/offers/pause', 'POST', { paused: true })).status).toBe(200)
    expect((await request('rider-one', '/requests', 'POST', { offerId: (await board()).offers[0].id, seats: 1 })).status).toBe(409)
    expect((await request('driver', '/offers/pause', 'POST', { paused: false })).status).toBe(200)
    expect((await request('rider-one', '/requests', 'POST', { offerId: (await board()).offers[0].id, seats: 1 })).status).toBe(201)
    const requestId = (await board()).offers[0].pending[0].requestId!
    expect((await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })).status).toBe(200)
    expect((await request('driver', '/offers', 'DELETE', { reason: 'Feeling unwell' })).status).toBe(200)
    expect(notificationsFor('organiser').map((notice) => notice.type)).toContain('carpool_driver_cancelled')
  })

  it('keeps ride information to hikers on the hike', async () => {
    run(db, `DELETE FROM rsvps WHERE hiker_sub = 'stranger'`)
    const outside = await board('stranger')
    expect(outside.canOffer).toBe(false)
    expect(outside.canRequest).toBe(false)
    expect((await request('stranger', '/offers', 'POST', offerBody())).status).toBe(403)
    expect((await request('stranger', '/requests', 'POST', { offerId: 'offer-x', seats: 1 })).status).toBe(403)
  })

  it('stores and returns the journey direction on offers and requests', async () => {
    await request('driver', '/offers', 'POST', offerBody({ direction: 'outbound' }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    expect(offer.direction).toBe('outbound')

    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1, direction: 'return' })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    const data = await board()
    // The passenger's request direction is stored on the request row.
    const reqRow = db.prepare(`SELECT direction FROM trip_ride_requests WHERE id = ?`).get(requestId) as { direction: string }
    expect(reqRow.direction).toBe('return')
    // The driver only offers outbound, so the return journey is incomplete.
    expect(data.totals.incompleteReturn).toBe(1)
  })

  it('counts incomplete return when a passenger needs return but the driver only goes outbound', async () => {
    await request('driver', '/offers', 'POST', offerBody({ direction: 'outbound', seats: 2 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1, direction: 'both' })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    const data = await board()
    expect(data.totals.incompleteReturn).toBe(1)
    // A driver offering both ways does not trigger incomplete return.
    await request('driver', '/offers', 'POST', offerBody({ direction: 'both', seats: 2 }))
    const data2 = await board()
    // After re-offering as 'both', the confirmed passenger (direction 'both')
    // now has a driver offering 'both', so incomplete return drops to 0.
    expect(data2.totals.incompleteReturn).toBe(0)
  })

  it('stores and returns the journey direction on offers and requests', async () => {
    await request('driver', '/offers', 'POST', offerBody({ direction: 'outbound' }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    expect(offer.direction).toBe('outbound')

    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1, direction: 'return' })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    const data = await board()
    const reqRow = db.prepare(`SELECT direction FROM trip_ride_requests WHERE id = ?`).get(requestId) as { direction: string }
    expect(reqRow.direction).toBe('return')
    expect(data.totals.incompleteReturn).toBe(1)
  })

  it('counts incomplete return when a passenger needs return but the driver only goes outbound', async () => {
    await request('driver', '/offers', 'POST', offerBody({ direction: 'outbound', seats: 2 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1, direction: 'both' })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    const data = await board()
    expect(data.totals.incompleteReturn).toBe(1)
    await request('driver', '/offers', 'POST', offerBody({ direction: 'both', seats: 2 }))
    const data2 = await board()
    expect(data2.totals.incompleteReturn).toBe(0)
  })

  it('keeps settings and the concern report with the organiser', async () => {
    expect((await request('rider-one', '/settings', 'PATCH', { maxSeats: 2 })).status).toBe(403)
    expect((await request('organiser', '/settings', 'PATCH', { bookingMode: 'auto', maxSeats: 2, allowWaitlist: false })).status).toBe(200)
    const data = await board()
    expect(data.settings).toMatchObject({ bookingMode: 'auto', maxSeats: 2, allowWaitlist: false })

    expect((await request('rider-one', '/concern', 'POST', { message: 'Driver asked for money.' })).status).toBe(200)
    const notice = notificationsFor('organiser').find((entry) => entry.type === 'carpool_concern')
    expect(notice?.title).toBe('Carpool concern reported')
  })

  it('stores and returns the journey direction on offers and requests', async () => {
    await request('driver', '/offers', 'POST', offerBody({ direction: 'outbound' }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    expect(offer.direction).toBe('outbound')

    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1, direction: 'return' })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    const data = await board()
    const reqRow = db.prepare(`SELECT direction FROM trip_ride_requests WHERE id = ?`).get(requestId) as { direction: string }
    expect(reqRow.direction).toBe('return')
    expect(data.totals.incompleteReturn).toBe(1)
  })

  it('counts incomplete return when passenger needs return but driver only goes outbound', async () => {
    await request('driver', '/offers', 'POST', offerBody({ direction: 'outbound', seats: 2 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1, direction: 'both' })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    const data = await board()
    expect(data.totals.incompleteReturn).toBe(1)
    await request('driver', '/offers', 'POST', offerBody({ direction: 'both', seats: 2 }))
    const data2 = await board()
    expect(data2.totals.incompleteReturn).toBe(0)
  })

  it('lets an accepted member check in', async () => {
    const response = await request('rider-one', '/checkin', 'POST')
    expect(response.status).toBe(200)
    const data = (await response.json()) as { ok: boolean }
    expect(data.ok).toBe(true)
    const rsvp = db.prepare(`SELECT status FROM rsvps WHERE trip_id = 'hike-1' AND hiker_sub = 'rider-one'`).get() as { status: string }
    expect(rsvp.status).toBe('checked_in')
  })

  it('refuses check-in for someone not on the hike', async () => {
    db.prepare(`DELETE FROM rsvps WHERE trip_id = 'hike-1' AND hiker_sub = 'stranger'`).run()
    const response = await request('stranger', '/checkin', 'POST')
    expect(response.status).toBe(403)
  })

  it('allows check-in when already checked in', async () => {
    db.prepare(`UPDATE rsvps SET status = 'checked_in' WHERE trip_id = 'hike-1' AND hiker_sub = 'rider-two'`).run()
    const response = await request('rider-two', '/checkin', 'POST')
    expect(response.status).toBe(200)
    const data = (await response.json()) as { ok: boolean }
    expect(data.ok).toBe(true)
  })

  it('returns null preferences when none are saved', async () => {
    const bg = background()
    const response = await appFor({ sub: 'driver', email: 'driver@example.com' }).request(
      '/api/carpool/preferences',
      { method: 'GET' },
      ENV,
      bg.executionCtx,
    )
    expect(response.status).toBe(200)
    const data = (await response.json()) as { preferences: null }
    expect(data.preferences).toBeNull()
  })

  it('saves and returns driver preferences', async () => {
    const bg = background()
    const putResponse = await appFor({ sub: 'driver', email: 'driver@example.com' }).request(
      '/api/carpool/preferences',
      { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ vehicleMake: 'Toyota', vehicleModel: 'Land Cruiser', vehicleColour: 'White', seats: 3, startLocation: 'Sharjah', meetingPoint: 'Al Majaz Park', direction: 'both', stops: ['Al Mamzar'], note: 'Be on time' }) },
      ENV,
      bg.executionCtx,
    )
    expect(putResponse.status).toBe(200)
    const putData = (await putResponse.json()) as { ok: boolean }
    expect(putData.ok).toBe(true)

    const getResponse = await appFor({ sub: 'driver', email: 'driver@example.com' }).request(
      '/api/carpool/preferences',
      { method: 'GET' },
      ENV,
      bg.executionCtx,
    )
    expect(getResponse.status).toBe(200)
    const getData = (await getResponse.json()) as { preferences: { vehicleMake: string; vehicleModel: string; seats: number; startLocation: string; direction: string; stops: string[]; note: string } }
    expect(getData.preferences.vehicleMake).toBe('Toyota')
    expect(getData.preferences.vehicleModel).toBe('Land Cruiser')
    expect(getData.preferences.seats).toBe(3)
    expect(getData.preferences.startLocation).toBe('Sharjah')
    expect(getData.preferences.direction).toBe('both')
    expect(getData.preferences.stops).toEqual(['Al Mamzar'])
    expect(getData.preferences.note).toBe('Be on time')
  })

  it('returns utilization data for an admin/organiser', async () => {
    await request('driver', '/offers', 'POST', offerBody({ seats: 2 }))
    const bg = background()
    const response = await appFor({ sub: 'organiser', email: 'organiser@example.com' }).request(
      '/api/carpool/utilization',
      { method: 'GET' },
      ENV,
      bg.executionCtx,
    )
    expect(response.status).toBe(200)
    const data = (await response.json()) as { totals: { seatsOffered: number; seatsConfirmed: number } }
    expect(data.totals.seatsOffered).toBeGreaterThanOrEqual(0)
  })

  it('only returns emergency contact data to the driver of the ride', async () => {
    db.prepare(`UPDATE hikers SET emergency_name = 'Emergency Contact', emergency_phone = '555-1234' WHERE sub = 'rider-one'`).run()
    await request('driver', '/offers', 'POST', offerBody({ seats: 2 }))
    const offer = (await board()).offers.find((entry) => entry.driverSub === 'driver')!
    await request('rider-one', '/requests', 'POST', { offerId: offer.id, seats: 1 })
    const requestId = (await board()).offers.find((row) => row.driverSub === 'driver')!.pending[0].requestId!
    await request('driver', `/requests/${requestId}/decide`, 'POST', { decision: 'accept' })

    const driverBoard = await board('driver')
    const driverPassenger = driverBoard.offers.find((o) => o.driverSub === 'driver')!.passengers.find((p) => p.sub === 'rider-one')!
    expect(driverPassenger.emergency).not.toBeNull()
    expect(driverPassenger.emergency!.name).toBe('Emergency Contact')

    const passengerBoard = await board('rider-two')
    const passengerView = passengerBoard.offers.find((o) => o.driverSub === 'driver')!.passengers.find((p) => p.sub === 'rider-one')!
    expect(passengerView.emergency).toBeNull()

    const organiserBoard = await board('organiser')
    const organiserView = organiserBoard.offers.find((o) => o.driverSub === 'driver')!.passengers.find((p) => p.sub === 'rider-one')!
    expect(organiserView.emergency).toBeNull()
  })
})
