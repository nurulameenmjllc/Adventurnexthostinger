import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema, mapHiker, mapHikerPublic } from './db'
import { effectiveJuniorStatus, juniorDisplayName, reclassifyIfAdult } from './junior'
import { juniorJoinBlock } from './routes/trips'
import { juniorAdmin, juniorApproval } from './routes/junior'
import type { AppContext } from './env'
import { sqliteD1 } from './test-d1'
import { ageYearsAt } from '../shared/junior'

/**
 * Junior Hiker safety gates. These tests press the real join check and the
 * real parental approval routes against an in-memory schema, because a
 * bypass here is a child on a mountain without a signed consent.
 */

const ENV = { APP_ORIGIN: 'http://localhost' } as never
const DAY = 86_400_000

function dobYearsAgo(years: number): string {
  const d = new Date()
  d.setFullYear(d.getFullYear() - years)
  return d.toISOString().slice(0, 10)
}

async function fixture() {
  const db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const ins = (sub: string, name: string, dob: string | null, extra: Record<string, unknown> = {}) => {
    const t = Date.now()
    const cols = ['sub', 'name', 'date_of_birth', 'registration_complete', 'created_at', 'updated_at', ...Object.keys(extra)]
    const vals: unknown[] = [sub, name, dob, 1, t, t, ...Object.values(extra)]
    db.prepare(`INSERT INTO hikers (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...(vals as never[]))
  }
  ins('adult-1', 'Adult Organiser', dobYearsAgo(40))
  ins('parent-1', 'Priya Parent', dobYearsAgo(38))
  ins('junior-17', 'Rahul Kumar', dobYearsAgo(17), {
    junior_status: 'pending_parent_approval',
    guardian_name: 'Priya Parent',
    guardian_relationship: 'Mother',
    guardian_email: 'priya@example.com',
    guardian_mobile: '+971500000000',
    parent_sub: 'parent-1',
  })
  ins('junior-approved', 'Arjun Nair', dobYearsAgo(15), {
    junior_status: 'approved',
    guardian_name: 'Priya Parent',
    guardian_relationship: 'Mother',
    guardian_email: 'priya@example.com',
    guardian_mobile: '+971500000000',
    parent_sub: 'parent-1',
    junior_approved_at: Date.now(),
    junior_consent_version: '1.0',
  })
  db.prepare(
    `INSERT INTO junior_consents (id, hiker_sub, parent_sub, guardian_name, guardian_email, relationship, signature, document_version, consented_at)
     VALUES (?, 'junior-approved', 'parent-1', 'Priya Parent', 'priya@example.com', 'Mother', 'Priya Parent', '1.0', ?)`,
  ).run(crypto.randomUUID(), Date.now() - DAY)

  const trip = (id: string, under18: string | null, minAge?: number | null, maxAge?: number | null) => {
    const t = Date.now()
    db.prepare(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, meet_at, under_18, min_age, max_age, created_at, updated_at)
       VALUES (?, 'trail-1', 'adult-1', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, id, t + DAY, under18, minAge ?? null, maxAge ?? null, t, t)
  }
  trip('trip-adults', 'not_allowed')
  trip('trip-default', null)
  trip('trip-allowed', 'allowed')
  trip('trip-parent', 'parent_accompanying')
  trip('trip-min12', 'allowed', 12, null)
  trip('trip-max14', 'allowed', null, 14)
  return db
}

function app(db: DatabaseSync) {
  const hono = new Hono<AppContext>()
  hono.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    await next()
  })
  hono.route('/junior', juniorApproval)
  return hono
}

async function mintToken(db: DatabaseSync, sub: string, guardianEmail = 'priya@example.com'): Promise<string> {
  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
  const hash = createHash('sha256').update(token).digest('hex')
  const t = Date.now()
  db.prepare(
    `INSERT INTO junior_approval_tokens (id, token_hash, hiker_sub, parent_sub, guardian_email, expires_at, created_at)
     VALUES (?, ?, ?, 'parent-1', ?, ?, ?)`,
  ).run(crypto.randomUUID(), hash, sub, guardianEmail, t + 7 * DAY, t)
  return token
}

const postApprove = (db: DatabaseSync, body: unknown) =>
  app(db).request('/junior/approve', {
    method: 'POST',
    headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, ENV)

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('junior age identification', () => {
  it('identifies a 17-year-old as a Junior Hiker with the Jr. display suffix, legal name unchanged', async () => {
    const db = await fixture()
    const row = db.prepare(`SELECT * FROM hikers WHERE sub = 'junior-17'`).get() as Record<string, unknown>
    const mapped = mapHiker(row as never)
    expect(mapped.name).toBe('Rahul Kumar Jr.')
    expect(String(row.name)).toBe('Rahul Kumar')
    // The Jr. suffix is a display label: mapHiker carries it on the display name.
    const effective = effectiveJuniorStatus(row as never)
    expect(effective).toBe('pending_parent_approval')
    expect(ageYearsAt(String(row.date_of_birth))).toBe(17)
  })

  it('keeps Jr. off the stored legal name even when approved', async () => {
    const db = await fixture()
    const row = db.prepare(`SELECT * FROM hikers WHERE sub = 'junior-approved'`).get() as Record<string, unknown>
    expect(row.name).toBe('Arjun Nair')
    expect(effectiveJuniorStatus(row as never)).toBe('approved')
  })

  it('reclassifies a hiker who has turned 18 to adult', async () => {
    const db = await fixture()
    // Flip the approved junior's DOB to 18 years ago, then run the shared reclassify.
    db.prepare(`UPDATE hikers SET date_of_birth = ? WHERE sub = 'junior-approved'`).run(dobYearsAgo(18))
    const row = db.prepare(`SELECT * FROM hikers WHERE sub = 'junior-approved'`).get() as Record<string, unknown>
    const changed = await reclassifyIfAdult(sqliteD1(db), row as never)
    expect(changed).toBe(true)
    const after = db.prepare(`SELECT junior_status FROM hikers WHERE sub = 'junior-approved'`).get() as { junior_status: string }
    expect(after.junior_status).toBe('adult')
  })
})

describe('junior join gate (direct server check, no UI bypass)', () => {
  it('blocks a pending junior from an allowed hike with the exact not-approved message', async () => {
    const db = await fixture()
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-17', { id: 'trip-allowed', under_18: 'allowed' })
    expect(block?.error).toBe('junior_not_approved')
    expect(block?.message).toBe(
      'Your Junior Hiker registration is not yet approved. Please ask your parent or legal guardian to complete the consent process before registering.',
    )
  })

  it('blocks a junior from an adults-only hike with the exact adults-only message, even when approved', async () => {
    const db = await fixture()
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-adults', under_18: 'not_allowed' })
    expect(block?.error).toBe('adults_only')
    expect(block?.message).toBe('This hike is restricted to participants aged 18 and above. Junior Hikers cannot register for this activity.')
  })

  it('treats a hike with no stated policy as adults only', async () => {
    const db = await fixture()
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-default', under_18: null })
    expect(block?.error).toBe('adults_only')
  })

  it('lets an approved junior join an allowed hike', async () => {
    const db = await fixture()
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-allowed', under_18: 'allowed' })
    expect(block).toBeNull()
  })

  it('still refuses when the status says approved but no consent row exists', async () => {
    const db = await fixture()
    db.prepare(`DELETE FROM junior_consents WHERE hiker_sub = 'junior-approved'`).run()
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-allowed', under_18: 'allowed' })
    expect(block?.error).toBe('junior_not_approved')
  })

  it('enforces parent accompaniment: blocked until the guardian holds a place', async () => {
    const db = await fixture()
    const before = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-parent', under_18: 'parent_accompanying' })
    expect(before?.error).toBe('guardian_not_accompanying')

    const t = Date.now()
    db.prepare(
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, 'trip-parent', 'parent-1', 'accepted', ?)`,
    ).run(crypto.randomUUID(), t)
    const after = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-parent', under_18: 'parent_accompanying' })
    expect(after).toBeNull()
  })

  it('enforces minimum and maximum age', async () => {
    const db = await fixture()
    const min = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-min12', under_18: 'allowed', min_age: 16 })
    expect(min?.error).toBe('age_restriction')
    const max = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-max14', under_18: 'allowed', max_age: 14 })
    expect(max?.error).toBe('age_restriction')
  })

  it('never blocks an adult', async () => {
    const db = await fixture()
    const block = await juniorJoinBlock(sqliteD1(db), 'adult-1', { id: 'trip-adults', under_18: 'not_allowed' })
    expect(block).toBeNull()
  })
})

describe('parental approval link', () => {
  it('records approval with parent, timestamp and document version, then the link is single-use', async () => {
    const db = await fixture()
    const token = await mintToken(db, 'junior-17')

    const review = await app(db).request(`/junior/approve?token=${token}`, {}, ENV)
    expect(review.status).toBe(200)

    const approve = await postApprove(db, {
      token,
      action: 'approve',
      guardianName: 'Priya Parent',
      relationship: 'Mother',
      mobile: '+971500000000',
      signature: 'Priya Parent',
      confirmed: true,
    })
    expect(approve.status).toBe(200)
    expect(await approve.json()).toMatchObject({ ok: true, status: 'approved' })

    const consent = db.prepare(`SELECT * FROM junior_consents WHERE hiker_sub = 'junior-17'`).get() as Record<string, unknown>
    expect(consent.guardian_name).toBe('Priya Parent')
    expect(consent.relationship).toBe('Mother')
    expect(consent.document_version).toBe('1.0')
    expect(Number(consent.consented_at)).toBeGreaterThan(0)

    const row = db.prepare(`SELECT junior_status, junior_approved_at FROM hikers WHERE sub = 'junior-17'`).get() as { junior_status: string; junior_approved_at: number }
    expect(row.junior_status).toBe('approved')
    expect(row.junior_approved_at).toBeGreaterThan(0)

    // Reusing the spent link must fail.
    const reuse = await postApprove(db, {
      token,
      action: 'approve',
      guardianName: 'Priya Parent',
      relationship: 'Mother',
      signature: 'Priya Parent',
      confirmed: true,
    })
    expect(reuse.status).toBe(400)

    // And the approved junior can now pass the join gate for allowed hikes.
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-17', { id: 'trip-allowed', under_18: 'allowed' })
    expect(block).toBeNull()
  })

  it('refuses approval without the confirmation statement or signature', async () => {
    const db = await fixture()
    const token = await mintToken(db, 'junior-17')
    const noConfirm = await postApprove(db, {
      token,
      action: 'approve',
      guardianName: 'Priya Parent',
      relationship: 'Mother',
      signature: 'Priya Parent',
      confirmed: false,
    })
    expect(noConfirm.status).toBe(400)

    const noSig = await postApprove(db, {
      token,
      action: 'approve',
      guardianName: 'Priya Parent',
      relationship: 'Mother',
      confirmed: true,
    })
    expect(noSig.status).toBe(400)

    const row = db.prepare(`SELECT junior_status FROM hikers WHERE sub = 'junior-17'`).get() as { junior_status: string }
    expect(row.junior_status).toBe('pending_parent_approval')
  })

  it('refuses an expired link', async () => {
    const db = await fixture()
    const token = await mintToken(db, 'junior-17')
    db.prepare(`UPDATE junior_approval_tokens SET expires_at = ?`).run(Date.now() - DAY)
    const res = await postApprove(db, {
      token,
      action: 'approve',
      guardianName: 'Priya Parent',
      relationship: 'Mother',
      signature: 'Priya Parent',
      confirmed: true,
    })
    expect(res.status).toBe(400)
  })

  it('lets a parent reject, and the junior stays blocked', async () => {
    const db = await fixture()
    const token = await mintToken(db, 'junior-17')
    const res = await postApprove(db, { token, action: 'reject' })
    expect(res.status).toBe(200)
    const row = db.prepare(`SELECT junior_status FROM hikers WHERE sub = 'junior-17'`).get() as { junior_status: string }
    expect(row.junior_status).toBe('rejected')
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-17', { id: 'trip-allowed', under_18: 'allowed' })
    expect(block?.error).toBe('junior_not_approved')
  })

  it('withdrawal makes the junior ineligible at once and cancels future places', async () => {
    const db = await fixture()
    const t = Date.now()
    // A future accepted place for the approved junior.
    db.prepare(
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, 'trip-allowed', 'junior-approved', 'accepted', ?)`,
    ).run(crypto.randomUUID(), t)

    const token = await mintToken(db, 'junior-approved')
    const res = await postApprove(db, { token, action: 'withdraw' })
    expect(res.status).toBe(200)

    const row = db.prepare(`SELECT junior_status, junior_withdrawn_at FROM hikers WHERE sub = 'junior-approved'`).get() as { junior_status: string; junior_withdrawn_at: number }
    expect(row.junior_status).toBe('consent_withdrawn')
    expect(row.junior_withdrawn_at).toBeGreaterThan(0)

    const rsvp = db.prepare(`SELECT status FROM rsvps WHERE trip_id = 'trip-allowed' AND hiker_sub = 'junior-approved'`).get() as { status: string }
    expect(rsvp.status).toBe('cancelled')

    const block = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-allowed', under_18: 'allowed' })
    expect(block?.error).toBe('junior_not_approved')
  })
})

describe('privacy', () => {
  it('never exposes guardian contacts, DOB or parent sub in the public payload', async () => {
    const db = await fixture()
    const row = db.prepare(`SELECT * FROM hikers WHERE sub = 'junior-approved'`).get() as Record<string, unknown>
    const pub = mapHikerPublic(row as never) as unknown as Record<string, unknown>
    const serialized = JSON.stringify(pub)
    expect(serialized).not.toContain('priya@example.com')
    expect(serialized).not.toContain('+971500000000')
    expect(serialized).not.toContain('parent-1')
    expect(pub.dateOfBirth ?? null).toBeNull()
  })
})

describe('review clean-up: one join gate and private fields', () => {
  it('enforces age limits for a waitlist offer through the same join gate (adult over the maximum is refused)', async () => {
    const db = await fixture()
    const t = Date.now()
    db.prepare(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, meet_at, under_18, min_age, max_age, created_at, updated_at)
       VALUES ('trip-max14-id', 'trail-1', 'adult-1', 'trip-max14-id', ?, 'allowed', NULL, 20, ?, ?)`,
    ).run(t + DAY, t, t)
    const probes = [
      ['junior-approved', 'trip-max14-id'],
      ['adult-1', 'trip-max14-id'],
    ]
    for (const [sub, tripId] of probes) {
      const row = db.prepare(`SELECT * FROM trips WHERE id = ?`).get(tripId) as Record<string, unknown>
      const block = await juniorJoinBlock(sqliteD1(db), sub, {
        id: String(row.id),
        under_18: (row.under_18 as string | null) ?? null,
        min_age: (row.min_age as number | null) ?? null,
        max_age: (row.max_age as number | null) ?? null,
      })
      if (sub === 'junior-approved') expect(block).toBeNull()
      else expect(block?.error).toBe('age_restriction')
    }
  })

  it('keeps Jr. off a person who is 18 or older, by date of birth alone', () => {
    expect(
      juniorDisplayName({ name: 'Adult Person', date_of_birth: dobYearsAgo(18), junior_status: 'approved' }),
    ).toBe('Adult Person')
    expect(
      juniorDisplayName({ name: 'Young Person', date_of_birth: dobYearsAgo(17), junior_status: null }),
    ).toBe('Young Person Jr.')
  })

  it('hides guardian contacts and consent id from a non-master admin list', async () => {
    const db = await fixture()
    await ensureSchema(sqliteD1(db))
    const hono = new Hono<AppContext>()
    hono.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      c.set('user', { sub: 'admin-1', email: 'admin@example.com' } as never)
      await next()
    })
    hono.route('/admin', juniorAdmin)
    const res = await hono.request(
      '/admin/juniors',
      { headers: { Origin: 'http://localhost' } },
      { APP_ORIGIN: 'http://localhost', ADMIN_EMAILS: 'admin@example.com', MASTER_ADMIN_EMAIL: 'master@example.com' } as never,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { isMasterAdmin: boolean; items: Record<string, unknown>[] }
    expect(body.isMasterAdmin).toBe(false)
    const item = body.items.find((i) => i.sub === 'junior-approved')
    expect(item).toBeDefined()
    expect(item?.guardianEmail).toBeNull()
    expect(item?.guardianName).toBeNull()
    expect(item?.guardianMobile).toBeNull()
    expect(item?.consentId).toBeNull()
  })
})
