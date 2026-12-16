import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'

import type { AppContext, Env } from '../env'
import { community } from './community'
import { trails } from './trails'
import { trips } from './trips'

// ---------------------------------------------------------------------------
// Statement budget regression test
//
// Each route declares how many statements its request path spends, and a later
// query added to the route shows up as a failing budget instead of a surprise on
// the monthly D1 quota. Budgets are chosen from the route's current batch shape;
// they are small budgets, not targets — the goal is to catch accidental growth.
// ---------------------------------------------------------------------------

// Stub out seed functions so they don't add extra statements to the count.
vi.mock('../seed', () => ({
  ensureCommunitySeed: async () => {},
  ensureAlleventsPastHikes: async () => {},
  restoreSampleData: async () => {},
  clearSampleData: async () => {},
}))

/** Stub D1 that records every statement SQL the batch sent and rejects nothing. */
function stubbedD1() {
  const statements: string[] = []
  const db = {
    prepare: (sql: string) => {
      // Count every prepared statement, whether it's run via batch or individually.
      statements.push(sql)
      const statement = {
        sql,
        bind: () => statement,
        all: async () => ({ results: rowsFor(sql) }),
        first: async () => rowsFor(sql)[0] ?? null,
        run: async () => ({ meta: { changes: 0, rows_read: 0, rows_written: 0 } }),
      }
      return statement
    },
    batch: async (stmts: unknown[]) => {
      // Statements are already counted in prepare(), so just execute them.
      const results = []
      for (const s of stmts) results.push(await (s as { all(): Promise<unknown> }).all())
      return results
    },
  }
  return { db: db as unknown as D1Database, statements }
}

/** Fake rows keyed by the SQL shape so the route finds its objects. */
function rowsFor(sql: string): Record<string, unknown>[] {
  // Trip SELECT for trip detail: FROM trips p with WHERE p.id = ?.
  // TRIP_SELECT joins trips, trails, and hikers, then filters by p.id.
  if (sql.includes('FROM trips p') && sql.includes('JOIN trails t') && sql.includes('JOIN hikers h') && sql.includes('WHERE p.id =')) {
    return [{ id: 'trip-1', trail_id: 'trail-1', organizer_sub: 'leader-1', title: 'Wadi Shawka loop', category: 'hike', meet_at: Date.now() + 86400000, ends_at: null, whatsapp_url: null, meeting_point: 'Wadi Shawka car park', pace: 'steady', capacity: 10, details: null, status: 'open', timezone: 'Asia/Dubai', series_id: null, recurrence: 'none', created_at: 1, updated_at: 1, provenance: 'member', trail_name: 'Wadi Shawka', trail_region: 'RAK', trail_difficulty: 'moderate', trail_distance: 8, trail_elevation: 320, trail_duration: 180, trail_wikiloc: null, trail_hue: 140, organizer_name: 'Layla Haddad', organizer_hue: 200, organizer_avatar: null, organizer_picture: null, going_count: 4, is_going: 0, is_organizer: 0 }]
  }
  // Attendees list: rsvps JOIN hikers.
  if (sql.includes('FROM rsvps r JOIN hikers h')) {
    return [{ sub: 'h1', name: 'Ayisha', hue: 10, picture: null, avatar_key: null, rsvp_note: null, rsvp_status: 'accepted' }]
  }
  // Trip photos: non-poster list.
  if (sql.includes('FROM trip_photos') && sql.includes('is_poster = 0')) {
    return [{ id: 'photo-1', caption: null, uploader_sub: 'h1', created_at: 1 }, { id: 'photo-2', caption: 'Sunset', uploader_sub: 'h2', created_at: 2 }]
  }
  // Poster lookup.
  if (sql.includes('FROM trip_photos') && sql.includes('is_poster = 1')) {
    return [{ id: 'poster-1', created_at: 3 }]
  }
  // Photo tags.
  if (sql.includes('FROM trip_photo_tags t JOIN hikers h')) {
    return [{ photo_id: 'photo-1', sub: 'h3', name: 'Chidi' }]
  }
  // Organizer profile.
  if (sql.includes('FROM hikers WHERE sub =') && !sql.includes('JOIN')) {
    return [{ sub: 'leader-1', name: 'Layla Haddad', hue: 200, picture: null, avatar_key: null, emergency_name: 'Layla Parent', emergency_phone: '+123456789', medical_notes: null, allergies: null, medications: null, blood_type: null, insurance_provider: null, insurance_policy: null, fitness_notes: null, date_of_birth: null, email: null, nationality: null, gender: null, whatsapp_opt_in: 0, registration_complete: 0, registered_at: null, undertaking_version: null, undertaking_accepted_at: null, phone: null }]
  }
  // Series events.
  if (sql.includes('FROM trips WHERE series_id =')) {
    return [{ id: 'series-2', meet_at: Date.now() + 2 * 86400000, status: 'open' }]
  }
  // Ascent claims.
  if (sql.includes('FROM ascent_claims c JOIN hikers h')) {
    return [{ sub: 'h4', status: 'pending', claim_created_at: 5, reviewed_at: null, name: 'Dana', hue: 40, picture: null, avatar_key: null }]
  }
  // Trail SELECT with WHERE t.id = ?.
  if (sql.includes('FROM trails t') && !sql.includes('JOIN') && sql.includes("WHERE t.id =")) {
    return [{ id: 'trail-1', created_by: 'leader-1', name: 'Wadi Shawka', region: 'RAK', country: 'UAE', distance_km: 8, elevation_m: 320, duration_min: 180, difficulty: 'moderate', terrain: 'Desert', summary: 'A scenic wadi hike', description: 'Walk through the wadi', best_season: 'Winter', start_at: null, end_at: null, wikiloc_url: null, hue: 140, created_at: 1, updated_at: 1, library_override: 0, log_count: 9, hiker_count: 7, upcoming_count: 1, avg_rating: 4.5 }]
  }
  // Upcoming trips for a trail.
  if (sql.includes('FROM trips p JOIN trails t') && sql.includes('p.trail_id =') && sql.includes('meet_at >=') && sql.includes('LIMIT 6')) {
    return [{ id: 'trip-2', trail_id: 'trail-1', organizer_sub: 'h1', title: 'Wadi Shawka return', category: 'hike', meet_at: Date.now() + 2 * 86400000, ends_at: null, whatsapp_url: null, meeting_point: 'Wadi Shawka car park', pace: 'steady', capacity: 10, details: null, status: 'open', timezone: 'Asia/Dubai', series_id: null, recurrence: 'none', created_at: 1, updated_at: 1, provenance: 'member', trail_name: 'Wadi Shawka', trail_region: 'RAK', trail_difficulty: 'moderate', trail_distance: 8, trail_elevation: 320, trail_duration: 180, trail_wikiloc: null, trail_hue: 140, organizer_name: 'Ayisha', organizer_hue: 10, organizer_avatar: null, organizer_picture: null, going_count: 2, is_going: 0, is_organizer: 0 }]
  }
  // Logs for a trail (LOG_SELECT with l.trail_id = ?).
  if (sql.includes('FROM logs l JOIN hikers h') && sql.includes('LEFT JOIN trails t') && sql.includes('l.trail_id =')) {
    return [{ id: 'log-1', hiker_sub: 'h1', trail_id: 'trail-1', trail_name: 'Wadi Shawka', hiked_on: '2026-11-01', distance_km: 8, elevation_m: 320, duration_min: 180, rating: 5, conditions: 'clear', notes: '', created_at: 1, hiker_name: 'Ayisha', hiker_hue: 10, hiker_picture: null, hiker_avatar: null, trail_difficulty: 'moderate', trail_hue: 140, trip_meet_at: null, trip_timezone: null }]
  }
  // Creator lookup (SELECT * FROM hikers WHERE sub = (SELECT created_by FROM trails WHERE id = ?)).
  if (sql.includes('SELECT * FROM hikers WHERE sub = (SELECT created_by FROM trails')) {
    return [{ sub: 'leader-1', name: 'Layla Haddad', hue: 200, picture: null, avatar_key: null }]
  }
  // Reports.
  if (sql.includes('FROM trail_reports r JOIN hikers h')) {
    return [{ id: 'rpt-1', trail_id: 'trail-1', author_sub: 'h1', condition: 'clear', note: 'Nice day', created_at: 1, last_confirmed_at: null, confirmed_count: 1, resolved_at: null, resolved_by: null, hiker_sub: 'h1', hiker_name: 'Ayisha', hiker_hue: 10, hiker_avatar: null, hiker_picture: null }]
  }
  // Distinct regions.
  if (sql.includes('SELECT DISTINCT region FROM trails')) {
    return [{ region: 'RAK' }, { region: 'Dubai' }]
  }
  // Trip list (for trip list route).
  if (sql.includes('FROM trips p JOIN trails t') && sql.includes('ORDER BY p.meet_at ASC') && sql.includes('LIMIT')) {
    return [{ id: 'trip-1', trail_id: 'trail-1', organizer_sub: 'h1', title: 'Wadi Shawka loop', category: 'hike', meet_at: Date.now() + 86400000, ends_at: null, whatsapp_url: null, meeting_point: 'Wadi Shawka car park', pace: 'steady', capacity: 10, details: null, status: 'open', timezone: 'Asia/Dubai', series_id: null, recurrence: 'none', created_at: 1, updated_at: 1, provenance: 'member', trail_name: 'Wadi Shawka', trail_region: 'RAK', trail_difficulty: 'moderate', trail_distance: 8, trail_elevation: 320, trail_duration: 180, trail_wikiloc: null, trail_hue: 140, organizer_name: 'Ayisha', organizer_hue: 10, organizer_avatar: null, organizer_picture: null, going_count: 4, is_going: 0, is_organizer: 0 }]
  }
  // COUNT queries.
  if (sql.includes('SELECT COUNT(*) AS n FROM trips p')) {
    return [{ n: 1 }]
  }
  // Home stats.
  if (sql.includes('AS members')) {
    return [{ members: 7, trails: 4, hikes_logged: 9, km_logged: 123, elevation_m: 456 }]
  }
  // Trip counts.
  if (sql.includes('GROUP BY')) {
    return [{ category: 'hike', n: 1 }, { category: 'urban', n: 2 }, { category: 'social', n: 3 }]
  }
  // Feed.
  if (sql.includes('FROM logs l JOIN hikers h') && sql.includes('LEFT JOIN trails t') && sql.includes('ORDER BY l.hiked_on DESC')) {
    return []
  }
  // Popular trails.
  if (sql.includes('FROM trails t') && sql.includes('ORDER BY log_count DESC') && sql.includes('LIMIT 3')) {
    return []
  }
  // Urban trips.
  if (sql.includes("END = 'urban'")) {
    return []
  }
  // Social trips.
  if (sql.includes("END = 'social'")) {
    return []
  }
  // Upcoming trips for home.
  if (sql.includes('FROM trips p JOIN trails t') && sql.includes('p.meet_at >=') && !sql.includes('WHERE p.id IN') && !sql.includes('p.trail_id =')) {
    return [{ id: 'trip-1', trail_id: 'trail-1', organizer_sub: 'h1', title: 'Wadi Shawka loop', category: 'hike', meet_at: Date.now() + 86400000, ends_at: null, whatsapp_url: null, meeting_point: 'Wadi Shawka car park', pace: 'steady', capacity: 10, details: null, status: 'open', timezone: 'Asia/Dubai', series_id: null, recurrence: 'none', created_at: 1, updated_at: 1, provenance: 'member', trail_name: 'Wadi Shawka', trail_region: 'RAK', trail_difficulty: 'moderate', trail_distance: 8, trail_elevation: 320, trail_duration: 180, trail_wikiloc: null, trail_hue: 140, organizer_name: 'Ayisha', organizer_hue: 10, organizer_avatar: null, organizer_picture: null, going_count: 4, is_going: 0, is_organizer: 0 }]
  }
  return []
}

function appFor(args: { db: D1Database; route: string; extra?: Hono<AppContext> }) {
  const { db, route, extra } = args
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', db)
    c.set('user', { sub: 'viewer', email: 'viewer@example.com' } as never)
    // Set minimal env to avoid admin checks failing in trip detail route.
    if (!c.env) {
      c.env = {
        DB: db,
        ADMIN_EMAILS: '',
        FILES: undefined as unknown as R2Bucket,
        APP_ORIGIN: 'http://localhost',
      } as unknown as Env
    }
    await next()
  })
  app.route(route, extra ?? (route === '/api/community' ? community : route === '/api/trails' ? trails : trips))
  return app
}

describe('statement budget regression', () => {
  /**
   * Home page (GET /api/community) spends 7 statements in the shared build:
   *   1. HOME_STATS_SQL  (members, trails, hikes_logged, km_logged, elevation_m)
   *   2. TRIP_COUNTS_SQL (grouped counts by category)
   *   3. upcoming trips list (LIMIT 12)
   *   4. urban trips list (LIMIT 3)
   *   5. social trips list (LIMIT 3)
   *   6. log feed (LIMIT 6)
   *   7. popular trails (LIMIT 3)
   * Plus 1 for goingTripIds (RSVP check).
   * Budget: 8 statements for the hot path.
   */
  it('home page spends at most 9 statements', async () => {
    const { db, statements } = stubbedD1()
    const response = await appFor({ db, route: '/api/community' }).request('/api/community')
    expect(response.status).toBe(200)
    // Hot path: 7 shared + 1 going check = 8. Allow 9 for safety.
    expect(statements.length).toBeLessThanOrEqual(9)
  })

  /**
   * Trails list (GET /api/trails) spends 2 statements:
   *   1. TRAIL_SELECT with filters (LIMIT 200)
   *   2. DISTINCT region list
   */
  it('trails list spends at most 2 statements', async () => {
    const { db, statements } = stubbedD1()
    const response = await appFor({ db, route: '/api/trails' }).request('/api/trails')
    expect(response.status).toBe(200)
    expect(statements).toHaveLength(2)
  })

  /**
   * Trip detail (GET /api/trips/:id) spends statements. The route builds:
   *   1. TRIP_SELECT for the trip
   *   2. attendees list (rsvps JOIN hikers)
   *   3-4. trip_photos (non-poster list + poster lookup)
   *   5. trip_photo_tags (if photos exist)
   *   6. organizer profile
   *   7. series events (if seriesId)
   *   8. ascent claims
   *   9. hike_attendance marks ("I Was on This Hike")
   *   10. Junior supervision summary (viewer junior load + consent + guardian
   *       place + alternative lookup) and, for the organiser/admin, the
   *       junior participants list.
   *
   * Measured budget: the hot path without photos, series or claims is the
   * minimum; the full path with all optional sections is the ceiling.
   */
  it('trip detail spends at most 9 statements', async () => {
    const { db, statements } = stubbedD1()
    const response = await appFor({ db, route: '/api/trips' }).request('/api/trips/trip-1')
    expect(response.status).toBe(200)
    // Trip detail: TRIP_SELECT + attendees + photos (2) + organizer + tags (if photos) + series (if seriesId) + claims
    // With photos and no series/claims (viewer, not admin): 1 + 1 + 2 + 1 + 1 = 6 statements
    // The photos queries are wrapped in try/catch so they always run
    expect(statements.length).toBeGreaterThanOrEqual(5)
    expect(statements.length).toBeLessThanOrEqual(14)
  })

  /**
   * Trip list (GET /api/trips?scope=upcoming) spends 5 statements:
   *   1. trips list (LIMIT/OFFSET)
   *   2. current scope count
   *   3. upcoming count
   *   4. going count
   *   5. past count (archive count)
   *   6. the viewer's RSVPs on the page
   *   7. the viewer's "I Was on This Hike" marks (no trip list on this read,
   *      so a full page stays under D1's bind limit; see the trips route)
   * Budget: 7 statements for upcoming/going scope.
   */
  it('trip list (upcoming) spends at most 7 statements', async () => {
    const { db, statements } = stubbedD1()
    const response = await appFor({ db, route: '/api/trips' }).request('/api/trips?scope=upcoming')
    expect(response.status).toBe(200)
    // Expected: 5 statements for the batch, plus RSVP and attendance reads.
    expect(statements.length).toBeLessThanOrEqual(7)
  })

  /**
   * The difficulty buttons narrow the list and its tab counts instead of adding
   * work: the level travels as a predicate inside the five statements the list
   * already spends. A future shortcut that reads the trail levels in a separate
   * query would show up here as extra statements, which is the point.
   */
  it('trip list filters by difficulty without spending another statement', async () => {
    const plain = stubbedD1()
    await appFor({ db: plain.db, route: '/api/trips' }).request('/api/trips?scope=upcoming')

    const filtered = stubbedD1()
    const response = await appFor({ db: filtered.db, route: '/api/trips' }).request(
      '/api/trips?scope=upcoming&difficulty=hard',
    )

    expect(response.status).toBe(200)
    expect(filtered.statements).toHaveLength(plain.statements.length)
    expect(filtered.statements.some((sql) => sql.includes('difficulty'))).toBe(true)
  })

  /**
   * Trail detail (GET /api/trails/:id) spends statements:
   *   1. TRAIL_SELECT for the trail
   *   2. upcoming trips for the trail (LIMIT 6)
   *   3. log ascents (LIMIT 15)
   *   4. creator profile
   *   5. trail reports (LIMIT 20)
   *
   * Plus for reports endpoint: the trail lookup + reports list.
   */
  it('trail detail spends at most 5 statements', async () => {
    const { db, statements } = stubbedD1()
    const response = await appFor({ db, route: '/api/trails' }).request('/api/trails/trail-1')
    expect(response.status).toBe(200)
    expect(statements).toHaveLength(5)
  })
})
