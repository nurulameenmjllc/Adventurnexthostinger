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
const ADMIN = { sub: 'admin1', email: 'admin@example.com' }
const MASTER = { sub: 'master1', email: 'master@example.com' }
const ADMIN_ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key', ADMIN_EMAILS: ADMIN.email } as never
const MASTER_ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key', MASTER_ADMIN_EMAIL: MASTER.email } as never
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
  for (const hiker of [ADMIN, MASTER]) {
    run(
      db,
      `INSERT INTO hikers (sub, name, hue, email, created_at, updated_at) VALUES (?, ?, 140, ?, ?, ?)`,
      hiker.sub,
      hiker === ADMIN ? 'Admin User' : 'Master User',
      hiker.email,
      now,
      now,
    )
  }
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

  it('records No on creation as an explicit cancelled organiser row, not attending', async () => {
    const meetAt = Date.now() + 7 * DAY_MS
    run(
      db,
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, status, created_at, updated_at)
       VALUES ('create-no', ?, ?, 'Admin creates and does not attend', 'hike', ?, ?, 'open', ?, ?)`,
      TRAIL_ID,
      ADMIN.sub,
      meetAt,
      meetAt + 4 * 3_600_000,
      meetAt,
      meetAt,
    )
    const bg = background()
    const no = await tripsApp(db, ADMIN).request(
      '/api/trips/create-no/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'cancelled' }) },
      ADMIN_ENV,
      bg.executionCtx,
    )
    await Promise.all(bg.pending)
    expect(no.status).toBe(200)
    expect(statusOf('create-no', ADMIN.sub)).toBe('cancelled')
    expect(sourceOf('create-no', ADMIN.sub)).toBe('creator_attendance')
    expect(countOf('create-no', ADMIN.sub)).toBe(1)

    const detailBg = background()
    const detail = await tripsApp(db, ADMIN).request('/api/trips/create-no', {}, ADMIN_ENV, detailBg.executionCtx)
    await Promise.all(detailBg.pending)
    expect(detail.status).toBe(200)
    const body = (await detail.json()) as {
      trip: { going: number }
      myRsvpStatus: string | null
      attendees: { sub: string; rsvpStatus: string }[]
      checklist: { confirmed: number; readiness: { going: number } } | null
    }
    expect(body.trip.going).toBe(0)
    expect(body.myRsvpStatus).toBe('cancelled')
    expect(body.attendees.find((a) => a.sub === ADMIN.sub)?.rsvpStatus).toBe('cancelled')
    expect(body.attendees.some((a) => a.sub === ADMIN.sub && a.rsvpStatus === 'accepted')).toBe(false)
    expect(body.checklist?.confirmed).toBe(0)
    expect(body.checklist?.readiness.going).toBe(0)

    const yesBg = background()
    const yes = await tripsApp(db, ADMIN).request(
      '/api/trips/create-no/creator-rsvp',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) },
      ADMIN_ENV,
      yesBg.executionCtx,
    )
    await Promise.all(yesBg.pending)
    expect(yes.status).toBe(200)
    expect(statusOf('create-no', ADMIN.sub)).toBe('accepted')
    expect(countOf('create-no', ADMIN.sub)).toBe(1)
  })

  it('does not let No override a leader-verified Present or Late mark', async () => {
    for (const mark of ['present', 'late']) {
      const id = `verified-${mark}`
      hike(id)
      const bg = background()
      await tripsApp(db, ADMIN).request(
        `/api/trips/${id}/creator-rsvp`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }) },
        ADMIN_ENV,
        bg.executionCtx,
      )
      await Promise.all(bg.pending)
      run(
        db,
        `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at)
         VALUES (?, ?, ?, NULL, 'leader', ?, ?)`,
        id,
        ADMIN.sub,
        mark,
        Date.now(),
        Date.now(),
      )

      const noBg = background()
      const response = await tripsApp(db, ADMIN).request(
        `/api/trips/${id}/creator-rsvp`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'cancelled' }) },
        ADMIN_ENV,
        noBg.executionCtx,
      )
      await Promise.all(noBg.pending)
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ error: 'leader_verified' })
      expect(statusOf(id, ADMIN.sub)).toBe('accepted')
    }
  })
})

describe('Edit Hike attendance workflow', () => {
  const call = async (
    user: { sub: string; email: string },
    env: never,
    path: string,
    method: string,
    body: Record<string, unknown>,
  ) => {
    const bg = background()
    const response = await tripsApp(db, user).request(
      path,
      { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
      env,
      bg.executionCtx,
    )
    await Promise.all(bg.pending)
    return response
  }
  const readTrip = async (user: { sub: string; email: string }, env: never, id: string) => {
    const bg = background()
    const response = await tripsApp(db, user).request(`/api/trips/${id}`, {}, env, bg.executionCtx)
    await Promise.all(bg.pending)
    expect(response.status).toBe(200)
    return (await response.json()) as {
      trip: { title: string; going: number }
      myRsvpStatus: string | null
      attendees: { sub: string; rsvpStatus: string }[]
    }
  }
  const seedOtherAccepted = (tripId: string) =>
    run(
      db,
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at, source) VALUES (?, ?, ?, 'accepted', ?, 'self')`,
      `${tripId}:other`,
      tripId,
      OTHER_HIKER.sub,
      Date.now(),
    )

  it('lets an Admin edit another organiser hike, record Yes, and reopen it with that choice', async () => {
    hike('admin-edit')
    seedOtherAccepted('admin-edit')

    const edited = await call(ADMIN, ADMIN_ENV, '/api/trips/admin-edit', 'PATCH', {
      title: 'Admin changed the title',
      details: 'Admin changed the details',
    })
    expect(edited.status).toBe(200)

    const yes = await call(ADMIN, ADMIN_ENV, '/api/trips/admin-edit/creator-rsvp', 'POST', { status: 'accepted' })
    expect(yes.status).toBe(200)
    expect(statusOf('admin-edit', ADMIN.sub)).toBe('accepted')
    expect(sourceOf('admin-edit', ADMIN.sub)).toBe('creator_attendance')
    expect(statusOf('admin-edit', OTHER_HIKER.sub)).toBe('accepted')
    expect(sourceOf('admin-edit', OTHER_HIKER.sub)).toBe('self')
    expect(countOf('admin-edit', ORGANIZER.sub)).toBe(0)

    const reopened = await readTrip(ADMIN, ADMIN_ENV, 'admin-edit')
    expect(reopened.trip.title).toBe('Admin changed the title')
    expect(reopened.myRsvpStatus).toBe('accepted')
    expect(reopened.trip.going).toBe(3)
    expect(reopened.attendees.filter((a) => a.sub === ADMIN.sub)).toHaveLength(1)
    expect(reopened.attendees.find((a) => a.sub === OTHER_HIKER.sub)?.rsvpStatus).toBe('accepted')

    const no = await call(ADMIN, ADMIN_ENV, '/api/trips/admin-edit/creator-rsvp', 'POST', { status: 'cancelled' })
    expect(no.status).toBe(200)
    const afterNo = await readTrip(ADMIN, ADMIN_ENV, 'admin-edit')
    expect(afterNo.myRsvpStatus).toBe('cancelled')
    expect(afterNo.trip.going).toBe(2)
    expect(statusOf('admin-edit', OTHER_HIKER.sub)).toBe('accepted')
  })

  it('saves Yes, No and Yes again for the original organiser with correct counts', async () => {
    hike('organizer-edit')
    seedOtherAccepted('organizer-edit')

    const edited = await call(ORGANIZER, ENV, '/api/trips/organizer-edit', 'PATCH', {
      title: 'Organiser changed the title',
      details: 'Organiser changed the details',
    })
    expect(edited.status).toBe(200)

    expect((await call(ORGANIZER, ENV, '/api/trips/organizer-edit/creator-rsvp', 'POST', { status: 'accepted' })).status).toBe(200)
    const reopenedYes = await readTrip(ORGANIZER, ENV, 'organizer-edit')
    expect(reopenedYes.trip.title).toBe('Organiser changed the title')
    expect(reopenedYes.myRsvpStatus).toBe('accepted')
    expect(reopenedYes.trip.going).toBe(2)
    expect(reopenedYes.attendees.filter((a) => a.sub === ORGANIZER.sub)).toHaveLength(1)
    expect(statusOf('organizer-edit', OTHER_HIKER.sub)).toBe('accepted')

    const no = await call(ORGANIZER, ENV, '/api/trips/organizer-edit/creator-rsvp', 'POST', { status: 'cancelled' })
    expect(no.status).toBe(200)
    expect(statusOf('organizer-edit', ORGANIZER.sub)).toBe('cancelled')
    const reopenedNo = await readTrip(ORGANIZER, ENV, 'organizer-edit')
    expect(reopenedNo.myRsvpStatus).toBe('cancelled')
    expect(reopenedNo.trip.going).toBe(1)
    expect(statusOf('organizer-edit', OTHER_HIKER.sub)).toBe('accepted')

    expect((await call(ORGANIZER, ENV, '/api/trips/organizer-edit/creator-rsvp', 'POST', { status: 'accepted' })).status).toBe(200)
    const reopenedAgain = await readTrip(ORGANIZER, ENV, 'organizer-edit')
    expect(reopenedAgain.myRsvpStatus).toBe('accepted')
    expect(reopenedAgain.trip.going).toBe(2)
    expect(countOf('organizer-edit', ORGANIZER.sub)).toBe(1)
    expect(statusOf('organizer-edit', OTHER_HIKER.sub)).toBe('accepted')
  })

  it('lets a Master Admin edit another organiser hike and record and cancel only their own attendance', async () => {
    hike('master-edit')
    expect((await call(ORGANIZER, ENV, '/api/trips/master-edit/creator-rsvp', 'POST', { status: 'accepted' })).status).toBe(200)

    const edited = await call(MASTER, MASTER_ENV, '/api/trips/master-edit', 'PATCH', {
      title: 'Master changed the title',
      details: 'Master changed the details',
    })
    expect(edited.status).toBe(200)

    expect((await call(MASTER, MASTER_ENV, '/api/trips/master-edit/creator-rsvp', 'POST', { status: 'accepted' })).status).toBe(200)
    expect(statusOf('master-edit', MASTER.sub)).toBe('accepted')
    expect(statusOf('master-edit', ORGANIZER.sub)).toBe('accepted')
    expect(sourceOf('master-edit', ORGANIZER.sub)).toBe('creator_attendance')

    expect((await call(MASTER, MASTER_ENV, '/api/trips/master-edit/creator-rsvp', 'POST', { status: 'cancelled' })).status).toBe(200)
    expect(statusOf('master-edit', MASTER.sub)).toBe('cancelled')
    expect(statusOf('master-edit', ORGANIZER.sub)).toBe('accepted')
    expect(sourceOf('master-edit', ORGANIZER.sub)).toBe('creator_attendance')
  })

  it('reactivates the viewer own cancelled RSVP when they choose Yes again', async () => {
    hike('reconfirm-self')
    run(
      db,
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at, source) VALUES ('self-cancelled', 'reconfirm-self', ?, 'cancelled', ?, 'self')`,
      ORGANIZER.sub,
      Date.now(),
    )
    expect((await call(ORGANIZER, ENV, '/api/trips/reconfirm-self/creator-rsvp', 'POST', { status: 'accepted' })).status).toBe(200)
    expect(statusOf('reconfirm-self', ORGANIZER.sub)).toBe('accepted')
    expect(sourceOf('reconfirm-self', ORGANIZER.sub)).toBe('self')
  })
})
