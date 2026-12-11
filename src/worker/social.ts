import { XMLParser } from 'fast-xml-parser'

import {
  SOCIAL_CATEGORIES,
  inferSocialCategory,
  isSocialCategory,
  isSocialPlatform,
  type SocialCategory,
  type SocialFeed,
  type SocialKind,
  type SocialPlatform,
  type SocialPost,
  type SocialProfile,
} from '../shared/social'
import { now } from './db'
import type { Env } from './env'

/**
 * The social hub reads from a cache, never from the platform on a page view. A
 * public page is opened far more often than the club posts, and Instagram's rate
 * limits are per account: one refresh feeds every visitor.
 */
export const SOCIAL_TTL_MS = 15 * 60_000

/** How far back a refresh walks the platform's own paging. */
const MAX_PAGES = 4
const PAGE_SIZE = 50
const DEFAULT_API_VERSION = 'v21.0'

export const instagramConfigured = (env: Env): boolean =>
  Boolean(env.INSTAGRAM_USER_ID && env.INSTAGRAM_ACCESS_TOKEN)

/** The Worker variables that still have to be set, in the order they are needed. */
export function instagramMissing(env: Env): string[] {
  const missing: string[] = []
  if (!env.INSTAGRAM_USER_ID) missing.push('INSTAGRAM_USER_ID')
  if (!env.INSTAGRAM_ACCESS_TOKEN) missing.push('INSTAGRAM_ACCESS_TOKEN')
  return missing
}

export type SocialSyncCode = 'not_configured' | 'auth' | 'rate_limit' | 'upstream' | 'network'

export class SocialSyncError extends Error {
  constructor(
    public code: SocialSyncCode,
    message: string,
  ) {
    super(message)
  }
}

interface FetchedPost {
  remoteId: string
  kind: SocialKind
  mediaUrl: string | null
  thumbnailUrl: string | null
  permalink: string
  caption: string
  postedAt: number
}

interface MediaNode {
  id?: string
  caption?: string
  media_type?: string
  media_url?: string
  thumbnail_url?: string
  permalink?: string
  timestamp?: string
  children?: { data?: MediaNode[] }
}

/**
 * Turns one page of the Graph API's media into rows. Kept separate from the
 * request so the mapping — type to kind, caption to shelf — is testable without
 * an access token.
 */
export function parseInstagramMedia(nodes: unknown): FetchedPost[] {
  if (!Array.isArray(nodes)) return []
  const posts: FetchedPost[] = []
  for (const raw of nodes as MediaNode[]) {
    const id = typeof raw?.id === 'string' ? raw.id : ''
    const permalink = typeof raw?.permalink === 'string' ? raw.permalink : ''
    if (!id || !permalink) continue
    const type = raw.media_type === 'VIDEO' ? 'VIDEO' : raw.media_type === 'CAROUSEL_ALBUM' ? 'CAROUSEL_ALBUM' : 'IMAGE'
    const firstChild = raw.children?.data?.[0]
    const mediaUrl = typeof raw.media_url === 'string' ? raw.media_url : null
    const thumbnailUrl =
      typeof raw.thumbnail_url === 'string'
        ? raw.thumbnail_url
        : typeof firstChild?.media_url === 'string'
          ? firstChild.media_url
          : null
    const postedAt = Date.parse(raw.timestamp ?? '')
    posts.push({
      remoteId: id,
      kind: type === 'VIDEO' ? (/\/reels?\//.test(permalink) ? 'reel' : 'video') : type === 'CAROUSEL_ALBUM' ? 'album' : 'photo',
      mediaUrl,
      thumbnailUrl,
      permalink,
      caption: typeof raw.caption === 'string' ? raw.caption.slice(0, 2200) : '',
      postedAt: Number.isFinite(postedAt) ? postedAt : now(),
    })
  }
  return posts
}

/** A Graph API failure, in words an admin can act on. */
export function describeInstagramFailure(status: number, body: string): SocialSyncError {
  const detail = body.slice(0, 300)
  if (status === 401 || status === 403 || /"code":\s*190\b/.test(body)) {
    return new SocialSyncError(
      'auth',
      'Instagram rejected the access token. It has expired or been revoked — generate a new long-lived token and update INSTAGRAM_ACCESS_TOKEN.',
    )
  }
  if (status === 429 || /"code":\s*(4|17|32)\b/.test(body)) {
    return new SocialSyncError('rate_limit', 'Instagram is rate limiting this account. The cached posts stay up until the next refresh succeeds.')
  }
  if (status >= 500) {
    return new SocialSyncError('upstream', `Instagram is having trouble (HTTP ${status}). The cached posts stay up.`)
  }
  return new SocialSyncError('upstream', `Instagram refused the request (HTTP ${status}). ${detail}`)
}

type Fetcher = (input: string) => Promise<Response>

async function graphGet<T>(url: string, fetcher: Fetcher): Promise<T> {
  let response: Response
  try {
    response = await fetcher(url)
  } catch (error) {
    throw new SocialSyncError('network', `Could not reach Instagram: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) throw describeInstagramFailure(response.status, await response.text().catch(() => ''))
  return (await response.json()) as T
}

/** Reads the account card and up to MAX_PAGES of media. Throws SocialSyncError. */
export async function fetchInstagram(
  env: Env,
  fetcher: Fetcher = fetch,
): Promise<{ profile: SocialProfile; posts: FetchedPost[] }> {
  if (!instagramConfigured(env)) {
    throw new SocialSyncError('not_configured', 'Instagram is not connected yet: INSTAGRAM_USER_ID and INSTAGRAM_ACCESS_TOKEN are not set.')
  }
  const version = env.INSTAGRAM_API_VERSION || DEFAULT_API_VERSION
  const token = encodeURIComponent(env.INSTAGRAM_ACCESS_TOKEN as string)
  const base = `https://graph.instagram.com/${version}/${env.INSTAGRAM_USER_ID}`

  const profile = await graphGet<{
    username?: string
    biography?: string
    profile_picture_url?: string
    followers_count?: number
    media_count?: number
  }>(
    `${base}?fields=username,biography,profile_picture_url,followers_count,media_count&access_token=${token}`,
    fetcher,
  )

  const posts: FetchedPost[] = []
  let next: string | null =
    `${base}/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_url,media_type,thumbnail_url}` +
    `&limit=${PAGE_SIZE}&access_token=${token}`
  for (let page = 0; page < MAX_PAGES && next; page += 1) {
    const batch: { data?: MediaNode[]; paging?: { next?: string } } = await graphGet<{
      data?: MediaNode[]
      paging?: { next?: string }
    }>(next, fetcher)
    posts.push(...parseInstagramMedia(batch.data))
    next = typeof batch.paging?.next === 'string' ? batch.paging.next : null
  }

  return {
    profile: {
      username: typeof profile.username === 'string' ? profile.username : '',
      biography: typeof profile.biography === 'string' ? profile.biography : '',
      profilePictureUrl: typeof profile.profile_picture_url === 'string' ? profile.profile_picture_url : null,
      followersCount: typeof profile.followers_count === 'number' ? profile.followers_count : null,
      mediaCount: typeof profile.media_count === 'number' ? profile.media_count : null,
    },
    posts,
  }
}

interface YouTubeEntry {
  'yt:videoId'?: string
  title?: string | { '#text'?: string }
  published?: string
  'media:group'?: { 'media:thumbnail'?: { '@_url'?: string } | { '@_url'?: string }[] }
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' })

/** The channel's own public feed: no key, no quota, no scraping. */
export async function fetchYouTube(env: Env, fetcher: Fetcher = fetch): Promise<FetchedPost[]> {
  if (!env.YOUTUBE_CHANNEL_ID) {
    throw new SocialSyncError('not_configured', 'YouTube is not connected yet: YOUTUBE_CHANNEL_ID is not set.')
  }
  let response: Response
  try {
    response = await fetcher(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(env.YOUTUBE_CHANNEL_ID as string)}`)
  } catch (error) {
    throw new SocialSyncError('network', `Could not reach YouTube: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!response.ok) throw new SocialSyncError('upstream', `YouTube refused the channel feed (HTTP ${response.status}).`)
  const feed = xml.parse(await response.text()) as { feed?: { entry?: YouTubeEntry | YouTubeEntry[] } }
  const entries = feed.feed?.entry
  const list = Array.isArray(entries) ? entries : entries ? [entries] : []
  const posts: FetchedPost[] = []
  for (const entry of list) {
    const videoId = typeof entry['yt:videoId'] === 'string' ? entry['yt:videoId'] : ''
    if (!videoId) continue
    const title = typeof entry.title === 'string' ? entry.title : (entry.title?.['#text'] ?? '')
    const thumbs = entry['media:group']?.['media:thumbnail']
    const thumb = Array.isArray(thumbs) ? thumbs[0]?.['@_url'] : thumbs?.['@_url']
    const published = Date.parse(entry.published ?? '')
    posts.push({
      remoteId: videoId,
      kind: 'video',
      mediaUrl: null,
      thumbnailUrl: typeof thumb === 'string' ? thumb : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      permalink: `https://www.youtube.com/watch?v=${videoId}`,
      caption: typeof title === 'string' ? title.slice(0, 2200) : '',
      postedAt: Number.isFinite(published) ? published : now(),
    })
  }
  return posts
}

type Db = D1Database

async function savePosts(db: Db, platform: SocialPlatform, posts: FetchedPost[]): Promise<void> {
  const t = now()
  if (posts.length > 0) {
    await db.batch(
      posts.map((post) =>
        db
          .prepare(
            `INSERT INTO social_posts (platform, remote_id, kind, media_url, thumbnail_url, permalink, caption, category, posted_at, fetched_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(platform, remote_id) DO UPDATE SET
               kind = excluded.kind,
               media_url = excluded.media_url,
               thumbnail_url = excluded.thumbnail_url,
               permalink = excluded.permalink,
               caption = excluded.caption,
               category = CASE WHEN social_posts.category_locked = 1 THEN social_posts.category ELSE excluded.category END,
               posted_at = excluded.posted_at,
               fetched_at = excluded.fetched_at`,
          )
          .bind(
            platform,
            post.remoteId,
            post.kind,
            post.mediaUrl,
            post.thumbnailUrl,
            post.permalink,
            post.caption,
            inferSocialCategory(post.caption),
            post.postedAt,
            t,
          ),
      ),
    )
  }
  const count = await db
    .prepare(`SELECT COUNT(*) AS n FROM social_posts WHERE platform = ? AND hidden = 0`)
    .bind(platform)
    .all<{ n: number }>()
  const total = Number(count.results?.[0]?.n ?? posts.length)
  await db
    .prepare(
      `INSERT INTO social_sync (platform, last_attempt_at, last_success_at, last_error, post_count)
       VALUES (?, ?, ?, NULL, ?)
       ON CONFLICT(platform) DO UPDATE SET last_attempt_at = excluded.last_attempt_at,
         last_success_at = excluded.last_success_at, last_error = NULL, post_count = excluded.post_count`,
    )
    .bind(platform, t, t, total)
    .run()
}

async function saveFailure(db: Db, platform: SocialPlatform, message: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO social_sync (platform, last_attempt_at, last_error) VALUES (?, ?, ?)
       ON CONFLICT(platform) DO UPDATE SET last_attempt_at = excluded.last_attempt_at, last_error = excluded.last_error`,
    )
    .bind(platform, now(), message)
    .run()
}

/**
 * Refreshes one platform. Never throws for an expected failure — the error is
 * recorded on the platform row and returned, because an unreachable Instagram
 * must not take the page down with it.
 */
export async function refreshPlatform(
  db: Db,
  env: Env,
  platform: SocialPlatform,
  options: { fetcher?: Fetcher } = {},
): Promise<{ ok: boolean; posts: number; error: string | null }> {
  const fetcher = options.fetcher ?? fetch
  try {
    if (platform === 'instagram') {
      const { profile, posts } = await fetchInstagram(env, fetcher)
      await savePosts(db, platform, posts)
      await db
        .prepare(
          `INSERT INTO social_profile (platform, username, biography, profile_picture_url, followers_count, media_count, fetched_at)
           VALUES ('instagram', ?, ?, ?, ?, ?, ?)
           ON CONFLICT(platform) DO UPDATE SET username = excluded.username, biography = excluded.biography,
             profile_picture_url = excluded.profile_picture_url, followers_count = excluded.followers_count,
             media_count = excluded.media_count, fetched_at = excluded.fetched_at`,
        )
        .bind(profile.username, profile.biography, profile.profilePictureUrl, profile.followersCount, profile.mediaCount, now())
        .run()
      return { ok: true, posts: posts.length, error: null }
    }
    if (platform === 'youtube') {
      const posts = await fetchYouTube(env, fetcher)
      await savePosts(db, platform, posts)
      return { ok: true, posts: posts.length, error: null }
    }
    return { ok: false, posts: 0, error: 'This platform has no automatic feed; only its link is shown.' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await saveFailure(db, platform, message)
    return { ok: false, posts: 0, error: message }
  }
}

/** Refreshes whichever platforms are due, so a visit keeps the cache warm. */
export async function refreshDue(db: Db, env: Env): Promise<void> {
  const rows = await db.prepare(`SELECT platform, last_attempt_at FROM social_sync`).all<{ platform: string; last_attempt_at: number | null }>()
  const attempted = new Map((rows.results ?? []).map((row) => [row.platform, Number(row.last_attempt_at ?? 0)]))
  const due: SocialPlatform[] = []
  if (instagramConfigured(env) && now() - (attempted.get('instagram') ?? 0) > SOCIAL_TTL_MS) due.push('instagram')
  if (env.YOUTUBE_CHANNEL_ID && now() - (attempted.get('youtube') ?? 0) > SOCIAL_TTL_MS) due.push('youtube')
  await Promise.all(due.map((platform) => refreshPlatform(db, env, platform)))
}

export interface FeedQuery {
  category?: unknown
  platform?: unknown
  page?: unknown
  limit?: unknown
}

const MAX_PAGE_SIZE = 36

/** The public feed: cached rows only, filtered and paged in SQL. */
export async function readFeed(db: Db, env: Env, query: FeedQuery = {}): Promise<SocialFeed> {
  const category = isSocialCategory(query.category) ? query.category : null
  const platform = isSocialPlatform(query.platform) ? query.platform : null
  const requestedLimit = Math.floor(Number(query.limit ?? 12))
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, MAX_PAGE_SIZE) : 12
  const requestedPage = Math.floor(Number(query.page ?? 1))
  const page = Number.isFinite(requestedPage) && requestedPage > 0 ? Math.min(requestedPage, 500) : 1

  const where: string[] = ['hidden = 0']
  const binds: unknown[] = []
  if (category) {
    where.push('category = ?')
    binds.push(category)
  }
  if (platform) {
    where.push('platform = ?')
    binds.push(platform)
  }
  const clause = `WHERE ${where.join(' AND ')}`

  const totals = await db.prepare(`SELECT COUNT(*) AS n FROM social_posts ${clause}`).bind(...binds).all<{ n: number }>()
  const total = Number(totals.results?.[0]?.n ?? 0)

  const rows = await db
    .prepare(`SELECT * FROM social_posts ${clause} ORDER BY pinned DESC, featured DESC, posted_at DESC LIMIT ? OFFSET ?`)
    .bind(...binds, limit, (page - 1) * limit)
    .all<Record<string, unknown>>()

  const counts = await db
    .prepare(`SELECT category, COUNT(*) AS n FROM social_posts WHERE hidden = 0 GROUP BY category`)
    .all<{ category: string; n: number }>()
  const countByCategory = new Map((counts.results ?? []).map((row) => [row.category, Number(row.n ?? 0)]))

  const sync = await db
    .prepare(`SELECT platform, last_success_at, last_error, post_count FROM social_sync`)
    .all<{ platform: string; last_success_at: number | null; last_error: string | null; post_count: number }>()
  const syncByPlatform = new Map((sync.results ?? []).map((row) => [row.platform, row]))

  const profileRows = await db
    .prepare(`SELECT username, biography, profile_picture_url, followers_count, media_count FROM social_profile WHERE platform = 'instagram'`)
    .all<{ username: string; biography: string; profile_picture_url: string | null; followers_count: number | null; media_count: number | null }>()
  const ig = profileRows.results?.[0]

  const configure = {
    instagram: instagramConfigured(env),
    youtube: Boolean(env.YOUTUBE_CHANNEL_ID),
    facebook: false,
    tiktok: false,
    whatsapp: false,
  }
  const syncable: SocialPlatform[] = ['instagram', 'youtube', 'facebook', 'tiktok', 'whatsapp']

  const posts: SocialPost[] = (rows.results ?? []).map((row) => ({
    id: `${String(row.platform)}:${String(row.remote_id)}`,
    platform: row.platform as SocialPlatform,
    kind: row.kind as SocialKind,
    imageUrl: (row.media_url as string | null) ?? null,
    thumbnailUrl: (row.thumbnail_url as string | null) ?? null,
    permalink: String(row.permalink ?? ''),
    caption: String(row.caption ?? ''),
    category: (isSocialCategory(row.category) ? row.category : 'hiking') as SocialCategory,
    postedAt: Number(row.posted_at ?? 0),
    featured: Number(row.featured ?? 0) === 1,
    pinned: Number(row.pinned ?? 0) === 1,
  }))

  const instagramSync = syncByPlatform.get('instagram')
  const lastSuccessAt = sync.results?.reduce<number | null>((latest, row) => {
    const at = row.last_success_at ? Number(row.last_success_at) : null
    return at && (!latest || at > latest) ? at : latest
  }, null) ?? null

  return {
    accounts: syncable.map((key) => {
      const row = syncByPlatform.get(key)
      return {
        key,
        syncable: key === 'instagram' || key === 'youtube',
        connected: configure[key],
        lastSuccessAt: row?.last_success_at ? Number(row.last_success_at) : null,
        lastError: row?.last_error ?? null,
        postCount: Number(row?.post_count ?? 0),
      }
    }),
    profile: ig
      ? {
          username: ig.username ?? '',
          biography: ig.biography ?? '',
          profilePictureUrl: ig.profile_picture_url ?? null,
          followersCount: ig.followers_count === null ? null : Number(ig.followers_count),
          mediaCount: ig.media_count === null ? null : Number(ig.media_count),
        }
      : null,
    posts,
    total,
    page,
    pageSize: limit,
    hasMore: page * limit < total,
    categories: SOCIAL_CATEGORIES.map((entry) => ({
      key: entry.key,
      label: entry.label,
      count: countByCategory.get(entry.key) ?? 0,
    })),
    configured: instagramConfigured(env),
    setup: { ready: instagramConfigured(env), missing: instagramMissing(env) },
    lastSuccessAt: instagramSync?.last_success_at ? Number(instagramSync.last_success_at) : lastSuccessAt,
    lastError: instagramSync?.last_error ?? null,
  }
}
