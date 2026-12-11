import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { HIKER_STATS_SQL, NOT_SOCIAL_EVENT_LOG } from './db'

/**
 * One logbook with a real hike, a social dinner, a legacy 'community' dinner and
 * a manually logged walk. The legacy row is the regression this pins: it used to
 * count as a hike, a night hike, a hosted hike and a badge input.
 */
function logbook() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE trips (id TEXT PRIMARY KEY, category TEXT, meet_at INTEGER, organizer_sub TEXT, trail_id TEXT, provenance TEXT NOT NULL DEFAULT 'member');
    CREATE TABLE trails (id TEXT PRIMARY KEY, difficulty TEXT);
    CREATE TABLE logs (
      id TEXT PRIMARY KEY, hiker_sub TEXT, trip_id TEXT, trail_id TEXT,
      distance_km REAL DEFAULT 0, elevation_m INTEGER DEFAULT 0, duration_min INTEGER DEFAULT 0,
      hiked_on TEXT, rating INTEGER DEFAULT 0
    );
  `)
  // 17:00 UTC is 21:00 in the UAE, so every trip below starts after dark.
  const dusk = Date.UTC(2026, 10, 1, 17, 0, 0)
  db.exec(`
    INSERT INTO trips (id, category, meet_at, organizer_sub) VALUES
      ('hike', 'hike', ${dusk}, 'h'),
      ('dinner', 'social', ${dusk}, 'h'),
      ('legacy', 'community', ${dusk}, 'h');
    INSERT INTO logs (id, hiker_sub, trip_id, trail_id, distance_km, elevation_m, duration_min, hiked_on) VALUES
      ('l1', 'h', 'hike', 't1', 9, 400, 180, '2026-11-01'),
      ('l2', 'h', 'dinner', 't2', 40, 0, 120, '2026-11-02'),
      ('l3', 'h', 'legacy', 't3', 0, 0, 90, '2026-11-03'),
      ('l4', 'h', NULL, 't4', 5, 120, 90, '2026-11-04');
  `)
  return db
}

describe('social events are one definition everywhere', () => {
  it('excludes both the social and legacy community dinners from logbook stats', () => {
    const stats = logbook().prepare(HIKER_STATS_SQL).get('h') as { hike_count: number; hike_km: number }
    expect(Number(stats.hike_count)).toBe(2)
    expect(Number(stats.hike_km)).toBe(14)
  })

  it('does not count a legacy community dinner as a night hike', () => {
    const rows = logbook()
      .prepare(`SELECT id FROM logs l WHERE l.hiker_sub = 'h' AND ${NOT_SOCIAL_EVENT_LOG} ORDER BY id`)
      .all() as { id: string }[]
    expect(rows.map((row) => row.id)).toEqual(['l1', 'l4'])
  })

  it('the log filter itself drops legacy rows, so every query built on it agrees', () => {
    const rows = logbook()
      .prepare(`SELECT id FROM logs l WHERE l.hiker_sub = 'h' AND ${NOT_SOCIAL_EVENT_LOG} ORDER BY id`)
      .all() as { id: string }[]
    expect(rows.map((row) => row.id)).toEqual(['l1', 'l4'])
  })
})

/**
 * Permanent regression: the consolidated HIKER_STATS_SQL must produce counters that
 * match the documented badge rules. If someone touches the query, these assertions
 * pin night_count, hard_count and season_trails against the rule book in badges.ts.
 */
describe('HIKER_STATS_SQL counters match the documented badge rules', () => {
  it('night_count is 1 for a single after-dark hike, not the dinner or the walk', () => {
    const stats = logbook().prepare(HIKER_STATS_SQL).get('h') as { night_count: number }
    expect(Number(stats.night_count)).toBe(1)
  })

  it('hard_count is 0 when no logged trip is on a hard or expert trail', () => {
    const stats = logbook().prepare(HIKER_STATS_SQL).get('h') as { hard_count: number }
    expect(Number(stats.hard_count)).toBe(0)
  })

  it('season_trails counts October-through-March logs on distinct trails', () => {
    const stats = logbook().prepare(HIKER_STATS_SQL).get('h') as { season_trails: number }
    // l1 is 2026-11-01 (November, in season) on t1; l4 is 2026-11-04 on t4.
    // Both are in-season, so season_trails should be 2.
    expect(Number(stats.season_trails)).toBe(2)
  })

  it('season_trails does not count a dinner or a legacy community event', () => {
    // The dinner log (l2) is on a social trip, so it is excluded by NOT_SOCIAL_EVENT_LOG.
    // The legacy dinner (l3) is on a community trip, also excluded.
    // Only l1 (hike on t1) and l4 (walk on t4, no trip) can count.
    const stats = logbook().prepare(HIKER_STATS_SQL).get('h') as { season_trails: number }
    expect(Number(stats.season_trails)).toBe(2)
  })

  it('night_count excludes manually logged walks with no trip (no meet_at)', () => {
    // l4 has no trip_id, so pt.meet_at is NULL and the night-count CASE returns 0.
    const stats = logbook().prepare(HIKER_STATS_SQL).get('h') as { night_count: number }
    expect(Number(stats.night_count)).toBe(1)
  })
})
