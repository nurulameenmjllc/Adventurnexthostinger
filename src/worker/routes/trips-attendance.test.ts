import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { background, run, tripsApp } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

/**
 * The organiser answers a join request, and turning approval off answers all
 * waiting requests at once. These tests use the real schema so the capacity
 * check, the RSVP update and the notification rows run as they ship.
 */

const ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key' } as never
const WA_ENV = {
  APP_ORIGIN: 'http://localhost',
  RESEND_API_KEY: 'test-key',
  SENT_API_KEY: 'sent-key',
  SENT_REMINDER_TEMPLATE_ID: 'reminder-template',
} as never
const ORGANIZER = { sub: 'organizer', email: 'organizer@example.com' }
const REQUESTER = 'requester'
const REQUESTER_EMAIL = 'requester@example.com'
const HOLDER = 'holder'
const NEXT = 'next'
const TRAIL_ID = 'trail-attendance'

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  for (const [sub, name, email] of [
    [ORGANIZER.sub, 'Organizer', ORGANIZER.email],
    [REQUESTER, 'Requester', REQUESTER_EMAIL],
    [HOLDER, 'Holder', 'holder@example.com'],
    [NEXT, 'Next', 'next@example.com'],
  ] as const) {
    run(
      db,
      `INSERT INTO hikers (sub, name, hue, email, created_at, updated_at) VALUES (?, ?, 140, ?, ?, ?)`,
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
     VALUES (?, ?, 'Attendance Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
    TRAIL_ID,
    ORGANIZER.sub,
    now,
    now,
  )
})

afterEach(() => vi.unstubAllGlobals())

/** An approval-required hike with one place per unit of capacity. */
function hike(id: string, capacity: number, meetAt = Date.now() + 7 * DAY_MS) {
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, approval_required, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'hike', ?, ?, ?, 1, 'open', ?, ?)`,
    id,
    TRAIL_ID,
    ORGANIZER.sub,
    `Hike ${id}`,
    meetAt,
    meetAt + 4 * 3_600_000,
    capacity,
    meetAt,
    meetAt,
  )
}

const RSVP = (tripId: string, sub: string, status: string) =>
  run(
    db,
    `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, ?, ?, ?, ?)`,
    `${tripId}:${sub}`,
    tripId,
    sub,
    status,
    Date.now(),
  )

const statusOf = (tripId: string, sub: string) =>
  (
    db.prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`) as unknown as {
      get(...values: unknown[]): { status: string } | undefined
    }
  ).get(tripId, sub)?.status

const notificationsFor = (sub: string) =>
  db.prepare(`SELECT type, title, link FROM notifications WHERE recipient_sub = ? ORDER BY created_at ASC`).all(sub) as {
    type: string
    title: string
    link: string | null
  }[]

function stubEmail() {
  const mock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{"id":"email-1"}', { status: 200 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

/** What the provider was asked to send, in order. */
function sentEmails(mock: ReturnType<typeof stubEmail>) {
  return mock.mock.calls.map((call) => {
    const [, init] = call as unknown as [string, RequestInit]
    return JSON.parse(String(init.body)) as { to: string[]; subject: string }
  })
}

const sentRequests = (mock: ReturnType<typeof stubEmail>) =>
  mock.mock.calls.map((call) => {
    const [url, init] = call as unknown as [string, RequestInit]
    return { url: String(url), body: JSON.parse(String(init.body)) as Record<string, unknown> }
  })

/** PATCHes as the organiser with email stubbed, then waits for the mail it sent. */
async function send(path: string, body: unknown, env = ENV) {
  const mail = stubEmail()
  const bg = background()
  const response = await tripsApp(db, ORGANIZER).request(
    path,
    { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    env,
    bg.executionCtx,
  )
  await Promise.all(bg.pending)
  return { response, emails: sentEmails(mail), requests: sentRequests(mail) }
}

describe('PATCH /api/trips/:id with approval turned off', () => {
  it('accepts pending requests when the hike has room', async () => {
    hike('approval-off', 3)
    RSVP('approval-off', REQUESTER, 'pending')

    const { response, emails } = await send('/api/trips/approval-off', { approvalRequired: false })

    expect(response.status).toBe(200)
    expect(statusOf('approval-off', REQUESTER)).toBe('accepted')
    expect(emails).toHaveLength(1)
    expect(emails[0]).toMatchObject({ to: [REQUESTER_EMAIL], subject: 'You are in: Hike approval-off' })
  })

  it('sends pending requests to the waitlist when the hike is full', async () => {
    hike('approval-off', 1)
    RSVP('approval-off', HOLDER, 'accepted')
    RSVP('approval-off', REQUESTER, 'pending')

    const { response, emails } = await send('/api/trips/approval-off', { approvalRequired: false })

    expect(response.status).toBe(200)
    expect(statusOf('approval-off', REQUESTER)).toBe('waiting')
    expect(statusOf('approval-off', HOLDER)).toBe('accepted')
    expect(emails).toHaveLength(1)
    expect(emails[0].subject).toBe('Request approved, you are on the waitlist: Hike approval-off')
  })
})

describe('PATCH /api/trips/:id/attendees/:sub', () => {
  /** Decides one request as the organiser and collects the mail it sent. */
  const decide = (tripId: string, status: 'accepted' | 'rejected') =>
    send(`/api/trips/${tripId}/attendees/${REQUESTER}`, { status })

  it('accepts a pending request when the hike has room', async () => {
    hike('room', 3)
    RSVP('room', REQUESTER, 'pending')

    const { response, emails } = await decide('room', 'accepted')

    expect(response.status).toBe(200)
    expect(statusOf('room', REQUESTER)).toBe('accepted')
    expect(emails).toHaveLength(1)
    expect(emails[0]).toMatchObject({ to: [REQUESTER_EMAIL], subject: 'You are in: Hike room' })
    expect(notificationsFor(REQUESTER)).toMatchObject([
      { type: 'join_decision', title: 'Join request approved: Hike room', link: '/schedule/room' },
    ])
  })

  it('puts an accepted request on the waitlist when the hike is full', async () => {
    hike('full', 1)
    RSVP('full', HOLDER, 'accepted')
    RSVP('full', REQUESTER, 'pending')

    const { response, emails } = await decide('full', 'accepted')

    expect(response.status).toBe(200)
    expect(statusOf('full', REQUESTER)).toBe('waiting')
    // The hiker already holding the only place keeps it.
    expect(statusOf('full', HOLDER)).toBe('accepted')
    expect(emails).toHaveLength(1)
    expect(emails[0].subject).toBe('Request approved, you are on the waitlist: Hike full')
    expect(notificationsFor(REQUESTER)).toMatchObject([{ title: 'You are on the waitlist: Hike full' }])
  })

  it('declines a pending request', async () => {
    hike('decline', 3)
    RSVP('decline', REQUESTER, 'pending')

    const { response, emails } = await decide('decline', 'rejected')

    expect(response.status).toBe(200)
    expect(statusOf('decline', REQUESTER)).toBe('rejected')
    expect(emails).toHaveLength(1)
    expect(emails[0].subject).toBe('Request declined: Hike decline')
    expect(notificationsFor(REQUESTER)).toMatchObject([{ title: 'Join request declined: Hike decline' }])
  })

  it('cancels a place with an inbox row, email and WhatsApp', async () => {
    hike('cancel-place', 3)
    RSVP('cancel-place', HOLDER, 'accepted')
    run(db, `UPDATE hikers SET phone = ?, whatsapp_opt_in = 1 WHERE sub = ?`, '+971500000000', HOLDER)

    const { response, emails, requests } = await send('/api/trips/cancel-place/attendees/holder', { status: 'cancelled' }, WA_ENV)

    expect(response.status).toBe(200)
    expect(statusOf('cancel-place', HOLDER)).toBe('cancelled')
    expect(emails[0].subject).toBe('Your place is cancelled: Hike cancel-place')
    expect(notificationsFor(HOLDER)).toMatchObject([
      { type: 'place_cancelled', title: 'Your place is cancelled: Hike cancel-place', link: '/schedule/cancel-place' },
    ])
    const whatsapp = requests.find((request) => request.url.includes('sent.dm'))
    expect(JSON.stringify(whatsapp?.body)).toContain('Your place is cancelled')
  })

  it('refuses bare attendance statuses on the roster endpoint', async () => {
    hike('gate-only', 3)
    RSVP('gate-only', REQUESTER, 'accepted')

    for (const status of ['checked_in', 'no_show'] as const) {
      const { response } = await send(`/api/trips/gate-only/attendees/${REQUESTER}`, { status })
      expect(response.status).toBe(400)
      expect(statusOf('gate-only', REQUESTER)).toBe('accepted')
    }
    // No audit row was written for the refused attempts.
    const audit = (db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE target_id = ?`) as unknown as {
      get(...values: unknown[]): { n: number } | undefined
    }).get('gate-only') as { n: number }
    expect(Number(audit.n)).toBe(0)
  })

  it('does not let the roster put a hiker back into pending', async () => {
    hike('room', 3)
    RSVP('room', REQUESTER, 'accepted')

    const response = await tripsApp(db, ORGANIZER).request(
      '/api/trips/room/attendees/requester',
      { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'pending' }) },
      ENV,
      background().executionCtx,
    )

    // Pending belongs to the join flow; an organiser accepts or declines instead.
    expect(response.status).toBe(400)
    expect(statusOf('room', REQUESTER)).toBe('accepted')
  })
})

describe('editing a hike', () => {
  it('writes an inbox row for everyone going when the plan changes', async () => {
    hike('edit-notice', 3)
    RSVP('edit-notice', HOLDER, 'accepted')

    const { response, emails } = await send('/api/trips/edit-notice', { meetingPoint: 'New car park' })

    expect(response.status).toBe(200)
    expect(emails[0].subject).toBe('Hike updated: Hike edit-notice')
    expect(notificationsFor(HOLDER)).toMatchObject([
      { type: 'trip_changed', title: 'Hike updated: Hike edit-notice', link: '/schedule/edit-notice' },
    ])
  })
})

describe('cancelling a hike', () => {
  it('writes an inbox row before deleting the hike and its roster', async () => {
    hike('cancel-trip', 3)
    RSVP('cancel-trip', HOLDER, 'accepted')
    const bg = background()
    stubEmail()

    const response = await tripsApp(db, ORGANIZER).request(
      '/api/trips/cancel-trip',
      { method: 'DELETE' },
      ENV,
      bg.executionCtx,
    )
    await Promise.all(bg.pending)

    expect(response.status).toBe(200)
    expect(notificationsFor(HOLDER)).toMatchObject([
      { type: 'trip_cancelled', title: 'Hike cancelled: Hike cancel-trip', link: '/schedule' },
    ])
  })
})

describe('POST /api/trips/:id/attendance', () => {
  const markPast = async (sub: string, tripId: string, email = `${sub}@example.com`) => {
    const bg = background()
    const response = await tripsApp(db, { sub, email }).request(
      `/api/trips/${tripId}/attendance`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
      ENV,
      bg.executionCtx,
    )
    await Promise.all(bg.pending)
    return response
  }
  const finishRegistration = (sub: string) =>
    run(db, `UPDATE hikers SET registration_complete = 1 WHERE sub = ?`, sub)
  const markCount = (tripId: string, sub: string) =>
    Number(
      (
        db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = ? AND hiker_sub = ?`) as unknown as {
          get(...values: unknown[]): { n: number } | undefined
        }
      ).get(tripId, sub)?.n ?? 0,
    )

  it('lets a regular member confirm their own attendance on a past hike without a completed marker', async () => {
    hike('was-there', 5, Date.now() - DAY_MS)
    finishRegistration(REQUESTER)

    const response = await markPast(REQUESTER, 'was-there')
    expect(response.status).toBe(200)
    const body = (await response.json()) as { ok: boolean; myAttendance: boolean; createdAt: number }
    expect(body).toMatchObject({ ok: true, myAttendance: true })
    expect(typeof body.createdAt).toBe('number')
    expect(markCount('was-there', REQUESTER)).toBe(1)
    const tripRow = db.prepare(`SELECT completed_at FROM trips WHERE id = ?`).get('was-there') as { completed_at: number | null }
    expect(tripRow.completed_at).toBeNull()

    // A page refresh reads the saved confirmation back from the trip payload.
    const refreshed = await tripsApp(db, { sub: REQUESTER, email: REQUESTER_EMAIL }).request(
      '/api/trips/was-there',
      {},
      ENV,
      background().executionCtx,
    )
    expect(refreshed.status).toBe(200)
    const refreshedBody = (await refreshed.json()) as { myAttendance: boolean }
    expect(refreshedBody.myAttendance).toBe(true)

    // A second tap is blocked from adding another mark and keeps the first time.
    const again = await markPast(REQUESTER, 'was-there')
    expect(again.status).toBe(200)
    const againBody = (await again.json()) as { myAttendance: boolean; createdAt: number }
    expect(againBody.myAttendance).toBe(true)
    expect(againBody.createdAt).toBe(body.createdAt)
    expect(markCount('was-there', REQUESTER)).toBe(1)
  })

  it('refuses attendance on an upcoming hike', async () => {
    hike('upcoming-attendance', 5)
    finishRegistration(REQUESTER)

    const response = await markPast(REQUESTER, 'upcoming-attendance')
    expect(response.status).toBe(409)
    expect(markCount('upcoming-attendance', REQUESTER)).toBe(0)
  })

  it('lets a member confirm on a past hike whose status is not open', async () => {
    hike('cancelled-attendance', 5, Date.now() - DAY_MS)
    run(db, `UPDATE trips SET status = 'cancelled' WHERE id = ?`, 'cancelled-attendance')

    const response = await markPast(REQUESTER, 'cancelled-attendance')
    expect(response.status).toBe(200)
    expect(markCount('cancelled-attendance', REQUESTER)).toBe(1)
  })

  it('lets a signed-in member without finished registration confirm on a past hike', async () => {
    hike('no-registration', 5, Date.now() - DAY_MS)

    const response = await markPast(REQUESTER, 'no-registration')
    expect(response.status).toBe(200)
    expect(markCount('no-registration', REQUESTER)).toBe(1)
  })

  it('shows the confirmation on the Past Hikes list for a member who never joined the hike', async () => {
    hike('past-list', 5, Date.now() - DAY_MS)

    const marked = await markPast(REQUESTER, 'past-list')
    expect(marked.status).toBe(200)

    const list = await tripsApp(db, { sub: REQUESTER, email: REQUESTER_EMAIL }).request(
      '/api/trips?scope=past',
      {},
      ENV,
      background().executionCtx,
    )
    expect(list.status).toBe(200)
    const body = (await list.json()) as {
      items: { id: string; myAttendance?: boolean; myRsvpStatus?: string | null }[]
    }
    const row = body.items.find((item) => item.id === 'past-list')
    expect(row?.myAttendance).toBe(true)
    expect(row?.myRsvpStatus ?? null).toBeNull()
    expect(statusOf('past-list', REQUESTER)).toBeUndefined()
  })

  it('keeps the leader attendance endpoint closed to regular members', async () => {
    hike('leader-only', 5, Date.now() - DAY_MS)
    finishRegistration(REQUESTER)
    RSVP('leader-only', REQUESTER, 'accepted')

    const bg = background()
    const response = await tripsApp(db, { sub: REQUESTER, email: REQUESTER_EMAIL }).request(
      '/api/trips/leader-only/attendees/' + REQUESTER,
      { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'checked_in' }) },
      ENV,
      bg.executionCtx,
    )
    await Promise.all(bg.pending)

    expect(response.status).toBe(403)
    expect(markCount('leader-only', REQUESTER)).toBe(0)
  })
})

describe('GET /api/trips/:id on a past hike', () => {
  it('clears requests and waitlist places once the hike has started', async () => {
    hike('past', 5, Date.now() - DAY_MS)
    RSVP('past', REQUESTER, 'pending')
    RSVP('past', HOLDER, 'waiting')

    const response = await tripsApp(db, ORGANIZER).request('/api/trips/past', {}, ENV)

    expect(response.status).toBe(200)
    expect(statusOf('past', REQUESTER)).toBeUndefined()
    expect(statusOf('past', HOLDER)).toBeUndefined()
  })
})

describe('waitlist offers', () => {
  const offerOf = (tripId: string, sub: string) => {
    const row = (
      db.prepare(`SELECT offer_expires_at FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`) as unknown as {
        get(...values: unknown[]): { offer_expires_at: number | bigint | null } | undefined
      }
    ).get(tripId, sub)
    return row?.offer_expires_at == null ? null : Number(row.offer_expires_at)
  }

  it('offers a freed place to the next waiting hiker and lets them claim it', async () => {
    hike('offer', 1)
    RSVP('offer', HOLDER, 'accepted')
    RSVP('offer', REQUESTER, 'waiting')

    const mail = stubEmail()
    const bg = background()
    const drop = await tripsApp(db, { sub: HOLDER, email: 'holder@example.com' }).request(
      '/api/trips/offer/join',
      { method: 'DELETE' },
      ENV,
      bg.executionCtx,
    )
    await Promise.all(bg.pending)

    expect(drop.status).toBe(200)
    // The place is held, not handed over: the hiker still has to claim it.
    expect(statusOf('offer', REQUESTER)).toBe('waiting')
    const expiresAt = offerOf('offer', REQUESTER)
    expect(expiresAt).toBeGreaterThan(Date.now() + 23 * 3_600_000)
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 24 * 3_600_000)
    expect(notificationsFor(REQUESTER)).toMatchObject([
      { type: 'waitlist_offer', title: 'A place is open: Hike offer', link: '/schedule/offer?claim=waitlist' },
    ])
    expect(sentEmails(mail).map((email) => email.subject)).toContain('A place is open: Hike offer')

    const claimMail = stubEmail()
    const claimBg = background()
    const claim = await tripsApp(db, { sub: REQUESTER, email: REQUESTER_EMAIL }).request(
      '/api/trips/offer/waitlist/claim',
      { method: 'POST' },
      ENV,
      claimBg.executionCtx,
    )
    await Promise.all(claimBg.pending)

    expect(claim.status).toBe(200)
    expect(statusOf('offer', REQUESTER)).toBe('accepted')
    expect(offerOf('offer', REQUESTER)).toBeNull()
    expect(sentEmails(claimMail).map((email) => email.subject)).toContain('A place opened up: Hike offer')
    expect(notificationsFor(REQUESTER).map((notice) => notice.type)).toContain('waitlist_promoted')
  })

  it('sends an opted-in promotion on WhatsApp', async () => {
    hike('wa-offer', 1)
    RSVP('wa-offer', REQUESTER, 'waiting')
    run(db, `UPDATE hikers SET phone = ?, whatsapp_opt_in = 1 WHERE sub = ?`, '+971500000000', REQUESTER)
    run(
      db,
      `UPDATE rsvps SET offer_expires_at = ? WHERE trip_id = ? AND hiker_sub = ?`,
      Date.now() + 3_600_000,
      'wa-offer',
      REQUESTER,
    )

    const mail = stubEmail()
    const bg = background()
    const response = await tripsApp(db, { sub: REQUESTER, email: REQUESTER_EMAIL }).request(
      '/api/trips/wa-offer/waitlist/claim',
      { method: 'POST' },
      WA_ENV,
      bg.executionCtx,
    )
    await Promise.all(bg.pending)

    expect(response.status).toBe(200)
    const whatsapp = mail.mock.calls.find((call) => String(call[0]).includes('sent.dm')) as unknown as [string, RequestInit]
    const body = JSON.parse(String(whatsapp[1].body)) as {
      to: string[]
      template: { id: string; parameters: { message: string } }
    }
    expect(body.to).toEqual(['+971500000000'])
    expect(body.template.id).toBe('reminder-template')
    expect(body.template.parameters.message).toContain('off the waitlist')
  })

  it('moves an expired offer on to the next hiker when the page is read', async () => {
    hike('expiry', 1)
    RSVP('expiry', REQUESTER, 'waiting')
    RSVP('expiry', NEXT, 'waiting')
    const past = Date.now() - 1000
    db.exec(`UPDATE rsvps SET offer_expires_at = ${past}, created_at = 100 WHERE trip_id = 'expiry' AND hiker_sub = '${REQUESTER}'`)
    db.exec(`UPDATE rsvps SET created_at = 200 WHERE trip_id = 'expiry' AND hiker_sub = '${NEXT}'`)

    stubEmail()
    const bg = background()
    const response = await tripsApp(db, ORGANIZER).request('/api/trips/expiry', {}, ENV, bg.executionCtx)
    await Promise.all(bg.pending)

    expect(response.status).toBe(200)
    // Missing the window gives up the waitlist place, and the next hiker is
    // offered it in the same pass.
    expect(statusOf('expiry', REQUESTER)).toBe('cancelled')
    expect(statusOf('expiry', NEXT)).toBe('waiting')
    expect(offerOf('expiry', NEXT)).toBeGreaterThan(Date.now())
    expect(notificationsFor(REQUESTER)).toMatchObject([
      { type: 'waitlist_offer_expired', title: 'Waitlist offer expired: Hike expiry' },
    ])
    expect(notificationsFor(NEXT)).toMatchObject([
      { type: 'waitlist_offer', title: 'A place is open: Hike expiry' },
    ])
  })

  it('tells a waiting hiker their place in the queue', async () => {
    hike('queue', 1)
    RSVP('queue', HOLDER, 'accepted')
    RSVP('queue', REQUESTER, 'waiting')
    RSVP('queue', NEXT, 'waiting')
    db.exec(`UPDATE rsvps SET created_at = 100 WHERE trip_id = 'queue' AND hiker_sub = '${REQUESTER}'`)
    db.exec(`UPDATE rsvps SET created_at = 200 WHERE trip_id = 'queue' AND hiker_sub = '${NEXT}'`)

    const response = await tripsApp(db, { sub: NEXT, email: 'next@example.com' }).request('/api/trips/queue', {}, ENV)

    expect(response.status).toBe(200)
    const body = (await response.json()) as { myRsvpStatus: string; myWaitlistPosition: number | null }
    expect(body.myRsvpStatus).toBe('waiting')
    expect(body.myWaitlistPosition).toBe(2)
  })
})
