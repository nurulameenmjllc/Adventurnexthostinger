import { Hono, type Context } from 'hono'

import { isAdminUser } from '../admin'
import { createRateLimit } from '../abuse'
import type { AppContext } from '../env'
import { instagramMissing, readFeed, refreshDue, refreshPlatform } from '../social'
import { isSocialCategory, isSocialPlatform, SOCIAL_PLATFORMS } from '../../shared/social'

/**
 * The public feed. It answers from the D1 cache in one or two reads, and asks
 * the platforms for anything due in the background: a page view must never wait
 * on Instagram, and an outage must never empty the page.
 */
const reads = createRateLimit(90, 60_000)

export async function socialFeed(c: Context<AppContext>) {
  if (reads.spent()) {
    c.header('Retry-After', '60')
    return c.json({ error: 'too_many_requests', message: 'Too many requests right now. Please try again in a minute.' }, 429)
  }
  const db = c.get('db')
  const feed = await readFeed(db, c.env, {
    category: c.req.query('category'),
    platform: c.req.query('platform'),
    page: c.req.query('page'),
    limit: c.req.query('limit'),
  })
  // A minute of shared caching is enough for a feed whose content changes when
  // someone posts, and it keeps a burst of members to one origin read.
  c.header('Cache-Control', 'private, max-age=60')
  c.header('Vary', 'Accept-Encoding')

  // A due platform is refreshed after the response is on its way, so the visit
  // that triggers the fetch still gets the posts already stored. refreshDue
  // throttles itself, so a busy page cannot hammer the API.
  try {
    c.executionCtx.waitUntil(refreshDue(db, c.env))
  } catch {
    // No execution context (tests, unusual hosts): the cached read stands.
    void refreshDue(db, c.env)
  }
  return c.json(feed)
}

/**
 * Admin routes for the social hub: connection state, a manual refresh, and the
 * curation controls (category, feature, pin, hide). Mounted inside the
 * authenticated API, so a signed-in admin is the only caller.
 */
export const socialAdmin = new Hono<AppContext>()

async function guard(c: Context<AppContext>) {
  if (!isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only admins can manage the social hub.' }, 403)
  }
  return null
}

socialAdmin.get('/admin', async (c) => {
  const denied = await guard(c)
  if (denied) return denied
  const db = c.get('db')
  const sync = await db
    .prepare(`SELECT platform, last_attempt_at, last_success_at, last_error, post_count FROM social_sync`)
    .all<{ platform: string; last_attempt_at: number | null; last_success_at: number | null; last_error: string | null; post_count: number }>()
  const byPlatform = new Map((sync.results ?? []).map((row) => [row.platform, row]))
  const totals = await db
    .prepare(`SELECT COUNT(*) AS total, SUM(CASE WHEN hidden = 1 THEN 1 ELSE 0 END) AS hidden FROM social_posts`)
    .all<{ total: number; hidden: number | null }>()

  return c.json({
    configured: {
      instagram: Boolean(c.env.INSTAGRAM_USER_ID && c.env.INSTAGRAM_ACCESS_TOKEN),
      youtube: Boolean(c.env.YOUTUBE_CHANNEL_ID),
    },
    missing: instagramMissing(c.env),
    apiVersion: c.env.INSTAGRAM_API_VERSION ?? 'v21.0',
    platforms: SOCIAL_PLATFORMS.map((platform) => {
      const row = byPlatform.get(platform.key)
      return {
        key: platform.key,
        label: platform.label,
        adapters: platform.adapters,
        lastAttemptAt: row?.last_attempt_at ? Number(row.last_attempt_at) : null,
        lastSuccessAt: row?.last_success_at ? Number(row.last_success_at) : null,
        lastError: row?.last_error ?? null,
        postCount: Number(row?.post_count ?? 0),
      }
    }),
    stored: Number(totals.results?.[0]?.total ?? 0),
    hidden: Number(totals.results?.[0]?.hidden ?? 0),
  })
})

socialAdmin.post('/sync', async (c) => {
  const denied = await guard(c)
  if (denied) return denied
  const db = c.get('db')
  const results = await Promise.all(
    SOCIAL_PLATFORMS.filter((platform) => platform.adapters).map(async (platform) => ({
      platform: platform.key,
      ...(await refreshPlatform(db, c.env, platform.key)),
    })),
  )
  return c.json({ ok: results.every((result) => result.ok), results })
})

socialAdmin.patch('/posts/:id', async (c) => {
  const denied = await guard(c)
  if (denied) return denied

  const raw = c.req.param('id')
  const separator = raw.indexOf(':')
  const platform = separator > 0 ? raw.slice(0, separator) : ''
  const remoteId = separator > 0 ? raw.slice(separator + 1) : ''
  if (!isSocialPlatform(platform) || !remoteId) {
    return c.json({ error: 'bad_request', message: 'Unknown post.' }, 400)
  }

  let body: Record<string, unknown>
  try {
    body = (await c.req.json()) as Record<string, unknown>
  } catch {
    return c.json({ error: 'bad_request', message: 'Send the post changes as JSON.' }, 400)
  }

  const sets: string[] = []
  const binds: unknown[] = []
  if ('category' in body) {
    if (!isSocialCategory(body.category)) return c.json({ error: 'bad_request', message: 'Unknown category.' }, 400)
    // A chosen shelf is remembered: the next refresh must not overwrite it.
    sets.push('category = ?', 'category_locked = 1')
    binds.push(body.category)
  }
  for (const key of ['featured', 'pinned', 'hidden'] as const) {
    if (key in body) {
      sets.push(`${key} = ?`)
      binds.push(body[key] === true || body[key] === 1 ? 1 : 0)
    }
  }
  if (sets.length === 0) return c.json({ error: 'bad_request', message: 'Nothing to change.' }, 400)

  const db = c.get('db')
  await db
    .prepare(`UPDATE social_posts SET ${sets.join(', ')} WHERE platform = ? AND remote_id = ?`)
    .bind(...binds, platform, remoteId)
    .run()
  const row = await db
    .prepare(`SELECT * FROM social_posts WHERE platform = ? AND remote_id = ?`)
    .bind(platform, remoteId)
    .all<Record<string, unknown>>()
  if (!row.results?.length) return c.json({ error: 'not_found', message: 'That post is no longer cached.' }, 404)
  const saved = row.results[0]
  return c.json({
    ok: true,
    post: {
      id: `${platform}:${remoteId}`,
      category: saved.category,
      featured: Number(saved.featured) === 1,
      pinned: Number(saved.pinned) === 1,
      hidden: Number(saved.hidden) === 1,
    },
  })
})
