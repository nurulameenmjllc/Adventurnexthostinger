import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { ensureAlleventsPastHikes } from '../seed'
import { sqliteD1 } from '../test-d1'
import { background, run, tripsApp } from './trips-test-helpers'

vi.mock('../seed', () => ({
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))

/**
 * The schedule list used to await the historical AllEvents repair before it
 * read a single trip. These tests use the real schema so the page's LIMIT,
 * year predicate and count queries are exercised as they ship.
 */

const ENV = { APP_ORIGIN: 'http://localhost' } as never
const VIEWER = { sub: 'viewer', email: 'viewer@example.com' }
const ORGANIZER = 'organizer'
const TRAIL_ID = 'trail-list'

const app = (db: DatabaseSync) => tripsApp(db, VIEWER)

function insertTrip(db: DatabaseSync, id: string, meetAt: number, category = 'hike') {
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
    id,
    TRAIL_ID,
    ORGANIZER,
    `Hike ${id}`,
    category,
    meetAt,
    meetAt,
    meetAt,
  )
}

/** A fresh schema per test keeps the maintenance WeakMap and the rows isolated. */
function seededDb(): DatabaseSync {
  return new DatabaseSync(':memory:')
}

describe('GET /api/trips past list', () => {
  let db: DatabaseSync

  beforeEach(async () => {
    db = seededDb()
    await ensureSchema(sqliteD1(db))
    const now = Date.now()
    for (const [sub, name, hue] of [
      [ORGANIZER, 'Organizer', 140],
      [VIEWER.sub, 'Viewer', 200],
    ] as const) {
      run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, sub, name, hue, now, now)
    }
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
       VALUES (?, ?, 'Pagination Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
      TRAIL_ID,
      ORGANIZER,
      now,
      now,
    )
    insertTrip(db, 'past-2024', Date.UTC(2024, 4, 1))
    insertTrip(db, 'past-2025', Date.UTC(2025, 4, 1))
    insertTrip(db, 'past-2026', Date.UTC(2026, 4, 1))
    insertTrip(db, 'future-2027', Date.UTC(2027, 4, 1))
    insertTrip(db, 'social-2025', Date.UTC(2025, 8, 1), 'social')
  })

  it('pages the past list and reports the filtered total', async () => {
    const response = await app(db).request(
      '/api/trips?scope=past&category=hike&pageSize=2',
      {},
      ENV,
      background().executionCtx,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as {
      items: { id: string }[]
      total: number
      page: number
      pageSize: number
      hasMore: boolean
      years: number[]
      counts: { past: number }
    }
    expect(body.items.map((item) => item.id)).toEqual(['past-2026', 'past-2025'])
    expect(body.total).toBe(3)
    expect(body.page).toBe(1)
    expect(body.pageSize).toBe(2)
    expect(body.hasMore).toBe(true)
    expect(body.counts.past).toBe(3)
    expect(body.counts.past).toBe(body.total)
    expect(body.years).toEqual([2026, 2025, 2024])
  })

  it('returns the next page and stops at the end', async () => {
    const response = await app(db).request(
      '/api/trips?scope=past&category=hike&pageSize=2&page=2',
      {},
      ENV,
      background().executionCtx,
    )
    const body = (await response.json()) as { items: { id: string }[]; hasMore: boolean }
    expect(body.items.map((item) => item.id)).toEqual(['past-2024'])
    expect(body.hasMore).toBe(false)
  })

  it('keeps a copied record as its own hike in the past list', async () => {
    insertTrip(db, 'historical-past-2023', Date.UTC(2023, 4, 1))
    run(db, `UPDATE trips SET provenance = 'generated' WHERE id = 'historical-past-2023'`)

    const archived = await app(db).request(
      '/api/trips?scope=past&category=hike',
      {},
      ENV,
      background().executionCtx,
    )
    const archivedBody = (await archived.json()) as {
      items: { id: string }[]
      records: { key: string; label: string; count: number; dates: { id: string }[] }[]
      order: { kind: 'trip' | 'record'; key: string }[]
      total: number
      years: number[]
      counts: { past: number }
    }
    // A copied record is an ordinary hike: its own card, open in the editor.
    expect(archivedBody.items.map((item) => item.id)).toContain('historical-past-2023')
    expect(archivedBody.records).toEqual([])
    expect(archivedBody.order).toEqual([
      { kind: 'trip', key: 'past-2026' },
      { kind: 'trip', key: 'past-2025' },
      { kind: 'trip', key: 'past-2024' },
      { kind: 'trip', key: 'historical-past-2023' },
    ])
    // Badge and pager agree: four hikes, nothing collapsed.
    expect(archivedBody.total).toBe(4)
    expect(archivedBody.counts.past).toBe(4)
    expect(archivedBody.counts.past).toBe(archivedBody.total)
    expect(archivedBody.years).toEqual([2026, 2025, 2024, 2023])

    // The admin-only toggle is gone, so nothing here changes the reading order.
    run(db, 'DELETE FROM trips WHERE id = ?', 'historical-past-2023')
  })

  it('reports the viewer\'s own attendance request on each past hike', async () => {
    run(
      db,
      `INSERT INTO ascent_claims (id, trip_id, hiker_sub, status, created_at) VALUES ('c1', 'past-2026', ?, 'pending', ?)`,
      VIEWER.sub,
      Date.now(),
    )

    const response = await app(db).request(
      '/api/trips?scope=past&category=hike',
      {},
      ENV,
      background().executionCtx,
    )
    const body = (await response.json()) as { items: { id: string; myClaim: string | null }[] }
    const byId = new Map(body.items.map((item) => [item.id, item.myClaim]))
    expect(byId.get('past-2026')).toBe('pending')
    expect(byId.get('past-2025')).toBeNull()
  })

  it('filters by year without losing the year list', async () => {
    const response = await app(db).request(
      '/api/trips?scope=past&category=hike&year=2025',
      {},
      ENV,
      background().executionCtx,
    )
    const body = (await response.json()) as {
      items: { id: string }[]
      total: number
      years: number[]
    }
    expect(body.items.map((item) => item.id)).toEqual(['past-2025'])
    expect(body.total).toBe(1)
    expect(body.years).toEqual([2026, 2025, 2024])
  })
})

describe('GET /api/trips upcoming list', () => {
  let db: DatabaseSync

  beforeEach(async () => {
    db = seededDb()
    await ensureSchema(sqliteD1(db))
    const now = Date.now()
    for (const [sub, name, hue] of [
      [ORGANIZER, 'Organizer', 140],
      [VIEWER.sub, 'Viewer', 200],
    ] as const) {
      run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, sub, name, hue, now, now)
    }
    run(
      db,
      `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
       VALUES (?, ?, 'List Trail', 'RAK', 8, 320, 180, 'moderate', ?, ?)`,
      TRAIL_ID,
      ORGANIZER,
      now,
      now,
    )
    const soon = now + 7 * 86_400_000
    insertTrip(db, 'requested', soon)
    insertTrip(db, 'accepted', soon + 86_400_000)
    insertTrip(db, 'none', soon + 2 * 86_400_000)
    run(
      db,
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES ('r1', 'requested', ?, 'pending', ?)`,
      VIEWER.sub,
      now,
    )
    run(
      db,
      `INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES ('r2', 'accepted', ?, 'accepted', ?)`,
      VIEWER.sub,
      now,
    )
  })

  it('returns the viewer\'s own RSVP so a pending request survives a reload', async () => {
    const response = await app(db).request(
      '/api/trips?scope=upcoming&category=hike',
      {},
      ENV,
      background().executionCtx,
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { items: { id: string; myRsvpStatus: string | null }[] }
    const byId = new Map(body.items.map((item) => [item.id, item.myRsvpStatus]))
    expect(byId.get('requested')).toBe('pending')
    expect(byId.get('accepted')).toBe('accepted')
    expect(byId.get('none')).toBeNull()
  })
})

describe('historical maintenance', () => {
  it('does not block the response and runs once per database', async () => {
    const db = seededDb()
    await ensureSchema(sqliteD1(db))
    const now = Date.now()
    run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES (?, 'Organizer', 140, ?, ?)`, ORGANIZER, now, now)
    insertTrip(db, 'past-maintenance', Date.UTC(2025, 0, 1))

    const mock = vi.mocked(ensureAlleventsPastHikes)
    mock.mockClear()
    let release!: () => void
    const maintenance = new Promise<void>((resolve) => {
      release = resolve
    })
    mock.mockImplementationOnce(() => maintenance)

    const server = app(db)
    const first = background()
    const response = await server.request('/api/trips?scope=past', {}, ENV, first.executionCtx)
    expect(response.status).toBe(200)
    expect(first.pending).toHaveLength(1)

    // The list is already readable while the repair is still running.
    const list = (await response.json()) as { total: number }
    expect(list.total).toBe(1)

    release()
    await Promise.all(first.pending)

    const second = background()
    await server.request('/api/trips?scope=past', {}, ENV, second.executionCtx)
    expect(second.pending).toHaveLength(1)
    await Promise.all(second.pending)
    expect(mock).toHaveBeenCalledTimes(1)
  })
})

describe('GET /api/trips difficulty filter', () => {
  let db: DatabaseSync

  /** A trip row on its own trail, so the filter has a level to match. */
  const seedTrip = (id: string, trailId: string, meetAt: number) =>
    run(
      db,
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'hike', ?, 'open', ?, ?)`,
      id,
      trailId,
      ORGANIZER,
      `Hike ${id}`,
      meetAt,
      meetAt,
      meetAt,
    )

  const list = async (query: string) => {
    const response = await app(db).request(`/api/trips?${query}`, {}, ENV, background().executionCtx)
    expect(response.status).toBe(200)
    return (await response.json()) as {
      items: { id: string; trail: { difficulty: string } }[]
      total: number
      counts: { upcoming: number; past: number }
    }
  }

  beforeEach(async () => {
    db = seededDb()
    await ensureSchema(sqliteD1(db))
    const now = Date.now()
    for (const [sub, name, hue] of [
      [ORGANIZER, 'Organizer', 140],
      [VIEWER.sub, 'Viewer', 200],
    ] as const) {
      run(db, `INSERT INTO hikers (sub, name, hue, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, sub, name, hue, now, now)
    }
    for (const level of ['easy', 'moderate', 'hard', 'expert']) {
      run(
        db,
        `INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
         VALUES (?, ?, ?, 'RAK', 8, 320, 180, ?, ?, ?)`,
        `trail-${level}`,
        ORGANIZER,
        `${level} trail`,
        level,
        now,
        now,
      )
    }
    const soon = now + 7 * 86_400_000
    seedTrip('easy-hike', 'trail-easy', soon)
    seedTrip('moderate-hike', 'trail-moderate', soon + 1000)
    seedTrip('hard-hike', 'trail-hard', soon + 2000)
    seedTrip('expert-hike', 'trail-expert', soon + 3000)
    seedTrip('past-hard', 'trail-hard', Date.UTC(2025, 3, 1))
  })

  it('keeps only the level asked for', async () => {
    expect((await list('scope=upcoming&category=hike&difficulty=easy')).items.map((t) => t.id)).toEqual([
      'easy-hike',
    ])
    expect((await list('scope=upcoming&category=hike&difficulty=moderate')).items.map((t) => t.id)).toEqual([
      'moderate-hike',
    ])
  })

  it('counts hard as hard and above, because expert has no button of its own', async () => {
    const hard = await list('scope=upcoming&category=hike&difficulty=hard')
    expect(hard.items.map((t) => t.id)).toEqual(['hard-hike', 'expert-hike'])
    expect(hard.items.map((t) => t.trail.difficulty)).toEqual(['hard', 'expert'])
    expect(hard.total).toBe(2)
    expect(hard.counts.upcoming).toBe(2)
  })

  it('lists everything when no level is named, and ignores a level it does not know', async () => {
    expect((await list('scope=upcoming&category=hike')).items).toHaveLength(4)
    expect((await list('scope=upcoming&category=hike&difficulty=spicy')).items).toHaveLength(4)
  })

  it('filters the past archive the same way', async () => {
    const past = await list('scope=past&category=hike&difficulty=hard')
    expect(past.items.map((t) => t.id)).toContain('past-hard')
    expect(past.items.map((t) => t.id)).not.toContain('moderate-hike')
  })
})
