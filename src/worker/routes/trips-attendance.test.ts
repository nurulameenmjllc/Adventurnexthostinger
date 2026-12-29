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

const ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key', MASTER_ADMIN_EMAIL: 'organizer@example.com' } as never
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
    stubEmail()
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

  it('emails admins once for a new attendance verification request', async () => {
    hike('attendance-email', 5, Date.now() - DAY_MS)
    const mail = stubEmail()
    const firstBg = background()
    const first = await tripsApp(db, { sub: REQUESTER, email: REQUESTER_EMAIL }).request(
      '/api/trips/attendance-email/attendance',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
      ENV,
      firstBg.executionCtx,
    )
    await Promise.all(firstBg.pending)

    expect(first.status).toBe(200)
    const emails = sentEmails(mail)
    expect(emails).toHaveLength(1)
    expect(emails[0]).toMatchObject({
      to: ['organizer@example.com'],
      subject: 'New attendance verification request: Hike attendance-email',
    })
    const body = JSON.parse(String((mail.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as { text: string }
    expect(body.text).toContain('Requester')
    expect(body.text).toContain('http://localhost/admin/requests?request=attendance_verification')

    // A duplicate tap on an already pending request does not email admins again.
    const secondBg = background()
    const second = await tripsApp(db, { sub: REQUESTER, email: REQUESTER_EMAIL }).request(
      '/api/trips/attendance-email/attendance',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
      ENV,
      secondBg.executionCtx,
    )
    await Promise.all(secondBg.pending)
    expect(second.status).toBe(200)
    expect(sentEmails(mail)).toHaveLength(1)
  })

  it('lets a regular member confirm their own attendance on a past hike without a completed marker', async () => {
    hike('was-there', 5, Date.now() - DAY_MS)
    finishRegistration(REQUESTER)

    const response = await markPast(REQUESTER, 'was-there')
    expect(response.status).toBe(200)
    const body = (await response.json()) as { ok: boolean; myAttendance: boolean; verificationStatus: string }
    expect(body).toMatchObject({ ok: true, myAttendance: false, verificationStatus: 'pending' })
    expect(markCount('was-there', REQUESTER)).toBe(0)
    // A pending request was created.
    const reqCount = Number(
      (
        db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification' AND status = 'pending'`) as unknown as {
          get(...values: unknown[]): { n: number } | undefined
        }
      ).get('was-there', REQUESTER)?.n ?? 0,
    )
    expect(reqCount).toBe(1)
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
    const refreshedBody = (await refreshed.json()) as { myAttendance: boolean; myAttendanceVerification: string | null }
    expect(refreshedBody.myAttendance).toBe(false)
    expect(refreshedBody.myAttendanceVerification).toBe('pending')

    // A second tap is blocked from adding another mark and keeps the first time.
    const again = await markPast(REQUESTER, 'was-there')
    expect(again.status).toBe(200)
    const againBody = (await again.json()) as { ok: boolean; myAttendance: boolean; verificationStatus: string }
    expect(againBody).toMatchObject({ ok: true, myAttendance: false, verificationStatus: 'pending' })
    // Still only one pending request.
    const reqCount2 = Number(
      (
        db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification'`) as unknown as {
          get(...values: unknown[]): { n: number } | undefined
        }
      ).get('was-there', REQUESTER)?.n ?? 0,
    )
    expect(reqCount2).toBe(1)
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
    const reqCount = Number(
      (
        db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification'`) as unknown as {
          get(...values: unknown[]): { n: number } | undefined
        }
      ).get('cancelled-attendance', REQUESTER)?.n ?? 0,
    )
    expect(reqCount).toBe(1)
  })

  it('lets a signed-in member without finished registration confirm on a past hike', async () => {
    hike('no-registration', 5, Date.now() - DAY_MS)

    const response = await markPast(REQUESTER, 'no-registration')
    expect(response.status).toBe(200)
    const reqCount = Number(
      (
        db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification'`) as unknown as {
          get(...values: unknown[]): { n: number } | undefined
        }
      ).get('no-registration', REQUESTER)?.n ?? 0,
    )
    expect(reqCount).toBe(1)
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
      items: { id: string; myAttendance?: boolean; myAttendanceVerification?: string | null; myRsvpStatus?: string | null }[]
    }
    const row = body.items.find((item) => item.id === 'past-list')
    expect(row?.myAttendance).toBe(false)
    expect(row?.myAttendanceVerification).toBe('pending')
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

describe('DELETE /api/trips/:id/attendance', () => {
  const mark = async (sub: string, tripId: string) => {
    stubEmail()
    const bg = background()
    const response = await tripsApp(db, { sub, email: `${sub}@example.com` }).request(
      `/api/trips/${tripId}/attendance`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
      ENV,
      bg.executionCtx,
    )
    await Promise.all(bg.pending)
    return response
  }
  const cancel = async (sub: string, tripId: string, options?: { path?: string; body?: Record<string, unknown> }) => {
    const bg = background()
    const response = await tripsApp(db, { sub, email: `${sub}@example.com` }).request(
      `/api/trips/${tripId}/attendance${options?.path ?? ''}`,
      {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(options?.body ?? {}),
      },
      ENV,
      bg.executionCtx,
    )
    await Promise.all(bg.pending)
    return response
  }
  const markCount = (tripId: string, sub?: string) =>
    Number(
      (
        db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE trip_id = ? AND request_type = 'attendance_verification'${sub ? ' AND hiker_sub = ?' : ''}`) as unknown as {
          get(...values: unknown[]): { n: number } | undefined
        }
      ).get(...(sub ? [tripId, sub] : [tripId]))?.n ?? 0,
    )

  it('cancels a pending request, updates the count, and lets them resubmit', async () => {
    hike('cancel-own', 5, Date.now() - DAY_MS)
    expect((await mark(REQUESTER, 'cancel-own')).status).toBe(200)
    expect((await mark(HOLDER, 'cancel-own')).status).toBe(200)
    expect(markCount('cancel-own')).toBe(2)

    const response = await cancel(REQUESTER, 'cancel-own')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, myAttendance: false })
    expect(markCount('cancel-own', REQUESTER)).toBe(0)
    expect(markCount('cancel-own', HOLDER)).toBe(1)
    expect(markCount('cancel-own')).toBe(1)

    // The other member's pending request stays untouched.
    const detail = await tripsApp(db, ORGANIZER).request('/api/trips/cancel-own', {}, ENV)
    expect(detail.status).toBe(200)
    const detailBody = (await detail.json()) as { myAttendance: boolean; myAttendanceVerification: string | null }
    expect(detailBody.myAttendance).toBe(false)
    expect(detailBody.myAttendanceVerification).toBeNull()

    const ownDetail = await tripsApp(db, { sub: REQUESTER, email: REQUESTER_EMAIL }).request(
      '/api/trips/cancel-own',
      {},
      ENV,
    )
    const ownDetailBody = (await ownDetail.json()) as { myAttendance: boolean; myAttendanceVerification: string | null }
    expect(ownDetailBody.myAttendance).toBe(false)
    expect(ownDetailBody.myAttendanceVerification).toBeNull()

    const list = await tripsApp(db, { sub: REQUESTER, email: REQUESTER_EMAIL }).request(
      '/api/trips?scope=past',
      {},
      ENV,
    )
    const listBody = (await list.json()) as { items: { id: string; myAttendance?: boolean; myAttendanceVerification?: string | null }[] }
    expect(listBody.items.find((item) => item.id === 'cancel-own')?.myAttendance).toBe(false)
    expect(listBody.items.find((item) => item.id === 'cancel-own')?.myAttendanceVerification).toBeNull()

    const again = await mark(REQUESTER, 'cancel-own')
    expect(again.status).toBe(200)
    expect(await again.json()).toMatchObject({ ok: true, myAttendance: false, verificationStatus: 'pending' })
    expect(markCount('cancel-own', REQUESTER)).toBe(1)
    expect(markCount('cancel-own')).toBe(2)
  })

  it('removes the shared admin notification when a pending request is cancelled', async () => {
    hike('cancel-notify', 5, Date.now() - DAY_MS)
    expect((await mark(REQUESTER, 'cancel-notify')).status).toBe(200)
    const claimId = (
      db.prepare(`SELECT id FROM ascent_claims WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification'`).get('cancel-notify', REQUESTER) as { id: string }
    ).id
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE id = ?`).get(`req:attendance_verification:${claimId}`) as { n: number }).n,
    ).toBe(1)

    const response = await cancel(REQUESTER, 'cancel-notify')
    expect(response.status).toBe(200)
    expect(markCount('cancel-notify', REQUESTER)).toBe(0)
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE id = ?`).get(`req:attendance_verification:${claimId}`) as { n: number }).n,
    ).toBe(0)
  })

  it('cannot cancel another member request, even when a target is supplied', async () => {
    hike('cancel-other', 5, Date.now() - DAY_MS)
    expect((await mark(REQUESTER, 'cancel-other')).status).toBe(200)
    expect((await mark(HOLDER, 'cancel-other')).status).toBe(200)

    const response = await cancel(REQUESTER, 'cancel-other', {
      path: `?hikerSub=${HOLDER}`,
      body: { hikerSub: HOLDER },
    })
    expect(response.status).toBe(200)
    expect(markCount('cancel-other', REQUESTER)).toBe(0)
    expect(markCount('cancel-other', HOLDER)).toBe(1)
    expect(markCount('cancel-other')).toBe(1)
  })

  it('is harmless when the member has no pending request', async () => {
    hike('cancel-none', 5, Date.now() - DAY_MS)
    expect((await mark(HOLDER, 'cancel-none')).status).toBe(200)

    const response = await cancel(REQUESTER, 'cancel-none')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, myAttendance: false })
    expect(markCount('cancel-none')).toBe(1)
  })

  it('refuses to cancel on an upcoming hike and keeps any stored request', async () => {
    hike('cancel-upcoming', 5)
    run(
      db,
      `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by) VALUES ('upcoming-req', 'cancel-upcoming', ?, 'attendance_verification', 'pending', NULL, ?, NULL, NULL)`,
      REQUESTER,
      Date.now(),
    )

    const response = await cancel(REQUESTER, 'cancel-upcoming')
    expect(response.status).toBe(409)
    expect(markCount('cancel-upcoming', REQUESTER)).toBe(1)
  })

  it('keeps a hike leader verified present or late attendance and blocks cancellation', async () => {
    for (const status of ['present', 'late']) {
      const tripId = `leader-${status}`
      hike(tripId, 5, Date.now() - DAY_MS)
      expect((await mark(REQUESTER, tripId)).status).toBe(200)
      run(
        db,
        `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at)
         VALUES (?, ?, ?, NULL, 'leader', ?, ?)`,
        tripId,
        REQUESTER,
        status,
        Date.now(),
        Date.now(),
      )

      const response = await cancel(REQUESTER, tripId)
      expect(response.status).toBe(409)
      const body = (await response.json()) as { error: string; message?: string }
      expect(body.error).toBe('leader_verified')
      expect(body.message).toContain('hike leader')
      expect(markCount(tripId, REQUESTER)).toBe(1)
      const leaderRow = db
        .prepare(`SELECT status FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`)
        .get(tripId, REQUESTER) as { status: string }
      expect(leaderRow.status).toBe(status)
    }
  })

  it('returns not found for a hike that does not exist', async () => {
    const response = await cancel(REQUESTER, 'missing-hike')
    expect(response.status).toBe(404)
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
    // The place is handed over automatically: the hiker is confirmed.
    expect(statusOf('offer', REQUESTER)).toBe('accepted')
    const expiresAt = offerOf('offer', REQUESTER)
    expect(expiresAt).toBeNull()
    expect(notificationsFor(REQUESTER)).toMatchObject([
      { type: 'waitlist_promoted', title: 'Good news! A place has become available and you have been automatically confirmed for Hike offer.', link: '/schedule/offer' },
    ])
    expect(sentEmails(mail).map((email) => email.subject)).toContain('Good news! A place has become available: Hike offer')

    // No claim needed; the hiker is already confirmed.
    expect(statusOf('offer', REQUESTER)).toBe('accepted')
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
    expect(body.template.parameters.message).toContain('automatically confirmed')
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
    // The expired offer is cancelled, and the next hiker is auto-confirmed.
    expect(statusOf('expiry', REQUESTER)).toBe('cancelled')
    expect(statusOf('expiry', NEXT)).toBe('accepted')
    expect(offerOf('expiry', NEXT)).toBeNull()
    expect(notificationsFor(REQUESTER)).toMatchObject([
      { type: 'waitlist_offer_expired', title: 'Waitlist offer expired: Hike expiry' },
    ])
    expect(notificationsFor(NEXT)).toMatchObject([
      { type: 'waitlist_promoted', title: 'Good news! A place has become available and you have been automatically confirmed for Hike expiry.' },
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

describe('DELETE /api/trips/:id/join with leader verification', () => {
  it('keeps the RSVP when a leader verified the member as present or late', async () => {
    for (const status of ['present', 'late']) {
      const tripId = `leave-${status}`
      hike(tripId, 5, Date.now() - DAY_MS)
      RSVP(tripId, REQUESTER, 'checked_in')
      run(
        db,
        `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at)
         VALUES (?, ?, ?, NULL, 'leader', ?, ?)`,
        tripId,
        REQUESTER,
        status,
        Date.now(),
        Date.now(),
      )

      const bg = background()
      const response = await tripsApp(db, { sub: REQUESTER, email: REQUESTER_EMAIL }).request(
        `/api/trips/${tripId}/join`,
        { method: 'DELETE' },
        ENV,
        bg.executionCtx,
      )
      await Promise.all(bg.pending)
      expect(response.status).toBe(409)
      expect(await response.json()).toMatchObject({ error: 'leader_verified' })
      expect(statusOf(tripId, REQUESTER)).toBe('checked_in')
    }
  })
})
