import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { adminManager, forgetStoredAdmins } from '../admin'
import { ensureSchema } from '../db'
import type { AppContext } from '../env'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { hikers } from './hikers'
import { leaderRoutes } from './leader'
import { me } from './me'
import { notifications } from './notifications'
import { passport } from './passport'
import { background, run } from './trips-test-helpers'
import { trips } from './trips'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

/**
 * One Hiker Account. Two Areas. Three Permission Levels.
 *
 * These tests drive the real routes and the real schema for an ordinary hiker,
 * an Admin promoted through the existing Master Admin control, and the Master
 * Admin. The centre of the comparison is not the menu: it is the rows in
 * rsvps, hike_attendance, trip_attendance_status, notifications and
 * passport_achievements, plus the API payloads that read them back.
 */

const MASTER = { sub: 'master', email: 'master@example.com' }
const ADMIN = { sub: 'admin', email: 'admin@example.com' }
const HIKER = { sub: 'hiker', email: 'hiker@example.com' }
const ORGANIZER = { sub: 'organizer', email: 'organizer@example.com' }
const HOLDER = { sub: 'holder', email: 'holder@example.com' }

const USERS = { hiker: HIKER, admin: ADMIN, master: MASTER, organizer: ORGANIZER, holder: HOLDER } as const
type Role = 'hiker' | 'admin' | 'master'

const ENV = {
  APP_ORIGIN: 'http://localhost',
  MASTER_ADMIN_EMAIL: MASTER.email,
  ADMIN_EMAILS: '',
} as never
const TRAIL_ID = 'trail-role-parity'

let db: DatabaseSync

function app(user: { sub: string; email: string }) {
  const d1 = sqliteD1(db)
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', d1)
    c.set('user', user as never)
    await next()
  })
  hono.route('/api/me', me)
  hono.route('/api/passport', passport)
  hono.route('/api/trips', trips)
  hono.route('/api/leader', leaderRoutes)
  hono.route('/api/hikers', hikers)
  hono.route('/api/notifications', notifications)
  hono.route('/api/admin', adminManager)
  return hono
}

async function request(
  who: keyof typeof USERS,
  path: string,
  method = 'GET',
  body?: unknown,
  env: never = ENV,
) {
  const bg = background()
  const response = await app(USERS[who]).request(
    path,
    {
      method,
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
    bg.executionCtx,
  )
  await Promise.all(bg.pending)
  return response
}

function seedTrip(
  id: string,
  options: { meetAt: number; completedAt?: number | null; capacity?: number },
) {
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, completed_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'hike', ?, ?, ?, 'open', ?, ?, ?)`,
    id,
    TRAIL_ID,
    ORGANIZER.sub,
    `Role parity ${id}`,
    options.meetAt,
    options.meetAt + 4 * 3_600_000,
    options.capacity ?? 10,
    options.completedAt ?? null,
    options.meetAt,
    options.meetAt,
  )
}

beforeEach(async () => {
  forgetStoredAdmins()
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  for (const user of [MASTER, ADMIN, HIKER, ORGANIZER, HOLDER]) {
    run(
      db,
      `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at)
       VALUES (?, ?, 140, ?, 1, ?, ?)`,
      user.sub,
      user.sub === 'admin' ? 'Admin Hiker' : user.sub === 'master' ? 'Master Hiker' : `Hiker ${user.sub}`,
      user.email,
      now - 100 * DAY_MS,
      now,
    )
  }
  run(
    db,
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
     VALUES (?, ?, 'Role Parity Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
    TRAIL_ID,
    ORGANIZER.sub,
    now,
    now,
  )

  // Promote the Admin through the same Master Admin route the panel uses.
  const promoted = await request('master', '/api/admin/promote', 'POST', { email: ADMIN.email })
  expect(promoted.status).toBe(200)
})

afterEach(() => db.close())

describe('Admin and Master Admin receive the same hiker treatment as an ordinary hiker', () => {
  const roles: Role[] = ['hiker', 'admin', 'master']

  it('edits profile, appears in the directory and keeps the same identity', async () => {
    for (const role of roles) {
      const before = db.prepare(`SELECT sub, created_at FROM hikers WHERE sub = ?`).get(USERS[role].sub) as {
        sub: string
        created_at: number
      }
      const patched = await request(role, '/api/me', 'PATCH', { bio: `Bio from ${role}` })
      expect(patched.status).toBe(200)
      const meBody = (await (await request(role, '/api/me')).json()) as {
        user: { sub: string; isAdmin: boolean; isMasterAdmin: boolean }
        hiker: { sub: string; bio: string; createdAt: number }
      }
      expect(meBody.user.sub).toBe(USERS[role].sub)
      expect(meBody.hiker.sub).toBe(USERS[role].sub)
      expect(meBody.hiker.bio).toBe(`Bio from ${role}`)
      expect(new Date(meBody.hiker.createdAt).getTime()).toBeLessThanOrEqual(before.created_at + 1000)
      expect(meBody.user.isAdmin).toBe(role !== 'hiker')
      expect(meBody.user.isMasterAdmin).toBe(role === 'master')

      const directory = (await (await request(role, '/api/hikers')).json()) as { items: { sub: string }[] }
      expect(directory.items.some((item) => item.sub === USERS[role].sub)).toBe(true)
      const profile = await request(role, `/api/hikers/${USERS[role].sub}`)
      expect(profile.status).toBe(200)
      expect(((await profile.json()) as { hiker: { sub: string } }).hiker.sub).toBe(USERS[role].sub)
    }
  })

  it('joins, cancels, rejoins and receives the same waitlist promotion and notification', async () => {
    const now = Date.now()
    const results: Record<string, unknown>[] = []

    for (const role of roles) {
      const futureId = `future-${role}`
      const waitId = `wait-${role}`
      seedTrip(futureId, { meetAt: now + 7 * DAY_MS })
      seedTrip(waitId, { meetAt: now + 8 * DAY_MS, capacity: 1 })

      const join = await request(role, `/api/trips/${futureId}/join`, 'POST', {})
      expect(join.status).toBe(200)
      const joined = (await join.json()) as { trip: { myRsvpStatus: string } }
      const rsvpAfterJoin = db
        .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
        .get(futureId, USERS[role].sub) as { status: string }

      const leave = await request(role, `/api/trips/${futureId}/join`, 'DELETE')
      expect(leave.status).toBe(200)
      const rsvpAfterLeave = db
        .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
        .get(futureId, USERS[role].sub) as { status: string } | undefined

      const rejoin = await request(role, `/api/trips/${futureId}/join`, 'POST', {})
      expect(rejoin.status).toBe(200)
      const rejoined = (await rejoin.json()) as { trip: { myRsvpStatus: string } }
      const rsvpAfterRejoin = db
        .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
        .get(futureId, USERS[role].sub) as { status: string }

      // Fill the one place, queue this role, then free the place.
      run(
        db,
        `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at, source) VALUES (?, ?, ?, 'accepted', ?, 'self')`,
        `${waitId}:holder`,
        waitId,
        HOLDER.sub,
        now,
      )
      const queue = await request(role, `/api/trips/${waitId}/join`, 'POST', {})
      expect(queue.status).toBe(200)
      const queued = (await queue.json()) as { trip: { myRsvpStatus: string } }
      expect(queued.trip.myRsvpStatus).toBe('waiting')

      const holderLeave = await request('holder', `/api/trips/${waitId}/join`, 'DELETE')
      expect(holderLeave.status).toBe(200)
      const promotedRow = db
        .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
        .get(waitId, USERS[role].sub) as { status: string }
      const inbox = (await (await request(role, '/api/notifications')).json()) as {
        items: { type: string; title: string; link: string | null }[]
      }
      const notice = inbox.items.find((item) => item.type === 'waitlist_promoted' && item.link === `/schedule/${waitId}`)

      results.push({
        role,
        joinStatus: joined.trip.myRsvpStatus,
        rsvpAfterJoin: rsvpAfterJoin.status,
        leaveStatus: leave.status,
        rsvpAfterLeave: rsvpAfterLeave,
        rejoinStatus: rejoined.trip.myRsvpStatus,
        rsvpAfterRejoin: rsvpAfterRejoin.status,
        queuedStatus: queued.trip.myRsvpStatus,
        promotedStatus: promotedRow.status,
        promotionNotice: notice?.title,
      })
    }

    expect(results).toEqual(
      roles.map((role) => ({
        role,
        joinStatus: 'accepted',
        rsvpAfterJoin: 'accepted',
        leaveStatus: 200,
        rsvpAfterLeave: undefined,
        rejoinStatus: 'accepted',
        rsvpAfterRejoin: 'accepted',
        queuedStatus: 'waiting',
        promotedStatus: 'accepted',
        promotionNotice: `Good news! A place has become available and you have been automatically confirmed for Role parity wait-${role}.`,
      })),
    )
  })

  it('confirms past attendance, keeps leader verification authoritative and earns Passport records', async () => {
    const now = Date.now()
    const results: Record<string, unknown>[] = []

    for (const role of roles) {
      const pastId = `past-${role}`
      seedTrip(pastId, {
        meetAt: now - 2 * DAY_MS,
        completedAt: now - DAY_MS,
      })
      // The member had a place on the hike before it happened.
      run(
        db,
        `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at, source) VALUES (?, ?, ?, 'accepted', ?, 'self')`,
        `${pastId}:${role}`,
        pastId,
        USERS[role].sub,
        now - 3 * DAY_MS,
      )

      const confirm = await request(role, `/api/trips/${pastId}/attendance`, 'POST', {})
      expect(confirm.status).toBe(200)
      const countMarks = () =>
        Number(
          (db
            .prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = ? AND hiker_sub = ?`)
            .get(pastId, USERS[role].sub) as { n: number }).n,
        )
      const countPending = () =>
        Number(
          (db
            .prepare(
              `SELECT COUNT(*) AS n FROM ascent_claims
               WHERE trip_id = ? AND hiker_sub = ? AND request_type = 'attendance_verification' AND status = 'pending'`,
            )
            .get(pastId, USERS[role].sub) as { n: number }).n,
        )
      const afterConfirm = countMarks()
      const pendingAfterConfirm = countPending()
      const direct = role !== 'hiker'

      const cancel = await request(role, `/api/trips/${pastId}/attendance`, 'DELETE')
      expect(cancel.status).toBe(direct ? 409 : 200)
      const afterCancel = countMarks()
      const pendingAfterCancel = countPending()

      const reconfirm = await request(role, `/api/trips/${pastId}/attendance`, 'POST', {})
      expect(reconfirm.status).toBe(200)
      const afterReconfirm = countMarks()
      const pendingAfterReconfirm = countPending()

      // The organiser verifies the member as Present through the leader route.
      const verify = await request('organizer', `/api/leader/hikes/${pastId}/attendance`, 'POST', {
        hikerSub: USERS[role].sub,
        status: 'present',
      })
      expect(verify.status).toBe(200)
      const verified = db
        .prepare(`SELECT status FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`)
        .get(pastId, USERS[role].sub) as { status: string }
      const rsvpVerified = db
        .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
        .get(pastId, USERS[role].sub) as { status: string }

      const blockedAttendanceCancel = await request(role, `/api/trips/${pastId}/attendance`, 'DELETE')
      const blockedLeave = await request(role, `/api/trips/${pastId}/join`, 'DELETE')
      expect(blockedAttendanceCancel.status).toBe(409)
      expect(await blockedAttendanceCancel.json()).toMatchObject({ error: 'leader_verified' })
      expect(blockedLeave.status).toBe(409)
      expect(await blockedLeave.json()).toMatchObject({ error: 'leader_verified' })
      const markKept = countMarks()
      const verifiedKept = db
        .prepare(`SELECT status FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`)
        .get(pastId, USERS[role].sub) as { status: string }

      const passportResponse = await request(role, '/api/passport')
      expect(passportResponse.status).toBe(200)
      const passportBody = (await passportResponse.json()) as {
        stats: { hikes: number }
        hikes: { id: string; tripId?: string }[]
        badges: { key: string }[]
      }
      const firstBadge = passportBody.badges.find((badge) => badge.key === 'first-hike')

      const pastList = (await (await request(role, '/api/trips?scope=past')).json()) as {
        items: { id: string; myAttendance?: boolean }[]
      }
      const listedPast = pastList.items.find((item) => item.id === pastId)

      results.push({
        role,
        confirmed: confirm.status,
        afterConfirm,
        pendingAfterConfirm,
        cancelled: cancel.status,
        afterCancel,
        pendingAfterCancel,
        reconfirmed: reconfirm.status,
        afterReconfirm,
        pendingAfterReconfirm,
        verified: verified.status,
        rsvpVerified: rsvpVerified.status,
        blockedAttendanceCancel: blockedAttendanceCancel.status,
        blockedLeave: blockedLeave.status,
        markKept,
        verifiedKept: verifiedKept.status,
        passportHikes: passportBody.stats.hikes,
        passportHasHike: passportBody.hikes.some((hike) => hike.tripId === pastId),
        firstHikeBadge: Boolean(firstBadge),
        pastListed: listedPast?.myAttendance,
      })
    }

    expect(results).toEqual(
      roles.map((role) => {
        const direct = role !== 'hiker'
        return {
          role,
          confirmed: 200,
          afterConfirm: direct ? 1 : 0,
          pendingAfterConfirm: direct ? 0 : 1,
          cancelled: direct ? 409 : 200,
          afterCancel: direct ? 1 : 0,
          pendingAfterCancel: 0,
          reconfirmed: 200,
          afterReconfirm: direct ? 1 : 0,
          pendingAfterReconfirm: direct ? 0 : 1,
          verified: 'present',
          rsvpVerified: 'checked_in',
          blockedAttendanceCancel: 409,
          blockedLeave: 409,
          markKept: 1,
          verifiedKept: 'present',
          passportHikes: 1,
          passportHasHike: true,
          firstHikeBadge: true,
          pastListed: true,
        }
      }),
    )
  })

  it('lets a hike organiser confirm their own attendance directly without a request', async () => {
    const now = Date.now()
    const pastId = 'past-organizer-self'
    seedTrip(pastId, { meetAt: now - 2 * DAY_MS, completedAt: now - DAY_MS })

    const confirm = await request('organizer', `/api/trips/${pastId}/attendance`, 'POST', {})
    expect(confirm.status).toBe(200)
    expect(await confirm.json()).toMatchObject({ ok: true, myAttendance: true, verificationStatus: 'approved' })
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = ? AND hiker_sub = ?`).get(pastId, ORGANIZER.sub) as {
        n: number
      }).n,
    ).toBe(1)
    expect(
      db.prepare(`SELECT status, source FROM trip_attendance_status WHERE trip_id = ? AND hiker_sub = ?`).get(pastId, ORGANIZER.sub),
    ).toMatchObject({ status: 'present', source: 'self_confirmed' })
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM ascent_claims WHERE trip_id = ? AND hiker_sub = ?`).get(pastId, ORGANIZER.sub) as {
        n: number
      }).n,
    ).toBe(0)
    const passport = (await (await request('organizer', '/api/passport')).json()) as { stats: { hikes: number } }
    expect(passport.stats.hikes).toBe(1)
  })

  it('settles an old pending request when an admin confirms their own attendance directly', async () => {
    const now = Date.now()
    const pastId = 'past-admin-old-pending'
    seedTrip(pastId, { meetAt: now - 2 * DAY_MS, completedAt: now - DAY_MS })
    run(
      db,
      `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, note, created_at, reviewed_at, reviewed_by)
       VALUES ('old-admin-pending', ?, ?, 'attendance_verification', 'pending', NULL, ?, NULL, NULL)`,
      pastId,
      ADMIN.sub,
      now - DAY_MS,
    )
    run(
      db,
      `INSERT INTO notifications (id, recipient_sub, recipient_role, type, title, body, link, created_at, request_type, request_id, request_status)
       VALUES ('req:attendance_verification:old-admin-pending', 'admins', 'admin', 'attendance_verification_request',
         'New attendance verification request', 'Waiting', '', ?, 'attendance_verification', 'old-admin-pending', 'pending')`,
      now - DAY_MS,
    )

    const confirm = await request('admin', `/api/trips/${pastId}/attendance`, 'POST', {})
    expect(confirm.status).toBe(200)
    expect(await confirm.json()).toMatchObject({ ok: true, myAttendance: true, verificationStatus: 'approved' })
    expect(
      db.prepare(`SELECT status, reviewed_by FROM ascent_claims WHERE id = 'old-admin-pending'`).get(),
    ).toMatchObject({ status: 'accepted', reviewed_by: ADMIN.email })
    expect(
      db.prepare(`SELECT request_status FROM notifications WHERE id = 'req:attendance_verification:old-admin-pending'`).get(),
    ).toMatchObject({ request_status: 'approved' })
    expect(
      (db.prepare(`SELECT COUNT(*) AS n FROM hike_attendance WHERE trip_id = ? AND hiker_sub = ?`).get(pastId, ADMIN.sub) as {
        n: number
      }).n,
    ).toBe(1)
  })

  it('gives Admins and Master Admins operational hike lists without removing member restrictions', async () => {
    const now = Date.now()
    seedTrip('admin-list-a', { meetAt: now + 5 * DAY_MS })
    seedTrip('admin-list-b', { meetAt: now + 6 * DAY_MS })

    const ordinary = (await (await request('hiker', '/api/leader/hikes')).json()) as {
      hikes: { id: string; role: string }[]
    }
    const admin = (await (await request('admin', '/api/leader/hikes')).json()) as {
      hikes: { id: string; role: string }[]
    }
    const master = (await (await request('master', '/api/leader/hikes')).json()) as {
      hikes: { id: string; role: string }[]
    }

    expect(ordinary.hikes).toEqual([])
    expect(admin.hikes.map((hike) => hike.id).sort()).toEqual(['admin-list-a', 'admin-list-b'])
    expect(admin.hikes.every((hike) => hike.role === 'admin')).toBe(true)
    expect(master.hikes.map((hike) => hike.id).sort()).toEqual(['admin-list-a', 'admin-list-b'])
    expect(master.hikes.every((hike) => hike.role === 'master')).toBe(true)

    // Admin-only support views open for both levels and stay closed to a hiker.
    expect((await request('hiker', '/api/passport/admin/overview')).status).toBe(403)
    expect((await request('admin', '/api/passport/admin/overview')).status).toBe(200)
    expect((await request('master', '/api/passport/admin/overview')).status).toBe(200)
    expect((await request('hiker', '/api/admin/list')).status).toBe(403)
    expect((await request('admin', '/api/admin/list')).status).toBe(200)
    expect((await request('master', '/api/admin/list')).status).toBe(200)
    // Master-only controls still refuse an ordinary Admin.
    expect((await request('admin', '/api/admin/promote', 'POST', { email: 'someone@example.com' })).status).toBe(403)
  })

  it('promotes and demotes without changing the hiker account or any historical record', async () => {
    const now = Date.now()
    const futureId = 'demote-future'
    const pastId = 'demote-past'
    seedTrip(futureId, { meetAt: now + 9 * DAY_MS })
    seedTrip(pastId, { meetAt: now - 3 * DAY_MS, completedAt: now - 2 * DAY_MS })
    run(
      db,
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at, source) VALUES (?, ?, ?, 'accepted', ?, 'self')`,
      `${pastId}:admin`,
      pastId,
      ADMIN.sub,
      now - 4 * DAY_MS,
    )
    expect((await request('admin', `/api/trips/${futureId}/join`, 'POST', {})).status).toBe(200)
    expect((await request('admin', `/api/trips/${pastId}/attendance`, 'POST', {})).status).toBe(200)
    expect(
      (await request('organizer', `/api/leader/hikes/${pastId}/attendance`, 'POST', {
        hikerSub: ADMIN.sub,
        status: 'late',
        reason: 'Admin arrived late',
      })).status,
    ).toBe(200)
    expect((await request('admin', '/api/passport')).status).toBe(200)

    const snapshot = () => ({
      hiker: db.prepare(`SELECT sub, name, email, created_at, bio FROM hikers WHERE sub = ?`).get(ADMIN.sub),
      rsvps: db.prepare(`SELECT trip_id, status, source FROM rsvps WHERE hiker_sub = ? ORDER BY trip_id`).all(ADMIN.sub),
      attendance: db.prepare(`SELECT trip_id FROM hike_attendance WHERE hiker_sub = ? ORDER BY trip_id`).all(ADMIN.sub),
      marks: db.prepare(`SELECT trip_id, status, recorded_by FROM trip_attendance_status WHERE hiker_sub = ? ORDER BY trip_id`).all(ADMIN.sub),
      badges: db.prepare(`SELECT key, earned_on, source FROM passport_achievements WHERE hiker_sub = ? ORDER BY key`).all(ADMIN.sub),
    })
    const before = snapshot()
    expect((before.rsvps as unknown[]).length).toBe(2)
    expect((before.attendance as unknown[]).length).toBe(1)
    expect((before.marks as unknown[]).length).toBe(1)
    expect((before.badges as unknown[]).length).toBeGreaterThan(0)

    const demoted = await request('master', '/api/admin/demote', 'POST', { email: ADMIN.email })
    expect(demoted.status).toBe(200)

    const meAfter = (await (await request('admin', '/api/me')).json()) as {
      user: { sub: string; isAdmin: boolean; isMasterAdmin: boolean }
      hiker: { sub: string }
    }
    expect(meAfter.user).toMatchObject({ sub: ADMIN.sub, isAdmin: false, isMasterAdmin: false })
    expect(meAfter.hiker.sub).toBe(ADMIN.sub)
    expect(snapshot()).toEqual(before)
    expect((await request('admin', '/api/leader/hikes')).status).toBe(200)
    expect(((await (await request('admin', '/api/leader/hikes')).json()) as { hikes: unknown[] }).hikes).toEqual([])
    expect((await request('admin', '/api/passport/admin/overview')).status).toBe(403)
    expect((await request('admin', '/api/admin/list')).status).toBe(403)

    // The demoted account still works as an ordinary hiker on a new hike.
    seedTrip('after-demote', { meetAt: now + 10 * DAY_MS })
    const rejoin = await request('admin', '/api/trips/after-demote/join', 'POST', {})
    expect(rejoin.status).toBe(200)
    expect(((await rejoin.json()) as { trip: { myRsvpStatus: string } }).trip.myRsvpStatus).toBe('accepted')
    const profile = await request('admin', `/api/hikers/${ADMIN.sub}`)
    expect(profile.status).toBe(200)
    const passportAfter = await request('admin', '/api/passport')
    expect(passportAfter.status).toBe(200)
    expect(((await passportAfter.json()) as { stats: { hikes: number } }).stats.hikes).toBe(1)

    // Master Admin protection is unchanged.
    const demoteMaster = await request('master', '/api/admin/demote', 'POST', { email: MASTER.email })
    expect(demoteMaster.status).toBe(404)
    const masterMe = (await (await request('master', '/api/me')).json()) as {
      user: { isAdmin: boolean; isMasterAdmin: boolean }
    }
    expect(masterMe.user).toMatchObject({ isAdmin: true, isMasterAdmin: true })
  })
})
