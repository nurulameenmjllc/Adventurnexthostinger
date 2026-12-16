import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { badgesFor } from './badges'
import { HIKER_STATS_SQL } from './db'
import type { HikerStats } from '../shared/types'

/**
 * The hike-count, climbing and trail-collector badges are driven entirely by
 * HIKER_STATS_SQL, so whether a social event can earn them is decided by that
 * one query. These tests run the real SQL against a real SQLite engine with a
 * logbook full of social attendance and read the badges back, rather than
 * trusting the string to contain a filter.
 */
function logbook() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE trips (id TEXT PRIMARY KEY, category TEXT, meet_at INTEGER);
    CREATE TABLE trails (id TEXT PRIMARY KEY, difficulty TEXT);
    CREATE TABLE logs (
      id TEXT PRIMARY KEY,
      hiker_sub TEXT NOT NULL,
      trail_id TEXT,
      distance_km REAL NOT NULL DEFAULT 0,
      elevation_m INTEGER NOT NULL DEFAULT 0,
      duration_min INTEGER NOT NULL DEFAULT 0,
      hiked_on TEXT NOT NULL,
      trip_id TEXT
    );
  `)
  db.exec(`INSERT INTO trips (id, category) VALUES ('social-1', 'social'), ('hike-1', 'hike')`)
  return db
}

/** Mirrors mapStats() for the fields these badges read. */
function statsFor(db: DatabaseSync, sub: string): HikerStats {
  const row = db.prepare(HIKER_STATS_SQL).get(sub) as Record<string, unknown>
  return {
    hikes: Number(row.hike_count ?? 0),
    distanceKm: Number(row.hike_km ?? 0),
    elevationM: Number(row.hike_elev ?? 0),
    durationMin: Number(row.hike_min ?? 0),
    trails: Number(row.trail_count ?? 0),
    hosted: 0,
    hardHikes: 0,
    seasonTrails: 0,
    nightHikes: 0,
    photoWins: 0,
    photoApproved: 0,
    photoBestVotes: 0,
    lastHikeOn: (row.last_hike_on as string | null) ?? null,
  }
}

const keys = (stats: HikerStats) => badgesFor(stats, 0).map((badge) => badge.key)

/** Adds `count` logs, all pointing at `tripId` (null = a manually logged walk). */
function seed(
  db: DatabaseSync,
  opts: { tripId: string | null; count: number; elevationM: number; distanceKm: number; trails: number },
) {
  const insert = db.prepare(
    `INSERT INTO logs (id, hiker_sub, trail_id, distance_km, elevation_m, duration_min, hiked_on, trip_id)
     VALUES (?, 'h1', ?, ?, ?, 60, '2024-11-20', ?)`,
  )
  for (let i = 0; i < opts.count; i++) {
    insert.all(
      `${opts.tripId ?? 'manual'}-${i}`,
      `t${i % opts.trails}`,
      opts.distanceKm,
      opts.elevationM,
      opts.tripId,
    )
  }
}

describe('social attendance and the logbook badges', () => {
  it('does not count toward 25/50/100 hikes, 5,000 m of climbing or trail collector', () => {
    const db = logbook()
    // 120 dinners, each "worth" 900 m and 20 km across 12 different trails.
    seed(db, { tripId: 'social-1', count: 120, elevationM: 900, distanceKm: 20, trails: 12 })

    const stats = statsFor(db, 'h1')
    expect(stats.hikes).toBe(0)
    expect(stats.elevationM).toBe(0)
    expect(stats.trails).toBe(0)
    expect(keys(stats)).not.toContain('twentyfive')
    expect(keys(stats)).not.toContain('fifty')
    expect(keys(stats)).not.toContain('century')
    expect(keys(stats)).not.toContain('five-k')
    expect(keys(stats)).not.toContain('collector')
  })

  it('still earns them from real hikes, with social attendance mixed in', () => {
    const db = logbook()
    // 100 real hikes: 5,000 m of climbing across 100 logged entries, 5 trails.
    seed(db, { tripId: null, count: 50, elevationM: 50, distanceKm: 4, trails: 5 })
    seed(db, { tripId: 'hike-1', count: 50, elevationM: 500, distanceKm: 4, trails: 5 })
    seed(db, { tripId: 'social-1', count: 30, elevationM: 500, distanceKm: 20, trails: 9 })

    const stats = statsFor(db, 'h1')
    expect(stats.hikes).toBe(100)
    expect(stats.elevationM).toBe(50 * 50 + 50 * 500)
    expect(stats.trails).toBe(5)
    expect(keys(stats)).toContain('twentyfive')
    expect(keys(stats)).toContain('fifty')
    expect(keys(stats)).toContain('century')
    expect(keys(stats)).toContain('five-k')
    expect(keys(stats)).toContain('collector')
  })
})
