import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { background, run, tripsApp } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key' } as never
const TRAIL_ID = 'trail-mark'

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  for (const [sub, name] of [
    ['organizer', 'Organizer'],
    ['amina', 'Amina'],
    ['bilal', 'Bilal'],
  ] as const) {
    run(db, `INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES (?, ?, 140, ?, 1, ?, ?)`, sub, name, `${sub}@example.com`, now, now)
  }
  run(db, `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at) VALUES (?, 'organizer', 'Mark Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`, TRAIL_ID, now, now)
})

function hike(id: string, category: string, meetAt: number, status = 'open', completed = false) {
  run(db, `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, completed_at, created_at, updated_at) VALUES (?, ?, 'organizer', ?, ?, ?, ?, 10, ?, ?, ?, ?)`, id, TRAIL_ID, `Hike ${id}`, category, meetAt, meetAt + 3_600_000, status, completed ? meetAt + 3_600_000 : null, meetAt, meetAt)
}

const asUser = (sub: string) => ({ sub, email: `${sub}@example.com` })
const marks = (tripId: string) => db.prepare(`SELECT trip_id, hiker_sub, created_at FROM hike_attendance WHERE trip_id = ? ORDER BY hiker_sub`).all(tripId) as { trip_id: string; hiker_sub: string; created_at: number }[]

async function postMark(tripId: string, sub: string) {
  return tripsApp(db, asUser(sub)).request(`/api/trips/${tripId}/attendance`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, ENV, background().executionCtx)
}

async function postComplete(tripId: string, sub: string, completed = true) {
  return tripsApp(db, asUser(sub)).request(`/api/trips/${tripId}/complete`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ completed }) }, ENV, background().executionCtx)
}

async function deleteMark(tripId: string, sub: string) {
  return tripsApp(db, asUser(sub)).request(`/api/trips/${tripId}/attendance`, { method: 'DELETE' }, ENV, background().executionCtx)
}

async function postClaim(tripId: string, sub: string) {
  return tripsApp(db, asUser(sub)).request(`/api/trips/${tripId}/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, ENV, background().executionCtx)
}

const claims = (tripId: string) => db.prepare(`SELECT trip_id, hiker_sub, status FROM ascent_claims WHERE trip_id = ? ORDER BY hiker_sub`).all(tripId) as { trip_id: string; hiker_sub: string; status: string }[]

async function detail(tripId: string, sub: string) {
  const response = await tripsApp(db, asUser(sub)).request(`/api/trips/${tripId}`, {}, ENV, background().executionCtx)
  return { status: response.status, body: await response.json() as { myAttendance: boolean; attendance: { hiker: { sub: string; name: string }; createdAt: number }[] | null } }
}

describe('I Was on This Hike marks', () => {
  it('records one mark with a time only on completed past hikes', async () => {
    hike('upcoming', 'hike', Date.now() + DAY_MS, 'open', true)
    hike('ongoing', 'hike', Date.now() - 30 * 60_000)
    hike('past', 'hike', Date.now() - DAY_MS, 'open', true)
    hike('urban', 'urban', Date.now() - DAY_MS, 'open', true)
    hike('uncompleted', 'hike', Date.now() - DAY_MS)

    // Upcoming (even if wrongly flagged completed) and ongoing-but-not-ended
    // hikes refuse the mark, as does a past hike nobody has completed yet.
    for (const id of ['upcoming', 'ongoing', 'uncompleted']) {
      const refused = await postMark(id, 'amina')
      expect(refused.status).toBe(409)
      expect(marks(id)).toHaveLength(0)
    }

    for (const id of ['past', 'urban']) {
      const response = await postMark(id, 'amina')
      expect(response.status).toBe(200)
      const body = await response.json() as { myAttendance: boolean; createdAt: number }
      expect(body.myAttendance).toBe(true)
      expect(body.createdAt).toBeGreaterThan(0)
      expect(marks(id)).toHaveLength(1)
      expect(marks(id)[0].hiker_sub).toBe('amina')
      expect(marks(id)[0].created_at).toBe(body.createdAt)
    }
  })

  it('does not create a duplicate on a repeat tap and keeps the first time', async () => {
    hike('once', 'hike', Date.now() - DAY_MS, 'open', true)
    const first = await (await postMark('once', 'amina')).json() as { createdAt: number }
    const second = await postMark('once', 'amina')
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ myAttendance: true, createdAt: first.createdAt })
    expect(marks('once')).toHaveLength(1)
  })

  it('lets a member undo only their own mark', async () => {
    hike('undo', 'hike', Date.now() - DAY_MS, 'open', true)
    await postMark('undo', 'amina')
    await postMark('undo', 'bilal')

    const response = await deleteMark('undo', 'amina')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ myAttendance: false })
    expect(marks('undo').map((row) => row.hiker_sub)).toEqual(['bilal'])
  })

  it('lets a member undo a mark after the organiser reopens the hike', async () => {
    hike('reopened', 'hike', Date.now() - DAY_MS)
    expect((await postComplete('reopened', 'organizer')).status).toBe(200)
    expect((await postMark('reopened', 'amina')).status).toBe(200)

    // Reopening closes the mark button again. It must not also trap the mark.
    expect((await postComplete('reopened', 'organizer', false)).status).toBe(200)
    expect((await postMark('reopened', 'bilal')).status).toBe(409)
    expect((await deleteMark('reopened', 'amina')).status).toBe(200)
    expect(marks('reopened')).toHaveLength(0)
  })

  it('refuses a past-hike mark from a Junior Hiker without signed consent, and allows an approved one', async () => {
    const now = Date.now()
    const dob = new Date(now - 15 * 365 * DAY_MS).toISOString().slice(0, 10)
    run(db, `INSERT INTO hikers (sub, name, date_of_birth, junior_status, parent_sub, guardian_name, guardian_email, guardian_relationship, guardian_mobile, registration_complete, created_at, updated_at) VALUES ('junior-x', 'Junior X', ?, 'pending_parent_approval', 'organizer', 'Organizer', 'organizer@example.com', 'Father', '123', 1, ?, ?)`, dob, now, now)
    hike('past-junior', 'hike', now - DAY_MS, 'open', true)
    // No signed general consent: the mark is refused and nothing is recorded.
    const refused = await postMark('past-junior', 'junior-x')
    expect(refused.status).toBe(403)
    expect(marks('past-junior')).toHaveLength(0)
    // Approve with signed consent: a past record needs no live supervision, so
    // the mark succeeds even though the parent holds no place on this hike.
    run(db, `UPDATE hikers SET junior_status = 'approved' WHERE sub = 'junior-x'`)
    run(db, `INSERT INTO junior_consents (id, hiker_sub, parent_sub, guardian_name, guardian_email, relationship, signature, document_version, consented_at) VALUES ('consent-x', 'junior-x', 'organizer', 'Organizer', 'organizer@example.com', 'Father', 'Organizer', '1.1', ?)`, now)
    const allowed = await postMark('past-junior', 'junior-x')
    expect(allowed.status).toBe(200)
    expect(marks('past-junior').map((row) => row.hiker_sub)).toEqual(['junior-x'])
  })

  it('does not mark anyone from joining, and marking does not join them', async () => {
    hike('joining', 'hike', Date.now() + DAY_MS)
    const join = await tripsApp(db, asUser('amina')).request('/api/trips/joining/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, ENV, background().executionCtx)
    expect([200, 201]).toContain(join.status)
    expect(marks('joining')).toHaveLength(0)

    hike('separate', 'hike', Date.now() - DAY_MS, 'open', true)
    await postMark('separate', 'bilal')
    const rsvp = db.prepare(`SELECT COUNT(*) AS n FROM rsvps WHERE trip_id = 'separate' AND hiker_sub = 'bilal'`).get() as { n: number }
    expect(rsvp.n).toBe(0)
    expect(marks('separate').map((row) => row.hiker_sub)).toEqual(['bilal'])
  })

  it('shows the own state to a member and the full list only to organiser or admin', async () => {
    hike('visible', 'hike', Date.now() - DAY_MS, 'open', true)
    await postMark('visible', 'amina')
    await postMark('visible', 'bilal')

    const member = await detail('visible', 'amina')
    expect(member.body.myAttendance).toBe(true)
    expect(member.body.attendance).toBeNull()

    const stranger = await detail('visible', 'organizer')
    // Organiser is a member of the hike, so the full list is allowed for them.
    expect(Array.isArray(stranger.body.attendance)).toBe(true)
    expect(stranger.body.attendance?.map((entry) => entry.hiker.sub)).toEqual(['amina', 'bilal'])
    expect(stranger.body.attendance?.every((entry) => entry.createdAt > 0)).toBe(true)

    const adminEnv = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key', ADMIN_EMAILS: 'amina@example.com' } as never
    const adminResponse = await tripsApp(db, asUser('amina')).request('/api/trips/visible', {}, adminEnv, background().executionCtx)
    const adminBody = await adminResponse.json() as { attendance: unknown[] | null }
    expect(Array.isArray(adminBody.attendance)).toBe(true)
  })

  it('returns 404 for an unknown hike, 409 for a cancelled hike, and ok for a missing undo', async () => {
    hike('cancelled', 'hike', Date.now() - DAY_MS, 'cancelled', true)
    hike('postponed', 'hike', Date.now() - DAY_MS, 'postponed', true)

    expect((await postMark('missing', 'amina')).status).toBe(404)
    // Undo of a hike that does not exist is still ok: the delete is scoped to
    // the viewer's own row and simply removes nothing.
    const undo = await deleteMark('missing', 'amina')
    expect(undo.status).toBe(200)
    expect((await undo.json() as { myAttendance: boolean }).myAttendance).toBe(false)
    expect((await postMark('cancelled', 'amina')).status).toBe(409)
    expect(marks('cancelled')).toHaveLength(0)
    expect((await postMark('postponed', 'amina')).status).toBe(409)
    expect(marks('postponed')).toHaveLength(0)
  })

  it('reports myAttendance in the trip lists', async () => {
    hike('listed', 'hike', Date.now() - DAY_MS, 'open', true)
    await postMark('listed', 'amina')

    const response = await tripsApp(db, asUser('amina')).request('/api/trips?scope=past', {}, ENV, background().executionCtx)
    expect(response.status).toBe(200)
    const body = await response.json() as { items: { id: string; myAttendance?: boolean; completedAt?: number | null }[] }
    const listed = body.items.find((item) => item.id === 'listed')
    expect(listed?.myAttendance).toBe(true)
    expect(listed?.completedAt).toBeGreaterThan(0)
  })

  it('lets only the organiser or an admin complete a finished hike, and reopening keeps marks', async () => {
    hike('finishable', 'hike', Date.now() - DAY_MS)

    // A plain member cannot complete it, and time passing alone did not.
    expect((await postComplete('finishable', 'amina')).status).toBe(403)
    expect((await postMark('finishable', 'amina')).status).toBe(409)

    // The organiser completes it; the mark then succeeds, once.
    const done = await postComplete('finishable', 'organizer')
    expect(done.status).toBe(200)
    expect((await done.json() as { completedAt: number | null }).completedAt).toBeGreaterThan(0)
    expect((await postMark('finishable', 'amina')).status).toBe(200)

    // Reopening hides attendance again but keeps the existing mark.
    expect((await postComplete('finishable', 'organizer', false)).status).toBe(200)
    expect(marks('finishable').map((row) => row.hiker_sub)).toEqual(['amina'])
    expect((await postMark('finishable', 'bilal')).status).toBe(409)

    // Completing again reopens attendance; the earlier mark is still covered.
    expect((await postComplete('finishable', 'organizer', true)).status).toBe(200)
    expect(marks('finishable')).toHaveLength(1)
    expect((await postMark('finishable', 'amina')).status).toBe(200)
    expect(marks('finishable')).toHaveLength(1)
  })

  it('refuses to complete a hike before its scheduled end', async () => {
    hike('early', 'hike', Date.now() + DAY_MS)
    expect((await postComplete('early', 'organizer')).status).not.toBe(200)
    const row = db.prepare(`SELECT completed_at FROM trips WHERE id = 'early'`).get() as { completed_at: number | null }
    expect(row.completed_at).toBeNull()
  })
})

describe('past-hike credit requests (claim)', () => {
  it('accepts a request on a past hike that was never completed', async () => {
    hike('never-completed', 'hike', Date.now() - DAY_MS, 'open', false)
    // The direct mark stays shut on this hike; only the credit route is open.
    expect((await postMark('never-completed', 'amina')).status).toBe(409)

    const response = await postClaim('never-completed', 'amina')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ ok: true, status: 'pending' })
    expect(claims('never-completed')).toEqual([
      { trip_id: 'never-completed', hiker_sub: 'amina', status: 'pending' },
    ])
  })

  it('refuses a request on a cancelled hike', async () => {
    hike('cancelled-claim', 'hike', Date.now() - DAY_MS, 'cancelled', false)

    const response = await postClaim('cancelled-claim', 'amina')
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ error: 'This hike was cancelled.' })
    expect(claims('cancelled-claim')).toHaveLength(0)
  })
})
