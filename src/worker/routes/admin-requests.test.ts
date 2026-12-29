import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext } from '../env'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { adminRequests } from './admin-requests'
import { trips } from './trips'
import { loadPassport } from '../passport'
import { syncMemberHall } from '../hall'
import { background } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = {
  APP_ORIGIN: 'http://localhost',
  ADMIN_EMAILS: 'admin@example.com',
  MASTER_ADMIN_EMAIL: 'master@example.com',
} as never
const EMAIL_ENV = {
  APP_ORIGIN: 'http://localhost',
  ADMIN_EMAILS: 'admin@example.com',
  MASTER_ADMIN_EMAIL: 'master@example.com',
  RESEND_API_KEY: 'test-key',
} as never
const ORIGIN = { Origin: 'http://localhost', 'content-type': 'application/json' }
const TRAIL_ID = 'trail-requests'

let db: DatabaseSync

function run(sql: string, ...binds: unknown[]) {
  ;(db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)
}

function app(user: { sub: string; email: string }) {
  const d1 = sqliteD1(db)
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', d1)
    c.set('user', user as never)
    await next()
  })
  hono.route('/api/admin/requests', adminRequests)
  hono.route('/api/trips', trips)
  return hono
}

const admin = { sub: 'admin-sub', email: 'admin@example.com' }
const master = { sub: 'master-sub', email: 'master@example.com' }
const member = { sub: 'amina', email: 'amina@example.com' }

async function request(
  user: { sub: string; email: string },
  path: string,
  init: RequestInit = {},
  ctx?: ExecutionContext,
  env: never = ENV,
) {
  return app(user).request(path, init, env, ctx)
}

async function getCentre(user: { sub: string; email: string }, query = '') {
  const response = await request(user, `/api/admin/requests${query}`)
  return { status: response.status, body: (await response.json()) as any }
}

async function submitAttendance(
  sub: string,
  tripId: string,
  env: never = ENV,
  ctx?: ExecutionContext,
) {
  return request(
    { sub, email: `${sub}@example.com` },
    `/api/trips/${tripId}/attendance`,
    { method: 'POST', headers: ORIGIN, body: '{}' },
    ctx,
    env,
  )
}

function stubEmail() {
  const mock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response('{"id":"email-1"}', { status: 200 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

const sentEmails = (mock: ReturnType<typeof stubEmail>) =>
  mock.mock.calls.map((call) => {
    const [, init] = call as unknown as [string, RequestInit]
    return JSON.parse(String(init.body)) as { to: string[]; subject: string; text: string }
  })

afterEach(() => vi.unstubAllGlobals())

function attendanceRequestId(tripId: string, sub: string) {
  return (
    db
      .prepare(`SELECT id FROM ascent_claims WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification'`)
      .get(tripId, sub) as { id: string }
  ).id
}

async function decideVerification(
  id: string,
  body: Record<string, unknown>,
  user = admin,
  env: never = ENV,
) {
  return request(
    user,
    `/api/admin/requests/attendance_verification/${id}`,
    {
      method: 'PATCH',
      headers: ORIGIN,
      body: JSON.stringify(body),
    },
    undefined,
    env,
  )
}

function pastHike(id: string) {
  const meetAt = Date.now() - DAY_MS
  run(
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, approval_required, created_at, updated_at)
     VALUES (?, ?, 'organizer', ?, 'hike', ?, ?, 10, 'open', 0, ?, ?)`,
    id,
    TRAIL_ID,
    `Past Hike ${id}`,
    meetAt,
    meetAt + 3_600_000,
    meetAt,
    meetAt,
  )
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const at = Date.now()
  for (const [sub, name, membership] of [
    ['organizer', 'Organizer', null],
    ['amina', 'Amina Hiker', 'AN001'],
    ['bilal', 'Bilal Hiker', 'AN002'],
  ] as const) {
    run(
      `INSERT INTO hikers (sub, name, hue, email, membership_number, registration_complete, created_at, updated_at)
       VALUES (?, ?, 140, ?, ?, 1, ?, ?)`,
      sub,
      name,
      `${sub}@example.com`,
      membership,
      at,
      at,
    )
  }
  run(
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
     VALUES (?, 'organizer', 'Request Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
    TRAIL_ID,
    at,
    at,
  )
  pastHike('past-1')
  pastHike('past-2')
})

describe('Admin Requests & Notifications Centre', () => {
  it('lets only admins and master admins read the centre', async () => {
    expect((await getCentre(member)).status).toBe(403)
    expect((await getCentre(admin)).status).toBe(200)
    expect((await getCentre(master)).status).toBe(200)
  })

  it('shows join requests and pending stories in the same centre and keeps counts aligned with the bell', async () => {
    const meetAt = Date.now() + DAY_MS
    run(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, approval_required, created_at, updated_at)
       VALUES ('future-approval', ?, 'organizer', 'Approval Hike', 'hike', ?, ?, 10, 'open', 1, ?, ?)`,
      TRAIL_ID,
      meetAt,
      meetAt + 3_600_000,
      meetAt,
      meetAt,
    )
    run(
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at)
       VALUES ('rsvp-pending', 'future-approval', 'amina', 'pending', ?)`,
      Date.now(),
    )
    run(
      `INSERT INTO achievements (id, author_sub, title, category, status, created_at, updated_at)
       VALUES ('story-pending', 'amina', 'My Story', 'hiking_memories', 'pending', ?, ?)`,
      Date.now(),
      Date.now(),
    )

    const centre = await getCentre(admin)
    const types = new Set(centre.body.items.map((entry: any) => entry.type))
    expect(types.has('join_request')).toBe(true)
    expect(types.has('achievement')).toBe(true)
    expect(centre.body.counts.pending).toBe(2)
    const summary = await (await request(admin, '/api/admin/requests/summary')).json() as { pendingCount: number }
    expect(summary.pendingCount).toBe(centre.body.counts.pending)

    const filtered = await getCentre(admin, '?type=join_request')
    expect(filtered.body.items).toHaveLength(1)
    expect(filtered.body.items[0].type).toBe('join_request')
  })

  it('shows a member past-hike claim in the admin request centre', async () => {
    const claim = await request(member, '/api/trips/past-1/claim', {
      method: 'POST',
      headers: ORIGIN,
      body: '{}',
    })
    expect(claim.status).toBe(200)
    expect(((await claim.json()) as { status: string }).status).toBe('pending')

    const centre = await getCentre(admin)
    const item = centre.body.items.find(
      (entry: any) => entry.type === 'attendance_verification' && entry.record.id === 'past-1',
    )
    expect(item).toBeTruthy()
    expect(item.member.name).toBe('Amina Hiker')
    expect(item.status).toBe('pending')

    const pendingOnly = await getCentre(admin, '?status=rejected')
    expect(
      pendingOnly.body.items.some((entry: any) => entry.type === 'attendance_verification' && entry.record.id === 'past-1'),
    ).toBe(false)
  })

  it('lets Admin and Master Admin retrieve one pending attendance request and removes it after cancellation', async () => {
    expect((await submitAttendance('amina', 'past-1', ENV, background().executionCtx)).status).toBe(200)
    const id = attendanceRequestId('past-1', 'amina')

    for (const user of [admin, master]) {
      const centre = await getCentre(user, '?status=pending&type=attendance_verification')
      expect(centre.status).toBe(200)
      expect(centre.body.items).toMatchObject([
        { type: 'attendance_verification', id, status: 'pending', canApprove: true },
      ])
      expect(centre.body.items).toHaveLength(1)
    }

    const cancelled = await request(member, '/api/trips/past-1/attendance', {
      method: 'DELETE',
      headers: ORIGIN,
    })
    expect(cancelled.status).toBe(200)

    for (const user of [admin, master]) {
      const centre = await getCentre(user, '?status=pending&type=attendance_verification')
      expect(centre.body.items).toHaveLength(0)
      expect(centre.body.notifications.some((entry: any) => entry.requestId === id)).toBe(false)
    }
  })

  it('filters attendance requests by status and type combinations and hides orphan attendance notifications', async () => {
    pastHike('past-3')
    expect((await submitAttendance('amina', 'past-1', ENV, background().executionCtx)).status).toBe(200)
    expect((await submitAttendance('amina', 'past-2', ENV, background().executionCtx)).status).toBe(200)
    expect((await submitAttendance('amina', 'past-3', ENV, background().executionCtx)).status).toBe(200)
    const pendingId = attendanceRequestId('past-1', 'amina')
    const rejectedId = attendanceRequestId('past-2', 'amina')
    const approvedId = attendanceRequestId('past-3', 'amina')
    expect((await decideVerification(rejectedId, { action: 'reject' })).status).toBe(200)
    expect((await decideVerification(approvedId, { action: 'approve' })).status).toBe(200)
    run(
      `INSERT INTO achievements (id, author_sub, title, category, status, created_at, updated_at)
       VALUES ('story-filter', 'amina', 'Filter Story', 'hiking_memories', 'pending', ?, ?)`,
      Date.now(),
      Date.now(),
    )
    // A stale notification whose request row is gone must not appear in the centre.
    run(
      `INSERT INTO notifications (id, recipient_sub, recipient_role, type, title, body, link, created_at, request_type, request_id, request_status, resolved_at)
       VALUES ('req:attendance_verification:orphan', 'admins', 'admin', 'attendance_verification_request', 'Orphan request', '', '', ?, 'attendance_verification', 'orphan', 'pending', NULL)`,
      Date.now(),
    )

    const allAttendance = await getCentre(admin, '?type=attendance_verification')
    expect(allAttendance.body.items.map((entry: any) => `${entry.status}:${entry.id}`).sort()).toEqual(
      [`approved:${approvedId}`, `pending:${pendingId}`, `rejected:${rejectedId}`].sort(),
    )
    expect(allAttendance.body.notifications.every((entry: any) => entry.requestType === 'attendance_verification')).toBe(true)
    expect(allAttendance.body.notifications.some((entry: any) => entry.requestId === 'orphan')).toBe(false)

    const pendingAttendance = await getCentre(admin, '?status=pending&type=attendance_verification')
    expect(pendingAttendance.body.items.map((entry: any) => entry.id)).toEqual([pendingId])
    expect(pendingAttendance.body.notifications.some((entry: any) => entry.requestId === 'orphan')).toBe(false)
    expect(pendingAttendance.body.notifications.every((entry: any) => entry.requestStatus === 'pending')).toBe(true)

    const approvedAttendance = await getCentre(admin, '?status=approved&type=attendance_verification')
    expect(approvedAttendance.body.items.map((entry: any) => entry.id)).toEqual([approvedId])
    expect(approvedAttendance.body.notifications.every((entry: any) => entry.requestStatus === 'approved')).toBe(true)

    const rejectedAttendance = await getCentre(admin, '?status=rejected&type=attendance_verification')
    expect(rejectedAttendance.body.items.map((entry: any) => entry.id)).toEqual([rejectedId])
    expect(rejectedAttendance.body.notifications.every((entry: any) => entry.requestStatus === 'rejected')).toBe(true)

    const resolvedAttendance = await getCentre(admin, '?status=resolved&type=attendance_verification')
    expect(resolvedAttendance.body.items).toHaveLength(0)

    const pendingAllTypes = await getCentre(admin, '?status=pending')
    expect(pendingAllTypes.body.items.some((entry: any) => entry.id === pendingId)).toBe(true)
    expect(pendingAllTypes.body.items.some((entry: any) => entry.type === 'achievement' && entry.id === 'story-filter')).toBe(true)
    expect(pendingAllTypes.body.items.some((entry: any) => entry.id === approvedId || entry.id === rejectedId)).toBe(false)
  })

  it('lets an admin resolve a general notification and keeps it in history', async () => {
    run(
      `INSERT INTO notifications (id, recipient_sub, recipient_role, type, title, body, link, created_at)
       VALUES ('general-1', 'admin@example.com', 'admin', 'notice', 'Community notice', 'Please check this.', '', ?)`,
      Date.now(),
    )
    const before = await getCentre(admin)
    expect(before.body.notifications.some((entry: any) => entry.id === 'general-1')).toBe(true)

    const resolved = await request(admin, '/api/admin/requests/notifications/general-1/resolve', {
      method: 'PATCH',
      headers: ORIGIN,
    })
    expect(resolved.status).toBe(200)
    const current = db.prepare(`SELECT resolved_at, read_at FROM notifications WHERE id = 'general-1'`).get() as any
    expect(current.resolved_at).toBeGreaterThan(0)
    expect(current.read_at).toBeGreaterThan(0)

    const resolvedList = await getCentre(admin, '?status=resolved')
    expect(resolvedList.body.notifications.some((entry: any) => entry.id === 'general-1')).toBe(true)
  })
})

describe('revoking or correcting an approved attendance verification', () => {
  it('revokes an approved verification with a reason, audit entry and badge recalculation', async () => {
    const at = Date.now()
    run(`UPDATE trips SET completed_at = meet_at WHERE id = 'past-1'`)
    run(
      `INSERT INTO hall_milestones (key, category, label, threshold, sort, active, updated_at)
       VALUES ('hikes-test-1', 'hikes', 'First Verified Hike', 1, 0, 1, ?)`,
      at,
    )
    expect((await submitAttendance('amina', 'past-1')).status).toBe(200)
    const id = attendanceRequestId('past-1', 'amina')
    expect((await decideVerification(id, { action: 'approve' })).status).toBe(200)
    expect(
      db.prepare(`SELECT status, source FROM trip_attendance_status WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get(),
    ).toMatchObject({ status: 'present', source: 'attendance_verification' })

    // Give the member the matching awards so the recalculation is visible.
    await syncMemberHall(sqliteD1(db), 'amina', 'system:test')
    await loadPassport(sqliteD1(db), 'amina')
    const badgeBefore = db
      .prepare(`SELECT revoked_at FROM passport_achievements WHERE hiker_sub = 'amina' AND key = 'first-hike'`)
      .get() as { revoked_at: number | null }
    expect(badgeBefore.revoked_at).toBeNull()
    expect(
      (db.prepare(`SELECT status FROM hall_recognitions WHERE member_sub = 'amina' AND award_key = 'hikes-test-1'`).get() as {
        status: string
      }).status,
    ).not.toBe('revoked')

    const response = await decideVerification(id, {
      action: 'revoke',
      reason: 'Approved the wrong hiker by mistake',
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, status: 'revoked', attendance: 'removed' })

    expect(
      db.prepare(`SELECT status, note, reviewed_by FROM ascent_claims WHERE id = ?`).get(id),
    ).toMatchObject({
      status: 'revoked',
      note: 'Approved the wrong hiker by mistake',
      reviewed_by: 'admin@example.com',
    })
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as {
        n: number
      }).n,
    ).toBe(0)
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM trip_attendance_status WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as {
        n: number
      }).n,
    ).toBe(0)
    expect(
      db.prepare(`SELECT from_status, to_status, reason, changed_by FROM trip_attendance_changes WHERE trip_id = 'past-1'`).get(),
    ).toMatchObject({
      from_status: 'present',
      to_status: 'revoked',
      reason: 'Approved the wrong hiker by mistake',
      changed_by: 'admin@example.com',
    })
    const audit = db
      .prepare(`SELECT action, details FROM audit_log WHERE target_id = 'past-1' AND action = 'trip.attendance_verification_revoked'`)
      .get() as { action: string; details: string }
    expect(audit.action).toBe('trip.attendance_verification_revoked')
    expect(String(audit.details)).toContain('Approved the wrong hiker by mistake')

    const badge = db
      .prepare(`SELECT revoked_at, revoke_reason FROM passport_achievements WHERE hiker_sub = 'amina' AND key = 'first-hike'`)
      .get() as { revoked_at: number | null; revoke_reason: string | null }
    expect(badge.revoked_at).toBeGreaterThan(0)
    expect(String(badge.revoke_reason)).toContain('Attendance verification revoked')
    expect(
      (db.prepare(`SELECT status FROM hall_recognitions WHERE member_sub = 'amina' AND award_key = 'hikes-test-1'`).get() as {
        status: string
      }).status,
    ).toBe('revoked')

    const memberNotice = db
      .prepare(`SELECT title FROM notifications WHERE recipient_sub = 'amina' AND type = 'attendance_rejected'`)
      .get() as { title: string }
    expect(memberNotice.title).toBe('Attendance verification revoked')
    expect(
      db.prepare(`SELECT request_status, title FROM notifications WHERE id = ?`).get(`req:attendance_verification:${id}`),
    ).toMatchObject({ request_status: 'rejected', title: 'Attendance verification revoked' })

    const rejected = await getCentre(admin, '?type=attendance_verification&status=rejected')
    const revokedItem = rejected.body.items.find((entry: any) => entry.id === id)
    expect(revokedItem?.status).toBe('rejected')
    expect(revokedItem?.details.some((detail: { value: string }) => detail.value === 'Approved the wrong hiker by mistake')).toBe(true)

    const memberDetail = await request(member, '/api/trips/past-1', {}, background().executionCtx)
    expect(memberDetail.status).toBe(200)
    expect(await memberDetail.json()).toMatchObject({
      myAttendanceVerification: 'rejected',
      myAttendanceVerificationReason: 'Approved the wrong hiker by mistake',
    })

    // The member can ask again after a revocation; the revoked row stays as history.
    const again = await submitAttendance('amina', 'past-1')
    expect(again.status).toBe(200)
    expect(await again.json()).toMatchObject({ ok: true, verificationStatus: 'pending' })
    const statuses = db
      .prepare(
        `SELECT status FROM ascent_claims WHERE trip_id = 'past-1' AND hiker_sub = 'amina' AND request_type = 'attendance_verification'`,
      )
      .all() as { status: string }[]
    expect(statuses.map((row) => row.status).sort()).toEqual(['pending', 'revoked'])
  })

  it('keeps rejected history on resubmit and shows an optional rejection reason to the member', async () => {
    expect((await submitAttendance('amina', 'past-1')).status).toBe(200)
    const firstId = attendanceRequestId('past-1', 'amina')
    const rejected = await decideVerification(firstId, {
      action: 'reject',
      reason: 'No record of you on the trail',
    })
    expect(rejected.status).toBe(200)
    expect(
      db.prepare(`SELECT status, note FROM ascent_claims WHERE id = ?`).get(firstId),
    ).toMatchObject({ status: 'rejected', note: 'No record of you on the trail' })

    // The member sees the reason on the trip page and in the notification.
    const detail = await request(member, '/api/trips/past-1', {}, background().executionCtx)
    expect(detail.status).toBe(200)
    expect(await detail.json()).toMatchObject({
      myAttendance: false,
      myAttendanceVerification: 'rejected',
      myAttendanceVerificationReason: 'No record of you on the trail',
    })
    expect(
      (
        db
          .prepare(
            `SELECT body FROM notifications WHERE recipient_sub = 'amina' AND type = 'attendance_rejected' ORDER BY created_at DESC`,
          )
          .get() as { body: string }
      ).body,
    ).toContain('No record of you on the trail')

    // Resubmitting adds a new pending row and keeps the rejected row.
    const again = await submitAttendance('amina', 'past-1')
    expect(again.status).toBe(200)
    expect(await again.json()).toMatchObject({ ok: true, verificationStatus: 'pending' })
    const rows = db
      .prepare(
        `SELECT id, status, note FROM ascent_claims WHERE trip_id = 'past-1' AND hiker_sub = 'amina' AND request_type = 'attendance_verification' ORDER BY created_at ASC`,
      )
      .all() as { id: string; status: string; note: string | null }[]
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ id: firstId, status: 'rejected', note: 'No record of you on the trail' })
    expect(rows[1]?.status).toBe('pending')
    expect(rows[1]?.id).not.toBe(firstId)

    // While the new request is pending the member sees pending, not the old reason.
    const pendingDetail = await request(member, '/api/trips/past-1', {}, background().executionCtx)
    expect(await pendingDetail.json()).toMatchObject({
      myAttendanceVerification: 'pending',
      myAttendanceVerificationReason: null,
    })

    // The admin centre lists the old rejected request beside the new pending one.
    const centre = await getCentre(admin)
    const forHike = centre.body.items.filter(
      (entry: any) => entry.type === 'attendance_verification' && entry.record.id === 'past-1',
    )
    expect(forHike).toHaveLength(2)
    expect(
      forHike.some(
        (entry: any) =>
          entry.status === 'rejected' &&
          entry.details.some((item: { label: string; value: string }) =>
            item.label === 'Rejection reason' && item.value === 'No record of you on the trail',
          ),
      ),
    ).toBe(true)
    expect(forHike.some((entry: any) => entry.status === 'pending')).toBe(true)
  })

  it('approves the existing attendance row when a pending legacy hike_credit row collides, and hides the legacy duplicate', async () => {
    expect((await submitAttendance('amina', 'past-1')).status).toBe(200)
    const attendanceId = attendanceRequestId('past-1', 'amina')
    const legacyId = 'legacy-pending-credit'
    run(
      `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
       VALUES (?, 'past-1', 'amina', 'hike_credit', 'pending', NULL, ?, NULL, NULL)`,
      legacyId,
      Date.now() + 5000,
    )

    // The pending list shows only the current attendance row, not the skipped legacy duplicate.
    const before = await getCentre(admin, '?type=attendance_verification&status=pending')
    expect(before.body.items.map((entry: any) => entry.id)).toEqual([attendanceId])
    const summary = (await (await request(admin, '/api/admin/requests/summary')).json()) as { pendingCount: number }
    expect(summary.pendingCount).toBe(before.body.counts.pending)

    // Approving the visible row or the legacy id decides the existing attendance row without a UNIQUE error.
    const approved = await decideVerification(legacyId, { action: 'approve' })
    expect(approved.status).toBe(200)
    expect(await approved.json()).toMatchObject({ ok: true, status: 'approved' })

    expect(
      db.prepare(`SELECT request_type, status FROM ascent_claims WHERE id = ?`).get(attendanceId),
    ).toMatchObject({ request_type: 'attendance_verification', status: 'accepted' })
    // The skipped legacy row stays intact as history.
    expect(
      db.prepare(`SELECT request_type, status FROM ascent_claims WHERE id = ?`).get(legacyId),
    ).toMatchObject({ request_type: 'hike_credit', status: 'pending' })
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as {
        n: number
      }).n,
    ).toBe(1)

    const pendingAfter = await getCentre(admin, '?type=attendance_verification&status=pending')
    expect(pendingAfter.body.items).toHaveLength(0)
    const approvedAfter = await getCentre(admin, '?type=attendance_verification&status=approved')
    expect(approvedAfter.body.items.map((entry: any) => entry.id)).toEqual([attendanceId])
    const summaryAfter = (await (await request(admin, '/api/admin/requests/summary')).json()) as { pendingCount: number }
    expect(summaryAfter.pendingCount).toBe(pendingAfter.body.counts.pending)
  })

  it('allows a rejection with no reason', async () => {
    expect((await submitAttendance('amina', 'past-1')).status).toBe(200)
    const id = attendanceRequestId('past-1', 'amina')
    const rejected = await decideVerification(id, { action: 'reject' })
    expect(rejected.status).toBe(200)
    expect(
      db.prepare(`SELECT status, note FROM ascent_claims WHERE id = ?`).get(id),
    ).toMatchObject({ status: 'rejected', note: null })
    const detail = await request(member, '/api/trips/past-1', {}, background().executionCtx)
    expect(await detail.json()).toMatchObject({
      myAttendanceVerification: 'rejected',
      myAttendanceVerificationReason: null,
    })
  })

  it('requires a reason and an admin, and refuses requests that are not approved', async () => {
    expect((await submitAttendance('amina', 'past-1')).status).toBe(200)
    const id = attendanceRequestId('past-1', 'amina')
    expect((await decideVerification(id, { action: 'revoke', reason: 'Not yet approved' })).status).toBe(409)
    expect((await decideVerification(id, { action: 'revoke', reason: 'No' }, member)).status).toBe(403)
    expect((await decideVerification(id, { action: 'approve' })).status).toBe(200)

    const noReason = await decideVerification(id, { action: 'revoke', reason: '   ' })
    expect(noReason.status).toBe(400)
    expect((await noReason.json()) as { error: string }).toMatchObject({ error: 'reason_required' })
    expect((db.prepare(`SELECT status FROM ascent_claims WHERE id = ?`).get(id) as { status: string }).status).toBe('accepted')
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as {
        n: number
      }).n,
    ).toBe(1)
  })

  it('keeps a leader-verified present mark on revoke and refuses to correct it here', async () => {
    const at = Date.now()
    run(`UPDATE trips SET completed_at = meet_at WHERE id = 'past-2'`)
    run(
      `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at, source)
       VALUES ('past-2', 'amina', 'present', NULL, 'organizer', ?, ?, 'leader')`,
      at,
      at,
    )
    expect((await submitAttendance('amina', 'past-2')).status).toBe(200)
    const id = attendanceRequestId('past-2', 'amina')
    expect((await decideVerification(id, { action: 'approve' })).status).toBe(200)
    expect(
      db.prepare(`SELECT status, source, recorded_by FROM trip_attendance_status WHERE trip_id = 'past-2' AND hiker_sub = 'amina'`).get(),
    ).toMatchObject({ status: 'present', source: 'leader', recorded_by: 'organizer' })

    const blocked = await decideVerification(id, {
      action: 'correct',
      status: 'late',
      reason: 'Try to change the leader mark',
    })
    expect(blocked.status).toBe(409)
    expect((await blocked.json()) as { error: string }).toMatchObject({ error: 'leader_verified' })

    const revoked = await decideVerification(id, { action: 'revoke', reason: 'Request withdrawn after the leader mark' })
    expect(revoked.status).toBe(200)
    expect(((await revoked.json()) as { attendance: string }).attendance).toBe('kept_leader_verified')
    expect(
      db.prepare(`SELECT status, source FROM trip_attendance_status WHERE trip_id = 'past-2' AND hiker_sub = 'amina'`).get(),
    ).toMatchObject({ status: 'present', source: 'leader' })
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'past-2' AND hiker_sub = 'amina'`).get() as {
        n: number
      }).n,
    ).toBe(1)
  })

  it('corrects an approved verification to a new mark with a reason and change history', async () => {
    run(`UPDATE trips SET completed_at = meet_at WHERE id = 'past-1'`)
    expect((await submitAttendance('amina', 'past-1')).status).toBe(200)
    const id = attendanceRequestId('past-1', 'amina')
    expect((await decideVerification(id, { action: 'approve' })).status).toBe(200)

    const toLate = await decideVerification(id, { action: 'correct', status: 'late', reason: 'Arrived late' })
    expect(toLate.status).toBe(200)
    expect(await toLate.json()).toMatchObject({ ok: true, status: 'corrected', attendance: 'corrected' })
    expect(
      db.prepare(`SELECT status, source FROM trip_attendance_status WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get(),
    ).toMatchObject({ status: 'late', source: 'attendance_verification' })
    expect((db.prepare(`SELECT status FROM ascent_claims WHERE id = ?`).get(id) as { status: string }).status).toBe('accepted')
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as {
        n: number
      }).n,
    ).toBe(1)
    expect(
      (db.prepare(`SELECT action FROM audit_log WHERE target_id = 'past-1' AND action = 'trip.attendance_verification_corrected'`).get() as {
        action: string
      }).action,
    ).toBe('trip.attendance_verification_corrected')
    expect(
      db.prepare(`SELECT from_status, to_status, reason FROM trip_attendance_changes WHERE trip_id = 'past-1' ORDER BY rowid DESC LIMIT 1`).get(),
    ).toMatchObject({ from_status: 'present', to_status: 'late', reason: 'Arrived late' })

    const toNotArrived = await decideVerification(id, {
      action: 'correct',
      status: 'not_arrived',
      reason: 'Did not attend after all',
    })
    expect(toNotArrived.status).toBe(200)
    expect((db.prepare(`SELECT status FROM ascent_claims WHERE id = ?`).get(id) as { status: string }).status).toBe('revoked')
    expect(
      (db.prepare(`SELECT status FROM trip_attendance_status WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as {
        status: string
      }).status,
    ).toBe('not_arrived')
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as {
        n: number
      }).n,
    ).toBe(0)
  })
})

describe('approval and rejection decisions', () => {
  it('approves without a completed marker, records the reviewer, and updates Passport and Hall', async () => {
    const at = Date.now()
    run(
      `INSERT INTO hall_milestones (key, category, label, threshold, sort, active, updated_at)
       VALUES ('hikes-approval-test', 'hikes', 'First Verified Hike', 1, 0, 1, ?)`,
      at,
    )
    expect((await submitAttendance('amina', 'past-1', ENV, background().executionCtx)).status).toBe(200)
    const id = attendanceRequestId('past-1', 'amina')

    const response = await decideVerification(id, { action: 'approve' }, master)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { status: string; reviewedBy: string; reviewedAt: number }
    expect(body).toMatchObject({ status: 'approved', reviewedBy: 'master@example.com' })
    expect(body.reviewedAt).toBeGreaterThan(0)

    const claim = db
      .prepare(`SELECT status, note, reviewed_at, reviewed_by FROM ascent_claims WHERE id = ?`)
      .get(id) as { status: string; note: string | null; reviewed_at: number; reviewed_by: string }
    expect(claim).toMatchObject({ status: 'accepted', note: null, reviewed_by: 'master@example.com' })
    expect(claim.reviewed_at).toBeGreaterThan(0)
    const mark = db
      .prepare(`SELECT status, source, recorded_by, recorded_at FROM trip_attendance_status WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`)
      .get() as { status: string; source: string; recorded_by: string; recorded_at: number }
    expect(mark).toMatchObject({ status: 'present', source: 'attendance_verification', recorded_by: 'master@example.com' })
    expect(mark.recorded_at).toBeGreaterThan(0)
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as { n: number }).n,
    ).toBe(1)

    // Passport counts the approved attendance even though the trip has no completed marker.
    expect(
      (db.prepare(`SELECT completed_at FROM trips WHERE id = 'past-1'`).get() as { completed_at: number | null }).completed_at,
    ).toBeNull()
    const passportData = await loadPassport(sqliteD1(db), 'amina')
    expect(passportData.stats.hikes).toBe(1)
    expect(passportData.stats.distanceKm).toBe(8)
    expect(passportData.hikes.some((hike) => hike.tripId === 'past-1' && hike.source === 'attendance')).toBe(true)
    expect(passportData.badges.some((badge) => badge.key === 'first-hike' && badge.earnedOn !== null)).toBe(true)
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hall_recognitions WHERE member_sub = 'amina' AND award_key = 'hikes-approval-test'`).get() as { n: number }).n,
    ).toBe(1)

    // A second decision is refused and the approval did not duplicate attendance.
    const again = await decideVerification(id, { action: 'approve' })
    expect(again.status).toBe(409)
    expect(((await again.json()) as { error: string }).error).toBe('already_reviewed')
    const tap = await submitAttendance('amina', 'past-1', ENV, background().executionCtx)
    expect(tap.status).toBe(200)
    expect(await tap.json()).toMatchObject({ ok: true, myAttendance: true, verificationStatus: 'approved' })
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE trip_id = 'past-1' AND hiker_sub = 'amina' AND request_type = 'attendance_verification'`).get() as { n: number }).n,
    ).toBe(1)
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as { n: number }).n,
    ).toBe(1)

    const detail = await request(member, '/api/trips/past-1', {}, background().executionCtx)
    expect(await detail.json()).toMatchObject({ myAttendance: true, myAttendanceVerification: 'approved' })
  })

  it('approves a member with a long id at two hike milestones without a reference collision', async () => {
    const at = Date.now()
    const longSub = '7f0e7d65-1234-4abc-8def-0123456789ab'
    run(
      `INSERT INTO hikers (sub, name, hue, email, membership_number, registration_complete, created_at, updated_at)
       VALUES (?, 'Long Id Hiker', 140, ?, 'AN900', 1, ?, ?)`,
      longSub,
      `${longSub}@example.com`,
      at,
      at,
    )
    pastHike('past-long-1')
    pastHike('past-long-2')
    run(
      `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
       VALUES ('trail-long-extra', 'organizer', 'Extra Trail', 'RAK', 9, 400, 190, 'moderate', ?, ?)`,
      at,
      at,
    )
    run(`UPDATE trips SET trail_id = 'trail-long-extra' WHERE id = 'past-long-2'`)
    // These two default milestones share the same truncated reference stem for
    // this long member id unless the reference includes a hash of the full key.
    run(`UPDATE hall_milestones SET threshold = 1 WHERE key = 'explorers-10'`)
    run(`UPDATE hall_milestones SET threshold = 2 WHERE key = 'explorers-25'`)
    run(
      `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at, source)
       VALUES ('past-long-2', ?, 'present', NULL, 'organizer', ?, ?, 'leader')`,
      longSub,
      at,
      at,
    )
    expect((await submitAttendance(longSub, 'past-long-1', ENV, background().executionCtx)).status).toBe(200)
    const id = attendanceRequestId('past-long-1', longSub)

    const response = await decideVerification(id, { action: 'approve' }, master)
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, status: 'approved' })
    const refs = db
      .prepare(`SELECT reference FROM hall_recognitions WHERE member_sub = ? ORDER BY award_key`)
      .all(longSub) as { reference: string }[]
    expect(refs).toHaveLength(2)
    expect(new Set(refs.map((row) => row.reference)).size).toBe(2)
  })

  it('rejects without verified attendance and records the reviewer, timestamp and member status', async () => {
    expect((await submitAttendance('amina', 'past-1', ENV, background().executionCtx)).status).toBe(200)
    const id = attendanceRequestId('past-1', 'amina')

    const response = await decideVerification(
      id,
      { action: 'reject', reason: 'Not on the roster' },
      master,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { status: string; reviewedBy: string; reviewedAt: number }
    expect(body).toMatchObject({ status: 'rejected', reviewedBy: 'master@example.com' })
    expect(body.reviewedAt).toBeGreaterThan(0)

    const claim = db
      .prepare(`SELECT status, note, reviewed_at, reviewed_by FROM ascent_claims WHERE id = ?`)
      .get(id) as { status: string; note: string | null; reviewed_at: number; reviewed_by: string }
    expect(claim).toMatchObject({ status: 'rejected', note: 'Not on the roster', reviewed_by: 'master@example.com' })
    expect(claim.reviewed_at).toBeGreaterThan(0)
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as { n: number }).n,
    ).toBe(0)
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM trip_attendance_status WHERE trip_id = 'past-1' AND hiker_sub = 'amina'`).get() as { n: number }).n,
    ).toBe(0)
    expect((await loadPassport(sqliteD1(db), 'amina')).stats.hikes).toBe(0)

    const detail = await request(member, '/api/trips/past-1', {}, background().executionCtx)
    expect(await detail.json()).toMatchObject({
      myAttendance: false,
      myAttendanceVerification: 'rejected',
      myAttendanceVerificationReason: 'Not on the roster',
    })
  })

  it('keeps leader-verified Late attendance when approving', async () => {
    pastHike('past-3')
    const at = Date.now()
    run(
      `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at, source)
       VALUES ('past-3', 'amina', 'late', NULL, 'organizer', ?, ?, 'leader')`,
      at,
      at,
    )
    expect((await submitAttendance('amina', 'past-3', ENV, background().executionCtx)).status).toBe(200)
    const id = attendanceRequestId('past-3', 'amina')
    expect((await decideVerification(id, { action: 'approve' })).status).toBe(200)
    expect(
      db.prepare(`SELECT status, source, recorded_by FROM trip_attendance_status WHERE trip_id = 'past-3' AND hiker_sub = 'amina'`).get(),
    ).toMatchObject({ status: 'late', source: 'leader', recorded_by: 'organizer' })
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = 'past-3' AND hiker_sub = 'amina'`).get() as { n: number }).n,
    ).toBe(1)
  })
})

describe('attendance verification emails', () => {
  it('emails admins on a new request and emails the member when rejected with the reason', async () => {
    const mail = stubEmail()
    const bg = background()
    expect((await submitAttendance('amina', 'past-1', EMAIL_ENV, bg.executionCtx)).status).toBe(200)
    await Promise.all(bg.pending)

    let emails = sentEmails(mail)
    expect(emails.map((email) => email.to)).toEqual([['admin@example.com'], ['master@example.com']])
    expect(emails[0]).toMatchObject({
      subject: 'New attendance verification request: Past Hike past-1',
    })
    expect(emails[0]?.text).toContain('Amina Hiker')
    expect(emails[0]?.text).toContain('http://localhost/admin/requests?request=attendance_verification')

    const id = attendanceRequestId('past-1', 'amina')
    const rejected = await decideVerification(
      id,
      { action: 'reject', reason: 'No record of you on the trail' },
      admin,
      EMAIL_ENV,
    )
    expect(rejected.status).toBe(200)
    emails = sentEmails(mail)
    expect(emails).toHaveLength(3)
    expect(emails[2]).toMatchObject({
      to: ['amina@example.com'],
      subject: 'Attendance not verified: Past Hike past-1',
    })
    expect(emails[2]?.text).toContain('Reason: No record of you on the trail')
    expect(emails[2]?.text).toContain('http://localhost/schedule/past-1')
  })

  it('emails the member when attendance is approved', async () => {
    const mail = stubEmail()
    const bg = background()
    expect((await submitAttendance('amina', 'past-1', EMAIL_ENV, bg.executionCtx)).status).toBe(200)
    await Promise.all(bg.pending)

    const id = attendanceRequestId('past-1', 'amina')
    expect((await decideVerification(id, { action: 'approve' }, admin, EMAIL_ENV)).status).toBe(200)
    const emails = sentEmails(mail)
    expect(emails).toHaveLength(3)
    expect(emails[2]).toMatchObject({
      to: ['amina@example.com'],
      subject: 'Attendance verified: Past Hike past-1',
    })
    expect(emails[2]?.text).toContain('has been verified')
  })
})

describe('repairing failed attendance approvals', () => {
  it('restores the member notification, audit, Hall and Passport awards once', async () => {
    const at = Date.now()
    run(`UPDATE trips SET completed_at = meet_at WHERE id = 'past-1'`)
    run(
      `INSERT INTO hall_milestones (key, category, label, threshold, sort, active, updated_at)
       VALUES ('hikes-test-1', 'hikes', 'First Verified Hike', 1, 0, 1, ?)`,
      at,
    )
    // State left by an approval that saved the claim and attendance before failing.
    run(
      `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, created_at, reviewed_at, reviewed_by)
       VALUES ('failed-1', 'past-1', 'amina', 'attendance_verification', 'accepted', ?, ?, 'admin@example.com')`,
      at,
      at,
    )
    run(`INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES ('failed-att', 'past-1', 'amina', ?)`, at)
    run(
      `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at, source)
       VALUES ('past-1', 'amina', 'present', 'Admin-verified attendance', 'admin@example.com', ?, ?, 'attendance_verification')`,
      at,
      at,
    )

    const repair = (user = admin) =>
      request(
        user,
        '/api/admin/requests/attendance_verification/repair',
        { method: 'POST', headers: ORIGIN, body: JSON.stringify({ requestIds: ['failed-1'] }) },
        undefined,
        EMAIL_ENV,
      )

    expect((await repair(member)).status).toBe(403)
    const mail = stubEmail()
    const first = await repair()
    expect(first.status).toBe(200)
    const firstBody = (await first.json()) as any
    expect(firstBody).toMatchObject({
      ok: true,
      missingRequestIds: [],
      counts: { notificationsCreated: 1, auditsCreated: 1, emailsSent: 1 },
    })
    expect(firstBody.items[0]).toMatchObject({ notification: 'created', audit: 'created', email: 'sent' })

    expect(
      db
        .prepare(`SELECT type, title, body, link FROM notifications WHERE recipient_sub = 'amina' AND type = 'attendance_verified'`)
        .get(),
    ).toMatchObject({
      type: 'attendance_verified',
      title: 'Attendance verified',
      body: 'Your attendance for "Past Hike past-1" has been verified.',
      link: '/schedule/past-1',
    })
    expect(
      db
        .prepare(`SELECT action, target_type, target_id, target_label, details FROM audit_log WHERE action = 'trip.attendance_verified'`)
        .get(),
    ).toMatchObject({ action: 'trip.attendance_verified', target_type: 'trip', target_id: 'past-1', target_label: 'Past Hike past-1' })
    expect(String((db.prepare(`SELECT details FROM audit_log WHERE action = 'trip.attendance_verified'`).get() as { details: string }).details)).toContain('"hikerSub":"amina"')
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hall_recognitions WHERE member_sub = 'amina' AND award_key = 'hikes-test-1'`).get() as { n: number }).n,
    ).toBe(1)
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM passport_achievements WHERE hiker_sub = 'amina' AND key = 'first-hike'`).get() as { n: number }).n,
    ).toBe(1)
    expect(sentEmails(mail)).toHaveLength(1)
    expect(sentEmails(mail)[0]).toMatchObject({ to: ['amina@example.com'], subject: 'Attendance verified: Past Hike past-1' })

    const second = await repair()
    expect(second.status).toBe(200)
    const secondBody = (await second.json()) as any
    expect(secondBody).toMatchObject({
      ok: true,
      counts: { notificationsCreated: 0, auditsCreated: 0, emailsSent: 0 },
    })
    expect(secondBody.items[0]).toMatchObject({ notification: 'exists', audit: 'exists', email: 'skipped_existing' })
    expect(sentEmails(mail)).toHaveLength(1)
    expect((db.prepare(`SELECT COUNT(*) AS n FROM notifications WHERE recipient_sub = 'amina' AND type = 'attendance_verified'`).get() as { n: number }).n).toBe(1)
    expect((db.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'trip.attendance_verified'`).get() as { n: number }).n).toBe(1)
  })
})
