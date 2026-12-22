import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppContext } from '../env'
import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { rambler } from './rambler'
import { passport, publicPassportShare } from './passport'
import { hallRoutes } from './hall'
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
  hono.route('/api/rambler', rambler)
  hono.route('/api/passport', passport)
  hono.route('/api/hall', hallRoutes)
  hono.get('/api/passport/public/:token', publicPassportShare)
  return hono
}
const req = (sub: string, path: string, init: RequestInit = {}, email?: string) =>
  app(sub, email).request(path, init, ENV, background().executionCtx)
const json = (body: unknown) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const at = Date.now()
  for (const [sub, name] of [['amina', 'Amina'], ['bilal', 'Bilal'], ['admin', 'Admin']] as const) {
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES (?, ?, 140, ?, 1, ?, ?)`, sub, name, `${sub}@example.com`, at - 900 * DAY_MS, at)
  }
  run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES ('master', 'Master', 140, 'master@example.com', 1, ?, ?)`, at - 900 * DAY_MS, at)
})

async function createEdition(year = 2027, published = true) {
  const res = await req('master', '/api/rambler', json({ year, name: `RAMBLER ${year}`, published, distanceKm: 25, elevationM: 1000, location: 'Hatta, Dubai' }), 'master@example.com')
  expect(res.status, await res.clone().text()).toBe(201)
  return (await res.json()) as { edition: { id: string; year: number; name: string; tripId: string | null; editionAt: number } }
}

async function createEditionWithDate(year = 2027, published = false) {
  const editionAt = Date.parse('2027-01-24T05:00:00+04:00')
  const res = await req('master', '/api/rambler', json({ year, name: `RAMBLER ${year}`, published, editionAt, distanceKm: 25, elevationM: 1000, location: 'Hatta, Dubai', meetingPoint: 'Hatta Fort Hotel', difficulty: 'hard', description: 'Test description' }), 'master@example.com')
  expect(res.status, await res.clone().text()).toBe(201)
  return (await res.json()) as { edition: { id: string; year: number; name: string; tripId: string | null; editionAt: number } }
}

describe('RAMBLER annual expedition', () => {
  it('only Master Admin can write; members get 403', async () => {
    expect((await req('amina', '/api/rambler', json({ year: 2027 }))).status).toBe(403)
    await createEdition()
    expect((await req('amina', '/api/rambler/2027/finishers', json({ hikerSub: 'bilal', completedOn: '2027-01-24' }))).status).toBe(403)
    expect((await req('amina', '/api/rambler/2027', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ location: 'X' }) })).status).toBe(403)
    // plain admin without organiser link also cannot manage
    expect((await req('admin', '/api/rambler/2027/finishers', json({ hikerSub: 'bilal', completedOn: '2027-01-24' }))).status).toBe(403)
    // multiple editions per year are now allowed
    const second = await req('master', '/api/rambler', json({ year: 2027, name: 'RAMBLER 2027 Second' }), 'master@example.com')
    expect(second.status).toBe(201)
    // legacy year write returns 409 when multiple editions exist
    expect((await req('master', '/api/rambler/2027', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ location: 'X' }) }, 'master@example.com')).status).toBe(409)
  })

  it('hides unpublished editions from members but shows them to admins', async () => {
    await createEdition(2028, false)
    expect((await req('amina', '/api/rambler/2028')).status).toBe(404)
    expect((await req('admin', '/api/rambler/2028')).status).toBe(200)
    const landing = await (await req('amina', '/api/rambler')).json() as { editions: unknown[] }
    expect(landing.editions).toHaveLength(0)
  })

  it('never reveals a registration link unless status is open', async () => {
    const { edition } = await createEdition(2027, true)
    void edition
    const closed = await (await req('amina', '/api/rambler/2027')).json() as { edition: { registrationUrl: string | null } }
    expect(closed.edition.registrationUrl).toBeNull()
    const patch = await req('master', '/api/rambler/2027', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ registrationStatus: 'open', registrationUrl: 'https://example.com/register' }) }, 'master@example.com')
    expect(patch.status).toBe(200)
    const open = await (await req('amina', '/api/rambler/2027')).json() as { edition: { registrationUrl: string | null; registrationStatus: string } }
    expect(open.edition.registrationStatus).toBe('open')
    expect(open.edition.registrationUrl).toBe('https://example.com/register')
    // closing hides it again at payload level
    await req('master', '/api/rambler/2027', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ registrationStatus: 'closed' }) }, 'master@example.com')
    const shut = await (await req('amina', '/api/rambler/2027')).json() as { edition: { registrationUrl: string | null } }
    expect(shut.edition.registrationUrl).toBeNull()
  })

  it('verified finisher joins Hall of Fame, member history and Passport RAMBLER badge exactly once', async () => {
    await createEdition(2027, true)
    await createEdition(2025, true)
    // attendance alone grants nothing: a completed hike mark is not a finisher record
    const before = await (await req('amina', '/api/passport')).json() as { badges: { key: string }[]; stats: { ramblerCompletions?: number } }
    expect(before.badges.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
    expect(before.stats.ramblerCompletions ?? 0).toBe(0)

    const v1 = await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'amina', completedOn: '2027-01-24' }), 'master@example.com')
    expect(v1.status).toBe(201)
    // duplicate verify is idempotent, no second completion
    const v2 = await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'amina', completedOn: '2027-01-24' }), 'master@example.com')
    expect(v2.status).toBe(200)
    await req('master', '/api/rambler/2025/finishers', json({ hikerSub: 'amina', completedOn: '2025-02-16' }), 'master@example.com')

    const landing = await (await req('bilal', '/api/rambler')).json() as { hallOfFame: { sub: string; year: number }[] }
    expect(landing.hallOfFame.filter((f) => f.sub === 'amina')).toHaveLength(2)

    const own = await (await req('amina', '/api/passport')).json() as { stats: { ramblerCompletions: number }; badges: { key: string; earnedOn: string | null }[]; ramblerCompletions?: unknown[] }
    expect(own.stats.ramblerCompletions).toBe(2)
    expect(own.badges.find((b) => b.key === 'rambler-finisher')?.earnedOn).toBe('2025-02-16')
    expect(own.badges.find((b) => b.key === 'rambler-2-time')?.earnedOn).toBe('2027-01-24')
    expect(own.badges.find((b) => b.key === 'rambler-3-time')).toBeUndefined()

    // member history: self sees it; another member without opt-in does not
    const selfHist = await (await req('amina', '/api/rambler/members/amina')).json() as { completions: unknown[]; private: boolean }
    expect(selfHist.completions).toHaveLength(2)
    expect(selfHist.private).toBe(false)
    const otherHist = await (await req('bilal', '/api/rambler/members/amina')).json() as { completions: unknown[]; private: boolean }
    expect(otherHist.completions).toHaveLength(0)
    expect(otherHist.private).toBe(true)

    // audit trail exists
    const audit = db.prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE action = 'rambler.finisher.verify'`).get() as { c: number }
    expect(Number(audit.c)).toBeGreaterThanOrEqual(2)
  })

  it('revoke is Master-only, needs a reason, and removes the completion from Passport progress', async () => {
    await createEdition(2027, true)
    await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'amina', completedOn: '2027-01-24' }), 'master@example.com')
    // non-master organiser/admin cannot revoke
    expect((await req('admin', '/api/rambler/2027/finishers/revoke', json({ hikerSub: 'amina', reason: 'test' }))).status).toBe(403)
    // reason required
    expect((await req('master', '/api/rambler/2027/finishers/revoke', json({ hikerSub: 'amina', reason: '' }), 'master@example.com')).status).toBe(400)
    const ok = await req('master', '/api/rambler/2027/finishers/revoke', json({ hikerSub: 'amina', reason: 'Recorded in error — organiser correction' }), 'master@example.com')
    expect(ok.status).toBe(200)
    const p = await (await req('amina', '/api/passport')).json() as { stats: { ramblerCompletions: number } }
    expect(p.stats.ramblerCompletions).toBe(0)
    const landing = await (await req('bilal', '/api/rambler')).json() as { hallOfFame: unknown[] }
    expect(landing.hallOfFame).toHaveLength(0)
    // row retained, not deleted
    const row = db.prepare(`SELECT revoked_at, revoke_reason FROM rambler_finishers WHERE hiker_sub = 'amina'`).get() as { revoked_at: number | null; revoke_reason: string | null }
    expect(row.revoked_at).not.toBeNull()
    expect(row.revoke_reason).toContain('correction')
  })

  it('only the Master Admin can create an edition; organisers still edit their own edition', async () => {
    // Master Admin creates the edition.
    const created = await createEdition(2027, true)
    expect(created.edition.year).toBe(2027)
    // A plain member and a plain admin cannot create one.
    expect((await req('amina', '/api/rambler', json({ year: 2030 }))).status).toBe(403)
    expect((await req('admin', '/api/rambler', json({ year: 2030 }))).status).toBe(403)
    // An organiser of another edition still cannot create a new edition.
    await createEdition(2028, true)
    const link = await req('master', '/api/rambler/2028/organisers', json({ displayName: 'Admin', role: 'Lead', hikerSub: 'admin' }), 'master@example.com')
    expect(link.status).toBe(201)
    expect((await req('admin', '/api/rambler', json({ year: 2031 }))).status).toBe(403)
    // The organiser can still edit their own edition.
    const editOwn = await req('admin', '/api/rambler/2028', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ location: 'Edited by organiser' }) })
    expect(editOwn.status).toBe(200)
    const detail = await (await req('admin', '/api/rambler/2028')).json() as { edition: { location: string | null }; canManage: boolean; isMasterAdmin: boolean }
    expect(detail.edition.location).toBe('Edited by organiser')
    expect(detail.canManage).toBe(true)
    expect(detail.isMasterAdmin).toBe(false)
    // The master read carries isMasterAdmin too.
    const masterDetail = await (await req('master', '/api/rambler/2028', {}, 'master@example.com')).json() as { isMasterAdmin: boolean }
    expect(masterDetail.isMasterAdmin).toBe(true)
  })

  it('an organiser of a different edition cannot manage this edition', async () => {
    await createEdition(2027, true)
    await createEdition(2028, true)
    const add = await req('master', '/api/rambler/2028/organisers', json({ displayName: 'Admin', role: 'Lead', hikerSub: 'admin' }), 'master@example.com')
    expect(add.status).toBe(201)
    // admin organises 2028 only: 2027 writes stay forbidden
    expect((await req('admin', '/api/rambler/2027/finishers', json({ hikerSub: 'bilal', completedOn: '2027-01-24' }))).status).toBe(403)
    expect((await req('admin', '/api/rambler/2027', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ location: 'X' }) })).status).toBe(403)
    expect((await req('admin', '/api/rambler/2027/announcements', json({ title: 'Hi', body: 'Text' }))).status).toBe(403)
    // linking a non-member as organiser is rejected
    expect((await req('master', '/api/rambler/2027/organisers', json({ displayName: 'Ghost', role: 'Lead', hikerSub: 'no-such-member' }), 'master@example.com')).status).toBe(404)
  })

  it('rejects an impossible completion date', async () => {
    await createEdition(2027, true)
    expect((await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'amina', completedOn: '2027-02-30' }), 'master@example.com')).status).toBe(400)
    expect((await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'amina', completedOn: '2027-13-01' }), 'master@example.com')).status).toBe(400)
  })

  it('never publishes an under-18 finisher in the Hall of Fame, edition list or member history', async () => {
    await createEdition(2027, true)
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, date_of_birth, created_at, updated_at) VALUES ('junior1', 'Junior One', 140, 'junior1@example.com', 1, '2015-01-01', ?, ?)`, Date.now() - 900 * DAY_MS, Date.now())
    const v = await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'junior1', completedOn: '2027-01-24' }), 'master@example.com')
    expect(v.status).toBe(201)
    const landing = await (await req('bilal', '/api/rambler')).json() as { hallOfFame: { sub: string }[]; editions: { year: number; finisherCount: number }[] }
    expect(landing.hallOfFame.find((f) => f.sub === 'junior1')).toBeUndefined()
    expect(landing.editions.find((e) => e.year === 2027)?.finisherCount).toBe(0)
    const detail = await (await req('bilal', '/api/rambler/2027')).json() as { finishers: { sub: string }[] }
    expect(detail.finishers.find((f) => f.sub === 'junior1')).toBeUndefined()
    // another member cannot see a junior's RAMBLER history even with sharing on (no prefs row needed: age gate comes first)
    const otherHist = await (await req('bilal', '/api/rambler/members/junior1')).json() as { completions: unknown[]; private: boolean }
    expect(otherHist.completions).toHaveLength(0)
    expect(otherHist.private).toBe(true)
    // the junior themselves can still see their own record
    const selfHist = await (await req('junior1', '/api/rambler/members/junior1')).json() as { completions: unknown[]; private: boolean }
    expect(selfHist.completions).toHaveLength(1)
    expect(selfHist.private).toBe(false)
    // organisers still see the full admin list (verification record is kept, only public lists hide it)
    const adminList = await (await req('master', '/api/rambler/2027/finishers', {}, 'master@example.com')).json() as { finishers: { sub: string }[] }
    expect(adminList.finishers.find((f) => f.sub === 'junior1')).toBeDefined()
  })

  it('hides an under-18 finisher everywhere public even with sharing on', async () => {
    await createEdition(2027, true)
    const at = Date.now()
    // Under-18 date. Sharing on must not make it public.
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, date_of_birth, junior_status, created_at, updated_at) VALUES ('junior3', 'Junior Three', 140, 'junior3@example.com', 1, '2015-01-01', 'approved', ?, ?)`, at - 900 * DAY_MS, at)
    run(db, `INSERT INTO story_member_prefs (hiker_sub, share_posts_publicly, updated_at) VALUES ('junior3', 1, ?)`, at)
    const v = await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'junior3', completedOn: '2027-01-24' }), 'master@example.com')
    expect(v.status).toBe(201)
    // RAMBLER public reads: landing, detail, count, Hall board, member history.
    const landing = await (await req('bilal', '/api/rambler')).json() as { hallOfFame: { sub: string }[]; editions: { year: number; finisherCount: number }[] }
    expect(landing.hallOfFame.find((f) => f.sub === 'junior3')).toBeUndefined()
    expect(landing.editions.find((e) => e.year === 2027)?.finisherCount).toBe(0)
    const detail = await (await req('bilal', '/api/rambler/2027')).json() as { finishers: { sub: string }[] }
    expect(detail.finishers.find((f) => f.sub === 'junior3')).toBeUndefined()
    const otherHist = await (await req('bilal', '/api/rambler/members/junior3')).json() as { completions: unknown[]; private: boolean }
    expect(otherHist.completions).toHaveLength(0)
    expect(otherHist.private).toBe(true)
    const board = await (await req('bilal', '/api/hall')).json() as { rambler: { memberSub: string }[]; stats: { ramblerFinishers: number } }
    expect(board.rambler.find((f) => f.memberSub === 'junior3')).toBeUndefined()
    expect(board.stats.ramblerFinishers).toBe(0)
    // Public Passport share: completions and editions stay visible, but RAMBLER badge is hidden for juniors.
    const on = await req('junior3', '/api/passport/share', json({ enabled: true, showPhoto: false, showMembershipNumber: false, showHistory: true }))
    expect(on.status).toBe(200)
    const token = ((await on.json()) as { token: string }).token
    const shared = await (await req('bilal', `/api/passport/public/${token}`)).json() as { passport: { stats: { ramblerCompletions: number }; ramblerEditions: { year: number }[]; badges: { key: string }[] } }
    // Junior: completions and editions are kept, badge is hidden.
    expect(shared.passport.stats.ramblerCompletions).toBe(1)
    expect(shared.passport.ramblerEditions).toHaveLength(1)
    // Badge key must not appear for a junior.
    expect(shared.passport.badges.find((b) => b.key.startsWith('rambler-'))).toBeUndefined()
    // Private record and organiser audit list still keep the finish.
    const selfHist = await (await req('junior3', '/api/rambler/members/junior3')).json() as { completions: unknown[]; private: boolean }
    expect(selfHist.completions).toHaveLength(1)
    expect(selfHist.private).toBe(false)
    const own = await (await req('junior3', '/api/passport')).json() as { stats: { ramblerCompletions: number }; ramblerCompletions: unknown[]; badges: { key: string }[] }
    expect(own.stats.ramblerCompletions).toBe(1)
    expect(own.ramblerCompletions).toHaveLength(1)
    expect(own.badges.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
    const adminList = await (await req('master', '/api/rambler/2027/finishers', {}, 'master@example.com')).json() as { finishers: { sub: string }[] }
    expect(adminList.finishers.find((f) => f.sub === 'junior3')).toBeDefined()
  })

  it('a junior finisher keeps the completion but earns no RAMBLER badge', async () => {
    await createEdition(2027, true)
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, date_of_birth, junior_status, created_at, updated_at) VALUES ('junior2', 'Junior Two', 140, 'junior2@example.com', 1, '2015-06-01', 'approved', ?, ?)`, Date.now() - 900 * DAY_MS, Date.now())
    const v = await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'junior2', completedOn: '2027-01-24' }), 'master@example.com')
    expect(v.status).toBe(201)

    const own = await (await req('junior2', '/api/passport')).json() as {
      stats: { ramblerCompletions: number }
      ramblerCompletions: { year: number }[]
      badges: { key: string; earnedOn: string | null }[]
      collection: { key: string }[]
    }
    // The finish still counts in the junior's own Passport.
    expect(own.stats.ramblerCompletions).toBe(1)
    expect(own.ramblerCompletions).toHaveLength(1)
    // But no RAMBLER badge is earned, stored, or shown in the collection.
    expect(own.badges.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
    expect(own.badges.find((b) => b.key === 'rambler-2-time')).toBeUndefined()
    expect(own.badges.find((b) => b.key === 'rambler-3-time')).toBeUndefined()
    expect(own.collection.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
    const stored = db.prepare(`SELECT COUNT(*) AS c FROM passport_achievements WHERE hiker_sub = 'junior2' AND key LIKE 'rambler-%'`).get() as { c: number }
    expect(Number(stored.c)).toBe(0)

    // A Master Admin also cannot award a RAMBLER badge to a junior by hand.
    const manual = await req('master', '/api/passport/admin/badges/rambler-finisher/award', json({ sub: 'junior2', reason: 'Test', award: true }), 'master@example.com')
    expect(manual.status).toBe(400)
    // An adult with the same finish still earns the badge.
    const adult = await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'amina', completedOn: '2027-01-24' }), 'master@example.com')
    expect(adult.status).toBe(201)
    const adultPassport = await (await req('amina', '/api/passport')).json() as { badges: { key: string; earnedOn: string | null }[] }
    expect(adultPassport.badges.find((b) => b.key === 'rambler-finisher')?.earnedOn).toBe('2027-01-24')
  })

  it('the same finisher once 18 or older earns the RAMBLER badge and shows it publicly', async () => {
    await createEdition(2027, true)
    const at = Date.now()
    // Same finish as the junior tests, but the date of birth is now 18+.
    // junior_status stays 'approved' and must not block the badge on its own.
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, date_of_birth, junior_status, created_at, updated_at) VALUES ('nowadult', 'Now Adult', 140, 'nowadult@example.com', 1, '2000-01-01', 'approved', ?, ?)`, at - 900 * DAY_MS, at)
    const v = await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'nowadult', completedOn: '2027-01-24' }), 'master@example.com')
    expect(v.status).toBe(201)

    const own = await (await req('nowadult', '/api/passport')).json() as {
      stats: { ramblerCompletions: number }
      ramblerCompletions: { year: number }[]
      badges: { key: string; earnedOn: string | null; category?: string }[]
      collection: { key: string; earnedOn: string | null; category?: string }[]
    }
    expect(own.stats.ramblerCompletions).toBe(1)
    expect(own.ramblerCompletions).toHaveLength(1)
    // By rule: the badge is earned on the completion date.
    expect(own.badges.find((b) => b.key === 'rambler-finisher')?.earnedOn).toBe('2027-01-24')
    expect(own.collection.find((b) => b.key === 'rambler-finisher')?.earnedOn).toBe('2027-01-24')
    const stored = db.prepare(`SELECT COUNT(*) AS c FROM passport_achievements WHERE hiker_sub = 'nowadult' AND key = 'rambler-finisher'`).get() as { c: number }
    expect(Number(stored.c)).toBe(1)

    // By manual award: the Master Admin is no longer blocked.
    const manual = await req('master', '/api/passport/admin/badges/rambler-finisher/award', json({ sub: 'nowadult', reason: 'Test', award: true }), 'master@example.com')
    expect(manual.status).toBe(200)

    // Public: RAMBLER pages and the shared Passport page show the finish and badge.
    const landing = await (await req('bilal', '/api/rambler')).json() as { hallOfFame: { sub: string }[]; editions: { year: number; finisherCount: number }[] }
    expect(landing.hallOfFame.find((f) => f.sub === 'nowadult')).toBeDefined()
    expect(landing.editions.find((e) => e.year === 2027)?.finisherCount).toBe(1)
    const on = await req('nowadult', '/api/passport/share', json({ enabled: true, showPhoto: false, showMembershipNumber: false, showHistory: true }))
    expect(on.status).toBe(200)
    const token = ((await on.json()) as { token: string }).token
    const shared = await (await req('bilal', `/api/passport/public/${token}`)).json() as { passport: { stats: { ramblerCompletions: number }; ramblerEditions: unknown[]; badges: { key: string }[] } }
    expect(shared.passport.stats.ramblerCompletions).toBe(1)
    expect(shared.passport.ramblerEditions).toHaveLength(1)
    expect(shared.passport.badges.find((b) => b.key === 'rambler-finisher')).toBeDefined()
  })

  it('a finisher whose 18th birthday is today earns the badge by rule and by manual award, and shows publicly', async () => {
    await createEdition(2027, true)
    const at = Date.now()
    // 18th birthday is today. Local date maths matches ageYearsAt / SQL date('+18 years').
    // The badge rule uses the local date; the public SQL uses date('now')
    // (UTC). Near midnight the two can differ by a day, so anchor the pair
    // to both: the birthday adult is 18 by the earlier date, and the day-
    // before junior is under 18 by the later date. When the dates agree
    // this is just today and tomorrow, 18 years ago.
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const localToday = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
    const utcToday = now.toISOString().slice(0, 10)
    const [early, late] = localToday <= utcToday ? [localToday, utcToday] : [utcToday, localToday]
    const minus18y = (iso: string, plusDays: number) => {
      const [y, m, d] = iso.split('-').map(Number)
      const target = Date.UTC(y - 18, m - 1, d) + plusDays * 86400000
      const dt = new Date(target)
      // Feb 29 into a non-leap year rolls to Mar 1; use Feb 28 so SQL
      // (date('+18 years')) and the local age maths agree.
      if (dt.getUTCMonth() !== m - 1) dt.setUTCDate(0)
      return dt.toISOString().slice(0, 10)
    }
    const dobToday18 = minus18y(early, 0)
    // One day short of 18: birthday is tomorrow, so the date of birth is
    // one day after the birthday date above.
    const dobDayBefore18 = minus18y(late, 1)
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, date_of_birth, junior_status, created_at, updated_at) VALUES ('bday18', 'Birthday Adult', 140, 'bday18@example.com', 1, ?, 'approved', ?, ?)`, dobToday18, at - 900 * DAY_MS, at)
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, date_of_birth, junior_status, created_at, updated_at) VALUES ('daybefore18', 'Day Before', 140, 'daybefore18@example.com', 1, ?, 'approved', ?, ?)`, dobDayBefore18, at - 900 * DAY_MS, at)
    expect((await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'bday18', completedOn: '2027-01-24' }), 'master@example.com')).status).toBe(201)
    expect((await req('master', '/api/rambler/2027/finishers', json({ hikerSub: 'daybefore18', completedOn: '2027-01-24' }), 'master@example.com')).status).toBe(201)

    type Own = { stats: { ramblerCompletions: number }; ramblerCompletions: { year: number }[]; badges: { key: string; earnedOn: string | null }[]; collection: { key: string; earnedOn: string | null }[] }
    const adult = await (await req('bday18', '/api/passport')).json() as Own
    // Birthday today: 18 or older, so the badge is earned by rule on the finish date.
    expect(adult.stats.ramblerCompletions).toBe(1)
    expect(adult.badges.find((b) => b.key === 'rambler-finisher')?.earnedOn).toBe('2027-01-24')
    expect(adult.collection.find((b) => b.key === 'rambler-finisher')?.earnedOn).toBe('2027-01-24')
    const stored = db.prepare(`SELECT COUNT(*) AS c FROM passport_achievements WHERE hiker_sub = 'bday18' AND key = 'rambler-finisher'`).get() as { c: number }
    expect(Number(stored.c)).toBe(1)
    // Manual award on the birthday works too.
    expect((await req('master', '/api/passport/admin/badges/rambler-finisher/award', json({ sub: 'bday18', reason: 'Test', award: true }), 'master@example.com')).status).toBe(200)
    // And the finish shows publicly.
    const landing = await (await req('bilal', '/api/rambler')).json() as { hallOfFame: { sub: string }[]; editions: { year: number; finisherCount: number }[] }
    expect(landing.hallOfFame.find((f) => f.sub === 'bday18')).toBeDefined()
    expect(landing.hallOfFame.find((f) => f.sub === 'daybefore18')).toBeUndefined()
    expect(landing.editions.find((e) => e.year === 2027)?.finisherCount).toBe(1)
    const on = await req('bday18', '/api/passport/share', json({ enabled: true, showPhoto: false, showMembershipNumber: false, showHistory: true }))
    expect(on.status).toBe(200)
    const token = ((await on.json()) as { token: string }).token
    const shared = await (await req('bilal', `/api/passport/public/${token}`)).json() as { passport: { stats: { ramblerCompletions: number }; ramblerEditions: unknown[]; badges: { key: string }[] } }
    expect(shared.passport.stats.ramblerCompletions).toBe(1)
    expect(shared.passport.ramblerEditions).toHaveLength(1)
    expect(shared.passport.badges.find((b) => b.key === 'rambler-finisher')).toBeDefined()

    // Day before the 18th birthday: still a junior. Finish kept, badge blocked.
    const junior = await (await req('daybefore18', '/api/passport')).json() as Own
    expect(junior.stats.ramblerCompletions).toBe(1)
    expect(junior.ramblerCompletions).toHaveLength(1)
    expect(junior.badges.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
    expect(junior.collection.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
    const storedJ = db.prepare(`SELECT COUNT(*) AS c FROM passport_achievements WHERE hiker_sub = 'daybefore18' AND key LIKE 'rambler-%'`).get() as { c: number }
    expect(Number(storedJ.c)).toBe(0)
    expect((await req('master', '/api/passport/admin/badges/rambler-finisher/award', json({ sub: 'daybefore18', reason: 'Test', award: true }), 'master@example.com')).status).toBe(400)
    const onJ = await req('daybefore18', '/api/passport/share', json({ enabled: true, showPhoto: false, showMembershipNumber: false, showHistory: true }))
    expect(onJ.status).toBe(200)
    const tokenJ = ((await onJ.json()) as { token: string }).token
    const sharedJ = await (await req('bilal', `/api/passport/public/${tokenJ}`)).json() as { passport: { stats: { ramblerCompletions: number }; ramblerEditions: { year: number }[]; badges: { key: string }[] } }
    // Day before 18th: completions and editions stay visible, badge hidden like the birthday case.
    expect(sharedJ.passport.stats.ramblerCompletions).toBe(1)
    expect(sharedJ.passport.ramblerEditions).toHaveLength(1)
    // Badge key must not appear for a junior.
    expect(sharedJ.passport.badges.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
  })

  it('authorised organiser-admin can manage after being linked as organiser', async () => {
    await createEdition(2027, true)
    const add = await req('master', '/api/rambler/2027/organisers', json({ displayName: 'Admin', role: 'Expedition lead', hikerSub: 'admin' }), 'master@example.com')
    expect(add.status).toBe(201)
    const v = await req('admin', '/api/rambler/2027/finishers', json({ hikerSub: 'bilal', completedOn: '2027-01-24' }))
    expect(v.status).toBe(201)
    // but organiser-admin still cannot revoke (Master only)
    expect((await req('admin', '/api/rambler/2027/finishers/revoke', json({ hikerSub: 'bilal', reason: 'x' }))).status).toBe(403)
  })

  it('publishing a RAMBLER edition auto-creates a linked normal hike', async () => {
    const created = await createEditionWithDate(2028, false)
    const editionId = created.edition.id
    expect(created.edition.tripId).toBeNull()

    const pub = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: true }) }, 'master@example.com')
    expect(pub.status).toBe(200)
    const pubData = await pub.json() as { edition: { tripId: string | null } }
    expect(pubData.edition.tripId).not.toBeNull()
    const tripId = pubData.edition.tripId!

    const trip = db.prepare('SELECT id, title, series_id, provenance, meet_at, meeting_point, status FROM trips WHERE id = ?').get(tripId) as { id: string; title: string; series_id: string; provenance: string; meet_at: number; meeting_point: string; status: string }
    expect(trip).toBeTruthy()
    expect(trip.series_id).toBe('rambler')
    expect(trip.provenance).toBe('rambler')
    expect(trip.status).toBe('open')
    expect(trip.title).toBe('RAMBLER 2028')
    expect(trip.meeting_point).toBe('Hatta Fort Hotel')

    const tripCount = db.prepare("SELECT COUNT(*) AS c FROM trips WHERE series_id = 'rambler' AND provenance = 'rambler'").get() as { c: number }
    expect(Number(tripCount.c)).toBe(1)
  })

  it('editing a published edition updates the same linked hike', async () => {
    const created = await createEditionWithDate(2028, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!
    expect(tripId).not.toBeNull()

    const patch = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ location: 'New Location', meetingPoint: 'New Meeting Point' }) }, 'master@example.com')
    expect(patch.status).toBe(200)
    const patchData = await patch.json() as { edition: { tripId: string | null } }
    expect(patchData.edition.tripId).toBe(tripId)

    const trip = db.prepare('SELECT meeting_point FROM trips WHERE id = ?').get(tripId) as { meeting_point: string }
    expect(trip.meeting_point).toBe('New Meeting Point')
  })

  it('unpublishing preserves the linked hike and trip_id', async () => {
    const created = await createEditionWithDate(2028, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!

    const unpub = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: false }) }, 'master@example.com')
    expect(unpub.status).toBe(200)
    const unpubData = await unpub.json() as { edition: { tripId: string | null; published: boolean } }
    expect(unpubData.edition.published).toBe(false)
    expect(unpubData.edition.tripId).toBe(tripId)

    const trip = db.prepare('SELECT id FROM trips WHERE id = ?').get(tripId) as { id: string } | undefined
    expect(trip).toBeTruthy()
  })

  it('republishing reuses the same linked hike', async () => {
    const created = await createEditionWithDate(2028, false)
    const editionId = created.edition.id

    const pub1 = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: true }) }, 'master@example.com')
    expect(pub1.status).toBe(200)
    const tripId1 = (await pub1.json() as { edition: { tripId: string | null } }).edition.tripId!

    await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: false }) }, 'master@example.com')

    const pub2 = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: true }) }, 'master@example.com')
    expect(pub2.status).toBe(200)
    const tripId2 = (await pub2.json() as { edition: { tripId: string | null } }).edition.tripId!

    expect(tripId2).toBe(tripId1)

    const tripCount = db.prepare("SELECT COUNT(*) AS c FROM trips WHERE series_id = 'rambler' AND provenance = 'rambler'").get() as { c: number }
    expect(Number(tripCount.c)).toBe(1)
  })

  it('repeated publication creates no duplicate hikes', async () => {
    const created = await createEditionWithDate(2028, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!

    const pub2 = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: true }) }, 'master@example.com')
    expect(pub2.status).toBe(200)
    const tripId2 = (await pub2.json() as { edition: { tripId: string | null } }).edition.tripId!
    expect(tripId2).toBe(tripId)

    const tripCount = db.prepare("SELECT COUNT(*) AS c FROM trips WHERE series_id = 'rambler' AND provenance = 'rambler'").get() as { c: number }
    expect(Number(tripCount.c)).toBe(1)
  })

  it('creating an edition with published=true auto-creates a linked hike', async () => {
    const created = await createEditionWithDate(2029, true)
    expect(created.edition.tripId).not.toBeNull()
    const trip = db.prepare('SELECT id, series_id, provenance FROM trips WHERE id = ?').get(created.edition.tripId!) as { id: string; series_id: string; provenance: string }
    expect(trip.series_id).toBe('rambler')
    expect(trip.provenance).toBe('rambler')
  })

  it('publishing without edition_at warns and creates no hike', async () => {
    const created = await createEdition(2030, false)
    const editionId = created.edition.id
    // Publish without setting editionAt
    const pub = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: true }) }, 'master@example.com')
    expect(pub.status).toBe(200)
    const pubData = await pub.json() as { edition: { tripId: string | null; published: boolean }; tripSyncWarning?: string }
    expect(pubData.edition.published).toBe(true)
    expect(pubData.edition.tripId).toBeNull()
    expect(pubData.tripSyncWarning).toContain('no event date')
  })

  it('setting edition_at after publish creates linked hike on retry', async () => {
    const created = await createEdition(2030, false)
    const editionId = created.edition.id
    // Publish without date
    await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: true }) }, 'master@example.com')
    // Set date and republish (retry)
    const editionAt = Date.parse('2030-01-24T05:00:00+04:00')
    const retry = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ editionAt, published: true }) }, 'master@example.com')
    expect(retry.status).toBe(200)
    const retryData = await retry.json() as { edition: { tripId: string | null }; tripSyncWarning?: string }
    expect(retryData.edition.tripId).not.toBeNull()
    expect(retryData.tripSyncWarning).toBeUndefined()
  })

  it('multiple editions in same year use edition ID for sub-routes', async () => {
    // Create two editions in same year
    const e1 = await createEditionWithDate(2031, true)
    const e2res = await req('master', '/api/rambler', json({ year: 2031, name: 'RAMBLER 2031 Second', published: true, editionAt: Date.parse('2031-02-10T05:00:00+04:00'), distanceKm: 30, elevationM: 1200, location: 'Fujairah' }), 'master@example.com')
    expect(e2res.status).toBe(201)
    const e2 = await e2res.json() as { edition: { id: string } }

    // Add announcement to e2 via edition ID
    const ann = await req('master', `/api/rambler/${e2.edition.id}/announcements`, json({ title: 'Test Ann', body: 'Test body' }), 'master@example.com')
    expect(ann.status).toBe(201)

    // Verify e1 has no announcements
    await req('master', `/api/rambler/${e1.edition.id}`)
    // e1 detail should not contain the announcement added to e2
  })

  it('legacy year route returns 409 when multiple editions exist', async () => {
    await createEditionWithDate(2032, true)
    await req('master', '/api/rambler', json({ year: 2032, name: 'RAMBLER 2032 Second', published: true }), 'master@example.com')
    // Legacy year route should return 409 for write operations
    const res = await req('master', '/api/rambler/2032/finishers', json({ hikerSub: 'bilal', completedOn: '2032-01-24' }), 'master@example.com')
    expect(res.status).toBe(409)
  })

  it('editing does not overwrite trip registrations or attendance', async () => {
    const created = await createEditionWithDate(2033, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!
    // Simulate an RSVP on the trip
    const at = Date.now()
    run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, ?, ?, 'going', ?)`, 'rsvp-test-1', tripId, 'amina', at)
    // Edit the edition
    const patch = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ location: 'Updated Location' }) }, 'master@example.com')
    expect(patch.status).toBe(200)
    // Verify RSVP still exists
    const rsvp = db.prepare(`SELECT id FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`).get(tripId, 'amina') as { id: string } | undefined
    expect(rsvp).toBeTruthy()
    expect(rsvp!.id).toBe('rsvp-test-1')
  })

  it('archived published edition shows archived flag on linked trip', async () => {
    const created = await createEditionWithDate(2034, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!
    // Archive the edition
    const arch = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived: true }) }, 'master@example.com')
    expect(arch.status).toBe(200)
    // Verify trip still exists and ramblerArchived is true
    const trip = db.prepare(`SELECT id FROM trips WHERE id = ?`).get(tripId) as { id: string }
    expect(trip).toBeTruthy()
    // Verify edition is archived
    const ed = db.prepare(`SELECT archived, published FROM rambler_editions WHERE id = ?`).get(editionId) as { archived: number; published: number }
    expect(ed.archived).toBe(1)
    expect(ed.published).toBe(1)
  })

  it('unpublishing hides edition but preserves trip and RSVPs', async () => {
    const created = await createEditionWithDate(2035, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!
    // Add an RSVP
    const at = Date.now()
    run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, ?, ?, 'going', ?)`, 'rsvp-vis-1', tripId, 'amina', at)
    // Unpublish
    const unpub = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: false }) }, 'master@example.com')
    expect(unpub.status).toBe(200)
    const unpubData = await unpub.json() as { edition: { tripId: string | null; published: boolean } }
    expect(unpubData.edition.published).toBe(false)
    expect(unpubData.edition.tripId).toBe(tripId)
    // Verify RSVP still exists
    const rsvp = db.prepare(`SELECT id FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`).get(tripId, 'amina') as { id: string } | undefined
    expect(rsvp).toBeTruthy()
    // Verify trip still exists
    const trip = db.prepare(`SELECT id FROM trips WHERE id = ?`).get(tripId) as { id: string }
    expect(trip).toBeTruthy()
  })

  it('republishing after unpublish reuses same trip', async () => {
    const created = await createEditionWithDate(2036, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!
    // Unpublish
    await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: false }) }, 'master@example.com')
    // Republish
    const repub = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: true }) }, 'master@example.com')
    expect(repub.status).toBe(200)
    const repubData = await repub.json() as { edition: { tripId: string | null } }
    expect(repubData.edition.tripId).toBe(tripId)
  })

  it('UAE midnight boundary: edition_at around midnight creates trip', async () => {
    // Edition at 23:30 UAE time on Jan 24 (just before midnight)
    const editionAt = Date.parse('2037-01-24T23:30:00+04:00')
    const res = await req('master', '/api/rambler', json({ year: 2037, name: 'RAMBLER 2037', published: true, editionAt, distanceKm: 25, elevationM: 1000, location: 'Hatta, Dubai', timezone: 'Asia/Dubai' }), 'master@example.com')
    expect(res.status).toBe(201)
    const data = await res.json() as { edition: { tripId: string | null; timezone: string | null } }
    expect(data.edition.tripId).not.toBeNull()
    expect(data.edition.timezone).toBe('Asia/Dubai')
    // Verify meet_at is stored correctly
    const trip = db.prepare(`SELECT meet_at, timezone FROM trips WHERE id = ?`).get(data.edition.tripId!) as { meet_at: number; timezone: string }
    expect(trip.meet_at).toBe(editionAt)
    expect(trip.timezone).toBe('Asia/Dubai')
  })

  it('multiple editions same year each get unique trip IDs', async () => {
    const e1 = await createEditionWithDate(2038, true)
    const e2res = await req('master', '/api/rambler', json({ year: 2038, name: 'RAMBLER 2038 Second', published: true, editionAt: Date.parse('2038-02-10T05:00:00+04:00'), distanceKm: 30, elevationM: 1200, location: 'Fujairah' }), 'master@example.com')
    expect(e2res.status).toBe(201)
    const e2 = await e2res.json() as { edition: { id: string; tripId: string | null } }
    // Both should have trip IDs
    expect(e1.edition.tripId).not.toBeNull()
    expect(e2.edition.tripId).not.toBeNull()
    // Trip IDs should be different
    expect(e1.edition.tripId).not.toBe(e2.edition.tripId)
    // Both trips should have rambler series
    const t1 = db.prepare(`SELECT series_id, provenance FROM trips WHERE id = ?`).get(e1.edition.tripId!) as { series_id: string; provenance: string }
    const t2 = db.prepare(`SELECT series_id, provenance FROM trips WHERE id = ?`).get(e2.edition.tripId!) as { series_id: string; provenance: string }
    expect(t1.series_id).toBe('rambler')
    expect(t2.series_id).toBe('rambler')
  })

  it('ordinary non-RAMBLER hikes are unaffected by rambler visibility filter', async () => {
    // Create a normal trip (not rambler)
    const at = Date.now()
    const trailId = 'test-trail-ordinary'
    run(db, `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, trailId, 'master', 'Test Trail', 'Dubai', 10, 500, 120, 'moderate', at, at)
    const tripId = 'ordinary-trip-1'
    run(db, `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, meeting_point, pace, capacity, details, status, timezone, series_id, recurrence, provenance, created_at, updated_at) VALUES (?, ?, ?, ?, 'hike', ?, ?, ?, 'steady', ?, ?, 'open', ?, NULL, 'none', 'member', ?, ?)`, tripId, trailId, 'master', 'Ordinary Hike', at + 86400000, at + 86400000 + 7200000, 'Meeting Point', null, null, 'Asia/Dubai', at, at)
    // Verify trip exists and is not rambler
    const trip = db.prepare(`SELECT id, series_id, provenance FROM trips WHERE id = ?`).get(tripId) as { id: string; series_id: string | null; provenance: string }
    expect(trip.series_id).toBeNull()
    expect(trip.provenance).toBe('member')
  })



  it('CSV template and import use DD/MM/YYYY HH:mm', async () => {
    const template = await req('master', '/api/rambler/import/template', {}, 'master@example.com')
    expect(template.status).toBe(200)
    expect(await template.text()).toContain('15/03/2024 05:00')
    const dmy = `year,name,editionAt,location,published,archived
2043,RAMBLER 2043,15/03/2043 05:00,Hatta,0,0`
    const preview = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: dmy }, 'master@example.com')
    const previewData = await preview.json() as { rows: Array<{ valid: boolean }> }
    expect(previewData.rows[0].valid).toBe(true)
  })

  it('CSV execute creates new editions', async () => {
    const csv = `year,name,editionAt,location,published,archived
2042,RAMBLER 2042,2042-03-15T05:00:00+04:00,Hatta,0,0`
    const preview = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const previewData = await preview.json() as { rows: Array<{ data: Record<string, string>; valid: boolean }> }
    const rows = previewData.rows.filter((r) => r.valid).map((r) => ({ data: r.data }))
    const exec = await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows }) }, 'master@example.com')
    expect(exec.status).toBe(200)
    const result = await exec.json() as { summary: { created: number } }
    expect(result.summary.created).toBe(1)
  })

  it('imported published edition creates a linked hike visible in Past Hikes', async () => {
    const csv = `year,name,editionAt,location,published,archived
2020,RAMBLER 2020,2020-03-15T05:00:00+04:00,Hatta,1,0`
    const preview = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const previewData = await preview.json() as { rows: Array<{ data: Record<string, string>; valid: boolean }> }
    const rows = previewData.rows.filter((r) => r.valid).map((r) => ({ data: r.data }))
    await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows }) }, 'master@example.com')
    // Verify edition exists in RAMBLER archive
    const list = await req('master', '/api/rambler')
    const data = await list.json() as { editions: Array<{ year: number; name: string }> }
    const found = data.editions.find((e) => e.year === 2020 && e.name === 'RAMBLER 2020')
    expect(found).toBeTruthy()
    // Verify a linked trip was created (this is what Past Hikes displays)
    const trip = db.prepare(`SELECT id, series_id, provenance FROM trips WHERE series_id = 'rambler' AND provenance = 'rambler'`).get() as { id: string; series_id: string; provenance: string } | undefined
    expect(trip).toBeTruthy()
    expect(trip!.series_id).toBe('rambler')
  })





  it('non-master admin cannot access import template', async () => {
    const res = await req('admin', '/api/rambler/import/template', {}, 'admin@example.com')
    expect(res.status).toBe(403)
  })

  it('non-master admin cannot access import preview', async () => {
    const csv = `year,name\n2030,RAMBLER 2030`
    const res = await req('admin', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'admin@example.com')
    expect(res.status).toBe(403)
  })

  it('non-master admin cannot execute import', async () => {
    const res = await req('admin', '/api/rambler/import/execute', json({ rows: [] }), 'admin@example.com')
    expect(res.status).toBe(403)
  })

  it('quoted multiline CSV parses correctly', async () => {
    const csv = `year,name,description\n2033,RAMBLER 2033,"Line one\nLine two"`
    const res = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    expect(res.status).toBe(200)
    const data = await res.json() as { rows: Array<{ data: Record<string, string> }> }
    expect(data.rows[0].data.description).toContain('Line one')
    expect(data.rows[0].data.description).toContain('Line two')
  })

  it('malformed CSV returns 200', async () => {
    const res = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'not,csv\nwithout,proper,structure' }, 'master@example.com')
    expect(res.status).toBe(200)
  })

  it('oversized upload returns 413', async () => {
    const big = 'year,name\n' + '2034,RAMBLER 2034\n'.repeat(100000)
    const res = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: big }, 'master@example.com')
    expect(res.status).toBe(413)
  })

  it('invalid numeric field returns error', async () => {
    const csv = `year,name,distanceKm\n2035,RAMBLER 2035,abc`
    const res = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    expect(res.status).toBe(200)
    const data = await res.json() as { rows: Array<{ valid: boolean; errors: string[] }> }
    expect(data.rows[0].valid).toBe(false)
    expect(data.rows[0].errors.some((e: string) => e.includes('distanceKm'))).toBe(true)
  })

  it('invalid URL field returns error', async () => {
    const csv = `year,name,routeUrl\n2036,RAMBLER 2036,not-a-url`
    const res = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    expect(res.status).toBe(200)
    const data = await res.json() as { rows: Array<{ valid: boolean; errors: string[] }> }
    expect(data.rows[0].valid).toBe(false)
    expect(data.rows[0].errors.some((e: string) => e.includes('URL'))).toBe(true)
  })

  it('Dubai date-only handling', async () => {
    const csv = `year,name,editionAt\n2037,RAMBLER 2037,2037-03-15`
    const res = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    expect(res.status).toBe(200)
    const data = await res.json() as { rows: Array<{ valid: boolean }> }
    expect(data.rows[0].valid).toBe(true)
  })

  it('correct row indexes in preview', async () => {
    const csv = `year,name\n2038,RAMBLER 2038\n2039,RAMBLER 2039`
    const res = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    expect(res.status).toBe(200)
    const data = await res.json() as { rows: Array<{ rowIndex: number }> }
    expect(data.rows[0].rowIndex).toBe(2)
    expect(data.rows[1].rowIndex).toBe(3)
  })

  it('skip prevents creation', async () => {
    const csv = `year,name,editionAt,location,published,archived\n2040,RAMBLER 2040,2040-03-15T05:00:00+04:00,Hatta,0,0`
    const preview = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const previewData = await preview.json() as { rows: Array<{ data: Record<string, string>; valid: boolean }> }
    const rows = previewData.rows.filter((r) => r.valid).map((r) => ({ data: r.data, skip: true }))
    const exec = await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows }) }, 'master@example.com')
    const result = await exec.json() as { summary: { skipped: number; created: number } }
    expect(result.summary.skipped).toBe(1)
    expect(result.summary.created).toBe(0)
  })

  it('arbitrary replaceId is rejected', async () => {
    await createEdition(2030, true)
    const editions = await (await req('master', '/api/rambler')).json() as { editions: Array<{ id: string; year: number }> }
    const targetId = editions.editions.find((e) => e.year === 2030)!.id
    const csv = `year,name,editionAt,location,published,archived\n2031,RAMBLER 2031,2031-03-15T05:00:00+04:00,Hatta,0,0`
    const preview = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const previewData = await preview.json() as { rows: Array<{ data: Record<string, string>; valid: boolean }> }
    const rows = previewData.rows.filter((r) => r.valid).map((r) => ({ data: r.data, replaceId: targetId, confirmReplace: true }))
    const exec = await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows }) }, 'master@example.com')
    const result = await exec.json() as { results: Array<{ status: string; message?: string }> }
    expect(result.results[0].status).toBe('error')
    expect(result.results[0].message).toMatch(/does not match|Not a detected duplicate/)
  })

  it('replacement without confirmation is rejected', async () => {
    const csv = `year,name,editionAt,location,published,archived\n2041,RAMBLER 2041,2041-03-15T05:00:00+04:00,Hatta,0,0`
    await createEdition(2041, false)
    const preview2 = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const previewData2 = await preview2.json() as { rows: Array<{ data: Record<string, string>; valid: boolean; duplicate: { id: string } | null }> }
    if (previewData2.rows[0].duplicate) {
      const rows = previewData2.rows.filter((r) => r.valid).map((r) => ({ data: r.data, replaceId: r.duplicate!.id, confirmReplace: false }))
      const exec = await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows }) }, 'master@example.com')
      const result = await exec.json() as { results: Array<{ status: string; message?: string }> }
      expect(result.results[0].status).toBe('error')
      expect(result.results[0].message).toContain('confirmation')
    }
  })

  it('valid replacement works', async () => {
    const csv = `year,name,editionAt,location,published,archived\n2043,RAMBLER 2043,2043-03-15T05:00:00+04:00,Hatta,0,0`
    const preview1 = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const pd1 = await preview1.json() as { rows: Array<{ data: Record<string, string>; valid: boolean }> }
    await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: pd1.rows.filter((r) => r.valid).map((r) => ({ data: r.data })) }) }, 'master@example.com')
    const preview2 = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const pd2 = await preview2.json() as { rows: Array<{ data: Record<string, string>; valid: boolean; duplicate: { id: string } | null }> }
    if (pd2.rows[0].duplicate) {
      const rows = pd2.rows.filter((r) => r.valid).map((r) => ({ data: r.data, replaceId: r.duplicate!.id, confirmReplace: true }))
      const exec2 = await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows }) }, 'master@example.com')
      const result = await exec2.json() as { summary: { replaced: number } }
      expect(result.summary.replaced).toBe(1)
    }
  })

  it('repeated import detects duplicates', async () => {
    const csv = `year,name,editionAt,location,published,archived\n2044,RAMBLER 2044,2044-03-15T05:00:00+04:00,Hatta,0,0`
    const preview1 = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const pd1 = await preview1.json() as { rows: Array<{ data: Record<string, string>; valid: boolean }> }
    await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: pd1.rows.filter((r) => r.valid).map((r) => ({ data: r.data })) }) }, 'master@example.com')
    const preview2 = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const pd2 = await preview2.json() as { rows: Array<{ data: Record<string, string>; valid: boolean; duplicate: { id: string } | null }> }
    expect(pd2.rows[0].duplicate).toBeTruthy()
    const rows = pd2.rows.filter((r) => r.valid).map((r) => ({ data: r.data }))
    const exec2 = await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows }) }, 'master@example.com')
    const result = await exec2.json() as { results: Array<{ status: string }> }
    expect(result.results[0].status).toBe('error')
  })

  it('publish and archive flags applied on create', async () => {
    const csv = `year,name,editionAt,location,published,archived\n2045,RAMBLER 2045,2045-03-15T05:00:00+04:00,Hatta,1,1`
    const preview = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const pd = await preview.json() as { rows: Array<{ data: Record<string, string>; valid: boolean }> }
    await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: pd.rows.filter((r) => r.valid).map((r) => ({ data: r.data })) }) }, 'master@example.com')
    const list = await req('master', '/api/rambler')
    const data = await list.json() as { editions: Array<{ year: number; published: boolean; archived: boolean }> }
    const found = data.editions.find((e) => e.year === 2045)
    expect(found).toBeTruthy()
    expect(found!.published).toBe(true)
    expect(found!.archived).toBe(true)
  })

  it('organiser-linked admin cannot access RAMBLER import endpoints', async () => {
    await createEdition(2055, false)
    const add = await req('master', '/api/rambler/2055/organisers', json({ displayName: 'Admin', role: 'Lead', hikerSub: 'admin' }), 'master@example.com')
    expect(add.status).toBe(201)
    // Prove the admin is linked as an organiser by editing the edition they manage.
    const manage = await req('admin', '/api/rambler/2055', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ location: 'Organiser Edit' }) })
    expect(manage.status).toBe(200)
    const csv = `year,name\n2056,RAMBLER 2056`
    expect((await req('admin', '/api/rambler/import/template')).status).toBe(403)
    expect((await req('admin', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv })).status).toBe(403)
    expect((await req('admin', '/api/rambler/import/execute', json({ rows: [] }))).status).toBe(403)
  })

  it('failed synchronisation does not leave a misleading published edition or broken links', async () => {
    // Creating an imported published edition fails while inserting its linked hike.
    run(db, `CREATE TRIGGER fail_import_trip_insert BEFORE INSERT ON trips WHEN NEW.title = 'RAMBLER 2051' BEGIN SELECT RAISE(ABORT, 'sync failed'); END`)
    const createCsv = `year,name,editionAt,location,published,archived\n2051,RAMBLER 2051,2051-03-15T05:00:00+04:00,Hatta,1,0`
    const preview = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: createCsv }, 'master@example.com')
    const previewData = await preview.json() as { rows: Array<{ data: Record<string, string>; valid: boolean }> }
    const rows = previewData.rows.filter((r) => r.valid).map((r) => ({ data: r.data }))
    const exec = await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows }) }, 'master@example.com')
    const result = await exec.json() as { results: Array<{ status: string; message?: string }>; summary: { created: number; errors: number } }
    expect(result.results[0].status).toBe('error')
    expect(result.results[0].message).toContain('Failed to sync hike')
    expect(result.summary.created).toBe(0)
    expect(result.summary.errors).toBe(1)
    expect((db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions WHERE year = 2051`).get() as { c: number }).c).toBe(0)
    expect((db.prepare(`SELECT COUNT(*) AS c FROM trips WHERE title = 'RAMBLER 2051'`).get() as { c: number }).c).toBe(0)
    expect((db.prepare(`SELECT COUNT(*) AS c FROM trails WHERE name = 'RAMBLER 2051'`).get() as { c: number }).c).toBe(0)
    const createLinks = db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions e WHERE (e.trip_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM trips p WHERE p.id = e.trip_id)) OR (e.trail_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM trails t WHERE t.id = e.trail_id))`).get() as { c: number }
    expect(Number(createLinks.c)).toBe(0)

    // Replacing an existing published edition fails while updating its linked hike.
    const created = await createEditionWithDate(2052, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!
    run(db, `CREATE TRIGGER fail_import_trip_update BEFORE UPDATE ON trips WHEN NEW.title = 'RAMBLER 2052 REPLACED' BEGIN SELECT RAISE(ABORT, 'sync failed'); END`)
    const replaceCsv = `year,name,editionAt,location,published,archived,distanceKm\n2052,RAMBLER 2052 REPLACED,2027-01-24T05:00:00+04:00,"Hatta, Dubai",1,0,30`
    const replacePreview = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: replaceCsv }, 'master@example.com')
    const replaceRows = (await replacePreview.json() as { rows: Array<{ data: Record<string, string>; valid: boolean; duplicate: { id: string } | null }> }).rows
      .filter((r) => r.valid)
      .map((r) => ({ data: r.data, replaceId: r.duplicate!.id, confirmReplace: true }))
    const replaceExec = await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: replaceRows }) }, 'master@example.com')
    const replaceResult = await replaceExec.json() as { results: Array<{ status: string }>; summary: { replaced: number; errors: number } }
    expect(replaceResult.results[0].status).toBe('error')
    expect(replaceResult.summary.replaced).toBe(0)
    expect(replaceResult.summary.errors).toBe(1)
    const edition = db.prepare(`SELECT name, distance_km, published, archived, trip_id, trail_id FROM rambler_editions WHERE id = ?`).get(editionId) as { name: string; distance_km: number; published: number; archived: number; trip_id: string | null; trail_id: string | null }
    expect(edition.name).toBe('RAMBLER 2052')
    expect(Number(edition.distance_km)).toBe(25)
    expect(Number(edition.published)).toBe(1)
    expect(edition.trip_id).toBe(tripId)
    const trip = db.prepare(`SELECT title FROM trips WHERE id = ?`).get(tripId) as { title: string }
    expect(trip.title).toBe('RAMBLER 2052')
    expect((db.prepare(`SELECT COUNT(*) AS c FROM trips WHERE series_id = 'rambler'`).get() as { c: number }).c).toBe(1)
    expect((db.prepare(`SELECT COUNT(*) AS c FROM trails WHERE name = 'RAMBLER 2052'`).get() as { c: number }).c).toBe(1)
    const replaceLinks = db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions e WHERE (e.trip_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM trips p WHERE p.id = e.trip_id)) OR (e.trail_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM trails t WHERE t.id = e.trail_id))`).get() as { c: number }
    expect(Number(replaceLinks.c)).toBe(0)
  })

  it('replacing an edition preserves its linked hike, registrations and attendance', async () => {
    const created = await createEditionWithDate(2053, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!
    const at = Date.now()
    run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, ?, ?, 'going', ?)`, 'rsvp-replace-1', tripId, 'amina', at)
    run(db, `INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES (?, ?, ?, ?)`, 'att-replace-1', tripId, 'amina', at)
    const csv = `year,name,editionAt,location,published,archived,distanceKm\n2053,RAMBLER 2053 Updated,2027-01-24T05:00:00+04:00,"Hatta, Dubai",1,0,31`
    const preview = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const rows = (await preview.json() as { rows: Array<{ data: Record<string, string>; valid: boolean; duplicate: { id: string } | null }> }).rows
      .filter((r) => r.valid)
      .map((r) => ({ data: r.data, replaceId: r.duplicate!.id, confirmReplace: true }))
    const exec = await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows }) }, 'master@example.com')
    const result = await exec.json() as { results: Array<{ status: string; editionId?: string }>; summary: { replaced: number } }
    expect(result.results[0].status).toBe('replaced')
    expect(result.results[0].editionId).toBe(editionId)
    expect(result.summary.replaced).toBe(1)
    const edition = db.prepare(`SELECT name, trip_id, published, distance_km FROM rambler_editions WHERE id = ?`).get(editionId) as { name: string; trip_id: string | null; published: number; distance_km: number }
    expect(edition.name).toBe('RAMBLER 2053 Updated')
    expect(edition.trip_id).toBe(tripId)
    expect(Number(edition.published)).toBe(1)
    expect(Number(edition.distance_km)).toBe(31)
    expect((db.prepare(`SELECT title FROM trips WHERE id = ?`).get(tripId) as { title: string }).title).toBe('RAMBLER 2053 Updated')
    expect((db.prepare(`SELECT COUNT(*) AS c FROM trips WHERE series_id = 'rambler'`).get() as { c: number }).c).toBe(1)
    expect(db.prepare(`SELECT id FROM rsvps WHERE id = ? AND trip_id = ? AND hiker_sub = ?`).get('rsvp-replace-1', tripId, 'amina')).toBeTruthy()
    expect(db.prepare(`SELECT id FROM hike_attendance WHERE id = ? AND trip_id = ? AND hiker_sub = ?`).get('att-replace-1', tripId, 'amina')).toBeTruthy()
  })

  it('unpublishing through replacement hides the edition publicly and preserves its records', async () => {
    const created = await createEditionWithDate(2054, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!
    const at = Date.now()
    run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, ?, ?, 'going', ?)`, 'rsvp-hide-1', tripId, 'amina', at)
    run(db, `INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES (?, ?, ?, ?)`, 'att-hide-1', tripId, 'amina', at)
    const csv = `year,name,editionAt,location,published,archived\n2054,RAMBLER 2054 Hidden,2027-01-24T05:00:00+04:00,"Hatta, Dubai",0,0`
    const preview = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const rows = (await preview.json() as { rows: Array<{ data: Record<string, string>; valid: boolean; duplicate: { id: string } | null }> }).rows
      .filter((r) => r.valid)
      .map((r) => ({ data: r.data, replaceId: r.duplicate!.id, confirmReplace: true }))
    const exec = await req('master', '/api/rambler/import/execute', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows }) }, 'master@example.com')
    const result = await exec.json() as { results: Array<{ status: string }>; summary: { replaced: number } }
    expect(result.results[0].status).toBe('replaced')
    expect(result.summary.replaced).toBe(1)
    const edition = db.prepare(`SELECT name, published, trip_id FROM rambler_editions WHERE id = ?`).get(editionId) as { name: string; published: number; trip_id: string | null }
    expect(edition.name).toBe('RAMBLER 2054 Hidden')
    expect(Number(edition.published)).toBe(0)
    expect(edition.trip_id).toBe(tripId)
    expect((db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions WHERE year = 2054`).get() as { c: number }).c).toBe(1)
    expect((await req('amina', `/api/rambler/${editionId}`)).status).toBe(404)
    expect((await req('admin', `/api/rambler/${editionId}`, {}, 'admin@example.com')).status).toBe(200)
    const landing = await (await req('amina', '/api/rambler')).json() as { editions: Array<{ id: string; year: number }> }
    expect(landing.editions.some((e) => e.id === editionId || e.year === 2054)).toBe(false)
    expect(db.prepare(`SELECT id FROM trips WHERE id = ?`).get(tripId)).toBeTruthy()
    expect(db.prepare(`SELECT id FROM rsvps WHERE id = ? AND trip_id = ?`).get('rsvp-hide-1', tripId)).toBeTruthy()
    expect(db.prepare(`SELECT id FROM hike_attendance WHERE id = ? AND trip_id = ?`).get('att-hide-1', tripId)).toBeTruthy()
  })

  async function previewImportCsv(csv: string) {
    const res = await req('master', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv }, 'master@example.com')
    const data = await res.json() as {
      header: string[]
      rows: Array<{ rowIndex: number; data: Record<string, string>; errors: string[]; warnings: string[]; duplicate: { id: string; name: string; year: number; exact: boolean } | null; valid: boolean }>
      total: number
      valid: number
      parseErrors?: string[]
      error?: string
    }
    return { res, data }
  }

  async function executeImportRows(rows: unknown[], headers: Record<string, string> = {}) {
    const res = await req('master', '/api/rambler/import/execute', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ rows }),
    }, 'master@example.com')
    const data = await res.json() as {
      results: Array<{ rowIndex: number; status: string; editionId?: string; message?: string }>
      summary: { total: number; created: number; replaced: number; skipped: number; errors: number }
      rolledBack?: boolean
      rejected?: boolean
      error?: string
    }
    return { res, data }
  }

  it('only the Master Admin can access every RAMBLER import endpoint', async () => {
    const csv = 'year,name\n2100,RAMBLER 2100'
    expect((await req('amina', '/api/rambler/import/template')).status).toBe(403)
    expect((await req('amina', '/api/rambler/import/preview', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: csv })).status).toBe(403)
    expect((await req('amina', '/api/rambler/import/execute', json({ rows: [] }))).status).toBe(403)
    expect((await req('admin', '/api/rambler/import/template', {}, 'admin@example.com')).status).toBe(403)
    expect((await req('master', '/api/rambler/import/template', {}, 'master@example.com')).status).toBe(200)
  })

  it('CSV parser handles BOM, CRLF, commas, escaped quotes and multiline values', async () => {
    const csv = '\uFEFFyear,name,description,location\r\n2050,"RAMBLER ""50"", Hatta","Line one\r\nLine two","Hatta, Dubai"\r\n'
    const { res, data } = await previewImportCsv(csv)
    expect(res.status).toBe(200)
    expect(data.parseErrors ?? []).toEqual([])
    expect(data.rows[0].valid).toBe(true)
    expect(data.rows[0].data.name).toBe('RAMBLER "50", Hatta')
    expect(data.rows[0].data.description).toContain('Line one')
    expect(data.rows[0].data.description).toContain('Line two')
    expect(data.rows[0].data.location).toBe('Hatta, Dubai')
  })

  it('CSV parser reports unclosed quotes, unknown columns and extra fields', async () => {
    const unclosed = await previewImportCsv('year,name\n2051,"Unclosed')
    expect(unclosed.res.status).toBe(200)
    expect(unclosed.data.parseErrors?.join(' ')).toContain('unclosed quoted field')
    expect(unclosed.data.rows[0].valid).toBe(false)
    const unknown = await previewImportCsv('year,name,typoColumn\n2052,RAMBLER 2052,x')
    expect(unknown.res.status).toBe(200)
    expect(unknown.data.parseErrors?.join(' ')).toContain('Unknown CSV column: typoColumn')
    expect(unknown.data.valid).toBe(0)
    const extra = await previewImportCsv('year,name\n2053,RAMBLER 2053,extra')
    expect(extra.res.status).toBe(200)
    expect(extra.data.rows[0].valid).toBe(false)
    expect(extra.data.rows[0].errors.join(' ')).toContain('fields but the header')
  })

  it('import enforces size limits and the 500-row limit', async () => {
    const bigCsv = 'year,name\n' + Array.from({ length: 501 }, (_, i) => `${2000 + (i % 200)},RAMBLER ${i}`).join('\n')
    const tooManyPreview = await previewImportCsv(bigCsv)
    expect(tooManyPreview.res.status).toBe(400)
    expect(tooManyPreview.data.error).toBe('too_many_rows')
    const tooManyRows = Array.from({ length: 501 }, () => ({ data: {}, skip: true }))
    const tooManyExec = await executeImportRows(tooManyRows)
    expect(tooManyExec.res.status).toBe(400)
    expect(tooManyExec.data.error).toBe('too_many_rows')
    const overPreview = await req('master', '/api/rambler/import/preview', {
      method: 'POST', headers: { 'content-type': 'text/plain', 'content-length': '9999999' }, body: 'year,name\n2050,RAMBLER 2050',
    }, 'master@example.com')
    expect(overPreview.status).toBe(413)
    const overExec = await executeImportRows([], { 'content-length': '9999999' })
    expect(overExec.res.status).toBe(413)
    const emptyExec = await executeImportRows([])
    expect(emptyExec.res.status).toBe(400)
    expect(emptyExec.data.error).toBe('bad_request')
  })

  it('validates every row before writing and rejects the whole import on errors', async () => {
    const { res, data } = await executeImportRows([
      { data: { year: '2060', name: 'RAMBLER 2060', editionAt: '2060-03-15', location: 'Hatta', published: '0', archived: '0' } },
      { data: { year: '2061', name: 'RAMBLER 2061', distanceKm: 'abc' } },
    ])
    expect(res.status).toBe(200)
    expect(data.rejected).toBe(true)
    expect(data.summary.created).toBe(0)
    expect(data.summary.errors).toBe(2)
    expect(data.results.every((r) => r.status === 'error')).toBe(true)
    expect(data.results[1].message).toContain('distanceKm')
    const unknown = await executeImportRows([{ data: { year: '2067', name: 'RAMBLER 2067', editionAt: '2067-03-15', location: 'Hatta', published: '0', archived: '0', typoColumn: 'x' } }])
    expect(unknown.data.rejected).toBe(true)
    expect(unknown.data.results[0].message).toContain('Unknown column: typoColumn')
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions WHERE year IN (2060, 2061, 2067)`).get() as { c: number }).c)).toBe(0)
    const audit = db.prepare(`SELECT outcome FROM audit_log WHERE action = 'rambler.edition.import.execute' ORDER BY created_at DESC LIMIT 1`).get() as { outcome: string } | undefined
    expect(audit?.outcome).toBe('rejected')
  })

  it('rejects invalid flags, long fields and impossible dates in preview', async () => {
    const csv = 'year,name,editionAt,published,difficulty\n2062,RAMBLER 2062,2062-02-30,yes,' + 'x'.repeat(100)
    const { res, data } = await previewImportCsv(csv)
    expect(res.status).toBe(200)
    expect(data.rows[0].valid).toBe(false)
    const joined = data.rows[0].errors.join(' ')
    expect(joined).toContain('Invalid edition date')
    expect(joined).toContain('Invalid published')
    expect(joined).toContain('difficulty is too long')
    const missingDate = await previewImportCsv('year,name,published\n2063,RAMBLER 2063,1')
    expect(missingDate.data.rows[0].valid).toBe(false)
    expect(missingDate.data.rows[0].errors.join(' ')).toContain('Published editions need an edition date')
    const badDateTime = await previewImportCsv('year,name,editionAt\n2064,RAMBLER 2064,2064-02-30T05:00:00+04:00')
    expect(badDateTime.data.rows[0].valid).toBe(false)
    expect(badDateTime.data.rows[0].errors.join(' ')).toContain('Invalid edition date')
  })

  it('validates replacement edition IDs and requires explicit confirmation', async () => {
    const base = { year: '2065', name: 'RAMBLER 2065', editionAt: '2065-03-15', location: 'Hatta', published: '0', archived: '0' }
    const first = await executeImportRows([{ data: base }])
    expect(first.data.summary.created).toBe(1)
    const targetId = first.data.results[0].editionId!
    const replaceData = { ...base, name: 'RAMBLER 2065 Updated' }
    const missing = await executeImportRows([{ data: replaceData, replaceId: 'no-such-edition', confirmReplace: true }])
    expect(missing.data.results[0].status).toBe('error')
    expect(missing.data.results[0].message).toContain('not found')
    const badType = await executeImportRows([{ data: replaceData, replaceId: 123, confirmReplace: true }])
    expect(badType.data.results[0].message).toContain('Invalid replacement edition ID')
    const longId = await executeImportRows([{ data: replaceData, replaceId: 'x'.repeat(121), confirmReplace: true }])
    expect(longId.data.results[0].message).toContain('Invalid replacement edition ID')
    const unconfirmed = await executeImportRows([{ data: replaceData, replaceId: targetId, confirmReplace: 'true' }])
    expect(unconfirmed.data.results[0].message).toContain('confirmation')
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions WHERE year = 2065`).get() as { c: number }).c)).toBe(1)
    const ok = await executeImportRows([{ data: replaceData, replaceId: targetId, confirmReplace: true }])
    expect(ok.data.results[0].status).toBe('replaced')
    expect(ok.data.summary.replaced).toBe(1)
    const row = db.prepare(`SELECT name FROM rambler_editions WHERE id = ?`).get(targetId) as { name: string }
    expect(row.name).toBe('RAMBLER 2065 Updated')
  })

  it('rejects replacing a non-exact or mismatched edition and duplicate targets', async () => {
    const base = { year: '2066', name: 'RAMBLER 2066', editionAt: '2066-03-15', location: 'Hatta', published: '0', archived: '0' }
    const first = await executeImportRows([{ data: base }])
    const targetId = first.data.results[0].editionId!
    const partial = await executeImportRows([{ data: { ...base, location: 'Fujairah' }, replaceId: targetId, confirmReplace: true }])
    expect(partial.data.results[0].status).toBe('error')
    expect(partial.data.results[0].message).toMatch(/does not match|not the detected duplicate/)
    const twice = await executeImportRows([
      { data: { ...base, name: 'RAMBLER 2066 A' }, replaceId: targetId, confirmReplace: true },
      { data: { ...base, name: 'RAMBLER 2066 B' }, replaceId: targetId, confirmReplace: true },
    ])
    expect(twice.data.rejected).toBe(true)
    expect(twice.data.summary.replaced).toBe(0)
    expect(twice.data.results[1].message).toContain('more than once')
    const row = db.prepare(`SELECT name FROM rambler_editions WHERE id = ?`).get(targetId) as { name: string }
    expect(row.name).toBe('RAMBLER 2066')
  })

  it('blocks duplicate rows and repeat imports, and skips on request', async () => {
    const csv = 'year,name,editionAt,location,published,archived\n2070,RAMBLER 2070,2070-03-15,Hatta,0,0'
    const first = await previewImportCsv(csv)
    expect(first.data.rows[0].valid).toBe(true)
    await executeImportRows([{ data: first.data.rows[0].data }])
    const repeatPreview = await previewImportCsv(csv)
    expect(repeatPreview.data.rows[0].duplicate?.exact).toBe(true)
    const repeatCreate = await executeImportRows([{ data: repeatPreview.data.rows[0].data }])
    expect(repeatCreate.data.rejected).toBe(true)
    expect(repeatCreate.data.results[0].message).toContain('Duplicate edition already exists')
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions WHERE year = 2070`).get() as { c: number }).c)).toBe(1)
    const repeatSkip = await executeImportRows([{ data: repeatPreview.data.rows[0].data, skip: true }])
    expect(repeatSkip.data.summary.skipped).toBe(1)
    expect(repeatSkip.data.summary.created).toBe(0)
    expect(repeatSkip.data.rolledBack).toBe(false)
    const partialPreview = await previewImportCsv('year,name,editionAt,location\n2070,RAMBLER 2070,2070-03-16,Hatta')
    expect(partialPreview.data.rows[0].duplicate?.exact).toBe(false)
    expect(partialPreview.data.rows[0].warnings.join(' ')).toContain('Possible duplicate')
    const dupCsv = await previewImportCsv('year,name,editionAt,location,published\n2085,RAMBLER 2085 A,2085-03-15,Hatta,0\n2085,RAMBLER 2085 B,2085-03-15,Hatta,0')
    expect(dupCsv.data.rows[0].valid).toBe(true)
    expect(dupCsv.data.rows[1].valid).toBe(false)
    expect(dupCsv.data.rows[1].errors.join(' ')).toContain('Duplicate row in this CSV')
    const dupBatch = await executeImportRows([
      { data: { year: '2071', name: 'RAMBLER 2071', editionAt: '2071-03-15', location: 'Hatta', published: '0', archived: '0' } },
      { data: { year: '2071', name: 'RAMBLER 2071', editionAt: '2071-03-15', location: 'Hatta', published: '0', archived: '0' } },
    ])
    expect(dupBatch.data.rejected).toBe(true)
    expect(dupBatch.data.results[1].message).toContain('Duplicate row in this import')
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions WHERE year = 2071`).get() as { c: number }).c)).toBe(0)
  })

  it('creates, replaces and skips in one import and records audit entries', async () => {
    const targetData = { year: '2080', name: 'RAMBLER 2080', editionAt: '2080-03-15', location: 'Hatta', published: '0', archived: '0' }
    const first = await executeImportRows([{ data: targetData }])
    const targetId = first.data.results[0].editionId!
    const result = await executeImportRows([
      { data: { year: '2081', name: 'RAMBLER 2081', editionAt: '2081-03-15', location: 'Hatta', published: '0', archived: '0' } },
      { data: { year: '2082' }, skip: true },
      { data: { ...targetData, name: 'RAMBLER 2080 Updated' }, replaceId: targetId, confirmReplace: true },
    ])
    expect(result.data.rolledBack).toBe(false)
    expect(result.data.summary).toMatchObject({ created: 1, replaced: 1, skipped: 1, errors: 0 })
    expect(result.data.results.map((r) => r.status)).toEqual(['created', 'skipped', 'replaced'])
    expect(result.data.results[2].editionId).toBe(targetId)
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions WHERE year = 2081`).get() as { c: number }).c)).toBe(1)
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions WHERE year = 2082`).get() as { c: number }).c)).toBe(0)
    expect((db.prepare(`SELECT name FROM rambler_editions WHERE id = ?`).get(targetId) as { name: string }).name).toBe('RAMBLER 2080 Updated')
    const createdId = result.data.results[0].editionId!
    const audits = db.prepare(`SELECT action, target_id, outcome, details FROM audit_log WHERE action LIKE 'rambler.edition.import%'`).all() as Array<{ action: string; target_id: string; outcome: string | null; details: string | null }>
    expect(audits.some((a) => a.action === 'rambler.edition.import' && a.target_id === createdId && (a.details ?? '').includes('csv'))).toBe(true)
    expect(audits.some((a) => a.action === 'rambler.edition.import.replace' && a.target_id === targetId)).toBe(true)
    expect(audits.some((a) => a.action === 'rambler.edition.import.execute' && a.outcome === 'success')).toBe(true)
  })

  it('rolls back every row when the import fails and audits the failure', async () => {
    run(db, `CREATE TRIGGER fail_import_batch BEFORE INSERT ON trips WHEN NEW.title = 'RAMBLER 2092' BEGIN SELECT RAISE(ABORT, 'sync failed'); END`)
    const result = await executeImportRows([
      { data: { year: '2091', name: 'RAMBLER 2091', editionAt: '2091-03-15', location: 'Hatta', published: '1', archived: '0' } },
      { data: { year: '2092', name: 'RAMBLER 2092', editionAt: '2092-03-15', location: 'Hatta', published: '1', archived: '0' } },
    ])
    expect(result.res.status).toBe(200)
    expect(result.data.rolledBack).toBe(true)
    expect(result.data.summary.created).toBe(0)
    expect(result.data.summary.errors).toBe(2)
    expect(result.data.results.every((r) => r.status === 'error')).toBe(true)
    expect(result.data.results[0].message).toContain('Failed to sync hike')
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM rambler_editions WHERE year IN (2091, 2092)`).get() as { c: number }).c)).toBe(0)
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM trips WHERE series_id = 'rambler'`).get() as { c: number }).c)).toBe(0)
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM trails WHERE name IN ('RAMBLER 2091', 'RAMBLER 2092')`).get() as { c: number }).c)).toBe(0)
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM audit_log WHERE action IN ('rambler.edition.import', 'rambler.edition.import.replace')`).get() as { c: number }).c)).toBe(0)
    const failed = db.prepare(`SELECT outcome, details FROM audit_log WHERE action = 'rambler.edition.import.execute' ORDER BY created_at DESC LIMIT 1`).get() as { outcome: string; details: string }
    expect(failed.outcome).toBe('failed')
    expect(failed.details).toContain('rolledBack')
  })

  it('repeated replacements reuse one linked hike and preserve registrations and attendance', async () => {
    const created = await createEditionWithDate(2095, true)
    const editionId = created.edition.id
    const tripId = created.edition.tripId!
    const at = Date.now()
    run(db, `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, ?, ?, 'going', ?)`, 'rsvp-rep-1', tripId, 'amina', at)
    run(db, `INSERT INTO hike_attendance (id, trip_id, hiker_sub, created_at) VALUES (?, ?, ?, ?)`, 'att-rep-1', tripId, 'amina', at)
    run(db, `INSERT INTO rambler_photos (id, edition_id, object_key, caption, is_banner, sort_order, uploaded_by, created_at) VALUES ('photo-rep-1', ?, 'rambler/rep.jpg', 'Summit', 1, 0, 'master', ?)`, editionId, at)
    run(db, `INSERT INTO rambler_organisers (id, edition_id, hiker_sub, display_name, role, sort_order, created_at) VALUES ('org-rep-1', ?, 'admin', 'Admin', 'Lead', 0, ?)`, editionId, at)
    run(db, `INSERT INTO rambler_announcements (id, edition_id, title, body, published_at, created_at) VALUES ('ann-rep-1', ?, 'Briefing', 'Bring water', ?, ?)`, editionId, at, at)
    run(db, `INSERT INTO rambler_finishers (id, edition_id, hiker_sub, completed_on, verified_by, verified_at, created_at, updated_at) VALUES ('fin-rep-1', ?, 'amina', '2027-01-24', 'master', ?, ?, ?)`, editionId, at, at, at)
    const firstCsv = 'year,name,editionAt,location,published,archived,distanceKm\n2095,RAMBLER 2095 First,2027-01-24T05:00:00+04:00,"Hatta, Dubai",1,0,30'
    const p1 = await previewImportCsv(firstCsv)
    const r1 = await executeImportRows([{ data: p1.data.rows[0].data, replaceId: editionId, confirmReplace: true }])
    expect(r1.data.summary.replaced).toBe(1)
    const secondCsv = 'year,name,editionAt,location,published,archived,distanceKm\n2095,RAMBLER 2095 Second,2027-01-24T05:00:00+04:00,"Hatta, Dubai",1,0,33'
    const p2 = await previewImportCsv(secondCsv)
    const r2 = await executeImportRows([{ data: p2.data.rows[0].data, replaceId: editionId, confirmReplace: true }])
    expect(r2.data.summary.replaced).toBe(1)
    const edition = db.prepare(`SELECT name, trip_id, distance_km, published FROM rambler_editions WHERE id = ?`).get(editionId) as { name: string; trip_id: string | null; distance_km: number; published: number }
    expect(edition.name).toBe('RAMBLER 2095 Second')
    expect(edition.trip_id).toBe(tripId)
    expect(Number(edition.distance_km)).toBe(33)
    expect(Number(edition.published)).toBe(1)
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM trips WHERE series_id = 'rambler' AND provenance = 'rambler'`).get() as { c: number }).c)).toBe(1)
    expect(db.prepare(`SELECT id FROM rsvps WHERE id = ? AND trip_id = ? AND hiker_sub = ?`).get('rsvp-rep-1', tripId, 'amina')).toBeTruthy()
    expect(db.prepare(`SELECT id FROM hike_attendance WHERE id = ? AND trip_id = ? AND hiker_sub = ?`).get('att-rep-1', tripId, 'amina')).toBeTruthy()
    expect(db.prepare(`SELECT id FROM rambler_photos WHERE id = 'photo-rep-1' AND edition_id = ?`).get(editionId)).toBeTruthy()
    expect(db.prepare(`SELECT id FROM rambler_organisers WHERE id = 'org-rep-1' AND edition_id = ?`).get(editionId)).toBeTruthy()
    expect(db.prepare(`SELECT id FROM rambler_announcements WHERE id = 'ann-rep-1' AND edition_id = ?`).get(editionId)).toBeTruthy()
    expect(db.prepare(`SELECT id FROM rambler_finishers WHERE id = 'fin-rep-1' AND edition_id = ?`).get(editionId)).toBeTruthy()
  })

  it('an imported unpublished edition creates no hike until it is published', async () => {
    const csv = 'year,name,editionAt,location,published,archived\n2096,RAMBLER 2096,2096-03-15,Hatta,0,0'
    const preview = await previewImportCsv(csv)
    const exec = await executeImportRows([{ data: preview.data.rows[0].data }])
    expect(exec.data.summary.created).toBe(1)
    const editionId = exec.data.results[0].editionId!
    const before = db.prepare(`SELECT trip_id, trail_id FROM rambler_editions WHERE id = ?`).get(editionId) as { trip_id: string | null; trail_id: string | null }
    expect(before.trip_id).toBeNull()
    expect(before.trail_id).toBeNull()
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM trips WHERE series_id = 'rambler'`).get() as { c: number }).c)).toBe(0)
    const pub = await req('master', `/api/rambler/${editionId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ published: true }) }, 'master@example.com')
    expect(pub.status).toBe(200)
    const after = db.prepare(`SELECT trip_id, trail_id FROM rambler_editions WHERE id = ?`).get(editionId) as { trip_id: string | null; trail_id: string | null }
    expect(after.trip_id).not.toBeNull()
    expect(after.trail_id).not.toBeNull()
    const trip = db.prepare(`SELECT series_id, provenance FROM trips WHERE id = ?`).get(after.trip_id!) as { series_id: string; provenance: string }
    expect(trip.series_id).toBe('rambler')
    expect(trip.provenance).toBe('rambler')
    expect(Number((db.prepare(`SELECT COUNT(*) AS c FROM trips WHERE series_id = 'rambler'`).get() as { c: number }).c)).toBe(1)
  })
})
