import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from './db'
import { overdueMessage, sweepOverdueTrips } from './overdue'
import { sqliteD1 } from './test-d1'
import { background, run, tripsApp } from './routes/trips-test-helpers'

const ENV = {
  APP_ORIGIN: 'https://hikes.example',
  MASTER_ADMIN_EMAIL: 'master@example.com',
  RESEND_API_KEY: 'test-key',
} as never
const DAY = 86_400_000
const MINUTE = 60_000

let db: DatabaseSync

const org = {
  sub: 'organizer',
  name: 'Layla',
  email: 'layla@example.com',
  phone: '+971500000001',
  emergencyName: 'Omar',
  emergencyPhone: '+971500000011',
  relation: 'brother',
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  db.exec(`
    INSERT INTO hikers (sub, name, hue, email, phone, whatsapp_opt_in, emergency_name, emergency_phone,
                        emergency_relation, registration_complete, created_at, updated_at) VALUES
      ('${org.sub}', '${org.name}', 200, '${org.email}', '${org.phone}', 0, '${org.emergencyName}', '${org.emergencyPhone}', '${org.relation}', 1, ${now}, ${now}),
      ('ravi', 'Ravi', 10, 'ravi@example.com', '+971500000002', 0, 'Anita', '+971500000022', 'sister', 1, ${now}, ${now}),
      ('maya', 'Maya', 30, 'maya@example.com', '', 0, NULL, NULL, NULL, 1, ${now}, ${now}),
      ('waiting', 'Waiting Hiker', 40, 'waiting@example.com', '', 0, 'Sam', '+971500000044', 'friend', 1, ${now}, ${now}),
      ('master', 'Master Admin', 50, 'master@example.com', '', 0, NULL, NULL, NULL, 1, ${now}, ${now});
    INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
      VALUES ('trail-overdue', '${org.sub}', 'Wadi Overdue', 'RAK', 8, 320, 180, 'moderate', ${now}, ${now});
  `)
})

afterEach(() => vi.unstubAllGlobals())

function insertTrip(id: string, meetAt: number, endsAt: number | null, status = 'open') {
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, meeting_point, created_at, updated_at)
     VALUES (?, 'trail-overdue', ?, ?, 'hike', ?, ?, 8, 'steady', ?, 'Asia/Dubai', 'Wadi car park', ?, ?)`,
    id,
    org.sub,
    `Wadi ${id}`,
    meetAt,
    endsAt,
    status,
    Date.now(),
    Date.now(),
  )
}

function addRsvp(tripId: string, sub: string, status = 'accepted') {
  run(
    db,
    `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, ?, ?, ?, ?)`,
    `rsvp-${tripId}-${sub}`,
    tripId,
    sub,
    status,
    Date.now(),
  )
}

function stubEmail() {
  const bodies: { to: string[]; subject: string; text: string }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as { to: string[]; subject: string; text: string })
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
    }),
  )
  return bodies
}

const notify = (sub: string) =>
  db
    .prepare(`SELECT recipient_sub, type, title FROM notifications WHERE recipient_sub = ?`)
    .all(sub) as unknown as { recipient_sub: string; type: string; title: string }[]

describe('overdue hike escalation', () => {
  it('alerts the organiser and master admin with the roster and emergency contacts', async () => {
    const endedAt = Date.now() - 3 * 60 * MINUTE
    insertTrip('overdue', endedAt - 4 * 60 * MINUTE, endedAt)
    addRsvp('overdue', 'ravi', 'accepted')
    addRsvp('overdue', 'maya', 'checked_in')
    addRsvp('overdue', 'waiting', 'waiting')

    const bodies = stubEmail()
    await sweepOverdueTrips(ENV, sqliteD1(db), Date.now())

    expect(bodies).toHaveLength(2)
    const organiser = bodies.find((mail) => mail.to.includes(org.email))!
    expect(organiser.subject).toBe('OVERDUE: no check-in for Wadi overdue')
    expect(organiser.text).toContain('Hi Layla,')
    expect(organiser.text).toContain('Roster and emergency contacts (3):')
    expect(organiser.text).toContain('Ravi')
    expect(organiser.text).toContain('Anita')
    expect(organiser.text).toContain('+971500000022')
    expect(organiser.text).toContain('EMERGENCY CONTACT MISSING')
    expect(organiser.text).not.toContain('Waiting Hiker')
    expect(organiser.text).toContain('Open the hike: https://hikes.example/schedule/overdue')

    const master = bodies.find((mail) => mail.to.includes('master@example.com'))!
    expect(master.text).toContain('Hi master admin,')
    expect(master.text).toContain('Ravi')
    expect(master.text).toContain('Anita')

    expect(notify(org.sub)).toMatchObject([{ type: 'trip_overdue', title: 'OVERDUE: Wadi overdue' }])
    expect(notify('master')).toMatchObject([{ type: 'trip_overdue', title: 'OVERDUE: Wadi overdue' }])
  })

  it('sends once, even when the sweep runs again', async () => {
    const endedAt = Date.now() - 2 * 60 * MINUTE
    insertTrip('once', endedAt - 3 * 60 * MINUTE, endedAt)
    addRsvp('once', 'ravi')

    const bodies = stubEmail()
    await sweepOverdueTrips(ENV, sqliteD1(db), Date.now())
    expect(bodies).toHaveLength(2)

    await sweepOverdueTrips(ENV, sqliteD1(db), Date.now() + MINUTE)
    expect(bodies).toHaveLength(2)
  })

  it('leaves a hike alone when it is not due back yet', async () => {
    const startedAt = Date.now() + 60 * MINUTE
    insertTrip('future', startedAt, startedAt + 4 * 60 * MINUTE)
    addRsvp('future', 'ravi')

    const bodies = stubEmail()
    await sweepOverdueTrips(ENV, sqliteD1(db), Date.now())
    expect(bodies).toHaveLength(0)
  })

  it('does not resurrect hikes that ended before the alert window', async () => {
    const endedAt = Date.now() - 10 * DAY
    insertTrip('old', endedAt - 4 * 60 * MINUTE, endedAt)
    addRsvp('old', 'ravi')

    const bodies = stubEmail()
    await sweepOverdueTrips(ENV, sqliteD1(db), Date.now())
    expect(bodies).toHaveLength(0)
  })

  it('uses the trail duration when an older hike has no explicit end time', async () => {
    const meetAt = Date.now() - 5 * 60 * MINUTE
    insertTrip('no-end', meetAt, null)
    addRsvp('no-end', 'ravi')

    const bodies = stubEmail()
    await sweepOverdueTrips(ENV, sqliteD1(db), Date.now())
    expect(bodies).toHaveLength(2)
  })
})

describe('marking the group safe', () => {
  const checkIn = (sub: string, id = 'safe') => {
    const bg = background()
    return tripsApp(db, { sub, email: `${sub}@example.com` }).request(
      `/api/trips/${id}/check-in`,
      { method: 'POST' },
      ENV,
      bg.executionCtx,
    )
  }

  it('lets the organiser mark the group back and stops the overdue alert', async () => {
    const endedAt = Date.now() - 2 * 60 * MINUTE
    insertTrip('safe', endedAt - 3 * 60 * MINUTE, endedAt)
    addRsvp('safe', 'ravi')

    const response = await checkIn(org.sub)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { ok: boolean; safeAt: number }
    expect(body.ok).toBe(true)
    expect(body.safeAt).toBeGreaterThan(0)
    expect(
      (db.prepare(`SELECT safe_at FROM trips WHERE id = 'safe'`).get() as { safe_at: number }).safe_at,
    ).toBe(body.safeAt)

    const bodies = stubEmail()
    await sweepOverdueTrips(ENV, sqliteD1(db), Date.now())
    expect(bodies).toHaveLength(0)
  })

  it('refuses a member who does not organise the hike', async () => {
    insertTrip('safe', Date.now() - 3 * 60 * MINUTE, Date.now() - 2 * 60 * MINUTE)
    const response = await checkIn('ravi')
    expect(response.status).toBe(403)
  })

  it('starts a fresh check-in cycle when the hike is moved', async () => {
    const endedAt = Date.now() - 2 * 60 * MINUTE
    insertTrip('moved', endedAt - 3 * 60 * MINUTE, endedAt)
    addRsvp('moved', 'ravi')
    expect((await checkIn(org.sub, 'moved')).status).toBe(200)

    stubEmail()
    const bg = background()
    const response = await tripsApp(db, { sub: org.sub, email: org.email }).request(
      `/api/trips/moved`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ meetAt: Date.now() + DAY, endsAt: Date.now() + DAY + 3 * 60 * MINUTE }),
      },
      ENV,
      bg.executionCtx,
    )
    expect(response.status).toBe(200)
    await Promise.all(bg.pending)
    const row = db
      .prepare(`SELECT safe_at, overdue_alerted_at FROM trips WHERE id = 'moved'`)
      .get() as { safe_at: number | null; overdue_alerted_at: number | null }
    expect(row.safe_at).toBeNull()
    expect(row.overdue_alerted_at).toBeNull()
  })
})

describe('overdue message', () => {
  it('names the organiser contact and every roster emergency contact', () => {
    const { text } = overdueMessage({
      tripId: 't1',
      title: 'Wadi loop',
      meetAt: 1_000,
      endsAt: 2_000,
      timezone: 'Asia/Dubai',
      meetingPoint: 'Car park',
      organizer: {
        sub: 'organizer',
        name: org.name,
        email: org.email,
        phone: org.phone,
        emergencyName: org.emergencyName,
        emergencyPhone: org.emergencyPhone,
        emergencyRelation: org.relation,
        whatsappOptIn: 0,
      },
      roster: [
        { sub: 'organizer', name: 'Layla', phone: null, email: null, emergencyName: 'Omar', emergencyPhone: null, emergencyRelation: 'brother' },
        { sub: 'ravi', name: 'Ravi', phone: null, email: null, emergencyName: 'Anita', emergencyPhone: '+971500000022', emergencyRelation: null },
      ],
    })
    expect(text).toContain('Organiser: Layla')
    expect(text).toContain('Omar (brother)')
    expect(text).toContain('missing phone number')
    expect(text).toContain('Anita +971500000022')
  })
})
