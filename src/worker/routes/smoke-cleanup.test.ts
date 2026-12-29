import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext } from '../env'
import { sqliteD1 } from '../test-d1'
import { smokeCleanup } from './smoke-cleanup'

const ENV = {
  APP_ORIGIN: 'http://localhost',
  MASTER_ADMIN_EMAIL: 'master@example.com',
  ADMIN_EMAILS: 'admin@example.com',
} as never
const ORIGIN = { Origin: 'http://localhost', 'content-type': 'application/json' }
const MASTER = { sub: 'master-sub', email: 'master@example.com' }
const ADMIN = { sub: 'admin-sub', email: 'admin@example.com' }
const RUN_ID = 'run-abc12345'
const SMOKE_SUB = 'local-smoke'
const SMOKE_TRIP = 'smoke-trip'
const EMAIL = `attendance-smoke+${RUN_ID}@example.com`
const TITLE = `SMOKE TEST attendance flow ${RUN_ID}`

function app(user: { sub: string; email: string }, db: DatabaseSync) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', user as never)
    await next()
  })
  hono.route('/api/admin', smokeCleanup)
  return hono
}

function cleanup(db: DatabaseSync, user: { sub: string; email: string }, body: Record<string, unknown>) {
  return app(user, db).request(
    '/api/admin/smoke/cleanup',
    { method: 'POST', headers: ORIGIN, body: JSON.stringify(body) },
    ENV,
  )
}

function count(db: DatabaseSync, sql: string, ...binds: unknown[]) {
  return (db.prepare(sql).get(...binds) as { n: number }).n
}

async function seededDb() {
  const db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const at = Date.now()
  const run = (sql: string, ...binds: unknown[]) => db.prepare(sql).run(...binds)

  for (const [sub, name, email] of [
    ['control-sub', 'Real Member', 'real@example.com'],
    [SMOKE_SUB, `Attendance Smoke ${RUN_ID}`, EMAIL],
  ] as const) {
    run(
      `INSERT INTO hikers (sub, name, email, hue, registration_complete, created_at, updated_at)
       VALUES (?, ?, ?, 140, 1, ?, ?)`,
      sub,
      name,
      email,
      at,
      at,
    )
  }
  run(
    `INSERT INTO local_credentials (sub, email, display_name, password_hash, created_at, updated_at)
     VALUES (?, ?, ?, 'hash', ?, ?)`,
    SMOKE_SUB,
    EMAIL,
    `Attendance Smoke ${RUN_ID}`,
    at,
    at,
  )
  run(
    `INSERT INTO local_sessions (token_hash, sub, expires_at, created_at) VALUES ('token-hash', ?, ?, ?)`,
    SMOKE_SUB,
    at + 1_000_000,
    at,
  )
  for (const [id, title, organizer] of [
    ['control-trip', 'Real Community Hike', 'master-sub'],
    [SMOKE_TRIP, TITLE, 'master-sub'],
  ] as const) {
    run(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, approval_required, created_at, updated_at)
       VALUES (?, '', ?, ?, 'hike', ?, ?, 10, 'open', 0, ?, ?)`,
      id,
      organizer,
      title,
      at - 86_400_000,
      at - 86_400_000 + 3_600_000,
      at,
      at,
    )
  }
  run(
    `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
     VALUES ('smoke-claim-1', ?, ?, 'attendance_verification', 'rejected', 'Was not on the list', ?, ?, 'master@example.com')`,
    SMOKE_TRIP,
    SMOKE_SUB,
    at,
    at,
  )
  run(
    `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
     VALUES ('smoke-claim-2', ?, ?, 'attendance_verification', 'pending', NULL, ?, NULL, NULL)`,
    SMOKE_TRIP,
    SMOKE_SUB,
    at + 1,
  )
  run(
    `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
     VALUES ('control-claim', 'control-trip', 'control-sub', 'attendance_verification', 'pending', NULL, ?, NULL, NULL)`,
    at,
  )
  run(`INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES ('att-1', ?, ?, ?)`, SMOKE_TRIP, SMOKE_SUB, at)
  run(
    `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, note, recorded_by, recorded_at, updated_at, source)
     VALUES (?, ?, 'present', 'Admin-verified attendance', 'master@example.com', ?, ?, 'attendance_verification')`,
    SMOKE_TRIP,
    SMOKE_SUB,
    at,
    at,
  )
  run(
    `INSERT INTO trip_attendance_changes (id, trip_id, hiker_sub, from_status, to_status, reason, changed_by, changed_at)
     VALUES ('change-1', ?, ?, 'present', 'revoked', 'Smoke test', 'master@example.com', ?)`,
    SMOKE_TRIP,
    SMOKE_SUB,
    at,
  )
  const notification = (id: string, recipientSub: string, role: string, title: string, body: string, extra: Record<string, unknown> = {}) =>
    run(
      `INSERT INTO notifications
         (id, recipient_sub, recipient_role, type, title, body, link, created_at, read_at, request_type, request_id, request_status, resolved_at)
       VALUES (?, ?, ?, 'test', ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
      id,
      recipientSub,
      role,
      title,
      body,
      String(extra.link ?? '/'),
      at,
      extra.requestType ?? null,
      extra.requestId ?? null,
      extra.requestStatus ?? null,
      extra.resolvedAt ?? null,
    )
  notification('member-notification', SMOKE_SUB, 'member', 'Attendance not verified', 'Not approved', {
    link: `/schedule/${SMOKE_TRIP}`,
  })
  notification(
    'req:attendance_verification:smoke-claim-2',
    'admins',
    'admin',
    'Attendance verification pending',
    `"${TITLE}" attendance is waiting.`,
    {
      requestType: 'attendance_verification',
      requestId: 'smoke-claim-2',
      requestStatus: 'pending',
      resolvedAt: null,
    },
  )
  notification(
    'new-member-notification',
    'master@example.com',
    'admin',
    `New member: Attendance Smoke ${RUN_ID}`,
    `Attendance Smoke ${RUN_ID} (${EMAIL}) joined the community.`,
    { link: `/hikers/${SMOKE_SUB}` },
  )
  notification('control-notification', 'control-sub', 'member', 'Control note', 'Keep this')
  run(
    `INSERT INTO hall_recognitions (id, member_sub, category, award_key, title, achieved_at, status, reference, created_at, updated_at)
     VALUES ('smoke-hall', ?, 'leaders', 'leaders-1', 'Trail Leader', ?, 'hidden', 'smoke-ref', ?, ?)`,
    SMOKE_SUB,
    at,
    at,
    at,
  )
  run(
    `INSERT INTO hall_recognitions (id, member_sub, category, award_key, title, achieved_at, status, reference, created_at, updated_at)
     VALUES ('control-hall', 'control-sub', 'leaders', 'leaders-1', 'Trail Leader', ?, 'published', 'control-ref', ?, ?)`,
    at,
    at,
    at,
  )
  run(
    `INSERT INTO hall_events (id, actor_sub, action, target_type, target_id, detail, created_at)
     VALUES ('smoke-hall-event', 'master-sub', 'awarded', 'recognition', 'smoke-hall', 'Trail Leader', ?)`,
    at,
  )
  run(
    `INSERT INTO hall_events (id, actor_sub, action, target_type, target_id, detail, created_at)
     VALUES ('control-hall-event', 'master-sub', 'awarded', 'recognition', 'control-hall', 'Trail Leader', ?)`,
    at,
  )
  return db
}

describe('master-admin smoke cleanup', () => {
  it('is master-only, same-origin, dry-run safe and refuses mismatched records', async () => {
    const db = await seededDb()
    expect((await cleanup(db, ADMIN, { runId: RUN_ID, tripId: SMOKE_TRIP })).status).toBe(403)
    expect(
      (
        await app(MASTER, db).request(
          '/api/admin/smoke/cleanup',
          { method: 'POST', headers: { ...ORIGIN, Origin: 'https://evil.example' }, body: JSON.stringify({ runId: RUN_ID }) },
          ENV,
        )
      ).status,
    ).toBe(403)

    const dryRun = await cleanup(db, MASTER, { dryRun: true })
    expect(dryRun.status).toBe(200)
    expect(await dryRun.json()).toEqual({ ok: true, dryRun: true })
    expect(count(db, `SELECT COUNT(*) AS n FROM hikers WHERE sub = ?`, SMOKE_SUB)).toBe(1)
    expect(count(db, `SELECT COUNT(*) AS n FROM trips WHERE id = ?`, SMOKE_TRIP)).toBe(1)

    const wrongTrip = await cleanup(db, MASTER, { runId: RUN_ID, tripId: 'control-trip' })
    expect(wrongTrip.status).toBe(400)
    expect(await wrongTrip.json()).toMatchObject({ error: 'trip_mismatch' })
    const wrongMember = await cleanup(db, MASTER, { runId: RUN_ID, memberSub: 'control-sub' })
    expect(wrongMember.status).toBe(400)
    expect(await wrongMember.json()).toMatchObject({ error: 'member_mismatch' })
    expect(count(db, `SELECT COUNT(*) AS n FROM trips WHERE id = ?`, SMOKE_TRIP)).toBe(1)
    expect(count(db, `SELECT COUNT(*) AS n FROM hikers WHERE sub = ?`, SMOKE_SUB)).toBe(1)
  })

  it('removes only the marked member, hike, requests, attendance and notifications', async () => {
    const db = await seededDb()
    const response = await cleanup(db, MASTER, { runId: RUN_ID, memberSub: SMOKE_SUB, tripId: SMOKE_TRIP })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, dryRun: false, memberFound: true, tripFound: true })

    expect(count(db, `SELECT COUNT(*) AS n FROM hikers WHERE sub = ?`, SMOKE_SUB)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM hikers WHERE sub = 'control-sub'`)).toBe(1)
    expect(count(db, `SELECT COUNT(*) AS n FROM hall_recognitions WHERE member_sub = ?`, SMOKE_SUB)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM hall_recognitions WHERE member_sub = 'control-sub'`)).toBe(1)
    expect(count(db, `SELECT COUNT(*) AS n FROM hall_events WHERE target_id = 'smoke-hall'`)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM hall_events WHERE target_id = 'control-hall'`)).toBe(1)
    expect(count(db, `SELECT COUNT(*) AS n FROM local_credentials WHERE sub = ?`, SMOKE_SUB)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM local_sessions WHERE sub = ?`, SMOKE_SUB)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM trips WHERE id = ?`, SMOKE_TRIP)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM trips WHERE id = 'control-trip'`)).toBe(1)
    expect(count(db, `SELECT COUNT(*) AS n FROM ascent_claims WHERE hiker_sub = ?`, SMOKE_SUB)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM ascent_claims WHERE id = 'control-claim'`)).toBe(1)
    expect(count(db, `SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = ?`, SMOKE_TRIP)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM trip_attendance_status WHERE trip_id = ?`, SMOKE_TRIP)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM trip_attendance_changes WHERE trip_id = ?`, SMOKE_TRIP)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM notifications WHERE id IN ('member-notification','req:attendance_verification:smoke-claim-2','new-member-notification')`)).toBe(0)
    expect(count(db, `SELECT COUNT(*) AS n FROM notifications WHERE id = 'control-notification'`)).toBe(1)

    // The cleanup is idempotent.
    const again = await cleanup(db, MASTER, { runId: RUN_ID, tripId: SMOKE_TRIP })
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ ok: true, dryRun: false, memberFound: false, tripFound: false })
  })

  it('hands only the marked disposable hike to the marked smoke member', async () => {
    const db = await seededDb()
    const call = (user: { sub: string; email: string }, body: Record<string, unknown>) =>
      app(user, db).request(
        '/api/admin/smoke/hike-organizer',
        { method: 'POST', headers: ORIGIN, body: JSON.stringify(body) },
        ENV,
      )

    expect((await call(ADMIN, { runId: RUN_ID, tripId: SMOKE_TRIP })).status).toBe(403)
    const wrongTrip = await call(MASTER, { runId: RUN_ID, tripId: 'control-trip' })
    expect(wrongTrip.status).toBe(400)
    expect(await wrongTrip.json()).toMatchObject({ error: 'trip_mismatch' })
    const wrongMember = await call(MASTER, { runId: RUN_ID, tripId: SMOKE_TRIP, memberSub: 'control-sub' })
    expect(wrongMember.status).toBe(400)
    expect(await wrongMember.json()).toMatchObject({ error: 'member_mismatch' })

    const response = await call(MASTER, { runId: RUN_ID, tripId: SMOKE_TRIP, memberSub: SMOKE_SUB })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true, tripId: SMOKE_TRIP, organizerSub: SMOKE_SUB })
    const trip = db.prepare(`SELECT organizer_sub, host_sub, lead_sub FROM trips WHERE id = ?`).get(SMOKE_TRIP) as Record<string, string>
    expect(trip).toEqual({ organizer_sub: SMOKE_SUB, host_sub: SMOKE_SUB, lead_sub: SMOKE_SUB })
    expect((db.prepare(`SELECT organizer_sub FROM trips WHERE id = 'control-trip'`).get() as { organizer_sub: string }).organizer_sub).toBe('master-sub')
  })
})
