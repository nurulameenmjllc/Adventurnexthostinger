import { Hono } from 'hono'

import { isAdminUser } from '../admin'
import { now } from '../db'
import type { AppContext } from '../env'
import {
  FILTER_REVIEW_LIMIT,
  fetchAndParseFeed,
  filterVerdict,
  isRssCategory,
  parseKeywords,
  type RSSCategory,
} from '../services/rss.service'

/** RSS feed and manual news management. Mounted under the authenticated API. */
export const rssFeeds = new Hono<AppContext>()

interface FeedRow {
  id: string
  url: string
  category: string
  is_active: number
  created_at: number
  updated_at: number
  last_fetched_at: number | null
  last_success_at: number | null
  error_count: number | null
  skipped_count: number | null
  offered_count: number | null
  offered_prev_count: number | null
  last_new_at: number | null
  include_keywords: string | null
  exclude_keywords: string | null
  filtered_count: number | null
  last_filtered_at: number | null
}

const FEED_SELECT = `
  SELECT f.id, f.url, f.category, f.is_active, f.created_at, f.updated_at,
         s.last_fetched_at, s.last_success_at, s.error_count, s.skipped_count,
         s.offered_count, s.offered_prev_count, s.last_new_at,
         f.include_keywords, f.exclude_keywords,
         (SELECT COUNT(*) FROM rss_filtered x WHERE x.feed_id = f.id) AS filtered_count,
         (SELECT MAX(x.filtered_at) FROM rss_filtered x WHERE x.feed_id = f.id) AS last_filtered_at
  FROM rss_feeds f
  LEFT JOIN rss_feed_status s ON s.feed_id = f.id
`

const mapFeed = (row: FeedRow) => ({
  id: row.id,
  url: row.url,
  category: row.category,
  isActive: Number(row.is_active) === 1,
  createdAt: Number(row.created_at),
  updatedAt: Number(row.updated_at),
  lastFetchedAt: row.last_fetched_at === null || row.last_fetched_at === undefined ? null : Number(row.last_fetched_at) * 1000,
  lastSuccessAt: row.last_success_at === null || row.last_success_at === undefined ? null : Number(row.last_success_at) * 1000,
  errorCount: Number(row.error_count ?? 0),
  /** Items the last parsed payload dropped because their date was unusable. */
  skippedForDate: Number(row.skipped_count ?? 0),
  /** Items the last readable payload carried; null until one has been counted. */
  itemsOffered: row.offered_count === null || row.offered_count === undefined ? null : Number(row.offered_count),
  /** What the payload before that carried, so a shrinking feed is visible. */
  previousItemsOffered:
    row.offered_prev_count === null || row.offered_prev_count === undefined ? null : Number(row.offered_prev_count),
  /** When this feed last stored an article it had not published before. */
  lastNewAt: row.last_new_at === null || row.last_new_at === undefined ? null : Number(row.last_new_at) * 1000,
  /** Words kept in, and words kept out, of this feed's headlines. */
  includeKeywords: parseKeywords(row.include_keywords),
  excludeKeywords: parseKeywords(row.exclude_keywords),
  /** Headlines the keyword rules dropped that are still waiting to be reviewed. */
  filteredCount: Number(row.filtered_count ?? 0),
  lastFilteredAt:
    row.last_filtered_at === null || row.last_filtered_at === undefined ? null : Number(row.last_filtered_at) * 1000,
})

interface ManualRow {
  id: string
  title: string
  url: string | null
  description: string | null
  category: string
  source_name: string | null
  published_at: number | null
  thumbnail_url: string | null
  is_featured: number
  expiry_at: number | null
  created_at: number
  updated_at: number
}

const mapManual = (row: ManualRow) => ({
  id: row.id,
  title: row.title,
  url: row.url,
  description: row.description,
  category: row.category,
  sourceName: row.source_name,
  publishedAt: row.published_at === null ? null : Number(row.published_at) * 1000,
  thumbnailUrl: row.thumbnail_url,
  featured: Number(row.is_featured) === 1,
  expiryAt: row.expiry_at === null ? null : Number(row.expiry_at) * 1000,
  createdAt: Number(row.created_at),
})

/** Only http(s) links are stored, so a typo cannot become a javascript: URL. */
function webUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (!raw) return null
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString().slice(0, 800) : null
  } catch {
    return null
  }
}

function cleanCategory(value: unknown, fallback: RSSCategory = 'general'): RSSCategory {
  return isRssCategory(value) ? value : fallback
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const text = value.trim().slice(0, max)
  return text || null
}

/** Seconds from an optional millisecond timestamp or ISO date. */
function secondsFrom(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const ms = typeof value === 'number' ? value : Date.parse(String(value))
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null
}

async function allFeeds(db: AppContext['Variables']['db']) {
  const rows = await db.prepare(`${FEED_SELECT} ORDER BY f.created_at ASC`).all<FeedRow>()
  return (rows.results ?? []).map(mapFeed)
}

async function allManual(db: AppContext['Variables']['db']) {
  const rows = await db.prepare(`SELECT * FROM manual_news ORDER BY is_featured DESC, COALESCE(published_at, created_at) DESC`).all<ManualRow>()
  return (rows.results ?? []).map(mapManual)
}

// --- Feeds -----------------------------------------------------------------

rssFeeds.get('/', async (c) => {
  return c.json({ feeds: await allFeeds(c.get('db')) })
})

rssFeeds.post('/', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can manage RSS feeds.' }, 403)

  const body = await c.req.json().catch(() => ({}))
  const url = webUrl(body.url)
  if (!url) return c.json({ error: 'bad_request', message: 'Paste an http(s) feed URL.' }, 400)

  const category = cleanCategory(body.category)
  const db = c.get('db')
  const t = now()
  await db
    .prepare(`INSERT INTO rss_feeds (id, url, category, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`)
    .bind(crypto.randomUUID(), url, category, t, t)
    .run()

  return c.json({ ok: true, feeds: await allFeeds(db) })
})

rssFeeds.post('/:id/toggle', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can manage RSS feeds.' }, 403)

  const db = c.get('db')
  await db
    .prepare(`UPDATE rss_feeds SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END, updated_at = ? WHERE id = ?`)
    .bind(now(), c.req.param('id'))
    .run()
  return c.json({ ok: true, feeds: await allFeeds(db) })
})

rssFeeds.delete('/:id', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can manage RSS feeds.' }, 403)

  const id = c.req.param('id')
  const db = c.get('db')
  await db.batch([
    db.prepare(`DELETE FROM rss_articles WHERE feed_id = ?`).bind(id),
    db.prepare(`DELETE FROM rss_feed_status WHERE feed_id = ?`).bind(id),
    db.prepare(`DELETE FROM rss_filtered WHERE feed_id = ?`).bind(id),
    db.prepare(`DELETE FROM rss_feeds WHERE id = ?`).bind(id),
  ])
  return c.json({ ok: true, feeds: await allFeeds(db) })
})

/** Fetch one feed now, so an admin does not have to wait for the cron. */
rssFeeds.post('/:id/refresh', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can manage RSS feeds.' }, 403)

  const id = c.req.param('id')
  const db = c.get('db')
  const feed = await db
    .prepare(`SELECT id, url, category, include_keywords, exclude_keywords FROM rss_feeds WHERE id = ?`)
    .bind(id)
    .first<{ id: string; url: string; category: string; include_keywords: string | null; exclude_keywords: string | null }>()
  if (!feed) return c.json({ error: 'not_found', message: 'That feed no longer exists.' }, 404)

  const result = await fetchAndParseFeed(feed.url, feed.id, db, cleanCategory(feed.category), {
    include: parseKeywords(feed.include_keywords),
    exclude: parseKeywords(feed.exclude_keywords),
  })
  return c.json({
    ok: result.success,
    articleCount: result.articleCount,
    skippedForDate: result.skippedForDate,
    itemsOffered: result.itemsOffered,
    filtered: result.filtered,
    error: result.error ?? null,
    feeds: await allFeeds(db),
  })
})

/**
 * Replaces one feed's keyword rules and clears the stored headlines the new
 * rules reject. Without that second half the rule would only apply to articles
 * fetched from now on, and the boxing result already in the sidebar would stay
 * for the whole retention window.
 */
rssFeeds.patch('/:id/filters', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can manage RSS feeds.' }, 403)

  const id = c.req.param('id')
  const db = c.get('db')
  const body = await c.req.json().catch(() => ({}))
  const filter = { include: parseKeywords(body.include), exclude: parseKeywords(body.exclude) }

  const feed = await db.prepare(`SELECT id FROM rss_feeds WHERE id = ?`).bind(id).first<{ id: string }>()
  if (!feed) return c.json({ error: 'not_found', message: 'That feed no longer exists.' }, 404)

  await db
    .prepare(`UPDATE rss_feeds SET include_keywords = ?, exclude_keywords = ?, updated_at = ? WHERE id = ?`)
    .bind(filter.include.join(', '), filter.exclude.join(', '), now(), id)
    .run()

  const stored = await db
    .prepare(`SELECT id, title, description FROM rss_articles WHERE feed_id = ?`)
    .bind(id)
    .all<{ id: string; title: string; description: string | null }>()
  const stale = (stored.results ?? []).filter((row) => filterVerdict(row, filter))
  // Chunked: a feed keeps up to a few hundred articles and D1 caps a batch.
  for (let i = 0; i < stale.length; i += 50) {
    await db.batch(stale.slice(i, i + 50).map((row) => db.prepare(`DELETE FROM rss_articles WHERE id = ?`).bind(row.id)))
  }

  return c.json({ ok: true, removed: stale.length, feeds: await allFeeds(db) })
})

/** What one feed's keyword rules dropped, newest first, with the reason. */
rssFeeds.get('/:id/filtered', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can manage RSS feeds.' }, 403)

  const rows = await c
    .get('db')
    .prepare(
      `SELECT title, url, published_at, reason, keyword, filtered_at
       FROM rss_filtered WHERE feed_id = ? ORDER BY filtered_at DESC LIMIT ?`,
    )
    .bind(c.req.param('id'), FILTER_REVIEW_LIMIT)
    .all<{
      title: string
      url: string
      published_at: number
      reason: string
      keyword: string | null
      filtered_at: number
    }>()

  return c.json({
    items: (rows.results ?? []).map((row) => ({
      title: row.title,
      url: row.url,
      publishedAt: Number(row.published_at) * 1000,
      reason: row.reason === 'exclude' ? ('exclude' as const) : ('include' as const),
      keyword: row.keyword,
      filteredAt: Number(row.filtered_at) * 1000,
    })),
  })
})

rssFeeds.get('/:id/status', async (c) => {
  const db = c.get('db')
  const row = await db
    .prepare(
      `SELECT last_fetched_at, last_success_at, error_count, skipped_count,
              offered_count, offered_prev_count, last_new_at
       FROM rss_feed_status WHERE feed_id = ?`,
    )
    .bind(c.req.param('id'))
    .first<{
      last_fetched_at: number
      last_success_at: number | null
      error_count: number
      skipped_count: number
      offered_count: number | null
      offered_prev_count: number | null
      last_new_at: number | null
    }>()
  return c.json({
    status: row
      ? {
          lastFetchedAt: Number(row.last_fetched_at) * 1000,
          lastSuccessAt: row.last_success_at === null ? null : Number(row.last_success_at) * 1000,
          errorCount: Number(row.error_count),
          skippedForDate: Number(row.skipped_count),
          itemsOffered: row.offered_count === null ? null : Number(row.offered_count),
          previousItemsOffered: row.offered_prev_count === null ? null : Number(row.offered_prev_count),
          lastNewAt: row.last_new_at === null ? null : Number(row.last_new_at) * 1000,
        }
      : null,
  })
})

// --- Manual news posts -----------------------------------------------------

rssFeeds.get('/manual', async (c) => {
  return c.json({ items: await allManual(c.get('db')) })
})

rssFeeds.post('/manual', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can post news.' }, 403)

  const body = await c.req.json().catch(() => ({}))
  const title = cleanText(body.title, 160)
  if (!title) return c.json({ error: 'bad_request', message: 'Give the post a title.' }, 400)

  const db = c.get('db')
  const t = now()
  await db
    .prepare(
      `INSERT INTO manual_news
         (id, title, url, description, category, source_name, published_at, thumbnail_url, is_featured, expiry_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      title,
      webUrl(body.url),
      cleanText(body.description, 800),
      cleanCategory(body.category),
      cleanText(body.sourceName, 120),
      secondsFrom(body.publishedAt) ?? Math.floor(t / 1000),
      webUrl(body.thumbnailUrl),
      body.featured ? 1 : 0,
      secondsFrom(body.expiryAt),
      t,
      t,
    )
    .run()

  return c.json({ ok: true, items: await allManual(db) })
})

rssFeeds.patch('/manual/:id', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can edit news.' }, 403)

  const id = c.req.param('id')
  const db = c.get('db')
  const existing = await db.prepare(`SELECT * FROM manual_news WHERE id = ?`).bind(id).first<ManualRow>()
  if (!existing) return c.json({ error: 'not_found', message: 'That post no longer exists.' }, 404)

  const body = await c.req.json().catch(() => ({}))
  const title = body.title === undefined ? existing.title : cleanText(body.title, 160)
  if (!title) return c.json({ error: 'bad_request', message: 'Give the post a title.' }, 400)

  await db
    .prepare(
      `UPDATE manual_news SET title = ?, url = ?, description = ?, category = ?, source_name = ?,
         published_at = ?, thumbnail_url = ?, is_featured = ?, expiry_at = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      title,
      body.url === undefined ? existing.url : webUrl(body.url),
      body.description === undefined ? existing.description : cleanText(body.description, 800),
      body.category === undefined ? existing.category : cleanCategory(body.category),
      body.sourceName === undefined ? existing.source_name : cleanText(body.sourceName, 120),
      body.publishedAt === undefined ? existing.published_at : secondsFrom(body.publishedAt),
      body.thumbnailUrl === undefined ? existing.thumbnail_url : webUrl(body.thumbnailUrl),
      body.featured === undefined ? existing.is_featured : body.featured ? 1 : 0,
      body.expiryAt === undefined ? existing.expiry_at : secondsFrom(body.expiryAt),
      now(),
      id,
    )
    .run()

  return c.json({ ok: true, items: await allManual(db) })
})

rssFeeds.delete('/manual/:id', async (c) => {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can delete news.' }, 403)

  const db = c.get('db')
  await db.prepare(`DELETE FROM manual_news WHERE id = ?`).bind(c.req.param('id')).run()
  return c.json({ ok: true, items: await allManual(db) })
})
