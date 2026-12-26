import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { DAY_MS, sqliteD1 } from '../test-d1'
import { background, run, tripsApp } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

const ENV = {
  APP_ORIGIN: 'http://localhost',
  RESEND_API_KEY: 'test-key',
  MASTER_ADMIN_EMAIL: 'organizer@example.com',
} as never
const ORGANIZER = { sub: 'organizer', email: 'organizer@example.com' }
const TRAIL_ID = 'trail-optional'

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  run(
    db,
    `INSERT INTO hikers (sub, name, hue, email, created_at, updated_at) VALUES (?, 'Organizer', 140, ?, ?, ?)`,
    ORGANIZER.sub,
    ORGANIZER.email,
    now,
    now,
  )
  run(
    db,
    `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
     VALUES (?, ?, 'Optional Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
    TRAIL_ID,
    ORGANIZER.sub,
    now,
    now,
  )
})

afterEach(() => vi.unstubAllGlobals())

async function send(method: 'POST' | 'PATCH', path: string, body: Record<string, unknown>) {
  const bg = background()
  const response = await tripsApp(db, ORGANIZER).request(
    path,
    { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    ENV,
    bg.executionCtx,
  )
  await Promise.all(bg.pending)
  return response
}

const meetAt = Date.now() + 7 * DAY_MS
const base = {
  title: 'Hike without a trail',
  category: 'hike',
  meetAt,
  endsAt: meetAt + 3 * 3_600_000,
  timezone: 'Asia/Dubai',
  pace: 'steady',
}

const storedTrailId = (id: string) =>
  (db.prepare(`SELECT trail_id FROM trips WHERE id = ?`) as unknown as { get(id: string): { trail_id: string } | undefined })
    .get(id)?.trail_id

describe('hikes with and without a trail', () => {
  it('creates and saves a hike without a trail', async () => {
    const response = await send('POST', '/api/trips', base)
    expect(response.status).toBe(201)
    const body = (await response.json()) as { trip: { id: string; trailId: string | null; trail: unknown } }
    expect(body.trip.trailId).toBeNull()
    expect(body.trip.trail).toBeNull()
    expect(storedTrailId(body.trip.id)).toBe('')
  })

  it('creates and saves a hike with a linked trail', async () => {
    const response = await send('POST', '/api/trips', { ...base, trailId: TRAIL_ID })
    expect(response.status).toBe(201)
    const body = (await response.json()) as { trip: { id: string; trailId: string; trail: { id: string; name: string } } }
    expect(body.trip.trailId).toBe(TRAIL_ID)
    expect(body.trip.trail).toMatchObject({ id: TRAIL_ID, name: 'Optional Trail' })
    expect(storedTrailId(body.trip.id)).toBe(TRAIL_ID)
  })

  it('edits a hike without a trail and keeps it without one', async () => {
    const created = await send('POST', '/api/trips', base)
    const { trip } = (await created.json()) as { trip: { id: string } }

    const response = await send('PATCH', `/api/trips/${trip.id}`, { title: 'Renamed hike' })
    expect(response.status).toBe(200)
    const body = (await response.json()) as { trip: { title: string; trailId: string | null; trail: unknown } }
    expect(body.trip.title).toBe('Renamed hike')
    expect(body.trip.trailId).toBeNull()
    expect(body.trip.trail).toBeNull()
    expect(storedTrailId(trip.id)).toBe('')
  })

  it('lists and reads a hike without a trail with null trail fields', async () => {
    const created = await send('POST', '/api/trips', base)
    const { trip } = (await created.json()) as { trip: { id: string } }
    const app = tripsApp(db, ORGANIZER)

    const list = await app.request('/api/trips?scope=upcoming', {}, ENV)
    expect(list.status).toBe(200)
    const listBody = (await list.json()) as { items: { id: string; trailId: string | null; trail: unknown }[] }
    expect(listBody.items.find((item) => item.id === trip.id)).toMatchObject({ trailId: null, trail: null })

    const detail = await app.request(`/api/trips/${trip.id}`, {}, ENV)
    expect(detail.status).toBe(200)
    const detailBody = (await detail.json()) as { trip: { trailId: string | null; trail: unknown } }
    expect(detailBody.trip.trailId).toBeNull()
    expect(detailBody.trip.trail).toBeNull()
  })

  it('removes the trail from a linked hike, then links it again', async () => {
    const created = await send('POST', '/api/trips', { ...base, trailId: TRAIL_ID })
    const { trip } = (await created.json()) as { trip: { id: string } }

    const removed = await send('PATCH', `/api/trips/${trip.id}`, { trailId: null })
    expect(removed.status).toBe(200)
    const afterRemove = (await removed.json()) as { trip: { trailId: string | null; trail: unknown } }
    expect(afterRemove.trip.trailId).toBeNull()
    expect(afterRemove.trip.trail).toBeNull()
    expect(storedTrailId(trip.id)).toBe('')

    const linked = await send('PATCH', `/api/trips/${trip.id}`, { trailId: TRAIL_ID })
    expect(linked.status).toBe(200)
    const afterLink = (await linked.json()) as { trip: { trailId: string; trail: { id: string } } }
    expect(afterLink.trip.trailId).toBe(TRAIL_ID)
    expect(afterLink.trip.trail.id).toBe(TRAIL_ID)
    expect(storedTrailId(trip.id)).toBe(TRAIL_ID)
  })
})
