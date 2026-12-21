import { Hono } from 'hono'

import { isAdminUser } from '../admin'
import { privateJson } from '../auth'
import { NOT_SOCIAL_EVENT_TRAIL, TRIP_SELECT, TRAIL_SELECT, mapLog, mapTrail, mapTrip, normalizedCategorySql, notGeneratedTripSql, now, ramblerPublishedVisibilitySql } from '../db'
import type { LogEntry, Trail, Trip } from '../../shared/types'
import type { AppContext } from '../env'
import { ensureAlleventsPastHikes, ensureCommunitySeed, restoreSampleData, clearSampleData } from '../seed'

export const community = new Hono<AppContext>()

/**
 * Seeding is per database, not per request. The guard claims make a repeat run a
 * no-op, but each guard still spends a write and several reads, and the home
 * page is the most visited route. One run per isolate is enough; a failed run is
 * forgotten so the next request tries again rather than caching the error.
 */
const seedRuns = new WeakMap<D1Database, Promise<void>>()

function ensureSeeded(db: D1Database): Promise<void> {
  const running = seedRuns.get(db)
  if (running) return running
  const run = (async () => {
    await ensureCommunitySeed(db)
    await ensureAlleventsPastHikes(db)
  })().catch((error) => {
    seedRuns.delete(db)
    throw error
  })
  seedRuns.set(db, run)
  return run
}

/**
 * The non-trip home stats in one row, each table scanned once. Trip figures come
 * from TRIP_COUNTS_SQL, grouped by the same category mapTrip() reports.
 */
const HOME_STATS_SQL = `
  SELECT
    h.n AS members,
    tr.n AS trails,
    l.hikes_logged,
    l.km_logged,
    l.elevation_m
  FROM (SELECT COUNT(*) AS n FROM hikers) AS h
  CROSS JOIN (SELECT COUNT(*) AS n FROM trails) AS tr
      CROSS JOIN (
    SELECT
      COALESCE((SELECT hikes_logged FROM log_totals LIMIT 1), 0) AS hikes_logged,
      COALESCE((SELECT km_logged FROM log_totals LIMIT 1), 0) AS km_logged,
      COALESCE((SELECT elevation_m FROM log_totals LIMIT 1), 0) AS elevation_m
  ) AS l
`

/** One grouped pass over the upcoming trips, normalised to the shared categories. */
const TRIP_COUNTS_SQL = `
  SELECT ${normalizedCategorySql('category')} AS category, COUNT(*) AS n
  FROM trips WHERE meet_at >= ? AND status = 'open' AND ${notGeneratedTripSql('trips')} AND ${ramblerPublishedVisibilitySql('trips')}
  GROUP BY ${normalizedCategorySql('category')}
`

// ---------------------------------------------------------------------------
// The home payload is the most requested response in the app, and almost all of
// it is identical for every visitor: counters, the next hikes, the logbook feed
// and the popular trails. Only isGoing (and, derivable from the payload, isOrganizer)
// depends on who is asking. So the shared part is built once and cached for a
// minute, and each request adds its own flags from one small query.
// ---------------------------------------------------------------------------

const SHARED_TTL_SECONDS = 60
/** Same sentinel the public routes use: no signed-in viewer, so the EXISTS and
 *  organiser comparisons in TRIP_SELECT come back false for the cached copy. */
const NO_VIEWER = ''

interface SharedHome {
  stats: {
    members: number
    trails: number
    upcomingTrips: number
    kmLogged: number
    hikesLogged: number
    elevationM: number
    urban: number
    social: number
  }
  upcoming: Trip[]
  urban: Trip[]
  social: Trip[]
  feed: LogEntry[]
  popular: Trail[]
}

/** caches.default is absent outside Workers (tests, node scripts). The Workers
 *  type for CacheStorage here has no `default`, so it is read structurally. */
function sharedCache(): Cache | undefined {
  try {
    return typeof caches === 'undefined' ? undefined : (caches as unknown as { default?: Cache }).default
  } catch {
    return undefined
  }
}

/** One key for every visitor: the payload behind it carries no personal data. */
function cacheKey(request: Request): Request {
  const url = new URL(request.url)
  url.pathname = '/api/community'
  url.search = ''
  return new Request(url.toString(), { method: 'GET' })
}

/**
 * D1 reports, per statement, how many rows it read — the same figure the monthly
 * quota counts. Summing it is the only honest price for a request; a statement
 * count alone says nothing about the tables behind it.
 */
function rowsRead(result: unknown): number {
  const meta = (result as { meta?: { rows_read?: number } }).meta
  return Number(meta?.rows_read ?? 0)
}

/** What a home request cost, so the cache can be measured instead of assumed. */
interface HomeCost {
  rowsRead: number
  statements: number
}

interface SharedBuild {
  shared: SharedHome
  cost: HomeCost
}

async function buildShared(db: D1Database): Promise<SharedBuild> {
  await ensureSeeded(db)
  const t = now()
  const results = await db.batch([
    db.prepare(HOME_STATS_SQL).bind(),
    // The trip stats sit together: one grouped count, then the trips themselves.
    db.prepare(TRIP_COUNTS_SQL).bind(t),
    // Enough for the home page to show the next hikes plus its urban and social sections.
    db.prepare(`${TRIP_SELECT} WHERE p.meet_at >= ? AND p.status = 'open' AND ${notGeneratedTripSql('p')} AND ${ramblerPublishedVisibilitySql('p')} ORDER BY p.meet_at ASC LIMIT 12`).bind(NO_VIEWER, NO_VIEWER, t),
    // Each category section gets its own short list. Filtering the shared slice
    // hid a category whose trips fell outside the first 12 while its count said
    // there were some.
    db.prepare(`${TRIP_SELECT} WHERE p.meet_at >= ? AND p.status = 'open' AND ${normalizedCategorySql('p.category')} = 'urban' AND ${notGeneratedTripSql('p')} AND ${ramblerPublishedVisibilitySql('p')} ORDER BY p.meet_at ASC LIMIT 3`).bind(NO_VIEWER, NO_VIEWER, t),
    db.prepare(`${TRIP_SELECT} WHERE p.meet_at >= ? AND p.status = 'open' AND ${normalizedCategorySql('p.category')} = 'social' AND ${notGeneratedTripSql('p')} AND ${ramblerPublishedVisibilitySql('p')} ORDER BY p.meet_at ASC LIMIT 3`).bind(NO_VIEWER, NO_VIEWER, t),
    db.prepare(`SELECT l.*, h.name AS hiker_name, h.hue AS hiker_hue, h.picture AS hiker_picture, t.difficulty AS trail_difficulty, t.hue AS trail_hue
      FROM logs l JOIN hikers h ON h.sub = l.hiker_sub LEFT JOIN trails t ON t.id = l.trail_id
      ORDER BY l.hiked_on DESC, l.created_at DESC LIMIT 6`).bind(),
    // The home page's popular routes are a view of the library, so they follow
    // its rule: an imported event never shows as a trail.
    db.prepare(`${TRAIL_SELECT} WHERE ${NOT_SOCIAL_EVENT_TRAIL} ORDER BY log_count DESC, t.name COLLATE NOCASE LIMIT 3`).bind(t),
  ])
  const [stats, tripCounts, nextTrips, urbanTrips, socialTrips, feed, popular] = results
  const row = (stats.results[0] ?? {}) as Record<string, unknown>
  const stat = (key: string) => Number(row[key] ?? 0)
  const counts = new Map<string, number>()
  for (const entry of tripCounts.results as { category: string; n: number }[]) {
    counts.set(String(entry.category), Number(entry.n))
  }
  const categoryCount = (category: string) => counts.get(category) ?? 0
  const upcomingTrips = [...counts.values()].reduce((total, n) => total + n, 0)
  const shared: SharedHome = {
    stats: {
      members: stat('members'),
      trails: stat('trails'),
      upcomingTrips,
      kmLogged: Math.round(stat('km_logged')),
      hikesLogged: stat('hikes_logged'),
      elevationM: stat('elevation_m'),
      urban: categoryCount('urban'),
      social: categoryCount('social'),
    },
    upcoming: (nextTrips.results as Record<string, unknown>[]).map(mapTrip),
    urban: (urbanTrips.results as Record<string, unknown>[]).map(mapTrip),
    social: (socialTrips.results as Record<string, unknown>[]).map(mapTrip),
    feed: (feed.results as Record<string, unknown>[]).map(mapLog),
    popular: (popular.results as Record<string, unknown>[]).map(mapTrail),
  }
  return { shared, cost: { rowsRead: results.reduce((total, result) => total + rowsRead(result), 0), statements: results.length } }
}

/** The trips this viewer has joined, out of the ones the payload shows. */
async function goingTripIds(
  db: D1Database,
  viewer: string,
  ids: string[],
): Promise<{ going: Set<string>; cost: HomeCost }> {
  if (!viewer || ids.length === 0) return { going: new Set(), cost: { rowsRead: 0, statements: 0 } }
  const rows = await db
    .prepare(`SELECT trip_id FROM rsvps WHERE hiker_sub = ? AND status IN ('accepted', 'checked_in') AND trip_id IN (${ids.map(() => '?').join(', ')})`)
    .bind(viewer, ...ids)
    .all<{ trip_id: string }>()
  return {
    going: new Set((rows.results ?? []).map((row) => row.trip_id)),
    cost: { rowsRead: rowsRead(rows), statements: 1 },
  }
}

/**
 * One rebuild per database at a time. A cold cache with several requests in
 * flight would otherwise run the same seven shared queries once per request —
 * and every RSVP purge makes that window more likely. Waiters share the build;
 * a failed one is forgotten so the next request tries again instead of caching
 * the error. Same shape as the seedRuns guard above.
 */
const rebuilds = new WeakMap<D1Database, Promise<SharedBuild>>()

function buildOnce(db: D1Database): Promise<SharedBuild> {
  const running = rebuilds.get(db)
  if (running) return running
  const run = buildShared(db)
  rebuilds.set(db, run)
  const forget = () => rebuilds.delete(db)
  run.then(forget, forget)
  return run
}

/**
 * Drops the cached payload. Any write that changes the numbers on the home page
 * — an RSVP, a place taken off the waitlist, an admin rewrite of the starter
 * content — pays this one delete so nobody waits out the TTL to see it.
 */
export async function purgeHomeCache(request: Request): Promise<void> {
  const cache = sharedCache()
  if (!cache) return
  try {
    await cache.delete(cacheKey(request))
  } catch (error) {
    console.error('[community] could not purge the cached home payload', error)
  }
}

// The starter community is seeded on the first call against a fresh database.
community.get('/', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const cache = sharedCache()
  const key = cacheKey(c.req.raw)

  let shared: SharedHome | undefined
  let cached = false
  let cost: HomeCost = { rowsRead: 0, statements: 0 }
  if (cache) {
    try {
      const hit = await cache.match(key)
      if (hit) {
        shared = (await hit.json()) as SharedHome
        cached = true
      }
    } catch (error) {
      // A cache failure must cost reads, never the page.
      console.error('[community] could not read the cached home payload', error)
    }
  }

  if (!shared) {
    const built = await buildOnce(db)
    shared = built.shared
    cost = built.cost
    if (cache) {
      const stored = new Response(JSON.stringify(shared), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': `private, max-age=${SHARED_TTL_SECONDS}` },
      })
      try {
        // Do not hold the response for the write; fall back to awaiting it where
        // there is no execution context (tests).
        c.executionCtx.waitUntil(cache.put(key, stored))
      } catch {
        await cache.put(key, stored)
      }
    }
  }

  const shown = [...shared.upcoming, ...shared.urban, ...shared.social]
  const going = await goingTripIds(db, viewer, [...new Set(shown.map((trip) => trip.id))])
  const personal = (trip: Trip): Trip => ({ ...trip, isGoing: going.going.has(trip.id), isOrganizer: trip.organizer.sub === viewer })

  // Opt-in measurement: `?reads=1` reports what this request cost in rows D1
  // read, so a cached and an uncached home load can be compared with curl. It is
  // a header rather than a field so the cached payload keeps its shape.
  if (c.req.query('reads') === '1') {
    c.header('X-Home-Cache', cached ? 'hit' : 'miss')
    c.header('X-D1-Rows-Read', String(cost.rowsRead + going.cost.rowsRead))
    c.header('X-D1-Statements', String(cost.statements + going.cost.statements))
  }

  return privateJson(c, {
    ...shared,
    upcoming: shared.upcoming.map(personal),
    urban: shared.urban.map(personal),
    social: shared.social.map(personal),
  })
})

// Re-seeding and wiping the starter content rewrites community-wide data, so
// both are admin-only.
community.post('/sample-data', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only admins can restore the starter content.' }, 403)
  await restoreSampleData(c.get('db'))
  await purgeHomeCache(c.req.raw)
  return privateJson(c, { ok: true })
})

community.delete('/sample-data', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only admins can remove the starter content.' }, 403)
  await clearSampleData(c.get('db'))
  await purgeHomeCache(c.req.raw)
  return privateJson(c, { ok: true })
})
