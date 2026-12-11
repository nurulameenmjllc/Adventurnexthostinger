import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { NOT_SOCIAL_EVENT_TRAIL, isSocialTitle } from './db'

/**
 * A miniature library: event-only trails, real routes, a route that also hosted
 * a dinner, a legacy 'community' event, and a route with no trips at all.
 */
function library() {
  const db = new DatabaseSync(':memory:')
  db.exec(`
    CREATE TABLE trails (id TEXT PRIMARY KEY, name TEXT, distance_km REAL, library_override INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE trips (id TEXT PRIMARY KEY, trail_id TEXT, category TEXT NOT NULL DEFAULT 'hike', title TEXT);
  `)
  db.exec(`
    INSERT INTO trails (id, name, distance_km) VALUES
      ('dinner', 'Anniversary Dinner', 0),
      ('paint', 'Paintball', 40),
      ('legacy', 'Legacy Dinner', 0),
      ('unknown', 'Route With No Length', NULL),
      ('real', 'Real Route', 9),
      ('mixed', 'Wadi Shawkha Loop', 11),
      ('imported', 'PAINT BALL WITH ADVENTUR NEXT', 40),
      ('shouty', 'Imported Dinner', 0);
    INSERT INTO trips (id, trail_id, category, title) VALUES
      ('t1', 'dinner', 'social', 'Anniversary Dinner'),
      ('t2', 'paint', 'social', 'Paintball'),
      ('t3', 'legacy', 'community', 'Legacy Dinner'),
      ('t4', 'real', 'hike', 'Real Route'),
      ('t5', 'mixed', 'social', 'Dinner after the loop'),
      ('t6', 'mixed', 'hike', 'Wadi Shawkha Loop'),
      ('t7', 'shouty', ' Community ', 'Imported Dinner'),
      ('t8', 'imported', 'hike', 'PAINT BALL WITH ADVENTUR NEXT');
  `)
  return db
}

const listed = () =>
  library()
    .prepare(`SELECT t.id FROM trails t WHERE ${NOT_SOCIAL_EVENT_TRAIL} ORDER BY t.id`)
    .all() as { id: string }[]

describe('library social filter', () => {
  it('hides event trails and keeps routes, whatever their length', () => {
    // The 40 km paintball event is still an event; the route with no length is
    // still a route. Legacy 'community' rows are events too.
    expect(listed().map((row) => row.id)).toEqual(['mixed', 'real', 'unknown'])
  })

  it('keeps a real route that also hosted a social event', () => {
    expect(listed().map((row) => row.id)).toContain('mixed')
  })

  it('hides an imported event stored as a hike with a bogus 40 km length', () => {
    expect(listed().map((row) => row.id)).not.toContain('imported')
  })

  it('keeps a hike whose trip title mentions the social event on the same route', () => {
    // 'mixed' has one dinner trip and one hike trip: the trail is a route.
    expect(listed().map((row) => row.id)).toContain('mixed')
  })

  it('recognises event titles in plain text as well as SQL', () => {
    expect(isSocialTitle('PAINT BALL WITH ADVENTUR NEXT')).toBe(true)
    expect(isSocialTitle('Iftar at the lake')).toBe(true)
    expect(isSocialTitle('Wadi Shawkha Loop')).toBe(false)
    expect(isSocialTitle('Hatta Sign Hike - Hatta - Dubai')).toBe(false)
  })

  it('still hides an event that has only legacy community trips', () => {
    expect(listed().map((row) => row.id)).not.toContain('legacy')
  })

  it('treats a legacy row with stray case and spacing as the same category', () => {
    expect(listed().map((row) => row.id)).not.toContain('shouty')
  })
})
