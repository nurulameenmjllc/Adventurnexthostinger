import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppContext } from '../env'
import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { publicPassportShare, passport } from './passport'
import { background, run } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = { APP_ORIGIN: 'http://localhost', ADMIN_EMAILS: 'admin@example.com', MASTER_ADMIN_EMAIL: 'master@example.com' } as never
const TRAIL = 'trail-passport'
const BARE_TRAIL = 'trail-no-numbers'

let db: DatabaseSync

/** The passport router with a fixed signed-in member, like the real app. */
function app(sub: string) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub, email: `${sub}@example.com` } as never)
    await next()
  })
  hono.route('/api/passport', passport)
  return hono
}

const get = (sub: string, path: string) => app(sub).request(path, {}, ENV, background().executionCtx)

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const at = Date.now()
  for (const [sub, name] of [
    ['amina', 'Amina'],
    ['bilal', 'Bilal'],
    ['admin', 'Admin'],
  ] as const) {
    run(
      db,
      `INSERT INTO hikers (sub, name, hue, email, membership_number, registration_complete, created_at, updated_at) VALUES (?, ?, 140, ?, ?, 1, ?, ?)`,
      sub,
      name,
      `${sub}@example.com`,
      sub === 'amina' ? 'AN001' : null,
      at - 400 * DAY_MS,
      at,
    )
  }
  run(db, `INSERT INTO trails (id, created_by, name, region, emirate, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES (?, 'admin', 'Wadi Showka Trail', 'RAK', 'Ras Al Khaimah', 9.5, 420, 180, 'moderate', ?, ?)`, TRAIL, at, at)
  run(db, `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, difficulty, created_at, updated_at) VALUES (?, 'admin', 'Unmeasured Trail', 'Dubai', 0, 0, 'easy', ?, ?)`, BARE_TRAIL, at, at)
})

function trip(id: string, meetAt: number, options: { status?: string; completed?: boolean; trailId?: string } = {}) {
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, status, completed_at, created_at, updated_at)
     VALUES (?, ?, 'admin', ?, 'hike', ?, ?, ?, ?, ?, ?)`,
    id,
    options.trailId ?? TRAIL,
    `Hike ${id}`,
    meetAt,
    meetAt + 4 * 3_600_000,
    options.status ?? 'open',
    options.completed ? meetAt + 4 * 3_600_000 : null,
    meetAt,
    meetAt,
  )
}

const mark = (tripId: string, sub: string) =>
  run(db, `INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES (?, ?, ?, ?)`, `m-${tripId}-${sub}`, tripId, sub, Date.now())

const log = (id: string, sub: string, date: string, trailId: string, distance = 10, elevation = 300) =>
  run(
    db,
    `INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, rating, created_at) VALUES (?, ?, ?, 'Wadi Showka Trail', ?, ?, ?, 150, 0, ?)`,
    id,
    sub,
    trailId,
    date,
    distance,
    elevation,
    Date.now(),
  )

const own = async (sub = 'amina') => {
  const response = await get(sub, '/api/passport')
  expect(response.status).toBe(200)
  return (await response.json()) as {
    stats: { hikes: number; distanceKm: number | null; elevationM: number | null; trails: number; places: number; regions: number; firstHike: string | null; lastHike: string | null }
    hikes: { title: string; source: string; date: string }[]
    badges: { key: string; earnedOn: string | null }[]
    places: { name: string; kind: string; visits: number }[]
    milestones: { yearNumber: number; hikes: number }[]
    issues: { issue: string }[]
    share: { token: string | null }
  }
}

describe('My Adventure Passport', () => {
  it('counts a completed hike once, and ignores pending, cancelled and upcoming hikes', async () => {
    trip('done', Date.now() - 3 * DAY_MS, { completed: true })
    trip('never-completed', Date.now() - 2 * DAY_MS)
    trip('cancelled', Date.now() - 2 * DAY_MS, { status: 'cancelled', completed: true })
    trip('upcoming', Date.now() + DAY_MS, { completed: true })
    mark('done', 'amina')
    mark('never-completed', 'amina')
    mark('cancelled', 'amina')
    mark('upcoming', 'amina')
    // A place on the hike is not attendance.
    run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES ('r1', 'never-completed', 'amina', 'accepted', ?)`, Date.now())

    const passportData = await own()
    expect(passportData.stats.hikes).toBe(1)
    // A group hike is named by its trail, which is the same identity the trail
    // library uses, so the same place never appears twice under different names.
    expect(passportData.hikes.map((hike) => hike.title)).toEqual(['Wadi Showka Trail'])
    // Distance and elevation come from the trail library record here.
    expect(passportData.stats.distanceKm).toBe(9.5)
    expect(passportData.stats.elevationM).toBe(420)
  })

  it('does not count the same trail and day twice, once logged and once marked', async () => {
    const meetAt = Date.now() - 5 * DAY_MS
    trip('same-day', meetAt, { completed: true })
    mark('same-day', 'amina')
    log('l1', 'amina', new Date(meetAt).toISOString().slice(0, 10), TRAIL)

    const passportData = await own()
    expect(passportData.stats.hikes).toBe(1)
    expect(passportData.hikes[0].source).toBe('log')
    expect(passportData.stats.distanceKm).toBe(10)
  })

  it('leaves distance and elevation unrecorded instead of inventing zero', async () => {
    trip('bare', Date.now() - DAY_MS, { completed: true, trailId: BARE_TRAIL })
    mark('bare', 'amina')

    const passportData = await own()
    expect(passportData.stats.hikes).toBe(1)
    expect(passportData.stats.distanceKm).toBeNull()
    expect(passportData.stats.elevationM).toBeNull()
    expect(passportData.issues.length).toBeGreaterThan(0)
  })

  it('counts a place once and keeps the first date and the number of visits', async () => {
    trip('first', Date.now() - 20 * DAY_MS, { completed: true })
    trip('second', Date.now() - 10 * DAY_MS, { completed: true })
    mark('first', 'amina')
    mark('second', 'amina')

    const passportData = await own()
    expect(passportData.stats.hikes).toBe(2)
    expect(passportData.stats.trails).toBe(1)
    const place = passportData.places.find((item) => item.name === 'Wadi Showka Trail')
    expect(place?.kind).toBe('wadi')
    expect(place?.visits).toBe(2)
  })

  it('awards the first-hike achievement on the date of that hike', async () => {
    const day = '2026-03-04'
    log('l2', 'amina', day, TRAIL)
    const passportData = await own()
    const first = passportData.badges.find((badge) => badge.key === 'first-hike')
    expect(first?.earnedOn).toBe(day)
    const stored = db.prepare(`SELECT earned_on FROM passport_achievements WHERE hiker_sub = 'amina' AND key = 'first-hike'`).get() as { earned_on: string }
    expect(stored.earned_on).toBe(day)
  })

  it('refuses another member and allows an admin to open a passport', async () => {
    trip('done', Date.now() - DAY_MS, { completed: true })
    mark('done', 'amina')

    const stranger = await get('bilal', '/api/passport/amina')
    expect(stranger.status).toBe(403)

    const admin = await get('admin', '/api/passport/amina')
    expect(admin.status).toBe(200)
    const body = (await admin.json()) as { identity: { name: string }; stats: { hikes: number } }
    expect(body.identity.name).toBe('Amina')
    expect(body.stats.hikes).toBe(1)
  })

  it('keeps a private passport closed until the member switches sharing on', async () => {
    trip('done', Date.now() - DAY_MS, { completed: true })
    mark('done', 'amina')

    const closed = await get('amina', '/api/passport/share')
    expect(((await closed.json()) as { token: string | null }).token).toBeNull()

    const turnOn = await app('amina').request(
      '/api/passport/share',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true, showPhoto: false, showMembershipNumber: false, showHistory: true }) },
      ENV,
      background().executionCtx,
    )
    expect(turnOn.status).toBe(200)
    const share = (await turnOn.json()) as { token: string; showMembershipNumber: boolean }

    const publicApp = new Hono<AppContext>()
    publicApp.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      await next()
    })
    publicApp.get('/api/passport/public/:token', publicPassportShare)
    const publicRead = await publicApp.request(`/api/passport/public/${share.token}`, {}, ENV, background().executionCtx)
    expect(publicRead.status).toBe(200)
    const shared = (await publicRead.json()) as { passport: { membershipNumber: string | null; picture: string | null; name: string; stats: { hikes: number; envTotal: number } } }
    expect(shared.passport.name).toBe('Amina')
    expect(shared.passport.stats.hikes).toBe(1)
    // The number stays out unless the member chose to show it.
    expect(shared.passport.membershipNumber).toBeNull()
    expect(Object.keys(shared.passport).sort()).toEqual(['badges', 'hikes', 'joinedAt', 'membershipNumber', 'name', 'picture', 'ramblerEditions', 'stats'])
    expect(shared.passport.stats.envTotal).toBeGreaterThanOrEqual(0)
    expect('envCleanup' in shared.passport.stats).toBe(false)

    // The page address serves the shell, so a visitor sees the designed page.
    const pageApp = new Hono<AppContext>()
    pageApp.get('/passport/shared/:token', (c) => c.html('<html><body>passport shell</body></html>'))
    const pageRead = await pageApp.request(`/passport/shared/${share.token}`, {}, ENV, background().executionCtx)
    expect(pageRead.status).toBe(200)
    expect(await pageRead.text()).toContain('passport shell')

    // Turning sharing off makes the old link dead.
    await app('amina').request(
      '/api/passport/share',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: false }) },
      ENV,
      background().executionCtx,
    )
    const after = await publicApp.request(`/api/passport/public/${share.token}`, {}, ENV, background().executionCtx)
    expect(after.status).toBe(404)
  })

  it('hides an under-18 RAMBLER record from the public share but keeps the private record and organiser list', async () => {
    const at = Date.now()
    // A junior and an adult, each with a verified RAMBLER finish.
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, date_of_birth, junior_status, created_at, updated_at) VALUES ('juniorp', 'Junior P', 140, 'juniorp@example.com', 1, '2015-01-01', 'approved', ?, ?)`, at - 900 * DAY_MS, at)
    run(db, `INSERT INTO rambler_editions (id, year, name, published, created_at, updated_at) VALUES ('ed2027', 2027, 'RAMBLER 2027', 1, ?, ?)`, at, at)
    const finish = (sub: string) => run(db, `INSERT INTO rambler_finishers (id, edition_id, hiker_sub, completed_on, verified_by, verified_at, created_at, updated_at) VALUES (?, 'ed2027', ?, '2027-01-24', 'admin', ?, ?, ?)`, `f-${sub}`, sub, at, at, at)
    finish('juniorp')
    finish('amina')
    // Sharing on for both.
    for (const sub of ['juniorp', 'amina'] as const) {
      const on = await app(sub).request('/api/passport/share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: true, showPhoto: false, showMembershipNumber: false, showHistory: true }) }, ENV, background().executionCtx)
      expect(on.status).toBe(200)
    }
    const tokenOf = async (sub: string) => ((await (await app(sub).request('/api/passport/share', {}, ENV, background().executionCtx)).json()) as { token: string }).token
    const publicApp = new Hono<AppContext>()
    publicApp.use('*', async (c, next) => { c.set('db', sqliteD1(db)); await next() })
    publicApp.get('/api/passport/public/:token', publicPassportShare)
    type Shared = { passport: { name: string; stats: { ramblerCompletions: number }; ramblerEditions: { year: number }[]; badges: { key: string }[] } }
    // Junior: badges and badge keys are hidden, but completions and editions stay visible.
    const juniorShared = (await (await publicApp.request(`/api/passport/public/${await tokenOf('juniorp')}`, {}, ENV, background().executionCtx)).json()) as Shared
    expect(juniorShared.passport.stats.ramblerCompletions).toBe(1)
    expect(juniorShared.passport.ramblerEditions).toHaveLength(1)
    // badge key must not appear for a junior.
    expect(juniorShared.passport.badges.find((b) => b.key.startsWith('rambler-'))).toBeUndefined()
    // Adult: unchanged.
    const adultShared = (await (await publicApp.request(`/api/passport/public/${await tokenOf('amina')}`, {}, ENV, background().executionCtx)).json()) as Shared
    expect(adultShared.passport.stats.ramblerCompletions).toBe(1)
    expect(adultShared.passport.ramblerEditions).toHaveLength(1)
    expect(adultShared.passport.badges.find((b) => b.key === 'rambler-finisher')).toBeDefined()
    // Private record for the junior still counts, with no badge.
    const ownJunior = await own('juniorp') as unknown as { stats: { ramblerCompletions: number }; ramblerCompletions: { year: number }[]; badges: { key: string }[] }
    expect(ownJunior.stats.ramblerCompletions).toBe(1)
    expect(ownJunior.ramblerCompletions).toHaveLength(1)
    expect(ownJunior.badges.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
    // Organiser audit list still keeps the junior finisher.
    const audit = db.prepare(`SELECT hiker_sub FROM rambler_finishers WHERE edition_id = 'ed2027' AND hiker_sub = 'juniorp' AND revoked_at IS NULL`).get() as { hiker_sub: string } | undefined
    expect(audit?.hiker_sub).toBe('juniorp')
  })
})
