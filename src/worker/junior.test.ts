import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema, mapHiker, mapHikerPublic } from './db'
import { approvedAlternativeFor, effectiveJuniorStatus, juniorDisplayName, reclassifyIfAdult } from './junior'
import { juniorJoinBlock, juniorRecordBlock, trips } from './routes/trips'
import { juniorAdmin, juniorApproval } from './routes/junior'
import type { AppContext } from './env'
import { DAY_MS, dateYearsAgo, sqliteD1 } from './test-d1'
import { ageYearsAt, displayNameWithJr } from '../shared/junior'

/**
 * Junior Hiker safety gates. These tests press the real join check and the
 * real parental approval routes against an in-memory schema, because a
 * bypass here is a child on a mountain without a signed consent.
 */

const ENV = { APP_ORIGIN: 'http://localhost' } as never

async function fixture() {
  const db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const ins = (sub: string, name: string, dob: string | null, extra: Record<string, unknown> = {}) => {
    const t = Date.now()
    const cols = ['sub', 'name', 'date_of_birth', 'registration_complete', 'created_at', 'updated_at', ...Object.keys(extra)]
    const vals: unknown[] = [sub, name, dob, 1, t, t, ...Object.values(extra)]
    db.prepare(`INSERT INTO hikers (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...(vals as never[]))
  }
  ins('adult-1', 'Adult Organiser', dateYearsAgo(40))
  ins('parent-1', 'Priya Parent', dateYearsAgo(38))
  ins('junior-17', 'Rahul Kumar', dateYearsAgo(17), {
    junior_status: 'pending_parent_approval',
    guardian_name: 'Priya Parent',
    guardian_relationship: 'Mother',
    guardian_email: 'priya@example.com',
    guardian_mobile: '+971500000000',
    parent_sub: 'parent-1',
  })
  ins('junior-approved', 'Arjun Nair', dateYearsAgo(15), {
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
  ).run(crypto.randomUUID(), Date.now() - DAY_MS)

  const trip = (id: string, under18: string | null, minAge?: number | null, maxAge?: number | null) => {
    const t = Date.now()
    db.prepare(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, meet_at, under_18, min_age, max_age, created_at, updated_at)
       VALUES (?, 'trail-1', 'adult-1', ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, id, t + DAY_MS, under18, minAge ?? null, maxAge ?? null, t, t)
  }
  trip('trip-adults', 'not_allowed')
  trip('trip-default', null)
  trip('trip-allowed', 'allowed')
  trip('trip-parent', 'parent_accompanying')
  trip('trip-min12', 'allowed', 12, null)
  trip('trip-max14', 'allowed', null, 14)
  // Hike-specific alternative supervision, organiser adult-1.
  db.prepare(`UPDATE trips SET supervision = 'alternative_supervision' WHERE id = 'trip-parent'`).run()
  db.prepare(`UPDATE trips SET under_18 = 'supervised', supervision = 'alternative_supervision' WHERE id = 'trip-allowed'`).run()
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
  ).run(crypto.randomUUID(), hash, sub, guardianEmail, t + 7 * DAY_MS, t)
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
    db.prepare(`UPDATE hikers SET date_of_birth = ? WHERE sub = 'junior-approved'`).run(dateYearsAgo(18))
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

  it('treats a hike with no stated policy as parent-mandatory (legacy rows never open attendance alone)', async () => {
    const db = await fixture()
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-default', under_18: null })
    expect(block?.error).toBe('guardian_not_accompanying')
  })

  it('blocks an approved junior on a supervised hike until the alternative is approved for that hike', async () => {
    const db = await fixture()
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-allowed', under_18: 'supervised', supervision: 'alternative_supervision' })
    expect(block?.error).toBe('supervision_not_approved')
  })

  it('lets an approved junior join when the parent holds a place on the same hike', async () => {
    const db = await fixture()
    const t = Date.now()
    db.prepare(
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, 'trip-allowed', 'parent-1', 'accepted', ?)`,
    ).run(crypto.randomUUID(), t)
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-allowed', under_18: 'supervised', supervision: 'alternative_supervision' })
    expect(block).toBeNull()
  })

  it('lets an approved junior join with an approved hike-specific alternative, and never on another hike', async () => {
    const db = await fixture()
    const t = Date.now()
    const arrangementId = crypto.randomUUID()
    db.prepare(
      `INSERT INTO junior_alternative_supervision (id, trip_id, reason, supervisor_name, age_appropriateness, status, proposed_by, created_at, updated_at)
       VALUES (?, 'trip-allowed', 'School group hike', 'Adult Organiser', 'Age-appropriate with named supervisor', 'approved', 'adult-1', ?, ?)`,
    ).run(arrangementId, t, t)
    db.prepare(
      `INSERT INTO junior_alternative_consents (id, trip_id, arrangement_id, hiker_sub, parent_sub, guardian_name, guardian_email, relationship, signature, document_version, arrangement_version, consented_at)
       VALUES (?, 'trip-allowed', ?, 'junior-approved', 'parent-1', 'Priya Parent', 'priya@example.com', 'Mother', 'Priya Parent', '1.0', 0, ?)`,
    ).run(crypto.randomUUID(), arrangementId, t)
    const here = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-allowed', under_18: 'supervised', supervision: 'alternative_supervision' })
    expect(here).toBeNull()
    // The same record must not open another hike.
    db.prepare(`UPDATE trips SET under_18 = 'supervised', supervision = 'alternative_supervision' WHERE id = 'trip-parent'`).run()
    const other = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-parent', under_18: 'supervised', supervision: 'alternative_supervision' })
    expect(other?.error).toBe('supervision_not_approved')
    // Withdrawing the specific consent closes this hike again.
    db.prepare(`UPDATE junior_alternative_consents SET withdrawn_at = ? WHERE trip_id = 'trip-allowed'`).run(t + 1)
    const withdrawn = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-allowed', under_18: 'supervised', supervision: 'alternative_supervision' })
    expect(withdrawn?.error).toBe('supervision_not_approved')
  })

  it('general consent withdrawal also withdraws hike-specific alternative consents', async () => {
    const db = await fixture()
    const t = Date.now()
    const arrangementId = crypto.randomUUID()
    db.prepare(
      `INSERT INTO junior_alternative_supervision (id, trip_id, reason, supervisor_name, age_appropriateness, status, proposed_by, created_at, updated_at)
       VALUES (?, 'trip-allowed', 'Reason', 'Adult Organiser', 'Appropriate', 'approved', 'adult-1', ?, ?)`,
    ).run(arrangementId, t, t)
    db.prepare(
      `INSERT INTO junior_alternative_consents (id, trip_id, arrangement_id, hiker_sub, parent_sub, guardian_name, guardian_email, relationship, signature, document_version, arrangement_version, consented_at)
       VALUES (?, 'trip-allowed', ?, 'junior-approved', 'parent-1', 'Priya Parent', 'priya@example.com', 'Mother', 'Priya Parent', '1.0', 0, ?)`,
    ).run(crypto.randomUUID(), arrangementId, t)
    const token = await mintToken(db, 'junior-approved')
    const res = await postApprove(db, { token, action: 'withdraw' })
    expect(res.status).toBe(200)
    const alt = db.prepare(`SELECT withdrawn_at FROM junior_alternative_consents WHERE trip_id = 'trip-allowed'`).get() as { withdrawn_at: number }
    expect(alt.withdrawn_at).toBeGreaterThan(0)
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-allowed', under_18: 'supervised', supervision: 'alternative_supervision' })
    expect(block?.error).toBe('junior_not_approved')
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
    expect(consent.document_version).toBe('1.1')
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

    // And the approved junior can now pass the join gate once the parent holds a place.
    const t2 = Date.now()
    db.prepare(
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, 'trip-allowed', 'parent-1', 'accepted', ?)`,
    ).run(crypto.randomUUID(), t2)
    const block = await juniorJoinBlock(sqliteD1(db), 'junior-17', { id: 'trip-allowed', under_18: 'supervised', supervision: 'alternative_supervision' })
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
    db.prepare(`UPDATE junior_approval_tokens SET expires_at = ?`).run(Date.now() - DAY_MS)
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
       VALUES ('trip-max14-id', 'trail-1', 'adult-1', 'trip-max14-id', ?, 'parent_accompanying', NULL, 20, ?, ?)`,
    ).run(t + DAY_MS, t, t)
    db.prepare(
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES (?, 'trip-max14-id', 'parent-1', 'accepted', ?)`,
    ).run(crypto.randomUUID(), t)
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

  it('never adds a second Jr. to a name that already ends in one', () => {
    const dob = dateYearsAgo(15)
    // The Register screen used to append " Jr." to a name that already carried
    // it, so the same child showed as "Rahul Kumar Jr. Jr.".
    expect(displayNameWithJr('Rahul Kumar Jr.', dob)).toBe('Rahul Kumar Jr.')
    expect(displayNameWithJr('Rahul Kumar Jr', dob)).toBe('Rahul Kumar Jr')
    expect(displayNameWithJr('Rahul Kumar', dob)).toBe('Rahul Kumar Jr.')
    expect(
      juniorDisplayName({ name: 'Rahul Kumar Jr.', date_of_birth: dob, junior_status: 'approved' }),
    ).toBe('Rahul Kumar Jr.')
  })

  it('keeps Jr. off a person who is 18 or older, by date of birth alone', () => {
    expect(
      juniorDisplayName({ name: 'Adult Person', date_of_birth: dateYearsAgo(18), junior_status: 'approved' }),
    ).toBe('Adult Person')
    expect(
      juniorDisplayName({ name: 'Young Person', date_of_birth: dateYearsAgo(17), junior_status: null }),
    ).toBe('Young Person Jr.')
  })

  it('refuses an alternative consent signed for a stale arrangement version', async () => {
    const db = await fixture()
    const t = Date.now()
    const arrangementId = crypto.randomUUID()
    db.prepare(
      `INSERT INTO junior_alternative_supervision (id, trip_id, reason, supervisor_name, age_appropriateness, status, proposed_by, created_at, updated_at)
       VALUES (?, 'trip-allowed', 'Reason', 'Adult Organiser', 'Appropriate', 'approved', 'adult-1', ?, ?)`,
    ).run(arrangementId, t, t)
    // Consent was signed against arrangement_version 0; the hike is now at version 1.
    db.prepare(
      `INSERT INTO junior_alternative_consents (id, trip_id, arrangement_id, hiker_sub, parent_sub, guardian_name, guardian_email, relationship, signature, document_version, arrangement_version, consented_at)
       VALUES (?, 'trip-allowed', ?, 'junior-approved', 'parent-1', 'Priya Parent', 'priya@example.com', 'Mother', 'Priya Parent', '1.0', 0, ?)`,
    ).run(crypto.randomUUID(), arrangementId, t)
    db.prepare(`UPDATE trips SET supervision_version = 1 WHERE id = 'trip-allowed'`).run()
    expect(await approvedAlternativeFor(sqliteD1(db), 'trip-allowed', 'junior-approved')).toBeNull()

    const block = await juniorJoinBlock(sqliteD1(db), 'junior-approved', { id: 'trip-allowed', under_18: 'supervised', supervision: 'alternative_supervision' })
    expect(block?.error).toBe('supervision_not_approved')
  })

  it('past-hike records still need approval and consent, but not live supervision', async () => {
    const db = await fixture()
    // Approved junior with signed consent: the parent does not hold a place on
    // this past hike, and the record is still allowed.
    expect(await juniorRecordBlock(sqliteD1(db), 'junior-approved', { id: 'trip-parent', under_18: 'parent_accompanying' })).toBeNull()
    // No signed general consent: blocked.
    db.prepare(`DELETE FROM junior_consents WHERE hiker_sub = 'junior-approved'`).run()
    expect((await juniorRecordBlock(sqliteD1(db), 'junior-approved', { id: 'trip-parent', under_18: 'parent_accompanying' }))?.error).toBe('junior_not_approved')
    // Adults-only hike: blocked even with approval and consent restored.
    db.prepare(
      `INSERT INTO junior_consents (id, hiker_sub, parent_sub, guardian_name, guardian_email, relationship, signature, document_version, consented_at)
       VALUES (?, 'junior-approved', 'parent-1', 'Priya Parent', 'priya@example.com', 'Mother', 'Priya Parent', '1.0', ?)`,
    ).run(crypto.randomUUID(), Date.now() - DAY_MS)
    expect((await juniorRecordBlock(sqliteD1(db), 'junior-approved', { id: 'trip-adults', under_18: 'not_allowed' }))?.error).toBe('adults_only')
    // An adult with no DOB is never blocked.
    expect(await juniorRecordBlock(sqliteD1(db), 'adult-1', { id: 'trip-adults', under_18: 'not_allowed' })).toBeNull()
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

    // The signed consent PDF follows the same rule as this list: any admin
    // may download it. The member route agrees (admins are allowed there).
    const pdf = await hono.request(
      '/admin/juniors/junior-approved/consent',
      { headers: { Origin: 'http://localhost' } },
      { APP_ORIGIN: 'http://localhost', ADMIN_EMAILS: 'admin@example.com', MASTER_ADMIN_EMAIL: 'master@example.com' } as never,
    )
    expect(pdf.status).toBe(200)
    expect(pdf.headers.get('content-type')).toContain('application/pdf')
    expect((await pdf.arrayBuffer()).byteLength).toBeGreaterThan(0)
    // The download is recorded, with the admin who took it.
    const audit = db.prepare(`SELECT actor_email, action, details FROM audit_log WHERE action = 'junior.consent_pdf_downloaded'`).get() as { actor_email: string; action: string; details: string }
    expect(audit.actor_email).toBe('admin@example.com')
    expect(audit.action).toBe('junior.consent_pdf_downloaded')
  })
})

describe('GET /api/trips/:id juniorSupervision shape', () => {
  async function tripDetail(sub: string, email: string) {
    const db = await fixture()
    await ensureSchema(sqliteD1(db))
    const t = Date.now()
    db.prepare(`INSERT INTO trails (id, name, region, created_by, created_at, updated_at) VALUES ('trail-1', 'Trail One', 'Dubai', 'adult-1', ?, ?)`).run(t, t)
    const hono = new Hono<AppContext>()
    hono.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      c.set('user', { sub, email } as never)
      await next()
    })
    hono.route('/api/trips', trips)
    const res = await hono.request('/api/trips/trip-allowed', { headers: { Origin: 'http://localhost' } }, ENV)
    expect(res.status).toBe(200)
    return (await res.json()) as { trip: Record<string, unknown>; checklist?: unknown; juniorSupervision?: { mode?: string; alternativeRecord?: unknown } | null }
  }

  it('gives the organiser the panel data at the top level the page reads', async () => {
    const body = await tripDetail('adult-1', 'organiser@example.com')
    // TripDetail renders only when canManageAttendance && data.juniorSupervision,
    // with data from useTrip('/trips/:id'). The organiser payload must carry it
    // at the top level, never nested under trip.
    expect(body.trip.isOrganizer).toBe(true)
    expect(body.juniorSupervision?.mode).toBe('alternative_supervision')
    expect(body.juniorSupervision).not.toBeNull()
    expect(body.trip).not.toHaveProperty('juniorSupervision')
    // The panel sits in the leader card, so the card data must be present too.
    expect(body.checklist).not.toBeNull()
    expect(body.checklist).toBeDefined()
  })

  it('sends no alternative record to a member who is neither organiser nor admin', async () => {
    const body = await tripDetail('parent-1', 'parent@example.com')
    expect(body.juniorSupervision?.alternativeRecord).toBeNull()
  })
})

describe('junior resend with no mail key', () => {
  it('returns the approval link to the parent when email is not configured', async () => {
    const db = await fixture()
    const hono = new Hono<AppContext>()
    hono.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      c.set('user', { sub: 'parent-1', email: 'priya@example.com' } as never)
      await next()
    })
    hono.route('/junior', juniorApproval)
    const res = await hono.request('/junior/resend', {
      method: 'POST',
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ hikerSub: 'junior-17' }),
    }, ENV)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { ok: boolean; sent: boolean; reason?: string; link?: string }
    expect(body.ok).toBe(true)
    expect(body.sent).toBe(false)
    expect(body.reason).toBe('not_configured')
    expect(body.link).toMatch(/^http:\/\/localhost\/junior-approve\?token=[a-f0-9]{64}$/)
    // The link works: its hash is the live token row, so the review page opens.
    const token = body.link!.split('token=')[1]
    const review = await app(db).request(`/junior/approve?token=${token}`, { headers: { Origin: 'http://localhost' } }, ENV)
    expect(review.status).toBe(200)
  })

  it('returns the approval link to an admin when email is not configured', async () => {
    const db = await fixture()
    const hono = new Hono<AppContext>()
    hono.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      c.set('user', { sub: 'admin-1', email: 'master@example.com' } as never)
      await next()
    })
    hono.route('/admin', juniorAdmin)
    const res = await hono.request('/admin/juniors/junior-17/resend', {
      method: 'POST',
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }, { APP_ORIGIN: 'http://localhost', MASTER_ADMIN_EMAIL: 'master@example.com' } as never)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { ok: boolean; sent: boolean; reason?: string; link?: string }
    expect(body.sent).toBe(false)
    expect(body.reason).toBe('not_configured')
    expect(body.link).toMatch(/\/junior-approve\?token=[a-f0-9]{64}$/)
  })

  it('keeps the link out of the response when email is configured', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }))
    const db = await fixture()
    const hono = new Hono<AppContext>()
    hono.use('*', async (c, next) => {
      c.set('db', sqliteD1(db))
      c.set('user', { sub: 'parent-1', email: 'priya@example.com' } as never)
      await next()
    })
    hono.route('/junior', juniorApproval)
    const res = await hono.request('/junior/resend', {
      method: 'POST',
      headers: { Origin: 'http://localhost', 'Content-Type': 'application/json' },
      body: JSON.stringify({ hikerSub: 'junior-17' }),
    }, { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key', EMAIL_FROM: 'Test <test@example.com>' } as never)
    expect(res.status).toBe(200)
    const body = (await res.json()) as { ok: boolean; sent: boolean; link?: string }
    expect(body.sent).toBe(true)
    expect(body.link).toBeUndefined()
  })
})
