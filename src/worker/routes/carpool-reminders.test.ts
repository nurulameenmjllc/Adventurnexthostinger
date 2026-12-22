import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import { maybeSendCarpoolDepartureReminders, resetLastCheckAt } from '../carpool-reminders'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

let db: DatabaseSync
let d1: ReturnType<typeof sqliteD1>

const notificationsFor = (sub: string) =>
  db.prepare(`SELECT type, title, body FROM notifications WHERE recipient_sub = ? ORDER BY rowid ASC`).all(sub) as { type: string; title: string; body: string }[]

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  d1 = sqliteD1(db)
  await ensureSchema(d1)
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
      VALUES ('hike-1', 'trail-1', 'organiser', 'Friday Hike', 'hike', ${now}, ${now + 3_600_000}, 20, 'steady', 'open', 'Asia/Dubai', 'Al Majaz Park', ${now}, ${now});
    INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES
      ('hike-1:driver', 'hike-1', 'driver', 'accepted', 1),
      ('hike-1:rider-one', 'hike-1', 'rider-one', 'accepted', 2),
      ('hike-1:rider-two', 'hike-1', 'rider-two', 'accepted', 3),
      ('hike-1:parent', 'hike-1', 'parent', 'accepted', 4),
      ('hike-1:junior', 'hike-1', 'junior', 'accepted', 5),
      ('hike-1:stranger', 'hike-1', 'stranger', 'accepted', 6);
    UPDATE hikers SET date_of_birth = '2014-05-01', parent_sub = 'parent' WHERE sub = 'junior';
  `)
  
  // Carpool settings - defaults will be used by settingsFor()
  db.exec(`
    INSERT INTO trip_carpool_settings (trip_id, enabled, booking_mode, max_seats, require_pickup, booking_deadline, updated_at) VALUES ('hike-1', 1, 'driver_approval', 6, 0, ${now + 86_400_000}, ${now})
  `)
})

describe('smart carpooling > departure reminders', () => {
  it('sends departure reminders to driver and confirmed passengers on first call', async () => {
    resetLastCheckAt()
    // Create an offer directly in the database (bypassing offer endpoint validation)
    db.prepare(`INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, meeting_point, departure_at, vehicle_make, vehicle_model, vehicle_colour, seats, note, status, direction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`)
      .run('offer-1', 'hike-1', 'driver', 'Sharjah', 'Al Majaz Park', Date.now() + 3600000, 'Toyota', 'Land Cruiser', 'White', 3, 'test note', 'both', Date.now(), Date.now())
    
    // Also add confirmed passengers for the offer
    db.prepare(`INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'confirmed', ?, ?)`)
      .run('req-1', 'hike-1', 'offer-1', 'rider-one', Date.now(), Date.now())
    db.prepare(`INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'confirmed', ?, ?)`)
      .run('req-2', 'hike-1', 'offer-1', 'rider-two', Date.now(), Date.now())

    // First call should send reminders
    await maybeSendCarpoolDepartureReminders(d1)

    // Driver should have a notification
    const driverNotifs = notificationsFor('driver')
    const departureNotice = driverNotifs.find((n) => n.type === 'carpool_departure')
    expect(departureNotice).toBeTruthy()
    expect(departureNotice?.body).toMatch(/departs at \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\./)

    // At least one confirmed passenger should have a notification
    const riderOneNotifs = notificationsFor('rider-one')
    expect(riderOneNotifs.some((n) => n.type === 'carpool_departure')).toBe(true)

    // Check that the reminder row was created
    const reminderRow = db.prepare(`SELECT sent_at FROM trip_ride_departure_reminders WHERE trip_id = 'hike-1' AND recipient_sub = 'driver'`).get()
    expect(reminderRow).not.toBeNull()
  })

  it('dedup prevents duplicate reminders within the check interval', async () => {
    resetLastCheckAt()
    // Set up offer in database
    db.prepare(`INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, meeting_point, departure_at, vehicle_make, vehicle_model, vehicle_colour, seats, note, status, direction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`)
      .run('offer-1', 'hike-1', 'driver', 'Sharjah', 'Al Majaz Park', Date.now() + 3600000, 'Toyota', 'Land Cruiser', 'White', 3, 'test note', 'both', Date.now(), Date.now())
    db.prepare(`INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'confirmed', ?, ?)`)
      .run('req-1', 'hike-1', 'offer-1', 'rider-one', Date.now(), Date.now())

    // First call
    await maybeSendCarpoolDepartureReminders(d1)

    // Second call within the interval should do nothing
    await maybeSendCarpoolDepartureReminders(d1)

    // Notification count should not have doubled
    const driverNotifs = notificationsFor('driver')
    const carpoolDepartures = driverNotifs.filter((n) => n.type === 'carpool_departure')
    expect(carpoolDepartures.length).toBe(1) // only one sent
  })

  it('dedup is per trip and per recipient, not global', async () => {
    resetLastCheckAt()
    // Set up offer in database
    db.prepare(`INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, meeting_point, departure_at, vehicle_make, vehicle_model, vehicle_colour, seats, note, status, direction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`)
      .run('offer-1', 'hike-1', 'driver', 'Sharjah', 'Al Majaz Park', Date.now() + 3600000, 'Toyota', 'Land Cruiser', 'White', 3, 'test note', 'both', Date.now(), Date.now())
    db.prepare(`INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'confirmed', ?, ?)`)
      .run('req-1', 'hike-1', 'offer-1', 'rider-one', Date.now(), Date.now())

    // First call sends to driver and rider-one
    await maybeSendCarpoolDepartureReminders(d1)

    // Verify driver got a notification
    const driverNotifs = notificationsFor('driver')
    expect(driverNotifs.some((n) => n.type === 'carpool_departure')).toBe(true)

    // Now add rider-two as a confirmed passenger
    db.prepare(`INSERT INTO trip_ride_requests (id, trip_id, offer_id, passenger_sub, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'confirmed', ?, ?)`)
      .run('req-2', 'hike-1', 'offer-1', 'rider-two', Date.now(), Date.now())

    // Reset check interval so the function runs again
    resetLastCheckAt()

    // Second call should send to rider-two (new recipient) but not re-send to driver
    await maybeSendCarpoolDepartureReminders(d1)

    const riderTwoNotifs = notificationsFor('rider-two')
    expect(riderTwoNotifs.some((n) => n.type === 'carpool_departure')).toBe(true)

    // Driver should still have only 1 notification (not re-sent)
    const driverNotifsAfter = notificationsFor('driver')
    const driverDepartures = driverNotifsAfter.filter((n) => n.type === 'carpool_departure')
    expect(driverDepartures.length).toBe(1)
  })

  it('does not send reminders when no offers exist', async () => {
    resetLastCheckAt()
    await maybeSendCarpoolDepartureReminders(d1)
    const allNotifs = db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE type = 'carpool_departure'`).get() as { n: number }
    expect(allNotifs.n).toBe(0)
  })

  it('does not send reminders when trip is not open', async () => {
    resetLastCheckAt()
    db.exec("UPDATE trips SET status = 'cancelled' WHERE id = 'hike-1'")

    db.prepare("INSERT INTO trip_ride_offers (id, trip_id, driver_sub, start_location, meeting_point, departure_at, vehicle_make, vehicle_model, vehicle_colour, seats, note, status, direction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)").run('offer-1', 'hike-1', 'driver', 'Sharjah', 'Al Majaz Park', Date.now() + 3600000, 'Toyota', 'Land Cruiser', 'White', 3, 'test note', 'both', Date.now(), Date.now())

    await maybeSendCarpoolDepartureReminders(d1)

    const allNotifs = db.prepare("SELECT COUNT(*) AS n FROM notifications WHERE type = 'carpool_departure'").get() as { n: number }
    expect(allNotifs.n).toBe(0)
  })
})
