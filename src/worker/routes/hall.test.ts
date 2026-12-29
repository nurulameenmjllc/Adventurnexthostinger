import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { background } from './trips-test-helpers'
import { hallRoutes } from './hall'
import type { AppContext } from '../env'
import type { HallAward, HallBoard, HallCategoryKey, HallMemberProfile } from '../../shared/hall-of-fame'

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
  hono.route('/api/hall', hallRoutes)
  return hono
}

function request(sub: string | null, path: string, method = 'GET', body?: unknown) {
  const user = sub ? { sub, email: `${sub}@example.com` } : null
  const bg = background()
  return appFor(user).request(
    `/api/hall${path}`,
    body === undefined
      ? { method }
      : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    ENV,
    bg.executionCtx,
  )
}

const run = (sql: string, ...binds: unknown[]) => (db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)

function seedHiker(sub: string, name: string, opts: { dob?: string; membership?: string } = {}) {
  run(
    `INSERT INTO hikers (sub, name, hue, email, created_at, updated_at, date_of_birth, membership_number) VALUES (?, ?, 120, ?, ?, ?, ?, ?)`,
    sub,
    name,
    `${sub}@example.com`,
    baseTime,
    baseTime,
    opts.dob ?? null,
    opts.membership ?? null,
  )
}

/** Give a member N verified hikes, one per past trip. */
function seedHikes(sub: string, count: number, opts: { skip?: number; from?: number } = {}) {
  const from = opts.from ?? 0
  for (let index = 0; index < count; index += 1) {
    const n = from + index
    const tripId = `trip-${sub}-${opts.skip ?? 0}-${n}`
    const meetAt = baseTime - (count - index) * DAY_MS
    run(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, created_at, updated_at)
       VALUES (?, 'trail-a', 'organiser', ?, 'hike', ?, ?, 20, 'steady', 'open', 'Asia/Dubai', ?, ?)`,
      tripId,
      `Hike ${n}`,
      meetAt,
      meetAt + 3_600_000,
      baseTime,
      baseTime,
    )
    run(
      `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, recorded_by, recorded_at, updated_at) VALUES (?, ?, 'present', 'organiser', ?, ?)`,
      tripId,
      sub,
      baseTime,
      baseTime,
    )
  }
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  baseTime = Date.now()
  run(
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
     VALUES ('trail-a', 'organiser', 'Carpool Trail', 'SHJ', 8, 320, 180, 'moderate', ?, ?), ('trail-b', 'organiser', 'Second', 'RAK', 9, 400, 200, 'moderate', ?, ?)`,
    baseTime,
    baseTime,
    baseTime,
    baseTime,
  )
  seedHiker('organiser', 'Layla')
  seedHiker('boss', 'Boss', { membership: 'AN-1' })
  seedHiker('century', 'Century Hiker', { membership: 'AN-100' })
  seedHiker('junior', 'Young Hiker', { dob: '2013-01-01' })
})

describe('hall of fame', () => {
  it('awards the 100th hike exactly once, on the day of that hike', async () => {
    seedHikes('century', 100)
    const first = await request('boss', '/admin/recalculate', 'POST')
    expect(first.status).toBe(200)
    const second = await request('boss', '/admin/recalculate', 'POST')
    expect(((await second.json()) as { created: number }).created).toBe(0)

    const awards = db.prepare(`SELECT * FROM hall_recognitions WHERE member_sub = 'century'`).all() as {
      award_key: string
      title: string
      achieved_at: number
      status: string
      hike_count: number
    }[]
    expect(awards).toHaveLength(1)
    expect(awards[0]).toMatchObject({ award_key: 'hikes-100', title: 'Century Hiker', status: 'hidden', hike_count: 100 })
    // The date is the 100th verified hike, not the day the button was pressed.
    const hundredth = db
      .prepare(`SELECT MAX(tr.meet_at) AS at FROM trip_attendance_status s JOIN trips tr ON tr.id = s.trip_id WHERE s.hiker_sub = 'century'`)
      .get() as { at: number }
    expect(awards[0].achieved_at).toBe(Number(hundredth.at))
  })

  it('does not count a cancelled hike, an unverified registration or a duplicate', async () => {
    seedHikes('century', 99)
    // A cancelled hike with an attendance mark is not a hike.
    run(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, created_at, updated_at)
       VALUES ('trip-cancelled', 'trail-a', 'organiser', 'Cancelled', 'hike', ?, ?, 20, 'steady', 'cancelled', 'Asia/Dubai', ?, ?)`,
      baseTime - DAY_MS,
      baseTime,
      baseTime,
      baseTime,
    )
    run(`INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, recorded_by, recorded_at, updated_at) VALUES ('trip-cancelled', 'century', 'present', 'organiser', ?, ?)`, baseTime, baseTime)
    // An accepted RSVP with no verified attendance is not a hike.
    run(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, created_at, updated_at)
       VALUES ('trip-unverified', 'trail-a', 'organiser', 'Unverified', 'hike', ?, ?, 20, 'steady', 'open', 'Asia/Dubai', ?, ?)`,
      baseTime - 2 * DAY_MS,
      baseTime,
      baseTime,
      baseTime,
    )
    run(`INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES ('r-unverified', 'trip-unverified', 'century', 'accepted', ?)`, baseTime)

    await request('boss', '/admin/recalculate', 'POST')
    expect(db.prepare(`SELECT COUNT(*) AS n FROM hall_recognitions WHERE member_sub = 'century'`).get()).toMatchObject({ n: 0 })

    // One more verified hike reaches 100, and the duplicate rows still count once.
    seedHikes('century', 1, { from: 99 })
    const duplicateTrip = db.prepare(`SELECT trip_id FROM trip_attendance_status WHERE hiker_sub = 'century' LIMIT 1`).get() as { trip_id: string }
    run(`INSERT OR IGNORE INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES ('dup-1', ?, 'century', ?)`, duplicateTrip.trip_id, baseTime)
    run(`INSERT OR IGNORE INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES ('dup-2', ?, 'century', ?)`, duplicateTrip.trip_id, baseTime)
    await request('boss', '/admin/recalculate', 'POST')
    const board = (await (await request(null, '')).json()) as HallBoard
    expect(board.hikers.find((entry) => entry.sub === 'century')?.hikeCount).toBe(100)
    expect(board.awards.filter((award) => award.memberSub === 'century')).toHaveLength(0)
  })

  it('revokes an award when a corrected record no longer supports it', async () => {
    seedHikes('century', 100)
    await request('boss', '/admin/recalculate', 'POST')
    const award = db.prepare(`SELECT id FROM hall_recognitions WHERE member_sub = 'century'`).get() as { id: string }
    const lastTrip = db
      .prepare(`SELECT trip_id FROM trip_attendance_status WHERE hiker_sub = 'century' ORDER BY trip_id DESC LIMIT 1`)
      .get() as { trip_id: string }
    run(`UPDATE trip_attendance_status SET status = 'not_arrived' WHERE trip_id = ? AND hiker_sub = 'century'`, lastTrip.trip_id)

    const result = (await (await request('boss', '/admin/recalculate', 'POST')).json()) as { revoked: number }
    expect(result.revoked).toBe(1)
    const row = db.prepare(`SELECT status, note FROM hall_recognitions WHERE id = ?`).get(award.id) as { status: string; note: string }
    expect(row.status).toBe('revoked')
    expect(row.note).toContain('99')
    // The record stays for the history.
    expect(db.prepare(`SELECT COUNT(*) AS n FROM hall_recognitions WHERE member_sub = 'century'`).get()).toMatchObject({ n: 1 })
  })

  it('uses a renamed and reconfigured ladder for the next milestone', async () => {
    seedHikes('century', 150)
    const patch = await request('boss', '/admin/milestones/hikes-150', 'PATCH', { label: 'Great Explorer', threshold: 150 })
    expect(patch.status).toBe(200)
    await request('boss', '/admin/recalculate', 'POST')
    const rows = db.prepare(`SELECT award_key, title FROM hall_recognitions WHERE member_sub = 'century' ORDER BY award_key`).all() as { award_key: string; title: string }[]
    expect(rows).toMatchObject([
      { award_key: 'hikes-100', title: 'Century Hiker' },
      { award_key: 'hikes-150', title: 'Great Explorer' },
    ])
  })

  it('records a volunteer award only for an administrator', async () => {
    const refused = await request('century', '/admin/recognitions', 'POST', { memberSub: 'century', category: 'volunteers', title: 'Outstanding Volunteer' })
    expect(refused.status).toBe(403)

    const created = await request('boss', '/admin/recognitions', 'POST', {
      memberSub: 'century',
      category: 'volunteers',
      title: 'Outstanding Volunteer',
      publish: true,
    })
    expect(created.status).toBe(201)
    const duplicate = await request('boss', '/admin/recognitions', 'POST', {
      memberSub: 'century',
      category: 'volunteers',
      title: 'Outstanding Volunteer',
      publish: true,
    })
    expect(duplicate.status).toBe(409)
    const board = (await (await request(null, '')).json()) as HallBoard
    expect(board.awards.find((award) => award.category === 'volunteers')?.memberName).toBe('Century Hiker')
    expect(board.stats.awards).toBe(1)
  })

  it('keeps a nomination private until an administrator approves it', async () => {
    expect((await request('organiser', '/nominations', 'POST', { nomineeSub: 'century', category: 'community', reason: 'Helped every new member' })).status).toBe(201)
    expect(db.prepare(`SELECT COUNT(*) AS n FROM hall_recognitions`).get()).toMatchObject({ n: 0 })
    // A member cannot approve their own nomination.
    const nomination = db.prepare(`SELECT id FROM hall_nominations`).get() as { id: string }
    expect((await request('organiser', `/admin/nominations/${nomination.id}`, 'POST', { decision: 'approve' })).status).toBe(403)

    expect((await request('boss', `/admin/nominations/${nomination.id}`, 'POST', { decision: 'approve', note: 'Confirmed with the team' })).status).toBe(200)
    const award = db.prepare(`SELECT status FROM hall_recognitions WHERE member_sub = 'century'`).get() as { status: string }
    // Approved, but not public until the member agrees.
    expect(award.status).toBe('hidden')
    expect((await request('century', `/recognitions/${(db.prepare(`SELECT id FROM hall_recognitions`).get() as { id: string }).id}/publish`, 'POST', { publish: true, story: 'A happy day' })).status).toBe(200)
    const board = (await (await request(null, '')).json()) as HallBoard
    expect(board.awards.find((entry) => entry.memberSub === 'century')).toMatchObject({ status: 'published', story: 'A happy day' })
  })


  it('keeps a Junior Hiker out of the public wall', async () => {
    seedHikes('junior', 100)
    await request('boss', '/admin/recalculate', 'POST')
    expect((await request('boss', `/admin/recognitions/${(db.prepare(`SELECT id FROM hall_recognitions`).get() as { id: string }).id}`, 'PATCH', { status: 'published' })).status).toBe(409)

    const board = (await (await request(null, '')).json()) as HallBoard
    expect(board.awards.some((award) => award.memberSub === 'junior')).toBe(false)
    expect(board.hikers.some((hiker) => hiker.sub === 'junior')).toBe(false)
    expect((await request('century', '/members/junior')).status).toBe(403)
    // The junior may see their own record.
    expect((await request('junior', '/members/junior')).status).toBe(200)
  })

  it('keeps the member profile consistent with the existing hike records', async () => {
    seedHikes('century', 3)
    const profile = (await (await request('century', '/members/century')).json()) as HallMemberProfile
    expect(profile).toMatchObject({ verifiedHikes: 3, membershipNumber: 'AN-100' })
    // Badges stay the existing badge system; the Hall of Fame never awards them.
    expect(Array.isArray(profile.badges)).toBe(true)
    expect(profile.firstHikeAt).toBeLessThan(profile.awards[0]?.achievedAt ?? Infinity)
  })

  it('refuses a ladder change from an ordinary member', async () => {
    expect((await request('century', '/admin/milestones/hikes-100', 'PATCH', { label: 'Mine now' })).status).toBe(403)
    expect((await request('century', '/admin')).status).toBe(403)
  })

  it('hides legacy categories and awards the current site no longer supports', async () => {
    // A database from an older release can still hold the removed category.
    run(`INSERT OR IGNORE INTO hall_categories (key, label, sort, active) VALUES ('rambler', 'RAMBLER Achievers', 5, 1)`)
    run(
      `INSERT INTO hall_recognitions (id, member_sub, category, award_key, title, achieved_at, status, reference, created_at, updated_at)
       VALUES ('legacy-1', 'century', 'rambler', 'rambler-2026', 'RAMBLER Finisher', ?, 'published', 'AN-HOF-RAMBLER-2026-LEGACY', ?, ?)`,
      baseTime,
      baseTime,
      baseTime,
    )

    const board = (await (await request(null, '')).json()) as HallBoard
    expect(board.categories.some((category) => category.key === ('rambler' as HallCategoryKey))).toBe(false)
    expect(board.awards.some((award) => award.category === ('rambler' as HallCategoryKey))).toBe(false)
    expect(board.timeline.some((entry) => entry.category === ('rambler' as HallCategoryKey))).toBe(false)
    expect(board.stats.awards).toBe(0)

    const admin = (await (await request('boss', '/admin')).json()) as { awards: HallAward[]; categories: HallBoard['categories'] }
    expect(admin.awards.some((award) => award.category === ('rambler' as HallCategoryKey))).toBe(false)
    expect(admin.categories.some((category) => category.key === ('rambler' as HallCategoryKey))).toBe(false)

    const profile = (await (await request('century', '/members/century')).json()) as HallMemberProfile
    expect(profile.awards.some((award) => award.category === ('rambler' as HallCategoryKey))).toBe(false)

    const home = (await (await request(null, '/home')).json()) as { card: HallAward | null }
    expect(home.card).toBeNull()
  })

  it('ignores postponed trips and social events in Hall counts, awards and leader stats', async () => {
    seedHikes('century', 99)
    const addTrip = (id: string, title: string, category: string, status: string, meetAt: number) => {
      run(
        `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, created_at, updated_at)
         VALUES (?, 'trail-a', 'century', ?, ?, ?, ?, 20, 'steady', ?, 'Asia/Dubai', ?, ?)`,
        id,
        title,
        category,
        meetAt,
        meetAt + 3_600_000,
        status,
        baseTime,
        baseTime,
      )
      run(
        `INSERT INTO trip_attendance_status (trip_id, hiker_sub, status, recorded_by, recorded_at, updated_at)
         VALUES (?, 'century', 'present', 'organiser', ?, ?)`,
        id,
        baseTime,
        baseTime,
      )
      run(
        `INSERT INTO hike_closings (trip_id, leader_sub, all_accounted, outcome, closed_at, updated_at)
         VALUES (?, 'century', 1, 'completed', ?, ?)`,
        id,
        baseTime,
        baseTime,
      )
    }
    addTrip('trip-postponed', 'Postponed hike', 'hike', 'postponed', baseTime - DAY_MS)
    addTrip('trip-social', 'Social evening', 'social', 'open', baseTime - 2 * DAY_MS)

    await request('boss', '/admin/recalculate', 'POST')
    expect((db.prepare(`SELECT COUNT(*) AS n FROM hall_recognitions WHERE member_sub = 'century'`).get() as { n: number }).n).toBe(0)
    const profile = (await (await request('century', '/members/century')).json()) as HallMemberProfile
    expect(profile).toMatchObject({ verifiedHikes: 99, ledHikes: 0 })
    const board = (await (await request(null, '')).json()) as HallBoard
    expect(board.hikers.find((entry) => entry.sub === 'century')?.hikeCount).toBe(99)
    expect(board.stats.leaders).toBe(0)

    seedHikes('century', 1, { from: 99 })
    run(`UPDATE trips SET organizer_sub = 'century' WHERE id = 'trip-century-0-0'`)
    run(
      `INSERT INTO hike_closings (trip_id, leader_sub, all_accounted, outcome, closed_at, updated_at)
       VALUES ('trip-century-0-0', 'century', 1, 'completed', ?, ?)`,
      baseTime,
      baseTime,
    )
    await request('boss', '/admin/recalculate', 'POST')
    const keys = (db.prepare(`SELECT award_key FROM hall_recognitions WHERE member_sub = 'century' ORDER BY award_key`).all() as { award_key: string }[]).map((row) => row.award_key)
    expect(keys).toEqual(['hikes-100', 'leaders-1'])
    const after = (await (await request(null, '')).json()) as HallBoard
    expect(after.hikers.find((entry) => entry.sub === 'century')?.hikeCount).toBe(100)
    expect(after.stats.leaders).toBe(1)
  })
})
