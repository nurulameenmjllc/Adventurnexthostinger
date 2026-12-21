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
  return (await res.json()) as { edition: { id: string; year: number; name: string } }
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
    // Day before 18th: completions and editions stay visible, badge hidden like the birthday case.    expect(sharedJ.passport.stats.ramblerCompletions).toBe(1)    expect(sharedJ.passport.ramblerEditions).toHaveLength(1)
    // Badge key must not appear for a junior.    expect(sharedJ.passport.badges.find((b) => b.key === 'rambler-finisher')).toBeUndefined()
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
})
