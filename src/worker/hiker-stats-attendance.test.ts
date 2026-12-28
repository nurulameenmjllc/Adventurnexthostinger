import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'

import { badgesFor, BADGE_THRESHOLDS } from './badges'
import { ensureSchema, hikerStats } from './db'
import { localDay } from '../shared/date'
import { sqliteD1 } from './test-d1'
import { run } from './routes/trips-test-helpers'

let db: DatabaseSync
const SUB = 'amina'
const AT = Date.now()

function trail(id: string, opts: { difficulty?: string; distance?: number; elevation?: number } = {}) {
  run(
    db,
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
     VALUES (?, 'organizer', ?, 'RAK', ?, ?, 180, ?, ?, ?)`,
    id,
    `Trail ${id}`,
    opts.distance ?? 8,
    opts.elevation ?? 320,
    opts.difficulty ?? 'moderate',
    AT,
    AT,
  )
}

function trip(
  id: string,
  meetAt: number,
  opts: { trailId?: string; category?: string; status?: string; completed?: boolean } = {},
) {
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, status, completed_at, timezone, created_at, updated_at)
     VALUES (?, ?, 'organizer', ?, ?, ?, ?, ?, ?, 'Asia/Dubai', ?, ?)`,
    id,
    opts.trailId ?? 't1',
    `Hike ${id}`,
    opts.category ?? 'hike',
    meetAt,
    meetAt + 3_600_000,
    opts.status ?? 'open',
    opts.completed ? meetAt + 3_600_000 : null,
    AT,
    AT,
  )
}

function mark(id: string, tripId: string, claimStatus: string | null) {
  run(
    db,
    `INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES (?, ?, ?, ?)`,
    `mark-${id}`,
    tripId,
    SUB,
    AT,
  )
  if (claimStatus) {
    run(
      db,
      `INSERT INTO ascent_claims (id, trip_id, hiker_sub, request_type, status, created_at, reviewed_at, reviewed_by)
       VALUES (?, ?, ?, 'attendance_verification', ?, ?, ?, 'master@example.com')`,
      `claim-${id}`,
      tripId,
      SUB,
      claimStatus,
      AT,
      AT,
    )
  }
}

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  run(
    db,
    `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at)
     VALUES (?, 'Amina', 140, 'amina@example.com', 1, ?, ?)`,
    SUB,
    AT,
    AT,
  )
  trail('t1', { difficulty: 'hard', distance: 8, elevation: 320 })
  trail('t2', { difficulty: 'moderate', distance: 5, elevation: 200 })
})

const badgeKeys = (stats: Awaited<ReturnType<typeof hikerStats>>) =>
  badgesFor(stats, 0).map((badge) => badge.key)

describe('member statistics count verified attendance', () => {
  it('counts an approved attendance with no Completed marker in the profile totals and badges', async () => {
    // 21:00 in the UAE on 15 November: in season and after dark.
    const meetAt = Date.UTC(2026, 10, 15, 17, 0, 0)
    trip('approved', meetAt)
    mark('approved', 'approved', 'accepted')

    const stats = await hikerStats(sqliteD1(db), SUB)
    expect(stats).toMatchObject({
      hikes: 1,
      distanceKm: 8,
      elevationM: 320,
      trails: 1,
      hardHikes: 1,
      seasonTrails: 1,
      nightHikes: 1,
      lastHikeOn: localDay(meetAt, 'Asia/Dubai'),
    })
    expect(stats.durationMin).toBe(0)
    expect(badgeKeys(stats)).toContain('first')
    expect(badgeKeys(stats)).toContain('night-hike')
    expect(badgeKeys(stats)).not.toContain('peak-bagger')
  })

  it('counts a hike once when it is both logged and approved, and never twice from two attendance marks', async () => {
    const meetAt = Date.UTC(2026, 10, 15, 6, 0, 0)
    const date = localDay(meetAt, 'Asia/Dubai')
    trip('logged', meetAt)
    mark('logged', 'logged', 'accepted')
    run(
      db,
      `INSERT INTO logs (id, hiker_sub, trip_id, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, created_at)
       VALUES ('log-1', ?, 'logged', 't1', 'Trail t1', ?, 12, 500, 200, 0, ?)`,
      SUB,
      date,
      AT,
    )
    trip('same-day-repeat', meetAt + 3_600_000)
    mark('same-day-repeat', 'same-day-repeat', 'accepted')

    const stats = await hikerStats(sqliteD1(db), SUB)
    expect(stats.hikes).toBe(1)
    expect(stats.distanceKm).toBe(12)
    expect(stats.elevationM).toBe(500)
    expect(stats.trails).toBe(1)
    expect(stats.durationMin).toBe(200)
    expect(stats.hardHikes).toBe(1)
    expect(stats.lastHikeOn).toBe(date)
    expect(badgeKeys(stats)).toContain('first')
    // The badge rules use the same totals, with the same thresholds as before.
    expect(BADGE_THRESHOLDS.hikes.first).toBe(1)
    expect(BADGE_THRESHOLDS.hardHikes).toBe(3)
  })

  it('ignores pending, rejected, cancelled, upcoming and social attendance', async () => {
    const past = Date.UTC(2026, 10, 10, 6, 0, 0)
    trip('pending', past)
    mark('pending', 'pending', 'pending')
    trip('rejected', past + 86_400_000)
    mark('rejected', 'rejected', 'rejected')
    trip('no-claim-incomplete', past + 2 * 86_400_000)
    mark('no-claim-incomplete', 'no-claim-incomplete', null)
    trip('cancelled', past + 3 * 86_400_000, { status: 'cancelled', completed: true })
    mark('cancelled', 'cancelled', 'accepted')
    trip('upcoming', Date.now() + 86_400_000, { completed: true })
    mark('upcoming', 'upcoming', 'accepted')
    trip('social', past + 4 * 86_400_000, { category: 'social' })
    mark('social', 'social', 'accepted')

    const stats = await hikerStats(sqliteD1(db), SUB)
    expect(stats).toMatchObject({
      hikes: 0,
      distanceKm: 0,
      elevationM: 0,
      trails: 0,
      hardHikes: 0,
      seasonTrails: 0,
      nightHikes: 0,
      lastHikeOn: null,
    })
    expect(badgeKeys(stats)).toEqual([])
  })

  it('uses approved attendance for badge thresholds and distinct trails without changing the rules', async () => {
    const base = Date.UTC(2026, 10, 1, 6, 0, 0)
    trail('t3', { difficulty: 'expert', distance: 6, elevation: 400 })
    for (const [i, trailId] of ['t1', 't2', 't3'].entries()) {
      trip(`badge-${i}`, base + i * 86_400_000, { trailId })
      mark(`badge-${i}`, `badge-${i}`, 'accepted')
    }

    const stats = await hikerStats(sqliteD1(db), SUB)
    expect(stats.hikes).toBe(3)
    expect(stats.hardHikes).toBe(2)
    expect(stats.trails).toBe(3)
    expect(stats.distanceKm).toBe(19)
    expect(stats.elevationM).toBe(920)
    expect(badgeKeys(stats)).toContain('first')
    expect(badgeKeys(stats)).not.toContain('peak-bagger')
    expect(badgeKeys(stats)).not.toContain('collector')
  })
})
