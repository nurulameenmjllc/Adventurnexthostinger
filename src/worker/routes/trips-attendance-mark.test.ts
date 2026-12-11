import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import { background, run, tripsApp } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key' } as never
const DAY = 86_400_000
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

function hike(id: string, category: string, meetAt: number, status = 'open') {
  run(db, `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, status, created_at, updated_at) VALUES (?, ?, 'organizer', ?, ?, ?, ?, 10, ?, ?, ?)`, id, TRAIL_ID, `Hike ${id}`, category, meetAt, meetAt + 3_600_000, status, meetAt, meetAt)
}

const asUser = (sub: string) => ({ sub, email: `${sub}@example.com` })
const marks = (tripId: string) => db.prepare(`SELECT trip_id, hiker_sub, created_at FROM hike_attendance WHERE trip_id = ? ORDER BY hiker_sub`).all(tripId) as { trip_id: string; hiker_sub: string; created_at: number }[]

async function postMark(tripId: string, sub: string) {
  return tripsApp(db, asUser(sub)).request(`/api/trips/${tripId}/attendance`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, ENV, background().executionCtx)
}

async function deleteMark(tripId: string, sub: string) {
  return tripsApp(db, asUser(sub)).request(`/api/trips/${tripId}/attendance`, { method: 'DELETE' }, ENV, background().executionCtx)
}

async function detail(tripId: string, sub: string) {
  const response = await tripsApp(db, asUser(sub)).request(`/api/trips/${tripId}`, {}, ENV, background().executionCtx)
  return { status: response.status, body: await response.json() as { myAttendance: boolean; attendance: { hiker: { sub: string; name: string }; createdAt: number }[] | null } }
}

describe('I Was on This Hike marks', () => {
  it('records one mark with a time for upcoming, past and urban hikes', async () => {
    hike('upcoming', 'hike', Date.now() + DAY)
    hike('past', 'hike', Date.now() - DAY)
    hike('urban', 'urban', Date.now() - DAY)

    for (const id of ['upcoming', 'past', 'urban']) {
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
    hike('once', 'hike', Date.now() - DAY)
    const first = await (await postMark('once', 'amina')).json() as { createdAt: number }
    const second = await postMark('once', 'amina')
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ myAttendance: true, createdAt: first.createdAt })
    expect(marks('once')).toHaveLength(1)
  })

  it('lets a member undo only their own mark', async () => {
    hike('undo', 'hike', Date.now() - DAY)
    await postMark('undo', 'amina')
    await postMark('undo', 'bilal')

    const response = await deleteMark('undo', 'amina')
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ myAttendance: false })
    expect(marks('undo').map((row) => row.hiker_sub)).toEqual(['bilal'])
  })

  it('does not mark anyone from joining, and marking does not join them', async () => {
    hike('separate', 'hike', Date.now() + DAY)
    const join = await tripsApp(db, asUser('amina')).request('/api/trips/separate/join', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, ENV, background().executionCtx)
    expect([200, 201]).toContain(join.status)
    expect(marks('separate')).toHaveLength(0)

    await postMark('separate', 'bilal')
    const rsvp = db.prepare(`SELECT COUNT(*) AS n FROM rsvps WHERE trip_id = 'separate' AND hiker_sub = 'bilal'`).get() as { n: number }
    expect(rsvp.n).toBe(0)
    expect(marks('separate').map((row) => row.hiker_sub)).toEqual(['bilal'])
  })

  it('shows the own state to a member and the full list only to organiser or admin', async () => {
    hike('visible', 'hike', Date.now() - DAY)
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
    hike('cancelled', 'hike', Date.now() - DAY, 'cancelled')

    expect((await postMark('missing', 'amina')).status).toBe(404)
    // Undo of a hike that does not exist is still ok: the delete is scoped to
    // the viewer's own row and simply removes nothing.
    const undo = await deleteMark('missing', 'amina')
    expect(undo.status).toBe(200)
    expect((await undo.json() as { myAttendance: boolean }).myAttendance).toBe(false)
    expect((await postMark('cancelled', 'amina')).status).toBe(409)
    expect(marks('cancelled')).toHaveLength(0)
  })

  it('reports myAttendance in the trip lists', async () => {
    hike('listed', 'hike', Date.now() + DAY)
    await postMark('listed', 'amina')

    const response = await tripsApp(db, asUser('amina')).request('/api/trips?scope=upcoming', {}, ENV, background().executionCtx)
    expect(response.status).toBe(200)
    const body = await response.json() as { items: { id: string; myAttendance?: boolean }[] }
    expect(body.items.find((item) => item.id === 'listed')?.myAttendance).toBe(true)
  })
})
