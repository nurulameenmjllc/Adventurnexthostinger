import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import type { AppContext } from '../env'
import { newQueryCost, sqliteD1 } from '../test-d1'

// Seeding is per database and would add reads that are not the home load.
const seedMocks = vi.hoisted(() => ({
  ensureCommunitySeed: vi.fn(async () => {}),
  ensureAlleventsPastHikes: vi.fn(async () => {}),
}))
vi.mock('../seed', () => ({
  ensureCommunitySeed: seedMocks.ensureCommunitySeed,
  ensureAlleventsPastHikes: seedMocks.ensureAlleventsPastHikes,
  restoreSampleData: async () => {},
  clearSampleData: async () => {},
}))

import { community } from './community'

/**
 * The home payload is cached for every visitor, with isGoing/isOrganizer added
 * from one query per request. These tests pin both halves: the cached copy must
 * carry no personal flags, a cache hit must cost one statement instead of seven,
 * and an admin rewrite of the starter content must not leave a stale page behind.
 */

const NOW = Date.now()
const HOUR = 60 * 60 * 1000

function fixture() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE hikers (sub TEXT PRIMARY KEY, name TEXT NOT NULL, hue INTEGER, avatar_key TEXT, picture TEXT, date_of_birth TEXT, junior_status TEXT);
    CREATE TABLE trails (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, region TEXT, distance_km REAL, elevation_m INTEGER,
      duration_min INTEGER, difficulty TEXT, wikiloc_url TEXT, parking_url TEXT, four_by_four TEXT,
      family_friendly INTEGER DEFAULT 0, photo_key TEXT, updated_at INTEGER DEFAULT 0,
      hue INTEGER, library_override INTEGER DEFAULT 0, is_summit INTEGER DEFAULT 0, summit_name TEXT
    );
    CREATE TABLE trips (
      id TEXT PRIMARY KEY, trail_id TEXT NOT NULL, organizer_sub TEXT NOT NULL, host_sub TEXT, lead_sub TEXT, title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'hike', meet_at INTEGER NOT NULL, meeting_point TEXT,
      pace TEXT NOT NULL DEFAULT 'steady', capacity INTEGER, details TEXT,
      status TEXT NOT NULL DEFAULT 'open', timezone TEXT, series_id TEXT,
      recurrence TEXT NOT NULL DEFAULT 'none', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      ends_at INTEGER, whatsapp_url TEXT, provenance TEXT NOT NULL DEFAULT 'member'
    );
    CREATE TABLE rsvps (trip_id TEXT NOT NULL, hiker_sub TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY (trip_id, hiker_sub));
    CREATE TABLE rambler_editions (id TEXT PRIMARY KEY, year INTEGER NOT NULL, name TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0, trip_id TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE logs (
      id TEXT PRIMARY KEY, hiker_sub TEXT NOT NULL, trail_id TEXT, trail_name TEXT NOT NULL, trip_id TEXT,
      hiked_on TEXT NOT NULL, distance_km REAL DEFAULT 0, elevation_m INTEGER DEFAULT 0,
      duration_min INTEGER DEFAULT 0, rating INTEGER, conditions TEXT, notes TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE log_totals (id INTEGER PRIMARY KEY, hikes_logged INTEGER NOT NULL DEFAULT 0, km_logged REAL NOT NULL DEFAULT 0, elevation_m INTEGER NOT NULL DEFAULT 0);
    INSERT INTO hikers (sub, name, hue) VALUES
      ('h1','Ayisha',10),('h2','Bilal',20),('h3','Chidi',30),('h4','Dana',40),
      ('h5','Emeka',50),('h6','Farah',60),('h7','Gopal',70),('viewer','Viewer',80);
    INSERT INTO trails (id, name, region, distance_km, elevation_m, duration_min, difficulty, hue) VALUES
      ('t-hike','Wadi Shawka','RAK',8,320,180,'moderate',140),
      ('t-u1','Dubai Marina Walk','Dubai',5,10,90,'easy',200),
      ('t-u2','Al Barsha Pond Park','Dubai',3,5,60,'easy',210),
      ('t-s1','Desert BBQ','Al Ain',0,0,120,'easy',30);
  `)

  const trip = db.prepare(
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, pace, status, timezone, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'steady', 'open', 'Asia/Dubai', 1, 1)`,
  ) as unknown as { run(...p: unknown[]): void }
  for (let i = 0; i < 14; i += 1) {
    const category = i % 3 === 0 ? 'urban' : i % 3 === 1 ? 'hike' : 'social'
    const trail = category === 'hike' ? 't-hike' : category === 'urban' ? 't-u1' : 't-s1'
    trip.run(`trip-${i}`, trail, i === 0 ? 'viewer' : 'h1', `Trip ${i}`, category, NOW + (i + 1) * HOUR)
  }
  const rsvp = db.prepare(`INSERT INTO rsvps (trip_id, hiker_sub, status) VALUES (?, ?, 'accepted')`) as unknown as {
    run(...p: unknown[]): void
  }
  for (let i = 0; i < 6; i += 1) rsvp.run(`trip-${i}`, 'viewer')
  const log = db.prepare(
    `INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, created_at)
     VALUES (?, ?, 't-hike', 'Wadi Shawka', '2026-11-01', 9, 400, ?)`,
  ) as unknown as { run(...p: unknown[]): void }
  for (let i = 0; i < 9; i += 1) log.run(`log-${i}`, 'h1', i)
  db.exec(`INSERT INTO log_totals (id, hikes_logged, km_logged, elevation_m) VALUES (1, 9, 81, 3600)`)
  return db
}

/** The Cache API, small enough to look at. */
function cacheStore() {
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
  return { entries, cache }
}

const sqlite = fixture()
const { entries, cache } = cacheStore()

beforeAll(() => {
  ;(globalThis as { caches?: unknown }).caches = { default: cache }
})

afterAll(() => {
  delete (globalThis as { caches?: unknown }).caches
})

function appFor(email: string) {
  const cost = newQueryCost()
  const db = sqliteD1(sqlite, cost)
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', db)
    c.set('user', { sub: email.split('@')[0], email } as never)
    await next()
  })
  app.route('/api/community', community)
  return { app, cost }
}

type Body = {
  stats: Record<string, number>
  upcoming: { id: string; isGoing: boolean; isOrganizer: boolean }[]
  urban: { id: string; isGoing: boolean }[]
  social: { id: string }[]
}

describe('the cached home payload', () => {
  it('builds once, then adds one personal query per request', async () => {
    entries.clear()

    // Cold: the shared payload plus one rsvp lookup for the viewer.
    const cold = appFor('viewer@example.com')
    const first = await cold.app.request('/api/community')
    expect(first.status).toBe(200)
    const coldBody = (await first.json()) as Body
    expect(cold.cost.statements).toBe(8)
    expect(coldBody.upcoming.filter((trip) => trip.isGoing)).toHaveLength(6)

    // Warm: one statement, and it only reads this viewer's rsvps.
    const warm = appFor('viewer@example.com')
    const second = await warm.app.request('/api/community')
    expect(second.status).toBe(200)
    expect(warm.cost.statements).toBe(1)
    expect(warm.cost.rows).toBe(6)

    const warmBody = (await second.json()) as Body
    expect(warmBody).toEqual(coldBody)
  })

  it('coalesces concurrent cold requests into one build', async () => {
    entries.clear()

    // Both requests share one database handle, the way two requests in an
    // isolate share the DB binding, and one cost counter so the work is visible.
    const cost = newQueryCost()
    const db = sqliteD1(sqlite, cost)
    const make = () => {
      const app = new Hono<AppContext>()
      app.use('*', async (c, next) => {
        c.set('db', db)
        c.set('user', { sub: 'viewer', email: 'viewer@example.com' } as never)
        await next()
      })
      app.route('/api/community', community)
      return app
    }

    const [first, second] = await Promise.all([make().request('/api/community'), make().request('/api/community')])
    expect(first.status).toBe(200)
    expect(second.status).toBe(200)

    // Seven shared statements once, plus one rsvp query per request. Without the
    // guard this is 7 + 7 + 2.
    expect(cost.statements).toBe(9)
  })

  it('serves the same shared numbers to a different member with their own flags', async () => {
    const other = appFor('newcomer@example.com')
    const response = await other.app.request('/api/community')
    const body = (await response.json()) as Body

    // One statement for the flags, none for the payload.
    expect(other.cost.statements).toBe(1)
    // Shared numbers are reusable; nothing about the viewer is in the cached copy.
    expect(body.stats.members).toBe(8)
    expect(body.upcoming.length).toBe(12)
    // The newcomer has joined nothing and organises nothing.
    expect(body.upcoming.every((trip) => !trip.isGoing)).toBe(true)
    expect(body.upcoming.every((trip) => !trip.isOrganizer)).toBe(true)
  })

  it('still reports isOrganizer from the payload, for the trip the viewer leads', async () => {
    const leader = appFor('viewer@example.com')
    const body = (await (await leader.app.request('/api/community')).json()) as Body

    const led = body.upcoming.find((trip) => trip.id === 'trip-0')
    expect(led).toMatchObject({ isGoing: true, isOrganizer: true })
    const notLed = body.upcoming.find((trip) => trip.id === 'trip-1')
    expect(notLed).toMatchObject({ isOrganizer: false })
  })

  it('reports the rows and statements each home load actually cost', async () => {
    entries.clear()

    const cold = appFor('viewer@example.com')
    const first = await cold.app.request('/api/community?reads=1')
    expect(first.status).toBe(200)
    expect(first.headers.get('x-home-cache')).toBe('miss')
    expect(Number(first.headers.get('x-d1-statements'))).toBe(8)
    const coldReads = Number(first.headers.get('x-d1-rows-read'))

    const warm = appFor('viewer@example.com')
    const second = await warm.app.request('/api/community?reads=1')
    expect(second.headers.get('x-home-cache')).toBe('hit')
    expect(Number(second.headers.get('x-d1-statements'))).toBe(1)
    const warmReads = Number(second.headers.get('x-d1-rows-read'))

    // A hit reads only this viewer's rsvps (six here), not the tables behind the
    // shared payload — the whole point of the cache.
    expect(warmReads).toBe(6)
    expect(coldReads).toBeGreaterThan(warmReads)

    // The header does not change the payload, and the cached copy stays shared.
    expect(await second.json()).toEqual(await first.json())
  })

  it('drops the cached copy when an admin rewrites the starter content', async () => {
    const admin = appFor('admin@example.com')
    expect(entries.size).toBe(1)

    const response = await admin.app.request('/api/community/sample-data', { method: 'DELETE' }, {
      ADMIN_EMAILS: 'admin@example.com',
      APP_ORIGIN: 'http://localhost',
    } as never)
    expect(response.status).toBe(200)
    expect(entries.size).toBe(0)
  })
})
