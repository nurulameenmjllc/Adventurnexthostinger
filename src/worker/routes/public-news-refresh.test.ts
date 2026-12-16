import { DatabaseSync } from 'node:sqlite'

import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext, Env } from '../env'
import { sqliteD1 } from '../test-d1'
import { publicRoutes } from './public'

/**
 * The cron trigger cannot be attached on this host, so the news request itself
 * is what refreshes stale feeds. This checks that path end to end: a public read
 * with no admin session and no admin "Refresh" click fills the article table.
 */

const FEED_URL = 'https://blog.example/feed.xml'
const STORY_URL = 'https://blog.example/wadi-story'

const FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>UAE Trails Blog</title>
  <link>https://blog.example/</link>
  <item>
    <title>Wadi Shawka is open again</title>
    <link>${STORY_URL}</link>
    <guid>story-1</guid>
    <pubDate>Wed, 26 Nov 2026 05:00:00 GMT</pubDate>
    <description><![CDATA[<p>The lower pools have water.</p>]]></description>
  </item>
</channel></rss>`

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('GET /api/public/news', () => {
  it('sweeps stale feeds when the news is read, without an admin refresh', async () => {
    const sqlite = new DatabaseSync(':memory:')
    const db = sqliteD1(sqlite)
    await ensureSchema(db)
    const now = Math.floor(Date.now() / 1000)
    const seed = sqlite.prepare(
      `INSERT INTO rss_feeds (id, url, category, is_active, created_at, updated_at)
       VALUES ('feed-1', ?, 'hiking', 1, ?, ?)`,
    ) as unknown as { run(...values: unknown[]): unknown }
    seed.run(FEED_URL, now, now)

    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input) === FEED_URL
        ? new Response(FEED_XML, { headers: { 'content-type': 'application/xml' } })
        : new Response('<meta property="og:image" content="https://cdn.example/hero.jpg">', {
            headers: { 'content-type': 'text/html' },
          }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const app = new Hono<AppContext>()
    app.route('/api/public', publicRoutes)

    const background: Promise<unknown>[] = []
    const res = await app.request('/api/public/news', {}, { DB: db } as unknown as Env, {
      waitUntil: (promise: Promise<unknown>) => {
        background.push(promise)
      },
      passThroughOnException: () => {},
    } as unknown as ExecutionContext)

    expect(res.status).toBe(200)
    await Promise.all(background)

    expect(fetchMock).toHaveBeenCalledWith(FEED_URL, expect.anything())
    const rows = sqlite.prepare('SELECT feed_id, title FROM rss_articles').all() as {
      feed_id: string
      title: string
    }[]
    expect(rows).toEqual([{ feed_id: 'feed-1', title: 'Wadi Shawka is open again' }])
  })
})
