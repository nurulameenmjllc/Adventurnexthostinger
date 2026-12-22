import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { background, run } from './trips-test-helpers'
import { envRoutes } from './leave-no-trace'
import { leaderRoutes } from './leader'
import { formatDmyDate } from '../../shared/date'
import { loadPassport } from '../passport'
import type { AppContext } from '../env'
import type { EnvBoard } from '../../shared/leave-no-trace'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = { APP_ORIGIN: 'http://localhost', MASTER_ADMIN_EMAIL: 'boss@example.com' } as never

let db: DatabaseSync
let baseTime: number

function appFor(user: { sub: string; email: string } | null) {
  const d1 = sqliteD1(db)
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', d1)
    if (user) c.set('user', user as never)
    await next()
  })
  hono.route('/api/leave-no-trace', envRoutes)
  hono.route('/api/leader', leaderRoutes)
  return hono
}

const emailFor = (sub: string) => (sub === 'boss' ? 'boss@example.com' : `${sub}@example.com`)

function request(sub: string | null, path: string, method = 'GET', body?: unknown) {
  const user = sub ? { sub, email: emailFor(sub) } : null
  const bg = background()
  return appFor(user).request(
    `/api/leave-no-trace${path}`,
    body === undefined
      ? { method }
      : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    ENV,
    bg.executionCtx,
  )
}

function leaderRequest(sub: string, path: string, body?: unknown) {
  const bg = background()
  return appFor({ sub, email: emailFor(sub) }).request(
    `/api/leader${path}`,
    body === undefined
      ? { method: 'GET' }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    ENV,
    bg.executionCtx,
  )
}

const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n

function seedHiker(sub: string, name: string, dob: string | null = null) {
  run(
    db,
    `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at, date_of_birth) VALUES (?, ?, 120, ?, 1, ?, ?, ?)`,
    sub,
    name,
    emailFor(sub),
    baseTime,
    baseTime,
    dob,
  )
}

function seedEnvTrip() {
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, meeting_point, created_at, updated_at)
     VALUES ('env-trip', 'trail-a', 'organiser', 'Mountain Clean-up Hike', 'social', ?, ?, 20, 'steady', 'open', 'Asia/Dubai', 'Car park', ?, ?)`,
    baseTime - DAY_MS,
    baseTime - DAY_MS + 3_600_000,
    baseTime,
    baseTime,
  )
  run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES ('r-member', 'env-trip', 'member', 'accepted', ?)`, baseTime)
  run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES ('r-junior', 'env-trip', 'junior', 'accepted', ?)`, baseTime)
}

const markPresent = (sub: string) =>
  run(
    db,
    `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, recorded_by, recorded_at, updated_at) VALUES ('env-trip', ?, 'present', 'organiser', ?, ?)`,
    sub,
    baseTime,
    baseTime,
  )

async function markActivity(sub = 'organiser') {
  const response = await request(sub, '/activities/env-trip/mark', 'POST', {
    kind: 'cleanup_hike',
    objective: 'Collect litter on the trail',
    permissionsChecked: true,
  })
  expect(response.status).toBe(200)
  return response
}

async function board(sub: string | null = 'member') {
  const response = await request(sub, '')
  expect(response.status).toBe(200)
  return (await response.json()) as EnvBoard
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  baseTime = Date.now()
  run(
    db,
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
     VALUES ('trail-a', 'organiser', 'Wadi Shawka', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
    baseTime,
    baseTime,
  )
  seedHiker('organiser', 'Layla Organiser')
  seedHiker('boss', 'Boss Admin')
  seedHiker('member', 'Amina Member')
  seedHiker('junior', 'Young Hiker', '2014-01-01')
  seedHiker('stranger', 'Sam Stranger')
  seedEnvTrip()
})

describe('leave no trace', () => {
  it('lets an organiser or admin mark an activity, and refuses an ordinary member', async () => {
    expect((await request('member', '/activities/env-trip/mark', 'POST', { kind: 'cleanup_hike' })).status).toBe(403)
    expect((await request('stranger', '/activities/env-trip/mark', 'POST', { kind: 'cleanup_hike' })).status).toBe(403)
    expect(count(`SELECT COUNT(*) AS n FROM trip_environment`)).toBe(0)

    await markActivity()
    const data = await board('member')
    expect(data.activities).toHaveLength(1)
    expect(data.activities[0]).toMatchObject({ tripId: 'env-trip', kind: 'cleanup_hike', title: 'Mountain Clean-up Hike' })

    // Marking again updates the same row instead of creating a second one.
    expect((await request('boss', '/activities/env-trip/mark', 'POST', { kind: 'wadi_cleanup', objective: 'Updated aim' })).status).toBe(200)
    expect(count(`SELECT COUNT(*) AS n FROM trip_environment`)).toBe(1)
  })

  it('requires verified attendance before a contribution counts, and verifies only once', async () => {
    await markActivity()

    // Registered only: no contribution, no badge.
    const refused = await request('organiser', '/activities/env-trip/verify', 'POST', { hikerSub: 'member', hours: 3 })
    expect(refused.status).toBe(409)
    expect(count(`SELECT COUNT(*) AS n FROM env_contributions`)).toBe(0)
    let passport = await loadPassport(sqliteD1(db), 'member')
    expect(passport.stats.envTotal).toBe(0)
    expect(passport.badges.some((b) => b.key === 'env-participant')).toBe(false)

    // An ordinary member cannot verify anyone, even themselves.
    markPresent('member')
    expect((await request('member', '/activities/env-trip/verify', 'POST', { hikerSub: 'member' })).status).toBe(403)

    expect((await request('organiser', '/activities/env-trip/verify', 'POST', { hikerSub: 'member', role: 'volunteer', hours: 3 })).status).toBe(200)
    // Verifying again updates the one row, never duplicates it.
    expect((await request('organiser', '/activities/env-trip/verify', 'POST', { hikerSub: 'member', role: 'volunteer', hours: 4 })).status).toBe(200)
    expect(count(`SELECT COUNT(*) AS n FROM env_contributions WHERE trip_id = 'env-trip' AND hiker_sub = 'member'`)).toBe(1)

    const data = await board('member')
    expect(data.myCounts.total).toBe(1)
    expect(data.myContributions[0]).toMatchObject({ tripId: 'env-trip', kind: 'cleanup_hike', hours: 4 })

    passport = await loadPassport(sqliteD1(db), 'member')
    expect(passport.stats.envTotal).toBe(1)
    expect(passport.stats.envCleanup).toBe(1)
    expect(passport.badges.map((b) => b.key)).toContain('env-participant')
    expect(passport.badges.map((b) => b.key)).toContain('nature-guardian')
    // Trail Protector is for repeated clean-ups (threshold 3) — one cleanup is not enough.
    expect(passport.badges.map((b) => b.key)).not.toContain('trail-protector')
    expect(passport.collection.find((b) => b.key === 'trail-protector')).toMatchObject({ progress: 1, threshold: 3, earnedOn: null })
  })

  it('awards Nature Guardian on the first verified contribution and Trail Protector after three clean-ups', async () => {
    await markActivity()
    markPresent('member')
    expect((await request('organiser', '/activities/env-trip/verify', 'POST', { hikerSub: 'member', hours: 2 })).status).toBe(200)
    let passport = await loadPassport(sqliteD1(db), 'member')
    expect(passport.badges.map((b) => b.key)).toContain('nature-guardian')
    expect(passport.badges.map((b) => b.key)).not.toContain('trail-protector')

    // Two more verified clean-up trips (seeded directly as records).
    for (const n of [2, 3]) {
      run(db, `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, created_at, updated_at) VALUES (?, 'trail-a', 'organiser', ?, 'social', ?, ?, 20, 'steady', 'open', 'Asia/Dubai', ?, ?)`, `env-trip-${n}`, `Clean-up ${n}`, baseTime - n * DAY_MS, baseTime - n * DAY_MS + 3_600_000, baseTime, baseTime)
      run(db, `INSERT INTO trip_environment (trip_id, kind, objective, permissions_checked, created_by, created_at, updated_at) VALUES (?, 'cleanup_hike', 'x', 1, 'organiser', ?, ?)`, `env-trip-${n}`, baseTime, baseTime)
      run(db, `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, recorded_by, recorded_at, updated_at) VALUES (?, 'member', 'present', 'organiser', ?, ?)`, `env-trip-${n}`, baseTime, baseTime)
      expect((await request('boss', `/activities/env-trip-${n}/verify`, 'POST', { hikerSub: 'member' })).status).toBe(200)
    }
    passport = await loadPassport(sqliteD1(db), 'member')
    expect(passport.stats.envCleanup).toBe(3)
    expect(passport.badges.map((b) => b.key)).toContain('trail-protector')
    expect(passport.collection.find((b) => b.key === 'eco-explorer')?.earnedOn ?? null).toBeNull()
  })

  it('removes the contribution when the attendance mark is removed', async () => {
    await markActivity()
    markPresent('member')
    expect((await request('organiser', '/activities/env-trip/verify', 'POST', { hikerSub: 'member' })).status).toBe(200)
    expect(count(`SELECT COUNT(*) AS n FROM env_contributions`)).toBe(1)

    const corrected = await leaderRequest('organiser', '/hikes/env-trip/attendance', {
      hikerSub: 'member',
      status: 'not_arrived',
      reason: 'Did not arrive at the meeting point',
    })
    expect(corrected.status).toBe(200)
    expect(count(`SELECT COUNT(*) AS n FROM env_contributions`)).toBe(0)
    const passport = await loadPassport(sqliteD1(db), 'member')
    expect(passport.stats.envTotal).toBe(0)
  })

  it('keeps a report and its impact figures hidden until approval, and counts measured weight only', async () => {
    await markActivity()
    run(db, `INSERT INTO trip_photos (id, trip_id, object_key, uploader_sub, created_at, is_poster) VALUES ('photo-before', 'env-trip', 'trips/env-trip/photo-before', 'member', ?, 0)`, baseTime)
    run(db, `INSERT INTO trip_photos (id, trip_id, object_key, uploader_sub, created_at, is_poster) VALUES ('photo-after', 'env-trip', 'trips/env-trip/photo-after', 'member', ?, 0)`, baseTime)

    // A photo that does not belong to this trip is refused.
    const bogus = await request('organiser', '/activities/env-trip/report', 'POST', {
      reportText: 'Cleaned the trail.',
      bagsCollected: 12,
      beforePhotoId: 'photo-from-elsewhere',
    })
    expect(bogus.status).toBe(400)

    const submitted = await request('organiser', '/activities/env-trip/report', 'POST', {
      reportText: 'Collected litter along the trail and took it to authorised disposal.',
      bagsCollected: 12,
      wasteWeightKg: 30,
      wasteMeasured: true,
      beforePhotoId: 'photo-before',
      afterPhotoId: 'photo-after',
    })
    expect(submitted.status).toBe(200)

    let data = await board(null)
    expect(data.activities[0].reportStatus).toBe('submitted')
    expect(data.activities[0].reportText).toBeNull()
    expect(data.activities[0].bagsCollected).toBeNull()
    expect(data.activities[0].wasteWeightKg).toBeNull()
    expect(data.impact.bagsCollected).toBeNull()
    expect(data.impact.measuredWeightKg).toBeNull()
    expect(data.impact.activitiesCompleted).toBe(0)

    // An ordinary member cannot approve it.
    expect((await request('member', '/activities/env-trip/report-review', 'POST', { approve: true })).status).toBe(403)

    expect((await request('boss', '/activities/env-trip/report-review', 'POST', { approve: true })).status).toBe(200)
    data = await board(null)
    expect(data.activities[0]).toMatchObject({
      reportStatus: 'approved',
      bagsCollected: 12,
      wasteWeightKg: 30,
      beforePhotoId: 'photo-before',
      afterPhotoId: 'photo-after',
    })
    expect(data.impact.bagsCollected).toBe(12)
    expect(data.impact.measuredWeightKg).toBe(30)
    expect(data.impact.activitiesCompleted).toBe(1)

    // Reviewing twice is refused.
    expect((await request('boss', '/activities/env-trip/report-review', 'POST', { approve: true })).status).toBe(409)
  })

  it('does not count waste weight that was never measured', async () => {
    await markActivity()
    expect(
      (
        await request('organiser', '/activities/env-trip/report', 'POST', {
          reportText: 'Cleaned the area.',
          bagsCollected: 5,
          wasteWeightKg: 99,
          wasteMeasured: false,
        })
      ).status,
    ).toBe(200)
    expect((await request('boss', '/activities/env-trip/report-review', 'POST', { approve: true })).status).toBe(200)

    const data = await board(null)
    expect(data.activities[0].bagsCollected).toBe(5)
    expect(data.activities[0].wasteWeightKg).toBeNull()
    expect(data.impact.measuredWeightKg).toBeNull()
    expect(data.impact.bagsCollected).toBe(5)
  })

  it('lets only an administrator run a campaign, and members join before verification', async () => {
    expect(
      (await request('member', '/campaigns', 'POST', { title: 'Keep Our Mountains Clean', objective: 'Carry waste back', startsAt: baseTime - DAY_MS, endsAt: baseTime + 7 * DAY_MS })).status,
    ).toBe(403)

    const created = await request('boss', '/campaigns', 'POST', {
      title: 'Keep Our Mountains Clean',
      objective: 'Leave every trail cleaner.',
      startsAt: baseTime - DAY_MS,
      endsAt: baseTime + 7 * DAY_MS,
    })
    expect(created.status).toBe(201)
    const campaignId = (db.prepare(`SELECT id FROM env_campaigns`).get() as { id: string }).id

    expect((await request('member', `/campaigns/${campaignId}/join`, 'POST', {})).status).toBe(200)
    // Joining twice stays one row.
    expect((await request('member', `/campaigns/${campaignId}/join`, 'POST', {})).status).toBe(200)
    expect(count(`SELECT COUNT(*) AS n FROM env_campaign_joins WHERE campaign_id = '${campaignId}'`)).toBe(1)

    let data = await board('member')
    expect(data.campaigns[0]).toMatchObject({ joinedCount: 1, verifiedCount: 0, myJoined: true, myVerified: false })

    // A member cannot verify their own participation.
    expect((await request('member', `/campaigns/${campaignId}/verify`, 'POST', { hikerSub: 'member' })).status).toBe(403)
    expect((await request('boss', `/campaigns/${campaignId}/verify`, 'POST', { hikerSub: 'member' })).status).toBe(200)

    data = await board('member')
    expect(data.campaigns[0]).toMatchObject({ verifiedCount: 1, myVerified: true })

    // A closed campaign takes no new joins.
    const closed = await request('boss', '/campaigns', 'POST', {
      title: 'Finished Campaign',
      objective: 'Done',
      startsAt: baseTime - 10 * DAY_MS,
      endsAt: baseTime - 5 * DAY_MS,
    })
    expect(closed.status).toBe(201)
    const closedId = (db.prepare(`SELECT id FROM env_campaigns WHERE title = 'Finished Campaign'`).get() as { id: string }).id
    expect((await request('member', `/campaigns/${closedId}/join`, 'POST', {})).status).toBe(409)
  })

  it('keeps a Junior Hiker out of the public volunteer list', async () => {
    await markActivity()
    markPresent('member')
    markPresent('junior')
    expect((await request('organiser', '/activities/env-trip/verify', 'POST', { hikerSub: 'member' })).status).toBe(200)
    expect((await request('organiser', '/activities/env-trip/verify', 'POST', { hikerSub: 'junior' })).status).toBe(200)

    const response = await request('member', '/activities/env-trip')
    expect(response.status).toBe(200)
    const body = (await response.json()) as { volunteers: { name: string }[]; canManage: boolean }
    expect(body.volunteers.map((v) => v.name)).toEqual(['Amina Member'])
    expect(body.canManage).toBe(false)

    // The manager still sees the present roster to work from.
    const managed = (await (await request('organiser', '/activities/env-trip')).json()) as {
      roster: { sub: string }[]
      canManage: boolean
    }
    expect(managed.canManage).toBe(true)
    expect(managed.roster.map((r) => r.sub).sort()).toEqual(['junior', 'member'])
  })

  it('reports impact per period, counts recycling only when measured and approved', async () => {
    await markActivity()
    markPresent('member')
    expect((await request('organiser', '/activities/env-trip/verify', 'POST', { hikerSub: 'member', hours: 3 })).status).toBe(200)
    expect((await request('organiser', '/activities/env-trip/report', 'POST', {
      reportText: 'Cleaned the trail; bags recycled through authorised facility.',
      bagsCollected: 12, wasteWeightKg: 30, wasteMeasured: true, recycledWeightKg: 8,
    })).status).toBe(200)

    // Before approval nothing public counts.
    let data = await board(null)
    expect(data.impact.periods.all.recycledWeightKg).toBeNull()
    expect(data.impact.periods.month.activitiesCompleted).toBe(0)

    expect((await request('boss', '/activities/env-trip/report-review', 'POST', { approve: true })).status).toBe(200)
    data = await board(null)
    // env-trip is yesterday: in month, year and all-time.
    expect(data.impact.periods.month.activitiesCompleted).toBe(1)
    expect(data.impact.periods.month.bagsCollected).toBe(12)
    expect(data.impact.periods.month.recordedHours).toBe(3)
    expect(data.impact.periods.month.verifiedVolunteers).toBe(1)
    expect(data.impact.periods.month.recycledWeightKg).toBe(8)
    expect(data.impact.periods.month.recyclingReports).toBe(1)
    expect(data.impact.periods.year.activitiesCompleted).toBe(1)
    expect(data.impact.periods.all.activitiesCompleted).toBe(1)
    expect(data.impact.periods.all.cleanupActivities).toBe(1)
    expect(data.impact.periods.all.locationsCovered).toBeGreaterThanOrEqual(1)
    expect(data.impact.periods.all.categories.find((c) => c.key === 'cleanup_hike')).toMatchObject({ activities: 1, participations: 1 })
    expect(data.impact.periods.all.monthlyTrend.length).toBeGreaterThanOrEqual(1)
    expect(data.impact.periods.all.yearlyTrend.length).toBeGreaterThanOrEqual(1)
    expect(data.activities[0].recycledWeightKg).toBe(8)

    // An older trip (last year) counts all-time but not this month/year.
    run(db, `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, created_at, updated_at) VALUES ('env-old', 'trail-a', 'organiser', 'Old Clean-up', 'social', ?, ?, 20, 'steady', 'open', 'Asia/Dubai', ?, ?)`, baseTime - 400 * DAY_MS, baseTime - 400 * DAY_MS + 3_600_000, baseTime, baseTime)
    run(db, `INSERT INTO trip_environment (trip_id, kind, objective, permissions_checked, created_by, created_at, updated_at) VALUES ('env-old', 'wadi_cleanup', 'x', 1, 'boss', ?, ?)`, baseTime, baseTime)
    expect((await request('boss', '/activities/env-old/report', 'POST', { reportText: 'Old wadi clean.', bagsCollected: 4 })).status).toBe(200)
    expect((await request('boss', '/activities/env-old/report-review', 'POST', { approve: true })).status).toBe(200)
    data = await board(null)
    expect(data.impact.periods.all.activitiesCompleted).toBe(2)
    expect(data.impact.periods.month.activitiesCompleted).toBe(1)
    expect(data.impact.periods.year.activitiesCompleted).toBe(1)
    expect(data.impact.periods.all.categories.find((c) => c.key === 'wadi_cleanup')?.activities).toBe(1)
  })

  it('exports impact data to CSV for administrators only, with measured figures only', async () => {
    await markActivity()
    expect((await request('organiser', '/activities/env-trip/report', 'POST', {
      reportText: 'Collected litter.', bagsCollected: 9, wasteWeightKg: 20, wasteMeasured: true, recycledWeightKg: 5,
    })).status).toBe(200)

    // Ordinary members cannot export.
    expect((await request('member', '/admin/export')).status).toBe(403)
    expect((await request('organiser', '/admin/export')).status).toBe(403)

    // Before approval the CSV shows status but no public figures.
    const pending = await request('boss', '/admin/export')
    expect(pending.status).toBe(200)
    const pendingCsv = await pending.text()
    expect(pendingCsv).toContain('Awaiting approval')
    expect(pendingCsv).not.toContain('Collected litter.')

    await request('boss', '/activities/env-trip/report-review', 'POST', { approve: true })
    const res = await request('boss', '/admin/export')
    expect(res.status).toBe(200)
    const csv = await res.text()
    expect(csv).toContain('Activity,Category,Kind key,Date,Location,Emirate,Organiser,Verification status,Verified participants,Volunteer hours (recorded),Waste bags (approved reports),Waste weight kg (measured),Recycled weight kg (measured),Recycling note,Report')
    expect(csv).toContain('Mountain Clean-up Hike')
    expect(csv).toContain(formatDmyDate(baseTime - DAY_MS, 'Asia/Dubai'))
    expect(csv).toContain('Approved report')
    expect(csv).toContain('Collected litter.')
    expect(csv).toContain(',9,20,5,')
  })
})
