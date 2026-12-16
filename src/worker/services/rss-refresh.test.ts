import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import { maybeRefreshDueFeeds } from './rss.service'

const INTERVAL = 20 * 60_000
const nowSeconds = () => Math.floor(Date.now() / 1000)
const run = (db: DatabaseSync, sql: string, ...binds: unknown[]) =>
  (db.prepare(sql) as unknown as { run(...values: unknown[]): unknown }).run(...binds)

function seedFeed(
  db: DatabaseSync,
  id: string,
  url: string,
  category: string,
  active = 1,
): void {
  const t = nowSeconds()
  run(
    db,
    `INSERT INTO rss_feeds (id, url, category, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    id,
    url,
    category,
    active,
    t,
    t,
  )
}

function seedStatus(db: DatabaseSync, feedId: string, fetchedAt: number, successAt: number): void {
  run(
    db,
    `INSERT INTO rss_feed_status (feed_id, last_fetched_at, last_success_at, error_count)
     VALUES (?, ?, ?, 0)`,
    feedId,
    fetchedAt,
    successAt,
  )
}

// A feed with one usable article, so a sync that fetches it counts as successful.
const stubFeed = () =>
  new Response(
    '<?xml version="1.0"?><rss><channel><title>Stub</title>' +
      '<item><title>Stub story</title><link>https://stub.example/story</link><guid>stub-1</guid>' +
      '<pubDate>Wed, 25 Nov 2026 06:00:00 GMT</pubDate>' +
      '<enclosure url="https://cdn.example/story.jpg" type="image/jpeg"/></item></channel></rss>',
    { headers: { 'content-type': 'application/xml' } },
  )

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('traffic-driven feed refresh', () => {
  it('refreshes only feeds whose last successful sync is outside the window', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-25T12:00:00Z'))

    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    const now = nowSeconds()

    seedFeed(db, 'due', 'https://due.example/feed.xml', 'weather')
    seedFeed(db, 'never', 'https://never.example/feed.xml', 'hiking')
    seedFeed(db, 'fresh', 'https://fresh.example/feed.xml', 'hiking')
    seedFeed(db, 'failing', 'https://failing.example/feed.xml', 'hiking')
    seedFeed(db, 'inactive', 'https://inactive.example/feed.xml', 'hiking', 0)

    seedStatus(db, 'due', now - 21 * 60, now - 21 * 60)
    seedStatus(db, 'fresh', now - 2 * 60, now - 2 * 60)
    // Its last success is long past the window, but it was attempted two minutes
    // ago: the retry floor keeps traffic from hammering a failing publisher.
    seedStatus(db, 'failing', now - 2 * 60, now - 60 * 60)
    seedStatus(db, 'inactive', now - 60 * 60, now - 60 * 60)

    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        calls.push(String(url))
        return stubFeed()
      }),
    )

    const d1 = sqliteD1(db)
    await maybeRefreshDueFeeds(d1, INTERVAL)

    expect(new Set(calls)).toEqual(new Set(['https://due.example/feed.xml', 'https://never.example/feed.xml']))
    expect(calls).not.toContain('https://fresh.example/feed.xml')
    expect(calls).not.toContain('https://failing.example/feed.xml')
    expect(calls).not.toContain('https://inactive.example/feed.xml')

    const dueStatus = await d1
      .prepare('SELECT last_fetched_at, last_success_at FROM rss_feed_status WHERE feed_id = ?')
      .bind('due')
      .first<{ last_fetched_at: number; last_success_at: number }>()
    expect(dueStatus?.last_fetched_at).toBeGreaterThanOrEqual(now)
    expect(dueStatus?.last_success_at).toBeGreaterThanOrEqual(now)
  })

  it('waits for the success window, then sweeps again on the next traffic', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-25T12:00:00Z'))

    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    seedFeed(db, 'hourly', 'https://hourly.example/feed.xml', 'hiking')
    seedStatus(db, 'hourly', nowSeconds() - 21 * 60, nowSeconds() - 21 * 60)

    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        calls.push(String(url))
        return stubFeed()
      }),
    )

    const d1 = sqliteD1(db)
    await maybeRefreshDueFeeds(d1, INTERVAL)
    expect(calls).toHaveLength(1)

    // The success just recorded is inside the window, so traffic does nothing.
    calls.length = 0
    await vi.advanceTimersByTimeAsync(6 * 60_000)
    await maybeRefreshDueFeeds(d1, INTERVAL)
    expect(calls).toHaveLength(0)

    // Past the window again, the same traffic refreshes it without any cron.
    calls.length = 0
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    await maybeRefreshDueFeeds(d1, INTERVAL)
    expect(calls).toEqual(['https://hourly.example/feed.xml'])
  })

  it('does not fetch the same feed twice when two isolates sweep at once', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-25T12:00:00Z'))

    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    seedFeed(db, 'shared', 'https://shared.example/feed.xml', 'general')

    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        calls.push(String(url))
        return stubFeed()
      }),
    )

    // Separate wrappers stand in for separate isolates: the in-isolate promise
    // guard cannot see the other run, so only the claim on the status row can.
    const first = sqliteD1(db)
    const second = sqliteD1(db)
    await Promise.all([maybeRefreshDueFeeds(first, INTERVAL), maybeRefreshDueFeeds(second, INTERVAL)])

    expect(calls.filter((url) => url === 'https://shared.example/feed.xml')).toHaveLength(1)
  })

  it('stops retrying a feed that answered with no items', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-25T12:00:00Z'))

    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    seedFeed(db, 'empty', 'https://empty.example/feed.xml', 'hiking')

    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        calls.push(String(url))
        return new Response('<?xml version="1.0"?><rss version="2.0"><channel/></rss>', {
          headers: { 'content-type': 'application/xml' },
        })
      }),
    )

    const d1 = sqliteD1(db)
    await maybeRefreshDueFeeds(d1, INTERVAL)
    expect(calls).toHaveLength(1)

    // Five minutes is the retry floor for a failed sync. A healthy empty feed was
    // synced successfully, so the next traffic must leave it alone.
    calls.length = 0
    await vi.advanceTimersByTimeAsync(6 * 60_000)
    await maybeRefreshDueFeeds(d1, INTERVAL)
    expect(calls).toHaveLength(0)

    const status = await d1
      .prepare('SELECT last_success_at, error_count, offered_count FROM rss_feed_status WHERE feed_id = ?')
      .bind('empty')
      .first<{ last_success_at: number; error_count: number; offered_count: number }>()
    expect(status?.last_success_at).toBeGreaterThan(0)
    expect(status?.error_count).toBe(0)
    expect(status?.offered_count).toBe(0)
  })

  it('prunes stored articles past the retention window', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-25T12:00:00Z'))

    const db = new DatabaseSync(':memory:')
    await ensureSchema(sqliteD1(db))
    // Inactive, so the sweep has nothing to fetch and only housekeeping runs.
    seedFeed(db, 'quiet', 'https://quiet.example/feed.xml', 'hiking', 0)

    const day = 24 * 60 * 60
    const now = nowSeconds()
    const addArticle = (id: string, published: number) =>
      run(
        db,
        `INSERT INTO rss_articles (id, feed_id, title, url, guid, published_at, category, fetched_at)
         VALUES (?, 'quiet', ?, ?, ?, ?, 'hiking', ?)`,
        id,
        `Story ${id}`,
        `https://quiet.example/${id}`,
        id,
        published,
        published,
      )
    addArticle('archive', now - 120 * day)
    addArticle('recent', now - 3 * day)

    const calls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        calls.push(String(url))
        return stubFeed()
      }),
    )

    await maybeRefreshDueFeeds(sqliteD1(db), INTERVAL)

    expect(calls).toHaveLength(0)
    const ids = (db.prepare('SELECT id FROM rss_articles ORDER BY id').all() as { id: string }[]).map((row) => row.id)
    expect(ids).toEqual(['recent'])
  })
})
