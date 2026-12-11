import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import {
  ARTICLE_RETENTION_DAYS,
  FILTER_REVIEW_LIMIT,
  extractOgImage,
  fetchAndParseFeed,
  fetchOgImage,
  filterVerdict,
  parseFeed,
  parseKeywords,
  pruneOldArticles,
  safePageUrl,
} from './rss.service'

/**
 * The feed image is best-effort. These tests pin the bounded fallback: social
 * meta tags are preferred in a fixed order, publisher pages are capped, and a
 * blocked or slow page leaves the article stored without an image.
 */

const FEED_URL = 'https://blog.example/feed.xml'
const STORY_URL = 'https://blog.example/story'

const feedWith = (items: string) =>
  `<?xml version="1.0"?><rss><channel><title>UAE Blog</title>${items}</channel></rss>`

const item = (title: string, url: string, guid = url) =>
  `<item><title>${title}</title><link>${url}</link><guid>${guid}</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate><description>No image in the feed</description></item>`

/** An item whose body carries HTML, the way content:encoded and description do. */
const itemWithHtml = (html: string) =>
  `<item><title>Lazy story</title><link>${STORY_URL}</link><guid>lazy-story</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate><description><![CDATA[${html}]]></description></item>`

type Existing = { id: string; thumbnail_url: string | null; image_checked_at: number | null; source_name: string | null }

function fakeDb(existing: Existing | null = null, insertChanges = 1) {
  const inserted: unknown[][] = []
  const updates: { sql: string; binds: unknown[] }[] = []
  const lookups: { sql: string; binds: unknown[] }[] = []
  const db = {
    prepare(sql: string) {
      let binds: unknown[] = []
      const statement = {
        bind(...values: unknown[]) {
          binds = values
          return statement
        },
        async run() {
          if (sql.includes('INTO rss_articles')) inserted.push([...binds])
          if (sql.includes('UPDATE rss_articles')) updates.push({ sql, binds: [...binds] })
          return { meta: { changes: sql.includes('INTO rss_articles') ? insertChanges : 1 } }
        },
        async all() {
          // The batch existence lookup is the only reader that carries its link
          // lists through json_each; the duplicate-title window query is the
          // other, and sees nothing stored here.
          if (!sql.includes('json_each')) return { results: [] }
          lookups.push({ sql, binds: [...binds] })
          return { results: existing ? [{ url: STORY_URL, guid: STORY_URL, ...existing }] : [] }
        },
      }
      return statement
    },
  }
  return { db: db as unknown as D1Database, inserted, updates, lookups }
}

function feedFetch(pageHtml = '<meta property="og:image" content="https://cdn.example/hero.jpg">') {
  return vi.fn(async (url: RequestInfo | URL) => {
    if (String(url) === FEED_URL) {
      return new Response(feedWith(item('A story', STORY_URL)), { headers: { 'content-type': 'application/xml' } })
    }
    return new Response(`<html><head>${pageHtml}</head></html>`, { headers: { 'content-type': 'text/html' } })
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('extractOgImage', () => {
  it('prefers the secure og:image and resolves a relative URL', () => {
    const html = `
      <meta property="og:image" content="/fallback.jpg">
      <meta property="og:image:secure_url" content="https://cdn.example/secure.jpg">
      <meta name="twitter:image" content="https://cdn.example/twitter.jpg">
    `
    expect(extractOgImage(html, STORY_URL)).toBe('https://cdn.example/secure.jpg')
  })

  it('falls back to twitter:image and image_src, decoding entities', () => {
    expect(extractOgImage('<meta name="twitter:image" content="https://cdn.example/twitter.jpg">', STORY_URL)).toBe(
      'https://cdn.example/twitter.jpg',
    )
    expect(extractOgImage('<link rel="image_src" href="https://cdn.example/legacy.jpg?a=1&amp;b=2">', STORY_URL)).toBe(
      'https://cdn.example/legacy.jpg?a=1&b=2',
    )
  })

  it('reads meta attribute names exactly, so data-* copies do not win', () => {
    const html = `
      <meta data-name="og:image" content="https://cdn.example/decoy.jpg">
      <meta property="og:image" content="https://cdn.example/real.jpg">
    `
    expect(extractOgImage(html, STORY_URL)).toBe('https://cdn.example/real.jpg')
  })

  it('rejects data URLs and private hosts', () => {
    expect(extractOgImage('<meta property="og:image" content="data:image/png;base64,abc">', STORY_URL)).toBeNull()
    expect(extractOgImage('<meta property="og:image" content="http://127.0.0.1/hero.jpg">', STORY_URL)).toBeNull()
    expect(extractOgImage('<meta property="og:image" content="http://localhost/hero.jpg">', STORY_URL)).toBeNull()
  })

  it('reads the older og:image:url and twitter:image:src spellings', () => {
    // Both are still emitted by older CMS themes, so they stay in the fallback
    // order rather than being dropped as unknown tags.
    expect(extractOgImage('<meta property="og:image:url" content="https://cdn.example/og.jpg">', STORY_URL)).toBe(
      'https://cdn.example/og.jpg',
    )
    expect(extractOgImage('<meta name="twitter:image:src" content="https://cdn.example/tw.jpg">', STORY_URL)).toBe(
      'https://cdn.example/tw.jpg',
    )
  })
})

describe('safePageUrl', () => {
  // Article links come from feed data, so a feed must not be able to aim the
  // Worker at the host's own network. One row per range the check covers.
  const refused: [string, string][] = [
    ['http://localhost/hero.jpg', 'loopback name'],
    ['http://media.localhost/hero.jpg', 'loopback subdomain'],
    ['http://printer.local/hero.jpg', 'mDNS name'],
    ['http://[::1]/hero.jpg', 'IPv6 loopback'],
    ['http://[fc00::1]/hero.jpg', 'IPv6 unique-local'],
    ['http://[fd12:3456::1]/hero.jpg', 'IPv6 unique-local'],
    ['http://[fe80::1]/hero.jpg', 'IPv6 link-local'],
    ['http://0.0.0.0/hero.jpg', 'unspecified address'],
    ['http://10.1.2.3/hero.jpg', 'private class A'],
    ['http://10.255.255.255/hero.jpg', 'private class A, last address'],
    ['http://127.0.0.1/hero.jpg', 'loopback'],
    ['http://127.0.0.2/hero.jpg', 'loopback, second address'],
    ['http://169.254.0.1/hero.jpg', 'link-local, first address'],
    ['http://169.254.169.254/latest/meta-data.jpg', 'link-local metadata'],
    ['http://172.16.0.1/hero.jpg', 'private class B, first address'],
    ['http://172.31.255.254/hero.jpg', 'private class B, last address'],
    ['http://192.168.0.1/hero.jpg', 'private class C'],
    ['http://192.168.255.255/hero.jpg', 'private class C, last address'],
    ['http://100.64.0.1/hero.jpg', 'carrier-grade NAT, first address'],
    ['http://100.127.255.254/hero.jpg', 'carrier-grade NAT, last address'],
    // The URL parser normalises a mapped address to ::ffff:7f00:1, which reads as
    // IPv6 unless it is unpacked; it reaches the same loopback interface.
    ['http://[::ffff:127.0.0.1]/hero.jpg', 'IPv4-mapped loopback'],
    ['http://[::ffff:10.0.0.1]/hero.jpg', 'IPv4-mapped private class A'],
    ['http://[0:0:0:0:0:ffff:c0a8:0101]/hero.jpg', 'IPv4-mapped private class C, expanded'],
    ['ftp://cdn.example/hero.jpg', 'wrong scheme'],
    ['data:image/png;base64,abc', 'data URL'],
    ['file:///etc/passwd', 'local file'],
    ['http://user:pass@cdn.example/hero.jpg', 'embedded credentials'],
    ['https://user@cdn.example/hero.jpg', 'username with no password'],
    ['http://:secret@cdn.example/hero.jpg', 'password with no username'],
    ['/hero.jpg', 'relative URL with no base'],
  ]

  it.each(refused)('refuses %s (%s)', (raw) => {
    expect(safePageUrl(raw)).toBeNull()
  })

  // The neighbours of each blocked range are public addresses and must pass, so
  // the table cannot be satisfied by refusing everything.
  const allowed: [string, string][] = [
    ['https://cdn.example/hero.jpg', 'https://cdn.example/hero.jpg'],
    ['http://11.0.0.1/hero.jpg', 'http://11.0.0.1/hero.jpg'],
    ['http://172.32.0.1/hero.jpg', 'http://172.32.0.1/hero.jpg'],
    ['http://192.169.0.1/hero.jpg', 'http://192.169.0.1/hero.jpg'],
    ['http://100.63.255.254/hero.jpg', 'http://100.63.255.254/hero.jpg'],
    ['http://100.128.0.1/hero.jpg', 'http://100.128.0.1/hero.jpg'],
    ['http://[2001:db8::1]/hero.jpg', 'http://[2001:db8::1]/hero.jpg'],
    // A mapped public address is not refused just for being IPv6.
    ['http://[::ffff:8.8.8.8]/hero.jpg', 'http://[::ffff:808:808]/hero.jpg'],
  ]

  it.each(allowed)('allows %s', (raw, expected) => {
    expect(safePageUrl(raw)?.toString()).toBe(expected)
  })

  it('resolves a relative URL against the article page', () => {
    expect(safePageUrl('/hero.jpg', STORY_URL)?.toString()).toBe('https://blog.example/hero.jpg')
    // The base can never make a private target public.
    expect(safePageUrl('/hero.jpg', 'http://10.0.0.5/story')).toBeNull()
  })
})

describe('parseFeed image attributes', () => {
  const thumbnailOf = (html: string) =>
    parseFeed(feedWith(itemWithHtml(html))).articles[0]?.thumbnailUrl ?? null

  it('uses the lazy URL when src is only a data: placeholder', () => {
    const html =
      '<p><img class="lazyload" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-src="https://cdn.example/lazy.jpg" alt=""></p>'
    expect(thumbnailOf(html)).toBe('https://cdn.example/lazy.jpg')
  })

  it('reads data-src and data-lazy-src as their own attributes, never as src', () => {
    expect(thumbnailOf('<img data-src="https://cdn.example/only-data.jpg">')).toBe('https://cdn.example/only-data.jpg')
    expect(thumbnailOf('<img data-lazy-src="https://cdn.example/only-lazy.jpg">')).toBe(
      'https://cdn.example/only-lazy.jpg',
    )
  })

  it('returns nothing when the only value is a placeholder', () => {
    expect(thumbnailOf('<img src="data:image/png;base64,iVBORw0KGgo=">')).toBeNull()
  })

  // Media tags are item children in real feeds, not part of the description HTML.
  it('reads media and enclosure attributes, and only image enclosures', () => {
    const thumbnailOfItem = (tags: string) => {
      const itemXml =
        `<item><title>Media story</title><link>${STORY_URL}</link><guid>media-story</guid>` +
        `<pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate><description>No image here</description>${tags}</item>`
      return parseFeed(feedWith(itemXml)).articles[0]?.thumbnailUrl ?? null
    }

    expect(thumbnailOfItem('<media:content url="https://cdn.example/media.jpg"/>')).toBe('https://cdn.example/media.jpg')
    expect(thumbnailOfItem('<enclosure url="https://cdn.example/audio.mp3" type="audio/mpeg"/>')).toBeNull()
    expect(thumbnailOfItem('<media:content data-url="https://cdn.example/decoy.jpg"/>')).toBeNull()
  })
})

describe('parseFeed document kinds', () => {
  it('reads an RSS 1.0 (RDF) feed, whose items sit next to the channel', () => {
    const rdf = `<?xml version="1.0"?>
      <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <channel rdf:about="https://blog.example/"><title>UAE Blog</title><link>https://blog.example/</link></channel>
        <item rdf:about="${STORY_URL}">
          <title>RDF story</title><link>${STORY_URL}</link><dc:date>2026-11-25T08:00:00Z</dc:date>
        </item>
      </rdf:RDF>`

    const parsed = parseFeed(rdf)

    expect(parsed.feedFound).toBe(true)
    expect(parsed.sourceName).toBe('UAE Blog')
    expect(parsed.articles).toEqual([
      {
        title: 'RDF story',
        description: null,
        url: STORY_URL,
        guid: STORY_URL,
        publishedAt: Date.parse('2026-11-25T08:00:00Z') / 1000,
        thumbnailUrl: null,
        sourceName: null,
      },
    ])
  })
})

describe('parseFeed link', () => {
  it('ignores a data-href copy of the Atom link', () => {
    const atom = `<?xml version="1.0"?><feed><title>UAE Blog</title><entry>
      <title>Atom story</title>
      <link data-href="https://cdn.example/decoy" href="${STORY_URL}"/>
      <id>atom-1</id><updated>2026-11-25T08:00:00Z</updated>
    </entry></feed>`

    expect(parseFeed(atom).articles[0]?.url).toBe(STORY_URL)
  })

  it('skips an Atom rel="self" link and keeps the alternate', () => {
    const atom = `<?xml version="1.0"?><feed><title>UAE Blog</title>
      <link rel="self" href="${FEED_URL}"/>
      <entry>
        <title>Atom story</title>
        <link rel="self" href="${FEED_URL}"/>
        <link rel="alternate" href="${STORY_URL}"/>
        <id>atom-1</id><updated>2026-11-25T08:00:00Z</updated>
      </entry>
      <entry>
        <title>Feed link only</title>
        <link rel="self" href="${FEED_URL}"/>
        <id>atom-2</id><updated>2026-11-25T08:00:00Z</updated>
      </entry>
    </feed>`

    const parsed = parseFeed(atom)

    // An entry that names only the feed's own address is as linkless as an RSS
    // item without a <link>, so it is dropped rather than stored as the feed URL.
    expect(parsed.articles.map((article) => article.title)).toEqual(['Atom story'])
    expect(parsed.articles[0].url).toBe(STORY_URL)
    expect(parsed.itemCount).toBe(2)
  })

  it('drops an item whose only link is the feed itself', () => {
    const xml = feedWith(
      `<item><title>Linkless</title><guid>g1</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate></item>` +
        `<item><title>Points at the feed</title><link>${FEED_URL}</link><guid>g2</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate></item>` +
        `<item><title>Fragment only</title><link>#top</link><guid>g3</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate></item>` +
        item('Linked', STORY_URL, 'g4'),
    )

    const parsed = parseFeed(xml, FEED_URL)

    expect(parsed.articles.map((article) => article.title)).toEqual(['Linked'])
    expect(parsed.articles.map((article) => article.url)).not.toContain(FEED_URL)
    // They arrived, they just could not be used; the caller reports that apart
    // from a feed that is simply empty.
    expect(parsed.itemCount).toBe(4)
  })

  it('resolves a relative article link against the feed URL', () => {
    const xml = feedWith(
      `<item><title>Root relative</title><link>/stories/root</link><guid>r1</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate></item>` +
        `<item><title>Path relative</title><link>stories/path</link><guid>r2</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate></item>` +
        `<item><title>Protocol relative</title><link>//cdn.example/story</link><guid>r3</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate></item>`,
    )

    const parsed = parseFeed(xml, 'https://blog.example/feeds/hiking.xml')

    // Root-relative lands on the publisher's host, path-relative on the feed's
    // directory, and a protocol-relative link keeps its own host.
    expect(parsed.articles.map((article) => article.url)).toEqual([
      'https://blog.example/stories/root',
      'https://blog.example/feeds/stories/path',
      'https://cdn.example/story',
    ])
  })

  it('drops a relative link when the feed address is unknown', () => {
    const parsed = parseFeed(
      feedWith(
        `<item><title>Relative</title><link>/stories/relative</link><guid>g1</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate></item>`,
      ),
    )

    // Without a base this app's own origin would be the resolution target, which
    // is exactly the wrong article.
    expect(parsed.articles).toEqual([])
    expect(parsed.itemCount).toBe(1)
  })
})

describe('parseFeed article cap', () => {
  it('keeps the first 40 items of a payload and still counts them all', () => {
    const items = Array.from({ length: 45 }, (_, index) =>
      item(`Story ${index}`, `https://blog.example/story-${index}`, `story-${index}`),
    ).join('')

    const parsed = parseFeed(feedWith(items))

    // One feed can carry thousands of items; the cap bounds what one refresh
    // writes, and itemCount still reports what arrived so the admin panel shows
    // the difference.
    expect(parsed.articles).toHaveLength(40)
    expect(parsed.articles[0].title).toBe('Story 0')
    expect(parsed.articles[39].title).toBe('Story 39')
    expect(parsed.itemCount).toBe(45)
  })

  it('does not let unusable items use up the cap', () => {
    const undated = Array.from(
      { length: 10 },
      (_, index) =>
        `<item><title>Undated ${index}</title><link>https://blog.example/undated-${index}</link><guid>u${index}</guid></item>`,
    ).join('')
    const dated = Array.from({ length: 45 }, (_, index) =>
      item(`Story ${index}`, `https://blog.example/story-${index}`, `story-${index}`),
    ).join('')

    const parsed = parseFeed(feedWith(undated + dated))

    // The ten undated items must not consume ten of the forty slots: before the
    // cap moved after the date filter, this payload returned thirty articles.
    expect(parsed.skippedForDate).toBe(10)
    expect(parsed.articles).toHaveLength(40)
    expect(parsed.articles[0].title).toBe('Story 0')
    expect(parsed.articles[39].title).toBe('Story 39')
    expect(parsed.itemCount).toBe(55)
  })
})

describe('fetchOgImage', () => {
  it('returns the page image and upgrades an http image to https', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<meta property="og:image" content="http://cdn.example/hero.jpg">', { headers: { 'content-type': 'text/html' } })),
    )
    await expect(fetchOgImage(STORY_URL)).resolves.toBe('https://cdn.example/hero.jpg')
  })

  it('returns null instead of throwing when the page times out', async () => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        })
      }),
    )
    const pending = fetchOgImage(STORY_URL)
    await vi.advanceTimersByTimeAsync(2_600)
    await expect(pending).resolves.toBeNull()
  })
})

describe('fetchAndParseFeed image fallback', () => {
  it('uses og:image when the feed item has no thumbnail', async () => {
    const fetchMock = feedFetch()
    vi.stubGlobal('fetch', fetchMock)
    const { db, inserted } = fakeDb()

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result).toMatchObject({ success: true, articleCount: 1 })
    expect(inserted).toHaveLength(1)
    // The insert binds thumbnail_url and image_checked_at before fetched_at.
    expect(inserted[0][9]).toBe('https://cdn.example/hero.jpg')
    expect(inserted[0][10]).toEqual(expect.any(Number))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not look up a page that already has a recent image check', async () => {
    const fetchMock = feedFetch()
    vi.stubGlobal('fetch', fetchMock)
    const checkedAt = Math.floor(Date.now() / 1000)
    const { db, updates } = fakeDb({ id: 'existing', thumbnail_url: null, image_checked_at: checkedAt, source_name: 'UAE Blog' })

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(updates).toHaveLength(0)
  })

  it('backfills an older article after new items and records the attempt even on failure', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) === FEED_URL) {
        return new Response(feedWith(item('Old story', STORY_URL)), { headers: { 'content-type': 'application/xml' } })
      }
      throw new Error('publisher blocked the request')
    })
    vi.stubGlobal('fetch', fetchMock)
    const { db, updates } = fakeDb({ id: 'existing', thumbnail_url: null, image_checked_at: null, source_name: 'UAE Blog' })

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result.success).toBe(true)
    expect(updates).toHaveLength(1)
    expect(updates[0].binds[0]).toBeNull()
    expect(updates[0].binds[1]).toEqual(expect.any(Number))
  })

  it('caps publisher lookups per feed at four', async () => {
    const items = Array.from({ length: 8 }, (_, index) =>
      item(`Story ${index}`, `https://blog.example/story-${index}`, `story-${index}`),
    ).join('')
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) === FEED_URL) {
        return new Response(feedWith(items), { headers: { 'content-type': 'application/xml' } })
      }
      return new Response('<meta property="og:image" content="https://cdn.example/hero.jpg">')
    })
    vi.stubGlobal('fetch', fetchMock)
    const { db } = fakeDb()

    await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    const pageCalls = fetchMock.mock.calls.filter(([url]) => String(url) !== FEED_URL)
    expect(pageCalls).toHaveLength(4)
  })
})

describe('parseFeed source labels', () => {
  it('keeps the outlet and drops the MSN mirror suffix', () => {
    const xml = feedWith(
      `<item><title>A story - Khaleej Times</title><link>${STORY_URL}</link><guid>g1</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate><source url="https://www.khaleejtimes.com">Khaleej Times on MSN</source></item>`,
    )

    const [article] = parseFeed(xml).articles
    expect(article.sourceName).toBe('Khaleej Times')
    expect(article.title).toBe('A story')
  })

  it('labels a bucket-hosted mirror as MSN', () => {
    const xml = feedWith(
      `<item><title>Clip</title><link>${STORY_URL}</link><guid>g2</guid><pubDate>Wed, 25 Nov 2026 08:00:00 GMT</pubDate><News:Source>Amazon S3 on MSN</News:Source></item>`,
    )

    expect(parseFeed(xml).articles[0].sourceName).toBe('MSN')
  })

  it('drops items whose date is missing or unreadable', () => {
    const xml = feedWith(
      `<item><title>Undated</title><link>https://blog.example/undated</link><guid>g1</guid></item>` +
        `<item><title>Bad date</title><link>https://blog.example/bad-date</link><guid>g2</guid><pubDate>last Tuesday</pubDate></item>` +
        item('Dated', STORY_URL, 'g3'),
    )

    const parsed = parseFeed(xml)
    expect(parsed.articles.map((article) => article.title)).toEqual(['Dated'])
    // Both drops are reported, so a publisher that stops sending dates shows up
    // as shrinking coverage in the admin panel.
    expect(parsed.skippedForDate).toBe(2)
  })
})

/** A feed where every item is an MSN mirror of a video hosted on a bucket. */
const mirroredItem = (title: string, url: string, date: string) =>
  `<item><title>${title}</title><link>${url}</link><guid>${url}</guid><pubDate>${date}</pubDate><News:Source>Amazon S3 on MSN</News:Source><description>Clip</description></item>`

const MSN_OLDER = 'https://www.msn.com/en-us/news/other/nine-uae-and-oman-hiking-trails-to-explore-this-winter/vi-AA2ibvHh'
const MSN_NEWER = 'https://www.msn.com/en-us/news/other/explore-nine-hiking-trails-in-the-uae-and-oman-this-winter/vi-AA2ibMgH'
const MSN_OLDER_TITLE = 'Nine UAE and Oman hiking trails to explore this winter'
const MSN_NEWER_TITLE = 'Explore nine hiking trails in the UAE and Oman this winter'

async function newsDb() {
  const sqlite = new DatabaseSync(':memory:')
  const db = sqliteD1(sqlite)
  await ensureSchema(db)
  const now = Math.floor(Date.now() / 1000)
  const insert = sqlite.prepare(
    'INSERT INTO rss_feeds (id, url, category, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
  ) as unknown as { run(...values: unknown[]): unknown }
  insert.run('feed-1', FEED_URL, 'hiking', now, now)
  return { sqlite, db }
}

function seedArticle(
  sqlite: DatabaseSync,
  row: { id: string; title: string; url: string; published: number; source: string | null },
) {
  const insert = sqlite.prepare(
    `INSERT INTO rss_articles
       (id, feed_id, title, description, url, guid, published_at, category, source_name, thumbnail_url, image_checked_at, fetched_at)
     VALUES (?, 'feed-1', ?, NULL, ?, ?, ?, 'hiking', ?, NULL, NULL, ?)`,
  ) as unknown as { run(...values: unknown[]): unknown }
  insert.run(row.id, row.title, row.url, row.url, row.published, row.source, row.published)
}

function serveFeed(xml: string) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      String(url) === FEED_URL
        ? new Response(xml, { headers: { 'content-type': 'application/xml' } })
        : new Response('<meta property="og:image" content="https://cdn.example/hero.jpg">', {
            headers: { 'content-type': 'text/html' },
          }),
    ),
  )
}

describe('fetchAndParseFeed writes', () => {
  it('looks up the whole batch with one existence query', async () => {
    const items = [0, 1, 2]
      .map((index) => item(`Story ${index}`, `https://blog.example/story-${index}`, `story-${index}`))
      .join('')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) =>
        String(url) === FEED_URL
          ? new Response(feedWith(items), { headers: { 'content-type': 'application/xml' } })
          : new Response('<html><head></head></html>', { headers: { 'content-type': 'text/html' } }),
      ),
    )
    const { db, lookups } = fakeDb()

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result).toMatchObject({ success: true, articleCount: 3 })
    // One statement, however many items arrived, carrying every link as JSON.
    expect(lookups).toHaveLength(1)
    expect(JSON.parse(String(lookups[0].binds[1]))).toEqual([
      'https://blog.example/story-0',
      'https://blog.example/story-1',
      'https://blog.example/story-2',
    ])
  })

  it('counts only the inserts that the database accepted', async () => {
    vi.stubGlobal('fetch', feedFetch())
    // A unique link or guid already satisfied the insert, so it reports no rows.
    const { db, inserted } = fakeDb(null, 0)

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(inserted).toHaveLength(1)
    expect(result).toMatchObject({ success: true, articleCount: 0 })
  })
})

describe('article retention', () => {
  const day = 24 * 60 * 60
  const nowSeconds = () => Math.floor(Date.now() / 1000)

  it('drops stored articles older than the window and keeps the rest', async () => {
    const { sqlite, db } = await newsDb()
    const now = nowSeconds()
    seedArticle(sqlite, {
      id: 'archive',
      title: 'Archive',
      url: 'https://blog.example/archive',
      published: now - (ARTICLE_RETENTION_DAYS + 2) * day,
      source: null,
    })
    seedArticle(sqlite, {
      id: 'edge',
      title: 'Edge',
      url: 'https://blog.example/edge',
      published: now - (ARTICLE_RETENTION_DAYS - 1) * day,
      source: null,
    })
    seedArticle(sqlite, { id: 'recent', title: 'Recent', url: 'https://blog.example/recent', published: now - day, source: null })

    expect(await pruneOldArticles(db)).toBe(1)
    expect(sqlite.prepare('SELECT id FROM rss_articles ORDER BY id').all()).toEqual([{ id: 'edge' }, { id: 'recent' }])
  })

  it('takes an explicit window and reports zero when nothing is old', async () => {
    const { sqlite, db } = await newsDb()
    const now = nowSeconds()
    seedArticle(sqlite, { id: 'week', title: 'Week old', url: 'https://blog.example/week', published: now - 7 * day, source: null })

    expect(await pruneOldArticles(db, 30 * day * 1000)).toBe(0)
    expect(await pruneOldArticles(db, day * 1000)).toBe(1)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM rss_articles').get()).toEqual({ n: 0 })
  })

  it('never prunes admin posts', async () => {
    const { sqlite, db } = await newsDb()
    const now = nowSeconds()
    const old = now - 400 * day
    const insert = sqlite.prepare(
      `INSERT INTO manual_news (id, title, category, published_at, created_at, updated_at)
       VALUES (?, ?, 'hiking', ?, ?, ?)`,
    ) as unknown as { run(...values: unknown[]): unknown }
    insert.run('post', 'Manual post', old, old, old)
    seedArticle(sqlite, { id: 'archive', title: 'Archive', url: 'https://blog.example/archive', published: old, source: null })

    expect(await pruneOldArticles(db)).toBe(1)
    expect(sqlite.prepare('SELECT id FROM manual_news').all()).toEqual([{ id: 'post' }])
  })

  it('keeps only the newest articles of each feed', async () => {
    const { sqlite, db } = await newsDb()
    const now = nowSeconds()
    for (let index = 0; index < 3; index += 1) {
      seedArticle(sqlite, {
        id: `r${index}`,
        title: `Recent ${index}`,
        url: `https://blog.example/r${index}`,
        published: now - (index + 1) * day,
        source: null,
      })
    }
    // Ten rows inside the 90-day window but well past the duplicate window.
    for (let index = 0; index < 10; index += 1) {
      seedArticle(sqlite, {
        id: `a${index}`,
        title: `Archive ${index}`,
        url: `https://blog.example/a${index}`,
        published: now - (30 + index) * day,
        source: null,
      })
    }

    expect(await pruneOldArticles(db, 90 * day * 1000, 5)).toBe(8)

    const kept = (sqlite.prepare('SELECT id FROM rss_articles ORDER BY published_at DESC').all() as { id: string }[]).map(
      (row) => row.id,
    )
    expect(kept).toEqual(['r0', 'r1', 'r2', 'a0', 'a1'])
  })

  it('never prunes inside the duplicate window, even above the per-feed cap', async () => {
    const { sqlite, db } = await newsDb()
    const now = nowSeconds()
    for (let index = 0; index < 6; index += 1) {
      seedArticle(sqlite, {
        id: `d${index}`,
        title: `Day ${index}`,
        url: `https://blog.example/d${index}`,
        published: now - index * day,
        source: null,
      })
    }

    // All six are inside the two weeks the duplicate guard reads, so a cap of two
    // must not touch them.
    expect(await pruneOldArticles(db, 90 * day * 1000, 2)).toBe(0)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM rss_articles').get()).toEqual({ n: 6 })
  })

  it('still recognises a duplicate headline after pruning', async () => {
    const { sqlite, db } = await newsDb()
    const now = nowSeconds()
    const headline = 'UAE weather tomorrow: Rains expected in some areas'
    seedArticle(sqlite, {
      id: 'stored',
      title: headline,
      url: 'https://blog.example/rains',
      published: now - 3 * day,
      source: null,
    })
    // The stored row is inside the duplicate window, so a cap of one leaves it.
    expect(await pruneOldArticles(db, 90 * day * 1000, 1)).toBe(0)

    serveFeed(feedWith(item(headline, 'https://msn.example/rains-copy', 'copy')))
    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result.articleCount).toBe(0)
    expect(sqlite.prepare('SELECT id FROM rss_articles').all()).toEqual([{ id: 'stored' }])
  })

  it('reads one feed over the duplicate window through the feed index', async () => {
    const { sqlite } = await newsDb()

    const plan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id, title, published_at FROM rss_articles
         WHERE feed_id = ? AND published_at >= ?
         ORDER BY published_at DESC LIMIT 200`,
      )
      .all('feed-1', 0) as { detail: string }[]

    // Without the index this scan grows with every article the feed has ever
    // stored, which is what pushed the per-refresh read count up.
    expect(plan.map((row) => row.detail).join(' | ')).toContain('rss_articles_feed_published')
  })

  it('probes the existence check by link and guid instead of scanning the feed', async () => {
    const { sqlite } = await newsDb()

    const plan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT id FROM rss_articles WHERE feed_id = ? AND url IN (SELECT value FROM json_each(?))
         UNION
         SELECT id FROM rss_articles WHERE feed_id = ? AND guid IN (SELECT value FROM json_each(?))`,
      )
      .all('feed-1', '[]', 'feed-1', '[]') as { detail: string }[]

    const details = plan.map((row) => row.detail).join(' | ')
    expect(details).toContain('feed_id=? AND url=?')
    expect(details).toContain('feed_id=? AND guid=?')
  })

  it('stores only the items inside the retention window', async () => {
    const { sqlite, db } = await newsDb()
    const now = nowSeconds()
    const archiveDate = new Date((now - 200 * day) * 1000).toUTCString()
    const freshDate = new Date((now - day) * 1000).toUTCString()
    serveFeed(
      feedWith(
        `<item><title>Old archive</title><link>https://blog.example/old</link><guid>old</guid><pubDate>${archiveDate}</pubDate></item>` +
          `<item><title>This week</title><link>https://blog.example/new</link><guid>new</guid><pubDate>${freshDate}</pubDate></item>`,
      ),
    )

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result).toMatchObject({ success: true, articleCount: 1, itemsOffered: 2 })
    expect(sqlite.prepare('SELECT title FROM rss_articles').all()).toEqual([{ title: 'This week' }])
  })

  it('reports a feed that only carries archive items as a healthy sync with nothing new', async () => {
    const { sqlite, db } = await newsDb()
    const archiveDate = new Date((nowSeconds() - 200 * day) * 1000).toUTCString()
    serveFeed(
      feedWith(
        `<item><title>Old archive</title><link>https://blog.example/old</link><guid>old</guid><pubDate>${archiveDate}</pubDate></item>`,
      ),
    )

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    // Storing it would only be pruned again, and would stamp `last_new_at` on
    // every sweep for a feed that stopped publishing years ago.
    expect(result).toMatchObject({ success: true, articleCount: 0, itemsOffered: 1 })
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM rss_articles').get()).toEqual({ n: 0 })
    expect(
      sqlite
        .prepare('SELECT last_success_at IS NOT NULL AS ok, error_count, last_new_at FROM rss_feed_status WHERE feed_id = ?')
        .get('feed-1'),
    ).toEqual({ ok: 1, error_count: 0, last_new_at: null })
  })
})

describe('syndicated copies', () => {
  it('merges two stored copies of one story, keeping the fresher row', async () => {
    const { sqlite, db } = await newsDb()
    const now = Math.floor(Date.now() / 1000)
    seedArticle(sqlite, { id: 'older', title: MSN_OLDER_TITLE, url: MSN_OLDER, published: now - 3_600, source: 'Amazon S3 on MSN' })
    seedArticle(sqlite, { id: 'newer', title: MSN_NEWER_TITLE, url: MSN_NEWER, published: now - 1_800, source: 'Amazon S3 on MSN' })
    serveFeed(
      feedWith(
        mirroredItem(MSN_OLDER_TITLE, MSN_OLDER, 'Wed, 25 Nov 2026 06:00:00 GMT') +
          mirroredItem(MSN_NEWER_TITLE, MSN_NEWER, 'Wed, 25 Nov 2026 08:00:00 GMT'),
      ),
    )

    await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(sqlite.prepare('SELECT id, source_name FROM rss_articles').all()).toEqual([
      { id: 'newer', source_name: 'MSN' },
    ])
  })

  it('keeps different stories that open with the same words', async () => {
    const { sqlite, db } = await newsDb()
    const now = Math.floor(Date.now() / 1000)
    const rains = 'https://www.msn.com/en-ae/news/national/rains/ar-AA2i7CKw'
    const dip = 'https://www.msn.com/en-ae/news/national/dip/ar-AA2hVour'
    const rainsTitle = 'UAE weather tomorrow: Rains expected in some areas; Dubai temperatures to dip to 23ºC'
    const dipTitle = 'UAE weather tomorrow: Temperatures to dip to 18ºC in some areas; fair skies likely'
    seedArticle(sqlite, { id: 'rains', title: rainsTitle, url: rains, published: now - 3_600, source: 'Khaleej Times on MSN' })
    seedArticle(sqlite, { id: 'dip', title: dipTitle, url: dip, published: now - 1_800, source: 'Khaleej Times on MSN' })
    serveFeed(
      feedWith(
        mirroredItem(rainsTitle, rains, 'Wed, 25 Nov 2026 06:00:00 GMT') +
          mirroredItem(dipTitle, dip, 'Wed, 25 Nov 2026 08:00:00 GMT'),
      ),
    )

    await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(sqlite.prepare('SELECT id FROM rss_articles ORDER BY id').all()).toEqual([{ id: 'dip' }, { id: 'rains' }])
  })

  it('reports a payload with no usable articles as a failed sync', async () => {
    const { sqlite, db } = await newsDb()
    serveFeed(
      feedWith(
        `<item><title>Undated</title><link>https://blog.example/undated</link><guid>g1</guid></item>` +
          `<item><title>Bad date</title><link>https://blog.example/bad-date</link><guid>g2</guid><pubDate>soon</pubDate></item>`,
      ),
    )

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/none had a usable publication date/)
    expect(result.skippedForDate).toBe(2)
    expect(
      sqlite
        .prepare('SELECT last_success_at, error_count, skipped_count FROM rss_feed_status WHERE feed_id = ?')
        .get('feed-1'),
    ).toEqual({ last_success_at: null, error_count: 1, skipped_count: 2 })
  })

  it('treats a feed that legitimately has no items as a healthy sync', async () => {
    const { sqlite, db } = await newsDb()
    serveFeed(feedWith(''))

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result).toMatchObject({ success: true, articleCount: 0, skippedForDate: 0 })
    expect(
      sqlite
        .prepare('SELECT last_success_at IS NOT NULL AS ok, error_count FROM rss_feed_status WHERE feed_id = ?')
        .get('feed-1'),
    ).toEqual({ ok: 1, error_count: 0 })
  })

  it('treats a feed whose channel is present but empty as a healthy sync', async () => {
    const { sqlite, db } = await newsDb()
    // A generator that has nothing to publish often emits a self-closing channel,
    // which the XML parser reads as an empty string rather than a node.
    serveFeed('<?xml version="1.0"?><rss version="2.0"><channel/></rss>')

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result).toMatchObject({ success: true, articleCount: 0, skippedForDate: 0, itemsOffered: 0 })
    expect(
      sqlite
        .prepare(
          'SELECT last_success_at IS NOT NULL AS ok, error_count, offered_count FROM rss_feed_status WHERE feed_id = ?',
        )
        .get('feed-1'),
    ).toEqual({ ok: 1, error_count: 0, offered_count: 0 })
  })

  it('keeps failing a valid XML payload whose root is not a feed', async () => {
    const { sqlite, db } = await newsDb()
    serveFeed('<?xml version="1.0"?><error><message>Quota exceeded</message></error>')

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/no readable RSS or Atom document/)
    expect(
      sqlite
        .prepare('SELECT last_success_at, error_count FROM rss_feed_status WHERE feed_id = ?')
        .get('feed-1'),
    ).toEqual({ last_success_at: null, error_count: 1 })
  })

  it('still fails an unreadable payload that is not a feed at all', async () => {
    const { sqlite, db } = await newsDb()
    serveFeed('<!doctype html><html><body><h1>Service unavailable</h1></body></html>')

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/no readable RSS or Atom document/)
    expect(
      sqlite
        .prepare('SELECT last_success_at, error_count FROM rss_feed_status WHERE feed_id = ?')
        .get('feed-1'),
    ).toEqual({ last_success_at: null, error_count: 1 })
  })

  it('records the skipped-date count and clears it when the feed is healthy again', async () => {
    const { sqlite, db } = await newsDb()
    const status = () =>
      sqlite.prepare('SELECT skipped_count FROM rss_feed_status WHERE feed_id = ?').get('feed-1') as {
        skipped_count: number
      }

    serveFeed(
      feedWith(
        `<item><title>Undated</title><link>https://blog.example/undated</link><guid>g1</guid></item>` +
          item('Dated', STORY_URL, 'g2'),
      ),
    )
    const partial = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')
    expect(partial.success).toBe(true)
    expect(partial.skippedForDate).toBe(1)
    expect(status().skipped_count).toBe(1)

    serveFeed(feedWith(item('Dated', STORY_URL, 'g2')))
    const healthy = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')
    expect(healthy.skippedForDate).toBe(0)
    expect(status().skipped_count).toBe(0)
  })

  it('records how many items a payload offered and when a new article last landed', async () => {
    const { sqlite, db } = await newsDb()
    const coverage = () =>
      sqlite
        .prepare('SELECT offered_count, offered_prev_count, last_new_at FROM rss_feed_status WHERE feed_id = ?')
        .get('feed-1') as { offered_count: number; offered_prev_count: number | null; last_new_at: number | null }
    const twoStories = feedWith(
      item('First', 'https://blog.example/first', 'g1') + item('Second', 'https://blog.example/second', 'g2'),
    )

    serveFeed(twoStories)
    const first = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')
    expect(first.itemsOffered).toBe(2)
    const afterFirst = coverage()
    expect(afterFirst.offered_count).toBe(2)
    expect(afterFirst.offered_prev_count).toBeNull()
    expect(afterFirst.last_new_at).toBeGreaterThan(0)

    // A sweep that finds the same payload stores nothing: the payload is still
    // counted, but the "last new article" stamp must not move.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3_600_000)
    try {
      const again = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')
      expect(again.articleCount).toBe(0)
      expect(again.itemsOffered).toBe(2)
    } finally {
      clock.mockRestore()
    }
    const afterAgain = coverage()
    expect(afterAgain.offered_count).toBe(2)
    expect(afterAgain.offered_prev_count).toBe(2)
    expect(afterAgain.last_new_at).toBe(afterFirst.last_new_at)

    // A shrunken payload keeps the previous count beside it, which is what the
    // admin list reads as "this feed used to offer more".
    serveFeed(feedWith(item('First', 'https://blog.example/first', 'g1')))
    const third = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')
    expect(third.itemsOffered).toBe(1)
    expect(coverage()).toEqual({ offered_count: 1, offered_prev_count: 2, last_new_at: afterFirst.last_new_at })
  })

  it('does not insert a stored story under a second headline', async () => {
    const { sqlite, db } = await newsDb()
    const now = Math.floor(Date.now() / 1000)
    seedArticle(sqlite, { id: 'older', title: MSN_OLDER_TITLE, url: MSN_OLDER, published: now - 3_600, source: 'Amazon S3 on MSN' })
    serveFeed(
      feedWith(
        mirroredItem(MSN_OLDER_TITLE, MSN_OLDER, 'Wed, 25 Nov 2026 06:00:00 GMT') +
          mirroredItem(MSN_NEWER_TITLE, MSN_NEWER, 'Wed, 25 Nov 2026 08:00:00 GMT'),
      ),
    )

    await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking')

    expect(sqlite.prepare('SELECT id, source_name FROM rss_articles').all()).toEqual([
      { id: 'older', source_name: 'MSN' },
    ])
  })
})

describe('keyword rules', () => {
  it('reads a typed or stored list into the same words', () => {
    expect(parseKeywords(' Boxing , METRO, boxing,\n art ')).toEqual(['boxing', 'metro', 'art'])
    expect(parseKeywords(['Trail  run', 'wadi'])).toEqual(['trail run', 'wadi'])
    expect(parseKeywords(null)).toEqual([])
    // The stored column is one comma-separated line, and it round-trips.
    expect(parseKeywords(parseKeywords('boxing, metro').join(', '))).toEqual(['boxing', 'metro'])
    expect(parseKeywords(Array.from({ length: 25 }, (_, i) => `w${i}`)).length).toBe(20)
  })

  it('matches whole words in the headline or the summary', () => {
    const filter = { include: [], exclude: ['boxing', 'metro'] }
    expect(filterVerdict({ title: 'Boxing title fight in Dubai', description: null }, filter)).toEqual({
      reason: 'exclude',
      keyword: 'boxing',
    })
    // The word can live only in the summary.
    expect(filterVerdict({ title: 'Weekend round-up', description: 'A line closure downtown' }, filter)).toBeNull()
    expect(filterVerdict({ title: 'Weekend round-up', description: 'Metro line closure' }, filter)?.keyword).toBe('metro')
    // Whole words: a blocked word must not eat a longer word that contains it.
    expect(filterVerdict({ title: 'Party on the beach', description: null }, { include: [], exclude: ['art'] })).toBeNull()
    expect(filterVerdict({ title: 'Street art walk', description: null }, { include: [], exclude: ['art'] })?.keyword).toBe('art')
    // A multi-word keyword is a phrase, not two separate words.
    expect(filterVerdict({ title: 'A boxing match tonight', description: null }, { include: [], exclude: ['boxing match'] })).not.toBeNull()
    expect(filterVerdict({ title: 'Boxing and a long match', description: null }, { include: [], exclude: ['boxing match'] })).toBeNull()
  })

  it('keeps a headline only when an include word matches, and exclusions win', () => {
    const filter = { include: ['hiking', 'wadi'], exclude: ['boxing'] }
    expect(filterVerdict({ title: 'Wadi Shawka trail reopens' }, filter)).toBeNull()
    expect(filterVerdict({ title: 'Dubai Metro expands' }, filter)).toEqual({ reason: 'include', keyword: null })
    // An exclude word overrules an include word in the same headline.
    expect(filterVerdict({ title: 'Hiking for boxing fans' }, filter)).toEqual({ reason: 'exclude', keyword: 'boxing' })
    // No rules at all means nothing is filtered.
    expect(filterVerdict({ title: 'Anything at all' }, { include: [], exclude: [] })).toBeNull()
  })

  it('stores the outdoor items and keeps the rejected ones for review', async () => {
    const { sqlite, db } = await newsDb()
    serveFeed(
      feedWith(
        item('Wadi Shawka trail reopens after rain', 'https://blog.example/wadi', 'g-wadi') +
          item('Boxing title fight sells out in Dubai', 'https://blog.example/boxing', 'g-boxing') +
          item('Metro line closure hits commuters', 'https://blog.example/metro', 'g-metro'),
      ),
    )

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking', {
      include: [],
      exclude: ['boxing', 'metro'],
    })

    expect(result.success).toBe(true)
    expect(result.articleCount).toBe(1)
    expect(result.filtered).toBe(2)
    expect(sqlite.prepare('SELECT title FROM rss_articles').all()).toEqual([
      { title: 'Wadi Shawka trail reopens after rain' },
    ])

    const review = sqlite
      .prepare('SELECT url, reason, keyword FROM rss_filtered ORDER BY keyword')
      .all() as unknown as { url: string; reason: string; keyword: string }[]
    expect(review).toEqual([
      { url: 'https://blog.example/boxing', reason: 'exclude', keyword: 'boxing' },
      { url: 'https://blog.example/metro', reason: 'exclude', keyword: 'metro' },
    ])

    // The next sweep offers the same items again. The review list is a list of
    // headlines, not of attempts, so nothing is duplicated.
    const again = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking', { include: [], exclude: ['boxing', 'metro'] })
    expect(again.filtered).toBe(2)
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM rss_filtered').get()).toEqual({ n: 2 })
  })

  it('treats a feed whose every item was filtered as a healthy sync', async () => {
    const { sqlite, db } = await newsDb()
    serveFeed(feedWith(item('Boxing title fight sells out', 'https://blog.example/boxing', 'g-boxing')))

    const result = await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking', { include: [], exclude: ['boxing'] })

    expect(result.success).toBe(true)
    expect(result.articleCount).toBe(0)
    expect(result.filtered).toBe(1)
    // Rules working is not an error: no retry storm and no red count in admin.
    expect(sqlite.prepare('SELECT error_count, skipped_count FROM rss_feed_status').get()).toEqual({
      error_count: 0,
      skipped_count: 0,
    })
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM rss_articles').get()).toEqual({ n: 0 })
  })

  it('keeps the review list to its newest entries', async () => {
    const { sqlite, db } = await newsDb()
    const items = Array.from({ length: FILTER_REVIEW_LIMIT + 5 }, (_, i) =>
      item(`Boxing night ${i}`, `https://blog.example/boxing-${i}`, `g-${i}`),
    ).join('')
    serveFeed(feedWith(items))

    await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking', { include: [], exclude: ['boxing'] })

    // One sweep offers at most 40 items, so the cap is exercised by a second
    // payload rather than a single oversized one.
    const older = Array.from({ length: FILTER_REVIEW_LIMIT + 5 }, (_, i) =>
      item(`Boxing afternoon ${i}`, `https://blog.example/afternoon-${i}`, `a-${i}`),
    ).join('')
    serveFeed(feedWith(older))
    await fetchAndParseFeed(FEED_URL, 'feed-1', db, 'hiking', { include: [], exclude: ['boxing'] })

    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM rss_filtered').get()).toEqual({ n: FILTER_REVIEW_LIMIT })
  })
})
