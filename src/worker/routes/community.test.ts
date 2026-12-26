import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'

import type { AppContext } from '../env'
import { sqliteD1 } from '../test-d1'
import { community } from './community'

// The starter content runs on first contact with a fresh database; this file is
// about the stats batch, so seeding is stubbed out rather than replayed. The
// guards are spies, so the once-per-database memo can be checked.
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

// The route compares against the real clock, so the fixture does too: "past"
// has to be behind the moment the test runs.
const NOW = Date.now()
const HOUR = 60 * 60 * 1000

/** Six upcoming open trips (1 hike, 2 urban, 3 social), one cancelled and one past. */
function fixture() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE hikers (sub TEXT PRIMARY KEY, name TEXT NOT NULL, hue INTEGER, picture TEXT, avatar_key TEXT, date_of_birth TEXT, junior_status TEXT);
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
      ends_at INTEGER, whatsapp_url TEXT, provenance TEXT
    );
    CREATE TABLE rsvps (trip_id TEXT NOT NULL, hiker_sub TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY (trip_id, hiker_sub));
    CREATE TABLE rambler_editions (id TEXT PRIMARY KEY, year INTEGER NOT NULL, name TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 0, trip_id TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE logs (
      id TEXT PRIMARY KEY, hiker_sub TEXT NOT NULL, trail_id TEXT, trail_name TEXT NOT NULL, trip_id TEXT,
      hiked_on TEXT NOT NULL, distance_km REAL DEFAULT 0, elevation_m INTEGER DEFAULT 0,
      duration_min INTEGER DEFAULT 0, rating INTEGER NOT NULL DEFAULT 0, conditions TEXT, notes TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE log_totals (id INTEGER PRIMARY KEY, hikes_logged INTEGER NOT NULL DEFAULT 0, km_logged REAL NOT NULL DEFAULT 0, elevation_m INTEGER NOT NULL DEFAULT 0);
  `)

  // 7 members, 4 trails: the stats should report both counts exactly.
  db.exec(`
    INSERT INTO hikers (sub, name, hue) VALUES
      ('h1','Ayisha',10),('h2','Bilal',20),('h3','Chidi',30),('h4','Dana',40),
      ('h5','Emeka',50),('h6','Farah',60),('h7','Gopal',70);
    INSERT INTO trails (id, name, region, distance_km, elevation_m, duration_min, difficulty, hue) VALUES
      ('t-hike','Wadi Shawka','RAK',8,320,180,'moderate',140),
      ('t-u1','Dubai Marina Walk','Dubai',5,10,90,'easy',200),
      ('t-u2','Al Barsha Pond Park','Dubai',3,5,60,'easy',210),
      ('t-s1','Desert BBQ','Al Ain',0,0,120,'easy',30);
  `)

  const trip = (id: string, category: string, trail: string, at: number, status = 'open', title = `${category} ${id}`) => {
    const insertTrip = db.prepare(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, pace, status, timezone, created_at, updated_at)
       VALUES (?, ?, 'h1', ?, ?, ?, 'steady', ?, 'Asia/Dubai', 1, 1)`,
    ) as any
    insertTrip.run(id, trail, title, category, at, status)
  }
  trip('hike-1', 'hike', 't-hike', NOW + 1 * HOUR)
  trip('urban-1', 'urban', 't-u1', NOW + 2 * HOUR)
  trip('urban-2', 'urban', 't-u2', NOW + 3 * HOUR)
  trip('social-1', 'social', 't-s1', NOW + 4 * HOUR)
  trip('social-2', 'social', 't-s1', NOW + 5 * HOUR)
  trip('social-3', 'social', 't-s1', NOW + 6 * HOUR)
  // Imported rows still carry the legacy name; mapTrip() reports it as social.
  trip('legacy-1', 'community', 't-s1', NOW + 6.5 * HOUR)
  // Neither of these belongs in the "upcoming" figures.
  trip('urban-cancelled', 'urban', 't-u1', NOW + 7 * HOUR, 'cancelled')
  trip('urban-past', 'urban', 't-u1', NOW - 7 * HOUR)

  // 9 logs, 123 km and 456 m in total, all attributed to members so the feed joins.
  const stmt = db.prepare(
    `INSERT INTO logs (id, hiker_sub, trail_id, trail_name, hiked_on, distance_km, elevation_m, duration_min, created_at)
     VALUES (?, ?, 't-hike', 'Wadi Shawka', '2026-11-01', ?, ?, 180, ?)`,
  ) as any
  for (let i = 0; i < 9; i += 1) stmt.run(`log-${i}`, `h${(i % 7) + 1}`, i === 0 ? 51 : 9, i === 0 ? 456 : 0, i + 1)

  db.exec(`INSERT INTO log_totals (id, hikes_logged, km_logged, elevation_m) VALUES (1, 9, 123, 456)`)

  return db
}

function appFor(db: DatabaseSync) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    c.set('user', { sub: 'viewer', email: 'viewer@example.com' } as never)
    await next()
  })
  app.route('/api/community', community)
  return app
}

describe('GET /api/community', () => {
  it('counts upcoming urban and social trips and reports every stat from its own query', async () => {
    const response = await appFor(fixture()).request('/api/community')
    expect(response.status).toBe(200)

    const body = (await response.json()) as {
      stats: Record<string, number>
      upcoming: { id: string; category: string }[]
      urban: { id: string }[]
      social: { id: string }[]
    }

    // Distinct numbers, so a batch whose results are read in the wrong order
    // fails here rather than silently reporting another query's value.
    expect(body.stats).toMatchObject({
      members: 7,
      trails: 4,
      upcomingTrips: 7,
      kmLogged: 123,
      hikesLogged: 9,
      elevationM: 456,
      urban: 2,
      social: 4,
    })
    // The legacy 'community' trip counts as social here and in the list.
    expect(body.upcoming.map((trip) => trip.category)).toEqual([
      'hike',
      'urban',
      'urban',
      'social',
      'social',
      'social',
      'social',
    ])

    // Each section has its own list, capped at the three it shows.
    expect(body.urban.map((trip) => trip.id)).toEqual(['urban-1', 'urban-2'])
    expect(body.social.map((trip) => trip.id)).toEqual(['social-1', 'social-2', 'social-3'])
  })

  it('lists a category whose trips fall outside the 12-trip upcoming window', async () => {
    const db = fixture()
    // Twelve sooner hikes push every urban and social trip out of `upcoming`.
    const insert = db.prepare(
      `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, pace, status, timezone, created_at, updated_at)
       VALUES (?, 't-hike', 'h1', ?, 'hike', ?, 'steady', 'open', 'Asia/Dubai', 1, 1)`,
    ) as any
    for (let i = 0; i < 12; i += 1) insert.run(`early-${i}`, `Early hike ${i}`, NOW + (i + 1) * 60_000)

    const response = await appFor(db).request('/api/community')
    expect(response.status).toBe(200)

    const body = (await response.json()) as {
      stats: Record<string, number>
      upcoming: { category: string }[]
      urban: { id: string }[]
      social: { id: string }[]
    }

    // The shared window is all hikes, so the old filter would have shown nothing.
    expect(body.upcoming).toHaveLength(12)
    expect(body.upcoming.every((trip) => trip.category === 'hike')).toBe(true)
    expect(body.stats.urban).toBe(2)
    expect(body.urban.map((trip) => trip.id)).toEqual(['urban-1', 'urban-2'])
    expect(body.social.map((trip) => trip.id)).toEqual(['social-1', 'social-2', 'social-3'])
  })

  it('reports zero category counts when nothing upcoming matches, without failing', async () => {
    const db = fixture()
    db.exec(`UPDATE trips SET status = 'cancelled' WHERE category IN ('urban', 'social', 'community')`)
    const response = await appFor(db).request('/api/community')
    expect(response.status).toBe(200)

    const body = (await response.json()) as { stats: Record<string, number> }
    expect(body.stats).toMatchObject({ upcomingTrips: 1, urban: 0, social: 0 })
  })
})

/** The row TRIP_SELECT yields; only the fields mapTrip() reads are listed. */
const upcomingRow = {
  id: 'trip-1',
  trail_id: 'trail-1',
  organizer_sub: 'leader-1',
  title: 'Wadi Shawka loop',
  category: 'hike',
  meet_at: Date.now() + 24 * 60 * 60 * 1000,
  ends_at: null,
  whatsapp_url: null,
  meeting_point: 'Wadi Shawka car park',
  pace: 'steady',
  capacity: 10,
  details: null,
  status: 'open',
  timezone: 'Asia/Dubai',
  series_id: null,
  recurrence: 'none',
  created_at: 1,
  updated_at: 1,
  trail_name: 'Wadi Shawka',
  trail_region: 'RAK',
  trail_difficulty: 'moderate',
  trail_distance: 8,
  trail_elevation: 320,
  trail_duration: 180,
  trail_wikiloc: null,
  trail_hue: 140,
  organizer_name: 'Layla Haddad',
  organizer_hue: 200,
  organizer_avatar: null,
  organizer_picture: null,
  going_count: 4,
  is_going: 0,
  is_organizer: 0,
}

/**
 * A D1 stub that answers each statement from the SQL it contains and records
 * what the batch sent, in order. It cannot prove the SQL is valid (the SQLite
 * tests above do that), but it does prove every stat is read from the statement
 * that produced it, which is the destructuring half of the bug that shipped.
 */
function stubbedD1() {
  const batchQueries: string[] = []
  const rowsFor = (sql: string) => {
    // The stats arrive as one row; distinct values still expose a misread column.
    if (sql.includes('AS members')) {
      return [{ members: 7, trails: 4, hikes_logged: 9, km_logged: 123, elevation_m: 456 }]
    }
    // The CASE body mentions both categories, so match the comparison after END.
    if (sql.includes("END = 'urban'")) return [{ ...upcomingRow, id: 'urban-1', category: 'urban', title: 'Marina walk' }]
    if (sql.includes("END = 'social'")) return [{ ...upcomingRow, id: 'social-1', category: 'social', title: 'Desert BBQ' }]
    // One grouped row per category, as the real statement returns (trip counts only).
    if (sql.includes('GROUP BY') && sql.includes('COUNT(*) AS n')) {
      return [
        { category: 'hike', n: 1 },
        { category: 'urban', n: 2 },
        { category: 'social', n: 3 },
      ]
    }
    if (sql.includes('FROM trips p')) return [upcomingRow]
    if (sql.includes('FROM logs l JOIN hikers')) return []
    if (sql.includes('FROM trails t')) return []
    return []
  }
  const prepare = (sql: string) => {
    const statement = {
      sql,
      bind: () => statement,
      all: async () => ({ results: rowsFor(sql) }),
    }
    return statement
  }
  const db = {
    prepare,
    batch: async (statements: { sql: string; all(): Promise<unknown> }[]) => {
      const results = []
      for (const statement of statements) {
        batchQueries.push(statement.sql)
        results.push(await statement.all())
      }
      return results
    },
  }
  return { db: db as unknown as D1Database, batchQueries }
}

function stubbedApp(db: D1Database) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', db)
    c.set('user', { sub: 'viewer', email: 'viewer@example.com' } as never)
    await next()
  })
  app.route('/api/community', community)
  return app
}

describe('GET /api/community with a stubbed D1', () => {
  it('returns the exact stats shape, with each value from its own query', async () => {
    const { db, batchQueries } = stubbedD1()
    const response = await stubbedApp(db).request('/api/community')
    expect(response.status).toBe(200)

    const body = (await response.json()) as {
      stats: Record<string, number>
      upcoming: { title: string; category: string; going: number }[]
      urban: { title: string; category: string }[]
      social: { title: string; category: string }[]
    }

    // toEqual, not toMatchObject: a renamed, dropped or extra stat key fails.
    expect(body.stats).toEqual({
      members: 7,
      trails: 4,
      upcomingTrips: 6,
      kmLogged: 123,
      hikesLogged: 9,
      elevationM: 456,
      urban: 2,
      social: 3,
    })

    // Distinct stub values per statement: if the batch results were read in the
    // wrong order, urban/social would show another query's number here.
    expect(body.upcoming).toHaveLength(1)
    expect(body.upcoming[0]).toMatchObject({ title: 'Wadi Shawka loop', category: 'hike', going: 5 })

    // A home load costs seven statements: the non-trip stats, one grouped trip
    // count, the next trips, one list per category, the feed and the trails.
    expect(batchQueries).toHaveLength(7)
    expect(batchQueries[0]).toContain('AS members')
    expect(batchQueries[1]).toContain('GROUP BY')
    // Legacy rows share the db.ts definition of social.
    expect(batchQueries[1]).toContain("'community'")
    expect(batchQueries[3]).toContain("END = 'urban'")
    expect(batchQueries[4]).toContain("END = 'social'")

    expect(body.urban).toHaveLength(1)
    expect(body.social).toHaveLength(1)
    expect(body.urban[0]).toMatchObject({ category: 'urban', title: 'Marina walk' })
    expect(body.social[0]).toMatchObject({ category: 'social', title: 'Desert BBQ' })
  })

  it('runs the seed guards once per database, not on every request', async () => {
    seedMocks.ensureCommunitySeed.mockClear()
    seedMocks.ensureAlleventsPastHikes.mockClear()

    const { db } = stubbedD1()
    const app = stubbedApp(db)
    await app.request('/api/community')
    await app.request('/api/community')

    expect(seedMocks.ensureCommunitySeed).toHaveBeenCalledTimes(1)
    expect(seedMocks.ensureAlleventsPastHikes).toHaveBeenCalledTimes(1)

    // A different database is a different seed target.
    await stubbedApp(stubbedD1().db).request('/api/community')
    expect(seedMocks.ensureCommunitySeed).toHaveBeenCalledTimes(2)
  })
})
