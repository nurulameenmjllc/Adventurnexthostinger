import { Hono, type Context } from 'hono'

import { createRateLimit } from '../abuse'
import { requireRegisteredMember } from '../access'
import {
  NOT_SOCIAL_EVENT_LOG,
  NOT_SOCIAL_EVENT_TRAIL,
  TRAIL_SELECT,
  TRIP_SELECT,
  mapHikerPublic,
  mapStats,
  mapTrail,
  mapTrip,
  notGeneratedTripSql,
  ramblerPublishedVisibilitySql,
  notSocialEventSql,
  likeContains,
  now,
  requireDb,
} from '../db'
import type { AppContext } from '../env'
import { ARCHIVE_SELECT, archivePage, buildArchive, yearIn, type ArchiveRow } from '../archive'
import { galleryLimit, galleryPayload, serveGalleryFile } from './gallery'
import { maybeRefreshDueFeeds } from '../services/rss.service'
import { scheduleTrafficWork } from '../traffic'
import { calendarFilename, tripCalendar } from '../../shared/calendar'
import { TRIP_CATEGORIES, type Trip, type TripCategory } from '../../shared/types'

/**
 * The members window: upcoming hikes and the trail library, readable by
 * registered members only (see access.ts). This is how a member decides
 * which hike to join.
 *
 * It is deliberately narrow. Everything here is already visible to any signed-in
 * member and nothing personal leaves: no attendee names, no notes, no logbook,
 * no photos. A hike's free-text details and its WhatsApp invite are dropped too —
 * the invite would otherwise let anyone into a private group.
 *
 * Mounted before the authenticated API, and cached for a minute because these
 * lists change slowly and are the same for every member.
 */
export const publicRoutes = new Hono<AppContext>()

// Per isolate. A page here makes one or two requests, so this is far above what
// a person browsing needs and far below what a scraper wants.
const reads = createRateLimit(120, 60_000)

/**
 * Nobody is signed in on this router, so it is guarded before anything else:
 *   - only reads are allowed, which stops a future write handler from becoming
 *     an unauthenticated endpoint just by being added to this file;
 *   - the volume is capped, so the endpoints cannot be used to hammer D1.
 */
publicRoutes.use('*', async (c, next) => {
  const method = c.req.method
  if (method !== 'GET' && method !== 'HEAD') {
    c.header('Allow', 'GET, HEAD')
    return c.json({ error: 'method_not_allowed', message: 'The public window is read-only.' }, 405)
  }
  if (reads.spent()) {
    // One line per rejection, so "is anybody being turned away?" is answerable
    // from the worker log without another counter in the database.
    console.warn('[public] rate limited', c.req.method, c.req.path)
    c.header('Retry-After', '60')
    return c.json({ error: 'too_many_requests', message: 'Too many requests right now. Please try again in a minute.' }, 429)
  }
  await next()
})

publicRoutes.use('*', requireRegisteredMember)

publicRoutes.use('*', requireDb)

// The window is where most traffic lands, so it is also where the work a missing
// cron entry would strand gets its chance: the daily backup catch-up, the weekly
// digest, the roster summaries and the safety nudges. Each module gates itself,
// so a visitor's request never waits on one and never sends anything twice.
publicRoutes.use('*', async (c, next) => {
  await next()
  scheduleTrafficWork(c)
})

/**
 * How long a public answer may be reused.
 *
 * Recorded history does not move: a hike that has already happened, the archive
 * and the trail library change only when somebody edits them, so a visitor — and
 * the cache in front of the worker — may keep them for an hour. What is coming
 * up changes during the day, so it keeps the short window. Both carry
 * `stale-while-revalidate`, which serves the old copy instantly while it is
 * refreshed in the background rather than making the next visitor wait.
 */
const CACHE_POLICY = {
  past: 'private, max-age=3600',
  live: 'private, max-age=60',
} as const

function publicJson<T>(c: Context<AppContext>, body: T, cache: keyof typeof CACHE_POLICY = 'live') {
  c.header('Cache-Control', CACHE_POLICY[cache])
  return c.json(body as never)
}

/**
 * A hike as a visitor sees it. The private WhatsApp invite and the organiser's
 * free-text notes are blanked rather than passed through, so a public page can
 * never leak either.
 */
function mapPublicTrip(row: Record<string, unknown>): Trip {
  const trip = mapTrip(row)
  return {
    ...trip,
    whatsappUrl: null,
    details: null,
    // The organiser's name and photo are the club's own credit; their account id
    // and member-only avatar are not part of a public page.
    organizer: { ...trip.organizer, sub: '', avatarKey: null },
  }
}

/**
 * A hiker as a visitor sees them: the fields the public roster prints, and only
 * those. Naming them means a column added to the hikers table later cannot reach
 * a visitor just by appearing in a SELECT *.
 */
function mapPublicHiker(row: Record<string, unknown>) {
  const hiker = mapHikerPublic(row)
  return {
    sub: hiker.sub,
    name: hiker.name,
    bio: hiker.bio,
    homeBase: hiker.homeBase,
    level: hiker.level,
    picture: hiker.picture,
    hue: hiker.hue,
    // Totals are the roster's own scoreboard; the date of someone's last hike is
    // a record of when they were out, so it stays with the members.
    stats: { ...mapStats(row), lastHikeOn: null },
  }
}

/** The trail itself; who added it is roster detail, not trail detail. */
function mapPublicTrail(row: Record<string, unknown>) {
  return { ...mapTrail(row), createdBy: '' }
}

/** The viewer columns of TRIP_SELECT need a hiker; nobody is signed in here. */
const NO_VIEWER = ''

publicRoutes.get('/trips', async (c) => {
  const db = c.get('db')
  const rows = await db
    .prepare(`${TRIP_SELECT} WHERE p.status = 'open' AND p.meet_at >= ? AND ${notGeneratedTripSql('p')} AND ${ramblerPublishedVisibilitySql('p')} ORDER BY p.meet_at ASC LIMIT 60`)
    .bind(NO_VIEWER, NO_VIEWER, now())
    .all()
  return publicJson(c, { items: (rows.results as Record<string, unknown>[]).map(mapPublicTrip) })
})

publicRoutes.get('/trips/:id', async (c) => {
  const db = c.get('db')
  const tripId = c.req.param('id')
  if (tripId.length > 100) return c.json({ error: 'Not found.' }, 404)
  // A historical record links to the hike page of each of its dates, so a
  // visitor may open a generated row; it holds nothing personal either.
  const row = await db
    .prepare(`${TRIP_SELECT} WHERE p.id = ? AND p.status = 'open'`)
    .bind(NO_VIEWER, NO_VIEWER, tripId)
    .first()
  if (!row) return c.json({ error: 'Not found.' }, 404)
  const trip = mapPublicTrip(row as Record<string, unknown>)
  // A hike that has happened will not change again; one that is coming up will.
  return publicJson(c, { trip }, trip.meetAt < now() ? 'past' : 'live')
})

/**
 * A hike's meet time as a calendar file, so a visitor can keep it with no
 * account and no signal later. Read from the same public row as the page, so it
 * cannot carry the WhatsApp invite or the organiser's notes; the download is an
 * attachment, and the past/live cache window matches the page it came from.
 */
publicRoutes.get('/trips/:id/calendar.ics', async (c) => {
  const db = c.get('db')
  const tripId = c.req.param('id')
  if (tripId.length > 100) return c.json({ error: 'Not found.' }, 404)
  const row = await db
    .prepare(`${TRIP_SELECT} WHERE p.id = ? AND p.status = 'open'`)
    .bind(NO_VIEWER, NO_VIEWER, tripId)
    .first()
  if (!row) return c.json({ error: 'Not found.' }, 404)

  const trip = mapPublicTrip(row as Record<string, unknown>)
  const ics = tripCalendar(trip, { origin: c.env.APP_ORIGIN })
  c.header('Content-Type', 'text/calendar; charset=utf-8')
  c.header('Content-Disposition', `attachment; filename="${calendarFilename(trip.title)}"`)
  c.header('Cache-Control', CACHE_POLICY[trip.meetAt < now() ? 'past' : 'live'])
  return c.body(ics)
})

/**
 * The schedule itself, for someone who has not signed up: the same upcoming
 * hikes and the same past archive a member sees, page by page, with the counts
 * beside each tab and the years the archive covers. Personal columns stay out
 * exactly as on /trips.
 *
 * The Past tab reads the archive as entries, not rows: real hikes are entries,
 * and the weekly placeholders that stand in for the early seasons are collapsed
 * into one "Historical record" entry per trail and weekday. They still count
 * towards the Past tab and the year list, so 2019 onwards describes the whole
 * club record.
 */
const SCHEDULE_PAGE_SIZE = 50

publicRoutes.get('/schedule', async (c) => {
  const db = c.get('db')
  const t = now()
  const scope = c.req.query('scope') === 'past' ? 'past' : 'upcoming'
  // The schedule answers three lists — hikes, urban hikes and other social
  // events — and each has its own Upcoming and Past. Anything else is the hikes.
  const requestedCategory = c.req.query('category')
  const category = TRIP_CATEGORIES.some((item) => item.key === requestedCategory) ? (requestedCategory as TripCategory) : 'hike'
  const requestedYear = Number(c.req.query('year'))
  const year = Number.isInteger(requestedYear) && requestedYear >= 2000 && requestedYear <= 2100 ? requestedYear : null
  const requestedPage = Math.floor(Number(c.req.query('page') ?? '1'))
  const page = Number.isFinite(requestedPage) && requestedPage >= 1 ? Math.min(requestedPage, 1000) : 1

  const upcomingWhere = {
    where: `p.meet_at >= ? AND p.status = 'open' AND ${notGeneratedTripSql('p')} AND ${ramblerPublishedVisibilitySql('p')} AND p.category = ?`,
    binds: [t, category],
  }

  if (scope === 'past') {
    // One read of the whole category archive, because the year picker and the
    // series grouping both need to see every past date before slicing a page.
    const rows = await db
      .prepare(`${ARCHIVE_SELECT} WHERE p.meet_at < ? AND p.category = ? AND ${ramblerPublishedVisibilitySql('p')}`)
      .bind(t, category)
      .all()
    const archive = (rows.results ?? []) as unknown as ArchiveRow[]
    const yearOf = (row: ArchiveRow) => yearIn(Number(row.meet_at), row.timezone)
    const years = [...new Set(archive.map(yearOf))].sort((a, b) => b - a)
    // Both the badge and the pager count entries: a season of weekly placeholders
    // is one "Historical record" entry, not one per date.
    const allEntries = buildArchive(archive).entries
    const inYear = year === null ? archive : archive.filter((row) => yearOf(row) === year)
    const entries = year === null ? allEntries : buildArchive(inYear).entries
    const { slice, total, hasMore } = archivePage(entries, page, SCHEDULE_PAGE_SIZE)

    // Only the real hikes on this page need the full row; a record carries its
    // own date list, so 307 placeholders cost one entry, not 307 rows.
    const tripIds = slice.flatMap((entry) => (entry.kind === 'trip' ? [entry.key] : []))
    const items: Trip[] = []
    if (tripIds.length) {
      const tripRows = await db
        .prepare(`${TRIP_SELECT} WHERE p.id IN (${tripIds.map(() => '?').join(', ')})`)
        .bind(NO_VIEWER, NO_VIEWER, ...tripIds)
        .all()
      const byId = new Map(
        ((tripRows.results ?? []) as Record<string, unknown>[]).map((row) => {
          const trip = mapPublicTrip(row)
          return [trip.id, trip] as const
        }),
      )
      for (const id of tripIds) {
        const trip = byId.get(id)
        if (trip) items.push(trip)
      }
    }

    const upcomingCount = await db
      .prepare(`SELECT COUNT(*) AS n FROM trips p WHERE ${upcomingWhere.where}`)
      .bind(...upcomingWhere.binds)
      .first<{ n: number }>()
    return publicJson(c, {
      items,
      records: slice.flatMap((entry) => (entry.kind === 'record' ? [entry.record] : [])),
      order: slice.map((entry) => ({
        kind: entry.kind,
        key: entry.key,
        ...(entry.kind === 'record' && entry.earlier ? { earlier: true } : {}),
      })),
      counts: {
        upcoming: Number(upcomingCount?.n ?? 0),
        past: allEntries.length,
      },
      total,
      page,
      pageSize: SCHEDULE_PAGE_SIZE,
      hasMore,
      years,
      // The archive is settled; only the counts on the tabs (an upcoming number
      // beside a past list) can be an hour old, and the Upcoming tab answers
      // fresh from its own short-lived response.
    }, 'past')
  }

  const offset = (page - 1) * SCHEDULE_PAGE_SIZE
  const [listRows, upcomingCount, pastRows] = await db.batch([
    db
      .prepare(`${TRIP_SELECT} WHERE ${upcomingWhere.where} ORDER BY p.meet_at ASC LIMIT ? OFFSET ?`)
      .bind(NO_VIEWER, NO_VIEWER, ...upcomingWhere.binds, SCHEDULE_PAGE_SIZE, offset),
    db.prepare(`SELECT COUNT(*) AS n FROM trips p WHERE ${upcomingWhere.where}`).bind(...upcomingWhere.binds),
    // The Past badge describes the whole archive, even while the Upcoming list is
    // the one on screen. It counts one row per past hike, exactly as the pager
    // does, so this reads a single number instead of every past row and its trail.
    db.prepare(`SELECT COUNT(*) AS n FROM trips p WHERE p.meet_at < ? AND p.category = ?`).bind(t, category),
  ])
  const items = ((listRows?.results ?? []) as Record<string, unknown>[]).map(mapPublicTrip)
  const countOf = (result: { results: unknown[] } | undefined) => Number((result?.results[0] as { n?: number } | undefined)?.n ?? 0)
  const upcomingTotal = countOf(upcomingCount)
  const pastTotal = countOf(pastRows)
  return publicJson(c, {
    items,
    records: [],
    order: items.map((trip) => ({ kind: 'trip' as const, key: trip.id })),
    counts: { upcoming: upcomingTotal, past: pastTotal },
    total: upcomingTotal,
    page,
    pageSize: SCHEDULE_PAGE_SIZE,
    hasMore: offset + items.length < upcomingTotal,
    years: [],
  })
})

publicRoutes.get('/hikers', async (c) => {
  const db = c.get('db')
  const rawQ = c.req.query('q') ?? ''
  if (rawQ.length > 80) return c.json({ error: 'Search term too long.' }, 400)
  const q = rawQ.trim()
  const like = likeContains(q)
  const rows = await db
    .prepare(
      `SELECT h.*,
        COUNT(l.id) AS hike_count,
        COALESCE(SUM(l.distance_km), 0) AS hike_km,
        COALESCE(SUM(l.elevation_m), 0) AS hike_elev,
        COALESCE(SUM(l.duration_min), 0) AS hike_min,
        COUNT(DISTINCT l.trail_id) AS trail_count,
        MAX(l.hiked_on) AS last_hike_on,
        (SELECT COUNT(*) FROM trips p WHERE p.organizer_sub = h.sub AND ${notSocialEventSql('p')} AND ${notGeneratedTripSql('p')}) AS hosted_count
       FROM hikers h LEFT JOIN logs l ON l.hiker_sub = h.sub AND ${NOT_SOCIAL_EVENT_LOG}
       WHERE h.name LIKE ? ESCAPE '\\' OR h.home_base LIKE ? ESCAPE '\\'
       GROUP BY h.sub
       ORDER BY hike_count DESC, h.name COLLATE NOCASE
       LIMIT 100`,
    )
    .bind(like, like)
    .all()
  return publicJson(c, {
    items: (rows.results as Record<string, unknown>[]).map(mapPublicHiker),
  })
})

/** The photo gallery, minus the manage controls. */
publicRoutes.get('/gallery', async (c) =>
  publicJson(c, await galleryPayload(c.get('db'), false, '/api/public/gallery/file', galleryLimit(c.req.query('limit')))),
)

/** Uploaded photos live behind the member API, so the public window needs them too. */
publicRoutes.get('/gallery/file/:id', serveGalleryFile)

publicRoutes.get('/trails', async (c) => {
  const db = c.get('db')
  const [rows, regions] = await db.batch([
    db
      .prepare(
        `${TRAIL_SELECT} WHERE ${NOT_SOCIAL_EVENT_TRAIL}
         ORDER BY log_count DESC, t.name COLLATE NOCASE LIMIT 60`,
      )
      .bind(now()),
    db.prepare(`SELECT DISTINCT region FROM trails t WHERE ${NOT_SOCIAL_EVENT_TRAIL} ORDER BY region COLLATE NOCASE`).bind(),
  ])
  return publicJson(c, {
    items: (rows.results as Record<string, unknown>[]).map(mapPublicTrail),
    regions: (regions.results as { region: string }[]).map((r) => r.region),
  }, 'past')
})

/** The trail's one uploaded photo; the URL carries a version so it can be cached hard. */
publicRoutes.get('/trails/:id/photo', async (c) => {
  const db = c.get('db')
  const trailId = c.req.param('id')
  if (trailId.length > 100) return c.json({ error: 'Not found.' }, 404)
  const row = await db
    .prepare(`SELECT photo_key, photo_content_type FROM trails WHERE id = ?`)
    .bind(trailId)
    .first<{ photo_key: string | null; photo_content_type: string | null }>()
  if (!row?.photo_key || !c.env.FILES) return c.json({ error: 'Not found.' }, 404)
  const object = await c.env.FILES.get(row.photo_key)
  if (!object) return c.json({ error: 'Not found.' }, 404)
  const headers = new Headers()
  headers.set('Content-Type', row.photo_content_type || object.httpMetadata?.contentType || 'image/jpeg')
  headers.set('Cache-Control', 'private, max-age=31536000, immutable')
  return new Response(object.body, { headers })
})

publicRoutes.get('/trails/:id', async (c) => {
  const db = c.get('db')
  const trailId = c.req.param('id')
  if (trailId.length > 100) return c.json({ error: 'Not found.' }, 404)
  const [row, tripRows] = await db.batch([
    db.prepare(`${TRAIL_SELECT} WHERE t.id = ?`).bind(now(), trailId),
    db
      .prepare(
        `${TRIP_SELECT} WHERE p.trail_id = ? AND p.status = 'open' AND p.meet_at >= ? AND ${notGeneratedTripSql('p')} AND ${ramblerPublishedVisibilitySql('p')}
         ORDER BY p.meet_at ASC LIMIT 8`,
      )
      .bind(NO_VIEWER, NO_VIEWER, trailId, now()),
  ])
  const trail = row.results[0]
  if (!trail) return c.json({ error: 'Not found.' }, 404)
  return publicJson(c, {
    trail: mapPublicTrail(trail as Record<string, unknown>),
    trips: (tripRows.results as Record<string, unknown>[]).map(mapPublicTrip),
  }, 'past')
})

/**
 * News & Updates: stored feed articles plus the admin's manual posts, with
 * category and text filters and page-based pagination. The homepage sidebar
 * calls the same endpoint with no filters, so both always agree.
 */
const NEWS_PAGE_SIZE = 12

const NEWS_SOURCE = `
  SELECT a.id, a.title, a.description, a.url, a.category, a.source_name, a.thumbnail_url,
         a.published_at, 0 AS featured, 'rss' AS kind, f.url AS feed_url
  FROM rss_articles a
  JOIN rss_feeds f ON f.id = a.feed_id
  WHERE f.is_active = 1
  UNION ALL
  SELECT m.id, m.title, m.description, m.url, m.category, m.source_name, m.thumbnail_url,
         COALESCE(m.published_at, m.created_at) AS published_at, m.is_featured AS featured,
         'manual' AS kind, NULL AS feed_url
  FROM manual_news m
  WHERE m.expiry_at IS NULL OR m.expiry_at > ?
`

interface NewsRow {
  id: string
  title: string
  description: string | null
  url: string | null
  category: string
  source_name: string | null
  thumbnail_url: string | null
  published_at: number
  featured: number
  kind: 'rss' | 'manual'
  feed_url: string | null
}

publicRoutes.get('/news', async (c) => {
  const db = c.get('db')
  const nowSeconds = Math.floor(now() / 1000)
  const q = (c.req.query('q') ?? '').trim().slice(0, 80)
  const category = (c.req.query('category') ?? '').trim().slice(0, 30)
  // The homepage sidebar asks for several categories at once so a general post
  // or a weather alert cannot crowd hiking stories out of its four slots.
  const categories = (c.req.query('categories') ?? '')
    .split(',')
    .map((value) => value.trim().slice(0, 30))
    .filter(Boolean)
    .slice(0, 6)
  const page = Math.min(1000, Math.max(1, Math.floor(Number(c.req.query('page') ?? '1')) || 1))

  const where: string[] = []
  const filters: unknown[] = []
  if (categories.length) {
    where.push(`n.category IN (${categories.map(() => '?').join(', ')})`)
    filters.push(...categories)
  } else if (category && category !== 'all') {
    where.push('n.category = ?')
    filters.push(category)
  }
  if (q) {
    // Treat % and _ as literal characters rather than SQL LIKE wildcards.
    const like = likeContains(q)
    where.push(`(n.title LIKE ? ESCAPE '\\' OR n.description LIKE ? ESCAPE '\\' OR n.source_name LIKE ? ESCAPE '\\')`)
    filters.push(like, like, like)
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const offset = (page - 1) * NEWS_PAGE_SIZE

  const [rows, totalRow] = await db.batch([
    db
      .prepare(
        `SELECT * FROM (${NEWS_SOURCE}) n ${clause}
         ORDER BY n.featured DESC, n.published_at DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(nowSeconds, ...filters, NEWS_PAGE_SIZE, offset),
    db.prepare(`SELECT COUNT(*) AS n FROM (${NEWS_SOURCE}) n ${clause}`).bind(nowSeconds, ...filters),
  ])

  const items = ((rows.results ?? []) as NewsRow[]).map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    url: row.url,
    category: row.category,
    sourceName: row.source_name,
    /** Where the item came from: the feed address, or the post's own link. */
    sourceUrl: row.feed_url ?? row.url,
    thumbnailUrl: row.thumbnail_url,
    publishedAt: Number(row.published_at) * 1000,
    featured: Number(row.featured) === 1,
    kind: row.kind,
  }))

  // No cron trigger is available on this host, so reading the news is also the
  // trigger for the 20-minute sweep. It runs after the response, never blocking.
  try {
    c.executionCtx.waitUntil(maybeRefreshDueFeeds(db))
  } catch (error) {
    console.error('[rss] could not schedule the refresh check', error)
  }

  const total = Number((totalRow.results?.[0] as { n?: number } | undefined)?.n ?? 0)
  return publicJson(c, {
    items,
    total,
    page,
    pageSize: NEWS_PAGE_SIZE,
    hasMore: offset + items.length < total,
  })
})
