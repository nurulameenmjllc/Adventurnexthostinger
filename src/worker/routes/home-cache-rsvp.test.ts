import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { AppContext } from '../env'
import { ensureSchema } from '../db'
import { newQueryCost, sqliteD1 } from '../test-d1'

// Seeding is per database and would add reads and rows that are not the home load.
vi.mock('../seed', () => ({
  ensureCommunitySeed: async () => {},
  ensureAlleventsPastHikes: async () => {},
  restoreSampleData: async () => {},
  clearSampleData: async () => {},
}))

import { community } from './community'
import { logs } from './logs'
import { trips } from './trips'

/**
 * The home payload is shared, so a member joining, dropping or being accepted
 * must drop the cached copy: otherwise everyone else reads the previous going
 * count for up to a minute. These tests run the real routes against a real
 * database, and use the request cost to tell a rebuild (eight statements) from
 * a cache hit (one) — the count alone would not prove which happened.
 */

const NOW = Date.now()
const DAY = 24 * 60 * 60 * 1000

const db = new DatabaseSync(':memory:')

/** The Cache API, small enough to look at. */
const entries = new Map<string, string>()
const cache = {
  async match(request: Request) {
    const body = entries.get(request.url)
    return body === undefined ? undefined : new Response(body, { headers: { 'content-type': 'application/json' } })
  },
  async put(request: Request, response: Response) {
    entries.set(request.url, await response.text())
  },
  async delete(request: Request) {
    return entries.delete(request.url)
  },
}

beforeAll(async () => {
  await ensureSchema(sqliteD1(db))
  db.exec(`
    INSERT INTO hikers (sub, name, hue, email, emergency_name, emergency_phone, registration_complete, created_at, updated_at) VALUES
      ('leader', 'Layla', 200, 'layla@example.com', 'Omar', '0500000000', 1, 1, 1),
      ('viewer', 'Ravi', 10, 'ravi@example.com', 'Anita', '0500000001', 1, 1, 1),
      ('late', 'Sam', 20, 'sam@example.com', 'Ada', '0500000002', 1, 1, 1);
    INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, hue, created_at, updated_at)
      VALUES ('trail-1', 'leader', 'Wadi Shawka', 'RAK', 8, 320, 180, 'moderate', 140, 1, 1);
  `)
  ;(globalThis as { caches?: unknown }).caches = { default: cache }
})

afterAll(() => {
  delete (globalThis as { caches?: unknown }).caches
})

/** A hike led by 'leader', with or without a capacity limit, future by default. */
function hike(id: string, capacity: number | null, meetAt = NOW + 3 * DAY) {
  db.exec(
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, created_at, updated_at)
     VALUES ('${id}', 'trail-1', 'leader', 'Hike ${id}', 'hike', ${meetAt}, ${meetAt + 3 * 60 * 60 * 1000}, ${capacity ?? 'NULL'}, 'steady', 'open', 'Asia/Dubai', 1, 1)`,
  )
}

const statusOf = (tripId: string, sub: string) =>
  (db.prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`).get(tripId, sub) as
    | { status: string }
    | undefined)?.status ?? null

/** Collects the promises the routes hand to `waitUntil` instead of dropping them. */
const executionCtx = {
  waitUntil: (promise: Promise<unknown>) => {
    void promise.catch(() => {})
  },
  passThroughOnException: () => {},
} as unknown as ExecutionContext

function appFor(sub: string) {
  const cost = newQueryCost()
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db, cost))
    c.set('user', { sub, email: `${sub}@example.com` } as never)
    await next()
  })
  app.route('/api/community', community)
  app.route('/api/trips', trips)
  app.route('/api/logs', logs)
  return { app, cost }
}

type Home = {
  upcoming: { id: string; title: string; going: number }[]
  feed: { id: string; trailName: string }[]
}

async function home(sub: string) {
  const { app, cost } = appFor(sub)
  const response = await app.request('/api/community', {}, {} as never, executionCtx)
  expect(response.status).toBe(200)
  return { body: (await response.json()) as Home, cost }
}

function tripIn(body: Home, id: string) {
  const trip = body.upcoming.find((entry) => entry.id === id)
  if (!trip) throw new Error(`trip ${id} is not on the home page`)
  return trip
}

function send(sub: string, path: string, method: string, payload?: unknown, env: unknown = {}) {
  const { app } = appFor(sub)
  const init: RequestInit = { method }
  if (payload !== undefined) {
    init.body = JSON.stringify(payload)
    init.headers = { 'content-type': 'application/json' }
  }
  return app.request(path, init, env as never, executionCtx)
}

describe('the home payload after an RSVP', () => {
  it('refreshes the going count when someone joins a hike', async () => {
    hike('trip-join', null)
    entries.clear()

    // Cold: the trip is listed with only its organiser going.
    const before = await home('viewer')
    expect(before.cost.statements).toBe(8)
    expect(tripIn(before.body, 'trip-join').going).toBe(1)

    expect((await send('viewer', '/api/trips/trip-join/join', 'POST', {})).status).toBe(200)

    // A different member asks for the page: the count includes the new joiner,
    // and the price is a rebuild rather than the cached copy.
    const after = await home('late')
    expect(after.cost.statements).toBe(8)
    expect(tripIn(after.body, 'trip-join').going).toBe(2)
  })

  it('offers the freed place to the waitlist and shows it once claimed', async () => {
    hike('trip-drop', 1)
    expect((await send('viewer', '/api/trips/trip-drop/join', 'POST', {})).status).toBe(200)
    // The single place is taken, so the next arrival queues.
    expect((await send('late', '/api/trips/trip-drop/join', 'POST', {})).status).toBe(200)
    expect(statusOf('trip-drop', 'late')).toBe('waiting')

    const filled = await home('viewer')
    expect(tripIn(filled.body, 'trip-drop').going).toBe(2) // organiser + viewer

    expect((await send('viewer', '/api/trips/trip-drop/join', 'DELETE')).status).toBe(200)

    // The place is held for the next hiker instead of being handed over. Until
    // they claim it the hike still shows only its organiser going.
    const held = await home('late')
    expect(held.cost.statements).toBe(8)
    expect(tripIn(held.body, 'trip-drop').going).toBe(1)
    expect(statusOf('trip-drop', 'late')).toBe('waiting')
    const offer = db
      .prepare(`SELECT offer_expires_at FROM rsvps WHERE trip_id = 'trip-drop' AND hiker_sub = 'late'`)
      .get() as { offer_expires_at: number | null }
    expect(offer.offer_expires_at).toBeGreaterThan(Date.now())

    expect((await send('late', '/api/trips/trip-drop/waitlist/claim', 'POST')).status).toBe(200)

    // Claiming turns the held place into a real one, and the rebuild proves the
    // home page did not serve the version from before the claim.
    const after = await home('late')
    expect(after.cost.statements).toBe(8)
    expect(tripIn(after.body, 'trip-drop').going).toBe(2) // organiser + late
    expect(statusOf('trip-drop', 'late')).toBe('accepted')
    expect(statusOf('trip-drop', 'viewer')).toBe(null)
  })

  it('refreshes the count when an organiser accepts a hiker', async () => {
    hike('trip-accept', null)
    // The trip is inserted behind the routes' back, so nothing has purged yet.
    entries.clear()
    db.exec(`INSERT INTO rsvps (id, trip_id, hiker_sub, note, status, created_at) VALUES ('rsvp-accept', 'trip-accept', 'viewer', NULL, 'rejected', 1)`)

    const before = await home('viewer')
    expect(tripIn(before.body, 'trip-accept').going).toBe(1)

    expect((await send('leader', '/api/trips/trip-accept/attendees/viewer', 'PATCH', { status: 'accepted' })).status).toBe(200)

    const after = await home('late')
    expect(after.cost.statements).toBe(8)
    expect(tripIn(after.body, 'trip-accept').going).toBe(2)
  })
})

/**
 * Planning, editing, cancelling and deleting all change what the home page
 * lists. Cancelling and deleting are the same route in this app (a cancelled
 * hike is removed), so both angles are covered: an upcoming hike disappears,
 * and a past one is deleted even though the cached page never showed it.
 */
describe('the home payload after a hike changes', () => {
  it('lists a newly planned hike without waiting out the TTL', async () => {
    // A listed hike of its own, so the cold cost is the full build whether or
    // not another test created one first.
    hike('trip-plan-base', null)
    entries.clear()
    const before = await home('viewer')
    expect(before.cost.statements).toBe(8)

    const created = await send(
      'leader',
      '/api/trips',
      'POST',
      {
        trailId: 'trail-1',
        title: 'Freshly Planned Hike',
        category: 'hike',
        meetAt: NOW + 5 * DAY,
        endsAt: NOW + 5 * DAY + 3 * 60 * 60 * 1000,
        timezone: 'Asia/Dubai',
      },
      // The route is admin-only, and the organiser needs a hikers row for
      // TRIP_SELECT's join, so the admin here is an existing member.
      { ADMIN_EMAILS: 'leader@example.com' },
    )
    expect(created.status).toBe(201)

    const after = await home('late')
    expect(after.cost.statements).toBe(8)
    expect(after.body.upcoming.some((trip) => trip.title === 'Freshly Planned Hike')).toBe(true)
  })

  it('shows an edited hike under its new title', async () => {
    hike('trip-edit', null)
    entries.clear()
    const before = await home('viewer')
    expect(tripIn(before.body, 'trip-edit').title).toBe('Hike trip-edit')

    expect((await send('leader', '/api/trips/trip-edit', 'PATCH', { title: 'Renamed Hike' })).status).toBe(200)

    const after = await home('late')
    expect(after.cost.statements).toBe(8)
    expect(tripIn(after.body, 'trip-edit').title).toBe('Renamed Hike')
  })

  it('audits an edit that only changes capacity', async () => {
    hike('trip-audit-capacity', null)
    expect((await send('leader', '/api/trips/trip-audit-capacity', 'PATCH', { capacity: 4 })).status).toBe(200)

    const rows = db
      .prepare(`SELECT action, details FROM audit_log WHERE target_id = ?`)
      .all('trip-audit-capacity') as { action: string; details: string }[]
    expect(rows).toHaveLength(1)
    expect(rows[0].action).toBe('trip.edit')
    expect(JSON.parse(rows[0].details).fields).toContain('capacity')
  })

  it('audits a deleted hike', async () => {
    hike('trip-audit-delete', null)
    expect((await send('leader', '/api/trips/trip-audit-delete', 'DELETE')).status).toBe(200)

    const rows = db
      .prepare(`SELECT action, details FROM audit_log WHERE target_id = ?`)
      .all('trip-audit-delete') as { action: string; details: string }[]
    expect(rows).toHaveLength(1)
    expect(rows[0].action).toBe('trip.delete')
    expect(JSON.parse(rows[0].details).organiser).toBe('leader')
  })

  it('drops a cancelled hike from the list', async () => {
    hike('trip-cancel', null)
    // Something must remain listed, or the request costs seven statements for
    // having no viewer query to run rather than because it rebuilt.
    hike('trip-remain', null)
    entries.clear()
    const before = await home('viewer')
    expect(tripIn(before.body, 'trip-cancel')).toBeTruthy()

    expect((await send('leader', '/api/trips/trip-cancel', 'DELETE')).status).toBe(200)

    const after = await home('late')
    expect(after.cost.statements).toBe(8)
    expect(after.body.upcoming.some((trip) => trip.id === 'trip-cancel')).toBe(false)
  })

  it('purges the cache when a past hike is deleted, even though it was never listed', async () => {
    hike('trip-past-delete', null, NOW - 3 * DAY)
    hike('trip-remain-past', null)
    entries.clear()
    const before = await home('viewer')
    expect(before.body.upcoming.some((trip) => trip.id === 'trip-past-delete')).toBe(false)

    expect((await send('leader', '/api/trips/trip-past-delete', 'DELETE')).status).toBe(200)

    // The body would look the same either way, so the rebuild cost is the proof.
    const after = await home('late')
    expect(after.cost.statements).toBe(8)
  })
})

/**
 * The feed, the popular trails and the logged counters all read the logs table,
 * so a logbook write leaves the shared payload just as stale as a plan change.
 */
describe('the home payload after a logbook change', () => {
  it('purges on create, edit and delete', async () => {
    // A listed hike, so a cold request costs the full build rather than seven
    // statements for having no viewer query to run.
    hike('trip-log-base', null)
    entries.clear()
    const before = await home('viewer')
    expect(before.cost.statements).toBe(8)
    expect(before.body.feed).toEqual([])

    const created = await send('viewer', '/api/logs', 'POST', {
      trailId: 'trail-1',
      trailName: 'Wadi Shawka',
      hikedOn: '2026-01-04',
      distanceKm: 8,
      elevationM: 320,
    })
    expect(created.status).toBe(201)
    const { log } = (await created.json()) as { log: { id: string } }

    const afterCreate = await home('late')
    expect(afterCreate.cost.statements).toBe(8)
    expect(afterCreate.body.feed.map((entry) => entry.trailName)).toEqual(['Wadi Shawka'])

    expect((await send('viewer', `/api/logs/${log.id}`, 'PATCH', { notes: 'Muddy above the pools' })).status).toBe(200)
    expect((await home('late')).cost.statements).toBe(8)

    expect((await send('viewer', `/api/logs/${log.id}`, 'DELETE')).status).toBe(200)
    const afterDelete = await home('late')
    expect(afterDelete.cost.statements).toBe(8)
    expect(afterDelete.body.feed).toEqual([])
  })
})
