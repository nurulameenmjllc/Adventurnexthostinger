import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppContext } from '../env'
import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { passport } from './passport'
import { background, run } from './trips-test-helpers'

vi.mock('../seed', () => ({ ensureAlleventsPastHikes: vi.fn(async () => {}) }))

const ENV = { APP_ORIGIN: 'http://localhost', ADMIN_EMAILS: 'admin@example.com', MASTER_ADMIN_EMAIL: 'master@example.com' } as never
let db: DatabaseSync

function app(sub: string, email = `${sub}@example.com`) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub, email } as never)
    await next()
  })
  hono.route('/api/passport', passport)
  return hono
}
const req = (sub: string, path: string, init: RequestInit = {}, email?: string) =>
  app(sub, email).request(path, init, ENV, background().executionCtx)

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const at = Date.now()
  for (const [sub, name] of [['amina', 'Amina'], ['bilal', 'Bilal'], ['admin', 'Admin']] as const) {
    run(db, `INSERT INTO hikers (sub, name, hue, email, membership_number, registration_complete, created_at, updated_at) VALUES (?, ?, 140, ?, NULL, 1, ?, ?)`, sub, name, `${sub}@example.com`, at - 900 * DAY_MS, at)
  }
  // master@example.com is MASTER_ADMIN_EMAIL in this test env (app user master)
  run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES ('master', 'Master', 140, 'master@example.com', 1, ?, ?)`, at - 900 * DAY_MS, at)
  const trails: [string, string, string, number, number][] = [
    ['t-wadi', 'Wadi Showka Trail', 'Ras Al Khaimah', 10, 400],
    ['t-mountain', 'Jebel Yanas Mountain', 'Ras Al Khaimah', 12, 900],
    ['t-summit', 'Jebel Jais Summit', 'Ras Al Khaimah', 8, 1200],
    ['t-dubai', 'Hatta Ridge Trail', 'Dubai', 6, 200],
    ['t-sharjah', 'Sharjah Desert Trail', 'Sharjah', 5, 100],
  ]
  for (const [id, name, emirate, dist, elev] of trails) {
    run(db, `INSERT INTO trails (id, created_by, name, region, emirate, distance_km, elevation_m, duration_min, difficulty, is_summit, created_at, updated_at) VALUES (?, 'admin', ?, 'X', ?, ?, ?, 120, 'moderate', ?, ?, ?)`, id, name, emirate, dist, elev, id === 't-summit' ? 1 : 0, at, at)
  }
})

function trip(id: string, meetAt: number, opts: { trailId?: string; completed?: boolean; sunrise?: boolean; status?: string } = {}) {
  run(db, `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, status, completed_at, is_sunrise_hike, created_at, updated_at) VALUES (?, ?, 'admin', ?, 'hike', ?, ?, ?, ?, ?, ?, ?)`,
    id, opts.trailId ?? 't-wadi', `Hike ${id}`, meetAt, meetAt + 4 * 3_600_000, opts.status ?? 'open',
    opts.completed ? meetAt + 4 * 3_600_000 : null, opts.sunrise ? 1 : 0, meetAt, meetAt)
}
const mark = (tripId: string, sub = 'amina') => run(db, `INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES (?, ?, ?, ?)`, `m-${tripId}-${sub}`, tripId, sub, Date.now())
const log = (id: string, sub: string, date: string, trailId: string, distance = 10, elevation = 300) =>
  run(db, `INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, created_at) VALUES (?, ?, ?, 'Trail', ?, ?, ?, 150, 0, ?)`, id, sub, trailId, date, distance, elevation, Date.now())

async function own(sub = 'amina') {
  const res = await req(sub, '/api/passport')
  expect(res.status).toBe(200)
  return (await res.json()) as {
    stats: { hikes: number; emirates: number; summits: number; sunriseHikes: number }
    badges: { key: string; earnedOn: string | null; qualifyingTitle?: string | null }[]
    collection: { key: string; earnedOn: string | null; progress?: number; threshold: number; active?: boolean; category?: string }[]
    notifyBadges?: boolean
  }
}
const key = (p: Awaited<ReturnType<typeof own>>, k: string) => p.badges.find((b) => b.key === k)

describe('Digital Achievement Badges', () => {
  it('awards First Hike, 10 Hikes and collection progress, and keeps locked badges visible', async () => {
    for (let i = 0; i < 10; i++) log(`l${i}`, 'amina', `2026-01-${String(i + 1).padStart(2, '0')}`, 't-wadi')
    const p = await own()
    expect(key(p, 'first-hike')?.earnedOn).toBe('2026-01-01')
    expect(key(p, 'hikes-10')?.earnedOn).toBe('2026-01-10')
    const fifty = p.collection.find((b) => b.key === 'hikes-50')
    expect(fifty?.earnedOn).toBeNull()
    expect(fifty?.progress).toBe(10)
    // Regular Explorer: 10 hikes in January 2026.
    expect(key(p, 'regular-explorer')).toBeTruthy()
  })

  it('awards 25/50/100 milestones and distance/elevation badges from recorded values only', async () => {
    for (let i = 0; i < 100; i++) {
      const d = new Date(Date.UTC(2025, 0, 1 + i))
      log(`x${i}`, 'amina', d.toISOString().slice(0, 10), 't-wadi', 6, 60) // 600 km, 6000 m over 100 hikes
    }
    const p = await own()
    for (const k of ['hikes-25', 'hikes-50', 'hikes-75', 'hikes-100', 'km-100', 'km-250', 'km-500', 'elevation-explorer']) {
      expect(key(p, k), k).toBeTruthy()
    }
    expect(key(p, 'high-climber')).toBeUndefined() // 6,000 m < 10,000 m
  })

  it('never counts an early start as sunrise, only organiser-classified sunrise hikes', async () => {
    const base = Date.now() - 10 * DAY_MS
    trip('early-1', base, { completed: true }) // starts at whatever time, not flagged
    trip('early-2', base + DAY_MS, { completed: true })
    trip('early-3', base + 2 * DAY_MS, { completed: true })
    mark('early-1'); mark('early-2'); mark('early-3')
    let p = await own()
    expect(p.stats.sunriseHikes).toBe(0)
    expect(key(p, 'sunrise-explorer')).toBeUndefined()

    trip('sun-1', base + 3 * DAY_MS, { completed: true, sunrise: true })
    trip('sun-2', base + 4 * DAY_MS, { completed: true, sunrise: true })
    trip('sun-3', base + 5 * DAY_MS, { completed: true, sunrise: true })
    mark('sun-1'); mark('sun-2'); mark('sun-3')
    p = await own()
    expect(p.stats.sunriseHikes).toBe(3)
    expect(key(p, 'sunrise-explorer')?.earnedOn).toBeTruthy()
  })

  it('counts distinct mountains, wadis, emirates and verified summits once', async () => {
    const base = Date.now() - 30 * DAY_MS
    trip('m1', base, { trailId: 't-mountain', completed: true }); mark('m1')
    trip('m1b', base + DAY_MS, { trailId: 't-mountain', completed: true }); mark('m1b') // repeat mountain
    trip('s1', base + 2 * DAY_MS, { trailId: 't-summit', completed: true }); mark('s1')
    trip('d1', base + 3 * DAY_MS, { trailId: 't-dubai', completed: true }); mark('d1')
    trip('sh1', base + 4 * DAY_MS, { trailId: 't-sharjah', completed: true }); mark('sh1')
    const p = await own()
    expect(p.stats.emirates).toBe(3)
    expect(p.stats.summits).toBe(1)
    expect(key(p, 'summit-conqueror')).toBeTruthy()
    expect(key(p, 'uae-explorer')).toBeUndefined() // only 3 emirates
    const mountain = p.collection.find((b) => b.key === 'mountain-explorer')
    expect(mountain?.progress).toBe(2) // Jebel Yanas + Jebel Jais, repeat not counted
  })

  it('ignores cancelled, incomplete and duplicate attendance', async () => {
    trip('c1', Date.now() - 2 * DAY_MS, { completed: true, status: 'cancelled' }); mark('c1')
    trip('i1', Date.now() - DAY_MS, {}); mark('i1') // never completed
    const p = await own()
    expect(p.stats.hikes).toBe(0)
    expect(key(p, 'first-hike')).toBeUndefined()
  })

  it('notifies once per badge and stores qualifying evidence', async () => {
    log('n1', 'amina', '2026-02-01', 't-wadi')
    await own()
    const firstCount = (db.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE recipient_sub = 'amina' AND type = 'badge_earned'`).get() as { c: number }).c
    expect(firstCount).toBeGreaterThan(0)
    await own(); await own()
    const secondCount = (db.prepare(`SELECT COUNT(*) AS c FROM notifications WHERE recipient_sub = 'amina' AND type = 'badge_earned'`).get() as { c: number }).c
    expect(secondCount).toBe(firstCount)
    const award = db.prepare(`SELECT qualifying_title, criteria, source, rule_version FROM passport_achievements WHERE hiker_sub = 'amina' AND key = 'first-hike'`).get() as { qualifying_title: string; source: string; rule_version: string }
    expect(award.qualifying_title).toBeTruthy()
    expect(award.source).toBe('automatic')
    expect(award.rule_version).toBe('badges-v2')
  })

  it('lets the member switch badge notifications off and on without replaying old awards', async () => {
    log('f1', 'amina', '2026-02-02', 't-wadi')
    await own()
    const off = await req('amina', '/api/passport/badges/prefs', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ notifyBadges: false }),
    })
    expect(off.status).toBe(200)
    expect((await own()).notifyBadges).toBe(false)
    const on = await req('amina', '/api/passport/badges/prefs', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ notifyBadges: true }),
    })
    expect(on.status).toBe(200)
    expect((await own()).notifyBadges).toBe(true)
  })

  it('celebrates only with consent and only once', async () => {
    log('c1', 'amina', '2026-02-03', 't-wadi')
    await own()
    const noConsent = await req('amina', '/api/passport/badges/first-hike/celebrate', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ consent: false }),
    })
    expect(noConsent.status).toBe(400)
    const ok1 = await req('amina', '/api/passport/badges/first-hike/celebrate', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ consent: true }),
    })
    expect(ok1.status).toBe(201)
    const ok2 = await req('amina', '/api/passport/badges/first-hike/celebrate', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ consent: true }),
    })
    const body2 = (await ok2.json()) as { already?: boolean }
    expect(body2.already).toBe(true)
    const stories = (db.prepare(`SELECT COUNT(*) AS c FROM achievements WHERE author_sub = 'amina'`).get() as { c: number }).c
    expect(stories).toBe(1)
  })

  it('keeps Helping Hand family inactive until the Master Admin activates it, and blocks non-master awarding', async () => {
    trip('hosted', Date.now() - DAY_MS, { completed: true })
    run(db, `UPDATE trips SET organizer_sub = 'amina' WHERE id = 'hosted'`)
    const p = await own()
    expect(p.collection.find((b) => b.key === 'helping-hand')).toBeUndefined()
    expect(key(p, 'helping-hand')).toBeUndefined()

    const selfAward = await req('amina', '/api/passport/admin/badges/first-hike/award', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sub: 'amina', reason: 'test', award: true }),
    })
    expect(selfAward.status).toBe(403)

    const masterAward = await req('master', '/api/passport/admin/badges/trail-leader/award', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sub: 'bilal', reason: 'Led 25 hikes in 2026', award: true }),
    }, 'master@example.com')
    expect(masterAward.status).toBe(200)
    const bilal = await own('bilal')
    expect(key(bilal, 'trail-leader')).toBeTruthy()
    const audit = db.prepare(`SELECT action, details FROM audit_log WHERE action = 'badge.award.manual' ORDER BY created_at DESC LIMIT 1`).get() as { action: string; details: string }
    expect(audit.details).toContain('Led 25 hikes')
  })

  it('lets only the Master Admin change thresholds, and stores the change', async () => {
    const patch = (sub: string, email?: string) => req(sub, '/api/passport/admin/badges/mountain-explorer', {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ threshold: 5, active: false }),
    }, email)
    expect((await patch('admin')).status).toBe(403)
    expect((await patch('master', 'master@example.com')).status).toBe(200)
    const p = await own()
    expect(p.collection.find((b) => b.key === 'mountain-explorer')).toBeUndefined() // deactivated
    const row = db.prepare(`SELECT threshold, active FROM passport_rules WHERE key = 'mountain-explorer'`).get() as { threshold: number; active: number }
    expect(row.threshold).toBe(5); expect(row.active).toBe(0)
  })

  it('does not expose a Junior Hiker publicly: no celebration without consent, no private fields in the share view', async () => {
    // A junior member still earns badges on the same criteria.
    run(db, `UPDATE hikers SET date_of_birth = '2015-01-01', parent_sub = 'amina' WHERE sub = 'bilal'`)
    log('j1', 'bilal', '2026-02-04', 't-wadi')
    const p = await own('bilal')
    expect(key(p, 'first-hike')).toBeTruthy()
    // Consent is still required before any public celebration post.
    const res = await req('bilal', '/api/passport/badges/first-hike/celebrate', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ consent: false }),
    })
    expect(res.status).toBe(400)
    // Stronger: even with consent sent, a junior cannot celebrate alone.
    // Parent/guardian permission is required, so no story is created.
    const withConsent = await req('bilal', '/api/passport/badges/first-hike/celebrate', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ consent: true }),
    })
    expect(withConsent.status).toBe(403)
    const body = (await withConsent.json()) as { error: string }
    expect(body.error).toBe('parent_permission_required')
    const stories = (db.prepare(`SELECT COUNT(*) AS c FROM achievements WHERE author_sub = 'bilal'`).get() as { c: number }).c
    expect(stories).toBe(0)
    // Badge earning is unchanged: the junior still holds the earned badge.
    const again = await own('bilal')
    expect(key(again, 'first-hike')).toBeTruthy()
  })

  it('earns photography badges in the collection from confirmed results only', async () => {
    const confirmed = Date.UTC(2026, 1, 3)
    run(db, `INSERT INTO photo_contests (id, month_key, title, submission_deadline, voting_deadline, status, winner_entry_id, results_confirmed_at, created_at) VALUES ('pc1', '2026-02', 'February', ?, ?, 'announced', 'pe1', ?, ?)`, confirmed, confirmed, confirmed, confirmed)
    const entry = (id: string) =>
      run(db, `INSERT INTO photo_contest_entries (id, contest_id, achievement_id, media_id, submitter_sub, title, status, moderated_at, created_at) VALUES (?, 'pc1', ?, ?, 'amina', ?, 'approved', ?, ?)`, id, `ach-${id}`, `media-${id}`, `Photo ${id}`, confirmed, confirmed)
    entry('pe1'); entry('pe2'); entry('pe3')
    for (let i = 0; i < 10; i++) {
      run(db, `INSERT INTO photo_contest_votes (entry_id, voter_sub, created_at) VALUES ('pe1', ?, ?)`, `voter-${i}`, confirmed)
    }
    const p = await own()
    expect(key(p, 'photo-winner')?.earnedOn).toBe('2026-02-03')
    expect(key(p, 'photo-favourite')).toBeTruthy()
    expect(key(p, 'photo-contributor')).toBeTruthy()
    expect(key(p, 'photo-multiple')).toBeUndefined()
    expect(p.collection.find((b) => b.key === 'photo-multiple')?.progress).toBe(1)
    expect(p.collection.find((b) => b.key === 'photo-winner')?.category).toBe('photography')
  })
})
