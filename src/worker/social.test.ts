import { DatabaseSync } from 'node:sqlite'
import { beforeEach, describe, expect, it } from 'vitest'

import { inferSocialCategory, instagramEmbedUrl } from '../shared/social'
import type { Env } from './env'
import {
  describeInstagramFailure,
  parseInstagramMedia,
  readFeed,
  refreshPlatform,
  type SocialSyncError,
} from './social'

/**
 * The Worker's D1 surface, over a real SQLite engine: the sync and the feed read
 * are SQL, so a hand-rolled object literal would only test the mock.
 */
class TestD1 {
  constructor(private db: DatabaseSync) {}

  prepare(sql: string) {
    const statement = this.db.prepare(sql)
    let params: unknown[] = []
    const api = {
      bind: (...values: unknown[]) => {
        params = values
        return api
      },
      all: async () => ({ results: statement.all(...(params as Parameters<typeof statement.all>)) as Record<string, unknown>[] }),
      first: async () => (statement.get(...(params as Parameters<typeof statement.get>)) ?? null) as Record<string, unknown> | null,
      run: async () => {
        statement.run(...(params as Parameters<typeof statement.run>))
        return { success: true }
      },
    }
    return api
  }

  async batch(statements: { run(): Promise<unknown> }[]) {
    for (const statement of statements) await statement.run()
    return []
  }
}

function freshDb() {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`
    CREATE TABLE social_posts (
      platform TEXT NOT NULL, remote_id TEXT NOT NULL, kind TEXT NOT NULL,
      media_url TEXT, thumbnail_url TEXT, permalink TEXT NOT NULL,
      caption TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'hiking',
      category_locked INTEGER NOT NULL DEFAULT 0, posted_at INTEGER NOT NULL,
      fetched_at INTEGER NOT NULL, featured INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (platform, remote_id)
    );
    CREATE TABLE social_sync (
      platform TEXT PRIMARY KEY, last_attempt_at INTEGER, last_success_at INTEGER,
      last_error TEXT, post_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE social_profile (
      platform TEXT PRIMARY KEY, username TEXT NOT NULL DEFAULT '',
      biography TEXT NOT NULL DEFAULT '', profile_picture_url TEXT,
      followers_count INTEGER, media_count INTEGER, fetched_at INTEGER NOT NULL
    );
  `)
  return new TestD1(sqlite)
}

const env = {
  INSTAGRAM_USER_ID: '17841400000000000',
  INSTAGRAM_ACCESS_TOKEN: 'test-token',
} as Env

const media = {
  data: [
    {
      id: '17900000000000001',
      caption: 'Sunrise on the #WadiShawka ridge. #Hiking',
      media_type: 'CAROUSEL_ALBUM',
      permalink: 'https://www.instagram.com/p/AAA111/',
      timestamp: '2026-11-20T05:30:00+0000',
      children: { data: [{ media_url: 'https://cdn.example/a.jpg', media_type: 'IMAGE' }] },
    },
    {
      id: '17900000000000002',
      caption: 'Reel from the community clean-up at Hatta dam',
      media_type: 'VIDEO',
      media_url: 'https://cdn.example/v.mp4',
      thumbnail_url: 'https://cdn.example/v.jpg',
      permalink: 'https://www.instagram.com/reel/BBB222/',
      timestamp: '2026-11-22T18:00:00+0000',
    },
  ],
}

function instagramFetcher(calls: string[]) {
  return async (url: string) => {
    calls.push(url)
    if (url.includes('/media')) return new Response(JSON.stringify(media), { status: 200 })
    return new Response(
      JSON.stringify({
        username: 'adventurnext',
        biography: 'Hiking the UAE, one wadi at a time.',
        profile_picture_url: 'https://cdn.example/p.jpg',
        followers_count: 4260,
        media_count: 312,
      }),
      { status: 200 },
    )
  }
}

describe('social category mapping', () => {
  it('reads the deliberate hashtag before the prose', () => {
    expect(inferSocialCategory('Dinner after the hike #community')).toBe('community')
    expect(inferSocialCategory('New training plan for the summer #fitness')).toBe('fitness')
  })

  it('falls back to plain words, then to hiking', () => {
    expect(inferSocialCategory('A big announcement: registrations open Sunday')).toBe('announcements')
    expect(inferSocialCategory('Sunrise at the summit')).toBe('adventures')
    expect(inferSocialCategory('Another Saturday on the mountain')).toBe('adventures')
    expect(inferSocialCategory('')).toBe('hiking')
  })
})

describe('instagram payloads', () => {
  it('maps media types, carousel covers and reels', () => {
    const posts = parseInstagramMedia(media.data)
    expect(posts).toHaveLength(2)
    expect(posts[0]).toMatchObject({
      remoteId: '17900000000000001',
      kind: 'album',
      thumbnailUrl: 'https://cdn.example/a.jpg',
      permalink: 'https://www.instagram.com/p/AAA111/',
    })
    expect(posts[1]).toMatchObject({ kind: 'reel', thumbnailUrl: 'https://cdn.example/v.jpg' })
  })

  it('drops a node with no id or permalink instead of storing a dead row', () => {
    expect(parseInstagramMedia([{ caption: 'no id' }, { id: '1' }])).toEqual([])
    expect(parseInstagramMedia(null)).toEqual([])
  })

  it('builds only official embed addresses', () => {
    expect(instagramEmbedUrl('https://www.instagram.com/p/AAA111/', 'photo')).toBe(
      'https://www.instagram.com/p/AAA111/embed/captioned/',
    )
    expect(instagramEmbedUrl('https://www.instagram.com/reel/BBB222/', 'reel')).toBe(
      'https://www.instagram.com/reel/BBB222/embed/',
    )
    expect(instagramEmbedUrl('https://example.com/not-instagram', 'photo')).toBeNull()
  })

  it('says what an admin has to do about an expired token', () => {
    const error = describeInstagramFailure(400, '{"error":{"code":190,"message":"Session has expired"}}') as SocialSyncError
    expect(error.code).toBe('auth')
    expect(error.message).toContain('INSTAGRAM_ACCESS_TOKEN')
  })
})

describe('sync and cached feed', () => {
  let db: TestD1

  beforeEach(() => {
    db = freshDb()
  })

  it('stores the posts and the profile, then serves them from D1', async () => {
    const calls: string[] = []
    const result = await refreshPlatform(db as unknown as D1Database, env, 'instagram', { fetcher: instagramFetcher(calls) })
    expect(result).toMatchObject({ ok: true, posts: 2 })

    const database = db as unknown as D1Database
    const feed = await readFeed(database, env)
    expect(feed.configured).toBe(true)
    expect(feed.profile).toMatchObject({ username: 'adventurnext', followersCount: 4260 })
    expect(feed.posts.map((post) => post.id)).toEqual([
      'instagram:17900000000000002',
      'instagram:17900000000000001',
    ])
    // "community clean-up" is a club event first: the events rule wins over the
    // word community, which is the right shelf for a clean-up people attend.
    expect(feed.posts[0].category).toBe('events')
    expect(feed.posts[1].category).toBe('adventures')
    expect(feed.total).toBe(2)
    expect(feed.hasMore).toBe(false)
    // The feed is a cache read: no second call to Instagram.
    expect(calls.some((url) => url.includes('/media'))).toBe(true)
    const before = calls.length
    await readFeed(database, env)
    expect(calls.length).toBe(before)
  })

  it('pages without repeating a post', async () => {
    await refreshPlatform(db as unknown as D1Database, env, 'instagram', { fetcher: instagramFetcher([]) })
    const database = db as unknown as D1Database
    const first = await readFeed(database, env, { limit: 1, page: 1 })
    const second = await readFeed(database, env, { limit: 1, page: 2 })
    expect(first.posts).toHaveLength(1)
    expect(first.hasMore).toBe(true)
    expect(second.posts).toHaveLength(1)
    expect(second.posts[0].id).not.toBe(first.posts[0].id)
  })

  it('filters by category and platform', async () => {
    await refreshPlatform(db as unknown as D1Database, env, 'instagram', { fetcher: instagramFetcher([]) })
    const database = db as unknown as D1Database
    const events = await readFeed(database, env, { category: 'events' })
    expect(events.posts.map((post) => post.id)).toEqual(['instagram:17900000000000002'])
    const counts = new Map(events.categories.map((entry) => [entry.key, entry.count]))
    expect(counts.get('events')).toBe(1)
    // 'Sunrise on the ridge' is an adventure before it is a plain hike.
    expect(counts.get('adventures')).toBe(1)
    expect(counts.get('hiking')).toBe(0)
    expect(counts.get('community')).toBe(0)
    const none = await readFeed(database, env, { platform: 'youtube' })
    expect(none.total).toBe(0)
  })

  it('keeps a shelf an admin chose across the next refresh', async () => {
    const database = db as unknown as D1Database
    await refreshPlatform(database, env, 'instagram', { fetcher: instagramFetcher([]) })
    await database
      .prepare(`UPDATE social_posts SET category = 'events', category_locked = 1 WHERE remote_id = ?`)
      .bind('17900000000000001')
      .run()
    await refreshPlatform(database, env, 'instagram', { fetcher: instagramFetcher([]) })
    const feed = await readFeed(database, env)
    expect(feed.posts.find((post) => post.id === 'instagram:17900000000000001')?.category).toBe('events')
  })

  it('excludes a hidden post from the page but leaves it cached', async () => {
    const database = db as unknown as D1Database
    await refreshPlatform(database, env, 'instagram', { fetcher: instagramFetcher([]) })
    await database.prepare(`UPDATE social_posts SET hidden = 1 WHERE remote_id = ?`).bind('17900000000000002').run()
    const feed = await readFeed(database, env)
    expect(feed.total).toBe(1)
    expect(feed.posts.map((post) => post.id)).toEqual(['instagram:17900000000000001'])
  })

  it('records an expired token instead of throwing, and keeps the cached posts', async () => {
    const database = db as unknown as D1Database
    await refreshPlatform(database, env, 'instagram', { fetcher: instagramFetcher([]) })
    const failed = await refreshPlatform(database, env, 'instagram', {
      fetcher: async () => new Response('{"error":{"code":190}}', { status: 401 }),
    })
    expect(failed.ok).toBe(false)
    expect(failed.error).toMatch(/INSTAGRAM_ACCESS_TOKEN/)
    const feed = await readFeed(database, env)
    expect(feed.lastError).toMatch(/INSTAGRAM_ACCESS_TOKEN/)
    expect(feed.posts).toHaveLength(2)
  })

  it('reports what is missing rather than pretending to be connected', async () => {
    const feed = await readFeed(db as unknown as D1Database, {} as Env)
    expect(feed.configured).toBe(false)
    expect(feed.setup).toEqual({ ready: false, missing: ['INSTAGRAM_USER_ID', 'INSTAGRAM_ACCESS_TOKEN'] })
    expect(feed.posts).toEqual([])
  })

  it('records a clear error when the platform is not configured', async () => {
    const database = db as unknown as D1Database
    const notConfigured = await refreshPlatform(database, {} as Env, 'instagram')
    expect(notConfigured.ok).toBe(false)
    const feed = await readFeed(database, env)
    expect(feed.total).toBe(0)
  })
})
